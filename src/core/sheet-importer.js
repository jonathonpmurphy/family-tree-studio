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
    refIdToGedcomId: Object.fromEntries(Array.from(byRefId.entries()).map(([k, rec]) => [k, rec.id])),
    stats: { people: people.length, families: families.length, warnings },
  };
}

export const PETS_TEMPLATE_HEADERS = [
  'Pet ID',
  'Pet Name',
  'Species',
  'Breed / Color',
  'Years / Dates',
  'Owner(s) in Tree',
  'Fun Story / Notes',
];

export const BLANK_PETS_CSV = PETS_TEMPLATE_HEADERS.join(',') + '\n';

/**
 * Cleans a downloaded Google Sheets / Excel filename into a human-friendly tree title.
 * Example: "Ashley & Sherry's Family Tree Starter Sheet (Stickney _ Wynn) - 1. Family Tree (Edit Here).csv"
 *       -> "Ashley & Sherry's Family Tree (Stickney & Wynn)"
 */
export function cleanImportedSheetTitle(raw = '') {
  let s = String(raw || '').trim();
  if (!s) return 'My Family Tree';
  s = s.replace(/\.(csv|tsv|txt|xlsx|ged|gedcom)$/i, '');
  s = s.replace(/\s+[-–—]\s+(?:\d+\.\s*)?(?:family\s*tree|family\s*pets|people|relatives|sheet\s*\d+|tab\s*\d+).*$/i, '');
  s = s.replace(/\s*\(edit\s*here\)\s*/gi, ' ');
  s = s.replace(/\bStarter(?:\s+Sheet)?\b/gi, '');
  s = s.replace(/\s+_\s+/g, ' & ');
  s = s.replace(/\s{2,}/g, ' ').replace(/[-–—\s]+$/, '').trim();
  return s || 'My Family Tree';
}

/**
 * Detects whether a CSV/TSV table is a Family Pets tab rather than a People tab.
 */
export function isPetsCsvTable(csvText = '') {
  const rows = parseCsvRows(csvText);
  if (rows.length === 0) return false;
  const headers = rows[0].map(normKey);
  return headers.some(h => h === 'petname' || h === 'petid' || h === 'species' || h.includes('ownersintree'));
}

/**
 * Parses Tab 2 ("2. Family Pets") CSV/TSV rows and links every pet to its owners in `tree`!
 */
