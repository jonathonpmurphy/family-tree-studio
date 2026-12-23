/**
 * vault-registry.js — Pluggable Multi-Tree Vault Registry, Demo Auto-Hider & Local Draft Basket.
 * Supports:
 * - Loading the canonical Shire Demo Vault from ./vaults/shire-demo/ via vault-loader.js
 *   (with automatic offline bundle fallback when opened from file://)
 * - Auto-hiding / dropping the LOTR Demo by default whenever any real personal or private tree
 *   is loaded (with 1-click Show / Hide LOTR Demo controls if someone wants to revisit it)
 * - Auto-caching local CSV / Spreadsheet / .GED trees & pets in IndexedDB + localStorage so
 *   Refresh or Browser Back never loses an imported tree
 * - Federated RAM-only joins across multiple real vaults with edit routing back to each node's owning vault
 * - Per-vault incremental Draft Basket (stories, facts, portraits, pets, trips, works)
 */

import { parseGedcom } from '../core/gedcom-parser.js';
import { applyVaultSidecars, federateVaults } from '../core/vault-merger.js';
import { loadVaultFromBaseUrl, loadVaultFromBundle } from './vault-loader.js';
import {
  saveCachedLocalVault,
  removeCachedLocalVault,
  loadCachedLocalVaults,
  saveWorkspaceSessionMeta,
} from './local-vault-cache.js';

export const DEFAULT_DEMO_VAULT_URL = './vaults/shire-demo';
const BRIDGES_STORAGE_KEY = 'fts_vault_bridges_v1';

export function isDemoVaultEntry(v) {
  if (!v) return false;
  return Boolean(v.kind === 'demo' || v.id === 'shire-demo' || v.tree?.meta?.isDemo === true);
}

export class VaultRegistry {
  constructor() {
    this.vaults = new Map(); // vaultId -> { id, label, kind, sourceUrl, manifest, tree, draft, admins, modules }
    this.activeVaultId = null;
    this.keepDemoAlongsideRealTrees = false;
    this._demoStash = null;
    this.bridges = this._loadBridges().filter(b =>
      !String(b?.left || '').startsWith('shire-demo:') &&
      !String(b?.right || '').startsWith('shire-demo:')
    );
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

  _persistLocalIfNeeded(vaultEntry) {
    if (!vaultEntry || vaultEntry.kind !== 'local') return;
    saveCachedLocalVault(vaultEntry).catch(() => {});
  }

  _autoHideDemoIfRealTreesLoaded() {
    if (this.keepDemoAlongsideRealTrees) return;
    if (!this.hasRealVaults()) return;
    const demo = this.vaults.get('shire-demo');
    if (demo) {
      this._demoStash = demo;
      this.vaults.delete('shire-demo');
    }
    this.bridges = this.bridges.filter(b =>
      !String(b?.left || '').startsWith('shire-demo:') &&
      !String(b?.right || '').startsWith('shire-demo:')
    );
    if (this.activeVaultId === 'shire-demo') {
      const firstReal = Array.from(this.vaults.values()).find(v => !isDemoVaultEntry(v));
      this.activeVaultId = firstReal?.id || null;
    }
  }

  hasRealVaults() {
    for (const v of this.vaults.values()) {
      if (!isDemoVaultEntry(v)) return true;
    }
    return false;
  }

  isDemoVisible() {
    return this.vaults.has('shire-demo');
  }

  canRestoreDemo() {
    return !this.vaults.has('shire-demo');
  }

  hideDemoVault() {
    this.keepDemoAlongsideRealTrees = false;
    const demo = this.vaults.get('shire-demo');
    if (demo) {
      this._demoStash = demo;
      this.vaults.delete('shire-demo');
    }
    if (this.activeVaultId === 'shire-demo') {
      const next = Array.from(this.vaults.values()).find(v => !isDemoVaultEntry(v)) || null;
      this.activeVaultId = next?.id || null;
    }
    saveWorkspaceSessionMeta({ demoExplicitlyShown: false, lastActiveVaultId: this.activeVaultId || '' });
    return this.getActive();
  }

  async showDemoVault({ activate = true, baseUrl = DEFAULT_DEMO_VAULT_URL } = {}) {
    this.keepDemoAlongsideRealTrees = true;
    let demo = this.vaults.get('shire-demo') || this._demoStash;
    if (demo) {
      this.vaults.set('shire-demo', demo);
    } else {
      demo = await this.loadDemoVault(baseUrl);
    }
    if (activate && demo) {
      this.activeVaultId = demo.id;
    }
    saveWorkspaceSessionMeta({ demoExplicitlyShown: true, lastActiveVaultId: this.activeVaultId || '' });
    return demo;
  }

  addBridge(bridge) {
    if (!bridge?.left || !bridge?.right) return this.bridges;
    // Never bridge personal/private trees to the public LOTR Shire demo
    if (String(bridge.left).startsWith('shire-demo:') || String(bridge.right).startsWith('shire-demo:')) {
      return this.bridges;
    }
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
      draft: loaded.draft || { stories: {}, patches: {}, pets: [], portraits: {}, trips: [], works: {} },
    };
    this.vaults.set(entry.id, entry);
    if (!isDemoVaultEntry(entry)) {
      this._autoHideDemoIfRealTreesLoaded();
    }
    if (activate || !this.activeVaultId) {
      this.activeVaultId = entry.id;
    }
    if (!isDemoVaultEntry(entry)) {
      saveWorkspaceSessionMeta({ lastActiveVaultId: this.activeVaultId || entry.id });
    }
    return entry;
  }

