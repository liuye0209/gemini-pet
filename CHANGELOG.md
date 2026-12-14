# Changelog

All notable changes to **Gemini Pet** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.1.2] - 2026-12-14

### Changed
- 精简角色包语音资产：移除 8 条旧中文语音文件（`*_zh.mp3`）及 `packs/gemini-cat/pet.json` 对应条目，仅保留 9 条已验收 `VOICEVOX:雨晴はう` 日系少女音与全套非人声 2D 动漫 SFX。
- 简化音频路由并统一锁定为精选日系少女音（`ja`），去除跨语种轮换与切换分支；兼容旧版 `LocalStorage` 缓存（`zh` / `en` / `random` 自动回落为 `ja`），升级后无报错、无静音。
- 精简星夜控制面板（HUD）「外观偏好」页签，移除不再需要的语音语种选择器，保留音量滑块、试听、静音开关及其他全部控件。

## [2.1.1] - 2026-12-14

### Fixed
- 修复角色隐藏后仍可能触发隐身抚摸交互的问题，隐藏状态现已完全静默。
- 修复透明窗口右键唤醒面板时偶发向桌面泄漏系统右键菜单的问题。
- 修复 macOS `.app` 应用包 Ad-hoc 重签流程中的签名一致性问题，并在文档中补充首次运行 `xattr` 放行指引。

### Changed
- 清理工具脚本中的本机路径硬编码，改为相对路径与环境变量回退机制。
- 补齐 `.gitignore` 规则、MIT 开源协议、中英双语 `README` 与正式发版说明。

## [2.1.0] - 2026-12-13

### Added
- 升级全套日语角色台词为 `VOICEVOX:雨晴はう` 少女音，并结合 Python 程序化合成的 2D 动漫音效完成母带混音。
- 重构右键交互为原生事件监听驱动，支持窗口失焦状态下直接呼出常驻星夜控制面板（HUD），消除透明穿透死角。

### Changed
- 优化物理运动、动漫风横向转身虚影与屏幕边界跑酷折返手感。
- 清理旧版冗余菜单与无效音频路由，显著降低后台静置资源占用：静置 CPU 由 `~5.7%` 降至 `1.5%–2.1%`，私有内存约 `28 MB`，常驻内存（RSS）约 `112 MB`。

## [2.0.0] - 2026-12-11

### Added
- 基于 Tauri v2 与 TypeScript Monorepo 发布 `Gemini Pet` macOS 桌面宠物核心架构。
- 内置 `gemini-cat` Retina 级透明 WebP 精灵表动画包（支持待机、漫步、拖拽悬空、抚摸与边缘探头等动作）及状态机/行为编排引擎。
- 提供 Vite 浏览器预览沙盒（`apps/sandbox`）、插件扩展 SDK（`packages/plugin-sdk`）与角色包结构校验脚本（`validate:pack`）。
