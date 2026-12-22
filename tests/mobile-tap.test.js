import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);

test('Mobile profile tap protection: ghost-click backdrop cooldown, 14px touch slop, deferred pointer capture, and scoped touch-action', () => {
  const appJs = fs.readFileSync(path.join(ROOT, 'src/features/studio-app.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');

  assert.match(appJs, /sheetBackdropOpenedAt\s*=\s*Date\.now\(\)/, 'syncBackdrop should timestamp when mobile backdrop becomes visible');
  assert.match(appJs, /Date\.now\(\)\s*-\s*sheetBackdropOpenedAt\s*<\s*400/, 'sheetBackdrop click listener must ignore ghost clicks right after opening');
  assert.match(appJs, /pointerType\s*===\s*'touch'[\s\S]*?\?\s*14\s*:\s*6/, 'touch pointers must use 14px ergonomic slop instead of 5px');
  assert.match(appJs, /resolveInteractiveTarget\(downTarget/, 'tap resolution should check pointerdown target before falling back to elementFromPoint');
  assert.match(appJs, /addEventListener\('pointercancel',\s*e\s*=>\s*endPointer\(e,\s*true\)\)/, 'pointercancel must not trigger tap opening');

  const stageBlock = css.match(/\.canvas-stage\s*\{[^}]*\}/)?.[0] || '';
  assert.ok(!stageBlock.includes('touch-action: none'), '.canvas-stage must not lock touch-action for Photo Wall / Map');
  const vpBlock = css.match(/\.svg-viewport\s*\{[^}]*\}/)?.[0] || '';
  assert.ok(vpBlock.includes('touch-action: none'), '.svg-viewport should own touch-action: none');
  const pwBlock = css.match(/\.photo-wall-layer\s*\{[^}]*\}/)?.[0] || '';
  assert.ok(pwBlock.includes('touch-action: pan-y'), '.photo-wall-layer should allow native vertical touch scrolling');
});
