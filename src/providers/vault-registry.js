/**
 * vault-registry.js — Pluggable Multi-Tree Vault Registry & Local Draft Basket.
 * Supports:
 * - Loading the canonical Shire Demo Vault from ./vaults/shire-demo/ via vault-loader.js
 *   (with automatic offline bundle fallback when opened from file://)
 * - Loading any local .ged file from disk
 * - Loading any public GitHub / static Vault URL through the exact same manifest loader
 * - Federated RAM-only joins across multiple loaded vaults
 * - Per-vault incremental Draft Basket (stories, facts, portraits, pets)
 */

import { parseGedcom } from '../core/gedcom-parser.js';
import { applyVaultSidecars, federateVaults } from '../core/vault-merger.js';
import { loadVaultFromBaseUrl, loadVaultFromBundle } from './vault-loader.js';

export const DEFAULT_DEMO_VAULT_URL = './vaults/shire-demo';

export class VaultRegistry {
  constructor() {
    this.vaults = new Map(); // vaultId -> { id, label, kind, sourceUrl, manifest, tree, draft, admins, modules }
    this.activeVaultId = null;
    this.bridges = [];
  }

  _registerLoadedVault(loaded, activate = true) {
    const entry = {
      ...loaded,
      draft: { stories: {}, patches: {}, pets: [], portraits: {} },
    };
    this.vaults.set(entry.id, entry);
    if (activate || !this.activeVaultId) {
      this.activeVaultId = entry.id;
    }
    return entry;
  }

  async loadDemoVault(baseUrl = DEFAULT_DEMO_VAULT_URL, options = {}) {
    // 1. Primary path: load real file-backed vault (tree.manifest.json + tree.ged + sidecars + JPEGs!)
    try {
      const loaded = await loadVaultFromBaseUrl(baseUrl, options);
      return this._registerLoadedVault(loaded, true);
    } catch (err) {
      // 2. Air-gapped file:// fallback generated directly from vaults/shire-demo/ by scripts/bundle-offline.py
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
      draft: { stories: {}, patches: {}, pets: [], portraits: {} },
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

  getFederatedView(vaultIds, bridges = []) {
    const trees = vaultIds.map(id => this.vaults.get(id)?.tree).filter(Boolean);
    return federateVaults(trees, bridges);
  }

  addDraftStory(personId, story) {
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
      body: story.body?.trim() || '',
      audioDataUrl: story.audioDataUrl || null,
      _draft: true,
    };
    if (!cur.draft.stories[personId]) cur.draft.stories[personId] = [];
    cur.draft.stories[personId].push(rec);
    p.stories = [...(p.stories || []), rec];
    return this.getDraftCount();
  }

  addDraftFact(personId, fact) {
    const cur = this.getActive();
    if (!cur) return 0;
    const p = cur.tree.individuals.get(personId);
    if (!p) return 0;
    if (!cur.draft.patches[personId]) cur.draft.patches[personId] = { events: [] };
    cur.draft.patches[personId].events.push(fact);
    applyVaultSidecars(cur.tree, { patches: { [personId]: { events: [fact] } } });
    return this.getDraftCount();
  }

  addDraftPet(personId, pet) {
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
      _draft: true,
    };
    cur.draft.pets.push(rec);
    cur.tree.pets.push(rec);
    p.pets = [...(p.pets || []), rec];
    return this.getDraftCount();
  }

  setDraftPortrait(personId, dataUrl) {
    const cur = this.getActive();
    if (!cur) return 0;
    const p = cur.tree.individuals.get(personId);
    if (!p) return 0;
    p.photoDataUrl = dataUrl;
    cur.draft.portraits[personId] = dataUrl;
    return this.getDraftCount();
  }

  getDraftCount() {
    const cur = this.getActive();
    if (!cur) return 0;
    const st = Object.values(cur.draft.stories).reduce((a, b) => a + b.length, 0);
    const ev = Object.values(cur.draft.patches).reduce((a, b) => a + (b.events?.length || 0), 0);
    const pt = cur.draft.pets.length;
    const ph = Object.keys(cur.draft.portraits).length;
    return st + ev + pt + ph;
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
