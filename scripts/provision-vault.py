#!/usr/bin/env python3
"""
provision-vault.py — Scaffold or update a private Family Tree Studio archive repository
from any .ged file and optional companion media directory (e.g. RootsMagic TreeShare
`<TreeName>_media/`, Family Tree Maker media folder, or a folder of named family photos).

Features:
  - Copies reusable archive template (preserving existing vault sidecars on updates).
  - Writes tree.manifest.json with configurable admins, enabled modules, and media maps.
  - With `--media-dir`, matches local photos & scans via the same 5-tier matcher as the
    in-browser studio:
      Tier 1: Exact basename match on GEDCOM OBJE FILE (Windows & macOS paths)
      Tier 2: Extension-agnostic normalized stem match (handles .j2k -> .jpg, etc.)
      Tier 3: Ancestry / RootsMagic `_OID` UUID match
      Tier 4: Normalized OBJE `TITL` stem match
      Tier 5: Direct person name or GEDCOM ID filename fallback
  - Resizes & center-crops primary portraits to `media/portraits/<clean_id>.jpg` (using
    Pillow with EXIF orientation correction if installed; safe file-copy fallback otherwise).
  - With `--include-docs`, also exports matched extra photos & document scans into
    `media/gallery/` and writes `media/gallery-index.json` registered in `files.gallery`.
"""

import argparse
import datetime
import json
import os
import re
import shutil
import urllib.parse

try:
    from PIL import Image, ImageOps
    HAS_PIL = True
except Exception:
    HAS_PIL = False

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
TEMPLATE_DIR = os.path.join(os.path.dirname(SCRIPT_DIR), "templates", "family-archive-template")
SIDECAR_DIRS = ["patches", "stories", "media", "pets", "works", "heirlooms", "dna", "trips", "themes", "relations"]

SUPPORTED_MEDIA_EXTS = {
    ".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".jfif", ".avif", ".tif", ".tiff", ".j2k", ".jp2"
}
UUID_RE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.IGNORECASE)
DOCUMENT_HINT_RE = re.compile(
    r"\b(census|certificate|death\s*cert|birth\s*cert|marriage\s*cert|draft|registration|"
    r"index|manifest|record|newspaper|clipping|obituary|headstone|gravestone|grave|"
    r"tombstone|deed|will|probate|social\s*security|ssdi|directory|passenger\s*list|"
    r"baptism|license|application)\b",
    re.IGNORECASE,
)


def extract_basename(path_str: str) -> str:
    s = (path_str or "").strip()
    if not s:
        return ""
    s = s.split("?")[0].split("#")[0]
    parts = [p for p in re.split(r"[\\/]+", s) if p]
    raw = parts[-1] if parts else ""
    try:
        return urllib.parse.unquote(raw).strip()
    except Exception:
        return raw.strip()


