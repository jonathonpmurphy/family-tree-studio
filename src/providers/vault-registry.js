/**
 * vault-registry.js — Pluggable Multi-Tree Vault Registry & Local Draft Basket.
 * Supports:
 * - Loading the canonical Shire Demo Vault from ./vaults/shire-demo/ via vault-loader.js
 *   (with automatic offline bundle fallback when opened from file://)
 * - Loading any local .ged file from disk
 * - Loading any public GitHub / static Vault URL through the exact same manifest loader
 * - Federated RAM-only joins across multiple loaded vaults (with persistent personal bridges in localStorage)
 * - Per-vault incremental Draft Basket (stories, facts, portraits, pets, trips)
 */

import { parseGedcom } from '../core/gedcom-parser.js';
import { applyVaultSidecars, federateVaults } from '../core/vault-merger.js';
import { loadVaultFromBaseUrl, loadVaultFromBundle } from './vault-loader.js';

export const DEFAULT_DEMO_VAULT_URL = './vaults/shire-demo';
const BRIDGES_STORAGE_KEY = 'fts_vault_bridges_v1';

export class VaultRegistry {
  constructor() {
    this.vaults = new Map(); // vaultId -> { id, label, kind, sourceUrl, manifest, tree, draft, admins, modules }
    this.activeVaultId = null;
    this.bridges = this._loadBridges();
  }

