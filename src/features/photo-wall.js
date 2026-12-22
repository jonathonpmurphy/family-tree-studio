/**
 * photo-wall.js — "Faces Across Time" Living Photo Wall & Archival Scrapbook View.
 *
 * Collects portraits, gallery photos/scans, and beloved family pets across the active tree,
 * supporting instant filters (All, Portraits, Scans & Gallery, Pets, At My Age, Has Stories/Voices)
 * and search by name, surname, decade, or place.
 */

import { displayName } from '../core/gedcom-parser.js';
import { computeKinshipPath, computeLifeOverlap } from '../core/kinship-path.js';

function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function birthYearOf(p) {
  if (Number.isFinite(p?.birth?.date?.year)) return p.birth.date.year;
  return Number.isFinite(p?.birthYear) ? p.birthYear : null;
}

function deathYearOf(p) {
  if (Number.isFinite(p?.death?.date?.year)) return p.death.date.year;
  return Number.isFinite(p?.deathYear) ? p.deathYear : null;
}

function estimateViewerAge(anchorPerson, currentYear = new Date().getFullYear()) {
  const bY = birthYearOf(anchorPerson);
  const dY = deathYearOf(anchorPerson);
  if (!anchorPerson || bY == null) return null;
  if (bY < 1600) {
    return dY != null
      ? Math.max(1, Math.round((dY - bY) / 2))
      : 33;
  }
  const endYr = dY != null ? dY : currentYear;
  return Math.max(1, endYr - bY);
}

/**
 * Pure data collector for the Living Photo Wall (easily unit-tested in Node!).
 */
