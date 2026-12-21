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
  // Spouse of a blood relative (e.g. parent->child->spouse = brother/sister-in-law; up+down+spouse = cousin's spouse)
  if (edges.filter(e => e === 'spouse').length === 1) {
    if (edges[edges.length - 1] === 'spouse') {
      const inner = edges.slice(0, -1);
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
      if (rest.length === 1 && rest[0] === 'parent') {
        return `Your ${gendered(targetSex, 'father-in-law', 'mother-in-law', 'parent-in-law')}`;
      }
      if (rest.length === 2 && rest[0] === 'parent' && rest[1] === 'child') {
        return `Your ${gendered(targetSex, 'brother-in-law', 'sister-in-law', 'sibling-in-law')}`;
      }
      const restDesc = describeKinshipEdges(rest, targetSex).replace(/^Your\s+/i, '');
      return `Your spouse’s ${restDesc}`;
    }
  }
  return `Connected in ${edges.length} steps (in-law / extended family)`;
}