def normalize_stem(name_or_path: str) -> str:
    base = extract_basename(name_or_path) or (name_or_path or "").strip()
    no_ext = re.sub(r"\.[a-z0-9]{1,5}$", "", base, flags=re.IGNORECASE)
    cleaned = re.sub(r"['’\"`]", "", no_ext.lower())
    cleaned = re.sub(r"[^a-z0-9]+", " ", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def clean_slug(text: str, fallback: str = "item") -> str:
    s = re.sub(r"[^a-zA-Z0-9_-]+", "_", (text or "").strip()).strip("_")
    return s[:64] if s else fallback


def is_likely_document_scan(media_obj: dict, filename: str = "") -> bool:
    mtype = str(media_obj.get("mtype") or "").lower()
    form = str(media_obj.get("form") or "").lower()
    if form == "pdf" or mtype in ("document", "record"):
        return True
    combined = " ".join([
        str(media_obj.get("title") or ""),
        str(media_obj.get("description") or ""),
        extract_basename(str(media_obj.get("file") or "")),
        str(filename or ""),
    ])
    return bool(DOCUMENT_HINT_RE.search(combined))


def parse_gedcom_for_vault(ged_path: str) -> dict:
    """
    Lightweight GEDCOM 5.5.1/7.0 parser capturing individuals, families, treeName,
    0-level OBJE records, inline 1 OBJE records, event-level 2 OBJE records,
    FILE+CONC paths, TITL, _OID, _MTYPE, and _PRIM Y markers.
    """
    individuals = {}
    families_count = 0
    obje_records = {}
    tree_name = None

    cur_type = None
    cur_id = None
    cur_obj = None
    cur_person_obje = None
    cur_obje_level = None
    in_file_sub = False
    in_event = False

    with open(ged_path, "r", encoding="utf-8-sig", errors="replace") as f:
        for raw_line in f:
            line = raw_line.rstrip("\r\n")
            if not line.strip():
                continue
            m = re.match(r"^\s*(\d+)\s+(?:(@[^@]+@)\s+)?([A-Za-z0-9_]+)(?:\s(.*))?$", line)
            if not m:
                continue
            level = int(m.group(1))
            xref = m.group(2)
            tag = m.group(3).upper()
            val = (m.group(4) or "").strip()

            if level == 0:
                cur_type = tag
                cur_id = xref
                cur_obj = None
                cur_person_obje = None
                cur_obje_level = None
                in_file_sub = False
                in_event = False
                if tag == "INDI" and xref:
                    individuals[xref] = {
                        "id": xref,
                        "name": "",
                        "mediaRefs": [],
                        "inlineMedia": [],
                    }
                elif tag == "FAM":
                    families_count += 1
                elif tag == "OBJE" and xref:
                    cur_obj = {
                        "id": xref,
                        "file": "",
                        "form": "",
                        "title": "",
                        "description": "",
                        "mtype": "",
                        "oid": "",
                        "isPrimary": False,
                    }
                    obje_records[xref] = cur_obj
                continue

            if cur_type == "HEAD":
                if level == 2 and tag == "_TREE" and not tree_name and val:
                    tree_name = val
                continue

            if cur_type == "OBJE" and cur_obj is not None:
                if level == 1:
                    in_file_sub = False
                    if tag == "FILE":
                        cur_obj["file"] = val
                        in_file_sub = True
                    elif tag == "TITL":
                        cur_obj["title"] = val
                    elif tag == "FORM":
                        cur_obj["form"] = val.lower()
                    elif tag == "_PRIM":
                        cur_obj["isPrimary"] = val.upper() == "Y"
                    elif tag == "_OID":
                        cur_obj["oid"] = val.lower()
                    elif tag == "_MTYPE":
                        cur_obj["mtype"] = val.lower()
                    elif tag == "NOTE":
                        cur_obj["description"] = val
                elif level == 2:
                    if in_file_sub and tag == "CONC":
                        cur_obj["file"] += val
                    elif in_file_sub and tag == "FORM":
                        cur_obj["form"] = val.lower()
                    elif in_file_sub and tag == "TITL" and not cur_obj["title"]:
                        cur_obj["title"] = val
                    elif tag == "_MTYPE":
                        cur_obj["mtype"] = val.lower()
                    elif tag == "_OID":
                        cur_obj["oid"] = val.lower()
                    elif tag == "_PRIM":
                        cur_obj["isPrimary"] = val.upper() == "Y"
                    elif tag == "TITL" and not cur_obj["title"]:
                        cur_obj["title"] = val
                continue

            if cur_type == "INDI" and cur_id in individuals:
                person = individuals[cur_id]
                if level == 1:
                    cur_person_obje = None
                    cur_obje_level = None
                    in_file_sub = False
                    in_event = tag not in ("NAME", "SEX", "FAMC", "FAMS", "OBJE", "NOTE", "SOUR", "RIN", "CHAN", "UID", "_UID")
                    if tag == "NAME" and not person["name"]:
                        person["name"] = re.sub(r"/", "", val).strip()
                    elif tag == "OBJE":
                        cur_obje_level = 1
                        if val.startswith("@") and val.endswith("@"):
                            ref = {"id": val, "isPrimary": False, "fromEvent": False}
                            person["mediaRefs"].append(ref)
                            cur_person_obje = ("ref", ref)
                        else:
                            im = {
                                "id": f"inline_{len(person['inlineMedia']) + 1}",
                                "file": "",
                                "form": "",
                                "title": "",
                                "description": "",
                                "mtype": "",
                                "oid": "",
                                "isPrimary": False,
                                "fromEvent": False,
                            }
                            person["inlineMedia"].append(im)
                            cur_person_obje = ("inline", im)
                elif cur_person_obje is not None and cur_obje_level is not None and level > cur_obje_level:
                    rel_lvl = level - cur_obje_level
                    kind, target = cur_person_obje
                    if kind == "ref":
                        if rel_lvl == 1 and tag == "_PRIM":
                            target["isPrimary"] = val.upper() == "Y"
                    else:
                        if rel_lvl == 1:
                            in_file_sub = False
                            if tag == "FILE":
                                target["file"] = val
                                in_file_sub = True
                            elif tag == "TITL":
                                target["title"] = val
                            elif tag == "FORM":
                                target["form"] = val.lower()
                            elif tag == "_PRIM":
                                target["isPrimary"] = val.upper() == "Y"
                            elif tag == "_OID":
                                target["oid"] = val.lower()
                            elif tag == "_MTYPE":
                                target["mtype"] = val.lower()
                            elif tag == "NOTE":
                                target["description"] = val
                        elif rel_lvl == 2:
                            if in_file_sub and tag == "CONC":
                                target["file"] += val
                            elif in_file_sub and tag == "FORM":
                                target["form"] = val.lower()
                            elif in_file_sub and tag == "TITL" and not target["title"]:
                                target["title"] = val
                            elif tag == "_PRIM":
                                target["isPrimary"] = val.upper() == "Y"
                elif level == 2 and in_event and tag == "OBJE":
                    cur_obje_level = 2
                    in_file_sub = False
                    if val.startswith("@") and val.endswith("@"):
                        ref = {"id": val, "isPrimary": False, "fromEvent": True}
                        person["mediaRefs"].append(ref)
                        cur_person_obje = ("ref", ref)
                    else:
                        im = {
                            "id": f"ev_inline_{len(person['inlineMedia']) + 1}",
                            "file": "",
                            "form": "",
                            "title": "",
                            "description": "",
                            "mtype": "",
                            "oid": "",
                            "isPrimary": False,
                            "fromEvent": True,
                        }
                        person["inlineMedia"].append(im)
                        cur_person_obje = ("inline", im)
                elif level == 2:
                    cur_person_obje = None
                    cur_obje_level = None
                    in_file_sub = False

    # Resolve media refs onto each individual
    for person in individuals.values():
        resolved = []
        seen = set()
        for ref in person["mediaRefs"]:
            base = obje_records.get(ref["id"])
            if not base:
                continue
            item = dict(base)
            item["isPrimary"] = bool(ref["isPrimary"] or base.get("isPrimary"))
            item["fromEvent"] = bool(ref["fromEvent"])
            k = (item["id"], item["file"], item["title"])
            if k not in seen:
                seen.add(k)
                resolved.append(item)
        for im in person["inlineMedia"]:
            if not im["file"] and not im["title"]:
                continue
            k = ("inline", im["file"], im["title"])
            if k not in seen:
                seen.add(k)
                resolved.append(im)
        person["media"] = resolved

    return {
        "people": len(individuals),
        "families": families_count,
        "treeName": tree_name,
        "individuals": individuals,
        "objeCount": len(obje_records),
    }


def select_primary_portrait(matches: list, person_name: str):
    if not matches:
        return None
    for m in matches:
        if m["mediaObj"].get("isPrimary"):
            return m
    non_doc_direct = [
        m for m in matches
        if not m["mediaObj"].get("fromEvent") and not is_likely_document_scan(m["mediaObj"], m["fileName"])
    ]
    if non_doc_direct:
        for m in non_doc_direct:
            if str(m["mediaObj"].get("mtype") or "").lower() == "portrait":
                return m
        p_stem = normalize_stem(person_name)
        if p_stem:
            for m in non_doc_direct:
                if p_stem in normalize_stem(m["mediaObj"].get("title") or "") or p_stem in normalize_stem(m["fileName"]):
                    return m
        return non_doc_direct[0]

    for m in matches:
        if not is_likely_document_scan(m["mediaObj"], m["fileName"]):
            return m
    return None


def save_portrait_jpeg(src_path: str, dest_path: str, max_px: int = 360) -> str:
    """
    Center-crop (with gentle upper-portrait vertical bias) & resize to square JPEG.
    Falls back cleanly to raw file copy if Pillow is unavailable or format unsupported.
    Returns final destination path (which may preserve source extension on copy fallback).
    """
    os.makedirs(os.path.dirname(dest_path), exist_ok=True)
    if HAS_PIL:
        try:
            with Image.open(src_path) as im:
                im = ImageOps.exif_transpose(im)
                if im.mode not in ("RGB", "L"):
                    im = im.convert("RGB")
                elif im.mode == "L":
                    im = im.convert("RGB")
                w, h = im.size
                side = min(w, h)
                left = (w - side) // 2
                top = max(0, int((h - side) * 0.25))
                im = im.crop((left, top, left + side, top + side))
                target_px = min(max_px, side)
                if target_px < side:
                    im = im.resize((target_px, target_px), Image.Resampling.LANCZOS)
                im.save(dest_path, format="JPEG", quality=86, optimize=True)
                return dest_path
        except Exception:
            pass

    ext = os.path.splitext(src_path)[1].lower() or ".jpg"
    fallback_dest = os.path.splitext(dest_path)[0] + ext
    shutil.copy2(src_path, fallback_dest)
    return fallback_dest


def save_gallery_asset(src_path: str, dest_path: str, max_edge: int = 1600) -> str:
    """
    Converts/downscales gallery photos & archival scans (including .j2k / .tif) into
    crisp web-friendly JPEGs while preserving full document legibility.
    """
    os.makedirs(os.path.dirname(dest_path), exist_ok=True)
    if HAS_PIL:
        try:
            with Image.open(src_path) as im:
                im = ImageOps.exif_transpose(im)
                if im.mode != "RGB":
                    im = im.convert("RGB")
                im.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)
                im.save(dest_path, format="JPEG", quality=85, optimize=True)
                return dest_path
        except Exception:
            pass

    ext = os.path.splitext(src_path)[1].lower() or ".jpg"
    fallback_dest = os.path.splitext(dest_path)[0] + ext
    shutil.copy2(src_path, fallback_dest)
    return fallback_dest


