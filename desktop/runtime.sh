#!/bin/bash
set -euo pipefail
# Use the Node release binaries so the app never depends on Homebrew or the user's PATH.
cd "$(dirname "$0")"
mkdir -p target/runtime
cd target/runtime
version=v24.24.0
fetch_runtime() {
  local arch="$1" digest="$2" tree="node-${version}-darwin-$1"
  if [[ ! -s "$tree.tar.gz" ]]; then
    curl --fail --location --silent --show-error --retry 3 --max-time 180 \
      "https://nodejs.org/dist/$version/$tree.tar.gz" -o "$tree.tar.gz.part"
    mv "$tree.tar.gz.part" "$tree.tar.gz"
  fi
  printf '%s  %s\n' "$digest" "$tree.tar.gz" | shasum -a 256 -c -
  tar -xzf "$tree.tar.gz" "$tree/bin/node" "$tree/LICENSE"
}
fetch_runtime arm64 a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14
fetch_runtime x64 584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272
cmp "node-$version-darwin-arm64/LICENSE" "node-$version-darwin-x64/LICENSE"
cp "node-$version-darwin-arm64/LICENSE" NODE-LICENSE
lipo -create "node-$version-darwin-arm64/bin/node" "node-$version-darwin-x64/bin/node" -output PrinterEngine
