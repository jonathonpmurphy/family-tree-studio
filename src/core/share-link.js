/**
 * share-link.js — Extensible QR Deep-Link Codec & Individual Preferences Persistence.
 *
 * Supports two complementary scalable link formats:
 * 1) Self-contained deep-links (?vaults=shire-demo&root=@I1@&view=pedigree&theme=shire&pref=suggest)
 *    - Works 100% statically with zero backend; never embeds private family names/data in the URL!
 * 2) Short dynamic preset links (?s=xmas-2026) resolved via Firestore/Cloud Run Bridge
 *    - Keeps printed QR codes super compact (Version 2-3) & dynamically updatable without reprinting!
 *
 * Preference Precedence Model:
 * - User's personal display preferences persist locally (localStorage) + sync to Firestore when signed in.
 * - Link `pref=suggest` applies the link's content context (vaults, root, view, Time Machine, trip)
 *   while honoring the recipient's saved display preferences (theme/crest/mask).
 * - Link `pref=apply` applies the link's exact visual style (ideal for themed Christmas cards).
 */

const USER_PREFS_KEY = 'fts_user_prefs_v1';

export const NAME_LABEL_MODES = {
  birth: {
    id: 'birth',
    short: 'Birth name',
    title: 'Birth Name',
    surnameField: 'Birth / Maiden Surname',
    optionLabel: 'Birth name (Genealogy / Ancestry standard)',
  },
  legal: {
    id: 'legal',
    short: 'Legal name',
    title: 'Legal Name',
    surnameField: 'Legal Surname',
    optionLabel: 'Legal name (Current legal / married name)',
  },
  recorded: {
    id: 'recorded',
    short: 'Recorded name',
    title: 'Recorded Name',
    surnameField: 'Surname',
    optionLabel: 'Recorded name (Neutral archival label)',
  },
};

export function getNameRecordLabel(mode = 'birth') {
  return NAME_LABEL_MODES[mode] || NAME_LABEL_MODES.birth;
}

export const DEFAULT_USER_PREFS = {
  theme: 'parchment',
  crestPack: 'shire',
  faviconMode: 'auto',
  customFaviconDataUrl: '',
  lineStyle: 'curved',
  colorLens: 'branch',
  orientationMode: 'auto',
  autoRotateDeep: true,
  nameLabelMode: 'birth',
  showFlags: true,
  showDates: true,
  showPlaces: true,
  showHeaders: true,
  showPets: true,
  showStepChildren: true,
  showNicknames: true,
  showSources: false,
  maskLiving: false,
  hiddenVaultIds: [],
  bridges: [],
  selfPersonByVault: {},
  tourWelcomeVersion: 0,
  tourSigninVersion: 0,
};

export function loadUserPreferences() {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(USER_PREFS_KEY) : null;
    if (!raw) return { ...DEFAULT_USER_PREFS, _hasSaved: false };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_USER_PREFS,
      ...parsed,
      colorLens: ['branch', 'heritage', 'gaps', 'stories'].includes(parsed.colorLens) ? parsed.colorLens : 'branch',
      orientationMode: ['auto', 'vertical', 'horizontal'].includes(parsed.orientationMode) ? parsed.orientationMode : 'auto',
      autoRotateDeep: parsed.autoRotateDeep !== false,
      nameLabelMode: NAME_LABEL_MODES[parsed.nameLabelMode] ? parsed.nameLabelMode : 'birth',
      hiddenVaultIds: Array.isArray(parsed.hiddenVaultIds) ? parsed.hiddenVaultIds : [],
      bridges: Array.isArray(parsed.bridges) ? parsed.bridges : [],
      selfPersonByVault: (parsed.selfPersonByVault && typeof parsed.selfPersonByVault === 'object') ? parsed.selfPersonByVault : {},
      tourWelcomeVersion: Number(parsed.tourWelcomeVersion) || 0,
      tourSigninVersion: Number(parsed.tourSigninVersion) || 0,
      _hasSaved: true,
    };
  } catch {
    return { ...DEFAULT_USER_PREFS, _hasSaved: false };
  }
}

export function saveUserPreferences(prefs) {
  const clean = {
    theme: prefs.theme || DEFAULT_USER_PREFS.theme,
    crestPack: prefs.crestPack || DEFAULT_USER_PREFS.crestPack,
    faviconMode: prefs.faviconMode || DEFAULT_USER_PREFS.faviconMode,
    customFaviconDataUrl: typeof prefs.customFaviconDataUrl === 'string' && prefs.customFaviconDataUrl.length < 48000 ? prefs.customFaviconDataUrl : '',
    lineStyle: prefs.lineStyle || DEFAULT_USER_PREFS.lineStyle,
    colorLens: ['branch', 'heritage', 'gaps', 'stories'].includes(prefs.colorLens) ? prefs.colorLens : 'branch',
    orientationMode: ['auto', 'vertical', 'horizontal'].includes(prefs.orientationMode) ? prefs.orientationMode : 'auto',
    autoRotateDeep: prefs.autoRotateDeep !== false,
    nameLabelMode: NAME_LABEL_MODES[prefs.nameLabelMode] ? prefs.nameLabelMode : DEFAULT_USER_PREFS.nameLabelMode,
    showFlags: prefs.showFlags !== false,
    showDates: prefs.showDates !== false,
    showPlaces: prefs.showPlaces !== false,
    showHeaders: prefs.showHeaders !== false,
    showPets: prefs.showPets !== false,
    showStepChildren: prefs.showStepChildren !== false,
    showNicknames: prefs.showNicknames !== false,
    showSources: Boolean(prefs.showSources),
    maskLiving: Boolean(prefs.maskLiving),
    hiddenVaultIds: Array.isArray(prefs.hiddenVaultIds) ? prefs.hiddenVaultIds : [],
    bridges: Array.isArray(prefs.bridges) ? prefs.bridges.slice(0, 60) : [],
    selfPersonByVault: (prefs.selfPersonByVault && typeof prefs.selfPersonByVault === 'object') ? prefs.selfPersonByVault : {},
    tourWelcomeVersion: Number(prefs.tourWelcomeVersion) || 0,
    tourSigninVersion: Number(prefs.tourSigninVersion) || 0,
  };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(USER_PREFS_KEY, JSON.stringify(clean));
    }
  } catch {}
  return clean;
}

