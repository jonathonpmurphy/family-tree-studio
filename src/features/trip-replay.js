/**
 * trip-replay.js — Interactive Animated Trip & Travel Replay Studio + Automated Trip Generators.
 * Supports:
 * - Smooth Moving Vehicle tracking along geodesic routes (zero zoom-out/zoom-in bounce!)
 * - Multi-Household Home-to-Destination Convergence Flight/Drive Animation into Stop 1
 * - Stop Photo Pins + En-Route ("Along the Way") Photo Postcards with Photo Density & Camera Controls
 * - Full-size Trip Photo Lightbox + 1-click "+ Add Photos" per stop (auto-resized for Vault Draft Basket)
 * - Middle-earth parchment map for Shire Demo trips (Bilbo's canonical Hobbit quest) + SVG fallback
 * - 6 Zero-JSON Automated Generators (Itinerary, Travel Emails, Google Maps, EXIF GPS Photos, Calendar, Events)
 */

import { displayName } from '../core/gedcom-parser.js';
import { buildTripFromPerson } from '../core/analytics.js';
import {
  geocodePlace,
  haversineMiles,
  computeGeoBounds,
  projectLatLng,
  renderWorldAtlasSvgLayer,
  buildTripFromExifPhotos,
  buildTripFromIcsCalendar,
  buildTripFromItineraryText,
  buildTripFromEmailText,
  buildTripFromGoogleMapsInput,
  buildConvergenceHomesFromEvent,
  syncTripConvergenceFromParticipants,
} from '../core/geo-atlas.js';
import { renderMiddleEarthAtlasSvg } from '../renderers/middle-earth-atlas.js';
import {
  ensureMapLibreLoaded,
  mountTripFlyoverMapLibre,
  planTripMapPhotos,
  normalizePhotosPerStop,
  normalizePhotoPauseMs,
} from '../renderers/live-map-engine.js';
import { parseExifFromJpegBuffer } from '../integrations/family-utilities.js';
import { enhancePersonSelect } from './person-picker.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const TRANSPARENT_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function safeImg(url) {
  const s = typeof url === 'string' ? url.trim() : '';
  return /^(?:data:image\/|blob:|https?:\/\/|\.?\/|media\/)/i.test(s) ? s : '';
}

export function isPrivateVaultFileUrl(url) {
  return typeof url === 'string' && /\/api\/vaults\/[^/]+\/file\//.test(url);
}

function imgSrcAttrs(src) {
  return isPrivateVaultFileUrl(src)
    ? `src="${TRANSPARENT_PIXEL}" data-auth-src="${esc(src)}"`
    : `src="${esc(src)}"`;
}

function svgImageHrefAttrs(src) {
  return isPrivateVaultFileUrl(src)
    ? `href="${TRANSPARENT_PIXEL}" data-auth-href="${esc(src)}"`
    : `href="${esc(src)}"`;
}

/**
 * Resolves authenticated private vault image URLs (`/api/vaults/.../file/...`) on a trip's
 * keystone and stop photos into cached `blob:` URLs while preserving `_rawVaultUrl` for saves.
 */
export async function hydrateTripPrivatePhotos(trip, resolveMediaUrl) {
  if (!trip || typeof resolveMediaUrl !== 'function') return 0;
  const targets = [];
  const collect = (ph) => {
    if (!ph || typeof ph !== 'object') return;
    const raw = ph._rawVaultUrl || ph.previewUrl || ph.photoUrl || ph.path || '';
    if (isPrivateVaultFileUrl(raw) && !/^blob:|^data:image\//i.test(ph.previewUrl || '')) {
      targets.push({ ph, raw });
    }
  };
  collect(trip.keystonePhoto);
  for (const st of trip.stops || []) {
    for (const ph of st?.photos || []) collect(ph);
  }
  if (!targets.length) return 0;

  let updated = 0;
  let cursor = 0;
  const CONCURRENCY = 6;
  const worker = async () => {
    while (cursor < targets.length) {
      const { ph, raw } = targets[cursor++];
      try {
        const resolved = await resolveMediaUrl(raw);
        if (resolved) {
          if (!ph._rawVaultUrl) ph._rawVaultUrl = raw;
          ph.previewUrl = resolved;
          if (ph.photoUrl && isPrivateVaultFileUrl(ph.photoUrl)) ph.photoUrl = resolved;
          updated++;
        }
      } catch {
        // Non-fatal: keep data-auth-src fallback
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, () => worker()));
  return updated;
}

/**
 * Strips transient runtime fields and ephemeral `blob:` URLs before saving a trip to the Vault Draft Basket.
 */
export function sanitizeTripForDraftSave(trip) {
  if (!trip || typeof trip !== 'object') return trip;
  const cleanPhoto = (ph) => {
    if (!ph || typeof ph !== 'object') return ph;
    const { _rawVaultUrl, ...rest } = ph;
    if (typeof rest.previewUrl === 'string' && rest.previewUrl.startsWith('blob:')) {
      if (_rawVaultUrl) rest.previewUrl = _rawVaultUrl;
      else delete rest.previewUrl;
    }
    if (typeof rest.photoUrl === 'string' && rest.photoUrl.startsWith('blob:')) {
      if (_rawVaultUrl) rest.photoUrl = _rawVaultUrl;
      else delete rest.photoUrl;
    }
    return rest;
  };
  const cleanTrip = { ...trip };
  delete cleanTrip._autoConvergence;
  delete cleanTrip._optOutAutoConv;
  if (cleanTrip.keystonePhoto) cleanTrip.keystonePhoto = cleanPhoto(cleanTrip.keystonePhoto);
  if (Array.isArray(cleanTrip.stops)) {
    cleanTrip.stops = cleanTrip.stops.map(st => ({
      ...st,
      ...(Array.isArray(st?.photos) ? { photos: st.photos.map(cleanPhoto) } : {}),
    }));
  }
  return cleanTrip;
}

function quadBezierPoint(ax, ay, mx, my, bx, by, t) {
  const u = 1 - t;
  return {
    x: u * u * ax + 2 * u * t * mx + t * t * bx,
    y: u * u * ay + 2 * u * t * my + t * t * by,
  };
}

function easeInOut(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Scrolls a horizontal strip (scrubber or photo strip) to center `childEl`
 * without ever scrolling vertical ancestor containers like `.modal-body`.
 */
export function scrollChildHorizontally(stripEl, childEl, behavior = 'smooth') {
  if (!stripEl || !childEl) return;
  try {
    const stripRect = stripEl.getBoundingClientRect();
    const childRect = childEl.getBoundingClientRect();
    const targetLeft = (stripEl.scrollLeft || 0)
      + (childRect.left - stripRect.left)
      - (stripRect.width / 2)
      + (childRect.width / 2);
    const maxLeft = Math.max(0, (stripEl.scrollWidth || 0) - (stripEl.clientWidth || 0));
    const clamped = Math.max(0, Math.min(maxLeft, targetLeft));
    if (typeof stripEl.scrollTo === 'function') {
      stripEl.scrollTo({ left: clamped, behavior });
    } else {
      stripEl.scrollLeft = clamped;
    }
  } catch {}
}

async function resizeImageFileToDataUrl(file, maxEdge = 720, quality = 0.84) {
  const rawUrl = await new Promise(res => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result || ''));
    fr.onerror = () => res('');
    fr.readAsDataURL(file);
  });
  if (!rawUrl || typeof document === 'undefined' || typeof Image === 'undefined') return rawUrl;
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width || maxEdge;
        const h = img.naturalHeight || img.height || maxEdge;
        const scale = Math.min(1, maxEdge / Math.max(w, h));
        const tw = Math.max(1, Math.round(w * scale));
        const th = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = tw;
        canvas.height = th;
        const ctx = canvas.getContext('2d');
        if (!ctx) { resolve(rawUrl); return; }
        ctx.drawImage(img, 0, 0, tw, th);
        resolve(canvas.toDataURL('image/jpeg', quality));
      } catch {
        resolve(rawUrl);
      }
    };
    img.onerror = () => resolve(rawUrl);
    img.src = rawUrl;
  });
}

export function buildKeystoneCardHtml(trip, { isDemo = false, isSpotlight = false } = {}) {
  const kp = trip?.keystonePhoto;
  if (!kp || typeof kp !== 'object') return '';
  const src = safeImg(kp.previewUrl || kp.photoUrl || kp.path || '');
  if (!src) return '';
  const cap = kp.caption || kp.title || kp.fileName || trip?.title || 'Journey Keystone';
  const eyebrowParts = [
    `🌟 ${kp.badge || 'Journey Keystone'}`,
    kp.dateTaken || '',
    kp.location || '',
  ].filter(Boolean);

  return `<div class="trip-keystone-card ${isSpotlight ? 'is-spotlight' : ''}" id="trip-keystone-card" role="region" aria-label="Journey keystone photo">
    <button type="button" class="trip-keystone-thumb" data-open-keystone-photo="1" title="View full-size keystone photo">
      <img ${imgSrcAttrs(src)} alt="${esc(cap)}" loading="lazy" />
      <span class="trip-keystone-star" aria-hidden="true">🌟</span>
    </button>
    <div class="trip-keystone-meta">
      <div class="trip-eyebrow">${esc(eyebrowParts.join(' · '))}</div>
      <strong class="trip-keystone-title">${esc(cap)}</strong>
    </div>
    <div class="trip-keystone-actions">
      <button type="button" class="btn-pill btn-pill-secondary trip-keystone-btn" data-open-keystone-photo="1">🔍 View</button>
      ${!isDemo ? `
        <button type="button" class="btn-pill btn-pill-secondary trip-keystone-btn" data-edit-keystone-caption="1" title="Edit keystone photo caption">✏️ Caption</button>
        <label class="btn-pill btn-pill-secondary trip-keystone-btn" title="Upload a replacement keystone photo">
          📷 Change
          <input type="file" accept="image/*" class="sr-only" data-upload-keystone-photo="1" />
        </label>
        <button type="button" class="aka-edit-link" data-clear-keystone-photo="1" title="Clear keystone photo">✕</button>
      ` : ''}
    </div>
  </div>`;
}

