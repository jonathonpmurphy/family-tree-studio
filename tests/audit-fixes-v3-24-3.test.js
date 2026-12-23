import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

import {
  saveUserPreferences,
  loadUserPreferences,
  parseStudioShareUrl,
} from '../src/core/share-link.js';
import {
  splitAntimeridianCoords,
  buildMapLibreStyle,
} from '../src/renderers/live-map-engine.js';
import { createBridgeHandler } from '../backend/bridge-app.mjs';
import { createMemoryStore } from '../backend/firestore-store.mjs';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);

function walkJs(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkJs(full));
    else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) out.push(full);
  }
  return out;
}

test('Static ESM import graph across src/ and backend/ has zero broken relative imports', () => {
  const files = [...walkJs(path.join(ROOT, 'src')), ...walkJs(path.join(ROOT, 'backend'))];
  assert.ok(files.length >= 40);
  const broken = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/(?:import|export)\s+(?:[^"'`]+?\s+from\s+)?['"](\.\.?\/[^'"]+)['"]/g)) {
      const target = path.resolve(path.dirname(f), m[1]);
      if (!fs.existsSync(target)) {
        broken.push(`${path.relative(ROOT, f)} -> ${m[1]}`);
      }
    }
  }
  assert.deepEqual(broken, [], `Found broken relative imports: ${broken.join(', ')}`);
});

test('nameLabelMode persists through saveUserPreferences / loadUserPreferences and ?vault= singular param parses cleanly', () => {
  const bag = new Map();
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (bag.has(k) ? bag.get(k) : null),
    setItem: (k, v) => bag.set(k, String(v)),
    removeItem: (k) => bag.delete(k),
  };
  try {
    for (const mode of ['legal', 'recorded', 'birth']) {
      saveUserPreferences({ theme: 'heirloom', nameLabelMode: mode });
      const loaded = loadUserPreferences();
      assert.equal(loaded.nameLabelMode, mode, `Expected nameLabelMode=${mode} to round-trip`);
    }
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }

  const parsedSingular = parseStudioShareUrl('?vault=oak-archive&root=%40I1%40');
  assert.deepEqual(parsedSingular.vaults, ['oak-archive']);
  assert.equal(parsedSingular.rootId, '@I1@');

  const parsedPlural = parseStudioShareUrl('?vaults=tree-a,tree-b&vault=tree-c');
  assert.deepEqual(parsedPlural.vaults, ['tree-a', 'tree-b']);
});

test('3D Globe Engine: splitAntimeridianCoords splits Pacific crossings cleanly and buildMapLibreStyle embeds projection & sky', () => {
  // Eastward crossing: Tokyo (139.7) -> Honolulu (-157.8) across +180/-180
  const eastCross = [[139.7, 35.7], [170, 30], [-170, 25], [-157.8, 21.3]];
  const eastSegs = splitAntimeridianCoords(eastCross);
  assert.equal(eastSegs.length, 2, 'Antimeridian crossing should split into 2 segments');
  assert.equal(eastSegs[0][eastSegs[0].length - 1][0], 180);
  assert.equal(eastSegs[1][0][0], -180);
  assert.ok(Math.abs(eastSegs[0][eastSegs[0].length - 1][1] - eastSegs[1][0][1]) < 1e-6);
  for (const seg of eastSegs) {
    for (let i = 1; i < seg.length; i++) {
      assert.ok(Math.abs(seg[i][0] - seg[i - 1][0]) <= 180, 'No segment may jump >180 degrees longitude');
    }
  }

  // Westward crossing: -170 -> +170
  const westSegs = splitAntimeridianCoords([[-170, -35], [170, -37]]);
  assert.equal(westSegs.length, 2);
  assert.equal(westSegs[0][westSegs[0].length - 1][0], -180);
  assert.equal(westSegs[1][0][0], 180);

  // Non-crossing route stays single LineString segment
  const atlantic = splitAntimeridianCoords([[-74, 40.7], [-30, 48], [-0.1, 51.5]]);
  assert.equal(atlantic.length, 1);
  assert.equal(atlantic[0].length, 3);

  // Style JSON embeds globe/mercator projection and sky deterministically
  const globeAtlas = buildMapLibreStyle('atlas', false, true);
  assert.equal(globeAtlas.projection.type, 'globe');
  assert.ok(globeAtlas.sky && globeAtlas.sky['sky-color']);

  const flatSat = buildMapLibreStyle('satellite', false, false);
  assert.equal(flatSat.projection.type, 'mercator');
  assert.equal(flatSat.sky, undefined);
});

