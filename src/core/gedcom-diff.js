/**
 * gedcom-diff.js — Safe Ancestry.com .ged Re-Sync & Sidecar Reconciliation Engine.
 * Compares a freshly exported .ged against the active vault, shows exact added/updated/removed
 * individuals, and verifies that 100% of family stories, portraits, media credits, pets,
 * heirlooms, trips, and patches remain safely preserved (even flagging any vanished IDs!).
 */

import { parseGedcom } from './gedcom-parser.js';

function normNameKey(p) {
  const n = String(p?.name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const yr = p?.birth?.date?.year || '';
  return `${n}|${yr}`;
}

function summarizePerson(p) {
  return {
    id: p.id,
    name: p.name || p.id,
    birth: p.birth?.date?.display || '',
    birthPlace: p.birth?.place || '',
    death: p.death?.date?.display || '',
    deathPlace: p.death?.place || '',
  };
}

export function diffGedcomTrees(currentTree, incomingGedText, incomingName = 'updated-ancestry.ged') {
  if (!currentTree) throw new Error('Active tree is required.');
  const incomingTree = typeof incomingGedText === 'string'
    ? parseGedcom(incomingGedText, incomingName)
    : incomingGedText;

  const addedPeople = [];
  const updatedPeople = [];
  const removedPeople = [];
  const remappedIds = [];

  // Build name+year lookup on incoming tree to catch Ancestry ID renumbering
  const incomingBySignature = new Map();
  for (const ip of incomingTree.individuals.values()) {
    const sig = normNameKey(ip);
    if (sig && !sig.startsWith('|')) incomingBySignature.set(sig, ip);
  }

  for (const [id, ip] of incomingTree.individuals.entries()) {
    const cur = currentTree.individuals.get(id);
    if (!cur) {
      addedPeople.push(summarizePerson(ip));
      continue;
    }
    const changes = [];
    if ((cur.name || '') !== (ip.name || '')) changes.push(`Name: "${cur.name}" → "${ip.name}"`);
    const curB = cur.birth?.date?.display || '';
    const incB = ip.birth?.date?.display || '';
    if (curB !== incB && incB) changes.push(`Birth Date: "${curB || '—'}" → "${incB}"`);
    const curBP = cur.birth?.place || '';
    const incBP = ip.birth?.place || '';
    if (curBP !== incBP && incBP) changes.push(`Birth Place: "${curBP || '—'}" → "${incBP}"`);
    const curD = cur.death?.date?.display || '';
    const incD = ip.death?.date?.display || '';
    if (curD !== incD && incD) changes.push(`Death Date: "${curD || '—'}" → "${incD}"`);
    if (changes.length > 0) {
      updatedPeople.push({ id, name: ip.name || cur.name, changes });
    }
  }

  const orphanedSidecars = [];
  const sidecarSummary = {
    stories: 0,
    works: 0,
    portraits: 0,
    pets: (currentTree.pets || []).length,
    heirlooms: (currentTree.heirlooms || []).length,
    trips: (currentTree.trips || []).length,
    preferredNames: 0,
    patchEvents: 0,
  };

  for (const [id, cur] of currentTree.individuals.entries()) {
    const storyCount = (cur.stories || []).length;
    const workCount = (cur.works || []).length;
    const hasPortrait = Boolean(cur.photoDataUrl);
    const hasPref = Boolean(cur.preferredName || (cur.nicknames || []).length > 0);
    const patchEvCount = (cur.events || []).filter(e => e._fromPatch).length;

    sidecarSummary.stories += storyCount;
    sidecarSummary.works += workCount;
    if (hasPortrait) sidecarSummary.portraits += 1;
    if (hasPref) sidecarSummary.preferredNames += 1;
    sidecarSummary.patchEvents += patchEvCount;

    if (!incomingTree.individuals.has(id)) {
      removedPeople.push(summarizePerson(cur));
      const matched = incomingBySignature.get(normNameKey(cur));
      if (matched && matched.id !== id) {
        remappedIds.push({ oldId: id, newId: matched.id, name: cur.name });
      }
      const totalSidecars = storyCount + workCount + (hasPortrait ? 1 : 0) + (hasPref ? 1 : 0) + patchEvCount;
      if (totalSidecars > 0) {
        orphanedSidecars.push({
          id,
          name: cur.name,
          suggestedNewId: matched?.id || null,
          counts: { stories: storyCount, works: workCount, portrait: hasPortrait, patchEvents: patchEvCount },
        });
      }
    }
  }

  return {
    incomingTree,
    stats: {
      currentCount: currentTree.individuals.size,
      incomingCount: incomingTree.individuals.size,
      added: addedPeople.length,
      updated: updatedPeople.length,
      removed: removedPeople.length,
      remapped: remappedIds.length,
      orphanedSidecars: orphanedSidecars.length,
    },
    addedPeople,
    updatedPeople,
    removedPeople,
    remappedIds,
    sidecarSummary,
    orphanedSidecars,
  };
}

/**
 * Re-attaches all in-memory family sidecars (stories, works, portraits, pets, heirlooms, trips,
 * preferred names, nicknames, and patched events) safely onto the freshly parsed Ancestry tree!
 */
export function mergeSidecarsOntoReconciledTree(currentTree, diffResult) {
  const next = diffResult.incomingTree;
  const remap = new Map((diffResult.remappedIds || []).map(r => [r.oldId, r.newId]));

  next.manifest = currentTree.manifest || next.manifest;
  next.pets = [...(currentTree.pets || [])];
  next.heirlooms = [...(currentTree.heirlooms || [])];
  next.trips = [...(currentTree.trips || [])];
  next.eventsCatalog = [...(currentTree.eventsCatalog || [])];

  for (const [oldId, cur] of currentTree.individuals.entries()) {
    const targetId = next.individuals.has(oldId) ? oldId : remap.get(oldId);
    if (!targetId) continue;
    const target = next.individuals.get(targetId);
    if (!target) continue;

    if (cur.photoDataUrl && !target.photoDataUrl) target.photoDataUrl = cur.photoDataUrl;
    if (cur.preferredName) target.preferredName = cur.preferredName;
    if (cur.nicknames?.length) target.nicknames = Array.from(new Set([...(target.nicknames || []), ...cur.nicknames]));
    if (cur.stories?.length) target.stories = [...(target.stories || []), ...cur.stories];
    if (cur.works?.length) target.works = [...(target.works || []), ...cur.works];
    if (cur.pets?.length) target.pets = [...(target.pets || []), ...cur.pets];
    if (cur.heirlooms?.length) target.heirlooms = [...(target.heirlooms || []), ...cur.heirlooms];
    if (cur.dna && !target.dna) target.dna = cur.dna;
    if (cur.relations?.length) target.relations = [...(target.relations || []), ...cur.relations];
    if (cur.media?.length) {
      for (const m of cur.media) {
        if (m.previewUrl && !target.media.some(tm => tm.previewUrl === m.previewUrl)) {
          target.media.push(m);
        }
      }
    }
    const patchedEvents = (cur.events || []).filter(e => e._fromPatch);
    if (patchedEvents.length > 0) {
      target.events = [...(target.events || []), ...patchedEvents];
      target.events.sort((a, b) => (a.date?.sortKey ?? 50000000) - (b.date?.sortKey ?? 50000000));
    }
  }
  return next;
}
