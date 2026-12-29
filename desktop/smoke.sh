#!/usr/bin/env bash
# Smoke test for trackr-desktop, run inside a private headless compositor
# (gamescope) so it never touches the user's display. HOME and the XDG
# folders point into a throwaway folder, so the app never sees the user's
# own vaults. The window is driven through WebKit's remote inspector
# (desktop/inspect.ts). Checks that:
#   1. with no vault given, the app serves a fresh vaults folder and shows
#      its first vault, and "New vault" in the switcher makes another there;
#   2. the switcher offers "Keep offline copy" for a vault on another server
#      (a throwaway --vaults server with an account), and keeping one lists
#      the copy under This computer;
#   3. killing the app outright stops its server (the --parent-pid watch);
#   4. a .trackr file opens that vault, with its folder's other vaults
#      listed too; a file name a vault can't have, or one another file's
#      vault name takes, is refused, and the window says why;
#   5. with ~/Trackr/Personal.trackr (the earlier default) and no vault
#      given, the app serves ~/Trackr and opens it as the vault personal.
# Skips (exit 0) when gamescope isn't installed.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
app="$here/build/trackr-desktop"
trackr="$here/build/trackr"
if ! command -v gamescope >/dev/null; then echo "desktop smoke: SKIP (no gamescope)"; exit 0; fi
[ -x "$app" ] && [ -x "$trackr" ] || { echo "desktop smoke: build first (just build-desktop)"; exit 1; }
command -v bun >/dev/null || { echo "desktop smoke: needs bun (mise exec -- just test-desktop)"; exit 1; }

tmp="$(mktemp -d)"
trap 'pkill -P $$ >/dev/null 2>&1 || true; wait 2>/dev/null || true; rm -rf "$tmp"' EXIT
mkdir -p "$tmp/home" "$tmp/data" "$tmp/cache" "$tmp/config"
sandbox=(env HOME="$tmp/home" XDG_DATA_HOME="$tmp/data" XDG_CACHE_HOME="$tmp/cache" XDG_CONFIG_HOME="$tmp/config")

fail() {
  echo "desktop smoke: FAIL ($1)"
  for f in "$tmp"/*.log; do echo "--- $f"; grep -v '^\[gamescope\]' "$f" | tail -20; done
  exit 1
}

listening() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

# A free port for test servers (27970-27999).
free_port() {
  for p in $(seq 27970 27999); do
    if ! listening "$p"; then echo "$p"; return 0; fi
  done
  return 1
}

# Starts the app in its own compositor with the given arguments; sets
# $launched and $inspector.
open_window() {
  local name="$1"
  shift
  inspector="$(free_port)" || fail "no free port for the inspector"
  env -u DISPLAY -u WAYLAND_DISPLAY -u WAYLAND_SOCKET -u NIRI_SOCKET \
    timeout 120 gamescope --backend headless -W 1280 -H 820 -- \
    "${sandbox[@]}" WEBKIT_INSPECTOR_HTTP_SERVER="127.0.0.1:$inspector" \
    "$app" "$@" >"$tmp/$name.log" 2>&1 &
  launched=$!
}

# open_window, then waits for the app's local server; sets $port.
launch() {
  local name="$1"
  open_window "$@"
  port=""
  for _ in $(seq 1 300); do
    port="$(sed -n 's/.*local server on port \([0-9]*\).*/\1/p' "$tmp/$name.log" | head -1)"
    [ -n "$port" ] && listening "$port" && return 0
    sleep 0.1
  done
  fail "$name: no local server"
}

# Runs JavaScript in the window and prints its value as JSON.
js() { bun "$here/desktop/inspect.ts" "$inspector" "$1"; }
act() { js "$1" >/dev/null || fail "running $1"; }
# Waits (up to 30 s) for a JavaScript condition to be true in the window.
until_js() {
  for _ in $(seq 1 150); do
    [ "$(js "$2" 2>/dev/null || true)" = "true" ] && return 0
    sleep 0.2
  done
  fail "$1"
}
set_input() {
  act "(() => { const i = document.querySelector('$1'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '$2'); i.dispatchEvent(new Event('input', { bubbles: true })); })()"
}
vault_shown() { echo "document.querySelector('.vault-name')?.textContent === '$1' && location.pathname === '$2'"; }

# 1. No vault given: a fresh vaults folder, its first vault, and New vault.
vaults="$tmp/data/trackr/vaults"
launch fresh
[ -d "$vaults" ] || fail "the vaults folder was not made"
until_js "the window shows the first vault" "$(vault_shown Personal /v/personal/)"
until_js "a new vault invites a first page" "document.querySelector('.empty-state')?.textContent?.includes('Create your first page') ?? false"
act "document.querySelector('.vault-trigger').click()"
until_js "This computer offers New vault" "!!document.querySelector('.vault-new')"
act "document.querySelector('.vault-new').click()"
until_js "the name field opens" "!!document.querySelector('.vault-new-name')"
set_input .vault-new-name "Smoke Notes"
sleep 0.2
act "document.querySelector('.vault-new-form button[type=submit]').click()"
until_js "the new vault opens" "$(vault_shown 'Smoke Notes' /v/smoke-notes/)"
[ -f "$vaults/smoke-notes.trackr" ] || fail "the new vault is not in the vaults folder"
echo "desktop smoke: fresh folder served on port $port; New vault made smoke-notes.trackr there"

