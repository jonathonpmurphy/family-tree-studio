import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  resolveChartOrientation,
  toggleOrientationMode,
  orientationDisplayLabel,
  effectiveGenerationDepth,
  AUTO_ROTATE_MAX_VERTICAL_GENS,
} from '../src/core/chart-orientation.js';
import { renderChart } from '../src/renderers/chart-renderer.js';
import { loadVaultFromBaseUrl } from '../src/providers/vault-loader.js';

const SHIRE_DIR = path.resolve(new URL('../vaults/shire-demo', import.meta.url).pathname);

async function loadShireTree() {
  const fetcher = async (url) => {
    const rel = url.replace(/^file:\/\//, '');
    const buf = fs.readFileSync(rel);
    return {
      ok: true,
      text: async () => buf.toString('utf8'),
      json: async () => JSON.parse(buf.toString('utf8')),
      arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
      headers: { get: () => '' },
    };
  };
  const v = await loadVaultFromBaseUrl(`file://${SHIRE_DIR}`, { fetcher });
  return v.tree;
}

function assertNoOverlappingNodes(nodePositions, label) {
  const entries = Object.entries(nodePositions);
  assert.ok(entries.length >= 2, `${label} should render multiple positioned nodes`);
  for (let i = 0; i < entries.length; i++) {
    const [idA, a] = entries[i];
    const ax1 = a.x - a.w / 2;
    const ax2 = a.x + a.w / 2;
    const ay1 = a.y - a.h / 2;
    const ay2 = a.y + a.h / 2;
    for (let j = i + 1; j < entries.length; j++) {
      const [idB, b] = entries[j];
      const bx1 = b.x - b.w / 2;
      const bx2 = b.x + b.w / 2;
      const by1 = b.y - b.h / 2;
      const by2 = b.y + b.h / 2;
      const overlapX = Math.min(ax2, bx2) - Math.max(ax1, bx1);
      const overlapY = Math.min(ay2, by2) - Math.max(ay1, by1);
      assert.ok(
        !(overlapX > 1 && overlapY > 1),
        `${label}: cards ${idA} and ${idB} must not overlap (overlapX=${overlapX.toFixed(1)}, overlapY=${overlapY.toFixed(1)})`
      );
    }
  }
}

test('Auto-rotate uses Horizontal ↔ (wide pyramid) for 1-4 gen, Vertical ↕ (vertical scroll) past 4 gen, and cleanly returns at 4 or lower', () => {
  assert.equal(AUTO_ROTATE_MAX_VERTICAL_GENS, 4);

  // Pedigree & Descendants: gen slider val 2 => 3 gen, 3 => 4 gen, 4 => 5 gen, 5 => 6 gen
  const walkPedigree = [
    { val: 2, expectedDepth: 3, expectedOrient: 'vertical', expectedDisplay: 'Horizontal', expectedBadge: '↔', autoTrig: false },
    { val: 3, expectedDepth: 4, expectedOrient: 'vertical', expectedDisplay: 'Horizontal', expectedBadge: '↔', autoTrig: false },
    { val: 4, expectedDepth: 5, expectedOrient: 'horizontal', expectedDisplay: 'Vertical', expectedBadge: '↕', autoTrig: true },
    { val: 5, expectedDepth: 6, expectedOrient: 'horizontal', expectedDisplay: 'Vertical', expectedBadge: '↕', autoTrig: true },
    { val: 6, expectedDepth: 7, expectedOrient: 'horizontal', expectedDisplay: 'Vertical', expectedBadge: '↕', autoTrig: true },
    // Step back DOWN across the 4-gen boundary:
    { val: 5, expectedDepth: 6, expectedOrient: 'horizontal', expectedDisplay: 'Vertical', expectedBadge: '↕', autoTrig: true },
    { val: 4, expectedDepth: 5, expectedOrient: 'horizontal', expectedDisplay: 'Vertical', expectedBadge: '↕', autoTrig: true },
    { val: 3, expectedDepth: 4, expectedOrient: 'vertical', expectedDisplay: 'Horizontal', expectedBadge: '↔', autoTrig: false },
    { val: 2, expectedDepth: 3, expectedOrient: 'vertical', expectedDisplay: 'Horizontal', expectedBadge: '↔', autoTrig: false },
  ];

  for (const step of walkPedigree) {
    assert.equal(effectiveGenerationDepth('pedigree', step.val), step.expectedDepth);
    const res = resolveChartOrientation({
      view: 'pedigree',
      generations: step.val,
      orientationMode: 'auto',
      autoRotateDeep: true,
    });
    assert.equal(res.orientation, step.expectedOrient, `Pedigree ${step.expectedDepth} gen should use internal axis ${step.expectedOrient}`);
    assert.equal(res.displayLabel, step.expectedDisplay, `Pedigree ${step.expectedDepth} gen display label should be ${step.expectedDisplay}`);
    assert.equal(res.badgeLabel, step.expectedBadge, `Pedigree ${step.expectedDepth} gen badge should be ${step.expectedBadge}`);
    assert.equal(res.autoTriggered, step.autoTrig);
    assert.equal(res.isAuto, true);
  }
  assert.equal(orientationDisplayLabel('vertical'), 'Horizontal ↔');
  assert.equal(orientationDisplayLabel('horizontal'), 'Vertical ↕');

  // Descendants follows the exact same 4 -> 5 -> 4 round-trip!
  assert.equal(resolveChartOrientation({ view: 'descendants', generations: 3 }).displayLabel, 'Horizontal');
  assert.equal(resolveChartOrientation({ view: 'descendants', generations: 4 }).displayLabel, 'Vertical');
  assert.equal(resolveChartOrientation({ view: 'descendants', generations: 3 }).displayLabel, 'Horizontal');

  // Hourglass: ±2 gen (4-gen span) -> Horizontal; ±3 gen (6-gen span) -> Vertical; back to ±2 -> Horizontal!
  assert.equal(resolveChartOrientation({ view: 'hourglass', generations: 2 }).displayLabel, 'Horizontal');
  assert.equal(resolveChartOrientation({ view: 'hourglass', generations: 3 }).displayLabel, 'Vertical');
  assert.equal(resolveChartOrientation({ view: 'hourglass', generations: 2 }).displayLabel, 'Horizontal');

  // Fan and Map report supported: false so the Rotate widget cleanly hides on non-linear views
  assert.equal(resolveChartOrientation({ view: 'fan', generations: 4 }).supported, false);
  assert.equal(resolveChartOrientation({ view: 'map', generations: 4 }).supported, false);
});

test('Manual Rotate widget flips 90° immediately (including rotating back at 5+ gen) and returns cleanly to Auto', () => {
  // At 4 gen (Horizontal via auto), clicking Rotate flips to manual Vertical
  const flip1 = toggleOrientationMode({ view: 'pedigree', generations: 3, orientationMode: 'auto', autoRotateDeep: true });
  assert.equal(flip1.orientation, 'horizontal');
  assert.equal(flip1.displayLabel, 'Vertical');
  assert.equal(flip1.orientationMode, 'horizontal');
  assert.equal(flip1.returnedToAuto, false);

  // Clicking Rotate again flips back to Horizontal and automatically restores Auto mode!
  const flip2 = toggleOrientationMode({ view: 'pedigree', generations: 3, orientationMode: flip1.orientationMode, autoRotateDeep: true });
  assert.equal(flip2.orientation, 'vertical');
  assert.equal(flip2.displayLabel, 'Horizontal');
  assert.equal(flip2.orientationMode, 'auto');
  assert.equal(flip2.returnedToAuto, true);

  // At 5 gen (Vertical via auto), user can manually rotate back to Horizontal ↔
  const flipDeep = toggleOrientationMode({ view: 'pedigree', generations: 4, orientationMode: 'auto', autoRotateDeep: true });
  assert.equal(flipDeep.orientation, 'vertical');
  assert.equal(flipDeep.displayLabel, 'Horizontal');
  assert.equal(flipDeep.orientationMode, 'vertical');
  assert.equal(flipDeep.returnedToAuto, false);

  // And now stepping up to 5 gen from Auto rotates to Vertical ↕, and back down to 4 returns to Horizontal ↔!
  assert.equal(resolveChartOrientation({ view: 'pedigree', generations: 4, orientationMode: flip2.orientationMode }).displayLabel, 'Vertical');
  assert.equal(resolveChartOrientation({ view: 'pedigree', generations: 3, orientationMode: flip2.orientationMode }).displayLabel, 'Horizontal');

  // When autoRotateDeep is explicitly disabled, 5 gen stays Horizontal unless manually rotated
  assert.equal(
    resolveChartOrientation({ view: 'pedigree', generations: 4, orientationMode: 'auto', autoRotateDeep: false }).displayLabel,
    'Horizontal'
  );

  // Live generation +/- controls exist in desktop dock, mobile floating pill, AND Settings slider
  const html = fs.readFileSync(path.resolve(new URL('../index.html', import.meta.url).pathname), 'utf8');
  assert.ok(html.includes('id="dock-gen-minus"') && html.includes('id="dock-gen-plus"'), 'Desktop live generation stepper present');
  assert.ok(html.includes('id="mobile-gen-minus"') && html.includes('id="mobile-gen-plus"'), 'Mobile live generation stepper present');
  assert.ok(html.includes('id="gen-slider"'), 'Settings generation slider present');
});

test('Vertical Pedigree, Vertical Descendants, and Vertical Hourglass render top-to-bottom SVG charts with zero overlapping cards', async () => {
  const tree = await loadShireTree();

  // 1. Vertical Pedigree (4 gen, Frodo @I1@ at top -> Parents below -> Grandparents below)
  const vPed = renderChart(tree, '@I1@', {
    view: 'pedigree',
    generations: 3,
    orientation: 'vertical',
    theme: 'parchment',
    showHeaders: true,
    showPets: true,
  });
  assert.equal(vPed.orientation, 'vertical');
  assert.match(vPed.svg, /data-orientation="vertical"/);
  assert.match(vPed.svg, /class="pet-tree-node"/, 'Vertical pedigree preserves pet photo medallions');
  const frodoPos = vPed.nodePositions['@I1@'];
  const drogoPos = vPed.nodePositions['@I2@'];
  assert.ok(frodoPos && drogoPos && drogoPos.y > frodoPos.y, 'Parents must sit strictly BELOW focus person in vertical pedigree');
  assertNoOverlappingNodes(vPed.nodePositions, 'Vertical Pedigree (4 gen)');

  // Compare with 5-gen Horizontal Pedigree (parents strictly to the RIGHT of focus person!)
  const hPed = renderChart(tree, '@I1@', {
    view: 'pedigree',
    generations: 4,
    orientation: 'horizontal',
    theme: 'parchment',
  });
  assert.equal(hPed.orientation, 'horizontal');
  assert.match(hPed.svg, /data-orientation="horizontal"/);
  assert.ok(hPed.nodePositions['@I2@'].x > hPed.nodePositions['@I1@'].x, 'Parents sit strictly RIGHT of focus person in horizontal pedigree');

  // 2. Vertical Descendants (Bungo @I20@ or Old Took @I12@ flowing downward)
  const vDesc = renderChart(tree, '@I12@', {
    view: 'descendants',
    generations: 3,
    orientation: 'vertical',
    theme: 'shire',
  });
  assert.equal(vDesc.orientation, 'vertical');
  assert.match(vDesc.svg, /data-orientation="vertical"/);
  assertNoOverlappingNodes(vDesc.nodePositions, 'Vertical Descendants (4 gen)');

  // 3. Vertical Hourglass (Ancestors ABOVE Focus, Descendants BELOW Focus — test on Drogo @I2@ who has both parents & Frodo!)
  const vHour = renderChart(tree, '@I2@', {
    view: 'hourglass',
    generations: 2,
    orientation: 'vertical',
    theme: 'parchment',
  });
  assert.equal(vHour.orientation, 'vertical');
  assert.match(vHour.svg, /↑ ANCESTORS/);
  assert.match(vHour.svg, /↓ DESCENDANTS/);
  const hDrogo = vHour.nodePositions['@I2@'];
  const hFrodo = vHour.nodePositions['@I1@'];
  const hFosco = vHour.nodePositions['@I4@']; // Drogo's father
  assert.ok(hFosco && hDrogo && hFosco.y < hDrogo.y, 'Ancestors sit strictly ABOVE focus person in vertical hourglass');
  assert.ok(hFrodo && hDrogo && hFrodo.y > hDrogo.y, 'Descendants sit strictly BELOW focus person in vertical hourglass');
  assertNoOverlappingNodes(vHour.nodePositions, 'Vertical Hourglass (±2 gen)');
});
