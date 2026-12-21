/**
 * analytics.js — Client-side Genealogy Intelligence Suite:
 * 1) Auto "Life Story" Chronological Biography & Copyable Draft
 * 2) Tree Health & Documentation Auditor (Score / 10, impossible parent ages, unsourced ancestors)
 * 3) BFS Kinship Relationship Finder ("3rd Great-Grandfather", "1st Cousin Twice Removed")
 * 4) Ancestral Origins Breakdown (Countries & US States across N generations)
 */

import { getParentPair, getSpousesAndChildren, displayName, formatLifespan } from './gedcom.js';

export function generationLabel(gen) {
  if (gen === 0) return 'Selected Person';
  if (gen === 1) return 'Parents';
  if (gen === 2) return 'Grandparents';
  if (gen === 3) return 'Great-Grandparents';
  const n = gen - 2;
  const suffix = n === 2 ? 'nd' : n === 3 ? 'rd' : 'th';
  return `${n}${suffix} Great-Grandparents`;
}

/**
 * Generates a rich chronological Life Story timeline & narrative draft from a person's GEDCOM record.
 */
export function generateLifeStory(person, tree, maskLiving = false) {
  if (!person) return null;
  const masked = maskLiving && person.isLiving;
  const name = displayName(person, maskLiving);
  const { father, mother } = getParentPair(person, tree.families, tree.individuals);
  const spouseGroups = getSpousesAndChildren(person, tree.families, tree.individuals);

  if (masked) {
    return {
      name,
      summary: `${name} is marked as living. Turn off "Mask Living People" in the left panel to view personal details locally.`,
      timeline: [],
      notes: [],
      sources: [],
      plainText: `${name} (Living — details hidden by Privacy Mode)`,
    };
  }

  const timeline = [];
  for (const ev of person.events) {
    timeline.push({
      tag: ev.tag,
      label: ev.label,
      date: ev.date?.display || '',
      year: ev.date?.year ?? null,
      sortKey: ev.date?.sortKey ?? (ev.tag === 'BIRT' ? 0 : ev.tag === 'DEAT' ? 99999998 : ev.tag === 'BURI' ? 99999999 : 50000000),
      place: ev.place || '',
      detail: ev.value || '',
      notes: (ev.notes || []).map(n => n.text).filter(Boolean),
    });
  }

  // Merge marriages & births of children
  for (const g of spouseGroups) {
    const spName = g.spouse ? displayName(g.spouse, maskLiving) : 'spouse';
    if (g.family.marriage) {
      const m = g.family.marriage;
      timeline.push({
        tag: 'MARR',
        label: `Married ${spName}`,
        date: m.date?.display || '',
        year: m.date?.year ?? null,
        sortKey: m.date?.sortKey ?? 45000000,
        place: m.place || '',
        detail: '',
        notes: [],
      });
    } else if (g.spouse) {
      timeline.push({
        tag: 'MARR',
        label: `Partner / Spouse: ${spName}`,
        date: '',
        year: null,
        sortKey: 45000000,
        place: '',
        detail: '',
        notes: [],
      });
    }

    for (const ch of g.children) {
      const cName = displayName(ch, maskLiving);
      const b = ch.birth;
      timeline.push({
        tag: 'CHILD',
        label: `Child born: ${cName}`,
        date: b?.date?.display || '',
        year: b?.date?.year ?? null,
        sortKey: b?.date?.sortKey ?? 48000000,
        place: b?.place || '',
        detail: '',
        notes: [],
      });
    }
  }

  timeline.sort((a, b) => a.sortKey - b.sortKey);

  // Build readable narrative opening paragraph
  const parts = [];
  const bDate = person.birth?.date?.display;
  const bPlace = person.birth?.place;
  const bPrep = bDate && /^\d{3,4}$/.test(bDate.trim()) ? 'in' : 'on';
  let intro = `${name}`;
  if (bDate && bPlace) intro += ` was born ${bPrep} ${bDate} in ${bPlace}`;
  else if (bDate) intro += ` was born ${bPrep} ${bDate}`;
  else if (bPlace) intro += ` was born in ${bPlace}`;
  else intro += ` appears in the family archive`;

  if (father && mother) {
    intro += `, the ${person.sex === 'F' ? 'daughter' : person.sex === 'M' ? 'son' : 'child'} of ${displayName(father, maskLiving)} and ${displayName(mother, maskLiving)}.`;
  } else if (father) {
    intro += `, child of ${displayName(father, maskLiving)}.`;
  } else if (mother) {
    intro += `, child of ${displayName(mother, maskLiving)}.`;
  } else {
    intro += '.';
  }
  parts.push(intro);

  const occus = person.events.filter(e => e.tag === 'OCCU' && e.value).map(e => e.value);
  if (occus.length > 0) {
    parts.push(`Recorded occupations / roles: ${[...new Set(occus)].join('; ')}.`);
  }

  if (spouseGroups.length > 0) {
    const spDesc = spouseGroups.map(g => {
      const spName = g.spouse ? displayName(g.spouse, maskLiving) : 'their spouse';
      const my = g.family.marriage?.date?.display ? ` (${g.family.marriage.date.display})` : '';
      const chCount = g.children.length;
      return `${spName}${my}${chCount ? ` — ${chCount} ${chCount === 1 ? 'child' : 'children'}` : ''}`;
    });
    parts.push(`Family: Married ${spDesc.join('; ')}.`);
  }

  if (person.death) {
    const dDate = person.death.date?.display;
    const dPlace = person.death.place;
    const dPrep = dDate && /^\d{3,4}$/.test(dDate.trim()) ? 'in' : 'on';
    const bY = person.birth?.date?.year;
    const dY = person.death.date?.year;
    const ageStr = bY && dY && dY >= bY ? ` at age ${dY - bY}` : '';
    if (dDate && dPlace) parts.push(`Passed away ${dPrep} ${dDate} in ${dPlace}${ageStr}.`);
    else if (dDate) parts.push(`Passed away ${dPrep} ${dDate}${ageStr}.`);
    else if (dPlace) parts.push(`Passed away in ${dPlace}${ageStr}.`);
  }

  const resolvedSources = Array.from(person.sourceIds)
    .map(sid => tree.sources.get(sid)?.title || sid)
    .filter(Boolean);

  // Copyable plain-text Life Story biography draft
  const draftLines = [
    `LIFE STORY: ${name.toUpperCase()}`,
    formatLifespan(person, maskLiving) ? `(${formatLifespan(person, maskLiving)})` : '',
    '',
    parts.join(' '),
    '',
  ];
  if (person.notes.length > 0) {
    draftLines.push('NOTES:');
    for (const n of person.notes) draftLines.push(`• ${n}`);
    draftLines.push('');
  }
  if (timeline.length > 0) {
    draftLines.push('CHRONOLOGICAL TIMELINE:');
    for (const item of timeline) {
      const bits = [item.date, item.label, item.detail, item.place].filter(Boolean);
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
    summary: parts.join(' '),
    timeline,
    notes: person.notes,
    sources: resolvedSources,
    plainText: draftLines.join('\n').trim(),
  };
}

/**
 * Local Tree Health & Documentation Auditor (100% browser-local quality checks).
 */
export function auditTreeHealth(tree, rootId, maskLiving = false) {
  const anomalies = [];
  const unsourcedAncestors = [];
  let sourcedCount = 0;
  let datedCount = 0;

  // Map direct ancestors of rootId with their generation distance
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
    const isShire = p.origin.countryCode === 'SHIRE' || p.origin.countryCode === 'GONDOR';
    if (p.citationCount > 0) sourcedCount++;
    if (p.birth?.date?.year || p.death?.date?.year) datedCount++;

    const pName = displayName(p, maskLiving);
    const bY = p.birth?.date?.year;
    const dY = p.death?.date?.year;

    // 1. Death before birth
    if (bY && dY && dY < bY) {
      anomalies.push({
        severity: 'error',
        category: 'Date Anomaly',
        personId: p.id,
        personName: pName,
        message: `Death year (${dY}) is earlier than birth year (${bY}).`,
      });
    }

    // 2. Implausible human lifespan (> 112 yrs; skipped for Tolkien Hobbits!)
    if (!isShire && bY && dY && (dY - bY) > 112) {
      anomalies.push({
        severity: 'warning',
        category: 'Lifespan Check',
        personId: p.id,
        personName: pName,
        message: `Recorded lifespan of ${dY - bY} years (${bY}–${dY}) — verify dates.`,
      });
    }

    // 3. Parent age checks (catches the exact "mother only 10 years old" bug!)
    if (bY) {
      const { father, mother } = getParentPair(p, tree.families, tree.individuals);
      if (mother?.birth?.date?.year) {
        const mAge = bY - mother.birth.date.year;
        const maxMom = isShire ? 86 : 56;
        if (mAge < 13 || mAge > maxMom) {
          anomalies.push({
            severity: 'error',
            category: 'Parent Age Check',
            personId: p.id,
            personName: pName,
            message: `Mother (${displayName(mother, maskLiving)}) would be age ${mAge} at ${pName}'s birth (${bY}).`,
          });
        }
      }
      if (father?.birth?.date?.year) {
        const fAge = bY - father.birth.date.year;
        const maxDad = isShire ? 95 : 80;
        if (fAge < 13 || fAge > maxDad) {
          anomalies.push({
            severity: 'warning',
            category: 'Parent Age Check',
            personId: p.id,
            personName: pName,
            message: `Father (${displayName(father, maskLiving)}) would be age ${fAge} at ${pName}'s birth (${bY}).`,
          });
        }
      }
      if (mother?.death?.date?.year && bY > mother.death.date.year) {
        anomalies.push({
          severity: 'error',
          category: 'Parent Date Check',
          personId: p.id,
          personName: pName,
          message: `Born (${bY}) after mother's recorded death (${mother.death.date.year}).`,
        });
      }
    }

    // 4. Unsourced direct ancestors
    if (ancestorGen.has(p.id) && p.citationCount === 0 && !p.isLiving) {
      const g = ancestorGen.get(p.id);
      unsourcedAncestors.push({
        personId: p.id,
        personName: pName,
        gen: g,
        genLabel: generationLabel(g),
        lifespan: formatLifespan(p, maskLiving) || 'No dates',
      });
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

/**
 * BFS Kinship Relationship Finder between any two individuals in the tree.
 */
export function findKinship(tree, startId, targetId, maskLiving = false) {
  if (!startId || !targetId || !tree.individuals.has(startId) || !tree.individuals.has(targetId)) {
    return null;
  }
  if (startId === targetId) {
    const p = tree.individuals.get(startId);
    return {
      relationship: 'Same Person',
      steps: [{ id: startId, name: displayName(p, maskLiving), edge: 'Start' }],
    };
  }

  // First try pure blood relationship via Lowest Common Ancestor (LCA) for accurate cousin/grandparent naming!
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
      if (idx > 0) {
        edge = idx < bestLCA.pathUp.length ? 'Parent' : 'Child';
      }
      return { id, name: displayName(p, maskLiving), lifespan: formatLifespan(p, maskLiving), edge };
    });
    return { relationship: label, steps };
  }

  // Fallback: general undirected graph BFS (spouses / in-laws / step-relatives!)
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

    for (const nb of neighbors) {
      if (visited.has(nb.id)) continue;
      const nextPath = [...path, nb];
      if (nb.id === targetId) {
        const steps = nextPath.map(s => {
          const sp = tree.individuals.get(s.id);
          return { id: s.id, name: displayName(sp, maskLiving), lifespan: formatLifespan(sp, maskLiving), edge: s.edge };
        });
        const relLabel = summarizeGeneralPath(nextPath);
        return { relationship: relLabel, steps };
      }
      visited.add(nb.id);
      queue.push({ id: nb.id, path: nextPath });
    }
  }

  return { relationship: 'Not directly connected in this file', steps: [] };
}

