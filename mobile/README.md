# Trackr Mobile (Native Expo / React Native)

Native iOS and Android client for Trackr built with Expo SDK 58 and React Native.

## Features
- **Multi-server & Multi-vault**: Connect to Tailscale HTTPS (`https://arch-desktop.tail341698.ts.net`) or LAN servers (`http://...:7331`) with automatic URL failover, username/password login (`POST /api/v1/auth/login`), bearer token auth, QR scanning, and 1-tap vault switching.
- **Instant Offline Snapshots**: Vault snapshots and opened page bodies are cached on-device via `expo-file-system` so pages open immediately and remain readable offline.
- **Native Markdown & Interactive Tasks**: Full native renderer supporting headings, callouts, fenced code blocks with copy, tables, images, tappable `[[wikilinks]]`, and interactive `- [ ]` / `- [x]` checkboxes that save directly.
- **Native Markdown Editor**: Keyboard-avoiding editor with quick formatting bar (`Heading`, `Task`, `[[ ]]`, `Bold`, `Code`, `Photo` upload via `expo-image-picker`) and debounced autosave.
- **Collections**: Mobile-native **List**, **Cards**, and **Board** (status tab) views with search, quick filter pills, inline checkbox/status updates, and model-aware Quick Capture.
- **Spring Slide-out Drawer**: Vault & workspace switcher, Today's Daily Note shortcut, Favorites, virtualized collapsible page tree, Collections, Trash, and 6 themes (`Codex Minimal`, `Obsidian`, `Tokyo Night`, `Catppuccin`, `Nordic Frost`, `Daylight Paper`).

## Quick Start

```bash
cd mobile
bun install
bun start            # Start Expo dev server (scan QR in Expo Go)
bun run android      # Launch on Android device / emulator
bun run ios          # Launch on iOS simulator (macOS)
bun run typecheck    # Verify TypeScript types
```

## EAS Builds (APK / App Store)

```bash
eas build --platform android --profile preview
eas build --platform ios --profile preview
```
