/**
 * vault-modals.js — Multi-Tree Switcher, Client-Side Vault Federation ("Join Trees in RAM"),
 * Family Group & Invites Manager, Private Vault Setup Wizard, Draft Basket + PR Preview / Submit,
 * Admin Review Queue, and In-App Add Memory / Fact / Pet / Voice / Bio Quick-Import Modal.
 */

import { compileMergedGedcom } from '../core/gedcom-compiler.js';
import { displayName } from '../core/gedcom-parser.js';
import { enhancePersonSelect } from './person-picker.js';
import { resolveVaultRole, canAdministerVault } from './settings-modal.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function downloadText(content, filename, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

/**
 * Deterministic Bio / Obituary Quick-Importer:
 * Extracts years, places, occupations, and military notes from pasted text (zero AI / zero upload!).
 */
export function parseBioTextToFacts(bioText) {
  const text = String(bioText || '').trim();
  if (!text) return [];
  const facts = [];
  const sentences = text.split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean);

  for (const s of sentences) {
    const yearMatch = s.match(/\b(1[789]\d{2}|20[0-2]\d)\b/);
    const year = yearMatch ? yearMatch[1] : '';
    const placeMatch = s.match(/\b(?:in|to|at|from)\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,2}(?:,\s*[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+)?)?)/);
    const place = placeMatch ? placeMatch[1].replace(/[.,;]+$/, '') : '';

    if (/\b(served|army|navy|air force|marines|coast guard|military|regiment|wwii|world war|veteran)\b/i.test(s)) {
      facts.push({ tag: '_MILT', label: 'Military Service', date: year, value: s.slice(0, 120), place });
    } else if (/\b(graduated|university|college|degree|high school|academy|studied)\b/i.test(s)) {
      facts.push({ tag: 'GRAD', label: 'Education', date: year, value: s.slice(0, 120), place });
    } else if (/\b(worked|engineer|nurse|teacher|doctor|realtor|owner|director|manager|professor|carpenter|farmer|pilot|architect|author)\b/i.test(s)) {
      facts.push({ tag: 'OCCU', label: 'Occupation', date: year, value: s.slice(0, 120), place });
    } else if (/\b(moved|lived|resided|settled|relocated|home in)\b/i.test(s)) {
      facts.push({ tag: 'RESI', label: 'Residence', date: year, value: s.slice(0, 120), place });
    } else if (year) {
      facts.push({ tag: 'EVEN', label: 'Life Milestone', date: year, value: s.slice(0, 120), place });
    }
  }
  return facts.slice(0, 8);
}

