/**
 * sheet-importer.js — Spreadsheet (CSV / TSV / Google Sheets paste) Quick-Start Tree Importer.
 * Lets any family member start a rich family tree from a simple table without an Ancestry .ged!
 *
 * Relationship rules (simple & forgiving):
 *  - 1 row = 1 person (any order works — oldest first or youngest first).
 *  - Parents & siblings: fill Parent 1 and/or Parent 2 on a child's row. Children sharing parents
 *    automatically become siblings (or half-siblings if they share one parent).
 *  - Spouses / partners: fill Spouse on either partner's row (both is fine too). Separate multiple
 *    spouses/remarriages with a semicolon (;). Optional Marriage Date maps 1:1 (or ; separated).
 *  - Same-name relatives (e.g., Sr. & Jr.): put a short code in Person ID (P1, P2…) and reference
 *    that ID in Parent 1 / Parent 2 / Spouse. Leave Person ID blank when names are unique!
 */

export const SHEET_TEMPLATE_HEADERS = [
  'Person ID',
  'Full Name',
  'Nickname',
  'Sex',
  'Birth Date',
  'Birth Place',
  'Death Date',
  'Death Place',
  'Burial Place',
  'Parent 1',
  'Parent 2',
  'Spouse',
  'Marriage Date',
  'Current City',
  'Occupation',
  'Notes',
];

export const BLANK_FAMILY_CSV = SHEET_TEMPLATE_HEADERS.join(',') + '\n';

export const SAMPLE_FAMILY_CSV = [
  SHEET_TEMPLATE_HEADERS.join(','),
  'P1,Arthur Pendelton,Art,M,14 Mar 1938,"Boston, Massachusetts, USA",9 Nov 2015,"Boston, Massachusetts, USA","Mount Auburn Cemetery, Cambridge, Massachusetts, USA",,,Margaret Ellis,18 Jun 1962,,Naval Architect,"US Navy veteran; loved sailing and woodworking"',
  'P2,Margaret Ellis,Mags,F,22 Jun 1940,"Portland, Maine, USA",,,,, ,Arthur Pendelton,18 Jun 1962,"Portland, Maine, USA",Botanical Illustrator,"Painted coastal Maine wildflowers"',
  'P3,Claire Pendelton,,F,5 Sep 1966,"Boston, Massachusetts, USA",,,,P1,P2,Daniel Alvarez,12 Oct 1991,"Denver, Colorado, USA",Pediatrician,"Loves mountain hiking and baking"',
  'P4,Daniel Alvarez,Dan,M,18 Jan 1965,"Santa Fe, New Mexico, USA",,,,,,Claire Pendelton,12 Oct 1991,"Denver, Colorado, USA",Civil Engineer,"Designed Colorado highway bridges"',
  'P5,Thomas Pendelton,Tommy,M,11 Apr 1969,"Boston, Massachusetts, USA",,,,P1,P2,"Sarah Lin; Elena Morales","14 Aug 1995; 20 Jun 2012","Austin, Texas, USA",Jazz Musician,"Demonstrates remarriage with two partners separated by semicolon"',
  'P6,Sarah Lin,,F,3 Feb 1970,"San Francisco, California, USA",,,,,,Thomas Pendelton,14 Aug 1995,"San Francisco, California, USA",Architect,',
  'P7,Elena Morales,,F,19 Jul 1974,"San Antonio, Texas, USA",,,,,,Thomas Pendelton,20 Jun 2012,"Austin, Texas, USA",Teacher,',
  'P8,Leo Alvarez,,M,12 Apr 1998,"Denver, Colorado, USA",,,,Claire Pendelton,Daniel Alvarez,,,"Seattle, Washington, USA",Software Engineer,"Sibling of Maya (auto-linked via shared parents)"',
  'P9,Maya Alvarez,,F,3 Oct 2001,"Denver, Colorado, USA",,,,Claire Pendelton,Daniel Alvarez,,,"Denver, Colorado, USA",Graphic Designer,"Sibling of Leo"',
  'P10,Nora Pendelton,,F,27 May 1999,"Austin, Texas, USA",,,,Thomas Pendelton,Sarah Lin,,,"Chicago, Illinois, USA",Veterinarian,"Cousin to Leo & Maya"',
  'P11,Arthur Pendelton,Artie,M,8 Jan 2014,"Austin, Texas, USA",,,,Thomas Pendelton,Elena Morales,,,"Austin, Texas, USA",Student,"Named after Grandpa Arthur (P1); half-brother to Nora"',
].join('\n');

