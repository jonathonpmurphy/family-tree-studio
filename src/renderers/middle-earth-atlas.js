/**
 * middle-earth-atlas.js — Hand-Inked Tolkien Cartography & Region-Zoomable Atlas for the Shire Demo.
 *
 * Renders a crisp, multi-layer parchment & midnight-ink atlas of Northwestern Middle-earth calibrated
 * pixel-for-pixel to `MIDDLE_EARTH_PLACES` (0..100 percentage coordinates):
 *   - Smooth Catmull-Rom / cubic-Bezier coastlines (Gulf of Lune, Lindon, Bay of Belfalas, Tolfalas, Sea of Rhun, Nurnen)
 *   - Region Zoom Presets (`all`, `shire`, `wilderland`, `gondor`) with detailed Shire Four-Farthing borders & villages
 *   - Shaded mountain chains (Blue, Misty, Grey, Iron Hills, White Mountains, Ash & Ephel Duath, Erebor, Mount Doom)
 *   - Winding river networks (Lune, Brandywine + Bridge, The Water, Bruinen, Mitheithel, Anduin + Rauros, Forest River, Celduin)
 *   - Iconic hand-inked landmarks (Hobbiton Hill, Weathertop, Rivendell arches, Doors of Durin/Moria, Lothlorien Mallorn,
 *     Isengard/Orthanc, Edoras Golden Hall, Argonath, Minas Tirith 7-tiered citadel, Barad-dur, Mount Doom lava cone, Grey Havens ships)
 *   - Great East Road + North-South Greenway Road, 16-point Compass Rose, Leagues scale bar & optional canonical Quest Trails!
 */

export const MIDDLE_EARTH_REGIONS = {
  all: {
    id: 'all',
    label: 'All Middle-earth',
    shortLabel: '🌍 Middle-earth',
    xMin: 0,
    yMin: 0,
    xMax: 100,
    yMax: 100,
  },
  shire: {
    id: 'shire',
    label: 'The Shire & Eriador Closeup',
    shortLabel: '🌿 The Shire',
    xMin: 2,
    yMin: 30,
    xMax: 44,
    yMax: 73,
  },
  wilderland: {
    id: 'wilderland',
    label: 'Rivendell, Mirkwood & Erebor',
    shortLabel: '🏔️ Erebor & Wilderland',
    xMin: 40,
    yMin: 12,
    xMax: 97,
    yMax: 61,
  },
  gondor: {
    id: 'gondor',
    label: 'Lothlórien, Rohan, Gondor & Mordor',
    shortLabel: '👑 Gondor & Mordor',
    xMin: 45,
    yMin: 50,
    xMax: 98,
    yMax: 97,
  },
};

export function projectMiddleEarthPoint(pctX, pctY, W, H, regionId = 'all') {
  const reg = MIDDLE_EARTH_REGIONS[regionId] || MIDDLE_EARTH_REGIONS.all;
  const spanX = reg.xMax - reg.xMin;
  const spanY = reg.yMax - reg.yMin;
  return {
    x: ((pctX - reg.xMin) / spanX) * W,
    y: ((pctY - reg.yMin) / spanY) * H,
    inRegion: pctX >= reg.xMin - 2 && pctX <= reg.xMax + 2 && pctY >= reg.yMin - 2 && pctY <= reg.yMax + 2,
  };
}

/**
 * Converts a polyline of `[x, y]` points into a smooth Catmull-Rom cubic Bezier SVG path.
 */
function smoothSplinePath(pts, sx, sy, { closed = false, tension = 0.22 } = {}) {
  if (!pts || pts.length < 2) return '';
  const p = pts.map(([x, y]) => [sx(x), sy(y)]);
  const n = p.length;
  const getPt = (idx) => {
    if (closed) return p[(idx + n) % n];
    return p[Math.max(0, Math.min(n - 1, idx))];
  };
  let d = `M ${p[0][0].toFixed(1)} ${p[0][1].toFixed(1)}`;
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const p0 = getPt(i - 1);
    const p1 = getPt(i);
    const p2 = getPt(i + 1);
    const p3 = getPt(i + 2);
    const c1x = p1[0] + (p2[0] - p0[0]) * tension;
    const c1y = p1[1] + (p2[1] - p0[1]) * tension;
    const c2x = p2[0] - (p3[0] - p1[0]) * tension;
    const c2y = p2[1] - (p3[1] - p1[1]) * tension;
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return closed ? `${d} Z` : d;
}

function mountainCluster(peaks, sx, sy, stroke, shade, highlight, zoomScale = 1) {
  let out = '';
  for (const [px, py, size = 1] of peaks) {
    const cx = sx(px);
    const cy = sy(py);
    const hw = (sx(px + 1.38 * size) - cx) / Math.pow(zoomScale, 0.22);
    const hh = (sy(py + 2.75 * size) - cy) / Math.pow(zoomScale, 0.22);
    // Lit west slope + hatched east shadow slope + crisp ridge ink
    out += `<polygon points="${(cx - hw).toFixed(1)},${(cy + hh * 0.45).toFixed(1)} ${cx.toFixed(1)},${(cy - hh).toFixed(1)} ${(cx + hw * 0.14).toFixed(1)},${(cy + hh * 0.48).toFixed(1)}" fill="${highlight}" stroke="${stroke}" stroke-width="0.95" stroke-linejoin="round"/>`;
    out += `<polygon points="${cx.toFixed(1)},${(cy - hh).toFixed(1)} ${(cx + hw).toFixed(1)},${(cy + hh * 0.45).toFixed(1)} ${(cx + hw * 0.14).toFixed(1)},${(cy + hh * 0.48).toFixed(1)}" fill="${shade}" stroke="${stroke}" stroke-width="0.95" stroke-linejoin="round"/>`;
    out += `<line x1="${(cx - hw * 0.52).toFixed(1)}" y1="${(cy + hh * 0.18).toFixed(1)}" x2="${cx.toFixed(1)}" y2="${(cy - hh * 0.45).toFixed(1)}" stroke="${stroke}" stroke-width="0.5" opacity="0.45"/>`;
  }
  return out;
}

