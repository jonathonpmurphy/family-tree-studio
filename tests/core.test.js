import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { parseGedcom } from '../src/core/gedcom-parser.js';
import { compileMergedGedcom } from '../src/core/gedcom-compiler.js';
import { federateVaults } from '../src/core/vault-merger.js';
import {
  generateLifeStory,
  auditTreeHealth,
  buildGroupStoryTimeline,
  computeTimeMachineSnapshot,
  computeAtYourAgeMirror,
  computeVeteransRoll,
  computeFamilyEchoes,
  inferTransportMode,
  buildTripFromPerson,
} from '../src/core/analytics.js';
import { loadVaultFromBaseUrl, normalizeVaultBaseUrl } from '../src/providers/vault-loader.js';
import { renderChart, CREST_PACKS } from '../src/renderers/chart-renderer.js';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);

/**
 * Disk-backed Fetch adapter exercising the EXACT same loadVaultFromBaseUrl() path
 * used in the browser against ./vaults/shire-demo/ and remote/private vaults!
 */
function createDiskFetcher(baseDir) {
  return async (url) => {
    const rel = String(url).replace(/^disk:\/\/vault\/?/, '');
    const fullPath = path.join(baseDir, rel);
    if (!fs.existsSync(fullPath)) {
      return { ok: false, status: 404 };
    }
    const buf = fs.readFileSync(fullPath);
    return {
      ok: true,
      status: 200,
      headers: { get: () => (fullPath.endsWith('.jpg') ? 'image/jpeg' : 'application/octet-stream') },
      text: async () => buf.toString('utf8'),
      json: async () => JSON.parse(buf.toString('utf8')),
      arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    };
  };
}

async function loadShireVaultFromDisk() {
  const shireDir = path.join(ROOT, 'vaults', 'shire-demo');
  return loadVaultFromBaseUrl('disk://vault', { fetcher: createDiskFetcher(shireDir), inlinePortraits: true });
}

test('normalizeVaultBaseUrl converts GitHub repository URLs cleanly to raw vault URLs', () => {
  assert.equal(
    normalizeVaultBaseUrl('https://github.com/example-org/sample-family-archive'),
    'https://raw.githubusercontent.com/example-org/sample-family-archive/main'
  );
  assert.equal(
    normalizeVaultBaseUrl('https://github.com/example-org/sample-family-archive/tree/v3/vaults/shire-demo/'),
    'https://raw.githubusercontent.com/example-org/sample-family-archive/v3/vaults/shire-demo'
  );
  assert.equal(normalizeVaultBaseUrl('./vaults/shire-demo/'), './vaults/shire-demo');
});

test('parseGedcom assigns namespaced vaultId and extracts Ancestry deep links for BOTH @P and @I xrefs', () => {
  const sample = `0 HEAD
1 SOUR Ancestry.com Family Trees
2 _TREE Sample Public Tree
3 RIN 99887766
1 GEDC
2 VERS 5.5.1
0 @S1@ SOUR
1 TITL 1930 United States Federal Census
0 @P42@ INDI
1 NAME Jane /Doe/
1 SEX F
1 BIRT
2 DATE 14 Mar 1902
2 PLAC Chicago, Cook, Illinois, USA
2 SOUR @S1@
3 _APID 1,6224::12345678
0 @I98765@ INDI
1 NAME John /Doe/
1 SEX M
1 BIRT
2 DATE 10 May 1900
2 PLAC Boston, Suffolk, Massachusetts, USA
0 TRLR`;

  const tree = parseGedcom(sample, 'sample.ged', { vaultId: 'sample-vault' });
  assert.equal(tree.vaultId, 'sample-vault');
  assert.equal(tree.meta.ancestryTreeId, '99887766');

  const p42 = tree.individuals.get('@P42@');
  assert.ok(p42);
  assert.equal(p42.uid, 'sample-vault:@P42@');
  assert.equal(p42.ancestryUrl, 'https://www.ancestry.com/family-tree/person/tree/99887766/person/42/facts');
  assert.equal(p42.ancestryRecords.length, 1);
  assert.equal(p42.ancestryRecords[0].url, 'https://www.ancestry.com/discoveryui-content/view/12345678:6224');

  const i98765 = tree.individuals.get('@I98765@');
  assert.ok(i98765);
  assert.equal(i98765.ancestryUrl, 'https://www.ancestry.com/family-tree/person/tree/99887766/person/98765/facts');
});

