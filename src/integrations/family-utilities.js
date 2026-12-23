/**
 * family-utilities.js — Practical Family Exports, Audits, EXIF Metadata & Research Links.
 * 100% browser-local zero-dependency implementations:
 * - vCard (.vcf) Contact Card exporter (with computed Kinship notes & birthdays)
 * - Calendar (.ics) exporter (recurring living birthdays, anniversaries & memorials)
 * - Apple (.vcf) & Google (.csv) Contacts Auditor against the family tree
 * - Deduplicated Household Mailing List (.csv) for holiday cards & invites
 * - Pure-JS Binary JPEG EXIF parser (DateTimeOriginal + GPS Lat/Lng!)
 * - Large-Print "Family Faces & Names" Cognitive / Keepsake Photo Book printable HTML
 * - Google Maps / Street View / Ancestry / Find A Grave / Chronicling America deep links
 */

import { displayName, getSpousesAndChildren, formatLifespan } from '../core/gedcom-parser.js';
import { findKinship } from '../core/analytics.js';

function escCsv(v) {
  const s = String(v ?? '');
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function latestResidence(person) {
  const resis = (person.events || []).filter(e => e.tag === 'RESI' && e.place);
  if (resis.length > 0) return resis[resis.length - 1].place;
  return person.birth?.place || '';
}

/* ---------- 1. Contact Cards (.vcf vCard 3.0) ---------- */
export function exportVCard(tree, people, opts = {}) {
  const refRoot = opts.referenceRootId || tree.defaultRootId;
  const groupName = opts.groupName || tree.meta?.treeName || 'Family Tree';
  const livingOnly = Boolean(opts.livingOnly);

  const cards = [];
  for (const p of people) {
    if (!p) continue;
    if (livingOnly && !p.isLiving) continue;

    const fullName = displayName(p, false);
    const kin = refRoot && p.id !== refRoot ? findKinship(tree, refRoot, p.id, false)?.relationship : null;
    const addr = latestResidence(p);
    const b = p.birth?.date;
    const bday = b?.year && b?.month && b?.day
      ? `${b.year}-${pad2(b.month)}-${pad2(b.day)}`
      : (b?.year ? `${b.year}-01-01` : '');

    const lines = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `N:${p.surname || ''};${p.given || fullName};;;`,
      `FN:${fullName}`,
      `CATEGORIES:${groupName}`,
    ];
    if (bday) lines.push(`BDAY:${bday}`);
    if (addr) lines.push(`ADR;TYPE=HOME:;;${addr.replace(/;/g, ',')};;;;`);
    const noteBits = [];
    if (kin && !kin.startsWith('No direct')) noteBits.push(`Family Relation: ${kin}`);
    if (formatLifespan(p, false)) noteBits.push(`Lifespan: ${formatLifespan(p, false)}`);
    if (noteBits.length) lines.push(`NOTE:${noteBits.join(' | ')}`);
    if (p.photoDataUrl && p.photoDataUrl.startsWith('data:image/jpeg;base64,')) {
      const b64 = p.photoDataUrl.slice('data:image/jpeg;base64,'.length);
      lines.push(`PHOTO;ENCODING=b;TYPE=JPEG:${b64}`);
    }
    lines.push('END:VCARD');
    cards.push(lines.join('\r\n'));
  }
  return cards.join('\r\n') + '\r\n';
}

