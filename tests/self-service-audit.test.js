/**
 * self-service-audit.test.js — Zero-Tie Stranger Self-Service & Feature-Release Audit Suite.
 *
 * Verifies that an outside user who has zero connection to the project author and is not
 * a member of any existing tree can independently set up and operate their own private
 * Family Tree Studio archive in their own GitHub account across:
 *   1. Static Codebase & Asset Neutrality (no hardcoded project IDs, personal data, or mismatched demo assets)
 *   2. AES-256-GCM Secret Sealing + GitHub Web OAuth, Device Flow, & Token Connect
 *   3. Hosted Multi-Tenant Cloud Run Instance (collision auto-disambiguation, manifest sync, strict isolation, Google-only relative PRs)
 *   4. Forked GitHub Pages / Static Browser-Direct Mode (zero Cloud Run or Google Sign-In required)
 *
 * Run via `npm run audit:self-service` (and automatically inside `npm test` and CI) whenever adding features.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

import { createBridgeHandler } from '../backend/bridge-app.mjs';
import { createMemoryStore, sealSecret, unsealSecret } from '../backend/firestore-store.mjs';
import { parseGedcom } from '../src/core/gedcom-parser.js';
import { createBlankStarterGedcom, extractSubtreeVaultBundle } from '../src/core/subtree-extractor.js';
import {
  verifyBrowserGitHubToken,
  createBrowserPrivateGitHubRepo,
  buildBrowserGitHubVaultLoaderConfig,
} from '../src/providers/browser-github-client.js';
import { VaultRegistry } from '../src/providers/vault-registry.js';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules', 'dist'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

/**
 * Multi-account in-memory GitHub simulator supporting separate user tokens, private repo creation,
 * branch/file storage, and PR creation & merging so multi-tenant isolation is genuinely tested.
 */
