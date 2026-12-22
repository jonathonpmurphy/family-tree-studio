import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { computeLifeOverlap } from '../src/core/kinship-path.js';
import {
  VALID_COLOR_LENSES,
  getHeritageOrigin,
  evaluateResearchCompleteness,
  evaluateStoryRichness,
  resolvePersonLens,
  getLensLegend,
} from '../src/core/chart-lenses.js';
import { renderChart } from '../src/renderers/chart-renderer.js';
import { collectPhotoWallItems } from '../src/features/photo-wall.js';
import { parseStudioShareUrl, DEFAULT_USER_PREFS } from '../src/core/share-link.js';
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
      const overlapX = ax1 < bx2 - 1 && ax2 > bx1 + 1;
      const overlapY = ay1 < by2 - 1 && ay2 > by1 + 1;
      assert.ok(!(overlapX && overlapY), `${label}: nodes ${idA} and ${idB} overlap!`);
    }
  }
}

test('computeLifeOverlap calculates real-world overlaps, pre-birth gaps, Shire dates, and privacy masking', () => {
  const granddad = { id: 'G1', birth: { date: { year: 1910 } }, death: { date: { year: 1995 } }, isLiving: false };
  const grandchild = { id: 'C1', birth: { date: { year: 1981 } }, death: null, isLiving: true };
  const ov = computeLifeOverlap(grandchild, granddad, { currentYear: 2026 });
  assert.equal(ov.status, 'overlap');
  assert.equal(ov.overlapYears, 14);
  assert.match(ov.label, /14 yrs/);

  const older = { id: 'A1', birth: { date: { year: 1890 } }, death: { date: { year: 1972 } }, isLiving: false };
  const gap = computeLifeOverlap(grandchild, older, { currentYear: 2026 });
  assert.equal(gap.status, 'before');
  assert.equal(gap.gapYears, 9);
  assert.match(gap.label, /9 yrs before/);

  const masked = computeLifeOverlap(granddad, grandchild, { currentYear: 2026, maskLiving: true });
  assert.equal(masked.status, 'masked');

  // Shire Third Age reckoning (< 1600)
  const bilbo = { id: 'B', birth: { date: { year: 1290 } }, death: { date: { year: 1421 } }, isLiving: false };
  const frodo = { id: 'F', birth: { date: { year: 1368 } }, death: { date: { year: 1421 } }, isLiving: false };
  const shireOv = computeLifeOverlap(frodo, bilbo);
  assert.equal(shireOv.status, 'overlap');
  assert.equal(shireOv.overlapYears, 53);
});

test('Smart Color Lenses resolve heritage, research gaps, and stories/voices with valid legends', () => {
  assert.deepEqual(VALID_COLOR_LENSES, ['branch', 'heritage', 'gaps', 'stories']);

  const richPerson = {
    id: '@I1@',
    birth: { date: { year: 1920 }, place: 'Cork, Ireland' },
    death: { date: { year: 2000 } },
    origin: { countryName: 'Ireland', countryCode: 'IE' },
    photoDataUrl: 'data:image/png;base64,abc',
    citationCount: 4,
    stories: [{ title: 'Growing up', transcript: 'Transcript text' }],
    media: [{ previewUrl: 'data:image/png;base64,xyz', title: '1945 scan' }],
  };
  const sparsePerson = {
    id: '@I2@',
    birth: {},
    origin: {},
  };

  assert.equal(getHeritageOrigin(richPerson).key, 'ireland');
  assert.equal(evaluateResearchCompleteness(richPerson).tier, 'complete');
  assert.equal(evaluateResearchCompleteness(sparsePerson).tier, 'sparse');
  assert.equal(evaluateStoryRichness(richPerson).tier, 'rich');
  assert.equal(evaluateStoryRichness(richPerson).hasAudio, true);
  assert.equal(evaluateStoryRichness(sparsePerson).tier, 'none');

  for (const lens of ['heritage', 'gaps', 'stories']) {
    const resolved = resolvePersonLens(richPerson, lens, { isDark: false });
    assert.ok(resolved.fill && resolved.accent && resolved.bucketLabel, `lens ${lens} should return colors & bucketLabel`);
    const legend = getLensLegend(lens, { isDark: false, isShire: false });
    assert.ok(legend.length >= 2, `lens ${lens} should produce legend entries`);
  }
  assert.equal(getLensLegend('branch', { isDark: false }).length, 0);
});

