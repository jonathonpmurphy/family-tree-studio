/**
 * person-editor-modal.js — Unified Add / Edit Person Modal, CSV/Google Sheets Importer Modal,
 * and Safe Ancestry .ged Re-Sync & Sidecar Reconciliation Wizard.
 */

import { createPersonInTree, editPersonInTree, linkExistingPeople, unlinkExistingRelation, mergeDuplicatePeople } from '../core/person-editor.js';
import { importSheetToGedcom, SAMPLE_FAMILY_CSV, BLANK_FAMILY_CSV } from '../core/sheet-importer.js';
import { diffGedcomTrees, mergeSidecarsOntoReconciledTree } from '../core/gedcom-diff.js';
import { compileMergedGedcom } from '../core/gedcom-compiler.js';
import { enhancePersonSelect } from './person-picker.js';
import { resolveVaultRole, canContributeToVault, canAdministerVault } from './settings-modal.js';
import { getNameRecordLabel } from '../core/share-link.js';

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

function getLatestResidence(person) {
  const res = (person?.events || []).filter(e => (e.tag === 'RESI' || e.tag === 'ADDR') && e.place);
  return res.length ? res[res.length - 1].place : '';
}

function getLatestOccupation(person) {
  const occ = (person?.events || []).filter(e => e.tag === 'OCCU' && e.value);
  return occ.length ? occ[occ.length - 1].value : '';
}

