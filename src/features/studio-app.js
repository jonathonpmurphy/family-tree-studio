/**
 * studio-app.js — Modular v3 Interactive Controller for Family Tree Studio.
 * Loads canonical file-backed vaults (./vaults/shire-demo/, local .ged files, or public vault URLs)
 * through VaultRegistry + vault-loader.js, and orchestrates:
 * - Full-bleed infinite canvas with smart readable camera framing & multi-touch pinch-zoom
 * - Live Time Machine Year Scrubber bar on canvas
 * - Rich Person Inspector (watercolor/local portraits, At-Your-Age Mirror, Pets, Works,
 *   Heirlooms, DNA Summary, Maps + Street View, Ancestry.com deep links, + Add Memory/Fact/Pet)
 * - Modular Feature Modals: Animated Trip Replay, Multi-Person Story Timeline,
 *   Family Utilities (vCard/ICS/Contacts Auditor/EXIF/Photo Book), Multi-Tree Switcher,
 *   Private Vault Wizard, Draft Basket & Merged .GED Compiler, Tree Health, Kinship, Origins & Veterans.
 */

import {
  getParentPair,
  getSpousesAndChildren,
  getStepChildrenForPerson,
  getStepParentsForPerson,
  getHalfSiblingsForPerson,
  getStepSiblingsForPerson,
  getSiblings,
  displayName,
  formatLifespan,
} from '../core/gedcom-parser.js';
import {
  generateLifeStory,
  auditTreeHealth,
  computeTimeMachineSnapshot,
  computeAtYourAgeMirror,
  computeAgeAtDate,
  buildTripFromPerson,
} from '../core/analytics.js';
import { renderInlineFlagHtml } from '../core/places.js';
import {
  matchCompanionMediaFiles,
  isLikelyDocumentScan,
  isSupportedBrowserImage,
  buildPersonLightboxSlides,
} from '../core/media-matcher.js';
import { renderChart, THEMES, CREST_PACKS, buildCustomTheme, buildFaviconDataUrl } from '../renderers/chart-renderer.js';
import { ensureMapLibreLoaded, mountMigrationMapLibre } from '../renderers/live-map-engine.js';
import { exportSvg, exportPng, exportPrintPdf, exportArchivalWallPoster } from '../renderers/exporter.js';
import { VaultRegistry, DEFAULT_DEMO_VAULT_URL, isDemoVaultEntry } from '../providers/vault-registry.js';
import { loadWorkspaceSessionMeta } from '../providers/local-vault-cache.js';
import { CloudBridgeClient } from '../providers/cloud-bridge-client.js';
import { isFictionalPlace, isNonGeographicPlace, buildPlaceMapLinks, buildResearchLinks, getWorkLinks, isMediaCreditKind } from '../integrations/family-utilities.js';
import {
  NAME_LABEL_MODES,
  getNameRecordLabel,
  loadUserPreferences,
  saveUserPreferences,
  parseStudioShareUrl,
  resolveEffectivePreferences,
} from '../core/share-link.js';
import { renderTripReplayModal } from './trip-replay.js';
import { renderGroupTimelineModal } from './group-timeline.js';
import { renderUtilitiesModal } from './utilities-modal.js';
import { renderEventsModal } from './events-modal.js';
import { renderQuestsAndOnThisDayModal, launchHeirloomTheater } from './magic-modes.js';
import { renderQrShareModal, renderMultiTreePromptModal } from './qr-share-modal.js';
import { renderIntegrationsModal } from './integrations-modal.js';
import { renderMedicalHistoryModal } from './medical-modal.js';
import {
  openPersonEditorModal,
  openSheetImporterModal,
  openAncestrySyncModal,
} from './person-editor-modal.js';
import { openUnifiedNewTreeModal } from './new-tree-modal.js';
import {
  importSheetToGedcom,
  importPetsSheetToSidecar,
  parseXlsxWorkbookTabs,
  cleanImportedSheetTitle,
  isPetsCsvTable,
} from '../core/sheet-importer.js';
import { extractZipEntries } from '../core/abbu-parser.js';
import {
  openFamilyShowcaseModal,
  openFamilyPulseModal,
  getWorkYouTubeId,
} from './showcase-modal.js';
import { enhancePersonSelect } from './person-picker.js';
import { computeKinshipPath, computeLifeOverlap } from '../core/kinship-path.js';
import { renderPhotoWallInto } from './photo-wall.js';
import { buildFamilyPulse } from '../core/family-pulse.js';
import { isFictionalShireTree, getHistoricalContextForSpan, getHistoricalContextForYear } from '../core/historical-context.js';
import { buildOfflineVaultZip } from '../core/zip-exporter.js';
import {
  initFirebaseFromServer,
  refreshFirebaseIdToken,
  onFirebaseUserChange,
  getFirebaseAuthState,
  signInWithFirebaseGoogle,
  signOutFirebase,
  renderGoogleBrandButtonHtml,
} from '../integrations/google-workspace.js';
import { geocodePlace, haversineMiles, computeGeoBounds, projectLatLng } from '../core/geo-atlas.js';
import {
  renderTreeSwitcherModal,
  renderBranchVaultWizard,
  renderDraftBasketModal,
  renderAddContributionModal,
} from './vault-modals.js';
import { resolvePortraitPermission } from '../core/portrait-policy.js';
import {
  showTreeHealthModal,
  showKinshipModal,
  showOriginsModal,
  showVeteransAndEchoesModal,
  showPrivacyModal,
} from './insights-modals.js';
import {
  createGuidedTourController,
  shouldAutoStartTour,
  saveLocalTourState,
} from './onboarding-tour.js';
import { renderSettingsModal, resolveVaultRole } from './settings-modal.js';
import {
  resolveChartOrientation,
  toggleOrientationMode,
  orientationDisplayLabel,
  AUTO_ROTATE_MAX_VERTICAL_GENS,
} from '../core/chart-orientation.js';
import { installFeedbackErrorCapture } from '../core/feedback-capture.js';
import { openFeedbackModal } from './feedback-modal.js';

installFeedbackErrorCapture();

const IS_MOBILE_INIT = typeof window !== 'undefined' && window.innerWidth <= 768;
const CUSTOM_THEMES_KEY = 'fts_custom_themes_v1';
const GEO_HELPERS = { geocodePlace, haversineMiles, computeGeoBounds, projectLatLng };

const VIEW_BOUNDS = {
  pedigree: { min: 2, max: 6 },
  fan: { min: 3, max: 8 },
  hourglass: { min: 2, max: 4 },
  descendants: { min: 1, max: 6 },
  map: { min: 2, max: 6 },
  timeline: { min: 2, max: 5 },
  bowtie: { min: 2, max: 4 },
  constellation: { min: 2, max: 4 },
  photos: { min: 2, max: 4 },
};

const MORE_VIEW_LABELS = {
  timeline: 'Timeline',
  bowtie: 'Bowtie',
  constellation: 'Family',
  photos: 'Photos',
};

const registry = new VaultRegistry();
const bridgeClient = new CloudBridgeClient();
bridgeClient.setTokenRefresher(() => refreshFirebaseIdToken(true));

const state = {
  tree: null,
  rootId: null,
  selectedId: null,
  history: [],
  view: 'pedigree',
  viewGens: IS_MOBILE_INIT
    ? { pedigree: 2, fan: 3, hourglass: 2, descendants: 2, map: 3, timeline: 3, bowtie: 2, constellation: 3, photos: 3 }
    : { pedigree: 3, fan: 4, hourglass: 2, descendants: 3, map: 4, timeline: 3, bowtie: 3, constellation: 3, photos: 3 },
  fanAngle: 240,
  lineStyle: 'curved',
  colorLens: 'branch',
  photoWallFilter: 'all',
  photoWallQuery: '',
  orientationMode: 'auto',
  autoRotateDeep: true,
  theme: 'parchment',
  crestPack: 'shire',
  faviconMode: 'auto',
  customFaviconDataUrl: '',
  customTheme: null,
  savedThemes: [],
  showFlags: true,
  showDates: true,
  showPlaces: true,
  showHeaders: true,
  showSources: false,
  showPets: true,
  showStepChildren: true,
  showNicknames: true,
  nameLabelMode: 'birth',
  posterFrame: false,
  maskLiving: false,
  customTitle: '',
  hiddenVaultIds: [],
  selfPersonByVault: {},
  tourWelcomeVersion: 0,
  tourSigninVersion: 0,
  timeMachineActive: false,
  timeMachineYear: 1401,
  timeMachineMin: 1140,
  timeMachineMax: 1490,
  timeMachineSnap: null,
  highlightPathIds: null,
  highlightPathLabel: '',
  showWorldHistory: false,
  pulseDismissedVaults: new Set(),
  mapFilters: {
    locationMode: 'birth',
    scope: 'all',
    scopePersonId: null,
    groupBy: 'cities',
    era: 'all',
    showFlows: true,
    shireRegion: 'all',
    questOverlay: 'both',
  },
  lastRender: { svg: '', width: 1200, height: 800, focusPoint: { x: 600, y: 400 }, nodePositions: {} },
  healthCache: null,
  tx: 0,
  ty: 0,
  scale: 1,
};

const els = {
  appFavicon: document.getElementById('app-favicon'),
  appAppleIcon: document.getElementById('app-apple-icon'),
  brandSwitcherBtn: document.getElementById('brand-switcher-btn'),
  brandEmblemWrap: document.querySelector('.brand-emblem'),
  brandEmblemSvg: document.getElementById('brand-emblem-svg'),
  treeMetaSub: document.getElementById('tree-meta-sub'),
  privacyBadgeBtn: document.getElementById('privacy-badge-btn'),

  searchIsland: document.getElementById('search-island'),
  searchInput: document.getElementById('person-search'),
  searchResults: document.getElementById('search-results'),
  mobileSearchBtn: document.getElementById('mobile-search-btn'),
  closeMobileSearchBtn: document.getElementById('close-mobile-search-btn'),

  gedFileInput: document.getElementById('ged-file-input'),
  mediaFolderInput: document.getElementById('media-folder-input'),
  openGedBtn: document.getElementById('open-ged-btn'),
  mediaMatchPill: document.getElementById('media-match-pill'),
  mediaMatchText: document.getElementById('media-match-text'),
  mediaMatchBtn: document.getElementById('media-match-btn'),
  mediaMatchDismiss: document.getElementById('media-match-dismiss'),
  bannerUploadBtn: document.getElementById('banner-upload-btn'),
  bannerTripBtn: document.getElementById('banner-trip-btn'),
  dismissBannerBtn: document.getElementById('dismiss-banner-btn'),
  demoBanner: document.getElementById('demo-banner'),
  loadDemoBtn: document.getElementById('load-demo-btn'),

  insightsBtn: document.getElementById('insights-btn'),
  insightsDropdown: document.getElementById('insights-dropdown'),
  healthScoreChip: document.getElementById('health-score-chip'),
  healthMenuScore: document.getElementById('health-menu-score'),
  draftCountPill: document.getElementById('draft-count-pill'),
  openPulseBtn: document.getElementById('open-pulse-btn'),
  openShowcaseBtn: document.getElementById('open-showcase-btn'),
  openTripsBtn: document.getElementById('open-trips-btn'),
  openGroupTimelineBtn: document.getElementById('open-group-timeline-btn'),
  toggleTimeMachineBtn: document.getElementById('toggle-time-machine-btn'),
  openTheaterBtn: document.getElementById('open-theater-btn'),
  openHealthBtn: document.getElementById('open-health-btn'),
  openMedicalBtn: document.getElementById('open-medical-btn'),
  openKinshipBtn: document.getElementById('open-kinship-btn'),
  openOriginsBtn: document.getElementById('open-origins-btn'),
  openVeteransBtn: document.getElementById('open-veterans-btn'),
  openQuestsBtn: document.getElementById('open-quests-btn'),
  openSheetImportBtn: document.getElementById('open-sheet-import-btn'),
  openAncestrySyncBtn: document.getElementById('open-ancestry-sync-btn'),
  openOfflineZipBtn: document.getElementById('open-offline-zip-btn'),
  openIntegrationsBtn: document.getElementById('open-integrations-btn'),
  openAccountBtn: document.getElementById('open-account-btn'),
  openFeedbackBtn: document.getElementById('open-feedback-btn'),
  openFeedbackMenuBtn: document.getElementById('open-feedback-menu-btn'),
  modalFeedbackBtn: document.getElementById('modal-feedback-btn'),
  openSettingsBtn: document.getElementById('open-settings-btn'),
  accountBtnLabel: document.getElementById('account-btn-label'),
  openQrShareBtn: document.getElementById('open-qr-share-btn'),
  openEventsBtn: document.getElementById('open-events-btn'),
  openUtilitiesBtn: document.getElementById('open-utilities-btn'),
  openDraftsBtn: document.getElementById('open-drafts-btn'),
  openVaultsBtn: document.getElementById('open-vaults-btn'),
  openTourBtn: document.getElementById('open-tour-btn'),

  exportBtn: document.getElementById('export-btn'),
  exportDropdown: document.getElementById('export-dropdown'),
  exportPosterBtn: document.getElementById('export-poster-btn'),
  exportZipBtn: document.getElementById('export-zip-btn'),
  exportSvgBtn: document.getElementById('export-svg-btn'),
  exportPngBtn: document.getElementById('export-png-btn'),
  exportPdfBtn: document.getElementById('export-pdf-btn'),

  breadcrumbPill: document.getElementById('breadcrumb-pill'),
  kinshipPathPill: document.getElementById('kinship-path-pill'),
  kinshipPathText: document.getElementById('kinship-path-text'),
  kinshipPathClear: document.getElementById('kinship-path-clear'),
  pulseBannerPill: document.getElementById('pulse-banner-pill'),
  pulseBannerOpen: document.getElementById('pulse-banner-open'),
  pulseBannerDismiss: document.getElementById('pulse-banner-dismiss'),
  vaultLayersPill: document.getElementById('vault-layers-pill'),
  historyBackBtn: document.getElementById('history-back-btn'),
  focusChipName: document.getElementById('focus-chip-name'),

  tmBar: document.getElementById('time-machine-bar'),
  tmPlayBtn: document.getElementById('tm-play-btn'),
  tmYearLabel: document.getElementById('tm-year-label'),
  tmAliveLabel: document.getElementById('tm-alive-label'),
  tmHistoryLabel: document.getElementById('tm-history-label'),
  tmSlider: document.getElementById('tm-year-slider'),
  tmCloseBtn: document.getElementById('tm-close-btn'),

  viewTabs: document.querySelectorAll('.view-tab[data-view]'),
  moreViewsBtn: document.getElementById('more-views-btn'),
  moreViewsLabel: document.getElementById('more-views-label'),
  moreViewsMenu: document.getElementById('more-views-menu'),
  moreViewItems: document.querySelectorAll('.more-view-item[data-view]'),
  dockGenMinus: document.getElementById('dock-gen-minus'),
  dockGenPlus: document.getElementById('dock-gen-plus'),
  dockGenLabel: document.getElementById('dock-gen-label'),
  hudGenMobile: document.getElementById('hud-gen-mobile'),
  mobileGenMinus: document.getElementById('mobile-gen-minus'),
  mobileGenPlus: document.getElementById('mobile-gen-plus'),
  mobileGenLabel: document.getElementById('mobile-gen-label'),
  quickPetsToggleBtn: document.getElementById('quick-pets-toggle-btn'),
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
  crestBtns: document.querySelectorAll('#crest-pack-group .seg-btn'),
  faviconModeSelect: document.getElementById('favicon-mode-select'),
  customFaviconInput: document.getElementById('custom-favicon-input'),
  uploadFaviconBtn: document.getElementById('upload-favicon-btn'),

  genSlider: document.getElementById('gen-slider'),
  genValueLabel: document.getElementById('gen-value-label'),
  genMinTick: document.getElementById('gen-min-tick'),
  genMaxTick: document.getElementById('gen-max-tick'),
  fanAngleGroup: document.getElementById('fan-angle-group'),
  fanAngleBtns: document.querySelectorAll('#fan-angle-group .seg-btn'),
  connectorStyleGroup: document.getElementById('connector-style-group'),
  lineStyleBtns: document.querySelectorAll('#connector-style-group .seg-btn'),
  colorLensBtns: document.querySelectorAll('#color-lens-group .seg-btn'),
  orientationGroup: document.getElementById('orientation-group'),
  orientationBtns: document.querySelectorAll('#orientation-mode-group .seg-btn'),
  optAutoRotate: document.getElementById('opt-auto-rotate'),

  optFlags: document.getElementById('opt-flags'),
  optDates: document.getElementById('opt-dates'),
  optPlaces: document.getElementById('opt-places'),
  optHeaders: document.getElementById('opt-headers'),
  optHeadersRow: document.getElementById('opt-headers-row'),
  optSources: document.getElementById('opt-sources'),
  optPets: document.getElementById('opt-pets'),
  optStepChildren: document.getElementById('opt-step-children'),
  optNicknames: document.getElementById('opt-nicknames'),
  optPosterFrame: document.getElementById('opt-poster-frame'),
  optMaskLiving: document.getElementById('opt-mask-living'),
  optCustomTitle: document.getElementById('opt-custom-title'),

  stage: document.getElementById('canvas-stage'),
  viewport: document.getElementById('svg-viewport'),
  transformLayer: document.getElementById('svg-transform-layer'),
  liveMapLayer: document.getElementById('live-map-layer'),
  photoWallLayer: document.getElementById('photo-wall-layer'),
  hudZoom: document.querySelector('.hud-zoom'),
  zoomInBtn: document.getElementById('zoom-in-btn'),
  zoomOutBtn: document.getElementById('zoom-out-btn'),
  rotateSep: document.getElementById('rotate-sep'),
  rotateTreeBtn: document.getElementById('rotate-tree-btn'),
  rotateAxisBadge: document.getElementById('rotate-axis-badge'),
  zoomFocusBtn: document.getElementById('zoom-focus-btn'),
  zoomFitBtn: document.getElementById('zoom-fit-btn'),
  zoomPctLabel: document.getElementById('zoom-pct-label'),

  inspector: document.getElementById('inspector-drawer'),
  closeInspectorBtn: document.getElementById('close-inspector-btn'),
  personPhotoInput: document.getElementById('person-photo-input'),
  inspAvatar: document.getElementById('insp-avatar'),
  inspFlagWrap: document.getElementById('insp-flag-wrap'),
  inspName: document.getElementById('insp-name'),
  inspAkaLine: document.getElementById('insp-aka-line'),
  inspLifespan: document.getElementById('insp-lifespan'),
  inspMakeRootBtn: document.getElementById('insp-make-root-btn'),
  inspAddPersonBtn: document.getElementById('insp-add-person-btn'),
  inspEditPersonBtn: document.getElementById('insp-edit-person-btn'),
  inspAddContribBtn: document.getElementById('insp-add-contrib-btn'),
  inspBranchTreeBtn: document.getElementById('insp-branch-tree-btn'),
  inspMedicalBtn: document.getElementById('insp-medical-btn'),
  inspCopyStoryBtn: document.getElementById('insp-copy-story-btn'),
  inspectorBody: document.getElementById('inspector-body'),

  dropOverlay: document.getElementById('drop-overlay'),
  modalBackdrop: document.getElementById('modal-backdrop'),
  modalTitle: document.getElementById('modal-title'),
  modalSubtitle: document.getElementById('modal-subtitle'),
  modalBody: document.getElementById('modal-body'),
  closeModalBtn: document.getElementById('close-modal-btn'),
  mediaLightbox: document.getElementById('media-lightbox'),
  lightboxTitle: document.getElementById('lightbox-title'),
  lightboxCounter: document.getElementById('lightbox-counter'),
  lightboxSubtitle: document.getElementById('lightbox-subtitle'),
  lightboxTagBtn: document.getElementById('lightbox-tag-btn'),
  lightboxTagBar: document.getElementById('lightbox-tag-bar'),
  lightboxStage: document.getElementById('lightbox-stage'),
  lightboxPrevBtn: document.getElementById('lightbox-prev-btn'),
  lightboxNextBtn: document.getElementById('lightbox-next-btn'),
  lightboxLoading: document.getElementById('lightbox-loading'),
  lightboxFallback: document.getElementById('lightbox-fallback'),
  lightboxImgWrap: document.getElementById('lightbox-img-wrap'),
  lightboxImg: document.getElementById('lightbox-img'),
  lightboxTagsLayer: document.getElementById('lightbox-tags-layer'),
  lightboxStrip: document.getElementById('lightbox-strip'),
  lightboxSetPortraitBtn: document.getElementById('lightbox-set-portrait-btn'),
  lightboxChangePhotoBtn: document.getElementById('lightbox-change-photo-btn'),
  lightboxCloseBtn: document.getElementById('lightbox-close-btn'),
  vaultGateOverlay: document.getElementById('vault-gate-overlay'),
  vaultGateTitle: document.getElementById('vault-gate-title'),
  vaultGateSubtitle: document.getElementById('vault-gate-subtitle'),
  vaultGateStatus: document.getElementById('vault-gate-status'),
  vaultGateActions: document.getElementById('vault-gate-actions'),
  vaultGateOpenGed: document.getElementById('vault-gate-open-ged'),
  vaultGateDemoBtn: document.getElementById('vault-gate-demo-btn'),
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
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 3200);
}

/* ---------- Crest Pack & Custom Theme Persistence ---------- */
let activeBuilderFont = 'editorial';

function syncFaviconAndBrand() {
  const activeVault = registry.getActive();
  const vaultFavicon = activeVault?.faviconDataUrl || state.tree?.meta?.faviconDataUrl || '';
  const mode = state.faviconMode || 'auto';

  let favUrl = '';
  let customBrandImg = '';

  if (mode === 'custom' && state.customFaviconDataUrl) {
    favUrl = state.customFaviconDataUrl;
    customBrandImg = state.customFaviconDataUrl;
  } else if (mode === 'auto' && vaultFavicon) {
    favUrl = vaultFavicon;
    customBrandImg = vaultFavicon;
  } else {
    const crestKey = (mode !== 'auto' && CREST_PACKS[mode]) ? mode : (state.crestPack || 'classic');
    favUrl = buildFaviconDataUrl({ crestPack: crestKey });
  }

  if (els.appFavicon && favUrl) {
    els.appFavicon.href = favUrl;
    els.appFavicon.type = favUrl.startsWith('data:image/png') ? 'image/png' : 'image/svg+xml';
  }
  if (els.appAppleIcon && favUrl) els.appAppleIcon.href = favUrl;
  if (els.faviconModeSelect && els.faviconModeSelect.value !== mode) {
    els.faviconModeSelect.value = mode;
  }

  if (els.brandEmblemWrap) {
    const existingImg = els.brandEmblemWrap.querySelector('img.brand-custom-crest');
    if (customBrandImg) {
      if (els.brandEmblemSvg) els.brandEmblemSvg.style.display = 'none';
      if (existingImg) {
        existingImg.src = customBrandImg;
      } else {
        const im = document.createElement('img');
        im.className = 'brand-custom-crest';
        im.alt = '';
        im.src = customBrandImg;
        els.brandEmblemWrap.appendChild(im);
      }
    } else {
      if (existingImg) existingImg.remove();
      if (els.brandEmblemSvg) els.brandEmblemSvg.style.display = '';
    }
  }
}

function applyCrestPack(packId) {
  const pack = CREST_PACKS[packId] || CREST_PACKS.classic;
  state.crestPack = pack.id;
  if (els.brandEmblemSvg) els.brandEmblemSvg.innerHTML = pack.svg;
  els.crestBtns.forEach(b => b.classList.toggle('active', b.dataset.crest === pack.id));
  syncFaviconAndBrand();
}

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

function isCurrentThemeDark() {
  if (state.customTheme) return Boolean(buildCustomTheme(state.customTheme).isDark);
  return state.theme === 'emerald' || state.theme === 'midnight';
}

