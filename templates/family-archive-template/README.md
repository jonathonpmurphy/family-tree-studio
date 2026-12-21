# Private Family Archive Vault

This **private** repository stores a hermetic, version-controlled family genealogy archive designed for **Family Tree Studio**.

## Folder Structure

- `tree.manifest.json` — Vault configuration, configurable **Admin Group**, enabled modules, and theme defaults.
- `tree.ged` — Canonical GEDCOM 5.5.1 / 7.0 baseline (always re-exportable with approved edits folded in).
- `patches/` — Structured per-person fact/event additions & corrections (`@I123@.json`).
- `stories/` — Human-readable Markdown family memories & fun facts (`@I123@/<date>-<slug>.md`).
- `media/` — Portraits, headstones, family photos & documents with metadata sidecars.
- `pets/` — Family pets & companion records (`<pet-id>.json`).
- `works/` — Publications, patents, artworks, career milestones & honors.
- `heirlooms/` — Physical heirlooms & family recipes with provenance chains.
- `dna/` — High-level DNA ethnicity/haplogroup/confirmed-cM summaries only (**never raw SNP files**).
- `trips/` — Structured travel & reunion itineraries for animated Trip Replay.
- `themes/` — Custom family themes & crest packs.

## Hermetic Contribution Workflow

1. Family members submit new stories, portraits, pets, or corrections through **Family Tree Studio**.
2. Every submission opens a branch + **Pull Request** with incremental attributed commits.
3. Members of the **Admin Group** review side-by-side diffs & photo previews and click **Approve & Merge**.
