/**
 * integrations-modal.js — Account, Google Apps & Review Hub:
 *   1) Account, GitHub Private Repositories & Admin Review Queue
 *   2) Google Workspace Apps (Docs Keepsake Book, Sheets Household Directory, Calendar Birthdays & Travel, Drive Picker)
 *   3) Contacts & Calendar Quick Access (.vcf, .ics, Contacts Auditor & EXIF Scanner)
 */

import {
  renderGoogleBrandButtonHtml,
  getFirebaseAuthState,
  signInWithFirebaseGoogle,
  signOutFirebase,
  getSavedGoogleClientId,
  isServerConfiguredGoogleClientId,
  setGoogleClientId,
  hasValidAccessToken,
  getGrantedWorkspaceScopes,
  getAccessToken,
  revokeAccessToken,
  WORKSPACE_SCOPE_GROUPS,
  exportKeepsakeToGoogleDoc,
  exportHouseholdsToGoogleSheet,
  importTripsFromGoogleCalendar,
  importBirthdaysFromGoogleCalendar,
  matchCalendarBirthdaysToTree,
  formatBirthdayGedcomDate,
  exportBirthdaysStarterSheetCsv,
  exportBirthdaysToGoogleSheet,
  openGoogleDrivePicker,
  launchGooglePhotosPickerSession,
  buildKeepsakeDocContent,
  buildHouseholdSheetRows,
} from '../integrations/google-workspace.js';
import { displayName } from '../core/gedcom-parser.js';
import { formatFeedbackMarkdown } from '../core/feedback-capture.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function summarizeGrantedCapabilities(scopes = []) {
  const set = new Set(scopes);
  const labels = [];
  if (set.has('https://www.googleapis.com/auth/calendar.events.readonly') || set.has('https://www.googleapis.com/auth/calendar.calendarlist.readonly')) labels.push('Calendar');
  if (set.has('https://www.googleapis.com/auth/documents')) labels.push('Docs');
  if (set.has('https://www.googleapis.com/auth/spreadsheets')) labels.push('Sheets');
  if (set.has('https://www.googleapis.com/auth/drive.file') || set.has('https://www.googleapis.com/auth/drive.metadata.readonly')) labels.push('Drive');
  return labels;
}

/**
 * Renders an accessible confirmation modal (role="dialog" aria-modal="true")
 * before executing any mutating Google Workspace API call (creating or updating Docs or Sheets).
 */
