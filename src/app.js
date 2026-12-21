/**
 * app.js — Interactive Controller for Family Tree Studio v2.
 * 100% client-side, zero cloud upload:
 * - Full-bleed infinite canvas with smart readable camera framing & multi-touch pinch-to-zoom
 * - Per-view remembered generation depths & focus navigation history breadcrumbs
 * - Live Custom Theme Designer (with localStorage persistence & JSON export)
 * - Local portrait photo attachment (renders inside live SVG cards & exported posters)
 * - Life Story drawer, GEDCOM media viewer, Tree Health, Kinship & Origins tools
 */

import { parseGedcom, getParentPair, getSpousesAndChildren, getSiblings, displayName, formatLifespan } from './gedcom.js?v=2.2';
import { SHIRE_DEMO_GEDCOM } from './demo-shire.js?v=2.2';
import { renderChart, THEMES, buildCustomTheme } from './renderer.js?v=2.2';
import { generateLifeStory, auditTreeHealth, findKinship, computeAncestralOrigins } from './analytics.js?v=2.2';
import { renderInlineFlagHtml } from './places.js?v=2.2';
import { exportSvg, exportPng, exportPrintPdf } from './exporter.js?v=2.2';

const IS_MOBILE_INIT = typeof window !== 'undefined' && window.innerWidth <= 768;
const CUSTOM_THEMES_KEY = 'fts_custom_themes_v1';

const VIEW_BOUNDS = {
  pedigree: { min: 2, max: 6 },
  fan: { min: 3, max: 8 },
  hourglass: { min: 2, max: 4 },
  descendants: { min: 1, max: 6 },
};

const state = {
  tree: null,
  rootId: null,
  selectedId: null,
  history: [],
  view: 'pedigree',
  viewGens: IS_MOBILE_INIT
    ? { pedigree: 2, fan: 3, hourglass: 2, descendants: 2 }
    : { pedigree: 3, fan: 4, hourglass: 2, descendants: 3 },
  fanAngle: 240,
  lineStyle: 'curved', // curved | classic
  theme: 'parchment',
  customTheme: null, // active custom theme spec when designing/using custom theme
  savedThemes: [],
  showFlags: true,
  showDates: true,
  showPlaces: true,
  showHeaders: true,
  showSources: false,
  posterFrame: false,
  maskLiving: false,
  customTitle: '',
  lastRender: { svg: '', width: 1200, height: 800, focusPoint: { x: 600, y: 400 }, nodePositions: {} },
  healthCache: null,
  tx: 0,
  ty: 0,
  scale: 1,
};

