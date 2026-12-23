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

import { displayName, formatLifespan } from '../core/gedcom-parser.js';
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
  listeners: new Set(),
};

export function getFirebaseAuthState() {
  return {
    configured: Boolean(firebaseState.config?.apiKey),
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
    throw new Error('Firebase Auth is only active on the hosted Cloud Run app (family-tree-studio.cloud.run).');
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
    const wrapped = new Error(err?.message || 'Google Sign-In failed');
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
    throw new Error(`Google Photos Picker session failed (${createRes.status}). Ensure "Google Photos Picker API" is enabled in Cloud Console. ${txt.slice(0, 120)}`);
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

function cleanBirthdaySubjectName(summary) {
  let s = String(summary || '').trim();
  if (!s) return '';
  // Skip generic self-reminders or planning/shopping tasks
  if (/^(happy\s+birthday!?|birthday!?|b-?day!?)$/i.test(s)) return '';
  if (/^(plan|buy|get|order|shop|send|call|pick\s+up|make)\b/i.test(s)) return '';
  // Strip emoji prefixes/suffixes
  s = s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ').trim();
  // Strip trailing ordinal/birthday/party markers ("Clara's 4th Birthday", "Arthur's birthday", "Sam’s Bday", "Ben's Bday Party")
  s = s.replace(/\s*[-–—:]?\s*(?:\d+(?:st|nd|rd|th)\s+)?(?:happy\s+)?(?:birth\s*day|b-?day)\b.*$/i, '').trim();
  // Strip leading "Birthday:" / "Bday -"
  s = s.replace(/^(?:happy\s+)?(?:birth\s*day|b-?day)\s*[-–—:of\s]+/i, '').trim();
  // Strip possessive "'s" / "’s" / trailing "'"
  s = s.replace(/['’]s$/i, '').replace(/s['’]$/i, 's').trim();
  // Strip trailing punctuation
  s = s.replace(/[-–—:,!]+$/, '').trim();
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

/**
 * Parses a single Google Calendar event into a normalized birthday candidate, or null if not a birthday.
 */
export function parseBirthdayEventRecord(ev, calendarMeta = {}, bulkSyncYears = new Set()) {
  if (!ev || ev.status === 'cancelled') return null;
  const summary = String(ev.summary || '').trim();
  const description = String(ev.description || '').trim();
  const isNative = ev.eventType === 'birthday';

  // Skip anniversaries even if Google returned them under eventType=birthday
  if (ev.birthdayProperties?.type && ev.birthdayProperties.type !== 'birthday') return null;
  if (/\banniversary\b/i.test(summary) && !/\bbirthday\b/i.test(summary)) return null;

  const looksLikeBirthday = isNative || /\b(birth\s*day|b-?day)\b|🎂/i.test(summary);
  if (!looksLikeBirthday) return null;

  const name = cleanBirthdaySubjectName(summary);
  if (!name || name.length < 2) return null;

  const ymd = parseIsoYmd(ev.start?.date || ev.start?.dateTime);
  if (!ymd) return null;

  const nowYear = new Date().getFullYear();
  const isPartyOrApprox = !isNative && isPartyOrApproxSummary(summary, description);

  // Determine whether we have a trustworthy birth year
  let verifiedYear = null;
  let yearSource = 'none';

  // 1) Explicit "born YYYY" in title/description
  const bornMatch = `${summary} ${description}`.match(/\bborn\s+(?:in\s+)?(19\d{2}|20\d{2})\b/i);
  if (bornMatch) {
    const yr = parseInt(bornMatch[1], 10);
    if (yr >= 1880 && yr <= nowYear) {
      verifiedYear = yr;
      yearSource = 'explicit';
    }
  }

  // 2) Explicit ordinal age in title ("Clara's 4th Birthday" in 2024 -> born 2020)
  if (!verifiedYear) {
    const ordMatch = summary.match(/\b(\d{1,3})(?:st|nd|rd|th)\s+(?:birth\s*day|b-?day)\b/i);
    if (ordMatch && ymd.year >= 1950 && ymd.year <= nowYear + 1) {
      const age = parseInt(ordMatch[1], 10);
      if (age >= 1 && age <= 115) {
        verifiedYear = ymd.year - age;
        yearSource = 'ordinal';
      }
    }
  }

  // 3) Native Google Calendar birthday master start year (guarded against epoch & bulk-sync years!)
  if (!verifiedYear && isNative) {
    const isPlaceholder = ymd.year === 1900 || ymd.year === 1970 || ymd.year > nowYear;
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
    id: ev.id || `${calendarMeta.id || 'cal'}_${normBdayToken(name)}_${ymd.month}_${ymd.day}`,
    name,
    rawSummary: summary,
    month: ymd.month,
    day: ymd.day,
    year: verifiedYear,
    rawStartYear: ymd.year,
    yearSource,
    displayDate,
    isNativeBirthday: isNative,
    isPartyOrApprox,
    calendarId: calendarMeta.id || 'primary',
    calendarLabel: calendarMeta.summary || (calendarMeta.primary ? 'Primary Calendar' : 'Calendar'),
    isSharedCalendar: Boolean(!calendarMeta.primary && calendarMeta.id && !String(calendarMeta.id).includes('#contacts')),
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
    // Prefer native birthday > exact non-party > verified year
    const score = (x) => (x.isNativeBirthday ? 4 : 0) + (x.year ? 2 : 0) + (x.isPartyOrApprox ? 0 : 1);
    if (score(r) > score(prev)) byKey.set(key, r);
  }
  return Array.from(byKey.values()).sort((a, b) => a.month - b.month || a.day - b.day || a.name.localeCompare(b.name));
}

function scorePersonMatch(calItem, person) {
  const calName = typeof calItem === 'string' ? calItem : calItem?.name;
  const qNorm = normBdayToken(calName);
  const qToks = qNorm.split(' ').filter(Boolean);
  if (qToks.length === 0) return 0;

  // Strip kinship prefixes ("Dad Arthur", "Grandma Nora", "Uncle Rob") for fallback matching
  const stripped = qNorm.replace(/^(dad|mom|grandma|grandpa|grammy|papa|nana|uncle|aunt|cousin)\s+/i, '').trim();
  const sToks = stripped.split(' ').filter(Boolean);

  const candidateNames = [
    person.name,
    person.preferredName,
    ...(person.nicknames || []),
    person.given && person.surname ? `${person.given} ${person.surname}` : '',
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
    const sLast = sToks.length >= 2 ? sToks[sToks.length - 1] : '';
    const cFirst = cToks[0];
    const cLast = cToks.length >= 2 ? cToks[cToks.length - 1] : '';

    // Two-token (First + Last) match against First/Middle + Last (including aliases & 1-edit spelling variants)
    if (qLast && cLast && (qLast === cLast || isNearSpellingMatch(qLast, cLast))) {
      if (qFirst === cFirst || cToks.includes(qFirst)) {
        best = Math.max(best, 94);
      } else if (canonicalGiven(qFirst) === canonicalGiven(cFirst)) {
        best = Math.max(best, 86);
      } else if (isNearSpellingMatch(qFirst, cFirst)) {
        best = Math.max(best, 82);
      } else if (sLast && sFirst && (sFirst === cFirst || canonicalGiven(sFirst) === canonicalGiven(cFirst) || isNearSpellingMatch(sFirst, cFirst))) {
        best = Math.max(best, 78);
      }
    }

    // Single-token exact nickname/given match (only high confidence if surname omitted in calendar, e.g. "Owen's Birthday")
    if (qToks.length === 1 && sToks.length === 1) {
      if (cFirst === qFirst || (person.nicknames || []).some(n => normBdayToken(n) === qFirst)) {
        best = Math.max(best, 52);
      }
    }
  }

  if (best === 0) return 0;
  // Tie-breakers: living relatives and matching birth dates strongly outrank 1800s ancestors with identical names
  if (person.isLiving) best += 14;
  else if (person.birth?.date?.year && person.birth.date.year >= 1920) best += 4;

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
export function matchCalendarBirthdaysToTree(tree, calBirthdays = []) {
  const people = tree?.list || Array.from(tree?.individuals?.values?.() || []);
  const treeSurnames = new Set(
    people.map(p => normBdayToken(p.surname)).filter(s => s && s.length >= 2)
  );

  const missingInTree = [];
  const mismatches = [];
  const alreadyMatched = [];
  const notInTree = [];

  for (const item of calBirthdays) {
    let bestPerson = null;
    let bestScore = 0;
    let secondScore = 0;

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

    // Require strong match (>= 78 for multi-word names, or unique single-name match >= 58)
    const isConfidentMatch = bestPerson && (bestScore >= 78 || (bestScore >= 58 && secondScore < 50));

    if (!isConfidentMatch) {
      const toks = normBdayToken(item.name).split(' ').filter(Boolean);
      const lastTok = toks.length >= 2 ? toks[toks.length - 1] : '';
      notInTree.push({
        ...item,
        likelyFamily: Boolean((lastTok && treeSurnames.has(lastTok)) || item.isSharedCalendar),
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
          treeBirthDisplay: treeDisplay,
        });
      } else {
        const mergedYear = item.year || treeYear || null;
        mismatches.push({
          ...item,
          personId: bestPerson.id,
          personName: displayName(bestPerson, false),
          treeBirthDisplay: treeDisplay,
          proposedDate: formatBirthdayGedcomDate({ day: item.day, month: item.month, year: mergedYear }),
          reason: !mdSame ? 'Different month/day' : `Different year (Tree: ${treeYear}, Calendar: ${item.year})`,
        });
      }
    }
  }

  return {
    totalFound: calBirthdays.length,
    missingInTree,
    mismatches,
    alreadyMatched,
    notInTree,
  };
}

/**
 * Scans the user's primary & shared Google Calendars (read-only) for birthdays and matches
 * them against the active tree.
 */
export async function importBirthdaysFromGoogleCalendar(tree, opts = {}, apiCall = fetchWorkspaceApi) {
  const scopeOpts = { interactive: true, scopes: WORKSPACE_SCOPE_GROUPS.calendar };
  let calendars = [{ id: 'primary', summary: 'Primary Calendar', primary: true, accessRole: 'owner' }];

  try {
    const listData = await apiCall(
      'https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader&maxResults=100',
      { method: 'GET' },
      scopeOpts
    );
    const rawCals = Array.isArray(listData?.items) ? listData.items : [];
    const filtered = rawCals.filter(c => {
      const id = String(c.id || '');
      if (!id) return false;
      if (id.includes('#holiday@') || id.includes('#weeknum@') || id.includes('@import.calendar.google.com')) return false;
      if (opts.calendarIds && Array.isArray(opts.calendarIds) && opts.calendarIds.length > 0) {
        return opts.calendarIds.includes(id);
      }
      return true;
    });
    if (filtered.length > 0) {
      calendars = filtered.slice(0, opts.maxCalendars || 10);
    }
  } catch {
    // Fallback cleanly to primary calendar if calendarList was skipped or unavailable
  }

  const parsedAll = [];
  const scannedCalendars = [];

  for (const cal of calendars) {
    const encCal = encodeURIComponent(cal.id);
    const calEvents = [];
    const seenEventIds = new Set();
    const pushUnique = (items) => {
      for (const ev of items || []) {
        const eid = ev?.id || `${ev?.summary}|${ev?.start?.date || ev?.start?.dateTime}`;
        if (seenEventIds.has(eid)) continue;
        seenEventIds.add(eid);
        calEvents.push(ev);
      }
    };

    // 1) Native Google Calendar birthday master series (primary / owned / contacts birthday calendars)
    if (cal.primary || cal.accessRole === 'owner' || String(cal.id).includes('#contacts')) {
      try {
        const nativeRes = await apiCall(
          `https://www.googleapis.com/calendar/v3/calendars/${encCal}/events?eventTypes=birthday&singleEvents=false&maxResults=250`,
          { method: 'GET' },
          scopeOpts
        );
        pushUnique(nativeRes?.items);
      } catch {
        // Secondary calendars may not support eventTypes=birthday
      }
    }

    // 2) Custom & shared calendar birthday/bday events (non-expanded masters + one-off past reminders)
    for (const q of ['birthday', 'bday']) {
      try {
        const qRes = await apiCall(
          `https://www.googleapis.com/calendar/v3/calendars/${encCal}/events?q=${encodeURIComponent(q)}&singleEvents=false&maxResults=150`,
          { method: 'GET' },
          scopeOpts
        );
        pushUnique(qRes?.items);
      } catch {
        // Ignore individual calendar read errors so other calendars still succeed
      }
    }

    const bulkSyncYears = detectBulkSyncBirthdayYears(calEvents);
    let calCount = 0;
    for (const ev of calEvents) {
      const rec = parseBirthdayEventRecord(ev, cal, bulkSyncYears);
      if (rec) {
        parsedAll.push(rec);
        calCount++;
      }
    }
    scannedCalendars.push({
      id: cal.id,
      summary: cal.summary || (cal.primary ? 'Primary Calendar' : cal.id),
      primary: Boolean(cal.primary),
      birthdayCount: calCount,
    });
  }

  const deduped = dedupeCalendarBirthdays(parsedAll);
  const audit = matchCalendarBirthdaysToTree(tree, deduped);
  return {
    ...audit,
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