export function openPersonEditorModal({
  mode = 'add',
  tree,
  anchorPerson = null,
  defaultRelation = 'child',
  nameLabelMode = '',
  registry,
  bridge,
  openModal,
  closeModal,
  showToast,
  onSaved,
}) {
  const isEdit = mode === 'edit' && Boolean(anchorPerson);
  const activeVault = registry?.getActive?.();
  const resolvedNameMode = nameLabelMode
    || (typeof document !== 'undefined' ? document.documentElement?.dataset?.nameLabelMode : '')
    || activeVault?.manifest?.defaultNameLabelMode
    || 'birth';
  const nameLbl = getNameRecordLabel(resolvedNameMode);
  const vaultRole = resolveVaultRole(activeVault, bridge);
  const canShareLive = Boolean(
    activeVault?.kind === 'private' &&
    bridge?.isConfigured?.() &&
    bridge?.idToken &&
    canContributeToVault(vaultRole)
  );

  const spousesOfAnchor = (!isEdit && anchorPerson)
    ? (anchorPerson.fams || []).map(fid => {
        const fam = tree.families.get(fid);
        if (!fam) return null;
        const oid = fam.husb === anchorPerson.id ? fam.wife : (fam.wife === anchorPerson.id ? fam.husb : null);
        const sp = oid ? tree.individuals.get(oid) : null;
        return sp ? { familyId: fid, id: sp.id, name: sp.name } : null;
      }).filter(Boolean)
    : [];

  const title = isEdit
    ? `✏️ Edit ${anchorPerson.name}`
    : (anchorPerson ? `➕ Add Relative of ${anchorPerson.name}` : '➕ Add New Person to Tree');
  const subtitle = isEdit
    ? 'Update identity, nickname, birth/death vitals, current city, or occupation — same unified fields as Add Person.'
    : 'Add a child, spouse/partner, parent, or sibling cleanly into the tree and sync as a reviewable pull request.';

  const body = `
    <div class="panel-section">
      ${!isEdit && anchorPerson ? `
        <div class="kinship-grid">
          <label style="display:flex;flex-direction:column;gap:4px;font-size:11.5px;font-weight:600">
            Relationship to ${esc(anchorPerson.name)}
            <select id="pe-rel-type" class="studio-input">
              <option value="child" ${defaultRelation === 'child' ? 'selected' : ''}>👶 Child of ${esc(anchorPerson.given || anchorPerson.name)}</option>
              <option value="spouse" ${defaultRelation === 'spouse' ? 'selected' : ''}>💍 Spouse / Partner</option>
              <option value="parent" ${defaultRelation === 'parent' ? 'selected' : ''}>🌿 Parent</option>
              <option value="sibling" ${defaultRelation === 'sibling' ? 'selected' : ''}>🤝 Sibling</option>
              <option value="standalone" ${defaultRelation === 'standalone' ? 'selected' : ''}>🌱 Unlinked / Separate Branch</option>
            </select>
          </label>
          <div id="pe-rel-extra">
            ${spousesOfAnchor.length > 0 ? `
              <label style="display:flex;flex-direction:column;gap:4px;font-size:11.5px;font-weight:600">
                Other Parent (for Child)
                <select id="pe-other-parent" class="studio-input">
                  ${spousesOfAnchor.map(s => `<option value="${esc(s.id)}" data-fid="${esc(s.familyId)}">${esc(s.name)}</option>`).join('')}
                  <option value="">(Only ${esc(anchorPerson.given || anchorPerson.name)} for now)</option>
                </select>
              </label>
            ` : `
              <label style="display:flex;flex-direction:column;gap:4px;font-size:11.5px;font-weight:600">
                Marriage Date (if Spouse)
                <input id="pe-marr-date" class="studio-input" type="text" placeholder="e.g. 15 Oct 2025 (optional)" />
              </label>
            `}
          </div>
        </div>
      ` : ''}

      <div class="kinship-grid">
        <label style="display:flex;flex-direction:column;gap:4px;font-size:11.5px;font-weight:600">
          First &amp; Middle Name
          <input id="pe-given" class="studio-input" type="text" value="${esc(isEdit ? anchorPerson.given : '')}" placeholder="e.g. Eleanor Marie" />
        </label>
        <label style="display:flex;flex-direction:column;gap:4px;font-size:11.5px;font-weight:600">
          ${esc(nameLbl.surnameField)}
          <input id="pe-surname" class="studio-input" type="text" value="${esc(isEdit ? anchorPerson.surname : (defaultRelation === 'child' || defaultRelation === 'sibling' ? (anchorPerson?.surname || '') : ''))}" placeholder="e.g. Sullivan" />
        </label>
      </div>

      <div class="kinship-grid">
        <label style="display:flex;flex-direction:column;gap:4px;font-size:11.5px;font-weight:600">
          Preferred / Current Name ("Goes By")
          <input id="pe-pref" class="studio-input" type="text" value="${esc(isEdit ? anchorPerson.preferredName : '')}" placeholder="e.g. Ellie, or married / changed name" />
        </label>
        <label style="display:flex;flex-direction:column;gap:4px;font-size:11.5px;font-weight:600">
          Nicknames / AKA (comma-separated)
          <input id="pe-nicks" class="studio-input" type="text" value="${esc(isEdit ? (anchorPerson.nicknames || []).join(', ') : '')}" placeholder="e.g. Nell, Aunt Bea" />
        </label>
      </div>

      <div class="kinship-grid">
        <label style="display:flex;flex-direction:column;gap:4px;font-size:11.5px;font-weight:600">
          Gender / Sex
          <select id="pe-sex" class="studio-input">
            <option value="U" ${(isEdit ? anchorPerson.sex : 'U') === 'U' ? 'selected' : ''}>Unspecified</option>
            <option value="F" ${(isEdit ? anchorPerson.sex : '') === 'F' ? 'selected' : ''}>Female</option>
            <option value="M" ${(isEdit ? anchorPerson.sex : '') === 'M' ? 'selected' : ''}>Male</option>
            <option value="X" ${(isEdit ? anchorPerson.sex : '') === 'X' ? 'selected' : ''}>Non-binary / Other</option>
          </select>
        </label>
        <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;font-weight:600;padding-top:18px;cursor:pointer">
          <input id="pe-living" type="checkbox" ${(!isEdit || anchorPerson.isLiving) ? 'checked' : ''} />
          <span>Living person</span>
        </label>
      </div>

      <div class="kinship-grid">
        <label style="display:flex;flex-direction:column;gap:4px;font-size:11.5px;font-weight:600">
          Birth Date
          <input id="pe-bdate" class="studio-input" type="text" value="${esc(isEdit ? (anchorPerson.birth?.date?.display || '') : '')}" placeholder="e.g. 12 Jan 2024 or 1961" />
        </label>
        <label style="display:flex;flex-direction:column;gap:4px;font-size:11.5px;font-weight:600">
          Birth Place
          <input id="pe-bplace" class="studio-input" type="text" value="${esc(isEdit ? (anchorPerson.birth?.place || '') : '')}" placeholder="e.g. Denver, Colorado, USA" />
        </label>
      </div>

      <div id="pe-death-row" class="kinship-grid ${(!isEdit || anchorPerson.isLiving) ? 'hidden' : ''}">
        <label style="display:flex;flex-direction:column;gap:4px;font-size:11.5px;font-weight:600">
          Death Date
          <input id="pe-ddate" class="studio-input" type="text" value="${esc(isEdit ? (anchorPerson.death?.date?.display || '') : '')}" placeholder="e.g. 18 Sep 2026" />
        </label>
        <label style="display:flex;flex-direction:column;gap:4px;font-size:11.5px;font-weight:600">
          Death Place
          <input id="pe-dplace" class="studio-input" type="text" value="${esc(isEdit ? (anchorPerson.death?.place || '') : '')}" placeholder="e.g. Chicago, Illinois, USA" />
        </label>
      </div>

      <div class="kinship-grid">
        <label style="display:flex;flex-direction:column;gap:4px;font-size:11.5px;font-weight:600">
          Current City / Residence
          <input id="pe-resi" class="studio-input" type="text" value="${esc(isEdit ? getLatestResidence(anchorPerson) : '')}" placeholder="e.g. Denver, Colorado, USA" />
        </label>
        <label style="display:flex;flex-direction:column;gap:4px;font-size:11.5px;font-weight:600">
          Occupation / Career
          <input id="pe-occu" class="studio-input" type="text" value="${esc(isEdit ? getLatestOccupation(anchorPerson) : '')}" placeholder="e.g. Nurse, Software Engineer" />
        </label>
      </div>

      <label style="display:flex;flex-direction:column;gap:4px;font-size:11.5px;font-weight:600">
        Bio / Notes (optional)
        <textarea id="pe-note" class="studio-input" rows="2" placeholder="Optional quick bio note or context…"></textarea>
      </label>

      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:4px">
        <button id="pe-save-btn" class="btn-pill btn-pill-primary" type="button">
          ${canShareLive ? (isEdit ? '💌 Save & Share Edit with Family' : '💌 Add & Share with Family') : (isEdit ? '✅ Save Changes' : '➕ Add Person to Tree')}
        </button>
        ${canShareLive ? `<button id="pe-batch-btn" class="btn-pill btn-pill-secondary" type="button">Stage in Draft Basket</button>` : ''}
      </div>

      ${isEdit ? `
        <details class="util-card" style="padding:10px 12px;margin-top:8px">
          <summary style="font-size:12px;font-weight:700;cursor:pointer">🔗 Link / Unlink Existing Relatives &amp; Merge Duplicates</summary>
          <div style="display:flex;flex-direction:column;gap:8px;margin-top:10px">
            <div style="font-size:11.5px;color:var(--ink-secondary)">Connect <strong>${esc(anchorPerson.name)}</strong> to someone already in this tree, remove an accidental link, or merge a duplicate profile without losing any stories or photos.</div>
            <div class="kinship-grid">
              <select id="pe-link-target" class="studio-select"></select>
              <select id="pe-link-type" class="studio-select">
                <option value="spouse">Link as Spouse / Partner</option>
                <option value="parent">Selected Person is Parent</option>
                <option value="child">Selected Person is Child</option>
                <option value="sibling">Link as Sibling</option>
              </select>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button id="pe-link-btn" class="btn-pill btn-pill-secondary" type="button" style="height:30px;font-size:11.5px">🔗 Link Existing Person</button>
              <button id="pe-unlink-btn" class="btn-pill btn-pill-secondary" type="button" style="height:30px;font-size:11.5px">✂️ Unlink Selected</button>
              <button id="pe-merge-btn" class="btn-pill btn-pill-secondary" type="button" style="height:30px;font-size:11.5px;color:#b45309">🧬 Merge Duplicate Into ${esc(anchorPerson.given || anchorPerson.name)}</button>
            </div>
          </div>
        </details>
      ` : ''}
    </div>`;

  const host = openModal(title, subtitle, body);
  const livingChk = host.querySelector('#pe-living');
  const deathRow = host.querySelector('#pe-death-row');
  livingChk?.addEventListener('change', () => {
    deathRow?.classList.toggle('hidden', livingChk.checked);
  });

  if (isEdit) {
    const linkSel = host.querySelector('#pe-link-target');
    const others = (tree.list || Array.from(tree.individuals.values())).filter(p => p.id !== anchorPerson.id);
    if (linkSel) {
      linkSel.innerHTML = `<option value="">Choose an existing person…</option>` +
        others.slice(0, 600).map(p => `<option value="${esc(p.id)}">${esc(p.name)}${p.birth?.date?.year ? ` (${p.birth.date.year})` : ''}</option>`).join('');
      try {
        enhancePersonSelect(linkSel, others, { placeholder: 'Type relative’s name to link or merge…' });
      } catch {}
    }

    host.querySelector('#pe-link-btn')?.addEventListener('click', () => {
      const targetId = linkSel?.value;
      const relType = host.querySelector('#pe-link-type')?.value || 'spouse';
      if (!targetId) { showToast('Select an existing person first.'); return; }
      try {
        const res = linkExistingPeople(tree, anchorPerson.id, targetId, relType);
        if (res.familyRecord) registry.addDraftPerson({ personRecord: null, familyRecord: res.familyRecord }, { stageInDraft: true });
        showToast(`Linked ${anchorPerson.name} & ${tree.individuals.get(targetId)?.name || targetId} (${relType})!`);
        closeModal();
        onSaved?.(anchorPerson.id);
      } catch (err) {
        showToast(err.message || 'Could not link people.');
      }
    });

    host.querySelector('#pe-unlink-btn')?.addEventListener('click', () => {
      const targetId = linkSel?.value;
      if (!targetId) { showToast('Select a linked relative to unlink.'); return; }
      const res = unlinkExistingRelation(tree, anchorPerson.id, targetId);
      if (res.removed === 0) {
        showToast('No direct spouse or parent-child link found between these two people.');
        return;
      }
      showToast(`Removed ${res.removed} direct link(s) between ${anchorPerson.name} and ${tree.individuals.get(targetId)?.name || targetId}.`);
      closeModal();
      onSaved?.(anchorPerson.id);
    });

    host.querySelector('#pe-merge-btn')?.addEventListener('click', () => {
      const dupId = linkSel?.value;
      if (!dupId) { showToast('Select the duplicate profile to merge into this person.'); return; }
      const dupName = tree.individuals.get(dupId)?.name || dupId;
      try {
        mergeDuplicatePeople(tree, anchorPerson.id, dupId);
        showToast(`Merged "${dupName}" cleanly into ${anchorPerson.name} (all stories, events & links preserved)!`);
        closeModal();
        onSaved?.(anchorPerson.id);
      } catch (err) {
        showToast(err.message || 'Could not merge duplicate profile.');
      }
    });
  }

  const handleSave = async (forceBatch = false) => {
    const given = host.querySelector('#pe-given').value.trim();
    const surname = host.querySelector('#pe-surname').value.trim();
    if (!given && !surname) {
      showToast('Enter at least a first or last name.');
      return;
    }
    const spec = {
      given,
      surname,
      preferredName: host.querySelector('#pe-pref').value.trim(),
      nicknames: host.querySelector('#pe-nicks').value.split(/[,;]+/).map(s => s.trim()).filter(Boolean),
      sex: host.querySelector('#pe-sex').value,
      isLiving: livingChk.checked,
      birthDate: host.querySelector('#pe-bdate').value.trim(),
      birthPlace: host.querySelector('#pe-bplace').value.trim(),
      deathDate: livingChk.checked ? '' : host.querySelector('#pe-ddate').value.trim(),
      deathPlace: livingChk.checked ? '' : host.querySelector('#pe-dplace').value.trim(),
      currentResidence: host.querySelector('#pe-resi').value.trim(),
      occupation: host.querySelector('#pe-occu').value.trim(),
      note: host.querySelector('#pe-note').value.trim(),
    };

    try {
      let targetId = anchorPerson?.id;
      let prDraft = null;
      if (isEdit) {
        const prevResi = getLatestResidence(anchorPerson);
        const prevOccu = getLatestOccupation(anchorPerson);
        const cleanUpdates = { ...spec };
        if (cleanUpdates.currentResidence === prevResi) delete cleanUpdates.currentResidence;
        if (cleanUpdates.occupation === prevOccu) delete cleanUpdates.occupation;
        const { patchEntry } = editPersonInTree(tree, anchorPerson.id, cleanUpdates);
        prDraft = { patches: { [anchorPerson.id]: patchEntry } };
        if (!canShareLive || forceBatch) registry.editDraftPerson(anchorPerson.id, patchEntry, { stageInDraft: true });
      } else {
        const relType = host.querySelector('#pe-rel-type')?.value || 'standalone';
        const otherSel = host.querySelector('#pe-other-parent');
        const otherParentId = otherSel?.value || '';
        const familyId = otherSel?.selectedOptions?.[0]?.dataset?.fid || '';
        const marriageDate = host.querySelector('#pe-marr-date')?.value?.trim() || '';
        const res = createPersonInTree(tree, spec, {
          type: relType,
          anchorId: anchorPerson?.id || null,
          otherParentId: relType === 'child' ? otherParentId : '',
          familyId: relType === 'child' ? familyId : '',
          marriageDate: relType === 'spouse' ? marriageDate : '',
        });
        targetId = res.person.id;
        prDraft = {
          newPeople: [res.personRecord],
          ...(res.familyRecord ? { newFamilies: [res.familyRecord] } : {}),
        };
        if (!canShareLive || forceBatch) registry.addDraftPerson(res, { stageInDraft: true });
      }

      if (canShareLive && !forceBatch) {
        const btn = host.querySelector('#pe-save-btn');
        btn.disabled = true;
        btn.textContent = 'Submitting to family archive…';
        try {
          const pr = await bridge.submitDraftPr(activeVault.id, prDraft);
          showToast(`Submitted for family review (PR #${pr.prNumber})!`);
        } catch (err) {
          // Fallback cleanly into local Draft Basket so work is never lost
          if (isEdit) registry.editDraftPerson(anchorPerson.id, prDraft.patches[anchorPerson.id], { stageInDraft: true });
          else registry.addDraftPerson({ personRecord: prDraft.newPeople[0], familyRecord: prDraft.newFamilies?.[0] || null }, { stageInDraft: true });
          showToast(`Saved locally to Draft Basket (${err.message})`);
        }
      } else {
        showToast(isEdit ? `Updated ${given} ${surname}!` : `Added ${given} ${surname} to the tree!`);
      }
      closeModal();
      onSaved?.(targetId);
    } catch (err) {
      showToast(err.message || 'Could not save person.');
    }
  };

  host.querySelector('#pe-save-btn')?.addEventListener('click', () => handleSave(false));
  host.querySelector('#pe-batch-btn')?.addEventListener('click', () => handleSave(true));
}