  async loadDemoVault(baseUrl = DEFAULT_DEMO_VAULT_URL, options = {}) {
    try {
      const loaded = await loadVaultFromBaseUrl(baseUrl, options);
      loaded.kind = 'demo';
      if (this.hasRealVaults() && !this.keepDemoAlongsideRealTrees) {
        this._demoStash = {
          ...loaded,
          draft: { stories: {}, patches: {}, pets: [], portraits: {}, trips: [], works: {} },
        };
        return this._demoStash;
      }
      return this._registerLoadedVault(loaded, !this.hasRealVaults() || options.activate === true);
    } catch (err) {
      const offline = typeof globalThis !== 'undefined' ? globalThis.__OFFLINE_VAULTS__?.['shire-demo'] : null;
      if (offline) {
        const loaded = loadVaultFromBundle(offline, 'offline://shire-demo');
        loaded.kind = 'demo';
        if (this.hasRealVaults() && !this.keepDemoAlongsideRealTrees) {
          this._demoStash = {
            ...loaded,
            draft: { stories: {}, patches: {}, pets: [], portraits: {}, trips: [], works: {} },
          };
          return this._demoStash;
        }
        return this._registerLoadedVault(loaded, !this.hasRealVaults() || options.activate === true);
      }
      throw err;
    }
  }

  async loadRemoteVault(baseUrl, options = {}) {
    const loaded = await loadVaultFromBaseUrl(baseUrl, options);
    if (options.vaultId) {
      loaded.id = options.vaultId;
      if (loaded.tree) loaded.tree.vaultId = options.vaultId;
      if (loaded.manifest) loaded.manifest.vaultId = options.vaultId;
    }
    if (options.kind) loaded.kind = options.kind;
    if (options.source) loaded.source = options.source;
    if (options.repoUrl) loaded.repoUrl = options.repoUrl;
    if (options.repo) loaded.repo = options.repo;
    return this._registerLoadedVault(loaded, options.activate !== false);
  }

  addBranchedVault(bundle, { activate = true, autoBridge = true, persistCache = true } = {}) {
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
    if (persistCache) this._persistLocalIfNeeded(entry);
    return entry;
  }

  addLocalGedcom(text, fileName, customLabel = null, { sidecars = null, persistCache = true, activate = true } = {}) {
    const slug = (customLabel || fileName || 'local-tree')
      .toLowerCase()
      .replace(/\.ged$/i, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32) || `local-${Date.now()}`;
    const vaultId = this.vaults.has(slug) ? `${slug}-${Date.now().toString(36).slice(-4)}` : slug;
    const tree = parseGedcom(text, fileName, { vaultId });
    if (tree.individuals.size === 0) return null;
    if (sidecars && typeof sidecars === 'object') {
      applyVaultSidecars(tree, sidecars);
    }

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
    this._autoHideDemoIfRealTreesLoaded();
    if (activate || !this.activeVaultId) {
      this.activeVaultId = vaultId;
    }
    saveWorkspaceSessionMeta({ lastActiveVaultId: this.activeVaultId });
    if (persistCache) this._persistLocalIfNeeded(entry);
    return entry;
  }

