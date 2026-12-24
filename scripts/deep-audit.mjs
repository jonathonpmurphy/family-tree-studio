#!/usr/bin/env node
/**
 * scripts/deep-audit.mjs — Deterministic Deep Codebase & Archive Integrity Auditor.
 *
 * Runs automatically on the public codebase + Shire Demo (`npm run audit:deep`),
 * and can also audit any local private vault archive directory on demand:
 *   node scripts/deep-audit.mjs /path/to/private-archive
 *
 * Checks:
 *  1) Zero unauthenticated raw `/api/vaults/.../file/...` `src=` or `href=` emissions
 *     in Trip Replay, Live Map Engine, and Photo Wall renderers.
 *  2) End-to-end private-vault Life Story Journey & Trip Replay hydration + draft save sanitization.
 *  3) Full archive asset integrity: missing files, zero-byte files, image magic headers
 *     (JPEG/PNG/WEBP/GIF/SVG), portrait bundle validity, dangling GEDCOM refs, impossible dates,
 *     invalid person IDs (including `newPeople` sidecars), duplicate gallery paths, and
 *     namesake parent-to-child pre-birth / parent-death document collisions.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGedcom } from '../src/core/gedcom-parser.js';
import { loadVaultFromBundle } from '../src/providers/vault-loader.js';
import { buildTripFromPerson } from '../src/core/analytics.js';
import { geocodePlace, haversineMiles, computeGeoBounds, projectLatLng } from '../src/core/geo-atlas.js';
import {
  buildKeystoneCardHtml,
  buildMapSvg,
  buildStoryCardHtml,
  hydrateTripPrivatePhotos,
  sanitizeTripForDraftSave,
} from '../src/features/trip-replay.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function fail(msg) {
  console.error(`✗ DEEP AUDIT FAILED: ${msg}`);
  process.exitCode = 1;
}

function asArray(d, key) {
  if (Array.isArray(d)) return d;
  if (d && Array.isArray(d[key])) return d[key];
  if (d && typeof d === 'object') {
    const out = [];
    for (const [k, v] of Object.entries(d)) {
      if (k.startsWith('@') && Array.isArray(v)) {
        for (const item of v) out.push({ ...item, _ownerId: k });
      }
    }
    return out;
  }
  return [];
}

function auditCodebaseAuthMedia() {
  const tripSrc = fs.readFileSync(path.join(ROOT, 'src/features/trip-replay.js'), 'utf8');
  const mapSrc = fs.readFileSync(path.join(ROOT, 'src/renderers/live-map-engine.js'), 'utf8');

  // Ensure no unguarded `<img src="${esc(...)}">` or `<image href="${esc(...)}">` remains in trip/map engines
  const rawImgTrip = tripSrc.match(/<img\s+src="\$\{esc\(/g) || [];
  const rawSvgTrip = tripSrc.match(/<image\s+href="\$\{esc\(/g) || [];
  const rawImgMap = mapSrc.match(/<img\s+src="\$\{esc\(/g) || [];
  if (rawImgTrip.length || rawSvgTrip.length || rawImgMap.length) {
    fail(`Found unguarded raw image tags: trip <img>=${rawImgTrip.length}, trip <image>=${rawSvgTrip.length}, map <img>=${rawImgMap.length}`);
  }

  // Runtime proof: private vault URLs in Life Story Journeys never leak raw into src="..." or href="..."
  const sampleGed = `0 HEAD\n1 GEDC\n2 VERS 5.5.1\n0 @I1@ INDI\n1 NAME Clara /Mercer/\n1 SEX F\n1 BIRT\n2 DATE 14 MAY 1912\n2 PLAC Chicago, Illinois, USA\n1 RESI\n2 DATE 1945\n2 PLAC Denver, Colorado, USA\n1 DEAT\n2 DATE 02 NOV 1988\n2 PLAC San Luis Obispo, California, USA\n0 TRLR`;
  const tree = parseGedcom(sampleGed, 'Private Audit Sample');
  const clara = tree.individuals.get('@I1@');
  clara.media = [
    {
      id: 'm1',
      title: 'Clara portrait 1945 Denver',
      previewUrl: '/api/vaults/sample-vault/file/media/gallery/I1_1945.jpg',
      isDocument: false,
    },
    {
      id: 'm2',
      title: 'Clara 1980 portrait',
      previewUrl: '/api/vaults/sample-vault/file/media/gallery/I1_1980.jpg',
      isDocument: false,
    },
  ];
  const trip = buildTripFromPerson(tree, '@I1@', false, { geocodePlace, haversineMiles, computeGeoBounds, projectLatLng });
  trip.keystonePhoto = {
    id: 'kp1',
    caption: 'Keystone Portrait',
    previewUrl: '/api/vaults/sample-vault/file/media/gallery/I1_keystone.jpg',
  };

  const kpHtml = buildKeystoneCardHtml(trip);
  const svgHtml = buildMapSvg(trip, 0, false, { photoDensity: 'all', photosPerStop: 3 });
  const storyHtml = buildStoryCardHtml(trip.stops[0], trip, 0, { photosPerStop: 3 });

  for (const [label, html] of [['keystone', kpHtml], ['svg', svgHtml], ['story', storyHtml]]) {
    if (/(?:^|\s)(?:src|href)="\/api\/vaults\//.test(html)) {
      fail(`${label} emitted an unauthenticated raw /api/vaults/ URL in src/href`);
    }
  }
  if (!kpHtml.includes('data-auth-src="/api/vaults/sample-vault/file/media/gallery/I1_keystone.jpg"')) {
    fail('keystone HTML missing data-auth-src attribute for private vault URL');
  }
  if (!svgHtml.includes('data-auth-href="/api/vaults/sample-vault/file/media/gallery/')) {
    fail('SVG map missing data-auth-href attribute for private vault URL');
  }
  if (!storyHtml.includes('data-auth-src="/api/vaults/sample-vault/file/media/gallery/')) {
    fail('story strip HTML missing data-auth-src attribute for private vault URL');
  }
}

async function auditHydrationRoundTrip() {
  const trip = {
    id: 'trip-1',
    title: 'Sample Private Trip',
    keystonePhoto: { id: 'k1', previewUrl: '/api/vaults/v1/file/media/trips/k1.jpg' },
    stops: [
      { id: 's1', title: 'Stop 1', photos: [{ id: 'p1', previewUrl: '/api/vaults/v1/file/media/trips/p1.jpg' }] },
    ],
  };
  const count = await hydrateTripPrivatePhotos(trip, async (u) => `blob:https://example.invalid/${encodeURIComponent(u)}`);
  if (count !== 2) fail(`hydrateTripPrivatePhotos expected 2 updates, got ${count}`);
  if (!trip.keystonePhoto.previewUrl.startsWith('blob:')) fail('hydrateTripPrivatePhotos did not update keystone previewUrl');
  const cleaned = sanitizeTripForDraftSave(trip);
  if (cleaned.keystonePhoto.previewUrl.startsWith('blob:') || cleaned.stops[0].photos[0].previewUrl.startsWith('blob:')) {
    fail('sanitizeTripForDraftSave leaked ephemeral blob: URL into draft trip');
  }
  if (cleaned.keystonePhoto.previewUrl !== '/api/vaults/v1/file/media/trips/k1.jpg') {
    fail('sanitizeTripForDraftSave did not restore original vault URL');
  }
}

function auditArchiveDir(dirPath) {
  const absDir = path.resolve(dirPath);
  const manifestPath = path.join(absDir, 'tree.manifest.json');
  if (!fs.existsSync(manifestPath)) {
    fail(`Missing tree.manifest.json in ${absDir}`);
    return;
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const files = manifest.files || {};
  const gedPath = path.join(absDir, files.gedcom || 'tree.ged');
  if (!fs.existsSync(gedPath)) {
    fail(`Missing GEDCOM file ${files.gedcom || 'tree.ged'} in ${absDir}`);
    return;
  }

  const readJsonList = (list) => (Array.isArray(list) ? list : [])
    .map(rel => path.join(absDir, rel))
    .filter(p => fs.existsSync(p))
    .map(p => JSON.parse(fs.readFileSync(p, 'utf8')));

  const newPeopleFiles = readJsonList(files.newPeople);
  const sidecars = {
    newPeople: newPeopleFiles.flatMap(d => Array.isArray(d?.newPeople) ? d.newPeople : []),
    newFamilies: newPeopleFiles.flatMap(d => Array.isArray(d?.newFamilies) ? d.newFamilies : []),
    patches: {},
    stories: {},
    pets: [],
    works: {},
    heirlooms: [],
    dna: {},
    relations: [],
    trips: [],
    portraits: {},
    gallery: {},
  };
  for (const d of readJsonList(files.gallery)) {
    const map = d?.byPerson || d;
    for (const [pid, arr] of Object.entries(map || {})) {
      if (pid.startsWith('@') && Array.isArray(arr)) {
        sidecars.gallery[pid] = [...(sidecars.gallery[pid] || []), ...arr];
      }
    }
  }
  const loaded = loadVaultFromBundle({
    manifest,
    gedcom: fs.readFileSync(gedPath, 'utf8'),
    sidecars,
  });
  const tree = loaded.tree;

  const missingFiles = [];
  const zeroByteFiles = [];
  const badImages = [];
  const invalidPersonIds = [];
  let dupGallery = 0;
  let parentChildCollisions = 0;
  let danglingGed = 0;
  let impossibleDates = 0;

  const checkFile = (ctx, rel) => {
    if (!rel || /^(data:|https?:\/\/|blob:)/i.test(rel)) return;
    const clean = String(rel).replace(/^\/+/, '');
    const abs = path.join(absDir, clean);
    if (!fs.existsSync(abs)) { missingFiles.push(`${ctx}: ${clean}`); return; }
    const st = fs.statSync(abs);
    if (st.size === 0) { zeroByteFiles.push(`${ctx}: ${clean}`); return; }
    if (/\.(jpe?g|png|webp|gif|svg)$/i.test(clean)) {
      const head = fs.readFileSync(abs).subarray(0, 12);
      const ok = (head[0] === 0xff && head[1] === 0xd8)
        || (head[0] === 0x89 && head[1] === 0x50)
        || head.toString('ascii', 0, 3) === 'GIF'
        || (head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP')
        || head.toString('utf8').trimStart().startsWith('<');
      if (!ok) badImages.push(`${ctx}: ${clean}`);
    }
  };

  // Manifest references
  checkFile('gedcom', files.gedcom || 'tree.ged');
  checkFile('portraitBundle', files.portraitBundle);
  checkFile('favicon', files.favicon);
  for (const k of ['newPeople', 'patches', 'stories', 'pets', 'works', 'heirlooms', 'dna', 'relations', 'trips', 'gallery', 'events']) {
    for (const rel of files[k] || []) checkFile(`manifest.${k}`, rel);
  }
  for (const [pid, rel] of Object.entries(files.portraits || {})) {
    if (!tree.individuals.has(pid)) invalidPersonIds.push(`manifest.portraits:${pid}`);
    checkFile(`portrait.${pid}`, rel);
  }
  if (files.portraitBundle && fs.existsSync(path.join(absDir, files.portraitBundle))) {
    const pb = JSON.parse(fs.readFileSync(path.join(absDir, files.portraitBundle), 'utf8'));
    for (const [pid, val] of Object.entries(pb.portraits || pb)) {
      if (!pid.startsWith('@')) continue;
      if (!tree.individuals.has(pid)) invalidPersonIds.push(`portraitBundle:${pid}`);
      if (typeof val !== 'string' || !val.startsWith('data:image/')) badImages.push(`portraitBundle:${pid}`);
    }
  }

  // Gallery checks
  for (const [pid, arr] of Object.entries(sidecars.gallery)) {
    const person = tree.individuals.get(pid);
    if (!person) { invalidPersonIds.push(`gallery:${pid}`); continue; }
    const seen = new Set();
    const parentPaths = new Set();
    const parents = [];
    for (const fid of person.famc || []) {
      const f = tree.families.get(fid);
      for (const parId of [f?.husb, f?.wife].filter(Boolean)) {
        const par = tree.individuals.get(parId);
        if (par) parents.push(par);
        for (const it of sidecars.gallery[parId] || []) {
          if (it?.path) parentPaths.add(it.path);
        }
      }
    }
    const cBirth = person.birth?.date?.year;
    const cDeath = person.death?.date?.year;
    for (const it of arr) {
      const rel = it.path || it.previewPath || '';
      checkFile(`gallery.${pid}`, rel);
      const key = rel || it.id;
      if (key && seen.has(key)) dupGallery++;
      else if (key) seen.add(key);
      if (rel && parentPaths.has(rel) && it.isDocument) {
        const txt = `${it.title || ''} ${it.file || ''}`;
        const yrs = [...txt.matchAll(/\b(1[789]\d{2}|20\d{2})\b/g)].map(m => parseInt(m[1], 10));
        const isBeforeBirth = cBirth && yrs.length > 0 && Math.max(...yrs) < cBirth - 1;
        const isParentDeath = /\b(burial|death|obituary|internment|grave\s*marker|cemetery)\b/i.test(txt)
          && !/daughter|son|family gravestone/i.test(txt)
          && parents.some(par => par.death?.date?.year && (!cDeath || cDeath - par.death.date.year > 5));
        if (isBeforeBirth || isParentDeath) parentChildCollisions++;
      }
    }
  }

  // Trips, pets, stories, works
  for (const td of readJsonList(files.trips)) {
    for (const tr of asArray(td, 'trips')) {
      checkFile(`trip.keystone.${tr.id}`, tr.keystonePhoto?.path);
      for (const st of tr.stops || []) {
        for (const ph of st.photos || []) checkFile(`trip.${tr.id}.${st.title}`, ph.path || ph.photoPath);
      }
    }
  }
  for (const pd of readJsonList(files.pets)) {
    for (const pt of asArray(pd, 'pets')) checkFile(`pet.${pt.name}`, pt.photo || pt.photoPath);
  }
  for (const sd of readJsonList(files.stories)) {
    for (const s of asArray(sd, 'stories')) checkFile(`story.${s.title}`, s.audioPath);
  }

  // GEDCOM structural integrity
  for (const p of tree.individuals.values()) {
    for (const fid of [...(p.famc || []), ...(p.fams || [])]) {
      if (!tree.families.has(fid)) danglingGed++;
    }
    if (p.birth?.date?.year && p.death?.date?.year && p.death.date.year < p.birth.date.year) impossibleDates++;
  }
  for (const f of tree.families.values()) {
    for (const pid of [f.husb, f.wife, ...(f.children || [])].filter(Boolean)) {
      if (!tree.individuals.has(pid)) danglingGed++;
    }
  }

  console.log(`Archive audit [${manifest.title || path.basename(absDir)}]: ${tree.individuals.size} people, ${tree.families.size} families`);
  if (missingFiles.length) fail(`Missing files (${missingFiles.length}): ${missingFiles.slice(0, 5).join(', ')}`);
  if (zeroByteFiles.length) fail(`Zero-byte files (${zeroByteFiles.length}): ${zeroByteFiles.slice(0, 5).join(', ')}`);
  if (badImages.length) fail(`Invalid image files (${badImages.length}): ${badImages.slice(0, 5).join(', ')}`);
  if (invalidPersonIds.length) fail(`Invalid person IDs (${invalidPersonIds.length}): ${invalidPersonIds.slice(0, 5).join(', ')}`);
  if (dupGallery) fail(`Duplicate gallery entries within same person: ${dupGallery}`);
  if (danglingGed) fail(`Dangling GEDCOM references: ${danglingGed}`);
  if (impossibleDates) fail(`Impossible death < birth dates: ${impossibleDates}`);
  if (parentChildCollisions) {
    console.warn(`⚠ Note: ${parentChildCollisions} parent-to-child namesake pre-birth/death doc collision(s) detected.`);
  }
}

auditCodebaseAuthMedia();
await auditHydrationRoundTrip();

const cliTargets = process.argv.slice(2);
const targets = cliTargets.length > 0 ? cliTargets : [path.join(ROOT, 'vaults/shire-demo')];
for (const t of targets) auditArchiveDir(t);

if (!process.exitCode) {
  console.log('✓ Deep codebase & archive integrity audit passed.');
}
