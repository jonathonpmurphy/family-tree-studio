/**
 * insights-modals.js — Modular Research & Heritage Insight Modals:
 * - Tree Health & Documentation Audit
 * - Kinship Relationship Finder
 * - Ancestral Origins (+ DNA Ethnicity Side-by-Side Comparison)
 * - Veterans Honor Roll & Family Echoes / Superlatives
 * - Local & Private Archive Design Modal
 */

import {
  auditTreeHealth,
  findKinship,
  computeAncestralOrigins,
  computeVeteransRoll,
  computeFamilyEchoes,
} from '../core/analytics.js';
import { displayName } from '../core/gedcom-parser.js';
import { renderInlineFlagHtml } from '../core/places.js';
import { enhancePersonSelect } from './person-picker.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function showTreeHealthModal({ tree, rootId, maskLiving, openModal, onScoreUpdate }) {
  const audit = auditTreeHealth(tree, rootId, maskLiving);
  if (onScoreUpdate) onScoreUpdate(audit);

  const anomalyHtml = audit.anomalies.length === 0
    ? `<p style="color:var(--ok);font-weight:600;margin:0">No date or parent-age anomalies detected across ${audit.totalPeople.toLocaleString()} people.</p>`
    : `<div class="audit-list">
        ${audit.anomalies.slice(0, 40).map(a => `
          <button class="audit-row" type="button" data-modal-jump="${esc(a.personId)}">
            <div>
              <strong>${esc(a.personName)}</strong>
              <div style="font-size:12px;color:var(--ink-secondary)">${esc(a.message)}</div>
            </div>
            <span class="sev-pill ${a.severity === 'error' ? 'sev-error' : 'sev-warning'}">${esc(a.category)}</span>
          </button>`).join('')}
      </div>`;

  const unsourcedHtml = audit.unsourcedAncestors.length === 0
    ? `<p style="color:var(--ok);font-weight:600;margin:0">Every direct ancestor of the current focus person has at least one documented source citation.</p>`
    : `<div class="audit-list">
        ${audit.unsourcedAncestors.slice(0, 30).map(u => `
          <button class="audit-row" type="button" data-modal-jump="${esc(u.personId)}">
            <div>
              <strong>${esc(u.personName)}</strong>
              <div style="font-size:12px;color:var(--ink-secondary)">${esc(u.lifespan)}</div>
            </div>
            <span class="sev-pill sev-info">${esc(u.genLabel)}</span>
          </button>`).join('')}
      </div>`;

  openModal(
    'Tree Health & Documentation Audit',
    'Local quality check across dates, ages, and citations. Click any person to jump to their card.',
    `
      <div class="stat-row">
        <div class="stat-tile"><strong>${audit.score} / 10</strong><span>Tree Quality Score</span></div>
        <div class="stat-tile"><strong>${audit.sourcedPct}%</strong><span>Sourced (${audit.sourcedCount.toLocaleString()})</span></div>
        <div class="stat-tile"><strong>${audit.unsourcedCount.toLocaleString()}</strong><span>Needs Citations</span></div>
        <div class="stat-tile"><strong>${audit.anomalies.length}</strong><span>Date / Age Alerts</span></div>
      </div>
      <div class="insp-section">
        <h3>Date &amp; Parent-Age Anomalies (${audit.anomalies.length})</h3>
        ${anomalyHtml}
      </div>
      <div class="insp-section">
        <h3>Closest Unsourced Direct Ancestors (${audit.unsourcedAncestors.length})</h3>
        ${unsourcedHtml}
      </div>
    `
  );
}