test('Fan Chart renders upright portraits, outer heritage rim, center pet medallion, and color lens legend', async () => {
  const tree = await loadShireTree();
  const frodoId = '@I1@';
  const frodo = tree.individuals.get(frodoId);
  assert.ok(frodo, 'Shire demo should contain Frodo (@I1@)');

  const res = renderChart(tree, frodoId, {
    view: 'fan',
    generations: 4,
    fanAngle: 240,
    colorLens: 'gaps',
    showPets: true,
  });
  assert.match(res.svg, /fan-portrait-medallion/, 'Fan chart should render upright circular portraits');
  assert.match(res.svg, /fan-heritage-rim/, 'Fan chart should render outer heritage origin rim ticks');
  assert.match(res.svg, /lens-legend-pill/, 'Fan chart should render Smart Color Lens legend when lens != branch');
  assert.match(res.svg, /pet-tree-node/, 'Fan chart should render center pet medallion when showPets=true');

  const noPets = renderChart(tree, frodoId, {
    view: 'fan',
    generations: 4,
    colorLens: 'branch',
    showPets: false,
  });
  assert.doesNotMatch(noPets.svg, /pet-tree-node/, 'Fan chart should hide center pet medallion when showPets=false');
  assert.doesNotMatch(noPets.svg, /lens-legend-pill/, 'Fan chart should omit lens legend in default branch mode');
});

test('Pedigree and Descendants render full Pet Companion Tiles, +N sib pills, and zero overlapping cards', async () => {
  const tree = await loadShireTree();
  const frodoId = '@I1@';

  const pedH = renderChart(tree, frodoId, {
    view: 'pedigree',
    generations: 3,
    orientation: 'vertical',
    showPets: true,
    colorLens: 'heritage',
  });
  assert.match(pedH.svg, /pet-companion-tile/, 'Pedigree should render full Pet Companion Tile for Frodo');
  assert.match(pedH.svg, /data-sibling-of=/, 'Pedigree should render inline +N sib jump pill');
  assert.match(pedH.svg, /lens-legend-pill/, 'Pedigree should render lens legend when colorLens != branch');
  assertNoOverlappingNodes(pedH.nodePositions, 'Pedigree horizontal');

  const pedV = renderChart(tree, frodoId, {
    view: 'pedigree',
    generations: 4,
    orientation: 'horizontal',
    showPets: true,
  });
  assert.match(pedV.svg, /pet-companion-tile/, 'Vertical Pedigree should render full Pet Companion Tile');
  assertNoOverlappingNodes(pedV.nodePositions, 'Pedigree vertical');

  const pedNoPets = renderChart(tree, frodoId, {
    view: 'pedigree',
    generations: 3,
    showPets: false,
  });
  assert.doesNotMatch(pedNoPets.svg, /pet-companion-tile/, 'Pedigree should omit Pet Companion Tiles when showPets=false');

  // Descendants from Old Took (@I12@)
  const desc = renderChart(tree, '@I12@', {
    view: 'descendants',
    generations: 3,
    showPets: true,
  });
  assertNoOverlappingNodes(desc.nodePositions, 'Descendants');
});

test('Lifespan Timeline, Couple Bowtie, and Extended Family & Cousins views render cleanly with zero overlaps', async () => {
  const tree = await loadShireTree();
  const frodoId = '@I1@';

  // 1. Lifespan Timeline ("Who Was Alive Together")
  const tl = renderChart(tree, frodoId, {
    view: 'timeline',
    generations: 3,
    showPets: true,
    colorLens: 'stories',
  });
  assert.match(tl.svg, /Who Was Alive Together/, 'Timeline should include header');
  assert.match(tl.svg, /1368|1401|Third Age|Long Winter|Bilbo/i, 'Timeline should detect Shire calendar years');
  assert.match(tl.svg, /pet-tree-node/, 'Timeline should include warm-gold pet lifespan bars');
  assert.match(tl.svg, /lens-legend-pill/, 'Timeline should include Smart Color Lens legend');
  assert.ok(Object.keys(tl.nodePositions).length >= 5, 'Timeline should plot multiple relatives');

  // 2. Couple's Bowtie (married couple & solo fallback)
  const married = Array.from(tree.individuals.values()).find(p => (p.fams?.length || 0) > 0);
  assert.ok(married, 'Shire demo should contain a married person for Bowtie test');
  const btCouple = renderChart(tree, married.id, {
    view: 'bowtie',
    generations: 3,
    showPets: true,
  });
  assert.match(btCouple.svg, /Bowtie Ancestors|Dual Lineage Bowtie/);
  assertNoOverlappingNodes(btCouple.nodePositions, 'Bowtie couple mode');

  const btSolo = renderChart(tree, frodoId, {
    view: 'bowtie',
    generations: 3,
    showPets: true,
  });
  assertNoOverlappingNodes(btSolo.nodePositions, 'Bowtie solo fallback');

  // 3. Extended Family & Cousins Wall
  const ext = renderChart(tree, frodoId, {
    view: 'constellation',
    showPets: true,
    colorLens: 'heritage',
  });
  assert.match(ext.svg, /Extended Family &amp; Cousins/);
  assert.match(ext.svg, /pet-companion-tile/, 'Extended Family should render Pet Companion Tiles');
  assertNoOverlappingNodes(ext.nodePositions, 'Extended Family & Cousins');
});

