/**
 * qr-share-modal.js — Interactive "Share & Generate QR Code" Studio + Multi-Tree Display Picker.
 * Lets users generate 100% browser-local Vector SVG & High-Res PNG QR codes for the current view,
 * choose which loaded trees to include/hide, pick recipient preference behavior, OR create a compact
 * dynamic short QR code (?s=<code>) when connected to the Cloud Run / Firestore Bridge!
 */

import { renderQrSvg } from '../core/qr-encoder.js';
import { buildStudioShareUrl } from '../core/share-link.js';
import { displayName } from '../core/gedcom-parser.js';
import { exportGreetingCardInsert } from '../renderers/exporter.js';
import { enhancePersonSelect } from './person-picker.js';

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
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export function renderQrShareModal({
  registry,
  bridgeClient,
  state,
  openModal,
  showToast,
}) {
  const vaults = registry.listVaults();
  const active = registry.getActive();
  const people = state.tree?.list || [];

  let selectedVaultIds = new Set(active ? [active.id] : []);
  let extraVaultIdsText = '';
  let includeRoot = true;
  let selectedRootId = state.rootId || '';
  let includeStyle = true;
  let lockStyle = false;
  let includeTm = Boolean(state.timeMachineActive);
  let includeTour = false;
  let shortCode = '';
  let lastQr = null;

  const getSelectedRootName = () => {
    const p = state.tree?.individuals.get(selectedRootId);
    return p ? displayName(p, state.maskLiving) : '';
  };

  openModal(
    'Share & Generate Extensible QR Code',
    'Create a scannable QR code for this exact view, card, or multi-tree combination — 100% locally with zero data leakage.',
    '<div id="qr-share-root"></div>'
  );

  const container = document.getElementById('qr-share-root');

  function getVaultList() {
    const extras = extraVaultIdsText.split(',').map(s => s.trim()).filter(Boolean);
    return [...new Set([...selectedVaultIds, ...extras])];
  }

  function currentUrl() {
    const baseUrl = window.location.origin && window.location.origin !== 'null'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://example.org/family-tree-studio/';
    if (shortCode) {
      return buildStudioShareUrl(baseUrl, { shortCode });
    }
    const vList = getVaultList();
    return buildStudioShareUrl(baseUrl, {
      vaults: vList,
      rootId: includeRoot ? (selectedRootId || state.rootId) : null,
      view: state.view,
      generations: state.viewGens?.[state.view],
      includeStyle,
      lockStyle,
      theme: state.theme,
      crestPack: state.crestPack,
      maskLiving: state.maskLiving,
      timeMachineYear: includeTm ? state.timeMachineYear : null,
      tour: includeTour,
      promptVisibility: vList.length > 1,
    });
  }

  function draw() {
    const url = currentUrl();
    const rootName = getSelectedRootName();
    let qrHtml = '';
    try {
      lastQr = renderQrSvg(url, { size: 224, fg: '#1A2320', bg: '#FFFFFF', ecLevel: 'M' });
      qrHtml = `<div class="qr-svg-frame">${lastQr.svg}</div>
        <div class="qr-meta-pill">QR v${lastQr.version} · EC-${lastQr.ecLevel} · ${url.length} chars</div>`;
    } catch (err) {
      lastQr = null;
      qrHtml = `<div class="util-card"><p style="color:var(--danger)">${esc(err.message)}</p></div>`;
    }

    const vList = getVaultList();
    const canSaveShort = Boolean(bridgeClient?.isConfigured() || (window.location.origin && !window.location.origin.includes('github.io') && window.location.protocol.startsWith('http')));
    const rootSelectOpts = people
      .slice()
      .sort((a, b) => displayName(a, state.maskLiving).localeCompare(displayName(b, state.maskLiving)))
      .map(p => {
        const yr = p.birth?.date?.year ? ` (${p.birth.date.year})` : '';
        return `<option value="${esc(p.id)}" ${p.id === selectedRootId ? 'selected' : ''}>${esc(displayName(p, state.maskLiving))}${yr}</option>`;
      })
      .join('');

    container.innerHTML = `
      <div class="qr-layout">
        <div class="qr-preview-col">
          ${qrHtml}
          <div class="util-actions" style="justify-content:center;margin-top:8px;flex-wrap:wrap">
            <button id="qr-copy-url" class="btn-pill btn-pill-primary" type="button">Copy Link</button>
            <button id="qr-dl-svg" class="btn-pill btn-pill-secondary" type="button" ${lastQr ? '' : 'disabled'}>SVG</button>
            <button id="qr-dl-png" class="btn-pill btn-pill-secondary" type="button" ${lastQr ? '' : 'disabled'}>PNG Card</button>
            <button id="qr-print-5x7" class="btn-pill btn-pill-secondary" type="button" ${lastQr ? '' : 'disabled'}>💌 5×7 Gift Card</button>
          </div>
        </div>

        <div class="qr-options-col">
          <div class="panel-section">
            <div class="section-label">Trees Included in QR Code (${vList.length})</div>
            <div class="rel-chips">
              ${vaults.map(v => `<label class="rel-chip ${selectedVaultIds.has(v.id) ? 'rel-chip-accent' : ''}"><input type="checkbox" class="qr-vault-cb" value="${esc(v.id)}" ${selectedVaultIds.has(v.id) ? 'checked' : ''} /> ${esc(v.label)}</label>`).join('')}
            </div>
            <input id="qr-extra-vaults" class="studio-input" type="text" value="${esc(extraVaultIdsText)}" placeholder="Optional extra vault IDs (e.g. family-a, family-b)" />
            ${vList.length > 1 ? `<div style="font-size:11.5px;color:var(--forest)">✓ Recipients will be prompted to display all ${vList.length} joined trees or hide individual trees.</div>` : ''}
          </div>

          <div class="panel-section">
            <div class="section-label">Embedded View &amp; Recipient Preferences</div>
            <label class="switch-row">
              <span>Center on ${esc(rootName || 'focus person')}</span>
              <input id="qr-opt-root" class="switch-input" type="checkbox" ${includeRoot ? 'checked' : ''} />
              <span class="switch-track"></span>
            </label>
            ${includeRoot && people.length > 0 ? `<div style="margin:2px 0 6px">
              <select id="qr-root-select" class="studio-input" aria-label="Center QR link on relative">${rootSelectOpts}</select>
            </div>` : ''}
            <label class="switch-row">
              <span>Include current theme &amp; crest (${esc(state.theme)})</span>
              <input id="qr-opt-style" class="switch-input" type="checkbox" ${includeStyle ? 'checked' : ''} />
              <span class="switch-track"></span>
            </label>
            ${includeStyle ? `<div class="seg-control seg-2">
              <button class="seg-btn ${!lockStyle ? 'active' : ''}" data-pref-mode="suggest" type="button">Respect Saved Prefs</button>
              <button class="seg-btn ${lockStyle ? 'active' : ''}" data-pref-mode="apply" type="button">Lock Card Theme</button>
            </div>` : ''}
            <label class="switch-row">
              <span>Auto-start Guided Walkthrough (?tour=1)</span>
              <input id="qr-opt-tour" class="switch-input" type="checkbox" ${includeTour ? 'checked' : ''} />
              <span class="switch-track"></span>
            </label>
            ${state.timeMachineActive ? `<label class="switch-row">
              <span>Open at Time Machine Year ${state.timeMachineYear}</span>
              <input id="qr-opt-tm" class="switch-input" type="checkbox" ${includeTm ? 'checked' : ''} />
              <span class="switch-track"></span>
            </label>` : ''}
          </div>

          ${canSaveShort ? `<div class="util-card" style="padding:10px 12px">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <span style="font-size:12px;font-weight:700">⚡ Dynamic Short QR (Updatable Without Reprinting!)</span>
              <button id="qr-make-short" class="btn-pill btn-pill-secondary" type="button" style="height:28px;font-size:11.5px">${shortCode ? 'Reset to Full URL' : 'Create Short QR'}</button>
            </div>
          </div>` : ''}

          <div class="qr-url-box" title="${esc(url)}">${esc(url)}</div>
        </div>
      </div>
    `;

    container.querySelectorAll('.qr-vault-cb').forEach(cb => {
      cb.addEventListener('change', () => {
        shortCode = '';
        if (cb.checked) selectedVaultIds.add(cb.value);
        else if (selectedVaultIds.size > 1 || extraVaultIdsText.trim()) selectedVaultIds.delete(cb.value);
        draw();
      });
    });
    container.querySelector('#qr-extra-vaults')?.addEventListener('input', e => {
      shortCode = '';
      extraVaultIdsText = e.target.value;
      // Update QR live without losing input focus
      const nextUrl = currentUrl();
      const box = container.querySelector('.qr-url-box');
      if (box) box.textContent = nextUrl;
      try {
        lastQr = renderQrSvg(nextUrl, { size: 224, fg: '#1A2320', bg: '#FFFFFF', ecLevel: 'M' });
        const frame = container.querySelector('.qr-svg-frame');
        if (frame) frame.innerHTML = lastQr.svg;
      } catch {}
    });
    container.querySelector('#qr-opt-root')?.addEventListener('change', e => { shortCode = ''; includeRoot = e.target.checked; draw(); });
    const qrRootSel = container.querySelector('#qr-root-select');
    if (qrRootSel && people.length > 0) {
      enhancePersonSelect(qrRootSel, people, {
        maskLiving: state.maskLiving,
        placeholder: 'Type relative name to center QR on…',
        allowClear: false,
      });
      qrRootSel.addEventListener('change', () => {
        shortCode = '';
        selectedRootId = qrRootSel.value || state.rootId;
        draw();
      });
    }
    container.querySelector('#qr-opt-style')?.addEventListener('change', e => { shortCode = ''; includeStyle = e.target.checked; draw(); });
    container.querySelector('#qr-opt-tour')?.addEventListener('change', e => { shortCode = ''; includeTour = e.target.checked; draw(); });
    container.querySelector('#qr-opt-tm')?.addEventListener('change', e => { shortCode = ''; includeTm = e.target.checked; draw(); });
    container.querySelectorAll('[data-pref-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        shortCode = '';
        lockStyle = btn.dataset.prefMode === 'apply';
        draw();
      });
    });

    container.querySelector('#qr-copy-url')?.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(currentUrl()); showToast('Copied extensible share link!'); }
      catch { showToast('Share URL ready in box.'); }
    });

    container.querySelector('#qr-dl-svg')?.addEventListener('click', () => {
      if (!lastQr) return;
      downloadBlob(new Blob([lastQr.svg], { type: 'image/svg+xml;charset=utf-8' }), 'family-tree-qr.svg');
      showToast('Downloaded crisp vector QR code (.SVG)!');
    });

    container.querySelector('#qr-dl-png')?.addEventListener('click', () => {
      if (!lastQr) return;
      const canvas = document.createElement('canvas');
      canvas.width = 720;
      canvas.height = 840;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#FAF6EE';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = '#C8B99E';
      ctx.lineWidth = 4;
      ctx.strokeRect(20, 20, 680, 800);

      const img = new Image();
      const svgUrl = URL.createObjectURL(new Blob([lastQr.svg], { type: 'image/svg+xml;charset=utf-8' }));
      img.onload = () => {
        ctx.drawImage(img, 100, 90, 520, 520);
        URL.revokeObjectURL(svgUrl);
        ctx.fillStyle = '#1A2320';
        ctx.font = 'bold 30px Georgia, serif';
        ctx.textAlign = 'center';
        ctx.fillText((active?.label || 'Family Tree Studio').slice(0, 34), 360, 675);
        ctx.fillStyle = '#55605B';
        ctx.font = '20px sans-serif';
        ctx.fillText(includeRoot && rootName ? `Centered on ${rootName}` : 'Scan to explore the interactive tree', 360, 720);
        ctx.fillStyle = '#8A8476';
        ctx.font = '15px monospace';
        ctx.fillText(`${vList.join(' + ')}`, 360, 765);
        canvas.toBlob(blob => {
          if (blob) downloadBlob(blob, 'family-tree-qr-card.png');
          showToast('Downloaded printable QR card (.PNG)!');
        }, 'image/png');
      };
      img.src = svgUrl;
    });

    container.querySelector('#qr-print-5x7')?.addEventListener('click', () => {
      if (!lastQr) return;
      const shareUrl = currentUrl();
      exportGreetingCardInsert({
        title: active?.label || 'Family Tree Studio',
        subtitle: includeRoot && rootName ? `Centered on ${rootName}` : 'Interactive Family Archive & Stories',
        note: 'Point your phone camera at the QR code above to open our interactive family tree, browse photos and life stories, and add memories of your own.',
        shareUrl,
        qrSvg: lastQr.svg,
      });
      showToast('Opened 5×7 Printable Gift Card Insert!');
    });

    container.querySelector('#qr-make-short')?.addEventListener('click', async () => {
      if (shortCode) {
        shortCode = '';
        draw();
        return;
      }
      const apiBase = bridgeClient?.getBridgeUrl() || window.location.origin;
      try {
        const res = await fetch(`${apiBase}/api/shares`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(bridgeClient?.idToken ? { Authorization: `Bearer ${bridgeClient.idToken}` } : {}) },
          body: JSON.stringify({
            vaults: getVaultList(),
            rootId: includeRoot ? (selectedRootId || state.rootId) : null,
            view: state.view,
            generations: state.viewGens?.[state.view],
            theme: includeStyle ? state.theme : null,
            crestPack: includeStyle ? state.crestPack : null,
            prefMode: lockStyle ? 'apply' : 'suggest',
            timeMachineYear: includeTm ? state.timeMachineYear : null,
            tour: includeTour,
            maskLiving: state.maskLiving,
          }),
        });
        if (!res.ok) throw new Error('Connect Cloud Run Bridge to save dynamic short QR links.');
        const data = await res.json();
        shortCode = data.code;
        draw();
        showToast(`Created dynamic short QR code (?s=${shortCode})!`);
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  draw();
}

