import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';

import { encodeQrMatrix, renderQrSvg } from '../src/core/qr-encoder.js';
import {
  buildStudioShareUrl,
  parseStudioShareUrl,
  resolveEffectivePreferences,
} from '../src/core/share-link.js';
import { parseBioTextToFacts } from '../src/features/vault-modals.js';
import { buildEventGuestListCsv } from '../src/features/events-modal.js';
import { buildFamilyQuests, findOnThisMonthMilestones } from '../src/features/magic-modes.js';
import { parseGedcom } from '../src/core/gedcom-parser.js';
import { createBridgeHandler } from '../backend/bridge-app.mjs';
import { createMemoryStore } from '../backend/firestore-store.mjs';

test('renderQrSvg encodes short and multi-vault URLs cleanly across QR Versions 1-10', () => {
  const shortUrl = 'https://example.cloud.run/?s=xmas26';
  const qrShort = renderQrSvg(shortUrl);
  assert.ok(qrShort.version <= 3, `Short URL should fit in compact QR <=v3, got v${qrShort.version}`);
  assert.match(qrShort.svg, /^<svg /);
  assert.match(qrShort.svg, /<\/svg>$/);

  const multiUrl = buildStudioShareUrl('https://example.github.io/family-tree-studio/', {
    vaults: ['shire-demo', 'extended-archive'],
    rootId: '@I21@',
    view: 'fan',
    generations: 4,
    includeStyle: true,
    lockStyle: true,
    theme: 'shire',
    crestPack: 'shire',
    timeMachineYear: 1401,
  });
  const qrLong = renderQrSvg(multiUrl);
  assert.ok(qrLong.version >= 4 && qrLong.version <= 10);
  assert.equal(qrLong.matrix.length, qrLong.version * 4 + 17);
});

test('buildStudioShareUrl and parseStudioShareUrl round-trip multi-vault, Time Machine & preference locks', () => {
  const url = buildStudioShareUrl('https://example.org/studio/', {
    vaults: ['vault-a', 'vault-b'],
    rootId: '@I42@',
    view: 'hourglass',
    generations: 3,
    includeStyle: true,
    lockStyle: false,
    theme: 'emerald',
    crestPack: 'celtic',
    timeMachineYear: 1950,
    maskLiving: true,
  });

  const parsed = parseStudioShareUrl(url);
  assert.deepEqual(parsed.vaults, ['vault-a', 'vault-b']);
  assert.equal(parsed.rootId, '@I42@');
  assert.equal(parsed.view, 'hourglass');
  assert.equal(parsed.generations, 3);
  assert.equal(parsed.theme, 'emerald');
  assert.equal(parsed.crestPack, 'celtic');
  assert.equal(parsed.timeMachineYear, 1950);
  assert.equal(parsed.maskLiving, true);
  assert.equal(parsed.prefMode, 'suggest');
  assert.equal(parsed.promptVisibility, true, '2+ vaults must trigger visibility prompt');
});

test('resolveEffectivePreferences honors saved preferences on pref=suggest and overrides on pref=apply', () => {
  const saved = { theme: 'midnight', crestPack: 'compass', maskLiving: false, _hasSaved: true };
  const suggestLink = parseStudioShareUrl('?vaults=shire-demo&theme=shire&crest=shire&pref=suggest');
  const applyLink = parseStudioShareUrl('?vaults=shire-demo&theme=shire&crest=shire&pref=apply');

  const resSuggest = resolveEffectivePreferences(saved, suggestLink);
  assert.equal(resSuggest.theme, 'midnight', 'Saved user theme preserved on pref=suggest');
  assert.equal(resSuggest.crestPack, 'compass');

  const resApply = resolveEffectivePreferences(saved, applyLink);
  assert.equal(resApply.theme, 'shire', 'Card theme applied on pref=apply');
  assert.equal(resApply.crestPack, 'shire');

  // First-time visitor (no saved prefs) adopts suggested theme cleanly!
  const firstVisit = resolveEffectivePreferences({ theme: 'parchment', _hasSaved: false }, suggestLink);
  assert.equal(firstVisit.theme, 'shire');
});

