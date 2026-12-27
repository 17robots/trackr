# Trackr Mobile (Native Expo / React Native)

Native iOS and Android client for Trackr built with Expo SDK 58 and React Native.

## Features
- **Local-First & Multi-Server**: Start immediately with an on-device **Local Vault** (no server required) or connect to Tailscale HTTPS / LAN Trackr servers with automatic URL failover, username/password login, bearer tokens, QR setup, and 1-tap vault/workspace switching.
- **Full Offline Engine**: On-device vault snapshots, full-vault offline download, cached images, offline photo attachment staging (`trackr-offline://`), background mutation replay with field-level conflict resolution, and persistent open tabs per vault/workspace.
- **Native Markdown Editor & Reader**: Tap-in-place block editing, cursor-synced formatting toolbar, sticky Find & Replace, slash commands (`/collection`, `/metric`, `/query`, `/button`, `/photo`, `/date`, `/callout`, `/mermaid`, `/template`), selection-scoped AI Compose, recursive Markdown callouts, aligned tables, interactive `- [ ]` checkboxes, and `[[wikilinks]]`.
- **Actionable Daily Notes & Cross-Vault Tasks**: Daily Note agenda strip with overdue roll-up and 1-tap Done/Defer actions, plus a unified **Open Tasks** view across all pages and task collections.
- **Collections, Canvas & Chronicle**: 17 mobile-adapted collection views (including frozen-column Table, swipe-to-stage Kanban, drag-reorderable List, Gallery, Calendar, Timeline, Metrics, and Forms), pinch-to-zoom spatial Canvas with corner-handle resizing and connection creation, and visual Chronicle time-blocking.
- **Native Polish & Deep Links**: Gesture-dismissible bottom sheets, spring slide-out Sidebar & Right Inspector, pull-down Command Palette, haptic feedback, `trackr://` deep links (`daily`, `capture?title=...&body=...`, `tasks`, `search?q=...`, `page/<id>`, `connect`), and **System** + 8 themes (`Notion Dark`, `Notion Light`, `Warm Paper`, `Graphite`, `Nordic`, `Tokyo Night`, `Catppuccin`, `Rosé Pine`) with font family, line height, and UI scale controls.

## Quick Start

```bash
cd mobile
bun install
bun start            # Start Expo dev server (scan QR in Expo Go)
bun run android      # Launch on Android device / emulator
bun run ios          # Launch on iOS simulator (macOS)
bun run typecheck    # Verify TypeScript types
bun test             # Run mobile unit tests
```

## EAS Builds (APK / App Store)

```bash
eas build --platform android --profile preview
eas build --platform ios --profile preview
```
