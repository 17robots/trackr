#!/usr/bin/env bash
# Smoke test for trackr-desktop, run inside a private headless compositor
# (gamescope) so it never touches the user's display. Checks that:
#   1. the app starts a local server for the vault and the window loads the UI
#      (the page saves its settings in WebKit's local storage), and
#   2. killing the app outright stops its server (the --parent-pid watch).
# Skips (exit 0) when gamescope isn't installed.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
app="$here/build/trackr-desktop"
if ! command -v gamescope >/dev/null; then echo "desktop smoke: SKIP (no gamescope)"; exit 0; fi
[ -x "$app" ] && [ -x "$here/build/trackr" ] || { echo "desktop smoke: build first (just build-desktop)"; exit 1; }

tmp="$(mktemp -d)"
trap 'pkill -P $$ >/dev/null 2>&1 || true; wait 2>/dev/null || true; rm -rf "$tmp"' EXIT
mkdir -p "$tmp/data" "$tmp/cache" "$tmp/config"
vault="$tmp/smoke.trackr"

env -u DISPLAY -u WAYLAND_DISPLAY -u WAYLAND_SOCKET -u NIRI_SOCKET \
  timeout 60 gamescope --backend headless -W 1280 -H 820 -- \
  env XDG_DATA_HOME="$tmp/data" XDG_CACHE_HOME="$tmp/cache" XDG_CONFIG_HOME="$tmp/config" \
  "$app" "$vault" >"$tmp/app.log" 2>&1 &

port=""
for _ in $(seq 1 300); do
  port="$(sed -n 's/.*local server on port \([0-9]*\).*/\1/p' "$tmp/app.log" | head -1)"
  [ -n "$port" ] && ls "$tmp/data/trackr/localstorage/"*"_${port}.localstorage" >/dev/null 2>&1 && break
  sleep 0.1
done
[ -n "$port" ] || { cat "$tmp/app.log"; echo "desktop smoke: FAIL (no local server)"; exit 1; }
ls "$tmp/data/trackr/localstorage/"*"_${port}.localstorage" >/dev/null 2>&1 \
  || { cat "$tmp/app.log"; echo "desktop smoke: FAIL (the UI never loaded)"; exit 1; }
echo "desktop smoke: window loaded the UI from the local server on port $port"

pid="$(pgrep -f "^$app $vault" | head -1)"
kill -9 "$pid"
for _ in $(seq 1 50); do
  if ! (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
    echo "desktop smoke: PASS (server stopped after the app was killed)"
    exit 0
  fi
  sleep 0.1
done
echo "desktop smoke: FAIL (server still running after the app was killed)"
exit 1
