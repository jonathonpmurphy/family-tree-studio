# Private Family Archive

This private repository stores a version-controlled family genealogy archive managed with **Family Tree Studio**.

## Folder Structure

- `tree.manifest.json` — Archive configuration, admin group, enabled modules, and theme defaults.
- `tree.ged` — Baseline GEDCOM 5.5.1 / 7.0 tree file (re-exportable anytime with approved edits folded in).
- `patches/` — Per-person fact, nickname, and event additions (`@I123@.json`).
- `stories/` — Family memories, oral history captions, and notes.
- `media/` — Portraits, scans, voice clips, and documents.
- `pets/` — Family pets and companion records.
- `works/` — Publications, patents, artworks, career milestones, and awards.
- `heirlooms/` — Family heirlooms and recipes with provenance notes.
- `dna/` — High-level heritage and haplogroup summaries (never raw SNP files).
- `trips/` — Saved travel and migration itineraries for Animated Trip Replay.

## Contribution Workflow

1. Family members submit stories, portraits, pets, or updates through **Family Tree Studio**.
2. Submissions open a branch and **Pull Request** with individual attributed commits (or merge directly when published by a Vault Admin).
3. Vault Admins can review side-by-side diffs and photo previews in **Apps → Admin Review Queue** or directly on GitHub.
