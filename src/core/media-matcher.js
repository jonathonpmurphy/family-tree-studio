/**
 * media-matcher.js — Zero-Dependency Companion Media Folder Auto-Matcher.
 * Matches a local folder of photos & scanned records (e.g. RootsMagic TreeShare `<Tree>_media/`,
 * Family Tree Maker media folder, Gramps media, or a plain folder of named family photos)
 * to every person and OBJE record in a loaded GEDCOM tree — 100% locally in RAM.
 *
 * Matching Priority:
 *   Tier 1: Exact basename match against GEDCOM OBJE `FILE` path (handles Windows C:\... & Mac /Users/...)
 *   Tier 2: Extension-agnostic normalized stem match against OBJE `FILE` (e.g. .j2k vs .jpg)
 *   Tier 3: Embedded Ancestry/RootsMagic `_OID` UUID match
 *   Tier 4: Normalized OBJE `TITL` match
 *   Tier 5: Direct person name or GEDCOM ID filename fallback (e.g. "Jane_Doe.jpg" or "I1.jpg")
 */

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|bmp|avif|jfif)$/i;
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const DOCUMENT_HINT_RE = /\b(census|certificate|death\s*cert|birth\s*cert|marriage\s*cert|draft|registration|index|manifest|record|newspaper|clipping|obituary|headstone|gravestone|grave|tombstone|deed|will|probate|social\s*security|ssdi|directory|passenger\s*list|baptism|certificate|license|application)\b/i;

