/**
 * sheet-importer.js — Spreadsheet (CSV / TSV / Google Sheets paste) Quick-Start Tree Importer.
 * Lets any family member start a rich family tree from a simple table without an Ancestry .ged!
 */

export const SAMPLE_FAMILY_CSV = [
  'Name,Sex,Birth Date,Birth Place,Death Date,Death Place,Parent 1,Parent 2,Spouse,Current City,Occupation,Notes',
  'Arthur Pendelton,M,14 Mar 1938,"Boston, Massachusetts, USA",9 Nov 2015,"Boston, Massachusetts, USA",,,Margaret Ellis,,Naval Architect,"Loved sailing and woodworking"',
  'Margaret Ellis,F,22 Jun 1940,"Portland, Maine, USA",,,, ,Arthur Pendelton,"Portland, Maine, USA",Botanical Illustrator,"Painted coastal wildflowers"',
  'Claire Pendelton,F,5 Sep 1966,"Boston, Massachusetts, USA",,,Arthur Pendelton,Margaret Ellis,Daniel Alvarez,"Denver, Colorado, USA",Pediatrician,"Goes by Claire"',
  'Daniel Alvarez,M,18 Jan 1965,"Santa Fe, New Mexico, USA",,,,,Claire Pendelton,"Denver, Colorado, USA",Civil Engineer,',
  'Leo Alvarez,M,12 Apr 1998,"Denver, Colorado, USA",,,Daniel Alvarez,Claire Pendelton,,"Seattle, Washington, USA",Software Engineer,',
  'Maya Alvarez,F,3 Oct 2001,"Denver, Colorado, USA",,,Daniel Alvarez,Claire Pendelton,,"Denver, Colorado, USA",Graphic Designer,',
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
      const idx = headers.findIndex(h => h === c || h.includes(c));
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const idxName = col('fullname', 'name', 'person');
  const idxGiven = col('given', 'firstname', 'first');
  const idxSurname = col('surname', 'lastname', 'last');
  const idxNick = col('nickname', 'preferredname', 'goesby');
  const idxSex = col('sex', 'gender');
  const idxBirthDate = col('birthdate', 'birthday', 'born', 'dob');
  const idxBirthPlace = col('birthplace', 'bornin');
  const idxDeathDate = col('deathdate', 'died');
  const idxDeathPlace = col('deathplace', 'diedin');
  const idxP1 = col('parent1', 'father', 'dad', 'mother1');
  const idxP2 = col('parent2', 'mother', 'mom');
  const idxSpouse = col('spouse', 'partner', 'marriedto');
  const idxCity = col('currentcity', 'residence', 'city', 'location', 'address');
  const idxOcc = col('occupation', 'job', 'career');
  const idxNotes = col('notes', 'bio', 'story', 'memories');

  if (idxName < 0 && idxGiven < 0) {
    throw new Error('Could not find a "Name" or "First Name" column in the first row.');
  }

  const people = [];
  const byName = new Map();
  const warnings = [];

  const getOrCreateStub = (rawName, sexHint = 'U') => {
    const clean = String(rawName || '').trim();
    if (!clean) return null;
    const key = clean.toLowerCase();
    if (byName.has(key)) return byName.get(key);
    const { given, surname } = splitName(clean);
    const rec = {
      id: `@I${people.length + 1}@`,
      name: clean,
      given,
      surname,
      nickname: '',
      sex: sexHint,
      birthDate: '',
      birthPlace: '',
      deathDate: '',
      deathPlace: '',
      parent1: '',
      parent2: '',
      spouse: '',
      city: '',
      occupation: '',
      notes: '',
      famc: [],
      fams: [],
    };
    people.push(rec);
    byName.set(key, rec);
    return rec;
  };

  // Pass 1: create all explicit rows
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const get = (i) => (i >= 0 ? String(cells[i] || '').trim() : '');
    let name = get(idxName);
    let given = get(idxGiven);
    let surname = get(idxSurname);
    if (!name && (given || surname)) name = `${given} ${surname}`.trim();
    if (!name) continue;
    if (!given && !surname) ({ given, surname } = splitName(name));

    const key = name.toLowerCase();
    let rec = byName.get(key);
    if (!rec) {
      rec = {
        id: `@I${people.length + 1}@`,
        name,
        given,
        surname,
        famc: [],
        fams: [],
      };
      people.push(rec);
      byName.set(key, rec);
    }
    rec.nickname = get(idxNick);
    rec.sex = normSex(get(idxSex));
    rec.birthDate = get(idxBirthDate);
    rec.birthPlace = get(idxBirthPlace);
    rec.deathDate = get(idxDeathDate);
    rec.deathPlace = get(idxDeathPlace);
    rec.parent1 = get(idxP1);
    rec.parent2 = get(idxP2);
    rec.spouse = get(idxSpouse);
    rec.city = get(idxCity);
    rec.occupation = get(idxOcc);
    rec.notes = get(idxNotes);
  }

  // Pass 2: link families (parents & spouses) deterministically
  const families = [];
  const famByCouple = new Map();

  const getOrCreateFamily = (pA, pB) => {
    const ids = [pA?.id || '', pB?.id || ''].filter(Boolean).sort();
    const key = ids.join('|') || `single_${families.length}`;
    if (ids.length === 2 && famByCouple.has(key)) return famByCouple.get(key);
    if (ids.length === 1 && famByCouple.has(key)) return famByCouple.get(key);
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
    const fam = { id: `@F${families.length + 1}@`, husb, wife, children: [] };
    families.push(fam);
    famByCouple.set(key, fam);
    if (pA && !pA.fams.includes(fam.id)) pA.fams.push(fam.id);
    if (pB && !pB.fams.includes(fam.id)) pB.fams.push(fam.id);
    return fam;
  };

  for (const p of [...people]) {
    if (p.parent1 || p.parent2) {
      const pa = p.parent1 ? getOrCreateStub(p.parent1, 'M') : null;
      const pb = p.parent2 ? getOrCreateStub(p.parent2, 'F') : null;
      if (pa || pb) {
        const fam = getOrCreateFamily(pa, pb);
        if (!fam.children.includes(p.id)) fam.children.push(p.id);
        if (!p.famc.includes(fam.id)) p.famc.push(fam.id);
      }
    }
    if (p.spouse) {
      const sp = getOrCreateStub(p.spouse, p.sex === 'M' ? 'F' : (p.sex === 'F' ? 'M' : 'U'));
      if (sp && sp.id !== p.id) getOrCreateFamily(p, sp);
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
    for (const cid of f.children) out.push(`1 CHIL ${cid}`);
  }
  out.push('0 TRLR');

  return {
    gedcom: out.join('\n') + '\n',
    stats: { people: people.length, families: families.length, warnings },
  };
}
