/**
 * vault-modals.js — Multi-Tree Switcher, Client-Side Vault Federation ("Join Trees in RAM"),
 * Family Group & Invites Manager, Private Vault Setup Wizard, Draft Basket + PR Preview / Submit,
 * Admin Review Queue, and In-App Add Memory / Fact / Pet / Voice / Bio Quick-Import Modal.
 */

import { compileMergedGedcom } from '../core/gedcom-compiler.js';
import { displayName } from '../core/gedcom-parser.js';
import {
  BRANCH_MODES,
  previewSubtreeExtraction,
  extractSubtreeVaultBundle,
  slugifyVaultId,
} from '../core/subtree-extractor.js';
import { enhancePersonSelect } from './person-picker.js';
import { resolveVaultRole, canAdministerVault } from './settings-modal.js';
import { getNameRecordLabel } from '../core/share-link.js';
import { resolvePortraitPermission } from '../core/portrait-policy.js';
import { buildImdbSearchUrl } from '../integrations/family-utilities.js';
import {
  BRIDGE_CONFLICT_POLICIES,
  suggestBridgeAnchors,
  detectBridgeConflicts,
} from '../core/vault-merger.js';
import {
  parseHistoricalDocumentText,
  extractVoiceTranscriptFacts,
  runBrowserImageOcr,
} from '../core/scan-ocr.js';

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

