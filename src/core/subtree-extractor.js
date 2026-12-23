/**
 * subtree-extractor.js — Hermetic Subtree Carver & New-Vault Pre-Fill Engine.
 * Carves an independent, standards-compliant GEDCOM + sidecar vault bundle starting
 * from ANY person node (`anchorId`), so a family member (e.g. a mother or partner)
 * can start their own private family archive pre-filled with their own lineage
 * WITHOUT carrying over a spouse's separate extended family tree — while letting
 * the creator automatically link both vaults via a personal `same_person` bridge.
 */

import { compileMergedGedcom } from './gedcom-compiler.js';

export const BRANCH_MODES = {
  entire_tree: {
    id: 'entire_tree',
    label: 'Entire Loaded Tree (All Branches & Pets)',
    shortLabel: 'Entire Tree',
    description: 'Includes every person, family, pet, story, portrait, and trip in the selected tree — ideal for hosting a locally imported CSV or GEDCOM tree in your private cloud archive.',
  },
  own_lineage: {
    id: 'own_lineage',
    label: 'Own Lineage (Ancestors & Descendants)',
    shortLabel: 'Ancestors + Descendants',
    description: 'Pre-fills this person, all of their ancestors & side-branch relatives (parents, grandparents, aunts/uncles/cousins), and all of their descendants — cleanly excluding an ex-spouse or partner’s separate family tree.',
  },
  ancestors: {
    id: 'ancestors',
    label: 'Ancestors Only (Roots Upward)',
    shortLabel: 'Ancestors Only',
    description: 'Pre-fills this person and everyone above them in their ancestral tree (great for building a standalone archive for one parent’s side).',
  },
  descendants: {
    id: 'descendants',
    label: 'Descendants Only (Branch Downward)',
    shortLabel: 'Descendants Only',
    description: 'Pre-fills this person, their partner/spouse as a leaf, and all children, grandchildren, and descendants downward.',
  },
  immediate_seed: {
    id: 'immediate_seed',
    label: 'Immediate Family Seed (Fresh Start)',
    shortLabel: 'Immediate Seed',
    description: 'Starts a clean new tree seeded with just this person, their partner/spouse, children, and parents — ready to branch out freely.',
  },
  blank_root: {
    id: 'blank_root',
    label: 'Single Person Starter',
    shortLabel: 'Single Root Only',
    description: 'Starts a completely fresh tree containing only this anchor person so they can build everything from scratch.',
  },
};

function collectAncestors(tree, startId, includeAncestorSiblings = true) {
  const kept = new Set([startId]);
  const ancestorQueue = [startId];
  const visitedAnc = new Set([startId]);

  while (ancestorQueue.length > 0) {
    const pid = ancestorQueue.shift();
    const person = tree.individuals.get(pid);
    if (!person) continue;
    for (const fid of person.famc || []) {
      const fam = tree.families.get(fid);
      if (!fam) continue;
      for (const parId of [fam.husb, fam.wife]) {
        if (parId && tree.individuals.has(parId) && !visitedAnc.has(parId)) {
          visitedAnc.add(parId);
          kept.add(parId);
          ancestorQueue.push(parId);
        }
      }
      if (includeAncestorSiblings) {
        // Include full/half siblings of each ancestor along with their direct descendants (aunts/uncles/cousins on this side)
        for (const sibId of fam.children || []) {
          if (sibId && sibId !== startId && tree.individuals.has(sibId)) {
            kept.add(sibId);
          }
        }
      }
    }
  }

  if (includeAncestorSiblings) {
    // Also bring along spouses & descendants of every collateral relative on the ancestral side (WITHOUT crossing into the anchor's spouse's ancestors!)
    const collateralQueue = Array.from(kept).filter(id => id !== startId && !visitedAnc.has(id));
    const visitedCol = new Set(collateralQueue);
    while (collateralQueue.length > 0) {
      const cid = collateralQueue.shift();
      const cp = tree.individuals.get(cid);
      if (!cp) continue;
      for (const fid of cp.fams || []) {
        const fam = tree.families.get(fid);
        if (!fam) continue;
        const spId = fam.husb === cid ? fam.wife : fam.husb;
        if (spId && tree.individuals.has(spId)) kept.add(spId);
        for (const chId of fam.children || []) {
          if (chId && tree.individuals.has(chId) && !visitedCol.has(chId)) {
            visitedCol.add(chId);
            kept.add(chId);
            collateralQueue.push(chId);
          }
        }
      }
    }
  }

  return kept;
}

