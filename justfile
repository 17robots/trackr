set shell := ["bash", "-euo", "pipefail", "-c"]
dyn := env('DYN', 'mise exec -- dyn')

# Ensure server/ui_bundle.bin exists for #load("ui_bundle.bin")
ensure-ui-bundle:
    bun web/scripts/pack-ui.ts --empty-if-missing

# Check all Dyn packages
check: ensure-ui-bundle
    {{dyn}} check .
    {{dyn}} check desktop

# Run Dyn unit tests
test: ensure-ui-bundle
    {{dyn}} test core
    {{dyn}} test server
    {{dyn}} test cli

# Build the trackr binary (atomic swap so a running server isn't disrupted)
build: ensure-ui-bundle
    mkdir -p build
    {{dyn}} build . --output build/trackr.new
    mv -f build/trackr.new build/trackr

# Build frontend production bundle and pack it into server/ui_bundle.bin
build-web:
    [ -d web/node_modules ] || (cd web && bun install)
    cd web && bun run build
    bun web/scripts/pack-ui.ts

# Build both backend binary and frontend static bundle
build-all: build-web build

# Run browser E2E regression tests (spins up an isolated binary + Chromium)
test-e2e: build-all
    cd web && bun run test:e2e

# Run backend + frontend + mobile unit + browser E2E tests
test-all: test
    cd web && bun run typecheck && bun run test
    cd mobile && bun run typecheck && bun test
    just test-e2e

# Build optimized release binary
release: ensure-ui-bundle
    mkdir -p build
    {{dyn}} build . --release --output build/trackr.new
    mv -f build/trackr.new build/trackr

# Build the desktop app (Linux: GTK 3 + WebKitGTK 4.1) next to build/trackr
build-desktop: ensure-ui-bundle
    mkdir -p build
    {{dyn}} build desktop --output build/trackr-desktop.new
    mv -f build/trackr-desktop.new build/trackr-desktop

# Build optimized release desktop app next to build/trackr
build-desktop-release: ensure-ui-bundle
    mkdir -p build
    {{dyn}} build desktop --release --output build/trackr-desktop.new
    mv -f build/trackr-desktop.new build/trackr-desktop

# (vault=FOLDER serves that folder; vault=FOLDER/NAME.trackr also opens that vault)
# Open the desktop app on this computer's vaults (starts and stops its own --vaults server)
desktop vault="": build-all build-desktop
    ./build/trackr-desktop {{ if vault != "" { quote(vault) } else { "" } }}

# (fresh folder + New vault, Keep offline copy from another server, a vault file; throwaway folders)
# Headless smoke test of the desktop app (private gamescope display; skips without gamescope)
test-desktop: build-all build-desktop
    ./desktop/smoke.sh

# Install the desktop app for this user (optimized single-file binaries, icon, .trackr MIME, app menu entry)
install-desktop prefix=(env('HOME') / ".local"): build-web release build-desktop-release
    mkdir -p "{{prefix}}/bin" "{{prefix}}/share/applications" "{{prefix}}/share/mime/packages" \
      "{{prefix}}/share/icons/hicolor/scalable/apps" "{{prefix}}/share/icons/hicolor/256x256/apps"
    install -m 755 build/trackr build/trackr-desktop packaging/trackr-quick-capture "{{prefix}}/bin/"
    PREFIX="{{prefix}}" awk '{ if ($0 ~ /^Exec=trackr-desktop/) { sub(/^Exec=trackr-desktop/, ""); printf "Exec=\"%s/bin/trackr-desktop\"%s\n", ENVIRON["PREFIX"], $0 } else print }' desktop/trackr.desktop > "{{prefix}}/share/applications/trackr.desktop"
    chmod 644 "{{prefix}}/share/applications/trackr.desktop"
    install -m 644 desktop/trackr-mime.xml "{{prefix}}/share/mime/packages/trackr.xml"
    install -m 644 desktop/assets/trackr.svg "{{prefix}}/share/icons/hicolor/scalable/apps/trackr.svg"
    install -m 644 desktop/assets/trackr-256.png "{{prefix}}/share/icons/hicolor/256x256/apps/trackr.png"
    @command -v update-desktop-database >/dev/null && update-desktop-database "{{prefix}}/share/applications" 2>/dev/null || true
    @command -v update-mime-database >/dev/null && update-mime-database "{{prefix}}/share/mime" 2>/dev/null || true
    @command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -f -t "{{prefix}}/share/icons/hicolor" 2>/dev/null || true
    @echo "Installed. Launch Trackr from your app menu, double-click any .trackr file, or run trackr-desktop."

