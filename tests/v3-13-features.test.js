import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { parseGedcom } from '../src/core/gedcom-parser.js';
import { extractSubtreeVaultBundle, previewSubtreeExtraction } from '../src/core/subtree-extractor.js';
import { resolvePortraitPermission, isDescendantOf } from '../src/core/portrait-policy.js';
import {
  geocodePlace,
  buildTripFromEmailText,
  buildTripFromGoogleMapsInput,
} from '../src/core/geo-atlas.js';
import { buildTripFromPerson } from '../src/core/analytics.js';
import { renderMiddleEarthAtlasSvg } from '../src/renderers/middle-earth-atlas.js';
import { VaultRegistry } from '../src/providers/vault-registry.js';
import { createBridgeHandler } from '../backend/bridge-app.mjs';
import { createMemoryStore } from '../backend/firestore-store.mjs';
import { buildPrPlanFromDraft } from '../backend/github-client.mjs';

const TWO_SIDES_GED = `0 HEAD
1 GEDC
2 VERS 5.5.1
0 @I1@ INDI
1 NAME Mom /OConnor/
1 SEX F
1 BIRT
2 DATE 1962
2 PLAC Chicago, Illinois, USA
1 FAMC @F_MOM_PARENTS@
1 FAMS @F_NUCLEAR@
0 @I2@ INDI
1 NAME Dad /Sullivan/
1 SEX M
1 BIRT
2 DATE 1960
2 PLAC Boston, Massachusetts, USA
1 FAMC @F_DAD_PARENTS@
1 FAMS @F_NUCLEAR@
0 @I3@ INDI
1 NAME Child /Sullivan/
1 SEX M
1 BIRT
2 DATE 1990
2 PLAC Denver, Colorado, USA
1 RESI
2 DATE 2012-2017
2 PLAC Aurora, Colorado, USA
1 RESI
2 DATE 2022
2 PLAC Denver, Colorado, USA
1 FAMC @F_NUCLEAR@
1 FAMS @F_CHILD@
0 @I4@ INDI
1 NAME Grandchild /Sullivan/
1 SEX F
1 BIRT
2 DATE 2021
2 PLAC Denver, Colorado, USA
1 FAMC @F_CHILD@
0 @I5@ INDI
1 NAME Maternal Grandpa /OConnor/
1 SEX M
1 BIRT
2 DATE 1935
1 FAMS @F_MOM_PARENTS@
0 @I6@ INDI
1 NAME Maternal Aunt /OConnor/
1 SEX F
1 BIRT
2 DATE 1965
1 FAMC @F_MOM_PARENTS@
0 @I7@ INDI
1 NAME Paternal Grandpa /Sullivan/
1 SEX M
1 BIRT
2 DATE 1932
1 FAMS @F_DAD_PARENTS@
0 @I8@ INDI
1 NAME Paternal Uncle /Sullivan/
1 SEX M
1 BIRT
2 DATE 1958
1 FAMC @F_DAD_PARENTS@
0 @F_MOM_PARENTS@ FAM
1 HUSB @I5@
1 CHIL @I1@
1 CHIL @I6@
0 @F_DAD_PARENTS@ FAM
1 HUSB @I7@
1 CHIL @I2@
1 CHIL @I8@
0 @F_NUCLEAR@ FAM
1 HUSB @I2@
1 WIFE @I1@
1 CHIL @I3@
0 @F_CHILD@ FAM
1 HUSB @I3@
1 CHIL @I4@
0 TRLR`;