function createMultiTenantGitHubSimulator(accountsByToken) {
  // repoFullName -> { owner, private, defaultBranch, branches: Map<branch, sha>, files: Map<branch, Map<path, Buffer>>, prs: [] }
  const repos = new Map();

  function assertRepoAccess(account, repoFullName) {
    const repo = repos.get(repoFullName);
    if (!repo) {
      const err = new Error(`Repository not found: ${repoFullName}`);
      err.status = 404;
      throw err;
    }
    const owner = repoFullName.split('/')[0];
    if (owner !== account.login && !(account.orgs || []).includes(owner)) {
      const err = new Error(`Token @${account.login} does not have access to private repo ${repoFullName}`);
      err.status = 403;
      throw err;
    }
    return repo;
  }

  function clientForToken(token) {
    const clean = String(token || '').trim();
    const account = accountsByToken[clean] || null;

    return {
      hasToken: Boolean(clean),
      async getCapabilities() {
        if (!account) {
          return { hasToken: false, ownerLogin: '', orgs: [], canCreateRepo: false, tokenKind: 'none' };
        }
        return {
          hasToken: true,
          ownerLogin: account.login,
          avatarUrl: account.avatarUrl || `https://avatars.example.org/${account.login}.png`,
          orgs: account.orgs || [],
          canCreateRepo: account.canCreateRepo !== false,
          tokenKind: account.tokenKind || 'oauth',
        };
      },
      async createPrivateRepo({ name, description = '', organization = '' }) {
        if (!account || account.canCreateRepo === false) {
          const err = new Error('Token lacks repo creation permission');
          err.status = 403;
          throw err;
        }
        const owner = organization || account.login;
        if (organization && !(account.orgs || []).includes(organization)) {
          const err = new Error(`Not a member of organization ${organization}`);
          err.status = 403;
          throw err;
        }
        const cleanName = String(name || '').trim().toLowerCase();
        const fullName = `${owner}/${cleanName}`;
        if (repos.has(fullName)) {
          const err = new Error('name already exists on this account');
          err.status = 422;
          throw err;
        }
        repos.set(fullName, {
          owner,
          name: cleanName,
          fullName,
          description,
          private: true,
          defaultBranch: 'main',
          branches: new Map([['main', 'sha_init_0']]),
          files: new Map([['main', new Map()]]),
          prs: [],
          createdByToken: clean,
        });
        return {
          fullName,
          defaultBranch: 'main',
          private: true,
          htmlUrl: `https://github.com/${fullName}`,
        };
      },
      async getRawFile(repoFullName, filePath, ref = 'main') {
        if (!account) {
          const err = new Error('Unauthenticated GitHub request');
          err.status = 401;
          throw err;
        }
        const repo = assertRepoAccess(account, repoFullName);
        const branchFiles = repo.files.get(ref) || repo.files.get(repo.defaultBranch);
        const cleanPath = String(filePath || '').replace(/^\/+/, '');
        if (!branchFiles || !branchFiles.has(cleanPath)) {
          const err = new Error(`File not found: ${cleanPath}`);
          err.status = 404;
          throw err;
        }
        return {
          buffer: branchFiles.get(cleanPath),
          contentType: cleanPath.endsWith('.json') ? 'application/json' : 'text/plain; charset=utf-8',
        };
      },
      async getBranchSha(repoFullName, branch = 'main') {
        const repo = assertRepoAccess(account, repoFullName);
        return repo.branches.get(branch) || 'sha_init_0';
      },
      async createBranch(repoFullName, branchName, fromSha) {
        const repo = assertRepoAccess(account, repoFullName);
        repo.branches.set(branchName, fromSha);
        const baseMap = repo.files.get('main') || new Map();
        repo.files.set(branchName, new Map(baseMap));
        return { ref: `refs/heads/${branchName}` };
      },
      async putFile(repoFullName, branchName, filePath, { contentUtf8, contentBase64 }) {
        const repo = assertRepoAccess(account, repoFullName);
        const targetBranch = branchName || repo.defaultBranch;
        if (!repo.files.has(targetBranch)) repo.files.set(targetBranch, new Map());
        const buf = contentBase64
          ? Buffer.from(contentBase64, 'base64')
          : Buffer.from(contentUtf8 ?? '', 'utf8');
        const cleanPath = String(filePath || '').replace(/^\/+/, '');
        repo.files.get(targetBranch).set(cleanPath, buf);
        return { commit: { sha: `sha_${Date.now()}` } };
      },
      async openPullRequest(repoFullName, { title, body, head, base }) {
        const repo = assertRepoAccess(account, repoFullName);
        const pr = {
          number: repo.prs.length + 1,
          title,
          body,
          head,
          base: base || 'main',
          state: 'open',
          html_url: `https://github.com/${repoFullName}/pull/${repo.prs.length + 1}`,
          created_at: new Date().toISOString(),
        };
        repo.prs.push(pr);
        return pr;
      },
      async listPullRequests(repoFullName, state = 'open') {
        const repo = assertRepoAccess(account, repoFullName);
        return repo.prs
          .filter(p => p.state === state)
          .map(p => ({
            number: p.number,
            title: p.title,
            body: p.body,
            state: p.state,
            url: p.html_url,
            branch: p.head,
            createdAt: p.created_at,
          }));
      },
      async mergePullRequest(repoFullName, prNumber) {
        const repo = assertRepoAccess(account, repoFullName);
        const pr = repo.prs.find(p => p.number === Number(prNumber));
        if (!pr) throw new Error('PR not found');
        const headFiles = repo.files.get(pr.head);
        const baseFiles = repo.files.get(pr.base) || new Map();
        if (headFiles) {
          for (const [k, v] of headFiles.entries()) baseFiles.set(k, v);
        }
        repo.files.set(pr.base, baseFiles);
        pr.state = 'merged';
        return { merged: true, sha: `sha_merged_${pr.number}` };
      },
      async closePullRequest(repoFullName, prNumber) {
        const repo = assertRepoAccess(account, repoFullName);
        const pr = repo.prs.find(p => p.number === Number(prNumber));
        if (!pr) throw new Error('PR not found');
        pr.state = 'closed';
        return pr;
      },
    };
  }

  return { repos, clientForToken };
}

function buildBlankStarterRepoFiles({ title, rootName }) {
  const gedText = createBlankStarterGedcom({
    title,
    rootName,
    sex: 'F',
    birthDate: '14 APR 1952',
    birthPlace: 'Portland, Oregon',
  });
  const parsed = parseGedcom(gedText);
  const bundle = extractSubtreeVaultBundle(parsed, '@I1@', {
    title,
    mode: 'entire_tree',
    sourceVaultId: 'local',
  });
  return bundle.repoFiles;
}