export function collectPhotoWallItems(tree, {
  anchorId = null,
  maskLiving = false,
  usePreferredNames = true,
  filter = 'all',
  query = '',
  currentYear = new Date().getFullYear(),
} = {}) {
  if (!tree?.individuals) return { items: [], counts: { all: 0, portraits: 0, gallery: 0, pets: 0, atMyAge: 0, stories: 0 }, targetAge: null };

  const anchor = anchorId ? tree.individuals.get(anchorId) : null;
  const targetAge = estimateViewerAge(anchor, currentYear);
  const ageTolerance = targetAge != null ? (targetAge < 18 ? 2 : 8) : 8;

  const raw = [];
  const seenUrls = new Set();

  for (const person of tree.individuals.values()) {
    if (maskLiving && person.isLiving) continue;
    const pName = displayName(person, maskLiving, { usePreferredNames });
    const pBirth = birthYearOf(person);
    const kin = anchor && anchor.id !== person.id ? computeKinshipPath(tree, anchor.id, person.id, 10) : null;
    const ov = anchor && anchor.id !== person.id ? computeLifeOverlap(anchor, person, { currentYear, maskLiving }) : null;
    const hasStories = Boolean((person.stories?.length || 0) > 0 || (person.notes?.length || 0) > 0);
    const hasAudio = Boolean(person.stories?.some(s => s?.audioDataUrl || s?.audioPath || s?.transcript));
    const place = person.birth?.place || person.events?.find(e => e.place)?.place || '';

    // 1. Primary Portrait
    if (person.photoDataUrl && !seenUrls.has(`${person.id}::${person.photoDataUrl}`)) {
      seenUrls.add(`${person.id}::${person.photoDataUrl}`);
      const photoYear = pBirth != null ? pBirth + 28 : null;
      const decade = pBirth != null ? `${Math.floor(pBirth / 10) * 10}s` : '';
      const estAge = pBirth != null && photoYear != null ? Math.max(0, photoYear - pBirth) : null;
      const isAgeMatch = targetAge != null && estAge != null && Math.abs(estAge - targetAge) <= ageTolerance;
      raw.push({
        id: `portrait:${person.id}`,
        kind: 'portrait',
        personId: person.id,
        title: pName,
        subtitle: [pBirth ? `b. ${pBirth}` : '', kin?.shortBadge || ''].filter(Boolean).join(' · '),
        overlap: ov?.shortLabel || '',
        caption: place,
        decade,
        year: pBirth,
        src: person.photoDataUrl,
        hasStories,
        hasAudio,
        isAgeMatch,
        searchBlob: `${pName} ${person.surname || ''} ${place} ${decade} ${kin?.shortBadge || ''}`.toLowerCase(),
      });
    }

    // 2. Gallery photos & archival scans (supports both person.media and person.gallery)
    const combinedMedia = [
      ...(Array.isArray(person.media) ? person.media.map((m, idx) => ({ ...m, _mediaIndex: idx })) : []),
      ...(Array.isArray(person.gallery) ? person.gallery.map(g => ({ ...g, _mediaIndex: -1 })) : []),
    ];
    for (let i = 0; i < combinedMedia.length; i++) {
      const g = combinedMedia[i];
      const src = g?.previewUrl || g?.dataUrl || g?.url || '';
      if (!src || /\.pdf(\?|$)/i.test(src) || seenUrls.has(`${person.id}::${src}`)) continue;
      seenUrls.add(`${person.id}::${src}`);
      const yMatch = String(g.date || g.year || g.caption || g.title || '').match(/\b(1[2-9]\d{2}|20[0-2]\d)\b/);
      const yr = yMatch ? parseInt(yMatch[1], 10) : null;
      const estAge = (yr != null && pBirth != null && yr >= pBirth) ? yr - pBirth : null;
      const isAgeMatch = targetAge != null && estAge != null && Math.abs(estAge - targetAge) <= ageTolerance;
      const decade = yr != null ? `${Math.floor(yr / 10) * 10}s` : '';
      raw.push({
        id: `gallery:${person.id}:${i}`,
        kind: 'gallery',
        personId: person.id,
        mediaIndex: g._mediaIndex ?? -1,
        title: g.caption || g.title || `${pName} — Archive Photo`,
        subtitle: [pName, yr ? String(yr) : '', estAge != null ? `age ~${estAge}` : ''].filter(Boolean).join(' · '),
        overlap: kin?.shortBadge || '',
        caption: g.place || place,
        decade,
        year: yr ?? pBirth,
        src,
        hasStories,
        hasAudio,
        isAgeMatch,
        searchBlob: `${pName} ${g.caption || ''} ${g.title || ''} ${g.place || ''} ${decade}`.toLowerCase(),
      });
    }

    // 3. Family Pets
    for (let i = 0; i < (person.pets || []).length; i++) {
      const pt = person.pets[i];
      const petSrc = pt?.photoDataUrl || pt?.photoUrl || '';
      if (!petSrc) continue;
      const key = `pet::${(pt.id || pt.name || '').toLowerCase()}::${petSrc.slice(0, 64)}`;
      if (seenUrls.has(key)) continue;
      seenUrls.add(key);
      const decade = Number.isFinite(pt.birthYear) ? `${Math.floor(pt.birthYear / 10) * 10}s` : '';
      raw.push({
        id: `pet:${person.id}:${pt.id || i}`,
        kind: 'pet',
        personId: person.id,
        petId: pt.id || pt.name || '',
        title: `🐾 ${pt.name || 'Family Pet'}`,
        subtitle: [pt.species || 'Companion', `with ${pName}`].filter(Boolean).join(' · '),
        overlap: pt.birthYear ? `${pt.birthYear}${pt.deathYear ? `–${pt.deathYear}` : '–'}` : '',
        caption: pt.notes || '',
        decade,
        year: pt.birthYear ?? null,
        src: petSrc,
        hasStories: Boolean(pt.notes),
        hasAudio: false,
        isAgeMatch: false,
        searchBlob: `pet ${pt.name || ''} ${pt.species || ''} ${pName} ${pt.notes || ''}`.toLowerCase(),
      });
    }
  }

  // Sort: portraits & pets with most recent or anchor first, then chronological
  raw.sort((a, b) => {
    if (a.personId === anchorId && b.personId !== anchorId) return -1;
    if (b.personId === anchorId && a.personId !== anchorId) return 1;
    const rank = { portrait: 0, pet: 1, gallery: 2 };
    if (rank[a.kind] !== rank[b.kind]) return rank[a.kind] - rank[b.kind];
    return (b.year ?? -9999) - (a.year ?? -9999);
  });

  const counts = {
    all: raw.length,
    portraits: raw.filter(x => x.kind === 'portrait').length,
    gallery: raw.filter(x => x.kind === 'gallery').length,
    pets: raw.filter(x => x.kind === 'pet').length,
    atMyAge: raw.filter(x => x.isAgeMatch).length,
    stories: raw.filter(x => x.hasStories).length,
  };

  const q = String(query || '').trim().toLowerCase();
  const filtered = raw.filter(it => {
    if (filter === 'portraits' && it.kind !== 'portrait') return false;
    if (filter === 'gallery' && it.kind !== 'gallery') return false;
    if (filter === 'pets' && it.kind !== 'pet') return false;
    if (filter === 'atMyAge' && !it.isAgeMatch) return false;
    if (filter === 'stories' && !it.hasStories) return false;
    if (q && !it.searchBlob.includes(q)) return false;
    return true;
  });

  return { items: filtered, counts, targetAge };
}

/**
 * Mounts the interactive Living Photo Wall into a container element.
 */