export function openWorkspaceConfirmDialog({ title, actionSummary, targetTitle, itemCountLabel, onConfirm }) {
  const existing = document.getElementById('ws-confirm-overlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'ws-confirm-overlay';
  overlay.className = 'modal-backdrop';
  overlay.style.zIndex = '160';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'ws-confirm-title');

  overlay.innerHTML = `
    <div class="modal-card" style="max-width:460px">
      <div class="modal-header">
        <div>
          <h2 id="ws-confirm-title" class="modal-title">${esc(title)}</h2>
          <p class="modal-subtitle">Confirm before writing to your Google account</p>
        </div>
        <button id="ws-confirm-x" class="icon-close" type="button" aria-label="Cancel">✕</button>
      </div>
      <div class="modal-body">
        <div class="util-card">
          <div style="font-size:13px;line-height:1.55;color:var(--ink-primary)">
            <div><strong>Action:</strong> ${esc(actionSummary)}</div>
            <div><strong>Target Title:</strong> ${esc(targetTitle)}</div>
            <div><strong>Scope / Items:</strong> ${esc(itemCountLabel)}</div>
          </div>
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px">
          <button id="ws-confirm-cancel" class="btn-pill btn-pill-secondary" type="button">Cancel</button>
          <button id="ws-confirm-ok" class="btn-pill btn-pill-primary" type="button">Confirm &amp; Run</button>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  const onEsc = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    }
  };
  const close = () => {
    window.removeEventListener('keydown', onEsc, true);
    overlay.remove();
  };
  window.addEventListener('keydown', onEsc, true);
  overlay.querySelector('#ws-confirm-x')?.addEventListener('click', close);
  overlay.querySelector('#ws-confirm-cancel')?.addEventListener('click', close);
  overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
  overlay.querySelector('#ws-confirm-ok')?.addEventListener('click', async () => {
    const btn = overlay.querySelector('#ws-confirm-ok');
    btn.disabled = true;
    btn.textContent = 'Working…';
    try {
      await onConfirm();
      close();
    } catch {
      btn.disabled = false;
      btn.textContent = 'Confirm & Run';
    }
  });
}

export function renderIntegrationsModal({
  tree,
  rootId,
  selfPersonId = '',
  registry,
  bridgeClient,
  initialTab = 'account',
  openModal,
  closeModal,
  showToast,
  onSignedInSync,
  onOpenUtilitiesTab,
  onOpenGeneratedTrip,
  onStageCalendarBirthdays,
  onHandlePickedFile,
  onOpenDrafts,
  onJumpToFeedbackContext,
  onLaunchNewTreeModal,
}) {
  let activeTab = initialTab;
  let authError = '';
  let authFallbackUrl = '';
  let wsAlert = '';
  let wsSuccess = null; // { label, url }
  let bdayAudit = null; // Result of importBirthdaysFromGoogleCalendar
  let bdayLoading = false;
  let bdayFilter = 'missing'; // 'missing' | 'mismatches' | 'notInTree' | 'matched'
  let bdayNotInTreeOnlyFamily = false;
  let bdaySelfPersonId = selfPersonId || '';
  let bdayCustomCalSelection = false;
  const bdaySelectedCalIds = new Set();
  const bdayCheckedIds = new Set();
  const bdayDateOverrides = new Map();
  let openPrs = null; // null = not fetched yet, [] = empty, [...] = list
  let prError = '';
  let loadingPrs = false;
  let feedbackItems = null; // null = not fetched yet, [] = empty, [...] = list
  let feedbackError = '';
  let loadingFeedback = false;
  let feedbackFilter = 'open'; // 'open' | 'all'
  let feedbackInboxScope = 'vault'; // 'vault' | 'app'
  const feedbackBlobUrls = new Map(); // path -> objectURL
  let memberVaults = bridgeClient?.profile?.vaults || [];
  let ghStatus = null;
  let ghLoading = false;

  openModal(
    'Account, Google Apps & Review Hub',
    'Sign in for synced preferences and private archives, manage GitHub repositories, review family updates, or connect Google Apps.',
    '<div id="integrations-modal-root"></div>'
  );

  const root = document.getElementById('integrations-modal-root');

  async function refreshGitHubStatus() {
    if (!bridgeClient?.isConfigured() || !bridgeClient.idToken || ghLoading) return;
    ghLoading = true;
    try {
      ghStatus = await bridgeClient.getGitHubStatus();
    } catch {
      ghStatus = null;
    } finally {
      ghLoading = false;
      draw();
    }
  }

  async function refreshOpenPrs() {
    const active = registry.getActive();
    if (!bridgeClient?.isConfigured() || !bridgeClient.idToken || !active) return;
    loadingPrs = true;
    prError = '';
    draw();
    try {
      const data = await bridgeClient.listOpenPrs(active.id);
      openPrs = Array.isArray(data?.prs) ? data.prs : [];
    } catch (err) {
      openPrs = [];
      prError = err?.message || 'Unable to load open pull requests.';
    } finally {
      loadingPrs = false;
      draw();
    }
  }

  async function refreshFeedbackInbox() {
    const active = registry.getActive();
    if (!bridgeClient?.isConfigured() || !bridgeClient.idToken) return;
    const useAppScope = feedbackInboxScope === 'app' || !active || active.kind === 'demo' || active.kind === 'local';
    if (useAppScope && feedbackInboxScope !== 'app') feedbackInboxScope = 'app';
    loadingFeedback = true;
    feedbackError = '';
    draw();
    try {
      const data = feedbackInboxScope === 'app'
        ? await bridgeClient.listAppFeedback()
        : await bridgeClient.listFeedback(active.id);
      feedbackItems = Array.isArray(data?.items) ? data.items : [];
    } catch (err) {
      feedbackItems = [];
      feedbackError = err?.message || 'Unable to load feedback inbox.';
    } finally {
      loadingFeedback = false;
      draw();
      if (feedbackInboxScope === 'vault' && active) hydrateFeedbackScreenshots(active.id);
    }
  }

  async function hydrateFeedbackScreenshots(vaultId) {
    if (!bridgeClient?.isConfigured() || !bridgeClient.idToken) return;
    const imgs = root?.querySelectorAll('img[data-fb-shot-path]') || [];
    const authFetch = bridgeClient.getAuthFetcher();
    for (const img of imgs) {
      const rel = img.getAttribute('data-fb-shot-path');
      if (!rel) continue;
      const cacheKey = `${vaultId}:${rel}`;
      if (feedbackBlobUrls.has(cacheKey)) {
        img.src = feedbackBlobUrls.get(cacheKey);
        continue;
      }
      try {
        const base = bridgeClient.vaultFileBaseUrl(vaultId);
        const encRel = rel.split('/').map(encodeURIComponent).join('/');
        const res = await authFetch(`${base}/${encRel}`);
        if (!res.ok) continue;
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        feedbackBlobUrls.set(cacheKey, url);
        img.src = url;
      } catch {}
    }
  }

  function draw() {
    const fb = getFirebaseAuthState();
    const projectId = fb.projectId || '';
    const clientId = getSavedGoogleClientId();
    const serverOAuthReady = isServerConfiguredGoogleClientId();
    const wsAuthorized = hasValidAccessToken();
    const grantedLabels = summarizeGrantedCapabilities(getGrantedWorkspaceScopes());
    const activeVault = registry.getActive();
    const draftCount = registry.getDraftCount();
    const peopleCount = (tree?.list || []).length;
    const livingCount = (tree?.list || []).filter(p => p.isLiving).length;
    const activeMembership = activeVault
      ? memberVaults.find(v => v.vaultId === activeVault.id || v.slug === activeVault.id)
      : null;
    const isActiveAdmin = Boolean(
      activeMembership?.role === 'admin' ||
      (!activeMembership && memberVaults.some(v => v.role === 'admin'))
    );

    let pane = '';

    if (activeTab === 'account') {
      const standaloneUrl = typeof window !== 'undefined'
        ? (() => { const u = new URL(window.location.href); if (u.hostname === '127.0.0.1') u.hostname = 'localhost'; return u.toString(); })()
        : '';

      const userCard = fb.user
        ? `<div class="util-card">
            <div style="display:flex;align-items:center;gap:12px;justify-content:space-between;flex-wrap:wrap">
              <div style="display:flex;align-items:center;gap:10px;min-width:0">
                ${fb.user.photoURL
                  ? `<img src="${esc(fb.user.photoURL)}" alt="" style="width:40px;height:40px;border-radius:50%;object-fit:cover;border:1.5px solid var(--glass-border-strong)" />`
                  : `<div class="search-avatar" style="width:40px;height:40px;font-size:15px">${esc((fb.user.displayName || 'U').slice(0, 2).toUpperCase())}</div>`}
                <div style="min-width:0">
                  <strong style="display:block;font-size:14px">${esc(fb.user.displayName)}</strong>
                  <span style="font-size:12px;color:var(--ink-secondary)">${esc(fb.user.email)} · Preferences Synced</span>
                </div>
              </div>
              <button id="fb-signout-btn" class="btn-pill btn-pill-secondary" type="button">Sign Out</button>
            </div>
            ${memberVaults.length > 0 ? `<div class="rel-chips" style="margin-top:8px">
              ${memberVaults.map(v => `<span class="rel-chip rel-chip-accent"><small>${esc((v.role || 'member').toUpperCase())}</small><span>${esc(v.title || v.vaultId)}</span></span>`).join('')}
            </div>` : ''}
          </div>`
        : `<div class="util-card">
            <h3>🔐 Sign In for Synced Preferences &amp; Private Family Archives</h3>
            <p>${fb.configured
              ? 'Sign in with Google to sync your display preferences across devices, open private family archives, create private GitHub repositories, and review family pull requests.'
              : 'Running in static browser mode (no Cloud Run / Firebase backend configured). You can still create and open private GitHub repositories directly from + New / Open Tree → GitHub Repo, or deploy backend/server.mjs for multi-user Google Sign-In.'}</p>
            ${authError ? `<div class="ws-alert" role="alert">${esc(authError)}</div>` : ''}
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:4px">
              ${fb.configured ? renderGoogleBrandButtonHtml('fb-signin-btn', 'Sign in with Google') : ''}
              ${(fb.isEmbedded || authFallbackUrl) && standaloneUrl
                ? `<a class="btn-pill btn-pill-secondary" href="${esc(authFallbackUrl || standaloneUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Open in Browser to Sign In ↗</a>`
                : ''}
            </div>
          </div>`;

      const githubCardHtml = (fb.user && bridgeClient?.isConfigured()) ? `
        <div class="util-card" style="margin-top:10px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <h3>🐙 GitHub Private Repositories</h3>
            <span class="sev-pill ${ghStatus?.connected ? 'sev-info' : ''}">${ghStatus?.connected ? `Connected · @${esc(ghStatus.login)}` : (ghLoading ? 'Checking…' : 'Optional')}</span>
          </div>
          ${ghStatus?.connected ? `
            <p>Signed in to GitHub as <strong>@${esc(ghStatus.login)}</strong>${Array.isArray(ghStatus.orgs) && ghStatus.orgs.length ? ` (${ghStatus.orgs.length} organization${ghStatus.orgs.length === 1 ? '' : 's'} available)` : ''}. Family Tree Studio can create private GitHub repositories and commit your GEDCOM and sidecar files automatically.</p>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button id="gh-acct-new-repo" class="btn-pill btn-pill-primary" type="button">+ New Private GitHub Repo</button>
              <button id="gh-acct-disconnect" class="btn-pill btn-pill-secondary" type="button">Disconnect GitHub</button>
            </div>
          ` : `
            <p>Prefer full Git version history on your own GitHub account? Sign in with GitHub when creating a tree and Family Tree Studio will create the private repository, commit your initial files, and let invited relatives contribute with Google Sign-In.</p>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button id="gh-acct-new-repo" class="btn-pill btn-pill-secondary" type="button">Sign in with GitHub &amp; Create Repo</button>
            </div>
          `}
        </div>
      ` : '';

      let prHtml = '';
      if (fb.user && bridgeClient?.isConfigured() && isActiveAdmin) {
        const prCards = loadingPrs
          ? '<p style="font-size:12.5px;color:var(--ink-secondary)">Checking open pull requests…</p>'
          : prError
            ? `<div class="ws-alert" role="alert">${esc(prError)}</div>`
            : openPrs === null
              ? '<p style="font-size:12.5px;color:var(--ink-secondary)">Select <strong>Refresh PR Queue</strong> to check pending family contributions for your active archive.</p>'
              : openPrs.length === 0
                ? '<p style="font-size:12.5px;color:var(--ink-secondary)">No open pull requests waiting for review right now.</p>'
                : `<div class="audit-list">${openPrs.map(pr => `
                    <div class="util-card" style="padding:11px 12px">
                      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;flex-wrap:wrap">
                        <div>
                          <strong style="font-size:13.5px">#${pr.number} · ${esc(pr.title)}</strong>
                          <div style="font-size:11.5px;color:var(--ink-muted)">Branch: <code>${esc(pr.branch)}</code> · ${esc((pr.createdAt || '').slice(0, 10))}</div>
                        </div>
                        <div style="display:flex;gap:6px">
                          <button class="btn-pill btn-pill-primary pr-review-btn" data-pr="${pr.number}" data-act="merge" type="button" style="height:30px;font-size:12px">Approve &amp; Merge</button>
                          <button class="btn-pill btn-pill-secondary pr-review-btn" data-pr="${pr.number}" data-act="close" type="button" style="height:30px;font-size:12px">Close</button>
                        </div>
                      </div>
                      ${pr.body ? `<pre class="pr-diff-preview">${esc(pr.body.slice(0, 480))}</pre>` : ''}
                    </div>`).join('')}</div>`;

        prHtml = `
          <div class="util-card" style="margin-top:10px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <h3>🛡️ Admin Pull Request Queue (${esc(activeVault?.label || 'Active Archive')})</h3>
              <button id="pr-refresh-btn" class="btn-pill btn-pill-secondary" type="button" style="height:30px;font-size:12px">Refresh PR Queue</button>
            </div>
            ${prCards}
          </div>`;
      } else if (fb.user && activeMembership && activeMembership.role !== 'admin') {
        prHtml = `
          <div class="util-card" style="margin-top:10px">
            <h3>✏️ ${activeMembership.role === 'contributor' ? 'Family Contributor Access' : 'Read-Only Viewer Access'}</h3>
            <p>${activeMembership.role === 'contributor'
              ? 'Select any relative in the tree and choose <strong>💌 Share</strong> to contribute memories, nicknames, portraits, or life stories for an Archive Admin to review and merge.'
              : 'You have read-only access to explore charts, timelines, stories, and maps.'}</p>
          </div>`;
      } else {
        prHtml = `
          <div class="util-card" style="margin-top:10px">
            <h3>🛡️ Admin Pull Request Queue</h3>
            <p>When relatives contribute stories, portraits, facts, or trips to a private archive, Admins can review changes and merge pull requests right here.</p>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button id="pr-open-local-drafts" class="btn-pill btn-pill-secondary" type="button">Inspect Local Draft Basket (${draftCount} pending)</button>
            </div>
          </div>`;
      }

      let feedbackInboxHtml = '';
      if (fb.user && bridgeClient?.isConfigured() && isActiveAdmin) {
        const list = Array.isArray(feedbackItems) ? feedbackItems : [];
        const visibleItems = feedbackFilter === 'open' ? list.filter(it => it.status !== 'resolved') : list;
        const openCount = list.filter(it => it.status !== 'resolved').length;
        const catIcon = { bug: '🐛', data: '📋', design: '🎨', idea: '💡', other: '💬' };

        const fbBody = loadingFeedback
          ? '<p style="font-size:12.5px;color:var(--ink-secondary)">Loading feedback reports…</p>'
          : feedbackError
            ? `<div class="ws-alert" role="alert">${esc(feedbackError)}</div>`
            : feedbackItems === null
              ? '<p style="font-size:12.5px;color:var(--ink-secondary)">Tap <strong>Load Inbox</strong> to view bug reports, screenshots, and page context submitted by family members.</p>'
              : visibleItems.length === 0
                ? `<p style="font-size:12.5px;color:var(--ink-secondary)">${feedbackFilter === 'open' ? 'No open feedback items right now — all caught up!' : 'No feedback submitted yet.'}</p>`
                : `<div class="audit-list">${visibleItems.map(item => {
                    const icon = catIcon[item.category] || '💬';
                    const isResolved = item.status === 'resolved';
                    const hasShot = Boolean(item.screenshotPath || item.screenshotPreview);
                    return `
                      <div class="util-card fb-inbox-card ${isResolved ? 'is-resolved' : ''}" style="padding:11px 12px">
                        <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;flex-wrap:wrap">
                          <div style="min-width:0;flex:1">
                            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                              <span class="sev-pill ${isResolved ? '' : 'sev-info'}">${icon} ${esc((item.category || 'bug').toUpperCase())}</span>
                              <strong style="font-size:13.5px">${esc(item.summary || item.message?.slice(0, 64) || 'Feedback Report')}</strong>
                            </div>
                            <div style="font-size:11.5px;color:var(--ink-muted);margin-top:2px">
                              From <strong>${esc(item.reporterName || item.reporterEmail || 'Member')}</strong> · ${esc((item.createdAt || '').slice(0, 16).replace('T', ' '))}
                              ${isResolved ? ' · ✅ Resolved' : ''}
                            </div>
                          </div>
                          <div style="display:flex;gap:5px;flex-wrap:wrap">
                            <button class="btn-pill btn-pill-secondary fb-inbox-jump" data-fb-id="${esc(item.id)}" type="button" style="height:28px;font-size:11.5px" title="Jump straight to the exact view and person in this report">↗ Jump</button>
                            <button class="btn-pill btn-pill-secondary fb-inbox-copy" data-fb-id="${esc(item.id)}" type="button" style="height:28px;font-size:11.5px" title="Copy formatted report with context">📋 Copy</button>
                            <button class="btn-pill ${isResolved ? 'btn-pill-secondary' : 'btn-pill-primary'} fb-inbox-toggle" data-fb-id="${esc(item.id)}" data-next-status="${isResolved ? 'open' : 'resolved'}" type="button" style="height:28px;font-size:11.5px">${isResolved ? '↺ Reopen' : '✓ Resolve'}</button>
                          </div>
                        </div>
                        <p style="margin:7px 0 6px;font-size:12.5px;line-height:1.5;white-space:pre-wrap;color:var(--ink-primary)">${esc(item.message || '')}</p>
                        ${item.context?.humanSummary ? `<div class="fb-context-chip" style="margin-bottom:6px"><span aria-hidden="true">📍</span><span>${esc(item.context.humanSummary)}</span></div>` : ''}
                        ${hasShot ? `
                          <div class="fb-inbox-shot-row">
                            <img class="fb-inbox-shot" ${item.screenshotPreview ? `src="${esc(item.screenshotPreview)}"` : `data-fb-shot-path="${esc(item.screenshotPath)}"`} alt="Feedback screenshot from ${esc(item.reporterName || 'member')}" title="Click to open full-size screenshot" />
                            ${item.issueUrl ? `<a class="ext-link" href="${esc(item.issueUrl)}" target="_blank" rel="noopener noreferrer" style="font-size:11.5px">Private Archive Issue #${esc(item.issueNumber || '')} ↗</a>` : ''}
                          </div>` : ''}
                      </div>`;
                  }).join('')}</div>`;

        const canViewVaultInbox = Boolean(activeVault && activeVault.kind === 'private' && activeMembership?.role === 'admin');
        const effectiveScope = canViewVaultInbox ? feedbackInboxScope : 'app';

        feedbackInboxHtml = `
          <div class="util-card" style="margin-top:10px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <h3>💬 Admin Feedback Inbox${feedbackItems !== null ? ` (${openCount} open)` : ''}</h3>
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                ${canViewVaultInbox ? `
                  <button id="fb-scope-vault" class="btn-pill ${effectiveScope === 'vault' ? 'btn-pill-primary' : 'btn-pill-secondary'}" type="button" style="height:28px;font-size:11.5px" title="Feedback submitted inside this private family vault">🔐 This Vault</button>
                  <button id="fb-scope-app" class="btn-pill ${effectiveScope === 'app' ? 'btn-pill-primary' : 'btn-pill-secondary'}" type="button" style="height:28px;font-size:11.5px" title="Feedback submitted on the public demo or Studio app repo">🛠️ Studio App</button>
                ` : `<span class="sev-pill sev-info">🛠️ Studio App &amp; Demo Repo</span>`}
                ${feedbackItems !== null ? `
                  <button id="fb-filter-open" class="btn-pill ${feedbackFilter === 'open' ? 'btn-pill-primary' : 'btn-pill-secondary'}" type="button" style="height:28px;font-size:11.5px">Open (${openCount})</button>
                  <button id="fb-filter-all" class="btn-pill ${feedbackFilter === 'all' ? 'btn-pill-primary' : 'btn-pill-secondary'}" type="button" style="height:28px;font-size:11.5px">All (${list.length})</button>
                ` : ''}
                <button id="fb-inbox-refresh" class="btn-pill btn-pill-secondary" type="button" style="height:28px;font-size:11.5px">${feedbackItems === null ? 'Load Inbox' : 'Refresh'}</button>
              </div>
            </div>
            ${fbBody}
          </div>`;
      }

      pane = `${userCard}${githubCardHtml}${prHtml}${feedbackInboxHtml}`;
    } else if (activeTab === 'workspace') {
      const projParam = projectId ? `project=${encodeURIComponent(projectId)}&` : '';
      const consoleClientsUrl = `https://console.cloud.google.com/auth/clients?${projParam}utm_source=antigravity`;
      const consoleAudienceUrl = `https://console.cloud.google.com/auth/audience?${projParam}utm_source=antigravity`;
      const statusBadgeText = wsAuthorized
        ? (grantedLabels.length > 0 ? `Connected · ${grantedLabels.join(', ')}` : 'Connected')
        : (clientId ? 'Ready · Google OAuth' : 'Needs OAuth Client ID');
      const statusPillClass = wsAuthorized || clientId ? 'sev-pill sev-info' : 'sev-pill';

      const showClientIdSetup = !serverOAuthReady || !clientId;
      const adminAudienceNote = serverOAuthReady && isActiveAdmin
        ? `<div style="margin-top:8px;font-size:11.5px;color:var(--ink-secondary);line-height:1.45">
             <strong>Admin:</strong> Want relatives to import from their own Google Calendars? Add their Gmail addresses under
             <a class="ext-link" href="${consoleAudienceUrl}" target="_blank" rel="noopener noreferrer">GCP OAuth Test Users ↗</a>.
           </div>`
        : '';

      let bdayReviewHtml = '';
      if (bdayAudit) {
        const miss = bdayAudit.missingInTree || [];
        const mism = bdayAudit.mismatches || [];
        const unmatchedAll = bdayAudit.notInTree || [];
        const unmatchedVisible = bdayNotInTreeOnlyFamily
          ? unmatchedAll.filter(x => x.likelyFamily)
          : unmatchedAll;
        const matched = bdayAudit.alreadyMatched || [];

        const activeList = bdayFilter === 'missing'
          ? miss
          : bdayFilter === 'mismatches'
            ? mism
            : bdayFilter === 'notInTree'
              ? unmatchedVisible
              : matched;

        const checkedCountForStage = [...miss, ...mism].filter(it => bdayCheckedIds.has(it.id)).length;
        const checkedNotInTree = unmatchedVisible.filter(it => bdayCheckedIds.has(it.id));
        const exportTargets = checkedNotInTree.length > 0 ? checkedNotInTree : (bdayFilter === 'notInTree' ? unmatchedVisible : [...miss, ...unmatchedVisible]);

        const allCals = Array.isArray(bdayAudit.allCalendars) && bdayAudit.allCalendars.length > 0
          ? bdayAudit.allCalendars
          : (bdayAudit.scannedCalendars || []).map(c => ({ ...c, selected: true, scanned: true }));
        const calSummary = (bdayAudit.scannedCalendars || [])
          .map(c => `${c.summary} (${c.birthdayCount ?? 0})`)
          .join(' · ');

        const sortedPeopleOpts = (tree?.list || [])
          .slice()
          .sort((a, b) => displayName(a, false).localeCompare(displayName(b, false)))
          .map(p => `<option value="${esc(p.id)}" ${p.id === (bdayAudit.selfPersonId || bdaySelfPersonId) ? 'selected' : ''}>${esc(displayName(p, false))}</option>`)
          .join('');

        const assignPeopleOpts = (tree?.list || [])
          .slice()
          .sort((a, b) => displayName(a, false).localeCompare(displayName(b, false)))
          .map(p => `<option value="${esc(p.id)}">${esc(displayName(p, false))}</option>`)
          .join('');

        const rowsHtml = activeList.length === 0
          ? `<p style="font-size:12.5px;color:var(--ink-secondary);margin:8px 0">No items in this category.</p>`
          : `<div class="audit-list" style="max-height:290px;overflow-y:auto;margin-top:8px">${activeList.map(it => {
              const checked = bdayCheckedIds.has(it.id);
              const val = bdayDateOverrides.has(it.id) ? bdayDateOverrides.get(it.id) : (it.proposedDate || it.displayDate || '');
              const showCheckbox = bdayFilter !== 'matched';
              const approxPill = it.isPartyOrApprox ? '<span class="sev-pill" title="Date came from a party, dinner, or Zoom invite — verify exact day">~Approx</span>' : '';
              const yrNote = !it.year && !it.upgradedFromYearOnly ? '<span style="font-size:11px;color:var(--ink-muted)">(month/day)</span>' : '';
              const calSubNote = it.personName && it.name.toLowerCase() !== it.personName.toLowerCase()
                ? ` (cal: ${it.name}${it.relationLabel ? ` · ${it.relationLabel}` : ''})`
                : (it.relationLabel ? ` (${it.relationLabel})` : '');
              return `
                <div class="util-card" style="padding:9px 11px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
                  <label style="display:flex;align-items:flex-start;gap:8px;flex:1;min-width:190px;cursor:${showCheckbox ? 'pointer' : 'default'}">
                    ${showCheckbox ? `<input type="checkbox" class="gcal-bday-chk" data-bday-id="${esc(it.id)}" ${checked ? 'checked' : ''} style="margin-top:3px" />` : ''}
                    <div style="min-width:0">
                      <strong style="font-size:13px">${esc(it.personName || it.name)}</strong>
                      ${calSubNote ? `<span style="font-size:11.5px;color:var(--ink-muted)">${esc(calSubNote)}</span>` : ''}
                      <div style="font-size:11.5px;color:var(--ink-secondary);margin-top:2px;display:flex;gap:6px;flex-wrap:wrap;align-items:center">
                        <span>${esc(it.calendarLabel || 'Calendar')}</span>
                        ${it.treeBirthDisplay && bdayFilter !== 'notInTree' ? `<span>· Tree: <strong>${esc(it.treeBirthDisplay)}</strong></span>` : ''}
                        ${it.reason ? `<span>· ${esc(it.reason)}</span>` : ''}
                        ${approxPill}
                        ${yrNote}
                      </div>
                    </div>
                  </label>
                  <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                    ${bdayFilter === 'notInTree' && assignPeopleOpts ? `
                      <select class="studio-input gcal-bday-assign" data-bday-id="${esc(it.id)}" style="width:165px;padding:4px 8px;font-size:11.5px" aria-label="Link ${esc(it.name)} to relative in tree">
                        <option value="">Link to relative…</option>
                        ${assignPeopleOpts}
                      </select>
                    ` : ''}
                    ${bdayFilter === 'matched'
                      ? `<span class="sev-pill sev-info">✓ ${esc(it.treeBirthDisplay || it.displayDate)}</span>`
                      : `<input type="text" class="studio-input gcal-bday-date" data-bday-id="${esc(it.id)}" value="${esc(val)}" style="width:136px;padding:5px 8px;font-size:12px" aria-label="Birthday for ${esc(it.personName || it.name)}" placeholder="e.g. 11 Dec 1962" />`}
                  </div>
                </div>`;
            }).join('')}</div>`;

        bdayReviewHtml = `
          <div class="util-card" style="margin-top:10px;border-color:var(--accent-soft,var(--glass-border-strong))">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <div>
                <h3 style="margin:0">🎂 Google Calendar Birthdays Found (${bdayAudit.totalFound})</h3>
                <div style="font-size:11.5px;color:var(--ink-secondary);margin-top:2px">
                  ${bdayAudit.primaryAccountEmail ? `Account: <strong>${esc(bdayAudit.primaryAccountEmail)}</strong> · ` : ''}Scanned: ${esc(calSummary || 'Your Primary & Contacts Calendars')}
                </div>
              </div>
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                <button id="ws-bday-switch-acct" class="btn-pill btn-pill-secondary" type="button" style="height:28px;font-size:11.5px" title="Choose a different Google Calendar account">Switch Google Account</button>
                <button id="ws-bday-clear" class="btn-pill btn-pill-secondary" type="button" style="height:28px;font-size:11.5px">Close</button>
              </div>
            </div>

            <!-- Interactive Calendar Chooser + Kinship Perspective Selector -->
            <div style="margin-top:8px;padding:8px 10px;border-radius:10px;background:rgba(30,63,53,0.05);border:1px solid var(--glass-border);font-size:11.5px;color:var(--ink-secondary)">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                <strong style="color:var(--ink-primary)">📅 Choose Calendars to Scan (${(bdayAudit.scannedCalendars || []).length} of ${allCals.length} checked)</strong>
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                  <button id="ws-cal-only-mine" class="btn-pill btn-pill-secondary" type="button" style="height:24px;font-size:11px;padding:0 8px">Only My Personal</button>
                  <button id="ws-cal-select-all" class="btn-pill btn-pill-secondary" type="button" style="height:24px;font-size:11px;padding:0 8px">Select All (${allCals.length})</button>
                </div>
              </div>
              <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:6px">
                ${allCals.map(c => {
                  const isChecked = bdayCustomCalSelection ? bdaySelectedCalIds.has(c.id) : Boolean(c.selected);
                  const tag = c.primary ? 'Primary' : c.isContacts ? 'Contacts' : c.isPersonal ? 'Mine' : 'Shared';
                  const cntTxt = c.scanned ? ` (${c.birthdayCount ?? 0})` : '';
                  return `
                    <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;padding:2px 6px;border-radius:6px;background:var(--glass-bg-subtle);border:1px solid var(--glass-border)">
                      <input type="checkbox" class="ws-any-cal-cb" value="${esc(c.id)}" ${isChecked ? 'checked' : ''} />
                      <span style="color:var(--ink-primary)">${esc(c.summary)}${esc(cntTxt)}</span>
                      <small style="color:var(--ink-muted)">· ${tag}</small>
                    </label>`;
                }).join('')}
              </div>
              ${sortedPeopleOpts ? `
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:8px;padding-top:7px;border-top:1px solid var(--glass-border)">
                  <span>👤 <strong>Resolve “Mom / Dad / Pap / Gram” relative to:</strong></span>
                  <select id="ws-bday-self-person" class="studio-input" style="width:210px;padding:4px 8px;font-size:11.5px">
                    <option value="">Auto-detect from Google account</option>
                    ${sortedPeopleOpts}
                  </select>
                </div>
              ` : ''}
            </div>

            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
              <button class="btn-pill ${bdayFilter === 'missing' ? 'btn-pill-primary' : 'btn-pill-secondary'} ws-bday-tab" data-btab="missing" type="button" style="height:28px;font-size:11.5px">New / Missing (${miss.length})</button>
              <button class="btn-pill ${bdayFilter === 'mismatches' ? 'btn-pill-primary' : 'btn-pill-secondary'} ws-bday-tab" data-btab="mismatches" type="button" style="height:28px;font-size:11.5px">Mismatches (${mism.length})</button>
              <button class="btn-pill ${bdayFilter === 'notInTree' ? 'btn-pill-primary' : 'btn-pill-secondary'} ws-bday-tab" data-btab="notInTree" type="button" style="height:28px;font-size:11.5px">Not in Tree (${unmatchedAll.length})</button>
              <button class="btn-pill ${bdayFilter === 'matched' ? 'btn-pill-primary' : 'btn-pill-secondary'} ws-bday-tab" data-btab="matched" type="button" style="height:28px;font-size:11.5px">Matched (${matched.length})</button>
            </div>
            ${bdayFilter === 'notInTree' ? `
              <label style="display:inline-flex;align-items:center;gap:6px;margin-top:8px;font-size:12px;color:var(--ink-secondary);cursor:pointer">
                <input id="ws-bday-family-only" type="checkbox" ${bdayNotInTreeOnlyFamily ? 'checked' : ''} />
                Show likely family surnames &amp; kinship titles only (${unmatchedAll.filter(x => x.likelyFamily).length})
              </label>` : ''}
            ${rowsHtml}
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;align-items:center">
              ${(bdayFilter === 'missing' || bdayFilter === 'mismatches') ? `
                <button id="ws-bday-stage" class="btn-pill btn-pill-primary" type="button" ${checkedCountForStage === 0 ? 'disabled' : ''}>Stage Selected to Draft Basket (${checkedCountForStage})</button>
              ` : ''}
              ${exportTargets.length > 0 ? `
                <button id="ws-bday-csv" class="btn-pill btn-pill-secondary" type="button">Download Starter Sheet CSV (${exportTargets.length})</button>
                <button id="ws-bday-gsheet" class="btn-pill btn-pill-secondary" type="button">Create Google Sheet (${exportTargets.length})</button>
              ` : ''}
            </div>
          </div>`;
      }

      const starterUpgradeUrl = `https://console.cloud.google.com/welcome?project=${encodeURIComponent(projectId)}&utm_source=antigravity&utm_campaign=cloud_express_add_billing`;

      pane = `
        <div class="util-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <h3>☁️ Google Workspace Apps</h3>
            <span class="${statusPillClass}">${esc(statusBadgeText)}</span>
          </div>
          <p>Select any Google app below to grant only the permission it needs through Google OAuth. Permissions stay in tab memory and clear automatically when you sign out.</p>
          ${wsAlert ? `<div class="ws-alert" role="alert">${esc(wsAlert)}${/Starter Tier/i.test(wsAlert) ? ` <a class="ext-link" href="${esc(starterUpgradeUrl)}" target="_blank" rel="noopener noreferrer">Upgrade GCP Project ↗</a>` : ''}</div>` : ''}
          ${wsSuccess ? `<div class="ws-success"><strong>${esc(wsSuccess.label)}</strong> ${wsSuccess.url ? `<a class="ext-link" href="${esc(wsSuccess.url)}" target="_blank" rel="noopener noreferrer">Open in Google ↗</a>` : ''}</div>` : ''}

          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:4px">
            ${renderGoogleBrandButtonHtml('ws-auth-btn', wsAuthorized ? 'Re-authorize Google Workspace' : 'Connect Google Workspace')}
            ${wsAuthorized ? '<button id="ws-revoke-btn" class="btn-pill btn-pill-secondary" type="button">Disconnect</button>' : ''}
          </div>
          ${adminAudienceNote}

          ${showClientIdSetup ? `
            <details class="trip-add-details" style="margin-top:6px" ${!clientId ? 'open' : ''}>
              <summary>${clientId ? 'Custom OAuth Web Client ID configured (click to edit)' : 'Local Mode Setup: Paste your Google OAuth Web Client ID (.apps.googleusercontent.com)'}</summary>
              <div class="trip-add-form">
                <div style="display:flex;gap:8px;flex-wrap:wrap">
                  <input id="ws-client-id" class="studio-input" style="flex:1;min-width:200px" type="text" value="${esc(clientId)}" placeholder="1234567890-xxxx.apps.googleusercontent.com" />
                  <button id="ws-save-cid" class="btn-pill btn-pill-secondary" type="button">Save Client ID</button>
                </div>
                <div style="font-size:11.5px;color:var(--ink-secondary);line-height:1.45">
                  Find your public Web Client ID or add test users in Google Cloud Console:
                  <a class="ext-link" href="${consoleClientsUrl}" target="_blank" rel="noopener noreferrer">OAuth Clients ↗</a> ·
                  <a class="ext-link" href="${consoleAudienceUrl}" target="_blank" rel="noopener noreferrer">Audience / Test Users ↗</a>
                </div>
              </div>
            </details>` : ''}
        </div>

        ${bdayReviewHtml}

        <div class="util-grid" style="margin-top:10px">
          <div class="util-card">
            <h3>🎂 Family Birthdays ← Google Calendar</h3>
            <p>Scans your selected Google Calendars (read-only) for birthdays, lets you choose which calendars to include, and stages missing dates.</p>
            <div class="util-actions">
              <button id="ws-import-gcal-birthdays" class="btn-pill btn-pill-primary" type="button" ${bdayLoading ? 'disabled' : ''}>${bdayLoading ? 'Scanning Calendars…' : 'Scan Calendar Birthdays'}</button>
            </div>
          </div>
          <div class="util-card">
            <h3>✈️ Travel Trips ← Google Calendar</h3>
            <p>Reads travel and located events (read-only) and builds a playable animated map replay.</p>
            <div class="util-actions">
              <button id="ws-import-gcal" class="btn-pill btn-pill-secondary" type="button">Import Travel Trip</button>
            </div>
          </div>
          <div class="util-card">
            <h3>📄 Keepsake Book → Google Docs</h3>
            <p>Creates a formatted Google Doc containing biographies, stories, pets, and works for up to 40 family members.</p>
            <div class="util-actions">
              <button id="ws-export-doc" class="btn-pill btn-pill-primary" type="button">Export to Google Docs</button>
            </div>
          </div>
          <div class="util-card">
            <h3>📊 Households → Google Sheets</h3>
            <p>Creates a deduplicated Holiday Card and Household Mailing Spreadsheet in your Google Drive.</p>
            <div class="util-actions">
              <button id="ws-export-sheet" class="btn-pill btn-pill-primary" type="button">Export to Google Sheets</button>
            </div>
          </div>
          <div class="util-card">
            <h3>📁 Open Files ← Google Drive Picker</h3>
            <p>Pick a <code>.ged</code> family tree or JPEG photo directly from your Google Drive.</p>
            <div class="util-actions">
              <button id="ws-drive-picker" class="btn-pill btn-pill-secondary" type="button">Open Drive Picker</button>
            </div>
          </div>
          <div class="util-card">
            <h3>📸 Pick Family Photos ← Google Photos Picker</h3>
            <p>Uses Google’s least-privilege <strong>Photos Picker API</strong>. <span style="color:var(--ink-muted)">(Requires billed Google Cloud upgrade beyond Starter Tier; Drive, Docs, Sheets, and Calendar work right away.)</span></p>
            <div class="util-actions">
              <button id="ws-photos-picker" class="btn-pill btn-pill-secondary" type="button">Open Google Photos Picker</button>
            </div>
          </div>
        </div>
      `;
    } else {
      pane = `
        <div class="util-grid">
          <div class="util-card">
            <h3>📇 Export Contact Cards (.vcf)</h3>
            <p>Download Apple and Google Contact Cards with birthdays, addresses, portraits, and kinship notes (${livingCount || peopleCount} people).</p>
            <div class="util-actions">
              <button id="qa-util-exports" class="btn-pill btn-pill-primary" type="button">Open Contacts &amp; Calendar Exports</button>
            </div>
          </div>
          <div class="util-card">
            <h3>🔍 Audit Apple (.abbu / .vcf) &amp; Google Contacts</h3>
            <p>Compare a macOS <code>.abbu</code> Contacts Archive, iPhone <code>.vcf</code>, or Google <code>.csv</code> against the family tree in your browser.</p>
            <div class="util-actions">
              <button id="qa-util-audit" class="btn-pill btn-pill-primary" type="button">Open Contacts Auditor</button>
            </div>
          </div>
          <div class="util-card">
            <h3>📷 EXIF Photo Scanner → Trip</h3>
            <p>Read JPEG capture dates and GPS coordinates locally to tag portraits or generate an animated Trip Replay.</p>
            <div class="util-actions">
              <button id="qa-util-exif" class="btn-pill btn-pill-secondary" type="button">Open EXIF Photo Scanner</button>
            </div>
          </div>
          <div class="util-card">
            <h3>📅 Family Calendar (.ics)</h3>
            <p>Export yearly recurring birthdays, wedding anniversaries, and ancestor memorials into Apple or Google Calendar.</p>
            <div class="util-actions">
              <button id="qa-util-ics" class="btn-pill btn-pill-secondary" type="button">Open Calendar Exporter</button>
            </div>
          </div>
        </div>
      `;
    }

    root.innerHTML = `
      <div class="seg-control" style="margin-bottom:10px">
        <button class="seg-btn ${activeTab === 'account' ? 'active' : ''}" data-itab="account" type="button">Account &amp; Review</button>
        <button class="seg-btn ${activeTab === 'workspace' ? 'active' : ''}" data-itab="workspace" type="button">Google Workspace</button>
        <button class="seg-btn ${activeTab === 'contacts' ? 'active' : ''}" data-itab="contacts" type="button">Contacts &amp; Calendar</button>
      </div>
      ${pane}
    `;

    root.querySelectorAll('[data-itab]').forEach(btn => {
      btn.addEventListener('click', () => { activeTab = btn.dataset.itab; draw(); });
    });

    // Tab 1: Firebase Sign-In, GitHub Connection, PR Queue & Feedback Inbox
    root.querySelector('#fb-signin-btn')?.addEventListener('click', async () => {
      authError = '';
      authFallbackUrl = '';
      try {
        const res = await signInWithFirebaseGoogle();
        if (res?.redirected) return;
        if (onSignedInSync) await onSignedInSync(res);
        memberVaults = bridgeClient?.profile?.vaults || [];
        showToast(`Signed in as ${res.user.displayName}.`);
        refreshGitHubStatus();
        draw();
      } catch (err) {
        authError = err?.message || 'Google Sign-In failed.';
        authFallbackUrl = err?.fallbackUrl || '';
        draw();
      }
    });

    root.querySelector('#fb-signout-btn')?.addEventListener('click', async () => {
      await signOutFirebase();
      bridgeClient?.setSession(null, null);
      memberVaults = [];
      openPrs = null;
      feedbackItems = null;
      ghStatus = null;
      showToast('Signed out and cleared active session tokens.');
      draw();
    });

    root.querySelector('#gh-acct-new-repo')?.addEventListener('click', () => {
      if (onLaunchNewTreeModal) {
        onLaunchNewTreeModal({ preferCloud: 'github' });
      }
    });

    root.querySelector('#gh-acct-disconnect')?.addEventListener('click', async () => {
      try {
        await bridgeClient.disconnectGitHub();
        ghStatus = { connected: false };
        showToast('Disconnected GitHub account.');
        draw();
      } catch (err) {
        showToast(err?.message || 'Could not disconnect GitHub.');
      }
    });

    root.querySelector('#pr-refresh-btn')?.addEventListener('click', refreshOpenPrs);
    root.querySelector('#fb-inbox-refresh')?.addEventListener('click', refreshFeedbackInbox);
    root.querySelector('#fb-scope-vault')?.addEventListener('click', () => {
      feedbackInboxScope = 'vault';
      feedbackItems = null;
      refreshFeedbackInbox();
    });
    root.querySelector('#fb-scope-app')?.addEventListener('click', () => {
      feedbackInboxScope = 'app';
      feedbackItems = null;
      refreshFeedbackInbox();
    });
    root.querySelector('#fb-filter-open')?.addEventListener('click', () => {
      feedbackFilter = 'open';
      draw();
      if (feedbackInboxScope === 'vault' && activeVault) hydrateFeedbackScreenshots(activeVault.id);
    });
    root.querySelector('#fb-filter-all')?.addEventListener('click', () => {
      feedbackFilter = 'all';
      draw();
      if (feedbackInboxScope === 'vault' && activeVault) hydrateFeedbackScreenshots(activeVault.id);
    });
    root.querySelectorAll('.fb-inbox-jump').forEach(btn => {
      btn.addEventListener('click', () => {
        const item = (feedbackItems || []).find(f => f.id === btn.dataset.fbId);
        if (!item?.context || !onJumpToFeedbackContext) return;
        closeModal();
        onJumpToFeedbackContext(item.context);
      });
    });
    root.querySelectorAll('.fb-inbox-copy').forEach(btn => {
      btn.addEventListener('click', async () => {
        const item = (feedbackItems || []).find(f => f.id === btn.dataset.fbId);
        if (!item) return;
        const md = formatFeedbackMarkdown({
          category: item.category,
          summary: item.summary,
          message: item.message,
          reporter: item.reporterName ? `${item.reporterName} (${item.reporterEmail})` : item.reporterEmail,
          context: item.context,
          screenshotPath: item.screenshotPath,
        });
        try {
          await navigator.clipboard.writeText(md);
          showToast('📋 Copied full feedback report!');
        } catch {
          showToast('Could not copy report to clipboard.');
        }
      });
    });
    root.querySelectorAll('.fb-inbox-toggle').forEach(btn => {
      btn.addEventListener('click', async () => {
        const nextStatus = btn.dataset.nextStatus;
        btn.disabled = true;
        try {
          if (feedbackInboxScope === 'app') {
            await bridgeClient.updateAppFeedback(btn.dataset.fbId, { status: nextStatus });
          } else if (activeVault) {
            await bridgeClient.updateFeedback(activeVault.id, btn.dataset.fbId, { status: nextStatus });
          }
          showToast(nextStatus === 'resolved' ? '✅ Marked feedback resolved!' : '↺ Reopened feedback item.');
          await refreshFeedbackInbox();
        } catch (err) {
          feedbackError = err?.message || 'Could not update feedback status.';
          draw();
        }
      });
    });
    root.querySelectorAll('.fb-inbox-shot').forEach(img => {
      img.addEventListener('click', () => {
        if (img.src) window.open(img.src, '_blank', 'noopener,noreferrer');
      });
    });
    root.querySelector('#pr-open-local-drafts')?.addEventListener('click', () => {
      if (onOpenDrafts) onOpenDrafts();
    });

    root.querySelectorAll('.pr-review-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const prNum = parseInt(btn.dataset.pr, 10);
        const action = btn.dataset.act;
        if (!activeVault) return;
        btn.disabled = true;
        try {
          await bridgeClient.reviewPr(activeVault.id, prNum, action);
          showToast(action === 'merge' ? `Approved & merged PR #${prNum}!` : `Closed PR #${prNum}.`);
          await refreshOpenPrs();
        } catch (err) {
          prError = err?.message || 'PR action failed.';
          draw();
        }
      });
    });

    // Tab 2: Google Workspace Actions
    root.querySelector('#ws-save-cid')?.addEventListener('click', () => {
      const val = root.querySelector('#ws-client-id')?.value.trim() || '';
      setGoogleClientId(val);
      wsAlert = '';
      showToast(val ? 'Saved Google OAuth Web Client ID!' : 'Cleared OAuth Client ID.');
      draw();
    });

    root.querySelector('#ws-auth-btn')?.addEventListener('click', async () => {
      wsAlert = '';
      try {
        await getAccessToken({ interactive: true, prompt: 'consent' });
        showToast('Authorized Google Workspace (in-memory session)!');
        draw();
      } catch (err) {
        wsAlert = err?.message || 'Could not authorize Google Workspace.';
        draw();
      }
    });

    root.querySelector('#ws-revoke-btn')?.addEventListener('click', () => {
      revokeAccessToken();
      wsSuccess = null;
      bdayAudit = null;
      bdayCustomCalSelection = false;
      bdaySelectedCalIds.clear();
      showToast('Disconnected Google Workspace session.');
      draw();
    });

    const applyAuditSelectionDefaults = (res) => {
      bdayAudit = res;
      if (res.selfPersonId && !bdaySelfPersonId) bdaySelfPersonId = res.selfPersonId;
      if (!bdayCustomCalSelection && Array.isArray(res.allCalendars)) {
        bdaySelectedCalIds.clear();
        for (const c of res.allCalendars) {
          if (c.selected) bdaySelectedCalIds.add(c.id);
        }
      }
      bdayCheckedIds.clear();
      bdayDateOverrides.clear();
      for (const it of res.missingInTree || []) {
        if (!it.isPartyOrApprox) bdayCheckedIds.add(it.id);
      }
      bdayFilter = (res.missingInTree?.length || 0) > 0
        ? 'missing'
        : (res.mismatches?.length || 0) > 0
          ? 'mismatches'
          : (res.notInTree?.length || 0) > 0
            ? 'notInTree'
            : 'matched';
    };

    const executeBirthdayScan = async (scanOpts = {}) => {
      wsAlert = '';
      bdayLoading = true;
      draw();
      try {
        const res = await importBirthdaysFromGoogleCalendar(tree, {
          ...scanOpts,
          selfPersonId: bdaySelfPersonId,
          ...(bdayCustomCalSelection ? { calendarIds: Array.from(bdaySelectedCalIds) } : {}),
        });
        applyAuditSelectionDefaults(res);
        if (res.totalFound === 0) {
          wsAlert = 'No birthday events were found in the checked calendar(s). Check additional calendars below if needed.';
        } else {
          showToast(`🎂 Found ${res.totalFound} birthday(s) across ${res.scannedCalendars.length} calendar(s)!`);
        }
      } catch (err) {
        wsAlert = err?.message || 'Google Calendar birthday scan failed.';
      } finally {
        bdayLoading = false;
        draw();
      }
    };

    root.querySelector('#ws-import-gcal-birthdays')?.addEventListener('click', () => executeBirthdayScan());
    root.querySelector('#ws-bday-switch-acct')?.addEventListener('click', () => {
      revokeAccessToken();
      bdayCustomCalSelection = false;
      bdaySelectedCalIds.clear();
      executeBirthdayScan({ prompt: 'select_account' });
    });
    root.querySelectorAll('.ws-any-cal-cb').forEach(cb => {
      cb.addEventListener('change', () => {
        if (!bdayCustomCalSelection && bdayAudit?.allCalendars) {
          bdaySelectedCalIds.clear();
          for (const c of bdayAudit.allCalendars) {
            if (c.selected) bdaySelectedCalIds.add(c.id);
          }
          bdayCustomCalSelection = true;
        }
        if (cb.checked) bdaySelectedCalIds.add(cb.value);
        else bdaySelectedCalIds.delete(cb.value);
        if (bdaySelectedCalIds.size === 0) {
          showToast('Keep at least one calendar checked to scan.');
          bdaySelectedCalIds.add(cb.value);
          cb.checked = true;
          return;
        }
        executeBirthdayScan();
      });
    });
    root.querySelector('#ws-cal-only-mine')?.addEventListener('click', () => {
      bdayCustomCalSelection = false;
      bdaySelectedCalIds.clear();
      executeBirthdayScan();
    });
    root.querySelector('#ws-cal-select-all')?.addEventListener('click', () => {
      if (!bdayAudit?.allCalendars?.length) return;
      bdayCustomCalSelection = true;
      bdaySelectedCalIds.clear();
      for (const c of bdayAudit.allCalendars) bdaySelectedCalIds.add(c.id);
      executeBirthdayScan();
    });
    root.querySelector('#ws-bday-self-person')?.addEventListener('change', e => {
      bdaySelfPersonId = e.target.value || '';
      if (bdayAudit?.allBirthdays) {
        const rematched = matchCalendarBirthdaysToTree(tree, bdayAudit.allBirthdays, {
          selfPersonId: bdaySelfPersonId,
          userEmail: bdayAudit.primaryAccountEmail || '',
        });
        applyAuditSelectionDefaults({ ...bdayAudit, ...rematched });
        draw();
      }
    });
    root.querySelectorAll('.gcal-bday-assign').forEach(sel => {
      sel.addEventListener('change', () => {
        const pid = sel.value;
        const bid = sel.dataset.bdayId;
        if (!pid || !bid || !bdayAudit) return;
        const targetP = tree?.individuals?.get?.(pid);
        const idx = (bdayAudit.notInTree || []).findIndex(x => x.id === bid);
        if (!targetP || idx < 0) return;
        const [item] = bdayAudit.notInTree.splice(idx, 1);
        const tb = targetP.birth?.date || null;
        const mergedYear = tb?.year || item.year || null;
        const proposedDate = formatBirthdayGedcomDate({ day: item.day, month: item.month, year: mergedYear });
        const assigned = {
          ...item,
          personId: targetP.id,
          personName: displayName(targetP, false),
          treeBirthDisplay: tb?.display || 'Missing',
          proposedDate,
          upgradedFromYearOnly: Boolean(tb?.year && !tb?.month),
        };
        bdayAudit.missingInTree = [assigned, ...(bdayAudit.missingInTree || [])];
        bdayCheckedIds.add(assigned.id);
        bdayFilter = 'missing';
        showToast(`Linked "${item.name}" → ${assigned.personName}!`);
        draw();
      });
    });

    root.querySelector('#ws-bday-clear')?.addEventListener('click', () => {
      bdayAudit = null;
      draw();
    });

    root.querySelectorAll('.ws-bday-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        bdayFilter = btn.dataset.btab || 'missing';
        draw();
      });
    });

    root.querySelector('#ws-bday-family-only')?.addEventListener('change', (e) => {
      bdayNotInTreeOnlyFamily = Boolean(e.target.checked);
      draw();
    });

    root.querySelectorAll('.gcal-bday-chk').forEach(chk => {
      chk.addEventListener('change', () => {
        const id = chk.dataset.bdayId;
        if (!id) return;
        if (chk.checked) bdayCheckedIds.add(id);
        else bdayCheckedIds.delete(id);
        draw();
      });
    });

    root.querySelectorAll('.gcal-bday-date').forEach(inp => {
      inp.addEventListener('input', () => {
        const id = inp.dataset.bdayId;
        if (id) bdayDateOverrides.set(id, inp.value.trim());
      });
    });

    root.querySelector('#ws-bday-stage')?.addEventListener('click', () => {
      if (!bdayAudit) return;
      const pool = [...(bdayAudit.missingInTree || []), ...(bdayAudit.mismatches || [])];
      const chosen = pool
        .filter(it => bdayCheckedIds.has(it.id))
        .map(it => ({
          ...it,
          date: (bdayDateOverrides.get(it.id) || it.proposedDate || it.displayDate || '').trim(),
        }))
        .filter(it => it.personId && it.date);
      if (chosen.length === 0) {
        showToast('Select at least one birthday with a valid date to stage.');
        return;
      }
      if (onStageCalendarBirthdays) {
        onStageCalendarBirthdays(chosen);
      } else {
        for (const it of chosen) {
          const person = tree?.individuals?.get?.(it.personId);
          registry.addDraftFact(it.personId, {
            tag: 'BIRT',
            label: 'Birth',
            date: it.date,
            value: `Imported from Google Calendar (${it.calendarLabel || 'Calendar'})`,
            place: person?.birth?.place || '',
          });
        }
      }
      // Remove staged items from missing/mismatches and move into alreadyMatched
      const stagedIds = new Set(chosen.map(c => c.id));
      bdayAudit.missingInTree = (bdayAudit.missingInTree || []).filter(it => !stagedIds.has(it.id));
      bdayAudit.mismatches = (bdayAudit.mismatches || []).filter(it => !stagedIds.has(it.id));
      for (const c of chosen) {
        bdayCheckedIds.delete(c.id);
        bdayAudit.alreadyMatched.push({ ...c, treeBirthDisplay: c.date });
      }
      wsSuccess = { label: `Staged ${chosen.length} birthday(s) to your Draft Basket!`, url: '' };
      showToast(`🎂 Staged ${chosen.length} birthday(s) to your Draft Basket!`);
      draw();
    });

    const getBdayExportTargets = () => {
      if (!bdayAudit) return [];
      const miss = bdayAudit.missingInTree || [];
      const unmatchedAll = bdayAudit.notInTree || [];
      const unmatchedVisible = bdayNotInTreeOnlyFamily ? unmatchedAll.filter(x => x.likelyFamily) : unmatchedAll;
      const checkedNotInTree = unmatchedVisible.filter(it => bdayCheckedIds.has(it.id));
      const base = checkedNotInTree.length > 0 ? checkedNotInTree : (bdayFilter === 'notInTree' ? unmatchedVisible : [...miss, ...unmatchedVisible]);
      return base.map(it => ({
        ...it,
        proposedDate: bdayDateOverrides.get(it.id) || it.proposedDate || it.displayDate || '',
      }));
    };

    root.querySelector('#ws-bday-csv')?.addEventListener('click', () => {
      const targets = getBdayExportTargets();
      if (targets.length === 0) return;
      const csv = exportBirthdaysStarterSheetCsv(targets);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `google-calendar-birthdays-starter-sheet.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      showToast(`📥 Downloaded ${targets.length} birthday(s) as Starter Sheet CSV!`);
    });

    root.querySelector('#ws-bday-gsheet')?.addEventListener('click', () => {
      wsAlert = '';
      const targets = getBdayExportTargets();
      if (targets.length === 0) return;
      const title = `${tree.meta?.treeName || 'Family'} — Google Calendar Birthdays Starter Sheet`;
      openWorkspaceConfirmDialog({
        title: 'Create Starter Google Sheet from Birthdays',
        actionSummary: 'Create a new Google Spreadsheet formatted as a Family Tree Studio Starter Sheet',
        targetTitle: title,
        itemCountLabel: `${targets.length} birthday row(s)`,
        onConfirm: async () => {
          try {
            const res = await exportBirthdaysToGoogleSheet(targets, { title });
            wsSuccess = { label: `Created Starter Sheet "${res.title}" (${res.rowCount} people)!`, url: res.url };
            showToast('Exported Google Calendar birthdays to Google Sheets!');
            draw();
          } catch (err) {
            wsAlert = err?.message || 'Google Sheets export failed.';
            draw();
            throw err;
          }
        },
      });
    });

    root.querySelector('#ws-export-doc')?.addEventListener('click', () => {
      wsAlert = '';
      const targetPeople = livingCount > 0 ? tree.list.filter(p => p.isLiving) : tree.list;
      const preview = buildKeepsakeDocContent(tree, targetPeople, { limit: 40 });
      openWorkspaceConfirmDialog({
        title: 'Create Google Doc Keepsake Book',
        actionSummary: 'Create a new Google Doc in your Drive and write formatted family biographies',
        targetTitle: preview.title,
        itemCountLabel: `${preview.peopleCount} family biographies (${preview.text.length.toLocaleString()} characters)`,
        onConfirm: async () => {
          try {
            const res = await exportKeepsakeToGoogleDoc(tree, targetPeople, { limit: 40 });
            wsSuccess = { label: `Created Google Doc "${res.title}" (${res.peopleCount} people)!`, url: res.url };
            showToast('Exported Keepsake Family Book to Google Docs!');
            draw();
          } catch (err) {
            wsAlert = err?.message || 'Google Docs export failed.';
            draw();
            throw err;
          }
        },
      });
    });

    root.querySelector('#ws-export-sheet')?.addEventListener('click', () => {
      wsAlert = '';
      const rows = buildHouseholdSheetRows(tree, { livingOnly: livingCount > 0 });
      const title = `${tree.meta?.treeName || 'Family'} — Household Mailing Directory`;
      openWorkspaceConfirmDialog({
        title: 'Create Google Sheet Mailing List',
        actionSummary: 'Create a new Google Spreadsheet and populate deduplicated household rows',
        targetTitle: title,
        itemCountLabel: `${Math.max(0, rows.length - 1)} household row(s)`,
        onConfirm: async () => {
          try {
            const res = await exportHouseholdsToGoogleSheet(tree, { livingOnly: livingCount > 0, title });
            wsSuccess = { label: `Created Google Sheet "${res.title}" (${res.rowCount} households)!`, url: res.url };
            showToast('Exported Household Directory to Google Sheets!');
            draw();
          } catch (err) {
            wsAlert = err?.message || 'Google Sheets export failed.';
            draw();
            throw err;
          }
        },
      });
    });

    root.querySelector('#ws-import-gcal')?.addEventListener('click', async () => {
      wsAlert = '';
      try {
        showToast('Reading travel events from Google Calendar…');
        const trip = await importTripsFromGoogleCalendar({});
        if (!trip || trip.stops.length === 0) {
          wsAlert = 'No geocodable travel events were found in your primary Google Calendar.';
          draw();
          return;
        }
        showToast(`Imported ${trip.stops.length} stops from Google Calendar!`);
        if (onOpenGeneratedTrip) onOpenGeneratedTrip(trip);
      } catch (err) {
        wsAlert = err?.message || 'Google Calendar import failed.';
        draw();
      }
    });

    root.querySelector('#ws-drive-picker')?.addEventListener('click', async () => {
      wsAlert = '';
      try {
        await openGoogleDrivePicker({
          onFileLoaded: (file) => {
            closeModal();
            if (onHandlePickedFile) onHandlePickedFile(file);
          },
          onError: (err) => {
            wsAlert = err?.message || 'Google Drive Picker failed.';
            draw();
          },
        });
      } catch (err) {
        wsAlert = err?.message || 'Could not open Google Drive Picker.';
        draw();
      }
    });

    root.querySelector('#ws-photos-picker')?.addEventListener('click', async (ev) => {
      wsAlert = '';
      const btn = ev.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Opening Google Photos…';
      try {
        const res = await launchGooglePhotosPickerSession({
          onStatus: (msg) => { btn.textContent = msg.slice(0, 34); },
        });
        if (res.cancelled || !res.items?.length) {
          showToast('Google Photos Picker closed without selecting photos.');
        } else {
          showToast(`📸 Imported ${res.items.length} photo(s) from Google Photos Picker!`);
          for (const item of res.items.slice(0, 1)) {
            if (!item.baseUrl || !item.token) continue;
            const imgRes = await fetch(`${item.baseUrl}=w1200-h1200`, {
              headers: { Authorization: `Bearer ${item.token}` },
            });
            if (imgRes.ok) {
              const blob = await imgRes.blob();
              const file = new File([blob], item.filename || 'google-photo.jpg', { type: item.mimeType || 'image/jpeg' });
              closeModal();
              onHandlePickedFile?.(file);
              return;
            }
          }
        }
      } catch (err) {
        wsAlert = err?.message || 'Google Photos Picker failed.';
      } finally {
        btn.disabled = false;
        btn.textContent = 'Open Google Photos Picker';
        draw();
      }
    });

    // Tab 3: Contacts & Calendar Quick Jumps
    root.querySelector('#qa-util-exports')?.addEventListener('click', () => onOpenUtilitiesTab?.('exports'));
    root.querySelector('#qa-util-ics')?.addEventListener('click', () => onOpenUtilitiesTab?.('exports'));
    root.querySelector('#qa-util-audit')?.addEventListener('click', () => onOpenUtilitiesTab?.('audit'));
    root.querySelector('#qa-util-exif')?.addEventListener('click', () => onOpenUtilitiesTab?.('exif'));
  }

  draw();
  if (bridgeClient?.isConfigured() && bridgeClient.idToken) {
    refreshGitHubStatus();
  }
}
