/**
 * app.js — Interactive controller for Family Tree Studio.
 * 100% client-side, zero cloud upload, instant search, smooth pan/zoom,
 * dynamic node re-centering, Life Story drawer, Tree Health, Kinship & Origins tools.
 */

import { parseGedcom, getParentPair, getSpousesAndChildren, displayName, formatLifespan } from './gedcom.js';
import { SHIRE_DEMO_GEDCOM } from './demo-shire.js';
import { renderChart } from './renderer.js';
import { generateLifeStory, auditTreeHealth, findKinship, computeAncestralOrigins } from './analytics.js';
import { renderInlineFlagHtml } from './places.js';
import { exportSvg, exportPng, exportPrintPdf } from './exporter.js';

const state = {
  tree: null,
  rootId: null,
  selectedId: null,
  view: 'pedigree', // pedigree | fan | hourglass | descendants
  generations: 4,
  fanAngle: 240,
  theme: 'parchment',
  showFlags: true,
  showDates: true,
  showPlaces: true,
  showHeaders: true,
  showSources: false,
  maskLiving: false,
  customTitle: '',
  lastRender: { svg: '', width: 1200, height: 800 },
  healthCache: null,
  // Pan & Zoom state
  tx: 40,
  ty: 40,
  scale: 1,
};

const els = {
  toggleSidebarBtn: document.getElementById('toggle-sidebar-btn'),
  sidebar: document.getElementById('style-sidebar'),
  privacyBadgeBtn: document.getElementById('privacy-badge-btn'),
  searchInput: document.getElementById('person-search'),
  searchResults: document.getElementById('search-results'),
  gedFileInput: document.getElementById('ged-file-input'),
  openGedBtn: document.getElementById('open-ged-btn'),
  bannerUploadBtn: document.getElementById('banner-upload-btn'),
  dismissBannerBtn: document.getElementById('dismiss-banner-btn'),
  demoBanner: document.getElementById('demo-banner'),
  loadDemoBtn: document.getElementById('load-demo-btn'),

  exportBtn: document.getElementById('export-btn'),
  exportDropdown: document.getElementById('export-dropdown'),
  exportSvgBtn: document.getElementById('export-svg-btn'),
  exportPngBtn: document.getElementById('export-png-btn'),
  exportPdfBtn: document.getElementById('export-pdf-btn'),

  viewTabs: document.querySelectorAll('.view-tab'),
  treeNameLabel: document.getElementById('tree-name-label'),
  treeCountsLabel: document.getElementById('tree-counts-label'),
  healthScoreChip: document.getElementById('health-score-chip'),
  openHealthBtn: document.getElementById('open-health-btn'),
  openKinshipBtn: document.getElementById('open-kinship-btn'),
  openOriginsBtn: document.getElementById('open-origins-btn'),

  focusPersonName: document.getElementById('focus-person-name'),
  focusPersonMeta: document.getElementById('focus-person-meta'),
  genSlider: document.getElementById('gen-slider'),
  genValueLabel: document.getElementById('gen-value-label'),
  genMinTick: document.getElementById('gen-min-tick'),
  genMaxTick: document.getElementById('gen-max-tick'),
  fanAngleGroup: document.getElementById('fan-angle-group'),
  fanAngleBtns: document.querySelectorAll('#fan-angle-group .seg-btn'),
  themeBtns: document.querySelectorAll('#theme-picker .theme-swatch'),

  optFlags: document.getElementById('opt-flags'),
  optDates: document.getElementById('opt-dates'),
  optPlaces: document.getElementById('opt-places'),
  optHeaders: document.getElementById('opt-headers'),
  optHeadersRow: document.getElementById('opt-headers-row'),
  optSources: document.getElementById('opt-sources'),
  optMaskLiving: document.getElementById('opt-mask-living'),
  optCustomTitle: document.getElementById('opt-custom-title'),

  stage: document.getElementById('canvas-stage'),
  viewport: document.getElementById('svg-viewport'),
  transformLayer: document.getElementById('svg-transform-layer'),
  zoomInBtn: document.getElementById('zoom-in-btn'),
  zoomOutBtn: document.getElementById('zoom-out-btn'),
  zoomFitBtn: document.getElementById('zoom-fit-btn'),
  zoomPctLabel: document.getElementById('zoom-pct-label'),

  inspector: document.getElementById('inspector-drawer'),
  closeInspectorBtn: document.getElementById('close-inspector-btn'),
  inspFlagWrap: document.getElementById('insp-flag-wrap'),
  inspName: document.getElementById('insp-name'),
  inspLifespan: document.getElementById('insp-lifespan'),
  inspMakeRootBtn: document.getElementById('insp-make-root-btn'),
  inspCopyStoryBtn: document.getElementById('insp-copy-story-btn'),
  inspectorBody: document.getElementById('inspector-body'),

  dropOverlay: document.getElementById('drop-overlay'),
  modalBackdrop: document.getElementById('modal-backdrop'),
  modalTitle: document.getElementById('modal-title'),
  modalSubtitle: document.getElementById('modal-subtitle'),
  modalBody: document.getElementById('modal-body'),
  closeModalBtn: document.getElementById('close-modal-btn'),
  toast: document.getElementById('toast'),
};

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 3000);
}

