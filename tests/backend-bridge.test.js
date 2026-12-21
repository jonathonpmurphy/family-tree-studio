import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

import { createBridgeHandler } from '../backend/bridge-app.mjs';
import { createMemoryStore } from '../backend/firestore-store.mjs';
import { buildPrPlanFromDraft } from '../backend/github-client.mjs';
import { loadVaultFromBaseUrl } from '../src/providers/vault-loader.js';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);

/**
 * In-memory GitHub repository mock backed by vaults/shire-demo/ on disk for reads,
 * recording branches, incremental commits, PR creation, merges, and closes!
 */
function createMockGitHub(seedDir) {
  const branches = new Map([['main', 'sha_main_000']]);
  const commits = [];
  const filesByBranch = new Map();
  const prs = [];

  const getBranchFiles = (branch) => {
    if (!filesByBranch.has(branch)) filesByBranch.set(branch, new Map());
    return filesByBranch.get(branch);
  };

  return {
    branches,
    commits,
    prs,
    async getRawFile(repo, filePath, ref = 'main') {
      const bMap = filesByBranch.get(ref);
      if (bMap && bMap.has(filePath)) {
        return { buffer: bMap.get(filePath), contentType: 'application/json' };
      }
      const full = path.join(seedDir, filePath);
      if (!fs.existsSync(full)) {
        const err = new Error(`Not found: ${filePath}`);
        err.status = 404;
        throw err;
      }
      return {
        buffer: fs.readFileSync(full),
        contentType: filePath.endsWith('.jpg') ? 'image/jpeg' : filePath.endsWith('.json') ? 'application/json' : 'text/plain; charset=utf-8',
      };
    },
    async getBranchSha(repo, branch = 'main') {
      return branches.get(branch) || 'sha_main_000';
    },
    async createBranch(repo, branchName, fromSha) {
      branches.set(branchName, fromSha);
      return { ref: `refs/heads/${branchName}` };
    },
    async putFile(repo, branchName, filePath, { contentUtf8, contentBase64, message }) {
      const buf = contentBase64 ? Buffer.from(contentBase64, 'base64') : Buffer.from(contentUtf8 || '', 'utf8');
      getBranchFiles(branchName).set(filePath, buf);
      commits.push({ branchName, filePath, message, bytes: buf.length });
      return { commit: { sha: `sha_${commits.length}` } };
    },
    async openPullRequest(repo, { title, body, head, base }) {
      const pr = { number: prs.length + 1, title, body, head, base, state: 'open', html_url: `https://github.com/${repo}/pull/${prs.length + 1}`, created_at: new Date().toISOString() };
      prs.push(pr);
      return pr;
    },
    async listPullRequests(repo, state = 'open') {
      return prs.filter(p => p.state === state).map(p => ({
        number: p.number, title: p.title, body: p.body, state: p.state, url: p.html_url, branch: p.head, createdAt: p.created_at,
      }));
    },
    async mergePullRequest(repo, prNumber) {
      const pr = prs.find(p => p.number === prNumber);
      if (!pr) throw new Error('PR not found');
      pr.state = 'merged';
      return { merged: true, sha: 'merged_sha_1' };
    },
    async closePullRequest(repo, prNumber) {
      const pr = prs.find(p => p.number === prNumber);
      if (!pr) throw new Error('PR not found');
      pr.state = 'closed';
      return pr;
    },
  };
}

async function startTestBridge() {
  const store = createMemoryStore([
    {
      vaultId: 'demo-private',
      title: 'Private Family Archive',
      repo: 'example-org/private-archive',
      members: [
        { email: 'admin@example.com', role: 'admin', personId: '@I1@', status: 'active' },
        { email: 'cousin@example.com', role: 'contributor', personId: '@I21@', status: 'active' },
        { email: 'guest@example.com', role: 'viewer', personId: '@I37@', status: 'active' },
      ],
    },
  ]);

  const github = createMockGitHub(path.join(ROOT, 'vaults', 'shire-demo'));
  const tokenMap = {
    'tok-admin': { email: 'admin@example.com', name: 'Archivist Admin' },
    'tok-cousin': { email: 'cousin@example.com', name: 'Cousin Contributor' },
    'tok-guest': { email: 'guest@example.com', name: 'Viewer Guest' },
    'tok-outsider': { email: 'stranger@example.com', name: 'Uninvited Outsider' },
  };

  const handler = createBridgeHandler({
    store,
    github,
    verifyToken: async (tok) => {
      if (!tokenMap[tok]) throw new Error('Bad token');
      return tokenMap[tok];
    },
  });

  const server = http.createServer(handler);
  await new Promise(res => server.listen(0, '127.0.0.1', res));
  const { port } = server.address();
  return { server, github, baseUrl: `http://127.0.0.1:${port}` };
}