test('Audit 1: Codebase has zero single-tenant project coupling and Shire demo pet portraits are painted JPEGs', () => {
  const runtimeFiles = [
    ...walkFiles(path.join(ROOT, 'src')),
    ...walkFiles(path.join(ROOT, 'backend')),
    path.join(ROOT, 'index.html'),
    path.join(ROOT, 'guide.html'),
  ];

  for (const file of runtimeFiles) {
    const text = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file);
    assert.ok(!/family-tree-studio\.cloud\.run/i.test(text) || rel === 'guide.html', `Hardcoded hosted Cloud Run domain in runtime file ${rel}`);
  }

  // Verify GitHub Pages workflow remains fork-ready without repository-owner conditionals
  const pagesWorkflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');
  assert.ok(pagesWorkflow.includes('actions/deploy-pages'), 'pages.yml should deploy static GitHub Pages cleanly on any fork');
  assert.ok(!/github\.repository_owner\s*==/i.test(pagesWorkflow), 'pages.yml must not gate deployment on a single repository owner');

  // Verify Shire demo pet portraits match people portrait format (real painted JPEGs, zero inline cartoon SVGs)
  const petsJson = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'vaults', 'shire-demo', 'pets', 'pets.json'), 'utf8')
  );
  assert.ok(Array.isArray(petsJson) && petsJson.length >= 2, 'Shire demo should include Bill the Pony and Bag End Hearth Cat');
  for (const pet of petsJson) {
    assert.ok(pet.photoPath && pet.photoPath.endsWith('.jpg'), `Pet "${pet.name}" must reference a painted .jpg photoPath`);
    assert.ok(!String(pet.photoDataUrl || '').startsWith('data:image/svg+xml'), `Pet "${pet.name}" must not use an inline cartoon SVG`);
    const imgPath = path.join(ROOT, 'vaults', 'shire-demo', pet.photoPath);
    assert.ok(fs.existsSync(imgPath), `Missing pet portrait file: ${pet.photoPath}`);
    const bytes = fs.readFileSync(imgPath);
    assert.ok(bytes.length > 5000, `Pet portrait ${pet.photoPath} should be a painted illustration (>5 KB)`);
    assert.equal(bytes[0], 0xff, `${pet.photoPath} must have JPEG SOI byte 0xFF`);
    assert.equal(bytes[1], 0xd8, `${pet.photoPath} must have JPEG SOI byte 0xD8`);
  }
});

