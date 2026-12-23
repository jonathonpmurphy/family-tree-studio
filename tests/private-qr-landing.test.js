import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { createMemoryStore } from '../backend/firestore-store.mjs';
import { createGitHubClient } from '../backend/github-client.mjs';
import { createBridgeHandler } from '../backend/bridge-app.mjs';

async function withServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise(res => server.listen(0, '127.0.0.1', res));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    await fn(base);
  } finally {
    await new Promise(res => server.close(res));
  }
}

test('GET /api/vaults/:id/public-meta returns zero-PII teaser without leaking repo or member emails', async () => {
  const store = createMemoryStore([
    {
      vaultId: 'oak-family-archive',
      title: 'Oak Family Archive',
      repo: 'owner/oak-private-repo',
      members: [{ email: 'admin@example.com', role: 'admin' }],
    },
  ]);
  const github = createGitHubClient({ token: '' });
  const handler = createBridgeHandler({
    store,
    github,
    verifyToken: async (t) => ({ email: t }),
  });

  await withServer(handler, async (base) => {
    const r1 = await fetch(`${base}/api/vaults/oak-family-archive/public-meta`);
    assert.equal(r1.status, 200);
    const body = await r1.json();
    assert.equal(body.ok, true);
    assert.equal(body.vaultId, 'oak-family-archive');
    assert.equal(body.title, 'Oak Family Archive');
    assert.equal(body.private, true);
    assert.equal(body.repoConnected, false);
    const serialized = JSON.stringify(body);
    assert.equal(serialized.includes('oak-private-repo'), false, 'Must NEVER leak GitHub repo name');
    assert.equal(serialized.includes('admin@example.com'), false, 'Must NEVER leak allowlisted emails');

    const r404 = await fetch(`${base}/api/vaults/unknown-vault/public-meta`);
    assert.equal(r404.status, 404);
  });
});

test('Private vault file fetch enforces allowlist (403) and returns graceful 503 when GITHUB_TOKEN is not yet attached', async () => {
  const store = createMemoryStore([
    {
      vaultId: 'oak-family-archive',
      title: 'Oak Family Archive',
      repo: 'owner/oak-private-repo',
      members: [{ email: 'admin@example.com', role: 'admin' }],
    },
  ]);
  const githubNoToken = createGitHubClient({ token: '' });
  const handler = createBridgeHandler({
    store,
    github: githubNoToken,
    verifyToken: async (t) => ({ email: t }),
  });

  await withServer(handler, async (base) => {
    // Uninvited user -> 403
    const r403 = await fetch(`${base}/api/vaults/oak-family-archive/file/tree.manifest.json`, {
      headers: { Authorization: 'Bearer outsider@example.com' },
    });
    assert.equal(r403.status, 403);

    // Allowlisted admin without GITHUB_TOKEN -> clear 503 hint
    const r503 = await fetch(`${base}/api/vaults/oak-family-archive/file/tree.manifest.json`, {
      headers: { Authorization: 'Bearer admin@example.com' },
    });
    assert.equal(r503.status, 503);
    const errBody = await r503.json();
    assert.match(errBody.error, /GitHub repository access|reconnect GitHub/i);

    // Custom vanity QR slug requires authentication (blocks anonymous slug hijacking -> 401)
    const rAnonCustom = await fetch(`${base}/api/shares`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'oak', vaults: ['oak-family-archive'], tour: true }),
    });
    assert.equal(rAnonCustom.status, 401);

    // Authenticated short QR code persists tour=true cleanly
    const rShare = await fetch(`${base}/api/shares`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin@example.com',
      },
      body: JSON.stringify({ code: 'oak', vaults: ['oak-family-archive'], tour: true }),
    });
    assert.equal(rShare.status, 201);
    const rGet = await fetch(`${base}/api/shares/oak`);
    assert.equal(rGet.status, 200);
    const got = await rGet.json();
    assert.equal(got.share.tour, true);
    assert.deepEqual(got.share.vaults, ['oak-family-archive']);
  });
});

