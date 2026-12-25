/**
 * analytics.js — v3 Client-Side Genealogy Intelligence & Storytelling Engine:
 * 1) Auto "Life Story" Chronological Biography & Copyable Draft
 * 2) Tree Health & Documentation Auditor (Score / 10, impossible parent ages, unsourced ancestors)
 * 3) BFS + LCA Kinship Relationship Finder
 * 4) Ancestral Origins Breakdown (Countries & US States)
 * 5) Multi-Person Group Story Timeline (Parallel Lifelines, Shared Years Overlap, Historical Anchors)
 * 6) Tree Time Machine Year Scrubber Snapshot (Alive/Age/Residence in any Year)
 * 7) "At Your Age..." Parallel Mirror (What an ancestor was doing at your exact age)
 * 8) Veterans Honor Roll & Family Echoes / Superlatives / Ocean Crossings
 * 9) Deterministic Transport Mode Inference & Person Trip Builder
 */

import { getParentPair, getSpousesAndChildren, getSiblings, displayName, formatLifespan } from './gedcom-parser.js';
import { getNameRecordLabel } from './share-link.js';

export function computeAgeAtDate(birthDate, targetDate) {
  if (!birthDate?.year || !targetDate?.year) return null;
  let age = targetDate.year - birthDate.year;
  if (
    birthDate.month && targetDate.month &&
    (targetDate.month < birthDate.month ||
      (targetDate.month === birthDate.month && birthDate.day && targetDate.day && targetDate.day < birthDate.day))
  ) {
    age -= 1;
  }
  return age >= 0 && age <= 130 ? age : null;
}

const WORLD_ERA_ANCHORS = [
  { year: 1776, label: 'U.S. Declaration of Independence' },
  { year: 1845, label: 'Great Irish Famine begins' },
  { year: 1861, label: 'American Civil War begins' },
  { year: 1892, label: 'Ellis Island opens' },
  { year: 1914, label: 'World War I begins' },
  { year: 1929, label: 'Great Depression begins' },
  { year: 1945, label: 'End of World War II' },
  { year: 1969, label: 'Apollo 11 Moon Landing' },
  { year: 1989, label: 'Fall of the Berlin Wall' },
  { year: 2001, label: 'Dawn of the 21st Century' },
];

const SHIRE_ERA_ANCHORS = [
  { year: 1147, label: 'Battle of Greenfields (Bullroarer Took)' },
  { year: 1341, label: 'Quest of Erebor ("There and Back Again")' },
  { year: 1401, label: 'Bilbo\'s Eleventy-First Birthday Party' },
  { year: 1418, label: 'The Fellowship Departs Rivendell' },
  { year: 1419, label: 'Downfall of Barad-dûr & Scouring of the Shire' },
  { year: 1421, label: 'Ring-bearers Sail from the Grey Havens' },
];

export function generationLabel(gen) {
  if (gen === 0) return 'Selected Person';
  if (gen === 1) return 'Parents';
  if (gen === 2) return 'Grandparents';
  if (gen === 3) return 'Great-Grandparents';
  const n = gen - 2;
  const suffix = n === 2 ? 'nd' : n === 3 ? 'rd' : 'th';
  return `${n}${suffix} Great-Grandparents`;
}

