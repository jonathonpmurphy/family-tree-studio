/**
 * bridge-app.mjs — Hermetic Auth, Dynamic QR Shares, User Preferences & Auto-PR Bridge HTTP Handler.
 * Also optionally serves the static Family Tree Studio web app so one Cloud Run service powers
 * both the interactive Studio UI and the secure API seamlessly!
 */

import fs from 'node:fs';
import path from 'node:path';
import { buildPrPlanFromDraft, createGitHubClient } from './github-client.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.ged': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

async function defaultSendEmail({ to, subject, html }) {
  const apiKey = process.env.RESEND_API_KEY || '';
  const from = process.env.EMAIL_FROM || 'Family Tree Studio <onboarding@resend.dev>';
  if (!apiKey || !to) return { sent: false, reason: 'unconfigured' };
  const recipients = Array.isArray(to) ? to.filter(Boolean) : [to].filter(Boolean);
  if (recipients.length === 0) return { sent: false, reason: 'no_recipients' };
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from, to: recipients, subject, html }),
  });
  return { sent: res.ok, status: res.status };
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(self), geolocation=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
};

function escEmailHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getClientIp(req) {
  const fwd = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket?.remoteAddress || 'unknown';
}

function createRateLimiter({ windowMs = 10 * 60 * 1000, max = 25 } = {}) {
  const buckets = new Map();
  return function check(key) {
    const now = Date.now();
    const arr = (buckets.get(key) || []).filter(ts => now - ts < windowMs);
    if (arr.length >= max) {
      buckets.set(key, arr);
      return false;
    }
    arr.push(now);
    buckets.set(key, arr);
    if (buckets.size > 2000) {
      for (const [k, v] of buckets.entries()) {
        if (!v.some(ts => now - ts < windowMs)) buckets.delete(k);
      }
    }
    return true;
  };
}

function sendJson(res, status, data, corsOrigin) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': corsOrigin || '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-GitHub-Token',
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
    cleanPath === '/manifest.webmanifest' || cleanPath === '/sw.js' ||
    cleanPath.startsWith('/src/') || cleanPath.startsWith('/vaults/shire-demo/') ||
    cleanPath.startsWith('/docs/') || cleanPath.startsWith('/templates/');
  if (!allowed || cleanPath.includes('..')) return false;

  const fullPath = path.join(staticDir, cleanPath);
  if (!fullPath.startsWith(path.resolve(staticDir)) || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    return false;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': (ext === '.html' || cleanPath === '/sw.js') ? 'no-cache' : 'public, max-age=300',
  });
  fs.createReadStream(fullPath).pipe(res);
  return true;
}