def ingest_companion_media(
    parsed_ged: dict,
    media_dir: str,
    target_dir: str,
    max_portrait_px: int = 360,
    include_docs: bool = False,
) -> dict:
    by_basename = {}
    by_stem = {}
    by_uuid = {}
    total_scanned = 0

    for root, _, files in os.walk(media_dir):
        for fn in sorted(files):
            if fn.startswith("."):
                continue
            ext = os.path.splitext(fn)[1].lower()
            if ext not in SUPPORTED_MEDIA_EXTS:
                continue
            full_path = os.path.join(root, fn)
            total_scanned += 1
            entry = {"name": fn, "path": full_path}

            by_basename.setdefault(fn.lower(), entry)
            stem = normalize_stem(fn)
            if stem:
                by_stem.setdefault(stem, entry)
            um = UUID_RE.search(full_path)
            if um:
                by_uuid.setdefault(um.group(0).lower(), entry)

    portraits_dir = os.path.join(target_dir, "media", "portraits")
    gallery_dir = os.path.join(target_dir, "media", "gallery")
    portraits_map = {}
    gallery_index = {}
    gallery_saved_paths = {}  # src_path -> rel_path to avoid duplicating shared family photos
    gallery_count = 0

    for pid, person in parsed_ged["individuals"].items():
        person_matches = []
        seen_paths = set()

        for m in person["media"]:
            hit = None
            tier = 0
            if m.get("file"):
                base = extract_basename(m["file"]).lower()
                if base and base in by_basename:
                    hit = by_basename[base]
                    tier = 1
            if not hit and m.get("file"):
                f_stem = normalize_stem(m["file"])
                if f_stem and f_stem in by_stem:
                    hit = by_stem[f_stem]
                    tier = 2
            if not hit and m.get("oid"):
                oid = str(m["oid"]).lower().strip()
                if oid in by_uuid:
                    hit = by_uuid[oid]
                    tier = 3
            if not hit and m.get("title"):
                t_stem = normalize_stem(m["title"])
                if len(t_stem) >= 4 and t_stem in by_stem:
                    hit = by_stem[t_stem]
                    tier = 4

            if hit and hit["path"] not in seen_paths:
                seen_paths.add(hit["path"])
                person_matches.append({
                    "mediaObj": m,
                    "fileName": hit["name"],
                    "srcPath": hit["path"],
                    "tier": tier,
                })

        # Tier 5 direct filename match on GEDCOM ID or full name
        id_stem = re.sub(r"[^a-zA-Z0-9]", "", pid).lower()
        name_stem = normalize_stem(person["name"])
        direct = by_stem.get(id_stem) or (by_stem.get(name_stem) if len(name_stem) >= 5 else None)
        if direct and direct["path"] not in seen_paths:
            seen_paths.add(direct["path"])
            person_matches.append({
                "mediaObj": {
                    "id": f"matched_{clean_slug(pid)}",
                    "file": direct["name"],
                    "title": person["name"] or pid,
                    "mtype": "portrait",
                    "isPrimary": False,
                    "fromEvent": False,
                },
                "fileName": direct["name"],
                "srcPath": direct["path"],
                "tier": 5,
            })

        if not person_matches:
            continue

        primary = select_primary_portrait(person_matches, person["name"])
        if primary:
            clean_id = clean_slug(pid, "person")
            out_file = save_portrait_jpeg(
                primary["srcPath"],
                os.path.join(portraits_dir, f"{clean_id}.jpg"),
                max_px=max_portrait_px,
            )
            rel = os.path.relpath(out_file, target_dir).replace(os.sep, "/")
            portraits_map[pid] = rel

        if include_docs:
            items = []
            for idx, pm in enumerate(person_matches):
                src = pm["srcPath"]
                if src in gallery_saved_paths:
                    rel = gallery_saved_paths[src]
                else:
                    slug_name = clean_slug(os.path.splitext(pm["fileName"])[0], f"asset_{idx}")
                    dest_name = f"{slug_name}_{len(gallery_saved_paths) + 1}.jpg"
                    saved = save_gallery_asset(src, os.path.join(gallery_dir, dest_name))
                    rel = os.path.relpath(saved, target_dir).replace(os.sep, "/")
                    gallery_saved_paths[src] = rel
                    gallery_count += 1
                m = pm["mediaObj"]
                items.append({
                    "id": m.get("id") or f"gal_{idx + 1}",
                    "title": m.get("title") or pm["fileName"],
                    "description": m.get("description") or "",
                    "file": pm["fileName"],
                    "oid": m.get("oid") or "",
                    "path": rel,
                    "isPrimary": bool(primary and pm is primary),
                    "isDocument": is_likely_document_scan(m, pm["fileName"]),
                })
            if items:
                gallery_index[pid] = items

    gallery_manifest_rel = None
    if include_docs and gallery_index:
        os.makedirs(os.path.join(target_dir, "media"), exist_ok=True)
        gallery_json_path = os.path.join(target_dir, "media", "gallery-index.json")
        with open(gallery_json_path, "w", encoding="utf-8") as f:
            json.dump(gallery_index, f, indent=2)
            f.write("\n")
        gallery_manifest_rel = "media/gallery-index.json"

    return {
        "scanned": total_scanned,
        "portraits": portraits_map,
        "galleryCount": gallery_count,
        "galleryManifestRel": gallery_manifest_rel,
        "peopleWithGallery": len(gallery_index),
    }