test('loadVaultFromBaseUrl loads canonical file-backed vaults/shire-demo/ (.ged + manifest + sidecars + JPEG portraits)', async () => {
  const loaded = await loadShireVaultFromDisk();
  const { tree, manifest } = loaded;

  assert.equal(manifest.schema, 'family-tree-studio.vault.v1');
  assert.equal(loaded.id, 'shire-demo');
  assert.equal(tree.stats.people, 38);
  assert.equal(tree.stats.families, 20);

  const bilbo = tree.individuals.get('@I21@');
  const frodo = tree.individuals.get('@I1@');
  const sam = tree.individuals.get('@I37@');

  assert.ok(frodo.photoDataUrl?.startsWith('data:image/jpeg;base64,'), 'Frodo JPEG portrait should load from media/portraits/I1.jpg');
  assert.ok(bilbo.photoDataUrl?.startsWith('data:image/jpeg;base64,'), 'Bilbo JPEG portrait should load from media/portraits/I21.jpg');
  assert.ok(sam.photoDataUrl?.startsWith('data:image/jpeg;base64,'), 'Samwise JPEG portrait should load from media/portraits/I37.jpg');
  assert.ok(bilbo.works.length >= 2, 'Bilbo should have canonical works');
  assert.ok(bilbo.heirlooms.length >= 1, 'Bilbo should have Sting / Mithril Coat heirlooms');
  assert.ok(frodo.dna && frodo.dna.ethnicity.length >= 2, 'Frodo should have Hobbit branch heritage breakdown');
  assert.ok(sam.pets.length >= 1, 'Samwise should have Bill the Pony');
  assert.ok(tree.trips.length >= 1, 'Shire demo should include Bilbo Hobbit trip replay');
  assert.ok(tree.trips[0].stops.length >= 8, 'Hobbit journey should have >= 8 canonical stops');
  assert.equal(auditTreeHealth(tree, tree.defaultRootId, false).anomalies.length, 0);
});

