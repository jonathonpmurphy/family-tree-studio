/**
 * vault-merger.js — Sidecar Merger & Client-Side Federated Vault Stitcher.
 * 1) applyVaultSidecars(tree, sidecars): merges stories/, patches/, pets/, works/,
 *    heirlooms/, dna/, relations/, and trips/ cleanly onto a parsed GEDCOM graph.
 * 2) federateVaults(trees, bridges): stitches multiple private/personal vaults in
 *    client RAM via `same_person` bridges WITHOUT mutating any source vault (zero leakage!).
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

export function applyVaultSidecars(tree, sidecars = {}) {
  if (!tree || !sidecars) return tree;
  if (sidecars.manifest) tree.manifest = sidecars.manifest;

  let addedPeopleOrFamilies = false;

  // 0. Newly added individuals & families from Studio Add-Person sidecars
  for (const np of sidecars.newPeople || []) {
    if (!np || !np.id || tree.individuals.has(np.id)) continue;
    const given = String(np.given || '').trim();
    const surname = String(np.surname || '').trim();
    const events = [];
    const birth = (np.birthDate || np.birthPlace)
      ? { tag: 'BIRT', label: 'Birth', value: '', date: np.birthDate ? parseGedcomDate(np.birthDate) : null, place: np.birthPlace || '', notes: [], sources: [], _fromPatch: true }
      : null;
    const death = (np.deathDate || np.deathPlace)
      ? { tag: 'DEAT', label: 'Death', value: '', date: np.deathDate ? parseGedcomDate(np.deathDate) : null, place: np.deathPlace || '', notes: [], sources: [], _fromPatch: true }
      : null;
    if (birth) events.push(birth);
    if (death) events.push(death);
    if (np.currentResidence) {
      events.push({ tag: 'RESI', label: 'Current Residence', value: 'Current Residence', date: parseGedcomDate(String(new Date().getFullYear())), place: np.currentResidence, notes: [], sources: [], _fromPatch: true });
    }
    if (np.occupation) {
      events.push({ tag: 'OCCU', label: 'Occupation', value: np.occupation, date: null, place: '', notes: [], sources: [], _fromPatch: true });
    }
    const vaultId = tree.vaultId || '';
    const created = {
      id: np.id,
      vaultId,
      uid: vaultId ? `${vaultId}:${np.id}` : np.id,
      name: `${given} ${surname}`.trim() || np.name || np.id,
      given,
      surname,
      nameSuffix: '',
      preferredName: String(np.preferredName || '').trim(),
      nicknames: normalizeNicknameList(np.nicknames || []),
      altNames: [],
      sex: np.sex || 'U',
      birth,
      death,
      burial: null,
      causeOfDeath: '',
      events,
      notes: np.note ? [np.note] : [],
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
      isLiving: death ? false : (np.isLiving !== false),
      photoDataUrl: null,
    };
    rebuildPersonSearch(created);
    tree.individuals.set(created.id, created);
    addedPeopleOrFamilies = true;
  }
  for (const nf of sidecars.newFamilies || []) {
    if (!nf || !nf.id) continue;
    let fam = tree.families.get(nf.id);
    if (!fam) {
      const famEvents = (nf.events || []).map(ev => ({
        tag: ev.tag || 'MARR',
        label: ev.tag === 'MARR' ? 'Marriage' : (ev.tag || 'Event'),
        date: ev.date ? parseGedcomDate(ev.date) : null,
        place: ev.place || '',
      }));
      const vaultId = tree.vaultId || '';
      fam = {
        id: nf.id,
        vaultId,
        uid: vaultId ? `${vaultId}:${nf.id}` : nf.id,
        husb: nf.husb || null,
        wife: nf.wife || null,
        children: [...(nf.children || [])],
        marriage: famEvents.find(e => e.tag === 'MARR') || null,
        divorce: famEvents.find(e => e.tag === 'DIV') || null,
        events: famEvents,
        notes: [],
        citationCount: 0,
      };
      tree.families.set(fam.id, fam);
      addedPeopleOrFamilies = true;
    } else {
      if (nf.husb && !fam.husb) fam.husb = nf.husb;
      if (nf.wife && !fam.wife) fam.wife = nf.wife;
      for (const cid of nf.children || []) {
        if (!fam.children.includes(cid)) fam.children.push(cid);
      }
    }
    if (fam.husb) {
      const h = tree.individuals.get(fam.husb);
      if (h && !h.fams.includes(fam.id)) h.fams.push(fam.id);
    }
    if (fam.wife) {
      const w = tree.individuals.get(fam.wife);
      if (w && !w.fams.includes(fam.id)) w.fams.push(fam.id);
    }
    for (const cid of fam.children || []) {
      const c = tree.individuals.get(cid);
      if (c && !c.famc.includes(fam.id)) c.famc.push(fam.id);
    }
  }
  if (addedPeopleOrFamilies) {
    tree.list = Array.from(tree.individuals.values());
    if (tree.stats) {
      tree.stats.people = tree.individuals.size;
      tree.stats.families = tree.families.size;
    }
  }

  // 1. Structured patches (identity edits, preferred names, nicknames, extra events, field overrides)
  const patches = sidecars.patches || {};
  for (const [pid, patch] of Object.entries(patches)) {
    const person = tree.individuals.get(pid);
    if (!person || !patch || typeof patch !== 'object') continue;
    let touchedIdentity = false;
    if (typeof patch.given === 'string') {
      person.given = patch.given.trim();
      touchedIdentity = true;
    }
    if (typeof patch.surname === 'string') {
      person.surname = patch.surname.trim();
      touchedIdentity = true;
    }
    if (typeof patch.given === 'string' || typeof patch.surname === 'string') {
      person.name = `${person.given || ''} ${person.surname || ''}${person.nameSuffix ? ` ${person.nameSuffix}` : ''}`.trim() || person.name;
    }
    if (typeof patch.sex === 'string' && ['M', 'F', 'X', 'U'].includes(patch.sex.toUpperCase())) {
      person.sex = patch.sex.toUpperCase();
    }
    if (typeof patch.preferredName === 'string') {
      person.preferredName = patch.preferredName.trim();
      touchedIdentity = true;
    }
    if (patch.birth && typeof patch.birth === 'object') {
      const bEv = (person.events || []).find(e => e.tag === 'BIRT') || { tag: 'BIRT', label: 'Birth', value: '', date: null, place: '', notes: [], sources: [], _fromPatch: true };
      if (patch.birth.date !== undefined) bEv.date = patch.birth.date ? parseGedcomDate(patch.birth.date) : null;
      if (patch.birth.place !== undefined) bEv.place = patch.birth.place;
      if (!person.events.includes(bEv)) person.events.push(bEv);
      person.birth = bEv;
      person.origin = computePersonOrigin(person);
    }
    if (patch.death && typeof patch.death === 'object') {
      const dEv = (person.events || []).find(e => e.tag === 'DEAT') || { tag: 'DEAT', label: 'Death', value: '', date: null, place: '', notes: [], sources: [], _fromPatch: true };
      if (patch.death.date !== undefined) dEv.date = patch.death.date ? parseGedcomDate(patch.death.date) : null;
      if (patch.death.place !== undefined) dEv.place = patch.death.place;
      if (!person.events.includes(dEv)) person.events.push(dEv);
      person.death = dEv;
      person.isLiving = false;
    }
    if (typeof patch.note === 'string' && patch.note.trim()) {
      person.notes = [...(person.notes || []), patch.note.trim()];
    }
    const incomingNicks = [
      ...(Array.isArray(patch.nicknames) ? patch.nicknames : []),
      ...(typeof patch.nickname === 'string' && patch.nickname.trim() ? [patch.nickname.trim()] : []),
    ];
    if (incomingNicks.length > 0) {
      person.nicknames = normalizeNicknameList([...(person.nicknames || []), ...incomingNicks]);
      touchedIdentity = true;
    }
    if (patch.isLiving === true && !person.death && !person.burial) {
      person.isLiving = true;
    } else if (patch.isLiving === false) {
      person.isLiving = false;
    }
    if (patch.events) {
      const curYr = new Date().getFullYear();
      for (const ev of patch.events) {
        const added = {
          tag: ev.tag || 'EVEN',
          label: ev.label || ev.tag || 'Event',
          value: ev.value || '',
          cause: ev.cause || (ev.tag === 'CAUS' ? (ev.value || '') : ''),
          date: typeof ev.date === 'string' ? parseGedcomDate(ev.date) : (ev.date || null),
          place: ev.place || '',
          notes: ev.notes || [],
          sources: ev.sources || [],
          _fromPatch: true,
        };
        if (added.tag === 'OCCU' && ev.replacePrimary) {
          const prevOccIdx = person.events.map(e => e.tag).lastIndexOf('OCCU');
          if (prevOccIdx >= 0) person.events[prevOccIdx] = added;
          else person.events.push(added);
        } else {
          person.events.push(added);
        }
        if (added.cause && (added.tag === 'DEAT' || added.tag === 'CAUS')) {
          person.causeOfDeath = added.cause;
          if (person.death && !person.death.cause) person.death.cause = added.cause;
        }
        const evLatestYr = added.date?.endYear ?? added.date?.year ?? null;
        if ((added.tag === 'RESI' || added.tag === 'ADDR') && evLatestYr && evLatestYr >= curYr - 10 && !person.death && !person.burial) {
          person.isLiving = true;
        }
      }
      person.events.sort((a, b) => (a.date?.sortKey ?? 50000000) - (b.date?.sortKey ?? 50000000));
      if (!person.origin?.countryCode) {
        person.origin = computePersonOrigin(person);
      }
    }
    if (touchedIdentity) {
      rebuildPersonSearch(person);
    }
  }

  // 2. Stories & Memories (deduplicated against compiled [Story: ...] GEDCOM NOTE lines across reloads!)
  const stories = sidecars.stories || {};
  for (const [pid, list] of Object.entries(stories)) {
    const person = tree.individuals.get(pid);
    if (!person || !Array.isArray(list)) continue;
    const seenKeys = new Set();
    const mergedStories = [];
    for (const st of [...(person.stories || []), ...list]) {
      if (!st) continue;
      const key = st.id || `${String(st.title || '').trim().toLowerCase()}::${String(st.body || '').trim().slice(0, 120).toLowerCase()}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      mergedStories.push(st);
    }
    person.stories = mergedStories;

    if (Array.isArray(person.notes) && person.notes.length > 0 && mergedStories.length > 0) {
      const storyBodies = new Set(mergedStories.map(s => String(s.body || '').trim().toLowerCase()).filter(Boolean));
      const storyTitles = new Set(mergedStories.map(s => String(s.title || '').trim().toLowerCase()).filter(Boolean));
      person.notes = person.notes.filter(rawNote => {
        const trimmed = String(rawNote || '').trim();
        const m = trimmed.match(/^\[Story:\s*([^\]]+)\]\s*([\s\S]*)$/i);
        if (!m) return true;
        const hdr = m[1].trim().toLowerCase();
        const body = m[2].trim().toLowerCase();
        if (body && storyBodies.has(body)) return false;
        for (const t of storyTitles) {
          if (t && hdr.startsWith(t)) return false;
        }
        return true;
      });
    }
  }

  // 3. Pets (linked to one or more owners!)
  const pets = sidecars.pets || [];
  tree.pets = [...(tree.pets || []), ...pets];
  for (const pet of pets) {
    for (const oid of pet.owners || []) {
      const person = tree.individuals.get(oid);
      if (person) person.pets = [...(person.pets || []), pet];
    }
  }

  // 4. Works, Publications, Patents & Honors
  const works = sidecars.works || {};
  for (const [pid, list] of Object.entries(works)) {
    const person = tree.individuals.get(pid);
    if (!person || !Array.isArray(list)) continue;
    person.works = [...(person.works || []), ...list];
  }

  // 5. Heirlooms & Recipes
  const heirlooms = sidecars.heirlooms || [];
  tree.heirlooms = [...(tree.heirlooms || []), ...heirlooms];
  for (const item of heirlooms) {
    for (const pid of item.people || []) {
      const person = tree.individuals.get(pid);
      if (person) person.heirlooms = [...(person.heirlooms || []), item];
    }
  }

  // 6. DNA Summary
  const dna = sidecars.dna || {};
  for (const [pid, summary] of Object.entries(dna)) {
    const person = tree.individuals.get(pid);
    if (person) person.dna = summary;
  }

  // 7. Custom Typed Relations
  const relations = sidecars.relations || [];
  for (const rel of relations) {
    const fromP = tree.individuals.get(rel.from);
    const toP = tree.individuals.get(rel.to);
    if (fromP && toP) {
      fromP.relations.push({ type: rel.type || 'friend', targetId: toP.id, label: rel.label || rel.type || 'Friend' });
      if (rel.bidirectional !== false) {
        toP.relations.push({ type: rel.type || 'friend', targetId: fromP.id, label: rel.label || rel.type || 'Friend' });
      }
    }
  }

  // 8. Portraits
  const portraits = sidecars.portraits || {};
  for (const [pid, dataUrl] of Object.entries(portraits)) {
    const person = tree.individuals.get(pid);
    if (person && dataUrl && !person.photoDataUrl) {
      person.photoDataUrl = dataUrl;
    }
  }

  // 8b. Vault Gallery & Document Scans sidecar
  const gallery = sidecars.gallery || {};
  for (const [pid, items] of Object.entries(gallery)) {
    const person = tree.individuals.get(pid);
    if (!person || !Array.isArray(items)) continue;
    if (!Array.isArray(person.media)) person.media = [];
    for (const item of items) {
      const url = item.previewUrl || item.url || item.path;
      if (!url) continue;
      const existing = person.media.find(m =>
        !m.previewUrl && (
          (item.oid && m.oid && String(m.oid).toLowerCase() === String(item.oid).toLowerCase()) ||
          (item.title && m.title && m.title.toLowerCase() === item.title.toLowerCase()) ||
          (item.file && m.file && m.file.toLowerCase().endsWith(String(item.file).toLowerCase()))
        )
      );
      if (existing) {
        existing.previewUrl = url;
        existing.isDocument = Boolean(item.isDocument);
        if (item.isPrimary) existing.isPrimary = true;
      } else if (!person.media.some(m => m.previewUrl === url)) {
        person.media.push({
          id: item.id || `vault_media_${person.media.length + 1}`,
          title: item.title || item.file || 'Archival Media',
          description: item.description || '',
          file: item.file || item.path || '',
          mtype: item.isDocument ? 'document' : 'portrait',
          isPrimary: Boolean(item.isPrimary),
          isDocument: Boolean(item.isDocument),
          previewUrl: url,
          tags: Array.isArray(item.tags) ? [...item.tags] : [],
        });
      }
    }
  }

  // 8c. Photo Face-Tags sidecar ({ [mediaKey]: [{ xPct, yPct, personId, label }] })
  if (sidecars.photoTags && typeof sidecars.photoTags === 'object') {
    tree.photoTags = { ...(tree.photoTags || {}) };
    for (const [key, list] of Object.entries(sidecars.photoTags)) {
      if (!Array.isArray(list)) continue;
      const existing = tree.photoTags[key] || [];
      tree.photoTags[key] = [...existing, ...list];
    }
  }

  // 9. Trips & Events
  if (Array.isArray(sidecars.trips)) {
    tree.trips = [...(tree.trips || []), ...sidecars.trips];
  }
  if (Array.isArray(sidecars.eventsCatalog)) {
    tree.eventsCatalog = [...(tree.eventsCatalog || []), ...sidecars.eventsCatalog];
  }

  return tree;
}

/* ---------- Multi-Tree Anchor Suggestion & Conflict Resolution Engine ---------- */