function applyBodyTheme() {
  if (state.customTheme) {
    const built = buildCustomTheme(state.customTheme);
    const resolved = built.isDark ? 'emerald' : 'parchment';
    document.body.dataset.theme = resolved;
    document.documentElement.dataset.theme = resolved;
    document.body.style.setProperty('--canvas-bg-a', built.bg);
    document.body.style.setProperty('--canvas-bg-b', built.bg);
  } else {
    document.body.style.removeProperty('--canvas-bg-a');
    document.body.style.removeProperty('--canvas-bg-b');
    document.body.dataset.theme = state.theme;
    document.documentElement.dataset.theme = state.theme;
  }
  activeLiveMap?.updateTheme(isCurrentThemeDark());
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

/* ---------- Draft Badge & Time Machine ---------- */
function syncDraftBadge() {
  const count = registry.getDraftCount();
  if (els.draftCountPill) {
    els.draftCountPill.textContent = String(count);
    els.draftCountPill.classList.toggle('hidden', count === 0);
  }
}

let tmTimer = null;
function stopTimeMachinePlay() {
  if (tmTimer) {
    clearInterval(tmTimer);
    tmTimer = null;
  }
  if (els.tmPlayBtn) els.tmPlayBtn.textContent = '▶';
}

function computeTreeYearRange(tree) {
  const years = [];
  for (const p of tree.list) {
    if (p.birth?.date?.year) years.push(p.birth.date.year);
    if (p.death?.date?.year) years.push(p.death.date.year);
  }
  const isShire = tree.list.some(p => p.origin?.countryCode === 'SHIRE');
  if (isShire) {
    return { min: 1160, max: 1485, initial: 1401 };
  }
  if (years.length === 0) return { min: 1900, max: new Date().getFullYear(), initial: 1950 };
  years.sort((a, b) => a - b);
  const min = Math.max(1600, years[Math.floor(years.length * 0.05)] || years[0]);
  const max = Math.min(new Date().getFullYear(), Math.max(years[years.length - 1], new Date().getFullYear()));
  const initial = Math.max(min, Math.min(max, 1950));
  return { min, max, initial };
}

function updateTimeMachineUi() {
  if (!state.timeMachineActive || !state.tree) {
    els.tmBar?.classList.add('hidden');
    state.timeMachineSnap = null;
    return;
  }
  state.timeMachineSnap = computeTimeMachineSnapshot(state.tree, state.timeMachineYear);
  const isShire = state.tree.list.some(p => p.origin?.countryCode === 'SHIRE');
  els.tmBar.classList.remove('hidden');
  els.tmSlider.min = String(state.timeMachineMin);
  els.tmSlider.max = String(state.timeMachineMax);
  els.tmSlider.value = String(state.timeMachineYear);
  els.tmYearLabel.textContent = isShire ? `S.R. ${state.timeMachineYear}` : String(state.timeMachineYear);
  els.tmAliveLabel.textContent = `${state.timeMachineSnap.aliveCount.toLocaleString()} alive`;
  if (els.tmHistoryLabel) {
    const hist = getHistoricalContextForYear(state.timeMachineYear, { isShire: isShire || isFictionalShireTree(state.tree) });
    if (hist) {
      els.tmHistoryLabel.textContent = `🌍 ${hist.displayYear || hist.year}: ${hist.title}`;
      els.tmHistoryLabel.classList.remove('hidden');
    } else {
      els.tmHistoryLabel.textContent = '';
      els.tmHistoryLabel.classList.add('hidden');
    }
  }
}

function setKinshipPathHighlight(pathIds = null, label = '') {
  if (pathIds && pathIds.length > 0) {
    state.highlightPathIds = new Set(pathIds);
    state.highlightPathLabel = label || 'Connection traced';
    if (els.kinshipPathText) els.kinshipPathText.innerHTML = `<strong>${escHtml(state.highlightPathLabel)}</strong>`;
    els.kinshipPathPill?.classList.remove('hidden');
  } else {
    state.highlightPathIds = null;
    state.highlightPathLabel = '';
    els.kinshipPathPill?.classList.add('hidden');
  }
  renderDiagram(true);
}

function updateFamilyPulsePill() {
  if (!els.pulseBannerPill || !state.tree) return;
  const vid = registry.getActive()?.id || state.tree.meta?.vaultId || 'default';
  if (state.pulseDismissedVaults.has(vid) || state.maskLiving) {
    els.pulseBannerPill.classList.add('hidden');
    return;
  }
  const pulse = buildFamilyPulse(state.tree, new Date(), 14);
  if (pulse.totalHighlights === 0) {
    els.pulseBannerPill.classList.add('hidden');
    return;
  }
  const topB = pulse.upcomingBirthdays[0];
  const topA = pulse.upcomingAnniversaries[0];
  const topH = pulse.onThisDay[0];
  let txt = `On This Day (${pulse.totalHighlights})`;
  if (topB?.isToday) txt = `🎉 ${topB.name.split(' ')[0]}’s Birthday Today!`;
  else if (topA?.isToday) txt = `🥂 Anniversary Today (${pulse.totalHighlights})`;
  else if (topB) txt = `🎂 ${topB.name.split(' ')[0]}’s B-day in ${topB.daysAway}d`;
  else if (topH) txt = `📜 On This Day (${pulse.onThisDay.length})`;
  if (els.pulseBannerOpen) els.pulseBannerOpen.textContent = txt;
  els.pulseBannerPill.classList.remove('hidden');
}

function setTimeMachineActive(active) {
  if (!state.tree) return;
  stopTimeMachinePlay();
  state.timeMachineActive = active;
  document.body.classList.toggle('tm-open', active);
  if (active) {
    const r = computeTreeYearRange(state.tree);
    state.timeMachineMin = r.min;
    state.timeMachineMax = r.max;
    state.timeMachineYear = r.initial;
    updateTimeMachineUi();
    showToast(`Time Machine active — scrubbing year ${state.timeMachineYear}`);
  } else {
    state.timeMachineSnap = null;
    els.tmBar?.classList.add('hidden');
  }
  renderDiagram(true);
}

/* ---------- Active Vault / Tree Activation ---------- */
function currentGen() {
  return state.viewGens[state.view] ?? 3;
}

function setCurrentGen(val) {
  const b = VIEW_BOUNDS[state.view] || { min: 2, max: 6 };
  state.viewGens[state.view] = Math.max(b.min, Math.min(b.max, val));
}

function isViewingDemoTree() {
  return Boolean(state.tree?.meta?.isDemo || isDemoVaultEntry(registry.getActive()));
}

function syncBrowserUrlForVault(entry, { fromPopState = false, initialBoot = false } = {}) {
  if (typeof window === 'undefined' || !window.history?.replaceState || !entry) return;
  try {
    const url = new URL(window.location.href);
    const prevVaultId = state.activeVaultId || '';
    const isDemo = Boolean(entry.tree?.meta?.isDemo || isDemoVaultEntry(entry));

    if (entry.kind === 'private' && entry.id) {
      url.searchParams.set('vaults', entry.id);
    } else if (!isDemo) {
      // Clear stale ?vaults=shire-demo when switching to a browser-cached or joined tree
      if (url.searchParams.get('vaults') === 'shire-demo' || entry.kind === 'local') {
        url.searchParams.delete('vaults');
      }
    }
    const nextHref = `${url.pathname}${url.search}${url.hash}`;
    const stateObj = { ftsVaultId: entry.id };
    if (!fromPopState && !initialBoot && prevVaultId && prevVaultId !== entry.id) {
      window.history.pushState(stateObj, '', nextHref);
    } else {
      window.history.replaceState(stateObj, '', nextHref);
    }
  } catch {}
}

function formatPetCountLabel(count) {
  return count > 0 ? ` · ${count} ${count === 1 ? 'pet' : 'pets'}` : '';
}

function syncTreeMetaHeader(tree = state.tree) {
  if (!tree || !els.treeMetaSub) return;
  const petCount = (tree.pets || []).length;
  els.treeMetaSub.textContent = `${tree.meta.treeName} · ${tree.stats.people.toLocaleString()} people${formatPetCountLabel(petCount)}`;
}

function activateVaultEntry(entry, silent = false, navOpts = {}) {
  if (!entry || !entry.tree) return;
  const prevActiveId = state.activeVaultId;
  stopTimeMachinePlay();
  state.timeMachineActive = false;
  state.timeMachineSnap = null;
  state.highlightPathIds = null;
  state.highlightPathLabel = '';
  els.kinshipPathPill?.classList.add('hidden');
  document.body.classList.remove('tm-open');
  els.tmBar?.classList.add('hidden');
  document.getElementById('th-close')?.click();

  const tree = entry.tree;
  state.activeVaultId = entry.id;
  state.tree = tree;
  state.rootId = tree.defaultRootId;
  state.selectedId = null;
  state.history = [];
  state.customTitle = '';
  els.optCustomTitle.value = '';
  state.healthCache = null;

  const VALID_DEFAULT_VIEWS = new Set(['pedigree', 'fan', 'hourglass', 'descendants', 'map', 'timeline', 'bowtie', 'constellation', 'photos']);
  const explicitUrlView = Boolean(navOpts.preserveView || new URLSearchParams(window.location.search).get('view'));
  if (!explicitUrlView) {
    const manifestView = String(entry.manifest?.defaultView || '').trim().toLowerCase();
    if (manifestView && VALID_DEFAULT_VIEWS.has(manifestView)) {
      state.view = manifestView;
      syncViewTabUI();
    } else if (state.view === 'pedigree' || state.view === 'fan') {
      const rootPerson = tree.individuals.get(state.rootId);
      const hasParents = Boolean(rootPerson?.famc?.some(fid => {
        const f = tree.families.get(fid);
        return f && (f.husb || f.wife);
      }));
      const hasChildren = Boolean(rootPerson?.fams?.some(fid => (tree.families.get(fid)?.children?.length || 0) > 0));
      if (rootPerson && !hasParents && hasChildren) {
        state.view = 'descendants';
        syncViewTabUI();
      }
    }
  }

  syncBrowserUrlForVault(entry, {
    fromPopState: Boolean(navOpts.fromPopState),
    initialBoot: !prevActiveId || Boolean(navOpts.initialBoot),
  });

  applyCrestPack(entry.manifest?.crestPack || (tree.meta.isDemo ? 'shire' : 'classic'));

  const isDemo = Boolean(tree.meta.isDemo);
  const petCount = (tree.pets || []).length;
  syncTreeMetaHeader(tree);
  els.demoBanner.classList.toggle('hidden', !isDemo);
  closeInspector(false);
  closeMediaLightbox();
  updateBreadcrumbs();
  syncDraftBadge();
  renderVaultLayersPill();
  updateMediaMatchPill();
  updateFamilyPulsePill();

  state.healthCache = auditTreeHealth(tree, state.rootId, state.maskLiving);
  els.healthScoreChip.textContent = state.healthCache.score;
  els.healthMenuScore.textContent = `${state.healthCache.score}/10`;

  renderAndFocus(false);

  if (!silent && !isDemo) {
    const mediaNote = tree.stats.media > 0 ? ` · ${tree.stats.media} media links` : '';
    const petNote = petCount > 0 ? `${formatPetCountLabel(petCount)} 🐾` : '';
    showToast(`Loaded ${tree.stats.people.toLocaleString()} people${petNote}${mediaNote} (auto-saved in browser cache)`);
  }
}

/* ---------- Companion Media Folder Auto-Matcher & Full-Screen Lightbox ---------- */
const dismissedMediaPillVaults = new Set();
const vaultObjectUrls = new Map();
let activeLightbox = null;

function trackVaultObjectUrl(vaultId, url) {
  if (!vaultObjectUrls.has(vaultId)) vaultObjectUrls.set(vaultId, []);
  vaultObjectUrls.get(vaultId).push(url);
}

function revokeVaultObjectUrls(vaultId) {
  const list = vaultObjectUrls.get(vaultId);
  if (!list) return;
  for (const url of list) {
    try { URL.revokeObjectURL(url); } catch {}
  }
  vaultObjectUrls.delete(vaultId);
}

function updateMediaMatchPill() {
  if (!els.mediaMatchPill) return;
  const tree = state.tree;
  if (!tree || tree.meta?.isDemo || dismissedMediaPillVaults.has(tree.vaultId)) {
    els.mediaMatchPill.classList.add('hidden');
    return;
  }
  const peopleWithMedia = tree.list.filter(p => (p.media || []).length > 0).length;
  const peopleWithPhotos = tree.list.filter(p => Boolean(p.photoDataUrl)).length;
  const hasUnresolvedMedia = (tree.stats?.media || 0) > 0 && peopleWithPhotos < Math.max(1, Math.ceil(peopleWithMedia * 0.5));

  if (!hasUnresolvedMedia) {
    els.mediaMatchPill.classList.add('hidden');
    return;
  }
  if (els.mediaMatchText) {
    els.mediaMatchText.innerHTML = `<strong>${tree.stats.media.toLocaleString()} media links</strong> <span class="hide-xs">· attach local photos folder</span>`;
  }
  els.mediaMatchPill.classList.remove('hidden');
}

function resizeImageSourceToPortraitDataUrl(fileOrUrl, size = 240) {
  return new Promise(resolve => {
    let tempUrl = null;
    const finish = (val) => {
      if (tempUrl) {
        try { URL.revokeObjectURL(tempUrl); } catch {}
      }
      resolve(val);
    };
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) { finish(null); return; }
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const minSide = Math.min(w, h);
        const sx = (w - minSide) / 2;
        const sy = Math.max(0, (h - minSide) * 0.25); // gentle upper-portrait bias
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        finish(canvas.toDataURL('image/jpeg', 0.84));
      } catch {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    if (typeof fileOrUrl === 'string') {
      img.src = fileOrUrl;
    } else if (fileOrUrl instanceof Blob) {
      tempUrl = URL.createObjectURL(fileOrUrl);
      img.src = tempUrl;
    } else {
      finish(null);
    }
  });
}

async function handleCompanionMediaFiles(fileList) {
  if (!state.tree) {
    showToast('Load a .ged family tree first, then pick its companion photos folder.');
    return;
  }
  const files = Array.from(fileList || []);
  if (files.length === 0) return;

  const entries = files.map(f => ({
    name: f.name,
    webkitRelativePath: f.webkitRelativePath || f.name,
    type: f.type || '',
    ref: f,
  }));

  const tree = state.tree;
  const result = matchCompanionMediaFiles(tree, entries);
  const { stats, matchedPeople } = result;

  if (stats.totalImagesScanned === 0) {
    showToast('No browser-readable photos (.jpg, .png, .webp) found in that folder.');
    return;
  }
  if (stats.peopleMatched === 0) {
    showToast(`Scanned ${stats.totalImagesScanned} photo(s), but none matched filenames, titles, or names in this tree.`);
    return;
  }

  revokeVaultObjectUrls(tree.vaultId);
  const fileUrlCache = new Map();
  const getBlobUrl = (file) => {
    if (fileUrlCache.has(file)) return fileUrlCache.get(file);
    const u = URL.createObjectURL(file);
    fileUrlCache.set(file, u);
    trackVaultObjectUrl(tree.vaultId, u);
    return u;
  };

  const portraitJobs = [];
  for (const [pid, { primary, mediaMatches }] of matchedPeople.entries()) {
    const person = tree.individuals.get(pid);
    if (!person) continue;
    if (!Array.isArray(person.media)) person.media = [];

    for (const item of mediaMatches) {
      const file = item.fileEntry.ref;
      const blobUrl = getBlobUrl(file);
      const isDoc = isLikelyDocumentScan(item.mediaObj, file.name);
      if (item.mediaIndex >= 0 && person.media[item.mediaIndex]) {
        person.media[item.mediaIndex].previewUrl = blobUrl;
        person.media[item.mediaIndex]._localFile = file;
        person.media[item.mediaIndex].isDocument = isDoc;
      } else {
        const exists = person.media.some(m => m.file === item.mediaObj.file && m.previewUrl);
        if (!exists) {
          person.media.push({
            ...item.mediaObj,
            previewUrl: blobUrl,
            _localFile: file,
            isDocument: isDoc,
          });
        }
      }
    }

    if (primary && !person.photoDataUrl) {
      portraitJobs.push({ person, file: primary.fileEntry.ref });
    }
  }

  dismissedMediaPillVaults.add(tree.vaultId);
  updateMediaMatchPill();
  showToast(`Matched ${stats.portraitsMatched} portrait(s) and ${stats.documentsMatched} scan(s) across ${stats.peopleMatched} people.`);

  // Encode circular portrait data URLs in small async batches so SVG/PNG/PDF exports embed cleanly without UI jank
  const batchSize = 12;
  let encoded = 0;
  for (let i = 0; i < portraitJobs.length; i += batchSize) {
    const chunk = portraitJobs.slice(i, i + batchSize);
    const urls = await Promise.all(chunk.map(j => resizeImageSourceToPortraitDataUrl(j.file, 240)));
    for (let k = 0; k < chunk.length; k++) {
      if (urls[k]) {
        chunk[k].person.photoDataUrl = urls[k];
        encoded++;
      }
    }
    if (state.tree === tree && (i === 0 || i + batchSize >= portraitJobs.length)) {
      renderDiagram(true);
    }
  }

  if (state.tree === tree) {
    renderDiagram(true);
    if (state.selectedId && !els.inspector.classList.contains('hidden')) {
      openInspector(state.selectedId);
    }
    const extra = stats.documentsMatched > 0 ? ` and ${stats.documentsMatched} document scan(s)` : '';
    showToast(`Loaded ${encoded} portrait(s)${extra} across ${stats.peopleMatched} people.`);
  }
}

const privateMediaBlobCache = new Map();
const privateMediaPending = new Map();
const TRANSPARENT_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function isPrivateVaultFileUrl(url) {
  return typeof url === 'string' && /\/api\/vaults\/[^/]+\/file\//.test(url);
}

function inferMediaMimeFromUrl(url, serverType = '') {
  const cleanType = String(serverType || '').split(';')[0].trim().toLowerCase();
  if (cleanType && (cleanType.startsWith('image/') || cleanType === 'application/pdf' || cleanType.startsWith('audio/'))) {
    return cleanType;
  }
  const ext = String(url || '').toLowerCase().split('?')[0].split('#')[0].split('.').pop();
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'svg') return 'image/svg+xml';
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  return cleanType && !cleanType.includes('vnd.github') ? cleanType : 'image/jpeg';
}

async function resolvePrivateMediaUrl(url) {
  if (!url) return '';
  if (!isPrivateVaultFileUrl(url)) return url;
  if (privateMediaBlobCache.has(url)) return privateMediaBlobCache.get(url);
  if (privateMediaPending.has(url)) return privateMediaPending.get(url);

  const fetcher = bridgeClient?.getAuthFetcher?.();
  if (!fetcher) return '';

  const promise = (async () => {
    try {
      const res = await fetcher(url);
      if (!res || !res.ok) return '';
      const rawBuf = await res.arrayBuffer();
      if (!rawBuf || rawBuf.byteLength === 0) return '';
      const mime = inferMediaMimeFromUrl(url, res.headers?.get?.('content-type') || '');
      const blobUrl = URL.createObjectURL(new Blob([rawBuf], { type: mime }));
      privateMediaBlobCache.set(url, blobUrl);
      return blobUrl;
    } catch {
      return '';
    } finally {
      privateMediaPending.delete(url);
    }
  })();

  privateMediaPending.set(url, promise);
  return promise;
}

function hydratePrivateMediaImages(container) {
  if (!container) return;
  container.querySelectorAll('img[data-auth-src]').forEach(img => {
    const rawUrl = img.getAttribute('data-auth-src');
    if (!rawUrl) return;
    if (privateMediaBlobCache.has(rawUrl)) {
      img.src = privateMediaBlobCache.get(rawUrl);
      return;
    }
    resolvePrivateMediaUrl(rawUrl).then(resolved => {
      if (!img.isConnected) return;
      if (resolved) {
        img.src = resolved;
      } else if (img.dataset.fallbackSrc) {
        img.src = img.dataset.fallbackSrc;
      }
    });
  });
  container.querySelectorAll('image[data-auth-href]').forEach(svgImg => {
    const rawUrl = svgImg.getAttribute('data-auth-href');
    if (!rawUrl) return;
    if (privateMediaBlobCache.has(rawUrl)) {
      svgImg.setAttribute('href', privateMediaBlobCache.get(rawUrl));
      return;
    }
    resolvePrivateMediaUrl(rawUrl).then(resolved => {
      if (!svgImg.isConnected) return;
      if (resolved) svgImg.setAttribute('href', resolved);
    });
  });
  container.querySelectorAll('audio[data-auth-src]').forEach(audio => {
    const rawUrl = audio.getAttribute('data-auth-src');
    if (!rawUrl) return;
    if (privateMediaBlobCache.has(rawUrl)) {
      audio.src = privateMediaBlobCache.get(rawUrl);
      return;
    }
    resolvePrivateMediaUrl(rawUrl).then(resolved => {
      if (!audio.isConnected) return;
      if (resolved) audio.src = resolved;
    });
  });
}

function renderLightboxFilmstrip(slides, activeIdx) {
  if (!els.lightboxStrip) return;
  if (!slides || slides.length <= 1) {
    els.lightboxStrip.innerHTML = '';
    els.lightboxStrip.classList.add('hidden');
    return;
  }
  els.lightboxStrip.innerHTML = slides.map((s, i) => {
    const rawThumb = s.thumbUrl || s.url;
    const needsAuth = isPrivateVaultFileUrl(rawThumb);
    const imgAttrs = needsAuth
      ? `src="${TRANSPARENT_PIXEL}" data-auth-src="${escHtml(rawThumb)}"${s.fallbackUrl ? ` data-fallback-src="${escHtml(s.fallbackUrl)}"` : ''}`
      : `src="${escHtml(rawThumb)}"`;
    const activeCls = i === activeIdx ? ' active' : '';
    return `<button class="media-lightbox-thumb${activeCls}" type="button" role="tab" aria-selected="${i === activeIdx ? 'true' : 'false'}" data-slide-idx="${i}" title="${escHtml(s.title)}">
      <img ${imgAttrs} alt="${escHtml(s.title)}" loading="lazy" />
      <span class="media-lightbox-thumb-tag">${escHtml(s.badge || 'Photo')}</span>
    </button>`;
  }).join('');
  els.lightboxStrip.classList.remove('hidden');
  hydratePrivateMediaImages(els.lightboxStrip);
}

function preloadAdjacentLightboxSlides(slides, idx) {
  if (!slides || slides.length <= 1) return;
  const neighbors = [
    slides[(idx + 1) % slides.length],
    slides[(idx - 1 + slides.length) % slides.length],
  ];
  for (const s of neighbors) {
    if (s?.url && isPrivateVaultFileUrl(s.url) && !privateMediaBlobCache.has(s.url)) {
      resolvePrivateMediaUrl(s.url).catch(() => {});
    }
  }
}

function getActiveVaultRole() {
  return resolveVaultRole(registry.getActive(), bridgeClient);
}

function getSelfPersonIdForActiveVault() {
  const active = registry.getActive();
  const vid = active?.id || state.tree?.meta?.vaultId || '';
  if (!vid) return null;
  const memberships = bridgeClient?.profile?.vaults || [];
  const rec = memberships.find(v => v.vaultId === vid);
  if (rec?.personId && state.tree?.individuals?.has(rec.personId)) {
    return rec.personId;
  }
  const localSelf = state.selfPersonByVault?.[vid];
  if (localSelf && state.tree?.individuals?.has(localSelf)) {
    return localSelf;
  }
  return null;
}

function getPortraitPermissionFor(personId) {
  return resolvePortraitPermission(state.tree, personId, {
    role: getActiveVaultRole(),
    selfPersonId: getSelfPersonIdForActiveVault(),
  });
}

async function applyPortraitUpdate(person, dataUrl) {
  if (!person || !dataUrl) return false;
  const perm = getPortraitPermissionFor(person.id);
  if (perm.mode !== 'direct' && perm.mode !== 'suggest') {
    showToast(perm.reason);
    return false;
  }

  const pName = fmtPersonName(person, state.maskLiving);
  const activeVault = registry.getActive();
  const vaultRole = getActiveVaultRole();
  const isPrivateSignedIn = Boolean(
    bridgeClient?.isConfigured?.() &&
    bridgeClient?.idToken &&
    activeVault?.kind === 'private'
  );

  if (perm.mode === 'direct' && vaultRole === 'admin' && isPrivateSignedIn) {
    try {
      showToast(`Publishing portrait for ${pName}…`);
      await bridgeClient.publishDirectPortrait(activeVault.id, person.id, dataUrl);
      registry.setDraftPortrait(person.id, dataUrl, { stageInDraft: false });
      syncDraftBadge();
      renderDiagram(true);
      if (state.selectedId === person.id && !els.inspector.classList.contains('hidden')) {
        openInspector(person.id);
      }
      showToast(`✓ Updated portrait for ${pName} directly in ${activeVault.label}!`);
      return true;
    } catch {
      registry.setDraftPortrait(person.id, dataUrl, { stageInDraft: true });
      syncDraftBadge();
      renderDiagram(true);
      if (state.selectedId === person.id && !els.inspector.classList.contains('hidden')) {
        openInspector(person.id);
      }
      showToast(`Updated portrait for ${pName} locally (tap Pending Shares to sync).`);
      return true;
    }
  }

  if (perm.mode === 'suggest' && isPrivateSignedIn) {
    try {
      showToast(`Sending portrait suggestion for ${pName}…`);
      await bridgeClient.submitDraftPr(activeVault.id, { portraits: { [person.id]: dataUrl } });
      registry.setDraftPortrait(person.id, dataUrl, { stageInDraft: false });
      syncDraftBadge();
      renderDiagram(true);
      if (state.selectedId === person.id && !els.inspector.classList.contains('hidden')) {
        openInspector(person.id);
      }
      showToast(`💌 Portrait suggestion for ${pName} submitted for vault admin review!`);
      return true;
    } catch {
      registry.setDraftPortrait(person.id, dataUrl, { stageInDraft: true });
      syncDraftBadge();
      renderDiagram(true);
      if (state.selectedId === person.id && !els.inspector.classList.contains('hidden')) {
        openInspector(person.id);
      }
      showToast(`Saved portrait suggestion for ${pName} on this device — tap Pending Shares to send.`);
      return true;
    }
  }

  registry.setDraftPortrait(person.id, dataUrl);
  syncDraftBadge();
  renderDiagram(true);
  if (state.selectedId === person.id && !els.inspector.classList.contains('hidden')) {
    openInspector(person.id);
  }
  showToast(perm.mode === 'suggest'
    ? `Staged portrait suggestion for ${pName}!`
    : `Updated portrait for ${pName}!`);
  return true;
}

