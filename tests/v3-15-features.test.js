import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseGedcom } from '../src/core/gedcom-parser.js';
import {
  createPersonInTree,
  editPersonInTree,
  linkExistingPeople,
  unlinkExistingRelation,
  mergeDuplicatePeople,
} from '../src/core/person-editor.js';
import { parseCsvRows, importSheetToGedcom, SAMPLE_FAMILY_CSV } from '../src/core/sheet-importer.js';
import { diffGedcomTrees, mergeSidecarsOntoReconciledTree } from '../src/core/gedcom-diff.js';
import { buildHermeticVaultZip } from '../src/core/zip-exporter.js';
import {
  applyVaultSidecars,
  suggestBridgeAnchors,
  detectBridgeConflicts,
  federateVaults,
  BRIDGE_CONFLICT_POLICIES,
} from '../src/core/vault-merger.js';
import { computeKinshipPath } from '../src/core/kinship-path.js';
import { buildFamilyPulse } from '../src/core/family-pulse.js';
import {
  isFictionalShireTree,
  getHistoricalContextForSpan,
  getHistoricalContextForYear,
} from '../src/core/historical-context.js';
import {
  parseVCardText,
  buildVCardSuggestions,
  parseLinkedInResumeText,
} from '../src/core/profile-importers.js';
import {
  parseHistoricalDocumentText,
  extractVoiceTranscriptFacts,
} from '../src/core/scan-ocr.js';
import { renderChart, collectMigrationAtlasData } from '../src/renderers/chart-renderer.js';
import { buildArchivalWallPosterSvg, buildGreetingCardInsertHtml } from '../src/renderers/exporter.js';
import { extractYouTubeVideoId, getWorkYouTubeId } from '../src/features/showcase-modal.js';
import { VaultRegistry } from '../src/providers/vault-registry.js';
import { buildPrPlanFromDraft, mergeManifestJson, createGitHubClient } from '../backend/github-client.mjs';
import { createBridgeHandler } from '../backend/bridge-app.mjs';
import { createMemoryStore } from '../backend/firestore-store.mjs';

const BASE_GED = `0 HEAD
1 SOUR Family Tree Studio Test
2 _TREE Alvarez-Sullivan Sample Tree
1 GEDC
2 VERS 5.5.1
0 @I1@ INDI
1 NAME Arthur /Sullivan/
1 SEX M
1 BIRT
2 DATE 15 Mar 1938
2 PLAC Chicago, Illinois, USA
1 DEAT
2 DATE 10 Nov 2014
2 PLAC Chicago, Illinois, USA
1 BURI
2 PLAC Graceland Cemetery, Chicago, Illinois, USA
1 FAMS @F1@
0 @I2@ INDI
1 NAME Clara /Alvarez/
1 SEX F
1 BIRT
2 DATE 21 Dec 1940
2 PLAC Denver, Colorado, USA
1 FAMS @F1@
0 @I3@ INDI
1 NAME Elena /Sullivan/
1 SEX F
1 BIRT
2 DATE 25 Dec 1968
2 PLAC Chicago, Illinois, USA
1 RESI
2 DATE 2024
2 PLAC Seattle, Washington, USA
1 FAMC @F1@
1 FAMS @F2@
0 @I4@ INDI
1 NAME Mateo /Sullivan/
1 SEX M
1 BIRT
2 DATE 04 Jul 1998
2 PLAC Seattle, Washington, USA
1 FAMC @F2@
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 MARR
2 DATE 21 Dec 1963
2 PLAC Chicago, Illinois, USA
1 CHIL @I3@
0 @F2@ FAM
1 WIFE @I3@
1 CHIL @I4@
0 TRLR`;

