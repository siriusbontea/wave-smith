#!/usr/bin/env bash
# scripts/build-mac-app.sh — unsigned menu bar app in ~/Applications.
# macOS only. The first launch needs a right-click Open (see the README).
# It is built beside its place and then moved there, so a failed build leaves the app that is there whole.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$ROOT/macos/WavesmithMenuBar"
DEST="${WAVESMITH_APP_DEST:-${HOME}/Applications/Wavesmith.app}"

if [[ "$(uname -s)" != "Darwin" ]]; then
  printf 'The menu bar app is built on a Mac.\n'
  exit 1
fi
if ! command -v swiftc >/dev/null 2>&1; then
  printf 'swiftc is missing.\nFix: xcode-select --install\nThen run scripts/build-mac-app.sh again.\n'
  exit 1
fi

there=0
if [[ -e "${DEST}/Contents/MacOS/Wavesmith" ]]; then there=1; fi
mkdir -p "$(dirname "$DEST")"
# On the same disk, so that each move is one step.
NEW="$(mktemp -d "$(dirname "$DEST")/.wavesmith-build.XXXXXX")"
trap 'rm -rf "$NEW"' EXIT
swiftc -O -o "$NEW/Wavesmith" "$SRC/main.swift" -framework Cocoa
chmod +x "$NEW/Wavesmith"
cp "$SRC/Info.plist" "$NEW/Info.plist"
mkdir -p "${DEST}/Contents/MacOS" "${DEST}/Contents/Resources"
mv -f "$NEW/Wavesmith" "${DEST}/Contents/MacOS/Wavesmith"
mv -f "$NEW/Info.plist" "${DEST}/Contents/Info.plist"
printf 'Installed %s\n' "$DEST"
if [[ "$there" -eq 0 ]]; then printf 'The first time you open it: right-click Wavesmith, choose Open, then Open.\n'; fi
