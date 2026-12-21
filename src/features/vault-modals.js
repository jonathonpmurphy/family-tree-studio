/**
 * vault-modals.js — Multi-Tree Switcher, Client-Side Vault Federation ("Join Trees in RAM"),
 * Family Group & Invites Manager, Private Vault Setup Wizard, Draft Basket + PR Preview / Submit,
 * Admin Review Queue, and In-App Add Memory / Fact / Pet / Voice / Bio Quick-Import Modal.
 */

import { compileMergedGedcom } from '../core/gedcom-compiler.js';
import { displayName } from '../core/gedcom-parser.js';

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
  showToast,
}) {
  let activeTab = 'vaults';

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

      paneHtml = `
        <div class="util-card">
          <h3>👥 Family Group &amp; Invites (${esc(active?.label || 'Active Vault')})</h3>
          <p>Configured Admin Group approves PRs &amp; manages invites. Each invited relative can optionally center on their own node upon signing in.</p>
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
            <button id="inv-add-btn" class="btn-pill btn-pill-primary" type="button">+ Invite Relative</button>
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

    root.innerHTML = `
      <div class="seg-control" style="margin-bottom:10px">
        <button class="seg-btn ${activeTab === 'vaults' ? 'active' : ''}" data-vtab="vaults" type="button">Trees &amp; Vaults</button>
        <button class="seg-btn ${activeTab === 'federate' ? 'active' : ''}" data-vtab="federate" type="button">Join Trees (${vaults.length})</button>
        <button class="seg-btn ${activeTab === 'members' ? 'active' : ''}" data-vtab="members" type="button">Family Group &amp; Invites</button>
      </div>
      ${paneHtml}
    `;

    root.querySelectorAll('[data-vtab]').forEach(b => {
      b.addEventListener('click', () => { activeTab = b.dataset.vtab; draw(); });
    });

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
          showToast(`Invited ${email} (${role}) via Cloud Bridge!`);
        } catch (err) {
          showToast(`Bridge invite error: ${err.message}`);
        }
      }
      if (active) {
        active._localInvites = [...(active._localInvites || []).filter(i => i.email !== email), { email, role, personId }];
      }
      draw();
      showToast(`Added ${email} (${role}) to Family Group invite list!`);
    });

    root.querySelector('#inv-copy-btn')?.addEventListener('click', async () => {
      const msg = `You're invited to explore and add memories to "${active?.label || 'our Family Archive'}" in Family Tree Studio! Open: ${window.location.href}`;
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
    return (p.events || []).map(e => `<li><strong>Fact for ${esc(name)}:</strong> ${esc(e.label)} ${esc(e.date || '')} ${esc(e.place || '')}</li>`);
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

export function renderAddContributionModal({ person, registry, openModal, closeModal, onSaved, showToast }) {
  const name = displayName(person, false);
  openModal(
    `Add Memory, Fact, Voice or Pet for ${name}`,
    'Saved immediately to your local Draft Basket (never uploaded without your consent).',
    `
      <div class="seg-control seg-4" style="margin-bottom:4px">
        <button class="seg-btn active" data-ctab="story" type="button">Story / Voice</button>
        <button class="seg-btn" data-ctab="fact" type="button">Life Event</button>
        <button class="seg-btn" data-ctab="bio" type="button">Bio Import</button>
        <button class="seg-btn" data-ctab="pet" type="button">Pet 🐾</button>
      </div>
      <div id="contrib-form-pane"></div>
    `
  );

  let tab = 'story';
  let recordedAudioUrl = '';
  let mediaRecorder = null;
  let audioChunks = [];
  const pane = document.getElementById('contrib-form-pane');

  function draw() {
    if (tab === 'story') {
      pane.innerHTML = `
        <div class="panel-section">
          <input id="cf-title" class="studio-input" type="text" placeholder="Story title (e.g. Holiday Table Story)" />
          <div class="kinship-grid">
            <input id="cf-author" class="studio-input" type="text" placeholder="Your name" />
            <input id="cf-date" class="studio-input" type="text" placeholder="Year / Date (e.g. 1998)" />
          </div>
          <input id="cf-place" class="studio-input" type="text" placeholder="Place (optional)" />
          <textarea id="cf-body" class="studio-input" rows="3" placeholder="Write a memory, quote, or fun fact…"></textarea>
          <div class="util-card" style="padding:10px 12px">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <span style="font-size:12px;font-weight:600">🎙️ Optional 60s Voice Keepsake</span>
              <button id="cf-rec-btn" class="btn-pill btn-pill-secondary" type="button" style="height:28px;font-size:11.5px">Record Voice</button>
            </div>
            <div id="cf-audio-preview" style="margin-top:4px">${recordedAudioUrl ? `<audio controls src="${recordedAudioUrl}" style="width:100%;height:32px"></audio>` : ''}</div>
          </div>
          <button id="cf-save" class="btn-pill btn-pill-primary" type="button">Add Memory to Draft Basket</button>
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
              showToast('Voice memory attached locally!');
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

      pane.querySelector('#cf-save').addEventListener('click', () => {
        const body = pane.querySelector('#cf-body').value.trim();
        if (!body && !recordedAudioUrl) { showToast('Write a short memory or record a voice clip first.'); return; }
        registry.addDraftStory(person.id, {
          title: pane.querySelector('#cf-title').value || (recordedAudioUrl ? 'Voice Keepsake' : 'Family Memory'),
          author: pane.querySelector('#cf-author').value,
          date: pane.querySelector('#cf-date').value,
          place: pane.querySelector('#cf-place').value,
          body: body || 'Recorded voice memory keepsake.',
          audioDataUrl: recordedAudioUrl || null,
        });
        closeModal();
        onSaved();
        showToast(`Added memory for ${name} to Draft Basket!`);
      });
    } else if (tab === 'fact') {
      pane.innerHTML = `
        <div class="panel-section">
          <div class="kinship-grid">
            <select id="cf-tag" class="studio-input">
              <option value="RESI|Residence">Residence / Address</option>
              <option value="OCCU|Occupation">Occupation / Career</option>
              <option value="_MILT|Military Service">Military Service</option>
              <option value="GRAD|Graduation">Graduation / Education</option>
              <option value="EVEN|Milestone">Custom Milestone</option>
            </select>
            <input id="cf-date" class="studio-input" type="text" placeholder="Year / Date (e.g. 1984)" />
          </div>
          <input id="cf-value" class="studio-input" type="text" placeholder="Details (e.g. Electrical Engineer)" />
          <input id="cf-place" class="studio-input" type="text" placeholder="City / Address (maps automatically!)" />
          <button id="cf-save" class="btn-pill btn-pill-primary" type="button">Add Fact to Draft Basket</button>
        </div>`;
      pane.querySelector('#cf-save').addEventListener('click', () => {
        const [tag, label] = pane.querySelector('#cf-tag').value.split('|');
        registry.addDraftFact(person.id, {
          tag,
          label,
          date: pane.querySelector('#cf-date').value.trim(),
          value: pane.querySelector('#cf-value').value.trim(),
          place: pane.querySelector('#cf-place').value.trim(),
        });
        closeModal();
        onSaved();
        showToast(`Added ${label} for ${name} to Draft Basket!`);
      });
    } else if (tab === 'bio') {
      pane.innerHTML = `
        <div class="panel-section">
          <p style="margin:0;font-size:12.5px;color:var(--ink-secondary)">Paste an obituary, LinkedIn summary, or short biography — extracts careers, education, moves &amp; military service 100% locally!</p>
          <textarea id="cf-bio-txt" class="studio-input" rows="4" placeholder="e.g. Graduated from University of Colorado in 1994. Served in the Navy in 1995. Moved to Denver, Colorado in 2001 and worked as a nurse."></textarea>
          <button id="cf-bio-parse" class="btn-pill btn-pill-primary" type="button">Extract &amp; Add Facts to Draft Basket</button>
        </div>`;
      pane.querySelector('#cf-bio-parse').addEventListener('click', () => {
        const extracted = parseBioTextToFacts(pane.querySelector('#cf-bio-txt').value);
        if (extracted.length === 0) { showToast('No dated careers, moves, or milestones found in that text.'); return; }
        for (const f of extracted) registry.addDraftFact(person.id, f);
        closeModal();
        onSaved();
        showToast(`Extracted & added ${extracted.length} structured fact(s) for ${name}!`);
      });
    } else {
      pane.innerHTML = `
        <div class="panel-section">
          <div class="kinship-grid">
            <input id="cf-pname" class="studio-input" type="text" placeholder="Pet name (e.g. Bill the Pony)" />
            <input id="cf-species" class="studio-input" type="text" placeholder="Species / Breed (e.g. Dog · Terrier Mix)" />
          </div>
          <input id="cf-dates" class="studio-input" type="text" placeholder="Years (optional)" />
          <textarea id="cf-story" class="studio-input" rows="3" placeholder="Fun story or favorite habit…"></textarea>
          <button id="cf-save" class="btn-pill btn-pill-primary" type="button">Add Pet 🐾 to Draft Basket</button>
        </div>`;
      pane.querySelector('#cf-save').addEventListener('click', () => {
        const pname = pane.querySelector('#cf-pname').value.trim();
        if (!pname) { showToast('Enter the pet\'s name.'); return; }
        registry.addDraftPet(person.id, {
          name: pname,
          species: pane.querySelector('#cf-species').value,
          dates: pane.querySelector('#cf-dates').value,
          story: pane.querySelector('#cf-story').value,
        });
        closeModal();
        onSaved();
        showToast(`Added 🐾 ${pname} to ${name}'s household!`);
      });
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