export function buildMapSvg(trip, activeIdx, showConvergence, opts = {}) {
  const stops = trip.stops || [];
  const isME = trip.mapTheme === 'middle-earth';
  const isMobile = Boolean(
    opts.isMobile ?? (typeof window !== 'undefined' && window.innerWidth <= 768)
  );
  const isDark = Boolean(
    opts.isDark ?? (typeof document !== 'undefined' && ['emerald', 'midnight'].includes(document.documentElement?.dataset?.theme))
  );
  const showTransport = trip.showTransport !== false && trip.kind !== 'life_journey';
  const photoDensity = opts.photoDensity || 'all';
  const photosPerStop = opts.photosPerStop;
  const photoSpotlight = Boolean(opts.photoSpotlight);
  const spotlightPhoto = opts.spotlightPhoto || null;
  const animState = opts.animState || null; // { kind: 'leg', fromIdx, toIdx, progress, pausedAtPhoto? } | { kind: 'conv', progress }
  const pausedWayPhoto = Boolean(animState?.pausedAtPhoto);
  const W = 720, H = 380;

  const activeConvGeoPts = (showConvergence && trip.convergenceHomes)
    ? trip.convergenceHomes.filter(h => typeof h.lat === 'number' && typeof h.lng === 'number')
    : [];
  const geoPts = [
    ...stops.filter(s => typeof s.lat === 'number' && typeof s.lng === 'number'),
    ...activeConvGeoPts,
  ];
  const useRealAtlas = !isME && geoPts.length > 0;
  const bounds = useRealAtlas
    ? (activeConvGeoPts.length > 0 ? computeGeoBounds(geoPts) : (trip.geoBounds || computeGeoBounds(geoPts)))
    : null;

  const coordOf = (pt) => {
    if (useRealAtlas && typeof pt.lat === 'number' && typeof pt.lng === 'number') {
      return projectLatLng(pt.lat, pt.lng, W, H, bounds, 30);
    }
    return { x: ((pt.x ?? 50) / 100) * W, y: ((pt.y ?? 50) / 100) * H };
  };

  const terrain = isME
    ? renderMiddleEarthAtlasSvg(W, H, { isDark, rx: 13 })
    : useRealAtlas
      ? renderWorldAtlasSvgLayer(W, H, bounds, {
          isDark,
          landFill: isDark ? '#1E312B' : '#E9E2CE',
          landStroke: isDark ? '#4B6B5F' : '#A7997D',
          gridColor: isDark ? 'rgba(226,232,240,0.10)' : 'rgba(71,85,105,0.12)',
          pad: 30,
          rx: 13,
        })
      : `<g opacity="0.2" fill="none" stroke="${isDark ? '#94A3B8' : '#64748B'}" stroke-width="1">
          <ellipse cx="360" cy="190" rx="310" ry="145" stroke-dasharray="4 4"/>
          <line x1="40" y1="190" x2="680" y2="190" stroke-dasharray="3 5"/>
          <line x1="360" y1="24" x2="360" y2="356" stroke-dasharray="3 5"/>
        </g>`;

  // Optional Home-to-Event Convergence arcs + animated converging vehicles
  let convSvg = '';
  let convVehiclesSvg = '';
  if (showConvergence && trip.convergenceHomes?.length && stops[0]) {
    const dest = coordOf(stops[0]);
    const convTextFill = isDark ? '#F3E7C9' : '#5A4216';
    const convTextHalo = isDark ? 'rgba(13,25,21,0.88)' : 'rgba(247,240,223,0.88)';
    const convFontSize = isMobile ? '12' : '9.5';
    trip.convergenceHomes.forEach((h, idx) => {
      const s = coordOf(h);
      const mx = (s.x + dest.x) / 2, my = Math.min(s.y, dest.y) - 28;
      const labelDy = idx % 2 === 0 ? (isMobile ? 20 : 16) : (isMobile ? -12 : -10);
      const anchor = s.x < 120 ? 'start' : s.x > W - 120 ? 'end' : 'middle';
      const labelX = Math.max(12, Math.min(W - 12, s.x));
      const labelY = Math.max(16, Math.min(H - 10, s.y + labelDy));
      const activeConv = animState?.kind === 'conv';
      convSvg += `<path d="M ${s.x.toFixed(1)} ${s.y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${dest.x.toFixed(1)} ${dest.y.toFixed(1)}" fill="none" stroke="${activeConv ? '#F4CA64' : (isDark ? '#D4A847' : '#9B7A38')}" stroke-width="${activeConv ? '2.6' : '1.8'}" stroke-dasharray="${activeConv ? 'none' : '4 3'}" opacity="0.9"/>
      <circle cx="${s.x.toFixed(1)}" cy="${s.y.toFixed(1)}" r="${isMobile ? '5.4' : '4.2'}" fill="${isDark ? '#F4CA64' : '#9B7A38'}"/>
      <text x="${labelX.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="${anchor}" font-size="${convFontSize}" font-weight="600" fill="${convTextFill}" stroke="${convTextHalo}" stroke-width="${isMobile ? '3' : '2.4'}" paint-order="stroke" font-family="Plus Jakarta Sans, sans-serif">${esc(h.name)}</text>`;

      if (activeConv) {
        const stagger = trip.convergenceHomes.length > 1 ? (idx / (trip.convergenceHomes.length - 1)) * 0.12 : 0;
        const localT = easeInOut(Math.max(0, Math.min(1, ((animState.progress ?? 0) - stagger) / (1 - stagger))));
        const vPt = quadBezierPoint(s.x, s.y, mx, my, dest.x, dest.y, localT);
        const vEmoji = h.emoji || (isME ? '🐴' : '✈️');
        const vr = isMobile ? 14 : 11;
        convVehiclesSvg += `<g transform="translate(${vPt.x.toFixed(1)}, ${vPt.y.toFixed(1)})">
          <circle r="${vr}" fill="#1E4237" stroke="#F4CA64" stroke-width="2.2"/>
          <text y="${isMobile ? '5' : '3.8'}" text-anchor="middle" font-size="${isMobile ? '14' : '11'}">${vEmoji}</text>
        </g>`;
      }
    });
  }

  // Full route faint track + completed route solid emerald/gold track + moving vehicle
  let fullPath = '';
  let activePath = '';
  let movingVehicleSvg = '';
  const legCurves = [];
  const doneUpTo = animState?.kind === 'leg' ? animState.fromIdx : activeIdx;

  for (let i = 0; i < stops.length - 1; i++) {
    const a = coordOf(stops[i]), b = coordOf(stops[i + 1]);
    const isReturn = i === stops.length - 2 && Math.abs(b.x - coordOf(stops[0]).x) < 14 && a.x > b.x + 110;
    const mx = (a.x + b.x) / 2;
    const my = isReturn ? Math.max(a.y, b.y) + 68 : Math.min(a.y, b.y) - 24;
    legCurves.push({ a, b, mx, my });
    const seg = `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)} `;
    fullPath += seg;
    if (i < doneUpTo) {
      activePath += seg;
    } else if (animState?.kind === 'leg' && i === animState.fromIdx) {
      const p = Math.max(0, Math.min(1, animState.progress ?? 0));
      // Subdivide quadratic Bezier up to p using De Casteljau control point
      const q1x = a.x + (mx - a.x) * p;
      const q1y = a.y + (my - a.y) * p;
      const vPt = quadBezierPoint(a.x, a.y, mx, my, b.x, b.y, p);
      activePath += `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${q1x.toFixed(1)} ${q1y.toFixed(1)} ${vPt.x.toFixed(1)} ${vPt.y.toFixed(1)} `;
      const vEmoji = showTransport ? (stops[i + 1]?.mode?.emoji || '🚗') : '📍';
      movingVehicleSvg = `<g class="trip-svg-vehicle" transform="translate(${vPt.x.toFixed(1)}, ${vPt.y.toFixed(1)})">
        <circle r="${isMobile ? '19' : '15'}" fill="rgba(244,202,100,0.28)"/>
        <circle r="${isMobile ? '14.5' : '11.5'}" fill="#1E4237" stroke="#F4CA64" stroke-width="2.6"/>
        <text y="${isMobile ? '5.2' : '4'}" text-anchor="middle" font-size="${isMobile ? '14.5' : '11.5'}">${vEmoji}</text>
      </g>`;
    }
  }

  const photoPlan = planTripMapPhotos(trip, {
    photoDensity,
    photosPerStop,
    activeIdx,
    passingLegToIdx: animState?.kind === 'leg' ? animState.toIdx : -1,
    passingProgress: animState?.kind === 'leg' ? animState.progress : -1,
    tree: opts.tree || null,
    currentUserPersonId: opts.currentUserPersonId || null,
    rootId: opts.rootId || null,
    mixSeed: opts.mixSeed || 0,
  });

  // Along-the-way route photo postcards + clip defs
  let clipDefs = '';
  let wayPhotosSvg = '';
  let wayPhotosSpotlightSvg = '';
  photoPlan.wayPhotos.forEach((wp, wIdx) => {
    if (!wp.visibleOnMap) return;
    const imgHref = safeImg(wp.photo?.previewUrl || wp.photo?.photoUrl || wp.photo?.path || '');
    if (!imgHref) return;
    const curve = legCurves[wp.stopIdx - 1];
    const pt = curve
      ? quadBezierPoint(curve.a.x, curve.a.y, curve.mx, curve.my, curve.b.x, curve.b.y, wp.routeProgress)
      : coordOf(wp);
    const isWayPause = Boolean(wp.isPassing && pausedWayPhoto);
    const pw = isWayPause
      ? (isMobile ? 204 : 156)
      : (wp.isPassing ? (isMobile ? 112 : 84) : (isMobile ? 70 : 52));
    const ph = isWayPause
      ? (isMobile ? 136 : 104)
      : (wp.isPassing ? (isMobile ? 74 : 56) : (isMobile ? 46 : 36));
    const hw = pw / 2, hh = ph / 2;
    const wx = Math.max(hw + 10, Math.min(W - hw - 10, pt.x));
    const wy = Math.max(hh + 10, Math.min(H - hh - (isMobile ? 34 : 26), pt.y - (isWayPause ? 26 : 16)));
    const cid = `tripWayClip_${wIdx}`;
    clipDefs += `<clipPath id="${cid}"><rect x="${(-hw).toFixed(1)}" y="${(-hh).toFixed(1)}" width="${pw}" height="${ph}" rx="${isWayPause ? 11 : 7}"/></clipPath>`;
    const wayCapRaw = isWayPause ? (wp.photo?.caption || wp.photo?.title || 'Along the route') : '';
    const wayCap = wayCapRaw.length > 34 ? `${wayCapRaw.slice(0, 33)}…` : wayCapRaw;
    const wayCapFont = isMobile ? 12.2 : 9.8;
    const wayCapH = isMobile ? 24 : 19;
    const wayCapW = wayCap ? Math.max(isMobile ? 136 : 108, Math.min(310, wayCap.length * (isMobile ? 7.6 : 6.2) + 26)) : 0;
    const cardSvg = `<g class="trip-svg-photo ${isWayPause ? 'is-photo-spotlight' : ''}" data-photo-stop="${wp.stopIdx}" style="cursor:pointer" transform="translate(${wx.toFixed(1)}, ${wy.toFixed(1)})">
      ${isWayPause ? `<rect x="${(-hw - 7).toFixed(1)}" y="${(-hh - 7).toFixed(1)}" width="${pw + 14}" height="${ph + 14}" rx="15" fill="rgba(244,202,100,0.36)"/>` : ''}
      <rect x="${(-hw - 2.6).toFixed(1)}" y="${(-hh - 2.6).toFixed(1)}" width="${pw + 5.2}" height="${ph + 5.2}" rx="${isWayPause ? 12.5 : 8.5}" fill="#FFFDF8" stroke="${wp.isPassing ? '#F4CA64' : '#1E4237'}" stroke-width="${isWayPause ? '3.4' : (wp.isPassing ? '2.8' : '1.8')}"/>
      <image ${svgImageHrefAttrs(imgHref)} x="${(-hw).toFixed(1)}" y="${(-hh).toFixed(1)}" width="${pw}" height="${ph}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${cid})"/>
      ${wayCap ? `<g transform="translate(0, ${(hh + (isMobile ? 18 : 14)).toFixed(1)})">
        <rect x="${(-wayCapW / 2).toFixed(1)}" y="${(-wayCapH / 2).toFixed(1)}" width="${wayCapW.toFixed(1)}" height="${wayCapH}" rx="${(wayCapH / 2).toFixed(1)}" fill="#1E4237" stroke="#F4CA64" stroke-width="1.2"/>
        <text x="0" y="${isMobile ? '4.2' : '3.2'}" text-anchor="middle" font-size="${wayCapFont}" font-weight="600" fill="#FAF6EE" font-family="Plus Jakarta Sans, sans-serif">📷 ${esc(wayCap)}</text>
      </g>` : ''}
    </g>`;
    if (isWayPause) wayPhotosSpotlightSvg += cardSvg;
    else wayPhotosSvg += cardSvg;
  });

  // Stop markers (large framed landscape photo postcards when visibleOnMap, with active stop rendered on top!)
  let inactiveDots = '';
  let activeDotSvg = '';
  let activeStopHasPhoto = false;
  let activeStopCardPos = null;
  stops.forEach((st, idx) => {
    const pt = coordOf(st);
    const isCur = !animState && idx === activeIdx;
    const isDone = animState?.kind === 'leg' ? idx <= animState.fromIdx : idx < activeIdx;
    const dy = (idx === stops.length - 1 && stops.length > 2 && Math.abs(pt.y - coordOf(stops[0]).y) < 3 && Math.abs(pt.x - coordOf(stops[0]).x) < 3) ? 18 : 0;
    const cx = pt.x, cy = pt.y + dy;

    const sp = photoPlan.stopPhotos[idx];
    const isSpot = isCur && photoSpotlight;
    const chosenPh = (isSpot && spotlightPhoto) ? spotlightPhoto : sp?.primary;
    const imgHref = sp?.visibleOnMap ? safeImg(chosenPh?.previewUrl || chosenPh?.photoUrl || chosenPh?.path || '') : '';

    let nodeSvg = '';
    if (imgHref) {
      const pw = isSpot
        ? (isMobile ? 224 : 172)
        : (isCur ? (isMobile ? 136 : 104) : (isMobile ? 84 : 62));
      const ph = isSpot
        ? (isMobile ? 148 : 114)
        : (isCur ? (isMobile ? 90 : 68) : (isMobile ? 56 : 42));
      const hw = pw / 2, hh = ph / 2;
      const px = Math.max(hw + 10, Math.min(W - hw - 10, cx));
      const py = Math.max(hh + 10, Math.min(H - hh - 10, cy));
      if (isCur) {
        activeStopHasPhoto = true;
        activeStopCardPos = { x: px, y: py, hh };
      }
      const badgeR = isSpot ? (isMobile ? 12 : 9.5) : (isCur ? (isMobile ? 11 : 8.5) : (isMobile ? 9.5 : 7));
      const badgeOffset = isMobile ? 13 : 10;
      const badgeFont = isSpot ? (isMobile ? '12.5' : '9.8') : (isCur ? (isMobile ? '11.5' : '9') : (isMobile ? '10' : '7.8'));
      const cid = `tripStopClip_${idx}`;
      clipDefs += `<clipPath id="${cid}"><rect x="${(-hw).toFixed(1)}" y="${(-hh).toFixed(1)}" width="${pw}" height="${ph}" rx="${isSpot ? 12 : (isCur ? 10 : 7.5)}"/></clipPath>`;
      nodeSvg = `<g class="trip-stop-dot trip-stop-photo-dot ${isSpot ? 'is-photo-spotlight' : ''}" data-stop-idx="${idx}" style="cursor:pointer" transform="translate(${px.toFixed(1)}, ${py.toFixed(1)})">
        ${isCur ? `<rect x="${(-hw - (isSpot ? 8 : 6)).toFixed(1)}" y="${(-hh - (isSpot ? 8 : 6)).toFixed(1)}" width="${pw + (isSpot ? 16 : 12)}" height="${ph + (isSpot ? 16 : 12)}" rx="${isSpot ? 16 : 13}" fill="rgba(244,202,100,${isSpot ? '0.42' : '0.34'})"/>` : ''}
        <rect x="${(-hw - 2.6).toFixed(1)}" y="${(-hh - 2.6).toFixed(1)}" width="${pw + 5.2}" height="${ph + 5.2}" rx="${isSpot ? 13.5 : (isCur ? 11.5 : 9)}" fill="#1E4237" stroke="${isCur ? '#F4CA64' : '#FFFDF8'}" stroke-width="${isSpot ? '3.6' : (isCur ? '3' : '2')}"/>
        <image ${svgImageHrefAttrs(imgHref)} x="${(-hw).toFixed(1)}" y="${(-hh).toFixed(1)}" width="${pw}" height="${ph}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${cid})"/>
        <circle cx="${(-hw + badgeOffset).toFixed(1)}" cy="${(-hh + badgeOffset).toFixed(1)}" r="${badgeR}" fill="#1E4237" stroke="${isCur ? '#F4CA64' : '#FFFDF8'}" stroke-width="1.6"/>
        <text x="${(-hw + badgeOffset).toFixed(1)}" y="${(-hh + badgeOffset + (isMobile ? 4.4 : 3.4)).toFixed(1)}" text-anchor="middle" font-size="${badgeFont}" font-weight="700" fill="#F8F4EA" font-family="Plus Jakarta Sans, sans-serif">${idx + 1}</text>
      </g>`;
    } else if (isCur) {
      nodeSvg = `<g class="trip-stop-dot" data-stop-idx="${idx}" style="cursor:pointer">
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${isMobile ? '19' : '15'}" fill="rgba(30,66,55,0.18)"/>
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${isMobile ? '13.5' : '10.5'}" fill="#1E4237" stroke="#F9F6EE" stroke-width="2.4"/>
        <text x="${cx.toFixed(1)}" y="${(cy + (isMobile ? 5 : 4)).toFixed(1)}" text-anchor="middle" font-size="${isMobile ? '14' : '11'}">${showTransport ? (st.mode?.emoji || '📍') : (st.mode?.emoji || '🏠')}</text>
      </g>`;
    } else {
      nodeSvg = `<g class="trip-stop-dot" data-stop-idx="${idx}" style="cursor:pointer">
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${isDone ? (isMobile ? 7.2 : 5.5) : (isMobile ? 6 : 4.5)}" fill="${isDone ? (isDark ? '#D4A847' : '#1E4237') : '#C9BC9E'}" stroke="#FFFDF8" stroke-width="1.8"/>
      </g>`;
    }

    if (isCur) activeDotSvg += nodeSvg;
    else inactiveDots += nodeSvg;
  });
  const dots = inactiveDots + activeDotSvg;

  const cur = stops[activeIdx] || stops[0];
  const rawCurPt = cur ? coordOf(cur) : { x: W / 2, y: H / 2 };
  const curPt = activeStopCardPos || rawCurPt;
  const labelRaw = animState?.kind === 'conv'
    ? `Converging → ${(stops[0]?.title || '').replace(/\s*\([^)]*\)\s*/g, '').trim()}`
    : animState?.kind === 'leg'
      ? `${stops[animState.toIdx]?.mode?.emoji || '🚗'} → ${(stops[animState.toIdx]?.title || '').replace(/\s*\([^)]*\)\s*/g, '').trim()}`
      : (cur ? (cur.title || '').replace(/\s*\([^)]*\)\s*/g, '').trim() : '');
  const pillText = labelRaw.length > 36 ? `${labelRaw.slice(0, 35)}…` : labelRaw;
  const pillFont = isMobile ? 13 : 10.5;
  const pillH = isMobile ? 28 : 22;
  const pillW = Math.max(isMobile ? 152 : 120, Math.min(isMobile ? 350 : 276, pillText.length * (isMobile ? 8.1 : 6.5) + (isMobile ? 32 : 26)));
  const halfPill = pillW / 2;
  const badgeX = Math.max(halfPill + 10, Math.min(W - halfPill - 10, curPt.x));
  const clearance = activeStopHasPhoto ? (activeStopCardPos.hh + (isMobile ? 22 : 18)) : (isMobile ? 32 : 28);
  const placeBadgeBelow = (showConvergence && trip.convergenceHomes?.length && activeIdx === 0 && animState?.kind !== 'leg') || (curPt.y - clearance < (isMobile ? 30 : 24));
  const badgeY = placeBadgeBelow
    ? Math.min(H - (isMobile ? 18 : 14), curPt.y + clearance + 6)
    : Math.max(isMobile ? 28 : 24, curPt.y - clearance);
  const bgA = isDark ? (isME ? '#172620' : '#0F1B24') : (isME ? '#F7F0DF' : '#DCE9F2');
  const bgB = isDark ? (isME ? '#101C17' : '#0B141C') : (isME ? '#EAE0C9' : '#CBE0EE');

  return `<svg viewBox="0 0 ${W} ${H}" class="trip-map-svg" role="img" aria-label="${esc(trip.title)} map">
    <defs>
      <linearGradient id="tripParchment" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bgA}"/>
        <stop offset="100%" stop-color="${bgB}"/>
      </linearGradient>
      ${clipDefs}
    </defs>
    <rect x="0" y="0" width="${W}" height="${H}" rx="14" fill="url(#tripParchment)" stroke="rgba(155,122,56,0.34)" stroke-width="1.2"/>
    ${terrain}
    ${convSvg}
    <path d="${fullPath}" fill="none" stroke="${isDark ? '#8FA59A' : '#8C7F66'}" stroke-width="${isMobile ? '2.8' : '2.2'}" stroke-dasharray="5 5" opacity="0.72"/>
    ${activePath ? `<path d="${activePath}" fill="none" stroke="${isDark ? '#F4CA64' : '#1E4237'}" stroke-width="${isMobile ? '3.8' : '3.2'}" stroke-linecap="round"/>` : ''}
    ${wayPhotosSvg}
    ${dots}
    ${convVehiclesSvg}
    ${movingVehicleSvg}
    ${wayPhotosSpotlightSvg}
    ${pillText ? `<g transform="translate(${badgeX.toFixed(1)}, ${badgeY.toFixed(1)})">
      <rect x="${(-halfPill).toFixed(1)}" y="${(-pillH / 2 - 2).toFixed(1)}" width="${pillW.toFixed(1)}" height="${pillH}" rx="${(pillH / 2).toFixed(1)}" fill="#1E4237" stroke="${isDark ? 'rgba(244,202,100,0.45)' : 'none'}" stroke-width="1" fill-opacity="0.96"/>
      <text x="0" y="${isMobile ? '2.5' : '1'}" text-anchor="middle" font-size="${pillFont}" font-weight="600" fill="#F8F4EA" font-family="Plus Jakarta Sans, sans-serif">${esc(pillText)}</text>
    </g>` : ''}
  </svg>`;
}