test('Subtree extractor carves Mom’s isolated lineage without Dad’s extended tree, leaves zero dangling GEDCOM pointers, and auto-bridges in VaultRegistry', () => {
  const tree = parseGedcom(TWO_SIDES_GED, 'combined.ged');
  tree.individuals.get('@I1@').photoDataUrl = 'data:image/jpeg;base64,MOM_JPG';
  tree.individuals.get('@I1@').stories = [{ id: 's1', title: 'Mom Story', body: 'Her roots.' }];
  tree.individuals.get('@I7@').stories = [{ id: 's_dad_gp', title: 'Paternal Grandpa Secret', body: 'Should never leak!' }];
  tree.individuals.get('@I3@').pets = [{ id: 'pet1', name: 'Scout', species: 'Dog', owners: ['@I3@'] }];

  const preview = previewSubtreeExtraction(tree, '@I1@', {
    mode: 'own_lineage',
    includeAncestorSiblings: true,
    includeCoParentsAsStubs: true,
  });
  assert.equal(preview.people, 6, 'Keeps Mom, Maternal Grandpa, Maternal Aunt, Child, Grandchild, plus Dad as leaf stub');
  assert.equal(preview.excludedPeople, 2, 'Excludes Paternal Grandpa and Paternal Uncle');
  assert.equal(preview.stubs, 1);

  const bundle = extractSubtreeVaultBundle(tree, '@I1@', {
    mode: 'own_lineage',
    includeAncestorSiblings: true,
    includeCoParentsAsStubs: true,
    title: 'OConnor Family Archive',
    vaultId: 'oconnor-family-archive',
    sourceVaultId: 'sullivan-family-archive',
    admins: ['mom@example.com'],
    invites: [{ email: 'child@example.com', role: 'contributor' }],
  });

  // Re-parse emitted GEDCOM and assert zero dangling pointers & clean isolation
  const carved = parseGedcom(bundle.gedcom, 'tree.ged');
  assert.equal(carved.individuals.has('@I1@'), true);
  assert.equal(carved.individuals.has('@I5@'), true, 'Maternal Grandpa kept');
  assert.equal(carved.individuals.has('@I6@'), true, 'Maternal Aunt kept');
  assert.equal(carved.individuals.has('@I3@'), true, 'Child kept');
  assert.equal(carved.individuals.has('@I4@'), true, 'Grandchild kept');
  assert.equal(carved.individuals.has('@I2@'), true, 'Dad kept as leaf co-parent stub');
  assert.equal(carved.individuals.has('@I7@'), false, 'Paternal Grandpa MUST be excluded');
  assert.equal(carved.individuals.has('@I8@'), false, 'Paternal Uncle MUST be excluded');

  // Verify zero dangling family/individual references
  for (const ind of carved.individuals.values()) {
    for (const fid of ind.famc) assert.ok(carved.families.has(fid), `No dangling FAMC ${fid}`);
    for (const fid of ind.fams) assert.ok(carved.families.has(fid), `No dangling FAMS ${fid}`);
  }
  for (const fam of carved.families.values()) {
    if (fam.husb) assert.ok(carved.individuals.has(fam.husb), `No dangling HUSB ${fam.husb}`);
    if (fam.wife) assert.ok(carved.individuals.has(fam.wife), `No dangling WIFE ${fam.wife}`);
    for (const cid of fam.children) assert.ok(carved.individuals.has(cid), `No dangling CHIL ${cid}`);
  }

  // Verify repoFiles have zero leaked paternal stories
  const storiesFile = bundle.repoFiles.find(f => f.path.includes('stories/'));
  assert.ok(storiesFile, 'Kept Mom story included');
  assert.equal(storiesFile.contentUtf8.includes('Paternal Grandpa Secret'), false, 'Excluded relative story must not leak');
  assert.ok(bundle.repoFiles.some(f => f.path === 'tree.manifest.json'));
  assert.ok(bundle.repoFiles.some(f => f.path === 'media/portraits-bundle.json'));
  assert.equal(bundle.suggestedBridge.left, 'sullivan-family-archive:@I1@');
  assert.equal(bundle.suggestedBridge.right, 'oconnor-family-archive:@I1@');

  // Verify immediate_seed mode starts cleanly with Mom + immediate family only
  const seedBundle = extractSubtreeVaultBundle(tree, '@I1@', { mode: 'immediate_seed' });
  const carvedSeed = parseGedcom(seedBundle.gedcom, 'seed.ged');
  assert.equal(carvedSeed.individuals.has('@I4@'), false, 'immediate_seed omits grandchildren');
  assert.equal(carvedSeed.individuals.has('@I1@'), true);

  // Verify VaultRegistry.addBranchedVault registers vault & auto-bridge for federation
  const reg = new VaultRegistry();
  reg.addLocalGedcom(TWO_SIDES_GED, 'sullivan.ged');
  const sourceId = reg.getActive().id;
  bundle.suggestedBridge.left = `${sourceId}:@I1@`;
  const added = reg.addBranchedVault(bundle, { activate: false, autoBridge: true });
  assert.equal(added.id, 'oconnor-family-archive');
  assert.equal(reg.getBridges().length, 1);
});