/* ---------- Tree Loading ---------- */
function loadGedcomText(text, fileName, isDemo = false) {
  const tree = parseGedcom(text, fileName);
  if (tree.individuals.size === 0) {
    showToast('No individuals found in that .ged file — please verify it is a valid GEDCOM export.');
    return;
  }
  tree.meta.isDemo = isDemo;
  state.tree = tree;
  state.rootId = tree.defaultRootId;
  state.selectedId = null;
  state.customTitle = '';
  els.optCustomTitle.value = '';
  state.healthCache = null;

  els.treeNameLabel.textContent = tree.meta.treeName;
  els.treeCountsLabel.textContent = `${tree.stats.people.toLocaleString()} people · ${tree.stats.families.toLocaleString()} families`;
  els.demoBanner.classList.toggle('hidden', !isDemo);
  els.inspector.classList.add('hidden');

  // Pre-compute Tree Health score badge
  state.healthCache = auditTreeHealth(tree, state.rootId, state.maskLiving);
  els.healthScoreChip.textContent = `${state.healthCache.score}/10`;

  renderAndFit();

  if (!isDemo) {
    showToast(`Loaded ${tree.stats.people.toLocaleString()} people locally in ${tree.stats.parseMs} ms — zero data uploaded.`);
  }
}

function handleFileObject(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    loadGedcomText(String(reader.result || ''), file.name, false);
  };
  reader.onerror = () => showToast('Could not read file locally.');
  reader.readAsText(file, 'UTF-8');
}

/* ---------- Rendering & Pan/Zoom ---------- */
function updateGenerationSliderBounds() {
  let min = 2, max = 6;
  if (state.view === 'fan') { min = 3; max = 8; }
  else if (state.view === 'hourglass') { min = 2; max = 4; }
  else if (state.view === 'descendants') { min = 1; max = 6; }

  els.genSlider.min = String(min);
  els.genSlider.max = String(max);
  if (state.generations < min) state.generations = min;
  if (state.generations > max) state.generations = max;
  els.genSlider.value = String(state.generations);

  els.genValueLabel.textContent = state.view === 'hourglass'
    ? `±${state.generations}`
    : `${state.generations + 1}`;
  els.genMinTick.textContent = state.view === 'hourglass' ? `±${min} gen` : `${min + 1} gen`;
  els.genMaxTick.textContent = state.view === 'hourglass' ? `±${max} gen` : `${max + 1} gen`;

  els.fanAngleGroup.classList.toggle('hidden', state.view !== 'fan');
  els.optHeadersRow.classList.toggle('hidden', state.view !== 'pedigree');
}

function updateFocusPanel() {
  const root = state.tree?.individuals.get(state.rootId);
  if (!root) return;
  els.focusPersonName.textContent = displayName(root, state.maskLiving);
  const life = formatLifespan(root, state.maskLiving);
  const loc = state.maskLiving && root.isLiving ? 'Privacy Masked' : (root.origin.countryName || '');
  els.focusPersonMeta.textContent = [life, loc].filter(Boolean).join(' · ') || 'Selected Root';
}

function renderDiagram(preserveTransform = true) {
  if (!state.tree || !state.rootId) return;
  updateGenerationSliderBounds();
  updateFocusPanel();

  const rendered = renderChart(state.tree, state.rootId, {
    view: state.view,
    generations: state.generations,
    fanAngle: state.fanAngle,
    theme: state.theme,
    showFlags: state.showFlags,
    showDates: state.showDates,
    showPlaces: state.showPlaces,
    showHeaders: state.showHeaders,
    showSources: state.showSources,
    maskLiving: state.maskLiving,
    customTitle: state.customTitle,
    selectedId: state.selectedId,
  });

  state.lastRender = rendered;
  els.transformLayer.innerHTML = rendered.svg;

  if (!preserveTransform) fitToViewport();
  else applyTransform();
}

function renderAndFit() {
  renderDiagram(false);
}