function collectDescendants(tree, startId, includeCoParentsAsStubs = true) {
  const kept = new Set([startId]);
  const stubIds = new Set();
  const queue = [startId];
  const visited = new Set([startId]);

  while (queue.length > 0) {
    const pid = queue.shift();
    const person = tree.individuals.get(pid);
    if (!person) continue;
    for (const fid of person.fams || []) {
      const fam = tree.families.get(fid);
      if (!fam) continue;
      const spId = fam.husb === pid ? fam.wife : fam.husb;
      if (spId && tree.individuals.has(spId) && !visited.has(spId)) {
        if (includeCoParentsAsStubs) {
          kept.add(spId);
          stubIds.add(spId);
        }
      }
      for (const chId of fam.children || []) {
        if (chId && tree.individuals.has(chId) && !visited.has(chId)) {
          visited.add(chId);
          kept.add(chId);
          // A blood descendant is never a stub even if also encountered via another path
          stubIds.delete(chId);
          queue.push(chId);
        }
      }
    }
  }

  return { kept, stubIds };
}

/**
 * Computes which person IDs and family IDs belong in a carved subtree for `anchorId`.
 */
export function selectSubtreeIds(tree, anchorId, options = {}) {
  const mode = BRANCH_MODES[options.mode] ? options.mode : 'own_lineage';
  const includeAncestorSiblings = options.includeAncestorSiblings !== false;
  const includeCoParentsAsStubs = options.includeCoParentsAsStubs !== false;

  const keptPeople = new Set();
  const stubPeople = new Set();

  if (mode === 'entire_tree' && tree?.individuals?.size > 0) {
    for (const id of tree.individuals.keys()) keptPeople.add(id);
    const keptFamilies = new Set(tree.families ? tree.families.keys() : []);
    return { keptPeople, stubPeople, keptFamilies, mode };
  }

  if (!tree?.individuals?.has(anchorId)) {
    return { keptPeople, stubPeople, keptFamilies: new Set(), mode };
  }

  keptPeople.add(anchorId);

  if (mode === 'own_lineage') {
    const anc = collectAncestors(tree, anchorId, includeAncestorSiblings);
    for (const id of anc) keptPeople.add(id);
    const { kept: desc, stubIds } = collectDescendants(tree, anchorId, includeCoParentsAsStubs);
    for (const id of desc) keptPeople.add(id);
    for (const id of stubIds) {
      if (!anc.has(id)) stubPeople.add(id);
    }
  } else if (mode === 'ancestors') {
    const anc = collectAncestors(tree, anchorId, includeAncestorSiblings);
    for (const id of anc) keptPeople.add(id);
  } else if (mode === 'descendants') {
    const { kept: desc, stubIds } = collectDescendants(tree, anchorId, includeCoParentsAsStubs);
    for (const id of desc) keptPeople.add(id);
    for (const id of stubIds) stubPeople.add(id);
  } else if (mode === 'immediate_seed') {
    const anchor = tree.individuals.get(anchorId);
    // Parents (as seeds, without climbing further)
    for (const fid of anchor.famc || []) {
      const fam = tree.families.get(fid);
      if (!fam) continue;
      if (fam.husb && tree.individuals.has(fam.husb)) keptPeople.add(fam.husb);
      if (fam.wife && tree.individuals.has(fam.wife)) keptPeople.add(fam.wife);
      if (includeAncestorSiblings) {
        for (const sib of fam.children || []) {
          if (sib && tree.individuals.has(sib)) keptPeople.add(sib);
        }
      }
    }
    // Spouse(s) & children
    for (const fid of anchor.fams || []) {
      const fam = tree.families.get(fid);
      if (!fam) continue;
      const spId = fam.husb === anchorId ? fam.wife : fam.husb;
      if (spId && tree.individuals.has(spId) && includeCoParentsAsStubs) {
        keptPeople.add(spId);
        stubPeople.add(spId);
      }
      for (const chId of fam.children || []) {
        if (chId && tree.individuals.has(chId)) keptPeople.add(chId);
      }
    }
  }

  // Keep only families where at least 2 members (or 1 parent + 1 child) are inside keptPeople,
  // and never keep a stub person's parents-of-origin family (FAMC) that leaks their extended tree!
  const keptFamilies = new Set();
  for (const [fid, fam] of tree.families.entries()) {
    const husbIn = fam.husb && keptPeople.has(fam.husb);
    const wifeIn = fam.wife && keptPeople.has(fam.wife);
    const childrenIn = (fam.children || []).filter(cid => keptPeople.has(cid) && !stubPeople.has(cid));
    const memberCount = (husbIn ? 1 : 0) + (wifeIn ? 1 : 0) + childrenIn.length;
    if (memberCount >= 2) {
      keptFamilies.add(fid);
    }
  }

  return { keptPeople, stubPeople, keptFamilies, mode };
}

