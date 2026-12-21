/**
 * renderer.js — Pure Vector SVG Diagram Renderer for Family Tree Studio.
 * Supports 4 dynamic interactive views:
 *   1) Classic Pedigree (Left-to-Right w/ Generation Headers & Vector Country Flags)
 *   2) Radial Fan Chart (180° / 270° / 360° — 3 to 8 generations, color-coded lineages)
 *   3) Hourglass View (Ancestors Left + Spouses & Descendants Right)
 *   4) Descendant Tree (Forward cascade from any ancestor through spouses & children)
 * Plus 4 archival print-ready themes.
 */

import { getParentPair, getSpousesAndChildren, displayName, formatLifespan } from './gedcom.js';
import { compactPlace, renderSvgFlag } from './places.js';
import { generationLabel } from './analytics.js';

export const THEMES = {
  parchment: {
    id: 'parchment',
    name: 'Heirloom Parchment',
    bg: '#FAF6EE',
    cardBg: '#FFFDF8',
    cardStroke: '#C8B99E',
    maleAccent: '#3D5F73',
    femaleAccent: '#9E5A58',
    neutralAccent: '#6C756B',
    selectedStroke: '#9A7B3E',
    lineColor: '#A9997D',
    textPrimary: '#1F2421',
    textSecondary: '#5A584F',
    textMuted: '#868072',
    headerBg: '#EFE7D6',
    headerText: '#4B4335',
    titleColor: '#222824',
    accentGold: '#9A7B3E',
    fanColors: ['#EFE5D2', '#E5ECE6', '#F2E3DF', '#E4E8F0'],
    fanRootBg: '#263832',
    fanRootText: '#FAF6EE',
  },
  archival: {
    id: 'archival',
    name: 'Classic Archival',
    bg: '#FFFFFF',
    cardBg: '#FFFFFF',
    cardStroke: '#CBD5E1',
    maleAccent: '#2B6CB0',
    femaleAccent: '#C55A7A',
    neutralAccent: '#64748B',
    selectedStroke: '#1D4ED8',
    lineColor: '#94A3B8',
    textPrimary: '#0F172A',
    textSecondary: '#475569',
    textMuted: '#64748B',
    headerBg: '#F1F5F9',
    headerText: '#334155',
    titleColor: '#0F172A',
    accentGold: '#2B6CB0',
    fanColors: ['#EBF4FF', '#EDF7ED', '#FDF0F3', '#F3F0FA'],
    fanRootBg: '#1E3A5F',
    fanRootText: '#FFFFFF',
  },
  emerald: {
    id: 'emerald',
    name: 'Emerald Heritage',
    bg: '#13241F',
    cardBg: '#F9F5EB',
    cardStroke: '#C5A55A',
    maleAccent: '#1F5C48',
    femaleAccent: '#8C4D46',
    neutralAccent: '#5C6B63',
    selectedStroke: '#D4B263',
    lineColor: '#C5A55A',
    textPrimary: '#18241F',
    textSecondary: '#4B5650',
    textMuted: '#727B74',
    headerBg: '#1E372F',
    headerText: '#EAD9A8',
    titleColor: '#F5EBD0',
    accentGold: '#D4B263',
    fanColors: ['#214137', '#294A3E', '#1D3930', '#2D4F43'],
    fanTextOverride: '#F6EFE0',
    fanSubOverride: '#C7D3CC',
    fanRootBg: '#C5A55A',
    fanRootText: '#13241F',
  },
  ink: {
    id: 'ink',
    name: 'Crisp Print Ink',
    bg: '#FFFFFF',
    cardBg: '#FFFFFF',
    cardStroke: '#475569',
    maleAccent: '#1E293B',
    femaleAccent: '#475569',
    neutralAccent: '#64748B',
    selectedStroke: '#0F172A',
    lineColor: '#64748B',
    textPrimary: '#09090B',
    textSecondary: '#3F3F46',
    textMuted: '#71717A',
    headerBg: '#F4F4F5',
    headerText: '#18181B',
    titleColor: '#09090B',
    accentGold: '#18181B',
    fanColors: ['#F4F4F5', '#FAFAFA', '#E4E4E7', '#F8FAFC'],
    fanRootBg: '#18181B',
    fanRootText: '#FFFFFF',
  },
};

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

function sexAccent(person, theme) {
  if (!person) return theme.neutralAccent;
  if (person.sex === 'M') return theme.maleAccent;
  if (person.sex === 'F') return theme.femaleAccent;
  return theme.neutralAccent;
}

