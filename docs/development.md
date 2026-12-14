<!--
@created 2026-12-14
@description 说明 ReasonQuick 扩展和桌面应用的开发环境、构建命令与发布步骤
@author yunhungo
-->
# 开发与发布

[返回项目首页](../README.md) · [实现说明](implementation.md) · [网页 Agent 设计](browser-agent-design.md)

## 开发环境

- 扩展和桌面前端使用 Node.js 20.19 及以上的 20.x 版本，或 22.12 及以上版本。CI 使用 Node.js 22。
- 桌面应用还需要 [Rust 1.90.0](../rust-toolchain.toml) 和 [Tauri 系统依赖](https://v2.tauri.app/start/prerequisites/)。macOS 需要 Xcode 命令行工具，Windows 需要 MSVC 与 WebView2，Linux 需要 GTK 3 和 WebKitGTK 4.1。
- 打包 Chrome 商店 ZIP 需要 Python 3.9 或以上版本。

在仓库根目录安装依赖并运行测试。

```sh
npm ci
npm test
```

## Chrome 扩展

| 目标 | 命令 | 加载目录 |
| --- | --- | --- |
| 标准版 | `npm run build:extension` | `extension/dist` |
| 精确版 | `npm run build:extension:precision` | `extension/dist-precision` |

日常开发使用标准版。精确版额外声明 `debugger` 权限，用于精确输入、处理浏览器对话框和全页截图。使用调试接口时 Chrome 会显示提示。

在 `chrome://extensions` 开启开发者模式，点击「加载已解压的扩展程序」，选择对应的构建目录。修改源码后重新构建，在扩展管理页重新加载 ReasonQuick，再刷新用于测试的网页。

如需打包标准版，请先构建，再将 ZIP 写入本机任务目录。

```sh
npm run build:extension
python3 scripts/package-extension.py .myself/homeless/chrome-store-release
```

## 桌面应用

| 目标 | 命令 |
| --- | --- |
| 启动 Tauri 开发窗口 | `npm run tauri dev` |
| 检查类型并构建前端 | `npm run build` |
| 构建 Windows 或 Linux 安装包 | `npm run tauri build` |
| 构建 macOS 应用 | `npm run tauri build -- --bundles app` |
| 在 macOS 应用构建后生成并校验 DMG | `npm run package:mac` |

安装包位于 `src-tauri/target/release/bundle/`。本地打包 macOS 应用时，可通过 `APPLE_SIGNING_IDENTITY` 指定签名身份。

## 项目结构

| 目录 | 内容 |
| --- | --- |
| [extension/](../extension/) | Chrome 扩展入口、悬浮窗和固定侧栏 |
| [extension/web-agent/](../extension/web-agent/) | 网页观察、权限判断、操作执行和脚本管理 |
| [extension/workspace/](../extension/workspace/) | 两端共用的 API 聊天界面和会话逻辑 |
| [src/](../src/) | 桌面前端和 Tauri 桥接 |
| [src-tauri/](../src-tauri/) | 原生窗口、快捷键和网站适配 |
| [shared/](../shared/) | 聊天服务目录和共用界面逻辑 |
| [scripts/](../scripts/) | 构建、打包和自动化测试 |

## 发布流程

[CI and Release](../.github/workflows/release.yml) 会在面向 `main` 的拉取请求和推送上运行测试、构建前端和标准版扩展，并保留扩展 ZIP。

1. **同步版本。** 桌面版需同步更新 `src-tauri/tauri.conf.json`、Cargo 和 npm 的清单及锁文件。扩展版单独更新 [extension/manifest.json](../extension/manifest.json)。
2. **生成草稿。** 在通过 CI 的提交上推送与桌面版本匹配的 `vX.Y.Z` 标签。工作流会构建 macOS、Windows 和 Linux 安装包，并将安装包、扩展 ZIP 与 `SHA256SUMS.txt` 附到 GitHub Release 草稿。
3. **检查并发布。** 核对版本、安装包、校验文件与发布说明，再发布 Release。Chrome 应用商店需单独上传标准版 ZIP、更新截图并提交审核。