test('Portrait ownership policy enforces Admin direct, Contributor self & descendants suggest, unlinked prompt, and Viewer read-only', () => {
  const tree = parseGedcom(TWO_SIDES_GED, 'combined.ged');

  assert.equal(isDescendantOf(tree, '@I1@', '@I3@'), true, 'Child is descendant of Mom');
  assert.equal(isDescendantOf(tree, '@I1@', '@I4@'), true, 'Grandchild is descendant of Mom');
  assert.equal(isDescendantOf(tree, '@I1@', '@I5@'), false, 'Parent is NOT descendant');
  assert.equal(isDescendantOf(tree, '@I1@', '@I6@'), false, 'Sibling is NOT descendant');
  assert.equal(isDescendantOf(tree, '@I1@', '@I1@'), false, 'Self is not own descendant');

  assert.equal(resolvePortraitPermission(tree, '@I7@', { role: 'admin', selfPersonId: '@I3@' }).mode, 'direct');
  assert.equal(resolvePortraitPermission(tree, '@I7@', { role: 'local', selfPersonId: null }).mode, 'direct');

  const selfPerm = resolvePortraitPermission(tree, '@I1@', { role: 'contributor', selfPersonId: '@I1@' });
  assert.equal(selfPerm.mode, 'suggest');
  assert.equal(selfPerm.isSelf, true);

  const childPerm = resolvePortraitPermission(tree, '@I3@', { role: 'contributor', selfPersonId: '@I1@' });
  assert.equal(childPerm.mode, 'suggest');
  assert.equal(childPerm.isDescendant, true);

  const grandPerm = resolvePortraitPermission(tree, '@I4@', { role: 'contributor', selfPersonId: '@I1@' });
  assert.equal(grandPerm.mode, 'suggest');
  assert.equal(grandPerm.isDescendant, true);

  const siblingPerm = resolvePortraitPermission(tree, '@I6@', { role: 'contributor', selfPersonId: '@I1@' });
  assert.equal(siblingPerm.mode, 'view_only');

  const unlinkedPerm = resolvePortraitPermission(tree, '@I1@', { role: 'contributor', selfPersonId: null });
  assert.equal(unlinkedPerm.mode, 'needs_identity');

  const viewerPerm = resolvePortraitPermission(tree, '@I1@', { role: 'viewer', selfPersonId: '@I1@' });
  assert.equal(viewerPerm.mode, 'view_only');
});