export function generateLifeStory(person, tree, maskLiving = false, opts = {}) {
  if (!person) return null;
  const nameOpts = { usePreferredNames: opts?.usePreferredNames !== false };
  const masked = maskLiving && person.isLiving;
  const name = displayName(person, maskLiving, nameOpts);
  const { father, mother } = getParentPair(person, tree.families, tree.individuals);
  const spouseGroups = getSpousesAndChildren(person, tree.families, tree.individuals);
  const siblings = getSiblings(person, tree.families, tree.individuals);

  if (masked) {
    return {
      name,
      legalName: name,
      summary: `${name} is marked as living. Turn off "Mask living people" in Style to view personal details locally.`,
      narrativeParagraphs: [],
      timeline: [],
      undatedFacts: [],
      notes: [],
      sources: [],
      plainText: `${name} (Living — details hidden by Privacy Mode)`,
    };
  }

  const pron = person.sex === 'F'
    ? { subj: 'she', Subj: 'She', poss: 'her', Poss: 'Her' }
    : person.sex === 'M'
      ? { subj: 'he', Subj: 'He', poss: 'his', Poss: 'His' }
      : { subj: 'they', Subj: 'They', poss: 'their', Poss: 'Their' };

  const datedTimeline = [];
  const undatedFacts = [];

  const birthDateObj = person.birth?.date || null;
  const birthYear = birthDateObj?.year ?? null;
  const deathDateObj = person.death?.date || null;
  const deathSortKey = deathDateObj?.sortKey ?? null;

  const formatEventDetail = (ev) => {
    const bits = [];
    if (ev.value) bits.push(ev.value);
    if (ev.cause) bits.push(`Cause: ${ev.cause}`);
    for (const n of ev.notes || []) {
      const t = (n.text || '').trim();
      if (t && !bits.some(b => b.toLowerCase() === t.toLowerCase())) bits.push(t);
    }
    return bits.join(' · ');
  };

  for (const ev of person.events) {
    const hasYear = ev.date?.year != null;
    let place = ev.place || '';
    let detail = formatEventDetail(ev);
    // When Ancestry users store military branch/rank in PLAC, lead with branch/rank before medals!
    if (ev.tag === '_MILT' && place && /\b(veteran|navy|army|air\s+force|marines|coast\s+guard|discharged|seaman|civil\s+war|wwii|wwi)\b/i.test(place)) {
      detail = [place, detail].filter(Boolean).join(' · ');
      place = '';
    }
    if (ev.altPlaces?.length) {
      const altNote = `also recorded: ${ev.altPlaces.join('; ')}`;
      if (place) place = `${place} (${altNote})`;
      else detail = detail ? `${detail} (${altNote})` : altNote;
    }
    const ageAtEv = (ev.tag !== 'BIRT' && ev.tag !== 'BURI' && ev.tag !== 'PROB')
      ? computeAgeAtDate(birthDateObj, ev.date)
      : null;
    const entry = {
      tag: ev.tag,
      label: ev.label,
      date: ev.date?.display || '',
      year: ev.date?.year ?? null,
      age: ageAtEv,
      place,
      detail,
      notes: (ev.notes || []).map(n => n.text).filter(Boolean),
    };

    if (hasYear) {
      const tieOffset = ev.tag === 'BIRT' ? -2 : (ev.tag === 'BAPM' || ev.tag === 'CHR') ? -1 : ev.tag === 'DEAT' ? 1 : ev.tag === 'BURI' ? 2 : 0;
      datedTimeline.push({ ...entry, sortKey: ev.date.sortKey * 10 + tieOffset });
    } else if (ev.tag === 'BIRT' || ev.tag === 'BAPM' || ev.tag === 'CHR') {
      datedTimeline.push({ ...entry, sortKey: ev.tag === 'BIRT' ? -1000 : -900 });
    } else if (ev.tag === 'DEAT') {
      datedTimeline.push({ ...entry, sortKey: 899999980 });
    } else if (ev.tag === 'BURI' || ev.tag === 'PROB') {
      const anchor = deathSortKey ? deathSortKey * 10 + (ev.tag === 'BURI' ? 5 : 6) : 899999990;
      datedTimeline.push({ ...entry, sortKey: anchor });
    } else {
      undatedFacts.push(entry);
    }
  }

  for (const g of spouseGroups) {
    const spName = g.spouse ? displayName(g.spouse, maskLiving, nameOpts) : 'spouse';
    if (g.family.marriage) {
      const m = g.family.marriage;
      const ageAtMarr = computeAgeAtDate(birthDateObj, m.date);
      if (m.date?.sortKey != null) {
        datedTimeline.push({
          tag: 'MARR',
          label: `Married ${spName}`,
          date: m.date.display || '',
          year: m.date.year ?? null,
          age: ageAtMarr,
          sortKey: m.date.sortKey * 10,
          place: m.place || '',
          detail: ageAtMarr !== null ? `Age ${ageAtMarr}` : '',
          notes: [],
        });
      } else {
        undatedFacts.push({
          tag: 'MARR',
          label: `Married ${spName}`,
          date: '',
          year: null,
          place: m.place || '',
          detail: '',
          notes: [],
        });
      }
    } else if (g.spouse) {
      undatedFacts.push({
        tag: 'MARR',
        label: `Partner / Spouse: ${spName}`,
        date: '',
        year: null,
        place: '',
        detail: '',
        notes: [],
      });
    }

    for (const ch of g.children) {
      const cName = displayName(ch, maskLiving, nameOpts);
      const b = ch.birth;
      const ageAtCh = computeAgeAtDate(birthDateObj, b?.date);
      if (b?.date?.sortKey != null) {
        datedTimeline.push({
          tag: 'CHILD',
          label: `Child born: ${cName}`,
          date: b.date.display || '',
          year: b.date.year ?? null,
          age: ageAtCh,
          sortKey: b.date.sortKey * 10,
          place: b.place || '',
          detail: ageAtCh !== null ? `Age ${ageAtCh}` : '',
          notes: [],
        });
      } else {
        undatedFacts.push({
          tag: 'CHILD',
          label: `Child: ${cName}`,
          date: '',
          year: null,
          place: b?.place || '',
          detail: '',
          notes: [],
        });
      }
    }
  }

  datedTimeline.sort((a, b) => a.sortKey - b.sortKey);
  const timeline = datedTimeline;

  // --- Enriched Genealogical Narrative ---
  const parts = [];
  const bDate = person.birth?.date?.display;
  const bPlace = person.birth?.place;
  const bPrep = bDate && /^\d{3,4}$/.test(bDate.trim()) ? 'in' : 'on';

  const fatherAge = father ? computeAgeAtDate(father.birth?.date, birthDateObj) : null;
  const motherAge = mother ? computeAgeAtDate(mother.birth?.date, birthDateObj) : null;

  if (bDate && (fatherAge !== null || motherAge !== null)) {
    let intro = `When ${name} was born ${bPrep} ${bDate}${bPlace ? ` in ${bPlace}` : ''}`;
    const pClauses = [];
    if (father) {
      const fName = displayName(father, maskLiving, nameOpts);
      pClauses.push(fatherAge !== null ? `${pron.poss} father, ${fName}, was ${fatherAge}` : `${pron.poss} father was ${fName}`);
    }
    if (mother) {
      const mName = displayName(mother, maskLiving, nameOpts);
      pClauses.push(motherAge !== null ? `${pron.poss} mother, ${mName}, was ${motherAge}` : `${pron.poss} mother was ${mName}`);
    }
    intro += `, ${pClauses.join(' and ')}.`;
    parts.push(intro);
  } else {
    let intro = `${name}`;
    if (bDate && bPlace) intro += ` was born ${bPrep} ${bDate} in ${bPlace}`;
    else if (bDate) intro += ` was born ${bPrep} ${bDate}`;
    else if (bPlace) intro += ` was born in ${bPlace}`;
    else intro += ` appears in the family archive`;

    if (father && mother) {
      intro += `, the ${person.sex === 'F' ? 'daughter' : person.sex === 'M' ? 'son' : 'child'} of ${displayName(father, maskLiving, nameOpts)} and ${displayName(mother, maskLiving, nameOpts)}.`;
    } else if (father) {
      intro += `, child of ${displayName(father, maskLiving, nameOpts)}.`;
    } else if (mother) {
      intro += `, child of ${displayName(mother, maskLiving, nameOpts)}.`;
    } else {
      intro += '.';
    }
    parts.push(intro);
  }

  // Siblings context (older siblings + younger siblings arriving during childhood)
  if (siblings.length > 0) {
    const older = [];
    const younger = [];
    const undatedSibs = [];
    for (const sib of siblings) {
      const sName = displayName(sib, maskLiving, nameOpts);
      const sRole = sib.sex === 'F' ? 'sister' : sib.sex === 'M' ? 'brother' : 'sibling';
      const sYear = sib.birth?.date?.year ?? null;
      if (birthYear && sYear) {
        if (sYear < birthYear || (sib.birth.date.sortKey && birthDateObj?.sortKey && sib.birth.date.sortKey < birthDateObj.sortKey)) {
          older.push(`${sRole} ${sName} (${sYear})`);
        } else {
          const subjAge = computeAgeAtDate(birthDateObj, sib.birth.date);
          younger.push(subjAge !== null && subjAge > 0 ? `${sRole} ${sName} in ${sYear} (age ${subjAge})` : `${sRole} ${sName} (${sYear})`);
        }
      } else {
        undatedSibs.push(`${sRole} ${sName}`);
      }
    }
    const sibClauses = [];
    if (older.length > 0) sibClauses.push(`older ${older.slice(0, 4).join(', ')}`);
    if (younger.length > 0) sibClauses.push(`younger ${younger.slice(0, 4).join(', ')}`);
    if (sibClauses.length === 0 && undatedSibs.length > 0) sibClauses.push(undatedSibs.slice(0, 4).join(', '));
    if (sibClauses.length > 0) {
      parts.push(`${pron.Subj} grew up alongside ${sibClauses.join(' and ')}.`);
    }
  }

  // Occupations & Military summary
  const occus = [...new Set(person.events.filter(e => e.tag === 'OCCU' && e.value).map(e => e.value))];
  if (occus.length > 0) parts.push(`Recorded occupations / roles: ${occus.slice(0, 5).join('; ')}.`);

  const milts = person.events.filter(e => e.tag === '_MILT');
  if (milts.length > 0) {
    const m = milts[0];
    const mAge = computeAgeAtDate(birthDateObj, m.date);
    const mBits = [m.date?.display, m.place, m.value].filter(Boolean).join(' · ');
    parts.push(`Military service${mAge !== null ? ` (starting at age ${mAge})` : ''}: ${mBits || 'documented veteran'}.`);
  }

  // Marriages, children breakdown (sons/daughters), and years married!
  if (spouseGroups.length > 0) {
    const marriageSentences = [];
    for (const g of spouseGroups) {
      const spName = g.spouse ? displayName(g.spouse, maskLiving, nameOpts) : 'their spouse';
      const mDate = g.family.marriage?.date;
      const mPlace = g.family.marriage?.place;
      const mAge = computeAgeAtDate(birthDateObj, mDate);
      const mPrep = mDate?.display && /^\d{3,4}$/.test(mDate.display.trim()) ? 'in' : 'on';

      let s = `${pron.Subj} married ${spName}`;
      if (mDate?.display) s += ` ${mPrep} ${mDate.display}`;
      if (mPlace) s += ` in ${mPlace}`;
      if (mAge !== null) s += ` at age ${mAge}`;

      const chCount = g.children.length;
      if (chCount > 0) {
        const sons = g.children.filter(c => c.sex === 'M').length;
        const daughters = g.children.filter(c => c.sex === 'F').length;
        let breakdown = '';
        if (sons > 0 && daughters === 0 && sons === chCount) breakdown = ` (${chCount === 1 ? 'a son' : `all ${chCount} sons`})`;
        else if (daughters > 0 && sons === 0 && daughters === chCount) breakdown = ` (${chCount === 1 ? 'a daughter' : `all ${chCount} daughters`})`;
        else if (sons > 0 && daughters > 0) breakdown = ` (${sons} ${sons === 1 ? 'son' : 'sons'}, ${daughters} ${daughters === 1 ? 'daughter' : 'daughters'})`;
        s += `; they had ${chCount} ${chCount === 1 ? 'child' : 'children'}${breakdown}`;
      }

      // Years married calculation if either spouse has a death year after marriage
      if (mDate?.year) {
        const endDates = [deathDateObj, g.spouse?.death?.date].filter(d => d?.year && d.year >= mDate.year);
        if (endDates.length > 0) {
          endDates.sort((a, b) => (a.sortKey || a.year * 10000) - (b.sortKey || b.year * 10000));
          const yrsMarried = computeAgeAtDate(mDate, endDates[0]);
          if (yrsMarried !== null && yrsMarried >= 1) {
            s += ` — married ${yrsMarried} ${yrsMarried === 1 ? 'year' : 'years'}`;
          }
        }
      }
      marriageSentences.push(s + '.');
    }
    parts.push(marriageSentences.join(' '));
  }

  // Passing of parents or spouses during subject's lifetime
  const lifePassings = [];
  const subjEndKey = deathSortKey || 99999999;
  const checkRelativePassing = (rel, roleLabel, marrDate = null) => {
    if (!rel?.death?.date?.year) return;
    const dKey = rel.death.date.sortKey || rel.death.date.year * 10000;
    if (birthDateObj?.sortKey && dKey < birthDateObj.sortKey) return;
    if (dKey >= subjEndKey) return;
    const relAge = computeAgeAtDate(rel.birth?.date, rel.death.date);
    const yrsMarr = marrDate ? computeAgeAtDate(marrDate, rel.death.date) : null;
    const rName = displayName(rel, maskLiving, nameOpts);
    let clause = `${pron.poss} ${roleLabel} ${rName} passed away in ${rel.death.date.year}`;
    if (relAge !== null) clause += ` at age ${relAge}`;
    if (yrsMarr !== null && yrsMarr >= 1) clause += ` (after ${yrsMarr} years of marriage)`;
    lifePassings.push(clause);
  };
  checkRelativePassing(father, 'father');
  checkRelativePassing(mother, 'mother');
  for (const g of spouseGroups) {
    if (g.spouse) {
      const role = g.spouse.sex === 'F' ? 'wife' : g.spouse.sex === 'M' ? 'husband' : 'spouse';
      checkRelativePassing(g.spouse, role, g.family.marriage?.date);
    }
  }
  if (lifePassings.length > 0) {
    const capFirst = lifePassings[0][0].toUpperCase() + lifePassings[0].slice(1);
    const rest = lifePassings.slice(1);
    parts.push([capFirst, ...rest].join('; ') + '.');
  }

  // Passing & Burial with exact age & cause if recorded
  if (person.death) {
    const dDate = person.death.date?.display;
    const dPlace = person.death.place;
    const dPrep = dDate && /^\d{3,4}$/.test(dDate.trim()) ? 'in' : 'on';
    const exactAge = computeAgeAtDate(birthDateObj, deathDateObj);
    const ageStr = exactAge !== null ? ` at the age of ${exactAge}` : '';
    const causStr = person.causeOfDeath ? ` (${person.causeOfDeath})` : '';
    if (dDate && dPlace) parts.push(`${name} passed away ${dPrep} ${dDate} in ${dPlace}${ageStr}${causStr}.`);
    else if (dDate) parts.push(`${name} passed away ${dPrep} ${dDate}${ageStr}${causStr}.`);
    else if (dPlace) parts.push(`${name} passed away in ${dPlace}${ageStr}${causStr}.`);
    else if (causStr) parts.push(`Recorded cause of death: ${person.causeOfDeath}.`);
  }

  const resolvedSources = Array.from(person.sourceIds || [])
    .map(sid => tree.sources.get(sid)?.title || sid)
    .filter(Boolean);

  const regularStories = (person.stories || []).filter(st => st.category !== 'family_lore');
  const loreStories = (person.stories || []).filter(st => st.category === 'family_lore');

  const legalName = person.name || name;
  const nameLbl = getNameRecordLabel(opts?.nameLabelMode);
  const akaList = (person.nicknames || []).filter(nk => !name.toLowerCase().includes(nk.toLowerCase()));
  const draftLines = [
    `LIFE STORY: ${name.toUpperCase()}`,
    legalName !== name ? `${nameLbl.title}: ${legalName}` : '',
    akaList.length > 0 ? `Also Known As: ${akaList.join(', ')}` : '',
    formatLifespan(person, maskLiving) ? `(${formatLifespan(person, maskLiving)})` : '',
    '',
    parts.join(' '),
    '',
  ].filter((line, idx) => idx >= 3 || line !== '');
  if (person.notes.length > 0) {
    draftLines.push('NOTES:');
    for (const n of person.notes) draftLines.push(`• ${n}`);
    draftLines.push('');
  }
  if (regularStories.length > 0) {
    draftLines.push('FAMILY MEMORIES & STORIES:');
    for (const st of regularStories) draftLines.push(`• ${st.title || 'Memory'}: ${st.body}`);
    draftLines.push('');
  }
  if (loreStories.length > 0) {
    draftLines.push('FAMILY LORE:');
    for (const st of loreStories) draftLines.push(`• ${st.title || 'Family Lore'}: ${st.body}`);
    draftLines.push('');
  }
  if (timeline.length > 0) {
    draftLines.push('CHRONOLOGICAL TIMELINE:');
    for (const item of timeline) {
      const ageBit = item.age !== null && item.age !== undefined ? `(Age ${item.age})` : '';
      const bits = [item.date, item.label, ageBit, item.detail, item.place].filter(Boolean);
      draftLines.push(`• ${bits.join(' — ')}`);
    }
    draftLines.push('');
  }
  if (undatedFacts.length > 0) {
    draftLines.push('ADDITIONAL LIFE FACTS & UNDATED RECORDS:');
    for (const item of undatedFacts) {
      const bits = [item.label, item.detail, item.place].filter(Boolean);
      draftLines.push(`• ${bits.join(' — ')}`);
    }
    draftLines.push('');
  }
  if (resolvedSources.length > 0) {
    draftLines.push(`DOCUMENTED SOURCES (${person.citationCount} citations across ${resolvedSources.length} records):`);
    for (const s of resolvedSources.slice(0, 20)) draftLines.push(`• ${s}`);
  }

  return {
    name,
    legalName,
    summary: parts.join(' '),
    narrativeParagraphs: parts,
    timeline,
    undatedFacts,
    notes: person.notes,
    sources: resolvedSources,
    plainText: draftLines.join('\n').trim(),
  };
}

