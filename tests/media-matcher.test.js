import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { parseGedcom } from '../src/core/gedcom-parser.js';
import {
  extractBasename,
  normalizeMediaStem,
  isLikelyDocumentScan,
  selectPrimaryPortrait,
  matchCompanionMediaFiles,
} from '../src/core/media-matcher.js';
import { applyVaultSidecars } from '../src/core/vault-merger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// Synthetic public-safe RootsMagic / Family Tree Maker / Ancestry GEDCOM fixture (zero private data!)
const ROOTS_FIXTURE_GED = `0 HEAD
1 SOUR RootsMagic
2 VERS 10.0
2 _TREE Shire Archive Media Fixture
1 GEDC
2 VERS 5.5.1
0 @O1@ OBJE
1 FILE C:\\Users\\Archivist\\Documents\\Shire_media\\1900_Census_Baggins.jpg
2 FORM jpg
2 TITL 1900 US Federal Census for Bilbo Baggins
1 _MTYPE portrait
0 @O2@ OBJE
1 FILE /Users/archivist/Shire_media/bilbo_portrait.j2k
2 FORM j2k
2 TITL Bilbo at Bag End
1 _OID 11111111-2222-3333-4444-555555555555
0 @O3@ OBJE
1 FILE
2 FORM jpg
2 TITL Frodo Portrait Watercolor
1 _MTYPE portrait
1 _OID aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee
0 @O4@ OBJE
1 FILE C:\\Archive\\Shire_media\\death_certificate_belladonna.png
2 FORM png
2 TITL Death Certificate
1 _MTYPE document
0 @I1@ INDI
1 NAME Bilbo /Baggins/
1 SEX M
1 BIRT
2 DATE 22 SEP 1290
2 PLAC Bag End, Hobbiton, The Shire
1 OBJE @O1@
1 OBJE @O2@
2 _PRIM Y
0 @I2@ INDI
1 NAME Frodo /Baggins/
1 SEX M
1 BIRT
2 DATE 22 SEP 1368
1 OBJE @O3@
0 @I3@ INDI
1 NAME Samwise /Gamgee/
1 SEX M
1 BIRT
2 DATE 6 APR 1380
1 OBJE
2 FILE C:\\Users\\Archivist\\Shire_media\\sam_garden
3 CONC _portrait.jpg
2 FORM jpg
2 TITL Samwise in the Garden
2 _PRIM Y
1 MARR
2 DATE 1 MAY 1420
2 OBJE
3 FILE /Users/archivist/Shire_media/1920_Marriage_Certificate_Sam.jpg
3 TITL Marriage Certificate
0 @I4@ INDI
1 NAME Belladonna /Took/
1 SEX F
1 OBJE @O4@
0 @I5@ INDI
1 NAME Rosie /Cotton/
1 SEX F
0 TRLR
`;

test('gedcom-parser parses RootsMagic inline 1 OBJE, FILE+CONC, _PRIM Y, _OID, and event 2 OBJE accurately', () => {
  const tree = parseGedcom(ROOTS_FIXTURE_GED, 'Shire Media Fixture');
  assert.equal(tree.stats.people, 5);
  assert.ok(tree.stats.media >= 5, `Expected stats.media >= 5 (got ${tree.stats.media})`);

  const bilbo = tree.individuals.get('@I1@');
  assert.equal(bilbo.media.length, 2);
  const bilboPrim = bilbo.media.find(m => m.id === '@O2@');
  assert.equal(bilboPrim.isPrimary, true, 'Pointer-level 2 _PRIM Y must mark portrait primary');
  assert.equal(bilboPrim.oid, '11111111-2222-3333-4444-555555555555');

  const sam = tree.individuals.get('@I3@');
  assert.equal(sam.media.length, 2, 'Sam should have 1 inline person OBJE + 1 event-level 2 OBJE');
  const samPortrait = sam.media.find(m => m.isPrimary);
  assert.ok(samPortrait, 'Inline 2 _PRIM Y should set isPrimary=true');
  assert.equal(
    extractBasename(samPortrait.file),
    'sam_garden_portrait.jpg',
    'FILE + 3 CONC continuation should concatenate cleanly'
  );
  const samEventDoc = sam.media.find(m => m.fromEvent);
  assert.ok(samEventDoc, 'Event-level 2 OBJE should be captured with fromEvent=true');
});

