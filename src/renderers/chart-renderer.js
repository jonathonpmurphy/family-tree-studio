/**
 * renderer.js — Pure Vector SVG Diagram Renderer for Family Tree Studio v2.
 * Supports 4 interactive views:
 *   1) Pedigree (Left-to-Right w/ monogram cards, smooth Bezier curves or classic brackets, flags)
 *   2) Radial Fan Chart (180° / 240° / 360° — 4 to 9 generations, color-coded lineages)
 *   3) Hourglass View (Ancestors Left + Focus Person & Spouse(s) Center + Descendants Right)
 *   4) Descendant Tree (Forward cascade through spouses & children)
 * Supports live full-bleed canvas mode (posterFrame: false) AND museum-grade framed poster export (posterFrame: true).
 */

import { getParentPair, getSpousesAndChildren, getStepChildrenForPerson, displayName, formatLifespan } from '../core/gedcom-parser.js';
import { compactPlace, renderSvgFlag } from '../core/places.js';
import { generationLabel } from '../core/analytics.js';
import {
  geocodePlace,
  classifyGeoPlace,
  computeGeoBounds,
  projectLatLng,
  renderWorldAtlasSvgLayer,
  haversineMiles,
} from '../core/geo-atlas.js';
import { renderMiddleEarthAtlasSvg, projectMiddleEarthPoint, MIDDLE_EARTH_REGIONS } from './middle-earth-atlas.js';
import { resolvePersonLens, getLensLegend, getHeritageOrigin } from '../core/chart-lenses.js';
import {
  renderTimelineChart,
  renderBowtieChart,
  renderExtendedFamilyChart,
} from './extra-views.js';

export const CREST_PACKS = {
  classic: {
    id: 'classic',
    name: 'Classic Oak',
    svg: '<path d="M12 19V10M12 11C12 8.4 9.6 7 7.4 6.5M12 11C12 8.4 14.4 7 16.6 6.5M12 14.2C9.9 13.7 8.4 12.6 7.4 11.6M12 14.2C14.1 13.7 15.6 12.6 16.6 11.6" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/><circle cx="7.2" cy="6.3" r="1.5" fill="#D4B263"/><circle cx="16.8" cy="6.3" r="1.5" fill="#D4B263"/><circle cx="12" cy="5" r="1.5" fill="#D4B263"/>',
  },
  shire: {
    id: 'shire',
    name: 'Shire Leaf & Acorn',
    svg: '<path d="M5 19C7 11 12 6 19 5C18 12 13 17 5 19Z" stroke="currentColor" stroke-width="1.7" fill="rgba(212,178,99,0.25)"/><path d="M5 19L14 10" stroke="#D4B263" stroke-width="1.6" stroke-linecap="round"/><circle cx="15.5" cy="8.5" r="1.3" fill="#D4B263"/>',
  },
  celtic: {
    id: 'celtic',
    name: 'Celtic Shamrock',
    svg: '<circle cx="12" cy="8" r="3.4" stroke="currentColor" stroke-width="1.6" fill="rgba(212,178,99,0.22)"/><circle cx="8.4" cy="13.2" r="3.4" stroke="currentColor" stroke-width="1.6" fill="rgba(212,178,99,0.22)"/><circle cx="15.6" cy="13.2" r="3.4" stroke="currentColor" stroke-width="1.6" fill="rgba(212,178,99,0.22)"/><path d="M12 14V20" stroke="#D4B263" stroke-width="1.8" stroke-linecap="round"/>',
  },
  compass: {
    id: 'compass',
    name: 'Vintage Compass',
    svg: '<circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.5"/><polygon points="12,5 14.3,12 12,19 9.7,12" fill="#D4B263"/><circle cx="12" cy="12" r="1.6" fill="#1E4237"/>',
  },
  heraldic: {
    id: 'heraldic',
    name: 'Heraldic Shield',
    svg: '<path d="M5 4.5H19V12C19 16.4 15.8 19.3 12 20.6C8.2 19.3 5 16.4 5 12V4.5Z" fill="#FFFFFF" stroke="currentColor" stroke-width="1.4"/><path d="M12 4.5H19V11H12V4.5ZM5 13H12V20.2C8.5 19 5.3 16.4 5 13Z" fill="#B51B18"/><rect x="5" y="10.2" width="14" height="3.6" fill="#171513"/><circle cx="8.2" cy="12" r="1.15" fill="#F2C83B"/><circle cx="12" cy="12" r="1.15" fill="#F2C83B"/><circle cx="15.8" cy="12" r="1.15" fill="#F2C83B"/>',
  },
};

export function buildFaviconDataUrl({ crestPack = 'classic', customFaviconUrl = '' } = {}) {
  if (customFaviconUrl && /^(data:image\/|https?:\/\/)/i.test(customFaviconUrl)) {
    return customFaviconUrl;
  }
  const pack = CREST_PACKS[crestPack] || CREST_PACKS.classic;
  const bg = crestPack === 'heraldic' ? '#171513' : '#1E4237';
  const stroke = crestPack === 'heraldic' ? '#F2C83B' : '#FAF6EE';
  const inner = pack.svg.replace(/currentColor/g, stroke);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="5.5" fill="${bg}"/>${inner}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const THEMES = {
  parchment: {
    id: 'parchment',
    name: 'Heirloom Parchment',
    bg: '#FAF6EE',
    cardBg: '#FFFFFF',
    cardBgRoot: '#FFFDF8',
    cardStroke: '#C9BEA8',
    cardHoverStroke: '#1E4237',
    maleAccent: '#244C61',
    maleTint: '#E8F1F5',
    femaleAccent: '#8B3E40',
    femaleTint: '#F7EAEA',
    neutralAccent: '#46574E',
    neutralTint: '#EDF2EE',
    selectedStroke: '#1E4237',
    selectedGlow: 'rgba(30, 66, 55, 0.2)',
    lineColor: '#8F8066',
    lineActive: '#1E4237',
    textPrimary: '#1A2320',
    textSecondary: '#3D4743',
    textMuted: '#515C57',
    headerBg: '#EBE3D4',
    headerStroke: '#C9BEA8',
    headerText: '#3A342B',
    titleColor: '#1A2320',
    accentGold: '#785819',
    fanColors: ['#F1E7D5', '#E4EEE6', '#F4E5E2', '#E5EBF3'],
    fanEmpty: '#F3EFE6',
    fanRootBg: '#1E4237',
    fanRootText: '#FAF6EE',
  },
  archival: {
    id: 'archival',
    name: 'Classic Archival',
    bg: '#FFFFFF',
    cardBg: '#FFFFFF',
    cardBgRoot: '#F8FAFC',
    cardStroke: '#B8C4D4',
    cardHoverStroke: '#1D4ED8',
    maleAccent: '#1D4ED8',
    maleTint: '#EFF6FF',
    femaleAccent: '#A61452',
    femaleTint: '#FDF2F8',
    neutralAccent: '#3B495C',
    neutralTint: '#F1F5F9',
    selectedStroke: '#1D4ED8',
    selectedGlow: 'rgba(29, 78, 216, 0.2)',
    lineColor: '#78889E',
    lineActive: '#1D4ED8',
    textPrimary: '#0F172A',
    textSecondary: '#3B495C',
    textMuted: '#4B596C',
    headerBg: '#F1F5F9',
    headerStroke: '#B8C4D4',
    headerText: '#1E293B',
    titleColor: '#0F172A',
    accentGold: '#1D4ED8',
    fanColors: ['#EBF4FF', '#ECFDF5', '#FDF2F8', '#F5F3FF'],
    fanEmpty: '#F8FAFC',
    fanRootBg: '#1E3A5F',
    fanRootText: '#FFFFFF',
  },
  emerald: {
    id: 'emerald',
    name: 'Emerald Heritage',
    isDark: true,
    bg: '#11221D',
    cardBg: '#1A312A',
    cardBgRoot: '#203C33',
    cardStroke: 'rgba(228, 197, 120, 0.42)',
    cardHoverStroke: '#E4C578',
    maleAccent: '#8CC7D8',
    maleTint: 'rgba(140, 199, 216, 0.18)',
    femaleAccent: '#F0ABA5',
    femaleTint: 'rgba(240, 171, 165, 0.18)',
    neutralAccent: '#AED0BC',
    neutralTint: 'rgba(174, 208, 188, 0.18)',
    selectedStroke: '#E4C578',
    selectedGlow: 'rgba(228, 197, 120, 0.28)',
    lineColor: 'rgba(228, 197, 120, 0.56)',
    lineActive: '#E4C578',
    textPrimary: '#F7F2E7',
    textSecondary: '#CFE0D7',
    textMuted: '#B3C9BE',
    headerBg: '#1C342C',
    headerStroke: 'rgba(228, 197, 120, 0.36)',
    headerText: '#F2E3B6',
    titleColor: '#F7F2E7',
    accentGold: '#E4C578',
    fanColors: ['#203E34', '#26473B', '#1B342B', '#2A4D41'],
    fanEmpty: '#162C25',
    fanTextOverride: '#F7F2E7',
    fanSubOverride: '#CFE0D7',
    fanRootBg: '#D4B263',
    fanRootText: '#0F201B',
  },
  ink: {
    id: 'ink',
    name: 'Crisp Print Ink',
    bg: '#FFFFFF',
    cardBg: '#FFFFFF',
    cardBgRoot: '#FAFAFA',
    cardStroke: '#8E8E98',
    cardHoverStroke: '#09090B',
    maleAccent: '#18181B',
    maleTint: '#F4F4F5',
    femaleAccent: '#3F3F46',
    femaleTint: '#F4F4F5',
    neutralAccent: '#52525B',
    neutralTint: '#F4F4F5',
    selectedStroke: '#09090B',
    selectedGlow: 'rgba(9, 9, 11, 0.16)',
    lineColor: '#6E6E77',
    lineActive: '#09090B',
    textPrimary: '#09090B',
    textSecondary: '#3F3F46',
    textMuted: '#52525B',
    headerBg: '#F4F4F5',
    headerStroke: '#C4C4CA',
    headerText: '#18181B',
    titleColor: '#09090B',
    accentGold: '#18181B',
    fanColors: ['#F4F4F5', '#FAFAFA', '#E4E4E7', '#F8FAFC'],
    fanEmpty: '#FAFAFA',
    fanRootBg: '#18181B',
    fanRootText: '#FFFFFF',
  },
  shire: {
    id: 'shire',
    name: 'Shire Woodland',
    bg: '#F4F1E4',
    cardBg: '#FFFDF6',
    cardBgRoot: '#FBF7E7',
    cardStroke: '#A7AE90',
    cardHoverStroke: '#264929',
    maleAccent: '#294B2B',
    maleTint: '#E6F0E5',
    femaleAccent: '#7D4921',
    femaleTint: '#F5EAE0',
    neutralAccent: '#485640',
    neutralTint: '#ECEFE6',
    selectedStroke: '#264929',
    selectedGlow: 'rgba(38, 73, 41, 0.22)',
    lineColor: '#7B876A',
    lineActive: '#264929',
    textPrimary: '#1B271B',
    textSecondary: '#3B4739',
    textMuted: '#495645',
    headerBg: '#E7E9D7',
    headerStroke: '#A7AE90',
    headerText: '#2A3A27',
    titleColor: '#1B271B',
    accentGold: '#765414',
    fanColors: ['#E6EEDB', '#F2EBD5', '#E8E3D3', '#DCE8DC'],
    fanEmpty: '#ECEAD9',
    fanRootBg: '#264929',
    fanRootText: '#FBF6E6',
  },
  midnight: {
    id: 'midnight',
    name: 'Midnight Atlas',
    isDark: true,
    bg: '#0E1726',
    cardBg: '#172338',
    cardBgRoot: '#1D2C46',
    cardStroke: 'rgba(229, 190, 134, 0.42)',
    cardHoverStroke: '#E5BE86',
    maleAccent: '#8CC5F2',
    maleTint: 'rgba(140, 197, 242, 0.18)',
    femaleAccent: '#F2AAB6',
    femaleTint: 'rgba(242, 170, 182, 0.18)',
    neutralAccent: '#B0C4DE',
    neutralTint: 'rgba(176, 196, 222, 0.18)',
    selectedStroke: '#E5BE86',
    selectedGlow: 'rgba(229, 190, 134, 0.28)',
    lineColor: 'rgba(186, 206, 232, 0.52)',
    lineActive: '#E5BE86',
    textPrimary: '#F4F6FA',
    textSecondary: '#CAD6E8',
    textMuted: '#B0C1DA',
    headerBg: '#1A2840',
    headerStroke: 'rgba(229, 190, 134, 0.36)',
    headerText: '#F2DCBA',
    titleColor: '#F5EFE2',
    accentGold: '#E5BE86',
    fanColors: ['#1C2B45', '#223452', '#17253C', '#263A5B'],
    fanEmpty: '#131F33',
    fanTextOverride: '#F4F6FA',
    fanSubOverride: '#C9D6EA',
    fanRootBg: '#D9B077',
    fanRootText: '#0E1726',
  },
};

function hexToRgb(hex) {
  const m = String(hex || '').replace('#', '').match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return { r: 250, g: 246, b: 238 };
  return { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) };
}

function isDarkHex(hex) {
  const { r, g, b } = hexToRgb(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) < 135;
}