function collectAncestorsMap(tree, startId, maxDepth) {
  const map = new Map();
  const queue = [{ id: startId, depth: 0, path: [startId] }];
  while (queue.length > 0) {
    const { id, depth, path } = queue.shift();
    if (map.has(id) || depth > maxDepth) continue;
    map.set(id, { depth, path });
    const p = tree.individuals.get(id);
    if (!p) continue;
    const { father, mother } = getParentPair(p, tree.families, tree.individuals);
    if (father && !map.has(father.id)) queue.push({ id: father.id, depth: depth + 1, path: [...path, father.id] });
    if (mother && !map.has(mother.id)) queue.push({ id: mother.id, depth: depth + 1, path: [...path, mother.id] });
  }
  return map;
}

function labelBloodKinship(up, down, sex) {
  const isM = sex === 'M';
  const isF = sex === 'F';
  if (up === 0 && down === 0) return 'Self';
  if (down === 0) {
    if (up === 1) return isM ? 'Father' : isF ? 'Mother' : 'Parent';
    if (up === 2) return isM ? 'Grandfather' : isF ? 'Grandmother' : 'Grandparent';
    if (up === 3) return isM ? 'Great-Grandfather' : isF ? 'Great-Grandmother' : 'Great-Grandparent';
    const n = up - 2;
    const suf = n === 2 ? 'nd' : n === 3 ? 'rd' : 'th';
    return `${n}${suf} Great-${isM ? 'Grandfather' : isF ? 'Grandmother' : 'Grandparent'}`;
  }
  if (up === 0) {
    if (down === 1) return isM ? 'Son' : isF ? 'Daughter' : 'Child';
    if (down === 2) return isM ? 'Grandson' : isF ? 'Granddaughter' : 'Grandchild';
    if (down === 3) return isM ? 'Great-Grandson' : isF ? 'Great-Granddaughter' : 'Great-Grandchild';
    const n = down - 2;
    const suf = n === 2 ? 'nd' : n === 3 ? 'rd' : 'th';
    return `${n}${suf} Great-${isM ? 'Grandson' : isF ? 'Granddaughter' : 'Grandchild'}`;
  }
  if (up === 1 && down === 1) return isM ? 'Brother' : isF ? 'Sister' : 'Sibling';
  if (up === 2 && down === 1) return isM ? 'Uncle' : isF ? 'Aunt' : 'Aunt / Uncle';
  if (up === 1 && down === 2) return isM ? 'Nephew' : isF ? 'Niece' : 'Niece / Nephew';
  if (down === 1 && up > 2) {
    const greats = up === 3 ? 'Great-' : `${up - 2}× Great-`;
    return `${greats}${isM ? 'Uncle' : isF ? 'Aunt' : 'Aunt / Uncle'}`;
  }
  if (up === 1 && down > 2) {
    const greats = down === 3 ? 'Great-' : `${down - 2}× Great-`;
    return `${greats}${isM ? 'Nephew' : isF ? 'Niece' : 'Niece / Nephew'}`;
  }
  const degree = Math.min(up, down) - 1;
  const removed = Math.abs(up - down);
  const ord = degree === 1 ? '1st' : degree === 2 ? '2nd' : degree === 3 ? '3rd' : `${degree}th`;
  if (removed === 0) return `${ord} Cousin`;
  const remText = removed === 1 ? 'Once Removed' : removed === 2 ? 'Twice Removed' : `${removed}× Removed`;
  return `${ord} Cousin ${remText}`;
}

