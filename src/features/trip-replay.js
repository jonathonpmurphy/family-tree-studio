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
} from '../core/geo-atlas.js';
import { renderMiddleEarthAtlasSvg } from '../renderers/middle-earth-atlas.js';
import {
  ensureMapLibreLoaded,
  mountTripFlyoverMapLibre,
  planTripMapPhotos,
} from '../renderers/live-map-engine.js';
import { parseExifFromJpegBuffer } from '../integrations/family-utilities.js';
import { enhancePersonSelect } from './person-picker.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function safeImg(url) {
  const s = typeof url === 'string' ? url.trim() : '';
  return /^(?:data:image\/|blob:|https?:\/\/|\.?\/|media\/)/i.test(s) ? s : '';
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

export function buildMapSvg(trip, activeIdx, showConvergence, opts = {}) {
  const stops = trip.stops || [];
  const isME = trip.mapTheme === 'middle-earth';
  const showTransport = trip.showTransport !== false && trip.kind !== 'life_journey';
  const photoDensity = opts.photoDensity || 'all';
  const animState = opts.animState || null; // { kind: 'leg', fromIdx, toIdx, progress } | { kind: 'conv', progress }
  const W = 720, H = 330;

  const geoPts = [
    ...stops.filter(s => typeof s.lat === 'number' && typeof s.lng === 'number'),
    ...((showConvergence && trip.convergenceHomes) ? trip.convergenceHomes.filter(h => typeof h.lat === 'number' && typeof h.lng === 'number') : []),
  ];
  const useRealAtlas = !isME && geoPts.length > 0;
  const bounds = useRealAtlas ? (trip.geoBounds || computeGeoBounds(geoPts)) : null;

  const coordOf = (pt) => {
    if (useRealAtlas && typeof pt.lat === 'number' && typeof pt.lng === 'number') {
      return projectLatLng(pt.lat, pt.lng, W, H, bounds, 26);
    }
    return { x: ((pt.x ?? 50) / 100) * W, y: ((pt.y ?? 50) / 100) * H };
  };

  const terrain = isME
    ? renderMiddleEarthAtlasSvg(W, H, { isDark: false, rx: 13 })
    : useRealAtlas
      ? renderWorldAtlasSvgLayer(W, H, bounds, {
          isDark: false,
          landFill: '#E9E2CE',
          landStroke: '#A7997D',
          gridColor: 'rgba(71,85,105,0.12)',
          pad: 26,
          rx: 13,
        })
      : `<g opacity="0.2" fill="none" stroke="#64748B" stroke-width="1">
          <ellipse cx="360" cy="165" rx="310" ry="125" stroke-dasharray="4 4"/>
          <line x1="40" y1="165" x2="680" y2="165" stroke-dasharray="3 5"/>
          <line x1="360" y1="24" x2="360" y2="306" stroke-dasharray="3 5"/>
        </g>`;

  // Optional Home-to-Event Convergence arcs + animated converging vehicles
  let convSvg = '';
  let convVehiclesSvg = '';
  if (showConvergence && trip.convergenceHomes?.length && stops[0]) {
    const dest = coordOf(stops[0]);
    trip.convergenceHomes.forEach((h, idx) => {
      const s = coordOf(h);
      const mx = (s.x + dest.x) / 2, my = Math.min(s.y, dest.y) - 26;
      const labelDy = idx % 2 === 0 ? 16 : -10;
      const anchor = s.x < 90 ? 'start' : s.x > W - 90 ? 'end' : 'middle';
      const activeConv = animState?.kind === 'conv';
      convSvg += `<path d="M ${s.x.toFixed(1)} ${s.y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${dest.x.toFixed(1)} ${dest.y.toFixed(1)}" fill="none" stroke="${activeConv ? '#D4A847' : '#9B7A38'}" stroke-width="${activeConv ? '2.4' : '1.6'}" stroke-dasharray="${activeConv ? 'none' : '4 3'}" opacity="0.88"/>
      <circle cx="${s.x.toFixed(1)}" cy="${s.y.toFixed(1)}" r="4.2" fill="#9B7A38"/>
      <text x="${s.x.toFixed(1)}" y="${(s.y + labelDy).toFixed(1)}" text-anchor="${anchor}" font-size="9.5" font-weight="600" fill="#5A4216" font-family="Plus Jakarta Sans, sans-serif">${esc(h.name)}</text>`;

      if (activeConv) {
        const stagger = trip.convergenceHomes.length > 1 ? (idx / (trip.convergenceHomes.length - 1)) * 0.12 : 0;
        const localT = easeInOut(Math.max(0, Math.min(1, ((animState.progress ?? 0) - stagger) / (1 - stagger))));
        const vPt = quadBezierPoint(s.x, s.y, mx, my, dest.x, dest.y, localT);
        const vEmoji = h.emoji || (isME ? '🐴' : '✈️');
        convVehiclesSvg += `<g transform="translate(${vPt.x.toFixed(1)}, ${vPt.y.toFixed(1)})">
          <circle r="11" fill="#1E4237" stroke="#F4CA64" stroke-width="2"/>
          <text y="3.8" text-anchor="middle" font-size="11">${vEmoji}</text>
        </g>`;
      }
    });
  }

  // Full route faint track + completed route solid emerald track + moving vehicle
  let fullPath = '';
  let activePath = '';
  let movingVehicleSvg = '';
  const legCurves = [];
  const doneUpTo = animState?.kind === 'leg' ? animState.fromIdx : activeIdx;

  for (let i = 0; i < stops.length - 1; i++) {
    const a = coordOf(stops[i]), b = coordOf(stops[i + 1]);
    const isReturn = i === stops.length - 2 && Math.abs(b.x - coordOf(stops[0]).x) < 14 && a.x > b.x + 110;
    const mx = (a.x + b.x) / 2;
    const my = isReturn ? Math.max(a.y, b.y) + 64 : Math.min(a.y, b.y) - 22;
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
        <circle r="15" fill="rgba(244,202,100,0.28)"/>
        <circle r="11.5" fill="#1E4237" stroke="#F4CA64" stroke-width="2.4"/>
        <text y="4" text-anchor="middle" font-size="11.5">${vEmoji}</text>
      </g>`;
    }
  }

  const photoPlan = planTripMapPhotos(trip, {
    photoDensity,
    activeIdx,
    passingLegToIdx: animState?.kind === 'leg' ? animState.toIdx : -1,
    passingProgress: animState?.kind === 'leg' ? animState.progress : -1,
  });

  // Along-the-way route photo postcards + clip defs
  let clipDefs = '';
  let wayPhotosSvg = '';
  photoPlan.wayPhotos.forEach((wp, wIdx) => {
    if (!wp.visibleOnMap) return;
    const imgHref = safeImg(wp.photo?.previewUrl || wp.photo?.photoUrl || wp.photo?.path || '');
    if (!imgHref) return;
    const curve = legCurves[wp.stopIdx - 1];
    const pt = curve
      ? quadBezierPoint(curve.a.x, curve.a.y, curve.mx, curve.my, curve.b.x, curve.b.y, wp.routeProgress)
      : coordOf(wp);
    const sz = wp.isPassing ? 38 : 26;
    const half = sz / 2;
    const cid = `tripWayClip_${wIdx}`;
    clipDefs += `<clipPath id="${cid}"><rect x="${(-half).toFixed(1)}" y="${(-half).toFixed(1)}" width="${sz}" height="${sz}" rx="6"/></clipPath>`;
    wayPhotosSvg += `<g class="trip-svg-photo" data-photo-stop="${wp.stopIdx}" style="cursor:pointer" transform="translate(${pt.x.toFixed(1)}, ${(pt.y - 12).toFixed(1)})">
      <rect x="${(-half - 2).toFixed(1)}" y="${(-half - 2).toFixed(1)}" width="${sz + 4}" height="${sz + 4}" rx="7.5" fill="#FFFDF8" stroke="${wp.isPassing ? '#F4CA64' : '#1E4237'}" stroke-width="${wp.isPassing ? '2.4' : '1.4'}"/>
      <image href="${esc(imgHref)}" x="${(-half).toFixed(1)}" y="${(-half).toFixed(1)}" width="${sz}" height="${sz}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${cid})"/>
    </g>`;
  });

  // Stop markers (upgrade to circular framed photo medallions when visibleOnMap!)
  let dots = '';
  stops.forEach((st, idx) => {
    const pt = coordOf(st);
    const isCur = !animState && idx === activeIdx;
    const isDone = animState?.kind === 'leg' ? idx <= animState.fromIdx : idx < activeIdx;
    const dy = (idx === stops.length - 1 && stops.length > 2 && Math.abs(pt.y - coordOf(stops[0]).y) < 3 && Math.abs(pt.x - coordOf(stops[0]).x) < 3) ? 14 : 0;
    const cx = pt.x, cy = pt.y + dy;

    const sp = photoPlan.stopPhotos[idx];
    const imgHref = sp?.visibleOnMap ? safeImg(sp.primary?.previewUrl || sp.primary?.photoUrl || sp.primary?.path || '') : '';

    if (imgHref) {
      const r = isCur ? 18 : 13;
      const cid = `tripStopClip_${idx}`;
      clipDefs += `<clipPath id="${cid}"><circle cx="0" cy="0" r="${r}"/></clipPath>`;
      dots += `<g class="trip-stop-dot trip-stop-photo-dot" data-stop-idx="${idx}" style="cursor:pointer" transform="translate(${cx.toFixed(1)}, ${cy.toFixed(1)})">
        ${isCur ? `<circle cx="0" cy="0" r="${r + 5}" fill="rgba(244,202,100,0.32)"/>` : ''}
        <circle cx="0" cy="0" r="${r + 2}" fill="#1E4237" stroke="${isCur ? '#F4CA64' : '#FFFDF8'}" stroke-width="${isCur ? '2.6' : '1.8'}"/>
        <image href="${esc(imgHref)}" x="${-r}" y="${-r}" width="${r * 2}" height="${r * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${cid})"/>
      </g>`;
    } else if (isCur) {
      dots += `<g class="trip-stop-dot" data-stop-idx="${idx}" style="cursor:pointer">
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="15" fill="rgba(30,66,55,0.18)"/>
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="10.5" fill="#1E4237" stroke="#F9F6EE" stroke-width="2.2"/>
        <text x="${cx.toFixed(1)}" y="${(cy + 4).toFixed(1)}" text-anchor="middle" font-size="11">${showTransport ? (st.mode?.emoji || '📍') : (st.mode?.emoji || '🏠')}</text>
      </g>`;
    } else {
      dots += `<g class="trip-stop-dot" data-stop-idx="${idx}" style="cursor:pointer">
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${isDone ? 5.5 : 4.5}" fill="${isDone ? '#1E4237' : '#C9BC9E'}" stroke="#FFFDF8" stroke-width="1.6"/>
      </g>`;
    }
  });

  const cur = stops[activeIdx] || stops[0];
  const curPt = cur ? coordOf(cur) : { x: W / 2, y: H / 2 };
  const labelRaw = animState?.kind === 'conv'
    ? `Converging → ${(stops[0]?.title || '').replace(/\s*\([^)]*\)\s*/g, '').trim()}`
    : animState?.kind === 'leg'
      ? `${stops[animState.toIdx]?.mode?.emoji || '🚗'} → ${(stops[animState.toIdx]?.title || '').replace(/\s*\([^)]*\)\s*/g, '').trim()}`
      : (cur ? (cur.title || '').replace(/\s*\([^)]*\)\s*/g, '').trim() : '');
  const pillText = labelRaw.length > 36 ? `${labelRaw.slice(0, 35)}…` : labelRaw;
  const pillW = Math.max(120, Math.min(276, pillText.length * 6.5 + 26));
  const halfPill = pillW / 2;
  const badgeX = Math.max(halfPill + 10, Math.min(W - halfPill - 10, curPt.x));
  const badgeY = Math.max(26, curPt.y - 26);

  return `<svg viewBox="0 0 ${W} ${H}" class="trip-map-svg" role="img" aria-label="${esc(trip.title)} map">
    <defs>
      <linearGradient id="tripParchment" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${isME ? '#F7F0DF' : '#DCE9F2'}"/>
        <stop offset="100%" stop-color="${isME ? '#EAE0C9' : '#CBE0EE'}"/>
      </linearGradient>
      ${clipDefs}
    </defs>
    <rect x="0" y="0" width="${W}" height="${H}" rx="14" fill="url(#tripParchment)" stroke="rgba(155,122,56,0.34)" stroke-width="1.2"/>
    ${terrain}
    ${convSvg}
    <path d="${fullPath}" fill="none" stroke="#8C7F66" stroke-width="2.2" stroke-dasharray="5 5" opacity="0.72"/>
    ${activePath ? `<path d="${activePath}" fill="none" stroke="#1E4237" stroke-width="3.2" stroke-linecap="round"/>` : ''}
    ${wayPhotosSvg}
    ${dots}
    ${convVehiclesSvg}
    ${movingVehicleSvg}
    ${pillText ? `<g transform="translate(${badgeX.toFixed(1)}, ${badgeY.toFixed(1)})">
      <rect x="${(-halfPill).toFixed(1)}" y="-14" width="${pillW.toFixed(1)}" height="22" rx="11" fill="#1E4237" fill-opacity="0.96"/>
      <text x="0" y="1" text-anchor="middle" font-size="10.5" font-weight="600" fill="#F8F4EA" font-family="Plus Jakarta Sans, sans-serif">${esc(pillText)}</text>
    </g>` : ''}
  </svg>`;
}

export function buildStoryCardHtml(stop, trip = null, activeIdx = 0) {
  if (!stop) return '';
  const isLife = trip?.kind === 'life_journey' || trip?.showTransport === false;
  const photos = Array.isArray(stop?.photos) ? stop.photos : [];
  const validPhotos = photos
    .map((ph, pIdx) => ({ ph, pIdx, src: safeImg(ph?.previewUrl || ph?.photoUrl || ph?.path || '') }))
    .filter(item => Boolean(item.src));

  const photosStrip = validPhotos.length
    ? `<div class="trip-photo-strip" role="list" aria-label="Photos for ${esc(stop.title)}">
        ${validPhotos.slice(0, 12).map(({ ph, pIdx, src }) => {
          const cap = ph.caption || ph.title || ph.dateTaken || ph.fileName || stop.title;
          const sub = (ph.caption || ph.title) && ph.dateTaken ? ph.dateTaken : '';
          const isWay = activeIdx > 0 && (ph.alongWay === true || typeof ph.routeProgress === 'number');
          return `<figure class="trip-thumb ${isWay ? 'is-way-photo' : ''}" role="listitem">
            <button type="button" class="trip-thumb-open" data-open-stop-photo="${pIdx}" title="View full-size photo">
              <img src="${esc(src)}" alt="${esc(cap)}" loading="lazy" />
              ${isWay ? '<span class="trip-thumb-tag">🛣️ Along route</span>' : ''}
            </button>
            <figcaption>
              <strong title="${esc(cap)}">${esc(cap)}</strong>
              ${sub ? `<span>${esc(sub)}</span>` : ''}
              ${activeIdx > 0 ? `<button type="button" class="trip-thumb-way-btn" data-toggle-way-photo="${pIdx}" title="Toggle whether this photo floats along the route leading to this stop">${isWay ? '🛣️ En route' : '📍 At stop'}</button>` : ''}
            </figcaption>
          </figure>`;
        }).join('')}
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
  const addPhotoBtnHtml = `<label class="btn-pill btn-pill-secondary trip-add-photo-btn" title="Attach one or more photos to this stop (or mark them along the route)">
    📷 + Add Photo
    <input type="file" accept="image/*" multiple class="sr-only" data-add-stop-photos="${activeIdx}" />
  </label>`;
  const removeBtnHtml = (trip?.stops?.length || 0) > 1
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
  maskLiving,
  initialTrip = null,
  registry = null,
  openModal,
  showToast,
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

  let selectedTripIdx = 0;
  let activeStop = 0;
  let playing = false;
  let convergingNow = false;
  let speedMult = 1; // 0.75 | 1 | 2
  let photoDensity = 'all'; // 'all' | 'stops' | 'active' | 'off'
  let cameraMode = 'follow'; // 'follow' | 'steady' | 'fly'
  let showConvergence = true;
  let playConvergenceIntro = true;
  let showCreator = trips.length === 0;
  let creatorMode = 'itinerary';
  let lightboxState = null; // { flatIdx }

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

  const stopPlayback = () => {
    playbackSeqToken++;
    playing = false;
    convergingNow = false;
    if (dwellTimeout) {
      clearTimeout(dwellTimeout);
      dwellTimeout = null;
    }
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

  if (onCleanupRegister) {
    onCleanupRegister(() => {
      stopPlayback();
      destroyTripMap();
    });
  }

  openModal(
    'Animated Trip & Journey Replay',
    'Watch vehicles glide between stops, replay multi-home family convergence flights, and explore photos at stops and along the route.',
    '<div id="trip-replay-root"></div>'
  );

  const container = document.getElementById('trip-replay-root');

  function collectTripFlatPhotos(trip) {
    const list = [];
    (trip?.stops || []).forEach((st, sIdx) => {
      (st?.photos || []).forEach((ph, pIdx) => {
        const src = safeImg(ph?.previewUrl || ph?.photoUrl || ph?.path || '');
        if (src) {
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
    const cap = cur.photo.caption || cur.photo.title || cur.photo.fileName || cur.stop.title;
    const isWay = cur.stopIdx > 0 && (cur.photo.alongWay === true || typeof cur.photo.routeProgress === 'number');

    slot.innerHTML = `
      <div class="trip-lightbox-backdrop" id="trip-lb-backdrop" role="dialog" aria-modal="true" aria-label="Trip photo viewer">
        <div class="trip-lightbox-card">
          <div class="trip-lightbox-head">
            <div>
              <div class="trip-eyebrow">Stop ${cur.stopIdx + 1} · ${esc(cur.stop.title)}${cur.photo.dateTaken ? ` · ${esc(cur.photo.dateTaken)}` : ''}${isWay ? ' · 🛣️ Along the route' : ''}</div>
              <strong>${esc(cap)}</strong>
            </div>
            <div style="display:flex;align-items:center;gap:6px">
              <span style="font-size:11.5px;color:var(--ink-muted)">${idx + 1} / ${allPhotos.length}</span>
              <button type="button" class="icon-close" id="trip-lb-close" aria-label="Close photo">✕</button>
            </div>
          </div>
          <div class="trip-lightbox-stage">
            ${allPhotos.length > 1 ? '<button type="button" class="trip-lb-nav is-prev" id="trip-lb-prev" aria-label="Previous photo">‹</button>' : ''}
            <img src="${esc(cur.src)}" alt="${esc(cap)}" />
            ${allPhotos.length > 1 ? '<button type="button" class="trip-lb-nav is-next" id="trip-lb-next" aria-label="Next photo">›</button>' : ''}
          </div>
        </div>
      </div>
    `;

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
  }

  function openPhotoInLightbox(photoObj, stopIdx = activeStop) {
    const trip = trips[selectedTripIdx] || null;
    if (!trip) return;
    stopPlayback();
    syncControlsAndStory(false);
    const allPhotos = collectTripFlatPhotos(trip);
    let foundIdx = allPhotos.findIndex(x => x.photo === photoObj);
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
        const plan = planTripMapPhotos(trip, { photoDensity, activeIdx: activeStop });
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
        const plan = planTripMapPhotos(trip, { photoDensity: 'all', activeIdx: activeStop });
        const wp = plan.wayPhotos.find(w => w.stopIdx === sIdx);
        if (wp?.photo) openPhotoInLightbox(wp.photo, sIdx);
      });
    });
  }

  function renderSvgFrame(animState = null) {
    const trip = trips[selectedTripIdx] || null;
    if (!trip || activeTripMap) return;
    const mapWrap = container.querySelector('#trip-map-wrap');
    if (!mapWrap) return;
    mapWrap.innerHTML = buildMapSvg(trip, activeStop, showConvergence, { photoDensity, animState });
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

    // Update scrubber pills (including 🛫 Converge pill!)
    const convPill = container.querySelector('#trip-converge-pill');
    if (convPill) convPill.classList.toggle('active', convergingNow);

    container.querySelectorAll('.trip-scrubber-row [data-stop-idx]').forEach(btn => {
      const idx = parseInt(btn.dataset.stopIdx, 10);
      btn.classList.toggle('active', !convergingNow && idx === activeStop);
      btn.classList.toggle('done', !convergingNow && idx < activeStop);
    });

    // Update option pills active state
    container.querySelectorAll('[data-pdensity]').forEach(b => {
      b.classList.toggle('active', b.dataset.pdensity === photoDensity);
    });
    container.querySelectorAll('[data-cammode]').forEach(b => {
      b.classList.toggle('active', b.dataset.cammode === cameraMode);
    });
    container.querySelector('#trip-opt-conv-intro')?.classList.toggle('active', playConvergenceIntro);
    container.querySelector('#trip-opt-conv-lines')?.classList.toggle('active', showConvergence);

    // Update story card slot
    const storySlot = container.querySelector('#trip-story-slot');
    if (storySlot) storySlot.innerHTML = buildStoryCardHtml(stop, trip, activeStop);

    if (focusCamera) {
      if (activeTripMap) {
        activeTripMap.focusStop(activeStop, true);
      } else {
        renderSvgFrame(null);
      }
    }
  }

  function runSvgTween(kind, extra, durationMs) {
    return new Promise(resolve => {
      stopSvgAnim();
      const start = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      const dur = Math.max(400, durationMs);
      const tick = (nowTs) => {
        const now = typeof nowTs === 'number' ? nowTs : Date.now();
        const raw = Math.max(0, Math.min(1, (now - start) / dur));
        renderSvgFrame({ kind, ...extra, progress: easeInOut(raw) });
        if (raw < 1) {
          svgRafId = requestAnimationFrame(tick);
        } else {
          svgRafId = 0;
          renderSvgFrame(null);
          resolve();
        }
      };
      svgRafId = requestAnimationFrame(tick);
    });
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

  function runLegStep(fromIdx, toIdx, durationMs) {
    if (activeTripMap?.animateLeg) {
      return new Promise(resolve => {
        activeTripMap.animateLeg(fromIdx, toIdx, { durationMs, onComplete: resolve });
      });
    }
    return runSvgTween('leg', { fromIdx, toIdx }, durationMs);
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

  async function startSequencedPlayback({ forceConvergenceOnly = false } = {}) {
    const trip = trips[selectedTripIdx] || null;
    if (!trip || !trip.stops?.length) return;

    stopPlayback();
    const myToken = ++playbackSeqToken;
    playing = true;

    if (!forceConvergenceOnly && activeStop >= trip.stops.length - 1) {
      activeStop = 0;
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

      const ok = await waitDwell(Math.round(1350 / speedMult), myToken);
      if (!ok || myToken !== playbackSeqToken) return;
    } else {
      syncControlsAndStory(true);
      const ok = await waitDwell(Math.round(900 / speedMult), myToken);
      if (!ok || myToken !== playbackSeqToken) return;
    }

    while (myToken === playbackSeqToken && activeStop < trip.stops.length - 1) {
      const fromIdx = activeStop;
      const toIdx = activeStop + 1;
      const miles = trip.stops[toIdx]?.milesFromPrev || 140;
      const baseLegMs = miles > 1500 ? 2900 : miles > 400 ? 2450 : miles > 80 ? 2100 : 1750;

      await runLegStep(fromIdx, toIdx, Math.round(baseLegMs / speedMult));
      if (myToken !== playbackSeqToken) return;

      activeStop = toIdx;
      syncControlsAndStory(false);

      if (activeStop < trip.stops.length - 1) {
        const ok = await waitDwell(Math.round(1550 / speedMult), myToken);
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
    await runLegStep(fromIdx, toIdx, Math.round(1550 / speedMult));
    if (myToken !== playbackSeqToken) return;
    activeStop = toIdx;
    syncControlsAndStory(false);
  }

  function activateNewTrip(newTrip) {
    stopPlayback();
    trips.unshift(newTrip);
    selectedTripIdx = 0;
    activeStop = 0;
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
      const handle = mountTripFlyoverMapLibre(mapWrap, trip, {
        activeIdx: activeStop,
        showConvergence,
        photoDensity,
        cameraMode,
        useGlobe: true,
        onPickStop: (idx) => {
          stopPlayback();
          activeStop = idx;
          syncControlsAndStory(true);
        },
        onOpenPhoto: (photo, sIdx) => {
          openPhotoInLightbox(photo, sIdx);
        },
      });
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
          <textarea id="tc-itin-text" class="studio-input" rows="3" placeholder="Denver, CO (Jun 10) -> Moab, UT (Jun 12): Arches hike -> Bryce Canyon, UT (Jun 14) -> Las Vegas, NV (Jun 16)"></textarea>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            <button id="tc-itin-go" class="btn-pill btn-pill-primary" type="button">Generate Custom Trip</button>
            <button id="tc-sample-us" class="btn-pill btn-pill-secondary" type="button" style="height:30px;font-size:11.5px">Try U.S. Road Trip</button>
            <button id="tc-sample-world" class="btn-pill btn-pill-secondary" type="button" style="height:30px;font-size:11.5px">Try Ireland → Chicago</button>
          </div>
        ` : creatorMode === 'email' ? `
          <p>Paste flight, hotel, train, or rental car confirmation snippets (from Gmail or airline emails). Extracts airport codes (<code>DEN → MCO</code>), cities, dates &amp; exact transport modes 100% locally!</p>
          <input id="tc-email-title" class="studio-input" type="text" placeholder="Trip title (e.g. Coastal Family Vacation 2026)" />
          <textarea id="tc-email-text" class="studio-input" rows="4" placeholder="Jun 12, 2026 · Flight UA 412 DEN -> MCO&#10;Jun 12, 2026 · Hotel Check-in Orlando, Florida&#10;Jun 16, 2026 · Rental car drive to St. Augustine, Florida&#10;Jun 19, 2026 · Flight UA 918 MCO -> DEN"></textarea>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            <button id="tc-email-go" class="btn-pill btn-pill-primary" type="button">Parse Email Confirmations</button>
            <button id="tc-email-sample" class="btn-pill btn-pill-secondary" type="button" style="height:30px;font-size:11.5px">Try Sample Confirmation</button>
          </div>
        ` : creatorMode === 'gmaps' ? `
          <p>Paste a <strong>Google Maps Directions URL</strong> (<code>google.com/maps/dir/Denver,+CO/Moab,+UT/...</code>) OR upload a <strong>Google Maps Timeline / Takeout JSON</strong> file to auto-build a playable 3D trip!</p>
          <input id="tc-gm-title" class="studio-input" type="text" placeholder="Trip title (optional)" />
          <input id="tc-gm-url" class="studio-input" type="url" placeholder="https://www.google.com/maps/dir/Denver,+CO/Moab,+UT/Bryce+Canyon,+UT" />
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
    const taggedHtml = trip ? `
      <div class="util-card" style="padding:8px 11px;margin-top:2px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <span style="font-size:11.5px;font-weight:700;color:var(--ink-secondary)">👥 Tagged Family Travelers (${taggedIds.length})</span>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;min-width:210px;flex:1;justify-content:flex-end">
            <select id="trip-tag-person" class="studio-input" style="max-width:230px;padding:4px 8px;font-size:12px">
              <option value="">+ Tag a family member on this trip…</option>
            </select>
          </div>
        </div>
        <div class="rel-chips" style="margin-top:6px">
          ${taggedIds.map(pid => {
            const p = tree.individuals.get(pid);
            const nm = p ? displayName(p, maskLiving) : pid;
            return `<span class="rel-chip">${esc(nm)} <button type="button" data-untag-pid="${esc(pid)}" style="border:none;background:none;color:inherit;cursor:pointer;padding:0 0 0 4px;font-weight:700" title="Remove traveler tag">×</button></span>`;
          }).join('') || '<span style="font-size:11.5px;color:var(--ink-muted)">Tag family members so this journey appears on each person’s profile.</span>'}
        </div>
      </div>
    ` : '';

    const optionsBarHtml = trip ? `
      <div class="trip-options-bar" role="toolbar" aria-label="Journey animation and photo options">
        <div class="trip-opt-group" role="group" aria-label="Map photo density">
          <span class="trip-opt-label">📷 Photos${totalTripPhotos ? ` (${totalTripPhotos})` : ''}</span>
          <div class="trip-opt-seg">
            <button type="button" class="trip-opt-btn ${photoDensity === 'all' ? 'active' : ''}" data-pdensity="all" title="Show photos at every stop and along the route">All + Route</button>
            <button type="button" class="trip-opt-btn ${photoDensity === 'stops' ? 'active' : ''}" data-pdensity="stops" title="Show photo badges at stops">Stops</button>
            <button type="button" class="trip-opt-btn ${photoDensity === 'active' ? 'active' : ''}" data-pdensity="active" title="Show photo on active stop & passing waypoints">Active</button>
            <button type="button" class="trip-opt-btn ${photoDensity === 'off' ? 'active' : ''}" data-pdensity="off" title="Hide map photo pins (keep stop gallery below)">Off</button>
          </div>
        </div>
        ${!isME ? `
          <div class="trip-opt-group" role="group" aria-label="Camera tracking style">
            <span class="trip-opt-label">🎬 Motion</span>
            <div class="trip-opt-seg">
              <button type="button" class="trip-opt-btn ${cameraMode === 'follow' ? 'active' : ''}" data-cammode="follow" title="Smoothly glide with the vehicle without zoom-out/zoom-in jumps">🚗 Track Vehicle</button>
              <button type="button" class="trip-opt-btn ${cameraMode === 'steady' ? 'active' : ''}" data-cammode="steady" title="Keep the map steady while the vehicle moves along the route">🗺️ Steady Map</button>
              <button type="button" class="trip-opt-btn ${cameraMode === 'fly' ? 'active' : ''}" data-cammode="fly" title="Classic camera swoop between stops">🦅 Swoop</button>
            </div>
          </div>
        ` : ''}
        ${hasConvHomes ? `
          <div class="trip-opt-group" role="group" aria-label="Multi-home convergence options">
            <button type="button" id="trip-opt-conv-intro" class="trip-opt-toggle ${playConvergenceIntro ? 'active' : ''}" title="Start Play with everyone traveling from their homes and converging at Stop 1">🛫 Fly-In Intro</button>
            <button type="button" id="trip-opt-conv-lines" class="trip-opt-toggle ${showConvergence ? 'active' : ''}" title="Show hometown origin pins and convergence flight paths">🏠 Origins (${trip.convergenceHomes.length})</button>
          </div>
        ` : ''}
      </div>
    ` : '';

    const viewerHtml = trip ? `
      ${optionsBarHtml}
      <div id="trip-map-wrap" class="trip-map-wrap">
        ${buildMapSvg(trip, activeStop, showConvergence, { photoDensity })}
      </div>

      <div class="trip-scrubber-row">
        ${hasConvHomes ? `<button id="trip-converge-pill" class="trip-pill trip-pill-converge ${convergingNow ? 'active' : ''}" type="button" title="Replay everyone traveling from their homes and converging at Stop 1">🛫 Converge</button>` : ''}
        ${trip.stops.map((st, idx) => {
          const hasPh = (st.photos || []).some(p => Boolean(safeImg(p?.previewUrl || p?.photoUrl || p?.path || '')));
          return `<button class="trip-pill ${!convergingNow && idx === activeStop ? 'active' : !convergingNow && idx < activeStop ? 'done' : ''}" data-stop-idx="${idx}" type="button" title="${esc(st.title)}">${isLife ? (st.mode?.emoji || '📍') : (st.mode?.emoji || '•')} ${idx + 1}${hasPh ? ' 📷' : ''}</button>`;
        }).join('')}
      </div>

      <div id="trip-story-slot">${buildStoryCardHtml(stop, trip, activeStop)}</div>
      ${taggedHtml}

      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;margin-top:4px">
        <details class="trip-add-details" style="flex:1;min-width:240px">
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
        </details>
        ${registry ? `<button id="trip-save-draft" class="btn-pill btn-pill-secondary" type="button" title="Save this trip & attached stop photos into your Vault Draft Basket (trips/*.json)">💾 Save Trip to Vault</button>` : ''}
      </div>
      <div id="trip-lightbox-slot"></div>
    ` : '<p style="color:var(--ink-secondary)">Use the auto-generator above to turn travel emails, Google Maps routes, GPS photos, calendars, or a 1-line itinerary into an animated trip!</p>';

    container.innerHTML = `
      <div class="trip-topbar">
        ${tripSelectHtml}
        <div class="trip-controls">
          <button id="trip-toggle-creator" class="btn-pill ${showCreator ? 'btn-pill-primary' : 'btn-pill-secondary'}" type="button">✨ New / Import Trip</button>
          ${trip ? `
            <button id="trip-prev" class="btn-pill btn-pill-secondary" type="button" ${activeStop === 0 ? 'disabled' : ''} title="Previous stop">←</button>
            <button id="trip-play" class="btn-pill btn-pill-primary" type="button">${playing ? '⏸ Pause' : '▶ Play'}</button>
            <button id="trip-next" class="btn-pill btn-pill-secondary" type="button" ${activeStop >= trip.stops.length - 1 ? 'disabled' : ''} title="Drive/fly vehicle to next stop">→</button>
            <button id="trip-speed" class="btn-pill btn-pill-secondary" type="button" title="Cycle playback speed (0.75× / 1× / 2×)">${speedMult}×</button>
          ` : ''}
        </div>
      </div>
      ${creatorHtml}
      ${viewerHtml}
    `;

    wireSvgInteractivePins(container.querySelector('#trip-map-wrap'));
    if (trip) mountRealWorldTripMap(trip);

    // Searchable Family Traveler Tagger
    const tagSel = container.querySelector('#trip-tag-person');
    if (tagSel && trip && tree?.list?.length) {
      enhancePersonSelect(tagSel, tree.list, {
        placeholder: '+ Tag a family member on this trip…',
        allowClear: true,
        onSelect: (pid) => {
          if (!pid) return;
          trip.participants = Array.from(new Set([...(trip.participants || []), pid]));
          draw();
          const p = tree.individuals.get(pid);
          showToast(`Tagged ${p ? displayName(p, maskLiving) : pid} on "${trip.title}"!`);
        },
      });
    }
    container.querySelectorAll('[data-untag-pid]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!trip) return;
        trip.participants = (trip.participants || []).filter(id => id !== btn.dataset.untagPid);
        draw();
      });
    });

    // Story Card delegated handlers: Open photo lightbox, Toggle along-the-way, Add photo, Remove stop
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

      const wayBtn = e.target.closest('[data-toggle-way-photo]');
      if (wayBtn && trip && activeStop > 0) {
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
      if (!rmBtn || !trip || trip.stops.length <= 1) return;
      const idx = parseInt(rmBtn.dataset.removeStopIdx, 10);
      const removed = trip.stops.splice(idx, 1)[0];
      activeStop = Math.max(0, Math.min(activeStop, trip.stops.length - 1));
      if (trip.mapTheme !== 'middle-earth') trip.geoBounds = computeGeoBounds(trip.stops);
      draw();
      showToast(`Removed "${removed?.title || 'stop'}" from this journey.`);
    });

    storySlot?.addEventListener('change', async e => {
      const fileInp = e.target.closest('[data-add-stop-photos]');
      if (!fileInp || !trip) return;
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

    // Journey options bar handlers (Photo Density, Motion Mode, Convergence)
    container.querySelectorAll('[data-pdensity]').forEach(btn => {
      btn.addEventListener('click', () => {
        photoDensity = btn.dataset.pdensity;
        activeTripMap?.setOptions?.({ photoDensity });
        syncControlsAndStory(false);
        if (!activeTripMap) renderSvgFrame(null);
      });
    });
    container.querySelectorAll('[data-cammode]').forEach(btn => {
      btn.addEventListener('click', () => {
        cameraMode = btn.dataset.cammode;
        activeTripMap?.setOptions?.({ cameraMode });
        syncControlsAndStory(cameraMode !== 'steady');
      });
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
      registry.addDraftTrip(trip);
      onSavedDraft?.();
      showToast(`Saved "${trip.title}" to your Vault Draft Basket!`);
    });
  }

  draw();
}