const els = {
  treeMetaSub: document.getElementById('tree-meta-sub'),
  privacyBadgeBtn: document.getElementById('privacy-badge-btn'),

  searchIsland: document.getElementById('search-island'),
  searchInput: document.getElementById('person-search'),
  searchResults: document.getElementById('search-results'),
  mobileSearchBtn: document.getElementById('mobile-search-btn'),
  closeMobileSearchBtn: document.getElementById('close-mobile-search-btn'),

  gedFileInput: document.getElementById('ged-file-input'),
  openGedBtn: document.getElementById('open-ged-btn'),
  bannerUploadBtn: document.getElementById('banner-upload-btn'),
  dismissBannerBtn: document.getElementById('dismiss-banner-btn'),
  demoBanner: document.getElementById('demo-banner'),
  loadDemoBtn: document.getElementById('load-demo-btn'),

  insightsBtn: document.getElementById('insights-btn'),
  insightsDropdown: document.getElementById('insights-dropdown'),
  healthScoreChip: document.getElementById('health-score-chip'),
  healthMenuScore: document.getElementById('health-menu-score'),
  openHealthBtn: document.getElementById('open-health-btn'),
  openKinshipBtn: document.getElementById('open-kinship-btn'),
  openOriginsBtn: document.getElementById('open-origins-btn'),

  exportBtn: document.getElementById('export-btn'),
  exportDropdown: document.getElementById('export-dropdown'),
  exportSvgBtn: document.getElementById('export-svg-btn'),
  exportPngBtn: document.getElementById('export-png-btn'),
  exportPdfBtn: document.getElementById('export-pdf-btn'),

  breadcrumbPill: document.getElementById('breadcrumb-pill'),
  historyBackBtn: document.getElementById('history-back-btn'),
  focusChipName: document.getElementById('focus-chip-name'),

  viewTabs: document.querySelectorAll('.view-tab'),
  dockGenMinus: document.getElementById('dock-gen-minus'),
  dockGenPlus: document.getElementById('dock-gen-plus'),
  dockGenLabel: document.getElementById('dock-gen-label'),
  toggleStyleBtn: document.getElementById('toggle-style-btn'),
  closeStyleBtn: document.getElementById('close-style-btn'),
  stylePanel: document.getElementById('style-panel'),
  styleFocusSub: document.getElementById('style-focus-sub'),
  sheetBackdrop: document.getElementById('sheet-backdrop'),

  themePicker: document.getElementById('theme-picker'),
  customThemesList: document.getElementById('custom-themes-list'),
  toggleThemeBuilderBtn: document.getElementById('toggle-theme-builder-btn'),
  themeBuilder: document.getElementById('theme-builder'),
  tbName: document.getElementById('tb-name'),
  tbBg: document.getElementById('tb-bg'),
  tbCard: document.getElementById('tb-card'),
  tbAccent: document.getElementById('tb-accent'),
  tbLine: document.getElementById('tb-line'),
  tbMale: document.getElementById('tb-male'),
  tbFemale: document.getElementById('tb-female'),
  tbFontBtns: document.querySelectorAll('#tb-font-group .seg-btn'),
  tbSaveBtn: document.getElementById('tb-save-btn'),
  tbExportBtn: document.getElementById('tb-export-btn'),

  genSlider: document.getElementById('gen-slider'),
  genValueLabel: document.getElementById('gen-value-label'),
  genMinTick: document.getElementById('gen-min-tick'),
  genMaxTick: document.getElementById('gen-max-tick'),
  fanAngleGroup: document.getElementById('fan-angle-group'),
  fanAngleBtns: document.querySelectorAll('#fan-angle-group .seg-btn'),
  connectorStyleGroup: document.getElementById('connector-style-group'),
  lineStyleBtns: document.querySelectorAll('#connector-style-group .seg-btn'),

  optFlags: document.getElementById('opt-flags'),
  optDates: document.getElementById('opt-dates'),
  optPlaces: document.getElementById('opt-places'),
  optHeaders: document.getElementById('opt-headers'),
  optHeadersRow: document.getElementById('opt-headers-row'),
  optSources: document.getElementById('opt-sources'),
  optPosterFrame: document.getElementById('opt-poster-frame'),
  optMaskLiving: document.getElementById('opt-mask-living'),
  optCustomTitle: document.getElementById('opt-custom-title'),

  stage: document.getElementById('canvas-stage'),
  viewport: document.getElementById('svg-viewport'),
  transformLayer: document.getElementById('svg-transform-layer'),
  zoomInBtn: document.getElementById('zoom-in-btn'),
  zoomOutBtn: document.getElementById('zoom-out-btn'),
  zoomFocusBtn: document.getElementById('zoom-focus-btn'),
  zoomFitBtn: document.getElementById('zoom-fit-btn'),
  zoomPctLabel: document.getElementById('zoom-pct-label'),

  inspector: document.getElementById('inspector-drawer'),
  closeInspectorBtn: document.getElementById('close-inspector-btn'),
  personPhotoInput: document.getElementById('person-photo-input'),
  inspAvatar: document.getElementById('insp-avatar'),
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

function getInitials(person) {
  if (!person) return '?';
  if (state.maskLiving && person.isLiving) return '•';
  const parts = displayName(person, false).replace(/["'()]/g, '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function isMobileViewport() {
  return window.innerWidth <= 768;
}

let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 3100);
}

/* ---------- Custom Theme Persistence & Live Atmosphere ---------- */
let activeBuilderFont = 'editorial';

function loadSavedThemes() {
  try {
    const raw = localStorage.getItem(CUSTOM_THEMES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    state.savedThemes = Array.isArray(parsed) ? parsed : [];
  } catch {
    state.savedThemes = [];
  }
  renderSavedThemeButtons();
}

function persistSavedThemes() {
  try {
    localStorage.setItem(CUSTOM_THEMES_KEY, JSON.stringify(state.savedThemes));
  } catch {}
}

function applyBodyTheme() {
  if (state.customTheme) {
    const built = buildCustomTheme(state.customTheme);
    document.body.dataset.theme = built.isDark ? 'emerald' : 'parchment';
    document.body.style.setProperty('--canvas-bg-a', built.bg);
    document.body.style.setProperty('--canvas-bg-b', built.bg);
  } else {
    document.body.style.removeProperty('--canvas-bg-a');
    document.body.style.removeProperty('--canvas-bg-b');
    document.body.dataset.theme = state.theme;
  }
}

function syncThemeSelectionUI() {
  document.querySelectorAll('.theme-card').forEach(btn => {
    const id = btn.dataset.theme;
    const isActive = state.customTheme ? id === state.customTheme.id : id === state.theme;
    btn.classList.toggle('active', isActive);
  });
}

function renderSavedThemeButtons() {
  if (state.savedThemes.length === 0) {
    els.customThemesList.classList.add('hidden');
    els.customThemesList.innerHTML = '';
    return;
  }
  els.customThemesList.classList.remove('hidden');
  els.customThemesList.innerHTML = state.savedThemes.map(t => `
    <button class="theme-card" data-theme="${escHtml(t.id)}" data-custom="true" type="button">
      <span class="theme-chip" style="background:${escHtml(t.bg)}; border-color:${escHtml(t.lineColor)}"><i style="background:${escHtml(t.maleAccent)}"></i><i style="background:${escHtml(t.femaleAccent)}"></i></span>
      <span>${escHtml(t.name)}</span>
    </button>
  `).join('');
  syncThemeSelectionUI();
}

function readThemeBuilderSpec(id = 'custom_draft') {
  return {
    id,
    name: els.tbName.value.trim() || 'Custom Theme',
    bg: els.tbBg.value,
    cardBg: els.tbCard.value,
    accent: els.tbAccent.value,
    lineColor: els.tbLine.value,
    maleAccent: els.tbMale.value,
    femaleAccent: els.tbFemale.value,
    fontStyle: activeBuilderFont,
  };
}

function seedBuilderFromCurrentTheme() {
  const cur = state.customTheme ? buildCustomTheme(state.customTheme) : (THEMES[state.theme] || THEMES.parchment);
  const toHex = (c, fb) => (/^#[0-9a-f]{6}$/i.test(c) ? c : fb);
  els.tbBg.value = toHex(cur.bg, '#FAF6EE');
  els.tbCard.value = toHex(cur.cardBg, '#FFFFFF');
  els.tbAccent.value = toHex(cur.selectedStroke, '#1E4237');
  els.tbLine.value = toHex(cur.lineColor, '#A89B84');
  els.tbMale.value = toHex(cur.maleAccent, '#2D5A70');
  els.tbFemale.value = toHex(cur.femaleAccent, '#9F5456');
}

/* ---------- Tree Loading ---------- */
function currentGen() {
  return state.viewGens[state.view] ?? 3;
}

function setCurrentGen(val) {
  const b = VIEW_BOUNDS[state.view] || { min: 2, max: 6 };
  state.viewGens[state.view] = Math.max(b.min, Math.min(b.max, val));
}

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
  state.history = [];
  state.customTitle = '';
  els.optCustomTitle.value = '';
  state.healthCache = null;

  // Apply Shire Woodland automatically on Shire Demo if user hasn't picked another?
  // Keep Parchment crisp & neutral by default, or let them switch freely!
  els.treeMetaSub.textContent = `${tree.meta.treeName} · ${tree.stats.people.toLocaleString()} people`;
  els.demoBanner.classList.toggle('hidden', !isDemo);
  closeInspector(false);
  updateBreadcrumbs();

  state.healthCache = auditTreeHealth(tree, state.rootId, state.maskLiving);
  els.healthScoreChip.textContent = state.healthCache.score;
  els.healthMenuScore.textContent = `${state.healthCache.score}/10`;

  renderAndFocus(false);

  if (!isDemo) {
    const mediaNote = tree.stats.media > 0 ? ` · ${tree.stats.media} media links` : '';
    showToast(`Loaded ${tree.stats.people.toLocaleString()} people locally in ${tree.stats.parseMs} ms${mediaNote}`);
  }
}

function handleFileObject(file) {
  if (!file) return;
  if (file.name.toLowerCase().endsWith('.json')) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const spec = JSON.parse(String(reader.result || '{}'));
        if (spec.bg && spec.cardBg) {
          spec.id = spec.id || `custom_${Date.now()}`;
          state.savedThemes = [...state.savedThemes.filter(t => t.id !== spec.id), spec];
          persistSavedThemes();
          renderSavedThemeButtons();
          state.customTheme = spec;
          applyBodyTheme();
          syncThemeSelectionUI();
          renderDiagram(true);
          showToast(`Imported custom theme "${spec.name || 'Custom Theme'}"!`);
        }
      } catch {
        showToast('Could not read theme JSON file.');
      }
    };
    reader.readAsText(file, 'UTF-8');
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    loadGedcomText(String(reader.result || ''), file.name, false);
  };
  reader.onerror = () => showToast('Could not read file locally.');
  reader.readAsText(file, 'UTF-8');
}