export function importPetsSheetToSidecar(petsCsvText, tree, refIdMap = {}) {
  const rows = parseCsvRows(petsCsvText);
  if (rows.length < 2) return { pets: [], stats: { pets: 0, linkedOwners: 0, warnings: [] } };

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

  const idxPetId = col('petid', 'id');
  const idxName = col('petname', 'name', 'pet');
  const idxSpecies = col('species', 'animal', 'type', 'kind');
  const idxBreed = col('breedcolor', 'breed', 'color');
  const idxDates = col('yearsdates', 'dates', 'years', 'lifespan', 'born');
  const idxOwners = col('ownersintree', 'owners', 'owner', 'person', 'familymember', 'belongsto');
  const idxStory = col('funstorynotes', 'story', 'notes', 'memories', 'bio');
  const idxAlbum = col('photoalbumlink', 'album', 'photolink', 'link');

  if (idxName < 0) {
    throw new Error('Could not find a "Pet Name" or "Name" column in the Pets CSV.');
  }

  const people = tree?.list || Array.from(tree?.individuals?.values?.() || []);
  const normPerson = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

  const resolveOwnerId = (rawToken) => {
    const clean = String(rawToken || '').trim();
    if (!clean) return null;
    const low = clean.toLowerCase();
    if (refIdMap && refIdMap[low] && tree?.individuals?.has?.(refIdMap[low])) {
      return refIdMap[low];
    }
    if (tree?.individuals?.has?.(clean)) return clean;

    const q = normPerson(clean);
    if (!q) return null;
    const qToks = q.split(' ');

    // 1) Exact full name, preferredName, or preferredFirst + surname
    for (const p of people) {
      const cands = [
        p.name,
        p.preferredName,
        p.given && p.surname ? `${p.given} ${p.surname}` : '',
        p.preferredName && p.surname ? `${p.preferredName} ${p.surname}` : '',
        ...(p.nicknames || []),
        ...(p.nicknames || []).map(n => p.surname ? `${n} ${p.surname}` : ''),
      ].filter(Boolean).map(normPerson);
      if (cands.includes(q)) return p.id;
    }

    // 2) First + Last match (ignoring middle names, e.g. "Ashley Sayre" -> "Ashley Paige Sayre", "Jon Murphy" -> "Jonathon Patrick Murphy")
    if (qToks.length >= 2) {
      const qFirst = qToks[0];
      const qLast = qToks[qToks.length - 1];
      for (const p of people) {
        const sur = normPerson(p.surname);
        if (sur !== qLast) continue;
        const pFirsts = [
          normPerson(p.given).split(' ')[0],
          normPerson(p.preferredName).split(' ')[0],
          ...(p.nicknames || []).map(n => normPerson(n).split(' ')[0]),
        ].filter(Boolean);
        if (pFirsts.some(f => f === qFirst || f.startsWith(qFirst) || qFirst.startsWith(f))) {
          return p.id;
        }
      }
    }

    // 3) Unique single given/preferred/nickname match (e.g. "Olivia", "Owen", "Sherry", "Gene", "Chelsea", "Scott", "Phil")
    if (qToks.length === 1) {
      const hits = people.filter(p => {
        const toks = [
          normPerson(p.preferredName),
          normPerson(p.given).split(' ')[0],
          ...(p.nicknames || []).map(normPerson),
        ].filter(Boolean);
        return toks.includes(q);
      });
      if (hits.length === 1) return hits[0].id;
      const livingHits = hits.filter(p => p.isLiving);
      if (livingHits.length === 1) return livingHits[0].id;
      if (hits.length > 1) return hits[0].id;
    }

    return null;
  };

  const pets = [];
  const warnings = [];
  let linkedOwners = 0;

  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const get = (i) => (i >= 0 ? String(cells[i] || '').trim() : '');
    const petName = get(idxName);
    const petIdRaw = get(idxPetId);
    if (!petName || petName.startsWith('#') || petIdRaw.startsWith('#') || normKey(petName) === 'petname') continue;

    const species = get(idxSpecies) || 'Dog';
    const breed = get(idxBreed);
    const dates = get(idxDates);
    const ownersRaw = get(idxOwners);
    let story = get(idxStory);
    const album = get(idxAlbum);
    if (album && !story.includes(album)) {
      story = story ? `${story} (Photos: ${album})` : `Photo album: ${album}`;
    }

    const ownerTokens = ownersRaw
      .split(/[;,/]|(?:\s+(?:&|and)\s+)/i)
      .map(s => s.trim())
      .filter(Boolean);
    const ownerIds = [];
    for (const tok of ownerTokens) {
      const pid = resolveOwnerId(tok);
      if (pid) {
        if (!ownerIds.includes(pid)) ownerIds.push(pid);
      } else {
        warnings.push(`Could not match pet "${petName}" owner "${tok}" to a person row yet.`);
      }
    }
    if (ownerIds.length === 0 && people[0]) {
      ownerIds.push(people[0].id);
    }
    linkedOwners += ownerIds.length;

    pets.push({
      id: petIdRaw ? `pet_${petIdRaw.toLowerCase().replace(/[^a-z0-9_-]/g, '')}` : `pet_${pets.length + 1}`,
      name: petName,
      species,
      breed,
      dates,
      owners: ownerIds,
      story,
    });
  }

  return {
    pets,
    stats: { pets: pets.length, linkedOwners, warnings },
  };
}

function decodeXmlEntities(s = '') {
  return String(s)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}

function colLettersToIndex(letters = '') {
  let n = 0;
  for (let i = 0; i < letters.length; i++) {
    n = n * 26 + (letters.toUpperCase().charCodeAt(i) - 64);
  }
  return Math.max(0, n - 1);
}

/**
 * Pure-JS multi-tab Excel / Google Sheets `.xlsx` workbook extractor!
 * Uses `extractZipEntries` so dropping a single `.xlsx` file downloaded from Google Sheets
 * automatically imports BOTH Tab 1 ("1. Family Tree") AND Tab 2 ("2. Family Pets") together!
 */