export function showKinshipModal({ tree, rootId, selectedId, maskLiving, openModal, closeModal, onTracePath }) {
  const people = tree.list;
  const defaultA = rootId;
  const defaultB = people.find(p => p.id !== defaultA && p.surname && p.id !== selectedId)?.id || people[Math.min(1, people.length - 1)]?.id;

  const optsHtml = (selected) => people
    .slice()
    .sort((a, b) => displayName(a, maskLiving).localeCompare(displayName(b, maskLiving)))
    .map(p => {
      const yr = p.birth?.date?.year ? ` (${p.birth.date.year})` : '';
      return `<option value="${esc(p.id)}" ${p.id === selected ? 'selected' : ''}>${esc(displayName(p, maskLiving))}${yr}</option>`;
    })
    .join('');

  openModal(
    'Kinship Relationship Finder',
    'Trace the exact family or companion path connecting any two people in your tree.',
    `
      <div class="kinship-grid">
        <div>
          <label class="section-label" for="kin-a">Person A</label>
          <select id="kin-a" class="studio-input" style="margin-top:6px">${optsHtml(defaultA)}</select>
        </div>
        <div>
          <label class="section-label" for="kin-b">Person B</label>
          <select id="kin-b" class="studio-input" style="margin-top:6px">${optsHtml(defaultB)}</select>
        </div>
      </div>
      <div id="kinship-output" class="kinship-result"></div>
    `
  );

  function updateKinship() {
    const idA = document.getElementById('kin-a').value;
    const idB = document.getElementById('kin-b').value;
    const res = findKinship(tree, idA, idB, maskLiving);
    const out = document.getElementById('kinship-output');
    if (!res) { out.innerHTML = ''; return; }
    const pA = displayName(tree.individuals.get(idA), maskLiving);
    const pB = displayName(tree.individuals.get(idB), maskLiving);
    const chain = res.steps.map((s, idx) => {
      const btn = `<button class="rel-chip" type="button" data-modal-jump="${esc(s.id)}"><strong>${esc(s.name)}</strong>${s.lifespan ? ` <small>${esc(s.lifespan)}</small>` : ''}</button>`;
      return idx === 0 ? btn : `<span class="chain-arrow">→ ${esc(s.edge)} →</span>${btn}`;
    }).join('');
    const canTrace = typeof onTracePath === 'function' && Array.isArray(res.steps) && res.steps.length > 1;
    out.innerHTML = `
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:6px">
        <div>
          <div style="font-size:12.5px;color:var(--ink-secondary);margin-bottom:2px"><strong>${esc(pB)}</strong> is ${esc(pA)}'s:</div>
          <div class="kinship-headline">${esc(res.relationship)}</div>
        </div>
        ${canTrace ? `<button id="kin-trace-on-tree-btn" class="btn-pill btn-pill-primary" type="button" style="height:32px;font-size:12px">✨ Trace on Tree</button>` : ''}
      </div>
      ${chain ? `<div class="kinship-chain">${chain}</div>` : ''}
    `;
    if (canTrace) {
      out.querySelector('#kin-trace-on-tree-btn')?.addEventListener('click', () => {
        const pathIds = res.steps.map(s => s.id).filter(Boolean);
        onTracePath(pathIds, `${pA} → ${pB}: ${res.relationship}`, idA);
        closeModal?.();
      });
    }
  }

  const kinAEl = document.getElementById('kin-a');
  const kinBEl = document.getElementById('kin-b');
  enhancePersonSelect(kinAEl, people, {
    maskLiving,
    placeholder: 'Type Person A full name or nickname…',
    allowClear: false,
  });
  enhancePersonSelect(kinBEl, people, {
    maskLiving,
    placeholder: 'Type Person B full name or nickname…',
    allowClear: false,
  });
  kinAEl.addEventListener('change', updateKinship);
  kinBEl.addEventListener('change', updateKinship);
  updateKinship();
}

export function showOriginsModal({ tree, rootId, maskLiving, openModal }) {
  const root = tree.individuals.get(rootId);
  const data = computeAncestralOrigins(tree, rootId, 8, maskLiving);
  const maxC = Math.max(1, data.countries[0]?.count || 1);

  const countryBars = data.countries.map(c => {
    const pct = Math.round((c.count / Math.max(1, data.totalAncestors)) * 100);
    const widthPct = Math.max(4, Math.round((c.count / maxC) * 100));
    const flag = c.code !== 'UNKNOWN' ? renderInlineFlagHtml(c.code, 20, 13) : '';
    const sampleNames = c.people.slice(0, 4).map(p => p.name).join(', ');
    return `<div class="origin-bar-row">
      <div class="origin-bar-top">
        <span class="origin-name-wrap">${flag}<span>${esc(c.name)}</span></span>
        <span>${c.count} ancestor${c.count === 1 ? '' : 's'} (${pct}%)</span>
      </div>
      <div class="origin-track"><div class="origin-fill" style="width:${widthPct}%"></div></div>
      <div style="font-size:11.5px;color:var(--ink-muted)">e.g. ${esc(sampleNames)}${c.people.length > 4 ? ` +${c.people.length - 4} more` : ''}</div>
    </div>`;
  }).join('');

  const dnaBlock = root?.dna?.ethnicity?.length
    ? `<div class="insp-section">
        <h3>DNA / Lineage Heritage Summary (${esc(root.dna.provider || 'Summary')})</h3>
        <div class="audit-list">
          ${root.dna.ethnicity.map(e => `<div class="origin-bar-row">
            <div class="origin-bar-top"><span>${esc(e.region)}</span><span>${e.pct}%</span></div>
            <div class="origin-track"><div class="origin-fill" style="width:${e.pct}%;background:var(--brass)"></div></div>
          </div>`).join('')}
        </div>
        ${root.dna.haplogroupPaternal ? `<div style="font-size:12px;color:var(--ink-secondary);margin-top:6px">Paternal Line: <strong>${esc(root.dna.haplogroupPaternal)}</strong> · Maternal Line: <strong>${esc(root.dna.haplogroupMaternal || '—')}</strong></div>` : ''}
      </div>`
    : '';

  const statesHtml = data.usStates.length > 0
    ? `<div class="insp-section">
        <h3>Top U.S. States Represented</h3>
        <div class="rel-chips">${data.usStates.slice(0, 14).map(s => `<span class="rel-chip"><strong>${esc(s.state)}</strong> <small>${s.count}</small></span>`).join('')}</div>
      </div>`
    : '';

  openModal(
    `Ancestral Origins of ${displayName(root, maskLiving)}`,
    `Inferred from birthplaces across ${data.totalAncestors} recorded direct ancestors (up to 8 generations).`,
    `
      ${dnaBlock}
      <div class="insp-section">
        <h3>Paper-Trail Countries &amp; Regions</h3>
        <div class="audit-list">${countryBars || '<p>No birthplace locations recorded for ancestors yet.</p>'}</div>
      </div>
      ${statesHtml}
    `
  );
}