test('Audit 2: AES-256-GCM secret sealing and GitHub Web OAuth, Device Flow, & Token Connect work end-to-end', async () => {
  const secret = 'gho_testStrangerOAuthToken_987654321';
  const sealed = sealSecret(secret, 'unit-test-key-material');
  assert.ok(sealed.startsWith('enc:v1:'), 'Sealed secret must carry enc:v1: prefix');
  assert.ok(!sealed.includes(secret), 'Sealed ciphertext must never expose plaintext token');
  assert.equal(unsealSecret(sealed, 'unit-test-key-material'), secret);
  assert.equal(unsealSecret(sealed, 'wrong-key-material'), '', 'Tampered key must fail GCM authentication');
  assert.equal(unsealSecret(sealed.slice(0, -4) + 'AAAA', 'unit-test-key-material'), '', 'Tampered auth tag must fail GCM authentication');

  const ghSim = createMultiTenantGitHubSimulator({
    'gho_web_popup_tok': { login: 'clara-web', orgs: ['clara-family-org'] },
    'gho_device_flow_tok': { login: 'marcus-device', orgs: [] },
    'ghp_pat_connect_tok': { login: 'elena-pat', orgs: [] },
  });

  const store = createMemoryStore([]);
  const handler = createBridgeHandler({
    store,
    github: ghSim.clientForToken(''),
    githubClientFactory: ({ token }) => ghSim.clientForToken(token),
    githubOAuthClientId: 'Iv1.testClientId123',
    githubOAuthClientSecret: 'secret_testClientSecret456',
    oauthFetcher: async (url) => {
      if (url === 'https://github.com/login/oauth/access_token') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ access_token: pendingTokenMode }),
        };
      }
      if (url === 'https://github.com/login/device/code') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            device_code: 'dev_code_abc',
            user_code: 'WDJB-MJHT',
            verification_uri: 'https://github.com/login/device',
            expires_in: 900,
            interval: 5,
          }),
        };
      }
      throw new Error(`Unexpected oauthFetcher URL: ${url}`);
    },
    verifyToken: async (tok) => {
      const users = {
        'id-clara': { email: 'clara@example.org', name: 'Clara Vance' },
        'id-marcus': { email: 'marcus@example.org', name: 'Marcus Chen' },
        'id-elena': { email: 'elena@example.org', name: 'Elena Morales' },
      };
      if (!users[tok]) throw new Error('Invalid token');
      return users[tok];
    },
  });

  let pendingTokenMode = 'gho_web_popup_tok';
  const server = http.createServer(handler);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Web OAuth Popup flow
    const initRes = await fetch(`${base}/api/github/oauth/init`, {
      method: 'POST',
      headers: { Authorization: 'Bearer id-clara' },
    });
    assert.equal(initRes.status, 200);
    const initData = await initRes.json();
    const authUrl = new URL(initData.authorizeUrl);
    assert.equal(authUrl.origin, 'https://github.com');
    const state = authUrl.searchParams.get('state');
    assert.ok(state, 'OAuth init must generate CSRF state');

    const cbRes = await fetch(`${base}/api/github/oauth/callback?code=oauth_code_123&state=${encodeURIComponent(state)}`);
    assert.equal(cbRes.status, 200);
    const cbHtml = await cbRes.text();
    assert.ok(cbHtml.includes('fts:github-connected') && cbHtml.includes('clara-web'));

    const claraStatus = await (await fetch(`${base}/api/github/status`, {
      headers: { Authorization: 'Bearer id-clara' },
    })).json();
    assert.equal(claraStatus.connected, true);
    assert.equal(claraStatus.login, 'clara-web');
    assert.deepEqual(claraStatus.orgs, ['clara-family-org']);

    // 2. Zero-secret Device Flow
    pendingTokenMode = 'gho_device_flow_tok';
    const devStart = await (await fetch(`${base}/api/github/device/start`, {
      method: 'POST',
      headers: { Authorization: 'Bearer id-marcus', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })).json();
    assert.equal(devStart.ok, true);
    assert.equal(devStart.userCode, 'WDJB-MJHT');

    const devPoll = await (await fetch(`${base}/api/github/device/poll`, {
      method: 'POST',
      headers: { Authorization: 'Bearer id-marcus', 'Content-Type': 'application/json' },
      body: JSON.stringify({ flowId: devStart.flowId }),
    })).json();
    assert.equal(devPoll.status, 'authorized');
    assert.equal(devPoll.login, 'marcus-device');

    // 3. Assisted Token Connect + Disconnect
    const patConn = await (await fetch(`${base}/api/github/connect`, {
      method: 'POST',
      headers: { Authorization: 'Bearer id-elena', 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'ghp_pat_connect_tok' }),
    })).json();
    assert.equal(patConn.connected, true);
    assert.equal(patConn.login, 'elena-pat');

    const patDisc = await (await fetch(`${base}/api/github/connect`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer id-elena' },
    })).json();
    assert.equal(patDisc.connected, false);
  } finally {
    server.close();
  }
});