test('Unified Person Editor: adds child, spouse, parent, sibling and edits identity/vitals cleanly', () => {
  const tree = parseGedcom(BASE_GED, 'sample.ged', { vaultId: 'sample' });
  const beforeCount = tree.individuals.size;

  // Add spouse to Elena (@I3@)
  const sp = createPersonInTree(tree, {
    given: 'Daniel',
    surname: 'Mercer',
    sex: 'M',
    birthDate: '12 May 1967',
    birthPlace: 'Portland, Oregon, USA',
    currentResidence: 'Seattle, Washington, USA',
    occupation: 'Architect',
  }, { type: 'spouse', anchorId: '@I3@', marriageDate: '19 Jun 1994' });
  assert.ok(sp.person.id);
  assert.equal(tree.individuals.size, beforeCount + 1);
  assert.ok(sp.familyRecord.husb === sp.person.id || sp.familyRecord.wife === sp.person.id);

  // Add child to Elena (@I3@) & Daniel
  const ch = createPersonInTree(tree, {
    given: 'Nora',
    surname: 'Sullivan',
    preferredName: 'Nori',
    sex: 'F',
    birthDate: '08 Aug 2002',
    birthPlace: 'Seattle, Washington, USA',
  }, { type: 'child', anchorId: '@I3@', otherParentId: sp.person.id, familyId: sp.familyRecord.id });
  assert.equal(tree.individuals.size, beforeCount + 2);
  assert.ok(ch.person.famc.includes(sp.familyRecord.id));

  // Edit Mateo (@I4@) with the same unified fields
  const { person: edited, patchEntry } = editPersonInTree(tree, '@I4@', {
    given: 'Mateo Luis',
    surname: 'Sullivan',
    preferredName: 'Teo',
    nicknames: ['T-Bone'],
    currentResidence: 'Austin, Texas, USA',
    occupation: 'Biomedical Engineer',
  });
  assert.equal(edited.preferredName, 'Teo');
  assert.ok(edited.nicknames.includes('T-Bone'));
  assert.equal(patchEntry.preferredName, 'Teo');
  assert.ok(edited.events.some(e => e.tag === 'RESI' && e.place.includes('Austin')));
  assert.ok(edited.events.some(e => e.tag === 'OCCU' && e.value.includes('Biomedical')));
});

test('CSV / Google Sheets Quick-Start Importer builds a valid multi-generation GEDCOM tree', () => {
  const rows = parseCsvRows(SAMPLE_FAMILY_CSV);
  assert.ok(rows.length >= 11);
  const res = importSheetToGedcom(SAMPLE_FAMILY_CSV, 'Quick-Start Family');
  assert.ok(res.gedcom.includes('0 HEAD'));
  assert.ok(res.gedcom.includes('0 TRLR'));
  assert.equal(res.stats.people, 11, 'Keeps Grandpa Arthur (P1) and Grandson Arthur (P11) distinct via Person ID');
  assert.equal(res.stats.families, 4, 'Creates 4 families including Thomas Pendelton remarriage (2 spouses)');
  assert.ok(res.gedcom.includes('1 BURI\n2 PLAC Mount Auburn Cemetery, Cambridge, Massachusetts, USA'), 'Emits Burial Place');
  assert.ok(res.gedcom.includes('1 MARR\n2 DATE 18 Jun 1962'), 'Emits Marriage Date');
  assert.ok(res.gedcom.includes('1 MARR\n2 DATE 20 Jun 2012'), 'Emits second remarriage date');
  assert.ok(res.gedcom.includes('2 _PREF Tommy'), 'Emits Nickname / Preferred Name');

  const parsed = parseGedcom(res.gedcom, 'quick-start.ged');
  assert.equal(parsed.individuals.size, 11);
  assert.equal(parsed.families.size, 4);

  // Also test tab-separated paste straight from Google Sheets + comment row skipping
  const tsv = 'Name\tSex\tBirth Date\tParent 1\tParent 2\tSpouse\n# helper comment row\t\t\t\t\t\nAlice Reed\tF\t1950\t\t\tBob Reed\nBob Reed\tM\t1948\t\t\tAlice Reed\nSam Reed\tM\t1978\tAlice Reed\tBob Reed\t';
  const tsvRes = importSheetToGedcom(tsv, 'TSV Test');
  assert.equal(tsvRes.stats.people, 3);
  assert.equal(tsvRes.stats.families, 1);
});

