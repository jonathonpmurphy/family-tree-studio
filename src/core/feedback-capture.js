/**
 * feedback-capture.js — Pure Page-Context Snapshotter, Runtime Error Buffer &
 * Zero-Popup Auto-Screenshot Engine for Family Tree Studio In-App Feedback.
 *
 * Works cleanly across every visualization mode:
 *   - SVG Charts (Pedigree, Fan, Hourglass, Descendants, Timeline, Bowtie, Extended Family)
 *   - Interactive 3D MapLibre GL WebGL Map (with preserveDrawingBuffer readback)
 *   - Living Photo Wall & Open Inspector / Modals
 *   - Desktop & Mobile viewports (including optional native screen capture / file upload / paste)
 *
 * Privacy-first: nothing is ever sent automatically without the user reviewing the preview
 * and clicking Submit / Save / Copy.
 */

import { displayName } from './gedcom-parser.js';

export const FEEDBACK_CATEGORIES = [
  { id: 'bug', label: 'Bug / Glitch', icon: '🐛', placeholder: 'What happened, and what did you expect instead?' },
  { id: 'data', label: 'Data / Record Fix', icon: '📋', placeholder: 'Which person, date, place, or photo looks wrong or missing?' },
  { id: 'design', label: 'Design / Accessibility', icon: '🎨', placeholder: 'What looks cramped, unclear, hard to read, or awkward on your screen?' },
  { id: 'idea', label: 'Feature Idea', icon: '💡', placeholder: 'What would make exploring or contributing to the tree even better?' },
];

export const FEEDBACK_APP_VERSION = '3.24';
const LOCAL_FEEDBACK_KEY = 'fts_local_feedback_log_v1';
const MAX_ERROR_BUFFER = 8;

const errorBuffer = [];
let errorHooksInstalled = false;
let html2canvasPromise = null;

/**
 * Installs lightweight global error listeners once per session so bug reports
 * automatically include recent uncaught exceptions (never tokens or secrets).
 */
export function installFeedbackErrorCapture() {
  if (errorHooksInstalled || typeof window === 'undefined') return;
  errorHooksInstalled = true;

  const pushError = (kind, rawMsg, source = '') => {
    const msg = String(rawMsg || 'Unknown error').slice(0, 260);
    // Never capture strings resembling auth tokens
    if (/bearer\s+[a-z0-9._-]{20,}/i.test(msg) || /ghp_[a-z0-9]{12,}/i.test(msg)) return;
    errorBuffer.unshift({
      at: new Date().toISOString(),
      kind,
      message: msg,
      source: String(source || '').slice(0, 140),
    });
    if (errorBuffer.length > MAX_ERROR_BUFFER) errorBuffer.length = MAX_ERROR_BUFFER;
  };

  window.addEventListener('error', (ev) => {
    pushError('error', ev?.message || ev?.error?.message || 'Script error', ev?.filename ? `${ev.filename.split('/').pop()}:${ev.lineno || 0}` : '');
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const r = ev?.reason;
    pushError('promise', r?.message || String(r || 'Unhandled rejection'));
  });
}

export function getRecentCapturedErrors() {
  return errorBuffer.slice(0, MAX_ERROR_BUFFER);
}

export function clearCapturedErrorsForTest() {
  errorBuffer.length = 0;
}

/**
 * Sanitizes a URL string (keeps origin + pathname + safe query params; strips hashes/tokens).
 */
export function sanitizeLocationUrl(rawUrl) {
  if (!rawUrl) return '';
  try {
    const u = new URL(String(rawUrl));
    const blockedKeys = ['token', 'access_token', 'id_token', 'key', 'secret', 'github_token'];
    for (const k of blockedKeys) u.searchParams.delete(k);
    u.hash = '';
    return `${u.pathname}${u.search}` || '/';
  } catch {
    return String(rawUrl).slice(0, 200);
  }
}

/**
 * Builds a rich, reproducible structured context snapshot from Studio state.
 * Pure & deterministic — safe to run in Node tests and browser sessions alike.
 */