export function renderTreeSwitcherModal({
  registry,
  bridgeClient,
  openModal,
  closeModal,
  onSelectVault,
  onActivateFederatedTree,
  onTriggerUpload,
  onTriggerMediaFolder,
  onUnlockPrivateVault,
  onLoadedRemoteVault,
  initialTab = 'vaults',
  showToast,
}) {
  let activeTab = initialTab;

  openModal(
    'Family Trees, Federation & Private Vaults',
    'Switch trees, join private subtrees in local RAM, manage your Family Group & invites, or connect a private GitHub vault.',
    '<div id="vault-hub-root"></div>'
  );

  const root = document.getElementById('vault-hub-root');

  function draw() {
    const vaults = registry.listVaults();
    const active = registry.getActive();
    const loadedIds = new Set(vaults.map(v => v.id));
    const cloudVaults = (bridgeClient?.profile?.vaults || []).filter(v => !loadedIds.has(v.vaultId));

    let paneHtml = '';

    if (activeTab === 'vaults') {
      const kindLabel = (v) => {
        if (v.kind === 'demo') return 'Public Vault (./vaults/shire-demo)';
        if (v.kind === 'private') return 'Private Family Archive (Signed In)';
        if (v.kind === 'remote') return 'Remote Vault Repository';
        return 'Loaded Locally (.ged)';
      };
      const rows = vaults.map(v => `
        <button class="audit-row ${v.id === active?.id ? 'vault-active' : ''}" type="button" data-pick-vault="${esc(v.id)}">
          <div>
            <strong>${esc(v.label)}</strong>
            <div style="font-size:12px;color:var(--ink-secondary)">${v.tree.stats.people.toLocaleString()} people · ${v.tree.stats.families.toLocaleString()} families · ${kindLabel(v)}</div>
          </div>
          <span class="sev-pill ${v.id === active?.id ? 'sev-info' : ''}">${v.id === active?.id ? 'Active' : 'Open'}</span>
        </button>
      `).join('');

      const privateRows = cloudVaults.length > 0 ? `
        <div class="insp-section">
          <h3>Private Archives Available (${cloudVaults.length})</h3>
          <div class="audit-list">
            ${cloudVaults.map(v => `
              <button class="audit-row" type="button" data-unlock-private="${esc(v.vaultId)}">
                <div>
                  <strong>🔐 ${esc(v.title || v.vaultId)}</strong>
                  <div style="font-size:12px;color:var(--ink-secondary)">Allowlisted (${esc(v.role || 'member')}) · Click to stream securely</div>
                </div>
                <span class="sev-pill sev-info">Unlock</span>
              </button>
            `).join('')}
          </div>
        </div>
      ` : '';

      paneHtml = `
        ${privateRows}
        <div class="insp-section">
          <h3>Loaded Trees (${vaults.length})</h3>
          <div class="audit-list">${rows}</div>
        </div>
        <div class="util-card">
          <h3>🔗 Open Public Vault Repository URL</h3>
          <p>Load any public GitHub vault matching <code>tree.manifest.json</code> + <code>tree.ged</code> (identical schema to private family vaults).</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <input id="ts-remote-url" class="studio-input" style="flex:1;min-width:190px" type="url" placeholder="https://github.com/owner/family-vault-repo" />
            <button id="ts-remote-load" class="btn-pill btn-pill-secondary" type="button">Load Vault</button>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
          <button id="ts-open-ged" class="btn-pill btn-pill-primary" type="button">+ Open Local .GED File</button>
          <button id="ts-load-media" class="btn-pill btn-pill-secondary" type="button">📷 Load Photos Folder</button>
          <button id="ts-new-vault" class="btn-pill btn-pill-secondary" type="button">Private Vault Setup Wizard</button>
        </div>
      `;
    } else if (activeTab === 'federate') {
      if (vaults.length < 2) {
        paneHtml = `
          <div class="util-card">
            <h3>🧬 Join Private Subtrees or Friend Trees (RAM-Only)</h3>
            <p>Load a second <code>.ged</code> file (for example, your mom's side or a friend tree) to stitch two vaults together strictly inside your browser's local memory — with <strong>zero cross-repo data leakage</strong>.</p>
            <div class="util-actions">
              <button id="fed-add-ged" class="btn-pill btn-pill-primary" type="button">+ Load 2nd .GED to Join</button>
              <button id="fed-load-sample" class="btn-pill btn-pill-secondary" type="button">Try Sample Friend / Extended Subtree</button>
            </div>
          </div>
        `;
      } else {
        const vA = vaults[0];
        const vB = vaults[1];
        const optsFor = (v) => v.tree.list.slice(0, 150).map(p => `<option value="${esc(v.id)}:${esc(p.id)}">${esc(displayName(p, false))}</option>`).join('');
        paneHtml = `
          <div class="util-card">
            <h3>🧬 Stitch Vaults in Local Memory (Zero Cross-Repo Leakage)</h3>
            <p>Declare a <strong>same_person</strong> bridge linking a person across two vaults. Edits always route strictly back to each node's owning vault.</p>
            <div class="kinship-grid">
              <div>
                <label class="section-label" for="fed-left">Person in ${esc(vA.label)}</label>
                <select id="fed-left" class="studio-input" style="margin-top:5px">${optsFor(vA)}</select>
              </div>
              <div>
                <label class="section-label" for="fed-right">Same Person in ${esc(vB.label)}</label>
                <select id="fed-right" class="studio-input" style="margin-top:5px">${optsFor(vB)}</select>
              </div>
            </div>
            <div class="util-actions" style="margin-top:6px">
              <button id="fed-join-btn" class="btn-pill btn-pill-primary" type="button">View Unified Joined Tree</button>
              <button id="fed-add-ged" class="btn-pill btn-pill-secondary" type="button">+ Load Another .GED</button>
            </div>
          </div>
        `;
      }
    } else if (activeTab === 'members') {
      const admins = active?.admins || active?.manifest?.access?.admins || [];
      const localInvites = active?._localInvites || [];
      const bridgeUrl = bridgeClient?.getBridgeUrl() || '';
      const peopleOpts = (active?.tree?.list || []).slice(0, 160).map(p => `<option value="${esc(p.id)}">${esc(displayName(p, false))}</option>`).join('');
      const lastInvited = localInvites[localInvites.length - 1]?.email || '';

      paneHtml = `
        <div class="util-card">
          <h3>👥 Family Group &amp; Invites (${esc(active?.label || 'Active Vault')})</h3>
          <p>Adding a relative grants them <strong>instant allowlist access</strong> when they sign in with Google (no automated email is sent — use <strong>✉️ Open Invite Email</strong> or <strong>Copy Invite Message</strong> below to share the link!).</p>
          <div class="rel-chips">
            ${admins.map(a => `<span class="rel-chip rel-chip-accent"><small>ADMIN</small><span>${esc(a)}</span></span>`).join('') || '<span class="rel-chip">Local Owner (Admin)</span>'}
            ${localInvites.map(i => `<span class="rel-chip"><small>${esc(i.role.toUpperCase())}</small><span>${esc(i.email)}</span></span>`).join('')}
          </div>
          <div class="kinship-grid" style="margin-top:6px">
            <input id="inv-email" class="studio-input" type="email" placeholder="relative@example.com" />
            <select id="inv-role" class="studio-input">
              <option value="contributor">Contributor (Submit PRs)</option>
              <option value="viewer">Viewer (Read Only)</option>
              <option value="admin">Admin (Approve PRs &amp; Invite)</option>
            </select>
          </div>
          <select id="inv-node" class="studio-input">
            <option value="">Optional: Center on relative's tree node…</option>
            ${peopleOpts}
          </select>
          <div class="util-actions">
            <button id="inv-add-btn" class="btn-pill btn-pill-primary" type="button">+ Grant Access</button>
            <button id="inv-mailto-btn" class="btn-pill btn-pill-secondary" type="button" data-last-email="${esc(lastInvited)}">✉️ Open Invite Email</button>
            <button id="inv-copy-btn" class="btn-pill btn-pill-secondary" type="button">Copy Invite Message</button>
          </div>
        </div>

        <div class="util-card" style="margin-top:8px">
          <h3>☁️ Connect Hermetic Cloud Run Auth &amp; PR Bridge</h3>
          <p>Optional: point to your deployed private Cloud Run bridge (<code>backend/server.mjs</code>) for live invite-only sign-in &amp; 1-click GitHub PR approval.</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <input id="cb-url" class="studio-input" style="flex:1;min-width:190px" type="url" value="${esc(bridgeUrl)}" placeholder="https://family-bridge-xxxx.run.app" />
            <button id="cb-save" class="btn-pill btn-pill-secondary" type="button">Save Bridge URL</button>
          </div>
        </div>
      `;
    }

    const activeRole = resolveVaultRole(active, bridgeClient);
    const showAdminTab = canAdministerVault(activeRole);
    if (!showAdminTab && activeTab === 'members') {
      activeTab = 'vaults';
      draw();
      return;
    }

    root.innerHTML = `
      <div class="seg-control" style="margin-bottom:10px;grid-template-columns:repeat(${showAdminTab ? 3 : 2}, minmax(0, 1fr))">
        <button class="seg-btn ${activeTab === 'vaults' ? 'active' : ''}" data-vtab="vaults" type="button">Trees &amp; Vaults</button>
        <button class="seg-btn ${activeTab === 'federate' ? 'active' : ''}" data-vtab="federate" type="button">Join Trees (${vaults.length})</button>
        ${showAdminTab ? `<button class="seg-btn ${activeTab === 'members' ? 'active' : ''}" data-vtab="members" type="button">Family Group &amp; Invites</button>` : ''}
      </div>
      ${paneHtml}
    `;

    root.querySelectorAll('[data-vtab]').forEach(b => {
      b.addEventListener('click', () => { activeTab = b.dataset.vtab; draw(); });
    });

    // Upgrade person dropdowns into full-tree type-to-search comboboxes!
    const invNodeSel = root.querySelector('#inv-node');
    if (invNodeSel && active?.tree?.list?.length) {
      enhancePersonSelect(invNodeSel, active.tree.list, {
        placeholder: 'Optional: Type relative’s full name to center their tree…',
        allowClear: true,
      });
    }
    if (activeTab === 'federate' && vaults.length >= 2) {
      const fedLeft = root.querySelector('#fed-left');
      const fedRight = root.querySelector('#fed-right');
      if (fedLeft && vaults[0]?.tree?.list?.length) {
        enhancePersonSelect(fedLeft, vaults[0].tree.list, {
          valueFn: (p) => `${vaults[0].id}:${p.id}`,
          placeholder: `Type name in ${vaults[0].label}…`,
          allowClear: false,
        });
      }
      if (fedRight && vaults[1]?.tree?.list?.length) {
        enhancePersonSelect(fedRight, vaults[1].tree.list, {
          valueFn: (p) => `${vaults[1].id}:${p.id}`,
          placeholder: `Type name in ${vaults[1].label}…`,
          allowClear: false,
        });
      }
    }

    root.querySelectorAll('[data-pick-vault]').forEach(btn => {
      btn.addEventListener('click', () => { closeModal(); onSelectVault(btn.dataset.pickVault); });
    });
    root.querySelectorAll('[data-unlock-private]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const vid = btn.dataset.unlockPrivate;
        btn.disabled = true;
        closeModal();
        await onUnlockPrivateVault?.(vid);
      });
    });
    root.querySelector('#ts-open-ged')?.addEventListener('click', () => { closeModal(); onTriggerUpload(); });
    root.querySelector('#ts-load-media')?.addEventListener('click', () => { closeModal(); onTriggerMediaFolder?.(); });
    root.querySelector('#fed-add-ged')?.addEventListener('click', () => { closeModal(); onTriggerUpload(); });
    root.querySelector('#ts-remote-load')?.addEventListener('click', async () => {
      const url = root.querySelector('#ts-remote-url')?.value.trim();
      if (!url) { showToast('Enter a vault URL or GitHub repo URL.'); return; }
      try {
        showToast('Loading vault manifest & tree.ged…');
        const entry = await registry.loadRemoteVault(url);
        closeModal();
        if (onLoadedRemoteVault) onLoadedRemoteVault(entry);
      } catch (err) {
        showToast(`Could not load vault: ${err.message}`);
      }
    });
    root.querySelector('#ts-new-vault')?.addEventListener('click', () => {
      renderNewVaultWizard({ registry, openModal, showToast });
    });

    // Sample Friend / Extended Subtree for testing RAM-only Federation immediately!
    root.querySelector('#fed-load-sample')?.addEventListener('click', () => {
      const sampleExt = `0 HEAD
1 SOUR Rivendell & Fellowship Chronicle
2 _TREE Rivendell Friends & Extended Subtree
1 GEDC
2 VERS 5.5.1
0 @F_E1@ FAM
1 HUSB @E2@
1 CHIL @E1@
0 @E1@ INDI
1 NAME Frodo /Baggins/
1 SEX M
1 BIRT
2 DATE 22 Sep 1368
2 PLAC Brandy Hall, Buckland, The Shire
1 EVEN Joined the Fellowship of the Ring at Elrond's Council
2 DATE 25 Oct 1418
2 PLAC Rivendell, Gondor
1 FAMC @F_E1@
0 @E2@ INDI
1 NAME Elrond /Half-elven/
1 SEX M
1 OCCU Lord of Rivendell (Honorary Mentor)
1 FAMS @F_E1@
0 TRLR`;
      registry.addLocalGedcom(sampleExt, 'rivendell-friends.ged', 'Rivendell Friends (Private Subtree)');
      draw();
      showToast('Loaded private sample subtree! Pick bridge people below to join in RAM.');
    });

    root.querySelector('#fed-join-btn')?.addEventListener('click', () => {
      const left = root.querySelector('#fed-left')?.value;
      const right = root.querySelector('#fed-right')?.value;
      const ids = vaults.map(v => v.id);
      if (left && right) registry.addBridge({ left, right, type: 'same_person' });
      const joined = registry.getFederatedView(ids);
      if (joined && onActivateFederatedTree) {
        closeModal();
        onActivateFederatedTree(joined);
        showToast(`Joined ${ids.length} vaults in local RAM (${joined.stats.people} unified people)!`);
      }
    });

    root.querySelector('#inv-add-btn')?.addEventListener('click', async () => {
      const email = root.querySelector('#inv-email').value.trim().toLowerCase();
      const role = root.querySelector('#inv-role').value;
      const personId = root.querySelector('#inv-node').value || null;
      if (!email || !email.includes('@')) { showToast('Enter a valid email address.'); return; }
      if (bridgeClient?.isConfigured() && bridgeClient.idToken && active) {
        try {
          await bridgeClient.inviteMembers(active.id, [{ email, role, personId }]);
        } catch (err) {
          showToast(`Bridge invite error: ${err.message}`);
          return;
        }
      }
      if (active) {
        active._localInvites = [...(active._localInvites || []).filter(i => i.email !== email), { email, role, personId }];
      }
      draw();
      showToast(`Granted ${role} access to ${email}! Click "Open Invite Email" or "Copy Invite Message" to share the link.`);
    });

    root.querySelector('#inv-mailto-btn')?.addEventListener('click', () => {
      const typed = root.querySelector('#inv-email')?.value.trim() || '';
      const targetEmail = typed || root.querySelector('#inv-mailto-btn')?.dataset.lastEmail || '';
      const subject = encodeURIComponent(`You're invited to ${active?.label || 'our Family Archive'}!`);
      const body = encodeURIComponent(
        `Hi!\n\nYou've been granted access to "${active?.label || 'our Family Archive'}" in Family Tree Studio.\n\nOpen the link below and sign in with your Google account (${targetEmail || 'your email'}) to explore portraits, life stories, maps, and add your own memories:\n\n${window.location.href}\n`
      );
      window.location.href = `mailto:${encodeURIComponent(targetEmail)}?subject=${subject}&body=${body}`;
    });

    root.querySelector('#inv-copy-btn')?.addEventListener('click', async () => {
      const msg = `You're invited to explore and add memories to "${active?.label || 'our Family Archive'}" in Family Tree Studio! Sign in with Google at: ${window.location.href}`;
      try { await navigator.clipboard.writeText(msg); showToast('Copied Family Group invite message!'); }
      catch { showToast('Invite link ready to share.'); }
    });

    root.querySelector('#cb-save')?.addEventListener('click', () => {
      const u = root.querySelector('#cb-url').value.trim();
      bridgeClient?.setBridgeUrl(u);
      showToast(u ? 'Saved Cloud Run Bridge URL!' : 'Cleared Cloud Bridge URL (Local Mode).');
    });
  }

  draw();
}

