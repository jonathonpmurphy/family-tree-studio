import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';

import {
  FEEDBACK_CATEGORIES,
  sanitizeLocationUrl,
  buildFeedbackContext,
  formatFeedbackMarkdown,
} from '../src/core/feedback-capture.js';
import { buildStandaloneFeedbackHtml } from '../src/features/feedback-modal.js';
import { createMemoryStore } from '../backend/firestore-store.mjs';
import { createBridgeHandler } from '../backend/bridge-app.mjs';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);

function makeFakeTree() {
  const map = new Map();
  map.set('@I1@', { id: '@I1@', given: 'Frodo', surname: 'Baggins', nicknames: ['Ring-bearer'] });
  map.set('@I2@', { id: '@I2@', given: 'Peregrin', surname: 'Took', preferredName: 'Pippin' });
  return { individuals: map, list: Array.from(map.values()) };
}

test('sanitizeLocationUrl removes secret query params and hash fragments', () => {
  const clean = sanitizeLocationUrl('https://family-tree-studio.cloud.run/?vaults=shire-demo&view=map&token=SECRET123&key=abc#frag');
  assert.equal(clean, '/?vaults=shire-demo&view=map');
});

test('buildFeedbackContext captures full view, person, map, modal, and device metadata', () => {
  const tree = makeFakeTree();
  const ctx = buildFeedbackContext({
    state: {
      tree,
      rootId: '@I1@',
      selectedId: '@I2@',
      view: 'map',
      viewGens: { map: 4 },
      orientationMode: 'vertical',
      colorLens: 'heritage',
      theme: 'emerald',
      crestPack: 'shire',
      nameLabelMode: 'birth',
      scale: 1.25,
      tx: 40,
      ty: -20,
      mapFilters: { locationMode: 'birth', scope: 'all', groupBy: 'cities', era: 'all', showFlows: true },
    },
    registry: {
      getActive: () => ({ id: 'shire-demo', label: 'Shire Archive', isPrivate: false }),
      getAll: () => [{ id: 'shire-demo' }],
    },
    activeLiveMap: {
      getSnapshotState: () => ({ basemap: 'satellite', useGlobe: true, zoom: 5.42, center: [-112.074, 33.448] }),
    },
    inspectorOpen: true,
    activeModalTitle: 'Edit Profile',
    locationHref: 'https://family-tree-studio.cloud.run/?view=map&root=@I1@',
    viewport: { width: 390, height: 844, dpr: 3 },
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
    recentErrors: [{ at: '2026-12-22T04:00:00.000Z', kind: 'error', message: 'Sample test warning', source: 'app.js:12' }],
  });

  assert.equal(ctx.view.name, 'map');
  assert.equal(ctx.view.generations, 4);
  assert.equal(ctx.view.nameLabelMode, 'birth');
  assert.equal(ctx.focus.rootId, '@I1@');
  assert.equal(ctx.focus.selectedId, '@I2@');
  assert.equal(ctx.focus.inspectorOpen, true);
  assert.equal(ctx.focus.activeModalTitle, 'Edit Profile');
  assert.equal(ctx.map.basemap, 'satellite');
  assert.equal(ctx.map.zoom, 5.42);
  assert.equal(ctx.device.isMobile, true);
  assert.equal(ctx.device.browser, 'Safari');
  assert.equal(ctx.device.os, 'iOS');
  assert.match(ctx.humanSummary, /Migration Map \(Birthplaces · cities\)/);
  assert.match(ctx.humanSummary, /390×844 mobile/);
  assert.equal(ctx.recentErrors.length, 1);

  const md = formatFeedbackMarkdown({
    category: 'design',
    summary: 'Mobile button alignment',
    message: 'Toolbar wraps slightly on narrow portrait phone.',
    reporter: 'Pippin',
    context: ctx,
    screenshotPath: 'feedback/screenshots/fb-1.jpg',
  });
  assert.match(md, /🎨 Design \/ Accessibility: Mobile button alignment/);
  assert.match(md, /feedback\/screenshots\/fb-1\.jpg/);
  assert.match(md, /Sample test warning/);

  const html = buildStandaloneFeedbackHtml({
    category: 'bug',
    summary: '<script>alert(1)</script>',
    message: 'Checked <b>pin</b>',
    context: ctx,
    screenshotDataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
  });
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('data:image/jpeg;base64,/9j/4AAQ'));
  assert.equal(FEEDBACK_CATEGORIES.length, 4);
});

async function startTestServer(handler) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

