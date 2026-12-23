/**
 * feedback-modal.js — Accessible In-App Feedback Dialog with Automatic Screenshot Capture,
 * Touch/Mouse Highlight Annotation, Full Page Context Preview & Private Vault Delivery.
 *
 * Mounts in its own top-level overlay (#feedback-modal-overlay, z-index 165) so triggering
 * Feedback from ANY view, Inspector drawer, or open dialog preserves the exact screen underneath!
 */

import {
  FEEDBACK_CATEGORIES,
  buildFeedbackContext,
  captureStudioScreenshot,
  captureDisplayMediaScreenshot,
  readImageFileAsScreenshot,
  compressCanvasToJpeg,
  formatFeedbackMarkdown,
  saveLocalFeedbackEntry,
} from '../core/feedback-capture.js';
import { getFirebaseAuthState } from '../integrations/google-workspace.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 500);
}

/**
 * Builds a clean self-contained HTML feedback report card for offline/demo downloads.
 */
export function buildStandaloneFeedbackHtml({ category, summary, message, context, screenshotDataUrl }) {
  const md = formatFeedbackMarkdown({ category, summary, message, context });
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Family Tree Studio Feedback — ${esc(summary || category || 'Report')}</title>
<style>
  body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#FAF6EE;color:#17231F;margin:0;padding:24px;line-height:1.55}
  .card{max-width:860px;margin:0 auto;background:#FFF;border:1px solid #D8CFC0;border-radius:16px;padding:24px;box-shadow:0 12px 32px rgba(23,35,31,.08)}
  h1{margin:0 0 8px;font-size:22px;color:#1E4237}
  .meta{font-size:13px;color:#4D5F59;margin-bottom:16px}
  .msg{background:#F7F4EC;border:1px solid #E5DEC9;border-radius:12px;padding:14px 16px;white-space:pre-wrap;font-size:14.5px;margin-bottom:18px}
  img{max-width:100%;height:auto;border-radius:10px;border:1px solid #D8CFC0;display:block;margin:12px 0 18px}
  pre{background:#17231F;color:#F6F2E9;padding:14px;border-radius:10px;overflow:auto;font-size:12px;line-height:1.5}
</style>
</head>
<body>
  <div class="card">
    <h1>Family Tree Studio Feedback</h1>
    <div class="meta">${esc(context?.humanSummary || '')}</div>
    <div class="msg">${esc(message || '')}</div>
    ${screenshotDataUrl ? `<img src="${screenshotDataUrl}" alt="Captured screen preview" />` : ''}
    <pre>${esc(md)}</pre>
  </div>
</body>
</html>`;
}

let feedbackOpening = false;

/**
 * Opens the in-app Feedback dialog on top of the current screen.
 * Immediately captures page context + automatic screenshot BEFORE showing the backdrop!
 */
export async function openFeedbackModal({
  state,
  registry,
  bridgeClient,
  activeLiveMap = null,
  inspectorOpen = false,
  activeModalTitle = '',
  lightboxOpen = false,
  showToast = () => {},
  onSubmitted = null,
}) {
  // Prevent stacking duplicate feedback overlays or wiping unsaved text on repeat Shift+F
  const existing = document.getElementById('feedback-modal-overlay');
  if (existing) {
    const focusEl = existing.querySelector('#fb-summary, #fb-message, textarea, input, button');
    focusEl?.focus?.();
    return;
  }
  if (feedbackOpening) return;
  feedbackOpening = true;

  let context;
  let screenshot = null;
  try {
    // 1. Capture exact live page context BEFORE opening the feedback modal
    context = buildFeedbackContext({
      state,
      registry,
      activeLiveMap,
      inspectorOpen,
      activeModalTitle,
      lightboxOpen,
    });

    // 2. Capture automatic zero-popup screenshot BEFORE mounting the overlay
    try {
      screenshot = await captureStudioScreenshot({
        activeLiveMap,
        contextSummary: context.humanSummary,
      });
    } catch {
      screenshot = null;
    }

    if (document.getElementById('feedback-modal-overlay')) return;
  } finally {
    feedbackOpening = false;
  }

  // Resolve whether this user can submit directly to the active private vault or to the hosted Studio App Repo
  const fbAuth = getFirebaseAuthState();
  const activeVault = typeof registry?.getActive === 'function' ? registry.getActive() : null;
  const memberVaults = bridgeClient?.profile?.vaults || [];
  const activeMembership = activeVault
    ? memberVaults.find(v => v.vaultId === activeVault.id || v.slug === activeVault.id)
    : null;
  const targetPrivateVaultId = (bridgeClient?.isAuthenticated() && (activeMembership?.vaultId || (activeVault?.source === 'cloud-bridge' || activeVault?.kind === 'private' ? activeVault.id : ''))) || '';
  const targetVaultTitle = activeMembership?.title || activeVault?.label || targetPrivateVaultId;
  const isDemoTree = Boolean(activeVault?.kind === 'demo' || state?.tree?.meta?.isDemo);
  const canSubmitToAppRepo = Boolean(
    bridgeClient?.isConfigured() ||
    (typeof window !== 'undefined' && window.location?.protocol?.startsWith('http'))
  );

  let category = 'bug';
  let summary = '';
  let message = '';
  let destination = targetPrivateVaultId ? 'private' : 'app'; // 'private' | 'app'
  let includeScreenshot = Boolean(screenshot?.dataUrl);
  let drawMode = false;
  let strokes = []; // Array of [{x,y}, ...] in canvas pixel coords
  let baseImageEl = null;
  let submitting = false;
  let submittedResult = null;
  let errorMsg = '';

  const buildSanitizedPublicContext = (ctx) => {
    if (!ctx || isDemoTree) return ctx;
    return {
      ...ctx,
      humanSummary: String(ctx.humanSummary || '')
        .replace(/Selected:\s*[^·]+/i, 'Selected: [Redacted]')
        .replace(/Focus:\s*[^·]+/i, 'Focus: [Redacted]'),
      vault: {
        ...(ctx.vault || {}),
        activeId: 'personal-tree',
        activeTitle: 'Personal Family Tree (Redacted for Public Triage)',
      },
      focus: {
        ...(ctx.focus || {}),
        rootName: ctx.focus?.rootName ? '[Redacted]' : '',
        selectedName: ctx.focus?.selectedName ? '[Redacted]' : '',
      },
    };
  };

  const supportsDisplayMedia = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getDisplayMedia);

  const overlay = document.createElement('div');
  overlay.id = 'feedback-modal-overlay';
  overlay.className = 'modal-backdrop feedback-modal-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'fb-modal-title');
  document.body.appendChild(overlay);

  const close = () => {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('paste', onPasteImage);
    overlay.remove();
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  const onPasteImage = async (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          try {
            const shot = await readImageFileAsScreenshot(file);
            if (shot) {
              screenshot = shot;
              strokes = [];
              includeScreenshot = true;
              errorMsg = '';
              showToast('📋 Pasted screenshot into feedback!');
              draw();
            }
          } catch (err) {
            errorMsg = err?.message || 'Unable to read pasted image.';
            draw();
          }
          break;
        }
      }
    }
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('paste', onPasteImage);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  function renderAnnotatedCanvas() {
    const canvas = overlay.querySelector('#fb-shot-canvas');
    if (!canvas || !screenshot?.dataUrl) return;

    const paint = (img) => {
      const w = img.naturalWidth || screenshot.width || 960;
      const h = img.naturalHeight || screenshot.height || 600;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      if (strokes.length > 0) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const strokeWidth = Math.max(4, Math.round(w / 180));
        for (const pts of strokes) {
          if (!pts || pts.length < 2) continue;
          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
          ctx.strokeStyle = 'rgba(255,255,255,0.9)';
          ctx.lineWidth = strokeWidth + 4;
          ctx.stroke();

          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
          ctx.strokeStyle = '#DC2626';
          ctx.lineWidth = strokeWidth;
          ctx.stroke();
        }
        ctx.restore();
      }
    };

    if (baseImageEl && baseImageEl.src === screenshot.dataUrl && baseImageEl.complete && baseImageEl.naturalWidth > 0) {
      paint(baseImageEl);
    } else {
      const img = new Image();
      img.onload = () => {
        baseImageEl = img;
        paint(img);
      };
      img.src = screenshot.dataUrl;
    }
  }

  function getFinalScreenshotDataUrl() {
    if (!includeScreenshot || !screenshot?.dataUrl) return '';
    if (strokes.length === 0) return screenshot.dataUrl;
    const canvas = overlay.querySelector('#fb-shot-canvas');
    if (canvas && canvas.width > 0 && canvas.height > 0) {
      const merged = compressCanvasToJpeg(canvas);
      if (merged?.dataUrl) return merged.dataUrl;
    }
    return screenshot.dataUrl;
  }

  function bindCanvasDrawing() {
    const canvas = overlay.querySelector('#fb-shot-canvas');
    if (!canvas) return;
    let activeStroke = null;

    const toCanvasPt = (ev) => {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return { x: 0, y: 0 };
      return {
        x: ((ev.clientX - rect.left) / rect.width) * canvas.width,
        y: ((ev.clientY - rect.top) / rect.height) * canvas.height,
      };
    };

    canvas.addEventListener('pointerdown', (ev) => {
      if (!drawMode) return;
      ev.preventDefault();
      canvas.setPointerCapture?.(ev.pointerId);
      activeStroke = [toCanvasPt(ev)];
      strokes.push(activeStroke);
      renderAnnotatedCanvas();
    });
    canvas.addEventListener('pointermove', (ev) => {
      if (!drawMode || !activeStroke) return;
      ev.preventDefault();
      activeStroke.push(toCanvasPt(ev));
      renderAnnotatedCanvas();
    });
    const finish = () => {
      if (!activeStroke) return;
      activeStroke = null;
      const undoBtn = overlay.querySelector('#fb-undo-draw-btn');
      if (undoBtn) undoBtn.disabled = strokes.length === 0;
    };
    canvas.addEventListener('pointerup', finish);
    canvas.addEventListener('pointercancel', finish);
  }

  function draw() {
    const activeCat = FEEDBACK_CATEGORIES.find(c => c.id === category) || FEEDBACK_CATEGORIES[0];
    const isPrivateDest = Boolean(destination === 'private' && targetPrivateVaultId);
    const destLabel = isPrivateDest
      ? `${targetVaultTitle} (Private Vault)`
      : 'Family Tree Studio Repo & Triage Inbox';
    const methodBadge = strokes.length > 0
      ? 'Annotated'
      : screenshot?.method === 'screen-capture'
        ? 'Full Screen Capture'
        : screenshot?.method === 'attached-image'
          ? 'Attached Image'
          : screenshot?.method === 'auto-dom'
            ? 'Auto-Captured Screen'
            : screenshot
              ? 'Auto-Captured Canvas'
              : 'No Screenshot';
    const sizeKb = screenshot?.bytesApprox ? `${Math.max(1, Math.round(screenshot.bytesApprox / 1024))} KB` : '';

    if (submittedResult) {
      const sentToApp = submittedResult.target === 'app' || !isPrivateDest;
      overlay.innerHTML = `
        <div class="modal-card fb-modal-card">
          <div class="modal-header">
            <div>
              <h2 id="fb-modal-title" class="modal-title">✅ Feedback Stored — Thank You!</h2>
              <p class="modal-subtitle">${sentToApp
                ? `Logged directly to <strong>${esc(submittedResult.repo || 'family-tree-studio')}</strong> &amp; Studio Triage Inbox`
                : `Saved privately to <strong>${esc(targetVaultTitle)}</strong>`}</p>
            </div>
            <button id="fb-close-x" class="icon-close" type="button" aria-label="Close feedback dialog">✕</button>
          </div>
          <div class="modal-body">
            <div class="ws-success" role="status">
              <strong>Report ID: <code>${esc(submittedResult.feedback?.id || 'saved')}</code></strong>
              <div style="margin-top:4px;font-size:12.5px">
                Stored your exact page context${submittedResult.screenshotCommitted || submittedResult.feedback?.screenshotPreview ? ' and screenshot' : ''} for review and triage in <strong>Apps → Admin Feedback Inbox</strong>.
              </div>
              ${submittedResult.issueUrl ? `<div style="margin-top:6px"><a class="ext-link" href="${esc(submittedResult.issueUrl)}" target="_blank" rel="noopener noreferrer">${sentToApp ? 'Open GitHub Triage Issue ↗' : 'Open Private Archive Issue ↗'}</a></div>` : ''}
            </div>
            <div class="fb-context-chip" style="margin-top:10px">
              <span aria-hidden="true">📍</span>
              <span>${esc(context.humanSummary)}</span>
            </div>
            <div class="fb-footer-actions" style="margin-top:14px">
              <button id="fb-done-copy-btn" class="btn-pill btn-pill-secondary" type="button">📋 Copy Report Markdown</button>
              <button id="fb-done-close-btn" class="btn-pill btn-pill-primary" type="button">Done</button>
            </div>
          </div>
        </div>
      `;
      overlay.querySelector('#fb-close-x')?.addEventListener('click', close);
      overlay.querySelector('#fb-done-close-btn')?.addEventListener('click', close);
      overlay.querySelector('#fb-done-copy-btn')?.addEventListener('click', async () => {
        const md = formatFeedbackMarkdown({
          category,
          summary,
          message,
          reporter: fbAuth.user?.displayName || fbAuth.user?.email || '',
          context,
          screenshotPath: submittedResult.feedback?.screenshotPath || '',
        });
        try {
          await navigator.clipboard.writeText(md);
          showToast('📋 Copied feedback report to clipboard!');
        } catch {
          showToast('Could not access clipboard.');
        }
      });
      return;
    }

    overlay.innerHTML = `
      <div class="modal-card fb-modal-card">
        <div class="modal-header">
          <div>
            <h2 id="fb-modal-title" class="modal-title">💬 Send Feedback</h2>
            <p class="modal-subtitle">Stored directly in <strong>${esc(destLabel)}</strong> for review &amp; triage — no local download needed.</p>
          </div>
          <button id="fb-close-x" class="icon-close" type="button" aria-label="Close feedback dialog">✕</button>
        </div>

        <div class="modal-body fb-modal-body">
          ${errorMsg ? `<div class="ws-alert" role="alert">${esc(errorMsg)}</div>` : ''}

          ${targetPrivateVaultId && canSubmitToAppRepo ? `
            <div class="fb-field-group">
              <label class="fb-label">Where should this report be stored?</label>
              <div class="seg-control seg-2">
                <button class="seg-btn ${isPrivateDest ? 'active' : ''}" type="button" data-fb-dest="private">🔐 ${esc(targetVaultTitle)} (Private)</button>
                <button class="seg-btn ${!isPrivateDest ? 'active' : ''}" type="button" data-fb-dest="app">🛠️ Studio App (Public Repo)</button>
              </div>
            </div>
          ` : ''}

          <!-- 1. Category Pills -->
          <div class="fb-cat-grid" role="radiogroup" aria-label="Feedback category">
            ${FEEDBACK_CATEGORIES.map(c => `
              <button class="fb-cat-pill ${category === c.id ? 'active' : ''}" type="button" role="radio" aria-checked="${category === c.id ? 'true' : 'false'}" data-fb-cat="${c.id}">
                <span aria-hidden="true">${c.icon}</span>
                <span>${esc(c.label)}</span>
              </button>
            `).join('')}
          </div>

          <!-- 2. Summary & Message -->
          <div class="fb-field-group">
            <label class="fb-label" for="fb-summary-input">Short headline <span class="fb-opt">(optional)</span></label>
            <input id="fb-summary-input" class="studio-input" type="text" maxlength="160" value="${esc(summary)}" placeholder="e.g. Pin shows wrong place, or text overlaps in dropdown" />
          </div>

          <div class="fb-field-group">
            <label class="fb-label" for="fb-message-input">What did you notice?</label>
            <textarea id="fb-message-input" class="studio-input fb-textarea" rows="3" maxlength="4000" placeholder="${esc(activeCat.placeholder)}">${esc(message)}</textarea>
          </div>

          <!-- 3. Auto-Captured Screenshot Preview + Annotation Tools -->
          <div class="fb-shot-box">
            <div class="fb-shot-header">
              <label class="fb-check-label">
                <input id="fb-include-shot" type="checkbox" ${includeScreenshot && screenshot ? 'checked' : ''} ${!screenshot ? 'disabled' : ''} />
                <span>Include screenshot</span>
              </label>
              <span class="fb-shot-meta">${esc(methodBadge)}${sizeKb ? ` · ${sizeKb}` : ''}</span>
            </div>
            ${(!isPrivateDest && !isDemoTree && includeScreenshot) ? `
              <div style="font-size:11.5px;color:var(--ink-secondary);margin-bottom:6px">
                ℹ️ Submitting to the public Studio repo — uncheck <strong>Include screenshot</strong> above if your screen shows private family details (tree names in metadata are redacted automatically).
              </div>
            ` : ''}

            ${screenshot && includeScreenshot ? `
              <div class="fb-canvas-wrap ${drawMode ? 'is-drawing' : ''}">
                <canvas id="fb-shot-canvas" class="fb-shot-canvas" aria-label="Captured screenshot preview${drawMode ? ' — drag to circle or highlight an area' : ''}"></canvas>
                ${drawMode ? '<span class="fb-draw-hint">Drag to circle or point at an issue</span>' : ''}
              </div>
            ` : `
              <div class="fb-shot-empty">
                ${screenshot ? 'Screenshot excluded — check the box above to include it.' : 'No automatic capture yet — tap Retake, attach a photo, or paste (⌘V / Ctrl+V).'}
              </div>
            `}

            <div class="fb-shot-tools">
              ${screenshot && includeScreenshot ? `
                <button id="fb-draw-toggle-btn" class="btn-pill ${drawMode ? 'btn-pill-primary' : 'btn-pill-secondary'} fb-tool-btn" type="button" aria-pressed="${drawMode ? 'true' : 'false'}">
                  ✏️ ${drawMode ? 'Highlighting On' : 'Highlight / Circle'}
                </button>
                <button id="fb-undo-draw-btn" class="btn-pill btn-pill-secondary fb-tool-btn" type="button" ${strokes.length === 0 ? 'disabled' : ''}>↶ Undo</button>
              ` : ''}
              <button id="fb-retake-btn" class="btn-pill btn-pill-secondary fb-tool-btn" type="button">🔄 Retake</button>
              ${supportsDisplayMedia ? '<button id="fb-screen-btn" class="btn-pill btn-pill-secondary fb-tool-btn" type="button" title="Capture pixel-exact browser tab or screen">🖥️ Full Screen</button>' : ''}
              <label class="btn-pill btn-pill-secondary fb-tool-btn fb-upload-label" tabindex="0">
                📎 Attach / Replace
                <input id="fb-file-input" type="file" accept="image/*" class="sr-only" />
              </label>
            </div>
          </div>

          <!-- 4. Captured Page Context Transparency Accordion -->
          <div class="fb-context-box">
            <div class="fb-context-chip">
              <span aria-hidden="true">📍</span>
              <span>${esc(context.humanSummary)}</span>
            </div>
            <details class="fb-context-details">
              <summary>Inspect captured page context${context.recentErrors.length > 0 ? ` (${context.recentErrors.length} error${context.recentErrors.length > 1 ? 's' : ''})` : ''}</summary>
              <div class="fb-context-grid">
                <div><strong>Page URL:</strong> <code>${esc(context.urlPath || '/')}</code></div>
                <div><strong>Vault:</strong> ${esc(context.vault.activeTitle)} (<code>${esc(context.vault.activeId)}</code>)</div>
                <div><strong>View:</strong> ${esc(context.view.name)} · ${context.view.generations ?? '—'} gen · lens=${esc(context.view.colorLens)} · theme=${esc(context.view.theme)}</div>
                <div><strong>Focus / Card:</strong> ${esc(context.focus.selectedName || context.focus.rootName || '—')} · inspector=${context.focus.inspectorOpen ? 'open' : 'closed'}${context.focus.activeModalTitle ? ` · dialog="${esc(context.focus.activeModalTitle)}"` : ''}</div>
                ${context.map ? `<div><strong>Map:</strong> ${esc(context.map.locationMode)} · group=${esc(context.map.groupBy)} · scope=${esc(context.map.scope)} · basemap=${esc(context.map.basemap || 'atlas')}</div>` : ''}
                <div><strong>Device:</strong> ${context.device.viewportWidth}×${context.device.viewportHeight} (${context.device.isMobile ? 'Mobile' : 'Desktop'}) · ${esc(context.device.browser)} on ${esc(context.device.os)} · v${esc(context.appVersion)}</div>
                ${context.recentErrors.length > 0 ? `<div class="fb-err-box"><strong>Recent Errors:</strong><ul>${context.recentErrors.slice(0, 4).map(er => `<li><code>${esc(er.message)}</code></li>`).join('')}</ul></div>` : ''}
              </div>
            </details>
          </div>

          <!-- 5. Action Bar -->
          <div class="fb-footer">
            <details class="fb-footer-secondary" style="font-size:12px">
              <summary style="cursor:pointer;color:var(--ink-secondary)">Offline copy options</summary>
              <div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap">
                <button id="fb-copy-btn" class="btn-pill btn-pill-secondary" type="button" style="height:30px;font-size:11.5px">📋 Copy Markdown</button>
                <button id="fb-download-btn" class="btn-pill btn-pill-secondary" type="button" style="height:30px;font-size:11.5px">⬇️ Download Offline HTML</button>
              </div>
            </details>
            <div class="fb-footer-primary">
              <button id="fb-cancel-btn" class="btn-pill btn-pill-secondary" type="button">Cancel</button>
              ${(isPrivateDest || canSubmitToAppRepo) ? `
                <button id="fb-submit-btn" class="btn-pill btn-pill-primary" type="button" ${submitting ? 'disabled' : ''}>
                  ${submitting ? 'Submitting…' : (isPrivateDest ? '🔐 Submit to Private Vault' : '🚀 Submit to Studio Repo')}
                </button>
              ` : `
                <button id="fb-save-local-btn" class="btn-pill btn-pill-primary" type="button">
                  📋 Copy &amp; Save Locally
                </button>
              `}
            </div>
          </div>
        </div>
      </div>
    `;

    // Sync inputs
    const summaryInput = overlay.querySelector('#fb-summary-input');
    const msgInput = overlay.querySelector('#fb-message-input');
    summaryInput?.addEventListener('input', () => { summary = summaryInput.value; });
    msgInput?.addEventListener('input', () => { message = msgInput.value; });

    overlay.querySelector('#fb-close-x')?.addEventListener('click', close);
    overlay.querySelector('#fb-cancel-btn')?.addEventListener('click', close);

    overlay.querySelectorAll('[data-fb-dest]').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextDest = btn.dataset.fbDest;
        if (nextDest === destination) return;
        destination = nextDest;
        if (destination === 'app' && !isDemoTree) {
          includeScreenshot = false;
          drawMode = false;
        }
        draw();
      });
    });

    overlay.querySelectorAll('[data-fb-cat]').forEach(btn => {
      btn.addEventListener('click', () => {
        category = btn.dataset.fbCat;
        draw();
        overlay.querySelector('#fb-message-input')?.focus();
      });
    });

    overlay.querySelector('#fb-include-shot')?.addEventListener('change', (e) => {
      includeScreenshot = Boolean(e.target.checked);
      if (!includeScreenshot) drawMode = false;
      draw();
    });

    overlay.querySelector('#fb-draw-toggle-btn')?.addEventListener('click', () => {
      drawMode = !drawMode;
      draw();
    });

    overlay.querySelector('#fb-undo-draw-btn')?.addEventListener('click', () => {
      if (strokes.length > 0) {
        strokes.pop();
        draw();
      }
    });

    overlay.querySelector('#fb-retake-btn')?.addEventListener('click', async () => {
      overlay.style.visibility = 'hidden';
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      try {
        const fresh = await captureStudioScreenshot({ activeLiveMap, contextSummary: context.humanSummary });
        if (fresh) {
          screenshot = fresh;
          strokes = [];
          includeScreenshot = true;
          showToast('📸 Re-captured screen!');
        }
      } catch {
        errorMsg = 'Could not recapture screen.';
      } finally {
        overlay.style.visibility = '';
        draw();
      }
    });

    overlay.querySelector('#fb-screen-btn')?.addEventListener('click', async () => {
      overlay.style.visibility = 'hidden';
      try {
        const fresh = await captureDisplayMediaScreenshot();
        if (fresh) {
          screenshot = fresh;
          strokes = [];
          includeScreenshot = true;
          errorMsg = '';
          showToast('🖥️ Captured full screen!');
        }
      } catch (err) {
        if (err?.name !== 'AbortError' && err?.name !== 'NotAllowedError') {
          errorMsg = err?.message || 'Screen capture was cancelled.';
        }
      } finally {
        overlay.style.visibility = '';
        draw();
      }
    });

    overlay.querySelector('#fb-file-input')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const shot = await readImageFileAsScreenshot(file);
        if (shot) {
          screenshot = shot;
          strokes = [];
          includeScreenshot = true;
          errorMsg = '';
          showToast('📎 Attached image to feedback!');
          draw();
        }
      } catch (err) {
        errorMsg = err?.message || 'Unable to load image file.';
        draw();
      }
    });

    const copyReport = async () => {
      const md = formatFeedbackMarkdown({
        category,
        summary,
        message: message || summary || '(Screenshot feedback)',
        reporter: fbAuth.user?.displayName || fbAuth.user?.email || '',
        context,
      });
      try {
        await navigator.clipboard.writeText(md);
        showToast('📋 Copied feedback + page context to clipboard!');
      } catch {
        showToast('Unable to copy to clipboard — try Download Offline HTML instead.');
      }
    };

    const downloadReport = () => {
      const finalShot = getFinalScreenshotDataUrl();
      const html = buildStandaloneFeedbackHtml({
        category,
        summary,
        message: message || summary || '(No notes entered)',
        context,
        screenshotDataUrl: finalShot,
      });
      const ts = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), `family-tree-feedback-${ts}.html`);
      saveLocalFeedbackEntry({ category, summary, message, context, screenshotDataUrl: finalShot });
      showToast('⬇️ Downloaded offline copy of feedback report!');
    };

    overlay.querySelector('#fb-copy-btn')?.addEventListener('click', copyReport);
    overlay.querySelector('#fb-download-btn')?.addEventListener('click', downloadReport);

    overlay.querySelector('#fb-save-local-btn')?.addEventListener('click', async () => {
      if (!message.trim() && !summary.trim()) {
        errorMsg = 'Please add a short note describing what you spotted.';
        draw();
        overlay.querySelector('#fb-message-input')?.focus();
        return;
      }
      const finalShot = getFinalScreenshotDataUrl();
      saveLocalFeedbackEntry({ category, summary, message, context, screenshotDataUrl: finalShot });
      await copyReport();
      close();
    });

    overlay.querySelector('#fb-submit-btn')?.addEventListener('click', async () => {
      const cleanMessage = message.trim() || summary.trim();
      if (!cleanMessage) {
        errorMsg = 'Please describe the issue or idea before sending.';
        draw();
        overlay.querySelector('#fb-message-input')?.focus();
        return;
      }
      submitting = true;
      errorMsg = '';
      draw();
      try {
        const finalShot = getFinalScreenshotDataUrl();
        let res;
        if (isPrivateDest) {
          res = await bridgeClient.submitFeedback(targetPrivateVaultId, {
            category,
            summary: summary.trim(),
            message: cleanMessage,
            context,
            screenshotDataUrl: finalShot,
          });
          showToast('🔐 Feedback stored privately in your vault!');
        } else {
          const outboundCtx = buildSanitizedPublicContext(context);
          res = await bridgeClient.submitAppFeedback({
            category,
            summary: summary.trim(),
            message: cleanMessage,
            context: outboundCtx,
            screenshotDataUrl: finalShot,
          });
          showToast('🚀 Feedback stored in Family Tree Studio repo for triage!');
        }
        saveLocalFeedbackEntry({ id: res?.feedback?.id, category, summary, message: cleanMessage, context, screenshotDataUrl: finalShot });
        submittedResult = res;
        if (typeof onSubmitted === 'function') onSubmitted(res);
      } catch (err) {
        errorMsg = err?.message || 'Could not submit feedback right now. Expand "Offline copy options" below to save a copy.';
      } finally {
        submitting = false;
        draw();
      }
    });

    if (screenshot && includeScreenshot) {
      renderAnnotatedCanvas();
      bindCanvasDrawing();
    }
  }

  draw();
  overlay.querySelector('#fb-message-input')?.focus();
}