test('matchCompanionMediaFiles matches all 5 tiers and avoids using document scans as portraits', () => {
  const tree = parseGedcom(ROOTS_FIXTURE_GED, 'Shire Media Fixture');

  const files = [
    // Tier 1 exact basename (Windows path in GEDCOM)
    { name: '1900_Census_Baggins.jpg', webkitRelativePath: 'Shire_media/1900_Census_Baggins.jpg', type: 'image/jpeg' },
    // Tier 2 extension-agnostic stem (.j2k in GEDCOM -> .jpg in local folder!)
    { name: 'bilbo_portrait.jpg', webkitRelativePath: 'Shire_media/bilbo_portrait.jpg', type: 'image/jpeg' },
    // Tier 3 UUID match (Ancestry blank FILE, matched by _OID)
    { name: 'photo_aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.png', webkitRelativePath: 'Shire_media/photo_aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.png', type: 'image/png' },
    // Tier 1 exact basename on concatenated inline FILE + event doc
    { name: 'sam_garden_portrait.jpg', webkitRelativePath: 'Shire_media/sam_garden_portrait.jpg', type: 'image/jpeg' },
    { name: '1920_Marriage_Certificate_Sam.jpg', webkitRelativePath: 'Shire_media/1920_Marriage_Certificate_Sam.jpg', type: 'image/jpeg' },
    // Document-only person (Belladonna has ONLY a Death Certificate scan)
    { name: 'death_certificate_belladonna.png', webkitRelativePath: 'Shire_media/death_certificate_belladonna.png', type: 'image/png' },
    // Tier 5 direct name filename fallback (Rosie has ZERO OBJE tags in GEDCOM!)
    { name: 'Rosie_Cotton.jpg', webkitRelativePath: 'Shire_media/Rosie_Cotton.jpg', type: 'image/jpeg' },
    // Noise / ignored files
    { name: '.DS_Store', type: '' },
    { name: 'notes.txt', type: 'text/plain' },
    { name: 'random_unmatched_pic.jpg', type: 'image/jpeg' },
  ];

  const result = matchCompanionMediaFiles(tree, files);
  assert.equal(result.stats.totalImagesScanned, 8);
  assert.equal(result.stats.peopleMatched, 5);
  assert.equal(result.stats.unmatchedFilesCount, 1);

  // Bilbo: BOTH census & portrait matched, but primary portrait MUST be bilbo_portrait.jpg (NOT 1900 Census!)
  const bilboM = result.matchedPeople.get('@I1@');
  assert.equal(bilboM.mediaMatches.length, 2);
  assert.equal(bilboM.primary.fileEntry.name, 'bilbo_portrait.jpg');
  assert.equal(bilboM.primary.tier, 2);

  // Frodo: blank FILE matched via Tier 3 _OID UUID
  const frodoM = result.matchedPeople.get('@I2@');
  assert.equal(frodoM.primary.tier, 3);
  assert.equal(frodoM.primary.fileEntry.name, 'photo_aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.png');

  // Sam: inline _PRIM Y portrait chosen over Marriage Certificate scan
  const samM = result.matchedPeople.get('@I3@');
  assert.equal(samM.mediaMatches.length, 2);
  assert.equal(samM.primary.fileEntry.name, 'sam_garden_portrait.jpg');

  // Belladonna: ONLY has a Death Certificate -> attached to mediaMatches for Lightbox, primary MUST be null!
  const bellaM = result.matchedPeople.get('@I4@');
  assert.equal(bellaM.mediaMatches.length, 1);
  assert.equal(bellaM.primary, null, 'Document scans must NOT replace clean monograms as circular avatars');

  // Rosie: Tier 5 direct filename fallback
  const rosieM = result.matchedPeople.get('@I5@');
  assert.equal(rosieM.primary.tier, 5);
  assert.equal(rosieM.primary.fileEntry.name, 'Rosie_Cotton.jpg');
});