export const BRIDGE_CONFLICT_POLICIES = [
  { id: 'prefer_more_complete', label: 'Most Detailed / Complete Wins (Recommended)', desc: 'Full dates & places beat partial ones; ties go to Primary Tree.' },
  { id: 'prefer_left', label: 'Primary Tree Always Wins', desc: 'Keep Primary Tree values on disagreement; fill missing blanks from Secondary Tree.' },
  { id: 'prefer_right', label: 'Secondary Tree Always Wins', desc: 'Keep Secondary Tree values on disagreement; fill missing blanks from Primary Tree.' },
  { id: 'keep_both', label: 'Keep Both & Annotate Disagreements', desc: 'Preserve Primary values and attach conflicting Secondary values as labeled alternate notes.' },
];

function normStr(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function getLatestResidence(person) {
  const res = (person?.events || []).filter(e => (e.tag === 'RESI' || e.tag === 'ADDR') && e.place);
  return res.length ? res[res.length - 1].place : '';
}

function specificityScore(val) {
  const s = String(val || '').trim();
  if (!s) return 0;
  let score = s.length;
  if (/\b\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}\b/.test(s)) score += 30; // full DMY date
  else if (/\b\d{4}\b/.test(s)) score += 10;
  if (s.includes(',')) score += 15; // multi-part city, state, country
  return score;
}