test('parseBioTextToFacts deterministically extracts education, military, occupation, and residence facts', () => {
  const facts = parseBioTextToFacts(
    'Graduated from University of Colorado in 1994. Served in the Navy in 1995. Moved to Denver, Colorado in 2001. Worked as an engineer in Boulder, Colorado in 2004.'
  );
  assert.ok(facts.length >= 4);
  assert.equal(facts.some(f => f.tag === 'GRAD' && f.date === '1994'), true);
  assert.equal(facts.some(f => f.tag === '_MILT' && f.date === '1995'), true);
  assert.equal(facts.some(f => f.tag === 'RESI' && f.date === '2001' && f.place.includes('Denver')), true);
  assert.equal(facts.some(f => f.tag === 'OCCU' && f.date === '2004'), true);
});

test('buildEventGuestListCsv deduplicates spouses & buildFamilyQuests generates valid quests', () => {
  const ged = `0 HEAD
0 @I1@ INDI
1 NAME Sam /Tester/
1 SEX M
1 BIRT
2 DATE 15 Dec 1940
2 PLAC Denver, CO
1 RESI
2 DATE 2024
2 PLAC 100 Main St, Denver, CO
1 _MILT
2 DATE 1962
2 PLAC Army
1 FAMS @F1@
0 @I2@ INDI
1 NAME Pat /Tester/
1 SEX F
1 BIRT
2 DATE 20 Dec 1942
2 PLAC Denver, CO
1 RESI
2 DATE 2024
2 PLAC 100 Main St, Denver, CO
1 FAMS @F1@
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
0 TRLR`;
  const tree = parseGedcom(ged, 't.ged');
  const csv = buildEventGuestListCsv(tree, ['@I1@', '@I2@']);
  assert.match(csv, /Sam & Pat Tester/);
  assert.equal(csv.trim().split('\n').length, 2, 'Shared household collapsed into 1 invitation row');

  const quests = buildFamilyQuests(tree, false);
  assert.ok(quests.some(q => q.id === 'q-veteran'));
  const decHits = findOnThisMonthMilestones(tree, new Date('2026-12-20T12:00:00Z'), false);
  assert.equal(decHits.length, 2);
  assert.equal(decHits[0].exactToday, true);
});

test('Bridge API creates and resolves Dynamic Short QR Shares (/api/shares) and syncs user prefs (/api/prefs)', async () => {
  const store = createMemoryStore([]);
  const handler = createBridgeHandler({
    store,
    github: {},
    verifyToken: async (tok) => (tok === 'good' ? { email: 'user@example.com', name: 'Test User' } : (() => { throw new Error('bad'); })()),
  });
  const server = http.createServer(handler);
  await new Promise(res => server.listen(0, '127.0.0.1', res));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    // Create dynamic short QR share
    const created = await fetch(`${baseUrl}/api/shares`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vaults: ['shire-demo', 'extra-tree'], rootId: '@I21@', theme: 'shire', prefMode: 'apply' }),
    }).then(r => r.json());
    assert.equal(created.ok, true);
    assert.ok(created.code.length >= 4);

    // Resolve dynamic short QR share publicly
    const fetched = await fetch(`${baseUrl}/api/shares/${created.code}`).then(r => r.json());
    assert.deepEqual(fetched.share.vaults, ['shire-demo', 'extra-tree']);
    assert.equal(fetched.share.rootId, '@I21@');

    // Sync user preferences with Bearer auth
    const putPref = await fetch(`${baseUrl}/api/prefs`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer good', 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefs: { theme: 'emerald', hiddenVaultIds: ['extra-tree'] } }),
    }).then(r => r.json());
    assert.equal(putPref.ok, true);

    const getPref = await fetch(`${baseUrl}/api/prefs`, {
      headers: { Authorization: 'Bearer good' },
    }).then(r => r.json());
    assert.equal(getPref.prefs.theme, 'emerald');
    assert.deepEqual(getPref.prefs.hiddenVaultIds, ['extra-tree']);
  } finally {
    server.close();
  }
});
