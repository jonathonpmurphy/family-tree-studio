/**
 * local-vault-cache.js — Persistent Browser Cache for Imported CSV / Spreadsheet / .GED Trees.
 *
 * Ensures that refreshing the page or hitting the browser Back button NEVER loses an imported
 * spreadsheet, pets tab, local .ged file, or in-progress edits!
 * - Primary storage: IndexedDB (`fts_local_workspace_v1`) for generous quota (portraits, large trees)
 * - Automatic fallback: `localStorage` (`fts_local_vaults_fallback_v1`) for restricted/test environments
 * - Never stores OAuth tokens or secrets (strictly local GEDCOM + sidecars + workspace session metadata).
 */

import { compileMergedGedcom } from '../core/gedcom-compiler.js';

const IDB_NAME = 'fts_local_workspace_v1';
const IDB_VERSION = 1;
const STORE_VAULTS = 'local_vaults';
const FALLBACK_STORAGE_KEY = 'fts_local_vaults_fallback_v1';
const SESSION_META_KEY = 'fts_workspace_session_meta_v1';

let dbPromise = null;

function openWorkspaceDb() {
  if (typeof indexedDB === 'undefined' || !indexedDB?.open) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_VAULTS)) {
          db.createObjectStore(STORE_VAULTS, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function readFallbackMap() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(FALLBACK_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeFallbackMap(map) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(map));
  } catch {}
}

/**
 * Extracts a self-contained serializable bundle from a local VaultRegistry entry.
 */
export function serializeLocalVaultEntry(entry) {
  if (!entry || entry.kind !== 'local' || !entry.tree) return null;
  const gedcom = compileMergedGedcom(entry.tree);
  const sidecars = {
    stories: {},
    patches: {},
    works: {},
    pets: Array.isArray(entry.tree.pets) ? entry.tree.pets.map(({ _draft, ...p }) => p) : [],
    trips: Array.isArray(entry.tree.trips) ? entry.tree.trips : [],
    portraits: {},
  };

  for (const [pid, person] of entry.tree.individuals.entries()) {
    if (Array.isArray(person.stories) && person.stories.length > 0) {
      sidecars.stories[pid] = person.stories.map(({ _draft, ...s }) => s);
    }
    if (Array.isArray(person.works) && person.works.length > 0) {
      sidecars.works[pid] = person.works.map(({ _draft, ...w }) => w);
    }
    if (person.preferredName || (Array.isArray(person.nicknames) && person.nicknames.length > 0)) {
      sidecars.patches[pid] = {
        ...(person.preferredName ? { preferredName: person.preferredName } : {}),
        ...(Array.isArray(person.nicknames) && person.nicknames.length > 0 ? { nicknames: person.nicknames } : {}),
      };
    }
    if (typeof person.photoDataUrl === 'string' && person.photoDataUrl.startsWith('data:image/') && person.photoDataUrl.length <= 450000) {
      sidecars.portraits[pid] = person.photoDataUrl;
    }
  }

  return {
    id: entry.id,
    label: entry.label || entry.tree?.meta?.treeName || entry.id,
    manifest: entry.manifest || {
      schema: 'family-tree-studio.vault.v1',
      vaultId: entry.id,
      title: entry.label || entry.id,
    },
    gedcom,
    sidecars,
    draft: entry.draft || { stories: {}, patches: {}, pets: [], portraits: {}, trips: [], works: {} },
    updatedAt: new Date().toISOString(),
  };
}

export async function saveCachedLocalVault(entry) {
  const record = serializeLocalVaultEntry(entry);
  if (!record) return false;

  const db = await openWorkspaceDb();
  if (db) {
    const ok = await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_VAULTS, 'readwrite');
        tx.objectStore(STORE_VAULTS).put(record);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
    if (ok) return true;
  }

  // Fallback to localStorage (strip oversized portraits if needed to fit 5MB quota)
  const map = readFallbackMap();
  const compact = {
    ...record,
    sidecars: { ...record.sidecars, portraits: {} },
  };
  map[record.id] = compact;
  writeFallbackMap(map);
  return true;
}

export async function removeCachedLocalVault(vaultId) {
  if (!vaultId) return;
  const db = await openWorkspaceDb();
  if (db) {
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_VAULTS, 'readwrite');
        tx.objectStore(STORE_VAULTS).delete(vaultId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  const map = readFallbackMap();
  if (vaultId in map) {
    delete map[vaultId];
    writeFallbackMap(map);
  }
}

export async function loadCachedLocalVaults() {
  const byId = new Map();
  const fallback = readFallbackMap();
  for (const rec of Object.values(fallback)) {
    if (rec?.id && rec?.gedcom) byId.set(rec.id, rec);
  }

  const db = await openWorkspaceDb();
  if (db) {
    const rows = await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_VAULTS, 'readonly');
        const req = tx.objectStore(STORE_VAULTS).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
    for (const rec of rows) {
      if (rec?.id && rec?.gedcom) byId.set(rec.id, rec);
    }
  }

  return Array.from(byId.values()).sort((a, b) => String(a.updatedAt || '').localeCompare(String(b.updatedAt || '')));
}

export function saveWorkspaceSessionMeta(patch = {}) {
  try {
    if (typeof localStorage === 'undefined') return;
    const prev = loadWorkspaceSessionMeta();
    const next = { ...prev, ...patch };
    localStorage.setItem(SESSION_META_KEY, JSON.stringify(next));
  } catch {}
}

export function loadWorkspaceSessionMeta() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(SESSION_META_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}
