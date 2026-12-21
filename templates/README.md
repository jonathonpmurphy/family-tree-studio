# Family Tree Studio — Spreadsheet Starter Templates

Start a complete, interactive family tree in **Google Sheets, Excel, or Apple Numbers** without needing Ancestry.com or a `.ged` file!

## Files in This Folder
- **[`family-tree-blank-template.csv`](./family-tree-blank-template.csv)** — Clean header row ready to copy into Google Sheets / Excel and fill in.
- **[`family-tree-worked-example.csv`](./family-tree-worked-example.csv)** — Realistic 11-person, 3-generation example showing grandparents, parents, siblings, cousins, nicknames, remarriages, half-siblings, cemeteries, and same-name relatives (Grandpa Arthur `P1` & Grandson Arthur `P11`).

---

## 4 Golden Rules for Relationships

1. **One row = one person** (rows can be in any order—oldest first or youngest first). Only **`Full Name`** is required; leave unknown cells blank!
2. **Parents & Siblings:** On a child's row, type their parents' names in **`Parent 1`** and **`Parent 2`**. Any two people with the same parents automatically link as siblings (or half-siblings if they share one parent).
3. **Spouses & Remarriages:** Type a partner's name in **`Spouse`** (you only have to enter it on one spouse's row, though entering it on both works cleanly too). Separate multiple partners with a semicolon (`Sarah Lin; Elena Morales`) and optionally match dates in **`Marriage Date`** (`14 Aug 1995; 20 Jun 2012`).
4. **Same-name relatives (e.g., Sr. & Jr.):** Put a short code in **`Person ID`** (`P1`, `P2`, …) and reference that code in `Parent 1`, `Parent 2`, or `Spouse`. When names are unique, you can leave `Person ID` completely blank!

---

## Column Reference

| Column | Required? | Example | What It Powers in Family Tree Studio |
| --- | --- | --- | --- |
| `Person ID` | Optional | `P1` | Disambiguates relatives who share the exact same name |
| `Full Name` | **Required** | `Arthur Pendelton` | Primary name on tree cards & search |
| `Nickname` | Optional | `Art` | Preferred / goes-by name shown in quotes & search |
| `Sex` | Optional | `M` / `F` / `X` | Card styling & kinship labels (Uncle/Aunt, etc.) |
| `Birth Date` | Optional | `14 Mar 1938` or `1938` | Age, Time Machine, Family Pulse birthdays |
| `Birth Place` | Optional | `Boston, Massachusetts, USA` | 3D Birthplace Map & Heritage Flags |
| `Death Date` | Optional | `9 Nov 2015` | Leave blank for living relatives! |
| `Death Place` | Optional | `Boston, Massachusetts, USA` | Timeline death milestone |
| `Burial Place` | Optional | `Mount Auburn Cemetery, Cambridge, MA` | 3D **Cemeteries & Burials** map mode |
| `Parent 1` | Optional | `Arthur Pendelton` or `P1` | Links child → parent & groups siblings |
| `Parent 2` | Optional | `Margaret Ellis` or `P2` | Links child → second parent |
| `Spouse` | Optional | `Margaret Ellis` or `Sarah Lin; Elena Morales` | Links couple(s) on tree & hourglass view |
| `Marriage Date` | Optional | `18 Jun 1962` | Wedding anniversaries in Family Pulse |
| `Current City` | Optional | `Denver, Colorado, USA` | 3D **Where Are They Now** map mode |
| `Occupation` | Optional | `Pediatrician` | Biography & Timeline |
| `Notes` | Optional | `US Navy veteran; loved sailing` | Biography notes & fun facts |

---

## How to Import Into Family Tree Studio

1. Select all filled rows (including the header row) in Google Sheets or Excel and press **Copy (`Ctrl+C` / `Cmd+C`)** — or export as `.csv`.
2. In Family Tree Studio, open **Explore → 📊 Import from Spreadsheet** (or **Vaults → 📊 Import from Spreadsheet**).
3. Paste right into the box (or click **📁 Upload .CSV**) and click **🌱 Build Interactive Family Tree** (or **⬇ Download as .GED**).
