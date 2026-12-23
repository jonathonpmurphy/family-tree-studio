# Family Tree Studio — Agent & Contributor Guidelines

Every feature addition or architectural change in **Family Tree Studio** must pass the **Zero-Tie Stranger Self-Service & Feature-Release Audit** (also enforced in [.agents/rules/feature-release-audit.md](.agents/rules/feature-release-audit.md), [tests/self-service-audit.test.js](tests/self-service-audit.test.js), [tests/privacy-guard.test.js](tests/privacy-guard.test.js), and `.github/workflows/test.yml`).

## Mandatory Checklist When Adding Features

1. **Zero-Tie Stranger Self-Service Private GitHub Audit**
   - Verify that a complete stranger — someone who does not know the project author and is not in any existing tree — can set up their own private family archive in their own GitHub account and use the new feature across:
     - **Hosted Multi-Tenant App:** Sign in, connect GitHub (`Sign in with GitHub` popup, Device Flow, or pre-filled token popup), create a private repo under their own account/org without `vaultId` slug collisions across unrelated families, maintain strict tenant isolation, and invite Google-only relatives via AES-256-GCM sealed vault tokens.
     - **Static GitHub Pages Fork / Browser-Direct Mode:** Create and stream a private GitHub repository directly in the browser via `src/providers/browser-github-client.js` (`https://api.github.com`) with zero Cloud Run or Firebase setup required.
     - **Self-Hosted Cloud Run:** Run `backend/server.mjs` on any GCP project with zero hardcoded project IDs, project numbers, or personal GitHub usernames.

2. **Neutral Placeholders & Genuine Human Writing**
   - Never place real family names, dates, towns, pets, or personal details in UI copy, placeholders, code comments, docs, or tests.
   - Avoid AI buzzwords and formatting clichés (enforced in `tests/privacy-guard.test.js`, plus hype slogans like `"100% browser-local!"`, `"Zero Cloud Privacy Guarantee"`, excessive em-dashes, or gratuitous exclamation marks).
   - Keep `vaults/shire-demo/` portraits (both people and pets) in a consistent painted storybook watercolor-and-ink style.

3. **Documentation & Standalone Bundle Parity**
   - Update [guide.html](guide.html) (guide sections + searchable `FEATURES` array) and [README.md](README.md) whenever user-facing capabilities change.
   - Rebuild the standalone offline bundle (`npm run bundle`) so `dist/family-tree-studio-offline.html` includes all new ES modules and passes syntax verification.

4. **Required Pre-Release Commands**
   ```bash
   npm run audit:self-service
   npm test
   npm run bundle
   ```
