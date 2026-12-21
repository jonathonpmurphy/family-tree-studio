/**
 * vault-merger.js — Sidecar Merger & Client-Side Federated Vault Stitcher.
 * 1) applyVaultSidecars(tree, sidecars): merges stories/, patches/, pets/, works/,
 *    heirlooms/, dna/, relations/, and trips/ cleanly onto a parsed GEDCOM graph.
 * 2) federateVaults(trees, bridges): stitches multiple private/personal vaults in
 *    client RAM via `same_person` bridges WITHOUT mutating any source vault (zero leakage!).
 */

import { parseGedcomDate, normalizeNicknameList, rebuildPersonSearch } from './gedcom-parser.js';

export function applyVaultSidecars(tree, sidecars = {}) {
  if (!tree || !sidecars) return tree;
  if (sidecars.manifest) tree.manifest = sidecars.manifest;

  // 1. Structured patches (preferred names, nicknames, extra events, field overrides)
  const patches = sidecars.patches || {};
  for (const [pid, patch] of Object.entries(patches)) {
    const person = tree.individuals.get(pid);
    if (!person || !patch || typeof patch !== 'object') continue;
    let touchedIdentity = false;
    if (typeof patch.preferredName === 'string') {
      person.preferredName = patch.preferredName.trim();
      touchedIdentity = true;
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
        person.events.push(added);
        if (added.cause && (added.tag === 'DEAT' || added.tag === 'CAUS')) {
          person.causeOfDeath = added.cause;
          if (person.death && !person.death.cause) person.death.cause = added.cause;
        }
        // A verified recent residence patch on someone with no death/burial confirms they are living
        const evLatestYr = added.date?.endYear ?? added.date?.year ?? null;
        if ((added.tag === 'RESI' || added.tag === 'ADDR') && evLatestYr && evLatestYr >= curYr - 10 && !person.death && !person.burial) {
          person.isLiving = true;
        }
      }
      person.events.sort((a, b) => (a.date?.sortKey ?? 50000000) - (b.date?.sortKey ?? 50000000));
    }
    if (touchedIdentity) {
      rebuildPersonSearch(person);
    }
  }

  // 2. Stories & Memories
  const stories = sidecars.stories || {};
  for (const [pid, list] of Object.entries(stories)) {
    const person = tree.individuals.get(pid);
    if (!person || !Array.isArray(list)) continue;
    person.stories = [...(person.stories || []), ...list];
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

  // 6. DNA Summary (ethnicity estimates, haplogroups, verified cM badges — NEVER raw SNP files!)
  const dna = sidecars.dna || {};
  for (const [pid, summary] of Object.entries(dna)) {
    const person = tree.individuals.get(pid);
    if (person) person.dna = summary;
  }

  // 7. Custom Typed Relations (Friends, Godparents, Mentors, Chosen Family)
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

  // 8. Portraits (inline thumbnail data-URLs or local media links)
  const portraits = sidecars.portraits || {};
  for (const [pid, dataUrl] of Object.entries(portraits)) {
    const person = tree.individuals.get(pid);
    if (person && dataUrl && !person.photoDataUrl) {
      person.photoDataUrl = dataUrl;
    }
  }

  // 8b. Vault Gallery & Document Scans sidecar (e.g. from `provision-vault.py --media-dir --include-docs`)
  const gallery = sidecars.gallery || {};
  for (const [pid, items] of Object.entries(gallery)) {
    const person = tree.individuals.get(pid);
    if (!person || !Array.isArray(items)) continue;
    if (!Array.isArray(person.media)) person.media = [];
    for (const item of items) {
      const url = item.previewUrl || item.url || item.path;
      if (!url) continue;
      // Enrich matching existing OBJE entry if present, otherwise append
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
        });
      }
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

/**
 * Hermetic client-side graph union across multiple vaults using personal workspace Bridge Links.
 * Returns a fresh unified graph keyed by namespaced `uid` (`vaultId:nodeId`) without mutating inputs!
 */
