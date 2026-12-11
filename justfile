set shell := ["bash", "-euo", "pipefail", "-c"]
dyn := env('DYN', 'mise exec -- dyn')

# Check all Dyn packages
check:
    {{dyn}} check .

# Run Dyn unit tests
test:
    {{dyn}} test core

# Build the trackr binary (atomic swap so a running server isn't disrupted)
build:
    mkdir -p build
    {{dyn}} build . --output build/trackr.new
    mv -f build/trackr.new build/trackr

# Build frontend production bundle (served automatically by ./build/trackr at /)
build-web:
    cd web && bun run build

# Build both backend binary and frontend static bundle
build-all: build-web build

# Run browser E2E regression tests (spins up an isolated binary + Chromium)
test-e2e: build-all
    cd web && bun run test:e2e

# Run backend + frontend unit + browser E2E tests
test-all: test
    cd web && bun run typecheck && bun run test
    just test-e2e

# Build optimized release binary
release:
    mkdir -p build
    {{dyn}} build . --release --output build/trackr

# Build the desktop app (Linux: GTK 3 + WebKitGTK 4.1) next to build/trackr
build-desktop:
    mkdir -p build
    {{dyn}} build desktop --output build/trackr-desktop.new
    mv -f build/trackr-desktop.new build/trackr-desktop

# (vault=FOLDER serves that folder; vault=FOLDER/NAME.trackr also opens that vault)
# Open the desktop app on this computer's vaults (starts and stops its own --vaults server)
desktop vault="": build-all build-desktop
    ./build/trackr-desktop {{vault}}

# (fresh folder + New vault, Keep offline copy from another server, a vault file; throwaway folders)
# Headless smoke test of the desktop app (private gamescope display; skips without gamescope)
test-desktop: build-all build-desktop
    ./desktop/smoke.sh

# Install the desktop app for this user (PREFIX/bin, PREFIX/share/trackr/web, app menu entry)
install-desktop prefix=(env('HOME') / ".local"): build-all build-desktop
    mkdir -p "{{prefix}}/bin" "{{prefix}}/share/trackr" "{{prefix}}/share/applications"
    install -m 755 build/trackr build/trackr-desktop "{{prefix}}/bin/"
    rm -rf "{{prefix}}/share/trackr/web.new" && cp -r web/dist "{{prefix}}/share/trackr/web.new"
    rm -rf "{{prefix}}/share/trackr/web" && mv "{{prefix}}/share/trackr/web.new" "{{prefix}}/share/trackr/web"
    install -m 644 desktop/trackr.desktop "{{prefix}}/share/applications/trackr.desktop"
    @echo "Installed. Launch Trackr from your app menu, or run trackr-desktop [FOLDER or VAULT]."

# Initialize a dev workspace and start the server (serves built UI at http://127.0.0.1:{{port}}).
# host=0.0.0.0 lets other computers in (needs `./build/trackr token new {{db}}` first).
serve db="dev.trackr" port="7331" host="127.0.0.1": build-all
    ./build/trackr serve {{db}} --port {{port}} --host {{host}}

# Open Trackr in the default browser (starts server if not already listening)
open db="dev.trackr" port="7331":
    @if ! curl -sf "http://127.0.0.1:{{port}}/api/v1/meta" >/dev/null 2>&1; then \
      echo "Starting Trackr on http://127.0.0.1:{{port}} ..."; \
      nohup ./build/trackr serve {{db}} --port {{port}} >/tmp/trackr-{{port}}.log 2>&1 & \
      for i in 1 2 3 4 5 6 7 8 9 10; do curl -sf "http://127.0.0.1:{{port}}/api/v1/meta" >/dev/null 2>&1 && break; sleep 0.2; done; \
    fi
    @(xdg-open "http://127.0.0.1:{{port}}" >/dev/null 2>&1 || open "http://127.0.0.1:{{port}}" >/dev/null 2>&1 || echo "Open http://127.0.0.1:{{port}}")

# Install a systemd --user service so Trackr stays running automatically on login
install-service db="dev.trackr" port="7331": build-all
    mkdir -p "$HOME/.config/systemd/user"
    printf '[Unit]\nDescription=Trackr Local Workspace Server\nAfter=network.target\n\n[Service]\nType=simple\nWorkingDirectory=%s\nExecStart=%s/build/trackr serve %s --port %s\nRestart=on-failure\nRestartSec=2\n\n[Install]\nWantedBy=default.target\n' "$(pwd)" "$(pwd)" "{{db}}" "{{port}}" > "$HOME/.config/systemd/user/trackr.service"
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

# Run the Trackr MCP server (stdio) against a running Trackr server
mcp url="http://127.0.0.1:7331":
    TRACKR_URL={{url}} bun mcp/trackr-mcp.ts

# Sync vendored dyn-orm from sibling ../dyn/dyn-orm
sync-orm:
    rm -rf deps/dyn_orm/orm deps/dyn_orm/sqlite
    cp -r ../dyn/dyn-orm/orm ../dyn/dyn-orm/sqlite deps/dyn_orm/

# Format all Dyn sources
fmt:
    {{dyn}} fmt main.dyn core server cli
