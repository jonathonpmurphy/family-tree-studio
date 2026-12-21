/**
 * zip-exporter.js — Zero-Dependency Pure-JS ZIP Archive Builder & Complete Hermetic Heirloom Backup.
 * Produces standard PKZIP files (.zip, method 0 STORE + real IEEE CRC-32) so any family archivist
 * can download a 100% air-gapped, cloud-independent backup of tree.ged + all sidecars + portraits
 * + an offline self-contained HTML directory viewer in one click!
 */

import { compileMergedGedcom } from './gedcom-compiler.js';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toBytes(content) {
  if (content instanceof Uint8Array) return content;
  return new TextEncoder().encode(String(content ?? ''));
}

/**
 * Builds a valid PKZIP Uint8Array from [{ name, data }].
 */
export function buildZipUint8Array(entries = []) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  const now = new Date();
  const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
  const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);

  for (const entry of entries) {
    const nameStr = String(entry.name || 'file.txt').replace(/^\/+/, '');
    const nameBytes = new TextEncoder().encode(nameStr);
    const dataBytes = toBytes(entry.data);
    const crc = crc32(dataBytes);
    const size = dataBytes.length;

    // Local file header (30 bytes + name)
    const lh = new ArrayBuffer(30 + nameBytes.length);
    const ldv = new DataView(lh);
    ldv.setUint32(0, 0x04034b50, true);
    ldv.setUint16(4, 20, true); // version needed
    ldv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    ldv.setUint16(8, 0, true); // compression: STORE
    ldv.setUint16(10, dosTime, true);
    ldv.setUint16(12, dosDate, true);
    ldv.setUint32(14, crc, true);
    ldv.setUint32(18, size, true);
    ldv.setUint32(22, size, true);
    ldv.setUint16(26, nameBytes.length, true);
    ldv.setUint16(28, 0, true);
    new Uint8Array(lh, 30).set(nameBytes);

    localParts.push(new Uint8Array(lh), dataBytes);

    // Central directory header (46 bytes + name)
    const ch = new ArrayBuffer(46 + nameBytes.length);
    const cdv = new DataView(ch);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0x0800, true);
    cdv.setUint16(10, 0, true);
    cdv.setUint16(12, dosTime, true);
    cdv.setUint16(14, dosDate, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, size, true);
    cdv.setUint32(24, size, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint16(30, 0, true);
    cdv.setUint16(32, 0, true);
    cdv.setUint16(34, 0, true);
    cdv.setUint16(36, 0, true);
    cdv.setUint32(38, 0, true);
    cdv.setUint32(42, offset, true);
    new Uint8Array(ch, 46).set(nameBytes);
    centralParts.push(new Uint8Array(ch));

    offset += 30 + nameBytes.length + size;
  }

  const centralSize = centralParts.reduce((s, a) => s + a.length, 0);
  const eocd = new ArrayBuffer(22);
  const edv = new DataView(eocd);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(4, 0, true);
  edv.setUint16(6, 0, true);
  edv.setUint16(8, entries.length, true);
  edv.setUint16(10, entries.length, true);
  edv.setUint32(12, centralSize, true);
  edv.setUint32(16, offset, true);
  edv.setUint16(20, 0, true);

  const totalLen = offset + centralSize + 22;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of localParts) { out.set(p, pos); pos += p.length; }
  for (const c of centralParts) { out.set(c, pos); pos += c.length; }
  out.set(new Uint8Array(eocd), pos);
  return out;
}

function escHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function buildOfflineArchiveHtml(tree, title) {
  const people = Array.from(tree.individuals.values()).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const rows = people.map(p => {
    const b = p.birth?.date?.display || '';
    const d = p.death?.date?.display || '';
    const years = [b, d].filter(Boolean).join(' – ');
    const storiesHtml = (p.stories || []).map(s => `<p><strong>${escHtml(s.title || 'Story')}:</strong> ${escHtml(s.body || '')}</p>`).join('');
    const worksHtml = (p.works || []).map(w => `<li><strong>${escHtml(w.title)}</strong> (${escHtml(w.kind || 'Work')}${w.year ? `, ${escHtml(w.year)}` : ''})</li>`).join('');
    return `<article class="card">
      <h3>${escHtml(p.name)}${p.preferredName ? ` <em>(“${escHtml(p.preferredName)}”)</em>` : ''}</h3>
      <div class="meta">${escHtml(years || 'Dates unknown')} · ${escHtml(p.birth?.place || '')}</div>
      ${storiesHtml}
      ${worksHtml ? `<ul>${worksHtml}</ul>` : ''}
    </article>`;
  }).join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escHtml(title)} — Offline Heirloom Archive</title>