export async function parseXlsxWorkbookTabs(zipBytes, extractZipFn) {
  if (typeof extractZipFn !== 'function') {
    throw new Error('ZIP reader required for .xlsx import.');
  }
  const entries = await extractZipFn(zipBytes instanceof Uint8Array ? zipBytes : new Uint8Array(zipBytes));
  const byPath = new Map(entries.map(e => [e.name.replace(/^\/+/, ''), e.bytes || e.data]));
  const dec = new TextDecoder('utf-8');
  const readUtf8 = (p) => (byPath.has(p) ? dec.decode(byPath.get(p)) : '');

  // 1) Shared strings table
  const sharedStrings = [];
  const sstXml = readUtf8('xl/sharedStrings.xml');
  if (sstXml) {
    const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
    let m;
    while ((m = siRe.exec(sstXml)) !== null) {
      const tParts = [];
      const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
      let tm;
      while ((tm = tRe.exec(m[1])) !== null) {
        tParts.push(decodeXmlEntities(tm[1]));
      }
      sharedStrings.push(tParts.join(''));
    }
  }

  // 2) Workbook relationships (rId -> worksheets/sheetN.xml)
  const relMap = new Map();
  const relsXml = readUtf8('xl/_rels/workbook.xml.rels');
  if (relsXml) {
    const relRe = /<Relationship\b[^>]*>/g;
    let rm;
    while ((rm = relRe.exec(relsXml)) !== null) {
      const tag = rm[0];
      const idM = tag.match(/\bId="([^"]+)"/);
      const tgtM = tag.match(/\bTarget="([^"]+)"/);
      if (idM && tgtM) {
        const cleanTgt = tgtM[1].replace(/^\/+/, '');
        relMap.set(idM[1], cleanTgt.startsWith('xl/') ? cleanTgt : `xl/${cleanTgt}`);
      }
    }
  }

  // 3) Sheet names + ordered targets
  const sheetDefs = [];
  const wbXml = readUtf8('xl/workbook.xml');
  if (wbXml) {
    const shRe = /<sheet\b[^>]*>/g;
    let sm;
    let idx = 1;
    while ((sm = shRe.exec(wbXml)) !== null) {
      const tag = sm[0];
      const nameM = tag.match(/\bname="([^"]+)"/);
      const ridM = tag.match(/\br:id="([^"]+)"/);
      const title = nameM ? decodeXmlEntities(nameM[1]) : `Sheet${idx}`;
      const path = (ridM && relMap.get(ridM[1])) || `xl/worksheets/sheet${idx}.xml`;
      sheetDefs.push({ title, path });
      idx++;
    }
  }
  if (sheetDefs.length === 0) {
    for (const k of byPath.keys()) {
      if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(k)) {
        sheetDefs.push({ title: k.split('/').pop().replace('.xml', ''), path: k });
      }
    }
  }

  const rowsToCsv = (rows) => rows
    .filter(r => r.some(c => String(c || '').trim().length > 0))
    .map(r => r.map(v => {
      const s = String(v ?? '');
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    }).join(','))
    .join('\n');

  const tabs = [];
  for (const def of sheetDefs) {
    const xml = readUtf8(def.path);
    if (!xml) continue;
    const rows = [];
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
    let rMatch;
    while ((rMatch = rowRe.exec(xml)) !== null) {
      const rowCells = [];
      const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
      let cMatch;
      while ((cMatch = cellRe.exec(rMatch[1])) !== null) {
        const attrs = cMatch[1] || '';
        const inner = cMatch[2] || '';
        const refM = attrs.match(/\br="([A-Z]+)\d+"/i);
        const colIdx = refM ? colLettersToIndex(refM[1]) : rowCells.length;
        const typeM = attrs.match(/\bt="([^"]+)"/);
        const cellType = typeM ? typeM[1] : '';
        let val = '';
        if (cellType === 'inlineStr') {
          const tParts = [];
          const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
          let tm;
          while ((tm = tRe.exec(inner)) !== null) tParts.push(decodeXmlEntities(tm[1]));
          val = tParts.join('');
        } else {
          const vM = inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
          const rawV = vM ? decodeXmlEntities(vM[1]) : '';
          if (cellType === 's') {
            val = sharedStrings[parseInt(rawV, 10)] ?? '';
          } else if (cellType === 'b') {
            val = rawV === '1' ? 'TRUE' : 'FALSE';
          } else {
            val = rawV;
          }
        }
        while (rowCells.length <= colIdx) rowCells.push('');
        rowCells[colIdx] = String(val).trim();
      }
      if (rowCells.some(c => c.length > 0)) rows.push(rowCells);
    }
    if (rows.length > 0) {
      tabs.push({ title: def.title, rows, csv: rowsToCsv(rows) });
    }
  }

  const peopleTab = tabs.find(t => /family\s*tree|people|relatives|edit\s*here/i.test(t.title) && !/pet/i.test(t.title))
    || tabs.find(t => !isPetsCsvTable(t.csv) && !/instruction|how\s*to|readme|guide|dropdown/i.test(t.title))
    || tabs[0] || null;
  const petsTab = tabs.find(t => (/\bpets?\b/i.test(t.title) || isPetsCsvTable(t.csv)) && t !== peopleTab) || null;

  return {
    tabs,
    peopleCsv: peopleTab?.csv || '',
    petsCsv: petsTab?.csv || '',
    peopleTabTitle: peopleTab?.title || '',
    petsTabTitle: petsTab?.title || '',
  };
}

