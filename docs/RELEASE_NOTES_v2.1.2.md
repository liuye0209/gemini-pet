# Gemini Pet v2.1.2

[简体中文](#简体中文) | [English](#english)

---

## 简体中文

### 更新内容

- **精简语音资产并瘦身应用包**：移除 8 条多余的旧中文语音文件（`*_zh.mp3`）及清单引用，仅保留 9 条已验收 `VOICEVOX:雨晴はう` 日系少女音 + 2D 动漫音效与全部原生非人声 SFX。
- **锁定精选单语种音频路由并兼容旧缓存**：音频引擎去除跨语种切换与随机轮换逻辑，统一播放精选日系少女音（`ja`）；已安装旧版本的用户若本地 `LocalStorage` 中留有 `zh` / `en` / `random` 偏好值，将自动回落为 `ja`，不会报错或静音。
- **精简星夜控制面板（HUD）**：移除「外观偏好」页签中不再需要的语音语种选择器，完整保留音量滑块、试听、静音/免打扰开关及外观窗口控制项。

### 资源占用实测

测试环境：macOS Apple Silicon，角色桌面静置待机状态。

| 指标 | 优化前 | `v2.1.2` |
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
683b4e141af3df359f567855dd50957329640d26c245edebf9098caf50deb67e  Gemini-Pet-v2.1.2-macos-arm64.zip
```

### 语音署名

> **VOICEVOX:雨晴はう**

---

## English

### What's Changed

- **Pruned Redundant Voice Assets**: Removed 8 unused legacy Chinese voice files (`*_zh.mp3`) and cleaned up `packs/gemini-cat/pet.json`, keeping the 9 curated `VOICEVOX:雨晴はう` Japanese anime girl voice clips and all non-verbal 2D anime SFX.
- **Single Curated Japanese Voice Routing with Cache Compatibility**: Removed multi-language switching and rotation branches in the audio engine, locking voice playback to curated Japanese (`ja`). Legacy `LocalStorage` values (`zh`, `en`, `random`) fall back automatically to `ja` without errors or silent playback.
- **Streamlined Starry-Night HUD**: Removed the obsolete voice language selector from the Style tab while preserving the volume slider, audio test button, mute/DND toggle, and all visual/window controls.

### Measured Resource Footprint

Measured at idle on macOS Apple Silicon:

| Metric | Before | `v2.1.2` |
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
683b4e141af3df359f567855dd50957329640d26c245edebf9098caf50deb67e  Gemini-Pet-v2.1.2-macos-arm64.zip
```

### Voice Attribution

> **VOICEVOX:雨晴はう**
