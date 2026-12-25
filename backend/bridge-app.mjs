/**
 * bridge-app.mjs — Auth, Dynamic QR Shares, User Preferences, GitHub OAuth & Auto-PR Bridge HTTP Handler.
 * Serves the static Family Tree Studio web app and API from one Cloud Run service.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { buildPrPlanFromDraft, createGitHubClient, mergeManifestJson } from './github-client.mjs';
import { sealSecret, unsealSecret } from './firestore-store.mjs';

function isFirestoreVault(v) {
  return Boolean(v?.storage === 'firestore' || String(v?.repo || '').startsWith('firestore://'));
}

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
  // Only expose public frontend assets (never backend/, tests/, scripts/, or dotfiles)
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

function deriveRequestOrigin(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || 'https';
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  return host ? `${proto}://${host}` : '';
}

export function createBridgeHandler({
  store,
  github,
  verifyToken,
  corsOrigin = '*',
  staticDir = null,
  publicConfig = {},
  sendEmail = defaultSendEmail,
  shareRateLimit = null,
  appFeedbackRepo = process.env.APP_FEEDBACK_REPO || process.env.PUBLIC_STUDIO_REPO || '',
  publicFeedbackRepo = '',
  appAdminEmails = (process.env.APP_ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
  githubOAuthClientId = process.env.GITHUB_OAUTH_CLIENT_ID || '',
  githubOAuthClientSecret = process.env.GITHUB_OAUTH_CLIENT_SECRET || '',
  oauthFetcher = fetch,
  githubClientFactory = createGitHubClient,
}) {
  const allowShareRequest = createRateLimiter(shareRateLimit || { windowMs: 10 * 60 * 1000, max: 25 });
  const allowFeedbackRequest = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 20 });
  const appAdminSet = new Set((appAdminEmails || []).map(s => String(s || '').trim().toLowerCase()).filter(Boolean));
  let resolvedFeedbackRepo = publicFeedbackRepo || appFeedbackRepo || '';

  // Ephemeral 10-minute state maps for GitHub OAuth Web Popup & Device Flow
  const pendingGhOAuthStates = new Map();
  const pendingGhDeviceFlows = new Map();
  const vaultGhClientCache = new Map();

  function pruneExpiredFlows() {
    const now = Date.now();
    for (const [k, v] of pendingGhOAuthStates.entries()) {
      if (now > v.expiresAt) pendingGhOAuthStates.delete(k);
    }
    for (const [k, v] of pendingGhDeviceFlows.entries()) {
      if (now > v.expiresAt) pendingGhDeviceFlows.delete(k);
    }
  }

  async function resolveGitHubOAuthConfig() {
    let clientId = String(githubOAuthClientId || '').trim();
    let clientSecret = String(githubOAuthClientSecret || '').trim();
    if (!clientId && typeof store.getSystemConfig === 'function') {
      try {
        const cfg = await store.getSystemConfig('github_oauth');
        if (cfg?.clientId) {
          clientId = String(cfg.clientId).trim();
          clientSecret = cfg.encryptedClientSecret ? unsealSecret(cfg.encryptedClientSecret) : '';
        }
      } catch {}
    }
    const mode = (clientId && clientSecret) ? 'web_popup' : (clientId ? 'device_flow' : 'token_assist');
    return { clientId, clientSecret, mode };
  }

  function resolveVaultGitHubClient(vault) {
    if (vault?.encryptedGithubToken) {
      const cacheKey = `${vault.vaultId}::${vault.encryptedGithubToken.slice(-24)}`;
      const cached = vaultGhClientCache.get(cacheKey);
      if (cached) return cached;
      const rawTok = unsealSecret(vault.encryptedGithubToken);
      if (rawTok) {
        const client = githubClientFactory({ token: rawTok });
        if (vaultGhClientCache.size > 60) vaultGhClientCache.clear();
        vaultGhClientCache.set(cacheKey, client);
        return client;
      }
    }
    return github;
  }

  async function getAppFeedbackRepo() {
    if (resolvedFeedbackRepo) return resolvedFeedbackRepo;
    if (typeof github?.getCapabilities === 'function' && github.hasToken !== false) {
      try {
        const caps = await github.getCapabilities();
        if (caps?.ownerLogin) {
          resolvedFeedbackRepo = `${caps.ownerLogin}/family-tree-studio`;
        }
      } catch {}
    }
    return resolvedFeedbackRepo;
  }

  async function isStudioAppAdmin(email) {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean) return false;
    if (appAdminSet.has(clean)) return true;
    const memberships = await store.listVaultsForEmail(clean);
    for (const m of memberships) {
      if (m.role !== 'admin' || m.vaultId === '_app_public') continue;
      const v = await store.getVault(m.vaultId);
      // Core server vaults use the server GITHUB_TOKEN (no user encryptedGithubToken)
      if (v && !isFirestoreVault(v) && !v.encryptedGithubToken) return true;
    }
    return false;
  }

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
      sendJson(res, 200, { ok: true, service: 'family-tree-studio-bridge', version: '3.32.4' }, corsOrigin);
      return;
    }

    if (method === 'GET' && pathname === '/api/config') {
      const ghCfg = await resolveGitHubOAuthConfig();
      sendJson(res, 200, {
        ok: true,
        firebase: publicConfig.firebase || null,
        googleClientId: publicConfig.googleClientId || '',
        githubOAuthMode: ghCfg.mode,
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

    // Public / Studio App Feedback Endpoint — stores reports & screenshots on the public Studio repo
    // (`feedback-triage` branch + GitHub Issue) and in Firestore `_app_public` for in-app triage!
    if (method === 'POST' && pathname === '/api/feedback') {
      try {
        if (!allowFeedbackRequest(getClientIp(req))) {
          sendJson(res, 429, { error: 'Too many feedback reports submitted recently. Please wait a few minutes and try again.' }, corsOrigin);
          return;
        }
        const body = await readJsonBody(req, 4 * 1024 * 1024);
        const rawCategory = String(body.category || 'bug').trim().toLowerCase();
        const category = ['bug', 'data', 'design', 'idea', 'other'].includes(rawCategory) ? rawCategory : 'bug';
        const summary = String(body.summary || '').trim().slice(0, 180);
        const message = String(body.message || body.note || '').trim().slice(0, 4000);
        if (!message && !summary) {
          sendJson(res, 400, { error: 'Feedback message or summary is required.' }, corsOrigin);
          return;
        }

        let reporterEmail = '';
        let reporterName = 'Studio User';
        const authHdr = req.headers.authorization || '';
        if (authHdr.startsWith('Bearer ')) {
          try {
            const u = await verifyToken(authHdr.slice(7).trim());
            if (u?.email) {
              reporterEmail = u.email;
              reporterName = u.name || u.email.split('@')[0];
            }
          } catch {}
        }

        const context = body.context && typeof body.context === 'object' ? body.context : {};
        const screenshotDataUrl = typeof body.screenshotDataUrl === 'string' ? body.screenshotDataUrl.trim() : '';
        const shotMatch = screenshotDataUrl
          ? screenshotDataUrl.match(/^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/i)
          : null;

        const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const feedbackId = `fb-${ts}-${Math.random().toString(36).slice(2, 6)}`;
        const triageBranch = 'feedback-triage';
        const targetFeedbackRepo = await getAppFeedbackRepo();

        let screenshotPath = '';
        let screenshotCommitted = false;
        let reportPath = '';
        let reportCommitted = false;
        let issueUrl = '';
        let issueNumber = null;

        if (targetFeedbackRepo && github && github.hasToken !== false) {
          let targetBranch = triageBranch;
          try {
            await github.getBranchSha(targetFeedbackRepo, triageBranch);
          } catch {
            try {
              const mainSha = await github.getBranchSha(targetFeedbackRepo, 'main');
              await github.createBranch(targetFeedbackRepo, triageBranch, mainSha);
            } catch {
              targetBranch = 'main';
            }
          }

          if (shotMatch) {
            const ext = shotMatch[1].toLowerCase() === 'png' ? 'png' : 'jpg';
            const candidateShotPath = `feedback/screenshots/${feedbackId}.${ext}`;
            try {
              await github.putFile(targetFeedbackRepo, targetBranch, candidateShotPath, {
                contentBase64: shotMatch[2].replace(/\s+/g, ''),
                message: `feedback(${feedbackId}): attach ${category} screenshot`,
              });
              screenshotPath = candidateShotPath;
              screenshotCommitted = true;
            } catch {}
          }

          const candidateReportPath = `feedback/reports/${feedbackId}.json`;
          try {
            const reportDoc = {
              id: feedbackId,
              target: 'app-public',
              repo: targetFeedbackRepo,
              category,
              summary,
              message,
              reporterName,
              createdAt: new Date().toISOString(),
              screenshotPath,
              context,
            };
            await github.putFile(targetFeedbackRepo, targetBranch, candidateReportPath, {
              contentUtf8: JSON.stringify(reportDoc, null, 2) + '\n',
              message: `feedback(${feedbackId}): ${category} report (${summary || message.slice(0, 48)})`,
            });
            reportPath = candidateReportPath;
            reportCommitted = true;
          } catch {}

          if (typeof github.createIssue === 'function') {
            try {
              const ctxSummary = context?.humanSummary || `${context?.view?.name || 'unknown'} view`;
              const issueTitle = `[${category.toUpperCase()}] ${summary || message.slice(0, 72)}`;
              const rawImgUrl = screenshotCommitted
                ? `https://github.com/${targetFeedbackRepo}/blob/${targetBranch}/${screenshotPath}?raw=true`
                : '';
              const reportBlobUrl = reportCommitted
                ? `https://github.com/${targetFeedbackRepo}/blob/${targetBranch}/${reportPath}`
                : '';
              const issueBody = [
                `Submitted via **Family Tree Studio** in-app feedback (${reporterName}).`,
                '',
                message || summary,
                '',
                rawImgUrl ? `### Captured Screenshot\n![Feedback Screenshot](${rawImgUrl})\n` : '',
                '---',
                `**Context:** ${ctxSummary}`,
                `**URL Path:** \`${context?.urlPath || '/'}\``,
                reportBlobUrl ? `**Structured Report:** [\`${reportPath}\`](${reportBlobUrl})` : '',
              ].filter(Boolean).join('\n');
              const issue = await github.createIssue(targetFeedbackRepo, {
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

        const screenshotPreview = (shotMatch && screenshotDataUrl.length <= 380000) ? screenshotDataUrl : '';
        const saved = typeof store.createFeedback === 'function'
          ? await store.createFeedback('_app_public', {
              id: feedbackId,
              category,
              summary,
              message,
              reporterEmail,
              reporterName,
              context,
              screenshotPath,
              screenshotPreview,
              reportPath,
              issueUrl,
              issueNumber,
            })
          : { id: feedbackId, category, summary, message, status: 'open', reporterName, context, screenshotPath, reportPath, issueUrl, issueNumber, createdAt: new Date().toISOString() };

        sendJson(res, 201, {
          ok: true,
          target: 'app',
          repo: targetFeedbackRepo,
          repoStored: Boolean(reportCommitted || screenshotCommitted || issueUrl),
          feedback: saved,
          screenshotCommitted,
          reportCommitted,
          issueUrl,
        }, corsOrigin);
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
        const vaultGh = resolveVaultGitHubClient(v);
        sendJson(res, 200, {
          ok: true,
          exists: true,
          vaultId: v.vaultId || vid,
          title: v.title || vid,
          private: true,
          repoConnected: isFirestoreVault(v) || vaultGh?.hasToken !== false,
        }, corsOrigin);
      } catch (err) {
        sendJson(res, 500, { error: err.message }, corsOrigin);
      }
      return;
    }

    // Public OAuth redirect callback from GitHub popup window (validated via single-use server state)
    if (method === 'GET' && pathname === '/api/github/oauth/callback') {
      pruneExpiredFlows();
      const code = String(url.searchParams.get('code') || '').trim();
      const state = String(url.searchParams.get('state') || '').trim();
      const oauthErr = String(url.searchParams.get('error_description') || url.searchParams.get('error') || '').trim();
      const pending = state ? pendingGhOAuthStates.get(state) : null;
      if (state) pendingGhOAuthStates.delete(state);

      const sendPopupHtml = (payload, titleText, bodyText) => {
        const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
        const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"/><title>${escEmailHtml(titleText)}</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#FAF6EE;color:#1A2320;display:grid;place-items:center;min-height:90vh;margin:0;padding:20px;text-align:center}.card{background:#fff;border:1px solid #D4C8B4;border-radius:14px;padding:24px 28px;max-width:400px;box-shadow:0 10px 28px rgba(0,0,0,.07)}h2{margin:0 0 8px;font-size:18px}p{margin:0;color:#3D4743;font-size:14px;line-height:1.45}</style></head>
<body><div class="card"><h2>${escEmailHtml(titleText)}</h2><p>${escEmailHtml(bodyText)}</p></div>
<script>
try {
  if (window.opener && !window.opener.closed) {
    window.opener.postMessage(${safeJson}, window.location.origin);
  }
} catch (e) {}
setTimeout(function(){ window.close(); }, 600);
</script></body></html>`;
        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(html);
      };

      if (oauthErr) {
        sendPopupHtml({ type: 'fts:github-connected', ok: false, error: oauthErr }, 'GitHub Sign-In Cancelled', oauthErr);
        return;
      }
      if (!code || !pending || Date.now() > pending.expiresAt) {
        sendPopupHtml({ type: 'fts:github-connected', ok: false, error: 'GitHub sign-in session expired. Please try again.' }, 'Session Expired', 'Close this window and click Sign in with GitHub again.');
        return;
      }
      try {
        const ghCfg = await resolveGitHubOAuthConfig();
        if (!ghCfg.clientId || !ghCfg.clientSecret) {
          throw new Error('GitHub OAuth credentials are not configured on the server.');
        }
        const tokRes = await oauthFetcher('https://github.com/login/oauth/access_token', {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'family-tree-studio-bridge/3.0' },
          body: JSON.stringify({
            client_id: ghCfg.clientId,
            client_secret: ghCfg.clientSecret,
            code,
            redirect_uri: pending.redirectUri,
          }),
        });
        const tokData = await tokRes.json().catch(() => ({}));
        const accessToken = String(tokData.access_token || '').trim();
        if (!tokRes.ok || !accessToken) {
          throw new Error(tokData.error_description || tokData.error || 'GitHub did not return an access token.');
        }
        const tempGh = githubClientFactory({ token: accessToken });
        const caps = await tempGh.getCapabilities();
        if (!caps.ownerLogin) {
          throw new Error('Could not verify GitHub profile.');
        }
        if (typeof store.saveGithubConnection === 'function') {
          await store.saveGithubConnection(pending.email, {
            login: caps.ownerLogin,
            avatarUrl: caps.avatarUrl || '',
            encryptedToken: sealSecret(accessToken),
          });
        }
        sendPopupHtml(
          { type: 'fts:github-connected', ok: true, login: caps.ownerLogin, avatarUrl: caps.avatarUrl || '', orgs: caps.orgs || [] },
          `Connected as @${caps.ownerLogin}`,
          'Returning to Family Tree Studio…'
        );
      } catch (err) {
        sendPopupHtml({ type: 'fts:github-connected', ok: false, error: err.message }, 'GitHub Connection Error', err.message || 'Could not complete GitHub sign-in.');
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
        const vaults = (await store.listVaultsForEmail(user.email)).filter(v => v.vaultId !== '_app_public');
        const prefs = await store.getUserPrefs(user.email);
        sendJson(res, 200, { email: user.email, name: user.name || user.email.split('@')[0], vaults, prefs }, corsOrigin);
        return;
      }

      if (method === 'GET' && pathname === '/api/feedback') {
        const isAdmin = await isStudioAppAdmin(user.email);
        if (!isAdmin) {
          sendJson(res, 403, { error: 'Studio App admin privileges required to view app feedback triage.' }, corsOrigin);
          return;
        }
        const items = typeof store.listFeedback === 'function' ? await store.listFeedback('_app_public', 60) : [];
        sendJson(res, 200, { ok: true, items }, corsOrigin);
        return;
      }

      const appFbPatch = pathname.match(/^\/api\/feedback\/([^/]+)$/);
      if (method === 'PATCH' && appFbPatch) {
        const isAdmin = await isStudioAppAdmin(user.email);
        if (!isAdmin) {
          sendJson(res, 403, { error: 'Studio App admin privileges required to triage app feedback.' }, corsOrigin);
          return;
        }
        const feedbackId = decodeURIComponent(appFbPatch[1]);
        const body = await readJsonBody(req, 16 * 1024);
        if (body.status && !['open', 'resolved'].includes(body.status)) {
          sendJson(res, 400, { error: 'status must be "open" or "resolved"' }, corsOrigin);
          return;
        }
        const updated = typeof store.updateFeedbackStatus === 'function'
          ? await store.updateFeedbackStatus('_app_public', feedbackId, {
              status: body.status,
              resolvedBy: user.email,
              adminNote: body.adminNote,
            })
          : null;
        if (!updated) {
          sendJson(res, 404, { error: 'Feedback entry not found' }, corsOrigin);
          return;
        }
        sendJson(res, 200, { ok: true, feedback: updated }, corsOrigin);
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

      // GitHub Account Status, Web OAuth Popup, Device Flow, & Assisted Token Connect
      if (method === 'GET' && pathname === '/api/github/status') {
        const ghCfg = await resolveGitHubOAuthConfig();
        const isAdmin = await isStudioAppAdmin(user.email);
        const savedConn = typeof store.getGithubConnection === 'function'
          ? await store.getGithubConnection(user.email)
          : null;
        const userTok = savedConn?.encryptedToken ? unsealSecret(savedConn.encryptedToken) : '';
        if (userTok) {
          const uGh = githubClientFactory({ token: userTok });
          const caps = await uGh.getCapabilities();
          if (caps.ownerLogin) {
            sendJson(res, 200, {
              ok: true,
              connected: true,
              source: 'user',
              login: caps.ownerLogin,
              avatarUrl: caps.avatarUrl || savedConn?.avatarUrl || '',
              orgs: caps.orgs || [],
              canCreateRepo: Boolean(caps.canCreateRepo),
              oauthMode: ghCfg.mode,
              oauthClientId: ghCfg.clientId,
              isStudioAdmin: isAdmin,
            }, corsOrigin);
            return;
          }
        }
        if (isAdmin && github && github.hasToken !== false && typeof github.getCapabilities === 'function') {
          const caps = await github.getCapabilities();
          if (caps.ownerLogin && caps.canCreateRepo && caps.tokenKind === 'classic') {
            sendJson(res, 200, {
              ok: true,
              connected: true,
              source: 'server_admin',
              login: caps.ownerLogin,
              avatarUrl: caps.avatarUrl || '',
              orgs: caps.orgs || [],
              canCreateRepo: true,
              oauthMode: ghCfg.mode,
              oauthClientId: ghCfg.clientId,
              isStudioAdmin: true,
            }, corsOrigin);
            return;
          }
        }
        sendJson(res, 200, {
          ok: true,
          connected: false,
          source: 'none',
          login: '',
          avatarUrl: '',
          orgs: [],
          canCreateRepo: false,
          oauthMode: ghCfg.mode,
          oauthClientId: ghCfg.clientId,
          isStudioAdmin: isAdmin,
        }, corsOrigin);
        return;
      }

      if (method === 'POST' && pathname === '/api/github/oauth/init') {
        pruneExpiredFlows();
        const ghCfg = await resolveGitHubOAuthConfig();
        if (!ghCfg.clientId || !ghCfg.clientSecret) {
          sendJson(res, 400, { error: 'GitHub Web OAuth is not configured on this server yet.' }, corsOrigin);
          return;
        }
        const origin = deriveRequestOrigin(req);
        const redirectUri = `${origin}/api/github/oauth/callback`;
        const state = crypto.randomBytes(18).toString('base64url');
        pendingGhOAuthStates.set(state, {
          email: user.email,
          redirectUri,
          expiresAt: Date.now() + 10 * 60 * 1000,
        });
        const authorizeUrl = `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(ghCfg.clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${encodeURIComponent('repo read:org')}&state=${encodeURIComponent(state)}`;
        sendJson(res, 200, { ok: true, authorizeUrl }, corsOrigin);
        return;
      }

      if (method === 'POST' && pathname === '/api/github/device/start') {
        pruneExpiredFlows();
        const body = await readJsonBody(req, 16 * 1024);
        const ghCfg = await resolveGitHubOAuthConfig();
        const clientId = String(body.clientId || ghCfg.clientId || '').trim();
        if (!clientId) {
          sendJson(res, 400, { error: 'A GitHub OAuth Client ID is required to start Device Flow.' }, corsOrigin);
          return;
        }
        const devRes = await oauthFetcher('https://github.com/login/device/code', {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'family-tree-studio-bridge/3.0' },
          body: JSON.stringify({ client_id: clientId, scope: 'repo read:org' }),
        });
        const devData = await devRes.json().catch(() => ({}));
        if (!devRes.ok || !devData.device_code || !devData.user_code) {
          sendJson(res, 400, { error: devData.error_description || devData.error || 'GitHub rejected Device Flow request (ensure Device Flow is enabled on the OAuth App).' }, corsOrigin);
          return;
        }
        const flowId = crypto.randomBytes(16).toString('base64url');
        const expiresIn = Number(devData.expires_in || 900);
        pendingGhDeviceFlows.set(flowId, {
          email: user.email,
          clientId,
          deviceCode: devData.device_code,
          interval: Number(devData.interval || 5),
          expiresAt: Date.now() + expiresIn * 1000,
        });
        sendJson(res, 200, {
          ok: true,
          flowId,
          userCode: devData.user_code,
          verificationUri: devData.verification_uri || 'https://github.com/login/device',
          interval: Number(devData.interval || 5),
          expiresIn,
        }, corsOrigin);
        return;
      }

      if (method === 'POST' && pathname === '/api/github/device/poll') {
        pruneExpiredFlows();
        const body = await readJsonBody(req, 16 * 1024);
        const flowId = String(body.flowId || '').trim();
        const flow = flowId ? pendingGhDeviceFlows.get(flowId) : null;
        if (!flow || flow.email !== user.email) {
          sendJson(res, 404, { error: 'GitHub sign-in session expired or not found.' }, corsOrigin);
          return;
        }
        const pollRes = await oauthFetcher('https://github.com/login/oauth/access_token', {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'family-tree-studio-bridge/3.0' },
          body: JSON.stringify({
            client_id: flow.clientId,
            device_code: flow.deviceCode,
            grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
          }),
        });
        const pollData = await pollRes.json().catch(() => ({}));
        if (pollData.access_token) {
          pendingGhDeviceFlows.delete(flowId);
          const tok = String(pollData.access_token).trim();
          const uGh = githubClientFactory({ token: tok });
          const caps = await uGh.getCapabilities();
          if (!caps.ownerLogin) {
            sendJson(res, 400, { error: 'Could not verify GitHub user profile.' }, corsOrigin);
            return;
          }
          if (typeof store.saveGithubConnection === 'function') {
            await store.saveGithubConnection(user.email, {
              login: caps.ownerLogin,
              avatarUrl: caps.avatarUrl || '',
              encryptedToken: sealSecret(tok),
            });
          }
          sendJson(res, 200, {
            ok: true,
            status: 'authorized',
            login: caps.ownerLogin,
            avatarUrl: caps.avatarUrl || '',
            orgs: caps.orgs || [],
            canCreateRepo: Boolean(caps.canCreateRepo),
          }, corsOrigin);
          return;
        }
        const errCode = String(pollData.error || '');
        if (errCode === 'authorization_pending' || errCode === 'slow_down') {
          sendJson(res, 200, { ok: true, status: 'pending', slowDown: errCode === 'slow_down' }, corsOrigin);
          return;
        }
        pendingGhDeviceFlows.delete(flowId);
        sendJson(res, 400, { error: pollData.error_description || errCode || 'GitHub authorization failed.' }, corsOrigin);
        return;
      }

      if (pathname === '/api/github/connect') {
        if (method === 'POST') {
          const body = await readJsonBody(req, 16 * 1024);
          const rawTok = String(body.token || '').trim();
          if (!rawTok) {
            sendJson(res, 400, { error: 'Paste a valid GitHub token to connect your account.' }, corsOrigin);
            return;
          }
          const uGh = githubClientFactory({ token: rawTok });
          const caps = await uGh.getCapabilities();
          if (!caps.ownerLogin) {
            sendJson(res, 401, { error: 'GitHub rejected that token. Check that it was copied completely and has not expired.' }, corsOrigin);
            return;
          }
          if (typeof store.saveGithubConnection === 'function') {
            await store.saveGithubConnection(user.email, {
              login: caps.ownerLogin,
              avatarUrl: caps.avatarUrl || '',
              encryptedToken: sealSecret(rawTok),
            });
          }
          sendJson(res, 200, {
            ok: true,
            connected: true,
            login: caps.ownerLogin,
            avatarUrl: caps.avatarUrl || '',
            orgs: caps.orgs || [],
            canCreateRepo: Boolean(caps.canCreateRepo),
          }, corsOrigin);
          return;
        }
        if (method === 'DELETE') {
          if (typeof store.deleteGithubConnection === 'function') {
            await store.deleteGithubConnection(user.email);
          }
          sendJson(res, 200, { ok: true, connected: false }, corsOrigin);
          return;
        }
      }

      if (method === 'PUT' && pathname === '/api/github/oauth-config') {
        const isAdmin = await isStudioAppAdmin(user.email);
        if (!isAdmin) {
          sendJson(res, 403, { error: 'Studio App admin privileges required to configure GitHub OAuth.' }, corsOrigin);
          return;
        }
        const body = await readJsonBody(req, 16 * 1024);
        const clientId = String(body.clientId || '').trim();
        const clientSecret = String(body.clientSecret || '').trim();
        if (typeof store.saveSystemConfig !== 'function') {
          sendJson(res, 501, { error: 'System config storage unavailable.' }, corsOrigin);
          return;
        }
        await store.saveSystemConfig('github_oauth', {
          clientId,
          encryptedClientSecret: clientSecret ? sealSecret(clientSecret) : '',
          configuredBy: user.email,
        });
        const nextCfg = await resolveGitHubOAuthConfig();
        sendJson(res, 200, { ok: true, oauthMode: nextCfg.mode, oauthClientId: nextCfg.clientId }, corsOrigin);
        return;
      }

      if (method === 'GET' && pathname === '/api/vaults/capabilities') {
        const isAdmin = await isStudioAppAdmin(user.email);
        const savedConn = typeof store.getGithubConnection === 'function'
          ? await store.getGithubConnection(user.email)
          : null;
        const userTok = savedConn?.encryptedToken ? unsealSecret(savedConn.encryptedToken) : '';
        if (userTok) {
          const uGh = githubClientFactory({ token: userTok });
          const caps = await uGh.getCapabilities();
          sendJson(res, 200, { ok: true, canCreateCloudVault: true, ...caps }, corsOrigin);
          return;
        }
        if (!isAdmin) {
          sendJson(res, 200, { ok: true, hasToken: false, ownerLogin: '', canCreateRepo: false, canCreateCloudVault: true }, corsOrigin);
          return;
        }
        const caps = typeof github?.getCapabilities === 'function'
          ? await github.getCapabilities()
          : { hasToken: Boolean(github?.hasToken), ownerLogin: '', canCreateRepo: false };
        sendJson(res, 200, { ok: true, canCreateCloudVault: true, ...caps }, corsOrigin);
        return;
      }

      if (method === 'POST' && pathname === '/api/vaults/create') {
        const body = await readJsonBody(req, 18 * 1024 * 1024);
        const requestedVaultId = String(body.vaultId || body.repoName || '')
          .trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
        const title = String(body.title || requestedVaultId || 'Family Archive').trim();
        const repoName = String(body.repoName || requestedVaultId || '').trim();
        const existingRepo = String(body.existingRepo || '').trim();
        const organization = String(body.organization || '').trim();
        const requestedStorage = String(body.storage || '').trim().toLowerCase();
        const strictVaultId = body.strictVaultId === true;
        const repoFiles = Array.isArray(body.repoFiles)
          ? body.repoFiles
          : (Array.isArray(body.files) ? body.files : []);

        if (!requestedVaultId) { sendJson(res, 400, { error: 'Valid vaultId / repository name is required.' }, corsOrigin); return; }
        if (repoFiles.length === 0) { sendJson(res, 400, { error: 'Initial vault files (tree.manifest.json & tree.ged) are required.' }, corsOrigin); return; }
        if (existingRepo && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(existingRepo)) {
          sendJson(res, 400, { error: 'existingRepo must be in owner/repo format.' }, corsOrigin);
          return;
        }

        if (typeof store.countVaultsCreatedBy === 'function') {
          const userCount = await store.countVaultsCreatedBy(user.email);
          if (userCount >= 15) {
            sendJson(res, 429, { error: 'Maximum number of private archives (15) reached for this account.' }, corsOrigin);
            return;
          }
        }

        // Security Guard 1: Never allow binding an existingRepo already registered to another private vault
        if (existingRepo && typeof store.findVaultByRepo === 'function') {
          const boundVault = await store.findVaultByRepo(existingRepo);
          if (boundVault) {
            sendJson(res, 409, { error: `GitHub repository "${existingRepo}" is already attached to an existing private archive.` }, corsOrigin);
            return;
          }
        }

        const headerGhToken = String(req.headers['x-github-token'] || '').trim();
        const savedConn = (!headerGhToken && typeof store.getGithubConnection === 'function')
          ? await store.getGithubConnection(user.email)
          : null;
        const savedGhToken = savedConn?.encryptedToken ? unsealSecret(savedConn.encryptedToken) : '';
        const effectiveUserGhToken = headerGhToken || savedGhToken;

        let vaultId = requestedVaultId;
        const existingVault = await store.getVault(vaultId);
        if (existingVault) {
          if (strictVaultId) {
            sendJson(res, 409, { error: `Archive ID "${vaultId}" is already in use. Choose a unique tree name or slug.` }, corsOrigin);
            return;
          }
          // Auto-disambiguate internal vaultId so two unrelated families with the same surname (e.g. "Smith Family Archive")
          // never collide in multi-tenant Firestore while each keeping a clean `repoName` on their own GitHub account.
          const ownerPrefix = String(organization || savedConn?.login || existingRepo.split('/')[0] || '')
            .trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '').slice(0, 20);
          let resolved = '';
          if (ownerPrefix) {
            const candidate = `${ownerPrefix}-${requestedVaultId}`.slice(0, 56).replace(/-$/g, '');
            if (!(await store.getVault(candidate))) resolved = candidate;
          }
          for (let attempt = 0; !resolved && attempt < 6; attempt++) {
            const suffix = crypto.randomBytes(3).toString('hex').slice(0, 4);
            const candidate = `${requestedVaultId.slice(0, 42)}-${suffix}`;
            if (!(await store.getVault(candidate))) resolved = candidate;
          }
          if (!resolved) {
            sendJson(res, 409, { error: `Archive ID "${vaultId}" is already in use. Choose a unique tree name or slug.` }, corsOrigin);
            return;
          }
          vaultId = resolved;
        }

        // Ensure tree.manifest.json inside repoFiles matches the final resolved vaultId and title
        const normalizedRepoFiles = repoFiles.map(f => {
          if (f?.path === 'tree.manifest.json' && typeof f.contentUtf8 === 'string') {
            try {
              const mf = JSON.parse(f.contentUtf8);
              mf.vaultId = vaultId;
              mf.title = title;
              return { ...f, contentUtf8: JSON.stringify(mf, null, 2) + '\n' };
            } catch {}
          }
          return f;
        });

        let useFirestoreStorage = requestedStorage === 'firestore' && !existingRepo && !headerGhToken;

        let targetRepo = existingRepo;
        let defaultBranch = 'main';
        let repoUrl = existingRepo ? `https://github.com/${existingRepo}` : '';
        let committed = 0;
        let sealedVaultGhToken = '';
        let vaultGhOwner = '';

        if (!useFirestoreStorage) {
          // Security Guard 2: Server GITHUB_TOKEN may ONLY be used by a core Studio App Admin
          if (!effectiveUserGhToken) {
            const isAdmin = await isStudioAppAdmin(user.email);
            if (!isAdmin) {
              sendJson(res, 403, {
                error: 'Sign in with GitHub to create a private repository in your GitHub account, or choose Cloud Archive.',
                code: 'GITHUB_LOGIN_REQUIRED',
              }, corsOrigin);
              return;
            }
          }

          const gh = effectiveUserGhToken ? githubClientFactory({ token: effectiveUserGhToken }) : github;
          if (!gh || gh.hasToken === false) {
            if (requestedStorage !== 'github' && !existingRepo && !effectiveUserGhToken && typeof store.putVaultFile === 'function') {
              useFirestoreStorage = true;
            } else {
              sendJson(res, 403, {
                error: 'Sign in with GitHub first to create a private GitHub repository.',
                code: 'GITHUB_LOGIN_REQUIRED',
              }, corsOrigin);
              return;
            }
          } else if (!targetRepo) {
            try {
              const created = await gh.createPrivateRepo({
                name: repoName,
                description: `Private family archive for ${title} (Family Tree Studio)`,
                organization,
              });
              targetRepo = created.fullName;
              defaultBranch = created.defaultBranch || 'main';
              repoUrl = created.htmlUrl || `https://github.com/${targetRepo}`;
            } catch (err) {
              if (requestedStorage !== 'github' && !effectiveUserGhToken && (err.status === 403 || err.status === 404) && typeof store.putVaultFile === 'function') {
                useFirestoreStorage = true;
              } else {
                const isExists = err.status === 422;
                const scopeHint = (!isExists && (err.status === 403 || err.status === 404))
                  ? ' Sign in with GitHub (with repository permission) to create a new private repository.'
                  : '';
                sendJson(res, isExists ? 422 : 403, {
                  error: isExists
                    ? `A GitHub repository named "${repoName}" already exists on that account. Pick a different repository name.`
                    : `Could not create private GitHub repository "${repoName}": ${err.message}.${scopeHint}`,
                  code: isExists ? 'REPO_ALREADY_EXISTS' : 'REPO_CREATE_FAILED',
                }, corsOrigin);
                return;
              }
            }
          }

          if (!useFirestoreStorage) {
            if (typeof store.findVaultByRepo === 'function') {
              const boundAfterCreate = await store.findVaultByRepo(targetRepo);
              if (boundAfterCreate) {
                sendJson(res, 409, { error: `GitHub repository "${targetRepo}" is already attached to an existing private archive.` }, corsOrigin);
                return;
              }
            }
            for (const f of normalizedRepoFiles) {
              const safe = safeVaultPath(f?.path);
              if (!safe) continue;
              await gh.putFile(targetRepo, defaultBranch, safe, {
                contentUtf8: f.contentUtf8,
                contentBase64: f.contentBase64,
                message: `init(${vaultId}): seed ${safe} via Family Tree Studio`,
              });
              committed++;
            }
            if (effectiveUserGhToken) {
              sealedVaultGhToken = sealSecret(effectiveUserGhToken);
              vaultGhOwner = String(targetRepo.split('/')[0] || '');
              if (headerGhToken && !savedGhToken && typeof store.saveGithubConnection === 'function') {
                await store.saveGithubConnection(user.email, {
                  login: vaultGhOwner,
                  avatarUrl: '',
                  encryptedToken: sealedVaultGhToken,
                });
              }
            }
          }
        }

        if (useFirestoreStorage) {
          targetRepo = `firestore://${vaultId}`;
          repoUrl = '';
          for (const f of normalizedRepoFiles) {
            const safe = safeVaultPath(f?.path);
            if (!safe) continue;
            await store.putVaultFile(vaultId, safe, {
              contentUtf8: f.contentUtf8,
              contentBase64: f.contentBase64,
              message: `init(${vaultId}): seed ${safe} via Family Tree Studio`,
              updatedBy: user.email,
            });
            committed++;
          }
        }

        const admins = Array.isArray(body.admins) ? body.admins : [];
        const invites = Array.isArray(body.invites) ? body.invites : [];
        const createdVault = await store.createVault({
          vaultId,
          title,
          repo: targetRepo,
          storage: useFirestoreStorage ? 'firestore' : 'github',
          defaultBranch,
          admins,
          invites,
          createdBy: user.email,
          encryptedGithubToken: sealedVaultGhToken,
          githubOwner: vaultGhOwner,
        });

        sendJson(res, 201, {
          ok: true,
          vaultId: createdVault.vaultId,
          title: createdVault.title,
          repo: createdVault.repo,
          storage: useFirestoreStorage ? 'firestore' : 'github',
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

      const fsVault = isFirestoreVault(vault);
      const vaultGh = resolveVaultGitHubClient(vault);

      if (method === 'GET' && subPath.startsWith('file/')) {
        const rel = safeVaultPath(subPath.slice(5));
        if (!rel) { sendJson(res, 400, { error: 'Invalid file path' }, corsOrigin); return; }
        let file;
        if (fsVault) {
          file = await store.getVaultFile(vaultId, rel);
        } else {
          if (!vaultGh || vaultGh.hasToken === false) {
            sendJson(res, 503, {
              error: 'GitHub repository access is not connected for this archive yet. Ask a vault Admin to reconnect GitHub.',
            }, corsOrigin);
            return;
          }
          try {
            file = await vaultGh.getRawFile(vault.repo, rel, vault.defaultBranch || 'main');
          } catch (ghErr) {
            if (rel === 'tree.manifest.json' && (ghErr?.status === 404 || ghErr?.status === 403)) {
              sendJson(res, ghErr.status, {
                error: `GitHub could not access ${vault.repo} (${ghErr.status}). Verify that the configured GitHub token grants repository access to ${vault.repo}.`,
              }, corsOrigin);
              return;
            }
            throw ghErr;
          }
        }
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': file.contentType,
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'Access-Control-Allow-Origin': corsOrigin,
          'Cache-Control': fsVault ? 'no-store' : 'private, max-age=60',
        });
        res.end(file.buffer);
        return;
      }

      const applyFirestorePrCommits = async (commits, portraitPaths = {}, actorEmail = '') => {
        for (const c of commits || []) {
          const safe = safeVaultPath(c?.path);
          if (!safe) continue;
          await store.putVaultFile(vaultId, safe, {
            contentUtf8: c.contentUtf8,
            contentBase64: c.contentBase64,
            message: c.message || '',
            updatedBy: actorEmail,
          });
        }
        try {
          const mfRaw = await store.getVaultFile(vaultId, 'tree.manifest.json');
          const baseManifest = JSON.parse(mfRaw.buffer.toString('utf8'));
          const headFiles = { portraits: { ...(portraitPaths || {}) } };
          for (const c of commits || []) {
            if (!c?.kind || c.kind === 'portraits' || c.kind === 'documents' || c.kind === 'gedcom') continue;
            headFiles[c.kind] = headFiles[c.kind] || [];
            if (!headFiles[c.kind].includes(c.path)) headFiles[c.kind].push(c.path);
          }
          const mergedMf = mergeManifestJson(baseManifest, { files: headFiles });
          await store.putVaultFile(vaultId, 'tree.manifest.json', {
            contentUtf8: JSON.stringify(mergedMf, null, 2) + '\n',
            message: 'manifest: register merged contribution files',
            updatedBy: actorEmail,
          });
        } catch {}
      };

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

        let pr;
        let autoMerged = false;
        if (fsVault) {
          pr = await store.createVaultPr(vaultId, {
            title: plan.prTitle,
            body: plan.prBody,
            branchName: plan.branchName,
            commits: plan.commits,
            portraitPaths: plan.portraitPaths,
            authorEmail: user.email,
            authorName: contributor.name,
          });
          if (body.autoMerge === true && membership.role === 'admin') {
            await applyFirestorePrCommits(plan.commits, plan.portraitPaths, user.email);
            await store.updateVaultPrState(vaultId, pr.number, { state: 'merged', reviewedBy: user.email, comment: 'Auto-published by Vault Admin' });
            autoMerged = true;
          }
        } else {
          if (!vaultGh || vaultGh.hasToken === false) {
            sendJson(res, 503, { error: 'GitHub repository access is not connected for this archive yet.' }, corsOrigin);
            return;
          }
          const baseBranch = vault.defaultBranch || 'main';
          const baseSha = await vaultGh.getBranchSha(vault.repo, baseBranch);
          await vaultGh.createBranch(vault.repo, plan.branchName, baseSha);
          for (const c of plan.commits) {
            await vaultGh.putFile(vault.repo, plan.branchName, c.path, c);
          }
          try {
            const mfRaw = await vaultGh.getRawFile(vault.repo, 'tree.manifest.json', plan.branchName);
            const manifest = JSON.parse(mfRaw.buffer.toString('utf8'));
            manifest.files = manifest.files || { gedcom: 'tree.ged', patches: [], stories: [], pets: [], works: [], heirlooms: [], dna: [], relations: [], trips: [], events: [], portraits: {} };
            for (const c of plan.commits) {
              if (c.kind === 'portraits' || c.kind === 'documents' || c.kind === 'gedcom') continue;
              manifest.files[c.kind] = manifest.files[c.kind] || [];
              if (!manifest.files[c.kind].includes(c.path)) manifest.files[c.kind].push(c.path);
            }
            manifest.files.portraits = { ...(manifest.files.portraits || {}), ...plan.portraitPaths };
            await vaultGh.putFile(vault.repo, plan.branchName, 'tree.manifest.json', {
              contentUtf8: JSON.stringify(manifest, null, 2) + '\n',
              message: `manifest: register ${plan.commits.length} contribution file(s) from ${contributor.name}`,
            });
          } catch {}
          pr = await vaultGh.openPullRequest(vault.repo, { title: plan.prTitle, body: plan.prBody, head: plan.branchName, base: baseBranch });
          if (body.autoMerge === true && membership.role === 'admin' && typeof vaultGh.mergePullRequest === 'function') {
            try {
              await vaultGh.mergePullRequest(vault.repo, pr.number, plan.prTitle);
              autoMerged = true;
            } catch {}
          }
        }

        if (typeof store.appendAuditEvent === 'function') {
          await store.appendAuditEvent(vaultId, {
            actor: user.email,
            action: autoMerged ? 'pr_merged' : 'pr_submitted',
            detail: autoMerged
              ? `Published ${plan.commits.length} update(s) directly as Admin (#${pr.number})`
              : `Opened PR #${pr.number} (${plan.commits.length} file(s))`,
          });
        }
        let adminsNotified = false;
        if (!autoMerged) {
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
        }
        sendJson(res, 201, { ok: true, prNumber: pr.number, prUrl: pr.html_url || '', branch: plan.branchName, commitCount: plan.commits.length, merged: autoMerged, adminsNotified }, corsOrigin);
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

        if (fsVault) {
          if (shotMatch) {
            const ext = shotMatch[1].toLowerCase() === 'png' ? 'png' : 'jpg';
            const candidateShotPath = `feedback/screenshots/${feedbackId}.${ext}`;
            try {
              await store.putVaultFile(vaultId, candidateShotPath, {
                contentBase64: shotMatch[2].replace(/\s+/g, ''),
                message: `feedback(${feedbackId}): attach screenshot from ${reporterName}`,
                updatedBy: user.email,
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
            await store.putVaultFile(vaultId, candidateReportPath, {
              contentUtf8: JSON.stringify(reportDoc, null, 2) + '\n',
              message: `feedback(${feedbackId}): ${category} report from ${reporterName}`,
              updatedBy: user.email,
            });
            reportPath = candidateReportPath;
            reportCommitted = true;
          } catch {}
        } else if (vaultGh && vaultGh.hasToken !== false) {
          if (shotMatch) {
            const ext = shotMatch[1].toLowerCase() === 'png' ? 'png' : 'jpg';
            const candidateShotPath = `feedback/screenshots/${feedbackId}.${ext}`;
            try {
              await vaultGh.putFile(vault.repo, baseBranch, candidateShotPath, {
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
            await vaultGh.putFile(vault.repo, baseBranch, candidateReportPath, {
              contentUtf8: JSON.stringify(reportDoc, null, 2) + '\n',
              message: `feedback(${feedbackId}): ${category} report from ${reporterName}\n\nCo-authored-by: ${reporterName} <${user.email}>`,
            });
            reportPath = candidateReportPath;
            reportCommitted = true;
          } catch {}

          if (typeof vaultGh.createIssue === 'function') {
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
              const issue = await vaultGh.createIssue(vault.repo, {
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
        if (!fsVault && (!vaultGh || vaultGh.hasToken === false)) {
          sendJson(res, 503, { error: 'GitHub repository access is not connected for this archive yet.' }, corsOrigin);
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

        if (fsVault) {
          await store.putVaultFile(vaultId, relPath, {
            contentBase64: dm[2],
            message: `media(${personId}): admin updated profile portrait (${actorName})`,
            updatedBy: user.email,
          });
          try {
            const mfRaw = await store.getVaultFile(vaultId, 'tree.manifest.json');
            const manifest = JSON.parse(mfRaw.buffer.toString('utf8'));
            manifest.files = manifest.files || {};
            manifest.files.portraits = { ...(manifest.files.portraits || {}), [personId]: relPath };
            if (manifest.files.portraitBundle) {
              try {
                const pbRaw = await store.getVaultFile(vaultId, manifest.files.portraitBundle);
                const pb = JSON.parse(pbRaw.buffer.toString('utf8'));
                pb[personId] = dataUrl;
                await store.putVaultFile(vaultId, manifest.files.portraitBundle, {
                  contentUtf8: JSON.stringify(pb, null, 2) + '\n',
                  message: `media(${personId}): sync portrait bundle thumbnail`,
                  updatedBy: user.email,
                });
              } catch {}
            }
            await store.putVaultFile(vaultId, 'tree.manifest.json', {
              contentUtf8: JSON.stringify(manifest, null, 2) + '\n',
              message: `manifest: update portrait reference for ${personId}`,
              updatedBy: user.email,
            });
          } catch {}
        } else {
          await vaultGh.putFile(vault.repo, baseBranch, relPath, {
            contentBase64: dm[2],
            message: `media(${personId}): admin updated profile portrait (${actorName})\n\nCo-authored-by: ${actorName} <${user.email}>`,
          });

          try {
            const mfRaw = await vaultGh.getRawFile(vault.repo, 'tree.manifest.json', baseBranch);
            const manifest = JSON.parse(mfRaw.buffer.toString('utf8'));
            manifest.files = manifest.files || {};
            manifest.files.portraits = { ...(manifest.files.portraits || {}), [personId]: relPath };
            if (manifest.files.portraitBundle) {
              try {
                const pbRaw = await vaultGh.getRawFile(vault.repo, manifest.files.portraitBundle, baseBranch);
                const pb = JSON.parse(pbRaw.buffer.toString('utf8'));
                pb[personId] = dataUrl;
                await vaultGh.putFile(vault.repo, baseBranch, manifest.files.portraitBundle, {
                  contentUtf8: JSON.stringify(pb, null, 2) + '\n',
                  message: `media(${personId}): sync portrait bundle thumbnail`,
                });
              } catch {}
            }
            await vaultGh.putFile(vault.repo, baseBranch, 'tree.manifest.json', {
              contentUtf8: JSON.stringify(manifest, null, 2) + '\n',
              message: `manifest: update portrait reference for ${personId}`,
            });
          } catch {}
        }

        if (typeof store.appendAuditEvent === 'function') {
          await store.appendAuditEvent(vaultId, { actor: user.email, action: 'portrait_updated', detail: `Updated profile portrait for ${personId}` });
        }
        sendJson(res, 200, { ok: true, personId, path: relPath }, corsOrigin);
        return;
      }

      if (method === 'GET' && subPath === 'prs') {
        const prs = fsVault
          ? await store.listVaultPrs(vaultId, 'open')
          : await vaultGh.listPullRequests(vault.repo, 'open');
        sendJson(res, 200, { prs }, corsOrigin);
        return;
      }

      const prMatch = subPath.match(/^prs\/(\d+)\/review$/);
      if (method === 'POST' && prMatch) {
        const prNumber = parseInt(prMatch[1], 10);
        const body = await readJsonBody(req);
        if (body.action === 'merge') {
          let result;
          if (fsVault) {
            const prDetail = await store.getVaultPrDetail(vaultId, prNumber);
            if (!prDetail) {
              sendJson(res, 404, { error: `PR #${prNumber} not found` }, corsOrigin);
              return;
            }
            await applyFirestorePrCommits(prDetail.commits || [], prDetail.portraitPaths || {}, user.email);
            await store.updateVaultPrState(vaultId, prNumber, { state: 'merged', reviewedBy: user.email, comment: body.comment || '' });
            result = { merged: true };
          } else {
            result = await vaultGh.mergePullRequest(vault.repo, prNumber, body.comment || '');
          }
          if (typeof store.appendAuditEvent === 'function') {
            await store.appendAuditEvent(vaultId, { actor: user.email, action: 'pr_merged', detail: `Approved & merged PR #${prNumber}` });
          }
          sendJson(res, 200, { ok: true, merged: true, prNumber, result }, corsOrigin);
        } else if (body.action === 'close') {
          if (fsVault) {
            await store.updateVaultPrState(vaultId, prNumber, { state: 'closed', reviewedBy: user.email, comment: body.comment || '' });
          } else {
            await vaultGh.closePullRequest(vault.repo, prNumber);
          }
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