test('renderChart embeds circular portrait images, pet badges, and Time Machine Age badges in SVG', async () => {
  const { tree } = await loadShireVaultFromDisk();
  const tmSnap = computeTimeMachineSnapshot(tree, 1401);

  const normal = renderChart(tree, '@I1@', {
    view: 'pedigree',
    generations: 3,
    theme: 'parchment',
    crestPack: 'shire',
    showFlags: true,
    showDates: true,
    showPlaces: true,
    showPets: true,
  });
  assert.match(normal.svg, /<image href="data:image\/jpeg;base64,/, 'Pedigree SVG must render circular portrait thumbnails');
  assert.match(normal.svg, /class="pet-tree-node"[^>]*data-pet-owner="@I1@"/, 'Frodo card should display clickable pet companion badge');
  assert.match(normal.svg, /Bill the Pony/, 'Frodo pet badge should name Bill the Pony');
  assert.match(normal.svg, /petClip_\d+/, 'Pet badge should embed circular pet photo thumbnail');
  const hiddenPets = renderChart(tree, '@I1@', {
    view: 'pedigree',
    generations: 3,
    theme: 'parchment',
    crestPack: 'shire',
    showPets: false,
  });
  assert.doesNotMatch(hiddenPets.svg, /class="pet-tree-node"/, 'Setting showPets:false must hide pet badges from tree SVG');
  assert.equal(Object.keys(CREST_PACKS).length, 5);

  const scrubbed = renderChart(tree, '@I21@', {
    view: 'pedigree',
    generations: 2,
    theme: 'parchment',
    timeMachineSnap: tmSnap,
  });
  assert.match(scrubbed.svg, /Age 111/, 'Bilbo should display Age 111 badge in S.R. 1401 Time Machine snapshot');
});

test('federateVaults joins two private vaults in memory without mutating either source vault', () => {
  const gA = `0 HEAD\n0 @I1@ INDI\n1 NAME Alex /Alpha/\n1 SEX M\n1 FAMC @F1@\n0 @I2@ INDI\n1 NAME Dad /Alpha/\n1 SEX M\n1 FAMS @F1@\n0 @F1@ FAM\n1 HUSB @I2@\n1 CHIL @I1@\n0 TRLR`;
  const gB = `0 HEAD\n0 @I9@ INDI\n1 NAME Alex /Alpha/\n1 SEX M\n1 FAMC @F9@\n0 @I10@ INDI\n1 NAME Mom /Beta/\n1 SEX F\n1 FAMS @F9@\n0 @F9@ FAM\n1 WIFE @I10@\n1 CHIL @I9@\n0 TRLR`;

  const vA = parseGedcom(gA, 'alpha.ged', { vaultId: 'vault-a' });
  const vB = parseGedcom(gB, 'beta.ged', { vaultId: 'vault-b' });

  const merged = federateVaults([vA, vB], [
    { left: 'vault-a:@I1@', right: 'vault-b:@I9@', type: 'same_person' },
  ]);

  assert.equal(vA.individuals.size, 2);
  assert.equal(vB.individuals.size, 2);
  assert.equal(merged.individuals.size, 3);
  const alex = merged.individuals.get('vault-a:@I1@');
  assert.ok(alex);
  assert.equal(alex.famc.length, 2, 'Bridged person inherits both parent families in federated RAM view');
  assert.ok(merged.individuals.has('vault-b:@I10@'));
});

test('compileMergedGedcom folds draft patches and stories into valid re-parseable GEDCOM', async () => {
  const { tree } = await loadShireVaultFromDisk();
  const draft = {
    stories: { '@I1@': [{ title: 'Bag End Tea', author: 'Sam', date: '1420', body: 'Best seed-cakes in the Westfarthing.' }] },
    patches: { '@I1@': { events: [{ tag: 'RESI', date: '1420', place: 'Bag End, Hobbiton, The Shire' }] } },
  };
  const compiled = compileMergedGedcom(tree, draft);
  assert.match(compiled, /0 HEAD/);
  assert.match(compiled, /0 TRLR/);
  assert.match(compiled, /Best seed-cakes in the Westfarthing/);

  const reparsed = parseGedcom(compiled, 'merged.ged');
  assert.equal(reparsed.individuals.size, tree.individuals.size);
  const frodo = reparsed.individuals.get('@I1@');
  assert.ok(frodo.notes.some(n => n.includes('seed-cakes')));
});

test('buildGroupStoryTimeline calculates shared overlap years and merges 2+ people chronologically', async () => {
  const { tree } = await loadShireVaultFromDisk();
  const tl = buildGroupStoryTimeline(tree, ['@I21@', '@I1@', '@I37@'], { maskLiving: false });

  assert.equal(tl.people.length, 3);
  assert.ok(tl.overlap.years >= 30, `Expected >=30 shared overlap years, got ${tl.overlap.years}`);
  assert.ok(tl.milestones.length >= 10);
  for (let i = 1; i < tl.milestones.length; i++) {
    assert.ok(tl.milestones[i].sortKey >= tl.milestones[i - 1].sortKey);
  }
});

test('computeTimeMachineSnapshot returns exact living flags, ages, and residences for a target year', async () => {
  const { tree } = await loadShireVaultFromDisk();
  const snap = computeTimeMachineSnapshot(tree, 1401);

  const bilbo = snap.byId.get('@I21@');
  const frodo = snap.byId.get('@I1@');
  const drogo = snap.byId.get('@I2@');

  assert.equal(bilbo.status, 'alive');
  assert.equal(bilbo.age, 111);
  assert.equal(frodo.status, 'alive');
  assert.equal(frodo.age, 33);
  assert.equal(drogo.status, 'deceased');
  assert.ok(snap.aliveCount >= 8);
});

test('computeAtYourAgeMirror shows what an ancestor was doing at another person exact age', async () => {
  const { tree } = await loadShireVaultFromDisk();
  const mirror = computeAtYourAgeMirror(tree, '@I1@', '@I21@', { referenceAge: 51 });
  assert.equal(mirror.targetYear, 1341);
  assert.ok(mirror.highlights.length >= 1);
});

test('computeVeteransRoll and computeFamilyEchoes extract military records and shared patterns', async () => {
  const { tree } = await loadShireVaultFromDisk();
  const vets = computeVeteransRoll(tree, false);
  assert.ok(vets.length >= 4, `Expected >=4 Shire veterans, got ${vets.length}`);
  const echoes = computeFamilyEchoes(tree, false);
  assert.ok(echoes.longestLived.length >= 3);
  assert.ok(echoes.topSurnames.length >= 3);
});

test('inferTransportMode deterministically maps distances to walk, drive, or flight', () => {
  assert.equal(inferTransportMode(1.5).id, 'walk');
  assert.equal(inferTransportMode(120).id, 'drive');
  assert.equal(inferTransportMode(1400).id, 'flight');
});

test('buildTripFromPerson constructs a deterministic trip from chronological places', async () => {
  const { tree } = await loadShireVaultFromDisk();
  const trip = buildTripFromPerson(tree, '@I1@', false);
  assert.ok(trip.stops.length >= 2);
});

test('Ancestry GEDCOM deduplicates duplicate BIRT/DEAT/RESI, folds _MILT awards, keeps undated facts out of post-death timeline & decodes entities', () => {
  const messyAncestryGed = `0 HEAD
1 GEDC
2 VERS 5.5.1
0 @S1@ SOUR
1 TITL Vital Birth Index
0 @S2@ SOUR
1 TITL Find A Grave Index
0 @S3@ SOUR
1 TITL Social Security Death Index
0 @I1@ INDI
1 NAME Arthur /Holloway/
1 SEX M
1 BIRT
2 DATE 05 DEC 1926
2 PLAC , Chicago, Illinois, USA
2 SOUR @S1@
2 SOUR @S2@
1 BIRT
2 DATE 1926
2 SOUR @S3@
1 BIRT
2 DATE 1926
1 _MILT
2 DATE BET 11 OCT 1944 AND 05 JUL 1946
2 PLAC WWII Veteran, US Navy, Seaman 1st Class
1 _MILT
2 NOTE Awarded American Area Ribbon
1 _MILT
2 NOTE Awarded Victory Medal
1 RESI
2 DATE 1964
2 PLAC 100 Oak St., Riverside, Illinois
1 RESI
2 PLAC Riverside, Cook, Illinois
1 RESI
2 PLAC Oak Park, Cook, Illinois
1 RESI
2 PLAC Oak Park, Illinois, USA
1 OCCU Radio Technician
1 DEAT
2 DATE 02 SEP 2009
2 PLAC Burbank, California
2 SOUR @S1@
2 SOUR @S2@
3 DATA
4 WWW https://www.findagrave.com/memorial/12345/arthur-holloway
1 DEAT
2 DATE 02 SEP 2009
2 PLAC Oak Park, Illinois
2 SOUR @S3@
1 BURI
2 PLAC Evanston, Illinois
1 NOTE Loved fishing &amp; woodworking.
0 TRLR`;

  const tree = parseGedcom(messyAncestryGed, 'holloway.ged');
  const p = tree.individuals.get('@I1@');
  const story = generateLifeStory(p, tree, false);

  // Exactly 1 Birth, 1 Military Service, 1 Death, 1 Burial in dated timeline
  assert.equal(story.timeline.filter(e => e.tag === 'BIRT').length, 1);
  assert.equal(story.timeline.filter(e => e.tag === '_MILT').length, 1);
  assert.equal(story.timeline.filter(e => e.tag === 'DEAT').length, 1);
  assert.equal(story.timeline.filter(e => e.tag === 'BURI').length, 1);

  // Leading comma stripped on Birth place
  assert.equal(p.birth.place, 'Chicago, Illinois, USA');

  // Military service includes US Navy branch AND both folded medals
  const milt = story.timeline.find(e => e.tag === '_MILT');
  assert.ok(milt.detail.includes('US Navy'));
  assert.ok(milt.detail.includes('Awarded American Area Ribbon'));
  assert.ok(milt.detail.includes('Awarded Victory Medal'));

  // Death picks 2-source Burbank, California primary + records alt place cleanly
  const deat = story.timeline.find(e => e.tag === 'DEAT');
  assert.ok(deat.place.startsWith('Burbank, California'));
  assert.ok(deat.place.includes('also recorded: Oak Park, Illinois'));

  // Burial immediately follows Death; NO undated facts appear after Death in timeline!
  assert.equal(story.timeline[story.timeline.length - 2].tag, 'DEAT');
  assert.equal(story.timeline[story.timeline.length - 1].tag, 'BURI');

  // Undated Riverside merged into 1964 Riverside; 2 undated Oak Parks collapsed into 1 undated RESI
  assert.equal(story.undatedFacts.filter(e => e.tag === 'RESI').length, 1);
  assert.ok(story.undatedFacts.some(e => e.tag === 'OCCU' && e.detail === 'Radio Technician'));

  // HTML entities decoded & Find A Grave WWW extracted
  assert.equal(p.notes[0], 'Loved fishing & woodworking.');
  assert.ok(p.externalLinks.some(l => l.title === 'Find A Grave Memorial'));
});