/**
 * Automatically ranks likely bridge anchor pairs between two family trees
 * so users can confirm a suggested anchor in 1 click or pick their own manually.
 */
export function suggestBridgeAnchors(treeA, treeB, limit = 6) {
  if (!treeA || !treeB) return [];
  const byNameB = new Map();
  const bySurnameB = new Map();
  for (const pb of treeB.individuals.values()) {
    const k = normStr(pb.name);
    if (k) {
      if (!byNameB.has(k)) byNameB.set(k, []);
      byNameB.get(k).push(pb);
    }
    if (pb.preferredName && pb.surname) {
      const pk = normStr(`${pb.preferredName} ${pb.surname}`);
      if (pk && pk !== k) {
        if (!byNameB.has(pk)) byNameB.set(pk, []);
        byNameB.get(pk).push(pb);
      }
    }
    const sk = normStr(pb.surname);
    if (sk) {
      if (!bySurnameB.has(sk)) bySurnameB.set(sk, []);
      bySurnameB.get(sk).push(pb);
    }
  }

  const spouseNamesOf = (tree, p) => {
    const out = new Set();
    for (const fid of p.fams || []) {
      const f = tree.families.get(fid);
      if (!f) continue;
      const otherId = f.husb === p.id ? f.wife : (f.wife === p.id ? f.husb : null);
      const sp = otherId ? tree.individuals.get(otherId) : null;
      if (sp?.name) out.add(normStr(sp.name));
    }
    return out;
  };

  const candidates = [];
  const seenPairs = new Set();

  for (const pa of treeA.individuals.values()) {
    const keys = [normStr(pa.name)];
    if (pa.preferredName && pa.surname) keys.push(normStr(`${pa.preferredName} ${pa.surname}`));

    const matches = new Set();
    for (const k of keys) {
      for (const pb of byNameB.get(k) || []) matches.add(pb);
    }
    // Also check exact same GEDCOM ID if surname matches
    const sameId = treeB.individuals.get(pa.id);
    if (sameId && normStr(sameId.surname) && normStr(sameId.surname) === normStr(pa.surname)) {
      matches.add(sameId);
    }

    const spousesA = matches.size > 0 ? spouseNamesOf(treeA, pa) : null;
    for (const pb of matches) {
      const pairKey = `${pa.id}::${pb.id}`;
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);

      let score = 60;
      const reasons = [];
      if (normStr(pa.name) === normStr(pb.name)) {
        score += 18;
        reasons.push('Exact name match');
      } else {
        score += 10;
        reasons.push('Preferred name + surname match');
      }
      if (pa.id === pb.id) {
        score += 12;
        reasons.push('Matching GEDCOM ID');
      }
      const bA = pa.birth?.date?.year;
      const bB = pb.birth?.date?.year;
      if (bA && bB) {
        if (bA === bB) {
          score += 20;
          reasons.push(`Same birth year (${bA})`);
        } else if (Math.abs(bA - bB) <= 2) {
          score += 6;
          reasons.push(`Near birth year (${bA} vs ${bB})`);
        } else {
          score -= 30; // likely different generation (e.g. Sr. vs Jr.)
        }
      }
      const bpA = normStr(pa.birth?.place);
      const bpB = normStr(pb.birth?.place);
      if (bpA && bpB && (bpA.includes(bpB.split(' ')[0]) || bpB.includes(bpA.split(' ')[0]))) {
        score += 8;
        reasons.push('Matching birthplace');
      }
      if (spousesA && spousesA.size > 0) {
        const spousesB = spouseNamesOf(treeB, pb);
        for (const sn of spousesA) {
          if (spousesB.has(sn)) {
            score += 12;
            reasons.push('Matching spouse');
            break;
          }
        }
      }
      if (score >= 70) {
        candidates.push({
          leftId: pa.id,
          rightId: pb.id,
          leftName: pa.name,
          rightName: pb.name,
          leftYears: pa.birth?.date?.year || '',
          rightYears: pb.birth?.date?.year || '',
          confidence: Math.min(99, score),
          reasons,
          conflicts: detectBridgeConflicts(pa, pb, treeA.meta?.treeName || 'Tree A', treeB.meta?.treeName || 'Tree B'),
        });
      }
    }
  }

  candidates.sort((a, b) => b.confidence - a.confidence || a.leftName.localeCompare(b.leftName));
  return candidates.slice(0, limit);
}

