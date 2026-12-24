import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseGedcom, parseGedcomDate } from '../src/core/gedcom-parser.js';
import { applyVaultSidecars } from '../src/core/vault-merger.js';
import { buildPersonLightboxSlides } from '../src/core/media-matcher.js';
import { renderChart, collectMigrationAtlasData } from '../src/renderers/chart-renderer.js';
import {
  buildMapLibreStyle,
  interpolateArcPoint,
  sliceArcCoords,
  rankAndMixStopPhotos,
  planTripMapPhotos,
  normalizePhotosPerStop,
  normalizePhotoPauseMs,
} from '../src/renderers/live-map-engine.js';
import { buildMapSvg, buildStoryCardHtml, buildKeystoneCardHtml, scrollChildHorizontally } from '../src/features/trip-replay.js';
import { loadVaultFromBaseUrl, loadVaultFromBundle } from '../src/providers/vault-loader.js';
import { parseStudioShareUrl } from '../src/core/share-link.js';
import {
  geocodePlace,
  classifyGeoPlace,
  haversineMiles,
  computeGeoBounds,
  computeGeodesicArc,
  computeBearing,
  renderWorldAtlasSvgLayer,
  buildTripFromExifPhotos,
  buildTripFromIcsCalendar,
  buildTripFromItineraryText,
  buildConvergenceHomesFromEvent,
} from '../src/core/geo-atlas.js';
import { extractMediaYear, findAgeMatchedMedia, computeAtYourAgeMirror, buildTripFromPerson } from '../src/core/analytics.js';
import { searchPeopleCandidates } from '../src/features/person-picker.js';
import { resolveVaultRole, canAdministerVault, getVisibleSettingsTabs } from '../src/features/settings-modal.js';
import { compileMergedGedcom } from '../src/core/gedcom-compiler.js';
import { auditContactsAgainstTree, buildEnrichedVCardFromAudit } from '../src/integrations/family-utilities.js';
import {
  SCOPES,
  exportKeepsakeToGoogleDoc,
  exportHouseholdsToGoogleSheet,
  importTripsFromGoogleCalendar,
  setAccessToken,
  hasValidAccessToken,
  clearAccessToken,
} from '../src/integrations/google-workspace.js';
import { VaultRegistry } from '../src/providers/vault-registry.js';
import { buildPrPlanFromDraft } from '../backend/github-client.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const REAL_WORLD_GED = `0 HEAD
1 GEDC
2 VERS 5.5.1
0 @I1@ INDI
1 NAME Patrick /Sullivan/
1 SEX M
1 BIRT
2 DATE 14 MAR 1860
2 PLAC Cork, Ireland
1 RESI
2 DATE 1890
2 PLAC Chicago, Cook County, Illinois, USA
1 DEAT
2 DATE 10 NOV 1932
2 PLAC Chicago, Illinois, USA
1 FAMS @F1@
0 @I2@ INDI
1 NAME Mary /Kelly/
1 SEX F
1 BIRT
2 DATE 5 MAY 1864
2 PLAC Dublin, Ireland
1 DEAT
2 DATE 2 FEB 1940
2 PLAC Chicago, Illinois, USA
1 FAMS @F1@
0 @I3@ INDI
1 NAME Claire /Sullivan/
1 SEX F
1 BIRT
2 DATE 12 JUN 1990
2 PLAC Denver, Colorado, USA
1 RESI
2 DATE 2024
2 PLAC Denver, CO
1 FAMC @F1@
0 @I4@ INDI
1 NAME Owen /Sullivan/
1 SEX M
1 BIRT
2 DATE 4 JUL 1992
2 PLAC San Francisco, California, USA
1 RESI
2 DATE 2024
2 PLAC San Francisco, CA
1 FAMC @F1@
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 CHIL @I3@
1 CHIL @I4@
0 TRLR`;

test('geocodePlace resolves US cities, states, countries, lat/lng & Shire places accurately', () => {
  const denver = geocodePlace('Denver, Colorado, USA');
  assert.ok(denver && !denver.fictional);
  assert.ok(Math.abs(denver.lat - 39.74) < 0.2);

  const dublin = geocodePlace('Dublin, Ireland');
  assert.ok(dublin && !dublin.fictional);
  assert.ok(dublin.lng < -5 && dublin.lng > -8);

  const moab = geocodePlace('Moab, UT');
  const distDenverMoab = haversineMiles(denver.lat, denver.lng, moab.lat, moab.lng);
  assert.ok(distDenverMoab > 220 && distDenverMoab < 340, `Expected ~257 mi, got ${distDenverMoab}`);

  const distChiDub = haversineMiles(41.878, -87.63, dublin.lat, dublin.lng);
  assert.ok(distChiDub > 3400 && distChiDub < 3900);

  const exact = geocodePlace('39.7392, -104.9903');
  assert.equal(exact.confidence, 'exact');
  assert.ok(exact.label.includes('Denver'));

  const shire = geocodePlace('Bag End, Hobbiton, The Shire');
  assert.equal(shire.fictional, true);
  assert.ok(shire.x > 0 && shire.y > 0);
});

test('buildTripFromExifPhotos clusters photos, computes Haversine miles, infers transport & attaches thumbnails', () => {
  const trip = buildTripFromExifPhotos([
    { fileName: 'sf.jpg', previewUrl: 'data:image/jpeg;base64,AAA', exif: { rawDate: '2025:06:15 10:00:00', lat: 37.775, lng: -122.419 } },
    { fileName: 'den1.jpg', previewUrl: 'data:image/jpeg;base64,BBB', exif: { rawDate: '2025:06:10 08:00:00', lat: 39.739, lng: -104.990 } },
    { fileName: 'den2.jpg', previewUrl: 'data:image/jpeg;base64,CCC', exif: { rawDate: '2025:06:10 14:30:00', lat: 39.750, lng: -105.000 } },
    { fileName: 'moab.jpg', previewUrl: 'data:image/jpeg;base64,DDD', exif: { rawDate: '2025:06:12 17:00:00', lat: 38.573, lng: -109.550 } },
  ], { title: 'Western Adventure' });

  assert.ok(trip);
  assert.equal(trip.mapTheme, 'atlas');
  assert.equal(trip.stops.length, 3, 'Consecutive Denver photos within 15 mi should cluster into 1 stop');
  assert.equal(trip.stops[0].photos.length, 2);
  assert.equal(trip.stops[1].mode.id, 'drive', 'Denver -> Moab (~257 mi) should infer Road Trip');
  assert.equal(trip.stops[2].mode.id, 'flight', 'Moab -> San Francisco (~700 mi) should infer Flight');
  assert.ok(trip.totalMiles > 900);
});

test('buildTripFromIcsCalendar parses VEVENT locations & infers real modes', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'DTSTART:20250701T090000Z',
    'SUMMARY:Depart Home',
    'LOCATION:Denver, CO',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'DTSTART:20250702T140000Z',
    'SUMMARY:Arrive for Heritage Week',
    'LOCATION:Dublin, Ireland',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'DTSTART:20250705T110000Z',
    'SUMMARY:West Coast Drive',
    'LOCATION:Galway, Ireland',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const trip = buildTripFromIcsCalendar(ics, { title: 'Ireland Trip' });
  assert.ok(trip);
  assert.equal(trip.stops.length, 3);
  assert.equal(trip.stops[1].mode.id, 'flight');
  assert.equal(trip.stops[2].mode.id, 'drive');
});

test('buildTripFromItineraryText turns a 1-line prompt into a real geographic trip', () => {
  const trip = buildTripFromItineraryText(
    'Denver, CO (Jun 10): Start -> Moab, UT (Jun 12): Arches sunset -> San Francisco, CA (Jun 17): Golden Gate'
  );
  assert.ok(trip);
  assert.equal(trip.mapTheme, 'atlas');
  assert.equal(trip.stops.length, 3);
  assert.equal(trip.stops[1].highlight, 'Arches sunset');
  assert.equal(trip.stops[1].mode.id, 'drive');
  assert.equal(trip.stops[2].mode.id, 'flight');
});

test('buildConvergenceHomesFromEvent builds automatic hometown arcs to a family reunion', () => {
  const tree = parseGedcom(REAL_WORLD_GED, 'sullivan.ged');
  const conv = buildConvergenceHomesFromEvent(tree, {
    id: 'reunion-2026',
    title: 'Sullivan Family Reunion',
    date: '2026-07-04',
    location: 'Chicago, IL',
    guestIds: ['@I3@', '@I4@'],
  });
  assert.ok(conv);
  assert.equal(conv.convergenceHomes.length, 2);
  assert.equal(conv.stops[0].title, 'Chicago, IL');
  assert.ok(conv.convergenceHomes.every(h => h.miles > 800));
});

test('5th View: renderChart(view="map") renders accurate Natural Earth + US 50-state SVG, atlasData & Shire Atlas', () => {
  const realTree = parseGedcom(REAL_WORLD_GED, 'sullivan.ged');
  const atlas = renderChart(realTree, '@I3@', { view: 'map', generations: 4, theme: 'parchment' });
  assert.ok(atlas.svg.includes('class="atlas-countries"'), 'Natural Earth world countries path should render');
  assert.ok(atlas.svg.includes('class="atlas-us-states"'), 'US 50-state boundaries path should render when US is in bounds');
  assert.ok(atlas.svg.includes('<clipPath id="geoAtlasClip_'), 'SVG map paths must be clipped cleanly inside frame');
  assert.ok(atlas.svg.includes('data-person-id="@I1@"'));
  assert.ok(atlas.svg.includes('data-person-id="@I3@"'));
  assert.equal(atlas.preferFit, true);
  assert.equal(atlas.isShire, false);
  assert.ok(atlas.atlasData && atlas.atlasData.arcs.length >= 2);
  assert.ok(atlas.atlasData.arcs.some(a => a.isOcean), 'Ireland -> US migration should be flagged as ocean crossing');

  const collected = collectMigrationAtlasData(realTree, '@I3@', { generations: 4 });
  assert.equal(collected.isShire, false);
  assert.equal(collected.plotted.length, 4);

  const shireGed = fs.readFileSync(path.join(ROOT, 'vaults/shire-demo/tree.ged'), 'utf8');
  const shireTree = parseGedcom(shireGed, 'shire.ged');
  const shireMap = renderChart(shireTree, shireTree.defaultRootId, { view: 'map', generations: 4, theme: 'shire' });
  assert.equal(shireMap.isShire, true);
  assert.ok(shireMap.svg.includes('The Shire'));
  assert.ok(shireMap.svg.includes('data-person-id='));
  assert.equal(parseStudioShareUrl('?view=map&root=@I1@').view, 'map');
});

test('MapLibre GL engine helpers: computeGeodesicArc, computeBearing, renderWorldAtlasSvgLayer & buildMapLibreStyle', () => {
  // Cork, Ireland -> Chicago, IL great-circle arc should curve northward over North Atlantic
  const arc = computeGeodesicArc(51.898, -8.476, 41.878, -87.63, 24);
  assert.equal(arc.length, 25);
  assert.ok(Math.abs(arc[0][0] - (-8.476)) < 0.01 && Math.abs(arc[0][1] - 51.898) < 0.01);
  assert.ok(Math.abs(arc[24][0] - (-87.63)) < 0.01 && Math.abs(arc[24][1] - 41.878) < 0.01);
  const midLat = arc[12][1];
  assert.ok(midLat > 52, `Expected great-circle midpoint to curve north > 52°N, got ${midLat}`);

  const bearing = computeBearing(39.739, -104.99, 41.878, -87.63); // Denver -> Chicago (~ENE)
  assert.ok(bearing > 60 && bearing < 100, `Expected ENE bearing, got ${bearing}`);

  const usBounds = computeGeoBounds([{ lat: 39.739, lng: -104.99 }, { lat: 37.775, lng: -122.419 }]);
  assert.equal(usBounds.preset, 'us');
  const usSvg = renderWorldAtlasSvgLayer(720, 330, usBounds);
  assert.ok(usSvg.includes('class="atlas-countries"') && usSvg.includes('class="atlas-us-states"'));

  const atlasLight = buildMapLibreStyle('atlas', false);
  const atlasDark = buildMapLibreStyle('atlas', true);
  const sat = buildMapLibreStyle('satellite', false);
  const terrain = buildMapLibreStyle('terrain', false);
  assert.equal(atlasLight.version, 8);
  assert.ok(atlasLight.sources['esri-natgeo'].tiles[0].includes('NatGeo_World_Map'));
  assert.ok(atlasDark.sources['esri-dark-base'].tiles[0].includes('World_Dark_Gray_Base'));
  assert.ok(atlasDark.sources['esri-dark-ref']);
  assert.ok(sat.sources['esri-sat'].tiles[0].includes('World_Imagery'));
  assert.ok(sat.sources['esri-labels']);
  assert.ok(terrain.sources['esri-topo'].tiles[0].includes('World_Topo_Map'));
});

test('searchPeopleCandidates ranks full names, preferred names, nicknames, years & places accurately', () => {
  const tree = parseGedcom(REAL_WORLD_GED, 'sullivan.ged');
  tree.individuals.get('@I3@').preferredName = 'Cece Sullivan';
  tree.individuals.get('@I3@').nicknames = ['Cece'];

  const byFull = searchPeopleCandidates(tree.list, 'claire sullivan');
  assert.equal(byFull[0].person.id, '@I3@');

  const byNick = searchPeopleCandidates(tree.list, 'cece');
  assert.equal(byNick[0].person.id, '@I3@');

  const byPlaceAndYear = searchPeopleCandidates(tree.list, 'cork 1860');
  assert.equal(byPlaceAndYear[0].person.id, '@I1@');
});

test('Age-Matched Photo Mirror applies ±1-2 yr window under 18 and ±5-10 yr window for adults (skipping document scans)', () => {
  const tree = parseGedcom(REAL_WORLD_GED, 'sullivan.ged');
  const patrick = tree.individuals.get('@I1@'); // born 1860
  patrick.media = [
    { file: '1872_census_record.jpg', title: '1872 Census Record', previewUrl: 'blob:census' }, // document scan -> skip
    { file: 'patrick_1871_school.jpg', title: 'Patrick at School 1871', previewUrl: 'blob:age11' }, // age 11
    { file: 'patrick_1876_portrait.jpg', title: 'Patrick Portrait 1876', previewUrl: 'blob:age16' }, // age 16
    { file: 'patrick_1898_chicago.jpg', title: 'Chicago Family Photo 1898', previewUrl: 'blob:age38' }, // age 38
  ];

  assert.equal(extractMediaYear(patrick.media[1], 1860), 1871);

  // Under 18 (age 12 -> targetYear 1872): ±1 yr match (1871) wins, document scan (1872 census) skipped!
  const childMatch = findAgeMatchedMedia(patrick, 1872, 12);
  assert.ok(childMatch);
  assert.equal(childMatch.photoYear, 1871);
  assert.equal(childMatch.ageAtPhoto, 11);
  assert.equal(childMatch.maxWindow, 2);
  assert.equal(childMatch.withinTightWindow, true);

  // Under 18 (age 7 -> targetYear 1867): 1871 is 4 yrs away (> ±2 yr child cap) -> must NOT match!
  const tooFarChild = findAgeMatchedMedia(patrick, 1867, 7);
  assert.equal(tooFarChild, null);

  // Adult (age 41 -> targetYear 1901): 1898 photo is 3 yrs away (within ±5 yr tight adult window!)
  const mirror = computeAtYourAgeMirror(tree, '@I3@', '@I1@', { referenceAge: 41 });
  assert.ok(mirror && mirror.matchedPhoto);
  assert.equal(mirror.matchedPhoto.photoYear, 1898);
  assert.equal(mirror.matchedPhoto.deltaYears, 3);
  assert.equal(mirror.matchedPhoto.withinTightWindow, true);
  assert.equal(mirror.photoWindowLabel, '±5–10 yrs');

  // Adult outer window (age 46 -> targetYear 1906): 1898 is 8 yrs away (within ±10 yr adult cap!)
  const adultOuter = findAgeMatchedMedia(patrick, 1906, 46);
  assert.ok(adultOuter);
  assert.equal(adultOuter.photoYear, 1898);
  assert.equal(adultOuter.withinTightWindow, false);
});

test('buildEnrichedVCardFromAudit produces enriched vCard fixing missing & mismatched birthdays', () => {
  const tree = parseGedcom(REAL_WORLD_GED, 'sullivan.ged');
  const phoneVcf = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    'FN:Claire Sullivan',
    'EMAIL:claire@example.com',
    'END:VCARD',
    'BEGIN:VCARD',
    'VERSION:3.0',
    'FN:Owen Sullivan',
    'BDAY:1992-07-09',
    'END:VCARD',
  ].join('\r\n');

  const audit = auditContactsAgainstTree(tree, phoneVcf, 'contacts.vcf');
  assert.equal(audit.missingBirthdaysInContacts.length, 1);
  assert.equal(audit.birthdayMismatches.length, 1);

  const enriched = buildEnrichedVCardFromAudit(tree, audit);
  assert.ok(enriched.includes('FN:Claire Sullivan'));
  assert.ok(enriched.includes('BDAY:1990-06-12'));
  assert.ok(enriched.includes('FN:Owen Sullivan'));
  assert.ok(enriched.includes('BDAY:1992-07-04'));
});

test('Google Workspace integrations follow least-privilege scopes, in-memory token lifecycle & dynamic Sheets tab title', async () => {
  assert.ok(SCOPES.includes('https://www.googleapis.com/auth/drive.file'));
  assert.ok(SCOPES.includes('https://www.googleapis.com/auth/drive.metadata.readonly'));
  assert.ok(SCOPES.includes('https://www.googleapis.com/auth/calendar.events.readonly'));
  assert.ok(!SCOPES.includes('https://www.googleapis.com/auth/drive'), 'Must never request overly broad drive scope');

  setAccessToken('mem_tok_123', 3600);
  assert.equal(hasValidAccessToken(), true);
  clearAccessToken();
  assert.equal(hasValidAccessToken(), false);

  const tree = parseGedcom(REAL_WORLD_GED, 'sullivan.ged');
  const calls = [];
  const mockApi = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
    if (url.endsWith('/v1/documents')) return { documentId: 'doc_abc' };
    if (url.includes(':batchUpdate')) return { replies: [] };
    if (url.endsWith('/v4/spreadsheets')) {
      return { spreadsheetId: 'sheet_xyz', sheets: [{ properties: { title: 'Family Directory' } }] };
    }
    if (url.includes('/values/')) return { updatedRows: 3 };
    if (url.includes('/calendar/v3/')) {
      return {
        items: [
          { summary: 'Flight to Rome', location: 'Rome, Italy', start: { date: '2025-09-01' } },
          { summary: 'Train to Florence', location: 'Florence, Italy', start: { date: '2025-09-04' } },
        ],
      };
    }
    throw new Error(`Unexpected URL ${url}`);
  };

  const docRes = await exportKeepsakeToGoogleDoc(tree, tree.list, {}, mockApi);
  assert.equal(docRes.documentId, 'doc_abc');
  assert.ok(docRes.url.includes('doc_abc'));

  const sheetRes = await exportHouseholdsToGoogleSheet(tree, {}, mockApi);
  assert.equal(sheetRes.spreadsheetId, 'sheet_xyz');
  const putCall = calls.find(c => c.method === 'PUT');
  assert.ok(putCall.url.includes(encodeURIComponent("'Family Directory'!A1")), 'Must use dynamic first tab title, never hardcoded Sheet1');

  const calTrip = await importTripsFromGoogleCalendar({}, mockApi);
  assert.ok(calTrip);
  assert.equal(calTrip.stops.length, 2);
  assert.equal(calTrip.stops[0].title, 'Rome, Italy');
});

test('VaultRegistry.addDraftTrip stages trips and buildPrPlanFromDraft commits trips/<slug>.json sidecar', () => {
  const reg = new VaultRegistry();
  reg.addLocalGedcom(REAL_WORLD_GED, 'sullivan.ged');
  const trip = buildTripFromItineraryText('Denver, CO (Jun 10) -> Moab, UT (Jun 12)', { title: 'Desert Loop' });
  const count = reg.addDraftTrip(trip);
  assert.equal(count, 1);

  const plan = buildPrPlanFromDraft(reg.getActive().draft, { name: 'Archivist', email: 'archivist@example.com' });
  assert.equal(plan.commits.length, 1);
  assert.ok(plan.commits[0].path.startsWith('trips/desert-loop-'));
  assert.equal(plan.commits[0].kind, 'trips');
});

test('Settings Hub RBAC strictly drops Admin Controls for Contributors & Viewers while exposing them to Admins & Local Owners', () => {
  const privateVault = { id: 'private-vault-1', source: 'bridge', isPrivate: true };
  const localVault = { id: 'local-tree', kind: 'local' };

  const adminClient = { profile: { vaults: [{ vaultId: 'private-vault-1', role: 'admin' }] } };
  const contribClient = { profile: { vaults: [{ vaultId: 'private-vault-1', role: 'contributor' }] } };
  const viewerClient = { profile: { vaults: [{ vaultId: 'private-vault-1', role: 'viewer' }] } };

  assert.equal(resolveVaultRole(localVault, null), 'local');
  assert.equal(resolveVaultRole(privateVault, adminClient), 'admin');
  assert.equal(resolveVaultRole(privateVault, contribClient), 'contributor');
  assert.equal(resolveVaultRole(privateVault, viewerClient), 'viewer');

  assert.equal(canAdministerVault('admin'), true);
  assert.equal(canAdministerVault('local'), true);
  assert.equal(canAdministerVault('contributor'), false);
  assert.equal(canAdministerVault('viewer'), false);

  assert.ok(getVisibleSettingsTabs('admin').some(t => t.id === 'admin'));
  assert.ok(getVisibleSettingsTabs('local').some(t => t.id === 'admin'));
  assert.equal(getVisibleSettingsTabs('contributor').some(t => t.id === 'admin'), false);
  assert.equal(getVisibleSettingsTabs('viewer').some(t => t.id === 'admin'), false);
});

test('Migration Atlas supports Birthplaces vs Where Are They Now, Descendants/Ancestors scope, City/State/Country grouping & state disambiguation', () => {
  // State/country disambiguation: Naples, Italy vs Naples, FL; Dublin, OH vs Dublin, Ireland
  const naplesIt = geocodePlace('Naples, Italy');
  const naplesFl = geocodePlace('Naples, Florida, USA');
  assert.equal(naplesIt.label, 'Naples, Italy');
  assert.equal(naplesFl.label, 'Naples, FL');
  assert.equal(classifyGeoPlace('Naples, FL', naplesFl).region.label, 'Florida');
  assert.equal(classifyGeoPlace('Naples, FL', naplesFl).country.label, 'United States');
  assert.equal(classifyGeoPlace('Naples, Italy', naplesIt).country.label, 'Italy');

  const tree = parseGedcom(REAL_WORLD_GED, 'sullivan.ged');
  // Add a 2026 move for living @I3@ (born Denver, CO -> moved Gilbert, AZ)
  tree.individuals.get('@I3@').events.push({ tag: 'RESI', label: 'Residence', date: { year: 2026, display: '2026' }, place: 'Gilbert, Arizona, USA' });

  // 1) Where Are They Now (living only -> uses latest RESI Gilbert, AZ, omits deceased Patrick!)
  const nowAtlas = collectMigrationAtlasData(tree, '@I3@', {
    mapFilters: { locationMode: 'current', scope: 'all', groupBy: 'cities', era: 'all', showFlows: true },
  });
  assert.equal(nowAtlas.plotted.some(p => p.person.id === '@I1@'), false, 'Deceased ancestor must not appear in Where Are They Now');
  const claireNow = nowAtlas.plotted.find(p => p.person.id === '@I3@');
  assert.ok(claireNow, 'Living person appears in Where Are They Now');
  assert.equal(claireNow.geo.label, 'Gilbert, AZ', 'Living person maps to latest 2026 RESI (Gilbert, AZ), not birthplace (Denver, CO)');

  // 2) Birthplaces grouped by States / Regions vs Countries, plus Latest Known -> Illinois
  const byRegion = collectMigrationAtlasData(tree, '@I3@', {
    mapFilters: { locationMode: 'birth', scope: 'all', groupBy: 'regions', era: 'all', showFlows: true },
  });
  assert.ok(byRegion.buckets.some(b => b.label === 'Colorado'), 'US cities aggregate into Colorado state bucket');
  assert.ok(byRegion.buckets.some(b => b.label === 'California'), 'US cities aggregate into California state bucket');
  const latestByRegion = collectMigrationAtlasData(tree, '@I3@', {
    mapFilters: { locationMode: 'latest', scope: 'all', groupBy: 'regions', era: 'all', showFlows: true },
  });
  assert.ok(latestByRegion.buckets.some(b => b.label === 'Illinois'), 'Latest Known aggregates Chicago ancestors into Illinois');
  const byCountry = collectMigrationAtlasData(tree, '@I3@', {
    mapFilters: { locationMode: 'birth', scope: 'all', groupBy: 'countries', era: 'all', showFlows: true },
  });
  assert.ok(byCountry.buckets.some(b => b.label === 'United States'));
  assert.ok(byCountry.buckets.some(b => b.label === 'Ireland'));
  assert.ok(byCountry.arcs.some(a => a.fromLabel === 'Ireland' && a.toLabel === 'United States'), 'Weighted corridor links Ireland -> United States');

  // 3) Descendants of @I1@ vs Pre-1900 era filter
  const descAtlas = collectMigrationAtlasData(tree, '@I3@', {
    mapFilters: { locationMode: 'birth', scope: 'descendants', scopePersonId: '@I1@', groupBy: 'cities', era: 'pre1900', showFlows: false },
  });
  assert.ok(descAtlas.plotted.some(p => p.person.id === '@I1@'), '1860 ancestor matches pre1900');
  assert.equal(descAtlas.plotted.some(p => p.person.id === '@I3@'), false, '1990 descendant excluded by pre1900');
  assert.equal(descAtlas.arcs.length, 0, 'showFlows: false suppresses migration arcs');
});

test('Works/Publications PR plan stores attached PDF copies in media/documents/ and GEDCOM export keeps portable relative OBJE paths', () => {
  const reg = new VaultRegistry();
  reg.addLocalGedcom(REAL_WORLD_GED, 'sullivan.ged');
  const fakePdfDataUrl = 'data:application/pdf;base64,JVBERi0xLjQK';

  const count = reg.addDraftWork('@I3@', {
    kind: 'Defensive Publication',
    title: 'Adaptive Signal Scheduler',
    venue: 'Technical Disclosure Commons',
    year: '2026',
    role: 'Author',
    url: 'https://example.org/dpubs/101',
    detail: 'Hardware scheduler design.',
    documentName: 'paper.pdf',
    documentDataUrl: fakePdfDataUrl,
  });
  assert.equal(count, 1);

  const plan = buildPrPlanFromDraft(reg.getActive().draft, { name: 'Claire', email: 'claire@example.com' });
  const docCommit = plan.commits.find(c => c.kind === 'documents');
  const worksCommit = plan.commits.find(c => c.kind === 'works');
  assert.ok(docCommit && docCommit.path.startsWith('media/documents/I3-adaptive-signal-scheduler-') && docCommit.path.endsWith('.pdf'));
  assert.ok(worksCommit && worksCommit.path.startsWith('works/I3-'));
  const parsedWorks = JSON.parse(worksCommit.contentUtf8);
  assert.equal(parsedWorks['@I3@'][0].documentPath, docCommit.path);
  assert.equal(parsedWorks['@I3@'][0].documentDataUrl, undefined, 'Must strip bulky base64 from JSON sidecar');

  // Verify GEDCOM round-trip export includes works note, URL & relative OBJE path
  const tree = reg.getActive().tree;
  tree.manifest = { files: { portraits: { '@I3@': 'media/portraits/I3.jpg' } } };
  tree.individuals.get('@I3@').works[0].documentPath = docCommit.path;
  const ged = compileMergedGedcom(tree, {});
  assert.ok(ged.includes('Adaptive Signal Scheduler'));
  assert.ok(ged.includes('Link: https://example.org/dpubs/101'));
  assert.ok(ged.includes(`2 FILE ${docCommit.path}`), 'Exported .ged must contain portable relative document path');
  assert.ok(ged.includes('2 FILE media/portraits/I3.jpg'), 'Exported .ged must contain portable relative portrait path');
});

test('Where Are They Now: GEDCOM date range endYear outranks earlier single-year RESI, minor children inherit parent household, and recent RESI patch activates living status', () => {
  const range = parseGedcomDate('2002-2020');
  assert.equal(range.year, 2002);
  assert.equal(range.endYear, 2020);
  const fromTo = parseGedcomDate('FROM 1998 TO 2019');
  assert.equal(fromTo.year, 1998);
  assert.equal(fromTo.endYear, 2019);

  // Expanded US & Mexico geocoder precision (zero state centroid or Texas collisions)
  assert.equal(geocodePlace('Orlando, Florida, USA').label, 'Orlando, FL');
  assert.equal(geocodePlace('Grayslake, Illinois, USA').label, 'Grayslake, IL');
  assert.equal(geocodePlace('San Antonio Tlayapacan, Jalisco, Mexico').label, 'Lake Chapala, Mexico');

  const ged = `0 HEAD
