#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:${ANDROID_HOME:-$HOME/Library/Android/sdk}/platform-tools:$PATH"
if ! command -v node >/dev/null; then
  echo "This simulator needs Node.js 22.18 or newer."
  exit 1
fi
exec node src/start.mjs "$@"
