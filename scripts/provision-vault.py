#!/usr/bin/env python3
"""
provision-vault.py — Scaffold a private Family Tree Studio archive repository from any .ged file.
Copies the reusable template, writes tree.manifest.json with configurable admins & enabled modules,
and installs the .ged baseline cleanly.
"""

import argparse
import datetime
import json
import os
import re
import shutil

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
TEMPLATE_DIR = os.path.join(os.path.dirname(SCRIPT_DIR), "templates", "family-archive-template")
SIDECAR_DIRS = ["patches", "stories", "media", "pets", "works", "heirlooms", "dna", "trips", "themes", "relations"]


def extract_ged_summary(ged_path: str):
    indis = 0
    fams = 0
    tree_name = None
    with open(ged_path, "r", encoding="utf-8", errors="replace") as f:
        for line in f:
            s = line.strip()
            if s.endswith(" INDI") and s.startswith("0 @"):
                indis += 1
            elif s.endswith(" FAM") and s.startswith("0 @"):
                fams += 1
            elif s.startswith("2 _TREE ") and not tree_name:
                tree_name = s[8:].strip()
    return {"people": indis, "families": fams, "treeName": tree_name}


def provision(target_dir: str, ged_path: str, vault_id: str, title: str, admins: list[str]):
    os.makedirs(target_dir, exist_ok=True)

    # Copy template files
    for root, dirs, files in os.walk(TEMPLATE_DIR):
        rel = os.path.relpath(root, TEMPLATE_DIR)
        dest_root = target_dir if rel == "." else os.path.join(target_dir, rel)
        os.makedirs(dest_root, exist_ok=True)
        for fn in files:
            shutil.copy2(os.path.join(root, fn), os.path.join(dest_root, fn))

    # Ensure sidecar folders exist with .gitkeep
    for sd in SIDECAR_DIRS:
        p = os.path.join(target_dir, sd)
        os.makedirs(p, exist_ok=True)
        gitkeep = os.path.join(p, ".gitkeep")
        if not os.path.exists(gitkeep):
            open(gitkeep, "w").close()

    # Copy GEDCOM baseline
    stats = {"people": 0, "families": 0, "treeName": None}
    if ged_path and os.path.exists(ged_path):
        shutil.copy2(ged_path, os.path.join(target_dir, "tree.ged"))
        stats = extract_ged_summary(ged_path)

    # Write configured manifest
    manifest_path = os.path.join(target_dir, "tree.manifest.json")
    with open(manifest_path, "r", encoding="utf-8") as f:
        manifest = json.load(f)

    manifest["vaultId"] = vault_id
    manifest["title"] = title or stats["treeName"] or vault_id
    manifest["access"]["admins"] = admins or ["owner@example.com"]
    manifest["baselineStats"] = {"people": stats["people"], "families": stats["families"]}
    manifest["createdAt"] = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")

    print(f"Provisioned vault '{manifest['title']}' ({stats['people']} people, {stats['families']} families) -> {target_dir}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Provision a private Family Tree Studio archive vault.")
    ap.add_argument("--out", required=True, help="Target vault directory")
    ap.add_argument("--ged", default="", help="Path to source .ged file")
    ap.add_argument("--vault-id", required=True, help="Vault identifier slug")
    ap.add_argument("--title", default="", help="Human-readable vault title")
    ap.add_argument("--admins", default="", help="Comma-separated admin email addresses")
    args = ap.parse_args()
    admin_list = [a.strip() for a in args.admins.split(",") if a.strip()]
    provision(args.out, args.ged, args.vault_id, args.title, admin_list)
