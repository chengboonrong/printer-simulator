#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$PATH"
export MACOSX_DEPLOYMENT_TARGET=13.5
export CARGO_TARGET_DIR="$PWD/target"
# Rust can retain build paths in diagnostics even in stripped release binaries.
export RUSTFLAGS="${RUSTFLAGS:-} --remap-path-prefix=$HOME=/build"

cargo build --release --locked --target aarch64-apple-darwin --target x86_64-apple-darwin
mkdir -p target/Printer.iconset
xcrun swift icon.swift target/Printer.iconset

app="target/package/Printer Simulator.app"
bundle="$app/Contents"
resources="$bundle/Resources"
rm -rf "$app"
mkdir -p "$bundle/MacOS" "$resources"
plutil -lint Info.plist
cp Info.plist "$bundle/"
iconutil -c icns -o "$resources/Printer.icns" target/Printer.iconset
lipo -create target/{aarch64-apple-darwin,x86_64-apple-darwin}/release/printer-simulator \
  -output "$bundle/MacOS/printer-simulator"
cp ../{LICENSE,THIRD_PARTY_NOTICES.md} "$resources/"
cargo metadata --locked --offline --format-version 1 --filter-platform aarch64-apple-darwin \
  | python3 notices.py > "$resources/RUST-NOTICES.txt"

# The viewer, samples and engine are embedded in the one native executable.
if [[ -n "${DEVELOPER_ID_APPLICATION:-}" ]]; then
  signing=(--sign "$DEVELOPER_ID_APPLICATION" --options runtime --timestamp)
else
  signing=(--sign - --options runtime --timestamp=none)
fi
codesign --force "${signing[@]}" "$app"
codesign --verify --deep --strict --all-architectures --verbose=2 "$app"
archs=" $(lipo -archs "$bundle/MacOS/printer-simulator") "
[[ "$archs" == *" arm64 "* && "$archs" == *" x86_64 "* ]]
ditto -c -k --norsrc --noextattr --noqtn --keepParent "$app" "${app%.app}.zip"
echo "Built $PWD/$app"
