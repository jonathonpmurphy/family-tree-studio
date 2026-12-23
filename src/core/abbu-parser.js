/**
 * abbu-parser.js — 100% Browser-Local macOS Apple Contacts Archive (.abbu) Parser.
 *
 * Parses macOS "Contacts Archive" (.abbu) packages, .abbu.zip archives, .abcdp person cards,
 * and modern macOS AddressBook-v22.abcddb SQLite databases completely locally in memory
 * with zero external dependencies and zero uploads:
 *  - Binary Property List (`bplist00`) & XML Property List (`.abcdp`) parser
 *  - Pure-JS read-only SQLite 3 B-tree table reader for `AddressBook-v22.abcddb`
 *    (`ZABCDRECORD`, `ZABCDEMAILADDRESS`, `ZABCDPOSTALADDRESS`, `ZABCDPHONENUMBER`)
 *  - Pure-JS ZIP extractor (supports `STORE` and `DEFLATE` via `DecompressionStream`)
 *  - Recursive drag-and-drop `FileSystemDirectoryEntry` traversal for macOS `.abbu` packages
 *  - Apple `NSDate` (2001-01-01 UTC epoch) & yearless-birthday (`1604` sentinel) handling
 *  - Converts parsed contacts into standard vCard 3.0 text so all existing Contacts Auditor
 *    & Profile Importer workflows work seamlessly!
 */

const APPLE_EPOCH_MS = Date.UTC(2001, 0, 1, 0, 0, 0); // 978307200000

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Converts an Apple CoreData / NSDate timestamp (seconds since 2001-01-01 UTC) or Date/ISO string
 * into an ISO birthday string (`YYYY-MM-DD`, or `--MM-DD` when year is Apple's `1604` yearless sentinel).
 */
export function appleDateToBirthdayIso(val, explicitYear = null) {
  let d = null;
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    d = val;
  } else if (typeof val === 'number' && Number.isFinite(val)) {
    // Apple NSDate / CoreData timestamp: seconds since 2001-01-01T00:00:00Z
    // Note: Apple stores noon UTC (or local midnight) for birthdays; add 11h shift safety only if near day boundary?
    // Actually Contacts.app stores birthdays at 12:00:00 UTC in modern macOS, or 00:00 local (e.g. 07:00/08:00 UTC in US).
    // Using UTC components directly for >=04:00 UTC or shifting -4h avoids rolling to next day for US/Americas!
    // Even better: if UTC hour >= 20, it's local midnight in UTC+4..+12 (previous UTC day -> +1 day local);
    // if UTC hour <= 12 (00:00..12:00 UTC), UTC date == calendar date across Americas & Europe!
    const ms = APPLE_EPOCH_MS + val * 1000;
    const raw = new Date(ms);
    if (!Number.isNaN(raw.getTime())) {
      if (raw.getUTCHours() >= 20) {
        d = new Date(ms + 6 * 3600 * 1000);
      } else {
        d = raw;
      }
    }
  } else if (typeof val === 'string' && val.trim()) {
    const m = val.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) {
      const yr = Number(m[1]);
      if (yr === 1604) return `--${m[2]}-${m[3]}`;
      return `${m[1]}-${m[2]}-${m[3]}`;
    }
    const parsed = new Date(val);
    if (!Number.isNaN(parsed.getTime())) d = parsed;
  }

  if (!d) return '';
  let yr = (typeof explicitYear === 'number' && explicitYear > 1604 && explicitYear < 2200)
    ? explicitYear
    : d.getUTCFullYear();
  const mo = pad2(d.getUTCMonth() + 1);
  const day = pad2(d.getUTCDate());
  // Apple uses 1604 as sentinel year when user entered month + day without a birth year
  if (yr === 1604 || yr < 1650 || explicitYear === 1604) {
    return `--${mo}-${day}`;
  }
  return `${yr}-${mo}-${day}`;
}

/* ---------- 1. Apple Binary Property List (`bplist00`) & XML Plist Parser ---------- */

function readUintBE(bytes, offset, byteLen) {
  let val = 0;
  for (let i = 0; i < byteLen; i++) {
    val = val * 256 + bytes[offset + i];
  }
  return val;
}