/* ---------- 2. Family Calendar (.ics RFC 5545) ---------- */
export function exportCalendarIcs(tree, opts = {}) {
  const includeBirthdays = opts.includeBirthdays !== false;
  const includeAnniversaries = opts.includeAnniversaries !== false;
  const includeMemorials = Boolean(opts.includeMemorials);
  const livingOnly = opts.livingOnly !== false;
  const yearNow = new Date().getFullYear();

  const events = [];
  const pushYearlyEvent = (uid, month, day, summary, desc) => {
    const dt = `${yearNow}${pad2(month)}${pad2(day)}`;
    events.push([
      'BEGIN:VEVENT',
      `UID:${uid}@family-tree-studio`,
      `DTSTART;VALUE=DATE:${dt}`,
      'RRULE:FREQ=YEARLY',
      `SUMMARY:${summary.replace(/[,;]/g, '')}`,
      `DESCRIPTION:${desc.replace(/\r?\n/g, '\\n')}`,
      'END:VEVENT',
    ].join('\r\n'));
  };

  if (includeBirthdays) {
    for (const p of tree.individuals.values()) {
      if (livingOnly && !p.isLiving) continue;
      const b = p.birth?.date;
      if (b?.month && b?.day) {
        const yrText = b.year ? ` (Born ${b.year})` : '';
        pushYearlyEvent(
          `bday-${p.id.replace(/[^a-z0-9]/gi, '')}`,
          b.month, b.day,
          `🎂 ${p.name}'s Birthday`,
          `${p.name}${yrText}${p.birth?.place ? ` — ${p.birth.place}` : ''}`
        );
      }
    }
  }

  if (includeAnniversaries) {
    for (const fam of tree.families.values()) {
      const m = fam.marriage?.date;
      if (!m?.month || !m?.day) continue;
      const h = fam.husb ? tree.individuals.get(fam.husb) : null;
      const w = fam.wife ? tree.individuals.get(fam.wife) : null;
      if (livingOnly && ((h && !h.isLiving) || (w && !w.isLiving))) continue;
      const couple = [h?.name, w?.name].filter(Boolean).join(' & ') || 'Family Couple';
      pushYearlyEvent(
        `anniv-${fam.id.replace(/[^a-z0-9]/gi, '')}`,
        m.month, m.day,
        `💍 ${couple} — Anniversary`,
        `Wedding Anniversary${m.year ? ` (Married ${m.year})` : ''}${fam.marriage?.place ? ` in ${fam.marriage.place}` : ''}`
      );
    }
  }

  if (includeMemorials) {
    for (const p of tree.individuals.values()) {
      const d = p.death?.date;
      if (d?.month && d?.day) {
        pushYearlyEvent(
          `mem-${p.id.replace(/[^a-z0-9]/gi, '')}`,
          d.month, d.day,
          `🕯️ In Memory of ${p.name}`,
          `Remembering ${p.name} (${formatLifespan(p, false)})`
        );
      }
    }
  }

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Family Tree Studio//Family Calendar//EN',
    `X-WR-CALNAME:${(tree.meta?.treeName || 'Family')} Birthdays & Anniversaries`,
    ...events,
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

/* ---------- 3. Apple (.vcf) & Google (.csv) Contacts Auditor ---------- */
function normName(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
}

function parseBirthdayIso(raw) {
  const s = String(raw || '').trim();
  const noYr = s.match(/^--(\d{1,2})[-/]?(\d{1,2})$/);
  if (noYr) {
    return { year: null, month: parseInt(noYr[1], 10), day: parseInt(noYr[2], 10) };
  }
  const m = s.match(/(\d{4})[-/]?(\d{2})[-/]?(\d{2})/);
  if (!m) return null;
  const yr = parseInt(m[1], 10);
  return { year: yr === 1604 ? null : yr, month: parseInt(m[2], 10), day: parseInt(m[3], 10) };
}

function parseContactsText(text, fileName = '') {
  const contacts = [];
  if (/BEGIN:VCARD/i.test(text) || fileName.toLowerCase().endsWith('.vcf')) {
    const blocks = text.split(/BEGIN:VCARD/i).slice(1);
    for (const blk of blocks) {
      const fn = blk.match(/^FN[^:]*:(.*)$/im)?.[1]?.trim() || '';
      const bdayRaw = blk.match(/^BDAY[^:]*:(.*)$/im)?.[1]?.trim() || '';
      const adrRaw = blk.match(/^ADR[^:]*:(.*)$/im)?.[1]?.replace(/;+/g, ', ').replace(/^,\s*|,\s*$/g, '').trim() || '';
      const email = blk.match(/^EMAIL[^:]*:(.*)$/im)?.[1]?.trim() || '';
      if (fn) contacts.push({ name: fn, birthday: parseBirthdayIso(bdayRaw), address: adrRaw, email });
    }
  } else {
    // Google Contacts CSV
    const lines = text.split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) return contacts;
    const headers = lines[0].split(',').map(h => h.replace(/^"|"$/g, '').trim().toLowerCase());
    const idxName = headers.findIndex(h => h === 'name' || h === 'full name');
    const idxFirst = headers.findIndex(h => h === 'first name' || h === 'given name');
    const idxLast = headers.findIndex(h => h === 'last name' || h === 'family name');
    const idxBday = headers.findIndex(h => h.includes('birthday'));
    const idxAddr = headers.findIndex(h => h.includes('address') && h.includes('formatted'));
    const idxEmail = headers.findIndex(h => h.includes('e-mail') && h.includes('value'));

    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(c => c.replace(/^"|"$/g, '').trim());
      const name = (idxName >= 0 && cols[idxName]) || [idxFirst >= 0 ? cols[idxFirst] : '', idxLast >= 0 ? cols[idxLast] : ''].filter(Boolean).join(' ');
      if (!name) continue;
      contacts.push({
        name,
        birthday: idxBday >= 0 ? parseBirthdayIso(cols[idxBday]) : null,
        address: idxAddr >= 0 ? cols[idxAddr] : '',
        email: idxEmail >= 0 ? cols[idxEmail] : '',
      });
    }
  }
  return contacts;
}