test('Safe Ancestry .ged Re-Sync diffs trees, auto-remaps changed IDs, and preserves 100% of sidecars', () => {
  const curTree = parseGedcom(BASE_GED, 'old.ged', { vaultId: 'alvarez' });
  applyVaultSidecars(curTree, {
    portraits: { '@I3@': 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' },
    stories: { '@I3@': [{ id: 's1', title: 'Seattle Coffee Mornings', body: 'Always baked scones.' }] },
    works: { '@I4@': [{ id: 'w1', title: 'Sensors Paper', kind: 'Publication', year: '2025' }] },
    patches: { '@I3@': { preferredName: 'Lena', events: [{ tag: 'RESI', label: 'Residence', date: '2026', place: 'Bellevue, Washington, USA' }] } },
    pets: [{ id: 'pet1', name: 'Biscuit', species: 'Dog', owners: ['@I3@'] }],
  });

  // Incoming Ancestry export adds @I99@, updates @I4@ birth place, AND remaps Elena's ID from @I3@ to @I300@!
  const incomingGed = BASE_GED
    .replaceAll('@I3@', '@I300@')
    .replace('2 PLAC Seattle, Washington, USA\n1 FAMC @F2@', '2 PLAC Tacoma, Washington, USA\n1 FAMC @F2@')
    .replace('0 TRLR', '0 @I99@ INDI\n1 NAME Sofia /Sullivan/\n1 SEX F\n1 BIRT\n2 DATE 2025\n0 TRLR');

  const diff = diffGedcomTrees(curTree, incomingGed, 'ancestry-2026.ged');
  assert.equal(diff.stats.added, 2); // @I99@ + remapped @I300@
  assert.ok(diff.stats.remapped >= 1, 'Elena should be auto-remapped from @I3@ -> @I300@');
  assert.ok(diff.remappedIds.some(r => r.oldId === '@I3@' && r.newId === '@I300@'));

  const reconciled = mergeSidecarsOntoReconciledTree(curTree, diff);
  const elena = reconciled.individuals.get('@I300@');
  assert.ok(elena, 'Remapped Elena exists in reconciled tree');
  assert.equal(elena.preferredName, 'Lena');
  assert.ok(elena.photoDataUrl.startsWith('data:image/jpeg'));
  assert.equal(elena.stories.length, 1);
  assert.equal(elena.pets.length, 1);
  assert.ok(elena.events.some(e => e.place && e.place.includes('Bellevue')));
  assert.equal(reconciled.individuals.get('@I4@').works.length, 1);
  assert.ok(reconciled.individuals.has('@I99@'));
});

test('Complete Hermetic Offline Heirloom .ZIP builds valid PKZIP archive with GEDCOM, sidecars, and offline viewer', () => {
  const tree = parseGedcom(BASE_GED, 'sample.ged', { vaultId: 'alvarez' });
  applyVaultSidecars(tree, {
    stories: { '@I3@': [{ id: 's1', title: 'Test Story', body: 'Preserved offline.' }] },
    works: { '@I4@': [{ id: 'w1', title: 'Test Paper', kind: 'Publication', year: '2025' }] },
  });

  const { zipBytes, filename, fileCount } = buildHermeticVaultZip(tree, { title: 'Alvarez Archive', vaultId: 'alvarez' });
  assert.ok(zipBytes instanceof Uint8Array);
  assert.ok(filename.endsWith('.zip'));
  assert.ok(fileCount >= 5);
  // PKZIP local header magic bytes: 0x50 0x4B 0x03 0x04
  assert.equal(zipBytes[0], 0x50);
  assert.equal(zipBytes[1], 0x4B);
  assert.equal(zipBytes[2], 0x03);
  assert.equal(zipBytes[3], 0x04);
  const text = Buffer.from(zipBytes).toString('latin1');
  assert.ok(text.includes('tree.ged'));
  assert.ok(text.includes('tree.manifest.json'));
  assert.ok(text.includes('offline-viewer.html'));
  assert.ok(text.includes('README.txt'));
});

test('Multi-Tree Federation: auto-suggests anchors, detects conflicts, resolves policies/overrides & links relational bridges', () => {
  const treeA = parseGedcom(BASE_GED, 'side-a.ged', { vaultId: 'tree-a' });
  const sideBGed = `0 HEAD
1 GEDC
2 VERS 5.5.1
0 @B1@ INDI
1 NAME Elena /Sullivan/
1 SEX F
1 BIRT
2 DATE 25 Dec 1968
2 PLAC Evanston, Illinois, USA
1 RESI
2 DATE 2025
2 PLAC Bellevue, Washington, USA
1 FAMS @FB1@
0 @B2@ INDI
1 NAME Marcus /Chen/
1 SEX M
1 BIRT
2 DATE 1966
1 FAMS @FB1@
0 @B3@ INDI
1 NAME Priya /Patel/
1 SEX F
1 BIRT
2 DATE 1999
0 @FB1@ FAM
1 HUSB @B2@
1 WIFE @B1@
0 TRLR`;
  const treeB = parseGedcom(sideBGed, 'side-b.ged', { vaultId: 'tree-b' });

  // 1. Auto-suggest anchor pairs
  const suggestions = suggestBridgeAnchors(treeA, treeB, 5);
  assert.ok(suggestions.length >= 1);
  assert.equal(suggestions[0].leftId, '@I3@');
  assert.equal(suggestions[0].rightId, '@B1@');
  assert.ok(suggestions[0].confidence >= 80);

  // 2. Detect field conflicts between Tree A (Chicago / Seattle) and Tree B (Evanston / Bellevue)
  const conflicts = detectBridgeConflicts(
    treeA.individuals.get('@I3@'),
    treeB.individuals.get('@B1@'),
    'Tree A',
    'Tree B'
  );
  assert.ok(conflicts.some(c => c.field === 'birthPlace'));
  assert.ok(conflicts.some(c => c.field === 'residence'));
  assert.ok(BRIDGE_CONFLICT_POLICIES.length === 4);

  // 3. Merge with conflictPolicy = 'keep_both' + per-field override birthPlace = 'right'
  const joinedBoth = federateVaults([treeA, treeB], [{
    left: 'tree-a:@I3@',
    right: 'tree-b:@B1@',
    type: 'same_person',
    conflictPolicy: 'keep_both',
    fieldOverrides: { birthPlace: 'right' },
  }]);
  const mergedElena = joinedBoth.individuals.get('tree-a:@I3@');
  assert.ok(mergedElena, 'Unified Elena exists');
  assert.equal(mergedElena.birth.place, 'Evanston, Illinois, USA', 'Per-field override picked Tree B birthPlace');
  assert.ok(mergedElena.notes.some(n => n.includes('Alt')), 'keep_both annotates conflicting secondary values');
  assert.ok(joinedBoth.individuals.has('tree-b:@B2@'), 'Spouse Marcus from Tree B stitched in');
  // Original source trees remain untouched!
  assert.equal(treeA.individuals.get('@I3@').birth.place, 'Chicago, Illinois, USA');

  // 4. Relational anchor (spouse bridge between Mateo @I4@ in Tree A and Priya @B3@ in Tree B!)
  const joinedSpouse = federateVaults([treeA, treeB], [{
    left: 'tree-a:@I4@',
    right: 'tree-b:@B3@',
    type: 'spouse',
  }]);
  const mateo = joinedSpouse.individuals.get('tree-a:@I4@');
  const priya = joinedSpouse.individuals.get('tree-b:@B3@');
  assert.ok(mateo && priya, 'Both nodes remain distinct on relational spouse bridge');
  assert.ok(mateo.fams.some(fid => priya.fams.includes(fid)), 'Connected by a unified bridge family record');

  // 5. VaultRegistry persists conflictPolicy and fieldOverrides cleanly
  const reg = new VaultRegistry();
  reg.addBridge({
    left: 'tree-a:@I3@',
    right: 'tree-b:@B1@',
    type: 'same_person',
    conflictPolicy: 'prefer_right',
    fieldOverrides: { residence: 'left' },
  });
  assert.equal(reg.getBridges()[0].conflictPolicy, 'prefer_right');
  assert.equal(reg.getBridges()[0].fieldOverrides.residence, 'left');
});

test('Always-On Kinship Path Engine, Family Pulse, Historical Context & YouTube Embed extractor work accurately', () => {
  const tree = parseGedcom(BASE_GED, 'sample.ged', { vaultId: 'sample' });

  // Kinship path: Mateo (@I4@) -> Arthur (@I1@) = grandfather (2 hops, 3 nodes on path)
  const kp = computeKinshipPath(tree, '@I4@', '@I1@');
  assert.equal(kp.found, true);
  assert.equal(kp.hops, 2);
  assert.deepEqual(kp.pathIds, ['@I4@', '@I3@', '@I1@']);
  assert.match(kp.label, /grandfather/i);

  // Family Pulse on Dec 21 catches Clara's birthday today, Arthur & Clara's anniversary today, and Elena's birthday in 4 days!
  const pulse = buildFamilyPulse(tree, new Date('2026-12-21T12:00:00Z'), 14);
  assert.ok(pulse.upcomingBirthdays.some(b => b.personId === '@I2@' && b.isToday));
  assert.ok(pulse.upcomingBirthdays.some(b => b.personId === '@I3@' && b.daysAway === 4));
  assert.ok(pulse.upcomingAnniversaries.some(a => a.isToday));
  assert.ok(pulse.totalHighlights >= 3);

  // Historical Context: real-world vs Shire Reckoning
  assert.equal(isFictionalShireTree(tree), false);
  const realEvents = getHistoricalContextForSpan(1938, 2014, { isShire: false });
  assert.ok(realEvents.some(e => e.year === 1969 && /Apollo 11/i.test(e.title)));
  const near1969 = getHistoricalContextForYear(1969, { isShire: false });
  assert.ok(near1969 && near1969.year === 1969);

  // Shire Reckoning shift (S.R. 1418 -> T.A. 3018!)
  const shireEvs = getHistoricalContextForSpan(1368, 1421, { isShire: true });
  assert.ok(shireEvs.some(e => e.year === 1418 && /Fellowship/i.test(e.title)));
  const near1419 = getHistoricalContextForYear(1419, { isShire: true });
  assert.ok(near1419 && /War of the Ring/i.test(near1419.title));

  // YouTube Video ID extractor for Showcase & Inspector embeds
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://youtu.be/abc123XYZ_-?t=12'), 'abc123XYZ_-');
  assert.equal(getWorkYouTubeId({ links: [{ url: 'https://www.youtube.com/watch?v=abc123XYZ_-' }] }), 'abc123XYZ_-');
});

test('Local vCard (.vcf) and LinkedIn/Resume importers extract accurate non-destructive patches', () => {
  const tree = parseGedcom(BASE_GED, 'sample.ged', { vaultId: 'sample' });
  const vcf = `BEGIN:VCARD
VERSION:3.0
FN:Mateo Sullivan
NICKNAME:Teo
ORG:Pacific Labs
ADR;TYPE=HOME:;;123 Pine St;Portland;Oregon;97201;USA
END:VCARD`;
  const parsedCards = parseVCardText(vcf);
  assert.equal(parsedCards.length, 1);
  assert.equal(parsedCards[0].nickname, 'Teo');

  const { suggestions } = buildVCardSuggestions(tree, vcf);
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].personId, '@I4@');
  assert.equal(suggestions[0].patch.preferredName, 'Teo');
  assert.ok(suggestions[0].patch.events.some(e => e.tag === 'RESI' && e.place.includes('Portland')));

  const liText = `Experience
Acme Robotics
Senior Systems Engineer
Jan 2021 - Present
Seattle, Washington

Education
University of Washington
B.S. Mechanical Engineering
2016 - 2020`;
  const facts = parseLinkedInResumeText(liText);
  assert.ok(facts.some(f => f.tag === 'OCCU' && /Systems Engineer/i.test(f.value)));
  assert.ok(facts.some(f => f.tag === 'EDUC' && /University of Washington/i.test(f.value)));
});

