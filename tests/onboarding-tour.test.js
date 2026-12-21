import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TOUR_CATALOG,
  TOUR_VERSION,
  SIGNIN_TOUR_VERSION,
  registerTourStep,
  shouldAutoStartTour,
  computeTooltipPlacement,
} from '../src/features/onboarding-tour.js';
import {
  buildStudioShareUrl,
  parseStudioShareUrl,
} from '../src/core/share-link.js';

test('TOUR_CATALOG defines valid declarative welcome & signin steps and supports easy amendment via registerTourStep', () => {
  assert.ok(Array.isArray(TOUR_CATALOG.welcome) && TOUR_CATALOG.welcome.length >= 6);
  assert.ok(Array.isArray(TOUR_CATALOG.signin) && TOUR_CATALOG.signin.length >= 2);

  for (const list of [TOUR_CATALOG.welcome, TOUR_CATALOG.signin]) {
    const ids = new Set();
    for (const step of list) {
      assert.ok(step.id && step.title && step.body && step.target);
      assert.equal(ids.has(step.id), false, `Duplicate step id: ${step.id}`);
      ids.add(step.id);
    }
  }

  // Test registering a brand-new custom feature step & amending it in place
  const added = registerTourStep('customTestTour', {
    id: 'dna-explorer',
    target: '#open-origins-btn',
    title: 'Explore DNA Matches',
    body: 'Initial copy.',
  });
  assert.equal(added, true);
  assert.equal(TOUR_CATALOG.customTestTour.length, 1);

  registerTourStep('customTestTour', {
    id: 'dna-explorer',
    body: 'Updated copy after feature release.',
  });
  assert.equal(TOUR_CATALOG.customTestTour.length, 1);
  assert.equal(TOUR_CATALOG.customTestTour[0].title, 'Explore DNA Matches');
  assert.equal(TOUR_CATALOG.customTestTour[0].body, 'Updated copy after feature release.');
  delete TOUR_CATALOG.customTestTour;
});

test('shouldAutoStartTour respects first visit, Firestore completion version, ?tour=1 QR override, and first sign-in', () => {
  // Brand-new visitor -> welcome tour auto-starts
  assert.equal(shouldAutoStartTour('welcome', { linkSpec: { tour: false }, userPrefs: { tourWelcomeVersion: 0 } }), true);
  // Returning visitor (synced from Firestore) -> welcome tour stays silent
  assert.equal(shouldAutoStartTour('welcome', { linkSpec: { tour: false }, userPrefs: { tourWelcomeVersion: TOUR_VERSION } }), false);
  // Explicit gift-card QR link (?tour=1) -> always launches walkthrough!
  assert.equal(shouldAutoStartTour('welcome', { linkSpec: { tour: true }, userPrefs: { tourWelcomeVersion: TOUR_VERSION } }), true);
  // Theater / Trip deep-links suppress auto welcome overlay so presentation plays uninterrupted
  assert.equal(shouldAutoStartTour('welcome', { linkSpec: { theater: true }, userPrefs: { tourWelcomeVersion: 0 } }), false);
  assert.equal(shouldAutoStartTour('welcome', { linkSpec: { tripId: 'hobbit' }, userPrefs: { tourWelcomeVersion: 0 } }), false);

  // First-time sign-in add-on tour
  assert.equal(shouldAutoStartTour('signin', { userPrefs: { tourSigninVersion: 0 } }), true);
  assert.equal(shouldAutoStartTour('signin', { userPrefs: { tourSigninVersion: SIGNIN_TOUR_VERSION } }), false);
});

test('computeTooltipPlacement clamps floating coach card strictly inside Desktop and Mobile viewports', () => {
  // Desktop top-right target (#open-account-btn)
  const dPos = computeTooltipPlacement(
    { left: 1120, top: 14, width: 88, height: 36 },
    { width: 344, height: 200 },
    { width: 1280, height: 800 },
    'bottom'
  );
  assert.ok(dPos.left >= 12 && dPos.left + dPos.width <= 1280 - 12);
  assert.ok(dPos.top >= 12 && dPos.top + 200 <= 800 - 12);

  // Mobile bottom dock target (.view-tabs) on 390x844
  const mPos = computeTooltipPlacement(
    { left: 18, top: 786, width: 354, height: 42 },
    { width: 344, height: 210 },
    { width: 390, height: 844 },
    'top'
  );
  assert.equal(mPos.side, 'top');
  assert.ok(mPos.left >= 12 && mPos.left + mPos.width <= 390 - 12);
  assert.ok(mPos.top >= 12 && mPos.top + 210 <= 786);
});

test('buildStudioShareUrl and parseStudioShareUrl round-trip ?tour=1 cleanly', () => {
  const url = buildStudioShareUrl('https://family-tree-studio.cloud.run/', {
    vaults: ['shire-demo'],
    rootId: '@I1@',
    tour: true,
  });
  assert.match(url, /[?&]tour=1/);
  const parsed = parseStudioShareUrl(url);
  assert.equal(parsed.tour, true);
  assert.equal(parsed.rootId, '@I1@');
  assert.deepEqual(parsed.vaults, ['shire-demo']);
});