  _loadBridges() {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(BRIDGES_STORAGE_KEY) : null;
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  _saveBridges() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(BRIDGES_STORAGE_KEY, JSON.stringify(this.bridges));
      }
    } catch {}
  }

  addBridge(bridge) {
    if (!bridge?.left || !bridge?.right) return this.bridges;
    const normalized = {
      left: bridge.left,
      right: bridge.right,
      type: bridge.type || 'same_person',
      ...(bridge.conflictPolicy ? { conflictPolicy: bridge.conflictPolicy } : {}),
      ...(bridge.fieldOverrides && Object.keys(bridge.fieldOverrides).length > 0
        ? { fieldOverrides: { ...bridge.fieldOverrides } }
        : {}),
    };
    const idx = this.bridges.findIndex(b =>
      (b.left === bridge.left && b.right === bridge.right) ||
      (b.left === bridge.right && b.right === bridge.left)
    );
    if (idx >= 0) {
      this.bridges[idx] = normalized;
    } else {
      this.bridges.push(normalized);
    }
    this._saveBridges();
    return this.bridges;
  }

  removeBridge(left, right) {
    this.bridges = this.bridges.filter(b =>
      !((b.left === left && b.right === right) || (b.left === right && b.right === left))
    );
    this._saveBridges();
    return this.bridges;
  }

  setBridges(list = []) {
    if (!Array.isArray(list)) return this.bridges;
    for (const br of list) {
      if (br?.left && br?.right) this.addBridge(br);
    }
    return this.bridges;
  }

  getBridges() {
    return this.bridges;
  }

  _registerLoadedVault(loaded, activate = true) {
    const entry = {
      ...loaded,
      draft: { stories: {}, patches: {}, pets: [], portraits: {}, trips: [], works: {} },
    };
    this.vaults.set(entry.id, entry);
    if (activate || !this.activeVaultId) {
      this.activeVaultId = entry.id;
    }
    return entry;
  }

  async loadDemoVault(baseUrl = DEFAULT_DEMO_VAULT_URL, options = {}) {
    try {
      const loaded = await loadVaultFromBaseUrl(baseUrl, options);
      return this._registerLoadedVault(loaded, true);
    } catch (err) {
      const offline = typeof globalThis !== 'undefined' ? globalThis.__OFFLINE_VAULTS__?.['shire-demo'] : null;
      if (offline) {
        const loaded = loadVaultFromBundle(offline, 'offline://shire-demo');
        return this._registerLoadedVault(loaded, true);
      }
      throw err;
    }
  }

  async loadRemoteVault(baseUrl, options = {}) {
    const loaded = await loadVaultFromBaseUrl(baseUrl, options);
    return this._registerLoadedVault(loaded, true);
  }

  addBranchedVault(bundle, { activate = true, autoBridge = true } = {}) {
    if (!bundle?.gedcom || !bundle?.manifest) return null;
    const loaded = loadVaultFromBundle({
      manifest: bundle.manifest,
      gedcom: bundle.gedcom,
      sidecars: bundle.sidecars || {},
    }, '');
    loaded.kind = 'local';
    const entry = this._registerLoadedVault(loaded, activate);
    if (autoBridge && bundle.suggestedBridge?.left && bundle.suggestedBridge?.right) {
      this.addBridge(bundle.suggestedBridge);
    }
    return entry;
  }

  addLocalGedcom(text, fileName, customLabel = null) {
    const slug = (customLabel || fileName || 'local-tree')
      .toLowerCase()
      .replace(/\.ged$/i, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32) || `local-${Date.now()}`;
    const vaultId = this.vaults.has(slug) ? `${slug}-${Date.now().toString(36).slice(-4)}` : slug;
    const tree = parseGedcom(text, fileName, { vaultId });
    if (tree.individuals.size === 0) return null;

    const entry = {
      id: vaultId,
      label: customLabel || tree.meta.treeName,
      kind: 'local',
      sourceUrl: '',
      manifest: {
        schema: 'family-tree-studio.vault.v1',
        vaultId,
        title: customLabel || tree.meta.treeName,
      },
      tree,
      admins: [],
      modules: {
        pets: true, works: true, heirlooms: true, dnaSummary: true,
        veteransRoll: true, trips: true, groupTimeline: true, timeMachine: true,
      },
      draft: { stories: {}, patches: {}, pets: [], portraits: {}, trips: [], works: {} },
    };
    this.vaults.set(vaultId, entry);
    this.activeVaultId = vaultId;
    return entry;
  }

  listVaults() {
    return Array.from(this.vaults.values());
  }

  getActive() {
    return this.vaults.get(this.activeVaultId) || this.vaults.values().next().value || null;
  }

  setActive(vaultId) {
    if (this.vaults.has(vaultId)) {
      this.activeVaultId = vaultId;
      return this.vaults.get(vaultId);
    }
    return null;
  }

  getFederatedView(vaultIds, extraBridges = []) {
    const trees = vaultIds.map(id => this.vaults.get(id)?.tree).filter(Boolean);
    const mergedBridges = [...this.bridges, ...(extraBridges || [])];
    return federateVaults(trees, mergedBridges);
  }

  addDraftStory(personId, story, { stageInDraft = true } = {}) {
    const cur = this.getActive();
    if (!cur) return 0;
    const p = cur.tree.individuals.get(personId);
    if (!p) return 0;
    const rec = {
      id: `draft_st_${Date.now()}`,
      title: story.title?.trim() || 'Family Memory',
      author: story.author?.trim() || 'Family Contributor',
      date: story.date?.trim() || new Date().toISOString().slice(0, 10),
      place: story.place?.trim() || '',
      category: story.category || 'memory',
      body: story.body?.trim() || '',
      audioDataUrl: story.audioDataUrl || null,
      _draft: stageInDraft,
    };
    if (stageInDraft) {
      if (!cur.draft.stories[personId]) cur.draft.stories[personId] = [];
      cur.draft.stories[personId].push(rec);
    }
    p.stories = [...(p.stories || []), rec];
    return this.getDraftCount();
  }

  addDraftFact(personId, fact, { stageInDraft = true } = {}) {
    const cur = this.getActive();
    if (!cur) return 0;
    const p = cur.tree.individuals.get(personId);
    if (!p) return 0;
    if (stageInDraft) {
      if (!cur.draft.patches[personId]) cur.draft.patches[personId] = { events: [] };
      if (!Array.isArray(cur.draft.patches[personId].events)) cur.draft.patches[personId].events = [];
      cur.draft.patches[personId].events.push(fact);
    }
    applyVaultSidecars(cur.tree, { patches: { [personId]: { events: [fact] } } });
    return this.getDraftCount();
  }

  setDraftPreferredName(personId, { preferredName = '', nicknames = [] } = {}, { stageInDraft = true } = {}) {
    const cur = this.getActive();
    if (!cur) return 0;
    const p = cur.tree.individuals.get(personId);
    if (!p) return 0;
    const cleanPref = String(preferredName ?? '').trim();
    const cleanNicks = Array.isArray(nicknames)
      ? nicknames.map(s => String(s || '').trim()).filter(Boolean)
      : [];
    const patchPayload = { preferredName: cleanPref };
    if (cleanNicks.length > 0) patchPayload.nicknames = cleanNicks;
    if (stageInDraft) {
      const existing = cur.draft.patches[personId] || { events: [] };
      cur.draft.patches[personId] = {
        ...existing,
        preferredName: cleanPref,
        ...(cleanNicks.length > 0
          ? { nicknames: Array.from(new Set([...(existing.nicknames || []), ...cleanNicks])) }
          : {}),
      };
    }
    applyVaultSidecars(cur.tree, { patches: { [personId]: patchPayload } });
    return this.getDraftCount();
  }

  addDraftPet(personId, pet, { stageInDraft = true } = {}) {
    const cur = this.getActive();
    if (!cur) return 0;
    const p = cur.tree.individuals.get(personId);
    if (!p) return 0;
    const rec = {
      id: `draft_pet_${Date.now()}`,
      name: pet.name?.trim() || 'Family Pet',
      species: pet.species?.trim() || 'Pet',
      breed: pet.breed?.trim() || '',
      dates: pet.dates?.trim() || '',
      owners: [personId],
      story: pet.story?.trim() || '',
      ...(pet.photoDataUrl ? { photoDataUrl: pet.photoDataUrl } : {}),
      _draft: stageInDraft,
    };
    if (stageInDraft) cur.draft.pets.push(rec);
    cur.tree.pets.push(rec);
    p.pets = [...(p.pets || []), rec];
    return this.getDraftCount();
  }

  addDraftTrip(trip) {
    const cur = this.getActive();
    if (!cur || !trip) return 0;
    cur.draft.trips = cur.draft.trips || [];
    const cleaned = {
      ...trip,
      id: trip.id || `trip_${Date.now()}`,
      stops: (trip.stops || []).map(({ photos, ...rest }) => {
        const keptPhotos = Array.isArray(photos)
          ? photos.map(ph => {
              if (!ph || typeof ph !== 'object') return null;
              const entry = {};
              if (ph.id) entry.id = ph.id;
              if (ph.title) entry.title = ph.title;
              if (ph.caption) entry.caption = ph.caption;
              if (ph.fileName) entry.fileName = ph.fileName;
              if (ph.dateTaken) entry.dateTaken = ph.dateTaken;
              if (ph.path) entry.path = ph.path;
              if (typeof ph.alongWay === 'boolean') entry.alongWay = ph.alongWay;
              if (typeof ph.routeProgress === 'number') entry.routeProgress = ph.routeProgress;
              if (typeof ph.lat === 'number') entry.lat = ph.lat;
              if (typeof ph.lng === 'number') entry.lng = ph.lng;
              // If path is stored in vault media/, omit redundant base64 copy; otherwise keep compact thumbnails (<=220KB)
              if (!ph.path && typeof ph.previewUrl === 'string' && ph.previewUrl.length <= 220000) {
                entry.previewUrl = ph.previewUrl;
              }
              return Object.keys(entry).length > 0 ? entry : null;
            }).filter(Boolean)
          : [];
        return {
          ...rest,
          ...(keptPhotos.length > 0 ? { photos: keptPhotos } : {}),
          ...(Array.isArray(photos) && photos.length > 0 ? { photoCount: photos.length } : {}),
        };
      }),
    };
    cur.draft.trips = [...cur.draft.trips.filter(t => t.id !== cleaned.id), cleaned];
    cur.tree.trips = [...(cur.tree.trips || []).filter(t => t.id !== cleaned.id), trip];
    return this.getDraftCount();
  }

  addDraftWork(personId, work, { stageInDraft = true } = {}) {
    const cur = this.getActive();
    if (!cur || !work) return 0;
    const p = cur.tree.individuals.get(personId);
    if (!p) return 0;
    const rec = {
      id: work.id || `work_${Date.now()}`,
      title: String(work.title || '').trim() || 'Publication / Award',
      kind: String(work.kind || 'Publication').trim(),
      venue: String(work.venue || '').trim(),
      year: String(work.year || '').trim(),
      role: String(work.role || '').trim(),
      detail: String(work.detail || '').trim(),
      url: String(work.url || '').trim(),
      documentPath: String(work.documentPath || '').trim(),
      documentName: String(work.documentName || '').trim(),
      documentUrl: work.documentUrl || work.documentDataUrl || '',
      documentDataUrl: work.documentDataUrl || '',
      _draft: stageInDraft,
    };
    if (stageInDraft) {
      cur.draft.works = cur.draft.works || {};
      if (!cur.draft.works[personId]) cur.draft.works[personId] = [];
      cur.draft.works[personId].push(rec);
    }
    p.works = [...(p.works || []), rec];
    return this.getDraftCount();
  }

  setDraftPortrait(personId, dataUrl, { stageInDraft = true } = {}) {
    const cur = this.getActive();
    if (!cur) return 0;
    const p = cur.tree.individuals.get(personId);
    if (!p) return 0;
    p.photoDataUrl = dataUrl;
    if (stageInDraft) cur.draft.portraits[personId] = dataUrl;
    return this.getDraftCount();
  }

  addDraftPerson({ personRecord, familyRecord }, { stageInDraft = true } = {}) {
    const cur = this.getActive();
    if (!cur || (!personRecord && !familyRecord)) return 0;
    if (stageInDraft) {
      cur.draft.newPeople = cur.draft.newPeople || [];
      cur.draft.newFamilies = cur.draft.newFamilies || [];
      if (personRecord) cur.draft.newPeople.push(personRecord);
      if (familyRecord) {
        cur.draft.newFamilies = [...cur.draft.newFamilies.filter(f => f.id !== familyRecord.id), familyRecord];
      }
    }
    return this.getDraftCount();
  }

  editDraftPerson(personId, patchEntry, { stageInDraft = true } = {}) {
    const cur = this.getActive();
    if (!cur || !personId || !patchEntry) return 0;
    if (stageInDraft) {
      const existing = cur.draft.patches[personId] || {};
      const mergedEvents = [...(existing.events || []), ...(patchEntry.events || [])];
      cur.draft.patches[personId] = {
        ...existing,
        ...patchEntry,
        ...(mergedEvents.length ? { events: mergedEvents } : {}),
      };
    }
    return this.getDraftCount();
  }

  addDraftPhotoTag(mediaKey, tag, { stageInDraft = true } = {}) {
    const cur = this.getActive();
    if (!cur || !mediaKey || !tag) return 0;
    cur.tree.photoTags = cur.tree.photoTags || {};
    cur.tree.photoTags[mediaKey] = [...(cur.tree.photoTags[mediaKey] || []), tag];
    if (stageInDraft) {
      cur.draft.photoTags = cur.draft.photoTags || {};
      cur.draft.photoTags[mediaKey] = [...(cur.draft.photoTags[mediaKey] || []), tag];
    }
    return this.getDraftCount();
  }

  getDraftCount() {
    const cur = this.getActive();
    if (!cur) return 0;
    const st = Object.values(cur.draft.stories).reduce((a, b) => a + b.length, 0);
    const ev = Object.values(cur.draft.patches).reduce((a, b) => {
      const eventCount = b.events?.length || 0;
      const nameCount = (b.preferredName || (b.nicknames?.length > 0)) ? 1 : 0;
      const editCount = (b.given !== undefined || b.surname !== undefined || b.birth || b.death || b.sex || b.note) ? 1 : 0;
      return a + eventCount + nameCount + editCount;
    }, 0);
    const pt = cur.draft.pets.length;
    const ph = Object.keys(cur.draft.portraits).length;
    const tr = (cur.draft.trips || []).length;
    const wk = Object.values(cur.draft.works || {}).reduce((a, b) => a + b.length, 0);
    const np = (cur.draft.newPeople || []).length;
    const tg = Object.values(cur.draft.photoTags || {}).reduce((a, b) => a + b.length, 0);
    return st + ev + pt + ph + tr + wk + np + tg;
  }

  exportDraftBundleJson() {
    const cur = this.getActive();
    return JSON.stringify({
      schema: 'family-tree-studio.patch.v1',
      vaultId: cur.id,
      treeName: cur.tree.meta.treeName,
      createdAt: new Date().toISOString(),
      draft: cur.draft,
    }, null, 2);
  }
}
