/**
 * integrations-modal.js — Clean 3-Tab Integrations, Account & Admin PR Review Hub:
 *   1) Account, Private Vaults & Admin PR Review Queue (Firebase Google Sign-In + Firestore prefs + 1-click PR Approve/Merge)
 *   2) Google Workspace Apps (Docs Keepsake Book, Sheets Household Directory, Calendar Travel Import, Drive Picker)
 *      — strictly follows least-privilege GSI OAuth, in-memory token cache, branded .gsi-material-button,
 *        and mandatory role="dialog" Confirmation Modal before every mutating API call!
 *   3) Contacts & Calendar Quick Access (1-click jump to .vcf, .ics, Contacts Auditor & EXIF Scanner)
 */

import {
  renderGoogleBrandButtonHtml,
  getFirebaseAuthState,
  signInWithFirebaseGoogle,
  signOutFirebase,
  getSavedGoogleClientId,
  setGoogleClientId,
  hasValidAccessToken,
  getAccessToken,
  revokeAccessToken,
  exportKeepsakeToGoogleDoc,
  exportHouseholdsToGoogleSheet,
  importTripsFromGoogleCalendar,
  openGoogleDrivePicker,
  launchGooglePhotosPickerSession,
  buildKeepsakeDocContent,
  buildHouseholdSheetRows,
} from '../integrations/google-workspace.js';
import { formatFeedbackMarkdown } from '../core/feedback-capture.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Renders a mandatory accessible confirmation modal (role="dialog" aria-modal="true")
 * before executing any mutating Google Workspace API call (creating/updating Docs or Sheets).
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
  const close = () => overlay.remove();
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
  registry,
  bridgeClient,
  initialTab = 'account',
  openModal,
  closeModal,
  showToast,
  onSignedInSync,
  onOpenUtilitiesTab,
  onOpenGeneratedTrip,
  onHandlePickedFile,
  onOpenDrafts,
  onJumpToFeedbackContext,
}) {
  let activeTab = initialTab;
  let authError = '';
  let authFallbackUrl = '';
  let wsAlert = '';
  let wsSuccess = null; // { label, url }
  let openPrs = null; // null = not fetched yet, [] = empty, [...] = list
  let prError = '';
  let loadingPrs = false;
  let feedbackItems = null; // null = not fetched yet, [] = empty, [...] = list
  let feedbackError = '';
  let loadingFeedback = false;
  let feedbackFilter = 'open'; // 'open' | 'all'
  const feedbackBlobUrls = new Map(); // path -> objectURL
  let memberVaults = bridgeClient?.profile?.vaults || [];

  openModal(
    'Account, Google Apps & Review Hub',
    'Sign in for synced preferences & private vaults, review family PRs & feedback screenshots, or connect Google Apps.',
    '<div id="integrations-modal-root"></div>'
  );

  const root = document.getElementById('integrations-modal-root');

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
    if (!bridgeClient?.isConfigured() || !bridgeClient.idToken || !active) return;
    loadingFeedback = true;
    feedbackError = '';
    draw();
    try {
      const data = await bridgeClient.listFeedback(active.id);
      feedbackItems = Array.isArray(data?.items) ? data.items : [];
    } catch (err) {
      feedbackItems = [];
      feedbackError = err?.message || 'Unable to load feedback inbox.';
    } finally {
      loadingFeedback = false;
      draw();
      hydrateFeedbackScreenshots(active.id);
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
    const projectId = fb.projectId || 'absolute-airfoil-03zd3';
    const clientId = getSavedGoogleClientId();
    const wsAuthorized = hasValidAccessToken();
    const activeVault = registry.getActive();
    const draftCount = registry.getDraftCount();
    const peopleCount = (tree?.list || []).length;
    const livingCount = (tree?.list || []).filter(p => p.isLiving).length;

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
                  <span style="font-size:12px;color:var(--ink-secondary)">${esc(fb.user.email)} · Firestore Prefs Synced</span>
                </div>
              </div>
              <button id="fb-signout-btn" class="btn-pill btn-pill-secondary" type="button">Sign Out</button>
            </div>
            ${memberVaults.length > 0 ? `<div class="rel-chips" style="margin-top:8px">
              ${memberVaults.map(v => `<span class="rel-chip rel-chip-accent"><small>${esc((v.role || 'member').toUpperCase())}</small><span>${esc(v.title || v.vaultId)}</span></span>`).join('')}
            </div>` : ''}
          </div>`
        : `<div class="util-card">
            <h3>🔐 Sign In for Synced Preferences &amp; Private Family Vaults</h3>
            <p>${fb.configured
              ? 'Sign in with Google to sync your display preferences across devices, access allowlisted private vaults, and review family pull requests.'
              : 'Running in 100% browser-local mode. Open the hosted Cloud Run app (<code>family-tree-studio.cloud.run</code>) to sign in with Google and sync preferences across devices.'}</p>
            ${authError ? `<div class="ws-alert" role="alert">${esc(authError)}</div>` : ''}
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:4px">
              ${fb.configured ? renderGoogleBrandButtonHtml('fb-signin-btn', 'Sign in with Google') : ''}
              ${(fb.isEmbedded || authFallbackUrl) && standaloneUrl
                ? `<a class="btn-pill btn-pill-secondary" href="${esc(authFallbackUrl || standaloneUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Open in Browser to Sign In ↗</a>`
                : ''}
            </div>
          </div>`;

      // Admin PR Review Queue Section (strictly visible to Vault Admins only — dropped for Contributors/Viewers!)
      const activeMembership = activeVault
        ? memberVaults.find(v => v.vaultId === activeVault.id || v.slug === activeVault.id)
        : null;
      const isActiveAdmin = Boolean(
        activeMembership?.role === 'admin' ||
        (!activeMembership && memberVaults.some(v => v.role === 'admin'))
      );

      let prHtml = '';
      if (fb.user && bridgeClient?.isConfigured() && isActiveAdmin) {
        const prCards = loadingPrs
          ? '<p style="font-size:12.5px;color:var(--ink-secondary)">Checking open Pull Requests…</p>'
          : prError
            ? `<div class="ws-alert" role="alert">${esc(prError)}</div>`
            : openPrs === null
              ? '<p style="font-size:12.5px;color:var(--ink-secondary)">Tap <strong>Refresh PR Queue</strong> to check pending family contributions for your active vault.</p>'
              : openPrs.length === 0
                ? '<p style="font-size:12.5px;color:var(--ink-secondary)">No open Pull Requests waiting for review right now.</p>'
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
              <h3>🛡️ Admin PR Review Queue (${esc(activeVault?.label || 'Active Vault')})</h3>
              <button id="pr-refresh-btn" class="btn-pill btn-pill-secondary" type="button" style="height:30px;font-size:12px">Refresh PR Queue</button>
            </div>
            ${prCards}
          </div>`;
      } else if (fb.user && activeMembership && activeMembership.role !== 'admin') {
        prHtml = `
          <div class="util-card" style="margin-top:10px">
            <h3>✏️ ${activeMembership.role === 'contributor' ? 'Family Contributor Access' : 'Read-Only Viewer Access'}</h3>
            <p>${activeMembership.role === 'contributor'
              ? 'Tap any relative in the tree and click <strong>💌 Share</strong> to contribute memories, nicknames, portraits, or life stories — an Archive Admin will review and merge your additions!'
              : 'You have serene read-only access to explore charts, timelines, stories, and maps.'}</p>
          </div>`;
      } else {
        prHtml = `
          <div class="util-card" style="margin-top:10px">
            <h3>🛡️ Admin PR Review Queue</h3>
            <p>When relatives contribute stories, portraits, facts, or trips via a connected private GitHub vault, Admins review incremental commits and approve/merge PRs in 1 click right here.</p>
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

        feedbackInboxHtml = `
          <div class="util-card" style="margin-top:10px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <h3>💬 Admin Feedback Inbox${feedbackItems !== null ? ` (${openCount} open)` : ''}</h3>
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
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

      pane = `${userCard}${prHtml}${feedbackInboxHtml}`;
    } else if (activeTab === 'workspace') {
      const consoleClientsUrl = `https://console.cloud.google.com/auth/clients?project=${encodeURIComponent(projectId)}`;
      const consoleAudienceUrl = `https://console.cloud.google.com/auth/audience?project=${encodeURIComponent(projectId)}`;

      pane = `
        <div class="util-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <h3>☁️ Google Workspace Apps (Client-Side OAuth)</h3>
            <span class="sev-pill ${wsAuthorized ? 'sev-info' : ''}">${wsAuthorized ? 'Authorized (In-Memory)' : 'Not Authorized'}</span>
          </div>
          <p>Directly connect your own Google Docs, Sheets, Calendar, and Drive using least-privilege browser OAuth. Access tokens stay strictly in memory (never saved to disk or localStorage).</p>
          ${wsAlert ? `<div class="ws-alert" role="alert">${esc(wsAlert)}</div>` : ''}
          ${wsSuccess ? `<div class="ws-success"><strong>${esc(wsSuccess.label)}</strong> <a class="ext-link" href="${esc(wsSuccess.url)}" target="_blank" rel="noopener noreferrer">Open in Google ↗</a></div>` : ''}

          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:4px">
            ${renderGoogleBrandButtonHtml('ws-auth-btn', wsAuthorized ? 'Re-authorize Google Workspace' : 'Authorize Google Workspace')}
            ${wsAuthorized ? '<button id="ws-revoke-btn" class="btn-pill btn-pill-secondary" type="button">Disconnect</button>' : ''}
          </div>

          <details class="trip-add-details" style="margin-top:6px" ${!clientId ? 'open' : ''}>
            <summary>${clientId ? 'OAuth Web Client ID configured (click to edit)' : 'Setup: Paste your Google OAuth Web Client ID (.apps.googleusercontent.com)'}</summary>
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
          </details>
        </div>

        <div class="util-grid" style="margin-top:10px">
          <div class="util-card">
            <h3>📄 Keepsake Book → Google Docs</h3>
            <p>Creates a formatted Google Doc containing biographies, stories, pets, and works for up to 40 family members.</p>
            <div class="util-actions">
              <button id="ws-export-doc" class="btn-pill btn-pill-primary" type="button">Export to Google Docs</button>
            </div>
          </div>
          <div class="util-card">
            <h3>📊 Households → Google Sheets</h3>
            <p>Creates a deduplicated Holiday Card &amp; Household Mailing Spreadsheet directly in your Google Drive.</p>
            <div class="util-actions">
              <button id="ws-export-sheet" class="btn-pill btn-pill-primary" type="button">Export to Google Sheets</button>
            </div>
          </div>
          <div class="util-card">
            <h3>✈️ Travel Trips ← Google Calendar</h3>
            <p>Reads travel &amp; located events (read-only) and automatically generates a playable animated map replay!</p>
            <div class="util-actions">
              <button id="ws-import-gcal" class="btn-pill btn-pill-secondary" type="button">Import Travel Trip</button>
            </div>
          </div>
          <div class="util-card">
            <h3>📁 Open Files ← Google Drive Picker</h3>
            <p>Pick a <code>.ged</code> family tree or JPEG photo straight from your Google Drive (zero server upload).</p>
            <div class="util-actions">
              <button id="ws-drive-picker" class="btn-pill btn-pill-secondary" type="button">Open Drive Picker</button>
            </div>
          </div>
          <div class="util-card">
            <h3>📸 Pick Family Photos ← Google Photos Picker</h3>
            <p>Uses Google’s official least-privilege <strong>Photos Picker API</strong> — you choose specific photos inside Google Photos; we never browse your library.</p>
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
            <p>Download Apple/Google Contact Cards with birthdays, addresses, portraits, and computed kinship notes (${livingCount || peopleCount} people).</p>
            <div class="util-actions">
              <button id="qa-util-exports" class="btn-pill btn-pill-primary" type="button">Open Contacts &amp; Calendar Exports</button>
            </div>
          </div>
          <div class="util-card">
            <h3>🔍 Audit Apple / Google Contacts</h3>
            <p>Compare your phone's <code>.vcf</code> or Google <code>.csv</code> against the family tree — then download an Enriched <code>.vcf</code> or stage missing facts in 1 tap!</p>
            <div class="util-actions">
              <button id="qa-util-audit" class="btn-pill btn-pill-primary" type="button">Open Contacts Auditor</button>
            </div>
          </div>
          <div class="util-card">
            <h3>📷 EXIF Photo Scanner → Trip</h3>
            <p>Read JPEG capture dates &amp; GPS coordinates locally to tag portraits or auto-generate an animated Trip Replay.</p>
            <div class="util-actions">
              <button id="qa-util-exif" class="btn-pill btn-pill-secondary" type="button">Open EXIF Photo Scanner</button>
            </div>
          </div>
          <div class="util-card">
            <h3>📅 Family Calendar (.ics)</h3>
            <p>Export yearly recurring birthdays, wedding anniversaries, and ancestor memorials straight into Apple or Google Calendar.</p>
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

    // Tab 1: Firebase Sign-In, PR Queue & Feedback Inbox
    root.querySelector('#fb-signin-btn')?.addEventListener('click', async () => {
      authError = '';
      authFallbackUrl = '';
      try {
        const res = await signInWithFirebaseGoogle();
        if (res?.redirected) return;
        if (onSignedInSync) await onSignedInSync(res);
        memberVaults = bridgeClient?.profile?.vaults || [];
        showToast(`Signed in as ${res.user.displayName}!`);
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
      showToast('Signed out and cleared active session tokens.');
      draw();
    });

    root.querySelector('#pr-refresh-btn')?.addEventListener('click', refreshOpenPrs);
    root.querySelector('#fb-inbox-refresh')?.addEventListener('click', refreshFeedbackInbox);
    root.querySelector('#fb-filter-open')?.addEventListener('click', () => {
      feedbackFilter = 'open';
      draw();
      if (activeVault) hydrateFeedbackScreenshots(activeVault.id);
    });
    root.querySelector('#fb-filter-all')?.addEventListener('click', () => {
      feedbackFilter = 'all';
      draw();
      if (activeVault) hydrateFeedbackScreenshots(activeVault.id);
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
        if (!activeVault) return;
        const nextStatus = btn.dataset.nextStatus;
        btn.disabled = true;
        try {
          await bridgeClient.updateFeedback(activeVault.id, btn.dataset.fbId, { status: nextStatus });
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
      showToast('Disconnected Google Workspace token.');
      draw();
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
}