def provision(
    target_dir: str,
    ged_path: str,
    vault_id: str,
    title: str,
    admins: list[str],
    media_dir: str = "",
    max_portrait_px: int = 360,
    include_docs: bool = False,
):
    os.makedirs(target_dir, exist_ok=True)

    # Preserve existing manifest if updating an already-provisioned vault
    manifest_path = os.path.join(target_dir, "tree.manifest.json")
    existing_manifest = None
    if os.path.exists(manifest_path):
        try:
            with open(manifest_path, "r", encoding="utf-8") as f:
                existing_manifest = json.load(f)
        except Exception:
            existing_manifest = None

    # Copy missing template files (without clobbering existing user sidecars)
    for root, _, files in os.walk(TEMPLATE_DIR):
        rel = os.path.relpath(root, TEMPLATE_DIR)
        dest_root = target_dir if rel == "." else os.path.join(target_dir, rel)
        os.makedirs(dest_root, exist_ok=True)
        for fn in files:
            dest_file = os.path.join(dest_root, fn)
            if not os.path.exists(dest_file):
                shutil.copy2(os.path.join(root, fn), dest_file)

    # Ensure sidecar folders exist with .gitkeep
    for sd in SIDECAR_DIRS:
        p = os.path.join(target_dir, sd)
        os.makedirs(p, exist_ok=True)
        gitkeep = os.path.join(p, ".gitkeep")
        if not os.path.exists(gitkeep):
            open(gitkeep, "w").close()

    # Copy & parse GEDCOM baseline
    parsed = {"people": 0, "families": 0, "treeName": None, "individuals": {}, "objeCount": 0}
    if ged_path and os.path.exists(ged_path):
        dest_ged = os.path.join(target_dir, "tree.ged")
        if os.path.abspath(ged_path) != os.path.abspath(dest_ged):
            shutil.copy2(ged_path, dest_ged)
        parsed = parse_gedcom_for_vault(dest_ged)

    # Load manifest base
    if existing_manifest:
        manifest = existing_manifest
    else:
        with open(manifest_path, "r", encoding="utf-8") as f:
            manifest = json.load(f)

    manifest["vaultId"] = vault_id
    manifest["title"] = title or parsed["treeName"] or manifest.get("title") or vault_id
    if admins:
        manifest.setdefault("access", {})["admins"] = admins
    elif not manifest.get("access", {}).get("admins"):
        manifest.setdefault("access", {})["admins"] = ["owner@example.com"]
    manifest["baselineStats"] = {"people": parsed["people"], "families": parsed["families"]}
    manifest.setdefault("files", {})
    manifest["files"].setdefault("gedcom", "tree.ged")
    manifest["files"].setdefault("portraits", {})
    manifest["files"].setdefault("gallery", [])
    manifest["updatedAt"] = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    manifest.setdefault("createdAt", manifest["updatedAt"])

    media_summary = None
    if media_dir and os.path.isdir(media_dir) and parsed["individuals"]:
        media_summary = ingest_companion_media(
            parsed,
            media_dir,
            target_dir,
            max_portrait_px=max_portrait_px,
            include_docs=include_docs,
        )
        manifest["files"]["portraits"].update(media_summary["portraits"])
        if media_summary["galleryManifestRel"]:
            gal_list = list(manifest["files"].get("gallery") or [])
            if media_summary["galleryManifestRel"] not in gal_list:
                gal_list.append(media_summary["galleryManifestRel"])
            manifest["files"]["gallery"] = gal_list

    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")

    msg = f"Provisioned vault '{manifest['title']}' ({parsed['people']} people, {parsed['families']} families)"
    if media_summary:
        msg += (
            f" | Media: scanned {media_summary['scanned']} files, "
            f"matched {len(media_summary['portraits'])} portraits"
        )
        if include_docs:
            msg += f", {media_summary['galleryCount']} gallery assets across {media_summary['peopleWithGallery']} people"
    print(f"{msg} -> {target_dir}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(
        description="Provision or update a private Family Tree Studio archive vault (with optional RootsMagic/FTM media ingest)."
    )
    ap.add_argument("--out", required=True, help="Target vault directory")
    ap.add_argument("--ged", default="", help="Path to source .ged file")
    ap.add_argument("--vault-id", required=True, help="Vault identifier slug")
    ap.add_argument("--title", default="", help="Human-readable vault title")
    ap.add_argument("--admins", default="", help="Comma-separated admin email addresses")
    ap.add_argument("--media-dir", default="", help="Optional companion media directory (e.g. <TreeName>_media/)")
    ap.add_argument("--max-portrait-px", type=int, default=360, help="Square portrait thumbnail size in px (default: 360)")
    ap.add_argument("--include-docs", action="store_true", help="Also copy/convert matched photos & document scans into media/gallery/ + media/gallery-index.json")
    args = ap.parse_args()
    admin_list = [a.strip() for a in args.admins.split(",") if a.strip()]
    provision(
        args.out,
        args.ged,
        args.vault_id,
        args.title,
        admin_list,
        media_dir=args.media_dir,
        max_portrait_px=args.max_portrait_px,
        include_docs=args.include_docs,
    )
