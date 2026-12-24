/**
 * kinship-path.js — Always-On "How I'm Related" Relationship Engine & Tree Path Highlighter.
 * Finds the shortest kinship path between an anchor person ("Me") and any target individual,
 * returning both a natural English label ("Your 1st cousin once removed", "Your spouse's sister")
 * and the exact chain of person IDs so the chart can glow along the connecting lineage!
 */

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function greatPrefix(steps) {
  if (steps <= 1) return '';
  if (steps === 2) return 'grand';
  if (steps === 3) return 'great-grand';
  return `${ordinal(steps - 2)} great-grand`;
}

function gendered(sex, male, female, neutral) {
  if (sex === 'M') return male;
  if (sex === 'F') return female;
  return neutral;
}

/**
 * Computes shortest kinship path via BFS across parent, child, and spouse edges.
 * Returns { found, pathIds, steps, label, shortBadge, hops }
 */
export function computeKinshipPath(tree, fromId, toId, maxHops = 14) {
  if (!tree || !fromId || !toId) return { found: false, pathIds: [], steps: [], label: '', shortBadge: '' };
  if (fromId === toId) {
    return { found: true, pathIds: [fromId], steps: [], label: 'This is you', shortBadge: 'You' };
  }
  if (!tree.individuals.has(fromId) || !tree.individuals.has(toId)) {
    return { found: false, pathIds: [], steps: [], label: '', shortBadge: '' };
  }

  const getNeighbors = (pid) => {
    const p = tree.individuals.get(pid);
    if (!p) return [];
    const out = [];
    for (const fid of p.famc || []) {
      const fam = tree.families.get(fid);
      if (!fam) continue;
      if (fam.husb && fam.husb !== pid) out.push({ id: fam.husb, edge: 'parent' });
      if (fam.wife && fam.wife !== pid) out.push({ id: fam.wife, edge: 'parent' });
    }
    for (const fid of p.fams || []) {
      const fam = tree.families.get(fid);
      if (!fam) continue;
      if (fam.husb && fam.husb !== pid) out.push({ id: fam.husb, edge: 'spouse' });
      if (fam.wife && fam.wife !== pid) out.push({ id: fam.wife, edge: 'spouse' });
      for (const cid of fam.children || []) {
        if (cid !== pid) out.push({ id: cid, edge: 'child' });
      }
    }
    return out;
  };

  const visited = new Set([fromId]);
  const parentMap = new Map();
  const queue = [{ id: fromId, depth: 0 }];
  let found = false;

  while (queue.length > 0) {
    const cur = queue.shift();
    if (cur.depth >= maxHops) continue;
    for (const nb of getNeighbors(cur.id)) {
      if (visited.has(nb.id)) continue;
      visited.add(nb.id);
      parentMap.set(nb.id, { prev: cur.id, edge: nb.edge });
      if (nb.id === toId) {
        found = true;
        break;
      }
      queue.push({ id: nb.id, depth: cur.depth + 1 });
    }
    if (found) break;
  }

  if (!found) return { found: false, pathIds: [], steps: [], label: '', shortBadge: '' };

  const pathIds = [];
  const edges = [];
  let cursor = toId;
  while (cursor && cursor !== fromId) {
    pathIds.push(cursor);
    const info = parentMap.get(cursor);
    edges.push(info.edge);
    cursor = info.prev;
  }
  pathIds.push(fromId);
  pathIds.reverse();
  edges.reverse();

  const target = tree.individuals.get(toId);
  const label = describeKinshipEdges(edges, target?.sex || 'U');
  const shortBadge = label.replace(/^Your\s+/i, '');
  const steps = pathIds.map((pid, idx) => ({
    id: pid,
    name: tree.individuals.get(pid)?.preferredName || tree.individuals.get(pid)?.name || pid,
    edgeFromPrev: idx === 0 ? null : edges[idx - 1],
  }));

  return { found: true, pathIds, edges, steps, label, shortBadge, hops: edges.length };
}