export function parseBinaryPlist(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length < 40) return null;
  const magic = String.fromCharCode(...bytes.subarray(0, 8));
  if (!magic.startsWith('bplist0')) return null;

  const trailer = bytes.length - 32;
  const offsetIntSize = bytes[trailer + 6];
  const objectRefSize = bytes[trailer + 7];
  const numObjects = readUintBE(bytes, trailer + 8, 8);
  const topObject = readUintBE(bytes, trailer + 16, 8);
  const offsetTableOffset = readUintBE(bytes, trailer + 24, 8);

  if (!offsetIntSize || !objectRefSize || numObjects <= 0 || offsetTableOffset >= trailer) return null;

  const offsets = new Array(numObjects);
  for (let i = 0; i < numObjects; i++) {
    const pos = offsetTableOffset + i * offsetIntSize;
    if (pos + offsetIntSize > trailer) return null;
    offsets[i] = readUintBE(bytes, pos, offsetIntSize);
  }

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const utf8Dec = new TextDecoder('utf-8');
  const utf16BeDec = new TextDecoder('utf-16be');
  const memo = new Map();

  function readLength(markerLow, pos) {
    if (markerLow !== 0x0f) return { len: markerLow, nextPos: pos };
    const intMarker = bytes[pos];
    const byteCount = 1 << (intMarker & 0x0f);
    return { len: readUintBE(bytes, pos + 1, byteCount), nextPos: pos + 1 + byteCount };
  }

  function decodeObj(objIdx, depth = 0) {
    if (depth > 32 || objIdx < 0 || objIdx >= numObjects) return null;
    if (memo.has(objIdx)) return memo.get(objIdx);
    const pos = offsets[objIdx];
    if (pos >= bytes.length) return null;

    const marker = bytes[pos];
    const kind = marker & 0xf0;
    const low = marker & 0x0f;
    let out = null;

    if (kind === 0x00) {
      if (low === 0x08) out = false;
      else if (low === 0x09) out = true;
      else out = null;
    } else if (kind === 0x10) {
      const byteCount = 1 << low;
      if (byteCount <= 4) {
        out = readUintBE(bytes, pos + 1, byteCount);
      } else if (byteCount === 8) {
        const hi = dv.getInt32(pos + 1, false);
        const lo = dv.getUint32(pos + 5, false);
        out = hi * 4294967296 + lo;
      }
    } else if (kind === 0x20) {
      const byteCount = 1 << low;
      if (byteCount === 4) out = dv.getFloat32(pos + 1, false);
      else if (byteCount === 8) out = dv.getFloat64(pos + 1, false);
    } else if (kind === 0x30 && low === 0x03) {
      const secs = dv.getFloat64(pos + 1, false);
      out = new Date(APPLE_EPOCH_MS + secs * 1000);
    } else if (kind === 0x40) {
      const { len, nextPos } = readLength(low, pos + 1);
      out = bytes.subarray(nextPos, nextPos + len);
    } else if (kind === 0x50) {
      const { len, nextPos } = readLength(low, pos + 1);
      out = utf8Dec.decode(bytes.subarray(nextPos, nextPos + len));
    } else if (kind === 0x60) {
      const { len, nextPos } = readLength(low, pos + 1);
      out = utf16BeDec.decode(bytes.subarray(nextPos, nextPos + len * 2));
    } else if (kind === 0x80) {
      out = readUintBE(bytes, pos + 1, low + 1);
    } else if (kind === 0xa0 || kind === 0xc0) {
      const { len, nextPos } = readLength(low, pos + 1);
      const arr = [];
      memo.set(objIdx, arr);
      for (let i = 0; i < len; i++) {
        const ref = readUintBE(bytes, nextPos + i * objectRefSize, objectRefSize);
        arr.push(decodeObj(ref, depth + 1));
      }
      return arr;
    } else if (kind === 0xd0) {
      const { len, nextPos } = readLength(low, pos + 1);
      const dict = {};
      memo.set(objIdx, dict);
      const valBase = nextPos + len * objectRefSize;
      for (let i = 0; i < len; i++) {
        const kRef = readUintBE(bytes, nextPos + i * objectRefSize, objectRefSize);
        const vRef = readUintBE(bytes, valBase + i * objectRefSize, objectRefSize);
        const key = decodeObj(kRef, depth + 1);
        if (typeof key === 'string') {
          dict[key] = decodeObj(vRef, depth + 1);
        }
      }
      return dict;
    }

    memo.set(objIdx, out);
    return out;
  }

  return decodeObj(topObject, 0);
}