export function auditTreeHealth(tree, rootId, maskLiving = false) {
  const anomalies = [];
  const unsourcedAncestors = [];
  let sourcedCount = 0;
  let datedCount = 0;

  const ancestorGen = new Map();
  if (rootId && tree.individuals.has(rootId)) {
    const q = [{ id: rootId, gen: 0 }];
    while (q.length > 0) {
      const { id, gen } = q.shift();
      if (ancestorGen.has(id) || gen > 8) continue;
      ancestorGen.set(id, gen);
      const p = tree.individuals.get(id);
      const { father, mother } = getParentPair(p, tree.families, tree.individuals);
      if (father) q.push({ id: father.id, gen: gen + 1 });
      if (mother) q.push({ id: mother.id, gen: gen + 1 });
    }
  }

  for (const p of tree.individuals.values()) {
    const isShire = p.origin?.countryCode === 'SHIRE' || p.origin?.countryCode === 'GONDOR';
    if (p.citationCount > 0) sourcedCount++;
    if (p.birth?.date?.year || p.death?.date?.year) datedCount++;

    const pName = displayName(p, maskLiving);
    const bY = p.birth?.date?.year;
    const dY = p.death?.date?.year;

    if (bY && dY && dY < bY) {
      anomalies.push({ severity: 'error', category: 'Date Anomaly', personId: p.id, personName: pName, message: `Death year (${dY}) is earlier than birth year (${bY}).` });
    }
    if (!isShire && bY && dY && (dY - bY) > 112) {
      anomalies.push({ severity: 'warning', category: 'Lifespan Check', personId: p.id, personName: pName, message: `Recorded lifespan of ${dY - bY} years (${bY}–${dY}) — verify dates.` });
    }
    if (bY) {
      const { father, mother } = getParentPair(p, tree.families, tree.individuals);
      if (mother?.birth?.date?.year) {
        const mAge = bY - mother.birth.date.year;
        const maxMom = isShire ? 86 : 56;
        if (mAge < 13 || mAge > maxMom) {
          anomalies.push({ severity: 'error', category: 'Parent Age Check', personId: p.id, personName: pName, message: `Mother (${displayName(mother, maskLiving)}) would be age ${mAge} at ${pName}'s birth (${bY}).` });
        }
      }
      if (father?.birth?.date?.year) {
        const fAge = bY - father.birth.date.year;
        const maxDad = isShire ? 95 : 80;
        if (fAge < 13 || fAge > maxDad) {
          anomalies.push({ severity: 'warning', category: 'Parent Age Check', personId: p.id, personName: pName, message: `Father (${displayName(father, maskLiving)}) would be age ${fAge} at ${pName}'s birth (${bY}).` });
        }
      }
      if (mother?.death?.date?.year && bY > mother.death.date.year) {
        anomalies.push({ severity: 'error', category: 'Parent Date Check', personId: p.id, personName: pName, message: `Born (${bY}) after mother's recorded death (${mother.death.date.year}).` });
      }
    }
    if (ancestorGen.has(p.id) && p.citationCount === 0 && !p.isLiving) {
      const g = ancestorGen.get(p.id);
      unsourcedAncestors.push({ personId: p.id, personName: pName, gen: g, genLabel: generationLabel(g), lifespan: formatLifespan(p, maskLiving) || 'No dates' });
    }
  }

  unsourcedAncestors.sort((a, b) => a.gen - b.gen);
  anomalies.sort((a, b) => (a.severity === 'error' ? 0 : 1) - (b.severity === 'error' ? 0 : 1));

  const total = Math.max(1, tree.individuals.size);
  const sourcedPct = Math.round((sourcedCount / total) * 100);
  const datedPct = Math.round((datedCount / total) * 100);
  const errorPenalty = Math.min(2.5, anomalies.filter(a => a.severity === 'error').length * 0.15);
  const score = Math.max(1.0, Math.min(10.0, (sourcedPct * 0.065 + datedPct * 0.035) - errorPenalty));

  return {
    score: score.toFixed(1),
    totalPeople: tree.individuals.size,
    sourcedCount,
    unsourcedCount: tree.individuals.size - sourcedCount,
    sourcedPct,
    datedPct,
    anomalies,
    unsourcedAncestors,
  };
}

