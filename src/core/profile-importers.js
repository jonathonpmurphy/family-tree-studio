/**
 * profile-importers.js — Local-Only Contact Card (.vcf vCard) & LinkedIn PDF/Resume Text Importers.
 * 100% browser-local parsing (zero scraping, zero data leaving the user's device).
 */

function normName(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function formatIsoDateForGed(raw) {
  const s = String(raw || '').trim();
  const months = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const noYr = s.match(/^--(\d{2})-?(\d{2})$/);
  if (noYr) {
    const mo = parseInt(noYr[1], 10);
    const d = parseInt(noYr[2], 10);
    return (mo >= 1 && mo <= 12) ? `${d} ${months[mo]}` : '';
  }
  const clean = s.replace(/[^0-9-]/g, '');
  const m = clean.match(/^(\d{4})-?(\d{2})-?(\d{2})$/);
  if (!m) return '';
  const mo = parseInt(m[2], 10);
  const d = parseInt(m[3], 10);
  if (mo < 1 || mo > 12) return m[1];
  if (parseInt(m[1], 10) === 1604) return `${d} ${months[mo]}`;
  return `${d} ${months[mo]} ${m[1]}`;
}

/**
 * Parses Apple Contacts / Google Contacts .vcf (vCard 3.0 / 4.0) text into structured contacts.
 */
export function parseVCardText(vcfText = '') {
  const unfolded = String(vcfText || '').replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').replace(/\r\n/g, '\n');
  const cards = unfolded.split(/BEGIN:VCARD/i).slice(1);
  const contacts = [];

  for (const block of cards) {
    const lines = block.split('\n');
    const rec = { name: '', nickname: '', birthday: '', cityState: '', email: '', phone: '', org: '', note: '' };
    for (const line of lines) {
      if (/^END:VCARD/i.test(line)) break;
      const idx = line.indexOf(':');
      if (idx < 0) continue;
      const key = line.slice(0, idx).toUpperCase().split(';')[0];
      const val = line.slice(idx + 1).trim();
      if (!val) continue;
      if (key === 'FN') rec.name = val;
      else if (key === 'N' && !rec.name) {
        const [last, first] = val.split(';');
        rec.name = `${first || ''} ${last || ''}`.trim();
      } else if (key === 'NICKNAME') rec.nickname = val;
      else if (key === 'BDAY') rec.birthday = formatIsoDateForGed(val);
      else if (key === 'EMAIL' && !rec.email) rec.email = val;
      else if (key === 'TEL' && !rec.phone) rec.phone = val;
      else if (key === 'ORG') rec.org = val.replace(/;+/g, ', ').replace(/,\s*$/, '');
      else if (key === 'ADR' && !rec.cityState) {
        const parts = val.split(';'); // ;;street;city;state;zip;country
        const place = [parts[3], parts[4], parts[6]].map(s => String(s || '').trim()).filter(Boolean).join(', ');
        if (place) rec.cityState = place;
      }
    }
    if (rec.name) contacts.push(rec);
  }
  return contacts;
}

/**
 * Matches parsed vCard contacts against living people in the tree and suggests safe, non-destructive patches.
 */
export function buildVCardSuggestions(tree, vcfText) {
  const contacts = parseVCardText(vcfText);
  if (!tree) return { contacts, suggestions: [] };

  const byName = new Map();
  for (const p of tree.individuals.values()) {
    const k = normName(p.name);
    if (k) byName.set(k, p);
    if (p.preferredName && p.surname) {
      byName.set(normName(`${p.preferredName} ${p.surname}`), p);
    }
  }

  const suggestions = [];
  const yr = String(new Date().getFullYear());
  for (const c of contacts) {
    const match = byName.get(normName(c.name));
    if (!match) continue;
    const events = [];
    const changes = [];
    if (c.birthday && !match.birth?.date?.display) {
      events.push({ tag: 'BIRT', label: 'Birth', date: c.birthday, place: '' });
      changes.push(`Add birthday: ${c.birthday}`);
    }
    if (c.cityState) {
      const hasSame = (match.events || []).some(e => (e.tag === 'RESI' || e.tag === 'ADDR') && normName(e.place).includes(normName(c.cityState.split(',')[0])));
      if (!hasSame) {
        events.push({ tag: 'RESI', label: 'Current Residence', date: yr, place: c.cityState, value: 'Current Residence' });
        changes.push(`Current city: ${c.cityState}`);
      }
    }
    if (c.org) {
      events.push({ tag: 'OCCU', label: 'Occupation', value: c.org });
      changes.push(`Workplace: ${c.org}`);
    }
    const preferredName = (c.nickname && !match.preferredName) ? c.nickname : '';
    if (preferredName) changes.push(`Preferred name: "${preferredName}"`);

    if (changes.length > 0) {
      suggestions.push({
        personId: match.id,
        personName: match.name,
        changes,
        patch: {
          ...(preferredName ? { preferredName } : {}),
          ...(events.length ? { events } : {}),
        },
      });
    }
  }
  return { contacts, suggestions };
}

/**
 * Parses pasted LinkedIn "Save to PDF" / Resume text into structured OCCU and EDUC life facts.
 */
export function parseLinkedInResumeText(rawText = '') {
  const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n').map(l => l.trim()).filter(Boolean);
  const facts = [];
  let section = 'general';

  const dateRangeRe = /\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+)?(19\d{2}|20\d{2})\s*(?:[-–—]|to)\s*((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+)?(19\d{2}|20\d{2}|Present|Current)\b/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^(Experience|Work Experience|Employment)$/i.test(line)) { section = 'experience'; continue; }
    if (/^(Education|Academic Background)$/i.test(line)) { section = 'education'; continue; }
    if (/^(Skills|Honors|Awards|Certifications|Licenses|Languages|Volunteer)$/i.test(line)) { section = 'other'; continue; }

    const dm = line.match(dateRangeRe);
    if (!dm) continue;
    const dateStr = dm[0].replace(/\s+/g, ' ').trim();
    const prev1 = i > 0 ? lines[i - 1] : '';
    const prev2 = i > 1 ? lines[i - 2] : '';
    const next1 = i + 1 < lines.length ? lines[i + 1] : '';
    const looksLikePlace = /,/.test(next1) && next1.length < 70 && !dateRangeRe.test(next1);

    if (section === 'education' || /\b(University|College|Institute|School|B\.?S\.?|B\.?A\.?|M\.?S\.?|M\.?B\.?A\.?|Ph\.?D\.?)\b/i.test(`${prev2} ${prev1}`)) {
      const value = [prev2, prev1].filter(s => s && !/^(Education|Experience)$/i.test(s) && !dateRangeRe.test(s)).join(' — ').slice(0, 140);
      if (value) {
        facts.push({ tag: 'EDUC', label: 'Education', value, date: dateStr, place: looksLikePlace ? next1 : '' });
      }
    } else if (section === 'experience' || section === 'general') {
      const title = prev1 && !/^(Experience|Education)$/i.test(prev1) && !dateRangeRe.test(prev1) ? prev1 : '';
      const org = prev2 && !/^(Experience|Education)$/i.test(prev2) && !dateRangeRe.test(prev2) && prev2.length < 80 ? prev2 : '';
      const value = org && title && org !== title ? `${title} at ${org}` : (title || org);
      if (value) {
        facts.push({ tag: 'OCCU', label: 'Career', value: value.slice(0, 140), date: dateStr, place: looksLikePlace ? next1 : '' });
      }
    }
  }
  return facts;
}