export function parseXmlPlist(xmlText) {
  if (typeof DOMParser === 'undefined') {
    // Lightweight regex fallback for Node unit tests without DOMParser
    const dict = {};
    const re = /<key>([^<]+)<\/key>\s*<(string|date|integer|real)>([^<]*)<\/\2>/g;
    let m;
    while ((m = re.exec(xmlText)) !== null) {
      const k = m[1].trim();
      const tag = m[2];
      const v = m[3].trim();
      dict[k] = tag === 'date' ? new Date(v) : (tag === 'integer' || tag === 'real') ? Number(v) : v;
    }
    return Object.keys(dict).length > 0 ? dict : null;
  }
  try {
    const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
    const parseNode = (el) => {
      if (!el) return null;
      const tag = el.tagName?.toLowerCase();
      if (tag === 'string') return el.textContent || '';
      if (tag === 'integer' || tag === 'real') return Number(el.textContent || 0);
      if (tag === 'true') return true;
      if (tag === 'false') return false;
      if (tag === 'date') return new Date((el.textContent || '').trim());
      if (tag === 'array') return Array.from(el.children).map(parseNode);
      if (tag === 'dict') {
        const out = {};
        const kids = Array.from(el.children);
        for (let i = 0; i < kids.length; i++) {
          if (kids[i].tagName?.toLowerCase() === 'key') {
            const k = (kids[i].textContent || '').trim();
            const valEl = kids[i + 1];
            if (k && valEl) {
              out[k] = parseNode(valEl);
              i++;
            }
          }
        }
        return out;
      }
      return null;
    };
    const rootPlist = doc.querySelector('plist');
    return rootPlist?.firstElementChild ? parseNode(rootPlist.firstElementChild) : null;
  } catch {
    return null;
  }
}

export function extractContactFromAbcdpDict(dict) {
  if (!dict || typeof dict !== 'object') return null;
  // Skip pure group cards (`ABGroup.abcdg`) or organization-only entries with no person name
  const first = String(dict.First || '').trim();
  const middle = String(dict.Middle || '').trim();
  const last = String(dict.Last || '').trim();
  const nickname = String(dict.Nickname || '').trim();
  const org = String(dict.Organization || '').trim();
  const jobTitle = String(dict.JobTitle || '').trim();

  const fullName = [first, middle, last].filter(Boolean).join(' ').trim() || [first, last].filter(Boolean).join(' ').trim();
  if (!fullName) return null;

  let birthday = '';
  if (dict.Birthday !== undefined && dict.Birthday !== null) {
    const compYear = dict.BirthdayComponents?.year ?? null;
    birthday = appleDateToBirthdayIso(dict.Birthday, compYear);
  } else if (dict.BirthdayComponents && typeof dict.BirthdayComponents === 'object') {
    const bc = dict.BirthdayComponents;
    if (bc.month && bc.day) {
      const yr = (bc.year && bc.year > 1604) ? String(bc.year) : '-';
      birthday = yr === '-' ? `--${pad2(bc.month)}-${pad2(bc.day)}` : `${yr}-${pad2(bc.month)}-${pad2(bc.day)}`;
    }
  }

  const extractMultiValues = (field) => {
    if (!field) return [];
    if (Array.isArray(field)) return field;
    if (Array.isArray(field.values)) return field.values;
    return [];
  };

  const emails = extractMultiValues(dict.Email).map(v => String(v || '').trim()).filter(Boolean);
  const phones = extractMultiValues(dict.Phone).map(v => String(v || '').trim()).filter(Boolean);
  const addrs = extractMultiValues(dict.Address).filter(a => a && typeof a === 'object');
  let adrObj = null;
  if (addrs.length > 0) {
    const a = addrs[0];
    adrObj = {
      street: String(a.Street || '').replace(/\r?\n/g, ', ').trim(),
      city: String(a.City || '').trim(),
      state: String(a.State || '').trim(),
      zip: String(a.ZIP || a.PostalCode || '').trim(),
      country: String(a.Country || '').trim(),
    };
  }

  return {
    first,
    middle,
    last,
    name: fullName,
    nickname,
    birthday,
    email: emails[0] || '',
    phone: phones[0] || '',
    org: [jobTitle, org].filter(Boolean).join(' at ') || org || jobTitle,
    address: adrObj,
    note: String(dict.Note || '').trim(),
  };
}

