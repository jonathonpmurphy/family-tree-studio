/**
 * bridge-app.mjs — Hermetic Auth, Dynamic QR Shares, User Preferences & Auto-PR Bridge HTTP Handler.
 * Also optionally serves the static Family Tree Studio web app so one Cloud Run service powers
 * both the interactive Studio UI and the secure API seamlessly!
 */

import fs from 'node:fs';
import path from 'node:path';
import { buildPrPlanFromDraft } from './github-client.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.ged': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, data, corsOrigin) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': corsOrigin || '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 12 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Payload too large');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

function safeVaultPath(relPath) {
  const decoded = decodeURIComponent(relPath || '').replace(/^\/+/, '');
  if (!decoded || decoded.includes('..') || decoded.includes('\\') || decoded.startsWith('.git')) return null;
  return decoded;
}

function tryServeStatic(staticDir, pathname, res) {
  if (!staticDir) return false;
  const cleanPath = pathname === '/' ? '/index.html' : pathname;
  // Only expose public frontend assets (never backend/, tests/, scripts/, or dotfiles!)
  const allowed = cleanPath === '/index.html' || cleanPath === '/guide.html' || cleanPath === '/styles.css' ||
    cleanPath.startsWith('/src/') || cleanPath.startsWith('/vaults/shire-demo/') || cleanPath.startsWith('/docs/');
  if (!allowed || cleanPath.includes('..')) return false;

  const fullPath = path.join(staticDir, cleanPath);
  if (!fullPath.startsWith(path.resolve(staticDir)) || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    return false;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
  });
  fs.createReadStream(fullPath).pipe(res);
  return true;
}

