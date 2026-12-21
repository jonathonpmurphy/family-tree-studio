/**
 * person-editor.js — Unified Add / Edit Person & Relationship Builder.
 * Supports creating a brand-new person linked as Child, Spouse/Partner, Parent, Sibling,
 * or Standalone, and editing any existing person's identity, vitals, residence, and occupation
 * cleanly in RAM while generating deterministic PR patch payloads.
 */

import { parseGedcomDate, normalizeNicknameList, rebuildPersonSearch } from './gedcom-parser.js';

export function generateNextId(map, prefix = 'I') {
  let maxNum = 100000;
  for (const id of map.keys()) {
    const m = String(id).match(new RegExp(`^@${prefix}(\\d+)@$`));
    if (m) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n >= maxNum) maxNum = n + 1;
    }
  }
  let candidate = `@${prefix}${maxNum}@`;
  while (map.has(candidate)) {
    maxNum += 1;
    candidate = `@${prefix}${maxNum}@`;
  }
  return candidate;
}

function makeEvent(tag, label, { date = '', place = '', value = '' } = {}) {
  const cleanDate = String(date || '').trim();
  const cleanPlace = String(place || '').trim();
  const cleanVal = String(value || '').trim();
  if (!cleanDate && !cleanPlace && !cleanVal) return null;
  return {
    tag,
    label,
    value: cleanVal,
    date: cleanDate ? parseGedcomDate(cleanDate) : null,
    place: cleanPlace,
    notes: [],
    sources: [],
    _fromPatch: true,
  };
}

function upsertPrimaryEvent(person, tag, label, { date, place, value }) {
  const cleanDate = String(date ?? '').trim();
  const cleanPlace = String(place ?? '').trim();
  const cleanVal = String(value ?? '').trim();
  const existing = (person.events || []).find(e => e.tag === tag);
  if (!cleanDate && !cleanPlace && !cleanVal) {
    if (tag === 'DEAT') {
      person.death = null;
      person.events = (person.events || []).filter(e => e.tag !== 'DEAT');
    }
    return null;
  }
  if (existing) {
    if (date !== undefined) existing.date = cleanDate ? parseGedcomDate(cleanDate) : null;
    if (place !== undefined) existing.place = cleanPlace;
    if (value !== undefined) existing.value = cleanVal;
    existing._fromPatch = true;
    return existing;
  }
  const created = makeEvent(tag, label, { date: cleanDate, place: cleanPlace, value: cleanVal });
  if (created) {
    person.events = [...(person.events || []), created];
    person.events.sort((a, b) => (a.date?.sortKey ?? 50000000) - (b.date?.sortKey ?? 50000000));
  }
  return created;
}

/**
 * Edits an existing individual in-place and returns a serializable patch object for PR sync.
 */
export function editPersonInTree(tree, personId, updates = {}) {
  if (!tree || !personId) throw new Error('Tree and personId are required');
  const person = tree.individuals.get(personId);
  if (!person) throw new Error(`Person ${personId} not found`);

  const patch = {};
  if (updates.given !== undefined) {
    person.given = String(updates.given || '').trim();
    patch.given = person.given;
  }
  if (updates.surname !== undefined) {
    person.surname = String(updates.surname || '').trim();
    patch.surname = person.surname;
  }
  if (updates.given !== undefined || updates.surname !== undefined) {
    const suffix = person.nameSuffix ? ` ${person.nameSuffix}` : '';
    person.name = `${person.given || ''} ${person.surname || ''}${suffix}`.trim() || person.name;
  }
  if (updates.preferredName !== undefined) {
    person.preferredName = String(updates.preferredName || '').trim();
    patch.preferredName = person.preferredName;
  }
  if (updates.nicknames !== undefined) {
    const rawNicks = Array.isArray(updates.nicknames)
      ? updates.nicknames
      : String(updates.nicknames || '').split(/[,;]+/);
    person.nicknames = normalizeNicknameList(rawNicks);
    patch.nicknames = person.nicknames;
  }
  if (updates.sex !== undefined && ['M', 'F', 'X', 'U'].includes(String(updates.sex).toUpperCase())) {
    person.sex = String(updates.sex).toUpperCase();
    patch.sex = person.sex;
  }

  const patchEvents = [];
  if (updates.birthDate !== undefined || updates.birthPlace !== undefined) {
    const bEv = upsertPrimaryEvent(person, 'BIRT', 'Birth', {
      date: updates.birthDate ?? person.birth?.date?.display ?? '',
      place: updates.birthPlace ?? person.birth?.place ?? '',
    });
    if (bEv) {
      person.birth = bEv;
      patch.birth = { date: bEv.date?.display || '', place: bEv.place || '' };
    }
  }

  if (updates.deathDate !== undefined || updates.deathPlace !== undefined || updates.isLiving !== undefined) {
    const hasDeathInfo = Boolean(String(updates.deathDate || '').trim() || String(updates.deathPlace || '').trim());
    if (updates.isLiving === true && !hasDeathInfo) {
      person.isLiving = true;
      person.death = null;
      person.events = (person.events || []).filter(e => e.tag !== 'DEAT');
      patch.isLiving = true;
    } else if (hasDeathInfo || updates.isLiving === false) {
      person.isLiving = false;
      patch.isLiving = false;
      if (hasDeathInfo) {
        const dEv = upsertPrimaryEvent(person, 'DEAT', 'Death', {
          date: updates.deathDate ?? person.death?.date?.display ?? '',
          place: updates.deathPlace ?? person.death?.place ?? '',
        });
        if (dEv) {
          person.death = dEv;
          patch.death = { date: dEv.date?.display || '', place: dEv.place || '' };
        }
      }
    }
  }

  if (updates.currentResidence !== undefined && String(updates.currentResidence).trim()) {
    const yr = String(new Date().getFullYear());
    const resiEv = makeEvent('RESI', 'Current Residence', {
      date: yr,
      place: String(updates.currentResidence).trim(),
      value: 'Current Residence',
    });
    if (resiEv) {
      person.events = [...(person.events || []), resiEv];
      person.events.sort((a, b) => (a.date?.sortKey ?? 50000000) - (b.date?.sortKey ?? 50000000));
      patchEvents.push({ tag: 'RESI', label: 'Current Residence', date: yr, place: resiEv.place, value: 'Current Residence' });
    }
  }

  if (updates.occupation !== undefined && String(updates.occupation).trim()) {
    const occEv = makeEvent('OCCU', 'Occupation', {
      value: String(updates.occupation).trim(),
    });
    if (occEv) {
      person.events = [...(person.events || []), occEv];
      patchEvents.push({ tag: 'OCCU', label: 'Occupation', value: occEv.value });
    }
  }

  if (updates.note !== undefined && String(updates.note).trim()) {
    person.notes = [...(person.notes || []), String(updates.note).trim()];
    patch.note = String(updates.note).trim();
  }

  if (patchEvents.length > 0) patch.events = patchEvents;
  rebuildPersonSearch(person);
  return { person, patchEntry: patch };
}

