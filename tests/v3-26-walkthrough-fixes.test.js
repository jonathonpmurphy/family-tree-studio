import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { parseGedcom } from '../src/core/gedcom-parser.js';
import { computeAgeAtDate, computeAtYourAgeMirror } from '../src/core/analytics.js';
import { federateVaults, applyVaultSidecars } from '../src/core/vault-merger.js';
import { VaultRegistry } from '../src/providers/vault-registry.js';
import { resolveVaultRole, canAdministerVault, canContributeToVault } from '../src/features/settings-modal.js';
import { resolvePortraitPermission } from '../src/core/portrait-policy.js';
import {
  importSheetToGedcom,
  importPetsSheetToSidecar,
  parseXlsxWorkbookTabs,
  cleanImportedSheetTitle,
  isPetsCsvTable,
} from '../src/core/sheet-importer.js';
import {
  extractZipEntries,
  normalizeContactsInputFiles,
  appleDateToBirthdayIso,
} from '../src/core/abbu-parser.js';
import { auditContactsAgainstTree } from '../src/integrations/family-utilities.js';
import { buildVCardSuggestions, parseVCardText } from '../src/core/profile-importers.js';
import {
  cleanBirthdaySubjectName,
  resolveSelfPersonInTree,
  resolveKinshipBirthdayTarget,
  importBirthdaysFromGoogleCalendar,
} from '../src/integrations/google-workspace.js';
import { createBridgeHandler } from '../backend/bridge-app.mjs';
import { createMemoryStore } from '../backend/firestore-store.mjs';
import { buildZipUint8Array } from '../src/core/zip-exporter.js';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);

test('1. Child Age & At-Your-Age Mirror never clamps children under 10 to age 10', () => {
  // Child born 10 Jun 2020 -> age 6 in Dec 2026 (5 before June 10, 2026)
  assert.equal(computeAgeAtDate({ year: 2020, month: 6, day: 10 }, { year: 2026, month: 12, day: 23 }), 6);
  assert.equal(computeAgeAtDate({ year: 2020, month: 6, day: 10 }, { year: 2026, month: 5, day: 15 }), 5);
  // Toddler born 29 Jan 2023 -> age 3 in Dec 2026
  assert.equal(computeAgeAtDate({ year: 2023, month: 1, day: 29 }, { year: 2026, month: 12, day: 23 }), 3);

  const ged = `0 HEAD
1 GEDC
2 VERS 5.5.1
0 @I1@ INDI
1 NAME Claire Paige /Sullivan/
1 SEX F
1 BIRT
2 DATE 26 SEP 1985
2 PLAC Pittsburgh, Pennsylvania, USA
1 RESI
2 DATE 1991
2 PLAC Foresthill, California, USA
0 @I2@ INDI
1 NAME Maya Leigh /Hollis/
1 SEX F
1 BIRT
2 DATE 10 JUN 2020
0 TRLR`;
  const tree = parseGedcom(ged, 'sullivan.ged');

  const mirror = computeAtYourAgeMirror(tree, '@I2@', '@I1@', {
    referenceDate: new Date('2026-12-23T12:00:00Z'),
  });
  assert.ok(mirror, 'Mirror should render for age 6');
  assert.equal(mirror.age, 6, 'Age must stay 6 — never clamped to 10');
  assert.equal(mirror.targetYear, 1991, '1985 + 6 must target 1991, not 1995');
  assert.equal(mirror.photoWindowLabel, '±1–2 yrs');
  assert.ok(mirror.highlights.some(h => (h.place || '').includes('Foresthill') || (h.label || '').includes('Residence')));
  assert.ok(!mirror.highlights.some(h => (h.label || '').toLowerCase() === 'birth'), 'Age 6 mirror should not pick BIRT event');
});

