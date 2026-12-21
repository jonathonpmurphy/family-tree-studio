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

export const SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/calendar.events.readonly',
];

const DEFAULT_EXPIRY_S = 3599;
const EXPIRY_BUFFER_S = 300;
const AUTH_TIMEOUT_MS = 60_000;
const CLIENT_ID_STORAGE_KEY = 'fts_google_public_client_id_v1'; // Public OAuth Client ID only (never tokens or secrets!)

let tokenClient = null;
let inFlightRequest = null;
let authInitialized = false;
let activeClientId = '';
// In-memory only: NEVER localStorage, sessionStorage, or IndexedDB.
let cachedAccessToken = null;
let tokenExpiryTime = null;
let pendingResolve = null;
let pendingReject = null;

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

/* ---------- Client-Side GSI Token Manager ---------- */

export function getSavedGoogleClientId() {
  if (activeClientId) return activeClientId;
  try {
    return (typeof localStorage !== 'undefined' && localStorage.getItem(CLIENT_ID_STORAGE_KEY)) || '';
  } catch {
    return '';
  }
}

export function setGoogleClientId(clientId) {
  const cleaned = String(clientId || '').trim();
  if (cleaned !== activeClientId) {
    activeClientId = cleaned;
    authInitialized = false;
    tokenClient = null;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      if (cleaned) localStorage.setItem(CLIENT_ID_STORAGE_KEY, cleaned);
      else localStorage.removeItem(CLIENT_ID_STORAGE_KEY);
    }
  } catch {}
}

export function setAccessToken(token, expiresInSeconds = DEFAULT_EXPIRY_S) {
  cachedAccessToken = token || null;
  tokenExpiryTime = token ? Date.now() + (expiresInSeconds - EXPIRY_BUFFER_S) * 1000 : null;
}

export function hasValidAccessToken() {
  return Boolean(cachedAccessToken && tokenExpiryTime && Date.now() < tokenExpiryTime);
}

export function clearAccessToken() {
  cachedAccessToken = null;
  tokenExpiryTime = null;
  const reject = pendingReject;
  pendingResolve = null;
  pendingReject = null;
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
    callback: (res) => {
      const resolve = pendingResolve;
      const reject = pendingReject;
      pendingResolve = null;
      pendingReject = null;
      if (res.error) return reject?.(new Error(res.error_description || res.error));
      if (!res.access_token) return reject?.(new Error('No access_token returned by Google Identity Services.'));
      setAccessToken(res.access_token, res.expires_in || DEFAULT_EXPIRY_S);
      resolve?.(res.access_token);
    },
    error_callback: (err) => {
      const reject = pendingReject;
      pendingResolve = null;
      pendingReject = null;
      reject?.(new Error(err?.message || err?.type || 'popup_closed_or_blocked'));
    },
  });
  authInitialized = true;
  return true;
}

export async function getAccessToken(options = { interactive: true }) {
  if (hasValidAccessToken() && cachedAccessToken) return cachedAccessToken;
  if (!options.interactive) throw new Error('Not authenticated');
  if (!authInitialized) initGoogleAuth(options.clientId || getSavedGoogleClientId());
  if (!tokenClient) {
    throw new Error('Google Workspace Client ID not configured yet. Enter your Web OAuth Client ID (ending in .apps.googleusercontent.com) below.');
  }
  if (inFlightRequest) return inFlightRequest;

  const client = tokenClient;
  inFlightRequest = new Promise((resolve, reject) => {
    const tid = setTimeout(() => {
      if (!pendingReject) return;
      pendingResolve = null;
      pendingReject = null;
      inFlightRequest = null;
      reject(new Error('timeout: Google authorization popup timed out.'));
    }, AUTH_TIMEOUT_MS);

    pendingResolve = (t) => { clearTimeout(tid); inFlightRequest = null; resolve(t); };
    pendingReject = (e) => { clearTimeout(tid); inFlightRequest = null; reject(e); };
    try {
      client.requestAccessToken(options.prompt !== undefined ? { prompt: options.prompt } : {});
    } catch (err) {
      clearTimeout(tid);
      pendingResolve = null;
      pendingReject = null;
      inFlightRequest = null;
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
  return inFlightRequest;
}

export async function fetchWorkspaceApi(url, init = {}, options = { interactive: true }) {
  const token = await getAccessToken({ interactive: options.interactive !== false });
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
    if (data.googleClientId && !getSavedGoogleClientId()) {
      setGoogleClientId(data.googleClientId);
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
  const created = await apiCall('https://docs.googleapis.com/v1/documents', {
    method: 'POST',
    body: JSON.stringify({ title: payload.title }),
  });
  const docId = created.documentId;
  await apiCall(`https://docs.googleapis.com/v1/documents/${encodeURIComponent(docId)}:batchUpdate`, {
    method: 'POST',
    body: JSON.stringify({
      requests: [{ insertText: { location: { index: 1 }, text: payload.text } }],
    }),
  });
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
  const created = await apiCall('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    body: JSON.stringify({ properties: { title } }),
  });
  const sheetId = created.spreadsheetId;
  // Never hardcode 'Sheet1' — resolve actual first tab title dynamically!
  const firstTab = created.sheets?.[0]?.properties?.title;
  const range = firstTab ? `'${firstTab.replace(/'/g, "''")}'!A1` : 'A1';

  await apiCall(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({ range, majorDimension: 'ROWS', values: rows }),
    }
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

  const data = await apiCall(url, { method: 'GET' });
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
  const token = await getAccessToken({ interactive: true });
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