export function buildStoryCardHtml(stop, trip = null, activeIdx = 0, opts = {}) {
  if (!stop) return '';
  const isLife = trip?.kind === 'life_journey' || trip?.showTransport === false;
  const isDemo = Boolean(opts.isDemo);
  const cap = opts.expanded ? 'all' : normalizePhotosPerStop(opts.photosPerStop ?? trip?.playbackOptions?.photosPerStop, 'all');
  const limit = cap === 'all' ? 12 : Math.min(12, cap);
  const rawPhotos = Array.isArray(stop?.photos) ? stop.photos : [];
  let orderedPhotos = rawPhotos;
  if (trip && (opts.tree || opts.mixSeed)) {
    const plan = planTripMapPhotos(trip, {
      photoDensity: 'all',
      photosPerStop: 'all',
      activeIdx,
      tree: opts.tree || null,
      currentUserPersonId: opts.currentUserPersonId || null,
      rootId: opts.rootId || null,
      mixSeed: opts.mixSeed || 0,
    });
    const sp = plan.stopPhotos[activeIdx];
    if (Array.isArray(sp?.orderedPhotos) && sp.orderedPhotos.length > 0) {
      orderedPhotos = sp.orderedPhotos;
    }
  }
  const validPhotos = orderedPhotos
    .map((ph) => ({ ph, pIdx: rawPhotos.indexOf(ph), src: safeImg(ph?.previewUrl || ph?.photoUrl || ph?.path || '') }))
    .filter(item => Boolean(item.src) && item.pIdx >= 0);
  const shownPhotos = validPhotos.slice(0, limit);
  const hiddenCount = Math.max(0, validPhotos.length - shownPhotos.length);
  const kpSrc = trip?.keystonePhoto ? safeImg(trip.keystonePhoto.previewUrl || trip.keystonePhoto.photoUrl || trip.keystonePhoto.path || '') : '';

  const photosStrip = shownPhotos.length
    ? `<div class="trip-photo-strip" role="list" aria-label="Photos for ${esc(stop.title)}">
        ${shownPhotos.map(({ ph, pIdx, src }) => {
          const capText = ph.caption || ph.title || ph.dateTaken || ph.fileName || stop.title;
          const sub = (ph.caption || ph.title) && ph.dateTaken ? ph.dateTaken : '';
          const isWay = activeIdx > 0 && (ph.alongWay === true || typeof ph.routeProgress === 'number');
          const isKeystone = Boolean(trip?.keystonePhoto && (
            (ph.id && trip.keystonePhoto.id === ph.id)
            || (ph.path && trip.keystonePhoto.path === ph.path)
            || (kpSrc && kpSrc === src)
          ));
          return `<figure class="trip-thumb ${isWay ? 'is-way-photo' : ''} ${isKeystone ? 'is-keystone-photo' : ''}" data-stop-photo-idx="${pIdx}" role="listitem">
            <button type="button" class="trip-thumb-open" data-open-stop-photo="${pIdx}" title="View full-size photo">
              <img ${imgSrcAttrs(src)} alt="${esc(capText)}" loading="lazy" />
              ${isWay ? '<span class="trip-thumb-tag">🛣️ Along route</span>' : (isKeystone ? '<span class="trip-thumb-tag">🌟 Keystone</span>' : '')}
            </button>
            <figcaption>
              <strong title="${esc(capText)}">${esc(capText)}</strong>
              ${sub ? `<span>${esc(sub)}</span>` : ''}
              ${!isDemo ? `<div class="trip-thumb-actions">
                ${activeIdx > 0 ? `<button type="button" class="trip-thumb-way-btn" data-toggle-way-photo="${pIdx}" title="Toggle whether this photo floats along the route leading to this stop">${isWay ? '🛣️ En route' : '📍 At stop'}</button>` : ''}
                <button type="button" class="trip-thumb-way-btn ${isKeystone ? 'is-active-keystone' : ''}" data-set-keystone-photo="${pIdx}" title="${isKeystone ? 'Current journey keystone centerpiece' : 'Feature this photo as the journey keystone centerpiece'}">${isKeystone ? '🌟 Keystone ✓' : '🌟 Keystone'}</button>
              </div>` : ''}
            </figcaption>
          </figure>`;
        }).join('')}
        ${hiddenCount > 0 ? `<button type="button" class="trip-photo-more-btn" data-expand-stop-photos="1" title="Show all ${validPhotos.length} photos attached to this stop">+${hiddenCount} more ${hiddenCount === 1 ? 'photo' : 'photos'}</button>` : ''}
      </div>`
    : '';

  const eyebrowParts = [
    stop.date,
    stop.chapter || stop.subtitle,
    stop.region,
    (!isLife && stop.milesFromPrev > 0) ? `~${stop.milesFromPrev.toLocaleString()} mi` : '',
  ].filter(Boolean);
  const badgeHtml = isLife
    ? `<span class="sev-pill sev-info">${stop.mode?.emoji || '📍'} ${esc(stop.mode?.label || 'Life Chapter')}</span>`
    : `<span class="sev-pill sev-info">${stop.mode?.emoji || '🧭'} ${esc(stop.mode?.label || 'Journey')}</span>`;
  const addPhotoBtnHtml = !isDemo ? `<label class="btn-pill btn-pill-secondary trip-add-photo-btn" title="Attach one or more photos to this stop (or mark them along the route)">
    📷 + Add Photo
    <input type="file" accept="image/*" multiple class="sr-only" data-add-stop-photos="${activeIdx}" />
  </label>` : '';
  const removeBtnHtml = (!isDemo && (trip?.stops?.length || 0) > 1)
    ? `<button type="button" class="aka-edit-link" data-remove-stop-idx="${activeIdx}" title="Remove this stop if inaccurate or unneeded">✕ Remove stop</button>`
    : '';

  return `<div class="trip-story-card">
    <div class="trip-card-head">
      <div>
        <div class="trip-eyebrow">${esc(eyebrowParts.join(' · '))}</div>
        <h3 class="trip-stop-title">${esc(stop.title)}</h3>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end">
        ${addPhotoBtnHtml}
        ${badgeHtml}
        ${removeBtnHtml}
      </div>
    </div>
    <p class="trip-stop-body">${esc(stop.story)}</p>
    ${stop.highlight ? `<div class="trip-highlight"><strong>Highlight:</strong> ${esc(stop.highlight)}</div>` : ''}
    ${photosStrip}
  </div>`;
}