/* ---------- Rendering & Smart Camera ---------- */
function updateGenerationControls() {
  const b = VIEW_BOUNDS[state.view] || { min: 2, max: 6 };
  const val = Math.max(b.min, Math.min(b.max, currentGen()));
  state.viewGens[state.view] = val;

  els.genSlider.min = String(b.min);
  els.genSlider.max = String(b.max);
  els.genSlider.value = String(val);

  const label = state.view === 'hourglass' ? `±${val} gen` : `${val + 1} gen`;
  els.genValueLabel.textContent = label;
  els.dockGenLabel.textContent = label;
  els.genMinTick.textContent = state.view === 'hourglass' ? `±${b.min} gen` : `${b.min + 1} gen`;
  els.genMaxTick.textContent = state.view === 'hourglass' ? `±${b.max} gen` : `${b.max + 1} gen`;
  els.dockGenMinus.disabled = val <= b.min;
  els.dockGenPlus.disabled = val >= b.max;

  els.fanAngleGroup.classList.toggle('hidden', state.view !== 'fan');
  els.connectorStyleGroup.classList.toggle('hidden', state.view === 'fan');
  els.optHeadersRow.classList.toggle('hidden', state.view !== 'pedigree');
}

function updateBreadcrumbs() {
  const root = state.tree?.individuals.get(state.rootId);
  const name = root ? displayName(root, state.maskLiving) : '—';
  els.focusChipName.textContent = name;
  els.styleFocusSub.textContent = `Focus: ${name}`;
  els.breadcrumbPill.classList.toggle('hidden', state.history.length === 0);
}

function buildRenderOptions(forExport = false) {
  return {
    view: state.view,
    generations: currentGen(),
    fanAngle: state.fanAngle,
    lineStyle: state.lineStyle,
    theme: state.theme,
    customTheme: state.customTheme,
    showFlags: state.showFlags,
    showDates: state.showDates,
    showPlaces: state.showPlaces,
    showHeaders: state.showHeaders,
    showSources: state.showSources,
    posterFrame: forExport ? true : state.posterFrame,
    maskLiving: state.maskLiving,
    customTitle: state.customTitle,
    selectedId: forExport ? null : state.selectedId,
  };
}

function renderDiagram(preserveTransform = true, animateCamera = false) {
  if (!state.tree || !state.rootId) return;
  updateGenerationControls();
  updateBreadcrumbs();

  const rendered = renderChart(state.tree, state.rootId, buildRenderOptions(false));
  state.lastRender = rendered;
  els.transformLayer.innerHTML = rendered.svg;

  if (!preserveTransform) {
    if (rendered.preferFit) fitToViewport(animateCamera);
    else focusOnRoot(animateCamera);
  } else {
    applyTransform(false);
  }
}

function renderAndFocus(animate = true) {
  renderDiagram(false, animate);
}

function getSafeCanvasInsets() {
  const mobile = isMobileViewport();
  const inspOpen = !els.inspector.classList.contains('hidden');
  return {
    top: mobile ? 96 : 104,
    bottom: mobile ? (inspOpen ? Math.round(window.innerHeight * 0.48) : 86) : 86,
    left: mobile ? 14 : 24,
    right: mobile ? 14 : (inspOpen ? 414 : 24),
  };
}

function applyTransform(animate = false) {
  els.transformLayer.classList.toggle('animated', animate);
  els.transformLayer.style.transform = `translate(${state.tx.toFixed(1)}px, ${state.ty.toFixed(1)}px) scale(${state.scale.toFixed(4)})`;
  els.zoomPctLabel.textContent = `${Math.round(state.scale * 100)}%`;
}

function fitToViewport(animate = true) {
  const rect = els.viewport.getBoundingClientRect();
  const ins = getSafeCanvasInsets();
  const availW = Math.max(180, rect.width - ins.left - ins.right);
  const availH = Math.max(180, rect.height - ins.top - ins.bottom);
  const cw = state.lastRender.width || 1200;
  const ch = state.lastRender.height || 800;

  const scale = Math.min(availW / cw, availH / ch, 1.06);
  state.scale = Math.max(0.14, scale);
  state.tx = ins.left + (availW - cw * state.scale) / 2;
  state.ty = Math.max(ins.top - 10, ins.top + (availH - ch * state.scale) / 2);
  applyTransform(animate);
}