test('Backend API supports POST /api/vaults/create, Admin-only POST /api/vaults/:id/direct-portrait, and role-preserving member personId updates', async () => {
  const createdRepos = [];
  const committedFiles = [];
  const fileMap = new Map([
    ['tree.manifest.json', Buffer.from(JSON.stringify({ schemaVersion: '3.0', files: { portraits: {}, portraitBundle: 'media/portraits-bundle.json' } }))],
    ['media/portraits-bundle.json', Buffer.from('{}')],
  ]);

  const mockGitHub = {
    async getCapabilities() { return { tokenConfigured: true, canCreatePrivateRepos: true, login: 'family-bot' }; },
    async createPrivateRepo({ name, description }) {
      createdRepos.push({ name, description });
      return { fullName: `family-bot/${name}`, htmlUrl: `https://github.com/family-bot/${name}`, defaultBranch: 'main' };
    },
    async getRawFile(repo, filePath) {
      if (fileMap.has(filePath)) return { buffer: fileMap.get(filePath), contentType: 'application/json' };
      const err = new Error('Not found');
      err.status = 404;
      throw err;
    },
    async putFile(repo, branch, filePath, { contentUtf8, contentBase64, message }) {
      const buf = contentBase64 ? Buffer.from(contentBase64, 'base64') : Buffer.from(contentUtf8 || '', 'utf8');
      fileMap.set(filePath, buf);
      committedFiles.push({ repo, branch, filePath, message });
      return { commit: { sha: `sha_${committedFiles.length}` } };
    },
  };

  const store = createMemoryStore([
    {
      vaultId: 'demo-private',
      title: 'Existing Family Vault',
      repo: 'family-bot/existing-vault',
      members: [
        { email: 'admin@example.com', role: 'admin', personId: '@I1@', status: 'active' },
        { email: 'contrib@example.com', role: 'contributor', personId: '@I3@', status: 'active' },
      ],
    },
  ]);

  const handler = createBridgeHandler({
    store,
    github: mockGitHub,
    verifyToken: async (tok) => {
      if (tok === 'tok-admin') return { email: 'admin@example.com', name: 'Vault Admin' };
      if (tok === 'tok-contrib') return { email: 'contrib@example.com', name: 'Family Contrib' };
      throw new Error('Bad token');
    },
  });

  const server = http.createServer(handler);
  await new Promise(res => server.listen(0, '127.0.0.1', res));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Non-admin gets 403 on direct-portrait
    const contribPortrait = await fetch(`${baseUrl}/api/vaults/demo-private/direct-portrait`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-contrib', 'Content-Type': 'application/json' },
      body: JSON.stringify({ personId: '@I3@', dataUrl: 'data:image/jpeg;base64,/9j/4AAQ' }),
    });
    assert.equal(contribPortrait.status, 403, 'Non-admin must be blocked from direct-portrait');

    // 2. Admin can directly update any portrait on main + updates portraits-bundle.json & tree.manifest.json
    const adminPortrait = await fetch(`${baseUrl}/api/vaults/demo-private/direct-portrait`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ personId: '@I3@', dataUrl: 'data:image/jpeg;base64,/9j/4AAQ' }),
    });
    assert.equal(adminPortrait.status, 200);
    const adminPortraitJson = await adminPortrait.json();
    assert.equal(adminPortraitJson.ok, true);
    assert.equal(adminPortraitJson.path, 'media/portraits/I3.jpg');
    assert.ok(committedFiles.some(c => c.filePath === 'media/portraits/I3.jpg' && c.branch === 'main'));
    assert.ok(committedFiles.some(c => c.filePath === 'media/portraits-bundle.json' && c.branch === 'main'));
    assert.ok(committedFiles.some(c => c.filePath === 'tree.manifest.json' && c.branch === 'main'));

    // 3. Updating member personId without role preserves contributor role
    await store.upsertMember('demo-private', { email: 'contrib@example.com', personId: '@I4@' });
    const updatedMember = await store.getMembership('demo-private', 'contrib@example.com');
    assert.equal(updatedMember.role, 'contributor', 'Updating only personId must not overwrite role');
    assert.equal(updatedMember.personId, '@I4@');

    // 4. POST /api/vaults/create creates private GitHub repo, seeds files, and registers members
    const createRes = await fetch(`${baseUrl}/api/vaults/create`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vaultId: 'moms-side-archive',
        title: 'Mom Side Archive',
        admins: ['mom@example.com'],
        invites: [{ email: 'contrib@example.com', role: 'contributor' }],
        repoFiles: [
          { path: 'tree.ged', contentUtf8: '0 HEAD\n0 TRLR\n' },
          { path: 'tree.manifest.json', contentUtf8: '{"schemaVersion":"3.0"}' },
        ],
      }),
    });
    assert.equal(createRes.status, 201);
    const createJson = await createRes.json();
    assert.equal(createJson.ok, true);
    assert.equal(createJson.repo, 'family-bot/moms-side-archive');
    assert.equal(createJson.committedFiles, 2);
    assert.equal(createdRepos.length, 1);

    // Creator & specified admin are both registered as active admins in store
    const newVault = await store.getVault('moms-side-archive');
    assert.ok(newVault);
    assert.equal((await store.getMembership('moms-side-archive', 'admin@example.com'))?.role, 'admin');
    assert.equal((await store.getMembership('moms-side-archive', 'mom@example.com'))?.role, 'admin');
    assert.equal((await store.getMembership('moms-side-archive', 'contrib@example.com'))?.role, 'contributor');
  } finally {
    server.close();
  }
});

