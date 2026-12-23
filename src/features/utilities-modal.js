/**
 * utilities-modal.js — Clean Tabbed Family Utilities Studio:
 * 1) Contact Cards (.vcf), Family Birthdays/Anniversaries Calendar (.ics) & Household Mailing CSV
 * 2) Apple (.vcf) & Google (.csv) Contacts Auditor (100% browser-local!) +
 *    1-Click "Download Enriched Contacts (.vcf)" & "Stage Missing Facts to Tree Draft"!
 * 3) EXIF Photo Scanner (extracts DateTimeOriginal & GPS coords locally to link photos to timelines
 *    OR turn geotagged photos directly into an Animated Trip Replay!)
 * 4) Large-Print "Family Faces & Names" Cognitive / Keepsake Photo Book PDF
 */

import {
  exportVCard,
  exportCalendarIcs,
  auditContactsAgainstTree,
  buildEnrichedVCardFromAudit,
  exportHouseholdMailingCsv,
  parseExifFromJpegBuffer,
  buildLargePrintPhotoBookHtml,
} from '../integrations/family-utilities.js';
import { buildTripFromExifPhotos } from '../core/geo-atlas.js';
import { buildVCardSuggestions, parseLinkedInResumeText } from '../core/profile-importers.js';
import { normalizeContactsInputFiles, collectFilesFromDataTransfer } from '../core/abbu-parser.js';
import { displayName } from '../core/gedcom-parser.js';
import { enhancePersonSelect } from './person-picker.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function downloadBlob(text, filename, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export function renderUtilitiesModal({
  tree,
  rootId,
  initialTab = 'exports',
  openModal,
  showToast,
  onAttachExifPhoto,
  onStageContactFacts,
  onOpenGeneratedTrip,
  onTriggerMediaFolder,
}) {
  let activeTab = initialTab || 'exports';
  let lastAudit = null;
  let lastConvertedAbbuVcf = '';
  let lastExifResults = [];
  let lastVcfSuggestions = null;
  let lastLinkedInParsed = null;
  let linkedInRawText = '';

  openModal(
    'Family Utilities, Contacts & Importers',
    '100% browser-local contact cards, birthday calendars, Apple .vcf & .abbu importers, contact audits, EXIF scanner & keepsake books.',
    '<div id="util-modal-root"></div>'
  );

  const root = document.getElementById('util-modal-root');
  const slug = (tree.meta?.treeName || 'family').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
  const livingCount = tree.list.filter(p => p.isLiving).length;
  const peopleForBook = livingCount > 0 ? tree.list.filter(p => p.isLiving) : tree.list.slice(0, 24);
  const sortedPeople = tree.list.slice().sort((a, b) => displayName(a, false).localeCompare(displayName(b, false)));

  function draw() {
    let body = '';
    if (activeTab === 'exports') {
      body = `
        <div class="util-grid">
          <div class="util-card">
            <h3>📇 Contact Cards (.vcf)</h3>
            <p>Import into iPhone, Android, Mac, or Google Contacts with birthdays, addresses, portraits &amp; computed kinship notes.</p>
            <div class="util-actions">
              <button id="u-vcf-living" class="btn-pill btn-pill-primary" type="button">Living (${livingCount || tree.list.length})</button>
              <button id="u-vcf-all" class="btn-pill btn-pill-secondary" type="button">Entire Tree (${tree.list.length})</button>
            </div>
          </div>
          <div class="util-card">
            <h3>📅 Family Calendar (.ics)</h3>
            <p>One-click yearly recurring birthdays &amp; wedding anniversaries for Apple Calendar or Google Calendar.</p>
            <div class="util-actions">
              <button id="u-ics-living" class="btn-pill btn-pill-primary" type="button">Birthdays &amp; Anniversaries</button>
              <button id="u-ics-all" class="btn-pill btn-pill-secondary" type="button">+ Ancestor Memorials</button>
            </div>
          </div>
          <div class="util-card">
            <h3>✉️ Holiday Card Mailing List (.csv)</h3>
            <p>Automatically deduplicates living spouses sharing an address into clean household labels for Avery or Minted.</p>
            <div class="util-actions">
              <button id="u-mail-csv" class="btn-pill btn-pill-primary" type="button">Download Household CSV</button>
            </div>
          </div>
          <div class="util-card">
            <h3>📖 Large-Print Faces &amp; Names Book</h3>
            <p>High-contrast printable photo &amp; relationship cue book — tailored for memory care and kids learning family names.</p>
            <div class="util-actions">
              <button id="u-photo-book" class="btn-pill btn-pill-primary" type="button">Open Printable Book (${peopleForBook.length})</button>
            </div>
          </div>
        </div>
      `;
    } else if (activeTab === 'importers') {
      const personOpts = sortedPeople.slice(0, 180).map(p => `<option value="${esc(p.id)}">${esc(displayName(p, false))}</option>`).join('');
      const vcfList = lastVcfSuggestions?.suggestions || [];
      body = `
        <div class="util-card" id="u-vcf-dropzone" style="border-style:dashed">
          <h3>📇 Import Missing Facts from Apple Contacts (<code>.vcf</code> or <code>.abbu</code>) &amp; Google Contacts</h3>
          <p>Drag &amp; drop a macOS <strong>Contacts Archive (<code>.abbu</code>)</strong> straight from Finder onto this card, or choose a <code>.vcf</code>, <code>.abbu</code> package, or <code>.abbu.zip</code> below — 100% browser-local!</p>
          <input id="u-vcf-import-file" type="file" accept=".vcf,.abbu,.abcdp,.abcddb,.zip,text/vcard" multiple class="sr-only" />
          <input id="u-abbu-import-dir" type="file" webkitdirectory directory multiple class="sr-only" />
          <div class="util-actions" style="margin-top:6px">
            <button id="u-pick-vcf-btn" class="btn-pill btn-pill-primary" type="button">📄 Choose .VCF / .ZIP File</button>
            <button id="u-pick-abbu-btn" class="btn-pill btn-pill-secondary" type="button">📦 Choose macOS .ABBU Archive</button>
            ${lastConvertedAbbuVcf ? `<button id="u-dl-converted-vcf" class="btn-pill btn-pill-secondary" type="button">⬇ Save Converted .VCF</button>` : ''}
          </div>
          ${lastVcfSuggestions ? `
            <div style="margin-top:10px">
              <div style="font-size:12px;font-weight:600;color:var(--accent);margin-bottom:6px">Scanned ${lastVcfSuggestions.contacts?.length || 0} contact(s) · Matched ${vcfList.length} relative(s) with new details:</div>
              ${vcfList.length === 0 ? '<div style="font-size:12px;color:var(--ink-muted)">All matched contacts are already up to date in this tree!</div>' : `
                <div class="audit-list" style="max-height:170px;overflow:auto">
                  ${vcfList.slice(0, 20).map(s => `
                    <div class="audit-row" style="cursor:default">
                      <div>
                        <strong>${esc(s.personName)}</strong>
                        <div style="font-size:11.5px;color:var(--ink-secondary)">${esc((s.changes || []).join(' · '))}</div>
                      </div>
                      <span class="sev-pill sev-info">+${(s.changes || []).length}</span>
                    </div>
                  `).join('')}
                </div>
                <div class="util-actions" style="margin-top:8px">
                  <button id="u-vcf-stage-all" class="btn-pill btn-pill-primary" type="button">✅ Stage All Suggested Facts to Draft</button>
                </div>
              `}
            </div>
          ` : ''}
        </div>
        <div class="util-card" style="margin-top:10px">
          <h3>💼 Import Career &amp; Education from LinkedIn / Resume Text</h3>
          <p>Copy &amp; paste a LinkedIn profile or exported PDF resume text below — 100% browser-local deterministic parser extracts jobs, degrees, locations &amp; honors with zero scraping or upload.</p>
          <textarea id="u-li-text" class="studio-input" rows="5" placeholder="Paste LinkedIn Experience, Education, Headline, or Resume text here…">${esc(linkedInRawText)}</textarea>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;align-items:center">
            <select id="u-li-person" class="studio-input" style="flex:1;min-width:190px">
              <option value="">Attach extracted facts to person…</option>
              ${personOpts}
            </select>
            <button id="u-li-parse-btn" class="btn-pill btn-pill-secondary" type="button">🔍 Preview Extracted Facts</button>
          </div>
          ${Array.isArray(lastLinkedInParsed) ? `
            <div style="margin-top:10px;padding:8px 10px;border-radius:10px;background:rgba(30,63,53,0.06)">
              <div style="font-size:12px;font-weight:700;margin-bottom:4px">Extracted ${lastLinkedInParsed.length} career/education milestone(s)</div>
              ${lastLinkedInParsed.length === 0
                ? '<div style="font-size:12px;color:var(--ink-muted)">No dated roles or degrees detected yet — include Experience or Education headings with years (e.g. 2018 – 2024).</div>'
                : `<ul style="margin:4px 0 8px;padding-left:18px;font-size:11.5px">
                    ${lastLinkedInParsed.slice(0, 12).map(ev => `<li><strong>${esc(ev.label)}</strong>${ev.date ? ` (${esc(ev.date)})` : ''}: ${esc(ev.value || ev.place)}</li>`).join('')}
                  </ul>
                  <button id="u-li-stage-btn" class="btn-pill btn-pill-primary" type="button">✅ Stage ${lastLinkedInParsed.length} Fact(s) to Selected Person</button>`}
            </div>
          ` : ''}
        </div>
      `;
    } else if (activeTab === 'audit') {
      const canEnrichCount = lastAudit
        ? (lastAudit.missingBirthdaysInContacts.length + lastAudit.birthdayMismatches.length)
        : 0;
      const missingInTreeCount = lastAudit ? (lastAudit.missingBirthdaysInTree?.length || 0) : 0;

      body = `
        <div class="util-card" id="u-audit-dropzone" style="border-style:dashed">
          <h3>🔍 Audit Apple (<code>.abbu</code> / <code>.vcf</code>) or Google (<code>.csv</code>) Contacts Locally</h3>
          <p>Drag &amp; drop your macOS <strong>Contacts Archive (<code>.abbu</code>)</strong> straight from Finder onto this card, or select a <code>.vcf</code>, <code>.abbu</code>, or Google Contacts <code>.csv</code>. Nothing ever leaves your browser.</p>
          <input id="u-audit-file" type="file" accept=".vcf,.csv,.abbu,.abcdp,.abcddb,.zip,text/vcard,text/csv" multiple class="sr-only" />
          <input id="u-audit-abbu-dir" type="file" webkitdirectory directory multiple class="sr-only" />
          <div class="util-actions" style="margin-top:6px">
            <button id="u-audit-pick-file" class="btn-pill btn-pill-primary" type="button">📄 Choose .VCF / .CSV / .ZIP</button>
            <button id="u-audit-pick-abbu" class="btn-pill btn-pill-secondary" type="button">📦 Choose macOS .ABBU Archive</button>
            ${lastConvertedAbbuVcf ? `<button id="u-audit-dl-vcf" class="btn-pill btn-pill-secondary" type="button">⬇ Save Converted .VCF</button>` : ''}
          </div>
        </div>
        ${lastAudit ? `
          <div class="stat-row">
            <div class="stat-tile"><strong>${lastAudit.totalContactsParsed}</strong><span>Contacts Scanned</span></div>
            <div class="stat-tile"><strong>${lastAudit.matchedCount}</strong><span>Matched in Tree</span></div>
            <div class="stat-tile"><strong>${lastAudit.birthdayMismatches.length}</strong><span>Birthday Conflicts</span></div>
            <div class="stat-tile"><strong>${lastAudit.missingBirthdaysInContacts.length}</strong><span>Missing Birthdays</span></div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${canEnrichCount > 0 ? `<button id="u-audit-enrich-vcf" class="btn-pill btn-pill-primary" type="button">📇 Download Enriched Contacts (.vcf · ${canEnrichCount})</button>` : ''}
            ${lastAudit.missingFromContacts.length > 0 ? `<button id="u-audit-full-vcf" class="btn-pill btn-pill-secondary" type="button">+ Include Missing Relatives (${lastAudit.missingFromContacts.length})</button>` : ''}
            ${missingInTreeCount > 0 ? `<button id="u-audit-stage-tree" class="btn-pill btn-pill-secondary" type="button">📝 Stage ${missingInTreeCount} Contact Birthday(s) to Tree Draft</button>` : ''}
          </div>
          ${lastAudit.birthdayMismatches.length ? `<div class="insp-section"><h3>Birthday Conflicts</h3><div class="audit-list">${lastAudit.birthdayMismatches.map(m => `<div class="audit-row"><div><strong>${esc(m.name)}</strong><div style="font-size:12px;color:var(--ink-secondary)">Tree: ${esc(m.treeBirthday)} vs Contacts: ${esc(m.contactBirthday)}</div></div><span class="sev-pill sev-error">Mismatch</span></div>`).join('')}</div></div>` : ''}
          ${lastAudit.missingBirthdaysInContacts.length ? `<div class="insp-section"><h3>Missing Birthdays in Your Phone (${lastAudit.missingBirthdaysInContacts.length})</h3><div class="audit-list">${lastAudit.missingBirthdaysInContacts.slice(0, 15).map(m => `<div class="audit-row"><div><strong>${esc(m.name)}</strong><div style="font-size:12px;color:var(--ink-secondary)">Tree Birthday: ${esc(m.treeBirthday)}</div></div><span class="sev-pill sev-info">Can Enrich</span></div>`).join('')}</div></div>` : ''}
          ${missingInTreeCount ? `<div class="insp-section"><h3>Birthdays in Contacts Missing from Tree (${missingInTreeCount})</h3><div class="audit-list">${lastAudit.missingBirthdaysInTree.slice(0, 15).map(m => `<div class="audit-row"><div><strong>${esc(m.name)}</strong><div style="font-size:12px;color:var(--ink-secondary)">Contacts Birthday: ${esc(m.contactBirthday)}</div></div><span class="sev-pill sev-info">Can Stage</span></div>`).join('')}</div></div>` : ''}
          ${lastAudit.contactsNotInTree.length ? `<div class="insp-section"><h3>Contacts Sharing Family Surnames Not Yet in Tree (${lastAudit.contactsNotInTree.length})</h3><div class="audit-list">${lastAudit.contactsNotInTree.slice(0, 15).map(c => `<div class="audit-row"><div><strong>${esc(c.name)}</strong><div style="font-size:12px;color:var(--ink-secondary)">${esc(c.email || c.address || 'In your address book')}</div></div><span class="sev-pill sev-warning">Not in Tree</span></div>`).join('')}</div></div>` : ''}
        ` : ''}
      `;
    } else if (activeTab === 'exif') {
      const geoPhotoCount = lastExifResults.filter(r => r.exif.lat !== null && r.exif.lng !== null).length;
      body = `
        <div class="util-card" style="margin-bottom:10px">
          <h3>📁 Companion Media Folder Auto-Matcher (RootsMagic / Family Tree Maker)</h3>
          <p>Point to your exported <code>&lt;TreeName&gt;_media/</code> folder (or any folder of named family photos). Automatically matches portraits &amp; document scans to every person via <code>FILE</code>, <code>_OID</code>, <code>TITL</code>, or name — <strong>100% locally in RAM, zero uploads</strong>.</p>
          <div class="util-actions">
            <button id="u-load-media-folder" class="btn-pill btn-pill-primary" type="button">📷 Select Companion Photos Folder</button>
          </div>
        </div>
        <div class="util-card">
          <h3>📷 Smart Photo EXIF &amp; Geo-Context Scanner</h3>
          <p>Select one or more JPEG photos from your device, Apple Photos picker, or folder. Reads capture date &amp; GPS coordinates 100% locally so you can tag portraits or auto-build an Animated Trip Replay!</p>
          <input id="u-exif-files" type="file" accept="image/jpeg,image/*" multiple class="studio-input" />
          ${geoPhotoCount > 0 ? `<div style="margin-top:4px"><button id="u-exif-make-trip" class="btn-pill btn-pill-primary" type="button">🗺️ Generate Animated Trip from ${geoPhotoCount} Geotagged Photo(s)</button></div>` : ''}
        </div>
        ${lastExifResults.length ? `<div class="audit-list">${lastExifResults.map((r, idx) => `
          <div class="util-card" style="display:flex;gap:12px;align-items:center">
            <img src="${r.previewUrl}" alt="${esc(r.fileName)}" style="width:60px;height:60px;border-radius:10px;object-fit:cover;flex-shrink:0" />
            <div style="flex:1;min-width:0">
              <strong style="display:block;font-size:13px">${esc(r.fileName)}</strong>
              <div style="font-size:12px;color:var(--ink-secondary)">
                ${r.exif.dateTaken ? `📅 ${esc(r.exif.dateTaken)}` : 'No EXIF date'}
                ${r.exif.lat !== null ? ` · 📍 <a href="https://www.google.com/maps/search/?api=1&query=${r.exif.lat.toFixed(5)},${r.exif.lng.toFixed(5)}" target="_blank" rel="noopener noreferrer">${r.exif.lat.toFixed(3)}, ${r.exif.lng.toFixed(3)} ↗</a>` : ''}
              </div>
              <div style="display:flex;gap:6px;margin-top:6px">
                <select class="studio-input exif-person-sel" data-idx="${idx}" style="padding:5px 8px;font-size:12px">
                  <option value="">Attach portrait to person…</option>
                  ${sortedPeople.slice(0, 200).map(p => `<option value="${esc(p.id)}">${esc(displayName(p, false))}</option>`).join('')}
                </select>
                <button class="btn-pill btn-pill-primary exif-attach-btn" data-idx="${idx}" type="button" style="height:30px;font-size:11.5px">Attach</button>
              </div>
            </div>
          </div>`).join('')}</div>` : ''}
      `;
    }

    root.innerHTML = `
      <div class="seg-control" style="margin-bottom:4px;grid-template-columns:repeat(4, minmax(0, 1fr))">
        <button class="seg-btn ${activeTab === 'exports' ? 'active' : ''}" data-utab="exports" type="button">Exports &amp; Book</button>
        <button class="seg-btn ${activeTab === 'importers' ? 'active' : ''}" data-utab="importers" type="button">Import .vcf / .abbu</button>
        <button class="seg-btn ${activeTab === 'audit' ? 'active' : ''}" data-utab="audit" type="button">Contacts Auditor</button>
        <button class="seg-btn ${activeTab === 'exif' ? 'active' : ''}" data-utab="exif" type="button">EXIF Scanner</button>
      </div>
      ${body}
    `;

    root.querySelectorAll('[data-utab]').forEach(btn => {
      btn.addEventListener('click', () => { activeTab = btn.dataset.utab; draw(); });
    });

    root.querySelector('#u-vcf-living')?.addEventListener('click', () => {
      const target = livingCount > 0 ? tree.list.filter(p => p.isLiving) : tree.list;
      downloadBlob(exportVCard(tree, target, { referenceRootId: rootId }), `${slug}-contacts.vcf`, 'text/vcard;charset=utf-8');
      showToast(`Exported ${target.length} contact cards (.vcf)!`);
    });
    root.querySelector('#u-vcf-all')?.addEventListener('click', () => {
      downloadBlob(exportVCard(tree, tree.list, { referenceRootId: rootId }), `${slug}-all-contacts.vcf`, 'text/vcard;charset=utf-8');
      showToast(`Exported ${tree.list.length} contact cards (.vcf)!`);
    });
    root.querySelector('#u-ics-living')?.addEventListener('click', () => {
      downloadBlob(exportCalendarIcs(tree, { livingOnly: livingCount > 0 }), `${slug}-birthdays.ics`, 'text/calendar;charset=utf-8');
      showToast('Downloaded Family Birthdays & Anniversaries Calendar (.ics)!');
    });
    root.querySelector('#u-ics-all')?.addEventListener('click', () => {
      downloadBlob(exportCalendarIcs(tree, { livingOnly: false, includeMemorials: true }), `${slug}-full-calendar.ics`, 'text/calendar;charset=utf-8');
      showToast('Downloaded Full Family Calendar with Memorials (.ics)!');
    });
    root.querySelector('#u-mail-csv')?.addEventListener('click', () => {
      downloadBlob(exportHouseholdMailingCsv(tree, { livingOnly: livingCount > 0 }), `${slug}-households.csv`, 'text/csv;charset=utf-8');
      showToast('Downloaded deduplicated Household Mailing List (.csv)!');
    });
    root.querySelector('#u-photo-book')?.addEventListener('click', () => {
      const html = buildLargePrintPhotoBookHtml(tree, peopleForBook, { referenceRootId: rootId });
      const win = window.open('', '_blank', 'width=980,height=800');
      if (win) { win.document.open(); win.document.write(html); win.document.close(); }
      else { downloadBlob(html, `${slug}-faces-and-names-book.html`, 'text/html;charset=utf-8'); showToast('Downloaded Printable Keepsake Book HTML!'); }
    });
    const runContactsAuditFiles = async (files) => {
      if (!files || files.length === 0) return;
      try {
        const norm = await normalizeContactsInputFiles(files);
        if (!norm.text.trim()) {
          showToast('No contacts found in selected archive or file.');
          return;
        }
        lastConvertedAbbuVcf = norm.format === 'abbu' ? norm.text : '';
        lastAudit = auditContactsAgainstTree(tree, norm.text, norm.fileName || 'contacts.vcf');
        draw();
        showToast(
          norm.format === 'abbu'
            ? `Parsed macOS .abbu archive (${lastAudit.totalContactsParsed} contacts) 100% locally!`
            : `Audited ${lastAudit.totalContactsParsed} contacts locally!`
        );
      } catch (err) {
        showToast(err?.message || 'Could not parse contacts archive.');
      }
    };

    const runContactsImportFiles = async (files) => {
      if (!files || files.length === 0) return;
      try {
        const norm = await normalizeContactsInputFiles(files);
        if (!norm.text.trim()) {
          showToast('No contacts found in selected archive or file.');
          return;
        }
        lastConvertedAbbuVcf = norm.format === 'abbu' ? norm.text : '';
        lastVcfSuggestions = buildVCardSuggestions(tree, norm.text);
        draw();
        const cnt = lastVcfSuggestions?.suggestions?.length || 0;
        showToast(
          norm.format === 'abbu'
            ? `Imported macOS .abbu (${norm.contactCount} contacts) — ${cnt} relative(s) matched!`
            : `Found ${cnt} relative(s) with enrichable contact details!`
        );
      } catch (err) {
        showToast(err?.message || 'Could not read contacts file.');
      }
    };

    const wireContactsDropzone = (selector, onFiles) => {
      const dz = root.querySelector(selector);
      if (!dz) return;
      dz.addEventListener('dragover', e => {
        e.preventDefault();
        dz.style.borderColor = 'var(--forest)';
      });
      dz.addEventListener('dragleave', () => {
        dz.style.borderColor = '';
      });
      dz.addEventListener('drop', async e => {
        e.preventDefault();
        dz.style.borderColor = '';
        const collected = await collectFilesFromDataTransfer(e.dataTransfer);
        await onFiles(collected);
      });
    };

    root.querySelector('#u-audit-pick-file')?.addEventListener('click', () => root.querySelector('#u-audit-file')?.click());
    root.querySelector('#u-audit-pick-abbu')?.addEventListener('click', () => root.querySelector('#u-audit-abbu-dir')?.click());
    root.querySelector('#u-audit-file')?.addEventListener('change', e => runContactsAuditFiles(Array.from(e.target.files || [])));
    root.querySelector('#u-audit-abbu-dir')?.addEventListener('change', e => runContactsAuditFiles(Array.from(e.target.files || [])));
    root.querySelector('#u-audit-dl-vcf')?.addEventListener('click', () => {
      if (!lastConvertedAbbuVcf) return;
      downloadBlob(lastConvertedAbbuVcf, `${slug}-converted-from-abbu.vcf`, 'text/vcard;charset=utf-8');
      showToast('Downloaded standard .vcf converted from your macOS .abbu archive!');
    });
    wireContactsDropzone('#u-audit-dropzone', runContactsAuditFiles);

    root.querySelector('#u-audit-enrich-vcf')?.addEventListener('click', () => {
      const vcf = buildEnrichedVCardFromAudit(tree, lastAudit, { referenceRootId: rootId, includeMissingRelatives: false });
      if (!vcf) return;
      downloadBlob(vcf, `${slug}-enriched-contacts.vcf`, 'text/vcard;charset=utf-8');
      showToast('Downloaded Enriched Contacts (.vcf) — import to update birthdays!');
    });
    root.querySelector('#u-audit-full-vcf')?.addEventListener('click', () => {
      const vcf = buildEnrichedVCardFromAudit(tree, lastAudit, { referenceRootId: rootId, includeMissingRelatives: true });
      if (!vcf) return;
      downloadBlob(vcf, `${slug}-enriched-plus-missing-contacts.vcf`, 'text/vcard;charset=utf-8');
      showToast('Downloaded Enriched + Missing Relatives Contacts (.vcf)!');
    });
    root.querySelector('#u-audit-stage-tree')?.addEventListener('click', () => {
      if (!lastAudit?.missingBirthdaysInTree?.length) return;
      onStageContactFacts?.(lastAudit.missingBirthdaysInTree);
      showToast(`Staged ${lastAudit.missingBirthdaysInTree.length} birthday fact(s) into your Draft Basket!`);
    });

    const liSel = root.querySelector('#u-li-person');
    if (liSel) {
      enhancePersonSelect(liSel, sortedPeople, {
        placeholder: 'Type relative’s name to attach facts…',
        allowClear: true,
      });
    }
    root.querySelector('#u-pick-vcf-btn')?.addEventListener('click', () => root.querySelector('#u-vcf-import-file')?.click());
    root.querySelector('#u-pick-abbu-btn')?.addEventListener('click', () => root.querySelector('#u-abbu-import-dir')?.click());
    root.querySelector('#u-vcf-import-file')?.addEventListener('change', e => runContactsImportFiles(Array.from(e.target.files || [])));
    root.querySelector('#u-abbu-import-dir')?.addEventListener('change', e => runContactsImportFiles(Array.from(e.target.files || [])));
    root.querySelector('#u-dl-converted-vcf')?.addEventListener('click', () => {
      if (!lastConvertedAbbuVcf) return;
      downloadBlob(lastConvertedAbbuVcf, `${slug}-converted-from-abbu.vcf`, 'text/vcard;charset=utf-8');
      showToast('Downloaded standard .vcf converted from your macOS .abbu archive!');
    });
    wireContactsDropzone('#u-vcf-dropzone', runContactsImportFiles);
    root.querySelector('#u-vcf-stage-all')?.addEventListener('click', () => {
      const list = lastVcfSuggestions?.suggestions || [];
      if (!list.length) return;
      const flat = [];
      for (const item of list) {
        for (const ev of item.patch?.events || []) {
          flat.push({
            personId: item.personId,
            tag: ev.tag,
            label: ev.label,
            date: ev.date || '',
            value: ev.value || '',
            place: ev.place || '',
          });
        }
      }
      if (flat.length === 0) { showToast('No event patches to stage.'); return; }
      onStageContactFacts?.(flat);
      showToast(`Staged ${flat.length} contact fact(s) into your Draft Basket!`);
    });
    root.querySelector('#u-li-parse-btn')?.addEventListener('click', () => {
      linkedInRawText = root.querySelector('#u-li-text')?.value || '';
      if (!linkedInRawText.trim()) { showToast('Paste LinkedIn or resume text first.'); return; }
      lastLinkedInParsed = parseLinkedInResumeText(linkedInRawText);
      draw();
      showToast(`Extracted ${lastLinkedInParsed.length} career & education milestone(s)!`);
    });
    root.querySelector('#u-li-stage-btn')?.addEventListener('click', () => {
      const pid = root.querySelector('#u-li-person')?.value;
      if (!pid) { showToast('Select a person in the tree to attach these milestones.'); return; }
      if (!Array.isArray(lastLinkedInParsed) || !lastLinkedInParsed.length) return;
      const rows = lastLinkedInParsed.map(ev => ({
        personId: pid,
        tag: ev.tag,
        label: ev.label,
        date: ev.date || '',
        value: ev.value || '',
        place: ev.place || '',
      }));
      onStageContactFacts?.(rows);
      showToast(`Staged ${rows.length} LinkedIn / resume milestone(s) to Draft Basket!`);
    });

    root.querySelector('#u-load-media-folder')?.addEventListener('click', () => {
      onTriggerMediaFolder?.();
    });
    root.querySelector('#u-exif-files')?.addEventListener('change', async e => {
      const files = Array.from(e.target.files || []).slice(0, 20);
      lastExifResults = [];
      for (const f of files) {
        const buf = await f.arrayBuffer();
        const exif = parseExifFromJpegBuffer(new Uint8Array(buf));
        const previewUrl = await new Promise(res => {
          const fr = new FileReader();
          fr.onload = () => res(String(fr.result || ''));
          fr.readAsDataURL(f);
        });
        lastExifResults.push({ fileName: f.name, exif, previewUrl, file: f });
      }
      draw();
      showToast(`Scanned EXIF metadata on ${lastExifResults.length} photo(s) locally!`);
    });
    root.querySelector('#u-exif-make-trip')?.addEventListener('click', () => {
      const trip = buildTripFromExifPhotos(lastExifResults, { title: 'Geotagged Photo Journey' });
      if (!trip) { showToast('Need at least one photo with GPS coordinates.'); return; }
      onOpenGeneratedTrip?.(trip);
    });
    root.querySelectorAll('.exif-person-sel').forEach(sel => {
      enhancePersonSelect(sel, sortedPeople, {
        placeholder: 'Type relative’s full name to attach…',
        allowClear: true,
      });
    });
    root.querySelectorAll('.exif-attach-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.idx, 10);
        const sel = root.querySelector(`.exif-person-sel[data-idx="${idx}"]`);
        const pid = sel?.value;
        if (!pid) { showToast('Select a person first.'); return; }
        const item = lastExifResults[idx];
        if (onAttachExifPhoto) onAttachExifPhoto(pid, item);
      });
    });
  }

  draw();
}