test('Audit 3: Two unrelated strangers with zero ties can both create private GitHub trees with identical names without collision or cross-access', async () => {
  const ghSim = createMultiTenantGitHubSimulator({
    'ghp_founder_server_tok': { login: 'studio-host', tokenKind: 'classic' },
    'gho_stranger_one_tok': { login: 'stranger-one', orgs: [] },
    'gho_stranger_two_tok': { login: 'stranger-two', orgs: [] },
  });

  // Existing founder archive on the hosted server
  const store = createMemoryStore([
    {
      vaultId: 'host-core-archive',
      title: 'Host Core Archive',
      repo: 'studio-host/host-core-archive',
      members: [{ email: 'founder@example.org', role: 'admin', personId: '@I1@', status: 'active' }],
    },
  ]);

  const tokenUsers = {
    'tok-founder': { email: 'founder@example.org', name: 'Studio Host' },
    'tok-stranger-1': { email: 'stranger1@example.org', name: 'Alice Smith' },
    'tok-stranger-2': { email: 'stranger2@example.org', name: 'Robert Smith' },
    'tok-cousin-1': { email: 'cousin-of-alice@example.org', name: 'Cousin Dana' },
  };

  const handler = createBridgeHandler({
    store,
    github: ghSim.clientForToken('ghp_founder_server_tok'),
    githubClientFactory: ({ token }) => ghSim.clientForToken(token),
    appAdminEmails: ['founder@example.org'],
    verifyToken: async (tok) => {
      if (!tokenUsers[tok]) throw new Error('Bad token');
      return tokenUsers[tok];
    },
  });

  const server = http.createServer(handler);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    // Before connecting GitHub, Stranger 1 tries to create a GitHub repo and is cleanly prompted to sign in with GitHub (never touching founder's server token!)
    const unlinkedAttempt = await fetch(`${base}/api/vaults/create`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-stranger-1', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vaultId: 'smith-family-archive',
        repoName: 'smith-family-archive',
        title: 'Smith Family Archive',
        storage: 'github',
        repoFiles: buildBlankStarterRepoFiles({ title: 'Smith Family Archive', rootName: 'Alice Smith' }),
      }),
    });
    assert.equal(unlinkedAttempt.status, 403);
    const unlinkedErr = await unlinkedAttempt.json();
    assert.equal(unlinkedErr.code, 'GITHUB_LOGIN_REQUIRED');
    assert.equal(ghSim.repos.size, 0, 'Server admin GitHub token must NEVER be used for an outside user');

    // Both unrelated strangers connect their own GitHub accounts
    await fetch(`${base}/api/github/connect`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-stranger-1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'gho_stranger_one_tok' }),
    });
    await fetch(`${base}/api/github/connect`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-stranger-2', 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'gho_stranger_two_tok' }),
    });

    // Stranger 1 creates "Smith Family Archive" -> private repo `stranger-one/smith-family-archive`
    const create1Res = await fetch(`${base}/api/vaults/create`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-stranger-1', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vaultId: 'smith-family-archive',
        repoName: 'smith-family-archive',
        title: 'Smith Family Archive',
        storage: 'github',
        repoFiles: buildBlankStarterRepoFiles({ title: 'Smith Family Archive', rootName: 'Alice Smith' }),
      }),
    });
    assert.equal(create1Res.status, 201);
    const created1 = await create1Res.json();
    assert.equal(created1.repo, 'stranger-one/smith-family-archive');
    assert.equal(created1.vaultId, 'smith-family-archive');
    assert.equal(ghSim.repos.get('stranger-one/smith-family-archive')?.private, true);

    // Stranger 2 ALSO creates "Smith Family Archive" -> clean repo `stranger-two/smith-family-archive` + auto-disambiguated vaultId!
    const create2Res = await fetch(`${base}/api/vaults/create`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-stranger-2', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vaultId: 'smith-family-archive',
        repoName: 'smith-family-archive',
        title: 'Smith Family Archive',
        storage: 'github',
        repoFiles: buildBlankStarterRepoFiles({ title: 'Smith Family Archive', rootName: 'Robert Smith' }),
      }),
    });
    assert.equal(create2Res.status, 201, 'Second unrelated family with same tree name must succeed without 409 collision');
    const created2 = await create2Res.json();
    assert.equal(created2.repo, 'stranger-two/smith-family-archive');
    assert.equal(created2.vaultId, 'stranger-two-smith-family-archive');
    assert.equal(ghSim.repos.get('stranger-two/smith-family-archive')?.private, true);

    // Verify tree.manifest.json inside Stranger 2's private GitHub repo has synchronized vaultId!
    const rawManifest2 = ghSim.repos
      .get('stranger-two/smith-family-archive')
      .files.get('main')
      .get('tree.manifest.json')
      .toString('utf8');
    assert.equal(JSON.parse(rawManifest2).vaultId, 'stranger-two-smith-family-archive');

    // Strict Multi-Tenant Isolation Checks:
    // 1. Founder cannot read Stranger 1 or Stranger 2's private archives
    const founderReadStranger = await fetch(`${base}/api/vaults/${created1.vaultId}/file/tree.ged`, {
      headers: { Authorization: 'Bearer tok-founder' },
    });
    assert.equal(founderReadStranger.status, 403, 'Platform host must have zero access to a stranger private vault');

    // 2. Stranger 1 cannot read Stranger 2's private archive
    const crossStrangerRead = await fetch(`${base}/api/vaults/${created2.vaultId}/file/tree.ged`, {
      headers: { Authorization: 'Bearer tok-stranger-1' },
    });
    assert.equal(crossStrangerRead.status, 403, 'Tenants must be strictly isolated from one another');

    // 3. Strangers who own their own GitHub vaults do NOT become Studio App Admins
    const strangerAdminFeedback = await fetch(`${base}/api/feedback`, {
      headers: { Authorization: 'Bearer tok-stranger-1' },
    });
    assert.equal(strangerAdminFeedback.status, 403, 'Self-service GitHub vault admin must not gain global Studio App admin access');

    const strangerOAuthConfig = await fetch(`${base}/api/github/oauth-config`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer tok-stranger-1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: 'attacker_id' }),
    });
    assert.equal(strangerOAuthConfig.status, 403);

    // 4. Stranger 1 invites a Google-only relative (`cousin-of-alice@example.org`, NO GitHub account!)
    const invRes = await fetch(`${base}/api/vaults/${created1.vaultId}/invites`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-stranger-1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'cousin-of-alice@example.org', role: 'contributor', personId: '@I1@' }),
    });
    assert.equal(invRes.status, 201);

    // Google-only cousin streams Stranger 1's private GitHub tree into VaultRegistry and submits a PR!
    const cousinRegistry = new VaultRegistry();
    const loadedEntry = await cousinRegistry.loadRemoteVault(`${base}/api/vaults/${created1.vaultId}/file`, {
      vaultId: created1.vaultId,
      repoUrl: created1.repoUrl,
      fetcher: (u, opts = {}) => fetch(u, {
        ...opts,
        headers: { ...(opts.headers || {}), Authorization: 'Bearer tok-cousin-1' },
      }),
    });
    assert.equal(loadedEntry.id, created1.vaultId);
    assert.equal(loadedEntry.repoUrl, 'https://github.com/stranger-one/smith-family-archive');
    assert.ok(loadedEntry.tree.individuals.get('@I1@')?.name.includes('Alice'));

    const prRes = await fetch(`${base}/api/vaults/${created1.vaultId}/submit-pr`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-cousin-1', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        draft: {
          note: 'Add Aunt Evelyn Thanksgiving story',
          stories: {
            '@I1@': [{ id: 'st-1', title: 'Thanksgiving 1998', body: 'Hosted the whole family in Oregon.' }],
          },
        },
      }),
    });
    assert.equal(prRes.status, 201, 'Google-only invited relative must be able to open a PR via sealed vault GitHub token');
    const prData = await prRes.json();
    assert.equal(prData.prNumber, 1);

    // Stranger 1 merges Cousin Dana's PR in-app via sealed vault GitHub token
    const mergeRes = await fetch(`${base}/api/vaults/${created1.vaultId}/prs/1/review`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-stranger-1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'merge', comment: 'Looks great!' }),
    });
    assert.equal(mergeRes.status, 200);
    const mergeData = await mergeRes.json();
    assert.equal(mergeData.merged, true);
  } finally {
    server.close();
  }
});