export function parseAbcdpBuffer(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length < 16) return null;
  const head = String.fromCharCode(...bytes.subarray(0, 8));
  let dict = null;
  if (head.startsWith('bplist0')) {
    dict = parseBinaryPlist(bytes);
  } else {
    const txt = new TextDecoder('utf-8').decode(bytes);
    if (txt.includes('<plist')) dict = parseXmlPlist(txt);
  }
  return extractContactFromAbcdpDict(dict);
}

/* ---------- 2. Pure-JS Read-Only SQLite 3 Parser for `AddressBook-v22.abcddb` ---------- */

function readVarint(bytes, offset) {
  let value = 0;
  for (let i = 0; i < 8; i++) {
    const b = bytes[offset + i];
    value = value * 128 + (b & 0x7f);
    if ((b & 0x80) === 0) return { value, length: i + 1 };
  }
  const b8 = bytes[offset + 8];
  value = value * 256 + b8;
  return { value, length: 9 };
}

function readSignedIntBE(bytes, pos, len) {
  if (len === 1) {
    const v = bytes[pos];
    return (v & 0x80) ? v - 256 : v;
  }
  if (len === 2) {
    const v = (bytes[pos] << 8) | bytes[pos + 1];
    return (v & 0x8000) ? v - 65536 : v;
  }
  if (len === 3) {
    const v = (bytes[pos] << 16) | (bytes[pos + 1] << 8) | bytes[pos + 2];
    return (v & 0x800000) ? v - 16777216 : v;
  }
  if (len === 4) {
    return new DataView(bytes.buffer, bytes.byteOffset + pos, 4).getInt32(0, false);
  }
  if (len === 6) {
    const hi = new DataView(bytes.buffer, bytes.byteOffset + pos, 2).getInt16(0, false);
    const lo = new DataView(bytes.buffer, bytes.byteOffset + pos + 2, 4).getUint32(0, false);
    return hi * 4294967296 + lo;
  }
  if (len === 8) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset + pos, 8);
    return dv.getInt32(0, false) * 4294967296 + dv.getUint32(4, false);
  }
  return 0;
}

function parseCreateTableColumns(sql) {
  const open = sql.indexOf('(');
  const close = sql.lastIndexOf(')');
  if (open < 0 || close <= open) return [];
  const inner = sql.slice(open + 1, close);
  const parts = [];
  let cur = '';
  let depth = 0;
  for (const ch of inner) {
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());

  const cols = [];
  for (const part of parts) {
    if (/^(PRIMARY|UNIQUE|CHECK|FOREIGN|CONSTRAINT)\b/i.test(part)) continue;
    const m = part.match(/^(?:["`\[]([^"`\]]+)["`\]]|([A-Za-z0-9_]+))\s*(.*)$/s);
    if (!m) continue;
    const name = (m[1] || m[2] || '').toUpperCase();
    const rest = m[3] || '';
    const isIntPk = /\bINTEGER\s+PRIMARY\s+KEY\b/i.test(rest);
    cols.push({ name, isIntPk });
  }
  return cols;
}

