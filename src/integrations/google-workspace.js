/**
 * google-workspace.js — Firebase Auth Google Sign-In + Client-Side GSI OAuth Token Manager +
 * Real Google Workspace API Integrations (Google Docs Keepsake Book, Google Sheets Household Directory,
 * Google Calendar Travel Importer, and Google Drive Picker).
 *
 * Security mandates strictly enforced:
 * - Access tokens live strictly in module memory (NEVER localStorage, sessionStorage, or IndexedDB)
 * - 5-minute safety expiry buffer + auto-clear on Firebase sign-out or HTTP 401
 * - Least-privilege scopes (drive.file + drive.metadata.readonly + documents + spreadsheets + calendar.events.readonly)
 * - Picker omits .setDeveloperKey on Starter Tier
 * - Firebase Auth uses signInWithPopup ONLY with 127.0.0.1 -> localhost normalization
 */

import { displayName, formatLifespan, getParentPair, getSpousesAndChildren, getSiblings } from '../core/gedcom-parser.js';
import { generateLifeStory } from '../core/analytics.js';
import { exportHouseholdMailingCsv } from './family-utilities.js';
import { geocodePlace, haversineMiles, computeGeoBounds, projectLatLng } from '../core/geo-atlas.js';
import { inferTransportMode } from '../core/analytics.js';

export const WORKSPACE_SCOPE_GROUPS = {
  docs: [
    'https://www.googleapis.com/auth/documents',
    'https://www.googleapis.com/auth/drive.file',
  ],
  sheets: [
    'https://www.googleapis.com/auth/spreadsheets',
    'https://www.googleapis.com/auth/drive.file',
  ],
  calendar: [
    'https://www.googleapis.com/auth/calendar.events.readonly',
    'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  ],
  drivePicker: [
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/drive.metadata.readonly',
  ],
};

export const SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/calendar.events.readonly',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
];

const DEFAULT_EXPIRY_S = 3599;
const EXPIRY_BUFFER_S = 300;
const AUTH_TIMEOUT_MS = 60_000;
const CLIENT_ID_STORAGE_KEY = 'fts_google_public_client_id_v1'; // Public OAuth Client ID only (never tokens or secrets!)

let tokenClient = null;
let inFlightRequest = null;
let authInitialized = false;
let activeClientId = '';
let serverConfiguredClientId = '';
// In-memory only: NEVER localStorage, sessionStorage, or IndexedDB.
let cachedAccessToken = null;
let tokenExpiryTime = null;
let grantedScopes = new Set();
let pendingResolve = null;
let pendingReject = null;
let pendingRequestedScopes = [];

/* ---------- Official Google Sign-In / Workspace Branded Button Markup ---------- */

export function renderGoogleBrandButtonHtml(id, label = 'Sign in with Google') {
  return `<button id="${id}" type="button" class="gsi-material-button">
    <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
    <span>${label}</span>
  </button>`;
}

/* ---------- Client-Side GSI Token Manager (Incremental Least-Privilege Scopes) ---------- */

export function isServerConfiguredGoogleClientId() {
  return Boolean(serverConfiguredClientId && !serverConfiguredClientId.includes('YOUR_CLIENT_ID'));
}

export function getSavedGoogleClientId() {
  if (activeClientId) return activeClientId;
  try {
    const saved = (typeof localStorage !== 'undefined' && localStorage.getItem(CLIENT_ID_STORAGE_KEY)) || '';
    if (saved) return saved;
  } catch {}
  return serverConfiguredClientId || '';
}

export function setGoogleClientId(clientId, { fromServer = false } = {}) {
  const cleaned = String(clientId || '').trim();
  if (fromServer) {
    serverConfiguredClientId = cleaned;
  }
  if (cleaned !== activeClientId) {
    activeClientId = cleaned;
    authInitialized = false;
    tokenClient = null;
  }
  if (!fromServer) {
    try {
      if (typeof localStorage !== 'undefined') {
        if (cleaned) localStorage.setItem(CLIENT_ID_STORAGE_KEY, cleaned);
        else localStorage.removeItem(CLIENT_ID_STORAGE_KEY);
      }
    } catch {}
  }
}

function normalizeScopeList(scopes) {
  if (!scopes) return [];
  const raw = Array.isArray(scopes) ? scopes : String(scopes).split(/\s+/);
  return Array.from(new Set(raw.map(s => String(s || '').trim()).filter(Boolean)));
}

export function setAccessToken(token, expiresInSeconds = DEFAULT_EXPIRY_S, scopes = null) {
  cachedAccessToken = token || null;
  tokenExpiryTime = token ? Date.now() + (expiresInSeconds - EXPIRY_BUFFER_S) * 1000 : null;
  if (!token) {
    grantedScopes = new Set();
  } else {
    const list = normalizeScopeList(scopes);
    if (list.length > 0) {
      for (const sc of list) grantedScopes.add(sc);
    } else if (grantedScopes.size === 0) {
      for (const sc of SCOPES) grantedScopes.add(sc);
    }
  }
}

export function getGrantedWorkspaceScopes() {
  if (!cachedAccessToken || !tokenExpiryTime || Date.now() >= tokenExpiryTime) return [];
  return Array.from(grantedScopes);
}

export function hasValidAccessToken(requiredScopes = null) {
  if (!cachedAccessToken || !tokenExpiryTime || Date.now() >= tokenExpiryTime) return false;
  const req = normalizeScopeList(requiredScopes);
  if (req.length === 0) return true;
  return req.every(sc => grantedScopes.has(sc));
}

export function clearAccessToken() {
  cachedAccessToken = null;
  tokenExpiryTime = null;
  grantedScopes = new Set();
  const reject = pendingReject;
  pendingResolve = null;
  pendingReject = null;
  pendingRequestedScopes = [];
  inFlightRequest = null;
  if (reject) reject(new Error('Authentication cleared'));
}

export function revokeAccessToken() {
  const token = cachedAccessToken;
  clearAccessToken();
  if (token && typeof window !== 'undefined' && window.google?.accounts?.oauth2) {
    window.google.accounts.oauth2.revoke(token, () => {});
  }
}

export function initGoogleAuth(clientId = getSavedGoogleClientId()) {
  if (authInitialized && tokenClient) return true;
  if (typeof window === 'undefined' || !window.google?.accounts?.oauth2) return false;
  const cid = String(clientId || '').trim();
  if (!cid || cid.includes('YOUR_CLIENT_ID')) return false;

  activeClientId = cid;
  tokenClient = window.google.accounts.oauth2.initTokenClient({
    client_id: cid,
    scope: SCOPES.join(' '),
    include_granted_scopes: true,
    callback: (res) => {
      const resolve = pendingResolve;
      const reject = pendingReject;
      const requested = pendingRequestedScopes.slice();
      pendingResolve = null;
      pendingReject = null;
      pendingRequestedScopes = [];
      if (res.error) {
        const rawErr = res.error_description || res.error;
        if (String(res.error).toLowerCase().includes('access_denied')) {
          return reject?.(new Error('Google declined access (access_denied). If this app is in Testing mode, add your Gmail under GCP OAuth Audience → Test Users, or approve the requested permissions.'));
        }
        return reject?.(new Error(rawErr));
      }
      if (!res.access_token) return reject?.(new Error('No access_token returned by Google Identity Services.'));
      const returnedScopes = normalizeScopeList(res.scope);
      const effectiveScopes = returnedScopes.length > 0 ? returnedScopes : requested;
      setAccessToken(res.access_token, res.expires_in || DEFAULT_EXPIRY_S, effectiveScopes);
      if (requested.length > 0 && returnedScopes.length > 0) {
        const missing = requested.filter(sc => !grantedScopes.has(sc));
        if (missing.length > 0) {
          return reject?.(new Error('Some required Google permissions were unchecked. Please approve the requested permission to continue.'));
        }
      }
      resolve?.(res.access_token);
    },
    error_callback: (err) => {
      const reject = pendingReject;
      pendingResolve = null;
      pendingReject = null;
      pendingRequestedScopes = [];
      reject?.(new Error(err?.message || err?.type || 'popup_closed_or_blocked'));
    },
  });
  authInitialized = true;
  return true;
}