export function renderNewVaultWizard({ registry, openModal, showToast }) {
  const active = registry.getActive();
  const defaultSlug = (active?.tree?.meta?.treeName || 'my-family-archive')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'my-family-archive';

  openModal(
    'Private Family Vault Setup Wizard',
    'Configure your Admin Group & enabled modules to generate a ready-to-push private vault manifest.',
    `
      <div class="panel-section">
        <label class="section-label" for="vw-title">Vault Display Title</label>
        <input id="vw-title" class="studio-input" type="text" value="${esc(active?.tree?.meta?.treeName || 'My Family Archive')}" />
      </div>
      <div class="panel-section">
        <label class="section-label" for="vw-repo">Private Repository Name</label>
        <input id="vw-repo" class="studio-input" type="text" value="${esc(defaultSlug)}" />
      </div>
      <div class="panel-section">
        <label class="section-label" for="vw-admins">Admin Group (comma-separated emails who can approve PRs &amp; invite family)</label>
        <input id="vw-admins" class="studio-input" type="text" placeholder="archivist@example.com, co-admin@example.com" />
      </div>
      <div class="panel-section">
        <label class="section-label" for="vw-invites">Initial Family Invite Emails (optional — Contributor role)</label>
        <input id="vw-invites" class="studio-input" type="text" placeholder="sister@example.com, cousin@example.com" />
      </div>
      <div class="panel-section">
        <div class="section-label">Enabled Heirloom Modules</div>
        <div class="rel-chips">
          <label class="rel-chip"><input id="vm-pets" type="checkbox" checked /> Pets</label>
          <label class="rel-chip"><input id="vm-anc" type="checkbox" checked /> Ancestry Links</label>
          <label class="rel-chip"><input id="vm-maps" type="checkbox" checked /> Maps &amp; Street View</label>
          <label class="rel-chip"><input id="vm-vets" type="checkbox" checked /> Veterans Roll</label>
          <label class="rel-chip"><input id="vm-trips" type="checkbox" checked /> Trip Replay</label>
          <label class="rel-chip"><input id="vm-dna" type="checkbox" checked /> DNA Summaries</label>
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button id="vw-download-manifest" class="btn-pill btn-pill-primary" type="button">Download tree.manifest.json</button>
        <button id="vw-copy-cli" class="btn-pill btn-pill-secondary" type="button">Copy Auto-Provision Command</button>
      </div>
    `
  );

  const buildManifest = () => {
    const title = document.getElementById('vw-title').value.trim() || 'My Family Archive';
    const repo = document.getElementById('vw-repo').value.trim() || 'my-family-archive';
    const admins = document.getElementById('vw-admins').value.split(',').map(s => s.trim()).filter(Boolean);
    const invites = document.getElementById('vw-invites').value.split(',').map(s => s.trim()).filter(Boolean);
    return {
      schema: 'family-tree-studio.vault.v1',
      vaultId: repo,
      title,
      defaultTheme: 'parchment',
      crestPack: 'classic',
      access: {
        admins: admins.length ? admins : ['owner@example.com'],
        invitedContributors: invites,
        defaultMemberRole: 'contributor',
        requirePrApproval: true,
      },
      modules: {
        pets: document.getElementById('vm-pets').checked,
        ancestryLinks: document.getElementById('vm-anc').checked,
        mapsAndStreetView: document.getElementById('vm-maps').checked,
        veteransRoll: document.getElementById('vm-vets').checked,
        trips: document.getElementById('vm-trips').checked,
        dnaSummary: document.getElementById('vm-dna').checked,
      },
      files: { gedcom: 'tree.ged', patches: [], stories: [], pets: [], works: [], heirlooms: [], dna: [], relations: [], trips: [], events: [], portraits: {} },
      createdAt: new Date().toISOString(),
    };
  };

  document.getElementById('vw-download-manifest')?.addEventListener('click', () => {
    const m = buildManifest();
    downloadText(JSON.stringify(m, null, 2) + '\n', 'tree.manifest.json', 'application/json');
    showToast(`Downloaded tree.manifest.json for "${m.title}"!`);
  });
  document.getElementById('vw-copy-cli')?.addEventListener('click', async () => {
    const m = buildManifest();
    const cmd = `python3 scripts/provision-vault.py --out ./${m.vaultId} --ged ./my-tree.ged --media-dir ./my-tree_media --include-docs --vault-id "${m.vaultId}" --title "${m.title}" --admins "${m.access.admins.join(',')}"`;
    try { await navigator.clipboard.writeText(cmd); showToast('Copied vault provisioning command!'); }
    catch { showToast('Command ready in scripts/provision-vault.py'); }
  });
}