test('Aurora CO geocodes accurately (not Colorado Springs), Life Chapters suppress transport modes, and Travel Email + Google Maps importers build rich trips', () => {
  const auroraCo = geocodePlace('Aurora, Colorado, USA');
  assert.equal(auroraCo.label, 'Aurora, CO');
  assert.ok(auroraCo.lat > 39.65 && auroraCo.lat < 39.85, 'Aurora CO latitude must sit in Denver metro, not Colorado centroid');
  const auroraIl = geocodePlace('Aurora, Illinois, USA');
  assert.equal(auroraIl.label, 'Aurora, IL');

  const tree = parseGedcom(TWO_SIDES_GED, 'combined.ged');
  const lifeTrip = buildTripFromPerson(tree, '@I3@', false, { geocodePlace });
  assert.ok(lifeTrip, 'Life Chapters trip generated');
  assert.equal(lifeTrip.kind, 'life_journey');
  assert.equal(lifeTrip.showTransport, false, 'Auto Life Chapters should not force transport modes');
  assert.match(lifeTrip.title, /^Life Chapters of /);
  const auroraStop = lifeTrip.stops.find(s => /Aurora/i.test(s.title));
  assert.ok(auroraStop, 'Aurora, CO stop preserved accurately');
  assert.ok(auroraStop.lat > 39.65 && auroraStop.lat < 39.85, 'Aurora stop sits in Denver metro, not Colorado Springs');

  const emailTrip = buildTripFromEmailText(
    'United Airlines Confirmation #ABC123\nJun 14, 2025: DEN -> MCO\nJun 21, 2025: MCO -> DEN',
    { title: 'Florida Family Trip', participantIds: ['@I3@', '@I4@'] }
  );
  assert.ok(emailTrip && emailTrip.stops.length >= 2);
  assert.equal(emailTrip.kind, 'trip');
  assert.equal(emailTrip.showTransport, true);
  assert.deepEqual(emailTrip.participants, ['@I3@', '@I4@']);
  assert.equal(emailTrip.stops[0].title, 'Denver, CO');
  assert.equal(emailTrip.stops[1].title, 'Orlando, FL');
  assert.equal(emailTrip.stops[1].mode.id, 'flight');

  const mapsUrlTrip = buildTripFromGoogleMapsInput(
    'https://www.google.com/maps/dir/Denver,+CO/Salt+Lake+City,+UT/Seattle,+WA/@43.5,-112.0,5z',
    { title: 'Pacific Northwest Road Trip' }
  );
  assert.ok(mapsUrlTrip && mapsUrlTrip.stops.length === 3);
  assert.equal(mapsUrlTrip.stops[0].title, 'Denver, CO');
  assert.equal(mapsUrlTrip.stops[1].title, 'Salt Lake City, UT');
  assert.equal(mapsUrlTrip.stops[2].title, 'Seattle, WA');

  const timelineJson = JSON.stringify({
    semanticSegments: [
      { startTime: '2025-07-01T14:00:00Z', visit: { topCandidate: { placeLocation: { latLng: '39.7392°, -104.9903°' }, name: 'Denver Union Station' } } },
      { startTime: '2025-07-04T16:00:00Z', visit: { topCandidate: { placeLocation: { latLng: '41.8781°, -87.6298°' }, name: 'Chicago Lakefront' } } },
    ],
  });
  const timelineTrip = buildTripFromGoogleMapsInput(timelineJson, { title: 'July 4th Trip' });
  assert.ok(timelineTrip && timelineTrip.stops.length === 2);
  assert.equal(timelineTrip.stops[0].title, 'Denver Union Station');
  assert.equal(timelineTrip.stops[1].title, 'Chicago Lakefront');
});