/**
 * Creates a brand-new person and wires them into the family graph cleanly.
 * relationType: 'child' | 'spouse' | 'parent' | 'sibling' | 'standalone'
 */
export function createPersonInTree(tree, spec = {}, relationSpec = {}) {
  if (!tree) throw new Error('Tree is required');
  const given = String(spec.given || '').trim();
  const surname = String(spec.surname || '').trim();
  const fullName = `${given} ${surname}`.trim();
  if (!fullName) throw new Error('At least a first or last name is required.');

  const id = spec.id && !tree.individuals.has(spec.id) ? spec.id : generateNextId(tree.individuals, 'I');
  const sex = ['M', 'F', 'X', 'U'].includes(String(spec.sex || 'U').toUpperCase()) ? String(spec.sex || 'U').toUpperCase() : 'U';
  const rawNicks = Array.isArray(spec.nicknames) ? spec.nicknames : String(spec.nicknames || '').split(/[,;]+/);
  const nicknames = normalizeNicknameList(rawNicks);
  const preferredName = String(spec.preferredName || '').trim();

  const events = [];
  const birth = makeEvent('BIRT', 'Birth', { date: spec.birthDate, place: spec.birthPlace });
  if (birth) events.push(birth);
  const death = makeEvent('DEAT', 'Death', { date: spec.deathDate, place: spec.deathPlace });
  if (death) events.push(death);
  const resi = makeEvent('RESI', 'Current Residence', {
    date: spec.currentResidence ? String(new Date().getFullYear()) : '',
    place: spec.currentResidence,
    value: spec.currentResidence ? 'Current Residence' : '',
  });
  if (resi) events.push(resi);
  const occu = makeEvent('OCCU', 'Occupation', { value: spec.occupation });
  if (occu) events.push(occu);

  const isLiving = death ? false : (spec.isLiving !== undefined ? Boolean(spec.isLiving) : true);
  const person = {
    id,
    name: fullName,
    given,
    surname,
    nameSuffix: '',
    preferredName,
    nicknames,
    sex,
    birth: birth || null,
    death: death || null,
    burial: null,
    events,
    notes: spec.note ? [String(spec.note).trim()] : [],
    media: [],
    externalLinks: [],
    ancestryRecords: [],
    ancestryUrl: null,
    sourceIds: [],
    famc: [],
    fams: [],
    stories: [],
    pets: [],
    works: [],
    heirlooms: [],
    relations: [],
    dna: null,
    isLiving,
    photoDataUrl: spec.photoDataUrl || null,
    _createdInStudio: true,
  };
  rebuildPersonSearch(person);
  tree.individuals.set(id, person);

  const relType = relationSpec?.type || 'standalone';
  const anchorId = relationSpec?.anchorId || null;
  const anchor = anchorId ? tree.individuals.get(anchorId) : null;
  let touchedFamily = null;

  const ensureFam = (famId, init) => {
    let fam = famId ? tree.families.get(famId) : null;
    if (!fam) {
      const nextFid = generateNextId(tree.families, 'F');
      fam = { id: nextFid, husb: null, wife: null, children: [], events: [], notes: [], ...init };
      tree.families.set(nextFid, fam);
    }
    return fam;
  };

  if (anchor && relType === 'spouse') {
    const husb = anchor.sex === 'F' ? id : (sex === 'F' ? anchor.id : anchor.id);
    const wife = husb === anchor.id ? id : anchor.id;
    const marr = makeEvent('MARR', 'Marriage', { date: relationSpec.marriageDate, place: relationSpec.marriagePlace });
    touchedFamily = ensureFam(null, { husb, wife, children: [], events: marr ? [marr] : [] });
    if (!anchor.fams.includes(touchedFamily.id)) anchor.fams.push(touchedFamily.id);
    if (!person.fams.includes(touchedFamily.id)) person.fams.push(touchedFamily.id);
  } else if (anchor && relType === 'child') {
    let targetFam = null;
    if (relationSpec.familyId && tree.families.has(relationSpec.familyId)) {
      targetFam = tree.families.get(relationSpec.familyId);
    } else if (relationSpec.otherParentId) {
      targetFam = (anchor.fams || [])
        .map(fid => tree.families.get(fid))
        .find(f => f && (f.husb === relationSpec.otherParentId || f.wife === relationSpec.otherParentId)) || null;
      if (!targetFam) {
        const other = tree.individuals.get(relationSpec.otherParentId);
        const husb = anchor.sex === 'F' ? (other?.id || null) : anchor.id;
        const wife = husb === anchor.id ? (other?.id || null) : anchor.id;
        targetFam = ensureFam(null, { husb, wife, children: [] });
        if (!anchor.fams.includes(targetFam.id)) anchor.fams.push(targetFam.id);
        if (other && !other.fams.includes(targetFam.id)) other.fams.push(targetFam.id);
      }
    } else if (anchor.fams?.length === 1) {
      targetFam = tree.families.get(anchor.fams[0]);
    } else {
      targetFam = ensureFam(null, anchor.sex === 'F' ? { wife: anchor.id } : { husb: anchor.id });
      if (!anchor.fams.includes(targetFam.id)) anchor.fams.push(targetFam.id);
    }
    if (!targetFam.children.includes(id)) targetFam.children.push(id);
    if (!person.famc.includes(targetFam.id)) person.famc.push(targetFam.id);
    touchedFamily = targetFam;
  } else if (anchor && relType === 'parent') {
    let targetFam = anchor.famc?.[0] ? tree.families.get(anchor.famc[0]) : null;
    if (!targetFam || (targetFam.husb && targetFam.wife)) {
      targetFam = ensureFam(null, { children: [anchor.id] });
      if (!anchor.famc.includes(targetFam.id)) anchor.famc.push(targetFam.id);
    }
    if (sex === 'F' && !targetFam.wife) targetFam.wife = id;
    else if (sex === 'M' && !targetFam.husb) targetFam.husb = id;
    else if (!targetFam.husb) targetFam.husb = id;
    else targetFam.wife = id;
    if (!person.fams.includes(targetFam.id)) person.fams.push(targetFam.id);
    touchedFamily = targetFam;
  } else if (anchor && relType === 'sibling') {
    let targetFam = anchor.famc?.[0] ? tree.families.get(anchor.famc[0]) : null;
    if (!targetFam) {
      targetFam = ensureFam(null, { children: [anchor.id] });
      if (!anchor.famc.includes(targetFam.id)) anchor.famc.push(targetFam.id);
    }
    if (!targetFam.children.includes(id)) targetFam.children.push(id);
    if (!person.famc.includes(targetFam.id)) person.famc.push(targetFam.id);
    touchedFamily = targetFam;
  }

  // Serializable record for Vault sidecars & PR submission
  const personRecord = {
    id: person.id,
    given: person.given,
    surname: person.surname,
    preferredName: person.preferredName,
    nicknames: person.nicknames,
    sex: person.sex,
    isLiving: person.isLiving,
    birthDate: birth?.date?.display || '',
    birthPlace: birth?.place || '',
    deathDate: death?.date?.display || '',
    deathPlace: death?.place || '',
    currentResidence: resi?.place || '',
    occupation: occu?.value || '',
    note: spec.note ? String(spec.note).trim() : '',
    relation: anchor ? { type: relType, anchorId: anchor.id, familyId: touchedFamily?.id || null } : { type: 'standalone' },
  };
  const familyRecord = touchedFamily
    ? {
        id: touchedFamily.id,
        husb: touchedFamily.husb || null,
        wife: touchedFamily.wife || null,
        children: [...(touchedFamily.children || [])],
        events: (touchedFamily.events || []).map(ev => ({
          tag: ev.tag,
          date: ev.date?.display || '',
          place: ev.place || '',
        })),
      }
    : null;

  return { person, family: touchedFamily, personRecord, familyRecord };
}
