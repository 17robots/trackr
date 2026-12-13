# Trackr Mobile (Native iOS & Android via Capacitor)

Packages Trackr's SolidJS web client (`../web/dist`) into a true native iOS & Android app shell with:
- Native keyboard resizing (no iOS Safari floating URL pill or `visualViewport` gap)
- Native status bar theme syncing via `web/src/app/nativeBridge.ts`
- Native haptics on gestures and actions
- Deep-link URL scheme (`trackr://daily`, `trackr://search`, `trackr://capture?title=...`)
- Direct Tailscale HTTPS (`https://<host>.ts.net`) vault connections

## Prerequisites
- **iOS:** macOS with Xcode 15+ and CocoaPods (`brew install cocoapods`)
- **Android:** Android Studio + Android SDK (works directly on Arch Linux!)

## Quick Start

```bash
# 1. Build the Trackr web bundle and install Capacitor plugins
just mobile-sync

# 2. First time only: generate native Xcode / Android Studio projects
cd mobile
bun run add:ios       # macOS only
bun run add:android   # Linux / macOS / Windows

# 3. Open in Xcode or Android Studio to run on your phone / build APK / TestFlight
bun run ios
bun run android
```

## Connecting to Your Self-Hosted Server
1. Open Trackr on your phone and tap the **Vault Switcher** (bottom-right) → **Add server**.
2. Enter your Tailscale HTTPS address (e.g. `https://arch-desktop.tail341698.ts.net`).
3. Sign in once — your token and offline vault cache persist across restarts.