export function federateVaults(trees, bridges = []) {
  if (!trees || trees.length === 0) return null;

  // Build union-find canonical alias map for `same_person` bridges
  const aliasMap = new Map();
  const resolveAlias = (uid) => {
    let cur = uid;
    const seen = new Set();
    while (aliasMap.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = aliasMap.get(cur);
    }
    return cur;
  };

  for (const br of bridges) {
    if ((br.type || 'same_person') === 'same_person' && br.left && br.right) {
      const target = resolveAlias(br.left);
      const source = resolveAlias(br.right);
      if (target !== source) aliasMap.set(source, target);
    }
  }

  const individuals = new Map();
  const families = new Map();
  const sources = new Map();
  const media = new Map();
  const trips = [];
  const pets = [];
  const heirlooms = [];
  const vaultIds = [];

  for (const t of trees) {
    if (!t) continue;
    vaultIds.push(t.vaultId);
    for (const [sid, s] of t.sources.entries()) {
      sources.set(`${t.vaultId}:${sid}`, { ...s, id: `${t.vaultId}:${sid}` });
    }
    for (const [mid, m] of t.media.entries()) {
      media.set(`${t.vaultId}:${mid}`, { ...m, id: `${t.vaultId}:${mid}` });
    }
    for (const tr of t.trips || []) trips.push({ ...tr, vaultId: t.vaultId });
    for (const pt of t.pets || []) pets.push({ ...pt, vaultId: t.vaultId });
    for (const hl of t.heirlooms || []) heirlooms.push({ ...hl, vaultId: t.vaultId });

    // Clone & namespace families with alias-remapped members
    for (const fam of t.families.values()) {
      const fUid = `${t.vaultId}:${fam.id}`;
      families.set(fUid, {
        ...fam,
        id: fUid,
        uid: fUid,
        husb: fam.husb ? resolveAlias(`${t.vaultId}:${fam.husb}`) : null,
        wife: fam.wife ? resolveAlias(`${t.vaultId}:${fam.wife}`) : null,
        children: (fam.children || []).map(c => resolveAlias(`${t.vaultId}:${c}`)),
        events: [...(fam.events || [])],
      });
    }

    // Clone & merge bridged individuals in RAM
    for (const p of t.individuals.values()) {
      const rawUid = `${t.vaultId}:${p.id}`;
      const canonUid = resolveAlias(rawUid);
      const mappedFamc = (p.famc || []).map(f => `${t.vaultId}:${f}`);
      const mappedFams = (p.fams || []).map(f => `${t.vaultId}:${f}`);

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
          events: [...(p.events || [])],
          notes: [...(p.notes || [])],
          stories: [...(p.stories || [])],
          media: [...(p.media || [])],
          pets: [...(p.pets || [])],
          works: [...(p.works || [])],
          heirlooms: [...(p.heirlooms || [])],
          relations: (p.relations || []).map(r => ({ ...r, targetId: resolveAlias(`${t.vaultId}:${r.targetId}`) })),
          sourceIds: new Set(Array.from(p.sourceIds || []).map(sid => `${t.vaultId}:${sid}`)),
        };
        rebuildPersonSearch(cloned);
        individuals.set(canonUid, cloned);
      } else {
        const existing = individuals.get(canonUid);
        if (!existing.sourceVaults.includes(t.vaultId)) existing.sourceVaults.push(t.vaultId);
        for (const f of mappedFamc) if (!existing.famc.includes(f)) existing.famc.push(f);
        for (const f of mappedFams) if (!existing.fams.includes(f)) existing.fams.push(f);
        if (!existing.preferredName && p.preferredName) existing.preferredName = p.preferredName;
        if (p.nicknames?.length) existing.nicknames = normalizeNicknameList([...existing.nicknames, ...p.nicknames]);
        if (p.altNames?.length) existing.altNames = normalizeNicknameList([...existing.altNames, ...p.altNames]);
        existing.stories = [...existing.stories, ...(p.stories || [])];
        existing.notes = [...existing.notes, ...(p.notes || [])];
        existing.pets = [...existing.pets, ...(p.pets || [])];
        existing.works = [...existing.works, ...(p.works || [])];
        existing.heirlooms = [...existing.heirlooms, ...(p.heirlooms || [])];
        if (!existing.photoDataUrl && p.photoDataUrl) existing.photoDataUrl = p.photoDataUrl;
        if (!existing.dna && p.dna) existing.dna = p.dna;
        rebuildPersonSearch(existing);
      }
    }
  }

  const list = Array.from(individuals.values());
  const primary = trees[0];
  const defaultRootId = primary?.defaultRootId ? resolveAlias(`${primary.vaultId}:${primary.defaultRootId}`) : (list[0]?.id || null);

  return {
    vaultId: 'federated',
    vaultIds,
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
