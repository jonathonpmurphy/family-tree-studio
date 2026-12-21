/**
 * qr-encoder.js — Pure-JavaScript ISO/IEC 18004 QR Code Generator (Byte Mode, Versions 1–10).
 * Zero external dependencies, zero third-party QR API calls (100% browser-local & privacy-safe!).
 * Supports Error Correction Level L (up to 271 bytes) and M (up to 213 bytes) with full GF(256)
 * Reed-Solomon error correction, alignment patterns, BCH format/version strings, and 8-mask scoring.
 */

// GF(256) exp/log lookup tables with primitive polynomial 0x11d (x^8 + x^4 + x^3 + x^2 + 1)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (const byte of data) {
    const factor = byte ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let i = 0; i < ecCount; i++) {
        rem[i] ^= gfMul(gen[i + 1], factor);
      }
    }
  }
  return rem;
}

// ISO/IEC 18004 Versions 1..10 specs: [version, totalDataCodewords, ecPerBlock, [[numBlocks, dataPerBlock], ...]]
const EC_SPECS = {
  L: [
    null,
    [1, 19, 7, [[1, 19]]],
    [2, 34, 10, [[1, 34]]],
    [3, 55, 15, [[1, 55]]],
    [4, 80, 20, [[1, 80]]],
    [5, 108, 26, [[1, 108]]],
    [6, 136, 18, [[2, 68]]],
    [7, 156, 20, [[2, 78]]],
    [8, 194, 24, [[2, 97]]],
    [9, 232, 30, [[2, 116]]],
    [10, 274, 18, [[2, 68], [2, 69]]],
  ],
  M: [
    null,
    [1, 16, 10, [[1, 16]]],
    [2, 28, 16, [[1, 28]]],
    [3, 44, 26, [[1, 44]]],
    [4, 64, 18, [[2, 32]]],
    [5, 86, 24, [[2, 43]]],
    [6, 108, 16, [[4, 27]]],
    [7, 124, 18, [[4, 31]]],
    [8, 154, 22, [[2, 38], [2, 39]]],
    [9, 182, 22, [[3, 36], [2, 37]]],
    [10, 216, 26, [[4, 43], [1, 44]]],
  ],
};

const ALIGN_COORDS = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

// Precomputed BCH(18,6) version info bits for Versions 7..10
const VERSION_INFO = {
  7: 0x07c94,
  8: 0x085bc,
  9: 0x09a99,
  10: 0x0a4d3,
};

function computeFormatBits(ecLevel, maskId) {
  // L -> 01 (1), M -> 00 (0)
  const ecBits = ecLevel === 'L' ? 1 : 0;
  const data = (ecBits << 3) | maskId;
  let rem = data << 10;
  for (let i = 4; i >= 0; i--) {
    if (rem & (1 << (i + 10))) rem ^= 0x537 << i;
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function utf8Bytes(str) {
  if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(str));
  return Array.from(Buffer.from(str, 'utf8'));
}

function buildCodewords(bytes, spec) {
  const [version, totalData, ecPerBlock, groups] = spec;
  const countBits = version <= 9 ? 8 : 16;
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };

  // Mode indicator 0100 (Byte mode)
  pushBits(0b0100, 4);
  pushBits(bytes.length, countBits);
  for (const b of bytes) pushBits(b, 8);

  const capacityBits = totalData * 8;
  // Terminator (up to 4 zeros)
  const termLen = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < termLen; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCw = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    dataCw.push(byte);
  }
  const padBytes = [0xec, 0x11];
  let pi = 0;
  while (dataCw.length < totalData) {
    dataCw.push(padBytes[pi++ % 2]);
  }

  // Split into RS blocks & interleave
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (const [numBlocks, blockLen] of groups) {
    for (let b = 0; b < numBlocks; b++) {
      const slice = dataCw.slice(offset, offset + blockLen);
      offset += blockLen;
      dataBlocks.push(slice);
      ecBlocks.push(Array.from(rsComputeEc(slice, ecPerBlock)));
    }
  }

  const out = [];
  const maxDataLen = Math.max(...dataBlocks.map(b => b.length));
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) if (i < blk.length) out.push(blk[i]);
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const blk of ecBlocks) out.push(blk[i]);
  }
  return out;
}