test('2. VaultRegistry auto-hides LOTR Demo on real trees, blocks demo bridges/edits, and routes federated edits', () => {
  const reg = new VaultRegistry();
  // Register mock demo vault
  reg._registerLoadedVault({
    id: 'shire-demo',
    label: 'The Shire (LOTR Demo)',
    kind: 'demo',
    manifest: { vaultId: 'shire-demo', title: 'The Shire' },
    tree: parseGedcom(`0 HEAD\n1 SOUR Shire\n0 @I1@ INDI\n1 NAME Frodo /Baggins/\n0 TRLR`, 'shire-demo.ged', { vaultId: 'shire-demo', isDemo: true }),
  }, true);
  reg.vaults.get('shire-demo').tree.meta.isDemo = true;

  assert.equal(reg.isDemoVisible(), true);
  assert.equal(resolveVaultRole(reg.getActive(), null), 'demo');
  assert.equal(canAdministerVault('demo'), false);
  assert.equal(canContributeToVault('demo'), false);
  assert.equal(resolvePortraitPermission(reg.getActive().tree, '@I1@', { role: 'demo' }).mode, 'view_only');

  // Adding any real personal tree auto-hides shire-demo and prevents joining with shire-demo
  const sullivanEntry = reg.addLocalGedcom(
    `0 HEAD\n0 @I1@ INDI\n1 NAME Claire /Sullivan/\n1 SEX F\n0 TRLR`,
    'sullivan.ged',
    'Sullivan Family Tree',
    { persistCache: false }
  );
  assert.ok(sullivanEntry);
  assert.equal(reg.isDemoVisible(), false, 'LOTR Demo must auto-hide when a real tree is loaded');
  assert.equal(reg.listVaults().some(v => v.id === 'shire-demo'), false);
  assert.equal(reg.listFederatableVaults().some(v => v.id === 'shire-demo'), false);

  // Attempting to bridge personal tree to shire-demo is blocked
  reg.addBridge({ left: 'shire-demo:@I1@', right: `${sullivanEntry.id}:@I1@`, type: 'same_person' });
  assert.equal(reg.getBridges().length, 0);

  // Adding a 2nd real tree resolves federated person edits back to their owning vault
  const hollisEntry = reg.addLocalGedcom(
    `0 HEAD\n0 @I9@ INDI\n1 NAME Daniel /Hollis/\n1 SEX M\n0 TRLR`,
    'hollis.ged',
    'Hollis Family Archive',
    { persistCache: false }
  );
  const resolved = reg.resolvePersonVault(`${sullivanEntry.id}:@I1@`);
  assert.equal(resolved.vault.id, sullivanEntry.id);
  assert.equal(resolved.localPersonId, '@I1@');
  assert.equal(resolved.person.surname, 'Sullivan');

  // Explicit Show / Hide LOTR Demo toggle works
  reg._demoStash && reg.vaults.set('shire-demo', reg._demoStash);
  reg.keepDemoAlongsideRealTrees = true;
  assert.equal(reg.isDemoVisible(), true);
  assert.equal(reg.listFederatableVaults().some(v => v.id === 'shire-demo'), false, 'Even when visible, LOTR Demo must never appear in Join Trees');
  reg.hideDemoVault();
  assert.equal(reg.isDemoVisible(), false);
  assert.equal(reg.getActive().id, hollisEntry.id);
});