import { loadVaultFromBaseUrl } from '../src/providers/vault-loader.js';

test('loadVaultFromBaseUrl loads portraitBundle in 1 request and skips redundant individual portrait fetches', async () => {
  const fetchedUrls = [];
  const fakeFiles = {
    'https://vault.test/tree.manifest.json': JSON.stringify({
      vaultId: 'bundle-test',
      title: 'Bundle Test Archive',
      files: {
        gedcom: 'tree.ged',
        portraitBundle: 'media/portraits-bundle.json',
        portraits: {
          '@I1@': 'media/portraits/I1.jpg',
          '@I2@': 'media/portraits/I2.jpg',
        },
      },
    }),
    'https://vault.test/tree.ged': '0 HEAD\n0 @I1@ INDI\n1 NAME Alice /Oak/\n0 @I2@ INDI\n1 NAME Bob /Oak/\n0 TRLR\n',
    'https://vault.test/media/portraits-bundle.json': JSON.stringify({
      '@I1@': 'data:image/jpeg;base64,AAA111',
    }),
    'https://vault.test/media/portraits/I2.jpg': Buffer.from([0xff, 0xd8, 0xff]),
  };

  const mockFetcher = async (url) => {
    fetchedUrls.push(url);
    const val = fakeFiles[url];
    if (!val) return { ok: false, status: 404 };
    return {
      ok: true,
      status: 200,
      headers: { get: () => (url.endsWith('.jpg') ? 'image/jpeg' : 'application/json') },
      text: async () => (typeof val === 'string' ? val : val.toString('utf8')),
      json: async () => JSON.parse(val),
      arrayBuffer: async () => (Buffer.isBuffer(val) ? val : Buffer.from(val)),
    };
  };

  const loaded = await loadVaultFromBaseUrl('https://vault.test', { fetcher: mockFetcher });
  assert.equal(loaded.tree.individuals.get('@I1@').photoDataUrl, 'data:image/jpeg;base64,AAA111');
  assert.match(loaded.tree.individuals.get('@I2@').photoDataUrl, /^data:image\/jpeg;base64,/);
  assert.equal(fetchedUrls.includes('https://vault.test/media/portraits-bundle.json'), true);
  assert.equal(fetchedUrls.includes('https://vault.test/media/portraits/I1.jpg'), false, 'Should skip individual fetch when present in bundle');
  assert.equal(fetchedUrls.includes('https://vault.test/media/portraits/I2.jpg'), true, 'Should still fetch unbundled portrait fallback');
});

test('createGitHubClient getRawFile caches repeated reads and invalidates after mergePullRequest', async () => {
  let rawFetchCalls = 0;
  const mockFetcher = async (url, opts = {}) => {
    if (url.includes('/contents/tree.ged')) {
      rawFetchCalls += 1;
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'text/plain' },
        arrayBuffer: async () => Buffer.from(`0 HEAD v${rawFetchCalls}\n0 TRLR\n`),
      };
    }
    if (url.includes('/pulls/7/merge') && opts.method === 'PUT') {
      return { ok: true, status: 200, json: async () => ({ merged: true }) };
    }
    return { ok: false, status: 404, text: async () => 'not found' };
  };

  const gh = createGitHubClient({ token: 'tok', fetcher: mockFetcher });
  const r1 = await gh.getRawFile('owner/repo', 'tree.ged');
  const r2 = await gh.getRawFile('owner/repo', 'tree.ged');
  assert.equal(rawFetchCalls, 1, 'Second read within TTL should hit cache');
  assert.equal(r1.buffer.toString(), r2.buffer.toString());

  await gh.mergePullRequest('owner/repo', 7);
  const r3 = await gh.getRawFile('owner/repo', 'tree.ged');
  assert.equal(rawFetchCalls, 2, 'Read after mergePullRequest should refresh from GitHub');
  assert.match(r3.buffer.toString(), /v2/);
});