test('Cemeteries & Burials map mode, Chart Kinship Path Glow & 24x36 Archival Wall Poster SVG w/ QR', () => {
  const tree = parseGedcom(BASE_GED, 'sample.ged', { vaultId: 'sample' });

  // Burial map mode plots Arthur (@I1@) at Graceland Cemetery, Chicago and excludes living relatives
  const atlas = collectMigrationAtlasData(tree, '@I4@', { mapFilters: { locationMode: 'burial', scope: 'all' } });
  assert.equal(atlas.plotted.length, 1);
  assert.equal(atlas.plotted[0].person.id, '@I1@');
  assert.match(atlas.plotted[0].placeText, /Graceland Cemetery/i);

  // Pedigree chart highlights traced kinship path nodes with on-kinship-path class
  const chart = renderChart(tree, '@I4@', {
    view: 'pedigree',
    generations: 3,
    highlightPathIds: new Set(['@I4@', '@I3@', '@I1@']),
  });
  assert.ok(chart.svg.includes('on-kinship-path'));

  // 24x36 Archival Wall Poster composes framed SVG with embedded QR code
  const posterSvg = buildArchivalWallPosterSvg(chart.svg, {
    title: 'Alvarez-Sullivan Heritage',
    subtitle: '4 people · 2 families',
    shareUrl: 'https://family-tree-studio.cloud.run/?vault=shire-demo',
    crestPack: 'classic',
  });
  assert.ok(posterSvg.startsWith('<?xml'));
  assert.ok(posterSvg.includes('Alvarez-Sullivan Heritage'));
  assert.ok(posterSvg.includes('SCAN TO EXPLORE LIVE'));
  assert.ok(posterSvg.includes('Archival Wall Print'));
});

