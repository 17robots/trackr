# Trackr Web Clipper (Manifest V3)

Clip any webpage, highlight, or bookmark as clean Markdown directly into your local (`trackr-desktop`, `trackr serve`, `trackr serve --vaults`) or self-hosted Trackr vault.

## Features

- **Multi-Vault & Multi-Workspace**: Automatically probes `/api/v1/meta` (and `/api/v1/vaults`) to show Vault and Workspace selectors when connected to Trackr Desktop or `trackr serve --vaults`, while working seamlessly with single-vault `trackr serve`.
- **Clean Markdown Extraction**: Preserves headings, links (`[text](url)`), bold/italic, inline code, fenced code blocks, blockquotes, and nested lists from your current selection or readable article body.
- **Flexible Destinations**: Save to Workspace Inbox (top level), append to **Today's Daily Note** (`YYYY-MM-DD`, auto-created under `Daily Notes` if present), add a row to a **Collection**, or nest under any **Page** (automatically excluding Templates).
- **Templates & Models v2**: Optionally apply any workspace template (both `templates_node_id` Templates folder pages and legacy `_page_template` pages) and workspace-global models (including namespaced models like `work/task`).
- **Duplicate URL Detection**: Detects if the current URL is already clipped in the active workspace and lets you open the existing page (`#node/<id>`) or **Append** your selection/notes/tags to it.
- **Tags & Quick Submit**: Add comma- or space-separated `#tags` and press `Cmd+Enter` (macOS) or `Ctrl+Enter` (Windows/Linux) to save immediately.

## Load Unpacked (Chrome / Edge / Brave)

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select this `extensions/web-clipper` directory.
3. Click the extension icon → **Settings** → enter your Trackr server URL (default `http://127.0.0.1:7331`).
4. For remote or authentication-enabled servers, paste a `tka_…` API token created in **Trackr Settings → API Tokens**.

## Load Temporary Add-on (Firefox)

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and select `extensions/web-clipper/manifest.json`.
3. Click the extension icon → **Settings** → configure your Trackr server URL and optional `tka_…` API token.