export function auditContactsAgainstTree(tree, fileText, fileName = '') {
  const contacts = parseContactsText(fileText, fileName);
  const treeByNorm = new Map();
  const treeSurnames = new Set();

  for (const p of tree.individuals.values()) {
    treeByNorm.set(normName(p.name), p);
    if (p.preferredName && p.surname) {
      const prefKey = normName(`${p.preferredName} ${p.surname}`);
      if (!treeByNorm.has(prefKey)) treeByNorm.set(prefKey, p);
    }
    if (p.given && p.surname) {
      const firstOnlyKey = normName(`${p.given.split(/\s+/)[0]} ${p.surname}`);
      if (!treeByNorm.has(firstOnlyKey)) treeByNorm.set(firstOnlyKey, p);
    }
    if (p.surname) treeSurnames.add(p.surname.toLowerCase());
  }

  let matchedCount = 0;
  const matchedIds = new Set();
  const birthdayMismatches = [];
  const missingBirthdaysInContacts = [];
  const missingBirthdaysInTree = [];
  const contactsNotInTree = [];

  for (const c of contacts) {
    const key = normName(c.name);
    const p = treeByNorm.get(key);
    if (!p) {
      const lastTok = key.split(' ').pop();
      if (lastTok && treeSurnames.has(lastTok)) {
        contactsNotInTree.push(c);
      }
      continue;
    }
    matchedCount++;
    matchedIds.add(p.id);
    const tb = p.birth?.date;
    const hasTreeFullBday = Boolean(tb?.year && tb?.month && tb?.day);
    const hasTreeMonthDay = Boolean(tb?.month && tb?.day);
    const fmtCb = (cb) => cb.year ? `${cb.year}-${pad2(cb.month)}-${pad2(cb.day)}` : `--${pad2(cb.month)}-${pad2(cb.day)}`;

    if (hasTreeMonthDay && c.birthday) {
      const yrConflict = Boolean(tb.year && c.birthday.year && tb.year !== c.birthday.year);
      if (yrConflict || tb.month !== c.birthday.month || tb.day !== c.birthday.day) {
        birthdayMismatches.push({
          personId: p.id,
          name: p.name,
          treeBirthday: tb.year ? `${tb.year}-${pad2(tb.month)}-${pad2(tb.day)}` : `--${pad2(tb.month)}-${pad2(tb.day)}`,
          contactBirthday: fmtCb(c.birthday),
        });
      } else if (!tb.year && c.birthday.year) {
        missingBirthdaysInTree.push({
          personId: p.id,
          name: p.name,
          contactBirthday: fmtCb(c.birthday),
        });
      }
    } else if (hasTreeFullBday && !c.birthday) {
      missingBirthdaysInContacts.push({
        personId: p.id,
        name: p.name,
        treeBirthday: `${tb.year}-${pad2(tb.month)}-${pad2(tb.day)}`,
      });
    } else if (!hasTreeMonthDay && c.birthday) {
      missingBirthdaysInTree.push({
        personId: p.id,
        name: p.name,
        contactBirthday: fmtCb(c.birthday),
      });
    }
  }

  const missingFromContacts = tree.list
    .filter(p => p.isLiving && !matchedIds.has(p.id))
    .map(p => ({ personId: p.id, name: p.name, lifespan: formatLifespan(p, false) }));

  return {
    totalContactsParsed: contacts.length,
    matchedCount,
    birthdayMismatches,
    missingBirthdaysInContacts,
    missingBirthdaysInTree,
    missingFromContacts,
    contactsNotInTree,
  };
}