test('Upgraded Tolkien Middle-earth Atlas renders illustrated cartography & Pet PR plan commits pet photos cleanly to media/pets/', () => {
  const svg = renderMiddleEarthAtlasSvg(1120, 620, { isDark: false, rx: 12 });
  assert.match(svg, /THE SHIRE/);
  assert.match(svg, /Misty Mountains/);
  assert.match(svg, /EREBOR/);
  assert.match(svg, /MIRKWOOD/);
  assert.match(svg, /BELEGAER/);
  assert.match(svg, /Great East Road/);

  const plan = buildPrPlanFromDraft({
    pets: [{
      id: 'pet_barnaby',
      name: 'Barnaby',
      species: 'Dog',
      owners: ['@I3@'],
      photoDataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
    }],
  }, { name: 'Claire', email: 'claire@example.com' });

  const photoCommit = plan.commits.find(c => c.path.startsWith('media/pets/barnaby-') && c.path.endsWith('.jpg'));
  const petJsonCommit = plan.commits.find(c => c.kind === 'pets');
  assert.ok(photoCommit, 'Pet photo must be committed to media/pets/');
  assert.ok(petJsonCommit);
  const parsedPets = JSON.parse(petJsonCommit.contentUtf8);
  assert.equal(parsedPets[0].photoPath, photoCommit.path);
  assert.equal(parsedPets[0].photoDataUrl, undefined, 'Must strip bulky base64 from pets JSON sidecar');
});

