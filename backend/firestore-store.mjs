/**
 * firestore-store.mjs — Vault Allowlist, RBAC, Dynamic Short QR Shares & User Preferences Store.
 * Provides:
 * - createMemoryStore() for local testing & automated TDD
 * - createFirestoreStore() using Cloud Run Application Default Credentials + Firestore REST API
 *   targeting a named Enterprise database (zero heavy npm SDK dependencies!)
 */

import crypto from 'node:crypto';

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function randomShortCode() {
  return crypto.randomBytes(4).toString('base64url').replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 6) || 'tree01';
}

export function createMemoryStore(initialVaults = []) {
  const vaults = new Map();
  const shares = new Map();
  const prefsByEmail = new Map();

  for (const v of initialVaults) {
    const members = new Map();
    for (const m of v.members || []) {
      const em = normalizeEmail(m.email);
      if (em) members.set(em, { email: em, role: m.role || 'contributor', personId: m.personId || null, status: m.status || 'active', invitedAt: m.invitedAt || new Date().toISOString() });
    }
    vaults.set(v.vaultId, {
      vaultId: v.vaultId,
      title: v.title || v.vaultId,
      repo: v.repo,
      defaultBranch: v.defaultBranch || 'main',
      members,
    });
  }

  return {
    async listVaultsForEmail(email) {
      const em = normalizeEmail(email);
      const out = [];
      for (const v of vaults.values()) {
        const mem = v.members.get(em);
        if (mem) out.push({ vaultId: v.vaultId, title: v.title, role: mem.role, personId: mem.personId, status: mem.status });
      }
      return out;
    },
    async getVault(vaultId) { return vaults.get(vaultId) || null; },
    async findVaultByRepo(repo) {
      const target = String(repo || '').trim().toLowerCase();
      if (!target) return null;
      for (const v of vaults.values()) {
        if (String(v.repo || '').trim().toLowerCase() === target) return v;
      }
      return null;
    },
    async isAnyVaultAdmin(email) {
      const em = normalizeEmail(email);
      if (!em) return false;
      for (const v of vaults.values()) {
        if (v.members.get(em)?.role === 'admin') return true;
      }
      return false;
    },
    async createVault({ vaultId, title, repo, defaultBranch = 'main', admins = [], invites = [], createdBy = '' }) {
      const vid = String(vaultId || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
      if (!vid) throw new Error('Valid vaultId required');
      if (!repo || !String(repo).includes('/')) throw new Error('Valid GitHub repo (owner/name) required');
      const members = new Map();
      const now = new Date().toISOString();
      const adminList = Array.from(new Set([createdBy, ...(admins || [])].map(normalizeEmail).filter(e => e && e.includes('@'))));
      for (const em of adminList) {
        members.set(em, { email: em, role: 'admin', personId: null, status: em === normalizeEmail(createdBy) ? 'active' : 'invited', invitedBy: normalizeEmail(createdBy), invitedAt: now });
      }
      for (const inv of invites || []) {
        const em = normalizeEmail(typeof inv === 'string' ? inv : inv?.email);
        if (!em || !em.includes('@') || members.has(em)) continue;
        const role = ['admin', 'contributor', 'viewer'].includes(inv?.role) ? inv.role : 'contributor';
        members.set(em, { email: em, role, personId: inv?.personId || null, status: 'invited', invitedBy: normalizeEmail(createdBy), invitedAt: now });
      }
      const rec = { vaultId: vid, title: title || vid, repo: String(repo).trim(), defaultBranch, createdBy: normalizeEmail(createdBy), createdAt: now, members };
      vaults.set(vid, rec);
      return { vaultId: vid, title: rec.title, repo: rec.repo, defaultBranch, members: Array.from(members.values()) };
    },
    async getMembership(vaultId, email) {
      const v = vaults.get(vaultId);
      return v ? (v.members.get(normalizeEmail(email)) || null) : null;
    },
    async listMembers(vaultId) {
      const v = vaults.get(vaultId);
      return v ? Array.from(v.members.values()) : [];
    },
    async upsertMember(vaultId, { email, role, personId, invitedBy = '', status = 'invited' }) {
      const v = vaults.get(vaultId);
      if (!v) throw new Error('Vault not found');
      const em = normalizeEmail(email);
      if (!em || !em.includes('@')) throw new Error('Valid email required');
      const existing = v.members.get(em);
      const nextRole = role && ['admin', 'contributor', 'viewer'].includes(role)
        ? role
        : (existing?.role || 'contributor');
      const nextPersonId = personId !== undefined ? (personId || null) : (existing?.personId ?? null);
      const rec = {
        email: em,
        role: nextRole,
        personId: nextPersonId,
        status: existing?.status === 'active' ? 'active' : status,
        invitedBy: invitedBy || existing?.invitedBy || '',
        invitedAt: existing?.invitedAt || new Date().toISOString(),
      };
      v.members.set(em, rec);
      return rec;
    },
    async removeMember(vaultId, email) {
      const v = vaults.get(vaultId);
      if (!v) throw new Error('Vault not found');
      const em = normalizeEmail(email);
      const existing = v.members.get(em);
      if (!existing) return false;
      if (existing.role === 'admin' && Array.from(v.members.values()).filter(m => m.role === 'admin').length <= 1) {
        throw new Error('Cannot remove the last admin of a family vault');
      }
      return v.members.delete(em);
    },
    async createShare(spec, createdBy = 'anonymous') {
      const code = spec.code ? String(spec.code).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24) : randomShortCode();
      const rec = {
        code,
        vaults: Array.isArray(spec.vaults) ? spec.vaults : [],
        rootId: spec.rootId || null,
        view: spec.view || 'pedigree',
        generations: spec.generations ?? null,
        theme: spec.theme || null,
        crestPack: spec.crestPack || null,
        prefMode: spec.prefMode === 'apply' ? 'apply' : 'suggest',
        timeMachineYear: spec.timeMachineYear ?? null,
        tripId: spec.tripId || null,
        theater: Boolean(spec.theater),
        tour: Boolean(spec.tour),
        maskLiving: spec.maskLiving ?? null,
        createdBy: normalizeEmail(createdBy) || 'public',
        updatedAt: new Date().toISOString(),
      };
      shares.set(code, rec);
      return rec;
    },
    async getShare(code) {
      return shares.get(String(code || '').toLowerCase()) || null;
    },
    async getUserPrefs(email) {
      return prefsByEmail.get(normalizeEmail(email)) || null;
    },
    async saveUserPrefs(email, prefs) {
      const em = normalizeEmail(email);
      const rec = { ...prefs, updatedAt: new Date().toISOString() };
      prefsByEmail.set(em, rec);
      return rec;
    },
    async appendAuditEvent(vaultId, evt = {}) {
      const v = vaults.get(vaultId);
      if (!v) return null;
      if (!Array.isArray(v.auditLog)) v.auditLog = [];
      const rec = {
        id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        at: new Date().toISOString(),
        actor: normalizeEmail(evt.actor || ''),
        action: String(evt.action || 'event'),
        detail: String(evt.detail || ''),
      };
      v.auditLog.unshift(rec);
      if (v.auditLog.length > 200) v.auditLog.length = 200;
      return rec;
    },
    async listAuditEvents(vaultId, limit = 50) {
      const v = vaults.get(vaultId);
      return (v?.auditLog || []).slice(0, limit);
    },
    async createFeedback(vaultId, item = {}) {
      const v = vaults.get(vaultId);
      if (!v) throw new Error('Vault not found');
      if (!Array.isArray(v.feedback)) v.feedback = [];
      const now = new Date().toISOString();
      const id = String(item.id || `fb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const rec = {
        id,
        vaultId,
        category: String(item.category || 'bug'),
        summary: String(item.summary || '').slice(0, 180),
        message: String(item.message || '').slice(0, 4000),
        status: 'open',
        reporterEmail: normalizeEmail(item.reporterEmail || ''),
        reporterName: String(item.reporterName || '').slice(0, 120),
        context: item.context && typeof item.context === 'object' ? item.context : {},
        screenshotPath: String(item.screenshotPath || ''),
        screenshotPreview: String(item.screenshotPreview || '').slice(0, 380000),
        reportPath: String(item.reportPath || ''),
        issueUrl: String(item.issueUrl || ''),
        issueNumber: item.issueNumber || null,
        adminNote: '',
        resolvedBy: '',
        resolvedAt: '',
        createdAt: item.createdAt || now,
        updatedAt: now,
      };
      v.feedback.unshift(rec);
      if (v.feedback.length > 200) v.feedback.length = 200;
      return rec;
    },
    async listFeedback(vaultId, limit = 60) {
      const v = vaults.get(vaultId);
      return (v?.feedback || []).slice(0, limit);
    },
    async updateFeedbackStatus(vaultId, feedbackId, { status, resolvedBy = '', adminNote } = {}) {
      const v = vaults.get(vaultId);
      if (!v || !Array.isArray(v.feedback)) return null;
      const rec = v.feedback.find(f => f.id === feedbackId);
      if (!rec) return null;
      const now = new Date().toISOString();
      if (status === 'open' || status === 'resolved') {
        rec.status = status;
        rec.resolvedBy = status === 'resolved' ? normalizeEmail(resolvedBy) : '';
        rec.resolvedAt = status === 'resolved' ? now : '';
      }
      if (adminNote !== undefined) rec.adminNote = String(adminNote || '').slice(0, 1000);
      rec.updatedAt = now;
      return rec;
    },
  };
}

export function createFirestoreStore({ projectId, database = 'family-tree-studio-db', fetcher = fetch }) {
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${encodeURIComponent(database)}/documents`;

  async function getAccessToken() {
    if (process.env.GOOGLE_CLOUD_ACCESS_TOKEN) return process.env.GOOGLE_CLOUD_ACCESS_TOKEN;
    const res = await fetcher(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      { headers: { 'Metadata-Flavor': 'Google' } }
    );
    if (!res.ok) throw new Error('Unable to acquire Cloud Run ADC token for Firestore');
    const data = await res.json();
    return data.access_token;
  }

  function decodeVal(v) {
    if ('stringValue' in v) return v.stringValue;
    if ('booleanValue' in v) return v.booleanValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return Number(v.doubleValue);
    if ('nullValue' in v) return null;
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(decodeVal);
    if ('mapValue' in v) return decodeFields(v.mapValue.fields || {});
    return null;
  }

  function decodeFields(fields = {}) {
    const out = {};
    for (const [k, v] of Object.entries(fields)) out[k] = decodeVal(v);
    return out;
  }

  function encodeVal(v) {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(encodeVal) } };
    if (typeof v === 'object') return { mapValue: { fields: encodeFields(v).fields } };
    return { stringValue: String(v) };
  }

  function encodeFields(obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj)) fields[k] = encodeVal(v);
    return { fields };
  }

  async function fsReq(path, opts = {}) {
    const tok = await getAccessToken();
    const res = await fetcher(`${baseUrl}${path}`, {
      ...opts,
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Firestore ${res.status}: ${await res.text()}`);
    return res.status === 204 ? null : res.json();
  }

  return {
    async getVault(vaultId) {
      const doc = await fsReq(`/vaults/${encodeURIComponent(vaultId)}`);
      return doc ? { vaultId, ...decodeFields(doc.fields) } : null;
    },
    async findVaultByRepo(repo) {
      const target = String(repo || '').trim().toLowerCase();
      if (!target) return null;
      const all = await fsReq('/vaults?pageSize=200');
      for (const d of all?.documents || []) {
        const v = decodeFields(d.fields);
        if (String(v.repo || '').trim().toLowerCase() === target) {
          return { vaultId: d.name.split('/').pop(), ...v };
        }
      }
      return null;
    },
    async isAnyVaultAdmin(email) {
      const em = normalizeEmail(email);
      if (!em) return false;
      const vaults = await this.listVaultsForEmail(em);
      return vaults.some(v => v.role === 'admin');
    },
    async createVault({ vaultId, title, repo, defaultBranch = 'main', admins = [], invites = [], createdBy = '' }) {
      const vid = String(vaultId || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
      if (!vid) throw new Error('Valid vaultId required');
      if (!repo || !String(repo).includes('/')) throw new Error('Valid GitHub repo (owner/name) required');
      const now = new Date().toISOString();
      const vaultRec = { vaultId: vid, title: title || vid, repo: String(repo).trim(), defaultBranch, createdBy: normalizeEmail(createdBy), createdAt: now };
      await fsReq(`/vaults/${encodeURIComponent(vid)}`, {
        method: 'PATCH',
        body: JSON.stringify(encodeFields(vaultRec)),
      });
      const addedMembers = [];
      const seen = new Set();
      const adminList = Array.from(new Set([createdBy, ...(admins || [])].map(normalizeEmail).filter(e => e && e.includes('@'))));
      for (const em of adminList) {
        seen.add(em);
        addedMembers.push(await this.upsertMember(vid, {
          email: em,
          role: 'admin',
          personId: null,
          invitedBy: normalizeEmail(createdBy),
          status: em === normalizeEmail(createdBy) ? 'active' : 'invited',
        }));
      }
      for (const inv of invites || []) {
        const em = normalizeEmail(typeof inv === 'string' ? inv : inv?.email);
        if (!em || !em.includes('@') || seen.has(em)) continue;
        seen.add(em);
        addedMembers.push(await this.upsertMember(vid, {
          email: em,
          role: ['admin', 'contributor', 'viewer'].includes(inv?.role) ? inv.role : 'contributor',
          personId: inv?.personId || null,
          invitedBy: normalizeEmail(createdBy),
          status: 'invited',
        }));
      }
      return { ...vaultRec, members: addedMembers };
    },
    async getMembership(vaultId, email) {
      const em = normalizeEmail(email);
      const doc = await fsReq(`/vaults/${encodeURIComponent(vaultId)}/members/${encodeURIComponent(em)}`);
      return doc ? decodeFields(doc.fields) : null;
    },
    async listMembers(vaultId) {
      const data = await fsReq(`/vaults/${encodeURIComponent(vaultId)}/members?pageSize=200`);
      return (data?.documents || []).map(d => decodeFields(d.fields));
    },
    async listVaultsForEmail(email) {
      const em = normalizeEmail(email);
      const all = await fsReq('/vaults?pageSize=50');
      const out = [];
      for (const d of all?.documents || []) {
        const v = decodeFields(d.fields);
        const vaultId = d.name.split('/').pop();
        const mem = await this.getMembership(vaultId, em);
        if (mem) out.push({ vaultId, title: v.title || vaultId, role: mem.role, personId: mem.personId || null, status: mem.status || 'active' });
      }
      return out;
    },
    async upsertMember(vaultId, { email, role, personId, invitedBy = '', status = 'invited' }) {
      const em = normalizeEmail(email);
      if (!em || !em.includes('@')) throw new Error('Valid email required');
      const existing = await this.getMembership(vaultId, em);
      const nextRole = role && ['admin', 'contributor', 'viewer'].includes(role)
        ? role
        : (existing?.role || 'contributor');
      const nextPersonId = personId !== undefined ? (personId || null) : (existing?.personId ?? null);
      const rec = {
        email: em,
        role: nextRole,
        personId: nextPersonId,
        status: existing?.status === 'active' ? 'active' : status,
        invitedBy: invitedBy || existing?.invitedBy || '',
        invitedAt: existing?.invitedAt || new Date().toISOString(),
      };
      await fsReq(`/vaults/${encodeURIComponent(vaultId)}/members/${encodeURIComponent(em)}`, {
        method: 'PATCH',
        body: JSON.stringify(encodeFields(rec)),
      });
      return rec;
    },
    async removeMember(vaultId, email) {
      const em = normalizeEmail(email);
      const members = await this.listMembers(vaultId);
      const existing = members.find(m => m.email === em);
      if (!existing) return false;
      if (existing.role === 'admin' && members.filter(m => m.role === 'admin').length <= 1) {
        throw new Error('Cannot remove the last admin of a family vault');
      }
      await fsReq(`/vaults/${encodeURIComponent(vaultId)}/members/${encodeURIComponent(em)}`, { method: 'DELETE' });
      return true;
    },
    async createShare(spec, createdBy = 'public') {
      const code = spec.code ? String(spec.code).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24) : randomShortCode();
      const rec = {
        code,
        vaults: Array.isArray(spec.vaults) ? spec.vaults : [],
        rootId: spec.rootId || null,
        view: spec.view || 'pedigree',
        generations: spec.generations ?? null,
        theme: spec.theme || null,
        crestPack: spec.crestPack || null,
        prefMode: spec.prefMode === 'apply' ? 'apply' : 'suggest',
        timeMachineYear: spec.timeMachineYear ?? null,
        tripId: spec.tripId || null,
        theater: Boolean(spec.theater),
        tour: Boolean(spec.tour),
        maskLiving: spec.maskLiving ?? null,
        createdBy: normalizeEmail(createdBy) || 'public',
        updatedAt: new Date().toISOString(),
      };
      await fsReq(`/shares/${encodeURIComponent(code)}`, {
        method: 'PATCH',
        body: JSON.stringify(encodeFields(rec)),
      });
      return rec;
    },
    async getShare(code) {
      const doc = await fsReq(`/shares/${encodeURIComponent(String(code || '').toLowerCase())}`);
      return doc ? decodeFields(doc.fields) : null;
    },
    async getUserPrefs(email) {
      const doc = await fsReq(`/user_prefs/${encodeURIComponent(normalizeEmail(email))}`);
      return doc ? decodeFields(doc.fields) : null;
    },
    async saveUserPrefs(email, prefs) {
      const rec = { ...prefs, updatedAt: new Date().toISOString() };
      await fsReq(`/user_prefs/${encodeURIComponent(normalizeEmail(email))}`, {
        method: 'PATCH',
        body: JSON.stringify(encodeFields(rec)),
      });
      return rec;
    },
    async appendAuditEvent(vaultId, evt = {}) {
      try {
        const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const rec = {
          id,
          at: new Date().toISOString(),
          actor: normalizeEmail(evt.actor || ''),
          action: String(evt.action || 'event'),
          detail: String(evt.detail || ''),
        };
        await fsReq(`/vaults/${encodeURIComponent(vaultId)}/audit/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify(encodeFields(rec)),
        });
        return rec;
      } catch {
        return null;
      }
    },
    async listAuditEvents(vaultId, limit = 50) {
      const data = await fsReq(`/vaults/${encodeURIComponent(vaultId)}/audit?pageSize=${Math.min(100, limit)}`);
      return (data?.documents || [])
        .map(d => decodeFields(d.fields))
        .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
        .slice(0, limit);
    },
    async createFeedback(vaultId, item = {}) {
      const now = new Date().toISOString();
      const id = String(item.id || `fb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const rec = {
        id,
        vaultId,
        category: String(item.category || 'bug'),
        summary: String(item.summary || '').slice(0, 180),
        message: String(item.message || '').slice(0, 4000),
        status: 'open',
        reporterEmail: normalizeEmail(item.reporterEmail || ''),
        reporterName: String(item.reporterName || '').slice(0, 120),
        contextJson: JSON.stringify(item.context && typeof item.context === 'object' ? item.context : {}).slice(0, 16000),
        screenshotPath: String(item.screenshotPath || ''),
        screenshotPreview: String(item.screenshotPreview || '').slice(0, 380000),
        reportPath: String(item.reportPath || ''),
        issueUrl: String(item.issueUrl || ''),
        issueNumber: item.issueNumber || null,
        adminNote: '',
        resolvedBy: '',
        resolvedAt: '',
        createdAt: item.createdAt || now,
        updatedAt: now,
      };
      await fsReq(`/vaults/${encodeURIComponent(vaultId)}/feedback/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(encodeFields(rec)),
      });
      const { contextJson, ...rest } = rec;
      return { ...rest, context: item.context && typeof item.context === 'object' ? item.context : {} };
    },
    async listFeedback(vaultId, limit = 60) {
      const data = await fsReq(`/vaults/${encodeURIComponent(vaultId)}/feedback?pageSize=${Math.min(100, limit)}`);
      return (data?.documents || [])
        .map(d => {
          const f = decodeFields(d.fields);
          let context = {};
          if (typeof f.contextJson === 'string' && f.contextJson) {
            try { context = JSON.parse(f.contextJson); } catch {}
          } else if (f.context && typeof f.context === 'object') {
            context = f.context;
          }
          const { contextJson, ...rest } = f;
          return { ...rest, context };
        })
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, limit);
    },
    async updateFeedbackStatus(vaultId, feedbackId, { status, resolvedBy = '', adminNote } = {}) {
      const docPath = `/vaults/${encodeURIComponent(vaultId)}/feedback/${encodeURIComponent(feedbackId)}`;
      const existingDoc = await fsReq(docPath);
      if (!existingDoc) return null;
      const rec = decodeFields(existingDoc.fields);
      const now = new Date().toISOString();
      if (status === 'open' || status === 'resolved') {
        rec.status = status;
        rec.resolvedBy = status === 'resolved' ? normalizeEmail(resolvedBy) : '';
        rec.resolvedAt = status === 'resolved' ? now : '';
      }
      if (adminNote !== undefined) rec.adminNote = String(adminNote || '').slice(0, 1000);
      rec.updatedAt = now;
      await fsReq(docPath, {
        method: 'PATCH',
        body: JSON.stringify(encodeFields(rec)),
      });
      let context = {};
      if (typeof rec.contextJson === 'string' && rec.contextJson) {
        try { context = JSON.parse(rec.contextJson); } catch {}
      }
      const { contextJson, ...rest } = rec;
      return { ...rest, context };
    },
  };
}