export function renderTripReplayModal({
  tree,
  rootId,
  currentUserPersonId = null,
  maskLiving,
  initialTrip = null,
  registry = null,
  openModal,
  showToast,
  resolvePrivateMediaUrl = null,
  hydratePrivateMedia = null,
  onCleanupRegister,
  onSavedDraft,
  onOpenGoogleCalendarImport,
}) {
  const geoHelpers = { geocodePlace, haversineMiles, computeGeoBounds, projectLatLng };
  const trips = [...(tree.trips || [])];
  const focusTrip = buildTripFromPerson(tree, rootId, maskLiving, geoHelpers);
  if (focusTrip && focusTrip.stops.length >= 2) trips.push(focusTrip);
  if (initialTrip) {
    trips.unshift(initialTrip);
  }

  const isDemoTree = Boolean(tree?.meta?.isDemo || registry?.getActive?.()?.kind === 'demo');
  let selectedTripIdx = 0;
  let activeStop = 0;
  let playing = false;
  let convergingNow = false;
  let speedMult = 1; // 0.75 | 1 | 2
  let photoDensity = 'all'; // 'all' | 'stops' | 'active' | 'off'
  let photosPerStop = 3; // 1 | 2 | 3 | 'all'
  let photoPauseMs = 1000; // 0 | 500 | 1000 | 2000 | 3000
  let mixSeed = 0;
  let cameraMode = 'follow'; // 'follow' | 'steady' | 'fly'
  let showConvergence = true;
  let playConvergenceIntro = true;
  let showCreator = trips.length === 0;
  let creatorMode = 'itinerary';
  let mobileOptsOpen = false;
  let lastSvgMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
  let lightboxState = null; // { flatIdx }
  const expandedStopIdxs = new Set();

  const photoCtxOpts = (extra = {}) => ({
    tree,
    currentUserPersonId,
    rootId,
    mixSeed,
    ...extra,
  });

  function formatMobileOptionsSummary() {
    const dMap = { all: 'All', stops: 'Stops', active: 'Active', off: 'Off' };
    const pStr = photosPerStop === 'all' ? 'All' : String(photosPerStop);
    const tStr = photoPauseMs === 0 ? '0s' : `${photoPauseMs / 1000}s`;
    return `${dMap[photoDensity] || 'All'} · ${pStr} · ${tStr}`;
  }

  function applyTripPlaybackDefaults(trip) {
    expandedStopIdxs.clear();
    mixSeed = 0;
    const po = trip?.playbackOptions;
    photoDensity = ['all', 'stops', 'active', 'off'].includes(po?.photoDensity) ? po.photoDensity : 'all';
    photosPerStop = normalizePhotosPerStop(po?.photosPerStop, 3);
    photoPauseMs = normalizePhotoPauseMs(po?.photoPauseMs, 1000);
  }
  applyTripPlaybackDefaults(trips[0] || null);

  function syncTripPlaybackOptions(trip) {
    if (!trip || isDemoTree) return;
    trip.playbackOptions = {
      ...(trip.playbackOptions || {}),
      photoDensity,
      photosPerStop,
      photoPauseMs,
    };
  }

  let playbackSeqToken = 0;
  let dwellTimeout = null;
  let svgRafId = 0;

  let activeTripMap = null;
  let tripMapMountToken = 0;

  const stopSvgAnim = () => {
    if (svgRafId) {
      cancelAnimationFrame(svgRafId);
      svgRafId = 0;
    }
  };

  const clearKeystoneStageOverlay = () => {
    container?.querySelector('#trip-keystone-stage-overlay')?.remove();
    container?.querySelector('#trip-keystone-card')?.classList.remove('is-spotlight');
  };

  const stopPlayback = () => {
    playbackSeqToken++;
    playing = false;
    convergingNow = false;
    if (dwellTimeout) {
      clearTimeout(dwellTimeout);
      dwellTimeout = null;
    }
    clearKeystoneStageOverlay();
    stopSvgAnim();
    activeTripMap?.stopAnimation?.();
  };

  const destroyTripMap = () => {
    tripMapMountToken++;
    if (activeTripMap) {
      try { activeTripMap.destroy(); } catch {}
      activeTripMap = null;
    }
  };

  const onLightboxKeyDown = (e) => {
    if (!lightboxState) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      lightboxState = null;
      renderLightboxOverlay();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopImmediatePropagation();
      lightboxState = { flatIdx: lightboxState.flatIdx - 1 };
      renderLightboxOverlay();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopImmediatePropagation();
      lightboxState = { flatIdx: lightboxState.flatIdx + 1 };
      renderLightboxOverlay();
    }
  };

  const onModalViewportResize = () => {
    const nowMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
    if (!activeTripMap && nowMobile !== lastSvgMobile) {
      lastSvgMobile = nowMobile;
      renderSvgFrame(null);
    } else {
      lastSvgMobile = nowMobile;
      activeTripMap?.resize?.();
    }
  };

  openModal(
    'Animated Trip & Journey Replay',
    'Watch vehicles glide between stops, replay multi-home family convergence flights, and explore photos at stops and along the route.',
    '<div id="trip-replay-root"></div>'
  );

  const container = document.getElementById('trip-replay-root');
  const modalCardEl = container?.closest?.('.modal-card') || null;
  const modalBackdropEl = container?.closest?.('.modal-backdrop') || null;
  modalCardEl?.classList.add('is-trip-replay');
  modalBackdropEl?.classList.add('is-trip-replay');

  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onLightboxKeyDown, true);
    window.addEventListener('resize', onModalViewportResize);
  }

  if (onCleanupRegister) {
    onCleanupRegister(() => {
      modalCardEl?.classList.remove('is-trip-replay');
      modalBackdropEl?.classList.remove('is-trip-replay');
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', onLightboxKeyDown, true);
        window.removeEventListener('resize', onModalViewportResize);
      }
      lightboxState = null;
      document.getElementById('trip-lb-backdrop')?.remove();
      stopPlayback();
      destroyTripMap();
    });
  }

  function collectTripFlatPhotos(trip) {
    const list = [];
    const kp = trip?.keystonePhoto;
    const kpSrc = kp ? safeImg(kp.previewUrl || kp.photoUrl || kp.path || '') : '';
    if (kpSrc) {
      list.push({
        isKeystone: true,
        stopIdx: typeof kp.stopIdx === 'number' ? kp.stopIdx : -1,
        photoIdx: -1,
        stop: (typeof kp.stopIdx === 'number' ? trip?.stops?.[kp.stopIdx] : null) || { title: trip?.title || 'Journey Keystone' },
        photo: kp,
        src: kpSrc,
      });
    }
    const plan = planTripMapPhotos(trip, photoCtxOpts({ photoDensity: 'all', photosPerStop: 'all', activeIdx: activeStop }));
    (trip?.stops || []).forEach((st, sIdx) => {
      const rawArr = Array.isArray(st?.photos) ? st.photos : [];
      const orderedArr = Array.isArray(plan.stopPhotos[sIdx]?.orderedPhotos) && plan.stopPhotos[sIdx].orderedPhotos.length > 0
        ? plan.stopPhotos[sIdx].orderedPhotos
        : rawArr;
      orderedArr.forEach((ph) => {
        const pIdx = rawArr.indexOf(ph);
        const src = safeImg(ph?.previewUrl || ph?.photoUrl || ph?.path || '');
        if (src) {
          if (kpSrc && ((ph.id && kp.id && ph.id === kp.id) || (ph.path && kp.path && ph.path === kp.path) || src === kpSrc)) {
            return;
          }
          list.push({ stopIdx: sIdx, photoIdx: pIdx, stop: st, photo: ph, src });
        }
      });
    });
    return list;
  }

  function renderLightboxOverlay() {
    const slot = container.querySelector('#trip-lightbox-slot');
    if (!slot) return;
    const trip = trips[selectedTripIdx] || null;
    if (!lightboxState || !trip) {
      slot.innerHTML = '';
      return;
    }
    const allPhotos = collectTripFlatPhotos(trip);
    if (!allPhotos.length) {
      lightboxState = null;
      slot.innerHTML = '';
      return;
    }
    const idx = ((lightboxState.flatIdx % allPhotos.length) + allPhotos.length) % allPhotos.length;
    lightboxState.flatIdx = idx;
    const cur = allPhotos[idx];
    const cap = cur.photo.caption || cur.photo.title || cur.photo.fileName || cur.stop?.title || trip.title;
    const isWay = !cur.isKeystone && cur.stopIdx > 0 && (cur.photo.alongWay === true || typeof cur.photo.routeProgress === 'number');
    const eyebrowText = cur.isKeystone
      ? [
          `🌟 ${cur.photo.badge || 'Journey Keystone'}`,
          cur.photo.dateTaken || '',
          cur.photo.location || '',
        ].filter(Boolean).join(' · ')
      : `Stop ${cur.stopIdx + 1} · ${cur.stop.title}${cur.photo.dateTaken ? ` · ${cur.photo.dateTaken}` : ''}${isWay ? ' · 🛣️ Along the route' : ''}`;

    slot.innerHTML = `
      <div class="trip-lightbox-backdrop" id="trip-lb-backdrop" role="dialog" aria-modal="true" aria-label="Trip photo viewer">
        <div class="trip-lightbox-card">
          <div class="trip-lightbox-head">
            <div class="trip-lightbox-title-wrap">
              <div class="trip-eyebrow">${esc(eyebrowText)}</div>
              <strong>${esc(cap)}</strong>
            </div>
            <div class="trip-lightbox-head-right">
              <span class="trip-lb-counter">${idx + 1} / ${allPhotos.length}</span>
              <button type="button" class="icon-close" id="trip-lb-close" aria-label="Close photo">✕</button>
            </div>
          </div>
          <div class="trip-lightbox-stage">
            ${allPhotos.length > 1 ? '<button type="button" class="trip-lb-nav is-prev" id="trip-lb-prev" aria-label="Previous photo">‹</button>' : ''}
            <img ${imgSrcAttrs(cur.src)} alt="${esc(cap)}" />
            ${allPhotos.length > 1 ? '<button type="button" class="trip-lb-nav is-next" id="trip-lb-next" aria-label="Next photo">›</button>' : ''}
          </div>
        </div>
      </div>
    `;
    hydratePrivateMedia?.(slot);

    slot.querySelector('#trip-lb-close')?.addEventListener('click', () => {
      lightboxState = null;
      renderLightboxOverlay();
    });
    slot.querySelector('#trip-lb-backdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'trip-lb-backdrop') {
        lightboxState = null;
        renderLightboxOverlay();
      }
    });
    slot.querySelector('#trip-lb-prev')?.addEventListener('click', () => {
      lightboxState = { flatIdx: idx - 1 };
      renderLightboxOverlay();
    });
    slot.querySelector('#trip-lb-next')?.addEventListener('click', () => {
      lightboxState = { flatIdx: idx + 1 };
      renderLightboxOverlay();
    });

    if (allPhotos.length > 1) {
      const stageEl = slot.querySelector('.trip-lightbox-stage');
      let touchStartX = 0;
      let touchStartY = 0;
      stageEl?.addEventListener('touchstart', (e) => {
        const t = e.changedTouches?.[0];
        if (!t) return;
        touchStartX = t.clientX;
        touchStartY = t.clientY;
      }, { passive: true });
      stageEl?.addEventListener('touchend', (e) => {
        const t = e.changedTouches?.[0];
        if (!t) return;
        const dx = t.clientX - touchStartX;
        const dy = t.clientY - touchStartY;
        if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          lightboxState = { flatIdx: dx < 0 ? idx + 1 : idx - 1 };
          renderLightboxOverlay();
        }
      }, { passive: true });
    }
  }

  function openPhotoInLightbox(photoObj, stopIdx = activeStop) {
    const trip = trips[selectedTripIdx] || null;
    if (!trip) return;
    stopPlayback();
    syncControlsAndStory(false);
    const allPhotos = collectTripFlatPhotos(trip);
    const targetSrc = safeImg(photoObj?.previewUrl || photoObj?.photoUrl || photoObj?.path || '');
    let foundIdx = allPhotos.findIndex(x => x.photo === photoObj || (photoObj?.id && x.photo?.id === photoObj.id) || (targetSrc && x.src === targetSrc));
    if (foundIdx < 0) {
      foundIdx = allPhotos.findIndex(x => x.stopIdx === stopIdx);
    }
    if (foundIdx >= 0) {
      lightboxState = { flatIdx: foundIdx };
      renderLightboxOverlay();
    }
  }

  function wireSvgInteractivePins(mapWrap) {
    if (!mapWrap) return;
    const trip = trips[selectedTripIdx] || null;
    mapWrap.querySelectorAll('[data-stop-idx]').forEach(el => {
      el.addEventListener('click', () => {
        const idx = parseInt(el.dataset.stopIdx, 10);
        const plan = planTripMapPhotos(trip, photoCtxOpts({ photoDensity, photosPerStop, activeIdx: activeStop }));
        const sp = plan.stopPhotos[idx];
        if (idx === activeStop && sp?.primary && sp.visibleOnMap) {
          openPhotoInLightbox(sp.primary, idx);
          return;
        }
        stopPlayback();
        activeStop = idx;
        syncControlsAndStory(true);
      });
    });
    mapWrap.querySelectorAll('[data-photo-stop]').forEach(el => {
      el.addEventListener('click', () => {
        const sIdx = parseInt(el.dataset.photoStop, 10);
        const plan = planTripMapPhotos(trip, photoCtxOpts({ photoDensity: 'all', photosPerStop, activeIdx: activeStop }));
        const wp = plan.wayPhotos.find(w => w.stopIdx === sIdx);
        if (wp?.photo) openPhotoInLightbox(wp.photo, sIdx);
      });
    });
  }

  function renderSvgFrame(animState = null, extraOpts = {}) {
    const trip = trips[selectedTripIdx] || null;
    if (!trip || activeTripMap) return;
    const mapWrap = container.querySelector('#trip-map-wrap');
    if (!mapWrap) return;
    mapWrap.innerHTML = buildMapSvg(trip, activeStop, showConvergence, photoCtxOpts({
      photoDensity,
      photosPerStop,
      animState,
      ...extraOpts,
    }));
    hydratePrivateMedia?.(mapWrap);
    if (!animState) wireSvgInteractivePins(mapWrap);
  }

  function syncControlsAndStory(focusCamera = false) {
    const trip = trips[selectedTripIdx] || null;
    if (!trip) return;
    const stop = trip.stops?.[activeStop] || trip.stops?.[0] || null;

    const prevBtn = container.querySelector('#trip-prev');
    const nextBtn = container.querySelector('#trip-next');
    const playBtn = container.querySelector('#trip-play');
    const speedBtn = container.querySelector('#trip-speed');
    if (prevBtn) prevBtn.disabled = !playing && activeStop === 0;
    if (nextBtn) nextBtn.disabled = !playing && activeStop >= trip.stops.length - 1;
    if (playBtn) playBtn.textContent = playing ? '⏸ Pause' : '▶ Play';
    if (speedBtn) speedBtn.textContent = `${speedMult}×`;

    const optsSummaryEl = container.querySelector('.trip-mobile-opts-summary');
    if (optsSummaryEl) optsSummaryEl.textContent = formatMobileOptionsSummary();

    // Update scrubber pills (including 🛫 Converge pill!) without vertical scroll hijack
    const convPill = container.querySelector('#trip-converge-pill');
    if (convPill) convPill.classList.toggle('active', convergingNow);

    let activeScrubberPill = convPill?.classList.contains('active') ? convPill : null;
    container.querySelectorAll('.trip-scrubber-row [data-stop-idx]').forEach(btn => {
      const idx = parseInt(btn.dataset.stopIdx, 10);
      const isAct = !convergingNow && idx === activeStop;
      btn.classList.toggle('active', isAct);
      btn.classList.toggle('done', !convergingNow && idx < activeStop);
      if (isAct) activeScrubberPill = btn;
    });
    scrollChildHorizontally(container.querySelector('.trip-scrubber-row'), activeScrubberPill);

    // Update option pills active state
    container.querySelectorAll('[data-pdensity]').forEach(b => {
      b.classList.toggle('active', b.dataset.pdensity === photoDensity);
    });
    container.querySelectorAll('[data-pperstop]').forEach(b => {
      b.classList.toggle('active', String(b.dataset.pperstop) === String(photosPerStop));
    });
    container.querySelectorAll('[data-ppause]').forEach(b => {
      b.classList.toggle('active', Number(b.dataset.ppause) === photoPauseMs);
    });
    container.querySelectorAll('[data-cammode]').forEach(b => {
      b.classList.toggle('active', b.dataset.cammode === cameraMode);
    });
    container.querySelector('#trip-opt-conv-intro')?.classList.toggle('active', playConvergenceIntro);
    container.querySelector('#trip-opt-conv-lines')?.classList.toggle('active', showConvergence);
    container.querySelector('#trip-opt-mix-photos')?.classList.toggle('active', mixSeed > 0);

    // Update keystone card slot
    const keystoneSlot = container.querySelector('#trip-keystone-slot');
    if (keystoneSlot) {
      keystoneSlot.innerHTML = buildKeystoneCardHtml(trip, { isDemo: isDemoTree });
      hydratePrivateMedia?.(keystoneSlot);
    }

    // Update story card slot
    const storySlot = container.querySelector('#trip-story-slot');
    if (storySlot) {
      storySlot.innerHTML = buildStoryCardHtml(stop, trip, activeStop, photoCtxOpts({
        photosPerStop,
        expanded: expandedStopIdxs.has(activeStop),
        isDemo: isDemoTree,
      }));
      hydratePrivateMedia?.(storySlot);
    }

    if (focusCamera) {
      if (activeTripMap) {
        activeTripMap.focusStop(activeStop, true);
      } else {
        renderSvgFrame(null);
      }
    }
  }

  function runSvgSegmentTween(kind, extra, fromP, toP, durationMs) {
    return new Promise(resolve => {
      stopSvgAnim();
      const start = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      const dur = Math.max(180, durationMs);
      const span = toP - fromP;
      const tick = (nowTs) => {
        const now = typeof nowTs === 'number' ? nowTs : Date.now();
        const raw = Math.max(0, Math.min(1, (now - start) / dur));
        const prog = fromP + span * easeInOut(raw);
        renderSvgFrame({ kind, ...extra, progress: prog });
        if (raw < 1) {
          svgRafId = requestAnimationFrame(tick);
        } else {
          svgRafId = 0;
          if (toP >= 1) renderSvgFrame(null);
          resolve();
        }
      };
      svgRafId = requestAnimationFrame(tick);
    });
  }

  function runSvgTween(kind, extra, durationMs) {
    return runSvgSegmentTween(kind, extra, 0, 1, durationMs);
  }

  function runConvergenceStep(durationMs) {
    const trip = trips[selectedTripIdx] || null;
    if (!trip?.convergenceHomes?.length) return Promise.resolve();
    if (activeTripMap?.animateConvergence) {
      return new Promise(resolve => {
        activeTripMap.animateConvergence({ durationMs, onComplete: resolve });
      });
    }
    return runSvgTween('conv', {}, durationMs);
  }

  function waitDwell(ms, token) {
    return new Promise(resolve => {
      dwellTimeout = setTimeout(() => {
        dwellTimeout = null;
        if (token === playbackSeqToken) resolve(true);
        else resolve(false);
      }, Math.max(250, ms));
    });
  }

  function waitPhotoPause(ms, token) {
    if (ms <= 0) return Promise.resolve(token === playbackSeqToken);
    return new Promise(resolve => {
      dwellTimeout = setTimeout(() => {
        dwellTimeout = null;
        if (token === playbackSeqToken) resolve(true);
        else resolve(false);
      }, ms);
    });
  }

  async function runLegStep(fromIdx, toIdx, durationMs, token = playbackSeqToken) {
    if (activeTripMap?.animateLeg) {
      return new Promise(resolve => {
        activeTripMap.animateLeg(fromIdx, toIdx, { durationMs, photoPauseMs, onComplete: resolve });
      });
    }
    const trip = trips[selectedTripIdx] || null;
    const legWayPhotos = (!trip || photoPauseMs <= 0 || photoDensity === 'off' || photoDensity === 'stops')
      ? []
      : planTripMapPhotos(trip, photoCtxOpts({ photoDensity: 'all', photosPerStop, activeIdx: fromIdx })).wayPhotos
          .filter(w => w.stopIdx === toIdx)
          .sort((a, b) => a.routeProgress - b.routeProgress);
    if (legWayPhotos.length === 0) {
      return runSvgTween('leg', { fromIdx, toIdx }, durationMs);
    }

    const waypoints = [...legWayPhotos.map(w => w.routeProgress), 1];
    let prevP = 0;
    for (let i = 0; i < waypoints.length; i++) {
      if (token !== playbackSeqToken) return;
      const nextP = waypoints[i];
      const segDur = Math.max(220, Math.round(durationMs * Math.max(0.12, nextP - prevP)));
      await runSvgSegmentTween('leg', { fromIdx, toIdx }, prevP, nextP, segDur);
      if (token !== playbackSeqToken) return;
      if (i < legWayPhotos.length && photoPauseMs > 0) {
        renderSvgFrame({ kind: 'leg', fromIdx, toIdx, progress: nextP, pausedAtPhoto: true });
        const ok = await waitPhotoPause(photoPauseMs, token);
        if (!ok || token !== playbackSeqToken) return;
      }
      prevP = nextP;
    }
  }

  function stopHasVisibleMapPhoto(stopIdx) {
    const trip = trips[selectedTripIdx] || null;
    if (!trip || photoDensity === 'off') return false;
    const sp = planTripMapPhotos(trip, photoCtxOpts({ photoDensity, photosPerStop, activeIdx: stopIdx })).stopPhotos[stopIdx];
    return Boolean(sp?.visibleOnMap && safeImg(sp.primary?.previewUrl || sp.primary?.photoUrl || sp.primary?.path || ''));
  }

  async function pauseForKeystonePhoto(token) {
    const trip = trips[selectedTripIdx] || null;
    const kp = trip?.keystonePhoto;
    if (!kp || photoDensity === 'off' || photoPauseMs <= 0) return true;
    const src = safeImg(kp.previewUrl || kp.photoUrl || kp.path || '');
    if (!src) return true;

    const kpCard = container.querySelector('#trip-keystone-card');
    kpCard?.classList.add('is-spotlight');

    const mapWrap = container.querySelector('#trip-map-wrap');
    let overlayEl = null;
    if (mapWrap) {
      mapWrap.querySelector('#trip-keystone-stage-overlay')?.remove();
      overlayEl = document.createElement('div');
      overlayEl.id = 'trip-keystone-stage-overlay';
      overlayEl.className = 'trip-keystone-stage-spotlight';
      const cap = kp.caption || kp.title || trip.title || 'Journey Keystone';
      overlayEl.innerHTML = `
        <img ${imgSrcAttrs(src)} alt="${esc(cap)}" />
        <div class="trip-keystone-stage-caption">
          <span>🌟 ${esc(kp.badge || 'Journey Keystone')}</span>
          <strong>${esc(cap)}</strong>
        </div>
      `;
      mapWrap.appendChild(overlayEl);
      hydratePrivateMedia?.(overlayEl);
    }

    try {
      return await waitPhotoPause(photoPauseMs, token);
    } finally {
      overlayEl?.remove();
      kpCard?.classList.remove('is-spotlight');
    }
  }

  async function pauseForStopPhoto(stopIdx, token) {
    if (photoPauseMs <= 0 || !stopHasVisibleMapPhoto(stopIdx)) return true;
    const trip = trips[selectedTripIdx] || null;
    const sp = planTripMapPhotos(trip, photoCtxOpts({ photoDensity, photosPerStop, activeIdx: stopIdx })).stopPhotos[stopIdx];
    const showcase = Array.isArray(sp?.showcasedPhotos) && sp.showcasedPhotos.length > 0
      ? sp.showcasedPhotos
      : (sp?.primary ? [sp.primary] : []);
    if (showcase.length === 0) return true;

    const stopPhotosArr = trip?.stops?.[stopIdx]?.photos || [];
    try {
      for (let k = 0; k < showcase.length; k++) {
        if (token !== playbackSeqToken) return false;
        const ph = showcase[k];
        const origIdx = stopPhotosArr.indexOf(ph);
        const thumbEl = origIdx >= 0
          ? container.querySelector(`#trip-story-slot .trip-photo-strip [data-stop-photo-idx="${origIdx}"]`)
          : container.querySelector('#trip-story-slot .trip-photo-strip .trip-thumb');
        thumbEl?.classList.add('is-spotlight');
        scrollChildHorizontally(container.querySelector('#trip-story-slot .trip-photo-strip'), thumbEl);

        const stepLabel = showcase.length > 1
          ? `Photo ${k + 1} of ${showcase.length}${ph?.caption ? ` · ${ph.caption}` : ''}`
          : (ph?.caption || 'Viewing stop photo');
        if (activeTripMap?.pulseStopPhoto) {
          activeTripMap.pulseStopPhoto(stopIdx, photoPauseMs, ph, stepLabel);
        } else {
          renderSvgFrame(null, { photoSpotlight: true, spotlightPhoto: ph });
        }
        const ok = await waitPhotoPause(photoPauseMs, token);
        thumbEl?.classList.remove('is-spotlight');
        if (!ok || token !== playbackSeqToken) return false;
      }
      return true;
    } finally {
      container.querySelectorAll('#trip-story-slot .trip-photo-strip .trip-thumb.is-spotlight')
        .forEach(el => el.classList.remove('is-spotlight'));
      if (!activeTripMap && token === playbackSeqToken) {
        renderSvgFrame(null);
      }
    }
  }

  async function startSequencedPlayback({ forceConvergenceOnly = false } = {}) {
    const trip = trips[selectedTripIdx] || null;
    if (!trip || !trip.stops?.length) return;

    stopPlayback();
    const myToken = ++playbackSeqToken;
    playing = true;

    if (typeof window !== 'undefined' && (window.innerWidth <= 768 || window.innerHeight <= 500)) {
      if (mobileOptsOpen) {
        mobileOptsOpen = false;
        container.querySelector('.trip-options-bar')?.classList.remove('is-mobile-open');
        const toggleBtn = container.querySelector('#trip-toggle-mobile-opts');
        if (toggleBtn) {
          toggleBtn.classList.remove('is-open');
          toggleBtn.setAttribute('aria-expanded', 'false');
        }
        activeTripMap?.resize?.();
      }
      const modalBody = container.closest('.modal-body');
      if (modalBody && modalBody.scrollTop > 4) {
        try { modalBody.scrollTo({ top: 0, behavior: 'smooth' }); } catch { modalBody.scrollTop = 0; }
      }
    }

    if (!forceConvergenceOnly && activeStop >= trip.stops.length - 1) {
      activeStop = 0;
      const hasMultiPhotoStop = (trip.stops || []).some(s => (s?.photos?.length || 0) >= 2);
      if (hasMultiPhotoStop) {
        mixSeed += 1;
        activeTripMap?.setOptions?.({ mixSeed });
      }
    }

    const hasConv = Boolean(trip.convergenceHomes?.length && showConvergence);
    if (forceConvergenceOnly || (activeStop === 0 && playConvergenceIntro && hasConv)) {
      activeStop = 0;
      convergingNow = true;
      syncControlsAndStory(false);
      await runConvergenceStep(Math.round(2800 / speedMult));
      if (myToken !== playbackSeqToken) return;
      convergingNow = false;
      syncControlsAndStory(false);

      if (forceConvergenceOnly) {
        playing = false;
        syncControlsAndStory(false);
        return;
      }

      if (trip.keystonePhoto) {
        const okKp = await pauseForKeystonePhoto(myToken);
        if (!okKp || myToken !== playbackSeqToken) return;
      }

      const startHadPhoto = stopHasVisibleMapPhoto(0) && photoPauseMs > 0;
      if (startHadPhoto) {
        const okPhoto = await pauseForStopPhoto(0, myToken);
        if (!okPhoto || myToken !== playbackSeqToken) return;
      }
      const ok = await waitDwell(Math.round((startHadPhoto ? 550 : 1350) / speedMult), myToken);
      if (!ok || myToken !== playbackSeqToken) return;
    } else {
      syncControlsAndStory(true);
      if (activeStop === 0 && trip.keystonePhoto) {
        const okKp = await pauseForKeystonePhoto(myToken);
        if (!okKp || myToken !== playbackSeqToken) return;
      }
      const startHadPhoto = stopHasVisibleMapPhoto(activeStop) && photoPauseMs > 0;
      if (startHadPhoto) {
        const okPhoto = await pauseForStopPhoto(activeStop, myToken);
        if (!okPhoto || myToken !== playbackSeqToken) return;
      }
      const ok = await waitDwell(Math.round((startHadPhoto ? 450 : 900) / speedMult), myToken);
      if (!ok || myToken !== playbackSeqToken) return;
    }

    while (myToken === playbackSeqToken && activeStop < trip.stops.length - 1) {
      const fromIdx = activeStop;
      const toIdx = activeStop + 1;
      const miles = trip.stops[toIdx]?.milesFromPrev || 140;
      const baseLegMs = miles > 1500 ? 2900 : miles > 400 ? 2450 : miles > 80 ? 2100 : 1750;

      await runLegStep(fromIdx, toIdx, Math.round(baseLegMs / speedMult), myToken);
      if (myToken !== playbackSeqToken) return;

      activeStop = toIdx;
      syncControlsAndStory(false);

      const arrivedWithPhoto = stopHasVisibleMapPhoto(activeStop) && photoPauseMs > 0;
      if (arrivedWithPhoto) {
        const okPhoto = await pauseForStopPhoto(activeStop, myToken);
        if (!okPhoto || myToken !== playbackSeqToken) return;
      }

      if (activeStop < trip.stops.length - 1) {
        const ok = await waitDwell(Math.round((arrivedWithPhoto ? 750 : 1550) / speedMult), myToken);
        if (!ok || myToken !== playbackSeqToken) return;
      }
    }

    if (myToken === playbackSeqToken) {
      playing = false;
      convergingNow = false;
      syncControlsAndStory(false);
    }
  }

  async function stepSingleLegForward() {
    const trip = trips[selectedTripIdx] || null;
    if (!trip || activeStop >= trip.stops.length - 1) return;
    stopPlayback();
    const myToken = ++playbackSeqToken;
    const fromIdx = activeStop;
    const toIdx = activeStop + 1;
    await runLegStep(fromIdx, toIdx, Math.round(1550 / speedMult), myToken);
    if (myToken !== playbackSeqToken) return;
    activeStop = toIdx;
    syncControlsAndStory(false);
    await pauseForStopPhoto(activeStop, myToken);
  }

  function activateNewTrip(newTrip) {
    stopPlayback();
    if (newTrip && !newTrip._optOutAutoConv && (!Array.isArray(newTrip.convergenceHomes) || newTrip.convergenceHomes.length === 0)) {
      syncTripConvergenceFromParticipants(tree, newTrip, { maskLiving });
    }
    showConvergence = true;
    playConvergenceIntro = true;
    trips.unshift(newTrip);
    selectedTripIdx = 0;
    activeStop = 0;
    applyTripPlaybackDefaults(newTrip);
    showCreator = false;
    draw();
  }

  function mountRealWorldTripMap(trip) {
    const mapWrap = container.querySelector('#trip-map-wrap');
    if (!mapWrap || !trip || trip.mapTheme === 'middle-earth') return;
    const hasGeoStops = (trip.stops || []).some(s => typeof s.lat === 'number' && typeof s.lng === 'number');
    if (!hasGeoStops) return;

    const myToken = ++tripMapMountToken;
    ensureMapLibreLoaded().then(gl => {
      if (myToken !== tripMapMountToken || !mapWrap.isConnected) return;
      if (!gl) return;
      const isCompact = typeof window !== 'undefined' && (window.innerWidth <= 768 || window.innerHeight <= 500);
      const handle = mountTripFlyoverMapLibre(mapWrap, trip, photoCtxOpts({
        activeIdx: activeStop,
        showConvergence,
        photoDensity,
        photosPerStop,
        photoPauseMs,
        cameraMode,
        useGlobe: !isCompact,
        isDark: typeof document !== 'undefined' && ['emerald', 'midnight'].includes(document.documentElement?.dataset?.theme),
        hydratePrivateMedia,
        onPickStop: (idx) => {
          stopPlayback();
          activeStop = idx;
          syncControlsAndStory(true);
        },
        onOpenPhoto: (photo, sIdx) => {
          openPhotoInLightbox(photo, sIdx);
        },
      }));
      if (handle) {
        activeTripMap = handle;
      } else {
        renderSvgFrame(null);
      }
    });
  }

  function draw() {
    destroyTripMap();
    const trip = trips[selectedTripIdx] || null;
    const stop = trip?.stops?.[activeStop] || trip?.stops?.[0] || null;
    const eventsCatalog = tree.eventsCatalog || [];
    const isLife = trip?.kind === 'life_journey' || trip?.showTransport === false;
    const isME = trip?.mapTheme === 'middle-earth';
    const hasConvHomes = Boolean(trip?.convergenceHomes?.length);
    const totalTripPhotos = trip ? collectTripFlatPhotos(trip).length : 0;

    const tripSelectHtml = trips.length > 0
      ? `<select id="trip-picker" class="studio-input" style="max-width:300px">
          ${trips.map((t, i) => `<option value="${i}" ${i === selectedTripIdx ? 'selected' : ''}>${esc(t.title)}</option>`).join('')}
        </select>`
      : `<div style="font-weight:700;font-size:14px;color:var(--ink-primary)">Create Your First Animated Trip</div>`;

    const creatorHtml = showCreator ? `
      <div class="util-card" style="margin-bottom:10px;border-color:var(--glass-border-strong)">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <h3>✨ Create Custom Trip or Auto-Import</h3>
          <button id="tc-close" class="icon-close" type="button" aria-label="Close generator">✕</button>
        </div>
        <div class="seg-control" style="margin-top:2px;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px">
          <button class="seg-btn ${creatorMode === 'itinerary' ? 'active' : ''}" data-cmode="itinerary" type="button">✏️ Itinerary</button>
          <button class="seg-btn ${creatorMode === 'email' ? 'active' : ''}" data-cmode="email" type="button">📧 Travel Emails</button>
          <button class="seg-btn ${creatorMode === 'gmaps' ? 'active' : ''}" data-cmode="gmaps" type="button">🗺️ Google Maps</button>
          <button class="seg-btn ${creatorMode === 'photos' ? 'active' : ''}" data-cmode="photos" type="button">📷 GPS Photos</button>
          <button class="seg-btn ${creatorMode === 'calendar' ? 'active' : ''}" data-cmode="calendar" type="button">📅 Calendar</button>
          <button class="seg-btn ${creatorMode === 'event' ? 'active' : ''}" data-cmode="event" type="button">🎉 Event Map</button>
        </div>
        ${creatorMode === 'itinerary' ? `
          <input id="tc-itin-title" class="studio-input" type="text" placeholder="Custom trip title (e.g. Southwest Family Road Trip 2025)" />
          <textarea id="tc-itin-text" class="studio-input" rows="3" placeholder="Chicago, IL (Jun 10) -> Madison, WI (Jun 12): Lake walk -> Minneapolis, MN (Jun 14) -> Duluth, MN (Jun 16)"></textarea>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            <button id="tc-itin-go" class="btn-pill btn-pill-primary" type="button">Generate Trip</button>
            <button id="tc-sample-us" class="btn-pill btn-pill-secondary" type="button" style="height:30px;font-size:11.5px">Sample Road Trip</button>
            <button id="tc-sample-world" class="btn-pill btn-pill-secondary" type="button" style="height:30px;font-size:11.5px">Sample Atlantic Crossing</button>
          </div>
        ` : creatorMode === 'email' ? `
          <p>Paste flight, hotel, train, or rental car confirmation details to extract airport codes (<code>BOS → SFO</code>), cities, dates, and transport modes in your browser.</p>
          <input id="tc-email-title" class="studio-input" type="text" placeholder="Trip title (e.g. Summer Reunion Trip)" />
          <textarea id="tc-email-text" class="studio-input" rows="4" placeholder="Jul 12, 2025 · Flight 412 BOS -> SFO&#10;Jul 12, 2025 · Hotel Check-in San Francisco, California&#10;Jul 15, 2025 · Rental car drive to Monterey, California&#10;Jul 18, 2025 · Flight 918 SFO -> BOS"></textarea>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            <button id="tc-email-go" class="btn-pill btn-pill-primary" type="button">Parse Confirmations</button>
            <button id="tc-email-sample" class="btn-pill btn-pill-secondary" type="button" style="height:30px;font-size:11.5px">Load Sample</button>
          </div>
        ` : creatorMode === 'gmaps' ? `
          <p>Paste a <strong>Google Maps Directions URL</strong> or upload a <strong>Google Maps Timeline JSON</strong> file to build an interactive map route.</p>
          <input id="tc-gm-title" class="studio-input" type="text" placeholder="Trip title (optional)" />
          <input id="tc-gm-url" class="studio-input" placeholder="https://www.google.com/maps/dir/Boston,+MA/Portland,+ME/Bar+Harbor,+ME" type="url" />
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <button id="tc-gm-go" class="btn-pill btn-pill-primary" type="button">Import Maps Route</button>
            <label class="btn-pill btn-pill-secondary" style="cursor:pointer;display:inline-flex;align-items:center">
              Upload Timeline .JSON
              <input id="tc-gm-file" type="file" accept=".json,application/json" class="sr-only" />
            </label>
          </div>
        ` : creatorMode === 'photos' ? `
          <p>Drop or select multiple JPEG photos taken on a trip. Reads EXIF capture date &amp; GPS coordinates locally, clusters stops, infers 🚶/🚗/✈️ modes, and attaches thumbnails automatically!</p>
          <input id="tc-exif-title" class="studio-input" type="text" placeholder="Trip title (e.g. Summer Vacation 2025)" />
          <input id="tc-exif-files" class="studio-input" type="file" accept="image/jpeg,image/*" multiple />
        ` : creatorMode === 'calendar' ? `
          <p>Drop an Apple / Google Calendar <code>.ics</code> export containing flight or hotel locations — or import travel events directly from your connected Google Calendar.</p>
          <input id="tc-ics-title" class="studio-input" type="text" placeholder="Trip title (optional)" />
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <input id="tc-ics-file" class="studio-input" style="flex:1" type="file" accept=".ics,text/calendar" />
            ${onOpenGoogleCalendarImport ? '<button id="tc-gcal-btn" class="btn-pill btn-pill-secondary" type="button">Import from Google Calendar</button>' : ''}
          </div>
        ` : `
          <p>Automatically plot guests flying or driving from their latest recorded hometowns to any Family Event!</p>
          ${eventsCatalog.length > 0 ? `
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <select id="tc-evt-sel" class="studio-input" style="flex:1">
                ${eventsCatalog.map((ev, i) => `<option value="${i}">${esc(ev.title)} (${esc(ev.location || 'TBD')})</option>`).join('')}
              </select>
              <button id="tc-evt-go" class="btn-pill btn-pill-primary" type="button">Build Convergence Map</button>
            </div>
          ` : '<p style="font-size:12px;color:var(--ink-muted)">Create an event under Explore → Family Events first, or use the Itinerary tab.</p>'}
        `}
      </div>
    ` : '';

    const taggedIds = Array.isArray(trip?.participants) ? trip.participants : [];
    const autoConvBtnHtml = (trip && !isLife)
      ? (trip._autoConvergence && hasConvHomes
          ? `<button type="button" id="trip-auto-conv-btn" class="trip-opt-toggle active" title="Hometown fly-in paths are auto-synced from tagged travelers' recorded residences. Click to turn off.">🛫 Hometown Fly-In (${trip.convergenceHomes.length}) ✓</button>`
          : (hasConvHomes
              ? (!tree?.meta?.isDemo && taggedIds.length > 0
                  ? `<button type="button" id="trip-auto-conv-btn" class="trip-opt-toggle" title="Rebuild convergence fly-in paths from the tagged travelers' recorded residences in your tree">🛫 Sync Fly-In from Tagged</button>`
                  : '')
              : `<button type="button" id="trip-auto-conv-btn" class="trip-opt-toggle" title="Automatically plot tagged travelers flying or driving from their recorded hometowns in the tree to Stop 1">🛫 Auto-Add Hometown Fly-In</button>`))
      : '';

    const taggedHtml = trip ? `
      <div class="util-card" style="padding:8px 11px;margin-top:2px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <span style="font-size:11.5px;font-weight:700;color:var(--ink-secondary)">👥 Tagged Family Travelers (${taggedIds.length})</span>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;min-width:210px;flex:1;justify-content:flex-end">
            ${autoConvBtnHtml}
            <select id="trip-tag-person" class="studio-input" style="max-width:230px;padding:4px 8px;font-size:12px">
              <option value="">+ Tag family traveler…</option>
            </select>
          </div>
        </div>
        <div class="rel-chips" style="margin-top:6px">
          ${taggedIds.map(pid => {
            const p = tree.individuals.get(pid);
            const nm = p ? displayName(p, maskLiving) : pid;
            return `<span class="rel-chip">${esc(nm)} <button type="button" data-untag-pid="${esc(pid)}" style="border:none;background:none;color:inherit;cursor:pointer;padding:0 0 0 4px;font-weight:700" title="Remove traveler tag">×</button></span>`;
          }).join('') || '<span style="font-size:11.5px;color:var(--ink-muted)">Tag family members so this journey appears on their profiles and auto-plots hometown fly-in paths to Stop 1.</span>'}
        </div>
      </div>
    ` : '';

    const hasKeystonePhoto = Boolean(trip?.keystonePhoto && safeImg(trip.keystonePhoto.previewUrl || trip.keystonePhoto.photoUrl || trip.keystonePhoto.path || ''));

    const optionsBarHtml = trip ? `
      <div class="trip-options-bar ${mobileOptsOpen ? 'is-mobile-open' : ''}" id="trip-options-bar" role="toolbar" aria-label="Journey animation and photo options">
        <div class="trip-opt-group" role="group" aria-label="Map photo density">
          <span class="trip-opt-label">📷 Density${totalTripPhotos ? ` (${totalTripPhotos})` : ''}</span>
          <div class="trip-opt-seg">
            <button type="button" class="trip-opt-btn ${photoDensity === 'all' ? 'active' : ''}" data-pdensity="all" title="Show photos at every stop and along the route">All + Route</button>
            <button type="button" class="trip-opt-btn ${photoDensity === 'stops' ? 'active' : ''}" data-pdensity="stops" title="Show photo badges at stops">Stops</button>
            <button type="button" class="trip-opt-btn ${photoDensity === 'active' ? 'active' : ''}" data-pdensity="active" title="Show photo on active stop & passing waypoints">Active</button>
            <button type="button" class="trip-opt-btn ${photoDensity === 'off' ? 'active' : ''}" data-pdensity="off" title="Hide map photo pins (keep stop gallery below)">Off</button>
          </div>
        </div>
        <div class="trip-opt-group" role="group" aria-label="Pictures per stop">
          <span class="trip-opt-label">🖼️ Per Stop</span>
          <div class="trip-opt-seg">
            <button type="button" class="trip-opt-btn ${photosPerStop === 1 ? 'active' : ''}" data-pperstop="1" title="Show at most 1 picture per stop">1</button>
            <button type="button" class="trip-opt-btn ${photosPerStop === 2 ? 'active' : ''}" data-pperstop="2" title="Show up to 2 pictures per stop">2</button>
            <button type="button" class="trip-opt-btn ${photosPerStop === 3 ? 'active' : ''}" data-pperstop="3" title="Show up to 3 pictures per stop">3</button>
            <button type="button" class="trip-opt-btn ${photosPerStop === 'all' ? 'active' : ''}" data-pperstop="all" title="Show all pictures attached to each stop">All</button>
          </div>
        </div>
        <div class="trip-opt-group" role="group" aria-label="Photo viewing pause duration">
          <span class="trip-opt-label">⏱️ Pause</span>
          <div class="trip-opt-seg">
            <button type="button" class="trip-opt-btn ${photoPauseMs === 0 ? 'active' : ''}" data-ppause="0" title="Do not pause on photos during animation">Off</button>
            <button type="button" class="trip-opt-btn ${photoPauseMs === 500 ? 'active' : ''}" data-ppause="500" title="Pause 0.5 seconds to view each photo">0.5s</button>
            <button type="button" class="trip-opt-btn ${photoPauseMs === 1000 ? 'active' : ''}" data-ppause="1000" title="Pause 1 second to view each photo">1s</button>
            <button type="button" class="trip-opt-btn ${photoPauseMs === 2000 ? 'active' : ''}" data-ppause="2000" title="Pause 2 seconds to view each photo">2s</button>
            <button type="button" class="trip-opt-btn ${photoPauseMs === 3000 ? 'active' : ''}" data-ppause="3000" title="Pause 3 seconds to view each photo">3s</button>
          </div>
        </div>
        ${!isME ? `
          <div class="trip-opt-group" role="group" aria-label="Camera tracking style">
            <span class="trip-opt-label">🎬 Motion</span>
            <div class="trip-opt-seg">
              <button type="button" class="trip-opt-btn ${cameraMode === 'follow' ? 'active' : ''}" data-cammode="follow" title="Smoothly glide with the vehicle without zoom-out/zoom-in jumps">🚗 Track</button>
              <button type="button" class="trip-opt-btn ${cameraMode === 'steady' ? 'active' : ''}" data-cammode="steady" title="Keep the map steady while the vehicle moves along the route">🗺️ Steady</button>
              <button type="button" class="trip-opt-btn ${cameraMode === 'fly' ? 'active' : ''}" data-cammode="fly" title="Classic camera swoop between stops">🦅 Swoop</button>
            </div>
          </div>
        ` : ''}
        <div class="trip-opt-group" role="group" aria-label="Keystone, photo mixing, and convergence options">
          ${totalTripPhotos >= 2 ? `
            <button type="button" id="trip-opt-mix-photos" class="trip-opt-toggle ${mixSeed > 0 ? 'active' : ''}" title="Rotate and mix featured photos across stops while keeping photos of you and your active family tree prioritized">🔀 Mix Photos</button>
          ` : ''}
          ${hasConvHomes ? `
            <button type="button" id="trip-opt-conv-intro" class="trip-opt-toggle ${playConvergenceIntro ? 'active' : ''}" title="Start Play with everyone traveling from their homes and converging at Stop 1">🛫 Fly-In Intro</button>
            <button type="button" id="trip-opt-conv-lines" class="trip-opt-toggle ${showConvergence ? 'active' : ''}" title="Show hometown origin pins and convergence flight paths">🏠 Origins (${trip.convergenceHomes.length})</button>
          ` : ''}
          ${(!hasKeystonePhoto && !isDemoTree) ? `
            <label class="trip-opt-toggle" style="cursor:pointer" title="Upload an optional centerpiece keystone photo for this journey">
              🌟 + Keystone Photo
              <input type="file" accept="image/*" class="sr-only" data-upload-keystone-photo="1" />
            </label>
          ` : ''}
        </div>
      </div>
    ` : '';

    const viewerHtml = trip ? `
      ${optionsBarHtml}
      <div class="trip-replay-layout">
        <div class="trip-stage-col">
          <div id="trip-map-wrap" class="trip-map-wrap">
            ${buildMapSvg(trip, activeStop, showConvergence, photoCtxOpts({ photoDensity, photosPerStop }))}
          </div>

          <div class="trip-playback-dock" role="region" aria-label="Journey playback controls">
            <div class="trip-playback-controls">
              <button id="trip-prev" class="btn-pill btn-pill-secondary trip-dock-btn" type="button" ${activeStop === 0 ? 'disabled' : ''} title="Previous stop" aria-label="Previous stop">←</button>
              <button id="trip-play" class="btn-pill btn-pill-primary trip-dock-play" type="button">${playing ? '⏸ Pause' : '▶ Play'}</button>
              <button id="trip-next" class="btn-pill btn-pill-secondary trip-dock-btn" type="button" ${activeStop >= trip.stops.length - 1 ? 'disabled' : ''} title="Drive/fly vehicle to next stop" aria-label="Next stop">→</button>
              <button id="trip-speed" class="btn-pill btn-pill-secondary trip-dock-btn" type="button" title="Cycle playback speed (0.75× / 1× / 2×)">${speedMult}×</button>
            </div>
            <div class="trip-scrubber-row" aria-label="Trip stops">
              ${hasConvHomes ? `<button id="trip-converge-pill" class="trip-pill trip-pill-converge ${convergingNow ? 'active' : ''}" type="button" title="Replay everyone traveling from their homes and converging at Stop 1">🛫 Converge</button>` : ''}
              ${trip.stops.map((st, idx) => {
                const hasPh = (st.photos || []).some(p => Boolean(safeImg(p?.previewUrl || p?.photoUrl || p?.path || '')));
                return `<button class="trip-pill ${!convergingNow && idx === activeStop ? 'active' : !convergingNow && idx < activeStop ? 'done' : ''}" data-stop-idx="${idx}" type="button" title="${esc(st.title)}">${isLife ? (st.mode?.emoji || '📍') : (st.mode?.emoji || '•')} ${idx + 1}${hasPh ? ' 📷' : ''}</button>`;
              }).join('')}
            </div>
          </div>
        </div>

        <div class="trip-detail-col">
          <div id="trip-keystone-slot">${buildKeystoneCardHtml(trip, { isDemo: isDemoTree })}</div>
          <div id="trip-story-slot">${buildStoryCardHtml(stop, trip, activeStop, photoCtxOpts({
            photosPerStop,
            expanded: expandedStopIdxs.has(activeStop),
            isDemo: isDemoTree,
          }))}</div>
          ${taggedHtml}

          <div class="trip-footer-bar">
            ${!isDemoTree ? `<details class="trip-add-details" style="flex:1;min-width:220px">
              <summary>+ Add a custom memory or travel stop to this trip</summary>
              <div class="trip-add-form">
                <div class="kinship-grid">
                  <input id="ts-title" class="studio-input" type="text" placeholder="Place name (e.g. Denver, CO or Rome, Italy)" />
                  <input id="ts-date" class="studio-input" type="text" placeholder="Date (e.g. 2025-07-04)" />
                </div>
                <div class="kinship-grid">
                  <select id="ts-mode" class="studio-input">
                    <option value="auto|Auto-Detect|🧭">🧭 Auto-Detect from Distance</option>
                    <option value="walk|On Foot|🚶">🚶 On Foot / Hike</option>
                    <option value="drive|Road Trip|🚗">🚗 Road Trip</option>
                    <option value="flight|Flight|✈️">✈️ Flight</option>
                    <option value="train|By Train|🚂">🚂 By Train</option>
                    <option value="boat|By Boat|⛵">⛵ By Boat / Ferry</option>
                    <option value="stay|Stay|🏨">🏨 Stay / Lodging</option>
                    <option value="pony|By Pony|🐴">🐴 By Pony</option>
                  </select>
                  <input id="ts-highlight" class="studio-input" type="text" placeholder="Short highlight / memory…" />
                </div>
                <button id="ts-add-btn" class="btn-pill btn-pill-primary" type="button">Add Stop to Replay</button>
              </div>
            </details>` : '<div></div>'}
            ${(registry && !isDemoTree) ? `<button id="trip-save-draft" class="btn-pill btn-pill-secondary" type="button" title="Save this trip, keystone photo, and stop photos into your Vault Draft Basket (trips/*.json)">💾 Save Trip to Vault</button>` : ''}
          </div>
        </div>
      </div>
      <div id="trip-lightbox-slot"></div>
    ` : '<p style="color:var(--ink-secondary)">Use the auto-generator above to turn travel emails, Google Maps routes, GPS photos, calendars, or a 1-line itinerary into an animated trip!</p>';

    container.innerHTML = `
      <div class="trip-topbar">
        <div class="trip-topbar-main">
          ${tripSelectHtml}
        </div>
        <div class="trip-controls">
          ${trip ? `<button id="trip-toggle-mobile-opts" class="btn-pill btn-pill-secondary trip-mobile-opts-btn ${mobileOptsOpen ? 'is-open' : ''}" type="button" aria-expanded="${mobileOptsOpen ? 'true' : 'false'}" aria-controls="trip-options-bar" title="Toggle journey photo and motion options">🎛️ <span class="trip-mobile-opts-summary">${esc(formatMobileOptionsSummary())}</span></button>` : ''}
          <button id="trip-toggle-creator" class="btn-pill ${showCreator ? 'btn-pill-primary' : 'btn-pill-secondary'}" type="button">✨ <span class="trip-creator-btn-full">New / Import Trip</span><span class="trip-creator-btn-short">New</span></button>
        </div>
      </div>
      ${creatorHtml}
      ${viewerHtml}
    `;

    wireSvgInteractivePins(container.querySelector('#trip-map-wrap'));
    hydratePrivateMedia?.(container);
    if (trip) {
      mountRealWorldTripMap(trip);
      if (typeof resolvePrivateMediaUrl === 'function') {
        const hydratingTrip = trip;
        hydrateTripPrivatePhotos(hydratingTrip, resolvePrivateMediaUrl).then((updated) => {
          if (!updated || !container.isConnected || trips[selectedTripIdx] !== hydratingTrip) return;
          if (activeTripMap) activeTripMap.refreshPhotos?.();
          else renderSvgFrame(null);
          syncControlsAndStory(false);
          if (lightboxState) renderLightboxOverlay();
        }).catch(() => {});
      }
    }

    // Searchable Family Traveler Tagger + Automatic Hometown Convergence Sync
    const tagSel = container.querySelector('#trip-tag-person');
    if (tagSel && trip && tree?.list?.length) {
      enhancePersonSelect(tagSel, tree.list, {
        placeholder: '+ Tag family traveler…',
        allowClear: true,
        onSelect: (pid) => {
          if (!pid) return;
          trip.participants = Array.from(new Set([...(trip.participants || []), pid]));
          const prevOriginCount = trip.convergenceHomes?.length || 0;
          if (!isLife && !trip._optOutAutoConv && (!prevOriginCount || trip._autoConvergence)) {
            const syncRes = syncTripConvergenceFromParticipants(tree, trip, { maskLiving, force: true });
            if (syncRes.homes.length > 0) {
              showConvergence = true;
              playConvergenceIntro = true;
            }
          }
          draw();
          const p = tree.individuals.get(pid);
          const nm = p ? displayName(p, maskLiving) : pid;
          const nextOriginCount = trip.convergenceHomes?.length || 0;
          if (nextOriginCount > prevOriginCount && trip._autoConvergence) {
            showToast(`Tagged ${nm} — ${nextOriginCount} hometown ${nextOriginCount === 1 ? 'origin' : 'origins'} converging on ${trip.stops[0]?.title || 'Stop 1'}!`);
          } else {
            showToast(`Tagged ${nm} on "${trip.title}"!`);
          }
        },
      });
    }
    container.querySelectorAll('[data-untag-pid]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!trip) return;
        trip.participants = (trip.participants || []).filter(id => id !== btn.dataset.untagPid);
        if (!isLife && !trip._optOutAutoConv && trip._autoConvergence) {
          syncTripConvergenceFromParticipants(tree, trip, { maskLiving, force: true });
        }
        draw();
      });
    });
    container.querySelector('#trip-auto-conv-btn')?.addEventListener('click', () => {
      if (!trip) return;
      if (trip._autoConvergence && trip.convergenceHomes?.length > 0) {
        trip._optOutAutoConv = true;
        trip._autoConvergence = false;
        trip.convergenceHomes = [];
        draw();
        showToast('Turned off automatic hometown fly-in for this trip.');
        return;
      }
      trip._optOutAutoConv = false;
      const syncRes = syncTripConvergenceFromParticipants(tree, trip, { maskLiving, force: true });
      if (syncRes.homes.length > 0) {
        showConvergence = true;
        playConvergenceIntro = true;
        activeStop = 0;
        draw();
        showToast(`Added hometown fly-in from ${syncRes.homes.length} ${syncRes.homes.length === 1 ? 'city' : 'cities'} → ${trip.stops[0]?.title || 'Stop 1'}!`);
      } else if (!trip.participants?.length) {
        showToast('Tag one or more family travelers first so the map can look up their hometowns in your tree.');
      } else if (syncRes.skippedLocalCount > 0) {
        showToast(`Tagged travelers already live near ${trip.stops[0]?.title || 'Stop 1'} — tag out-of-town relatives to add fly-in paths!`);
      } else {
        showToast('Add a Residence or Birthplace city on the tagged travelers’ profiles so their hometowns can be mapped.');
      }
    });

    // Keystone Photo Showcase delegated handlers (View lightbox, Inline caption edit, Upload, Clear)
    const keystoneSlotEl = container.querySelector('#trip-keystone-slot');
    keystoneSlotEl?.addEventListener('click', e => {
      const openKp = e.target.closest('[data-open-keystone-photo]');
      if (openKp && trip?.keystonePhoto) {
        openPhotoInLightbox(trip.keystonePhoto, -1);
        return;
      }
      const editKp = e.target.closest('[data-edit-keystone-caption]');
      if (editKp && trip?.keystonePhoto && !isDemoTree) {
        const metaEl = container.querySelector('#trip-keystone-card .trip-keystone-meta');
        if (!metaEl || metaEl.querySelector('#trip-kp-caption-inp')) return;
        const curCap = trip.keystonePhoto.caption || trip.keystonePhoto.title || '';
        const curBadge = trip.keystonePhoto.badge || 'Journey Keystone';
        metaEl.innerHTML = `
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            <input id="trip-kp-badge-inp" class="studio-input" type="text" value="${esc(curBadge)}" placeholder="Label (e.g. Wedding Keystone)" style="max-width:170px;height:30px;font-size:11.5px;padding:3px 8px" />
            <input id="trip-kp-caption-inp" class="studio-input" type="text" value="${esc(curCap)}" placeholder="Keystone caption…" style="flex:1;min-width:180px;height:30px;font-size:12px;padding:3px 8px" />
            <button type="button" class="btn-pill btn-pill-primary" id="trip-kp-caption-save" style="height:28px;font-size:11.5px;padding:0 10px">Save</button>
          </div>
        `;
        const capInp = metaEl.querySelector('#trip-kp-caption-inp');
        capInp?.focus();
        const commitKpEdit = () => {
          const nextBadge = (metaEl.querySelector('#trip-kp-badge-inp')?.value || '').trim() || 'Journey Keystone';
          const nextCap = (capInp?.value || '').trim() || curCap || trip.title;
          trip.keystonePhoto.badge = nextBadge;
          trip.keystonePhoto.caption = nextCap;
          syncControlsAndStory(false);
          showToast('Updated keystone photo caption.');
        };
        metaEl.querySelector('#trip-kp-caption-save')?.addEventListener('click', commitKpEdit);
        capInp?.addEventListener('keydown', ev => {
          if (ev.key === 'Enter') { ev.preventDefault(); commitKpEdit(); }
          if (ev.key === 'Escape') { ev.preventDefault(); syncControlsAndStory(false); }
        });
        return;
      }
      const clearKp = e.target.closest('[data-clear-keystone-photo]');
      if (clearKp && trip && !isDemoTree) {
        delete trip.keystonePhoto;
        draw();
        showToast('Cleared keystone photo from this journey.');
      }
    });

    const onKeystoneFileSelected = async e => {
      const kpInp = e.target.closest('[data-upload-keystone-photo]');
      if (!kpInp || !trip || isDemoTree) return;
      const f = kpInp.files?.[0];
      if (!f) return;
      showToast('Preparing keystone photo…');
      let exif = null;
      try {
        const buf = await f.arrayBuffer();
        exif = parseExifFromJpegBuffer(new Uint8Array(buf));
      } catch {}
      const previewUrl = await resizeImageFileToDataUrl(f, 960, 0.86);
      const cleanTitle = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      trip.keystonePhoto = {
        id: `kp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        badge: trip.keystonePhoto?.badge || 'Journey Keystone',
        fileName: f.name,
        caption: trip.keystonePhoto?.caption || cleanTitle || trip.title,
        dateTaken: exif?.dateTaken || '',
        previewUrl,
      };
      draw();
      showToast(`Set keystone photo for "${trip.title}"!`);
    };
    keystoneSlotEl?.addEventListener('change', onKeystoneFileSelected);
    container.querySelector('.trip-options-bar')?.addEventListener('change', onKeystoneFileSelected);

    // Story Card delegated handlers: Open photo lightbox, Toggle along-the-way, Promote to Keystone, Expand photos, Add photo, Remove stop
    const storySlot = container.querySelector('#trip-story-slot');
    storySlot?.addEventListener('click', e => {
      const openBtn = e.target.closest('[data-open-stop-photo]');
      if (openBtn && trip) {
        const pIdx = parseInt(openBtn.dataset.openStopPhoto, 10);
        const curStop = trip.stops?.[activeStop];
        const ph = curStop?.photos?.[pIdx];
        if (ph) openPhotoInLightbox(ph, activeStop);
        return;
      }

      const expandBtn = e.target.closest('[data-expand-stop-photos]');
      if (expandBtn && trip) {
        expandedStopIdxs.add(activeStop);
        syncControlsAndStory(false);
        return;
      }

      const keystoneBtn = e.target.closest('[data-set-keystone-photo]');
      if (keystoneBtn && trip && !isDemoTree) {
        const pIdx = parseInt(keystoneBtn.dataset.setKeystonePhoto, 10);
        const curStop = trip.stops?.[activeStop];
        const ph = curStop?.photos?.[pIdx];
        if (ph) {
          const phSrc = safeImg(ph.previewUrl || ph.photoUrl || ph.path || '');
          const kpSrc = trip.keystonePhoto ? safeImg(trip.keystonePhoto.previewUrl || trip.keystonePhoto.photoUrl || trip.keystonePhoto.path || '') : '';
          const alreadyKp = Boolean(trip.keystonePhoto && (
            (ph.id && trip.keystonePhoto.id === ph.id)
            || (ph.path && trip.keystonePhoto.path === ph.path)
            || (phSrc && kpSrc === phSrc)
          ));
          if (alreadyKp) {
            delete trip.keystonePhoto;
            draw();
            showToast('Cleared keystone photo.');
          } else {
            trip.keystonePhoto = {
              id: ph.id || `kp_${Date.now()}`,
              badge: trip.keystonePhoto?.badge || 'Journey Keystone',
              caption: ph.caption || ph.title || curStop?.title || trip.title,
              dateTaken: ph.dateTaken || curStop?.date || '',
              location: curStop?.title || '',
              stopIdx: activeStop,
              ...(ph.path ? { path: ph.path } : {}),
              ...(ph.previewUrl ? { previewUrl: ph.previewUrl } : {}),
              ...(ph.photoUrl ? { photoUrl: ph.photoUrl } : {}),
            };
            draw();
            showToast(`Featured "${trip.keystonePhoto.caption}" as the journey keystone photo!`);
          }
        }
        return;
      }

      const wayBtn = e.target.closest('[data-toggle-way-photo]');
      if (wayBtn && trip && activeStop > 0 && !isDemoTree) {
        const pIdx = parseInt(wayBtn.dataset.toggleWayPhoto, 10);
        const curStop = trip.stops?.[activeStop];
        const ph = curStop?.photos?.[pIdx];
        if (ph) {
          const currentlyWay = ph.alongWay === true || typeof ph.routeProgress === 'number';
          if (currentlyWay) {
            ph.alongWay = false;
            delete ph.routeProgress;
          } else {
            ph.alongWay = true;
          }
          activeTripMap?.setOptions?.({ photosMutated: true });
          syncControlsAndStory(false);
          if (!activeTripMap) renderSvgFrame(null);
          showToast(ph.alongWay ? 'Placed photo along the route leading to this stop!' : 'Anchored photo at the stop.');
        }
        return;
      }

      const rmBtn = e.target.closest('[data-remove-stop-idx]');
      if (!rmBtn || !trip || isDemoTree || trip.stops.length <= 1) return;
      const idx = parseInt(rmBtn.dataset.removeStopIdx, 10);
      const removed = trip.stops.splice(idx, 1)[0];
      activeStop = Math.max(0, Math.min(activeStop, trip.stops.length - 1));
      if (trip.mapTheme !== 'middle-earth') trip.geoBounds = computeGeoBounds(trip.stops);
      draw();
      showToast(`Removed "${removed?.title || 'stop'}" from this journey.`);
    });

    storySlot?.addEventListener('change', async e => {
      const fileInp = e.target.closest('[data-add-stop-photos]');
      if (!fileInp || !trip || isDemoTree) return;
      const sIdx = parseInt(fileInp.dataset.addStopPhotos, 10);
      const targetStop = trip.stops?.[sIdx];
      const files = Array.from(fileInp.files || []).slice(0, 12);
      if (!targetStop || !files.length) return;
      showToast(`Adding ${files.length} photo(s) to "${targetStop.title}"…`);
      targetStop.photos = Array.isArray(targetStop.photos) ? targetStop.photos : [];
      for (const f of files) {
        let exif = null;
        try {
          const buf = await f.arrayBuffer();
          exif = parseExifFromJpegBuffer(new Uint8Array(buf));
        } catch {}
        const previewUrl = await resizeImageFileToDataUrl(f, 720, 0.84);
        const cleanTitle = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
        targetStop.photos.push({
          id: `ph_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          fileName: f.name,
          caption: cleanTitle,
          dateTaken: exif?.dateTaken || targetStop.date || '',
          ...(typeof exif?.lat === 'number' && typeof exif?.lng === 'number' ? { lat: exif.lat, lng: exif.lng } : {}),
          previewUrl,
        });
      }
      activeTripMap?.setOptions?.({ photosMutated: true });
      syncControlsAndStory(false);
      if (!activeTripMap) renderSvgFrame(null);
      // Update 📷 badge on scrubber pill
      const pill = container.querySelector(`.trip-scrubber-row [data-stop-idx="${sIdx}"]`);
      if (pill && !pill.textContent.includes('📷')) pill.textContent += ' 📷';
      showToast(`Added ${files.length} photo(s) to "${targetStop.title}"!`);
    });

    // Journey options bar handlers (Photo Density, Per-Stop Limit, Photo Pause, Motion Mode, Convergence)
    container.querySelectorAll('[data-pdensity]').forEach(btn => {
      btn.addEventListener('click', () => {
        photoDensity = btn.dataset.pdensity;
        syncTripPlaybackOptions(trip);
        activeTripMap?.setOptions?.({ photoDensity });
        syncControlsAndStory(false);
        if (!activeTripMap) renderSvgFrame(null);
      });
    });
    container.querySelectorAll('[data-pperstop]').forEach(btn => {
      btn.addEventListener('click', () => {
        photosPerStop = normalizePhotosPerStop(btn.dataset.pperstop, 3);
        expandedStopIdxs.clear();
        syncTripPlaybackOptions(trip);
        activeTripMap?.setOptions?.({ photosPerStop });
        syncControlsAndStory(false);
        if (!activeTripMap) renderSvgFrame(null);
      });
    });
    container.querySelectorAll('[data-ppause]').forEach(btn => {
      btn.addEventListener('click', () => {
        photoPauseMs = normalizePhotoPauseMs(btn.dataset.ppause, 1000);
        syncTripPlaybackOptions(trip);
        activeTripMap?.setOptions?.({ photoPauseMs });
        syncControlsAndStory(false);
      });
    });
    container.querySelectorAll('[data-cammode]').forEach(btn => {
      btn.addEventListener('click', () => {
        cameraMode = btn.dataset.cammode;
        activeTripMap?.setOptions?.({ cameraMode });
        syncControlsAndStory(cameraMode !== 'steady');
      });
    });
    container.querySelector('#trip-opt-mix-photos')?.addEventListener('click', () => {
      mixSeed += 1;
      expandedStopIdxs.clear();
      activeTripMap?.setOptions?.({ mixSeed });
      syncControlsAndStory(false);
      if (!activeTripMap) renderSvgFrame(null);
      showToast('Mixed journey photos — keeping you & your active family tree first!');
    });
    container.querySelector('#trip-opt-conv-intro')?.addEventListener('click', () => {
      playConvergenceIntro = !playConvergenceIntro;
      syncControlsAndStory(false);
    });
    container.querySelector('#trip-opt-conv-lines')?.addEventListener('click', () => {
      showConvergence = !showConvergence;
      activeTripMap?.setOptions?.({ showConvergence });
      syncControlsAndStory(false);
      if (!activeTripMap) renderSvgFrame(null);
    });
    container.querySelector('#trip-converge-pill')?.addEventListener('click', () => {
      if (!showConvergence) {
        showConvergence = true;
        activeTripMap?.setOptions?.({ showConvergence: true });
      }
      startSequencedPlayback({ forceConvergenceOnly: true });
    });

    // Topbar controls
    container.querySelector('#trip-toggle-mobile-opts')?.addEventListener('click', (e) => {
      mobileOptsOpen = !mobileOptsOpen;
      const bar = container.querySelector('#trip-options-bar');
      bar?.classList.toggle('is-mobile-open', mobileOptsOpen);
      const btn = e.currentTarget;
      btn?.classList.toggle('is-open', mobileOptsOpen);
      btn?.setAttribute('aria-expanded', mobileOptsOpen ? 'true' : 'false');
      requestAnimationFrame(() => activeTripMap?.resize?.());
    });
    container.querySelector('#trip-toggle-creator')?.addEventListener('click', () => {
      showCreator = !showCreator;
      draw();
    });
    container.querySelector('#tc-close')?.addEventListener('click', () => {
      showCreator = false;
      draw();
    });
    container.querySelectorAll('[data-cmode]').forEach(btn => {
      btn.addEventListener('click', () => { creatorMode = btn.dataset.cmode; draw(); });
    });

    // Touch swipe left/right on the story card to step stops on mobile (without interfering with horizontal photo strips)
    if (storySlot && trip && trip.stops?.length > 1) {
      let cardSwipeX = 0;
      let cardSwipeY = 0;
      let cardSwipeIgnore = false;
      storySlot.addEventListener('touchstart', (e) => {
        const t = e.changedTouches?.[0];
        if (!t) return;
        cardSwipeIgnore = Boolean(e.target?.closest?.('.trip-photo-strip, button, input, select, label, a'));
        cardSwipeX = t.clientX;
        cardSwipeY = t.clientY;
      }, { passive: true });
      storySlot.addEventListener('touchend', (e) => {
        if (cardSwipeIgnore) return;
        const t = e.changedTouches?.[0];
        if (!t) return;
        const dx = t.clientX - cardSwipeX;
        const dy = t.clientY - cardSwipeY;
        if (Math.abs(dx) >= 56 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          if (dx < 0 && activeStop < trip.stops.length - 1) {
            stepSingleLegForward();
          } else if (dx > 0 && activeStop > 0) {
            stopPlayback();
            activeStop = Math.max(0, activeStop - 1);
            syncControlsAndStory(true);
          }
        }
      }, { passive: true });
    }

    // Generator 1: Itinerary Prompt
    container.querySelector('#tc-sample-us')?.addEventListener('click', () => {
      container.querySelector('#tc-itin-title').value = 'Southwest Family Road Trip';
      container.querySelector('#tc-itin-text').value = 'Denver, CO (Jun 10): Depart home -> Moab, UT (Jun 12): Arches National Park sunset -> Bryce Canyon, UT (Jun 14): Hoodoo trail hike -> San Francisco, CA (Jun 17): Golden Gate & family dinner';
    });
    container.querySelector('#tc-sample-world')?.addEventListener('click', () => {
      container.querySelector('#tc-itin-title').value = 'Heritage Voyage: Ireland to Chicago';
      container.querySelector('#tc-itin-text').value = 'Cork, Ireland (1884): Ancestral home -> Dublin, Ireland (1885): Departure port -> New York, NY (1885): Arrival -> Chicago, IL (1887): Settled in Midwest -> Denver, CO (2024): Modern family gathering';
    });
    container.querySelector('#tc-itin-go')?.addEventListener('click', () => {
      const txt = container.querySelector('#tc-itin-text')?.value || '';
      const title = container.querySelector('#tc-itin-title')?.value || '';
      const built = buildTripFromItineraryText(txt, { title, participantIds: rootId ? [rootId] : [] });
      if (!built || built.stops.length < 2) {
        showToast('Enter at least 2 recognizable cities or states separated by "->".');
        return;
      }
      built.kind = 'trip';
      built.showTransport = true;
      activateNewTrip(built);
      showToast(`Generated "${built.title}" (${built.stops.length} stops, ~${built.totalMiles.toLocaleString()} mi)!`);
    });

    // Generator 2: Travel Email Confirmations
    container.querySelector('#tc-email-sample')?.addEventListener('click', () => {
      container.querySelector('#tc-email-title').value = 'Summer Family Vacation';
      container.querySelector('#tc-email-text').value = 'Jul 10, 2026 · Flight UA 412 DEN -> MCO\nJul 10, 2026 · Hotel Check-in Orlando, Florida\nJul 14, 2026 · Rental car drive to St. Augustine, Florida\nJul 18, 2026 · Flight UA 815 MCO -> DEN';
    });
    container.querySelector('#tc-email-go')?.addEventListener('click', () => {
      const txt = container.querySelector('#tc-email-text')?.value || '';
      const title = container.querySelector('#tc-email-title')?.value || '';
      const built = buildTripFromEmailText(txt, { title, participantIds: rootId ? [rootId] : [] });
      if (!built || built.stops.length < 2) {
        showToast('Paste flight legs (e.g. DEN -> MCO), train, or hotel confirmation lines with cities.');
        return;
      }
      activateNewTrip(built);
      showToast(`Parsed ${built.stops.length} stops from email confirmations (~${built.totalMiles.toLocaleString()} mi)!`);
    });

    // Generator 3: Google Maps Directions URL or Timeline JSON
    container.querySelector('#tc-gm-go')?.addEventListener('click', () => {
      const url = container.querySelector('#tc-gm-url')?.value || '';
      const title = container.querySelector('#tc-gm-title')?.value || '';
      const built = buildTripFromGoogleMapsInput(url, { title, participantIds: rootId ? [rootId] : [] });
      if (!built || built.stops.length < 2) {
        showToast('Paste a Google Maps Directions URL containing at least 2 stops (e.g. /maps/dir/Denver,+CO/Moab,+UT).');
        return;
      }
      activateNewTrip(built);
      showToast(`Imported ${built.stops.length} Google Maps route stops (~${built.totalMiles.toLocaleString()} mi)!`);
    });
    container.querySelector('#tc-gm-file')?.addEventListener('change', async e => {
      const f = e.target.files?.[0];
      if (!f) return;
      const txt = await f.text();
      const title = container.querySelector('#tc-gm-title')?.value || f.name.replace(/\.json$/i, '');
      const built = buildTripFromGoogleMapsInput(txt, { title, participantIds: rootId ? [rootId] : [] });
      if (!built) {
        showToast('No Google Maps Timeline visits or travel segments found in that JSON file.');
        return;
      }
      activateNewTrip(built);
      showToast(`Imported ${built.stops.length} stops from Google Maps Timeline!`);
    });

    // Generator 4: EXIF GPS Photos
    container.querySelector('#tc-exif-files')?.addEventListener('change', async e => {
      const files = Array.from(e.target.files || []).slice(0, 30);
      if (files.length === 0) return;
      showToast(`Reading EXIF GPS from ${files.length} photo(s) locally…`);
      const items = [];
      for (const f of files) {
        const buf = await f.arrayBuffer();
        const exif = parseExifFromJpegBuffer(new Uint8Array(buf));
        const previewUrl = await resizeImageFileToDataUrl(f, 720, 0.84);
        items.push({ fileName: f.name, exif, previewUrl });
      }
      const title = container.querySelector('#tc-exif-title')?.value || '';
      const built = buildTripFromExifPhotos(items, { title, participantIds: rootId ? [rootId] : [] });
      if (!built) {
        showToast('None of those photos contained EXIF GPS coordinates.');
        return;
      }
      built.kind = 'trip';
      built.showTransport = true;
      activateNewTrip(built);
      showToast(`Auto-generated ${built.stops.length} stops from ${files.length} geotagged photo(s)!`);
    });

    // Generator 5: Calendar .ics or Google Calendar
    container.querySelector('#tc-ics-file')?.addEventListener('change', async e => {
      const f = e.target.files?.[0];
      if (!f) return;
      const txt = await f.text();
      const title = container.querySelector('#tc-ics-title')?.value || f.name.replace(/\.ics$/i, '');
      const built = buildTripFromIcsCalendar(txt, { title, participantIds: rootId ? [rootId] : [] });
      if (!built) {
        showToast('No calendar events with recognizable cities or locations found in that .ics file.');
        return;
      }
      built.kind = 'trip';
      built.showTransport = true;
      activateNewTrip(built);
      showToast(`Imported ${built.stops.length} travel stops from ${f.name}!`);
    });
    container.querySelector('#tc-gcal-btn')?.addEventListener('click', () => {
      if (onOpenGoogleCalendarImport) onOpenGoogleCalendarImport();
    });

    // Generator 6: Family Event Convergence
    container.querySelector('#tc-evt-go')?.addEventListener('click', () => {
      const idx = parseInt(container.querySelector('#tc-evt-sel')?.value || '0', 10);
      const ev = eventsCatalog[idx];
      const built = buildConvergenceHomesFromEvent(tree, ev);
      if (!built) {
        showToast('Event location could not be mapped — add a city/state to the event location.');
        return;
      }
      activateNewTrip(built);
      showToast(`Built convergence map (${built.convergenceHomes.length} origin cities → ${ev.location})!`);
    });

    // Playback & Scrubber Controls
    container.querySelector('#trip-picker')?.addEventListener('change', e => {
      stopPlayback();
      selectedTripIdx = parseInt(e.target.value, 10);
      activeStop = 0;
      applyTripPlaybackDefaults(trips[selectedTripIdx] || null);
      draw();
    });
    container.querySelector('#trip-prev')?.addEventListener('click', () => {
      stopPlayback();
      activeStop = Math.max(0, activeStop - 1);
      syncControlsAndStory(true);
    });
    container.querySelector('#trip-next')?.addEventListener('click', () => {
      stepSingleLegForward();
    });
    container.querySelector('#trip-speed')?.addEventListener('click', () => {
      speedMult = speedMult === 1 ? 2 : speedMult === 2 ? 0.75 : 1;
      syncControlsAndStory(false);
    });
    container.querySelector('#trip-play')?.addEventListener('click', () => {
      if (playing) {
        stopPlayback();
        syncControlsAndStory(false);
      } else {
        startSequencedPlayback();
      }
    });
    container.querySelectorAll('.trip-scrubber-row [data-stop-idx]').forEach(el => {
      el.addEventListener('click', () => {
        stopPlayback();
        activeStop = parseInt(el.dataset.stopIdx, 10);
        syncControlsAndStory(true);
      });
    });

    // Add stop (auto-geocodes real places!)
    container.querySelector('#ts-add-btn')?.addEventListener('click', () => {
      if (!trip) return;
      const title = container.querySelector('#ts-title').value.trim();
      const date = container.querySelector('#ts-date').value.trim();
      const highlight = container.querySelector('#ts-highlight').value.trim();
      const [id, label, emoji] = container.querySelector('#ts-mode').value.split('|');
      if (!title) { showToast('Enter a place name for the stop.'); return; }
      const last = trip.stops[trip.stops.length - 1] || { x: 50, y: 50 };
      const geo = geocodePlace(title);
      let miles = 0;
      let mode = { id, label, emoji };
      if (geo && !geo.fictional && typeof last.lat === 'number') {
        miles = Math.round(haversineMiles(last.lat, last.lng, geo.lat, geo.lng));
      }
      if (id === 'auto') {
        mode = miles > 400 ? { id: 'flight', label: 'Flight', emoji: '✈️' } : miles < 3 ? { id: 'walk', label: 'On Foot', emoji: '🚶' } : { id: 'drive', label: 'Road Trip', emoji: '🚗' };
      }

      trip.stops.push({
        id: `custom_${Date.now()}`,
        title,
        date: date || 'Custom Stop',
        lat: geo && !geo.fictional ? geo.lat : null,
        lng: geo && !geo.fictional ? geo.lng : null,
        milesFromPrev: miles,
        mode,
        x: geo?.fictional ? geo.x : Math.max(12, Math.min(88, (last.x + 12) % 84 + 8)),
        y: geo?.fictional ? geo.y : Math.max(20, Math.min(78, 30 + (trip.stops.length * 13) % 42)),
        story: highlight || `Added stop in ${title}.`,
        highlight,
      });
      if (trip.mapTheme !== 'middle-earth') {
        trip.geoBounds = computeGeoBounds(trip.stops);
      }
      activeStop = trip.stops.length - 1;
      draw();
      showToast(`Added "${title}" to the Trip Replay!`);
    });

    // Save current trip into Draft Basket (for PR / Vault persistence!)
    container.querySelector('#trip-save-draft')?.addEventListener('click', () => {
      if (!trip || !registry) return;
      const activeVault = registry.getActive?.();
      if (tree?.meta?.isDemo || activeVault?.kind === 'demo') {
        showToast('The Shire public demo is read-only. Start or open your own tree to save custom trips.');
        return;
      }
      syncTripPlaybackOptions(trip);
      const cleanTrip = sanitizeTripForDraftSave(trip);
      registry.addDraftTrip(cleanTrip);
      onSavedDraft?.();
      showToast(`Saved "${trip.title}" to your Vault Draft Basket!`);
    });
  }

  draw();
}