test('buildPrPlanFromDraft creates individual incremental commits with Co-authored-by attribution', () => {
  const plan = buildPrPlanFromDraft({
    stories: { '@I1@': [{ title: 'Summer Porch', date: '1998', body: 'Lemonade & stories.' }] },
    patches: { '@I1@': { events: [{ tag: 'RESI', label: 'Residence', date: '1998', place: 'Denver, CO' }] } },
    pets: [{ name: 'Biscuit', species: 'Dog', owners: ['@I1@'] }],
    portraits: {},
  }, { name: 'Aunt Sally', email: 'sally@example.com' });

  assert.equal(plan.commits.length, 3);
  assert.match(plan.branchName, /^contrib\/aunt-sally-/);
  assert.ok(plan.commits.every(c => c.message.includes('Co-authored-by: Aunt Sally <sally@example.com>')));
  assert.match(plan.prBody, /Summer Porch/);
  assert.match(plan.prBody, /Biscuit/);
});

test('Auth & PR Bridge enforces invite-only allowlist, proxies private vault cleanly into loadVaultFromBaseUrl, submits incremental PRs, and supports Admin Review & Invites', async () => {
  const { server, github, baseUrl } = await startTestBridge();
  try {
    // 1. Health endpoint works without auth
    const health = await fetch(`${baseUrl}/api/health`).then(r => r.json());
    assert.equal(health.ok, true);

    // 2. Unauthenticated & uninvited outsider rejected cleanly (401 / 403)
    const noAuth = await fetch(`${baseUrl}/api/me`);
    assert.equal(noAuth.status, 401);

    const outsiderVault = await fetch(`${baseUrl}/api/vaults/demo-private/file/tree.manifest.json`, {
      headers: { Authorization: 'Bearer tok-outsider' },
    });
    assert.equal(outsiderVault.status, 403);

    // 3. Allowlisted contributor loads the ENTIRE private vault (manifest + tree.ged + sidecars + 15 JPEG portraits) via loadVaultFromBaseUrl!
    const authFetch = (u, o = {}) => fetch(u, { ...o, headers: { ...(o.headers || {}), Authorization: 'Bearer tok-cousin' } });
    const loaded = await loadVaultFromBaseUrl(`${baseUrl}/api/vaults/demo-private/file`, { fetcher: authFetch, inlinePortraits: true });
    assert.equal(loaded.tree.stats.people, 38);
    assert.ok(loaded.tree.individuals.get('@I1@').photoDataUrl?.startsWith('data:image/jpeg;base64,'));
    assert.ok(loaded.tree.individuals.get('@I26@').photoDataUrl?.startsWith('data:image/jpeg;base64,'), 'New portrait I26.jpg should load via private bridge');
    assert.ok(loaded.tree.eventsCatalog?.length >= 1, 'Vault events sidecar should load via private bridge');

    // 4. Viewer role CANNOT submit PRs (403)
    const viewerSubmit = await fetch(`${baseUrl}/api/vaults/demo-private/submit-pr`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-guest', 'Content-Type': 'application/json' },
      body: JSON.stringify({ draft: { stories: { '@I1@': [{ title: 'Blocked', body: 'Nope' }] } } }),
    });
    assert.equal(viewerSubmit.status, 403);

    // 5. Contributor CAN submit Draft Basket -> creates branch, individual commits + manifest update, and opens PR!
    const submitRes = await fetch(`${baseUrl}/api/vaults/demo-private/submit-pr`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-cousin', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        draft: {
          stories: { '@I1@': [{ title: 'Campfire Song', date: '1418', body: 'Sang beneath the stars.' }] },
          pets: [{ name: 'Old Tom', species: 'Pony', owners: ['@I1@'] }],
        },
      }),
    });
    assert.equal(submitRes.status, 201);
    const submitJson = await submitRes.json();
    assert.equal(submitJson.prNumber, 1);
    assert.equal(submitJson.commitCount, 2);
    assert.ok(github.commits.some(c => c.filePath === 'tree.manifest.json'), 'Manifest index auto-updated on PR branch');

    // 6. Contributor CANNOT access Admin Review Queue or Invite APIs (403)
    const nonAdminPrs = await fetch(`${baseUrl}/api/vaults/demo-private/prs`, {
      headers: { Authorization: 'Bearer tok-cousin' },
    });
    assert.equal(nonAdminPrs.status, 403);

    // 7. Admin lists open PRs and approves/merges PR #1 with 1 click!
    const openPrs = await fetch(`${baseUrl}/api/vaults/demo-private/prs`, {
      headers: { Authorization: 'Bearer tok-admin' },
    }).then(r => r.json());
    assert.equal(openPrs.prs.length, 1);
    assert.equal(openPrs.prs[0].number, 1);

    const mergeRes = await fetch(`${baseUrl}/api/vaults/demo-private/prs/1/review`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'merge', comment: 'Looks great!' }),
    }).then(r => r.json());
    assert.equal(mergeRes.merged, true);

    // 8. Admin invites a new relative, promotes them, revokes guest, and cannot lock out last admin!
    const invRes = await fetch(`${baseUrl}/api/vaults/demo-private/invites`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ invites: [{ email: 'newrelative@example.com', role: 'contributor', personId: '@I26@' }] }),
    });
    assert.equal(invRes.status, 201);

    const delGuest = await fetch(`${baseUrl}/api/vaults/demo-private/members/guest%40example.com`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer tok-admin' },
    }).then(r => r.json());
    assert.equal(delGuest.removed, true);

    // Prevent removing last remaining admin!
    const delLastAdmin = await fetch(`${baseUrl}/api/vaults/demo-private/members/admin%40example.com`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(delLastAdmin.status, 500);
  } finally {
    server.close();
  }
});