function applyTransform() {
  els.transformLayer.style.transform = `translate(${state.tx.toFixed(1)}px, ${state.ty.toFixed(1)}px) scale(${state.scale.toFixed(4)})`;
  els.zoomPctLabel.textContent = `${Math.round(state.scale * 100)}%`;
}

function fitToViewport() {
  const rect = els.viewport.getBoundingClientRect();
  const vw = Math.max(200, rect.width);
  const vh = Math.max(200, rect.height);
  const pad = 28;
  const cw = state.lastRender.width || 1200;
  const ch = state.lastRender.height || 800;

  const scale = Math.min((vw - pad * 2) / cw, (vh - pad * 2) / ch, 1.15);
  state.scale = Math.max(0.12, scale);
  state.tx = (vw - cw * state.scale) / 2;
  state.ty = Math.max(pad, (vh - ch * state.scale) / 2);
  applyTransform();
}

function zoomAt(factor, clientX, clientY) {
  const rect = els.viewport.getBoundingClientRect();
  const px = (clientX ?? rect.left + rect.width / 2) - rect.left;
  const py = (clientY ?? rect.top + rect.height / 2) - rect.top;
  const nextScale = Math.max(0.12, Math.min(3.5, state.scale * factor));
  const ratio = nextScale / state.scale;
  state.tx = px - (px - state.tx) * ratio;
  state.ty = py - (py - state.ty) * ratio;
  state.scale = nextScale;
  applyTransform();
}

/* ---------- Person Inspector & Life Story Drawer ---------- */
function openInspector(personId) {
  const person = state.tree?.individuals.get(personId);
  if (!person) return;
  state.selectedId = personId;
  renderDiagram(true);

  const story = generateLifeStory(person, state.tree, state.maskLiving);
  const masked = state.maskLiving && person.isLiving;

  const flagHtml = !masked && person.origin.countryCode
    ? `${renderInlineFlagHtml(person.origin.countryCode, 18, 12)} <span>${escHtml(person.origin.state ? `${person.origin.state}, ${person.origin.countryName}` : person.origin.countryName)}</span>`
    : `<span>${masked ? 'Living · Privacy Mode Active' : 'Family Member'}</span>`;
  els.inspFlagWrap.innerHTML = flagHtml;
  els.inspName.textContent = story.name;
  els.inspLifespan.textContent = [
    formatLifespan(person, state.maskLiving),
    person.citationCount > 0 ? `${person.citationCount} source citation${person.citationCount === 1 ? '' : 's'}` : 'No citations yet',
  ].filter(Boolean).join(' · ');

  els.inspMakeRootBtn.disabled = (personId === state.rootId);
  els.inspMakeRootBtn.textContent = personId === state.rootId ? 'Current Focus' : 'Center Tree Here';

  // Family connections chips
  const { father, mother } = getParentPair(person, state.tree.families, state.tree.individuals);
  const spGroups = getSpousesAndChildren(person, state.tree.families, state.tree.individuals);
  const relChips = [];
  if (father) relChips.push({ role: 'Father', p: father });
  if (mother) relChips.push({ role: 'Mother', p: mother });
  for (const g of spGroups) {
    if (g.spouse) relChips.push({ role: 'Spouse', p: g.spouse });
    for (const ch of g.children) relChips.push({ role: 'Child', p: ch });
  }

  let html = '';

  if (relChips.length > 0) {
    html += `<div class="insp-section">
      <h3>Immediate Family</h3>
      <div class="rel-chips">
        ${relChips.map(r => `<button class="rel-chip" type="button" data-jump-id="${escHtml(r.p.id)}"><small>${escHtml(r.role)}</small><span>${escHtml(displayName(r.p, state.maskLiving))}</span></button>`).join('')}
      </div>
    </div>`;
  }

  html += `<div class="insp-section">
    <h3>Auto-Generated Life Story</h3>
    <p class="story-lead">${escHtml(story.summary)}</p>
  </div>`;

  if (story.notes.length > 0) {
    html += `<div class="insp-section">
      <h3>Research Notes (${story.notes.length})</h3>
      ${story.notes.map(n => `<div class="note-box">${escHtml(n)}</div>`).join('')}
    </div>`;
  }

  if (story.timeline.length > 0) {
    html += `<div class="insp-section">
      <h3>Chronological Timeline (${story.timeline.length})</h3>
      <ul class="timeline-list">
        ${story.timeline.map(ev => `<li class="timeline-item">
          <div class="tl-head">
            <span class="tl-label">${escHtml(ev.label)}</span>
            ${ev.date ? `<span class="tl-date">${escHtml(ev.date)}</span>` : ''}
          </div>
          ${(ev.detail || ev.place) ? `<div class="tl-meta">${escHtml([ev.detail, ev.place].filter(Boolean).join(' · '))}</div>` : ''}
        </li>`).join('')}
      </ul>
    </div>`;
  }

  if (story.sources.length > 0) {
    html += `<div class="insp-section">
      <h3>Documented Sources (${story.sources.length})</h3>
      <ul class="source-list">
        ${story.sources.slice(0, 25).map(s => `<li>${escHtml(s)}</li>`).join('')}
      </ul>
    </div>`;
  }

  const wasHidden = els.inspector.classList.contains('hidden');
  els.inspectorBody.innerHTML = html;
  els.inspectorBody.dataset.plainText = story.plainText;
  els.inspector.classList.remove('hidden');
  if (wasHidden && window.innerWidth > 900) {
    requestAnimationFrame(fitToViewport);
  }
}

