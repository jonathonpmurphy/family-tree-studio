/**
 * server.mjs — Google Cloud Run Entrypoint for Family Tree Studio v3 (Web App + Auth/QR/PR Bridge).
 * Zero external npm dependencies (uses Node 22 built-in http, crypto, and fetch).
 */

import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBridgeHandler } from './bridge-app.mjs';
import { createGitHubClient } from './github-client.mjs';
import { createFirestoreStore, createMemoryStore } from './firestore-store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATIC_DIR = path.resolve(__dirname, '..');

const PORT = parseInt(process.env.PORT || '8080', 10);
const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || '';
const DATABASE_ID = process.env.FIRESTORE_DATABASE_ID || 'family-tree-studio-db';
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';

const publicConfig = {
  googleClientId: process.env.GOOGLE_CLIENT_ID || process.env.GOOGLE_OAUTH_CLIENT_ID || '',
  emailNotificationsEnabled: Boolean(process.env.RESEND_API_KEY),
  firebase: process.env.FIREBASE_API_KEY
    ? {
        apiKey: process.env.FIREBASE_API_KEY,
        authDomain: process.env.FIREBASE_AUTH_DOMAIN || `${PROJECT_ID}.firebaseapp.com`,
        projectId: PROJECT_ID,
        appId: process.env.FIREBASE_APP_ID || '',
        firestoreDatabaseId: DATABASE_ID,
      }
    : null,
};

let certCache = { certs: null, expiresAt: 0 };

async function getFirebaseCerts() {
  if (certCache.certs && Date.now() < certCache.expiresAt) return certCache.certs;
  const res = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
  if (!res.ok) throw new Error('Unable to load Firebase signing certificates');
  const maxAgeMatch = (res.headers.get('cache-control') || '').match(/max-age=(\d+)/);
  const ttlSec = maxAgeMatch ? parseInt(maxAgeMatch[1], 10) : 3600;
  certCache = { certs: await res.json(), expiresAt: Date.now() + ttlSec * 1000 };
  return certCache.certs;
}

export async function verifyFirebaseIdToken(idToken, expectedProjectId = PROJECT_ID) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw new Error('Malformed JWT');
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));

  if (header.alg !== 'RS256' || !header.kid) throw new Error('Unsupported JWT algorithm');
  const now = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp < now) throw new Error('Token expired');
  if (payload.iat && payload.iat > now + 300) throw new Error('Token issued in the future');
  if (!payload.sub || typeof payload.sub !== 'string') throw new Error('Missing subject claim');
  if (payload.email_verified !== true) throw new Error('Unverified email address');
  if (expectedProjectId) {
    if (payload.aud !== expectedProjectId) throw new Error('Token audience mismatch');
    if (payload.iss !== `https://securetoken.google.com/${expectedProjectId}`) throw new Error('Token issuer mismatch');
  }

  const certs = await getFirebaseCerts();
  const certPem = certs[header.kid];
  if (!certPem) throw new Error('Unknown signing key ID');

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  if (!verifier.verify(certPem, Buffer.from(sigB64, 'base64url'))) throw new Error('Invalid JWT signature');

  return {
    uid: payload.sub,
    email: String(payload.email || '').toLowerCase(),
    name: payload.name || payload.email?.split('@')[0] || 'Family Member',
    picture: payload.picture || null,
  };
}

const store = PROJECT_ID
  ? createFirestoreStore({ projectId: PROJECT_ID, database: DATABASE_ID })
  : createMemoryStore([]);

const github = createGitHubClient({ token: GITHUB_TOKEN });
const handler = createBridgeHandler({
  store,
  github,
  verifyToken: (tok) => verifyFirebaseIdToken(tok, PROJECT_ID),
  corsOrigin: CORS_ORIGIN,
  staticDir: STATIC_DIR,
  publicConfig,
});

const server = http.createServer(handler);
server.listen(PORT, () => {
  console.log(`Family Tree Studio v3 running on :${PORT} (project=${PROJECT_ID || 'local-memory'}, db=${DATABASE_ID})`);
});
