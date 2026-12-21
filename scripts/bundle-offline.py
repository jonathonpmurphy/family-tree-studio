#!/usr/bin/env python3
"""
bundle-offline.py — Bundle Family Tree Studio v3 into a single standalone, zero-dependency
offline HTML file. Reads the canonical file-backed vaults/shire-demo/ directory from disk
so the offline air-gapped HTML shares the EXACT same single source of truth as the live web app!
"""

import base64
import json
import mimetypes
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODULES = [
    "src/core/places.js",
    "src/core/gedcom-parser.js",
    "src/core/media-matcher.js",
    "src/core/gedcom-compiler.js",
    "src/core/vault-merger.js",
    "src/core/analytics.js",
    "src/core/geo-atlas.js",
    "src/core/qr-encoder.js",
    "src/core/share-link.js",
    "src/integrations/family-utilities.js",
    "src/integrations/google-workspace.js",
    "src/renderers/chart-renderer.js",
    "src/renderers/exporter.js",
    "src/providers/vault-loader.js",
    "src/providers/vault-registry.js",
    "src/providers/cloud-bridge-client.js",
    "src/features/trip-replay.js",
    "src/features/group-timeline.js",
    "src/features/utilities-modal.js",
    "src/features/events-modal.js",
    "src/features/magic-modes.js",
    "src/features/qr-share-modal.js",
    "src/features/vault-modals.js",
    "src/features/integrations-modal.js",
    "src/features/insights-modals.js",
    "src/features/onboarding-tour.js",
    "src/features/studio-app.js",
]


def strip_module_syntax(code: str) -> str:
    # Remove local relative ES imports (`import ... from './foo.js'` or `'../bar.js'`)
    code = re.sub(
        r"^\s*import\s+[\s\S]*?from\s+['\"]\.\.?/[^'\"]+['\"];?\s*$",
        "",
        code,
        flags=re.MULTILINE,
    )
    # Strip `export ` prefix on declarations
    code = re.sub(
        r"^export\s+(?=(?:async\s+)?(?:function|const|let|var|class)\b)",
        "",
        code,
        flags=re.MULTILINE,
    )
    return code.strip()


def merge_record_map(target: dict, incoming):
    if not isinstance(incoming, dict):
        return
    for k, v in incoming.items():
        if isinstance(v, list):
            target[k] = list(target.get(k, [])) + v
        elif isinstance(v, dict):
            if k in target and isinstance(target[k], dict):
                merged = {**target[k], **v}
                merged["events"] = list(target[k].get("events", [])) + list(v.get("events", []))
                target[k] = merged
            else:
                target[k] = v


def serialize_vault_dir(vault_dir: str) -> dict:
    with open(os.path.join(vault_dir, "tree.manifest.json"), "r", encoding="utf-8") as f:
        manifest = json.load(f)
    files = manifest.get("files", {})
    ged_path = os.path.join(vault_dir, files.get("gedcom", "tree.ged"))
    with open(ged_path, "r", encoding="utf-8") as f:
        gedcom = f.read()

    sidecars = {
        "patches": {},
        "stories": {},
        "pets": [],
        "works": {},
        "heirlooms": [],
        "dna": {},
        "relations": [],
        "trips": [],
        "eventsCatalog": [],
        "portraits": {},
    }

    def read_json(rel):
        p = os.path.join(vault_dir, rel)
        if not os.path.exists(p):
            return None
        with open(p, "r", encoding="utf-8") as fh:
            return json.load(fh)

    for rel in files.get("patches", []):
        merge_record_map(sidecars["patches"], read_json(rel))
    for rel in files.get("stories", []):
        merge_record_map(sidecars["stories"], read_json(rel))
    for rel in files.get("works", []):
        merge_record_map(sidecars["works"], read_json(rel))
    for rel in files.get("dna", []):
        d = read_json(rel)
        if isinstance(d, dict):
            sidecars["dna"].update(d)
    for key in ("pets", "heirlooms", "relations", "trips"):
        for rel in files.get(key, []):
            d = read_json(rel)
            if isinstance(d, list):
                sidecars[key].extend(d)
            elif d is not None:
                sidecars[key].append(d)
    for rel in files.get("events", []):
        d = read_json(rel)
        if isinstance(d, list):
            sidecars["eventsCatalog"].extend(d)
        elif d is not None:
            sidecars["eventsCatalog"].append(d)

    for pid, rel in files.get("portraits", {}).items():
        p = os.path.join(vault_dir, rel)
        if os.path.exists(p):
            mime = mimetypes.guess_type(p)[0] or "image/jpeg"
            with open(p, "rb") as img_f:
                b64 = base64.b64encode(img_f.read()).decode("ascii")
            sidecars["portraits"][pid] = f"data:{mime};base64,{b64}"

    return {"manifest": manifest, "gedcom": gedcom, "sidecars": sidecars}


def bundle(out_path: str):
    with open(os.path.join(ROOT, "index.html"), "r", encoding="utf-8") as f:
        html = f.read()
    with open(os.path.join(ROOT, "styles.css"), "r", encoding="utf-8") as f:
        css = f.read()

    # Serialize canonical vaults/shire-demo directly from disk for file:// offline fallback
    shire_vault = serialize_vault_dir(os.path.join(ROOT, "vaults", "shire-demo"))
    offline_payload_js = "window.__OFFLINE_VAULTS__ = " + json.dumps({"shire-demo": shire_vault}, ensure_ascii=False) + ";"
    # Escape closing script tags safely if ever present in notes
    offline_payload_js = offline_payload_js.replace("</script>", "<\\/script>")

    js_parts = [offline_payload_js]
    for rel in MODULES:
        with open(os.path.join(ROOT, rel), "r", encoding="utf-8") as f:
            js_parts.append(f"// ===== {rel} =====\n" + strip_module_syntax(f.read()))
    combined_js = "(function() {\n'use strict';\n" + "\n\n".join(js_parts) + "\n})();"

    html = re.sub(
        r'<link rel="stylesheet" href="\./styles\.css(?:\?[^"]*)?"\s*/?>',
        lambda _: f"<style>\n{css}\n</style>",
        html,
    )
    html = re.sub(
        r'<script type="module" src="\./src/features/studio-app\.js(?:\?[^"]*)?"></script>',
        lambda _: f"<script>\n{combined_js}\n</script>",
        html,
    )

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(html)
    print(f"Bundled standalone v3 offline HTML ({len(html):,} bytes) -> {out_path}")


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "dist", "family-tree-studio-offline.html")
    bundle(out)
