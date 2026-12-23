/**
 * exporter.js — 100% Client-Side Poster Export (Vector SVG, 24×36 Archival Wall Poster w/ QR,
 * High-Res 300 DPI PNG, and Print/PDF).
 * Zero server calls — everything executes locally inside the user's browser.
 */

import { renderQrSvg } from '../core/qr-encoder.js';
import { CREST_PACKS } from './chart-renderer.js';

function escXml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeFilename(name) {
  return (name || 'family-tree')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'family-tree';
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Download crisp infinite-resolution Vector SVG (ideal for 24x36" or 36x48" print shops!)
 */
export function exportSvg(svgString, baseTitle) {
  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  triggerDownload(blob, `${sanitizeFilename(baseTitle)}.svg`);
}

/**
 * Composes a museum-grade 24×36" (2400×3600 or 3600×2400 landscape) Archival Wall Poster SVG
 * featuring a double mat border, family crest header, title typography, centered diagram,
 * and a scannable bottom-right QR code linking straight back to the interactive Family Archive.
 */
export function buildArchivalWallPosterSvg(chartSvg, opts = {}) {
  const title = String(opts.title || 'Family Tree Archive').trim();
  const subtitle = String(opts.subtitle || 'Family Tree Studio · Heirloom Edition').trim();
  const shareUrl = String(opts.shareUrl || '').trim();
  const theme = opts.theme || {};
  const bg = theme.bg || '#FAF6EE';
  const ink = theme.titleColor || '#1C2420';
  const muted = theme.subtitleColor || '#6B6052';
  const gold = theme.accentGold || '#C5A55A';
  const forest = theme.selectedStroke || '#1E4237';
  const crest = CREST_PACKS?.[opts.crestPack] || CREST_PACKS?.classic || { svg: '' };

  // Detect chart aspect ratio to choose Landscape 36×24 vs Portrait 24×36 cleanly
  const vbMatch = String(chartSvg || '').match(/viewBox="([^"]+)"/i);
  let cw = 1400;
  let ch = 900;
  if (vbMatch) {
    const parts = vbMatch[1].trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      cw = parts[2];
      ch = parts[3];
    }
  }
  const landscape = cw >= ch * 1.15;
  const W = landscape ? 3600 : 2400;
  const H = landscape ? 2400 : 3600;

  const headerH = 310;
  const footerH = 260;
  const padX = 140;
  const bodyX = padX;
  const bodyY = headerH + 30;
  const bodyW = W - padX * 2;
  const bodyH = H - headerH - footerH - 60;

  // Strip outer XML header if present and nest inner chart SVG cleanly via viewBox scaling
  const cleanChart = String(chartSvg || '')
    .replace(/^<\?xml[^>]*>\s*/i, '')
    .replace(/<svg\b([^>]*)>/i, (_, attrs) => {
      const cleanedAttrs = attrs
        .replace(/\b(width|height|x|y|preserveAspectRatio)="[^"]*"/gi, '')
        .trim();
      return `<svg x="${bodyX}" y="${bodyY}" width="${bodyW}" height="${bodyH}" preserveAspectRatio="xMidYMid meet" ${cleanedAttrs}>`;
    });

  let qrBlock = '';
  if (shareUrl) {
    try {
      const qrObj = renderQrSvg(shareUrl, { size: 148, margin: 2, fg: forest, bg: '#FFFFFF' });
      const rawQr = typeof qrObj === 'string' ? qrObj : (qrObj?.svg || '');
      const nestedQr = rawQr.replace(/<svg\b([^>]*)>/i, (_, attrs) => {
        const cleaned = attrs.replace(/\b(width|height|x|y)="[^"]*"/gi, '').trim();
        return `<svg x="${W - padX - 156}" y="${H - footerH + 34}" width="144" height="144" ${cleaned}>`;
      });
      qrBlock = `
        <rect x="${W - padX - 166}" y="${H - footerH + 24}" width="164" height="164" rx="12" fill="#FFFFFF" stroke="${gold}" stroke-width="2"/>
        ${nestedQr}
        <text x="${W - padX - 84}" y="${H - footerH + 208}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="18" font-weight="600" fill="${muted}" letter-spacing="0.8">SCAN TO EXPLORE LIVE</text>
      `;
    } catch {}
  }

  const stampDate = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  const crestMarkup = crest?.svg
    ? `<g transform="translate(${W / 2 - 30}, 86) scale(2.5)" color="${forest}">${crest.svg}</g>`
    : '';

  const maxTitleW = W - padX * 2 - 40;
  const estTitleW = String(title || '').length * 40;
  const titleFontSize = estTitleW > maxTitleW ? Math.max(38, Math.floor((maxTitleW / Math.max(1, String(title || '').length)) * 1.72)) : 70;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <rect width="${W}" height="${H}" fill="${bg}"/>
  <rect x="48" y="48" width="${W - 96}" height="${H - 96}" rx="18" fill="none" stroke="${gold}" stroke-width="4" stroke-opacity="0.72"/>
  <rect x="68" y="68" width="${W - 136}" height="${H - 136}" rx="12" fill="none" stroke="${gold}" stroke-width="1.8" stroke-opacity="0.42"/>
  ${crestMarkup}
  <text x="${W / 2}" y="206" text-anchor="middle" font-family="Georgia, 'Newsreader', serif" font-size="${titleFontSize}" font-weight="700" fill="${ink}" letter-spacing="0.5">${escXml(title)}</text>
  <text x="${W / 2}" y="256" text-anchor="middle" font-family="system-ui, 'Plus Jakarta Sans', sans-serif" font-size="26" font-weight="500" fill="${muted}" letter-spacing="1.4">${escXml(subtitle.toUpperCase())}</text>
  <line x1="${W / 2 - 220}" y1="286" x2="${W / 2 + 220}" y2="286" stroke="${gold}" stroke-width="2.2" stroke-opacity="0.65"/>
  ${cleanChart}
  <line x1="${padX}" y1="${H - footerH}" x2="${W - padX}" y2="${H - footerH}" stroke="${gold}" stroke-width="1.6" stroke-opacity="0.45"/>
  <text x="${padX}" y="${H - footerH + 78}" font-family="Georgia, serif" font-size="30" font-weight="600" fill="${ink}">Archival Wall Print · ${landscape ? '36 × 24 in' : '24 × 36 in'}</text>
  <text x="${padX}" y="${H - footerH + 120}" font-family="system-ui, sans-serif" font-size="22" fill="${muted}">Prepared ${escXml(stampDate)} · Family Tree Studio</text>
  ${qrBlock}
