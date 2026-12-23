/**
 * person-picker.js — Reusable Accessible Searchable Person Combobox (WCAG 2.1/2.2 ARIA).
 *
 * Upgrades any `<select>` person dropdown into a type-to-search autocomplete input that
 * searches ALL individuals in the tree by full legal name, preferred name, nicknames/AKA,
 * birth/death year, and birthplace — while keeping the underlying `<select>` synchronized
 * so all existing form handlers and `change` listeners work seamlessly.
 */

import { displayName, formatLifespan } from '../core/gedcom-parser.js';
import { getNameRecordLabel } from '../core/share-link.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Pure ranked search across all people in a tree (supports full names, nicknames, years & places).
 */
export function searchPeopleCandidates(people = [], query = '', opts = {}) {
  const maskLiving = Boolean(opts.maskLiving);
  const valueFn = opts.valueFn || ((p) => p.id);
  const limit = opts.limit ?? 14;
  const q = String(query || '').trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];

  const scored = [];
  for (const p of people) {
    if (!p) continue;
    const shown = displayName(p, maskLiving, { usePreferredNames: true });
    const legal = (!maskLiving && p.name && p.name !== shown) ? p.name : '';
    const nicks = (!maskLiving && Array.isArray(p.nicknames)) ? p.nicknames.join(' ') : '';
    const life = formatLifespan(p, maskLiving);
    const place = (!maskLiving && (p.birth?.place || p.death?.place)) ? (p.birth?.place || p.death?.place) : '';
    const shownLower = shown.toLowerCase();
    const legalLower = legal.toLowerCase();
    const haystack = `${shown} ${legal} ${nicks} ${life} ${place}`.toLowerCase();

    if (tokens.length > 0 && !tokens.every(tok => haystack.includes(tok))) continue;

    let score = 0;
    if (tokens.length === 0) {
      score = (p.photoDataUrl ? 20 : 0) + (p.birth?.date?.year ? 5 : 0);
    } else {
      if (shownLower === q || legalLower === q) score += 200;
      else if (shownLower.startsWith(q) || legalLower.startsWith(q)) score += 120;
      else if (shownLower.includes(q)) score += 75;
      else if (legalLower.includes(q)) score += 65;
      else if (nicks.toLowerCase().includes(q)) score += 60;
      else score += 30;
      if (p.photoDataUrl) score += 8;
    }

    scored.push({
      person: p,
      value: valueFn(p),
      label: shown,
      legal,
      life,
      place,
      score,
    });
  }

  scored.sort((a, b) => (b.score - a.score) || a.label.localeCompare(b.label));
  return scored.slice(0, limit);
}

let comboSeq = 0;

/**
 * Enhances a `<select>` element in-place with an accessible type-to-search combobox.
 * Keeps `selectEl.value` updated (inserting an `<option>` if the matched person wasn't in the initial slice)
 * and fires native `change` events on selection or clear.
 */
