/**
 * settings-modal.js — Categorized, Role-Aware Settings Hub (⚙️ Gear Icon).
 *
 * Groups all Studio configuration cleanly into intuitive categories:
 *   1) Branding & Themes (Theme dropdown/cards, Family Crest emblem selector,
 *      Browser Tab Favicon selector + live preview + file-open picker)
 *   2) Display & Privacy (Preferred names/nicknames, flags, dates, places, pets,
 *      sources, framed border, Mask Living People, custom poster title)
 *   3) Account & Apps (Google Sign-In status, clear Role badge, Google Workspace Apps, Tour)
 *   4) Vault Admin Controls (ONLY shown to Vault Admins / Local Owners — automatically
 *      dropped for Contributors & Viewers so relatives never see inaccessible controls!)
 */

import { THEMES, CREST_PACKS, buildFaviconDataUrl } from '../renderers/chart-renderer.js';
import { NAME_LABEL_MODES, getNameRecordLabel } from '../core/share-link.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Pure RBAC role resolver for the currently active vault.
 * Returns: 'admin' | 'contributor' | 'viewer' | 'local' | 'demo'
 */
export function resolveVaultRole(activeVault, bridgeClient) {
  if (!activeVault) return 'local';
  if (activeVault.kind === 'demo' || activeVault.id === 'shire-demo' || activeVault.tree?.meta?.isDemo === true) {
    return 'demo';
  }
  const isRemotePrivate = Boolean(
    activeVault.kind === 'private' ||
    activeVault.source === 'bridge' ||
    activeVault.source === 'cloud-bridge' ||
    activeVault.manifest?.access?.visibility === 'private' ||
    activeVault.isPrivate
  );
  if (!isRemotePrivate) return 'local';

  const memberships = bridgeClient?.profile?.vaults || [];
  const match = memberships.find(v => v.vaultId === activeVault.id || v.slug === activeVault.id);
  if (match?.role === 'admin' || match?.role === 'contributor' || match?.role === 'viewer') {
    return match.role;
  }
  return 'viewer';
}

export function canAdministerVault(role) {
  return role === 'admin' || role === 'local';
}

export function canContributeToVault(role) {
  return role === 'admin' || role === 'contributor' || role === 'local';
}

export function getVisibleSettingsTabs(role) {
  const tabs = [
    { id: 'branding', label: '🎨 Crest, Favicon & Theme' },
    { id: 'display', label: '👁️ Display & Privacy' },
    { id: 'account', label: '☁️ Account & Apps' },
  ];
  if (canAdministerVault(role)) {
    tabs.push({ id: 'admin', label: '👑 Admin Controls' });
  }
  return tabs;
}

const ROLE_META = {
  admin: { badge: '👑 Vault Admin', desc: 'Full access — approve family PRs, invite members, manage allowlist & export merged .GED.' },
  contributor: { badge: '✏️ Family Contributor', desc: 'Explore the full archive and share memories, nicknames, photos & health notes for Admin review. Admin-only controls are hidden.' },
  viewer: { badge: '👁️ Read-Only Viewer', desc: 'Serene read-only access to browse charts, timelines, stories & maps.' },
  local: { badge: '💻 Local Studio Owner', desc: 'Running in your browser (auto-cached across refreshes) — full access to all visual, export & cloud hosting controls.' },
  demo: { badge: '🌿 Public Demo (Read-Only)', desc: 'Exploring The Shire public demo — theme and display tweaks here are temporary preview only and never overwrite your saved preferences or modify the public demo.' },
};