test('Backend: Voice Audio, New People, Photo Tags & Reconciled GEDCOM PR plans + Admin-Only Audit Log', async () => {
  // 1. PR Plan commits voice audio binary, newPeople, photoTags, and reconciledGedcom
  const plan = buildPrPlanFromDraft({
    stories: {
      '@I3@': [{
        id: 'st_voice',
        title: 'Porch Memories',
        body: 'Recorded audio clip.',
        audioDataUrl: 'data:audio/webm;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZw==',
      }],
    },
    newPeople: [{ id: '@I99@', name: 'Sofia /Sullivan/', given: 'Sofia', surname: 'Sullivan', sex: 'F' }],
    photoTags: { '@I3@::portrait': [{ xPct: 48, yPct: 32, personId: '@I3@', label: 'Elena Sullivan' }] },
    reconciledGedcom: BASE_GED,
  }, { name: 'Editor', email: 'editor@example.com' });
  assert.ok(plan.commits.some(c => c.path.startsWith('media/audio/') && Boolean(c.contentBase64)));
  assert.ok(plan.commits.some(c => c.kind === 'newPeople' && c.path.startsWith('patches/new-people-')));
  assert.ok(plan.commits.some(c => c.kind === 'photoTags' && c.path.startsWith('patches/photo-tags-')));
  assert.ok(plan.commits.some(c => c.kind === 'gedcom' && c.path === 'tree.ged'));
  // Ensure inline base64 audio blob was stripped from story JSON and replaced with audioPath!
  const storyCommit = plan.commits.find(c => c.kind === 'stories');
  assert.ok(storyCommit && !storyCommit.contentUtf8.includes('data:audio/webm'));
  assert.ok(storyCommit.contentUtf8.includes('media/audio/'));

  // 2. Admin-only GET /api/vaults/:vaultId/audit endpoint + automatic logging on invite
  const store = createMemoryStore();
  await store.createVault({
    vaultId: 'audit-vault',
    title: 'Audit Test Vault',
    repo: 'octo/audit-vault',
    defaultBranch: 'main',
    admins: ['admin@example.com'],
    invites: ['member@example.com'],
    createdBy: 'admin@example.com',
  });

  const handler = createBridgeHandler({
    store,
    verifyToken: async (tok) => {
      if (tok === 'admin-tok') return { email: 'admin@example.com', name: 'Admin', uid: 'u1' };
      if (tok === 'member-tok') return { email: 'member@example.com', name: 'Member', uid: 'u2' };
      throw new Error('bad token');
    },
  });
  const srv = http.createServer(handler);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;

  try {
    // Contributor is blocked from Admin Audit Log (403)
    const rForbidden = await fetch(`http://127.0.0.1:${port}/api/vaults/audit-vault/audit`, {
      headers: { Authorization: 'Bearer member-tok' },
    });
    assert.equal(rForbidden.status, 403);

    // Admin invites a new relative -> automatically appends audit log entry
    const rInv = await fetch(`http://127.0.0.1:${port}/api/vaults/audit-vault/invites`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-tok', 'Content-Type': 'application/json' },
      body: JSON.stringify({ invites: [{ email: 'cousin@example.com', role: 'contributor' }] }),
    });
    assert.equal(rInv.status, 201);

    // Admin reads Audit Log -> sees invite_members event
    const rAudit = await fetch(`http://127.0.0.1:${port}/api/vaults/audit-vault/audit`, {
      headers: { Authorization: 'Bearer admin-tok' },
    });
    assert.equal(rAudit.status, 200);
    const auditData = await rAudit.json();
    assert.ok(Array.isArray(auditData.events) && auditData.events.length >= 1);
    assert.equal(auditData.events[0].action, 'member_invited');
    assert.equal(auditData.events[0].actor, 'admin@example.com');
  } finally {
    srv.close();
  }
});