export function parseAbcddbSqlite(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length < 100) return [];
  const magic = String.fromCharCode(...bytes.subarray(0, 15));
  if (magic !== 'SQLite format 3') return [];

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pageSize = dv.getUint16(16, false);
  if (pageSize === 1) pageSize = 65536;
  const reservedSpace = bytes[20] || 0;
  const usableSize = pageSize - reservedSpace;
  if (usableSize < 480) return [];
  const utf8 = new TextDecoder('utf-8');

  function readOverflowPayload(localBytes, totalPayloadLen, overflowPage) {
    const full = new Uint8Array(totalPayloadLen);
    full.set(localBytes, 0);
    let offset = localBytes.length;
    let nextPg = overflowPage;
    let guard = 0;
    while (nextPg > 0 && offset < totalPayloadLen && guard++ < 512) {
      const pgStart = (nextPg - 1) * pageSize;
      if (pgStart + usableSize > bytes.length) break;
      nextPg = dv.getUint32(pgStart, false);
      const chunkLen = Math.min(usableSize - 4, totalPayloadLen - offset);
      full.set(bytes.subarray(pgStart + 4, pgStart + 4 + chunkLen), offset);
      offset += chunkLen;
    }
    return full;
  }

  function decodeRecord(payload) {
    const hdrVar = readVarint(payload, 0);
    const hdrEnd = hdrVar.value;
    const serialTypes = [];
    let hPos = hdrVar.length;
    while (hPos < hdrEnd && hPos < payload.length) {
      const st = readVarint(payload, hPos);
      serialTypes.push(st.value);
      hPos += st.length;
    }
    const values = [];
    let dPos = hdrEnd;
    const recDv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    for (const st of serialTypes) {
      if (st === 0) { values.push(null); }
      else if (st === 8) { values.push(0); }
      else if (st === 9) { values.push(1); }
      else if (st >= 1 && st <= 6) {
        const len = st <= 4 ? st : (st === 5 ? 6 : 8);
        values.push(dPos + len <= payload.length ? readSignedIntBE(payload, dPos, len) : null);
        dPos += len;
      } else if (st === 7) {
        values.push(dPos + 8 <= payload.length ? recDv.getFloat64(dPos, false) : null);
        dPos += 8;
      } else if (st >= 12 && st % 2 === 0) {
        const len = (st - 12) / 2;
        values.push(payload.subarray(dPos, dPos + len));
        dPos += len;
      } else if (st >= 13 && st % 2 === 1) {
        const len = (st - 13) / 2;
        values.push(utf8.decode(payload.subarray(dPos, dPos + len)));
        dPos += len;
      } else {
        values.push(null);
      }
    }
    return values;
  }

  function scanTableBTree(rootPage, visited = new Set()) {
    const rows = [];
    if (!rootPage || rootPage < 1 || visited.has(rootPage)) return rows;
    visited.add(rootPage);

    const pageStart = (rootPage - 1) * pageSize;
    if (pageStart + 12 > bytes.length) return rows;
    const hdrOffset = rootPage === 1 ? 100 : pageStart;
    const pageType = bytes[hdrOffset];
    const cellCount = dv.getUint16(hdrOffset + 3, false);

    if (pageType === 0x05) {
      // Interior table b-tree page
      const rightMost = dv.getUint32(hdrOffset + 8, false);
      const ptrBase = hdrOffset + 12;
      for (let i = 0; i < cellCount; i++) {
        const cellOffset = pageStart + dv.getUint16(ptrBase + i * 2, false);
        if (cellOffset + 4 <= bytes.length) {
          const leftChild = dv.getUint32(cellOffset, false);
          rows.push(...scanTableBTree(leftChild, visited));
        }
      }
      rows.push(...scanTableBTree(rightMost, visited));
    } else if (pageType === 0x0d) {
      // Leaf table b-tree page
      const ptrBase = hdrOffset + 8;
      const maxLocal = usableSize - 35;
      const minLocal = ((usableSize - 12) * 32 / 255) | 0 - 23;
      for (let i = 0; i < cellCount; i++) {
        const cellPos = pageStart + dv.getUint16(ptrBase + i * 2, false);
        if (cellPos >= bytes.length) continue;
        const pVar = readVarint(bytes, cellPos);
        const totalLen = pVar.value;
        const rVar = readVarint(bytes, cellPos + pVar.length);
        const rowid = rVar.value;
        const dataStart = cellPos + pVar.length + rVar.length;

        let payload;
        if (totalLen <= maxLocal) {
          payload = bytes.subarray(dataStart, dataStart + totalLen);
        } else {
          const k = minLocal + ((totalLen - minLocal) % (usableSize - 4));
          const localLen = k <= maxLocal ? k : minLocal;
          const overflowPg = dv.getUint32(dataStart + localLen, false);
          payload = readOverflowPayload(bytes.subarray(dataStart, dataStart + localLen), totalLen, overflowPg);
        }
        rows.push({ rowid, values: decodeRecord(payload) });
      }
    }
    return rows;
  }

  const masterRows = scanTableBTree(1);
  const tables = new Map();
  for (const r of masterRows) {
    const [type, name, , rootpage, sql] = r.values;
    if (type === 'table' && typeof name === 'string' && typeof sql === 'string' && rootpage > 0) {
      tables.set(name.toUpperCase(), { rootpage, cols: parseCreateTableColumns(sql) });
    }
  }

  const readTableObjects = (tableName) => {
    const meta = tables.get(tableName.toUpperCase());
    if (!meta) return [];
    const rawRows = scanTableBTree(meta.rootpage);
    return rawRows.map(({ rowid, values }) => {
      const obj = { _ROWID: rowid };
      meta.cols.forEach((c, idx) => {
        obj[c.name] = c.isIntPk && (values[idx] === null || values[idx] === undefined) ? rowid : values[idx];
      });
      return obj;
    });
  };

  const records = readTableObjects('ZABCDRECORD');
  if (records.length === 0) return [];

  const emailsByOwner = new Map();
  for (const e of readTableObjects('ZABCDEMAILADDRESS')) {
    const owner = e.ZOWNER;
    const addr = String(e.ZADDRESS || e.ZADDRESSNORMALIZED || '').trim();
    if (owner && addr && !emailsByOwner.has(owner)) emailsByOwner.set(owner, addr);
  }

  const phonesByOwner = new Map();
  for (const ph of readTableObjects('ZABCDPHONENUMBER')) {
    const owner = ph.ZOWNER;
    const num = String(ph.ZFULLNUMBER || '').trim();
    if (owner && num && !phonesByOwner.has(owner)) phonesByOwner.set(owner, num);
  }

  const addrByOwner = new Map();
  for (const a of readTableObjects('ZABCDPOSTALADDRESS')) {
    const owner = a.ZOWNER;
    if (!owner || addrByOwner.has(owner)) continue;
    addrByOwner.set(owner, {
      street: String(a.ZSTREET || '').replace(/\r?\n/g, ', ').trim(),
      city: String(a.ZCITY || '').trim(),
      state: String(a.ZSTATE || '').trim(),
      zip: String(a.ZZIPCODE || '').trim(),
      country: String(a.ZCOUNTRYNAME || '').trim(),
    });
  }

  const contacts = [];
  for (const r of records) {
    const pk = r.Z_PK ?? r._ROWID;
    const first = String(r.ZFIRSTNAME || '').trim();
    const middle = String(r.ZMIDDLENAME || '').trim();
    const last = String(r.ZLASTNAME || '').trim();
    const fullName = [first, middle, last].filter(Boolean).join(' ').trim();
    if (!fullName) continue;

    let birthday = '';
    if (typeof r.ZBIRTHDAY === 'number' && Number.isFinite(r.ZBIRTHDAY)) {
      const expYr = typeof r.ZBIRTHDAYYEAR === 'number' ? r.ZBIRTHDAYYEAR : null;
      birthday = appleDateToBirthdayIso(r.ZBIRTHDAY, expYr);
    }

    const nickname = String(r.ZNICKNAME || '').trim();
    const org = String(r.ZORGANIZATION || '').trim();
    const jobTitle = String(r.ZJOBTITLE || '').trim();

    contacts.push({
      first,
      middle,
      last,
      name: fullName,
      nickname,
      birthday,
      email: emailsByOwner.get(pk) || '',
      phone: phonesByOwner.get(pk) || '',
      org: [jobTitle, org].filter(Boolean).join(' at ') || org || jobTitle,
      address: addrByOwner.get(pk) || null,
      note: '',
    });
  }
  return contacts;
}