export function parseCsvRows(text = '') {
  const raw = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!raw) return [];
  // Detect TSV (Google Sheets copy/paste) vs CSV
  const firstLine = raw.split('\n')[0] || '';
  const delim = (firstLine.split('\t').length > firstLine.split(',').length) ? '\t' : ',';

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === '"') {
        if (raw[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some(c => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some(c => c.length > 0)) rows.push(row);
  return rows;
}

function normKey(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function splitName(full) {
  const clean = String(full || '').trim();
  if (!clean) return { given: 'Unknown', surname: '' };
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return { given: parts[0], surname: '' };
  return { given: parts.slice(0, -1).join(' '), surname: parts[parts.length - 1] };
}

function normSex(s) {
  const v = String(s || '').trim().toUpperCase();
  if (v.startsWith('M')) return 'M';
  if (v.startsWith('F')) return 'F';
  if (v.startsWith('X') || v.startsWith('N')) return 'X';
  return 'U';
}

export function importSheetToGedcom(csvText, treeName = 'Spreadsheet Family Tree') {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    throw new Error('Paste at least a header row and 1 person row (CSV or Google Sheets tab-separated).');
  }

  const headers = rows[0].map(normKey);
  const col = (...candidates) => {
    for (const c of candidates) {
      const exact = headers.findIndex(h => h === c);
      if (exact >= 0) return exact;
    }
    for (const c of candidates) {
      const idx = headers.findIndex(h => h.includes(c));
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const idxRefId = col('personid', 'refid', 'id');
  const idxName = col('fullname', 'name', 'person');
  const idxGiven = col('given', 'firstname', 'first');
  const idxSurname = col('surname', 'lastname', 'last');
  const idxNick = col('nickname', 'preferredname', 'goesby');
  const idxSex = col('sex', 'gender');
  const idxBirthDate = col('birthdate', 'birthday', 'born', 'dob');
  const idxBirthPlace = col('birthplace', 'bornin');
  const idxDeathDate = col('deathdate', 'died');
  const idxDeathPlace = col('deathplace', 'diedin');
  const idxBurial = col('burialplace', 'cemetery', 'buried', 'burial');
  const idxP1 = col('parent1', 'father', 'dad', 'mother1');
  const idxP2 = col('parent2', 'mother', 'mom');
  const idxSpouse = col('spouse', 'spouses', 'partner', 'partners', 'marriedto');
  const idxMarrDate = col('marriagedate', 'marrieddate', 'weddingdate', 'married');
  const idxCity = col('currentcity', 'residence', 'city', 'location', 'address');
  const idxOcc = col('occupation', 'job', 'career');
  const idxNotes = col('notes', 'bio', 'story', 'memories');

  if (idxName < 0 && idxGiven < 0) {
    throw new Error('Could not find a "Full Name", "Name", or "First Name" column in the first row.');
  }

  const people = [];
  const byRefId = new Map();
  const byName = new Map();
  const duplicateNames = new Set();
  const warnings = [];

  const resolveOrCreate = (rawRef, sexHint = 'U') => {
    const clean = String(rawRef || '').trim();
    if (!clean) return null;
    const key = clean.toLowerCase();
    if (byRefId.has(key)) return byRefId.get(key);
    if (byName.has(key)) return byName.get(key);
    const { given, surname } = splitName(clean);
    const rec = {
      id: `@I${people.length + 1}@`,
      refId: '',
      name: clean,
      given,
      surname,
      nickname: '',
      sex: sexHint,
      birthDate: '',
      birthPlace: '',
      deathDate: '',
      deathPlace: '',
      burialPlace: '',
      parent1: '',
      parent2: '',
      spouse: '',
      marriageDate: '',
      city: '',
      occupation: '',
      notes: '',
      famc: [],
      fams: [],
    };
    people.push(rec);
    byName.set(key, rec);
    warnings.push(`Auto-created placeholder profile for "${clean}" (referenced in Parent/Spouse without their own row yet).`);
    return rec;
  };

  // Pass 1: create all explicit rows
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const get = (i) => (i >= 0 ? String(cells[i] || '').trim() : '');
    const refId = get(idxRefId);
    let name = get(idxName);
    let given = get(idxGiven);
    let surname = get(idxSurname);
    if (!name && (given || surname)) name = `${given} ${surname}`.trim();
    if (!name) continue;
    // Skip comment / helper rows starting with '#' or duplicated header lines
    if (name.startsWith('#') || refId.startsWith('#') || normKey(name) === 'fullname') continue;
    if (!given && !surname) ({ given, surname } = splitName(name));

    const refKey = refId ? refId.toLowerCase() : '';
    const nameKey = name.toLowerCase();
    let rec = (refKey && byRefId.has(refKey)) ? byRefId.get(refKey) : null;

    if (!rec && !refKey && byName.has(nameKey)) {
      // Exact same name with no Person ID — warn once, reuse row to avoid accidental dupes
      rec = byName.get(nameKey);
    }

    if (!rec) {
      if (byName.has(nameKey)) duplicateNames.add(name);
      rec = {
        id: `@I${people.length + 1}@`,
        refId,
        name,
        given,
        surname,
        famc: [],
        fams: [],
      };
      people.push(rec);
      if (refKey) byRefId.set(refKey, rec);
      if (!byName.has(nameKey)) byName.set(nameKey, rec);
    }
    rec.nickname = get(idxNick);
    rec.sex = normSex(get(idxSex));
    rec.birthDate = get(idxBirthDate);
    rec.birthPlace = get(idxBirthPlace);
    rec.deathDate = get(idxDeathDate);
    rec.deathPlace = get(idxDeathPlace);
    rec.burialPlace = get(idxBurial);
    rec.parent1 = get(idxP1);
    rec.parent2 = get(idxP2);
    rec.spouse = get(idxSpouse);
    rec.marriageDate = get(idxMarrDate);
    rec.city = get(idxCity);
    rec.occupation = get(idxOcc);
    rec.notes = get(idxNotes);
  }

  for (const dup of duplicateNames) {
    warnings.push(`Multiple rows named "${dup}" were kept separate via Person ID — reference their Person ID in Parent/Spouse columns for exact linking.`);
  }

  // Pass 2: link families (parents & spouses) deterministically
  const families = [];
  const famByCouple = new Map();

  const getOrCreateFamily = (pA, pB, marrDate = '') => {
    const ids = [pA?.id || '', pB?.id || ''].filter(Boolean).sort();
    const key = ids.join('|') || `single_${families.length}`;
    if (famByCouple.has(key)) {
      const existing = famByCouple.get(key);
      if (marrDate && !existing.marriageDate) existing.marriageDate = marrDate;
      return existing;
    }
    let husb = null;
    let wife = null;
    if (pA && pB) {
      if (pA.sex === 'F' && pB.sex !== 'F') { wife = pA.id; husb = pB.id; }
      else if (pB.sex === 'F' && pA.sex !== 'F') { husb = pA.id; wife = pB.id; }
      else { husb = pA.id; wife = pB.id; }
    } else if (pA) {
      if (pA.sex === 'F') wife = pA.id;
      else husb = pA.id;
    }
    const fam = { id: `@F${families.length + 1}@`, husb, wife, marriageDate: marrDate || '', children: [] };
    families.push(fam);
    famByCouple.set(key, fam);
    if (pA && !pA.fams.includes(fam.id)) pA.fams.push(fam.id);
    if (pB && !pB.fams.includes(fam.id)) pB.fams.push(fam.id);
    return fam;
  };

  for (const p of [...people]) {
    if (p.parent1 || p.parent2) {
      const pa = p.parent1 ? resolveOrCreate(p.parent1, 'M') : null;
      const pb = p.parent2 ? resolveOrCreate(p.parent2, 'F') : null;
      if (pa || pb) {
        const fam = getOrCreateFamily(pa, pb);
        if (!fam.children.includes(p.id)) fam.children.push(p.id);
        if (!p.famc.includes(fam.id)) p.famc.push(fam.id);
      }
    }
    if (p.spouse) {
      const spouseTokens = p.spouse.split(';').map(s => s.trim()).filter(Boolean);
      const marrTokens = String(p.marriageDate || '').split(';').map(s => s.trim());
      spouseTokens.forEach((spRaw, idx) => {
        const sp = resolveOrCreate(spRaw, p.sex === 'M' ? 'F' : (p.sex === 'F' ? 'M' : 'U'));
        if (sp && sp.id !== p.id) {
          getOrCreateFamily(p, sp, marrTokens[idx] || (spouseTokens.length === 1 ? p.marriageDate : ''));
        }
      });
    }
  }

  if (people.length === 0) throw new Error('No valid people rows found.');

  // Emit standards-compliant GEDCOM 5.5.1
  const out = [
    '0 HEAD',
    '1 SOUR Family Tree Studio',
    '2 NAME Family Tree Studio Spreadsheet Importer',
    `2 _TREE ${String(treeName || 'Family Tree').replace(/\r?\n/g, ' ')}`,
    '1 GEDC',
    '2 VERS 5.5.1',
    '2 FORM LINEAGE-LINKED',
    '1 CHAR UTF-8',
  ];

  const curYr = String(new Date().getFullYear());
  for (const p of people) {
    out.push(`0 ${p.id} INDI`);
    out.push(`1 NAME ${p.surname ? `${p.given} /${p.surname}/` : p.name}`);
    if (p.given) out.push(`2 GIVN ${p.given}`);
    if (p.surname) out.push(`2 SURN ${p.surname}`);
    if (p.nickname) out.push(`2 _PREF ${p.nickname}`);
    if (p.sex && p.sex !== 'U') out.push(`1 SEX ${p.sex}`);
    if (p.birthDate || p.birthPlace) {
      out.push('1 BIRT');
      if (p.birthDate) out.push(`2 DATE ${p.birthDate}`);
      if (p.birthPlace) out.push(`2 PLAC ${p.birthPlace}`);
    }
    if (p.deathDate || p.deathPlace) {
      out.push('1 DEAT');
      if (p.deathDate) out.push(`2 DATE ${p.deathDate}`);
      if (p.deathPlace) out.push(`2 PLAC ${p.deathPlace}`);
    }
    if (p.burialPlace) {
      out.push('1 BURI');
      out.push(`2 PLAC ${p.burialPlace}`);
    }
    if (p.city) {
      out.push('1 RESI Current Residence');
      out.push(`2 DATE ${curYr}`);
      out.push(`2 PLAC ${p.city}`);
    }
    if (p.occupation) out.push(`1 OCCU ${p.occupation}`);
    if (p.notes) out.push(`1 NOTE ${p.notes.replace(/\r?\n/g, ' ')}`);
    for (const fid of p.famc) out.push(`1 FAMC ${fid}`);
    for (const fid of p.fams) out.push(`1 FAMS ${fid}`);
  }

  for (const f of families) {
    out.push(`0 ${f.id} FAM`);
    if (f.husb) out.push(`1 HUSB ${f.husb}`);
    if (f.wife) out.push(`1 WIFE ${f.wife}`);
    if (f.marriageDate) {
      out.push('1 MARR');
      out.push(`2 DATE ${f.marriageDate}`);
    }
    for (const cid of f.children) out.push(`1 CHIL ${cid}`);
  }
  out.push('0 TRLR');

  return {
    gedcom: out.join('\n') + '\n',
    stats: { people: people.length, families: families.length, warnings },
  };
}
