<!--
@created 2026-11-03
@description 介绍 ReasonQuick 的安装方式、API 聊天、网页 Agent 与数据权限
@author yunhungo
-->
<p align="center">
  <img src="src-tauri/icons/128x128.png" width="84" height="84" alt="">
</p>

<h1 align="center">ReasonQuick</h1>

<p align="center">
  面向 Chrome 和桌面的 AI 聊天工具，支持 DeepSeek、豆包和自定义 API。<br>
  在浏览器中用网页 Agent 读取内容、操作页面，并将常用的样式调整保存为脚本。
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/hlkmfhppbioekgogacneaefppejlhjgl">Chrome 应用商店</a> ·
  <a href="https://github.com/yunhungo/x-reason-quick/releases/latest">桌面版下载</a> ·
  <a href="#网页-agent">网页 Agent</a> ·
  <a href="docs/development.md">开发文档</a> ·
  <a href="https://github.com/yunhungo/x-reason-quick/issues">反馈问题</a>
</p>

## 安装

日常使用可直接安装 [Chrome 扩展](https://chromewebstore.google.com/detail/hlkmfhppbioekgogacneaefppejlhjgl) 或下载 [桌面版](https://github.com/yunhungo/x-reason-quick/releases/latest)。需要提前体验最新功能时，可安装 [Chrome 开发版](#安装-chrome-开发版)。

| 平台 | 安装说明 |
| --- | --- |
| Chrome 116 及以上 | 在应用商店点击「添加至 Chrome」，将 ReasonQuick 固定到工具栏。 |
| macOS | 选择 Apple Silicon（`aarch64`）或 Intel（`x86_64`）对应的 `.dmg`，将应用拖入「应用程序」。 |
| Windows x64 | 运行以 `x64-setup.exe` 结尾的安装程序。 |
| Debian / Ubuntu x64 | 用系统软件包管理器安装以 `amd64.deb` 结尾的文件。 |

历史版本可能仍显示旧名称。商店版可直接更新。开发版请保留原加载路径，以便 Chrome 继续使用已有的会话、脚本和设置。

发布页提供 `SHA256SUMS.txt` 用于校验下载文件。macOS 安装包使用临时签名，未经 Apple 公证。Windows 安装包未使用发布证书签名。

### 安装 Chrome 开发版

使用 Git 和 Node.js 22.12 或更高版本构建扩展。

```sh
git clone https://github.com/yunhungo/x-reason-quick.git
cd x-reason-quick
npm ci
npm run build:extension
```

打开 `chrome://extensions`，启用「开发者模式」，点击「加载已解压的扩展程序」，选择项目中的 **`extension/dist`** 目录。更新后重新构建并在扩展管理页点击「重新加载」，再刷新目标网页。

## 快速开始

### Chrome 扩展

点击浏览器工具栏的 ReasonQuick 图标，打开悬浮窗或固定侧栏。用左上角菜单切换 DeepSeek、豆包或 API 聊天。选中一段文字后点击采集按钮，即可将选区作为附件发送。也可以选择网页元素、图片或整页正文。

按 <kbd>⌘</kbd> + <kbd>Shift</kbd> + <kbd>D</kbd>（macOS）或 <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>D</kbd>（其他平台）可快速唤起扩展。在 `chrome://extensions/shortcuts` 中可修改快捷键。

[观看网页选区演示（35 秒）](https://github.com/user-attachments/assets/18e05584-a51e-4680-83d6-9675772613c5) · [下载 MP4](docs/media/reasonquick-web-demo.mp4)

### 桌面应用

在「服务」菜单中选择 DeepSeek、豆包、Gemini、Google AI Mode、千问、Qwen 或 ChatGPT。macOS 可按住 <kbd>Ctrl</kbd>，轻按 <kbd>M</kbd> 循环选择服务，松开 <kbd>Ctrl</kbd> 确认。

### 连接自己的 API

1. 打开扩展设置中的「聊天入口」或桌面应用中的「服务设置」，点击「添加聊天」。
2. 选择接口类型，填写服务商提供的 Base URL 和 API Key。
3. 获取模型列表或手动输入模型 ID，保存后从聊天菜单切换到该模型。

支持 DeepSeek、OpenAI Chat Completions、OpenAI Responses、Anthropic Messages、Gemini API 和火山方舟。思考档位、联网搜索、来源引用与图片输入取决于接口和模型能力。

输入栏的仪表显示当前上下文占比。点开可查看 Token 用量和会话累计费用。费用按你配置的模型单价估算，实际费用以服务商账单为准。生成速度面板可查看首字延迟、平均速度和速度曲线。

## 网页 Agent

在目标网页打开扩展，选择支持工具调用的 **API 聊天**，点击输入栏的机器人图标。旁边的下拉菜单控制当前站点的权限。首次使用建议保留「询问」。

| 想做什么 | 可以这样提问 |
| --- | --- |
| 提取信息 | “列出前三篇文章的标题和链接，按页面顺序排列。” |
| 读取配图 | “读出当前帖子配图里的三条新闻标题。” |
| 操作页面 | “展开评论，找出作者的回复，按时间排序。” |
| 清理广告占位 | “隐藏列表里的推广卡片，收起空白，保留右侧热门话题。” |
| 调整阅读样式 | “给文章加夜间模式，降低背景亮度，保留图片原色。” |

读图需要支持图片输入的模型（如 DeepSeek Flash）。请让目标图片出现在当前标签页的可见区域。Agent 可并行读取正文和配图信息，一次读取最多 8 张可见配图，每张最多 6 MB。支持的 DeepSeek Flash 接口会并行上传文件并引用文件编号，其他视觉接口使用各自的图片消息格式。网页禁止直接读取图片时，Agent 可改用可见区域截图。若 Chrome 提示需要截图授权，请在来源页点击工具栏上的 ReasonQuick 图标。

### 试用与复用脚本

在聊天里查看脚本源码并试运行。效果不合适可以撤销，满意后再保存。隐藏广告通过调整页面样式实现，广告资源仍可能加载。

点击标题栏的 **JS** 图标查看本站脚本。点击脚本名称可查看运行状态。启用「自动运行」后，扩展会在匹配页面本地执行已保存的脚本，无需再次调用模型。要修改脚本，可在输入框用 `@` 引用它，或将它拖入聊天框。

## 权限与数据

[Chrome 扩展隐私政策](docs/privacy.md)

| 站点权限 | Agent 可以做什么 |
| --- | --- |
| 只读 | 读取网页信息，禁止修改页面。 |
| 询问（默认） | 读取网页，点击、填写或试运行脚本前请求确认。 |
| 自动 | 可自动执行填写、打开标签页和试运行样式等操作。提交表单、上传文件和保存脚本仍需确认。 |

- **本机数据**　扩展与桌面应用分别在本机保存 API 配置和会话。扩展使用 `unlimitedStorage` 权限，让会话、附件和脚本可以超过 Chrome 默认的 10 MiB 本地配额，实际容量仍取决于磁盘可用空间。网页登录由对应的服务商处理。
- **模型请求**　自定义 API 请求直接发往配置的服务。你发送的附件、Agent 读取的网页内容和用于视觉分析的截图可能包含私人信息。密码、验证码和支付信息请在原网页中自行填写。
- **脚本范围**　新脚本限定在同一来源，即协议、主机和端口均相同的网站。开启自动运行需要授予相应站点权限。

## 开发与反馈

[开发、构建与发布](docs/development.md) · [实现与故障排查](docs/implementation.md) · [网页 Agent 设计](docs/browser-agent-design.md)

提交 [Issue](https://github.com/yunhungo/x-reason-quick/issues) 时，请提供版本号、平台、复现步骤与预期结果。涉及 API 时请注明接口类型，并从截图和日志中移除密钥、私人网址和会话内容。

## 许可证

本项目采用 [MIT 许可证](LICENSE)。第三方服务的名称及图标归各自权利人所有，详见[服务图标来源](shared/service-icon-sources.md)。