/* ---------- 3. Pure-JS ZIP Extractor (for `.abbu.zip` / compressed archives) ---------- */

async function inflateRawBytes(compressedBytes) {
  if (typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(compressedBytes);
    writer.close();
    const chunks = [];
    const reader = ds.readable.getReader();
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
    const out = new Uint8Array(total);
    let pos = 0;
    for (const c of chunks) { out.set(c, pos); pos += c.length; }
    return out;
  }
  // Node.js fallback for tests if DecompressionStream is absent
  const zlib = await import('node:zlib');
  return new Uint8Array(zlib.inflateRawSync(compressedBytes));
}

export async function extractZipEntries(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 22 || dv.getUint32(0, true) !== 0x04034b50) return [];

  // Locate End of Central Directory (EOCD: 0x06054b50)
  let eocdPos = -1;
  const minPos = Math.max(0, bytes.length - 65558);
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocdPos = i; break; }
  }
  if (eocdPos < 0) return [];

  const cdCount = dv.getUint16(eocdPos + 10, true);
  const cdOffset = dv.getUint32(eocdPos + 16, true);
  const utf8 = new TextDecoder('utf-8');
  const entries = [];

  let ptr = cdOffset;
  for (let i = 0; i < cdCount && ptr + 46 <= bytes.length; i++) {
    if (dv.getUint32(ptr, true) !== 0x02014b50) break;
    const method = dv.getUint16(ptr + 10, true);
    const compSize = dv.getUint32(ptr + 20, true);
    const nameLen = dv.getUint16(ptr + 28, true);
    const extraLen = dv.getUint16(ptr + 30, true);
    const commentLen = dv.getUint16(ptr + 32, true);
    const localHdrOffset = dv.getUint32(ptr + 42, true);
    const name = utf8.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/') || name.includes('__MACOSX/')) continue;
    const lower = name.toLowerCase();
    if (
      !lower.endsWith('.abcdp') &&
      !lower.endsWith('.abcddb') &&
      !lower.endsWith('.vcf') &&
      !lower.endsWith('.csv') &&
      !lower.endsWith('.xml') &&
      !lower.endsWith('.rels')
    ) continue;

    if (localHdrOffset + 30 > bytes.length || dv.getUint32(localHdrOffset, true) !== 0x04034b50) continue;
    const lNameLen = dv.getUint16(localHdrOffset + 26, true);
    const lExtraLen = dv.getUint16(localHdrOffset + 28, true);
    const dataStart = localHdrOffset + 30 + lNameLen + lExtraLen;
    const compSlice = bytes.subarray(dataStart, dataStart + compSize);

    let data = null;
    if (method === 0) data = compSlice;
    else if (method === 8) data = await inflateRawBytes(compSlice);
    if (data) entries.push({ name, bytes: data });
  }
  return entries;
}

