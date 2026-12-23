/**
 * new-tree-modal.js — ONE Unified, Shared "Start, Import, or Host a Family Tree" Dialog.
 *
 * Every "New / Open / Import / Branch / Host Tree" button across the top HUD bar, demo banner,
 * Explore menu, Tree Switcher, and Person Inspector invokes this single shared component so
 * options, privacy controls, and cloud/local behavior stay 100% consistent everywhere.
 */

import { parseGedcom, displayName } from '../core/gedcom-parser.js';
import { applyVaultSidecars, suggestBridgeAnchors } from '../core/vault-merger.js';
import {
  importSheetToGedcom,
  importPetsSheetToSidecar,
  parseXlsxWorkbookTabs,
  cleanImportedSheetTitle,
  isPetsCsvTable,
  BLANK_FAMILY_CSV,
  BLANK_PETS_CSV,
  SAMPLE_FAMILY_CSV,
} from '../core/sheet-importer.js';
import { extractZipEntries } from '../core/abbu-parser.js';
import {
  BRANCH_MODES,
  previewSubtreeExtraction,
  extractSubtreeVaultBundle,
  createBlankStarterGedcom,
  slugifyVaultId,
} from '../core/subtree-extractor.js';
import { isDemoVaultEntry } from '../providers/vault-registry.js';
import { enhancePersonSelect } from './person-picker.js';
import {
  getFirebaseAuthState,
  signInWithFirebaseGoogle,
  renderGoogleBrandButtonHtml,
  fetchGoogleSheetStarterTabs,
} from '../integrations/google-workspace.js';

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
 * Opens the single shared New / Open / Import / Host Tree dialog.
 */