test('3. Linked-Tree Federation deduplicates shared spouses, children, couple FAMs, and pets automatically', () => {
  const treeA = parseGedcom(`0 HEAD
1 SOUR Sullivan Starter
0 @F1@ FAM
1 HUSB @A2@
1 WIFE @A1@
1 CHIL @A3@
1 CHIL @A4@
0 @A1@ INDI
1 NAME Claire Paige /Sullivan/
1 SEX F
1 BIRT
2 DATE 26 SEP 1985
1 FAMS @F1@
0 @A2@ INDI
1 NAME Daniel /Hollis/
1 SEX M
1 BIRT
2 DATE 1984
1 FAMS @F1@
0 @A3@ INDI
1 NAME Maya Leigh /Hollis/
1 SEX F
1 BIRT
2 DATE 10 JUN 2020
1 FAMC @F1@
0 @A4@ INDI
1 NAME Leo /Hollis/
1 SEX M
1 BIRT
2 DATE 29 JAN 2023
1 FAMC @F1@
0 @A5@ INDI
1 NAME Nora /Caldwell/
1 SEX F
0 TRLR`, 'sullivan.ged', { vaultId: 'sullivan-vault' });

  const treeB = parseGedcom(`0 HEAD
1 SOUR Hollis Archive
0 @FB1@ FAM
1 HUSB @B1@
1 WIFE @B2@
1 MARR
2 DATE 14 OCT 2018
1 CHIL @B3@
1 CHIL @B4@
0 @B1@ INDI
1 NAME Daniel Patrick /Hollis/
1 SEX M
1 BIRT
2 DATE 15 MAR 1984
1 FAMS @FB1@
0 @B2@ INDI
1 NAME Claire /Sullivan/
1 SEX F
1 BIRT
2 DATE 26 SEP 1985
1 FAMS @FB1@
0 @B3@ INDI
1 NAME Maya /Hollis/
1 SEX F
1 BIRT
2 DATE 10 JUN 2020
1 FAMC @FB1@
0 @B4@ INDI
1 NAME Leo Patrick /Hollis/
1 SEX M
1 BIRT
2 DATE 29 JAN 2023
1 FAMC @FB1@
0 @B5@ INDI
1 NAME Victor /Hollis/
1 SEX M
0 TRLR`, 'hollis.ged', { vaultId: 'hollis-vault' });

  applyVaultSidecars(treeA, {
    pets: [{ id: 'p_biscuit_a', name: 'Biscuit', species: 'Dog · Corgi Mix', owners: ['@A1@', '@A2@'], story: 'Adopted in May 2017' }],
  });
  applyVaultSidecars(treeB, {
    pets: [{ id: 'p_biscuit_b', name: 'Biscuit', species: 'Dog', owners: ['@B1@', '@B2@'], story: 'Loves trail walks' }],
  });

  // Bridge ONLY Claire across the two trees: spouse Daniel, kids Maya & Leo, couple FAM, and pet Biscuit must co-merge!
  const joined = federateVaults([treeA, treeB], [
    { left: 'sullivan-vault:@A1@', right: 'hollis-vault:@B2@', type: 'same_person' },
  ]);

  // 5 people in A + 5 people in B - 4 shared nuclear members (Claire, Daniel, Maya, Leo) = 6 unique people!
  assert.equal(joined.stats.people, 6, `Expected 6 unified people, got: ${joined.list.map(p => p.name).join(', ')}`);
  assert.equal(joined.families.size, 1, 'Shared couple family must deduplicate into 1 unified FAM record');
  const unifiedClaire = joined.individuals.get('sullivan-vault:@A1@');
  assert.equal(unifiedClaire.fams.length, 1);
  assert.equal((joined.pets || []).length, 1, 'Shared family pet Biscuit must deduplicate into 1 pet');
});