test('Link/Unlink Existing Relatives & Merge Duplicate People preserve stories, events & family links', () => {
  const tree = parseGedcom(BASE_GED, 'sample.ged', { vaultId: 'sample' });
  const standalone = createPersonInTree(tree, { given: 'David', surname: 'Mercer', sex: 'M', birthDate: '1966' }, { type: 'standalone' }).person;
  const linked = linkExistingPeople(tree, '@I3@', standalone.id, 'spouse', { marriageDate: '1994' });
  assert.ok(linked.family, 'Created family link between Elena and David');
  assert.ok(tree.individuals.get('@I3@').fams.includes(linked.family.id));
  assert.ok(standalone.fams.includes(linked.family.id));

  // Unlink cleanly
  const unlinked = unlinkExistingRelation(tree, '@I3@', standalone.id);
  assert.ok(unlinked.removed >= 1);
  assert.ok(!standalone.fams.includes(linked.family.id));

  // Merge duplicate Elena into @I3@ without losing stories or notes
  const dupElena = createPersonInTree(tree, { given: 'Elena', surname: 'Sullivan', sex: 'F', preferredName: 'Lena', note: 'Duplicate note' }, { type: 'standalone' }).person;
  dupElena.stories.push({ id: 'dup-s1', title: 'Duplicate Story', body: 'Saved from duplicate profile.' });
  const beforeSize = tree.individuals.size;
  mergeDuplicatePeople(tree, '@I3@', dupElena.id);
  assert.equal(tree.individuals.size, beforeSize - 1);
  assert.equal(tree.individuals.has(dupElena.id), false);
  const kept = tree.individuals.get('@I3@');
  assert.equal(kept.preferredName, 'Lena');
  assert.ok(kept.stories.some(s => s.id === 'dup-s1'), 'Preserved duplicate stories');
  assert.ok(kept.notes.includes('Duplicate note'), 'Preserved duplicate notes');
});