# Build downloadable Linux packages (tar.gz + AppImage when appimagetool is available) into build/dist/
package-linux: build-web release build-desktop-release
    ./packaging/linux/build-package.sh

# Start the native Expo mobile app (connects to Trackr over Tailscale/LAN)
mobile-start:
    cd mobile && bun install && bun start

# Typecheck and test the native Expo mobile app
mobile-check:
    cd mobile && bun run typecheck && bun test

# Initialize a dev workspace and start the server (serves built UI at http://127.0.0.1:{{port}}).
# host=0.0.0.0 lets other computers in (needs `./build/trackr token new {{db}}` first).
serve db=".local-data/dev.trackr" port="7331" host="127.0.0.1": build-all
    mkdir -p "$(dirname "{{db}}")"
    ./build/trackr serve "{{db}}" --port "{{port}}" --host "{{host}}"

# Open Trackr in the default browser (starts server if not already listening)
open db=".local-data/dev.trackr" port="7331":
    @if ! curl -sf "http://127.0.0.1:{{port}}/api/v1/meta" >/dev/null 2>&1; then \
      [ -x ./build/trackr ] || { echo "build/trackr not found. Run 'just build-all' first." >&2; exit 1; }; \
      mkdir -p "$(dirname "{{db}}")"; \
      echo "Starting Trackr on http://127.0.0.1:{{port}} ..."; \
      STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/trackr"; \
      mkdir -p "$STATE_DIR"; \
      nohup ./build/trackr serve "{{db}}" --port "{{port}}" >"$STATE_DIR/trackr-{{port}}.log" 2>&1 & \
      for i in 1 2 3 4 5 6 7 8 9 10; do curl -sf "http://127.0.0.1:{{port}}/api/v1/meta" >/dev/null 2>&1 && break; sleep 0.2; done; \
    fi
    @(xdg-open "http://127.0.0.1:{{port}}" >/dev/null 2>&1 || open "http://127.0.0.1:{{port}}" >/dev/null 2>&1 || echo "Open http://127.0.0.1:{{port}}")

# Install a systemd --user service so Trackr stays running automatically on login
install-service db=(env('HOME') / ".local/share/trackr/personal.trackr") port="7331": build-all
    mkdir -p "$HOME/.config/systemd/user" "$(dirname "{{db}}")"
    printf '[Unit]\nDescription=Trackr Local Workspace Server\nAfter=network.target\n\n[Service]\nType=simple\nWorkingDirectory="%s"\nExecStart="%s/build/trackr" serve "%s" --port "%s"\nRestart=on-failure\nRestartSec=2\n\n[Install]\nWantedBy=default.target\n' "$(pwd)" "$(pwd)" "{{db}}" "{{port}}" > "$HOME/.config/systemd/user/trackr.service"
    systemctl --user daemon-reload
    systemctl --user enable trackr.service
    @if systemctl --user is-active --quiet trackr.service; then \
      systemctl --user restart trackr.service; \
      echo "Updated & restarted trackr.service at http://127.0.0.1:{{port}}"; \
    elif curl -sf "http://127.0.0.1:{{port}}/api/v1/meta" >/dev/null 2>&1; then \
      echo "Installed & enabled trackr.service (not started yet because another server is already listening on :{{port}}). Stop your manual server and run: systemctl --user start trackr.service"; \
    else \
      systemctl --user start trackr.service; \
      echo "Installed & started trackr.service at http://127.0.0.1:{{port}}"; \
    fi

# Run the native Trackr MCP server (stdio) against a running Trackr server or local vault
mcp url="http://127.0.0.1:7331" profile="core": build
    ./build/trackr mcp --url "{{url}}" --profile "{{profile}}"

# Sync vendored dyn-orm from sibling ../dyn/dyn-orm
sync-orm:
    @[ -d ../dyn/dyn-orm ] || { echo "Error: sibling ../dyn/dyn-orm directory not found" >&2; exit 1; }
    rm -rf deps/dyn_orm/orm deps/dyn_orm/sqlite
    cp -r ../dyn/dyn-orm/orm ../dyn/dyn-orm/sqlite deps/dyn_orm/

# Format all Dyn sources
fmt:
    {{dyn}} fmt main.dyn
    {{dyn}} fmt core
    {{dyn}} fmt server
    {{dyn}} fmt cli
    {{dyn}} fmt desktop

# Lint TypeScript/TSX across web, mobile, shared, and MCP with Biome + check Dyn formatting
lint:
    bunx @biomejs/biome lint .
    {{dyn}} fmt --check desktop