/**
 * Generates an enriched vCard (.vcf) containing all contacts that are missing birthdays,
 * have mismatched birthdays, or are living relatives missing from the user's phone contacts,
 * ready to re-import into Apple Contacts or Google Contacts in 1 tap.
 */
export function buildEnrichedVCardFromAudit(tree, audit, opts = {}) {
  if (!tree || !audit) return '';
  const ids = new Set();
  for (const m of audit.missingBirthdaysInContacts || []) ids.add(m.personId);
  for (const m of audit.birthdayMismatches || []) ids.add(m.personId);
  if (opts.includeMissingRelatives) {
    for (const m of audit.missingFromContacts || []) ids.add(m.personId);
  }
  const people = Array.from(ids).map(id => tree.individuals.get(id)).filter(Boolean);
  if (people.length === 0) return '';
  return exportVCard(tree, people, {
    referenceRootId: opts.referenceRootId || tree.defaultRootId,
    groupName: `${tree.meta?.treeName || 'Family'} (Enriched)`,
  });
}

/* ---------- 4. Household Holiday Card Mailing List (.csv) ---------- */
export function exportHouseholdMailingCsv(tree, opts = {}) {
  const livingOnly = opts.livingOnly !== false;
  const rows = [['Household Label', 'Members', 'Address']];
  const seen = new Set();

  for (const p of tree.individuals.values()) {
    if (seen.has(p.id)) continue;
    if (livingOnly && !p.isLiving) continue;

    const addr = latestResidence(p);
    const spGroups = getSpousesAndChildren(p, tree.families, tree.individuals);
    const livingSpouse = spGroups.map(g => g.spouse).find(sp => sp && (!livingOnly || sp.isLiving) && !seen.has(sp.id));

    if (livingSpouse) {
      const spAddr = latestResidence(livingSpouse);
      const sameAddr = !addr || !spAddr || addr.toLowerCase() === spAddr.toLowerCase();
      if (sameAddr) {
        seen.add(p.id);
        seen.add(livingSpouse.id);
        const sameSur = p.surname && livingSpouse.surname && p.surname.toLowerCase() === livingSpouse.surname.toLowerCase();
        const label = sameSur
          ? `${p.given || p.name} & ${livingSpouse.given || livingSpouse.name} ${p.surname}`
          : `${p.name} & ${livingSpouse.name}`;
        rows.push([label, `${p.name}; ${livingSpouse.name}`, addr || spAddr]);
        continue;
      }
    }

    seen.add(p.id);
    rows.push([p.name, p.name, addr]);
  }

  return rows.map(r => r.map(escCsv).join(',')).join('\n') + '\n';
}