test('Private media proxy returns real image/PDF MIME types despite GitHub vnd.github.raw+json header, and CloudBridgeClient auto-refreshes expired 401 tokens', async () => {
  const { createGitHubClient } = await import('../backend/github-client.mjs');
  const { CloudBridgeClient } = await import('../src/providers/cloud-bridge-client.js');

  const fakeGhFetch = async () => ({
    ok: true,
    status: 200,
    headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/vnd.github.raw+json; charset=utf-8' : null) },
    arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer,
  });

  const gh = createGitHubClient({ token: 'ghp_test', fetcher: fakeGhFetch });
  const jpg = await gh.getRawFile('org/repo', 'media/gallery/I1_abc.jpg', 'main');
  assert.equal(jpg.contentType, 'image/jpeg', 'JPEG must return image/jpeg, never application/vnd.github.raw+json');
  const png = await gh.getRawFile('org/repo', 'media/gallery/I1_abc.png', 'main');
  assert.equal(png.contentType, 'image/png');
  const pdf = await gh.getRawFile('org/repo', 'media/documents/paper.pdf', 'main');
  assert.equal(pdf.contentType, 'application/pdf');
  const svg = await gh.getRawFile('org/repo', 'media/favicon.svg', 'main');
  assert.equal(svg.contentType, 'image/svg+xml');

  // Verify CloudBridgeClient refreshes token on 401 and retries once
  const origFetch = globalThis.fetch;
  const seenAuth = [];
  globalThis.fetch = async (url, opts) => {
    seenAuth.push(opts?.headers?.Authorization || '');
    if (seenAuth.length === 1) return { ok: false, status: 401 };
    return { ok: true, status: 200 };
  };
  try {
    const client = new CloudBridgeClient();
    client.setSession('expired-tok');
    client.setTokenRefresher(async () => 'fresh-tok');
    const res = await client.getAuthFetcher()('https://example.org/api/vaults/v1/file/media/gallery/a.jpg');
    assert.equal(res.status, 200);
    assert.deepEqual(seenAuth, ['Bearer expired-tok', 'Bearer fresh-tok']);
    assert.equal(client.idToken, 'fresh-tok');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Film/TV/IMDb media credit helpers detect platform badges, deduplicate multi-links, and export cleanly to GEDCOM', async () => {
  const { isMediaCreditKind, formatWorkLinkBadge, getWorkLinks, buildImdbSearchUrl } = await import('../src/integrations/family-utilities.js');
  const { compileMergedGedcom } = await import('../src/core/gedcom-compiler.js');

  assert.equal(isMediaCreditKind('Film / TV Credit'), true);
  assert.equal(isMediaCreditKind('Documentary / Broadcast'), true);
  assert.equal(isMediaCreditKind('Stage / Music / Comedy'), true);
  assert.equal(isMediaCreditKind('Defensive Publication'), false);
  assert.equal(isMediaCreditKind('Award'), false);

  assert.equal(buildImdbSearchUrl('Bilbo Baggins'), 'https://www.imdb.com/find/?q=Bilbo%20Baggins&s=nm');
  assert.equal(formatWorkLinkBadge('https://www.imdb.com/name/nm0000001/').icon, '🎬');
  assert.equal(formatWorkLinkBadge('https://www.imdb.com/name/nm0000001/').label, 'IMDb');
  assert.equal(formatWorkLinkBadge('https://www.rottentomatoes.com/m/hobbit_tale').icon, '🍅');
  assert.equal(formatWorkLinkBadge('https://tv.apple.com/us/movie/shire/123').label, 'Apple TV');
  assert.equal(formatWorkLinkBadge('https://www.primevideo.com/detail/ABC').label, 'Prime Video');
  assert.equal(formatWorkLinkBadge('javascript:alert(1)'), null, 'Unsafe URL schemes must be rejected');

  const sampleWork = {
    id: 'w-film-1',
    kind: 'Film / TV Credit',
    title: 'There and Back Again (Documentary)',
    venue: 'Shire Pictures',
    year: '2014',
    role: 'Director & Producer',
    url: 'https://www.imdb.com/title/tt0000001/',
    links: [
      { label: 'IMDb', url: 'https://www.imdb.com/title/tt0000001/' },
      { label: 'Rotten Tomatoes', url: 'https://www.rottentomatoes.com/m/there_and_back' },
      { label: 'Watch Trailer', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    ],
    detail: 'Documentary following a Baggins expedition across Middle-earth.',
  };

  const badges = getWorkLinks(sampleWork);
  assert.equal(badges.length, 3, 'Duplicate primary IMDb URL should be deduplicated');
  assert.deepEqual(badges.map(b => b.label), ['IMDb', 'Rotten Tomatoes', 'Watch Trailer']);

  const tree = parseGedcom(TWO_SIDES_GED, 'media-test.ged');
  const person = tree.individuals.get('@I1@');
  person.works = [sampleWork];
  const gedOut = compileMergedGedcom(tree);
  assert.ok(gedOut.includes('Film / TV Credit'), 'Compiled GEDCOM includes Film / TV Credit heading');
  assert.ok(gedOut.includes('https://www.imdb.com/title/tt0000001/'), 'Compiled GEDCOM includes primary IMDb URL');
  assert.ok(gedOut.includes('Rotten Tomatoes: https://www.rottentomatoes.com/m/there_and_back'), 'Compiled GEDCOM exports secondary links');
});

test('Security audit: private vaults block unauthenticated users, non-allowlisted sign-ins, cross-tenant repo aliasing, and capabilities leakage', async () => {
  const committed = [];
  const mockGitHub = {
    hasToken: true,
    async getCapabilities() { return { hasToken: true, canCreateRepo: true, ownerLogin: 'vault-owner' }; },
    async getRawFile() { return { buffer: Buffer.from('0 HEAD\n0 TRLR\n'), contentType: 'text/plain' }; },
    async putFile(repo, branch, filePath) { committed.push({ repo, branch, filePath }); return { commit: { sha: 'abc' } }; },
    async createPrivateRepo({ name }) { return { fullName: `vault-owner/${name}`, htmlUrl: `https://github.com/vault-owner/${name}`, defaultBranch: 'main' }; },
  };
  const store = createMemoryStore([
    {
      vaultId: 'private-family',
      title: 'Private Family Vault',
      repo: 'vault-owner/private-family-repo',
      members: [
        { email: 'admin@example.com', role: 'admin', status: 'active' },
        { email: 'member@example.com', role: 'viewer', status: 'active' },
      ],
    },
  ]);

  const handler = createBridgeHandler({
    store,
    github: mockGitHub,
    verifyToken: async (tok) => {
      if (tok === 'admin-tok') return { email: 'admin@example.com', name: 'Admin' };
      if (tok === 'viewer-tok') return { email: 'member@example.com', name: 'Viewer' };
      if (tok === 'stranger-tok') return { email: 'stranger@example.com', name: 'Stranger' };
      throw new Error('Invalid token');
    },
  });

  const call = async (method, url, token = '', body = null, extraHeaders = {}) => {
    const chunks = body ? [Buffer.from(JSON.stringify(body), 'utf8')] : [];
    const req = {
      method,
      url,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...extraHeaders },
      async *[Symbol.asyncIterator]() { for (const c of chunks) yield c; },
    };
    let status = 0;
    let payload = '';
    const res = {
      writeHead(s) { status = s; },
      end(b = '') { payload = Buffer.isBuffer(b) ? b.toString('utf8') : String(b); },
    };
    await handler(req, res);
    return { status, json: payload.startsWith('{') ? JSON.parse(payload) : payload };
  };

  // 1. Unauthenticated requests blocked on all private routes
  assert.equal((await call('GET', '/api/vaults/private-family/file/tree.ged')).status, 401);
  assert.equal((await call('GET', '/api/vaults/private-family/members')).status, 401);
  assert.equal((await call('POST', '/api/vaults/create', '', { vaultId: 'x', repoFiles: [{ path: 'a', contentUtf8: 'b' }] })).status, 401);

  // 2. Signed-in stranger blocked from reading vault files, members, PRs, and server capabilities
  assert.equal((await call('GET', '/api/vaults/private-family/file/tree.ged', 'stranger-tok')).status, 403);
  assert.equal((await call('GET', '/api/vaults/private-family/members', 'stranger-tok')).status, 403);
  const strangerCaps = await call('GET', '/api/vaults/capabilities', 'stranger-tok');
  assert.equal(strangerCaps.status, 200);
  assert.equal(strangerCaps.json.hasToken, false, 'Stranger must not see server GitHub token status');
  assert.equal(strangerCaps.json.ownerLogin, '', 'Stranger must not learn GitHub owner login');

  // 3. CRITICAL: Signed-in stranger attempting to hijack existing private repo via /api/vaults/create is BLOCKED
  const hijackAttempt = await call('POST', '/api/vaults/create', 'stranger-tok', {
    vaultId: 'hijacked-alias',
    existingRepo: 'vault-owner/private-family-repo',
    repoFiles: [{ path: 'tree.ged', contentUtf8: '0 HEAD\n' }],
  });
  assert.equal(hijackAttempt.status, 409, 'Binding an already-registered private repo under a new vaultId MUST be rejected');
  assert.equal(committed.length, 0, 'Must never write any files during rejected hijack attempt');
  assert.equal(await store.getVault('hijacked-alias'), null, 'Hijacked alias vault must never be registered');

  // 4. Signed-in stranger attempting to create a new repo using server GITHUB_TOKEN is BLOCKED (403)
  const serverTokenAbuse = await call('POST', '/api/vaults/create', 'stranger-tok', {
    vaultId: 'stranger-new-vault',
    repoName: 'stranger-new-vault',
    repoFiles: [{ path: 'tree.ged', contentUtf8: '0 HEAD\n' }],
  });
  assert.equal(serverTokenAbuse.status, 403, 'Non-admin must NOT be able to provision repos using server GITHUB_TOKEN');
  assert.equal(committed.length, 0);

  // 5. Viewer role cannot submit PRs or manage members (403)
  assert.equal((await call('POST', '/api/vaults/private-family/submit-pr', 'viewer-tok', { draft: {} })).status, 403);
  assert.equal((await call('GET', '/api/vaults/private-family/members', 'viewer-tok')).status, 403);

  // 6. Custom share code owned by Admin cannot be overwritten by Stranger (409)
  const createdShare = await call('POST', '/api/shares', 'admin-tok', { code: 'christmas-tree', vaults: ['private-family'] });
  assert.equal(createdShare.status, 201);
  const overwriteShare = await call('POST', '/api/shares', 'stranger-tok', { code: 'christmas-tree', vaults: ['evil'] });
  assert.equal(overwriteShare.status, 409);

  // 7. Existing vault Admin CAN still see capabilities and read private files normally
  const adminCaps = await call('GET', '/api/vaults/capabilities', 'admin-tok');
  assert.equal(adminCaps.json.ownerLogin, 'vault-owner');
  assert.equal((await call('GET', '/api/vaults/private-family/file/tree.ged', 'admin-tok')).status, 200);
});