</svg>`;
}

/**
 * Exports a print-shop ready 24×36 / 36×24 Museum Archival Wall Poster SVG.
 */
export function exportArchivalWallPoster(chartSvg, opts = {}) {
  const posterSvg = buildArchivalWallPosterSvg(chartSvg, opts);
  exportSvg(posterSvg, opts.filename || `${opts.title || 'family-tree'}-archival-poster`);
  return posterSvg;
}

async function inlineSvgImageHrefs(svgString) {
  if (!svgString || typeof fetch !== 'function') return svgString;
  const hrefRe = /(<image\b[^>]*?\bhref=")([^"]+)(")/gi;
  const uniqueUrls = new Set();
  let m;
  while ((m = hrefRe.exec(svgString)) !== null) {
    const raw = m[2].replace(/&amp;/g, '&');
    if (raw && !raw.startsWith('data:')) uniqueUrls.add(m[2]);
  }
  if (uniqueUrls.size === 0) return svgString;

  const replacements = new Map();
  await Promise.all([...uniqueUrls].map(async (escapedUrl) => {
    try {
      const cleanUrl = escapedUrl.replace(/&amp;/g, '&');
      const res = await fetch(cleanUrl);
      if (!res.ok) return;
      const blob = await res.blob();
      const dataUrl = await new Promise((resolve) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result || ''));
        fr.onerror = () => resolve('');
        fr.readAsDataURL(blob);
      });
      if (dataUrl.startsWith('data:')) replacements.set(escapedUrl, dataUrl);
    } catch {}
  }));

  if (replacements.size === 0) return svgString;
  return svgString.replace(hrefRe, (full, pre, href, post) => {
    return replacements.has(href) ? `${pre}${replacements.get(href)}${post}` : full;
  });
}

/**
 * Rasterize SVG onto an offscreen HiDPI canvas for a sharp, print-ready PNG.
 */
export async function exportPng(svgString, width, height, baseTitle) {
  // Choose high scale while staying safely under browser max canvas limits (~10,000px)
  const maxDim = 6400;
  const scale = Math.min(2.5, maxDim / Math.max(width, height, 1));
  const outW = Math.round(width * scale);
  const outH = Math.round(height * scale);

  const selfContainedSvg = await inlineSvgImageHrefs(svgString);
  const svgBlob = new Blob([selfContainedSvg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Could not rasterize SVG to PNG'));
      i.src = url;
    });
    if (typeof img.decode === 'function') {
      await img.decode().catch(() => {});
    }

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, outW, outH);

    const pngBlob = await new Promise((resolve, reject) => {
      canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Canvas PNG export failed'))), 'image/png');
    });
    triggerDownload(pngBlob, `${sanitizeFilename(baseTitle)}-print.png`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Opens a clean, chrome-free print window so the user can Print or Save as PDF directly.
 */
export function exportPrintPdf(svgString, baseTitle) {
  const win = window.open('', '_blank', 'width=1100,height=800');
  if (!win) {
    // Fallback to native window.print() if popup blocked
    window.print();
    return;
  }
  win.document.open();
  win.document.write(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <title>${baseTitle.replace(/</g, '&lt;')}</title>
  <style>
    @page { margin: 0.35in; size: auto; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 16px; background: #fff; display: flex; flex-direction: column; align-items: center; font-family: system-ui, sans-serif; }
    .print-bar { display: flex; gap: 10px; margin-bottom: 14px; padding: 10px 16px; background: #f4f1ea; border-radius: 8px; border: 1px solid #d9d0be; }
    .print-bar button { padding: 7px 14px; border-radius: 6px; border: 1px solid #263832; background: #263832; color: #fff; font-weight: 600; cursor: pointer; }
    .print-bar button.sec { background: #fff; color: #263832; }
    svg { max-width: 100%; height: auto; display: block; }
    @media print { .print-bar { display: none !important; } body { padding: 0; } svg { width: 100%; max-height: 100vh; } }
  </style>
</head>
<body>
  <div class="print-bar">
    <button onclick="window.print()">Print / Save as PDF</button>
    <button class="sec" onclick="window.close()">Close</button>
  </div>
  ${svgString}
</body>
</html>`);
  win.document.close();
}