/* ---------- 4. Convert Extracted Contacts to Unified vCard 3.0 + Deduplicate ---------- */

function escVcf(s) {
  return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

export function contactsToVCardText(contacts = []) {
  const seen = new Map();
  for (const c of contacts) {
    if (!c?.name) continue;
    const key = `${c.name.toLowerCase().replace(/\s+/g, ' ')}|${(c.birthday || '').slice(-5)}`;
    if (!seen.has(key)) {
      seen.set(key, { ...c });
    } else {
      const prev = seen.get(key);
      if (!prev.birthday && c.birthday) prev.birthday = c.birthday;
      if (!prev.email && c.email) prev.email = c.email;
      if (!prev.phone && c.phone) prev.phone = c.phone;
      if (!prev.address && c.address) prev.address = c.address;
      if (!prev.nickname && c.nickname) prev.nickname = c.nickname;
      if (!prev.org && c.org) prev.org = c.org;
    }
  }

  const lines = [];
  for (const c of seen.values()) {
    lines.push('BEGIN:VCARD');
    lines.push('VERSION:3.0');
    lines.push(`N:${escVcf(c.last)};${escVcf(c.first)};${escVcf(c.middle)};;`);
    lines.push(`FN:${escVcf(c.name)}`);
    if (c.nickname) lines.push(`NICKNAME:${escVcf(c.nickname)}`);
    if (c.birthday) lines.push(`BDAY:${c.birthday}`);
    if (c.email) lines.push(`EMAIL;TYPE=INTERNET:${c.email}`);
    if (c.phone) lines.push(`TEL;TYPE=CELL:${c.phone}`);
    if (c.org) lines.push(`ORG:${escVcf(c.org)}`);
    if (c.address && (c.address.city || c.address.state || c.address.street || c.address.country)) {
      const a = c.address;
      lines.push(`ADR;TYPE=HOME:;;${escVcf(a.street)};${escVcf(a.city)};${escVcf(a.state)};${escVcf(a.zip)};${escVcf(a.country)}`);
    }
    if (c.note) lines.push(`NOTE:${escVcf(c.note)}`);
    lines.push('END:VCARD');
  }
  return lines.join('\r\n') + (lines.length ? '\r\n' : '');
}

/**
 * Recursively collects File objects from a DragEvent `dataTransfer` (supports dragging a macOS
 * `.abbu` Contacts Archive package directly from Finder onto the browser!).
 */
export async function collectFilesFromDataTransfer(dataTransfer) {
  const items = Array.from(dataTransfer?.items || []);
  const entryRoots = items
    .map(it => (typeof it.webkitGetAsEntry === 'function' ? it.webkitGetAsEntry() : null))
    .filter(Boolean);

  if (entryRoots.length === 0) {
    return Array.from(dataTransfer?.files || []);
  }

  const collected = [];
  async function walkEntry(entry, prefix = '') {
    if (!entry) return;
    if (entry.isFile) {
      const file = await new Promise((res) => entry.file(f => res(f), () => res(null)));
      if (file) {
        try {
          if (!file.webkitRelativePath && prefix) {
            Object.defineProperty(file, '_relPath', { value: `${prefix}${file.name}` });
          }
        } catch {}
        collected.push(file);
      }
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      let batch = [];
      do {
        batch = await new Promise((res) => reader.readEntries(entries => res(entries || []), () => res([])));
        for (const child of batch) {
          await walkEntry(child, `${prefix}${entry.name}/`);
        }
      } while (batch.length > 0);
    }
  }

  for (const root of entryRoots) {
    await walkEntry(root, '');
  }
  return collected.length > 0 ? collected : Array.from(dataTransfer?.files || []);
}

/**
 * Universal Contacts File / `.abbu` Bundle Reader:
 * Accepts an array of browser `File` objects (or `{ name, bytes }` objects in tests) from:
 *  - A macOS `.abbu` Contacts Archive directory/package (drag-and-dropped or picked via folder picker)
 *  - A zipped `.abbu.zip` / `.zip` archive
 *  - Individual `.abcdp`, `AddressBook-v22.abcddb`, `.vcf`, or `.csv` files
 * Returns `{ text, fileName, format, contactCount }` where `text` is normalized `.vcf` or `.csv`!
 */
export async function normalizeContactsInputFiles(inputFiles = []) {
  const list = Array.from(inputFiles || []);
  if (list.length === 0) return { text: '', fileName: '', format: 'empty', contactCount: 0 };

  const rawEntries = [];
  for (const item of list) {
    const name = String(item._relPath || item.webkitRelativePath || item.name || '');
    const lower = name.toLowerCase();
    const getBytes = async () => {
      if (item.bytes instanceof Uint8Array) return item.bytes;
      if (typeof item.arrayBuffer === 'function') return new Uint8Array(await item.arrayBuffer());
      return new Uint8Array(0);
    };

    if (lower.endsWith('.zip') || (lower.endsWith('.abbu') && typeof item.arrayBuffer === 'function' && item.size > 0)) {
      const bytes = await getBytes();
      if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
        const unzipped = await extractZipEntries(bytes);
        rawEntries.push(...unzipped);
        continue;
      }
    }

    if (lower.endsWith('.abcdp') || lower.endsWith('.abcddb') || lower.endsWith('.vcf') || lower.endsWith('.csv')) {
      rawEntries.push({ name, bytes: await getBytes() });
    }
  }

  // If single CSV or VCF file, return directly
  if (rawEntries.length === 1) {
    const only = rawEntries[0];
    const lower = only.name.toLowerCase();
    if (lower.endsWith('.vcf') || lower.endsWith('.csv')) {
      const text = new TextDecoder('utf-8').decode(only.bytes);
      return {
        text,
        fileName: only.name,
        format: lower.endsWith('.vcf') ? 'vcf' : 'csv',
        contactCount: lower.endsWith('.vcf') ? (text.match(/BEGIN:VCARD/gi) || []).length : Math.max(0, text.trim().split(/\r?\n/).length - 1),
      };
    }
  }

  const contacts = [];
  const vcfChunks = [];

  for (const entry of rawEntries) {
    const lower = entry.name.toLowerCase();
    if (lower.endsWith('.abcdp')) {
      const c = parseAbcdpBuffer(entry.bytes);
      if (c) contacts.push(c);
    } else if (lower.endsWith('.abcddb')) {
      const sqliteContacts = parseAbcddbSqlite(entry.bytes);
      contacts.push(...sqliteContacts);
    } else if (lower.endsWith('.vcf')) {
      vcfChunks.push(new TextDecoder('utf-8').decode(entry.bytes));
    }
  }

  const synthesizedVcf = contacts.length > 0 ? contactsToVCardText(contacts) : '';
  const combinedVcf = [synthesizedVcf, ...vcfChunks].filter(Boolean).join('\r\n');
  const cardCount = (combinedVcf.match(/BEGIN:VCARD/gi) || []).length;

  return {
    text: combinedVcf,
    fileName: 'apple-contacts-archive.vcf',
    format: 'abbu',
    contactCount: cardCount,
  };
}