export function openUnifiedNewTreeModal({
  registry,
  bridgeClient,
  openModal,
  closeModal,
  showToast,
  onActivatedVault,
  onActivateFederatedTree,
  onUnlockPrivateVault,
  onSignedInSync,
  initialSource = '', // 'sheet' | 'blank' | 'ged' | 'prefill'
  initialAnchorId = '',
  initialBranchMode = '',
  initialSourceVaultId = '',
  preferCloud = null,
}) {
  const allVaults = registry.listVaults();
  const active = registry.getActive();
  const realVaults = allVaults.filter(v => !isDemoVaultEntry(v));
  const activeIsDemo = isDemoVaultEntry(active);

  // Pick smart initial tab:
  // - Explicit initialSource wins
  // - If initialAnchorId was clicked on a real non-demo person card (or hosting an active local tree), open 'prefill'
  // - Otherwise default to 'sheet' (with Blank, .GED, and Pre-Fill 1 tap away)
  let sourceTab = initialSource
    || ((initialAnchorId && !activeIsDemo) || initialBranchMode === 'entire_tree' ? 'prefill' : 'sheet');

  // Pre-fill tab state: NEVER pre-select a person from LOTR demo by default!
  let prefillVaultId = initialSourceVaultId
    || (!activeIsDemo && active ? active.id : (realVaults[0]?.id || active?.id || ''));
  let prefillAnchorId = (!activeIsDemo && initialAnchorId) ? initialAnchorId : '';
  let prefillMode = initialBranchMode
    || (prefillAnchorId ? 'own_lineage' : (!activeIsDemo && active?.kind === 'local' ? 'entire_tree' : 'own_lineage'));
  let includeAncSiblings = true;
  let includeCoParentStubs = true;

  // Spreadsheet tab state (Tab 1 People + optional Tab 2 Family Pets + Google Sheet URL + .xlsx)
  let peopleCsvText = '';
  let petsCsvText = '';
  let googleSheetUrl = '';
  let sheetFetching = false;

  // Blank tree tab state
  const fbInit = getFirebaseAuthState();
  let blankRootName = fbInit.user?.displayName || '';
  let blankRootSex = 'U';
  let blankBirthDate = '';
  let blankBirthPlace = '';

  // GEDCOM tab state
  let gedRawText = '';
  let gedFileName = '';

  // Shared Destination & Privacy Configuration
  let customTitle = (!activeIsDemo && prefillMode === 'entire_tree' && sourceTab === 'prefill' && active)
    ? cleanImportedSheetTitle(active.label)
    : '';
  let titleTouched = Boolean(customTitle);
  let storageDest = preferCloud !== null
    ? (preferCloud ? 'cloud' : 'local')
    : (bridgeClient?.isAuthenticated() ? 'cloud' : 'local');
  let coAdminEmails = '';
  let contributorEmails = '';
  let autoLinkWorkspace = realVaults.length > 0;
  let busy = false;
  let errorMsg = '';
  let createdSuccess = null;

  openModal(
    '🌱 Start, Import, or Host a Family Tree',
    'Import a Spreadsheet (People + Pets), start a blank tree, open a .GED file, or branch/host an existing tree — locally or in your own private cloud vault.',
    '<div id="unified-new-tree-root"></div>'
  );

  const root = document.getElementById('unified-new-tree-root');

  function getPrefillSourceVault() {
    return allVaults.find(v => v.id === prefillVaultId) || (!activeIsDemo ? active : null) || allVaults[0] || null;
  }

  function suggestCleanTitle() {
    if (titleTouched && customTitle.trim()) return customTitle.trim();
    if (sourceTab === 'blank') {
      const parts = String(blankRootName || '').trim().split(/\s+/).filter(Boolean);
      const sur = parts.length > 1 ? parts[parts.length - 1] : parts[0];
      return sur ? `${sur} Family Tree` : 'My Family Tree';
    }
    if (sourceTab === 'ged' && gedFileName) {
      return cleanImportedSheetTitle(gedFileName);
    }
    if (sourceTab === 'prefill') {
      const srcV = getPrefillSourceVault();
      if (!srcV || isDemoVaultEntry(srcV)) {
        if (prefillAnchorId && srcV?.tree?.individuals?.has(prefillAnchorId)) {
          const p = srcV.tree.individuals.get(prefillAnchorId);
          return `${p.surname || p.given || 'New'} Family Tree`;
        }
        return 'My Family Tree';
      }
      if (prefillMode === 'entire_tree') return cleanImportedSheetTitle(srcV.label);
      if (prefillAnchorId && srcV.tree?.individuals?.has(prefillAnchorId)) {
        const p = srcV.tree.individuals.get(prefillAnchorId);
        return `${p.surname || p.preferredName || p.given || 'Family'} Family Archive`;
      }
      return 'My Family Tree';
    }
    return customTitle.trim() || 'My Family Tree';
  }

  /**
   * Builds a normalized in-memory tree + vault bundle from whichever source tab is active.
   */
  function buildPreparedBundle(finalTitle) {
    const fb = getFirebaseAuthState();
    const myEmail = (bridgeClient?.profile?.email || fb.user?.email || '').trim().toLowerCase();
    const extraAdmins = coAdminEmails
      .split(/[,;\n]+/)
      .map(s => s.trim().toLowerCase())
      .filter(s => s.includes('@'));
    const admins = Array.from(new Set([myEmail, ...extraAdmins].filter(Boolean)));
    const invites = [
      ...extraAdmins.filter(e => e !== myEmail).map(email => ({ email, role: 'admin' })),
      ...contributorEmails
        .split(/[,;\n]+/)
        .map(s => s.trim().toLowerCase())
        .filter(s => s.includes('@') && !admins.includes(s))
        .map(email => ({ email, role: 'contributor' })),
    ];

    if (sourceTab === 'sheet') {
      if (!peopleCsvText.trim()) {
        if (petsCsvText.trim() && !activeIsDemo && active) {
          throw new Error('Click "🐾 Add Pets CSV to Current Tree" above to attach these pets to your open tree, or load a People CSV too.');
        }
        throw new Error('Upload a Spreadsheet (.xlsx / .csv), fetch a Google Sheet link, or paste People rows first.');
      }
      const imp = importSheetToGedcom(peopleCsvText, finalTitle);
      const parsedTree = parseGedcom(imp.gedcom, `${finalTitle}.ged`, { vaultId: slugifyVaultId(finalTitle) });
      let petsCount = 0;
      if (petsCsvText.trim()) {
        const petRes = importPetsSheetToSidecar(petsCsvText, parsedTree, imp.refIdToGedcomId || {});
        if (petRes.pets.length > 0) {
          applyVaultSidecars(parsedTree, { pets: petRes.pets });
          petsCount = petRes.pets.length;
        }
      }
      const bundle = extractSubtreeVaultBundle(parsedTree, parsedTree.list[0]?.id, {
        mode: 'entire_tree',
        title: finalTitle,
        admins,
        invites,
      });
      return { bundle, tree: parsedTree, petsCount };
    }

    if (sourceTab === 'blank') {
      const ged = createBlankStarterGedcom({
        title: finalTitle,
        rootName: blankRootName.trim() || 'First Relative',
        sex: blankRootSex,
        birthDate: blankBirthDate.trim(),
        birthPlace: blankBirthPlace.trim(),
      });
      const parsedTree = parseGedcom(ged, `${finalTitle}.ged`, { vaultId: slugifyVaultId(finalTitle) });
      const bundle = extractSubtreeVaultBundle(parsedTree, '@I1@', {
        mode: 'entire_tree',
        title: finalTitle,
        admins,
        invites,
      });
      return { bundle, tree: parsedTree, petsCount: 0 };
    }

    if (sourceTab === 'ged') {
      if (!gedRawText.trim()) {
        throw new Error('Choose a .GED family tree file from your device first.');
      }
      const parsedTree = parseGedcom(gedRawText, gedFileName || `${finalTitle}.ged`, { vaultId: slugifyVaultId(finalTitle) });
      if (parsedTree.individuals.size === 0) {
        throw new Error('No INDI person records were found in that .ged file.');
      }
      const bundle = extractSubtreeVaultBundle(parsedTree, parsedTree.list[0]?.id, {
        mode: 'entire_tree',
        title: finalTitle,
        admins,
        invites,
      });
      return { bundle, tree: parsedTree, petsCount: 0 };
    }

    // sourceTab === 'prefill'
    const srcV = getPrefillSourceVault();
    if (prefillMode !== 'entire_tree' && !prefillAnchorId) {
      // Leaving Pre-Fill Person empty cleanly starts a blank starter tree!
      const ged = createBlankStarterGedcom({
        title: finalTitle,
        rootName: fb.user?.displayName || 'First Relative',
      });
      const parsedTree = parseGedcom(ged, `${finalTitle}.ged`, { vaultId: slugifyVaultId(finalTitle) });
      const bundle = extractSubtreeVaultBundle(parsedTree, '@I1@', {
        mode: 'entire_tree',
        title: finalTitle,
        admins,
        invites,
      });
      return { bundle, tree: parsedTree, petsCount: 0 };
    }
    if (!srcV?.tree) {
      throw new Error('No loaded tree selected for pre-fill.');
    }
    const bundle = extractSubtreeVaultBundle(srcV.tree, prefillAnchorId, {
      mode: prefillMode,
      includeAncestorSiblings: includeAncSiblings,
      includeCoParentsAsStubs: includeCoParentStubs,
      title: finalTitle,
      sourceVaultId: srcV.id,
      admins,
      invites,
    });
    return { bundle, tree: null, petsCount: bundle.stats.pets || 0, sourceVault: srcV };
  }

  function autoLinkNewVaultToRealTrees(newVaultId, newTree) {
    if (!autoLinkWorkspace || !newTree) return null;
    let firstBridge = null;
    for (const existing of registry.listFederatableVaults()) {
      if (existing.id === newVaultId || !existing.tree) continue;
      const matches = suggestBridgeAnchors(existing.tree, newTree, 3);
      if (matches[0] && matches[0].confidence >= 88) {
        const br = {
          left: `${existing.id}:${matches[0].leftId}`,
          right: `${newVaultId}:${matches[0].rightId}`,
          type: 'same_person',
        };
        registry.addBridge(br);
        if (!firstBridge) firstBridge = { ...br, leftLabel: existing.label, matchName: matches[0].leftName };
      }
    }
    return firstBridge;
  }

  function draw() {
    const fb = getFirebaseAuthState();
    const isSignedIn = Boolean(bridgeClient?.isAuthenticated() || fb.user);
    if (!isSignedIn && storageDest === 'cloud' && preferCloud === null) {
      storageDest = 'local';
    }
    const effectiveTitle = customTitle.trim() || suggestCleanTitle();

    if (createdSuccess) {
      const fedVaults = registry.listFederatableVaults();
      root.innerHTML = `
        <div class="util-card" style="border-color:var(--forest)">
          <h3>✅ Ready: “${esc(createdSuccess.title)}”</h3>
          <p style="margin-top:4px">${esc(createdSuccess.summary)}</p>
          ${createdSuccess.coAdmins?.length ? `
            <div style="font-size:12px;color:var(--accent);margin-top:6px">
              👑 <strong>Admin access granted:</strong> ${createdSuccess.coAdmins.map(esc).join(', ')}
            </div>` : ''}
          ${createdSuccess.bridgeInfo ? `
            <div style="font-size:12px;color:var(--accent);margin-top:6px">
              🔗 <strong>Auto-Linked in Workspace:</strong> Matched <strong>${esc(createdSuccess.bridgeInfo.matchName)}</strong> across <em>${esc(createdSuccess.bridgeInfo.leftLabel)}</em> &amp; <em>${esc(createdSuccess.title)}</em>!
            </div>` : ''}
          <div class="util-actions" style="margin-top:12px;flex-wrap:wrap">
            ${fedVaults.length >= 2 ? `<button id="unt-view-joined" class="btn-pill btn-pill-primary" type="button">🧬 View Unified Joined Trees (${fedVaults.length})</button>` : ''}
            <button id="unt-done-btn" class="btn-pill ${fedVaults.length >= 2 ? 'btn-pill-secondary' : 'btn-pill-primary'}" type="button">Explore “${esc(createdSuccess.title)}”</button>
          </div>
        </div>
      `;
      root.querySelector('#unt-view-joined')?.addEventListener('click', () => {
        const ids = registry.listFederatableVaults().map(v => v.id);
        const joined = registry.getFederatedView(ids);
        closeModal();
        if (joined && onActivateFederatedTree) {
          onActivateFederatedTree(joined);
          showToast(`Joined ${ids.length} family trees (${joined.stats.people} unified people)!`);
        }
      });
      root.querySelector('#unt-done-btn')?.addEventListener('click', () => closeModal());
      return;
    }

    let sourcePaneHtml = '';

    if (sourceTab === 'sheet') {
      let sheetPreviewHtml = '';
      if (peopleCsvText.trim()) {
        try {
          const imp = importSheetToGedcom(peopleCsvText, effectiveTitle);
          let petMsg = '';
          if (petsCsvText.trim()) {
            const tmpTree = parseGedcom(imp.gedcom, 'preview.ged');
            const pRes = importPetsSheetToSidecar(petsCsvText, tmpTree, imp.refIdToGedcomId || {});
            petMsg = ` + 🐾 ${pRes.stats.pets} family pet(s) linked`;
          }
          const warnHtml = imp.stats.warnings?.length
            ? `<div style="margin-top:4px;font-size:11.5px;color:#b45309">ℹ️ ${imp.stats.warnings.slice(0, 2).map(esc).join(' · ')}</div>`
            : '';
          sheetPreviewHtml = `<div style="margin-top:6px;font-size:12px;color:var(--accent);font-weight:600">✅ Detected ${imp.stats.people} people &amp; ${imp.stats.families} family links${esc(petMsg)}.</div>${warnHtml}`;
        } catch (err) {
          sheetPreviewHtml = `<div style="margin-top:6px;font-size:12px;color:#b91c1c">${esc(err.message)}</div>`;
        }
      } else if (petsCsvText.trim()) {
        const petRows = Math.max(0, petsCsvText.trim().split('\n').length - 1);
        sheetPreviewHtml = `<div style="margin-top:6px;font-size:12px;color:var(--accent);font-weight:600">🐾 Loaded Family Pets CSV (~${petRows} pet rows). ${!activeIsDemo && active ? `Click "🐾 Add Pets to ${esc(active.label)}" below or also add a People CSV.` : 'Add a People CSV above to build the tree.'}</div>`;
      }

      sourcePaneHtml = `
        <div class="util-card" style="padding:11px 12px">
          <div style="font-size:12.5px;color:var(--ink-secondary);line-height:1.45">
            Import a <strong>Google Sheet link</strong> (reads both <em>People</em> &amp; <em>Family Pets</em> tabs automatically!), upload a multi-tab <code>.xlsx</code> workbook, or upload People <code>.csv</code> + optional Pets <code>.csv</code>.
          </div>

          <!-- 1-Click Google Sheets Multi-Tab Fetch -->
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
            <input id="unt-gsheet-url" class="studio-input" style="flex:1;min-width:210px" type="url" value="${esc(googleSheetUrl)}" placeholder="Paste Google Sheets link (fetches Tab 1 People + Tab 2 Pets)…" />
            <button id="unt-gsheet-fetch" class="btn-pill btn-pill-secondary" type="button" ${sheetFetching ? 'disabled' : ''}>${sheetFetching ? 'Fetching…' : '☁️ Fetch Sheet Tabs'}</button>
          </div>

          <!-- File Pickers: .xlsx / People .csv + Optional Pets .csv -->
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;align-items:center">
            <input id="unt-sheet-file" type="file" accept=".xlsx,.csv,.tsv,.txt" class="sr-only" />
            <input id="unt-pets-file" type="file" accept=".csv,.tsv,.txt" class="sr-only" />
            <button id="unt-pick-sheet" class="btn-pill btn-pill-primary" type="button" style="height:32px;font-size:12px">📁 Upload .XLSX or People .CSV</button>
            <button id="unt-pick-pets" class="btn-pill btn-pill-secondary" type="button" style="height:32px;font-size:12px">🐾 + Add Family Pets .CSV ${petsCsvText.trim() ? '✓' : '(Tab 2)'}</button>
            <button id="unt-load-sample" class="btn-pill btn-pill-secondary" type="button" style="height:32px;font-size:12px">📋 3-Gen Example</button>
            <button id="unt-dl-blank" class="btn-pill btn-pill-secondary" type="button" style="height:32px;font-size:12px">⬇ Blank CSVs</button>
          </div>

          ${(!activeIsDemo && active && petsCsvText.trim()) ? `
            <div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(30,63,53,0.08);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <span style="font-size:12px">Already loaded <strong>${esc(active.label)}</strong>? Attach these pets right now:</span>
              <button id="unt-apply-pets-active" class="btn-pill btn-pill-primary" type="button" style="height:30px;font-size:12px">🐾 Add Pets to “${esc(active.label.slice(0, 24))}”</button>
            </div>
          ` : ''}

          <details style="margin-top:8px" ${peopleCsvText ? '' : ''}>
            <summary style="font-size:11.5px;font-weight:600;cursor:pointer;color:var(--ink-secondary)">Or paste / inspect People &amp; Pets CSV rows directly</summary>
            <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px">
              <textarea id="unt-people-csv" class="studio-input" rows="4" placeholder="Tab 1 — Paste People rows (including header row)…">${esc(peopleCsvText)}</textarea>
              <textarea id="unt-pets-csv" class="studio-input" rows="3" placeholder="Optional Tab 2 — Paste Family Pets rows (Pet ID, Pet Name, Species, Breed / Color, Years / Dates, Owner(s) in Tree, Fun Story / Notes)…">${esc(petsCsvText)}</textarea>
            </div>
          </details>
          ${sheetPreviewHtml}
        </div>
      `;
    } else if (sourceTab === 'blank') {
      sourcePaneHtml = `
        <div class="util-card" style="padding:11px 12px">
          <p style="margin:0 0 8px;font-size:12.5px;color:var(--ink-secondary)">
            Start a brand-new empty family tree with zero pre-filled demo data. Add your first person below (you can add parents, spouses, kids, and pets right on the canvas afterwards).
          </p>
          <div class="kinship-grid">
            <div>
              <label class="section-label" for="unt-blank-name">First Person’s Full Name</label>
              <input id="unt-blank-name" class="studio-input" style="margin-top:4px" type="text" value="${esc(blankRootName)}" placeholder="e.g. Ashley Paige Sayre" />
            </div>
            <div>
              <label class="section-label" for="unt-blank-sex">Sex (Optional)</label>
              <select id="unt-blank-sex" class="studio-input" style="margin-top:4px">
                <option value="U" ${blankRootSex === 'U' ? 'selected' : ''}>Unspecified</option>
                <option value="F" ${blankRootSex === 'F' ? 'selected' : ''}>Female (F)</option>
                <option value="M" ${blankRootSex === 'M' ? 'selected' : ''}>Male (M)</option>
                <option value="X" ${blankRootSex === 'X' ? 'selected' : ''}>Non-binary (X)</option>
              </select>
            </div>
          </div>
          <div class="kinship-grid" style="margin-top:8px">
            <div>
              <label class="section-label" for="unt-blank-bdate">Birth Date (Optional)</label>
              <input id="unt-blank-bdate" class="studio-input" style="margin-top:4px" type="text" value="${esc(blankBirthDate)}" placeholder="e.g. 1985 or 14 May 1985" />
            </div>
            <div>
              <label class="section-label" for="unt-blank-bplace">Birth / Hometown (Optional)</label>
              <input id="unt-blank-bplace" class="studio-input" style="margin-top:4px" type="text" value="${esc(blankBirthPlace)}" placeholder="e.g. Denver, Colorado, USA" />
            </div>
          </div>
        </div>
      `;
    } else if (sourceTab === 'ged') {
      let gedPreview = '';
      if (gedRawText.trim()) {
        const tmp = parseGedcom(gedRawText, gedFileName || 'upload.ged');
        gedPreview = `<div style="margin-top:6px;font-size:12px;color:var(--accent);font-weight:600">✅ Loaded ${esc(gedFileName)} — ${tmp.stats.people.toLocaleString()} people &amp; ${tmp.stats.families.toLocaleString()} families ready!</div>`;
      }
      sourcePaneHtml = `
        <div class="util-card" style="padding:11px 12px">
          <p style="margin:0 0 8px;font-size:12.5px;color:var(--ink-secondary)">
            Open a standard <code>.ged</code> (GEDCOM 5.5 / 5.5.1 / 7.0) file exported from Ancestry, RootsMagic, FamilySearch, or Family Tree Maker.
          </p>
          <input id="unt-ged-file" type="file" accept=".ged,.gedcom,text/plain" class="sr-only" />
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <button id="unt-pick-ged" class="btn-pill btn-pill-primary" type="button">📂 Choose .GED File…</button>
            <span style="font-size:12px;color:var(--ink-muted)">${gedFileName ? esc(gedFileName) : 'No .ged file chosen yet'}</span>
          </div>
          ${gedPreview}
        </div>
      `;
    } else {
      // sourceTab === 'prefill'
      const srcV = getPrefillSourceVault();
      const srcIsDemo = isDemoVaultEntry(srcV);
      const peopleList = (srcV?.tree?.list || []).slice().sort((a, b) => displayName(a, false).localeCompare(displayName(b, false)));
      const personOpts = peopleList.map(p => {
        const yr = p.birth?.date?.year ? ` (b. ${p.birth.date.year})` : '';
        return `<option value="${esc(p.id)}" ${p.id === prefillAnchorId ? 'selected' : ''}>${esc(displayName(p, false))}${yr}</option>`;
      }).join('');

      let previewBox = '';
      if (prefillMode === 'entire_tree' && srcV?.tree) {
        const st = previewSubtreeExtraction(srcV.tree, srcV.tree.list[0]?.id, { mode: 'entire_tree' });
        previewBox = `<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(30,63,53,0.08);font-size:12px">
          <strong>📦 Entire Tree Selected:</strong> Includes all <strong>${st.people}</strong> people, <strong>${st.families}</strong> families, and <strong>${st.pets}</strong> pets from <em>${esc(srcV.label)}</em>.
        </div>`;
      } else if (prefillAnchorId && srcV?.tree?.individuals?.has(prefillAnchorId)) {
        const st = previewSubtreeExtraction(srcV.tree, prefillAnchorId, {
          mode: prefillMode,
          includeAncestorSiblings: includeAncSiblings,
          includeCoParentsAsStubs: includeCoParentStubs,
        });
        previewBox = `<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(30,63,53,0.08);font-size:12px">
          <strong>🌿 Branch Preview:</strong> Pre-fills <strong>${st.people}</strong> people (${st.families} families, ${st.pets} pets, ${st.stories} stories) and cleanly excludes <strong>${st.excludedPeople}</strong> people from other branches.
        </div>`;
      } else {
        previewBox = `<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(30,63,53,0.05);font-size:12px;color:var(--ink-secondary)">
          ✨ <strong>Pre-fill person is empty</strong> — leaving it empty starts a clean blank tree, or select a person above to carve only their branch (or choose <em>Entire Loaded Tree</em> to host an imported local tree in the cloud).
        </div>`;
      }

      sourcePaneHtml = `
        <div class="util-card" style="padding:11px 12px">
          ${allVaults.length > 1 ? `
            <div style="margin-bottom:8px">
              <label class="section-label" for="unt-prefill-vault">Source Tree</label>
              <select id="unt-prefill-vault" class="studio-input" style="margin-top:4px">
                ${allVaults.map(v => `<option value="${esc(v.id)}" ${v.id === srcV?.id ? 'selected' : ''}>${esc(v.label)}${isDemoVaultEntry(v) ? ' (Public Demo)' : ''}</option>`).join('')}
              </select>
            </div>
          ` : ''}
          ${srcIsDemo ? `
            <div style="margin-bottom:8px;font-size:11.5px;color:var(--ink-secondary)">
              ℹ️ Currently viewing <em>The Shire (LOTR Demo)</em> — person pre-fill is left empty by default so you don’t copy Hobbit characters into your family tree.
            </div>
          ` : ''}
          <div class="kinship-grid">
            <div>
              <label class="section-label" for="unt-prefill-mode">What to Include</label>
              <select id="unt-prefill-mode" class="studio-input" style="margin-top:4px">
                ${Object.values(BRANCH_MODES).map(m => `<option value="${esc(m.id)}" ${m.id === prefillMode ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}
              </select>
            </div>
            <div style="${prefillMode === 'entire_tree' ? 'opacity:0.55;pointer-events:none' : ''}">
              <label class="section-label" for="unt-prefill-person">Starting Person (Optional — Clearable)</label>
              <select id="unt-prefill-person" class="studio-input" style="margin-top:4px">
                <option value="" ${!prefillAnchorId ? 'selected' : ''}>— None (Leave empty / blank starter) —</option>
                ${personOpts}
              </select>
            </div>
          </div>
          ${previewBox}
        </div>
      `;
    }

    const showAutoLinkRow = realVaults.length > 0 && !(sourceTab === 'prefill' && prefillMode === 'entire_tree' && realVaults.length === 1 && getPrefillSourceVault()?.kind === 'local' && storageDest === 'cloud');

    root.innerHTML = `
      ${errorMsg ? `<div class="ws-alert" role="alert" style="margin-bottom:8px">${esc(errorMsg)}</div>` : ''}

      <!-- Unified 4-Source Selector -->
      <div class="seg-control" style="margin-bottom:10px;grid-template-columns:repeat(4, minmax(0, 1fr))">
        <button class="seg-btn ${sourceTab === 'sheet' ? 'active' : ''}" data-unt-tab="sheet" type="button">📊 Spreadsheet</button>
        <button class="seg-btn ${sourceTab === 'blank' ? 'active' : ''}" data-unt-tab="blank" type="button">✨ Blank Tree</button>
        <button class="seg-btn ${sourceTab === 'ged' ? 'active' : ''}" data-unt-tab="ged" type="button">📂 .GED File</button>
        <button class="seg-btn ${sourceTab === 'prefill' ? 'active' : ''}" data-unt-tab="prefill" type="button">🌿 From Loaded</button>
      </div>

      ${sourcePaneHtml}

      <!-- Shared Tree Name, Private Cloud vs Browser Cache Destination & Invites -->
      <div class="util-card" style="margin-top:10px;padding:11px 12px;border-color:var(--glass-border-strong)">
        <div class="kinship-grid">
          <div>
            <label class="section-label" for="unt-title">Family Tree Name</label>
            <input id="unt-title" class="studio-input" style="margin-top:4px" type="text" value="${esc(effectiveTitle)}" placeholder="e.g. Stickney &amp; Wynn Family Tree" />
          </div>
          <div>
            <label class="section-label">Where to Save &amp; Host</label>
            <div class="seg-control seg-2" style="margin-top:4px">
              <button class="seg-btn ${storageDest === 'cloud' ? 'active' : ''}" data-unt-dest="cloud" type="button">☁️ Private Cloud Vault</button>
              <button class="seg-btn ${storageDest === 'local' ? 'active' : ''}" data-unt-dest="local" type="button">💻 This Browser</button>
            </div>
          </div>
        </div>

        ${storageDest === 'cloud' ? (
          isSignedIn ? `
            <div style="margin-top:8px;font-size:11.5px;color:var(--ink-secondary)">
              🔐 Creates your own isolated private cloud archive under <strong>${esc(fb.user?.email || bridgeClient?.profile?.email || 'your Google account')}</strong>. Only people you invite below can ever view or edit it.
            </div>
            <div class="kinship-grid" style="margin-top:8px">
              <div>
                <label class="section-label" for="unt-coadmins">Optional Co-Admin Email(s)</label>
                <input id="unt-coadmins" class="studio-input" style="margin-top:4px" type="text" value="${esc(coAdminEmails)}" placeholder="e.g. spouse@gmail.com (full admin access)" />
              </div>
              <div>
                <label class="section-label" for="unt-contribs">Optional Family Contributor Email(s)</label>
                <input id="unt-contribs" class="studio-input" style="margin-top:4px" type="text" value="${esc(contributorEmails)}" placeholder="e.g. mom@gmail.com, brother@gmail.com" />
              </div>
            </div>
          ` : `
            <div style="margin-top:8px;padding:9px 11px;border-radius:8px;background:rgba(30,63,53,0.07);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <span style="font-size:12px;color:var(--ink-primary)">Sign in with Google to create your own isolated Private Cloud Vault (any Google account works!):</span>
              ${renderGoogleBrandButtonHtml('unt-google-signin', 'Sign in with Google')}
            </div>
          `
        ) : `
          <div style="margin-top:8px;font-size:11.5px;color:var(--ink-secondary)">
            💾 Auto-cached in this browser (IndexedDB) so Refresh or Browser Back never loses your tree. You can promote it to a Private Cloud Vault anytime in 1 click!
          </div>
        `}

        ${showAutoLinkRow ? `
          <label style="display:flex;align-items:center;gap:8px;margin-top:9px;font-size:12px;cursor:pointer;color:var(--ink-primary)">
            <input id="unt-autolink" type="checkbox" ${autoLinkWorkspace ? 'checked' : ''} />
            <span><strong>🔗 Auto-Link overlapping relatives</strong> with my loaded family tree (${realVaults.map(v => esc(v.label)).join(', ')}) so we can view both trees joined!</span>
          </label>
        ` : ''}

        <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:12px">
          <button id="unt-cancel" class="btn-pill btn-pill-secondary" type="button">Cancel</button>
          <button id="unt-submit" class="btn-pill btn-pill-primary" type="button" ${(busy || (storageDest === 'cloud' && !isSignedIn)) ? 'disabled' : ''}>
            ${busy
              ? 'Creating Family Tree…'
              : (storageDest === 'cloud' ? '☁️ Create Private Cloud Tree' : '🌱 Open Family Tree')}
          </button>
        </div>
      </div>
    `;

    // Tab switching
    root.querySelectorAll('[data-unt-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        sourceTab = btn.dataset.untTab;
        errorMsg = '';
        draw();
      });
    });

    // Destination switching
    root.querySelectorAll('[data-unt-dest]').forEach(btn => {
      btn.addEventListener('click', () => {
        storageDest = btn.dataset.untDest;
        errorMsg = '';
        draw();
      });
    });

    // Shared inputs
    root.querySelector('#unt-title')?.addEventListener('input', e => {
      customTitle = e.target.value;
      titleTouched = true;
    });
    root.querySelector('#unt-coadmins')?.addEventListener('input', e => { coAdminEmails = e.target.value; });
    root.querySelector('#unt-contribs')?.addEventListener('input', e => { contributorEmails = e.target.value; });
    root.querySelector('#unt-autolink')?.addEventListener('change', e => { autoLinkWorkspace = Boolean(e.target.checked); });
    root.querySelector('#unt-cancel')?.addEventListener('click', closeModal);

    root.querySelector('#unt-google-signin')?.addEventListener('click', async () => {
      errorMsg = '';
      try {
        const res = await signInWithFirebaseGoogle();
        if (res?.redirected) return;
        if (onSignedInSync) await onSignedInSync(res);
        storageDest = 'cloud';
        showToast(`Signed in as ${res.user.displayName}!`);
        draw();
      } catch (err) {
        errorMsg = err?.message || 'Google Sign-In failed.';
        draw();
      }
    });

    // Source Tab 1: Spreadsheet / Google Sheets / .xlsx / Pets CSV
    root.querySelector('#unt-gsheet-url')?.addEventListener('input', e => { googleSheetUrl = e.target.value; });
    root.querySelector('#unt-gsheet-fetch')?.addEventListener('click', async () => {
      if (!googleSheetUrl.trim()) {
        errorMsg = 'Paste your Google Sheets URL first.';
        draw();
        return;
      }
      errorMsg = '';
      sheetFetching = true;
      draw();
      try {
        const fetched = await fetchGoogleSheetStarterTabs(googleSheetUrl.trim());
        peopleCsvText = fetched.peopleCsv || '';
        petsCsvText = fetched.petsCsv || '';
        if (!titleTouched || !customTitle.trim() || customTitle === 'My Family Tree') {
          customTitle = cleanImportedSheetTitle(fetched.title);
          titleTouched = true;
        }
        showToast(`Fetched "${fetched.peopleTab}"${fetched.petsTab ? ` + "${fetched.petsTab}"` : ''} from Google Sheets!`);
      } catch (err) {
        errorMsg = err?.message || 'Could not read Google Sheet.';
      } finally {
        sheetFetching = false;
        draw();
      }
    });

    root.querySelector('#unt-pick-sheet')?.addEventListener('click', () => root.querySelector('#unt-sheet-file')?.click());
    root.querySelector('#unt-pick-pets')?.addEventListener('click', () => root.querySelector('#unt-pets-file')?.click());

    root.querySelector('#unt-sheet-file')?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      errorMsg = '';
      try {
        if (/\.xlsx$/i.test(f.name)) {
          const buf = new Uint8Array(await f.arrayBuffer());
          const wb = await parseXlsxWorkbookTabs(buf, extractZipEntries);
          peopleCsvText = wb.peopleCsv || '';
          if (wb.petsCsv) petsCsvText = wb.petsCsv;
          if (!titleTouched || !customTitle.trim() || customTitle === 'My Family Tree') {
            customTitle = cleanImportedSheetTitle(f.name);
            titleTouched = true;
          }
          showToast(`Read .xlsx workbook (${wb.tabs.length} tab${wb.tabs.length === 1 ? '' : 's'}${wb.petsCsv ? ', including Family Pets!' : ''})!`);
        } else {
          const txt = await f.text();
          if (isPetsCsvTable(txt)) {
            petsCsvText = txt;
            showToast('Recognized Family Pets CSV (Tab 2)!');
          } else {
            peopleCsvText = txt;
            if (!titleTouched || !customTitle.trim() || customTitle === 'My Family Tree') {
              customTitle = cleanImportedSheetTitle(f.name);
              titleTouched = true;
            }
          }
        }
      } catch (err) {
        errorMsg = err?.message || 'Could not read spreadsheet file.';
      }
      draw();
    });

    root.querySelector('#unt-pets-file')?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      errorMsg = '';
      petsCsvText = await f.text();
      showToast(`Added Family Pets CSV (${f.name})!`);
      draw();
    });

    root.querySelector('#unt-apply-pets-active')?.addEventListener('click', async () => {
      if (!active || activeIsDemo || !petsCsvText.trim()) return;
      try {
        const pRes = importPetsSheetToSidecar(petsCsvText, active.tree);
        if (pRes.pets.length === 0) {
          errorMsg = 'No pet rows found in that CSV.';
          draw();
          return;
        }
        const stageForCloud = active.kind === 'private' && bridgeClient?.isAuthenticated();
        const addedCount = registry.applyPetsSidecarToVault(active.id, pRes.pets, { stageInDraft: stageForCloud });
        if (stageForCloud && addedCount > 0) {
          try {
            await bridgeClient.submitDraftPr(active.id, { pets: pRes.pets }, { autoMerge: true });
            active.draft.pets = [];
          } catch {}
        }
        closeModal();
        onActivatedVault?.(active);
        showToast(`🐾 Added ${addedCount} family pet(s) to "${active.label}"!`);
      } catch (err) {
        errorMsg = err?.message || 'Could not import Pets CSV.';
        draw();
      }
    });

    root.querySelector('#unt-load-sample')?.addEventListener('click', () => {
      peopleCsvText = SAMPLE_FAMILY_CSV;
      if (!titleTouched) {
        customTitle = 'Pendelton & Alvarez Sample Tree';
        titleTouched = true;
      }
      draw();
    });

    root.querySelector('#unt-dl-blank')?.addEventListener('click', () => {
      downloadText(BLANK_FAMILY_CSV, '1-family-tree-people-template.csv', 'text/csv;charset=utf-8');
      setTimeout(() => downloadText(BLANK_PETS_CSV, '2-family-pets-template.csv', 'text/csv;charset=utf-8'), 250);
      showToast('Downloaded blank People + Family Pets CSV templates!');
    });

    root.querySelector('#unt-people-csv')?.addEventListener('input', e => {
      peopleCsvText = e.target.value;
    });
    root.querySelector('#unt-people-csv')?.addEventListener('blur', () => draw());
    root.querySelector('#unt-pets-csv')?.addEventListener('input', e => {
      petsCsvText = e.target.value;
    });
    root.querySelector('#unt-pets-csv')?.addEventListener('blur', () => draw());

    // Source Tab 2: Blank Tree
    root.querySelector('#unt-blank-name')?.addEventListener('input', e => { blankRootName = e.target.value; });
    root.querySelector('#unt-blank-sex')?.addEventListener('change', e => { blankRootSex = e.target.value; });
    root.querySelector('#unt-blank-bdate')?.addEventListener('input', e => { blankBirthDate = e.target.value; });
    root.querySelector('#unt-blank-bplace')?.addEventListener('input', e => { blankBirthPlace = e.target.value; });

    // Source Tab 3: GEDCOM
    root.querySelector('#unt-pick-ged')?.addEventListener('click', () => root.querySelector('#unt-ged-file')?.click());
    root.querySelector('#unt-ged-file')?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      gedFileName = f.name;
      gedRawText = await f.text();
      if (!titleTouched || !customTitle.trim() || customTitle === 'My Family Tree') {
        customTitle = cleanImportedSheetTitle(f.name);
        titleTouched = true;
      }
      draw();
    });

    // Source Tab 4: Pre-Fill / Host Loaded
    root.querySelector('#unt-prefill-vault')?.addEventListener('change', e => {
      prefillVaultId = e.target.value;
      const nextV = getPrefillSourceVault();
      prefillAnchorId = '';
      if (isDemoVaultEntry(nextV) && prefillMode === 'entire_tree') {
        prefillMode = 'own_lineage';
      }
      draw();
    });
    root.querySelector('#unt-prefill-mode')?.addEventListener('change', e => {
      prefillMode = e.target.value;
      draw();
    });
    const prefillPersonSel = root.querySelector('#unt-prefill-person');
    if (prefillPersonSel) {
      const srcV = getPrefillSourceVault();
      const sorted = (srcV?.tree?.list || []).slice().sort((a, b) => displayName(a, false).localeCompare(displayName(b, false)));
      enhancePersonSelect(prefillPersonSel, sorted, {
        placeholder: 'Optional: Search person to pre-fill (or leave blank)…',
        allowClear: true,
      });
      prefillPersonSel.addEventListener('change', () => {
        prefillAnchorId = prefillPersonSel.value || '';
        draw();
      });
    }

    // Primary Submit Handler (Cloud OR Browser Local — 100% shared pipeline!)
    root.querySelector('#unt-submit')?.addEventListener('click', async () => {
      errorMsg = '';
      const finalTitle = (root.querySelector('#unt-title')?.value || '').trim() || suggestCleanTitle();
      let prepared;
      try {
        prepared = buildPreparedBundle(finalTitle);
      } catch (err) {
        errorMsg = err?.message || 'Please check your tree inputs.';
        draw();
        return;
      }

      const { bundle, sourceVault } = prepared;

      if (storageDest === 'local') {
        const entry = registry.addBranchedVault(bundle, {
          activate: true,
          autoBridge: Boolean(autoLinkWorkspace && bundle.suggestedBridge),
          persistCache: true,
        });
        if (!entry) {
          errorMsg = 'Could not initialize family tree.';
          draw();
          return;
        }
        const bridgeInfo = autoLinkNewVaultToRealTrees(entry.id, entry.tree);
        closeModal();
        onActivatedVault?.(entry);
        showToast(
          `Opened "${finalTitle}" (${entry.tree.stats.people} people${entry.tree.pets?.length ? ` · ${entry.tree.pets.length} pets` : ''}) — auto-cached in browser!`
        );
        if (bridgeInfo) {
          setTimeout(() => showToast(`🔗 Auto-linked "${bridgeInfo.matchName}" with ${bridgeInfo.leftLabel}!`), 700);
        }
        return;
      }

      // Private Cloud Vault creation (isolated Firestore-backed vault — works for ANY signed-in user!)
      busy = true;
      draw();
      try {
        const desiredId = slugifyVaultId(finalTitle, 'family-archive');
        const coAdmins = coAdminEmails.split(/[,;\n]+/).map(s => s.trim().toLowerCase()).filter(s => s.includes('@'));
        const contribs = contributorEmails.split(/[,;\n]+/).map(s => s.trim().toLowerCase()).filter(s => s.includes('@'));
        const created = await bridgeClient.createPrivateVault({
          vaultId: desiredId,
          title: finalTitle,
          storage: 'firestore',
          defaultBranch: 'main',
          repoFiles: bundle.repoFiles,
          admins: coAdmins,
          invites: [
            ...coAdmins.map(email => ({ email, role: 'admin' })),
            ...contribs.map(email => ({ email, role: 'contributor' })),
          ],
        });

        // Refresh user profile memberships so the new private vault is immediately active as Admin
        try { await bridgeClient.getMe(); } catch {}

        // If promoting a local cached vault of the entire tree to the cloud, clean up the duplicate local copy
        if (sourceTab === 'prefill' && prefillMode === 'entire_tree' && sourceVault?.kind === 'local') {
          await registry.removeLocalVault(sourceVault.id);
        }

        let loadedEntry = null;
        if (onUnlockPrivateVault) {
          loadedEntry = await onUnlockPrivateVault(created.vaultId);
        }
        if (!loadedEntry) {
          loadedEntry = await registry.loadRemoteVault(bridgeClient.vaultFileBaseUrl(created.vaultId), {
            fetcher: bridgeClient.getAuthFetcher(),
            kind: 'private',
            source: 'cloud-bridge',
          });
          onActivatedVault?.(loadedEntry);
        }

        const bridgeInfo = autoLinkNewVaultToRealTrees(created.vaultId, loadedEntry?.tree);

        createdSuccess = {
          vaultId: created.vaultId,
          title: created.title || finalTitle,
          summary: `Hosted privately in the cloud (${bundle.stats.people} people${bundle.stats.pets ? `, ${bundle.stats.pets} pets` : ''}). Refreshing or signing in on any device opens it automatically.`,
          coAdmins,
          bridgeInfo,
        };
        showToast(`☁️ Created private family archive "${created.title || finalTitle}"!`);
      } catch (err) {
        errorMsg = err?.message || 'Could not create private cloud vault.';
      } finally {
        busy = false;
        draw();
      }
    });
  }

  draw();
}
