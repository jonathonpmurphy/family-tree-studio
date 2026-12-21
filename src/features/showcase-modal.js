/**
 * showcase-modal.js — Playable "Family Showcase" (Films, TV, Music, Publications & Awards)
 * and "On This Day / Family Pulse" Milestone Explorer.
 */

import { getWorkLinks, isMediaCreditKind, exportCalendarIcs } from '../integrations/family-utilities.js';
import { buildFamilyPulse } from '../core/family-pulse.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function extractYouTubeVideoId(url = '') {
  const s = String(url || '').trim();
  if (!s) return null;
  const m = s.match(/(?:youtube\.com\/(?:watch\?.*?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i);
  return m ? m[1] : null;
}

export function getWorkYouTubeId(work) {
  if (!work) return null;
  for (const b of getWorkLinks(work)) {
    const id = extractYouTubeVideoId(b.href);
    if (id) return id;
  }
  return null;
}

export function openFamilyShowcaseModal({ tree, openModal, closeModal, onSelectPerson, onAddWork }) {
  const items = [];
  for (const p of tree.individuals.values()) {
    for (const w of p.works || []) {
      items.push({
        personId: p.id,
        personName: p.preferredName ? `${p.preferredName} (${p.name})` : p.name,
        photoDataUrl: p.photoDataUrl || '',
        work: w,
        category: classifyWork(w.kind),
        ytId: getWorkYouTubeId(w),
      });
    }
  }

  let activeFilter = 'all';

  const host = openModal(
    '🎬 Family Showcase — Films, Music, Publications & Awards',
    `${items.length} featured credit${items.length === 1 ? '' : 's'} & accomplishment${items.length === 1 ? '' : 's'} across your family archive.`,
    '<div id="showcase-root"></div>'
  );

  const root = host.querySelector('#showcase-root');

  const draw = () => {
    const filtered = activeFilter === 'all' ? items : items.filter(it => it.category === activeFilter);
    const counts = {
      all: items.length,
      film: items.filter(i => i.category === 'film').length,
      stage: items.filter(i => i.category === 'stage').length,
      pub: items.filter(i => i.category === 'pub').length,
      award: items.filter(i => i.category === 'award').length,
    };

    root.innerHTML = `
      <div class="panel-section">
        <div class="seg-control showcase-tabs" style="display:flex;flex-wrap:wrap;gap:6px;padding:6px">
          <button class="seg-btn ${activeFilter === 'all' ? 'active' : ''}" data-sf="all" type="button" style="flex:0 1 auto;white-space:nowrap;padding:6px 11px">All (${counts.all})</button>
          <button class="seg-btn ${activeFilter === 'film' ? 'active' : ''}" data-sf="film" type="button" style="flex:0 1 auto;white-space:nowrap;padding:6px 11px">🎬 Film &amp; TV (${counts.film})</button>
          <button class="seg-btn ${activeFilter === 'stage' ? 'active' : ''}" data-sf="stage" type="button" style="flex:0 1 auto;white-space:nowrap;padding:6px 11px">🎭 Stage &amp; Music (${counts.stage})</button>
          <button class="seg-btn ${activeFilter === 'pub' ? 'active' : ''}" data-sf="pub" type="button" style="flex:0 1 auto;white-space:nowrap;padding:6px 11px">📄 Publications (${counts.pub})</button>
          <button class="seg-btn ${activeFilter === 'award' ? 'active' : ''}" data-sf="award" type="button" style="flex:0 1 auto;white-space:nowrap;padding:6px 11px">🏆 Awards (${counts.award})</button>
        </div>

        ${filtered.length === 0 ? `
          <div class="util-card" style="text-align:center;padding:24px">
            <p style="margin:0 0 10px;color:var(--ink-secondary)">No credits in this category yet.</p>
            <button id="showcase-add-first" class="btn-pill btn-pill-primary" type="button">+ Add Film, Music, Publication, or Award</button>
          </div>
        ` : `
          <div class="rich-card-list" style="max-height:58vh;overflow:auto;padding-right:4px">
            ${filtered.map((it, idx) => {
              const w = it.work;
              const metaLine = [w.venue, w.year, w.role].filter(Boolean).join(' · ');
              const badges = getWorkLinks(w);
              return `
                <div class="rich-card">
                  <div class="rich-card-head" style="align-items:flex-start;gap:8px">
                    <div>
                      <button class="map-pin-link" type="button" data-jump-person="${esc(it.personId)}" style="margin-bottom:4px;font-weight:700">
                        👤 ${esc(it.personName)}
                      </button>
                      <div><strong>${esc(w.title)}</strong></div>
                    </div>
                    <span class="sev-pill sev-info">${esc(w.kind || 'Work')}</span>
                  </div>
                  ${metaLine ? `<div class="rich-card-sub">${esc(metaLine)}</div>` : ''}
                  ${w.detail ? `<p class="rich-card-body">${esc(w.detail)}</p>` : ''}
                  <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
                    ${it.ytId ? `<button class="btn-pill btn-pill-primary" type="button" data-play-yt="${esc(it.ytId)}" data-yt-slot="sc-yt-${idx}" style="height:26px;font-size:11.5px;padding:0 10px">▶ Play Trailer / Video</button>` : ''}
                    ${badges.map(b => `<a class="map-pin-link" href="${esc(b.href)}" target="_blank" rel="noopener noreferrer">${b.icon} ${esc(b.label)} ↗</a>`).join('')}
                  </div>
                  ${it.ytId ? `<div id="sc-yt-${idx}" class="hidden" style="margin-top:10px"></div>` : ''}
                </div>`;
            }).join('')}
          </div>
        `}
      </div>`;

    root.querySelectorAll('[data-sf]').forEach(btn => {
      btn.addEventListener('click', () => { activeFilter = btn.dataset.sf; draw(); });
    });
    root.querySelectorAll('[data-jump-person]').forEach(btn => {
      btn.addEventListener('click', () => {
        closeModal();
        onSelectPerson?.(btn.dataset.jumpPerson);
      });
    });
    root.querySelectorAll('[data-play-yt]').forEach(btn => {
      btn.addEventListener('click', () => {
        const slot = root.querySelector(`#${btn.dataset.ytSlot}`);
        if (!slot) return;
        if (!slot.classList.contains('hidden')) {
          slot.innerHTML = '';
          slot.classList.add('hidden');
          btn.textContent = '▶ Play Trailer / Video';
          return;
        }
        const vid = btn.dataset.playYt;
        slot.classList.remove('hidden');
        slot.innerHTML = `<div style="position:relative;padding-bottom:56.25%;height:0;overflow:hidden;border-radius:10px;background:#000">
          <iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(vid)}?rel=0" title="Embedded media player" style="position:absolute;top:0;left:0;width:100%;height:100%;border:0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>
        </div>`;
        btn.textContent = '✕ Hide Player';
      });
    });
    root.querySelector('#showcase-add-first')?.addEventListener('click', () => {
      closeModal();
      onAddWork?.();
    });
  };
  draw();
}

function classifyWork(kind = '') {
  const k = String(kind || '').toLowerCase();
  if (/\b(film|tv|imdb|documentary|broadcast|media|press)\b/.test(k)) return 'film';
  if (/\b(stage|music|comedy|theatre|theater|podcast)\b/.test(k)) return 'stage';
  if (/\b(award|honor|emmy|prize)\b/.test(k)) return 'award';
  if (isMediaCreditKind(k)) return 'film';
  return 'pub';
}

export function openFamilyPulseModal({ tree, openModal, closeModal, showToast, onSelectPerson }) {
  const pulse = buildFamilyPulse(tree, new Date(), 21);

  const body = `
    <div class="panel-section">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <span style="font-size:12.5px;color:var(--ink-secondary)">Highlights for <strong>${esc(pulse.dateDisplay)}</strong> &amp; the next 21 days across <strong>${tree.individuals.size.toLocaleString()}</strong> family profiles.</span>
        <button id="pulse-dl-ics" class="btn-pill btn-pill-secondary" type="button" style="height:30px;font-size:12px">📅 Export Calendar (.ics)</button>
      </div>

      ${pulse.upcomingBirthdays.length > 0 ? `
        <div class="util-card">
          <h4 style="margin:0 0 8px">🎂 Birthdays Today &amp; Upcoming (${pulse.upcomingBirthdays.length})</h4>
          <div class="rich-card-list">
            ${pulse.upcomingBirthdays.slice(0, 18).map(b => `
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--border-subtle,rgba(0,0,0,0.06))">
                <div>
                  <button class="map-pin-link" type="button" data-pulse-jump="${esc(b.personId)}" style="font-weight:700">${esc(b.name)}</button>
                  <div style="font-size:11.5px;color:var(--ink-muted)">${esc(b.dateLabel)}${b.turningAge ? ` · Turning ${b.turningAge}` : ''}</div>
                </div>
                <span class="sev-pill ${b.isToday ? 'sev-ok' : 'sev-info'}">${b.isToday ? '🎉 TODAY!' : `in ${b.daysAway}d`}</span>
              </div>
            `).join('')}
          </div>
        </div>` : ''}

      ${pulse.upcomingAnniversaries.length > 0 ? `
        <div class="util-card">
          <h4 style="margin:0 0 8px">💍 Wedding Anniversaries (${pulse.upcomingAnniversaries.length})</h4>
          <div class="rich-card-list">
            ${pulse.upcomingAnniversaries.slice(0, 12).map(a => `
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--border-subtle,rgba(0,0,0,0.06))">
                <div>
                  <button class="map-pin-link" type="button" data-pulse-jump="${esc(a.personId)}" style="font-weight:700">${esc(a.couple)}</button>
                  <div style="font-size:11.5px;color:var(--ink-muted)">${esc(a.dateLabel)}${a.yearsMarried ? ` · ${a.yearsMarried} years` : ''}</div>
                </div>
                <span class="sev-pill ${a.isToday ? 'sev-ok' : 'sev-info'}">${a.isToday ? '🥂 TODAY!' : `in ${a.daysAway}d`}</span>
              </div>
            `).join('')}
          </div>
        </div>` : ''}

      ${pulse.onThisDay.length > 0 ? `
        <div class="util-card">
          <h4 style="margin:0 0 8px">📜 On This Day in Family History (${pulse.dateDisplay})</h4>
          <div class="rich-card-list">
            ${pulse.onThisDay.slice(0, 15).map(ev => `
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;padding:6px 0;border-bottom:1px solid var(--border-subtle,rgba(0,0,0,0.06))">
                <div>
                  <button class="map-pin-link" type="button" data-pulse-jump="${esc(ev.personId)}" style="font-weight:600">${ev.icon} ${esc(ev.headline)}</button>
                  ${ev.sub ? `<div style="font-size:11.5px;color:var(--ink-muted)">${esc(ev.sub)}</div>` : ''}
                </div>
                ${ev.yearsAgo ? `<span style="font-size:11px;color:var(--ink-muted);white-space:nowrap">${ev.yearsAgo} yrs ago</span>` : ''}
              </div>
            `).join('')}
          </div>
        </div>` : ''}

      ${pulse.totalHighlights === 0 ? `<div class="util-card"><p style="margin:0;color:var(--ink-secondary)">No dated birthdays or historical anniversaries fall within the next 21 days on this tree.</p></div>` : ''}
    </div>`;

  const host = openModal('🎂 Family Pulse — On This Day & Upcoming Milestones', 'Never miss a birthday, anniversary, or piece of family history.', body);

  host.querySelectorAll('[data-pulse-jump]').forEach(btn => {
    btn.addEventListener('click', () => {
      closeModal();
      onSelectPerson?.(btn.dataset.pulseJump);
    });
  });

  host.querySelector('#pulse-dl-ics')?.addEventListener('click', () => {
    const ics = exportCalendarIcs(tree);
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(tree.meta?.treeName || 'family').toLowerCase().replace(/[^a-z0-9-]+/g, '-')}-milestones.ics`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    showToast('Exported family birthdays & anniversaries (.ics)!');
  });
}
