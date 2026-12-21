/**
 * medical-modal.js — 1-Click Printable & Doctor-Ready Family Medical History Card UI.
 * 100% browser-local; lets family members prep for doctor visits, print/save a crisp PDF card,
 * copy a clean MyChart summary, or record missing causes of death directly onto any ancestor.
 */

import { displayName } from '../core/gedcom-parser.js';
import { buildFamilyMedicalCard } from '../core/medical-history.js';
import { enhancePersonSelect } from './person-picker.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function openPrintableMedicalSheet(card) {
  const win = window.open('', '_blank', 'width=860,height=980');
  if (!win) return false;
  const rowsHtml = card.sections.map(sec => `
    <h2>${esc(sec.title)}</h2>
    <table>
      <thead>
        <tr>
          <th style="width:24%">Relationship</th>
          <th style="width:26%">Name</th>
          <th style="width:18%">Lifespan / Age</th>
          <th style="width:32%">Cause of Death / Health Notes</th>
        </tr>
      </thead>
      <tbody>
        ${sec.rows.map(r => {
          const detail = [
            r.causeOfDeath ? `<strong>Cause:</strong> ${esc(r.causeOfDeath)}` : '',
            ...r.healthNotes.map(n => esc(n)),
          ].filter(Boolean).join('<br/>') || (r.isLiving ? '<em>Living — none recorded</em>' : '<em>Not yet recorded</em>');
          return `<tr>
            <td><strong>${esc(r.relation)}</strong></td>
            <td>${esc(r.name)}</td>
            <td>${esc(r.yearsDisplay)}<br/><span class="muted">${esc(r.ageLabel)}</span></td>
            <td>${detail}</td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>
  `).join('');

  win.document.write(`<!doctype html>
  <html lang="en"><head><meta charset="utf-8"/>
  <title>Family Medical History — ${esc(card.rootName)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #18201d; margin: 28px; line-height: 1.45; }
    h1 { font-size: 20px; margin: 0 0 4px; }
    .sub { color: #55615c; font-size: 12.5px; margin-bottom: 14px; }
    .summary { background: #f6f8f7; border: 1px solid #d5deda; border-radius: 8px; padding: 10px 14px; margin-bottom: 16px; font-size: 13px; }
    h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; color: #1e4237; margin: 16px 0 6px; border-bottom: 1.5px solid #1e4237; padding-bottom: 3px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 8px; }
    th, td { border: 1px solid #d8dedc; padding: 6px 8px; text-align: left; vertical-align: top; }
    th { background: #eef2f0; font-weight: 700; }
    .muted { color: #63706a; font-size: 11px; }
    .footer { margin-top: 18px; font-size: 11px; color: #63706a; border-top: 1px solid #e2e6e4; padding-top: 8px; }
    @media print { body { margin: 14px; } }
  </style></head>
  <body>
    <h1>Family Medical History Card — ${esc(card.rootName)}</h1>
    <div class="sub">Prepared locally on ${new Date().toLocaleDateString()} · Private Patient Reference</div>
    <div class="summary">
      <strong>Documented Ancestor Average Lifespan:</strong> ${card.stats.averageLongevity ? `${card.stats.averageLongevity} years` : '—'}
      &nbsp;&nbsp;|&nbsp;&nbsp;
      <strong>Recorded Health / Cause Entries:</strong> ${card.stats.recordedCausesCount} of ${card.stats.totalRelatives}
      ${card.stats.recurringConditions.length ? `<br/><strong>Clinical Signals Noted:</strong> ${card.stats.recurringConditions.map(c => `${esc(c.label)} (${c.count})`).join(', ')}` : ''}
    </div>
    ${rowsHtml}
    <div class="footer">Generated locally in Family Tree Studio for personal medical appointments. Verify clinical diagnoses with healthcare records.</div>
    <script>window.onload = () => { window.print(); };<\/script>
  </body></html>`);
  win.document.close();
  return true;
}

export function renderMedicalHistoryModal({
  tree,
  rootId,
  maskLiving,
  openModal,
  closeModal,
  onQuickAddMedical,
  onSelectPerson,
  showToast,
}) {
  let currentId = rootId || tree?.defaultRootId;

  openModal(
    '❤️ Family Medical History Card',
    'Doctor-ready pedigree of ages, causes of death, and hereditary signals — computed 100% locally in your browser.',
    '<div id="med-card-root"></div>'
  );

  const rootEl = document.getElementById('med-card-root');

  function draw() {
    const card = buildFamilyMedicalCard(tree, currentId, { maskLiving });
    if (!card) {
      rootEl.innerHTML = '<p style="color:var(--ink-secondary)">Select a person in the tree to generate a medical history card.</p>';
      return;
    }

    const peopleOpts = (tree.list || [])
      .slice(0, 260)
      .map(p => `<option value="${esc(p.id)}" ${p.id === currentId ? 'selected' : ''}>${esc(displayName(p, maskLiving))}</option>`)
      .join('');

    const condChips = card.stats.recurringConditions.length > 0
      ? card.stats.recurringConditions.map(c =>
          `<span class="sev-pill sev-warn" title="${esc(c.relatives.join(', '))}">${esc(c.label)} (${c.count})</span>`
        ).join('')
      : `<span class="sev-pill sev-info">No recurring conditions flagged yet</span>`;

    const sectionsHtml = card.sections.map(sec => `
      <div class="insp-section">
        <h3>${esc(sec.title)} (${sec.rows.length})</h3>
        <div class="med-row-list">
          ${sec.rows.map(r => {
            const pillClass = r.status === 'recorded' ? 'sev-info' : r.status === 'living' ? 'sev-ok' : 'sev-muted';
            const pillLabel = r.status === 'recorded' ? 'Documented' : r.status === 'living' ? 'Living' : 'Not recorded';
            return `<div class="med-row-card">
              <div class="med-row-top">
                <div>
                  <span class="med-rel-tag">${esc(r.relation)}</span>
                  <button class="med-name-link" type="button" data-med-jump="${esc(r.id)}">${esc(r.name)}</button>
                </div>
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                  <span class="med-age-meta">${esc(r.yearsDisplay ? `${r.yearsDisplay} · ${r.ageLabel}` : r.ageLabel)}</span>
                  <span class="sev-pill ${pillClass}">${pillLabel}</span>
                </div>
              </div>
              <div class="med-row-detail">
                ${r.causeOfDeath ? `<div><strong>Cause of death:</strong> ${esc(r.causeOfDeath)}</div>` : ''}
                ${r.healthNotes.length > 0 ? r.healthNotes.map(n => `<div class="med-note-line">• ${esc(n)}</div>`).join('') : ''}
                ${!r.causeOfDeath && r.healthNotes.length === 0
                  ? `<div class="med-empty-hint">${r.isLiving ? 'No health notes recorded.' : 'Cause of death not yet recorded in this tree.'}</div>`
                  : ''}
                ${r.conditions.length > 0 ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px">${r.conditions.map(c => `<span class="med-cond-chip">${esc(c.label)}</span>`).join('')}</div>` : ''}
              </div>
              <div class="med-row-foot">
                <button class="map-pin-link" type="button" data-med-add="${esc(r.id)}">+ Add Cause / Health Note</button>
              </div>
            </div>`;
          }).join('')}
        </div>
      </div>
    `).join('');

    rootEl.innerHTML = `
      <div class="med-toolbar">
        <div style="flex:1;min-width:190px">
          <label class="section-label" for="med-person-select">Patient / Focused Person</label>
          <select id="med-person-select" class="studio-input" style="margin-top:4px">${peopleOpts}</select>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:flex-end">
          <button id="med-print-btn" class="btn-pill btn-pill-primary" type="button">🖨️ Print / Save PDF</button>
          <button id="med-copy-btn" class="btn-pill btn-pill-secondary" type="button">📋 Copy for Doctor</button>
        </div>
      </div>

      <div class="med-kpi-grid">
        <div class="med-kpi">
          <strong>${card.stats.averageLongevity ? `${card.stats.averageLongevity} yrs` : '—'}</strong>
          <span>Avg Ancestor Lifespan</span>
        </div>
        <div class="med-kpi">
          <strong>${card.stats.recordedCausesCount} / ${card.stats.totalRelatives}</strong>
          <span>Entries Documented</span>
        </div>
        <div class="med-kpi">
          <strong>${card.stats.missingCausesCount}</strong>
          <span>Deceased Missing Cause</span>
        </div>
      </div>

      <div class="util-card" style="padding:10px 12px">
        <div class="section-label" style="margin-bottom:5px">Hereditary &amp; Clinical Signals Across Pedigree</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">${condChips}</div>
        <div style="font-size:11.5px;color:var(--ink-muted);margin-top:6px">🔒 100% browser-local — never sent to any external or third-party server.</div>
      </div>

      ${sectionsHtml}
    `;

    const medSel = rootEl.querySelector('#med-person-select');
    if (medSel && tree?.list?.length) {
      enhancePersonSelect(medSel, tree.list, {
        maskLiving,
        placeholder: 'Type any relative’s full name…',
        allowClear: false,
      });
    }
    medSel?.addEventListener('change', (e) => {
      currentId = e.target.value;
      draw();
    });
    rootEl.querySelector('#med-print-btn')?.addEventListener('click', () => {
      const ok = openPrintableMedicalSheet(card);
      if (!ok) showToast('Popup blocked — use Copy for Doctor or allow popups to print.');
    });
    rootEl.querySelector('#med-copy-btn')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(card.plainText);
        showToast(`Copied doctor-ready Family Medical History Card for ${card.rootName}!`);
      } catch {
        showToast('Could not access clipboard — try Print / Save PDF.');
      }
    });
    rootEl.querySelectorAll('[data-med-jump]').forEach(btn => {
      btn.addEventListener('click', () => {
        closeModal();
        onSelectPerson?.(btn.dataset.medJump);
      });
    });
    rootEl.querySelectorAll('[data-med-add]').forEach(btn => {
      btn.addEventListener('click', () => {
        const pid = btn.dataset.medAdd;
        const p = tree.individuals.get(pid);
        if (p) onQuickAddMedical?.(p);
      });
    });
  }

  draw();
}
