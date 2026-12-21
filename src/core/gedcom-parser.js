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
    return { raw: '', year: null, month: null, day: null, sortKey: null, approx: false, display: '' };
  }
  const s = raw.trim();
  const approx = /^(abt|about|est|cal|bef|before|aft|after|bet|between|c\.|ca\.|~)/i.test(s);

  const yearMatches = s.match(/\b(\d{3,4})\b/g);
  let year = null;
  if (yearMatches) {
    for (const ym of yearMatches) {
      const n = parseInt(ym, 10);
      if (n >= 100 && n <= 3500) {
        year = n;
        break;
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

  return { raw: s, year, month, day, sortKey, approx, display: s };
}

function parseName(rawName, givn, surn) {
  let clean = (rawName || '').trim();
  let given = (givn || '').trim();
  let surname = (surn || '').trim();

  if (clean.includes('/')) {
    const m = clean.match(/^(.*?)\/([^/]*)\/(.*)$/);
    if (m) {
      const pre = m[1].trim();
      const sur = m[2].trim();
      const post = m[3].trim();
      if (!given) given = pre;
      if (!surname) surname = sur;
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

  return { full: clean, given, surname };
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
          givn: '',
          surn: '',
          name: 'Unknown',
          given: '',
          surname: '',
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
        curObj = { id: xref, file: '', form: '', title: '', description: '', mtype: '', date: '', place: '' };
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
        if (tag === 'FILE') curObj.file = val.trim();
        else if (tag === 'TITL') { curObj.title = val.trim(); curNoteTarget = { obj: curObj, key: 'title' }; }
        else if (tag === '_DSCR' || tag === 'NOTE') { curObj.description = val.trim(); curNoteTarget = { obj: curObj, key: 'description' }; }
        else if (tag === 'DATE') curObj.date = val.trim();
        else if (tag === 'PLAC') curObj.place = val.trim();
        else if (tag === 'FORM') curObj.form = val.trim().toLowerCase();
      } else if (lvl === 2) {
        if (tag === 'FORM') curObj.form = val.trim().toLowerCase();
        else if (tag === '_MTYPE') curObj.mtype = val.trim().toLowerCase();
        else if (tag === 'TITL' && !curObj.title) curObj.title = val.trim();
        else if ((tag === 'CONC' || tag === 'CONT') && curNoteTarget) {
          curNoteTarget.obj[curNoteTarget.key] += (tag === 'CONT' ? '\n' : '') + val;
        }
      } else if (lvl >= 3) {
        if (tag === '_MTYPE' && !curObj.mtype) curObj.mtype = val.trim().toLowerCase();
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
          if (ref.startsWith('@')) curObj.mediaIds.push(ref);
          else curInlineMedia = { id: `inline_${curObj.inlineMedia.length}`, file: '', form: '', title: '', description: '', mtype: 'portrait', date: '', place: '' };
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
          else if (tag === 'SOUR') {
            curObj.citationCount++;
            if (val) { const ref = val.trim(); curObj.sourceIds.add(ref); lastSourceRef = ref; }
          }
        } else if (lvl1Tag === 'SOUR' && tag === '_APID' && val) {
          curObj.ancestryApids.push({ apid: val.trim(), sourceId: lastSourceRef });
        } else if (lvl1Tag === 'OBJE' && curInlineMedia) {
          if (tag === 'FILE') curInlineMedia.file = val.trim();
          else if (tag === 'FORM') curInlineMedia.form = val.trim().toLowerCase();
          else if (tag === 'TITL') curInlineMedia.title = val.trim();
          else if (tag === '_DSCR' || tag === 'NOTE') curInlineMedia.description = val.trim();
          else if (tag === '_MTYPE') curInlineMedia.mtype = val.trim().toLowerCase();
        } else if (lvl1Tag === 'NOTE' && (tag === 'CONC' || tag === 'CONT') && curNoteTarget) {
          curNoteTarget.obj[curNoteTarget.key] += (tag === 'CONT' ? '\n' : '') + val;
        } else if (curEvent) {
          if (tag === 'DATE') curEvent.date = parseGedcomDate(val);
          else if (tag === 'PLAC') curEvent.place = val.trim();
          else if (tag === 'ADDR' && !curEvent.place && val.trim()) curEvent.place = val.trim();
          else if (tag === 'TYPE' && val) curEvent.label = val.trim();
          else if (tag === 'NOTE') {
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
        } else if (tag === '_APID' && val) {
          curObj.ancestryApids.push({ apid: val.trim(), sourceId: lastSourceRef });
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
          else if (tag === 'PLAC') curEvent.place = val.trim();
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

  for (const person of individuals.values()) {
    const parsed = parseName(person.rawName, person.givn, person.surn);
    person.name = parsed.full;
    person.given = parsed.given;
    person.surname = parsed.surname;

    person.notes = person.notes
      .map(n => {
        const t = n.text.trim();
        if (t.startsWith('@') && notes.has(t)) return notes.get(t).text;
        return t;
      })
      .filter(Boolean);

    const resolvedMedia = [];
    for (const mid of person.mediaIds) {
      if (media.has(mid)) resolvedMedia.push(media.get(mid));
    }
    for (const im of person.inlineMedia) {
      if (im.file || im.title) resolvedMedia.push(im);
    }
    person.media = resolvedMedia;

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

    person.birth = person.events.find(e => e.tag === 'BIRT') || person.events.find(e => e.tag === 'BAPM' || e.tag === 'CHR') || null;
    person.death = person.events.find(e => e.tag === 'DEAT') || null;
    person.burial = person.events.find(e => e.tag === 'BURI') || null;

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

    person.events.sort((a, b) => {
      const order = { BIRT: 1, BAPM: 2, CHR: 2, DEAT: 98, BURI: 99, PROB: 100 };
      const sa = a.date?.sortKey ?? (order[a.tag] ? order[a.tag] * 1000000 : 50000000);
      const sb = b.date?.sortKey ?? (order[b.tag] ? order[b.tag] * 1000000 : 50000000);
      return sa - sb;
    });

    person._search = [
      person.name,
      person.birth?.date?.display || '',
      person.birth?.place || '',
      person.death?.date?.display || '',
      person.death?.place || '',
      person.origin.countryName || '',
      person.origin.state || '',
    ].join(' ').toLowerCase();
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
      media: media.size,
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

export function displayName(person, maskLiving = false) {
  if (!person) return 'Unknown';
  if (maskLiving && person.isLiving) {
    return person.surname ? `Living ${person.surname}` : 'Living';
  }
  return person.name;
}
