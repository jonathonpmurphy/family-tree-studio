/**
 * vault-loader.js — Unified Manifest-Driven Vault Loader.
 * Loads ANY Family Tree Studio vault (the public Shire demo in ./vaults/shire-demo,
 * a standalone public GitHub vault repository, a local static vault, or an authenticated
 * private GitHub family archive via Cloud Run proxy in M3) through one identical code path:
 *   tree.manifest.json -> tree.ged -> sidecar JSONs -> media/portraits/* -> parseGedcom + applyVaultSidecars
 */

import { parseGedcom } from '../core/gedcom-parser.js';
import { applyVaultSidecars } from '../core/vault-merger.js';

export function normalizeVaultBaseUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';

  // Convenience: convert https://github.com/owner/repo[/tree/branch[/subpath]] -> raw.githubusercontent.com
  const ghMatch = trimmed.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?(?:\/tree\/([^/]+)(?:\/(.*))?)?$/i);
  if (ghMatch) {
    const [, owner, repo, branch = 'main', subpath = ''] = ghMatch;
    return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}${subpath ? '/' + subpath.replace(/\/+$/, '') : ''}`;
  }
  return trimmed;
}

function joinUrl(base, relPath) {
  if (/^(https?:|data:|blob:|\/)/i.test(relPath)) return relPath;
  return `${base.replace(/\/+$/, '')}/${relPath.replace(/^\/+/, '')}`;
}

function arrayBufferToBase64(buffer) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(buffer).toString('base64');
  }
  const bytes = new Uint8Array(buffer);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function guessImageMime(pathStr, headerMime = '') {
  if (headerMime && headerMime.startsWith('image/')) return headerMime.split(';')[0];
  const lower = String(pathStr || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  return 'image/jpeg';
}

async function fetchText(fetcher, url) {
  const res = await fetcher(url);
  if (!res || !res.ok) {
    let detail = '';
    try {
      const ct = res?.headers?.get?.('content-type') || '';
      if (ct.includes('application/json') && typeof res.json === 'function') {
        const j = await res.json();
        if (j?.error) detail = String(j.error);
      }
    } catch {}
    throw new Error(detail || `Failed to fetch ${url} (${res?.status ?? 'network error'})`);
  }
  return res.text();
}

async function fetchJsonOptional(fetcher, url) {
  try {
    const res = await fetcher(url);
    if (!res || !res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function mergeRecordMap(target, incoming) {
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return;
  for (const [k, v] of Object.entries(incoming)) {
    if (Array.isArray(v)) {
      target[k] = [...(target[k] || []), ...v];
    } else if (v && typeof v === 'object') {
      if (target[k]) {
        const mergedNicks = [
          ...(Array.isArray(target[k].nicknames) ? target[k].nicknames : []),
          ...(Array.isArray(v.nicknames) ? v.nicknames : []),
        ];
        target[k] = {
          ...target[k],
          ...v,
          events: [...(target[k].events || []), ...(v.events || [])],
          ...(mergedNicks.length > 0 ? { nicknames: Array.from(new Set(mergedNicks)) } : {}),
        };
      } else {
        target[k] = v;
      }
    }
  }
}

export function loadVaultFromBundle(bundle, sourceUrl = '') {
  const manifest = bundle?.manifest || {};
  const vaultId = manifest.vaultId || 'vault';
  const title = manifest.title || vaultId;
  const tree = parseGedcom(bundle.gedcom || '', title, { vaultId });
  tree.meta.isDemo = Boolean(manifest.isDemo);
  if (manifest.defaultRootId && tree.individuals.has(manifest.defaultRootId)) {
    tree.defaultRootId = manifest.defaultRootId;
  }
  applyVaultSidecars(tree, { manifest, ...(bundle.sidecars || {}) });
  if (sourceUrl) {
    const cleanBase = normalizeVaultBaseUrl(sourceUrl);
    for (const pt of tree.pets || []) {
      if (pt && pt.photoPath && !pt.photoUrl && !pt.photoDataUrl) {
        pt.photoUrl = joinUrl(cleanBase, pt.photoPath);
      }
    }
    for (const tr of tree.trips || []) {
      if (tr?.keystonePhoto?.path && !tr.keystonePhoto.photoUrl && !tr.keystonePhoto.previewUrl) {
        const resolvedKeystone = joinUrl(cleanBase, tr.keystonePhoto.path);
        tr.keystonePhoto.photoUrl = resolvedKeystone;
        tr.keystonePhoto.previewUrl = resolvedKeystone;
      }
      for (const st of tr?.stops || []) {
        for (const ph of st?.photos || []) {
          if (ph?.path && !ph.photoUrl && !ph.previewUrl) {
            const resolved = joinUrl(cleanBase, ph.path);
            ph.photoUrl = resolved;
            ph.previewUrl = resolved;
          }
        }
      }
    }
  }

  const faviconDataUrl = bundle?.faviconDataUrl || manifest.faviconDataUrl || '';
  if (faviconDataUrl) tree.meta.faviconDataUrl = faviconDataUrl;

  return {
    id: vaultId,
    label: manifest.isDemo ? 'The Shire (LOTR Demo)' : title,
    kind: manifest.isDemo ? 'demo' : (sourceUrl ? 'remote' : 'bundle'),
    sourceUrl,
    manifest,
    tree,
    faviconDataUrl,
    admins: manifest.access?.admins || [],
    modules: manifest.modules || {},
  };
}

export async function loadVaultFromBaseUrl(rawBaseUrl, options = {}) {
  const fetcher = options.fetcher || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null);
  if (!fetcher) throw new Error('No fetch implementation available');

  const base = normalizeVaultBaseUrl(rawBaseUrl);
  const inlinePortraits = options.inlinePortraits !== false;

  const manifestText = await fetchText(fetcher, joinUrl(base, 'tree.manifest.json'));
  const manifest = JSON.parse(manifestText);
  const files = manifest.files || {};

  const gedPath = files.gedcom || 'tree.ged';
  const gedcom = await fetchText(fetcher, joinUrl(base, gedPath));

  let faviconDataUrl = '';
  const rawFavicon = files.favicon || manifest.favicon || '';

  const sidecars = {
    newPeople: [],
    newFamilies: [],
    patches: {},
    photoTags: {},
    stories: {},
    pets: [],
    works: {},
    heirlooms: [],
    dna: {},
    relations: [],
    trips: [],
    eventsCatalog: [],
    portraits: {},
    gallery: {},
  };

  const loadList = async (paths, onItem) => {
    const list = Array.isArray(paths) ? paths : [];
    const results = await Promise.all(list.map(p => fetchJsonOptional(fetcher, joinUrl(base, p))));
    for (const data of results) {
      if (data) onItem(data);
    }
  };

  await Promise.all([
    (async () => {
      if (!rawFavicon) return;
      if (/^data:image\//i.test(rawFavicon)) {
        faviconDataUrl = rawFavicon;
        return;
      }
      try {
        const res = await fetcher(joinUrl(base, rawFavicon));
        if (!res || !res.ok) return;
        const buf = await res.arrayBuffer();
        const mime = guessImageMime(rawFavicon, res.headers?.get?.('content-type') || '');
        faviconDataUrl = `data:${mime};base64,${arrayBufferToBase64(buf)}`;
      } catch {}
    })(),
    loadList(files.newPeople, d => {
      if (Array.isArray(d?.newPeople)) sidecars.newPeople.push(...d.newPeople);
      if (Array.isArray(d?.newFamilies)) sidecars.newFamilies.push(...d.newFamilies);
    }),
    loadList(files.photoTags, d => mergeRecordMap(sidecars.photoTags, d)),
    loadList(files.patches, d => mergeRecordMap(sidecars.patches, d)),
    loadList(files.stories, d => {
      if (!d || typeof d !== 'object' || Array.isArray(d)) return;
      const resolved = {};
      for (const [pid, items] of Object.entries(d)) {
        if (!Array.isArray(items)) continue;
        resolved[pid] = items.map(s => ({
          ...s,
          audioUrl: s.audioUrl || (s.audioPath ? joinUrl(base, s.audioPath) : ''),
        }));
      }
      mergeRecordMap(sidecars.stories, resolved);
    }),
    loadList(files.works, d => {
      if (!d || typeof d !== 'object' || Array.isArray(d)) return;
      const resolvedMap = {};
      for (const [pid, items] of Object.entries(d)) {
        if (!Array.isArray(items)) continue;
        resolvedMap[pid] = items.map(w => ({
          ...w,
          documentUrl: w.documentUrl || (w.documentPath ? joinUrl(base, w.documentPath) : ''),
        }));
      }
      mergeRecordMap(sidecars.works, resolvedMap);
    }),
    loadList(files.dna, d => Object.assign(sidecars.dna, d)),
    loadList(files.gallery, d => {
      if (!d || typeof d !== 'object' || Array.isArray(d)) return;
      for (const [pid, items] of Object.entries(d)) {
        if (!Array.isArray(items)) continue;
        const resolved = items.map(it => ({
          ...it,
          previewUrl: it.previewUrl || (it.path ? joinUrl(base, it.path) : ''),
        }));
        sidecars.gallery[pid] = [...(sidecars.gallery[pid] || []), ...resolved];
      }
    }),
    loadList(files.pets, d => {
      const list = Array.isArray(d) ? d : [d];
      for (const pt of list) {
        if (!pt || typeof pt !== 'object') continue;
        sidecars.pets.push({
          ...pt,
          photoUrl: pt.photoUrl || (pt.photoPath ? joinUrl(base, pt.photoPath) : ''),
        });
      }
    }),
    loadList(files.heirlooms, d => {
      if (Array.isArray(d)) sidecars.heirlooms.push(...d);
      else sidecars.heirlooms.push(d);
    }),
    loadList(files.relations, d => {
      if (Array.isArray(d)) sidecars.relations.push(...d);
      else sidecars.relations.push(d);
    }),
    loadList(files.trips, d => {
      const rawList = Array.isArray(d) ? d : [d];
      for (const tr of rawList) {
        if (!tr || typeof tr !== 'object') continue;
        let keystonePhoto = tr.keystonePhoto;
        if (keystonePhoto && typeof keystonePhoto === 'object') {
          const resolvedKpUrl = keystonePhoto.previewUrl || keystonePhoto.photoUrl || (keystonePhoto.path ? joinUrl(base, keystonePhoto.path) : '');
          keystonePhoto = { ...keystonePhoto, previewUrl: resolvedKpUrl };
        }
        const stops = Array.isArray(tr.stops)
          ? tr.stops.map(st => {
              if (!st || typeof st !== 'object') return st;
              const photos = Array.isArray(st.photos)
                ? st.photos.map(ph => {
                    if (!ph || typeof ph !== 'object') return ph;
                    const resolvedUrl = ph.previewUrl || ph.photoUrl || (ph.path ? joinUrl(base, ph.path) : '');
                    return { ...ph, previewUrl: resolvedUrl };
                  })
                : undefined;
              return photos ? { ...st, photos } : st;
            })
          : [];
        sidecars.trips.push({
          ...tr,
          ...(keystonePhoto ? { keystonePhoto } : {}),
          stops,
        });
      }
    }),
    loadList(files.events, d => {
      if (Array.isArray(d)) sidecars.eventsCatalog.push(...d);
      else sidecars.eventsCatalog.push(d);
    }),
    (async () => {
      if (files.portraitBundle) {
        const bundle = await fetchJsonOptional(fetcher, joinUrl(base, files.portraitBundle));
        if (bundle && typeof bundle === 'object' && !Array.isArray(bundle)) {
          for (const [pid, dataUrl] of Object.entries(bundle)) {
            if (typeof dataUrl === 'string' && dataUrl) sidecars.portraits[pid] = dataUrl;
          }
        }
      }

      const portraitEntries = Object.entries(files.portraits || {}).filter(([pid]) => !sidecars.portraits[pid]);
      const CONCURRENCY = 6;
      let cursor = 0;
      const worker = async () => {
        while (cursor < portraitEntries.length) {
          const [pid, relPath] = portraitEntries[cursor++];
          if (!relPath) continue;
          if (/^data:/i.test(relPath)) {
            sidecars.portraits[pid] = relPath;
            continue;
          }
          const fullUrl = joinUrl(base, relPath);
          if (!inlinePortraits) {
            sidecars.portraits[pid] = fullUrl;
            continue;
          }
          try {
            const res = await fetcher(fullUrl);
            if (!res || !res.ok) continue;
            const buf = await res.arrayBuffer();
            const mime = guessImageMime(relPath, res.headers?.get?.('content-type') || '');
            sidecars.portraits[pid] = `data:${mime};base64,${arrayBufferToBase64(buf)}`;
          } catch {
            // Non-fatal: fallback to initials monogram if portrait fails to load
          }
        }
      };
      const workers = Array.from({ length: Math.min(CONCURRENCY, portraitEntries.length) }, () => worker());
      await Promise.all(workers);
    })(),
  ]);

  // Inline pet thumbnails (typically small set of 1-20 pets) so SVG tree pet badges & exports show real photos!
  if (inlinePortraits && sidecars.pets.length > 0) {
    const petsNeedingPhotos = sidecars.pets.filter(pt => !pt.photoDataUrl && pt.photoUrl);
    await Promise.all(petsNeedingPhotos.map(async pt => {
      if (/^data:image\//i.test(pt.photoUrl)) {
        pt.photoDataUrl = pt.photoUrl;
        return;
      }
      try {
        const res = await fetcher(pt.photoUrl);
        if (!res || !res.ok) return;
        const buf = await res.arrayBuffer();
        const mime = guessImageMime(pt.photoPath || pt.photoUrl, res.headers?.get?.('content-type') || '');
        pt.photoDataUrl = `data:${mime};base64,${arrayBufferToBase64(buf)}`;
      } catch {
        // Non-fatal fallback to paw badge
      }
    }));
  }

  // Inline trip keystone, stop & en-route photos via the authenticated vault fetcher so private Cloud Bridge vaults render <img> cleanly!
  if (inlinePortraits && sidecars.trips.length > 0) {
    const tripPhotosToInline = [];
    for (const tr of sidecars.trips) {
      if (tr?.keystonePhoto?.previewUrl && !/^data:/i.test(tr.keystonePhoto.previewUrl)) {
        tripPhotosToInline.push(tr.keystonePhoto);
      }
      for (const st of tr.stops || []) {
        for (const ph of st.photos || []) {
          if (ph?.previewUrl && !/^data:/i.test(ph.previewUrl)) {
            tripPhotosToInline.push(ph);
          }
        }
      }
    }
    if (tripPhotosToInline.length > 0) {
      const CONCURRENCY = 6;
      let cursor = 0;
      const worker = async () => {
        while (cursor < tripPhotosToInline.length) {
          const ph = tripPhotosToInline[cursor++];
          const srcUrl = ph.previewUrl;
          try {
            const res = await fetcher(srcUrl);
            if (!res || !res.ok) continue;
            const buf = await res.arrayBuffer();
            const mime = guessImageMime(ph.path || srcUrl, res.headers?.get?.('content-type') || '');
            ph.previewUrl = `data:${mime};base64,${arrayBufferToBase64(buf)}`;
          } catch {
            // Keep original previewUrl on failure
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, tripPhotosToInline.length) }, () => worker()));
    }
  }

  return loadVaultFromBundle({ manifest, gedcom, sidecars, faviconDataUrl }, base);
}