export function showVeteransAndEchoesModal({ tree, maskLiving, openModal }) {
  const vets = computeVeteransRoll(tree, maskLiving);
  const echoes = computeFamilyEchoes(tree, maskLiving);

  const vetsHtml = vets.length
    ? `<div class="audit-list">${vets.slice(0, 40).map(v => `
        <button class="audit-row" type="button" data-modal-jump="${esc(v.id)}">
          <div>
            <strong>${esc(v.name)}</strong> <span style="font-size:11.5px;color:var(--ink-muted)">${esc(v.lifespan)}</span>
            <div style="font-size:12px;color:var(--ink-secondary)">${esc(v.records.map(r => [r.date, r.detail, r.place].filter(Boolean).join(' · ')).join(' | '))}</div>
          </div>
          <span class="sev-pill sev-info">Veteran</span>
        </button>`).join('')}</div>`
    : '<p style="margin:0;color:var(--ink-muted)">No military service (_MILT) records found in this tree yet.</p>';

  const longHtml = echoes.longestLived.slice(0, 5).map(l =>
    `<button class="rel-chip" type="button" data-modal-jump="${esc(l.id)}"><strong>${esc(l.name)}</strong> <small>${l.age} yrs</small></button>`
  ).join('');

  const surHtml = echoes.topSurnames.slice(0, 8).map(s =>
    `<span class="rel-chip"><strong>${esc(s.surname)}</strong> <small>${s.count}</small></span>`
  ).join('');

  const occHtml = echoes.topOccupations.slice(0, 8).map(o =>
    `<span class="rel-chip"><strong>${esc(o.occupation)}</strong> <small>${o.count}</small></span>`
  ).join('');

  openModal(
    'Veterans Honor Roll & Family Echoes',
    'Auto-discovered military service records, longevity superlatives, shared surnames & occupations.',
    `
      <div class="insp-section">
        <h3>🎖️ Military Veterans Honor Roll (${vets.length})</h3>
        ${vetsHtml}
      </div>
      ${longHtml ? `<div class="insp-section"><h3>🌟 Longest-Lived Recorded Relatives</h3><div class="rel-chips">${longHtml}</div></div>` : ''}
      ${surHtml ? `<div class="insp-section"><h3>🏷️ Most Represented Surnames</h3><div class="rel-chips">${surHtml}</div></div>` : ''}
      ${occHtml ? `<div class="insp-section"><h3>🛠️ Shared Careers &amp; Callings</h3><div class="rel-chips">${occHtml}</div></div>` : ''}
    `
  );
}

export function showPrivacyModal({ openModal }) {
  openModal(
    'Local & Private Archive Design',
    'How your family tree files and photos are stored.',
    `
      <p style="margin:0;line-height:1.6">
        <strong>Local trees stay in your browser.</strong> When you open a <code>.ged</code> file, import a spreadsheet, compare contacts, read photo metadata, or attach portraits in Local Mode, everything runs directly in your browser.
      </p>
      <ul class="source-list" style="font-size:13px;gap:8px;margin-top:4px">
        <li><strong>No automatic uploads in Local Mode:</strong> Local <code>.ged</code> files, spreadsheets, and photos stay on your device unless you choose to host a private archive.</li>
        <li><strong>No trackers or ad scripts:</strong> Family Tree Studio includes no analytics beacons or third-party advertising scripts.</li>
        <li><strong>Offline backup support:</strong> Export a standalone <code>.zip</code> archive with an offline HTML viewer anytime.</li>
        <li><strong>Invite-only private archives:</strong> Optional Cloud Archives and Private GitHub Repositories keep family data separate from this open-source app and restrict access to invited email addresses.</li>
      </ul>
    `
  );
}