function treeCluster(trees, sx, sy, fill, stroke, radiusScale = 1, zoomScale = 1) {
  let out = '';
  for (const [tx, ty, s = 1] of trees) {
    const cx = sx(tx);
    const cy = sy(ty);
    const r = Math.max(2.6, ((sx(tx + 0.78 * s * radiusScale) - cx) / Math.pow(zoomScale, 0.25)));
    out += `<path d="M ${(cx - r * 0.85).toFixed(1)} ${(cy + r * 0.25).toFixed(1)} C ${(cx - r * 1.05).toFixed(1)} ${(cy - r * 0.55).toFixed(1)}, ${(cx - r * 0.2).toFixed(1)} ${(cy - r * 1.15).toFixed(1)}, ${cx.toFixed(1)} ${(cy - r * 0.85).toFixed(1)} C ${(cx + r * 0.35).toFixed(1)} ${(cy - r * 1.15).toFixed(1)}, ${(cx + r * 1.05).toFixed(1)} ${(cy - r * 0.5).toFixed(1)}, ${(cx + r * 0.85).toFixed(1)} ${(cy + r * 0.25).toFixed(1)} Z" fill="${fill}" stroke="${stroke}" stroke-width="0.68"/>`;
  }
  return out;
}

function hillCluster(hills, sx, sy, fill, stroke, zoomScale = 1) {
  let out = '';
  for (const [hx, hy, s = 1] of hills) {
    const cx = sx(hx);
    const cy = sy(hy);
    const rx = (sx(hx + 1.55 * s) - cx) / Math.pow(zoomScale, 0.22);
    const ry = (sy(hy + 1.18 * s) - cy) / Math.pow(zoomScale, 0.22);
    out += `<path d="M ${(cx - rx).toFixed(1)} ${cy.toFixed(1)} Q ${cx.toFixed(1)} ${(cy - ry * 1.65).toFixed(1)} ${(cx + rx).toFixed(1)} ${cy.toFixed(1)}" fill="${fill}" stroke="${stroke}" stroke-width="0.9" stroke-linecap="round"/>`;
  }
  return out;
}

const BILBO_QUEST_WAYPOINTS = [
  [15, 48, 'Bag End'],
  [25.2, 54.2, ''],
  [34, 48, 'Bree'],
  [43, 45, 'Trollshaws'],
  [47, 44, 'Rivendell'],
  [51.2, 40.5, 'High Pass'],
  [58.8, 36, 'Carrock'],
  [68.5, 39, 'Mirkwood'],
  [75.5, 33.8, 'Thranduil'],
  [83.2, 38.2, 'Lake-town'],
  [87, 27, 'Erebor'],
];

const FELLOWSHIP_QUEST_WAYPOINTS = [
  [15, 48, 'Bag End'],
  [25.5, 56, 'Buckland'],
  [34, 48, 'Bree'],
  [39, 46.5, 'Weathertop'],
  [47, 44, 'Rivendell'],
  [50.8, 55.5, 'Moria'],
  [56.5, 56.5, 'Lothlórien'],
  [66.5, 68.5, 'Argonath'],
  [74.8, 81, 'Minas Tirith'],
  [81.2, 81.4, ''],
  [87.2, 81.8, 'Mt. Doom'],
];