export function createBridgeHandler({ store, github, verifyToken, corsOrigin = '*', staticDir = null, publicConfig = {} }) {
  return async function handleRequest(req, res) {
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname;
    const method = req.method || 'GET';

    if (method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': corsOrigin,
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      });
      res.end();
      return;
    }

    // Serve static frontend assets for non-/api routes when hosted on Cloud Run
    if (!pathname.startsWith('/api/')) {
      if (method === 'GET' && tryServeStatic(staticDir, pathname, res)) return;
      sendJson(res, 404, { error: 'Not found' }, corsOrigin);
      return;
    }

    if (method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, { ok: true, service: 'family-tree-studio-bridge', version: '3.0.0' }, corsOrigin);
      return;
    }

    if (method === 'GET' && pathname === '/api/config') {
      sendJson(res, 200, { ok: true, firebase: publicConfig.firebase || null, googleClientId: publicConfig.googleClientId || '' }, corsOrigin);
      return;
    }

    // Dynamic Short QR Share Links (zero private data stored — only opaque vault IDs & view settings!)
    const shareGetMatch = pathname.match(/^\/api\/shares\/([a-zA-Z0-9_-]{3,32})$/);
    if (method === 'GET' && shareGetMatch) {
      try {
        const share = await store.getShare(shareGetMatch[1]);
        if (!share) { sendJson(res, 404, { error: 'Share code not found' }, corsOrigin); return; }
        sendJson(res, 200, { ok: true, share }, corsOrigin);
      } catch (err) {
        sendJson(res, 500, { error: err.message }, corsOrigin);
      }
      return;
    }

    if (method === 'POST' && pathname === '/api/shares') {
      try {
        const body = await readJsonBody(req, 32 * 1024);
        let creator = 'public';
        const authHdr = req.headers.authorization || '';
        if (authHdr.startsWith('Bearer ')) {
          try {
            const u = await verifyToken(authHdr.slice(7).trim());
            if (u?.email) creator = u.email;
          } catch {}
        }
        const share = await store.createShare(body, creator);
        sendJson(res, 201, { ok: true, code: share.code, share }, corsOrigin);
      } catch (err) {
        sendJson(res, err.status || 500, { error: err.message }, corsOrigin);
      }
      return;
    }

    // Zero-PII public vault teaser for Private QR Landing Cards (never exposes emails, repo names, or tree data!)
    const publicMetaMatch = pathname.match(/^\/api\/vaults\/([^/]+)\/public-meta$/);
    if (method === 'GET' && publicMetaMatch) {
      try {
        const vid = decodeURIComponent(publicMetaMatch[1]);
        const v = await store.getVault(vid);
        if (!v) {
          sendJson(res, 404, { ok: false, exists: false, vaultId: vid }, corsOrigin);
          return;
        }
        sendJson(res, 200, {
          ok: true,
          exists: true,
          vaultId: v.vaultId || vid,
          title: v.title || vid,
          private: true,
          repoConnected: github?.hasToken !== false,
        }, corsOrigin);
      } catch (err) {
        sendJson(res, 500, { error: err.message }, corsOrigin);
      }
      return;
    }

    // All routes below require a verified Bearer token
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      sendJson(res, 401, { error: 'Missing Authorization Bearer token' }, corsOrigin);
      return;
    }

    let user;
    try {
      user = await verifyToken(token);
      if (!user?.email) throw new Error('Token missing email claim');
    } catch (err) {
      sendJson(res, 401, { error: `Invalid auth token: ${err.message}` }, corsOrigin);
      return;
    }

    try {
      if (method === 'GET' && pathname === '/api/me') {
        const vaults = await store.listVaultsForEmail(user.email);
        const prefs = await store.getUserPrefs(user.email);
        sendJson(res, 200, { email: user.email, name: user.name || user.email.split('@')[0], vaults, prefs }, corsOrigin);
        return;
      }

      if (pathname === '/api/prefs') {
        if (method === 'GET') {
          const prefs = await store.getUserPrefs(user.email);
          sendJson(res, 200, { ok: true, prefs }, corsOrigin);
          return;
        }
        if (method === 'PUT') {
          const body = await readJsonBody(req, 32 * 1024);
          const saved = await store.saveUserPrefs(user.email, body.prefs || body);
          sendJson(res, 200, { ok: true, prefs: saved }, corsOrigin);
          return;
        }
      }

      // Vault-scoped routes: /api/vaults/:vaultId/...
      const m = pathname.match(/^\/api\/vaults\/([^/]+)\/(.+)$/);
      if (!m) { sendJson(res, 404, { error: 'Not found' }, corsOrigin); return; }

      const vaultId = decodeURIComponent(m[1]);
      const subPath = m[2];
      const vault = await store.getVault(vaultId);
      if (!vault) { sendJson(res, 404, { error: 'Vault not found' }, corsOrigin); return; }

      const membership = await store.getMembership(vaultId, user.email);
      if (!membership) { sendJson(res, 403, { error: 'You are not allowlisted for this private family archive.' }, corsOrigin); return; }

      if (method === 'GET' && subPath.startsWith('file/')) {
        if (github?.hasToken === false) {
          sendJson(res, 503, {
            error: 'Private repository sync token (GITHUB_TOKEN) is not attached on Cloud Run yet. Ask a vault Admin to connect a fine-grained GitHub token scoped to this archive.',
          }, corsOrigin);
          return;
        }
        const rel = safeVaultPath(subPath.slice(5));
        if (!rel) { sendJson(res, 400, { error: 'Invalid file path' }, corsOrigin); return; }
        const file = await github.getRawFile(vault.repo, rel, vault.defaultBranch || 'main');
        res.writeHead(200, {
          'Content-Type': file.contentType,
          'Access-Control-Allow-Origin': corsOrigin,
          'Cache-Control': 'private, max-age=60',
        });
        res.end(file.buffer);
        return;
      }

      if (method === 'POST' && subPath === 'submit-pr') {
        if (!['contributor', 'admin'].includes(membership.role)) {
          sendJson(res, 403, { error: 'Viewer role cannot submit edits. Ask a vault Admin for Contributor access.' }, corsOrigin);
          return;
        }
        const body = await readJsonBody(req);
        const draft = body.draft || {};
        const contributor = { name: user.name || user.email.split('@')[0], email: user.email };
        const plan = buildPrPlanFromDraft(draft, contributor);
        if (plan.commits.length === 0) {
          sendJson(res, 400, { error: 'Draft basket has no valid changes to submit.' }, corsOrigin);
          return;
        }
        const baseBranch = vault.defaultBranch || 'main';
        const baseSha = await github.getBranchSha(vault.repo, baseBranch);
        await github.createBranch(vault.repo, plan.branchName, baseSha);
        for (const c of plan.commits) {
          await github.putFile(vault.repo, plan.branchName, c.path, c);
        }
        try {
          const mfRaw = await github.getRawFile(vault.repo, 'tree.manifest.json', plan.branchName);
          const manifest = JSON.parse(mfRaw.buffer.toString('utf8'));
          manifest.files = manifest.files || { gedcom: 'tree.ged', patches: [], stories: [], pets: [], works: [], heirlooms: [], dna: [], relations: [], trips: [], events: [], portraits: {} };
          for (const c of plan.commits) {
            if (c.kind === 'portraits' || c.kind === 'documents') continue;
            manifest.files[c.kind] = manifest.files[c.kind] || [];
            if (!manifest.files[c.kind].includes(c.path)) manifest.files[c.kind].push(c.path);
          }
          manifest.files.portraits = { ...(manifest.files.portraits || {}), ...plan.portraitPaths };
          await github.putFile(vault.repo, plan.branchName, 'tree.manifest.json', {
            contentUtf8: JSON.stringify(manifest, null, 2) + '\n',
            message: `manifest: register ${plan.commits.length} contribution file(s) from ${contributor.name}`,
          });
        } catch {}

        const pr = await github.openPullRequest(vault.repo, { title: plan.prTitle, body: plan.prBody, head: plan.branchName, base: baseBranch });
        sendJson(res, 201, { ok: true, prNumber: pr.number, prUrl: pr.html_url, branch: plan.branchName, commitCount: plan.commits.length }, corsOrigin);
        return;
      }

      if (membership.role !== 'admin') {
        sendJson(res, 403, { error: 'Admin privileges required for this action.' }, corsOrigin);
        return;
      }

      if (method === 'GET' && subPath === 'prs') {
        sendJson(res, 200, { prs: await github.listPullRequests(vault.repo, 'open') }, corsOrigin);
        return;
      }

      const prMatch = subPath.match(/^prs\/(\d+)\/review$/);
      if (method === 'POST' && prMatch) {
        const prNumber = parseInt(prMatch[1], 10);
        const body = await readJsonBody(req);
        if (body.action === 'merge') {
          const result = await github.mergePullRequest(vault.repo, prNumber, body.comment || '');
          sendJson(res, 200, { ok: true, merged: true, prNumber, result }, corsOrigin);
        } else if (body.action === 'close') {
          await github.closePullRequest(vault.repo, prNumber);
          sendJson(res, 200, { ok: true, closed: true, prNumber }, corsOrigin);
        } else {
          sendJson(res, 400, { error: 'action must be "merge" or "close"' }, corsOrigin);
        }
        return;
      }

      if (method === 'GET' && subPath === 'members') {
        sendJson(res, 200, { members: await store.listMembers(vaultId) }, corsOrigin);
        return;
      }

      if (method === 'POST' && subPath === 'invites') {
        const body = await readJsonBody(req);
        const list = Array.isArray(body.invites) ? body.invites : [body];
        const added = [];
        for (const item of list) {
          if (!item?.email) continue;
          added.push(await store.upsertMember(vaultId, { email: item.email, role: item.role || 'contributor', personId: item.personId || null, invitedBy: user.email, status: 'invited' }));
        }
        sendJson(res, 201, { ok: true, invited: added }, corsOrigin);
        return;
      }

      const memMatch = subPath.match(/^members\/(.+)$/);
      if (memMatch && method === 'PATCH') {
        const targetEmail = decodeURIComponent(memMatch[1]);
        const body = await readJsonBody(req);
        const updated = await store.upsertMember(vaultId, { email: targetEmail, role: body.role, personId: body.personId, invitedBy: user.email });
        sendJson(res, 200, { ok: true, member: updated }, corsOrigin);
        return;
      }
      if (memMatch && method === 'DELETE') {
        const targetEmail = decodeURIComponent(memMatch[1]);
        const removed = await store.removeMember(vaultId, targetEmail);
        sendJson(res, 200, { ok: true, removed }, corsOrigin);
        return;
      }

      sendJson(res, 404, { error: 'Not found' }, corsOrigin);
    } catch (err) {
      sendJson(res, err.status || 500, { error: err.message || 'Internal server error' }, corsOrigin);
    }
  };
}