# 2. Another server's vault: open online in-place (staying on local desktop origin),
#    keep an offline copy, and open an arbitrary external .trackr file via + Open file.
remote_dir="$tmp/remote"
TRACKR_PASSWORD=ann-password "${sandbox[@]}" "$trackr" user add "$remote_dir" ann --admin >/dev/null
rport="$(free_port)" || fail "no free port for the remote server"
"${sandbox[@]}" "$trackr" serve --vaults "$remote_dir" --port "$rport" --no-ui >"$tmp/remote.log" 2>&1 &
for _ in $(seq 1 100); do listening "$rport" && break; sleep 0.1; done
remote="http://localhost:$rport"
token="$(curl -s -X POST -H 'Content-Type: application/json' -d '{"username":"ann","password":"ann-password"}' "$remote/api/v1/auth/login" | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')"
[ -n "$token" ] || fail "signing in to the remote server"
curl -sf -X POST -H "Authorization: Bearer $token" -H 'Content-Type: application/json' -d '{"name":"Team Remote"}' "$remote/api/v1/vaults" >/dev/null
act "localStorage.setItem('trackr.vaults.v1', JSON.stringify([{ label: 'remote', url: '$remote' }])); localStorage.setItem('trackr.serverTokens.v1', JSON.stringify({ '$remote': '$token' })); location.reload()"
until_js "the window reloads" "$(vault_shown 'Smoke Notes' /v/smoke-notes/)"
act "document.querySelector('.vault-trigger').click()"
remote_group=".vault-server-group[data-server=\"$remote\"]"
until_js "the remote server lists both vaults" "document.querySelectorAll('$remote_group .vault-keep-copy').length === 2"

# 2a. Open Team Remote online-only: desktop stays on 127.0.0.1:$port with This computer still at top.
act "document.querySelector('$remote_group .vault-row[data-vault=\"team-remote\"]').click()"
until_js "remote vault opens in-place on local origin" "document.querySelector('.vault-name')?.textContent === 'Team Remote' && location.origin === 'http://127.0.0.1:$port'"
act "document.querySelector('.vault-trigger').click()"
until_js "This computer stays available while viewing remote vault" "!!document.querySelector('.vault-server-group[data-server=\"http://127.0.0.1:$port\"]') && document.querySelectorAll('$remote_group .vault-keep-copy').length === 2"

# 2b. Keep an offline copy of remote's personal vault while viewing remote.
act "document.querySelector('$remote_group .vault-row[data-vault=\"personal\"]').closest('.vault-row-wrap').querySelector('.vault-keep-copy').click()"
until_js "the copy is listed under This computer" "!!document.querySelector('.vault-server-group[data-server=\"http://127.0.0.1:$port\"] .vault-row[data-vault=\"personal-2\"]')"
[ -f "$vaults/personal-2.trackr" ] || fail "the copy is not in the vaults folder"
echo "desktop smoke: opened remote vault in-place on local origin and kept offline copy personal-2"

# 2c. Open an arbitrary external .trackr file via + Open file and unlink it (keeping file on disk).
ext_dir="$tmp/external"
mkdir -p "$ext_dir"
"${sandbox[@]}" "$trackr" init "$ext_dir/fieldnotes.trackr" --name "Field Notes" >/dev/null
act "document.querySelector('.vault-open-file').click()"
until_js "the open-file input shows" "!!document.querySelector('.vault-open-path')"
set_input .vault-open-path "$ext_dir/fieldnotes.trackr"
sleep 0.2
act "document.querySelector('.vault-open-form button[type=submit]').click()"
until_js "external vault opens" "$(vault_shown 'Field Notes' /v/fieldnotes/)"
act "document.querySelector('.vault-trigger').click()"
until_js "external vault offers Remove from list" "!!document.querySelector('.vault-unlink')"
act "document.querySelector('.vault-unlink').click()"
until_js "unlinking returns to local vault" "document.querySelector('.vault-name')?.textContent !== 'Field Notes'"
[ -f "$ext_dir/fieldnotes.trackr" ] || fail "unlinking deleted the external .trackr file"
echo "desktop smoke: opened external .trackr file in-app and unlinked cleanly without deleting it"

# Switch back to Team Remote before killing so .trackr-desktop.json saves it as last_vault.
act "document.querySelector('.vault-trigger').click()"
until_js "remote group shows Team Remote" "!!document.querySelector('$remote_group .vault-row[data-vault=\"team-remote\"]')"
act "document.querySelector('$remote_group .vault-row[data-vault=\"team-remote\"]').click()"
until_js "back on Team Remote" "document.querySelector('.vault-name')?.textContent === 'Team Remote'"
sleep 0.3
[ -f "$vaults/.trackr-desktop.json" ] || fail ".trackr-desktop.json was not written"
grep -q "team-remote" "$vaults/.trackr-desktop.json" || fail ".trackr-desktop.json missing last_vault"