/**
 * Inspects two anchored people from separate vaults and lists every factual disagreement
 * so the user can choose a tree-wide policy or override individual fields cleanly.
 */
export function detectBridgeConflicts(personA, personB, labelA = 'Primary Tree', labelB = 'Secondary Tree') {
  if (!personA || !personB) return [];
  const checks = [
    { field: 'name', label: 'Full Name', leftVal: personA.name || '', rightVal: personB.name || '' },
    { field: 'birthDate', label: 'Birth Date', leftVal: personA.birth?.date?.display || '', rightVal: personB.birth?.date?.display || '' },
    { field: 'birthPlace', label: 'Birth Place', leftVal: personA.birth?.place || '', rightVal: personB.birth?.place || '' },
    { field: 'deathDate', label: 'Death Date', leftVal: personA.death?.date?.display || '', rightVal: personB.death?.date?.display || '' },
    { field: 'deathPlace', label: 'Death Place', leftVal: personA.death?.place || '', rightVal: personB.death?.place || '' },
    { field: 'residence', label: 'Current Residence', leftVal: getLatestResidence(personA), rightVal: getLatestResidence(personB) },
    { field: 'portrait', label: 'Profile Portrait', leftVal: personA.photoDataUrl ? 'Has portrait' : '', rightVal: personB.photoDataUrl ? 'Has portrait' : '' },
  ];

  const conflicts = [];
  for (const c of checks) {
    if (!c.leftVal || !c.rightVal) continue;
    if (c.field === 'portrait') {
      if (personA.photoDataUrl && personB.photoDataUrl && personA.photoDataUrl !== personB.photoDataUrl) {
        conflicts.push({ ...c, labelA, labelB });
      }
      continue;
    }
    if (normStr(c.leftVal) !== normStr(c.rightVal)) {
      conflicts.push({ ...c, labelA, labelB });
    }
  }
  return conflicts;
}

