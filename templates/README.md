# Family Tree Studio — Spreadsheet Starter Templates

Start an interactive family tree in **Google Sheets, Excel, or Apple Numbers** without needing Ancestry.com or an existing `.ged` file.

## Files in This Folder
- **[`family-tree-blank-template.csv`](./family-tree-blank-template.csv)** — Header row for the **People** sheet, ready to open in Google Sheets, Excel, or Numbers.
- **[`family-pets-blank-template.csv`](./family-pets-blank-template.csv)** — Optional second sheet for **Family Pets** (`Pet Name, Species / Breed, Owner(s) in Tree, Years / Born, Notes / Favorite Story`).
- **[`family-tree-worked-example.csv`](./family-tree-worked-example.csv)** — 11-person, 3-generation worked example showing grandparents, parents, siblings, cousins, nicknames, remarriages, half-siblings, cemeteries, and same-name relatives (Arthur `P1` and grandson Arthur `P11`).
- **[`family-archive-template/`](./family-archive-template/)** — Minimal folder layout (`tree.manifest.json` + `tree.ged`) for a Git-backed private family archive.

---

## Four Rules for Relationships

1. **One row = one person** (rows can be in any order). Only **`Full Name`** is required; leave unknown cells blank.
2. **Parents & Siblings:** On a child's row, enter their parents' names in **`Parent 1`** and **`Parent 2`**. People sharing parents link automatically as siblings (or half-siblings when sharing one parent).
3. **Spouses & Remarriages:** Enter a partner's name in **`Spouse`** (entering it on one spouse's row is enough, and entering it on both also works). Separate multiple partners with a semicolon (`Sarah Lin; Elena Morales`) and optionally list matching dates in **`Marriage Date`** (`14 Aug 1995; 20 Jun 2012`).
4. **Same-name relatives (such as Sr. and Jr.):** Put a short code in **`Person ID`** (`P1`, `P2`, …) and reference that code in `Parent 1`, `Parent 2`, or `Spouse`. When names are distinct, leave `Person ID` blank.

---

## People Sheet Columns

| Column | Required? | Example | What It Powers in Family Tree Studio |
| --- | --- | --- | --- |
| `Person ID` | Optional | `P1` | Disambiguates relatives who share the same name |
| `Full Name` | **Required** | `Arthur Pendelton` | Primary name on tree cards and search |
| `Nickname` | Optional | `Art` | Preferred / goes-by name shown on cards and search |
| `Sex` | Optional | `M` / `F` / `X` | Card styling and kinship labels (Uncle/Aunt, etc.) |
| `Birth Date` | Optional | `14 Mar 1938` or `1938` | Age, Time Machine, Family Pulse birthdays |
| `Birth Place` | Optional | `Boston, Massachusetts, USA` | 3D Birthplace Map and Heritage Flags |
| `Death Date` | Optional | `9 Nov 2015` | Leave blank for living relatives |
| `Death Place` | Optional | `Boston, Massachusetts, USA` | Timeline death milestone |
| `Burial Place` | Optional | `Mount Auburn Cemetery, Cambridge, MA` | 3D **Cemeteries & Burials** map mode |
| `Parent 1` | Optional | `Arthur Pendelton` or `P1` | Links child to parent and groups siblings |
| `Parent 2` | Optional | `Margaret Ellis` or `P2` | Links child to second parent |
| `Spouse` | Optional | `Margaret Ellis` or `Sarah Lin; Elena Morales` | Links couple(s) on tree and hourglass view |
| `Marriage Date` | Optional | `18 Jun 1962` | Wedding anniversaries in Family Pulse |
| `Current City` | Optional | `Chicago, Illinois, USA` | 3D **Where Are They Now** map mode |
| `Occupation` | Optional | `Pediatrician` | Biography and Timeline |
| `Notes` | Optional | `US Navy veteran; loved sailing` | Biography notes and stories |

## Optional Family Pets Sheet Columns

If you keep pets on a second tab in Google Sheets or Excel (or export a second `.csv`), include these columns:

| Column | Required? | Example | What It Powers |
| --- | --- | --- | --- |
| `Pet Name` | **Required** | `Biscuit` | Pet Companion Tile title and search |
| `Species / Breed` | Optional | `Dog · Terrier Mix` | Subtitle and species icon on pet tiles |
| `Owner(s) in Tree` | Optional | `Elena Morales; Marcus Alvarez` | Tethers the pet tile to one or more people (separate multiple owners with `;`) |
| `Years / Born` | Optional | `2019 – Present` | Lifespan shown in the pet card and timeline |
| `Notes / Favorite Story` | Optional | `Loves fetching tennis balls in the park` | Story shown on the owner's profile card |

---

## Importing Into Family Tree Studio

1. Click **`+ New / Open Tree`** in the top bar and select the **Spreadsheet** tab.
2. Choose any of the three import paths:
   - **Google Sheets link:** Paste your sheet URL and click **Fetch Sheet** (reads both your People tab and an optional Family Pets tab automatically).
   - **Excel workbook (`.xlsx`):** Click **Upload .xlsx or People .csv** to import multi-tab `.xlsx` workbooks (People + Pets tabs) in one step.
   - **CSV files:** Upload your People `.csv`, and optionally click **`+ Add Pets .csv`** to attach your Pets `.csv` (or drop a Pets `.csv` onto an already-open tree anytime).
3. Pick where to save your tree (**Cloud Archive**, **GitHub Repo**, or **This Browser**) and create your archive.
