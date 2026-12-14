[简体中文](./README.md) | English

# Gemini Pet

A lightweight macOS desktop companion pet built with Tauri v2, TypeScript, and transparent Retina WebP sprite sheets.

<!-- Demo GIF placeholder: save a recorded demo to docs/media/demo.gif and uncomment below -->
<!-- ![Gemini Pet Demo](./docs/media/demo.gif) -->

## Highlights

- **Direct Right-Click Starry-Night Control Panel**: Backed by native input hooks, right-clicking the pet brings up the persistent starry-night HUD even when the overlay window is unfocused—no click-through dead zones and no stray desktop context menu leaks.
- **Anime-Style Turn Motion Trails & Edge Parkour**: 3/4 walk-cycle Retina sprite sheets paired with horizontal turn afterimages, edge parkour rebounds, and screen-border peeking behaviors.
- **VOICEVOX Anime Girl Voices + 2D Anime SFX Mastering**: Japanese character lines voiced with `VOICEVOX:雨晴はう`, mixed with Python-synthesized 2D anime sound effects and mastered via `ffmpeg`.
- **Silent When Hidden**: Hiding the pet suspends hit-testing and interaction triggers cleanly, preventing ghost petting or accidental audio playback.
- **Minimal Idle Footprint**: Engineered for low background CPU and memory usage on transparent always-on-top overlays.

## Measured Resource Usage

Measured at idle on macOS Apple Silicon:

| Metric | Before | Current (`v2.1.1`) |
| :--- | :--- | :--- |
| Idle CPU | ~5.7% | **1.5% – 2.1%** |
| Private Memory Footprint | — | **~28 MB** |
| Resident Memory (RSS) | — | **~112 MB** |

## Installation & First Run

> **Platform Support**: Currently supports **macOS Apple Silicon (M1 / M2 / M3 / M4, `aarch64-apple-darwin`)** only.

1. Download the `v2.1.1` release archive from [GitHub Releases](https://github.com/liuye0209/gemini-pet/releases).
2. Extract and drag `Gemini Pet.app` into `/Applications`.
3. Because the bundle uses Ad-hoc signing, remove the macOS quarantine attribute before launching for the first time:

```bash
xattr -dr com.apple.quarantine "/Applications/Gemini Pet.app"
```

4. Launch `Gemini Pet.app`. If macOS prompts for Accessibility permission, grant it so unfocused right-click HUD wake-up works reliably.

## Developer Guide

### Repository Layout

```text
gemini-pet/
├── apps/
│   ├── desktop/          # Tauri v2 macOS desktop app (webview + src-tauri native layer)
│   └── sandbox/          # Vite browser preview sandbox
├── packages/
│   ├── core/             # State machine, physics, audio engine, and behavior choreography
│   ├── plugin-sdk/       # Plugin extension types and SDK contracts
│   └── ui/               # Starry-night HUD and interactive UI controls
├── packs/
│   └── gemini-cat/       # Default pet pack (WebP sprite sheets, voice clips, pet.json)
└── scripts/              # Pack validator, sprite sheet compiler, and anime audio builder
```

### Prerequisites

- Node.js 20+ (`corepack` enabled with `pnpm@10.28.0`)
- Rust toolchain (`stable` + `aarch64-apple-darwin` target)
- Xcode Command Line Tools

### Common Commands

```bash
# Install dependencies
corepack pnpm install

# Run browser sandbox
corepack pnpm dev:sandbox

# Run desktop app in development mode
corepack pnpm dev:desktop

# Validate pet pack schema and assets
corepack pnpm validate:pack

# Run TypeScript typecheck
corepack pnpm typecheck

# Run TypeScript unit tests
corepack pnpm test

# Run Rust native tests
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

### Apple Silicon Build & Ad-hoc Codesign

```bash
# Build macOS Apple Silicon .app bundle
corepack pnpm --filter @gemini-pet/desktop tauri build --target aarch64-apple-darwin

# Apply deep Ad-hoc signature to keep bundle components consistent
codesign --force --deep --sign - "apps/desktop/src-tauri/target/aarch64-apple-darwin/release/bundle/macos/Gemini Pet.app"
```

### Asset Pipeline Scripts (Optional)

- `scripts/build-anime-audio.py`: Synthesizes Japanese voice lines via local VOICEVOX HTTP API (`http://127.0.0.1:50021`) and masters them with Python 2D anime SFX using `ffmpeg`. Override tool discovery with `FFMPEG_BIN` or `GEMINI_PET_TOOLS_DIR`.
- `scripts/build-spritesheets.py`: Compiles chroma-keyed video clips into transparent Retina WebP sprite sheets. Configure paths via `GEMINI_PET_VIDEO_DIR`, `GEMINI_PET_QA_DIR`, and `GEMINI_PET_PACK_DIR`.

## Credits & Licensing

### Voice Attribution

Built-in Japanese character voice lines are generated with VOICEVOX and credited per its terms of use:

> **VOICEVOX:雨晴はう**

### License

- **Source Code**: Licensed under the [MIT License](./LICENSE) (`Copyright (c) 2026 liuye0209`).
- **Character Sprite Pack Assets (`packs/gemini-cat/`)**: Licensed separately from the source code and currently declared as `CC-BY-NC-4.0` in `pet.json`.