export function findKinship(tree, startId, targetId, maskLiving = false) {
  if (!startId || !targetId || !tree.individuals.has(startId) || !tree.individuals.has(targetId)) return null;
  if (startId === targetId) {
    const p = tree.individuals.get(startId);
    return { relationship: 'Same Person', steps: [{ id: startId, name: displayName(p, maskLiving), edge: 'Start' }] };
  }

  const ancA = collectAncestorsMap(tree, startId, 10);
  const ancB = collectAncestorsMap(tree, targetId, 10);

  let bestLCA = null;
  for (const [aid, infoA] of ancA.entries()) {
    if (ancB.has(aid)) {
      const infoB = ancB.get(aid);
      const dist = infoA.depth + infoB.depth;
      if (!bestLCA || dist < bestLCA.dist) {
        bestLCA = { id: aid, up: infoA.depth, down: infoB.depth, pathUp: infoA.path, pathDown: infoB.path, dist };
      }
    }
  }

  if (bestLCA) {
    const targetPerson = tree.individuals.get(targetId);
    const label = labelBloodKinship(bestLCA.up, bestLCA.down, targetPerson.sex);
    const fullPathIds = [...bestLCA.pathUp, ...bestLCA.pathDown.slice(0, -1).reverse()];
    const steps = fullPathIds.map((id, idx) => {
      const p = tree.individuals.get(id);
      let edge = 'Start';
      if (idx > 0) edge = idx < bestLCA.pathUp.length ? 'Parent' : 'Child';
      return { id, name: displayName(p, maskLiving), lifespan: formatLifespan(p, maskLiving), edge };
    });
    return { relationship: label, steps };
  }

  const visited = new Set([startId]);
  const queue = [{ id: startId, path: [{ id: startId, edge: 'Start' }] }];

  while (queue.length > 0) {
    const { id, path } = queue.shift();
    if (path.length > 14) continue;
    const p = tree.individuals.get(id);
    if (!p) continue;

    const neighbors = [];
    const { father, mother } = getParentPair(p, tree.families, tree.individuals);
    if (father) neighbors.push({ id: father.id, edge: 'Father' });
    if (mother) neighbors.push({ id: mother.id, edge: 'Mother' });
    for (const g of getSpousesAndChildren(p, tree.families, tree.individuals)) {
      if (g.spouse) neighbors.push({ id: g.spouse.id, edge: 'Spouse' });
      for (const ch of g.children) neighbors.push({ id: ch.id, edge: 'Child' });
    }
    for (const rel of p.relations || []) {
      neighbors.push({ id: rel.targetId, edge: rel.label || rel.type || 'Friend' });
    }

    for (const nb of neighbors) {
      if (visited.has(nb.id)) continue;
      const nextPath = [...path, nb];
      if (nb.id === targetId) {
        const steps = nextPath.map(s => {
          const sp = tree.individuals.get(s.id);
          return { id: s.id, name: displayName(sp, maskLiving), lifespan: formatLifespan(sp, maskLiving), edge: s.edge };
        });
        return { relationship: summarizeGeneralPath(nextPath), steps };
      }
      visited.add(nb.id);
      queue.push({ id: nb.id, path: nextPath });
    }
  }

  return { relationship: 'No direct connection found in this tree', steps: [] };
}