  applyPetsSidecarToVault(vaultId, pets = [], { stageInDraft = false } = {}) {
    const target = this.vaults.get(vaultId) || this.getActive();
    if (!target || !Array.isArray(pets) || pets.length === 0) return 0;
    const existingKeys = new Set(
      (target.tree.pets || []).map(pt => `${String(pt.name || '').toLowerCase()}|${String(pt.species || '').toLowerCase()}`)
    );
    const freshPets = pets.filter(pt => {
      const k = `${String(pt.name || '').toLowerCase()}|${String(pt.species || '').toLowerCase()}`;
      if (existingKeys.has(k)) return false;
      existingKeys.add(k);
      return true;
    });
    if (freshPets.length === 0) return 0;
    applyVaultSidecars(target.tree, { pets: freshPets });
    if (stageInDraft) {
      target.draft.pets = [...(target.draft.pets || []), ...freshPets];
    }
    this._persistLocalIfNeeded(target);
    return freshPets.length;
  }

  async restoreCachedLocalVaults() {
    const cached = await loadCachedLocalVaults();
    const restored = [];
    for (const rec of cached) {
      if (!rec?.id || !rec?.gedcom || this.vaults.has(rec.id)) continue;
      try {
        const loaded = loadVaultFromBundle({
          manifest: rec.manifest || { schema: 'family-tree-studio.vault.v1', vaultId: rec.id, title: rec.label || rec.id },
          gedcom: rec.gedcom,
          sidecars: rec.sidecars || {},
        }, '');
        loaded.id = rec.id;
        loaded.label = rec.label || loaded.label;
        loaded.kind = 'local';
        loaded.draft = rec.draft || { stories: {}, patches: {}, pets: [], portraits: {}, trips: [], works: {} };
        const entry = this._registerLoadedVault(loaded, false);
        restored.push(entry);
      } catch {}
    }
    if (restored.length > 0) {
      this._autoHideDemoIfRealTreesLoaded();
    }
    return restored;
  }

  async removeLocalVault(vaultId) {
    const v = this.vaults.get(vaultId);
    if (!v || v.kind !== 'local') return false;
    this.vaults.delete(vaultId);
    this.bridges = this.bridges.filter(b =>
      !String(b?.left || '').startsWith(`${vaultId}:`) &&
      !String(b?.right || '').startsWith(`${vaultId}:`)
    );
    this._saveBridges();
    await removeCachedLocalVault(vaultId);
    if (this.activeVaultId === vaultId) {
      const next = this.vaults.values().next().value || null;
      this.activeVaultId = next?.id || null;
      saveWorkspaceSessionMeta({ lastActiveVaultId: this.activeVaultId || '' });
    }
    return true;
  }

  listVaults() {
    return Array.from(this.vaults.values());
  }

  listFederatableVaults() {
    return Array.from(this.vaults.values()).filter(v => !isDemoVaultEntry(v));
  }

  getActive() {
    return this.vaults.get(this.activeVaultId) || this.vaults.values().next().value || null;
  }

  setActive(vaultId) {
    if (this.vaults.has(vaultId)) {
      this.activeVaultId = vaultId;
      if (vaultId !== 'shire-demo') {
        saveWorkspaceSessionMeta({ lastActiveVaultId: vaultId });
      }
      return this.vaults.get(vaultId);
    }
    return null;
  }

  getFederatedView(vaultIds, extraBridges = []) {
    const nonDemoIds = vaultIds.filter(id => !isDemoVaultEntry(this.vaults.get(id)));
    const targetIds = nonDemoIds.length > 0 ? nonDemoIds : vaultIds;
    const trees = targetIds.map(id => this.vaults.get(id)?.tree).filter(Boolean);
    const mergedBridges = [...this.bridges, ...(extraBridges || [])];
    return federateVaults(trees, mergedBridges);
  }

