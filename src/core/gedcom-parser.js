/**
 * gedcom-parser.js — Fast, 100% client-side GEDCOM 5.5.1 & 7.0 parser.
 * v3 upgrades:
 * - Namespaced Entity IDs (`vaultId:nodeId`) for zero-leakage multi-tree federation
 * - Automatic Ancestry.com deep-link extraction (`HEAD._TREE.RIN` + `INDI @P...@` + `SOUR._APID`)
 * - Full media (`OBJE`), address (`ADDR`), physical description (`DSCR`), military (`_MILT`),
 *   stories, pets, works, heirlooms, DNA summaries, and typed relation edge slots.
 */

import { detectPlaceOrigin } from './places.js';

const MONTH_MAP = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const EVENT_LABELS = {
  BIRT: 'Birth',
  BAPM: 'Baptism',
  CHR: 'Christening',
  RESI: 'Residence',
  OCCU: 'Occupation',
  GRAD: 'Graduation',
  _MILT: 'Military Service',
  IMMI: 'Immigration',
  EMIG: 'Emigration',
  NATU: 'Naturalization',
  CENS: 'Census',
  MARR: 'Marriage',
  DIV: 'Divorce',
  DEAT: 'Death',
  BURI: 'Burial',
  PROB: 'Probate',
  FACT: 'Fact',
  EVEN: 'Event',
  TITL: 'Title',
  DSCR: 'Physical Description',
  EDUC: 'Education',
  RELI: 'Religion',
};

export function parseGedcomDate(raw) {
  if (!raw || typeof raw !== 'string') {
    return { raw: '', year: null, endYear: null, month: null, day: null, sortKey: null, approx: false, display: '' };
  }
  const s = raw.trim();
  const approx = /^(abt|about|est|cal|bef|before|aft|after|bet|between|c\.|ca\.|~)/i.test(s);

  const yearMatches = s.match(/\b(\d{3,4})\b/g);
  let year = null;
  let endYear = null;
  if (yearMatches) {
    for (const ym of yearMatches) {
      const n = parseInt(ym, 10);
      if (n >= 100 && n <= 3500) {
        if (year === null) {
          year = n;
        } else if (n > year && (endYear === null || n > endYear)) {
          endYear = n;
        }
      }
    }
  }

  let month = null;
  let day = null;
  const lower = s.toLowerCase();
  for (const [mName, mNum] of Object.entries(MONTH_MAP)) {
    const re = new RegExp(`\\b${mName}\\b`, 'i');
    if (re.test(lower)) {
      month = mNum;
      break;
    }
  }
  const dayMatch = s.match(/\b([0-2]?\d|3[01])(?:st|nd|rd|th)?(?=,|\s+[a-zA-Z]|\s+\d{4})/);
  if (dayMatch && month) {
    const d = parseInt(dayMatch[1], 10);
    if (d >= 1 && d <= 31) day = d;
  }

  const sortKey = year !== null
    ? year * 10000 + (month || 0) * 100 + (day || 0)
    : null;

  return { raw: s, year, endYear, month, day, sortKey, approx, display: s };
}