export function buildFeedbackContext({
  state = {},
  registry = null,
  activeLiveMap = null,
  inspectorOpen = false,
  activeModalTitle = '',
  lightboxOpen = false,
  locationHref = typeof window !== 'undefined' ? window.location.href : '',
  viewport = typeof window !== 'undefined'
    ? { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio || 1 }
    : { width: 1280, height: 800, dpr: 1 },
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  recentErrors = getRecentCapturedErrors(),
} = {}) {
  const tree = state.tree || null;
  const rootPerson = state.rootId && tree?.individuals?.get ? tree.individuals.get(state.rootId) : null;
  const selectedPerson = state.selectedId && tree?.individuals?.get ? tree.individuals.get(state.selectedId) : null;
  const activeVault = typeof registry?.getActive === 'function' ? registry.getActive() : null;
  const loadedVaults = typeof registry?.getAll === 'function' ? registry.getAll() : [];

  const viewName = state.view || 'pedigree';
  const gens = state.viewGens?.[viewName] ?? null;
  const mapSnap = typeof activeLiveMap?.getSnapshotState === 'function' ? activeLiveMap.getSnapshotState() : null;

  const rootName = rootPerson ? displayName(rootPerson, { showNicknames: true }) : '';
  const selectedName = selectedPerson ? displayName(selectedPerson, { showNicknames: true }) : '';

  const ua = String(userAgent || '');
  const browserHint = /Edg\//i.test(ua) ? 'Edge'
    : /Chrome\//i.test(ua) && !/Chromium/i.test(ua) ? 'Chrome'
    : /Safari\//i.test(ua) && !/Chrome\//i.test(ua) ? 'Safari'
    : /Firefox\//i.test(ua) ? 'Firefox'
    : 'Browser';
  const osHint = /iPhone|iPad|iPod/i.test(ua) ? 'iOS'
    : /Android/i.test(ua) ? 'Android'
    : /Mac OS X/i.test(ua) ? 'macOS'
    : /Windows/i.test(ua) ? 'Windows'
    : /Linux/i.test(ua) ? 'Linux'
    : 'Unknown OS';

  const vpW = Number(viewport?.width) || 0;
  const vpH = Number(viewport?.height) || 0;
  const isMobile = vpW > 0 && vpW <= 768;

  const viewLabels = {
    pedigree: 'Pedigree',
    fan: 'Fan Chart',
    hourglass: 'Hourglass',
    descendants: 'Descendants',
    map: 'Migration Map',
    timeline: 'Lifespan Timeline',
    bowtie: "Couple's Bowtie",
    constellation: 'Extended Family',
    photos: 'Living Photo Wall',
  };

  const parts = [`View: ${viewLabels[viewName] || viewName}`];
  if (viewName === 'map' && state.mapFilters) {
    const modeLabel = state.mapFilters.locationMode === 'current' ? 'Where Now' : 'Birthplaces';
    parts[0] += ` (${modeLabel} · ${state.mapFilters.groupBy || 'cities'})`;
  } else if (gens) {
    const genDisplay = viewName === 'hourglass'
      ? `±${gens} gen`
      : viewName === 'timeline'
        ? `${gens} deg`
        : viewName === 'bowtie'
          ? `${gens} gen`
          : (viewName === 'constellation' || viewName === 'photos')
            ? ''
            : `${gens + 1} gen`;
    if (genDisplay) parts[0] += ` (${genDisplay})`;
  }
  if (selectedName) parts.push(`Selected: ${selectedName}`);
  else if (rootName) parts.push(`Focus: ${rootName}`);
  if (activeModalTitle) parts.push(`Dialog: ${activeModalTitle}`);
  else if (inspectorOpen) parts.push('Profile Card: Open');
  if (lightboxOpen) parts.push('Photo Lightbox: Open');
  if (state.theme) parts.push(`Theme: ${state.theme}`);
  if (vpW && vpH) parts.push(`${vpW}×${vpH}${isMobile ? ' mobile' : ''}`);

  return {
    capturedAt: new Date().toISOString(),
    appVersion: FEEDBACK_APP_VERSION,
    urlPath: sanitizeLocationUrl(locationHref),
    humanSummary: parts.join(' · '),
    vault: {
      activeId: activeVault?.id || 'local',
      activeTitle: activeVault?.label || 'Local Workspace',
      isPrivate: Boolean(activeVault?.isPrivate || activeVault?.source === 'cloud-bridge'),
      loadedIds: loadedVaults.map(v => v.id).filter(Boolean).slice(0, 10),
    },
    view: {
      name: viewName,
      generations: gens,
      orientationMode: state.orientationMode || 'auto',
      colorLens: state.colorLens || 'branch',
      theme: state.theme || 'parchment',
      crestPack: state.crestPack || 'shire',
      nameLabelMode: state.nameLabelMode || 'birth',
      maskLiving: Boolean(state.maskLiving),
      showPets: state.showPets !== false,
      showNicknames: state.showNicknames !== false,
    },
    focus: {
      rootId: state.rootId || null,
      rootName,
      selectedId: state.selectedId || null,
      selectedName,
      inspectorOpen: Boolean(inspectorOpen),
      activeModalTitle: String(activeModalTitle || '').slice(0, 120),
      lightboxOpen: Boolean(lightboxOpen),
    },
    map: viewName === 'map'
      ? {
          locationMode: state.mapFilters?.locationMode || 'birth',
          scope: state.mapFilters?.scope || 'all',
          scopePersonId: state.mapFilters?.scopePersonId || null,
          groupBy: state.mapFilters?.groupBy || 'cities',
          era: state.mapFilters?.era || 'all',
          showFlows: state.mapFilters?.showFlows !== false,
          ...(mapSnap ? {
            basemap: mapSnap.basemap || 'atlas',
            useGlobe: Boolean(mapSnap.useGlobe),
            zoom: typeof mapSnap.zoom === 'number' ? Number(mapSnap.zoom.toFixed(2)) : null,
            center: Array.isArray(mapSnap.center) ? mapSnap.center.map(n => Number(Number(n).toFixed(4))) : null,
          } : {}),
        }
      : null,
    photoWall: viewName === 'photos'
      ? { filter: state.photoWallFilter || 'all', query: String(state.photoWallQuery || '').slice(0, 80) }
      : null,
    timeMachine: state.timeMachineActive ? { active: true, year: state.timeMachineYear } : { active: false },
    camera: {
      scalePct: Math.round((Number(state.scale) || 1) * 100),
      tx: Math.round(Number(state.tx) || 0),
      ty: Math.round(Number(state.ty) || 0),
    },
    device: {
      viewportWidth: vpW,
      viewportHeight: vpH,
      dpr: Number((Number(viewport?.dpr) || 1).toFixed(2)),
      isMobile,
      browser: browserHint,
      os: osHint,
    },
    recentErrors: Array.isArray(recentErrors) ? recentErrors.slice(0, MAX_ERROR_BUFFER) : [],
  };
}

