简体中文 | [English](./README.en.md)

# Gemini Pet

轻量级 macOS 桌面陪伴宠物应用，基于 Tauri v2、TypeScript 与透明 WebP 精灵表构建。

<!-- 演示动图占位：将录制的演示动图保存至 docs/media/demo.gif 后取消下方注释 -->
<!-- ![Gemini Pet 演示](./docs/media/demo.gif) -->

## 核心特性

- **右键直达常驻星夜控制面板**：通过原生事件监听驱动，即使窗口处于后台失焦状态，右键点击角色也能直接呼出星夜主题 HUD 控制面板，无透明穿透死角，也不会向宿主桌面泄漏系统右键菜单。
- **动漫风横向转身虚影与跑酷折返**：3/4 步态 Retina 级精灵表叠加横向转身残影过渡；到达屏幕边界后自动触发跑酷折返、边缘探头与待机呼吸动作。
- **VOICEVOX 少女音 + 2D 动漫 SFX 混音**：内置 `VOICEVOX:雨晴はう` 日语角色台词，搭配 Python 程序化合成的 2D 动漫音效与 `ffmpeg` 响度母带混音。
- **隐藏即静默**：切换隐藏状态后彻底暂停交互检测，避免隐身误触抚摸或意外发声。
- **极低静置资源占用**：针对透明叠层窗口与动画调度深度降耗，后台常驻几乎无感。

## 实测资源占用

测试环境：macOS Apple Silicon，角色处于桌面静置待机状态。

| 指标 | 优化前 | 当前版本 (`v2.1.1`) |
| :--- | :--- | :--- |
| 静置 CPU 占用 | ~5.7% | **1.5% – 2.1%** |
| 私有内存 (Private Footprint) | — | **~28 MB** |
| 常驻内存 (RSS) | — | **~112 MB** |

## 安装与首次运行

> **平台支持**：当前仅支持 **macOS Apple Silicon（M1 / M2 / M3 / M4，`aarch64-apple-darwin`）**。

1. 前往 [GitHub Releases](https://github.com/liuye0209/gemini-pet/releases) 下载 `v2.1.1` 发布包。
2. 解压后将 `Gemini Pet.app` 拖入 `/Applications` 目录。
3. 由于安装包采用本地 Ad-hoc 签名，首次启动前请先在终端移除 macOS 隔离属性：

```bash
xattr -dr com.apple.quarantine "/Applications/Gemini Pet.app"
```

4. 启动 `Gemini Pet.app`。若系统提示授予「辅助功能（Accessibility）」权限，请按引导放行以确保失焦状态下的全局右键唤醒正常工作。

## 开发者指南

### 仓库结构

```text
gemini-pet/
├── apps/
│   ├── desktop/          # Tauri v2 macOS 桌面应用（Web 视图 + src-tauri 原生层）
│   └── sandbox/          # Vite 浏览器预览沙盒
├── packages/
│   ├── core/             # 状态机、物理运动、音频引擎与行为编排核心
│   ├── plugin-sdk/       # 插件扩展类型与接口定义
│   └── ui/               # 星夜控制面板 HUD 与交互视图
├── packs/
│   └── gemini-cat/       # 默认角色精灵包（WebP 精灵表、语音资产与 pet.json）
└── scripts/              # 角色包校验、精灵表编译与动漫语音混音脚本
```

### 环境要求

- Node.js 20+（启用 `corepack` 与 `pnpm@10.28.0`）
- Rust 工具链（`stable` + `aarch64-apple-darwin` target）
- Xcode Command Line Tools

### 常用命令

```bash
# 安装依赖
corepack pnpm install

# 启动浏览器预览沙盒
corepack pnpm dev:sandbox

# 启动桌面端开发模式
corepack pnpm dev:desktop

# 校验角色包结构与资产完整性
corepack pnpm validate:pack

# TypeScript 类型检查
corepack pnpm typecheck

# 运行 TypeScript 单元测试
corepack pnpm test

# 运行 Rust 原生层测试
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

### Apple Silicon 打包与 Ad-hoc 签名

```bash
# 构建 macOS Apple Silicon .app
corepack pnpm --filter @gemini-pet/desktop tauri build --target aarch64-apple-darwin

# 对生成的 .app 执行深度 Ad-hoc 重签，避免嵌套组件签名不一致
codesign --force --deep --sign - "apps/desktop/src-tauri/target/aarch64-apple-darwin/release/bundle/macos/Gemini Pet.app"
```

### 音频与精灵表脚本（可选）

- `scripts/build-anime-audio.py`：调用本地 VOICEVOX HTTP API（默认 `http://127.0.0.1:50021`）与系统 `ffmpeg` 生成角色台词与 2D 动漫音效混音；可通过 `FFMPEG_BIN` 或 `GEMINI_PET_TOOLS_DIR` 指定工具路径。
- `scripts/build-spritesheets.py`：将绿幕动画素材编译为透明 Retina WebP 精灵表；可通过 `GEMINI_PET_VIDEO_DIR`、`GEMINI_PET_QA_DIR`、`GEMINI_PET_PACK_DIR` 自定义输入输出目录。

## 版权与鸣谢

### 语音鸣谢

本项目内置日语角色语音使用以下 VOICEVOX 音源生成，特此按条款署名：

> **VOICEVOX:雨晴はう**

### 许可协议

- **源代码**：采用 [MIT License](./LICENSE) 开源（`Copyright (c) 2026 liuye0209`）。
- **角色精灵包与衍生素材（`packs/gemini-cat/`）**：与源代码独立授权，当前配置标注为 `CC-BY-NC-4.0`。
