#!/usr/bin/env node
/**
 * install-git-hooks.mjs
 *
 * Configures Git `core.hooksPath` to `scripts/git-hooks` and marks hooks executable.
 * Safe no-op when `.git` is absent (e.g., Cloud Run deployment containers or zip archives).
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const GIT_DIR = path.join(ROOT, '.git');
const HOOKS_DIR = path.join(ROOT, 'scripts', 'git-hooks');

if (fs.existsSync(GIT_DIR) && fs.existsSync(HOOKS_DIR)) {
  for (const hookName of ['pre-commit', 'pre-push']) {
    const hookPath = path.join(HOOKS_DIR, hookName);
    if (fs.existsSync(hookPath)) {
      try { fs.chmodSync(hookPath, 0o755); } catch {}
    }
  }
  try {
    execFileSync('git', ['config', 'core.hooksPath', 'scripts/git-hooks'], {
      cwd: ROOT,
      stdio: 'ignore',
    });
    console.log('✓ Configured Git core.hooksPath -> scripts/git-hooks (pre-commit & pre-push active).');
  } catch {}
}