/* ---------- Modals (Tree Health, Kinship, Origins, Privacy) ---------- */
function openModal(title, subtitle, bodyHtml) {
  els.modalTitle.textContent = title;
  els.modalSubtitle.textContent = subtitle;
  els.modalBody.innerHTML = bodyHtml;
  els.modalBackdrop.classList.remove('hidden');
}

function closeModal() {
  els.modalBackdrop.classList.add('hidden');
}

function showTreeHealthModal() {
  const audit = auditTreeHealth(state.tree, state.rootId, state.maskLiving);
  state.healthCache = audit;
  els.healthScoreChip.textContent = `${audit.score}/10`;

  const anomalyHtml = audit.anomalies.length === 0
    ? `<p style="color:var(--ok);font-weight:600;margin:0">Zero date or parent-age anomalies detected across ${audit.totalPeople.toLocaleString()} people.</p>`
    : `<div class="audit-list">
        ${audit.anomalies.slice(0, 40).map(a => `
          <button class="audit-row" type="button" data-modal-jump="${escHtml(a.personId)}">
            <div>
              <strong>${escHtml(a.personName)}</strong>
              <div style="font-size:12px;color:var(--ink-secondary)">${escHtml(a.message)}</div>
            </div>
            <span class="sev-pill ${a.severity === 'error' ? 'sev-error' : 'sev-warning'}">${escHtml(a.category)}</span>
          </button>`).join('')}
      </div>`;

  const unsourcedHtml = audit.unsourcedAncestors.length === 0
    ? `<p style="color:var(--ok);font-weight:600;margin:0">Every direct ancestor of the current focus person has at least one documented source citation!</p>`
    : `<div class="audit-list">
        ${audit.unsourcedAncestors.slice(0, 30).map(u => `
          <button class="audit-row" type="button" data-modal-jump="${escHtml(u.personId)}">
            <div>
              <strong>${escHtml(u.personName)}</strong>
              <div style="font-size:12px;color:var(--ink-secondary)">${escHtml(u.lifespan)}</div>
            </div>
            <span class="sev-pill sev-info">${escHtml(u.genLabel)}</span>
          </button>`).join('')}
      </div>`;

  openModal(
    'Local Tree Health & Documentation Audit',
    'Runs 100% locally in your browser — click any flagged person to jump straight to them.',
    `
      <div class="stat-row">
        <div class="stat-tile"><strong>${audit.score} / 10</strong><span>Tree Quality Score</span></div>
        <div class="stat-tile"><strong>${audit.sourcedPct}%</strong><span>Sourced (${audit.sourcedCount.toLocaleString()})</span></div>
        <div class="stat-tile"><strong>${audit.unsourcedCount.toLocaleString()}</strong><span>Needs Documentation</span></div>
        <div class="stat-tile"><strong>${audit.anomalies.length}</strong><span>Date / Age Alerts</span></div>
      </div>
      <div class="insp-section">
        <h3>Date &amp; Parent-Age Anomalies (${audit.anomalies.length})</h3>
        ${anomalyHtml}
      </div>
      <div class="insp-section">
        <h3>Closest Unsourced Direct Ancestors (${audit.unsourcedAncestors.length})</h3>
        ${unsourcedHtml}
      </div>
    `
  );
}

