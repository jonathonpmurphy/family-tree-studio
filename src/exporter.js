/**
 * exporter.js — 100% Client-Side Poster Export (Vector SVG, High-Res 300 DPI PNG, and Print/PDF).
 * Zero server calls — everything executes locally inside the user's browser.
 */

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
 * Rasterize SVG onto an offscreen HiDPI canvas for a sharp, print-ready PNG.
 */
export async function exportPng(svgString, width, height, baseTitle) {
  // Choose high scale while staying safely under browser max canvas limits (~10,000px)
  const maxDim = 6400;
  const scale = Math.min(2.5, maxDim / Math.max(width, height, 1));
  const outW = Math.round(width * scale);
  const outH = Math.round(height * scale);

  const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Could not rasterize SVG to PNG'));
      i.src = url;
    });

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