test('Zero-conflict concurrent PR manifest merge & optional email notifications on invites/PRs', async () => {
  // 1. Pure union-merge of concurrent tree.manifest.json files
  const merged = mergeManifestJson(
    { vaultId: 'v1', files: { stories: ['stories/a.json'], portraits: { '@I1@': 'media/portraits/I1.jpg' } } },
    { vaultId: 'v1', files: { stories: ['stories/b.json'], newPeople: ['patches/np-1.json'], portraits: { '@I2@': 'media/portraits/I2.jpg' } } },
  );
  assert.deepEqual(merged.files.stories, ['stories/a.json', 'stories/b.json']);
  assert.deepEqual(merged.files.newPeople, ['patches/np-1.json']);
  assert.equal(merged.files.portraits['@I1@'], 'media/portraits/I1.jpg');
  assert.equal(merged.files.portraits['@I2@'], 'media/portraits/I2.jpg');

  // 2. Simulated 409 merge conflict in createGitHubClient.mergePullRequest auto-resolves & retries
  let mergeAttempts = 0;
  let putManifestCount = 0;
  const mockGh = createGitHubClient({
    token: 'test-tok',
    fetcher: async (url, opts = {}) => {
      if (url.endsWith('/pulls/12/merge') && opts.method === 'PUT') {
        mergeAttempts++;
        if (mergeAttempts === 1) return { ok: false, status: 409, text: async () => 'Merge conflict' };
        return { ok: true, status: 200, json: async () => ({ merged: true, sha: 'abc123' }) };
      }
      if (url.endsWith('/pulls/12')) {
        return { ok: true, status: 200, json: async () => ({ head: { ref: 'contrib/alice' }, base: { ref: 'main' } }) };
      }
      if (url.includes('/contents/tree.manifest.json?ref=main')) {
        const raw = JSON.stringify({ vaultId: 'v1', files: { stories: ['stories/base.json'], portraits: {} } });
        return { ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => Buffer.from(raw), json: async () => ({ sha: 'sha-base' }) };
      }
      if (url.includes('/contents/tree.manifest.json?ref=contrib%2Falice')) {
        const raw = JSON.stringify({ vaultId: 'v1', files: { stories: ['stories/head.json'], portraits: {} } });
        return { ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => Buffer.from(raw), json: async () => ({ sha: 'sha-head' }) };
      }
      if (url.includes('/contents/tree.manifest.json') && opts.method === 'PUT') {
        putManifestCount++;
        const parsed = JSON.parse(Buffer.from(JSON.parse(opts.body).content, 'base64').toString('utf8'));
        assert.deepEqual(parsed.files.stories, ['stories/base.json', 'stories/head.json']);
        return { ok: true, status: 200, json: async () => ({ commit: { sha: 'resolved' } }) };
      }
      return { ok: false, status: 404, text: async () => 'Not found' };
    },
  });
  const res = await mockGh.mergePullRequest('owner/repo', 12);
  assert.equal(res.merged, true);
  assert.equal(res.autoReconciledManifest, true);
  assert.equal(mergeAttempts, 2);
  assert.equal(putManifestCount, 1);

  // 3. Optional email hook fires on invite without breaking unconfigured deployments
  const sentEmails = [];
  const store = createMemoryStore();
  await store.createVault({
    vaultId: 'mail-v',
    title: 'Mail Test Vault',
    repo: 'o/r',
    defaultBranch: 'main',
    admins: ['admin@example.com'],
    createdBy: 'admin@example.com',
  });
  const handler = createBridgeHandler({
    store,
    github: { hasToken: false },
    verifyToken: async () => ({ email: 'admin@example.com', name: 'Admin', uid: 'u1' }),
    sendEmail: async (payload) => { sentEmails.push(payload); return { sent: true }; },
    publicConfig: { emailNotificationsEnabled: true },
  });
  const srv = http.createServer(handler);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  try {
    const cfgRes = await fetch(`http://127.0.0.1:${srv.address().port}/api/config`);
    const cfgBody = await cfgRes.json();
    assert.equal(cfgRes.status, 200);
    assert.equal(cfgBody.emailNotificationsEnabled, true);

    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/vaults/mail-v/invites`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
      body: JSON.stringify({ invites: [{ email: 'sister@example.com', role: 'contributor' }] }),
    });
    const body = await r.json();
    assert.equal(r.status, 201);
    assert.equal(body.emailedCount, 1);
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].to, 'sister@example.com');
  } finally {
    srv.close();
  }
});

test('5x7 Greeting Card Insert HTML, PWA manifest/SW privacy boundary, and static /templates/ route', async () => {
  const cardHtml = buildGreetingCardInsertHtml({
    title: 'The Shire Archive',
    subtitle: 'Centered on Frodo Baggins',
    shareUrl: 'https://family-tree-studio.cloud.run/?vaults=shire-demo',
  });
  assert.ok(cardHtml.includes('size: 5in 7in'), 'Uses exact 5x7 print page size');
  assert.ok(cardHtml.includes('<svg'), 'Embeds crisp QR SVG');
  assert.ok(cardHtml.includes('The Shire Archive'));

  const rootDir = path.resolve(new URL('..', import.meta.url).pathname);
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  const swText = fs.readFileSync(path.join(rootDir, 'sw.js'), 'utf8');
  assert.ok(swText.includes("url.pathname.startsWith('/api/')"), 'Service worker strictly excludes /api/ routes');

  const handler = createBridgeHandler({
    store: createMemoryStore(),
    github: { hasToken: false },
    verifyToken: async () => { throw new Error('unauth'); },
    staticDir: rootDir,
  });
  const srv = http.createServer(handler);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  try {
    const rTpl = await fetch(`http://127.0.0.1:${port}/templates/family-tree-blank-template.csv`);
    assert.equal(rTpl.status, 200);
    assert.ok((await rTpl.text()).includes('Person ID,Full Name'));
    const rPwa = await fetch(`http://127.0.0.1:${port}/manifest.webmanifest`);
    assert.equal(rPwa.status, 200);
  } finally {
    srv.close();
  }
});

