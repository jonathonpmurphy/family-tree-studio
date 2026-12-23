#!/usr/bin/env node
/**
 * stop-gate.mjs — Antigravity Stop hook.
 *
 * When an agent turn finishes with uncommitted changes in the repository (`terminationReason === "NO_TOOL_CALL"`
 * and `!continuationActive`), runs the fast deterministic static integrity + zero-tie self-service audit check
 * (< 0.5s) so broken imports, version drift, untracked workflow paths, or privacy leaks are never left behind.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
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

if (payload?.continuationActive === true || payload?.terminationReason !== 'NO_TOOL_CALL') {
  emit('allow');
}

let dirty = '';
try {
  dirty = execFileSync('git', ['status', '--porcelain'], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
} catch {
  emit('allow');
}

if (!dirty) {
  emit('allow');
}

const integrity = spawnSync(
  process.execPath,
  [path.join(ROOT, 'scripts', 'verify-release-integrity.mjs')],
  { cwd: ROOT, encoding: 'utf8' }
);
if (integrity.status !== 0) {
  const msg = `${integrity.stdout || ''}\n${integrity.stderr || ''}`.trim().slice(-1200);
  emit('continue', `Uncommitted workspace changes failed scripts/verify-release-integrity.mjs. Fix before ending the turn:\n${msg}`);
}

const audit = spawnSync('npm', ['run', '--silent', 'audit:self-service'], {
  cwd: ROOT,
  encoding: 'utf8',
});
if (audit.status !== 0) {
  const msg = `${audit.stdout || ''}\n${audit.stderr || ''}`.trim().slice(-1200);
  emit('continue', `Uncommitted workspace changes failed npm run audit:self-service. Fix before ending the turn:\n${msg}`);
}

emit('allow');