/**
 * Multi-Tree Visibility Prompt shown when a QR code or link requests 2+ trees (or when user toggles layers).
 */
export function renderMultiTreePromptModal({
  loadedVaults,
  unavailableVaultIds = [],
  hiddenVaultIds = [],
  openModal,
  closeModal,
  onApplyVisibility,
}) {
  const visible = new Set(loadedVaults.map(v => v.id).filter(id => !hiddenVaultIds.includes(id)));
  if (visible.size === 0 && loadedVaults[0]) visible.add(loadedVaults[0].id);

  openModal(
    'Choose Which Family Trees to Display',
    'This link combines multiple trees. Display all joined together or hide any tree on your screen.',
    '<div id="mt-prompt-root"></div>'
  );

  const root = document.getElementById('mt-prompt-root');
  function draw() {
    root.innerHTML = `
      <div class="audit-list">
        ${loadedVaults.map(v => `
          <label class="audit-row ${visible.has(v.id) ? 'vault-active' : ''}" style="cursor:pointer">
            <div>
              <strong>${esc(v.label)}</strong>
              <div style="font-size:12px;color:var(--ink-secondary)">${v.tree.stats.people.toLocaleString()} people · ${v.tree.stats.families.toLocaleString()} families</div>
            </div>
            <input type="checkbox" class="mt-vis-cb" value="${esc(v.id)}" ${visible.has(v.id) ? 'checked' : ''} style="width:18px;height:18px;accent-color:var(--forest)" />
          </label>
        `).join('')}
      </div>
      ${unavailableVaultIds.length > 0 ? `<div class="note-box" style="margin-top:8px">🔒 <strong>Private tree(s) require sign-in:</strong> ${esc(unavailableVaultIds.join(', '))}. Sign in with an allowlisted family email to unlock them.</div>` : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
        <button id="mt-apply" class="btn-pill btn-pill-primary" type="button">Display Selected Tree${visible.size === 1 ? '' : 's'} (${visible.size})</button>
      </div>
    `;

    root.querySelectorAll('.mt-vis-cb').forEach(cb => {
      cb.addEventListener('change', () => {
        if (cb.checked) visible.add(cb.value);
        else if (visible.size > 1) visible.delete(cb.value);
        draw();
      });
    });

    root.querySelector('#mt-apply')?.addEventListener('click', () => {
      const hidden = loadedVaults.map(v => v.id).filter(id => !visible.has(id));
      closeModal();
      onApplyVisibility(Array.from(visible), hidden);
    });
  }
  draw();
}
