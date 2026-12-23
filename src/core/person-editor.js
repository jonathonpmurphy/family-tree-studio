/**
 * person-editor.js — Unified Add / Edit Person & Relationship Builder.
 * Supports creating a brand-new person linked as Child, Spouse/Partner, Parent, Sibling,
 * or Standalone, and editing any existing person's identity, vitals, residence, and occupation
 * cleanly in RAM while generating deterministic PR patch payloads.
 */

import { parseGedcomDate, normalizeNicknameList, rebuildPersonSearch } from './gedcom-parser.js';
import { detectPlaceOrigin } from './places.js';

function computePersonOrigin(person) {
  let origin = detectPlaceOrigin(person?.birth?.place || '');
  if (!origin.countryCode) {
    for (const ev of person?.events || []) {
      if (ev?.place) {
        const cand = detectPlaceOrigin(ev.place);
        if (cand.countryCode) { origin = cand; break; }
      }
    }
  }
  return origin;
}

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

  if (updates.occupation !== undefined) {
    const cleanOccu = String(updates.occupation).trim();
    const existingIdx = (person.events || []).map(e => e.tag).lastIndexOf('OCCU');
    if (cleanOccu) {
      const occEv = makeEvent('OCCU', 'Occupation', { value: cleanOccu });
      if (occEv) {
        if (existingIdx >= 0) {
          person.events = [...person.events];
          person.events[existingIdx] = { ...person.events[existingIdx], value: cleanOccu };
        } else {
          person.events = [...(person.events || []), occEv];
        }
        patchEvents.push({ tag: 'OCCU', label: 'Occupation', value: cleanOccu, replacePrimary: true });
      }
    } else if (existingIdx >= 0) {
      person.events = person.events.filter((_, idx) => idx !== existingIdx);
    }
  }

  if (updates.note !== undefined && String(updates.note).trim()) {
    person.notes = [...(person.notes || []), String(updates.note).trim()];
    patch.note = String(updates.note).trim();
  }

  if (patchEvents.length > 0) patch.events = patchEvents;
  if (updates.birthPlace !== undefined || updates.currentResidence !== undefined || !person.origin?.countryCode) {
    person.origin = computePersonOrigin(person);
  }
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
  const vaultId = tree.vaultId || '';
  const person = {
    id,
    vaultId,
    uid: vaultId ? `${vaultId}:${id}` : id,
    name: fullName,
    given,
    surname,
    nameSuffix: '',
    preferredName,
    nicknames,
    altNames: [],
    sex,
    birth: birth || null,
    death: death || null,
    burial: null,
    causeOfDeath: '',
    events,
    notes: spec.note ? [String(spec.note).trim()] : [],
    mediaIds: [],
    inlineMedia: [],
    media: [],
    externalLinks: [],
    ancestryApids: [],
    ancestryRecords: [],
    ancestryUrl: null,
    sourceIds: new Set(),
    citationCount: 0,
    famc: [],
    fams: [],
    stories: [],
    pets: [],
    works: [],
    heirlooms: [],
    relations: [],
    dna: null,
    origin: computePersonOrigin({ birth, events }),
    isLiving,
    photoDataUrl: spec.photoDataUrl || null,
    _createdInStudio: true,
  };
  rebuildPersonSearch(person);
  tree.individuals.set(id, person);
  tree.list = Array.from(tree.individuals.values());
  if (tree.stats) tree.stats.people = tree.individuals.size;

  const relType = relationSpec?.type || 'standalone';
  const anchorId = relationSpec?.anchorId || null;
  const anchor = anchorId ? tree.individuals.get(anchorId) : null;
  let touchedFamily = null;

  const ensureFam = (famId, init) => {
    let fam = famId ? tree.families.get(famId) : null;
    if (!fam) {
      const nextFid = generateNextId(tree.families, 'F');
      const famEvents = init?.events || [];
      fam = {
        id: nextFid,
        vaultId,
        uid: vaultId ? `${vaultId}:${nextFid}` : nextFid,
        husb: null,
        wife: null,
        children: [],
        marriage: famEvents.find(e => e.tag === 'MARR') || null,
        divorce: famEvents.find(e => e.tag === 'DIV') || null,
        events: [],
        notes: [],
        citationCount: 0,
        ...init,
      };
      tree.families.set(nextFid, fam);
      if (tree.stats) tree.stats.families = tree.families.size;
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

/**
 * Links two already-existing people in the tree as 'spouse' | 'parent' | 'child' | 'sibling'.
 * Returns the created/updated family record so changes can also be persisted via sidecar PRs.
 */
export function linkExistingPeople(tree, anchorId, otherId, relationType = 'spouse', opts = {}) {
  if (!tree) throw new Error('Tree is required');
  if (!anchorId || !otherId || anchorId === otherId) throw new Error('Pick two distinct people to link.');
  const anchor = tree.individuals.get(anchorId);
  const other = tree.individuals.get(otherId);
  if (!anchor || !other) throw new Error('One or both people were not found in the active tree.');

  const ensureFam = (init = {}) => {
    const nextFid = generateNextId(tree.families, 'F');
    const fam = { id: nextFid, husb: null, wife: null, children: [], events: [], notes: [], ...init };
    tree.families.set(nextFid, fam);
    return fam;
  };

  let touched = null;
  if (relationType === 'spouse') {
    const existing = (anchor.fams || [])
      .map(fid => tree.families.get(fid))
      .find(f => f && (f.husb === other.id || f.wife === other.id));
    if (existing) {
      touched = existing;
    } else {
      const husb = anchor.sex === 'F' && other.sex !== 'F' ? other.id : anchor.id;
      const wife = husb === anchor.id ? other.id : anchor.id;
      const marr = makeEvent('MARR', 'Marriage', { date: opts.marriageDate, place: opts.marriagePlace });
      touched = ensureFam({ husb, wife, children: [], events: marr ? [marr] : [] });
      if (!anchor.fams.includes(touched.id)) anchor.fams.push(touched.id);
      if (!other.fams.includes(touched.id)) other.fams.push(touched.id);
    }
  } else if (relationType === 'child') {
    // other becomes a child of anchor
    let fam = anchor.fams?.length === 1 ? tree.families.get(anchor.fams[0]) : null;
    if (!fam) {
      fam = ensureFam(anchor.sex === 'F' ? { wife: anchor.id } : { husb: anchor.id });
      if (!anchor.fams.includes(fam.id)) anchor.fams.push(fam.id);
    }
    if (!fam.children.includes(other.id)) fam.children.push(other.id);
    if (!other.famc.includes(fam.id)) other.famc.push(fam.id);
    touched = fam;
  } else if (relationType === 'parent') {
    // other becomes a parent of anchor
    let fam = anchor.famc?.[0] ? tree.families.get(anchor.famc[0]) : null;
    if (!fam || (fam.husb && fam.wife && fam.husb !== other.id && fam.wife !== other.id)) {
      fam = ensureFam({ children: [anchor.id] });
      if (!anchor.famc.includes(fam.id)) anchor.famc.push(fam.id);
    }
    if (fam.husb !== other.id && fam.wife !== other.id) {
      if (other.sex === 'F' && !fam.wife) fam.wife = other.id;
      else if (other.sex === 'M' && !fam.husb) fam.husb = other.id;
      else if (!fam.husb) fam.husb = other.id;
      else fam.wife = other.id;
    }
    if (!other.fams.includes(fam.id)) other.fams.push(fam.id);
    touched = fam;
  } else if (relationType === 'sibling') {
    let fam = anchor.famc?.[0] ? tree.families.get(anchor.famc[0]) : (other.famc?.[0] ? tree.families.get(other.famc[0]) : null);
    if (!fam) fam = ensureFam({ children: [] });
    if (!fam.children.includes(anchor.id)) fam.children.push(anchor.id);
    if (!fam.children.includes(other.id)) fam.children.push(other.id);
    if (!anchor.famc.includes(fam.id)) anchor.famc.push(fam.id);
    if (!other.famc.includes(fam.id)) other.famc.push(fam.id);
    touched = fam;
  } else {
    throw new Error(`Unsupported relationType: ${relationType}`);
  }

  return {
    family: touched,
    familyRecord: touched ? {
      id: touched.id,
      husb: touched.husb || null,
      wife: touched.wife || null,
      children: [...(touched.children || [])],
      events: (touched.events || []).map(ev => ({ tag: ev.tag, date: ev.date?.display || '', place: ev.place || '' })),
    } : null,
  };
}

/**
 * Unlinks any direct spouse or parent-child relationship between personIdA and personIdB.
 */
export function unlinkExistingRelation(tree, personIdA, personIdB) {
  if (!tree || !personIdA || !personIdB) return { removed: 0 };
  const a = tree.individuals.get(personIdA);
  const b = tree.individuals.get(personIdB);
  if (!a || !b) return { removed: 0 };
  let removed = 0;

  for (const fam of tree.families.values()) {
    // Spouse pair
    if ((fam.husb === a.id && fam.wife === b.id) || (fam.husb === b.id && fam.wife === a.id)) {
      if (fam.husb === b.id) fam.husb = null;
      if (fam.wife === b.id) fam.wife = null;
      b.fams = (b.fams || []).filter(fid => fid !== fam.id);
      removed++;
    }
    // Parent -> child (A parent of B)
    if ((fam.husb === a.id || fam.wife === a.id) && (fam.children || []).includes(b.id)) {
      fam.children = fam.children.filter(cid => cid !== b.id);
      b.famc = (b.famc || []).filter(fid => fid !== fam.id);
      removed++;
    }
    // Parent -> child (B parent of A)
    if ((fam.husb === b.id || fam.wife === b.id) && (fam.children || []).includes(a.id)) {
      fam.children = fam.children.filter(cid => cid !== a.id);
      a.famc = (a.famc || []).filter(fid => fid !== fam.id);
      removed++;
    }
  }
  return { removed };
}

/**
 * Merges a duplicate person (duplicateId) cleanly into keepId without losing any vitals,
 * portraits, stories, works, pets, notes, events, or family links, then removes duplicateId.
 */
export function mergeDuplicatePeople(tree, keepId, duplicateId) {
  if (!tree) throw new Error('Tree is required');
  if (!keepId || !duplicateId || keepId === duplicateId) throw new Error('Pick two distinct people to merge.');
  const keep = tree.individuals.get(keepId);
  const dup = tree.individuals.get(duplicateId);
  if (!keep || !dup) throw new Error('Could not find both profiles in the active tree.');

  if (!keep.given && dup.given) keep.given = dup.given;
  if (!keep.surname && dup.surname) keep.surname = dup.surname;
  if (!keep.preferredName && dup.preferredName) keep.preferredName = dup.preferredName;
  keep.nicknames = normalizeNicknameList([...(keep.nicknames || []), ...(dup.nicknames || [])]);
  if ((!keep.sex || keep.sex === 'U') && dup.sex && dup.sex !== 'U') keep.sex = dup.sex;
  if (!keep.birth && dup.birth) keep.birth = dup.birth;
  if (!keep.death && dup.death) { keep.death = dup.death; keep.isLiving = false; }
  if (!keep.burial && dup.burial) keep.burial = dup.burial;
  if (!keep.photoDataUrl && dup.photoDataUrl) keep.photoDataUrl = dup.photoDataUrl;

  const evKeys = new Set((keep.events || []).map(e => `${e.tag}|${e.date?.display || ''}|${e.place || ''}|${e.value || ''}`));
  for (const ev of (dup.events || [])) {
    const k = `${ev.tag}|${ev.date?.display || ''}|${ev.place || ''}|${ev.value || ''}`;
    if (!evKeys.has(k)) {
      keep.events.push(ev);
      evKeys.add(k);
    }
  }
  keep.events.sort((x, y) => (x.date?.sortKey ?? 50000000) - (y.date?.sortKey ?? 50000000));

  keep.notes = Array.from(new Set([...(keep.notes || []), ...(dup.notes || [])]));
  keep.stories = [...(keep.stories || []), ...(dup.stories || [])];
  keep.works = [...(keep.works || []), ...(dup.works || [])];
  keep.pets = [...(keep.pets || []), ...(dup.pets || [])];
  keep.heirlooms = [...(keep.heirlooms || []), ...(dup.heirlooms || [])];
  keep.media = [...(keep.media || []), ...(dup.media || [])];

  // Rewire all family references from dup -> keep
  for (const fam of tree.families.values()) {
    if (fam.husb === dup.id) {
      fam.husb = fam.wife === keep.id ? null : keep.id;
      if (fam.husb === keep.id && !keep.fams.includes(fam.id)) keep.fams.push(fam.id);
    }
    if (fam.wife === dup.id) {
      fam.wife = fam.husb === keep.id ? null : keep.id;
      if (fam.wife === keep.id && !keep.fams.includes(fam.id)) keep.fams.push(fam.id);
    }
    if ((fam.children || []).includes(dup.id)) {
      fam.children = Array.from(new Set(fam.children.map(cid => (cid === dup.id ? keep.id : cid))));
      if (!keep.famc.includes(fam.id)) keep.famc.push(fam.id);
    }
  }

  tree.individuals.delete(dup.id);
  if (Array.isArray(tree.list)) {
    tree.list = tree.list.filter(p => p.id !== dup.id);
  }
  if (tree.stats) tree.stats.people = tree.individuals.size;
  rebuildPersonSearch(keep);
  return { mergedInto: keep, removedId: dup.id };
}