/**
 * Fast summary stats for live wizard preview before creating the new vault.
 */
export function previewSubtreeExtraction(tree, anchorId, options = {}) {
  const { keptPeople, stubPeople, keptFamilies, mode } = selectSubtreeIds(tree, anchorId, options);
  let portraits = 0;
  let stories = 0;
  let works = 0;
  for (const pid of keptPeople) {
    const p = tree.individuals.get(pid);
    if (!p) continue;
    if (p.photoDataUrl) portraits++;
    if (!stubPeople.has(pid)) {
      stories += (p.stories || []).length;
      works += (p.works || []).length;
    }
  }
  const pets = (tree.pets || []).filter(pt =>
    Array.isArray(pt.owners) && pt.owners.some(oid => keptPeople.has(oid) && !stubPeople.has(oid))
  ).length;
  const totalInSource = tree?.individuals?.size || 0;
  return {
    mode,
    people: keptPeople.size,
    stubs: stubPeople.size,
    families: keptFamilies.size,
    portraits,
    stories,
    pets,
    works,
    excludedPeople: Math.max(0, totalInSource - keptPeople.size),
  };
}

export function slugifyVaultId(rawTitle, fallback = 'family-archive') {
  return String(rawTitle || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 36) || fallback;
}

/**
 * Builds a complete, self-contained, zero-leakage Vault File Bundle ready to:
 *   1. Open immediately in the browser (`VaultRegistry.addBranchedVault`), OR
 *   2. Push straight to a brand-new private GitHub repo via `POST /api/vaults/create`, OR
 *   3. Download as an offline portable bundle!
 */