function showKinshipModal() {
  const people = state.tree.list;
  const defaultA = state.rootId;
  const defaultB = people.find(p => p.id !== defaultA && p.surname && p.id !== state.selectedId)?.id || people[Math.min(1, people.length - 1)]?.id;

  const optsHtml = (selected) => people
    .slice()
    .sort((a, b) => displayName(a, state.maskLiving).localeCompare(displayName(b, state.maskLiving)))
    .map(p => {
      const yr = p.birth?.date?.year ? ` (${p.birth.date.year})` : '';
      return `<option value="${escHtml(p.id)}" ${p.id === selected ? 'selected' : ''}>${escHtml(displayName(p, state.maskLiving))}${yr}</option>`;
    })
    .join('');

  openModal(
    'Kinship Relationship Finder',
    'Discover the exact family path connecting any two people in your tree.',
    `
      <div class="kinship-grid">
        <div>
          <label class="group-title" for="kin-a">Person A</label>
          <select id="kin-a" class="text-input" style="margin-top:6px">${optsHtml(defaultA)}</select>
        </div>
        <div>
          <label class="group-title" for="kin-b">Person B</label>
          <select id="kin-b" class="text-input" style="margin-top:6px">${optsHtml(defaultB)}</select>
        </div>
      </div>
      <div id="kinship-output" class="kinship-result"></div>
    `
  );

  function updateKinship() {
    const idA = document.getElementById('kin-a').value;
    const idB = document.getElementById('kin-b').value;
    const res = findKinship(state.tree, idA, idB, state.maskLiving);
    const out = document.getElementById('kinship-output');
    if (!res) { out.innerHTML = ''; return; }
    const pA = displayName(state.tree.individuals.get(idA), state.maskLiving);
    const pB = displayName(state.tree.individuals.get(idB), state.maskLiving);
    const chain = res.steps.map((s, idx) => {
      const btn = `<button class="rel-chip" type="button" data-modal-jump="${escHtml(s.id)}"><strong>${escHtml(s.name)}</strong>${s.lifespan ? ` <small>${escHtml(s.lifespan)}</small>` : ''}</button>`;
      return idx === 0 ? btn : `<span class="chain-arrow">→ ${escHtml(s.edge)} →</span>${btn}`;
    }).join('');
    out.innerHTML = `
      <div style="font-size:12.5px;color:var(--ink-secondary);margin-bottom:4px"><strong>${escHtml(pB)}</strong> is ${escHtml(pA)}'s:</div>
      <div class="kinship-headline">${escHtml(res.relationship)}</div>
      ${chain ? `<div class="kinship-chain">${chain}</div>` : ''}
    `;
  }

  document.getElementById('kin-a').addEventListener('change', updateKinship);
  document.getElementById('kin-b').addEventListener('change', updateKinship);
  updateKinship();
}

function showOriginsModal() {
  const root = state.tree.individuals.get(state.rootId);
  const data = computeAncestralOrigins(state.tree, state.rootId, 8, state.maskLiving);
  const maxC = Math.max(1, data.countries[0]?.count || 1);

  const countryBars = data.countries.map(c => {
    const pct = Math.round((c.count / Math.max(1, data.totalAncestors)) * 100);
    const widthPct = Math.max(4, Math.round((c.count / maxC) * 100));
    const flag = c.code !== 'UNKNOWN' ? renderInlineFlagHtml(c.code, 20, 13) : '';
    const sampleNames = c.people.slice(0, 4).map(p => p.name).join(', ');
    return `<div class="origin-bar-row">
      <div class="origin-bar-top">
        <span class="origin-name-wrap">${flag}<span>${escHtml(c.name)}</span></span>
        <span>${c.count} ancestor${c.count === 1 ? '' : 's'} (${pct}%)</span>
      </div>
      <div class="origin-track"><div class="origin-fill" style="width:${widthPct}%"></div></div>
      <div style="font-size:11.5px;color:var(--ink-muted)">e.g. ${escHtml(sampleNames)}${c.people.length > 4 ? ` +${c.people.length - 4} more` : ''}</div>
    </div>`;
  }).join('');

  const statesHtml = data.usStates.length > 0
    ? `<div class="insp-section">
        <h3>Top U.S. States Represented</h3>
        <div class="rel-chips">
          ${data.usStates.slice(0, 14).map(s => `<span class="rel-chip"><strong>${escHtml(s.state)}</strong> <small>${s.count}</small></span>`).join('')}
        </div>
      </div>`
    : '';

  openModal(
    `Ancestral Origins of ${displayName(root, state.maskLiving)}`,
    `Inferred from birthplaces across ${data.totalAncestors} recorded direct ancestors (up to 8 generations).`,
    `
      <div class="insp-section">
        <h3>Countries &amp; Regions</h3>
        <div class="audit-list">${countryBars || '<p>No birthplace locations recorded for ancestors yet.</p>'}</div>
      </div>
      ${statesHtml}
    `
  );
}

