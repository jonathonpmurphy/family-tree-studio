import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGedcom } from '../src/core/gedcom-parser.js';
import { buildTripFromPerson } from '../src/core/analytics.js';
import { geocodePlace, haversineMiles, computeGeoBounds, projectLatLng } from '../src/core/geo-atlas.js';
import {
  buildKeystoneCardHtml,
  buildMapSvg,
  buildStoryCardHtml,
  hydrateTripPrivatePhotos,
  sanitizeTripForDraftSave,
} from '../src/features/trip-replay.js';

test('Private-vault Trip Replay and Life Story Journey photos use data-auth-src/data-auth-href and never emit raw /api/vaults/ URLs', async () => {
  const ged = `0 HEAD
1 GEDC
2 VERS 5.5.1
0 @I1@ INDI
1 NAME Clara /Mercer/
1 SEX F
1 BIRT
2 DATE 14 MAY 1912
2 PLAC Chicago, Illinois, USA
1 RESI
2 DATE 1945
2 PLAC Denver, Colorado, USA
1 RESI
2 DATE 1965
2 PLAC tailor
1 DEAT
2 DATE 02 NOV 1988
2 PLAC Atascadero, California, USA
1 FAMS @F1@
0 @I2@ INDI
1 NAME Arthur /Mercer/
1 SEX M
1 BIRT
2 DATE 1940
1 FAMC @F1@
0 @F1@ FAM
1 WIFE @I1@
1 CHIL @I2@
0 TRLR`;

  const tree = parseGedcom(ged, 'Private Test Vault');
  const clara = tree.individuals.get('@I1@');
  const arthur = tree.individuals.get('@I2@');
  clara.media = [
    {
      id: 'bad_pdf',
      title: 'Clara census PDF',
      url: 'https://example.com/census.pdf',
      isDocument: false,
    },
    {
      id: 'bad_drive_view',
      title: 'Drive HTML viewer link',
      url: 'https://drive.google.com/file/d/abc123456/view',
      isDocument: false,
    },
    {
      id: 'clara_1945',
      title: 'Clara in Denver 1945',
      previewUrl: '/api/vaults/private-demo/file/media/gallery/I1_denver_1945.jpg',
      isDocument: false,
    },
    {
      id: 'clara_1986',
      title: 'Clara at home 1986',
      previewUrl: '/api/vaults/private-demo/file/media/gallery/I1_home_1986.jpg',
      isDocument: false,
    },
    {
      id: 'clara_1915',
      title: 'Clara childhood Chicago 1915',
      previewUrl: '/api/vaults/private-demo/file/media/gallery/I1_chicago_1915.jpg',
      isDocument: false,
    },
  ];
  arthur.media = [
    {
      id: 'arthur_1998',
      title: 'Arthur in Chicago 1998',
      previewUrl: '/api/vaults/private-demo/file/media/gallery/I2_1998.jpg',
      isDocument: false,
    },
  ];

  const trip = buildTripFromPerson(tree, '@I1@', false, { geocodePlace, haversineMiles, computeGeoBounds, projectLatLng });
  assert.equal(trip.stops.length, 3, 'Occupation PLAC "tailor" must be skipped while Chicago, Denver, and Atascadero geocode cleanly');

  const allUrls = trip.stops.flatMap(s => (s.photos || []).map(p => p.previewUrl));
  assert.ok(!allUrls.some(u => /\.pdf|drive\.google\.com\/file\/d/i.test(u)), 'Non-image URLs must never attach to Life Story Journey stops');
  assert.equal(trip.stops[0].photos[0].previewUrl, '/api/vaults/private-demo/file/media/gallery/I1_chicago_1915.jpg', '1912 Chicago stop should prefer Clara 1915 Chicago photo over post-death relative photo');
  assert.equal(trip.stops[1].photos[0].previewUrl, '/api/vaults/private-demo/file/media/gallery/I1_denver_1945.jpg', '1945 Denver stop should match Clara 1945 Denver photo');
  assert.equal(trip.stops[2].photos[0].previewUrl, '/api/vaults/private-demo/file/media/gallery/I1_home_1986.jpg', '1988 stop should match Clara 1986 photo');

  trip.keystonePhoto = {
    id: 'kp_private',
    caption: 'Clara Portrait',
    previewUrl: '/api/vaults/private-demo/file/media/gallery/I1_keystone.jpg',
  };

  // Before hydration: ZERO raw /api/vaults/ URLs in src="" or href=""
  const kpHtml = buildKeystoneCardHtml(trip);
  const svgHtml = buildMapSvg(trip, 0, false, { photoDensity: 'all', photosPerStop: 3 });
  const storyHtml = buildStoryCardHtml(trip.stops[0], trip, 0, { photosPerStop: 3 });

  for (const html of [kpHtml, svgHtml, storyHtml]) {
    assert.doesNotMatch(html, /(?:^|\s)(?:src|href)="\/api\/vaults\//, 'Must never emit unauthenticated /api/vaults/ URLs in src or href');
  }
  assert.match(kpHtml, /data-auth-src="\/api\/vaults\/private-demo\/file\/media\/gallery\/I1_keystone\.jpg"/);
  assert.match(svgHtml, /data-auth-href="\/api\/vaults\/private-demo\/file\/media\/gallery\/I1_chicago_1915\.jpg"/);
  assert.match(storyHtml, /data-auth-src="\/api\/vaults\/private-demo\/file\/media\/gallery\/I1_chicago_1915\.jpg"/);

  // Hydrate into blob: URLs via authenticated resolver
  const resolvedCount = await hydrateTripPrivatePhotos(trip, async (raw) => `blob:https://studio.test/${raw.split('/').pop()}`);
  assert.equal(resolvedCount, 4);
  assert.equal(trip.keystonePhoto.previewUrl, 'blob:https://studio.test/I1_keystone.jpg');
  assert.equal(trip.stops[0].photos[0].previewUrl, 'blob:https://studio.test/I1_chicago_1915.jpg');

  const hydratedSvg = buildMapSvg(trip, 0, false, { photoDensity: 'all', photosPerStop: 3 });
  assert.match(hydratedSvg, /href="blob:https:\/\/studio\.test\/I1_chicago_1915\.jpg"/);

  // Draft save sanitizer must restore raw vault paths and strip ephemeral blob: URLs
  const draft = sanitizeTripForDraftSave(trip);
  assert.equal(draft.keystonePhoto.previewUrl, '/api/vaults/private-demo/file/media/gallery/I1_keystone.jpg');
  assert.equal(draft.stops[0].photos[0].previewUrl, '/api/vaults/private-demo/file/media/gallery/I1_chicago_1915.jpg');
  assert.equal(draft.stops[0].photos[0]._rawVaultUrl, undefined);
});

test('geo-atlas resolves multilingual European aliases and newly added ancestral towns', () => {
  assert.ok(geocodePlace('Repelen'), 'Repelen, Germany should geocode');
  assert.ok(geocodePlace('Saarhölzbach, Saarland, Allemagne'), 'French country alias Allemagne should geocode');
  assert.ok(geocodePlace('Brookville, Pennsylvania, USA'), 'Brookville, PA should geocode');
  assert.ok(geocodePlace('Unity Village, Missouri'), 'Unity Village, MO should geocode');
  assert.ok(geocodePlace('Atascadero, California'), 'Atascadero, CA should geocode');
  assert.ok(geocodePlace('Malta'), 'Malta should geocode');
  assert.ok(geocodePlace('Hungary'), 'Hungary should geocode');
  assert.ok(geocodePlace('Russia'), 'Russia should geocode');
});

test('CloudBridgeClient.getAuthFetcher retries concurrent 401s even when token refresher updates session synchronously', async () => {
  const { CloudBridgeClient } = await import('../src/providers/cloud-bridge-client.js');
  const client = new CloudBridgeClient();
  client.setBridgeUrl('https://studio.test');
  client.setSession('expired-tok-1');

  let refreshCalls = 0;
  client.setTokenRefresher(async () => {
    refreshCalls++;
    await new Promise(r => setTimeout(r, 10));
    const fresh = 'fresh-tok-2';
    // Mimics notifyFirebaseListeners() updating bridgeClient.setSession() BEFORE returning!
    client.setSession(fresh);
    return fresh;
  });

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (_url, opts = {}) => {
    const auth = opts?.headers?.Authorization || '';
    if (auth === 'Bearer fresh-tok-2') {
      return { ok: true, status: 200, text: async () => 'ok' };
    }
    return { ok: false, status: 401, text: async () => 'expired' };
  };

  try {
    const fetcher = client.getAuthFetcher();
    const [r1, r2, r3] = await Promise.all([
      fetcher('https://studio.test/api/vaults/a/file/tree.manifest.json'),
      fetcher('https://studio.test/api/vaults/a/file/tree.ged'),
      fetcher('https://studio.test/api/vaults/a/file/media/gallery/p1.jpg'),
    ]);
    assert.equal(r1.status, 200, 'First request must retry and succeed with fresh token');
    assert.equal(r2.status, 200, 'Second concurrent request must also retry and succeed');
    assert.equal(r3.status, 200, 'Third concurrent request must also retry and succeed');
    assert.equal(refreshCalls, 1, 'Concurrent 401s must coalesce into a single Firebase token refresh');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('buildTripFromPerson deprioritizes unknown/unidentified photos when a named family photo is available', () => {
  const ged = `0 HEAD
1 GEDC
2 VERS 5.5.1
0 @I1@ INDI
1 NAME Henry /Alden/
1 SEX M
1 BIRT
2 DATE 10 JUN 1960
2 PLAC Boston, Massachusetts, USA
1 RESI
2 DATE 2002
2 PLAC Orlando, Florida, USA
0 TRLR`;
  const tree = parseGedcom(ged, 'Unknown Photo Test');
  const henry = tree.individuals.get('@I1@');
  henry.media = [
    {
      id: 'bos_1',
      title: 'Henry in Boston 1962',
      previewUrl: 'media/gallery/boston_1962.jpg',
      isDocument: false,
    },
    {
      id: 'unk_1',
      title: 'unknown in marching band Fall 2002',
      previewUrl: 'media/gallery/unknown_2002.jpg',
      isDocument: false,
    },
    {
      id: 'fam_1',
      title: 'Henry & family in Orlando 2003',
      previewUrl: 'media/gallery/orlando_2003.jpg',
      isDocument: false,
    },
  ];
  const trip = buildTripFromPerson(tree, '@I1@', false, { geocodePlace, haversineMiles, computeGeoBounds, projectLatLng });
  const orlandoStop = trip.stops.find(s => /Orlando/i.test(s.title));
  assert.ok(orlandoStop, 'Orlando stop should exist');
  assert.equal(orlandoStop.photos[0].previewUrl, 'media/gallery/orlando_2003.jpg', 'Identified family photo must beat unidentified photo even with exact year match');
  assert.ok(!trip.stops.some(s => (s.photos || []).some(p => p.previewUrl.includes('unknown_2002'))), 'Unidentified photos must be excluded from Life Story Journeys');
});

test('formatFirebaseSignInError maps popup-blocked and popup-closed codes to plain guidance', async () => {
  const { formatFirebaseSignInError } = await import('../src/integrations/google-workspace.js');
  const blocked = formatFirebaseSignInError({ code: 'auth/popup-blocked', message: 'Firebase: Error (auth/popup-blocked).' });
  assert.match(blocked, /blocked the Google sign-in window/i);
  assert.doesNotMatch(blocked, /Firebase: Error/i);

  const closed = formatFirebaseSignInError({ code: 'auth/popup-closed-by-user', message: 'Firebase: Error (auth/popup-closed-by-user).' });
  assert.match(closed, /closed before finishing/i);
});