async function showLightboxSlide(targetIdx) {
  if (!activeLightbox || !activeLightbox.slides?.length || !els.lightboxImg) return;
  const slides = activeLightbox.slides;
  const idx = ((targetIdx % slides.length) + slides.length) % slides.length;
  const slide = slides[idx];
  const token = (activeLightbox.loadToken || 0) + 1;

  activeLightbox.slideIdx = idx;
  activeLightbox.mediaIdx = slide.mediaIdx;
  activeLightbox.loadToken = token;

  els.lightboxTitle.textContent = slide.title || 'Photo';
  els.lightboxSubtitle.textContent = slide.subtitle || '';

  const hasMultiple = slides.length > 1;
  if (els.lightboxCounter) {
    els.lightboxCounter.textContent = `${idx + 1} / ${slides.length}`;
    els.lightboxCounter.classList.toggle('hidden', !hasMultiple);
  }
  els.lightboxPrevBtn?.classList.toggle('hidden', !hasMultiple);
  els.lightboxNextBtn?.classList.toggle('hidden', !hasMultiple);

  // Action buttons: respect portrait ownership policy & hide for pet slides
  if (activeLightbox.isPet) {
    els.lightboxSetPortraitBtn?.classList.add('hidden');
    els.lightboxChangePhotoBtn?.classList.add('hidden');
  } else {
    const perm = getPortraitPermissionFor(activeLightbox.personId);
    const canModify = perm.mode === 'direct' || perm.mode === 'suggest';
    const canSetPortrait = canModify && !slide.isCurrentPortrait && slide.mediaIdx >= 0;
    const canChangePhoto = canModify && Boolean(slide.isCurrentPortrait);
    if (els.lightboxSetPortraitBtn) {
      els.lightboxSetPortraitBtn.textContent = perm.lightboxSetLabel || 'Set as Portrait';
      els.lightboxSetPortraitBtn.classList.toggle('hidden', !canSetPortrait);
    }
    if (els.lightboxChangePhotoBtn) {
      els.lightboxChangePhotoBtn.textContent = perm.mode === 'suggest' ? '📷 Suggest Photo' : '📷 Change Photo';
      els.lightboxChangePhotoBtn.classList.toggle('hidden', !canChangePhoto);
    }
  }

  // Sync active thumbnail highlight
  if (els.lightboxStrip && hasMultiple) {
    els.lightboxStrip.querySelectorAll('.media-lightbox-thumb').forEach(btn => {
      const isAct = Number(btn.dataset.slideIdx) === idx;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
      if (isAct) btn.scrollIntoView?.({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    });
  }

  const showFallbackMsg = (msg) => {
    if (activeLightbox?.loadToken !== token) return;
    els.lightboxLoading?.classList.add('hidden');
    els.lightboxImg.classList.add('hidden');
    if (els.lightboxFallback) {
      els.lightboxFallback.textContent = msg;
      els.lightboxFallback.classList.remove('hidden');
    }
  };

  els.lightboxFallback?.classList.add('hidden');
  els.lightboxImg.classList.remove('hidden');
  els.lightboxImg.alt = slide.title || 'Photo';

  let usedFallback = false;
  els.lightboxImg.onload = () => {
    if (activeLightbox?.loadToken !== token) return;
    els.lightboxImg.classList.remove('is-loading');
    els.lightboxLoading?.classList.add('hidden');
  };
  els.lightboxImg.onerror = () => {
    if (activeLightbox?.loadToken !== token) return;
    if (!usedFallback && slide.fallbackUrl && els.lightboxImg.src !== slide.fallbackUrl) {
      usedFallback = true;
      els.lightboxImg.src = slide.fallbackUrl;
      return;
    }
    showFallbackMsg('Photo preview unavailable right now.');
  };

  if (isPrivateVaultFileUrl(slide.url)) {
    // Show embedded portrait immediately as instant preview if we have one while full-res loads, otherwise show spinner
    if (slide.fallbackUrl && !privateMediaBlobCache.has(slide.url)) {
      els.lightboxImg.classList.remove('is-loading');
      els.lightboxImg.src = slide.fallbackUrl;
      els.lightboxLoading?.classList.add('hidden');
    } else if (!privateMediaBlobCache.has(slide.url)) {
      els.lightboxImg.classList.add('is-loading');
      els.lightboxImg.src = TRANSPARENT_PIXEL;
      els.lightboxLoading?.classList.remove('hidden');
    }

    const resolved = await resolvePrivateMediaUrl(slide.url);
    if (activeLightbox?.loadToken !== token || !els.lightboxImg) return;
    if (resolved) {
      els.lightboxImg.src = resolved;
      els.lightboxImg.classList.remove('is-loading');
      els.lightboxLoading?.classList.add('hidden');
    } else if (slide.fallbackUrl) {
      usedFallback = true;
      els.lightboxImg.src = slide.fallbackUrl;
      els.lightboxImg.classList.remove('is-loading');
      els.lightboxLoading?.classList.add('hidden');
    } else {
      showFallbackMsg('Sign in to an allowlisted family account to view this private archive photo.');
    }
  } else {
    els.lightboxLoading?.classList.add('hidden');
    els.lightboxImg.classList.remove('is-loading');
    els.lightboxImg.src = slide.url;
  }

  preloadAdjacentLightboxSlides(slides, idx);
  renderLightboxFaceTags();
}

function getActiveLightboxMediaKey() {
  if (!activeLightbox) return '';
  const slide = activeLightbox.slides?.[activeLightbox.slideIdx];
  if (!slide) return '';
  const pid = activeLightbox.personId || 'photo';
  const raw = slide.mediaKey || slide.file || slide.title || `slide_${activeLightbox.slideIdx}`;
  return `${pid}::${String(raw).slice(0, 80)}`;
}

function renderLightboxFaceTags() {
  if (!els.lightboxTagsLayer) return;
  const key = getActiveLightboxMediaKey();
  const tags = (key && state.tree?.photoTags?.[key]) ? state.tree.photoTags[key] : [];
  if (els.lightboxTagBtn) {
    els.lightboxTagBtn.classList.toggle('hidden', Boolean(activeLightbox?.isPet));
    els.lightboxTagBtn.classList.toggle('active', Boolean(activeLightbox?.tagMode));
    els.lightboxTagBtn.textContent = activeLightbox?.tagMode ? '✓ Done Tagging' : `🏷️ Tag Face${tags.length ? ` (${tags.length})` : ''}`;
  }
  els.lightboxImgWrap?.classList.toggle('tag-mode-active', Boolean(activeLightbox?.tagMode));
  if (!tags.length) {
    els.lightboxTagsLayer.innerHTML = '';
    return;
  }
  els.lightboxTagsLayer.innerHTML = tags.map(t => {
    const p = t.personId ? state.tree?.individuals?.get(t.personId) : null;
    const label = p ? fmtPersonName(p, state.maskLiving) : (t.label || 'Tagged');
    const x = Math.max(4, Math.min(96, Number(t.xPct) || 50));
    const y = Math.max(4, Math.min(96, Number(t.yPct) || 50));
    return `<button type="button" class="photo-face-pin" style="left:${x}%;top:${y}%" data-tag-person-id="${escHtml(t.personId || '')}" title="Jump to ${escHtml(label)}">
      <span class="photo-face-dot"></span>
      <span class="photo-face-label">${escHtml(label)}</span>
    </button>`;
  }).join('');
}

function setLightboxTagMode(enabled) {
  if (!activeLightbox || activeLightbox.isPet) return;
  activeLightbox.tagMode = Boolean(enabled);
  if (els.lightboxTagBar) {
    if (activeLightbox.tagMode) {
      els.lightboxTagBar.innerHTML = `<span style="font-size:12px;color:var(--ink-secondary)">👆 Tap or click any face on the photo below to tag a family member.</span>`;
      els.lightboxTagBar.classList.remove('hidden');
    } else {
      els.lightboxTagBar.innerHTML = '';
      els.lightboxTagBar.classList.add('hidden');
    }
  }
  renderLightboxFaceTags();
}

function openLightboxTagPicker(xPct, yPct) {
  if (!els.lightboxTagBar || !state.tree) return;
  const mediaKey = getActiveLightboxMediaKey();
  if (!mediaKey) return;
  const opts = state.tree.list.slice(0, 150).map(p => `<option value="${escHtml(p.id)}">${escHtml(fmtPersonName(p, state.maskLiving))}</option>`).join('');
  els.lightboxTagBar.innerHTML = `
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;width:100%">
      <span style="font-size:12px;font-weight:600;white-space:nowrap">🏷️ Who is at (${Math.round(xPct)}%, ${Math.round(yPct)}%)?</span>
      <select id="lb-tag-person-sel" class="studio-input" style="flex:1;min-width:180px;height:30px;font-size:12px">
        <option value="">Type relative’s name…</option>
        ${opts}
      </select>
      <button id="lb-tag-save-btn" class="btn-pill btn-pill-primary" type="button" style="height:30px;font-size:12px">Save Tag</button>
      <button id="lb-tag-cancel-btn" class="btn-pill btn-pill-secondary" type="button" style="height:30px;font-size:12px">Cancel</button>
    </div>`;
  els.lightboxTagBar.classList.remove('hidden');
  const sel = els.lightboxTagBar.querySelector('#lb-tag-person-sel');
  if (sel) {
    enhancePersonSelect(sel, state.tree.list, { placeholder: 'Type relative’s name to tag…', allowClear: true });
  }
  els.lightboxTagBar.querySelector('#lb-tag-cancel-btn')?.addEventListener('click', () => setLightboxTagMode(false));
  els.lightboxTagBar.querySelector('#lb-tag-save-btn')?.addEventListener('click', async () => {
    const pid = sel?.value;
    const person = pid ? state.tree.individuals.get(pid) : null;
    if (!person) { showToast('Pick a family member to tag.'); return; }
    const tag = {
      xPct: Math.round(xPct * 10) / 10,
      yPct: Math.round(yPct * 10) / 10,
      personId: person.id,
      label: fmtPersonName(person, false),
      createdAt: new Date().toISOString(),
    };
    const activeVault = registry.getActive();
    const canShareLive = Boolean(activeVault?.kind === 'private' && bridgeClient?.isAuthenticated?.() && getActiveVaultRole() !== 'viewer');
    if (canShareLive) {
      try {
        await bridgeClient.submitDraftPr(activeVault.id, { photoTags: { [mediaKey]: [tag] } });
        registry.addDraftPhotoTag(mediaKey, tag, { stageInDraft: false });
        showToast(`🏷️ Tagged ${tag.label} & shared with family archive!`);
      } catch {
        registry.addDraftPhotoTag(mediaKey, tag, { stageInDraft: true });
        showToast(`🏷️ Tagged ${tag.label} (saved to Pending Shares).`);
      }
    } else {
      registry.addDraftPhotoTag(mediaKey, tag, { stageInDraft: true });
      showToast(`🏷️ Tagged ${tag.label} on photo!`);
    }
    syncDraftBadge();
    setLightboxTagMode(false);
  });
}

function stepLightboxSlide(delta) {
  if (!activeLightbox || !activeLightbox.slides || activeLightbox.slides.length <= 1) return;
  showLightboxSlide(activeLightbox.slideIdx + delta);
}

async function openPersonGalleryLightbox(personId, opts = {}) {
  if (!els.mediaLightbox || !state.tree) return;
  const person = state.tree.individuals.get(personId);
  if (!person) return;
  if (state.maskLiving && person.isLiving) {
    showToast('Disable Mask Living People to view portraits and photos.');
    return;
  }
  const pName = fmtPersonName(person, state.maskLiving);
  const life = formatLifespan(person, state.maskLiving);
  const slides = buildPersonLightboxSlides(person, { personName: pName, lifespan: life });
  if (slides.length === 0) return;

  let startIdx = 0;
  if (typeof opts.mediaIdx === 'number' && opts.mediaIdx >= 0) {
    const found = slides.findIndex(s => s.mediaIdx === opts.mediaIdx);
    if (found >= 0) startIdx = found;
  } else if (typeof opts.startSlideIdx === 'number') {
    startIdx = Math.max(0, Math.min(slides.length - 1, opts.startSlideIdx));
  }

  activeLightbox = {
    personId: person.id,
    isPet: false,
    mediaIdx: slides[startIdx].mediaIdx,
    slideIdx: startIdx,
    slides,
    loadToken: 0,
  };

  renderLightboxFilmstrip(slides, startIdx);
  els.mediaLightbox.classList.remove('hidden');
  await showLightboxSlide(startIdx);
}

async function openPetLightbox(personId, petKeyOrIdx = 0) {
  if (!els.mediaLightbox || !state.tree) return;
  const person = state.tree.individuals.get(personId);
  if (!person || !person.pets?.length) return;
  if (state.maskLiving && person.isLiving) {
    showToast('Disable Mask Living People to view family pet photos.');
    return;
  }

  const pName = fmtPersonName(person, state.maskLiving);
  const photoPets = person.pets
    .map((pt, origIdx) => ({ pt, origIdx }))
    .filter(({ pt }) => Boolean(pt.photoUrl || pt.photoDataUrl));
  if (photoPets.length === 0) return;

  const slides = photoPets.map(({ pt, origIdx }) => ({
    url: pt.photoUrl || pt.photoDataUrl,
    fallbackUrl: pt.photoDataUrl || '',
    thumbUrl: pt.photoDataUrl || pt.photoUrl,
    title: `🐾 ${pt.name}`,
    subtitle: [
      [pt.species, pt.breed].filter(Boolean).join(' · '),
      pt.dates,
      `${pName}'s companion`,
      pt.story,
    ].filter(Boolean).join(' — '),
    mediaIdx: -1,
    petOrigIdx: origIdx,
    petId: pt.id || pt.name || '',
    isCurrentPortrait: false,
  }));

  let startIdx = 0;
  if (typeof petKeyOrIdx === 'number') {
    const found = slides.findIndex(s => s.petOrigIdx === petKeyOrIdx);
    if (found >= 0) startIdx = found;
  } else if (typeof petKeyOrIdx === 'string' && petKeyOrIdx) {
    const found = slides.findIndex(s => s.petId === petKeyOrIdx);
    if (found >= 0) startIdx = found;
  }

  activeLightbox = {
    personId: person.id,
    isPet: true,
    mediaIdx: -1,
    slideIdx: startIdx,
    slides,
    loadToken: 0,
  };

  renderLightboxFilmstrip(slides, startIdx);
  els.mediaLightbox.classList.remove('hidden');
  await showLightboxSlide(startIdx);
}

async function openMediaLightbox(personId, mediaIdx) {
  await openPersonGalleryLightbox(personId, { mediaIdx });
}

async function openPortraitLightbox(person) {
  if (!person) return;
  await openPersonGalleryLightbox(person.id, { startSlideIdx: 0 });
}

function promptProfilePhotoUpload(person) {
  if (!person) return;
  const masked = state.maskLiving && person.isLiving;
  if (masked) {
    showToast('Disable Mask Living People to add or change portraits.');
    return;
  }
  const perm = getPortraitPermissionFor(person.id);
  if (perm.mode !== 'direct' && perm.mode !== 'suggest') {
    showToast(perm.reason);
    return;
  }
  const pName = fmtPersonName(person, false);
  const verb = perm.mode === 'suggest'
    ? 'Choose a suggested profile photo'
    : (person.photoDataUrl ? 'Choose a new profile photo' : 'Add a profile photo');
  showToast(`${verb} for ${pName}…`);
  els.personPhotoInput?.click();
}

function closeMediaLightbox() {
  activeLightbox = null;
  if (!els.mediaLightbox) return;
  els.mediaLightbox.classList.add('hidden');
  if (els.lightboxImg) {
    els.lightboxImg.onload = null;
    els.lightboxImg.onerror = null;
    els.lightboxImg.src = '';
    els.lightboxImg.classList.remove('hidden', 'is-loading');
  }
  els.lightboxLoading?.classList.add('hidden');
  els.lightboxFallback?.classList.add('hidden');
  els.lightboxImgWrap?.classList.remove('tag-mode-active');
  if (els.lightboxTagsLayer) els.lightboxTagsLayer.innerHTML = '';
  if (els.lightboxTagBar) {
    els.lightboxTagBar.innerHTML = '';
    els.lightboxTagBar.classList.add('hidden');
  }
  if (els.lightboxStrip) els.lightboxStrip.innerHTML = '';
}

async function setActiveLightboxAsPortrait() {
  if (!activeLightbox || activeLightbox.isPet || !state.tree) return;
  const person = state.tree.individuals.get(activeLightbox.personId);
  const slide = activeLightbox.slides?.[activeLightbox.slideIdx];
  const item = slide && slide.mediaIdx >= 0 ? person?.media?.[slide.mediaIdx] : null;
  if (!person || !item) return;

  const perm = getPortraitPermissionFor(person.id);
  if (perm.mode !== 'direct' && perm.mode !== 'suggest') {
    showToast(perm.reason);
    return;
  }

  const srcForResize = item._localFile || await resolvePrivateMediaUrl(item.previewUrl);
  if (!srcForResize) {
    showToast('Could not load this image to set as portrait.');
    return;
  }
  const dataUrl = await resizeImageSourceToPortraitDataUrl(srcForResize, 360);
  if (!dataUrl) {
    showToast('Could not convert this image into a portrait.');
    return;
  }
  closeMediaLightbox();
  await applyPortraitUpdate(person, dataUrl);
}

async function handleFileObject(file, companionImages = [], extraCsvFiles = []) {
  if (!file) return;
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith('.json')) {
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

  if (lowerName.endsWith('.xlsx')) {
    try {
      const buf = await file.arrayBuffer();
      const wb = await parseXlsxWorkbookTabs(new Uint8Array(buf), extractZipEntries);
      if (!wb.peopleCsv) {
        showToast('No People table found in that .xlsx workbook.');
        return;
      }
      const cleanName = cleanImportedSheetTitle(file.name);
      const res = importSheetToGedcom(wb.peopleCsv, cleanName);
      let sidecars = null;
      if (wb.petsCsv) {
        const tempEntry = registry.addLocalGedcom(res.gedcom, `${cleanName}.ged`, cleanName, { persistCache: false });
        if (tempEntry) {
          const { pets } = importPetsSheetToSidecar(wb.petsCsv, tempEntry.tree);
          if (pets.length > 0) registry.applyPetsSidecarToVault(tempEntry.id, pets);
          else registry._persistLocalIfNeeded?.(tempEntry);
          activateVaultEntry(tempEntry, false);
          return;
        }
      }
      const entry = registry.addLocalGedcom(res.gedcom, `${cleanName}.ged`, cleanName, { sidecars });
      if (entry) activateVaultEntry(entry, false);
    } catch (err) {
      showToast(`Could not import .xlsx workbook: ${err.message || err}`);
    }
    return;
  }

  if (/\.(csv|tsv)$/i.test(lowerName)) {
    try {
      const text = await file.text();
      const active = registry.getActive();
      if (isPetsCsvTable(text) && active && !isDemoVaultEntry(active)) {
        const { pets } = importPetsSheetToSidecar(text, active.tree);
        if (pets.length === 0) {
          showToast('No pet rows found in that CSV.');
          return;
        }
        const added = registry.applyPetsSidecarToVault(active.id, pets, { stageInDraft: active.kind === 'private' });
        syncDraftBadge();
        els.treeMetaSub.textContent = `${state.tree.meta.treeName} · ${state.tree.stats.people.toLocaleString()} people · ${(state.tree.pets || []).length} pets`;
        renderDiagram(true);
        showToast(`🐾 Added ${added} family pet(s) to "${active.label}"!`);
        return;
      }
      const cleanName = cleanImportedSheetTitle(file.name);
      const res = importSheetToGedcom(text, cleanName);
      const entry = registry.addLocalGedcom(res.gedcom, `${cleanName}.ged`, cleanName);
      if (!entry) {
        showToast('No people rows found in that spreadsheet CSV.');
        return;
      }
      for (const extra of extraCsvFiles || []) {
        try {
          const extraTxt = await extra.text();
          if (isPetsCsvTable(extraTxt)) {
            const { pets } = importPetsSheetToSidecar(extraTxt, entry.tree);
            if (pets.length > 0) registry.applyPetsSidecarToVault(entry.id, pets);
          }
        } catch {}
      }
      activateVaultEntry(entry, false);
    } catch (err) {
      showToast(`Could not import CSV: ${err.message || err}`);
    }
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    const entry = registry.addLocalGedcom(String(reader.result || ''), file.name);
    if (!entry) {
      showToast('No individuals found in that .ged file — please verify it is a valid GEDCOM export.');
      return;
    }
    activateVaultEntry(entry, false);
    if (companionImages && companionImages.length > 0) {
      handleCompanionMediaFiles(companionImages);
    }
  };
  reader.onerror = () => showToast('Could not read file locally.');
  reader.readAsText(file, 'UTF-8');
}

/* ---------- Live Interactive 3D MapLibre GL Lifecycle ---------- */
let activeLiveMap = null;
let activeLiveMapSignature = '';
let liveMapBasemap = 'atlas';
let liveMapUseGlobe = true;
let liveMapFiltersOpen = false;
let liveMapMountToken = 0;

function teardownLiveMap() {
  liveMapMountToken++;
  liveMapFiltersOpen = false;
  if (activeLiveMap) {
    try { activeLiveMap.destroy(); } catch {}
    activeLiveMap = null;
  }
  activeLiveMapSignature = '';
  if (els.liveMapLayer) {
    els.liveMapLayer.classList.add('hidden');
    els.liveMapLayer.innerHTML = '';
  }
  document.body.classList.remove('live-map-active');
  els.viewport?.classList.remove('hidden');
  els.hudZoom?.classList.remove('hidden');
  els.hudGenMobile?.classList.toggle('hidden', ['map', 'photos', 'constellation'].includes(state.view));
}

function syncLiveMigrationMap(rendered) {
  const mf = state.mapFilters || {};
  const hasActiveFilter = (mf.locationMode && mf.locationMode !== 'birth')
    || (mf.scope && mf.scope !== 'all')
    || (mf.groupBy && mf.groupBy !== 'cities')
    || (mf.era && mf.era !== 'all')
    || mf.showFlows === false;
  const hasRealPts = Boolean(rendered?.atlasData?.plotted?.some(item => !item.geo.fictional));
  const canUseLive = Boolean(
    state.view === 'map' &&
    els.liveMapLayer &&
    rendered?.atlasData &&
    !rendered.isShire &&
    (hasRealPts || hasActiveFilter)
  );

  if (!canUseLive) {
    teardownLiveMap();
    return false;
  }

  const sig = [
    state.tree?.vaultId || 'local',
    state.rootId || '',
    currentGen(),
    state.maskLiving ? '1' : '0',
    state.showNicknames ? '1' : '0',
    state.timeMachineActive ? state.timeMachineYear : '',
    mf.locationMode || 'birth',
    mf.scope || 'all',
    mf.scopePersonId || '',
    mf.groupBy || 'cities',
    mf.era || 'all',
    mf.showFlows === false ? '0' : '1',
    rendered.atlasData.plotted.length,
    rendered.atlasData.arcs.length,
  ].join('|');

  if (activeLiveMap && activeLiveMapSignature === sig) {
    activeLiveMap.setSelected(state.selectedId);
    activeLiveMap.updateTheme(isCurrentThemeDark());
    return true;
  }

  const myToken = ++liveMapMountToken;
  const atlasSnapshot = rendered.atlasData;

  ensureMapLibreLoaded().then(gl => {
    if (myToken !== liveMapMountToken || state.view !== 'map') return;
    if (!gl) {
      teardownLiveMap();
      return;
    }
    if (activeLiveMap) {
      try { activeLiveMap.destroy(); } catch {}
      activeLiveMap = null;
    }
    els.liveMapLayer.classList.remove('hidden');
    document.body.classList.add('live-map-active');
    els.viewport?.classList.add('hidden');
    els.hudZoom?.classList.add('hidden');
    els.hudGenMobile?.classList.add('hidden');

    const handle = mountMigrationMapLibre(els.liveMapLayer, atlasSnapshot, {
      tree: state.tree,
      basemap: liveMapBasemap,
      useGlobe: liveMapUseGlobe,
      isDark: isCurrentThemeDark(),
      selectedId: state.selectedId,
      maskLiving: state.maskLiving,
      usePreferredNames: state.showNicknames,
      timeMachineSnap: state.timeMachineSnap,
      initialFiltersOpen: liveMapFiltersOpen,
      hydratePrivateMedia: hydratePrivateMediaImages,
      onFiltersOpenChange: (open) => { liveMapFiltersOpen = Boolean(open); },
      onBasemapChange: (bm) => { liveMapBasemap = bm; },
      onGlobeChange: (g) => { liveMapUseGlobe = Boolean(g); },
      onFiltersChange: (patch) => {
        state.mapFilters = { ...state.mapFilters, ...patch };
        renderDiagram(true);
      },
      onEditResidence: (pid) => {
        const person = state.tree?.individuals.get(pid);
        if (!person) return;
        openContributionForPerson(person, {
          initialTab: 'fact',
          initialFactTag: 'RESI|Residence',
        });
      },
      onSelectPerson: (pid) => openInspector(pid),
      onFocusPerson: (pid) => {
        jumpToPerson(pid, true);
        const target = state.tree?.individuals.get(pid);
        if (target) showToast(`Centered atlas on ${fmtPersonName(target, state.maskLiving)}`);
      },
    });

    if (!handle) {
      teardownLiveMap();
      return;
    }
    activeLiveMap = handle;
    activeLiveMapSignature = sig;
  });

  return true;
}

/* ---------- Rendering & Smart Camera ---------- */
function getResolvedOrientation() {
  return resolveChartOrientation({
    view: state.view,
    generations: currentGen(),
    orientationMode: state.orientationMode,
    autoRotateDeep: state.autoRotateDeep,
  });
}

function syncOrientationUI() {
  const info = getResolvedOrientation();
  els.orientationGroup?.classList.toggle('hidden', !info.supported);
  els.rotateSep?.classList.toggle('hidden', !info.supported);
  if (els.rotateTreeBtn) {
    els.rotateTreeBtn.classList.toggle('hidden', !info.supported);
    els.rotateTreeBtn.dataset.orientation = info.orientation;
    els.rotateTreeBtn.classList.toggle('is-manual', !info.isAuto);
    els.rotateTreeBtn.title = `${info.ariaLabel} (O)`;
    els.rotateTreeBtn.setAttribute('aria-label', info.ariaLabel);
    els.rotateTreeBtn.setAttribute('aria-pressed', String(info.orientation === 'horizontal'));
  }
  if (els.rotateAxisBadge) {
    els.rotateAxisBadge.textContent = info.badgeLabel;
  }
  els.orientationBtns?.forEach(btn => {
    btn.classList.toggle('active', btn.dataset.orientMode === state.orientationMode);
  });
  if (els.optAutoRotate) {
    els.optAutoRotate.checked = state.autoRotateDeep !== false;
  }
  return info;
}

function syncViewTabUI() {
  const isMoreView = Boolean(MORE_VIEW_LABELS[state.view]);
  els.viewTabs?.forEach(t => {
    const active = t.dataset.view === state.view;
    t.classList.toggle('active', active);
    t.setAttribute('aria-selected', String(active));
  });
  if (els.moreViewsBtn) {
    els.moreViewsBtn.classList.toggle('active', isMoreView);
    els.moreViewsBtn.setAttribute('aria-selected', String(isMoreView));
  }
  if (els.moreViewsLabel) {
    els.moreViewsLabel.textContent = isMoreView ? MORE_VIEW_LABELS[state.view] : 'More';
  }
  els.moreViewItems?.forEach(item => {
    item.classList.toggle('active', item.dataset.view === state.view);
  });
  els.colorLensBtns?.forEach(btn => {
    btn.classList.toggle('active', btn.dataset.lens === (state.colorLens || 'branch'));
  });
}

function setActiveView(nextView) {
  if (!nextView) return;
  state.view = nextView;
  els.moreViewsMenu?.classList.add('hidden');
  els.moreViewsBtn?.setAttribute('aria-expanded', 'false');
  syncViewTabUI();
  renderAndFocus(true);
}

function updateGenerationControls() {
  const b = VIEW_BOUNDS[state.view] || { min: 2, max: 6 };
  const val = Math.max(b.min, Math.min(b.max, currentGen()));
  state.viewGens[state.view] = val;

  els.genSlider.min = String(b.min);
  els.genSlider.max = String(b.max);
  els.genSlider.value = String(val);

  const label = state.view === 'hourglass'
    ? `±${val} gen`
    : state.view === 'map' || state.view === 'timeline'
      ? `${val} deg`
      : state.view === 'bowtie'
        ? `${val} gen`
        : state.view === 'constellation'
          ? 'Family'
          : state.view === 'photos'
            ? 'Gallery'
            : `${val + 1} gen`;
  els.genValueLabel.textContent = label;
  els.dockGenLabel.textContent = label;
  if (els.mobileGenLabel) els.mobileGenLabel.textContent = label;
  els.genMinTick.textContent = state.view === 'hourglass' ? `±${b.min} gen` : `${b.min + 1} gen`;
  els.genMaxTick.textContent = state.view === 'hourglass' ? `±${b.max} gen` : `${b.max + 1} gen`;
  const noGenStepper = state.view === 'photos' || state.view === 'constellation';
  els.dockGenMinus.disabled = noGenStepper || val <= b.min;
  els.dockGenPlus.disabled = noGenStepper || val >= b.max;
  if (els.mobileGenMinus) els.mobileGenMinus.disabled = noGenStepper || val <= b.min;
  if (els.mobileGenPlus) els.mobileGenPlus.disabled = noGenStepper || val >= b.max;
  els.hudGenMobile?.classList.toggle('hidden', state.view === 'map' || noGenStepper);

  els.fanAngleGroup.classList.toggle('hidden', state.view !== 'fan');
  els.connectorStyleGroup.classList.toggle('hidden', ['fan', 'map', 'timeline', 'photos'].includes(state.view));
  els.optHeadersRow.classList.toggle('hidden', state.view !== 'pedigree');
  syncViewTabUI();
  syncOrientationUI();
}

function fmtPersonName(person, mask = state.maskLiving) {
  return displayName(person, mask, { usePreferredNames: state.showNicknames });
}

function updateBreadcrumbs() {
  const root = state.tree?.individuals.get(state.rootId);
  const name = root ? fmtPersonName(root, state.maskLiving) : '—';
  els.focusChipName.textContent = name;
  els.styleFocusSub.textContent = `Focus: ${name}`;
  els.breadcrumbPill.classList.toggle('hidden', state.history.length === 0);
}

function buildRenderOptions(forExport = false) {
  const orientInfo = getResolvedOrientation();
  return {
    view: state.view,
    generations: currentGen(),
    orientation: orientInfo.orientation,
    fanAngle: state.fanAngle,
    lineStyle: state.lineStyle,
    colorLens: state.colorLens || 'branch',
    theme: state.theme,
    crestPack: state.crestPack,
    customTheme: state.customTheme,
    showFlags: state.showFlags,
    showDates: state.showDates,
    showPlaces: state.showPlaces,
    showHeaders: state.showHeaders,
    showSources: state.showSources,
    showPets: state.showPets,
    showStepChildren: state.showStepChildren,
    usePreferredNames: state.showNicknames,
    posterFrame: forExport ? true : state.posterFrame,
    maskLiving: state.maskLiving,
    customTitle: state.customTitle,
    selectedId: forExport ? null : state.selectedId,
    highlightPathIds: forExport ? null : state.highlightPathIds,
    timeMachineSnap: forExport ? null : state.timeMachineSnap,
    mapFilters: state.mapFilters,
  };
}

function renderActivePhotoWall() {
  if (!els.photoWallLayer || !state.tree) return;
  const selfId = getSelfPersonIdForActiveVault() || state.rootId;
  renderPhotoWallInto(els.photoWallLayer, state.tree, {
    anchorId: selfId || state.rootId,
    maskLiving: state.maskLiving,
    usePreferredNames: state.showNicknames,
    activeFilter: state.photoWallFilter || 'all',
    searchQuery: state.photoWallQuery || '',
    onFilterChange: (nextFilter) => {
      state.photoWallFilter = nextFilter;
      renderActivePhotoWall();
    },
    onSearchChange: (nextQ) => {
      state.photoWallQuery = nextQ;
      renderActivePhotoWall();
      const inp = els.photoWallLayer.querySelector('#pw-search-input');
      if (inp) { inp.focus(); inp.setSelectionRange(nextQ.length, nextQ.length); }
    },
    onSelectPerson: (pid) => {
      openInspector(pid);
    },
    onOpenLightbox: (_lbItems, idx, pid) => {
      const item = _lbItems?.[idx];
      if (item?.petId && pid) {
        openPetLightbox(pid, item.petId);
      } else if (pid) {
        openPersonGalleryLightbox(pid, typeof item?.mediaIndex === 'number' && item.mediaIndex >= 0 ? { mediaIdx: item.mediaIndex } : {});
      }
    },
  });
  hydratePrivateMediaImages(els.photoWallLayer);
}

function teardownShireMapToolbar() {
  document.getElementById('shire-map-toolbar')?.remove();
}

function syncShireMapToolbar(rendered) {
  if (state.view !== 'map' || !rendered?.isShire || !els.stage) {
    teardownShireMapToolbar();
    return;
  }
  const mf = state.mapFilters || {};
  const region = mf.shireRegion || 'all';
  const loc = ['birth', 'latest', 'all'].includes(mf.locationMode) ? mf.locationMode : 'birth';
  const flows = mf.showFlows !== false;
  const quest = mf.questOverlay || 'both';
  const questLabels = {
    both: '🗺️ All Quests',
    bilbo: '🐉 Bilbo’s Quest',
    fellowship: '💍 Fellowship',
    none: '🗺️ Quests: Off',
  };
  const questOrder = ['both', 'bilbo', 'fellowship', 'none'];

  let bar = document.getElementById('shire-map-toolbar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'shire-map-toolbar';
    bar.className = 'shire-map-toolbar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Middle-earth Atlas Controls');
    els.stage.appendChild(bar);
  }

  bar.innerHTML = `
    <div class="live-map-seg" role="group" aria-label="Middle-earth region zoom">
      <button type="button" class="live-map-btn ${region === 'all' ? 'active' : ''}" data-shire-region="all" title="View all of Middle-earth">🌍 Middle-earth</button>
      <button type="button" class="live-map-btn ${region === 'shire' ? 'active' : ''}" data-shire-region="shire" title="Zoom into The Shire, its Four Farthings, Hobbiton, Buckland & Tuckborough">🌿 The Shire</button>
      <button type="button" class="live-map-btn ${region === 'wilderland' ? 'active' : ''}" data-shire-region="wilderland" title="Zoom into Rivendell, Misty Mountains, Mirkwood & Lonely Mountain">🏔️ Erebor</button>
      <button type="button" class="live-map-btn ${region === 'gondor' ? 'active' : ''}" data-shire-region="gondor" title="Zoom into Rohan, Minas Tirith & Mordor">👑 Gondor</button>
    </div>
    <div class="live-map-seg" role="group" aria-label="Mapped Shire locations">
      <button type="button" class="live-map-btn ${loc === 'birth' ? 'active' : ''}" data-shire-loc="birth" title="Show birthplaces across The Shire & Middle-earth">👶 Birth</button>
      <button type="button" class="live-map-btn ${loc === 'latest' ? 'active' : ''}" data-shire-loc="latest" title="Show later residences, Grey Havens & Undying Lands">📍 Havens</button>
      <button type="button" class="live-map-btn ${loc === 'all' ? 'active' : ''}" data-shire-loc="all" title="Show all life places and journeys">✨ All</button>
    </div>
    <button type="button" class="live-map-btn live-map-pill ${flows ? 'active' : ''}" id="shire-flows-btn" title="Toggle family migration arcs across Middle-earth">〰️ Paths</button>
    <button type="button" class="live-map-btn live-map-pill ${quest !== 'none' ? 'active' : ''}" id="shire-quest-cycle-btn" title="Cycle canonical Hobbit & Fellowship quest route overlays">${questLabels[quest] || questLabels.both}</button>
    <button type="button" class="live-map-btn live-map-pill shire-replay-cta" id="shire-replay-quests-btn" title="Open interactive Animated Quest Replay with painted watercolor scenes">▶ Replay Quests</button>
  `;

  bar.querySelectorAll('[data-shire-region]').forEach(btn => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.shireRegion || 'all';
      if (next === (state.mapFilters?.shireRegion || 'all')) {
        fitToViewport(true);
        return;
      }
      state.mapFilters = { ...state.mapFilters, shireRegion: next };
      renderAndFocus(true);
    });
  });

  bar.querySelectorAll('[data-shire-loc]').forEach(btn => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.shireLoc || 'birth';
      state.mapFilters = { ...state.mapFilters, locationMode: next };
      renderDiagram(true);
    });
  });

  bar.querySelector('#shire-flows-btn')?.addEventListener('click', () => {
    state.mapFilters = { ...state.mapFilters, showFlows: !(state.mapFilters?.showFlows !== false) };
    renderDiagram(true);
  });

  bar.querySelector('#shire-quest-cycle-btn')?.addEventListener('click', () => {
    const cur = state.mapFilters?.questOverlay || 'both';
    const next = questOrder[(questOrder.indexOf(cur) + 1) % questOrder.length];
    state.mapFilters = { ...state.mapFilters, questOverlay: next };
    renderDiagram(true);
  });

  bar.querySelector('#shire-replay-quests-btn')?.addEventListener('click', () => {
    openTripReplay();
  });
}