function parseName(rawName, givn, surn) {
  let clean = (rawName || '').trim();
  let given = (givn || '').trim();
  let surname = (surn || '').trim();
  let suffix = '';

  if (clean.includes('/')) {
    const m = clean.match(/^(.*?)\/([^/]*)\/(.*)$/);
    if (m) {
      const pre = m[1].trim();
      const sur = m[2].trim();
      const post = m[3].trim();
      if (!given) given = pre;
      if (!surname) surname = sur;
      if (post) suffix = post;
      clean = [pre, sur, post].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    } else {
      clean = clean.replace(/\//g, '').replace(/\s+/g, ' ').trim();
    }
  }

  if (!clean && (given || surname)) clean = [given, surname].filter(Boolean).join(' ');
  if (!clean) clean = 'Unknown';

  if (!given && !surname && clean !== 'Unknown') {
    const parts = clean.split(/\s+/);
    if (parts.length > 1) {
      surname = parts[parts.length - 1];
      given = parts.slice(0, -1).join(' ');
    } else {
      given = clean;
    }
  }

  // Detect quoted inline nickname inside given name, e.g. Bandobras "Bullroarer" or Bandobras 'Bullroarer'
  let inlineNick = '';
  const quoteMatch = given.match(/["“]([^"”]{1,36})["”]|'([^']{2,36})'/);
  if (quoteMatch) {
    inlineNick = (quoteMatch[1] || quoteMatch[2] || '').trim();
  }

  return { full: clean, given, surname, suffix, inlineNick };
}

export function normalizeNicknameList(list = []) {
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    const str = decodeGedcomEntities(String(raw ?? '')).replace(/^["“'‘]+|["”'’]+$/g, '').trim();
    if (!str) continue;
    const key = str.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(str);
    }
  }
  return out;
}

function splitAkaNoteValues(raw) {
  const clean = decodeGedcomEntities(String(raw ?? '')).trim();
  if (!clean) return [];
  // Split "Nora or Obee" / "Kate; Katy" without splitting religious/generational commas like "Sister Mary Beata, O.P."
  return clean
    .split(/\s+\bor\b\s+|;+/i)
    .map(s => s.replace(/^["“'‘]+|["”'’]+$/g, '').trim())
    .filter(s => s.length >= 1 && s.length <= 48);
}

export function rebuildPersonSearch(person) {
  if (!person) return '';
  const prefDisplay = displayName(person, false, { usePreferredNames: true });
  person._search = [
    person.name || '',
    prefDisplay !== person.name ? prefDisplay : '',
    person.preferredName || '',
    ...(person.nicknames || []),
    ...(person.altNames || []),
    person.birth?.date?.display || '',
    person.birth?.place || '',
    person.death?.date?.display || '',
    person.death?.place || '',
    person.origin?.countryName || '',
    person.origin?.state || '',
  ].filter(Boolean).join(' ').toLowerCase();
  return person._search;
}

function parseAncestryApid(rawApid, sourceTitle) {
  // Ancestry _APID format: "1,6224::12345678" or "6224::12345678"
  const m = String(rawApid || '').trim().match(/(?:^|,)(\d+)::(\d+)/);
  if (!m) return null;
  const dbId = m[1];
  const recId = m[2];
  return {
    apid: rawApid.trim(),
    dbId,
    recId,
    title: sourceTitle || `Ancestry Record #${dbId}`,
    url: `https://www.ancestry.com/discoveryui-content/view/${recId}:${dbId}`,
  };
}

function decodeGedcomEntities(str) {
  return String(str ?? '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\r/g, '');
}

function cleanGedcomPlace(raw) {
  return decodeGedcomEntities(raw)
    .replace(/^[,\s;]+|[,\s;]+$/g, '')
    .replace(/,\s*,+/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCityKey(placeStr) {
  const clean = cleanGedcomPlace(placeStr).toLowerCase();
  if (!clean) return '';
  // Normalize "la grange park, cook, illinois, usa" -> "la grange park"
  const parts = clean.split(',').map(p => p.trim()).filter(Boolean);
  // If starts with street number (e.g. "308 blackhawk rd., riverside, illinois"), use city token if available
  const primary = /^\d+\s/.test(parts[0]) && parts[1] ? parts[1] : parts[0];
  return primary.replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
}

function scoreEventRichness(ev) {
  let score = 0;
  if (ev.date?.year) score += 20;
  if (ev.date?.month) score += 10;
  if (ev.date?.day) score += 10;
  if (ev.date && !ev.date.approx) score += 4;
  if (ev.place) score += 18 + Math.min(4, ev.place.length / 12);
  if (ev.value) score += 10;
  if (ev.notes?.length) score += 8;
  score += Math.min(24, (ev.sources?.length || 0) * 5);
  return score;
}

function mergeEventInto(primary, dup, trackAltPlace = false) {
  // Merge sources
  const seenSrc = new Set(primary.sources || []);
  for (const s of dup.sources || []) {
    if (!seenSrc.has(s)) { seenSrc.add(s); primary.sources.push(s); }
  }
  // Merge distinct notes
  const seenNotes = new Set((primary.notes || []).map(n => n.text.trim().toLowerCase()));
  for (const n of dup.notes || []) {
    const t = (n.text || '').trim();
    if (t && !seenNotes.has(t.toLowerCase())) {
      seenNotes.add(t.toLowerCase());
      primary.notes.push({ text: t });
    }
  }
  // Merge value & cause if primary has none
  if (!primary.value && dup.value) primary.value = dup.value;
  if (!primary.cause && dup.cause) primary.cause = dup.cause;
  // Track genuinely different recorded place (e.g. death certificate vs SSDI last residence)
  if (trackAltPlace && dup.place && primary.place) {
    const pk = normalizeCityKey(primary.place);
    const dk = normalizeCityKey(dup.place);
    if (dk && pk && dk !== pk && !primary.place.toLowerCase().includes(dk)) {
      primary.altPlaces = primary.altPlaces || [];
      if (!primary.altPlaces.some(ap => normalizeCityKey(ap) === dk)) {
        primary.altPlaces.push(dup.place);
      }
    }
  } else if (!primary.place && dup.place) {
    primary.place = dup.place;
  }
}

/**
 * Deduplicates multi-source Ancestry GEDCOM artifacts losslessly:
 * - Collapses duplicate BIRT / DEAT / BURI / BAPM / CHR tags into one richest primary record (preserving all sources & alt places)
 * - Folds undated _MILT medal/award/branch notes into a person's dated Military Service record
 * - Deduplicates repeated/redundant RESI & OCCU entries (e.g. undated town duplicates when a dated address in that town exists)
 */
function normalizeAndDeduplicateEvents(events, notesMap) {
  // 1. Clean text, decode HTML entities, resolve @N...@ note references
  const cleaned = events.map(ev => {
    const resolvedNotes = (ev.notes || [])
      .map(n => {
        const raw = decodeGedcomEntities(n.text || '').trim();
        if (raw.startsWith('@') && notesMap.has(raw)) {
          return { text: decodeGedcomEntities(notesMap.get(raw).text || '').trim() };
        }
        return { text: raw };
      })
      .filter(n => n.text);
    const val = decodeGedcomEntities(ev.value || '').trim();
    const place = cleanGedcomPlace(ev.place || '');
    return {
      ...ev,
      label: decodeGedcomEntities(ev.label || EVENT_LABELS[ev.tag] || ev.tag).trim(),
      value: val === 'Y' && (ev.tag === 'BIRT' || ev.tag === 'DEAT') ? '' : val,
      place,
      notes: resolvedNotes,
      sources: Array.from(new Set(ev.sources || [])),
      altPlaces: [],
    };
  });

  // Drop totally empty ghost events (no date, no place, no value, no notes) unless sole BIRT/DEAT
  const nonGhost = cleaned.filter(ev =>
    Boolean(ev.date?.display || ev.place || ev.value || ev.notes.length > 0)
  );

  // 2. Single-occurrence lifecycle tags: pick richest primary & merge duplicate source tags into it
  const SINGLETON_TAGS = new Set(['BIRT', 'DEAT', 'BURI', 'BAPM', 'CHR']);
  const bySingleton = new Map();
  const others = [];

  for (const ev of nonGhost) {
    if (SINGLETON_TAGS.has(ev.tag)) {
      if (!bySingleton.has(ev.tag)) bySingleton.set(ev.tag, []);
      bySingleton.get(ev.tag).push(ev);
    } else {
      others.push(ev);
    }
  }

  const result = [];
  for (const [tag, list] of bySingleton.entries()) {
    list.sort((a, b) => scoreEventRichness(b) - scoreEventRichness(a));
    const primary = list[0];
    for (let i = 1; i < list.length; i++) {
      mergeEventInto(primary, list[i], tag === 'DEAT' || tag === 'BIRT');
    }
    result.push(primary);
  }

  // 3. Consolidate Military Service (_MILT): fold undated awards/notes into primary dated service
  const miltDated = others.filter(e => e.tag === '_MILT' && e.date?.year);
  const miltUndated = others.filter(e => e.tag === '_MILT' && !e.date?.year);
  const nonMilt = others.filter(e => e.tag !== '_MILT');

  if (miltDated.length > 0) {
    // Deduplicate dated _MILT with same year/date
    const keptMilt = [];
    for (const m of miltDated) {
      const existing = keptMilt.find(k => k.date?.year === m.date?.year && normalizeCityKey(k.place) === normalizeCityKey(m.place));
      if (existing) mergeEventInto(existing, m, false);
      else keptMilt.push(m);
    }
    // Fold undated military awards / notes into the first dated military service entry!
    for (const u of miltUndated) {
      const target = keptMilt[0];
      if (u.place && !target.place.toLowerCase().includes(u.place.toLowerCase())) {
        u.notes.unshift({ text: u.place });
      }
      mergeEventInto(target, u, false);
    }
    result.push(...keptMilt);
  } else if (miltUndated.length > 0) {
    // Merge multiple undated _MILT tags into one clean Military Service record
    miltUndated.sort((a, b) => scoreEventRichness(b) - scoreEventRichness(a));
    const primaryMilt = miltUndated[0];
    for (let i = 1; i < miltUndated.length; i++) {
      const dup = miltUndated[i];
      if (dup.place && primaryMilt.place && dup.place.toLowerCase() !== primaryMilt.place.toLowerCase()) {
        dup.notes.unshift({ text: dup.place });
      }
      mergeEventInto(primaryMilt, dup, false);
    }
    result.push(primaryMilt);
  }

  // 4. Deduplicate RESI / OCCU / EVEN / CENS / etc.
  const datedResiCities = new Map();
  const keptNonMilt = [];

  // Process dated events first so undated duplicates can merge cleanly into them
  const sortedNonMilt = [
    ...nonMilt.filter(e => e.date?.year),
    ...nonMilt.filter(e => !e.date?.year),
  ];

  for (const ev of sortedNonMilt) {
    if (ev.tag === 'RESI') {
      const cityKey = normalizeCityKey(ev.place);
      if (ev.date?.year) {
        // Deduplicate same-year same-city RESI (keep richer street address)
        const dup = keptNonMilt.find(k =>
          k.tag === 'RESI' && k.date?.year === ev.date.year &&
          normalizeCityKey(k.place) === cityKey &&
          (k.place.toLowerCase() === ev.place.toLowerCase() || !/^\d+\s/.test(ev.place))
        );
        if (dup) {
          if (scoreEventRichness(ev) > scoreEventRichness(dup)) {
            const old = { ...dup };
            Object.assign(dup, ev);
            mergeEventInto(dup, old, false);
          } else {
            mergeEventInto(dup, ev, false);
          }
          continue;
        }
        keptNonMilt.push(ev);
        if (cityKey) datedResiCities.set(cityKey, ev);
      } else {
        // Undated RESI: if we already have a dated OR undated RESI in the same city, merge into it!
        if (cityKey && datedResiCities.has(cityKey)) {
          mergeEventInto(datedResiCities.get(cityKey), ev, false);
          continue;
        }
        const existingUndated = keptNonMilt.find(k => k.tag === 'RESI' && !k.date?.year && normalizeCityKey(k.place) === cityKey);
        if (existingUndated) {
          if (scoreEventRichness(ev) > scoreEventRichness(existingUndated)) {
            const old = { ...existingUndated };
            Object.assign(existingUndated, ev);
            mergeEventInto(existingUndated, old, false);
          } else {
            mergeEventInto(existingUndated, ev, false);
          }
          continue;
        }
        keptNonMilt.push(ev);
      }
      continue;
    }

    // Deduplicate exact same tag + date + value + place
    const dup = keptNonMilt.find(k =>
      k.tag === ev.tag &&
      (k.date?.display || '') === (ev.date?.display || '') &&
      k.value.toLowerCase() === ev.value.toLowerCase() &&
      k.place.toLowerCase() === ev.place.toLowerCase()
    );
    if (dup) {
      mergeEventInto(dup, ev, false);
    } else {
      keptNonMilt.push(ev);
    }
  }

  result.push(...keptNonMilt);
  return result;
}

export function parseGedcom(text, fileName = 'Family Tree.ged', options = {}) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const vaultId = options.vaultId || 'local';
  const cleanText = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const lines = cleanText.split(/\r?\n/);

  const individuals = new Map();
  const families = new Map();
  const sources = new Map();
  const notes = new Map();
  const media = new Map();
  const meta = {
    vaultId,
    fileName,
    treeName: fileName.replace(/\.ged$/i, '').replace(/[_-]+/g, ' '),
    sourceApp: '',
    gedcomVersion: '',
    exportDate: '',
    ancestryTreeId: null,
    isDemo: false,
  };

  let recType = null;
  let curObj = null;
  let lvl1Tag = null;
  let lvl2Tag = null;
  let curEvent = null;
  let curNoteTarget = null;
  let curInlineMedia = null;
  let lastSourceRef = null;

  function flushEvent() {
    if (curEvent && curObj && (recType === 'INDI' || recType === 'FAM')) {
      curObj.events.push(curEvent);
    }
    curEvent = null;
    if (curInlineMedia && curObj && recType === 'INDI') {
      curObj.inlineMedia.push(curInlineMedia);
    }
    curInlineMedia = null;
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.length < 3) continue;

    const sp1 = line.indexOf(' ');
    if (sp1 === -1) continue;
    const lvl = parseInt(line.slice(0, sp1), 10);
    if (Number.isNaN(lvl)) continue;

    const rest = line.slice(sp1 + 1).trimStart();
    if (!rest) continue;

    let tag = '';
    let val = '';
    let xref = null;

    if (lvl === 0 && rest.charCodeAt(0) === 64) {
      const sp2 = rest.indexOf(' ');
      if (sp2 === -1) continue;
      xref = rest.slice(0, sp2);
      const afterXref = rest.slice(sp2 + 1).trimStart();
      const sp3 = afterXref.indexOf(' ');
      if (sp3 === -1) { tag = afterXref; val = ''; }
      else { tag = afterXref.slice(0, sp3); val = afterXref.slice(sp3 + 1); }
    } else {
      const sp2 = rest.indexOf(' ');
      if (sp2 === -1) { tag = rest; val = ''; }
      else { tag = rest.slice(0, sp2); val = rest.slice(sp2 + 1); }
    }

    if (lvl === 0) {
      flushEvent();
      recType = tag;
      lvl1Tag = null;
      lvl2Tag = null;
      curNoteTarget = null;
      lastSourceRef = null;

      if (tag === 'INDI' && xref) {
        curObj = {
          id: xref,
          vaultId,
          uid: `${vaultId}:${xref}`,
          rawName: '',
          rawAltNames: [],
          givn: '',
          surn: '',
          name: 'Unknown',
          given: '',
          surname: '',
          nameSuffix: '',
          preferredName: '',
          nicknames: [],
          altNames: [],
          sex: 'U',
          birth: null,
          death: null,
          burial: null,
          events: [],
          notes: [],
          stories: [],
          mediaIds: [],
          inlineMedia: [],
          media: [],
          photoDataUrl: null,
          pets: [],
          works: [],
          heirlooms: [],
          dna: null,
          relations: [],
          ancestryUrl: null,
          ancestryApids: [],
          ancestryRecords: [],
          externalLinks: [],
          famc: [],
          fams: [],
          sourceIds: new Set(),
          citationCount: 0,
          origin: { countryCode: null, countryName: null, state: null, cleanPlace: '' },
          isLiving: false,
        };
        individuals.set(xref, curObj);
      } else if (tag === 'FAM' && xref) {
        curObj = {
          id: xref,
          vaultId,
          uid: `${vaultId}:${xref}`,
          husb: null,
          wife: null,
          children: [],
          marriage: null,
          divorce: null,
          events: [],
          notes: [],
          citationCount: 0,
        };
        families.set(xref, curObj);
      } else if (tag === 'SOUR' && xref) {
        curObj = { id: xref, title: '', author: '', pub: '' };
        sources.set(xref, curObj);
      } else if (tag === 'NOTE' && xref) {
        curObj = { id: xref, text: val || '' };
        notes.set(xref, curObj);
      } else if (tag === 'OBJE' && xref) {
        curObj = { id: xref, file: '', form: '', title: '', description: '', mtype: '', oid: '', isPrimary: false, date: '', place: '' };
        media.set(xref, curObj);
      } else {
        curObj = null;
      }
      continue;
    }

    if (recType === 'HEAD') {
      if (lvl === 1) {
        lvl1Tag = tag;
        lvl2Tag = null;
        if (tag === 'DATE' && val) meta.exportDate = val.trim();
        if (tag === 'SOUR' && val) meta.sourceApp = val.trim();
      } else if (lvl === 2) {
        lvl2Tag = tag;
        if (lvl1Tag === 'SOUR' && tag === '_TREE' && val) meta.treeName = val.trim();
        if (lvl1Tag === 'SOUR' && tag === 'NAME' && val) meta.sourceApp = val.trim();
        if (lvl1Tag === 'GEDC' && tag === 'VERS' && val) meta.gedcomVersion = val.trim();
      } else if (lvl === 3) {
        if (lvl1Tag === 'SOUR' && lvl2Tag === '_TREE' && tag === 'RIN' && val) {
          const digits = val.trim().replace(/[^0-9]/g, '');
          if (digits) meta.ancestryTreeId = digits;
        }
      }
      continue;
    }

    if (!curObj) continue;

    if (recType === 'SOUR') {
      if (lvl === 1 && tag === 'TITL') { curObj.title = val; curNoteTarget = { obj: curObj, key: 'title' }; }
      else if (lvl === 1 && tag === 'AUTH') { curObj.author = val; curNoteTarget = { obj: curObj, key: 'author' }; }
      else if (lvl === 1 && tag === 'PUBL') { curObj.pub = val; curNoteTarget = { obj: curObj, key: 'pub' }; }
      else if (lvl >= 2 && (tag === 'CONC' || tag === 'CONT') && curNoteTarget) {
        curNoteTarget.obj[curNoteTarget.key] += (tag === 'CONT' ? '\n' : '') + val;
      }
      continue;
    }

    if (recType === 'NOTE') {
      if (tag === 'CONC' || tag === 'CONT') {
        curObj.text += (tag === 'CONT' ? '\n' : '') + val;
      }
      continue;
    }

    if (recType === 'OBJE') {
      if (lvl === 1) {
        lvl1Tag = tag;
        curNoteTarget = null;
        if (tag === 'FILE') { curObj.file = val.trim(); curNoteTarget = { obj: curObj, key: 'file' }; }
        else if (tag === 'TITL') { curObj.title = val.trim(); curNoteTarget = { obj: curObj, key: 'title' }; }
        else if (tag === '_DSCR' || tag === 'NOTE') { curObj.description = val.trim(); curNoteTarget = { obj: curObj, key: 'description' }; }
        else if (tag === 'DATE') curObj.date = val.trim();
        else if (tag === 'PLAC') curObj.place = val.trim();
        else if (tag === 'FORM') curObj.form = val.trim().toLowerCase();
        else if (tag === '_OID') curObj.oid = val.trim();
        else if (tag === '_PRIM' && /^y/i.test(val.trim())) curObj.isPrimary = true;
      } else if (lvl === 2) {
        if (tag === 'FORM') curObj.form = val.trim().toLowerCase();
        else if (tag === '_MTYPE') curObj.mtype = val.trim().toLowerCase();
        else if (tag === '_OID') curObj.oid = val.trim();
        else if (tag === '_PRIM' && /^y/i.test(val.trim())) curObj.isPrimary = true;
        else if (tag === 'TITL' && !curObj.title) curObj.title = val.trim();
        else if ((tag === 'CONC' || tag === 'CONT') && curNoteTarget) {
          curNoteTarget.obj[curNoteTarget.key] += (tag === 'CONT' ? '\n' : '') + val;
        }
      } else if (lvl >= 3) {
        if (tag === '_MTYPE' && !curObj.mtype) curObj.mtype = val.trim().toLowerCase();
        else if (tag === '_OID' && !curObj.oid) curObj.oid = val.trim();
        else if ((tag === 'CONC' || tag === 'CONT') && curNoteTarget) {
          curNoteTarget.obj[curNoteTarget.key] += (tag === 'CONT' ? '\n' : '') + val;
        }
      }
      continue;
    }

    if (recType === 'INDI') {
      if (lvl === 1) {
        flushEvent();
        lvl1Tag = tag;
        lvl2Tag = null;
        curNoteTarget = null;
        lastSourceRef = null;

        if (tag === 'NAME') {
          if (!curObj.rawName) curObj.rawName = val;
          else if (val && val.trim()) curObj.rawAltNames.push(val.trim());
        } else if (tag === 'SEX') {
          curObj.sex = (val || 'U').trim().toUpperCase().slice(0, 1);
        } else if (tag === 'FAMC' && val) {
          curObj.famc.push(val.trim());
        } else if (tag === 'FAMS' && val) {
          curObj.fams.push(val.trim());
        } else if (tag === 'SOUR') {
          curObj.citationCount++;
          if (val) {
            const ref = val.trim();
            curObj.sourceIds.add(ref);
            lastSourceRef = ref;
          }
        } else if (tag === 'OBJE') {
          const ref = (val || '').trim();
          if (ref.startsWith('@')) {
            curObj.mediaIds.push(ref);
            curObj.mediaRefs = curObj.mediaRefs || [];
            curObj.mediaRefs.push({ id: ref, isPrimary: false, fromEvent: false });
          } else {
            curInlineMedia = { id: `inline_${curObj.inlineMedia.length}`, file: '', form: '', title: '', description: '', mtype: '', oid: '', isPrimary: false, fromEvent: false, date: '', place: '' };
          }
        } else if (tag === 'NOTE') {
          const noteEntry = { text: val || '' };
          curObj.notes.push(noteEntry);
          curNoteTarget = { obj: noteEntry, key: 'text' };
        } else if (EVENT_LABELS[tag]) {
          curEvent = {
            tag,
            label: EVENT_LABELS[tag],
            value: val ? val.trim() : '',
            date: null,
            place: '',
            notes: [],
            sources: [],
          };
        }
      } else if (lvl === 2) {
        lvl2Tag = tag;
        if (lvl1Tag === 'NAME') {
          if (tag === 'GIVN' && !curObj.givn) curObj.givn = val;
          else if (tag === 'SURN' && !curObj.surn) curObj.surn = val;
          else if (tag === 'NICK' && val && val.trim()) {
            curObj.nicknames.push(...splitAkaNoteValues(val));
          } else if ((tag === '_PREF' || tag === '_CALL') && val && val.trim() && !curObj.preferredName) {
            curObj.preferredName = decodeGedcomEntities(val.trim());
          } else if (tag === 'SOUR') {
            curObj.citationCount++;
            if (val) { const ref = val.trim(); curObj.sourceIds.add(ref); lastSourceRef = ref; }
          }
        } else if (lvl1Tag === 'SOUR' && tag === '_APID' && val) {
          curObj.ancestryApids.push({ apid: val.trim(), sourceId: lastSourceRef });
        } else if (lvl1Tag === 'OBJE' && curInlineMedia) {
          if (tag === 'FILE') { curInlineMedia.file = val.trim(); curNoteTarget = { obj: curInlineMedia, key: 'file' }; }
          else if (tag === 'FORM') curInlineMedia.form = val.trim().toLowerCase();
          else if (tag === 'TITL') { curInlineMedia.title = val.trim(); curNoteTarget = { obj: curInlineMedia, key: 'title' }; }
          else if (tag === '_DSCR' || tag === 'NOTE') { curInlineMedia.description = val.trim(); curNoteTarget = { obj: curInlineMedia, key: 'description' }; }
          else if (tag === '_MTYPE') curInlineMedia.mtype = val.trim().toLowerCase();
          else if (tag === '_OID') curInlineMedia.oid = val.trim();
          else if (tag === '_PRIM' && /^y/i.test(val.trim())) curInlineMedia.isPrimary = true;
        } else if (lvl1Tag === 'OBJE' && !curInlineMedia && curObj.mediaRefs?.length) {
          const lastRef = curObj.mediaRefs[curObj.mediaRefs.length - 1];
          if (tag === '_PRIM' && /^y/i.test(val.trim())) lastRef.isPrimary = true;
        } else if (lvl1Tag === 'NOTE' && (tag === 'CONC' || tag === 'CONT') && curNoteTarget) {
          curNoteTarget.obj[curNoteTarget.key] += (tag === 'CONT' ? '\n' : '') + val;
        } else if (curEvent) {
          if (tag === 'DATE') curEvent.date = parseGedcomDate(val);
          else if (tag === 'PLAC') curEvent.place = val.trim();
          else if (tag === 'CAUS' && val) curEvent.cause = decodeGedcomEntities(val.trim());
          else if (tag === 'ADDR' && !curEvent.place && val.trim()) curEvent.place = val.trim();
          else if (tag === 'TYPE' && val) {
            const tv = val.trim();
            curEvent.label = /^other$/i.test(tv) ? 'Life Milestone' : tv;
          } else if (tag === 'OBJE') {
            const ref = (val || '').trim();
            if (ref.startsWith('@')) {
              curObj.mediaIds.push(ref);
              curObj.mediaRefs = curObj.mediaRefs || [];
              curObj.mediaRefs.push({ id: ref, isPrimary: false, fromEvent: true });
            } else {
              if (curInlineMedia) curObj.inlineMedia.push(curInlineMedia);
              curInlineMedia = { id: `ev_inline_${curObj.inlineMedia.length}`, file: '', form: '', title: '', description: '', mtype: 'document', oid: '', isPrimary: false, fromEvent: true, date: '', place: '' };
            }
          } else if (tag === 'NOTE') {
            const ne = { text: val || '' };
            curEvent.notes.push(ne);
            curNoteTarget = { obj: ne, key: 'text' };
          } else if (tag === 'SOUR') {
            curObj.citationCount++;
            if (val) {
              const ref = val.trim();
              curObj.sourceIds.add(ref);
              curEvent.sources.push(ref);
              lastSourceRef = ref;
            }
          }
        }
      } else if (lvl >= 3) {
        if ((tag === 'CONC' || tag === 'CONT') && curNoteTarget) {
          curNoteTarget.obj[curNoteTarget.key] += (tag === 'CONT' ? '\n' : '') + val;
        } else if (curInlineMedia && (lvl2Tag === 'OBJE' || lvl1Tag === 'OBJE')) {
          if (tag === 'FILE' && !curInlineMedia.file) { curInlineMedia.file = val.trim(); curNoteTarget = { obj: curInlineMedia, key: 'file' }; }
          else if (tag === 'FORM' && !curInlineMedia.form) curInlineMedia.form = val.trim().toLowerCase();
          else if (tag === 'TITL' && !curInlineMedia.title) curInlineMedia.title = val.trim();
          else if (tag === '_MTYPE' && !curInlineMedia.mtype) curInlineMedia.mtype = val.trim().toLowerCase();
          else if (tag === '_OID' && !curInlineMedia.oid) curInlineMedia.oid = val.trim();
          else if (tag === '_PRIM' && /^y/i.test(val.trim())) curInlineMedia.isPrimary = true;
        } else if (tag === '_APID' && val) {
          curObj.ancestryApids.push({ apid: val.trim(), sourceId: lastSourceRef });
        } else if (tag === 'WWW' && val && /^https?:\/\//i.test(val.trim())) {
          curObj.externalLinks.push({ url: val.trim(), sourceId: lastSourceRef });
        } else if (tag === 'SOUR') {
          curObj.citationCount++;
          if (val) { const ref = val.trim(); curObj.sourceIds.add(ref); lastSourceRef = ref; }
        }
      }
      continue;
    }

    if (recType === 'FAM') {
      if (lvl === 1) {
        flushEvent();
        lvl1Tag = tag;
        curNoteTarget = null;
        if (tag === 'HUSB' && val) curObj.husb = val.trim();
        else if (tag === 'WIFE' && val) curObj.wife = val.trim();
        else if (tag === 'CHIL' && val) curObj.children.push(val.trim());
        else if (tag === 'SOUR') curObj.citationCount++;
        else if (tag === 'NOTE') {
          const ne = { text: val || '' };
          curObj.notes.push(ne);
          curNoteTarget = { obj: ne, key: 'text' };
        } else if (tag === 'MARR' || tag === 'DIV' || tag === 'EVEN') {
          curEvent = {
            tag,
            label: EVENT_LABELS[tag] || tag,
            value: val ? val.trim() : '',
            date: null,
            place: '',
            notes: [],
            sources: [],
          };
        }
      } else if (lvl === 2) {
        if (lvl1Tag === 'NOTE' && (tag === 'CONC' || tag === 'CONT') && curNoteTarget) {
          curNoteTarget.obj[curNoteTarget.key] += (tag === 'CONT' ? '\n' : '') + val;
        } else if (curEvent) {
          if (tag === 'DATE') curEvent.date = parseGedcomDate(val);
          else if (tag === 'PLAC') curEvent.place = cleanGedcomPlace(val);
          else if (tag === 'SOUR') curObj.citationCount++;
        }
      } else if (lvl >= 3 && (tag === 'CONC' || tag === 'CONT') && curNoteTarget) {
        curNoteTarget.obj[curNoteTarget.key] += (tag === 'CONT' ? '\n' : '') + val;
      }
    }
  }

  flushEvent();

  const currentYear = new Date().getFullYear();

  for (const fam of families.values()) {
    fam.marriage = fam.events.find(e => e.tag === 'MARR') || null;
    fam.divorce = fam.events.find(e => e.tag === 'DIV') || null;
  }

  let totalPersonMediaLinks = 0;

  for (const person of individuals.values()) {
    const parsed = parseName(person.rawName, person.givn, person.surn);
    person.name = parsed.full;
    person.given = parsed.given;
    person.surname = parsed.surname;
    person.nameSuffix = parsed.suffix || '';
    if (parsed.inlineNick) person.nicknames.push(parsed.inlineNick);

    // Parse alternate 1 NAME tags (married names, census spellings) for search discoverability
    const altSet = new Set([person.name.toLowerCase()]);
    for (const rawAlt of person.rawAltNames || []) {
      const altParsed = parseName(rawAlt, '', '');
      if (altParsed.full && altParsed.full !== 'Unknown' && !altSet.has(altParsed.full.toLowerCase())) {
        altSet.add(altParsed.full.toLowerCase());
        person.altNames.push(altParsed.full);
      }
      if (altParsed.inlineNick) person.nicknames.push(altParsed.inlineNick);
    }
    delete person.rawAltNames;

    person.notes = person.notes
      .map(n => {
        const t = decodeGedcomEntities(n.text).trim();
        if (t.startsWith('@') && notes.has(t)) return decodeGedcomEntities(notes.get(t).text).trim();
        return t;
      })
      .filter(Boolean);

    const resolvedMedia = [];
    const seenMediaKeys = new Set();
    const refs = person.mediaRefs || person.mediaIds.map(id => ({ id, isPrimary: false, fromEvent: false }));
    for (const ref of refs) {
      if (!media.has(ref.id)) continue;
      const base = media.get(ref.id);
      const clone = {
        ...base,
        isPrimary: Boolean(ref.isPrimary || base.isPrimary),
        fromEvent: Boolean(ref.fromEvent),
      };
      const k = `${clone.id}|${clone.file}|${clone.title}`;
      if (!seenMediaKeys.has(k)) {
        seenMediaKeys.add(k);
        resolvedMedia.push(clone);
      }
    }
    for (const im of person.inlineMedia) {
      if (!im.file && !im.title) continue;
      const k = `inline|${im.file}|${im.title}`;
      if (!seenMediaKeys.has(k)) {
        seenMediaKeys.add(k);
        resolvedMedia.push(im);
      }
    }
    person.media = resolvedMedia;
    totalPersonMediaLinks += resolvedMedia.length;

    // Build automatic Ancestry.com profile & record deep links when present!
    if (meta.ancestryTreeId) {
      const pidMatch = person.id.match(/^@[PI](\d+)@$/i);
      if (pidMatch) {
        person.ancestryUrl = `https://www.ancestry.com/family-tree/person/tree/${meta.ancestryTreeId}/person/${pidMatch[1]}/facts`;
      }
    }
    const seenRecs = new Set();
    for (const entry of person.ancestryApids) {
      const sTitle = entry.sourceId ? (sources.get(entry.sourceId)?.title || '') : '';
      const rec = parseAncestryApid(entry.apid, sTitle);
      if (rec && !seenRecs.has(rec.url)) {
        seenRecs.add(rec.url);
        person.ancestryRecords.push(rec);
      }
    }
    // Deduplicate direct WWW links from source citations (e.g. Find A Grave, Newspapers.com)
    const seenExt = new Set();
    const cleanExt = [];
    for (const item of person.externalLinks || []) {
      if (seenExt.has(item.url)) continue;
      seenExt.add(item.url);
      let label = item.sourceId ? (sources.get(item.sourceId)?.title || '') : '';
      if (/findagrave\.com/i.test(item.url)) label = 'Find A Grave Memorial';
      else if (/newspapers\.com/i.test(item.url)) label = 'Newspapers.com Clipping';
      else if (!label) {
        try { label = new URL(item.url).hostname.replace(/^www\./, ''); } catch { label = 'Archival Link'; }
      }
      cleanExt.push({ title: label, url: item.url });
    }
    person.externalLinks = cleanExt;

    // Deduplicate multi-source Ancestry artifacts & fold undated military awards into primary service!
    person.events = normalizeAndDeduplicateEvents(person.events, notes);

    // Extract Ancestry `1 FACT / 2 TYPE AKA` (or Nickname / Alias / Preferred Name) into first-class nicknames!
    const remainingEvents = [];
    for (const ev of person.events) {
      const isAkaTag = (ev.tag === 'FACT' || ev.tag === 'EVEN') && /^(aka|also\s+known\s+as|nickname|alias|preferred\s+name)$/i.test(ev.label || '');
      if (isAkaTag) {
        const extracted = [];
        if (ev.value) extracted.push(...splitAkaNoteValues(ev.value));
        for (const n of ev.notes || []) {
          if (n?.text) extracted.push(...splitAkaNoteValues(n.text));
        }
        if (extracted.length > 0) {
          if (/^preferred\s+name$/i.test(ev.label || '') && !person.preferredName) {
            person.preferredName = extracted[0];
          }
          person.nicknames.push(...extracted);
          // Drop pure undated/placeless AKA FACT entries so timeline/facts stay spotless
          if (!ev.date?.display && !ev.place) continue;
        }
      }
      remainingEvents.push(ev);
    }
    person.events = remainingEvents;
    person.nicknames = normalizeNicknameList(person.nicknames);

    person.birth = person.events.find(e => e.tag === 'BIRT') || person.events.find(e => e.tag === 'BAPM' || e.tag === 'CHR') || null;
    person.death = person.events.find(e => e.tag === 'DEAT') || null;
    person.burial = person.events.find(e => e.tag === 'BURI') || null;
    person.causeOfDeath = person.death?.cause || person.events.find(e => e.tag === 'CAUS')?.value || '';

    const birthPlace = person.birth?.place || '';
    let origin = detectPlaceOrigin(birthPlace);
    if (!origin.countryCode) {
      for (const ev of person.events) {
        if (ev.place) {
          const cand = detectPlaceOrigin(ev.place);
          if (cand.countryCode) { origin = cand; break; }
        }
      }
    }
    person.origin = origin;

    const hasDeath = Boolean(person.death || person.burial || person.events.some(e => e.tag === 'PROB'));
    const bYear = person.birth?.date?.year ?? null;
    const isShire = person.origin.countryCode === 'SHIRE' || person.origin.countryCode === 'GONDOR';
    if (isShire) {
      person.isLiving = false;
    } else if (/^living\b/i.test(person.name)) {
      person.isLiving = true;
    } else if (hasDeath) {
      person.isLiving = false;
    } else if (bYear !== null) {
      person.isLiving = (currentYear - bYear) <= 105;
    } else {
      person.isLiving = false;
    }

    const deathSort = person.death?.date?.sortKey ?? 89999998;
    person.events.sort((a, b) => {
      const rank = (ev) => {
        if (ev.date?.sortKey != null) {
          const tie = ev.tag === 'BIRT' ? -2 : ev.tag === 'DEAT' ? 1 : ev.tag === 'BURI' ? 2 : 0;
          return ev.date.sortKey * 10 + tie;
        }
        if (ev.tag === 'BIRT') return -1000;
        if (ev.tag === 'BAPM' || ev.tag === 'CHR') return -900;
        if (ev.tag === 'DEAT') return deathSort * 10 + 1;
        if (ev.tag === 'BURI') return deathSort * 10 + 5;
        if (ev.tag === 'PROB') return deathSort * 10 + 6;
        return 950000000;
      };
      return rank(a) - rank(b);
    });

    rebuildPersonSearch(person);
  }

  for (const person of individuals.values()) {
    if (!person.isLiving && !person.death && !person.burial && !person.birth?.date?.year) {
      const parents = getParents(person, families, individuals);
      const recentParent = parents.some(p => (p.birth?.date?.year || 0) >= currentYear - 100);
      if (recentParent) person.isLiving = true;
    }
  }

  const list = Array.from(individuals.values());
  let defaultRootId = list[0]?.id || null;
  if (list.length > 0) {
    const first = list[0];
    if (getParents(first, families, individuals).length > 0) {
      defaultRootId = first.id;
    } else {
      let bestScore = -1;
      for (const p of list.slice(0, 250)) {
        const score = countAncestorDepth(p.id, individuals, families, 0, new Set());
        if (score > bestScore) { bestScore = score; defaultRootId = p.id; }
      }
    }
  }

  const parseMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);

  return {
    vaultId,
    meta,
    manifest: null,
    individuals,
    families,
    sources,
    media,
    trips: [],
    eventsCatalog: [],
    heirlooms: [],
    pets: [],
    list,
    defaultRootId,
    stats: {
      people: individuals.size,
      families: families.size,
      sources: sources.size,
      media: Math.max(media.size, totalPersonMediaLinks),
      parseMs,
    },
  };
}

export function getSiblings(person, families, individuals) {
  if (!person) return [];
  const seen = new Set([person.id]);
  const res = [];
  for (const fid of person.famc) {
    const fam = families.get(fid);
    if (!fam) continue;
    for (const cid of fam.children) {
      if (seen.has(cid)) continue;
      const sib = individuals.get(cid);
      if (sib) { seen.add(cid); res.push(sib); }
    }
  }
  return res.sort((a, b) => (a.birth?.date?.year || 9999) - (b.birth?.date?.year || 9999));
}

export function getParents(person, families, individuals) {
  if (!person) return [];
  const res = [];
  for (const fid of person.famc) {
    const fam = families.get(fid);
    if (!fam) continue;
    if (fam.husb && individuals.has(fam.husb)) res.push(individuals.get(fam.husb));
    if (fam.wife && individuals.has(fam.wife)) res.push(individuals.get(fam.wife));
    if (res.length > 0) break;
  }
  return res;
}

export function getParentPair(person, families, individuals) {
  if (!person) return { father: null, mother: null, family: null };
  let father = null;
  let mother = null;
  let firstFam = null;
  // Support federated vaults where father & mother may live in separate joined parent families!
  for (const fid of person.famc) {
    const fam = families.get(fid);
    if (!fam) continue;
    if (!firstFam) firstFam = fam;
    if (!father && fam.husb && individuals.has(fam.husb)) father = individuals.get(fam.husb);
    if (!mother && fam.wife && individuals.has(fam.wife)) mother = individuals.get(fam.wife);
    if (father && mother) break;
  }
  return { father, mother, family: firstFam };
}

export function getSpousesAndChildren(person, families, individuals) {
  if (!person) return [];
  const groups = [];
  for (const fid of person.fams) {
    const fam = families.get(fid);
    if (!fam) continue;
    const spouseId = fam.husb === person.id ? fam.wife : fam.husb;
    const spouse = spouseId ? individuals.get(spouseId) || null : null;
    const children = fam.children
      .map(cid => individuals.get(cid))
      .filter(Boolean)
      .sort((a, b) => (a.birth?.date?.year || 9999) - (b.birth?.date?.year || 9999));
    groups.push({ family: fam, spouse, children });
  }
  return groups;
}

/**
 * Returns step-children brought into a person's blended household through their spouse(s)' other unions.
 * Excludes the person's own biological/adopted children and deduplicates across families.
 * Each item: `{ child, viaSpouse, family }`, sorted chronologically by birth year.
 */
export function getStepChildrenForPerson(person, families, individuals) {
  if (!person || !families || !individuals) return [];
  const ownChildIds = new Set();
  const spouseList = [];
  const seenSpouseIds = new Set();

  for (const fid of person.fams || []) {
    const fam = families.get(fid);
    if (!fam) continue;
    for (const cid of fam.children || []) ownChildIds.add(cid);
    const spId = fam.husb === person.id ? fam.wife : fam.husb;
    if (spId && !seenSpouseIds.has(spId)) {
      const sp = individuals.get(spId);
      if (sp) {
        seenSpouseIds.add(spId);
        spouseList.push(sp);
      }
    }
  }

  const seenChildIds = new Set(ownChildIds);
  seenChildIds.add(person.id);
  const out = [];
  for (const sp of spouseList) {
    for (const sfid of sp.fams || []) {
      if ((person.fams || []).includes(sfid)) continue;
      const sfam = families.get(sfid);
      if (!sfam) continue;
      for (const cid of sfam.children || []) {
        if (seenChildIds.has(cid)) continue;
        const ch = individuals.get(cid);
        if (ch) {
          seenChildIds.add(cid);
          out.push({ child: ch, viaSpouse: sp, family: sfam });
        }
      }
    }
  }
  return out.sort((a, b) => (a.child.birth?.date?.year || 9999) - (b.child.birth?.date?.year || 9999));
}

/**
 * Returns step-parents (spouses of a person's parent(s) from another union who are not the person's own parent).
 * Each item: `{ stepParent, viaParent, family }`.
 */
export function getStepParentsForPerson(person, families, individuals) {
  if (!person || !families || !individuals) return [];
  const ownParents = getParents(person, families, individuals);
  const ownParentIds = new Set(ownParents.map(p => p.id));
  const seen = new Set([person.id, ...ownParentIds]);
  const out = [];

  for (const par of ownParents) {
    for (const fid of par.fams || []) {
      const fam = families.get(fid);
      if (!fam) continue;
      const spId = fam.husb === par.id ? fam.wife : fam.husb;
      if (!spId || seen.has(spId)) continue;
      const sp = individuals.get(spId);
      if (sp) {
        seen.add(spId);
        out.push({ stepParent: sp, viaParent: par, family: fam });
      }
    }
  }
  return out;
}

/**
 * Returns half-siblings (children of a person's parent(s) in other unions, excluding same-FAM full siblings).
 */
export function getHalfSiblingsForPerson(person, families, individuals) {
  if (!person || !families || !individuals) return [];
  const ownParents = getParents(person, families, individuals);
  const fullSibIds = new Set(getSiblings(person, families, individuals).map(s => s.id));
  const seen = new Set([person.id, ...fullSibIds]);
  const out = [];

  for (const par of ownParents) {
    for (const fid of par.fams || []) {
      if ((person.famc || []).includes(fid)) continue;
      const fam = families.get(fid);
      if (!fam) continue;
      for (const cid of fam.children || []) {
        if (seen.has(cid)) continue;
        const sib = individuals.get(cid);
        if (sib) {
          seen.add(cid);
          out.push(sib);
        }
      }
    }
  }
  return out.sort((a, b) => (a.birth?.date?.year || 9999) - (b.birth?.date?.year || 9999));
}

/**
 * Returns step-siblings (children of a person's step-parent(s) from another union, excluding full and half siblings).
 */
export function getStepSiblingsForPerson(person, families, individuals) {
  if (!person || !families || !individuals) return [];
  const stepParents = getStepParentsForPerson(person, families, individuals);
  const fullSibIds = new Set(getSiblings(person, families, individuals).map(s => s.id));
  const halfSibIds = new Set(getHalfSiblingsForPerson(person, families, individuals).map(s => s.id));
  const seen = new Set([person.id, ...fullSibIds, ...halfSibIds]);
  const out = [];

  for (const { stepParent, viaParent } of stepParents) {
    for (const fid of stepParent.fams || []) {
      const fam = families.get(fid);
      if (!fam) continue;
      if (fam.husb === viaParent.id || fam.wife === viaParent.id) continue;
      for (const cid of fam.children || []) {
        if (seen.has(cid)) continue;
        const sib = individuals.get(cid);
        if (sib) {
          seen.add(cid);
          out.push({ sibling: sib, viaStepParent: stepParent });
        }
      }
    }
  }
  return out.sort((a, b) => (a.sibling.birth?.date?.year || 9999) - (b.sibling.birth?.date?.year || 9999));
}

function countAncestorDepth(id, individuals, families, depth, seen) {
  if (!id || seen.has(id) || depth >= 7) return depth;
  seen.add(id);
  const p = individuals.get(id);
  if (!p) return depth;
  const { father, mother } = getParentPair(p, families, individuals);
  let maxD = depth;
  if (father) maxD = Math.max(maxD, countAncestorDepth(father.id, individuals, families, depth + 1, new Set(seen)));
  if (mother) maxD = Math.max(maxD, countAncestorDepth(mother.id, individuals, families, depth + 1, new Set(seen)));
  return maxD;
}

export function formatLifespan(person, maskLiving = false) {
  if (!person) return '';
  if (maskLiving && person.isLiving) return 'Living';
  const b = person.birth?.date?.year;
  const d = person.death?.date?.year;
  if (b && d) return `${b} – ${d}`;
  if (b) return `b. ${b}`;
  if (d) return `d. ${d}`;
  return '';
}

function normalizeForCompare(str) {
  return String(str || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function displayName(person, maskLiving = false, opts = {}) {
  if (!person) return 'Unknown';
  if (maskLiving && person.isLiving) {
    return person.surname ? `Living ${person.surname}` : 'Living';
  }
  const usePreferred = opts?.usePreferredNames !== false;
  if (!usePreferred) return person.name;

  const suffix = person.nameSuffix ? ` ${person.nameSuffix}` : '';
  const surname = (person.surname || '').trim();
  const pref = (person.preferredName || '').trim();
  if (pref) {
    if (!surname || normalizeForCompare(pref).includes(normalizeForCompare(surname))) {
      return pref;
    }
    return `${pref} ${surname}${suffix}`;
  }

  const nick = (person.nicknames?.[0] || '').trim();
  if (nick) {
    const normFull = normalizeForCompare(person.name);
    const normNick = normalizeForCompare(nick);
    const alreadyInName = Boolean(
      normNick && (
        ` ${normFull} `.includes(` ${normNick} `) ||
        (normNick.length >= 5 && normFull.includes(normNick))
      )
    );
    if (alreadyInName) return person.name;

    if (surname && normalizeForCompare(nick).includes(normalizeForCompare(surname))) {
      return `${person.name} ("${nick}")`;
    }
    const firstGiven = (person.given || '').trim().split(/\s+/)[0] || '';
    if (firstGiven && surname) {
      return `${firstGiven} "${nick}" ${surname}${suffix}`;
    }
    return `${person.name} ("${nick}")`;
  }

  return person.name;
}