export async function getAccessToken(options = { interactive: true }) {
  const requestedScopes = normalizeScopeList(options.scopes);
  const targetScopes = requestedScopes.length > 0 ? requestedScopes : SCOPES;
  if (hasValidAccessToken(targetScopes) && cachedAccessToken) return cachedAccessToken;
  if (!options.interactive) throw new Error('Not authenticated');
  if (!authInitialized) initGoogleAuth(options.clientId || getSavedGoogleClientId());
  if (!tokenClient) {
    throw new Error('Google Workspace OAuth is still initializing or needs a Web OAuth Client ID (.apps.googleusercontent.com).');
  }
  if (inFlightRequest) return inFlightRequest;

  const client = tokenClient;
  const mergedScopes = Array.from(new Set([...getGrantedWorkspaceScopes(), ...targetScopes]));
  const loginHint = options.hint || firebaseState.currentUser?.email || '';

  inFlightRequest = new Promise((resolve, reject) => {
    const tid = setTimeout(() => {
      if (!pendingReject) return;
      pendingResolve = null;
      pendingReject = null;
      pendingRequestedScopes = [];
      inFlightRequest = null;
      reject(new Error('timeout: Google authorization popup timed out.'));
    }, AUTH_TIMEOUT_MS);

    pendingRequestedScopes = targetScopes;
    pendingResolve = (t) => { clearTimeout(tid); inFlightRequest = null; resolve(t); };
    pendingReject = (e) => { clearTimeout(tid); inFlightRequest = null; reject(e); };
    try {
      const reqCfg = {
        scope: mergedScopes.join(' '),
        include_granted_scopes: true,
      };
      if (loginHint) reqCfg.hint = loginHint;
      if (options.prompt !== undefined) reqCfg.prompt = options.prompt;
      client.requestAccessToken(reqCfg);
    } catch (err) {
      clearTimeout(tid);
      pendingResolve = null;
      pendingReject = null;
      pendingRequestedScopes = [];
      inFlightRequest = null;
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
  return inFlightRequest;
}

export async function fetchWorkspaceApi(url, init = {}, options = { interactive: true }) {
  const token = await getAccessToken({
    interactive: options.interactive !== false,
    scopes: options.scopes,
    prompt: options.prompt,
  });
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    clearAccessToken();
    throw new Error('401 Unauthorized: Google Workspace session expired. Please authorize again.');
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Google Workspace API Error (${res.status}): ${txt.slice(0, 260) || res.statusText}`);
  }
  return res.status === 204 ? undefined : res.json();
}

/* ---------- Firebase Auth Web SDK (Dynamic ESM Import, Zero Bundler Needed) ---------- */

let firebaseState = {
  config: null,
  projectId: '',
  auth: null,
  modAuth: null,
  currentUser: null,
  idToken: null,
  initialized: false,
  initializing: false,
  listeners: new Set(),
};

export function getFirebaseAuthState() {
  return {
    configured: Boolean(firebaseState.config?.apiKey),
    ready: Boolean(firebaseState.auth && firebaseState.modAuth),
    initializing: Boolean(firebaseState.initializing),
    projectId: firebaseState.projectId || firebaseState.config?.projectId || '',
    user: firebaseState.currentUser,
    idToken: firebaseState.idToken,
    isEmbedded: typeof window !== 'undefined' && window.self !== window.top,
  };
}

export function onFirebaseUserChange(cb) {
  firebaseState.listeners.add(cb);
  return () => firebaseState.listeners.delete(cb);
}

function notifyFirebaseListeners() {
  const snap = getFirebaseAuthState();
  for (const cb of firebaseState.listeners) {
    try { cb(snap); } catch {}
  }
}

export async function initFirebaseFromServer(apiBase = '') {
  if (firebaseState.initialized) return getFirebaseAuthState();
  if (typeof window === 'undefined' || !window.location?.protocol?.startsWith('http')) {
    return getFirebaseAuthState();
  }
  const base = (apiBase || window.location.origin || '').replace(/\/+$/, '');
  if (!base) return getFirebaseAuthState();

  firebaseState.initializing = true;
  try {
    const res = await fetch(`${base}/api/config`);
    if (!res.ok) return getFirebaseAuthState();
    const data = await res.json();
    if (data.googleClientId) {
      const hasManualOverride = Boolean(getSavedGoogleClientId());
      if (!hasManualOverride) {
        setGoogleClientId(data.googleClientId, { fromServer: true });
      } else {
        serverConfiguredClientId = String(data.googleClientId).trim();
      }
      initGoogleAuth(getSavedGoogleClientId());
    }
    if (!data.firebase?.apiKey) return getFirebaseAuthState();

    firebaseState.config = data.firebase;
    firebaseState.projectId = data.firebase.projectId || '';

    const [modApp, modAuth] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js'),
    ]);

    const app = modApp.getApps().length ? modApp.getApps()[0] : modApp.initializeApp(data.firebase);
    const auth = modAuth.getAuth(app);
    firebaseState.auth = auth;
    firebaseState.modAuth = modAuth;
    firebaseState.initialized = true;

    modAuth.onAuthStateChanged(auth, async (user) => {
      const prevEmail = String(firebaseState.currentUser?.email || '').toLowerCase();
      const nextEmail = String(user?.email || '').toLowerCase();
      if (prevEmail && prevEmail !== nextEmail) {
        clearAccessToken();
      }
      firebaseState.currentUser = user
        ? {
            uid: user.uid,
            email: user.email || '',
            displayName: user.displayName || user.email?.split('@')[0] || 'Family Member',
            photoURL: user.photoURL || null,
          }
        : null;
      if (!user) {
        firebaseState.idToken = null;
        clearAccessToken(); // Mandatory Firebase <-> GSI cleanup
      } else {
        try {
          firebaseState.idToken = await user.getIdToken();
        } catch {
          firebaseState.idToken = null;
        }
      }
      notifyFirebaseListeners();
    });
  } catch (err) {
    console.warn('Firebase Web SDK unavailable in current environment:', err?.message || err);
  } finally {
    firebaseState.initializing = false;
  }
  return getFirebaseAuthState();
}

export async function refreshFirebaseIdToken(forceRefresh = true) {
  const user = firebaseState.auth?.currentUser;
  if (!user || typeof user.getIdToken !== 'function') return null;
  try {
    const token = await user.getIdToken(Boolean(forceRefresh));
    firebaseState.idToken = token || null;
    notifyFirebaseListeners();
    return firebaseState.idToken;
  } catch {
    return null;
  }
}

export function formatFirebaseSignInError(err) {
  const code = err?.code || '';
  if (code === 'auth/popup-blocked') {
    return 'Your browser blocked the Google sign-in window. Tap "Sign in with Google" again, or open this link in Safari or Chrome and allow pop-ups for this site.';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'The Google sign-in window was closed before finishing. Tap "Sign in with Google" whenever you are ready to try again.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network connection interrupted during Google Sign-In. Check your signal and tap "Sign in with Google" to try again.';
  }
  return err?.message || 'Google Sign-In did not complete. Please try again.';
}

export async function signInWithFirebaseGoogle() {
  if (typeof window !== 'undefined') {
    const standaloneUrl = new URL(window.location.href);
    if (standaloneUrl.hostname === '127.0.0.1') {
      standaloneUrl.hostname = 'localhost';
      window.location.replace(standaloneUrl.toString());
      return { redirected: true };
    }
  }
  if (!firebaseState.auth || !firebaseState.modAuth) {
    throw new Error('Google Sign-In is still getting ready or requires a hosted server. Wait a moment and try again, or use GitHub Repo (browser-direct) or This Browser.');
  }
  const provider = new firebaseState.modAuth.GoogleAuthProvider();
  try {
    const result = await firebaseState.modAuth.signInWithPopup(firebaseState.auth, provider);
    const idToken = await result.user.getIdToken();
    firebaseState.idToken = idToken;
    firebaseState.currentUser = {
      uid: result.user.uid,
      email: result.user.email || '',
      displayName: result.user.displayName || result.user.email?.split('@')[0] || 'Family Member',
      photoURL: result.user.photoURL || null,
    };
    notifyFirebaseListeners();
    return { user: firebaseState.currentUser, idToken };
  } catch (err) {
    const code = err?.code || '';
    const popupFallbackCodes = [
      'auth/popup-blocked',
      'auth/popup-closed-by-user',
      'auth/cancelled-popup-request',
      'auth/unauthorized-domain',
    ];
    const wrapped = new Error(formatFirebaseSignInError(err));
    wrapped.code = code;
    if (popupFallbackCodes.includes(code) && typeof window !== 'undefined') {
      const u = new URL(window.location.href);
      if (u.hostname === '127.0.0.1') u.hostname = 'localhost';
      wrapped.fallbackUrl = u.toString();
    }
    throw wrapped;
  }
}

export async function signOutFirebase() {
  clearAccessToken();
  if (firebaseState.auth && firebaseState.modAuth) {
    await firebaseState.modAuth.signOut(firebaseState.auth);
  }
  firebaseState.currentUser = null;
  firebaseState.idToken = null;
  notifyFirebaseListeners();
}

/* ---------- Workspace Action 1: Export Keepsake Family Book to Google Docs ---------- */

export function buildKeepsakeDocContent(tree, people, opts = {}) {
  const title = opts.title || `${tree.meta?.treeName || 'Family'} — Heritage Keepsake Book`;
  const list = (people || tree.list || []).slice(0, opts.limit || 40);
  const lines = [
    `${title}\n`,
    `Generated by Family Tree Studio · ${list.length} Family Biographies\n`,
    `============================================================\n\n`,
  ];

  for (const p of list) {
    const story = generateLifeStory(p, tree, Boolean(opts.maskLiving));
    lines.push(`${story.name} (${formatLifespan(p, Boolean(opts.maskLiving)) || 'Dates unknown'})\n`);
    lines.push(`${story.summary}\n`);
    if (p.pets?.length) {
      lines.push(`Family Pets: ${p.pets.map(pt => `${pt.name} (${pt.species || 'Pet'})`).join(', ')}\n`);
    }
    if (p.works?.length) {
      lines.push(`Works & Publications: ${p.works.map(w => w.title).join('; ')}\n`);
    }
    if (p.stories?.length) {
      for (const st of p.stories.slice(0, 3)) {
        lines.push(`• "${st.title}"${st.author ? ` — ${st.author}` : ''}: ${st.body}\n`);
      }
    }
    lines.push('\n');
  }
  return { title, text: lines.join(''), peopleCount: list.length };
}

export async function exportKeepsakeToGoogleDoc(tree, people, opts = {}, apiCall = fetchWorkspaceApi) {
  const payload = buildKeepsakeDocContent(tree, people, opts);
  const scopeOpts = { interactive: true, scopes: WORKSPACE_SCOPE_GROUPS.docs };
  const created = await apiCall('https://docs.googleapis.com/v1/documents', {
    method: 'POST',
    body: JSON.stringify({ title: payload.title }),
  }, scopeOpts);
  const docId = created.documentId;
  await apiCall(`https://docs.googleapis.com/v1/documents/${encodeURIComponent(docId)}:batchUpdate`, {
    method: 'POST',
    body: JSON.stringify({
      requests: [{ insertText: { location: { index: 1 }, text: payload.text } }],
    }),
  }, scopeOpts);
  return {
    documentId: docId,
    title: payload.title,
    peopleCount: payload.peopleCount,
    url: `https://docs.google.com/document/d/${docId}/edit`,
  };
}

/* ---------- Workspace Action 2: Export Household Mailing List to Google Sheets ---------- */

export function buildHouseholdSheetRows(tree, opts = {}) {
  const csv = exportHouseholdMailingCsv(tree, { livingOnly: opts.livingOnly ?? false });
  const lines = csv.trim().split(/\r?\n/).filter(Boolean);
  return lines.map(line =>
    line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(c => c.replace(/^"|"$/g, '').replace(/""/g, '"'))
  );
}

export async function exportHouseholdsToGoogleSheet(tree, opts = {}, apiCall = fetchWorkspaceApi) {
  const title = opts.title || `${tree.meta?.treeName || 'Family'} — Household Mailing Directory`;
  const rows = buildHouseholdSheetRows(tree, opts);
  const scopeOpts = { interactive: true, scopes: WORKSPACE_SCOPE_GROUPS.sheets };
  const created = await apiCall('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    body: JSON.stringify({ properties: { title } }),
  }, scopeOpts);
  const sheetId = created.spreadsheetId;
  // Never hardcode 'Sheet1' — resolve actual first tab title dynamically!
  const firstTab = created.sheets?.[0]?.properties?.title;
  const range = firstTab ? `'${firstTab.replace(/'/g, "''")}'!A1` : 'A1';

  await apiCall(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({ range, majorDimension: 'ROWS', values: rows }),
    },
    scopeOpts
  );
  return {
    spreadsheetId: sheetId,
    title,
    rowCount: Math.max(0, rows.length - 1),
    url: `https://docs.google.com/spreadsheets/d/${sheetId}/edit`,
  };
}

