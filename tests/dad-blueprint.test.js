import test from 'node:test';
import assert from 'node:assert/strict';

import { parseGedcom } from '../src/core/gedcom-parser.js';
import { generateLifeStory, computeAgeAtDate } from '../src/core/analytics.js';
import { buildFamilyMedicalCard } from '../src/core/medical-history.js';
import { renderChart, buildFaviconDataUrl, CREST_PACKS } from '../src/renderers/chart-renderer.js';
import { loadVaultFromBaseUrl } from '../src/providers/vault-loader.js';
import { applyVaultSidecars } from '../src/core/vault-merger.js';

const SAMPLE_GED = `0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Alex /Oak/
1 SEX M
1 BIRT
2 DATE 5 Dec 1926
2 PLAC Chicago, Illinois, USA
1 _MILT U.S. Navy
2 DATE 11 Oct 1944
1 DEAT
2 DATE 2 Sep 2009
2 PLAC Burbank, California, USA
2 CAUS Coronary artery disease
1 FAMC @F1@
1 FAMS @F2@
0 @I2@ INDI
1 NAME Thomas /Oak/
1 SEX M
1 BIRT
2 DATE 10 Jan 1895
2 PLAC Dublin, Ireland
1 DEAT
2 DATE 29 Jun 1964
2 PLAC Chicago, Illinois, USA
2 CAUS Myocardial infarction
1 FAMS @F1@
0 @I3@ INDI
1 NAME Mary /Stone/
1 SEX F
1 BIRT
2 DATE 15 Mar 1906
2 PLAC Cork, Ireland
1 DEAT
2 DATE 21 Sep 1986
2 PLAC California, USA
1 NOTE History of hypertension and mild stroke in 1984.
1 FAMS @F1@
0 @I4@ INDI
1 NAME Claire /Oak/
1 SEX F
1 BIRT
2 DATE 9 Nov 1938
2 PLAC Chicago, Illinois, USA
1 FAMC @F1@
0 @I5@ INDI
1 NAME Ellen /River/
1 SEX F
1 BIRT
2 DATE 14 Feb 1929
2 PLAC Chicago, Illinois, USA
1 DEAT
2 DATE 28 Mar 2003
2 PLAC Riverside, Illinois, USA
1 FAMS @F2@
0 @I6@ INDI
1 NAME Sam /Oak/
1 SEX M
1 BIRT
2 DATE 20 May 1961
2 PLAC Chicago, Illinois, USA
1 FAMC @F2@
0 @F1@ FAM
1 HUSB @I2@
1 WIFE @I3@
1 CHIL @I1@
1 CHIL @I4@
1 MARR
2 DATE 12 Jun 1924
2 PLAC Chicago, Illinois, USA
0 @F2@ FAM
1 HUSB @I1@
1 WIFE @I5@
1 CHIL @I6@
1 MARR
2 DATE 25 Jun 1955
2 PLAC Chicago, Illinois, USA
0 TRLR
`;

test('Enriched Life Story computes exact parents ages, sibling arrival age, years married, parent/spouse passings, and Family Lore section', () => {
  const tree = parseGedcom(SAMPLE_GED, 'Oak Family');
  applyVaultSidecars(tree, {
    stories: {
      '@I1@': [
        {
          id: 'lore1',
          title: 'Hitchhike Legend',
          category: 'family_lore',
          body: 'Picked up by a famous singer on the highway.',
        },
      ],
    },
  });

  const alex = tree.individuals.get('@I1@');
  assert.equal(alex.causeOfDeath, 'Coronary artery disease');
  assert.equal(computeAgeAtDate(tree.individuals.get('@I2@').birth.date, alex.birth.date), 31);
  assert.equal(computeAgeAtDate(tree.individuals.get('@I3@').birth.date, alex.birth.date), 20);

  const story = generateLifeStory(alex, tree, false);
  assert.match(story.summary, /father, Thomas Oak, was 31/);
  assert.match(story.summary, /mother, Mary Stone, was 20/);
  assert.match(story.summary, /sister Claire Oak in 1938 \(age 11\)/);
  assert.match(story.summary, /married Ellen River on 25 Jun 1955/);
  assert.match(story.summary, /at age 28/);
  assert.match(story.summary, /married 47 years/);
  assert.match(story.summary, /father Thomas Oak passed away in 1964 at age 69/);
  assert.match(story.summary, /wife Ellen River passed away in 2003 at age 74 \(after 47 years of marriage\)/);
  assert.match(story.summary, /at the age of 82 \(Coronary artery disease\)/);
  assert.match(story.plainText, /FAMILY LORE:/);
  assert.match(story.plainText, /Hitchhike Legend/);
});