export function createBridgeHandler({ store, github, verifyToken, corsOrigin = '*', staticDir = null, publicConfig = {}, sendEmail = defaultSendEmail, shareRateLimit = null }) {
  const allowShareRequest = createRateLimiter(shareRateLimit || { windowMs: 10 * 60 * 1000, max: 25 });

  return async function handleRequest(req, res) {
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname;
    const method = req.method || 'GET';

    if (method === 'OPTIONS') {
      res.writeHead(204, {
        ...SECURITY_HEADERS,
        'Access-Control-Allow-Origin': corsOrigin,
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-GitHub-Token',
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
      sendJson(res, 200, {
        ok: true,
        firebase: publicConfig.firebase || null,
        googleClientId: publicConfig.googleClientId || '',
        emailNotificationsEnabled: Boolean(publicConfig.emailNotificationsEnabled),
      }, corsOrigin);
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
        if (!allowShareRequest(getClientIp(req))) {
          sendJson(res, 429, { error: 'Too many short QR links created recently. Please wait a few minutes and try again.' }, corsOrigin);
          return;
        }
        const body = await readJsonBody(req, 32 * 1024);
        let creator = 'public';
        const authHdr = req.headers.authorization || '';
        if (authHdr.startsWith('Bearer ')) {
          try {
            const u = await verifyToken(authHdr.slice(7).trim());
            if (u?.email) creator = u.email;
          } catch {}
        }
        if (body?.code) {
          if (creator === 'public') {
            sendJson(res, 401, { error: 'Sign in with Google to reserve a custom share code.' }, corsOrigin);
            return;
          }
          const requestedCode = String(body.code).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24);
          const existingShare = requestedCode ? await store.getShare(requestedCode) : null;
          if (existingShare && existingShare.createdBy && existingShare.createdBy !== 'public' && existingShare.createdBy !== creator) {
            sendJson(res, 409, { error: 'That custom share code is already in use.' }, corsOrigin);
            return;
          }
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

      if (method === 'GET' && pathname === '/api/vaults/capabilities') {
        const isAdmin = typeof store.isAnyVaultAdmin === 'function'
          ? await store.isAnyVaultAdmin(user.email)
          : (await store.listVaultsForEmail(user.email)).some(v => v.role === 'admin');
        if (!isAdmin) {
          sendJson(res, 200, { ok: true, hasToken: false, ownerLogin: '', canCreateRepo: false }, corsOrigin);
          return;
        }
        const caps = typeof github?.getCapabilities === 'function'
          ? await github.getCapabilities()
          : { hasToken: Boolean(github?.hasToken), ownerLogin: '', canCreateRepo: false };
        sendJson(res, 200, { ok: true, ...caps }, corsOrigin);
        return;
      }

      if (method === 'POST' && pathname === '/api/vaults/create') {
        const body = await readJsonBody(req, 18 * 1024 * 1024);
        const vaultId = String(body.vaultId || body.repoName || '')
          .trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
        const title = String(body.title || vaultId || 'Family Archive').trim();
        const repoName = String(body.repoName || vaultId || '').trim();
        const existingRepo = String(body.existingRepo || '').trim();
        const organization = String(body.organization || '').trim();
        const repoFiles = Array.isArray(body.repoFiles) ? body.repoFiles : [];

        if (!vaultId) { sendJson(res, 400, { error: 'Valid vaultId / repository name is required.' }, corsOrigin); return; }
        if (repoFiles.length === 0) { sendJson(res, 400, { error: 'Initial vault files (tree.manifest.json & tree.ged) are required.' }, corsOrigin); return; }
        if (existingRepo && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(existingRepo)) {
          sendJson(res, 400, { error: 'existingRepo must be in owner/repo format.' }, corsOrigin);
          return;
        }

        const existingVault = await store.getVault(vaultId);
        if (existingVault) {
          sendJson(res, 409, { error: `Vault "${vaultId}" is already registered. Pick a unique repository name.` }, corsOrigin);
          return;
        }

        // CRITICAL SECURITY GUARD 1: Never allow binding an existingRepo already registered to another private vault!
        if (existingRepo && typeof store.findVaultByRepo === 'function') {
          const boundVault = await store.findVaultByRepo(existingRepo);
          if (boundVault) {
            sendJson(res, 409, { error: `GitHub repository "${existingRepo}" is already attached to an existing private family vault.` }, corsOrigin);
            return;
          }
        }

        // CRITICAL SECURITY GUARD 2: Server GITHUB_TOKEN may ONLY be used by an existing vault Admin.
        // Non-admin users must supply their own per-request X-GitHub-Token (never stored/logged) or create locally.
        const userGhToken = String(req.headers['x-github-token'] || '').trim();
        if (!userGhToken) {
          const isAdmin = typeof store.isAnyVaultAdmin === 'function'
            ? await store.isAnyVaultAdmin(user.email)
            : (await store.listVaultsForEmail(user.email)).some(v => v.role === 'admin');
          if (!isAdmin) {
            sendJson(res, 403, { error: 'Only an existing vault Admin may provision repositories with the server GitHub token. Supply your own GitHub token or create locally.' }, corsOrigin);
            return;
          }
        }
        const gh = userGhToken ? createGitHubClient({ token: userGhToken }) : github;
        if (!gh || gh.hasToken === false) {
          sendJson(res, 503, { error: 'No GitHub token available to create a private repository. Connect a token or create locally.' }, corsOrigin);
          return;
        }

        let targetRepo = existingRepo;
        let defaultBranch = 'main';
        let repoUrl = existingRepo ? `https://github.com/${existingRepo}` : '';

        if (!targetRepo) {
          try {
            const created = await gh.createPrivateRepo({
              name: repoName,
              description: `Private hermetic family archive for ${title} (Family Tree Studio)`,
              organization,
            });
            targetRepo = created.fullName;
            defaultBranch = created.defaultBranch || 'main';
            repoUrl = created.htmlUrl || `https://github.com/${targetRepo}`;
          } catch (err) {
            const scopeHint = err.status === 403 || err.status === 404
              ? ' The attached GitHub token is scoped to existing repositories only (lacks repository creation permission). You can either link an empty private repo you created on GitHub, supply a repo-creation token, or open this branched tree locally now!'
              : '';
            sendJson(res, err.status === 422 ? 422 : 403, {
              error: `Could not create private GitHub repo "${repoName}": ${err.message}.${scopeHint}`,
              code: 'REPO_CREATE_FAILED',
            }, corsOrigin);
            return;
          }
        }

        if (typeof store.findVaultByRepo === 'function') {
          const boundAfterCreate = await store.findVaultByRepo(targetRepo);
          if (boundAfterCreate) {
            sendJson(res, 409, { error: `GitHub repository "${targetRepo}" is already attached to an existing private family vault.` }, corsOrigin);
            return;
          }
        }

        // Commit initial vault files safely (manifest, tree.ged, portraits-bundle, sidecars, README)
        let committed = 0;
        for (const f of repoFiles) {
          const safe = safeVaultPath(f?.path);
          if (!safe) continue;
          await gh.putFile(targetRepo, defaultBranch, safe, {
            contentUtf8: f.contentUtf8,
            contentBase64: f.contentBase64,
            message: `init(${vaultId}): seed ${safe} via Family Tree Studio`,
          });
          committed++;
        }

        const admins = Array.isArray(body.admins) ? body.admins : [];
        const invites = Array.isArray(body.invites) ? body.invites : [];
        const createdVault = await store.createVault({
          vaultId,
          title,
          repo: targetRepo,
          defaultBranch,
          admins,
          invites,
          createdBy: user.email,
        });

        sendJson(res, 201, {
          ok: true,
          vaultId: createdVault.vaultId,
          title: createdVault.title,
          repo: createdVault.repo,
          repoUrl,
          defaultBranch,
          committedFiles: committed,
          members: createdVault.members,
        }, corsOrigin);
        return;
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
          ...SECURITY_HEADERS,
          'Content-Type': file.contentType,
          'Content-Security-Policy': "default-src 'none'; sandbox",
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
        const body = await readJsonBody(req, 24 * 1024 * 1024);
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
            if (c.kind === 'portraits' || c.kind === 'documents' || c.kind === 'gedcom') continue;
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
        if (typeof store.appendAuditEvent === 'function') {
          await store.appendAuditEvent(vaultId, { actor: user.email, action: 'pr_submitted', detail: `Opened PR #${pr.number} (${plan.commits.length} file(s))` });
        }
        let adminsNotified = false;
        try {
          const allMembers = await store.listMembers(vaultId);
          const adminEmails = allMembers
            .filter(m => m.role === 'admin' && m.email && m.email.toLowerCase() !== user.email.toLowerCase())
            .map(m => m.email);
          if (adminEmails.length > 0 && typeof sendEmail === 'function') {
            const origin = req.headers.origin || (req.headers.host ? `https://${req.headers.host}` : '');
            const vaultLink = origin ? `${origin}/?vaults=${encodeURIComponent(vaultId)}` : '';
            const em = await sendEmail({
              to: adminEmails,
              subject: `[${vault.title || vaultId}] New family update from ${contributor.name} (PR #${pr.number})`,
              html: `<p><strong>${escEmailHtml(contributor.name)}</strong> submitted ${plan.commits.length} update(s) to <strong>${escEmailHtml(vault.title || vaultId)}</strong>.</p><p>${vaultLink ? `<a href="${escEmailHtml(vaultLink)}">Open Admin Review Queue</a>` : 'Open Family Tree Studio → Apps → Admin Review Queue to review and approve.'}</p>`,
            });
            adminsNotified = Boolean(em?.sent);
          }
        } catch {}
        sendJson(res, 201, { ok: true, prNumber: pr.number, prUrl: pr.html_url, branch: plan.branchName, commitCount: plan.commits.length, adminsNotified }, corsOrigin);
        return;
      }

      // Any allowlisted vault member (viewer, contributor, or admin) can submit private feedback + screenshot
      if (method === 'POST' && subPath === 'feedback') {
        const body = await readJsonBody(req, 4 * 1024 * 1024);
        const categoryRaw = String(body.category || 'bug').trim().toLowerCase();
        const category = ['bug', 'data', 'design', 'idea', 'other'].includes(categoryRaw) ? categoryRaw : 'bug';
        const summary = String(body.summary || '').trim().slice(0, 180);
        const message = String(body.message || '').trim().slice(0, 4000);
        if (!message) {
          sendJson(res, 400, { error: 'Please describe your feedback or issue before submitting.' }, corsOrigin);
          return;
        }
        const context = body.context && typeof body.context === 'object' ? body.context : {};
        const screenshotDataUrl = typeof body.screenshotDataUrl === 'string' ? body.screenshotDataUrl.trim() : '';
        const shotMatch = screenshotDataUrl
          ? screenshotDataUrl.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/i)
          : null;
        if (screenshotDataUrl && !shotMatch) {
          sendJson(res, 400, { error: 'Screenshot must be a valid JPEG, PNG, or WebP image.' }, corsOrigin);
          return;
        }

        const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const feedbackId = `fb-${ts}-${Math.random().toString(36).slice(2, 6)}`;
        const reporterName = user.name || user.email.split('@')[0];
        const baseBranch = vault.defaultBranch || 'main';

        let screenshotPath = '';
        let screenshotCommitted = false;
        let reportPath = '';
        let reportCommitted = false;
        let issueUrl = '';
        let issueNumber = null;

        if (github && github.hasToken !== false) {
          if (shotMatch) {
            const ext = shotMatch[1].toLowerCase() === 'png' ? 'png' : 'jpg';
            const candidateShotPath = `feedback/screenshots/${feedbackId}.${ext}`;
            try {
              await github.putFile(vault.repo, baseBranch, candidateShotPath, {
                contentBase64: shotMatch[2].replace(/\s+/g, ''),
                message: `feedback(${feedbackId}): attach screenshot from ${reporterName}\n\nCo-authored-by: ${reporterName} <${user.email}>`,
              });
              screenshotPath = candidateShotPath;
              screenshotCommitted = true;
            } catch {}
          }

          const candidateReportPath = `feedback/reports/${feedbackId}.json`;
          try {
            const reportDoc = {
              id: feedbackId,
              vaultId,
              category,
              summary,
              message,
              reporterName,
              reporterEmail: user.email,
              createdAt: new Date().toISOString(),
              screenshotPath,
              context,
            };
            await github.putFile(vault.repo, baseBranch, candidateReportPath, {
              contentUtf8: JSON.stringify(reportDoc, null, 2) + '\n',
              message: `feedback(${feedbackId}): ${category} report from ${reporterName}\n\nCo-authored-by: ${reporterName} <${user.email}>`,
            });
            reportPath = candidateReportPath;
            reportCommitted = true;
          } catch {}

          if (typeof github.createIssue === 'function') {
            try {
              const ctxSummary = context?.humanSummary || `${context?.view?.name || 'unknown'} view`;
              const issueTitle = `[${category.toUpperCase()}] ${summary || message.slice(0, 72)}`;
              const issueBody = [
                `Submitted via **Family Tree Studio** in-app feedback by **${reporterName}** (\`${user.email}\`).`,
                '',
                message,
                '',
                '---',
                `**Context:** ${ctxSummary}`,
                `**URL:** \`${context?.urlPath || '/'}\``,
                reportPath ? `**Structured Report:** \`${reportPath}\`` : '',
                screenshotPath ? `**Screenshot:** \`${screenshotPath}\`` : '',
              ].filter(Boolean).join('\n');
              const issue = await github.createIssue(vault.repo, {
                title: issueTitle,
                body: issueBody,
              });
              if (issue?.html_url) {
                issueUrl = issue.html_url;
                issueNumber = issue.number || null;
              }
            } catch {}
          }
        }

        const screenshotPreview = (!screenshotCommitted && shotMatch && screenshotDataUrl.length <= 380000)
          ? screenshotDataUrl
          : '';

        const saved = typeof store.createFeedback === 'function'
          ? await store.createFeedback(vaultId, {
              id: feedbackId,
              category,
              summary,
              message,
              reporterEmail: user.email,
              reporterName,
              context,
              screenshotPath,
              screenshotPreview,
              reportPath,
              issueUrl,
              issueNumber,
            })
          : { id: feedbackId, category, summary, message, status: 'open', reporterEmail: user.email, reporterName, context, screenshotPath, reportPath, issueUrl, issueNumber, createdAt: new Date().toISOString() };

        if (typeof store.appendAuditEvent === 'function') {
          await store.appendAuditEvent(vaultId, {
            actor: user.email,
            action: 'feedback_submitted',
            detail: `[${category}] ${summary || message.slice(0, 70)}${screenshotPath || screenshotPreview ? ' (with screenshot)' : ''}`,
          });
        }

        let adminsNotified = false;
        try {
          const allMembers = await store.listMembers(vaultId);
          const adminEmails = allMembers
            .filter(m => m.role === 'admin' && m.email && m.email.toLowerCase() !== user.email.toLowerCase())
            .map(m => m.email);
          if (adminEmails.length > 0 && typeof sendEmail === 'function') {
            const origin = req.headers.origin || (req.headers.host ? `https://${req.headers.host}` : '');
            const vaultLink = origin ? `${origin}/?vaults=${encodeURIComponent(vaultId)}` : '';
            const em = await sendEmail({
              to: adminEmails,
              subject: `[${vault.title || vaultId}] New ${category} feedback from ${reporterName}`,
              html: `<p><strong>${escEmailHtml(reporterName)}</strong> sent in-app feedback (${escEmailHtml(category)}):</p><blockquote>${escEmailHtml(message.slice(0, 600))}</blockquote><p><strong>Context:</strong> ${escEmailHtml(context?.humanSummary || '')}</p><p>${vaultLink ? `<a href="${escEmailHtml(vaultLink)}">Open Feedback Inbox</a>` : 'Open Family Tree Studio → Apps → Feedback Inbox.'}</p>`,
            });
            adminsNotified = Boolean(em?.sent);
          }
        } catch {}

        sendJson(res, 201, {
          ok: true,
          feedback: saved,
          screenshotCommitted,
          reportCommitted,
          issueUrl,
          adminsNotified,
        }, corsOrigin);
        return;
      }

      if (membership.role !== 'admin') {
        sendJson(res, 403, { error: 'Admin privileges required for this action.' }, corsOrigin);
        return;
      }

      if (method === 'GET' && subPath === 'feedback') {
        const items = typeof store.listFeedback === 'function' ? await store.listFeedback(vaultId, 60) : [];
        sendJson(res, 200, { ok: true, items }, corsOrigin);
        return;
      }

      const fbMatch = subPath.match(/^feedback\/([^/]+)$/);
      if (method === 'PATCH' && fbMatch) {
        const feedbackId = decodeURIComponent(fbMatch[1]);
        const body = await readJsonBody(req, 16 * 1024);
        if (body.status && !['open', 'resolved'].includes(body.status)) {
          sendJson(res, 400, { error: 'status must be "open" or "resolved"' }, corsOrigin);
          return;
        }
        const updated = typeof store.updateFeedbackStatus === 'function'
          ? await store.updateFeedbackStatus(vaultId, feedbackId, {
              status: body.status,
              resolvedBy: user.email,
              adminNote: body.adminNote,
            })
          : null;
        if (!updated) {
          sendJson(res, 404, { error: 'Feedback entry not found' }, corsOrigin);
          return;
        }
        if (typeof store.appendAuditEvent === 'function') {
          await store.appendAuditEvent(vaultId, {
            actor: user.email,
            action: 'feedback_updated',
            detail: `Marked feedback ${feedbackId} as ${updated.status}`,
          });
        }
        sendJson(res, 200, { ok: true, feedback: updated }, corsOrigin);
        return;
      }

      if (method === 'GET' && subPath === 'audit') {
        const events = typeof store.listAuditEvents === 'function' ? await store.listAuditEvents(vaultId, 60) : [];
        sendJson(res, 200, { ok: true, events }, corsOrigin);
        return;
      }

      if (method === 'POST' && subPath === 'direct-portrait') {
        if (github?.hasToken === false) {
          sendJson(res, 503, { error: 'Private repository sync token (GITHUB_TOKEN) is not attached on Cloud Run yet.' }, corsOrigin);
          return;
        }
        const body = await readJsonBody(req, 6 * 1024 * 1024);
        const personId = String(body.personId || '').trim();
        const dataUrl = String(body.dataUrl || '').trim();
        const dm = dataUrl.match(/^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/i);
        if (!personId || !dm) {
          sendJson(res, 400, { error: 'Valid personId and base64 image dataUrl are required.' }, corsOrigin);
          return;
        }
        const ext = dm[1].toLowerCase() === 'png' ? 'png' : 'jpg';
        const cid = personId.replace(/[^a-zA-Z0-9_-]/g, '');
        if (!cid) {
          sendJson(res, 400, { error: 'personId must contain alphanumeric characters.' }, corsOrigin);
          return;
        }
        const relPath = `media/portraits/${cid}.${ext}`;
        const baseBranch = vault.defaultBranch || 'main';
        const actorName = user.name || user.email.split('@')[0];

        await github.putFile(vault.repo, baseBranch, relPath, {
          contentBase64: dm[2],
          message: `media(${personId}): admin updated profile portrait (${actorName})\n\nCo-authored-by: ${actorName} <${user.email}>`,
        });

        try {
          const mfRaw = await github.getRawFile(vault.repo, 'tree.manifest.json', baseBranch);
          const manifest = JSON.parse(mfRaw.buffer.toString('utf8'));
          manifest.files = manifest.files || {};
          manifest.files.portraits = { ...(manifest.files.portraits || {}), [personId]: relPath };
          if (manifest.files.portraitBundle) {
            try {
              const pbRaw = await github.getRawFile(vault.repo, manifest.files.portraitBundle, baseBranch);
              const pb = JSON.parse(pbRaw.buffer.toString('utf8'));
              pb[personId] = dataUrl;
              await github.putFile(vault.repo, baseBranch, manifest.files.portraitBundle, {
                contentUtf8: JSON.stringify(pb, null, 2) + '\n',
                message: `media(${personId}): sync portrait bundle thumbnail`,
              });
            } catch {}
          }
          await github.putFile(vault.repo, baseBranch, 'tree.manifest.json', {
            contentUtf8: JSON.stringify(manifest, null, 2) + '\n',
            message: `manifest: update portrait reference for ${personId}`,
          });
        } catch {}

        if (typeof store.appendAuditEvent === 'function') {
          await store.appendAuditEvent(vaultId, { actor: user.email, action: 'portrait_updated', detail: `Updated profile portrait for ${personId}` });
        }
        sendJson(res, 200, { ok: true, personId, path: relPath }, corsOrigin);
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
          if (typeof store.appendAuditEvent === 'function') {
            await store.appendAuditEvent(vaultId, { actor: user.email, action: 'pr_merged', detail: `Approved & merged PR #${prNumber}` });
          }
          sendJson(res, 200, { ok: true, merged: true, prNumber, result }, corsOrigin);
        } else if (body.action === 'close') {
          await github.closePullRequest(vault.repo, prNumber);
          if (typeof store.appendAuditEvent === 'function') {
            await store.appendAuditEvent(vaultId, { actor: user.email, action: 'pr_closed', detail: `Declined/closed PR #${prNumber}` });
          }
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
        if (typeof store.appendAuditEvent === 'function' && added.length > 0) {
          await store.appendAuditEvent(vaultId, { actor: user.email, action: 'member_invited', detail: `Invited ${added.map(a => `${a.email} (${a.role})`).join(', ')}` });
        }
        let emailedCount = 0;
        if (typeof sendEmail === 'function' && added.length > 0) {
          const origin = req.headers.origin || (req.headers.host ? `https://${req.headers.host}` : '');
          const inviterName = user.name || user.email.split('@')[0];
          for (const m of added) {
            try {
              const link = origin
                ? `${origin}/?vaults=${encodeURIComponent(vaultId)}${m.personId ? `&root=${encodeURIComponent(m.personId)}` : ''}`
                : '';
              const em = await sendEmail({
                to: m.email,
                subject: `You're invited to ${vault.title || vaultId} on Family Tree Studio`,
                html: `<p><strong>${escEmailHtml(inviterName)}</strong> invited you (${escEmailHtml(m.role)}) to explore and contribute to <strong>${escEmailHtml(vault.title || vaultId)}</strong>.</p><p>${link ? `<a href="${escEmailHtml(link)}">Open Private Family Tree →</a>` : 'Sign in with Google on Family Tree Studio to unlock your private family archive.'}</p>`,
              });
              if (em?.sent) emailedCount++;
            } catch {}
          }
        }
        sendJson(res, 201, { ok: true, invited: added, emailedCount }, corsOrigin);
        return;
      }

      const memMatch = subPath.match(/^members\/(.+)$/);
      if (memMatch && method === 'PATCH') {
        const targetEmail = decodeURIComponent(memMatch[1]);
        const body = await readJsonBody(req);
        const updated = await store.upsertMember(vaultId, { email: targetEmail, role: body.role, personId: body.personId, invitedBy: user.email });
        if (typeof store.appendAuditEvent === 'function') {
          await store.appendAuditEvent(vaultId, { actor: user.email, action: 'member_updated', detail: `Updated ${targetEmail} (role=${updated.role}${updated.personId ? `, node=${updated.personId}` : ''})` });
        }
        sendJson(res, 200, { ok: true, member: updated }, corsOrigin);
        return;
      }
      if (memMatch && method === 'DELETE') {
        const targetEmail = decodeURIComponent(memMatch[1]);
        const removed = await store.removeMember(vaultId, targetEmail);
        if (typeof store.appendAuditEvent === 'function' && removed) {
          await store.appendAuditEvent(vaultId, { actor: user.email, action: 'member_removed', detail: `Revoked access for ${targetEmail}` });
        }
        sendJson(res, 200, { ok: true, removed }, corsOrigin);
        return;
      }

      sendJson(res, 404, { error: 'Not found' }, corsOrigin);
    } catch (err) {
      sendJson(res, err.status || 500, { error: err.message || 'Internal server error' }, corsOrigin);
    }
  };
}
