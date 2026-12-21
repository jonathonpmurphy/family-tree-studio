import test from 'node:test';
import assert from 'node:assert/strict';

import { parseGedcom } from '../src/core/gedcom-parser.js';
import {
  exportVCard,
  exportCalendarIcs,
  auditContactsAgainstTree,
  exportHouseholdMailingCsv,
  parseExifFromJpegBuffer,
} from '../src/integrations/family-utilities.js';

const REAL_SAMPLE_GED = `0 HEAD
0 @I1@ INDI
1 NAME Alex /Sample/
1 SEX M
1 BIRT
2 DATE 12 Jan 1986
2 PLAC Denver, Colorado, USA
1 RESI
2 DATE 2024
2 PLAC 100 Pine St, Denver, Colorado, USA
1 FAMS @F1@
1 FAMC @F2@
0 @I2@ INDI
1 NAME Jordan /Sample/
1 SEX F
1 BIRT
2 DATE 18 May 1988
2 PLAC Sacramento, California, USA
1 RESI
2 DATE 2024
2 PLAC 100 Pine St, Denver, Colorado, USA
1 FAMS @F1@
0 @I3@ INDI
1 NAME Casey /Sample/
1 SEX M
1 BIRT
2 DATE 4 Jul 1955
2 PLAC Chicago, Illinois, USA
1 RESI
2 DATE 2023
2 PLAC 500 Oak Ave, Phoenix, Arizona, USA
1 FAMS @F2@
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 MARR
2 DATE 15 Jun 2015
2 PLAC Denver, Colorado, USA
0 @F2@ FAM
1 HUSB @I3@
1 CHIL @I1@
0 TRLR`;

test('exportVCard produces valid vCard 3.0 entries with computed kinship notes and birthdays', () => {
  const tree = parseGedcom(REAL_SAMPLE_GED, 'real.ged');
  const vcf = exportVCard(tree, tree.list, { referenceRootId: '@I1@', groupName: 'Sample Family' });
  assert.match(vcf, /BEGIN:VCARD/);
  assert.match(vcf, /FN:Casey Sample/);
  assert.match(vcf, /BDAY:1955-07-04/);
  assert.match(vcf, /CATEGORIES:Sample Family/);
  assert.match(vcf, /Father/);
  assert.match(vcf, /END:VCARD/);
});

test('exportCalendarIcs generates valid recurring yearly birthdays and wedding anniversaries', () => {
  const tree = parseGedcom(REAL_SAMPLE_GED, 'real.ged');
  const ics = exportCalendarIcs(tree, { includeBirthdays: true, includeAnniversaries: true, livingOnly: true });
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /RRULE:FREQ=YEARLY/);
  assert.match(ics, /SUMMARY:.*Alex Sample.*Birthday/);
  assert.match(ics, /SUMMARY:.*Anniversary/);
  assert.match(ics, /END:VCALENDAR/);
});

test('auditContactsAgainstTree detects missing birthdays, birthday mismatches, missing relatives, and extra contacts', () => {
  const tree = parseGedcom(REAL_SAMPLE_GED, 'real.ged');
  const sampleVcf = `BEGIN:VCARD
VERSION:3.0
FN:Alex Sample
BDAY:1986-01-19
END:VCARD
BEGIN:VCARD
VERSION:3.0
FN:Jordan Sample
END:VCARD
BEGIN:VCARD
VERSION:3.0
FN:Morgan Sample
BDAY:1992-09-01
END:VCARD`;

  const report = auditContactsAgainstTree(tree, sampleVcf, 'contacts.vcf');
  assert.equal(report.matchedCount, 2);
  assert.equal(report.birthdayMismatches.length, 1, 'Alex Sample has wrong day in contacts (19 vs 12)');
  assert.equal(report.missingBirthdaysInContacts.length, 1, 'Jordan Sample missing birthday in contacts');
  assert.ok(report.missingFromContacts.some(p => p.name === 'Casey Sample'));
  assert.ok(report.contactsNotInTree.some(c => c.name === 'Morgan Sample'));
});

test('exportHouseholdMailingCsv deduplicates spouses sharing an address into a single household row', () => {
  const tree = parseGedcom(REAL_SAMPLE_GED, 'real.ged');
  const csv = exportHouseholdMailingCsv(tree, { livingOnly: true });
  const lines = csv.trim().split('\n');
  // Header + 2 households (Alex & Jordan combined at 100 Pine St; Casey at 500 Oak Ave)
  assert.equal(lines.length, 3, `Expected 1 header + 2 household rows, got:\n${csv}`);
  assert.match(csv, /Alex & Jordan Sample/);
  assert.match(csv, /Casey Sample/);
});

