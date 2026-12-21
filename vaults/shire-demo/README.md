# The Shire — Baggins, Took & Brandybuck Archive (Public Reference Vault)

This directory is a **canonical, file-backed Family Tree Studio vault** structured 1-to-1 with [`templates/family-archive-template/`](../../templates/family-archive-template/) and any private family archive repository.

Family Tree Studio loads this demo at runtime through the **exact same manifest-driven vault loader** (`src/providers/vault-loader.js`) used for private and remote family vaults:

- `tree.manifest.json` — Vault metadata, configurable admin group, enabled modules, and file index
- `tree.ged` — Standards-compliant GEDCOM 5.5.1 genealogy baseline
- `patches/` — Incremental event & record additions
- `stories/` — Family memories and narrative stories
- `pets/` — Household companion animals linked to owners
- `works/` — Books, memoirs, patents, and publications
- `heirlooms/` — Family heirlooms and provenance chains
- `dna/` — Optional ethnicity/heritage summaries (never raw SNP files)
- `relations/` — Companions, mentors, and non-biological relationships
- `trips/` — Animated trip & travel replay definitions (`bilbo-there-and-back-again.json`)
- `media/portraits/` — Portrait thumbnails (`I1.jpg`, `I2.jpg`, `I3.jpg`, `I12.jpg`, `I21.jpg`, `I37.jpg`)

> Want your own private family archive with this exact structure? Copy `templates/family-archive-template/` or run `scripts/provision-vault.py` against your `.ged` export into a **private** GitHub repository.