test('Private Vault Feedback API enforces allowlist RBAC, commits screenshot+report, tolerates issue 403, and powers Admin Inbox', async () => {
  const store = createMemoryStore([
    {
      vaultId: 'shire-private',
      title: 'Shire Private Vault',
      repo: 'baggins/shire-private',
      members: [
        { email: 'admin@shire.test', role: 'admin' },
        { email: 'viewer@shire.test', role: 'viewer' },
      ],
    },
  ]);

  const committedFiles = [];
  const mockGithub = {
    hasToken: true,
    async putFile(repo, branch, filePath, opts) {
      committedFiles.push({ repo, branch, filePath, hasBase64: Boolean(opts.contentBase64), hasUtf8: Boolean(opts.contentUtf8) });
      return { ok: true };
    },
    async createIssue() {
      // Simulate fine-grained token without Issues:Write permission — must NOT fail feedback submission!
      const err = new Error('Resource not accessible by personal access token');
      err.status = 403;
      throw err;
    },
  };

  const verifyToken = async (tok) => {
    if (tok === 'tok-admin') return { email: 'admin@shire.test', name: 'Bilbo Admin' };
    if (tok === 'tok-viewer') return { email: 'viewer@shire.test', name: 'Sam Viewer' };
    if (tok === 'tok-outsider') return { email: 'outsider@mordor.test', name: 'Sauron' };
    throw new Error('Bad token');
  };

  const handler = createBridgeHandler({ store, github: mockGithub, verifyToken, sendEmail: async () => ({ sent: false }) });
  const { server, baseUrl } = await startTestServer(handler);

  try {
    // 1. Unauthenticated blocked (401)
    const r401 = await fetch(`${baseUrl}/api/vaults/shire-private/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Should fail' }),
    });
    assert.equal(r401.status, 401);

    // 2. Non-member blocked (403)
    const r403 = await fetch(`${baseUrl}/api/vaults/shire-private/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-outsider' },
      body: JSON.stringify({ message: 'Should fail' }),
    });
    assert.equal(r403.status, 403);

    // 3. Invalid screenshot rejected (400)
    const r400 = await fetch(`${baseUrl}/api/vaults/shire-private/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-viewer' },
      body: JSON.stringify({ message: 'Bad shot', screenshotDataUrl: 'javascript:alert(1)' }),
    });
    assert.equal(r400.status, 400);

    // 4. Allowlisted Viewer CAN submit feedback + screenshot (201) even if GitHub Issues returns 403
    const fakeJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';
    const r201 = await fetch(`${baseUrl}/api/vaults/shire-private/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-viewer' },
      body: JSON.stringify({
        category: 'bug',
        summary: 'Map pin label looks wrong',
        message: 'Clicked Bag End pin and banner showed Bree.',
        context: { humanSummary: 'View: Migration Map (Birthplaces · cities)', view: { name: 'map' } },
        screenshotDataUrl: fakeJpeg,
      }),
    });
    assert.equal(r201.status, 201);
    const created = await r201.json();
    assert.equal(created.ok, true);
    assert.equal(created.screenshotCommitted, true);
    assert.equal(created.reportCommitted, true);
    assert.match(created.feedback.screenshotPath, /^feedback\/screenshots\/fb-.*\.jpg$/);
    assert.match(created.feedback.reportPath, /^feedback\/reports\/fb-.*\.json$/);
    assert.equal(committedFiles.length, 2);

    // 5. Viewer CANNOT read Admin Feedback Inbox (403)
    const rInboxViewer = await fetch(`${baseUrl}/api/vaults/shire-private/feedback`, {
      headers: { Authorization: 'Bearer tok-viewer' },
    });
    assert.equal(rInboxViewer.status, 403);

    // 6. Admin CAN list inbox and resolve/reopen the feedback item
    const rInboxAdmin = await fetch(`${baseUrl}/api/vaults/shire-private/feedback`, {
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(rInboxAdmin.status, 200);
    const inbox = await rInboxAdmin.json();
    assert.equal(inbox.items.length, 1);
    assert.equal(inbox.items[0].status, 'open');

    const fbId = inbox.items[0].id;
    const rResolve = await fetch(`${baseUrl}/api/vaults/shire-private/feedback/${encodeURIComponent(fbId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ status: 'resolved' }),
    });
    assert.equal(rResolve.status, 200);
    const resolved = await rResolve.json();
    assert.equal(resolved.feedback.status, 'resolved');
    assert.equal(resolved.feedback.resolvedBy, 'admin@shire.test');
  } finally {
    server.close();
  }
});

test('UI wiring exposes Feedback triggers in HUD, Explore menu, modal header, and MapLibre WebGL capture', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(html.includes('id="open-feedback-btn"'), 'Top HUD should include #open-feedback-btn');
  assert.ok(html.includes('id="open-feedback-menu-btn"'), 'Explore menu should include #open-feedback-menu-btn');
  assert.ok(html.includes('id="modal-feedback-btn"'), 'Modal header should include #modal-feedback-btn');

  const mapEngine = fs.readFileSync(path.join(ROOT, 'src/renderers/live-map-engine.js'), 'utf8');
  assert.ok(mapEngine.includes('preserveDrawingBuffer: true'), 'MapLibre GL should enable preserveDrawingBuffer for screenshot readback');
});
