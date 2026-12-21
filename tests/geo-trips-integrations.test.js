import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseGedcom } from '../src/core/gedcom-parser.js';
import { renderChart } from '../src/renderers/chart-renderer.js';
import { parseStudioShareUrl } from '../src/core/share-link.js';
import {
  geocodePlace,
  haversineMiles,
  computeGeoBounds,
  buildTripFromExifPhotos,
  buildTripFromIcsCalendar,
  buildTripFromItineraryText,
  buildConvergenceHomesFromEvent,
} from '../src/core/geo-atlas.js';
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

test('5th View: renderChart(view="map") renders real-world Migration Atlas AND Shire Atlas with clickable pins', () => {
  const realTree = parseGedcom(REAL_WORLD_GED, 'sullivan.ged');
  const atlas = renderChart(realTree, '@I3@', { view: 'map', generations: 4, theme: 'parchment' });
  assert.ok(atlas.svg.includes('<polygon points='), 'World landmass SVG polygons should render');
  assert.ok(atlas.svg.includes('data-person-id="@I1@"'));
  assert.ok(atlas.svg.includes('data-person-id="@I3@"'));
  assert.equal(atlas.preferFit, true);

  const shireGed = fs.readFileSync(path.join(ROOT, 'vaults/shire-demo/tree.ged'), 'utf8');
  const shireTree = parseGedcom(shireGed, 'shire.ged');
  const shireMap = renderChart(shireTree, shireTree.defaultRootId, { view: 'map', generations: 4, theme: 'shire' });
  assert.ok(shireMap.svg.includes('The Shire'));
  assert.ok(shireMap.svg.includes('data-person-id='));
  assert.equal(parseStudioShareUrl('?view=map&root=@I1@').view, 'map');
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