test('Newspaper & Obituary Scan OCR parser extracts birth, death, cemetery burial, military, marriage & relatives', () => {
  const sampleObit = `
    ARTHUR SULLIVAN — Obituary
    Arthur Sullivan, 76, born March 15, 1938 in Chicago, Illinois, passed away peacefully
    on November 10, 2014 in Chicago, Illinois. He served in the U.S. Navy during the Korean War.
    He married Clara Alvarez on December 21, 1963 in Chicago, Illinois.
    Interment will be at Graceland Cemetery, Chicago, Illinois.
    Survived by his beloved wife Clara Alvarez and daughter Elena Sullivan.
  `;
  const parsed = parseHistoricalDocumentText(sampleObit, { personName: 'Arthur Sullivan' });
  assert.equal(parsed.docType, 'obituary');
  assert.ok(parsed.events.some(e => e.tag === 'BIRT' && e.date.includes('1938')), 'Extracts birth date');
  assert.ok(parsed.events.some(e => e.tag === 'DEAT' && e.date.includes('2014')), 'Extracts death date');
  assert.ok(parsed.events.some(e => e.tag === 'BURI' && e.place.includes('Graceland Cemetery')), 'Extracts burial cemetery');
  assert.ok(parsed.events.some(e => e.tag === 'MARR' && e.date.includes('1963')), 'Extracts marriage');
  assert.ok(parsed.events.some(e => e.tag === 'MILT' && /Navy/i.test(e.value)), 'Extracts military branch');
  assert.ok(parsed.mentionedRelatives.some(r => r.includes('Clara Alvarez')), 'Extracts surviving relatives');
});

test('Live Voice Oral History transcript extractor detects year, city & structured life facts', () => {
  const spoken = 'I remember Grandpa moved to Denver, Colorado in 1968 and worked as a machinist after he served in the U.S. Air Force.';
  const res = extractVoiceTranscriptFacts(spoken, { personName: 'Arthur Sullivan' });
  assert.equal(res.suggestedDate, '1968');
  assert.ok(res.suggestedPlace.includes('Denver'), 'Detects spoken city');
  assert.ok(res.facts.length >= 1, 'Extracts timeline facts from spoken story');
});

test('Offline batch OCR script (scripts/ocr-scans-to-sidecars.py) emits valid non-destructive sidecars without editing tree.ged', () => {
  const rootDir = path.resolve(new URL('..', import.meta.url).pathname);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fts-ocr-test-'));
  try {
    const gedPath = path.join(tmpDir, 'tree.ged');
    const txtDir = path.join(tmpDir, 'texts');
    const outDir = path.join(tmpDir, 'vault');
    fs.mkdirSync(txtDir, { recursive: true });
    fs.writeFileSync(gedPath, BASE_GED, 'utf8');
    fs.writeFileSync(
      path.join(txtDir, 'Sullivan-Arthur - 2014 obituary clipping.txt'),
      'Arthur Sullivan passed away on November 10, 2014 in Chicago, Illinois. Buried at Graceland Cemetery, Chicago, Illinois. Veteran of U.S. Navy.',
      'utf8',
    );

    const stdout = execFileSync('python3', [
      path.join(rootDir, 'scripts/ocr-scans-to-sidecars.py'),
      '--ged', gedPath,
      '--text-dir', txtDir,
      '--out', outDir,
    ], { encoding: 'utf8' });

    const summary = JSON.parse(stdout.trim());
    assert.equal(summary.processed, 1);
    assert.equal(summary.matched, 1);
    const stories = JSON.parse(fs.readFileSync(path.join(outDir, 'stories/ocr-scans.json'), 'utf8'));
    const patches = JSON.parse(fs.readFileSync(path.join(outDir, 'patches/ocr-facts.json'), 'utf8'));
    assert.ok(Array.isArray(stories['@I1@']) && stories['@I1@'].length === 1);
    assert.ok(patches['@I1@']?.events?.some(e => e.tag === 'BURI' && e.place.includes('Graceland Cemetery')));
    assert.equal(fs.readFileSync(gedPath, 'utf8'), BASE_GED, 'Master tree.ged remains 100% untouched');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});