function renderDiagram(preserveTransform = true, animateCamera = false) {
  if (!state.tree || !state.rootId) return;
  updateGenerationControls();
  updateBreadcrumbs();

  if (state.view === 'photos') {
    teardownLiveMap();
    teardownShireMapToolbar();
    els.viewport?.classList.add('hidden');
    els.hudZoom?.classList.add('hidden');
    els.hudGenMobile?.classList.add('hidden');
    els.photoWallLayer?.classList.remove('hidden');
    renderActivePhotoWall();
    return;
  }

  els.photoWallLayer?.classList.add('hidden');
  els.viewport?.classList.remove('hidden');
  els.hudZoom?.classList.remove('hidden');

  const rendered = renderChart(state.tree, state.rootId, buildRenderOptions(false));
  state.lastRender = rendered;
  els.transformLayer.innerHTML = rendered.svg;

  const usingLiveMap = syncLiveMigrationMap(rendered);
  if (usingLiveMap) {
    teardownShireMapToolbar();
    return;
  }

  syncShireMapToolbar(rendered);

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
  const tmOpen = state.timeMachineActive;
  const shireToolbarOpen = state.view === 'map' && Boolean(state.lastRender?.isShire);
  return {
    top: shireToolbarOpen ? (mobile ? 148 : 156) : (mobile ? 96 : 104),
    bottom: mobile
      ? (inspOpen ? Math.round(window.innerHeight * 0.48) : (tmOpen ? 140 : 86))
      : (tmOpen ? 144 : 86),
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

function focusOnRoot(animate = true) {
  const rect = els.viewport.getBoundingClientRect();
  const ins = getSafeCanvasInsets();
  const availW = Math.max(180, rect.width - ins.left - ins.right);
  const availH = Math.max(180, rect.height - ins.top - ins.bottom);
  const cw = state.lastRender.width || 1200;
  const ch = state.lastRender.height || 800;
  const isVertical = state.lastRender.orientation === 'vertical';

  const fitScale = Math.min(availW / cw, availH / ch, 1.04);
  const minReadable = isMobileViewport() ? 0.64 : 0.72;

  if (fitScale >= minReadable || state.lastRender.preferFit) {
    fitToViewport(animate);
    return;
  }

  const fp = state.lastRender.focusPoint || { x: cw / 2, y: ch / 2 };
  const rootPos = state.lastRender.nodePositions?.[state.rootId];
  state.scale = minReadable;

  // Lifespan Timeline: anchor left portrait/name column cleanly inside the safe viewport inset!
  if (state.view === 'timeline') {
    const scaledW = cw * state.scale;
    state.tx = scaledW <= availW
      ? ins.left + (availW - scaledW) / 2
      : ins.left + 6;
    state.ty = ins.top - 4;
    applyTransform(animate);
    return;
  }

  if (isVertical) {
    // Center root horizontally and place top rows cleanly below the HUD so users scroll DOWN naturally
    const anchorX = rootPos ? rootPos.x : fp.x;
    const targetCenterX = ins.left + availW * 0.5;
    state.tx = targetCenterX - anchorX * state.scale;
    if (isMobileViewport() && rootPos) {
      const rootLeft = rootPos.x - (rootPos.w || 254) / 2;
      const minTxForRoot = ins.left + 6 - rootLeft * state.scale;
      if (state.tx + rootLeft * state.scale < ins.left + 4) {
        state.tx = minTxForRoot;
      }
    }
    if (state.view === 'hourglass') {
      const targetCenterY = ins.top + availH * 0.5;
      state.ty = targetCenterY - fp.y * state.scale;
    } else {
      state.ty = ins.top - 12;
    }
    applyTransform(animate);
    return;
  }

  if (isMobileViewport() && rootPos && (state.view === 'pedigree' || state.view === 'descendants')) {
    const rootLeft = rootPos.x - (rootPos.w || 254) / 2;
    state.tx = ins.left + 6 - rootLeft * state.scale;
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
let sheetBackdropOpenedAt = 0;
function syncBackdrop() {
  const styleOpen = !els.stylePanel.classList.contains('hidden');
  const inspOpen = !els.inspector.classList.contains('hidden');
  const needBackdrop = isMobileViewport() && (styleOpen || inspOpen);
  const wasHidden = els.sheetBackdrop.classList.contains('hidden');
  els.sheetBackdrop.classList.toggle('hidden', !needBackdrop);
  if (needBackdrop && wasHidden) {
    sheetBackdropOpenedAt = Date.now();
  }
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
  els.moreViewsMenu?.classList.add('hidden');
  els.moreViewsBtn?.setAttribute('aria-expanded', 'false');
}

function closeInspector(rerender = true) {
  els.inspector.classList.add('hidden');
  document.body.classList.remove('inspector-open');
  state.selectedId = null;
  syncBackdrop();
  if (rerender && state.tree) renderDiagram(true);
}

/* ---------- Rich Person Inspector ---------- */
function computeSmartReferenceAge(subject) {
  if (!subject?.birth?.date?.year) return 35;
  const bY = subject.birth.date.year;
  if (subject.death?.date?.year) {
    const exact = computeAgeAtDate(subject.birth.date, subject.death.date);
    return Math.max(0, Math.min(115, exact !== null ? exact : subject.death.date.year - bY));
  }
  if (bY < 1600) {
    // Historical or Shire Reckoning (e.g. Frodo leaving Bag End at 50!)
    const maxEv = (subject.events || []).reduce((m, e) => Math.max(m, e.date?.year || 0), bY);
    return maxEv > bY ? Math.min(85, maxEv - bY) : 50;
  }
  const now = new Date();
  const exact = computeAgeAtDate(subject.birth.date, {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  });
  return Math.max(0, Math.min(115, exact !== null ? exact : now.getFullYear() - bY));
}

function openInspector(personId) {
  const person = state.tree?.individuals.get(personId);
  if (!person) return;
  if (isMobileViewport()) setStylePanelOpen(false);
  closeDropdowns();

  state.selectedId = personId;
  renderDiagram(true);

  const activeNameMode = state.nameLabelMode || registry.getActive()?.manifest?.defaultNameLabelMode || 'birth';
  const activeNameLbl = getNameRecordLabel(activeNameMode);
  const story = generateLifeStory(person, state.tree, state.maskLiving, { usePreferredNames: state.showNicknames, nameLabelMode: activeNameMode });
  const masked = state.maskLiving && person.isLiving;
  const portraitPerm = getPortraitPermissionFor(person.id);
  const canEditPortrait = portraitPerm.mode === 'direct' || portraitPerm.mode === 'suggest';
  const activeVaultId = registry.getActive()?.id || state.tree?.meta?.vaultId || '';
  const selfId = getSelfPersonIdForActiveVault();
  const isMe = Boolean(selfId && selfId === person.id);

  const safePhotoUrl = (!masked && typeof person.photoDataUrl === 'string' && /^(?:data:image\/|blob:|https?:\/\/|\.?\/)/i.test(person.photoDataUrl.trim()))
    ? person.photoDataUrl.trim()
    : '';
  if (safePhotoUrl) {
    const slideCount = buildPersonLightboxSlides(person, { personName: story.name }).length;
    const moreHint = slideCount > 1 ? ` & browse all ${slideCount} photos` : ' larger';
    els.inspAvatar.innerHTML = `<img src="${escHtml(safePhotoUrl)}" alt="${escHtml(story.name)}" />`;
    els.inspAvatar.classList.add('has-photo');
    els.inspAvatar.title = `Click to view ${story.name}'s portrait${moreHint}`;
    els.inspAvatar.setAttribute('aria-label', `View ${story.name}'s portrait${moreHint}`);
  } else {
    els.inspAvatar.textContent = getInitials(person);
    els.inspAvatar.classList.remove('has-photo');
    els.inspAvatar.title = masked
      ? 'Living person masked in Privacy Mode'
      : (canEditPortrait
        ? `${portraitPerm.mode === 'suggest' ? 'Suggest' : 'Add'} a profile photo for ${story.name}`
        : portraitPerm.reason);
    els.inspAvatar.setAttribute('aria-label', masked ? 'Portrait hidden in Privacy Mode' : els.inspAvatar.title);
  }

  const shortPlace = (raw) => {
    const parts = String(raw || '').split(',').map(s => s.trim()).filter(Boolean);
    if (parts.length <= 2) return parts.join(', ');
    // Drop trailing USA / United States for compact eyebrow display
    const cleaned = /^(usa|united states|united states of america|us)$/i.test(parts[parts.length - 1])
      ? parts.slice(0, -1)
      : parts;
    if (cleaned.length <= 2) return cleaned.join(', ');
    return `${cleaned[0]}, ${cleaned[cleaned.length - 1]}`;
  };
  let flagHtml;
  if (masked) {
    flagHtml = `<span>Living · Privacy Mode</span>`;
  } else if (person.origin?.countryCode) {
    const originText = person.origin.state
      ? `${person.origin.state}, ${person.origin.countryName}`
      : person.origin.countryName;
    const hasBirthPlace = Boolean(person.birth?.place);
    const originPrefix = hasBirthPlace ? 'Born in' : 'Earliest record:';

    // Show a crisp secondary hint when their current residence (living) or later/passing place differs from origin!
    let laterHint = '';
    const resiEvents = (person.events || []).filter(e => (e.tag === 'RESI' || e.tag === 'ADDR') && e.place);
    const latestResi = resiEvents.length
      ? [...resiEvents].sort((a, b) => ((b.date?.endYear ?? b.date?.year ?? -1) - (a.date?.endYear ?? a.date?.year ?? -1)))[0]
      : null;
    const laterRaw = person.isLiving
      ? (latestResi?.place || '')
      : (person.death?.place || latestResi?.place || '');
    if (laterRaw) {
      const originCmp = (person.origin.state || person.origin.countryName || '').toLowerCase();
      if (originCmp && !laterRaw.toLowerCase().includes(originCmp)) {
        const laterLabel = person.isLiving ? 'Lives in' : (person.death?.place ? 'Passed in' : 'Later in');
        laterHint = ` · ${laterLabel} ${shortPlace(laterRaw)}`;
      }
    }
    flagHtml = `${renderInlineFlagHtml(person.origin.countryCode, 17, 11)} <span>${escHtml(`${originPrefix} ${originText}${laterHint}`)}</span>`;
  } else {
    flagHtml = `<span>Family Member</span>`;
  }
  els.inspFlagWrap.innerHTML = flagHtml;
  els.inspName.textContent = story.name;

  // Preferred / Current Name & configurable Birth/Legal/Recorded Name subtitle + AKA pills
  if (els.inspAkaLine) {
    if (masked) {
      els.inspAkaLine.innerHTML = '';
      els.inspAkaLine.classList.add('hidden');
    } else {
      const akaBits = [];
      if (person.name && person.name !== story.name) {
        akaBits.push(`<span class="insp-legal-label">${escHtml(activeNameLbl.short)}: ${escHtml(person.name)}</span>`);
      }
      const extraNicks = (person.nicknames || []).filter(nk =>
        !story.name.toLowerCase().includes(nk.toLowerCase()) || !state.showNicknames
      );
      for (const nk of extraNicks.slice(0, 3)) {
        akaBits.push(`<span class="aka-pill">AKA “${escHtml(nk)}”</span>`);
      }
      const hasAnyNick = Boolean(person.preferredName || (person.nicknames && person.nicknames.length > 0));
      akaBits.push(`<button id="insp-edit-nick-btn" class="aka-edit-link" type="button" title="Set preferred name or nickname">${hasAnyNick ? '✏️ Edit nickname' : '+ Nickname'}</button>`);
      if (canEditPortrait) {
        const photoBtnLabel = portraitPerm.mode === 'suggest'
          ? '📷 Suggest photo'
          : (person.photoDataUrl ? '📷 Change photo' : '📷 Add photo');
        akaBits.push(`<button id="insp-add-photo-btn" class="aka-edit-link" type="button" title="${escHtml(portraitPerm.reason)}">${photoBtnLabel}</button>`);
      }
      if (activeVaultId) {
        akaBits.push(`<button id="insp-self-link-btn" class="self-link-pill ${isMe ? 'is-me' : ''}" type="button" title="${isMe ? 'Linked as your profile in this tree (enables portrait suggestions for you & your descendants)' : 'Mark this node as your own profile so you can suggest portraits for yourself and your descendants'}">${isMe ? '✓ That’s Me' : '🙋 That’s Me'}</button>`);
      }
      els.inspAkaLine.innerHTML = akaBits.join('');
      els.inspAkaLine.classList.remove('hidden');
      els.inspAkaLine.querySelector('#insp-edit-nick-btn')?.addEventListener('click', () => {
        renderAddContributionModal({
          person,
          registry,
          bridgeClient,
          activeVault: registry.getActive(),
          selfPersonId: getSelfPersonIdForActiveVault(),
          initialTab: 'fact',
          initialFactTag: 'NAME|Preferred Name / Nickname',
          openModal,
          closeModal,
          showToast,
          onSaved: () => {
            syncDraftBadge();
            renderDiagram(true);
            openInspector(person.id);
          },
        });
      });
      els.inspAkaLine.querySelector('#insp-add-photo-btn')?.addEventListener('click', () => {
        promptProfilePhotoUpload(person);
      });
      els.inspAkaLine.querySelector('#insp-self-link-btn')?.addEventListener('click', () => {
        if (!activeVaultId) return;
        const nextMap = { ...(state.selfPersonByVault || {}) };
        if (isMe) {
          delete nextMap[activeVaultId];
          showToast('Cleared your "That’s Me" profile link for this tree.');
        } else {
          nextMap[activeVaultId] = person.id;
          showToast(`Linked ${story.name} as your profile — you can now suggest portraits for yourself & your descendants!`);
        }
        state.selfPersonByVault = nextMap;
        persistCurrentPrefs();
        openInspector(person.id);
      });
    }
  }

  els.inspLifespan.textContent = [
    formatLifespan(person, state.maskLiving),
    person.citationCount > 0 ? `${person.citationCount} source${person.citationCount === 1 ? '' : 's'}` : 'No citations yet',
  ].filter(Boolean).join(' · ');

  els.inspMakeRootBtn.disabled = (personId === state.rootId);
  els.inspMakeRootBtn.querySelector('span').textContent = personId === state.rootId ? 'Current Focus' : 'Center Tree Here';

  const { father, mother } = getParentPair(person, state.tree.families, state.tree.individuals);
  const spGroups = getSpousesAndChildren(person, state.tree.families, state.tree.individuals);
  const siblings = getSiblings(person, state.tree.families, state.tree.individuals);
  const stepParents = getStepParentsForPerson(person, state.tree.families, state.tree.individuals);
  const stepChildren = getStepChildrenForPerson(person, state.tree.families, state.tree.individuals);
  const halfSiblings = getHalfSiblingsForPerson(person, state.tree.families, state.tree.individuals);
  const stepSiblings = getStepSiblingsForPerson(person, state.tree.families, state.tree.individuals);
  const relChips = [];
  if (father) relChips.push({ role: 'Father', p: father });
  if (mother) relChips.push({ role: 'Mother', p: mother });
  for (const { stepParent } of stepParents) {
    relChips.push({ role: stepParent.sex === 'F' ? 'Step-mother' : stepParent.sex === 'M' ? 'Step-father' : 'Step-parent', p: stepParent, accent: true });
  }
  for (const g of spGroups) {
    if (g.spouse) relChips.push({ role: 'Spouse', p: g.spouse });
    for (const ch of g.children) relChips.push({ role: 'Child', p: ch });
  }
  for (const { child } of stepChildren) {
    relChips.push({ role: child.sex === 'F' ? 'Step-daughter' : child.sex === 'M' ? 'Step-son' : 'Step-child', p: child, accent: true });
  }
  for (const sib of siblings.slice(0, 6)) {
    relChips.push({ role: 'Sibling', p: sib });
  }
  for (const hs of halfSiblings.slice(0, 4)) {
    relChips.push({ role: hs.sex === 'F' ? 'Half-sister' : hs.sex === 'M' ? 'Half-brother' : 'Half-sibling', p: hs });
  }
  for (const { sibling } of stepSiblings.slice(0, 4)) {
    relChips.push({ role: sibling.sex === 'F' ? 'Step-sister' : sibling.sex === 'M' ? 'Step-brother' : 'Step-sibling', p: sibling, accent: true });
  }

  let html = '';

  // Always-On "How I'm Related" Kinship Badge + Lived Overlap + 1-Click Trace Connection on Tree!
  const kinshipAnchorId = selfId || state.rootId;
  if (!masked && kinshipAnchorId && kinshipAnchorId !== person.id) {
    const kp = computeKinshipPath(state.tree, kinshipAnchorId, person.id);
    if (kp?.found) {
      const anchorP = state.tree.individuals.get(kinshipAnchorId);
      const anchorPrefix = selfId
        ? 'Your'
        : `${(anchorP?.preferredName || anchorP?.given || 'Focus').split(' ')[0]}’s`;
      const ov = computeLifeOverlap(anchorP, person, { maskLiving: state.maskLiving });
      html += `<div class="kinship-live-banner">
        <div class="kinship-live-copy">
          <span class="kinship-live-eyebrow">🌿 ${escHtml(anchorPrefix)} Relation · ${kp.hops} step${kp.hops === 1 ? '' : 's'}</span>
          <strong>${escHtml(kp.shortBadge || kp.label)}</strong>
          ${ov?.label ? `<span class="kinship-overlap-sub">⏳ ${escHtml(ov.label)}</span>` : ''}
        </div>
        <button class="btn-pill btn-pill-secondary" type="button" data-trace-kinship="${escHtml(kinshipAnchorId)}::${escHtml(person.id)}" style="height:28px;font-size:11.5px;white-space:nowrap">✨ Trace on Tree</button>
      </div>`;
    }
  }

  // Immediate Family + Typed Companions
  if (relChips.length > 0 || (!masked && person.relations?.length > 0)) {
    const customChips = !masked ? (person.relations || []).map(r => {
      const target = state.tree.individuals.get(r.targetId);
      if (!target) return '';
      return `<button class="rel-chip rel-chip-accent" type="button" data-jump-id="${escHtml(target.id)}"><small>${escHtml(r.label)}</small><span>${escHtml(fmtPersonName(target, state.maskLiving))}</span></button>`;
    }).join('') : '';

    html += `<div class="insp-section">
      <h3>Family &amp; Companions</h3>
      <div class="rel-chips">
        ${relChips.map(r => `<button class="rel-chip${r.accent ? ' rel-chip-accent' : ''}" type="button" data-jump-id="${escHtml(r.p.id)}"><small>${escHtml(r.role)}</small><span>${escHtml(fmtPersonName(r.p, state.maskLiving))}</span></button>`).join('')}
        ${customChips}
      </div>
    </div>`;
  }

  // "At Your Age..." Mirror (life milestone + Side-by-Side Age-Matched Photo within ±1–2 yrs under 18 or ±5–10 yrs 18+!)
  if (!masked && personId !== state.rootId) {
    const subject = state.tree.individuals.get(state.rootId);
    const refAge = computeSmartReferenceAge(subject);
    const mirror = computeAtYourAgeMirror(state.tree, state.rootId, personId, { referenceAge: refAge });
    if (mirror && mirror.highlights.length > 0) {
      const top = mirror.highlights[0];
      const mp = mirror.matchedPhoto;
      let photoMirrorHtml = '';
      if (mp && mp.media?.previewUrl) {
        const subName = fmtPersonName(subject, state.maskLiving);
        const relName = fmtPersonName(person, state.maskLiving);
        const needsAuth = isPrivateVaultFileUrl(mp.media.previewUrl);
        const relImgAttrs = needsAuth
          ? `src="${TRANSPARENT_PIXEL}" data-auth-src="${escHtml(mp.media.previewUrl)}"`
          : `src="${escHtml(mp.media.previewUrl)}"`;
        const deltaNote = mp.deltaYears === 0
          ? 'exact year'
          : `±${mp.deltaYears} yr${mp.deltaYears === 1 ? '' : 's'}`;
        const subThumb = subject?.photoDataUrl
          ? `<img src="${subject.photoDataUrl}" alt="${escHtml(subName)}" />`
          : `<span>${escHtml(getInitials(subject))}</span>`;
        photoMirrorHtml = `<div class="mirror-photo-compare">
          <div class="mirror-photo-tile">
            <div class="mirror-photo-frame">${subThumb}</div>
            <div class="mirror-photo-cap"><strong>${escHtml(subName.split(' ')[0])}</strong><span>Age ${mirror.age}</span></div>
          </div>
          <div class="mirror-photo-vs" aria-hidden="true">↔</div>
          <button type="button" class="mirror-photo-tile mirror-photo-btn" data-lightbox-idx="${mp.mediaIndex}" title="View ${escHtml(relName)} in ${mp.photoYear} full size">
            <div class="mirror-photo-frame"><img ${relImgAttrs} alt="${escHtml(mp.media.title || `${relName} in ${mp.photoYear}`)}" /></div>
            <div class="mirror-photo-cap"><strong>${escHtml(relName.split(' ')[0])} · ${mp.photoYear}</strong><span>${mp.ageAtPhoto !== null ? `Age ${mp.ageAtPhoto} · ` : ''}${deltaNote}</span></div>
          </button>
        </div>`;
      }
      html += `<div class="mirror-card">
        <div class="mirror-eyebrow">At ${escHtml(fmtPersonName(subject, state.maskLiving))}'s Age (${mirror.age}) · Year ${mirror.targetYear}${mp ? ` · Photo Match (${mirror.photoWindowLabel})` : ''}</div>
        <div class="mirror-text">${escHtml(top.label)}${top.detail ? ` — ${escHtml(top.detail)}` : ''}</div>
        ${photoMirrorHtml}
      </div>`;
    }
  }

  // Life Story Draft
  html += `<div class="insp-section">
    <h3>Life Story Draft</h3>
    <p class="story-lead">${escHtml(story.summary)}</p>
  </div>`;

  // 1-Question Low-Friction Memory Prompt for profiles with 0 stories yet!
  const allStories = !masked ? (person.stories || []) : [];
  if (!masked && allStories.length === 0) {
    const firstNm = (person.preferredName || person.given || story.name).split(' ')[0];
    html += `<div class="memory-prompt-card">
      <div class="memory-prompt-q">💭 What do you remember most about <strong>${escHtml(firstNm)}</strong>?</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
        <button class="btn-pill btn-pill-secondary" type="button" data-quick-memory-prompt="${escHtml(person.id)}" style="height:28px;font-size:11.5px">💌 Write a Memory</button>
        <button class="btn-pill btn-pill-secondary" type="button" data-quick-memory-prompt="${escHtml(person.id)}" style="height:28px;font-size:11.5px">🎙️ Record 60s Voice</button>
      </div>
    </div>`;
  }

  // Family Pets (with clickable Pet Photos & Lightbox!)
  if (!masked && person.pets?.length > 0) {
    html += `<div class="insp-section">
      <div class="insp-section-head">
        <h3>Family Pets 🐾 (${person.pets.length})</h3>
        <button class="map-pin-link" type="button" data-add-pet-for="${escHtml(person.id)}">+ Add Pet</button>
      </div>
      <div class="rich-card-list">
        ${person.pets.map((pt, idx) => {
          const hasPhoto = Boolean(pt.photoDataUrl || pt.photoUrl);
          let thumbHtml = '<span aria-hidden="true">🐾</span>';
          if (pt.photoDataUrl) {
            thumbHtml = `<img src="${pt.photoDataUrl}" alt="${escHtml(pt.name)}" />`;
          } else if (pt.photoUrl) {
            const needsAuth = isPrivateVaultFileUrl(pt.photoUrl);
            thumbHtml = needsAuth
              ? `<img src="${TRANSPARENT_PIXEL}" data-auth-src="${escHtml(pt.photoUrl)}" alt="${escHtml(pt.name)}" />`
              : `<img src="${escHtml(pt.photoUrl)}" alt="${escHtml(pt.name)}" />`;
          }
          return `<div class="rich-card pet-rich-card">
            ${hasPhoto
              ? `<button class="pet-thumb-btn" type="button" data-pet-photo-idx="${idx}" title="Click to view ${escHtml(pt.name)} larger">${thumbHtml}</button>`
              : `<div class="pet-thumb-btn" aria-hidden="true">${thumbHtml}</div>`}
            <div class="pet-card-content">
              <div class="rich-card-head">
                <strong>🐾 ${escHtml(pt.name)}</strong>
                <span class="sev-pill sev-info">${escHtml([pt.species, pt.breed].filter(Boolean).join(' · ') || 'Pet')}</span>
              </div>
              ${pt.dates ? `<div class="rich-card-sub">${escHtml(pt.dates)}</div>` : ''}
              ${pt.story ? `<p class="rich-card-body">${escHtml(pt.story)}</p>` : ''}
            </div>
          </div>`;
        }).join('')}
      </div>
    </div>`;
  }

  // Works, Film/TV Media Credits, Publications, Citations & Awards (with inline YouTube preview!)
  if (!masked && person.works?.length > 0) {
    const mediaCount = person.works.filter(w => isMediaCreditKind(w.kind)).length;
    const worksHeading = mediaCount === person.works.length
      ? 'Film, TV &amp; Media Credits'
      : (mediaCount > 0 ? 'Works, Media Credits &amp; Awards' : 'Publications, Citations &amp; Awards');
    html += `<div class="insp-section">
      <div class="insp-section-head">
        <h3>${worksHeading} (${person.works.length})</h3>
        <button class="map-pin-link" type="button" data-add-work-for="${escHtml(person.id)}">+ Add</button>
      </div>
      <div class="rich-card-list">
        ${person.works.map((w, idx) => {
          const metaLine = [w.venue, w.year, w.role].filter(Boolean).join(' · ');
          const linkBadges = getWorkLinks(w);
          const docSrc = w.documentUrl || w.documentDataUrl || '';
          const ytId = getWorkYouTubeId(w);
          return `<div class="rich-card">
            <div class="rich-card-head">
              <strong>${escHtml(w.title)}</strong>
              <span class="sev-pill sev-info">${escHtml(w.kind || 'Work')}</span>
            </div>
            ${metaLine ? `<div class="rich-card-sub">${escHtml(metaLine)}</div>` : ''}
            ${w.detail ? `<p class="rich-card-body">${escHtml(w.detail)}</p>` : ''}
            ${(linkBadges.length > 0 || docSrc || ytId) ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
              ${ytId ? `<button class="btn-pill btn-pill-primary" type="button" data-insp-play-yt="${escHtml(ytId)}" data-yt-slot="insp-yt-${idx}" style="height:24px;font-size:11px;padding:0 9px">▶ Play Clip</button>` : ''}
              ${linkBadges.map(b => `<a class="map-pin-link" href="${escHtml(b.href)}" target="_blank" rel="noopener noreferrer">${b.icon} ${escHtml(b.label)} ↗</a>`).join('')}
              ${docSrc ? `<button class="map-pin-link" type="button" data-open-work-doc="${idx}">📄 View Saved Copy ↗</button>` : ''}
            </div>` : ''}
            ${ytId ? `<div id="insp-yt-${idx}" class="hidden" style="margin-top:8px"></div>` : ''}
          </div>`;
        }).join('')}
      </div>
    </div>`;
  }

  // Heirlooms
  if (!masked && person.heirlooms?.length > 0) {
    html += `<div class="insp-section">
      <h3>Heirlooms &amp; Artifacts (${person.heirlooms.length})</h3>
      <div class="rich-card-list">
        ${person.heirlooms.map(hl => `<div class="rich-card">
          <div class="rich-card-head">
            <strong>✦ ${escHtml(hl.name)}</strong>
          </div>
          ${hl.provenance ? `<div class="rich-card-sub">${escHtml(hl.provenance)}</div>` : ''}
          ${hl.note ? `<p class="rich-card-body">${escHtml(hl.note)}</p>` : ''}
        </div>`).join('')}
      </div>
    </div>`;
  }

  // DNA / Heritage Breakdown
  if (!masked && person.dna?.ethnicity?.length > 0) {
    html += `<div class="insp-section">
      <h3>Lineage &amp; DNA Summary</h3>
      <div class="rich-card">
        <div class="rich-card-sub" style="margin-bottom:6px">${escHtml(person.dna.provider || 'Heritage Summary')}</div>
        ${person.dna.ethnicity.map(e => `<div class="dna-bar-row">
          <div class="dna-bar-top"><span>${escHtml(e.region)}</span><strong>${e.pct}%</strong></div>
          <div class="origin-track"><div class="origin-fill" style="width:${e.pct}%;background:var(--brass)"></div></div>
        </div>`).join('')}
      </div>
    </div>`;
  }

  // Vault / Draft Stories + Family Lore + Private Voice Audio + GEDCOM Notes
  if (allStories.length > 0 || story.notes.length > 0) {
    const catBadge = (cat) => {
      if (cat === 'family_lore') return '<span class="story-cat-pill cat-lore">📜 Family Lore</span>';
      if (cat === 'life_story') return '<span class="story-cat-pill cat-life">📖 Life Story</span>';
      if (cat === 'medical') return '<span class="story-cat-pill cat-med">❤️ Health Note</span>';
      return '<span class="story-cat-pill cat-mem">💌 Memory</span>';
    };
    html += `<div class="insp-section">
      <h3>Stories, Lore &amp; Notes (${allStories.length + story.notes.length})</h3>
      ${allStories.map(st => {
        const rawAudio = st.audioDataUrl || st.audioUrl || '';
        const audioHtml = rawAudio
          ? (isPrivateVaultFileUrl(rawAudio)
            ? `<audio controls data-auth-src="${escHtml(rawAudio)}" style="width:100%;height:32px;margin-top:6px"></audio>`
            : `<audio controls src="${escHtml(rawAudio)}" style="width:100%;height:32px;margin-top:6px"></audio>`)
          : '';
        return `<div class="note-box ${st.category === 'family_lore' ? 'note-box-lore' : ''}">
          <div class="story-meta">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">${catBadge(st.category)}<strong>${escHtml(st.title)}</strong></div>
            <span>${escHtml([st.author, st.date].filter(Boolean).join(' · '))}</span>
          </div>
          <div class="story-body-text">${escHtml(st.body)}</div>
          ${audioHtml}
        </div>`;
      }).join('')}
      ${story.notes.map(n => `<div class="note-box">${escHtml(n)}</div>`).join('')}
    </div>`;
  }

  // Linked GEDCOM Media & Scanned Archival Documents (visual gallery when loaded + Load Photos trigger!)
  if (!masked && person.media?.length > 0) {
    const visualItems = [];
    const textOnlyItems = [];
    person.media.forEach((m, idx) => {
      if (m.previewUrl) visualItems.push({ m, idx });
      else textOnlyItems.push({ m, idx });
    });
    const loadBtnHtml = (textOnlyItems.length > 0 || !state.tree.meta?.isDemo)
      ? `<button class="map-pin-link" type="button" data-load-media-folder="1" title="Select your RootsMagic / Family Tree Maker media folder locally">📷 Load Photos</button>`
      : '';
    html += `<div class="insp-section">
      <div class="insp-section-head">
        <h3>Media &amp; Scans (${person.media.length})</h3>
        ${loadBtnHtml}
      </div>
      ${visualItems.length > 0 ? `<div class="media-gallery-grid">
        ${visualItems.slice(0, 12).map(({ m, idx }) => {
          const isDoc = m.isDocument ?? isLikelyDocumentScan(m, m.file);
          const badge = m.isPrimary ? 'Primary' : (isDoc ? 'Scan' : 'Photo');
          const needsAuth = isPrivateVaultFileUrl(m.previewUrl);
          const fallbackAttr = (m.isPrimary && person.photoDataUrl) ? ` data-fallback-src="${escHtml(person.photoDataUrl)}"` : '';
          const initialSrc = (needsAuth && m.isPrimary && person.photoDataUrl) ? escHtml(person.photoDataUrl) : TRANSPARENT_PIXEL;
          const imgAttrs = needsAuth
            ? `src="${initialSrc}" data-auth-src="${escHtml(m.previewUrl)}"${fallbackAttr}`
            : `src="${escHtml(m.previewUrl)}" loading="lazy"`;
          return `<button class="media-thumb-card" type="button" data-lightbox-idx="${idx}" title="Click to inspect full-size, tag faces, or set as portrait">
            <div class="media-thumb-wrap">
              <img class="media-thumb-img" ${imgAttrs} alt="${escHtml(m.title || 'Attached Media')}" />
              <span class="media-thumb-badge">${badge}</span>
            </div>
            <span class="media-thumb-caption">${escHtml(m.title || m.file || 'Attached Media')}</span>
          </button>`;
        }).join('')}
      </div>` : ''}
      ${textOnlyItems.length > 0 ? `<div class="media-tag-list">
        ${textOnlyItems.slice(0, 10).map(({ m }) => `<div class="media-tag-item">
          <div>
            <strong>${escHtml(m.title || m.file || 'Attached Media')}</strong>
            ${m.description ? `<span>${escHtml(m.description)}</span>` : ''}
          </div>
          <span class="sev-pill sev-info">${escHtml(m.mtype || m.form || 'media')}</span>
        </div>`).join('')}
      </div>` : ''}
    </div>`;
  }

  const renderEventItem = (ev) => {
    if (ev._isWorldHistory) {
      return `<li class="timeline-item timeline-item-world">
        <div class="tl-head">
          <span class="tl-label">🌍 ${escHtml(ev.label)}</span>
          <span class="tl-date">${escHtml(ev.date)}</span>
        </div>
        ${ev.detail ? `<div class="tl-meta">${escHtml(ev.detail)}</div>` : ''}
      </li>`;
    }
    const pl = (ev.place || '').trim();
    const mapQueryPlace = pl.replace(/\s*\(also recorded:[^)]*\)\s*$/i, '').trim();
    const mapLinks = buildPlaceMapLinks(mapQueryPlace);
    const metaText = [ev.detail, ev.place].filter(Boolean).join(' · ');
    return `<li class="timeline-item">
      <div class="tl-head">
        <span class="tl-label">${escHtml(ev.label)}</span>
        ${ev.date ? `<span class="tl-date">${escHtml(ev.date)}</span>` : ''}
      </div>
      ${metaText ? `<div class="tl-place-row">
        <div class="tl-meta">${escHtml(metaText)}</div>
        ${mapLinks ? `<div class="tl-map-links">
          <a class="map-pin-link" href="${mapLinks.mapsUrl}" target="_blank" rel="noopener noreferrer" title="Open in Google Maps">Map ↗</a>
          <a class="map-pin-link" href="${mapLinks.streetViewUrl}" target="_blank" rel="noopener noreferrer" title="Open in Google Street View">Street ↗</a>
        </div>` : ''}
      </div>` : ''}
    </li>`;
  };

  // Tagged Family Trips & Custom Journeys (1-tap replay!)
  const taggedTrips = !masked
    ? (state.tree.trips || []).filter(t => (t.participants || []).includes(personId))
    : [];
  if (taggedTrips.length > 0) {
    html += `<div class="insp-section">
      <h3>Tagged Trips &amp; Journeys (${taggedTrips.length})</h3>
      <div class="rel-chips">
        ${taggedTrips.map(t => `<button class="rel-chip rel-chip-accent" type="button" data-replay-trip-id="${escHtml(t.id)}" title="Replay ${escHtml(t.title)}"><span>🗺️ ${escHtml(t.title)}</span><small>${(t.stops || []).length} stops</small></button>`).join('')}
      </div>
    </div>`;
  }

  // Chronological Timeline (dated events + optional World History interleave!) + Maps + Street View + Trip Replay trigger
  if (story.timeline.length > 0) {
    const uniqueRealPlaces = [];
    for (const ev of story.timeline) {
      const pl = (ev.place || '').trim();
      if (pl && !isNonGeographicPlace(pl) && !uniqueRealPlaces.includes(pl)) {
        uniqueRealPlaces.push(pl);
      }
    }
    const hasVaultTrip = taggedTrips.length > 0;
    const personTrip = buildTripFromPerson(state.tree, personId, state.maskLiving, GEO_HELPERS);
    const canReplayTrip = hasVaultTrip || (personTrip && personTrip.stops.length >= 2);
    const journeyLink = uniqueRealPlaces.length >= 2
      ? `<a class="map-pin-link" href="https://www.google.com/maps/dir/${uniqueRealPlaces.slice(0, 8).map(p => encodeURIComponent(p)).join('/')}" target="_blank" rel="noopener noreferrer" title="Open chronological life journey route in Google Maps">Journey (${Math.min(8, uniqueRealPlaces.length)}) ↗</a>`
      : '';
    const replayBtn = canReplayTrip
      ? `<button class="map-pin-link" type="button" data-replay-person="${escHtml(personId)}">▶ Life Chapters</button>`
      : '';

    const parseYr = (d) => {
      const m = String(d || '').match(/\b(\d{3,4})\b/);
      return m ? parseInt(m[1], 10) : null;
    };
    const bYr = person.birth?.date?.year || parseYr(story.timeline[0]?.date);
    const dYr = person.death?.date?.year || (person.isLiving ? new Date().getFullYear() : (bYr ? bYr + 75 : null));
    const shireTree = isFictionalShireTree(state.tree);
    const worldEvents = (state.showWorldHistory && bYr)
      ? getHistoricalContextForSpan(bYr, dYr || bYr + 75, { isShire: shireTree }).slice(0, 12).map(h => ({
          label: h.title,
          date: h.displayYear || String(h.year),
          detail: h.region || 'World Context',
          _sortYr: h.year,
          _isWorldHistory: true,
        }))
      : [];

    const combinedTimeline = worldEvents.length > 0
      ? [
          ...story.timeline.map((ev, i) => ({ ...ev, _sortYr: parseYr(ev.date) ?? 9999, _ord: i })),
          ...worldEvents.map((ev, i) => ({ ...ev, _ord: 1000 + i })),
        ].sort((a, b) => (a._sortYr - b._sortYr) || (a._ord - b._ord))
      : story.timeline;

    const worldToggleBtn = bYr
      ? `<button class="map-pin-link ${state.showWorldHistory ? 'active-chip' : ''}" type="button" data-toggle-world-history="1" title="Toggle historical world events during this lifetime">🌍 World History${state.showWorldHistory ? ' ✓' : ''}</button>`
      : '';

    html += `<div class="insp-section">
      <div class="insp-section-head">
        <h3>Chronological Timeline (${story.timeline.length})</h3>
        <div style="display:flex;gap:5px;flex-wrap:wrap">${worldToggleBtn}${replayBtn}${journeyLink}</div>
      </div>
      <ul class="timeline-list">
        ${combinedTimeline.map(renderEventItem).join('')}
      </ul>
    </div>`;
  }

  // Additional Undated Life Facts & Records (kept separate so they never sort after Death!)
  if (story.undatedFacts?.length > 0) {
    html += `<div class="insp-section">
      <h3>Additional Life Facts &amp; Undated Records (${story.undatedFacts.length})</h3>
      <ul class="timeline-list">
        ${story.undatedFacts.map(renderEventItem).join('')}
      </ul>
    </div>`;
  }

  // Ancestry.com & Historical Research Deep Links + Extracted Citation URLs (Find A Grave / Newspapers.com)
  const researchLinks = !masked ? buildResearchLinks(person) : [];
  const allRecordLinks = !masked
    ? [...(person.externalLinks || []), ...(person.ancestryRecords || [])]
    : [];
  if (researchLinks.length > 0 || allRecordLinks.length > 0) {
    html += `<div class="insp-section">
      <h3>Ancestry &amp; Archival Research</h3>
      <div class="rel-chips">
        ${researchLinks.map(l => `<a class="rel-chip ${l.primary ? 'rel-chip-accent' : ''}" href="${l.url}" target="_blank" rel="noopener noreferrer"><span>${escHtml(l.label)} ↗</span></a>`).join('')}
      </div>
      ${allRecordLinks.length > 0 ? `<ul class="source-list" style="margin-top:8px">
        ${allRecordLinks.slice(0, 12).map(r => `<li><a class="ext-link" href="${r.url}" target="_blank" rel="noopener noreferrer">${escHtml(r.title)} ↗</a></li>`).join('')}
      </ul>` : ''}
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
  hydratePrivateMediaImages(els.inspectorBody);
  els.inspector.classList.remove('hidden');
  document.body.classList.add('inspector-open');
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
    img.onload = async () => {
      const size = 360;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      const minSide = Math.min(img.width, img.height);
      const sx = (img.width - minSide) / 2;
      const sy = Math.max(0, (img.height - minSide) * 0.25);
      ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
      await applyPortraitUpdate(person, dataUrl);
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

/* ---------- Modals Lifecycle (with cleanup hook for animations) ---------- */
let modalCleanupFn = null;

function openModal(title, subtitle, bodyHtml) {
  const wasClosed = els.modalBackdrop.classList.contains('hidden');
  if (modalCleanupFn) {
    try { modalCleanupFn(); } catch {}
    modalCleanupFn = null;
  }
  closeDropdowns();
  if (!els.stylePanel.classList.contains('hidden')) {
    setStylePanelOpen(false);
  }
  els.modalTitle.textContent = title;
  els.modalSubtitle.textContent = subtitle;
  els.modalBody.innerHTML = bodyHtml;
  els.modalBackdrop.classList.remove('hidden');
  if (wasClosed && typeof window !== 'undefined' && window.history?.pushState) {
    try {
      window.history.pushState({ ftsModal: true, ftsVaultId: state.activeVaultId || '' }, '');
    } catch {}
  }
  return els.modalBody;
}

function closeModal() {
  if (modalCleanupFn) {
    try { modalCleanupFn(); } catch {}
    modalCleanupFn = null;
  }
  els.modalBackdrop.classList.add('hidden');
}

function openTripReplay(forPersonId = null, customTrip = null) {
  renderTripReplayModal({
    tree: state.tree,
    rootId: forPersonId || state.rootId,
    currentUserPersonId: getSelfPersonIdForActiveVault(),
    maskLiving: state.maskLiving,
    initialTrip: customTrip,
    registry,
    openModal,
    showToast,
    resolvePrivateMediaUrl,
    hydratePrivateMedia: hydratePrivateMediaImages,
    onCleanupRegister: (fn) => { modalCleanupFn = fn; },
    onSavedDraft: syncDraftBadge,
    onOpenGoogleCalendarImport: () => openIntegrationsHub('workspace'),
  });
}

function openUtilitiesHub(initialTab = 'exports') {
  renderUtilitiesModal({
    tree: state.tree,
    rootId: state.rootId,
    initialTab,
    openModal,
    showToast,
    onAttachExifPhoto: (pid, item) => {
      registry.setDraftPortrait(pid, item.previewUrl);
      if (item.exif?.dateTaken) {
        registry.addDraftFact(pid, {
          tag: 'EVEN',
          label: 'Photo Taken',
          date: item.exif.dateTaken.slice(0, 10),
          value: item.fileName,
          place: item.exif.lat !== null ? `${item.exif.lat.toFixed(4)}, ${item.exif.lng.toFixed(4)}` : '',
        });
      }
      syncDraftBadge();
      renderDiagram(true);
      const p = state.tree.individuals.get(pid);
      showToast(`Attached photo to ${displayName(p, false)}!`);
    },
    onStageContactFacts: (items) => {
      for (const item of items || []) {
        registry.addDraftFact(item.personId, {
          tag: item.tag || 'BIRT',
          label: item.label || (item.tag ? item.tag : 'Birth'),
          date: item.date || item.contactBirthday || '',
          value: item.value !== undefined ? item.value : 'Imported from Contacts Audit',
          place: item.place || '',
        });
      }
      syncDraftBadge();
      renderDiagram(true);
    },
    onOpenGeneratedTrip: (trip) => openTripReplay(null, trip),
    onTriggerMediaFolder: () => {
      closeModal();
      els.mediaFolderInput?.click();
    },
  });
}

let guidedTour = null;
function getGuidedTour() {
  if (guidedTour) return guidedTour;
  guidedTour = createGuidedTourController({
    getContext: () => ({
      rootId: state.rootId,
      openRootInspector: () => {
        if (state.rootId) openInspector(state.rootId);
        return '#inspector-drawer';
      },
      previewView: (nextView) => {
        state.view = nextView;
        els.viewTabs.forEach(t => {
          const active = t.dataset.view === nextView;
          t.classList.toggle('active', active);
          t.setAttribute('aria-selected', String(active));
        });
        renderAndFocus(true);
        return null;
      },
      toggleStylePreview: () => {
        const opening = els.stylePanel.classList.contains('hidden');
        setStylePanelOpen(opening);
        return opening ? '#style-panel' : null;
      },
      openExplorePreview: () => {
        const opening = els.insightsDropdown.classList.contains('hidden');
        closeDropdowns();
        if (opening) {
          els.insightsDropdown.classList.remove('hidden');
          els.insightsBtn.setAttribute('aria-expanded', 'true');
          return '#insights-dropdown';
        }
        return null;
      },
    }),
    onBeforeStep: () => {
      closeDropdowns();
      setStylePanelOpen(false);
      closeInspector(false);
    },
    onPersistTourState: (patch) => {
      state.tourWelcomeVersion = Math.max(state.tourWelcomeVersion || 0, Number(patch.tourWelcomeVersion) || 0);
      state.tourSigninVersion = Math.max(state.tourSigninVersion || 0, Number(patch.tourSigninVersion) || 0);
      persistCurrentPrefs();
    },
    showToast,
  });
  return guidedTour;
}

/* ---------- Private Archive QR Landing Card & Auto-Unlock ---------- */
let pendingPrivateGate = null; // { vaultIds: string[], linkSpec, meta: { title, repoConnected } | null }
let unlockingPrivateVaults = false;

function formatVaultSlugTitle(slug) {
  return String(slug || 'Private Family Archive')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

function getApiBaseOrigin() {
  return bridgeClient.getBridgeUrl() || (typeof window !== 'undefined' && window.location.protocol.startsWith('http') ? window.location.origin : '');
}

function setVaultGateStatus(msg = '') {
  if (!els.vaultGateStatus) return;
  if (!msg) {
    els.vaultGateStatus.textContent = '';
    els.vaultGateStatus.classList.add('hidden');
  } else {
    els.vaultGateStatus.textContent = msg;
    els.vaultGateStatus.classList.remove('hidden');
  }
}

function closeVaultGate() {
  pendingPrivateGate = null;
  setVaultGateStatus('');
  els.vaultGateOverlay?.classList.add('hidden');
}

function renderVaultGateActions({ busy = false, notAllowlistedEmail = '' } = {}) {
  if (!els.vaultGateActions) return;
  const fb = getFirebaseAuthState();

  if (busy) {
    els.vaultGateActions.innerHTML = `<button class="btn-pill btn-pill-primary" type="button" disabled style="min-width:210px">Unlocking Private Archive…</button>`;
    return;
  }

  if (notAllowlistedEmail) {
    els.vaultGateActions.innerHTML = `
      <button id="vault-gate-switch-btn" class="btn-pill btn-pill-primary" type="button">Sign Out &amp; Try Another Google Account</button>
    `;
    els.vaultGateActions.querySelector('#vault-gate-switch-btn')?.addEventListener('click', async () => {
      await signOutFirebase();
      bridgeClient.setSession(null, null);
      syncAccountBadge();
      setVaultGateStatus('');
      renderVaultGateActions({ busy: false });
    });
    return;
  }

  if (fb.user && bridgeClient.idToken) {
    els.vaultGateActions.innerHTML = `
      <button id="vault-gate-retry-btn" class="btn-pill btn-pill-primary" type="button">Unlock as ${escHtml(fb.user.displayName || fb.user.email)}</button>
    `;
    els.vaultGateActions.querySelector('#vault-gate-retry-btn')?.addEventListener('click', () => {
      unlockPendingPrivateVaults();
    });
    return;
  }

  if (fb.initializing && !fb.ready) {
    els.vaultGateActions.innerHTML = `<button class="btn-pill btn-pill-primary" type="button" disabled style="min-width:220px">Preparing Google Sign-In…</button>`;
    return;
  }

  els.vaultGateActions.innerHTML = renderGoogleBrandButtonHtml('vault-gate-signin-btn', 'Sign in with Google to Unlock');
  els.vaultGateActions.querySelector('#vault-gate-signin-btn')?.addEventListener('click', async () => {
    setVaultGateStatus('');
    renderVaultGateActions({ busy: true });
    try {
      const res = await signInWithFirebaseGoogle();
      if (res?.redirected) return;
      const apiOrigin = getApiBaseOrigin();
      if (apiOrigin && !bridgeClient.isConfigured()) bridgeClient.setBridgeUrl(apiOrigin);
      bridgeClient.setSession(res.idToken, res.user);
      syncAccountBadge();
      await unlockPendingPrivateVaults();
    } catch (err) {
      setVaultGateStatus(err?.message || 'Google Sign-In did not complete. Please try again.');
      renderVaultGateActions({ busy: false });
    }
  });
}

async function openVaultGate(vaultIds = [], linkSpec = null) {
  if (!els.vaultGateOverlay || !vaultIds.length) return;
  const primaryId = vaultIds[0];
  pendingPrivateGate = { vaultIds: [...vaultIds], linkSpec, meta: null };

  if (els.vaultGateTitle) els.vaultGateTitle.textContent = formatVaultSlugTitle(primaryId);
  if (els.vaultGateSubtitle) {
    els.vaultGateSubtitle.textContent = vaultIds.length > 1
      ? `This invitation links ${vaultIds.length} private family archives. Sign in with your allowlisted Google account to unlock them securely.`
      : 'This family archive is private and invite-only. Sign in with your allowlisted Google account to unlock portraits, stories, and interactive timelines.';
  }
  setVaultGateStatus('');
  renderVaultGateActions({ busy: false });
  els.vaultGateOverlay.classList.remove('hidden');

  const apiBase = getApiBaseOrigin();
  if (apiBase) {
    try {
      const res = await fetch(`${apiBase}/api/vaults/${encodeURIComponent(primaryId)}/public-meta`);
      if (res.ok && pendingPrivateGate?.vaultIds?.[0] === primaryId) {
        const meta = await res.json();
        pendingPrivateGate.meta = meta;
        if (meta.title && els.vaultGateTitle) els.vaultGateTitle.textContent = meta.title;
      }
    } catch {}
  }

  // If already signed in via restored Firebase session, unlock automatically!
  if (bridgeClient.idToken) {
    unlockPendingPrivateVaults();
  }
}

async function unlockPrivateVaultById(vaultId, { memberRecord = null, linkSpec = null, silent = false } = {}) {
  const apiOrigin = getApiBaseOrigin();
  if (apiOrigin && !bridgeClient.isConfigured()) bridgeClient.setBridgeUrl(apiOrigin);
  if (!bridgeClient.isConfigured() || !bridgeClient.idToken) {
    showToast('Sign in with Google first to open private archives.');
    return null;
  }

  if (!silent) showToast(`Opening ${memberRecord?.title || vaultId}…`);
  const baseUrl = bridgeClient.vaultFileBaseUrl(vaultId);
  const entry = await registry.loadRemoteVault(baseUrl, {
    fetcher: bridgeClient.getAuthFetcher(),
    vaultId,
    kind: 'private',
    repoUrl: memberRecord?.repoUrl || '',
  });
  if (memberRecord?.title && entry.label === vaultId) entry.label = memberRecord.title;
  activateVaultEntry(entry, true);

  const manifestView = String(entry.manifest?.defaultView || '').trim().toLowerCase();
  const preferManifestRoot = Boolean(
    manifestView === 'descendants'
    && entry.manifest?.defaultRootId
    && state.tree?.individuals.has(entry.manifest.defaultRootId)
  );
  const targetRoot = linkSpec?.rootId || (preferManifestRoot ? entry.manifest.defaultRootId : (memberRecord?.personId || null));
  if (targetRoot && state.tree?.individuals.has(targetRoot)) {
    centerTreeOn(targetRoot, false);
  }
  if (!silent) {
    showToast(`Unlocked ${entry.label} (${entry.tree.stats.people.toLocaleString()} people)!`);
  }
  return entry;
}

async function unlockPendingPrivateVaults(existingMe = null) {
  if (unlockingPrivateVaults || !pendingPrivateGate || !bridgeClient.idToken) return false;
  const gate = pendingPrivateGate;
  unlockingPrivateVaults = true;
  renderVaultGateActions({ busy: true });
  setVaultGateStatus('');

  try {
    const apiOrigin = getApiBaseOrigin();
    if (apiOrigin && !bridgeClient.isConfigured()) bridgeClient.setBridgeUrl(apiOrigin);
    const me = existingMe || await bridgeClient.getMe();
    const allowed = Array.isArray(me?.vaults) ? me.vaults : [];
    const matched = gate.vaultIds
      .map(id => allowed.find(v => v.vaultId === id))
      .filter(Boolean);

    if (matched.length === 0) {
      const email = me?.email || getFirebaseAuthState().user?.email || 'your account';
      setVaultGateStatus(`Signed in as ${email}, which isn't on the invite list for "${els.vaultGateTitle?.textContent || gate.vaultIds[0]}" yet. Ask a family Admin to invite your email, or try another Google account.`);
      renderVaultGateActions({ busy: false, notAllowlistedEmail: email });
      return false;
    }

    const unlockedEntries = [];
    for (const m of matched) {
      const entry = await unlockPrivateVaultById(m.vaultId, {
        memberRecord: m,
        linkSpec: gate.linkSpec,
        silent: true,
      });
      if (entry) unlockedEntries.push(entry);
    }

    if (unlockedEntries.length > 1) {
      activateFederatedTree(registry.getFederatedView(unlockedEntries.map(e => e.id)));
    }

    const activeSpec = gate.linkSpec;
    closeVaultGate();
    showToast(`Welcome! Unlocked ${unlockedEntries.map(e => e.label).join(' + ')}.`);

    const effPrefs = { ...loadUserPreferences(), ...(me?.prefs || {}) };
    if (shouldAutoStartTour('welcome', { linkSpec: activeSpec, userPrefs: effPrefs }) && !getGuidedTour().isActive()) {
      setTimeout(() => getGuidedTour().start('welcome'), 420);
    }
    return true;
  } catch (err) {
    const msg = err?.message || 'Unable to stream private archive right now.';
    setVaultGateStatus(msg.includes('503')
      ? 'You are allowlisted! To finish activating live streaming, a vault Admin needs to attach a repo-scoped GITHUB_TOKEN on Cloud Run (or click "Open Local .ged" below in the meantime).'
      : msg);
    renderVaultGateActions({ busy: false });
    return false;
  } finally {
    unlockingPrivateVaults = false;
  }
}

function openFeedbackDialog() {
  closeDropdowns();
  const inspectorOpen = Boolean(els.inspector && !els.inspector.classList.contains('hidden'));
  const modalOpen = Boolean(els.modalBackdrop && !els.modalBackdrop.classList.contains('hidden'));
  const activeModalTitle = modalOpen ? (els.modalTitle?.textContent || '').trim() : '';
  openFeedbackModal({
    state,
    registry,
    bridgeClient,
    activeLiveMap,
    inspectorOpen,
    activeModalTitle,
    lightboxOpen: Boolean(activeLightbox),
    showToast,
  });
}

function jumpToFeedbackContext(ctx = {}) {
  if (!ctx || typeof ctx !== 'object') return;
  if (ctx.view?.name && VIEW_BOUNDS[ctx.view.name]) {
    if (ctx.view.generations) state.viewGens[ctx.view.name] = ctx.view.generations;
    if (ctx.view.name === 'map' && ctx.map) {
      state.mapFilters = {
        ...state.mapFilters,
        locationMode: ctx.map.locationMode || state.mapFilters.locationMode,
        scope: ctx.map.scope || state.mapFilters.scope,
        scopePersonId: ctx.map.scopePersonId ?? state.mapFilters.scopePersonId,
        groupBy: ctx.map.groupBy || state.mapFilters.groupBy,
        era: ctx.map.era || state.mapFilters.era,
        showFlows: ctx.map.showFlows !== false,
      };
    }
    if (ctx.focus?.rootId && state.tree?.individuals?.has(ctx.focus.rootId)) {
      state.rootId = ctx.focus.rootId;
    }
    setActiveView(ctx.view.name);
  }
  const targetPid = ctx.focus?.selectedId || ctx.focus?.rootId;
  if (targetPid && state.tree?.individuals?.has(targetPid) && ctx.focus?.inspectorOpen) {
    openInspector(targetPid);
  }
  showToast(`📍 Jumped to: ${ctx.humanSummary || ctx.view?.name || 'captured view'}`);
}

async function handleGoogleSignInSession(res) {
  if (!res?.idToken) return null;
  if (!bridgeClient.isConfigured() && typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
    bridgeClient.setBridgeUrl(window.location.origin);
  }
  bridgeClient.setSession(res.idToken, res.user);
  syncAccountBadge();
  let mergedPrefs = loadUserPreferences();
  let me = null;
  try {
    me = await bridgeClient.getMe();
    if (me?.prefs && Object.keys(me.prefs).length > 0) {
      mergedPrefs = { ...mergedPrefs, ...me.prefs };
      applyResolvedPrefsToState(mergedPrefs);
      applyBodyTheme();
      syncThemeSelectionUI();
      if (state.tree) renderDiagram(true);
    }
  } catch {}
  if (pendingPrivateGate) {
    closeModal();
    await unlockPendingPrivateVaults(me);
    return me;
  }
  return me;
}

function openIntegrationsHub(initialTab = 'account') {
  renderIntegrationsModal({
    tree: state.tree,
    rootId: state.rootId,
    selfPersonId: getSelfPersonIdForActiveVault() || '',
    registry,
    bridgeClient,
    initialTab,
    openModal,
    closeModal,
    showToast,
    onSignedInSync: async (res) => {
      const me = await handleGoogleSignInSession(res);
      const mergedPrefs = { ...loadUserPreferences(), ...(me?.prefs || {}) };
      if (!pendingPrivateGate && shouldAutoStartTour('signin', { userPrefs: mergedPrefs }) && !getGuidedTour().isActive()) {
        closeModal();
        setTimeout(() => getGuidedTour().start('signin'), 280);
      }
    },
    onOpenUtilitiesTab: (tab) => openUtilitiesHub(tab),
    onOpenGeneratedTrip: (trip) => openTripReplay(null, trip),
    onStageCalendarBirthdays: (items) => {
      if (guardDemoTreeEdit()) return;
      for (const item of items || []) {
        const person = state.tree?.individuals?.get?.(item.personId);
        registry.addDraftFact(item.personId, {
          tag: 'BIRT',
          label: 'Birth',
          date: item.date || item.proposedDate || '',
          value: `Imported from Google Calendar (${item.calendarLabel || 'Calendar'})`,
          place: person?.birth?.place || '',
        });
      }
      syncDraftBadge();
      renderDiagram(true);
    },
    onHandlePickedFile: (file) => handleFileObject(file),
    onOpenDrafts: () => renderDraftBasketModal({ registry, bridgeClient, openModal, showToast }),
    onJumpToFeedbackContext: jumpToFeedbackContext,
    onLaunchNewTreeModal: (opts) => launchUnifiedNewTreeModal(opts),
  });
}

function syncAccountBadge() {
  const fb = getFirebaseAuthState();
  if (!els.openAccountBtn) return;
  if (fb.user) {
    const first = (fb.user.displayName || fb.user.email || 'Account').split(/\s+/)[0];
    els.openAccountBtn.innerHTML = fb.user.photoURL
      ? `<img class="account-avatar-dot" src="${escHtml(fb.user.photoURL)}" alt="" /><span class="hide-sm">${escHtml(first)}</span>`
      : `<span class="score-dot" style="margin:0">${escHtml(first.slice(0, 2).toUpperCase())}</span><span class="hide-sm">${escHtml(first)}</span>`;
    els.openAccountBtn.title = `Signed in as ${fb.user.email} · Account, Google Apps & Review`;
  } else {
    els.openAccountBtn.innerHTML = `<svg id="account-btn-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg><span id="account-btn-label" class="hide-sm">Apps</span>`;
    els.openAccountBtn.title = 'Sign in with Google, connect Google Docs/Sheets/Calendar/Drive, or review family PRs';
  }
}

function renderVaultLayersPill() {
  if (!els.vaultLayersPill) return;
  const vaults = registry.listVaults();
  if (vaults.length < 2) {
    els.vaultLayersPill.classList.add('hidden');
    els.vaultLayersPill.innerHTML = '';
    return;
  }
  const hiddenSet = new Set(state.hiddenVaultIds || []);
  // Ensure at least one vault is visible
  const visibleCount = vaults.filter(v => !hiddenSet.has(v.id)).length;
  if (visibleCount === 0) hiddenSet.delete(vaults[0].id);

  els.vaultLayersPill.classList.remove('hidden');
  els.vaultLayersPill.innerHTML = `
    <span class="vault-layer-eyebrow">Trees</span>
    ${vaults.map(v => {
      const isVis = !hiddenSet.has(v.id);
      const shortLbl = v.label.length > 20 ? `${v.label.slice(0, 19)}…` : v.label;
      return `<button class="vault-layer-chip ${isVis ? 'active' : ''}" type="button" data-layer-vault="${escHtml(v.id)}" aria-pressed="${isVis}" title="Toggle ${escHtml(v.label)} visibility">${isVis ? '✓ ' : ''}${escHtml(shortLbl)}</button>`;
    }).join('')}
  `;
}

function toggleVaultLayer(vaultId) {
  const vaults = registry.listVaults();
  if (vaults.length < 2) return;
  const hidden = new Set(state.hiddenVaultIds || []);
  if (hidden.has(vaultId)) {
    hidden.delete(vaultId);
  } else {
    const remainingVisible = vaults.filter(v => v.id !== vaultId && !hidden.has(v.id));
    if (remainingVisible.length === 0) {
      showToast('Keep at least one family tree visible.');
      return;
    }
    hidden.add(vaultId);
  }
  state.hiddenVaultIds = Array.from(hidden);
  persistCurrentPrefs();
  const visibleIds = vaults.map(v => v.id).filter(id => !hidden.has(id));
  if (visibleIds.length > 1) {
    activateFederatedTree(registry.getFederatedView(visibleIds));
    showToast(`Showing ${visibleIds.length} joined family trees in RAM`);
  } else if (visibleIds.length === 1) {
    const entry = registry.setActive(visibleIds[0]);
    if (entry) activateVaultEntry(entry, true);
    showToast(`Showing ${entry?.label || 'active tree'}`);
  }
}

function syncQuickPetsToggleUI() {
  if (els.optPets) els.optPets.checked = state.showPets;
  if (els.quickPetsToggleBtn) {
    els.quickPetsToggleBtn.classList.toggle('active', Boolean(state.showPets));
    els.quickPetsToggleBtn.setAttribute('aria-pressed', String(Boolean(state.showPets)));
    els.quickPetsToggleBtn.title = state.showPets
      ? 'Showing family pet photos on the tree — click to hide'
      : 'Family pet photos hidden on the tree — click to show';
  }
}

let remotePrefTimer = null;
function persistCurrentPrefs() {
  // Never persist settings, bridges, or modifications while viewing the public LOTR Shire demo
  if (isViewingDemoTree()) return;

  const prefs = {
    theme: state.theme,
    crestPack: state.crestPack,
    faviconMode: state.faviconMode || 'auto',
    customFaviconDataUrl: state.customFaviconDataUrl || '',
    lineStyle: state.lineStyle,
    colorLens: state.colorLens || 'branch',
    orientationMode: state.orientationMode || 'auto',
    autoRotateDeep: state.autoRotateDeep !== false,
    showFlags: state.showFlags,
    showDates: state.showDates,
    showPlaces: state.showPlaces,
    showHeaders: state.showHeaders,
    showPets: state.showPets,
    showStepChildren: state.showStepChildren,
    showNicknames: state.showNicknames,
    nameLabelMode: state.nameLabelMode || 'birth',
    showSources: state.showSources,
    maskLiving: state.maskLiving,
    hiddenVaultIds: state.hiddenVaultIds || [],
    bridges: registry.getBridges(),
    selfPersonByVault: state.selfPersonByVault || {},
    tourWelcomeVersion: state.tourWelcomeVersion || 0,
    tourSigninVersion: state.tourSigninVersion || 0,
  };
  saveUserPreferences(prefs);
  // Mirror to Firestore automatically when signed into Cloud Run
  if (bridgeClient?.isConfigured() && bridgeClient?.idToken) {
    clearTimeout(remotePrefTimer);
    remotePrefTimer = setTimeout(() => {
      bridgeClient.savePrefs(prefs).catch(() => {});
    }, 600);
  }
}

function activateFederatedTree(joinedTree) {
  if (!joinedTree) return;
  activateVaultEntry({
    id: 'federated',
    label: joinedTree.meta.treeName,
    kind: 'federated',
    manifest: { crestPack: state.crestPack },
    tree: joinedTree,
  }, true);
}

let pendingFaviconDoneCb = null;

function launchUnifiedNewTreeModal(opts = {}) {
  openUnifiedNewTreeModal({
    registry,
    bridgeClient,
    openModal,
    closeModal,
    showToast,
    onActivatedVault: (entry) => {
      if (!entry) return;
      registry.setActive(entry.id);
      activateVaultEntry(entry, false);
      persistCurrentPrefs();
      renderVaultLayersPill();
      syncDraftBadge();
    },
    onActivateFederatedTree: (joined) => {
      activateFederatedTree(joined);
      persistCurrentPrefs();
      renderVaultLayersPill();
    },
    onUnlockPrivateVault: async (vid) => {
      try {
        const mem = (bridgeClient?.profile?.vaults || []).find(v => v.vaultId === vid) || null;
        return await unlockPrivateVaultById(vid, { memberRecord: mem });
      } catch (err) {
        showToast(err?.message || 'Could not unlock private vault.');
        return null;
      }
    },
    onSignedInSync: handleGoogleSignInSession,
    ...opts,
  });
}

function guardDemoTreeEdit() {
  if (!isViewingDemoTree()) return false;
  showToast('The Shire is a read-only demo. Start or import your own tree to make edits.');
  launchUnifiedNewTreeModal();
  return true;
}

function openContributionForPerson(person, extraOpts = {}) {
  if (!person || guardDemoTreeEdit()) return;
  renderAddContributionModal({
    person,
    registry,
    bridgeClient,
    activeVault: registry.getActive(),
    selfPersonId: getSelfPersonIdForActiveVault(),
    openModal,
    closeModal,
    showToast,
    onSaved: () => {
      syncDraftBadge();
      syncTreeMetaHeader(state.tree);
      renderDiagram(true);
      if (state.tree?.individuals?.has(person.id)) openInspector(person.id);
    },
    ...extraOpts,
  });
}

function openBranchWizard(anchorPersonId = null) {
  const realAnchor = (!isViewingDemoTree() && anchorPersonId) ? anchorPersonId : '';
  launchUnifiedNewTreeModal({
    initialSource: realAnchor ? 'prefill' : 'sheet',
    initialAnchorId: realAnchor,
  });
}

function openSheetImporter() {
  launchUnifiedNewTreeModal({ initialSource: 'sheet' });
}

function openAncestrySync() {
  if (!state.tree || guardDemoTreeEdit()) return;
  openAncestrySyncModal({
    tree: state.tree,
    registry,
    bridge: bridgeClient,
    openModal,
    closeModal,
    showToast,
    onReconciled: (reconciled) => {
      state.tree = reconciled;
      if (!reconciled.individuals.has(state.rootId)) state.rootId = reconciled.defaultRootId;
      syncTreeMetaHeader(reconciled);
      updateFamilyPulsePill();
      renderAndFocus(true);
    },
  });
}

function downloadOfflineHeirloomZip() {
  if (!state.tree) return;
  const active = registry.getActive();
  showToast('Preparing offline .zip archive…');
  try {
    const { zipBytes, filename, fileCount } = buildOfflineVaultZip(
      state.tree,
      { title: active?.label || state.tree.meta?.treeName, vaultId: active?.id },
      active?.draft || {}
    );
    const blob = new Blob([zipBytes], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast(`Downloaded ${filename} (${fileCount} files including offline-viewer.html).`);
  } catch (err) {
    showToast(`Offline backup failed: ${err?.message || 'unknown error'}`);
  }
}

function openAddOrEditPerson(mode = 'add', personId = null) {
  if (!state.tree || guardDemoTreeEdit()) return;
  const anchor = personId ? state.tree.individuals.get(personId) : (state.selectedId ? state.tree.individuals.get(state.selectedId) : null);
  openPersonEditorModal({
    mode,
    tree: state.tree,
    anchorPerson: anchor,
    registry,
    bridge: bridgeClient,
    openModal,
    closeModal,
    showToast,
    onSaved: (targetId) => {
      syncDraftBadge();
      syncTreeMetaHeader(state.tree);
      updateFamilyPulsePill();
      renderDiagram(true);
      if (targetId && state.tree.individuals.has(targetId)) openInspector(targetId);
    },
  });
}

function openFamilyShowcase() {
  if (!state.tree) return;
  openFamilyShowcaseModal({
    tree: state.tree,
    openModal,
    closeModal,
    onSelectPerson: (pid) => jumpToPerson(pid, true),
    onAddWork: () => {
      const target = state.tree.individuals.get(state.selectedId || state.rootId);
      if (!target) return;
      openContributionForPerson(target, { initialTab: 'work' });
    },
  });
}

function openFamilyPulse() {
  if (!state.tree) return;
  openFamilyPulseModal({
    tree: state.tree,
    openModal,
    closeModal,
    showToast,
    onSelectPerson: (pid) => jumpToPerson(pid, true),
  });
}

function openTreeSwitcher(initialTab = 'vaults') {
  renderTreeSwitcherModal({
    registry,
    bridgeClient,
    initialTab: typeof initialTab === 'string' ? initialTab : 'vaults',
    openModal,
    closeModal,
    showToast,
    onTriggerUpload: () => launchUnifiedNewTreeModal({ initialSource: 'ged' }),
    onTriggerMediaFolder: () => els.mediaFolderInput?.click(),
    onUnlockPrivateVault: async (vid) => {
      try {
        const mem = (bridgeClient?.profile?.vaults || []).find(v => v.vaultId === vid) || null;
        await unlockPrivateVaultById(vid, { memberRecord: mem });
      } catch (err) {
        showToast(err?.message || 'Could not unlock private vault.');
      }
    },
    onSelectVault: (vid) => {
      const entry = registry.setActive(vid);
      if (entry) activateVaultEntry(entry, false);
    },
    onActivateFederatedTree: activateFederatedTree,
    onLoadedRemoteVault: (entry) => {
      activateVaultEntry(entry, false);
    },
    onOpenBranchWizard: (pid) => openBranchWizard(pid),
    onOpenSheetImporter: () => launchUnifiedNewTreeModal({ initialSource: 'sheet' }),
    onOpenAncestrySync: () => openAncestrySync(),
    onDownloadOfflineZip: () => downloadOfflineHeirloomZip(),
    onBridgesChanged: () => {
      persistCurrentPrefs();
      renderVaultLayersPill();
    },
  });
}

function openSettingsHub(initialTab = 'branding') {
  const optInputMap = {
    showFlags: els.optFlags,
    showDates: els.optDates,
    showPlaces: els.optPlaces,
    showHeaders: els.optHeaders,
    showSources: els.optSources,
    showPets: els.optPets,
    showStepChildren: els.optStepChildren,
    showNicknames: els.optNicknames,
    posterFrame: els.optPosterFrame,
    maskLiving: els.optMaskLiving,
  };
  renderSettingsModal({
    state,
    activeVault: registry.getActive(),
    bridgeClient,
    firebaseUser: getFirebaseAuthState().user,
    initialTab,
    openModal,
    closeModal,
    showToast,
    onSelectTheme: (themeId) => {
      state.theme = themeId;
      state.customTheme = null;
      applyBodyTheme();
      syncThemeSelectionUI();
      persistCurrentPrefs();
      renderDiagram(true);
    },
    onOpenThemeDesigner: () => {
      setStylePanelOpen(true);
      if (els.themeBuilder.classList.contains('hidden')) {
        els.themeBuilder.classList.remove('hidden');
        els.toggleThemeBuilderBtn.textContent = 'Done';
        seedBuilderFromCurrentTheme();
      }
    },
    onSelectCrestPack: (packId) => {
      applyCrestPack(packId);
      persistCurrentPrefs();
      renderDiagram(true);
      showToast('Updated family crest emblem!');
    },
    onChangeFaviconMode: (mode) => {
      state.faviconMode = mode;
      syncFaviconAndBrand();
      persistCurrentPrefs();
      showToast('Updated browser tab favicon!');
    },
    onTriggerCustomFaviconFile: (doneCb) => {
      pendingFaviconDoneCb = typeof doneCb === 'function' ? doneCb : null;
      els.customFaviconInput?.click();
    },
    onResetFavicon: () => {
      state.faviconMode = 'auto';
      state.customFaviconDataUrl = '';
      syncFaviconAndBrand();
      persistCurrentPrefs();
      showToast('Reset browser tab favicon to Auto.');
    },
    onToggleOption: (key, checked) => {
      state[key] = Boolean(checked);
      if (optInputMap[key]) optInputMap[key].checked = Boolean(checked);
      if (key === 'showPets') syncQuickPetsToggleUI();
      persistCurrentPrefs();
      const refit = key === 'showHeaders';
      renderDiagram(!refit, refit);
      if (state.selectedId && !els.inspector.classList.contains('hidden')) {
        openInspector(state.selectedId);
      }
    },
    onChangeNameLabelMode: (nextMode) => {
      state.nameLabelMode = NAME_LABEL_MODES[nextMode] ? nextMode : 'birth';
      if (typeof document !== 'undefined') {
        document.documentElement.dataset.nameLabelMode = state.nameLabelMode;
      }
      persistCurrentPrefs();
      if (state.selectedId && !els.inspector.classList.contains('hidden')) {
        openInspector(state.selectedId);
      }
    },
    onChangeCustomTitle: (val) => {
      state.customTitle = val;
      if (els.optCustomTitle) els.optCustomTitle.value = val;
      renderDiagram(true);
    },
    onOpenAccountHub: (tab) => openIntegrationsHub(tab || 'account'),
    onOpenVaultManager: (tab) => openTreeSwitcher(tab || 'vaults'),
    onOpenDrafts: () => renderDraftBasketModal({ registry, bridgeClient, openModal, showToast }),
    onStartTour: () => {
      closeDropdowns();
      closeInspector(false);
      setStylePanelOpen(false);
      getGuidedTour().start('welcome');
    },
  });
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
      const shownName = fmtPersonName(p, state.maskLiving);
      const legalHint = (!state.maskLiving && p.name && p.name !== shownName) ? `Born: ${p.name}` : '';
      const life = formatLifespan(p, state.maskLiving);
      const pl = p.birth?.place || '';
      const flag = p.origin?.countryCode ? renderInlineFlagHtml(p.origin.countryCode, 18, 12) : '';
      const avBg = p.sex === 'F' ? 'rgba(159,84,86,0.14)' : 'rgba(45,90,112,0.14)';
      const avFg = p.sex === 'F' ? '#9F5456' : '#2D5A70';
      const avatarInner = (!state.maskLiving && p.photoDataUrl)
        ? `<img src="${p.photoDataUrl}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%" />`
        : escHtml(getInitials(p));
      return `<button class="search-item ${idx === 0 ? 'active' : ''}" type="button" role="option" data-search-id="${escHtml(p.id)}">
        <span class="search-avatar" style="background:${avBg};color:${avFg};overflow:hidden">${avatarInner}</span>
        <div class="search-item-main">
          <span class="search-item-name">${escHtml(shownName)}</span>
          <span class="search-item-meta">${escHtml([legalHint, life, pl].filter(Boolean).join(' · ') || 'No dates recorded')}</span>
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

  if (centerTree) centerTreeOn(personId, true);
  openInspector(personId);
}

/* ---------- Wire All Events ---------- */
function bindEvents() {
  // Brand Tree Switcher
  els.brandSwitcherBtn?.addEventListener('click', openTreeSwitcher);

  // Unified New / Open / Import / Host Tree launcher + Companion Media Folder picker
  const triggerOpen = () => launchUnifiedNewTreeModal();
  const triggerMediaFolder = () => els.mediaFolderInput?.click();
  els.openGedBtn.addEventListener('click', triggerOpen);
  els.bannerUploadBtn.addEventListener('click', triggerOpen);
  els.bannerTripBtn?.addEventListener('click', () => openTripReplay());
  els.gedFileInput.addEventListener('change', e => {
    const f = e.target.files?.[0];
    if (f) handleFileObject(f);
    e.target.value = '';
  });
  els.mediaFolderInput?.addEventListener('change', e => {
    const files = e.target.files;
    if (files && files.length > 0) handleCompanionMediaFiles(files);
    e.target.value = '';
  });
  els.mediaMatchBtn?.addEventListener('click', triggerMediaFolder);
  els.mediaMatchDismiss?.addEventListener('click', () => {
    if (state.tree?.vaultId) dismissedMediaPillVaults.add(state.tree.vaultId);
    els.mediaMatchPill?.classList.add('hidden');
  });

  els.dismissBannerBtn.addEventListener('click', () => els.demoBanner.classList.add('hidden'));
  els.loadDemoBtn.addEventListener('click', async () => {
    try {
      const entry = await registry.showDemoVault({ activate: true, baseUrl: DEFAULT_DEMO_VAULT_URL });
      if (entry) activateVaultEntry(entry, true);
      setStylePanelOpen(false);
      showToast('Switched to the Shire Demo Vault (read-only preview).');
    } catch {
      showToast('Could not reload Shire Demo Vault.');
    }
  });

  // History back
  els.historyBackBtn.addEventListener('click', () => {
    const prev = state.history.pop();
    if (prev && state.tree?.individuals.has(prev)) centerTreeOn(prev, false);
    updateBreadcrumbs();
  });

  // Drag & drop anywhere (.csv, .xlsx, .ged, theme .json, and/or family photos!)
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
    const dropped = Array.from(e.dataTransfer?.files || []);
    if (dropped.length === 0) return;
    const xlsxFile = dropped.find(f => /\.xlsx$/i.test(f.name));
    const csvFiles = dropped.filter(f => /\.(csv|tsv)$/i.test(f.name));
    const gedFile = dropped.find(f => /\.(ged|gedcom)$/i.test(f.name));
    const jsonFile = dropped.find(f => /\.json$/i.test(f.name));
    const imageFiles = dropped.filter(f => isSupportedBrowserImage(f.name, f.type));
    if (xlsxFile) {
      handleFileObject(xlsxFile, imageFiles);
    } else if (csvFiles.length > 0) {
      // If multiple CSVs dropped (e.g. People + Family Pets), load non-pets CSV first and pass remaining as extraCsvFiles
      const sortedCsvs = [...csvFiles].sort((a, b) => (/pet/i.test(a.name) ? 1 : 0) - (/pet/i.test(b.name) ? 1 : 0));
      handleFileObject(sortedCsvs[0], imageFiles, sortedCsvs.slice(1));
    } else if (gedFile) {
      handleFileObject(gedFile, imageFiles);
    } else if (jsonFile) {
      handleFileObject(jsonFile);
    } else if (imageFiles.length > 0) {
      handleCompanionMediaFiles(imageFiles);
    } else {
      handleFileObject(dropped[0]);
    }
  });

  // Mobile search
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

  // Time Machine Bar
  els.tmSlider?.addEventListener('input', e => {
    stopTimeMachinePlay();
    state.timeMachineYear = parseInt(e.target.value, 10);
    updateTimeMachineUi();
    renderDiagram(true);
  });
  els.tmPlayBtn?.addEventListener('click', () => {
    if (tmTimer) {
      stopTimeMachinePlay();
    } else {
      if (state.timeMachineYear >= state.timeMachineMax) state.timeMachineYear = state.timeMachineMin;
      els.tmPlayBtn.textContent = '❚❚';
      tmTimer = setInterval(() => {
        if (state.timeMachineYear >= state.timeMachineMax) {
          stopTimeMachinePlay();
          return;
        }
        state.timeMachineYear += 2;
        updateTimeMachineUi();
        renderDiagram(true);
      }, 260);
    }
  });
  els.tmCloseBtn?.addEventListener('click', () => setTimeMachineActive(false));

  // View tabs + More Views popover (Timeline, Bowtie, Extended Family, Living Photo Wall)
  els.viewTabs.forEach(tab => {
    tab.addEventListener('click', () => {
      setActiveView(tab.dataset.view);
    });
  });

  els.moreViewsBtn?.addEventListener('click', e => {
    e.stopPropagation();
    const opening = els.moreViewsMenu?.classList.contains('hidden');
    closeDropdowns();
    if (opening && els.moreViewsMenu) {
      els.moreViewsMenu.classList.remove('hidden');
      els.moreViewsBtn.setAttribute('aria-expanded', 'true');
    }
  });

  els.moreViewItems?.forEach(item => {
    item.addEventListener('click', () => {
      setActiveView(item.dataset.view);
    });
  });

  const applyGenerationChange = (nextGenVal) => {
    const prevOrient = getResolvedOrientation();
    setCurrentGen(nextGenVal);
    const nextOrient = getResolvedOrientation();
    renderAndFocus(true);
    if (prevOrient.supported && nextOrient.supported && prevOrient.orientation !== nextOrient.orientation && nextOrient.isAuto) {
      if (nextOrient.orientation === 'horizontal') {
        showToast(`Auto-rotated to Vertical ↕ (${nextOrient.depth} gen) for natural up/down scrolling`);
      } else {
        showToast(`Auto-rotated back to Horizontal ↔ (${nextOrient.depth} gen)`);
      }
    }
  };

  const rotateTreeOrientation = () => {
    const res = toggleOrientationMode({
      view: state.view,
      generations: currentGen(),
      orientationMode: state.orientationMode,
      autoRotateDeep: state.autoRotateDeep,
    });
    if (!res.changed) return;
    state.orientationMode = res.orientationMode;
    persistCurrentPrefs();
    renderAndFocus(true);
    const label = orientationDisplayLabel(res.orientation);
    showToast(res.returnedToAuto
      ? `Rotated to ${label} (Auto >${AUTO_ROTATE_MAX_VERTICAL_GENS} gen active)`
      : `Rotated to ${label}`);
  };

  // Quick generation steppers (desktop dock + mobile floating pill — synced with Settings slider)
  els.dockGenMinus.addEventListener('click', () => {
    applyGenerationChange(currentGen() - 1);
  });
  els.dockGenPlus.addEventListener('click', () => {
    applyGenerationChange(currentGen() + 1);
  });
  els.mobileGenMinus?.addEventListener('click', () => {
    applyGenerationChange(currentGen() - 1);
  });
  els.mobileGenPlus?.addEventListener('click', () => {
    applyGenerationChange(currentGen() + 1);
  });
  els.rotateTreeBtn?.addEventListener('click', rotateTreeOrientation);

  // Style panel
  els.toggleStyleBtn.addEventListener('click', e => {
    e.stopPropagation();
    setStylePanelOpen(els.stylePanel.classList.contains('hidden'));
  });
  els.closeStyleBtn.addEventListener('click', () => setStylePanelOpen(false));
  els.sheetBackdrop.addEventListener('click', e => {
    if (e.target !== els.sheetBackdrop) return;
    if (Date.now() - sheetBackdropOpenedAt < 400) return;
    setStylePanelOpen(false);
    closeInspector(true);
  });

  els.genSlider.addEventListener('input', () => {
    applyGenerationChange(parseInt(els.genSlider.value, 10));
  });

  els.fanAngleBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      state.fanAngle = parseInt(btn.dataset.angle, 10);
      els.fanAngleBtns.forEach(b => b.classList.toggle('active', b === btn));
      renderAndFocus(true);
    });
  });

  els.lineStyleBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      state.lineStyle = btn.dataset.line;
      els.lineStyleBtns.forEach(b => b.classList.toggle('active', b === btn));
      persistCurrentPrefs();
      renderDiagram(true);
    });
  });

  const COLOR_LENS_LABELS = {
    branch: 'Branch',
    heritage: 'Heritage Origins',
    gaps: 'Research Gaps',
    stories: 'Stories & Voices',
  };
  els.colorLensBtns?.forEach(btn => {
    btn.addEventListener('click', () => {
      state.colorLens = btn.dataset.lens || 'branch';
      els.colorLensBtns.forEach(b => b.classList.toggle('active', b === btn));
      persistCurrentPrefs();
      renderDiagram(true);
      showToast(`Color Lens: ${COLOR_LENS_LABELS[state.colorLens] || state.colorLens}`);
    });
  });

  els.orientationBtns?.forEach(btn => {
    btn.addEventListener('click', () => {
      state.orientationMode = btn.dataset.orientMode || 'auto';
      persistCurrentPrefs();
      renderAndFocus(true);
    });
  });

  els.optAutoRotate?.addEventListener('change', () => {
    state.autoRotateDeep = els.optAutoRotate.checked;
    if (state.autoRotateDeep && state.orientationMode !== 'auto') {
      state.orientationMode = 'auto';
    }
    persistCurrentPrefs();
    renderAndFocus(true);
    showToast(state.autoRotateDeep
      ? `Auto-rotate enabled (Horizontal ↔ at 1–${AUTO_ROTATE_MAX_VERTICAL_GENS} gen, Vertical ↕ past ${AUTO_ROTATE_MAX_VERTICAL_GENS} gen)`
      : 'Auto-rotate paused — use ↻ Rotate anytime');
  });

  els.crestBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      applyCrestPack(btn.dataset.crest);
      renderDiagram(true);
    });
  });

  // Themes & Custom Builder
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
      persistCurrentPrefs();
      renderDiagram(true);
    }
  };
  els.themePicker.addEventListener('click', onThemePick);
  els.customThemesList.addEventListener('click', onThemePick);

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
    if (!el) return;
    el.addEventListener('change', () => {
      state[key] = el.checked;
      if (key === 'showPets') syncQuickPetsToggleUI();
      persistCurrentPrefs();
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
  wireSwitch(els.optPets, 'showPets');
  wireSwitch(els.optStepChildren, 'showStepChildren');
  wireSwitch(els.optNicknames, 'showNicknames');
  wireSwitch(els.optPosterFrame, 'posterFrame');
  wireSwitch(els.optMaskLiving, 'maskLiving');

  els.quickPetsToggleBtn?.addEventListener('click', () => {
    state.showPets = !state.showPets;
    syncQuickPetsToggleUI();
    persistCurrentPrefs();
    renderDiagram(true);
    showToast(state.showPets ? 'Showing family pet photos on the tree 🐾' : 'Hidden family pets from the tree');
  });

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

  // Explore & Export dropdowns
  els.insightsBtn.addEventListener('click', e => {
    e.stopPropagation();
    const opening = els.insightsDropdown.classList.contains('hidden');
    closeDropdowns();
    if (opening) {
      if (!els.stylePanel.classList.contains('hidden')) setStylePanelOpen(false);
      els.insightsDropdown.classList.remove('hidden');
      els.insightsBtn.setAttribute('aria-expanded', 'true');
    }
  });
  els.exportBtn.addEventListener('click', e => {
    e.stopPropagation();
    const opening = els.exportDropdown.classList.contains('hidden');
    closeDropdowns();
    if (opening) {
      if (!els.stylePanel.classList.contains('hidden')) setStylePanelOpen(false);
      els.exportDropdown.classList.remove('hidden');
      els.exportBtn.setAttribute('aria-expanded', 'true');
    }
  });

  document.addEventListener('click', e => {
    if (e.target.closest('#tour-card')) return;
    if (!e.target.closest('#search-island') && !e.target.closest('#mobile-search-btn')) {
      els.searchResults.classList.add('hidden');
    }
    if (!e.target.closest('#insights-menu-wrap') && !e.target.closest('#export-menu-wrap') && !e.target.closest('#more-views-btn') && !e.target.closest('#more-views-menu')) {
      closeDropdowns();
    }
    if (!isMobileViewport() && !els.stylePanel.classList.contains('hidden')) {
      if (!e.target.closest('#style-panel') && !e.target.closest('#toggle-style-btn')) {
        setStylePanelOpen(false);
      }
    }
  });

  // Explore menu actions
  els.openPulseBtn?.addEventListener('click', () => openFamilyPulse());
  els.openShowcaseBtn?.addEventListener('click', () => openFamilyShowcase());
  els.openSheetImportBtn?.addEventListener('click', () => openSheetImporter());
  els.openAncestrySyncBtn?.addEventListener('click', () => openAncestrySync());
  els.openOfflineZipBtn?.addEventListener('click', () => { closeDropdowns(); downloadOfflineHeirloomZip(); });
  els.kinshipPathClear?.addEventListener('click', () => setKinshipPathHighlight(null, ''));
  els.pulseBannerOpen?.addEventListener('click', () => openFamilyPulse());
  els.pulseBannerDismiss?.addEventListener('click', () => {
    const vid = registry.getActive()?.id || state.tree?.meta?.vaultId || 'default';
    state.pulseDismissedVaults.add(vid);
    els.pulseBannerPill?.classList.add('hidden');
  });
  els.openTripsBtn?.addEventListener('click', () => openTripReplay());
  els.openGroupTimelineBtn?.addEventListener('click', () => {
    renderGroupTimelineModal({
      tree: state.tree,
      rootId: state.rootId,
      maskLiving: state.maskLiving,
      openModal,
      onJumpPerson: (pid) => { closeModal(); jumpToPerson(pid, true); },
    });
  });
  els.toggleTimeMachineBtn?.addEventListener('click', () => {
    closeDropdowns();
    setTimeMachineActive(!state.timeMachineActive);
  });
  els.openTheaterBtn?.addEventListener('click', () => {
    closeDropdowns();
    launchHeirloomTheater({ tree: state.tree, maskLiving: state.maskLiving });
  });
  const openMedicalCard = (targetPersonId = null) => {
    renderMedicalHistoryModal({
      tree: state.tree,
      rootId: targetPersonId || state.selectedId || state.rootId,
      maskLiving: state.maskLiving,
      openModal,
      closeModal,
      showToast,
      onSelectPerson: (pid) => jumpToPerson(pid, true),
      onQuickAddMedical: (person) => {
        openContributionForPerson(person, {
          initialTab: 'fact',
          initialFactTag: person.isLiving ? 'HEAL|Medical / Health Note' : 'CAUS|Cause of Death',
          onSaved: () => {
            syncDraftBadge();
            renderDiagram(true);
            openMedicalCard(targetPersonId || state.selectedId || state.rootId);
          },
        });
      },
    });
  };

  els.openHealthBtn.addEventListener('click', () => {
    showTreeHealthModal({
      tree: state.tree,
      rootId: state.rootId,
      maskLiving: state.maskLiving,
      openModal,
      onScoreUpdate: (audit) => {
        state.healthCache = audit;
        els.healthScoreChip.textContent = audit.score;
        els.healthMenuScore.textContent = `${audit.score}/10`;
      },
    });
  });
  els.openMedicalBtn?.addEventListener('click', () => openMedicalCard(state.selectedId || state.rootId));
  els.openKinshipBtn.addEventListener('click', () => {
    showKinshipModal({
      tree: state.tree,
      rootId: state.rootId,
      selectedId: state.selectedId,
      maskLiving: state.maskLiving,
      openModal,
      closeModal,
      onTracePath: (pathIds, label, focusId) => {
        if (focusId && state.tree?.individuals?.has(focusId) && state.rootId !== focusId) {
          centerTreeOn(focusId, false);
        }
        setKinshipPathHighlight(pathIds, label);
        showToast(`✨ ${label}`);
      },
    });
  });
  els.openOriginsBtn.addEventListener('click', () => {
    showOriginsModal({
      tree: state.tree,
      rootId: state.rootId,
      maskLiving: state.maskLiving,
      openModal,
    });
  });
  els.openVeteransBtn?.addEventListener('click', () => {
    showVeteransAndEchoesModal({
      tree: state.tree,
      maskLiving: state.maskLiving,
      openModal,
    });
  });
  els.openQuestsBtn?.addEventListener('click', () => {
    renderQuestsAndOnThisDayModal({
      tree: state.tree,
      maskLiving: state.maskLiving,
      openModal,
      closeModal,
      onJumpPerson: (pid) => jumpToPerson(pid, true),
    });
  });
  els.openIntegrationsBtn?.addEventListener('click', () => openIntegrationsHub('account'));
  els.openAccountBtn?.addEventListener('click', () => openIntegrationsHub('account'));
  els.openFeedbackBtn?.addEventListener('click', () => openFeedbackDialog());
  els.openFeedbackMenuBtn?.addEventListener('click', () => openFeedbackDialog());
  els.modalFeedbackBtn?.addEventListener('click', () => openFeedbackDialog());
  els.openSettingsBtn?.addEventListener('click', () => openSettingsHub('branding'));
  els.vaultLayersPill?.addEventListener('click', e => {
    const chip = e.target.closest('[data-layer-vault]');
    if (chip?.dataset.layerVault) toggleVaultLayer(chip.dataset.layerVault);
  });
  els.openQrShareBtn?.addEventListener('click', () => {
    renderQrShareModal({
      registry,
      bridgeClient,
      state,
      openModal,
      showToast,
    });
  });
  els.openEventsBtn?.addEventListener('click', () => {
    renderEventsModal({
      tree: state.tree,
      openModal,
      showToast,
      onOpenTrip: (customTrip) => openTripReplay(null, customTrip || null),
    });
  });
  els.openUtilitiesBtn?.addEventListener('click', () => openUtilitiesHub('exports'));
  els.openDraftsBtn?.addEventListener('click', () => {
    renderDraftBasketModal({ registry, bridgeClient, openModal, showToast });
  });
  els.openVaultsBtn?.addEventListener('click', () => openTreeSwitcher('vaults'));
  els.openTourBtn?.addEventListener('click', () => {
    closeDropdowns();
    closeInspector(false);
    setStylePanelOpen(false);
    getGuidedTour().start('welcome');
  });
  els.privacyBadgeBtn.addEventListener('click', () => showPrivacyModal({ openModal }));

  // Tab Favicon configuration & custom upload
  els.faviconModeSelect?.addEventListener('change', () => {
    const mode = els.faviconModeSelect.value || 'auto';
    if (mode === 'custom' && !state.customFaviconDataUrl) {
      els.customFaviconInput?.click();
      return;
    }
    state.faviconMode = mode;
    syncFaviconAndBrand();
    persistCurrentPrefs();
    showToast('Updated browser tab favicon!');
  });
  els.uploadFaviconBtn?.addEventListener('click', () => els.customFaviconInput?.click());
  els.customFaviconInput?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const finishCustomFavicon = (msg) => {
      syncFaviconAndBrand();
      persistCurrentPrefs();
      if (pendingFaviconDoneCb) {
        const cb = pendingFaviconDoneCb;
        pendingFaviconDoneCb = null;
        try { cb(); } catch {}
      }
      showToast(msg);
    };
    if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) {
      const fr = new FileReader();
      fr.onload = () => {
        const dataUrl = String(fr.result || '');
        if (!dataUrl.startsWith('data:image/')) return;
        state.customFaviconDataUrl = dataUrl;
        state.faviconMode = 'custom';
        finishCustomFavicon('Applied custom SVG crest as your tab favicon!');
      };
      fr.readAsDataURL(file);
    } else {
      const fr = new FileReader();
      fr.onload = () => {
        const img = new Image();
        img.onload = () => {
          const size = 96;
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          const s = Math.min(img.width, img.height);
          ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
          state.customFaviconDataUrl = canvas.toDataURL('image/png');
          state.faviconMode = 'custom';
          finishCustomFavicon('Applied custom crest image as your tab favicon!');
        };
        img.src = String(fr.result || '');
      };
      fr.readAsDataURL(file);
    }
  });

  // Export actions
  const exportBaseTitle = () => {
    const root = state.tree?.individuals.get(state.rootId);
    return state.customTitle.trim() || `${state.view}-${displayName(root, state.maskLiving)}`;
  };
  const renderFramedPoster = () => renderChart(state.tree, state.rootId, buildRenderOptions(true));
  const renderUnframedChartForPoster = () => renderChart(state.tree, state.rootId, { ...buildRenderOptions(true), posterFrame: false });

  els.exportPosterBtn?.addEventListener('click', () => {
    closeDropdowns();
    const chartOnly = renderUnframedChartForPoster();
    const active = registry.getActive();
    exportArchivalWallPoster(chartOnly.svg, {
      title: state.customTitle.trim() || active?.label || state.tree?.meta?.treeName || 'Family Tree Archive',
      subtitle: `${state.tree?.stats?.people?.toLocaleString() || 0} people · ${state.tree?.stats?.families?.toLocaleString() || 0} families · Family Tree Studio`,
      shareUrl: typeof window !== 'undefined' ? window.location.href : '',
      theme: state.customTheme || THEMES[state.theme] || THEMES.parchment,
      crestPack: state.crestPack || 'classic',
      filename: exportBaseTitle() + '-24x36-wall-poster',
    });
    showToast('🖼️ Downloaded 24×36 Museum Archival Wall Poster (.SVG with scannable QR)!');
  });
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
  els.exportZipBtn?.addEventListener('click', () => {
    closeDropdowns();
    downloadOfflineHeirloomZip();
  });

  // Inspector actions
  els.closeInspectorBtn.addEventListener('click', () => closeInspector(true));
  els.inspAvatar.addEventListener('click', () => {
    const person = state.tree?.individuals.get(state.selectedId);
    if (!person) return;
    if (state.maskLiving && person.isLiving) {
      showToast('Disable Mask Living People to view or add portraits.');
      return;
    }
    if (person.photoDataUrl) {
      openPortraitLightbox(person);
    } else {
      promptProfilePhotoUpload(person);
    }
  });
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

  els.inspAddPersonBtn?.addEventListener('click', () => {
    openAddOrEditPerson('add', state.selectedId || state.rootId);
  });

  els.inspEditPersonBtn?.addEventListener('click', () => {
    if (!state.selectedId) return;
    openAddOrEditPerson('edit', state.selectedId);
  });

  els.inspAddContribBtn?.addEventListener('click', () => {
    const person = state.tree?.individuals.get(state.selectedId);
    if (!person) return;
    openContributionForPerson(person);
  });

  els.inspBranchTreeBtn?.addEventListener('click', () => {
    openBranchWizard(state.selectedId || state.rootId);
  });

  els.inspMedicalBtn?.addEventListener('click', () => {
    openMedicalCard(state.selectedId || state.rootId);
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

  els.inspectorBody.addEventListener('click', async e => {
    const traceBtn = e.target.closest('[data-trace-kinship]');
    if (traceBtn && state.tree) {
      const [fromId, toId] = String(traceBtn.dataset.traceKinship || '').split('::');
      const kp = computeKinshipPath(state.tree, fromId, toId);
      if (kp?.found) {
        const baseLbl = kp.shortBadge || kp.label;
        const stepSuffix = /\bsteps?\b/i.test(baseLbl) ? '' : ` (${kp.hops} step${kp.hops === 1 ? '' : 's'})`;
        setKinshipPathHighlight(kp.pathIds, `${baseLbl}${stepSuffix}`);
        showToast(`✨ Highlighted ${kp.label} connection path on the chart!`);
      }
      return;
    }
    const worldBtn = e.target.closest('[data-toggle-world-history]');
    if (worldBtn && state.selectedId) {
      state.showWorldHistory = !state.showWorldHistory;
      openInspector(state.selectedId);
      showToast(state.showWorldHistory ? '🌍 Historical world context shown on timeline.' : 'World history hidden.');
      return;
    }
    const ytBtn = e.target.closest('[data-insp-play-yt]');
    if (ytBtn) {
      const slot = els.inspectorBody.querySelector(`#${ytBtn.dataset.ytSlot}`);
      if (!slot) return;
      if (!slot.classList.contains('hidden')) {
        slot.innerHTML = '';
        slot.classList.add('hidden');
        ytBtn.textContent = '▶ Play Clip';
      } else {
        const vid = ytBtn.dataset.inspPlayYt;
        slot.classList.remove('hidden');
        slot.innerHTML = `<div style="position:relative;padding-bottom:56.25%;height:0;overflow:hidden;border-radius:10px;background:#000">
          <iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(vid)}?rel=0" title="Embedded media player" style="position:absolute;top:0;left:0;width:100%;height:100%;border:0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>
        </div>`;
        ytBtn.textContent = '✕ Hide Player';
      }
      return;
    }
    const memPrompt = e.target.closest('[data-quick-memory-prompt]');
    if (memPrompt) {
      const person = state.tree?.individuals.get(memPrompt.dataset.quickMemoryPrompt);
      if (person) openContributionForPerson(person, { initialTab: 'story' });
      return;
    }
    const jump = e.target.closest('[data-jump-id]');
    if (jump) { openInspector(jump.dataset.jumpId); return; }
    const replayTrip = e.target.closest('[data-replay-trip-id]');
    if (replayTrip) {
      const trip = (state.tree?.trips || []).find(t => t.id === replayTrip.dataset.replayTripId);
      if (trip) openTripReplay(state.selectedId, trip);
      return;
    }
    const replay = e.target.closest('[data-replay-person]');
    if (replay) { openTripReplay(replay.dataset.replayPerson); return; }
    const petThumb = e.target.closest('[data-pet-photo-idx]');
    if (petThumb && state.selectedId) {
      openPetLightbox(state.selectedId, parseInt(petThumb.dataset.petPhotoIdx, 10));
      return;
    }
    const addPet = e.target.closest('[data-add-pet-for]');
    if (addPet) {
      const person = state.tree?.individuals.get(addPet.dataset.addPetFor);
      if (person) openContributionForPerson(person, { initialTab: 'pet' });
      return;
    }
    const loadFolder = e.target.closest('[data-load-media-folder]');
    if (loadFolder) { els.mediaFolderInput?.click(); return; }
    const addWork = e.target.closest('[data-add-work-for]');
    if (addWork) {
      const person = state.tree?.individuals.get(addWork.dataset.addWorkFor);
      if (person) openContributionForPerson(person, { initialTab: 'work' });
      return;
    }
    const openDoc = e.target.closest('[data-open-work-doc]');
    if (openDoc && state.selectedId) {
      const person = state.tree?.individuals.get(state.selectedId);
      const work = person?.works?.[parseInt(openDoc.dataset.openWorkDoc, 10)];
      const rawUrl = work?.documentUrl || work?.documentDataUrl || '';
      if (!rawUrl) return;
      try {
        const resolved = isPrivateVaultFileUrl(rawUrl) ? await resolvePrivateMediaUrl(rawUrl) : rawUrl;
        if (resolved) window.open(resolved, '_blank', 'noopener,noreferrer');
      } catch {
        showToast('Could not open archived document copy — verify you are signed in.');
      }
      return;
    }
    const thumb = e.target.closest('[data-lightbox-idx]');
    if (thumb && state.selectedId) {
      openMediaLightbox(state.selectedId, parseInt(thumb.dataset.lightboxIdx, 10));
    }
  });

  // Media Lightbox controls (multi-photo gallery carousel, face-tagging, filmstrip & mobile swipe)
  els.lightboxCloseBtn?.addEventListener('click', closeMediaLightbox);
  els.lightboxPrevBtn?.addEventListener('click', () => stepLightboxSlide(-1));
  els.lightboxNextBtn?.addEventListener('click', () => stepLightboxSlide(1));
  els.lightboxTagBtn?.addEventListener('click', () => {
    setLightboxTagMode(!activeLightbox?.tagMode);
  });
  els.lightboxImg?.addEventListener('click', e => {
    if (!activeLightbox?.tagMode) return;
    const rect = els.lightboxImg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const xPct = Math.max(2, Math.min(98, ((e.clientX - rect.left) / rect.width) * 100));
    const yPct = Math.max(2, Math.min(98, ((e.clientY - rect.top) / rect.height) * 100));
    openLightboxTagPicker(xPct, yPct);
  });
  els.lightboxTagsLayer?.addEventListener('click', e => {
    const pin = e.target.closest('[data-tag-person-id]');
    if (!pin) return;
    const pid = pin.dataset.tagPersonId;
    if (pid && state.tree?.individuals?.has(pid)) {
      closeMediaLightbox();
      jumpToPerson(pid, true);
    }
  });
  els.lightboxStrip?.addEventListener('click', e => {
    const thumbBtn = e.target.closest('[data-slide-idx]');
    if (!thumbBtn) return;
    const idx = parseInt(thumbBtn.dataset.slideIdx, 10);
    if (Number.isFinite(idx)) showLightboxSlide(idx);
  });
  let lightboxTouchStartX = null;
  els.lightboxStage?.addEventListener('touchstart', e => {
    if (e.touches.length === 1) lightboxTouchStartX = e.touches[0].clientX;
  }, { passive: true });
  els.lightboxStage?.addEventListener('touchend', e => {
    if (lightboxTouchStartX == null || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - lightboxTouchStartX;
    lightboxTouchStartX = null;
    if (Math.abs(dx) >= 42) stepLightboxSlide(dx < 0 ? 1 : -1);
  }, { passive: true });
  els.lightboxSetPortraitBtn?.addEventListener('click', setActiveLightboxAsPortrait);
  els.lightboxChangePhotoBtn?.addEventListener('click', () => {
    const pid = activeLightbox?.personId || state.selectedId;
    const person = pid ? state.tree?.individuals.get(pid) : null;
    closeMediaLightbox();
    if (person) promptProfilePhotoUpload(person);
  });
  els.mediaLightbox?.addEventListener('click', e => {
    if (e.target === els.mediaLightbox) closeMediaLightbox();
  });

  // Modal shell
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
  let panStart = { x: 0, y: 0, tx: 0, ty: 0, pointerType: 'mouse', downTarget: null, captured: false };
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

  function resolveInteractiveTarget(downTarget, clientX, clientY) {
    const pick = (el) => {
      if (!el || typeof el.closest !== 'function') return null;
      const sibEl = el.closest('[data-sibling-of]');
      if (sibEl) return { kind: 'sibling', el: sibEl };
      const petEl = el.closest('[data-pet-id]');
      if (petEl) return { kind: 'pet', el: petEl };
      const nodeEl = el.closest('[data-person-id]');
      if (nodeEl) return { kind: 'person', el: nodeEl };
      return null;
    };
    return pick(downTarget) || pick(document.elementFromPoint(clientX, clientY));
  }

  els.viewport.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1) {
      gestureDragged = false;
      pinchStart = null;
      panStart = {
        x: e.clientX,
        y: e.clientY,
        tx: state.tx,
        ty: state.ty,
        pointerType: e.pointerType || 'mouse',
        downTarget: e.target || null,
        captured: false,
      };
    } else if (activePointers.size === 2) {
      gestureDragged = true;
      for (const pid of activePointers.keys()) {
        try { els.viewport.setPointerCapture(pid); } catch {}
      }
      panStart.captured = true;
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
      // Ergonomic touch slop (14px for touch/pen vs 6px for mouse) so natural thumb taps never register as drags!
      const dragSlop = (panStart.pointerType === 'touch' || panStart.pointerType === 'pen') ? 14 : 6;
      if (gestureDragged || Math.hypot(dx, dy) > dragSlop) {
        if (!gestureDragged) {
          gestureDragged = true;
          if (!panStart.captured) {
            try { els.viewport.setPointerCapture(e.pointerId); } catch {}
            panStart.captured = true;
          }
          els.viewport.classList.add('panning');
        }
        state.tx = panStart.tx + dx;
        state.ty = panStart.ty + dy;
        applyTransform(false);
      }
    }
  });

  const endPointer = (e, isCancel = false) => {
    if (!activePointers.has(e.pointerId)) return;
    const wasSingle = activePointers.size === 1;
    const downTarget = panStart.downTarget;
    activePointers.delete(e.pointerId);
    try { els.viewport.releasePointerCapture(e.pointerId); } catch {}
    els.viewport.classList.remove('panning');

    if (activePointers.size === 1) {
      const [rem] = activePointers.values();
      panStart = { x: rem.x, y: rem.y, tx: state.tx, ty: state.ty, pointerType: panStart.pointerType, downTarget: null, captured: false };
      pinchStart = null;
      return;
    }

    if (!isCancel && wasSingle && !gestureDragged) {
      const hit = resolveInteractiveTarget(downTarget, e.clientX, e.clientY);
      if (hit?.kind === 'sibling') {
        const pid = hit.el.dataset.siblingOf;
        if (pid && state.tree?.individuals.has(pid)) {
          if (state.rootId && state.rootId !== pid) state.history.push(state.rootId);
          state.rootId = pid;
          state.selectedId = pid;
          setActiveView('constellation');
          const p = state.tree.individuals.get(pid);
          showToast(`Showing siblings & extended family of ${fmtPersonName(p, state.maskLiving)}`);
          return;
        }
      }
      if (hit?.kind === 'pet' && hit.el.dataset.petOwner) {
        const ownerId = hit.el.dataset.petOwner;
        const petId = hit.el.dataset.petId || '';
        openInspector(ownerId);
        const owner = state.tree?.individuals.get(ownerId);
        const hasPetPhoto = owner?.pets?.some(pt => Boolean(pt.photoUrl || pt.photoDataUrl));
        if (hasPetPhoto) openPetLightbox(ownerId, petId);
        return;
      }
      if (hit?.kind === 'person' && hit.el.dataset.personId) {
        openInspector(hit.el.dataset.personId);
      } else if (!isMobileViewport() && !els.inspector.classList.contains('hidden')) {
        closeInspector(true);
      }
    }
  };

  els.viewport.addEventListener('pointerup', e => endPointer(e, false));
  els.viewport.addEventListener('pointercancel', e => endPointer(e, true));

  els.viewport.addEventListener('dblclick', e => {
    const nodeEl = e.target.closest?.('[data-person-id]');
    if (nodeEl?.dataset.personId) {
      jumpToPerson(nodeEl.dataset.personId, true);
      showToast(`Centered tree on ${displayName(state.tree.individuals.get(nodeEl.dataset.personId), state.maskLiving)}`);
    }
  });

  els.viewport.addEventListener('wheel', e => {
    e.preventDefault();
    // Pinch-to-zoom (browsers emit ctrlKey=true) or Ctrl/Cmd + Wheel zooms smoothly at the cursor
    if (e.ctrlKey || e.metaKey) {
      const factor = Math.exp(-e.deltaY * 0.011);
      zoomAt(Math.max(0.75, Math.min(1.35, factor)), e.clientX, e.clientY, false);
      return;
    }
    // Natural accessible vertical/horizontal scrolling (Shift + Wheel scrolls horizontally)
    const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 320 : 1;
    const dx = (e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX) * unit;
    const dy = (e.shiftKey && e.deltaX === 0 ? 0 : e.deltaY) * unit;
    state.tx -= dx;
    state.ty -= dy;
    applyTransform(false);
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
      closeDropdowns();
      if (isMobileViewport()) els.searchIsland.classList.add('mobile-open');
      els.searchInput.focus();
      els.searchInput.select?.();
      return;
    }
    const tag = e.target?.tagName;
    const inpType = tag === 'INPUT' ? String(e.target.type || 'text').toLowerCase() : '';
    const isNonTextControl = tag === 'INPUT' && ['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'file', 'color'].includes(inpType);
    const isTextEditable = Boolean(
      e.target?.isContentEditable ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      (tag === 'INPUT' && !isNonTextControl)
    );
    if (isTextEditable) return;
    if (getGuidedTour().isActive()) return;
    if (document.getElementById('trip-lb-backdrop')) {
      if (e.key === 'Escape') document.getElementById('trip-lb-close')?.click();
      return;
    }
    if (document.getElementById('ws-confirm-overlay')) return;
    if (document.querySelector('.theater-overlay')) return;
    if (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      if (e.repeat) return;
      openFeedbackDialog();
      return;
    }
    if (document.getElementById('feedback-modal-overlay')) return;
    if (activeLightbox) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); stepLightboxSlide(-1); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); stepLightboxSlide(1); return; }
      if (e.key === 'Escape') { closeMediaLightbox(); return; }
      return;
    }
    if (!els.modalBackdrop.classList.contains('hidden')) {
      if (e.key === 'Escape') closeModal();
      return;
    }
    const allowCanvasArrowPan = state.view !== 'photos' && !activeLiveMap;
    if (e.key === '+' || e.key === '=') {
      if (activeLiveMap) activeLiveMap.zoomIn();
      else if (state.view !== 'photos') zoomAt(1.22, null, null, true);
    } else if (e.key === '-') {
      if (activeLiveMap) activeLiveMap.zoomOut();
      else if (state.view !== 'photos') zoomAt(1 / 1.22, null, null, true);
    } else if (e.key === '0') {
      if (activeLiveMap) activeLiveMap.fitAll();
      else if (state.view !== 'photos') fitToViewport(true);
    } else if (e.key.toLowerCase() === 'r') {
      if (activeLiveMap) activeLiveMap.fitAll();
      else if (state.view !== 'photos') focusOnRoot(true);
    } else if (e.key.toLowerCase() === 'o') {
      if (state.view !== 'photos' && !activeLiveMap) {
        e.preventDefault();
        rotateTreeOrientation();
      }
    } else if (e.key === 'ArrowDown' && allowCanvasArrowPan) {
      e.preventDefault();
      state.ty -= 104;
      applyTransform(true);
    } else if (e.key === 'ArrowUp' && allowCanvasArrowPan) {
      e.preventDefault();
      state.ty += 104;
      applyTransform(true);
    } else if (e.key === 'ArrowRight' && allowCanvasArrowPan) {
      e.preventDefault();
      state.tx -= 104;
      applyTransform(true);
    } else if (e.key === 'ArrowLeft' && allowCanvasArrowPan) {
      e.preventDefault();
      state.tx += 104;
      applyTransform(true);
    } else if (e.key === '/') {
      e.preventDefault();
      closeDropdowns();
      if (isMobileViewport()) els.searchIsland.classList.add('mobile-open');
      els.searchInput.focus();
      els.searchInput.select?.();
    } else if (e.key === '?') {
      e.preventDefault();
      closeDropdowns();
      closeInspector(false);
      setStylePanelOpen(false);
      getGuidedTour().start('welcome');
    } else if (e.key === 'Escape') {
      if (activeLightbox) { closeMediaLightbox(); return; }
      if (!els.modalBackdrop.classList.contains('hidden')) { closeModal(); return; }
      if (!els.stylePanel.classList.contains('hidden')) { setStylePanelOpen(false); return; }
      const hasDropdownOpen = !els.insightsDropdown.classList.contains('hidden')
        || !els.exportDropdown.classList.contains('hidden')
        || Boolean(els.moreViewsMenu && !els.moreViewsMenu.classList.contains('hidden'));
      if (hasDropdownOpen) { closeDropdowns(); return; }
      const mapFiltersPanel = document.getElementById('live-map-filters-panel');
      if (mapFiltersPanel && !mapFiltersPanel.classList.contains('hidden')) {
        document.getElementById('lmf-close')?.click();
        return;
      }
      const mapRosterPanel = document.getElementById('live-map-roster');
      if (mapRosterPanel && !mapRosterPanel.classList.contains('hidden')) {
        document.getElementById('lmr-close')?.click();
        return;
      }
      if (els.searchIsland.classList.contains('mobile-open')) {
        els.searchIsland.classList.remove('mobile-open');
        els.searchResults.classList.add('hidden');
        return;
      }
      if (!els.inspector.classList.contains('hidden')) {
        closeInspector(true);
      }
    }
  });

  window.addEventListener('resize', () => {
    syncBackdrop();
    activeLiveMap?.resize();
  });

  // Back-button guard: close lightbox/modal/inspector or switch loaded vaults instead of losing an imported tree
  window.addEventListener('popstate', (e) => {
    if (activeLightbox) {
      closeMediaLightbox();
      return;
    }
    if (!els.modalBackdrop.classList.contains('hidden')) {
      closeModal();
      return;
    }
    if (!els.inspector.classList.contains('hidden')) {
      closeInspector(true);
      return;
    }
    const targetVid = e.state?.ftsVaultId;
    if (targetVid && registry.vaults.has(targetVid) && targetVid !== state.activeVaultId) {
      const v = registry.setActive(targetVid);
      if (v) activateVaultEntry(v, true, { fromPopState: true });
    }
  });
}

