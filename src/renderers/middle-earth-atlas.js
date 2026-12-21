/**
 * middle-earth-atlas.js — Illustrated Tolkien-Style Vector Cartography for the Shire Demo.
 * Renders a crisp, multi-layer parchment atlas of Northwestern Middle-earth calibrated
 * pixel-for-pixel to `MIDDLE_EARTH_PLACES` (0..100 percentage coordinates):
 *   - Coastlines (Gulf of Lune, Grey Havens, Lindon, Bay of Belfalas) + ocean wave ripples & Elven ship
 *   - Shaded mountain ranges (Blue Mountains, Misty Mountains, Grey Mountains, Iron Hills, White Mountains, Erebor, Mordor)
 *   - Winding river networks (Lune, Brandywine, Bruinen, Great River Anduin, Forest River, River Running & Long Lake)
 *   - Illustrated woodlands (The Shire green rolling hills, Old Forest, Trollshaws, Lothlorien gold, Mirkwood, Fangorn)
 *   - Great East Road, double cartographic border, rhumb lines & 8-point Compass Rose
 * Works at any `(W, H)` viewport in both Light Parchment and Dark Midnight/Emerald themes!
 */

function mountainCluster(peaks, sx, sy, stroke, shade, highlight) {
  let out = '';
  for (const [px, py, size = 1] of peaks) {
    const cx = sx(px);
    const cy = sy(py);
    const hw = sx(1.45 * size);
    const hh = sy(2.85 * size);
    // Lit west face + shaded east face (classic hand-inked Tolkien relief!)
    out += `<polygon points="${(cx - hw).toFixed(1)},${(cy + hh * 0.45).toFixed(1)} ${cx.toFixed(1)},${(cy - hh).toFixed(1)} ${(cx + hw * 0.14).toFixed(1)},${(cy + hh * 0.48).toFixed(1)}" fill="${highlight}" stroke="${stroke}" stroke-width="0.9" stroke-linejoin="round"/>`;
    out += `<polygon points="${cx.toFixed(1)},${(cy - hh).toFixed(1)} ${(cx + hw).toFixed(1)},${(cy + hh * 0.45).toFixed(1)} ${(cx + hw * 0.14).toFixed(1)},${(cy + hh * 0.48).toFixed(1)}" fill="${shade}" stroke="${stroke}" stroke-width="0.9" stroke-linejoin="round"/>`;
  }
  return out;
}

function treeCluster(trees, sx, sy, fill, stroke, radiusScale = 1) {
  let out = '';
  for (const [tx, ty, s = 1] of trees) {
    const cx = sx(tx);
    const cy = sy(ty);
    const r = Math.max(2.6, sx(0.78 * s * radiusScale));
    // Soft canopy tuft + tiny trunk tick
    out += `<path d="M ${(cx - r * 0.85).toFixed(1)} ${(cy + r * 0.25).toFixed(1)} C ${(cx - r * 1.05).toFixed(1)} ${(cy - r * 0.55).toFixed(1)}, ${(cx - r * 0.2).toFixed(1)} ${(cy - r * 1.15).toFixed(1)}, ${cx.toFixed(1)} ${(cy - r * 0.85).toFixed(1)} C ${(cx + r * 0.35).toFixed(1)} ${(cy - r * 1.15).toFixed(1)}, ${(cx + r * 1.05).toFixed(1)} ${(cy - r * 0.5).toFixed(1)}, ${(cx + r * 0.85).toFixed(1)} ${(cy + r * 0.25).toFixed(1)} Z" fill="${fill}" stroke="${stroke}" stroke-width="0.65"/>`;
  }
  return out;
}

function hillCluster(hills, sx, sy, fill, stroke) {
  let out = '';
  for (const [hx, hy, s = 1] of hills) {
    const cx = sx(hx);
    const cy = sy(hy);
    const rx = sx(1.65 * s);
    const ry = sy(1.25 * s);
    out += `<path d="M ${(cx - rx).toFixed(1)} ${cy.toFixed(1)} Q ${cx.toFixed(1)} ${(cy - ry * 1.65).toFixed(1)} ${(cx + rx).toFixed(1)} ${cy.toFixed(1)}" fill="${fill}" stroke="${stroke}" stroke-width="0.85" stroke-linecap="round"/>`;
  }
  return out;
}

