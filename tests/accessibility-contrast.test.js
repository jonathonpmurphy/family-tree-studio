import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { THEMES, buildCustomTheme } from '../src/renderers/chart-renderer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function parseColorToRgb(colorStr, backdropHex = '#FFFFFF') {
  const raw = String(colorStr || '').trim();
  const hexMatch = raw.match(/^#([0-9a-f]{6})$/i);
  if (hexMatch) {
    const h = hexMatch[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const rgbaMatch = raw.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (rgbaMatch) {
    const r = Number(rgbaMatch[1]);
    const g = Number(rgbaMatch[2]);
    const b = Number(rgbaMatch[3]);
    const a = rgbaMatch[4] === undefined ? 1 : Number(rgbaMatch[4]);
    const [br, bg, bb] = parseColorToRgb(backdropHex);
    return [
      Math.round(r * a + br * (1 - a)),
      Math.round(g * a + bg * (1 - a)),
      Math.round(b * a + bb * (1 - a)),
    ];
  }
  throw new Error(`Unsupported color token: ${colorStr}`);
}

function relativeLuminance([r, g, b]) {
  const lin = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(fg, bg, backdrop = '#FFFFFF') {
  const l1 = relativeLuminance(parseColorToRgb(fg, bg));
  const l2 = relativeLuminance(parseColorToRgb(bg, backdrop));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test('WCAG 2.1/2.2 AA: Every built-in SVG theme meets >= 4.5:1 text contrast on cards, headers, fans & root badges', () => {
  for (const [id, t] of Object.entries(THEMES)) {
    const cardBgs = [t.cardBg, t.cardBgRoot];
    for (const bg of cardBgs) {
      const rPrim = contrastRatio(t.textPrimary, bg);
      const rSec = contrastRatio(t.textSecondary, bg);
      const rMut = contrastRatio(t.textMuted, bg);
      assert.ok(rPrim >= 7.0, `${id}: textPrimary (${t.textPrimary}) on ${bg} is ${rPrim.toFixed(2)}:1 (expected >= 7.0 AAA)`);
      assert.ok(rSec >= 4.5, `${id}: textSecondary (${t.textSecondary}) on ${bg} is ${rSec.toFixed(2)}:1 (expected >= 4.5 AA)`);
      assert.ok(rMut >= 4.5, `${id}: textMuted (${t.textMuted}) on ${bg} is ${rMut.toFixed(2)}:1 (expected >= 4.5 AA)`);
    }

    const rTitle = contrastRatio(t.titleColor, t.bg);
    const rMutedBg = contrastRatio(t.textMuted, t.bg);
    const rHdr = contrastRatio(t.headerText, t.headerBg, t.bg);
    const rRoot = contrastRatio(t.fanRootText, t.fanRootBg);
    const rSelBadge = contrastRatio(t.fanRootText, t.selectedStroke);

    assert.ok(rTitle >= 7.0, `${id}: titleColor on bg is ${rTitle.toFixed(2)}:1`);
    assert.ok(rMutedBg >= 4.5, `${id}: textMuted on bg is ${rMutedBg.toFixed(2)}:1`);
    assert.ok(rHdr >= 4.5, `${id}: headerText on headerBg is ${rHdr.toFixed(2)}:1`);
    assert.ok(rRoot >= 4.5, `${id}: fanRootText on fanRootBg is ${rRoot.toFixed(2)}:1`);
    assert.ok(rSelBadge >= 4.5, `${id}: fanRootText on selectedStroke is ${rSelBadge.toFixed(2)}:1`);

    // Avatar monograms (male/female/neutral accents on their respective tints composited over cardBg)
    const rM = contrastRatio(t.maleAccent, t.maleTint, t.cardBg);
    const rF = contrastRatio(t.femaleAccent, t.femaleTint, t.cardBg);
    const rN = contrastRatio(t.neutralAccent, t.neutralTint, t.cardBg);
    assert.ok(rM >= 4.5, `${id}: maleAccent on maleTint is ${rM.toFixed(2)}:1`);
    assert.ok(rF >= 4.5, `${id}: femaleAccent on femaleTint is ${rF.toFixed(2)}:1`);
    assert.ok(rN >= 4.5, `${id}: neutralAccent on neutralTint is ${rN.toFixed(2)}:1`);

    // Radial fan slices
    const fanFg = t.fanTextOverride || t.textPrimary;
    const fanSub = t.fanSubOverride || t.textSecondary;
    for (const fc of t.fanColors) {
      const rFan = contrastRatio(fanFg, fc);
      const rFanSub = contrastRatio(fanSub, fc);
      assert.ok(rFan >= 4.5, `${id}: fan text on ${fc} is ${rFan.toFixed(2)}:1`);
      assert.ok(rFanSub >= 4.5, `${id}: fan subtext on ${fc} is ${rFanSub.toFixed(2)}:1`);
    }
  }

  // Also verify buildCustomTheme light & dark defaults
  const lightCustom = buildCustomTheme({ bg: '#FAF6EE', cardBg: '#FFFFFF', accent: '#1E4237' });
  const darkCustom = buildCustomTheme({ bg: '#0E1726', cardBg: '#172338', accent: '#E5BE86' });
  assert.ok(contrastRatio(lightCustom.textMuted, lightCustom.cardBg) >= 4.5);
  assert.ok(contrastRatio(darkCustom.textMuted, darkCustom.cardBg) >= 4.5);
  assert.ok(contrastRatio(darkCustom.fanRootText, darkCustom.fanRootBg) >= 4.5);
});

test('WCAG 2.1/2.2 AA: styles.css theme variables & focus-visible rules meet contrast standards', () => {
  const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');

  function extractVars(selectorRegex) {
    const m = css.match(selectorRegex);
    assert.ok(m, `Missing CSS block matching ${selectorRegex}`);
    const vars = {};
    for (const line of m[1].split('\n')) {
      const vm = line.match(/(--[a-z0-9-]+)\s*:\s*([^;]+);/i);
      if (vm) vars[vm[1]] = vm[2].trim();
    }
    return vars;
  }

  const rootVars = extractVars(/:root\s*\{([\s\S]*?)\}/);
  const themeBlocks = [
    ['parchment', rootVars],
    ['archival', { ...rootVars, ...extractVars(/body\[data-theme="archival"\]\s*\{([\s\S]*?)\}/) }],
    ['ink', { ...rootVars, ...extractVars(/body\[data-theme="ink"\]\s*\{([\s\S]*?)\}/) }],
    ['emerald', { ...rootVars, ...extractVars(/body\[data-theme="emerald"\]\s*\{([\s\S]*?)\}/) }],
    ['shire', { ...rootVars, ...extractVars(/body\[data-theme="shire"\]\s*\{([\s\S]*?)\}/) }],
    ['midnight', { ...rootVars, ...extractVars(/body\[data-theme="midnight"\]\s*\{([\s\S]*?)\}/) }],
  ];

  for (const [name, v] of themeBlocks) {
    const surfaces = [v['--glass-bg-solid'], v['--glass-bg-subtle'], v['--canvas-bg-a']];
    for (const bg of surfaces) {
      const rp = contrastRatio(v['--ink-primary'], bg, v['--canvas-bg-a']);
      const rs = contrastRatio(v['--ink-secondary'], bg, v['--canvas-bg-a']);
      const rm = contrastRatio(v['--ink-muted'], bg, v['--canvas-bg-a']);
      assert.ok(rp >= 7.0, `CSS ${name}: --ink-primary on ${bg} is ${rp.toFixed(2)}:1`);
      assert.ok(rs >= 4.5, `CSS ${name}: --ink-secondary on ${bg} is ${rs.toFixed(2)}:1`);
      assert.ok(rm >= 4.5, `CSS ${name}: --ink-muted on ${bg} is ${rm.toFixed(2)}:1`);
    }
    const rForest = contrastRatio(v['--forest'], v['--glass-bg-solid']);
    assert.ok(rForest >= 4.5, `CSS ${name}: --forest on solid glass is ${rForest.toFixed(2)}:1`);
    const isDark = name === 'emerald' || name === 'midnight';
    const btnFg = isDark ? (name === 'emerald' ? '#0f201b' : '#0e1726') : '#ffffff';
    const rBtn = contrastRatio(btnFg, v['--forest']);
    assert.ok(rBtn >= 4.5, `CSS ${name}: primary button text (${btnFg}) on --forest (${v['--forest']}) is ${rBtn.toFixed(2)}:1`);
  }

  assert.ok(css.includes(':focus-visible'), 'Global WCAG 2.2 focus-visible outline must exist');
  assert.ok(css.includes('prefers-reduced-motion'), 'Reduced-motion media query must exist');

  // Verify guide.html palette meets WCAG AA too
  const guideHtml = fs.readFileSync(path.join(ROOT, 'guide.html'), 'utf8');
  const gm = guideHtml.match(/:root\s*\{([\s\S]*?)\}/);
  assert.ok(gm);
  const gVars = {};
  for (const line of gm[1].split('\n')) {
    const vm = line.match(/(--[a-z0-9-]+)\s*:\s*([^;]+);/i);
    if (vm) gVars[vm[1]] = vm[2].trim();
  }
  assert.ok(contrastRatio(gVars['--ink-muted'], gVars['--bg']) >= 4.5, 'guide.html --ink-muted must pass AA');
  assert.ok(contrastRatio(gVars['--gold'], gVars['--bg']) >= 4.5, 'guide.html --gold must pass AA');
});
