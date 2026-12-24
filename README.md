# Family Tree Studio

An interactive family tree viewer, 3D migration map, poster builder, and private family archive for standard `.ged` (GEDCOM 5.5.1 & 7.0) files from Ancestry.com, RootsMagic, Family Tree Maker, MyHeritage, and Gramps, or started from a **Google Sheet, Excel `.xlsx`, or `.csv`**.

- **Live Demo (The Shire — Read-Only LOTR Demo):** [`https://family-tree-studio.cloud.run/`](https://family-tree-studio.cloud.run/)
- **Visual Guide & Searchable Feature Index:** [`https://family-tree-studio.cloud.run/guide.html`](https://family-tree-studio.cloud.run/guide.html) *(also reachable via the **Docs** button in the top bar)*
- **Guided Walkthrough:** [`https://family-tree-studio.cloud.run/?tour=1`](https://family-tree-studio.cloud.run/?tour=1)
- **Spreadsheet Starter Templates (People CSV, Family Pets CSV & Worked Example):** [`./templates/`](./templates/)

![Pedigree Chart, Preferred Names & Life Story Inspector (Shire Demo)](./docs/screenshots/01-pedigree-inspector.png)

---

## Visual Tour (Shire Demo — No Personal Data)

| Radial Fan Chart (`240°` Emerald Heritage) | Printable Family Medical History Card |
| :---: | :---: |
| ![Radial Fan Chart](./docs/screenshots/02-fan-chart.png) | ![Family Medical History Card](./docs/screenshots/03-medical-card.png) |

| Animated Trip & Life Journey Replay | Mobile Touch & Pinch-Zoom (`390×844`) |
| :---: | :---: |
| ![Animated Trip Replay](./docs/screenshots/04-trip-replay.png) | <img src="./docs/screenshots/05-mobile-pedigree.png" alt="Mobile Pedigree View" width="240" /> |

---

## Core Features (`v3.28`)

### Starting, Importing & Hosting Family Trees
- **Unified `+ New / Open Tree` Dialog:** Every entry point across the top bar, demo banner, Explore menu, Tree Switcher, and Person Inspector opens one consistent dialog supporting:
  - **Multi-Tab Spreadsheets (`.xlsx`, People + Pets `.csv`, or Google Sheets URL):** Import a People sheet alongside an optional **Family Pets** tab in one step, or attach a second Pets `.csv` onto an already-open tree anytime.
  - **Blank Tree Starter:** Start with a single person and add parents, spouses, children, and pets directly on the canvas.
  - **Standard GEDCOM (`.ged`):** Open GEDCOM 5.5.1 and 7.0 exports plus companion photo folders (`<TreeName>_media/`).
  - **Branch From Loaded Tree:** Carve out an independent subtree (ancestors, descendants, own lineage, or entire tree) without carrying over unrelated branches.
- **Three Storage Options:**
  - **This Browser:** Cached locally in IndexedDB with accidental Back-button navigation protection so imported trees stay open across refreshes.
  - **Cloud Archive:** Invite-only Firestore archive tied to Google Sign-In so you can invite co-admins, contributors, and viewers by email.
  - **Private GitHub Repository:** Sign in with GitHub (OAuth popup, Device Flow, or pre-filled repository token) to create a private repository in your own GitHub account (`owner/repo`) and commit `tree.ged`, `tree.manifest.json`, and JSON sidecars automatically.
- **Read-Only, Auto-Hiding Shire Demo:** The public Lord of the Rings demo never accepts edits or settings writes, and hides itself automatically as soon as you open or create a real family tree (you can show or hide it anytime from the tree switcher).

### Interactive Views, Color Lenses & Accessibility
- **9 Views + Live Generation Stepper & Vertical Rotate:**
  - **Pedigree Chart** with circular portraits, vector country-of-origin flags, `b. · m. · d.` life summaries, `+N sib` jump pills, and kinship path highlighting (`✨ Trace on Tree`)
  - **Radial Fan Chart** (`180°` / `240°` / `360°`, up to 8 generations) with upright portraits on the center locket and rings 1–4, plus outer-rim origin markers
  - **Hourglass View** (ancestors and descendants centered on any person)
  - **Descendant Tree** (forward cascade across generations with tethered Pet Companion Tiles)
  - **3D Globe Migration Map & Interactive Middle-earth Atlas** (MapLibre GL v5 3D Globe / 2D Flat toggle, Atlas · Satellite · Terrain basemaps, **Birthplaces**, **Where Are They Now**, and **🪦 Cemeteries & Burials** mode with Google Maps Directions & Find A Grave links; plus hand-inked Middle-earth cartography on the Shire demo with **The Shire & Four Farthings**, **Wilderland & Erebor**, and **Rohan, Gondor & Mordor** region zooms, family migration arcs, and canonical quest route overlays)
  - **4 Additional Views under `More ▾`:** **⏳ Lifespan Timeline**, **🎀 Couple's Bowtie**, **🏡 Extended Family & Cousins**, and **🖼️ Living Photo Wall** (`All / Portraits / Scans / 🐾 Pets / At My Age / 🎙️ Stories`)
- **Color Lenses:** Recolor charts by **Branch**, **Heritage Origins**, **Research Gaps**, or **Stories & Voices** with a multi-row SVG legend that stays legible on phones and desktops.
- **Pet Companion Tiles (`🐾`):** Dedicated dashed-gold cards with circular pet portraits, species/breed, and tethers across Pedigree, Descendants, Bowtie, Extended Family, and Timeline.
- **Step-Children & Blended Families:** Spouses' children and their descendant branches appear seamlessly in Descendants, Hourglass, Couple's Bowtie, and Extended Family & Cousins views connected directly from their parent card with a subtle dashed line (plus clickable step-parent, step-child, half-sibling, and step-sibling links and kinship badges in the Person Inspector, toggleable in Style & Settings).
- **6 WCAG 2.1/2.2 AA Accessible Themes:** *Heirloom Parchment*, *Shire Woodland*, *Classic Archival*, *Emerald Heritage*, *Midnight Atlas*, and *Crisp Print Ink* (verified in `tests/accessibility-contrast.test.js`), plus custom crests, browser tab favicons, and an installable PWA shell.

### Combining Trees, Non-Destructive Sync & Archival Exports
- **Combine Family Trees in Browser Memory:** Stitch two or more family archives together (for example, your side and a partner's side) with suggested person matches, automatic deduplication of shared nuclear-family spouses, children, and pets, and per-field conflict rules.
- **Safe Ancestry `.ged` Re-Sync:** Diff a fresh Ancestry or RootsMagic `.ged` export against your active tree, remap changed IDs, and preserve all portraits, stories, pets, trips, works, and preferred names stored in JSON sidecars.
- **Posters, Greeting Cards & Offline `.zip` Backup:** Export **24×36 Archival Wall Posters** with scannable QR codes, **5×7 Greeting Card Inserts**, vector `.svg`, high-resolution `.png`, or a self-contained **Offline `.zip` Archive** (`tree.ged`, `tree.manifest.json`, sidecars, and standalone `offline-viewer.html`).

### Stories, Trips, Contacts, Calendars & Feedback
- **Animated Trip Replays with Route Vehicles, Keystone Photos & Mobile Theater:** Watch vehicles travel smoothly along great-circle or waypoint arcs with large framed stop and en-route photo postcards, an optional featured **Keystone Photo** centerpiece for the journey, smart photo mixing (**🔀 Mix Photos**) that prioritizes pictures featuring the signed-in user and active family tree while rotating people across stops, configurable photo pause duration (`Off` to `3s`), adjustable photo density and per-stop picture limits (`1`, `2`, `3`, or `All`), and automatic multi-home convergence flights built from tagged family travelers' recorded hometowns (plus painted watercolor quest scenes and Council of Elrond convergence on the Shire demo). On phones, journeys default to a flat, edge-safe mobile theater map (with optional `🌐 3D` globe toggle), playback and stop scrubbing docked right below the map, a collapsible options drawer, scroll-safe map gestures, a two-column landscape split view, and swipe navigation across stop cards and full-screen photos.
- **Google Calendar Birthday Scanner & Calendar Chooser:** Scans your selected Google Calendars (read-only) across the full year, lets you pick which calendars to include, excludes other people's shared email calendars by default, strips bulk-sync placeholder years, and resolves kinship titles like `"Mom's Birthday"` or `"Pap's Birthday"` using your position in the tree.
- **macOS Apple Contacts (`.abbu`), `.vcf` & Google Contacts Importer/Auditor:** Drag and drop a macOS `.abbu` Contacts Archive (or `.abbu.zip`, `.vcf`, or Google `.csv`) directly into your browser to parse SQLite/plist records (including yearless birthdays) and audit or stage missing family birthdays and addresses.
- **Voice Oral History, Newspaper OCR, Family Showcase & Medical History Card:** Record voice memories with live captions, read text from historical obituary or census scans locally (or batch-process folders with [`scripts/ocr-scans-to-sidecars.py`](./scripts/ocr-scans-to-sidecars.py)), browse IMDb/YouTube/publication credits in **Family Showcase**, and print a **Family Medical History Card (`❤️`)**.
- **Repo-Backed Visual Feedback & Triage:** Built-in screenshot and annotation feedback (`💬` or `Shift+F`) commits structured reports and screenshots to the private family archive repository (when viewing a private tree) or to the public app triage branch and issue tracker (when reporting general Studio feedback).

---

## Set Up Your Own Private Instance in Your Own GitHub

Anyone can use Family Tree Studio for their own private family tree in their own GitHub account — with no connection to any existing tree or user:

1. **Instant Private GitHub Repo from the Web App (No Server Setup Required):**
   - Open the app, click **`+ New / Open Tree`**, import your spreadsheet or `.ged` (or start blank), and select **`GitHub Repo`**.
   - Click **`Sign in with GitHub`** to create a private repository (`github.com/<your-username>/<your-family-archive>`) and commit `tree.ged`, `tree.manifest.json`, and sidecars automatically.
   - Sign in with Google first if you want to invite relatives by Gmail address so they can view and contribute without needing GitHub accounts (your per-vault GitHub token is sealed with AES-256-GCM and isolated strictly to your vault), or choose **Browser-Direct Mode** to talk straight to `api.github.com` from your browser with no Google Sign-In.
2. **Fork to Your Own GitHub Pages (Static Self-Hosted Instance):**
   - Fork this repository on GitHub and enable **GitHub Pages** (`.github/workflows/pages.yml` deploys automatically on push to `main`).
   - Open `https://<your-username>.github.io/family-tree-studio/`, click **`+ New / Open Tree` → `GitHub Repo`**, connect GitHub directly in your browser, and create or open your separate **private** family data repository (`github.com/<your-username>/<your-private-archive>`).
3. **Deploy Your Own Independent Cloud Run + Firebase Backend (Full Multi-User Self-Hosting):**
   - Deploy [`backend/server.mjs`](./backend/server.mjs) to your own Google Cloud Run project with `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, and optional `GITHUB_OAUTH_CLIENT_ID` / `GITHUB_OAUTH_CLIENT_SECRET` (or configure your GitHub OAuth App directly in the Admin UI).

---

## Quick Start, Audits & Testing

```bash
# Run the full unit, security, WCAG contrast, privacy-guard & stranger self-service audit suite (Node 22+)
npm test

# Run the standalone Zero-Tie Stranger Self-Service & Privacy Audit
npm run audit:self-service

# Run the Deep Auth-Media & Archive Integrity Audit (pass any local archive folder path to audit a private vault too)
npm run audit:deep

# Build the standalone single-file offline HTML bundle (dist/family-tree-studio-offline.html)
npm run bundle

# Provision a private family archive folder locally from a .ged + media directory
python3 scripts/provision-vault.py \
  --out ./my-family-archive \
  --ged ./my-tree.ged \
  --media-dir ./my-tree_media \
  --include-docs \
  --vault-id "my-family-archive" \
  --title "My Family Archive" \
  --admins "archivist@example.com"
```

> **Automated Privacy & Self-Service Guards:** [`tests/privacy-guard.test.js`](./tests/privacy-guard.test.js) and [`tests/self-service-audit.test.js`](./tests/self-service-audit.test.js) run on every `npm test` and CI check to guarantee zero personal data or hardcoded project IDs enter this public repository and that any outside user can provision their own isolated private GitHub archive end-to-end.
