/**
 * browser-github-client.js — Direct Browser-to-GitHub Private Repository Client.
 *
 * Allows any user running a static fork (such as GitHub Pages or localhost without
 * a Cloud Run / Firebase backend) — or anyone preferring not to sign in with Google —
 * to connect their own GitHub account directly in the browser, create a private
 * GitHub repository, commit initial GEDCOM + sidecar files, and stream/update
 * their private repository directly via https://api.github.com (CORS-enabled).
 */

const GH_SESSION_STORAGE_KEY = 'fts_browser_gh_session_v1';
const GH_PERSIST_STORAGE_KEY = 'fts_browser_gh_saved_v1';

function encodeBase64Utf8(str) {
  const bytes = new TextEncoder().encode(String(str ?? ''));
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function ghHeaders(token, extra = {}) {
  const h = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...extra,
  };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

export function getSavedBrowserGitHubSession() {
  try {
    if (typeof sessionStorage !== 'undefined') {
      const s = sessionStorage.getItem(GH_SESSION_STORAGE_KEY);
      if (s) {
        const parsed = JSON.parse(s);
        if (parsed?.token) return { ...parsed, persisted: false };
      }
    }
    if (typeof localStorage !== 'undefined') {
      const l = localStorage.getItem(GH_PERSIST_STORAGE_KEY);
      if (l) {
        const parsed = JSON.parse(l);
        if (parsed?.token) return { ...parsed, persisted: true };
      }
    }
  } catch {}
  return null;
}

export function saveBrowserGitHubSession(session, { rememberOnDevice = false } = {}) {
  const payload = JSON.stringify({
    token: String(session?.token || '').trim(),
    login: String(session?.login || '').trim(),
    avatarUrl: String(session?.avatarUrl || '').trim(),
    orgs: Array.isArray(session?.orgs) ? session.orgs : [],
  });
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(GH_SESSION_STORAGE_KEY, payload);
    }
    if (typeof localStorage !== 'undefined') {
      if (rememberOnDevice) localStorage.setItem(GH_PERSIST_STORAGE_KEY, payload);
      else localStorage.removeItem(GH_PERSIST_STORAGE_KEY);
    }
  } catch {}
}

export function clearBrowserGitHubSession() {
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(GH_SESSION_STORAGE_KEY);
    if (typeof localStorage !== 'undefined') localStorage.removeItem(GH_PERSIST_STORAGE_KEY);
  } catch {}
}

export async function verifyBrowserGitHubToken(token, fetcher = fetch) {
  const clean = String(token || '').trim();
  if (!clean) throw new Error('Paste a GitHub Personal Access Token first.');
  const res = await fetcher('https://api.github.com/user', {
    headers: ghHeaders(clean),
  });
  const user = await res.json().catch(() => ({}));
  if (!res.ok || !user?.login) {
    throw new Error(user?.message || `GitHub rejected that token (${res.status}).`);
  }
  const scopesHeader = res.headers?.get?.('x-oauth-scopes') || '';
  const scopes = scopesHeader.split(',').map(s => s.trim()).filter(Boolean);
  let orgs = [];
  try {
    const orgRes = await fetcher('https://api.github.com/user/orgs?per_page=50', {
      headers: ghHeaders(clean),
    });
    if (orgRes.ok) {
      const orgList = await orgRes.json();
      if (Array.isArray(orgList)) {
        orgs = orgList.map(o => o?.login).filter(Boolean);
      }
    }
  } catch {}
  return {
    connected: true,
    source: 'browser_direct',
    token: clean,
    login: user.login,
    ownerName: user.name || user.login,
    avatarUrl: user.avatar_url || '',
    orgs,
    scopes,
    canCreateRepo: scopes.length === 0 || scopes.includes('repo') || scopes.includes('public_repo'),
  };
}