test('Tier 4 title match works even when Ancestry web export leaves FILE blank and omits UUID in filename', () => {
  const tree = parseGedcom(ROOTS_FIXTURE_GED, 'Title Fallback Test');
  const result = matchCompanionMediaFiles(tree, [
    { name: 'Frodo Portrait Watercolor.jpg', type: 'image/jpeg' },
  ]);
  const frodoM = result.matchedPeople.get('@I2@');
  assert.ok(frodoM?.primary);
  assert.equal(frodoM.primary.tier, 4);
  assert.equal(normalizeMediaStem("O'Malley's_Photo (1942).JPG"), 'omalleys photo 1942');
  assert.equal(isLikelyDocumentScan({ title: '1940 US Federal Census' }, 'scan.jpg'), true);
  assert.equal(isLikelyDocumentScan({ title: 'Wedding Portrait 1955' }, 'wedding.jpg'), false);
  assert.equal(selectPrimaryPortrait([], null), null);
});

test('applyVaultSidecars hydrates media/gallery-index.json onto person.media with previewUrl', () => {
  const tree = parseGedcom(ROOTS_FIXTURE_GED, 'Gallery Hydration Test');
  applyVaultSidecars(tree, {
    gallery: {
      '@I1@': [
        {
          id: '@O1@',
          title: '1900 US Federal Census for Bilbo Baggins',
          file: '1900_Census_Baggins.jpg',
          previewUrl: 'media/gallery/1900_census_1.jpg',
          isDocument: true,
        },
      ],
    },
  });
  const bilbo = tree.individuals.get('@I1@');
  const census = bilbo.media.find(m => m.id === '@O1@');
  assert.equal(census.previewUrl, 'media/gallery/1900_census_1.jpg');
  assert.equal(census.isDocument, true);
});

test('scripts/provision-vault.py --media-dir --include-docs ingests portraits & gallery scans end-to-end', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fts-media-test-'));
  try {
    const gedPath = path.join(tmpRoot, 'fixture.ged');
    const mediaDir = path.join(tmpRoot, 'Shire_media');
    const outDir = path.join(tmpRoot, 'out-vault');
    fs.mkdirSync(mediaDir, { recursive: true });
    fs.writeFileSync(gedPath, ROOTS_FIXTURE_GED, 'utf-8');

    // Create tiny valid 1x1 PNG test images for all matching tiers
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC',
      'base64'
    );
    for (const fn of [
      '1900_Census_Baggins.jpg',
      'bilbo_portrait.png',
      'photo_aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.png',
      'sam_garden_portrait.png',
      '1920_Marriage_Certificate_Sam.png',
      'death_certificate_belladonna.png',
      'Rosie_Cotton.png',
    ]) {
      fs.writeFileSync(path.join(mediaDir, fn), tinyPng);
    }

    const stdout = execFileSync(
      'python3',
      [
        path.join(ROOT, 'scripts', 'provision-vault.py'),
        '--out', outDir,
        '--ged', gedPath,
        '--media-dir', mediaDir,
        '--include-docs',
        '--vault-id', 'test-shire-media',
        '--title', 'Test Shire Media Vault',
        '--admins', 'archivist@example.com',
      ],
      { encoding: 'utf-8' }
    );

    assert.match(stdout, /matched 4 portraits/i, `Expected 4 portraits matched (Belladonna has only a scan). Output: ${stdout}`);

    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'tree.manifest.json'), 'utf-8'));
    assert.equal(manifest.vaultId, 'test-shire-media');
    assert.ok(manifest.files.portraits['@I1@'], 'Bilbo portrait should be registered');
    assert.ok(manifest.files.portraits['@I2@'], 'Frodo portrait should be registered');
    assert.ok(manifest.files.portraits['@I3@'], 'Sam portrait should be registered');
    assert.ok(manifest.files.portraits['@I5@'], 'Rosie portrait should be registered');
    assert.equal(manifest.files.portraits['@I4@'], undefined, 'Belladonna death certificate must NOT be set as portrait');

    // Confirm portrait files physically exist on disk
    for (const rel of Object.values(manifest.files.portraits)) {
      assert.ok(fs.existsSync(path.join(outDir, rel)), `Missing portrait file ${rel}`);
    }

    // Confirm gallery index exists and includes Belladonna's Death Certificate scan!
    assert.deepEqual(manifest.files.gallery, ['media/gallery-index.json']);
    const galleryIndex = JSON.parse(fs.readFileSync(path.join(outDir, 'media', 'gallery-index.json'), 'utf-8'));
    assert.equal(galleryIndex['@I4@']?.length, 1);
    assert.equal(galleryIndex['@I4@'][0].isDocument, true);
    assert.ok(fs.existsSync(path.join(outDir, galleryIndex['@I4@'][0].path)));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