export function renderSettingsModal({
  state,
  activeVault,
  bridgeClient,
  firebaseUser,
  initialTab = 'branding',
  openModal,
  closeModal,
  showToast,
  onSelectTheme,
  onOpenThemeDesigner,
  onSelectCrestPack,
  onChangeFaviconMode,
  onTriggerCustomFaviconFile,
  onResetFavicon,
  onToggleOption,
  onChangeNameLabelMode,
  onChangeCustomTitle,
  onOpenAccountHub,
  onOpenVaultManager,
  onOpenDrafts,
  onStartTour,
}) {
  const role = resolveVaultRole(activeVault, bridgeClient);
  const roleInfo = ROLE_META[role] || ROLE_META.local;
  const visibleTabs = getVisibleSettingsTabs(role);
  let activeTab = visibleTabs.some(t => t.id === initialTab) ? initialTab : 'branding';

  openModal(
    'Studio Settings',
    `${activeVault?.label || 'Family Tree Studio'} · ${roleInfo.badge}`,
    '<div id="settings-modal-root"></div>'
  );

  const root = document.getElementById('settings-modal-root');

  function getActiveFaviconPreviewUrl() {
    const vaultFav = activeVault?.manifest?.branding?.faviconDataUrl || '';
    if (state.faviconMode === 'custom' && state.customFaviconDataUrl) return state.customFaviconDataUrl;
    if (state.faviconMode === 'auto' && vaultFav) return vaultFav;
    const key = (state.faviconMode !== 'auto' && CREST_PACKS[state.faviconMode])
      ? state.faviconMode
      : (state.crestPack || 'classic');
    return buildFaviconDataUrl({ crestPack: key });
  }

  function draw() {
    let pane = '';

    if (activeTab === 'branding') {
      const favPreview = getActiveFaviconPreviewUrl();
      const themeOpts = Object.values(THEMES).map(t =>
        `<option value="${esc(t.id)}" ${!state.customTheme && state.theme === t.id ? 'selected' : ''}>${esc(t.name)}</option>`
      ).join('');
      const crestOpts = Object.values(CREST_PACKS).map(c =>
        `<option value="${esc(c.id)}" ${state.crestPack === c.id ? 'selected' : ''}>${esc(c.name)}</option>`
      ).join('');

      pane = `
        <div class="util-card">
          <h3>🛡️ Family Crest &amp; Browser Tab Favicon</h3>
          <p>Choose your emblem for the top-left badge and browser tab, or upload your own family coat of arms (<code>.svg</code>, <code>.png</code>, or <code>.jpg</code>).</p>

          <div class="settings-brand-preview">
            <div class="settings-fav-box">
              <img src="${esc(favPreview)}" alt="Active browser tab favicon preview" />
            </div>
            <div style="flex:1;min-width:0">
              <strong style="display:block;font-size:13.5px;color:var(--ink-primary)">Active Crest &amp; Tab Icon</strong>
              <span style="font-size:12px;color:var(--ink-muted)">Mode: ${esc(state.faviconMode === 'auto' ? 'Auto (Vault Crest / Selected Emblem)' : state.faviconMode === 'custom' ? 'Custom Uploaded Image' : (CREST_PACKS[state.faviconMode]?.name || state.faviconMode))}</span>
            </div>
          </div>

          <div class="kinship-grid" style="margin-top:8px">
            <div>
              <label class="section-label" for="set-crest-sel">Studio Crest Emblem</label>
              <select id="set-crest-sel" class="studio-input" style="margin-top:4px">${crestOpts}</select>
            </div>
            <div>
              <label class="section-label" for="set-fav-sel">Browser Tab Favicon</label>
              <select id="set-fav-sel" class="studio-input" style="margin-top:4px">
                <option value="auto" ${state.faviconMode === 'auto' ? 'selected' : ''}>Auto (Vault Crest / Emblem)</option>
                <option value="classic" ${state.faviconMode === 'classic' ? 'selected' : ''}>Classic Oak</option>
                <option value="shire" ${state.faviconMode === 'shire' ? 'selected' : ''}>Shire Leaf &amp; Acorn</option>
                <option value="celtic" ${state.faviconMode === 'celtic' ? 'selected' : ''}>Celtic Shamrock</option>
                <option value="heraldic" ${state.faviconMode === 'heraldic' ? 'selected' : ''}>Heraldic Crest Shield</option>
                <option value="compass" ${state.faviconMode === 'compass' ? 'selected' : ''}>Vintage Compass</option>
                <option value="custom" ${state.faviconMode === 'custom' ? 'selected' : ''}>Custom Uploaded Image…</option>
              </select>
            </div>
          </div>

          <div class="util-actions" style="margin-top:8px">
            <button id="set-fav-upload-btn" class="btn-pill btn-pill-primary" type="button">📁 Upload Custom Crest / Favicon…</button>
            ${state.faviconMode !== 'auto' ? '<button id="set-fav-reset-btn" class="btn-pill btn-pill-secondary" type="button">Reset to Auto</button>' : ''}
          </div>
        </div>

        <div class="util-card" style="margin-top:10px">
          <h3>🎨 Accessible Color Theme (WCAG 2.1/2.2 AA)</h3>
          <p>All 6 built-in themes are verified to meet WCAG 2.1/2.2 AA &amp; AAA contrast standards across cards, fans, maps, and HUD controls.</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <select id="set-theme-sel" class="studio-input" style="flex:1;min-width:190px" aria-label="Color theme">${themeOpts}</select>
            <button id="set-custom-theme-btn" class="btn-pill btn-pill-secondary" type="button">+ Custom Theme Designer</button>
          </div>
        </div>
      `;
    } else if (activeTab === 'display') {
      const toggleRow = (id, label, checked, hint = '') => `
        <label class="switch-row">
          <span>${label}${hint ? `<small style="display:block;font-size:11px;color:var(--ink-muted)">${hint}</small>` : ''}</span>
          <input id="set-opt-${id}" data-opt="${id}" class="switch-input" type="checkbox" ${checked ? 'checked' : ''} />
          <span class="switch-track" aria-hidden="true"></span>
        </label>`;
      const activeNameLbl = getNameRecordLabel(state.nameLabelMode || activeVault?.manifest?.defaultNameLabelMode || 'birth');
      const nameModeOpts = Object.values(NAME_LABEL_MODES).map(m =>
        `<option value="${m.id}" ${activeNameLbl.id === m.id ? 'selected' : ''}>${esc(m.optionLabel)}</option>`
      ).join('');

      pane = `
        <div class="util-card">
          <h3>👁️ Card Details &amp; Naming</h3>
          <div style="margin-bottom:10px">
            <label class="section-label" for="set-name-label-mode">Base Name Record Label</label>
            <select id="set-name-label-mode" class="studio-input" style="margin-top:4px">${nameModeOpts}</select>
            <small style="display:block;margin-top:4px;font-size:11px;color:var(--ink-muted)">Controls how the base GEDCOM name is labeled across profiles, search &amp; editors (helpful when relatives legally changed their name after birth or marriage).</small>
          </div>
          <div class="switch-list">
            ${toggleRow('showNicknames', 'Preferred / current names &amp; nicknames (AKA)', state.showNicknames, `Show preferred or married names on cards while preserving each person’s ${activeNameLbl.short.toLowerCase()} in profiles`)}
            ${toggleRow('showFlags', 'Country-of-origin flag emblems', state.showFlags)}
            ${toggleRow('showDates', 'Birth, marriage &amp; death years', state.showDates)}
            ${toggleRow('showPlaces', 'Birthplaces on cards', state.showPlaces)}
            ${toggleRow('showHeaders', 'Pedigree generation headers', state.showHeaders)}
            ${toggleRow('showPets', 'Family pet badges 🐾', state.showPets)}
            ${toggleRow('showStepChildren', 'Step-children &amp; blended families', state.showStepChildren !== false, 'Show spouse children and their families across Descendants, Hourglass, Bowtie &amp; Extended Family views with subtle dashed connectors')}
            ${toggleRow('showSources', 'Source citation badges', state.showSources)}
            ${toggleRow('posterFrame', 'Framed archival poster border', state.posterFrame)}
          </div>
        </div>

        <div class="util-card" style="margin-top:10px">
          <h3>🔒 Privacy &amp; Poster Title</h3>
          <div class="switch-list">
            ${toggleRow('maskLiving', 'Mask living people (Privacy Mode)', state.maskLiving, 'Hides names, dates, portraits & locations for living relatives before printing or screen-sharing')}
          </div>
          <div style="margin-top:8px">
            <label class="section-label" for="set-custom-title">Custom Poster Title</label>
            <input id="set-custom-title" class="studio-input" style="margin-top:4px" type="text" value="${esc(state.customTitle || '')}" placeholder="Auto (e.g. Ancestors of …)" />
          </div>
        </div>
      `;
    } else if (activeTab === 'account') {
      pane = `
        <div class="util-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <h3>${roleInfo.badge}</h3>
            <span class="sev-pill sev-info">${esc(activeVault?.label || 'Local Vault')}</span>
          </div>
          <p>${esc(roleInfo.desc)}</p>
          ${firebaseUser
            ? `<div style="font-size:12.5px;color:var(--ink-secondary);margin-top:4px">Signed in as <strong>${esc(firebaseUser.displayName || firebaseUser.email)}</strong> (${esc(firebaseUser.email)})</div>`
            : '<div style="font-size:12.5px;color:var(--ink-secondary);margin-top:4px">Not signed into Google — preferences are saved locally in this browser.</div>'}
          <div class="util-actions" style="margin-top:8px">
            <button id="set-open-account-btn" class="btn-pill btn-pill-primary" type="button">☁️ Manage Account &amp; Google Apps</button>
            <button id="set-restart-tour-btn" class="btn-pill btn-pill-secondary" type="button">✨ Restart Guided Walkthrough</button>
          </div>
        </div>
      `;
    } else if (activeTab === 'admin' && canAdministerVault(role)) {
      pane = `
        <div class="util-card">
          <h3>👑 Vault Admin Controls (${esc(activeVault?.label || 'Active Vault')})</h3>
          <p>Only visible to Vault Admins &amp; Local Owners. Contributors and Viewers never see these controls.</p>
          <div class="settings-admin-grid">
            <button id="set-admin-invites" class="settings-action-tile" type="button">
              <strong>👥 Family Group &amp; Invites</strong>
              <span>Add allowlisted emails, pick each person’s starting tree node, and send invite emails.</span>
            </button>
            <button id="set-admin-prs" class="settings-action-tile" type="button">
              <strong>🛡️ Admin PR Review Queue</strong>
              <span>Review, approve &amp; merge family stories, nicknames, photos, and health notes in 1 click.</span>
            </button>
            <button id="set-admin-drafts" class="settings-action-tile" type="button">
              <strong>📦 Pending Shares &amp; Export .GED</strong>
              <span>Inspect staged edits or export a complete merged GEDCOM (.ged) archive locally.</span>
            </button>
            <button id="set-admin-vaults" class="settings-action-tile" type="button">
              <strong>🔐 Trees, Federation &amp; Setup Wizard</strong>
              <span>Switch trees, join private subtrees in RAM, or configure a new private vault repo.</span>
            </button>
          </div>
        </div>
      `;
    }

    const demoReadOnlyNote = role === 'demo'
      ? `<div class="util-card" style="margin-bottom:10px;padding:9px 12px;border-color:var(--glass-border-strong);background:rgba(30,63,53,0.06);font-size:12px;color:var(--ink-secondary)">
           🌿 <strong>Public Demo Preview:</strong> You can try themes and display switches freely here — changes on <em>The Shire</em> are temporary for this view only and never overwrite your saved account preferences.
         </div>`
      : '';

    root.innerHTML = `
      <div class="seg-control settings-tab-bar" style="margin-bottom:10px;--stab-cols:${visibleTabs.length}">
        ${visibleTabs.map(t => `<button class="seg-btn ${activeTab === t.id ? 'active' : ''}" data-stab="${t.id}" type="button">${t.label}</button>`).join('')}
      </div>
      ${demoReadOnlyNote}
      ${pane}
    `;

    root.querySelectorAll('[data-stab]').forEach(btn => {
      btn.addEventListener('click', () => { activeTab = btn.dataset.stab; draw(); });
    });

    // Branding listeners
    root.querySelector('#set-crest-sel')?.addEventListener('change', (e) => {
      onSelectCrestPack?.(e.target.value);
      draw();
    });
    root.querySelector('#set-fav-sel')?.addEventListener('change', (e) => {
      const mode = e.target.value;
      if (mode === 'custom' && !state.customFaviconDataUrl) {
        onTriggerCustomFaviconFile?.(() => draw());
        return;
      }
      onChangeFaviconMode?.(mode);
      draw();
    });
    root.querySelector('#set-fav-upload-btn')?.addEventListener('click', () => {
      onTriggerCustomFaviconFile?.(() => draw());
    });
    root.querySelector('#set-fav-reset-btn')?.addEventListener('click', () => {
      onResetFavicon?.();
      draw();
    });
    root.querySelector('#set-theme-sel')?.addEventListener('change', (e) => {
      onSelectTheme?.(e.target.value);
      showToast(`Switched theme to ${THEMES[e.target.value]?.name || e.target.value}`);
    });
    root.querySelector('#set-custom-theme-btn')?.addEventListener('click', () => {
      closeModal();
      onOpenThemeDesigner?.();
    });

    // Display & Privacy listeners
    root.querySelector('#set-name-label-mode')?.addEventListener('change', (e) => {
      const next = e.target.value;
      onChangeNameLabelMode?.(next);
      showToast(`Base name records labeled as “${getNameRecordLabel(next).short}”`);
      draw();
    });
    root.querySelectorAll('[data-opt]').forEach(inp => {
      inp.addEventListener('change', () => {
        onToggleOption?.(inp.dataset.opt, inp.checked);
      });
    });
    root.querySelector('#set-custom-title')?.addEventListener('input', (e) => {
      onChangeCustomTitle?.(e.target.value);
    });

    // Account listeners
    root.querySelector('#set-open-account-btn')?.addEventListener('click', () => {
      onOpenAccountHub?.('account');
    });
    root.querySelector('#set-restart-tour-btn')?.addEventListener('click', () => {
      closeModal();
      onStartTour?.();
    });

    // Admin listeners
    root.querySelector('#set-admin-invites')?.addEventListener('click', () => onOpenVaultManager?.('members'));
    root.querySelector('#set-admin-prs')?.addEventListener('click', () => onOpenAccountHub?.('account'));
    root.querySelector('#set-admin-drafts')?.addEventListener('click', () => onOpenDrafts?.());
    root.querySelector('#set-admin-vaults')?.addEventListener('click', () => onOpenVaultManager?.('vaults'));
  }

  draw();
}
