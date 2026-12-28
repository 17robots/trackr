#!/usr/bin/env bash
# Builds Trackr.app and Trackr-macos-<arch>.dmg in build/dist/ (run on macOS).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ARCH="$(uname -m)"
DIST="$ROOT/build/dist"
APP="$ROOT/build/Trackr.app"
if [ -z "${VERSION:-}" ]; then
  VERSION="$(sed -nE 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/p' "$ROOT/web/package.json" 2>/dev/null | head -n 1 || true)"
fi
VERSION="${VERSION:-0.31.8}"
VERSION="${VERSION#v}"
if [[ ! "$VERSION" =~ ^[0-9]+(\.[0-9]+)*$ ]]; then
  echo "Invalid VERSION '$VERSION' (expected numeric dot-separated version like 0.22.2)" >&2
  exit 1
fi

mkdir -p "$DIST"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

[ -x "$ROOT/build/trackr-desktop" ] || { echo "build/trackr-desktop missing"; exit 1; }
[ -x "$ROOT/build/trackr" ] || { echo "build/trackr missing"; exit 1; }

install -m 755 "$ROOT/build/trackr-desktop" "$APP/Contents/MacOS/Trackr"
if [ -f "$ROOT/build/libtrackr_webview.dylib" ]; then
  install -m 755 "$ROOT/build/libtrackr_webview.dylib" "$APP/Contents/MacOS/libtrackr_webview.dylib"
fi
# Bundle non-system libsqlite3 (e.g. Homebrew) inside Trackr.app so the app runs on any Mac.
SQLITE_DEP="$(otool -L "$APP/Contents/MacOS/Trackr" | awk '/libsqlite3.*\.dylib/{print $1; exit}')"
if [ -n "$SQLITE_DEP" ] && [[ "$SQLITE_DEP" != /usr/lib/* ]]; then
  SQLITE_BASE="$(basename "$SQLITE_DEP")"
  install -m 755 "$SQLITE_DEP" "$APP/Contents/MacOS/$SQLITE_BASE"
  install_name_tool -id "@executable_path/$SQLITE_BASE" "$APP/Contents/MacOS/$SQLITE_BASE"
  install_name_tool -change "$SQLITE_DEP" "@executable_path/$SQLITE_BASE" "$APP/Contents/MacOS/Trackr"
fi

# Build AppIcon.icns from bundled PNGs when iconutil + sips are available.
if command -v iconutil >/dev/null && command -v sips >/dev/null; then
  ICONSET="$ROOT/build/AppIcon.iconset"
  rm -rf "$ICONSET"
  mkdir -p "$ICONSET"
  SRC="$ROOT/desktop/assets/trackr-512.png"
  for sz in 16 32 128 256 512; do
    sips -z "$sz" "$sz" "$SRC" --out "$ICONSET/icon_${sz}x${sz}.png" >/dev/null
    sz2=$((sz * 2))
    if [ "$sz2" -le 512 ]; then
      sips -z "$sz2" "$sz2" "$SRC" --out "$ICONSET/icon_${sz}x${sz}@2x.png" >/dev/null
    fi
  done
  iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"
  rm -rf "$ICONSET"
fi

cat >"$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Trackr</string>
  <key>CFBundleDisplayName</key><string>Trackr</string>
  <key>CFBundleIdentifier</key><string>com.17robots.trackr</string>
  <key>CFBundleVersion</key><string>${VERSION}</string>
  <key>CFBundleShortVersionString</key><string>${VERSION}</string>
  <key>CFBundleExecutable</key><string>Trackr</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>CFBundleDocumentTypes</key>
  <array>
    <dict>
      <key>CFBundleTypeName</key><string>Trackr Vault</string>
      <key>CFBundleTypeExtensions</key><array><string>trackr</string></array>
      <key>CFBundleTypeRole</key><string>Editor</string>
    </dict>
  </array>
</dict>
</plist>
EOF

# Re-sign after install_name_tool so Apple Silicon does not SIGKILL modified Mach-O binaries.
if command -v codesign >/dev/null 2>&1; then
  for dylib in "$APP/Contents/MacOS/"*.dylib; do
    [ -f "$dylib" ] && codesign --force --sign - "$dylib"
  done
  codesign --force --deep --sign - "$APP"
fi

DMG="$DIST/Trackr-macos-${ARCH}.dmg"
rm -f "$DMG"
hdiutil create -volname "Trackr" -srcfolder "$APP" -ov -format UDZO "$DMG"
echo "wrote $DMG"

# mise-compatible tarball with both trackr and trackr-desktop under trackr/bin/
STAGE="$ROOT/build/stage-macos"
rm -rf "$STAGE"
mkdir -p "$STAGE/trackr/bin"
install -m 755 "$APP/Contents/MacOS/Trackr" "$STAGE/trackr/bin/trackr-desktop"
install -m 755 "$ROOT/build/trackr" "$STAGE/trackr/bin/trackr"
if [ -f "$APP/Contents/MacOS/libtrackr_webview.dylib" ]; then
  install -m 755 "$APP/Contents/MacOS/libtrackr_webview.dylib" "$STAGE/trackr/bin/libtrackr_webview.dylib"
fi
if [ -n "${SQLITE_BASE:-}" ] && [ -f "$APP/Contents/MacOS/$SQLITE_BASE" ]; then
  install -m 755 "$APP/Contents/MacOS/$SQLITE_BASE" "$STAGE/trackr/bin/$SQLITE_BASE"
  install_name_tool -change "$SQLITE_DEP" "@executable_path/$SQLITE_BASE" "$STAGE/trackr/bin/trackr"
fi
if command -v codesign >/dev/null 2>&1; then
  for bin in "$STAGE/trackr/bin/"*; do
    [ -f "$bin" ] && codesign --force --sign - "$bin"
  done
fi
TARBALL="$DIST/Trackr-macos-${ARCH}.tar.gz"
tar -C "$STAGE" -czf "$TARBALL" trackr
echo "wrote $TARBALL"

SERVER_STAGE="$ROOT/build/stage-macos-server"
rm -rf "$SERVER_STAGE"
mkdir -p "$SERVER_STAGE"
install -m 755 "$STAGE/trackr/bin/trackr" "$SERVER_STAGE/trackr"
if [ -n "${SQLITE_BASE:-}" ] && [ -f "$STAGE/trackr/bin/$SQLITE_BASE" ]; then
  install -m 755 "$STAGE/trackr/bin/$SQLITE_BASE" "$SERVER_STAGE/$SQLITE_BASE"
fi
SERVER_TAR="$DIST/trackr-server-macos-${ARCH}.tar.gz"
tar -C "$SERVER_STAGE" -czf "$SERVER_TAR" .
echo "wrote $SERVER_TAR"
