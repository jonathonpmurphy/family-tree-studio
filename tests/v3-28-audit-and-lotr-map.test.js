import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { parseGedcom } from '../src/core/gedcom-parser.js';
import { compileMergedGedcom } from '../src/core/gedcom-compiler.js';
import { editPersonInTree } from '../src/core/person-editor.js';
import { applyVaultSidecars } from '../src/core/vault-merger.js';
import {
  MIDDLE_EARTH_REGIONS,
  projectMiddleEarthPoint,
  renderMiddleEarthAtlasSvg,
} from '../src/renderers/middle-earth-atlas.js';
import {
  buildTripFromItineraryText,
  syncTripConvergenceFromParticipants,
} from '../src/core/geo-atlas.js';
import { renderChart } from '../src/renderers/chart-renderer.js';
import { buildMapSvg } from '../src/features/trip-replay.js';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);

function loadShireTreeWithSidecars() {
  const gedText = fs.readFileSync(path.join(ROOT, 'vaults/shire-demo/tree.ged'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'vaults/shire-demo/tree.manifest.json'), 'utf8'));
  const tree = parseGedcom(gedText);
  const trips = (manifest.files?.trips || []).map(rel =>
    JSON.parse(fs.readFileSync(path.join(ROOT, 'vaults/shire-demo', rel), 'utf8'))
  );
  applyVaultSidecars(tree, { manifest, trips });
  return { tree, manifest, trips };
}

test('Middle-earth painted quest assets, Fellowship convergence quest, and region zoom presets work end to end', () => {
  const { tree, manifest, trips } = loadShireTreeWithSidecars();
  assert.ok(manifest.files.trips.includes('trips/bilbo-there-and-back-again.json'));
  assert.ok(manifest.files.trips.includes('trips/fellowship-quest-of-the-ring.json'));
  assert.equal(trips.length, 2);

  const fellowship = trips.find(t => t.id === 'fellowship-quest-of-the-ring');
  assert.ok(fellowship, 'Fellowship quest trip loaded');
  assert.equal(fellowship.mapTheme, 'middle-earth');
  assert.ok(Array.isArray(fellowship.convergenceHomes) && fellowship.convergenceHomes.length >= 6);
  assert.ok(fellowship.stops.length >= 8);

  // Verify every referenced stop photo in both Shire quests exists and starts with JPEG magic bytes 0xFF 0xD8
  let checkedPhotos = 0;
  for (const tr of trips) {
    for (const st of tr.stops || []) {
      for (const ph of st.photos || []) {
        const rel = ph.path || ph.photoUrl;
        assert.ok(rel, `Photo path present on stop ${st.title}`);
        const abs = path.join(ROOT, 'vaults/shire-demo', rel);
        assert.ok(fs.existsSync(abs), `Painted scene exists: ${rel}`);
        const buf = fs.readFileSync(abs);
        assert.equal(buf[0], 0xff, `Valid JPEG header byte 0 for ${rel}`);
        assert.equal(buf[1], 0xd8, `Valid JPEG header byte 1 for ${rel}`);
        checkedPhotos++;
      }
    }
  }
  assert.ok(checkedPhotos >= 10, `Checked ${checkedPhotos} painted Middle-earth stop photos`);

  // Verify region projection & Four-Farthing Shire zoom details
  assert.ok(MIDDLE_EARTH_REGIONS.all && MIDDLE_EARTH_REGIONS.shire && MIDDLE_EARTH_REGIONS.wilderland && MIDDLE_EARTH_REGIONS.gondor);
  const hobbitonAll = projectMiddleEarthPoint(24.8, 34.5, 1000, 600, 'all');
  const hobbitonShire = projectMiddleEarthPoint(24.8, 34.5, 1000, 600, 'shire');
  assert.notDeepEqual(hobbitonAll, hobbitonShire);
  assert.ok(hobbitonShire.x > 250 && hobbitonShire.x < 750, 'Hobbiton centered inside Shire region zoom');

  const shireSvg = renderMiddleEarthAtlasSvg(1000, 620, { region: 'shire', questOverlay: 'both' });
  assert.match(shireSvg, /Westfarthing/);
  assert.match(shireSvg, /Eastfarthing/);

  const rootId = tree.list[0].id;
  const renderedMap = renderChart(tree, rootId, {
    view: 'map',
    theme: 'woodland',
    mapFilters: { shireRegion: 'shire', locationMode: 'all', showFlows: true, questOverlay: 'both' },
  });
  assert.equal(renderedMap.isShire, true);
  assert.match(renderedMap.svg, /Hobbiton/);
});

