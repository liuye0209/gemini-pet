English | [简体中文](./README.zh-CN.md)

# Gemini Pet

[![Release](https://img.shields.io/badge/Release-v2.1.2-0F172A?style=flat-square)](https://github.com/liuye0209/gemini-pet/releases/tag/v2.1.2)
[![Platform](https://img.shields.io/badge/macOS-Apple_Silicon-007AFF?style=flat-square&logo=apple&logoColor=white)](https://github.com/liuye0209/gemini-pet/releases/tag/v2.1.2)
[![Stack](https://img.shields.io/badge/Tauri_v2-Rust_%2B_TypeScript-3178C6?style=flat-square)](#architecture)
[![License: MIT](https://img.shields.io/badge/License-MIT-16A34A?style=flat-square)](./LICENSE)

A lightweight macOS Apple Silicon desktop companion built with **Tauri v2**, **Rust**, **TypeScript**, and transparent Retina WebP sprite sheets — engineered for **1.5%–2.1% idle CPU** and reliable unfocused desktop interaction.

## Visual Showcase

![Gemini Pet Demo](./docs/media/demo.gif)

<!-- Optional visual slots once captured:
![Starry-Night HUD Overlay](./docs/media/hud-overlay.png)
![Activity Monitor Idle Footprint](./docs/media/idle-metrics.png)
-->

## Problem Solved & Core Features

Always-on-top transparent desktop pets on macOS typically break in three ways: click-through dead zones over host windows, unfocused right-clicks leaking native desktop menus, and high background CPU drain from naive polling or heavy webview repaints. Gemini Pet tackles each directly:

- **Unfocused Right-Click Starry-Night HUD**: Native Rust input tracking opens the persistent control panel even when the overlay window is unfocused, preventing click-through dead zones and stray host desktop context menus.
- **Native macOS Overlay Window Hygiene**: Configures `NSWindow` via `objc2-app-kit` (`NSFloatingWindowLevel`, `CanJoinAllSpaces | Stationary | IgnoresCycle | FullScreenAuxiliary`) so the pet stays steady across Spaces and full-screen apps without shadow artifacts or `Cmd+Tab` clutter.
- **Retina WebP Sprite Choreography**: 3/4 walk-cycle transparent WebP sprite sheets with horizontal turn afterimages, edge peeking, and screen-border parkour rebounds.
- **Curated Voice & 2D Anime SFX**: Locked to a single curated Japanese voice set (`VOICEVOX:雨晴はう`) mixed with Python-synthesized 2D anime SFX mastered via `ffmpeg`, with redundant legacy voice tracks pruned.
- **Silent-When-Hidden Gating**: Hiding the overlay explicitly suspends hit-testing and interaction dispatch instead of merely setting opacity to zero, preventing ghost clicks or accidental audio triggers.

## Performance Highlights

Measured on **macOS Apple Silicon** with the pet idling on the desktop:

| Metric (Idle, macOS Apple Silicon) | Before Optimization | Current (`v2.1.2`) |
| :--- | :--- | :--- |
| Idle CPU Usage | ~5.7% | **1.5% – 2.1%** |
| Private Memory Footprint | — | **~28 MB** |
| Resident Memory (RSS) | — | **~112 MB** |

**How the idle CPU drop (5.7% → 1.5%–2.1%) is achieved:**
1. **4-Tier Adaptive Native Polling (`input_hook.rs`)**: Cursor/hit evaluation scales dynamically in Rust — `8 ms` (~125 Hz) within `180 px` of the pet/HUD or while a mouse button is held, `12 ms` (~83 Hz) during active pointer motion, `50 ms` (~20 Hz) after `>1.0 s` stationary far from the pet, and `250 ms` while hidden.
2. **Motion-Gated WebView IPC**: `local-cursor-move` events fire only when pointer delta `>= 0.5 px`; window geometry/scale refreshes are throttled to `500 ms` (or dirty flag), and OS idle/typing probes emit at `1 Hz`.
3. **Zero-IPC Native Click-Through & Asset Pruning**: Click-through toggling and right-click/Ctrl+click HUD wake-up run in Rust without per-tick JS round trips; `v2.1.2` further removed redundant audio routes and 8 legacy voice files.

## Quick Start & Usage

> **Platform**: Currently supports **macOS Apple Silicon (`aarch64-apple-darwin`)** only.

### One-Command Install (macOS Apple Silicon)

Downloads `v2.1.2`, verifies the extracted `.app` bundle, installs `Gemini Pet.app` to `/Applications` with `ditto`, clears the Ad-hoc signing quarantine attribute, and launches the app:

```bash
TMP_DIR=$(mktemp -d) && \
curl -fL "https://github.com/liuye0209/gemini-pet/releases/download/v2.1.2/Gemini-Pet-v2.1.2-macos-arm64.zip" -o "$TMP_DIR/gemini-pet.zip" && \
ditto -xk "$TMP_DIR/gemini-pet.zip" "$TMP_DIR/out" && \
APP_PATH=$(find "$TMP_DIR/out" -maxdepth 2 -name "Gemini Pet.app" -print -quit) && \
[ -d "$APP_PATH" ] && \
rm -rf "/Applications/Gemini Pet.app" && \
ditto "$APP_PATH" "/Applications/Gemini Pet.app" && \
xattr -dr com.apple.quarantine "/Applications/Gemini Pet.app" && \
rm -rf "$TMP_DIR" && open "/Applications/Gemini Pet.app"
```

> On first launch, grant **Accessibility** permission if prompted so unfocused right-click HUD wake-up works reliably.

<details>
<summary>Manual GUI Installation</summary>

1. Download `Gemini-Pet-v2.1.2-macos-arm64.zip` from [GitHub Releases](https://github.com/liuye0209/gemini-pet/releases/tag/v2.1.2).
2. Extract and drag `Gemini Pet.app` into `/Applications`.
3. Remove the macOS quarantine attribute (Ad-hoc signed build):
   ```bash
   xattr -dr com.apple.quarantine "/Applications/Gemini Pet.app"
   ```
4. Launch `Gemini Pet.app` and allow Accessibility access if prompted.

</details>

### Build & Test from Source

**Prerequisites**: Node.js 20+ (`corepack` / `pnpm@10.28.0`), Rust `stable` (`aarch64-apple-darwin`), Xcode Command Line Tools.

```bash
corepack pnpm install
corepack pnpm dev:sandbox     # Fast browser preview via Vite (no Tauri launch)
corepack pnpm dev:desktop     # Run Tauri v2 desktop app in dev mode

# Verification gates
corepack pnpm validate:pack   # Validate pet.json schema & sprite/audio paths
corepack pnpm typecheck       # TypeScript typecheck
corepack pnpm test            # Core Vitest unit & regression suite
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

<details>
<summary>Apple Silicon Release Build & Offline Asset Pipelines</summary>

```bash
corepack pnpm --filter @gemini-pet/desktop tauri build --target aarch64-apple-darwin
codesign --force --deep --sign - "apps/desktop/src-tauri/target/aarch64-apple-darwin/release/bundle/macos/Gemini Pet.app"
```

- `scripts/build-anime-audio.py`: Synthesizes voice lines via local VOICEVOX HTTP API and masters 2D anime SFX with `ffmpeg` (`FFMPEG_BIN` / `GEMINI_PET_TOOLS_DIR`).
- `scripts/build-spritesheets.py`: Compiles chroma-keyed clips into transparent Retina WebP sprite sheets (`GEMINI_PET_VIDEO_DIR`, `GEMINI_PET_QA_DIR`, `GEMINI_PET_PACK_DIR`).

</details>

## Architecture

```text
gemini-pet/
├── apps/
│   ├── desktop/        # Tauri v2 shell (WebView + Rust NSWindow & input_hook.rs)
│   └── sandbox/        # Vite browser sandbox for isolated behavior/UI iteration
├── packages/
│   ├── core/           # State machine, physics, audio engine, choreography (Vitest)
│   ├── plugin-sdk/     # Extension types & SDK contracts
│   └── ui/             # Starry-Night HUD & overlay controls
├── packs/gemini-cat/   # Default character pack (WebP sheets, audio, pet.json)
└── scripts/            # Schema validator, sprite compiler, anime audio pipeline
```

## Credits & License

- **Voice Attribution**: Built-in Japanese character voices are generated via VOICEVOX and credited as **VOICEVOX:雨晴はう**.
- **Source Code**: [MIT License](./LICENSE) (`Copyright (c) 2026 liuye0209`).
- **Character Assets (`packs/gemini-cat/`)**: Licensed separately under `CC-BY-NC-4.0` per `pet.json`.
