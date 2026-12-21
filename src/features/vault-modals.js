/**
 * vault-modals.js — Multi-Tree Switcher, Private Vault Setup Wizard (Configurable Admin Group),
 * Draft Basket & Merged GEDCOM Compiler, and In-App Add Story / Fact / Pet Forms.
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

export function renderTreeSwitcherModal({ registry, openModal, closeModal, onSelectVault, onTriggerUpload, onLoadedRemoteVault, showToast }) {
  const vaults = registry.listVaults();
  const active = registry.getActive();

  const kindLabel = (v) => {
    if (v.kind === 'demo') return 'Public Vault (./vaults/shire-demo)';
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

  openModal(
    'Family Trees & Archive Vaults',
    'Switch between loaded trees, load a local .ged file, open a public vault repository URL, or scaffold a private family vault.',
    `
      <div class="insp-section">
        <h3>Loaded Trees (${vaults.length})</h3>
        <div class="audit-list">${rows}</div>
      </div>
      <div class="util-card">
        <h3>🔗 Open Public Vault Repository URL</h3>
        <p>Load any public GitHub vault matching <code>tree.manifest.json</code> + <code>tree.ged</code> (exact same format as private vaults).</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <input id="ts-remote-url" class="studio-input" style="flex:1;min-width:200px" type="url" placeholder="https://github.com/owner/family-vault-repo" />
          <button id="ts-remote-load" class="btn-pill btn-pill-secondary" type="button">Load Vault</button>
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button id="ts-open-ged" class="btn-pill btn-pill-primary" type="button">+ Open Local .GED File</button>
        <button id="ts-new-vault" class="btn-pill btn-pill-secondary" type="button">Private Vault Setup Wizard</button>
      </div>
    `
  );

  const body = document.getElementById('modal-body');
  body.querySelectorAll('[data-pick-vault]').forEach(btn => {
    btn.addEventListener('click', () => {
      closeModal();
      onSelectVault(btn.dataset.pickVault);
    });
  });
  body.querySelector('#ts-open-ged')?.addEventListener('click', () => {
    closeModal();
    onTriggerUpload();
  });
  body.querySelector('#ts-remote-load')?.addEventListener('click', async () => {
    const url = body.querySelector('#ts-remote-url')?.value.trim();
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
  body.querySelector('#ts-new-vault')?.addEventListener('click', () => {
    renderNewVaultWizard({ registry, openModal, showToast });
  });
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
    const cmd = `python3 scripts/provision-vault.py --out ./${m.vaultId} --ged ./my-tree.ged --vault-id "${m.vaultId}" --title "${m.title}" --admins "${m.access.admins.join(',')}"`;
    try { await navigator.clipboard.writeText(cmd); showToast('Copied vault provisioning command!'); }
    catch { showToast('Command ready in scripts/provision-vault.py'); }
  });
}

export function renderDraftBasketModal({ registry, openModal, showToast }) {
  const active = registry.getActive();
  const count = registry.getDraftCount();
  const storyItems = Object.entries(active.draft.stories).flatMap(([pid, list]) => {
    const name = displayName(active.tree.individuals.get(pid), false);
    return list.map(s => `<li><strong>Story for ${esc(name)}:</strong> ${esc(s.title)}</li>`);
  });
  const factItems = Object.entries(active.draft.patches).flatMap(([pid, p]) => {
    const name = displayName(active.tree.individuals.get(pid), false);
    return (p.events || []).map(e => `<li><strong>Fact for ${esc(name)}:</strong> ${esc(e.label)} ${esc(e.date || '')} ${esc(e.place || '')}</li>`);
  });
  const petItems = active.draft.pets.map(pt => `<li><strong>Pet added:</strong> 🐾 ${esc(pt.name)} (${esc(pt.species)})</li>`);
  const all = [...storyItems, ...factItems, ...petItems];

  openModal(
    `Draft Basket (${count} Pending Edit${count === 1 ? '' : 's'})`,
    'Every story, fact, or pet you add locally is tracked cleanly — export a PR-ready patch bundle or a freshly compiled merged .ged anytime.',
    `
      ${all.length ? `<ul class="source-list" style="font-size:13px">${all.join('')}</ul>` : '<p style="margin:0;color:var(--ink-secondary)">No pending local edits yet. Click any person in the tree and tap <strong>+ Add Story / Fact</strong> to start contributing!</p>'}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">
        <button id="db-export-ged" class="btn-pill btn-pill-primary" type="button">Export Merged .GED File</button>
        <button id="db-export-patch" class="btn-pill btn-pill-secondary" type="button" ${count === 0 ? 'disabled' : ''}>Download PR Patch (.json)</button>
      </div>
    `
  );

  const slug = (active.id || 'family').replace(/[^a-z0-9-]+/gi, '-');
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
    `Add Memory, Fact or Pet for ${name}`,
    'Saved immediately to your local Draft Basket (never uploaded without your consent).',
    `
      <div class="seg-control" style="margin-bottom:4px">
        <button class="seg-btn active" data-ctab="story" type="button">Story / Memory</button>
        <button class="seg-btn" data-ctab="fact" type="button">Life Event / Fact</button>
        <button class="seg-btn" data-ctab="pet" type="button">Family Pet 🐾</button>
      </div>
      <div id="contrib-form-pane"></div>
    `
  );

  let tab = 'story';
  const pane = document.getElementById('contrib-form-pane');

  function draw() {
    if (tab === 'story') {
      pane.innerHTML = `
        <div class="panel-section">
          <input id="cf-title" class="studio-input" type="text" placeholder="Story title (e.g. Summer at the Cabin)" />
          <div class="kinship-grid">
            <input id="cf-author" class="studio-input" type="text" placeholder="Your name" />
            <input id="cf-date" class="studio-input" type="text" placeholder="Year / Date (e.g. 1998)" />
          </div>
          <input id="cf-place" class="studio-input" type="text" placeholder="Place (optional)" />
          <textarea id="cf-body" class="studio-input" rows="4" placeholder="Write a memory, quote, or fun fact…"></textarea>
          <button id="cf-save" class="btn-pill btn-pill-primary" type="button">Add Story to Draft Basket</button>
        </div>`;
      pane.querySelector('#cf-save').addEventListener('click', () => {
        const body = pane.querySelector('#cf-body').value.trim();
        if (!body) { showToast('Write a short memory first.'); return; }
        registry.addDraftStory(person.id, {
          title: pane.querySelector('#cf-title').value,
          author: pane.querySelector('#cf-author').value,
          date: pane.querySelector('#cf-date').value,
          place: pane.querySelector('#cf-place').value,
          body,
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
          <input id="cf-value" class="studio-input" type="text" placeholder="Details (e.g. Electrical Engineer at Siemens)" />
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
    } else {
      pane.innerHTML = `
        <div class="panel-section">
          <div class="kinship-grid">
            <input id="cf-pname" class="studio-input" type="text" placeholder="Pet name (e.g. Bill the Pony)" />
            <input id="cf-species" class="studio-input" type="text" placeholder="Species / Breed (e.g. Dog · Heeler Mix)" />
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
