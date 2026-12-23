---
trigger: always_on
description: Mandatory Zero-Tie Stranger Self-Service, Neutral Copy, Documentation, and Bundle Audit required whenever adding or modifying features in Family Tree Studio.
---

# Mandatory Feature-Addition & Stranger Self-Service Audit

Whenever you add a new feature, change an integration, or update storage, auth, or UI flows in **Family Tree Studio**, you MUST perform and pass this audit before considering the task done:

## 1. Zero-Tie Stranger Self-Service Audit (Required on Every Feature)
Ask and verify: **"If someone didn't know the original author at all and wasn't invited to any existing tree, can they set up their own private instance in their own GitHub account and use this feature?"**
- **Hosted Multi-Tenant Mode (`backend/bridge-app.mjs` + `backend/firestore-store.mjs`):**
  - Outside users must never hit single-tenant collisions (e.g., two unrelated families choosing the same tree name must auto-disambiguate internal `vaultId`s while keeping clean repository names on their own GitHub accounts).
  - Outside users must never touch the server host's `GITHUB_TOKEN` or gain global `isStudioAppAdmin` privileges (`GET /api/feedback`, `PUT /api/github/oauth-config`), and the platform host must have zero read/write access to an outside user's private vault.
  - Per-vault GitHub credentials must be sealed with AES-256-GCM (`sealSecret` / `unsealSecret`) so invited relatives using only Google Sign-In can view and submit/merge Pull Requests on that family's private repository.
- **Static Fork / Browser-Direct Mode (`src/providers/browser-github-client.js`):**
  - Users running a static fork (GitHub Pages or local files without Cloud Run / Firebase) or declining Google Sign-In must still be able to create/open their own private GitHub repository directly via `https://api.github.com` or use local/offline modes without dead-ends.
- **Zero Hardcoded Project / Owner IDs:**
  - Never hardcode a GCP project ID, project number, Cloud Run hostname, or personal GitHub owner in `src/`, `backend/`, `index.html`, `guide.html`, or `.github/workflows/`. Always derive origins and project config dynamically at runtime.

## 2. Neutral Copy & Natural Human Prose Audit
- **No Personal or Session-Specific Examples:** Never use real family surnames, birthdays, towns, trips, pets, or anecdotes from user conversations in placeholders, comments, templates, docs, or tests. Use neutral fictional placeholders (such as `Eleanor Vance` or the built-in Shire demo).
- **No AI Clichés or Buzzwords:** Write clear, genuine human prose. Avoid robotic hype terms (enforced in `tests/privacy-guard.test.js`), `"100% browser-local!"`, `"Zero Cloud Privacy Guarantee"`, `"RAM-Only · Zero Cross-Vault Leakage"`, gratuitous exclamation marks, and heavy em-dash chains.
- **Consistent Demo Art Style:** Any visual assets added to `vaults/shire-demo/` (people or pets) must match the painted storybook watercolor-and-ink aesthetic on warm cream parchment rather than flat cartoon SVGs.

## 3. Documentation & Offline Bundle Sync
- Keep [guide.html](guide.html) (both the narrative guide sections and the searchable `FEATURES` index), [README.md](README.md), and `templates/` up to date with every user-facing feature change.
- Keep service worker / asset cache-busters (`sw.js` and `index.html`) in sync when shipping releases.

## 4. Mandatory Deterministic Verification Gate (Enforced by Git & Agent Hooks)
Both Git hooks (`scripts/git-hooks/pre-commit`, `scripts/git-hooks/pre-push`) and Antigravity workspace hooks (`.agents/hooks.json`) deterministically enforce the full release gate before any `git push` or Cloud Run deployment (`--no-verify` is blocked):

```bash
npm run verify:gate
```

(`verify:gate` runs `scripts/verify-release-integrity.mjs`, `npm run audit:self-service`, `npm test`, and `npm run bundle`, caching the passing result against the exact SHA-256 workspace fingerprint.)