/* ---------- 5. Pure-JS Binary JPEG EXIF (DateTimeOriginal + GPS) Parser ---------- */
export function parseExifFromJpegBuffer(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const result = { dateTaken: null, rawDate: null, lat: null, lng: null };
  if (bytes.length < 12 || view.getUint16(0) !== 0xFFD8) return result;

  let offset = 2;
  while (offset + 4 < bytes.length) {
    const marker = view.getUint16(offset);
    offset += 2;
    if (marker === 0xFFD9 || marker === 0xFFDA) break;
    const size = view.getUint16(offset);
    if (marker === 0xFFE1 && size > 8) {
      // Check "Exif\0\0"
      if (bytes[offset + 2] === 0x45 && bytes[offset + 3] === 0x78 && bytes[offset + 4] === 0x69 && bytes[offset + 5] === 0x66) {
        const tiffStart = offset + 8;
        const little = view.getUint16(tiffStart) === 0x4949;
        const u16 = (o) => view.getUint16(o, little);
        const u32 = (o) => view.getUint32(o, little);
        const readAscii = (o, len) => {
          let s = '';
          for (let i = 0; i < len && o + i < bytes.length; i++) {
            const c = bytes[o + i];
            if (c === 0) break;
            s += String.fromCharCode(c);
          }
          return s.trim();
        };
        const readDms = (o) => {
          const d = u32(o) / (u32(o + 4) || 1);
          const m = u32(o + 8) / (u32(o + 12) || 1);
          const s = u32(o + 16) / (u32(o + 20) || 1);
          return d + m / 60 + s / 3600;
        };

        const ifd0 = tiffStart + u32(tiffStart + 4);
        let exifOff = null;
        let gpsOff = null;
        const n0 = u16(ifd0);
        for (let i = 0; i < n0; i++) {
          const e = ifd0 + 2 + i * 12;
          const tag = u16(e);
          if (tag === 0x8769) exifOff = tiffStart + u32(e + 8);
          else if (tag === 0x8825) gpsOff = tiffStart + u32(e + 8);
        }

        if (exifOff && exifOff + 2 < bytes.length) {
          const ne = u16(exifOff);
          for (let i = 0; i < ne; i++) {
            const e = exifOff + 2 + i * 12;
            const tag = u16(e);
            if (tag === 0x9003 || tag === 0x9004) {
              const count = u32(e + 4);
              const valOff = count <= 4 ? e + 8 : tiffStart + u32(e + 8);
              const raw = readAscii(valOff, count);
              result.rawDate = raw;
              const dm = raw.match(/(\d{4}):(\d{2}):(\d{2})/);
              if (dm) result.dateTaken = `${dm[1]}-${dm[2]}-${dm[3]}`;
              break;
            }
          }
        }

        if (gpsOff && gpsOff + 2 < bytes.length) {
          const ng = u16(gpsOff);
          let latRef = 'N', lngRef = 'E', latVal = null, lngVal = null;
          for (let i = 0; i < ng; i++) {
            const e = gpsOff + 2 + i * 12;
            const tag = u16(e);
            if (tag === 0x0001) latRef = String.fromCharCode(bytes[e + 8]);
            else if (tag === 0x0002) latVal = readDms(tiffStart + u32(e + 8));
            else if (tag === 0x0003) lngRef = String.fromCharCode(bytes[e + 8]);
            else if (tag === 0x0004) lngVal = readDms(tiffStart + u32(e + 8));
          }
          if (latVal !== null) result.lat = latRef === 'S' ? -latVal : latVal;
          if (lngVal !== null) result.lng = lngRef === 'W' ? -lngVal : lngVal;
        }
      }
      break;
    }
    offset += size;
  }
  return result;
}

