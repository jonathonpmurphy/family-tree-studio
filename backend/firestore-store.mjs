/**
 * firestore-store.mjs — Vault Allowlist, RBAC, Dynamic Short QR Shares & User Preferences Store.
 * Provides:
 * - createMemoryStore() for local testing & automated TDD
 * - createFirestoreStore() using Cloud Run Application Default Credentials + Firestore REST API
 *   targeting a named Enterprise database (zero heavy npm SDK dependencies!)
 */

import crypto from 'node:crypto';

function deriveSealKey(secretMaterial = '') {
  const raw = String(
    secretMaterial ||
    process.env.VAULT_TOKEN_SECRET ||
    process.env.GITHUB_TOKEN ||
    process.env.FIREBASE_API_KEY ||
    'fts-dev-seal-key-v1'
  );
  return crypto.createHash('sha256').update(`fts-aes-256-gcm::${raw}`).digest();
}

export function sealSecret(plaintext, secretMaterial = '') {
  const clean = String(plaintext || '');
  if (!clean) return '';
  const key = deriveSealKey(secretMaterial);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${enc.toString('base64url')}`;
}

export function unsealSecret(sealed, secretMaterial = '') {
  const s = String(sealed || '');
  if (!s.startsWith('enc:v1:')) return '';
  const parts = s.split(':');
  if (parts.length !== 5) return '';
  try {
    const key = deriveSealKey(secretMaterial);
    const iv = Buffer.from(parts[2], 'base64url');
    const tag = Buffer.from(parts[3], 'base64url');
    const ct = Buffer.from(parts[4], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function randomShortCode() {
  return crypto.randomBytes(4).toString('base64url').replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 6) || 'tree01';
}

const VAULT_FILE_MIMES = {
  '.json': 'application/json; charset=utf-8',
  '.ged': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.webm': 'audio/webm',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
};

function inferVaultContentType(filePath, explicit = '') {
  if (explicit) return explicit;
  const lower = String(filePath || '').toLowerCase();
  const dot = lower.lastIndexOf('.');
  const ext = dot >= 0 ? lower.slice(dot) : '';
  return VAULT_FILE_MIMES[ext] || 'application/octet-stream';
}

export function createMemoryStore(initialVaults = []) {
  const vaults = new Map();
  const shares = new Map();
  const prefsByEmail = new Map();
  const githubConnections = new Map();
  const systemConfig = new Map();

  for (const v of initialVaults) {
    const members = new Map();
    for (const m of v.members || []) {
      const em = normalizeEmail(m.email);
      if (em) members.set(em, { email: em, role: m.role || 'contributor', personId: m.personId || null, status: m.status || 'active', invitedAt: m.invitedAt || new Date().toISOString() });
    }
    vaults.set(v.vaultId, {
      vaultId: v.vaultId,
      title: v.title || v.vaultId,
      repo: v.repo || `firestore://${v.vaultId}`,
      storage: v.storage || (String(v.repo || '').startsWith('firestore://') ? 'firestore' : 'github'),
      defaultBranch: v.defaultBranch || 'main',
      createdBy: normalizeEmail(v.createdBy || ''),
      encryptedGithubToken: v.encryptedGithubToken || '',
      githubOwner: v.githubOwner || '',
      members,
      files: new Map(),
      prs: new Map(),
    });
  }

  return {
    async listVaultsForEmail(email) {
      const em = normalizeEmail(email);
      const out = [];
      for (const v of vaults.values()) {
        const mem = v.members.get(em);
        if (mem) {
          const storage = v.storage || 'github';
          const repoUrl = (storage === 'github' && v.repo && !String(v.repo).startsWith('firestore://'))
            ? `https://github.com/${v.repo}`
            : '';
          out.push({ vaultId: v.vaultId, title: v.title, role: mem.role, personId: mem.personId, status: mem.status, storage, repoUrl });
        }
      }
      return out;
    },
    async countVaultsCreatedBy(email) {
      const em = normalizeEmail(email);
      if (!em) return 0;
      let count = 0;
      for (const v of vaults.values()) {
        if (v.createdBy === em) count++;
      }
      return count;
    },
    async getVault(vaultId) { return vaults.get(vaultId) || null; },
    async findVaultByRepo(repo) {
      const target = String(repo || '').trim().toLowerCase();
      if (!target || target.startsWith('firestore://')) return null;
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
    async createVault({ vaultId, title, repo, storage = '', defaultBranch = 'main', admins = [], invites = [], createdBy = '', encryptedGithubToken = '', githubOwner = '' }) {
      const vid = String(vaultId || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
      if (!vid) throw new Error('Valid vaultId required');
      const useFirestore = storage === 'firestore' || !repo || String(repo).startsWith('firestore://');
      const resolvedRepo = useFirestore ? `firestore://${vid}` : String(repo).trim();
      if (!useFirestore && !resolvedRepo.includes('/')) throw new Error('Valid GitHub repo (owner/name) required');
      const resolvedStorage = useFirestore ? 'firestore' : 'github';
      const existing = vaults.get(vid);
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
      const rec = {
        vaultId: vid,
        title: title || vid,
        repo: resolvedRepo,
        storage: resolvedStorage,
        defaultBranch,
        createdBy: normalizeEmail(createdBy),
        createdAt: now,
        encryptedGithubToken: encryptedGithubToken ? String(encryptedGithubToken) : '',
        githubOwner: githubOwner ? String(githubOwner) : '',
        members,
        files: existing?.files || new Map(),
        prs: existing?.prs || new Map(),
      };
      vaults.set(vid, rec);
      return { vaultId: vid, title: rec.title, repo: rec.repo, storage: resolvedStorage, defaultBranch, members: Array.from(members.values()) };
    },
    async updateVaultGitHubToken(vaultId, { encryptedGithubToken = '', githubOwner = '' } = {}) {
      const v = vaults.get(vaultId);
      if (!v) return null;
      v.encryptedGithubToken = String(encryptedGithubToken || '');
      if (githubOwner !== undefined) v.githubOwner = String(githubOwner || '');
      return v;
    },
    async putVaultFile(vaultId, filePath, { contentUtf8, contentBase64, contentType = '', message = '', updatedBy = '' } = {}) {
      let v = vaults.get(vaultId);
      if (!v) {
        v = { vaultId, title: vaultId, repo: `firestore://${vaultId}`, storage: 'firestore', defaultBranch: 'main', members: new Map(), files: new Map(), prs: new Map() };
        vaults.set(vaultId, v);
      }
      if (!v.files) v.files = new Map();
      const cleanPath = String(filePath || '').replace(/^\/+/, '');
      const buf = contentBase64 ? Buffer.from(contentBase64, 'base64') : Buffer.from(String(contentUtf8 ?? ''), 'utf8');
      const ct = inferVaultContentType(cleanPath, contentType);
      v.files.set(cleanPath, {
        path: cleanPath,
        buffer: buf,
        contentType: ct,
        size: buf.length,
        message,
        updatedBy: normalizeEmail(updatedBy),
        updatedAt: new Date().toISOString(),
      });
      return { path: cleanPath, size: buf.length, contentType: ct };
    },
    async getVaultFile(vaultId, filePath) {
      const v = vaults.get(vaultId);
      const cleanPath = String(filePath || '').replace(/^\/+/, '');
      const rec = v?.files?.get(cleanPath);
      if (!rec) {
        const err = new Error(`Vault file not found: ${cleanPath}`);
        err.status = 404;
        throw err;
      }
      return { buffer: Buffer.from(rec.buffer), contentType: rec.contentType };
    },
    async createVaultPr(vaultId, { title, body, branchName = '', commits = [], portraitPaths = {}, authorEmail = '', authorName = '' } = {}) {
      const v = vaults.get(vaultId);
      if (!v) throw new Error('Vault not found');
      if (!v.prs) v.prs = new Map();
      let maxNum = 0;
      for (const k of v.prs.keys()) maxNum = Math.max(maxNum, Number(k) || 0);
      const prNumber = maxNum + 1;
      const now = new Date().toISOString();
      const rec = {
        number: prNumber,
        title: String(title || `Contribution #${prNumber}`),
        body: String(body || ''),
        state: 'open',
        url: '',
        branch: String(branchName || `contrib-${prNumber}`),
        authorEmail: normalizeEmail(authorEmail),
        authorName: String(authorName || ''),
        commits: commits.map(c => ({ ...c })),
        portraitPaths: { ...(portraitPaths || {}) },
        createdAt: now,
        updatedAt: now,
      };
      v.prs.set(prNumber, rec);
      return { number: prNumber, html_url: '', title: rec.title, body: rec.body, state: 'open', branch: rec.branch, createdAt: now };
    },
    async listVaultPrs(vaultId, state = 'open') {
      const v = vaults.get(vaultId);
      if (!v?.prs) return [];
      return Array.from(v.prs.values())
        .filter(p => state === 'all' ? true : p.state === state)
        .sort((a, b) => b.number - a.number)
        .map(p => ({
          number: p.number,
          title: p.title,
          body: p.body,
          state: p.state,
          url: p.url || '',
          branch: p.branch || '',
          createdAt: p.createdAt,
        }));
    },
    async getVaultPrDetail(vaultId, prNumber) {
      const v = vaults.get(vaultId);
      return v?.prs?.get(Number(prNumber)) || null;
    },
    async updateVaultPrState(vaultId, prNumber, { state, reviewedBy = '', comment = '' } = {}) {
      const v = vaults.get(vaultId);
      const rec = v?.prs?.get(Number(prNumber));
      if (!rec) return null;
      rec.state = state;
      rec.reviewedBy = normalizeEmail(reviewedBy);
      rec.reviewComment = String(comment || '');
      rec.updatedAt = new Date().toISOString();
      return rec;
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
    async getGithubConnection(email) {
      return githubConnections.get(normalizeEmail(email)) || null;
    },
    async saveGithubConnection(email, conn = {}) {
      const em = normalizeEmail(email);
      if (!em) throw new Error('Valid email required');
      const rec = {
        email: em,
        login: String(conn.login || ''),
        avatarUrl: String(conn.avatarUrl || ''),
        encryptedToken: String(conn.encryptedToken || ''),
        updatedAt: new Date().toISOString(),
      };
      githubConnections.set(em, rec);
      return rec;
    },
    async deleteGithubConnection(email) {
      return githubConnections.delete(normalizeEmail(email));
    },
    async getSystemConfig(key) {
      return systemConfig.get(String(key || '').trim()) || null;
    },
    async saveSystemConfig(key, data = {}) {
      const k = String(key || '').trim();
      if (!k) throw new Error('Config key required');
      const rec = { ...data, updatedAt: new Date().toISOString() };
      systemConfig.set(k, rec);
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
      let v = vaults.get(vaultId);
      if (!v && vaultId === '_app_public') {
        v = { vaultId: '_app_public', title: 'Studio App & Public Repo', members: new Map(), feedback: [], auditLog: [] };
        vaults.set('_app_public', v);
      }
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

  const FILE_CHUNK_CHARS = 680_000;
  const encodePathDocId = (cleanPath) => Buffer.from(cleanPath, 'utf8').toString('base64url') || 'root';

  return {
    async getVault(vaultId) {
      const doc = await fsReq(`/vaults/${encodeURIComponent(vaultId)}`);
      if (!doc) return null;
      const fields = decodeFields(doc.fields);
      return {
        vaultId,
        ...fields,
        storage: fields.storage || (String(fields.repo || '').startsWith('firestore://') ? 'firestore' : 'github'),
      };
    },
    async countVaultsCreatedBy(email) {
      const em = normalizeEmail(email);
      if (!em) return 0;
      const all = await fsReq('/vaults?pageSize=200');
      let count = 0;
      for (const d of all?.documents || []) {
        const v = decodeFields(d.fields);
        if (normalizeEmail(v.createdBy || '') === em) count++;
      }
      return count;
    },
    async findVaultByRepo(repo) {
      const target = String(repo || '').trim().toLowerCase();
      if (!target || target.startsWith('firestore://')) return null;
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
    async createVault({ vaultId, title, repo, storage = '', defaultBranch = 'main', admins = [], invites = [], createdBy = '', encryptedGithubToken = '', githubOwner = '' }) {
      const vid = String(vaultId || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
      if (!vid) throw new Error('Valid vaultId required');
      const useFirestore = storage === 'firestore' || !repo || String(repo).startsWith('firestore://');
      const resolvedRepo = useFirestore ? `firestore://${vid}` : String(repo).trim();
      if (!useFirestore && !resolvedRepo.includes('/')) throw new Error('Valid GitHub repo (owner/name) required');
      const resolvedStorage = useFirestore ? 'firestore' : 'github';
      const now = new Date().toISOString();
      const vaultRec = {
        vaultId: vid,
        title: title || vid,
        repo: resolvedRepo,
        storage: resolvedStorage,
        defaultBranch,
        createdBy: normalizeEmail(createdBy),
        createdAt: now,
        ...(encryptedGithubToken ? { encryptedGithubToken: String(encryptedGithubToken) } : {}),
        ...(githubOwner ? { githubOwner: String(githubOwner) } : {}),
      };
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
      const { encryptedGithubToken: _omit, ...publicRec } = vaultRec;
      return { ...publicRec, members: addedMembers };
    },
    async updateVaultGitHubToken(vaultId, { encryptedGithubToken = '', githubOwner = '' } = {}) {
      const docPath = `/vaults/${encodeURIComponent(vaultId)}`;
      const existing = await fsReq(docPath);
      if (!existing) return null;
      const rec = decodeFields(existing.fields);
      rec.encryptedGithubToken = String(encryptedGithubToken || '');
      if (githubOwner !== undefined) rec.githubOwner = String(githubOwner || '');
      rec.updatedAt = new Date().toISOString();
      await fsReq(docPath, {
        method: 'PATCH',
        body: JSON.stringify(encodeFields(rec)),
      });
      return rec;
    },
    async putVaultFile(vaultId, filePath, { contentUtf8, contentBase64, contentType = '', message = '', updatedBy = '' } = {}) {
      const cleanPath = String(filePath || '').replace(/^\/+/, '');
      const buf = contentBase64 ? Buffer.from(contentBase64, 'base64') : Buffer.from(String(contentUtf8 ?? ''), 'utf8');
      const ct = inferVaultContentType(cleanPath, contentType);
      const b64 = buf.toString('base64');
      const docId = encodePathDocId(cleanPath);
      const now = new Date().toISOString();

      if (b64.length <= FILE_CHUNK_CHARS) {
        await fsReq(`/vaults/${encodeURIComponent(vaultId)}/files/${encodeURIComponent(docId)}`, {
          method: 'PATCH',
          body: JSON.stringify(encodeFields({
            path: cleanPath,
            contentType: ct,
            size: buf.length,
            chunkCount: 0,
            base64: b64,
            message: String(message || '').slice(0, 300),
            updatedBy: normalizeEmail(updatedBy),
            updatedAt: now,
          })),
        });
      } else {
        const chunks = [];
        for (let i = 0; i < b64.length; i += FILE_CHUNK_CHARS) {
          chunks.push(b64.slice(i, i + FILE_CHUNK_CHARS));
        }
        for (let idx = 0; idx < chunks.length; idx++) {
          await fsReq(`/vaults/${encodeURIComponent(vaultId)}/file_chunks/${encodeURIComponent(`${docId}_${idx}`)}`, {
            method: 'PATCH',
            body: JSON.stringify(encodeFields({ idx, data: chunks[idx], updatedAt: now })),
          });
        }
        await fsReq(`/vaults/${encodeURIComponent(vaultId)}/files/${encodeURIComponent(docId)}`, {
          method: 'PATCH',
          body: JSON.stringify(encodeFields({
            path: cleanPath,
            contentType: ct,
            size: buf.length,
            chunkCount: chunks.length,
            base64: '',
            message: String(message || '').slice(0, 300),
            updatedBy: normalizeEmail(updatedBy),
            updatedAt: now,
          })),
        });
      }
      return { path: cleanPath, size: buf.length, contentType: ct };
    },
    async getVaultFile(vaultId, filePath) {
      const cleanPath = String(filePath || '').replace(/^\/+/, '');
      const docId = encodePathDocId(cleanPath);
      const doc = await fsReq(`/vaults/${encodeURIComponent(vaultId)}/files/${encodeURIComponent(docId)}`);
      if (!doc) {
        const err = new Error(`Vault file not found: ${cleanPath}`);
        err.status = 404;
        throw err;
      }
      const meta = decodeFields(doc.fields);
      let b64 = String(meta.base64 || '');
      const chunkCount = Number(meta.chunkCount || 0);
      if (chunkCount > 0) {
        const parts = [];
        for (let idx = 0; idx < chunkCount; idx++) {
          const cDoc = await fsReq(`/vaults/${encodeURIComponent(vaultId)}/file_chunks/${encodeURIComponent(`${docId}_${idx}`)}`);
          if (!cDoc) throw new Error(`Missing chunk ${idx} for ${cleanPath}`);
          parts.push(String(decodeFields(cDoc.fields).data || ''));
        }
        b64 = parts.join('');
      }
      return {
        buffer: Buffer.from(b64, 'base64'),
        contentType: meta.contentType || inferVaultContentType(cleanPath),
      };
    },
    async createVaultPr(vaultId, { title, body, branchName = '', commits = [], portraitPaths = {}, authorEmail = '', authorName = '' } = {}) {
      const existing = await this.listVaultPrs(vaultId, 'all');
      const prNumber = existing.reduce((m, p) => Math.max(m, Number(p.number) || 0), 0) + 1;
      const now = new Date().toISOString();
      const commitsJson = JSON.stringify(commits);
      let chunkCount = 0;
      if (commitsJson.length > FILE_CHUNK_CHARS) {
        const chunks = [];
        for (let i = 0; i < commitsJson.length; i += FILE_CHUNK_CHARS) chunks.push(commitsJson.slice(i, i + FILE_CHUNK_CHARS));
        chunkCount = chunks.length;
        for (let idx = 0; idx < chunks.length; idx++) {
          await fsReq(`/vaults/${encodeURIComponent(vaultId)}/pr_chunks/${encodeURIComponent(`${prNumber}_${idx}`)}`, {
            method: 'PATCH',
            body: JSON.stringify(encodeFields({ idx, data: chunks[idx], updatedAt: now })),
          });
        }
      }
      const rec = {
        number: prNumber,
        title: String(title || `Contribution #${prNumber}`),
        body: String(body || ''),
        state: 'open',
        url: '',
        branch: String(branchName || `contrib-${prNumber}`),
        authorEmail: normalizeEmail(authorEmail),
        authorName: String(authorName || ''),
        commitsJson: chunkCount > 0 ? '' : commitsJson,
        chunkCount,
        portraitPathsJson: JSON.stringify(portraitPaths || {}),
        createdAt: now,
        updatedAt: now,
      };
      await fsReq(`/vaults/${encodeURIComponent(vaultId)}/prs/${encodeURIComponent(String(prNumber))}`, {
        method: 'PATCH',
        body: JSON.stringify(encodeFields(rec)),
      });
      return { number: prNumber, html_url: '', title: rec.title, body: rec.body, state: 'open', branch: rec.branch, createdAt: now };
    },
    async listVaultPrs(vaultId, state = 'open') {
      const data = await fsReq(`/vaults/${encodeURIComponent(vaultId)}/prs?pageSize=100`);
      return (data?.documents || [])
        .map(d => decodeFields(d.fields))
        .filter(p => state === 'all' ? true : p.state === state)
        .sort((a, b) => Number(b.number || 0) - Number(a.number || 0))
        .map(p => ({
          number: Number(p.number),
          title: p.title || '',
          body: p.body || '',
          state: p.state || 'open',
          url: p.url || '',
          branch: p.branch || '',
          createdAt: p.createdAt || '',
        }));
    },
    async getVaultPrDetail(vaultId, prNumber) {
      const doc = await fsReq(`/vaults/${encodeURIComponent(vaultId)}/prs/${encodeURIComponent(String(prNumber))}`);
      if (!doc) return null;
      const f = decodeFields(doc.fields);
      let rawCommits = String(f.commitsJson || '[]');
      const chunkCount = Number(f.chunkCount || 0);
      if (chunkCount > 0) {
        const parts = [];
        for (let idx = 0; idx < chunkCount; idx++) {
          const cDoc = await fsReq(`/vaults/${encodeURIComponent(vaultId)}/pr_chunks/${encodeURIComponent(`${prNumber}_${idx}`)}`);
          if (cDoc) parts.push(String(decodeFields(cDoc.fields).data || ''));
        }
        rawCommits = parts.join('');
      }
      let commits = [];
      let portraitPaths = {};
      try { commits = JSON.parse(rawCommits); } catch {}
      try { portraitPaths = JSON.parse(f.portraitPathsJson || '{}'); } catch {}
      return { ...f, number: Number(f.number), commits, portraitPaths };
    },
    async updateVaultPrState(vaultId, prNumber, { state, reviewedBy = '', comment = '' } = {}) {
      const docPath = `/vaults/${encodeURIComponent(vaultId)}/prs/${encodeURIComponent(String(prNumber))}`;
      const existing = await fsReq(docPath);
      if (!existing) return null;
      const rec = decodeFields(existing.fields);
      rec.state = state;
      rec.reviewedBy = normalizeEmail(reviewedBy);
      rec.reviewComment = String(comment || '');
      rec.updatedAt = new Date().toISOString();
      await fsReq(docPath, {
        method: 'PATCH',
        body: JSON.stringify(encodeFields(rec)),
      });
      return rec;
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
        if (mem) {
          const storage = v.storage || (String(v.repo || '').startsWith('firestore://') ? 'firestore' : 'github');
          const repoUrl = (storage === 'github' && v.repo && !String(v.repo).startsWith('firestore://'))
            ? `https://github.com/${v.repo}`
            : '';
          out.push({
            vaultId,
            title: v.title || vaultId,
            role: mem.role,
            personId: mem.personId || null,
            status: mem.status || 'active',
            storage,
            repoUrl,
          });
        }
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
    async getGithubConnection(email) {
      const doc = await fsReq(`/github_connections/${encodeURIComponent(normalizeEmail(email))}`);
      return doc ? decodeFields(doc.fields) : null;
    },
    async saveGithubConnection(email, conn = {}) {
      const em = normalizeEmail(email);
      if (!em) throw new Error('Valid email required');
      const rec = {
        email: em,
        login: String(conn.login || ''),
        avatarUrl: String(conn.avatarUrl || ''),
        encryptedToken: String(conn.encryptedToken || ''),
        updatedAt: new Date().toISOString(),
      };
      await fsReq(`/github_connections/${encodeURIComponent(em)}`, {
        method: 'PATCH',
        body: JSON.stringify(encodeFields(rec)),
      });
      return rec;
    },
    async deleteGithubConnection(email) {
      const em = normalizeEmail(email);
      if (!em) return false;
      await fsReq(`/github_connections/${encodeURIComponent(em)}`, { method: 'DELETE' });
      return true;
    },
    async getSystemConfig(key) {
      const k = String(key || '').trim();
      if (!k) return null;
      const doc = await fsReq(`/_system_config/${encodeURIComponent(k)}`);
      return doc ? decodeFields(doc.fields) : null;
    },
    async saveSystemConfig(key, data = {}) {
      const k = String(key || '').trim();
      if (!k) throw new Error('Config key required');
      const rec = { ...data, updatedAt: new Date().toISOString() };
      await fsReq(`/_system_config/${encodeURIComponent(k)}`, {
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
