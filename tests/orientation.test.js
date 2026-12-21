import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  resolveChartOrientation,
  toggleOrientationMode,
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

test('Auto-rotate flips Vertical -> Horizontal past 4 generations and cleanly returns to Vertical at 4 or lower', () => {
  assert.equal(AUTO_ROTATE_MAX_VERTICAL_GENS, 4);

  // Pedigree & Descendants: gen slider val 2 => 3 gen, 3 => 4 gen, 4 => 5 gen, 5 => 6 gen
  const walkPedigree = [
    { val: 2, expectedDepth: 3, expectedOrient: 'vertical', autoTrig: false },
    { val: 3, expectedDepth: 4, expectedOrient: 'vertical', autoTrig: false },
    { val: 4, expectedDepth: 5, expectedOrient: 'horizontal', autoTrig: true },
    { val: 5, expectedDepth: 6, expectedOrient: 'horizontal', autoTrig: true },
    { val: 6, expectedDepth: 7, expectedOrient: 'horizontal', autoTrig: true },
    // Step back DOWN across the 4-gen boundary:
    { val: 5, expectedDepth: 6, expectedOrient: 'horizontal', autoTrig: true },
    { val: 4, expectedDepth: 5, expectedOrient: 'horizontal', autoTrig: true },
    { val: 3, expectedDepth: 4, expectedOrient: 'vertical', autoTrig: false },
    { val: 2, expectedDepth: 3, expectedOrient: 'vertical', autoTrig: false },
  ];

  for (const step of walkPedigree) {
    assert.equal(effectiveGenerationDepth('pedigree', step.val), step.expectedDepth);
    const res = resolveChartOrientation({
      view: 'pedigree',
      generations: step.val,
      orientationMode: 'auto',
      autoRotateDeep: true,
    });
    assert.equal(res.orientation, step.expectedOrient, `Pedigree ${step.expectedDepth} gen should be ${step.expectedOrient}`);
    assert.equal(res.autoTriggered, step.autoTrig);
    assert.equal(res.isAuto, true);
  }

  // Descendants follows the exact same 4 -> 5 -> 4 round-trip!
  assert.equal(resolveChartOrientation({ view: 'descendants', generations: 3 }).orientation, 'vertical');
  assert.equal(resolveChartOrientation({ view: 'descendants', generations: 4 }).orientation, 'horizontal');
  assert.equal(resolveChartOrientation({ view: 'descendants', generations: 3 }).orientation, 'vertical');

  // Hourglass: ±2 gen (4-gen span) -> vertical; ±3 gen (6-gen span) -> horizontal; back to ±2 -> vertical!
  assert.equal(resolveChartOrientation({ view: 'hourglass', generations: 2 }).orientation, 'vertical');
  assert.equal(resolveChartOrientation({ view: 'hourglass', generations: 3 }).orientation, 'horizontal');
  assert.equal(resolveChartOrientation({ view: 'hourglass', generations: 2 }).orientation, 'vertical');

  // Fan and Map report supported: false so the Rotate widget cleanly hides on non-linear views
  assert.equal(resolveChartOrientation({ view: 'fan', generations: 4 }).supported, false);
  assert.equal(resolveChartOrientation({ view: 'map', generations: 4 }).supported, false);
});

test('Manual Rotate widget flips 90° immediately and returns cleanly to Auto when rotated back to default axis', () => {
  // At 4 gen (vertical via auto), clicking Rotate flips to manual horizontal
  const flip1 = toggleOrientationMode({ view: 'pedigree', generations: 3, orientationMode: 'auto', autoRotateDeep: true });
  assert.equal(flip1.orientation, 'horizontal');
  assert.equal(flip1.orientationMode, 'horizontal');
  assert.equal(flip1.returnedToAuto, false);

  // Clicking Rotate again flips back to vertical and automatically restores Auto mode!
  const flip2 = toggleOrientationMode({ view: 'pedigree', generations: 3, orientationMode: flip1.orientationMode, autoRotateDeep: true });
  assert.equal(flip2.orientation, 'vertical');
  assert.equal(flip2.orientationMode, 'auto');
  assert.equal(flip2.returnedToAuto, true);

  // And now stepping up to 5 gen auto-rotates to horizontal, and back down to 4 returns to vertical!
  assert.equal(resolveChartOrientation({ view: 'pedigree', generations: 4, orientationMode: flip2.orientationMode }).orientation, 'horizontal');
  assert.equal(resolveChartOrientation({ view: 'pedigree', generations: 3, orientationMode: flip2.orientationMode }).orientation, 'vertical');

  // When autoRotateDeep is explicitly disabled, 5 gen stays vertical unless manually rotated
  assert.equal(
    resolveChartOrientation({ view: 'pedigree', generations: 4, orientationMode: 'auto', autoRotateDeep: false }).orientation,
    'vertical'
  );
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