/* ---------- Async Boot (Saved Preferences + Extensible QR Deep-Links + File-Backed Vault) ---------- */
function applyResolvedPrefsToState(prefs) {
  state.theme = THEMES[prefs.theme] ? prefs.theme : 'parchment';
  state.crestPack = CREST_PACKS[prefs.crestPack] ? prefs.crestPack : 'shire';
  state.faviconMode = prefs.faviconMode || 'auto';
  state.customFaviconDataUrl = prefs.customFaviconDataUrl || '';
  state.lineStyle = prefs.lineStyle === 'classic' ? 'classic' : 'curved';
  state.colorLens = ['branch', 'heritage', 'gaps', 'stories'].includes(prefs.colorLens) ? prefs.colorLens : 'branch';
  state.orientationMode = ['auto', 'vertical', 'horizontal'].includes(prefs.orientationMode) ? prefs.orientationMode : 'auto';
  state.autoRotateDeep = prefs.autoRotateDeep !== false;
  state.showFlags = prefs.showFlags !== false;
  state.showDates = prefs.showDates !== false;
  state.showPlaces = prefs.showPlaces !== false;
  state.showHeaders = prefs.showHeaders !== false;
  state.showPets = prefs.showPets !== false;
  state.showStepChildren = prefs.showStepChildren !== false;
  state.showNicknames = prefs.showNicknames !== false;
  state.nameLabelMode = NAME_LABEL_MODES[prefs.nameLabelMode] ? prefs.nameLabelMode : 'birth';
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.nameLabelMode = state.nameLabelMode;
  }
  state.showSources = Boolean(prefs.showSources);
  state.maskLiving = Boolean(prefs.maskLiving);
  state.hiddenVaultIds = Array.isArray(prefs.hiddenVaultIds) ? prefs.hiddenVaultIds : [];
  if (Array.isArray(prefs.bridges) && prefs.bridges.length > 0) {
    registry.setBridges(prefs.bridges);
  }
  if (prefs.selfPersonByVault && typeof prefs.selfPersonByVault === 'object') {
    state.selfPersonByVault = { ...(state.selfPersonByVault || {}), ...prefs.selfPersonByVault };
  }
  state.tourWelcomeVersion = Math.max(state.tourWelcomeVersion || 0, Number(prefs.tourWelcomeVersion) || 0);
  state.tourSigninVersion = Math.max(state.tourSigninVersion || 0, Number(prefs.tourSigninVersion) || 0);
  if (state.tourWelcomeVersion > 0 || state.tourSigninVersion > 0) {
    saveLocalTourState({
      welcomeVersion: state.tourWelcomeVersion,
      signinVersion: state.tourSigninVersion,
    });
  }

  if (els.optFlags) els.optFlags.checked = state.showFlags;
  if (els.optDates) els.optDates.checked = state.showDates;
  if (els.optPlaces) els.optPlaces.checked = state.showPlaces;
  if (els.optHeaders) els.optHeaders.checked = state.showHeaders;
  syncQuickPetsToggleUI();
  if (els.optStepChildren) els.optStepChildren.checked = state.showStepChildren;
  syncOrientationUI();
  syncViewTabUI();
  if (els.optNicknames) els.optNicknames.checked = state.showNicknames;
  if (els.optSources) els.optSources.checked = state.showSources;
  if (els.optMaskLiving) els.optMaskLiving.checked = state.maskLiving;
  syncFaviconAndBrand();
}

