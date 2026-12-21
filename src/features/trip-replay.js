/**
 * trip-replay.js — Interactive Animated Trip & Travel Replay Studio.
 * Showcases Bilbo Baggins's canonical "There and Back Again" (S.R. 1341-1342) journey on the Shire Demo
 * AND deterministically builds playable Life Journey / Travel Replays for ANY person in any .ged file!
 * Features: animated SVG map route, Home-to-Event convergence arcs, transport mode icons,
 * Play/Pause/Scrub/Speed controls, synchronized story cards, and interactive "+ Add Highlight".
 */

import { buildTripFromPerson } from '../core/analytics.js';
import { displayName } from '../core/gedcom-parser.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function buildMapSvg(trip, activeIdx, showConvergence) {
  const stops = trip.stops || [];
  const isME = trip.mapTheme === 'middle-earth';
  const W = 720, H = 330;
  const px = (pct) => (pct / 100) * W;
  const py = (pct) => (pct / 100) * H;

  // Stylized cartographic terrain silhouettes (Middle-earth or World Atlas aesthetic)
  const terrain = isME
    ? `<g opacity="0.28" fill="none" stroke="#8C7A5B" stroke-width="1.2">
        <!-- Shire Hills -->
        <path d="M 35 165 Q 85 135 135 165 Q 175 182 215 162" stroke-width="1.3"/>
        <!-- Misty Mountains spine -->
        <path d="M 342 40 L 356 82 L 346 118 L 368 158 L 355 215 L 372 285" stroke="#5A4F3C" stroke-width="2.2" stroke-dasharray="3 2"/>
        <path d="M 332 76 L 346 52 L 360 76 M 345 128 L 360 98 L 374 128 M 348 184 L 364 152 L 380 184" stroke="#6E5F47" stroke-width="1.3"/>
        <!-- Mirkwood canopy -->
        <ellipse cx="508" cy="138" rx="68" ry="48" fill="#5D755A" fill-opacity="0.26" stroke="#4D664A" stroke-dasharray="4 3"/>
        <!-- Lonely Mountain (Erebor) -->
        <polygon points="612,92 628,58 644,92" fill="#8C7A5B" fill-opacity="0.3" stroke="#5A4F3C" stroke-width="1.6"/>
        <!-- Forest River & Long Lake -->
        <path d="M 548 104 Q 572 114 590 120" stroke="#4D788D" stroke-width="2.2"/>
        <ellipse cx="594" cy="124" rx="14" ry="8" fill="#4D788D" fill-opacity="0.35" stroke="#4D788D"/>
      </g>
      <g font-family="Newsreader, Georgia, serif" font-style="italic" font-size="11" fill="#6F634D" opacity="0.82">
        <text x="64" y="198">The Shire</text>
        <text x="304" y="256">Misty Mountains</text>
        <text x="480" y="198">Mirkwood</text>
        <text x="598" y="48">Erebor</text>
      </g>`
    : `<g opacity="0.2" fill="none" stroke="#64748B" stroke-width="1">
        <ellipse cx="360" cy="165" rx="310" ry="125" stroke-dasharray="4 4"/>
        <line x1="40" y1="165" x2="680" y2="165" stroke-dasharray="3 5"/>
        <line x1="360" y1="24" x2="360" y2="306" stroke-dasharray="3 5"/>
      </g>`;

  // Optional Home-to-Event Convergence arcs (with staggered non-overlapping labels)
  let convSvg = '';
  if (showConvergence && trip.convergenceHomes?.length && stops[0]) {
    const destX = px(stops[0].x), destY = py(stops[0].y);
    trip.convergenceHomes.forEach((h, idx) => {
      const sx = px(h.x), sy = py(h.y);
      const mx = (sx + destX) / 2, my = Math.min(sy, destY) - 24;
      const labelDy = idx === 0 ? 18 : idx === 1 ? -11 : 17;
      const anchor = idx === 1 ? 'start' : 'middle';
      const labelX = idx === 1 ? Math.max(12, sx - 24) : sx;
      convSvg += `<path d="M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${destX.toFixed(1)} ${destY.toFixed(1)}" fill="none" stroke="#9B7A38" stroke-width="1.5" stroke-dasharray="4 3" opacity="0.82"/>
      <circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="4" fill="#9B7A38"/>
      <text x="${labelX.toFixed(1)}" y="${(sy + labelDy).toFixed(1)}" text-anchor="${anchor}" font-size="9.5" font-weight="600" fill="#785B22" font-family="Plus Jakarta Sans, sans-serif">${esc(h.name)}</text>`;
    });
  }

  // Full route faint track + completed route solid emerald track
  let fullPath = '';
  let activePath = '';
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i], b = stops[i + 1];
    const x1 = px(a.x), y1 = py(a.y), x2 = px(b.x), y2 = py(b.y);
    const isReturn = i === stops.length - 2 && Math.abs(x2 - px(stops[0].x)) < 10 && x1 > x2 + 120;
    const mx = (x1 + x2) / 2;
    const my = isReturn ? Math.max(y1, y2) + 74 : Math.min(y1, y2) - 18;
    const seg = `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)} `;
    fullPath += seg;
    if (i < activeIdx) activePath += seg;
  }

  // Stop markers
  let dots = '';
  stops.forEach((st, idx) => {
    const x = px(st.x), y = py(st.y);
    const isCur = idx === activeIdx;
    const isDone = idx < activeIdx;
    const dy = (idx === stops.length - 1 && stops.length > 2 && st.y === stops[0].y) ? 14 : 0;
    const cx = x, cy = y + dy;

    if (isCur) {
      dots += `<g class="trip-stop-dot" data-stop-idx="${idx}" style="cursor:pointer">
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="15" fill="rgba(30,66,55,0.16)"/>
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
  const shortTitle = cur ? (cur.title || '').replace(/\s*\([^)]*\)\s*/g, '').trim() : '';
  const pillText = shortTitle.length > 34 ? `${shortTitle.slice(0, 33)}…` : shortTitle;
  const pillW = Math.max(120, Math.min(256, pillText.length * 6.5 + 26));
  const halfPill = pillW / 2;
  const badgeX = cur ? Math.max(halfPill + 10, Math.min(W - halfPill - 10, px(cur.x))) : W / 2;
  const badgeY = cur ? Math.max(26, py(cur.y) - 24) : 40;

  return `<svg viewBox="0 0 ${W} ${H}" class="trip-map-svg" role="img" aria-label="${esc(trip.title)} map">
    <defs>
      <linearGradient id="tripParchment" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${isME ? '#F7F0DF' : '#F4F7FA'}"/>
        <stop offset="100%" stop-color="${isME ? '#EAE0C9' : '#E7EEF5'}"/>
      </linearGradient>
    </defs>
    <rect x="0" y="0" width="${W}" height="${H}" rx="14" fill="url(#tripParchment)" stroke="rgba(155,122,56,0.34)" stroke-width="1.2"/>
    ${terrain}
    ${convSvg}
    <path d="${fullPath}" fill="none" stroke="#9B8D72" stroke-width="2.2" stroke-dasharray="5 5" opacity="0.65"/>
    ${activePath ? `<path d="${activePath}" fill="none" stroke="#1E4237" stroke-width="3.2" stroke-linecap="round"/>` : ''}
    ${dots}
    ${cur ? `<g transform="translate(${badgeX.toFixed(1)}, ${badgeY.toFixed(1)})">
      <rect x="${(-halfPill).toFixed(1)}" y="-14" width="${pillW.toFixed(1)}" height="22" rx="11" fill="#1E4237" fill-opacity="0.94"/>
      <text x="0" y="1" text-anchor="middle" font-size="10.5" font-weight="600" fill="#F8F4EA" font-family="Plus Jakarta Sans, sans-serif">${esc(pillText)}</text>
    </g>` : ''}
  </svg>`;
}

export function renderTripReplayModal({ tree, rootId, maskLiving, openModal, showToast, onCleanupRegister }) {
  // Build list of available trips: vault trips (like Bilbo's Hobbit Quest!) + current focus person's life journey
  const trips = [...(tree.trips || [])];
  const focusTrip = buildTripFromPerson(tree, rootId, maskLiving);
  if (focusTrip && focusTrip.stops.length >= 2) trips.push(focusTrip);

  if (trips.length === 0) {
    openModal('Animated Trip Replay', 'No multi-stop trips recorded yet.', '<p>Load a tree with residences or open the Shire Demo to experience Bilbo\'s animated Hobbit journey!</p>');
    return;
  }

  let selectedTripIdx = 0;
  let activeStop = 0;
  let playing = false;
  let speedMs = 2400;
  let showConvergence = true;
  let timer = null;

  const stopPlayback = () => {
    playing = false;
    if (timer) { clearInterval(timer); timer = null; }
  };
  if (onCleanupRegister) onCleanupRegister(stopPlayback);

  openModal(
    'Animated Trip & Journey Replay',
    'Step through animated routes, transport modes, and story highlights — or add your own travel memories.',
    '<div id="trip-replay-root"></div>'
  );

  const container = document.getElementById('trip-replay-root');

  function draw() {
    const trip = trips[selectedTripIdx] || trips[0];
    const stop = trip.stops[activeStop] || trip.stops[0];

    const tripSelectHtml = trips.length > 1
      ? `<select id="trip-picker" class="studio-input" style="max-width:340px">
          ${trips.map((t, i) => `<option value="${i}" ${i === selectedTripIdx ? 'selected' : ''}>${esc(t.title)}</option>`).join('')}
        </select>`
      : `<div style="font-weight:700;font-size:14px;color:var(--ink-primary)">${esc(trip.title)}</div>`;

    container.innerHTML = `
      <div class="trip-topbar">
        ${tripSelectHtml}
        <div class="trip-controls">
          <button id="trip-prev" class="btn-pill btn-pill-secondary" type="button" ${activeStop === 0 ? 'disabled' : ''}>←</button>
          <button id="trip-play" class="btn-pill btn-pill-primary" type="button">${playing ? 'Pause' : '▶ Play Journey'}</button>
          <button id="trip-next" class="btn-pill btn-pill-secondary" type="button" ${activeStop >= trip.stops.length - 1 ? 'disabled' : ''}>→</button>
          <button id="trip-speed" class="btn-pill btn-pill-secondary" type="button" title="Toggle playback speed">${speedMs === 1200 ? '2×' : '1×'}</button>
        </div>
      </div>

      <div class="trip-map-wrap">
        ${buildMapSvg(trip, activeStop, showConvergence)}
      </div>

      <div class="trip-scrubber-row">
        ${trip.stops.map((st, idx) => `<button class="trip-pill ${idx === activeStop ? 'active' : idx < activeStop ? 'done' : ''}" data-stop-idx="${idx}" type="button" title="${esc(st.title)}">${st.mode?.emoji || '•'} ${idx + 1}</button>`).join('')}
      </div>

      ${stop ? `<div class="trip-story-card">
        <div class="trip-card-head">
          <div>
            <div class="trip-eyebrow">${esc([stop.date, stop.chapter || stop.subtitle, stop.region].filter(Boolean).join(' · '))}</div>
            <h3 class="trip-stop-title">${esc(stop.title)}</h3>
          </div>
          <span class="sev-pill sev-info">${stop.mode?.emoji || '🧭'} ${esc(stop.mode?.label || 'Journey')}</span>
        </div>
        <p class="trip-stop-body">${esc(stop.story)}</p>
        ${stop.highlight ? `<div class="trip-highlight"><strong>Highlight:</strong> ${esc(stop.highlight)}</div>` : ''}
      </div>` : ''}

      <details class="trip-add-details">
        <summary>+ Add a custom memory or travel stop to this trip</summary>
        <div class="trip-add-form">
          <div class="kinship-grid">
            <input id="ts-title" class="studio-input" type="text" placeholder="Place name (e.g. Bree — Prancing Pony)" />
            <input id="ts-date" class="studio-input" type="text" placeholder="Date (e.g. 29 Sep 1341)" />
          </div>
          <div class="kinship-grid">
            <select id="ts-mode" class="studio-input">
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
    `;

    container.querySelector('#trip-picker')?.addEventListener('change', e => {
      stopPlayback();
      selectedTripIdx = parseInt(e.target.value, 10);
      activeStop = 0;
      draw();
    });
    container.querySelector('#trip-prev')?.addEventListener('click', () => {
      stopPlayback();
      activeStop = Math.max(0, activeStop - 1);
      draw();
    });
    container.querySelector('#trip-next')?.addEventListener('click', () => {
      stopPlayback();
      activeStop = Math.min(trip.stops.length - 1, activeStop + 1);
      draw();
    });
    container.querySelector('#trip-speed')?.addEventListener('click', () => {
      speedMs = speedMs === 2400 ? 1200 : 2400;
      if (playing) {
        clearInterval(timer);
        timer = setInterval(advance, speedMs);
      }
      draw();
    });
    container.querySelector('#trip-play')?.addEventListener('click', () => {
      if (playing) {
        stopPlayback();
      } else {
        if (activeStop >= trip.stops.length - 1) activeStop = 0;
        playing = true;
        timer = setInterval(advance, speedMs);
      }
      draw();
    });
    container.querySelectorAll('[data-stop-idx]').forEach(el => {
      el.addEventListener('click', () => {
        stopPlayback();
        activeStop = parseInt(el.dataset.stopIdx, 10);
        draw();
      });
    });
    container.querySelector('#ts-add-btn')?.addEventListener('click', () => {
      const title = container.querySelector('#ts-title').value.trim();
      const date = container.querySelector('#ts-date').value.trim();
      const highlight = container.querySelector('#ts-highlight').value.trim();
      const [id, label, emoji] = container.querySelector('#ts-mode').value.split('|');
      if (!title) { showToast('Enter a place name for the stop.'); return; }
      const last = trip.stops[trip.stops.length - 1] || { x: 50, y: 50 };
      trip.stops.push({
        id: `custom_${Date.now()}`,
        title,
        date: date || 'Custom Stop',
        mode: { id, label, emoji },
        x: Math.max(12, Math.min(88, (last.x + 12) % 84 + 8)),
        y: Math.max(20, Math.min(78, 30 + (trip.stops.length * 13) % 42)),
        story: highlight || `Added stop in ${title}.`,
        highlight,
      });
      activeStop = trip.stops.length - 1;
      draw();
      showToast(`Added "${title}" to the Trip Replay!`);
    });
  }

  function advance() {
    const trip = trips[selectedTripIdx] || trips[0];
    if (activeStop < trip.stops.length - 1) {
      activeStop++;
      draw();
    } else {
      stopPlayback();
      draw();
    }
  }

  draw();
}
