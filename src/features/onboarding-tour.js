/**
 * onboarding-tour.js — Declarative Spotlight & Animated Gliding Cursor Walkthrough Engine.
 *
 * Designed to be effortless to amend as Family Tree Studio grows:
 *   - Every walkthrough step is a plain declarative object in `TOUR_CATALOG` (`welcome`, `signin`).
 *   - To add/update a step for a new feature, append one object (or call `registerTourStep()`).
 *   - Selectors that are absent or hidden on a given viewport are skipped automatically (zero crashes).
 *   - Completion persists in localStorage AND mirrors to Firestore user prefs when signed in,
 *     while `?tour=1` (e.g. on a gift card QR code) or "Replay Guided Tour" launches anytime.
 */

export const TOUR_STORAGE_KEY = 'fts_guided_tour_v1';
export const TOUR_VERSION = 1;
export const SIGNIN_TOUR_VERSION = 1;

export const TOUR_CATALOG = {
  welcome: [
    {
      id: 'tap-portrait',
      badge: 'Interactive Tree',
      target: (ctx) => (ctx?.rootId ? `[data-person-id="${ctx.rootId}"]` : '[data-person-id]'),
      fallbackTarget: '[data-person-id]',
      title: 'Tap Any Portrait to Explore, Add & Share',
      body: 'Click any person card to read Life Stories, toggle 🌍 World History, record a Voice Oral History, tag faces on photos, click That’s Me for always-on kinship + ✨ Trace on Tree, or tap ➕ Add / ✏️ Edit to grow the tree.',
      placement: 'right',
      tryLabel: 'Peek Inspector',
      onTry: (ctx) => ctx?.openRootInspector?.(),
    },
    {
      id: 'switch-views',
      badge: '5 Live Layouts + Rotate',
      target: '.view-tabs',
      title: 'Switch Views, Rotate & 3D Burials Map',
      body: 'Flip instantly between Pedigree, radial Fan Chart, Hourglass, Descendants, and the 3D Globe Map (with Birthplaces, Where Are They Now & 🪦 Cemeteries/Burials) — or tap Rotate for natural vertical scrolling.',
      placement: 'top',
      tryLabel: 'Preview Fan View',
      onTry: (ctx) => ctx?.previewView?.('fan'),
    },
    {
      id: 'instant-search',
      badge: 'Instant Search',
      target: '#search-island',
      mobileTarget: '#mobile-search-btn',
      title: 'Search by Name, Nickname, Year or Town',
      body: 'Search by birth/recorded name, preferred name or nickname (like "Pippin" or "Broadbelt"), birth year, or town — or press / on desktop — to fly straight to any relative.',
      placement: 'bottom',
    },
    {
      id: 'style-privacy',
      badge: 'Themes, Settings & Privacy',
      target: '#toggle-style-btn',
      title: 'Customize Style, Crests, Pets & Privacy',
      body: 'Switch WCAG-accessible archival themes, toggle pets & preferred names, mask living people before printing, or open ⚙️ Settings for custom crests & tab favicons.',
      placement: 'top',
      tryLabel: 'Peek Style Panel',
      onTry: (ctx) => ctx?.toggleStylePreview?.(),
    },
    {
      id: 'explore-tools',
      badge: 'Showcase, Pulse, Trips & Tools',
      target: '#insights-btn',
      title: 'Family Showcase, Pulse, Trips & Importers',
      body: 'Open Explore for 🎬 Family Showcase (IMDb/YouTube/Publications), 🎂 Family Pulse birthdays, 3D Trip Replays, Doctor Medical Card, Spreadsheet Importer, Safe Ancestry Re-Sync & the searchable Guide.',
      placement: 'bottom',
      tryLabel: 'Open Explore Menu',
      onTry: (ctx) => ctx?.openExplorePreview?.(),
    },
    {
      id: 'open-ged-photos',
      badge: '100% Browser-Local',
      target: '#open-ged-btn',
      title: 'Load Your Own .GED, Sheet or Photos Folder',
      body: 'Open any Ancestry, RootsMagic, or Family Tree Maker .ged file — plus your companion photos folder — directly in your browser with zero server uploads.',
      placement: 'bottom',
    },
    {
      id: 'apps-and-export',
      badge: 'Sync, Feedback & Export',
      target: '#open-account-btn',
      fallbackTarget: '#export-btn',
      title: 'Sign In, Posters & 1-Tap Feedback',
      body: 'Sign in with Google for private archives, Admin PR Review & the Feedback Inbox — or tap the 💬 Feedback icon in the top bar anytime (Shift+F) to auto-capture a screenshot, circle an issue, and log your exact screen context.',
      placement: 'bottom',
    },
  ],
  signin: [
    {
      id: 'signin-sync',
      badge: 'Signed In · Synced',
      target: '#open-account-btn',
      title: 'Welcome! Your Preferences Now Sync',
      body: 'Your themes, layout rotation, and hidden tree layers sync automatically across devices. Click here anytime for Google Photos Picker, Docs/Sheets exports, Admin PR Review, or the Feedback Inbox.',
      placement: 'bottom',
    },
    {
      id: 'signin-vaults',
      badge: 'Multi-Tree Anchors & Invites',
      target: '#brand-switcher-btn',
      title: 'Switch Vaults, Anchor-Join Trees & Audit Log',
      body: 'Tap the studio title anytime to switch archives, start a new subtree, stitch trees in RAM with automatic anchor suggestions & conflict rules, invite relatives, or inspect the Admin Audit Log.',
      placement: 'bottom',
    },
  ],
};