async function resolveIncomingLinkSpec() {
  const raw = parseStudioShareUrl(typeof window !== 'undefined' ? window.location.search : '');
  if (!raw.shortCode) return raw;
  const apiBase = bridgeClient.getBridgeUrl() || (window.location.origin && window.location.protocol.startsWith('http') ? window.location.origin : '');
  if (!apiBase) return raw;
  try {
    const res = await fetch(`${apiBase}/api/shares/${encodeURIComponent(raw.shortCode)}`);
    if (!res.ok) {
      if (res.status === 404) {
        setTimeout(() => showToast(`Share code "${raw.shortCode}" was not found or has expired — showing default tree.`), 450);
      }
      return raw;
    }
    const data = await res.json();
    const s = data.share || {};
    return {
      ...raw,
      hasParams: true,
      vaults: Array.isArray(s.vaults) ? s.vaults : raw.vaults,
      rootId: s.rootId || raw.rootId,
      view: s.view || raw.view,
      generations: s.generations ?? raw.generations,
      theme: s.theme || raw.theme,
      crestPack: s.crestPack || raw.crestPack,
      timeMachineYear: s.timeMachineYear ?? raw.timeMachineYear,
      tripId: s.tripId || raw.tripId,
      theater: Boolean(s.theater || raw.theater),
      tour: Boolean(s.tour || raw.tour),
      maskLiving: s.maskLiving ?? raw.maskLiving,
      prefMode: s.prefMode === 'apply' ? 'apply' : 'suggest',
      promptVisibility: (Array.isArray(s.vaults) && s.vaults.length > 1) || raw.promptVisibility,
    };
  } catch {
    return raw;
  }
}