/* ---------- 6. Large-Print "Family Faces & Names" Cognitive / Keepsake Photo Book ---------- */
export function buildLargePrintPhotoBookHtml(tree, people, opts = {}) {
  const refRoot = opts.referenceRootId ? tree.individuals.get(opts.referenceRootId) : null;
  const title = opts.title || `${tree.meta?.treeName || 'Our Family'} — Faces & Names Keepsake Book`;
  const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const cards = people.slice(0, 60).map(p => {
    const kin = refRoot && p.id !== refRoot.id ? findKinship(tree, refRoot.id, p.id, false)?.relationship : null;
    const cue = kin && !kin.startsWith('No direct')
      ? `${refRoot.given || refRoot.name}'s ${kin}`
      : formatLifespan(p, false);
    const sp = getSpousesAndChildren(p, tree.families, tree.individuals).map(g => g.spouse?.name).filter(Boolean);
    const initials = p.name.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
    const imgHtml = p.photoDataUrl
      ? `<img src="${p.photoDataUrl}" alt="${esc(p.name)}" />`
      : `<div class="mono">${esc(initials)}</div>`;

    return `<article class="book-card">
      <div class="book-photo">${imgHtml}</div>
      <h2>${esc(p.name)}</h2>
      ${cue ? `<p class="cue">${esc(cue)}</p>` : ''}
      ${sp.length ? `<p class="sub">Married to ${esc(sp.join(', '))}</p>` : ''}
      ${latestResidence(p) ? `<p class="sub">${esc(latestResidence(p))}</p>` : ''}
    </article>`;
  }).join('');

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/><title>${esc(title)}</title>
<style>
  @page { margin: 0.45in; }
  body { font-family: Georgia, serif; background: #faf7f0; color: #1a2320; margin: 0; padding: 24px; }
  .toolbar { display:flex; justify-content:space-between; align-items:center; margin-bottom:20px; padding:12px 16px; background:#fff; border:1px solid #d9cfbc; border-radius:10px; font-family:system-ui,sans-serif; }
  .toolbar button { padding:8px 16px; border-radius:8px; border:none; background:#1e4237; color:#fff; font-weight:600; cursor:pointer; }
  h1 { text-align:center; font-size:32px; margin:0 0 24px; color:#1e4237; }
  .grid { display:grid; grid-template-columns:repeat(2, 1fr); gap:20px; }
  .book-card { background:#fff; border:2px solid #d5cab5; border-radius:16px; padding:22px; text-align:center; break-inside:avoid; }
  .book-photo { width:150px; height:150px; margin:0 auto 14px; border-radius:50%; overflow:hidden; border:3px solid #1e4237; display:flex; align-items:center; justify-content:center; background:#edf3f0; }
  .book-photo img { width:100%; height:100%; object-fit:cover; }
  .mono { font-size:48px; font-weight:700; color:#1e4237; }
  .book-card h2 { font-size:26px; margin:0 0 6px; }
  .cue { font-size:18px; font-weight:700; color:#1e4237; margin:0 0 6px; font-family:system-ui,sans-serif; }
  .sub { font-size:15px; color:#4f5954; margin:3px 0; font-family:system-ui,sans-serif; }
  @media print { .toolbar { display:none; } body { background:#fff; padding:0; } }
</style></head>
<body>
  <div class="toolbar"><strong>Large-Print Keepsake Book (${people.length} pages/cards)</strong><button onclick="window.print()">Print / Save as PDF</button></div>
  <h1>${esc(title)}</h1>
  <section class="grid">${cards}</section>
</body></html>`;
}

/* ---------- 7. Maps, Street View, Ancestry & Historical Research Deep Links ---------- */
export function isFictionalPlace(place) {
  return /\b(shire|gondor|hobbiton|buckland|michel delving|great smials|brandy hall|longbottom|budgeford|middle-earth|rivendell|mirkwood|erebor|esgaroth|bree|trollshaws)\b/i.test(place || '');
}

export function isNonGeographicPlace(place) {
  const s = String(place || '').trim();
  if (!s) return true;
  if (isFictionalPlace(s)) return true;
  // Detect non-location descriptors sometimes entered in Ancestry PLAC boxes (e.g. "WWII Veteran, US Navy...", "Cub Scout Master", "Operator Midland Parking Company")
  if (/\b(veteran|discharged|seaman|private|corporal|sergeant|captain|company\s+[a-z]\b|scout\s+master|civil\s+war\s*-|wwii|wwi|world\s+war)\b/i.test(s)) return true;
  if (/^(operator|owner|manager|salesman|clerk|student|business\s+card|awarded)\b/i.test(s)) return true;
  return false;
}

export function buildPlaceMapLinks(place) {
  const pl = String(place || '').trim();
  if (!pl || isNonGeographicPlace(pl)) return null;
  const q = encodeURIComponent(pl);
  return {
    mapsUrl: `https://www.google.com/maps/search/?api=1&query=${q}`,
    streetViewUrl: `https://www.google.com/maps/search/?api=1&query=${q}&layer=c`,
  };
}

export function buildResearchLinks(person) {
  if (!person || person.isLiving || person.origin?.countryCode === 'SHIRE' || person.origin?.countryCode === 'GONDOR') return [];
  const given = encodeURIComponent(person.given || '');
  const sur = encodeURIComponent(person.surname || '');
  const bY = person.birth?.date?.year || '';
  const dY = person.death?.date?.year || '';
  const qFull = encodeURIComponent(`${person.name} ${bY}`.trim());

  const links = [];
  if (person.ancestryUrl) {
    links.push({ label: 'View on Ancestry', url: person.ancestryUrl, primary: true });
  } else {
    links.push({ label: 'Search Ancestry', url: `https://www.ancestry.com/search/?name=${given}_${sur}${bY ? `&birth=${bY}` : ''}` });
  }
  links.push({ label: 'Find A Grave', url: `https://www.findagrave.com/memorial/search?firstname=${given}&lastname=${sur}${bY ? `&birthyear=${bY}` : ''}${dY ? `&deathyear=${dY}` : ''}` });
  links.push({ label: 'Historic Newspapers', url: `https://chroniclingamerica.loc.gov/search/pages/results/?andtext=${qFull}` });
  return links;
}

export function isMediaCreditKind(kind = '') {
  return /\b(film|tv|imdb|documentary|broadcast|stage|music|comedy|theatre|theater|media|press|podcast)\b/i.test(String(kind || ''));
}

export function buildImdbSearchUrl(name = '') {
  const q = encodeURIComponent(String(name || '').trim());
  return q ? `https://www.imdb.com/find/?q=${q}&s=nm` : 'https://www.imdb.com/';
}

export function formatWorkLinkBadge(url, customLabel = '') {
  const href = String(url || '').trim();
  if (!/^https?:\/\//i.test(href)) return null;
  let host = '';
  try { host = new URL(href).hostname.replace(/^www\./i, '').toLowerCase(); } catch { return null; }

  const explicit = String(customLabel || '').trim();
  if (host.includes('imdb.com')) return { icon: '🎬', label: explicit || 'IMDb', href };
  if (host.includes('rottentomatoes.com')) return { icon: '🍅', label: explicit || 'Rotten Tomatoes', href };
  if (host.includes('tv.apple.com')) return { icon: '📺', label: explicit || 'Apple TV', href };
  if (host.includes('primevideo.com') || host.includes('amazon.com')) return { icon: '▶️', label: explicit || 'Prime Video', href };
  if (host.includes('youtube.com') || host.includes('youtu.be')) return { icon: '▶️', label: explicit || 'Watch Video', href };
  if (host.includes('wikipedia.org')) return { icon: '📖', label: explicit || 'Wikipedia', href };
  if (host.includes('backstage.com')) return { icon: '🎭', label: explicit || 'Backstage Profile', href };
  if (host.includes('tvguide.com') || host.includes('tvinsider.com')) return { icon: '📺', label: explicit || 'TV Credits', href };
  if (host.includes('tdcommons.org') || host.includes('publications.aap.org') || host.includes('pubmed.ncbi') || host.includes('doi.org')) {
    return { icon: '📄', label: explicit || 'Read Paper', href };
  }
  return { icon: '🔗', label: explicit || 'Open Link', href };
}

export function getWorkLinks(work) {
  if (!work) return [];
  const raw = [];
  if (work.url) raw.push({ url: work.url, label: work.urlLabel || '' });
  if (Array.isArray(work.links)) {
    for (const item of work.links) {
      if (typeof item === 'string') raw.push({ url: item, label: '' });
      else if (item && item.url) raw.push({ url: item.url, label: item.label || '' });
    }
  }
  const seen = new Set();
  const badges = [];
  for (const r of raw) {
    const badge = formatWorkLinkBadge(r.url, r.label);
    if (!badge || seen.has(badge.href)) continue;
    seen.add(badge.href);
    badges.push(badge);
  }
  return badges;
}