/**
 * Smart initial framing: fits the full diagram when cards remain comfortably legible,
 * OR smoothly frames around the Focus Person at a crisp readable scale (never a tiny 23% blur!).
 */
function focusOnRoot(animate = true) {
  const rect = els.viewport.getBoundingClientRect();
  const ins = getSafeCanvasInsets();
  const availW = Math.max(180, rect.width - ins.left - ins.right);
  const availH = Math.max(180, rect.height - ins.top - ins.bottom);
  const cw = state.lastRender.width || 1200;
  const ch = state.lastRender.height || 800;

  const fitScale = Math.min(availW / cw, availH / ch, 1.04);
  const minReadable = isMobileViewport() ? 0.64 : 0.72;

  if (fitScale >= minReadable || state.lastRender.preferFit) {
    fitToViewport(animate);
    return;
  }

  const fp = state.lastRender.focusPoint || { x: cw / 2, y: ch / 2 };
  const rootPos = state.lastRender.nodePositions?.[state.rootId];
  state.scale = minReadable;

  if (isMobileViewport() && rootPos && (state.view === 'pedigree' || state.view === 'descendants')) {
    // Keep Focus Person completely unclipped on left edge of phone screen with Parents right beside them!
    const rootLeft = rootPos.x - (rootPos.w || 254) / 2;
    state.tx = ins.left + 4 - rootLeft * state.scale;
  } else {
    const targetCenterX = ins.left + availW * (state.view === 'pedigree' ? 0.44 : 0.5);
    state.tx = targetCenterX - fp.x * state.scale;
  }

  const targetCenterY = ins.top + availH * 0.5;
  state.ty = Math.max(ins.top - 12, targetCenterY - fp.y * state.scale);
  applyTransform(animate);
}

function ensureNodeVisible(personId) {
  const np = state.lastRender.nodePositions?.[personId];
  if (!np) return;
  const rect = els.viewport.getBoundingClientRect();
  const ins = getSafeCanvasInsets();
  const sx = state.tx + np.x * state.scale;
  const sy = state.ty + np.y * state.scale;
  const pad = 48;

  let dx = 0, dy = 0;
  if (sx < ins.left + pad) dx = (ins.left + pad) - sx;
  else if (sx > rect.width - ins.right - pad) dx = (rect.width - ins.right - pad) - sx;

  if (sy < ins.top + pad) dy = (ins.top + pad) - sy;
  else if (sy > rect.height - ins.bottom - pad) dy = (rect.height - ins.bottom - pad) - sy;

  if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
    state.tx += dx;
    state.ty += dy;
    applyTransform(true);
  }
}

function zoomAt(factor, clientX, clientY, animate = false) {
  const rect = els.viewport.getBoundingClientRect();
  const px = (clientX ?? rect.left + rect.width / 2) - rect.left;
  const py = (clientY ?? rect.top + rect.height / 2) - rect.top;
  const nextScale = Math.max(0.14, Math.min(3.2, state.scale * factor));
  const ratio = nextScale / state.scale;
  state.tx = px - (px - state.tx) * ratio;
  state.ty = py - (py - state.ty) * ratio;
  state.scale = nextScale;
  applyTransform(animate);
}

/* ---------- Floating Panels & Mobile Sheet Backdrop ---------- */
function syncBackdrop() {
  const styleOpen = !els.stylePanel.classList.contains('hidden');
  const inspOpen = !els.inspector.classList.contains('hidden');
  const needBackdrop = isMobileViewport() && (styleOpen || inspOpen);
  els.sheetBackdrop.classList.toggle('hidden', !needBackdrop);
}

function setStylePanelOpen(open) {
  if (open && isMobileViewport()) closeInspector(false);
  els.stylePanel.classList.toggle('hidden', !open);
  els.toggleStyleBtn.setAttribute('aria-expanded', String(open));
  if (open) {
    closeDropdowns();
    seedBuilderFromCurrentTheme();
  }
  syncBackdrop();
}

function closeDropdowns() {
  els.insightsDropdown.classList.add('hidden');
  els.insightsBtn.setAttribute('aria-expanded', 'false');
  els.exportDropdown.classList.add('hidden');
  els.exportBtn.setAttribute('aria-expanded', 'false');
}

function closeInspector(rerender = true) {
  els.inspector.classList.add('hidden');
  state.selectedId = null;
  syncBackdrop();
  if (rerender && state.tree) renderDiagram(true);
}