test('Audit 4: Static GitHub Pages fork / Browser-Direct mode lets a stranger create and load a private GitHub repo with zero Cloud Run or Google Sign-In', async () => {
  // Mock https://api.github.com directly to verify zero backend dependency
  const ghApiRepos = new Map();

  const mockGitHubApiFetch = async (rawUrl, opts = {}) => {
    const u = new URL(rawUrl);
    const method = (opts.method || 'GET').toUpperCase();
    const auth = opts.headers?.Authorization || opts.headers?.authorization || '';
    if (auth !== 'Bearer ghp_static_fork_stranger_tok') {
      return { ok: false, status: 401, json: async () => ({ message: 'Bad credentials' }) };
    }

    if (method === 'GET' && u.pathname === '/user') {
      return {
        ok: true,
        status: 200,
        headers: new Map([['x-oauth-scopes', 'repo, read:org']]),
        json: async () => ({ login: 'fork-stranger', name: 'Nora Lindqvist', avatar_url: 'https://avatars.example.org/nora.png' }),
      };
    }
    if (method === 'GET' && u.pathname === '/user/orgs') {
      return { ok: true, status: 200, json: async () => ([{ login: 'lindqvist-archive-org' }]) };
    }
    if (method === 'POST' && u.pathname === '/user/repos') {
      const body = JSON.parse(opts.body);
      assert.equal(body.private, true, 'Browser-Direct repository creation must always default to private: true');
      const fullName = `fork-stranger/${body.name}`;
      if (ghApiRepos.has(fullName)) {
        return { ok: false, status: 422, json: async () => ({ message: 'name already exists' }) };
      }
      ghApiRepos.set(fullName, new Map());
      return {
        ok: true,
        status: 201,
        json: async () => ({
          full_name: fullName,
          default_branch: 'main',
          private: true,
          html_url: `https://github.com/${fullName}`,
        }),
      };
    }

    const contentsMatch = u.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/contents\/(.+)$/);
    if (contentsMatch) {
      const repoFull = contentsMatch[1];
      const filePath = contentsMatch[2].split('/').map(decodeURIComponent).join('/');
      const files = ghApiRepos.get(repoFull);
      if (!files) return { ok: false, status: 404, json: async () => ({ message: 'Repo not found' }) };

      if (method === 'PUT') {
        const body = JSON.parse(opts.body);
        files.set(filePath, Buffer.from(body.content, 'base64'));
        return { ok: true, status: 201, json: async () => ({ content: { path: filePath, sha: 'sha_file_1' } }) };
      }

      if (method === 'GET') {
        if (!files.has(filePath)) {
          return { ok: false, status: 404, statusText: 'Not Found', json: async () => ({ message: 'Not Found' }), text: async () => 'Not Found' };
        }
        const buf = files.get(filePath);
        const accept = opts.headers?.Accept || '';
        if (accept.includes('application/vnd.github.raw')) {
          return {
            ok: true,
            status: 200,
            text: async () => buf.toString('utf8'),
            json: async () => JSON.parse(buf.toString('utf8')),
            arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ sha: 'sha_existing_1', content: buf.toString('base64') }),
        };
      }
    }

    throw new Error(`Unhandled mock GitHub API call: ${method} ${rawUrl}`);
  };

  // 1. Verify GitHub token directly in browser
  const verified = await verifyBrowserGitHubToken('ghp_static_fork_stranger_tok', mockGitHubApiFetch);
  assert.equal(verified.connected, true);
  assert.equal(verified.login, 'fork-stranger');
  assert.equal(verified.canCreateRepo, true);

  // 2. Create private GitHub repository & commit starter GEDCOM + manifest directly from browser
  const starterFiles = buildBlankStarterRepoFiles({
    title: 'Lindqvist Family Archive',
    rootName: 'Nora Lindqvist',
  });
  const created = await createBrowserPrivateGitHubRepo({
    token: verified.token,
    repoName: 'lindqvist-family-archive',
    title: 'Lindqvist Family Archive',
    repoFiles: starterFiles,
    fetcher: mockGitHubApiFetch,
  });
  assert.equal(created.ok, true);
  assert.equal(created.repo, 'fork-stranger/lindqvist-family-archive');
  assert.equal(created.storage, 'github_direct');
  assert.ok(created.committedFiles >= 3);

  // 3. Stream the private GitHub repository directly back into VaultRegistry with zero Cloud Run server!
  const loaderCfg = buildBrowserGitHubVaultLoaderConfig(created.repo, {
    branch: created.defaultBranch,
    token: verified.token,
    fetcher: mockGitHubApiFetch,
  });
  const registry = new VaultRegistry();
  const entry = await registry.loadRemoteVault(loaderCfg.baseUrl, {
    vaultId: created.vaultId,
    repoUrl: created.repoUrl,
    fetcher: loaderCfg.fetcher,
  });
  assert.equal(entry.id, 'lindqvist-family-archive');
  assert.equal(entry.label, 'Lindqvist Family Archive');
  assert.equal(entry.repoUrl, 'https://github.com/fork-stranger/lindqvist-family-archive');
  assert.ok(entry.tree.individuals.get('@I1@')?.name.includes('Nora'));
});