function showPrivacyModal() {
  openModal(
    '100% Local · Zero Cloud Privacy Guarantee',
    'Built specifically with cybersecurity and family privacy first.',
    `
      <p style="margin:0;line-height:1.6">
        <strong>Your family tree file never leaves your computer.</strong> When you open or drag-and-drop a <code>.ged</code> file into Family Tree Studio, the browser reads and parses it purely inside local memory using client-side JavaScript.
      </p>
      <ul class="source-list" style="font-size:13px;gap:8px;margin-top:4px">
        <li><strong>Zero backend servers:</strong> Hosted as a static site — there is no server to receive, log, or store uploads.</li>
        <li><strong>Zero analytics or trackers:</strong> No cookies, no telemetry, no third-party scripts inspecting your tree.</li>
        <li><strong>Works offline:</strong> Once loaded, you can even disconnect Wi-Fi and open/export your <code>.ged</code> file completely offline.</li>
        <li><strong>Verify it yourself:</strong> Open DevTools → <em>Network</em> tab while loading a <code>.ged</code> file — you will see zero outbound requests.</li>
        <li><strong>Living-person protection:</strong> Toggle <em>Mask living people</em> in the left panel before exporting a poster to protect living relatives' details.</li>
      </ul>
    `
  );
}

/* ---------- Instant Fuzzy Search ---------- */
let searchMatches = [];
let searchActiveIdx = -1;

function runSearch(query) {
  const q = query.trim().toLowerCase();
  if (!q || !state.tree) {
    els.searchResults.classList.add('hidden');
    return;
  }
  const tokens = q.split(/\s+/).filter(Boolean);
  searchMatches = [];
  for (const p of state.tree.list) {
    if (state.maskLiving && p.isLiving) continue;
    if (tokens.every(t => p._search.includes(t))) {
      searchMatches.push(p);
      if (searchMatches.length >= 18) break;
    }
  }
  searchActiveIdx = searchMatches.length > 0 ? 0 : -1;

  if (searchMatches.length === 0) {
    els.searchResults.innerHTML = `<div style="padding:10px 12px;color:var(--ink-muted);font-size:12.5px">No matches for "${escHtml(query)}"</div>`;
  } else {
    els.searchResults.innerHTML = searchMatches.map((p, idx) => {
      const life = formatLifespan(p, state.maskLiving);
      const pl = p.birth?.place || '';
      const flag = p.origin.countryCode ? renderInlineFlagHtml(p.origin.countryCode, 18, 12) : '';
      return `<button class="search-item ${idx === 0 ? 'active' : ''}" type="button" role="option" data-search-id="${escHtml(p.id)}">
        <div class="search-item-main">
          <span class="search-item-name">${escHtml(displayName(p, state.maskLiving))}</span>
          <span class="search-item-meta">${escHtml([life, pl].filter(Boolean).join(' · ') || 'No dates recorded')}</span>
        </div>
        ${flag}
      </button>`;
    }).join('');
  }
  els.searchResults.classList.remove('hidden');
}

function jumpToPerson(personId, centerTree = true) {
  if (!state.tree?.individuals.has(personId)) return;
  if (centerTree) {
    state.rootId = personId;
    state.healthCache = auditTreeHealth(state.tree, state.rootId, state.maskLiving);
    els.healthScoreChip.textContent = `${state.healthCache.score}/10`;
  }
  openInspector(personId);
  if (centerTree) fitToViewport();
  els.searchResults.classList.add('hidden');
  els.searchInput.value = '';
}

