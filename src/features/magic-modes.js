/**
 * magic-modes.js — Multi-Generational "Magic" Modes:
 * 1) Heirloom Theater: Chrome-free living-room TV / iPad ambient documentary slideshow cycling
 *    portraits, Life Stories, pets, works, and heirlooms serenely.
 * 2) Kids' Ancestry Explorer Scavenger Hunt & "On This Day" Milestone Finder.
 */

import { displayName, formatLifespan } from '../core/gedcom-parser.js';
import { generateLifeStory, computeVeteransRoll, computeFamilyEchoes } from '../core/analytics.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Pure deterministic quest generator for any loaded tree (Shire Demo OR real family .ged!).
 */
export function buildFamilyQuests(tree, maskLiving = false) {
  const quests = [];
  const echoes = computeFamilyEchoes(tree, maskLiving);
  const vets = computeVeteransRoll(tree, maskLiving);

  if (echoes.longestLived[0]) {
    const top = echoes.longestLived[0];
    quests.push({
      id: 'q-longest',
      emoji: '🌟',
      prompt: `Find the longest-lived relative in the tree (${top.age} years old!)`,
      hint: `Surname: ${tree.individuals.get(top.id)?.surname || 'Look in earlier generations'}`,
      answerId: top.id,
      answerName: top.name,
    });
  }

  if (vets[0]) {
    quests.push({
      id: 'q-veteran',
      emoji: '🎖️',
      prompt: 'Find a documented military veteran or defender on the Honor Roll',
      hint: vets[0].records[0]?.detail || 'Look for service records',
      answerId: vets[0].id,
      answerName: vets[0].name,
    });
  }

  const withPet = tree.list.find(p => !(maskLiving && p.isLiving) && p.pets?.length > 0);
  if (withPet) {
    quests.push({
      id: 'q-pet',
      emoji: '🐾',
      prompt: `Find the keeper of beloved family pet "${withPet.pets[0].name}"`,
      hint: `${withPet.pets[0].species || 'Companion'} · look for the 🐾 badge`,
      answerId: withPet.id,
      answerName: displayName(withPet, maskLiving),
    });
  }

  const earliest = tree.list
    .filter(p => !(maskLiving && p.isLiving) && p.birth?.date?.year)
    .sort((a, b) => a.birth.date.year - b.birth.date.year)[0];
  if (earliest) {
    quests.push({
      id: 'q-earliest',
      emoji: '📜',
      prompt: `Find the earliest recorded ancestor (born ${earliest.birth.date.year})`,
      hint: earliest.birth?.place || 'Deepest branch of the tree',
      answerId: earliest.id,
      answerName: displayName(earliest, maskLiving),
    });
  }

  const withWorkOrTravel = tree.list.find(p => !(maskLiving && p.isLiving) && (p.works?.length > 0 || (p.events?.length || 0) >= 4));
  if (withWorkOrTravel) {
    quests.push({
      id: 'q-author',
      emoji: '📖',
      prompt: withWorkOrTravel.works?.length
        ? `Find the author of "${withWorkOrTravel.works[0].title}"`
        : 'Find a well-traveled relative with 4+ documented life milestones',
      hint: withWorkOrTravel.birth?.place || 'Check the Life Story drawer',
      answerId: withWorkOrTravel.id,
      answerName: displayName(withWorkOrTravel, maskLiving),
    });
  }

  return quests;
}

/**
 * Pure helper finding birthdays/anniversaries matching today's month (or current date).
 */
export function findOnThisMonthMilestones(tree, refDate = new Date(), maskLiving = false) {
  const month = refDate.getMonth() + 1;
  const day = refDate.getDate();
  const hits = [];
  for (const p of tree.list) {
    if (maskLiving && p.isLiving) continue;
    if (p.birth?.date?.month === month) {
      hits.push({
        exactToday: p.birth.date.day === day,
        personId: p.id,
        name: displayName(p, maskLiving),
        label: 'Birthday',
        date: p.birth.date.raw,
        day: p.birth.date.day || 0,
      });
    }
  }
  hits.sort((a, b) => (b.exactToday - a.exactToday) || (a.day - b.day));
  return hits;
}

export function renderQuestsAndOnThisDayModal({ tree, maskLiving, openModal, closeModal, onJumpPerson }) {
  const quests = buildFamilyQuests(tree, maskLiving);
  const discovered = new Set();
  const now = new Date();
  const monthName = now.toLocaleString('en-US', { month: 'long' });
  const monthHits = findOnThisMonthMilestones(tree, now, maskLiving);

  openModal(
    'Family Quests & On This Day',
    'Kid-friendly ancestry scavenger hunt for gatherings — plus this month\'s family birthdays and milestones.',
    '<div id="quests-modal-root"></div>'
  );

  const root = document.getElementById('quests-modal-root');

  function draw() {
    root.innerHTML = `
      <div class="overlap-banner">
        <strong>Explorer Progress: ${discovered.size} / ${quests.length} Discovered</strong>
        <span>Tap a quest hint or reveal to jump straight to that relative on the tree!</span>
      </div>
      <div class="audit-list">
        ${quests.map(q => {
          const done = discovered.has(q.id);
          return `<div class="util-card" style="gap:6px">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
              <strong>${q.emoji} ${esc(q.prompt)}</strong>
              <span class="sev-pill ${done ? 'sev-info' : ''}">${done ? '✓ Found' : 'Quest'}</span>
            </div>
            <div style="font-size:12px;color:var(--ink-secondary)">Hint: ${esc(q.hint)}</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              ${done
                ? `<button class="btn-pill btn-pill-primary" data-quest-jump="${esc(q.answerId)}" type="button">Jump to ${esc(q.answerName)} →</button>`
                : `<button class="btn-pill btn-pill-secondary" data-quest-reveal="${esc(q.id)}" type="button">Reveal &amp; Collect Badge</button>`}
            </div>
          </div>`;
        }).join('')}
      </div>

      <div class="insp-section" style="margin-top:12px">
        <h3>🎂 Birthdays in ${esc(monthName)} (${monthHits.length})</h3>
        ${monthHits.length
          ? `<div class="rel-chips">${monthHits.slice(0, 16).map(h => `<button class="rel-chip ${h.exactToday ? 'rel-chip-accent' : ''}" type="button" data-quest-jump="${esc(h.personId)}"><strong>${esc(h.name)}</strong> <small>${esc(h.date)}</small></button>`).join('')}</div>`
          : `<p style="margin:0;font-size:12.5px;color:var(--ink-muted)">No recorded ${esc(monthName)} birthdays in this tree (try April or September on the Shire Vault!).</p>`}
      </div>
    `;

    root.querySelectorAll('[data-quest-reveal]').forEach(btn => {
      btn.addEventListener('click', () => {
        discovered.add(btn.dataset.questReveal);
        draw();
      });
    });
    root.querySelectorAll('[data-quest-jump]').forEach(btn => {
      btn.addEventListener('click', () => {
        closeModal();
        onJumpPerson(btn.dataset.questJump);
      });
    });
  }

  draw();
}