export function describeBloodKinship(up, down, targetSex = 'U') {
  if (up === 0 && down === 0) return 'This is you';
  if (down === 0) {
    if (up === 1) return `Your ${gendered(targetSex, 'father', 'mother', 'parent')}`;
    return `Your ${greatPrefix(up)}${gendered(targetSex, 'father', 'mother', 'parent')}`;
  }
  if (up === 0) {
    if (down === 1) return `Your ${gendered(targetSex, 'son', 'daughter', 'child')}`;
    return `Your ${greatPrefix(down)}${gendered(targetSex, 'son', 'daughter', 'child')}`;
  }
  if (up === 1 && down === 1) {
    return `Your ${gendered(targetSex, 'brother', 'sister', 'sibling')}`;
  }
  if (down === 1 && up >= 2) {
    const pre = up === 2 ? '' : (up === 3 ? 'great-' : `${ordinal(up - 2)} great-`);
    return `Your ${pre}${gendered(targetSex, 'uncle', 'aunt', 'aunt/uncle')}`;
  }
  if (up === 1 && down >= 2) {
    const pre = down === 2 ? '' : (down === 3 ? 'great-' : `${ordinal(down - 2)} great-`);
    return `Your ${pre}${gendered(targetSex, 'nephew', 'niece', 'niece/nephew')}`;
  }
  const degree = Math.min(up, down) - 1;
  const removed = Math.abs(up - down);
  const removedStr = removed === 0 ? '' : (removed === 1 ? ' once removed' : (removed === 2 ? ' twice removed' : ` ${removed}× removed`));
  return `Your ${ordinal(degree)} cousin${removedStr}`;
}

function describeKinshipEdges(edges, targetSex = 'U') {
  if (!edges.length) return 'This is you';
  // Pure blood path (only up 'parent' followed by down 'child')
  const firstChild = edges.indexOf('child');
  const hasSpouse = edges.includes('spouse');
  if (!hasSpouse) {
    const upPart = firstChild === -1 ? edges : edges.slice(0, firstChild);
    const downPart = firstChild === -1 ? [] : edges.slice(firstChild);
    if (upPart.every(e => e === 'parent') && downPart.every(e => e === 'child')) {
      return describeBloodKinship(upPart.length, downPart.length, targetSex);
    }
  }
  // Single direct spouse
  if (edges.length === 1 && edges[0] === 'spouse') {
    return `Your ${gendered(targetSex, 'husband', 'wife', 'spouse / partner')}`;
  }
  // Single-spouse blended / in-law / step-family paths
  if (edges.filter(e => e === 'spouse').length === 1) {
    if (edges[edges.length - 1] === 'spouse') {
      const inner = edges.slice(0, -1);
      if (inner.length === 1 && inner[0] === 'parent') {
        return `Your ${gendered(targetSex, 'step-father', 'step-mother', 'step-parent')}`;
      }
      const innerDesc = describeKinshipEdges(inner, 'U').replace(/^Your\s+/i, '');
      if (inner.length === 2 && inner[0] === 'parent' && inner[1] === 'child') {
        return `Your ${gendered(targetSex, 'brother-in-law', 'sister-in-law', 'sibling-in-law')}`;
      }
      if (inner.length === 1 && inner[0] === 'child') {
        return `Your ${gendered(targetSex, 'son-in-law', 'daughter-in-law', 'child-in-law')}`;
      }
      return `Your ${innerDesc}’s ${gendered(targetSex, 'husband', 'wife', 'spouse')}`;
    }
    if (edges[0] === 'spouse') {
      const rest = edges.slice(1);
      if (rest.length === 1 && rest[0] === 'child') {
        return `Your ${gendered(targetSex, 'step-son', 'step-daughter', 'step-child')}`;
      }
      if (rest.length === 2 && rest[0] === 'child' && rest[1] === 'child') {
        return `Your ${gendered(targetSex, 'step-grandson', 'step-granddaughter', 'step-grandchild')}`;
      }
      if (rest.length === 1 && rest[0] === 'parent') {
        return `Your ${gendered(targetSex, 'father-in-law', 'mother-in-law', 'parent-in-law')}`;
      }
      if (rest.length === 2 && rest[0] === 'parent' && rest[1] === 'child') {
        return `Your ${gendered(targetSex, 'brother-in-law', 'sister-in-law', 'sibling-in-law')}`;
      }
      const restDesc = describeKinshipEdges(rest, targetSex).replace(/^Your\s+/i, '');
      return `Your spouse’s ${restDesc}`;
    }
    if (edges.length === 3 && edges[0] === 'parent' && edges[1] === 'spouse' && edges[2] === 'child') {
      return `Your ${gendered(targetSex, 'step-brother', 'step-sister', 'step-sibling')}`;
    }
    if (edges.length === 4 && edges[0] === 'parent' && edges[1] === 'spouse' && edges[2] === 'child' && edges[3] === 'child') {
      return `Your ${gendered(targetSex, 'step-nephew', 'step-niece', 'step-nibling')}`;
    }
    if (edges.length === 5 && edges[0] === 'parent' && edges[1] === 'parent' && edges[2] === 'child' && edges[3] === 'spouse' && edges[4] === 'child') {
      return 'Your step-cousin';
    }
  }
  return `Connected in ${edges.length} steps (in-law / extended family)`;
}

