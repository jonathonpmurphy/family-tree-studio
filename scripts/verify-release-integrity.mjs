#!/usr/bin/env node
/**
 * verify-release-integrity.mjs
 *
 * Deterministic repository, workflow, asset, version, and import-graph verifier for Family Tree Studio.
 * Used by:
 * - Git `pre-commit` & `pre-push` hooks (`scripts/git-hooks/`)
 * - Antigravity `.agents/hooks.json` (`PreToolUse` & `Stop` gates)
 * - GitHub Actions CI (`.github/workflows/test.yml`)
 *
 * Flags:
 * - (default): Fast static integrity check (< 350ms): versions, pages.yml git-tracked paths,
 *              Service Worker & Shire manifest assets, local HTML/Markdown links, and ESM imports/syntax.
 * - `--full-gate`: Runs fast static integrity + `npm run audit:self-service` + `npm test` + `npm run bundle`,
 *                  caching passes in `.git/.fts-gate-cache.json` keyed by exact workspace content SHA-256.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CACHE_FILE = path.join(ROOT, '.git', '.fts-gate-cache.json');

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function getGitTrackedSet() {
  try {
    const out = execFileSync('git', ['ls-files', '--cached'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const files = out.split('\n').map(s => s.trim()).filter(Boolean);
    const set = new Set(files);
    // Also record top-level and nested tracked directory prefixes
    const dirs = new Set();
    for (const f of files) {
      const parts = f.split('/');
      for (let i = 1; i < parts.length; i++) {
        dirs.add(parts.slice(0, i).join('/'));
      }
    }
    return { available: true, files: set, dirs };
  } catch {
    return { available: false, files: new Set(), dirs: new Set() };
  }
}

function checkVersionSync(errors) {
  const pkg = JSON.parse(readText('package.json'));
  const version = String(pkg.version || '').trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    errors.push(`package.json version "${version}" is not valid semver (X.Y.Z).`);
    return;
  }

  const indexHtml = readText('index.html');
  const expectedCss = `./styles.css?v=${version}`;
  const expectedJs = `./src/features/studio-app.js?v=${version}`;
  if (!indexHtml.includes(expectedCss)) {
    errors.push(`index.html is out of sync with package.json (${version}): missing "${expectedCss}".`);
  }
  if (!indexHtml.includes(expectedJs)) {
    errors.push(`index.html is out of sync with package.json (${version}): missing "${expectedJs}".`);
  }

  const swJs = readText('sw.js');
  const expectedCache = `fts-shell-v${version.replace(/\./g, '-')}`;
  if (!swJs.includes(`'${expectedCache}'`) && !swJs.includes(`"${expectedCache}"`)) {
    errors.push(`sw.js CACHE_NAME is out of sync with package.json (${version}): expected "${expectedCache}".`);
  }

  const bridgeMjs = readText('backend/bridge-app.mjs');
  if (!bridgeMjs.includes(`version: '${version}'`) && !bridgeMjs.includes(`version: "${version}"`)) {
    errors.push(`backend/bridge-app.mjs /api/health version is out of sync with package.json (${version}).`);
  }
}

function checkWorkflows(tracked, errors) {
  const pagesRel = '.github/workflows/pages.yml';
  const testRel = '.github/workflows/test.yml';
  if (!fs.existsSync(path.join(ROOT, pagesRel))) {
    errors.push(`Missing ${pagesRel}.`);
    return;
  }
  const pagesYml = readText(pagesRel);

  // 1) Require 2-job build -> deploy split to prevent GitHub Pages artifact-indexing race
  if (!/^\s*build:\s*$/m.test(pagesYml) || !/^\s*deploy:\s*$/m.test(pagesYml) || !/needs:\s*build\b/.test(pagesYml)) {
    errors.push(`${pagesRel} must split "build" and "deploy" jobs with "needs: build" to avoid artifact indexing race conditions.`);
  }

  // 2) Forbid deprecated Node-20 action major tags (@v3/@v4)
  for (const wfRel of [pagesRel, testRel]) {
    if (!fs.existsSync(path.join(ROOT, wfRel))) continue;
    const wfTxt = readText(wfRel);
    const deprecatedHits = wfTxt.match(/actions\/(?:checkout|setup-node|configure-pages|upload-pages-artifact|deploy-pages)@v[1-4]\b/g);
    if (deprecatedHits?.length) {
      errors.push(`${wfRel} uses deprecated Node-20 action tag(s): ${deprecatedHits.join(', ')}. Use Node-24 major tags (@v5/@v6/@v7).`);
    }
  }

  // 3) Deterministically parse every `cp` command targeting `_site` in pages.yml and verify every source is git-tracked!
  const cpLines = pagesYml
    .split('\n')
    .map(l => l.trim())
    .filter(l => /^cp\s+/.test(l) && /\b_site\/?\s*$/.test(l));

  if (cpLines.length === 0) {
    errors.push(`${pagesRel} has no "cp ... _site/" staging commands to verify.`);
  }

  for (const line of cpLines) {
    const tokens = line.split(/\s+/).slice(1); // drop 'cp'
    const sources = tokens.filter(t => !t.startsWith('-') && !/^_site\/?$/.test(t));
    for (const src of sources) {
      const clean = src.replace(/\/+$/, '');
      const abs = path.join(ROOT, clean);
      if (!fs.existsSync(abs)) {
        errors.push(`${pagesRel} copies non-existent path "${clean}" into _site.`);
        continue;
      }
      if (tracked.available) {
        const stat = fs.statSync(abs);
        const isTracked = stat.isDirectory() ? tracked.dirs.has(clean) : tracked.files.has(clean);
        if (!isTracked) {
          errors.push(`${pagesRel} copies "${clean}" into _site, but "${clean}" is NOT tracked in Git (would fail on GitHub Actions runner).`);
        }
      }
    }
  }
}

function checkLocalLinksAndAssets(tracked, errors) {
  // 1) Service Worker SHELL_ASSETS
  const swTxt = readText('sw.js');
  const shellBlock = swTxt.match(/SHELL_ASSETS\s*=\s*\[([\s\S]*?)\]/);
  if (shellBlock) {
    for (const m of shellBlock[1].matchAll(/['"]\.\/([^'"]+)['"]/g)) {
      const rel = m[1].split('?')[0].split('#')[0].trim();
      if (!rel) continue;
      if (!fs.existsSync(path.join(ROOT, rel))) {
        errors.push(`sw.js SHELL_ASSETS references missing file "./${rel}".`);
      } else if (tracked.available && !tracked.files.has(rel)) {
        errors.push(`sw.js SHELL_ASSETS references untracked file "./${rel}".`);
      }
    }
  }

  // 2) Relative ./ links in index.html & guide.html
  for (const htmlFile of ['index.html', 'guide.html']) {
    const txt = readText(htmlFile);
    for (const m of txt.matchAll(/\b(?:href|src)=["']\.\/([^"'#?]+)(?:[?#][^"']*)?["']/g)) {
      const rel = m[1].trim();
      if (!rel) continue;
      if (!fs.existsSync(path.join(ROOT, rel))) {
        errors.push(`${htmlFile} references missing local asset "./${rel}".`);
      } else if (tracked.available && !tracked.files.has(rel)) {
        errors.push(`${htmlFile} references untracked local asset "./${rel}".`);
      }
    }
  }

  // 3) Relative (./...) Markdown links/images in README.md
  const readme = readText('README.md');
  for (const m of readme.matchAll(/\]\(\.\/([^)#?\s]+)(?:[?#][^)]*)?\)/g)) {
    const rel = m[1].trim();
    if (!rel) continue;
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) {
      errors.push(`README.md links to missing path "./${rel}".`);
    } else if (tracked.available) {
      const st = fs.statSync(abs);
      const ok = st.isDirectory() ? tracked.dirs.has(rel.replace(/\/+$/, '')) : tracked.files.has(rel);
      if (!ok) errors.push(`README.md links to untracked path "./${rel}".`);
    }
  }

  // 4) Shire Demo manifest & media binary integrity
  const shireDir = path.join(ROOT, 'vaults/shire-demo');
  const manifest = JSON.parse(fs.readFileSync(path.join(shireDir, 'tree.manifest.json'), 'utf8'));
  const files = manifest.files || {};
  const shireRels = new Set();

  if (files.gedcom) shireRels.add(files.gedcom);
  if (files.favicon && !files.favicon.startsWith('data:')) shireRels.add(files.favicon);
  if (files.portraitBundle) shireRels.add(files.portraitBundle);
  for (const key of ['patches', 'stories', 'pets', 'works', 'heirlooms', 'dna', 'relations', 'trips', 'gallery', 'newPeople']) {
    for (const p of files[key] || []) shireRels.add(p);
  }
  for (const p of Object.values(files.portraits || {})) {
    if (p && !String(p).startsWith('data:')) shireRels.add(p);
  }

  for (const tripRel of files.trips || []) {
    const tripAbs = path.join(shireDir, tripRel);
    if (fs.existsSync(tripAbs)) {
      const tr = JSON.parse(fs.readFileSync(tripAbs, 'utf8'));
      for (const st of tr.stops || []) {
        for (const ph of st.photos || []) {
          const mediaRel = ph.path || ph.photoUrl;
          if (mediaRel && !/^https?:|^data:/i.test(mediaRel)) shireRels.add(mediaRel);
        }
      }
    }
  }

  for (const petRel of files.pets || []) {
    const petAbs = path.join(shireDir, petRel);
    if (fs.existsSync(petAbs)) {
      const petsData = JSON.parse(fs.readFileSync(petAbs, 'utf8'));
      const list = Array.isArray(petsData) ? petsData : (petsData.pets || []);
      for (const pt of list) {
        if (pt?.photoPath && !/^https?:|^data:/i.test(pt.photoPath)) shireRels.add(pt.photoPath);
      }
    }
  }

  for (const rel of shireRels) {
    const repoRel = `vaults/shire-demo/${rel.replace(/^\/+/, '')}`;
    const abs = path.join(ROOT, repoRel);
    if (!fs.existsSync(abs)) {
      errors.push(`Shire demo manifest/sidecar references missing file "${repoRel}".`);
      continue;
    }
    if (tracked.available && !tracked.files.has(repoRel)) {
      errors.push(`Shire demo file "${repoRel}" is not tracked in Git.`);
    }
    if (/\.jpe?g$/i.test(repoRel)) {
      const buf = fs.readFileSync(abs);
      if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
        errors.push(`Shire demo JPEG "${repoRel}" does not have valid 0xFF 0xD8 JPEG magic bytes.`);
      }
    } else if (/\.png$/i.test(repoRel)) {
      const buf = fs.readFileSync(abs);
      if (buf.length < 8 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) {
        errors.push(`Shire demo PNG "${repoRel}" does not have valid PNG magic bytes.`);
      }
    }
  }
}

function collectJsFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === '.git' || ent.name === 'node_modules' || ent.name === 'dist') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) collectJsFiles(full, out);
    else if (/\.(js|mjs)$/i.test(ent.name)) out.push(full);
  }
  return out;
}

function checkJsImportsAndModifiedSyntax(errors) {
  const dirs = ['src', 'backend', 'tests', 'scripts', '.agents/hooks'];
  const jsFiles = [];
  for (const d of dirs) collectJsFiles(path.join(ROOT, d), jsFiles);
  if (fs.existsSync(path.join(ROOT, 'sw.js'))) jsFiles.push(path.join(ROOT, 'sw.js'));

  const importRx = /\b(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"](\.\.?\/[^'"]+)['"]/g;
  for (const file of jsFiles) {
    const txt = fs.readFileSync(file, 'utf8');
    const dir = path.dirname(file);
    for (const m of txt.matchAll(importRx)) {
      const spec = m[1].split('?')[0];
      const target = path.resolve(dir, spec);
      if (!fs.existsSync(target)) {
        errors.push(`${path.relative(ROOT, file)} imports missing module "${spec}".`);
      }
    }
  }

  // Run `node --check` on any dirty/staged JS/MJS files for sub-200ms syntax validation
  let dirtyFiles = [];
  try {
    const statusOut = execFileSync('git', ['status', '--porcelain'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    dirtyFiles = statusOut
      .split('\n')
      .map(line => line.slice(3).trim().split(' -> ').pop())
      .filter(f => f && /\.(js|mjs)$/i.test(f) && fs.existsSync(path.join(ROOT, f)));
  } catch {}

  for (const rel of dirtyFiles) {
    const chk = spawnSync(process.execPath, ['--check', path.join(ROOT, rel)], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    if (chk.status !== 0) {
      errors.push(`Syntax error in ${rel}:\n${(chk.stderr || chk.stdout || '').trim()}`);
    }
  }
}

export function runStaticIntegrityChecks() {
  const errors = [];
  const tracked = getGitTrackedSet();
  checkVersionSync(errors);
  checkWorkflows(tracked, errors);
  checkLocalLinksAndAssets(tracked, errors);
  checkJsImportsAndModifiedSyntax(errors);
  return errors;
}

export function computeWorkspaceFingerprint() {
  const h = crypto.createHash('sha256');
  try {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    h.update(`HEAD:${head}\n`);

    const status = execFileSync('git', ['status', '--porcelain', '-uall'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    h.update(`STATUS:\n${status}\n`);

    for (const rawLine of status.split('\n')) {
      if (!rawLine.trim()) continue;
      const rel = rawLine.slice(3).trim().split(' -> ').pop();
      if (!rel || rel.startsWith('dist/')) continue;
      const abs = path.join(ROOT, rel);
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        h.update(`FILE:${rel}:`);
        h.update(fs.readFileSync(abs));
        h.update('\n');
      }
    }
  } catch {
    h.update(`FALLBACK:${Date.now()}`);
  }
  return h.digest('hex');
}

function runNpmStep(args, label) {
  const res = spawnSync('npm', args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: 'pipe',
  });
  if (res.status !== 0) {
    const tail = `${res.stdout || ''}\n${res.stderr || ''}`.trim().split('\n').slice(-35).join('\n');
    throw new Error(`${label} failed (exit ${res.status}):\n${tail}`);
  }
}

function runFullDeterministicGate({ ignoreCache = false } = {}) {
  const fpBefore = computeWorkspaceFingerprint();
  if (!ignoreCache && fs.existsSync(CACHE_FILE)) {
    try {
      const cached = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
      if (cached?.fingerprint === fpBefore && fs.existsSync(path.join(ROOT, 'dist/family-tree-studio-offline.html'))) {
        console.log(`✓ Release gate verified from fingerprint cache (${fpBefore.slice(0, 12)}).`);
        return;
      }
    } catch {}
  }

  const staticErrors = runStaticIntegrityChecks();
  if (staticErrors.length > 0) {
    throw new Error(`Release integrity checks failed:\n- ${staticErrors.join('\n- ')}`);
  }

  runNpmStep(['run', 'audit:self-service'], 'Zero-tie self-service & privacy audit');
  runNpmStep(['run', 'audit:deep'], 'Deep auth-media & archive integrity audit');
  runNpmStep(['test'], 'Unit, security & accessibility test suite');
  runNpmStep(['run', 'bundle'], 'Standalone offline HTML bundle');

  const fpAfter = computeWorkspaceFingerprint();
  try {
    if (fs.existsSync(path.join(ROOT, '.git'))) {
      fs.writeFileSync(
        CACHE_FILE,
        JSON.stringify({ fingerprint: fpAfter, verifiedAt: new Date().toISOString() }, null, 2) + '\n',
        'utf8'
      );
    }
  } catch {}
  console.log(`✓ Full deterministic release gate passed (${fpAfter.slice(0, 12)}).`);
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  const args = process.argv.slice(2);
  try {
    if (args.includes('--full-gate')) {
      runFullDeterministicGate({ ignoreCache: args.includes('--no-cache') });
    } else {
      const errs = runStaticIntegrityChecks();
      if (errs.length > 0) {
        console.error(`✕ Release integrity check failed (${errs.length} issue${errs.length === 1 ? '' : 's'}):`);
        for (const e of errs) console.error(`  - ${e}`);
        process.exit(1);
      }
      console.log('✓ Static release, workflow, asset, version & import integrity passed.');
    }
  } catch (err) {
    console.error(`✕ ${err.message}`);
    process.exit(1);
  }
}
