#!/usr/bin/env python3
"""
bundle-offline.py — Bundle Family Tree Studio into a single standalone offline HTML file.
Resolves the full ES module graph from src/features/studio-app.js in topological order,
isolates each module in its own scope so helper names never collide, embeds vaults/shire-demo
portraits and painted pet portraits directly from disk, and verifies syntax via `node --check`.
"""

import base64
import json
import mimetypes
import os
import posixpath
import re
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENTRYPOINT = "src/features/studio-app.js"

IMPORT_FROM_RE = re.compile(
    r"^\s*import\s+([\s\S]*?)\s+from\s+['\"](\.\.?/[^'\"]+)['\"];?\s*$",
    flags=re.MULTILINE,
)
SIDE_EFFECT_IMPORT_RE = re.compile(
    r"^\s*import\s+['\"](\.\.?/[^'\"]+)['\"];?\s*$",
    flags=re.MULTILINE,
)
EXPORT_DECL_RE = re.compile(
    r"^export\s+(?:(async)\s+)?(function|const|let|var|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)",
    flags=re.MULTILINE,
)
EXPORT_LIST_RE = re.compile(
    r"^\s*export\s*\{([^}]*)\}\s*;?\s*$",
    flags=re.MULTILINE,
)


def resolve_rel_import(from_module: str, spec: str) -> str:
    base_dir = posixpath.dirname(from_module)
    joined = posixpath.normpath(posixpath.join(base_dir, spec))
    if not joined.endswith(".js"):
        joined += ".js"
    return joined


def discover_topological_modules(entry: str) -> list[str]:
    visited = set()
    visiting = set()
    ordered = []

    def dfs(mod_rel: str):
        if mod_rel in visited:
            return
        if mod_rel in visiting:
            return
        visiting.add(mod_rel)
        full = os.path.join(ROOT, mod_rel)
        if not os.path.exists(full):
            raise FileNotFoundError(f"Missing imported module: {mod_rel}")
        with open(full, "r", encoding="utf-8") as fh:
            src = fh.read()
        for m in IMPORT_FROM_RE.finditer(src):
            dep = resolve_rel_import(mod_rel, m.group(2))
            dfs(dep)
        for m in SIDE_EFFECT_IMPORT_RE.finditer(src):
            dep = resolve_rel_import(mod_rel, m.group(1))
            dfs(dep)
        visiting.remove(mod_rel)
        visited.add(mod_rel)
        ordered.append(mod_rel)

    dfs(entry)
    return ordered


def convert_import_clause(clause: str, target_mod: str) -> str:
    clause = clause.strip()
    target_expr = f"__fts_mods[{json.dumps(target_mod)}]"
    if clause.startswith("* as "):
        ns = clause[5:].strip()
        return f"const {ns} = {target_expr};"
    if clause.startswith("{") and clause.endswith("}"):
        inner = clause[1:-1].strip()
        items = []
        for raw_part in inner.split(","):
            part = raw_part.strip()
            if not part:
                continue
            if " as " in part:
                orig, alias = [x.strip() for x in part.split(" as ", 1)]
                items.append(f"{orig}: {alias}")
            else:
                items.append(part)
        return f"const {{ {', '.join(items)} }} = {target_expr};"
    if "," in clause and "{" in clause:
        default_part, named_part = clause.split(",", 1)
        return (
            f"const {default_part.strip()} = {target_expr}.default;\n"
            + convert_import_clause(named_part.strip(), target_mod)
        )
    return f"const {clause} = {target_expr}.default ?? {target_expr};"


