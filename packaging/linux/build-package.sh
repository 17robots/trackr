#!/usr/bin/env bash
# Builds downloadable Linux packages in build/dist/:
#   - Trackr-linux-<arch>.tar.gz   (single-file trackr-desktop + headless trackr + install.sh + icon + .trackr MIME)
#   - Trackr-linux-<arch>.AppImage (when appimagetool is on PATH or DOWNLOAD_APPIMAGETOOL=1)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ARCH="$(uname -m)"
DIST="$ROOT/build/dist"
STAGE="$ROOT/build/stage-linux"

mkdir -p "$DIST"
rm -rf "$STAGE"
mkdir -p "$STAGE/trackr/bin" "$STAGE/trackr/share/applications" "$STAGE/trackr/share/mime/packages" \
  "$STAGE/trackr/share/icons/hicolor/scalable/apps" \
  "$STAGE/trackr/share/icons/hicolor/256x256/apps"

[ -x "$ROOT/build/trackr-desktop" ] || { echo "build/trackr-desktop missing; run just build-all build-desktop first"; exit 1; }
[ -x "$ROOT/build/trackr" ] || { echo "build/trackr missing; run just build-all first"; exit 1; }

install -m 755 "$ROOT/build/trackr-desktop" "$STAGE/trackr/bin/trackr-desktop"
install -m 755 "$ROOT/build/trackr" "$STAGE/trackr/bin/trackr"
install -m 644 "$ROOT/desktop/trackr.desktop" "$STAGE/trackr/share/applications/trackr.desktop"
install -m 644 "$ROOT/desktop/trackr-mime.xml" "$STAGE/trackr/share/mime/packages/trackr.xml"
install -m 644 "$ROOT/desktop/assets/trackr.svg" "$STAGE/trackr/share/icons/hicolor/scalable/apps/trackr.svg"
install -m 644 "$ROOT/desktop/assets/trackr-256.png" "$STAGE/trackr/share/icons/hicolor/256x256/apps/trackr.png"

cat >"$STAGE/trackr/install.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
PREFIX="${PREFIX:-$HOME/.local}"
HERE="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$PREFIX/bin" "$PREFIX/share/applications" "$PREFIX/share/mime/packages" \
  "$PREFIX/share/icons/hicolor/scalable/apps" "$PREFIX/share/icons/hicolor/256x256/apps"
install -m 755 "$HERE/bin/trackr-desktop" "$PREFIX/bin/trackr-desktop"
install -m 755 "$HERE/bin/trackr" "$PREFIX/bin/trackr"
sed "s|^Exec=trackr-desktop|Exec=$PREFIX/bin/trackr-desktop|" "$HERE/share/applications/trackr.desktop" > "$PREFIX/share/applications/trackr.desktop"
chmod 644 "$PREFIX/share/applications/trackr.desktop"
install -m 644 "$HERE/share/mime/packages/trackr.xml" "$PREFIX/share/mime/packages/trackr.xml"
install -m 644 "$HERE/share/icons/hicolor/scalable/apps/trackr.svg" "$PREFIX/share/icons/hicolor/scalable/apps/trackr.svg"
install -m 644 "$HERE/share/icons/hicolor/256x256/apps/trackr.png" "$PREFIX/share/icons/hicolor/256x256/apps/trackr.png"
command -v update-desktop-database >/dev/null && update-desktop-database "$PREFIX/share/applications" 2>/dev/null || true
command -v update-mime-database >/dev/null && update-mime-database "$PREFIX/share/mime" 2>/dev/null || true
command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -f -t "$PREFIX/share/icons/hicolor" 2>/dev/null || true
echo "Installed Trackr to $PREFIX."
echo "Launch Trackr from your app menu, or run: $PREFIX/bin/trackr-desktop"
EOF
chmod +x "$STAGE/trackr/install.sh"

TARBALL="$DIST/Trackr-linux-${ARCH}.tar.gz"
tar -C "$STAGE" -czf "$TARBALL" trackr
echo "wrote $TARBALL"

# Standalone headless server/CLI binary archive
SERVER_TAR="$DIST/trackr-server-linux-${ARCH}.tar.gz"
tar -C "$ROOT/build" -czf "$SERVER_TAR" trackr
echo "wrote $SERVER_TAR"

# Optional AppImage build
APPIMAGETOOL="$(command -v appimagetool || true)"
if [ -z "$APPIMAGETOOL" ] && [ "${DOWNLOAD_APPIMAGETOOL:-0}" = "1" ]; then
  APPIMAGETOOL="$STAGE/appimagetool"
  curl -fsSL "https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-${ARCH}.AppImage" -o "$APPIMAGETOOL"
  chmod +x "$APPIMAGETOOL"
fi

if [ -n "$APPIMAGETOOL" ]; then
  APPDIR="$STAGE/Trackr.AppDir"
  mkdir -p "$APPDIR/usr/bin"
  install -m 755 "$ROOT/build/trackr-desktop" "$APPDIR/usr/bin/trackr-desktop"
  install -m 644 "$ROOT/desktop/assets/trackr-256.png" "$APPDIR/trackr.png"
  ln -sf trackr.png "$APPDIR/.DirIcon"
  cat >"$APPDIR/trackr.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Name=Trackr
Comment=Notes, collections and trackers in a vault you own
Exec=trackr-desktop %f
Icon=trackr
Terminal=false
Categories=Office;Utility;
MimeType=application/x-trackr-vault;
StartupWMClass=trackr
EOF
  cat >"$APPDIR/AppRun" <<'EOF'
#!/usr/bin/env bash
HERE="$(dirname "$(readlink -f "$0")")"
exec "$HERE/usr/bin/trackr-desktop" "$@"
EOF
  chmod +x "$APPDIR/AppRun"
  APPIMAGE="$DIST/Trackr-linux-${ARCH}.AppImage"
  ARCH="$ARCH" "$APPIMAGETOOL" --appimage-extract-and-run "$APPDIR" "$APPIMAGE"
  chmod +x "$APPIMAGE"
  echo "wrote $APPIMAGE"
else
  echo "skipping AppImage (appimagetool not installed; set DOWNLOAD_APPIMAGETOOL=1 to fetch it)"
fi