export function extractSubtreeVaultBundle(tree, anchorId, options = {}) {
  const effectiveAnchorId = (anchorId && tree?.individuals?.has(anchorId))
    ? anchorId
    : (options.mode === 'entire_tree' ? (tree?.list?.[0]?.id || tree?.individuals?.keys?.()?.next?.()?.value || '') : anchorId);
  if (!tree?.individuals?.has(effectiveAnchorId)) {
    throw new Error(`Anchor person ${anchorId} not found in source tree`);
  }
  const anchor = tree.individuals.get(effectiveAnchorId);
  const { keptPeople, stubPeople, keptFamilies, mode } = selectSubtreeIds(tree, effectiveAnchorId, options);

  const defaultTitle = mode === 'entire_tree'
    ? (tree.meta?.treeName || `${anchor.surname || anchor.given || 'Family'} Family Archive`)
    : `${anchor.surname || anchor.preferredName || anchor.given || 'Family'} Family Archive`;
  const title = String(options.title || defaultTitle).trim() || defaultTitle;
  const vaultId = slugifyVaultId(options.vaultId || title, 'family-archive');
  const admins = Array.isArray(options.admins) && options.admins.length > 0
    ? options.admins.map(s => String(s).trim().toLowerCase()).filter(Boolean)
    : [];
  const invites = Array.isArray(options.invites)
    ? options.invites.filter(i => i?.email)
    : [];

  // Build pruned sub-tree object with zero dangling pointers
  const subIndividuals = new Map();
  const subFamilies = new Map();
  const usedSourceIds = new Set();

  for (const fid of keptFamilies) {
    const orig = tree.families.get(fid);
    if (!orig) continue;
    subFamilies.set(fid, {
      ...orig,
      husb: orig.husb && keptPeople.has(orig.husb) ? orig.husb : null,
      wife: orig.wife && keptPeople.has(orig.wife) ? orig.wife : null,
      children: (orig.children || []).filter(cid => keptPeople.has(cid) && !stubPeople.has(cid)),
      events: orig.events ? [...orig.events] : [],
    });
  }

  const portraitBundle = {};
  const seededPatches = {};
  const seededStories = {};
  const seededWorks = {};
  const seededDna = {};

  for (const pid of keptPeople) {
    const orig = tree.individuals.get(pid);
    if (!orig) continue;
    const isStub = stubPeople.has(pid);

    // For co-parent leaf stubs, keep vital name/birth/death/portrait cleanly, but strip their extended notes/FAMC
    const prunedEvents = isStub
      ? (orig.events || []).filter(ev => ['BIRT', 'DEAT', 'RESI'].includes(ev.tag))
      : (orig.events || []);

    for (const sid of orig.sourceIds || []) usedSourceIds.add(sid);
    for (const ev of prunedEvents) {
      for (const sid of ev.sources || []) usedSourceIds.add(sid);
    }

    const cleanPerson = {
      ...orig,
      famc: isStub ? [] : (orig.famc || []).filter(fid => subFamilies.has(fid)),
      fams: (orig.fams || []).filter(fid => subFamilies.has(fid)),
      events: prunedEvents,
      notes: isStub ? [] : (orig.notes || []),
      stories: [], // Stored cleanly in sidecar JSON instead of duplicating into GEDCOM notes
      works: [],   // Stored cleanly in sidecar JSON
      media: isStub ? [] : (orig.media || []).filter(m => !/\/api\/vaults\//.test(String(m.previewUrl || ''))),
      sourceIds: isStub ? [] : (orig.sourceIds || []),
    };
    subIndividuals.set(pid, cleanPerson);

    if (orig.photoDataUrl && /^data:image\//i.test(orig.photoDataUrl)) {
      portraitBundle[pid] = orig.photoDataUrl;
    }

    if (orig.preferredName || (orig.nicknames && orig.nicknames.length > 0)) {
      seededPatches[pid] = {
        ...(orig.preferredName ? { preferredName: orig.preferredName } : {}),
        ...(orig.nicknames?.length ? { nicknames: [...orig.nicknames] } : {}),
      };
    }

    if (!isStub) {
      if (Array.isArray(orig.stories) && orig.stories.length > 0) {
        seededStories[pid] = orig.stories.map(({ _draft, ...rest }) => rest);
      }
      if (Array.isArray(orig.works) && orig.works.length > 0) {
        seededWorks[pid] = orig.works.map(({ _draft, documentUrl, ...rest }) => rest);
      }
      if (orig.dna && typeof orig.dna === 'object') {
        seededDna[pid] = orig.dna;
      }
    }
  }

  const subSources = new Map();
  for (const sid of usedSourceIds) {
    if (tree.sources?.has(sid)) subSources.set(sid, tree.sources.get(sid));
  }

  const seededPets = (tree.pets || [])
    .filter(pt => Array.isArray(pt.owners) && pt.owners.some(oid => keptPeople.has(oid) && !stubPeople.has(oid)))
    .map(({ _draft, photoUrl, ...rest }) => ({
      ...rest,
      owners: rest.owners.filter(oid => keptPeople.has(oid)),
    }));

  const seededRelations = (tree.individuals ? Array.from(subIndividuals.values()) : [])
    .flatMap(p => (p.relations || [])
      .filter(r => keptPeople.has(r.targetId) && !stubPeople.has(p.id) && !stubPeople.has(r.targetId))
      .map(r => ({ from: p.id, to: r.targetId, type: r.type, label: r.label, bidirectional: false }))
    );

  const subTreeForCompile = {
    meta: {
      vaultId,
      treeName: title,
      fileName: 'tree.ged',
      isDemo: false,
    },
    individuals: subIndividuals,
    families: subFamilies,
    sources: subSources,
    manifest: { files: { portraits: {} } },
  };

  const gedcom = compileMergedGedcom(subTreeForCompile, {});

  const filesObj = {
    gedcom: 'tree.ged',
    patches: [],
    stories: [],
    pets: [],
    works: [],
    heirlooms: [],
    dna: [],
    relations: [],
    trips: [],
    events: [],
    portraits: {},
  };

  const repoFiles = [];
  repoFiles.push({ path: 'tree.ged', contentUtf8: gedcom });

  if (Object.keys(portraitBundle).length > 0) {
    filesObj.portraitBundle = 'media/portraits-bundle.json';
    repoFiles.push({ path: 'media/portraits-bundle.json', contentUtf8: JSON.stringify(portraitBundle, null, 2) + '\n' });
  }
  if (Object.keys(seededPatches).length > 0) {
    filesObj.patches.push('patches/seeded-names.json');
    repoFiles.push({ path: 'patches/seeded-names.json', contentUtf8: JSON.stringify(seededPatches, null, 2) + '\n' });
  }
  if (Object.keys(seededStories).length > 0) {
    filesObj.stories.push('stories/seeded-stories.json');
    repoFiles.push({ path: 'stories/seeded-stories.json', contentUtf8: JSON.stringify(seededStories, null, 2) + '\n' });
  }
  if (seededPets.length > 0) {
    filesObj.pets.push('pets/seeded-pets.json');
    repoFiles.push({ path: 'pets/seeded-pets.json', contentUtf8: JSON.stringify(seededPets, null, 2) + '\n' });
  }
  if (Object.keys(seededWorks).length > 0) {
    filesObj.works.push('works/seeded-works.json');
    repoFiles.push({ path: 'works/seeded-works.json', contentUtf8: JSON.stringify(seededWorks, null, 2) + '\n' });
  }
  if (Object.keys(seededDna).length > 0) {
    filesObj.dna.push('dna/seeded-dna.json');
    repoFiles.push({ path: 'dna/seeded-dna.json', contentUtf8: JSON.stringify(seededDna, null, 2) + '\n' });
  }
  if (seededRelations.length > 0) {
    filesObj.relations.push('relations/seeded-relations.json');
    repoFiles.push({ path: 'relations/seeded-relations.json', contentUtf8: JSON.stringify(seededRelations, null, 2) + '\n' });
  }
  const seededTrips = mode === 'entire_tree' && Array.isArray(tree.trips) && tree.trips.length > 0
    ? tree.trips
    : [];
  if (seededTrips.length > 0) {
    filesObj.trips.push('trips/seeded-trips.json');
    repoFiles.push({ path: 'trips/seeded-trips.json', contentUtf8: JSON.stringify(seededTrips, null, 2) + '\n' });
  }

  const manifest = {
    schema: 'family-tree-studio.vault.v1',
    vaultId,
    title,
    defaultRootId: effectiveAnchorId,
    defaultTheme: options.defaultTheme || 'parchment',
    crestPack: options.crestPack || 'classic',
    access: {
      admins,
      invitedContributors: invites.map(i => i.email),
      defaultMemberRole: 'contributor',
      requirePrApproval: true,
    },
    modules: {
      pets: true,
      ancestryLinks: true,
      mapsAndStreetView: true,
      veteransRoll: true,
      groupTimeline: true,
      timeMachine: true,
      trips: true,
      works: true,
      heirlooms: true,
      dnaSummary: true,
      ...(options.modules || {}),
    },
    createdAt: new Date().toISOString(),
    baselineStats: {
      people: subIndividuals.size,
      families: subFamilies.size,
    },
    files: filesObj,
  };

  repoFiles.unshift({ path: 'tree.manifest.json', contentUtf8: JSON.stringify(manifest, null, 2) + '\n' });
  repoFiles.push({
    path: 'README.md',
    contentUtf8: `# ${title}\n\nPrivate hermetic family archive powered by **Family Tree Studio**.\n\n- **People:** ${subIndividuals.size}\n- **Families:** ${subFamilies.size}\n- **Root Person:** \`${effectiveAnchorId}\`\n- **Created:** ${new Date().toISOString().slice(0, 10)}\n\nAll family contributions are stored as merge-safe sidecars (\`patches/\`, \`stories/\`, \`pets/\`, \`works/\`, \`media/\`) and reviewed via Pull Requests.\n`,
  });

  const sourceVaultId = options.sourceVaultId || tree.meta?.vaultId || 'local';
  const suggestedBridge = sourceVaultId !== 'shire-demo' ? {
    left: `${sourceVaultId}:${effectiveAnchorId}`,
    right: `${vaultId}:${effectiveAnchorId}`,
    type: 'same_person',
  } : null;

  return {
    vaultId,
    title,
    anchorId: effectiveAnchorId,
    mode,
    manifest,
    gedcom,
    sidecars: {
      patches: seededPatches,
      stories: seededStories,
      pets: seededPets,
      works: seededWorks,
      dna: seededDna,
      relations: seededRelations,
      trips: seededTrips,
      portraits: portraitBundle,
    },
    repoFiles,
    suggestedBridge,
    stats: {
      people: subIndividuals.size,
      stubs: stubPeople.size,
      families: subFamilies.size,
      portraits: Object.keys(portraitBundle).length,
      stories: Object.values(seededStories).reduce((a, b) => a + b.length, 0),
      pets: seededPets.length,
      works: Object.values(seededWorks).reduce((a, b) => a + b.length, 0),
    },
  };
}

/**
 * Generates a clean 1-person standards-compliant GEDCOM starter tree so users can start a
 * completely blank tree without pre-filling from any loaded demo or archive.
 */
export function createBlankStarterGedcom({
  title = 'My Family Tree',
  rootName = 'First Relative',
  sex = 'U',
  birthDate = '',
  birthPlace = '',
} = {}) {
  const cleanFull = String(rootName || '').trim() || 'First Relative';
  const parts = cleanFull.split(/\s+/);
  const given = parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0];
  const surname = parts.length > 1 ? parts[parts.length - 1] : '';
  const gedName = surname ? `${given} /${surname}/` : given;
  const lines = [
    '0 HEAD',
    '1 SOUR Family Tree Studio',
    `2 _TREE ${String(title || 'My Family Tree').replace(/\r?\n/g, ' ')}`,
    '1 GEDC',
    '2 VERS 5.5.1',
    '2 FORM LINEAGE-LINKED',
    '1 CHAR UTF-8',
    '0 @I1@ INDI',
    `1 NAME ${gedName}`,
    `2 GIVN ${given}`,
  ];
  if (surname) lines.push(`2 SURN ${surname}`);
  if (sex === 'M' || sex === 'F' || sex === 'X') lines.push(`1 SEX ${sex}`);
  if (birthDate || birthPlace) {
    lines.push('1 BIRT');
    if (birthDate) lines.push(`2 DATE ${birthDate}`);
    if (birthPlace) lines.push(`2 PLAC ${birthPlace}`);
  }
  lines.push('0 TRLR');
  return lines.join('\n') + '\n';
}