export function openSheetImporterModal({ registry, openModal, closeModal, showToast, onImported }) {
  const body = `
    <div class="panel-section">
      <p style="margin:0;font-size:12.5px;color:var(--ink-secondary)">
        Start a brand-new family tree without an Ancestry <code>.ged</code>! Copy &amp; paste rows straight from <strong>Google Sheets or Excel</strong>, or upload a <code>.csv</code> file.
      </p>
      <details class="util-card" style="padding:10px 12px;margin:0">
        <summary style="font-size:12px;font-weight:700;cursor:pointer">📖 How Relationships &amp; Columns Work (4 Simple Rules)</summary>
        <ul style="margin:8px 0 0;padding-left:18px;font-size:11.8px;line-height:1.5;color:var(--ink-secondary)">
          <li><strong>1 row = 1 person</strong> (any order works). Only <code>Full Name</code> is required — leave unknown cells blank.</li>
          <li><strong>Parents &amp; Siblings:</strong> On a child’s row, type their parents’ names in <code>Parent 1</code> and <code>Parent 2</code>. Kids with the same parents auto-link as siblings (or half-siblings if sharing 1 parent).</li>
          <li><strong>Spouses &amp; Remarriages:</strong> Type a partner’s name in <code>Spouse</code> (filling one side is enough). Separate multiple spouses with a semicolon (<code>First; Second</code>) and optional <code>Marriage Date</code>.</li>
          <li><strong>Same-name relatives (Sr./Jr.):</strong> Give each a short <code>Person ID</code> (<code>P1</code>, <code>P2</code>) and reference that ID in <code>Parent 1</code>/<code>Spouse</code>. Otherwise leave <code>Person ID</code> blank!</li>
        </ul>
      </details>
      <div class="kinship-grid">
        <input id="si-name" class="studio-input" type="text" placeholder="Tree Name (e.g. Mom’s Family Tree)" value="My Spreadsheet Family Tree" />
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <input id="si-file" type="file" accept=".csv,.tsv,.txt" class="sr-only" />
          <button id="si-upload-btn" class="btn-pill btn-pill-secondary" type="button" style="height:34px;font-size:12px">📁 Upload .CSV</button>
          <button id="si-sample-btn" class="btn-pill btn-pill-secondary" type="button" style="height:34px;font-size:12px">📋 Load 3-Gen Example</button>
          <button id="si-dl-blank" class="btn-pill btn-pill-secondary" type="button" style="height:34px;font-size:12px">⬇ Blank Template</button>
          <button id="si-dl-tpl" class="btn-pill btn-pill-secondary" type="button" style="height:34px;font-size:12px">⬇ Filled Example</button>
        </div>
      </div>
      <textarea id="si-text" class="studio-input" rows="8" placeholder="Paste spreadsheet rows here (including the header row)…"></textarea>
      <div id="si-preview" style="font-size:12px;color:var(--ink-secondary)"></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button id="si-import-btn" class="btn-pill btn-pill-primary" type="button">🌱 Build Interactive Family Tree</button>
        <button id="si-dl-ged-btn" class="btn-pill btn-pill-secondary" type="button">⬇ Download as .GED</button>
      </div>
    </div>`;

  const host = openModal(
    '📊 Import Family Tree from Spreadsheet (CSV / Sheets)',
    'Build a live, standards-compliant GEDCOM tree in seconds — 100% locally in your browser.',
    body
  );

  const txtEl = host.querySelector('#si-text');
  const nameEl = host.querySelector('#si-name');
  const prevEl = host.querySelector('#si-preview');
  const fileEl = host.querySelector('#si-file');

  const updatePreview = () => {
    const raw = txtEl.value.trim();
    if (!raw) { prevEl.textContent = ''; return; }
    try {
      const res = importSheetToGedcom(raw, nameEl.value.trim() || 'Spreadsheet Family Tree');
      const warnHtml = res.stats.warnings?.length
        ? `<div style="margin-top:4px;font-size:11.5px;color:#b45309">ℹ️ ${res.stats.warnings.slice(0, 3).map(w => esc(w)).join(' · ')}</div>`
        : '';
      prevEl.innerHTML = `<span style="color:var(--accent);font-weight:600">✅ Ready: ${res.stats.people} people &amp; ${res.stats.families} family links detected.</span>${warnHtml}`;
    } catch (err) {
      prevEl.innerHTML = `<span style="color:var(--danger,#b91c1c)">${esc(err.message)}</span>`;
    }
  };

  txtEl.addEventListener('input', updatePreview);
  host.querySelector('#si-upload-btn')?.addEventListener('click', () => fileEl.click());
  fileEl.addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    txtEl.value = await f.text();
    if (!nameEl.value.trim() || nameEl.value === 'My Spreadsheet Family Tree') {
      nameEl.value = f.name.replace(/\.(csv|tsv|txt)$/i, '');
    }
    updatePreview();
  });
  host.querySelector('#si-sample-btn')?.addEventListener('click', () => {
    txtEl.value = SAMPLE_FAMILY_CSV;
    updatePreview();
  });
  host.querySelector('#si-dl-blank')?.addEventListener('click', () => {
    downloadText(BLANK_FAMILY_CSV, 'family-tree-blank-template.csv', 'text/csv;charset=utf-8');
    showToast('Downloaded blank starter CSV template!');
  });
  host.querySelector('#si-dl-tpl')?.addEventListener('click', () => {
    downloadText(SAMPLE_FAMILY_CSV + '\n', 'family-tree-worked-example.csv', 'text/csv;charset=utf-8');
    showToast('Downloaded 3-generation worked example CSV!');
  });
  host.querySelector('#si-dl-ged-btn')?.addEventListener('click', () => {
    try {
      const res = importSheetToGedcom(txtEl.value, nameEl.value.trim() || 'Spreadsheet Family Tree');
      const slug = (nameEl.value.trim() || 'family-tree').toLowerCase().replace(/[^a-z0-9-]+/g, '-');
      downloadText(res.gedcom, `${slug}.ged`);
      showToast(`Exported ${res.stats.people} people to ${slug}.ged!`);
    } catch (err) { showToast(err.message); }
  });
  host.querySelector('#si-import-btn')?.addEventListener('click', () => {
    try {
      const tName = nameEl.value.trim() || 'Spreadsheet Family Tree';
      const res = importSheetToGedcom(txtEl.value, tName);
      const entry = registry.addLocalGedcom(res.gedcom, `${tName}.ged`, tName);
      closeModal();
      showToast(`Imported "${tName}" (${res.stats.people} people)!`);
      onImported?.(entry);
    } catch (err) { showToast(err.message); }
  });
}

