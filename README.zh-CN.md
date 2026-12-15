[English](./README.md) | 简体中文

# Gemini Pet

[![Release](https://img.shields.io/badge/Release-v2.1.2-0F172A?style=flat-square)](https://github.com/liuye0209/gemini-pet/releases/tag/v2.1.2)
[![Platform](https://img.shields.io/badge/macOS-Apple_Silicon-007AFF?style=flat-square&logo=apple&logoColor=white)](https://github.com/liuye0209/gemini-pet/releases/tag/v2.1.2)
[![Stack](https://img.shields.io/badge/Tauri_v2-Rust_%2B_TypeScript-3178C6?style=flat-square)](#仓库结构)
[![License: MIT](https://img.shields.io/badge/License-MIT-16A34A?style=flat-square)](./LICENSE)

面向 macOS Apple Silicon 的轻量级桌面陪伴宠物应用，基于 **Tauri v2**、**Rust**、**TypeScript** 与透明 Retina WebP 精灵表构建，主打 **1.5%–2.1% 静置 CPU 占用**与后台失焦直呼交互。

## 效果演示

![Gemini Pet 演示](./docs/media/demo.gif)

<!-- 补充以下两张实机截图后取消注释即可展示：
![星夜 HUD 控制面板叠层](./docs/media/hud-overlay.png)
![活动监视器静置资源占用](./docs/media/idle-metrics.png)
-->

## 解决什么问题 & 核心特性

macOS 上的透明置顶桌宠常出现三类工程痛点：覆盖宿主窗口时的点击穿透死角、窗口失焦时右键泄漏系统桌面菜单，以及高频轮询/重绘导致的后台高 CPU 占用。本项目逐一做了原生层处理：

- **后台失焦直呼星夜控制面板（HUD）**：由 Rust 原生输入追踪驱动，即使叠层窗口未聚焦，右键点击角色也能直接呼出常驻控制面板，无透明穿透死角，也不会向宿主桌面泄漏右键菜单。
- **macOS 原生叠层窗口治理**：通过 `objc2-app-kit` 配置 `NSWindow`（`NSFloatingWindowLevel`、`CanJoinAllSpaces | Stationary | IgnoresCycle | FullScreenAuxiliary`），跨桌面空间与全屏应用稳定悬浮，无阴影伪影，不污染 `Cmd+Tab` 切换列表。
- **Retina WebP 精灵表与动作编排**：3/4 步态透明 WebP 精灵表叠加横向转身残影，支持屏幕边缘探头与边界跑酷折返。
- **精选 VOICEVOX 日系语音 + 2D 动漫 SFX**：统一锁定单语种精选语音（`VOICEVOX:雨晴はう`），配合 Python 合成的 2D 动漫音效经 `ffmpeg` 母带混音，精简移除冗余旧语音资产。
- **隐藏即静默门禁**：隐藏角色时显式挂起命中检测与交互事件分发，而非仅把透明度设为 `0`，杜绝隐身状态误触抚摸或意外发声。

## 性能实测亮点

测试环境：**macOS Apple Silicon**，角色桌面静置待机状态：

| 指标（macOS Apple Silicon，桌面静置） | 优化前 | 当前版本 (`v2.1.2`) |
| :--- | :--- | :--- |
| 静置 CPU 占用 | ~5.7% | **1.5% – 2.1%** |
| 私有内存 (Private Footprint) | — | **~28 MB** |
| 常驻内存 (RSS) | — | **~112 MB** |

**静置 CPU 从约 5.7% 降至 1.5%–2.1% 的核心优化手段：**
1. **Rust 四档自适应轮询（`input_hook.rs`）**：原生线程按交互距离动态调节采样周期——光标进入角色/HUD `180 px` 内或按下鼠标键时 `8 ms`（~125 Hz），桌面正常移动光标时 `12 ms`（~83 Hz），远离角色静止超过 `1.0 s` 后自动降频至 `50 ms`（~20 Hz），隐藏窗口时降至 `250 ms`。
2. **位移门限 IPC 节流**：仅当光标位移 `>= 0.5 px` 时才向 WebView 派发 `local-cursor-move`；窗口几何/缩放刷新限频至 `500 ms`（或 `geom_dirty` 脏标记触发），系统空闲/打字节奏探针按 `1 Hz` 上报。
3. **零 IPC 原生穿透控制与音频资产瘦身**：鼠标穿透开关与右键/Ctrl+点击唤醒 HUD 直接在 Rust 层完成判定，避免逐帧跨进程往返 JS；`v2.1.2` 同时精简冗余音频路由并移除 8 条旧版语音文件。

## 一键安装与使用方式

> **平台支持**：当前仅支持 **macOS Apple Silicon（`aarch64-apple-darwin`）**。

### 终端一键安装（macOS Apple Silicon）

自动下载 `v2.1.2` 发行包、校验 `.app` 包体、使用 `ditto` 保留 bundle 结构安装至 `/Applications`、移除 Ad-hoc 签名隔离属性并启动：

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

> 首次启动时若系统弹出权限提示，请授予「辅助功能（Accessibility）」权限，以确保失焦右键唤出 HUD 正常工作。

<details>
<summary>手动下载安装步骤</summary>

1. 前往 [GitHub Releases](https://github.com/liuye0209/gemini-pet/releases/tag/v2.1.2) 下载 `Gemini-Pet-v2.1.2-macos-arm64.zip`。
2. 解压后将 `Gemini Pet.app` 拖入 `/Applications`。
3. 移除 Ad-hoc 本地签名触发的 macOS 隔离属性：
   ```bash
   xattr -dr com.apple.quarantine "/Applications/Gemini Pet.app"
   ```
4. 启动 `Gemini Pet.app`，并按提示授予辅助功能权限。

</details>

### 开发者本地构建与测试

**环境要求**：Node.js 20+（`corepack` / `pnpm@10.28.0`）、Rust `stable`（`aarch64-apple-darwin`）、Xcode Command Line Tools。

```bash
corepack pnpm install
corepack pnpm dev:sandbox     # 启动 Vite 浏览器预览沙盒（无需启动 Tauri）
corepack pnpm dev:desktop     # 启动 Tauri v2 桌面端开发模式

# 校验与测试门禁
corepack pnpm validate:pack   # 校验 pet.json 结构与精灵表/音频资产路径
corepack pnpm typecheck       # TypeScript 类型检查
corepack pnpm test            # 核心包 Vitest 单元与回归测试
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

<details>
<summary>Apple Silicon 发行打包与离线资产脚本</summary>

```bash
corepack pnpm --filter @gemini-pet/desktop tauri build --target aarch64-apple-darwin
codesign --force --deep --sign - "apps/desktop/src-tauri/target/aarch64-apple-darwin/release/bundle/macos/Gemini Pet.app"
```

- `scripts/build-anime-audio.py`：调用本地 VOICEVOX HTTP API 与 `ffmpeg` 生成角色台词与 2D 动漫音效混音（可通过 `FFMPEG_BIN` / `GEMINI_PET_TOOLS_DIR` 指定路径）。
- `scripts/build-spritesheets.py`：将绿幕视频批量编译为透明 Retina WebP 精灵表（可通过 `GEMINI_PET_VIDEO_DIR`、`GEMINI_PET_QA_DIR`、`GEMINI_PET_PACK_DIR` 配置目录）。

</details>

## 仓库结构

```text
gemini-pet/
├── apps/
│   ├── desktop/        # Tauri v2 桌面壳（WebView + Rust NSWindow 与 input_hook.rs）
│   └── sandbox/        # Vite 浏览器预览沙盒，便于快速迭代动作与 UI
├── packages/
│   ├── core/           # 状态机、物理运动、音频引擎与动作编排（Vitest 测试）
│   ├── plugin-sdk/     # 插件扩展类型与 SDK 契约
│   └── ui/             # 星夜 HUD 与交互控件
├── packs/gemini-cat/   # 默认角色包（WebP 精灵表、语音资产、pet.json）
└── scripts/            # 角色包校验器、精灵表编译器与动漫音频管线
```

## 致谢与许可

- **语音署名**：内置日文角色语音由 VOICEVOX 合成，按其使用条款署名：**VOICEVOX:雨晴はう**。
- **源代码**：基于 [MIT License](./LICENSE) 开源（`Copyright (c) 2026 liuye0209`）。
- **默认角色包素材（`packs/gemini-cat/`）**：与源代码分离授权，按 `pet.json` 声明采用 `CC-BY-NC-4.0`。