/**
 * Registers or replaces a step declaratively in any named tour (`welcome`, `signin`, or custom).
 */
export function registerTourStep(tourName, step, insertAtIndex = -1) {
  if (!tourName || !step?.id) return false;
  if (!Array.isArray(TOUR_CATALOG[tourName])) TOUR_CATALOG[tourName] = [];
  const list = TOUR_CATALOG[tourName];
  const existingIdx = list.findIndex(s => s.id === step.id);
  if (existingIdx >= 0) {
    list[existingIdx] = { ...list[existingIdx], ...step };
    return true;
  }
  if (insertAtIndex >= 0 && insertAtIndex <= list.length) {
    list.splice(insertAtIndex, 0, step);
  } else {
    list.push(step);
  }
  return true;
}

export function loadLocalTourState() {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(TOUR_STORAGE_KEY) : null;
    if (!raw) return { welcomeVersion: 0, signinVersion: 0 };
    const parsed = JSON.parse(raw);
    return {
      welcomeVersion: Number(parsed.welcomeVersion) || 0,
      signinVersion: Number(parsed.signinVersion) || 0,
    };
  } catch {
    return { welcomeVersion: 0, signinVersion: 0 };
  }
}

export function saveLocalTourState(patch = {}) {
  const cur = loadLocalTourState();
  const next = {
    welcomeVersion: patch.welcomeVersion ?? cur.welcomeVersion,
    signinVersion: patch.signinVersion ?? cur.signinVersion,
  };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(TOUR_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {}
  return next;
}

export function resetTourCompletion() {
  return saveLocalTourState({ welcomeVersion: 0, signinVersion: 0 });
}

export function getEffectiveTourState(userPrefs = null) {
  const local = loadLocalTourState();
  return {
    welcomeVersion: Math.max(local.welcomeVersion, Number(userPrefs?.tourWelcomeVersion) || 0),
    signinVersion: Math.max(local.signinVersion, Number(userPrefs?.tourSigninVersion) || 0),
  };
}

export function shouldAutoStartTour(tourName, { linkSpec = null, userPrefs = null } = {}) {
  if (tourName === 'welcome') {
    if (linkSpec?.tour) return true;
    if (linkSpec?.theater || linkSpec?.tripId) return false;
    const st = getEffectiveTourState(userPrefs);
    return st.welcomeVersion < TOUR_VERSION;
  }
  if (tourName === 'signin') {
    const st = getEffectiveTourState(userPrefs);
    return st.signinVersion < SIGNIN_TOUR_VERSION;
  }
  return false;
}

/**
 * Pure geometry helper: computes clamped floating coach-card coordinates around a target rect.
 * Guarantees zero off-screen clipping on both Desktop (1280x800+) and Mobile (390x844).
 */
export function computeTooltipPlacement(targetRect, cardSize, viewport, preferred = 'bottom') {
  const vw = Math.max(320, viewport?.width || 1280);
  const vh = Math.max(480, viewport?.height || 800);
  const cw = Math.min(cardSize?.width || 336, vw - 24);
  const ch = Math.min(cardSize?.height || 210, vh - 24);
  const margin = 12;
  const gap = 16;

  const r = targetRect || { left: vw / 2 - 40, top: vh / 2 - 20, width: 80, height: 40, right: vw / 2 + 40, bottom: vh / 2 + 20 };
  const right = r.right ?? (r.left + r.width);
  const bottom = r.bottom ?? (r.top + r.height);
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;

  const candidates = {
    bottom: { left: cx - cw / 2, top: bottom + gap, fits: (bottom + gap + ch + margin) <= vh },
    top: { left: cx - cw / 2, top: r.top - gap - ch, fits: (r.top - gap - ch) >= margin },
    right: { left: right + gap, top: cy - ch / 2, fits: (right + gap + cw + margin) <= vw },
    left: { left: r.left - gap - cw, top: cy - ch / 2, fits: (r.left - gap - cw) >= margin },
  };

  // On narrow screens prefer bottom/top so card gets full readable width
  const order = vw <= 768
    ? (preferred === 'top' ? ['top', 'bottom', 'right', 'left'] : ['bottom', 'top', 'right', 'left'])
    : [preferred, 'bottom', 'top', 'right', 'left'].filter((v, i, a) => a.indexOf(v) === i);

  let chosenSide = order[0];
  let chosen = candidates[chosenSide] || candidates.bottom;
  for (const side of order) {
    if (candidates[side]?.fits) {
      chosenSide = side;
      chosen = candidates[side];
      break;
    }
  }

  const clampedLeft = Math.max(margin, Math.min(vw - cw - margin, chosen.left));
  const clampedTop = Math.max(margin, Math.min(vh - ch - margin, chosen.top));

  return {
    side: chosenSide,
    left: Math.round(clampedLeft),
    top: Math.round(clampedTop),
    width: Math.round(cw),
  };
}

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isElementVisible(el) {
  if (!el || typeof el.getBoundingClientRect !== 'function') return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
  const r = el.getBoundingClientRect();
  return r.width > 4 && r.height > 4 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
}

function resolveStepElement(step, ctx) {
  const mobile = window.innerWidth <= 768;
  const trySel = (selOrFn) => {
    if (!selOrFn) return null;
    const sel = typeof selOrFn === 'function' ? selOrFn(ctx) : selOrFn;
    if (!sel) return null;
    try {
      const el = document.querySelector(sel);
      return isElementVisible(el) ? el : null;
    } catch {
      return null;
    }
  };
  if (mobile && step.mobileTarget) {
    const mEl = trySel(step.mobileTarget);
    if (mEl) return mEl;
  }
  return trySel(step.target) || trySel(step.fallbackTarget) || null;
}

/**
 * Creates a reusable Guided Walkthrough Controller mounted once on the page.
 */
export function createGuidedTourController({
  getContext,
  onPersistTourState,
  onBeforeStep,
  showToast,
} = {}) {
  let activeTourName = null;
  let resolvedSteps = [];
  let currentIdx = -1;
  let rippleTimer = null;
  let resizeTimer = null;
  let lastCursorPos = null;

  const els = {
    layer: document.getElementById('tour-layer'),
    backdrop: document.getElementById('tour-backdrop'),
    spotlight: document.getElementById('tour-spotlight'),
    cursor: document.getElementById('tour-cursor'),
    ripple: document.getElementById('tour-ripple'),
    card: document.getElementById('tour-card'),
    badge: document.getElementById('tour-step-badge'),
    counter: document.getElementById('tour-step-counter'),
    title: document.getElementById('tour-title'),
    body: document.getElementById('tour-body'),
    dots: document.getElementById('tour-dots'),
    tryBtn: document.getElementById('tour-try-btn'),
    backBtn: document.getElementById('tour-back-btn'),
    nextBtn: document.getElementById('tour-next-btn'),
    skipBtn: document.getElementById('tour-skip-btn'),
  };

  function isActive() {
    return Boolean(activeTourName && els.layer && !els.layer.classList.contains('hidden'));
  }

  function markCompleted(tourName) {
    const patch = tourName === 'signin'
      ? { signinVersion: SIGNIN_TOUR_VERSION }
      : { welcomeVersion: TOUR_VERSION };
    const saved = saveLocalTourState(patch);
    onPersistTourState?.({
      tourWelcomeVersion: saved.welcomeVersion,
      tourSigninVersion: saved.signinVersion,
    });
  }

  function stop({ completed = true, silent = false } = {}) {
    if (!activeTourName) return;
    const finishedName = activeTourName;
    clearTimeout(rippleTimer);
    activeTourName = null;
    resolvedSteps = [];
    currentIdx = -1;
    els.layer?.classList.add('hidden');
    if (completed) markCompleted(finishedName);
    if (!silent && completed && finishedName === 'welcome') {
      showToast?.('Tour complete! Press ? or open Explore anytime to replay.');
    }
  }

  function positionCurrentStep(animateCursor = true, overrideSelector = null) {
    if (!isActive() || currentIdx < 0 || currentIdx >= resolvedSteps.length) return;
    const step = resolvedSteps[currentIdx];
    const ctx = getContext?.() || {};
    let targetEl = null;
    if (overrideSelector) {
      try {
        const cand = typeof overrideSelector === 'string' ? document.querySelector(overrideSelector) : overrideSelector;
        if (isElementVisible(cand)) targetEl = cand;
      } catch {}
    }
    if (!targetEl) targetEl = resolveStepElement(step, ctx);
    if (!targetEl) {
      if (currentIdx + 1 < resolvedSteps.length) {
        goTo(currentIdx + 1);
      } else {
        stop({ completed: true });
      }
      return;
    }

    const raw = targetEl.getBoundingClientRect();
    const pad = 7;
    const spotRect = {
      left: Math.max(4, raw.left - pad),
      top: Math.max(4, raw.top - pad),
      width: Math.min(window.innerWidth - 8, raw.width + pad * 2),
      height: Math.min(window.innerHeight - 8, raw.height + pad * 2),
    };
    spotRect.right = spotRect.left + spotRect.width;
    spotRect.bottom = spotRect.top + spotRect.height;

    // Position glowing spotlight cutout
    if (els.spotlight) {
      els.spotlight.style.left = `${spotRect.left}px`;
      els.spotlight.style.top = `${spotRect.top}px`;
      els.spotlight.style.width = `${spotRect.width}px`;
      els.spotlight.style.height = `${spotRect.height}px`;
    }

    // Animate gliding virtual cursor to target center-right
    const cursorX = Math.round(raw.left + Math.min(raw.width * 0.62, Math.max(18, raw.width - 14)));
    const cursorY = Math.round(raw.top + Math.min(raw.height * 0.56, Math.max(16, raw.height - 12)));

    if (els.cursor) {
      if (!animateCursor || !lastCursorPos) {
        els.cursor.classList.add('no-anim');
        els.cursor.style.transform = `translate3d(${cursorX}px, ${cursorY}px, 0)`;
        void els.cursor.offsetWidth;
        els.cursor.classList.remove('no-anim');
      } else {
        els.cursor.style.transform = `translate3d(${cursorX}px, ${cursorY}px, 0)`;
      }
      lastCursorPos = { x: cursorX, y: cursorY };
    }

    // Trigger soft click-ripple ring right when cursor lands
    clearTimeout(rippleTimer);
    if (els.ripple) {
      els.ripple.classList.remove('ping');
      els.ripple.style.left = `${cursorX}px`;
      els.ripple.style.top = `${cursorY}px`;
      rippleTimer = setTimeout(() => {
        if (!isActive() || !els.ripple) return;
        els.ripple.classList.add('ping');
      }, animateCursor ? 460 : 80);
    }

    // Measure & clamp coach card cleanly around the spotlight
    if (els.card) {
      const cardRect = els.card.getBoundingClientRect();
      const pos = computeTooltipPlacement(
        spotRect,
        { width: cardRect.width || 336, height: cardRect.height || 210 },
        { width: window.innerWidth, height: window.innerHeight },
        step.placement || 'bottom'
      );
      els.card.style.left = `${pos.left}px`;
      els.card.style.top = `${pos.top}px`;
      els.card.dataset.side = pos.side;
    }
  }

  function renderStep(animateCursor = true) {
    const step = resolvedSteps[currentIdx];
    if (!step) { stop({ completed: true }); return; }

    onBeforeStep?.(step);

    if (els.badge) els.badge.textContent = step.badge || 'Guided Tour';
    if (els.counter) els.counter.textContent = `${currentIdx + 1} / ${resolvedSteps.length}`;
    if (els.title) els.title.textContent = step.title;
    if (els.body) els.body.textContent = step.body;

    if (els.dots) {
      els.dots.innerHTML = resolvedSteps.map((s, idx) =>
        `<button class="tour-dot ${idx === currentIdx ? 'active' : ''}" type="button" data-tour-dot="${idx}" aria-label="Step ${idx + 1}: ${escHtml(s.title)}"></button>`
      ).join('');
    }

    if (els.tryBtn) {
      if (step.tryLabel && typeof step.onTry === 'function') {
        els.tryBtn.textContent = step.tryLabel;
        els.tryBtn.classList.remove('hidden');
      } else {
        els.tryBtn.classList.add('hidden');
      }
    }

    if (els.backBtn) {
      els.backBtn.disabled = currentIdx === 0;
      els.backBtn.classList.toggle('hidden', currentIdx === 0);
    }

    if (els.nextBtn) {
      els.nextBtn.textContent = currentIdx === resolvedSteps.length - 1 ? 'Finish' : 'Next →';
    }

    requestAnimationFrame(() => positionCurrentStep(animateCursor));
  }

  function goTo(idx) {
    if (idx < 0) return;
    if (idx >= resolvedSteps.length) {
      stop({ completed: true });
      return;
    }
    currentIdx = idx;
    renderStep(true);
  }

  function start(tourName = 'welcome') {
    if (!els.layer) return false;
    const rawSteps = TOUR_CATALOG[tourName] || [];
    const ctx = getContext?.() || {};
    const available = rawSteps.filter(s => Boolean(resolveStepElement(s, ctx)));
    if (available.length === 0) return false;

    activeTourName = tourName;
    resolvedSteps = available;
    currentIdx = 0;
    lastCursorPos = { x: Math.round(window.innerWidth / 2), y: Math.round(window.innerHeight / 2) };
    els.layer.classList.remove('hidden');
    if (els.cursor) {
      els.cursor.classList.add('no-anim');
      els.cursor.style.transform = `translate3d(${lastCursorPos.x}px, ${lastCursorPos.y}px, 0)`;
      void els.cursor.offsetWidth;
      els.cursor.classList.remove('no-anim');
    }
    renderStep(true);
    return true;
  }

  // Bind controls once (stopPropagation prevents app outside-click handlers from immediately closing peeked panels!)
  els.card?.addEventListener('click', e => e.stopPropagation());
  els.nextBtn?.addEventListener('click', e => { e.stopPropagation(); goTo(currentIdx + 1); });
  els.backBtn?.addEventListener('click', e => { e.stopPropagation(); goTo(currentIdx - 1); });
  els.skipBtn?.addEventListener('click', e => { e.stopPropagation(); stop({ completed: true, silent: true }); });
  els.backdrop?.addEventListener('click', () => stop({ completed: true, silent: true }));
  els.tryBtn?.addEventListener('click', e => {
    e.stopPropagation();
    const step = resolvedSteps[currentIdx];
    if (step?.onTry) {
      const previewTarget = step.onTry(getContext?.() || {});
      setTimeout(() => positionCurrentStep(true, previewTarget || null), 200);
    }
  });
  els.dots?.addEventListener('click', e => {
    const btn = e.target.closest('[data-tour-dot]');
    if (btn) goTo(parseInt(btn.dataset.tourDot, 10));
  });

  window.addEventListener('resize', () => {
    if (!isActive()) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => positionCurrentStep(false), 90);
  });

  window.addEventListener('keydown', e => {
    if (!isActive()) return;
    if (e.key === 'Escape') { e.preventDefault(); stop({ completed: true, silent: true }); }
    else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); goTo(currentIdx + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); goTo(currentIdx - 1); }
  });

  return {
    start,
    stop,
    next: () => goTo(currentIdx + 1),
    back: () => goTo(currentIdx - 1),
    isActive,
    reposition: () => positionCurrentStep(false),
  };
}
