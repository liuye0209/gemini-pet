# Gemini Pet v2.1.1

[简体中文](#简体中文) | [English](#english)

---

## 简体中文

### 核心亮点

- **右键直达常驻星夜控制面板**：原生事件监听驱动，桌面失焦状态下亦可直接右键呼出星夜 HUD，无点击穿透死角，不向宿主桌面泄漏右键菜单。
- **动漫风横向转身虚影与跑酷折返**：Retina 透明 WebP 精灵表搭配横向转身残影与边界跑酷折返，动效连贯自然。
- **VOICEVOX 少女音 + 2D 动漫 SFX 混音**：采用 `VOICEVOX:雨晴はう` 生成日语角色台词，叠加 Python 合成的 2D 动漫音效并进行响度母带处理。
- **隐藏即静默与签名修复**：修复角色隐藏后的误触抚摸问题，并完善 Apple Silicon `.app` 包的深度 Ad-hoc 签名。

### 资源占用实测

测试环境：macOS Apple Silicon，角色桌面静置待机状态。

| 指标 | 优化前 | `v2.1.1` |
| :--- | :--- | :--- |
| 静置 CPU 占用 | ~5.7% | **1.5% – 2.1%** |
| 私有内存 (Private Footprint) | — | **~28 MB** |
| 常驻内存 (RSS) | — | **~112 MB** |

### 系统要求

- **仅支持 macOS Apple Silicon（M1 / M2 / M3 / M4，`aarch64-apple-darwin`）**

### 安装与首次运行

1. 下载下方发布包并解压，将 `Gemini Pet.app` 拖入 `/Applications`。
2. 因应用采用 Ad-hoc 签名，首次启动前请执行以下命令移除系统隔离属性：

```bash
xattr -dr com.apple.quarantine "/Applications/Gemini Pet.app"
```

3. 启动应用并按系统提示授予「辅助功能（Accessibility）」权限以启用失焦右键唤醒。

### 校验和（SHA256）

```text
c1bc5d5a0883560981352edcb9766cd6ba11e2d4d8487b4566c220e1c0d58c50  Gemini-Pet-v2.1.1-macos-arm64.zip
```

### 语音署名

> **VOICEVOX:雨晴はう**

---

## English

### Highlights

- **Direct Right-Click Starry-Night Control Panel**: Native input hooks let you summon the persistent starry-night HUD even when unfocused, without click-through dead zones or stray context menus.
- **Anime-Style Turn Trails & Edge Parkour**: Retina transparent WebP sprite sheets with horizontal turn afterimages and smooth screen-edge parkour rebounds.
- **VOICEVOX Anime Girl Voices + 2D Anime SFX Mastering**: Japanese voice lines generated with `VOICEVOX:雨晴はう`, mixed with Python-synthesized 2D anime SFX and mastered via `ffmpeg`.
- **Silent When Hidden & Bundle Signing Fix**: Eliminates ghost petting while hidden and fixes deep Ad-hoc signing consistency for the macOS `.app` bundle.

### Measured Resource Footprint

Measured at idle on macOS Apple Silicon:

| Metric | Before | `v2.1.1` |
| :--- | :--- | :--- |
| Idle CPU | ~5.7% | **1.5% – 2.1%** |
| Private Memory Footprint | — | **~28 MB** |
| Resident Memory (RSS) | — | **~112 MB** |

### System Requirements

- **macOS Apple Silicon only (M1 / M2 / M3 / M4, `aarch64-apple-darwin`)**

### Installation & First Run

1. Download and extract the release archive below, then move `Gemini Pet.app` into `/Applications`.
2. Because this build is Ad-hoc signed, remove the quarantine attribute before the first launch:

```bash
xattr -dr com.apple.quarantine "/Applications/Gemini Pet.app"
```

3. Launch `Gemini Pet.app` and grant Accessibility permission when prompted for reliable unfocused right-click HUD wake-up.

### Checksums (SHA256)

```text
c1bc5d5a0883560981352edcb9766cd6ba11e2d4d8487b4566c220e1c0d58c50  Gemini-Pet-v2.1.1-macos-arm64.zip
```

### Voice Attribution

> **VOICEVOX:雨晴はう**