export function openAncestrySyncModal({ tree, registry, bridge, openModal, closeModal, showToast, onReconciled }) {
  const activeVault = registry?.getActive?.();
  const vaultRole = resolveVaultRole(activeVault, bridge);
  const isAdminRemote = Boolean(activeVault?.kind === 'private' && bridge?.isAuthenticated?.() && canAdministerVault(vaultRole));

  const body = `
    <div class="panel-section">
      <p style="margin:0;font-size:12.5px;color:var(--ink-secondary)">
        Keep researching in <strong>Ancestry.com / RootsMagic / Family Tree Maker</strong> without ever losing family stories, portraits, media credits, pets, or nicknames! Drop your freshly exported <code>.ged</code> below to preview every addition &amp; update before reconciling.
      </p>
      <input id="as-file" type="file" accept=".ged,.gedcom,text/plain" class="sr-only" />
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <button id="as-pick-btn" class="btn-pill btn-pill-primary" type="button">📂 Choose Fresh Ancestry .GED Export</button>
        <span id="as-file-label" style="font-size:12px;color:var(--ink-muted)">No file selected yet</span>
      </div>
      <div id="as-report"></div>
    </div>`;

  const host = openModal(
    '🔄 Safe Ancestry .GED Re-Sync & Reconciliation',
    `Compare a new GEDCOM export against “${activeVault?.label || tree.meta?.treeName || 'Active Tree'}” while preserving 100% of studio sidecars.`,
    body
  );

  const fileEl = host.querySelector('#as-file');
  const labelEl = host.querySelector('#as-file-label');
  const reportEl = host.querySelector('#as-report');
  host.querySelector('#as-pick-btn')?.addEventListener('click', () => fileEl.click());

  fileEl.addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    labelEl.textContent = `Analyzing ${f.name}…`;
    try {
      const text = await f.text();
      const diff = diffGedcomTrees(tree, text, f.name);
      labelEl.textContent = `${f.name} (${diff.stats.incomingCount.toLocaleString()} people)`;

      const s = diff.sidecarSummary;
      reportEl.innerHTML = `
        <div class="util-card" style="margin-top:8px">
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin-bottom:10px">
            <div class="stat-pill"><strong>+${diff.stats.added}</strong><span>New People</span></div>
            <div class="stat-pill"><strong>~${diff.stats.updated}</strong><span>Updated Records</span></div>
            <div class="stat-pill"><strong>${diff.stats.removed}</strong><span>Removed IDs</span></div>
            <div class="stat-pill"><strong>${diff.stats.remapped}</strong><span>Auto-Remapped</span></div>
          </div>

          <div style="font-size:12px;padding:8px 10px;border-radius:8px;background:rgba(30,63,53,0.08);margin-bottom:10px">
            <strong>🛡️ Sidecar Protection Verified (100% Preserved):</strong><br/>
            ${s.portraits} portraits · ${s.stories} stories · ${s.works} works/media credits · ${s.pets} pets · ${s.heirlooms} heirlooms · ${s.trips} trips · ${s.preferredNames} preferred names · ${s.patchEvents} studio life patches
            ${diff.orphanedSidecars.length > 0
              ? `<div style="margin-top:6px;color:#b45309"><strong>⚠️ ${diff.orphanedSidecars.length} sidecar(s) reference removed IDs:</strong> ${diff.orphanedSidecars.slice(0, 5).map(o => `${esc(o.name)} (${esc(o.id)}${o.suggestedNewId ? ` → auto-remap to ${esc(o.suggestedNewId)}` : ''})`).join('; ')}</div>`
              : `<div style="margin-top:4px;color:var(--accent)"><strong>Zero orphaned sidecars detected!</strong></div>`}
          </div>

          ${diff.addedPeople.length > 0 ? `
            <details style="margin-bottom:6px"><summary style="font-size:12px;font-weight:600;cursor:pointer">View ${diff.addedPeople.length} New People</summary>
              <ul style="font-size:11.5px;margin:6px 0;padding-left:18px;max-height:130px;overflow:auto">
                ${diff.addedPeople.slice(0, 40).map(p => `<li>${esc(p.name)} ${p.birth ? `(${esc(p.birth)})` : ''} <code>${esc(p.id)}</code></li>`).join('')}
              </ul>
            </details>` : ''}

          ${diff.updatedPeople.length > 0 ? `
            <details style="margin-bottom:10px"><summary style="font-size:12px;font-weight:600;cursor:pointer">View ${diff.updatedPeople.length} Updated People</summary>
              <ul style="font-size:11.5px;margin:6px 0;padding-left:18px;max-height:130px;overflow:auto">
                ${diff.updatedPeople.slice(0, 40).map(p => `<li><strong>${esc(p.name)}:</strong> ${esc(p.changes.join(' · '))}</li>`).join('')}
              </ul>
            </details>` : ''}

          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button id="as-apply-local" class="btn-pill btn-pill-primary" type="button">✅ Apply Reconciled Tree Now</button>
            ${isAdminRemote ? `<button id="as-submit-pr" class="btn-pill btn-pill-secondary" type="button">🔄 Submit Sync PR to Private Repo</button>` : ''}
            <button id="as-dl-merged" class="btn-pill btn-pill-secondary" type="button">⬇ Download Merged .GED</button>
          </div>
        </div>`;

      reportEl.querySelector('#as-apply-local')?.addEventListener('click', () => {
        const reconciled = mergeSidecarsOntoReconciledTree(tree, diff);
        if (activeVault) activeVault.tree = reconciled;
        closeModal();
        showToast(`Reconciled ${diff.stats.incomingCount.toLocaleString()} people with all family sidecars preserved!`);
        onReconciled?.(reconciled);
      });
      reportEl.querySelector('#as-dl-merged')?.addEventListener('click', () => {
        const reconciled = mergeSidecarsOntoReconciledTree(tree, diff);
        const mergedGed = compileMergedGedcom(reconciled);
        downloadText(mergedGed, `${activeVault?.id || 'family'}-reconciled.ged`);
        showToast('Downloaded reconciled master .ged!');
      });
      reportEl.querySelector('#as-submit-pr')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        btn.disabled = true;
        btn.textContent = 'Opening Sync PR…';
        try {
          const pr = await bridge.submitDraftPr(activeVault.id, { reconciledGedcom: text });
          showToast(`Opened Ancestry Sync PR #${pr.prNumber}! Review & merge in Admin Queue.`);
          closeModal();
        } catch (err) {
          btn.disabled = false;
          btn.textContent = '🔄 Submit Sync PR to Private Repo';
          showToast(err.message);
        }
      });
    } catch (err) {
      reportEl.innerHTML = `<div class="util-card" style="color:#b91c1c">${esc(err.message)}</div>`;
    }
  });
}
