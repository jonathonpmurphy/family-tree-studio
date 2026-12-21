/**
 * events-modal.js — Family Events, Paperless Post / Evite Guest List CSV Exporter,
 * and Guided Google Photos Live Album Setup Helper.
 */

import { displayName } from '../core/gedcom-parser.js';
import { exportHouseholdMailingCsv } from '../integrations/family-utilities.js';
import { buildConvergenceHomesFromEvent } from '../core/geo-atlas.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function downloadFile(content, filename, mime = 'text/csv;charset=utf-8') {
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

/**
 * Pure helper generating a Paperless Post / Evite / Partiful compatible Guest List CSV
 * for an event's invited guest IDs (deduplicating married couples sharing a household!).
 */
export function buildEventGuestListCsv(tree, guestIds = []) {
  const subset = guestIds.map(id => tree.individuals.get(id)).filter(Boolean);
  if (subset.length === 0) return 'Household / Guest Name,Email,Address,Party Size\n';
  const subMap = new Map(subset.map(p => [p.id, p]));
  const subTree = { ...tree, list: subset, individuals: subMap };
  return exportHouseholdMailingCsv(subTree, { livingOnly: false });
}

export function renderEventsModal({ tree, openModal, showToast, onOpenTrip }) {
  const events = tree.eventsCatalog || (tree.eventsCatalog = []);
  let selectedIdx = 0;

  openModal(
    'Family Events, Invites & Live Albums',
    'Plan reunions or holiday gatherings, export Paperless Post / Evite guest lists, and set up auto-updating Google Photos Live Albums.',
    '<div id="events-modal-root"></div>'
  );

  const root = document.getElementById('events-modal-root');

  function draw() {
    const ev = events[selectedIdx] || null;
    const guestPeople = ev ? (ev.guestIds || []).map(id => tree.individuals.get(id)).filter(Boolean) : [];
    const petNames = ev?.petNames || [];

    const tabsHtml = events.length > 0
      ? `<div class="rel-chips" style="margin-bottom:8px">
          ${events.map((e, i) => `<button class="rel-chip ${i === selectedIdx ? 'rel-chip-accent' : ''}" data-evt-idx="${i}" type="button"><strong>${esc(e.title.slice(0, 34))}</strong> <small>${esc(e.date || '')}</small></button>`).join('')}
        </div>`
      : '';

    const activeCard = ev ? `
      <div class="trip-story-card">
        <div class="trip-card-head">
          <div>
            <div class="trip-eyebrow">${esc([ev.date, ev.location].filter(Boolean).join(' · '))}</div>
            <h3 class="trip-stop-title">${esc(ev.title)}</h3>
          </div>
          <span class="sev-pill sev-info">${guestPeople.length} Guests</span>
        </div>
        ${ev.description ? `<p class="trip-stop-body">${esc(ev.description)}</p>` : ''}
        <div class="rel-chips" style="margin-top:10px">
          ${guestPeople.slice(0, 14).map(p => `<button class="rel-chip" type="button" data-modal-jump="${esc(p.id)}"><span>${esc(displayName(p, false))}</span></button>`).join('')}
          ${petNames.map(pn => `<span class="rel-chip">🐾 ${esc(pn)}</span>`).join('')}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
          <button id="ev-guest-csv" class="btn-pill btn-pill-primary" type="button">Export Guest List CSV (Paperless Post / Evite)</button>
          ${(ev.convergenceTripId || ev.location) ? `<button id="ev-open-trip" class="btn-pill btn-pill-secondary" type="button">🗺️ Open Convergence Map</button>` : ''}
        </div>
      </div>

      <div class="util-card" style="margin-top:10px">
        <h3>📸 Guided Google Photos Live Album Setup</h3>
        <p>Google Photos' auto-add face-group albums are created inside Google Photos. Follow this 15-second checklist, then paste your album link below so every family member can jump right in:</p>
        <ol class="source-list" style="font-size:12.5px;padding-left:18px;margin:0;gap:4px">
          <li>Open <a class="ext-link" href="https://photos.google.com/albums" target="_blank" rel="noopener noreferrer">Google Photos → Create Album → Select people &amp; pets ↗</a></li>
          <li>Check these exact faces &amp; pets to auto-add: <strong>${esc([...guestPeople.slice(0, 8).map(p => displayName(p, false)), ...petNames].join(', ') || 'Invited Family Members')}</strong></li>
          <li>Turn on <strong>Share</strong> and paste the link below to save it on this event.</li>
        </ol>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px">
          <input id="ev-album-url" class="studio-input" style="flex:1;min-width:180px" type="url" value="${esc(ev.liveAlbumUrl || '')}" placeholder="https://photos.app.goo.gl/…" />
          <button id="ev-save-album" class="btn-pill btn-pill-secondary" type="button">Save Album Link</button>
          ${ev.liveAlbumUrl ? `<a class="btn-pill btn-pill-primary" href="${esc(ev.liveAlbumUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Open Album ↗</a>` : ''}
        </div>
      </div>
    ` : '<p style="color:var(--ink-secondary)">No family events added yet. Create one below!</p>';

    root.innerHTML = `
      ${tabsHtml}
      ${activeCard}
      <details class="trip-add-details" style="margin-top:10px">
        <summary>+ Plan a new family event or holiday gathering</summary>
        <div class="trip-add-form">
          <div class="kinship-grid">
            <input id="ne-title" class="studio-input" type="text" placeholder="Event name (e.g. Christmas Eve 2026)" />
            <input id="ne-date" class="studio-input" type="text" placeholder="Date (e.g. 24 Dec 2026)" />
          </div>
          <input id="ne-loc" class="studio-input" type="text" placeholder="Location (e.g. Denver, CO)" />
          <textarea id="ne-desc" class="studio-input" rows="2" placeholder="Notes, schedule, or food potluck details…"></textarea>
          <button id="ne-create" class="btn-pill btn-pill-primary" type="button">Create Family Event</button>
        </div>
      </details>
    `;

    root.querySelectorAll('[data-evt-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedIdx = parseInt(btn.dataset.evtIdx, 10);
        draw();
      });
    });
    root.querySelector('#ev-guest-csv')?.addEventListener('click', () => {
      const csv = buildEventGuestListCsv(tree, ev.guestIds || []);
      const slug = (ev.id || 'event').replace(/[^a-z0-9-]+/gi, '-');
      downloadFile(csv, `${slug}-guest-list.csv`, 'text/csv;charset=utf-8');
      showToast('Exported deduplicated Guest List CSV for Paperless Post / Evite!');
    });
    root.querySelector('#ev-open-trip')?.addEventListener('click', () => {
      if (ev.convergenceTripId) {
        onOpenTrip?.(null);
        return;
      }
      const generated = buildConvergenceHomesFromEvent(tree, ev);
      if (generated) {
        onOpenTrip?.(generated);
      } else {
        showToast('Could not map event location — try adding a city and state.');
      }
    });
    root.querySelector('#ev-save-album')?.addEventListener('click', () => {
      const url = root.querySelector('#ev-album-url').value.trim();
      ev.liveAlbumUrl = url;
      draw();
      showToast(url ? 'Saved Google Photos Live Album link on event!' : 'Cleared album link.');
    });
    root.querySelector('#ne-create')?.addEventListener('click', () => {
      const title = root.querySelector('#ne-title').value.trim();
      if (!title) { showToast('Enter an event name.'); return; }
      const livingIds = tree.list.filter(p => p.isLiving).slice(0, 24).map(p => p.id);
      events.push({
        id: `evt_${Date.now()}`,
        title,
        date: root.querySelector('#ne-date').value.trim() || 'Upcoming',
        location: root.querySelector('#ne-loc').value.trim() || '',
        description: root.querySelector('#ne-desc').value.trim() || '',
        guestIds: livingIds.length ? livingIds : tree.list.slice(0, 12).map(p => p.id),
        petNames: (tree.pets || []).map(pt => pt.name),
        liveAlbumUrl: '',
      });
      selectedIdx = events.length - 1;
      draw();
      showToast(`Created "${title}"!`);
    });
  }

  draw();
}
