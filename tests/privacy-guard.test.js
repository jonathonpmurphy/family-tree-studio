import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
export const FORBIDDEN = [
  /\bbrennan\b/i,
  /\bo'donoghue\b/i,
  /\bodonoghue\b/i,
  /\bjonathonpmurphy\b/i,
  /\basayre1985\b/i,
  /\bmurphy-family-archive\b/i,
  /\bkoontz\b/i,
  /\bkiely\b/i,
  /\bbarrosse\b/i,
  /\bballyseede\b/i,
  /\bmatergia\b/i,
  /\bdebary\b/i,
  /\bsayre\b/i,
  /\bstickney\b/i,
  /\brodeheaver\b/i,
  /\bashley\s+paige\b/i,
  /\bhermetic\b/i,
  /\babsolute-airfoil\b/i,
  /\b558576075897\b/,
];

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === '.git' || ent.name === 'node_modules' || ent.name === 'dist') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(full, out);
    else if (/\.(js|mjs|html|css|json|md|yml|yaml|py|ged|gedcom)$/i.test(ent.name)) out.push(full);
  }
  return out;
}

test('Public repository contains ZERO private family identifiers or personal emails', () => {
  const files = walkFiles(ROOT).filter(f => !f.endsWith('privacy-guard.test.js'));
  const hits = [];
  for (const f of files) {
    // Allow GitHub Pages URL in README.md only, and general US city coordinates in geo-atlas.js
    const rel = path.relative(ROOT, f);
    const txt = fs.readFileSync(f, 'utf8');
    for (const rx of FORBIDDEN) {
      if (rel === 'README.md' && rx.source.includes('jonathonpmurphy')) continue;
      if (rel === 'src/core/geo-atlas.js' && rx.source.includes('debary')) continue;
      if (rx.test(txt)) hits.push(`${rel} matched ${rx}`);
    }
  }
  assert.deepEqual(hits, [], `Private data leaked into public repo:\n${hits.join('\n')}`);
});