# 3. Killing the app outright stops its server.
pid="$(pgrep -f "^$app\$" | head -1)"
[ -n "$pid" ] || fail "can't find the app's process"
kill -9 "$pid"
stopped=""
for _ in $(seq 1 50); do
  if ! listening "$port"; then stopped=1; break; fi
  sleep 0.1
done
[ -n "$stopped" ] || fail "server still running after the app was killed"
# (gamescope may crash as its only client dies; that is not the app's doing.)
wait "$launched" 2>/dev/null || true
echo "desktop smoke: the server stopped after the app was killed"

# 3b. Relaunching after wiping browser storage restores saved servers, tokens, and last open remote vault from disk.
rm -rf "$tmp/cache" "$tmp/data/webkitgtk"
mkdir -p "$tmp/cache"
launch persist
until_js "relaunch restored Team Remote from .trackr-desktop.json" "document.querySelector('.vault-name')?.textContent === 'Team Remote' && location.origin === 'http://127.0.0.1:$port'"
act "document.querySelector('.vault-trigger').click()"
until_js "relaunch restored signed-in remote server" "!!document.querySelector('$remote_group .vault-row[data-vault=\"team-remote\"]')"
pid="$(pgrep -f "^$app\$" | head -1)"
[ -n "$pid" ] && kill "$pid"
wait "$launched" 2>/dev/null || true
echo "desktop smoke: relaunch restored saved server, token, and last remote vault from .trackr-desktop.json"

# 4. A vault file opens that vault in its folder; the folder's others are listed.
files="$tmp/files"
mkdir -p "$files"
"${sandbox[@]}" "$trackr" init "$files/notes.trackr" --name Notes >/dev/null
"${sandbox[@]}" "$trackr" init "$files/other.trackr" --name Other >/dev/null
launch file "$files/notes.trackr"
grep -Eq "opening $files \((in-process )?local server" "$tmp/file.log" || fail "the file's folder is not what is served"
until_js "the window shows the vault" "$(vault_shown Notes /v/notes/)"
act "document.querySelector('.vault-trigger').click()"
until_js "the folder's other vault is listed" "['notes', 'other'].every((n) => !!document.querySelector('.vault-server-group[data-server=\"http://127.0.0.1:$port\"] .vault-row[data-vault=\"' + n + '\"]'))"
pid="$(pgrep -f "^$app $files/notes.trackr\$" | head -1)"
[ -n "$pid" ] && kill "$pid"
wait "$launched" 2>/dev/null || true
cp "$files/other.trackr" "$files/Other Notes.trackr"
if env -u DISPLAY -u WAYLAND_DISPLAY -u WAYLAND_SOCKET -u NIRI_SOCKET "${sandbox[@]}" "$app" "$files/Other Notes.trackr" >"$tmp/badname.log" 2>&1; then
  fail "a file name a vault can't have was opened"
fi
grep -q "vault file names use" "$tmp/badname.log" || fail "no reason given for the refused file name"
# Notes.trackr would be the vault notes, which notes.trackr already is.
cp "$files/notes.trackr" "$files/Notes.trackr"
open_window clash "$files/Notes.trackr"
until_js "the window says why the file can't open" "document.querySelector('.problem')?.textContent?.includes('same vault name (notes)') ?? false"
pid="$(pgrep -f "^$app $files/Notes.trackr\$" | head -1)"
[ -n "$pid" ] && kill "$pid"
wait "$launched" 2>/dev/null || true
grep -q "local server on port" "$tmp/clash.log" && fail "a refused file started a server"
echo "desktop smoke: a vault file opens in its folder; bad and clashing file names are refused, in the window too"

# 5. The earlier default: ~/Trackr/Personal.trackr opens with no vault given.
earlier="$tmp/home/Trackr"
mkdir -p "$earlier/Personal.trackr.backups"
"${sandbox[@]}" "$trackr" init "$earlier/Personal.trackr" --name Personal >/dev/null
launch earlier
grep -Eq "opening $earlier \((in-process )?local server" "$tmp/earlier.log" || fail "~/Trackr is not what is served"
until_js "the window shows the earlier vault" "$(vault_shown Personal /v/personal/)"
[ ! -e "$earlier/personal.trackr" ] || fail "a lowercase file appeared beside Personal.trackr"
pid="$(pgrep -f "^$app\$" | head -1)"
[ -n "$pid" ] && kill "$pid"
wait "$launched" 2>/dev/null || true

# 6. Single-file portability: copy ONLY trackr-desktop to an empty folder (no trackr binary, no web/dist).
solo="$tmp/solo"
mkdir -p "$solo"
cp "$app" "$solo/trackr-desktop"
app="$solo/trackr-desktop"
launch solo "$tmp/solo-vaults"
until_js "standalone single binary serves embedded UI" "$(vault_shown Personal /v/personal/)"
pid="$(pgrep -f "^$app $tmp/solo-vaults\$" | head -1)"
[ -n "$pid" ] && kill "$pid"
wait "$launched" 2>/dev/null || true
echo "desktop smoke: PASS (all checks including remote-in-place, + Open file, ~/Trackr, and single-file standalone)"