<style>
  body{font-family:Georgia,serif;background:#FAF6EE;color:#1F1A14;max-width:960px;margin:0 auto;padding:28px;line-height:1.55}
  h1{border-bottom:2px solid #C5A059;padding-bottom:10px}
  input{width:100%;padding:10px 14px;font-size:15px;border:1px solid #C5A059;border-radius:8px;margin:12px 0 20px}
  .card{background:#FFFDF8;border:1px solid #E5D9C3;border-radius:10px;padding:14px 18px;margin-bottom:12px}
  .card h3{margin:0 0 4px}
  .meta{color:#6E6254;font-size:13px;margin-bottom:6px}
</style>
</head>
<body>
  <h1>${escHtml(title)} — Offline Heirloom Archive</h1>
  <p>100% air-gapped archive exported ${escHtml(new Date().toISOString().slice(0, 10))} · ${people.length} individuals · ${tree.families.size} families. Companion master GEDCOM is in <code>tree.ged</code>.</p>
  <input id="q" placeholder="Filter by name, place, or story…" oninput="for(const c of document.querySelectorAll('.card')){c.style.display=c.textContent.toLowerCase().includes(this.value.toLowerCase())?'':'none'}" />
  ${rows}
</body>
</html>`;
}

/**
 * Packages the complete active vault (GEDCOM + manifest + sidecars + portraits + offline viewer)
 * into a self-contained ZIP Uint8Array.
 */
export function buildHermeticVaultZip(tree, vaultMeta = {}, draftOverlay = {}) {
  const title = vaultMeta.title || tree.meta?.treeName || 'Family Archive';
  const slug = String(vaultMeta.vaultId || title).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'family-archive';
  const entries = [];

  const gedcom = compileMergedGedcom(tree, draftOverlay);
  entries.push({ name: 'tree.ged', data: gedcom });

  const storiesMap = {};
  const worksMap = {};
  const portraitsMap = {};
  const nicknamesMap = {};
  for (const p of tree.individuals.values()) {
    if (p.stories?.length) storiesMap[p.id] = p.stories;
    if (p.works?.length) worksMap[p.id] = p.works;
    if (p.photoDataUrl) portraitsMap[p.id] = p.photoDataUrl;
    if (p.preferredName || p.nicknames?.length) {
      nicknamesMap[p.id] = {
        ...(p.preferredName ? { preferredName: p.preferredName } : {}),
        ...(p.nicknames?.length ? { nicknames: p.nicknames } : {}),
      };
    }
  }

  const manifest = {
    schema: 'family-tree-studio.vault.v1',
    vaultId: slug,
    title,
    exportedAt: new Date().toISOString(),
    stats: { people: tree.individuals.size, families: tree.families.size },
    files: {
      gedcom: 'tree.ged',
      stories: Object.keys(storiesMap).length ? ['stories/all-stories.json'] : [],
      works: Object.keys(worksMap).length ? ['works/all-works.json'] : [],
      pets: (tree.pets || []).length ? ['pets/all-pets.json'] : [],
      heirlooms: (tree.heirlooms || []).length ? ['heirlooms/all-heirlooms.json'] : [],
      trips: (tree.trips || []).length ? ['trips/all-trips.json'] : [],
      patches: Object.keys(nicknamesMap).length ? ['patches/nicknames.json'] : [],
      portraitBundle: Object.keys(portraitsMap).length ? 'media/portraits-bundle.json' : null,
    },
  };
  entries.push({ name: 'tree.manifest.json', data: JSON.stringify(manifest, null, 2) + '\n' });
  if (Object.keys(storiesMap).length) entries.push({ name: 'stories/all-stories.json', data: JSON.stringify(storiesMap, null, 2) + '\n' });
  if (Object.keys(worksMap).length) entries.push({ name: 'works/all-works.json', data: JSON.stringify(worksMap, null, 2) + '\n' });
  if ((tree.pets || []).length) entries.push({ name: 'pets/all-pets.json', data: JSON.stringify(tree.pets, null, 2) + '\n' });
  if ((tree.heirlooms || []).length) entries.push({ name: 'heirlooms/all-heirlooms.json', data: JSON.stringify(tree.heirlooms, null, 2) + '\n' });
  if ((tree.trips || []).length) entries.push({ name: 'trips/all-trips.json', data: JSON.stringify(tree.trips, null, 2) + '\n' });
  if (Object.keys(nicknamesMap).length) entries.push({ name: 'patches/nicknames.json', data: JSON.stringify(nicknamesMap, null, 2) + '\n' });
  if (Object.keys(portraitsMap).length) entries.push({ name: 'media/portraits-bundle.json', data: JSON.stringify(portraitsMap, null, 2) + '\n' });

  entries.push({ name: 'offline-viewer.html', data: buildOfflineArchiveHtml(tree, title) });
  entries.push({
    name: 'README.txt',
    data: [
      `${title} — Complete Hermetic Offline Backup`,
      `Exported: ${new Date().toISOString()}`,
      `People: ${tree.individuals.size} | Families: ${tree.families.size}`,
      '',
      'Contents:',
      '- tree.ged: Master GEDCOM 5.5.1 file (compatible with Ancestry, RootsMagic, Gramps, Family Tree Maker, and Family Tree Studio)',
      '- tree.manifest.json + sidecar folders (stories/, works/, pets/, heirlooms/, trips/, patches/, media/)',
      '- offline-viewer.html: Double-click in any browser to search and read every profile 100% offline — zero cloud required.',
      '',
    ].join('\n'),
  });

  const zipBytes = buildZipUint8Array(entries);
  return {
    zipBytes,
    filename: `${slug}-hermetic-backup-${new Date().toISOString().slice(0, 10)}.zip`,
    fileCount: entries.length,
  };
}