export function enhancePersonSelect(selectEl, people = [], opts = {}) {
  if (!selectEl || !selectEl.parentNode || !Array.isArray(people) || people.length === 0) return null;

  const maskLiving = Boolean(opts.maskLiving);
  const valueFn = opts.valueFn || ((p) => p.id);
  const placeholder = opts.placeholder || 'Type a full name, nickname, or year…';
  const allowClear = opts.allowClear !== false;
  const resetAfterPick = Boolean(opts.resetAfterPick);
  const listId = `pp-listbox-${++comboSeq}`;

  const byValue = new Map();
  for (const p of people) {
    byValue.set(valueFn(p), p);
  }

  const labelForValue = (val) => {
    const p = byValue.get(val);
    if (!p) return '';
    const nm = displayName(p, maskLiving, { usePreferredNames: true });
    const yr = p.birth?.date?.year ? ` (${p.birth.date.year})` : '';
    return `${nm}${yr}`;
  };

  // Preserve layout attributes (e.g. max-width / margin-top) on wrapper
  const wrap = document.createElement('div');
  wrap.className = 'person-combo';
  if (selectEl.style.maxWidth) wrap.style.maxWidth = selectEl.style.maxWidth;
  if (selectEl.style.marginTop) wrap.style.marginTop = selectEl.style.marginTop;
  if (selectEl.style.flex) wrap.style.flex = selectEl.style.flex;

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'studio-input person-combo-input';
  input.autocomplete = 'off';
  input.placeholder = placeholder;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', listId);
  if (selectEl.getAttribute('aria-label')) {
    input.setAttribute('aria-label', selectEl.getAttribute('aria-label'));
  }

  // Re-point any `<label for="selectId">` to the visible input for WCAG form labeling
  const prevId = selectEl.id;
  if (prevId) {
    const lbl = document.querySelector(`label[for="${CSS.escape(prevId)}"]`);
    if (lbl) {
      const inpId = `${prevId}-search`;
      input.id = inpId;
      lbl.setAttribute('for', inpId);
    }
  }

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'person-combo-clear hidden';
  clearBtn.setAttribute('aria-label', 'Clear selected person');
  clearBtn.title = 'Clear selection';
  clearBtn.textContent = '✕';

  const menu = document.createElement('div');
  menu.id = listId;
  menu.className = 'person-combo-menu hidden';
  menu.setAttribute('role', 'listbox');

  selectEl.classList.add('sr-only');
  selectEl.tabIndex = -1;
  selectEl.setAttribute('aria-hidden', 'true');

  selectEl.parentNode.insertBefore(wrap, selectEl);
  wrap.appendChild(selectEl);
  wrap.appendChild(input);
  if (allowClear) wrap.appendChild(clearBtn);
  wrap.appendChild(menu);

  // Sync initial selected value into the visible input
  const initialVal = selectEl.value;
  if (initialVal && byValue.has(initialVal)) {
    input.value = labelForValue(initialVal);
    if (allowClear) clearBtn.classList.remove('hidden');
  }

  let currentItems = [];
  let activeIdx = -1;

  const ensureOptionExists = (val, label) => {
    const exists = Array.from(selectEl.options).some(o => o.value === val);
    if (!exists) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      selectEl.appendChild(opt);
    }
  };

  const closeMenu = () => {
    menu.classList.add('hidden');
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    activeIdx = -1;
  };

  const selectCandidate = (cand) => {
    ensureOptionExists(cand.value, cand.label);
    selectEl.value = cand.value;
    if (resetAfterPick) {
      input.value = '';
      clearBtn.classList.add('hidden');
    } else {
      input.value = labelForValue(cand.value) || cand.label;
      if (allowClear) clearBtn.classList.remove('hidden');
    }
    closeMenu();
    selectEl.dispatchEvent(new Event('change', { bubbles: true }));
    opts.onSelect?.(cand.value, cand.person);
  };

  const renderMenu = (query) => {
    currentItems = searchPeopleCandidates(people, query, { maskLiving, valueFn, limit: 14 });
    activeIdx = currentItems.length > 0 ? 0 : -1;

    if (currentItems.length === 0) {
      menu.innerHTML = `<div class="person-combo-empty">No relatives match “${esc(query)}”</div>`;
    } else {
      const activeMode = opts.nameLabelMode
        || (typeof document !== 'undefined' ? document.documentElement?.dataset?.nameLabelMode : '')
        || 'birth';
      const baseLbl = getNameRecordLabel(activeMode).short;
      menu.innerHTML = currentItems.map((c, idx) => {
        const subBits = [c.legal ? `${baseLbl}: ${c.legal}` : '', c.life, c.place].filter(Boolean).join(' · ');
        const isCur = c.value === selectEl.value;
        return `<button type="button" id="${listId}-opt-${idx}" class="person-combo-opt ${idx === activeIdx ? 'is-active' : ''} ${isCur ? 'is-selected' : ''}" role="option" aria-selected="${isCur ? 'true' : 'false'}" data-opt-idx="${idx}">
          <strong>${esc(c.label)}</strong>
          ${subBits ? `<span>${esc(subBits)}</span>` : ''}
        </button>`;
      }).join('');
    }
    menu.classList.remove('hidden');
    input.setAttribute('aria-expanded', 'true');
    if (activeIdx >= 0) input.setAttribute('aria-activedescendant', `${listId}-opt-${activeIdx}`);
  };

  const syncHighlight = () => {
    menu.querySelectorAll('.person-combo-opt').forEach((el, idx) => {
      el.classList.toggle('is-active', idx === activeIdx);
    });
    if (activeIdx >= 0) {
      const activeEl = menu.querySelector(`#${listId}-opt-${activeIdx}`);
      input.setAttribute('aria-activedescendant', `${listId}-opt-${activeIdx}`);
      activeEl?.scrollIntoView({ block: 'nearest' });
    }
  };

  input.addEventListener('focus', () => {
    const q = input.value === labelForValue(selectEl.value) ? '' : input.value;
    renderMenu(q);
  });

  input.addEventListener('input', () => {
    const q = input.value.trim();
    if (allowClear) clearBtn.classList.toggle('hidden', !q && !selectEl.value);
    if (!q && allowClear) {
      selectEl.value = '';
    }
    renderMenu(q);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (menu.classList.contains('hidden')) renderMenu(input.value);
      else if (currentItems.length > 0) {
        activeIdx = (activeIdx + 1) % currentItems.length;
        syncHighlight();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (currentItems.length > 0) {
        activeIdx = (activeIdx - 1 + currentItems.length) % currentItems.length;
        syncHighlight();
      }
    } else if (e.key === 'Enter') {
      if (!menu.classList.contains('hidden') && activeIdx >= 0 && currentItems[activeIdx]) {
        e.preventDefault();
        selectCandidate(currentItems[activeIdx]);
      }
    } else if (e.key === 'Escape') {
      if (!menu.classList.contains('hidden')) {
        e.stopPropagation();
        closeMenu();
      }
    }
  });

  menu.addEventListener('mousedown', (e) => {
    // Prevent input blur before click finishes
    e.preventDefault();
    const optBtn = e.target.closest('[data-opt-idx]');
    if (!optBtn) return;
    const cand = currentItems[parseInt(optBtn.dataset.optIdx, 10)];
    if (cand) selectCandidate(cand);
  });

  clearBtn.addEventListener('click', () => {
    selectEl.value = '';
    input.value = '';
    clearBtn.classList.add('hidden');
    selectEl.dispatchEvent(new Event('change', { bubbles: true }));
    opts.onSelect?.('', null);
    input.focus();
  });

  input.addEventListener('blur', () => {
    setTimeout(() => {
      if (!wrap.contains(document.activeElement)) {
        closeMenu();
        // Snap back to confirmed value label if user left partial text unselected
        if (!resetAfterPick) {
          input.value = selectEl.value && byValue.has(selectEl.value) ? labelForValue(selectEl.value) : '';
          if (allowClear) clearBtn.classList.toggle('hidden', !selectEl.value);
        }
      }
    }, 120);
  });

  return { input, menu, wrap, close: closeMenu };
}