async function boot() {
  loadSavedThemes();
  const savedPrefs = loadUserPreferences();
  const linkSpec = await resolveIncomingLinkSpec();
  const effPrefs = resolveEffectivePreferences(savedPrefs, linkSpec);
  applyResolvedPrefsToState(effPrefs);
  applyBodyTheme();
  syncThemeSelectionUI();
  bindEvents();

  // Wire Private Archive QR Landing secondary buttons
  els.vaultGateOpenGed?.addEventListener('click', () => {
    closeVaultGate();
    launchUnifiedNewTreeModal();
  });
  els.vaultGateDemoBtn?.addEventListener('click', async () => {
    closeVaultGate();
    try {
      const demo = await registry.showDemoVault({ activate: true, baseUrl: DEFAULT_DEMO_VAULT_URL });
      if (demo) activateVaultEntry(demo, true);
    } catch {}
    showToast('Exploring the Shire Demo Vault — click Apps anytime to sign in to your private archive.');
  });

  // Restore any browser-cached local CSV / Spreadsheet / .GED trees first so Back/Refresh never loses work!
  const sessionMeta = loadWorkspaceSessionMeta();
  if (sessionMeta.demoExplicitlyShown) {
    registry.keepDemoAlongsideRealTrees = true;
  }
  const restoredLocals = await registry.restoreCachedLocalVaults();
  const explicitDemoRequested = linkSpec.vaults.includes('shire-demo') && restoredLocals.length === 0;

  // Auto-initialize Firebase Auth & Firestore preference sync when served from Cloud Run
  const apiOrigin = bridgeClient.getBridgeUrl() || (typeof window !== 'undefined' && window.location.protocol.startsWith('http') ? window.location.origin : '');
  if (apiOrigin) {
    onFirebaseUserChange(async (fb) => {
      syncAccountBadge();
      if (fb.user && fb.idToken) {
        if (!bridgeClient.isConfigured()) bridgeClient.setBridgeUrl(apiOrigin);
        bridgeClient.setSession(fb.idToken, fb.user);
        let me = null;
        try {
          me = await bridgeClient.getMe();
          if (me?.prefs && Object.keys(me.prefs).length > 0 && !linkSpec.hasParams) {
            applyResolvedPrefsToState({ ...loadUserPreferences(), ...me.prefs });
            applyBodyTheme();
            syncThemeSelectionUI();
            if (state.tree) renderDiagram(true);
          }
        } catch {}
        if (pendingPrivateGate) {
          await unlockPendingPrivateVaults(me);
        } else if (
          Array.isArray(me?.vaults) &&
          me.vaults.length > 0 &&
          isViewingDemoTree() &&
          !explicitDemoRequested &&
          !linkSpec.remoteUrl
        ) {
          // Signed-in user has their own private vault and is currently only on the default LOTR demo:
          // auto-unlock their primary private vault and auto-hide the LOTR demo!
          try {
            await unlockPrivateVaultById(me.vaults[0].vaultId, {
              memberRecord: me.vaults[0],
              silent: true,
            });
          } catch {}
        }
      } else {
        bridgeClient.setSession(null, null);
        if (pendingPrivateGate) renderVaultGateActions({ busy: false });
      }
    });
    initFirebaseFromServer(apiOrigin).then((fbSnap) => {
      if (fbSnap?.configured && !bridgeClient.isConfigured()) {
        bridgeClient.setBridgeUrl(apiOrigin);
      }
      syncAccountBadge();
      if (pendingPrivateGate && !unlockingPrivateVaults) {
        renderVaultGateActions({ busy: false });
      }
    }).catch(() => {
      if (pendingPrivateGate && !unlockingPrivateVaults) {
        renderVaultGateActions({ busy: false });
      }
    });
  }

  if (linkSpec.view) {
    state.view = linkSpec.view;
    syncViewTabUI();
  }
  if (linkSpec.generations != null) {
    setCurrentGen(linkSpec.generations);
  }

  try {
    const demo = await registry.loadDemoVault(DEFAULT_DEMO_VAULT_URL);
    const unavailableVaultIds = [];

    // Load optional external public vault URL (?vurl=...), restored local tree, or demo fallback
    if (linkSpec.remoteUrl) {
      try {
        const remote = await registry.loadRemoteVault(linkSpec.remoteUrl);
        activateVaultEntry(remote, true, { initialBoot: true });
      } catch {
        activateVaultEntry(demo, true, { initialBoot: true });
      }
    } else if (restoredLocals.length > 0 && !explicitDemoRequested) {
      const lastVault = (sessionMeta.lastActiveVaultId && registry.vaults.get(sessionMeta.lastActiveVaultId))
        || restoredLocals[restoredLocals.length - 1];
      registry.setActive(lastVault.id);
      activateVaultEntry(lastVault, true, { initialBoot: true });
    } else {
      activateVaultEntry(demo, true, { initialBoot: true });
    }

    // Track any private vault IDs requested by a QR code that aren't locally loaded yet (ignoring shire-demo)
    if (linkSpec.vaults.length > 0) {
      for (const vid of linkSpec.vaults) {
        if (vid === 'shire-demo') continue;
        if (!registry.vaults.has(vid)) unavailableVaultIds.push(vid);
      }
    }

    // Apply requested focus person, Time Machine year, Trip Replay, or Heirloom Theater
    if (linkSpec.rootId && state.tree?.individuals.has(linkSpec.rootId)) {
      centerTreeOn(linkSpec.rootId, false);
    }
    if (linkSpec.timeMachineYear != null) {
      state.timeMachineActive = true;
      document.body.classList.add('tm-open');
      const r = computeTreeYearRange(state.tree);
      state.timeMachineMin = r.min;
      state.timeMachineMax = r.max;
      state.timeMachineYear = Math.max(r.min, Math.min(r.max, linkSpec.timeMachineYear));
      updateTimeMachineUi();
      renderDiagram(true);
    }
    if (unavailableVaultIds.length > 0) {
      openVaultGate(unavailableVaultIds, linkSpec);
    } else if (linkSpec.tripId) {
      openTripReplay();
    } else if (linkSpec.theater) {
      launchHeirloomTheater({ tree: state.tree, maskLiving: state.maskLiving });
    } else if (linkSpec.promptVisibility && registry.listVaults().length > 1) {
      renderMultiTreePromptModal({
        loadedVaults: registry.listVaults(),
        unavailableVaultIds,
        hiddenVaultIds: state.hiddenVaultIds,
        openModal,
        closeModal,
        onApplyVisibility: (visibleIds, hiddenIds) => {
          state.hiddenVaultIds = hiddenIds;
          persistCurrentPrefs();
          if (visibleIds.length > 1) {
            activateFederatedTree(registry.getFederatedView(visibleIds));
          } else if (visibleIds.length === 1) {
            const entry = registry.setActive(visibleIds[0]);
            if (entry) activateVaultEntry(entry, true);
          }
        },
      });
    } else if (shouldAutoStartTour('welcome', { linkSpec, userPrefs: effPrefs })) {
      setTimeout(() => {
        if (!els.modalBackdrop.classList.contains('hidden')) return;
        if (pendingPrivateGate) return;
        getGuidedTour().start('welcome');
      }, 480);
    }
  } catch (err) {
    console.error('Failed to load initial Shire demo vault:', err);
    showToast('Click + New / Open Tree to import your family spreadsheet or .ged file.');
  }
}

boot();

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof window !== 'undefined' && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