async function resizeImageFileToDataUrl(file, maxDim = 360) {
  if (!file) return '';
  return new Promise((resolve) => {
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.84));
      };
      img.onerror = () => resolve(String(fr.result || ''));
      img.src = String(fr.result || '');
    };
    fr.onerror = () => resolve('');
    fr.readAsDataURL(file);
  });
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
  onOpenBranchWizard,
  onOpenSheetImporter,
  onOpenAncestrySync,
  onDownloadOfflineZip,
  onBridgesChanged,
  initialTab = 'vaults',
  showToast,
}) {
  let activeTab = initialTab;
  let liveMembers = null;
  let loadingMembers = false;
  let liveAudit = null;
  let loadingAudit = false;

  // Multi-tree anchor & conflict resolution state
  let fedVaultAIdx = 0;
  let fedVaultBIdx = 1;
  let fedLeftVal = '';
  let fedRightVal = '';
  let fedRelType = 'same_person';
  let fedPolicy = 'prefer_more_complete';
  let fedOverrides = {};

  openModal(
    'Family Trees, Federation & Private Vaults',
    'Switch trees, branch or import new trees, set multi-tree anchor nodes & conflict rules, or manage Family Group access.',
    '<div id="vault-hub-root"></div>'
  );

  const root = document.getElementById('vault-hub-root');

  async function ensureLiveMembers(active) {
    if (liveMembers !== null || loadingMembers || !active || !bridgeClient?.isConfigured() || !bridgeClient.idToken) return;
    if (active.kind !== 'private') return;
    loadingMembers = true;
    try {
      const res = await bridgeClient.listMembers(active.id);
      liveMembers = Array.isArray(res?.members) ? res.members : [];
      draw();
    } catch {
      liveMembers = [];
    } finally {
      loadingMembers = false;
    }
  }

  async function ensureLiveAudit(active) {
    if (liveAudit !== null || loadingAudit || !active || !bridgeClient?.isConfigured() || !bridgeClient.idToken) return;
    if (active.kind !== 'private') return;
    loadingAudit = true;
    try {
      const res = await bridgeClient.listAuditEvents(active.id, 30);
      liveAudit = Array.isArray(res?.events) ? res.events : [];
      draw();
    } catch {
      liveAudit = [];
    } finally {
      loadingAudit = false;
    }
  }

  const REL_LABELS = {
    same_person: 'Same Person (Merge)',
    spouse: 'Spouse / Partner',
    parent_of_right: 'Parent of B',
    child_of_right: 'Child of B',
  };

  function resolveBridgeEndpoint(val, vaults) {
    if (!val || !val.includes(':')) return { vault: null, person: null };
    const idx = val.indexOf(':');
    const vid = val.slice(0, idx);
    const pid = val.slice(idx + 1);
    const vault = vaults.find(v => v.id === vid) || null;
    const person = vault?.tree?.individuals?.get(pid) || null;
    return { vault, person };
  }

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
        <div class="util-card" style="border-color:var(--glass-border-strong)">
          <h3>🌱 Create, Import, Sync &amp; Back Up Family Trees</h3>
          <p>Branch a new tree from any person, import straight from a spreadsheet, safely re-sync a fresh Ancestry <code>.ged</code> without losing sidecars, or save a self-contained offline heirloom backup.</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px">
            <button id="ts-branch-vault" class="btn-pill btn-pill-primary" type="button">🌱 Branch / Start New Tree</button>
            <button id="ts-open-ged" class="btn-pill btn-pill-secondary" type="button">+ Open Local .GED</button>
            <button id="ts-sheet-import" class="btn-pill btn-pill-secondary" type="button">📊 Import from Spreadsheet</button>
            <button id="ts-ancestry-sync" class="btn-pill btn-pill-secondary" type="button">🔄 Sync Ancestry .GED</button>
            <button id="ts-offline-zip" class="btn-pill btn-pill-secondary" type="button">📦 Offline .ZIP Backup</button>
            <button id="ts-load-media" class="btn-pill btn-pill-secondary" type="button">📷 Load Photos Folder</button>
            <button id="ts-new-vault" class="btn-pill btn-pill-secondary" type="button">Manifest Setup Wizard</button>
          </div>
        </div>
        <div class="util-card">
          <h3>🔗 Open Public Vault Repository URL</h3>
          <p>Load any public GitHub vault matching <code>tree.manifest.json</code> + <code>tree.ged</code> (identical schema to private family vaults).</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <input id="ts-remote-url" class="studio-input" style="flex:1;min-width:190px" type="url" placeholder="https://github.com/owner/family-vault-repo" />
            <button id="ts-remote-load" class="btn-pill btn-pill-secondary" type="button">Load Vault</button>
          </div>
        </div>
      `;
    } else if (activeTab === 'federate') {
      const existingBridges = registry.getBridges();
      if (vaults.length < 2) {
        paneHtml = `
          <div class="util-card">
            <h3>🧬 Join Private Subtrees or Friend Trees (RAM-Only)</h3>
            <p>Branch a new family tree, import a spreadsheet, or load a second <code>.ged</code> file (for example, your mom's side or a partner's family) to stitch two vaults together strictly inside your browser's local memory — with <strong>smart anchor suggestions</strong>, <strong>conflict resolution</strong>, and <strong>zero cross-repo data leakage</strong>.</p>
            <div class="util-actions">
              <button id="fed-branch-new" class="btn-pill btn-pill-primary" type="button">🌱 Branch New Tree from Current</button>
              <button id="fed-add-ged" class="btn-pill btn-pill-secondary" type="button">+ Load 2nd .GED to Join</button>
              <button id="fed-load-sample" class="btn-pill btn-pill-secondary" type="button">Try Sample Subtree</button>
            </div>
          </div>
        `;
      } else {
        if (fedVaultAIdx >= vaults.length) fedVaultAIdx = 0;
        if (fedVaultBIdx >= vaults.length || fedVaultBIdx === fedVaultAIdx) {
          fedVaultBIdx = fedVaultAIdx === 0 ? 1 : 0;
        }
        const vA = vaults[fedVaultAIdx];
        const vB = vaults[fedVaultBIdx];
        const suggestions = suggestBridgeAnchors(vA.tree, vB.tree, 5);

        // Pre-fill default endpoints from top suggestion if empty or pointing to another vault pair
        if (!fedLeftVal || !fedLeftVal.startsWith(`${vA.id}:`)) {
          fedLeftVal = suggestions[0]
            ? `${vA.id}:${suggestions[0].leftId}`
            : (vA.tree.list[0] ? `${vA.id}:${vA.tree.list[0].id}` : '');
        }
        if (!fedRightVal || !fedRightVal.startsWith(`${vB.id}:`)) {
          fedRightVal = suggestions[0]
            ? `${vB.id}:${suggestions[0].rightId}`
            : (vB.tree.list[0] ? `${vB.id}:${vB.tree.list[0].id}` : '');
        }

        const { person: leftPerson } = resolveBridgeEndpoint(fedLeftVal, vaults);
        const { person: rightPerson } = resolveBridgeEndpoint(fedRightVal, vaults);
        const conflicts = (fedRelType === 'same_person' && leftPerson && rightPerson)
          ? detectBridgeConflicts(leftPerson, rightPerson, vA.label, vB.label)
          : [];

        const optsFor = (v, selectedVal) => {
          const slice = v.tree.list.slice(0, 150);
          const selPid = selectedVal && selectedVal.startsWith(`${v.id}:`) ? selectedVal.slice(v.id.length + 1) : '';
          const hasSel = selPid && slice.some(p => p.id === selPid);
          const selP = (!hasSel && selPid) ? v.tree.individuals.get(selPid) : null;
          const items = selP ? [selP, ...slice] : slice;
          return items.map(p => {
            const val = `${v.id}:${p.id}`;
            return `<option value="${esc(val)}" ${val === selectedVal ? 'selected' : ''}>${esc(displayName(p, false))}</option>`;
          }).join('');
        };

        const vaultSelectRow = vaults.length > 2 ? `
          <div class="kinship-grid" style="margin-bottom:8px">
            <div>
              <label class="section-label" for="fed-vault-a">Primary Tree (A)</label>
              <select id="fed-vault-a" class="studio-input" style="margin-top:4px">
                ${vaults.map((v, i) => `<option value="${i}" ${i === fedVaultAIdx ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="section-label" for="fed-vault-b">Secondary Tree (B)</label>
              <select id="fed-vault-b" class="studio-input" style="margin-top:4px">
                ${vaults.map((v, i) => `<option value="${i}" ${i === fedVaultBIdx ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}
              </select>
            </div>
          </div>
        ` : '';

        const suggestionsHtml = suggestions.length > 0 ? `
          <div style="margin:8px 0 10px;padding:8px 10px;border-radius:10px;background:rgba(30,63,53,0.07);border:1px solid var(--glass-border)">
            <div style="font-size:11.5px;font-weight:700;color:var(--accent);margin-bottom:6px">✨ Suggested Anchor Matches (${suggestions.length} found automatically)</div>
            <div style="display:flex;flex-direction:column;gap:5px">
              ${suggestions.map((s, idx) => `
                <button type="button" class="audit-row" data-apply-suggestion="${idx}" style="padding:6px 9px;text-align:left">
                  <div>
                    <strong style="font-size:12.5px">${esc(s.leftName)} ↔ ${esc(s.rightName)}</strong>
                    <div style="font-size:11px;color:var(--ink-secondary)">${esc(s.reasons.join(' · '))}</div>
                  </div>
                  <span class="sev-pill sev-info">${s.confidence}% match</span>
                </button>
              `).join('')}
            </div>
          </div>
        ` : `
          <div style="margin:6px 0 10px;font-size:11.5px;color:var(--ink-muted)">
            No identical person names detected automatically — choose any two anchor people below and pick how they relate (e.g. Spouse, Parent, or Child).
          </div>
        `;

        const conflictSectionHtml = fedRelType !== 'same_person'
          ? `<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(30,63,53,0.06);font-size:12px;color:var(--ink-secondary)">
               🔗 Relational bridge (<strong>${esc(REL_LABELS[fedRelType] || fedRelType)}</strong>): Both people stay distinct nodes connected by a unified family link — no fields are overwritten.
             </div>`
          : `
            <div style="margin-top:10px;padding:10px;border-radius:10px;border:1px solid var(--glass-border);background:var(--surface-elevated,rgba(255,255,255,0.45))">
              <label class="section-label" for="fed-policy">⚖️ Conflicting Info Resolution Method</label>
              <select id="fed-policy" class="studio-input" style="margin-top:4px">
                ${BRIDGE_CONFLICT_POLICIES.map(pol => `<option value="${esc(pol.id)}" ${pol.id === fedPolicy ? 'selected' : ''}>${esc(pol.label)}</option>`).join('')}
              </select>
              <div style="font-size:11px;color:var(--ink-muted);margin-top:4px">${esc(BRIDGE_CONFLICT_POLICIES.find(p => p.id === fedPolicy)?.desc || '')}</div>
              ${conflicts.length === 0 ? `
                <div style="margin-top:8px;font-size:12px;color:var(--accent);font-weight:600">✅ No conflicting vitals found between these two anchor records!</div>
              ` : `
                <div style="margin-top:8px">
                  <div style="font-size:11.5px;font-weight:700;color:#b45309;margin-bottom:6px">⚠️ ${conflicts.length} Field Disagreement${conflicts.length === 1 ? '' : 's'} — Override Individually or Use Policy:</div>
                  <div style="display:flex;flex-direction:column;gap:6px">
                    ${conflicts.map(c => {
                      const ov = fedOverrides[c.field] || '';
                      return `
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:6px 8px;border-radius:8px;background:rgba(180,83,9,0.06);font-size:11.5px">
                          <div style="flex:1;min-width:170px">
                            <strong>${esc(c.label)}</strong><br/>
                            <span style="color:var(--ink-secondary)">A: <code>${esc(c.leftValue)}</code></span><br/>
                            <span style="color:var(--ink-secondary)">B: <code>${esc(c.rightValue)}</code></span>
                          </div>
                          <select class="studio-input" data-conflict-field="${esc(c.field)}" style="width:175px;height:30px;font-size:11.5px">
                            <option value="" ${!ov ? 'selected' : ''}>Use Policy Default</option>
                            <option value="left" ${ov === 'left' ? 'selected' : ''}>Keep ${esc(vA.label.slice(0, 18))}</option>
                            <option value="right" ${ov === 'right' ? 'selected' : ''}>Keep ${esc(vB.label.slice(0, 18))}</option>
                            <option value="both" ${ov === 'both' ? 'selected' : ''}>Keep Both (Annotate)</option>
                          </select>
                        </div>`;
                    }).join('')}
                  </div>
                </div>
              `}
            </div>
          `;

        paneHtml = `
          <div class="util-card">
            <h3>🧬 Stitch Vaults in Local Memory (Anchor &amp; Conflict Controls)</h3>
            <p>Pick an anchor node pairing between two trees and choose how they connect and resolve conflicting info. Edits always route strictly back to each node's owning vault.</p>
            ${existingBridges.length > 0 ? `<div class="rel-chips" style="margin-bottom:8px">
              ${existingBridges.map((b, i) => {
                const lRes = resolveBridgeEndpoint(b.left, vaults);
                const rRes = resolveBridgeEndpoint(b.right, vaults);
                const lTxt = lRes.person ? displayName(lRes.person, false) : b.left;
                const rTxt = rRes.person ? displayName(rRes.person, false) : b.right;
                const typeTag = REL_LABELS[b.type || 'same_person'] || b.type;
                return `<span class="rel-chip rel-chip-accent" style="gap:6px">
                  <small>${esc(typeTag)}</small>
                  <span>${esc(lTxt)} ↔ ${esc(rTxt)}</span>
                  <button type="button" data-remove-bridge="${i}" title="Remove bridge" style="border:0;background:none;color:inherit;cursor:pointer;font-weight:700;padding:0 2px">×</button>
                </span>`;
              }).join('')}
            </div>` : ''}
            ${vaultSelectRow}
            ${suggestionsHtml}
            <div class="kinship-grid">
              <div>
                <label class="section-label" for="fed-left">Anchor in ${esc(vA.label)}</label>
                <select id="fed-left" class="studio-input" style="margin-top:5px">${optsFor(vA, fedLeftVal)}</select>
              </div>
              <div>
                <label class="section-label" for="fed-right">Anchor in ${esc(vB.label)}</label>
                <select id="fed-right" class="studio-input" style="margin-top:5px">${optsFor(vB, fedRightVal)}</select>
              </div>
            </div>
            <div style="margin-top:8px">
              <label class="section-label" for="fed-rel-type">How Do These Anchor Nodes Relate?</label>
              <select id="fed-rel-type" class="studio-input" style="margin-top:4px">
                <option value="same_person" ${fedRelType === 'same_person' ? 'selected' : ''}>🔗 Same Person — Merge into one unified node</option>
                <option value="spouse" ${fedRelType === 'spouse' ? 'selected' : ''}>💍 Spouse / Partner — Connect as a couple across trees</option>
                <option value="parent_of_right" ${fedRelType === 'parent_of_right' ? 'selected' : ''}>🌿 Anchor A is the Parent of Anchor B</option>
                <option value="child_of_right" ${fedRelType === 'child_of_right' ? 'selected' : ''}>👶 Anchor A is the Child of Anchor B</option>
              </select>
            </div>
            ${conflictSectionHtml}
            <div class="util-actions" style="margin-top:10px">
              <button id="fed-join-btn" class="btn-pill btn-pill-primary" type="button">✨ View Unified Joined Tree</button>
              <button id="fed-branch-new" class="btn-pill btn-pill-secondary" type="button">🌱 Branch Another Tree</button>
              <button id="fed-add-ged" class="btn-pill btn-pill-secondary" type="button">+ Load Another .GED</button>
            </div>
          </div>
        `;
      }
    } else if (activeTab === 'members') {
      ensureLiveMembers(active);
      ensureLiveAudit(active);
      const admins = active?.admins || active?.manifest?.access?.admins || [];
      const localInvites = active?._localInvites || [];
      const bridgeUrl = bridgeClient?.getBridgeUrl() || '';
      const peopleOpts = (active?.tree?.list || []).slice(0, 160).map(p => `<option value="${esc(p.id)}">${esc(displayName(p, false))}</option>`).join('');
      const lastInvited = localInvites[localInvites.length - 1]?.email || '';

      const memberRowsHtml = (liveMembers && liveMembers.length > 0)
        ? `<div class="audit-list" style="margin-top:8px">
            ${liveMembers.map((m, idx) => {
              const linkedPerson = m.personId ? active?.tree?.individuals?.get(m.personId) : null;
              const linkedLabel = linkedPerson ? displayName(linkedPerson, false) : (m.personId || 'Not linked yet');
              return `<div class="audit-row" style="cursor:default;flex-direction:column;align-items:stretch;gap:6px">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
                  <div>
                    <strong>${esc(m.email)}</strong>
                    <div style="font-size:11.5px;color:var(--ink-secondary)">Tree Profile: <strong>${esc(linkedLabel)}</strong> · Allows self &amp; descendant portrait suggestions</div>
                  </div>
                  <span class="sev-pill ${m.role === 'admin' ? 'sev-info' : ''}">${esc((m.role || 'contributor').toUpperCase())}</span>
                </div>
                <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                  <select class="studio-input member-person-sel" data-member-email="${esc(m.email)}" data-member-idx="${idx}" style="flex:1;min-width:190px;height:30px;font-size:12px">
                    <option value="">Link to person in tree…</option>
                    ${m.personId ? `<option value="${esc(m.personId)}" selected>${esc(linkedLabel)}</option>` : ''}
                  </select>
                </div>
              </div>`;
            }).join('')}
          </div>`
        : `<div class="rel-chips">
            ${admins.map(a => `<span class="rel-chip rel-chip-accent"><small>ADMIN</small><span>${esc(a)}</span></span>`).join('') || '<span class="rel-chip">Local Owner (Admin)</span>'}
            ${localInvites.map(i => `<span class="rel-chip"><small>${esc(i.role.toUpperCase())}</small><span>${esc(i.email)}</span></span>`).join('')}
          </div>`;

      const auditSectionHtml = active?.kind === 'private' && bridgeClient?.idToken ? `
        <div class="util-card" style="margin-top:8px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
            <h3 style="margin:0">🛡️ Security &amp; Activity Audit Log</h3>
            <button id="audit-refresh-btn" class="btn-pill btn-pill-secondary" type="button" style="height:26px;font-size:11.5px">Refresh</button>
          </div>
          ${loadingAudit
            ? '<div style="font-size:12px;color:var(--ink-muted)">Loading recent vault activity…</div>'
            : (liveAudit && liveAudit.length > 0
              ? `<div style="max-height:190px;overflow:auto;display:flex;flex-direction:column;gap:5px">
                  ${liveAudit.map(ev => `
                    <div style="padding:6px 8px;border-radius:8px;background:rgba(0,0,0,0.03);font-size:11.5px;display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
                      <div>
                        <strong>${esc(ev.action || 'event')}</strong> · <span>${esc(ev.actor || ev.actorEmail || 'system')}</span>
                        ${ev.detail ? `<div style="color:var(--ink-secondary);margin-top:2px">${esc(ev.detail)}</div>` : ''}
                      </div>
                      <span style="font-size:10.5px;color:var(--ink-muted);white-space:nowrap">${esc(String(ev.at || ev.createdAt || '').slice(0, 16).replace('T', ' '))}</span>
                    </div>
                  `).join('')}
                </div>`
              : '<div style="font-size:12px;color:var(--ink-muted)">No recorded activity events yet.</div>')}
        </div>
      ` : '';

      paneHtml = `
        <div class="util-card">
          <h3>👥 Family Group &amp; Invites (${esc(active?.label || 'Active Vault')})</h3>
          <p>Grant allowlist access and link each relative to their tree profile so they can suggest portrait updates for <strong>themselves and their descendants</strong> (Admins can update any portrait directly).</p>
          ${memberRowsHtml}
          <div class="kinship-grid" style="margin-top:8px">
            <input id="inv-email" class="studio-input" type="email" placeholder="relative@example.com" />
            <select id="inv-role" class="studio-input">
              <option value="contributor">Contributor (Submit PRs &amp; Suggest Portraits)</option>
              <option value="viewer">Viewer (Read Only)</option>
              <option value="admin">Admin (Approve PRs, Portraits &amp; Invite)</option>
            </select>
          </div>
          <select id="inv-node" class="studio-input">
            <option value="">Optional: Link to relative’s person node in tree…</option>
            ${peopleOpts}
          </select>
          <div class="util-actions">
            <button id="inv-add-btn" class="btn-pill btn-pill-primary" type="button">+ Grant Access</button>
            <button id="inv-mailto-btn" class="btn-pill btn-pill-secondary" type="button" data-last-email="${esc(lastInvited)}">✉️ Open Invite Email</button>
            <button id="inv-copy-btn" class="btn-pill btn-pill-secondary" type="button">Copy Invite Message</button>
          </div>
        </div>
        ${auditSectionHtml}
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
        placeholder: 'Optional: Type relative’s full name to link their profile…',
        allowClear: true,
      });
    }
    root.querySelectorAll('.member-person-sel').forEach(sel => {
      if (!active?.tree?.list?.length) return;
      const email = sel.dataset.memberEmail;
      enhancePersonSelect(sel, active.tree.list, {
        placeholder: 'Link member to their tree node…',
        allowClear: true,
        onSelect: async (pid) => {
          if (!bridgeClient?.idToken || !active) return;
          try {
            await bridgeClient.updateMember(active.id, email, { personId: pid || null });
            const row = (liveMembers || []).find(m => m.email === email);
            if (row) row.personId = pid || null;
            showToast(pid ? `Linked ${email} to tree profile!` : `Cleared tree profile link for ${email}.`);
            draw();
          } catch (err) {
            showToast(`Could not update member link: ${err.message}`);
          }
        },
      });
    });

    if (activeTab === 'federate' && vaults.length >= 2) {
      const vA = vaults[fedVaultAIdx];
      const vB = vaults[fedVaultBIdx];
      const suggestions = suggestBridgeAnchors(vA.tree, vB.tree, 5);

      root.querySelector('#fed-vault-a')?.addEventListener('change', (e) => {
        fedVaultAIdx = Number(e.target.value) || 0;
        fedLeftVal = '';
        fedOverrides = {};
        draw();
      });
      root.querySelector('#fed-vault-b')?.addEventListener('change', (e) => {
        fedVaultBIdx = Number(e.target.value) || 1;
        fedRightVal = '';
        fedOverrides = {};
        draw();
      });

      root.querySelectorAll('[data-apply-suggestion]').forEach(btn => {
        btn.addEventListener('click', () => {
          const s = suggestions[Number(btn.dataset.applySuggestion)];
          if (!s) return;
          fedLeftVal = `${vA.id}:${s.leftId}`;
          fedRightVal = `${vB.id}:${s.rightId}`;
          fedRelType = 'same_person';
          fedOverrides = {};
          draw();
          showToast(`Selected suggested anchor: ${s.leftName} ↔ ${s.rightName} (${s.confidence}% match)`);
        });
      });

      root.querySelectorAll('[data-remove-bridge]').forEach(btn => {
        btn.addEventListener('click', () => {
          const br = registry.getBridges()[Number(btn.dataset.removeBridge)];
          if (br) {
            registry.removeBridge(br.left, br.right);
            onBridgesChanged?.();
            draw();
            showToast('Removed tree bridge.');
          }
        });
      });

      root.querySelector('#fed-rel-type')?.addEventListener('change', (e) => {
        fedRelType = e.target.value || 'same_person';
        draw();
      });
      root.querySelector('#fed-policy')?.addEventListener('change', (e) => {
        fedPolicy = e.target.value || 'prefer_more_complete';
        draw();
      });
      root.querySelectorAll('[data-conflict-field]').forEach(sel => {
        sel.addEventListener('change', () => {
          const field = sel.dataset.conflictField;
          if (!sel.value) delete fedOverrides[field];
          else fedOverrides[field] = sel.value;
        });
      });

      const fedLeft = root.querySelector('#fed-left');
      const fedRight = root.querySelector('#fed-right');
      if (fedLeft && vA?.tree?.list?.length) {
        enhancePersonSelect(fedLeft, vA.tree.list, {
          valueFn: (p) => `${vA.id}:${p.id}`,
          placeholder: `Type name in ${vA.label}…`,
          allowClear: false,
          onSelect: (val) => {
            fedLeftVal = val;
            fedOverrides = {};
            draw();
          },
        });
      }
      if (fedRight && vB?.tree?.list?.length) {
        enhancePersonSelect(fedRight, vB.tree.list, {
          valueFn: (p) => `${vB.id}:${p.id}`,
          placeholder: `Type name in ${vB.label}…`,
          allowClear: false,
          onSelect: (val) => {
            fedRightVal = val;
            fedOverrides = {};
            draw();
          },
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
    root.querySelector('#ts-branch-vault')?.addEventListener('click', () => {
      if (onOpenBranchWizard) onOpenBranchWizard(null);
    });
    root.querySelector('#fed-branch-new')?.addEventListener('click', () => {
      if (onOpenBranchWizard) onOpenBranchWizard(null);
    });
    root.querySelector('#ts-open-ged')?.addEventListener('click', () => { closeModal(); onTriggerUpload(); });
    root.querySelector('#ts-sheet-import')?.addEventListener('click', () => { closeModal(); onOpenSheetImporter?.(); });
    root.querySelector('#ts-ancestry-sync')?.addEventListener('click', () => { closeModal(); onOpenAncestrySync?.(); });
    root.querySelector('#ts-offline-zip')?.addEventListener('click', () => { closeModal(); onDownloadOfflineZip?.(); });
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

    // Sample Friend / Extended Subtree for testing RAM-only Federation + Conflict Resolution immediately!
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
1 RESI
2 PLAC Rivendell, Eriador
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
      fedLeftVal = '';
      fedRightVal = '';
      fedOverrides = {};
      draw();
      showToast('Loaded sample subtree! Suggested anchor & conflict preview ready below.');
    });

    root.querySelector('#fed-join-btn')?.addEventListener('click', () => {
      const left = root.querySelector('#fed-left')?.value || fedLeftVal;
      const right = root.querySelector('#fed-right')?.value || fedRightVal;
      const ids = vaults.map(v => v.id);
      if (left && right) {
        registry.addBridge({
          left,
          right,
          type: fedRelType || 'same_person',
          conflictPolicy: fedPolicy || 'prefer_more_complete',
          fieldOverrides: { ...fedOverrides },
        });
        onBridgesChanged?.();
      }
      const joined = registry.getFederatedView(ids);
      if (joined && onActivateFederatedTree) {
        closeModal();
        onActivateFederatedTree(joined);
        showToast(`Joined ${ids.length} vaults in local RAM (${joined.stats.people} unified people)!`);
      }
    });

    root.querySelector('#audit-refresh-btn')?.addEventListener('click', () => {
      liveAudit = null;
      ensureLiveAudit(active);
    });

    root.querySelector('#inv-add-btn')?.addEventListener('click', async () => {
      const email = root.querySelector('#inv-email').value.trim().toLowerCase();
      const role = root.querySelector('#inv-role').value;
      const personId = root.querySelector('#inv-node').value || null;
      if (!email || !email.includes('@')) { showToast('Enter a valid email address.'); return; }
      let emailedCount = 0;
      if (bridgeClient?.isConfigured() && bridgeClient.idToken && active) {
        try {
          const invRes = await bridgeClient.inviteMembers(active.id, [{ email, role, personId }]);
          emailedCount = Number(invRes?.emailedCount || 0);
          liveMembers = null;
          liveAudit = null;
        } catch (err) {
          showToast(`Bridge invite error: ${err.message}`);
          return;
        }
      }
      if (active) {
        active._localInvites = [...(active._localInvites || []).filter(i => i.email !== email), { email, role, personId }];
      }
      draw();
      showToast(emailedCount > 0
        ? `📧 Granted ${role} access & emailed invite directly to ${email}!`
        : `Granted ${role} access to ${email}! Click "Open Invite Email" or "Copy Invite Message" to share the link.`);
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

/**
 * Interactive "Branch / Start New Family Tree from Any Node" Wizard:
 * Lets Jon, Mom, Ashley, or any user carve out a clean, hermetic new family archive
 * pre-filled from an existing person node (e.g. Mom's ancestors + descendants without Dad's tree,
 * or Ashley's fresh seed tree), optionally create & register the private GitHub repo in 1 click,
 * and automatically add a personal `same_person` bridge in the creator's workspace!
 */
export function renderBranchVaultWizard({
  registry,
  bridgeClient = null,
  anchorPersonId = null,
  openModal,
  closeModal,
  showToast,
  onActivatedNewVault,
  onActivateFederatedTree,
  onBridgesChanged,
}) {
  const active = registry.getActive();
  const tree = active?.tree;
  if (!tree || tree.list.length === 0) {
    showToast('Load a family tree first to branch from a person node.');
    return;
  }

  let anchorId = (anchorPersonId && tree.individuals.has(anchorPersonId))
    ? anchorPersonId
    : (tree.defaultRootId || tree.list[0].id);
  let branchMode = 'own_lineage';
  let includeAncestorSiblings = true;
  let includeCoParentsAsStubs = true;
  let autoBridge = true;

  const anchorPerson = () => tree.individuals.get(anchorId) || tree.list[0];
  const defaultTitleFor = (p) => {
    const surname = (p?.surname || '').trim();
    const given = (p?.preferredName || p?.given || 'Family').trim();
    return surname ? `${surname} Family Archive` : `${given}'s Family Tree`;
  };

  let customTitle = defaultTitleFor(anchorPerson());
  let customRepo = slugifyVaultId(customTitle, 'family-archive');
  let customAdmins = bridgeClient?.profile?.email || '';
  let customInvites = '';
  let existingRepo = '';
  let userGhToken = '';
  let statusBanner = '';
  let createdResult = null;

  openModal(
    '🌱 Start & Pre-Fill a New Family Tree',
    'Branch an independent family archive from any person — with zero extended-lineage leakage — and auto-link it in your workspace.',
    '<div id="branch-wizard-root"></div>'
  );

  const root = document.getElementById('branch-wizard-root');
  const canTryCloud = Boolean(bridgeClient?.isConfigured() && bridgeClient?.idToken);

  function draw() {
    const p = anchorPerson();
    const pName = p ? displayName(p, false) : anchorId;
    const stats = previewSubtreeExtraction(tree, anchorId, {
      mode: branchMode,
      includeAncestorSiblings,
      includeCoParentsAsStubs,
    });
    const modeInfo = BRANCH_MODES[branchMode] || BRANCH_MODES.own_lineage;

    if (createdResult) {
      root.innerHTML = `
        <div class="util-card" style="border-color:var(--accent)">
          <h3>✅ Created &amp; Linked “${esc(createdResult.title)}”</h3>
          <p>${esc(createdResult.summary)}</p>
          ${createdResult.repoUrl ? `<p style="font-size:12px">Private Repository: <a href="${esc(createdResult.repoUrl)}" target="_blank" rel="noopener noreferrer">${esc(createdResult.repo)}</a></p>` : ''}
          ${createdResult.bridged ? `<p style="font-size:12px;color:var(--accent)"><strong>🔗 Workspace Bridge Active:</strong> Linked <code>${esc(createdResult.bridge.left)}</code> ↔ <code>${esc(createdResult.bridge.right)}</code> — Mom’s/partner’s repo stays 100% separate while you can view both trees joined!</p>` : ''}
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
            ${createdResult.canFederate ? `<button id="bw-open-unified" class="btn-pill btn-pill-primary" type="button">🧬 View Both Trees Joined Now</button>` : ''}
            <button id="bw-open-new" class="btn-pill ${createdResult.canFederate ? 'btn-pill-secondary' : 'btn-pill-primary'}" type="button">Open “${esc(createdResult.title)}”</button>
            <button id="bw-done" class="btn-pill btn-pill-secondary" type="button">Done</button>
          </div>
        </div>
      `;
      root.querySelector('#bw-open-unified')?.addEventListener('click', () => {
        const joined = registry.getFederatedView(registry.listVaults().map(v => v.id));
        closeModal?.();
        if (joined && onActivateFederatedTree) {
          onActivateFederatedTree(joined);
          showToast(`Unified ${registry.listVaults().length} trees in local RAM (${joined.stats.people} people)!`);
        }
      });
      root.querySelector('#bw-open-new')?.addEventListener('click', () => {
        closeModal?.();
        if (createdResult.entry && onActivatedNewVault) onActivatedNewVault(createdResult.entry);
      });
      root.querySelector('#bw-done')?.addEventListener('click', () => closeModal?.());
      return;
    }

    const modeOptions = Object.values(BRANCH_MODES).map(m => `
      <label class="audit-row ${m.id === branchMode ? 'vault-active' : ''}" style="cursor:pointer;align-items:flex-start;gap:10px">
        <input type="radio" name="bw-mode" value="${m.id}" ${m.id === branchMode ? 'checked' : ''} style="margin-top:3px" />
        <div style="flex:1">
          <strong>${esc(m.label)}</strong>
          <div style="font-size:11.5px;color:var(--ink-secondary);margin-top:2px">${esc(m.description)}</div>
        </div>
      </label>
    `).join('');

    root.innerHTML = `
      <div class="panel-section">
        <label class="section-label" for="bw-anchor">1. Start &amp; Pre-Fill From Person</label>
        <select id="bw-anchor" class="studio-input">
          <option value="${esc(anchorId)}" selected>${esc(pName)}</option>
        </select>
      </div>

      <div class="panel-section">
        <div class="section-label">2. Choose Which Family Data to Pre-Fill</div>
        <div class="audit-list" style="gap:6px">${modeOptions}</div>
        <div class="rel-chips" style="margin-top:8px">
          <label class="rel-chip" style="cursor:pointer">
            <input id="bw-anc-sibs" type="checkbox" ${includeAncestorSiblings ? 'checked' : ''} />
            <span>Include aunts, uncles &amp; cousins on ${esc(p?.given || 'their')} side</span>
          </label>
          <label class="rel-chip" style="cursor:pointer">
            <input id="bw-coparents" type="checkbox" ${includeCoParentsAsStubs ? 'checked' : ''} />
            <span>Keep co-parents as leaf names only (excludes their extended tree)</span>
          </label>
        </div>
      </div>

      <div class="util-card" style="background:var(--accent-soft);border-color:var(--glass-border-strong)">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <strong>📊 Live Pre-Fill Preview (${esc(modeInfo.shortLabel)})</strong>
          <span class="sev-pill sev-info">${stats.people} people · ${stats.families} families</span>
        </div>
        <div style="font-size:12px;color:var(--ink-secondary);margin-top:4px">
          Pre-fills <strong>${stats.people}</strong> people (${stats.portraits} portraits, ${stats.stories} stories, ${stats.pets} pets, ${stats.works} works)${stats.stubs > 0 ? `, including ${stats.stubs} leaf co-parent link(s)` : ''}.
          Cleanly excludes <strong>${stats.excludedPeople.toLocaleString()}</strong> people from unrelated branches.
        </div>
      </div>

      <div class="kinship-grid">
        <div class="panel-section" style="margin:0">
          <label class="section-label" for="bw-title">3. New Tree Title</label>
          <input id="bw-title" class="studio-input" type="text" value="${esc(customTitle)}" />
        </div>
        <div class="panel-section" style="margin:0">
          <label class="section-label" for="bw-repo">Private Repo / Vault Slug</label>
          <input id="bw-repo" class="studio-input" type="text" value="${esc(customRepo)}" />
        </div>
      </div>

      <div class="kinship-grid">
        <div class="panel-section" style="margin:0">
          <label class="section-label" for="bw-admins">Vault Admins (comma-separated emails)</label>
          <input id="bw-admins" class="studio-input" type="text" value="${esc(customAdmins)}" placeholder="mom@example.com, you@example.com" />
        </div>
        <div class="panel-section" style="margin:0">
          <label class="section-label" for="bw-invites">Initial Invites (Contributors, optional)</label>
          <input id="bw-invites" class="studio-input" type="text" value="${esc(customInvites)}" placeholder="sister@example.com, cousin@example.com" />
        </div>
      </div>

      <label class="rel-chip" style="cursor:pointer;margin-top:6px">
        <input id="bw-autobridge" type="checkbox" ${autoBridge ? 'checked' : ''} />
        <span><strong>🔗 Auto-Link to “${esc(active?.label || 'Current Tree')}” in My Workspace</strong> — keeps repos 100% separate while letting you view both joined!</span>
      </label>

      ${canTryCloud ? `
        <details style="margin-top:6px">
          <summary style="font-size:12px;color:var(--ink-secondary);cursor:pointer">⚙️ Optional GitHub Repo Settings (existing empty repo or custom GitHub token)</summary>
          <div class="kinship-grid" style="margin-top:6px">
            <input id="bw-existing-repo" class="studio-input" type="text" value="${esc(existingRepo)}" placeholder="Optional existing empty repo (owner/repo)" />
            <input id="bw-gh-token" class="studio-input" type="password" value="${esc(userGhToken)}" placeholder="Optional 1-time GitHub PAT (never stored)" />
          </div>
        </details>
      ` : ''}

      ${statusBanner ? `<div class="ws-alert" role="alert" style="margin-top:8px">${statusBanner}</div>` : ''}

      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
        ${canTryCloud ? `<button id="bw-create-cloud" class="btn-pill btn-pill-primary" type="button">🚀 Create Private Repo &amp; Link</button>` : ''}
        <button id="bw-create-local" class="btn-pill ${canTryCloud ? 'btn-pill-secondary' : 'btn-pill-primary'}" type="button">⚡ Open Branched Tree Locally &amp; Link Now</button>
        <button id="bw-download-ged" class="btn-pill btn-pill-secondary" type="button">📦 Download Branched .GED</button>
      </div>
    `;

    const anchorSel = root.querySelector('#bw-anchor');
    if (anchorSel) {
      enhancePersonSelect(anchorSel, tree.list, {
        placeholder: 'Type any person’s full name to start from…',
        allowClear: false,
        onSelect: (pid) => {
          if (!pid || !tree.individuals.has(pid)) return;
          anchorId = pid;
          customTitle = defaultTitleFor(tree.individuals.get(pid));
          customRepo = slugifyVaultId(customTitle, 'family-archive');
          statusBanner = '';
          draw();
        },
      });
    }

    root.querySelectorAll('input[name="bw-mode"]').forEach(r => {
      r.addEventListener('change', () => { branchMode = r.value; draw(); });
    });
    root.querySelector('#bw-anc-sibs')?.addEventListener('change', e => { includeAncestorSiblings = e.target.checked; draw(); });
    root.querySelector('#bw-coparents')?.addEventListener('change', e => { includeCoParentsAsStubs = e.target.checked; draw(); });
    root.querySelector('#bw-autobridge')?.addEventListener('change', e => { autoBridge = e.target.checked; });
    root.querySelector('#bw-title')?.addEventListener('input', e => {
      customTitle = e.target.value;
      const slugEl = root.querySelector('#bw-repo');
      if (slugEl) {
        customRepo = slugifyVaultId(customTitle, 'family-archive');
        slugEl.value = customRepo;
      }
    });
    root.querySelector('#bw-repo')?.addEventListener('input', e => { customRepo = e.target.value; });
    root.querySelector('#bw-admins')?.addEventListener('input', e => { customAdmins = e.target.value; });
    root.querySelector('#bw-invites')?.addEventListener('input', e => { customInvites = e.target.value; });
    root.querySelector('#bw-existing-repo')?.addEventListener('input', e => { existingRepo = e.target.value; });
    root.querySelector('#bw-gh-token')?.addEventListener('input', e => { userGhToken = e.target.value; });

    const buildCurrentBundle = () => {
      const admins = customAdmins.split(',').map(s => s.trim().toLowerCase()).filter(s => s.includes('@'));
      const invites = customInvites.split(',').map(s => s.trim().toLowerCase()).filter(s => s.includes('@')).map(email => ({ email, role: 'contributor' }));
      return extractSubtreeVaultBundle(tree, anchorId, {
        mode: branchMode,
        includeAncestorSiblings,
        includeCoParentsAsStubs,
        title: customTitle.trim() || defaultTitleFor(anchorPerson()),
        vaultId: slugifyVaultId(customRepo || customTitle, 'family-archive'),
        sourceVaultId: active?.id || tree.meta?.vaultId || 'local',
        admins,
        invites,
      });
    };

    root.querySelector('#bw-create-local')?.addEventListener('click', () => {
      const bundle = buildCurrentBundle();
      const entry = registry.addBranchedVault(bundle, { activate: false, autoBridge });
      if (autoBridge) onBridgesChanged?.();
      createdResult = {
        title: bundle.title,
        summary: `Pre-filled ${bundle.stats.people} people & ${bundle.stats.families} families from ${pName} inside your browser workspace.`,
        bridged: autoBridge,
        bridge: bundle.suggestedBridge,
        canFederate: registry.listVaults().length >= 2,
        entry,
      };
      draw();
      showToast(`Created branched tree "${bundle.title}"!`);
    });

    root.querySelector('#bw-create-cloud')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const bundle = buildCurrentBundle();
      btn.disabled = true;
      btn.textContent = 'Creating private repo & seeding…';
      statusBanner = '';
      try {
        const admins = bundle.manifest.access.admins || [];
        const invites = (bundle.manifest.access.invitedContributors || []).map(email => ({ email, role: 'contributor' }));
        const res = await bridgeClient.createPrivateVault({
          vaultId: bundle.vaultId,
          title: bundle.title,
          repoName: bundle.vaultId,
          existingRepo: existingRepo.trim(),
          admins,
          invites,
          repoFiles: bundle.repoFiles,
        }, userGhToken.trim());

        // Refresh user's cloud profile so the brand-new private vault appears immediately!
        try { await bridgeClient.getMe(); } catch {}
        const entry = registry.addBranchedVault(bundle, { activate: false, autoBridge });
        if (entry) {
          entry.kind = 'private';
          entry.sourceUrl = bridgeClient.vaultFileBaseUrl(res.vaultId);
        }
        if (autoBridge) onBridgesChanged?.();

        createdResult = {
          title: res.title || bundle.title,
          repo: res.repo,
          repoUrl: res.repoUrl,
          summary: `Created private GitHub repo ${res.repo}, seeded ${res.committedFiles} files (${bundle.stats.people} people, ${bundle.stats.portraits} portraits), and registered ${res.members?.length || 1} allowlisted family member(s)!`,
          bridged: autoBridge,
          bridge: bundle.suggestedBridge,
          canFederate: registry.listVaults().length >= 2,
          entry,
        };
        draw();
        showToast(`Created private vault "${res.title}" & linked it to your workspace!`);
      } catch (err) {
        statusBanner = `<strong>Private repo step could not complete:</strong> ${esc(err.message)}<br><span style="font-size:11.5px">Tip: Click <strong>⚡ Open Branched Tree Locally &amp; Link Now</strong> to start using &amp; joining both trees immediately, or supply an empty GitHub repo / repo-creation token under ⚙️ Optional GitHub Repo Settings above.</span>`;
        draw();
      }
    });

    root.querySelector('#bw-download-ged')?.addEventListener('click', () => {
      const bundle = buildCurrentBundle();
      downloadText(bundle.gedcom, `${bundle.vaultId}.ged`, 'text/plain;charset=utf-8');
      downloadText(JSON.stringify(bundle.manifest, null, 2) + '\n', `${bundle.vaultId}.manifest.json`, 'application/json');
      showToast(`Downloaded ${bundle.vaultId}.ged (${bundle.stats.people} people) + manifest!`);
    });
  }

  draw();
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
  selfPersonId = null,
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
  const vaultRole = resolveVaultRole(vault, bridgeClient);
  const portraitPerm = resolvePortraitPermission(vault?.tree, person.id, {
    role: vaultRole,
    selfPersonId,
  });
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
  let pickedPetPhotoDataUrl = '';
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
          <textarea id="cf-body" class="studio-input" rows="4" placeholder="Write a memory, favorite story, family legend, or fun fact (or record voice below for live captions)…"></textarea>
          <div class="util-card" style="padding:10px 12px">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <span style="font-size:12px;font-weight:600">🎙️ Optional 60s Voice Oral History + Live Transcript</span>
              <button id="cf-rec-btn" class="btn-pill btn-pill-secondary" type="button" style="height:28px;font-size:11.5px">Record Voice</button>
            </div>
            <div id="cf-rec-status" style="font-size:11px;color:var(--ink-muted);margin-top:4px"></div>
            <div id="cf-audio-preview" style="margin-top:4px">${recordedAudioUrl ? `<audio controls src="${recordedAudioUrl}" style="width:100%;height:32px"></audio>` : ''}</div>
            <div id="cf-transcript-hints" style="margin-top:6px"></div>
          </div>
          <button id="cf-save" class="btn-pill btn-pill-primary" type="button">${primaryLabel}</button>
          ${batchLinkHtml()}
        </div>`;

      let liveRecognition = null;
      let capturedTranscript = '';
      const stopRecognition = () => {
        if (liveRecognition) {
          try { liveRecognition.stop(); } catch {}
          liveRecognition = null;
        }
      };

      const renderTranscriptHints = () => {
        const hintEl = pane.querySelector('#cf-transcript-hints');
        const bodyVal = pane.querySelector('#cf-body')?.value || '';
        if (!hintEl || !bodyVal.trim()) return;
        const parsed = extractVoiceTranscriptFacts(bodyVal, { personName: name });
        const pills = [];
        if (parsed.suggestedDate && !pane.querySelector('#cf-date')?.value.trim()) {
          pills.push(`<button type="button" class="rel-chip" data-fill-date="${esc(parsed.suggestedDate)}">📅 Use Date: ${esc(parsed.suggestedDate)}</button>`);
        }
        if (parsed.suggestedPlace && !pane.querySelector('#cf-place')?.value.trim()) {
          pills.push(`<button type="button" class="rel-chip" data-fill-place="${esc(parsed.suggestedPlace)}">📍 Use Place: ${esc(parsed.suggestedPlace)}</button>`);
        }
        if (parsed.facts.length > 0) {
          pills.push(`<span class="sev-pill sev-info">✨ ${parsed.facts.length} timeline fact(s) detected</span>`);
        }
        hintEl.innerHTML = pills.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">${pills.join('')}</div>` : '';
        hintEl.querySelector('[data-fill-date]')?.addEventListener('click', (ev) => {
          const dEl = pane.querySelector('#cf-date');
          if (dEl) dEl.value = ev.currentTarget.dataset.fillDate || '';
          renderTranscriptHints();
        });
        hintEl.querySelector('[data-fill-place]')?.addEventListener('click', (ev) => {
          const pEl = pane.querySelector('#cf-place');
          if (pEl) pEl.value = ev.currentTarget.dataset.fillPlace || '';
          renderTranscriptHints();
        });
      };

      pane.querySelector('#cf-rec-btn')?.addEventListener('click', async () => {
        const btn = pane.querySelector('#cf-rec-btn');
        const statusEl = pane.querySelector('#cf-rec-status');
        if (mediaRecorder && mediaRecorder.state === 'recording') {
          stopRecognition();
          mediaRecorder.stop();
          btn.textContent = 'Record Voice';
          if (statusEl) statusEl.textContent = '';
          return;
        }
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
          showToast('Voice recording requires microphone access in a secure browser tab.');
          return;
        }
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          audioChunks = [];
          capturedTranscript = '';
          const bodyEl = pane.querySelector('#cf-body');
          const prefixText = bodyEl?.value?.trim() ? `${bodyEl.value.trim()} ` : '';
          mediaRecorder = new MediaRecorder(stream);
          mediaRecorder.ondataavailable = e => { if (e.data.size > 0) audioChunks.push(e.data); };
          mediaRecorder.onstop = () => {
            stopRecognition();
            stream.getTracks().forEach(t => t.stop());
            const blob = new Blob(audioChunks, { type: 'audio/webm' });
            const fr = new FileReader();
            fr.onload = () => {
              recordedAudioUrl = String(fr.result || '');
              const audioPrev = pane.querySelector('#cf-audio-preview');
              if (audioPrev) audioPrev.innerHTML = `<audio controls src="${recordedAudioUrl}" style="width:100%;height:32px"></audio>`;
              if (statusEl) statusEl.textContent = capturedTranscript ? '✅ Voice clip & live transcript captured (editable above).' : '✅ Voice clip attached!';
              renderTranscriptHints();
              showToast(capturedTranscript ? 'Voice memory & live transcript captured!' : 'Voice memory attached!');
            };
            fr.readAsDataURL(blob);
          };

          // Start optional live browser speech-to-text captions in parallel
          const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
          if (SpeechRec) {
            try {
              liveRecognition = new SpeechRec();
              liveRecognition.continuous = true;
              liveRecognition.interimResults = true;
              liveRecognition.lang = 'en-US';
              liveRecognition.onresult = (ev) => {
                let finalStr = '';
                let interimStr = '';
                for (let i = 0; i < ev.results.length; i++) {
                  const seg = ev.results[i][0]?.transcript || '';
                  if (ev.results[i].isFinal) finalStr += `${seg} `;
                  else interimStr += seg;
                }
                capturedTranscript = `${finalStr}${interimStr}`.trim();
                if (bodyEl && capturedTranscript) bodyEl.value = `${prefixText}${capturedTranscript}`.trim();
              };
              liveRecognition.onerror = () => {};
              liveRecognition.start();
              if (statusEl) statusEl.textContent = '🗣️ Listening & transcribing live in your browser…';
            } catch {}
          } else if (statusEl) {
            statusEl.textContent = '🎙️ Recording audio… (live captions available in Chrome/Edge/Safari)';
          }

          mediaRecorder.start();
          btn.textContent = '⏹ Stop Recording';
          setTimeout(() => { if (mediaRecorder?.state === 'recording') { stopRecognition(); mediaRecorder.stop(); } }, 60000);
        } catch {
          showToast('Microphone permission declined.');
        }
      });

      const handleStorySave = async (forceLocalBatch = false, btnEl = null) => {
        stopRecognition();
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
          ...(capturedTranscript ? { transcript: capturedTranscript } : {}),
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
      const canModifyPortrait = portraitPerm.mode === 'direct' || portraitPerm.mode === 'suggest';
      const isPrivateAdmin = canShareLive && portraitPerm.mode === 'direct' && vaultRole === 'admin';
      const submitBtnText = portraitPerm.mode === 'suggest'
        ? (canShareLive ? '💌 Suggest Portrait for Admin Review' : 'Stage Portrait Suggestion')
        : primaryLabel;

      if (!canModifyPortrait) {
        pane.innerHTML = `
          <div class="panel-section">
            <div class="util-card" style="padding:16px 14px">
              <div style="font-size:26px;margin-bottom:6px">🔒</div>
              <strong style="font-size:13.5px;display:block;margin-bottom:4px">Portrait Changes Protected</strong>
              <p style="margin:0;font-size:12.5px;color:var(--ink-secondary);line-height:1.5">${esc(portraitPerm.reason)}</p>
            </div>
          </div>`;
      } else {
        pane.innerHTML = `
          <div class="panel-section">
            <div class="util-card" style="text-align:center;padding:18px 14px">
              <input id="cf-photo-file" type="file" accept="image/*" class="sr-only" />
              ${pickedPhotoDataUrl
                ? `<img src="${pickedPhotoDataUrl}" alt="Selected portrait preview" style="width:112px;height:112px;border-radius:999px;object-fit:cover;border:3px solid var(--accent);margin:0 auto 10px;display:block" />`
                : `<div style="font-size:34px;margin-bottom:6px">📷</div>`}
              <p style="margin:0 0 6px;font-size:13px;color:var(--ink-secondary)">Pick a smiling portrait from your phone or computer for <strong>${esc(name)}</strong>.</p>
              <p style="margin:0 0 10px;font-size:11.5px;color:var(--ink-muted)">${esc(portraitPerm.reason)}</p>
              <button id="cf-pick-photo-btn" class="btn-pill btn-pill-secondary" type="button">${pickedPhotoDataUrl ? 'Choose a Different Photo' : 'Choose Photo from Device'}</button>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              ${isPrivateAdmin ? `<button id="cf-publish-direct" class="btn-pill btn-pill-primary" type="button" ${pickedPhotoDataUrl ? '' : 'disabled'}>⚡ Publish Portrait Directly</button>` : ''}
              <button id="cf-save" class="btn-pill ${isPrivateAdmin ? 'btn-pill-secondary' : 'btn-pill-primary'}" type="button" ${pickedPhotoDataUrl ? '' : 'disabled'}>${submitBtnText}</button>
            </div>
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

        pane.querySelector('#cf-publish-direct')?.addEventListener('click', async (e) => {
          if (!pickedPhotoDataUrl) { showToast('Choose a photo first.'); return; }
          const btn = e.currentTarget;
          btn.disabled = true;
          btn.textContent = 'Publishing portrait…';
          try {
            await bridgeClient.publishDirectPortrait(vault.id, person.id, pickedPhotoDataUrl);
            registry.setDraftPortrait(person.id, pickedPhotoDataUrl, { stageInDraft: false });
            closeModal();
            onSaved();
            showToast(`✓ Published new portrait for ${name} directly to ${vault.label}!`);
          } catch (err) {
            btn.disabled = false;
            btn.textContent = '⚡ Publish Portrait Directly';
            showToast(`Direct publish failed: ${err.message}`);
          }
        });

        const handlePhotoSave = async (forceLocalBatch = false, btnEl = null) => {
          if (!pickedPhotoDataUrl) { showToast('Choose a photo first.'); return; }
          await finalizeContribution({
            applyLocal: (stageInDraft) => registry.setDraftPortrait(person.id, pickedPhotoDataUrl, { stageInDraft }),
            singleDraft: { portraits: { [person.id]: pickedPhotoDataUrl } },
            itemLabel: portraitPerm.mode === 'suggest' ? 'portrait suggestion' : 'portrait photo',
            forceLocalBatch,
            btnEl,
          });
        };

        pane.querySelector('#cf-save').addEventListener('click', (e) => handlePhotoSave(false, e.currentTarget));
        pane.querySelector('#cf-save-batch')?.addEventListener('click', () => handlePhotoSave(true));
      }
    } else if (tab === 'fact') {
      let curTag = initialFactTag || 'NAME|Preferred Name / Nickname';
      const drawFactForm = () => {
        const isNameMode = curTag.startsWith('NAME|');
        const curPref = person.preferredName || '';
        const curNicks = (person.nicknames || []).join(', ');
        const activeNameMode = (typeof document !== 'undefined' ? document.documentElement?.dataset?.nameLabelMode : '')
          || activeVault?.manifest?.defaultNameLabelMode
          || 'birth';
        const baseNameLbl = getNameRecordLabel(activeNameMode).short;
        pane.innerHTML = `
          <div class="panel-section">
            <div class="kinship-grid">
              <select id="cf-tag" class="studio-input">
                <option value="NAME|Preferred Name / Nickname" ${curTag === 'NAME|Preferred Name / Nickname' ? 'selected' : ''}>🏷️ Preferred / Current Name &amp; Nickname</option>
                <option value="RESI|Residence" ${curTag === 'RESI|Residence' ? 'selected' : ''}>🏡 Residence / Address</option>
                <option value="OCCU|Occupation" ${curTag === 'OCCU|Occupation' ? 'selected' : ''}>💼 Occupation / Career</option>
                <option value="_MILT|Military Service" ${curTag === '_MILT|Military Service' ? 'selected' : ''}>🎖️ Military Service</option>
                <option value="GRAD|Graduation" ${curTag === 'GRAD|Graduation' ? 'selected' : ''}>🎓 Graduation / Education</option>
                <option value="CAUS|Cause of Death" ${curTag === 'CAUS|Cause of Death' ? 'selected' : ''}>❤️ Cause of Death</option>
                <option value="HEAL|Medical / Health Note" ${curTag === 'HEAL|Medical / Health Note' ? 'selected' : ''}>🩺 Medical / Health Note</option>
                <option value="EVEN|Milestone" ${curTag === 'EVEN|Milestone' ? 'selected' : ''}>✨ Custom Milestone</option>
              </select>
              ${isNameMode
                ? `<div style="display:flex;align-items:center;font-size:12px;color:var(--ink-muted);padding:0 4px">${esc(baseNameLbl)}: <strong style="margin-left:4px;color:var(--ink-secondary)">${esc(person.name)}</strong></div>`
                : `<input id="cf-date" class="studio-input" type="text" placeholder="Year / Date (optional)" />`}
            </div>
            ${isNameMode ? `
              <input id="cf-pref-name" class="studio-input" type="text" value="${esc(curPref)}" placeholder="Preferred / Current Name (e.g. Pippin, married name, or chosen name)" />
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
      const imdbLookup = buildImdbSearchUrl(person.name || '');
      pane.innerHTML = `
        <div class="panel-section">
          <div class="kinship-grid">
            <select id="cf-work-kind" class="studio-input">
              <option value="Film / TV Credit">🎬 Film / TV Credit (IMDb)</option>
              <option value="Documentary / Broadcast">🎥 Documentary / Broadcast</option>
              <option value="Stage / Music / Comedy">🎭 Stage / Music / Comedy</option>
              <option value="Media / Press">📰 Media / Press Feature</option>
              <option value="Defensive Publication">📄 Defensive Publication</option>
              <option value="Journal Citation">🩺 Medical / Academic Citation</option>
              <option value="Award">🏆 Award / Honor</option>
              <option value="Patent">📜 Patent</option>
              <option value="Publication">📖 Book / Article</option>
            </select>
            <input id="cf-work-year" class="studio-input" type="text" placeholder="Date / Year (e.g. 2013 or Oct 2026)" />
          </div>
          <input id="cf-work-title" class="studio-input" type="text" placeholder="Title of film, show, publication, citation, or award" />
          <div class="kinship-grid">
            <input id="cf-work-venue" class="studio-input" type="text" placeholder="Network / Studio / Journal / Publisher" />
            <input id="cf-work-role" class="studio-input" type="text" placeholder="Role (e.g. Producer, Director, Writer, Author)" />
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <label for="cf-work-url" style="font-size:11.5px;font-weight:600;color:var(--ink-secondary)">IMDb, Streaming, Trailer, or Paper Link</label>
            <a class="map-pin-link" href="${esc(imdbLookup)}" target="_blank" rel="noopener noreferrer" style="font-size:11.5px">🎬 Look up ${esc(person.given || person.name || 'person')} on IMDb ↗</a>
          </div>
          <input id="cf-work-url" class="studio-input" type="url" placeholder="https://www.imdb.com/name/… or Rotten Tomatoes / YouTube / DOI link" />
          <textarea id="cf-work-detail" class="studio-input" rows="3" placeholder="Credits, co-stars/collaborators, awards, or short summary (optional)…"></textarea>
          <div class="util-card" style="padding:10px 12px">
            <input id="cf-work-file" type="file" accept=".pdf,image/*" class="sr-only" />
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <span style="font-size:12px;font-weight:600">📎 ${pickedDocName ? `Attached copy: ${esc(pickedDocName)}` : 'Optional PDF / Playbill / Poster Scan (stored in private archive)'}</span>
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
          <p style="margin:0;font-size:12.5px;color:var(--ink-secondary)">Upload a <strong>newspaper obituary, marriage clipping, or census scan</strong> (OCR runs 100% locally in your browser!) OR paste text below to extract dates, cemeteries, military service, careers &amp; surviving relatives.</p>
          <div class="util-card" style="padding:10px 12px">
            <input id="cf-ocr-file" type="file" accept="image/*" class="sr-only" />
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <span id="cf-ocr-status" style="font-size:12px;font-weight:600">📰 Scan Newspaper / Obituary Image (100% Browser-Local OCR)</span>
              <button id="cf-ocr-btn" class="btn-pill btn-pill-secondary" type="button" style="height:28px;font-size:11.5px">🔍 Read Text from Scan</button>
            </div>
          </div>
          <textarea id="cf-bio-txt" class="studio-input" rows="5" placeholder="Paste an obituary, marriage notice, or short biography — or click 'Read Text from Scan' above…"></textarea>
          <div id="cf-bio-preview" style="font-size:12px;color:var(--ink-secondary)"></div>
          <label style="display:flex;align-items:center;gap:8px;font-size:12px;font-weight:600;cursor:pointer">
            <input id="cf-bio-also-story" type="checkbox" checked />
            <span>Also archive the cleaned text as a Life Story / Obituary note</span>
          </label>
          <button id="cf-bio-parse" class="btn-pill btn-pill-primary" type="button">${canShareLive ? '💌 Extract & Share with Family' : 'Extract & Add Facts'}</button>
          ${batchLinkHtml()}
        </div>`;

      const txtEl = pane.querySelector('#cf-bio-txt');
      const prevEl = pane.querySelector('#cf-bio-preview');
      const ocrFileEl = pane.querySelector('#cf-ocr-file');
      const ocrStatusEl = pane.querySelector('#cf-ocr-status');
      let lastScanName = '';

      const updateBioPreview = () => {
        const raw = txtEl.value.trim();
        if (!raw) { prevEl.innerHTML = ''; return; }
        const parsed = parseHistoricalDocumentText(raw, { personName: name, sourceTitle: lastScanName });
        const bits = [];
        if (parsed.events.length > 0) {
          bits.push(`<strong>✅ ${parsed.events.length} timeline milestone(s):</strong> ${parsed.events.map(e => `${esc(e.label || e.tag)}${e.date ? ` (${esc(e.date)})` : ''}${e.place ? ` · ${esc(e.place)}` : ''}`).join('; ')}`);
        }
        if (parsed.mentionedRelatives.length > 0) {
          bits.push(`<strong>👥 Relatives mentioned:</strong> ${parsed.mentionedRelatives.slice(0, 8).map(r => esc(r)).join(', ')}`);
        }
        prevEl.innerHTML = bits.length
          ? `<div class="util-card" style="padding:8px 10px;line-height:1.45">${bits.join('<br/>')}</div>`
          : `<span style="color:var(--ink-muted)">Ready to save as an archived note (add dates/cities to also extract timeline milestones).</span>`;
      };

      txtEl.addEventListener('input', updateBioPreview);
      pane.querySelector('#cf-ocr-btn')?.addEventListener('click', () => ocrFileEl?.click());
      ocrFileEl?.addEventListener('change', async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        lastScanName = f.name.replace(/\.[^.]+$/, '');
        if (ocrStatusEl) ocrStatusEl.textContent = `🔍 Reading "${f.name}" locally…`;
        try {
          const { text, engine } = await runBrowserImageOcr(f, {
            onProgress: (msg) => { if (ocrStatusEl) ocrStatusEl.textContent = `🔍 ${msg}`; },
          });
          txtEl.value = text;
          updateBioPreview();
          if (ocrStatusEl) ocrStatusEl.textContent = `✅ Extracted ${text.length} chars locally (${engine})`;
          showToast(text ? 'Scan text extracted locally — review & click Extract!' : 'No readable text found in that scan.');
        } catch (err) {
          if (ocrStatusEl) ocrStatusEl.textContent = `⚠️ ${err.message}`;
          showToast(err.message || 'Local OCR failed.');
        }
      });

      const handleBioSave = async (forceLocalBatch = false, btnEl = null) => {
        const raw = txtEl.value.trim();
        if (!raw) { showToast('Paste text or scan a newspaper/document image first.'); return; }
        const parsed = parseHistoricalDocumentText(raw, { personName: name, sourceTitle: lastScanName });
        const alsoStory = Boolean(pane.querySelector('#cf-bio-also-story')?.checked);
        const extracted = parsed.events;
        if (extracted.length === 0 && !alsoStory) {
          showToast('No dated milestones found — check "Also archive as a Life Story" to save the transcript.');
          return;
        }
        const storyPayload = alsoStory ? {
          id: `ocr_${Date.now()}`,
          title: parsed.headline,
          author: signedInName || 'Document OCR Import',
          date: parsed.suggestedDate || new Date().toISOString().slice(0, 10),
          place: parsed.suggestedPlace || '',
          category: 'life_story',
          body: parsed.cleanedSummary,
        } : null;

        const singleDraft = {};
        if (extracted.length > 0) singleDraft.patches = { [person.id]: { events: extracted } };
        if (storyPayload) singleDraft.stories = { [person.id]: [storyPayload] };

        await finalizeContribution({
          applyLocal: (stageInDraft) => {
            for (const f of extracted) registry.addDraftFact(person.id, f, { stageInDraft });
            if (storyPayload) registry.addDraftStory(person.id, storyPayload, { stageInDraft });
          },
          singleDraft,
          itemLabel: `${extracted.length} extracted fact(s)${storyPayload ? ' + archived story' : ''}`,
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
          <div class="util-card" style="padding:10px 12px">
            <input id="cf-pet-photo-file" type="file" accept="image/*" class="sr-only" />
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
              <div style="display:flex;align-items:center;gap:10px">
                ${pickedPetPhotoDataUrl
                  ? `<img src="${pickedPetPhotoDataUrl}" alt="Pet photo preview" style="width:44px;height:44px;border-radius:999px;object-fit:cover;border:2px solid var(--accent)" />`
                  : `<span style="font-size:22px">🐾</span>`}
                <div>
                  <strong style="font-size:12.5px;display:block">Optional Pet Photo</strong>
                  <span style="font-size:11px;color:var(--ink-muted)">Shows right on the family tree badge &amp; profile card!</span>
                </div>
              </div>
              <button id="cf-pick-pet-photo" class="btn-pill btn-pill-secondary" type="button" style="height:28px;font-size:11.5px">${pickedPetPhotoDataUrl ? 'Change Photo' : '📷 Add Pet Photo'}</button>
            </div>
          </div>
          <textarea id="cf-story" class="studio-input" rows="3" placeholder="Fun story or favorite habit…"></textarea>
          <button id="cf-save" class="btn-pill btn-pill-primary" type="button">${primaryLabel}</button>
          ${batchLinkHtml()}
        </div>`;

      const petFileInput = pane.querySelector('#cf-pet-photo-file');
      pane.querySelector('#cf-pick-pet-photo')?.addEventListener('click', () => petFileInput?.click());
      petFileInput?.addEventListener('change', async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        const curName = pane.querySelector('#cf-pname')?.value || '';
        const curSpecies = pane.querySelector('#cf-species')?.value || '';
        const curDates = pane.querySelector('#cf-dates')?.value || '';
        const curStory = pane.querySelector('#cf-story')?.value || '';
        pickedPetPhotoDataUrl = await resizeImageFileToDataUrl(f, 360);
        draw();
        if (pane.querySelector('#cf-pname')) pane.querySelector('#cf-pname').value = curName;
        if (pane.querySelector('#cf-species')) pane.querySelector('#cf-species').value = curSpecies;
        if (pane.querySelector('#cf-dates')) pane.querySelector('#cf-dates').value = curDates;
        if (pane.querySelector('#cf-story')) pane.querySelector('#cf-story').value = curStory;
      });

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
          photoDataUrl: pickedPetPhotoDataUrl || '',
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