/**
 * Builds a clean, compact, extensible Family Tree Studio deep-link URL.
 */
export function buildStudioShareUrl(baseUrl, opts = {}) {
  const base = String(baseUrl || 'https://example.org/family-tree-studio/').split('?')[0].split('#')[0];
  if (opts.shortCode) {
    return `${base}?s=${encodeURIComponent(opts.shortCode)}`;
  }

  const params = new URLSearchParams();
  const vaults = (opts.vaults || []).map(v => String(v).trim()).filter(Boolean);
  if (vaults.length > 0) params.set('vaults', vaults.join(','));
  if (opts.remoteUrl) params.set('vurl', opts.remoteUrl.trim());
  if (opts.rootId) params.set('root', opts.rootId);
  if (opts.view && opts.view !== 'pedigree') params.set('view', opts.view);
  if (opts.generations != null) params.set('gen', String(opts.generations));
  if (opts.includeStyle) {
    if (opts.theme) params.set('theme', opts.theme);
    if (opts.crestPack) params.set('crest', opts.crestPack);
    if (opts.maskLiving) params.set('mask', '1');
    params.set('pref', opts.lockStyle ? 'apply' : 'suggest');
  }
  if (opts.timeMachineYear != null) params.set('tm', String(opts.timeMachineYear));
  if (opts.tripId) params.set('trip', opts.tripId);
  if (opts.theater) params.set('theater', '1');
  if (opts.tour) params.set('tour', '1');
  if (vaults.length > 1 && opts.promptVisibility !== false) params.set('pick', '1');

  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

/**
 * Parses an incoming studio URL (or search string) into a clean normalized descriptor.
 */
export function parseStudioShareUrl(urlOrSearch) {
  const str = String(urlOrSearch || '');
  const qsIdx = str.indexOf('?');
  const search = qsIdx >= 0 ? str.slice(qsIdx) : (str.startsWith('?') ? str : '');
  const p = new URLSearchParams(search);

  const shortCode = p.get('s')?.trim() || null;
  const vaultsRaw = p.get('vaults') || p.get('vault') || p.get('tree') || '';
  const vaults = vaultsRaw.split(',').map(s => s.trim()).filter(Boolean);
  const remoteUrl = p.get('vurl')?.trim() || null;
  const rootId = p.get('root')?.trim() || null;
  const view = ['pedigree', 'fan', 'hourglass', 'descendants', 'map', 'timeline', 'bowtie', 'constellation', 'photos'].includes(p.get('view')) ? p.get('view') : null;
  const genNum = p.has('gen') ? parseInt(p.get('gen'), 10) : null;
  const generations = Number.isFinite(genNum) && genNum >= 1 && genNum <= 8 ? genNum : null;
  const theme = p.get('theme')?.trim() || null;
  const crestPack = p.get('crest')?.trim() || null;
  const tmNum = p.has('tm') ? parseInt(p.get('tm'), 10) : null;
  const timeMachineYear = Number.isFinite(tmNum) ? tmNum : null;
  const tripId = p.get('trip')?.trim() || null;
  const theater = p.get('theater') === '1';
  const tour = p.get('tour') === '1';
  const maskLiving = p.has('mask') ? p.get('mask') === '1' : null;
  const prefMode = p.get('pref') === 'apply' ? 'apply' : 'suggest';
  const promptVisibility = p.get('pick') === '1' || vaults.length > 1;

  const hasParams = Boolean(
    shortCode || vaults.length || remoteUrl || rootId || view || generations !== null ||
    theme || crestPack || timeMachineYear !== null || tripId || theater || tour || maskLiving !== null
  );

  return {
    hasParams,
    shortCode,
    vaults,
    remoteUrl,
    rootId,
    view,
    generations,
    theme,
    crestPack,
    timeMachineYear,
    tripId,
    theater,
    tour,
    maskLiving,
    prefMode,
    promptVisibility,
  };
}

/**
 * Resolves effective display settings by merging saved user preferences + incoming QR link parameters.
 */
export function resolveEffectivePreferences(savedPrefs, linkSpec) {
  const base = { ...DEFAULT_USER_PREFS, ...(savedPrefs || {}) };
  if (!linkSpec || !linkSpec.hasParams) return base;

  const shouldApplyStyle = linkSpec.prefMode === 'apply' || !savedPrefs?._hasSaved;
  return {
    ...base,
    theme: shouldApplyStyle && linkSpec.theme ? linkSpec.theme : base.theme,
    crestPack: shouldApplyStyle && linkSpec.crestPack ? linkSpec.crestPack : base.crestPack,
    maskLiving: linkSpec.maskLiving !== null ? linkSpec.maskLiving : base.maskLiving,
  };
}