/**
 * Builds a print-ready 5x7 Heirloom Greeting Card Insert HTML document with embedded crisp QR SVG.
 */
export function buildGreetingCardInsertHtml({
  title = 'Family Tree Archive',
  subtitle = 'Scan to explore stories, photos & generations',
  note = 'Open your phone camera and scan the QR code below to explore our interactive family tree, photos, and life stories.',
  shareUrl = '',
  qrSvg = '',
  accentColor = '#1E3F35',
  goldColor = '#9A6F22',
} = {}) {
  const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  let resolvedQr = qrSvg;
  if (!resolvedQr && shareUrl) {
    try {
      const q = renderQrSvg(shareUrl, { size: 220, fg: '#1A2320', bg: '#FFFFFF', ecLevel: 'M' });
      resolvedQr = typeof q === 'string' ? q : (q?.svg || '');
    } catch {}
  }
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <title>${esc(title)} — 5×7 Greeting Card Insert</title>
  <style>
    @page { size: 5in 7in; margin: 0; }
    * { box-sizing: border-box; }
    body { margin: 0; background: #ede7da; font-family: Georgia, "Times New Roman", serif; display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 100vh; padding: 18px; color: #1a2320; }
    .print-bar { display: flex; gap: 10px; margin-bottom: 14px; font-family: system-ui, sans-serif; }
    .print-bar button { padding: 8px 16px; border-radius: 999px; border: 1px solid ${esc(accentColor)}; background: ${esc(accentColor)}; color: #fff; font-weight: 600; cursor: pointer; }
    .print-bar button.sec { background: #fff; color: ${esc(accentColor)}; }
    .card-5x7 { width: 5in; height: 7in; background: #faf6ee; padding: 0.34in; box-shadow: 0 14px 36px rgba(0,0,0,0.16); display: flex; }
    .frame-outer { flex: 1; border: 2px solid ${esc(goldColor)}; padding: 7px; display: flex; }
    .frame-inner { flex: 1; border: 1px solid rgba(154,111,34,0.45); padding: 0.32in 0.28in; display: flex; flex-direction: column; align-items: center; justify-content: space-between; text-align: center; }
    .eyebrow { font-family: system-ui, sans-serif; font-size: 9pt; letter-spacing: 0.16em; text-transform: uppercase; color: ${esc(goldColor)}; font-weight: 700; }
    h1 { margin: 8px 0 4px; font-size: 21pt; line-height: 1.15; color: ${esc(accentColor)}; }
    .sub { font-size: 10.5pt; color: #4f5c56; margin: 0; font-style: italic; }
    .qr-box { background: #fff; padding: 14px; border-radius: 12px; border: 1px solid #d9d0be; box-shadow: 0 4px 14px rgba(0,0,0,0.06); }
    .qr-box svg { width: 2.15in; height: 2.15in; display: block; }
    .note { font-size: 10pt; line-height: 1.48; color: #2f3a35; max-width: 3.7in; margin: 0; }
    .footer-url { font-family: ui-monospace, monospace; font-size: 7.5pt; color: #707c76; word-break: break-all; max-width: 3.9in; }
    @media print { body { background: #fff; padding: 0; } .print-bar { display: none !important; } .card-5x7 { box-shadow: none; } }
  </style>
</head>
<body>
  <div class="print-bar">
    <button onclick="window.print()">🖨️ Print / Save 5×7 Card PDF</button>
    <button class="sec" onclick="window.close()">Close</button>
  </div>
  <article class="card-5x7">
    <div class="frame-outer">
      <div class="frame-inner">
        <div>
          <div class="eyebrow">Interactive Family Archive</div>
          <h1>${esc(title)}</h1>
          <p class="sub">${esc(subtitle)}</p>
        </div>
        <div class="qr-box">${resolvedQr}</div>
        <p class="note">${esc(note)}</p>
        ${shareUrl ? `<div class="footer-url">${esc(shareUrl)}</div>` : ''}
      </div>
    </div>
  </article>
</body>
</html>`;
}

export function exportGreetingCardInsert(opts = {}) {
  const html = buildGreetingCardInsertHtml(opts);
  const win = window.open('', '_blank', 'width=720,height=920');
  if (!win) {
    triggerDownload(new Blob([html], { type: 'text/html;charset=utf-8' }), `${sanitizeFilename(opts.title || 'family-tree')}-5x7-card.html`);
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
}