/**
 * Formats a clean Markdown feedback report for clipboard sharing, GitHub Issues, or Agent triage.
 */
export function formatFeedbackMarkdown({ category = 'bug', summary = '', message = '', reporter = '', context = null, screenshotPath = '' } = {}) {
  const cat = FEEDBACK_CATEGORIES.find(c => c.id === category) || FEEDBACK_CATEGORIES[0];
  const ctx = context || {};
  const lines = [
    `## ${cat.icon} ${cat.label}${summary ? `: ${summary}` : ''}`,
    '',
    message ? String(message).trim() : '_(No additional notes)_',
    '',
    '---',
    '### Captured Page Context',
    `- **Summary:** ${ctx.humanSummary || 'Unknown view'}`,
    `- **URL Path:** \`${ctx.urlPath || '/'}\``,
    `- **Vault:** ${ctx.vault?.activeTitle || 'Local'} (\`${ctx.vault?.activeId || 'local'}\`)`,
    `- **View & Style:** \`${ctx.view?.name || 'pedigree'}\` · gen=${ctx.view?.generations ?? '—'} · lens=${ctx.view?.colorLens || 'branch'} · theme=${ctx.view?.theme || 'parchment'} · orientation=${ctx.view?.orientationMode || 'auto'} · nameLabel=${ctx.view?.nameLabelMode || 'birth'}`,
    `- **Focus / Selection:** root=\`${ctx.focus?.rootId || '—'}\` (${ctx.focus?.rootName || '—'}) · selected=\`${ctx.focus?.selectedId || '—'}\` (${ctx.focus?.selectedName || '—'}) · inspector=${ctx.focus?.inspectorOpen ? 'open' : 'closed'}${ctx.focus?.activeModalTitle ? ` · modal="${ctx.focus.activeModalTitle}"` : ''}`,
  ];
  if (ctx.map) {
    lines.push(`- **Map State:** mode=\`${ctx.map.locationMode}\` · group=\`${ctx.map.groupBy}\` · scope=\`${ctx.map.scope}\` · era=\`${ctx.map.era}\` · basemap=\`${ctx.map.basemap || 'atlas'}\`${ctx.map.zoom != null ? ` · zoom=${ctx.map.zoom}` : ''}`);
  }
  if (ctx.device) {
    lines.push(`- **Device:** ${ctx.device.viewportWidth}×${ctx.device.viewportHeight} (${ctx.device.isMobile ? 'Mobile' : 'Desktop'}, ${ctx.device.dpr}×) · ${ctx.device.browser} on ${ctx.device.os}`);
  }
  if (reporter) lines.push(`- **Reported by:** ${reporter}`);
  if (ctx.appVersion) lines.push(`- **App Version:** v${ctx.appVersion} · ${ctx.capturedAt || new Date().toISOString()}`);
  if (screenshotPath) lines.push(`- **Screenshot File:** \`${screenshotPath}\``);

  if (Array.isArray(ctx.recentErrors) && ctx.recentErrors.length > 0) {
    lines.push('', '### Recent Console / Runtime Errors');
    for (const e of ctx.recentErrors.slice(0, 5)) {
      lines.push(`- \`${(e.at || '').slice(11, 19)}\` [${e.kind || 'err'}] ${e.message}${e.source ? ` (${e.source})` : ''}`);
    }
  }
  return lines.join('\n');
}

