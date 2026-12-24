/**
 * extra-views.js — Additional Interactive Vector SVG Views for Family Tree Studio:
 *   1) Lifespan Timeline ("Who Was Alive Together" — Gantt lifespan bars + overlap band + historical milestones + pet bars)
 *   2) Couple's Bowtie Dual Pedigree (Partner A ancestors LEFT + Couple/Kids/Pets CENTER + Partner B ancestors RIGHT)
 *   3) Extended Family & Cousins Wall (Grandparents, Parents, Aunts/Uncles, Siblings, Spouses, Cousins, Nieces/Nephews + Pet Tiles)
 */

import {
  getParentPair,
  getSpousesAndChildren,
  getStepChildrenForPerson,
  getHalfSiblingsForPerson,
  getStepSiblingsForPerson,
  formatLifespan,
} from '../core/gedcom-parser.js';
import { computeKinshipPath, computeLifeOverlap } from '../core/kinship-path.js';
import { resolvePersonLens } from '../core/chart-lenses.js';

function birthYearOf(p) {
  if (Number.isFinite(p?.birth?.date?.year)) return p.birth.date.year;
  return Number.isFinite(p?.birthYear) ? p.birthYear : null;
}

function deathYearOf(p) {
  if (Number.isFinite(p?.death?.date?.year)) return p.death.date.year;
  return Number.isFinite(p?.deathYear) ? p.deathYear : null;
}

function getSiblings(tree, person) {
  if (!tree || !person) return [];
  const seen = new Set([person.id]);
  const out = [];
  for (const fid of person.famc || []) {
    const fam = tree.families.get(fid);
    if (!fam) continue;
    for (const cid of fam.children || []) {
      if (seen.has(cid)) continue;
      const sib = tree.individuals.get(cid);
      if (sib) {
        seen.add(cid);
        out.push(sib);
      }
    }
  }
  out.sort((a, b) => (birthYearOf(a) ?? 9999) - (birthYearOf(b) ?? 9999));
  return out;
}

function collectHouseholdPets(person, spouses = [], maxPets = 2) {
  const seen = new Set();
  const out = [];
  for (const owner of [person, ...(spouses || [])]) {
    if (!owner || !Array.isArray(owner.pets)) continue;
    for (const pt of owner.pets) {
      const key = `${(pt.id || pt.name || '').toLowerCase()}`;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({ pet: pt, ownerId: owner.id });
      if (out.length >= maxPets) return out;
    }
  }
  return out;
}

function estimateSpan(person, refYear, isShire) {
  const b = birthYearOf(person);
  const d = deathYearOf(person);
  if (b == null && d == null) return null;
  const start = b != null ? b : Math.max(isShire ? 1100 : 1700, d - 72);
  let end;
  let estimatedEnd = false;
  if (d != null) {
    end = Math.max(start + 1, d);
  } else if (person?.isLiving) {
    end = Math.max(start + 1, refYear);
    estimatedEnd = true;
  } else {
    end = Math.min(refYear, start + (isShire ? 90 : 78));
    estimatedEnd = true;
  }
  return { start, end, exactBirth: b != null, exactDeath: d != null, estimatedEnd };
}

/**
 * VIEW 6: Lifespan Timeline ("Who Was Alive Together")
 */