/**
 * Computes human-readable chronological overlap between an anchor person ("You")
 * and another relative (e.g., "Overlapped your life by 14 yrs", "Passed 9 yrs before you were born").
 * Works for both real-world calendars and fictional historical eras (e.g., Shire Third Age).
 */
export function computeLifeOverlap(anchorPerson, targetPerson, { currentYear = new Date().getFullYear(), maskLiving = false } = {}) {
  if (!anchorPerson || !targetPerson) {
    return { status: 'unknown', overlapYears: 0, gapYears: 0, label: '', shortLabel: '' };
  }
  if (anchorPerson.id === targetPerson.id) {
    return { status: 'same', overlapYears: 0, gapYears: 0, label: '', shortLabel: '' };
  }
  if (maskLiving && targetPerson.isLiving) {
    return { status: 'masked', overlapYears: 0, gapYears: 0, label: 'Living relative', shortLabel: 'Living' };
  }

  const aStart = Number.isFinite(anchorPerson.birth?.date?.year)
    ? anchorPerson.birth.date.year
    : (Number.isFinite(anchorPerson.birthYear) ? anchorPerson.birthYear : null);
  const tStart = Number.isFinite(targetPerson.birth?.date?.year)
    ? targetPerson.birth.date.year
    : (Number.isFinite(targetPerson.birthYear) ? targetPerson.birthYear : null);
  if (aStart == null || tStart == null) {
    return { status: 'unknown', overlapYears: 0, gapYears: 0, label: '', shortLabel: '' };
  }

  const aDeath = Number.isFinite(anchorPerson.death?.date?.year)
    ? anchorPerson.death.date.year
    : (Number.isFinite(anchorPerson.deathYear) ? anchorPerson.deathYear : null);
  const tDeath = Number.isFinite(targetPerson.death?.date?.year)
    ? targetPerson.death.date.year
    : (Number.isFinite(targetPerson.deathYear) ? targetPerson.deathYear : null);

  // Detect fictional medieval/Shire calendar (< 1600) so we don't project living span to 2026
  const refYear = (aStart < 1600 && tStart < 1600)
    ? Math.max(aStart + 70, tStart + 70, aDeath || 0, tDeath || 0)
    : currentYear;

  const aEnd = aDeath != null
    ? aDeath
    : (anchorPerson.isLiving ? refYear : Math.min(refYear, aStart + 82));
  const tEnd = tDeath != null
    ? tDeath
    : (targetPerson.isLiving ? refYear : Math.min(refYear, tStart + 82));

  const bothLiving = Boolean(anchorPerson.isLiving && targetPerson.isLiving && aDeath == null && tDeath == null);
  const overlapStart = Math.max(aStart, tStart);
  const overlapEnd = Math.min(aEnd, tEnd);

  if (overlapEnd >= overlapStart) {
    const yrs = Math.max(1, overlapEnd - overlapStart);
    if (bothLiving && refYear === currentYear) {
      return {
        status: 'overlap',
        overlapYears: yrs,
        gapYears: 0,
        label: `Alive together · ${yrs} yr${yrs === 1 ? '' : 's'}`,
        shortLabel: `${yrs}y together`,
      };
    }
    return {
      status: 'overlap',
      overlapYears: yrs,
      gapYears: 0,
      label: `Overlapped your life by ${yrs} yr${yrs === 1 ? '' : 's'}`,
      shortLabel: `${yrs}y overlap`,
    };
  }

  if (tEnd < aStart) {
    const gap = aStart - tEnd;
    return {
      status: 'before',
      overlapYears: 0,
      gapYears: gap,
      label: `Passed ${gap} yr${gap === 1 ? '' : 's'} before you were born`,
      shortLabel: `${gap}y before`,
    };
  }

  const gap = tStart - aEnd;
  return {
    status: 'after',
    overlapYears: 0,
    gapYears: gap,
    label: `Born ${gap} yr${gap === 1 ? '' : 's'} after`,
    shortLabel: `${gap}y after`,
  };
}

