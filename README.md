English | [简体中文](./README.zh-CN.md)

# Gemini Pet

[![Version](https://img.shields.io/badge/Release-v2.1.2-0F172A?style=flat-square)](https://github.com/liuye0209/gemini-pet/releases)
[![Platform](https://img.shields.io/badge/macOS-Apple_Silicon-007AFF?style=flat-square&logo=apple&logoColor=white)](https://github.com/liuye0209/gemini-pet/releases)
[![Stack](https://img.shields.io/badge/Tauri_v2-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)](#architecture--engineering-decisions)
[![License: MIT](https://img.shields.io/badge/License-MIT-16A34A?style=flat-square)](./LICENSE)

A lightweight macOS desktop companion pet built with **Tauri v2**, **TypeScript**, and transparent Retina WebP sprite sheets, engineered for low idle CPU/memory overhead and responsive unfocused desktop interaction.

## Demo

![Gemini Pet Demo](./docs/media/demo.gif)

> **Optional additional screenshots to capture**:
> - [ ] Unfocused right-click Starry-Night HUD control panel over an active desktop app
> - [ ] Activity Monitor idle CPU / Private Memory snapshot verifying `v2.1.2` resource footprint

## Why & Key Features

Transparent always-on-top desktop pets on macOS commonly suffer from click-through dead zones, high idle GPU/CPU drain, or broken input when unfocused. Gemini Pet addresses those issues directly:

- **Unfocused Right-Click Starry-Night HUD**: Native input hooks open the persistent control panel even when the overlay window is unfocused—avoiding click-through dead zones and stray host desktop context menus.
- **Anime-Style Turn Trails & Edge Parkour**: 3/4 walk-cycle Retina WebP sprite sheets combined with horizontal turn afterimages, screen-border peeking, and edge parkour rebounds.
- **Curated Voice & SFX Mastering**: Single curated Japanese voice set (`VOICEVOX:雨晴はう`) mixed with Python-synthesized 2D anime SFX and mastered via `ffmpeg`, with redundant voice clips pruned.
- **Silent When Hidden**: Hiding the pet cleanly suspends hit-testing and interaction triggers, preventing ghost petting or accidental audio playback.
- **Measured Low Idle Footprint**: Tuned for always-on-top background execution on Apple Silicon:

| Metric (macOS Apple Silicon, Idle) | Before | Current (`v2.1.2`) |
| :--- | :--- | :--- |
| Idle CPU | ~5.7% | **1.5% – 2.1%** |
| Private Memory Footprint | — | **~28 MB** |
| Resident Memory (RSS) | — | **~112 MB** |

## Architecture & Engineering Decisions

### Repository Layout

```text
gemini-pet/
├── apps/
│   ├── desktop/          # Tauri v2 macOS desktop app (webview + src-tauri native layer)
│   └── sandbox/          # Vite browser preview sandbox for fast iteration
├── packages/
│   ├── core/             # State machine, physics, audio engine, and behavior choreography
│   ├── plugin-sdk/       # Plugin extension types and SDK contracts
│   └── ui/               # Starry-night HUD and interactive UI controls
├── packs/
│   └── gemini-cat/       # Default pet pack (WebP sprite sheets, voice clips, pet.json)
└── scripts/              # Pack validator, sprite sheet compiler, and anime audio builder
```

### Key Engineering Decisions

1. **Monorepo Separation of Core Logic vs. Native Shell**: Behavior state machines, physics, and audio scheduling live in `packages/core` and can be developed/tested inside `apps/sandbox` (Vite) and `vitest` without launching Tauri, while `apps/desktop/src-tauri` isolates macOS native input hooks and window management.
2. **Schema-Validated Asset Packs (`validate:pack`)**: Sprite sheets, poses, and audio metadata in `packs/gemini-cat/pet.json` are validated programmatically by `scripts/validate-pack.ts` before packaging to catch broken asset paths or frame mismatches early.
3. **Overlay Hit-Test & Visibility Gating**: Interaction listeners and hit-testing are explicitly decoupled from visual visibility so hiding the window immediately silences input and audio triggers rather than merely setting opacity to zero.
4. **Reproducible Offline Asset Pipelines**: Audio synthesis (`scripts/build-anime-audio.py`, targeting a configurable local VOICEVOX endpoint via env vars) and WebP sheet compilation (`scripts/build-spritesheets.py`) are scripted separately from runtime code to keep the shipped bundle slim.

## Quick Start

### End Users (macOS Apple Silicon)

> **Platform Support**: Currently supports **macOS Apple Silicon (`aarch64-apple-darwin`)** only.

1. Download the `v2.1.2` release archive from [GitHub Releases](https://github.com/liuye0209/gemini-pet/releases).
2. Extract and drag `Gemini Pet.app` into `/Applications`.
3. Because the bundle uses Ad-hoc signing, remove the macOS quarantine attribute before first launch:
   ```bash
   xattr -dr com.apple.quarantine "/Applications/Gemini Pet.app"
   ```
4. Launch `Gemini Pet.app` and grant Accessibility permission if prompted so unfocused right-click HUD wake-up works reliably.

### Developers (Build & Test from Source)

**Prerequisites**: Node.js 20+ (`corepack` with `pnpm@10.28.0`), Rust `stable` (`aarch64-apple-darwin`), Xcode Command Line Tools.

```bash
# Install dependencies
corepack pnpm install

# Preview in browser sandbox
corepack pnpm dev:sandbox

# Run Tauri desktop app in dev mode
corepack pnpm dev:desktop

# Validate pet pack schema & assets
corepack pnpm validate:pack

# Typecheck & unit tests
corepack pnpm typecheck
corepack pnpm test

# Run Rust native tests
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

**Apple Silicon Release Build & Ad-hoc Codesign**:

```bash
corepack pnpm --filter @gemini-pet/desktop tauri build --target aarch64-apple-darwin
codesign --force --deep --sign - "apps/desktop/src-tauri/target/aarch64-apple-darwin/release/bundle/macos/Gemini Pet.app"
```

### Optional Asset Pipeline Scripts

- `scripts/build-anime-audio.py`: Synthesizes voice lines via a local VOICEVOX HTTP API (configurable default endpoint) and masters 2D anime SFX via `ffmpeg` (override paths with `FFMPEG_BIN` or `GEMINI_PET_TOOLS_DIR`).
- `scripts/build-spritesheets.py`: Compiles chroma-keyed video clips into transparent Retina WebP sprite sheets (`GEMINI_PET_VIDEO_DIR`, `GEMINI_PET_QA_DIR`, `GEMINI_PET_PACK_DIR`).

## Roadmap

- Add GitHub Actions CI for `typecheck`, `validate:pack`, `vitest`, and `cargo test`.
- Expand `packages/plugin-sdk` documentation with a minimal third-party behavior pack example.
- Evaluate multi-monitor screen-edge coordinate transitions on macOS.

## Credits & License

- **Voice Attribution**: Built-in Japanese character voice lines are generated with VOICEVOX and credited per its terms of use: **VOICEVOX:雨晴はう**.
- **Source Code**: [MIT License](./LICENSE) (`Copyright (c) 2026 liuye0209`).
- **Character Sprite Pack Assets (`packs/gemini-cat/`)**: Licensed separately under `CC-BY-NC-4.0` as declared in `pet.json`.