test('Trip Replay SVG renders larger stop pictures and 1-second picture pause spotlight states', () => {
  const sampleTrip = {
    id: 'sample-photo-trip',
    title: 'Sample Illustrated Journey',
    mapTheme: 'middle-earth',
    stops: [
      {
        title: 'Bag End, Hobbiton',
        x: 25,
        y: 36,
        mode: { emoji: '🐴', label: 'Pony' },
        photos: [{ path: 'media/trips/bag-end.jpg', caption: 'Morning departure from Bag End' }],
      },
      {
        title: 'Rivendell',
        x: 52,
        y: 34,
        mode: { emoji: '🐴', label: 'Pony' },
        photos: [
          { path: 'media/trips/rivendell.jpg', caption: 'The Last Homely House' },
          { path: 'media/trips/trollshaws.jpg', caption: 'Stone Trolls in the woods', alongWay: true, routeProgress: 0.5 },
        ],
      },
    ],
  };

  // Normal active stop: enlarged 104x68 framed picture (inactive stop 62x42)
  const baseSvg = buildMapSvg(sampleTrip, 0, true, { photoDensity: 'all' });
  assert.match(baseSvg, /width="104" height="68"/);
  assert.match(baseSvg, /width="62" height="42"/);

  // 1-second stop picture pause spotlight: expands active stop picture to 172x114
  const stopSpotlightSvg = buildMapSvg(sampleTrip, 0, true, { photoDensity: 'all', photoSpotlight: true });
  assert.match(stopSpotlightSvg, /width="172" height="114"/);
  assert.match(stopSpotlightSvg, /is-photo-spotlight/);

  // 1-second en-route picture pause spotlight: expands passing route photo to 156x104 with caption pill
  const wayPauseSvg = buildMapSvg(sampleTrip, 0, true, {
    photoDensity: 'all',
    animState: { kind: 'leg', fromIdx: 0, toIdx: 1, progress: 0.5, pausedAtPhoto: true },
  });
  assert.match(wayPauseSvg, /width="156" height="104"/);
  assert.match(wayPauseSvg, /Stone Trolls in the woods/);
});

test('Deep audit regressions: primary occupation edit, story reload deduplication, life-line death year, lens legend width, and maternal grandparents', () => {
  const sampleGed = [
    '0 HEAD',
    '1 GEDC',
    '2 VERS 5.5.1',
    '0 @I1@ INDI',
    '1 NAME Clara /bennett/',
    '1 SEX F',
    '1 BIRT',
    '2 DATE 14 MAR 1932',
    '2 PLAC Saint-Germain-des-Pres, Île-de-France, France',
    '1 DEAT',
    '2 DATE 22 NOV 2018',
    '1 OCCU Librarian',
    '1 FAMC @F1@',
    '0 @I2@ INDI',
    '1 NAME Arthur /Bennett/',
    '1 SEX M',
    '1 FAMS @F1@',
    '0 @I3@ INDI',
    '1 NAME Eleanor /Hayes/',
    '1 SEX F',
    '1 FAMC @F2@',
    '1 FAMS @F1@',
    '0 @I4@ INDI',
    '1 NAME Walter /Hayes/',
    '1 SEX M',
    '1 FAMS @F2@',
    '0 @I5@ INDI',
    '1 NAME Margaret /Cole/',
    '1 SEX F',
    '1 FAMS @F2@',
    '0 @F1@ FAM',
    '1 HUSB @I2@',
    '1 WIFE @I3@',
    '1 CHIL @I1@',
    '0 @F2@ FAM',
    '1 HUSB @I4@',
    '1 WIFE @I5@',
    '1 CHIL @I3@',
    '0 TRLR',
  ].join('\n');

  const tree = parseGedcom(sampleGed);

  // 1) Primary occupation edit replaces in place without stale duplicate OCCU
  editPersonInTree(tree, '@I1@', { occupation: 'Archivist' });
  const occFacts = (tree.individuals.get('@I1@').events || []).filter(f => f.tag === 'OCCU');
  assert.equal(occFacts.length, 1);
  assert.equal(occFacts[0].value, 'Archivist');

  // 2) Story sidecars survive GEDCOM compile + reload without duplicating [Story: ...] notes
  const sidecarStories = {
    '@I1@': [{ id: 'st-1', title: 'Paris Bookshop', body: 'Opened a small corner bookshop in 1961.' }],
  };
  applyVaultSidecars(tree, { stories: sidecarStories });
  const recompiled = compileMergedGedcom(tree);
  const reloaded = parseGedcom(recompiled);
  applyVaultSidecars(reloaded, { stories: sidecarStories });
  const personAfterReload = reloaded.individuals.get('@I1@');
  const notesAfterReload = personAfterReload.notes || [];
  const storiesAfterReload = personAfterReload.stories || [];
  const matchingStoryNotes = notesAfterReload.filter(n => String(n).includes('Paris Bookshop'));
  const matchingStories = storiesAfterReload.filter(s => String(s.title || s.body || '').includes('Paris Bookshop'));
  assert.ok(matchingStoryNotes.length <= 1, 'Story note should not duplicate across compile + sidecar reload');
  assert.equal(matchingStories.length, 1, 'Story sidecar entry should not duplicate across compile + sidecar reload');

  // 3) Card life line preserves both birth and death years even when birthplace is long, and lens legend stays <= 440 wide
  const pedigree = renderChart(tree, '@I1@', {
    view: 'pedigree',
    colorLens: 'heritage',
    showDates: true,
    showPlaces: true,
    maskLiving: false,
  });
  assert.match(pedigree.svg, /1932\s*–\s*2018/);
  const bowtie = renderChart(tree, '@I1@', {
    view: 'bowtie',
    showDates: true,
    showPlaces: true,
    maskLiving: false,
  });
  assert.match(bowtie.svg, /1932\s*–\s*2018/);
  const legendRectWidths = [...pedigree.svg.matchAll(/class="lens-legend-pill"[\s\S]*?<rect[^>]*width="([\d.]+)"/g)].map(m => Number(m[1]));
  assert.ok(legendRectWidths.length > 0, 'Lens legend pill rendered');
  for (const w of legendRectWidths) {
    assert.ok(w <= 442, `Lens legend width ${w} fits mobile viewport`);
  }

  // 4) Extended Family view draws maternal grandparents and connector path
  const ext = renderChart(tree, '@I1@', {
    view: 'extended',
    maskLiving: false,
  });
  assert.match(ext.svg, /Walter Hayes/);
  assert.match(ext.svg, /Margaret Cole/);
});