/* ---------- Wire All Events ---------- */
function bindEvents() {
  // Sidebar collapse
  els.toggleSidebarBtn.addEventListener('click', () => {
    const collapsed = els.sidebar.classList.toggle('collapsed');
    els.toggleSidebarBtn.setAttribute('aria-expanded', String(!collapsed));
    setTimeout(fitToViewport, 200);
  });

  // File pickers
  const triggerOpen = () => els.gedFileInput.click();
  els.openGedBtn.addEventListener('click', triggerOpen);
  els.bannerUploadBtn.addEventListener('click', triggerOpen);
  els.gedFileInput.addEventListener('change', e => {
    const f = e.target.files?.[0];
    if (f) handleFileObject(f);
    e.target.value = '';
  });

  els.dismissBannerBtn.addEventListener('click', () => els.demoBanner.classList.add('hidden'));
  els.loadDemoBtn.addEventListener('click', () => {
    loadGedcomText(SHIRE_DEMO_GEDCOM, 'The Shire — Baggins & Took Lineage', true);
    showToast('Reloaded the Shire Demo Tree.');
  });

  // Drag & drop anywhere in window
  let dragDepth = 0;
  window.addEventListener('dragenter', e => {
    e.preventDefault();
    dragDepth++;
    els.dropOverlay.classList.remove('hidden');
  });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) els.dropOverlay.classList.add('hidden');
  });
  window.addEventListener('drop', e => {
    e.preventDefault();
    dragDepth = 0;
    els.dropOverlay.classList.add('hidden');
    const f = e.dataTransfer?.files?.[0];
    if (f) handleFileObject(f);
  });

  // View tabs
  els.viewTabs.forEach(tab => {
    tab.addEventListener('click', () => {
      state.view = tab.dataset.view;
      els.viewTabs.forEach(t => {
        const active = t === tab;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', String(active));
      });
      if (state.view === 'fan' && state.generations < 4) state.generations = 5;
      if (state.view === 'hourglass' && state.generations > 3) state.generations = 3;
      renderAndFit();
    });
  });

  // Generations slider
  els.genSlider.addEventListener('input', () => {
    state.generations = parseInt(els.genSlider.value, 10);
    renderAndFit();
  });

  // Fan angle
  els.fanAngleBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      state.fanAngle = parseInt(btn.dataset.angle, 10);
      els.fanAngleBtns.forEach(b => b.classList.toggle('active', b === btn));
      renderAndFit();
    });
  });

  // Themes
  els.themeBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      state.theme = btn.dataset.theme;
      els.themeBtns.forEach(b => b.classList.toggle('active', b === btn));
      renderDiagram(true);
    });
  });

  // Display checkboxes
  const wireCheck = (el, key, refit = false) => {
    el.addEventListener('change', () => {
      state[key] = el.checked;
      renderDiagram(!refit);
      if (state.selectedId && !els.inspector.classList.contains('hidden')) {
        openInspector(state.selectedId);
      }
    });
  };
  wireCheck(els.optFlags, 'showFlags');
  wireCheck(els.optDates, 'showDates');
  wireCheck(els.optPlaces, 'showPlaces');
  wireCheck(els.optHeaders, 'showHeaders', true);
  wireCheck(els.optSources, 'showSources');
  wireCheck(els.optMaskLiving, 'maskLiving');

  els.optCustomTitle.addEventListener('input', () => {
    state.customTitle = els.optCustomTitle.value;
    renderDiagram(true);
  });

  // Search box
  els.searchInput.addEventListener('input', () => runSearch(els.searchInput.value));
  els.searchInput.addEventListener('keydown', e => {
    if (els.searchResults.classList.contains('hidden')) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      searchActiveIdx = Math.min(searchMatches.length - 1, searchActiveIdx + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      searchActiveIdx = Math.max(0, searchActiveIdx - 1);
    } else if (e.key === 'Enter' && searchActiveIdx >= 0 && searchMatches[searchActiveIdx]) {
      e.preventDefault();
      jumpToPerson(searchMatches[searchActiveIdx].id, true);
      return;
    } else if (e.key === 'Escape') {
      els.searchResults.classList.add('hidden');
      return;
    }
    els.searchResults.querySelectorAll('.search-item').forEach((item, i) => {
      item.classList.toggle('active', i === searchActiveIdx);
    });
  });

  els.searchResults.addEventListener('click', e => {
    const btn = e.target.closest('[data-search-id]');
    if (btn) jumpToPerson(btn.dataset.searchId, true);
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('.search-wrap')) els.searchResults.classList.add('hidden');
    if (!e.target.closest('.export-menu-wrap')) {
      els.exportDropdown.classList.add('hidden');
      els.exportBtn.setAttribute('aria-expanded', 'false');
    }
  });

  // Export menu
  els.exportBtn.addEventListener('click', e => {
    e.stopPropagation();
    const open = els.exportDropdown.classList.toggle('hidden');
    els.exportBtn.setAttribute('aria-expanded', String(!open));
  });

  const exportBaseTitle = () => {
    const root = state.tree?.individuals.get(state.rootId);
    return state.customTitle.trim() || `${state.view}-${displayName(root, state.maskLiving)}`;
  };

  els.exportSvgBtn.addEventListener('click', () => {
    exportSvg(state.lastRender.svg, exportBaseTitle());
    els.exportDropdown.classList.add('hidden');
    showToast('Downloaded print-ready Vector SVG!');
  });
  els.exportPngBtn.addEventListener('click', async () => {
    els.exportDropdown.classList.add('hidden');
    showToast('Rendering high-res PNG locally…');
    try {
      await exportPng(state.lastRender.svg, state.lastRender.width, state.lastRender.height, exportBaseTitle());
      showToast('Downloaded high-resolution PNG!');
    } catch (err) {
      showToast('PNG export failed — try Vector SVG or Print PDF.');
    }
  });
  els.exportPdfBtn.addEventListener('click', () => {
    els.exportDropdown.classList.add('hidden');
    exportPrintPdf(state.lastRender.svg, exportBaseTitle());
  });

  // Inspector controls
  els.closeInspectorBtn.addEventListener('click', () => {
    els.inspector.classList.add('hidden');
    state.selectedId = null;
    renderDiagram(true);
  });

  els.inspMakeRootBtn.addEventListener('click', () => {
    if (!state.selectedId) return;
    state.rootId = state.selectedId;
    state.healthCache = auditTreeHealth(state.tree, state.rootId, state.maskLiving);
    els.healthScoreChip.textContent = `${state.healthCache.score}/10`;
    renderAndFit();
    openInspector(state.rootId);
    showToast(`Centered diagram on ${displayName(state.tree.individuals.get(state.rootId), state.maskLiving)}`);
  });

  els.inspCopyStoryBtn.addEventListener('click', async () => {
    const txt = els.inspectorBody.dataset.plainText || '';
    try {
      await navigator.clipboard.writeText(txt);
      showToast('Copied Life Story draft to clipboard!');
    } catch {
      showToast('Select & copy text from the Life Story panel.');
    }
  });

  els.inspectorBody.addEventListener('click', e => {
    const btn = e.target.closest('[data-jump-id]');
    if (btn) openInspector(btn.dataset.jumpId);
  });

  // Modals
  els.openHealthBtn.addEventListener('click', showTreeHealthModal);
  els.openKinshipBtn.addEventListener('click', showKinshipModal);
  els.openOriginsBtn.addEventListener('click', showOriginsModal);
  els.privacyBadgeBtn.addEventListener('click', showPrivacyModal);
  els.closeModalBtn.addEventListener('click', closeModal);
  els.modalBackdrop.addEventListener('click', e => {
    if (e.target === els.modalBackdrop) closeModal();
  });
  els.modalBody.addEventListener('click', e => {
    const btn = e.target.closest('[data-modal-jump]');
    if (btn) {
      closeModal();
      jumpToPerson(btn.dataset.modalJump, true);
    }
  });

  // Canvas Click / Double-Click / Pan / Wheel Zoom
  let pointerDown = false;
  let dragged = false;
  let startX = 0, startY = 0, origTx = 0, origTy = 0;

  els.viewport.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    pointerDown = true;
    dragged = false;
    startX = e.clientX;
    startY = e.clientY;
    origTx = state.tx;
    origTy = state.ty;
    els.viewport.setPointerCapture(e.pointerId);
  });

  els.viewport.addEventListener('pointermove', e => {
    if (!pointerDown) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      dragged = true;
      els.viewport.classList.add('panning');
      state.tx = origTx + dx;
      state.ty = origTy + dy;
      applyTransform();
    }
  });

  els.viewport.addEventListener('pointerup', e => {
    if (!pointerDown) return;
    pointerDown = false;
    els.viewport.classList.remove('panning');
    try { els.viewport.releasePointerCapture(e.pointerId); } catch {}
    if (!dragged) {
      const target = document.elementFromPoint(e.clientX, e.clientY);
      const nodeEl = target?.closest?.('[data-person-id]');
      if (nodeEl?.dataset.personId) {
        openInspector(nodeEl.dataset.personId);
      }
    }
  });

  els.viewport.addEventListener('dblclick', e => {
    const nodeEl = e.target.closest?.('[data-person-id]');
    if (nodeEl?.dataset.personId) {
      jumpToPerson(nodeEl.dataset.personId, true);
      showToast(`Centered diagram on ${displayName(state.tree.individuals.get(nodeEl.dataset.personId), state.maskLiving)}`);
    }
  });

  els.viewport.addEventListener('wheel', e => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    zoomAt(factor, e.clientX, e.clientY);
  }, { passive: false });

  els.zoomInBtn.addEventListener('click', () => zoomAt(1.2));
  els.zoomOutBtn.addEventListener('click', () => zoomAt(1 / 1.2));
  els.zoomFitBtn.addEventListener('click', fitToViewport);

  // Keyboard shortcuts
  window.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === '+' || e.key === '=') zoomAt(1.18);
    else if (e.key === '-') zoomAt(1 / 1.18);
    else if (e.key === '0') fitToViewport();
    else if (e.key === '/') { e.preventDefault(); els.searchInput.focus(); }
    else if (e.key === 'Escape') closeModal();
  });

  window.addEventListener('resize', () => {
    // Keep chart comfortably visible on viewport resize
    if (window.innerWidth <= 900 && !els.sidebar.classList.contains('collapsed')) {
      els.sidebar.classList.add('collapsed');
    }
  });
}

/* ---------- Boot ---------- */
bindEvents();
if (window.innerWidth <= 900) {
  els.sidebar.classList.add('collapsed');
}
loadGedcomText(SHIRE_DEMO_GEDCOM, 'The Shire — Baggins & Took Lineage', true);