  /**
   * Resolves a person ID (either single-vault `@I12@` or federated `vaultId:@I12@`)
   * back to its owning vault, local person ID, and person record.
   */
  resolvePersonVault(personId) {
    const cur = this.getActive();
    if (cur && cur.tree?.individuals?.has(personId)) {
      return { vault: cur, localPersonId: personId, person: cur.tree.individuals.get(personId) };
    }
    const str = String(personId || '');
    const colonIdx = str.indexOf(':');
    if (colonIdx > 0) {
      const vid = str.slice(0, colonIdx);
      const lid = str.slice(colonIdx + 1);
      const targetVault = this.vaults.get(vid);
      if (targetVault?.tree?.individuals?.has(lid)) {
        return { vault: targetVault, localPersonId: lid, person: targetVault.tree.individuals.get(lid) };
      }
    }
    return { vault: cur || null, localPersonId: str, person: null };
  }

  addDraftStory(personId, story, { stageInDraft = true } = {}) {
    const { vault: cur, localPersonId: pid, person: p } = this.resolvePersonVault(personId);
    if (!cur || !p) return 0;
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
      if (!cur.draft.stories[pid]) cur.draft.stories[pid] = [];
      cur.draft.stories[pid].push(rec);
    }
    p.stories = [...(p.stories || []), rec];
    this._persistLocalIfNeeded(cur);
    return this.getDraftCount();
  }

  addDraftFact(personId, fact, { stageInDraft = true } = {}) {
    const { vault: cur, localPersonId: pid, person: p } = this.resolvePersonVault(personId);
    if (!cur || !p) return 0;
    if (stageInDraft) {
      if (!cur.draft.patches[pid]) cur.draft.patches[pid] = { events: [] };
      if (!Array.isArray(cur.draft.patches[pid].events)) cur.draft.patches[pid].events = [];
      cur.draft.patches[pid].events.push(fact);
    }
    applyVaultSidecars(cur.tree, { patches: { [pid]: { events: [fact] } } });
    this._persistLocalIfNeeded(cur);
    return this.getDraftCount();
  }

  setDraftPreferredName(personId, { preferredName = '', nicknames = [] } = {}, { stageInDraft = true } = {}) {
    const { vault: cur, localPersonId: pid, person: p } = this.resolvePersonVault(personId);
    if (!cur || !p) return 0;
    const cleanPref = String(preferredName ?? '').trim();
    const cleanNicks = Array.isArray(nicknames)
      ? nicknames.map(s => String(s || '').trim()).filter(Boolean)
      : [];
    const patchPayload = { preferredName: cleanPref };
    if (cleanNicks.length > 0) patchPayload.nicknames = cleanNicks;
    if (stageInDraft) {
      const existing = cur.draft.patches[pid] || { events: [] };
      cur.draft.patches[pid] = {
        ...existing,
        preferredName: cleanPref,
        ...(cleanNicks.length > 0
          ? { nicknames: Array.from(new Set([...(existing.nicknames || []), ...cleanNicks])) }
          : {}),
      };
    }
    applyVaultSidecars(cur.tree, { patches: { [pid]: patchPayload } });
    this._persistLocalIfNeeded(cur);
    return this.getDraftCount();
  }

  addDraftPet(personId, pet, { stageInDraft = true } = {}) {
    const { vault: cur, localPersonId: pid, person: p } = this.resolvePersonVault(personId);
    if (!cur || !p) return 0;
    const rec = {
      id: `draft_pet_${Date.now()}`,
      name: pet.name?.trim() || 'Family Pet',
      species: pet.species?.trim() || 'Pet',
      breed: pet.breed?.trim() || '',
      dates: pet.dates?.trim() || '',
      owners: [pid],
      story: pet.story?.trim() || '',
      ...(pet.photoDataUrl ? { photoDataUrl: pet.photoDataUrl } : {}),
      _draft: stageInDraft,
    };
    if (stageInDraft) cur.draft.pets.push(rec);
    cur.tree.pets.push(rec);
    p.pets = [...(p.pets || []), rec];
    this._persistLocalIfNeeded(cur);
    return this.getDraftCount();
  }

  addDraftTrip(trip) {
    const cur = this.getActive();
    if (!cur || !trip) return 0;
    cur.draft.trips = cur.draft.trips || [];
    const sanitizeTripPhoto = (ph, maxDataLen = 220000) => {
      if (!ph || typeof ph !== 'object') return null;
      const entry = {};
      if (ph.id) entry.id = ph.id;
      if (ph.badge) entry.badge = ph.badge;
      if (ph.title) entry.title = ph.title;
      if (ph.caption) entry.caption = ph.caption;
      if (ph.fileName) entry.fileName = ph.fileName;
      if (ph.dateTaken) entry.dateTaken = ph.dateTaken;
      if (ph.location) entry.location = ph.location;
      if (typeof ph.stopIdx === 'number') entry.stopIdx = ph.stopIdx;
      if (ph.path) entry.path = ph.path;
      if (typeof ph.alongWay === 'boolean') entry.alongWay = ph.alongWay;
      if (typeof ph.routeProgress === 'number') entry.routeProgress = ph.routeProgress;
      if (typeof ph.lat === 'number') entry.lat = ph.lat;
      if (typeof ph.lng === 'number') entry.lng = ph.lng;
      if (!ph.path && typeof ph.previewUrl === 'string' && ph.previewUrl.length <= maxDataLen) {
        entry.previewUrl = ph.previewUrl;
      }
      return Object.keys(entry).length > 0 ? entry : null;
    };
    const cleanKeystone = sanitizeTripPhoto(trip.keystonePhoto, 280000);
    const cleaned = {
      ...trip,
      id: trip.id || `trip_${Date.now()}`,
      ...(cleanKeystone ? { keystonePhoto: cleanKeystone } : {}),
      stops: (trip.stops || []).map(({ photos, ...rest }) => {
        const keptPhotos = Array.isArray(photos)
          ? photos.map(ph => sanitizeTripPhoto(ph, 220000)).filter(Boolean)
          : [];
        return {
          ...rest,
          ...(keptPhotos.length > 0 ? { photos: keptPhotos } : {}),
          ...(Array.isArray(photos) && photos.length > 0 ? { photoCount: photos.length } : {}),
        };
      }),
    };
    if (!cleanKeystone) delete cleaned.keystonePhoto;
    cur.draft.trips = [...cur.draft.trips.filter(t => t.id !== cleaned.id), cleaned];
    cur.tree.trips = [...(cur.tree.trips || []).filter(t => t.id !== cleaned.id), trip];
    this._persistLocalIfNeeded(cur);
    return this.getDraftCount();
  }

  addDraftWork(personId, work, { stageInDraft = true } = {}) {
    const { vault: cur, localPersonId: pid, person: p } = this.resolvePersonVault(personId);
    if (!cur || !work || !p) return 0;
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
      if (!cur.draft.works[pid]) cur.draft.works[pid] = [];
      cur.draft.works[pid].push(rec);
    }
    p.works = [...(p.works || []), rec];
    this._persistLocalIfNeeded(cur);
    return this.getDraftCount();
  }

  setDraftPortrait(personId, dataUrl, { stageInDraft = true } = {}) {
    const { vault: cur, localPersonId: pid, person: p } = this.resolvePersonVault(personId);
    if (!cur || !p) return 0;
    p.photoDataUrl = dataUrl;
    if (stageInDraft) cur.draft.portraits[pid] = dataUrl;
    this._persistLocalIfNeeded(cur);
    return this.getDraftCount();
  }

  addDraftPerson({ personRecord, familyRecord, vaultId = '' }, { stageInDraft = true } = {}) {
    const cur = (vaultId && this.vaults.get(vaultId)) || this.getActive();
    if (!cur || (!personRecord && !familyRecord)) return 0;
    if (stageInDraft) {
      cur.draft.newPeople = cur.draft.newPeople || [];
      cur.draft.newFamilies = cur.draft.newFamilies || [];
      if (personRecord) cur.draft.newPeople.push(personRecord);
      if (familyRecord) {
        cur.draft.newFamilies = [...cur.draft.newFamilies.filter(f => f.id !== familyRecord.id), familyRecord];
      }
    }
    this._persistLocalIfNeeded(cur);
    return this.getDraftCount();
  }

  editDraftPerson(personId, patchEntry, { stageInDraft = true } = {}) {
    const { vault: cur, localPersonId: pid } = this.resolvePersonVault(personId);
    if (!cur || !pid || !patchEntry) return 0;
    if (stageInDraft) {
      const existing = cur.draft.patches[pid] || {};
      const mergedEvents = [...(existing.events || []), ...(patchEntry.events || [])];
      cur.draft.patches[pid] = {
        ...existing,
        ...patchEntry,
        ...(mergedEvents.length ? { events: mergedEvents } : {}),
      };
    }
    this._persistLocalIfNeeded(cur);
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
    this._persistLocalIfNeeded(cur);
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