test('v3.29: Multi-stop trips auto-build grouped household hometown convergence from tagged travelers and GitHub Pages splits build/deploy jobs', () => {
  const familyGed = [
    '0 HEAD',
    '1 GEDC',
    '2 VERS 5.5.1',
    '0 @I1@ INDI',
    '1 NAME Clara /Bennett/',
    '1 SEX F',
    '1 BIRT',
    '2 DATE 1990',
    '1 RESI',
    '2 DATE 2024',
    '2 PLAC Seattle, WA',
    '0 @I2@ INDI',
    '1 NAME Arthur /Bennett/',
    '1 SEX M',
    '1 BIRT',
    '2 DATE 1988',
    '1 RESI',
    '2 DATE 2023',
    '2 PLAC Boston, MA',
    '0 @I3@ INDI',
    '1 NAME Eleanor /Hayes/',
    '1 SEX F',
    '1 BIRT',
    '2 DATE 1989',
    '1 RESI',
    '2 DATE 2023',
    '2 PLAC Boston, MA',
    '0 @I4@ INDI',
    '1 NAME Liam /Walsh/',
    '1 SEX M',
    '1 BIRT',
    '2 DATE 1985',
    '1 RESI',
    '2 DATE 2022',
    '2 PLAC Dublin, Ireland',
    '0 TRLR',
  ].join('\n');

  const tree = parseGedcom(familyGed);
  const trip = buildTripFromItineraryText(
    'Dublin, Ireland (Jun 10, 2025): Arrival -> Galway, Ireland (Jun 13, 2025): Coast drive -> Killarney, Ireland (Jun 16, 2025)',
    {
      title: 'Ireland Summer Gathering',
      participantIds: ['@I1@', '@I2@', '@I3@', '@I4@'],
    }
  );
  assert.ok(trip && trip.stops.length === 3);

  const syncRes = syncTripConvergenceFromParticipants(tree, trip, { maskLiving: false });
  assert.equal(syncRes.updated, true);
  assert.equal(syncRes.skippedLocalCount, 1, 'Dublin local host should not get a 0-mile flight');
  assert.equal(trip.convergenceHomes.length, 2, 'Seattle solo + Boston couple grouped into 2 origin cities');

  const bostonHome = trip.convergenceHomes.find(h => h.from.includes('Boston'));
  assert.ok(bostonHome, 'Boston household origin present');
  assert.match(bostonHome.name, /Arthur & Eleanor/);
  assert.deepEqual(bostonHome.travelerIds, ['@I2@', '@I3@']);
  assert.equal(bostonHome.emoji, '✈️');

  // SVG map expands geoBounds dynamically when convergence origins are visible
  const svgWithConv = buildMapSvg(trip, 0, true, { photoDensity: 'all' });
  assert.match(svgWithConv, /Arthur &amp; Eleanor/);
  assert.match(svgWithConv, /Clara Bennett/);

  // Privacy Mode (maskLiving: true) hides living travelers' current home cities
  const maskedTrip = { ...trip, convergenceHomes: [], _autoConvergence: false };
  const maskedRes = syncTripConvergenceFromParticipants(tree, maskedTrip, { maskLiving: true, force: true });
  assert.equal(maskedRes.homes.length, 0);

  // GitHub Pages workflow splits build and deploy jobs on Node-24-native action versions
  const pagesYml = fs.readFileSync(path.join(ROOT, '.github/workflows/pages.yml'), 'utf8');
  assert.match(pagesYml, /needs:\s*build/);
  assert.match(pagesYml, /actions\/upload-pages-artifact@v5/);
  assert.match(pagesYml, /actions\/deploy-pages@v5/);
});