/* ---------- Workspace Action 3: Import Travel Trip from Google Calendar (Read-Only) ---------- */

export async function importTripsFromGoogleCalendar(opts = {}, apiCall = fetchWorkspaceApi) {
  const now = new Date();
  const timeMin = opts.timeMin || new Date(now.getFullYear() - 5, 0, 1).toISOString();
  const timeMax = opts.timeMax || new Date(now.getFullYear() + 1, 11, 31).toISOString();
  const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&maxResults=250&timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}`;

  const data = await apiCall(url, { method: 'GET' }, { interactive: true, scopes: WORKSPACE_SCOPE_GROUPS.calendar });
  const items = Array.isArray(data?.items) ? data.items : [];

  const rawStops = [];
  for (const ev of items) {
    const loc = String(ev.location || '').trim();
    const sum = String(ev.summary || '').trim();
    const geo = geocodePlace(loc) || geocodePlace(sum);
    if (!geo || geo.fictional) continue;

    const startRaw = ev.start?.dateTime || ev.start?.date || '';
    const tsMs = startRaw ? Date.parse(startRaw) : null;
    const dateDisp = startRaw ? startRaw.slice(0, 10) : 'Calendar Event';
    const prev = rawStops[rawStops.length - 1];
    if (prev && prev.title.toLowerCase() === (loc || geo.label).toLowerCase()) continue;

    rawStops.push({
      id: `gcal_${rawStops.length + 1}`,
      title: loc || geo.label,
      date: dateDisp,
      lat: geo.lat,
      lng: geo.lng,
      _tsMs: Number.isFinite(tsMs) ? tsMs : null,
      subtitle: sum,
      story: ev.description ? String(ev.description).slice(0, 260) : `${sum} in ${loc || geo.label}.`,
      highlight: sum,
    });
  }

  if (rawStops.length === 0) return null;
  const bounds = computeGeoBounds(rawStops);
  const stops = rawStops.map((st, idx) => {
    let miles = 0;
    let mode = idx === 0 ? { id: 'home', label: 'Start', emoji: '🏡' } : { id: 'drive', label: 'Road Trip', emoji: '🚗' };
    if (idx > 0) {
      const prev = rawStops[idx - 1];
      miles = Math.round(haversineMiles(prev.lat, prev.lng, st.lat, st.lng));
      const hrs = prev._tsMs && st._tsMs && st._tsMs > prev._tsMs ? (st._tsMs - prev._tsMs) / 3600000 : null;
      mode = inferTransportMode(miles, hrs);
    }
    const p = projectLatLng(st.lat, st.lng, 100, 100, bounds, 9);
    const { _tsMs, ...rest } = st;
    return {
      ...rest,
      milesFromPrev: miles,
      mode,
      x: Number(Math.max(7, Math.min(93, p.x)).toFixed(2)),
      y: Number(Math.max(12, Math.min(88, p.y)).toFixed(2)),
    };
  });

  const totalMiles = stops.reduce((a, b) => a + (b.milesFromPrev || 0), 0);
  return {
    id: `trip-gcal-${Date.now()}`,
    title: opts.title || 'Google Calendar Travel History',
    subtitle: `${stops.length} geocoded calendar stops · ~${totalMiles.toLocaleString()} miles`,
    mapTheme: 'atlas',
    geoBounds: bounds,
    totalMiles,
    participants: [],
    stops,
    _generated: 'google-calendar',
  };
}

/* ---------- Workspace Action 4: Google Drive Picker (Starter Tier Safe — No Developer Key!) ---------- */

export async function openGoogleDrivePicker({ onFileLoaded, onError }) {
  const token = await getAccessToken({ interactive: true, scopes: WORKSPACE_SCOPE_GROUPS.drivePicker });
  if (typeof window === 'undefined' || !window.gapi) {
    throw new Error('Google Picker script (apis.google.com/js/api.js) is still loading — please try again in a second.');
  }

  return new Promise((resolve, reject) => {
    window.gapi.load('picker', () => {
      try {
        const docsView = new window.google.picker.DocsView()
          .setIncludeFolders(true)
          .setSelectFolderEnabled(false);

        // Starter Tier rule: omit .setDeveloperKey (customConstraints blocks api-keys create)
        const picker = new window.google.picker.PickerBuilder()
          .addView(docsView)
          .setOAuthToken(token)
          .setOrigin(window.location.origin)
          .setCallback(async (data) => {
            if (data.action !== window.google.picker.Action.PICKED) return;
            const doc = data.docs?.[0];
            if (!doc?.id) return;
            try {
              const fileRes = await fetch(
                `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(doc.id)}?alt=media`,
                { headers: { Authorization: `Bearer ${token}` } }
              );
              if (fileRes.status === 401) {
                clearAccessToken();
                throw new Error('401 Unauthorized while downloading Drive file.');
              }
              if (!fileRes.ok) throw new Error(`Drive download failed (${fileRes.status})`);
              const blob = await fileRes.blob();
              const file = new File([blob], doc.name || 'drive-file', { type: doc.mimeType || blob.type });
              onFileLoaded?.(file, doc);
              resolve(file);
            } catch (err) {
              onError?.(err);
              reject(err);
            }
          })
          .build();
        picker.setVisible(true);
      } catch (err) {
        onError?.(err);
        reject(err);
      }
    });
  });
}

/* ---------- Workspace Action 5: Official Google Photos Picker API (User-Selected Photos Only!) ---------- */

export const PHOTOS_PICKER_SCOPE = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly';

/**
 * Requests a dedicated read-only Google Photos Picker access token (user chooses specific photos in Google's native UI).
 */
export async function requestPhotosPickerToken() {
  const clientId = getSavedGoogleClientId();
  if (!clientId) {
    throw new Error('Google Workspace Client ID not configured yet. Enter your Web OAuth Client ID first.');
  }
  if (typeof window === 'undefined' || !window.google?.accounts?.oauth2) {
    throw new Error('Google Identity Services script is still loading — please try again in a second.');
  }
  return new Promise((resolve, reject) => {
    const tc = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: PHOTOS_PICKER_SCOPE,
      callback: (resp) => {
        if (resp?.error) {
          reject(new Error(resp.error_description || resp.error || 'Photos Picker authorization declined.'));
          return;
        }
        resolve(resp.access_token);
      },
    });
    tc.requestAccessToken({ prompt: 'consent' });
  });
}

/**
 * Launches Google's official Photos Picker API session:
 * 1. POST https://photospicker.googleapis.com/v1/sessions -> opens pickerUri in a new tab
 * 2. Polls session until mediaItemsSet === true (or timeout/cancel)
 * 3. Lists user-selected mediaItems with creation timestamps & image URLs
 */
export async function launchGooglePhotosPickerSession({ onStatus, maxPollMs = 180000 } = {}) {
  const token = await requestPhotosPickerToken();
  onStatus?.('Creating secure Google Photos Picker session…');

  const createRes = await fetch('https://photospicker.googleapis.com/v1/sessions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  if (!createRes.ok) {
    const txt = await createRes.text().catch(() => '');
    if (createRes.status === 403 && (/has not been used in project|SERVICE_DISABLED|photospicker\.googleapis\.com/i.test(txt))) {
      throw new Error(
        'Google Photos Picker API is not active on this project’s no-cost Starter Tier yet. Upgrade the Google Cloud project to enable Photos Picker, or use Google Drive Picker / upload downloaded photos right away (Drive, Docs, Sheets & Calendar all work on Starter Tier).'
      );
    }
    throw new Error(`Google Photos Picker session could not start (HTTP ${createRes.status}). Verify Google Photos Picker API is enabled in Cloud Console.`);
  }
  const session = await createRes.json();
  const pickerUrl = session.pickerUri ? `${session.pickerUri}/autoclose` : '';
  if (!session.id || !pickerUrl) {
    throw new Error('Google Photos Picker returned an incomplete session.');
  }

  const popup = typeof window !== 'undefined' ? window.open(pickerUrl, '_blank', 'noopener') : null;
  onStatus?.('Select your family photos in the Google Photos tab, then click Done…');

  const start = Date.now();
  let mediaReady = false;
  while (Date.now() - start < maxPollMs) {
    await new Promise(r => setTimeout(r, 2500));
    const pollRes = await fetch(`https://photospicker.googleapis.com/v1/sessions/${encodeURIComponent(session.id)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!pollRes.ok) break;
    const polled = await pollRes.json();
    if (polled.mediaItemsSet) {
      mediaReady = true;
      break;
    }
    if (popup && popup.closed && Date.now() - start > 6000) break;
  }

  if (!mediaReady) {
    return { items: [], cancelled: true, sessionId: session.id };
  }

  onStatus?.('Fetching your selected photos…');
  const listRes = await fetch(`https://photospicker.googleapis.com/v1/mediaItems?sessionId=${encodeURIComponent(session.id)}&pageSize=25`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!listRes.ok) throw new Error(`Could not list picked photos (${listRes.status})`);
  const data = await listRes.json();
  const items = (data.mediaItems || []).map(it => ({
    id: it.id,
    filename: it.mediaFile?.filename || 'photo.jpg',
    mimeType: it.mediaFile?.mimeType || 'image/jpeg',
    createTime: it.createTime || '',
    baseUrl: it.mediaFile?.baseUrl || '',
    token,
  }));
  return { items, cancelled: false, sessionId: session.id };
}