/**
 * Compresses any HTMLCanvasElement into a bounded JPEG data URL (<= maxBytes).
 */
export function compressCanvasToJpeg(canvas, { maxWidth = 1440, quality = 0.82, maxBase64Chars = 1_100_000 } = {}) {
  if (!canvas || !canvas.width || !canvas.height) return null;
  let src = canvas;
  if (canvas.width > maxWidth) {
    const ratio = maxWidth / canvas.width;
    const resized = document.createElement('canvas');
    resized.width = Math.round(canvas.width * ratio);
    resized.height = Math.round(canvas.height * ratio);
    const rctx = resized.getContext('2d');
    if (rctx) {
      rctx.imageSmoothingEnabled = true;
      rctx.imageSmoothingQuality = 'high';
      rctx.drawImage(canvas, 0, 0, resized.width, resized.height);
      src = resized;
    }
  }
  let q = quality;
  let dataUrl = src.toDataURL('image/jpeg', q);
  while (dataUrl.length > maxBase64Chars && q > 0.42) {
    q = Number((q - 0.12).toFixed(2));
    dataUrl = src.toDataURL('image/jpeg', q);
  }
  return {
    dataUrl,
    width: src.width,
    height: src.height,
    bytesApprox: Math.round((dataUrl.length * 3) / 4),
  };
}

function loadHtml2Canvas() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return Promise.resolve(null);
  if (typeof window.html2canvas === 'function') return Promise.resolve(window.html2canvas);
  if (html2canvasPromise) return html2canvasPromise;

  html2canvasPromise = new Promise((resolve) => {
    const existing = document.querySelector('script[data-html2canvas]');
    if (existing) {
      existing.addEventListener('load', () => resolve(window.html2canvas || null), { once: true });
      existing.addEventListener('error', () => resolve(null), { once: true });
      setTimeout(() => resolve(window.html2canvas || null), 3500);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js';
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.setAttribute('data-html2canvas', '1');
    script.onload = () => resolve(window.html2canvas || null);
    script.onerror = () => resolve(null);
    document.head.appendChild(script);
    setTimeout(() => resolve(window.html2canvas || null), 4200);
  });
  return html2canvasPromise;
}

/**
 * Zero-dependency offline fallback compositor: renders the visible SVG tree chart OR
 * live MapLibre WebGL canvas directly onto an HTML5 canvas with theme backdrop & context stamp.
 */