function summarizeGeneralPath(path) {
  if (path.length === 2 && path[1].edge === 'Spouse') return 'Spouse / Partner';
  const edges = path.slice(1).map(p => p.edge);
  if (edges.length === 2 && edges[0] === 'Spouse' && (edges[1] === 'Father' || edges[1] === 'Mother')) {
    return edges[1] === 'Father' ? 'Father-in-Law' : 'Mother-in-Law';
  }
  if (edges.length === 2 && edges[0] === 'Child' && edges[1] === 'Spouse') return 'Child-in-Law';
  if (edges.includes('Spouse')) return `Relative by Marriage (${edges.length} steps)`;
  return `Connected Relative (${edges.length} steps)`;
}

/**
 * Computes Ancestral Origins Breakdown by Country & US State for up to maxGen generations.
 */
export function computeAncestralOrigins(tree, rootId, maxGen = 7, maskLiving = false) {
  const countries = new Map();
  const usStates = new Map();
  const seen = new Set();
  let totalAncestors = 0;

  function walk(id, gen) {
    if (!id || seen.has(id) || gen > maxGen) return;
    seen.add(id);
    const p = tree.individuals.get(id);
    if (!p) return;

    if (gen > 0) {
      totalAncestors++;
      const cCode = p.origin.countryCode || 'UNKNOWN';
      const cName = p.origin.countryName || 'Unspecified / Other';
      if (!countries.has(cCode)) countries.set(cCode, { code: cCode, name: cName, count: 0, people: [] });
      const entry = countries.get(cCode);
      entry.count++;
      entry.people.push({ id: p.id, name: displayName(p, maskLiving), gen, place: p.birth?.place || '' });

      if (p.origin.state) {
        if (!usStates.has(p.origin.state)) usStates.set(p.origin.state, { state: p.origin.state, count: 0, people: [] });
        const se = usStates.get(p.origin.state);
        se.count++;
        se.people.push({ id: p.id, name: displayName(p, maskLiving), gen });
      }
    }

    const { father, mother } = getParentPair(p, tree.families, tree.individuals);
    if (father) walk(father.id, gen + 1);
    if (mother) walk(mother.id, gen + 1);
  }

  walk(rootId, 0);

  return {
    totalAncestors,
    countries: Array.from(countries.values()).sort((a, b) => b.count - a.count),
    usStates: Array.from(usStates.values()).sort((a, b) => b.count - a.count),
  };
}
