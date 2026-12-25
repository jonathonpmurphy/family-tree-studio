/**
 * cloud-bridge-client.js — Browser Client for the Cloud Run Auth, Archive & GitHub Bridge.
 * Connects Family Tree Studio to private cloud archives and private GitHub repositories:
 * - Stores user-configured server URL and session token
 * - Creates an authenticated fetcher compatible with loadVaultFromBaseUrl()
 * - Connects personal or organization GitHub accounts for private repo creation
 * - Submits draft changes and powers the Admin Pull Request Queue & Invite Manager
 */

const BRIDGE_CFG_KEY = 'fts_cloud_bridge_cfg_v1';

export class CloudBridgeClient {
  constructor() {
    this.config = this._loadConfig();
    this.idToken = null;
    this.profile = null;
    this._tokenRefresher = null;
    this._refreshPromise = null;
  }

  _loadConfig() {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(BRIDGE_CFG_KEY) : null;
      return raw ? JSON.parse(raw) : { bridgeUrl: '' };
    } catch {
      return { bridgeUrl: '' };
    }
  }

  setBridgeUrl(url) {
    this.config.bridgeUrl = String(url || '').trim().replace(/\/+$/, '');
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(BRIDGE_CFG_KEY, JSON.stringify(this.config));
    } catch {}
  }

  getBridgeUrl() {
    return this.config.bridgeUrl || '';
  }

  isConfigured() {
    return Boolean(this.config.bridgeUrl);
  }

  isAuthenticated() {
    return Boolean(this.config.bridgeUrl && this.idToken);
  }

  setSession(idToken, profile = null) {
    this.idToken = idToken || null;
    this.profile = profile;
  }

  setTokenRefresher(fn) {
    this._tokenRefresher = typeof fn === 'function' ? fn : null;
  }

  getAuthFetcher() {
    return async (url, opts = {}) => {
      const doFetch = (tok) => fetch(url, {
        ...opts,
        headers: {
          ...(opts.headers || {}),
          ...(tok ? { Authorization: `Bearer ${tok}` } : {}),
        },
      });
      const sentToken = this.idToken;
      let res = await doFetch(sentToken);
      if (res.status === 401 && this._tokenRefresher) {
        if (!this._refreshPromise) {
          this._refreshPromise = Promise.resolve()
            .then(() => this._tokenRefresher())
            .catch(() => null)
            .finally(() => { this._refreshPromise = null; });
        }
        const fresh = await this._refreshPromise;
        if (fresh && fresh !== sentToken) {
          this.idToken = fresh;
          res = await doFetch(fresh);
        }
      }
      return res;
    };
  }

  async _apiJson(path, opts = {}) {
    if (!this.config.bridgeUrl) throw new Error('Cloud Bridge URL not configured');
    const res = await this.getAuthFetcher()(`${this.config.bridgeUrl}${path}`, {
      ...opts,
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  async getMe() {
    const me = await this._apiJson('/api/me');
    this.profile = me;
    return me;
  }

  async getPrefs() {
    return this._apiJson('/api/prefs');
  }

  async savePrefs(prefs) {
    return this._apiJson('/api/prefs', {
      method: 'PUT',
      body: JSON.stringify({ prefs }),
    });
  }

  vaultFileBaseUrl(vaultId) {
    return `${this.config.bridgeUrl}/api/vaults/${encodeURIComponent(vaultId)}/file`;
  }

  async submitDraftPr(vaultId, draft, { autoMerge = false } = {}) {
    return this._apiJson(`/api/vaults/${encodeURIComponent(vaultId)}/submit-pr`, {
      method: 'POST',
      body: JSON.stringify({ draft, ...(autoMerge ? { autoMerge: true } : {}) }),
    });
  }

  async listOpenPrs(vaultId) {
    return this._apiJson(`/api/vaults/${encodeURIComponent(vaultId)}/prs`);
  }

  async reviewPr(vaultId, prNumber, action, comment = '') {
    return this._apiJson(`/api/vaults/${encodeURIComponent(vaultId)}/prs/${prNumber}/review`, {
      method: 'POST',
      body: JSON.stringify({ action, comment }),
    });
  }

  async listMembers(vaultId) {
    return this._apiJson(`/api/vaults/${encodeURIComponent(vaultId)}/members`);
  }

  async listAuditEvents(vaultId) {
    return this._apiJson(`/api/vaults/${encodeURIComponent(vaultId)}/audit`);
  }

  async inviteMembers(vaultId, invites) {
    return this._apiJson(`/api/vaults/${encodeURIComponent(vaultId)}/invites`, {
      method: 'POST',
      body: JSON.stringify({ invites }),
    });
  }

  async updateMember(vaultId, email, patch) {
    return this._apiJson(`/api/vaults/${encodeURIComponent(vaultId)}/members/${encodeURIComponent(email)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }

  async revokeMember(vaultId, email) {
    return this._apiJson(`/api/vaults/${encodeURIComponent(vaultId)}/members/${encodeURIComponent(email)}`, {
      method: 'DELETE',
    });
  }

  async getVaultCapabilities() {
    return this._apiJson('/api/vaults/capabilities');
  }

  async getGitHubStatus() {
    return this._apiJson('/api/github/status');
  }

  async initGitHubOAuthPopup() {
    return this._apiJson('/api/github/oauth/init', { method: 'POST', body: '{}' });
  }

  async startGitHubDeviceFlow(clientId = '') {
    return this._apiJson('/api/github/device/start', {
      method: 'POST',
      body: JSON.stringify(clientId ? { clientId } : {}),
    });
  }

  async pollGitHubDeviceFlow(flowId) {
    return this._apiJson('/api/github/device/poll', {
      method: 'POST',
      body: JSON.stringify({ flowId }),
    });
  }

  async connectGitHubToken(token) {
    return this._apiJson('/api/github/connect', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });
  }

  async disconnectGitHub() {
    return this._apiJson('/api/github/connect', { method: 'DELETE' });
  }

  async saveGitHubOAuthConfig({ clientId, clientSecret = '' }) {
    return this._apiJson('/api/github/oauth-config', {
      method: 'PUT',
      body: JSON.stringify({ clientId, clientSecret }),
    });
  }

  async createPrivateVault(payload, optionalGithubToken = '') {
    const extraHeaders = optionalGithubToken ? { 'X-GitHub-Token': optionalGithubToken } : {};
    return this._apiJson('/api/vaults/create', {
      method: 'POST',
      headers: extraHeaders,
      body: JSON.stringify(payload),
    });
  }

  async publishDirectPortrait(vaultId, personId, dataUrl) {
    return this._apiJson(`/api/vaults/${encodeURIComponent(vaultId)}/direct-portrait`, {
      method: 'POST',
      body: JSON.stringify({ personId, dataUrl }),
    });
  }

  async submitFeedback(vaultId, payload) {
    return this._apiJson(`/api/vaults/${encodeURIComponent(vaultId)}/feedback`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async listFeedback(vaultId) {
    return this._apiJson(`/api/vaults/${encodeURIComponent(vaultId)}/feedback`);
  }

  async updateFeedback(vaultId, feedbackId, patch) {
    return this._apiJson(`/api/vaults/${encodeURIComponent(vaultId)}/feedback/${encodeURIComponent(feedbackId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }

  async submitAppFeedback(payload) {
    const base = this.config.bridgeUrl || (typeof window !== 'undefined' && window.location?.protocol?.startsWith('http') ? window.location.origin : '');
    if (!base) throw new Error('App feedback endpoint unavailable in offline file:// mode.');
    const headers = {
      'Content-Type': 'application/json',
      ...(this.idToken ? { Authorization: `Bearer ${this.idToken}` } : {}),
    };
    const res = await fetch(`${base}/api/feedback`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Feedback submission failed (${res.status})`);
    return data;
  }

  async listAppFeedback() {
    return this._apiJson('/api/feedback');
  }

  async updateAppFeedback(feedbackId, patch) {
    return this._apiJson(`/api/feedback/${encodeURIComponent(feedbackId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }
}