test('4. Non-admin signed-in users can create isolated Firestore Private Vaults, invite co-admins, auto-merge edits & store public/private feedback', async () => {
  const store = createMemoryStore();
  const publicRepoCommits = [];
  const publicIssues = [];

  const mockGitHub = {
    async getBranchSha() { return 'sha_base_1'; },
    async createBranch() { return { ref: 'refs/heads/feedback-triage' }; },
    async putFile(repo, branch, filePath, { contentUtf8, contentBase64, message }) {
      publicRepoCommits.push({ repo, branch, filePath, message, size: (contentUtf8 || contentBase64 || '').length });
      return { commit: { sha: `sha_${publicRepoCommits.length}` } };
    },
    async createIssue(repo, { title, body, labels }) {
      const issue = { number: publicIssues.length + 1, html_url: `https://github.com/${repo}/issues/${publicIssues.length + 1}`, title, body, labels };
      publicIssues.push(issue);
      return issue;
    },
  };

  const handler = createBridgeHandler({
    store,
    github: mockGitHub,
    publicFeedbackRepo: 'example-org/family-tree-studio',
    appAdminEmails: ['founder@example.com'],
    verifyToken: async (tok) => {
      if (tok === 'tok_claire') return { email: 'csullivan1985@example.com', email_verified: true, name: 'Claire Sullivan', sub: 'uid_claire' };
      if (tok === 'tok_partner') return { email: 'partner@example.com', email_verified: true, name: 'Daniel Hollis', sub: 'uid_partner' };
      if (tok === 'tok_founder') return { email: 'founder@example.com', email_verified: true, name: 'Founder Admin', sub: 'uid_founder' };
      if (tok === 'tok_stranger') return { email: 'stranger@example.com', email_verified: true, name: 'Stranger', sub: 'uid_stranger' };
      throw new Error('Invalid token');
    },
  });

  const server = http.createServer(handler);
  await new Promise(res => server.listen(0, '127.0.0.1', res));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1) Capabilities confirm any signed-in user can create an isolated private cloud vault
    const capRes = await fetch(`${base}/api/vaults/capabilities`, {
      headers: { Authorization: 'Bearer tok_claire' },
    });
    assert.equal(capRes.status, 200);
    const caps = await capRes.json();
    assert.equal(caps.canCreateCloudVault, true);

    // 2) Security boundary preserved: non-admin supplying a custom GitHub token or existing GitHub repo is still blocked (403)
    const ghAbuseRes = await fetch(`${base}/api/vaults/create`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok_claire', 'Content-Type': 'application/json', 'X-GitHub-Token': 'ghp_unauthorized' },
      body: JSON.stringify({
        vaultId: 'bad-vault',
        title: 'Bad Vault',
        repoFiles: [{ path: 'tree.ged', contentUtf8: '0 HEAD\n0 TRLR\n' }],
      }),
    });
    assert.equal(ghAbuseRes.status, 403);

    // 3) Claire creates her own isolated private cloud vault in Firestore without needing GitHub or prior admin status!
    const createRes = await fetch(`${base}/api/vaults/create`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok_claire', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vaultId: 'sullivan-private-archive',
        title: 'Sullivan Family Archive',
        storage: 'firestore',
        repoFiles: [
          {
            path: 'tree.manifest.json',
            contentUtf8: JSON.stringify({
              schema: 'family-tree-studio.vault.v1',
              vaultId: 'sullivan-private-archive',
              title: 'Sullivan Family Archive',
              files: { gedcom: 'tree.ged', stories: [], patches: [], pets: [], portraits: {} },
            }),
          },
          {
            path: 'tree.ged',
            contentUtf8: '0 HEAD\n0 @I1@ INDI\n1 NAME Claire /Sullivan/\n1 SEX F\n0 TRLR\n',
          },
        ],
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.storage, 'firestore');
    assert.equal(created.vaultId, 'sullivan-private-archive');

    // 4) Uninvited user cannot stream files from Claire's private vault (403)
    const strangerFile = await fetch(`${base}/api/vaults/sullivan-private-archive/file/tree.ged`, {
      headers: { Authorization: 'Bearer tok_stranger' },
    });
    assert.equal(strangerFile.status, 403);

    // 5) Claire invites partner@example.com as a co-Admin
    const invRes = await fetch(`${base}/api/vaults/sullivan-private-archive/invites`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok_claire', 'Content-Type': 'application/json' },
      body: JSON.stringify({ invites: [{ email: 'partner@example.com', role: 'admin', personId: '@I1@' }] }),
    });
    assert.equal(invRes.status, 201);

    // 6) Partner (as Admin) submits an edit with autoMerge: true -> immediately live in tree.manifest.json & sidecars!
    const prRes = await fetch(`${base}/api/vaults/sullivan-private-archive/submit-pr`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok_partner', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        autoMerge: true,
        draft: {
          stories: { '@I1@': [{ id: 'st_1', title: 'Appliance Ad Fact', body: 'Grandpa appeared in a kitchen appliance ad.' }] },
        },
      }),
    });
    assert.equal(prRes.status, 201);
    const prData = await prRes.json();
    assert.equal(prData.merged, true);

    const manifestRes = await fetch(`${base}/api/vaults/sullivan-private-archive/file/tree.manifest.json`, {
      headers: { Authorization: 'Bearer tok_partner' },
    });
    assert.equal(manifestRes.status, 200);
    const updatedManifest = await manifestRes.json();
    assert.equal(updatedManifest.files.stories.length, 1);

    const storySidecarRes = await fetch(`${base}/api/vaults/sullivan-private-archive/file/${updatedManifest.files.stories[0]}`, {
      headers: { Authorization: 'Bearer tok_claire' },
    });
    assert.equal(storySidecarRes.status, 200);
    const storySidecar = await storySidecarRes.json();
    assert.equal(storySidecar['@I1@'][0].title, 'Appliance Ad Fact');

    // 7) General Studio App feedback stores directly to public repo (feedback-triage branch + GitHub Issue) & Firestore _app_public
    const fbRes = await fetch(`${base}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: 'ui_polish',
        note: 'Select dropdown height clipped on macOS Chrome',
        screenshotDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        context: { appVersion: '3.26.0', view: { name: 'pedigree' } },
      }),
    });
    assert.equal(fbRes.status, 201);
    const fbJson = await fbRes.json();
    assert.equal(fbJson.ok, true);
    assert.equal(fbJson.repoStored, true);
    assert.equal(publicIssues.length, 1);
    assert.ok(publicRepoCommits.some(c => c.branch === 'feedback-triage' && c.filePath.startsWith('feedback/')));

    // Non-admin cannot read public triage inbox (403); app admin can (200)
    const nonAdminList = await fetch(`${base}/api/feedback`, { headers: { Authorization: 'Bearer tok_claire' } });
    assert.equal(nonAdminList.status, 403);
    const adminList = await fetch(`${base}/api/feedback`, { headers: { Authorization: 'Bearer tok_founder' } });
    assert.equal(adminList.status, 200);
    const inbox = await adminList.json();
    assert.equal(inbox.items.length, 1);
  } finally {
    await new Promise(res => server.close(res));
  }
});

test('5. 2nd Family Pets CSV & multi-tab .xlsx workbook importer extract both People and Family Pets', async () => {
  assert.equal(cleanImportedSheetTitle("Claire's Family Tree Starter — 1. Family Tree (People).csv"), "Claire's Family Tree");

  const peopleCsv = [
    'Person ID,Full Name,Nickname,Sex,Birth Date,Birth Place,Parent 1,Parent 2,Spouse',
    'P1,Claire Paige Sullivan,Claire,F,26 Sep 1985,Pittsburgh PA,Arthur Sullivan,Nora Caldwell,Daniel Hollis',
    'P2,Daniel Patrick Hollis,Dan,M,15 Mar 1984,Denver CO,,,Claire Paige Sullivan',
    'P3,Nora Caldwell,Gram,F,14 May 1958,Foresthill CA,,,Arthur Sullivan',
    'P4,Arthur Sullivan,Pap,M,3 Nov 1956,Morgantown WV,,,Nora Caldwell',
  ].join('\n');

  const petsCsv = [
    'Pet Name,Species / Breed,Owner(s) in Tree,Years / Born,Fun Fact / Favorite Story',
    'Biscuit,Dog · Corgi Mix,Claire Paige Sullivan; Daniel Patrick Hollis,May 2017 – Present,Fell asleep on a walk the day we brought her home',
    'Mochi,Cat · Tuxedo,Nora Caldwell,2019 – Present,Guards the cottage garden',
  ].join('\n');

  assert.equal(isPetsCsvTable(peopleCsv), false);
  assert.equal(isPetsCsvTable(petsCsv), true);

  const built = importSheetToGedcom(peopleCsv, "Claire's Family Tree");
  const tree = parseGedcom(built.gedcom, 'claire.ged');
  const petRes = importPetsSheetToSidecar(petsCsv, tree);
  assert.equal(petRes.pets.length, 2);
  assert.equal(petRes.pets[0].name, 'Biscuit');
  assert.equal(petRes.pets[0].owners.length, 2, 'Biscuit should link to both Claire and Daniel');

  // Build a real multi-tab .xlsx ZIP archive (Tab 1 People + Tab 2 Family Pets) and parse via parseXlsxWorkbookTabs
  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <si><t>Full Name</t></si><si><t>Sex</t></si><si><t>Birth Date</t></si>
  <si><t>Claire Paige Sullivan</t></si><si><t>F</t></si><si><t>26 Sep 1985</t></si>
  <si><t>Pet Name</t></si><si><t>Species / Breed</t></si><si><t>Owner(s) in Tree</t></si>
  <si><t>Biscuit</t></si><si><t>Dog · Corgi Mix</t></si>
</sst>`;
  const workbookXml = `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="1. Family Tree (People)" sheetId="1" r:id="rId1"/>
    <sheet name="2. Family Pets" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`;
  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Target="worksheets/sheet2.xml"/>
</Relationships>`;
  const sheet1Xml = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
  <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>
  <row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>4</v></c><c r="C2" t="s"><v>5</v></c></row>
</sheetData></worksheet>`;
  const sheet2Xml = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
  <row r="1"><c r="A1" t="s"><v>6</v></c><c r="B1" t="s"><v>7</v></c><c r="C1" t="s"><v>8</v></c></row>
  <row r="2"><c r="A2" t="s"><v>9</v></c><c r="B2" t="s"><v>10</v></c><c r="C2" t="s"><v>3</v></c></row>
</sheetData></worksheet>`;

  const enc = new TextEncoder();
  const xlsxZipBytes = buildZipUint8Array([
    { name: 'xl/workbook.xml', data: enc.encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(relsXml) },
    { name: 'xl/sharedStrings.xml', data: enc.encode(sharedStringsXml) },
    { name: 'xl/worksheets/sheet1.xml', data: enc.encode(sheet1Xml) },
    { name: 'xl/worksheets/sheet2.xml', data: enc.encode(sheet2Xml) },
  ]);

  const parsedWb = await parseXlsxWorkbookTabs(xlsxZipBytes, extractZipEntries);
  assert.ok(parsedWb.peopleCsv.includes('Claire Paige Sullivan'));
  assert.ok(parsedWb.petsCsv.includes('Biscuit'));
});

test('6. Google Calendar Birthday Scanner fixes leading titles, resolves Mom/Dad/Pap kinship & isolates spouse email calendars by default', async () => {
  // Leading birthday keyword regression fix
  assert.equal(cleanBirthdaySubjectName('Happy Birthday Mom'), 'Mom');
  assert.equal(cleanBirthdaySubjectName('Birthday: Nora Caldwell'), 'Nora Caldwell');
  assert.equal(cleanBirthdaySubjectName("Mom's 60th Birthday"), 'Mom');
  assert.equal(cleanBirthdaySubjectName('🎂 Dad’s B-day!'), 'Dad');
  assert.equal(cleanBirthdaySubjectName('Maya turns 6'), 'Maya');

  const peopleCsv = [
    'Person ID,Full Name,Nickname,Sex,Birth Date,Parent 1,Parent 2,Spouse',
    'P1,Claire Paige Sullivan,Claire,F,26 Sep 1985,Arthur Sullivan,Nora Caldwell,Daniel Hollis',
    'P2,Daniel Hollis,Dan,M,1984,,,Claire Paige Sullivan',
    'P3,Nora Caldwell,,F,1958,,,Arthur Sullivan',
    'P4,Arthur Sullivan,,M,1956,Walter Sullivan,,Nora Caldwell',
    'P5,Walter Sullivan,Pap,M,1931,,,',
  ].join('\n');
  const tree = parseGedcom(importSheetToGedcom(peopleCsv, 'Sullivan Tree').gedcom, 'sullivan.ged');

  // Self-identification from email csullivan1985@example.com -> Claire Paige Sullivan (b. 1985)
  const self = resolveSelfPersonInTree(tree, { userEmail: 'csullivan1985@example.com' });
  assert.ok(self, 'Should identify Claire Paige Sullivan from csullivan1985@example.com');
  assert.ok(self.name.includes('Claire'));

  assert.equal(resolveKinshipBirthdayTarget(tree, 'Mom', self)?.person?.name, 'Nora Caldwell');
  assert.equal(resolveKinshipBirthdayTarget(tree, 'Dad', self)?.person?.name, 'Arthur Sullivan');
  assert.equal(resolveKinshipBirthdayTarget(tree, 'Pap', self)?.person?.name, 'Walter Sullivan');

  const queriedUrls = [];
  const mockApi = async (url) => {
    queriedUrls.push(url);
    if (url.includes('/users/me/calendarList')) {
      return {
        items: [
          { id: 'csullivan1985@example.com', summary: 'Claire Sullivan', primary: true, accessRole: 'owner' },
          { id: 'addressbook#contacts@group.v.calendar.google.com', summary: 'Birthdays', primary: false, accessRole: 'reader' },
          // Spouse's personal email calendar shared with Claire (even with owner/writer delegation, id is another person's email!)
          { id: 'dhollis@example.com', summary: 'Daniel Hollis', primary: false, accessRole: 'owner' },
        ],
      };
    }
    if (url.includes('addressbook%23contacts') && url.includes('singleEvents=true') && url.includes('timeMin=')) {
      return {
        items: [
          { id: 'c1', summary: 'Happy Birthday Mom', start: { date: '2026-05-14' } },
        ],
      };
    }
    if (url.includes('csullivan1985%40example.com/events?singleEvents=false')) {
      return {
        items: [
          { id: 'm1', summary: "Pap's Birthday", start: { date: '2026-09-02' }, recurrence: ['RRULE:FREQ=YEARLY'] },
        ],
      };
    }
    if (url.includes('dhollis%40example.com')) {
      return {
        items: [
          { id: 'sp1', summary: "Coworker's Birthday", start: { date: '2026-11-11' } },
        ],
      };
    }
    return { items: [] };
  };

  // Default scan: scans Claire's primary + Contacts Birthdays, EXCLUDES dhollis@example.com by default, and upgrades Mom (Nora: 1958 -> 14 May 1958) & Pap (Walter: 1931 -> 2 Sep 1931)!
  const resDefault = await importBirthdaysFromGoogleCalendar(tree, { userEmail: 'csullivan1985@example.com' }, mockApi);
  assert.equal(resDefault.scannedCalendars.some(c => c.id === 'dhollis@example.com'), false, 'Spouse email calendar must not be scanned by default');
  assert.equal(resDefault.allCalendars.length, 3, 'All 3 calendars must be returned for the user calendar chooser');
  assert.equal(resDefault.allCalendars.find(c => c.id === 'dhollis@example.com')?.selected, false);

  const noraUpgrade = resDefault.missingInTree.find(m => m.personName.includes('Nora Caldwell'));
  assert.ok(noraUpgrade, 'Happy Birthday Mom must resolve to Nora Caldwell');
  assert.equal(noraUpgrade.proposedDate, '14 May 1958');

  const papUpgrade = resDefault.missingInTree.find(m => m.personName.includes('Pap') || m.personName.includes('Walter'));
  assert.ok(papUpgrade, "Pap's Birthday must resolve to Walter (Pap) Sullivan");
  assert.equal(papUpgrade.proposedDate, '2 Sep 1931');

  // Explicit user selection: checking dhollis@example.com in calendarIds scans it on demand
  const resCustom = await importBirthdaysFromGoogleCalendar(
    tree,
    { userEmail: 'csullivan1985@example.com', calendarIds: ['dhollis@example.com'] },
    mockApi
  );
  assert.equal(resCustom.scannedCalendars.length, 1);
  assert.equal(resCustom.scannedCalendars[0].id, 'dhollis@example.com');
  assert.ok(resCustom.notInTree.some(n => n.name === 'Coworker'));
});

test('7. macOS Apple Contacts Archive (.abbu) parser reads SQLite AddressBook-v22.abcddb, .abcdp plists & 1604 yearless birthdays', async () => {
  // Apple 1604 yearless sentinel -> --05-14 (never year 1604!)
  const sec1604 = (Date.UTC(1604, 4, 14, 12, 0, 0) - Date.UTC(2001, 0, 1, 0, 0, 0)) / 1000;
  assert.equal(appleDateToBirthdayIso(sec1604), '--05-14');

  const sec1985 = (Date.UTC(1985, 8, 26, 12, 0, 0) - Date.UTC(2001, 0, 1, 0, 0, 0)) / 1000;
  assert.equal(appleDateToBirthdayIso(sec1985), '1985-09-26');

  // Build a real SQLite 3 AddressBook-v22.abcddb + binary plist .abcdp using Python stdlib (sqlite3 + plistlib)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fts-abbu-'));
  const dbPath = path.join(tmpDir, 'AddressBook-v22.abcddb');
  const bplistPath = path.join(tmpDir, 'Person1.abcdp');

  try {
    execFileSync('python3', ['-c', `
import sqlite3, plistlib, datetime
conn = sqlite3.connect(${JSON.stringify(dbPath)})
cur = conn.cursor()
cur.execute("CREATE TABLE ZABCDRECORD (Z_PK INTEGER PRIMARY KEY, ZFIRSTNAME VARCHAR, ZMIDDLENAME VARCHAR, ZLASTNAME VARCHAR, ZNICKNAME VARCHAR, ZORGANIZATION VARCHAR, ZJOBTITLE VARCHAR, ZBIRTHDAY TIMESTAMP, ZBIRTHDAYYEAR INTEGER)")
cur.execute("CREATE TABLE ZABCDEMAILADDRESS (Z_PK INTEGER PRIMARY KEY, ZOWNER INTEGER, ZADDRESS VARCHAR)")
cur.execute("CREATE TABLE ZABCDPHONENUMBER (Z_PK INTEGER PRIMARY KEY, ZOWNER INTEGER, ZFULLNUMBER VARCHAR)")
cur.execute("CREATE TABLE ZABCDPOSTALADDRESS (Z_PK INTEGER PRIMARY KEY, ZOWNER INTEGER, ZSTREET VARCHAR, ZCITY VARCHAR, ZSTATE VARCHAR, ZZIPCODE VARCHAR, ZCOUNTRYNAME VARCHAR)")
cur.execute("INSERT INTO ZABCDRECORD VALUES (1, 'Nora', '', 'Caldwell', 'Gram', 'Foresthill Gardens', 'Master Gardener', ?, 1604)", (${sec1604},))
cur.execute("INSERT INTO ZABCDEMAILADDRESS VALUES (1, 1, 'nora@example.com')")
cur.execute("INSERT INTO ZABCDPOSTALADDRESS VALUES (1, 1, '101 Pine Ln', 'Foresthill', 'CA', '95631', 'USA')")
conn.commit()
conn.close()

with open(${JSON.stringify(bplistPath)}, 'wb') as f:
    plistlib.dump({
        'First': 'Claire',
        'Middle': 'Paige',
        'Last': 'Sullivan',
        'Nickname': 'Claire',
        'Birthday': datetime.datetime(1985, 9, 26, 12, 0, 0),
        'Email': {'values': ['csullivan@example.com']},
        'Address': {'values': [{'City': 'Denver', 'State': 'CO', 'Country': 'USA'}]},
    }, f, fmt=plistlib.FMT_BINARY)
`]);

    const abbuZip = buildZipUint8Array([
      { name: 'Contacts.abbu/Sources/Local/AddressBook-v22.abcddb', data: new Uint8Array(fs.readFileSync(dbPath)) },
      { name: 'Contacts.abbu/Sources/Local/Metadata/Person1.abcdp', data: new Uint8Array(fs.readFileSync(bplistPath)) },
    ]);

    const fakeZipFile = {
      name: 'MacContacts.abbu.zip',
      size: abbuZip.byteLength,
      arrayBuffer: async () => abbuZip.buffer.slice(abbuZip.byteOffset, abbuZip.byteOffset + abbuZip.byteLength),
    };

    const normalized = await normalizeContactsInputFiles([fakeZipFile]);
    assert.equal(normalized.format, 'abbu');
    assert.equal(normalized.contactCount, 2);
    assert.ok(normalized.text.includes('FN:Nora Caldwell'));
    assert.ok(normalized.text.includes('BDAY:--05-14'), 'Yearless 1604 birthday must export as --05-14');
    assert.ok(normalized.text.includes('FN:Claire Paige Sullivan'));
    assert.ok(normalized.text.includes('BDAY:1985-09-26'));

    const ged = `0 HEAD\n0 @I1@ INDI\n1 NAME Nora /Caldwell/\n1 SEX F\n1 BIRT\n2 DATE 1958\n0 @I2@ INDI\n1 NAME Claire Paige /Sullivan/\n1 SEX F\n0 TRLR`;
    const tree = parseGedcom(ged, 'test.ged');
    const contacts = parseVCardText(normalized.text);
    assert.equal(contacts.length, 2);
    assert.equal(contacts.find(c => c.name === 'Nora Caldwell')?.birthday, '14 May');
    const vcardRes = buildVCardSuggestions(tree, normalized.text);
    assert.equal(vcardRes.suggestions.length, 2);

    const audited = auditContactsAgainstTree(tree, normalized.text, normalized.fileName);
    assert.equal(audited.totalContactsParsed, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('8. UI & CSS regressions: select.studio-input has unclipped vertical height & unified tree modal replaces default Load .ged', () => {
  const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  assert.ok(css.includes('select.studio-input'), 'styles.css must define select.studio-input override to prevent vertical text clipping');

  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(!html.includes('>Open .ged<'), 'Top bar button must not default to Open .ged');
  assert.ok(!html.includes('>Load .ged<'), 'Demo banner button must not default to Load .ged');
  assert.ok(html.includes('New / Open Tree'));
  assert.ok(html.includes('+ Start Your Tree'));

  const studioSrc = fs.readFileSync(path.join(ROOT, 'src/features/studio-app.js'), 'utf8');
  assert.ok(studioSrc.includes('openUnifiedNewTreeModal'));
  assert.ok(studioSrc.includes('restoreCachedLocalVaults'));
  assert.ok(studioSrc.includes("window.addEventListener('popstate'"));
});