function chooseConflictSide(field, leftVal, rightVal, policy = 'prefer_more_complete', fieldOverrides = {}) {
  const override = fieldOverrides?.[field];
  if (override === 'left' || override === 'right' || override === 'both') return override;
  if (!leftVal && rightVal) return 'right';
  if (leftVal && !rightVal) return 'left';
  if (policy === 'prefer_left') return 'left';
  if (policy === 'prefer_right') return 'right';
  if (policy === 'keep_both') return 'both';
  // prefer_more_complete
  return specificityScore(rightVal) > specificityScore(leftVal) ? 'right' : 'left';
}

function isSameNuclearRelative(pa, pb) {
  if (!pa || !pb) return false;
  if (pa.sex && pb.sex && pa.sex !== 'U' && pb.sex !== 'U' && pa.sex !== pb.sex) return false;
  const yA = pa.birth?.date?.year;
  const yB = pb.birth?.date?.year;
  if (yA && yB && Math.abs(yA - yB) > 2) return false;

  const fullA = normStr(pa.name);
  const fullB = normStr(pb.name);
  if (fullA && fullA === fullB) return true;

  const surA = normStr(pa.surname);
  const surB = normStr(pb.surname);
  if (surA !== surB) return false;

  const firstTokens = (p) => {
    const out = new Set();
    const g0 = normStr(p.given).split(' ')[0];
    if (g0) out.add(g0);
    const pref0 = normStr(p.preferredName).split(' ')[0];
    if (pref0) out.add(pref0);
    for (const nk of p.nicknames || []) {
      const n0 = normStr(nk).split(' ')[0];
      if (n0) out.add(n0);
    }
    return out;
  };
  const tokA = firstTokens(pa);
  const tokB = firstTokens(pb);
  for (const t of tokA) {
    if (tokB.has(t)) return true;
  }
  return false;
}

function getNuclearRelatives(tree, pid) {
  const person = tree?.individuals?.get(pid);
  const spouses = [];
  const children = [];
  const parents = [];
  if (!person) return { spouses, children, parents };

  const seenSp = new Set();
  const seenCh = new Set();
  const seenPa = new Set();

  for (const fid of person.fams || []) {
    const fam = tree.families.get(fid);
    if (!fam) continue;
    const spId = fam.husb === pid ? fam.wife : (fam.wife === pid ? fam.husb : null);
    if (spId && !seenSp.has(spId) && tree.individuals.has(spId)) {
      seenSp.add(spId);
      spouses.push(tree.individuals.get(spId));
    }
    for (const cid of fam.children || []) {
      if (cid && !seenCh.has(cid) && tree.individuals.has(cid)) {
        seenCh.add(cid);
        children.push(tree.individuals.get(cid));
      }
    }
  }
  for (const fid of person.famc || []) {
    const fam = tree.families.get(fid);
    if (!fam) continue;
    for (const parId of [fam.husb, fam.wife]) {
      if (parId && !seenPa.has(parId) && tree.individuals.has(parId)) {
        seenPa.add(parId);
        parents.push(tree.individuals.get(parId));
      }
    }
  }
  return { spouses, children, parents };
}

/**
 * In-memory client-side graph union across multiple vaults using personal workspace Bridge Links.
 * Supports:
 *  - `same_person` anchors with configurable `conflictPolicy` & per-field `fieldOverrides`
 *  - Automatic nuclear-family co-merging (spouses, children & parents present in both trees)
 *    and couple `FAM` deduplication so bridged couples & kids never duplicate on the chart
 *  - Relational anchors (`spouse`, `parent_of_right`, `child_of_right`) linking people across separate trees!
 * Returns a fresh unified graph keyed by namespaced `uid` (`vaultId:nodeId`) without mutating inputs!
 */