/* ---------- Workspace Action 6: Import Family Birthdays from Google Calendar (Read-Only) ---------- */

const GED_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const GIVEN_NAME_ALIASES = new Map([
  ['andy', 'andrew'], ['drew', 'andrew'],
  ['bob', 'robert'], ['rob', 'robert'], ['bobby', 'robert'], ['robbie', 'robert'],
  ['will', 'william'], ['bill', 'william'], ['billy', 'william'], ['liam', 'william'],
  ['tom', 'thomas'], ['tommy', 'thomas'],
  ['ron', 'ronald'], ['ronnie', 'ronald'],
  ['jim', 'james'], ['jimmy', 'james'], ['jamie', 'james'],
  ['abe', 'abraham'],
  ['bev', 'beverly'],
  ['jen', 'jennifer'], ['jenny', 'jennifer'],
  ['kathy', 'kathleen'], ['kate', 'katherine'], ['katie', 'katherine'], ['cathy', 'catherine'],
  ['nick', 'nicholas'],
  ['mike', 'michael'],
  ['jon', 'jonathan'], ['johnny', 'john'], ['jack', 'john'],
  ['dan', 'daniel'], ['danny', 'daniel'],
  ['dave', 'david'],
  ['joe', 'joseph'], ['joey', 'joseph'],
  ['chris', 'christopher'],
  ['matt', 'matthew'],
  ['pat', 'patrick'],
  ['sam', 'samuel'],
  ['steve', 'steven'],
  ['doug', 'douglas'],
  ['greg', 'gregory'],
  ['jeff', 'jeffrey'],
  ['sherry', 'sharon'],
  ['liz', 'elizabeth'], ['lizzie', 'elizabeth'], ['beth', 'elizabeth'],
  ['maggie', 'margaret'], ['meg', 'margaret'], ['peggy', 'margaret'],
]);

function normBdayToken(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function canonicalGiven(tok) {
  const clean = normBdayToken(tok);
  return GIVEN_NAME_ALIASES.get(clean) || clean;
}

/**
 * Returns true if two tokens (length >= 4) differ by at most 1 edit or 1 adjacent transposition
 * (catches common genealogy spelling variants and typos without hardcoding names).
 */
function isNearSpellingMatch(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    const diffs = [];
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) diffs.push(i);
      if (diffs.length > 2) return false;
    }
    if (diffs.length === 1) return true;
    if (diffs.length === 2 && diffs[1] === diffs[0] + 1 && a[diffs[0]] === b[diffs[1]] && a[diffs[1]] === b[diffs[0]]) {
      return true;
    }
    return false;
  }
  const [shorter, longer] = a.length < b.length ? [a, b] : [b, a];
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < shorter.length && j < longer.length) {
    if (shorter[i] === longer[j]) {
      i++;
      j++;
    } else {
      edits++;
      if (edits > 1) return false;
      j++;
    }
  }
  return true;
}

export function formatBirthdayGedcomDate({ day, month, year = null }) {
  if (!month || !day || month < 1 || month > 12 || day < 1 || day > 31) return '';
  const md = `${day} ${GED_MONTHS[month - 1]}`;
  return year ? `${md} ${year}` : md;
}