export function extractBasename(pathStr) {
  const s = String(pathStr || '').trim();
  if (!s) return '';
  const noQuery = s.split('?')[0].split('#')[0];
  const parts = noQuery.split(/[\\/]+/).filter(Boolean);
  const raw = parts[parts.length - 1] || '';
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

export function normalizeMediaStem(nameOrPath) {
  const base = extractBasename(nameOrPath) || String(nameOrPath || '').trim();
  const noExt = base.replace(/\.[a-z0-9]{1,5}$/i, '');
  return noExt
    .toLowerCase()
    .replace(/['’"`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isSupportedBrowserImage(fileName, mimeType = '') {
  if (mimeType && /^image\/(jpeg|jpg|png|webp|gif|bmp|avif)/i.test(mimeType)) return true;
  return IMAGE_EXT_RE.test(String(fileName || ''));
}

export function isLikelyDocumentScan(mediaObj = null, fileName = '') {
  const mtype = String(mediaObj?.mtype || '').toLowerCase();
  const form = String(mediaObj?.form || '').toLowerCase();
  if (form === 'pdf' || mtype === 'document' || mtype === 'record') return true;
  const combined = `${mediaObj?.title || ''} ${mediaObj?.description || ''} ${extractBasename(mediaObj?.file || '')} ${fileName || ''}`;
  return DOCUMENT_HINT_RE.test(combined);
}

/**
 * Selects the single best circular avatar portrait from a person's matched media items.
 * Prefers RootsMagic/FTM `_PRIM Y`, then non-document portraits, avoiding replacing
 * a clean monogram with a census sheet or vital certificate unless explicitly marked `_PRIM Y`.
 */
export function selectPrimaryPortrait(matches = [], person = null) {
  if (!matches || matches.length === 0) return null;

  // Priority 1: Explicit _PRIM Y marker (RootsMagic / Family Tree Maker profile photo)
  const explicitPrim = matches.find(m => m.mediaObj?.isPrimary);
  if (explicitPrim) return explicitPrim;

  // Priority 2: Direct person-level non-document portrait
  const nonDocDirect = matches.filter(m => !m.mediaObj?.fromEvent && !isLikelyDocumentScan(m.mediaObj, m.fileEntry?.name));
  if (nonDocDirect.length > 0) {
    const taggedPortrait = nonDocDirect.find(m => String(m.mediaObj?.mtype || '').toLowerCase() === 'portrait');
    if (taggedPortrait) return taggedPortrait;
    const pNameStem = normalizeMediaStem(person?.name || '');
    if (pNameStem) {
      const named = nonDocDirect.find(m =>
        normalizeMediaStem(m.mediaObj?.title || '').includes(pNameStem) ||
        normalizeMediaStem(m.fileEntry?.name || '').includes(pNameStem)
      );
      if (named) return named;
    }
    return nonDocDirect[0];
  }

  // Priority 3: Event-level non-document photo (e.g. wedding/family photo)
  const nonDocAny = matches.find(m => !isLikelyDocumentScan(m.mediaObj, m.fileEntry?.name));
  if (nonDocAny) return nonDocAny;

  return null;
}

/**
 * Pure multi-tier matcher linking an array of file descriptors (`{ name, webkitRelativePath?, type?, ref }`)
 * against all individuals and their `OBJE` media entries in a parsed GEDCOM tree.
 */
export function matchCompanionMediaFiles(tree, fileEntries = []) {
  const byBasename = new Map();
  const byStem = new Map();
  const byUuid = new Map();
  const imageEntries = [];

  for (const entry of fileEntries || []) {
    const name = extractBasename(entry?.name || entry?.webkitRelativePath || '');
    if (!name || name.startsWith('.')) continue;
    if (!isSupportedBrowserImage(name, entry?.type || '')) continue;

    const normalized = {
      name,
      relativePath: entry.webkitRelativePath || name,
      type: entry.type || '',
      ref: entry.ref ?? entry,
    };
    imageEntries.push(normalized);

    const lowerBase = name.toLowerCase();
    if (!byBasename.has(lowerBase)) byBasename.set(lowerBase, normalized);

    const stem = normalizeMediaStem(name);
    if (stem && !byStem.has(stem)) byStem.set(stem, normalized);

    const uuidMatch = name.match(UUID_RE) || normalized.relativePath.match(UUID_RE);
    if (uuidMatch) {
      const uid = uuidMatch[0].toLowerCase();
      if (!byUuid.has(uid)) byUuid.set(uid, normalized);
    }
  }

  const matchedPeople = new Map();
  const usedFiles = new Set();
  let totalMediaMatched = 0;
  let portraitsMatched = 0;
  let documentsMatched = 0;

  for (const person of tree.individuals.values()) {
    const personMatches = [];
    const seenFileNames = new Set();

    // Step A: Match every OBJE record attached to this person
    for (let idx = 0; idx < (person.media || []).length; idx++) {
      const m = person.media[idx];
      let hit = null;
      let tier = 0;

      // Tier 1: Exact basename match on OBJE FILE
      if (m.file) {
        const base = extractBasename(m.file).toLowerCase();
        if (base && byBasename.has(base)) {
          hit = byBasename.get(base);
          tier = 1;
        }
      }
      // Tier 2: Extension-agnostic stem match on OBJE FILE (e.g. .j2k vs .jpg)
      if (!hit && m.file) {
        const fStem = normalizeMediaStem(m.file);
        if (fStem && byStem.has(fStem)) {
          hit = byStem.get(fStem);
          tier = 2;
        }
      }
      // Tier 3: Ancestry / RootsMagic _OID UUID match
      if (!hit && m.oid) {
        const oid = String(m.oid).toLowerCase().trim();
        if (byUuid.has(oid)) {
          hit = byUuid.get(oid);
          tier = 3;
        }
      }
      // Tier 4: OBJE Title normalized stem match (even when Ancestry web export left FILE blank!)
      if (!hit && m.title) {
        const tStem = normalizeMediaStem(m.title);
        if (tStem && tStem.length >= 4 && byStem.has(tStem)) {
          hit = byStem.get(tStem);
          tier = 4;
        }
      }

      if (hit) {
        usedFiles.add(hit.name.toLowerCase());
        seenFileNames.add(hit.name.toLowerCase());
        totalMediaMatched++;
        if (isLikelyDocumentScan(m, hit.name)) documentsMatched++;
        personMatches.push({ mediaIndex: idx, mediaObj: m, fileEntry: hit, tier });
      }
    }

    // Step B (Tier 5 Fallback): Direct filename match on person's full name or GEDCOM ID
    // (works even on plain photo folders with zero OBJE tags!)
    const idStem = person.id.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    const nameStem = normalizeMediaStem(person.name || '');
    const directCandidate =
      (idStem && byStem.get(idStem)) ||
      (nameStem && nameStem.length >= 5 && byStem.get(nameStem)) ||
      null;

    if (directCandidate && !seenFileNames.has(directCandidate.name.toLowerCase())) {
      usedFiles.add(directCandidate.name.toLowerCase());
      seenFileNames.add(directCandidate.name.toLowerCase());
      totalMediaMatched++;
      const syntheticMedia = {
        id: `matched_${person.id}`,
        file: directCandidate.name,
        title: person.name,
        mtype: 'portrait',
        isPrimary: false,
        fromEvent: false,
      };
      personMatches.push({ mediaIndex: -1, mediaObj: syntheticMedia, fileEntry: directCandidate, tier: 5 });
    }

    if (personMatches.length > 0) {
      const primary = selectPrimaryPortrait(personMatches, person);
      if (primary) portraitsMatched++;
      matchedPeople.set(person.id, { primary, mediaMatches: personMatches });
    }
  }

  return {
    matchedPeople,
    stats: {
      totalImagesScanned: imageEntries.length,
      totalMediaMatched,
      portraitsMatched,
      documentsMatched,
      peopleMatched: matchedPeople.size,
      unmatchedFilesCount: Math.max(0, imageEntries.length - usedFiles.size),
    },
  };
}

/**
 * Builds an ordered, deduplicated gallery slide list for a person's lightbox viewer:
 *   1. Active Profile Portrait (preferring high-res primary media with photoDataUrl fallback)
 *   2. Additional personal/family photos (non-documents)
 *   3. Archival scans & documents (birth certificates, interment cards, census pages)
 */
export function buildPersonLightboxSlides(person, opts = {}) {
  if (!person) return [];
  const personName = opts.personName || person.preferredName || person.name || 'Person';
  const lifespan = opts.lifespan || '';
  const mediaList = Array.isArray(person.media) ? person.media : [];

  const slides = [];
  const seenUrls = new Set();

  const primaryIdx = mediaList.findIndex(m => m && m.isPrimary && m.previewUrl);
  const primaryMedia = primaryIdx >= 0 ? mediaList[primaryIdx] : null;

  if (primaryMedia) {
    seenUrls.add(primaryMedia.previewUrl);
    slides.push({
      url: primaryMedia.previewUrl,
      fallbackUrl: person.photoDataUrl || '',
      thumbUrl: person.photoDataUrl || primaryMedia.previewUrl,
      title: primaryMedia.title && primaryMedia.title !== personName ? `${personName} — ${primaryMedia.title}` : personName,
      subtitle: ['Profile Portrait', primaryMedia.description, lifespan].filter(Boolean).join(' · '),
      badge: 'Portrait',
      mediaIdx: primaryIdx,
      isCurrentPortrait: true,
      isDocument: false,
    });
  } else if (person.photoDataUrl) {
    seenUrls.add(person.photoDataUrl);
    slides.push({
      url: person.photoDataUrl,
      fallbackUrl: '',
      thumbUrl: person.photoDataUrl,
      title: personName,
      subtitle: ['Profile Portrait', lifespan].filter(Boolean).join(' · '),
      badge: 'Portrait',
      mediaIdx: -1,
      isCurrentPortrait: true,
      isDocument: false,
    });
  }

  const extraPhotos = [];
  const extraDocs = [];
  mediaList.forEach((m, idx) => {
    if (!m || !m.previewUrl || seenUrls.has(m.previewUrl)) return;
    seenUrls.add(m.previewUrl);
    const isDoc = m.isDocument ?? isLikelyDocumentScan(m, m.file);
    const slide = {
      url: m.previewUrl,
      fallbackUrl: '',
      thumbUrl: m.previewUrl,
      title: m.title || m.file || (isDoc ? 'Archival Document' : 'Family Photo'),
      subtitle: [personName, m.description, isDoc ? 'Archival Scan' : 'Photo'].filter(Boolean).join(' · '),
      badge: isDoc ? 'Scan' : 'Photo',
      mediaIdx: idx,
      isCurrentPortrait: false,
      isDocument: Boolean(isDoc),
    };
    if (isDoc) extraDocs.push(slide);
    else extraPhotos.push(slide);
  });

  slides.push(...extraPhotos, ...extraDocs);
  return slides;
}

