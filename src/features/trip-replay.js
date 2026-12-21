/**
 * trip-replay.js — Interactive Animated Trip & Travel Replay Studio + Automated Trip Generators.
 * Supports:
 * - True projected World & U.S. Geographic SVG Atlas for real-world journeys (via geo-atlas.js)
 * - Middle-earth parchment map for Shire Demo trips (Bilbo's canonical Hobbit quest)
 * - 4 Zero-JSON Automated Generators right inside the UI:
 *     1) Geotagged Photos (EXIF GPS + Date clustering + thumbnail galleries!)
 *     2) Calendar (.ics file OR live Google Calendar travel import!)
 *     3) Quick Itinerary Prompt ("Denver, CO (Jun 10) -> Moab, UT (Jun 12) -> Bryce Canyon, UT (Jun 14)")
 *     4) Family Event Home-to-Event Convergence Map
 * - Save any generated or edited trip cleanly into the Draft Basket (trips/<id>.json)!
 */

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
  buildConvergenceHomesFromEvent,
} from '../core/geo-atlas.js';
import { ensureMapLibreLoaded, mountTripFlyoverMapLibre } from '../renderers/live-map-engine.js';
import { parseExifFromJpegBuffer } from '../integrations/family-utilities.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function buildMapSvg(trip, activeIdx, showConvergence) {
  const stops = trip.stops || [];
  const isME = trip.mapTheme === 'middle-earth';
  const W = 720, H = 330;

  // Project stops cleanly: real lat/lng uses shared geographic bounds so landmasses & pins align 100%!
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

  // Stylized cartographic terrain silhouettes (Middle-earth OR True Natural Earth World/US Atlas)
  const terrain = isME
    ? `<g opacity="0.28" fill="none" stroke="#8C7A5B" stroke-width="1.2">
        <path d="M 35 165 Q 85 135 135 165 Q 175 182 215 162" stroke-width="1.3"/>
        <path d="M 342 40 L 356 82 L 346 118 L 368 158 L 355 215 L 372 285" stroke="#5A4F3C" stroke-width="2.2" stroke-dasharray="3 2"/>
        <path d="M 332 76 L 346 52 L 360 76 M 345 128 L 360 98 L 374 128 M 348 184 L 364 152 L 380 184" stroke="#6E5F47" stroke-width="1.3"/>
        <ellipse cx="508" cy="138" rx="68" ry="48" fill="#5D755A" fill-opacity="0.26" stroke="#4D664A" stroke-dasharray="4 3"/>
        <polygon points="612,92 628,58 644,92" fill="#8C7A5B" fill-opacity="0.3" stroke="#5A4F3C" stroke-width="1.6"/>
        <path d="M 548 104 Q 572 114 590 120" stroke="#4D788D" stroke-width="2.2"/>
        <ellipse cx="594" cy="124" rx="14" ry="8" fill="#4D788D" fill-opacity="0.35" stroke="#4D788D"/>
      </g>
      <g font-family="Newsreader, Georgia, serif" font-style="italic" font-size="11" fill="#5A4E3B" opacity="0.88">
        <text x="64" y="198">The Shire</text>
        <text x="304" y="256">Misty Mountains</text>
        <text x="480" y="198">Mirkwood</text>
        <text x="598" y="48">Erebor</text>
      </g>`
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

  // Optional Home-to-Event Convergence arcs
  let convSvg = '';
  if (showConvergence && trip.convergenceHomes?.length && stops[0]) {
    const dest = coordOf(stops[0]);
    trip.convergenceHomes.forEach((h, idx) => {
      const s = coordOf(h);
      const mx = (s.x + dest.x) / 2, my = Math.min(s.y, dest.y) - 26;
      const labelDy = idx % 2 === 0 ? 16 : -10;
      const anchor = s.x < 90 ? 'start' : s.x > W - 90 ? 'end' : 'middle';
      convSvg += `<path d="M ${s.x.toFixed(1)} ${s.y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${dest.x.toFixed(1)} ${dest.y.toFixed(1)}" fill="none" stroke="#9B7A38" stroke-width="1.6" stroke-dasharray="4 3" opacity="0.86"/>
      <circle cx="${s.x.toFixed(1)}" cy="${s.y.toFixed(1)}" r="4.2" fill="#9B7A38"/>
      <text x="${s.x.toFixed(1)}" y="${(s.y + labelDy).toFixed(1)}" text-anchor="${anchor}" font-size="9.5" font-weight="600" fill="#5A4216" font-family="Plus Jakarta Sans, sans-serif">${esc(h.name)}</text>`;
    });
  }

  // Full route faint track + completed route solid emerald track
  let fullPath = '';
  let activePath = '';
  for (let i = 0; i < stops.length - 1; i++) {
    const a = coordOf(stops[i]), b = coordOf(stops[i + 1]);
    const isReturn = i === stops.length - 2 && Math.abs(b.x - coordOf(stops[0]).x) < 14 && a.x > b.x + 110;
    const mx = (a.x + b.x) / 2;
    const my = isReturn ? Math.max(a.y, b.y) + 64 : Math.min(a.y, b.y) - 22;
    const seg = `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)} `;
    fullPath += seg;
    if (i < activeIdx) activePath += seg;
  }

  // Stop markers
  let dots = '';
  stops.forEach((st, idx) => {
    const pt = coordOf(st);
    const isCur = idx === activeIdx;
    const isDone = idx < activeIdx;
    const dy = (idx === stops.length - 1 && stops.length > 2 && Math.abs(pt.y - coordOf(stops[0]).y) < 3 && Math.abs(pt.x - coordOf(stops[0]).x) < 3) ? 14 : 0;
    const cx = pt.x, cy = pt.y + dy;

    if (isCur) {
      dots += `<g class="trip-stop-dot" data-stop-idx="${idx}" style="cursor:pointer">
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="15" fill="rgba(30,66,55,0.18)"/>
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="10.5" fill="#1E4237" stroke="#F9F6EE" stroke-width="2.2"/>
        <text x="${cx.toFixed(1)}" y="${(cy + 4).toFixed(1)}" text-anchor="middle" font-size="11">${st.mode?.emoji || '📍'}</text>
      </g>`;
    } else {
      dots += `<g class="trip-stop-dot" data-stop-idx="${idx}" style="cursor:pointer">
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${isDone ? 5.5 : 4.5}" fill="${isDone ? '#1E4237' : '#C9BC9E'}" stroke="#FFFDF8" stroke-width="1.6"/>
      </g>`;
    }
  });

  const cur = stops[activeIdx] || stops[0];
  const curPt = cur ? coordOf(cur) : { x: W / 2, y: H / 2 };
  const shortTitle = cur ? (cur.title || '').replace(/\s*\([^)]*\)\s*/g, '').trim() : '';
  const pillText = shortTitle.length > 34 ? `${shortTitle.slice(0, 33)}…` : shortTitle;
  const pillW = Math.max(120, Math.min(264, pillText.length * 6.5 + 26));
  const halfPill = pillW / 2;
  const badgeX = Math.max(halfPill + 10, Math.min(W - halfPill - 10, curPt.x));
  const badgeY = Math.max(26, curPt.y - 24);

  return `<svg viewBox="0 0 ${W} ${H}" class="trip-map-svg" role="img" aria-label="${esc(trip.title)} map">
    <defs>
      <linearGradient id="tripParchment" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${isME ? '#F7F0DF' : '#DCE9F2'}"/>
        <stop offset="100%" stop-color="${isME ? '#EAE0C9' : '#CBE0EE'}"/>
      </linearGradient>
    </defs>
    <rect x="0" y="0" width="${W}" height="${H}" rx="14" fill="url(#tripParchment)" stroke="rgba(155,122,56,0.34)" stroke-width="1.2"/>
    ${terrain}
    ${convSvg}
    <path d="${fullPath}" fill="none" stroke="#8C7F66" stroke-width="2.2" stroke-dasharray="5 5" opacity="0.72"/>
    ${activePath ? `<path d="${activePath}" fill="none" stroke="#1E4237" stroke-width="3.2" stroke-linecap="round"/>` : ''}
    ${dots}
    ${cur ? `<g transform="translate(${badgeX.toFixed(1)}, ${badgeY.toFixed(1)})">
      <rect x="${(-halfPill).toFixed(1)}" y="-14" width="${pillW.toFixed(1)}" height="22" rx="11" fill="#1E4237" fill-opacity="0.96"/>
      <text x="0" y="1" text-anchor="middle" font-size="10.5" font-weight="600" fill="#F8F4EA" font-family="Plus Jakarta Sans, sans-serif">${esc(pillText)}</text>
    </g>` : ''}
  </svg>`;
}