export function renderPhotoWallInto(container, tree, {
  anchorId = null,
  maskLiving = false,
  usePreferredNames = true,
  activeFilter = 'all',
  searchQuery = '',
  onFilterChange = () => {},
  onSearchChange = () => {},
  onSelectPerson = () => {},
  onOpenLightbox = () => {},
} = {}) {
  if (!container) return;
  const { items, counts, targetAge } = collectPhotoWallItems(tree, {
    anchorId,
    maskLiving,
    usePreferredNames,
    filter: activeFilter,
    query: searchQuery,
  });

  const filters = [
    { id: 'all', label: `All (${counts.all})` },
    { id: 'portraits', label: `Portraits (${counts.portraits})` },
    { id: 'gallery', label: `Scans & Gallery (${counts.gallery})` },
    { id: 'pets', label: `🐾 Pets (${counts.pets})` },
    ...(targetAge != null ? [{ id: 'atMyAge', label: `At My Age ~${targetAge} (${counts.atMyAge})` }] : []),
    { id: 'stories', label: `🎙️ Stories (${counts.stories})` },
  ];

  const TRANSPARENT_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const cardsHtml = items.length === 0
    ? `<div class="pw-empty">
        <div class="pw-empty-icon">🖼️</div>
        <div class="pw-empty-title">No matching photos in this filter yet</div>
        <p class="pw-empty-sub">Switch filters above, clear search, or tap any relative’s profile to add portraits, scans, or pet photos.</p>
      </div>`
    : items.slice(0, 180).map((it, idx) => {
      const needsAuth = /\/api\/vaults\/[^/]+\/file\//.test(it.src);
      const imgAttrs = needsAuth
        ? `src="${TRANSPARENT_PIXEL}" data-auth-src="${escHtml(it.src)}"`
        : `src="${escHtml(it.src)}"`;
      return `
      <article class="pw-card ${it.kind === 'pet' ? 'pw-card-pet' : ''}" data-pw-idx="${idx}" data-person-id="${escHtml(it.personId)}">
        <button class="pw-img-btn" type="button" data-pw-open="${idx}" aria-label="View ${escHtml(it.title)} full size">
          <img ${imgAttrs} alt="${escHtml(it.title)}" loading="lazy" />
          ${it.decade ? `<span class="pw-decade">${escHtml(it.decade)}</span>` : ''}
          ${it.hasAudio ? `<span class="pw-audio-pill" title="Includes Voice Oral History">🎙️</span>` : ''}
        </button>
        <div class="pw-meta">
          <div class="pw-title-row">
            <button class="pw-name-btn" type="button" data-pw-person="${escHtml(it.personId)}">${escHtml(it.title)}</button>
          </div>
          ${it.subtitle ? `<div class="pw-sub">${escHtml(it.subtitle)}</div>` : ''}
          ${it.overlap ? `<div class="pw-overlap">${escHtml(it.overlap)}</div>` : ''}
        </div>
      </article>
    `;
    }).join('');

  container.innerHTML = `
    <div class="pw-shell">
      <div class="pw-header">
        <div>
          <h2 class="pw-heading">Faces Across Time</h2>
          <p class="pw-subheading">Browse portraits, historical scans &amp; beloved pets across ${escHtml(tree?.meta?.treeName || 'your family archive')}.</p>
        </div>
        <div class="pw-search-wrap">
          <input id="pw-search-input" class="pw-search-input" type="search" placeholder="Search name, decade (1940s), or town…" value="${escHtml(searchQuery)}" aria-label="Filter photo wall" />
        </div>
      </div>
      <div class="pw-filter-bar" role="tablist" aria-label="Photo wall filters">
        ${filters.map(f => `<button class="pw-filter-chip ${f.id === activeFilter ? 'active' : ''}" data-pw-filter="${f.id}" type="button" role="tab" aria-selected="${f.id === activeFilter}">${escHtml(f.label)}</button>`).join('')}
      </div>
      <div class="pw-grid">
        ${cardsHtml}
      </div>
    </div>
  `;

  container.querySelectorAll('[data-pw-filter]').forEach(btn => {
    btn.addEventListener('click', () => onFilterChange(btn.dataset.pwFilter));
  });

  const searchInput = container.querySelector('#pw-search-input');
  searchInput?.addEventListener('input', () => {
    onSearchChange(searchInput.value);
  });

  container.querySelectorAll('[data-pw-person]').forEach(btn => {
    btn.addEventListener('click', () => onSelectPerson(btn.dataset.pwPerson));
  });

  container.querySelectorAll('[data-pw-open]').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.pwOpen, 10);
      const lbItems = items.slice(0, 180).map(it => ({
        url: it.src,
        caption: [it.title, it.subtitle, it.caption].filter(Boolean).join(' — '),
        personId: it.personId,
        petId: it.petId || '',
        mediaIndex: it.mediaIndex ?? -1,
      }));
      onOpenLightbox(lbItems, idx, items[idx]?.personId);
    });
  });
}