export async function putBrowserGitHubFile(repo, branch, filePath, { contentUtf8, contentBase64, message }, token, fetcher = fetch) {
  const cleanPath = String(filePath || '').replace(/^\/+/, '');
  const encPath = cleanPath.split('/').map(encodeURIComponent).join('/');
  const apiUrl = `https://api.github.com/repos/${repo}/contents/${encPath}`;

  let existingSha = null;
  const checkRes = await fetcher(`${apiUrl}?ref=${encodeURIComponent(branch || 'main')}`, {
    headers: ghHeaders(token),
  });
  if (checkRes.ok) {
    const existing = await checkRes.json().catch(() => null);
    if (existing?.sha) existingSha = existing.sha;
  }

  const b64 = contentBase64 != null
    ? String(contentBase64).replace(/\s+/g, '')
    : encodeBase64Utf8(contentUtf8 ?? '');

  const body = {
    message: message || `Update ${cleanPath} via Family Tree Studio`,
    content: b64,
    branch: branch || 'main',
  };
  if (existingSha) body.sha = existingSha;

  const putRes = await fetcher(apiUrl, {
    method: 'PUT',
    headers: { ...ghHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await putRes.json().catch(() => ({}));
  if (!putRes.ok) {
    throw new Error(data?.message || `Failed to commit ${cleanPath} (${putRes.status})`);
  }
  return data;
}

/**
 * Creates a new private GitHub repository directly from the browser and commits
 * all initial archive files (`tree.manifest.json`, `tree.ged`, sidecars, `README.md`).
 */
export async function createBrowserPrivateGitHubRepo({
  token,
  repoName,
  organization = '',
  title = 'Family Archive',
  defaultBranch = 'main',
  repoFiles = [],
  fetcher = fetch,
}) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) throw new Error('Connect your GitHub account first.');
  const cleanName = String(repoName || '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-|-$/g, '');
  if (!cleanName) throw new Error('Repository name is required.');

  const endpoint = organization
    ? `https://api.github.com/orgs/${encodeURIComponent(organization)}/repos`
    : 'https://api.github.com/user/repos';

  const createRes = await fetcher(endpoint, {
    method: 'POST',
    headers: { ...ghHeaders(cleanToken), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: cleanName,
      description: `Private family archive for ${title} (Family Tree Studio)`,
      private: true,
      auto_init: false,
    }),
  });
  const repoData = await createRes.json().catch(() => ({}));
  if (!createRes.ok) {
    if (createRes.status === 422) {
      throw new Error(`A GitHub repository named "${cleanName}" already exists on that account. Pick a different repository name.`);
    }
    throw new Error(repoData?.message || `Could not create private GitHub repository (${createRes.status}).`);
  }

  const fullName = repoData.full_name;
  const branch = repoData.default_branch || defaultBranch || 'main';
  const htmlUrl = repoData.html_url || `https://github.com/${fullName}`;

  let committedFiles = 0;
  for (const f of repoFiles) {
    if (!f?.path) continue;
    let contentUtf8 = f.contentUtf8;
    if (f.path === 'tree.manifest.json' && typeof contentUtf8 === 'string') {
      try {
        const mf = JSON.parse(contentUtf8);
        mf.vaultId = cleanName;
        mf.title = title;
        contentUtf8 = JSON.stringify(mf, null, 2) + '\n';
      } catch {}
    }
    await putBrowserGitHubFile(
      fullName,
      branch,
      f.path,
      {
        contentUtf8,
        contentBase64: f.contentBase64,
        message: `init(${cleanName}): seed ${f.path} via Family Tree Studio`,
      },
      cleanToken,
      fetcher
    );
    committedFiles++;
  }

  return {
    ok: true,
    vaultId: cleanName,
    title,
    repo: fullName,
    repoUrl: htmlUrl,
    defaultBranch: branch,
    storage: 'github_direct',
    committedFiles,
  };
}

/**
 * Returns `{ baseUrl, fetcher }` compatible with `registry.loadRemoteVault(baseUrl, { fetcher })`
 * so private GitHub repositories stream directly in the browser via GitHub's CORS-enabled Contents API.
 */
export function buildBrowserGitHubVaultLoaderConfig(repoFullName, { branch = 'main', token = '', fetcher = fetch } = {}) {
  const cleanRepo = String(repoFullName || '')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .slice(0, 2)
    .join('/');
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleanRepo)) {
    throw new Error('Repository must be in owner/repo format or a GitHub URL.');
  }
  const baseUrl = `https://api.github.com/repos/${cleanRepo}/contents`;
  const rawFetcher = async (url, opts = {}) => {
    const sep = url.includes('?') ? '&' : '?';
    const targetUrl = branch ? `${url}${sep}ref=${encodeURIComponent(branch)}` : url;
    return fetcher(targetUrl, {
      ...opts,
      headers: {
        ...(opts.headers || {}),
        ...ghHeaders(token, { Accept: 'application/vnd.github.raw+json' }),
      },
    });
  };
  return { repo: cleanRepo, branch, baseUrl, fetcher: rawFetcher };
}