/* ---------- Person Inspector, Portraits & Life Story Sheet ---------- */
function openInspector(personId) {
  const person = state.tree?.individuals.get(personId);
  if (!person) return;
  if (isMobileViewport()) setStylePanelOpen(false);
  closeDropdowns();

  state.selectedId = personId;
  renderDiagram(true);

  const story = generateLifeStory(person, state.tree, state.maskLiving);
  const masked = state.maskLiving && person.isLiving;

  // Avatar button (shows attached photo OR crisp monogram!)
  if (!masked && person.photoDataUrl) {
    els.inspAvatar.innerHTML = `<img src="${person.photoDataUrl}" alt="${escHtml(story.name)}" />`;
    els.inspAvatar.title = 'Click to replace local portrait photo';
  } else {
    els.inspAvatar.textContent = getInitials(person);
    els.inspAvatar.title = 'Click to attach a local portrait photo (never uploaded)';
  }

  const flagHtml = !masked && person.origin.countryCode
    ? `${renderInlineFlagHtml(person.origin.countryCode, 17, 11)} <span>${escHtml(person.origin.state ? `${person.origin.state}, ${person.origin.countryName}` : person.origin.countryName)}</span>`
    : `<span>${masked ? 'Living · Privacy Mode' : 'Family Member'}</span>`;
  els.inspFlagWrap.innerHTML = flagHtml;
  els.inspName.textContent = story.name;
  els.inspLifespan.textContent = [
    formatLifespan(person, state.maskLiving),
    person.citationCount > 0 ? `${person.citationCount} source${person.citationCount === 1 ? '' : 's'}` : 'No citations yet',
  ].filter(Boolean).join(' · ');

  els.inspMakeRootBtn.disabled = (personId === state.rootId);
  els.inspMakeRootBtn.querySelector('span').textContent = personId === state.rootId ? 'Current Focus' : 'Center Tree Here';

  const { father, mother } = getParentPair(person, state.tree.families, state.tree.individuals);
  const spGroups = getSpousesAndChildren(person, state.tree.families, state.tree.individuals);
  const siblings = getSiblings(person, state.tree.families, state.tree.individuals);
  const relChips = [];
  if (father) relChips.push({ role: 'Father', p: father });
  if (mother) relChips.push({ role: 'Mother', p: mother });
  for (const g of spGroups) {
    if (g.spouse) relChips.push({ role: 'Spouse', p: g.spouse });
    for (const ch of g.children) relChips.push({ role: 'Child', p: ch });
  }
  for (const sib of siblings.slice(0, 6)) {
    relChips.push({ role: 'Sibling', p: sib });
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
    <h3>Life Story Draft</h3>
    <p class="story-lead">${escHtml(story.summary)}</p>
  </div>`;

  if (!masked && person.media && person.media.length > 0) {
    html += `<div class="insp-section">
      <h3>Linked GEDCOM Media (${person.media.length})</h3>
      <div class="media-tag-list">
        ${person.media.slice(0, 10).map(m => `<div class="media-tag-item">
          <div>
            <strong>${escHtml(m.title || m.file || 'Attached Media')}</strong>
            ${m.description ? `<span>${escHtml(m.description)}</span>` : ''}
          </div>
          <span class="sev-pill sev-info">${escHtml(m.mtype || m.form || 'media')}</span>
        </div>`).join('')}
      </div>
    </div>`;
  }

  if (story.notes.length > 0) {
    html += `<div class="insp-section">
      <h3>Stories &amp; Notes (${story.notes.length})</h3>
      ${story.notes.map(n => `<div class="note-box">${escHtml(n)}</div>`).join('')}
    </div>`;
  }

  if (story.timeline.length > 0) {
    const isFictionalPlace = (pl) => /\b(shire|gondor|hobbiton|buckland|michel delving|great smials|brandy hall|longbottom|budgeford|middle-earth)\b/i.test(pl || '');
    const mapsUrl = (pl) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(pl)}`;
    const uniqueRealPlaces = [];
    for (const ev of story.timeline) {
      const pl = (ev.place || '').trim();
      if (pl && !isFictionalPlace(pl) && !uniqueRealPlaces.includes(pl)) {
        uniqueRealPlaces.push(pl);
      }
    }
    const journeyLink = uniqueRealPlaces.length >= 2
      ? `<a class="map-pin-link" href="https://www.google.com/maps/dir/${uniqueRealPlaces.slice(0, 8).map(p => encodeURIComponent(p)).join('/')}" target="_blank" rel="noopener noreferrer" title="Open chronological life journey route in Google Maps">Journey Map (${Math.min(8, uniqueRealPlaces.length)}) ↗</a>`
      : '';

    html += `<div class="insp-section">
      <div class="insp-section-head">
        <h3>Chronological Timeline (${story.timeline.length})</h3>
        ${journeyLink}
      </div>
      <ul class="timeline-list">
        ${story.timeline.map(ev => {
          const pl = (ev.place || '').trim();
          const showMap = Boolean(pl) && !isFictionalPlace(pl);
          const metaText = [ev.detail, ev.place].filter(Boolean).join(' · ');
          return `<li class="timeline-item">
          <div class="tl-head">
            <span class="tl-label">${escHtml(ev.label)}</span>
            ${ev.date ? `<span class="tl-date">${escHtml(ev.date)}</span>` : ''}
          </div>
          ${metaText ? `<div class="tl-place-row">
            <div class="tl-meta">${escHtml(metaText)}</div>
            ${showMap ? `<a class="map-pin-link" href="${mapsUrl(pl)}" target="_blank" rel="noopener noreferrer" title="Open address in Google Maps">Map ↗</a>` : ''}
          </div>` : ''}
        </li>`;
        }).join('')}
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

  els.inspectorBody.innerHTML = html;
  els.inspectorBody.dataset.plainText = story.plainText;
  els.inspector.classList.remove('hidden');
  syncBackdrop();
  requestAnimationFrame(() => ensureNodeVisible(personId));
}

function attachLocalPhotoToSelected(file) {
  if (!file || !state.selectedId || !state.tree) return;
  const person = state.tree.individuals.get(state.selectedId);
  if (!person) return;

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
      const sy = (img.height - minSide) / 2;
      ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
      person.photoDataUrl = canvas.toDataURL('image/jpeg', 0.86);
      renderDiagram(true);
      openInspector(person.id);
      showToast(`Attached local portrait for ${displayName(person, state.maskLiving)}!`);
    };
    img.src = String(reader.result || '');
  };
  reader.readAsDataURL(file);
}

/* ---------- Navigation & Centering ---------- */
function centerTreeOn(personId, recordHistory = true) {
  if (!state.tree?.individuals.has(personId)) return;
  if (recordHistory && state.rootId && state.rootId !== personId) {
    state.history.push(state.rootId);
    if (state.history.length > 20) state.history.shift();
  }
  state.rootId = personId;
  state.healthCache = auditTreeHealth(state.tree, state.rootId, state.maskLiving);
  els.healthScoreChip.textContent = state.healthCache.score;
  els.healthMenuScore.textContent = `${state.healthCache.score}/10`;
  renderAndFocus(true);
}

/* ---------- Modals (Tree Health, Kinship, Origins, Privacy) ---------- */
function openModal(title, subtitle, bodyHtml) {
  closeDropdowns();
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
  els.healthScoreChip.textContent = audit.score;
  els.healthMenuScore.textContent = `${audit.score}/10`;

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
          <label class="section-label" for="kin-a">Person A</label>
          <select id="kin-a" class="studio-input" style="margin-top:6px">${optsHtml(defaultA)}</select>
        </div>
        <div>
          <label class="section-label" for="kin-b">Person B</label>
          <select id="kin-b" class="studio-input" style="margin-top:6px">${optsHtml(defaultB)}</select>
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
        <strong>Your family tree file never leaves your computer.</strong> When you open or drag-and-drop a <code>.ged</code> file or attach a local portrait photo, the browser reads and renders everything strictly inside local memory.
      </p>
      <ul class="source-list" style="font-size:13px;gap:8px;margin-top:4px">
        <li><strong>Zero backend servers:</strong> Static client-side studio — there is no server to receive, log, or store uploads.</li>
        <li><strong>Zero analytics or trackers:</strong> No cookies, no telemetry, no third-party scripts inspecting your tree.</li>
        <li><strong>Works offline:</strong> Once loaded (or opened via the offline HTML bundle), you can disconnect Wi-Fi completely.</li>
        <li><strong>Verify it yourself:</strong> Open DevTools → <em>Network</em> while dropping a <code>.ged</code> file — zero outbound requests occur.</li>
        <li><strong>Living-person protection:</strong> Flip <em>Mask living people</em> in the Style menu before exporting posters.</li>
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
    els.searchResults.innerHTML = `<div style="padding:12px;color:var(--ink-muted);font-size:12.5px">No matches for "${escHtml(query)}"</div>`;
  } else {
    els.searchResults.innerHTML = searchMatches.map((p, idx) => {
      const life = formatLifespan(p, state.maskLiving);
      const pl = p.birth?.place || '';
      const flag = p.origin.countryCode ? renderInlineFlagHtml(p.origin.countryCode, 18, 12) : '';
      const avBg = p.sex === 'F' ? 'rgba(159,84,86,0.14)' : 'rgba(45,90,112,0.14)';
      const avFg = p.sex === 'F' ? '#9F5456' : '#2D5A70';
      return `<button class="search-item ${idx === 0 ? 'active' : ''}" type="button" role="option" data-search-id="${escHtml(p.id)}">
        <span class="search-avatar" style="background:${avBg};color:${avFg}">${escHtml(getInitials(p))}</span>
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
  els.searchResults.classList.add('hidden');
  els.searchInput.value = '';
  els.searchIsland.classList.remove('mobile-open');

  if (centerTree) {
    centerTreeOn(personId, true);
  }
  openInspector(personId);
}

/* ---------- Wire All Events ---------- */
function bindEvents() {
  // File open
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
    setStylePanelOpen(false);
    showToast('Reloaded the Shire Demo Tree.');
  });

  // History back button
  els.historyBackBtn.addEventListener('click', () => {
    const prev = state.history.pop();
    if (prev && state.tree?.individuals.has(prev)) {
      centerTreeOn(prev, false);
    }
    updateBreadcrumbs();
  });

  // Drag & drop anywhere in window (.ged OR theme .json)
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

  // Mobile search expand/collapse
  els.mobileSearchBtn.addEventListener('click', () => {
    closeDropdowns();
    els.searchIsland.classList.add('mobile-open');
    setTimeout(() => els.searchInput.focus(), 40);
  });
  els.closeMobileSearchBtn.addEventListener('click', () => {
    els.searchIsland.classList.remove('mobile-open');
    els.searchResults.classList.add('hidden');
    els.searchInput.value = '';
  });

  // View tabs (preserves per-view generation depths!)
  els.viewTabs.forEach(tab => {
    tab.addEventListener('click', () => {
      state.view = tab.dataset.view;
      els.viewTabs.forEach(t => {
        const active = t === tab;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', String(active));
      });
      renderAndFocus(true);
    });
  });

  // Dock quick generation stepper
  els.dockGenMinus.addEventListener('click', () => {
    setCurrentGen(currentGen() - 1);
    renderAndFocus(true);
  });
  els.dockGenPlus.addEventListener('click', () => {
    setCurrentGen(currentGen() + 1);
    renderAndFocus(true);
  });

  // Style Studio popover / mobile bottom sheet
  els.toggleStyleBtn.addEventListener('click', e => {
    e.stopPropagation();
    const isClosed = els.stylePanel.classList.contains('hidden');
    setStylePanelOpen(isClosed);
  });
  els.closeStyleBtn.addEventListener('click', () => setStylePanelOpen(false));
  els.sheetBackdrop.addEventListener('click', () => {
    setStylePanelOpen(false);
    closeInspector(true);
  });

  // Generations slider
  els.genSlider.addEventListener('input', () => {
    setCurrentGen(parseInt(els.genSlider.value, 10));
    renderAndFocus(true);
  });

  // Fan angle
  els.fanAngleBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      state.fanAngle = parseInt(btn.dataset.angle, 10);
      els.fanAngleBtns.forEach(b => b.classList.toggle('active', b === btn));
      renderAndFocus(true);
    });
  });

  // Connector style (Curved vs Classic Bracket)
  els.lineStyleBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      state.lineStyle = btn.dataset.line;
      els.lineStyleBtns.forEach(b => b.classList.toggle('active', b === btn));
      renderDiagram(true);
    });
  });

  // Built-in & Saved Themes delegation
  const onThemePick = (e) => {
    const btn = e.target.closest('.theme-card');
    if (!btn) return;
    if (btn.dataset.custom === 'true') {
      const found = state.savedThemes.find(t => t.id === btn.dataset.theme);
      if (found) {
        state.customTheme = found;
        applyBodyTheme();
        syncThemeSelectionUI();
        renderDiagram(true);
      }
    } else {
      state.theme = btn.dataset.theme;
      state.customTheme = null;
      applyBodyTheme();
      syncThemeSelectionUI();
      renderDiagram(true);
    }
  };
  els.themePicker.addEventListener('click', onThemePick);
  els.customThemesList.addEventListener('click', onThemePick);

  // Interactive Custom Theme Builder
  els.toggleThemeBuilderBtn.addEventListener('click', () => {
    const opening = els.themeBuilder.classList.toggle('hidden') === false;
    els.toggleThemeBuilderBtn.textContent = opening ? 'Done' : '+ Design Theme';
    if (opening) seedBuilderFromCurrentTheme();
  });

  const livePreviewCustomTheme = () => {
    state.customTheme = readThemeBuilderSpec('custom_draft');
    applyBodyTheme();
    syncThemeSelectionUI();
    renderDiagram(true);
  };
  [els.tbBg, els.tbCard, els.tbAccent, els.tbLine, els.tbMale, els.tbFemale].forEach(inp => {
    inp.addEventListener('input', livePreviewCustomTheme);
  });
  els.tbFontBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      activeBuilderFont = btn.dataset.font;
      els.tbFontBtns.forEach(b => b.classList.toggle('active', b === btn));
      livePreviewCustomTheme();
    });
  });
  els.tbSaveBtn.addEventListener('click', () => {
    const spec = readThemeBuilderSpec(`custom_${Date.now()}`);
    state.savedThemes.push(spec);
    persistSavedThemes();
    state.customTheme = spec;
    renderSavedThemeButtons();
    applyBodyTheme();
    renderDiagram(true);
    els.tbName.value = '';
    els.themeBuilder.classList.add('hidden');
    els.toggleThemeBuilderBtn.textContent = '+ Design Theme';
    showToast(`Saved theme "${spec.name}" locally!`);
  });
  els.tbExportBtn.addEventListener('click', () => {
    const spec = readThemeBuilderSpec(`custom_${Date.now()}`);
    const blob = new Blob([JSON.stringify(spec, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(spec.name || 'theme').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    showToast('Exported theme JSON preset!');
  });

  // Display switches
  const wireSwitch = (el, key, refit = false) => {
    el.addEventListener('change', () => {
      state[key] = el.checked;
      renderDiagram(!refit, refit);
      if (state.selectedId && !els.inspector.classList.contains('hidden')) {
        openInspector(state.selectedId);
      }
    });
  };
  wireSwitch(els.optFlags, 'showFlags');
  wireSwitch(els.optDates, 'showDates');
  wireSwitch(els.optPlaces, 'showPlaces');
  wireSwitch(els.optHeaders, 'showHeaders', true);
  wireSwitch(els.optSources, 'showSources');
  wireSwitch(els.optPosterFrame, 'posterFrame');
  wireSwitch(els.optMaskLiving, 'maskLiving');

  els.optCustomTitle.addEventListener('input', () => {
    state.customTitle = els.optCustomTitle.value;
    renderDiagram(true);
  });

  // Search
  els.searchInput.addEventListener('input', () => runSearch(els.searchInput.value));
  els.searchInput.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      els.searchResults.classList.add('hidden');
      els.searchIsland.classList.remove('mobile-open');
      els.searchInput.blur();
      return;
    }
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
    }
    els.searchResults.querySelectorAll('.search-item').forEach((item, i) => {
      item.classList.toggle('active', i === searchActiveIdx);
    });
  });

  els.searchResults.addEventListener('click', e => {
    const btn = e.target.closest('[data-search-id]');
    if (btn) jumpToPerson(btn.dataset.searchId, true);
  });

  // Insights & Export dropdown toggles
  els.insightsBtn.addEventListener('click', e => {
    e.stopPropagation();
    const opening = els.insightsDropdown.classList.contains('hidden');
    closeDropdowns();
    if (opening) {
      els.insightsDropdown.classList.remove('hidden');
      els.insightsBtn.setAttribute('aria-expanded', 'true');
    }
  });

  els.exportBtn.addEventListener('click', e => {
    e.stopPropagation();
    const opening = els.exportDropdown.classList.contains('hidden');
    closeDropdowns();
    if (opening) {
      els.exportDropdown.classList.remove('hidden');
      els.exportBtn.setAttribute('aria-expanded', 'true');
    }
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('#search-island') && !e.target.closest('#mobile-search-btn')) {
      els.searchResults.classList.add('hidden');
    }
    if (!e.target.closest('#insights-menu-wrap') && !e.target.closest('#export-menu-wrap')) {
      closeDropdowns();
    }
    if (!isMobileViewport() && !els.stylePanel.classList.contains('hidden')) {
      if (!e.target.closest('#style-panel') && !e.target.closest('#toggle-style-btn')) {
        setStylePanelOpen(false);
      }
    }
  });

  // Export actions (ALWAYS render framed print-quality poster with no selection halo!)
  const exportBaseTitle = () => {
    const root = state.tree?.individuals.get(state.rootId);
    return state.customTitle.trim() || `${state.view}-${displayName(root, state.maskLiving)}`;
  };
  const renderFramedPoster = () => renderChart(state.tree, state.rootId, buildRenderOptions(true));

  els.exportSvgBtn.addEventListener('click', () => {
    closeDropdowns();
    const poster = renderFramedPoster();
    exportSvg(poster.svg, exportBaseTitle());
    showToast('Downloaded framed Vector SVG poster!');
  });
  els.exportPngBtn.addEventListener('click', async () => {
    closeDropdowns();
    showToast('Rendering high-res framed PNG locally…');
    try {
      const poster = renderFramedPoster();
      await exportPng(poster.svg, poster.width, poster.height, exportBaseTitle());
      showToast('Downloaded print-ready PNG poster!');
    } catch {
      showToast('PNG export failed — try Vector SVG or Print PDF.');
    }
  });
  els.exportPdfBtn.addEventListener('click', () => {
    closeDropdowns();
    const poster = renderFramedPoster();
    exportPrintPdf(poster.svg, exportBaseTitle());
  });

  // Inspector actions + local portrait upload
  els.closeInspectorBtn.addEventListener('click', () => closeInspector(true));
  els.inspAvatar.addEventListener('click', () => els.personPhotoInput.click());
  els.personPhotoInput.addEventListener('change', e => {
    const f = e.target.files?.[0];
    if (f) attachLocalPhotoToSelected(f);
    e.target.value = '';
  });

  els.inspMakeRootBtn.addEventListener('click', () => {
    if (!state.selectedId) return;
    const id = state.selectedId;
    centerTreeOn(id, true);
    openInspector(id);
    showToast(`Centered tree on ${displayName(state.tree.individuals.get(id), state.maskLiving)}`);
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

  // Multi-Touch Pinch-to-Zoom + 1-Finger Pan + Tap/Double-Click
  const activePointers = new Map();
  let gestureDragged = false;
  let panStart = { x: 0, y: 0, tx: 0, ty: 0 };
  let pinchStart = null;

  function pinchMetrics() {
    const pts = Array.from(activePointers.values());
    const dx = pts[1].x - pts[0].x;
    const dy = pts[1].y - pts[0].y;
    return {
      dist: Math.hypot(dx, dy) || 1,
      midX: (pts[0].x + pts[1].x) / 2,
      midY: (pts[0].y + pts[1].y) / 2,
    };
  }

  els.viewport.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    els.viewport.setPointerCapture(e.pointerId);
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1) {
      gestureDragged = false;
      pinchStart = null;
      panStart = { x: e.clientX, y: e.clientY, tx: state.tx, ty: state.ty };
    } else if (activePointers.size === 2) {
      gestureDragged = true;
      const m = pinchMetrics();
      const rect = els.viewport.getBoundingClientRect();
      pinchStart = {
        dist: m.dist,
        scale: state.scale,
        tx: state.tx,
        ty: state.ty,
        relX: m.midX - rect.left,
        relY: m.midY - rect.top,
      };
    }
  });

  els.viewport.addEventListener('pointermove', e => {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2 && pinchStart) {
      const m = pinchMetrics();
      const rect = els.viewport.getBoundingClientRect();
      const curRelX = m.midX - rect.left;
      const curRelY = m.midY - rect.top;
      const nextScale = Math.max(0.14, Math.min(3.2, pinchStart.scale * (m.dist / pinchStart.dist)));
      const ratio = nextScale / pinchStart.scale;
      state.scale = nextScale;
      state.tx = curRelX - (pinchStart.relX - pinchStart.tx) * ratio;
      state.ty = curRelY - (pinchStart.relY - pinchStart.ty) * ratio;
      applyTransform(false);
    } else if (activePointers.size === 1) {
      const dx = e.clientX - panStart.x;
      const dy = e.clientY - panStart.y;
      if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
        gestureDragged = true;
        els.viewport.classList.add('panning');
        state.tx = panStart.tx + dx;
        state.ty = panStart.ty + dy;
        applyTransform(false);
      }
    }
  });

  const endPointer = e => {
    if (!activePointers.has(e.pointerId)) return;
    const wasSingle = activePointers.size === 1;
    activePointers.delete(e.pointerId);
    try { els.viewport.releasePointerCapture(e.pointerId); } catch {}
    els.viewport.classList.remove('panning');

    if (activePointers.size === 1) {
      // Seamlessly continue 1-finger pan after lifting second finger from pinch
      const [rem] = activePointers.values();
      panStart = { x: rem.x, y: rem.y, tx: state.tx, ty: state.ty };
      pinchStart = null;
      return;
    }

    if (wasSingle && !gestureDragged) {
      const target = document.elementFromPoint(e.clientX, e.clientY);
      const nodeEl = target?.closest?.('[data-person-id]');
      if (nodeEl?.dataset.personId) {
        openInspector(nodeEl.dataset.personId);
      } else if (!isMobileViewport() && !els.inspector.classList.contains('hidden')) {
        // Gentle click on empty canvas clears selection & closes inspector
        closeInspector(true);
      }
    }
  };

  els.viewport.addEventListener('pointerup', endPointer);
  els.viewport.addEventListener('pointercancel', endPointer);

  els.viewport.addEventListener('dblclick', e => {
    const nodeEl = e.target.closest?.('[data-person-id]');
    if (nodeEl?.dataset.personId) {
      jumpToPerson(nodeEl.dataset.personId, true);
      showToast(`Centered tree on ${displayName(state.tree.individuals.get(nodeEl.dataset.personId), state.maskLiving)}`);
    }
  });

  // Wheel & Trackpad Pinch-to-Zoom
  els.viewport.addEventListener('wheel', e => {
    e.preventDefault();
    const intensity = e.ctrlKey ? 0.012 : 0.0022;
    const factor = Math.exp(-e.deltaY * intensity);
    zoomAt(Math.max(0.75, Math.min(1.35, factor)), e.clientX, e.clientY, false);
  }, { passive: false });

  // Camera buttons
  els.zoomInBtn.addEventListener('click', () => zoomAt(1.24, null, null, true));
  els.zoomOutBtn.addEventListener('click', () => zoomAt(1 / 1.24, null, null, true));
  els.zoomFocusBtn.addEventListener('click', () => focusOnRoot(true));
  els.zoomFitBtn.addEventListener('click', () => fitToViewport(true));

  // Keyboard shortcuts
  window.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (isMobileViewport()) els.searchIsland.classList.add('mobile-open');
      els.searchInput.focus();
      return;
    }
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === '+' || e.key === '=') zoomAt(1.22, null, null, true);
    else if (e.key === '-') zoomAt(1 / 1.22, null, null, true);
    else if (e.key === '0') fitToViewport(true);
    else if (e.key.toLowerCase() === 'r') focusOnRoot(true);
    else if (e.key === '/') { e.preventDefault(); els.searchInput.focus(); }
    else if (e.key === 'Escape') {
      closeModal();
      closeDropdowns();
      setStylePanelOpen(false);
    }
  });

  window.addEventListener('resize', () => {
    syncBackdrop();
  });
}

/* ---------- Boot ---------- */
loadSavedThemes();
applyBodyTheme();
bindEvents();
loadGedcomText(SHIRE_DEMO_GEDCOM, 'The Shire — Baggins & Took Lineage', true);