1 GEDC
2 VERS 5.5.1
0 @I10@ INDI
1 NAME Arthur /Sullivan/
1 SEX M
1 BIRT
2 DATE 10 MAY 1962
2 PLAC Chicago, Illinois, USA
1 RESI
2 DATE 2002-2020
2 PLAC Orlando, Florida, USA
1 RESI
2 DATE 2004
2 PLAC Des Plaines, Illinois, USA
0 @I11@ INDI
1 NAME Nora /Sullivan/
1 SEX F
1 BIRT
2 DATE 4 JUN 1990
2 PLAC Chicago, Illinois, USA
1 RESI
2 DATE 2024
2 PLAC Denver, Colorado, USA
1 FAMS @F10@
0 @I12@ INDI
1 NAME Sam /Sullivan/
1 SEX M
1 BIRT
2 DATE 12 AUG 2022
1 FAMC @F10@
0 @I13@ INDI
1 NAME Riley /Sullivan/
1 SEX M
0 @F10@ FAM
1 WIFE @I11@
1 CHIL @I12@
0 TRLR`;

  const tree = parseGedcom(ged, 'family.ged');
  // Patch undated living relative @I13@ with a 2026 residence (no birth/death in GEDCOM)
  applyVaultSidecars(tree, {
    patches: {
      '@I13@': { events: [{ tag: 'RESI', label: 'Current Residence', date: '2026', place: 'Grayslake, Illinois, USA' }] },
    },
  });
  assert.equal(tree.individuals.get('@I13@').isLiving, true, 'Recent RESI patch on undated person without death record must mark them living');

  const nowAtlas = collectMigrationAtlasData(tree, '@I11@', {
    mapFilters: { locationMode: 'current', scope: 'all', groupBy: 'cities', era: 'all', showFlows: false },
  });
  const byId = new Map(nowAtlas.plotted.map(p => [p.person.id, p]));

  assert.equal(byId.get('@I10@')?.geo.label, 'Orlando, FL', '2002-2020 date range (endYear 2020) must beat 2004 single-year RESI');
  assert.equal(byId.get('@I12@')?.geo.label, 'Denver, CO', 'Living minor child with no own RESI inherits living parent city');
  assert.equal(byId.get('@I12@')?.locationKind, 'household', 'Minor child inherited location should be tagged as household');
  assert.equal(byId.get('@I13@')?.geo.label, 'Grayslake, IL', 'Patched undated living relative appears in Where Are They Now');
});

test('Multi-photo lightbox slide builder orders Portrait -> Photos -> Scans with fallbackUrl and studio-app uses CloudBridgeClient.getAuthFetcher()', () => {
  const person = {
    id: '@I3@',
    name: 'Claire Sullivan',
    photoDataUrl: 'data:image/jpeg;base64,AAAA',
    media: [
      { title: 'Birth Certificate 1990', file: 'birth_cert.jpg', isDocument: true, previewUrl: '/api/vaults/demo/file/media/gallery/doc1.jpg' },
      { title: 'Portrait HiRes', file: 'portrait.jpg', isPrimary: true, isDocument: false, previewUrl: '/api/vaults/demo/file/media/gallery/p1.jpg' },
      { title: 'Summer Hike 2021', file: 'hike.jpg', isPrimary: false, isDocument: false, previewUrl: '/api/vaults/demo/file/media/gallery/p2.jpg' },
      { title: 'Duplicate Hike', file: 'hike.jpg', isPrimary: false, isDocument: false, previewUrl: '/api/vaults/demo/file/media/gallery/p2.jpg' },
    ],
  };

  const slides = buildPersonLightboxSlides(person, { personName: 'Claire Sullivan', lifespan: '1990–Living' });
  assert.equal(slides.length, 3, 'Duplicate URLs should be deduplicated');
  assert.equal(slides[0].badge, 'Portrait');
  assert.equal(slides[0].isCurrentPortrait, true);
  assert.equal(slides[0].fallbackUrl, 'data:image/jpeg;base64,AAAA', 'Primary private slide must carry embedded photoDataUrl fallback');
  assert.equal(slides[0].thumbUrl, 'data:image/jpeg;base64,AAAA', 'Primary thumbnail uses instant embedded portrait dataUrl');
  assert.equal(slides[1].badge, 'Photo');
  assert.equal(slides[1].title, 'Summer Hike 2021');
  assert.equal(slides[2].badge, 'Scan');
  assert.equal(slides[2].isDocument, true);

  // Guard against broken private media auth fetcher typo
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/features/studio-app.js'), 'utf8');
  assert.ok(appSrc.includes('bridgeClient?.getAuthFetcher?.()'), 'Private media resolver must call CloudBridgeClient.getAuthFetcher()');
  assert.equal(appSrc.includes('createVaultFetcher'), false, 'Must not reference nonexistent createVaultFetcher method');
});

test('Animated Trip Journey v2: geodesic vehicle interpolation, progressive trail slicing, photo density modes & vault trip photo inlining', async () => {
  const arc = computeGeodesicArc(53.3498, -6.2603, 52.9715, -9.4309, 32); // Dublin -> Cliffs of Moher
  const startPt = interpolateArcPoint(arc, 0);
  const midPt = interpolateArcPoint(arc, 0.5);
  const endPt = interpolateArcPoint(arc, 1);
  assert.ok(Math.abs(startPt.lat - 53.3498) < 0.01 && Math.abs(startPt.lng - (-6.2603)) < 0.01);
  assert.ok(Math.abs(endPt.lat - 52.9715) < 0.01 && Math.abs(endPt.lng - (-9.4309)) < 0.01);
  assert.ok(midPt.lng < -7.5 && midPt.lng > -8.2, `Midpoint longitude should lie smoothly en route, got ${midPt.lng}`);

  const partial = sliceArcCoords(arc, 0.45);
  assert.ok(partial.length >= 2 && partial.length < arc.length);

  const sampleTrip = {
    id: 'castle-tour',
    title: 'Emerald Isle Reunion',
    mapTheme: 'atlas',
    convergenceHomes: [
      { name: 'Colorado Crew', from: 'Denver, CO', lat: 39.7392, lng: -104.9903 },
      { name: 'Florida Crew', from: 'Orlando, FL', lat: 28.5383, lng: -81.3792 },
    ],
    stops: [
      {
        id: 's1',
        title: 'Dublin Arrival',
        date: '8 Jul 2025',
        lat: 53.3498,
        lng: -6.2603,
        mode: { id: 'flight', label: 'By Flight', emoji: '✈️' },
        story: 'Converged in Dublin.',
        photos: [{ id: 'p1', caption: 'Historic Pub Front', previewUrl: 'data:image/jpeg;base64,BBBB' }],
      },
      {
        id: 's2',
        title: 'Cliffs Overlook',
        date: '13 Jul 2025',
        lat: 52.9715,
        lng: -9.4309,
        milesFromPrev: 162,
        mode: { id: 'drive', label: 'By Road', emoji: '🚗' },
        story: 'Drove west across Ireland.',
        photos: [
          { id: 'p2', caption: 'Atlantic Cliffs', previewUrl: 'data:image/jpeg;base64,CCCC' },
          { id: 'p3', caption: 'Stone Pasture Along Route', previewUrl: 'data:image/jpeg;base64,DDDD', alongWay: true, routeProgress: 0.5 },
        ],
      },
    ],
  };

  const planAll = planTripMapPhotos(sampleTrip, { photoDensity: 'all', activeIdx: 0, passingLegToIdx: 1, passingProgress: 0.48 });
  assert.equal(planAll.stopPhotos[0].visibleOnMap, true);
  assert.equal(planAll.stopPhotos[1].visibleOnMap, true);
  assert.equal(planAll.wayPhotos.length, 1);
  assert.equal(planAll.wayPhotos[0].visibleOnMap, true);
  assert.equal(planAll.wayPhotos[0].isPassing, true, 'En-route photo should pop when vehicle passes near routeProgress');

  const planStops = planTripMapPhotos(sampleTrip, { photoDensity: 'stops', activeIdx: 0 });
  assert.equal(planStops.stopPhotos[0].visibleOnMap, true);
  assert.equal(planStops.stopPhotos[1].visibleOnMap, true);
  assert.equal(planStops.wayPhotos[0].visibleOnMap, false, 'Stops-only density hides unpassed en-route postcards');

  const planActive = planTripMapPhotos(sampleTrip, { photoDensity: 'active', activeIdx: 0 });
  assert.equal(planActive.stopPhotos[0].visibleOnMap, true);
  assert.equal(planActive.stopPhotos[1].visibleOnMap, false);

  const planOff = planTripMapPhotos(sampleTrip, { photoDensity: 'off', activeIdx: 0 });
  assert.equal(planOff.stopPhotos[0].visibleOnMap, false);
  assert.equal(planOff.wayPhotos[0].visibleOnMap, false);

  // SVG renderer supports moving vehicle, convergence vehicles, and photo medallions
  const svgLeg = buildMapSvg(sampleTrip, 0, true, { photoDensity: 'all', animState: { kind: 'leg', fromIdx: 0, toIdx: 1, progress: 0.5 } });
  assert.ok(svgLeg.includes('trip-svg-vehicle'), 'Moving vehicle group should render during leg animation');
  assert.ok(svgLeg.includes('trip-svg-photo'), 'Along-the-way photo postcard should render on SVG map');
  const svgConv = buildMapSvg(sampleTrip, 0, true, { photoDensity: 'all', animState: { kind: 'conv', progress: 0.6 } });
  assert.ok(svgConv.includes('Converging → Dublin Arrival'));

  const cardHtml = buildStoryCardHtml(sampleTrip.stops[1], sampleTrip, 1);
  assert.ok(cardHtml.includes('Atlantic Cliffs') && cardHtml.includes('🛣️ Along route') && cardHtml.includes('📷 + Add Photo'));

  // VaultRegistry preserves stop & en-route photos
  const reg = new VaultRegistry();
  reg.addLocalGedcom(REAL_WORLD_GED, 'sullivan.ged', 'Sullivan Vault');
  reg.addDraftTrip(sampleTrip);
  const savedTrip = reg.getActive().draft.trips[0];
  assert.equal(savedTrip.stops[1].photos.length, 2);
  assert.equal(savedTrip.stops[1].photos[1].alongWay, true);

  // loadVaultFromBaseUrl resolves & inlines private vault trip stop photos through authenticated fetcher
  const fakeVault = {
    'https://bridge.example/vault/tree.manifest.json': JSON.stringify({
      vaultId: 'demo-trip-vault',
      title: 'Demo Trip Vault',
      files: { gedcom: 'tree.ged', trips: ['trips/t1.json'] },
    }),
    'https://bridge.example/vault/tree.ged': REAL_WORLD_GED,
    'https://bridge.example/vault/trips/t1.json': JSON.stringify([
      {
        id: 't1',
        title: 'Test Trip',
        stops: [{ id: 'st1', title: 'Dublin', lat: 53.35, lng: -6.26, photos: [{ caption: 'Castle', path: 'media/trips/castle.jpg' }] }],
      },
    ]),
  };
  const loaded = await loadVaultFromBaseUrl('https://bridge.example/vault', {
    fetcher: async (url) => {
      if (url.endsWith('/media/trips/castle.jpg')) {
        return {
          ok: true,
          headers: { get: () => 'image/jpeg' },
          arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer,
        };
      }
      const txt = fakeVault[url];
      return txt ? { ok: true, text: async () => txt, json: async () => JSON.parse(txt) } : { ok: false, status: 404 };
    },
  });
  assert.ok(loaded.tree.trips[0].stops[0].photos[0].previewUrl.startsWith('data:image/jpeg;base64,'));
});

test('Trip Replay v3.30.0: configurable photosPerStop, photoPauseMs, and optional keystonePhoto work end-to-end', async () => {
  assert.equal(normalizePhotosPerStop('1', 3), 1);
  assert.equal(normalizePhotosPerStop(2, 3), 2);
  assert.equal(normalizePhotosPerStop('all', 3), 'all');
  assert.equal(normalizePhotosPerStop(undefined, 3), 3);

  assert.equal(normalizePhotoPauseMs(0, 1000), 0);
  assert.equal(normalizePhotoPauseMs('500', 1000), 500);
  assert.equal(normalizePhotoPauseMs(2000, 1000), 2000);
  assert.equal(normalizePhotoPauseMs(undefined, 1000), 1000);

  const multiPhotoTrip = {
    id: 'harbor-reunion-trip',
    title: 'Coastal Reunion & Wedding',
    playbackOptions: { photoDensity: 'all', photosPerStop: 2, photoPauseMs: 2000 },
    keystonePhoto: {
      id: 'kp_wedding_1',
      badge: 'Wedding Keystone',
      caption: 'Garden Gazebo Ceremony',
      dateTaken: '17 Jul 2025',
      location: 'County Kerry',
      path: 'media/trips/gazebo-ceremony.jpg',
      previewUrl: 'data:image/jpeg;base64,AAAA',
    },
    stops: [
      {
        id: 'st-a',
        title: 'Harbor Arrival',
        lat: 53.3498,
        lng: -6.2603,
        photos: [
          { id: 'a1', caption: 'Arrival Portrait', previewUrl: 'data:image/jpeg;base64,BBBB' },
          { id: 'a2', caption: 'Evening Dinner', previewUrl: 'data:image/jpeg;base64,CCCC' },
          { id: 'a3', caption: 'Morning Walk', previewUrl: 'data:image/jpeg;base64,DDDD' },
        ],
      },
      {
        id: 'st-b',
        title: 'Castle Celebration',
        lat: 52.2566,
        lng: -9.6469,
        photos: [
          { id: 'b1', caption: 'Garden Family Portrait', previewUrl: 'data:image/jpeg;base64,EEEE' },
          { id: 'b2', caption: 'Coastal Cliff Overlook', previewUrl: 'data:image/jpeg;base64,FFFF', alongWay: true, routeProgress: 0.45 },
          { id: 'b3', caption: 'Flower Girl Bouquet', previewUrl: 'data:image/jpeg;base64,GGGG' },
          { id: 'b4', caption: 'Candlelight Reception', previewUrl: 'data:image/jpeg;base64,HHHH' },
        ],
      },
    ],
  };

  // photosPerStop = 1 strictly limits each stop to 1 primary photo and 0 route wayPhotos
  const planCap1 = planTripMapPhotos(multiPhotoTrip, { photoDensity: 'all', photosPerStop: 1, activeIdx: 1 });
  assert.equal(planCap1.stopPhotos[0].showcasedPhotos.length, 1);
  assert.equal(planCap1.stopPhotos[1].showcasedPhotos.length, 1);
  assert.equal(planCap1.wayPhotos.length, 0);

  // photosPerStop = 2 allows 1 primary + 1 route wayPhoto on Stop 2 (and 2 showcased stop photos on Stop 1)
  const planCap2 = planTripMapPhotos(multiPhotoTrip, { photoDensity: 'all', photosPerStop: 2, activeIdx: 1 });
  assert.equal(planCap2.stopPhotos[0].showcasedPhotos.length, 2);
  assert.equal(planCap2.wayPhotos.length, 1);
  assert.equal(planCap2.stopPhotos[1].showcasedPhotos.length, 1);
  assert.equal(planCap2.stopPhotos[1].shownCount, 2);

  // photosPerStop = 'all' showcases every stop & route photo
  const planCapAll = planTripMapPhotos(multiPhotoTrip, { photoDensity: 'all', photosPerStop: 'all', activeIdx: 1 });
  assert.equal(planCapAll.wayPhotos.length, 1);
  assert.equal(planCapAll.stopPhotos[1].showcasedPhotos.length, 3);
  assert.equal(planCapAll.stopPhotos[1].shownCount, 4);

  // Story card caps visible thumbnails to photosPerStop with '+N more' expander and keystone promote control
  const cardCapped = buildStoryCardHtml(multiPhotoTrip.stops[1], multiPhotoTrip, 1, { photosPerStop: 2 });
  assert.ok(cardCapped.includes('+2 more photos'), 'Story card should show +2 more photos expander when capped at 2');
  assert.ok(cardCapped.includes('data-set-keystone-photo='), 'Non-demo story card should expose 1-click Keystone promotion');

  const cardExpanded = buildStoryCardHtml(multiPhotoTrip.stops[1], multiPhotoTrip, 1, { photosPerStop: 2, expanded: true });
  assert.ok(!cardExpanded.includes('data-expand-stop-photos') && cardExpanded.includes('Candlelight Reception'), 'Expanded story card should reveal all stop photos');

  // Keystone banner renders centerpiece details and hides edit controls in read-only demo mode
  const kpHtml = buildKeystoneCardHtml(multiPhotoTrip, { isDemo: false, isSpotlight: true });
  assert.ok(kpHtml.includes('Wedding Keystone') && kpHtml.includes('Garden Gazebo Ceremony') && kpHtml.includes('is-spotlight'));
  assert.ok(kpHtml.includes('data-edit-keystone-caption="1"'));
  const kpDemoHtml = buildKeystoneCardHtml(multiPhotoTrip, { isDemo: true });
  assert.ok(!kpDemoHtml.includes('data-clear-keystone-photo'));

  // VaultRegistry preserves keystonePhoto and playbackOptions
  const reg = new VaultRegistry();
  reg.addLocalGedcom(REAL_WORLD_GED, 'sullivan.ged', 'Sullivan Vault');
  reg.addDraftTrip(multiPhotoTrip);
  const staged = reg.getActive().draft.trips[0];
  assert.equal(staged.keystonePhoto.badge, 'Wedding Keystone');
  assert.equal(staged.keystonePhoto.caption, 'Garden Gazebo Ceremony');
  assert.equal(staged.playbackOptions.photosPerStop, 2);
  assert.equal(staged.playbackOptions.photoPauseMs, 2000);

  // loadVaultFromBundle and loadVaultFromBaseUrl resolve & inline keystonePhoto.path
  const bundled = loadVaultFromBundle({
    manifest: { vaultId: 'kp-bundle', title: 'KP Bundle' },
    gedcom: REAL_WORLD_GED,
    sidecars: {
      trips: [{
        id: 't-kp',
        title: 'Keystone Bundle Trip',
        keystonePhoto: { caption: 'Hero', path: 'media/trips/hero.jpg' },
        stops: [{ id: 's1', title: 'Stop 1', lat: 40, lng: -105 }],
      }],
    },
  }, 'https://cdn.example/vault');
  assert.equal(bundled.tree.trips[0].keystonePhoto.previewUrl, 'https://cdn.example/vault/media/trips/hero.jpg');

  const remoteFake = {
    'https://bridge.example/kp/tree.manifest.json': JSON.stringify({
      vaultId: 'kp-remote',
      title: 'KP Remote',
      files: { gedcom: 'tree.ged', trips: ['trips/t1.json'] },
    }),
    'https://bridge.example/kp/tree.ged': REAL_WORLD_GED,
    'https://bridge.example/kp/trips/t1.json': JSON.stringify([{
      id: 't1',
      title: 'Remote Keystone Trip',
      keystonePhoto: { badge: 'Wedding Keystone', caption: 'Castle Ceremony', path: 'media/trips/keystone.jpg' },
      stops: [{ id: 'st1', title: 'Dublin', lat: 53.35, lng: -6.26 }],
    }]),
  };
  const remoteLoaded = await loadVaultFromBaseUrl('https://bridge.example/kp', {
    fetcher: async (url) => {
      if (url.endsWith('/media/trips/keystone.jpg')) {
        return {
          ok: true,
          headers: { get: () => 'image/jpeg' },
          arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer,
        };
      }
      const txt = remoteFake[url];
      return txt ? { ok: true, text: async () => txt, json: async () => JSON.parse(txt) } : { ok: false, status: 404 };
    },
  });
  assert.ok(remoteLoaded.tree.trips[0].keystonePhoto.previewUrl.startsWith('data:image/jpeg;base64,'));
});

test('Mobile Journey Theater: horizontal-only scrolling, enlarged mobile SVG postcards, compact MapLibre attribution & cooperative gestures', () => {
  // 1) scrollChildHorizontally adjusts only scrollLeft (clamped safely) and never invokes scrollIntoView
  let scrollCalls = [];
  let verticalTouched = false;
  const fakeStrip = {
    scrollLeft: 40,
    scrollWidth: 640,
    clientWidth: 200,
    getBoundingClientRect: () => ({ left: 10, width: 200 }),
    scrollTo: (opts) => {
      if (opts && 'top' in opts) verticalTouched = true;
      scrollCalls.push(opts);
    },
  };
  const fakeChild = {
    getBoundingClientRect: () => ({ left: 260, width: 60 }),
    scrollIntoView: () => { throw new Error('scrollIntoView must never be called'); },
  };
  scrollChildHorizontally(fakeStrip, fakeChild);
  assert.equal(scrollCalls.length, 1);
  assert.equal(verticalTouched, false);
  // targetLeft = 40 + (260 - 10) - 100 + 30 = 220 (within [0, 440])
  assert.equal(scrollCalls[0].left, 220);

  // Clamping at left/right boundaries
  scrollCalls = [];
  scrollChildHorizontally(fakeStrip, { getBoundingClientRect: () => ({ left: 900, width: 60 }) });
  assert.equal(scrollCalls[0].left, 440);
  scrollCalls = [];
  scrollChildHorizontally(fakeStrip, { getBoundingClientRect: () => ({ left: -400, width: 40 }) });
  assert.equal(scrollCalls[0].left, 0);

  // 2) buildMapSvg enlarges stop & route postcards and pill badges on mobile while preserving desktop defaults
  const sampleMobileTrip = {
    id: 'mobile-svg-trip',
    title: 'Coastal Road Trip',
    mapTheme: 'middle-earth',
    stops: [
      {
        id: 's1',
        title: 'Harbor Start',
        x: 24,
        y: 52,
        mode: { emoji: '🚗', label: 'Drive' },
        photos: [{ path: 'media/trips/harbor.jpg', caption: 'Harbor Dawn' }],
      },
      {
        id: 's2',
        title: 'Lighthouse Point',
        x: 74,
        y: 44,
        mode: { emoji: '🚗', label: 'Drive' },
        photos: [
          { path: 'media/trips/lighthouse.jpg', caption: 'Lighthouse View' },
          { path: 'media/trips/cliff.jpg', caption: 'Cliff Overlook', alongWay: true, routeProgress: 0.5 },
        ],
      },
    ],
  };

  const desktopSvg = buildMapSvg(sampleMobileTrip, 0, false, { photoDensity: 'all', isMobile: false });
  assert.match(desktopSvg, /width="104" height="68"/);
  assert.match(desktopSvg, /width="62" height="42"/);

  const mobileSvg = buildMapSvg(sampleMobileTrip, 0, false, { photoDensity: 'all', isMobile: true });
  assert.match(mobileSvg, /width="136" height="90"/);
  assert.match(mobileSvg, /width="84" height="56"/);
  assert.match(mobileSvg, /font-size="13"/);

  const mobileSpotSvg = buildMapSvg(sampleMobileTrip, 0, false, { photoDensity: 'all', photoSpotlight: true, isMobile: true });
  assert.match(mobileSpotSvg, /width="224" height="148"/);

  const mobileWayPauseSvg = buildMapSvg(sampleMobileTrip, 0, false, {
    photoDensity: 'all',
    isMobile: true,
    animState: { kind: 'leg', fromIdx: 0, toIdx: 1, progress: 0.5, pausedAtPhoto: true },
  });
  assert.match(mobileWayPauseSvg, /width="204" height="136"/);

  // 3) Regression guards on source files: zero scrollIntoView hijack, compact MapLibre attribution + cooperativeGestures, and mobile theater CSS
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const tripSrc = fs.readFileSync(path.join(repoRoot, 'src/features/trip-replay.js'), 'utf8');
  assert.equal(/\.scrollIntoView\s*\(/.test(tripSrc), false, 'trip-replay.js must not call scrollIntoView() on horizontal strips');
  assert.ok(tripSrc.includes('trip-playback-dock') && tripSrc.includes('trip-toggle-mobile-opts'), 'trip-replay.js should render docked playback bar and mobile options toggle');

  const mapSrc = fs.readFileSync(path.join(repoRoot, 'src/renderers/live-map-engine.js'), 'utf8');
  const flyoverSlice = mapSrc.slice(mapSrc.indexOf('export function mountTripFlyoverMapLibre'));
  assert.ok(flyoverSlice.includes('attributionControl: false'), 'Trip MapLibre map should disable expanded default attribution');
  assert.ok(flyoverSlice.includes('AttributionControl({ compact: true })'), 'Trip MapLibre map should mount compact AttributionControl');
  assert.ok(flyoverSlice.includes('cooperativeGestures:'), 'Trip MapLibre map should configure cooperativeGestures for scroll-safe mobile touch');

  const cssSrc = fs.readFileSync(path.join(repoRoot, 'styles.css'), 'utf8');
  assert.ok(cssSrc.includes('.modal-card:has(#trip-replay-root)'), 'styles.css should style full-bleed mobile Journey Theater modal');
  assert.ok(cssSrc.includes('.trip-playback-dock'), 'styles.css should define docked playback bar layout');
  assert.ok(cssSrc.includes('max-height: 500px) and (min-width: 560px)'), 'styles.css should include mobile landscape 2-column split theater rules');
});

test('Personalized Trip Photo Mixing prioritizes current user & active family tree, demotes out-of-tree shots, avoids duplicates & rotates on mixSeed', () => {
  const tree = parseGedcom(REAL_WORLD_GED, 'sullivan.ged');
  // @I1@ Patrick, @I2@ Mary, @I3@ Claire (current user), @I4@ Owen
  const trip = {
    id: 'mix-test-trip',
    title: 'Sullivan Family Reunion',
    keystonePhoto: { id: 'p-keystone', caption: 'Full Reunion Group', previewUrl: 'data:image/jpeg;base64,KEY1', people: ['@I1@', '@I2@', '@I3@', '@I4@'] },
    stops: [
      {
        id: 'st-1',
        title: 'Dublin',
        lat: 53.35,
        lng: -6.26,
        photos: [
          { id: 'p-out', caption: 'Unrelated Friends Solo', previewUrl: 'data:image/jpeg;base64,OUT1', people: ['@I999@'] },
          { id: 'p-keystone', caption: 'Full Reunion Group', previewUrl: 'data:image/jpeg;base64,KEY1', people: ['@I1@', '@I2@', '@I3@', '@I4@'] },
          { id: 'p-claire', caption: 'Claire Arriving in Dublin', previewUrl: 'data:image/jpeg;base64,CLR1', people: ['@I3@'] },
          { id: 'p-patrick', caption: 'Patrick & Mary at the Harbor', previewUrl: 'data:image/jpeg;base64,PAT1', people: ['@I1@', '@I2@'] },
        ],
      },
      {
        id: 'st-2',
        title: 'Cork',
        lat: 51.90,
        lng: -8.48,
        photos: [
          { id: 'p-out2', caption: 'Other Family Guests', previewUrl: 'data:image/jpeg;base64,OUT2', people: ['@I888@'] },
          { id: 'p-claire', caption: 'Duplicate Claire Shot', previewUrl: 'data:image/jpeg;base64,CLR1', people: ['@I3@'] },
          { id: 'p-owen', caption: 'Owen at Cork Market', previewUrl: 'data:image/jpeg;base64,OWN1', people: ['@I4@'] },
          { id: 'p-mary', caption: 'Mary & Patrick in Cork', previewUrl: 'data:image/jpeg;base64,MRY1', people: ['@I1@', '@I2@'] },
        ],
      },
      {
        id: 'st-3',
        title: 'Chicago',
        lat: 41.88,
        lng: -87.63,
        photos: [
          { id: 'p-s3-a', caption: 'Claire & Owen Dinner', previewUrl: 'data:image/jpeg;base64,S3A', people: ['@I3@', '@I4@'] },
          { id: 'p-s3-b', caption: 'Claire & Mary Lakefront', previewUrl: 'data:image/jpeg;base64,S3B', people: ['@I3@', '@I2@'] },
          { id: 'p-s3-c', caption: 'Claire & Patrick Park Walk', previewUrl: 'data:image/jpeg;base64,S3C', people: ['@I3@', '@I1@'] },
        ],
      },
    ],
  };

  // 1) Current user (@I3@ Claire) rises to Stop 1 primary ahead of out-of-tree (@I999@) and keystone duplicate
  const plan = planTripMapPhotos(trip, {
    photoDensity: 'all',
    photosPerStop: 2,
    activeIdx: 0,
    tree,
    currentUserPersonId: '@I3@',
    rootId: '@I1@',
    mixSeed: 0,
  });
  assert.equal(plan.stopPhotos[0].primary.id, 'p-claire', 'Photo featuring the signed-in user should lead Stop 1');
  assert.notEqual(plan.stopPhotos[0].orderedPhotos[0].id, 'p-out', 'Out-of-tree photo must never lead when active-tree photos exist');
  assert.equal(plan.stopPhotos[0].orderedPhotos[plan.stopPhotos[0].orderedPhotos.length - 1].id, 'p-out', 'Explicit out-of-tree-only photo should rank last');

  // 2) Stop 2 must NOT duplicate p-claire already used on Stop 1, and must rank active-tree family ahead of out-of-tree p-out2
  assert.notEqual(plan.stopPhotos[1].primary.id, 'p-claire', 'Stop 2 must avoid repeating Stop 1 primary photo');
  assert.notEqual(plan.stopPhotos[1].primary.id, 'p-out2', 'Stop 2 must pick active-tree relatives ahead of out-of-tree guests');
  assert.ok(['p-owen', 'p-mary'].includes(plan.stopPhotos[1].primary.id));

  // 3) Rotating mixSeed varies featured choices across strong equal-tier candidates on Stop 3
  const seenStop3Leads = new Set();
  for (let seed = 0; seed < 12; seed++) {
    const pSeed = planTripMapPhotos(trip, {
      photoDensity: 'all',
      photosPerStop: 1,
      tree,
      currentUserPersonId: '@I3@',
      rootId: '@I1@',
      mixSeed: seed,
    });
    seenStop3Leads.add(pSeed.stopPhotos[2].primary.id);
  }
  assert.ok(seenStop3Leads.size >= 2, `Expected mixSeed rotation to vary Stop 3 lead across candidates, saw: ${Array.from(seenStop3Leads).join(', ')}`);

  // 4) rankAndMixStopPhotos handles single-item & empty inputs cleanly
  assert.deepEqual(rankAndMixStopPhotos([]).ordered, []);
  const single = rankAndMixStopPhotos([trip.stops[0].photos[2]]);
  assert.equal(single.ordered.length, 1);
});

test('buildTripFromPerson attaches varied non-repeating media photos & respects maskLiving', () => {
  const tree = parseGedcom(REAL_WORLD_GED, 'sullivan.ged');
  const patrick = tree.individuals.get('@I1@');
  const mary = tree.individuals.get('@I2@');
  patrick.photoDataUrl = 'data:image/jpeg;base64,PAT_PORTRAIT';
  patrick.media = [
    { title: 'Cork Harbor 1860', date: '1860', previewUrl: 'data:image/jpeg;base64,CORK1860' },
    { title: 'Chicago Home 1890', date: '1890', previewUrl: 'data:image/jpeg;base64,CHI1890' },
    { title: '1890 Census Scan', date: '1890', isDocument: true, previewUrl: 'data:image/jpeg;base64,DOC_SKIP' },
  ];
  mary.media = [
    { title: 'Chicago Family Gathering 1932', date: '1932', previewUrl: 'data:image/jpeg;base64,CHI1932' },
  ];

  const life = buildTripFromPerson(tree, '@I1@', false, { geocodePlace, haversineMiles, computeGeoBounds });
  assert.ok(life && life.stops.length >= 2);
  const urls = life.stops.flatMap(s => (s.photos || []).map(p => p.previewUrl));
  assert.ok(urls.length >= 2, 'Life Chapters should attach personal and family media photos across stops');
  assert.equal(new Set(urls).size, urls.length, 'Life Chapters must never repeat the same photo URL across stops');
  assert.ok(!urls.includes('data:image/jpeg;base64,DOC_SKIP'), 'Document scans must be excluded from Journey photos');
  assert.equal(life.stops[0].photos[0].previewUrl, 'data:image/jpeg;base64,CORK1860', 'Year/city matching should pair Cork 1860 photo with Birth stop');

  const maskedLife = buildTripFromPerson(tree, '@I1@', true, { geocodePlace, haversineMiles, computeGeoBounds });
  const maskedUrls = maskedLife.stops.flatMap(s => s.photos || []);
  assert.equal(maskedUrls.length, 0, 'Mask Living mode must not attach private photos to Life Chapters');
});

test('Mobile Journey Off-Screen & Overflow Regression Guards: SVG convergence label clamping, .is-trip-replay CSS, flat mobile Mercator & HUD compaction', () => {
  // 1) SVG convergence labels at extreme left/right x coordinates must stay clamped cleanly inside the 720-wide viewBox
  const edgeConvTrip = {
    id: 'edge-conv',
    title: 'Edge Convergence Test',
    mapTheme: 'atlas',
    stops: [
      { id: 'dest', title: 'Dublin, Ireland', x: 50, y: 42, mode: { emoji: '✈️', label: 'Flight' } },
      { id: 'dest2', title: 'Galway, Ireland', x: 46, y: 48, mode: { emoji: '🚗', label: 'Drive' } },
    ],
    convergenceHomes: [
      { name: 'Honolulu Branch', x: 1, y: 65, miles: 7000, mode: { emoji: '✈️' } },
      { name: 'Tokyo Branch', x: 99, y: 40, miles: 6000, mode: { emoji: '✈️' } },
    ],
  };
  const edgeSvg = buildMapSvg(edgeConvTrip, 0, true, { isMobile: true });
  const leftLabel = edgeSvg.match(/<text x="([0-9.-]+)" y="[0-9.-]+" text-anchor="(start|middle|end)"[^>]*>Honolulu Branch<\/text>/);
  const rightLabel = edgeSvg.match(/<text x="([0-9.-]+)" y="[0-9.-]+" text-anchor="(start|middle|end)"[^>]*>Tokyo Branch<\/text>/);
  assert.ok(leftLabel && rightLabel, 'Should render both edge convergence home labels');
  assert.equal(leftLabel[2], 'start', 'Left-edge convergence label must anchor start so it expands inward');
  assert.equal(rightLabel[2], 'end', 'Right-edge convergence label must anchor end so it expands inward');
  assert.ok(Number(leftLabel[1]) >= 12 && Number(rightLabel[1]) <= 708, 'Convergence label x positions must stay clamped within [12, 708]');

  // 2) Source regression guards for mobile edge safety, non-:has() fallback, flat Mercator default & Mix Photos control
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const tripSrc = fs.readFileSync(path.join(repoRoot, 'src/features/trip-replay.js'), 'utf8');
  assert.ok(tripSrc.includes("classList.add('is-trip-replay')"), 'trip-replay.js must add .is-trip-replay fallback class for mobile WebViews without :has()');
  assert.ok(tripSrc.includes('useGlobe: !isCompact'), 'trip-replay.js must default compact mobile MapLibre maps to flat Mercator (useGlobe: !isCompact)');
  assert.ok(tripSrc.includes('#trip-opt-mix-photos'), 'trip-replay.js must wire #trip-opt-mix-photos');

  const mapSrc = fs.readFileSync(path.join(repoRoot, 'src/renderers/live-map-engine.js'), 'utf8');
  assert.ok(mapSrc.includes('ensureGeoPointFramedOnStage'), 'live-map-engine.js must recenter off-edge spotlighted pins on mobile');
  assert.ok(mapSrc.includes("{ element: el, anchor: 'center' }\n        : { element: el, anchor: 'bottom'"), 'live-map-engine.js must center-anchor compact mobile way-photo pins to prevent top-edge clipping');

  const cssSrc = fs.readFileSync(path.join(repoRoot, 'styles.css'), 'utf8');
  assert.ok(cssSrc.includes('.modal-card.is-trip-replay'), 'styles.css must include .modal-card.is-trip-replay fallback selector');
  assert.ok(cssSrc.includes('.trip-mobile-opts-btn.is-open'), 'styles.css must preserve contrast on open mobile options button');
  assert.ok(!/\.modal-card\.is-trip-replay[\s\S]{0,200}width:\s*100vw/.test(cssSrc), 'Mobile Journey modal must use width: 100%, never 100vw');
  assert.ok(cssSrc.includes('@media (max-width: 420px)'), 'styles.css must include <= 420px HUD compaction so Studio Settings stays inside narrow screens');
});