test('parseExifFromJpegBuffer extracts DateTimeOriginal and GPS coordinates from a minimal valid EXIF JPEG', () => {
  // Construct minimal valid JPEG with APP1 Exif (Little-Endian TIFF) containing DateTimeOriginal & GPS IFD
  const buf = buildSyntheticExifJpeg('2024:07:04 14:30:00', 39.7392, -104.9903);
  const exif = parseExifFromJpegBuffer(buf);
  assert.equal(exif.dateTaken, '2024-07-04');
  assert.ok(Math.abs(exif.lat - 39.7392) < 0.01);
  assert.ok(Math.abs(exif.lng - (-104.9903)) < 0.01);
});

function buildSyntheticExifJpeg(dateStr, lat, lng) {
  // Build a clean Little-Endian TIFF block with IFD0 -> ExifIFD + GPSIFD
  const parts = [];
  const u16 = v => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };
  const u32 = v => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
  const rat = (n, d) => Buffer.concat([u32(n), u32(d)]);

  // Offsets inside TIFF:
  // 0..7: TIFF header ('II', 42, offset=8)
  // 8: IFD0 (2 entries: 0x8769 ExifOffset, 0x8825 GPSInfo) => 2 + 24 + 4 = 30 bytes -> ends at 38
  const exifIfdOff = 38;
  // ExifIFD: 1 entry (0x9003 DateTimeOriginal, ASCII 20 bytes) => 2 + 12 + 4 = 18 bytes -> ends at 56
  const dateValOff = 56; // 20 bytes -> ends at 76
  const gpsIfdOff = 76;
  // GPSIFD: 4 entries (0x0001 LatRef, 0x0002 Lat, 0x0003 LngRef, 0x0004 Lng) => 2 + 48 + 4 = 54 bytes -> ends at 130
  const latValOff = 130; // 24 bytes -> ends at 154
  const lngValOff = 154; // 24 bytes -> ends at 178

  const absLat = Math.abs(lat);
  const latDeg = Math.floor(absLat);
  const latMin = Math.floor((absLat - latDeg) * 60);
  const latSec = Math.round((((absLat - latDeg) * 60) - latMin) * 60 * 100);

  const absLng = Math.abs(lng);
  const lngDeg = Math.floor(absLng);
  const lngMin = Math.floor((absLng - lngDeg) * 60);
  const lngSec = Math.round((((absLng - lngDeg) * 60) - lngMin) * 60 * 100);

  const tiff = Buffer.concat([
    Buffer.from('II'), u16(42), u32(8),
    // IFD0
    u16(2),
    u16(0x8769), u16(4), u32(1), u32(exifIfdOff),
    u16(0x8825), u16(4), u32(1), u32(gpsIfdOff),
    u32(0),
    // ExifIFD
    u16(1),
    u16(0x9003), u16(2), u32(20), u32(dateValOff),
    u32(0),
    // Date string (20 bytes null-terminated)
    Buffer.from(dateStr + '\0', 'ascii'),
    // GPSIFD
    u16(4),
    u16(0x0001), u16(2), u32(2), Buffer.from([lat >= 0 ? 78 : 83, 0, 0, 0]),
    u16(0x0002), u16(5), u32(3), u32(latValOff),
    u16(0x0003), u16(2), u32(2), Buffer.from([lng >= 0 ? 69 : 87, 0, 0, 0]),
    u16(0x0004), u16(5), u32(3), u32(lngValOff),
    u32(0),
    // Lat rationals
    rat(latDeg, 1), rat(latMin, 1), rat(latSec, 100),
    // Lng rationals
    rat(lngDeg, 1), rat(lngMin, 1), rat(lngSec, 100),
  ]);

  const exifPayload = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff]);
  const app1Len = Buffer.alloc(2);
  app1Len.writeUInt16BE(exifPayload.length + 2);
  return Buffer.concat([
    Buffer.from([0xFF, 0xD8, 0xFF, 0xE1]),
    app1Len,
    exifPayload,
    Buffer.from([0xFF, 0xD9]),
  ]);
}
