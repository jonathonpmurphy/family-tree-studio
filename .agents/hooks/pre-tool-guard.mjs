#!/usr/bin/env node
/**
 * pre-tool-guard.mjs — Antigravity PreToolUse hook for `run_command`.
 *
 * Deterministically enforces:
 * 1. No `--no-verify` bypasses on `git commit` or `git push`.
 * 2. No `--set-env-vars` on `gcloud ... run deploy` (prevents wiping runtime env vars).
 * 3. Automatic SHA-256 fingerprint-cached full verification gate (`verify-release-integrity.mjs --full-gate`:
 *    release/workflow/asset integrity + zero-tie self-service audit + unit tests + offline bundle)
 *    before any `git push` or `gcloud ... run deploy` can execute.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

function emit(decision, reason = '') {
  const out = reason ? { decision, reason } : { decision };
  process.stdout.write(JSON.stringify(out) + '\n');
  process.exit(0);
}

let payload = {};
try {
  const raw = fs.readFileSync(0, 'utf8');
  payload = raw ? JSON.parse(raw) : {};
} catch {
  emit('allow');
}

const cmd = String(payload?.toolCall?.args?.CommandLine || '');
const cmdCwd = String(payload?.toolCall?.args?.Cwd || payload?.cwd || '');
if (!cmd) emit('allow');

// Only gate commands operating in or targeting this repository
const inThisRepo = !cmdCwd || path.resolve(cmdCwd).startsWith(ROOT);
if (!inThisRepo) emit('allow');

// 1) Block --no-verify bypasses on git commit / git push
if (/\bgit\s+(?:commit|push)\b[\s\S]*?(?:--no-verify|\s-n(?:\s|$))/.test(cmd)) {
  emit(
    'deny',
    'Bypassing repository verification hooks (--no-verify / -n) is disabled in Family Tree Studio. Fix the underlying test or integrity failure instead.'
  );
}

// 2) Block destructive --set-env-vars on Cloud Run deployments
const isCloudRunDeploy = /\bgcloud\b[\s\S]*?\brun\s+deploy\b/.test(cmd);
if (isCloudRunDeploy && /--set-env-vars\b/.test(cmd)) {
  emit(
    'deny',
    'Do not pass --set-env-vars to gcloud run deploy (it overwrites existing service env vars). Omit env flags or use --update-env-vars.'
  );
}

// 3) Require full deterministic release gate before git push or Cloud Run deploy
// Ignore pushes/PRs targeting a separate repository via `gh ... --repo` without `git push`
const isGitPush = /(?:^|[;&|]\s*|\s)git\s+push\b/.test(cmd);
if (isGitPush || isCloudRunDeploy) {
  const res = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts', 'verify-release-integrity.mjs'), '--full-gate'],
    { cwd: ROOT, encoding: 'utf8' }
  );
  if (res.status !== 0) {
    const details = `${res.stdout || ''}\n${res.stderr || ''}`.trim().slice(-1800);
    emit(
      'deny',
      `Blocked by deterministic release gate before ${isCloudRunDeploy ? 'Cloud Run deploy' : 'git push'}:\n${details}`
    );
  }
}

emit('allow');