test('Pedigree renderer renders origin flag-in-avatar fallback when portrait is missing and displays b./m./d. marriage line', () => {
  const tree = parseGedcom(SAMPLE_GED, 'Oak Family');
  const rendered = renderChart(tree, '@I6@', {
    view: 'pedigree',
    generations: 3,
    theme: 'parchment',
    showFlags: true,
    showDates: true,
    showPlaces: true,
    showHeaders: true,
  });

  // No portraits attached -> should render circular origin flags inside avatars (US & IE!)
  assert.match(rendered.svg, /class="avatar-flag-emblem" data-origin-flag="US"/);
  assert.match(rendered.svg, /class="avatar-flag-emblem" data-origin-flag="IE"/);
  // Marriage line `b. 1926 · m. 1955 · d. 2009` on Alex Oak!
  assert.match(rendered.svg, /b\. 1926 · m\. 1955 · d\. 2009/);
});

test('Family Medical History Card traverses biological pedigree, extracts CAUS & clinical notes, and builds doctor-ready summary', () => {
  const tree = parseGedcom(SAMPLE_GED, 'Oak Family');
  const card = buildFamilyMedicalCard(tree, '@I6@', { currentYear: 2026 });

  assert.equal(card.rootName, 'Sam Oak');
  const secIds = card.sections.map(s => s.id);
  assert.deepEqual(secIds, ['self_siblings', 'parents', 'grandparents']);

  const parents = card.sections.find(s => s.id === 'parents').rows;
  const fatherRow = parents.find(r => r.relation === 'Father');
  assert.equal(fatherRow.name, 'Alex Oak');
  assert.equal(fatherRow.causeOfDeath, 'Coronary artery disease');
  assert.equal(fatherRow.ageAtDeath, 82);

  const gps = card.sections.find(s => s.id === 'grandparents').rows;
  const pgf = gps.find(r => r.relation === 'Paternal Grandfather');
  const pgm = gps.find(r => r.relation === 'Paternal Grandmother');
  assert.equal(pgf.causeOfDeath, 'Myocardial infarction');
  assert.equal(pgm.conditions.some(c => c.key === 'hypertension'), true);
  assert.equal(pgm.conditions.some(c => c.key === 'stroke'), true);

  // Cardiac appears on Father & Paternal Grandfather (count = 2)
  const cardiac = card.stats.recurringConditions.find(c => c.key === 'cardiac');
  assert.ok(cardiac && cardiac.count >= 2);
  assert.match(card.plainText, /FAMILY MEDICAL HISTORY CARD — SAM OAK/);
  assert.match(card.plainText, /Coronary artery disease/);
});

test('Configurable per-vault favicon loader streams files.favicon and buildFaviconDataUrl supports heraldic crest', async () => {
  assert.ok(CREST_PACKS.heraldic);
  const heraldicUrl = buildFaviconDataUrl({ crestPack: 'heraldic' });
  assert.match(heraldicUrl, /^data:image\/svg\+xml/);
  assert.match(decodeURIComponent(heraldicUrl), /#B51B18/);

  const customSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="#B51B18"/></svg>';
  const mockFiles = {
    'https://vault.test/tree.manifest.json': JSON.stringify({
      vaultId: 'crest-test',
      title: 'Crest Vault',
      files: { gedcom: 'tree.ged', favicon: 'media/favicon.svg' },
    }),
    'https://vault.test/tree.ged': '0 HEAD\n0 @I1@ INDI\n1 NAME Alice /Oak/\n0 TRLR\n',
    'https://vault.test/media/favicon.svg': Buffer.from(customSvg, 'utf8'),
  };
  const mockFetcher = async (url) => {
    const val = mockFiles[url];
    if (!val) return { ok: false, status: 404 };
    return {
      ok: true,
      status: 200,
      headers: { get: () => (url.endsWith('.svg') ? 'image/svg+xml' : 'text/plain') },
      text: async () => (typeof val === 'string' ? val : val.toString('utf8')),
      arrayBuffer: async () => (Buffer.isBuffer(val) ? val : Buffer.from(val)),
    };
  };

  const loaded = await loadVaultFromBaseUrl('https://vault.test', { fetcher: mockFetcher });
  assert.match(loaded.faviconDataUrl, /^data:image\/svg\+xml;base64,/);
  assert.equal(loaded.tree.meta.faviconDataUrl, loaded.faviconDataUrl);
});