function svgHeader(width, height, theme, title, subtitle) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" data-theme="${theme.id}">
  <defs>
    <filter id="cardShadow" x="-6%" y="-6%" width="114%" height="118%">
      <feDropShadow dx="0" dy="2" stdDeviation="2.5" flood-color="#000000" flood-opacity="0.08"/>
    </filter>
    <style>
      .poster-title { font-family: 'Newsreader', 'Cormorant Garamond', Georgia, serif; }
      .poster-ui { font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
      .poster-mono { font-family: 'JetBrains Mono', ui-monospace, monospace; }
      .node-card { cursor: pointer; }
      .node-card:hover .card-frame { stroke-width: 2.4; }
      .fan-slice { cursor: pointer; transition: opacity 120ms ease; }
      .fan-slice:hover { opacity: 0.9; }
    </style>
  </defs>
  <rect x="0" y="0" width="${width}" height="${height}" fill="${theme.bg}"/>
  <rect x="18" y="18" width="${width - 36}" height="${height - 36}" rx="6" fill="none" stroke="${theme.accentGold}" stroke-opacity="0.35" stroke-width="1.2"/>
  <rect x="24" y="24" width="${width - 48}" height="${height - 48}" rx="4" fill="none" stroke="${theme.accentGold}" stroke-opacity="0.18" stroke-width="0.8"/>
  <text x="${width / 2}" y="72" text-anchor="middle" class="poster-title" font-size="34" font-weight="600" fill="${theme.titleColor}" letter-spacing="0.4">${esc(title)}</text>
  <text x="${width / 2}" y="96" text-anchor="middle" class="poster-ui" font-size="12.5" fill="${theme.id === 'emerald' ? '#C7D3CC' : theme.textMuted}" letter-spacing="1.4">${esc(subtitle.toUpperCase())}</text>`;
}

/**
 * Renders a crisp, legible individual card at (x, y) with width w and height h.
 */
function renderPersonCard(person, x, y, w, h, opts, theme, isRoot = false, isSelected = false) {
  const accent = sexAccent(person, theme);
  const borderCol = isSelected ? theme.selectedStroke : isRoot ? accent : theme.cardStroke;
  const borderW = isSelected ? 2.6 : isRoot ? 2.0 : 1.2;
  const compact = h < 54;
  const ultraCompact = h < 38;

  if (!person) {
    return `<g opacity="0.48">
      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${theme.cardBg}" stroke="${theme.cardStroke}" stroke-dasharray="4 3" stroke-width="1"/>
      <text x="${x + 12}" y="${y + h / 2 + 4}" class="poster-ui" font-size="${ultraCompact ? 9.5 : 11}" font-style="italic" fill="${theme.textMuted}">Unknown Ancestor</text>
    </g>`;
  }

  const masked = opts.maskLiving && person.isLiving;
  const name = displayName(person, opts.maskLiving);
  const showFlag = opts.showFlags && !masked && Boolean(person.origin.countryCode);
  const flagW = ultraCompact ? 16 : 20;
  const flagH = ultraCompact ? 10 : 13;

  const textLeft = x + 11;
  const rightPad = showFlag ? flagW + 14 : 10;
  const maxNameChars = Math.max(12, Math.floor((w - 11 - rightPad) / (ultraCompact ? 6.2 : compact ? 6.8 : 7.4)));

  let content = '';
  if (ultraCompact) {
    const life = opts.showDates ? formatLifespan(person, opts.maskLiving) : '';
    const line1 = life ? `${truncate(name, maxNameChars - 8)} (${life})` : truncate(name, maxNameChars);
    content += `<text x="${textLeft}" y="${y + h / 2 + 3.5}" class="poster-ui" font-size="10.2" font-weight="600" fill="${theme.textPrimary}">${esc(line1)}</text>`;
    if (showFlag) {
      content += renderSvgFlag(person.origin.countryCode, x + w - flagW - 7, y + (h - flagH) / 2, flagW, flagH);
    }
  } else if (compact) {
    const life = opts.showDates ? formatLifespan(person, opts.maskLiving) : '';
    const pl = opts.showPlaces && !masked ? compactPlace(person.birth?.place || '', 28) : '';
    const sub = [life, pl].filter(Boolean).join(' · ');
    content += `<text x="${textLeft}" y="${y + 18}" class="poster-ui" font-size="11.5" font-weight="700" fill="${theme.textPrimary}">${esc(truncate(name, maxNameChars))}</text>`;
    if (sub) {
      content += `<text x="${textLeft}" y="${y + 34}" class="poster-ui" font-size="9.6" fill="${theme.textSecondary}">${esc(truncate(sub, Math.floor((w - 20) / 5.4)))}</text>`;
    }
    if (showFlag) {
      content += renderSvgFlag(person.origin.countryCode, x + w - flagW - 8, y + 8, flagW, flagH);
    }
  } else {
    // Rich full archival card!
    content += `<text x="${textLeft}" y="${y + 21}" class="poster-title" font-size="14" font-weight="700" fill="${theme.textPrimary}">${esc(truncate(name, maxNameChars))}</text>`;
    let curY = y + 37;
    if (opts.showDates) {
      const bStr = masked ? 'Living' : (person.birth?.date?.display ? `b. ${person.birth.date.display}` : (person.birth?.date?.year ? `b. ${person.birth.date.year}` : ''));
      const dStr = masked ? '' : (person.death?.date?.display ? `d. ${person.death.date.display}` : (person.death?.date?.year ? `d. ${person.death.date.year}` : ''));
      const lineB = bStr || (!dStr ? formatLifespan(person, opts.maskLiving) : '');
      if (lineB) {
        content += `<text x="${textLeft}" y="${curY}" class="poster-ui" font-size="10.2" fill="${theme.textSecondary}">${esc(truncate(lineB, 34))}</text>`;
        curY += 14;
      }
      if (dStr && curY < y + h - 8) {
        content += `<text x="${textLeft}" y="${curY}" class="poster-ui" font-size="10.2" fill="${theme.textSecondary}">${esc(truncate(dStr, 34))}</text>`;
        curY += 14;
      }
    }
    if (opts.showPlaces && !masked && curY < y + h - 4) {
      const pl = compactPlace(person.birth?.place || person.death?.place || '', 32);
      if (pl) {
        content += `<text x="${textLeft}" y="${curY}" class="poster-ui" font-size="9.6" fill="${theme.textMuted}">${esc(pl)}</text>`;
      }
    }
    if (showFlag) {
      content += renderSvgFlag(person.origin.countryCode, x + w - flagW - 9, y + 9, flagW, flagH);
    }
    if (opts.showSources && !masked && h >= 62) {
      const hasSrc = person.citationCount > 0;
      const badgeTxt = hasSrc ? `${person.citationCount} src` : 'no src';
      const bx = x + w - 46;
      const by = y + h - 18;
      content += `<rect x="${bx}" y="${by}" width="38" height="13" rx="6.5" fill="${hasSrc ? 'rgba(22,155,98,0.12)' : 'rgba(217,119,6,0.14)'}"/>
      <text x="${bx + 19}" y="${by + 9.5}" text-anchor="middle" class="poster-mono" font-size="7.8" font-weight="600" fill="${hasSrc ? '#157A4F' : '#B45309'}">${badgeTxt}</text>`;
    }
  }

  return `<g class="node-card" data-person-id="${esc(person.id)}" filter="url(#cardShadow)">
    <rect class="card-frame" x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${theme.cardBg}" stroke="${borderCol}" stroke-width="${borderW}"/>
    <rect x="${x}" y="${y}" width="4.5" height="${h}" rx="2" fill="${accent}"/>
    ${content}
  </g>`;
}

/**
 * VIEW 1: Classic Left-to-Right Pedigree Chart with generation headers & country flags.
 */
function renderPedigree(tree, rootId, opts, theme) {
  const maxGen = Math.max(2, Math.min(6, opts.generations || 4)); // 0..maxGen (e.g. 4 = 5 columns, 16 leaves)
  const cols = maxGen + 1;

  // Dynamic card dimensions based on depth so even 6 generations (64 leaf slots) stay crisp & readable
  const cardW = maxGen >= 5 ? 204 : 230;
  const colGap = maxGen >= 5 ? 42 : 52;
  const leafCardH = maxGen <= 3 ? 82 : maxGen === 4 ? 64 : maxGen === 5 ? 42 : 28;
  const leafGap = maxGen <= 3 ? 16 : maxGen === 4 ? 12 : maxGen === 5 ? 8 : 5;

  const leafSlots = Math.pow(2, maxGen);
  const topOffset = opts.showHeaders ? 156 : 124;
  const bottomPad = 60;
  const sidePad = 56;

  const contentH = leafSlots * leafCardH + (leafSlots - 1) * leafGap;
  const width = sidePad * 2 + cols * cardW + (cols - 1) * colGap;
  const height = topOffset + contentH + bottomPad;

  const rootPerson = tree.individuals.get(rootId);
  const title = opts.customTitle?.trim() || `Ancestors of ${displayName(rootPerson, opts.maskLiving)}`;
  const subtitle = `${maxGen + 1}-Generation Pedigree Chart · ${tree.meta.treeName}`;

  // Build binary Ahnentafel tree slots: index 1 = root, 2*k = father, 2*k+1 = mother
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

  // Compute exact (x, y, h) for every slot (parents vertically centered over their children in reverse? No, each person vertically centered between their Father & Mother!)
  const pos = new Map();
  for (let g = maxGen; g >= 0; g--) {
    const start = Math.pow(2, g);
    const count = Math.pow(2, g);
    const x = sidePad + g * (cardW + colGap);
    const h = g === maxGen ? leafCardH : Math.min(84, Math.max(leafCardH, leafCardH * 1.25));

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
      pos.set(idx, { x, y: cy - h / 2, cy, w: cardW, h });
    }
  }

  let body = '';

  // Generation Column Headers (just like pedigree-chart-1.gif!)
  if (opts.showHeaders) {
    for (let g = 0; g <= maxGen; g++) {
      const x = sidePad + g * (cardW + colGap);
      const label = generationLabel(g);
      body += `<g>
        <rect x="${x}" y="114" width="${cardW}" height="24" rx="4" fill="${theme.headerBg}" stroke="${theme.cardStroke}" stroke-opacity="0.5" stroke-width="0.9"/>
        <text x="${x + cardW / 2}" y="130" text-anchor="middle" class="poster-ui" font-size="10.5" font-weight="600" fill="${theme.headerText}">${esc(label)}</text>
      </g>`;
    }
  }

  // Orthogonal bracket connectors (only draw when either person or parent exists)
  let linesSvg = '<g fill="none" stroke="' + theme.lineColor + '" stroke-width="1.35">';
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
      const midX = x1 + colGap * 0.5;
      const x2 = fp.x;

      if (fP || mP || opts.showEmptySlots) {
        linesSvg += `<path d="M ${x1} ${cp.cy} H ${midX}"/>`;
        if (fP || opts.showEmptySlots) {
          linesSvg += `<path d="M ${midX} ${cp.cy} V ${fp.cy} H ${x2}"/>`;
        }
        if (mP || opts.showEmptySlots) {
          linesSvg += `<path d="M ${midX} ${cp.cy} V ${mp.cy} H ${x2}"/>`;
        }
      }
    }
  }
  linesSvg += '</g>';

  // Cards
  let cardsSvg = '<g>';
  for (let g = 0; g <= maxGen; g++) {
    const start = Math.pow(2, g);
    const end = Math.pow(2, g + 1);
    for (let idx = start; idx < end; idx++) {
      const person = nodes.get(idx);
      if (!person && g > 1 && !opts.showEmptySlots) continue;
      // Show missing immediate parents lightly so users see research gaps clearly
      if (!person && g > 0 && !nodes.get(Math.floor(idx / 2))) continue;
      const p = pos.get(idx);
      cardsSvg += renderPersonCard(person, p.x, p.y, p.w, p.h, opts, theme, idx === 1, person?.id === opts.selectedId);
    }
  }
  cardsSvg += '</g>';

  return {
    svg: `${svgHeader(width, height, theme, title, subtitle)}${body}${linesSvg}${cardsSvg}</svg>`,
    width,
    height,
  };
}

/**
 * VIEW 2: Radial Fan Chart (180° / 270° / 360°) — fits 3 to 8 generations elegantly on one poster!
 */
function renderFanChart(tree, rootId, opts, theme) {
  const maxGen = Math.max(3, Math.min(8, opts.generations || 5));
  const arcDeg = opts.fanAngle || 240; // 180, 240, or 360

  // Dynamic radii so outer rings have generous room for names
  const innerR = 72;
  const ringWidths = [];
  for (let g = 1; g <= maxGen; g++) {
    if (g <= 2) ringWidths.push(86);
    else if (g <= 4) ringWidths.push(82);
    else if (g === 5) ringWidths.push(96);
    else if (g === 6) ringWidths.push(110);
    else ringWidths.push(118);
  }
  const outerR = innerR + ringWidths.reduce((a, b) => a + b, 0);

  const margin = 84;
  const width = outerR * 2 + margin * 2;
  const titleSpace = 115;
  const cx = width / 2;
  const cy = titleSpace + outerR + 14;
  const lowerRad = Math.max(0, ((arcDeg - 180) / 2) * Math.PI / 180);
  const bottomReach = arcDeg <= 185 ? innerR + 24 : Math.max(innerR + 24, Math.sin(lowerRad) * outerR);
  const height = Math.round(cy + bottomReach + 72);

  const rootPerson = tree.individuals.get(rootId);
  const title = opts.customTitle?.trim() || `Ancestors of ${displayName(rootPerson, opts.maskLiving)}`;
  const subtitle = `${maxGen + 1}-Generation Radial Fan Chart · ${arcDeg}° Layout`;

  // Collect Ahnentafel map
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

  // Angles: centered straight up (-90° in standard SVG coords)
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

      // Color by top-level grandparent quadrant (4 family lineages!)
      const quad = Math.min(3, Math.floor((i / count) * 4));
      const baseFill = person ? theme.fanColors[quad] : (theme.id === 'emerald' ? '#193029' : '#F4F2EC');
      const strokeCol = person?.id === opts.selectedId ? theme.selectedStroke : theme.cardStroke;
      const strokeW = person?.id === opts.selectedId ? 2.6 : 0.9;
      const fillOpacity = person ? 1 : 0.45;

      const d = wedgePath(r0, r1, a0, a1);
      const clickAttr = person ? `class="fan-slice" data-person-id="${esc(person.id)}"` : '';
      wedgesSvg += `<g ${clickAttr}><path d="${d}" fill="${baseFill}" fill-opacity="${fillOpacity}" stroke="${strokeCol}" stroke-width="${strokeW}"/>`;

      if (person) {
        const name = displayName(person, opts.maskLiving);
        const life = opts.showDates ? formatLifespan(person, opts.maskLiving) : '';
        const textFill = theme.fanTextOverride || theme.textPrimary;
        const subFill = theme.fanSubOverride || theme.textSecondary;

        const rMid = (r0 + r1) / 2;
        const arcLen = (step * Math.PI / 180) * rMid;
        const radialMode = g >= 5 || arcLen < 68;

        if (!radialMode) {
          // Tangential text (parallel to arc — right-side up!)
          const pos = polar(rMid, midA);
          let rot = midA + 90;
          // Flip bottom-half labels so they are never upside down
          const normRot = ((rot % 360) + 360) % 360;
          if (normRot > 90 && normRot < 270) rot += 180;

          const fSize = g === 1 ? 13.5 : g === 2 ? 12 : g === 3 ? 10.5 : 9.4;
          const maxCh = Math.max(10, Math.floor(arcLen / (fSize * 0.62)));
          wedgesSvg += `<g transform="translate(${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}) rotate(${rot.toFixed(1)})">
            <text x="0" y="${life ? -3 : 4}" text-anchor="middle" class="poster-ui" font-size="${fSize}" font-weight="700" fill="${textFill}">${esc(truncate(name, maxCh))}</text>
            ${life ? `<text x="0" y="11" text-anchor="middle" class="poster-ui" font-size="${Math.max(8, fSize - 2)}" fill="${subFill}">${esc(life)}</text>` : ''}
          </g>`;
        } else {
          // Radial text (along spoke — fits 6-8 generations cleanly!)
          const pos = polar(rMid, midA);
          let rot = midA;
          const norm = ((rot % 360) + 360) % 360;
          if (norm > 90 && norm < 270) rot += 180;

          const fSize = g <= 5 ? 9.5 : g === 6 ? 8.0 : g === 7 ? 6.6 : 5.4;
          const maxCh = Math.max(10, Math.floor((r1 - r0 - 10) / (fSize * 0.56)));
          const label = g <= 6 && life ? `${truncate(name, maxCh - 7)} (${life.replace(/\s+/g, '')})` : truncate(name, maxCh);
          wedgesSvg += `<g transform="translate(${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}) rotate(${rot.toFixed(1)})">
            <text x="0" y="${fSize * 0.34}" text-anchor="middle" class="poster-ui" font-size="${fSize}" font-weight="600" fill="${textFill}">${esc(label)}</text>
          </g>`;
        }
      }

      wedgesSvg += '</g>';
    }
  }

  // Center Root Medallion
  const rootName = displayName(rootPerson, opts.maskLiving);
  const rootLife = opts.showDates ? formatLifespan(rootPerson, opts.maskLiving) : '';
  const nameWords = rootName.split(' ');
  const line1 = nameWords.length > 2 ? nameWords.slice(0, 2).join(' ') : (nameWords[0] || rootName);
  const line2 = nameWords.length > 2 ? nameWords.slice(2).join(' ') : (nameWords[1] || '');

  wedgesSvg += `<g class="fan-slice" data-person-id="${esc(rootPerson?.id || '')}">
    <circle cx="${cx}" cy="${cy}" r="${innerR - 3}" fill="${theme.fanRootBg}" stroke="${theme.accentGold}" stroke-width="2.5"/>
    <text x="${cx}" y="${cy - (line2 ? 8 : 0)}" text-anchor="middle" class="poster-title" font-size="14" font-weight="700" fill="${theme.fanRootText}">${esc(truncate(line1, 16))}</text>
    ${line2 ? `<text x="${cx}" y="${cy + 9}" text-anchor="middle" class="poster-title" font-size="14" font-weight="700" fill="${theme.fanRootText}">${esc(truncate(line2, 16))}</text>` : ''}
    ${rootLife ? `<text x="${cx}" y="${cy + 26}" text-anchor="middle" class="poster-ui" font-size="9.5" fill="${theme.fanRootText}" fill-opacity="0.82">${esc(rootLife)}</text>` : ''}
  </g>`;

  wedgesSvg += '</g>';

  return {
    svg: `${svgHeader(width, height, theme, title, subtitle)}${wedgesSvg}</svg>`,
    width,
    height,
  };
}

/**
 * Helper to recursively build a neat laid-out descendant tree (left-to-right or right-to-left).
 */
function buildDescendantLayout(tree, personId, maxDepth, depth = 0, seen = new Set()) {
  if (!personId || seen.has(personId) || depth > maxDepth) return null;
  const nextSeen = new Set(seen);
  nextSeen.add(personId);
  const person = tree.individuals.get(personId);
  if (!person) return null;

  const groups = getSpousesAndChildren(person, tree.families, tree.individuals);
  const spouses = groups.map(g => g.spouse).filter(Boolean);
  const children = [];
  if (depth < maxDepth) {
    for (const g of groups) {
      for (const ch of g.children) {
        const sub = buildDescendantLayout(tree, ch.id, maxDepth, depth + 1, nextSeen);
        if (sub) children.push(sub);
      }
    }
  }
  return { person, spouses, children, depth };
}

/**
 * VIEW 3: Descendant Tree (flows left-to-right from any selected ancestor through spouses & children)
 */
function renderDescendants(tree, rootId, opts, theme) {
  const maxDepth = Math.max(1, Math.min(6, opts.generations || 4));
  const rootNode = buildDescendantLayout(tree, rootId, maxDepth);
  const rootPerson = tree.individuals.get(rootId);

  const cardW = 224;
  const cardH = 68;
  const spouseGap = 8;
  const colGap = 54;
  const rowGap = 16;

  function unitHeight(node) {
    const selfH = cardH + (node.spouses.length > 0 ? node.spouses.length * (44 + spouseGap) : 0);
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

  const sidePad = 60;
  const topOffset = 132;
  const width = Math.max(820, sidePad * 2 + (maxD + 1) * cardW + maxD * colGap);
  const height = Math.max(520, topOffset + totalH + 70);

  let linesSvg = `<g fill="none" stroke="${theme.lineColor}" stroke-width="1.4">`;
  let cardsSvg = '<g>';

  function drawNode(node, topY) {
    const x = sidePad + node.depth * (cardW + colGap);
    const selfH = cardH + node.spouses.length * (44 + spouseGap);
    const y = topY + (node.subH - selfH) / 2;
    const cy = y + cardH / 2;

    cardsSvg += renderPersonCard(node.person, x, y, cardW, cardH, opts, theme, node.depth === 0, node.person.id === opts.selectedId);

    // Draw spouse pill cards cleanly underneath primary card
    let sy = y + cardH + spouseGap;
    for (const sp of node.spouses) {
      linesSvg += `<path d="M ${x + 18} ${y + cardH} V ${sy + 22} H ${x + 26}" stroke-dasharray="3 2"/>`;
      cardsSvg += renderPersonCard(sp, x + 22, sy, cardW - 22, 44, opts, theme, false, sp.id === opts.selectedId);
      sy += 44 + spouseGap;
    }

    if (node.children.length > 0) {
      const chTotal = node.children.reduce((acc, c) => acc + c.subH, 0) + (node.children.length - 1) * rowGap;
      let curTop = topY + (node.subH - chTotal) / 2;
      const midX = x + cardW + colGap * 0.5;
      const childYs = [];

      for (const ch of node.children) {
        const childCy = drawNode(ch, curTop);
        childYs.push(childCy);
        curTop += ch.subH + rowGap;
      }

      linesSvg += `<path d="M ${x + cardW} ${cy} H ${midX}"/>`;
      const minY = Math.min(cy, ...childYs);
      const maxY = Math.max(cy, ...childYs);
      linesSvg += `<path d="M ${midX} ${minY} V ${maxY}"/>`;
      for (const chy of childYs) {
        linesSvg += `<path d="M ${midX} ${chy} H ${x + cardW + colGap}"/>`;
      }
    }
    return cy;
  }

  if (rootNode) drawNode(rootNode, topOffset);
  linesSvg += '</g>';
  cardsSvg += '</g>';

  const title = opts.customTitle?.trim() || `Descendants of ${displayName(rootPerson, opts.maskLiving)}`;
  const subtitle = `Up to ${maxDepth + 1} Generations Forward · ${tree.meta.treeName}`;

  return {
    svg: `${svgHeader(width, height, theme, title, subtitle)}${linesSvg}${cardsSvg}</svg>`,
    width,
    height,
  };
}

/**
 * VIEW 4: Hourglass View — Ancestors flowing LEFT + Focus Person & Spouse(s) in CENTER + Descendants flowing RIGHT!
 */
function renderHourglass(tree, rootId, opts, theme) {
  const halfGen = Math.max(2, Math.min(4, opts.generations || 3));
  const rootPerson = tree.individuals.get(rootId);

  const cardW = 216;
  const cardH = 66;
  const colGap = 44;
  const rowGap = 14;

  // Build ancestor binary tree (flowing LEFT from center!)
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
  const descRoot = buildDescendantLayout(tree, rootId, halfGen);

  function descHeight(node) {
    if (!node) return 0;
    const selfH = cardH + node.spouses.length * 52;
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

  const sidePad = 60;
  const topOffset = 148;
  const totalCols = leftCols + 1 + rightCols;
  const width = Math.max(920, sidePad * 2 + totalCols * cardW + Math.max(0, totalCols - 1) * colGap);
  const bodyH = Math.max(leftH, rightH, 260);
  const height = topOffset + bodyH + 76;

  const centerColX = sidePad + leftCols * (cardW + colGap);
  const centerY = topOffset + bodyH / 2;

  let headerBadges = '';
  if (leftCols > 0) {
    headerBadges += `<text x="${sidePad + (leftCols * (cardW + colGap)) / 2 - colGap / 2}" y="126" text-anchor="middle" class="poster-ui" font-size="11" font-weight="600" fill="${theme.headerText}" letter-spacing="1">← ANCESTORS</text>`;
  }
  headerBadges += `<text x="${centerColX + cardW / 2}" y="126" text-anchor="middle" class="poster-ui" font-size="11" font-weight="700" fill="${theme.accentGold}" letter-spacing="1">FOCUS</text>`;
  if (rightCols > 0) {
    headerBadges += `<text x="${centerColX + cardW + colGap + (rightCols * (cardW + colGap)) / 2 - colGap / 2}" y="126" text-anchor="middle" class="poster-ui" font-size="11" font-weight="600" fill="${theme.headerText}" letter-spacing="1">DESCENDANTS →</text>`;
  }

  let linesSvg = `<g fill="none" stroke="${theme.lineColor}" stroke-width="1.4">`;
  let cardsSvg = '<g>';

  // Draw center focus person + spouses
  const rootY = centerY - cardH / 2;
  cardsSvg += renderPersonCard(rootPerson, centerColX, rootY, cardW, cardH, opts, theme, true, rootPerson?.id === opts.selectedId);

  if (descRoot?.spouses?.length) {
    let sy = rootY + cardH + 10;
    for (const sp of descRoot.spouses) {
      linesSvg += `<path d="M ${centerColX + 18} ${rootY + cardH} V ${sy + 22} H ${centerColX + 24}" stroke-dasharray="3 2"/>`;
      cardsSvg += renderPersonCard(sp, centerColX + 20, sy, cardW - 20, 44, opts, theme, false, sp.id === opts.selectedId);
      sy += 52;
    }
  }

  // Draw Ancestors flowing LEFT
  function drawAncBranch(node, topY) {
    const x = centerColX - node.depth * (cardW + colGap);
    const cy = topY + node.subH / 2;
    if (node.depth > 0) {
      cardsSvg += renderPersonCard(node.person, x, cy - cardH / 2, cardW, cardH, opts, theme, false, node.person.id === opts.selectedId);
    }
    if (node.parents.length > 0) {
      const pTotal = node.parents.reduce((a, p) => a + p.subH, 0) + (node.parents.length - 1) * rowGap;
      let curT = cy - pTotal / 2;
      const midX = x - colGap * 0.5;
      const pYs = [];
      for (const par of node.parents) {
        const pCy = drawAncBranch(par, curT);
        pYs.push(pCy);
        curT += par.subH + rowGap;
      }
      const startY = node.depth === 0 ? centerY : cy;
      linesSvg += `<path d="M ${x} ${startY} H ${midX}"/>`;
      linesSvg += `<path d="M ${midX} ${Math.min(startY, ...pYs)} V ${Math.max(startY, ...pYs)}"/>`;
      for (const py of pYs) {
        linesSvg += `<path d="M ${midX} ${py} H ${x - colGap}"/>`;
      }
    }
    return cy;
  }

  if (ancRoot) drawAncBranch(ancRoot, centerY - ancRoot.subH / 2);

  // Draw Descendants flowing RIGHT
  function drawDescBranch(node, topY) {
    const x = centerColX + node.depth * (cardW + colGap);
    const selfH = cardH + node.spouses.length * 52;
    const y = topY + (node.subH - selfH) / 2;
    const cy = y + cardH / 2;

    if (node.depth > 0) {
      cardsSvg += renderPersonCard(node.person, x, y, cardW, cardH, opts, theme, false, node.person.id === opts.selectedId);
      let sy = y + cardH + 8;
      for (const sp of node.spouses) {
        linesSvg += `<path d="M ${x + 16} ${y + cardH} V ${sy + 20} H ${x + 22}" stroke-dasharray="3 2"/>`;
        cardsSvg += renderPersonCard(sp, x + 18, sy, cardW - 18, 42, opts, theme, false, sp.id === opts.selectedId);
        sy += 50;
      }
    }

    if (node.children.length > 0) {
      const cTotal = node.children.reduce((a, c) => a + c.subH, 0) + (node.children.length - 1) * rowGap;
      let curT = (node.depth === 0 ? centerY : cy) - cTotal / 2;
      const midX = x + cardW + colGap * 0.5;
      const cYs = [];
      for (const ch of node.children) {
        const cCy = drawDescBranch(ch, curT);
        cYs.push(cCy);
        curT += ch.subH + rowGap;
      }
      const startY = node.depth === 0 ? centerY : cy;
      linesSvg += `<path d="M ${x + cardW} ${startY} H ${midX}"/>`;
      linesSvg += `<path d="M ${midX} ${Math.min(startY, ...cYs)} V ${Math.max(startY, ...cYs)}"/>`;
      for (const cCy of cYs) {
        linesSvg += `<path d="M ${midX} ${cCy} H ${x + cardW + colGap}"/>`;
      }
    }
    return cy;
  }

  if (descRoot) drawDescBranch(descRoot, centerY - descRoot.subH / 2);

  linesSvg += '</g>';
  cardsSvg += '</g>';

  const title = opts.customTitle?.trim() || `Family Hourglass of ${displayName(rootPerson, opts.maskLiving)}`;
  const subtitle = `Ancestors & Descendants · ${tree.meta.treeName}`;

  return {
    svg: `${svgHeader(width, height, theme, title, subtitle)}${headerBadges}${linesSvg}${cardsSvg}</svg>`,
    width,
    height,
  };
}

export function renderChart(tree, rootId, options) {
  const theme = THEMES[options.theme] || THEMES.parchment;
  switch (options.view) {
    case 'fan':
      return renderFanChart(tree, rootId, options, theme);
    case 'descendants':
      return renderDescendants(tree, rootId, options, theme);
    case 'hourglass':
      return renderHourglass(tree, rootId, options, theme);
    case 'pedigree':
    default:
      return renderPedigree(tree, rootId, options, theme);
  }
}
