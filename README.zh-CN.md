[English](./README.md) | 简体中文

# Gemini Pet

[![Version](https://img.shields.io/badge/Release-v2.1.2-0F172A?style=flat-square)](https://github.com/liuye0209/gemini-pet/releases)
[![Platform](https://img.shields.io/badge/macOS-Apple_Silicon-007AFF?style=flat-square&logo=apple&logoColor=white)](https://github.com/liuye0209/gemini-pet/releases)
[![Stack](https://img.shields.io/badge/Tauri_v2-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)](#架构与工程决策)
[![License: MIT](https://img.shields.io/badge/License-MIT-16A34A?style=flat-square)](./LICENSE)

轻量级 macOS 桌面陪伴宠物应用，基于 **Tauri v2**、**TypeScript** 与透明 Retina WebP 精灵表构建，面向低静置资源占用与后台失焦直呼交互进行工程优化。

## 效果演示

![Gemini Pet 演示](./docs/media/demo.gif)

> **建议补充的截图清单（可选）**：
> - [ ] 后台失焦状态下右键呼出星夜 HUD 控制面板的实际桌面叠层画面
> - [ ] macOS 活动监视器中 `v2.1.2` 静置 CPU / 私有内存占用实测截图

## 核心痛点与特性

macOS 上的透明置顶桌宠常面临点击穿透死角、后台失焦无法呼出菜单、常驻 CPU/内存居高不下等问题。本项目针对这些场景做了专项处理：

- **右键直达常驻星夜控制面板**：通过原生事件监听驱动，即使窗口处于后台失焦状态，右键点击角色也能直接呼出星夜主题 HUD，无透明穿透死角，也不会向宿主桌面泄漏系统右键菜单。
- **动漫风横向转身虚影与跑酷折返**：3/4 步态 Retina 级精灵表叠加横向转身残影；到达屏幕边界后自动触发跑酷折返、边缘探头与待机呼吸动作。
- **精选 VOICEVOX 日系语音 + 2D 动漫 SFX 混音**：统一锁定 `VOICEVOX:雨晴はう` 角色台词，搭配 Python 程序化合成的 2D 动漫音效与 `ffmpeg` 响度母带混音，精简冗余语种资源。
- **隐藏即静默**：切换隐藏状态后彻底暂停交互检测，避免隐身状态下误触抚摸或意外发声。
- **实测低静置占用**：针对透明叠层窗口与动画调度降耗，在 macOS Apple Silicon 实测如下：

| 指标（macOS Apple Silicon，桌面静置） | 优化前 | 当前版本 (`v2.1.2`) |
| :--- | :--- | :--- |
| 静置 CPU 占用 | ~5.7% | **1.5% – 2.1%** |
| 私有内存 (Private Footprint) | — | **~28 MB** |
| 常驻内存 (RSS) | — | **~112 MB** |

## 架构与工程决策

### 仓库结构

```text
gemini-pet/
├── apps/
│   ├── desktop/          # Tauri v2 macOS 桌面应用（webview + src-tauri 原生层）
│   └── sandbox/          # Vite 浏览器预览沙盒，便于快速迭代
├── packages/
│   ├── core/             # 状态机、物理运动、音频引擎与动作编排
│   ├── plugin-sdk/       # 插件扩展类型与 SDK 契约
│   └── ui/               # 星夜 HUD 与交互控件
├── packs/
│   └── gemini-cat/       # 默认角色包（WebP 精灵表、语音资产、pet.json）
└── scripts/              # 角色包校验器、精灵表编译器与动漫音频构建脚本
```

### 关键工程取舍

1. **核心状态逻辑与原生壳解耦（Monorepo）**：将状态机、物理运动与音频调度沉淀在 `packages/core`，开发者可在 `apps/sandbox`（Vite）与 `vitest` 中独立调试和测试；macOS 原生事件钩子与窗口控制收敛在 `apps/desktop/src-tauri`。
2. **角色包 Schema 自动化校验（`validate:pack`）**：通过 `scripts/validate-pack.ts` 在构建前校验 `packs/gemini-cat/pet.json` 中的帧数、路径与资源完整性，提前拦截断链或资产缺失。
3. **显式隐藏静默门禁**：隐藏角色时直接挂起命中检测与交互事件分发，而不是仅把透明度设为 `0`，避免隐身误触与后台异常发声。
4. **离线资产构建与运行时分离**：语音合成（`scripts/build-anime-audio.py`）与绿幕转透明 WebP 精灵表（`scripts/build-spritesheets.py`）作为独立构建脚本运行，避免把重量级媒体处理工具带入桌面发行包。

## 快速开始

### 普通用户安装（macOS Apple Silicon）

> **平台支持**：当前仅支持 **macOS Apple Silicon（`aarch64-apple-darwin`）**。

1. 前往 [GitHub Releases](https://github.com/liuye0209/gemini-pet/releases) 下载 `v2.1.2` 发行包。
2. 解压后将 `Gemini Pet.app` 拖入 `/Applications`。
3. 由于发行包采用本地 Ad-hoc 签名，首次启动前请先移除 macOS 隔离属性：
   ```bash
   xattr -dr com.apple.quarantine "/Applications/Gemini Pet.app"
   ```
4. 启动 `Gemini Pet.app`；若系统请求辅助功能（Accessibility）权限，请授予权限以确保失焦右键呼出面板正常工作。

### 开发者本地构建与测试

**环境要求**：Node.js 20+（开启 `corepack`，使用 `pnpm@10.28.0`）、Rust `stable`（含 `aarch64-apple-darwin` 目标）、Xcode Command Line Tools。

```bash
# 安装依赖
corepack pnpm install

# 启动浏览器预览沙盒
corepack pnpm dev:sandbox

# 启动桌面端开发模式
corepack pnpm dev:desktop

# 校验角色包结构与资产完整性
corepack pnpm validate:pack

# 运行 TypeScript 类型检查与单元测试
corepack pnpm typecheck
corepack pnpm test

# 运行 Rust 原生测试
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

**Apple Silicon 打包与 Ad-hoc 签名**：

```bash
corepack pnpm --filter @gemini-pet/desktop tauri build --target aarch64-apple-darwin
codesign --force --deep --sign - "apps/desktop/src-tauri/target/aarch64-apple-darwin/release/bundle/macos/Gemini Pet.app"
```

### 资产构建脚本（可选）

- `scripts/build-anime-audio.py`：调用本地 VOICEVOX HTTP API（支持通过环境变量配置工具路径，如 `FFMPEG_BIN` 或 `GEMINI_PET_TOOLS_DIR`）与 `ffmpeg` 生成角色台词与 2D 动漫音效混音。
- `scripts/build-spritesheets.py`：将绿幕视频素材批量编译为透明 Retina WebP 精灵表（可通过 `GEMINI_PET_VIDEO_DIR`、`GEMINI_PET_QA_DIR`、`GEMINI_PET_PACK_DIR` 配置目录）。

## 路线图

- 补充 GitHub Actions CI 工作流，自动运行 `typecheck`、`validate:pack`、`vitest` 与 `cargo test`。
- 为 `packages/plugin-sdk` 补充最小第三方行为包示例。
- 评估多显示器环境下的屏幕边缘坐标切换策略。

## 致谢与许可

- **语音署名**：内置日文角色语音由 VOICEVOX 合成，按其使用条款署名：**VOICEVOX:雨晴はう**。
- **源代码**：基于 [MIT License](./LICENSE) 开源（`Copyright (c) 2026 liuye0209`）。
- **默认角色包素材（`packs/gemini-cat/`）**：与源代码分离授权，当前在 `pet.json` 中声明为 `CC-BY-NC-4.0`。
