#!/usr/bin/env python3
"""Bundle Family Tree Studio into a single standalone, zero-dependency offline HTML file."""

import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODULES = [
    "src/places.js",
    "src/gedcom.js",
    "src/demo-shire.js",
    "src/analytics.js",
    "src/renderer.js",
    "src/exporter.js",
    "src/app.js",
]

def strip_module_syntax(code: str) -> str:
    # Remove local relative imports (`import { ... } from './foo.js';`)
    code = re.sub(r"^\s*import\s+[\s\S]*?from\s+['\"]\./[^'\"]+['\"];?\s*$", "", code, flags=re.MULTILINE)
    # Strip `export ` prefix on declarations
    code = re.sub(r"^export\s+(?=(?:async\s+)?(?:function|const|let|var|class)\b)", "", code, flags=re.MULTILINE)
    return code.strip()

def bundle(out_path: str):
    with open(os.path.join(ROOT, "index.html"), "r", encoding="utf-8") as f:
        html = f.read()
    with open(os.path.join(ROOT, "styles.css"), "r", encoding="utf-8") as f:
        css = f.read()

    js_parts = []
    for rel in MODULES:
        with open(os.path.join(ROOT, rel), "r", encoding="utf-8") as f:
            js_parts.append(f"// ===== {rel} =====\n" + strip_module_syntax(f.read()))
    combined_js = "(function() {\n'use strict';\n" + "\n\n".join(js_parts) + "\n})();"

    # Inline CSS and combined JS cleanly (tolerating optional ?v=... cache-busters)
    html = re.sub(r'<link rel="stylesheet" href="\./styles\.css(?:\?[^"]*)?"\s*/?>', lambda _: f"<style>\n{css}\n</style>", html)
    html = re.sub(r'<script type="module" src="\./src/app\.js(?:\?[^"]*)?"></script>', lambda _: f"<script>\n{combined_js}\n</script>", html)

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(html)
    print(f"Bundled standalone offline HTML ({len(html):,} bytes) -> {out_path}")

if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "dist", "family-tree-studio-offline.html")
    bundle(out)
