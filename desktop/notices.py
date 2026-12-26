"""Collect notices from the locked macOS build, including sources for MPL crates."""
import json
from pathlib import Path
import sys

for package in json.load(sys.stdin)["packages"]:
    if not package["source"]:
        continue
    name, version = package["name"], package["version"]
    print(f"\n{'=' * 70}\n{name} {version}  |  {package['license']}")
    print(f"https://crates.io/api/v1/crates/{name}/{version}/download")
    print(", ".join(package["authors"]))
    root = Path(package["manifest_path"]).parent
    texts = sorted(f for f in root.iterdir() if f.is_file() and
                   f.name.upper().startswith(("LICENSE", "COPYING", "NOTICE", "COPYRIGHT")))
    if not texts and package["repository"] == "https://github.com/madsmtm/objc2":
        # These crates reference the workspace MIT license outside the crate archive.
        print("https://github.com/madsmtm/objc2/blob/master/LICENSE.md")
        print("MIT License\n\nCopyright (c) the objc2 contributors\n")
        print(Path("../LICENSE").read_text().split("\n\n", 2)[2])
        continue
    if not texts:
        raise RuntimeError(f"No license for {name} {version}")
    for text in texts:
        print(text.read_text(encoding="utf-8"))
