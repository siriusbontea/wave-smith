#!/usr/bin/env bash
# scripts/build-mac-app.sh — build Wavesmith.app (macOS).
#
#   scripts/build-mac-app.sh             build into build/Wavesmith.app
#   scripts/build-mac-app.sh --install   …and copy it to ~/Applications
#
# The app is a small native window around THIS copy of Wavesmith (its folder
# is written into the app's Info.plist), so it stays in step with
# `wavesmith update`. Needs only Apple's command line tools (swiftc).
#
# Signing:
#   by default the app is signed "ad hoc": it runs on the Mac that built it.
#   To make one you can give to other people, set
#     CODESIGN_IDENTITY="Developer ID Application: Your Name (TEAMID)"
#     NOTARY_PROFILE=<a notarytool keychain profile>   (optional: notarize too)
#   Create the profile once with:
#     xcrun notarytool store-credentials <name> --apple-id <you> --team-id <TEAMID>
#   Note a shared copy still expects Wavesmith to be installed on that Mac —
#   it shows the install command if it is not.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$ROOT/macos/Wavesmith"
OUT="$ROOT/build"
APP="$OUT/Wavesmith.app"
INSTALL=0
[[ "${1:-}" == "--install" ]] && INSTALL=1

[[ "$(uname -s)" == "Darwin" ]] || { echo "This builds a Mac app — run it on macOS." >&2; exit 1; }
command -v swiftc >/dev/null || { echo "swiftc not found — run: xcode-select --install" >&2; exit 1; }

VERSION="$(sed -n 's/^ *"version": *"\(.*\)",*$/\1/p' "$ROOT/package.json" | head -1)"
BUNDLE_ID="${WAVESMITH_BUNDLE_ID:-io.github.siriusbontea.wavesmith}"
IDENTITY="${CODESIGN_IDENTITY:--}"

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

echo "Compiling..."
swiftc -O -swift-version 5 -o "$APP/Contents/MacOS/Wavesmith" "$SRC/main.swift" \
  -framework Cocoa -framework WebKit

echo "Drawing the icon..."
ICONSET="$OUT/Wavesmith.iconset"
rm -rf "$ICONSET"; mkdir -p "$ICONSET"
swiftc -O -swift-version 5 -o "$OUT/make-icon" "$SRC/make-icon.swift" -framework AppKit
for size in 16 32 128 256 512; do
  "$OUT/make-icon" "$size" "$ICONSET/icon_${size}x${size}.png"
  "$OUT/make-icon" "$((size * 2))" "$ICONSET/icon_${size}x${size}@2x.png"
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/Wavesmith.icns"
rm -rf "$ICONSET" "$OUT/make-icon"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Wavesmith</string>
  <key>CFBundleDisplayName</key><string>Wavesmith</string>
  <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
  <key>CFBundleExecutable</key><string>Wavesmith</string>
  <key>CFBundleIconFile</key><string>Wavesmith</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.music</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSHumanReadableCopyright</key><string>Wavesmith is free software under the GNU GPL, version 3 or later.</string>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key><true/>
  </dict>
  <key>WavesmithHome</key><string>$ROOT</string>
</dict>
</plist>
PLIST

echo "Signing ($([[ "$IDENTITY" == "-" ]] && echo "ad hoc — runs on this Mac" || echo "$IDENTITY"))..."
if [[ "$IDENTITY" == "-" ]]; then
  codesign --force --sign - "$APP"
else
  codesign --force --options runtime --timestamp --sign "$IDENTITY" "$APP"
fi
codesign --verify --strict "$APP"

if [[ "$IDENTITY" != "-" && -n "${NOTARY_PROFILE:-}" ]]; then
  echo "Notarizing (Apple checks the app; a few minutes)..."
  ZIP="$OUT/Wavesmith.zip"
  ditto -c -k --keepParent "$APP" "$ZIP"
  xcrun notarytool submit "$ZIP" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$APP"
  ditto -c -k --keepParent "$APP" "$ZIP" # re-zip with the ticket attached
  echo "Ready to share: $ZIP"
fi

echo "Built $APP"

if [[ $INSTALL -eq 1 ]]; then
  mkdir -p "$HOME/Applications"
  rm -rf "$HOME/Applications/Wavesmith.app"
  ditto "$APP" "$HOME/Applications/Wavesmith.app"
  echo "Installed to $HOME/Applications/Wavesmith.app"
fi