test('Living Photo Wall collects portraits, media scans, and pets with accurate filters & privacy masking', async () => {
  const tree = await loadShireTree();
  const frodoId = '@I1@';
  const frodo = tree.individuals.get(frodoId);
  frodo.media = [{ previewUrl: 'data:image/png;base64,scan1', title: 'Bag End Deed 1401' }];

  const allRes = collectPhotoWallItems(tree, { anchorId: frodoId, filter: 'all' });
  assert.ok(allRes.counts.portraits >= 5, 'Should collect Shire portraits');
  assert.ok(allRes.counts.pets >= 1, 'Should collect Shire pets (e.g. Bill the Pony)');
  assert.ok(allRes.counts.gallery >= 1, 'Should collect person.media scans');

  const petsOnly = collectPhotoWallItems(tree, { anchorId: frodoId, filter: 'pets' });
  assert.ok(petsOnly.items.length >= 1 && petsOnly.items.every(it => it.kind === 'pet'));

  const searchBill = collectPhotoWallItems(tree, { anchorId: frodoId, filter: 'all', query: 'bill' });
  assert.ok(searchBill.items.some(it => /bill/i.test(it.title)));

  // Privacy masking hides living people's photos
  const livingId = '@LIVE1@';
  tree.individuals.set(livingId, {
    id: livingId,
    name: 'Living Relative',
    given: 'Living',
    surname: 'Relative',
    isLiving: true,
    birth: { date: { year: 1995 } },
    photoDataUrl: 'data:image/png;base64,secret',
  });
  const maskedRes = collectPhotoWallItems(tree, { anchorId: frodoId, maskLiving: true });
  assert.ok(!maskedRes.items.some(it => it.personId === livingId), 'maskLiving must exclude living portraits');
});

test('share-link.js supports new v3.21 views and colorLens default preference', () => {
  assert.equal(DEFAULT_USER_PREFS.colorLens, 'branch');
  for (const v of ['timeline', 'bowtie', 'constellation', 'photos']) {
    const parsed = parseStudioShareUrl(`?view=${v}`);
    assert.equal(parsed.view, v, `URL deep-link should accept view=${v}`);
  }
});

test('Birthplaces map mode uses chronologically earliest residence (earliest-record) instead of latest retirement place when birth place is missing', async () => {
  const { parseGedcom } = await import('../src/core/gedcom-parser.js');
  const ged = `0 HEAD
1 GEDC
2 VERS 5.5.1
0 @I1@ INDI
1 NAME Clara /Sample/
1 SEX F
1 BIRT
2 DATE 1920
1 RESI
2 DATE 1930
2 PLAC South Bend, Indiana, USA
1 RESI
2 DATE 1995
2 PLAC Phoenix, Arizona, USA
1 DEAT
2 DATE 2002
2 PLAC Phoenix, Arizona, USA
0 TRLR`;
  const tree = parseGedcom(ged, 'sample.ged');
  const birthMap = renderChart(tree, '@I1@', {
    view: 'map',
    mapFilters: { locationMode: 'birth', scope: 'all', groupBy: 'cities' },
  });
  const pt = birthMap.atlasData.plotted.find(x => x.person.id === '@I1@');
  assert.ok(pt, 'Clara Sample should be plotted in birth mode');
  assert.equal(pt.locationKind, 'earliest-record', 'Missing birth place should be tagged earliest-record, not mislabeled birth-fallback');
  assert.match(pt.placeText, /Indiana/i, 'Birthplaces fallback must pick 1930 Indiana residence, not 1995 Arizona retirement home');
});

test('Configurable Base Name Record Label (birth / legal / recorded) updates labels & Life Story drafts consistently', async () => {
  const { getNameRecordLabel, NAME_LABEL_MODES } = await import('../src/core/share-link.js');
  const { parseGedcom } = await import('../src/core/gedcom-parser.js');
  const { generateLifeStory } = await import('../src/core/analytics.js');

  assert.equal(DEFAULT_USER_PREFS.nameLabelMode, 'birth');
  assert.deepEqual(Object.keys(NAME_LABEL_MODES), ['birth', 'legal', 'recorded']);
  assert.equal(getNameRecordLabel('birth').short, 'Birth name');
  assert.equal(getNameRecordLabel('legal').short, 'Legal name');
  assert.equal(getNameRecordLabel('recorded').short, 'Recorded name');
  assert.equal(getNameRecordLabel('unknown').short, 'Birth name');

  const tree = parseGedcom(`0 HEAD\n0 @I1@ INDI\n1 NAME Eleanor /Sample/\n1 SEX F\n0 TRLR`, 'sample.ged');
  tree.individuals.get('@I1@').preferredName = 'Ellie';

  const birthDraft = generateLifeStory(tree.individuals.get('@I1@'), tree, false, { usePreferredNames: true, nameLabelMode: 'birth' });
  const legalDraft = generateLifeStory(tree.individuals.get('@I1@'), tree, false, { usePreferredNames: true, nameLabelMode: 'legal' });
  const recDraft = generateLifeStory(tree.individuals.get('@I1@'), tree, false, { usePreferredNames: true, nameLabelMode: 'recorded' });

  assert.match(birthDraft.plainText, /Birth Name: Eleanor Sample/);
  assert.match(legalDraft.plainText, /Legal Name: Eleanor Sample/);
  assert.match(recDraft.plainText, /Recorded Name: Eleanor Sample/);
});