test('Backend security hardening: headers, CORS X-GitHub-Token, sandboxed vault proxy, share rate-limit, empty portrait slug guard & HTML-escaped emails', async () => {
  const sentEmails = [];
  const store = createMemoryStore([
    {
      vaultId: 'demo-sec',
      title: 'Oak <script>alert(1)</script> Archive',
      repo: 'owner/demo-sec',
      members: [
        { email: 'admin@example.com', role: 'admin', status: 'active' },
        { email: 'contrib@example.com', role: 'contributor', status: 'active' },
      ],
    },
  ]);

  const github = {
    hasToken: true,
    async getRawFile() {
      return { buffer: Buffer.from('<html><script>bad()</script></html>'), contentType: 'text/html' };
    },
    async getBranchSha() { return 'sha_base'; },
    async createBranch() { return { ref: 'refs/heads/b1' }; },
    async putFile() { return { commit: { sha: 'sha_1' } }; },
    async openPullRequest() { return { number: 7, html_url: 'https://github.com/owner/demo-sec/pull/7' }; },
    async createIssue() { return { number: 9, html_url: 'https://github.com/owner/demo-sec/issues/9' }; },
  };

  const tokenMap = {
    'tok-admin': { email: 'admin@example.com', name: 'Admin <b>Boss</b>' },
    'tok-contrib': { email: 'contrib@example.com', name: 'Cousin <img src=x onerror=alert(1)>' },
  };

  const handler = createBridgeHandler({
    store,
    github,
    staticDir: ROOT,
    shareRateLimit: { windowMs: 60_000, max: 2 },
    sendEmail: async (payload) => {
      sentEmails.push(payload);
      return { sent: true };
    },
    verifyToken: async (tok) => {
      if (!tokenMap[tok]) throw new Error('Invalid token');
      return tokenMap[tok];
    },
  });

  const server = http.createServer(handler);
  await new Promise(res => server.listen(0, '127.0.0.1', res));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Security headers on JSON & static HTML + Permissions-Policy preserves microphone=(self)
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('x-frame-options'), 'DENY');
    assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.match(healthRes.headers.get('permissions-policy') || '', /microphone=\(self\)/);
    assert.match(healthRes.headers.get('strict-transport-security') || '', /max-age=31536000/);

    const indexRes = await fetch(`${baseUrl}/`);
    assert.equal(indexRes.status, 200);
    assert.equal(indexRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(indexRes.headers.get('x-frame-options'), 'DENY');

    // 2. OPTIONS preflight allows X-GitHub-Token
    const optRes = await fetch(`${baseUrl}/api/vaults/bootstrap-github`, { method: 'OPTIONS' });
    assert.equal(optRes.status, 204);
    assert.match(optRes.headers.get('access-control-allow-headers') || '', /X-GitHub-Token/);

    // 3. Raw vault file proxy sets sandboxed CSP
    const rawRes = await fetch(`${baseUrl}/api/vaults/demo-sec/file/notes/page.html`, {
      headers: { Authorization: 'Bearer tok-contrib' },
    });
    assert.equal(rawRes.status, 200);
    assert.equal(rawRes.headers.get('content-security-policy'), "default-src 'none'; sandbox");

    // 4. Share rate-limiting (max: 2 -> 3rd returns 429)
    const s1 = await fetch(`${baseUrl}/api/shares`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vaults: ['shire-demo'] }),
    });
    assert.equal(s1.status, 201);
    const s2 = await fetch(`${baseUrl}/api/shares`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vaults: ['shire-demo'] }),
    });
    assert.equal(s2.status, 201);
    const s3 = await fetch(`${baseUrl}/api/shares`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vaults: ['shire-demo'] }),
    });
    assert.equal(s3.status, 429);

    // 5. Empty-alphanumeric personId rejected with 400 on direct-portrait
    const badPortrait = await fetch(`${baseUrl}/api/vaults/demo-sec/direct-portrait`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ personId: '@@@!!!', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }),
    });
    assert.equal(badPortrait.status, 400);

    // 6. All three notification emails escape HTML tags cleanly
    const fbRes = await fetch(`${baseUrl}/api/vaults/demo-sec/feedback`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-contrib', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: 'bug',
        message: 'Broken button <script>alert(2)</script>',
        context: { humanSummary: 'Map view <img src=x onerror=alert(3)>' },
      }),
    });
    assert.equal(fbRes.status, 201);

    const invRes = await fetch(`${baseUrl}/api/vaults/demo-sec/invites`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ invites: [{ email: 'rel@example.com', role: 'contributor' }] }),
    });
    assert.equal(invRes.status, 201);

    const prRes = await fetch(`${baseUrl}/api/vaults/demo-sec/submit-pr`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-contrib', 'Content-Type': 'application/json' },
      body: JSON.stringify({ draft: { stories: { '@I1@': [{ title: 'Hi', body: 'Test' }] } } }),
    });
    assert.equal(prRes.status, 201);

    assert.equal(sentEmails.length, 3, 'Expected feedback, invite, and PR notification emails');
    for (const em of sentEmails) {
      assert.doesNotMatch(em.html, /<script|<img|<b>/i, `Unescaped HTML detected in email: ${em.html}`);
    }
  } finally {
    server.close();
  }
});

test('HTML, CSS, and Service Worker accessibility & mobile layout invariants hold in v3.24.3', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');

  // WCAG 1.4.4 pinch-zoom unlocked
  assert.doesNotMatch(html, /user-scalable\s*=\s*no/i);
  assert.doesNotMatch(html, /maximum-scale\s*=\s*1/i);
  assert.match(html, /class="seg-control seg-2"[^>]*id="color-lens-group"/);
  assert.match(html, /data-view="descendants"[^>]*aria-label="Descendants"/);
  assert.doesNotMatch(html, /id="lightbox-img"[^>]*src=""/);

  // Canonical z-index tokens & mobile actions-island fixed-positioning fix
  assert.match(css, /--z-popover:\s*\d+/);
  assert.match(css, /--z-modal:\s*\d+/);
  assert.match(css, /\.actions-island\s*\{[^}]*backdrop-filter:\s*none/s);

  assert.match(html, /id="open-guide-btn"[^>]*href="\.\/guide\.html"/);

  // Service worker cache bumped (>= v3.24.3)
  assert.match(sw, /fts-shell-v3-(?:24-[3-9]|(?:2[5-9]|[3-9]\d)-\d+)/);
});