function createFunctionMatrix(version) {
  const size = version * 4 + 17;
  const mod = Array.from({ length: size }, () => new Int8Array(size).fill(-1)); // -1 = empty, 0 = white, 1 = black
  const isFn = Array.from({ length: size }, () => new Uint8Array(size));

  const setFn = (r, c, v) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      mod[r][c] = v ? 1 : 0;
      isFn[r][c] = 1;
    }
  };

  // Finder patterns + separators
  const drawFinder = (tr, tc) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr, c = tc + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFn(r, c, inOuter && (onBorder || inCenter));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }

  // Alignment patterns (skip ONLY the 3 corner finder zones — NOT the timing line at row/col 6!)
  const coords = ALIGN_COORDS[version] || [];
  for (const ar of coords) {
    for (const ac of coords) {
      const hitsFinder = (ar <= 8 && ac <= 8) || (ar <= 8 && ac >= size - 9) || (ar >= size - 9 && ac <= 8);
      if (hitsFinder) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFn(ar + dr, ac + dc, dark);
        }
      }
    }
  }

  // Reserve format info strips + Dark module
  for (let i = 0; i <= 8; i++) {
    if (!isFn[8][i]) setFn(8, i, 0);
    if (!isFn[i][8]) setFn(i, 8, 0);
  }
  for (let i = 0; i < 8; i++) {
    setFn(8, size - 1 - i, 0);
    setFn(size - 1 - i, 8, 0);
  }
  setFn(4 * version + 9, 8, 1); // mandatory dark module

  // Version info blocks (v >= 7)
  if (version >= 7 && VERSION_INFO[version]) {
    const vbits = VERSION_INFO[version];
    for (let i = 0; i < 18; i++) {
      const bit = (vbits >> i) & 1;
      const r = Math.floor(i / 3);
      const c = size - 11 + (i % 3);
      setFn(r, c, bit);
      setFn(c, r, bit);
    }
  }

  return { size, mod, isFn };
}

function placeDataBits(size, mod, isFn, codewords) {
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol--; // skip vertical timing column
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = rightCol - dx;
        if (isFn[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        mod[r][c] = bit;
      }
    }
    upward = !upward;
  }
}

function applyMaskAndFormat(size, baseMod, isFn, ecLevel, maskId) {
  const m = baseMod.map(row => Int8Array.from(row));
  const maskPred = (r, c) => {
    switch (maskId) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  };
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!isFn[r][c] && maskPred(r, c)) m[r][c] ^= 1;
    }
  }

  // Write 15-bit format info around finders
  const fmt = computeFormatBits(ecLevel, maskId);
  const fbit = (i) => (fmt >> i) & 1;

  // Top-left horizontal & vertical
  for (let i = 0; i <= 5; i++) m[8][i] = fbit(14 - i);
  m[8][7] = fbit(8);
  m[8][8] = fbit(7);
  m[7][8] = fbit(6);
  for (let i = 0; i <= 5; i++) m[5 - i][8] = fbit(5 - i);

  // Bottom-left vertical & top-right horizontal
  for (let i = 0; i < 7; i++) m[size - 1 - i][8] = fbit(14 - i);
  for (let i = 0; i < 8; i++) m[8][size - 8 + i] = fbit(7 - i);

  return m;
}

function penaltyScore(size, m) {
  let score = 0;
  // Rule 1: 5+ same-color runs
  for (let r = 0; r < size; r++) {
    let run = 1;
    for (let c = 1; c < size; c++) {
      if (m[r][c] === m[r][c - 1]) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  for (let c = 0; c < size; c++) {
    let run = 1;
    for (let r = 1; r < size; r++) {
      if (m[r][c] === m[r - 1][c]) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = m[r][c];
      if (v === m[r][c + 1] && v === m[r + 1][c] && v === m[r + 1][c + 1]) score += 3;
    }
  }
  // Rule 4: dark/light balance
  let dark = 0;
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (m[r][c]) dark++;
  const pct = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

export function encodeQrMatrix(text, preferredEc = 'M') {
  const bytes = utf8Bytes(String(text || ''));
  let ecLevel = preferredEc === 'L' ? 'L' : 'M';
  let chosen = null;

  const findVersion = (ec) => {
    for (let v = 1; v <= 10; v++) {
      const spec = EC_SPECS[ec][v];
      const headerBits = 4 + (v <= 9 ? 8 : 16);
      const maxBytes = Math.floor((spec[1] * 8 - headerBits) / 8);
      if (bytes.length <= maxBytes) return spec;
    }
    return null;
  };

  chosen = findVersion(ecLevel);
  if (!chosen && ecLevel === 'M') {
    ecLevel = 'L';
    chosen = findVersion('L');
  }
  if (!chosen) {
    throw new Error(`URL too long for standalone QR code (${bytes.length} bytes; use a Short Dynamic QR link instead)`);
  }

  const version = chosen[0];
  const codewords = buildCodewords(bytes, chosen);
  const { size, mod, isFn } = createFunctionMatrix(version);
  placeDataBits(size, mod, isFn, codewords);

  let bestMatrix = null;
  let bestScore = Infinity;
  for (let maskId = 0; maskId < 8; maskId++) {
    const candidate = applyMaskAndFormat(size, mod, isFn, ecLevel, maskId);
    const sc = penaltyScore(size, candidate);
    if (sc < bestScore) {
      bestScore = sc;
      bestMatrix = candidate;
    }
  }

  return { version, size, ecLevel, matrix: bestMatrix };
}

export function renderQrSvg(text, opts = {}) {
  const { size = 240, fg = '#1A2320', bg = '#FFFFFF', margin = 4, ecLevel = 'M' } = opts;
  const qr = encodeQrMatrix(text, ecLevel);
  const full = qr.size + margin * 2;
  let pathData = '';
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (qr.matrix[r][c]) {
        pathData += `M${c + margin},${r + margin}h1v1h-1z`;
      }
    }
  }
  return {
    ...qr,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="Scannable QR Code"><rect width="${full}" height="${full}" fill="${bg}"/><path d="${pathData}" fill="${fg}"/></svg>`,
  };
}
