/**
 * new-tree-modal.js — Shared "New or Open Family Tree" Dialog.
 *
 * Every "New / Open / Start / Host Tree" button across the top bar, demo banner,
 * Explore menu, Tree Switcher, and Person Inspector opens this single dialog so
 * import options, privacy settings, and local/cloud/GitHub storage stay consistent.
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
import {
  getSavedBrowserGitHubSession,
  saveBrowserGitHubSession,
  clearBrowserGitHubSession,
  verifyBrowserGitHubToken,
  createBrowserPrivateGitHubRepo,
  buildBrowserGitHubVaultLoaderConfig,
} from '../providers/browser-github-client.js';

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

const GITHUB_MARK_SVG = `<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" style="flex-shrink:0"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>`;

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
  preferCloud = null, // true -> 'cloud', 'github' -> 'github', false -> 'local', null -> auto
}) {
  const allVaults = registry.listVaults();
  const active = registry.getActive();
  const realVaults = allVaults.filter(v => !isDemoVaultEntry(v));
  const activeIsDemo = isDemoVaultEntry(active);

  let sourceTab = initialSource
    || ((initialAnchorId && !activeIsDemo) || initialBranchMode === 'entire_tree' ? 'prefill' : 'sheet');

  // Pre-fill tab state: leave Starting Person empty unless opened from a real non-demo person card
  let prefillVaultId = initialSourceVaultId
    || (!activeIsDemo && active ? active.id : (realVaults[0]?.id || active?.id || ''));
  let prefillAnchorId = (!activeIsDemo && initialAnchorId) ? initialAnchorId : '';
  let prefillMode = initialBranchMode
    || (prefillAnchorId ? 'own_lineage' : (!activeIsDemo && active?.kind === 'local' ? 'entire_tree' : 'own_lineage'));
  let includeAncSiblings = true;
  let includeCoParentStubs = true;

  // Spreadsheet tab state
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

  // Destination & Privacy Configuration: 'cloud' | 'github' | 'local'
  let customTitle = (!activeIsDemo && prefillMode === 'entire_tree' && sourceTab === 'prefill' && active)
    ? cleanImportedSheetTitle(active.label)
    : '';
  let titleTouched = Boolean(customTitle);
  let storageDest = preferCloud === 'github'
    ? 'github'
    : (preferCloud !== null
      ? (preferCloud ? 'cloud' : 'local')
      : (bridgeClient?.isAuthenticated() ? 'cloud' : 'local'));
  let coAdminEmails = '';
  let contributorEmails = '';
  let autoLinkWorkspace = realVaults.length > 0;
  let busy = false;
  let errorMsg = '';
  let createdSuccess = null;

  // GitHub sign-in & repository provisioning state
  let ghStatus = null; // { connected, login, avatarUrl, orgs, canCreateRepo, oauthMode, oauthClientId, isStudioAdmin, source }
  let ghLoading = false;
  let ghOwnerOrg = ''; // '' -> personal account, or org login
  let ghCustomRepoSlug = '';
  let ghRepoSlugTouched = false;
  let ghShowTokenBox = false;
  let ghTokenDraft = '';
  let ghRememberDevice = false;
  let ghDirectBrowserMode = !fbInit.configured || !bridgeClient?.isConfigured();
  let ghDeviceFlow = null; // { flowId, userCode, verificationUri, interval }
  let ghPollTimer = null;
  let ghAdminClientId = '';
  let ghAdminClientSecret = '';
  let modalAlive = true;

  const stopDevicePolling = () => {
    if (ghPollTimer) {
      clearTimeout(ghPollTimer);
      ghPollTimer = null;
    }
  };

  const onOAuthMessage = async (ev) => {
    if (!modalAlive) return;
    if (typeof window !== 'undefined' && ev.origin !== window.location.origin) return;
    const msg = ev.data;
    if (!msg || msg.type !== 'fts:github-connected') return;
    if (msg.ok) {
      errorMsg = '';
      await refreshGitHubStatus(true);
      showToast(`Connected to GitHub as @${msg.login}.`);
    } else if (msg.error) {
      errorMsg = msg.error;
      draw();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('message', onOAuthMessage);
  }

  const cleanupAndClose = () => {
    modalAlive = false;
    stopDevicePolling();
    if (typeof window !== 'undefined') {
      window.removeEventListener('message', onOAuthMessage);
    }
    closeModal();
  };

  openModal(
    'New or Open Family Tree',
    'Import a spreadsheet, start a blank tree, open a GEDCOM file, or branch an existing tree.',
    '<div id="unified-new-tree-root"></div>'
  );

  const root = document.getElementById('unified-new-tree-root');

  async function refreshGitHubStatus(force = false) {
    if (ghLoading || (ghStatus && !force)) return;
    const useDirect = ghDirectBrowserMode || !bridgeClient?.isAuthenticated() || typeof bridgeClient.getGitHubStatus !== 'function';
    if (useDirect) {
      const saved = getSavedBrowserGitHubSession();
      if (!saved?.token) {
        ghStatus = { connected: false, source: 'browser_direct', login: '', orgs: [], canCreateRepo: false, oauthMode: 'token_assist', isStudioAdmin: false };
        if (modalAlive) draw();
        return;
      }
      ghLoading = true;
      draw();
      try {
        ghStatus = await verifyBrowserGitHubToken(saved.token);
      } catch {
        clearBrowserGitHubSession();
        ghStatus = { connected: false, source: 'browser_direct', login: '', orgs: [], canCreateRepo: false, oauthMode: 'token_assist', isStudioAdmin: false };
      } finally {
        ghLoading = false;
        if (modalAlive) draw();
      }
      return;
    }
    ghLoading = true;
    draw();
    try {
      ghStatus = await bridgeClient.getGitHubStatus();
      if (ghStatus?.oauthClientId && !ghAdminClientId) {
        ghAdminClientId = ghStatus.oauthClientId;
      }
    } catch {
      ghStatus = { connected: false, login: '', orgs: [], canCreateRepo: false, oauthMode: 'token_assist', isStudioAdmin: false };
    } finally {
      ghLoading = false;
      if (modalAlive) draw();
    }
  }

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
          throw new Error('Use "Add Pets to Current Tree" above to attach these pets to your open tree, or add a People spreadsheet as well.');
        }
        throw new Error('Upload a spreadsheet (.xlsx or .csv), fetch a Google Sheet link, or paste rows first.');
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
        throw new Error('Choose a .ged file from your device first.');
      }
      const parsedTree = parseGedcom(gedRawText, gedFileName || `${finalTitle}.ged`, { vaultId: slugifyVaultId(finalTitle) });
      if (parsedTree.individuals.size === 0) {
        throw new Error('No person records were found in that .ged file.');
      }
      const bundle = extractSubtreeVaultBundle(parsedTree, parsedTree.list[0]?.id, {
        mode: 'entire_tree',
        title: finalTitle,
        admins,
        invites,
      });
      return { bundle, tree: parsedTree, petsCount: 0 };
    }

    const srcV = getPrefillSourceVault();
    if (prefillMode !== 'entire_tree' && !prefillAnchorId) {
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
      throw new Error('No loaded tree selected.');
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

  function scheduleNextDevicePoll(flowId, delaySec = 5) {
    stopDevicePolling();
    ghPollTimer = setTimeout(async () => {
      if (!modalAlive || !ghDeviceFlow || ghDeviceFlow.flowId !== flowId) return;
      try {
        const res = await bridgeClient.pollGitHubDeviceFlow(flowId);
        if (res?.status === 'authorized') {
          ghDeviceFlow = null;
          stopDevicePolling();
          await refreshGitHubStatus(true);
          showToast(`Connected to GitHub as @${res.login}.`);
          return;
        }
        const nextWait = res?.slowDown ? delaySec + 5 : delaySec;
        scheduleNextDevicePoll(flowId, nextWait);
      } catch (err) {
        ghDeviceFlow = null;
        stopDevicePolling();
        errorMsg = err?.message || 'GitHub authorization expired.';
        if (modalAlive) draw();
      }
    }, Math.max(2, delaySec) * 1000);
  }

  function draw() {
    const fb = getFirebaseAuthState();
    const isSignedIn = Boolean(bridgeClient?.isAuthenticated() || fb.user);
    if (!fb.configured || !bridgeClient?.isConfigured()) {
      ghDirectBrowserMode = true;
    }
    if (!isSignedIn && storageDest === 'cloud' && preferCloud === null) {
      storageDest = 'local';
    }
    if (storageDest === 'github' && (isSignedIn || ghDirectBrowserMode) && !ghStatus && !ghLoading) {
      refreshGitHubStatus(false);
    }

    const effectiveTitle = customTitle.trim() || suggestCleanTitle();
    const effectiveRepoSlug = ghRepoSlugTouched && ghCustomRepoSlug.trim()
      ? slugifyVaultId(ghCustomRepoSlug.trim(), 'family-archive')
      : slugifyVaultId(effectiveTitle, 'family-archive');

    if (createdSuccess) {
      const fedVaults = registry.listFederatableVaults();
      root.innerHTML = `
        <div class="util-card" style="border-color:var(--forest)">
          <h3>Ready: “${esc(createdSuccess.title)}”</h3>
          <p style="margin-top:4px">${esc(createdSuccess.summary)}</p>
          ${createdSuccess.repoUrl ? `
            <div style="font-size:12px;margin-top:6px">
              <strong>Private GitHub Repository:</strong> <a href="${esc(createdSuccess.repoUrl)}" target="_blank" rel="noopener noreferrer" style="color:var(--accent);font-weight:600">${esc(createdSuccess.repo || createdSuccess.repoUrl)} ↗</a>
            </div>` : ''}
          ${createdSuccess.coAdmins?.length ? `
            <div style="font-size:12px;color:var(--accent);margin-top:6px">
              <strong>Admin access invited:</strong> ${createdSuccess.coAdmins.map(esc).join(', ')}
            </div>` : ''}
          ${createdSuccess.bridgeInfo ? `
            <div style="font-size:12px;color:var(--accent);margin-top:6px">
              <strong>Linked in workspace:</strong> Matched <strong>${esc(createdSuccess.bridgeInfo.matchName)}</strong> across <em>${esc(createdSuccess.bridgeInfo.leftLabel)}</em> and <em>${esc(createdSuccess.title)}</em>.
            </div>` : ''}
          <div class="util-actions" style="margin-top:12px;flex-wrap:wrap">
            ${fedVaults.length >= 2 ? `<button id="unt-view-joined" class="btn-pill btn-pill-primary" type="button">View Combined Trees (${fedVaults.length})</button>` : ''}
            <button id="unt-done-btn" class="btn-pill ${fedVaults.length >= 2 ? 'btn-pill-secondary' : 'btn-pill-primary'}" type="button">Open “${esc(createdSuccess.title)}”</button>
          </div>
        </div>
      `;
      root.querySelector('#unt-view-joined')?.addEventListener('click', () => {
        const ids = registry.listFederatableVaults().map(v => v.id);
        const joined = registry.getFederatedView(ids);
        cleanupAndClose();
        if (joined && onActivateFederatedTree) {
          onActivateFederatedTree(joined);
          showToast(`Combined ${ids.length} family trees (${joined.stats.people} people).`);
        }
      });
      root.querySelector('#unt-done-btn')?.addEventListener('click', cleanupAndClose);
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
            petMsg = `, ${pRes.stats.pets} family pet${pRes.stats.pets === 1 ? '' : 's'}`;
          }
          const warnHtml = imp.stats.warnings?.length
            ? `<div style="margin-top:4px;font-size:11.5px;color:#b45309">${imp.stats.warnings.slice(0, 2).map(esc).join(' · ')}</div>`
            : '';
          sheetPreviewHtml = `<div style="margin-top:6px;font-size:12px;color:var(--accent);font-weight:600">Ready: ${imp.stats.people} people, ${imp.stats.families} family links${esc(petMsg)}.</div>${warnHtml}`;
        } catch (err) {
          sheetPreviewHtml = `<div style="margin-top:6px;font-size:12px;color:#b91c1c">${esc(err.message)}</div>`;
        }
      } else if (petsCsvText.trim()) {
        const petRows = Math.max(0, petsCsvText.trim().split('\n').length - 1);
        sheetPreviewHtml = `<div style="margin-top:6px;font-size:12px;color:var(--accent);font-weight:600">Loaded Pets CSV (${petRows} row${petRows === 1 ? '' : 's'}). ${!activeIsDemo && active ? `Click "Add Pets to ${esc(active.label)}" below or select a People CSV.` : 'Select a People CSV above to build the tree.'}</div>`;
      }

      sourcePaneHtml = `
        <div class="util-card" style="padding:11px 12px">
          <div style="font-size:12.5px;color:var(--ink-secondary);line-height:1.45">
            Paste a Google Sheet link, upload an Excel (<code>.xlsx</code>) workbook, or choose CSV files for people and pets.
          </div>

          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
            <input id="unt-gsheet-url" class="studio-input" style="flex:1;min-width:210px" type="url" value="${esc(googleSheetUrl)}" placeholder="Paste Google Sheets link" />
            <button id="unt-gsheet-fetch" class="btn-pill btn-pill-secondary" type="button" ${sheetFetching ? 'disabled' : ''}>${sheetFetching ? 'Loading…' : 'Fetch Sheet'}</button>
          </div>

          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;align-items:center">
            <input id="unt-sheet-file" type="file" accept=".xlsx,.csv,.tsv,.txt" class="sr-only" />
            <input id="unt-pets-file" type="file" accept=".csv,.tsv,.txt" class="sr-only" />
            <button id="unt-pick-sheet" class="btn-pill btn-pill-primary" type="button" style="height:32px;font-size:12px">Upload .xlsx or People .csv</button>
            <button id="unt-pick-pets" class="btn-pill btn-pill-secondary" type="button" style="height:32px;font-size:12px">${petsCsvText.trim() ? 'Pets .csv Added ✓' : '+ Add Pets .csv'}</button>
            <button id="unt-load-sample" class="btn-pill btn-pill-secondary" type="button" style="height:32px;font-size:12px">Sample Tree</button>
            <button id="unt-dl-blank" class="btn-pill btn-pill-secondary" type="button" style="height:32px;font-size:12px">Blank Templates</button>
          </div>

          ${(!activeIsDemo && active && petsCsvText.trim()) ? `
            <div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(30,63,53,0.08);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <span style="font-size:12px">Attach these pets directly to <strong>${esc(active.label)}</strong>:</span>
              <button id="unt-apply-pets-active" class="btn-pill btn-pill-primary" type="button" style="height:30px;font-size:12px">Add Pets to “${esc(active.label.slice(0, 24))}”</button>
            </div>
          ` : ''}

          <details style="margin-top:8px">
            <summary style="font-size:11.5px;font-weight:600;cursor:pointer;color:var(--ink-secondary)">Paste CSV rows directly</summary>
            <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px">
              <textarea id="unt-people-csv" class="studio-input" rows="4" placeholder="People CSV rows (including header row)">${esc(peopleCsvText)}</textarea>
              <textarea id="unt-pets-csv" class="studio-input" rows="3" placeholder="Optional Pets CSV rows (Pet Name, Species / Breed, Owner(s) in Tree, Years / Born, Notes)">${esc(petsCsvText)}</textarea>
            </div>
          </details>
          ${sheetPreviewHtml}
        </div>
      `;
    } else if (sourceTab === 'blank') {
      sourcePaneHtml = `
        <div class="util-card" style="padding:11px 12px">
          <p style="margin:0 0 8px;font-size:12.5px;color:var(--ink-secondary)">
            Start an empty family tree with your first person. You can add parents, spouses, children, and pets directly on the canvas afterwards.
          </p>
          <div class="kinship-grid">
            <div>
              <label class="section-label" for="unt-blank-name">First Person’s Name</label>
              <input id="unt-blank-name" class="studio-input" style="margin-top:4px" type="text" value="${esc(blankRootName)}" placeholder="e.g. Eleanor Vance" />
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
              <input id="unt-blank-bdate" class="studio-input" style="margin-top:4px" type="text" value="${esc(blankBirthDate)}" placeholder="e.g. 1962 or 14 Mar 1962" />
            </div>
            <div>
              <label class="section-label" for="unt-blank-bplace">Birthplace or Hometown (Optional)</label>
              <input id="unt-blank-bplace" class="studio-input" style="margin-top:4px" type="text" value="${esc(blankBirthPlace)}" placeholder="e.g. Boston, Massachusetts" />
            </div>
          </div>
        </div>
      `;
    } else if (sourceTab === 'ged') {
      let gedPreview = '';
      if (gedRawText.trim()) {
        const tmp = parseGedcom(gedRawText, gedFileName || 'upload.ged');
        gedPreview = `<div style="margin-top:6px;font-size:12px;color:var(--accent);font-weight:600">Loaded ${esc(gedFileName)} (${tmp.stats.people.toLocaleString()} people, ${tmp.stats.families.toLocaleString()} families).</div>`;
      }
      sourcePaneHtml = `
        <div class="util-card" style="padding:11px 12px">
          <p style="margin:0 0 8px;font-size:12.5px;color:var(--ink-secondary)">
            Open a standard <code>.ged</code> (GEDCOM 5.5.1 or 7.0) file exported from Ancestry, FamilySearch, RootsMagic, or Family Tree Maker.
          </p>
          <input id="unt-ged-file" type="file" accept=".ged,.gedcom,text/plain" class="sr-only" />
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <button id="unt-pick-ged" class="btn-pill btn-pill-primary" type="button">Choose .ged File</button>
            <span style="font-size:12px;color:var(--ink-muted)">${gedFileName ? esc(gedFileName) : 'No file selected'}</span>
          </div>
          ${gedPreview}
        </div>
      `;
    } else {
      const srcV = getPrefillSourceVault();
      const peopleList = (srcV?.tree?.list || []).slice().sort((a, b) => displayName(a, false).localeCompare(displayName(b, false)));
      const personOpts = peopleList.map(p => {
        const yr = p.birth?.date?.year ? ` (b. ${p.birth.date.year})` : '';
        return `<option value="${esc(p.id)}" ${p.id === prefillAnchorId ? 'selected' : ''}>${esc(displayName(p, false))}${yr}</option>`;
      }).join('');

      let previewBox = '';
      if (prefillMode === 'entire_tree' && srcV?.tree) {
        const st = previewSubtreeExtraction(srcV.tree, srcV.tree.list[0]?.id, { mode: 'entire_tree' });
        previewBox = `<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(30,63,53,0.08);font-size:12px">
          <strong>Entire tree selected:</strong> Includes ${st.people} people, ${st.families} families, and ${st.pets} pets from <em>${esc(srcV.label)}</em>.
        </div>`;
      } else if (prefillAnchorId && srcV?.tree?.individuals?.has(prefillAnchorId)) {
        const st = previewSubtreeExtraction(srcV.tree, prefillAnchorId, {
          mode: prefillMode,
          includeAncestorSiblings: includeAncSiblings,
          includeCoParentsAsStubs: includeCoParentStubs,
        });
        previewBox = `<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(30,63,53,0.08);font-size:12px">
          <strong>Branch preview:</strong> Includes ${st.people} people (${st.families} families, ${st.pets} pets, ${st.stories} stories) and omits ${st.excludedPeople} people from unrelated branches.
        </div>`;
      } else {
        previewBox = `<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(30,63,53,0.05);font-size:12px;color:var(--ink-secondary)">
          Select a starting person to branch only their lineage, choose <em>Entire Loaded Tree</em> to move a local tree to the cloud, or leave blank to start fresh.
        </div>`;
      }

      sourcePaneHtml = `
        <div class="util-card" style="padding:11px 12px">
          ${allVaults.length > 1 ? `
            <div style="margin-bottom:8px">
              <label class="section-label" for="unt-prefill-vault">Source Tree</label>
              <select id="unt-prefill-vault" class="studio-input" style="margin-top:4px">
                ${allVaults.map(v => `<option value="${esc(v.id)}" ${v.id === srcV?.id ? 'selected' : ''}>${esc(v.label)}${isDemoVaultEntry(v) ? ' (Demo)' : ''}</option>`).join('')}
              </select>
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
              <label class="section-label" for="unt-prefill-person">Starting Person (Optional)</label>
              <select id="unt-prefill-person" class="studio-input" style="margin-top:4px">
                <option value="" ${!prefillAnchorId ? 'selected' : ''}>None (start empty)</option>
                ${personOpts}
              </select>
            </div>
          </div>
          ${previewBox}
        </div>
      `;
    }

    const showAutoLinkRow = realVaults.length > 0 && !(sourceTab === 'prefill' && prefillMode === 'entire_tree' && realVaults.length === 1 && getPrefillSourceVault()?.kind === 'local' && storageDest !== 'local');

    // Destination details block
    let destinationDetailsHtml = '';
    const invitesGridHtml = `
      <div class="kinship-grid" style="margin-top:8px">
        <div>
          <label class="section-label" for="unt-coadmins">Co-Admin Emails (Optional)</label>
          <input id="unt-coadmins" class="studio-input" style="margin-top:4px" type="text" value="${esc(coAdminEmails)}" placeholder="partner@example.com" />
        </div>
        <div>
          <label class="section-label" for="unt-contribs">Family Contributor Emails (Optional)</label>
          <input id="unt-contribs" class="studio-input" style="margin-top:4px" type="text" value="${esc(contributorEmails)}" placeholder="parent@example.com, sibling@example.com" />
        </div>
      </div>
    `;

    if (storageDest === 'local') {
      destinationDetailsHtml = `
        <div style="margin-top:8px;font-size:11.5px;color:var(--ink-secondary)">
          Saved locally in this browser so refreshing or going back keeps your work. You can move it to a private cloud archive or GitHub repository anytime.
        </div>
      `;
    } else if (storageDest === 'cloud') {
      if (!fb.configured || !bridgeClient?.isConfigured()) {
        destinationDetailsHtml = `
          <div style="margin-top:8px;padding:9px 11px;border-radius:8px;background:rgba(30,63,53,0.07);font-size:12px;color:var(--ink-primary)">
            Cloud Archive requires a deployed Cloud Run server. On a static fork or local browser instance, choose <strong>GitHub Repo</strong> (creates a private repo directly in your GitHub account) or <strong>This Browser</strong>.
          </div>
        `;
      } else if (!isSignedIn) {
        destinationDetailsHtml = `
          <div style="margin-top:8px;padding:9px 11px;border-radius:8px;background:rgba(30,63,53,0.07);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <span style="font-size:12px;color:var(--ink-primary)">Sign in with Google to host your private cloud archive and invite family members:</span>
            ${renderGoogleBrandButtonHtml('unt-google-signin', 'Sign in with Google')}
          </div>
        `;
      } else {
        destinationDetailsHtml = `
          <div style="margin-top:8px;font-size:11.5px;color:var(--ink-secondary)">
            Creates a private cloud archive under <strong>${esc(fb.user?.email || bridgeClient?.profile?.email || 'your account')}</strong>. Only people you invite below can open or edit it.
          </div>
          ${invitesGridHtml}
        `;
      }
    } else if (!isSignedIn && !ghDirectBrowserMode) {
      destinationDetailsHtml = `
        <div style="margin-top:8px;padding:9px 11px;border-radius:8px;background:rgba(30,63,53,0.07)">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <span style="font-size:12px;color:var(--ink-primary);flex:1;min-width:200px">Sign in with Google first so relatives you invite can open and contribute to your private GitHub repository without needing GitHub accounts:</span>
            ${renderGoogleBrandButtonHtml('unt-google-signin', 'Sign in with Google')}
          </div>
          <div style="margin-top:6px">
            <button id="unt-gh-use-direct" type="button" style="background:none;border:0;padding:0;font-size:11px;color:var(--ink-muted);text-decoration:underline;cursor:pointer">Or connect GitHub directly in this browser without Google Sign-In</button>
          </div>
        </div>
      `;
    } else {
      // storageDest === 'github' (either signed into Cloud Run bridge OR in Browser-Direct mode)
      const isDirect = ghDirectBrowserMode || !isSignedIn;
      if (ghLoading && !ghStatus) {
        destinationDetailsHtml = `<div style="margin-top:8px;font-size:12px;color:var(--ink-secondary)">Checking GitHub connection…</div>`;
      } else if (ghStatus?.connected) {
        const ownerDisplay = ghOwnerOrg || ghStatus.login;
        const orgOptions = [
          `<option value="" ${!ghOwnerOrg ? 'selected' : ''}>@${esc(ghStatus.login)} (Personal Account)</option>`,
          ...(ghStatus.orgs || []).map(o => `<option value="${esc(o)}" ${ghOwnerOrg === o ? 'selected' : ''}>${esc(o)} (Organization)</option>`),
        ].join('');
        destinationDetailsHtml = `
          <div style="margin-top:8px;padding:9px 11px;border-radius:8px;background:rgba(30,63,53,0.07);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <span style="font-size:12px;display:inline-flex;align-items:center;gap:6px">
              ${GITHUB_MARK_SVG}
              <span>Connected to GitHub as <strong>@${esc(ghStatus.login)}</strong>${isDirect ? ' (Browser-Direct)' : ''}</span>
            </span>
            ${(ghStatus.source === 'user' || ghStatus.source === 'browser_direct') ? `<button id="unt-gh-disconnect" class="btn-pill btn-pill-secondary" type="button" style="height:26px;padding:0 9px;font-size:11px">Switch Account</button>` : ''}
          </div>
          <div class="kinship-grid" style="margin-top:8px">
            <div>
              <label class="section-label" for="unt-gh-owner">GitHub Owner</label>
              <select id="unt-gh-owner" class="studio-input" style="margin-top:4px">${orgOptions}</select>
            </div>
            <div>
              <label class="section-label" for="unt-gh-repo">Private Repository Name</label>
              <input id="unt-gh-repo" class="studio-input" style="margin-top:4px" type="text" value="${esc(effectiveRepoSlug)}" placeholder="family-archive" />
            </div>
          </div>
          <div style="margin-top:5px;font-size:11.5px;color:var(--ink-secondary)">
            Will create private repository <code>github.com/${esc(ownerDisplay)}/${esc(effectiveRepoSlug)}</code> and commit <code>tree.ged</code>, <code>tree.manifest.json</code>, and sidecars.${isDirect ? ' Calls GitHub directly from your browser with no external database.' : ' Invited relatives only need Google Sign-In to collaborate.'}
          </div>
          ${isDirect ? '' : invitesGridHtml}
        `;
      } else {
        const mode = isDirect ? 'token_assist' : (ghStatus?.oauthMode || 'token_assist');
        const callbackUrl = typeof window !== 'undefined' ? `${window.location.origin}/api/github/oauth/callback` : '/api/github/oauth/callback';
        const originUrl = typeof window !== 'undefined' ? window.location.origin : '';
        destinationDetailsHtml = `
          <div style="margin-top:8px;padding:10px 12px;border-radius:10px;background:rgba(30,63,53,0.06);border:1px solid var(--glass-border)">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
              <div style="font-size:12px;color:var(--ink-primary);flex:1;min-width:200px">
                <strong>Connect GitHub</strong> to create a private repository in your own GitHub account and commit your family tree automatically.
              </div>
              <button id="unt-gh-login-btn" class="btn-pill btn-pill-primary" type="button" style="display:inline-flex;align-items:center;gap:6px;background:#24292f;border-color:#24292f;color:#fff">
                ${GITHUB_MARK_SVG}
                <span>Sign in with GitHub</span>
              </button>
            </div>

            ${ghDeviceFlow ? `
              <div style="margin-top:10px;padding:9px 11px;border-radius:8px;background:var(--surface-elevated,#fff);border:1px solid var(--glass-border-strong)">
                <div style="font-size:12px">Enter this code in the GitHub window that opened (<a href="${esc(ghDeviceFlow.verificationUri)}" target="_blank" rel="noopener noreferrer" style="color:var(--accent)">${esc(ghDeviceFlow.verificationUri)} ↗</a>):</div>
                <div style="display:flex;align-items:center;gap:8px;margin-top:6px">
                  <code style="font-size:17px;font-weight:700;letter-spacing:0.12em;padding:4px 10px;border-radius:6px;background:rgba(30,63,53,0.09)">${esc(ghDeviceFlow.userCode)}</code>
                  <button id="unt-gh-copy-code" class="btn-pill btn-pill-secondary" type="button" style="height:28px;font-size:11.5px">Copy Code</button>
                  <span style="font-size:11.5px;color:var(--ink-muted)">Waiting for approval on GitHub…</span>
                </div>
              </div>
            ` : ''}

            ${(ghShowTokenBox || mode === 'token_assist') ? `
              <div style="margin-top:9px;padding-top:8px;border-top:1px solid var(--glass-border)">
                <div style="font-size:11.5px;color:var(--ink-secondary);margin-bottom:6px">
                  ${mode === 'token_assist'
                    ? 'Clicking Sign in with GitHub opens GitHub with repository permission pre-selected. Generate the token once and paste it below to link your account:'
                    : 'Or connect with a Personal Access Token (repo scope):'}
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                  <input id="unt-gh-token-input" class="studio-input" style="flex:1;min-width:200px" type="password" value="${esc(ghTokenDraft)}" placeholder="ghp_… or github_pat_…" autocomplete="off" />
                  <button id="unt-gh-token-save" class="btn-pill btn-pill-secondary" type="button">Link Account</button>
                </div>
                ${isDirect ? `
                  <label style="display:inline-flex;align-items:center;gap:6px;margin-top:6px;font-size:11px;color:var(--ink-secondary);cursor:pointer">
                    <input id="unt-gh-remember" type="checkbox" ${ghRememberDevice ? 'checked' : ''} />
                    <span>Remember GitHub token on this device (otherwise cleared when tab closes)</span>
                  </label>
                ` : ''}
              </div>
            ` : `
              <div style="margin-top:6px">
                <button id="unt-gh-toggle-token" type="button" style="background:none;border:0;padding:0;font-size:11px;color:var(--ink-muted);text-decoration:underline;cursor:pointer">Use a Personal Access Token instead</button>
              </div>
            `}

            ${(isDirect && fb.configured && bridgeClient?.isConfigured() && !isSignedIn) ? `
              <div style="margin-top:6px">
                <button id="unt-gh-use-cloud" type="button" style="background:none;border:0;padding:0;font-size:11px;color:var(--ink-muted);text-decoration:underline;cursor:pointer">Use Google Sign-In instead so invited relatives don’t need GitHub accounts</button>
              </div>
            ` : ''}

            ${(!isDirect && ghStatus?.isStudioAdmin) ? `
              <details style="margin-top:8px">
                <summary style="font-size:11px;color:var(--ink-muted);cursor:pointer">Admin: Configure GitHub OAuth App (${mode === 'web_popup' ? 'Web Popup active' : mode === 'device_flow' ? 'Device Flow active' : 'not configured'})</summary>
                <div style="margin-top:6px;font-size:11.5px;color:var(--ink-secondary)">
                  Register a <a href="https://github.com/settings/applications/new" target="_blank" rel="noopener noreferrer" style="color:var(--accent)">GitHub OAuth App ↗</a>${originUrl ? ` with Homepage <code>${esc(originUrl)}</code>` : ''} and Callback URL <code>${esc(callbackUrl)}</code> (or enable Device Flow with Client ID only):
                </div>
                <div class="kinship-grid" style="margin-top:6px">
                  <input id="unt-gh-admin-cid" class="studio-input" type="text" value="${esc(ghAdminClientId)}" placeholder="GitHub OAuth Client ID (Ov23li…)" />
                  <input id="unt-gh-admin-sec" class="studio-input" type="password" value="${esc(ghAdminClientSecret)}" placeholder="Client Secret (optional if Device Flow enabled)" autocomplete="off" />
                </div>
                <div style="margin-top:6px;display:flex;justify-content:flex-end">
                  <button id="unt-gh-admin-save" class="btn-pill btn-pill-secondary" type="button" style="height:28px;font-size:11.5px">Save OAuth App Config</button>
                </div>
              </details>
            ` : ''}
          </div>
        `;
      }
    }

    const canSubmit = !busy
      && (storageDest === 'local'
        || (storageDest === 'cloud' && isSignedIn && fb.configured && bridgeClient?.isConfigured())
        || (storageDest === 'github' && (isSignedIn || ghDirectBrowserMode) && ghStatus?.connected));

    const submitLabel = busy
      ? (storageDest === 'github' ? 'Creating Private GitHub Repo…' : 'Creating Family Tree…')
      : (storageDest === 'github'
        ? 'Create Private GitHub Repo'
        : (storageDest === 'cloud' ? 'Create Cloud Archive' : 'Open Family Tree'));

    root.innerHTML = `
      ${errorMsg ? `<div class="ws-alert" role="alert" style="margin-bottom:8px">${esc(errorMsg)}</div>` : ''}

      <div class="seg-control" style="margin-bottom:10px;grid-template-columns:repeat(4, minmax(0, 1fr))">
        <button class="seg-btn ${sourceTab === 'sheet' ? 'active' : ''}" data-unt-tab="sheet" type="button">Spreadsheet</button>
        <button class="seg-btn ${sourceTab === 'blank' ? 'active' : ''}" data-unt-tab="blank" type="button">Blank Tree</button>
        <button class="seg-btn ${sourceTab === 'ged' ? 'active' : ''}" data-unt-tab="ged" type="button">GEDCOM (.ged)</button>
        <button class="seg-btn ${sourceTab === 'prefill' ? 'active' : ''}" data-unt-tab="prefill" type="button">From Loaded</button>
      </div>

      ${sourcePaneHtml}

      <div class="util-card" style="margin-top:10px;padding:11px 12px;border-color:var(--glass-border-strong)">
        <div class="kinship-grid">
          <div>
            <label class="section-label" for="unt-title">Family Tree Name</label>
            <input id="unt-title" class="studio-input" style="margin-top:4px" type="text" value="${esc(effectiveTitle)}" placeholder="e.g. Vance Family Archive" />
          </div>
          <div>
            <label class="section-label">Where to Save</label>
            <div class="seg-control" style="margin-top:4px;grid-template-columns:repeat(3, minmax(0, 1fr))">
              <button class="seg-btn ${storageDest === 'cloud' ? 'active' : ''}" data-unt-dest="cloud" type="button">Cloud Archive</button>
              <button class="seg-btn ${storageDest === 'github' ? 'active' : ''}" data-unt-dest="github" type="button">GitHub Repo</button>
              <button class="seg-btn ${storageDest === 'local' ? 'active' : ''}" data-unt-dest="local" type="button">This Browser</button>
            </div>
          </div>
        </div>

        ${destinationDetailsHtml}

        ${showAutoLinkRow ? `
          <label style="display:flex;align-items:center;gap:8px;margin-top:9px;font-size:12px;cursor:pointer;color:var(--ink-primary)">
            <input id="unt-autolink" type="checkbox" ${autoLinkWorkspace ? 'checked' : ''} />
            <span>Link matching relatives with my open tree (${realVaults.map(v => esc(v.label)).join(', ')}) so both trees can be viewed together</span>
          </label>
        ` : ''}

        <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:12px">
          <button id="unt-cancel" class="btn-pill btn-pill-secondary" type="button">Cancel</button>
          <button id="unt-submit" class="btn-pill btn-pill-primary" type="button" ${canSubmit ? '' : 'disabled'}>
            ${esc(submitLabel)}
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
    root.querySelector('#unt-cancel')?.addEventListener('click', cleanupAndClose);

    root.querySelector('#unt-google-signin')?.addEventListener('click', async () => {
      errorMsg = '';
      try {
        const res = await signInWithFirebaseGoogle();
        if (res?.redirected) return;
        if (onSignedInSync) await onSignedInSync(res);
        ghDirectBrowserMode = false;
        ghStatus = null;
        showToast(`Signed in as ${res.user.displayName}.`);
        if (storageDest === 'github') await refreshGitHubStatus(true);
        else draw();
      } catch (err) {
        errorMsg = err?.message || 'Google sign-in failed.';
        draw();
      }
    });

    root.querySelector('#unt-gh-use-direct')?.addEventListener('click', () => {
      ghDirectBrowserMode = true;
      ghStatus = null;
      refreshGitHubStatus(true);
    });
    root.querySelector('#unt-gh-use-cloud')?.addEventListener('click', () => {
      ghDirectBrowserMode = false;
      ghStatus = null;
      draw();
    });
    root.querySelector('#unt-gh-remember')?.addEventListener('change', e => {
      ghRememberDevice = Boolean(e.target.checked);
    });

    // GitHub sign-in, Device Flow, OAuth Popup, and Token Assist handlers
    root.querySelector('#unt-gh-owner')?.addEventListener('change', e => {
      ghOwnerOrg = e.target.value || '';
      draw();
    });
    root.querySelector('#unt-gh-repo')?.addEventListener('input', e => {
      ghCustomRepoSlug = e.target.value;
      ghRepoSlugTouched = true;
    });
    root.querySelector('#unt-gh-disconnect')?.addEventListener('click', async () => {
      try {
        if (ghDirectBrowserMode || ghStatus?.source === 'browser_direct' || !isSignedIn) {
          clearBrowserGitHubSession();
        } else {
          await bridgeClient.disconnectGitHub();
        }
        ghStatus = null;
        await refreshGitHubStatus(true);
      } catch (err) {
        errorMsg = err?.message || 'Could not disconnect GitHub.';
        draw();
      }
    });
    root.querySelector('#unt-gh-toggle-token')?.addEventListener('click', () => {
      ghShowTokenBox = true;
      draw();
    });
    root.querySelector('#unt-gh-login-btn')?.addEventListener('click', async () => {
      errorMsg = '';
      const useDirect = ghDirectBrowserMode || !isSignedIn;
      const mode = useDirect ? 'token_assist' : (ghStatus?.oauthMode || 'token_assist');
      if (mode === 'web_popup') {
        try {
          const init = await bridgeClient.initGitHubOAuthPopup();
          if (init?.authorizeUrl && typeof window !== 'undefined') {
            window.open(init.authorizeUrl, 'fts_github_oauth', 'width=560,height=680,noopener=no');
          }
        } catch (err) {
          errorMsg = err?.message || 'Could not start GitHub OAuth sign-in.';
          draw();
        }
        return;
      }
      if (mode === 'device_flow') {
        try {
          const dev = await bridgeClient.startGitHubDeviceFlow();
          ghDeviceFlow = dev;
          if (typeof window !== 'undefined' && dev.verificationUri) {
            window.open(dev.verificationUri, 'fts_github_device', 'width=560,height=680');
          }
          draw();
          scheduleNextDevicePoll(dev.flowId, dev.interval || 5);
        } catch (err) {
          errorMsg = err?.message || 'Could not start GitHub Device Flow.';
          draw();
        }
        return;
      }
      // Assisted pre-filled GitHub authorization window
      ghShowTokenBox = true;
      if (typeof window !== 'undefined') {
        window.open(
          'https://github.com/settings/tokens/new?description=Family+Tree+Studio+Archive&scopes=repo,read:org',
          'fts_github_token',
          'width=720,height=720'
        );
      }
      draw();
      root.querySelector('#unt-gh-token-input')?.focus();
    });

    root.querySelector('#unt-gh-copy-code')?.addEventListener('click', async () => {
      if (!ghDeviceFlow?.userCode) return;
      try {
        await navigator.clipboard.writeText(ghDeviceFlow.userCode);
        showToast('Copied GitHub verification code.');
      } catch {}
    });

    root.querySelector('#unt-gh-token-input')?.addEventListener('input', e => { ghTokenDraft = e.target.value; });
    root.querySelector('#unt-gh-token-save')?.addEventListener('click', async () => {
      if (!ghTokenDraft.trim()) {
        errorMsg = 'Paste your GitHub token first.';
        draw();
        return;
      }
      errorMsg = '';
      try {
        if (ghDirectBrowserMode || !isSignedIn) {
          const verified = await verifyBrowserGitHubToken(ghTokenDraft.trim());
          saveBrowserGitHubSession(verified, { rememberOnDevice: ghRememberDevice });
          ghTokenDraft = '';
          ghShowTokenBox = false;
          ghStatus = verified;
          showToast(`Connected to GitHub as @${verified.login}.`);
          draw();
        } else {
          const res = await bridgeClient.connectGitHubToken(ghTokenDraft.trim());
          ghTokenDraft = '';
          ghShowTokenBox = false;
          await refreshGitHubStatus(true);
          showToast(`Connected to GitHub as @${res.login}.`);
        }
      } catch (err) {
        errorMsg = err?.message || 'Could not verify GitHub token.';
        draw();
      }
    });

    root.querySelector('#unt-gh-admin-cid')?.addEventListener('input', e => { ghAdminClientId = e.target.value; });
    root.querySelector('#unt-gh-admin-sec')?.addEventListener('input', e => { ghAdminClientSecret = e.target.value; });
    root.querySelector('#unt-gh-admin-save')?.addEventListener('click', async () => {
      errorMsg = '';
      try {
        const res = await bridgeClient.saveGitHubOAuthConfig({
          clientId: ghAdminClientId.trim(),
          clientSecret: ghAdminClientSecret.trim(),
        });
        ghAdminClientSecret = '';
        await refreshGitHubStatus(true);
        showToast(`Saved GitHub OAuth configuration (${res.oauthMode}).`);
      } catch (err) {
        errorMsg = err?.message || 'Could not save GitHub OAuth config.';
        draw();
      }
    });

    // Source Tab 1: Spreadsheet / Google Sheets / .xlsx / Pets CSV
    root.querySelector('#unt-gsheet-url')?.addEventListener('input', e => { googleSheetUrl = e.target.value; });
    root.querySelector('#unt-gsheet-fetch')?.addEventListener('click', async () => {
      if (!googleSheetUrl.trim()) {
        errorMsg = 'Paste a Google Sheets URL first.';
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
        showToast(`Loaded "${fetched.peopleTab}"${fetched.petsTab ? ` and "${fetched.petsTab}"` : ''} from Google Sheets.`);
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
          showToast(`Loaded .xlsx workbook (${wb.tabs.length} tab${wb.tabs.length === 1 ? '' : 's'}).`);
        } else {
          const txt = await f.text();
          if (isPetsCsvTable(txt)) {
            petsCsvText = txt;
            showToast('Loaded Family Pets CSV.');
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
      showToast(`Added Pets CSV (${f.name}).`);
      draw();
    });

    root.querySelector('#unt-apply-pets-active')?.addEventListener('click', async () => {
      if (!active || activeIsDemo || !petsCsvText.trim()) return;
      try {
        const pRes = importPetsSheetToSidecar(petsCsvText, active.tree);
        if (pRes.pets.length === 0) {
          errorMsg = 'No pet rows were found in that CSV.';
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
        cleanupAndClose();
        onActivatedVault?.(active);
        showToast(`Added ${addedCount} pet${addedCount === 1 ? '' : 's'} to "${active.label}".`);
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
      showToast('Downloaded blank People and Pets CSV templates.');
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

    // Source Tab 4: From Loaded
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
        placeholder: 'Search person (optional)',
        allowClear: true,
      });
      prefillPersonSel.addEventListener('change', () => {
        prefillAnchorId = prefillPersonSel.value || '';
        draw();
      });
    }

    // Submit Handler (Browser Local, Cloud Archive, or Private GitHub Repo)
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
        cleanupAndClose();
        onActivatedVault?.(entry);
        showToast(
          `Opened "${finalTitle}" (${entry.tree.stats.people} people${entry.tree.pets?.length ? `, ${entry.tree.pets.length} pets` : ''}).`
        );
        if (bridgeInfo) {
          setTimeout(() => showToast(`Linked "${bridgeInfo.matchName}" with ${bridgeInfo.leftLabel}.`), 700);
        }
        return;
      }

      // Cloud Archive (Firestore) or Private GitHub Repository (Cloud-Bridged or Browser-Direct)
      busy = true;
      draw();
      try {
        const isGithubDest = storageDest === 'github';
        const repoSlug = isGithubDest
          ? slugifyVaultId((root.querySelector('#unt-gh-repo')?.value || ghCustomRepoSlug || finalTitle).trim(), 'family-archive')
          : slugifyVaultId(finalTitle, 'family-archive');
        const coAdmins = coAdminEmails.split(/[,;\n]+/).map(s => s.trim().toLowerCase()).filter(s => s.includes('@'));
        const contribs = contributorEmails.split(/[,;\n]+/).map(s => s.trim().toLowerCase()).filter(s => s.includes('@'));

        if (isGithubDest && (ghDirectBrowserMode || !isSignedIn)) {
          const savedSess = getSavedBrowserGitHubSession();
          const directToken = ghStatus?.token || savedSess?.token || '';
          const created = await createBrowserPrivateGitHubRepo({
            token: directToken,
            repoName: repoSlug,
            organization: ghOwnerOrg,
            title: finalTitle,
            defaultBranch: 'main',
            repoFiles: bundle.repoFiles,
          });
          if (sourceTab === 'prefill' && prefillMode === 'entire_tree' && sourceVault?.kind === 'local') {
            await registry.removeLocalVault(sourceVault.id);
          }
          const loaderCfg = buildBrowserGitHubVaultLoaderConfig(created.repo, {
            branch: created.defaultBranch || 'main',
            token: directToken,
          });
          const loadedEntry = await registry.loadRemoteVault(loaderCfg.baseUrl, {
            fetcher: loaderCfg.fetcher,
            vaultId: created.vaultId,
            kind: 'private',
            source: 'github-direct',
            repo: created.repo,
            repoUrl: created.repoUrl,
          });
          onActivatedVault?.(loadedEntry);
          const bridgeInfo = autoLinkNewVaultToRealTrees(created.vaultId, loadedEntry?.tree);
          createdSuccess = {
            vaultId: created.vaultId,
            title: created.title || finalTitle,
            repo: created.repo,
            repoUrl: created.repoUrl,
            summary: `Created private GitHub repository ${created.repo} directly from your browser (${bundle.stats.people} people${bundle.stats.pets ? `, ${bundle.stats.pets} pets` : ''}, ${created.committedFiles || bundle.repoFiles.length} initial files committed).`,
            coAdmins: [],
            bridgeInfo,
          };
          showToast(`Created private GitHub repo ${created.repo}.`);
          return;
        }

        const created = await bridgeClient.createPrivateVault({
          vaultId: repoSlug,
          repoName: repoSlug,
          organization: isGithubDest ? ghOwnerOrg : '',
          title: finalTitle,
          storage: isGithubDest ? 'github' : 'firestore',
          defaultBranch: 'main',
          repoFiles: bundle.repoFiles,
          admins: coAdmins,
          invites: [
            ...coAdmins.map(email => ({ email, role: 'admin' })),
            ...contribs.map(email => ({ email, role: 'contributor' })),
          ],
        });

        try { await bridgeClient.getMe(); } catch {}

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
            vaultId: created.vaultId,
            kind: 'private',
            source: 'cloud-bridge',
            repo: created.repo || '',
            repoUrl: created.repoUrl || '',
          });
          onActivatedVault?.(loadedEntry);
        }

        const bridgeInfo = autoLinkNewVaultToRealTrees(created.vaultId, loadedEntry?.tree);

        createdSuccess = {
          vaultId: created.vaultId,
          title: created.title || finalTitle,
          repo: created.repo || '',
          repoUrl: created.repoUrl || '',
          summary: created.storage === 'github'
            ? `Created private GitHub repository ${created.repo} (${bundle.stats.people} people${bundle.stats.pets ? `, ${bundle.stats.pets} pets` : ''}, ${created.committedFiles || bundle.repoFiles.length} initial files committed).`
            : `Saved to private cloud archive (${bundle.stats.people} people${bundle.stats.pets ? `, ${bundle.stats.pets} pets` : ''}). Sign in on any device to open it.`,
          coAdmins,
          bridgeInfo,
        };
        showToast(created.storage === 'github'
          ? `Created private GitHub repo ${created.repo}.`
          : `Created private archive "${created.title || finalTitle}".`);
      } catch (err) {
        errorMsg = err?.message || 'Could not create private archive.';
      } finally {
        busy = false;
        if (modalAlive) draw();
      }
    });
  }

  draw();
}