export function federateVaults(trees, bridges = []) {
  if (!trees || trees.length === 0) return null;

  const treeById = new Map();
  for (const t of trees) {
    if (t?.vaultId) treeById.set(t.vaultId, t);
  }

  // Build union-find canonical alias map for `same_person` bridges & remember bridge config per canon pair
  const aliasMap = new Map();
  const bridgeConfigBySource = new Map();
  const resolveAlias = (uid) => {
    let cur = uid;
    const seen = new Set();
    while (aliasMap.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = aliasMap.get(cur);
    }
    return cur;
  };

  const splitUid = (uid) => {
    const idx = String(uid || '').indexOf(':');
    return idx > 0 ? { vaultId: uid.slice(0, idx), localId: uid.slice(idx + 1) } : { vaultId: '', localId: uid };
  };

  const bfsPairs = [];
  for (const br of bridges) {
    if ((br.type || 'same_person') === 'same_person' && br.left && br.right) {
      const target = resolveAlias(br.left);
      const source = resolveAlias(br.right);
      if (target !== source) {
        aliasMap.set(source, target);
        bridgeConfigBySource.set(source, br);
        if (br.autoMergeNuclear !== false) {
          bfsPairs.push({ leftUid: br.left, rightUid: br.right, br });
        }
      }
    }
  }

  // Co-merge immediate nuclear overlaps (matching spouses, children, and parents across separate vaults)
  const visitedPairKeys = new Set();
  while (bfsPairs.length > 0) {
    const { leftUid, rightUid, br } = bfsPairs.shift();
    const pairKey = `${leftUid}<->${rightUid}`;
    if (visitedPairKeys.has(pairKey)) continue;
    visitedPairKeys.add(pairKey);

    const L = splitUid(leftUid);
    const R = splitUid(rightUid);
    if (!L.vaultId || !R.vaultId || L.vaultId === R.vaultId) continue;
    const treeL = treeById.get(L.vaultId);
    const treeR = treeById.get(R.vaultId);
    if (!treeL || !treeR) continue;

    const nucL = getNuclearRelatives(treeL, L.localId);
    const nucR = getNuclearRelatives(treeR, R.localId);

    for (const role of ['spouses', 'children', 'parents']) {
      const listL = nucL[role];
      const listR = nucR[role];
      const usedR = new Set();
      for (const pL of listL) {
        const matchesR = listR.filter(pR => !usedR.has(pR.id) && isSameNuclearRelative(pL, pR));
        if (matchesR.length !== 1) continue;
        const pR = matchesR[0];
        usedR.add(pR.id);
        const nextLeft = `${L.vaultId}:${pL.id}`;
        const nextRight = `${R.vaultId}:${pR.id}`;
        const canonL = resolveAlias(nextLeft);
        const canonR = resolveAlias(nextRight);
        if (canonL !== canonR && splitUid(canonL).vaultId !== splitUid(canonR).vaultId) {
          aliasMap.set(canonR, canonL);
          bridgeConfigBySource.set(canonR, br);
          bfsPairs.push({ leftUid: nextLeft, rightUid: nextRight, br });
        }
      }
    }
  }

  const individuals = new Map();
  const families = new Map();
  const famCanonByCouple = new Map();
  const famAliasMap = new Map();
  const sources = new Map();
  const media = new Map();
  const trips = [];
  const pets = [];
  const petByKey = new Map();
  const heirlooms = [];
  const vaultIds = [];
  const treeNameById = new Map();

  // Pass 1 across trees: register sources, media, trips, deduplicated pets, and deduplicated families
  for (const t of trees) {
    if (!t) continue;
    vaultIds.push(t.vaultId);
    treeNameById.set(t.vaultId, t.meta?.treeName || t.vaultId);
    for (const [sid, s] of t.sources.entries()) {
      sources.set(`${t.vaultId}:${sid}`, { ...s, id: `${t.vaultId}:${sid}` });
    }
    for (const [mid, m] of t.media.entries()) {
      media.set(`${t.vaultId}:${mid}`, { ...m, id: `${t.vaultId}:${mid}` });
    }
    for (const tr of t.trips || []) {
      trips.push({
        ...tr,
        vaultId: t.vaultId,
        participants: Array.isArray(tr.participants)
          ? Array.from(new Set(tr.participants.map(pid => resolveAlias(pid.includes(':') ? pid : `${t.vaultId}:${pid}`))))
          : [],
      });
    }
    for (const pt of t.pets || []) {
      const mappedOwners = Array.from(new Set((pt.owners || []).map(oid => resolveAlias(oid.includes(':') ? oid : `${t.vaultId}:${oid}`))));
      const pKey = `${normStr(pt.name)}|${mappedOwners.slice().sort().join(',')}`;
      if (!petByKey.has(pKey)) {
        const clonedPet = { ...pt, owners: mappedOwners, vaultId: t.vaultId };
        petByKey.set(pKey, clonedPet);
        pets.push(clonedPet);
      } else {
        const existingPet = petByKey.get(pKey);
        if (!existingPet.photoDataUrl && pt.photoDataUrl) existingPet.photoDataUrl = pt.photoDataUrl;
        if (!existingPet.photoUrl && pt.photoUrl) existingPet.photoUrl = pt.photoUrl;
        if (!existingPet.story && pt.story) existingPet.story = pt.story;
      }
    }
    for (const hl of t.heirlooms || []) heirlooms.push({ ...hl, vaultId: t.vaultId });

    for (const fam of t.families.values()) {
      const fUid = `${t.vaultId}:${fam.id}`;
      const husb = fam.husb ? resolveAlias(`${t.vaultId}:${fam.husb}`) : null;
      const wife = fam.wife ? resolveAlias(`${t.vaultId}:${fam.wife}`) : null;
      const children = Array.from(new Set((fam.children || []).map(c => resolveAlias(`${t.vaultId}:${c}`))));
      const coupleKey = (husb && wife) ? `${husb}|${wife}` : '';

      if (coupleKey && famCanonByCouple.has(coupleKey)) {
        const canonFid = famCanonByCouple.get(coupleKey);
        famAliasMap.set(fUid, canonFid);
        const existingFam = families.get(canonFid);
        if (existingFam) {
          for (const cid of children) {
            if (!existingFam.children.includes(cid)) existingFam.children.push(cid);
          }
          if (!existingFam.marriage && fam.marriage) existingFam.marriage = { ...fam.marriage };
          if (!existingFam.divorce && fam.divorce) existingFam.divorce = { ...fam.divorce };
          for (const ev of fam.events || []) {
            if (!existingFam.events.some(e => e.tag === ev.tag && normStr(e.date?.display) === normStr(ev.date?.display))) {
              existingFam.events.push({ ...ev });
            }
          }
        }
      } else {
        if (coupleKey) famCanonByCouple.set(coupleKey, fUid);
        families.set(fUid, {
          ...fam,
          id: fUid,
          uid: fUid,
          husb,
          wife,
          children,
          events: [...(fam.events || [])],
        });
      }
    }
  }

  // Pass 2 across trees: merge individuals using canonical family & pet links
  for (const t of trees) {
    if (!t) continue;
    for (const p of t.individuals.values()) {
      const rawUid = `${t.vaultId}:${p.id}`;
      const canonUid = resolveAlias(rawUid);
      const mappedFamc = Array.from(new Set((p.famc || []).map(f => famAliasMap.get(`${t.vaultId}:${f}`) || `${t.vaultId}:${f}`)));
      const mappedFams = Array.from(new Set((p.fams || []).map(f => famAliasMap.get(`${t.vaultId}:${f}`) || `${t.vaultId}:${f}`)));

      if (!individuals.has(canonUid)) {
        const cloned = {
          ...p,
          id: canonUid,
          uid: canonUid,
          sourceVaults: [t.vaultId],
          preferredName: p.preferredName || '',
          nicknames: [...(p.nicknames || [])],
          altNames: [...(p.altNames || [])],
          famc: [...mappedFamc],
          fams: [...mappedFams],
          birth: p.birth ? { ...p.birth } : null,
          death: p.death ? { ...p.death } : null,
          origin: p.origin ? { ...p.origin } : computePersonOrigin(p),
          events: [...(p.events || [])],
          notes: [...(p.notes || [])],
          stories: [...(p.stories || [])],
          media: [...(p.media || [])],
          pets: [...(p.pets || [])],
          works: [...(p.works || [])],
          heirlooms: [...(p.heirlooms || [])],
          relations: (p.relations || []).map(r => ({ ...r, targetId: resolveAlias(`${t.vaultId}:${r.targetId}`) })),
          sourceIds: new Set(Array.from(p.sourceIds || []).map(sid => `${t.vaultId}:${sid}`)),
          _bridgeConflicts: [],
        };
        rebuildPersonSearch(cloned);
        individuals.set(canonUid, cloned);
      } else {
        const existing = individuals.get(canonUid);
        const brCfg = bridgeConfigBySource.get(rawUid) || bridges.find(b => resolveAlias(b.left) === canonUid && resolveAlias(b.right) === canonUid) || {};
        const policy = brCfg.conflictPolicy || 'prefer_more_complete';
        const overrides = brCfg.fieldOverrides || {};
        const rightTreeName = treeNameById.get(t.vaultId) || t.vaultId;
        const leftTreeName = treeNameById.get(existing.sourceVaults[0]) || existing.sourceVaults[0];

        const detected = detectBridgeConflicts(existing, p, leftTreeName, rightTreeName);
        if (detected.length > 0) {
          existing._bridgeConflicts = [...(existing._bridgeConflicts || []), ...detected];
        }

        // Apply conflict policy for Name, Birth, Death, Portrait
        const nameChoice = chooseConflictSide('name', existing.name, p.name, policy, overrides);
        if (nameChoice === 'right' && p.name) {
          existing.altNames = normalizeNicknameList([...existing.altNames, existing.name]);
          existing.name = p.name;
          existing.given = p.given || existing.given;
          existing.surname = p.surname || existing.surname;
        } else if (nameChoice === 'both' && p.name && normStr(p.name) !== normStr(existing.name)) {
          existing.altNames = normalizeNicknameList([...existing.altNames, p.name]);
          existing.notes.push(`[Alternate Name in ${rightTreeName}]: ${p.name}`);
        }

        const bDateChoice = chooseConflictSide('birthDate', existing.birth?.date?.display, p.birth?.date?.display, policy, overrides);
        if (bDateChoice === 'right' && p.birth?.date) {
          existing.birth = { ...(existing.birth || p.birth), date: p.birth.date };
        } else if (bDateChoice === 'both' && p.birth?.date?.display && normStr(p.birth.date.display) !== normStr(existing.birth?.date?.display)) {
          existing.notes.push(`[Alternate Birth Date in ${rightTreeName}]: ${p.birth.date.display}`);
        }

        const bPlaceChoice = chooseConflictSide('birthPlace', existing.birth?.place, p.birth?.place, policy, overrides);
        if (bPlaceChoice === 'right' && p.birth?.place) {
          existing.birth = { ...(existing.birth || p.birth), place: p.birth.place };
        } else if (bPlaceChoice === 'both' && p.birth?.place && normStr(p.birth.place) !== normStr(existing.birth?.place)) {
          existing.notes.push(`[Alternate Birth Place in ${rightTreeName}]: ${p.birth.place}`);
        }

        const dDateChoice = chooseConflictSide('deathDate', existing.death?.date?.display, p.death?.date?.display, policy, overrides);
        if (dDateChoice === 'right' && p.death?.date) {
          existing.death = { ...(existing.death || p.death), date: p.death.date };
          existing.isLiving = false;
        } else if (dDateChoice === 'both' && p.death?.date?.display && normStr(p.death.date.display) !== normStr(existing.death?.date?.display)) {
          existing.notes.push(`[Alternate Death Date in ${rightTreeName}]: ${p.death.date.display}`);
        }

        const dPlaceChoice = chooseConflictSide('deathPlace', existing.death?.place, p.death?.place, policy, overrides);
        if (dPlaceChoice === 'right' && p.death?.place) {
          existing.death = { ...(existing.death || p.death), place: p.death.place };
          existing.isLiving = false;
        } else if (dPlaceChoice === 'both' && p.death?.place && normStr(p.death.place) !== normStr(existing.death?.place)) {
          existing.notes.push(`[Alternate Death Place in ${rightTreeName}]: ${p.death.place}`);
        }

        const leftRes = getLatestResidence(existing);
        const rightRes = getLatestResidence(p);
        const resChoice = chooseConflictSide('residence', leftRes, rightRes, policy, overrides);
        if (resChoice === 'right' && rightRes) {
          existing.events = [
            ...(existing.events || []),
            { tag: 'RESI', label: 'Current Residence', place: rightRes, value: `From ${rightTreeName}`, date: null },
          ];
        } else if (resChoice === 'both' && rightRes && normStr(rightRes) !== normStr(leftRes)) {
          existing.notes.push(`[Alternate Residence in ${rightTreeName}]: ${rightRes}`);
        }

        const portraitChoice = chooseConflictSide('portrait', existing.photoDataUrl ? '1' : '', p.photoDataUrl ? '1' : '', policy, overrides);
        if (portraitChoice === 'right' && p.photoDataUrl) existing.photoDataUrl = p.photoDataUrl;
        else if (!existing.photoDataUrl && p.photoDataUrl) existing.photoDataUrl = p.photoDataUrl;

        if (!existing.sourceVaults.includes(t.vaultId)) existing.sourceVaults.push(t.vaultId);
        for (const f of mappedFamc) if (!existing.famc.includes(f)) existing.famc.push(f);
        for (const f of mappedFams) if (!existing.fams.includes(f)) existing.fams.push(f);
        if (!existing.preferredName && p.preferredName) existing.preferredName = p.preferredName;
        if (p.nicknames?.length) existing.nicknames = normalizeNicknameList([...existing.nicknames, ...p.nicknames]);
        if (p.altNames?.length) existing.altNames = normalizeNicknameList([...existing.altNames, ...p.altNames]);
        existing.stories = [...existing.stories, ...(p.stories || [])];
        existing.notes = [...existing.notes, ...(p.notes || [])];
        for (const pt of p.pets || []) {
          const pk = normStr(pt.name);
          const dup = existing.pets.find(ep => normStr(ep.name) === pk);
          if (!dup) existing.pets.push(pt);
          else {
            if (!dup.photoDataUrl && pt.photoDataUrl) dup.photoDataUrl = pt.photoDataUrl;
            if (!dup.photoUrl && pt.photoUrl) dup.photoUrl = pt.photoUrl;
          }
        }
        existing.works = [...existing.works, ...(p.works || [])];
        existing.heirlooms = [...existing.heirlooms, ...(p.heirlooms || [])];
        if (!existing.dna && p.dna) existing.dna = p.dna;
        rebuildPersonSearch(existing);
      }
    }
  }

  // Synthesize relational anchor bridges (spouse / parent_of_right / child_of_right) without mutating source vaults!
  let bridgeFamSeq = 1;
  for (const br of bridges) {
    const bType = br.type || 'same_person';
    if (bType === 'same_person' || !br.left || !br.right) continue;
    const leftUid = resolveAlias(br.left);
    const rightUid = resolveAlias(br.right);
    const leftP = individuals.get(leftUid);
    const rightP = individuals.get(rightUid);
    if (!leftP || !rightP || leftUid === rightUid) continue;

    const fid = `bridge:F${bridgeFamSeq++}`;
    if (bType === 'spouse') {
      const husb = leftP.sex === 'F' ? rightUid : leftUid;
      const wife = husb === leftUid ? rightUid : leftUid;
      families.set(fid, { id: fid, uid: fid, husb, wife, children: [], events: [], _fromBridge: true });
      if (!leftP.fams.includes(fid)) leftP.fams.push(fid);
      if (!rightP.fams.includes(fid)) rightP.fams.push(fid);
    } else if (bType === 'parent_of_right') {
      families.set(fid, {
        id: fid, uid: fid,
        husb: leftP.sex === 'F' ? null : leftUid,
        wife: leftP.sex === 'F' ? leftUid : null,
        children: [rightUid],
        events: [],
        _fromBridge: true,
      });
      if (!leftP.fams.includes(fid)) leftP.fams.push(fid);
      if (!rightP.famc.includes(fid)) rightP.famc.push(fid);
    } else if (bType === 'child_of_right') {
      families.set(fid, {
        id: fid, uid: fid,
        husb: rightP.sex === 'F' ? null : rightUid,
        wife: rightP.sex === 'F' ? rightUid : null,
        children: [leftUid],
        events: [],
        _fromBridge: true,
      });
      if (!rightP.fams.includes(fid)) rightP.fams.push(fid);
      if (!leftP.famc.includes(fid)) leftP.famc.push(fid);
    }
  }

  const list = Array.from(individuals.values());
  const primary = trees[0];
  const defaultRootId = primary?.defaultRootId ? resolveAlias(`${primary.vaultId}:${primary.defaultRootId}`) : (list[0]?.id || null);

  return {
    vaultId: 'federated',
    vaultIds,
    bridges: [...bridges],
    meta: {
      ...primary.meta,
      treeName: trees.length > 1 ? trees.map(t => t.meta.treeName).join(' + ') : primary.meta.treeName,
      isFederated: trees.length > 1,
    },
    individuals,
    families,
    sources,
    media,
    trips,
    pets,
    heirlooms,
    list,
    defaultRootId,
    stats: {
      people: individuals.size,
      families: families.size,
      sources: sources.size,
      media: media.size,
      parseMs: trees.reduce((a, t) => a + (t.stats?.parseMs || 0), 0),
    },
  };
}