function parseIsoYmd(raw) {
  const m = String(raw || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const year = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  const day = parseInt(m[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export function cleanBirthdaySubjectName(summary) {
  let s = String(summary || '').trim();
  if (!s) return '';
  // Skip generic self-reminders or shopping/planning tasks
  if (/^(happy\s+birth\s*day!?|birth\s*day!?|b['’.\-\s]?day!?|hbd!?)$/i.test(s)) return '';
  if (/^(plan|buy|get|order|shop|send|mail|wrap|pick\s+up|make|bake|book|rsvp)\b/i.test(s)) return '';
  // Strip emoji prefixes/suffixes
  s = s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ').replace(/\s+/g, ' ').trim();
  // 1) Strip LEADING "Happy Birthday to Mom", "Birthday: Martha", "B-day - Dad", "HBD Arthur"
  s = s.replace(/^(?:happy\s+)?(?:birth\s*days?|b['’.\-\s]?days?|hbd)\s*(?:[-–—:,!]+|\b(?:to|for|of)\b)?\s*/i, '').trim();
  // 2) Strip TRAILING birthday / ordinal / age markers ("Mom's 60th Birthday", "Arthur's birthday", "Sam’s B-day!", "Clara turns 6", "Mom's 60th")
  s = s.replace(/\s*\((?:birth\s*day|b['’.\-\s]?day|\d{1,3}(?:st|nd|rd|th)?)\)\s*$/i, '').trim();
  s = s.replace(/\s+[-–—:]?\s*(?:\d{1,3}(?:st|nd|rd|th)\s+)?(?:happy\s+)?(?:birth\s*days?|b['’.\-\s]?days?|hbd)\b.*$/i, '').trim();
  s = s.replace(/(['’]s?)\s+\d{1,3}(?:st|nd|rd|th)?\s*(?:birth\s*days?|b['’.\-\s]?days?)?\b.*$/i, '$1').trim();
  s = s.replace(/(?:['’]s?)?\s*(?:birth\s*days?|b['’.\-\s]?days?)\b.*$/i, '').trim();
  s = s.replace(/\s+\bturns\s+\d{1,3}\b.*$/i, '').trim();
  // 3) Strip possessive "'s" / "’s" / trailing "'" and leading "my "
  s = s.replace(/^my\s+/i, '').trim();
  s = s.replace(/['’]s$/i, '').replace(/s['’]$/i, 's').trim();
  // 4) Strip leading/trailing punctuation
  s = s.replace(/^[-–—:,!()\s]+|[-–—:,!()\s]+$/g, '').trim();
  return s;
}

function isPartyOrApproxSummary(summary, description = '') {
  const combined = `${summary || ''} ${description || ''}`;
  return /\b(party|dinner|lunch|brunch|celebration|celebrate|zoom|happy\s*hour|\bhh\b|drinks|cake|bbq|evite|punchbowl)\b/i.test(combined);
}

/**
 * Identifies years >= 2006 that appear >= 3 times across native Google Calendar birthday masters.
 * When Google Contacts lacks a birth year, Calendar stamps the sync year (e.g., 2009, 2023, 2025)
 * onto every contact imported in that wave — stripping those bulk-sync years prevents false birth years.
 */
export function detectBulkSyncBirthdayYears(rawEvents = []) {
  const counts = new Map();
  for (const ev of rawEvents) {
    if (ev?.eventType !== 'birthday') continue;
    if (ev?.birthdayProperties?.type && ev.birthdayProperties.type !== 'birthday') continue;
    const ymd = parseIsoYmd(ev?.start?.date || ev?.start?.dateTime);
    if (!ymd || ymd.year < 2006) continue;
    counts.set(ymd.year, (counts.get(ymd.year) || 0) + 1);
  }
  const bulk = new Set();
  for (const [yr, cnt] of counts.entries()) {
    if (cnt >= 3) bulk.add(yr);
  }
  return bulk;
}

const PURE_KINSHIP_RE = /^(?:my\s+)?(mom|mother|mama|mum|mommy|dad|father|daddy|pops|stepmom|stepmother|stepdad|stepfather|husband|hubby|wife|wifey|spouse|partner|brother|bro|sister|sis|son|daughter|grandma|gram|grammy|granny|nana|mimi|grandpa|granddad|pap|papa|pop|poppy|mother\s*in\s*law|mom\s*in\s*law|mil|father\s*in\s*law|dad\s*in\s*law|fil)$/i;

function isAnnualAllDayEvent(ev) {
  if (!ev?.start?.date) return false;
  if (Array.isArray(ev.recurrence) && ev.recurrence.some(r => /FREQ=YEARLY/i.test(String(r)))) return true;
  return false;
}

/**
 * Parses a single Google Calendar event into a normalized birthday candidate, or null if not a birthday.
 */
export function parseBirthdayEventRecord(ev, calendarMeta = {}, bulkSyncYears = new Set(), knownNamesSet = null) {
  if (!ev || ev.status === 'cancelled') return null;
  const summary = String(ev.summary || '').trim();
  const description = String(ev.description || '').trim();
  const isNative = ev.eventType === 'birthday';
  const isContactsCal = Boolean(calendarMeta.isContactsCalendar || String(calendarMeta.id || '').includes('#contacts'));
  const isDedicatedBirthdayCal = Boolean(
    !calendarMeta.primary && /\b(birth\s*days?|b['’.\-\s]?days?)\b/i.test(String(calendarMeta.summary || ''))
  );

  // Skip anniversaries / memorials / non-birthday holidays even if returned under special calendars
  if (ev.birthdayProperties?.type && ev.birthdayProperties.type !== 'birthday') return null;
  if (/\b(anniversary|wedding|memorial|passing|died|death|tax|renewal|payday|bill|rent|mortgage|vacation|pto|flight|hotel)\b/i.test(summary) && !/\b(birth\s*days?|b['’.\-\s]?days?|hbd)\b/i.test(summary)) {
    return null;
  }

  const explicitBirthdayMarker = isNative
    || isContactsCal
    || isDedicatedBirthdayCal
    || /\b(birth\s*days?|b['’.\-\s]?days?|hbd)\b|\bturns\s+\d{1,3}\b|['’]s\s+\d{1,3}(?:st|nd|rd|th)\b|🎂|🎈/i.test(summary)
    || /\b(birth\s*day|b['’.\-\s]?day|born\s+(?:in\s+)?(?:19|20)\d{2})\b/i.test(description);

  const name = cleanBirthdaySubjectName(summary);
  if (!name || name.length < 2) return null;

  // Also catch bare-name annual recurring all-day events (e.g. yearly all-day "Mom" or "Martha Vance")
  let matchesKnownAnnualRelative = false;
  if (!explicitBirthdayMarker && isAnnualAllDayEvent(ev)) {
    const nNorm = normBdayToken(name);
    if (PURE_KINSHIP_RE.test(nNorm) || (knownNamesSet && knownNamesSet.has(nNorm))) {
      matchesKnownAnnualRelative = true;
    }
  }

  if (!explicitBirthdayMarker && !matchesKnownAnnualRelative) return null;

  const ymd = parseIsoYmd(ev.start?.date || ev.start?.dateTime);
  if (!ymd) return null;

  const nowYear = new Date().getFullYear();
  const isPartyOrApprox = !isNative && !isContactsCal && isPartyOrApproxSummary(summary, description);

  // Determine whether we have a trustworthy birth year
  let verifiedYear = null;
  let yearSource = 'none';

  // 1) Explicit "born YYYY" or "(1961)" birth year in title/description
  const bornMatch = `${summary} ${description}`.match(/\bborn\s+(?:in\s+)?(19\d{2}|20\d{2})\b/i)
    || summary.match(/\((19\d{2}|20[0-2]\d)\)/);
  if (bornMatch) {
    const yr = parseInt(bornMatch[1], 10);
    if (yr >= 1880 && yr <= nowYear) {
      verifiedYear = yr;
      yearSource = 'explicit';
    }
  }

  // 2) Explicit ordinal age or "turns N" in title ("Clara's 4th Birthday", "Mom's 60th", "Leo turns 6")
  if (!verifiedYear) {
    const ordMatch = summary.match(/\b(\d{1,3})(?:st|nd|rd|th)\s*(?:birth\s*days?|b['’.\-\s]?days?)?\b/i)
      || summary.match(/\bturns\s+(\d{1,3})\b/i);
    if (ordMatch && ymd.year >= 1950 && ymd.year <= nowYear + 1) {
      const age = parseInt(ordMatch[1], 10);
      if (age >= 1 && age <= 115) {
        verifiedYear = ymd.year - age;
        yearSource = 'ordinal';
      }
    }
  }

  // 3) Native Google Calendar birthday master start year (only when non-expanded master, i.e. !ev.recurringEventId)
  if (!verifiedYear && isNative && !ev.recurringEventId) {
    const isPlaceholder = ymd.year === 1900 || ymd.year === 1970 || ymd.year >= nowYear - 1;
    const isBulkSync = ymd.year >= 2006 && bulkSyncYears.has(ymd.year);
    if (!isPlaceholder && !isBulkSync && ymd.year >= 1880) {
      verifiedYear = ymd.year;
      yearSource = 'native';
    }
  }

  const displayDate = formatBirthdayGedcomDate({
    day: ymd.day,
    month: ymd.month,
    year: verifiedYear,
  });

  return {
    id: ev.recurringEventId || ev.id || `${calendarMeta.id || 'cal'}_${normBdayToken(name)}_${ymd.month}_${ymd.day}`,
    name,
    rawSummary: summary,
    month: ymd.month,
    day: ymd.day,
    year: verifiedYear,
    rawStartYear: ymd.year,
    yearSource,
    displayDate,
    isNativeBirthday: isNative || isContactsCal,
    isPartyOrApprox,
    calendarId: calendarMeta.id || 'primary',
    calendarLabel: calendarMeta.summary || (calendarMeta.primary ? 'Primary Calendar' : 'Calendar'),
    isSharedCalendar: Boolean(!calendarMeta.primary && !isContactsCal),
  };
}

function dedupeCalendarBirthdays(records) {
  const byKey = new Map();
  for (const r of records) {
    const key = `${normBdayToken(r.name)}|${r.month}|${r.day}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, r);
      continue;
    }
    // Merge verified birth year from master series onto expanded instance if one has it
    if (!r.year && prev.year) {
      r.year = prev.year;
      r.yearSource = prev.yearSource;
      r.displayDate = formatBirthdayGedcomDate({ day: r.day, month: r.month, year: r.year });
    } else if (r.year && !prev.year) {
      prev.year = r.year;
      prev.yearSource = r.yearSource;
      prev.displayDate = formatBirthdayGedcomDate({ day: prev.day, month: prev.month, year: prev.year });
    }
    const score = (x) => (x.isNativeBirthday ? 4 : 0) + (x.year ? 2 : 0) + (x.isPartyOrApprox ? 0 : 1);
    if (score(r) > score(prev)) byKey.set(key, r);
  }
  return Array.from(byKey.values()).sort((a, b) => a.month - b.month || a.day - b.day || a.name.localeCompare(b.name));
}

/**
 * Resolves who the signed-in calendar owner is inside `tree`, using:
 *   1) Explicit `selfPersonId` ("✓ That's Me" or vault membership personId)
 *   2) Firebase / Google display name match (e.g. "Claire Sullivan")
 *   3) Email local-part + optional birth-year match (e.g. "csullivan1987@example.com" -> Claire Ruth Sullivan, b. 1987)
 */
export function resolveSelfPersonInTree(tree, opts = {}) {
  if (!tree?.individuals) return null;
  if (opts.selfPersonId && tree.individuals.has(opts.selfPersonId)) {
    return tree.individuals.get(opts.selfPersonId);
  }
  const people = tree.list || Array.from(tree.individuals.values());
  const living = people.filter(p => p.isLiving !== false);
  const pool = living.length > 0 ? living : people;

  // 1) Try displayName (e.g. "Claire Sullivan")
  const disp = String(opts.userDisplayName || '').trim();
  if (disp && disp.includes(' ')) {
    let bestP = null;
    let bestSc = 0;
    for (const p of pool) {
      const sc = scorePersonMatch(disp, p);
      if (sc > bestSc) { bestSc = sc; bestP = p; }
    }
    if (bestP && bestSc >= 86) return bestP;
  }

  // 2) Try email local-part heuristics (e.g. csullivan1985@example.com or jpsullivan@example.com)
  const email = String(opts.userEmail || '').trim().toLowerCase();
  const local = email.split('@')[0] || '';
  if (local.length >= 3) {
    const yrMatch = local.match(/(19\d{2}|20[0-2]\d)/);
    const emailYr = yrMatch ? parseInt(yrMatch[1], 10) : null;
    const alpha = local.replace(/[^a-z]/g, '');

    let bestP = null;
    let bestSc = 0;
    for (const p of pool) {
      const giv = normBdayToken(p.preferredName || p.given).split(' ')[0] || '';
      const rawGiv = normBdayToken(p.given).split(' ')[0] || '';
      const sur = normBdayToken(p.surname).replace(/\s+/g, '');
      const fullTokens = normBdayToken(`${p.name || ''} ${p.preferredName || ''}`).split(' ').filter(Boolean);
      let sc = 0;
      if (sur && sur.length >= 3 && alpha.endsWith(sur)) {
        sc += 45;
        const prefix = alpha.slice(0, alpha.length - sur.length);
        if (prefix && ((giv && giv.startsWith(prefix)) || (rawGiv && rawGiv.startsWith(prefix)) || (giv && prefix.startsWith(giv)))) {
          sc += 40;
        }
      } else if (fullTokens.some(t => t.length >= 4 && alpha.includes(t))) {
        const hits = fullTokens.filter(t => t.length >= 3 && alpha.includes(t));
        if (hits.length >= 2) sc += 75;
      }
      if (emailYr && p.birth?.date?.year === emailYr) sc += 30;
      if (sc > bestSc) { bestSc = sc; bestP = p; }
    }
    if (bestP && bestSc >= 75) return bestP;
  }

  return null;
}

/**
 * Resolves kinship calendar titles ("Mom", "Dad", "Hubby", "Brother", "Grandma Vance", "Pap", "Aunt Helen")
 * relative to `selfPerson` in the family tree.
 */
export function resolveKinshipBirthdayTarget(tree, calName, selfPerson) {
  if (!tree || !selfPerson || !calName) return null;
  const q = normBdayToken(calName).replace(/^my\s+/, '').trim();
  if (!q) return null;

  const selfFirst = (selfPerson.preferredName || selfPerson.given || selfPerson.name || 'Self').split(' ')[0];
  const { father, mother } = getParentPair(selfPerson, tree.families, tree.individuals);
  const spouseGroups = getSpousesAndChildren(selfPerson, tree.families, tree.individuals);
  const spouses = spouseGroups.map(g => g.spouse).filter(Boolean);
  const children = spouseGroups.flatMap(g => g.children || []);
  const siblings = getSiblings(selfPerson, tree.families, tree.individuals);

  // Direct unambiguous 1-word / phrase kinship roles
  if (/^(mom|mother|mama|mum|mommy)$/.test(q) && mother) {
    return { person: mother, relationLabel: `${selfFirst}’s Mom` };
  }
  if (/^(dad|father|daddy|pops)$/.test(q) && father) {
    return { person: father, relationLabel: `${selfFirst}’s Dad` };
  }
  if (/^(husband|hubby|wife|wifey|spouse|partner)$/.test(q) && spouses.length === 1) {
    return { person: spouses[0], relationLabel: `${selfFirst}’s Spouse` };
  }
  if (/^(mother\s*in\s*law|mom\s*in\s*law|mil)$/.test(q) && spouses.length === 1) {
    const spParents = getParentPair(spouses[0], tree.families, tree.individuals);
    if (spParents.mother) return { person: spParents.mother, relationLabel: `${selfFirst}’s Mother-in-Law` };
  }
  if (/^(father\s*in\s*law|dad\s*in\s*law|fil)$/.test(q) && spouses.length === 1) {
    const spParents = getParentPair(spouses[0], tree.families, tree.individuals);
    if (spParents.father) return { person: spParents.father, relationLabel: `${selfFirst}’s Father-in-Law` };
  }
  if (/^(brother|bro)$/.test(q)) {
    const bros = siblings.filter(s => s.sex === 'M');
    if (bros.length === 1) return { person: bros[0], relationLabel: `${selfFirst}’s Brother` };
    if (siblings.length === 1) return { person: siblings[0], relationLabel: `${selfFirst}’s Sibling` };
  }
  if (/^(sister|sis)$/.test(q)) {
    const sis = siblings.filter(s => s.sex === 'F');
    if (sis.length === 1) return { person: sis[0], relationLabel: `${selfFirst}’s Sister` };
    if (siblings.length === 1) return { person: siblings[0], relationLabel: `${selfFirst}’s Sibling` };
  }
  if (/^son$/.test(q)) {
    const sons = children.filter(c => c.sex === 'M');
    if (sons.length === 1) return { person: sons[0], relationLabel: `${selfFirst}’s Son` };
  }
  if (/^daughter$/.test(q)) {
    const daus = children.filter(c => c.sex === 'F');
    if (daus.length === 1) return { person: daus[0], relationLabel: `${selfFirst}’s Daughter` };
  }

  // Grandparents ("Grandma", "Grandma Vance", "Gram", "Grandpa", "Pap", "Pap Sullivan")
  const patParents = father ? getParentPair(father, tree.families, tree.individuals) : { father: null, mother: null };
  const matParents = mother ? getParentPair(mother, tree.families, tree.individuals) : { father: null, mother: null };
  const grandmas = [patParents.mother, matParents.mother].filter(Boolean);
  const grandpas = [patParents.father, matParents.father].filter(Boolean);

  const gmMatch = q.match(/^(grandma|gram|grammy|granny|nana|mimi)(?:\s+(.+))?$/);
  if (gmMatch && grandmas.length > 0) {
    const hint = (gmMatch[2] || '').trim();
    if (hint) {
      const hit = grandmas.find(g => normBdayToken(`${g.name} ${g.preferredName || ''} ${(g.nicknames || []).join(' ')}`).includes(hint));
      if (hit) return { person: hit, relationLabel: `${selfFirst}’s Grandmother` };
    } else {
      const nickHit = grandmas.find(g => normBdayToken(`${g.preferredName || ''} ${(g.nicknames || []).join(' ')}`).split(' ').includes(gmMatch[1]));
      if (nickHit) return { person: nickHit, relationLabel: `${selfFirst}’s Grandmother` };
      const livingGms = grandmas.filter(g => g.isLiving);
      if (grandmas.length === 1) return { person: grandmas[0], relationLabel: `${selfFirst}’s Grandmother` };
      if (livingGms.length === 1) return { person: livingGms[0], relationLabel: `${selfFirst}’s Living Grandmother` };
    }
  }

  const gpMatch = q.match(/^(grandpa|granddad|pap|papa|pop|poppy)(?:\s+(.+))?$/);
  if (gpMatch && grandpas.length > 0) {
    const hint = (gpMatch[2] || '').trim();
    if (hint) {
      const hit = grandpas.find(g => normBdayToken(`${g.name} ${g.preferredName || ''} ${(g.nicknames || []).join(' ')}`).includes(hint));
      if (hit) return { person: hit, relationLabel: `${selfFirst}’s Grandfather` };
    } else {
      const nickHit = grandpas.find(g => normBdayToken(`${g.preferredName || ''} ${(g.nicknames || []).join(' ')}`).split(' ').includes(gpMatch[1]));
      if (nickHit) return { person: nickHit, relationLabel: `${selfFirst}’s Grandfather` };
      const livingGps = grandpas.filter(g => g.isLiving);
      if (grandpas.length === 1) return { person: grandpas[0], relationLabel: `${selfFirst}’s Grandfather` };
      if (livingGps.length === 1) return { person: livingGps[0], relationLabel: `${selfFirst}’s Living Grandfather` };
    }
  }

  // "Aunt <Name>" / "Uncle <Name>" (parents' siblings & their spouses)
  const auMatch = q.match(/^(aunt|auntie|uncle)\s+(.+)$/);
  if (auMatch) {
    const hint = auMatch[2].trim();
    const parentSibs = [
      ...(father ? getSiblings(father, tree.families, tree.individuals) : []),
      ...(mother ? getSiblings(mother, tree.families, tree.individuals) : []),
    ];
    const auntsUncles = [];
    for (const ps of parentSibs) {
      auntsUncles.push(ps);
      for (const sg of getSpousesAndChildren(ps, tree.families, tree.individuals)) {
        if (sg.spouse) auntsUncles.push(sg.spouse);
      }
    }
    const matches = auntsUncles.filter(p => {
      const toks = normBdayToken(`${p.name} ${p.preferredName || ''} ${(p.nicknames || []).join(' ')}`).split(' ');
      return toks.includes(hint) || toks.some(t => canonicalGiven(t) === canonicalGiven(hint));
    });
    if (matches.length === 1) {
      return { person: matches[0], relationLabel: `${selfFirst}’s ${auMatch[1][0].toUpperCase()}${auMatch[1].slice(1)}` };
    }
  }

  return null;
}

function scorePersonMatch(calItem, person) {
  const calName = typeof calItem === 'string' ? calItem : calItem?.name;
  const qNorm = normBdayToken(calName);
  const qToks = qNorm.split(' ').filter(Boolean);
  if (qToks.length === 0) return 0;

  // Strip kinship prefixes ("Dad Arthur", "Grandma Nora", "Uncle Rob") for fallback matching
  const stripped = qNorm.replace(/^(dad|mom|grandma|grandpa|grammy|gram|pap|papa|nana|uncle|aunt|auntie|cousin)\s+/i, '').trim();
  const sToks = stripped.split(' ').filter(Boolean);

  const candidateNames = [
    person.name,
    person.preferredName,
    ...(person.nicknames || []),
    person.given && person.surname ? `${person.given} ${person.surname}` : '',
    person.preferredName && person.surname && !person.preferredName.toLowerCase().includes(person.surname.toLowerCase())
      ? `${person.preferredName} ${person.surname}`
      : '',
    ...(person.nicknames || []).map(n => (person.surname ? `${n} ${person.surname}` : n)),
  ].filter(Boolean);

  let best = 0;
  for (const cand of candidateNames) {
    const cNorm = normBdayToken(cand);
    if (!cNorm) continue;
    if (cNorm === qNorm || (stripped && cNorm === stripped)) {
      best = Math.max(best, 100);
      continue;
    }
    const cToks = cNorm.split(' ').filter(Boolean);
    const qFirst = qToks[0];
    const qLast = qToks.length >= 2 ? qToks[qToks.length - 1] : '';
    const sFirst = sToks[0];
    const sLast = sToks.length >= 2 ? sToks.length >= 2 && sToks[sToks.length - 1] : '';
    const cFirst = cToks[0];
    const cLast = cToks.length >= 2 ? cToks[cToks.length - 1] : '';

    // Two-token (First + Last) match against First/Middle + Last (including aliases & 1-edit spelling variants)
    if (qLast && cLast && (qLast === cLast || isNearSpellingMatch(qLast, cLast))) {
      if (qFirst === cFirst || cToks.includes(qFirst)) {
        best = Math.max(best, 94);
      } else if (canonicalGiven(qFirst) === canonicalGiven(cFirst) || cToks.some(t => canonicalGiven(t) === canonicalGiven(qFirst))) {
        best = Math.max(best, 88);
      } else if (isNearSpellingMatch(qFirst, cFirst)) {
        best = Math.max(best, 82);
      } else if (sLast && sFirst && (sFirst === cFirst || canonicalGiven(sFirst) === canonicalGiven(cFirst) || isNearSpellingMatch(sFirst, cFirst))) {
        best = Math.max(best, 78);
      }
    }

    // Single-token exact nickname/given/middle/alias match (e.g. "Martha's Birthday", "Helen's Birthday", "Arthur's Birthday")
    if (qToks.length === 1 || (sToks.length === 1 && stripped !== qNorm)) {
      const targetTok = sToks.length === 1 ? sFirst : qFirst;
      if (
        cFirst === targetTok ||
        normBdayToken(person.preferredName) === targetTok ||
        (person.nicknames || []).some(n => normBdayToken(n) === targetTok)
      ) {
        best = Math.max(best, 60);
      } else if (canonicalGiven(cFirst) === canonicalGiven(targetTok)) {
        best = Math.max(best, 56);
      } else if (cToks.slice(0, -1).includes(targetTok)) {
        // Middle-name match (e.g. "Arthur Eugene Sullivan" -> "Eugene")
        best = Math.max(best, 55);
      }
    }
  }

  if (best === 0) return 0;
  // Tie-breakers: living relatives and matching birth dates strongly outrank 1800s ancestors with identical names
  if (person.isLiving) best += 14;
  else if (person.birth?.date?.year && person.birth.date.year >= 1920) best += 6;

  const tb = person.birth?.date;
  if (calItem && typeof calItem === 'object' && tb) {
    if (tb.month && tb.day && tb.month === calItem.month && tb.day === calItem.day) best += 15;
    if (tb.year && calItem.year && tb.year === calItem.year) best += 10;
  }
  return best;
}

/**
 * Matches parsed Google Calendar birthdays against an active family tree and classifies
 * each item into missingInTree (including year-only upgrades), mismatches, alreadyMatched, or notInTree.
 */
export function matchCalendarBirthdaysToTree(tree, calBirthdays = [], opts = {}) {
  const people = tree?.list || Array.from(tree?.individuals?.values?.() || []);
  const selfPerson = resolveSelfPersonInTree(tree, opts);
  const treeSurnames = new Set(
    people.map(p => normBdayToken(p.surname)).filter(s => s && s.length >= 2)
  );

  const missingInTree = [];
  const mismatches = [];
  const alreadyMatched = [];
  const notInTree = [];

  for (const item of calBirthdays) {
    // 1) Try self-anchored kinship resolution first ("Mom's Birthday" -> Martha Vance when selfPerson is Claire)
    const kinHit = selfPerson ? resolveKinshipBirthdayTarget(tree, item.name, selfPerson) : null;

    let bestPerson = kinHit?.person || null;
    let bestScore = kinHit ? 98 : 0;
    let secondScore = 0;
    const relationLabel = kinHit?.relationLabel || '';

    if (!bestPerson) {
      for (const p of people) {
        const sc = scorePersonMatch(item, p);
        if (sc > bestScore) {
          secondScore = bestScore;
          bestScore = sc;
          bestPerson = p;
        } else if (sc > secondScore) {
          secondScore = sc;
        }
      }
    }

    // Require strong match (>= 78 for multi-word names, or unambiguous single-name match >= 58 with >= 8pt margin)
    const isConfidentMatch = bestPerson && (bestScore >= 78 || (bestScore >= 58 && bestScore - secondScore >= 8));

    if (!isConfidentMatch) {
      const toks = normBdayToken(item.name).split(' ').filter(Boolean);
      const lastTok = toks.length >= 2 ? toks[toks.length - 1] : '';
      notInTree.push({
        ...item,
        likelyFamily: Boolean((lastTok && treeSurnames.has(lastTok)) || PURE_KINSHIP_RE.test(normBdayToken(item.name)) || item.isSharedCalendar),
      });
      continue;
    }

    const tb = bestPerson.birth?.date || null;
    const treeHasMd = Boolean(tb?.month && tb?.day);
    const treeYear = tb?.year || null;
    const treeDisplay = tb?.display || (tb?.year ? formatBirthdayGedcomDate(tb) || String(tb.year) : '');

    if (!treeHasMd) {
      // Upgrade year-only GEDCOM birth ("1955" -> "11 Dec 1955") or fill blank birth date
      const mergedYear = treeYear || item.year || null;
      const proposedDate = formatBirthdayGedcomDate({
        day: item.day,
        month: item.month,
        year: mergedYear,
      });
      missingInTree.push({
        ...item,
        personId: bestPerson.id,
        personName: displayName(bestPerson, false),
        relationLabel,
        treeBirthDisplay: treeDisplay || 'Missing',
        proposedDate,
        upgradedFromYearOnly: Boolean(treeYear),
        matchScore: bestScore,
      });
    } else {
      const mdSame = tb.month === item.month && tb.day === item.day;
      const yearConflict = Boolean(treeYear && item.year && treeYear !== item.year);
      if (mdSame && !yearConflict) {
        alreadyMatched.push({
          ...item,
          personId: bestPerson.id,
          personName: displayName(bestPerson, false),
          relationLabel,
          treeBirthDisplay: treeDisplay,
        });
      } else {
        const mergedYear = item.year || treeYear || null;
        mismatches.push({
          ...item,
          personId: bestPerson.id,
          personName: displayName(bestPerson, false),
          relationLabel,
          treeBirthDisplay: treeDisplay,
          proposedDate: formatBirthdayGedcomDate({ day: item.day, month: item.month, year: mergedYear }),
          reason: !mdSame ? 'Different month/day' : `Different year (Tree: ${treeYear}, Calendar: ${item.year})`,
        });
      }
    }
  }

  return {
    totalFound: calBirthdays.length,
    selfPersonId: selfPerson?.id || '',
    selfPersonName: selfPerson ? displayName(selfPerson, false) : '',
    missingInTree,
    mismatches,
    alreadyMatched,
    notInTree,
  };
}

/**
 * Determines whether a Google Calendar entry belongs to the signed-in user's own personal/birthday
 * calendars (primary, Google Contacts Birthdays, or a user-created "Birthdays" sub-calendar) —
 * excluding another person's shared email calendar (e.g. a spouse's `@gmail.com` even with `accessRole === 'owner'`).
 */
export function isPersonalBirthdayCalendar(cal) {
  if (!cal) return false;
  const id = String(cal.id || '');
  if (!id) return false;
  if (cal.primary === true || id === 'primary') return true;
  if (id.includes('#contacts@group.v.calendar.google.com') || id.includes('#contacts')) return true;
  // User-owned secondary calendars (id ends in @group.calendar.google.com with owner access — never another person's @gmail.com!)
  if (id.endsWith('@group.calendar.google.com')) {
    if (cal.accessRole === 'owner') return true;
    if (cal.accessRole === 'writer' && /\b(birth\s*days?|b['’.\-\s]?days?)\b/i.test(String(cal.summaryOverride || cal.summary || ''))) {
      return true;
    }
  }
  return false;
}

/**
 * Scans the user's own primary, Google Contacts Birthdays, & dedicated Birthdays calendars (read-only)
 * by default, excluding other people's shared calendars unless explicitly opted in.
 */
export async function importBirthdaysFromGoogleCalendar(tree, opts = {}, apiCall = fetchWorkspaceApi) {
  const scopeOpts = {
    interactive: true,
    scopes: WORKSPACE_SCOPE_GROUPS.calendar,
    ...(opts.prompt ? { prompt: opts.prompt } : {}),
  };
  let calendars = [{ id: 'primary', summary: 'Primary Calendar', primary: true, accessRole: 'owner' }];
  let primaryAccountEmail = '';
  let primaryAccountSummary = '';
  const availableSharedCalendars = [];
  const allDiscoveredCalendars = [];
  const includeAllShared = Boolean(opts.includeSharedCalendars);
  const selectedSharedSet = new Set(Array.isArray(opts.includeSharedCalendarIds) ? opts.includeSharedCalendarIds : []);
  const explicitIds = Array.isArray(opts.calendarIds) && opts.calendarIds.length > 0 ? new Set(opts.calendarIds) : null;

  try {
    const listData = await apiCall(
      'https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader&maxResults=150',
      { method: 'GET' },
      scopeOpts
    );
    const rawCals = Array.isArray(listData?.items) ? listData.items : [];
    const primaryCal = rawCals.find(c => c?.primary === true);
    if (primaryCal?.id && String(primaryCal.id).includes('@')) {
      primaryAccountEmail = String(primaryCal.id);
      primaryAccountSummary = String(primaryCal.summary || '');
    }

    const eligible = [];
    for (const c of rawCals) {
      const id = String(c?.id || '');
      if (!id) continue;
      if (id.includes('#holiday@') || id.includes('#weeknum@') || id.includes('@import.calendar.google.com')) continue;
      const personal = isPersonalBirthdayCalendar(c);
      const summary = c.summaryOverride || c.summary || (c.primary ? 'Primary Calendar' : id);
      const isContacts = id.includes('#contacts');
      const shouldScan = explicitIds
        ? explicitIds.has(id)
        : (personal || includeAllShared || selectedSharedSet.has(id));

      allDiscoveredCalendars.push({
        id,
        summary,
        primary: Boolean(c.primary),
        isContacts,
        isPersonal: personal,
        accessRole: c.accessRole || 'reader',
        selected: shouldScan,
      });

      if (!personal) {
        availableSharedCalendars.push({
          id,
          summary,
          accessRole: c.accessRole || 'reader',
        });
      }
      if (shouldScan) {
        eligible.push(c);
      }
    }
    if (explicitIds) {
      calendars = eligible.slice(0, opts.maxCalendars || 50);
    } else if (eligible.length > 0) {
      calendars = eligible.slice(0, opts.maxCalendars || 50);
    }
  } catch {
    // Fallback cleanly to primary calendar if calendarList was skipped or unavailable
  }

  // Build known-relative name lookup so annual recurring all-day events ("Mom", "Martha", "Arthur Sullivan") match too
  const knownNamesSet = new Set();
  for (const p of (tree?.list || Array.from(tree?.individuals?.values?.() || []))) {
    for (const nm of [p.name, p.preferredName, p.given, ...(p.nicknames || [])]) {
      const clean = normBdayToken(nm);
      if (clean && clean.length >= 3) knownNamesSet.add(clean);
    }
  }

  // 366-day full-year window for singleEvents=true expansion (required by eventTypes=birthday & #contacts!)
  const nowYr = new Date().getFullYear();
  const timeMin = encodeURIComponent(`${nowYr}-01-01T00:00:00Z`);
  const timeMax = encodeURIComponent(`${nowYr + 1}-01-03T00:00:00Z`);

  const parsedAll = [];
  const scannedCalendars = [];
  const countsByCalId = new Map();

  for (const cal of calendars) {
    const calId = String(cal.id || 'primary');
    const encCal = encodeURIComponent(calId);
    const isContactsCal = calId.includes('#contacts');
    const calEvents = [];
    const seenEventIds = new Set();
    const pushUnique = (items) => {
      for (const ev of items || []) {
        const eid = `${ev?.id || ''}|${ev?.eventType || ''}|${ev?.start?.date || ev?.start?.dateTime || ''}`;
        if (seenEventIds.has(eid)) continue;
        seenEventIds.add(eid);
        calEvents.push(ev);
      }
    };

    if (isContactsCal) {
      // Virtual Contacts Birthdays calendar: MUST use singleEvents=true + timeMin/timeMax (no q= or eventTypes=!)
      try {
        const cRes = await apiCall(
          `https://www.googleapis.com/calendar/v3/calendars/${encCal}/events?singleEvents=true&timeMin=${timeMin}&timeMax=${timeMax}&maxResults=2500`,
          { method: 'GET' },
          scopeOpts
        );
        pushUnique(cRes?.items);
      } catch {
        // Fallback if Contacts birthdays calendar is disabled
      }
    } else {
      // 1) Native Google Calendar birthday events — query expanded 1-year window (singleEvents=true)
      //    AND attempt master series (singleEvents=false) to recover original birth years when available
      if (cal.primary || calId === 'primary') {
        try {
          const nativeExpanded = await apiCall(
            `https://www.googleapis.com/calendar/v3/calendars/${encCal}/events?eventTypes=birthday&singleEvents=true&timeMin=${timeMin}&timeMax=${timeMax}&maxResults=2500`,
            { method: 'GET' },
            scopeOpts
          );
          pushUnique(nativeExpanded?.items);
        } catch {}
        try {
          const nativeMasters = await apiCall(
            `https://www.googleapis.com/calendar/v3/calendars/${encCal}/events?eventTypes=birthday&singleEvents=false&maxResults=2500`,
            { method: 'GET' },
            scopeOpts
          );
          pushUnique(nativeMasters?.items);
        } catch {}
      }

      // 2) Full master-event scan (singleEvents=false, up to 2 pages = 5,000 series/events) —
      //    catches "B-day", "B'day", "HBD", "🎂", "Mom's 60th", "turns 5", and yearly all-day family events!
      try {
        let pageToken = '';
        for (let page = 0; page < 2; page++) {
          const tokParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
          const mRes = await apiCall(
            `https://www.googleapis.com/calendar/v3/calendars/${encCal}/events?singleEvents=false&maxResults=2500${tokParam}`,
            { method: 'GET' },
            scopeOpts
          );
          pushUnique(mRes?.items);
          if (!mRes?.nextPageToken) break;
          pageToken = mRes.nextPageToken;
        }
      } catch {}

      // 3) Targeted full-text queries (catches one-off or modified recurring instances)
      for (const q of ['birthday', 'bday']) {
        try {
          const qRes = await apiCall(
            `https://www.googleapis.com/calendar/v3/calendars/${encCal}/events?q=${encodeURIComponent(q)}&singleEvents=false&maxResults=250`,
            { method: 'GET' },
            scopeOpts
          );
          pushUnique(qRes?.items);
        } catch {}
      }
    }

    const bulkSyncYears = detectBulkSyncBirthdayYears(calEvents);
    const calMeta = { ...cal, isContactsCalendar: isContactsCal };
    let calCount = 0;
    for (const ev of calEvents) {
      const rec = parseBirthdayEventRecord(ev, calMeta, bulkSyncYears, knownNamesSet);
      if (rec) {
        parsedAll.push(rec);
        calCount++;
      }
    }
    countsByCalId.set(calId, calCount);
    scannedCalendars.push({
      id: calId,
      summary: cal.summaryOverride || cal.summary || (cal.primary ? 'Primary Calendar' : calId),
      primary: Boolean(cal.primary),
      isContacts: isContactsCal,
      isPersonal: isPersonalBirthdayCalendar(cal),
      birthdayCount: calCount,
    });
  }

  const allCalendars = (allDiscoveredCalendars.length > 0 ? allDiscoveredCalendars : scannedCalendars.map(s => ({ ...s, selected: true }))).map(c => ({
    ...c,
    scanned: countsByCalId.has(c.id),
    birthdayCount: countsByCalId.has(c.id) ? countsByCalId.get(c.id) : null,
  }));

  const fbState = getFirebaseAuthState();
  const deduped = dedupeCalendarBirthdays(parsedAll);
  const audit = matchCalendarBirthdaysToTree(tree, deduped, {
    selfPersonId: opts.selfPersonId || '',
    userEmail: primaryAccountEmail || opts.userEmail || fbState.user?.email || '',
    userDisplayName: opts.userDisplayName || (primaryAccountSummary.includes('@') ? '' : primaryAccountSummary) || fbState.user?.displayName || '',
  });
  return {
    ...audit,
    primaryAccountEmail,
    allCalendars,
    availableSharedCalendars,
    scannedCalendars,
    allBirthdays: deduped,
  };
}

/**
 * Formats calendar birthday records into the 16-column Family Tree Studio Starter Sheet schema
 * so relatives can paste or import them straight into a new Starter Sheet.
 */
export function buildStarterSheetRowsFromBirthdays(items = []) {
  const headers = [
    'Person ID', 'Full Name', 'Nickname', 'Sex', 'Birth Date', 'Birth Place',
    'Death Date', 'Death Place', 'Burial Place', 'Parent 1', 'Parent 2',
    'Spouse', 'Marriage Date', 'Current City', 'Occupation', 'Notes',
  ];
  const rows = [headers];
  items.forEach((it, idx) => {
    const pid = `C${idx + 1}`;
    const bday = it.proposedDate || it.displayDate || '';
    const noteBits = [`Imported from Google Calendar (${it.calendarLabel || 'Calendar'})`];
    if (!it.year) noteBits.push('add birth year');
    if (it.isPartyOrApprox) noteBits.push('party/event date — verify exact day');
    rows.push([
      pid,
      it.personName || it.name || '',
      '',
      '',
      bday,
      '', '', '', '', '', '', '', '', '', '',
      noteBits.join('; '),
    ]);
  });
  return rows;
}

export function exportBirthdaysStarterSheetCsv(items = []) {
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return buildStarterSheetRowsFromBirthdays(items)
    .map(r => r.map(esc).join(','))
    .join('\r\n') + '\r\n';
}

export async function exportBirthdaysToGoogleSheet(items = [], opts = {}, apiCall = fetchWorkspaceApi) {
  const title = opts.title || 'Google Calendar Birthdays — Family Tree Starter Sheet';
  const rows = buildStarterSheetRowsFromBirthdays(items);
  const scopeOpts = { interactive: true, scopes: WORKSPACE_SCOPE_GROUPS.sheets };
  const created = await apiCall('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    body: JSON.stringify({ properties: { title } }),
  }, scopeOpts);
  const sheetId = created.spreadsheetId;
  const firstTab = created.sheets?.[0]?.properties?.title;
  const range = firstTab ? `'${firstTab.replace(/'/g, "''")}'!A1` : 'A1';
  await apiCall(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({ range, majorDimension: 'ROWS', values: rows }),
    },
    scopeOpts
  );
  return {
    spreadsheetId: sheetId,
    title,
    rowCount: Math.max(0, rows.length - 1),
    url: `https://docs.google.com/spreadsheets/d/${sheetId}/edit`,
  };
}

/**
 * Extracts a Google Spreadsheet ID from either a full docs.google.com/spreadsheets/d/<ID>/... URL or raw ID.
 */
export function extractGoogleSpreadsheetId(urlOrId = '') {
  const s = String(urlOrId || '').trim();
  if (!s) return '';
  const m = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{15,})/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9_-]{20,}$/.test(s)) return s;
  return '';
}

/**
 * Reads a Family Tree Starter Google Sheet (including both Tab 1 People AND Tab 2 Family Pets!)
 * in 1 click via read-only Google Sheets OAuth, returning clean CSV strings for both tabs.
 */
export async function fetchGoogleSheetStarterTabs(urlOrId, opts = {}, apiCall = fetchWorkspaceApi) {
  const sheetId = extractGoogleSpreadsheetId(urlOrId);
  if (!sheetId) {
    throw new Error('Paste a valid Google Sheets link (https://docs.google.com/spreadsheets/d/…) or Spreadsheet ID.');
  }
  const scopeOpts = {
    interactive: true,
    scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
    ...(opts.prompt ? { prompt: opts.prompt } : {}),
  };
  const meta = await apiCall(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?includeGridData=false`,
    { method: 'GET' },
    scopeOpts
  );
  const rawTitle = String(meta?.properties?.title || 'Family Tree').trim();
  const cleanTitle = rawTitle
    .replace(/\s*[—–-]\s*Starter\s*Sheet.*$/i, '')
    .replace(/\s*Starter\s*Sheet\s*/i, ' ')
    .replace(/\s+/g, ' ')
    .trim() || rawTitle;

  const sheets = (meta?.sheets || []).map(s => String(s?.properties?.title || '')).filter(Boolean);
  if (sheets.length === 0) {
    throw new Error('No tabs found in that Google Sheet.');
  }

  // Identify People tab (first non-readme/non-pets tab, or explicit "Family Tree" / "People" tab)
  const peopleTab = sheets.find(t => /family\s*tree|people|relatives|edit\s*here/i.test(t) && !/pet/i.test(t))
    || sheets.find(t => !/pet|instruction|how\s*to|readme|guide|dropdown/i.test(t))
    || sheets[0];
  const petsTab = sheets.find(t => /\bpets?\b/i.test(t) && t !== peopleTab) || '';

  const toCsv = (rows = []) => rows
    .filter(r => Array.isArray(r) && r.some(c => String(c ?? '').trim().length > 0))
    .map(r => r.map(v => {
      const str = String(v ?? '');
      return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
    }).join(','))
    .join('\n');

  const fetchTabRows = async (tabName) => {
    if (!tabName) return [];
    const range = `'${tabName.replace(/'/g, "''")}'!A1:Z500`;
    const res = await apiCall(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(range)}`,
      { method: 'GET' },
      scopeOpts
    );
    return Array.isArray(res?.values) ? res.values : [];
  };

  const peopleRows = await fetchTabRows(peopleTab);
  const petsRows = petsTab ? await fetchTabRows(petsTab) : [];

  return {
    spreadsheetId: sheetId,
    title: cleanTitle,
    rawTitle,
    peopleTab,
    petsTab,
    peopleCsv: toCsv(peopleRows),
    petsCsv: toCsv(petsRows),
    tabsFound: sheets,
  };
}