export function renderMiddleEarthAtlasSvg(W, H, opts = {}) {
  const isDark = Boolean(opts.isDark);
  const rx = opts.rx ?? 16;
  const regionId = MIDDLE_EARTH_REGIONS[opts.region] ? opts.region : 'all';
  const reg = MIDDLE_EARTH_REGIONS[regionId];
  const questOverlay = opts.questOverlay || 'none'; // 'none' | 'bilbo' | 'fellowship' | 'both'
  const showVillageLabels = regionId === 'shire' || Boolean(opts.showVillageLabels);
  const zoomScale = 100 / (reg.xMax - reg.xMin);
  const clipId = `meClip_${Math.round(W)}_${Math.round(H)}_${regionId}_${isDark ? 'd' : 'l'}`;

  const sx = (pct) => ((pct - reg.xMin) / (reg.xMax - reg.xMin)) * W;
  const sy = (pct) => ((pct - reg.yMin) / (reg.yMax - reg.yMin)) * H;
  const pt = (x, y) => `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`;

  const palette = isDark ? {
    seaTop: '#0E222B',
    seaBot: '#08151C',
    landTop: '#232C24',
    landMid: '#1E2720',
    landBot: '#18201B',
    shireTint: 'rgba(116, 162, 96, 0.27)',
    shireStroke: 'rgba(168, 206, 132, 0.48)',
    farthingLine: 'rgba(168, 206, 132, 0.28)',
    mordorTint: 'rgba(120, 38, 24, 0.22)',
    rohanTint: 'rgba(148, 168, 92, 0.12)',
    coastInk: '#7C98A4',
    waveInk: 'rgba(132, 186, 206, 0.30)',
    river: '#5496B6',
    lake: 'rgba(84, 150, 182, 0.58)',
    mtnLit: '#3D463B',
    mtnShade: '#19201B',
    mtnInk: '#97A28E',
    forestFill: 'rgba(44, 78, 54, 0.86)',
    forestInk: '#74A47A',
    goldForest: 'rgba(196, 158, 70, 0.46)',
    goldForestInk: '#E0BE6E',
    road: '#CCA968',
    roadMinor: 'rgba(204, 169, 104, 0.55)',
    border: 'rgba(212, 178, 99, 0.48)',
    labelMajor: '#DFD0AE',
    labelMinor: '#B4C4B2',
    villageInk: '#E8DEC4',
    seaLabel: '#88B0C2',
    compass: '#D8B668',
    doomGlow: '#F06A35',
    citadelLight: '#F3EFE4',
    darkTower: '#121316',
    questBilbo: '#F0C35E',
    questRing: '#7CE0B8',
    pillBg: 'rgba(18, 32, 27, 0.88)',
  } : {
    seaTop: '#D2E3E8',
    seaBot: '#BCD3DC',
    landTop: '#F7EFDA',
    landMid: '#F0E4C9',
    landBot: '#E6D6B8',
    shireTint: 'rgba(132, 170, 98, 0.25)',
    shireStroke: 'rgba(88, 122, 64, 0.48)',
    farthingLine: 'rgba(88, 122, 64, 0.30)',
    mordorTint: 'rgba(116, 62, 42, 0.14)',
    rohanTint: 'rgba(154, 172, 98, 0.14)',
    coastInk: '#665A46',
    waveInk: 'rgba(76, 118, 138, 0.34)',
    river: '#5489A3',
    lake: 'rgba(98, 152, 176, 0.54)',
    mtnLit: '#F1E6CC',
    mtnShade: '#B49E78',
    mtnInk: '#5E4E38',
    forestFill: 'rgba(90, 124, 80, 0.45)',
    forestInk: '#466340',
    goldForest: 'rgba(216, 174, 76, 0.48)',
    goldForestInk: '#966E1E',
    road: '#8A5A34',
    roadMinor: 'rgba(138, 90, 52, 0.52)',
    border: 'rgba(118, 92, 52, 0.50)',
    labelMajor: '#4D381F',
    labelMinor: '#67553B',
    villageInk: '#3E2E1A',
    seaLabel: '#466B7B',
    compass: '#76562A',
    doomGlow: '#C9441E',
    citadelLight: '#FFFDF7',
    darkTower: '#2C2623',
    questBilbo: '#B86E14',
    questRing: '#1E6B52',
    pillBg: 'rgba(251, 246, 234, 0.92)',
  };

  // Smooth organic Northwestern Middle-earth coastline (Forochel -> Lindon -> Gulf of Lune -> Eriador -> Enedwaith -> Belfalas -> Anduin Delta)
  const mainland = [
    [11, -3], [103, -3], [103, 103], [73.5, 103],
    [70, 96.5], [66.5, 92.8], [63, 89.2], [58.5, 87.2], [54, 88.6], [49.5, 88.8],
    [45.2, 84.5], [40.5, 81.6], [35.5, 79.4], [30.4, 75.2], [24.5, 73.0],
    [18.2, 68.8], [13.5, 63.0], [9.5, 58.2], [5.2, 54.0], [3.6, 51.2],
    [7.4, 49.2], [5.3, 48.0], [7.0, 46.4], [3.4, 43.8], [4.6, 39.2],
    [6.8, 33.5], [8.6, 26.5], [11.4, 19.5], [15.5, 14.5], [13.5, 8.2], [10.2, 3.2],
  ];

  // Island of Tolfalas in the Bay of Belfalas & Himling off Lindon
  const tolfalasIsland = [[60.5, 90.8], [62.2, 90.4], [62.6, 92.0], [60.9, 92.4]];

  // Concentric shoreline ripples in Belegaer (The Great Sea)
  const coastWave1 = [
    [2.0, 44.2], [4.1, 48.1], [2.1, 52.2], [7.2, 58.8], [12.0, 64.2], [16.8, 70.2],
    [23.2, 74.6], [29.4, 76.8], [35.0, 81.2], [44.0, 86.2], [49.0, 90.6], [58.0, 89.2], [65.2, 94.2], [68.4, 98.2],
  ];
  const coastWave2 = [
    [0.8, 53.6], [5.6, 60.0], [10.5, 65.8], [15.2, 71.8], [22.0, 76.4],
    [28.2, 78.6], [34.0, 83.0], [42.8, 88.0], [48.2, 92.5], [58.0, 91.2], [63.8, 95.8],
  ];

  // Calibrated Mountain Chains
  const blueMountains = [
    [7.2, 25.5, 0.92], [8.1, 29.5, 1.06], [7.5, 33.5, 1.02], [8.2, 37.5, 1.0], [6.8, 41.5, 0.86],
    [6.6, 54.8, 0.92], [8.2, 58.4, 0.96], [10.4, 61.5, 0.86],
  ];
  const mistyMountains = [
    [51.0, 11.0, 1.24], [49.6, 15.8, 1.16], [51.2, 20.6, 1.20], [50.4, 25.5, 1.16],
    [51.8, 30.5, 1.22], [50.6, 35.5, 1.26], [52.0, 40.5, 1.18], [51.2, 46.0, 1.30],
    [52.4, 51.0, 1.36], [51.0, 56.0, 1.28], [50.2, 61.2, 1.14], [49.2, 65.5, 0.98],
  ];
  const greyMountains = [
    [56, 11, 0.96], [61, 12.4, 1.02], [66, 11.2, 1.06], [71, 12.6, 0.96], [76, 11.5, 1.0], [81, 12.8, 0.92],
  ];
  const ironHills = [
    [92.5, 24.2, 0.96], [95.2, 25.6, 1.04], [97.4, 24.2, 0.88],
  ];
  const whiteMountains = [
    [50.5, 76.8, 1.05], [55.0, 75.8, 1.12], [59.8, 77.2, 1.16], [64.6, 78.4, 1.12], [69.2, 79.4, 1.16], [73.0, 80.4, 1.04],
  ];
  const mordorMountains = [
    [82.2, 75.6, 1.08], [86.0, 75.2, 1.02], [90.0, 75.6, 1.02], [94.2, 76.2, 0.96],
    [81.6, 80.6, 1.04], [82.0, 85.6, 1.02], [82.8, 90.6, 0.98], [87.4, 91.8, 0.96], [92.4, 91.4, 0.96],
  ];
  const ereborPeak = [
    [85.2, 28.4, 1.14], [87.0, 26.2, 1.76], [88.9, 28.4, 1.10],
  ];

  // Woodlands & Hills
  const mirkwoodTrees = [
    [64, 28.8, 1.1], [67, 27, 1.15], [70.5, 28.4, 1.1], [74, 27.5, 1.0], [76.5, 29.8, 1.05],
    [63, 33.8, 1.15], [66.5, 32.8, 1.2], [70, 33.8, 1.15], [73.5, 32.8, 1.1], [76.5, 34.8, 1.05],
    [62.5, 39.2, 1.1], [66, 38.8, 1.2], [69.5, 39.8, 1.2], [73, 39.2, 1.15], [76, 40.4, 1.05],
    [63.5, 44.8, 1.1], [67, 45.4, 1.15], [70.5, 45.4, 1.15], [74, 45.8, 1.1],
    [65, 50.2, 1.05], [68.5, 50.8, 1.1], [72, 50.2, 1.0],
  ];
  const eriadorTrees = [
    [27.8, 57.5, 0.96], [29.4, 59.0, 0.92], [28.4, 60.6, 0.88], [27.0, 59.2, 0.86], // Old Forest
    [36.2, 45.5, 0.86], [37.8, 46.6, 0.82], // Chetwood
    [41.6, 43.2, 0.95], [43.5, 42.2, 0.95], [44.5, 45.0, 0.9], [42.2, 46.4, 0.86], // Trollshaws
    [54.2, 62.5, 0.98], [56.0, 63.5, 0.98], [55.2, 65.5, 0.92], [53.6, 64.4, 0.9], // Fangorn
  ];
  const lothlorienTrees = [
    [55.4, 55.4, 1.0], [57.4, 56.4, 1.05], [56.2, 58.1, 0.95], [54.6, 57.2, 0.9],
  ];
  const shireHills = [
    [13.5, 46.2, 0.86], [17.8, 45.8, 0.9], [11.8, 54.5, 0.9], [18.5, 56.8, 0.95],
    [14.5, 62.4, 0.86], [20.5, 63.6, 0.86], [21.8, 42.2, 0.82], [31.0, 55.8, 0.78], // includes Barrow-downs
  ];

  // Compass Rose placement adapts smoothly to active region!
  const compassPct = regionId === 'shire'
    ? [6.2, 67.5]
    : regionId === 'wilderland'
      ? [91.5, 54.5]
      : regionId === 'gondor'
        ? [51.5, 91.5]
        : [12.5, 84.0];
  const crx = sx(compassPct[0]);
  const cry = sy(compassPct[1]);
  const crR = Math.min(W * 0.042, H * 0.086);

  const fontScale = Math.max(0.78, Math.min(1.16, W / 1060));
  const majorFs = (13.5 * fontScale).toFixed(1);
  const minorFs = (10.5 * fontScale).toFixed(1);
  const microFs = (8.8 * fontScale).toFixed(1);

  // Scale Bar in lower-right corner (calibrated toactive zoom)
  const leaguesFull = regionId === 'shire' ? 50 : regionId === 'all' ? 200 : 100;
  const barPx = Math.round(Math.min(132, Math.max(78, W * 0.11)));
  const sbx = W - barPx - 24;
  const sby = H - 24;

  // Optional Canonical Quest Route Overlays
  let questSvg = '';
  const drawQuestRoute = (waypoints, color, dash, badgeLabel) => {
    const d = smoothSplinePath(waypoints.map(([x, y]) => [x, y]), sx, sy, { tension: 0.2 });
    let markers = '';
    for (const [wx, wy, wLbl] of waypoints) {
      const px = sx(wx), py = sy(wy);
      if (px < -20 || px > W + 20 || py < -20 || py > H + 20) continue;
      markers += `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="3.4" fill="${palette.citadelLight}" stroke="${color}" stroke-width="1.8"/>`;
      if (wLbl && !showVillageLabels) {
        markers += `<text x="${px.toFixed(1)}" y="${(py - 6.5).toFixed(1)}" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="${microFs}" font-weight="700" fill="${color}" stroke="${isDark ? '#141E1A' : '#FBF5E6'}" stroke-width="2.4" paint-order="stroke">${wLbl}</text>`;
      }
    }
    return `<g class="me-quest-overlay" pointer-events="none">
      <path d="${d}" fill="none" stroke="${isDark ? 'rgba(0,0,0,0.45)' : 'rgba(255,250,238,0.75)'}" stroke-width="4.6" stroke-linecap="round"/>
      <path d="${d}" fill="none" stroke="${color}" stroke-width="2.5" ${dash ? `stroke-dasharray="${dash}"` : ''} stroke-linecap="round"/>
      ${markers}
    </g>`;
  };
  if (questOverlay === 'bilbo' || questOverlay === 'both') {
    questSvg += drawQuestRoute(BILBO_QUEST_WAYPOINTS, palette.questBilbo, '6 4', 'Quest of Erebor');
  }
  if (questOverlay === 'fellowship' || questOverlay === 'both') {
    questSvg += drawQuestRoute(FELLOWSHIP_QUEST_WAYPOINTS, palette.questRing, '', 'Quest of the Ring');
  }

  // Detailed Shire Farthing & Village Cartography (crisply visible in Shire Closeup or Village Label mode)
  const shireDetailSvg = `
    <g pointer-events="none" opacity="${showVillageLabels ? '0.95' : '0.45'}">
      <!-- Four Farthing dotted boundaries converging near Three-Farthing Stone (19.5, 52.5) -->
      <path d="M ${pt(10.5, 45.2)} Q ${pt(15.5, 46.5)} ${pt(19.5, 52.5)} L ${pt(25.0, 50.2)}" fill="none" stroke="${palette.farthingLine}" stroke-width="0.9" stroke-dasharray="2.5 2.5"/>
      <path d="M ${pt(19.5, 52.5)} Q ${pt(18.5, 59.5)} ${pt(16.8, 66.8)}" fill="none" stroke="${palette.farthingLine}" stroke-width="0.9" stroke-dasharray="2.5 2.5"/>
      <!-- The Water through Hobbiton & Bywater into Brandywine -->
      <path d="M ${pt(12.2, 47.2)} Q ${pt(16.0, 49.6)} ${pt(19.2, 52.6)} Q ${pt(22.2, 52.2)} ${pt(24.9, 52.8)}" fill="none" stroke="${palette.river}" stroke-width="1.2" opacity="0.82"/>
      <!-- Brandywine Bridge (Stone Three-Arch Span) -->
      <path d="M ${pt(24.5, 53.7)} Q ${pt(25.2, 53.0)} ${pt(25.9, 53.7)}" fill="none" stroke="${palette.road}" stroke-width="2.1" stroke-linecap="round"/>
    </g>
    ${showVillageLabels ? `
      <g font-family="Newsreader, Georgia, serif" pointer-events="none">
        <text x="${sx(18.5).toFixed(1)}" y="${sy(41.8).toFixed(1)}" text-anchor="middle" font-size="${microFs}" font-style="italic" letter-spacing="1.4" fill="${palette.labelMinor}" opacity="0.82">Northfarthing</text>
        <text x="${sx(11.8).toFixed(1)}" y="${sy(57.2).toFixed(1)}" text-anchor="middle" font-size="${microFs}" font-style="italic" letter-spacing="1.4" fill="${palette.labelMinor}" opacity="0.82">Westfarthing</text>
        <text x="${sx(22.2).toFixed(1)}" y="${sy(50.8).toFixed(1)}" text-anchor="middle" font-size="${microFs}" font-style="italic" letter-spacing="1.2" fill="${palette.labelMinor}" opacity="0.80">Eastfarthing</text>
        <text x="${sx(19.5).toFixed(1)}" y="${sy(65.5).toFixed(1)}" text-anchor="middle" font-size="${microFs}" font-style="italic" letter-spacing="1.4" fill="${palette.labelMinor}" opacity="0.82">Southfarthing</text>
        <text x="${sx(28.8).toFixed(1)}" y="${sy(62.2).toFixed(1)}" text-anchor="middle" font-size="${microFs}" font-style="italic" fill="${palette.labelMinor}" opacity="0.84">Old Forest</text>
        <text x="${sx(39.0).toFixed(1)}" y="${sy(44.6).toFixed(1)}" text-anchor="middle" font-size="${microFs}" font-weight="600" fill="${palette.villageInk}" opacity="0.88">Weathertop</text>
        <text x="${sx(34.0).toFixed(1)}" y="${sy(50.4).toFixed(1)}" text-anchor="middle" font-size="${minorFs}" font-weight="700" fill="${palette.villageInk}" opacity="0.92">Bree</text>
        <text x="${sx(5.8).toFixed(1)}" y="${sy(46.2).toFixed(1)}" text-anchor="middle" font-size="${microFs}" font-weight="600" fill="${palette.villageInk}" opacity="0.90">Grey Havens</text>
      </g>
    ` : ''}
  `;

  // Iconic Hand-Inked Tolkien Architectural Vignettes
  const landmarksSvg = `
    <g pointer-events="none">
      <!-- Weathertop (Amon Sul 39, 46.5) Watchtower Ruin -->
      <g transform="translate(${sx(39).toFixed(1)}, ${sy(46.5).toFixed(1)})" opacity="0.85">
        <path d="M -4.5 2 Q 0 -3.5 4.5 2" fill="none" stroke="${palette.mtnInk}" stroke-width="1"/>
        <path d="M -2.4 -1.2 L -2.4 -4.2 L -0.8 -2.8 L 0.8 -4.5 L 2.4 -2.8 L 2.4 -1.2" fill="none" stroke="${palette.mtnInk}" stroke-width="0.9"/>
      </g>
      <!-- Rivendell (Imladris 47, 44) Graceful Elven Arch -->
      <g transform="translate(${sx(47).toFixed(1)}, ${sy(44).toFixed(1)})" opacity="0.9">
        <path d="M -5.5 2.5 L -5.5 -1.5 Q -2.7 -5.5 0 -1.5 Q 2.7 -5.5 5.5 -1.5 L 5.5 2.5" fill="none" stroke="${palette.compass}" stroke-width="1.05"/>
        <line x1="-6.5" y1="2.5" x2="6.5" y2="2.5" stroke="${palette.compass}" stroke-width="0.9"/>
      </g>
      <!-- Doors of Durin / Moria (50.8, 55.5) Silver Archway in the Misty Mountains -->
      <g transform="translate(${sx(50.8).toFixed(1)}, ${sy(55.5).toFixed(1)})" opacity="0.9">
        <path d="M -3.5 3 L -3.5 -1.5 A 3.5 3.5 0 0 1 3.5 -1.5 L 3.5 3" fill="none" stroke="${isDark ? '#BFD8E6' : '#586E7A'}" stroke-width="1.1"/>
        <circle cx="0" cy="-1" r="0.9" fill="${isDark ? '#BFD8E6' : '#586E7A'}"/>
      </g>
      <!-- Isengard / Orthanc (49.5, 67.5) Twin-Horned Obsidian Tower -->
      <g transform="translate(${sx(49.5).toFixed(1)}, ${sy(67.5).toFixed(1)})" opacity="0.88">
        <circle cx="0" cy="1" r="5" fill="none" stroke="${palette.mtnInk}" stroke-width="0.7" stroke-dasharray="2 1.5"/>
        <path d="M -1.8 3 L -1.4 -5.5 L -0.5 -3.8 L 0.5 -3.8 L 1.4 -5.5 L 1.8 3 Z" fill="${palette.darkTower}" stroke="${palette.mtnInk}" stroke-width="0.6"/>
      </g>
      <!-- Edoras / Golden Hall of Meduseld (59, 71) -->
      <g transform="translate(${sx(59).toFixed(1)}, ${sy(71).toFixed(1)})" opacity="0.9">
        <polygon points="-5,2 0,-3.8 5,2" fill="${palette.goldForest}" stroke="${palette.goldForestInk}" stroke-width="1"/>
        <rect x="-3.4" y="2" width="6.8" height="2.6" fill="${palette.mtnLit}" stroke="${palette.goldForestInk}" stroke-width="0.8"/>
      </g>
      <!-- Argonath Pillars of the Kings (66.5, 68.5) -->
      <g transform="translate(${sx(66.5).toFixed(1)}, ${sy(68.5).toFixed(1)})" opacity="0.85">
        <rect x="-4.2" y="-3.8" width="2.1" height="6.2" rx="0.6" fill="${palette.mtnLit}" stroke="${palette.mtnInk}" stroke-width="0.8"/>
        <rect x="2.1" y="-3.8" width="2.1" height="6.2" rx="0.6" fill="${palette.mtnLit}" stroke="${palette.mtnInk}" stroke-width="0.8"/>
      </g>
      <!-- Minas Tirith (74.8, 81) Seven-Tiered White Citadel -->
      <g transform="translate(${sx(74.8).toFixed(1)}, ${sy(81).toFixed(1)})" opacity="0.95">
        <polygon points="-6,3.5 6,3.5 4.4,0.5 -4.4,0.5" fill="${palette.citadelLight}" stroke="${palette.mtnInk}" stroke-width="0.85"/>
        <polygon points="-3.8,0.5 3.8,0.5 2.4,-2.5 -2.4,-2.5" fill="${palette.citadelLight}" stroke="${palette.mtnInk}" stroke-width="0.85"/>
        <rect x="-1" y="-6.2" width="2" height="3.7" fill="${palette.citadelLight}" stroke="${palette.mtnInk}" stroke-width="0.8"/>
      </g>
      <!-- Mount Doom / Orodruin (87.2, 81.8) Volcanic Cone, Fissure & Ash Plume -->
      <g transform="translate(${sx(87.2).toFixed(1)}, ${sy(81.8).toFixed(1)})">
        <circle cx="0" cy="-1" r="8" fill="${palette.doomGlow}" opacity="0.20"/>
        <polygon points="-7.5,4.5 -1.6,-4.8 1.6,-4.8 7.5,4.5" fill="${palette.mtnShade}" stroke="${palette.mtnInk}" stroke-width="1"/>
        <path d="M -1.4 -4.8 L 0 -1.2 L 1.4 -4.8" fill="${palette.doomGlow}"/>
        <path d="M 0 -5.2 Q 2.5 -9.5 -0.5 -13.5 Q 3.5 -17 6.5 -19.5" fill="none" stroke="${palette.mtnInk}" stroke-width="1.25" stroke-dasharray="2.5 2" opacity="0.72"/>
      </g>
      <!-- Barad-dur (91.2, 80.5) Dark Spire -->
      <g transform="translate(${sx(91.2).toFixed(1)}, ${sy(80.5).toFixed(1)})" opacity="0.9">
        <polygon points="-2.6,3.8 -1.2,-5.8 0,-3.6 1.2,-5.8 2.6,3.8" fill="${palette.darkTower}" stroke="${palette.doomGlow}" stroke-width="0.55"/>
      </g>
    </g>
  `;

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
        <stop offset="52%" stop-color="${palette.landMid}"/>
        <stop offset="100%" stop-color="${palette.landBot}"/>
      </linearGradient>
      <radialGradient id="${clipId}_vignette" cx="50%" cy="50%" r="68%">
        <stop offset="68%" stop-color="rgba(0,0,0,0)"/>
        <stop offset="100%" stop-color="${isDark ? 'rgba(0,0,0,0.38)' : 'rgba(112,82,40,0.18)'}"/>
      </radialGradient>
    </defs>
    <g clip-path="url(#${clipId})">
      <!-- Belegaer (The Great Sea) base -->
      <rect x="0" y="0" width="${W}" height="${H}" fill="url(#${clipId}_sea)"/>

      <!-- Delicate nautical rhumb lines radiating from Compass Rose -->
      <g stroke="${palette.waveInk}" stroke-width="0.65" stroke-dasharray="3 4" opacity="0.62">
        <line x1="${crx.toFixed(1)}" y1="${cry.toFixed(1)}" x2="${sx(42).toFixed(1)}" y2="${sy(44).toFixed(1)}"/>
        <line x1="${crx.toFixed(1)}" y1="${cry.toFixed(1)}" x2="${sx(3).toFixed(1)}" y2="${sy(48).toFixed(1)}"/>
        <line x1="${crx.toFixed(1)}" y1="${cry.toFixed(1)}" x2="${sx(64).toFixed(1)}" y2="${sy(92).toFixed(1)}"/>
        <line x1="${crx.toFixed(1)}" y1="${cry.toFixed(1)}" x2="${sx(14).toFixed(1)}" y2="${sy(10).toFixed(1)}"/>
      </g>

      <!-- Smooth organic ocean shoreline ripples -->
      <path d="${smoothSplinePath(coastWave1, sx, sy, { tension: 0.2 })}" fill="none" stroke="${palette.waveInk}" stroke-width="1.15" stroke-linecap="round"/>
      <path d="${smoothSplinePath(coastWave2, sx, sy, { tension: 0.2 })}" fill="none" stroke="${palette.waveInk}" stroke-width="0.85" stroke-dasharray="6 4" stroke-linecap="round"/>

      <!-- Middle-earth Mainland & Tolfalas Island -->
      <path d="${smoothSplinePath(mainland, sx, sy, { closed: true, tension: 0.18 })}" fill="url(#${clipId}_land)" stroke="${palette.coastInk}" stroke-width="1.7" stroke-linejoin="round"/>
      <path d="${smoothSplinePath(tolfalasIsland, sx, sy, { closed: true, tension: 0.2 })}" fill="url(#${clipId}_land)" stroke="${palette.coastInk}" stroke-width="1.1"/>

      <!-- Regional Biome Washes: Verdant Shire, Golden-Green Rohan, Shadowed Mirkwood & Volcanic Mordor -->
      <ellipse cx="${sx(18.2).toFixed(1)}" cy="${sy(53.8).toFixed(1)}" rx="${(sx(27.8) - sx(18.2)).toFixed(1)}" ry="${(sy(68.2) - sy(53.8)).toFixed(1)}" fill="${palette.shireTint}" stroke="${palette.shireStroke}" stroke-width="1.05" stroke-dasharray="4 3"/>
      <ellipse cx="${sx(60).toFixed(1)}" cy="${sy(70).toFixed(1)}" rx="${(sx(68) - sx(60)).toFixed(1)}" ry="${(sy(75.5) - sy(70)).toFixed(1)}" fill="${palette.rohanTint}" stroke="none"/>
      <path d="M ${pt(61.5, 29)} Q ${pt(69, 23)} ${pt(78.5, 28.5)} Q ${pt(79.5, 42)} ${pt(74.5, 52.5)} Q ${pt(65.5, 54.5)} ${pt(61, 45.5)} Z" fill="${isDark ? 'rgba(28,54,38,0.52)' : 'rgba(82,114,72,0.18)'}" stroke="none"/>
      <path d="M ${pt(82, 75.5)} L ${pt(97, 76)} L ${pt(97, 92)} L ${pt(82.5, 91.5)} Z" fill="${palette.mordorTint}" stroke="none"/>

      <!-- Major Rivers & Inland Seas -->
      <g fill="none" stroke="${palette.river}" stroke-linecap="round" stroke-linejoin="round">
        <!-- River Lune into Gulf of Lune -->
        <path d="M ${pt(11.5, 22)} Q ${pt(9.8, 35)} ${pt(7.0, 46.8)}" stroke-width="1.55" opacity="0.8"/>
        <!-- Lake Evendim (Nenuial) & Brandywine River (Baranduin) -->
        <ellipse cx="${sx(21).toFixed(1)}" cy="${sy(30).toFixed(1)}" rx="${(sx(22.6) - sx(21)).toFixed(1)}" ry="${(sy(32.5) - sy(30)).toFixed(1)}" fill="${palette.lake}" stroke-width="1.05"/>
        <path d="M ${pt(21.4, 32.4)} Q ${pt(24.6, 43)} ${pt(25.2, 54)} Q ${pt(24.2, 64.5)} ${pt(19.2, 70)}" stroke-width="2.15" opacity="0.88"/>
        <!-- Hoarwell (Mitheithel) & Loudwater (Bruinen) from Rivendell -->
        <path d="M ${pt(46.5, 32)} Q ${pt(44, 41)} ${pt(41.8, 51)}" stroke-width="1.25" opacity="0.72"/>
        <path d="M ${pt(48.5, 41.5)} Q ${pt(45.2, 47)} ${pt(41.8, 51)} Q ${pt(37.5, 63)} ${pt(31.2, 75.2)}" stroke-width="1.6" opacity="0.78"/>
        <!-- River Isen through Gap of Rohan -->
        <path d="M ${pt(49.5, 66.5)} Q ${pt(46.5, 72)} ${pt(41.2, 81.2)}" stroke-width="1.35" opacity="0.75"/>
        <!-- Great River Anduin + Silverlode + Entwash -->
        <path d="M ${pt(55, 17)} Q ${pt(58.8, 31)} ${pt(58.2, 46)} Q ${pt(59.6, 58)} ${pt(66.5, 68.5)} Q ${pt(75.5, 75)} ${pt(76.6, 81.5)} Q ${pt(73.2, 88)} ${pt(67.2, 92.6)}" stroke-width="2.65" opacity="0.88"/>
        <path d="M ${pt(51.8, 55.5)} Q ${pt(55.5, 56.8)} ${pt(59.5, 57.5)}" stroke-width="1.2" opacity="0.78"/>
        <path d="M ${pt(55.5, 64.5)} Q ${pt(61.5, 69.5)} ${pt(68.5, 73)}" stroke-width="1.25" opacity="0.74"/>
        <!-- Forest River, Long Lake & River Running (Celduin) into Sea of Rhun -->
        <path d="M ${pt(63, 33)} Q ${pt(73, 33.4)} ${pt(82, 37.8)}" stroke-width="1.55" opacity="0.82"/>
        <path d="M ${pt(87, 29.2)} Q ${pt(85.2, 33.8)} ${pt(83.4, 38.2)} Q ${pt(86.5, 46.5)} ${pt(92.5, 54.5)}" stroke-width="1.75" opacity="0.84"/>
        <ellipse cx="${sx(83.2).toFixed(1)}" cy="${sy(38.2).toFixed(1)}" rx="${(sx(85.1) - sx(83.2)).toFixed(1)}" ry="${(sy(40.6) - sy(38.2)).toFixed(1)}" fill="${palette.lake}" stroke-width="1.15"/>
        <!-- Inland Sea of Rhun & Sea of Nurnen -->
        <ellipse cx="${sx(95.5).toFixed(1)}" cy="${sy(57.5).toFixed(1)}" rx="${(sx(99.8) - sx(95.5)).toFixed(1)}" ry="${(sy(62.2) - sy(57.5)).toFixed(1)}" fill="${palette.lake}" stroke-width="1.1"/>
        <ellipse cx="${sx(91.5).toFixed(1)}" cy="${sy(88.2).toFixed(1)}" rx="${(sx(94.6) - sx(91.5)).toFixed(1)}" ry="${(sy(90.0) - sy(88.2)).toFixed(1)}" fill="${palette.lake}" stroke-width="0.95" opacity="0.75"/>
      </g>

      <!-- Shire Farthings, The Water & Brandywine Bridge -->
      ${shireDetailSvg}

      <!-- Rolling Shire & Barrow Hills -->
      ${hillCluster(shireHills, sx, sy, 'none', palette.shireStroke, zoomScale)}

      <!-- Woodlands & Golden Mallorn Forest -->
      ${treeCluster(mirkwoodTrees, sx, sy, palette.forestFill, palette.forestInk, 1.08, zoomScale)}
      ${treeCluster(eriadorTrees, sx, sy, palette.forestFill, palette.forestInk, 0.92, zoomScale)}
      ${treeCluster(lothlorienTrees, sx, sy, palette.goldForest, palette.goldForestInk, 0.98, zoomScale)}

      <!-- Mountain Chains & Erebor -->
      ${mountainCluster(blueMountains, sx, sy, palette.mtnInk, palette.mtnShade, palette.mtnLit, zoomScale)}
      ${mountainCluster(greyMountains, sx, sy, palette.mtnInk, palette.mtnShade, palette.mtnLit, zoomScale)}
      ${mountainCluster(mistyMountains, sx, sy, palette.mtnInk, palette.mtnShade, palette.mtnLit, zoomScale)}
      ${mountainCluster(ironHills, sx, sy, palette.mtnInk, palette.mtnShade, palette.mtnLit, zoomScale)}
      ${mountainCluster(whiteMountains, sx, sy, palette.mtnInk, palette.mtnShade, palette.mtnLit, zoomScale)}
      ${mountainCluster(mordorMountains, sx, sy, palette.mtnInk, palette.mtnShade, palette.mtnLit, zoomScale)}
      ${mountainCluster(ereborPeak, sx, sy, palette.mtnInk, palette.mtnShade, palette.mtnLit, zoomScale)}

      <!-- Smaug Dragon-Smoke Wisp from Erebor -->
      <path d="M ${pt(87, 21.0)} Q ${pt(88.3, 18.6)} ${pt(86.8, 16.3)} Q ${pt(88.7, 14.3)} ${pt(89.6, 12.0)}" fill="none" stroke="${palette.mtnInk}" stroke-width="1.1" stroke-dasharray="2.5 2.5" opacity="0.68"/>

      <!-- Ancient Roads: Great East Road + North-South Greenway / Royal Road -->
      <path d="M ${pt(5.5, 48.0)} Q ${pt(11, 51.5)} ${pt(16, 50)} Q ${pt(20.5, 53)} ${pt(25.2, 53.6)} Q ${pt(30, 50.8)} ${pt(34, 48)} Q ${pt(41, 46.5)} ${pt(47, 44)} Q ${pt(53, 41.5)} ${pt(60, 40.5)} Q ${pt(71, 39.8)} ${pt(83.2, 38.2)} L ${pt(87, 28.5)}"
        fill="none" stroke="${palette.road}" stroke-width="1.5" stroke-dasharray="4.5 3.5" opacity="0.76" stroke-linecap="round"/>
      <path d="M ${pt(32.5, 36)} Q ${pt(33.5, 42)} ${pt(34, 48)} Q ${pt(37.5, 58)} ${pt(42, 66)} Q ${pt(48.5, 70)} ${pt(59, 71)} Q ${pt(67, 75.5)} ${pt(74.8, 81)}"
        fill="none" stroke="${palette.roadMinor}" stroke-width="1.2" stroke-dasharray="3 3.5" stroke-linecap="round"/>

      <!-- Hand-Inked Architectural Landmarks -->
      ${landmarksSvg}

      <!-- Two White Elven Swan-Ships at the Grey Havens -->
      <g transform="translate(${sx(2.5).toFixed(1)}, ${sy(49.2).toFixed(1)})" opacity="0.88">
        <path d="M -6.5 2 Q 0 5.2 6.5 2 L 4.5 0 L -4.5 0 Z" fill="${palette.compass}"/>
        <path d="M 0 0 L 0 -8.5 Q 4.4 -4.2 0 -1 Z" fill="${palette.citadelLight}" stroke="${palette.compass}" stroke-width="0.65"/>
        <g transform="translate(-8.5, 5.5) scale(0.68)">
          <path d="M -6 2 Q 0 5 6 2 L 4 0 L -4 0 Z" fill="${palette.compass}"/>
          <path d="M 0 0 L 0 -8 Q 4 -4 0 -1 Z" fill="${palette.citadelLight}" stroke="${palette.compass}" stroke-width="0.65"/>
        </g>
      </g>

      <!-- Optional Canonical Quest Overlays (Bilbo's Erebor Quest & Fellowship Ring-Quest) -->
      ${questSvg}

      <!-- Ornate 16-Point Cartographic Compass Rose -->
      <g transform="translate(${crx.toFixed(1)}, ${cry.toFixed(1)})" opacity="0.90" pointer-events="none">
        <circle cx="0" cy="0" r="${(crR * 0.78).toFixed(1)}" fill="none" stroke="${palette.compass}" stroke-width="0.9" stroke-dasharray="2 2"/>
        <circle cx="0" cy="0" r="${(crR * 0.45).toFixed(1)}" fill="none" stroke="${palette.compass}" stroke-width="0.75"/>
        <line x1="${(-crR * 0.62).toFixed(1)}" y1="${(-crR * 0.62).toFixed(1)}" x2="${(crR * 0.62).toFixed(1)}" y2="${(crR * 0.62).toFixed(1)}" stroke="${palette.compass}" stroke-width="0.65" opacity="0.7"/>
        <line x1="${(crR * 0.62).toFixed(1)}" y1="${(-crR * 0.62).toFixed(1)}" x2="${(-crR * 0.62).toFixed(1)}" y2="${(crR * 0.62).toFixed(1)}" stroke="${palette.compass}" stroke-width="0.65" opacity="0.7"/>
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

      <!-- Calligraphic Cartographic Realm Labels -->
      <g font-family="Newsreader, Georgia, serif" pointer-events="none">
        <text x="${sx(17.2).toFixed(1)}" y="${sy(36.8).toFixed(1)}" text-anchor="middle" font-size="${majorFs}" font-weight="700" letter-spacing="2.4" fill="${palette.labelMajor}" opacity="0.92">THE SHIRE</text>
        <text x="${sx(34.5).toFixed(1)}" y="${sy(27.5).toFixed(1)}" text-anchor="middle" font-size="${majorFs}" font-style="italic" letter-spacing="3.2" fill="${palette.labelMinor}" opacity="0.80">ERIADOR</text>
        <text x="${sx(47.0).toFixed(1)}" y="${sy(40.2).toFixed(1)}" text-anchor="middle" font-size="${microFs}" font-weight="600" fill="${palette.labelMajor}" opacity="0.88">Rivendell</text>
        <text x="${sx(50.5).toFixed(1)}" y="${sy(69.8).toFixed(1)}" text-anchor="middle" font-size="${minorFs}" font-style="italic" letter-spacing="1.2" fill="${palette.labelMajor}" opacity="0.86">Misty Mountains</text>
        <text x="${sx(56.5).toFixed(1)}" y="${sy(60.6).toFixed(1)}" text-anchor="middle" font-size="${microFs}" font-style="italic" font-weight="600" fill="${palette.goldForestInk}" opacity="0.90">Lothlórien</text>
        <text x="${sx(69.5).toFixed(1)}" y="${sy(21.5).toFixed(1)}" text-anchor="middle" font-size="${majorFs}" font-style="italic" letter-spacing="3" fill="${palette.labelMinor}" opacity="0.80">RHOVANION</text>
        <text x="${sx(69.5).toFixed(1)}" y="${sy(55.6).toFixed(1)}" text-anchor="middle" font-size="${minorFs}" font-weight="600" font-style="italic" letter-spacing="1.6" fill="${palette.labelMajor}" opacity="0.88">MIRKWOOD</text>
        <text x="${sx(87.0).toFixed(1)}" y="${sy(19.5).toFixed(1)}" text-anchor="middle" font-size="${minorFs}" font-weight="700" letter-spacing="1.5" fill="${palette.labelMajor}" opacity="0.92">EREBOR</text>
        <text x="${sx(83.2).toFixed(1)}" y="${sy(43.2).toFixed(1)}" text-anchor="middle" font-size="${microFs}" font-style="italic" fill="${palette.labelMinor}" opacity="0.86">Lake-town</text>
        <text x="${sx(94.0).toFixed(1)}" y="${sy(52.2).toFixed(1)}" text-anchor="middle" font-size="${microFs}" font-style="italic" fill="${palette.seaLabel}" opacity="0.82">Sea of Rhûn</text>
        <text x="${sx(59.8).toFixed(1)}" y="${sy(68.2).toFixed(1)}" text-anchor="middle" font-size="${minorFs}" font-style="italic" letter-spacing="2" fill="${palette.labelMinor}" opacity="0.86">ROHAN</text>
        <text x="${sx(70.5).toFixed(1)}" y="${sy(87.5).toFixed(1)}" text-anchor="middle" font-size="${majorFs}" font-weight="600" letter-spacing="2.4" fill="${palette.labelMajor}" opacity="0.88">GONDOR</text>
        <text x="${sx(74.8).toFixed(1)}" y="${sy(77.0).toFixed(1)}" text-anchor="middle" font-size="${microFs}" font-weight="600" fill="${palette.labelMajor}" opacity="0.90">Minas Tirith</text>
        <text x="${sx(89.5).toFixed(1)}" y="${sy(86.2).toFixed(1)}" text-anchor="middle" font-size="${minorFs}" font-weight="700" letter-spacing="2" fill="${palette.labelMajor}" opacity="0.86">MORDOR</text>
        <text x="${sx(6.2).toFixed(1)}" y="${sy(71.0).toFixed(1)}" text-anchor="middle" font-size="${minorFs}" font-style="italic" letter-spacing="2.2" fill="${palette.seaLabel}" opacity="0.84">BELEGAER</text>
        <text x="${sx(6.2).toFixed(1)}" y="${sy(74.2).toFixed(1)}" text-anchor="middle" font-size="${microFs}" font-style="italic" letter-spacing="1.4" fill="${palette.seaLabel}" opacity="0.76">The Great Sea</text>
      </g>

      <!-- Middle-earth Scale Bar (Leagues of the Red Book) -->
      <g transform="translate(${sbx.toFixed(1)}, ${sby.toFixed(1)})" pointer-events="none" opacity="0.86">
        <rect x="-8" y="-15" width="${barPx + 16}" height="22" rx="6" fill="${palette.pillBg}" stroke="${palette.border}" stroke-width="0.7"/>
        <line x1="0" y1="0" x2="${barPx}" y2="0" stroke="${palette.compass}" stroke-width="1.4"/>
        <line x1="0" y1="-3.5" x2="0" y2="2.5" stroke="${palette.compass}" stroke-width="1.2"/>
        <line x1="${(barPx / 2).toFixed(1)}" y1="-2.5" x2="${(barPx / 2).toFixed(1)}" y2="2" stroke="${palette.compass}" stroke-width="1"/>
        <line x1="${barPx}" y1="-3.5" x2="${barPx}" y2="2.5" stroke="${palette.compass}" stroke-width="1.2"/>
        <text x="${(barPx / 2).toFixed(1)}" y="-5" text-anchor="middle" font-family="Newsreader, Georgia, serif" font-size="${(8.5 * fontScale).toFixed(1)}" font-weight="600" fill="${palette.labelMajor}">0 · ${leaguesFull / 2} · ${leaguesFull} Leagues</text>
      </g>

      <!-- Subtle Aged Parchment Vignette & Double Cartographic Frame -->
      <rect x="0" y="0" width="${W}" height="${H}" fill="url(#${clipId}_vignette)" pointer-events="none"/>
      <rect x="7" y="7" width="${(W - 14).toFixed(1)}" height="${(H - 14).toFixed(1)}" rx="${Math.max(4, rx - 5)}" fill="none" stroke="${palette.border}" stroke-width="1.2" pointer-events="none"/>
      <rect x="11" y="11" width="${(W - 22).toFixed(1)}" height="${(H - 22).toFixed(1)}" rx="${Math.max(2, rx - 8)}" fill="none" stroke="${palette.border}" stroke-width="0.6" stroke-dasharray="4 3" pointer-events="none"/>
    </g>
  `;
}