export function renderDraftBasketModal({ registry, bridgeClient, openModal, showToast }) {
  const active = registry.getActive();
  const count = registry.getDraftCount();
  const storyItems = Object.entries(active.draft.stories).flatMap(([pid, list]) => {
    const name = displayName(active.tree.individuals.get(pid), false);
    return list.map(s => `<li><strong>Story for ${esc(name)}:</strong> ${esc(s.title)}${s.audioDataUrl ? ' (🎙️ Voice clip attached)' : ''}</li>`);
  });
  const factItems = Object.entries(active.draft.patches).flatMap(([pid, p]) => {
    const name = displayName(active.tree.individuals.get(pid), false);
    const items = [];
    if (p.preferredName || (p.nicknames?.length > 0)) {
      const desc = [
        p.preferredName ? `Goes by "${p.preferredName}"` : '',
        p.nicknames?.length ? `AKA: ${p.nicknames.join(', ')}` : '',
      ].filter(Boolean).join(' · ');
      items.push(`<li><strong>Preferred Name for ${esc(name)}:</strong> ${esc(desc)}</li>`);
    }
    for (const e of (p.events || [])) {
      items.push(`<li><strong>Fact for ${esc(name)}:</strong> ${esc(e.label)} ${esc(e.date || '')} ${esc(e.place || '')}</li>`);
    }
    return items;
  });
  const petItems = active.draft.pets.map(pt => `<li><strong>Pet added:</strong> 🐾 ${esc(pt.name)} (${esc(pt.species)})</li>`);
  const photoItems = Object.keys(active.draft.portraits || {}).map(pid => {
    const name = displayName(active.tree.individuals.get(pid), false);
    return `<li><strong>Portrait updated:</strong> ${esc(name)}</li>`;
  });
  const tripItems = (active.draft.trips || []).map(tr =>
    `<li><strong>Animated Trip 🗺️:</strong> ${esc(tr.title)} (${(tr.stops || []).length} stops)</li>`
  );
  const all = [...storyItems, ...factItems, ...petItems, ...photoItems, ...tripItems];
  const hasBridge = Boolean(bridgeClient?.isConfigured() && bridgeClient?.idToken);

  openModal(
    `Draft Basket & PR Queue (${count} Pending Edit${count === 1 ? '' : 's'})`,
    'Every story, fact, portrait, voice clip, or pet is staged cleanly as incremental commits for Admin PR approval or local .GED export.',
    `
      ${all.length ? `<ul class="source-list" style="font-size:13px">${all.join('')}</ul>` : '<p style="margin:0;color:var(--ink-secondary)">No pending local edits yet. Click any person in the tree and tap <strong>+ Memory</strong> to contribute!</p>'}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
        ${hasBridge && count > 0 ? `<button id="db-submit-pr" class="btn-pill btn-pill-primary" type="button">Submit Pull Request for Review</button>` : ''}
        <button id="db-export-ged" class="btn-pill ${hasBridge && count > 0 ? 'btn-pill-secondary' : 'btn-pill-primary'}" type="button">Export Merged .GED File</button>
        <button id="db-export-patch" class="btn-pill btn-pill-secondary" type="button" ${count === 0 ? 'disabled' : ''}>Download PR Patch (.json)</button>
      </div>
    `
  );

  const slug = (active.id || 'family').replace(/[^a-z0-9-]+/gi, '-');
  document.getElementById('db-submit-pr')?.addEventListener('click', async () => {
    try {
      showToast('Creating branch & incremental commits…');
      const res = await bridgeClient.submitDraftPr(active.id, active.draft);
      showToast(`Opened Pull Request #${res.prNumber} (${res.commitCount} commits) for Admin approval!`);
    } catch (err) {
      showToast(`PR submission failed: ${err.message}`);
    }
  });
  document.getElementById('db-export-ged')?.addEventListener('click', () => {
    const ged = compileMergedGedcom(active.tree, active.draft);
    downloadText(ged, `${slug}-merged.ged`, 'text/plain;charset=utf-8');
    showToast('Exported standards-compliant merged .GED file!');
  });
  document.getElementById('db-export-patch')?.addEventListener('click', () => {
    downloadText(registry.exportDraftBundleJson(), `${slug}-draft-patch.json`, 'application/json');
    showToast('Downloaded PR-ready draft patch JSON!');
  });
}