function collectAncestorsMap(tree, startId, maxDepth) {
  const map = new Map();
  const queue = [{ id: startId, depth: 0, path: [startId] }];
  while (queue.length > 0) {
    const cur = queue.shift();
    if (map.has(cur.id) || cur.depth > maxDepth) continue;
    map.set(cur.id, cur);
    const p = tree.individuals.get(cur.id);
    if (!p) continue;
    const { father, mother } = getParentPair(p, tree.families, tree.individuals);
    if (father && !map.has(father.id)) queue.push({ id: father.id, depth: cur.depth + 1, path: [...cur.path, father.id] });
    if (mother && !map.has(mother.id)) queue.push({ id: mother.id, depth: cur.depth + 1, path: [...cur.path, mother.id] });
  }
  return map;
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function labelBloodKinship(up, down, targetSex) {
  const isM = targetSex === 'M';
  const isF = targetSex === 'F';
  if (up === 0 && down === 0) return 'Same Person';
  if (down === 0) {
    if (up === 1) return isM ? 'Father' : isF ? 'Mother' : 'Parent';
    if (up === 2) return isM ? 'Grandfather' : isF ? 'Grandmother' : 'Grandparent';
    const greats = up - 2;
    const prefix = greats === 1 ? 'Great-' : `${ordinal(greats)} Great-`;
    return `${prefix}${isM ? 'Grandfather' : isF ? 'Grandmother' : 'Grandparent'}`;
  }
  if (up === 0) {
    if (down === 1) return isM ? 'Son' : isF ? 'Daughter' : 'Child';
    if (down === 2) return isM ? 'Grandson' : isF ? 'Granddaughter' : 'Grandchild';
    const greats = down - 2;
    const prefix = greats === 1 ? 'Great-' : `${ordinal(greats)} Great-`;
    return `${prefix}${isM ? 'Grandson' : isF ? 'Granddaughter' : 'Grandchild'}`;
  }
  if (up === 1 && down === 1) return isM ? 'Brother' : isF ? 'Sister' : 'Sibling';
  if (up === 1 && down > 1) {
    const base = isM ? 'Nephew' : isF ? 'Niece' : 'Nibling';
    if (down === 2) return base;
    if (down === 3) return `Great-${base}`;
    return `${ordinal(down - 2)} Great-${base}`;
  }
  if (down === 1 && up > 1) {
    const base = isM ? 'Uncle' : isF ? 'Aunt' : 'Aunt / Uncle';
    if (up === 2) return base;
    if (up === 3) return `Great-${base}`;
    return `${ordinal(up - 2)} Great-${base}`;
  }
  const cousinNum = Math.min(up, down) - 1;
  const removed = Math.abs(up - down);
  const base = `${ordinal(cousinNum)} Cousin`;
  if (removed === 0) return base;
  if (removed === 1) return `${base} Once Removed`;
  if (removed === 2) return `${base} Twice Removed`;
  return `${base} ${removed}× Removed`;
}

function summarizeGeneralPath(path) {
  const edges = path.slice(1).map(s => s.edge);
  if (edges.length === 1 && edges[0] === 'Spouse') return 'Spouse';
  if (edges.length === 1) return edges[0];
  if (edges.length === 2 && edges[0] === 'Spouse' && (edges[1] === 'Father' || edges[1] === 'Mother')) return `${edges[1]}-in-Law`;
  if (edges.length === 2 && edges[0] === 'Child' && edges[1] === 'Spouse') return 'Child-in-Law';
  if (edges.length === 2 && edges[0] === 'Spouse' && edges[1] === 'Child') return 'Step-child';
  if (edges.length === 2 && (edges[0] === 'Father' || edges[0] === 'Mother') && edges[1] === 'Spouse') return 'Step-parent';
  if (edges.length === 3 && (edges[0] === 'Father' || edges[0] === 'Mother') && edges[1] === 'Spouse' && edges[2] === 'Child') return 'Step-sibling';
  return `Connected in ${edges.length} steps (${edges.join(' → ')})`;
}

export function computeAncestralOrigins(tree, rootId, maxGen = 8, maskLiving = false) {
  const countries = new Map();
  const usStates = new Map();
  const visited = new Set();

  if (rootId && tree.individuals.has(rootId)) {
    const q = [{ id: rootId, gen: 0 }];
    while (q.length > 0) {
      const { id, gen } = q.shift();
      if (visited.has(id) || gen > maxGen) continue;
      visited.add(id);
      const p = tree.individuals.get(id);
      if (gen > 0) {
        const code = p.origin?.countryCode || 'UNKNOWN';
        const name = p.origin?.countryName || 'Unrecorded / Other';
        if (!countries.has(code)) countries.set(code, { code, name, count: 0, people: [] });
        const entry = countries.get(code);
        entry.count++;
        entry.people.push({ id: p.id, name: displayName(p, maskLiving), gen });

        if (p.origin?.state) {
          usStates.set(p.origin.state, (usStates.get(p.origin.state) || 0) + 1);
        }
      }
      const { father, mother } = getParentPair(p, tree.families, tree.individuals);
      if (father) q.push({ id: father.id, gen: gen + 1 });
      if (mother) q.push({ id: mother.id, gen: gen + 1 });
    }
  }

  return {
    totalAncestors: Math.max(0, visited.size - 1),
    countries: Array.from(countries.values()).sort((a, b) => b.count - a.count),
    usStates: Array.from(usStates.entries()).map(([state, count]) => ({ state, count })).sort((a, b) => b.count - a.count),
  };
}

/**
 * Multi-Person Group Story Timeline (2-12 people):
 * Parallel lifelines, exact shared-years overlap, interleaved chronological milestones + era anchors!
 */
export function buildGroupStoryTimeline(tree, personIds, opts = {}) {
  const maskLiving = Boolean(opts.maskLiving);
  const currentYear = new Date().getFullYear();
  const isShireTree = tree.list.some(p => p.origin?.countryCode === 'SHIRE');
  const maxDefaultEnd = isShireTree ? 1422 : currentYear;

  const palette = ['#1E4237', '#2D5A70', '#9F5456', '#9B7A38', '#5B4B8A', '#2B7A78', '#B85D3B', '#3E6B48'];
  const people = [];
  const milestones = [];

  personIds.slice(0, 12).forEach((pid, idx) => {
    const p = tree.individuals.get(pid);
    if (!p) return;
    const masked = maskLiving && p.isLiving;
    const name = displayName(p, maskLiving);
    const color = palette[idx % palette.length];
    const birthYear = masked ? null : (p.birth?.date?.year ?? null);
    const deathYear = masked ? null : (p.death?.date?.year ?? null);
    const eventYears = (p.events || []).map(e => e.date?.year).filter(y => typeof y === 'number');
    const maxEventYear = eventYears.length ? Math.max(...eventYears) : null;
    const baseEnd = deathYear ?? (birthYear ? Math.min(maxDefaultEnd, birthYear + (isShireTree ? 131 : 95)) : maxDefaultEnd);
    const endYear = maxEventYear ? Math.max(baseEnd, maxEventYear) : baseEnd;
    const startYear = birthYear ?? (deathYear ? deathYear - 70 : maxDefaultEnd - 50);

    people.push({
      id: p.id,
      name,
      color,
      startYear,
      endYear,
      birthYear,
      deathYear,
      lifespan: formatLifespan(p, maskLiving),
    });

    if (masked) return;
    const story = generateLifeStory(p, tree, maskLiving);
    for (const ev of story.timeline) {
      if (ev.year === null && !ev.date) continue;
      const age = birthYear && ev.year ? ev.year - birthYear : null;
      milestones.push({
        type: 'event',
        personId: p.id,
        personName: name,
        color,
        year: ev.year,
        date: ev.date || (ev.year ? String(ev.year) : ''),
        sortKey: ev.sortKey || (ev.year ? ev.year * 10000 : 50000000),
        label: ev.label,
        detail: ev.detail,
        place: ev.place,
        age: age !== null && age >= 0 ? age : null,
      });
    }
    for (const st of p.stories || []) {
      const y = parseInt(String(st.date || '').match(/\d{3,4}/)?.[0] || '', 10) || null;
      milestones.push({
        type: 'story',
        personId: p.id,
        personName: name,
        color,
        year: y,
        date: st.date || (y ? String(y) : 'Story'),
        sortKey: y ? y * 10000 + 500 : (birthYear ? (birthYear + 25) * 10000 : 50000000),
        label: st.title || 'Family Memory',
        detail: st.body,
        author: st.author || '',
        place: st.place || '',
        age: birthYear && y && y >= birthYear ? y - birthYear : null,
      });
    }
  });

  // Compute global span & exact shared-years overlap across ALL selected people
  const minYear = people.length ? Math.min(...people.map(p => p.startYear)) : 1900;
  const maxYear = people.length ? Math.max(...people.map(p => p.endYear)) : maxDefaultEnd;
  const overlapStart = people.length ? Math.max(...people.map(p => p.startYear)) : 0;
  const overlapEnd = people.length ? Math.min(...people.map(p => p.endYear)) : 0;
  const overlapYears = Math.max(0, overlapEnd - overlapStart);

  // Inject subtle historical era anchors within span
  const anchors = (isShireTree ? SHIRE_ERA_ANCHORS : WORLD_ERA_ANCHORS)
    .filter(a => a.year >= minYear && a.year <= maxYear);
  for (const a of anchors) {
    milestones.push({
      type: 'era',
      personId: null,
      personName: isShireTree ? 'Middle-earth History' : 'World History',
      color: '#9B7A38',
      year: a.year,
      date: String(a.year),
      sortKey: a.year * 10000 + 1,
      label: a.label,
      detail: '',
      place: '',
      age: null,
    });
  }

  milestones.sort((a, b) => a.sortKey - b.sortKey);

  return {
    people,
    minYear,
    maxYear,
    overlap: {
      start: overlapYears > 0 ? overlapStart : null,
      end: overlapYears > 0 ? overlapEnd : null,
      years: overlapYears,
    },
    milestones,
  };
}

/**
 * Tree "Time Machine" Year Scrubber:
 * Computes living status, exact age, and latest residence for every person in `year`.
 */
export function computeTimeMachineSnapshot(tree, year) {
  const byId = new Map();
  let aliveCount = 0;
  const isShireTree = tree.list.some(p => p.origin?.countryCode === 'SHIRE');
  const maxLifespan = isShireTree ? 131 : 102;

  for (const p of tree.individuals.values()) {
    const bY = p.birth?.date?.year ?? null;
    const dY = p.death?.date?.year ?? null;
    let status = 'unknown';
    let age = null;

    if (bY !== null) {
      if (year < bY) {
        status = 'unborn';
      } else if (dY !== null && year > dY) {
        status = 'deceased';
      } else if (dY === null && (year - bY) > maxLifespan) {
        status = 'deceased';
      } else {
        status = 'alive';
        age = year - bY;
        aliveCount++;
      }
    } else if (dY !== null) {
      status = year > dY ? 'deceased' : (year >= dY - 85 ? 'alive' : 'unborn');
      if (status === 'alive') aliveCount++;
    }

    let residence = '';
    if (status === 'alive') {
      const datedPlaces = (p.events || []).filter(e => e.place && (e.date?.year ?? 9999) <= year);
      if (datedPlaces.length > 0) residence = datedPlaces[datedPlaces.length - 1].place;
      else if (p.birth?.place) residence = p.birth.place;
    }

    byId.set(p.id, { status, age, residence });
  }

  return { year, aliveCount, byId };
}

/**
 * Extracts a plausible 4-digit capture year (or birthYear + stated age) from a GEDCOM/Vault media item.
 */
export function extractMediaYear(mediaItem, birthYear = null) {
  if (!mediaItem) return null;
  if (typeof mediaItem.year === 'number' && Number.isFinite(mediaItem.year)) return mediaItem.year;

  const textSources = [
    mediaItem.dateTaken,
    mediaItem.date,
    mediaItem.title,
    mediaItem.description,
    mediaItem.file,
  ].filter(Boolean).map(String);

  const minY = (birthYear && birthYear < 1600) ? Math.max(1000, birthYear - 5) : 1830;
  const maxY = (birthYear && birthYear < 1600) ? birthYear + 150 : new Date().getFullYear() + 1;

  for (const txt of textSources) {
    const matches = txt.match(/(?:^|[^0-9])(1[0-9]{3}|20[0-3][0-9])(?=$|[^0-9])/g);
    if (matches) {
      for (const raw of matches) {
        const yr = parseInt(raw.replace(/[^0-9]/g, ''), 10);
        if (yr >= minY && yr <= maxY && (!birthYear || (yr >= birthYear && yr <= birthYear + 125))) {
          return yr;
        }
      }
    }
    if (birthYear) {
      const ageMatch = txt.match(/\b(?:age|aged|at age)\s+(\d{1,2})\b/i);
      if (ageMatch) {
        const yr = birthYear + parseInt(ageMatch[1], 10);
        if (yr >= minY && yr <= maxY) return yr;
      }
    }
  }
  return null;
}

const DOC_SCAN_RE = /\b(census|certificate|death\s*cert|birth\s*cert|marriage\s*lic|obituary|draft\s*card|manifest|passenger|ssdi|index|deed|will|probate|newspaper|clipping|record|gravestone|headstone)\b/i;

/**
 * Finds the closest dated portrait/photo of `person` near `targetYear` using an adaptive age window:
 *   - Under age 18: strict ±2 years (preferring ±1 year) since childhood appearances change rapidly
 *   - Age 18+: ±10 years (preferring ±5 years first)
 */
export function findAgeMatchedMedia(person, targetYear, referenceAge) {
  if (!person || !Array.isArray(person.media) || person.media.length === 0 || !targetYear) return null;
  const birthYear = person.birth?.date?.year ?? null;
  const isChildAge = typeof referenceAge === 'number' && referenceAge < 18;
  const tightWindow = isChildAge ? 1 : 5;
  const maxWindow = isChildAge ? 2 : 10;

  let best = null;
  person.media.forEach((m, mediaIndex) => {
    if (!m || !m.previewUrl) return;
    const labelStr = `${m.title || ''} ${m.description || ''} ${m.file || ''}`;
    const isDoc = Boolean(m.isDocument) || DOC_SCAN_RE.test(labelStr);
    if (isDoc) return;

    const photoYear = extractMediaYear(m, birthYear);
    if (photoYear === null) return;
    const deltaYears = Math.abs(photoYear - targetYear);
    if (deltaYears > maxWindow) return;

    const tierPenalty = deltaYears <= tightWindow ? 0 : 100;
    const primaryBonus = m.isPrimary ? -0.25 : 0;
    const rank = tierPenalty + deltaYears + primaryBonus;

    if (!best || rank < best.rank) {
      best = {
        media: m,
        mediaIndex,
        photoYear,
        ageAtPhoto: birthYear ? Math.max(0, photoYear - birthYear) : null,
        deltaYears,
        tightWindow,
        maxWindow,
        withinTightWindow: deltaYears <= tightWindow,
        rank,
      };
    }
  });

  if (!best) return null;
  const { rank, ...clean } = best;
  return clean;
}

/**
 * "At Your Age..." Parallel Mirror:
 * Shows what `targetId` was experiencing at `subjectId`'s current (or provided) age,
 * PLUS an automatic Time-Matched Photo comparison (±1-2 yrs under 18, ±5-10 yrs 18+)!
 */
export function computeAtYourAgeMirror(tree, subjectId, targetId, opts = {}) {
  const subject = tree.individuals.get(subjectId);
  const target = tree.individuals.get(targetId);
  if (!subject || !target) return null;

  const now = opts.referenceDate instanceof Date ? opts.referenceDate : new Date();
  const currentYear = opts.currentYear ?? now.getFullYear();
  const todayObj = opts.currentYear
    ? { year: currentYear, month: 12, day: 31 }
    : { year: currentYear, month: now.getMonth() + 1, day: now.getDate() };

  const subBirth = subject.birth?.date?.year;
  let computedSubAge = 35;
  if (subBirth) {
    if (subject.death?.date?.year) {
      const exactDeathAge = computeAgeAtDate(subject.birth.date, subject.death.date);
      computedSubAge = exactDeathAge !== null ? exactDeathAge : Math.max(0, subject.death.date.year - subBirth);
    } else {
      const exactLiveAge = computeAgeAtDate(subject.birth.date, todayObj);
      computedSubAge = exactLiveAge !== null ? exactLiveAge : Math.max(0, currentYear - subBirth);
    }
    computedSubAge = Math.max(0, Math.min(115, computedSubAge));
  }
  const subAge = opts.referenceAge ?? computedSubAge;
  const tgtBirth = target.birth?.date?.year;
  if (!tgtBirth) return null;

  const targetYear = tgtBirth + subAge;
  const tgtDeath = target.death?.date?.year;
  const livedPastAge = !tgtDeath || targetYear <= tgtDeath;
  const windowYears = subAge < 12 ? Math.min(2, Math.max(0, Math.floor(subAge / 3))) : 4;

  const highlights = [];
  for (const ev of target.events || []) {
    if (subAge >= 1 && ev.tag === 'BIRT') continue;
    const ey = ev.date?.year;
    if (ey !== null && ey !== undefined && Math.abs(ey - targetYear) <= windowYears) {
      // Skip "Current Residence" stamped with today's year unless targetYear is actually near today's year
      if (ev.tag === 'RESI' && /current\s+residence/i.test(ev.value || '') && ey !== targetYear) continue;
      highlights.push({ year: ey, label: ev.label, detail: ev.value || '', place: ev.place || '' });
    }
  }
  const spGroups = getSpousesAndChildren(target, tree.families, tree.individuals);
  let kidsByThen = 0;
  for (const g of spGroups) {
    const my = g.family.marriage?.date?.year;
    if (my && Math.abs(my - targetYear) <= windowYears) {
      highlights.push({ year: my, label: `Married ${g.spouse ? g.spouse.name : 'spouse'}`, detail: '', place: g.family.marriage.place || '' });
    }
    for (const ch of g.children) {
      if (ch.birth?.date?.year && ch.birth.date.year <= targetYear) kidsByThen++;
    }
  }
  if (kidsByThen > 0) {
    highlights.push({ year: targetYear, label: `Parent of ${kidsByThen} ${kidsByThen === 1 ? 'child' : 'children'} by age ${subAge}`, detail: '', place: '' });
  }
  if (highlights.length === 0) {
    const snap = computeTimeMachineSnapshot(tree, targetYear).byId.get(targetId);
    let childhoodPlace = snap?.residence || target.birth?.place || '';
    if (!childhoodPlace && subAge < 18) {
      const { father, mother } = getParentPair(target, tree.families, tree.individuals);
      childhoodPlace = mother?.birth?.place || father?.birth?.place || '';
    }
    highlights.push({
      year: targetYear,
      label: !livedPastAge
        ? `Had passed away in ${tgtDeath}`
        : childhoodPlace
          ? `Growing up / living in ${childhoodPlace}`
          : `Age ${subAge} in ${targetYear}`,
      detail: '',
      place: childhoodPlace,
    });
  }

  const matchedPhoto = findAgeMatchedMedia(target, targetYear, subAge);
  const photoWindowLabel = subAge < 18 ? '±1–2 yrs' : '±5–10 yrs';

  return {
    subjectName: subject.name,
    targetName: target.name,
    age: subAge,
    targetYear,
    livedPastAge,
    highlights,
    matchedPhoto,
    photoWindowLabel,
  };
}

/**
 * Veterans Honor Roll — auto-extracted from `_MILT` service records & military notes!
 */
export function computeVeteransRoll(tree, maskLiving = false) {
  const vets = [];
  for (const p of tree.individuals.values()) {
    if (maskLiving && p.isLiving) continue;
    const miltEvents = (p.events || []).filter(e => e.tag === '_MILT');
    if (miltEvents.length === 0) continue;
    vets.push({
      id: p.id,
      name: displayName(p, maskLiving),
      lifespan: formatLifespan(p, maskLiving),
      origin: p.origin,
      records: miltEvents.map(e => {
        const noteParts = (e.notes || []).map(n => n.text?.trim()).filter(Boolean);
        const detail = [e.value, ...noteParts].filter(Boolean).join(' · ') || e.place || e.label || 'Military Service';
        return {
          date: e.date?.display || '',
          detail,
          place: e.place && e.place !== detail ? e.place : '',
        };
      }),
    });
  }
  vets.sort((a, b) => (a.records[0]?.date || '9999').localeCompare(b.records[0]?.date || '9999'));
  return vets;
}

/**
 * Family Echoes & Superlatives — Longest-Lived, Earliest, Top Surnames, Occupations, Ocean Crossings, Birthday Months!
 */
export function computeFamilyEchoes(tree, maskLiving = false) {
  const lifespans = [];
  const earliest = [];
  const surnames = new Map();
  const occupations = new Map();
  const oceanCrossings = [];
  const birthdayMonths = new Map();

  for (const p of tree.individuals.values()) {
    if (maskLiving && p.isLiving) continue;
    const name = displayName(p, maskLiving);
    const bY = p.birth?.date?.year;
    const dY = p.death?.date?.year;
    if (bY && dY && dY >= bY && (dY - bY) <= 135) {
      lifespans.push({ id: p.id, name, age: dY - bY, span: `${bY}–${dY}` });
    }
    if (bY) earliest.push({ id: p.id, name, year: bY, place: p.birth?.place || '' });
    if (p.surname) surnames.set(p.surname, (surnames.get(p.surname) || 0) + 1);
    if (p.birth?.date?.month) {
      const m = p.birth.date.month;
      if (!birthdayMonths.has(m)) birthdayMonths.set(m, []);
      birthdayMonths.get(m).push({ id: p.id, name, day: p.birth.date.day });
    }
    for (const ev of p.events || []) {
      if (ev.tag === 'OCCU' && ev.value) {
        const key = ev.value.trim();
        occupations.set(key, (occupations.get(key) || 0) + 1);
      }
      if (ev.tag === 'IMMI' || ev.tag === 'EMIG' || /arrival|departure|voyage/i.test(ev.label || '')) {
        oceanCrossings.push({ id: p.id, name, date: ev.date?.display || '', label: ev.label, place: ev.place || '' });
      }
    }
  }

  lifespans.sort((a, b) => b.age - a.age);
  earliest.sort((a, b) => a.year - b.year);

  return {
    longestLived: lifespans.slice(0, 8),
    earliestDocumented: earliest.slice(0, 8),
    topSurnames: Array.from(surnames.entries()).map(([surname, count]) => ({ surname, count })).sort((a, b) => b.count - a.count).slice(0, 10),
    topOccupations: Array.from(occupations.entries()).map(([occupation, count]) => ({ occupation, count })).sort((a, b) => b.count - a.count).slice(0, 10),
    oceanCrossings: oceanCrossings.slice(0, 20),
    birthdayMonths: Array.from(birthdayMonths.entries()).map(([month, people]) => ({ month, people })).sort((a, b) => a.month - b.month),
  };
}

/**
 * Deterministic transport mode inference from leg distance (miles) & optional duration (hours).
 */
export function inferTransportMode(miles, hours = null) {
  const speed = hours && hours > 0 ? miles / hours : null;
  if (miles < 3) return { id: 'walk', label: 'On Foot', emoji: '🚶' };
  if (miles > 400 || (speed !== null && speed > 120)) return { id: 'flight', label: 'Flight', emoji: '✈️' };
  return { id: 'drive', label: 'Road Trip', emoji: '🚗' };
}

/**
 * Deterministically builds a playable Trip Replay from any individual's chronological places,
 * using real offline geographic coordinates & Haversine miles when places are real-world cities/states/countries.
 */
export function buildTripFromPerson(tree, personId, maskLiving = false, geoHelpers = null) {
  const person = tree.individuals.get(personId);
  if (!person) return null;
  const story = generateLifeStory(person, tree, maskLiving);
  const rawStops = [];
  let lastPlace = '';

  for (const ev of story.timeline) {
    const pl = (ev.place || '').trim();
    if (!pl || pl.toLowerCase() === lastPlace.toLowerCase()) continue;
    // Skip non-geographic descriptors or occupations sometimes stored in Ancestry PLAC boxes
    if (/\b(veteran|discharged|seaman|scout\s+master|out\s+of\s+state)\b/i.test(pl)) continue;
    if (/^(tailor|contractor|carpenter|farmer|merchant|clerk|laborer|student|retired|housewife|homemaker|unknown|n\/a)$/i.test(pl)) continue;
    const geo = geoHelpers?.geocodePlace ? geoHelpers.geocodePlace(pl) : null;
    if (geoHelpers?.geocodePlace && !geo) continue;
    lastPlace = pl;
    rawStops.push({
      id: `stop_${rawStops.length + 1}`,
      title: pl,
      date: ev.date || (ev.year ? String(ev.year) : ''),
      subtitle: ev.label,
      story: ev.detail || `${story.name} — ${ev.label} in ${pl}.`,
      lat: geo && !geo.fictional ? geo.lat : null,
      lng: geo && !geo.fictional ? geo.lng : null,
      fx: geo?.fictional ? geo.x : null,
      fy: geo?.fictional ? geo.y : null,
    });
  }

  const isShire = person.origin?.countryCode === 'SHIRE' || rawStops.every(s => s.fx !== null);
  const geoPts = rawStops.filter(s => typeof s.lat === 'number' && typeof s.lng === 'number');
  const bounds = !isShire && geoPts.length > 0 && geoHelpers?.computeGeoBounds
    ? geoHelpers.computeGeoBounds(geoPts)
    : null;

  let totalMiles = 0;
  const stops = rawStops.map((st, idx) => {
    let miles = 0;
    const lblLow = String(st.subtitle || '').toLowerCase();
    const milestoneBadge = idx === 0 || lblLow.includes('birth')
      ? { id: 'birth', label: 'Birthplace', emoji: '🏡' }
      : lblLow.includes('residen') || lblLow.includes('census') || lblLow.includes('address')
        ? { id: 'residence', label: 'Residence', emoji: '🏠' }
        : lblLow.includes('educat') || lblLow.includes('graduat') || lblLow.includes('school')
          ? { id: 'education', label: 'Education', emoji: '🎓' }
          : lblLow.includes('marri') || lblLow.includes('wedding')
            ? { id: 'marriage', label: 'Marriage', emoji: '💍' }
            : lblLow.includes('militar') || lblLow.includes('draft') || lblLow.includes('service')
              ? { id: 'service', label: 'Service', emoji: '🎖️' }
              : { id: 'milestone', label: st.subtitle || 'Chapter', emoji: '📍' };

    if (idx > 0 && typeof st.lat === 'number' && typeof rawStops[idx - 1].lat === 'number' && geoHelpers?.haversineMiles) {
      miles = Math.round(geoHelpers.haversineMiles(rawStops[idx - 1].lat, rawStops[idx - 1].lng, st.lat, st.lng));
      totalMiles += miles;
    }

    let x = 14 + (idx * 72) / Math.max(1, rawStops.length - 1);
    let y = 28 + ((idx * 23) % 44);
    if (st.fx !== null && st.fy !== null) {
      x = st.fx;
      y = st.fy;
    } else if (bounds && typeof st.lat === 'number' && geoHelpers?.projectLatLng) {
      const p = geoHelpers.projectLatLng(st.lat, st.lng, 100, 100, bounds, 9);
      x = Number(Math.max(7, Math.min(93, p.x)).toFixed(2));
      y = Number(Math.max(12, Math.min(88, p.y)).toFixed(2));
    }

    return {
      id: st.id,
      title: st.title,
      date: st.date,
      subtitle: st.subtitle,
      story: st.story,
      lat: st.lat,
      lng: st.lng,
      milesFromPrev: miles,
      mode: milestoneBadge,
      x,
      y,
      photos: [],
    };
  });

  // Attach varied personal & immediate-family media photos across stops (never duplicating the same image)
  if (!maskLiving && stops.length > 0) {
    const isRenderableImgUrl = (url) => {
      const s = typeof url === 'string' ? url.trim() : '';
      if (!s) return false;
      if (/^data:image\//i.test(s) || /^blob:/i.test(s)) return true;
      if (!/^(https?:\/\/|\.?\/|media\/)/i.test(s)) return false;
      const cleanPath = s.split('?')[0].split('#')[0].toLowerCase();
      if (/\.(pdf|tif|tiff|heic|mp3|wav|m4a|mp4|mov|txt|html?)$/i.test(cleanPath)) return false;
      if (/drive\.google\.com\/file\/d\/[^/]+\/view/i.test(s)) return false;
      return true;
    };
    const extractYear = (txt) => {
      const m = String(txt || '').match(/\b(1[789]\d{2}|20\d{2})\b/);
      return m ? parseInt(m[1], 10) : null;
    };
    const personBirthYr = person.birth?.date?.year || null;
    const personDeathYr = person.death?.date?.year || null;

    const isUnidentifiedCaption = (caption) =>
      /^(?:unknown|unidentified|mystery|unsorted)\b|\bunknown\s+(?:person|people|woman|women|man|men|couple|girl|boy|group|photo|in\s+)/i.test(String(caption || '').trim());

    const candidates = [];
    const seenUrls = new Set();
    const pushMedia = (url, caption, dateTaken, ownerId, priority = 1) => {
      const clean = typeof url === 'string' ? url.trim() : '';
      if (!clean || seenUrls.has(clean) || !isRenderableImgUrl(clean)) return;
      if (isUnidentifiedCaption(caption)) return;
      seenUrls.add(clean);
      const photoYear = extractYear(`${dateTaken || ''} ${caption || ''}`);
      candidates.push({
        id: `lf_${candidates.length}_${ownerId}`,
        previewUrl: clean,
        caption: caption || '',
        dateTaken: dateTaken || '',
        people: [ownerId],
        _priority: priority,
        _year: photoYear,
      });
    };

    for (const m of person.media || []) {
      if (m?.isDocument) continue;
      const url = m?.previewUrl || m?.url || '';
      if (url) pushMedia(url, m.title || story.name, m.date || '', person.id, 3);
    }
    if (person.photoDataUrl) {
      pushMedia(person.photoDataUrl, story.name, '', person.id, 2);
    }
    for (const fid of [...(person.fams || []), ...(person.famc || [])]) {
      const fam = tree.families?.get?.(fid);
      if (!fam) continue;
      const relIds = [fam.husb, fam.wife, ...(fam.children || [])].filter(id => id && id !== person.id);
      for (const rid of relIds) {
        const rp = tree.individuals?.get?.(rid);
        if (!rp) continue;
        for (const m of rp.media || []) {
          if (m?.isDocument) continue;
          const url = m?.previewUrl || m?.url || '';
          if (url) pushMedia(url, m.title || displayName(rp, maskLiving), m.date || '', rid, 1);
        }
      }
    }

    if (candidates.length > 0) {
      const usedIdx = new Set();
      stops.forEach((st) => {
        const stopYearNum = extractYear(st.date);
        const stopYear = stopYearNum ? String(stopYearNum) : '';
        const cityWord = String(st.title || '').split(',')[0].trim().toLowerCase();
        let bestIdx = -1;
        let bestScore = -Infinity;
        candidates.forEach((c, idx) => {
          if (usedIdx.has(idx)) return;
          let sc = c._priority * 20;
          const hay = `${c.caption} ${c.dateTaken}`.toLowerCase();
          if (stopYear && hay.includes(stopYear)) sc += 38;
          else if (stopYearNum && c._year) {
            const diff = Math.abs(c._year - stopYearNum);
            if (diff <= 3) sc += 26;
            else if (diff <= 8) sc += 14;
            else if (diff >= 35) sc -= 12;
          }
          if (c._priority < 2 && c._year) {
            if (personBirthYr && c._year < personBirthYr - 2) sc -= 28;
            if (personDeathYr && c._year > personDeathYr + 2) sc -= 28;
          }
          if (cityWord.length >= 4 && hay.includes(cityWord)) sc += 22;
          if (sc > bestScore) { bestScore = sc; bestIdx = idx; }
        });
        if (bestIdx >= 0) {
          usedIdx.add(bestIdx);
          const chosen = candidates[bestIdx];
          st.photos.push({
            id: chosen.id,
            previewUrl: chosen.previewUrl,
            caption: chosen.caption,
            dateTaken: chosen.dateTaken,
            people: chosen.people,
          });
        }
      });
    }
  }

  return {
    id: `life-journey-${person.id}`,
    kind: 'life_journey',
    showTransport: false,
    title: `Life Chapters of ${story.name}`,
    subtitle: `${stops.length} documented places · ${formatLifespan(person, maskLiving) || 'recorded history'}`,
    mapTheme: isShire ? 'middle-earth' : 'atlas',
    geoBounds: bounds,
    totalMiles,
    participants: [person.id],
    stops,
  };
}