async function captureNativeFallback({ activeLiveMap = null, contextSummary = '' } = {}) {
  const w = Math.max(320, Math.min(window.innerWidth || 1280, 1440));
  const h = Math.max(240, Math.min(window.innerHeight || 800, 960));
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (!ctx) return null;

  const bodyBg = getComputedStyle(document.body).backgroundColor || '#FAF6EE';
  ctx.fillStyle = bodyBg;
  ctx.fillRect(0, 0, w, h);

  let drewContent = false;

  // 1. Live MapLibre GL WebGL canvas (when Map view is active)
  const liveMapLayer = document.getElementById('live-map-layer');
  if (liveMapLayer && !liveMapLayer.classList.contains('hidden')) {
    const mapDataUrl = typeof activeLiveMap?.captureCanvasDataUrl === 'function'
      ? activeLiveMap.captureCanvasDataUrl()
      : (() => {
          const glCanvas = liveMapLayer.querySelector('canvas');
          try { return glCanvas ? glCanvas.toDataURL('image/png') : null; } catch { return null; }
        })();
    if (mapDataUrl) {
      await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          ctx.drawImage(img, 0, 0, w, h);
          drewContent = true;
          resolve();
        };
        img.onerror = () => resolve();
        img.src = mapDataUrl;
      });
    }
  }

  // 2. Active SVG Chart (Pedigree, Fan, Hourglass, Descendants, Timeline, Bowtie, Extended Family)
  if (!drewContent) {
    const svgEl = document.querySelector('#svg-transform-layer svg');
    if (svgEl) {
      try {
        const rect = svgEl.getBoundingClientRect();
        const clone = svgEl.cloneNode(true);
        clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        const serialized = new XMLSerializer().serializeToString(clone);
        const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        await new Promise((resolve) => {
          const img = new Image();
          img.onload = () => {
            const drawX = rect.left;
            const drawY = rect.top;
            const drawW = rect.width || w;
            const drawH = rect.height || h;
            ctx.drawImage(img, drawX, drawY, drawW, drawH);
            drewContent = true;
            URL.revokeObjectURL(url);
            resolve();
          };
          img.onerror = () => {
            URL.revokeObjectURL(url);
            resolve();
          };
          img.src = url;
        });
      } catch {}
    }
  }

  // 3. Stamp subtle footer caption so fallback capture always identifies screen state
  if (contextSummary) {
    ctx.fillStyle = 'rgba(20, 32, 27, 0.78)';
    ctx.fillRect(0, h - 30, w, 30);
    ctx.fillStyle = '#F9F6EE';
    ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(contextSummary.slice(0, 140), 12, h - 11);
  }

  const compressed = compressCanvasToJpeg(out);
  return compressed ? { ...compressed, method: drewContent ? 'native-canvas' : 'context-card' } : null;
}

/**
 * Primary automatic zero-popup screenshot capture for the current Studio screen.
 * Captures HUD, open Inspector, open Modals, SVG tree charts, Photo Wall, and MapLibre WebGL maps.
 */
