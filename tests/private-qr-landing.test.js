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
    assert.match(errBody.error, /GITHUB_TOKEN/i);

    // Short QR code persists tour=true cleanly
    const rShare = await fetch(`${base}/api/shares`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
