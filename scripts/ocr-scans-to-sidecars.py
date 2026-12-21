#!/usr/bin/env python3
"""
ocr-scans-to-sidecars.py — Privacy-First Local Batch OCR Pipeline for Historical Newspaper & Census Scans.

Runs 100% locally on your own machine (zero cloud uploads!) to convert folders of historical newspaper
obituaries, marriage notices, and census scans (or pre-OCR'd .txt files) into reviewable Family Tree Studio
sidecar files (`stories/ocr-scans.json` and `patches/ocr-facts.json`) WITHOUT ever modifying `tree.ged`.

Usage:
  # Scan a folder of newspaper JPG/PNG/TIF images using local `tesseract`:
  python3 scripts/ocr-scans-to-sidecars.py --ged ./my-vault/tree.ged --scans-dir ./scans --out ./my-vault

  # Or parse already-OCR'd .txt files (no tesseract required):
  python3 scripts/ocr-scans-to-sidecars.py --ged ./my-vault/tree.ged --text-dir ./ocr-texts --out ./my-vault
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

MONTH_RX = r"(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)"
FULL_DATE_RX = re.compile(
    rf"({MONTH_RX}\.?\s+\d{{1,2}},?\s+(?:1[789]|20)\d{{2}}|\d{{1,2}}\s+{MONTH_RX}\.?\s+(?:1[789]|20)\d{{2}}|(?:1[789]|20)\d{{2}})",
    re.IGNORECASE,
)


def parse_gedcom_people(ged_path: Path):
    people = []
    cur = None
    for raw_line in ged_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw_line.strip()
        m_indi = re.match(r"^0\s+(@I[^@]+@)\s+INDI", line)
        if m_indi:
            if cur:
                people.append(cur)
            cur = {"id": m_indi.group(1), "name": "", "given": "", "surname": "", "birth_year": None}
            continue
        if cur is None:
            continue
        if line.startswith("0 "):
            people.append(cur)
            cur = None
            continue
        if line.startswith("1 NAME ") and not cur["name"]:
            raw_name = line[7:].strip()
            sm = re.search(r"/([^/]+)/", raw_name)
            cur["surname"] = sm.group(1).strip() if sm else ""
            cur["given"] = re.sub(r"/[^/]*/", "", raw_name).strip()
            cur["name"] = f"{cur['given']} {cur['surname']}".strip()
        elif line.startswith("2 DATE ") and cur["birth_year"] is None:
            ym = re.search(r"\b(1[789]\d{2}|20\d{2})\b", line)
            if ym:
                cur["birth_year"] = int(ym.group(1))
    if cur:
        people.append(cur)
    return people


def match_person(filename: str, text: str, people: list):
    hay = f"{filename} {text[:350]}".lower()
    best = None
    best_score = 0
    for p in people:
        if not p["surname"] or not p["given"]:
            continue
        surn = p["surname"].lower()
        first = p["given"].split()[0].lower()
        if len(surn) < 3 or len(first) < 2:
            continue
        if surn not in hay or first not in hay:
            continue
        score = 50
        if p["name"].lower() in hay:
            score += 40
        if surn in filename.lower() and first in filename.lower():
            score += 35
        if p["birth_year"] and str(p["birth_year"]) in text:
            score += 20
        if score > best_score:
            best_score = score
            best = p
    return best if best_score >= 60 else None


def extract_facts_from_text(text: str):
    cleaned = re.sub(r"-\n([a-z])", r"\1", text.replace("\r\n", "\n"))
    cleaned = re.sub(r"[ \t]+", " ", cleaned).strip()
    events = []
    seen = set()

    def add_ev(tag, label, date="", place="", value=""):
        place = re.sub(r"^[\s,;:.–—-]+|[\s,;:.–—-]+$", "", place).strip()[:110]
        k = (tag, date.lower(), place.lower(), value.lower())
        if k not in seen:
            seen.add(k)
            events.append({"tag": tag, "label": label, "date": date, "place": place, "value": value})

    bm = re.search(r"\b(?:born|b\.)\s+(?:on\s+)?([^.;\n]{4,120})", cleaned, re.IGNORECASE)
    if bm:
        seg = bm.group(1)
        dm = FULL_DATE_RX.search(seg)
        pm = re.search(r"\b(?:in|at)\s+([A-Z][^.;\n]{2,80})", seg)
        if dm or pm:
            add_ev("BIRT", "Birth", dm.group(1).strip() if dm else "", pm.group(1) if pm else "")

    dm_seg = re.search(r"\b(?:passed away|died|departed this life)\s+(?:peacefully\s+)?(?:on\s+)?([^.;\n]{4,140})", cleaned, re.IGNORECASE)
    if dm_seg:
        seg = dm_seg.group(1)
        dm = FULL_DATE_RX.search(seg)
        pm = re.search(r"\b(?:in|at)\s+([A-Z][^.;\n]{2,80})", seg)
        if dm or pm:
            add_ev("DEAT", "Death", dm.group(1).strip() if dm else "", pm.group(1) if pm else "")

    bur = re.search(r"\b(?:buried|interred|interment|burial|laid to rest)\s+(?:will be\s+)?(?:in|at)\s+([A-Z][^.;\n]{3,110})", cleaned, re.IGNORECASE)
    if bur:
        add_ev("BURI", "Burial", "", bur.group(1), "Cemetery / Burial")

    mar = re.search(r"\b(?:married|wed|united in marriage)\s+([^.;\n]{4,140})", cleaned, re.IGNORECASE)
    if mar:
        seg = mar.group(1)
        dm = FULL_DATE_RX.search(seg)
        pm = re.search(r"\b(?:in|at)\s+([A-Z][^.;\n]{2,80})", seg)
        if dm or pm:
            add_ev("MARR", "Marriage", dm.group(1).strip() if dm else "", pm.group(1) if pm else "", "Marriage Record")

    mil = re.search(r"\b(?:served in|veteran of|enlisted in)\s+(?:the\s+)?(U\.?S\.?\s*(?:Navy|Army|Air Force|Marine Corps|Marines|Coast Guard)|World War [I12V]+)", cleaned, re.IGNORECASE)
    if mil:
        add_ev("MILT", "Military Service", "", "", mil.group(1).strip())

    doc_type = "obituary" if re.search(r"\b(?:obituary|passed away|funeral|interred|survived by)\b", cleaned, re.IGNORECASE) else "archive_scan"
    first_date = next((e["date"] for e in events if e["date"]), "")
    if not first_date:
        m = FULL_DATE_RX.search(cleaned)
        first_date = m.group(1).strip() if m else ""

    return {"cleaned": cleaned[:2400], "events": events, "doc_type": doc_type, "date": first_date}


def run_tesseract(img_path: Path) -> str:
    proc = subprocess.run(
        ["tesseract", str(img_path), "stdout", "--psm", "3"],
        capture_output=True,
        text=True,
        timeout=45,
    )
    return proc.stdout if proc.returncode == 0 else ""


def main():
    ap = argparse.ArgumentParser(description="Local privacy-first OCR pipeline for Family Tree Studio archival scans")
    ap.add_argument("--ged", required=True, help="Path to master tree.ged")
    ap.add_argument("--scans-dir", help="Folder of newspaper/census image scans (.jpg, .png, .tif, .webp)")
    ap.add_argument("--text-dir", help="Optional folder of already-OCR'd .txt files")
    ap.add_argument("--out", required=True, help="Output vault directory (writes stories/ocr-scans.json & patches/ocr-facts.json)")
    ap.add_argument("--limit", type=int, default=200, help="Max files per batch run")
    args = ap.parse_args()

    if not args.scans_dir and not args.text_dir:
        ap.error("Provide --scans-dir and/or --text-dir")

    people = parse_gedcom_people(Path(args.ged))
    stories_by_pid = {}
    patches_by_pid = {}
    processed = 0
    matched = 0

    def ingest_doc(stem: str, text: str):
        nonlocal processed, matched
        processed += 1
        if len(text.strip()) < 25:
            return
        person = match_person(stem, text, people)
        if not person:
            return
        matched += 1
        pid = person["id"]
        parsed = extract_facts_from_text(text)
        stories_by_pid.setdefault(pid, []).append({
            "id": f"ocr_{re.sub(r'[^a-z0-9]+', '_', stem.lower())[:36]}",
            "title": f"{'Obituary Scan' if parsed['doc_type'] == 'obituary' else 'Archival Scan'}: {stem[:70]}",
            "author": "Local OCR Pipeline",
            "date": parsed["date"],
            "category": "life_story",
            "body": parsed["cleaned"],
        })
        if parsed["events"]:
            patches_by_pid.setdefault(pid, {"events": []})["events"].extend(parsed["events"])

    if args.text_dir:
        for fp in sorted(Path(args.text_dir).rglob("*.txt"))[: args.limit]:
            ingest_doc(fp.stem, fp.read_text(encoding="utf-8", errors="ignore"))

    if args.scans_dir:
        if not shutil.which("tesseract"):
            print("ERROR: `tesseract` CLI not found on PATH. Install via `sudo apt-get install tesseract-ocr` or `brew install tesseract`.", file=sys.stderr)
            sys.exit(2)
        exts = {".jpg", ".jpeg", ".png", ".tif", ".tiff", ".webp"}
        imgs = [p for p in sorted(Path(args.scans_dir).rglob("*")) if p.suffix.lower() in exts and p.stat().st_size > 0][: args.limit]
        for fp in imgs:
            txt = run_tesseract(fp)
            ingest_doc(fp.stem, txt)

    out_dir = Path(args.out)
    (out_dir / "stories").mkdir(parents=True, exist_ok=True)
    (out_dir / "patches").mkdir(parents=True, exist_ok=True)
    stories_path = out_dir / "stories" / "ocr-scans.json"
    patches_path = out_dir / "patches" / "ocr-facts.json"
    stories_path.write_text(json.dumps(stories_by_pid, indent=2) + "\n", encoding="utf-8")
    patches_path.write_text(json.dumps(patches_by_pid, indent=2) + "\n", encoding="utf-8")

    summary = {
        "processed": processed,
        "matched": matched,
        "storiesPeople": len(stories_by_pid),
        "patchesPeople": len(patches_by_pid),
        "storiesFile": str(stories_path),
        "patchesFile": str(patches_path),
    }
    print(json.dumps(summary))


if __name__ == "__main__":
    main()
