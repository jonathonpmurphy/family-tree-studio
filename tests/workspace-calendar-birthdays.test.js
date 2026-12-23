import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseGedcom } from '../src/core/gedcom-parser.js';
import {
  SCOPES,
  WORKSPACE_SCOPE_GROUPS,
  setGoogleClientId,
  getSavedGoogleClientId,
  isServerConfiguredGoogleClientId,
  setAccessToken,
  hasValidAccessToken,
  getGrantedWorkspaceScopes,
  clearAccessToken,
  detectBulkSyncBirthdayYears,
  parseBirthdayEventRecord,
  importBirthdaysFromGoogleCalendar,
  exportBirthdaysStarterSheetCsv,
  exportBirthdaysToGoogleSheet,
} from '../src/integrations/google-workspace.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const SAMPLE_TREE_GED = `0 HEAD
1 GEDC
2 VERS 5.5.1
0 @I1@ INDI
1 NAME Abraham /Hollis/
1 SEX M
0 @I2@ INDI
1 NAME Alan /Caldwell/
1 SEX M
1 BIRT
2 DATE 1955
0 @I3@ INDI
1 NAME Claire /Sullivan/
1 SEX F
1 BIRT
2 DATE 12 JUN 1990
0 @I4@ INDI
1 NAME James /Sullivan/
1 SEX M
1 BIRT
2 DATE 1863
1 DEAT
2 DATE 1935
0 @I5@ INDI
1 NAME James Patrick /Sullivan/
1 SEX M
1 BIRT
2 DATE 28 MAR 1958
0 @I6@ INDI
1 NAME Marem /Hollis/
1 SEX F
0 @I7@ INDI
1 NAME Kailey /Hollis/
1 SEX F
0 @I8@ INDI
1 NAME Dean /Bennett/
1 SEX M
1 BIRT
2 DATE 23 JUN 1984
0 TRLR`;

test('Incremental Workspace OAuth tracks per-feature scope grants and server-configured Client ID cleanly', () => {
  assert.ok(SCOPES.includes('https://www.googleapis.com/auth/calendar.calendarlist.readonly'));
  assert.ok(WORKSPACE_SCOPE_GROUPS.calendar.includes('https://www.googleapis.com/auth/calendar.events.readonly'));
  assert.ok(WORKSPACE_SCOPE_GROUPS.calendar.includes('https://www.googleapis.com/auth/calendar.calendarlist.readonly'));
  assert.equal(WORKSPACE_SCOPE_GROUPS.calendar.includes('https://www.googleapis.com/auth/documents'), false);

  clearAccessToken();
  setAccessToken('tok_cal_only', 3600, WORKSPACE_SCOPE_GROUPS.calendar);
  assert.equal(hasValidAccessToken(), true);
  assert.equal(hasValidAccessToken(WORKSPACE_SCOPE_GROUPS.calendar), true);
  assert.equal(hasValidAccessToken(WORKSPACE_SCOPE_GROUPS.docs), false, 'Calendar-only token must NOT satisfy Docs scope');
  assert.equal(getGrantedWorkspaceScopes().length, 2);

  // Incremental addition of Sheets scopes preserves previously granted Calendar scopes
  setAccessToken('tok_cal_and_sheets', 3600, WORKSPACE_SCOPE_GROUPS.sheets);
  assert.equal(hasValidAccessToken(WORKSPACE_SCOPE_GROUPS.calendar), true);
  assert.equal(hasValidAccessToken(WORKSPACE_SCOPE_GROUPS.sheets), true);
  assert.equal(hasValidAccessToken(WORKSPACE_SCOPE_GROUPS.docs), false);

  clearAccessToken();
  assert.equal(hasValidAccessToken(), false);
  assert.equal(getGrantedWorkspaceScopes().length, 0);

  // Server-configured public Client ID detection
  setGoogleClientId('1234567890-demo.apps.googleusercontent.com', { fromServer: true });
  assert.equal(isServerConfiguredGoogleClientId(), true);
  assert.equal(getSavedGoogleClientId(), '1234567890-demo.apps.googleusercontent.com');
  setGoogleClientId('', { fromServer: true });
});

test('detectBulkSyncBirthdayYears strips bulk post-2006 contact-sync waves while keeping real pre-2006 & unique child years', () => {
  const raw = [
    // 4 real friends born in 1985 -> MUST NOT be stripped (< 2006)
    { eventType: 'birthday', summary: "Owen Sullivan's birthday", start: { date: '1985-06-19' } },
    { eventType: 'birthday', summary: "Nora Sullivan's birthday", start: { date: '1985-03-05' } },
    { eventType: 'birthday', summary: "Clay Dawson's birthday", start: { date: '1985-03-01' } },
    { eventType: 'birthday', summary: "Mike Grant's birthday", start: { date: '1985-03-20' } },
    // 1 unique child born in 2020 -> MUST NOT be stripped (count = 1)
    { eventType: 'birthday', summary: "Clara Sullivan's birthday", start: { date: '2020-03-30' } },
    // 3 contacts bulk-synced in 2023 -> MUST be stripped (>= 2006 & count >= 3)
    { eventType: 'birthday', summary: "Dad Arthur's birthday", start: { date: '2023-08-06' } },
    { eventType: 'birthday', summary: "Alan Caldwell's birthday", start: { date: '2023-08-10' } },
    { eventType: 'birthday', summary: "Mary Caldwell's birthday", start: { date: '2023-08-03' } },
  ];

  const bulk = detectBulkSyncBirthdayYears(raw);
  assert.equal(bulk.has(2023), true, '2023 bulk-sync wave should be flagged');
  assert.equal(bulk.has(1985), false, 'Pre-2006 real birth year cohort must never be flagged as sync wave');
  assert.equal(bulk.has(2020), false, 'Unique post-2006 child birth year must be preserved');

  const clara = parseBirthdayEventRecord(raw[4], { id: 'primary', primary: true }, bulk);
  assert.equal(clara.displayDate, '30 Mar 2020');
  assert.equal(clara.year, 2020);

  const alan = parseBirthdayEventRecord(raw[6], { id: 'primary', primary: true }, bulk);
  assert.equal(alan.displayDate, '10 Aug');
  assert.equal(alan.year, null, 'Bulk-sync year 2023 must be stripped to Month + Day only');

  const owen = parseBirthdayEventRecord(raw[0], { id: 'primary', primary: true }, bulk);
  assert.equal(owen.displayDate, '19 Jun 1985');
});

test('parseBirthdayEventRecord handles shared calendars, ordinal ages, parties, anniversaries, and noise tasks', () => {
  const bulk = new Set([2023]);
  const sharedMeta = { id: 'shared@group.calendar.google.com', summary: 'Family Shared', primary: false };

  const sam = parseBirthdayEventRecord({ summary: "Samuel's Birthday", start: { dateTime: '2018-06-05T09:00:00-06:00' } }, sharedMeta, bulk);
  assert.equal(sam.name, 'Samuel');
  assert.equal(sam.displayDate, '5 Jun');
  assert.equal(sam.year, null, 'Non-native event start year should not be assumed as birth year');
  assert.equal(sam.isPartyOrApprox, false);
  assert.equal(sam.isSharedCalendar, true);

  const lilah = parseBirthdayEventRecord({ summary: "Lilah's 4th Birthday", start: { date: '2024-10-05' } }, sharedMeta, bulk);
  assert.equal(lilah.name, 'Lilah');
  assert.equal(lilah.year, 2020);
  assert.equal(lilah.displayDate, '5 Oct 2020');

  const zoom = parseBirthdayEventRecord({ summary: 'Maya’s Bday', description: 'Join Zoom Meeting', start: { date: '2020-10-17' } }, sharedMeta, bulk);
  assert.equal(zoom.name, 'Maya');
  assert.equal(zoom.isPartyOrApprox, true, 'Zoom invite should be marked approximate');

  // Anniversaries, generic self-banners, and planning tasks must be excluded
  assert.equal(parseBirthdayEventRecord({ eventType: 'birthday', birthdayProperties: { type: 'anniversary' }, summary: "Elena's anniversary", start: { date: '2023-12-31' } }, sharedMeta, bulk), null);
  assert.equal(parseBirthdayEventRecord({ eventType: 'birthday', summary: 'Happy birthday!', start: { date: '1985-06-19' } }, sharedMeta, bulk), null);
  assert.equal(parseBirthdayEventRecord({ summary: "Plan Clara's birthday", start: { date: '2021-02-20' } }, sharedMeta, bulk), null);
});

test('importBirthdaysFromGoogleCalendar scans primary + shared calendars, upgrades year-only tree dates, matches aliases & exports Starter Sheet', async () => {
  const tree = parseGedcom(SAMPLE_TREE_GED, 'sample.ged');
  const seenScopes = [];

  const mockApi = async (url, init, opts) => {
    if (opts?.scopes) seenScopes.push(opts.scopes);
    if (url.includes('/users/me/calendarList')) {
      return {
        items: [
          { id: 'primary', summary: 'archivist@example.com', primary: true, accessRole: 'owner' },
          { id: 'shared_fam@group.calendar.google.com', summary: 'Shared Family', primary: false, accessRole: 'owner' },
          { id: 'en.usa#holiday@group.v.calendar.google.com', summary: 'US Holidays', primary: false, accessRole: 'reader' },
        ],
      };
    }
    if (url.includes('/calendars/primary/events?eventTypes=birthday')) {
      return {
        items: [
          { id: 'e1', eventType: 'birthday', summary: "Abe Hollis's birthday", start: { date: '1980-08-15' } },
          { id: 'e2', eventType: 'birthday', summary: "Alan Caldwell's birthday", start: { date: '2023-08-10' } },
          { id: 'e3', eventType: 'birthday', summary: "Mary Caldwell's birthday", start: { date: '2023-08-03' } },
          { id: 'e4', eventType: 'birthday', summary: "Bev Caldwell's birthday", start: { date: '2023-05-14' } },
          { id: 'e5', eventType: 'birthday', summary: "James Sullivan's birthday", start: { date: '1958-03-28' } },
          { id: 'e6', eventType: 'birthday', summary: "Maren Hollis's birthday", start: { date: '2011-08-18' } },
          { id: 'e7', eventType: 'birthday', summary: "Kaliey Hollis's birthday", start: { date: '2023-10-24' } },
          { id: 'e8', eventType: 'birthday', summary: "Dean Bennett's birthday", start: { date: '1994-06-23' } },
        ],
      };
    }
    if (url.includes('shared_fam') && url.includes('q=birthday')) {
      return {
        items: [
          { id: 's1', summary: "Elena's Birthday", start: { dateTime: '2018-05-06T09:00:00-06:00' } },
          { id: 's2', summary: "Samuel's Birthday", start: { dateTime: '2018-06-05T09:00:00-06:00' } },
        ],
      };
    }
    if (url.endsWith('/v4/spreadsheets')) {
      return { spreadsheetId: 'bday_sheet_1', sheets: [{ properties: { title: 'Birthdays' } }] };
    }
    if (url.includes('/values/')) {
      return { updatedRows: 3 };
    }
    return { items: [] };
  };

  const result = await importBirthdaysFromGoogleCalendar(tree, {}, mockApi);

  // Scanned Primary + Shared Family, skipped US Holidays
  assert.equal(result.scannedCalendars.length, 2);
  assert.ok(seenScopes.every(s => s.includes('https://www.googleapis.com/auth/calendar.events.readonly')));

  // Abe Hollis -> Abraham Hollis (missing in tree -> 15 Aug 1980)
  const abe = result.missingInTree.find(x => x.personId === '@I1@');
  assert.ok(abe, 'Abe Hollis should match Abraham Hollis');
  assert.equal(abe.proposedDate, '15 Aug 1980');

  // Alan Caldwell had year-only 1955 in tree + bulk-sync 2023 in cal -> cleanly upgraded to "10 Aug 1955"!
  const alan = result.missingInTree.find(x => x.personId === '@I2@');
  assert.ok(alan, 'Alan Caldwell should match Alan Caldwell');
  assert.equal(alan.proposedDate, '10 Aug 1955');
  assert.equal(alan.upgradedFromYearOnly, true);

  // Maren -> Marem Hollis (1-edit typo match + unique child year 2011 preserved!)
  const maren = result.missingInTree.find(x => x.personId === '@I6@');
  assert.ok(maren, 'Maren should fuzzy-match Marem via 1-edit tolerance');
  assert.equal(maren.proposedDate, '18 Aug 2011');

  // Kaliey -> Kailey Hollis (adjacent transposition match + bulk-sync 2023 stripped -> "24 Oct")
  const kailey = result.missingInTree.find(x => x.personId === '@I7@');
  assert.ok(kailey, 'Kaliey should fuzzy-match Kailey via transposition tolerance');
  assert.equal(kailey.proposedDate, '24 Oct');

  // James Sullivan matched living 1958 James Patrick Sullivan (alreadyMatched), NOT deceased 1863 James Sullivan!
  const james = result.alreadyMatched.find(x => x.personId === '@I5@');
  assert.ok(james, 'Living James Patrick Sullivan (1958) must beat 1863 deceased James Sullivan');

  // Dean Bennett (tree 1984 vs cal 1994) flagged in mismatches
  const dean = result.mismatches.find(x => x.personId === '@I8@');
  assert.ok(dean, 'Year conflict on Dean Bennett should appear in mismatches');

  // Elena & Samuel from shared calendar appear in notInTree with likelyFamily = true
  const elena = result.notInTree.find(x => x.name === 'Elena');
  const samuel = result.notInTree.find(x => x.name === 'Samuel');
  assert.ok(elena && elena.likelyFamily === true && elena.displayDate === '6 May');
  assert.ok(samuel && samuel.likelyFamily === true && samuel.displayDate === '5 Jun');

  // CSV + Google Sheet Starter export
  const csv = exportBirthdaysStarterSheetCsv([elena, samuel]);
  assert.ok(csv.startsWith('Person ID,Full Name,Nickname,Sex,Birth Date,'));
  assert.ok(csv.includes('C1,Elena,,,6 May'));
  assert.ok(csv.includes('C2,Samuel,,,5 Jun'));

  const gsheet = await exportBirthdaysToGoogleSheet([elena, samuel], { title: 'Family Birthdays' }, mockApi);
  assert.equal(gsheet.spreadsheetId, 'bday_sheet_1');
  assert.equal(gsheet.rowCount, 2);

  // Verify Integrations modal hides manual Client ID box when server-configured and wires Birthday Importer
  const modalSrc = fs.readFileSync(path.join(ROOT, 'src/features/integrations-modal.js'), 'utf8');
  assert.ok(modalSrc.includes('isServerConfiguredGoogleClientId()'));
  assert.ok(modalSrc.includes('ws-import-gcal-birthdays'));
  assert.ok(modalSrc.includes('ws-bday-stage'));
  assert.ok(modalSrc.includes('ws-bday-gsheet'));
});
