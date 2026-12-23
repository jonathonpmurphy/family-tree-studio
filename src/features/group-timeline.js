/**
 * group-timeline.js — Multi-Person Interactive Story Timeline (2-12 People).
 * Shows parallel "Shared Years" lifeline swimlanes, live age-at-year inspector,
 * one-tap family presets, and an interleaved chronological milestone storybook with historical anchors.
 */

import { buildGroupStoryTimeline } from '../core/analytics.js';
import { displayName, getParentPair, getSpousesAndChildren } from '../core/gedcom-parser.js';
import { enhancePersonSelect } from './person-picker.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function renderGroupTimelineModal({ tree, rootId, maskLiving, openModal, onJumpPerson }) {
  const root = tree.individuals.get(rootId) || tree.list[0];
  const isShire = tree.list.some(p => p.origin?.countryCode === 'SHIRE');

  // Smart default group: on Shire demo -> Bilbo + Frodo + Samwise; otherwise Focus + Parents!
  const defaultIds = [];
  if (isShire && tree.individuals.has('@I21@') && tree.individuals.has('@I1@') && tree.individuals.has('@I37@')) {
    defaultIds.push('@I21@', '@I1@', '@I37@');
  } else if (root) {
    defaultIds.push(root.id);
    const { father, mother } = getParentPair(root, tree.families, tree.individuals);
    if (father) defaultIds.push(father.id);
    if (mother) defaultIds.push(mother.id);
    if (defaultIds.length === 1) {
      for (const g of getSpousesAndChildren(root, tree.families, tree.individuals)) {
        if (g.spouse) defaultIds.push(g.spouse.id);
        for (const ch of g.children.slice(0, 2)) defaultIds.push(ch.id);
      }
    }
  }

  let selectedIds = [...new Set(defaultIds)];
  let probeYear = null;

  openModal(
    'Multi-Person Story Timeline',
    'Compare parallel lifelines, discover exact shared years, and read interleaved family milestones side by side.',
    '<div id="group-tl-root"></div>'
  );

  const container = document.getElementById('group-tl-root');
  const sortedPeople = tree.list
    .filter(p => !(maskLiving && p.isLiving))
    .slice()
    .sort((a, b) => displayName(a, maskLiving).localeCompare(displayName(b, maskLiving)));

  function pickPreset(kind) {
    if (!root) return;
    const ids = [root.id];
    if (kind === 'fellowship' && isShire) {
      selectedIds = ['@I21@', '@I1@', '@I37@', '@I26@', '@I32@'].filter(id => tree.individuals.has(id));
    } else if (kind === 'parents') {
      const { father, mother } = getParentPair(root, tree.families, tree.individuals);
      if (father) ids.push(father.id);
      if (mother) ids.push(mother.id);
      selectedIds = ids;
    } else if (kind === 'line') {
      let cur = root;
      for (let i = 0; i < 4; i++) {
        const { father, mother } = getParentPair(cur, tree.families, tree.individuals);
        const next = father || mother;
        if (!next) break;
        ids.push(next.id);
        cur = next;
      }
      selectedIds = ids;
    } else if (kind === 'nuclear') {
      for (const g of getSpousesAndChildren(root, tree.families, tree.individuals)) {
        if (g.spouse) ids.push(g.spouse.id);
        for (const ch of g.children.slice(0, 5)) ids.push(ch.id);
      }
      selectedIds = [...new Set(ids)];
    }
    probeYear = null;
    draw();
  }

  function draw() {
    const isDarkTheme = typeof document !== 'undefined' && (
      ['emerald', 'midnight'].includes(document.documentElement?.dataset?.theme || '') ||
      document.body?.classList?.contains('theme-dark')
    );
    const adaptColorForDark = (col) => {
      if (!isDarkTheme || !col) return col;
      const upper = String(col).toUpperCase();
      if (upper === '#1E4237') return '#66C79F';
      if (upper === '#2D5A70') return '#6CB4D8';
      if (upper === '#9F5456') return '#E58A8D';
      if (upper === '#7B5B84') return '#C49FD0';
      return col;
    };
    const data = buildGroupStoryTimeline(tree, selectedIds, { maskLiving });
    for (const p of data.people) p.displayColor = adaptColorForDark(p.color);
    const span = Math.max(1, data.maxYear - data.minYear);
    const pct = (y) => Math.max(0, Math.min(100, ((y - data.minYear) / span) * 100));
    const currentProbe = probeYear ?? (data.overlap.start ? Math.round((data.overlap.start + data.overlap.end) / 2) : Math.round((data.minYear + data.maxYear) / 2));

    const overlapBanner = data.people.length >= 2
      ? (data.overlap.years > 0
        ? `<div class="overlap-banner"><strong>${data.overlap.years} Shared Years Together</strong> <span>(${data.overlap.start} – ${data.overlap.end}) across all ${data.people.length} selected people</span></div>`
        : `<div class="overlap-banner"><strong>Spanning ${data.maxYear - data.minYear} Years</strong> <span>(${data.minYear} – ${data.maxYear}) across ${data.people.length} generations</span></div>`)
      : '';

    const swimlanes = data.people.map(p => {
      const left = pct(p.startYear);
      const width = Math.max(3, pct(p.endYear) - left);
      const ageAtProbe = p.birthYear && currentProbe >= p.birthYear && currentProbe <= p.endYear
        ? `Age ${currentProbe - p.birthYear}`
        : (p.birthYear && currentProbe < p.birthYear ? 'Not yet born' : 'Passed');
      return `<div class="swim-row" data-swim-pid="${esc(p.id)}" data-swim-start="${p.startYear}" data-swim-end="${p.endYear}" data-swim-living="${p.isLiving ? '1' : '0'}">
        <div class="swim-label">
          <span class="swim-dot" style="background:${p.displayColor}"></span>
          <button class="swim-name-btn" data-jump-pid="${esc(p.id)}" type="button">${esc(p.name)}</button>
          <span class="swim-age">${esc(ageAtProbe)}</span>
        </div>
        <div class="swim-track">
          ${data.overlap.years > 0 ? `<div class="swim-overlap-band" style="left:${pct(data.overlap.start).toFixed(1)}%;width:${(pct(data.overlap.end) - pct(data.overlap.start)).toFixed(1)}%"></div>` : ''}
          <div class="swim-bar" style="left:${left.toFixed(1)}%;width:${width.toFixed(1)}%;background:${p.displayColor}">
            <span>${p.startYear}–${p.endYear}</span>
          </div>
          <div class="swim-cursor" style="left:${pct(currentProbe).toFixed(1)}%"></div>
        </div>
      </div>`;
    }).join('');

    const feed = data.milestones.slice(0, 60).map(m => {
      if (m.type === 'era') {
        return `<div class="gtl-era"><span>${esc(m.date)}</span><strong>${esc(m.label)}</strong></div>`;
      }
      const mCol = adaptColorForDark(m.color);
      return `<div class="gtl-item ${m.type === 'story' ? 'gtl-story' : ''}">
        <span class="gtl-dot" style="background:${mCol}"></span>
        <div class="gtl-content">
          <div class="gtl-head">
            <span class="gtl-who" style="color:${mCol}">${esc(m.personName)}${m.age !== null ? ` · Age ${m.age}` : ''}</span>
            <span class="tl-date">${esc(m.date)}</span>
          </div>
          <div class="gtl-title">${esc(m.label)}</div>
          ${m.detail ? `<div class="gtl-detail">${esc(m.detail)}</div>` : ''}
          ${m.place ? `<div class="gtl-place">${esc(m.place)}</div>` : ''}
        </div>
      </div>`;
    }).join('');

    container.innerHTML = `
      <div class="gtl-presets">
        ${isShire ? `<button class="rel-chip" data-preset="fellowship" type="button">Bilbo + Frodo + Sam + Merry + Pippin</button>` : ''}
        <button class="rel-chip" data-preset="parents" type="button">Focus + Parents</button>
        <button class="rel-chip" data-preset="line" type="button">4-Gen Direct Line</button>
        <button class="rel-chip" data-preset="nuclear" type="button">Spouse &amp; Children</button>
      </div>

      <div class="gtl-picker-row">
        <div class="rel-chips" style="flex:1">
          ${data.people.map(p => `<span class="rel-chip" style="border-left:3px solid ${p.displayColor}"><span>${esc(p.name)}</span><button class="chip-x" data-rm-pid="${esc(p.id)}" type="button" aria-label="Remove ${esc(p.name)}">✕</button></span>`).join('')}
        </div>
        <select id="gtl-add-select" class="studio-input" style="max-width:220px">
          <option value="">+ Add person to group…</option>
          ${sortedPeople.filter(p => !selectedIds.includes(p.id)).slice(0, 200).map(p => `<option value="${esc(p.id)}">${esc(displayName(p, maskLiving))}${p.birth?.date?.year ? ` (${p.birth.date.year})` : ''}</option>`).join('')}
        </select>
      </div>

      ${overlapBanner}

      <div class="swim-box">
        <div class="swim-probe-bar">
          <span class="section-label">Inspect Year: <strong id="gtl-probe-readout" style="color:var(--forest)">${currentProbe}</strong></span>
          <input id="gtl-year-slider" class="studio-range" style="max-width:260px" type="range" min="${data.minYear}" max="${data.maxYear}" value="${currentProbe}" />
        </div>
        ${swimlanes}
      </div>

      <div class="insp-section">
        <h3>Shared Milestone Storybook (${data.milestones.length})</h3>
        <div class="gtl-feed">${feed || '<p style="color:var(--ink-muted)">No dated milestones found for the selected group.</p>'}</div>
      </div>
    `;

    container.querySelectorAll('[data-preset]').forEach(btn => {
      btn.addEventListener('click', () => pickPreset(btn.dataset.preset));
    });
    container.querySelectorAll('[data-rm-pid]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (selectedIds.length <= 1) return;
        selectedIds = selectedIds.filter(id => id !== btn.dataset.rmPid);
        draw();
      });
    });
    const gtlAddSel = container.querySelector('#gtl-add-select');
    if (gtlAddSel) {
      enhancePersonSelect(gtlAddSel, sortedPeople.filter(p => !selectedIds.includes(p.id)), {
        maskLiving,
        placeholder: '+ Type a name to add to timeline…',
        allowClear: false,
        resetAfterPick: true,
      });
    }
    gtlAddSel?.addEventListener('change', e => {
      const id = e.target.value;
      if (id && !selectedIds.includes(id)) {
        selectedIds.push(id);
        draw();
      }
    });
    container.querySelector('#gtl-year-slider')?.addEventListener('input', e => {
      probeYear = parseInt(e.target.value, 10);
      const readout = container.querySelector('#gtl-probe-readout');
      if (readout) readout.textContent = String(probeYear);
      const curPct = pct(probeYear).toFixed(1) + '%';
      container.querySelectorAll('.swim-row').forEach(rowEl => {
        const cur = rowEl.querySelector('.swim-cursor');
        if (cur) cur.style.left = curPct;
        const ageEl = rowEl.querySelector('.swim-age');
        if (ageEl) {
          const sY = parseInt(rowEl.dataset.swimStart, 10);
          const eY = parseInt(rowEl.dataset.swimEnd, 10);
          const isLiv = rowEl.dataset.swimLiving === '1';
          ageEl.textContent = probeYear < sY
            ? `born in ${sY - probeYear}y`
            : probeYear > eY && !isLiv
              ? `passed ${probeYear - eY}y ago`
              : `age ${probeYear - sY}`;
        }
      });
    });
    container.querySelectorAll('[data-jump-pid]').forEach(btn => {
      btn.addEventListener('click', () => onJumpPerson(btn.dataset.jumpPid));
    });
  }

  draw();
}
