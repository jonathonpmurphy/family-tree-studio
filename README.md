# Family Tree Studio

A **privacy-first, modular interactive family tree studio, 3D migration atlas, poster builder, and collaborative family archive** for standard `.ged` (GEDCOM 5.5.1 & 7.0) files from Ancestry.com, RootsMagic, Family Tree Maker, MyHeritage, Gramps — or started from scratch via **Google Sheets / CSV**.

- **Live Demo (The Shire — LOTR Template):** [`https://family-tree-studio.cloud.run/`](https://family-tree-studio.cloud.run/)
- **Interactive Visual Guide & Searchable Feature Index:** [`https://family-tree-studio.cloud.run/guide.html`](https://family-tree-studio.cloud.run/guide.html) *(also inside **Explore → Feature Guide & Search Index**)*
- **Interactive Animated Cursor Walkthrough:** [`https://family-tree-studio.cloud.run/?tour=1`](https://family-tree-studio.cloud.run/?tour=1)
- **Spreadsheet Starter Templates (Blank CSV & 3-Generation Example):** [`./templates/`](./templates/)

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

## Core Features (`v3.21`)

### Interactive Views, Color Lenses, Accessibility & Personalization
- **9 Dynamic Views + Live Generation Stepper & Native Vertical Rotate:**
  - **Classic Pedigree Chart** with portraits, vector country-of-origin flag emblems, compact `b. · m. · d.` marriage lines, inline **`+N sib`** jump pills, generation headers, and **Always-On Kinship Gold Path Glow (`✨ Trace on Tree`)**
  - **Radial Fan Chart** (`180°` / `240°` / `360°`, up to 8 generations) with **upright circular portraits** on Center Locket + Rings 1–4, subtle **outer-rim heritage origin color ticks**, and an optional Center Pet medallion
  - **Hourglass View** (ancestors & descendants centered on any person)
  - **Descendant Tree** (forward cascade across generations with tethered Pet Companion Tiles)
  - **3D Globe Migration Map** (interactive MapLibre GL v5 3D Globe / 2D Flat toggle, Atlas · Satellite · Terrain basemaps, scroll/pinch zoom, **Birthplaces**, **Where Are They Now**, and **🪦 Cemeteries & Burials** pilgrimage mode with Google Maps Directions & Find A Grave links — plus Tolkien's illustrated Middle-earth cartography for the Shire demo!)
  - **4 Additional Views inside `More ▾`:** **⏳ Lifespan Timeline ("Who Was Alive Together")** with golden overlap band & historical milestones, **🎀 Couple's Bowtie Dual Pedigree**, **🏡 Extended Family & Cousins Wall**, and **🖼️ Living Photo Wall ("Faces Across Time")** with live search & `Portraits / Scans / 🐾 Pets / At My Age / 🎙️ Stories` filters
- **Smart Color Lenses:** Recolor Fan, Pedigree, Hourglass, Descendants, Bowtie, Extended Family, and Timeline by **Branch**, **Heritage Origins**, **Research Gaps**, or **Stories & Voices** — complete with an inline WCAG-accessible SVG legend pill.
- **Full Pet Companion Tiles (`🐾`):** Dedicated warm-gold dashed-border pill cards with full circular pet portraits, species/breed, and dotted gold tethers across Pedigree, Descendants, Bowtie, Extended Family, and Timeline (1-tap toggle right on the bottom dock).
- **Natural Vertical Scroll & Auto-Rotate:** Dedicated **Rotate** widget switches between Horizontal (`↔`, default `1–4 gen`) and Vertical (`↕`, auto-switches at `5+ gen` and back to Horizontal at `≤4 gen`) with live `− N gen +` controls on both desktop and mobile.
- **Preferred Names & Nicknames (AKA):** Extracts GEDCOM `2 NICK`, Ancestry `1 FACT / 2 TYPE AKA`, and sidecar preferred-name overrides with full legal names preserved cleanly.
- **6 WCAG 2.1/2.2 AA Accessible Themes + Role-Aware `⚙️ Settings` Hub:** *Heirloom Parchment*, *Shire Woodland*, *Classic Archival*, *Emerald Heritage*, *Midnight Atlas*, and *Crisp Print Ink* (mathematically verified in `tests/accessibility-contrast.test.js`), custom Theme Designer, Family Crest & Browser Tab Favicon uploaders, and automatic Role-Based hiding of Admin controls for Contributors & Viewers.
- **Installable PWA:** Add to your iPhone/Android home screen for native full-screen browsing (public shell cache only; private `/api/` payloads are never persisted in Service Worker cache).

### Full Tree Editing, Multi-Tree Federation & Future-Proof Exports
- **Unified Add, Edit, Link & Merge Person Tools:** Add a Child, Spouse, Parent, Sibling, or Standalone person (`➕ Add`), edit all vitals (`✏️ Edit`), **Link / Unlink existing relatives**, or **Merge Duplicate profiles** without losing any stories, photos, or links.
- **Spreadsheet Quick-Start Importer (`Google Sheets / Excel / CSV`):** Build a complete multi-generation GEDCOM tree in seconds without Ancestry (`Explore → 📊 Import from Spreadsheet`), supporting `Person ID` (for Sr./Jr. disambiguation), `Nickname`, `Burial Place`, `Marriage Date`, and semicolon-separated remarriages.
- **Multi-Tree Federation with Anchor Suggestions & Conflict Resolution:** Join separate family vaults (e.g., mom's tree, partner's tree, or a friends tree) purely in client browser RAM — complete with **automatic anchor match suggestions**, relational bridges (`Same Person`, `Spouse`, `Parent`, `Child`), conflict policies (`Prefer Most Complete`, `Vault A`, `Vault B`, `Keep Both`), and per-field conflict overrides.
- **Start New Tree From Here:** Carve a clean, hermetic subtree starting at any relative (ancestors, descendants, or both) to launch a dedicated new private repository & auto-link it back in your workspace.
- **Safe Ancestry `.ged` Re-Sync & Sidecar Reconciliation:** Upload a fresh Ancestry/RootsMagic `.ged` export anytime to preview additions/updates, auto-remap changed IDs, and keep 100% of GitHub stories, portraits, trips, pets, works, and nicknames intact.
- **Print-Ready Posters, 5×7 Gift Cards & Complete Offline `.zip` Archive:**
  - **24×36 Archival Wall Poster (`.SVG` + scannable QR)**, Vector `.SVG`, High-Res `.PNG`, Print/PDF, and **💌 5×7 Printable Greeting Card Inserts**
  - **🗜️ Complete Offline Heirloom Archive (`.zip`):** Zero-dependency ZIP containing `tree.ged`, `tree.manifest.json`, all JSON sidecars, and a self-contained `offline-viewer.html` that opens decades from now with zero internet.

### Storytelling, Showcase, Media, OCR & Family Pulse
- **Voice Oral History + Live Speech-to-Text Captions & Face-Tagging:** Record real audio oral history clips (`media/audio/*.webm`) with live in-browser speech-to-text transcription and automatic date/place suggestions, tag faces on group photos inside the full-size **Photo Lightbox (`🏷️ Tag Face`)**, answer 1-question memory prompts on quiet profiles, and toggle **🌍 World History** (or Shire Third Age lore) directly on timelines & the Time Machine scrubber.
- **📰 Browser-Local Newspaper & Document Scan OCR + Offline Batch CLI:** Upload historical obituary, marriage, or census scans to read text 100% locally in your browser (extracting birth/death/cemetery/military milestones & surviving relatives), or batch-process entire scan archives offline with [`scripts/ocr-scans-to-sidecars.py`](./scripts/ocr-scans-to-sidecars.py) without modifying `tree.ged`.
- **🎬 Playable Family Showcase:** Filterable gallery of relatives' **Film & TV (IMDb)**, **Stage & Music**, **Publications & Patents** (with stored PDF/image copies), and **Awards**, complete with privacy-enhanced inline YouTube playback (`youtube-nocookie.com`).
- **🎂 Family Pulse ("On This Day" & Upcoming Milestones):** Floating banner & modal surfacing upcoming birthdays, wedding anniversaries, and historical family milestones with 1-click `.ics` export.
- **Always-On Kinship Badge & "At Your Age" Photo Mirror:** Set **"That's Me"** once to see your exact relationship on every profile, glow the path on the tree, and compare age-matched portraits side-by-side (`±1–2 yrs` under 18, `±5–10 yrs` for adults).
- **Doctor-Ready Family Medical History Card (`❤️`), Family Pets (`🐾` + Tree Filter), Cinematic 3D Trip Flyovers, Multi-Person Story Timeline, Tree Health Auditor, Veterans Honor Roll & Family Quests.**
- **Local Importers & Utilities:** `.vcf` vCard & LinkedIn/Resume importers, official **Google Photos Picker API**, Google Workspace Docs/Sheets/Calendar exports, Contacts Birthday Auditor, Household Mailing CSV, EXIF GPS Trip Builder, and Printable Keepsake Photo Books.

---

## Privacy-First Architecture & Hermetic Private Vaults

Family Tree Studio runs in **two clean modes**:

1. **100% Browser-Local Mode (Default):** Open any `.ged` file, `.csv` spreadsheet, and optional companion photos folder directly from disk — parsed purely in local browser memory with zero uploads, plus a 1-click **Mask Living People** switch.
2. **Hermetic Private Family Archive Mode (Optional Cloud Run + Private GitHub Repo):**
   - Your family data lives exclusively in your own **private GitHub repository** — never inside this public codebase.
   - Family edits arrive as incremental commits on a Pull Request branch; **Admins** approve or decline in 1 click inside **Apps → Admin Review Queue** (with automatic `tree.manifest.json` conflict resolution when multiple relatives submit PRs simultaneously, plus an Admin-only **Security & Activity Audit Log**).
   - Optional server-side email alerts (via `RESEND_API_KEY`) notify invited relatives and vault Admins automatically when configured.

---

## Quick Start & Testing

```bash
# Run the full automated unit, security, WCAG contrast & privacy-guard suite (Node 22+, zero npm deps)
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

> **Public Repository Privacy Guard:** `tests/privacy-guard.test.js` runs in CI and on every `npm test` pass to guarantee zero private personal data ever enters this public repository. All documentation, guides, and screenshots use the built-in public **Shire (LOTR)** vault (`./vaults/shire-demo/`).
