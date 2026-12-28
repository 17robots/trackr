# Trackr Web Clipper (Manifest V3)

Clip any webpage, highlight, or bookmark directly into your local (`trackr-desktop` / `trackr serve`) or self-hosted Trackr vault.

## Load Unpacked (Chrome / Edge / Brave)

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select this `extensions/web-clipper` directory.
3. Click the extension icon → **Settings** → set your Trackr server URL (default `http://127.0.0.1:7331`) and optional `tka_…` API key (for remote servers).

## Load Temporary Add-on (Firefox)

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and select `extensions/web-clipper/manifest.json`.