function rgbaHex(hex, a) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function buildCustomTheme(spec) {
  const bg = spec.bg || '#FAF6EE';
  const cardBg = spec.cardBg || '#FFFFFF';
  const accent = spec.accent || '#1E4237';
  const maleAccent = spec.maleAccent || '#244C61';
  const femaleAccent = spec.femaleAccent || '#8B3E40';
  const lineColor = spec.lineColor || '#8F8066';
  const darkBg = isDarkHex(bg);
  const darkCard = isDarkHex(cardBg);

  return {
    id: spec.id || 'custom',
    name: spec.name || 'Custom Theme',
    isDark: darkBg,
    fontStyle: spec.fontStyle || 'editorial',
    bg,
    cardBg,
    cardBgRoot: cardBg,
    cardStroke: darkCard ? rgbaHex(accent, 0.42) : rgbaHex(lineColor, 0.65),
    cardHoverStroke: accent,
    maleAccent,
    maleTint: rgbaHex(maleAccent, darkCard ? 0.2 : 0.12),
    femaleAccent,
    femaleTint: rgbaHex(femaleAccent, darkCard ? 0.2 : 0.12),
    neutralAccent: accent,
    neutralTint: rgbaHex(accent, darkCard ? 0.2 : 0.11),
    selectedStroke: accent,
    selectedGlow: rgbaHex(accent, 0.24),
    lineColor,
    lineActive: accent,
    textPrimary: darkCard ? '#F5F2EA' : '#1A2320',
    textSecondary: darkCard ? '#CED9D4' : '#3D4743',
    textMuted: darkCard ? '#B1C2BB' : '#515C57',
    headerBg: darkBg ? rgbaHex(cardBg, 0.92) : rgbaHex(accent, 0.08),
    headerStroke: rgbaHex(accent, 0.34),
    headerText: darkBg ? '#F2E7CC' : accent,
    titleColor: darkBg ? '#F6F2E8' : '#1A2320',
    accentGold: accent,
    fanColors: darkBg
      ? [rgbaHex(cardBg, 0.96), rgbaHex(maleAccent, 0.28), rgbaHex(femaleAccent, 0.24), rgbaHex(accent, 0.26)]
      : [rgbaHex(maleAccent, 0.12), rgbaHex(accent, 0.12), rgbaHex(femaleAccent, 0.12), rgbaHex(lineColor, 0.18)],
    fanEmpty: darkBg ? rgbaHex(cardBg, 0.45) : rgbaHex(lineColor, 0.09),
    fanTextOverride: darkBg ? '#F6F2E8' : null,
    fanSubOverride: darkBg ? '#CED9D4' : null,
    fanRootBg: accent,
    fanRootText: isDarkHex(accent) ? '#FFFFFF' : '#0F172A',
  };
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function truncate(str, max) {
  if (!str) return '';
  return str.length > max ? str.slice(0, max - 1).trimEnd() + '…' : str;
}

function chartDisplayName(person, opts = {}) {
  return displayName(person, opts.maskLiving, { usePreferredNames: opts.usePreferredNames !== false });
}

function initialsFor(person, maskLiving, opts = {}) {
  if (!person) return '?';
  if (maskLiving && person.isLiving) return '•';
  const name = displayName(person, false, { usePreferredNames: opts.usePreferredNames !== false }).replace(/["'()]/g, '').trim();
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function personPalette(person, theme) {
  if (!person) return { accent: theme.neutralAccent, tint: theme.neutralTint };
  if (person.sex === 'M') return { accent: theme.maleAccent, tint: theme.maleTint };
  if (person.sex === 'F') return { accent: theme.femaleAccent, tint: theme.femaleTint };
  return { accent: theme.neutralAccent, tint: theme.neutralTint };
}

function connectorPath(x1, y1, x2, y2, style = 'curved') {
  if (style === 'classic') {
    const mx = (x1 + x2) / 2;
    return `M ${x1.toFixed(1)} ${y1.toFixed(1)} H ${mx.toFixed(1)} V ${y2.toFixed(1)} H ${x2.toFixed(1)}`;
  }
  const dx = Math.abs(x2 - x1);
  const c = Math.max(20, dx * 0.52);
  const dir = x2 >= x1 ? 1 : -1;
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dir * c).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dir * c).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

function connectorPathVertical(x1, y1, x2, y2, style = 'curved') {
  if (style === 'classic') {
    const my = (y1 + y2) / 2;
    return `M ${x1.toFixed(1)} ${y1.toFixed(1)} V ${my.toFixed(1)} H ${x2.toFixed(1)} V ${y2.toFixed(1)}`;
  }
  const dy = Math.abs(y2 - y1);
  const c = Math.max(18, dy * 0.52);
  const dir = y2 >= y1 ? 1 : -1;
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${x1.toFixed(1)} ${(y1 + dir * c).toFixed(1)}, ${x2.toFixed(1)} ${(y2 - dir * c).toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

function svgHeader(width, height, theme, title, subtitle, posterFrame = false, orientation = '') {
  const frameBg = posterFrame
    ? `
  <rect x="0" y="0" width="${width}" height="${height}" fill="${theme.bg}"/>
  <rect x="18" y="18" width="${width - 36}" height="${height - 36}" rx="10" fill="none" stroke="${theme.accentGold}" stroke-opacity="0.38" stroke-width="1.4"/>
  <rect x="25" y="25" width="${width - 50}" height="${height - 50}" rx="7" fill="none" stroke="${theme.accentGold}" stroke-opacity="0.18" stroke-width="0.9"/>`
    : '';

  const titleBlock = title
    ? `
  <text x="${width / 2}" y="66" text-anchor="middle" class="poster-title" font-size="32" font-weight="600" fill="${theme.titleColor}" letter-spacing="-0.2">${esc(title)}</text>
  <text x="${width / 2}" y="89" text-anchor="middle" class="poster-ui" font-size="11.5" font-weight="600" fill="${theme.textMuted}" letter-spacing="1.5">${esc(subtitle.toUpperCase())}</text>`
    : '';

  const titleFont = theme.fontStyle === 'modern'
    ? `'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif`
    : theme.fontStyle === 'mono'
      ? `'JetBrains Mono', ui-monospace, monospace`
      : `'Newsreader', Georgia, serif`;
  const darkShadow = theme.id === 'emerald' || theme.id === 'midnight' || theme.isDark;
  const orientAttr = orientation ? ` data-orientation="${esc(orientation)}"` : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" data-theme="${esc(theme.id)}"${orientAttr} class="${posterFrame ? 'is-framed' : ''}">
  <defs>
    <filter id="cardShadow" x="-10%" y="-10%" width="120%" height="128%">
      <feDropShadow dx="0" dy="3" stdDeviation="5" flood-color="#0D1613" flood-opacity="${darkShadow ? '0.38' : '0.09'}"/>
    </filter>
    <filter id="selectedShadow" x="-12%" y="-12%" width="124%" height="132%">
      <feDropShadow dx="0" dy="5" stdDeviation="8" flood-color="${theme.selectedStroke}" flood-opacity="0.28"/>
    </filter>
    <style>
      .poster-title { font-family: ${titleFont}; }
      .poster-ui { font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
      .poster-mono { font-family: 'JetBrains Mono', ui-monospace, monospace; }
      .node-card { cursor: pointer; }
      .node-card .card-frame { transition: stroke 140ms ease, stroke-width 140ms ease; }
      .node-card:hover .card-frame { stroke: ${theme.cardHoverStroke}; stroke-width: 2; }
      .fan-slice { cursor: pointer; transition: opacity 130ms ease; }
      .fan-slice:hover { opacity: 0.88; }
    </style>
  </defs>${frameBg}${titleBlock}`;
}

let avatarClipSeq = 0;

function getPrimaryMarriageYear(person, families) {
  if (!person?.fams?.length || !families) return null;
  let best = null;
  for (const fid of person.fams) {
    const fam = families.get(fid);
    const yr = fam?.marriage?.date?.year ?? null;
    if (yr && (best === null || yr < best)) best = yr;
  }
  return best;
}

function formatCardLifeLine(person, opts, maxCh = 28) {
  const masked = opts.maskLiving && person.isLiving;
  if (masked) return 'Living';
  const bY = person.birth?.date?.year ?? null;
  const dY = person.death?.date?.year ?? null;
  const mY = getPrimaryMarriageYear(person, opts._families);
  if (mY) {
    const bits = [];
    if (bY) bits.push(`b. ${bY}`);
    bits.push(`m. ${mY}`);
    if (dY) bits.push(`d. ${dY}`);
    else if (person.isLiving) bits.push('Living');
    const full = bits.join(' · ');
    if (full.length <= maxCh) return full;
    if (bY && dY) {
      const compactWithM = `${bY}–${dY} · m. ${mY}`;
      return compactWithM.length <= maxCh ? compactWithM : `${bY}–${dY}`;
    }
    if (bY && person.isLiving) {
      const compactLiv = `b. ${bY} · m. ${mY}`;
      return compactLiv.length <= maxCh ? compactLiv : `b. ${bY}`;
    }
    return full;
  }
  const base = formatLifespan(person, opts.maskLiving);
  if (base.length <= maxCh) return base;
  if (bY && dY) return `${bY}–${dY}`;
  if (bY) return `b. ${bY}`;
  if (dY) return `d. ${dY}`;
  return base;
}

function renderAvatarCircle(cx, cy, r, person, initials, accent, tint, isRoot, maskLiving, useFlagFallback = false) {
  const photo = !maskLiving && person?.photoDataUrl ? person.photoDataUrl : null;
  const monogramBase = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${tint}" stroke="${accent}" stroke-opacity="${isRoot ? '0.6' : '0.32'}" stroke-width="${isRoot ? '1.5' : '1'}"/>
  <text x="${cx}" y="${cy + (r >= 16 ? 5 : 3.8)}" text-anchor="middle" class="poster-title" font-size="${r >= 16 ? 13.5 : 10.5}" font-weight="700" fill="${accent}">${esc(initials)}</text>`;
  if (photo) {
    const cid = `avc_${++avatarClipSeq}`;
    return `${monogramBase}
    <defs><clipPath id="${cid}"><circle cx="${cx}" cy="${cy}" r="${r}"/></clipPath></defs>
    <image href="${esc(photo)}" x="${cx - r}" y="${cy - r}" width="${r * 2}" height="${r * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${cid})"/>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${accent}" stroke-opacity="${isRoot ? '0.85' : '0.45'}" stroke-width="${isRoot ? '1.8' : '1.2'}"/>`;
  }
  const flagCode = useFlagFallback && !maskLiving ? person?.origin?.countryCode : null;
  if (flagCode && r >= 12) {
    const cid = `avf_${++avatarClipSeq}`;
    const fw = r * 2.55;
    const fh = r * 2.02;
    return `<defs><clipPath id="${cid}"><circle cx="${cx}" cy="${cy}" r="${r}"/></clipPath></defs>
    <g class="avatar-flag-emblem" data-origin-flag="${flagCode}" clip-path="url(#${cid})">
      ${renderSvgFlag(flagCode, cx - fw / 2, cy - fh / 2, fw, fh)}
    </g>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${accent}" stroke-opacity="${isRoot ? '0.8' : '0.42'}" stroke-width="${isRoot ? '1.7' : '1.15'}"/>`;
  }
  return monogramBase;
}

function birthYearOf(p) {
  if (Number.isFinite(p?.birth?.date?.year)) return p.birth.date.year;
  return Number.isFinite(p?.birthYear) ? p.birthYear : null;
}

/**
 * Renders a distinct, warm-gold Companion Pet Tile (soft rounded pill card with real portrait photo,
 * full pet name, species/breed & lifespan) — unmistakably separate from human lineage cards.
 */
function renderPetCompanionTile(pet, ownerId, x, y, w, h, theme) {
  if (!pet) return '';
  const petName = truncate(pet.name || 'Family Pet', Math.max(12, Math.floor((w - 58) / 6.8)));
  const subParts = [
    pet.species || '',
    Number.isFinite(pet.birthYear) ? `${pet.birthYear}${Number.isFinite(pet.deathYear) ? `–${pet.deathYear}` : '–'}` : '',
  ].filter(Boolean).join(' · ');
  const avR = Math.min(16, Math.max(12, (h - 12) / 2));
  const avCx = x + 10 + avR;
  const avCy = y + h / 2;
  const textLeft = avCx + avR + 9;
  const maxSubCh = Math.max(14, Math.floor((w - (textLeft - x) - 10) / 5.4));

  let avSvg = `<circle cx="${avCx.toFixed(1)}" cy="${avCy.toFixed(1)}" r="${avR.toFixed(1)}" fill="${theme.headerBg}" stroke="${theme.accentGold}" stroke-width="1.3"/>
    <text x="${avCx.toFixed(1)}" y="${(avCy + 4.5).toFixed(1)}" text-anchor="middle" font-size="12">🐾</text>`;
  const petPhoto = pet.photoDataUrl || (pet.photoUrl && !/\/api\/vaults\//.test(pet.photoUrl) ? pet.photoUrl : '');
  if (petPhoto) {
    const cid = `petClip_${++avatarClipSeq}`;
    avSvg += `<defs><clipPath id="${cid}"><circle cx="${avCx.toFixed(1)}" cy="${avCy.toFixed(1)}" r="${avR.toFixed(1)}"/></clipPath></defs>
      <image href="${esc(petPhoto)}" x="${(avCx - avR).toFixed(1)}" y="${(avCy - avR).toFixed(1)}" width="${(avR * 2).toFixed(1)}" height="${(avR * 2).toFixed(1)}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${cid})"/>
      <circle cx="${avCx.toFixed(1)}" cy="${avCy.toFixed(1)}" r="${avR.toFixed(1)}" fill="none" stroke="${theme.accentGold}" stroke-width="1.5"/>`;
  }

  return `<g class="pet-tree-node" data-pet-tile="1" data-pet-id="${esc(pet.id || pet.name || '')}" data-pet-owner="${esc(ownerId || '')}" style="cursor:pointer" filter="url(#cardShadow)">
    <g class="pet-companion-tile">
      <title>🐾 ${esc(pet.name || 'Pet')}${subParts ? ` (${esc(subParts)})` : ''} — Click to view pet photos &amp; story</title>
      <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(18, Math.round(h / 2))}" fill="${theme.cardBg}" stroke="${theme.accentGold}" stroke-dasharray="4 2" stroke-width="1.35"/>
      ${avSvg}
      <text x="${textLeft.toFixed(1)}" y="${(y + (subParts ? h / 2 - 2 : h / 2 + 4)).toFixed(1)}" class="poster-ui" font-size="11.5" font-weight="700" fill="${theme.textPrimary}">🐾 ${esc(petName)}</text>
      ${subParts ? `<text x="${textLeft.toFixed(1)}" y="${(y + h / 2 + 12).toFixed(1)}" class="poster-ui" font-size="9.2" fill="${theme.textSecondary}">${esc(truncate(subParts, maxSubCh))}</text>` : ''}
    </g>
  </g>`;
}

/**
 * Renders a compact floating SVG legend pill at the bottom of a chart when a Smart Color Lens is active.
 * Wraps gracefully onto multiple rows and clamps inside [16, canvasW - 16] so narrow/mobile charts never clip!
 */
function renderLensLegendSvg(lens, centerX, centerY, theme, isShire = false, svgWidth = 0) {
  const entries = getLensLegend(lens, { isDark: Boolean(theme.isDark), isShire });
  if (!entries.length) return '';
  const lensTitles = { heritage: 'Heritage Lens:', gaps: 'Research Gaps:', stories: 'Stories & Voices:' };
  const heading = lensTitles[lens] || 'Color Lens:';
  const canvasW = svgWidth > 0 ? svgWidth : Math.max(360, centerX * 2);
  const maxBoxW = Math.max(260, Math.min(440, canvasW - 32));

  const headingW = heading.length * 6.0 + 12;
  const tokens = [
    { kind: 'heading', text: heading, w: headingW },
    ...entries.map(e => ({
      kind: 'entry',
      entry: e,
      label: truncate(e.label, 26),
      w: Math.max(66, Math.min(maxBoxW - 28, truncate(e.label, 26).length * 5.8 + 24)),
    })),
  ];

  const rows = [];
  let curRow = [];
  let curW = 0;
  const innerMaxW = maxBoxW - 28;
  for (const tok of tokens) {
    if (curRow.length > 0 && curW + tok.w > innerMaxW) {
      rows.push({ items: curRow, width: curW });
      curRow = [tok];
      curW = tok.w;
    } else {
      curRow.push(tok);
      curW += tok.w;
    }
  }
  if (curRow.length > 0) rows.push({ items: curRow, width: curW });

  const widestRow = Math.max(...rows.map(r => r.width));
  const boxW = Math.min(maxBoxW, Math.max(220, widestRow + 28));
  const rowH = 18;
  const boxH = rows.length === 1 ? 28 : (12 + rows.length * rowH);
  const startX = Math.max(16, Math.min(canvasW - boxW - 16, centerX - boxW / 2));
  const topY = centerY - boxH / 2;

  let itemsSvg = '';
  rows.forEach((row, rIdx) => {
    const ry = rows.length === 1 ? centerY : (topY + 14 + rIdx * rowH);
    let cx = startX + (boxW - row.width) / 2;
    for (const item of row.items) {
      if (item.kind === 'heading') {
        itemsSvg += `<text x="${cx.toFixed(1)}" y="${(ry + 3.5).toFixed(1)}" class="poster-ui" font-size="10" font-weight="700" fill="${theme.textPrimary}">${esc(item.text)}</text>`;
      } else {
        itemsSvg += `<circle cx="${(cx + 5).toFixed(1)}" cy="${ry.toFixed(1)}" r="4.8" fill="${item.entry.fill}" stroke="${item.entry.accent}" stroke-width="1.35"/>
          <text x="${(cx + 14).toFixed(1)}" y="${(ry + 3.5).toFixed(1)}" class="poster-ui" font-size="9.6" font-weight="600" fill="${theme.textSecondary}">${esc(item.label)}</text>`;
      }
      cx += item.w;
    }
  });

  return `<g class="lens-legend-pill">
    <rect x="${startX.toFixed(1)}" y="${topY.toFixed(1)}" width="${boxW.toFixed(1)}" height="${boxH.toFixed(1)}" rx="${Math.min(14, Math.round(boxH / 2))}" fill="${theme.cardBg}" fill-opacity="0.95" stroke="${theme.cardStroke}" stroke-width="1"/>
    ${itemsSvg}
  </g>`;
}

function countSiblingsFor(families, person) {
  if (!families || !person?.famc?.length) return 0;
  const seen = new Set([person.id]);
  let count = 0;
  for (const fid of person.famc) {
    const fam = families.get(fid);
    if (!fam?.children) continue;
    for (const cid of fam.children) {
      if (!seen.has(cid)) {
        seen.add(cid);
        count++;
      }
    }
  }
  return count;
}

/**
 * Renders a crisp, modern heirloom person card with portrait (or origin flag emblem / initials monogram),
 * readable serif name, b./m./d. lifespan line, birthplace, Smart Color Lens indicator, and optional +N sib badge.
 */
function renderPersonCard(person, x, y, w, h, opts, theme, isRoot = false, isSelected = false, isHighlighted = false) {
  const { accent, tint } = personPalette(person, theme);
  const compact = h < 60;
  const ultraCompact = h < 40;
  const rx = ultraCompact ? 7 : compact ? 10 : 13;

  if (!person) {
    return `<g opacity="0.5">
      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${theme.cardBg}" fill-opacity="0.55" stroke="${theme.cardStroke}" stroke-dasharray="4 4" stroke-width="1.1"/>
      <text x="${x + 14}" y="${y + h / 2 + 4}" class="poster-ui" font-size="${ultraCompact ? 9.5 : 11.5}" font-style="italic" fill="${theme.textMuted}">Unknown Ancestor</text>
    </g>`;
  }

  const masked = opts.maskLiving && person.isLiving;
  const name = chartDisplayName(person, opts);
  const showFlag = opts.showFlags && !masked && Boolean(person.origin?.countryCode);
  const hasPhoto = !masked && Boolean(person.photoDataUrl);
  const flagInAvatar = showFlag && !hasPhoto && !ultraCompact;
  const inlinePlaceFlag = showFlag && !flagInAvatar;
  const initials = initialsFor(person, opts.maskLiving, opts);

  const useLens = Boolean(opts.colorLens && opts.colorLens !== 'branch');
  const lensInfo = useLens
    ? resolvePersonLens(person, opts.colorLens, { theme, isDark: Boolean(theme.isDark), maskLiving: opts.maskLiving })
    : null;

  const borderCol = isSelected
    ? theme.selectedStroke
    : useLens
      ? lensInfo.accent
      : isRoot
        ? accent
        : isHighlighted
          ? theme.lineActive
          : theme.cardStroke;
  const borderW = isSelected ? 2.4 : isRoot ? 1.8 : useLens ? 1.6 : isHighlighted ? 1.5 : 1.1;
  const cardFill = useLens ? lensInfo.fill : (isRoot ? theme.cardBgRoot : theme.cardBg);

  let content = '';
  if (useLens) {
    content += `<title>${esc(name)} — ${esc(lensInfo.bucketLabel)}${lensInfo.detail ? ` (${esc(lensInfo.detail)})` : ''}</title>`;
    if (!ultraCompact) {
      content += `<rect x="${x + 1.5}" y="${y + 8}" width="4" height="${Math.max(14, h - 16)}" rx="2" fill="${lensInfo.accent}"/>`;
    }
  }

  if (ultraCompact) {
    const flagW = 15, flagH = 10;
    const textLeft = x + 11;
    const rightReserve = showFlag ? flagW + 12 : 10;
    const maxCh = Math.max(12, Math.floor((w - 11 - rightReserve) / 6.2));
    const life = opts.showDates ? formatLifespan(person, opts.maskLiving) : '';
    const line = life ? `${truncate(name, maxCh - 8)} · ${life}` : truncate(name, maxCh);
    content += `<rect x="${x + 1.5}" y="${y + 5}" width="3.2" height="${h - 10}" rx="1.6" fill="${useLens ? lensInfo.accent : accent}"/>`;
    content += `<text x="${textLeft}" y="${y + h / 2 + 3.6}" class="poster-ui" font-size="10.5" font-weight="600" fill="${theme.textPrimary}">${esc(line)}</text>`;
    if (showFlag) {
      content += renderSvgFlag(person.origin?.countryCode, x + w - flagW - 7, y + (h - flagH) / 2, flagW, flagH);
    }
  } else if (compact) {
    const avR = 13;
    const avCx = x + 11 + avR;
    const avCy = y + h / 2;
    const textLeft = avCx + avR + 10;
    const stepInfoCompact = !masked ? (opts.stepBadgeById?.get?.(person.id) || null) : null;
    const compactStepReserve = stepInfoCompact ? 42 : 0;
    const textW = w - (textLeft - x) - 10 - compactStepReserve;
    const maxCh = Math.max(10, Math.floor(textW / 7.0));
    const life = opts.showDates ? formatCardLifeLine(person, opts) : '';
    const pl = opts.showPlaces && !masked ? compactPlace(person.birth?.place || '', 24) : '';
    const sub = [life, pl].filter(Boolean).join(' · ');

    content += renderAvatarCircle(avCx, avCy, avR, person, initials, accent, tint, isRoot, opts.maskLiving, flagInAvatar);
    content += `<text x="${textLeft}" y="${y + (sub ? 20 : h / 2 + 4)}" class="poster-title" font-size="13" font-weight="700" fill="${theme.textPrimary}">${esc(truncate(name, maxCh))}</text>`;
    if (stepInfoCompact) {
      const sw = 34;
      const sx = x + w - sw - 6;
      const sy = y + 6;
      const stTxt = theme.isDark ? '#FDE68A' : '#8A5B14';
      content += `<g data-step-badge="1"><title>Step-child${stepInfoCompact.via ? ` via ${esc(stepInfoCompact.via)}` : ''}</title>
        <rect x="${sx.toFixed(1)}" y="${sy.toFixed(1)}" width="${sw}" height="14" rx="7" fill="${theme.isDark ? 'rgba(212,178,99,0.22)' : 'rgba(181,131,58,0.16)'}" stroke="${theme.accentGold}" stroke-width="0.85"/>
        <text x="${(sx + sw / 2).toFixed(1)}" y="${(sy + 9.8).toFixed(1)}" text-anchor="middle" class="poster-mono" font-size="7.5" font-weight="700" fill="${stTxt}">STEP</text></g>`;
    }
    if (sub) {
      let sx = textLeft;
      if (inlinePlaceFlag) {
        content += renderSvgFlag(person.origin?.countryCode, sx, y + 26.5, 14, 9.5);
        sx += 18;
      }
      content += `<text x="${sx}" y="${y + 34.5}" class="poster-ui" font-size="10" fill="${theme.textSecondary}">${esc(truncate(sub, Math.floor((w - (sx - x) - 8) / 5.5)))}</text>`;
    }
  } else {
    const avR = 18;
    const avCx = x + 14 + avR;
    const avCy = y + h / 2;
    const textLeft = avCx + avR + 12;
    const tmInfo = opts.timeMachineSnap?.byId?.get(person.id) || null;
    const petsRenderedExternally = Boolean(opts.petTilesExternalIds && opts.petTilesExternalIds.has(person.id));
    const sibCount = opts.showSiblingPills && !masked && h >= 66 ? countSiblingsFor(opts._families, person) : 0;
    const stepInfo = !masked ? (opts.stepBadgeById?.get?.(person.id) || null) : null;
    const hasTopRightAge = Boolean(tmInfo && !masked && tmInfo.status === 'alive');
    const hasTopRightSrc = Boolean(opts.showSources && !masked && h >= 68);
    const hasTopRightSib = Boolean(sibCount > 0 && !opts.showSources && !tmInfo);
    const hasTopRightStep = Boolean(stepInfo && !hasTopRightAge && !hasTopRightSrc);
    const hasBottomRightPets = Boolean(opts.showPets !== false && !petsRenderedExternally && !masked && person.pets?.length > 0 && h >= 58 && !opts.showSources && !tmInfo);

    const topBadgeReserve = hasTopRightAge
      ? 52
      : (hasTopRightSrc ? 46 : ((hasTopRightSib ? 44 : 0) + (hasTopRightStep ? 44 : 0)));
    const botBadgeReserve = hasBottomRightPets ? 86 : 0;

    const maxTextW = w - (textLeft - x) - 12;
    const maxNameCh = Math.max(11, Math.floor((maxTextW - topBadgeReserve) / 7.9));
    const maxLifeCh = Math.max(14, Math.floor(maxTextW / 5.45));

    content += renderAvatarCircle(avCx, avCy, avR, person, initials, accent, tint, isRoot, opts.maskLiving, flagInAvatar);

    // Build vertical rows smoothly centered inside the card
    const rows = [];
    rows.push({ type: 'name', text: truncate(name, maxNameCh) });

    if (opts.showDates) {
      const life = formatCardLifeLine(person, opts, maxLifeCh);
      if (life) rows.push({ type: 'life', text: life });
    }

    const placeMaxCh = Math.max(12, Math.floor((maxTextW - botBadgeReserve) / 5.7));
    if (opts.showPlaces && !masked) {
      const pl = compactPlace(person.birth?.place || person.death?.place || '', placeMaxCh);
      if (pl) rows.push({ type: 'place', text: pl, flag: inlinePlaceFlag });
      else if (showFlag && person.origin?.countryName) {
        rows.push({ type: 'place', text: person.origin.countryName, flag: inlinePlaceFlag });
      }
    } else if (showFlag && person.origin?.countryName) {
      rows.push({ type: 'place', text: person.origin.countryName, flag: inlinePlaceFlag });
    }

    const totalBlockH = rows.length === 1 ? 18 : rows.length === 2 ? 36 : 52;
    let curY = y + (h - totalBlockH) / 2 + 13;

    for (const r of rows) {
      if (r.type === 'name') {
        content += `<text x="${textLeft}" y="${curY.toFixed(1)}" class="poster-title" font-size="15.0" font-weight="700" fill="${theme.textPrimary}">${esc(r.text)}</text>`;
        curY += 18;
      } else if (r.type === 'life') {
        content += `<text x="${textLeft}" y="${curY.toFixed(1)}" class="poster-ui" font-size="10.8" font-weight="500" fill="${theme.textSecondary}">${esc(truncate(r.text, maxLifeCh))}</text>`;
        curY += 16;
      } else if (r.type === 'place') {
        let px = textLeft;
        if (r.flag) {
          content += renderSvgFlag(person.origin?.countryCode, px, curY - 9, 15, 10);
          px += 19;
        }
        const availPlaceW = Math.max(54, w - (px - x) - 10 - botBadgeReserve);
        content += `<text x="${px}" y="${curY.toFixed(1)}" class="poster-ui" font-size="10.5" fill="${theme.textMuted}">${esc(truncate(r.text, Math.max(10, Math.floor(availPlaceW / 5.6))))}</text>`;
      }
    }

    // Source badge (optional)
    if (hasTopRightSrc) {
      const hasSrc = person.citationCount > 0;
      const badgeTxt = hasSrc ? `${person.citationCount} src` : 'no src';
      const bx = x + w - 48 - (hasTopRightAge ? 50 : 0);
      const by = y + 8;
      const srcTextCol = theme.isDark
        ? (hasSrc ? '#6EE7B7' : '#FCD34D')
        : (hasSrc ? '#196B4A' : '#A45E10');
      content += `<rect x="${bx}" y="${by}" width="40" height="15" rx="7.5" fill="${hasSrc ? 'rgba(25,107,74,0.20)' : 'rgba(180,100,16,0.22)'}"/>
      <text x="${bx + 20}" y="${by + 10.5}" text-anchor="middle" class="poster-mono" font-size="8" font-weight="600" fill="${srcTextCol}">${badgeTxt}</text>`;
    }

    // Blended / Step-child indicator pill
    if (hasTopRightStep) {
      const sw = 38;
      const sx = x + w - sw - 7 - (hasTopRightSib ? 44 : 0);
      const sy = y + 7;
      const stTxt = theme.isDark ? '#FDE68A' : '#8A5B14';
      content += `<g data-step-badge="1">
        <title>Blended / step-family branch${stepInfo.via ? ` via ${esc(stepInfo.via)}` : ''}</title>
        <rect x="${sx.toFixed(1)}" y="${sy.toFixed(1)}" width="${sw}" height="15" rx="7.5" fill="${theme.isDark ? 'rgba(212,178,99,0.22)' : 'rgba(181,131,58,0.16)'}" stroke="${theme.accentGold}" stroke-width="0.9"/>
        <text x="${(sx + sw / 2).toFixed(1)}" y="${(sy + 10.4).toFixed(1)}" text-anchor="middle" class="poster-mono" font-size="7.8" font-weight="700" fill="${stTxt}">STEP</text>
      </g>`;
    }

    // Time Machine Live Age Badge (overrides top-right corner when scrubbing a year!)
    if (tmInfo && !masked) {
      if (tmInfo.status === 'alive') {
        const label = tmInfo.age !== null ? `Age ${tmInfo.age}` : 'Alive';
        const bx = x + w - 54;
        const by = y + 7;
        content += `<rect x="${bx}" y="${by}" width="46" height="16" rx="8" fill="#1E4237"/>
        <text x="${bx + 23}" y="${by + 11}" text-anchor="middle" class="poster-mono" font-size="8.5" font-weight="700" fill="#F9F6EE">${label}</text>`;
      }
    } else if (hasBottomRightPets) {
      const petsToDraw = person.pets.slice(0, 2);
      const extraCount = person.pets.length - petsToDraw.length;
      const firstPet = petsToDraw[0];
      const resolvePetImg = (pt) => pt.photoDataUrl || (pt.photoUrl && !/\/api\/vaults\//.test(pt.photoUrl) ? pt.photoUrl : '');
      const hasAnyPetPhoto = petsToDraw.some(pt => Boolean(resolvePetImg(pt)));
      const pillLabel = petsToDraw.length === 1
        ? truncate(firstPet.name || 'Pet', 13)
        : (extraCount > 0 ? `${truncate(firstPet.name || 'Pet', 8)} +${petsToDraw.length - 1 + extraCount}` : `${petsToDraw.length} pets`);

      if (hasAnyPetPhoto) {
        const avR = 11.5;
        const avStackW = petsToDraw.length === 1 ? avR * 2 : avR * 2 + 14;
        const labelW = Math.min(82, Math.max(38, pillLabel.length * 5.2 + 12));
        const chipW = avStackW + labelW + 6;
        const chipH = 22;
        const bx = x + w - chipW - 5;
        const by = y + h - 14;

        let petAvs = '';
        petsToDraw.forEach((pt, pidx) => {
          const pcx = bx + avR + pidx * 14;
          const pcy = by + chipH / 2;
          const pPhoto = resolvePetImg(pt);
          petAvs += `<circle cx="${pcx.toFixed(1)}" cy="${pcy.toFixed(1)}" r="${avR.toFixed(1)}" fill="${theme.headerBg}" stroke="${theme.accentGold}" stroke-width="1.2"/>
            <text x="${pcx.toFixed(1)}" y="${(pcy + 3.5).toFixed(1)}" text-anchor="middle" font-size="9.5">🐾</text>`;
          if (pPhoto) {
            const pClip = `petClip_${++avatarClipSeq}`;
            petAvs += `<defs><clipPath id="${pClip}"><circle cx="${pcx.toFixed(1)}" cy="${pcy.toFixed(1)}" r="${(avR - 1).toFixed(1)}"/></clipPath></defs>
              <image href="${esc(pPhoto)}" x="${(pcx - avR + 1).toFixed(1)}" y="${(pcy - avR + 1).toFixed(1)}" width="${((avR - 1) * 2).toFixed(1)}" height="${((avR - 1) * 2).toFixed(1)}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${pClip})"/>`;
          }
        });

        content += `<g class="pet-tree-node" data-pet-id="${esc(firstPet.id || firstPet.name || '')}" data-pet-owner="${esc(person.id)}" style="cursor:pointer">
          <title>🐾 ${esc(person.pets.map(pt => `${pt.name}${pt.species ? ` (${pt.species})` : ''}`).join(', '))} — Click to view pet photos &amp; story</title>
          <rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${chipW.toFixed(1)}" height="${chipH}" rx="11" fill="${theme.cardBg}" stroke="${theme.accentGold}" stroke-width="1.15"/>
          ${petAvs}
          <text x="${(bx + avStackW + 4).toFixed(1)}" y="${(by + 14.2).toFixed(1)}" class="poster-ui" font-size="8.6" font-weight="700" fill="${theme.textPrimary}">🐾 ${esc(pillLabel)}</text>
        </g>`;
      } else {
        const chipW = Math.min(92, Math.max(40, pillLabel.length * 5.2 + 24));
        const bx = x + w - chipW - 6;
        const by = y + h - 20;
        content += `<g class="pet-tree-node" data-pet-id="${esc(firstPet.id || firstPet.name || '')}" data-pet-owner="${esc(person.id)}" style="cursor:pointer">
          <title>🐾 ${esc(person.pets.map(pt => `${pt.name}${pt.species ? ` (${pt.species})` : ''}`).join(', '))}</title>
          <rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${chipW.toFixed(1)}" height="16" rx="8" fill="${theme.headerBg}" stroke="${theme.accentGold}" stroke-width="0.9"/>
          <text x="${(bx + chipW / 2).toFixed(1)}" y="${(by + 11).toFixed(1)}" text-anchor="middle" class="poster-ui" font-size="8.5" font-weight="700" fill="${theme.headerText}">🐾 ${esc(pillLabel)}</text>
        </g>`;
      }
    }

    // Inline +N Siblings Quick Pill on Pedigree / Hourglass cards (so sisters/brothers/aunts/uncles are 1 click away!)
    if (hasTopRightSib) {
      const sibTxt = `+${sibCount} sib`;
      const sw = Math.max(40, sibTxt.length * 5.5 + 12);
      const sx = x + w - sw - 6;
      const sy = y - 8;
      content += `<g class="sibling-pill-btn" data-sibling-of="${esc(person.id)}" style="cursor:pointer">
        <title>Show ${sibCount} sibling${sibCount === 1 ? '' : 's'} of ${esc(name)}</title>
        <rect x="${sx.toFixed(1)}" y="${sy.toFixed(1)}" width="${sw.toFixed(1)}" height="16" rx="8" fill="${theme.headerBg}" stroke="${theme.accentGold}" stroke-width="1"/>
        <text x="${(sx + sw / 2).toFixed(1)}" y="${(sy + 11).toFixed(1)}" text-anchor="middle" class="poster-mono" font-size="8.2" font-weight="700" fill="${theme.headerText}">${sibTxt}</text>
      </g>`;
    }

    // Subtle FOCUS indicator dot on root card (or DNA confirmed badge)
    if (isRoot && !opts.showSources && !tmInfo && sibCount === 0 && !hasTopRightStep) {
      content += `<circle cx="${x + w - 13}" cy="${y + 13}" r="3.5" fill="${theme.accentGold}"/>`;
    } else if (!masked && person.dna?.confirmedMatches > 0 && !opts.showSources && !tmInfo && sibCount === 0 && !hasTopRightStep) {
      content += `<circle cx="${x + w - 13}" cy="${y + 13}" r="3.5" fill="#196B4A"/>`;
    }
  }

  const tmInfoOuter = opts.timeMachineSnap?.byId?.get(person.id) || null;
  const cardOpacity = tmInfoOuter
    ? (tmInfoOuter.status === 'alive' ? 1 : tmInfoOuter.status === 'unborn' ? 0.28 : 0.52)
    : 1;

  const onKinshipPath = Boolean(opts.highlightPathIds && opts.highlightPathIds.has(person.id));
  const selHalo = isSelected
    ? `<rect x="${x - 3}" y="${y - 3}" width="${w + 6}" height="${h + 6}" rx="${rx + 2.5}" fill="none" stroke="${theme.selectedStroke}" stroke-opacity="0.32" stroke-width="4"/>`
    : (onKinshipPath
      ? `<rect x="${x - 4}" y="${y - 4}" width="${w + 8}" height="${h + 8}" rx="${rx + 3}" fill="none" stroke="${theme.accentGold}" stroke-opacity="0.62" stroke-width="4.2"/>`
      : '');
  const finalBorderCol = onKinshipPath && !isSelected ? theme.accentGold : borderCol;
  const finalBorderW = onKinshipPath && !isSelected ? Math.max(borderW, 2.2) : borderW;

  return `<g class="node-card${onKinshipPath ? ' on-kinship-path' : ''}" data-person-id="${esc(person.id)}" opacity="${cardOpacity}" filter="url(#${(isSelected || onKinshipPath) ? 'selectedShadow' : 'cardShadow'})">
    ${selHalo}
    <rect class="card-frame" x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${cardFill}" stroke="${finalBorderCol}" stroke-width="${finalBorderW}"/>
    ${content}
  </g>`;
}

/**
 * VIEW 1: Pedigree Chart (Left-to-Right ancestors with smooth curves & lineage highlight).
 */
function renderPedigree(tree, rootId, opts, theme) {
  if (opts.orientation === 'vertical') {
    return renderPedigreeVertical(tree, rootId, opts, theme);
  }
  const maxGen = Math.max(2, Math.min(6, opts.generations ?? 3)); // 0..maxGen (3 = 4 gen, 4 = 5 gen, etc.)
  const cols = maxGen + 1;

  const cardW = maxGen >= 5 ? 216 : 254;
  const colGap = maxGen >= 5 ? 52 : 68;
  const leafCardH = maxGen <= 3 ? 84 : maxGen === 4 ? 68 : maxGen === 5 ? 46 : 30;
  const leafGap = maxGen <= 3 ? 20 : maxGen === 4 ? 14 : maxGen === 5 ? 9 : 6;

  const leafSlots = Math.pow(2, maxGen);
  const topOffset = opts.showHeaders ? 156 : 122;
  const bottomPad = 68;
  const sidePad = 64;

  const contentH = leafSlots * leafCardH + (leafSlots - 1) * leafGap;
  const width = sidePad * 2 + cols * cardW + (cols - 1) * colGap;
  const height = topOffset + contentH + bottomPad;

  const rootPerson = tree.individuals.get(rootId);
  const title = opts.customTitle?.trim() || `Ancestors of ${chartDisplayName(rootPerson, opts)}`;
  const subtitle = `${maxGen + 1}-Generation Pedigree · ${tree.meta.treeName}`;

  // Build binary Ahnentafel map (1 = root, 2k = father, 2k+1 = mother)
  const nodes = new Map();
  nodes.set(1, rootPerson || null);
  for (let g = 0; g < maxGen; g++) {
    const start = Math.pow(2, g);
    const end = Math.pow(2, g + 1);
    for (let idx = start; idx < end; idx++) {
      const p = nodes.get(idx);
      if (p) {
        const { father, mother } = getParentPair(p, tree.families, tree.individuals);
        nodes.set(idx * 2, father || null);
        nodes.set(idx * 2 + 1, mother || null);
      } else {
        nodes.set(idx * 2, null);
        nodes.set(idx * 2 + 1, null);
      }
    }
  }

  // Highlight path from selected node back to root AND its direct parents + any traced kinship path!
  const highlightedSlots = new Set();
  if (opts.highlightPathIds && opts.highlightPathIds.size > 0) {
    for (const [slot, p] of nodes.entries()) {
      if (p && opts.highlightPathIds.has(p.id)) highlightedSlots.add(slot);
    }
  }
  if (opts.selectedId) {
    for (const [slot, p] of nodes.entries()) {
      if (p && p.id === opts.selectedId) {
        let cur = slot;
        while (cur >= 1) {
          highlightedSlots.add(cur);
          cur = Math.floor(cur / 2);
        }
        // Also highlight selected person's direct ancestors in view
        const queue = [slot];
        while (queue.length) {
          const s = queue.shift();
          if (nodes.get(s * 2)) { highlightedSlots.add(s * 2); queue.push(s * 2); }
          if (nodes.get(s * 2 + 1)) { highlightedSlots.add(s * 2 + 1); queue.push(s * 2 + 1); }
        }
      }
    }
  }

  const pos = new Map();
  const nodePositions = {};
  for (let g = maxGen; g >= 0; g--) {
    const start = Math.pow(2, g);
    const count = Math.pow(2, g);
    const x = sidePad + g * (cardW + colGap);
    const h = g === maxGen ? leafCardH : Math.min(86, Math.max(leafCardH, leafCardH * 1.2));

    for (let i = 0; i < count; i++) {
      const idx = start + i;
      let cy;
      if (g === maxGen) {
        cy = topOffset + i * (leafCardH + leafGap) + leafCardH / 2;
      } else {
        const fPos = pos.get(idx * 2);
        const mPos = pos.get(idx * 2 + 1);
        cy = (fPos.cy + mPos.cy) / 2;
      }
      const rect = { x, y: cy - h / 2, cy, w: cardW, h };
      pos.set(idx, rect);
      const person = nodes.get(idx);
      if (person && !nodePositions[person.id]) {
        nodePositions[person.id] = { x: x + cardW / 2, y: cy, w: cardW, h };
      }
    }
  }

  let body = '';
  if (opts.showHeaders) {
    for (let g = 0; g <= maxGen; g++) {
      const x = sidePad + g * (cardW + colGap);
      const label = generationLabel(g);
      body += `<g>
        <rect x="${x}" y="112" width="${cardW}" height="26" rx="13" fill="${theme.headerBg}" stroke="${theme.headerStroke}" stroke-width="1"/>
        <text x="${x + cardW / 2}" y="129" text-anchor="middle" class="poster-ui" font-size="10.5" font-weight="600" letter-spacing="0.4" fill="${theme.headerText}">${esc(label)}</text>
      </g>`;
    }
  }

  // Smooth curves or classic orthogonal connectors (active paths rendered on top!)
  const style = opts.lineStyle || 'curved';
  let baseLines = '';
  let activeLines = '';
  for (let g = 0; g < maxGen; g++) {
    const start = Math.pow(2, g);
    const end = Math.pow(2, g + 1);
    for (let idx = start; idx < end; idx++) {
      const childP = nodes.get(idx);
      const fP = nodes.get(idx * 2);
      const mP = nodes.get(idx * 2 + 1);
      if (!childP && !fP && !mP) continue;
      const cp = pos.get(idx);
      const fp = pos.get(idx * 2);
      const mp = pos.get(idx * 2 + 1);
      const x1 = cp.x + cp.w;
      const x2 = fp.x;

      if (fP) {
        const isAct = highlightedSlots.has(idx) && highlightedSlots.has(idx * 2);
        const path = `<path d="${connectorPath(x1, cp.cy, x2, fp.cy, style)}"/>`;
        if (isAct) activeLines += path;
        else baseLines += path;
      }
      if (mP) {
        const isAct = highlightedSlots.has(idx) && highlightedSlots.has(idx * 2 + 1);
        const path = `<path d="${connectorPath(x1, cp.cy, x2, mp.cy, style)}"/>`;
        if (isAct) activeLines += path;
        else baseLines += path;
      }
    }
  }

  const hasHighlight = highlightedSlots.size > 0;
  let petTethers = '';
  const extPetIds = new Set();
  const rootRect = pos.get(1);
  const rootPets = (opts.showPets !== false && !(opts.maskLiving && rootPerson?.isLiving) && maxGen <= 4 && Array.isArray(rootPerson?.pets))
    ? rootPerson.pets.slice(0, 2)
    : [];
  if (rootPets.length > 0 && rootPerson) extPetIds.add(rootPerson.id);
  const cardOpts = { ...opts, showSiblingPills: true, petTilesExternalIds: extPetIds };

  let cardsSvg = '<g>';
  for (let g = 0; g <= maxGen; g++) {
    const start = Math.pow(2, g);
    const end = Math.pow(2, g + 1);
    for (let idx = start; idx < end; idx++) {
      const person = nodes.get(idx);
      if (!person && g > 1) continue;
      if (!person && g > 0 && !nodes.get(Math.floor(idx / 2))) continue;
      const p = pos.get(idx);
      cardsSvg += renderPersonCard(
        person, p.x, p.y, p.w, p.h, cardOpts, theme,
        idx === 1,
        person?.id === opts.selectedId,
        highlightedSlots.has(idx)
      );
    }
  }
  if (rootPets.length > 0 && rootRect && rootPerson) {
    let py = rootRect.y + rootRect.h + 12;
    for (const pt of rootPets) {
      petTethers += `<path d="M ${(rootRect.x + 22).toFixed(1)} ${(rootRect.y + rootRect.h).toFixed(1)} V ${(py + 22).toFixed(1)} H ${(rootRect.x + 30).toFixed(1)}" stroke="${theme.accentGold}" stroke-dasharray="3 3" stroke-width="1.4"/>`;
      cardsSvg += renderPetCompanionTile(pt, rootPerson.id, rootRect.x + 28, py, Math.max(176, rootRect.w - 28), 44, theme);
      py += 50;
    }
  }
  cardsSvg += '</g>';

  const linesSvg = `<g fill="none" stroke="${theme.lineColor}" stroke-width="1.5" stroke-linecap="round" stroke-opacity="${hasHighlight ? '0.45' : '0.9'}">${baseLines}${petTethers}</g>`
    + (activeLines ? `<g fill="none" stroke="${theme.lineActive}" stroke-width="2.5" stroke-linecap="round">${activeLines}</g>` : '');

  const isShire = Boolean((birthYearOf(rootPerson) || 2000) < 1600);
  const legendSvg = opts.colorLens && opts.colorLens !== 'branch'
    ? renderLensLegendSvg(opts.colorLens, width / 2, height - 30, theme, isShire)
    : '';

  // Frame slightly to the right of root so Root + Parents + Grandparents fill the screen gracefully!
  const focusPoint = {
    x: Math.min(width / 2, rootRect.x + cardW * 1.45),
    y: rootRect.cy,
  };

  return {
    svg: `${svgHeader(width, height, theme, title, subtitle, Boolean(opts.posterFrame), 'horizontal')}${body}${linesSvg}${cardsSvg}${legendSvg}</svg>`,
    width,
    height,
    orientation: 'horizontal',
    focusPoint,
    nodePositions,
  };
}

/**
 * VIEW 1B: Vertical Top-to-Bottom Pedigree (Focus at top, generations flowing downward for natural vertical scrolling).
 */
function renderPedigreeVertical(tree, rootId, opts, theme) {
  const maxGen = Math.max(2, Math.min(6, opts.generations ?? 3));
  const rows = maxGen + 1;

  const cardW = maxGen <= 2 ? 232 : maxGen === 3 ? 212 : maxGen === 4 ? 186 : 162;
  const leafGap = maxGen <= 2 ? 22 : maxGen === 3 ? 14 : 10;
  const cardH = maxGen <= 3 ? 82 : 70;
  const rowGap = maxGen <= 3 ? 54 : 46;

  const leafSlots = Math.pow(2, maxGen);
  const headerGutter = opts.showHeaders ? 142 : 0;
  const sidePad = 48;
  const topOffset = 128;
  const bottomPad = 76;

  const contentW = leafSlots * cardW + (leafSlots - 1) * leafGap;
  const contentH = rows * cardH + (rows - 1) * rowGap;
  const leftStart = sidePad + headerGutter;
  const width = leftStart + contentW + sidePad;
  const height = topOffset + contentH + bottomPad;

  const rootPerson = tree.individuals.get(rootId);
  const title = opts.customTitle?.trim() || `Ancestors of ${chartDisplayName(rootPerson, opts)}`;
  const subtitle = `${maxGen + 1}-Generation Pedigree · ${tree.meta.treeName}`;

  // Build binary Ahnentafel map (1 = root, 2k = father, 2k+1 = mother)
  const nodes = new Map();
  nodes.set(1, rootPerson || null);
  for (let g = 0; g < maxGen; g++) {
    const start = Math.pow(2, g);
    const end = Math.pow(2, g + 1);
    for (let idx = start; idx < end; idx++) {
      const p = nodes.get(idx);
      if (p) {
        const { father, mother } = getParentPair(p, tree.families, tree.individuals);
        nodes.set(idx * 2, father || null);
        nodes.set(idx * 2 + 1, mother || null);
      } else {
        nodes.set(idx * 2, null);
        nodes.set(idx * 2 + 1, null);
      }
    }
  }

  const highlightedSlots = new Set();
  if (opts.highlightPathIds && opts.highlightPathIds.size > 0) {
    for (const [slot, p] of nodes.entries()) {
      if (p && opts.highlightPathIds.has(p.id)) highlightedSlots.add(slot);
    }
  }
  if (opts.selectedId) {
    for (const [slot, p] of nodes.entries()) {
      if (p && p.id === opts.selectedId) {
        let cur = slot;
        while (cur >= 1) {
          highlightedSlots.add(cur);
          cur = Math.floor(cur / 2);
        }
        const queue = [slot];
        while (queue.length) {
          const s = queue.shift();
          if (nodes.get(s * 2)) { highlightedSlots.add(s * 2); queue.push(s * 2); }
          if (nodes.get(s * 2 + 1)) { highlightedSlots.add(s * 2 + 1); queue.push(s * 2 + 1); }
        }
      }
    }
  }

  const pos = new Map();
  const nodePositions = {};
  for (let g = maxGen; g >= 0; g--) {
    const start = Math.pow(2, g);
    const count = Math.pow(2, g);
    const y = topOffset + g * (cardH + rowGap);
    const w = g === maxGen ? cardW : Math.min(246, Math.max(cardW, cardW + 16));

    for (let i = 0; i < count; i++) {
      const idx = start + i;
      let cx;
      if (g === maxGen) {
        cx = leftStart + i * (cardW + leafGap) + cardW / 2;
      } else {
        const fPos = pos.get(idx * 2);
        const mPos = pos.get(idx * 2 + 1);
        cx = (fPos.cx + mPos.cx) / 2;
      }
      const rect = { x: cx - w / 2, y, cx, cy: y + cardH / 2, w, h: cardH };
      pos.set(idx, rect);
      const person = nodes.get(idx);
      if (person && !nodePositions[person.id]) {
        nodePositions[person.id] = { x: cx, y: rect.cy, w, h: cardH };
      }
    }
  }

  let body = '';
  if (opts.showHeaders) {
    for (let g = 0; g <= maxGen; g++) {
      const start = Math.pow(2, g);
      const count = Math.pow(2, g);
      let rowMinX = Infinity;
      for (let i = 0; i < count; i++) {
        if (nodes.get(start + i)) {
          const r = pos.get(start + i);
          if (r && r.x < rowMinX) rowMinX = r.x;
        }
      }
      if (!Number.isFinite(rowMinX)) {
        const fallbackRect = pos.get(start);
        rowMinX = fallbackRect ? fallbackRect.x : 168;
      }
      const pillX = Math.max(28, rowMinX - 140);
      const y = topOffset + g * (cardH + rowGap) + cardH / 2 - 13;
      const label = generationLabel(g);
      body += `<g>
        <rect x="${pillX.toFixed(1)}" y="${y.toFixed(1)}" width="124" height="26" rx="13" fill="${theme.headerBg}" stroke="${theme.headerStroke}" stroke-width="1"/>
        <text x="${(pillX + 62).toFixed(1)}" y="${(y + 16.5).toFixed(1)}" text-anchor="middle" class="poster-ui" font-size="10" font-weight="600" letter-spacing="0.3" fill="${theme.headerText}">${esc(truncate(label, 18))}</text>
      </g>`;
    }
  }

  const style = opts.lineStyle || 'curved';
  let baseLines = '';
  let activeLines = '';
  for (let g = 0; g < maxGen; g++) {
    const start = Math.pow(2, g);
    const end = Math.pow(2, g + 1);
    for (let idx = start; idx < end; idx++) {
      const childP = nodes.get(idx);
      const fP = nodes.get(idx * 2);
      const mP = nodes.get(idx * 2 + 1);
      if (!childP && !fP && !mP) continue;
      const cp = pos.get(idx);
      const fp = pos.get(idx * 2);
      const mp = pos.get(idx * 2 + 1);
      const y1 = cp.y + cp.h;
      const y2 = fp.y;

      if (fP) {
        const isAct = highlightedSlots.has(idx) && highlightedSlots.has(idx * 2);
        const path = `<path d="${connectorPathVertical(cp.cx, y1, fp.cx, y2, style)}"/>`;
        if (isAct) activeLines += path;
        else baseLines += path;
      }
      if (mP) {
        const isAct = highlightedSlots.has(idx) && highlightedSlots.has(idx * 2 + 1);
        const path = `<path d="${connectorPathVertical(cp.cx, y1, mp.cx, y2, style)}"/>`;
        if (isAct) activeLines += path;
        else baseLines += path;
      }
    }
  }

  const hasHighlight = highlightedSlots.size > 0;
  let petTethers = '';
  const extPetIds = new Set();
  const rootRect = pos.get(1);
  const rootPets = (opts.showPets !== false && !(opts.maskLiving && rootPerson?.isLiving) && maxGen <= 4 && Array.isArray(rootPerson?.pets))
    ? rootPerson.pets.slice(0, 2)
    : [];
  if (rootPets.length > 0 && rootPerson) extPetIds.add(rootPerson.id);
  const cardOpts = { ...opts, showSiblingPills: true, petTilesExternalIds: extPetIds };

  let cardsSvg = '<g>';
  for (let g = 0; g <= maxGen; g++) {
    const start = Math.pow(2, g);
    const end = Math.pow(2, g + 1);
    for (let idx = start; idx < end; idx++) {
      const person = nodes.get(idx);
      if (!person && g > 1) continue;
      if (!person && g > 0 && !nodes.get(Math.floor(idx / 2))) continue;
      const p = pos.get(idx);
      cardsSvg += renderPersonCard(
        person, p.x, p.y, p.w, p.h, cardOpts, theme,
        idx === 1,
        person?.id === opts.selectedId,
        highlightedSlots.has(idx)
      );
    }
  }
  if (rootPets.length > 0 && rootRect && rootPerson) {
    // Row 0 has wide-open breathing room beside Focus Person — tether Companion Pet Tiles cleanly to the right!
    const tileW = 186;
    const tileH = rootPets.length === 1 ? 46 : 38;
    const gap = 6;
    const stackH = rootPets.length * tileH + (rootPets.length - 1) * gap;
    let py = rootRect.cy - stackH / 2;
    const px = rootRect.x + rootRect.w + 22;
    for (const pt of rootPets) {
      petTethers += `<path d="M ${(rootRect.x + rootRect.w).toFixed(1)} ${rootRect.cy.toFixed(1)} H ${(px - 10).toFixed(1)} V ${(py + tileH / 2).toFixed(1)} H ${px.toFixed(1)}" stroke="${theme.accentGold}" stroke-dasharray="3 3" stroke-width="1.4"/>`;
      cardsSvg += renderPetCompanionTile(pt, rootPerson.id, px, py, tileW, tileH, theme);
      py += tileH + gap;
    }
  }
  cardsSvg += '</g>';

  const linesSvg = `<g fill="none" stroke="${theme.lineColor}" stroke-width="1.5" stroke-linecap="round" stroke-opacity="${hasHighlight ? '0.45' : '0.9'}">${baseLines}${petTethers}</g>`
    + (activeLines ? `<g fill="none" stroke="${theme.lineActive}" stroke-width="2.5" stroke-linecap="round">${activeLines}</g>` : '');

  const isShire = Boolean((birthYearOf(rootPerson) || 2000) < 1600);
  const legendSvg = opts.colorLens && opts.colorLens !== 'branch'
    ? renderLensLegendSvg(opts.colorLens, width / 2, height - 30, theme, isShire)
    : '';

  // Frame below root so Focus Person + Parents + Grandparents fill the top comfortably for scrolling DOWN
  const focusPoint = {
    x: rootRect.cx,
    y: Math.min(height / 2, rootRect.y + (cardH + rowGap) * 1.15),
  };

  return {
    svg: `${svgHeader(width, height, theme, title, subtitle, Boolean(opts.posterFrame), 'vertical')}${body}${linesSvg}${cardsSvg}${legendSvg}</svg>`,
    width,
    height,
    orientation: 'vertical',
    focusPoint,
    nodePositions,
  };
}

/**
 * VIEW 2: Radial Fan Chart (180° / 240° / 360°) — fits 4 to 9 generations cleanly,
 * with upright circular portraits on Center Locket + Rings 1–4, Smart Color Lenses,
 * Outer Heritage Rim ticks, and optional Center Pet Companion Medallion!
 */
function renderFanChart(tree, rootId, opts, theme) {
  const maxGen = Math.max(3, Math.min(8, opts.generations ?? 4));
  const arcDeg = opts.fanAngle || 240;
  const activeLens = opts.colorLens && opts.colorLens !== 'branch' ? opts.colorLens : 'branch';

  const innerR = 82;
  const ringWidths = [];
  for (let g = 1; g <= maxGen; g++) {
    if (g === 1) ringWidths.push(96);
    else if (g === 2) ringWidths.push(92);
    else if (g === 3) ringWidths.push(88);
    else if (g === 4) ringWidths.push(86);
    else if (g === 5) ringWidths.push(98);
    else if (g === 6) ringWidths.push(112);
    else ringWidths.push(120);
  }
  const outerR = innerR + ringWidths.reduce((a, b) => a + b, 0);
  const rimPad = (opts.showFlags !== false || activeLens === 'heritage') ? 9 : 0;

  const margin = 80;
  const width = (outerR + rimPad) * 2 + margin * 2;
  const titleSpace = 115;
  const cx = width / 2;
  const cy = titleSpace + outerR + rimPad + 14;
  const lowerRad = Math.max(0, ((arcDeg - 180) / 2) * Math.PI / 180);
  const bottomReach = arcDeg <= 185 ? innerR + 36 : Math.max(innerR + 36, Math.sin(lowerRad) * (outerR + rimPad));
  const height = Math.round(cy + bottomReach + (activeLens !== 'branch' ? 92 : 72));

  const rootPerson = tree.individuals.get(rootId);
  const isShire = Boolean((birthYearOf(rootPerson) || 2000) < 1600);
  const title = opts.customTitle?.trim() || `Ancestors of ${chartDisplayName(rootPerson, opts)}`;
  const lensTag = activeLens === 'heritage' ? ' · Heritage Lens' : activeLens === 'gaps' ? ' · Research Gaps' : activeLens === 'stories' ? ' · Stories & Voices' : '';
  const subtitle = `${maxGen + 1}-Generation Radial Fan · ${arcDeg}° Layout${lensTag}`;

  const nodes = new Map();
  nodes.set(1, rootPerson || null);
  for (let g = 0; g < maxGen; g++) {
    const start = Math.pow(2, g);
    const end = Math.pow(2, g + 1);
    for (let idx = start; idx < end; idx++) {
      const p = nodes.get(idx);
      if (p) {
        const { father, mother } = getParentPair(p, tree.families, tree.individuals);
        nodes.set(idx * 2, father || null);
        nodes.set(idx * 2 + 1, mother || null);
      }
    }
  }

  const startDeg = -90 - arcDeg / 2;

  function polar(r, deg) {
    const rad = (deg * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  }

  function wedgePath(r0, r1, a0, a1) {
    const p1 = polar(r0, a0);
    const p2 = polar(r1, a0);
    const p3 = polar(r1, a1);
    const p4 = polar(r0, a1);
    const large = (a1 - a0) > 180 ? 1 : 0;
    return `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} L ${p2.x.toFixed(2)} ${p2.y.toFixed(2)} A ${r1} ${r1} 0 ${large} 1 ${p3.x.toFixed(2)} ${p3.y.toFixed(2)} L ${p4.x.toFixed(2)} ${p4.y.toFixed(2)} A ${r0} ${r0} 0 ${large} 0 ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} Z`;
  }

  const nodePositions = {};
  if (rootPerson) nodePositions[rootPerson.id] = { x: cx, y: cy, w: innerR * 2, h: innerR * 2 };

  let wedgesSvg = '<g>';
  let rCur = innerR;

  for (let g = 1; g <= maxGen; g++) {
    const r0 = rCur;
    const r1 = rCur + ringWidths[g - 1];
    rCur = r1;
    const count = Math.pow(2, g);
    const step = arcDeg / count;
    const startIdx = Math.pow(2, g);

    for (let i = 0; i < count; i++) {
      const idx = startIdx + i;
      const person = nodes.get(idx) || null;
      const a0 = startDeg + i * step;
      const a1 = a0 + step;
      const midA = (a0 + a1) / 2;

      const quad = Math.min(3, Math.floor((i / count) * 4));
      const lensInfo = person
        ? resolvePersonLens(person, activeLens, { theme, isDark: Boolean(theme.isDark), quadrant: quad, maskLiving: opts.maskLiving })
        : null;
      const baseFill = person ? lensInfo.fill : theme.fanEmpty;
      const isSel = person?.id === opts.selectedId;
      const onKinship = Boolean(person && opts.highlightPathIds && opts.highlightPathIds.has(person.id));
      const strokeCol = isSel ? theme.selectedStroke : (onKinship ? theme.accentGold : theme.cardStroke);
      const strokeW = isSel ? 2.8 : (onKinship ? 2.2 : 1);
      const tmInfo = person ? opts.timeMachineSnap?.byId?.get(person.id) : null;
      const sliceOpacity = !person
        ? 0.42
        : (tmInfo ? (tmInfo.status === 'alive' ? 1 : tmInfo.status === 'unborn' ? 0.28 : 0.56) : 1);

      const d = wedgePath(r0, r1, a0, a1);
      const clickAttr = person ? `class="fan-slice" data-person-id="${esc(person.id)}"` : '';
      wedgesSvg += `<g ${clickAttr} opacity="${sliceOpacity}"><path d="${d}" fill="${baseFill}" stroke="${strokeCol}" stroke-width="${strokeW}"/>`;

      // Outer Heritage Origin Rim Tick on the deepest known ancestor of every branch (gives posters a continuous archival heritage ring!)
      const isDeepestOnBranch = person && (g === maxGen || (!nodes.get(idx * 2) && !nodes.get(idx * 2 + 1)));
      if (isDeepestOnBranch && rimPad > 0) {
        const origin = getHeritageOrigin(person);
        if (origin && origin.key !== 'unknown') {
          const rimD = wedgePath(outerR + 2, outerR + 7.5, a0 + 0.15, a1 - 0.15);
          wedgesSvg += `<path class="fan-heritage-rim" d="${rimD}" fill="${origin.accent}" fill-opacity="0.88"><title>${esc(origin.label)}</title></path>`;
        }
      }

      if (person) {
        const masked = Boolean(opts.maskLiving && person.isLiving);
        const name = chartDisplayName(person, opts);
        const life = opts.showDates ? formatLifespan(person, opts.maskLiving) : '';
        const textFill = theme.fanTextOverride || theme.textPrimary;
        const subFill = theme.fanSubOverride || theme.textSecondary;
        const hasPhoto = !masked && Boolean(person.photoDataUrl);

        const rMid = (r0 + r1) / 2;
        const arcLen = (step * Math.PI / 180) * rMid;
        const radialMode = g >= 5 || arcLen < 68;
        const pos = polar(rMid, midA);
        if (!nodePositions[person.id]) nodePositions[person.id] = { x: pos.x, y: pos.y, w: 90, h: 40 };

        if (activeLens !== 'branch' && lensInfo?.detail) {
          wedgesSvg += `<title>${esc(name)} — ${esc(lensInfo.bucketLabel)} (${esc(lensInfo.detail)})</title>`;
        }

        if (!radialMode) {
          // Upright circular portraits on Rings 1–4! (Ring 4 shows portrait only when a real photo exists)
          const showWedgePhoto = hasPhoto && (g <= 3 || (g === 4 && arcLen >= 80));
          const avR = g === 1 ? 17.5 : g === 2 ? 14.5 : g === 3 ? 11.5 : 9.5;

          let rot = midA + 90;
          const normRot = ((rot % 360) + 360) % 360;
          if (normRot > 90 && normRot < 270) rot += 180;

          if (showWedgePhoto) {
            // Position upright portrait toward inner third & name/dates cleanly on outer two-thirds (zero overlap!)
            const rAv = r0 + avR + (g <= 2 ? 10 : 7);
            const rTxt = r0 + (r1 - r0) * (g <= 2 ? 0.69 : 0.72);
            const avPos = polar(rAv, midA);
            const txtPos = polar(rTxt, midA);
            const cid = `fanav_${++avatarClipSeq}`;
            wedgesSvg += `<defs><clipPath id="${cid}"><circle cx="${avPos.x.toFixed(1)}" cy="${avPos.y.toFixed(1)}" r="${avR}"/></clipPath></defs>
              <g class="fan-portrait-medallion">
                <image href="${esc(person.photoDataUrl)}" x="${(avPos.x - avR).toFixed(1)}" y="${(avPos.y - avR).toFixed(1)}" width="${avR * 2}" height="${avR * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${cid})"/>
                <circle cx="${avPos.x.toFixed(1)}" cy="${avPos.y.toFixed(1)}" r="${avR}" fill="none" stroke="${theme.accentGold}" stroke-width="1.5"/>
              </g>`;

            const fSize = g === 1 ? 13 : g === 2 ? 11.5 : g === 3 ? 10.2 : 8.9;
            const textArcLen = Math.max(24, (step * Math.PI / 180) * rTxt - 12);
            const maxCh = Math.max(8, Math.floor(textArcLen / (fSize * 0.63)));
            const lifeFont = Math.max(7.8, fSize - 2);
            const maxLifeCh = Math.max(8, Math.floor(textArcLen / (lifeFont * 0.58)));
            wedgesSvg += `<g transform="translate(${txtPos.x.toFixed(1)}, ${txtPos.y.toFixed(1)}) rotate(${rot.toFixed(1)})">
              <text x="0" y="${life ? -2.5 : 3.5}" text-anchor="middle" class="poster-ui" font-size="${fSize}" font-weight="700" fill="${textFill}">${esc(truncate(name, maxCh))}</text>
              ${life ? `<text x="0" y="9.8" text-anchor="middle" class="poster-ui" font-size="${lifeFont}" fill="${subFill}">${esc(truncate(life, maxLifeCh))}</text>` : ''}
            </g>`;
          } else {
            const fSize = g === 1 ? 14 : g === 2 ? 12.2 : g === 3 ? 10.8 : 9.6;
            const usableArc = Math.max(28, arcLen - 12);
            const maxCh = Math.max(8, Math.floor(usableArc / (fSize * 0.62)));
            const lifeFont = Math.max(8.2, fSize - 2);
            const maxLifeCh = Math.max(8, Math.floor(usableArc / (lifeFont * 0.58)));
            wedgesSvg += `<g transform="translate(${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}) rotate(${rot.toFixed(1)})">
              <text x="0" y="${life ? -3 : 4}" text-anchor="middle" class="poster-ui" font-size="${fSize}" font-weight="700" fill="${textFill}">${esc(truncate(name, maxCh))}</text>
              ${life ? `<text x="0" y="11" text-anchor="middle" class="poster-ui" font-size="${lifeFont}" fill="${subFill}">${esc(truncate(life, maxLifeCh))}</text>` : ''}
            </g>`;
          }
        } else {
          let rot = midA;
          const norm = ((rot % 360) + 360) % 360;
          if (norm > 90 && norm < 270) rot += 180;

          const fSize = g <= 5 ? 9.6 : g === 6 ? 8.1 : g === 7 ? 6.7 : 5.5;
          const maxCh = Math.max(10, Math.floor((r1 - r0 - 12) / (fSize * 0.58)));
          const compactLife = life ? life.replace(/\s+/g, '') : '';
          const lifeSuffix = g <= 6 && compactLife ? ` (${compactLife})` : '';
          const label = lifeSuffix && maxCh > lifeSuffix.length + 5
            ? `${truncate(name, maxCh - lifeSuffix.length)}${lifeSuffix}`
            : truncate(name, maxCh);
          wedgesSvg += `<g transform="translate(${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}) rotate(${rot.toFixed(1)})">
            <text x="0" y="${fSize * 0.34}" text-anchor="middle" class="poster-ui" font-size="${fSize}" font-weight="600" fill="${textFill}">${esc(label)}</text>
          </g>`;
        }
      }

      wedgesSvg += '</g>';
    }
  }

  // Center Root Locket Medallion (with upright circular portrait when available!)
  const rootMasked = Boolean(opts.maskLiving && rootPerson?.isLiving);
  const rootHasPhoto = !rootMasked && Boolean(rootPerson?.photoDataUrl);
  const rootName = chartDisplayName(rootPerson, opts);
  const rootLife = opts.showDates ? formatLifespan(rootPerson, opts.maskLiving) : '';
  const nameWords = rootName.split(' ');
  const line1 = nameWords.length > 2 ? nameWords.slice(0, 2).join(' ') : (nameWords[0] || rootName);
  const line2 = nameWords.length > 2 ? nameWords.slice(2).join(' ') : (nameWords[1] || '');

  let centerInner = '';
  if (rootHasPhoto) {
    const locketR = 29;
    const locketCy = cy - 22;
    const cid = `fanroot_${++avatarClipSeq}`;
    centerInner = `
      <defs><clipPath id="${cid}"><circle cx="${cx}" cy="${locketCy}" r="${locketR}"/></clipPath></defs>
      <g class="fan-portrait-medallion">
        <image href="${esc(rootPerson.photoDataUrl)}" x="${cx - locketR}" y="${locketCy - locketR}" width="${locketR * 2}" height="${locketR * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${cid})"/>
        <circle cx="${cx}" cy="${locketCy}" r="${locketR}" fill="none" stroke="${theme.accentGold}" stroke-width="2.2"/>
      </g>
      <text x="${cx}" y="${cy + 22}" text-anchor="middle" class="poster-title" font-size="13.2" font-weight="700" fill="${theme.fanRootText}">${esc(truncate(rootName, 17))}</text>
      ${rootLife ? `<text x="${cx}" y="${cy + 36}" text-anchor="middle" class="poster-ui" font-size="9.5" fill="${theme.fanRootText}" fill-opacity="0.84">${esc(rootLife)}</text>` : ''}`;
  } else {
    centerInner = `
      <text x="${cx}" y="${cy - (line2 ? 7 : 0)}" text-anchor="middle" class="poster-title" font-size="14.5" font-weight="700" fill="${theme.fanRootText}">${esc(truncate(line1, 16))}</text>
      ${line2 ? `<text x="${cx}" y="${cy + 10}" text-anchor="middle" class="poster-title" font-size="14.5" font-weight="700" fill="${theme.fanRootText}">${esc(truncate(line2, 16))}</text>` : ''}
      ${rootLife ? `<text x="${cx}" y="${cy + 27}" text-anchor="middle" class="poster-ui" font-size="9.8" fill="${theme.fanRootText}" fill-opacity="0.82">${esc(rootLife)}</text>` : ''}`;
  }

  wedgesSvg += `<g class="fan-slice" data-person-id="${esc(rootPerson?.id || '')}" filter="url(#cardShadow)">
    <circle cx="${cx}" cy="${cy}" r="${innerR - 3}" fill="${theme.fanRootBg}" stroke="${theme.accentGold}" stroke-width="2.6"/>
    ${centerInner}
  </g>`;

  // Optional Center Pet Companion Medallion tucked gracefully on the bottom rim of the center locket
  if (opts.showPets !== false && !rootMasked && rootPerson?.pets?.length > 0) {
    const firstPet = rootPerson.pets[0];
    const isFull360 = arcDeg >= 340;
    const pr = isFull360 ? 13.5 : 16;
    const pcx = isFull360 ? cx + innerR * 0.56 : cx;
    const pcy = isFull360 ? cy + innerR * 0.56 : cy + innerR - 2;
    const petImg = firstPet.photoDataUrl || (firstPet.photoUrl && !/\/api\/vaults\//.test(firstPet.photoUrl) ? firstPet.photoUrl : '');
    let pAv = `<text x="${pcx.toFixed(1)}" y="${(pcy + 4.5).toFixed(1)}" text-anchor="middle" font-size="12">🐾</text>`;
    if (petImg) {
      const pid = `fanpet_${++avatarClipSeq}`;
      pAv += `<defs><clipPath id="${pid}"><circle cx="${pcx.toFixed(1)}" cy="${pcy.toFixed(1)}" r="${(pr - 1.5).toFixed(1)}"/></clipPath></defs>
        <image href="${esc(petImg)}" x="${(pcx - pr + 1.5).toFixed(1)}" y="${(pcy - pr + 1.5).toFixed(1)}" width="${((pr - 1.5) * 2).toFixed(1)}" height="${((pr - 1.5) * 2).toFixed(1)}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${pid})"/>`;
    }
    wedgesSvg += `<g class="pet-tree-node" data-pet-id="${esc(firstPet.id || firstPet.name || '')}" data-pet-owner="${esc(rootPerson.id)}" style="cursor:pointer" filter="url(#cardShadow)">
      <title>🐾 ${esc(firstPet.name || 'Pet')}${firstPet.species ? ` (${esc(firstPet.species)})` : ''}</title>
      <circle cx="${pcx.toFixed(1)}" cy="${pcy.toFixed(1)}" r="${pr}" fill="${theme.cardBg}" stroke="${theme.accentGold}" stroke-width="1.8"/>
      ${pAv}
    </g>`;
  }

  if (activeLens !== 'branch') {
    wedgesSvg += renderLensLegendSvg(activeLens, cx, height - 34, theme, isShire, width);
  }

  wedgesSvg += '</g>';

  return {
    svg: `${svgHeader(width, height, theme, title, subtitle, Boolean(opts.posterFrame))}${wedgesSvg}</svg>`,
    width,
    height,
    focusPoint: { x: cx, y: height / 2 },
    nodePositions,
    preferFit: true,
  };
}

/**
 * Helper to recursively build a laid-out descendant tree (optionally including blended-family step-children
 * brought in via a spouse's prior/other union, along with their full descendant branches).
 */
function buildDescendantLayout(tree, personId, maxDepth, depth = 0, seen = new Set(), { includeStepChildren = true } = {}) {
  if (!personId || seen.has(personId) || depth > maxDepth) return null;
  const nextSeen = new Set(seen);
  nextSeen.add(personId);
  const person = tree.individuals.get(personId);
  if (!person) return null;

  const groups = getSpousesAndChildren(person, tree.families, tree.individuals);
  const spouses = groups.map(g => g.spouse).filter(Boolean);
  const children = [];
  const childSeen = new Set();
  if (depth < maxDepth) {
    for (const g of groups) {
      for (const ch of g.children) {
        if (childSeen.has(ch.id)) continue;
        childSeen.add(ch.id);
        const sub = buildDescendantLayout(tree, ch.id, maxDepth, depth + 1, nextSeen, { includeStepChildren });
        if (sub) children.push(sub);
      }
    }
    if (includeStepChildren) {
      const stepKids = getStepChildrenForPerson(person, tree.families, tree.individuals);
      for (const { child, viaSpouse } of stepKids) {
        if (childSeen.has(child.id) || nextSeen.has(child.id)) continue;
        childSeen.add(child.id);
        const sub = buildDescendantLayout(tree, child.id, maxDepth, depth + 1, nextSeen, { includeStepChildren });
        if (sub) {
          sub.isStepChild = true;
          sub.viaSpouseId = viaSpouse?.id || null;
          sub.viaSpouse = viaSpouse || null;
          children.push(sub);
        }
      }
    }
  }
  return { person, spouses, children, depth, isStepChild: false, viaSpouseId: null, viaSpouse: null };
}

function collectDescendantStepBadges(node, opts, map = new Map()) {
  if (!node) return map;
  if (node.isStepChild && node.person?.id) {
    map.set(node.person.id, {
      label: 'Step',
      via: node.viaSpouse ? chartDisplayName(node.viaSpouse, opts) : '',
    });
  }
  for (const ch of node.children || []) collectDescendantStepBadges(ch, opts, map);
  return map;
}

function collectNodeHouseholdPets(node, opts) {
  if (!node || opts.showPets === false) return [];
  const seen = new Set();
  const out = [];
  for (const owner of [node.person, ...(node.spouses || [])]) {
    if (!owner || (opts.maskLiving && owner.isLiving) || !Array.isArray(owner.pets)) continue;
    for (const pt of owner.pets) {
      const key = `${(pt.id || pt.name || '').toLowerCase()}`;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({ pet: pt, ownerId: owner.id });
      if (out.length >= 2) return out;
    }
  }
  return out;
}

/**
 * VIEW 3: Descendant Tree (flows left-to-right from any selected ancestor through spouses, step-children, pets & descendants)
 */
function renderDescendants(tree, rootId, opts, theme) {
  if (opts.orientation === 'vertical') {
    return renderDescendantsVertical(tree, rootId, opts, theme);
  }
  const maxDepth = Math.max(1, Math.min(6, opts.generations ?? 3));
  const includeStepChildren = opts.showStepChildren !== false;
  const rootNode = buildDescendantLayout(tree, rootId, maxDepth, 0, new Set(), { includeStepChildren });
  const rootPerson = tree.individuals.get(rootId);
  const stepBadgeById = collectDescendantStepBadges(rootNode, opts);

  const cardW = 248;
  const cardH = 76;
  const spouseH = 52;
  const spouseGap = 8;
  const petH = 42;
  const petGap = 6;
  const colGap = 64;
  const rowGap = 20;
  const style = opts.lineStyle || 'curved';
  const extPetIds = new Set();

  function unitHeight(node) {
    node.pets = collectNodeHouseholdPets(node, opts);
    if (node.pets.length > 0) {
      extPetIds.add(node.person.id);
      for (const sp of node.spouses) extPetIds.add(sp.id);
    }
    const selfH = cardH
      + (node.spouses.length > 0 ? node.spouses.length * (spouseH + spouseGap) : 0)
      + (node.pets.length > 0 ? node.pets.length * (petH + petGap) : 0);
    node.selfH = selfH;
    if (node.children.length === 0) {
      node.subH = selfH;
      return selfH;
    }
    const chTotal = node.children.reduce((acc, c) => acc + unitHeight(c), 0) + (node.children.length - 1) * rowGap;
    node.subH = Math.max(selfH, chTotal);
    return node.subH;
  }

  let maxD = 0;
  function findMaxDepth(node) {
    if (!node) return;
    maxD = Math.max(maxD, node.depth);
    node.children.forEach(findMaxDepth);
  }

  const totalH = rootNode ? unitHeight(rootNode) : 200;
  findMaxDepth(rootNode);

  const sidePad = 64;
  const topOffset = 128;
  const width = Math.max(820, sidePad * 2 + (maxD + 1) * cardW + maxD * colGap);
  const height = Math.max(500, topOffset + totalH + (opts.colorLens && opts.colorLens !== 'branch' ? 92 : 72));
  const cardOpts = { ...opts, petTilesExternalIds: extPetIds, stepBadgeById };

  let linesSvg = `<g fill="none" stroke="${theme.lineColor}" stroke-width="1.5" stroke-linecap="round">`;
  let cardsSvg = '<g>';
  const nodePositions = {};
  let rootCy = topOffset + totalH / 2;

  function drawNode(node, topY) {
    const x = sidePad + node.depth * (cardW + colGap);
    const selfH = node.selfH || (cardH + node.spouses.length * (spouseH + spouseGap));
    const y = topY + (node.subH - selfH) / 2;
    const cy = y + cardH / 2;
    if (node.depth === 0) rootCy = cy;

    cardsSvg += renderPersonCard(node.person, x, y, cardW, cardH, cardOpts, theme, node.depth === 0, node.person.id === opts.selectedId);
    if (!nodePositions[node.person.id]) nodePositions[node.person.id] = { x: x + cardW / 2, y: cy, w: cardW, h: cardH };

    let sy = y + cardH + spouseGap;
    let tetherTopY = y + cardH;
    const spouseCenterY = new Map();
    for (const sp of node.spouses) {
      linesSvg += `<path d="M ${x + 20} ${tetherTopY} V ${sy + spouseH / 2} H ${x + 26}" stroke-dasharray="3 3" stroke-opacity="0.75"/>`;
      cardsSvg += renderPersonCard(sp, x + 22, sy, cardW - 22, spouseH, cardOpts, theme, false, sp.id === opts.selectedId);
      spouseCenterY.set(sp.id, sy + spouseH / 2);
      if (!nodePositions[sp.id]) nodePositions[sp.id] = { x: x + 22 + (cardW - 22) / 2, y: sy + spouseH / 2, w: cardW - 22, h: spouseH };
      tetherTopY = sy + spouseH;
      sy += spouseH + spouseGap;
    }

    for (const { pet, ownerId } of node.pets || []) {
      linesSvg += `<path d="M ${x + 20} ${tetherTopY} V ${sy + petH / 2} H ${x + 26}" stroke="${theme.accentGold}" stroke-dasharray="3 3" stroke-width="1.35"/>`;
      cardsSvg += renderPetCompanionTile(pet, ownerId, x + 22, sy, cardW - 22, petH, theme);
      tetherTopY = sy + petH;
      sy += petH + petGap;
    }

    if (node.children.length > 0) {
      const chTotal = node.children.reduce((acc, c) => acc + c.subH, 0) + (node.children.length - 1) * rowGap;
      let curTop = topY + (node.subH - chTotal) / 2;
      for (const ch of node.children) {
        const childCy = drawNode(ch, curTop);
        if (ch.isStepChild) {
          const originY = (ch.viaSpouseId && spouseCenterY.has(ch.viaSpouseId)) ? spouseCenterY.get(ch.viaSpouseId) : cy;
          const viaLbl = ch.viaSpouse ? ` via ${chartDisplayName(ch.viaSpouse, opts)}` : '';
          linesSvg += `<path d="${connectorPath(x + cardW, originY, x + cardW + colGap, childCy, style)}" stroke="${theme.accentGold}" stroke-dasharray="5 3.5" stroke-width="1.65" data-step-connector="1"><title>Step-child${esc(viaLbl)}</title></path>`;
        } else {
          linesSvg += `<path d="${connectorPath(x + cardW, cy, x + cardW + colGap, childCy, style)}"/>`;
        }
        curTop += ch.subH + rowGap;
      }
    }
    return cy;
  }

  if (rootNode) drawNode(rootNode, topOffset);
  linesSvg += '</g>';
  cardsSvg += '</g>';

  const isShire = Boolean((birthYearOf(rootPerson) || 2000) < 1600);
  const legendSvg = opts.colorLens && opts.colorLens !== 'branch'
    ? renderLensLegendSvg(opts.colorLens, width / 2, height - 30, theme, isShire)
    : '';

  const title = opts.customTitle?.trim() || `Descendants of ${chartDisplayName(rootPerson, opts)}`;
  const subtitle = `Up to ${maxDepth + 1} Generations Forward${stepBadgeById.size > 0 ? ' · Dashed gold lines indicate step-children & blended branches' : ''} · ${tree.meta.treeName}`;

  return {
    svg: `${svgHeader(width, height, theme, title, subtitle, Boolean(opts.posterFrame), 'horizontal')}${linesSvg}${cardsSvg}${legendSvg}</svg>`,
    width,
    height,
    orientation: 'horizontal',
    focusPoint: { x: Math.min(width / 2, sidePad + cardW * 1.3), y: rootCy },
    nodePositions,
  };
}

/**
 * VIEW 3B: Vertical Top-to-Bottom Descendant Tree (scrolls naturally downward through children, step-children, pets & grandchildren).
 */
function renderDescendantsVertical(tree, rootId, opts, theme) {
  const maxDepth = Math.max(1, Math.min(6, opts.generations ?? 3));
  const includeStepChildren = opts.showStepChildren !== false;
  const rootNode = buildDescendantLayout(tree, rootId, maxDepth, 0, new Set(), { includeStepChildren });
  const rootPerson = tree.individuals.get(rootId);
  const stepBadgeById = collectDescendantStepBadges(rootNode, opts);

  const cardW = 224;
  const cardH = 76;
  const spouseH = 50;
  const spouseGap = 6;
  const petH = 42;
  const petGap = 6;
  const colGap = 22;
  const rowGap = 56;
  const style = opts.lineStyle || 'curved';
  const extPetIds = new Set();

  // Compute each depth row's maximum couple+pet stack height so rows stay aligned cleanly with zero vertical collision
  const depthBlockH = new Map();
  function measure(node) {
    if (!node) return 0;
    node.pets = collectNodeHouseholdPets(node, opts);
    if (node.pets.length > 0) {
      extPetIds.add(node.person.id);
      for (const sp of node.spouses) extPetIds.add(sp.id);
    }
    const selfH = cardH
      + node.spouses.length * (spouseH + spouseGap)
      + node.pets.length * (petH + petGap);
    node.selfH = selfH;
    depthBlockH.set(node.depth, Math.max(depthBlockH.get(node.depth) || cardH, selfH));
    if (node.children.length === 0) {
      node.subW = cardW;
      return cardW;
    }
    const chW = node.children.reduce((acc, c) => acc + measure(c), 0) + (node.children.length - 1) * colGap;
    node.subW = Math.max(cardW, chW);
    return node.subW;
  }

  const totalW = rootNode ? measure(rootNode) : cardW;
  const maxD = depthBlockH.size > 0 ? Math.max(...depthBlockH.keys()) : 0;

  const sidePad = 64;
  const topOffset = 128;
  const rowY = new Map();
  let curRowY = topOffset;
  for (let d = 0; d <= maxD; d++) {
    rowY.set(d, curRowY);
    curRowY += (depthBlockH.get(d) || cardH) + rowGap;
  }

  const width = Math.max(820, sidePad * 2 + totalW);
  const height = Math.max(500, curRowY - rowGap + (opts.colorLens && opts.colorLens !== 'branch' ? 96 : 76));
  const cardOpts = { ...opts, petTilesExternalIds: extPetIds, stepBadgeById };

  let linesSvg = `<g fill="none" stroke="${theme.lineColor}" stroke-width="1.5" stroke-linecap="round">`;
  let cardsSvg = '<g>';
  const nodePositions = {};
  let rootCx = width / 2;

  function drawNode(node, leftX) {
    const y = rowY.get(node.depth) ?? topOffset;
    const cx = leftX + node.subW / 2;
    const x = cx - cardW / 2;
    if (node.depth === 0) rootCx = cx;

    cardsSvg += renderPersonCard(node.person, x, y, cardW, cardH, cardOpts, theme, node.depth === 0, node.person.id === opts.selectedId);
    if (!nodePositions[node.person.id]) nodePositions[node.person.id] = { x: cx, y: y + cardH / 2, w: cardW, h: cardH };

    let sy = y + cardH + spouseGap;
    let bottomAnchorY = y + cardH;
    for (const sp of node.spouses) {
      linesSvg += `<path d="M ${x + 18} ${bottomAnchorY} V ${sy + spouseH / 2} H ${x + 24}" stroke-dasharray="3 3" stroke-opacity="0.75"/>`;
      cardsSvg += renderPersonCard(sp, x + 20, sy, cardW - 20, spouseH, cardOpts, theme, false, sp.id === opts.selectedId);
      if (!nodePositions[sp.id]) nodePositions[sp.id] = { x: x + 20 + (cardW - 20) / 2, y: sy + spouseH / 2, w: cardW - 20, h: spouseH };
      bottomAnchorY = sy + spouseH;
      sy += spouseH + spouseGap;
    }

    for (const { pet, ownerId } of node.pets || []) {
      linesSvg += `<path d="M ${x + 18} ${bottomAnchorY} V ${sy + petH / 2} H ${x + 24}" stroke="${theme.accentGold}" stroke-dasharray="3 3" stroke-width="1.35"/>`;
      cardsSvg += renderPetCompanionTile(pet, ownerId, x + 20, sy, cardW - 20, petH, theme);
      bottomAnchorY = sy + petH;
      sy += petH + petGap;
    }

    if (node.children.length > 0) {
      const chTotalW = node.children.reduce((acc, c) => acc + c.subW, 0) + (node.children.length - 1) * colGap;
      let curLeft = leftX + (node.subW - chTotalW) / 2;
      const childTopY = rowY.get(node.depth + 1) ?? (y + cardH + rowGap);
      for (const ch of node.children) {
        const childCx = drawNode(ch, curLeft);
        if (ch.isStepChild) {
          const viaLbl = ch.viaSpouse ? ` via ${chartDisplayName(ch.viaSpouse, opts)}` : '';
          linesSvg += `<path d="${connectorPathVertical(cx, bottomAnchorY, childCx, childTopY, style)}" stroke="${theme.accentGold}" stroke-dasharray="5 3.5" stroke-width="1.65" data-step-connector="1"><title>Step-child${esc(viaLbl)}</title></path>`;
        } else {
          linesSvg += `<path d="${connectorPathVertical(cx, bottomAnchorY, childCx, childTopY, style)}"/>`;
        }
        curLeft += ch.subW + colGap;
      }
    }
    return cx;
  }

  if (rootNode) drawNode(rootNode, (width - totalW) / 2);
  linesSvg += '</g>';
  cardsSvg += '</g>';

  const isShire = Boolean((birthYearOf(rootPerson) || 2000) < 1600);
  const legendSvg = opts.colorLens && opts.colorLens !== 'branch'
    ? renderLensLegendSvg(opts.colorLens, width / 2, height - 30, theme, isShire)
    : '';

  const title = opts.customTitle?.trim() || `Descendants of ${chartDisplayName(rootPerson, opts)}`;
  const subtitle = `Up to ${maxDepth + 1} Generations Forward${stepBadgeById.size > 0 ? ' · Dashed gold lines indicate step-children & blended branches' : ''} · ${tree.meta.treeName}`;

  return {
    svg: `${svgHeader(width, height, theme, title, subtitle, Boolean(opts.posterFrame), 'vertical')}${linesSvg}${cardsSvg}${legendSvg}</svg>`,
    width,
    height,
    orientation: 'vertical',
    focusPoint: { x: rootCx, y: Math.min(height / 2, topOffset + (cardH + rowGap) * 1.1) },
    nodePositions,
  };
}

/**
 * VIEW 4: Hourglass View — Ancestors LEFT + Focus Person & Spouse(s) CENTER + Descendants RIGHT!
 */
function renderHourglass(tree, rootId, opts, theme) {
  if (opts.orientation === 'vertical') {
    return renderHourglassVertical(tree, rootId, opts, theme);
  }
  const halfGen = Math.max(2, Math.min(4, opts.generations ?? 2));
  const rootPerson = tree.individuals.get(rootId);

  const cardW = 240;
  const cardH = 74;
  const spouseH = 50;
  const colGap = 56;
  const rowGap = 16;
  const style = opts.lineStyle || 'curved';

  function buildAnc(person, depth) {
    if (!person || depth > halfGen) return null;
    const { father, mother } = getParentPair(person, tree.families, tree.individuals);
    const parents = [];
    if (depth < halfGen) {
      if (father) parents.push(buildAnc(father, depth + 1));
      if (mother) parents.push(buildAnc(mother, depth + 1));
    }
    return { person, parents, depth };
  }

  function ancHeight(node) {
    if (!node) return 0;
    if (node.parents.length === 0) { node.subH = cardH; return cardH; }
    const s = node.parents.reduce((a, p) => a + ancHeight(p), 0) + (node.parents.length - 1) * rowGap;
    node.subH = Math.max(cardH, s);
    return node.subH;
  }

  function ancMaxDepth(node) {
    if (!node) return 0;
    return node.parents.length ? Math.max(...node.parents.map(ancMaxDepth)) : node.depth;
  }

  const ancRoot = buildAnc(rootPerson, 0);
  const includeStepChildren = opts.showStepChildren !== false;
  const descRoot = buildDescendantLayout(tree, rootId, halfGen, 0, new Set(), { includeStepChildren });
  const stepBadgeById = collectDescendantStepBadges(descRoot, opts);
  const cardOpts = { ...opts, stepBadgeById };

  function descHeight(node) {
    if (!node) return 0;
    const selfH = cardH + node.spouses.length * (spouseH + 8);
    if (node.children.length === 0) { node.subH = selfH; return selfH; }
    const s = node.children.reduce((a, c) => a + descHeight(c), 0) + (node.children.length - 1) * rowGap;
    node.subH = Math.max(selfH, s);
    return node.subH;
  }

  function descMaxDepth(node) {
    if (!node) return 0;
    return node.children.length ? Math.max(...node.children.map(descMaxDepth)) : node.depth;
  }

  const leftH = ancRoot ? ancHeight(ancRoot) : cardH;
  const rightH = descRoot ? descHeight(descRoot) : cardH;
  const leftCols = ancRoot ? ancMaxDepth(ancRoot) : 0;
  const rightCols = descRoot ? descMaxDepth(descRoot) : 0;

  const sidePad = 64;
  const topOffset = 148;
  const totalCols = leftCols + 1 + rightCols;
  const width = Math.max(920, sidePad * 2 + totalCols * cardW + Math.max(0, totalCols - 1) * colGap);
  const rootClusterH = cardH + (descRoot?.spouses?.length || 0) * (spouseH + 10);
  const bodyH = Math.max(leftH, rightH, rootClusterH * 2, 280);
  const hasLens = Boolean(opts.colorLens && opts.colorLens !== 'branch');
  const height = topOffset + bodyH + (hasLens ? 104 : 76);

  const centerColX = sidePad + leftCols * (cardW + colGap);
  const centerY = topOffset + bodyH / 2;

  let headerBadges = '';
  if (leftCols > 0) {
    headerBadges += `<text x="${sidePad + (leftCols * (cardW + colGap)) / 2 - colGap / 2}" y="124" text-anchor="middle" class="poster-ui" font-size="11" font-weight="600" fill="${theme.textMuted}" letter-spacing="1.2">← ANCESTORS</text>`;
  }
  headerBadges += `<text x="${centerColX + cardW / 2}" y="124" text-anchor="middle" class="poster-ui" font-size="11" font-weight="700" fill="${theme.accentGold}" letter-spacing="1.2">FOCUS</text>`;
  if (rightCols > 0) {
    headerBadges += `<text x="${centerColX + cardW + colGap + (rightCols * (cardW + colGap)) / 2 - colGap / 2}" y="124" text-anchor="middle" class="poster-ui" font-size="11" font-weight="600" fill="${theme.textMuted}" letter-spacing="1.2">DESCENDANTS →</text>`;
  }

  let linesSvg = `<g fill="none" stroke="${theme.lineColor}" stroke-width="1.5" stroke-linecap="round">`;
  let cardsSvg = '<g>';
  const nodePositions = {};

  const rootY = centerY - cardH / 2;
  cardsSvg += renderPersonCard(rootPerson, centerColX, rootY, cardW, cardH, cardOpts, theme, true, rootPerson?.id === opts.selectedId);
  if (rootPerson) nodePositions[rootPerson.id] = { x: centerColX + cardW / 2, y: centerY, w: cardW, h: cardH };

  const rootSpouseCenterY = new Map();
  if (descRoot?.spouses?.length) {
    let sy = rootY + cardH + 10;
    for (const sp of descRoot.spouses) {
      linesSvg += `<path d="M ${centerColX + 18} ${rootY + cardH} V ${sy + spouseH / 2} H ${centerColX + 24}" stroke-dasharray="3 3" stroke-opacity="0.75"/>`;
      cardsSvg += renderPersonCard(sp, centerColX + 20, sy, cardW - 20, spouseH, cardOpts, theme, false, sp.id === opts.selectedId);
      rootSpouseCenterY.set(sp.id, sy + spouseH / 2);
      if (!nodePositions[sp.id]) nodePositions[sp.id] = { x: centerColX + 20 + (cardW - 20) / 2, y: sy + spouseH / 2, w: cardW - 20, h: spouseH };
      sy += spouseH + 10;
    }
  }

  function drawAncBranch(node, topY) {
    const x = centerColX - node.depth * (cardW + colGap);
    const cy = topY + node.subH / 2;
    if (node.depth > 0) {
      cardsSvg += renderPersonCard(node.person, x, cy - cardH / 2, cardW, cardH, cardOpts, theme, false, node.person.id === opts.selectedId);
      if (!nodePositions[node.person.id]) nodePositions[node.person.id] = { x: x + cardW / 2, y: cy, w: cardW, h: cardH };
    }
    if (node.parents.length > 0) {
      const pTotal = node.parents.reduce((a, p) => a + p.subH, 0) + (node.parents.length - 1) * rowGap;
      let curT = cy - pTotal / 2;
      const startY = node.depth === 0 ? centerY : cy;
      for (const par of node.parents) {
        const pCy = drawAncBranch(par, curT);
        linesSvg += `<path d="${connectorPath(x, startY, x - colGap, pCy, style)}"/>`;
        curT += par.subH + rowGap;
      }
    }
    return cy;
  }

  if (ancRoot) drawAncBranch(ancRoot, centerY - ancRoot.subH / 2);

  function drawDescBranch(node, topY) {
    const x = centerColX + node.depth * (cardW + colGap);
    const selfH = cardH + node.spouses.length * (spouseH + 8);
    const y = topY + (node.subH - selfH) / 2;
    const cy = y + cardH / 2;
    const spouseCenterY = node.depth === 0 ? rootSpouseCenterY : new Map();

    if (node.depth > 0) {
      cardsSvg += renderPersonCard(node.person, x, y, cardW, cardH, cardOpts, theme, false, node.person.id === opts.selectedId);
      if (!nodePositions[node.person.id]) nodePositions[node.person.id] = { x: x + cardW / 2, y: cy, w: cardW, h: cardH };
      let sy = y + cardH + 8;
      for (const sp of node.spouses) {
        linesSvg += `<path d="M ${x + 18} ${y + cardH} V ${sy + spouseH / 2} H ${x + 24}" stroke-dasharray="3 3" stroke-opacity="0.75"/>`;
        cardsSvg += renderPersonCard(sp, x + 20, sy, cardW - 20, spouseH, cardOpts, theme, false, sp.id === opts.selectedId);
        spouseCenterY.set(sp.id, sy + spouseH / 2);
        if (!nodePositions[sp.id]) nodePositions[sp.id] = { x: x + 20 + (cardW - 20) / 2, y: sy + spouseH / 2, w: cardW - 20, h: spouseH };
        sy += spouseH + 8;
      }
    }

    if (node.children.length > 0) {
      const cTotal = node.children.reduce((a, c) => a + c.subH, 0) + (node.children.length - 1) * rowGap;
      let curT = (node.depth === 0 ? centerY : cy) - cTotal / 2;
      const startY = node.depth === 0 ? centerY : cy;
      for (const ch of node.children) {
        const cCy = drawDescBranch(ch, curT);
        if (ch.isStepChild) {
          const originY = (ch.viaSpouseId && spouseCenterY.has(ch.viaSpouseId)) ? spouseCenterY.get(ch.viaSpouseId) : startY;
          const viaLbl = ch.viaSpouse ? ` via ${chartDisplayName(ch.viaSpouse, opts)}` : '';
          linesSvg += `<path d="${connectorPath(x + cardW, originY, x + cardW + colGap, cCy, style)}" stroke="${theme.accentGold}" stroke-dasharray="5 3.5" stroke-width="1.65" data-step-connector="1"><title>Step-child${esc(viaLbl)}</title></path>`;
        } else {
          linesSvg += `<path d="${connectorPath(x + cardW, startY, x + cardW + colGap, cCy, style)}"/>`;
        }
        curT += ch.subH + rowGap;
      }
    }
    return cy;
  }

  if (descRoot) drawDescBranch(descRoot, centerY - descRoot.subH / 2);

  linesSvg += '</g>';
  cardsSvg += '</g>';

  const isShire = Boolean((birthYearOf(rootPerson) || 2000) < 1600);
  const legendSvg = hasLens ? renderLensLegendSvg(opts.colorLens, width / 2, height - 36, theme, isShire, width) : '';

  const title = opts.customTitle?.trim() || `Family Hourglass of ${chartDisplayName(rootPerson, opts)}`;
  const subtitle = `Ancestors & Descendants${stepBadgeById.size > 0 ? ' · Dashed gold lines indicate step-children & blended branches' : ''} · ${tree.meta.treeName}`;

  return {
    svg: `${svgHeader(width, height, theme, title, subtitle, Boolean(opts.posterFrame), 'horizontal')}${headerBadges}${linesSvg}${cardsSvg}${legendSvg}</svg>`,
    width,
    height,
    orientation: 'horizontal',
    focusPoint: { x: centerColX + cardW / 2, y: centerY },
    nodePositions,
  };
}

/**
 * VIEW 4B: Vertical Hourglass — Ancestors ABOVE + Focus Person & Spouse CENTER + Descendants BELOW!
 */
function renderHourglassVertical(tree, rootId, opts, theme) {
  const halfGen = Math.max(2, Math.min(4, opts.generations ?? 2));
  const rootPerson = tree.individuals.get(rootId);

  const cardW = 216;
  const cardH = 74;
  const spouseW = 192;
  const spouseH = 50;
  const spouseGap = 6;
  const colGap = 18;
  const rowGap = 52;
  const style = opts.lineStyle || 'curved';

  function buildAnc(person, depth) {
    if (!person || depth > halfGen) return null;
    const { father, mother } = getParentPair(person, tree.families, tree.individuals);
    const parents = [];
    if (depth < halfGen) {
      if (father) parents.push(buildAnc(father, depth + 1));
      if (mother) parents.push(buildAnc(mother, depth + 1));
    }
    return { person, parents, depth };
  }

  function ancWidth(node) {
    if (!node) return 0;
    if (node.parents.length === 0) { node.subW = cardW; return cardW; }
    const s = node.parents.reduce((a, p) => a + ancWidth(p), 0) + (node.parents.length - 1) * colGap;
    node.subW = Math.max(cardW, s);
    return node.subW;
  }

  function ancMaxDepth(node) {
    if (!node) return 0;
    return node.parents.length ? Math.max(...node.parents.map(ancMaxDepth)) : node.depth;
  }

  const ancRoot = buildAnc(rootPerson, 0);
  const includeStepChildren = opts.showStepChildren !== false;
  const descRoot = buildDescendantLayout(tree, rootId, halfGen, 0, new Set(), { includeStepChildren });
  const stepBadgeById = collectDescendantStepBadges(descRoot, opts);
  const cardOpts = { ...opts, stepBadgeById };

  const descDepthH = new Map();
  function descMeasure(node) {
    if (!node) return 0;
    const rootSpH = node.spouses.length > 1 ? node.spouses.length * spouseH + (node.spouses.length - 1) * 8 : cardH;
    const selfH = node.depth === 0 ? Math.max(cardH, rootSpH) : (cardH + node.spouses.length * (spouseH + spouseGap));
    descDepthH.set(node.depth, Math.max(descDepthH.get(node.depth) || cardH, selfH));
    if (node.children.length === 0) { node.subW = cardW; return cardW; }
    const s = node.children.reduce((a, c) => a + descMeasure(c), 0) + (node.children.length - 1) * colGap;
    node.subW = Math.max(cardW, s);
    return node.subW;
  }

  function descMaxDepth(node) {
    if (!node) return 0;
    return node.children.length ? Math.max(...node.children.map(descMaxDepth)) : node.depth;
  }

  const ancW = ancRoot ? ancWidth(ancRoot) : cardW;
  const descW = descRoot ? descMeasure(descRoot) : cardW;
  const topRows = ancRoot ? ancMaxDepth(ancRoot) : 0;
  const bottomRows = descRoot ? descMaxDepth(descRoot) : 0;
  const rootSpouses = descRoot?.spouses || [];
  const rootSpouseExtraW = rootSpouses.length > 0 ? (spouseW + 24) : 0;

  const sidePad = 68;
  const topOffset = 148;
  const bodyW = Math.max(ancW, descW, cardW + rootSpouseExtraW * 2, 760);
  const width = sidePad * 2 + bodyW;
  const centerX = width / 2;

  const focusRowY = topOffset + topRows * (cardH + rowGap);
  const focusBandH = descDepthH.get(0) || cardH;
  const descRowY = new Map([[0, focusRowY]]);
  let curDescY = focusRowY + focusBandH + rowGap;
  for (let d = 1; d <= bottomRows; d++) {
    descRowY.set(d, curDescY);
    curDescY += (descDepthH.get(d) || cardH) + rowGap;
  }
  const hasLens = Boolean(opts.colorLens && opts.colorLens !== 'branch');
  const height = Math.max(540, (bottomRows > 0 ? curDescY - rowGap : focusRowY + focusBandH) + (hasLens ? 116 : 84));

  let headerBadges = '';
  if (topRows > 0) {
    headerBadges += `<text x="${centerX}" y="124" text-anchor="middle" class="poster-ui" font-size="11" font-weight="600" fill="${theme.textMuted}" letter-spacing="1.2">↑ ANCESTORS</text>`;
  }
  if (bottomRows > 0) {
    headerBadges += `<text x="${centerX}" y="${height - (hasLens ? 62 : 28)}" text-anchor="middle" class="poster-ui" font-size="11" font-weight="600" fill="${theme.textMuted}" letter-spacing="1.2">↓ DESCENDANTS</text>`;
  }

  let linesSvg = `<g fill="none" stroke="${theme.lineColor}" stroke-width="1.5" stroke-linecap="round">`;
  let cardsSvg = '<g>';
  const nodePositions = {};

  const rootX = centerX - cardW / 2;
  cardsSvg += renderPersonCard(rootPerson, rootX, focusRowY, cardW, cardH, cardOpts, theme, true, rootPerson?.id === opts.selectedId);
  if (rootPerson) nodePositions[rootPerson.id] = { x: centerX, y: focusRowY + cardH / 2, w: cardW, h: cardH };

  // Attach focus spouse(s) cleanly to the right of Focus so upward/downward connectors stay unobstructed
  const rootSpouseBottom = new Map();
  if (rootSpouses.length > 0) {
    const spX = rootX + cardW + 20;
    let spY = focusRowY + (cardH - spouseH) / 2;
    if (rootSpouses.length > 1) spY = focusRowY;
    for (const sp of rootSpouses) {
      linesSvg += `<path d="M ${rootX + cardW} ${focusRowY + cardH / 2} H ${spX - 8} V ${spY + spouseH / 2} H ${spX}" stroke-dasharray="3 3" stroke-opacity="0.75"/>`;
      cardsSvg += renderPersonCard(sp, spX, spY, spouseW, spouseH, cardOpts, theme, false, sp.id === opts.selectedId);
      rootSpouseBottom.set(sp.id, { x: spX + spouseW / 2, y: spY + spouseH });
      if (!nodePositions[sp.id]) nodePositions[sp.id] = { x: spX + spouseW / 2, y: spY + spouseH / 2, w: spouseW, h: spouseH };
      spY += spouseH + 8;
    }
  }

  function drawAncUp(node, leftX) {
    const y = focusRowY - node.depth * (cardH + rowGap);
    const cx = leftX + node.subW / 2;
    if (node.depth > 0) {
      cardsSvg += renderPersonCard(node.person, cx - cardW / 2, y, cardW, cardH, cardOpts, theme, false, node.person.id === opts.selectedId);
      if (!nodePositions[node.person.id]) nodePositions[node.person.id] = { x: cx, y: y + cardH / 2, w: cardW, h: cardH };
    }
    if (node.parents.length > 0) {
      const pTotal = node.parents.reduce((a, p) => a + p.subW, 0) + (node.parents.length - 1) * colGap;
      let curL = (node.depth === 0 ? centerX : cx) - pTotal / 2;
      const startX = node.depth === 0 ? centerX : cx;
      const parentBottomY = y - rowGap;
      for (const par of node.parents) {
        const pCx = drawAncUp(par, curL);
        linesSvg += `<path d="${connectorPathVertical(startX, y, pCx, parentBottomY, style)}"/>`;
        curL += par.subW + colGap;
      }
    }
    return cx;
  }

  if (ancRoot) drawAncUp(ancRoot, centerX - ancRoot.subW / 2);

  function drawDescDown(node, leftX) {
    const y = descRowY.get(node.depth) ?? focusRowY;
    const cx = leftX + node.subW / 2;
    let bottomAnchorY = y + cardH;

    if (node.depth > 0) {
      const x = cx - cardW / 2;
      cardsSvg += renderPersonCard(node.person, x, y, cardW, cardH, cardOpts, theme, false, node.person.id === opts.selectedId);
      if (!nodePositions[node.person.id]) nodePositions[node.person.id] = { x: cx, y: y + cardH / 2, w: cardW, h: cardH };
      let sy = y + cardH + spouseGap;
      for (const sp of node.spouses) {
        linesSvg += `<path d="M ${x + 18} ${y + cardH} V ${sy + spouseH / 2} H ${x + 24}" stroke-dasharray="3 3" stroke-opacity="0.75"/>`;
        cardsSvg += renderPersonCard(sp, x + 20, sy, cardW - 20, spouseH, cardOpts, theme, false, sp.id === opts.selectedId);
        if (!nodePositions[sp.id]) nodePositions[sp.id] = { x: x + 20 + (cardW - 20) / 2, y: sy + spouseH / 2, w: cardW - 20, h: spouseH };
        bottomAnchorY = sy + spouseH;
        sy += spouseH + spouseGap;
      }
    }

    if (node.children.length > 0) {
      const cTotal = node.children.reduce((a, c) => a + c.subW, 0) + (node.children.length - 1) * colGap;
      let curL = (node.depth === 0 ? centerX : cx) - cTotal / 2;
      const startX = node.depth === 0 ? centerX : cx;
      const childTopY = descRowY.get(node.depth + 1) ?? (bottomAnchorY + rowGap);
      for (const ch of node.children) {
        const cCx = drawDescDown(ch, curL);
        if (ch.isStepChild) {
          const spAnchor = (node.depth === 0 && ch.viaSpouseId && rootSpouseBottom.has(ch.viaSpouseId))
            ? rootSpouseBottom.get(ch.viaSpouseId)
            : { x: startX, y: bottomAnchorY };
          const viaLbl = ch.viaSpouse ? ` via ${chartDisplayName(ch.viaSpouse, opts)}` : '';
          linesSvg += `<path d="${connectorPathVertical(spAnchor.x, spAnchor.y, cCx, childTopY, style)}" stroke="${theme.accentGold}" stroke-dasharray="5 3.5" stroke-width="1.65" data-step-connector="1"><title>Step-child${esc(viaLbl)}</title></path>`;
        } else {
          linesSvg += `<path d="${connectorPathVertical(startX, bottomAnchorY, cCx, childTopY, style)}"/>`;
        }
        curL += ch.subW + colGap;
      }
    }
    return cx;
  }

  if (descRoot) drawDescDown(descRoot, centerX - descRoot.subW / 2);

  linesSvg += '</g>';
  cardsSvg += '</g>';

  const isShire = Boolean((birthYearOf(rootPerson) || 2000) < 1600);
  const legendSvg = hasLens ? renderLensLegendSvg(opts.colorLens, width / 2, height - 34, theme, isShire, width) : '';

  const title = opts.customTitle?.trim() || `Family Hourglass of ${chartDisplayName(rootPerson, opts)}`;
  const subtitle = `Ancestors & Descendants${stepBadgeById.size > 0 ? ' · Dashed gold lines indicate step-children & blended branches' : ''} · ${tree.meta.treeName}`;

  return {
    svg: `${svgHeader(width, height, theme, title, subtitle, Boolean(opts.posterFrame), 'vertical')}${headerBadges}${linesSvg}${cardsSvg}${legendSvg}</svg>`,
    width,
    height,
    orientation: 'vertical',
    focusPoint: { x: centerX, y: focusRowY + cardH / 2 },
    nodePositions,
  };
}

function pickYearForEra(person, eventYear, locationMode) {
  if (typeof eventYear === 'number' && !Number.isNaN(eventYear)) return eventYear;
  if (locationMode === 'current' && person?.isLiving) return new Date().getFullYear();
  return person?.birth?.date?.year || person?.death?.date?.year || null;
}

function matchesEraFilter(year, era, person, locationMode) {
  if (!era || era === 'all') return true;
  if (era === '2000+' && locationMode === 'current' && person?.isLiving && !year) return true;
  if (typeof year !== 'number') return false;
  if (era === 'pre1900') return year < 1900;
  if (era === '1900-1950') return year >= 1900 && year <= 1950;
  if (era === '1950-2000') return year > 1950 && year <= 2000;
  if (era === '2000+') return year > 2000;
  return true;
}

function effectiveEventLatestYear(ev) {
  if (!ev?.date) return null;
  if (typeof ev.date.endYear === 'number') return ev.date.endYear;
  if (typeof ev.date.year === 'number') return ev.date.year;
  return null;
}

function findDirectCurrentPlace(person) {
  const events = Array.isArray(person?.events) ? person.events : [];
  const geoEvent = (ev, kind) => {
    if (!ev?.place) return null;
    const geo = geocodePlace(ev.place);
    if (!geo) return null;
    return { placeText: ev.place, geo, year: effectiveEventLatestYear(ev), locationKind: kind };
  };
  const sortLatestFirst = (list) => [...list].sort((a, b) => {
    const ay = effectiveEventLatestYear(a) ?? -1;
    const by = effectiveEventLatestYear(b) ?? -1;
    if (by !== ay) return by - ay;
    const ap = a._fromPatch ? 1 : 0;
    const bp = b._fromPatch ? 1 : 0;
    if (bp !== ap) return bp - ap;
    const as = a.date?.year ?? -1;
    const bs = b.date?.year ?? -1;
    return bs - as;
  });
  const findLatest = (tags, kind) => {
    const matching = events.filter(e => tags.includes(e.tag) && e.place);
    if (!matching.length) return null;
    const dated = sortLatestFirst(matching.filter(e => effectiveEventLatestYear(e) !== null));
    const undated = matching.filter(e => effectiveEventLatestYear(e) === null).reverse();
    for (const ev of [...dated, ...undated]) {
      const hit = geoEvent(ev, kind);
      if (hit) return hit;
    }
    return null;
  };
  return findLatest(['RESI', 'ADDR'], 'current') || findLatest(['OCCU', 'EDUC', 'CENS', 'MARR', 'EVEN'], 'recent');
}

function inferMinorHouseholdPlace(person, tree) {
  if (!person?.isLiving || !tree?.families || !tree?.individuals) return null;
  const birthYear = person.birth?.date?.year;
  const curYear = new Date().getFullYear();
  // Automatically infer parent household for living minor children (< 18 years old)
  if (typeof birthYear !== 'number' || (curYear - birthYear) > 18 || (curYear - birthYear) < -1) return null;
  const { father, mother } = getParentPair(person, tree.families, tree.individuals);
  for (const par of [mother, father].filter(Boolean)) {
    if (!par.isLiving) continue;
    const parPlace = findDirectCurrentPlace(par);
    if (parPlace) {
      return { ...parPlace, locationKind: 'household' };
    }
  }
  return null;
}

function resolvePersonMapPlaces(person, locationMode, tmInfo, tree = null) {
  if (!person) return [];

  // Time Machine override takes precedence when active
  if (tmInfo?.status === 'alive' && tmInfo.residence) {
    const g = geocodePlace(tmInfo.residence);
    if (g) return [{ placeText: tmInfo.residence, geo: g, year: null, locationKind: 'timemachine' }];
  }

  const events = Array.isArray(person.events) ? person.events : [];
  const geoEvent = (ev, kind) => {
    if (!ev?.place) return null;
    const geo = geocodePlace(ev.place);
    if (!geo) return null;
    return { placeText: ev.place, geo, year: effectiveEventLatestYear(ev), locationKind: kind };
  };

  const sortLatestFirst = (list) => [...list].sort((a, b) => {
    const ay = effectiveEventLatestYear(a) ?? -1;
    const by = effectiveEventLatestYear(b) ?? -1;
    if (by !== ay) return by - ay;
    const ap = a._fromPatch ? 1 : 0;
    const bp = b._fromPatch ? 1 : 0;
    if (bp !== ap) return bp - ap;
    const as = a.date?.year ?? -1;
    const bs = b.date?.year ?? -1;
    return bs - as;
  });

  const findLatestFromTags = (tags, kind) => {
    const matching = events.filter(e => tags.includes(e.tag) && e.place);
    if (!matching.length) return null;
    // Prefer explicitly dated events (latest endYear/year first); if undated, preserve last occurrence in GEDCOM
    const dated = sortLatestFirst(matching.filter(e => effectiveEventLatestYear(e) !== null));
    const undated = matching.filter(e => effectiveEventLatestYear(e) === null).reverse();
    for (const ev of [...dated, ...undated]) {
      const hit = geoEvent(ev, kind);
      if (hit) return hit;
    }
    return null;
  };

  const findEarliestFromTags = (tags, kind) => {
    const matching = events.filter(e => tags.includes(e.tag) && e.place);
    if (!matching.length) return null;
    // Prefer earliest dated event (birth/childhood); if undated, preserve first occurrence in GEDCOM
    const dated = [...matching.filter(e => (e.date?.year ?? null) !== null)]
      .sort((a, b) => (a.date.year - b.date.year) || ((a.date?.month ?? 99) - (b.date?.month ?? 99)));
    const undated = matching.filter(e => (e.date?.year ?? null) === null);
    for (const ev of [...dated, ...undated]) {
      const hit = geoEvent(ev, kind);
      if (hit) return hit;
    }
    return null;
  };

  if (locationMode === 'current') {
    if (!person.isLiving) return [];
    const resi = findLatestFromTags(['RESI', 'ADDR'], 'current');
    if (resi) return [resi];
    const recent = findLatestFromTags(['OCCU', 'EDUC', 'CENS', 'MARR', 'EVEN'], 'recent');
    if (recent) return [recent];
    const household = inferMinorHouseholdPlace(person, tree);
    if (household) return [household];
    if (person.birth?.place) {
      const b = geoEvent(person.birth, 'birth-fallback');
      if (b) return [b];
    }
    return [];
  }

  if (locationMode === 'burial') {
    if (person.isLiving) return [];
    if (person.burial?.place) {
      const b = geoEvent(person.burial, 'burial');
      if (b) return [b];
    }
    const buri = findLatestFromTags(['BURI', 'CREM'], 'burial');
    if (buri) return [buri];
    if (person.death?.place) {
      const d = geoEvent(person.death, 'death-memorial');
      if (d) return [d];
    }
    const deat = findLatestFromTags(['DEAT'], 'death-memorial');
    return deat ? [deat] : [];
  }

  if (locationMode === 'latest') {
    if (person.isLiving) {
      const resi = findLatestFromTags(['RESI', 'ADDR'], 'current');
      if (resi) return [resi];
      const recent = findLatestFromTags(['OCCU', 'EDUC', 'CENS', 'MARR', 'EVEN'], 'recent');
      if (recent) return [recent];
      const household = inferMinorHouseholdPlace(person, tree);
      if (household) return [household];
      if (person.birth?.place) {
        const b = geoEvent(person.birth, 'birth-fallback');
        if (b) return [b];
      }
      return [];
    }
    const finalEv = findLatestFromTags(['RESI', 'DEAT', 'BURI', 'ADDR', 'CENS', 'OCCU', 'MARR'], 'latest');
    if (finalEv) return [finalEv];
    if (person.death?.place) {
      const d = geoEvent(person.death, 'death');
      if (d) return [d];
    }
    if (person.birth?.place) {
      const b = geoEvent(person.birth, 'birth');
      if (b) return [b];
    }
    return [];
  }

  if (locationMode === 'all') {
    const out = [];
    const seenKeys = new Set();
    const candidates = [];
    if (person.birth?.place) candidates.push({ place: person.birth.place, date: person.birth.date, kind: 'birth', order: 0 });
    for (const ev of events) {
      if (!ev?.place) continue;
      if (!['BIRT', 'CHR', 'BAPM', 'RESI', 'ADDR', 'MARR', 'OCCU', 'EDUC', 'CENS', 'DEAT', 'BURI'].includes(ev.tag)) continue;
      const ord = ev.tag === 'BIRT' ? 0 : ev.tag === 'DEAT' ? 9998 : ev.tag === 'BURI' ? 9999 : 500;
      candidates.push({ place: ev.place, date: ev.date, kind: ev.tag.toLowerCase(), order: ord });
    }
    if (person.death?.place) candidates.push({ place: person.death.place, date: person.death.date, kind: 'death', order: 9998 });

    candidates.sort((a, b) => {
      const ay = a.date?.year ?? null;
      const by = b.date?.year ?? null;
      if (ay !== null && by !== null && ay !== by) return ay - by;
      return a.order - b.order;
    });

    for (const c of candidates) {
      const geo = geocodePlace(c.place);
      if (!geo) continue;
      const dedupKey = geo.fictional ? `f:${geo.label}` : `${geo.label}`;
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);
      out.push({ placeText: c.place, geo, year: c.date?.year ?? null, locationKind: c.kind });
    }
    return out;
  }

  // Default: 'birth' — strictly prefer birth/baptism, falling back to EARLIEST known residence/census (never latest retirement home!)
  if (person.birth?.place) {
    const b = geoEvent(person.birth, 'birth');
    if (b) return [b];
  }
  const chr = findEarliestFromTags(['CHR', 'BAPM'], 'birth');
  if (chr) return [chr];
  const fallbackResi = findEarliestFromTags(['RESI', 'CENS', 'ADDR'], 'earliest-record');
  if (fallbackResi) return [fallbackResi];
  if (person.death?.place) {
    const d = geoEvent(person.death, 'death-fallback');
    if (d) return [d];
  }
  return [];
}

function collectScopedPeopleHops(tree, anchorId, scope, generations) {
  const hopsMap = new Map();
  const anchor = anchorId ? tree?.individuals?.get(anchorId) : null;

  // Always compute shallow proximity hops around anchor so close relatives sort first
  const computeProximity = (limit, maxDepth) => {
    const dist = new Map();
    if (!anchor) return dist;
    const q = [[anchor.id, 0]];
    dist.set(anchor.id, 0);
    while (q.length > 0 && dist.size < limit) {
      const [cid, d] = q.shift();
      if (d >= maxDepth) continue;
      const p = tree.individuals.get(cid);
      if (!p) continue;
      const { father, mother } = getParentPair(p, tree.families, tree.individuals);
      const spGroups = getSpousesAndChildren(p, tree.families, tree.individuals);
      const neighbors = [father, mother, ...spGroups.flatMap(g => [g.spouse, ...g.children])].filter(Boolean);
      for (const nb of neighbors) {
        if (!dist.has(nb.id)) {
          dist.set(nb.id, d + 1);
          q.push([nb.id, d + 1]);
        }
      }
    }
    return dist;
  };

  if (scope === 'ancestors' && anchor) {
    const q = [[anchor.id, 0]];
    hopsMap.set(anchor.id, 0);
    while (q.length > 0) {
      const [cid, d] = q.shift();
      if (d >= 16) continue;
      const p = tree.individuals.get(cid);
      if (!p) continue;
      const { father, mother } = getParentPair(p, tree.families, tree.individuals);
      for (const par of [father, mother].filter(Boolean)) {
        if (!hopsMap.has(par.id)) {
          hopsMap.set(par.id, d + 1);
          q.push([par.id, d + 1]);
        }
      }
    }
    return hopsMap;
  }

  if (scope === 'descendants' && anchor) {
    const q = [[anchor.id, 0]];
    hopsMap.set(anchor.id, 0);
    while (q.length > 0) {
      const [cid, d] = q.shift();
      if (d >= 14) continue;
      const p = tree.individuals.get(cid);
      if (!p) continue;
      const spGroups = getSpousesAndChildren(p, tree.families, tree.individuals);
      for (const g of spGroups) {
        if (g.spouse && !hopsMap.has(g.spouse.id)) {
          hopsMap.set(g.spouse.id, d);
        }
        for (const ch of g.children) {
          if (!hopsMap.has(ch.id)) {
            hopsMap.set(ch.id, d + 1);
            q.push([ch.id, d + 1]);
          }
        }
      }
    }
    return hopsMap;
  }

  if (scope === 'close' && anchor) {
    const maxHops = Math.max(2, (generations ?? 3) + 1);
    return computeProximity(180, maxHops);
  }

  // 'all' or 'living': scan the ENTIRE tree so 2,600+ people aggregate accurately!
  const prox = computeProximity(320, 6);
  const list = Array.isArray(tree?.list) ? tree.list : Array.from(tree?.individuals?.values() || []);
  for (const p of list) {
    if (scope === 'living' && !p.isLiving) continue;
    hopsMap.set(p.id, prox.has(p.id) ? prox.get(p.id) : 99);
  }
  return hopsMap;
}

/**
 * Collects geocoded relatives, real-world/Shire bounds, hierarchical location buckets
 * (Cities / States & Regions / Countries), and weighted migration flow corridors.
 * Shared by BOTH the live interactive MapLibre GL 3D Globe engine AND the SVG/PNG/PDF poster exporter.
 */
export function collectMigrationAtlasData(tree, rootId, opts = {}) {
  const rawF = opts.mapFilters || {};
  const locationMode = ['birth', 'current', 'burial', 'latest', 'all'].includes(rawF.locationMode) ? rawF.locationMode : 'birth';
  const scope = ['all', 'living', 'ancestors', 'descendants', 'close'].includes(rawF.scope) ? rawF.scope : 'all';
  const groupBy = ['cities', 'regions', 'countries', 'heatmap', 'people'].includes(rawF.groupBy) ? rawF.groupBy : 'cities';
  const era = ['all', 'pre1900', '1900-1950', '1950-2000', '2000+'].includes(rawF.era) ? rawF.era : 'all';
  const showFlows = rawF.showFlows !== false;
  const anchorId = (rawF.scopePersonId && tree?.individuals?.has(rawF.scopePersonId)) ? rawF.scopePersonId : rootId;
  const anchorPerson = anchorId ? tree?.individuals?.get(anchorId) : null;

  const filters = { locationMode, scope, scopePersonId: anchorId, groupBy, era, showFlows };
  const visited = collectScopedPeopleHops(tree, anchorId, scope, opts.generations);

  const tmSnap = opts.timeMachineSnap;
  const plotted = [];
  const plottedById = new Map();
  const uniquePeopleIds = new Set();
  const uniqueCityKeys = new Set();
  const uniqueRegionKeys = new Set();
  const uniqueCountryKeys = new Set();
  let livingHiddenByPrivacy = 0;

  for (const [pid, hops] of visited.entries()) {
    const p = tree.individuals.get(pid);
    if (!p) continue;
    if (opts.maskLiving && p.isLiving) {
      livingHiddenByPrivacy++;
      continue;
    }

    const tmInfo = tmSnap?.byId?.get(pid);
    const places = resolvePersonMapPlaces(p, locationMode, tmInfo, tree);
    if (!places.length) continue;

    // Also resolve latest residence for birthplace->residence personal path when in 'birth' mode
    let resGeo = null;
    if (locationMode === 'birth') {
      const latestDirect = findDirectCurrentPlace(p);
      if (latestDirect && latestDirect.placeText !== places[0].placeText && latestDirect.geo.fictional === places[0].geo.fictional) {
        resGeo = latestDirect.geo;
      }
    }

    let keptForPerson = [];
    for (const pl of places) {
      const eraYear = pickYearForEra(p, pl.year, locationMode);
      if (!matchesEraFilter(eraYear, era, p, locationMode)) continue;
      const hierarchy = classifyGeoPlace(pl.placeText, pl.geo);
      if (!hierarchy) continue;

      const item = {
        person: p,
        hops,
        geo: pl.geo,
        resGeo: keptForPerson.length === 0 ? resGeo : null,
        placeText: pl.placeText,
        year: pl.year,
        locationKind: pl.locationKind,
        hierarchy,
        tmInfo,
      };
      plotted.push(item);
      keptForPerson.push(item);
      uniquePeopleIds.add(p.id);
      uniqueCityKeys.add(hierarchy.city.key);
      uniqueRegionKeys.add(hierarchy.region.key);
      uniqueCountryKeys.add(hierarchy.country.key);
    }

    if (keptForPerson.length > 0 && !plottedById.has(p.id)) {
      plottedById.set(p.id, keptForPerson[0]);
      keptForPerson[0]._allStops = keptForPerson;
    }
  }

  const isShire = plotted.length > 0 && plotted.every(item => item.geo.fictional);
  const realPts = plotted.filter(item => !item.geo.fictional).flatMap(item => [
    { lat: item.geo.lat, lng: item.geo.lng },
    ...(item.resGeo ? [{ lat: item.resGeo.lat, lng: item.resGeo.lng }] : []),
  ]);
  const bounds = !isShire ? computeGeoBounds(realPts) : null;

  // Build hierarchical location buckets (cities / regions / countries)
  const bucketLevel = groupBy === 'regions' ? 'region' : groupBy === 'countries' ? 'country' : 'city';
  const bucketMap = new Map();
  for (const item of plotted) {
    const bMeta = item.hierarchy[bucketLevel];
    if (!bMeta) continue;
    let b = bucketMap.get(bMeta.key);
    if (!b) {
      b = {
        key: bMeta.key,
        label: bMeta.label,
        lat: bMeta.lat,
        lng: bMeta.lng,
        x: bMeta.x,
        y: bMeta.y,
        fictional: Boolean(bMeta.fictional),
        level: bucketLevel,
        entries: [],
        seenPeople: new Set(),
        hasRoot: false,
        hasSelected: false,
      };
      bucketMap.set(bMeta.key, b);
    }
    if (!b.seenPeople.has(item.person.id)) {
      b.seenPeople.add(item.person.id);
      b.entries.push(item);
      if (item.person.id === rootId || item.person.id === anchorId) b.hasRoot = true;
      if (item.person.id === opts.selectedId) b.hasSelected = true;
    }
  }

  const buckets = Array.from(bucketMap.values()).map(b => {
    b.entries.sort((a, c) => {
      const rank = (x) => (x.person.id === opts.selectedId ? 4 : x.person.id === rootId ? 3 : x.person.photoDataUrl ? 2 : x.hops <= 2 ? 1 : 0);
      const diff = rank(c) - rank(a);
      if (diff !== 0) return diff;
      return (a.person.name || '').localeCompare(c.person.name || '');
    });
    return {
      key: b.key,
      label: b.label,
      lat: b.lat,
      lng: b.lng,
      x: b.x,
      y: b.y,
      fictional: b.fictional,
      level: b.level,
      count: b.entries.length,
      entries: b.entries,
      representative: b.entries[0] || null,
      hasRoot: b.hasRoot,
      hasSelected: b.hasSelected,
    };
  }).sort((a, b) => b.count - a.count);

  // Build weighted migration flow corridors (supports both real-world lat/lng AND fictional Middle-earth coords!)
  const corridorMap = new Map();
  const recordArc = (fromBucket, toBucket, kind, fromId, toId) => {
    if (!fromBucket || !toBucket) return;
    if (fromBucket.key === toBucket.key) return;
    const bothFictional = Boolean(fromBucket.fictional && toBucket.fictional);
    if (fromBucket.fictional !== toBucket.fictional) return;

    let miles = 0;
    let isOcean = false;
    if (bothFictional) {
      const distPct = Math.hypot((toBucket.x ?? 50) - (fromBucket.x ?? 50), (toBucket.y ?? 50) - (fromBucket.y ?? 50));
      if (distPct < 1.5) return;
      miles = Math.round(distPct * 18);
      isOcean = distPct > 28;
    } else {
      miles = haversineMiles(fromBucket.lat, fromBucket.lng, toBucket.lat, toBucket.lng);
      if (miles < 25) return;
      isOcean = miles > 1800;
    }
    const arcKind = kind === 'resi' ? 'resi' : (isOcean ? 'ocean' : 'land');
    const cKey = `${arcKind}:${fromBucket.key}->${toBucket.key}`;
    const existing = corridorMap.get(cKey);
    if (existing) {
      existing.count++;
    } else {
      corridorMap.set(cKey, {
        fromLat: fromBucket.lat,
        fromLng: fromBucket.lng,
        toLat: toBucket.lat,
        toLng: toBucket.lng,
        fromX: fromBucket.x,
        fromY: fromBucket.y,
        toX: toBucket.x,
        toY: toBucket.y,
        fictional: bothFictional,
        fromLabel: fromBucket.label,
        toLabel: toBucket.label,
        miles: Math.round(miles),
        isOcean,
        kind: arcKind,
        count: 1,
        fromId,
        toId,
      });
    }
  };

  if (showFlows) {
    for (const item of plottedById.values()) {
      const childBucket = item.hierarchy[bucketLevel];

      // 1. Generational parent -> child migration corridors
      const { father, mother } = getParentPair(item.person, tree.families, tree.individuals);
      for (const par of [father, mother].filter(Boolean)) {
        const parItem = plottedById.get(par.id);
        if (!parItem) continue;
        recordArc(parItem.hierarchy[bucketLevel], childBucket, 'parent', par.id, item.person.id);
      }

      // 2. Personal life-moves (birthplace -> latest residence, or chronological stops in 'all' mode)
      if (locationMode === 'all' && Array.isArray(item._allStops) && item._allStops.length > 1) {
        for (let i = 0; i < item._allStops.length - 1; i++) {
          recordArc(item._allStops[i].hierarchy[bucketLevel], item._allStops[i + 1].hierarchy[bucketLevel], 'resi', item.person.id, item.person.id);
        }
      } else if (item.resGeo) {
        const resH = classifyGeoPlace(item.resGeo.label, item.resGeo);
        if (resH) recordArc(childBucket, resH[bucketLevel], 'resi', item.person.id, item.person.id);
      }
    }
  }

  const arcs = Array.from(corridorMap.values())
    .sort((a, b) => (b.count - a.count) || (b.miles - a.miles))
    .slice(0, 75);

  return {
    rootId,
    anchorId,
    anchorName: anchorPerson ? displayName(anchorPerson, opts.maskLiving, { usePreferredNames: opts.usePreferredNames !== false }) : '',
    filters,
    plotted,
    buckets,
    arcs,
    bounds,
    isShire,
    uniqueLocationCount: uniqueCityKeys.size,
    meta: {
      totalPeople: uniquePeopleIds.size,
      totalPins: plotted.length,
      uniqueCities: uniqueCityKeys.size,
      uniqueRegions: uniqueRegionKeys.size,
      uniqueCountries: uniqueCountryKeys.size,
      bucketCount: buckets.length,
      livingHiddenByPrivacy,
    },
  };
}

/**
 * VIEW 5: Interactive Migration Atlas — plots ancestral birthplaces, current residences,
 * migration corridors, and hierarchical City/State/Country hubs on an accurate Natural Earth
 * World/US SVG Atlas (or zoomable Middle-earth Atlas for Shire Demo), and provides `atlasData` for the live 3D MapLibre GL engine.
 */
function renderMigrationAtlas(tree, rootId, opts, theme) {
  const rootPerson = tree.individuals.get(rootId);
  const width = 1320;
  const height = 820;
  const mapX = 56;
  const mapY = 122;
  const mapW = width - 112;
  const mapH = height - 178;
  const isDark = theme.id === 'emerald' || theme.id === 'midnight' || Boolean(theme.isDark);

  const atlasData = collectMigrationAtlasData(tree, rootId, opts);
  const { plotted, buckets, arcs, isShire, bounds, filters, meta } = atlasData;
  const shireRegion = isShire && MIDDLE_EARTH_REGIONS[opts.mapFilters?.shireRegion]
    ? opts.mapFilters.shireRegion
    : 'all';
  const questOverlay = isShire
    ? (opts.mapFilters?.questOverlay ?? 'both')
    : 'none';
  const tmSnap = opts.timeMachineSnap;

  const projectGeo = (g) => {
    if (g.fictional) {
      const p = projectMiddleEarthPoint(g.x ?? 50, g.y ?? 50, mapW, mapH, shireRegion);
      return {
        x: mapX + p.x,
        y: mapY + p.y,
        inRegion: p.inRegion,
      };
    }
    const p = projectLatLng(g.lat, g.lng, mapW, mapH, bounds, 34);
    return { x: mapX + p.x, y: mapY + p.y, inRegion: true };
  };

  // Base cartographic map background & Natural Earth countries/US states (or Middle-earth for Shire Demo)
  const oceanFill = isDark ? '#0D1C24' : (isShire ? '#F3EBD8' : '#D9E8F2');
  const mapBackdrop = `
    <g>
      <rect x="${mapX}" y="${mapY}" width="${mapW}" height="${mapH}" rx="18" fill="${oceanFill}" stroke="${theme.cardStroke}" stroke-width="1.5" filter="url(#cardShadow)"/>
      ${isShire
        ? `<g transform="translate(${mapX}, ${mapY})">
            ${renderMiddleEarthAtlasSvg(mapW, mapH, { isDark, rx: 17, region: shireRegion, questOverlay })}
          </g>`
        : `<g transform="translate(${mapX}, ${mapY})">
            ${renderWorldAtlasSvgLayer(mapW, mapH, bounds, {
              isDark,
              landFill: isDark ? '#1D332B' : '#EFE7D4',
              landStroke: isDark ? 'rgba(212,178,99,0.4)' : '#B8A98A',
              gridColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(60,72,88,0.12)',
              pad: 34,
              rx: 17,
            })}
          </g>`}
    </g>`;

  // Render weighted migration corridor arcs (clipped inside map frame)
  const mapBodyClipId = `atlasMapClip_${++avatarClipSeq}`;
  let arcsSvg = `<defs><clipPath id="${mapBodyClipId}"><rect x="${mapX}" y="${mapY}" width="${mapW}" height="${mapH}" rx="17"/></clipPath></defs><g fill="none" clip-path="url(#${mapBodyClipId})">`;
  if (filters.showFlows) {
    for (const arc of arcs) {
      const a = arc.fictional
        ? projectGeo({ x: arc.fromX, y: arc.fromY, fictional: true })
        : projectGeo({ lat: arc.fromLat, lng: arc.fromLng, fictional: false });
      const b = arc.fictional
        ? projectGeo({ x: arc.toX, y: arc.toY, fictional: true })
        : projectGeo({ lat: arc.toLat, lng: arc.toLng, fictional: false });
      const distPx = Math.hypot(b.x - a.x, b.y - a.y);
      if (distPx < 14) continue;
      const mx = (a.x + b.x) / 2;
      const my = Math.min(a.y, b.y) - Math.min(84, distPx * 0.24);
      const strokeW = Math.min(4.6, 1.45 + Math.log2(1 + (arc.count || 1)) * 0.85);
      const strokeCol = arc.kind === 'ocean' ? theme.accentGold : arc.kind === 'resi' ? theme.maleAccent : theme.lineActive;
      const dash = arc.kind === 'ocean' ? '6 4' : arc.kind === 'resi' ? '3 3' : '';
      arcsSvg += `<path d="M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}" stroke="${strokeCol}" stroke-width="${strokeW.toFixed(1)}" stroke-opacity="${arc.kind === 'ocean' ? 0.80 : 0.62}" ${dash ? `stroke-dasharray="${dash}"` : ''} stroke-linecap="round"/>`;
    }
  }
  arcsSvg += '</g>';

  const nodePositions = {};
  let pinsSvg = '<g>';
  let hubsSvg = '<g pointer-events="none">';
  let focusPoint = { x: width / 2, y: height / 2 };

  const useGroupedSvg = filters.groupBy === 'regions' || filters.groupBy === 'countries' || (!isShire && filters.groupBy === 'cities' && plotted.length > 48);

  if (useGroupedSvg) {
    const orderedBuckets = [...buckets].filter(b => projectGeo(b).inRegion).sort((a, b) => a.count - b.count);
    for (const b of orderedBuckets) {
      const pt = projectGeo(b);
      const cx = Math.max(mapX + 28, Math.min(mapX + mapW - 28, pt.x));
      const cy = Math.max(mapY + 28, Math.min(mapY + mapH - 28, pt.y));
      const r = Math.min(30, 12 + Math.log2(1 + b.count) * 4.2);
      const rep = b.representative?.person;
      if (b.hasRoot) focusPoint = { x: cx, y: cy };
      if (rep) nodePositions[rep.id] = { x: cx, y: cy, w: r * 2, h: r * 2 };

      const shortLbl = truncate(b.label.split(',')[0], 18);
      pinsSvg += `<g class="node-card" ${rep ? `data-person-id="${esc(rep.id)}"` : ''}>
        <title>${esc(b.label)} — ${b.count} ${b.count === 1 ? 'person' : 'people'}</title>
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="${b.hasRoot || b.hasSelected ? theme.selectedStroke : theme.lineActive}" fill-opacity="0.92" stroke="${theme.cardBg}" stroke-width="2" filter="url(#cardShadow)"/>
        <text x="${cx.toFixed(1)}" y="${(cy + 4).toFixed(1)}" text-anchor="middle" class="poster-ui" font-size="${r > 18 ? 12 : 10.5}" font-weight="700" fill="${theme.fanRootText || '#FFFFFF'}">${b.count}</text>
      </g>`;
      if (b.count >= 2 || orderedBuckets.length <= 16) {
        const pillW = Math.max(60, shortLbl.length * 6.2 + 18);
        hubsSvg += `<g transform="translate(${cx.toFixed(1)}, ${(cy + r + 13).toFixed(1)})">
          <rect x="${(-pillW / 2).toFixed(1)}" y="-8" width="${pillW.toFixed(1)}" height="16" rx="8" fill="${theme.cardBg}" fill-opacity="0.9" stroke="${theme.cardStroke}" stroke-width="0.9"/>
          <text x="0" y="3" text-anchor="middle" class="poster-ui" font-size="9.5" font-weight="600" fill="${theme.textPrimary}">${esc(shortLbl)}</text>
        </g>`;
      }
    }
  } else {
    // Individual portrait/monogram markers (Shire Demo, small trees, or People mode)
    const clusterCounts = new Map();
    const pinList = [];
    const subset = [...plotted]
      .filter(item => projectGeo(item.geo).inRegion)
      .sort((a, b) => {
        const rank = (x) => (x.person.id === opts.selectedId ? 4 : x.person.id === rootId ? 3 : x.person.photoDataUrl ? 2 : x.hops <= 2 ? 1 : 0);
        return rank(b) - rank(a);
      })
      .slice(0, 180);

    const spreadStep = isShire && shireRegion === 'shire' ? 21 : 15;
    for (const item of subset) {
      const base = projectGeo(item.geo);
      const cellPx = isShire && shireRegion === 'shire' ? 16 : 12;
      const key = `${Math.round(base.x / cellPx)},${Math.round(base.y / cellPx)}`;
      const idx = clusterCounts.get(key) || 0;
      clusterCounts.set(key, idx + 1);
      const angle = idx * 2.39996;
      const radius = idx === 0 ? 0 : Math.min(64, spreadStep + Math.sqrt(idx) * 14);
      const cx = Math.max(mapX + 26, Math.min(mapX + mapW - 26, base.x + Math.cos(angle) * radius));
      const cy = Math.max(mapY + 26, Math.min(mapY + mapH - 26, base.y + Math.sin(angle) * radius));
      pinList.push({ ...item, cx, cy });
    }

    // Track occupied label boxes (starting with focus/selected nameplate pills!) so hub pills NEVER overlap `[Frodo Baggins]` or each other!
    const occupiedBoxes = [];
    const boxesOverlap = (a, b) => !(a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y);

    for (const item of pinList) {
      const p = item.person;
      const isRoot = p.id === rootId;
      const isSel = p.id === opts.selectedId;
      const r = isRoot || isSel ? 19 : (item.hops <= 2 ? 14.5 : 11.5);
      // Reserve core portrait area for root/selected pins
      if (isRoot || isSel) {
        occupiedBoxes.push({ x: item.cx - 68, y: item.cy - r - 25, w: 136, h: 24 });
        occupiedBoxes.push({ x: item.cx - r - 3, y: item.cy - r - 3, w: (r + 3) * 2, h: (r + 3) * 2 });
      }
    }

    const maxHubs = isShire && shireRegion === 'all' ? 5 : 10;
    const topHubs = buckets.filter(b => projectGeo(b).inRegion).slice(0, maxHubs);
    const candidateOffsets = [
      [0, 31],
      [0, -29],
      [-58, 12],
      [58, 12],
      [0, 46],
      [-54, -22],
      [54, -22],
    ];
    for (const hub of topHubs) {
      if (isShire && shireRegion === 'all' && hub.count < 2 && topHubs.length > 3) continue;
      const pt = projectGeo(hub);
      const shortLbl = truncate(hub.label.split(',')[0], 18);
      const pillW = Math.max(66, shortLbl.length * 6.3 + 24);
      const pillH = 18;

      let chosen = null;
      for (const [dx, dy] of candidateOffsets) {
        const px = Math.max(mapX + pillW / 2 + 10, Math.min(mapX + mapW - pillW / 2 - 10, pt.x + dx));
        const py = Math.max(mapY + 18, Math.min(mapY + mapH - 48, pt.y + dy));
        const box = { x: px - pillW / 2 - 3, y: py - 10, w: pillW + 6, h: pillH + 4 };
        if (!occupiedBoxes.some(ob => boxesOverlap(box, ob))) {
          chosen = { px, py, box };
          break;
        }
      }
      if (!chosen) continue;
      occupiedBoxes.push(chosen.box);
      hubsSvg += `<g transform="translate(${chosen.px.toFixed(1)}, ${chosen.py.toFixed(1)})">
        <rect x="${(-pillW / 2).toFixed(1)}" y="-9" width="${pillW.toFixed(1)}" height="17" rx="8.5" fill="${theme.cardBg}" fill-opacity="0.94" stroke="${theme.cardStroke}" stroke-width="0.9"/>
        <text x="0" y="3" text-anchor="middle" class="poster-ui" font-size="9.5" font-weight="600" fill="${theme.textPrimary}">${esc(shortLbl)} (${hub.count})</text>
      </g>`;
    }

    const orderedPins = pinList.reverse();
    for (const item of orderedPins) {
      const p = item.person;
      const isRoot = p.id === rootId;
      const isSel = p.id === opts.selectedId;
      const r = isRoot || isSel ? 19 : (item.hops <= 2 ? 14.5 : 11.5);
      const { accent, tint } = personPalette(p, theme);
      const initials = initialsFor(p, opts.maskLiving, opts);
      const tmOpacity = tmSnap && item.tmInfo && item.tmInfo.status !== 'alive' ? 0.28 : 1;

      nodePositions[p.id] = { x: item.cx, y: item.cy, w: r * 2, h: r * 2 };
      if (isRoot) focusPoint = { x: item.cx, y: item.cy };

      const badgeTextCol = theme.isDark ? '#14201B' : (theme.fanRootText || '#FFFFFF');
      pinsSvg += `<g class="node-card" data-person-id="${esc(p.id)}" opacity="${tmOpacity}">
        <title>${esc(chartDisplayName(p, opts))} — ${esc(item.placeText)}</title>
        ${isRoot || isSel ? `<circle cx="${item.cx.toFixed(1)}" cy="${item.cy.toFixed(1)}" r="${r + 5}" fill="${theme.selectedGlow}"/>` : ''}
        <circle cx="${item.cx.toFixed(1)}" cy="${item.cy.toFixed(1)}" r="${r + 1.5}" fill="${theme.cardBg}" stroke="${isSel ? theme.selectedStroke : isRoot ? theme.accentGold : accent}" stroke-width="${isSel || isRoot ? 2.4 : 1.4}" filter="url(#cardShadow)"/>
        ${renderAvatarCircle(item.cx, item.cy, r - 0.5, p, initials, accent, tint, isRoot, opts.maskLiving)}
        ${isRoot || isSel ? `<g transform="translate(${item.cx.toFixed(1)}, ${(item.cy - r - 12).toFixed(1)})">
          <rect x="-64" y="-11" width="128" height="20" rx="10" fill="${theme.selectedStroke}"/>
          <text x="0" y="2.5" text-anchor="middle" class="poster-ui" font-size="10" font-weight="700" fill="${badgeTextCol}">${esc(truncate(chartDisplayName(p, opts), 18))}</text>
        </g>` : ''}
      </g>`;
    }
  }
  pinsSvg += '</g>';
  hubsSvg += '</g>';

  const modeLabels = { birth: 'Birthplaces', current: 'Residences & Now', burial: 'Cemeteries & Burials', latest: 'Residences & Havens', all: 'All Life & Migration Places' };
  const unitLabels = { cities: isShire ? 'realms & towns' : 'cities', regions: 'regions', countries: 'realms', heatmap: 'hotspots', people: 'places' };
  const questNote = isShire && questOverlay !== 'none'
    ? ` · ${questOverlay === 'both' ? 'Erebor + Ring Quests' : questOverlay === 'bilbo' ? 'Bilbo’s Quest' : 'Ring-Quest'}`
    : '';
  const legendText = `${modeLabels[filters.locationMode] || 'Birthplaces'} · ${meta.totalPeople} people · ${meta.bucketCount} ${unitLabels[filters.groupBy]}${filters.showFlows ? ` · ${arcs.length} migration ${arcs.length === 1 ? 'path' : 'paths'}` : ''}${questNote}`;
  const legendW = Math.min(640, Math.max(330, legendText.length * 6.3 + 44));
  const legendSvg = `<g transform="translate(${mapX + 18}, ${mapY + mapH - 42})">
    <rect x="0" y="0" width="${legendW}" height="28" rx="14" fill="${theme.cardBg}" fill-opacity="0.93" stroke="${theme.cardStroke}" stroke-width="1"/>
    <circle cx="16" cy="14" r="4.5" fill="${theme.accentGold}"/>
    <text x="28" y="18" class="poster-ui" font-size="11.2" font-weight="600" fill="${theme.textPrimary}">${esc(legendText)}</text>
  </g>`;

  const regionTitleSuffix = isShire && shireRegion !== 'all' ? ` (${MIDDLE_EARTH_REGIONS[shireRegion].label})` : '';
  const title = opts.customTitle?.trim() || `${modeLabels[filters.locationMode] || 'Birthplaces'} Atlas${regionTitleSuffix} — ${chartDisplayName(rootPerson, opts)}`;
  const subtitle = isShire
    ? `Interactive Shire & Middle-earth Atlas · Tap any portrait pin or switch realms above · ${tree.meta.treeName}`
    : `${modeLabels[filters.locationMode]} · ${tree.meta.treeName}`;

  return {
    svg: `${svgHeader(width, height, theme, title, subtitle, Boolean(opts.posterFrame))}${mapBackdrop}${arcsSvg}${pinsSvg}${hubsSvg}${legendSvg}</svg>`,
    width,
    height,
    preferFit: true,
    isShire,
    shireRegion,
    questOverlay,
    atlasData,
    focusPoint,
    nodePositions,
  };
}

export function renderChart(tree, rootId, options) {
  avatarClipSeq = 0;
  const opts = { ...options, _families: tree?.families || null };
  const theme = opts.customTheme
    ? buildCustomTheme(opts.customTheme)
    : (THEMES[opts.theme] || THEMES.parchment);
  const extraHelpers = {
    esc,
    truncate,
    chartDisplayName,
    svgHeader,
    renderPersonCard,
    renderPetCompanionTile,
    renderLensLegendSvg,
    connectorPath,
    connectorPathVertical,
    getNextClipId: () => ++avatarClipSeq,
  };
  switch (opts.view) {
    case 'fan':
      return renderFanChart(tree, rootId, opts, theme);
    case 'descendants':
      return renderDescendants(tree, rootId, opts, theme);
    case 'hourglass':
      return renderHourglass(tree, rootId, { ...opts, showSiblingPills: true }, theme);
    case 'map':
      return renderMigrationAtlas(tree, rootId, opts, theme);
    case 'timeline':
      return renderTimelineChart(tree, rootId, opts, theme, extraHelpers);
    case 'bowtie':
      return renderBowtieChart(tree, rootId, opts, theme, extraHelpers);
    case 'constellation':
      return renderExtendedFamilyChart(tree, rootId, opts, theme, extraHelpers);
    case 'pedigree':
    default:
      return renderPedigree(tree, rootId, opts, theme);
  }
}