function buildStoryCardHtml(stop) {
  if (!stop) return '';
  const photosStrip = stop?.photos?.length
    ? `<div class="trip-photo-strip">${stop.photos.slice(0, 8).map(ph => ph.previewUrl
        ? `<figure class="trip-thumb"><img src="${ph.previewUrl}" alt="${esc(ph.fileName)}" /><figcaption>${esc(ph.dateTaken || ph.fileName)}</figcaption></figure>`
        : '').join('')}</div>`
    : '';
  return `<div class="trip-story-card">
    <div class="trip-card-head">
      <div>
        <div class="trip-eyebrow">${esc([stop.date, stop.chapter || stop.subtitle, stop.region, stop.milesFromPrev > 0 ? `~${stop.milesFromPrev.toLocaleString()} mi` : ''].filter(Boolean).join(' · '))}</div>
        <h3 class="trip-stop-title">${esc(stop.title)}</h3>
      </div>
      <span class="sev-pill sev-info">${stop.mode?.emoji || '🧭'} ${esc(stop.mode?.label || 'Journey')}</span>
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
  let speedMs = 2600;
  let showConvergence = true;
  let showCreator = trips.length === 0;
  let creatorMode = 'itinerary';
  let timer = null;

  let activeTripMap = null;
  let tripMapMountToken = 0;

  const stopPlayback = () => {
    playing = false;
    if (timer) { clearInterval(timer); timer = null; }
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
    'Play life journeys with interactive 3D Globe flyovers — or auto-generate trips from GPS photos, calendars, itineraries, or family reunions.',
    '<div id="trip-replay-root"></div>'
  );

  const container = document.getElementById('trip-replay-root');

  function activateNewTrip(newTrip) {
    stopPlayback();
    trips.unshift(newTrip);
    selectedTripIdx = 0;
    activeStop = 0;
    showCreator = false;
    draw();
  }

  function syncActiveStopOnly(animateFly = true) {
    const trip = trips[selectedTripIdx] || null;
    if (!trip) return;
    const stop = trip.stops?.[activeStop] || trip.stops?.[0] || null;

    // Update topbar button states smoothly without tearing down the WebGL map!
    const prevBtn = container.querySelector('#trip-prev');
    const nextBtn = container.querySelector('#trip-next');
    const playBtn = container.querySelector('#trip-play');
    const speedBtn = container.querySelector('#trip-speed');
    if (prevBtn) prevBtn.disabled = activeStop === 0;
    if (nextBtn) nextBtn.disabled = activeStop >= trip.stops.length - 1;
    if (playBtn) playBtn.textContent = playing ? 'Pause' : '▶ Play';
    if (speedBtn) speedBtn.textContent = speedMs === 1400 ? '2×' : '1×';

    // Update scrubber pills
    container.querySelectorAll('.trip-scrubber-row [data-stop-idx]').forEach(btn => {
      const idx = parseInt(btn.dataset.stopIdx, 10);
      btn.classList.toggle('active', idx === activeStop);
      btn.classList.toggle('done', idx < activeStop);
    });

    // Update story card slot
    const storySlot = container.querySelector('#trip-story-slot');
    if (storySlot) storySlot.innerHTML = buildStoryCardHtml(stop);

    // Either fly the live 3D MapLibre camera OR re-render the SVG fallback / Middle-earth parchment
    if (activeTripMap) {
      activeTripMap.focusStop(activeStop, animateFly);
    } else {
      const mapWrap = container.querySelector('#trip-map-wrap');
      if (mapWrap) {
        mapWrap.innerHTML = buildMapSvg(trip, activeStop, showConvergence);
        mapWrap.querySelectorAll('[data-stop-idx]').forEach(el => {
          el.addEventListener('click', () => {
            stopPlayback();
            activeStop = parseInt(el.dataset.stopIdx, 10);
            syncActiveStopOnly(true);
          });
        });
      }
    }
  }

  function mountRealWorldTripMap(trip) {
    const mapWrap = container.querySelector('#trip-map-wrap');
    if (!mapWrap || !trip || trip.mapTheme === 'middle-earth') return;
    const hasGeoStops = (trip.stops || []).some(s => typeof s.lat === 'number' && typeof s.lng === 'number');
    if (!hasGeoStops) return;

    const myToken = ++tripMapMountToken;
    ensureMapLibreLoaded().then(gl => {
      if (myToken !== tripMapMountToken || !mapWrap.isConnected) return;
      if (!gl) return; // Keeps the crisp Natural Earth SVG fallback cleanly!
      const handle = mountTripFlyoverMapLibre(mapWrap, trip, {
        activeIdx: activeStop,
        showConvergence,
        useGlobe: true,
        cinematicFly: true,
        onPickStop: (idx) => {
          stopPlayback();
          activeStop = idx;
          syncActiveStopOnly(true);
        },
      });
      if (handle) {
        activeTripMap = handle;
      } else {
        // Restore SVG fallback cleanly if WebGL context failed
        mapWrap.innerHTML = buildMapSvg(trip, activeStop, showConvergence);
      }
    });
  }

  function draw() {
    destroyTripMap();
    const trip = trips[selectedTripIdx] || null;
    const stop = trip?.stops?.[activeStop] || trip?.stops?.[0] || null;
    const eventsCatalog = tree.eventsCatalog || [];

    const tripSelectHtml = trips.length > 0
      ? `<select id="trip-picker" class="studio-input" style="max-width:300px">
          ${trips.map((t, i) => `<option value="${i}" ${i === selectedTripIdx ? 'selected' : ''}>${esc(t.title)}</option>`).join('')}
        </select>`
      : `<div style="font-weight:700;font-size:14px;color:var(--ink-primary)">Create Your First Animated Trip</div>`;

    const creatorHtml = showCreator ? `
      <div class="util-card" style="margin-bottom:10px;border-color:var(--glass-border-strong)">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <h3>✨ Auto-Generate an Animated Trip</h3>
          <button id="tc-close" class="icon-close" type="button" aria-label="Close generator">✕</button>
        </div>
        <div class="seg-control seg-4" style="margin-top:2px">
          <button class="seg-btn ${creatorMode === 'itinerary' ? 'active' : ''}" data-cmode="itinerary" type="button">Itinerary</button>
          <button class="seg-btn ${creatorMode === 'photos' ? 'active' : ''}" data-cmode="photos" type="button">GPS Photos</button>
          <button class="seg-btn ${creatorMode === 'calendar' ? 'active' : ''}" data-cmode="calendar" type="button">Calendar</button>
          <button class="seg-btn ${creatorMode === 'event' ? 'active' : ''}" data-cmode="event" type="button">Event Map</button>
        </div>
        ${creatorMode === 'itinerary' ? `
          <input id="tc-itin-title" class="studio-input" type="text" placeholder="Trip title (optional, e.g. Southwest Family Road Trip 2025)" />
          <textarea id="tc-itin-text" class="studio-input" rows="3" placeholder="Denver, CO (Jun 10) -> Moab, UT (Jun 12): Arches hike -> Bryce Canyon, UT (Jun 14) -> Las Vegas, NV (Jun 16)"></textarea>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            <button id="tc-itin-go" class="btn-pill btn-pill-primary" type="button">Generate Map Trip</button>
            <button id="tc-sample-us" class="btn-pill btn-pill-secondary" type="button" style="height:30px;font-size:11.5px">Try U.S. Road Trip</button>
            <button id="tc-sample-world" class="btn-pill btn-pill-secondary" type="button" style="height:30px;font-size:11.5px">Try Ireland → Chicago</button>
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

    const viewerHtml = trip ? `
      <div id="trip-map-wrap" class="trip-map-wrap">
        ${buildMapSvg(trip, activeStop, showConvergence)}
      </div>

      <div class="trip-scrubber-row">
        ${trip.stops.map((st, idx) => `<button class="trip-pill ${idx === activeStop ? 'active' : idx < activeStop ? 'done' : ''}" data-stop-idx="${idx}" type="button" title="${esc(st.title)}">${st.mode?.emoji || '•'} ${idx + 1}</button>`).join('')}
      </div>

      <div id="trip-story-slot">${buildStoryCardHtml(stop)}</div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between">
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
                <option value="walk|On Foot|🚶">🚶 On Foot</option>
                <option value="drive|Road Trip|🚗">🚗 Road Trip</option>
                <option value="flight|Flight|✈️">✈️ Flight</option>
                <option value="pony|By Pony|🐴">🐴 By Pony</option>
                <option value="boat|By Boat|⛵">⛵ By Boat</option>
                <option value="train|By Train|🚂">🚂 By Train</option>
              </select>
              <input id="ts-highlight" class="studio-input" type="text" placeholder="Short highlight / memory…" />
            </div>
            <button id="ts-add-btn" class="btn-pill btn-pill-primary" type="button">Add Stop to Replay</button>
          </div>
        </details>
        ${registry ? `<button id="trip-save-draft" class="btn-pill btn-pill-secondary" type="button" title="Save this trip into your Vault Draft Basket (trips/*.json)">💾 Save Trip to Draft</button>` : ''}
      </div>
    ` : '<p style="color:var(--ink-secondary)">Use the auto-generator above to turn GPS photos, calendars, or a 1-line itinerary into an animated trip!</p>';

    container.innerHTML = `
      <div class="trip-topbar">
        ${tripSelectHtml}
        <div class="trip-controls">
          <button id="trip-toggle-creator" class="btn-pill ${showCreator ? 'btn-pill-primary' : 'btn-pill-secondary'}" type="button">✨ Auto-Generate</button>
          ${trip ? `
            <button id="trip-prev" class="btn-pill btn-pill-secondary" type="button" ${activeStop === 0 ? 'disabled' : ''}>←</button>
            <button id="trip-play" class="btn-pill btn-pill-primary" type="button">${playing ? 'Pause' : '▶ Play'}</button>
            <button id="trip-next" class="btn-pill btn-pill-secondary" type="button" ${activeStop >= trip.stops.length - 1 ? 'disabled' : ''}>→</button>
            <button id="trip-speed" class="btn-pill btn-pill-secondary" type="button" title="Toggle playback speed">${speedMs === 1400 ? '2×' : '1×'}</button>
          ` : ''}
        </div>
      </div>
      ${creatorHtml}
      ${viewerHtml}
    `;

    // Upgrade real-world trips to interactive 3D MapLibre GL flyovers!
    if (trip) mountRealWorldTripMap(trip);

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
      const built = buildTripFromItineraryText(txt, { title });
      if (!built || built.stops.length < 2) {
        showToast('Enter at least 2 recognizable cities or states separated by "->".');
        return;
      }
      activateNewTrip(built);
      showToast(`Generated "${built.title}" (${built.stops.length} stops, ~${built.totalMiles.toLocaleString()} mi)!`);
    });

    // Generator 2: EXIF GPS Photos
    container.querySelector('#tc-exif-files')?.addEventListener('change', async e => {
      const files = Array.from(e.target.files || []).slice(0, 30);
      if (files.length === 0) return;
      showToast(`Reading EXIF GPS from ${files.length} photo(s) locally…`);
      const items = [];
      for (const f of files) {
        const buf = await f.arrayBuffer();
        const exif = parseExifFromJpegBuffer(new Uint8Array(buf));
        const previewUrl = await new Promise(res => {
          const fr = new FileReader();
          fr.onload = () => res(String(fr.result || ''));
          fr.readAsDataURL(f);
        });
        items.push({ fileName: f.name, exif, previewUrl });
      }
      const title = container.querySelector('#tc-exif-title')?.value || '';
      const built = buildTripFromExifPhotos(items, { title });
      if (!built) {
        showToast('None of those photos contained EXIF GPS coordinates.');
        return;
      }
      activateNewTrip(built);
      showToast(`Auto-generated ${built.stops.length} stops from ${files.length} geotagged photo(s)!`);
    });

    // Generator 3: Calendar .ics or Google Calendar
    container.querySelector('#tc-ics-file')?.addEventListener('change', async e => {
      const f = e.target.files?.[0];
      if (!f) return;
      const txt = await f.text();
      const title = container.querySelector('#tc-ics-title')?.value || f.name.replace(/\.ics$/i, '');
      const built = buildTripFromIcsCalendar(txt, { title });
      if (!built) {
        showToast('No calendar events with recognizable cities or locations found in that .ics file.');
        return;
      }
      activateNewTrip(built);
      showToast(`Imported ${built.stops.length} travel stops from ${f.name}!`);
    });
    container.querySelector('#tc-gcal-btn')?.addEventListener('click', () => {
      if (onOpenGoogleCalendarImport) onOpenGoogleCalendarImport();
    });

    // Generator 4: Family Event Convergence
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

    // Playback & interaction (uses syncActiveStopOnly for buttery 60 FPS camera flyovers!)
    container.querySelector('#trip-picker')?.addEventListener('change', e => {
      stopPlayback();
      selectedTripIdx = parseInt(e.target.value, 10);
      activeStop = 0;
      draw();
    });
    container.querySelector('#trip-prev')?.addEventListener('click', () => {
      stopPlayback();
      activeStop = Math.max(0, activeStop - 1);
      syncActiveStopOnly(true);
    });
    container.querySelector('#trip-next')?.addEventListener('click', () => {
      stopPlayback();
      activeStop = Math.min(trip.stops.length - 1, activeStop + 1);
      syncActiveStopOnly(true);
    });
    container.querySelector('#trip-speed')?.addEventListener('click', () => {
      speedMs = speedMs === 2600 ? 1400 : 2600;
      if (playing) {
        clearInterval(timer);
        timer = setInterval(advance, speedMs);
      }
      syncActiveStopOnly(false);
    });
    container.querySelector('#trip-play')?.addEventListener('click', () => {
      if (playing) {
        stopPlayback();
        syncActiveStopOnly(false);
      } else {
        if (activeStop >= trip.stops.length - 1) activeStop = 0;
        playing = true;
        syncActiveStopOnly(true);
        timer = setInterval(advance, speedMs);
      }
    });
    container.querySelectorAll('[data-stop-idx]').forEach(el => {
      el.addEventListener('click', () => {
        stopPlayback();
        activeStop = parseInt(el.dataset.stopIdx, 10);
        syncActiveStopOnly(true);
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

  function advance() {
    const trip = trips[selectedTripIdx] || trips[0];
    if (trip && activeStop < trip.stops.length - 1) {
      activeStop++;
      syncActiveStopOnly(true);
    } else {
      stopPlayback();
      syncActiveStopOnly(false);
    }
  }

  draw();
}