export function renderAddContributionModal({
  person,
  registry,
  bridgeClient = null,
  activeVault = null,
  initialTab = 'story',
  initialFactTag = '',
  openModal,
  closeModal,
  onSaved,
  showToast,
}) {
  const name = displayName(person, false);
  const vault = activeVault || registry.getActive();
  const canShareLive = Boolean(
    bridgeClient?.isConfigured?.() &&
    bridgeClient?.idToken &&
    vault?.kind === 'private'
  );
  const signedInName = bridgeClient?.user?.displayName || bridgeClient?.profile?.name || '';
  const primaryLabel = canShareLive ? '💌 Share with Family' : 'Save to This Tree';

  openModal(
    `💌 Share a Memory for ${name}`,
    canShareLive
      ? 'Add a memory, family lore, photo, or health note — tapping Share with Family sends it quietly to the family archive for quick approval.'
      : 'Saved right away in your browser session (never uploaded without your consent).',
    `
      <div class="seg-control" style="margin-bottom:6px;grid-template-columns:repeat(6, minmax(0, 1fr))">
        <button class="seg-btn ${initialTab === 'story' ? 'active' : ''}" data-ctab="story" type="button">Memory</button>
        <button class="seg-btn ${initialTab === 'photo' ? 'active' : ''}" data-ctab="photo" type="button">Photo</button>
        <button class="seg-btn ${initialTab === 'fact' ? 'active' : ''}" data-ctab="fact" type="button">Fact</button>
        <button class="seg-btn ${initialTab === 'work' ? 'active' : ''}" data-ctab="work" type="button">Works 🏆</button>
        <button class="seg-btn ${initialTab === 'bio' ? 'active' : ''}" data-ctab="bio" type="button">Bio</button>
        <button class="seg-btn ${initialTab === 'pet' ? 'active' : ''}" data-ctab="pet" type="button">Pet 🐾</button>
      </div>
      <div id="contrib-form-pane"></div>
    `
  );

  let tab = initialTab || 'story';
  let recordedAudioUrl = '';
  let pickedPhotoDataUrl = '';
  let pickedDocDataUrl = '';
  let pickedDocName = '';
  let mediaRecorder = null;
  let audioChunks = [];
  const pane = document.getElementById('contrib-form-pane');

  async function finalizeContribution({ applyLocal, singleDraft, itemLabel, forceLocalBatch = false, btnEl = null }) {
    if (canShareLive && !forceLocalBatch) {
      if (btnEl) {
        btnEl.disabled = true;
        btnEl.textContent = 'Sharing with family…';
      }
      try {
        await bridgeClient.submitDraftPr(vault.id, singleDraft);
        applyLocal(false);
        closeModal();
        onSaved();
        showToast(`✓ Shared ${itemLabel} for ${name} with the family! An organizer will publish it shortly.`);
        return;
      } catch {
        // Offline or network hiccup: gracefully stage locally so nothing is ever lost!
        applyLocal(true);
        closeModal();
        onSaved();
        showToast(`Saved ${itemLabel} on your device — tap Pending Shares anytime to resend.`);
        return;
      }
    }
    applyLocal(true);
    closeModal();
    onSaved();
    showToast(`Saved ${itemLabel} for ${name}!`);
  }

  function batchLinkHtml() {
    if (!canShareLive) return '';
    return `<button id="cf-save-batch" class="btn-link-subtle" type="button" style="margin-top:2px;font-size:12px;color:var(--ink-secondary);background:none;border:0;cursor:pointer;text-decoration:underline">Or hold in Pending Shares to send multiple edits together</button>`;
  }

  function resizePickedImageFile(file) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const size = 240;
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          const minSide = Math.min(img.width, img.height);
          const sx = (img.width - minSide) / 2;
          const sy = Math.max(0, (img.height - minSide) * 0.25);
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
          resolve(canvas.toDataURL('image/jpeg', 0.86));
        };
        img.onerror = () => resolve('');
        img.src = String(reader.result || '');
      };
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
  }

  function draw() {
    if (tab === 'story') {
      pane.innerHTML = `
        <div class="panel-section">
          <div class="kinship-grid">
            <select id="cf-category" class="studio-input">
              <option value="memory">💌 Family Memory</option>
              <option value="family_lore">📜 Family Lore / Legend</option>
              <option value="life_story">📖 Life Story</option>
              <option value="medical">❤️ Health / Medical Note</option>
            </select>
            <input id="cf-date" class="studio-input" type="text" placeholder="Year / Date (optional)" />
          </div>
          <input id="cf-title" class="studio-input" type="text" placeholder="Title (e.g. Holiday Table Story or Old-Time Family Legend)" />
          <div class="kinship-grid">
            <input id="cf-author" class="studio-input" type="text" value="${esc(signedInName)}" placeholder="Your name" />
            <input id="cf-place" class="studio-input" type="text" placeholder="Place (optional)" />
          </div>
          <textarea id="cf-body" class="studio-input" rows="4" placeholder="Write a memory, favorite story, family legend, or fun fact…"></textarea>
          <div class="util-card" style="padding:10px 12px">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <span style="font-size:12px;font-weight:600">🎙️ Optional 60s Voice Keepsake</span>
              <button id="cf-rec-btn" class="btn-pill btn-pill-secondary" type="button" style="height:28px;font-size:11.5px">Record Voice</button>
            </div>
            <div id="cf-audio-preview" style="margin-top:4px">${recordedAudioUrl ? `<audio controls src="${recordedAudioUrl}" style="width:100%;height:32px"></audio>` : ''}</div>
          </div>
          <button id="cf-save" class="btn-pill btn-pill-primary" type="button">${primaryLabel}</button>
          ${batchLinkHtml()}
        </div>`;

      pane.querySelector('#cf-rec-btn')?.addEventListener('click', async () => {
        const btn = pane.querySelector('#cf-rec-btn');
        if (mediaRecorder && mediaRecorder.state === 'recording') {
          mediaRecorder.stop();
          btn.textContent = 'Record Voice';
          return;
        }
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
          showToast('Voice recording requires microphone access in a secure browser tab.');
          return;
        }
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          audioChunks = [];
          mediaRecorder = new MediaRecorder(stream);
          mediaRecorder.ondataavailable = e => { if (e.data.size > 0) audioChunks.push(e.data); };
          mediaRecorder.onstop = () => {
            stream.getTracks().forEach(t => t.stop());
            const blob = new Blob(audioChunks, { type: 'audio/webm' });
            const fr = new FileReader();
            fr.onload = () => {
              recordedAudioUrl = String(fr.result || '');
              draw();
              showToast('Voice memory attached!');
            };
            fr.readAsDataURL(blob);
          };
          mediaRecorder.start();
          btn.textContent = '⏹ Stop Recording';
          setTimeout(() => { if (mediaRecorder?.state === 'recording') mediaRecorder.stop(); }, 60000);
        } catch {
          showToast('Microphone permission declined.');
        }
      });

      const handleStorySave = async (forceLocalBatch = false, btnEl = null) => {
        const body = pane.querySelector('#cf-body').value.trim();
        if (!body && !recordedAudioUrl) { showToast('Write a short memory or record a voice clip first.'); return; }
        const category = pane.querySelector('#cf-category').value || 'memory';
        const defaultTitle = category === 'family_lore'
          ? 'Family Lore'
          : category === 'life_story'
            ? 'Life Story'
            : category === 'medical'
              ? 'Health Note'
              : (recordedAudioUrl ? 'Voice Keepsake' : 'Family Memory');
        const payload = {
          id: `st_${Date.now()}`,
          title: pane.querySelector('#cf-title').value.trim() || defaultTitle,
          author: pane.querySelector('#cf-author').value.trim() || signedInName || 'Family Member',
          date: pane.querySelector('#cf-date').value.trim() || new Date().toISOString().slice(0, 10),
          place: pane.querySelector('#cf-place').value.trim(),
          category,
          body: body || 'Recorded voice memory keepsake.',
          audioDataUrl: recordedAudioUrl || null,
        };
        await finalizeContribution({
          applyLocal: (stageInDraft) => registry.addDraftStory(person.id, payload, { stageInDraft }),
          singleDraft: { stories: { [person.id]: [payload] } },
          itemLabel: category === 'family_lore' ? 'family lore' : 'memory',
          forceLocalBatch,
          btnEl,
        });
      };

      pane.querySelector('#cf-save').addEventListener('click', (e) => handleStorySave(false, e.currentTarget));
      pane.querySelector('#cf-save-batch')?.addEventListener('click', () => handleStorySave(true));
    } else if (tab === 'photo') {
      pane.innerHTML = `
        <div class="panel-section">
          <div class="util-card" style="text-align:center;padding:18px 14px">
            <input id="cf-photo-file" type="file" accept="image/*" class="sr-only" />
            ${pickedPhotoDataUrl
              ? `<img src="${pickedPhotoDataUrl}" alt="Selected portrait preview" style="width:112px;height:112px;border-radius:999px;object-fit:cover;border:3px solid var(--accent);margin:0 auto 10px;display:block" />`
              : `<div style="font-size:34px;margin-bottom:6px">📷</div>`}
            <p style="margin:0 0 10px;font-size:13px;color:var(--ink-secondary)">Pick a smiling portrait from your phone or computer for <strong>${esc(name)}</strong>.</p>
            <button id="cf-pick-photo-btn" class="btn-pill btn-pill-secondary" type="button">${pickedPhotoDataUrl ? 'Choose a Different Photo' : 'Choose Photo from Device'}</button>
          </div>
          <button id="cf-save" class="btn-pill btn-pill-primary" type="button" ${pickedPhotoDataUrl ? '' : 'disabled'}>${primaryLabel}</button>
          ${batchLinkHtml()}
        </div>`;

      const fileInput = pane.querySelector('#cf-photo-file');
      pane.querySelector('#cf-pick-photo-btn')?.addEventListener('click', () => fileInput?.click());
      fileInput?.addEventListener('change', async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        pickedPhotoDataUrl = await resizePickedImageFile(f);
        draw();
      });

      const handlePhotoSave = async (forceLocalBatch = false, btnEl = null) => {
        if (!pickedPhotoDataUrl) { showToast('Choose a photo first.'); return; }
        await finalizeContribution({
          applyLocal: (stageInDraft) => registry.setDraftPortrait(person.id, pickedPhotoDataUrl, { stageInDraft }),
          singleDraft: { portraits: { [person.id]: pickedPhotoDataUrl } },
          itemLabel: 'portrait photo',
          forceLocalBatch,
          btnEl,
        });
      };

      pane.querySelector('#cf-save').addEventListener('click', (e) => handlePhotoSave(false, e.currentTarget));
      pane.querySelector('#cf-save-batch')?.addEventListener('click', () => handlePhotoSave(true));
    } else if (tab === 'fact') {
      let curTag = initialFactTag || 'NAME|Preferred Name / Nickname';
      const drawFactForm = () => {
        const isNameMode = curTag.startsWith('NAME|');
        const curPref = person.preferredName || '';
        const curNicks = (person.nicknames || []).join(', ');
        pane.innerHTML = `
          <div class="panel-section">
            <div class="kinship-grid">
              <select id="cf-tag" class="studio-input">
                <option value="NAME|Preferred Name / Nickname" ${curTag === 'NAME|Preferred Name / Nickname' ? 'selected' : ''}>🏷️ Preferred Name / Nickname</option>
                <option value="RESI|Residence" ${curTag === 'RESI|Residence' ? 'selected' : ''}>🏡 Residence / Address</option>
                <option value="OCCU|Occupation" ${curTag === 'OCCU|Occupation' ? 'selected' : ''}>💼 Occupation / Career</option>
                <option value="_MILT|Military Service" ${curTag === '_MILT|Military Service' ? 'selected' : ''}>🎖️ Military Service</option>
                <option value="GRAD|Graduation" ${curTag === 'GRAD|Graduation' ? 'selected' : ''}>🎓 Graduation / Education</option>
                <option value="CAUS|Cause of Death" ${curTag === 'CAUS|Cause of Death' ? 'selected' : ''}>❤️ Cause of Death</option>
                <option value="HEAL|Medical / Health Note" ${curTag === 'HEAL|Medical / Health Note' ? 'selected' : ''}>🩺 Medical / Health Note</option>
                <option value="EVEN|Milestone" ${curTag === 'EVEN|Milestone' ? 'selected' : ''}>✨ Custom Milestone</option>
              </select>
              ${isNameMode
                ? `<div style="display:flex;align-items:center;font-size:12px;color:var(--ink-muted);padding:0 4px">Legal: <strong style="margin-left:4px;color:var(--ink-secondary)">${esc(person.name)}</strong></div>`
                : `<input id="cf-date" class="studio-input" type="text" placeholder="Year / Date (optional)" />`}
            </div>
            ${isNameMode ? `
              <input id="cf-pref-name" class="studio-input" type="text" value="${esc(curPref)}" placeholder="Preferred First Name / Goes By (e.g. Pippin, Sam, Aunt Bea)" />
              <input id="cf-nicknames" class="studio-input" type="text" value="${esc(curNicks)}" placeholder="Nickname(s) / AKA, comma-separated (e.g. Broadbelt, Big Grandma)" />
              <div class="name-preview-box">
                <small>Live Preview on Family Tree</small>
                <strong id="cf-name-preview">${esc(displayName(person, false, { usePreferredNames: true }))}</strong>
              </div>
            ` : `
              <input id="cf-value" class="studio-input" type="text" placeholder="${curTag.startsWith('CAUS') ? 'e.g. Heart disease / Coronary artery disease' : 'Details (e.g. Electrical Engineer, or health condition)'}" />
              <input id="cf-place" class="studio-input" type="text" placeholder="City / Address (optional — maps automatically!)" />
            `}
            <button id="cf-save" class="btn-pill btn-pill-primary" type="button">${primaryLabel}</button>
            ${batchLinkHtml()}
          </div>`;

        pane.querySelector('#cf-tag')?.addEventListener('change', (e) => {
          curTag = e.target.value;
          drawFactForm();
        });

        if (isNameMode) {
          const prefEl = pane.querySelector('#cf-pref-name');
          const nickEl = pane.querySelector('#cf-nicknames');
          const prevEl = pane.querySelector('#cf-name-preview');
          const refreshPreview = () => {
            const prefVal = prefEl.value.trim();
            const nickVals = nickEl.value.split(',').map(s => s.trim()).filter(Boolean);
            const sample = { ...person, preferredName: prefVal, nicknames: nickVals };
            prevEl.textContent = displayName(sample, false, { usePreferredNames: true });
          };
          prefEl?.addEventListener('input', refreshPreview);
          nickEl?.addEventListener('input', refreshPreview);

          const handleNameSave = async (forceLocalBatch = false, btnEl = null) => {
            const prefVal = prefEl.value.trim();
            const nickVals = nickEl.value.split(',').map(s => s.trim()).filter(Boolean);
            if (!prefVal && nickVals.length === 0) {
              showToast('Enter a preferred name or nickname first.');
              return;
            }
            const patchObj = {};
            if (prefVal) patchObj.preferredName = prefVal;
            if (nickVals.length > 0) patchObj.nicknames = nickVals;
            await finalizeContribution({
              applyLocal: (stageInDraft) => registry.setDraftPreferredName(person.id, { preferredName: prefVal, nicknames: nickVals }, { stageInDraft }),
              singleDraft: { patches: { [person.id]: patchObj } },
              itemLabel: 'preferred name / nickname',
              forceLocalBatch,
              btnEl,
            });
          };
          pane.querySelector('#cf-save').addEventListener('click', (e) => handleNameSave(false, e.currentTarget));
          pane.querySelector('#cf-save-batch')?.addEventListener('click', () => handleNameSave(true));
        } else {
          const handleFactSave = async (forceLocalBatch = false, btnEl = null) => {
            const [tag, label] = pane.querySelector('#cf-tag').value.split('|');
            const val = pane.querySelector('#cf-value').value.trim();
            const pl = pane.querySelector('#cf-place').value.trim();
            const dt = pane.querySelector('#cf-date').value.trim();
            if (!val && !pl && !dt) { showToast('Enter at least a detail, date, or place.'); return; }
            const fact = {
              tag,
              label,
              date: dt,
              value: val,
              cause: tag === 'CAUS' ? val : '',
              place: pl,
            };
            await finalizeContribution({
              applyLocal: (stageInDraft) => registry.addDraftFact(person.id, fact, { stageInDraft }),
              singleDraft: { patches: { [person.id]: { events: [fact] } } },
              itemLabel: label.toLowerCase(),
              forceLocalBatch,
              btnEl,
            });
          };
          pane.querySelector('#cf-save').addEventListener('click', (e) => handleFactSave(false, e.currentTarget));
          pane.querySelector('#cf-save-batch')?.addEventListener('click', () => handleFactSave(true));
        }
      };
      drawFactForm();
    } else if (tab === 'work') {
      pane.innerHTML = `
        <div class="panel-section">
          <div class="kinship-grid">
            <select id="cf-work-kind" class="studio-input">
              <option value="Defensive Publication">📄 Defensive Publication</option>
              <option value="Journal Citation">🩺 Medical / Academic Citation</option>
              <option value="Award">🏆 Award / Honor</option>
              <option value="Patent">📜 Patent</option>
              <option value="Publication">📖 Book / Article</option>
            </select>
            <input id="cf-work-year" class="studio-input" type="text" placeholder="Date / Year (e.g. Oct 2026)" />
          </div>
          <input id="cf-work-title" class="studio-input" type="text" placeholder="Title of publication, journal paper, patent, or award" />
          <div class="kinship-grid">
            <input id="cf-work-venue" class="studio-input" type="text" placeholder="Journal / Publisher / Issuer (optional)" />
            <input id="cf-work-role" class="studio-input" type="text" placeholder="Role (e.g. Author, Cited, Recipient)" />
          </div>
          <input id="cf-work-url" class="studio-input" type="url" placeholder="Clickable link URL (https://… optional)" />
          <textarea id="cf-work-detail" class="studio-input" rows="3" placeholder="Short summary, abstract, or significance (optional)…"></textarea>
          <div class="util-card" style="padding:10px 12px">
            <input id="cf-work-file" type="file" accept=".pdf,image/*" class="sr-only" />
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <span style="font-size:12px;font-weight:600">📎 ${pickedDocName ? `Attached copy: ${esc(pickedDocName)}` : 'Optional PDF / Image Copy (stored in private archive)'}</span>
              <button id="cf-work-pick-doc" class="btn-pill btn-pill-secondary" type="button" style="height:28px;font-size:11.5px">${pickedDocName ? 'Change File' : 'Attach PDF / Scan'}</button>
            </div>
            <div style="font-size:11px;color:var(--ink-muted);margin-top:3px">Stored directly inside the family archive (up to 3.5 MB) so every allowlisted family member can view it live in the browser — no local files or Google Drive access needed!</div>
          </div>
          <button id="cf-save" class="btn-pill btn-pill-primary" type="button">${primaryLabel}</button>
          ${batchLinkHtml()}
        </div>`;

      const docInput = pane.querySelector('#cf-work-file');
      pane.querySelector('#cf-work-pick-doc')?.addEventListener('click', () => docInput?.click());
      docInput?.addEventListener('change', (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        if (f.size > 3.5 * 1024 * 1024) {
          showToast('Please pick a PDF or image under 3.5 MB so it syncs cleanly to GitHub.');
          return;
        }
        const fr = new FileReader();
        fr.onload = () => {
          pickedDocDataUrl = String(fr.result || '');
          pickedDocName = f.name;
          draw();
          showToast(`Attached ${f.name}!`);
        };
        fr.readAsDataURL(f);
      });

      const handleWorkSave = async (forceLocalBatch = false, btnEl = null) => {
        const title = pane.querySelector('#cf-work-title').value.trim();
        if (!title) { showToast('Enter a title for this publication, citation, or award.'); return; }
        const rawUrl = pane.querySelector('#cf-work-url').value.trim();
        const cleanUrl = rawUrl && /^https?:\/\//i.test(rawUrl) ? rawUrl : (rawUrl ? `https://${rawUrl}` : '');
        const work = {
          id: `wk_${Date.now()}`,
          kind: pane.querySelector('#cf-work-kind').value || 'Publication',
          title,
          venue: pane.querySelector('#cf-work-venue').value.trim(),
          year: pane.querySelector('#cf-work-year').value.trim(),
          role: pane.querySelector('#cf-work-role').value.trim(),
          detail: pane.querySelector('#cf-work-detail').value.trim(),
          url: cleanUrl,
          documentName: pickedDocName || '',
          documentDataUrl: pickedDocDataUrl || '',
        };
        await finalizeContribution({
          applyLocal: (stageInDraft) => registry.addDraftWork(person.id, work, { stageInDraft }),
          singleDraft: { works: { [person.id]: [work] } },
          itemLabel: work.kind.toLowerCase(),
          forceLocalBatch,
          btnEl,
        });
      };
      pane.querySelector('#cf-save').addEventListener('click', (e) => handleWorkSave(false, e.currentTarget));
      pane.querySelector('#cf-save-batch')?.addEventListener('click', () => handleWorkSave(true));
    } else if (tab === 'bio') {
      pane.innerHTML = `
        <div class="panel-section">
          <p style="margin:0;font-size:12.5px;color:var(--ink-secondary)">Paste an obituary, LinkedIn summary, or short biography — extracts careers, education, moves &amp; military service 100% locally!</p>
          <textarea id="cf-bio-txt" class="studio-input" rows="4" placeholder="e.g. Graduated from University of Colorado in 1994. Served in the Navy in 1995. Moved to Denver, Colorado in 2001 and worked as a nurse."></textarea>
          <button id="cf-bio-parse" class="btn-pill btn-pill-primary" type="button">${canShareLive ? '💌 Extract & Share with Family' : 'Extract & Add Facts'}</button>
          ${batchLinkHtml()}
        </div>`;
      const handleBioSave = async (forceLocalBatch = false, btnEl = null) => {
        const extracted = parseBioTextToFacts(pane.querySelector('#cf-bio-txt').value);
        if (extracted.length === 0) { showToast('No dated careers, moves, or milestones found in that text.'); return; }
        await finalizeContribution({
          applyLocal: (stageInDraft) => { for (const f of extracted) registry.addDraftFact(person.id, f, { stageInDraft }); },
          singleDraft: { patches: { [person.id]: { events: extracted } } },
          itemLabel: `${extracted.length} extracted fact(s)`,
          forceLocalBatch,
          btnEl,
        });
      };
      pane.querySelector('#cf-bio-parse').addEventListener('click', (e) => handleBioSave(false, e.currentTarget));
      pane.querySelector('#cf-save-batch')?.addEventListener('click', () => handleBioSave(true));
    } else {
      pane.innerHTML = `
        <div class="panel-section">
          <div class="kinship-grid">
            <input id="cf-pname" class="studio-input" type="text" placeholder="Pet name (e.g. Bill the Pony)" />
            <input id="cf-species" class="studio-input" type="text" placeholder="Species / Breed (e.g. Dog · Terrier Mix)" />
          </div>
          <input id="cf-dates" class="studio-input" type="text" placeholder="Years (optional)" />
          <textarea id="cf-story" class="studio-input" rows="3" placeholder="Fun story or favorite habit…"></textarea>
          <button id="cf-save" class="btn-pill btn-pill-primary" type="button">${primaryLabel}</button>
          ${batchLinkHtml()}
        </div>`;
      const handlePetSave = async (forceLocalBatch = false, btnEl = null) => {
        const pname = pane.querySelector('#cf-pname').value.trim();
        if (!pname) { showToast("Enter the pet's name."); return; }
        const pet = {
          id: `pet_${Date.now()}`,
          name: pname,
          species: pane.querySelector('#cf-species').value.trim() || 'Pet',
          dates: pane.querySelector('#cf-dates').value.trim(),
          owners: [person.id],
          story: pane.querySelector('#cf-story').value.trim(),
        };
        await finalizeContribution({
          applyLocal: (stageInDraft) => registry.addDraftPet(person.id, pet, { stageInDraft }),
          singleDraft: { pets: [pet] },
          itemLabel: `pet ${pname}`,
          forceLocalBatch,
          btnEl,
        });
      };
      pane.querySelector('#cf-save').addEventListener('click', (e) => handlePetSave(false, e.currentTarget));
      pane.querySelector('#cf-save-batch')?.addEventListener('click', () => handlePetSave(true));
    }
  }

  document.querySelectorAll('[data-ctab]').forEach(b => {
    b.addEventListener('click', () => {
      tab = b.dataset.ctab;
      document.querySelectorAll('[data-ctab]').forEach(x => x.classList.toggle('active', x === b));
      draw();
    });
  });
  draw();
}
