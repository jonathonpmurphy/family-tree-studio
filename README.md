# Family Tree Studio

A **privacy-first, modular interactive family tree studio, poster builder, and collaborative family archive** for standard `.ged` (GEDCOM 5.5.1 & 7.0) files from Ancestry.com, RootsMagic, Family Tree Maker, MyHeritage, and Gramps.

- **Live Demo (The Shire — LOTR Template):** [`https://family-tree-studio.cloud.run/`](https://family-tree-studio.cloud.run/)
- **Interactive Visual Guide & Searchable Feature Index:** [`https://family-tree-studio.cloud.run/guide.html`](https://family-tree-studio.cloud.run/guide.html) *(also linked inside **Explore → Feature Guide & Search Index**)*
- **Interactive Animated Cursor Walkthrough:** [`https://family-tree-studio.cloud.run/?tour=1`](https://family-tree-studio.cloud.run/?tour=1)

![Pedigree Chart, Preferred Names & Life Story Inspector (Shire Demo)](./docs/screenshots/01-pedigree-inspector.png)

---

## Visual Tour (LOTR Shire Demo — Zero Private Data)

| Radial Fan Chart (`240°` Emerald Heritage) | Doctor-Ready Family Medical History Card |
| :---: | :---: |
| ![Radial Fan Chart](./docs/screenshots/02-fan-chart.png) | ![Family Medical History Card](./docs/screenshots/03-medical-card.png) |

| Animated Trip & Life Journey Replay | Mobile Touch & Pinch-Zoom (`390×844`) |
| :---: | :---: |
| ![Animated Trip Replay](./docs/screenshots/04-trip-replay.png) | <img src="./docs/screenshots/05-mobile-pedigree.png" alt="Mobile Pedigree View" width="240" /> |

---

## Core Features

### Interactive Views & Personalization
- **5 Dynamic Views** (click any person to inspect, double-click to recenter):
  - **Classic Pedigree Chart** with portraits, vector country-of-origin flag emblems, compact `b. · m. · d.` marriage lines, and generation headers
  - **Radial Fan Chart** (`180°` / `240°` / `360°`, up to 8 generations on one framed poster)
  - **Hourglass View** (ancestors left, spouses & descendants right)
  - **Descendant Tree** (forward cascade across generations)
  - **3D Globe Migration Map** (interactive MapLibre GL v5 3D Globe / 2D Flat toggle, Atlas · Satellite · Terrain basemaps, scroll/pinch zoom, spherical great-circle migration arcs, and accurate Natural Earth + U.S. 50-state vector poster exports — with classic Middle-earth parchment preserved for the Shire demo!)
- **Preferred Names & Nicknames (AKA):** Automatically extracts GEDCOM `2 NICK`, Ancestry `1 FACT / 2 TYPE AKA`, and sidecar preferred-name overrides (e.g. *Pippin Took* with `Legal: Peregrin Took` cleanly preserved underneath). Toggle anytime in **Settings / Style** and type-to-search across every modal person picker.
- **6 WCAG 2.1/2.2 AA Accessible Themes + Role-Aware `⚙️ Settings` Hub:** *Heirloom Parchment*, *Shire Woodland*, *Classic Archival*, *Emerald Heritage*, *Midnight Atlas*, and *Crisp Print Ink* (all mathematically verified against WCAG 2.1/2.2 AA/AAA contrast ratios in `tests/accessibility-contrast.test.js`), plus a dedicated categorized `⚙️ Settings` modal with Family Crest & Browser Tab Favicon selectors/uploaders and automatic Role-Based hiding of Admin-only controls for Contributors & Viewers.
- **1-Click Framed Poster Exports:** Infinite-resolution Vector `.SVG`, high-res `.PNG`, and Print / Save PDF.

### Storytelling, Health & Insights
- **Enriched Auto Life Stories, Full-Size Portrait Lightbox & "At Your Age" Photo Mirror:** Click any portrait to inspect it full-size (or add a portrait in 1 click when missing), and see side-by-side **Age-Matched Photo Comparisons** (`±1–2 yrs` under age 18, `±5–10 yrs` for adults) alongside parents' ages at birth, marriage ages, military service, causes of death, and Family Lore.
- **Doctor-Ready Family Medical History Card (`❤️`):** Traverses biological parents, grandparents, and great-grandparents to summarize longevity, causes of death (`2 CAUS`), and recurring hereditary signals — with **Print / Save PDF** and **Copy for Doctor**.
- **Cinematic 3D Trip Replay Flyovers, Multi-Person Story Timeline, Time Machine Scrubber & Heirloom Theater (TV Mode).**
- **Tree Health Auditor, Kinship Finder, Ancestral Origins & DNA Summaries, Veterans Honor Roll, Family Quests & On This Day.**
- **Family Utilities:** vCard `.vcf` contact export, Contacts Birthday Auditor, recurring Birthday & Anniversary `.ics` calendars, Household Mailing CSV, EXIF GPS Photo Importer, and Printable Keepsake Photo Books.

---

## Privacy-First Architecture & Non-Destructive Ancestry.com Sync

Family Tree Studio runs in **two clean modes**:

1. **100% Browser-Local Mode (Default):** Open any `.ged` file and optional companion photos folder directly from disk — parsed purely in local browser memory with zero uploads, plus a 1-click **Mask Living People** privacy switch.
2. **Hermetic Private Family Archive Mode (Optional Cloud Run + Private GitHub Repo):**
   - Your family data lives exclusively in your own **private GitHub repository** — never inside this public codebase.
   - **`tree.ged` stays 100% pure, untouched Ancestry.com / RootsMagic truth.**
   - Every family member contribution (memories, Family Lore, voice keepsakes, portraits, preferred names/nicknames, pets, verified health notes) is stored as an isolated JSON sidecar overlay (`stories/*.json`, `patches/*.json`, `pets/*.json`, `media/portraits/*`) submitted via a background Pull Request.
   - **Admin Verification Gate:** Nothing goes live until an allowlisted Admin clicks **Approve & Merge** in **Apps → Admin Review Queue** (no GitHub account required for contributing relatives!).
   - **Zero-Loss Periodic Re-Sync:** Whenever the family archivist exports a fresh `.ged` from Ancestry.com and updates `tree.ged`, all approved sidecar stories, nicknames, portraits, pets, and medical patches stay 100% intact because Ancestry preserves stable `@I...@` person IDs.
   - **RAM-Only Multi-Tree Federation:** Join personal or extended subtrees strictly in client browser memory with zero cross-repo data leakage.

---

## Quick Start & Testing

```bash
# Run the full automated unit test & privacy-guard suite (Node 22+, zero npm deps)
npm test

# Provision a new private family archive repository from your own .ged + media folder
python3 scripts/provision-vault.py \
  --out ./my-family-archive \
  --ged ./my-tree.ged \
  --media-dir ./my-tree_media \
  --include-docs \
  --vault-id "my-family-archive" \
  --title "My Family Archive" \
  --admins "archivist@example.com"
```

> **Public Repository Privacy Guard:** `tests/privacy-guard.test.js` runs on every test pass to guarantee zero private personal data ever enters this public repository. All documentation, guides, and screenshots use the built-in public **Shire (LOTR)** vault (`./vaults/shire-demo/`).