def wrap_module(mod_rel: str, code: str) -> str:
    exports = []

    code = IMPORT_FROM_RE.sub(
        lambda m: convert_import_clause(m.group(1), resolve_rel_import(mod_rel, m.group(2))),
        code,
    )
    code = SIDE_EFFECT_IMPORT_RE.sub("", code)

    def on_export_decl(m):
        async_kw, kind, name = m.group(1), m.group(2), m.group(3)
        exports.append((name, name))
        prefix = f"{async_kw} " if async_kw else ""
        return f"{prefix}{kind} {name}"

    code = EXPORT_DECL_RE.sub(on_export_decl, code)

    def on_export_list(m):
        for raw_part in m.group(1).split(","):
            part = raw_part.strip()
            if not part:
                continue
            if " as " in part:
                local_name, exported_name = [x.strip() for x in part.split(" as ", 1)]
                exports.append((exported_name, local_name))
            else:
                exports.append((part, part))
        return ""

    code = EXPORT_LIST_RE.sub(on_export_list, code)

    seen = {}
    for exp_name, loc_name in exports:
        seen[exp_name] = loc_name
    ret_props = ", ".join(
        f"{k}: {v}" if k != v else k for k, v in seen.items()
    )
    return (
        f"// ===== {mod_rel} =====\n"
        f"__fts_mods[{json.dumps(mod_rel)}] = (function() {{\n"
        f"{code.strip()}\n"
        f"return {{ {ret_props} }};\n"
        f"}})();"
    )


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

    for pt in sidecars["pets"]:
        if isinstance(pt, dict) and not pt.get("photoDataUrl") and pt.get("photoPath"):
            pp = os.path.join(vault_dir, pt["photoPath"])
            if os.path.exists(pp):
                mime = mimetypes.guess_type(pp)[0] or "image/jpeg"
                with open(pp, "rb") as img_f:
                    b64 = base64.b64encode(img_f.read()).decode("ascii")
                pt["photoDataUrl"] = f"data:{mime};base64,{b64}"

    for tr in sidecars["trips"]:
        if not isinstance(tr, dict):
            continue
        kp = tr.get("keystonePhoto")
        if isinstance(kp, dict) and kp.get("path") and not kp.get("previewUrl"):
            kpp = os.path.join(vault_dir, kp["path"])
            if os.path.exists(kpp):
                mime = mimetypes.guess_type(kpp)[0] or "image/jpeg"
                with open(kpp, "rb") as img_f:
                    b64 = base64.b64encode(img_f.read()).decode("ascii")
                kp["previewUrl"] = f"data:{mime};base64,{b64}"
        for st in tr.get("stops", []) or []:
            for ph in (st.get("photos") or []):
                rel_ph = ph.get("path")
                if rel_ph and not ph.get("previewUrl"):
                    pp = os.path.join(vault_dir, rel_ph)
                    if os.path.exists(pp):
                        mime = mimetypes.guess_type(pp)[0] or "image/jpeg"
                        with open(pp, "rb") as img_f:
                            b64 = base64.b64encode(img_f.read()).decode("ascii")
                        ph["previewUrl"] = f"data:{mime};base64,{b64}"

    for pid, rel in files.get("portraits", {}).items():
        p = os.path.join(vault_dir, rel)
        if os.path.exists(p):
            mime = mimetypes.guess_type(p)[0] or "image/jpeg"
            with open(p, "rb") as img_f:
                b64 = base64.b64encode(img_f.read()).decode("ascii")
            sidecars["portraits"][pid] = f"data:{mime};base64,{b64}"

    return {"manifest": manifest, "gedcom": gedcom, "sidecars": sidecars}


def bundle(out_path: str):
    modules = discover_topological_modules(ENTRYPOINT)
    with open(os.path.join(ROOT, "index.html"), "r", encoding="utf-8") as f:
        html = f.read()
    with open(os.path.join(ROOT, "styles.css"), "r", encoding="utf-8") as f:
        css = f.read()

    shire_vault = serialize_vault_dir(os.path.join(ROOT, "vaults", "shire-demo"))
    offline_payload_js = (
        "window.__OFFLINE_VAULTS__ = "
        + json.dumps({"shire-demo": shire_vault}, ensure_ascii=False)
        + ";"
    ).replace("</script>", "<\\/script>")

    js_parts = [offline_payload_js, "const __fts_mods = Object.create(null);"]
    for rel in modules:
        with open(os.path.join(ROOT, rel), "r", encoding="utf-8") as f:
            js_parts.append(wrap_module(rel, f.read()).replace("</script>", "<\\/script>"))
    combined_js = "(function() {\n'use strict';\n" + "\n\n".join(js_parts) + "\n})();"

    # Verify generated bundle syntax with Node before writing output
    with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8", delete=False) as tf:
        tf.write(combined_js)
        tmp_js = tf.name
    try:
        subprocess.run(["node", "--check", tmp_js], check=True)
    finally:
        if os.path.exists(tmp_js):
            os.remove(tmp_js)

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
    print(f"Bundled standalone offline HTML ({len(modules)} modules, {len(html):,} bytes) -> {out_path}")


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "dist", "family-tree-studio-offline.html")
    bundle(out)