export async function captureStudioScreenshot({ activeLiveMap = null, contextSummary = '' } = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;

  // Snapshot live WebGL canvas BEFORE html2canvas clones the DOM (WebGL buffers don't clone into new canvases)
  const webglSnapshots = new Map();
  const liveCanvases = Array.from(document.querySelectorAll('canvas'));
  for (let i = 0; i < liveCanvases.length; i++) {
    const c = liveCanvases[i];
    if (!c.width || !c.height) continue;
    try {
      const snap = c.toDataURL('image/png');
      if (snap && snap.length > 100) {
        c.dataset.ftsSnapIdx = String(i);
        webglSnapshots.set(String(i), snap);
      }
    } catch {}
  }

  try {
    const h2c = await loadHtml2Canvas();
    if (typeof h2c === 'function') {
      const canvas = await h2c(document.body, {
        width: window.innerWidth,
        height: window.innerHeight,
        windowWidth: window.innerWidth,
        windowHeight: window.innerHeight,
        x: window.scrollX || 0,
        y: window.scrollY || 0,
        scale: Math.min(window.devicePixelRatio || 1, 1.35),
        useCORS: true,
        allowTaint: false,
        logging: false,
        backgroundColor: getComputedStyle(document.body).backgroundColor || '#FAF6EE',
        ignoreElements: (el) => {
          if (!el || !el.id) return false;
          return el.id === 'feedback-modal-overlay' || el.id === 'toast';
        },
        onclone: (clonedDoc) => {
          // Swap live WebGL/2D canvases with crisp <img> snapshots so 3D maps appear accurately
          for (const [idx, dataUrl] of webglSnapshots.entries()) {
            const clonedCanvas = clonedDoc.querySelector(`canvas[data-fts-snap-idx="${idx}"]`);
            if (clonedCanvas && clonedCanvas.parentNode) {
              const img = clonedDoc.createElement('img');
              img.src = dataUrl;
              img.style.cssText = clonedCanvas.style.cssText || '';
              img.style.width = `${clonedCanvas.offsetWidth || clonedCanvas.width}px`;
              img.style.height = `${clonedCanvas.offsetHeight || clonedCanvas.height}px`;
              img.style.display = 'block';
              clonedCanvas.parentNode.replaceChild(img, clonedCanvas);
            }
          }
          // Fix html2canvas bugs with native <select> clipping and variable optical-size font kerning
          const origSelects = Array.from(document.querySelectorAll('select'));
          const clonedSelects = Array.from(clonedDoc.querySelectorAll('select'));
          clonedSelects.forEach((cs, i) => {
            const orig = origSelects[i];
            const label = orig?.options?.[orig.selectedIndex]?.text || cs.options?.[cs.selectedIndex]?.text || '';
            const fake = clonedDoc.createElement('div');
            fake.className = cs.className;
            fake.style.cssText = cs.style.cssText || '';
            fake.style.display = 'flex';
            fake.style.alignItems = 'center';
            fake.style.justifyContent = 'space-between';
            fake.style.minHeight = '34px';
            fake.style.padding = '6px 10px';
            fake.textContent = label ? `${label} ▾` : '▾';
            cs.parentNode?.replaceChild(fake, cs);
          });
          clonedDoc.querySelectorAll('.modal-title, h1, h2, h3').forEach((h) => {
            h.style.fontFamily = 'Georgia, serif';
            h.style.letterSpacing = 'normal';
          });
        },
      });
      const compressed = compressCanvasToJpeg(canvas);
      if (compressed && compressed.bytesApprox > 2000) {
        return { ...compressed, method: 'auto-dom' };
      }
    }
  } catch {
    // Gracefully fall back to native viewport compositor
  } finally {
    for (const c of liveCanvases) {
      delete c.dataset.ftsSnapIdx;
    }
  }

  return captureNativeFallback({ activeLiveMap, contextSummary });
}

/**
 * Optional 1-click full-screen/tab capture via native browser DisplayMedia API (desktop browsers).
 * Gives users pixel-exact capture of cross-origin map tiles or browser chrome on demand.
 */
export async function captureDisplayMediaScreenshot() {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
    throw new Error('Screen capture is not supported in this browser. Use Auto-Capture or Attach Image instead.');
  }
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { preferCurrentTab: true },
    audio: false,
  });
  try {
    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const compressed = compressCanvasToJpeg(canvas);
    return compressed ? { ...compressed, method: 'screen-capture' } : null;
  } finally {
    for (const track of stream.getTracks()) track.stop();
  }
}

/**
 * Compresses a user-selected or pasted image File/Blob into a bounded JPEG data URL.
 */
export async function readImageFileAsScreenshot(file) {
  if (!file || !String(file.type || '').startsWith('image/')) {
    throw new Error('Please choose or paste an image file (PNG, JPG, or WebP).');
  }
  const rawUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Unable to read image file'));
    reader.readAsDataURL(file);
  });
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width || 800;
      canvas.height = img.naturalHeight || img.height || 600;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
      const compressed = compressCanvasToJpeg(canvas);
      resolve(compressed ? { ...compressed, method: 'attached-image' } : null);
    };
    img.onerror = () => reject(new Error('Could not decode attached image'));
    img.src = rawUrl;
  });
}

/**
 * Local-first fallback log so offline/demo feedback is never lost.
 */
export function loadLocalFeedbackLog() {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(LOCAL_FEEDBACK_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function saveLocalFeedbackEntry(entry) {
  try {
    if (typeof localStorage === 'undefined') return;
    const list = loadLocalFeedbackLog();
    // Avoid blowing localStorage quota by omitting large screenshots from local history
    const { screenshotDataUrl, ...lite } = entry || {};
    list.unshift({ ...lite, hasScreenshot: Boolean(screenshotDataUrl), savedAt: new Date().toISOString() });
    if (list.length > 25) list.length = 25;
    localStorage.setItem(LOCAL_FEEDBACK_KEY, JSON.stringify(list));
  } catch {}
}