export function renderTimelineChart(tree, rootId, opts, theme, helpers) {
  const { esc, truncate, chartDisplayName, svgHeader, renderLensLegendSvg, getNextClipId } = helpers;
  const rootPerson = tree.individuals.get(rootId) || [...tree.individuals.values()][0];
  const maxHops = Math.max(2, Math.min(5, opts.generations ?? 3));
  const maxPeople = Math.min(42, 14 + maxHops * 7);

  // BFS local family network around focus person
  const visited = new Set();
  const queue = rootPerson ? [{ id: rootPerson.id, hop: 0 }] : [];
  const collected = [];
  while (queue.length > 0 && collected.length < maxPeople) {
    const cur = queue.shift();
    if (visited.has(cur.id)) continue;
    visited.add(cur.id);
    const p = tree.individuals.get(cur.id);
    if (!p) continue;
    collected.push({ person: p, hop: cur.hop });
    if (cur.hop >= maxHops) continue;

    for (const fid of p.famc || []) {
      const fam = tree.families.get(fid);
      if (!fam) continue;
      if (fam.husb && !visited.has(fam.husb)) queue.push({ id: fam.husb, hop: cur.hop + 1 });
      if (fam.wife && !visited.has(fam.wife)) queue.push({ id: fam.wife, hop: cur.hop + 1 });
      for (const cid of fam.children || []) {
        if (!visited.has(cid)) queue.push({ id: cid, hop: cur.hop + 1 });
      }
    }
    for (const fid of p.fams || []) {
      const fam = tree.families.get(fid);
      if (!fam) continue;
      if (fam.husb && !visited.has(fam.husb)) queue.push({ id: fam.husb, hop: cur.hop + 1 });
      if (fam.wife && !visited.has(fam.wife)) queue.push({ id: fam.wife, hop: cur.hop + 1 });
      for (const cid of fam.children || []) {
        if (!visited.has(cid)) queue.push({ id: cid, hop: cur.hop + 1 });
      }
    }
  }

  const knownBirths = collected.map(x => birthYearOf(x.person)).filter(Number.isFinite);
  const isShire = Boolean(
    knownBirths.length > 0 &&
    Math.max(...knownBirths) < 1600
  );
  const refYear = isShire
    ? Math.max(1425, ...collected.map(x => deathYearOf(x.person) || (birthYearOf(x.person) ? birthYearOf(x.person) + 65 : 0)))
    : new Date().getFullYear();

  const items = [];
  for (const entry of collected) {
    const masked = Boolean(opts.maskLiving && entry.person.isLiving);
    if (masked) continue;
    const span = estimateSpan(entry.person, refYear, isShire);
    if (!span) continue;
    const kin = rootPerson ? computeKinshipPath(tree, rootPerson.id, entry.person.id, 10) : { found: false, shortBadge: '' };
    const ov = rootPerson ? computeLifeOverlap(rootPerson, entry.person, { currentYear: refYear, maskLiving: opts.maskLiving }) : { shortLabel: '' };
    items.push({
      kind: 'person',
      person: entry.person,
      span,
      kinBadge: entry.person.id === rootPerson?.id ? 'Focus' : (kin.shortBadge || ''),
      overlapLabel: ov.shortLabel || '',
      isFocus: entry.person.id === rootPerson?.id,
    });
  }

  items.sort((a, b) => (a.span.start - b.span.start) || (a.isFocus ? -1 : b.isFocus ? 1 : 0));

  // Interleave beloved pets right underneath their owner when showPets is on!
  const rows = [];
  const seenPets = new Set();
  for (const it of items) {
    rows.push(it);
    if (opts.showPets !== false && Array.isArray(it.person.pets) && it.person.pets.length > 0) {
      for (const pt of it.person.pets.slice(0, 2)) {
        const pk = `${(pt.id || pt.name || '').toLowerCase()}`;
        if (!pk || seenPets.has(pk)) continue;
        seenPets.add(pk);
        const pb = Number.isFinite(pt.birthYear) ? pt.birthYear : Math.max(it.span.start + 6, Math.min(it.span.end - 4, refYear - 8));
        const pd = Number.isFinite(pt.deathYear) ? pt.deathYear : Math.min(refYear, pb + 12);
        rows.push({
          kind: 'pet',
          pet: pt,
          ownerId: it.person.id,
          ownerName: chartDisplayName(it.person, opts),
          span: { start: pb, end: Math.max(pb + 1, pd), estimatedEnd: !Number.isFinite(pt.deathYear) },
        });
      }
    }
  }

  const allStarts = rows.map(r => r.span.start);
  const allEnds = rows.map(r => r.span.end);
  const rawMin = allStarts.length ? Math.min(...allStarts) : (isShire ? 1200 : 1850);
  const rawMax = allEnds.length ? Math.max(...allEnds) : refYear;
  const minYear = Math.floor(rawMin / 10) * 10;
  const maxYear = Math.max(minYear + 30, Math.ceil(rawMax / 10) * 10);

  const leftColW = 268;
  const rightPad = 148;
  const sidePad = 48;
  const chartW = Math.max(760, Math.min(1320, (maxYear - minYear) * 5.2));
  const width = sidePad * 2 + leftColW + chartW + rightPad;
  const topOffset = 152;
  const rowH = 44;
  const petRowH = 34;
  const rowGap = 7;

  let curY = topOffset + 38;
  const rowTops = [];
  for (const r of rows) {
    rowTops.push(curY);
    curY += (r.kind === 'pet' ? petRowH : rowH) + rowGap;
  }
  const hasLensLegend = opts.colorLens && opts.colorLens !== 'branch';
  const height = Math.max(520, curY + (hasLensLegend ? 88 : 56));
  const axisX0 = sidePad + leftColW;
  const yearToX = (yr) => axisX0 + ((yr - minYear) / Math.max(1, maxYear - minYear)) * chartW;

  let bodySvg = '<g>';

  // Subtle horizontal year axis & grid ticks
  const spanYrs = maxYear - minYear;
  const tickStep = spanYrs > 220 ? 50 : spanYrs > 110 ? 20 : 10;
  for (let yr = minYear; yr <= maxYear; yr += tickStep) {
    const tx = yearToX(yr);
    bodySvg += `<line x1="${tx.toFixed(1)}" y1="${topOffset + 12}" x2="${tx.toFixed(1)}" y2="${curY}" stroke="${theme.cardStroke}" stroke-opacity="0.55" stroke-width="1"/>`;
    bodySvg += `<text x="${tx.toFixed(1)}" y="${topOffset + 4}" text-anchor="middle" class="poster-mono" font-size="10.5" font-weight="600" fill="${theme.textMuted}">${yr}</text>`;
  }

  // Historical / Cultural Milestone markers (staggered on 2 lanes when close together so labels never collide!)
  const milestones = isShire
    ? [
        { year: 1341, label: 'Bilbo’s Quest' },
        { year: 1401, label: '111th Birthday' },
        { year: 1419, label: 'Ring Destroyed' },
      ]
    : [
        { year: 1865, label: 'US Civil War Ends' },
        { year: 1918, label: 'WWI Ends' },
        { year: 1945, label: 'WWII Ends' },
        { year: 1969, label: 'Moon Landing' },
        { year: 2000, label: 'Millennium' },
      ];
  let lastLane0Right = -Infinity;
  for (const ms of milestones) {
    if (ms.year < minYear + 3 || ms.year > maxYear - 3) continue;
    const mx = yearToX(ms.year);
    const pillW = Math.max(82, ms.label.length * 5.2 + 16);
    const useSecondLane = (mx - pillW / 2) < lastLane0Right + 6;
    if (!useSecondLane) lastLane0Right = mx + pillW / 2;
    const pillY = useSecondLane ? topOffset + 24 : topOffset + 8;
    bodySvg += `<line x1="${mx.toFixed(1)}" y1="${pillY + 14}" x2="${mx.toFixed(1)}" y2="${curY}" stroke="${theme.accentGold}" stroke-opacity="0.45" stroke-dasharray="4 4" stroke-width="1.2"/>
      <rect x="${(mx - pillW / 2).toFixed(1)}" y="${pillY}" width="${pillW.toFixed(1)}" height="14.5" rx="7.2" fill="${theme.headerBg}" stroke="${theme.accentGold}" stroke-opacity="0.45" stroke-width="0.8"/>
      <text x="${mx.toFixed(1)}" y="${(pillY + 10.2).toFixed(1)}" text-anchor="middle" class="poster-ui" font-size="8.1" font-weight="700" fill="${theme.headerText}">${esc(ms.label)}</text>`;
  }

  // Focus Person Golden Lifespan Overlap Band (instantly reveals who overlapped your life!)
  const focusItem = items.find(x => x.isFocus);
  if (focusItem) {
    const fx1 = yearToX(focusItem.span.start);
    const fx2 = yearToX(focusItem.span.end);
    bodySvg += `<rect x="${fx1.toFixed(1)}" y="${topOffset + 32}" width="${Math.max(4, fx2 - fx1).toFixed(1)}" height="${Math.max(40, curY - topOffset - 32).toFixed(1)}" fill="${theme.accentGold}" fill-opacity="0.11"/>`;
  }

  const nodePositions = {};
  rows.forEach((row, idx) => {
    const ry = rowTops[idx];
    const rh = row.kind === 'pet' ? petRowH : rowH;
    const cy = ry + rh / 2;

    if (row.kind === 'pet') {
      const bx1 = yearToX(row.span.start);
      const bx2 = Math.max(bx1 + 16, yearToX(row.span.end));
      const bw = bx2 - bx1;
      const petLabel = `${row.pet.name || 'Pet'}${row.pet.species ? ` (${row.pet.species})` : ''}`;
      const petImg = row.pet.photoDataUrl || (row.pet.photoUrl && !/\/api\/vaults\//.test(row.pet.photoUrl) ? row.pet.photoUrl : '');
      let av = `<circle cx="${sidePad + 28}" cy="${cy.toFixed(1)}" r="11" fill="${theme.headerBg}" stroke="${theme.accentGold}" stroke-width="1.2"/>
        <text x="${sidePad + 28}" y="${(cy + 3.5).toFixed(1)}" text-anchor="middle" font-size="10">🐾</text>`;
      if (petImg) {
        const cid = `tlpet_${getNextClipId()}`;
        av += `<defs><clipPath id="${cid}"><circle cx="${sidePad + 28}" cy="${cy.toFixed(1)}" r="11"/></clipPath></defs>
          <image href="${esc(petImg)}" x="${sidePad + 17}" y="${(cy - 11).toFixed(1)}" width="22" height="22" preserveAspectRatio="xMidYMid slice" clip-path="url(#${cid})"/>
          <circle cx="${sidePad + 28}" cy="${cy.toFixed(1)}" r="11" fill="none" stroke="${theme.accentGold}" stroke-width="1.3"/>`;
      }
      bodySvg += `<g class="pet-tree-node" data-pet-id="${esc(row.pet.id || row.pet.name || '')}" data-pet-owner="${esc(row.ownerId)}" style="cursor:pointer">
        <rect x="${sidePad + 12}" y="${ry}" width="${leftColW - 22}" height="${rh}" rx="10" fill="${theme.cardBg}" fill-opacity="0.72" stroke="${theme.accentGold}" stroke-dasharray="3 2" stroke-width="1"/>
        ${av}
        <text x="${sidePad + 46}" y="${(cy - 1).toFixed(1)}" class="poster-ui" font-size="11" font-weight="700" fill="${theme.textPrimary}">🐾 ${esc(truncate(petLabel, 24))}</text>
        <text x="${sidePad + 46}" y="${(cy + 11).toFixed(1)}" class="poster-ui" font-size="9" fill="${theme.textMuted}">Companion of ${esc(truncate(row.ownerName, 18))}</text>
        <rect x="${bx1.toFixed(1)}" y="${(cy - 8).toFixed(1)}" width="${bw.toFixed(1)}" height="16" rx="8" fill="${theme.accentGold}" fill-opacity="0.28" stroke="${theme.accentGold}" stroke-dasharray="3 2" stroke-width="1.2"/>
        <text x="${(bx2 + 7).toFixed(1)}" y="${(cy + 3.5).toFixed(1)}" class="poster-mono" font-size="9.5" fill="${theme.textSecondary}">🐾 ${row.span.start}${row.span.estimatedEnd ? '–' : `–${row.span.end}`}</text>
      </g>`;
      return;
    }

    const p = row.person;
    const isSel = p.id === opts.selectedId;
    const name = chartDisplayName(p, opts);
    const lensInfo = resolvePersonLens(p, opts.colorLens || 'branch', {
      theme,
      isDark: Boolean(theme.isDark),
      quadrant: idx % 4,
      maskLiving: opts.maskLiving,
    });
    const barAccent = opts.colorLens && opts.colorLens !== 'branch'
      ? lensInfo.accent
      : (row.isFocus ? theme.accentGold : (p.sex === 'F' ? theme.femaleAccent : p.sex === 'M' ? theme.maleAccent : theme.neutralAccent));
    const barFill = opts.colorLens && opts.colorLens !== 'branch'
      ? lensInfo.fill
      : (row.isFocus ? theme.accentGold : (p.sex === 'F' ? theme.femaleTint : p.sex === 'M' ? theme.maleTint : theme.neutralTint));

    const bx1 = yearToX(row.span.start);
    const bx2 = Math.max(bx1 + 18, yearToX(row.span.end));
    const bw = bx2 - bx1;
    const ageYrs = Math.max(0, row.span.end - row.span.start);
    const spanText = `${row.span.start}–${row.span.exactDeath ? row.span.end : (p.isLiving ? 'Present' : `${row.span.end}?`)} · ${ageYrs}y`;
    const subParts = [row.kinBadge, row.overlapLabel].filter(Boolean).join(' · ');

    // Subtle alternating row backdrop
    if (idx % 2 === 0) {
      bodySvg += `<rect x="${axisX0}" y="${ry}" width="${chartW + rightPad - 12}" height="${rh}" rx="6" fill="${theme.cardBg}" fill-opacity="0.35"/>`;
    }

    // Left avatar (monogram layered underneath image as graceful fallback)
    const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map(s => s[0]).join('').toUpperCase() || '?';
    let av = `<circle cx="${sidePad + 22}" cy="${cy.toFixed(1)}" r="14" fill="${barFill}" stroke="${barAccent}" stroke-width="1.3"/>
      <text x="${sidePad + 22}" y="${(cy + 4).toFixed(1)}" text-anchor="middle" class="poster-title" font-size="10.5" font-weight="700" fill="${barAccent}">${esc(initials)}</text>`;
    if (p.photoDataUrl && !(opts.maskLiving && p.isLiving)) {
      const cid = `tlav_${getNextClipId()}`;
      av += `<defs><clipPath id="${cid}"><circle cx="${sidePad + 22}" cy="${cy.toFixed(1)}" r="14"/></clipPath></defs>
        <image href="${esc(p.photoDataUrl)}" x="${sidePad + 8}" y="${(cy - 14).toFixed(1)}" width="28" height="28" preserveAspectRatio="xMidYMid slice" clip-path="url(#${cid})"/>
        <circle cx="${sidePad + 22}" cy="${cy.toFixed(1)}" r="14" fill="none" stroke="${barAccent}" stroke-width="${row.isFocus ? 2 : 1.3}"/>`;
    }

    bodySvg += `<g class="node-card" data-person-id="${esc(p.id)}" style="cursor:pointer">
      <rect x="${sidePad}" y="${ry}" width="${leftColW - 10}" height="${rh}" rx="10" fill="${row.isFocus ? theme.cardBgRoot : theme.cardBg}" stroke="${isSel ? theme.selectedStroke : (row.isFocus ? theme.accentGold : theme.cardStroke)}" stroke-width="${isSel || row.isFocus ? 2 : 1}"/>
      ${av}
      <text x="${sidePad + 44}" y="${(cy - (subParts ? 3 : -4)).toFixed(1)}" class="poster-title" font-size="12.5" font-weight="700" fill="${theme.textPrimary}">${esc(truncate(name, 22))}</text>
      ${subParts ? `<text x="${sidePad + 44}" y="${(cy + 11.5).toFixed(1)}" class="poster-ui" font-size="9.5" fill="${theme.textSecondary}">${esc(truncate(subParts, 30))}</text>` : ''}
      <rect x="${bx1.toFixed(1)}" y="${(cy - 11).toFixed(1)}" width="${bw.toFixed(1)}" height="22" rx="11" fill="${barFill}" fill-opacity="${row.isFocus ? 0.35 : 0.92}" stroke="${isSel ? theme.selectedStroke : barAccent}" stroke-width="${isSel || row.isFocus ? 2 : 1.4}" ${row.span.estimatedEnd ? 'stroke-dasharray="4 2"' : ''}/>
      <text x="${(bw > 128 ? bx1 + 10 : bx2 + 8).toFixed(1)}" y="${(cy + 3.8).toFixed(1)}" class="poster-mono" font-size="9.8" font-weight="600" fill="${theme.textPrimary}">${esc(spanText)}</text>
    </g>`;

    nodePositions[p.id] = { x: sidePad + leftColW / 2, y: cy, w: leftColW - 10, h: rh };
  });

  if (hasLensLegend) {
    bodySvg += renderLensLegendSvg(opts.colorLens, width / 2, height - 34, theme, isShire);
  }
  bodySvg += '</g>';

  const title = opts.customTitle?.trim() || `Who Was Alive Together — ${chartDisplayName(rootPerson, opts)}`;
  const subtitle = `Family Lifespan Timeline (${minYear}–${maxYear}) · Gold band highlights ${chartDisplayName(rootPerson, opts)}’s lifespan`;

  return {
    svg: `${svgHeader(width, height, theme, title, subtitle, Boolean(opts.posterFrame))}${bodySvg}</svg>`,
    width,
    height,
    preferFit: false,
    focusPoint: { x: width / 2, y: Math.min(height / 2, topOffset + 220) },
    nodePositions,
  };
}

/**
 * VIEW 7: Couple's Dual Pedigree ("Bowtie View" — Partner A Ancestors LEFT + Couple/Kids/Pets CENTER + Partner B Ancestors RIGHT)
 */
export function renderBowtieChart(tree, rootId, opts, theme, helpers) {
  const { esc, chartDisplayName, svgHeader, renderPersonCard, renderPetCompanionTile, renderLensLegendSvg, connectorPath } = helpers;
  const rootPerson = tree.individuals.get(rootId) || [...tree.individuals.values()][0];
  const sideGen = Math.max(2, Math.min(4, opts.generations ?? 3)); // 2..4 generations per wing (3..5 gen total per side)

  const spGroups = rootPerson ? getSpousesAndChildren(rootPerson, tree.families, tree.individuals) : [];
  const primarySpouse = spGroups.find(g => g.spouse)?.spouse || null;

  let leftAnchor = rootPerson;
  let rightAnchor = primarySpouse;
  const ownChildren = spGroups.flatMap(g => g.children || []);
  const stepBadgeById = new Map();
  let stepChildren = [];
  if (opts.showStepChildren !== false && rootPerson && primarySpouse) {
    stepChildren = getStepChildrenForPerson(rootPerson, tree.families, tree.individuals);
    for (const sc of stepChildren) {
      stepBadgeById.set(sc.child.id, { label: 'Step', via: chartDisplayName(sc.viaSpouse, opts) });
    }
  }
  const seenChildIds = new Set(ownChildren.map(c => c.id));
  let centerChildren = [
    ...ownChildren,
    ...stepChildren.map(sc => sc.child).filter(c => !seenChildIds.has(c.id)),
  ].slice(0, 7);
  let soloFallback = false;

  if (!rightAnchor && rootPerson) {
    // Graceful fallback for unmarried / child focus person: Father's lineage LEFT, Mother's lineage RIGHT, Focus in CENTER!
    const { father, mother } = getParentPair(rootPerson, tree.families, tree.individuals);
    leftAnchor = father;
    rightAnchor = mother;
    centerChildren = [rootPerson];
    stepBadgeById.clear();
    soloFallback = true;
  }

  const cardW = sideGen >= 4 ? 196 : 226;
  const cardH = sideGen >= 4 ? 54 : 70;
  const leafGap = sideGen >= 4 ? 10 : 16;
  const colGap = sideGen >= 4 ? 42 : 54;
  const centerGap = 64;
  const style = opts.lineStyle || 'curved';

  const wingCols = sideGen; // 0 = anchor, 1..sideGen-1 = ancestors
  const leafSlots = Math.pow(2, wingCols - 1);
  const wingContentH = leafSlots * cardH + Math.max(0, leafSlots - 1) * leafGap;

  const pets = opts.showPets !== false
    ? collectHouseholdPets(rootPerson, primarySpouse ? [primarySpouse] : [], 2)
    : [];
  const childBlockH = centerChildren.length > 0 ? 34 + centerChildren.length * 54 : 0;
  const petBlockH = pets.length > 0 ? 18 + pets.length * 50 : 0;
  const centerColW = 246;
  const centerBlockH = (soloFallback ? 0 : (primarySpouse ? cardH * 2 + 24 : cardH)) + childBlockH + petBlockH + 40;

  const topOffset = 148;
  const bottomPad = opts.colorLens && opts.colorLens !== 'branch' ? 88 : 68;
  const sidePad = 52;
  const contentH = Math.max(wingContentH, centerBlockH);
  const wingW = wingCols * cardW + Math.max(0, wingCols - 1) * colGap;
  const width = sidePad * 2 + wingW * 2 + centerColW + centerGap * 2;
  const height = topOffset + contentH + bottomPad;

  const centerColX = sidePad + wingW + centerGap;
  const centerY = topOffset + contentH / 2;

  const buildWingNodes = (anchor) => {
    const map = new Map();
    map.set(1, anchor || null);
    for (let g = 0; g < wingCols - 1; g++) {
      const start = Math.pow(2, g);
      const end = Math.pow(2, g + 1);
      for (let idx = start; idx < end; idx++) {
        const p = map.get(idx);
        if (p) {
          const { father, mother } = getParentPair(p, tree.families, tree.individuals);
          map.set(idx * 2, father || null);
          map.set(idx * 2 + 1, mother || null);
        } else {
          map.set(idx * 2, null);
          map.set(idx * 2 + 1, null);
        }
      }
    }
    return map;
  };

  const leftNodes = buildWingNodes(leftAnchor);
  const rightNodes = buildWingNodes(rightAnchor);

  const extPetIds = new Set();
  if (rootPerson && pets.length) extPetIds.add(rootPerson.id);
  if (primarySpouse && pets.length) extPetIds.add(primarySpouse.id);
  const cardOpts = { ...opts, petTilesExternalIds: extPetIds, stepBadgeById };

  let linesSvg = `<g fill="none" stroke="${theme.lineColor}" stroke-width="1.5" stroke-linecap="round">`;
  let cardsSvg = '<g>';
  const nodePositions = {};

  const drawWing = (nodesMap, dir) => {
    // dir = -1 (grows LEFT from center) or +1 (grows RIGHT from center)
    const slotRects = new Map();
    const wingTop = topOffset + (contentH - wingContentH) / 2;
    for (let g = 0; g < wingCols; g++) {
      const count = Math.pow(2, g);
      const stepH = wingContentH / count;
      const x = dir === -1
        ? centerColX - centerGap - cardW - g * (cardW + colGap)
        : centerColX + centerColW + centerGap + g * (cardW + colGap);
      for (let i = 0; i < count; i++) {
        const slot = count + i;
        const cy = wingTop + stepH * (i + 0.5);
        slotRects.set(slot, { x, y: cy - cardH / 2, cy });
      }
    }

    for (let g = 0; g < wingCols - 1; g++) {
      const start = Math.pow(2, g);
      const end = Math.pow(2, g + 1);
      for (let slot = start; slot < end; slot++) {
        const child = nodesMap.get(slot);
        if (!child) continue;
        const cPos = slotRects.get(slot);
        for (const pSlot of [slot * 2, slot * 2 + 1]) {
          const par = nodesMap.get(pSlot);
          if (!par) continue;
          const pPos = slotRects.get(pSlot);
          const x1 = dir === -1 ? cPos.x : cPos.x + cardW;
          const x2 = dir === -1 ? pPos.x + cardW : pPos.x;
          linesSvg += `<path d="${connectorPath(x1, cPos.cy, x2, pPos.cy, style)}"/>`;
        }
      }
    }

    for (let g = 0; g < wingCols; g++) {
      const start = Math.pow(2, g);
      const end = Math.pow(2, g + 1);
      for (let slot = start; slot < end; slot++) {
        const p = nodesMap.get(slot);
        if (!p && g > 0 && !nodesMap.get(Math.floor(slot / 2))) continue;
        const pos = slotRects.get(slot);
        cardsSvg += renderPersonCard(p, pos.x, pos.y, cardW, cardH, cardOpts, theme, g === 0 && !soloFallback, p?.id === opts.selectedId);
        if (p && !nodePositions[p.id]) nodePositions[p.id] = { x: pos.x + cardW / 2, y: pos.cy, w: cardW, h: cardH };
      }
    }

    return slotRects.get(1);
  };

  const leftRootRect = drawWing(leftNodes, -1);
  const rightRootRect = drawWing(rightNodes, 1);

  // Center Heart: Couple Bridge + Children + Companion Pet Tiles
  const badgeTop = Math.max(topOffset + 12, centerY - centerBlockH / 2);
  const heartY = badgeTop + 26;
  const centerMidX = centerColX + centerColW / 2;

  // Connect wings smoothly into center Shared Family Center pill (or first card in soloFallback)
  const targetJoinY = soloFallback ? heartY + 37 : heartY + 12;
  const joinInsetX = soloFallback ? 0 : 24;
  if (leftRootRect) {
    linesSvg += `<path d="${connectorPath(leftRootRect.x + cardW, leftRootRect.cy, centerColX + joinInsetX, targetJoinY, style)}" stroke="${theme.accentGold}" stroke-width="2"/>`;
  }
  if (rightRootRect) {
    linesSvg += `<path d="${connectorPath(rightRootRect.x, rightRootRect.cy, centerColX + centerColW - joinInsetX, targetJoinY, style)}" stroke="${theme.accentGold}" stroke-width="2"/>`;
  }

  let cyCursor = heartY;
  if (!soloFallback) {
    // Union banner pill
    cardsSvg += `<rect x="${centerColX + 24}" y="${cyCursor}" width="${centerColW - 48}" height="24" rx="12" fill="${theme.headerBg}" stroke="${theme.accentGold}" stroke-width="1.2"/>
      <text x="${centerMidX}" y="${cyCursor + 15.5}" text-anchor="middle" class="poster-ui" font-size="10.5" font-weight="700" fill="${theme.headerText}">♥ Shared Family Center</text>`;
    cyCursor += 38;
  }

  if (centerChildren.length > 0) {
    if (!soloFallback) {
      const childHeading = stepBadgeById.size > 0 ? 'CHILDREN &amp; STEP-CHILDREN' : 'CHILDREN';
      cardsSvg += `<text x="${centerMidX}" y="${cyCursor - 4}" text-anchor="middle" class="poster-ui" font-size="9.5" font-weight="700" letter-spacing="0.8" fill="${theme.textMuted}">${childHeading}</text>`;
      cyCursor += 8;
    }
    for (const ch of centerChildren) {
      const chH = soloFallback ? 74 : 46;
      cardsSvg += renderPersonCard(ch, centerColX, cyCursor, centerColW, chH, cardOpts, theme, soloFallback && ch.id === rootPerson?.id, ch.id === opts.selectedId);
      if (!nodePositions[ch.id]) nodePositions[ch.id] = { x: centerMidX, y: cyCursor + chH / 2, w: centerColW, h: chH };
      cyCursor += chH + 8;
    }
  }

  if (pets.length > 0) {
    cyCursor += 6;
    for (const { pet, ownerId } of pets) {
      linesSvg += `<path d="M ${centerMidX} ${cyCursor - 8} V ${cyCursor}" stroke="${theme.accentGold}" stroke-dasharray="3 3" stroke-width="1.4"/>`;
      cardsSvg += renderPetCompanionTile(pet, ownerId, centerColX + 10, cyCursor, centerColW - 20, 44, theme);
      cyCursor += 50;
    }
  }

  linesSvg += '</g>';
  cardsSvg += '</g>';

  const isShire = Boolean((birthYearOf(rootPerson) || 2000) < 1600);
  const legendSvg = opts.colorLens && opts.colorLens !== 'branch'
    ? renderLensLegendSvg(opts.colorLens, width / 2, height - 38, theme, isShire, width)
    : '';

  const title = opts.customTitle?.trim() || (primarySpouse
    ? `Bowtie Ancestors — ${chartDisplayName(rootPerson, opts)} & ${chartDisplayName(primarySpouse, opts)}`
    : `Dual Lineage Bowtie — ${chartDisplayName(rootPerson, opts)}`);
  const subtitle = `${wingCols}-Generation Dual Lineage · ${tree.meta.treeName}`;

  return {
    svg: `${svgHeader(width, height, theme, title, subtitle, Boolean(opts.posterFrame))}${linesSvg}${cardsSvg}${legendSvg}</svg>`,
    width,
    height,
    preferFit: true,
    focusPoint: { x: centerMidX, y: centerY },
    nodePositions,
  };
}

/**
 * VIEW 8: Extended Family & Cousins Wall (Grandparents, Parents, Aunts/Uncles, Siblings, Spouses, Cousins, Children, Nieces/Nephews + Pets)
 */
export function renderExtendedFamilyChart(tree, rootId, opts, theme, helpers) {
  const { esc, chartDisplayName, svgHeader, renderPersonCard, renderPetCompanionTile, renderLensLegendSvg, connectorPathVertical } = helpers;
  const rootPerson = tree.individuals.get(rootId) || [...tree.individuals.values()][0];
  if (!rootPerson) {
    return { svg: svgHeader(800, 400, theme, 'Extended Family', '', false) + '</svg>', width: 800, height: 400, focusPoint: { x: 400, y: 200 }, nodePositions: {} };
  }

  const { father, mother } = getParentPair(rootPerson, tree.families, tree.individuals);
  const patGP = father ? getParentPair(father, tree.families, tree.individuals) : { father: null, mother: null };
  const matGP = mother ? getParentPair(mother, tree.families, tree.individuals) : { father: null, mother: null };

  const grandparents = [patGP.father, patGP.mother, matGP.father, matGP.mother].filter(Boolean);
  const patAuntsUncles = father ? getSiblings(tree, father).slice(0, 4) : [];
  const matAuntsUncles = mother ? getSiblings(tree, mother).slice(0, 4) : [];

  const includeSteps = opts.showStepChildren !== false;
  const siblings = getSiblings(tree, rootPerson).slice(0, 6);
  const halfSiblings = includeSteps ? getHalfSiblingsForPerson(rootPerson, tree.families, tree.individuals).slice(0, 4) : [];
  const stepSiblings = includeSteps ? getStepSiblingsForPerson(rootPerson, tree.families, tree.individuals).slice(0, 4) : [];
  const spGroups = getSpousesAndChildren(rootPerson, tree.families, tree.individuals);
  const rootSpouses = spGroups.map(g => g.spouse).filter(Boolean).slice(0, 1);
  const rootChildren = spGroups.flatMap(g => g.children || []).slice(0, 6);
  const rootStepChildren = includeSteps ? getStepChildrenForPerson(rootPerson, tree.families, tree.individuals).slice(0, 4) : [];

  // Build Tier 1 (Parents + Aunts/Uncles) and Tier 2 (Focus + Siblings + Half/Step-Siblings + 1st/Step Cousins) + Tier 3 (Children + Step-Children + Nieces/Nephews)
  const makeUnit = (person, roleLabel, includeSpouse = true, extra = {}) => {
    const sg = includeSpouse ? getSpousesAndChildren(person, tree.families, tree.individuals) : [];
    const spouse = sg.find(g => g.spouse)?.spouse || null;
    const kids = sg.flatMap(g => g.children || []).slice(0, 4);
    const stepKids = (includeSpouse && includeSteps)
      ? getStepChildrenForPerson(person, tree.families, tree.individuals).slice(0, 3)
      : [];
    const pets = opts.showPets !== false ? collectHouseholdPets(person, spouse ? [spouse] : [], 2) : [];
    return { person, spouse, kids, stepKids, pets, roleLabel, ...extra };
  };

  const tier1Units = [
    ...patAuntsUncles.map(p => makeUnit(p, p.sex === 'F' ? 'Aunt' : p.sex === 'M' ? 'Uncle' : 'Aunt/Uncle')),
    ...(father || mother ? [{ person: father || mother, spouse: father && mother ? mother : null, kids: [], stepKids: [], pets: opts.showPets !== false ? collectHouseholdPets(father, mother ? [mother] : [], 2) : [], roleLabel: 'Parents', isParents: true }] : []),
    ...matAuntsUncles.map(p => makeUnit(p, p.sex === 'F' ? 'Aunt' : p.sex === 'M' ? 'Uncle' : 'Aunt/Uncle')),
  ];

  // Cousins & Step-Cousins from paternal & maternal aunts/uncles
  const collectCousins = (auntsUncles) => auntsUncles.flatMap(au => {
    const sg = getSpousesAndChildren(au, tree.families, tree.individuals);
    const own = sg.flatMap(g => g.children || []).slice(0, 3).map(c => ({ person: c, parentId: au.id, roleLabel: '1st Cousin', isStepLink: false }));
    if (!includeSteps) return own;
    const seenIds = new Set(own.map(x => x.person.id));
    const stepC = getStepChildrenForPerson(au, tree.families, tree.individuals)
      .filter(sc => !seenIds.has(sc.child.id))
      .slice(0, 2)
      .map(sc => ({ person: sc.child, parentId: au.id, roleLabel: 'Step-Cousin', isStepLink: true, viaSpouseName: chartDisplayName(sc.viaSpouse, opts) }));
    return [...own, ...stepC];
  });
  const patCousins = collectCousins(patAuntsUncles);
  const matCousins = collectCousins(matAuntsUncles);

  const focusUnit = {
    person: rootPerson,
    spouse: rootSpouses[0] || null,
    kids: rootChildren,
    stepKids: rootStepChildren,
    pets: opts.showPets !== false ? collectHouseholdPets(rootPerson, rootSpouses, 2) : [],
    roleLabel: 'Focus',
    isFocus: true,
  };
  const sibUnits = [
    ...siblings.map(s => makeUnit(s, s.sex === 'F' ? 'Sister' : s.sex === 'M' ? 'Brother' : 'Sibling')),
    ...halfSiblings.map(s => makeUnit(s, s.sex === 'F' ? 'Half-Sister' : s.sex === 'M' ? 'Half-Brother' : 'Half-Sibling')),
    ...stepSiblings.map(({ sibling, viaStepParent }) => makeUnit(
      sibling,
      sibling.sex === 'F' ? 'Step-Sister' : sibling.sex === 'M' ? 'Step-Brother' : 'Step-Sibling',
      true,
      { isStepLink: true, viaSpouseName: chartDisplayName(viaStepParent, opts) }
    )),
  ];
  const tier2Seen = new Set([rootPerson.id, ...sibUnits.map(u => u.person.id)]);
  const patCousinUnits = patCousins
    .filter(c => !tier2Seen.has(c.person.id))
    .map(c => {
      tier2Seen.add(c.person.id);
      return makeUnit(c.person, c.roleLabel, false, { parentId: c.parentId, isStepLink: c.isStepLink, viaSpouseName: c.viaSpouseName });
    });
  const matCousinUnits = matCousins
    .filter(c => !tier2Seen.has(c.person.id))
    .map(c => {
      tier2Seen.add(c.person.id);
      return makeUnit(c.person, c.roleLabel, false, { parentId: c.parentId, isStepLink: c.isStepLink, viaSpouseName: c.viaSpouseName });
    });
  const tier2Units = [
    ...patCousinUnits,
    focusUnit,
    ...sibUnits,
    ...matCousinUnits,
  ];

  const tier3Seen = new Set();
  const tier3Items = [];
  const pushTier3 = (item) => {
    if (!item?.person || tier3Seen.has(item.person.id)) return;
    tier3Seen.add(item.person.id);
    tier3Items.push(item);
  };
  for (const c of rootChildren) {
    pushTier3({ person: c, parentId: rootPerson.id, roleLabel: c.sex === 'F' ? 'Daughter' : c.sex === 'M' ? 'Son' : 'Child', isStepLink: false });
  }
  for (const sc of rootStepChildren) {
    pushTier3({
      person: sc.child,
      parentId: rootPerson.id,
      roleLabel: sc.child.sex === 'F' ? 'Step-Daughter' : sc.child.sex === 'M' ? 'Step-Son' : 'Step-Child',
      isStepLink: true,
      viaSpouseName: chartDisplayName(sc.viaSpouse, opts),
    });
  }
  for (const su of sibUnits) {
    for (const k of su.kids || []) {
      pushTier3({
        person: k,
        parentId: su.person.id,
        roleLabel: su.isStepLink
          ? (k.sex === 'F' ? 'Step-Niece' : k.sex === 'M' ? 'Step-Nephew' : 'Step-Nibling')
          : (k.sex === 'F' ? 'Niece' : k.sex === 'M' ? 'Nephew' : 'Niece/Nephew'),
        isStepLink: Boolean(su.isStepLink),
      });
    }
    for (const sk of su.stepKids || []) {
      pushTier3({
        person: sk.child,
        parentId: su.person.id,
        roleLabel: sk.child.sex === 'F' ? 'Step-Niece' : sk.child.sex === 'M' ? 'Step-Nephew' : 'Step-Nibling',
        isStepLink: true,
        viaSpouseName: chartDisplayName(sk.viaSpouse, opts),
      });
    }
  }

  const cardW = 212;
  const cardH = 72;
  const spouseH = 48;
  const petH = 42;
  const colGap = 20;
  const rowGap = 62;
  const sidePad = 64;
  const topOffset = 148;
  const style = opts.lineStyle || 'curved';

  const unitH = (u) => cardH + (u.spouse ? spouseH + 6 : 0) + (u.pets?.length ? u.pets.length * (petH + 6) : 0);

  const t0W = grandparents.length ? grandparents.length * cardW + (grandparents.length - 1) * colGap : 0;
  const t1W = tier1Units.length ? tier1Units.length * cardW + (tier1Units.length - 1) * colGap : 0;
  const t2W = tier2Units.length ? tier2Units.length * cardW + (tier2Units.length - 1) * colGap : 0;
  const t3W = tier3Items.length ? tier3Items.length * cardW + (tier3Items.length - 1) * colGap : 0;

  const width = Math.max(920, sidePad * 2 + Math.max(t0W, t1W, t2W, t3W));
  const t0H = grandparents.length ? cardH : 0;
  const t1H = tier1Units.length ? Math.max(...tier1Units.map(unitH)) : 0;
  const t2H = tier2Units.length ? Math.max(...tier2Units.map(unitH)) : 0;
  const t3H = tier3Items.length ? cardH : 0;

  let curY = topOffset;
  const y0 = grandparents.length ? curY : null;
  if (y0 != null) curY += t0H + rowGap;
  const y1 = tier1Units.length ? curY : null;
  if (y1 != null) curY += t1H + rowGap;
  const y2 = curY;
  curY += t2H + (t3H ? rowGap : 0);
  const y3 = t3H ? curY : null;
  if (y3 != null) curY += t3H;

  const hasLensLegend = opts.colorLens && opts.colorLens !== 'branch';
  const height = Math.max(540, curY + (hasLensLegend ? 88 : 68));

  const extPetIds = new Set();
  for (const u of [...tier1Units, ...tier2Units]) {
    if (u.pets?.length) {
      extPetIds.add(u.person.id);
      if (u.spouse) extPetIds.add(u.spouse.id);
    }
  }
  const cardOpts = { ...opts, petTilesExternalIds: extPetIds };

  let linesSvg = `<g fill="none" stroke="${theme.lineColor}" stroke-width="1.5" stroke-linecap="round">`;
  let cardsSvg = '<g>';
  const nodePositions = {};
  const anchors = new Map();
  let hasStepBranch = false;

  const drawRolePill = (x, y, label, isHighlight = false, isStep = false) => {
    const pw = Math.max(52, label.length * 6.2 + 16);
    const pillFill = isHighlight
      ? theme.accentGold
      : (isStep ? (theme.isDark ? 'rgba(212,178,99,0.22)' : 'rgba(181,131,58,0.16)') : theme.headerBg);
    const pillStroke = isStep ? theme.accentGold : theme.cardStroke;
    const pillTextFill = isHighlight
      ? (theme.isDark ? '#14201B' : '#1E2A23')
      : (isStep ? (theme.isDark ? '#FDE68A' : '#8A5B14') : theme.headerText);
    cardsSvg += `<rect x="${(x + cardW / 2 - pw / 2).toFixed(1)}" y="${(y - 16).toFixed(1)}" width="${pw.toFixed(1)}" height="14" rx="7" fill="${pillFill}" stroke="${pillStroke}" stroke-width="${isStep ? '0.95' : '0.7'}"/>
      <text x="${(x + cardW / 2).toFixed(1)}" y="${(y - 6.2).toFixed(1)}" text-anchor="middle" class="poster-ui" font-size="8.2" font-weight="700" fill="${pillTextFill}">${esc(label.toUpperCase())}</text>`;
  };

  // Tier 0: Grandparents
  if (y0 != null) {
    let x = (width - t0W) / 2;
    for (const gp of grandparents) {
      drawRolePill(x, y0, 'Grandparent');
      cardsSvg += renderPersonCard(gp, x, y0, cardW, cardH, cardOpts, theme, false, gp.id === opts.selectedId);
      nodePositions[gp.id] = { x: x + cardW / 2, y: y0 + cardH / 2, w: cardW, h: cardH };
      anchors.set(gp.id, { cx: x + cardW / 2, topY: y0, bottomY: y0 + cardH });
      x += cardW + colGap;
    }
  }

  // Tier 1: Parents, Aunts & Uncles
  let parentsBottomAnchor = null;
  if (y1 != null) {
    let x = (width - t1W) / 2;
    for (const u of tier1Units) {
      drawRolePill(x, y1, u.roleLabel, Boolean(u.isParents));
      cardsSvg += renderPersonCard(u.person, x, y1, cardW, cardH, cardOpts, theme, false, u.person.id === opts.selectedId);
      nodePositions[u.person.id] = { x: x + cardW / 2, y: y1 + cardH / 2, w: cardW, h: cardH };
      let bottomY = y1 + cardH;
      let sy = y1 + cardH + 6;
      if (u.spouse) {
        linesSvg += `<path d="M ${x + 18} ${y1 + cardH} V ${sy + spouseH / 2} H ${x + 24}" stroke-dasharray="3 3" stroke-opacity="0.75"/>`;
        cardsSvg += renderPersonCard(u.spouse, x + 16, sy, cardW - 16, spouseH, cardOpts, theme, false, u.spouse.id === opts.selectedId);
        nodePositions[u.spouse.id] = { x: x + 16 + (cardW - 16) / 2, y: sy + spouseH / 2, w: cardW - 16, h: spouseH };
        bottomY = sy + spouseH;
        sy += spouseH + 6;
      }
      for (const { pet, ownerId } of u.pets || []) {
        linesSvg += `<path d="M ${x + 18} ${bottomY} V ${sy + petH / 2} H ${x + 24}" stroke="${theme.accentGold}" stroke-dasharray="3 3"/>`;
        cardsSvg += renderPetCompanionTile(pet, ownerId, x + 16, sy, cardW - 16, petH, theme);
        bottomY = sy + petH;
        sy += petH + 6;
      }
      anchors.set(u.person.id, { cx: x + cardW / 2, topY: y1, bottomY });
      if (u.isParents) parentsBottomAnchor = { cx: x + cardW / 2, bottomY };
      // Connect from Grandparents -> Parents/Aunts/Uncles (including Maternal Grandparents via u.spouse on the Parents unit!)
      const connectedGpIds = new Set();
      const connectParentsOf = (member) => {
        if (!member) return;
        const { father: gf, mother: gm } = getParentPair(member, tree.families, tree.individuals);
        for (const gp of [gf, gm]) {
          if (gp && anchors.has(gp.id) && !connectedGpIds.has(gp.id)) {
            connectedGpIds.add(gp.id);
            const ga = anchors.get(gp.id);
            linesSvg += `<path d="${connectorPathVertical(ga.cx, ga.bottomY, x + cardW / 2, y1 - 16, style)}"/>`;
          }
        }
      };
      connectParentsOf(u.person);
      if (u.isParents && u.spouse) connectParentsOf(u.spouse);
      x += cardW + colGap;
    }
  }

  // Tier 2: Focus Household, Siblings, Half/Step-Siblings & First/Step Cousins
  let focusPos = { x: width / 2, y: y2 + cardH / 2 };
  {
    let x = (width - t2W) / 2;
    for (const u of tier2Units) {
      drawRolePill(x, y2, u.roleLabel, Boolean(u.isFocus), Boolean(u.isStepLink));
      cardsSvg += renderPersonCard(u.person, x, y2, cardW, cardH, cardOpts, theme, Boolean(u.isFocus), u.person.id === opts.selectedId);
      nodePositions[u.person.id] = { x: x + cardW / 2, y: y2 + cardH / 2, w: cardW, h: cardH };
      if (u.isFocus) focusPos = { x: x + cardW / 2, y: y2 + cardH / 2 };
      let bottomY = y2 + cardH;
      let sy = y2 + cardH + 6;
      if (u.spouse) {
        linesSvg += `<path d="M ${x + 18} ${y2 + cardH} V ${sy + spouseH / 2} H ${x + 24}" stroke-dasharray="3 3" stroke-opacity="0.75"/>`;
        cardsSvg += renderPersonCard(u.spouse, x + 16, sy, cardW - 16, spouseH, cardOpts, theme, false, u.spouse.id === opts.selectedId);
        nodePositions[u.spouse.id] = { x: x + 16 + (cardW - 16) / 2, y: sy + spouseH / 2, w: cardW - 16, h: spouseH };
        bottomY = sy + spouseH;
        sy += spouseH + 6;
      }
      for (const { pet, ownerId } of u.pets || []) {
        linesSvg += `<path d="M ${x + 18} ${bottomY} V ${sy + petH / 2} H ${x + 24}" stroke="${theme.accentGold}" stroke-dasharray="3 3"/>`;
        cardsSvg += renderPetCompanionTile(pet, ownerId, x + 16, sy, cardW - 16, petH, theme);
        bottomY = sy + petH;
        sy += petH + 6;
      }
      anchors.set(u.person.id, { cx: x + cardW / 2, topY: y2, bottomY });

      const stepAttrs = u.isStepLink
        ? ` stroke="${theme.accentGold}" stroke-dasharray="5 3.5" stroke-width="1.65" data-step-connector="1"`
        : '';
      if (u.isStepLink) hasStepBranch = true;
      if (u.parentId && anchors.has(u.parentId)) {
        const pa = anchors.get(u.parentId);
        linesSvg += `<path d="${connectorPathVertical(pa.cx, pa.bottomY, x + cardW / 2, y2 - 16, style)}"${stepAttrs}/>`;
      } else if (parentsBottomAnchor && !u.parentId) {
        linesSvg += `<path d="${connectorPathVertical(parentsBottomAnchor.cx, parentsBottomAnchor.bottomY, x + cardW / 2, y2 - 16, style)}"${stepAttrs}/>`;
      }
      x += cardW + colGap;
    }
  }

  // Tier 3: Children, Step-Children, Nieces & Nephews
  if (y3 != null) {
    let x = (width - t3W) / 2;
    for (const item of tier3Items) {
      drawRolePill(x, y3, item.roleLabel, false, Boolean(item.isStepLink));
      cardsSvg += renderPersonCard(item.person, x, y3, cardW, cardH, cardOpts, theme, false, item.person.id === opts.selectedId);
      nodePositions[item.person.id] = { x: x + cardW / 2, y: y3 + cardH / 2, w: cardW, h: cardH };
      if (anchors.has(item.parentId)) {
        const pa = anchors.get(item.parentId);
        const stepAttrs = item.isStepLink
          ? ` stroke="${theme.accentGold}" stroke-dasharray="5 3.5" stroke-width="1.65" data-step-connector="1"`
          : '';
        if (item.isStepLink) hasStepBranch = true;
        linesSvg += `<path d="${connectorPathVertical(pa.cx, pa.bottomY, x + cardW / 2, y3 - 16, style)}"${stepAttrs}/>`;
      }
      x += cardW + colGap;
    }
  }

  linesSvg += '</g>';
  cardsSvg += '</g>';

  const isShire = Boolean((birthYearOf(rootPerson) || 2000) < 1600);
  const legendSvg = hasLensLegend
    ? renderLensLegendSvg(opts.colorLens, width / 2, height - 34, theme, isShire)
    : '';

  const title = opts.customTitle?.trim() || `Extended Family & Cousins — ${chartDisplayName(rootPerson, opts)}`;
  const subtitle = `Parents, Siblings, Aunts, Uncles, Cousins, Nieces & Nephews${hasStepBranch ? ' · Dashed gold lines indicate step-family branches' : ''} · ${tree.meta.treeName}`;

  return {
    svg: `${svgHeader(width, height, theme, title, subtitle, Boolean(opts.posterFrame))}${linesSvg}${cardsSvg}${legendSvg}</svg>`,
    width,
    height,
    preferFit: true,
    focusPoint: focusPos,
    nodePositions,
  };
}
