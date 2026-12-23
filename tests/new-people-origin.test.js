import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGedcom } from '../src/core/gedcom-parser.js';
import { applyVaultSidecars } from '../src/core/vault-merger.js';
import { createPersonInTree } from '../src/core/person-editor.js';
import {
  auditTreeHealth,
  computeAncestralOrigins,
  computeTimeMachineSnapshot,
  buildGroupStoryTimeline,
  buildTripFromPerson,
} from '../src/core/analytics.js';
import { renderChart } from '../src/renderers/chart-renderer.js';

const MINI_GED = `0 HEAD
1 SOUR TEST
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Dean William /Grabowski/
1 SEX M
1 BIRT
2 DATE 23 JUN 1994
2 PLAC Lake Forest, Illinois, USA
0 TRLR`;

test('newPeople sidecar initializes origin, refreshes tree.list, and passes all analytics & chart renders', () => {
  const tree = parseGedcom(MINI_GED, 'Mini', { vaultId: 'test-vault' });
  applyVaultSidecars(tree, {
    newPeople: [
      {
        id: '@I152791219555@',
        given: 'Lacey',
        surname: 'Grabowski',
        preferredName: 'Lacey',
        sex: 'F',
        isLiving: true,
        birthDate: '',
        birthPlace: '',
        currentResidence: 'Orlando, Florida, USA',
      },
    ],
    newFamilies: [
      {
        id: '@F100001@',
        husb: '@I1@',
        wife: '@I152791219555@',
        children: [],
        events: [{ tag: 'MARR', date: '18 Oct 2026', place: 'Orlando, Florida, USA' }],
      },
    ],
  });

  const lacey = tree.individuals.get('@I152791219555@');
  assert.ok(lacey, 'Lacey added to tree.individuals');
  assert.equal(tree.list.length, tree.individuals.size, 'tree.list stays synced with individuals');
  assert.equal(lacey.origin.countryCode, 'US');
  assert.equal(lacey.origin.state, 'Florida');

  const fam = tree.families.get('@F100001@');
  assert.ok(fam?.marriage?.date?.year === 2026, 'marriage populated on newFamily');

  const health = auditTreeHealth(tree, '@I1@');
  assert.ok(health && typeof health.score === 'string');
  const origins = computeAncestralOrigins(tree, '@I152791219555@', 4);
  assert.ok(origins);
  const tm = computeTimeMachineSnapshot(tree, 2026);
  assert.ok(tm.aliveCount >= 1);
  const gt = buildGroupStoryTimeline(tree, ['@I1@', '@I152791219555@']);
  assert.equal(gt.people.length, 2);
  const trip = buildTripFromPerson(tree, '@I152791219555@');
  assert.equal(trip.stops.length, 1);

  for (const mode of ['pedigree', 'hourglass', 'fan', 'descendants']) {
    const res = renderChart(tree, '@I1@', { mode, maxGen: 3, showFlags: true, showDates: true, showPlaces: true });
    assert.ok(res?.svg?.includes('<svg'), `renderChart(${mode}) succeeds with newPeople`);
  }
});

test('createPersonInTree initializes origin and refreshes tree.list cleanly', () => {
  const tree = parseGedcom(MINI_GED, 'Mini', { vaultId: 'test-vault' });
  const { person } = createPersonInTree(
    tree,
    { given: 'Ryan', surname: 'Perry', sex: 'M', birthDate: '12 Nov 1991', birthPlace: 'Phoenix, Arizona, USA' },
    { type: 'spouse', anchorId: '@I1@', marriageDate: '15 Oct 2025' }
  );
  assert.equal(person.origin.countryCode, 'US');
  assert.equal(person.origin.state, 'Arizona');
  assert.equal(tree.list.length, 2);
  assert.ok(auditTreeHealth(tree, person.id));
});