export function launchHeirloomTheater({ tree, maskLiving }) {
  // Prioritize people with portraits, stories, works, heirlooms, or pets so the TV slideshow glows!
  const slides = tree.list
    .filter(p => !(maskLiving && p.isLiving))
    .slice()
    .sort((a, b) => {
      const score = p => (p.photoDataUrl ? 8 : 0) + (p.stories?.length ? 4 : 0) + (p.works?.length ? 3 : 0) + (p.pets?.length ? 2 : 0) + Math.min(3, p.events?.length || 0);
      return score(b) - score(a);
    })
    .slice(0, 24);

  if (slides.length === 0) return;

  let idx = 0;
  let playing = true;
  let timer = null;

  const overlay = document.createElement('div');
  overlay.className = 'theater-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', 'Heirloom Theater Slideshow');
  document.body.appendChild(overlay);

  const cleanup = () => {
    if (timer) clearInterval(timer);
    window.removeEventListener('keydown', onKey);
    overlay.remove();
  };

  const onKey = (e) => {
    if (e.key === 'Escape') cleanup();
    else if (e.key === 'ArrowRight') { idx = (idx + 1) % slides.length; draw(); }
    else if (e.key === 'ArrowLeft') { idx = (idx - 1 + slides.length) % slides.length; draw(); }
    else if (e.key === ' ') { e.preventDefault(); togglePlay(); }
  };
  window.addEventListener('keydown', onKey);

  function togglePlay() {
    playing = !playing;
    if (timer) { clearInterval(timer); timer = null; }
    if (playing) timer = setInterval(() => { idx = (idx + 1) % slides.length; draw(); }, 6000);
    draw();
  }

  function draw() {
    const p = slides[idx];
    const story = generateLifeStory(p, tree, maskLiving);
    const quote = p.stories?.[0]?.body || story.notes?.[0] || story.summary;
    const extras = [
      ...(p.pets || []).map(pt => `🐾 ${pt.name}`),
      ...(p.works || []).map(w => `📖 ${w.title}`),
      ...(p.heirlooms || []).map(hl => `✦ ${hl.name}`),
    ].slice(0, 3);

    overlay.innerHTML = `
      <div class="theater-chrome-top">
        <span class="theater-brand">${esc(tree.meta?.treeName || 'Family Archive')} · Heirloom Theater</span>
        <div class="theater-controls">
          <button id="th-prev" class="theater-btn" type="button" aria-label="Previous">←</button>
          <button id="th-play" class="theater-btn" type="button">${playing ? 'Pause' : 'Play'}</button>
          <button id="th-next" class="theater-btn" type="button" aria-label="Next">→</button>
          <button id="th-close" class="theater-btn theater-btn-exit" type="button" aria-label="Exit Theater">✕ Exit</button>
        </div>
      </div>

      <div class="theater-stage">
        <div class="theater-portrait-ring">
          ${p.photoDataUrl
            ? `<img src="${p.photoDataUrl}" alt="${esc(story.name)}" />`
            : `<span class="theater-monogram">${esc(story.name.split(/\s+/).map(x => x[0]).slice(0, 2).join('').toUpperCase())}</span>`}
        </div>
        <div class="theater-copy">
          <div class="theater-era">${esc([formatLifespan(p, maskLiving), p.birth?.place].filter(Boolean).join(' · '))}</div>
          <h2 class="theater-name">${esc(story.name)}</h2>
          <p class="theater-quote">${esc(quote)}</p>
          ${extras.length ? `<div class="theater-badges">${extras.map(x => `<span>${esc(x)}</span>`).join('')}</div>` : ''}
        </div>
      </div>

      <div class="theater-progress">Slide ${idx + 1} of ${slides.length} · Use ← / → or Esc to exit</div>
    `;

    overlay.querySelector('#th-prev').addEventListener('click', () => { idx = (idx - 1 + slides.length) % slides.length; draw(); });
    overlay.querySelector('#th-next').addEventListener('click', () => { idx = (idx + 1) % slides.length; draw(); });
    overlay.querySelector('#th-play').addEventListener('click', togglePlay);
    overlay.querySelector('#th-close').addEventListener('click', cleanup);
  }

  draw();
  timer = setInterval(() => { idx = (idx + 1) % slides.length; draw(); }, 6000);
}