export function renderMiddleEarthAtlasSvg(W, H, opts = {}) {
  const isDark = Boolean(opts.isDark);
  const rx = opts.rx ?? 16;
  const clipId = `meClip_${Math.round(W)}_${Math.round(H)}_${isDark ? 'd' : 'l'}`;

  const sx = (pct) => (pct / 100) * W;
  const sy = (pct) => (pct / 100) * H;
  const pt = (x, y) => `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`;
  const pathPts = (coords, close = false) =>
    coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${sx(x).toFixed(1)} ${sy(y).toFixed(1)}`).join(' ') + (close ? ' Z' : '');

  const palette = isDark ? {
    seaTop: '#0E222B',
    seaBot: '#091820',
    landTop: '#242D25',
    landBot: '#1B221D',
    shireTint: 'rgba(110, 152, 92, 0.24)',
    shireStroke: 'rgba(164, 198, 126, 0.42)',
    coastInk: '#6E8994',
    waveInk: 'rgba(125, 178, 198, 0.28)',
    river: '#4E8BA8',
    lake: 'rgba(78, 139, 168, 0.55)',
    mtnLit: '#3B4239',
    mtnShade: '#1A211C',
    mtnInk: '#8C9684',
    forestFill: 'rgba(42, 74, 52, 0.85)',
    forestInk: '#6E9A74',
    goldForest: 'rgba(184, 148, 66, 0.42)',
    goldForestInk: '#D4B263',
    road: '#C8A96A',
    border: 'rgba(212, 178, 99, 0.46)',
    labelMajor: '#D6C7A3',
    labelMinor: '#A8B7A6',
    seaLabel: '#7EA5B6',
    compass: '#D4B263',
    doomGlow: '#E06D3E',
  } : {
    seaTop: '#D4E4E8',
    seaBot: '#C0D6DE',
    landTop: '#F6EED8',
    landBot: '#E8DAC0',
    shireTint: 'rgba(130, 166, 98, 0.24)',
    shireStroke: 'rgba(92, 124, 68, 0.42)',
    coastInk: '#6D624E',
    waveInk: 'rgba(78, 118, 136, 0.34)',
    river: '#5C8EA6',
    lake: 'rgba(104, 156, 178, 0.52)',
    mtnLit: '#EFE4CA',
    mtnShade: '#B6A27E',
    mtnInk: '#62523B',
    forestFill: 'rgba(92, 124, 82, 0.42)',
    forestInk: '#4A6644',
    goldForest: 'rgba(212, 172, 78, 0.44)',
    goldForestInk: '#9C7422',
    road: '#8A5B36',
    border: 'rgba(122, 96, 56, 0.48)',
    labelMajor: '#533E24',
    labelMinor: '#6A583E',
    seaLabel: '#4A6E7E',
    compass: '#7A5B2E',
    doomGlow: '#C24A24',
  };

  // Detailed Northwestern Middle-earth continent outline (calibrated to Grey Havens 5,48; Forochel north; Bay of Belfalas south)
  const mainland = [
    [12, -2], [100, -2], [102, 102], [72, 102],
    [68, 94], [63, 89], [56, 87], [49, 89], [44, 83], [36, 80],
    [30, 75], [24, 73], [17, 68], [13, 62], [8, 56], [4, 52],
    [7.5, 49], [4.5, 48], [6.5, 46.5], [3.5, 44], [6, 38], [8, 30],
    [11, 21], [16, 15], [14, 9], [10, 4], [12, -2],
  ];

  // Subtle concentric coastline ripples in Belegaer (The Great Sea)
  const coastWave1 = [
    [2.2, 53], [6.8, 57], [11.5, 63], [15.8, 69.5], [22.8, 74.8],
    [29, 76.8], [35, 81.8], [43, 84.8], [48.5, 90.8], [56, 89], [62, 91], [66.5, 96],
  ];
  const coastWave2 = [
    [1.2, 55], [5.4, 58.8], [10, 64.5], [14.4, 71], [21.5, 76.5],
    [28, 78.6], [34, 83.6], [41.8, 86.5], [47.8, 92.6], [56, 91], [61, 93],
  ];

  // Mountain ranges calibrated to exact place coordinates!
  const blueMountains = [
    [7.2, 26, 0.9], [8.1, 30, 1.05], [7.5, 34, 1.0], [8.2, 38, 1.0], [6.8, 41.5, 0.85],
    [6.6, 55, 0.9], [8.2, 58.5, 0.95], [10.4, 61.5, 0.85],
  ];
  const mistyMountains = [
    [51, 11, 1.25], [49.5, 16, 1.15], [51.2, 21, 1.2], [50.4, 26, 1.15],
    [51.8, 31, 1.2], [50.6, 36, 1.25], [52.0, 41, 1.15], [51.2, 46.5, 1.3],
    [52.5, 51.5, 1.35], [51.0, 56.5, 1.25], [50.2, 61.5, 1.1], [48.8, 65.5, 0.95],
  ];
  const greyMountains = [
    [56, 11, 0.95], [61, 12.5, 1.0], [66, 11.2, 1.05], [71, 12.8, 0.95], [76, 11.5, 1.0], [81, 13, 0.9],
  ];
  const ironHills = [
    [93, 24, 0.95], [95.5, 25.5, 1.0], [97.5, 24, 0.85],
  ];
  const whiteMountains = [
    [51, 77, 1.05], [55.5, 76, 1.1], [60.2, 77.5, 1.15], [65, 78.5, 1.1], [69.5, 79.5, 1.15], [73.2, 80.5, 1.0],
  ];
  const mordorMountains = [
    [82, 76, 1.05], [86, 75.5, 1.0], [90, 76, 1.0], [94, 76.5, 0.95],
    [81.8, 81, 1.0], [82.2, 86, 1.0], [83, 91, 0.95], [87.5, 92, 0.95], [92.5, 91.5, 0.95],
  ];
  const ereborPeak = [
    [85.2, 28.5, 1.15], [87, 26.2, 1.75], [89, 28.5, 1.1],
  ];

  // Illustrated forest clusters (Mirkwood, Old Forest, Trollshaws, Lothlorien, Fangorn)
  const mirkwoodTrees = [
    [64, 29, 1.1], [67, 27, 1.15], [70.5, 28.5, 1.1], [74, 27.5, 1.0], [76.5, 30, 1.05],
    [63, 34, 1.15], [66.5, 33, 1.2], [70, 34, 1.15], [73.5, 33, 1.1], [76.5, 35, 1.05],
    [62.5, 39.5, 1.1], [66, 39, 1.2], [69.5, 40, 1.2], [73, 39.5, 1.15], [76, 40.5, 1.05],
    [63.5, 45, 1.1], [67, 45.5, 1.15], [70.5, 45.5, 1.15], [74, 46, 1.1],
    [65, 50.5, 1.05], [68.5, 51, 1.1], [72, 50.5, 1.0],
  ];
  const eriadorTrees = [
    [27.8, 57.5, 0.95], [29.4, 59, 0.9], [28.4, 60.5, 0.85], // Old Forest
    [36.5, 45.5, 0.85], [38, 46.5, 0.8], // Chetwood
    [41.5, 43, 0.95], [43.5, 42, 0.95], [44.5, 45, 0.9], [42.2, 46.5, 0.85], // Trollshaws
    [54.2, 62.5, 0.95], [56, 63.5, 0.95], [55.2, 65.5, 0.9], // Fangorn
  ];
  const lothlorienTrees = [
    [55.5, 55.5, 0.95], [57.4, 56.5, 1.0], [56.2, 58.2, 0.9],
  ];
  const shireHills = [
    [13.5, 46.5, 0.85], [17.8, 46, 0.9], [12.2, 54.5, 0.9], [18.5, 56.5, 0.95],
    [14.5, 62.5, 0.85], [20.5, 63.5, 0.85], [22.2, 43.5, 0.8],
  ];

  // Compass rose centered in lower-left Great Sea (x=13%, y=84%)
  const crx = sx(13);
  const cry = sy(84);
  const crR = Math.min(W * 0.042, H * 0.088);

  const fontScale = Math.max(0.76, Math.min(1.12, W / 1080));
  const majorFs = (13.5 * fontScale).toFixed(1);
  const minorFs = (10.5 * fontScale).toFixed(1);

  return `
    <defs>
      <clipPath id="${clipId}">
        <rect x="0" y="0" width="${W}" height="${H}" rx="${rx}"/>
      </clipPath>
      <linearGradient id="${clipId}_sea" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${palette.seaTop}"/>
        <stop offset="100%" stop-color="${palette.seaBot}"/>
      </linearGradient>
      <linearGradient id="${clipId}_land" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${palette.landTop}"/>
        <stop offset="100%" stop-color="${palette.landBot}"/>
      </linearGradient>
      <radialGradient id="${clipId}_vignette" cx="50%" cy="50%" r="65%">
        <stop offset="70%" stop-color="rgba(0,0,0,0)"/>
        <stop offset="100%" stop-color="${isDark ? 'rgba(0,0,0,0.34)' : 'rgba(116,86,44,0.16)'}"/>
      </radialGradient>
    </defs>
    <g clip-path="url(#${clipId})">
      <!-- Great Sea base -->
      <rect x="0" y="0" width="${W}" height="${H}" fill="url(#${clipId}_sea)"/>

      <!-- Delicate nautical rhumb lines radiating from Compass Rose -->
      <g stroke="${palette.waveInk}" stroke-width="0.7" stroke-dasharray="3 4" opacity="0.65">
        <line x1="${crx.toFixed(1)}" y1="${cry.toFixed(1)}" x2="${sx(38).toFixed(1)}" y2="${sy(48).toFixed(1)}"/>
        <line x1="${crx.toFixed(1)}" y1="${cry.toFixed(1)}" x2="${sx(4).toFixed(1)}" y2="${sy(48).toFixed(1)}"/>
        <line x1="${crx.toFixed(1)}" y1="${cry.toFixed(1)}" x2="${sx(52).toFixed(1)}" y2="${sy(92).toFixed(1)}"/>
        <line x1="${crx.toFixed(1)}" y1="${cry.toFixed(1)}" x2="${sx(13).toFixed(1)}" y2="${sy(12).toFixed(1)}"/>
      </g>

      <!-- Ocean shoreline ripples -->
      <path d="${pathPts(coastWave1)}" fill="none" stroke="${palette.waveInk}" stroke-width="1.15" stroke-linecap="round"/>
      <path d="${pathPts(coastWave2)}" fill="none" stroke="${palette.waveInk}" stroke-width="0.85" stroke-dasharray="6 4" stroke-linecap="round"/>

      <!-- Middle-earth Mainland Parchment -->
      <path d="${pathPts(mainland, true)}" fill="url(#${clipId}_land)" stroke="${palette.coastInk}" stroke-width="1.65" stroke-linejoin="round"/>

      <!-- The Shire verdant rolling basin highlight -->
      <ellipse cx="${sx(18.5).toFixed(1)}" cy="${sy(53.5).toFixed(1)}" rx="${sx(9.5).toFixed(1)}" ry="${sy(14.5).toFixed(1)}" fill="${palette.shireTint}" stroke="${palette.shireStroke}" stroke-width="1" stroke-dasharray="4 3"/>

      <!-- Mirkwood shaded forest floor -->
      <path d="M ${pt(61.5, 29)} Q ${pt(69, 23)} ${pt(78.5, 28.5)} Q ${pt(79.5, 42)} ${pt(74.5, 52.5)} Q ${pt(65.5, 54.5)} ${pt(61, 45.5)} Z" fill="${isDark ? 'rgba(30,56,40,0.48)' : 'rgba(84,116,74,0.16)'}" stroke="none"/>

      <!-- Rivers & Lakes -->
      <g fill="none" stroke="${palette.river}" stroke-linecap="round" stroke-linejoin="round">
        <!-- River Lune into Gulf of Lune -->
        <path d="M ${pt(11.5, 22)} Q ${pt(9.8, 35)} ${pt(7.2, 47.2)}" stroke-width="1.5" opacity="0.78"/>
        <!-- Lake Evendim & Brandywine (Baranduin) -->
        <ellipse cx="${sx(21).toFixed(1)}" cy="${sy(30).toFixed(1)}" rx="${sx(1.5).toFixed(1)}" ry="${sy(2.4).toFixed(1)}" fill="${palette.lake}" stroke-width="1"/>
        <path d="M ${pt(21.4, 32.4)} Q ${pt(24.5, 43)} ${pt(25.2, 55)} Q ${pt(24.2, 65)} ${pt(20.5, 72)}" stroke-width="2.1" opacity="0.85"/>
        <!-- Bruinen (Loudwater) from Rivendell -->
        <path d="M ${pt(48.5, 41)} Q ${pt(45, 47)} ${pt(42, 55)} Q ${pt(38, 66)} ${pt(32, 76)}" stroke-width="1.5" opacity="0.75"/>
        <!-- Great River Anduin -->
        <path d="M ${pt(55, 17)} Q ${pt(58.5, 31)} ${pt(57.8, 46)} Q ${pt(59.2, 58)} ${pt(65.5, 67)} Q ${pt(73.5, 74)} ${pt(76.2, 82)} Q ${pt(73, 88)} ${pt(67.5, 92.5)}" stroke-width="2.5" opacity="0.86"/>
        <!-- Forest River & River Running (Celduin) into Long Lake (Esgaroth 83,38) -->
        <path d="M ${pt(63, 33)} Q ${pt(73, 34)} ${pt(82, 37.5)}" stroke-width="1.5" opacity="0.8"/>
        <path d="M ${pt(87, 29.5)} Q ${pt(85.5, 34)} ${pt(83.5, 38)} Q ${pt(85.5, 46)} ${pt(89, 55)}" stroke-width="1.7" opacity="0.82"/>
        <!-- Long Lake -->
        <ellipse cx="${sx(83.2).toFixed(1)}" cy="${sy(38.2).toFixed(1)}" rx="${sx(1.9).toFixed(1)}" ry="${sy(2.3).toFixed(1)}" fill="${palette.lake}" stroke-width="1.15"/>
      </g>

      <!-- Shire rolling hills -->
      ${hillCluster(shireHills, sx, sy, 'none', palette.shireStroke)}

      <!-- Woodlands & Forests -->
      ${treeCluster(mirkwoodTrees, sx, sy, palette.forestFill, palette.forestInk, 1.08)}
      ${treeCluster(eriadorTrees, sx, sy, palette.forestFill, palette.forestInk, 0.92)}
      ${treeCluster(lothlorienTrees, sx, sy, palette.goldForest, palette.goldForestInk, 0.96)}

      <!-- Mountain Chains & Erebor -->
      ${mountainCluster(blueMountains, sx, sy, palette.mtnInk, palette.mtnShade, palette.mtnLit)}
      ${mountainCluster(greyMountains, sx, sy, palette.mtnInk, palette.mtnShade, palette.mtnLit)}
      ${mountainCluster(mistyMountains, sx, sy, palette.mtnInk, palette.mtnShade, palette.mtnLit)}
      ${mountainCluster(ironHills, sx, sy, palette.mtnInk, palette.mtnShade, palette.mtnLit)}
      ${mountainCluster(whiteMountains, sx, sy, palette.mtnInk, palette.mtnShade, palette.mtnLit)}
      ${mountainCluster(mordorMountains, sx, sy, palette.mtnInk, palette.mtnShade, palette.mtnLit)}
      ${mountainCluster(ereborPeak, sx, sy, palette.mtnInk, palette.mtnShade, palette.mtnLit)}

      <!-- Delicate Dragon-Smoke wisp rising from the Lonely Mountain (Erebor 87,27) & Mount Doom ember -->
      <path d="M ${pt(87, 21.2)} Q ${pt(88.2, 18.8)} ${pt(86.8, 16.5)} Q ${pt(88.6, 14.5)} ${pt(89.5, 12.2)}" fill="none" stroke="${palette.mtnInk}" stroke-width="1.05" stroke-dasharray="2.5 2.5" opacity="0.65"/>
      <circle cx="${sx(87.2).toFixed(1)}" cy="${sy(82.4).toFixed(1)}" r="${Math.max(2.5, sx(0.5)).toFixed(1)}" fill="${palette.doomGlow}" opacity="0.72"/>

      <!-- Great East Road (Grey Havens -> Hobbiton -> Bree -> Rivendell -> Old Forest Road -> Esgaroth -> Erebor) -->
      <path d="M ${pt(5.5, 48.2)} Q ${pt(11, 52)} ${pt(16, 50)} Q ${pt(21, 53)} ${pt(25.2, 54.5)} Q ${pt(30, 51)} ${pt(34, 48)} Q ${pt(41, 46.5)} ${pt(47, 44)} Q ${pt(53, 43)} ${pt(60, 41)} Q ${pt(71, 40.5)} ${pt(83, 38)} L ${pt(87, 28.5)}"
        fill="none" stroke="${palette.road}" stroke-width="1.45" stroke-dasharray="4 3.5" opacity="0.72" stroke-linecap="round"/>

      <!-- Tiny White Elven Ship sailing West from the Grey Havens -->
      <g transform="translate(${sx(2.4).toFixed(1)}, ${sy(49.2).toFixed(1)})" opacity="0.82">
        <path d="M -6 2 Q 0 5 6 2 L 4 0 L -4 0 Z" fill="${palette.compass}"/>
        <path d="M 0 0 L 0 -8 Q 4 -4 0 -1 Z" fill="${isDark ? '#FAF6EE' : '#FFFDF8'}" stroke="${palette.compass}" stroke-width="0.6"/>
      </g>

      <!-- Ornate 8-Point Cartographic Compass Rose -->
      <g transform="translate(${crx.toFixed(1)}, ${cry.toFixed(1)})" opacity="0.88">
        <circle cx="0" cy="0" r="${(crR * 0.72).toFixed(1)}" fill="none" stroke="${palette.compass}" stroke-width="0.9" stroke-dasharray="2 2"/>
        <circle cx="0" cy="0" r="${(crR * 0.42).toFixed(1)}" fill="none" stroke="${palette.compass}" stroke-width="0.75"/>
        <polygon points="0,${(-crR).toFixed(1)} ${(crR * 0.19).toFixed(1)},${(-crR * 0.19).toFixed(1)} 0,0" fill="${palette.compass}"/>
        <polygon points="0,${(-crR).toFixed(1)} ${(-crR * 0.19).toFixed(1)},${(-crR * 0.19).toFixed(1)} 0,0" fill="none" stroke="${palette.compass}" stroke-width="0.8"/>
        <polygon points="0,${crR.toFixed(1)} ${(-crR * 0.19).toFixed(1)},${(crR * 0.19).toFixed(1)} 0,0" fill="${palette.compass}" opacity="0.65"/>
        <polygon points="0,${crR.toFixed(1)} ${(crR * 0.19).toFixed(1)},${(crR * 0.19).toFixed(1)} 0,0" fill="none" stroke="${palette.compass}" stroke-width="0.8"/>
        <polygon points="${crR.toFixed(1)},0 ${(crR * 0.19).toFixed(1)},${(crR * 0.19).toFixed(1)} 0,0" fill="${palette.compass}" opacity="0.65"/>
        <polygon points="${crR.toFixed(1)},0 ${(crR * 0.19).toFixed(1)},${(-crR * 0.19).toFixed(1)} 0,0" fill="none" stroke="${palette.compass}" stroke-width="0.8"/>
        <polygon points="${(-crR).toFixed(1)},0 ${(-crR * 0.19).toFixed(1)},${(-crR * 0.19).toFixed(1)} 0,0" fill="${palette.compass}" opacity="0.65"/>
        <polygon points="${(-crR).toFixed(1)},0 ${(-crR * 0.19).toFixed(1)},${(crR * 0.19).toFixed(1)} 0,0" fill="none" stroke="${palette.compass}" stroke-width="0.8"/>
        <text x="0" y="${(-crR - 4).toFixed(1)}" text-anchor="middle" font-family="Newsreader, Georgia, serif" font-size="${(9.5 * fontScale).toFixed(1)}" font-weight="700" fill="${palette.compass}">N</text>
      </g>

      <!-- Calligraphic Cartographic Region Labels -->
      <g font-family="Newsreader, Georgia, serif" pointer-events="none">
        <text x="${sx(17.5).toFixed(1)}" y="${sy(36.5).toFixed(1)}" text-anchor="middle" font-size="${majorFs}" font-weight="700" letter-spacing="2.4" fill="${palette.labelMajor}" opacity="0.9">THE SHIRE</text>
        <text x="${sx(34).toFixed(1)}" y="${sy(27).toFixed(1)}" text-anchor="middle" font-size="${majorFs}" font-style="italic" letter-spacing="3.2" fill="${palette.labelMinor}" opacity="0.78">ERIADOR</text>
        <text x="${sx(50.5).toFixed(1)}" y="${sy(69.5).toFixed(1)}" text-anchor="middle" font-size="${minorFs}" font-style="italic" letter-spacing="1.2" fill="${palette.labelMajor}" opacity="0.85">Misty Mountains</text>
        <text x="${sx(69.5).toFixed(1)}" y="${sy(21.5).toFixed(1)}" text-anchor="middle" font-size="${majorFs}" font-style="italic" letter-spacing="3" fill="${palette.labelMinor}" opacity="0.78">RHOVANION</text>
        <text x="${sx(69.5).toFixed(1)}" y="${sy(56).toFixed(1)}" text-anchor="middle" font-size="${minorFs}" font-weight="600" font-style="italic" letter-spacing="1.6" fill="${palette.labelMajor}" opacity="0.88">MIRKWOOD</text>
        <text x="${sx(87).toFixed(1)}" y="${sy(19.5).toFixed(1)}" text-anchor="middle" font-size="${minorFs}" font-weight="700" letter-spacing="1.5" fill="${palette.labelMajor}" opacity="0.92">EREBOR</text>
        <text x="${sx(60).toFixed(1)}" y="${sy(72.5).toFixed(1)}" text-anchor="middle" font-size="${minorFs}" font-style="italic" letter-spacing="2" fill="${palette.labelMinor}" opacity="0.82">ROHAN</text>
        <text x="${sx(71.5).toFixed(1)}" y="${sy(87.5).toFixed(1)}" text-anchor="middle" font-size="${majorFs}" font-weight="600" letter-spacing="2.4" fill="${palette.labelMajor}" opacity="0.86">GONDOR</text>
        <text x="${sx(89.5).toFixed(1)}" y="${sy(86.5).toFixed(1)}" text-anchor="middle" font-size="${minorFs}" font-weight="600" letter-spacing="2" fill="${palette.labelMinor}" opacity="0.82">MORDOR</text>
        <text x="${sx(6.2).toFixed(1)}" y="${sy(71).toFixed(1)}" text-anchor="middle" font-size="${minorFs}" font-style="italic" letter-spacing="2.2" fill="${palette.seaLabel}" opacity="0.82">BELEGAER</text>
        <text x="${sx(6.2).toFixed(1)}" y="${sy(74.2).toFixed(1)}" text-anchor="middle" font-size="${(8.5 * fontScale).toFixed(1)}" font-style="italic" letter-spacing="1.4" fill="${palette.seaLabel}" opacity="0.74">The Great Sea</text>
      </g>

      <!-- Subtle Aged Parchment Vignette & Double Cartographic Frame -->
      <rect x="0" y="0" width="${W}" height="${H}" fill="url(#${clipId}_vignette)" pointer-events="none"/>
      <rect x="7" y="7" width="${(W - 14).toFixed(1)}" height="${(H - 14).toFixed(1)}" rx="${Math.max(4, rx - 5)}" fill="none" stroke="${palette.border}" stroke-width="1.2" pointer-events="none"/>
      <rect x="11" y="11" width="${(W - 22).toFixed(1)}" height="${(H - 22).toFixed(1)}" rx="${Math.max(2, rx - 8)}" fill="none" stroke="${palette.border}" stroke-width="0.6" stroke-dasharray="4 3" pointer-events="none"/>
    </g>
  `;
}
