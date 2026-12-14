<!--
@created 2026-12-09
@description 记录桌面窗口、网站适配与 Chrome 扩展的数据边界
@author yunhungo
-->
# 实现说明

安装和常用操作见 [README](../README.md)。

## 输入法兼容

macOS 通过公开的 `WKWebViewConfiguration.applicationNameForUserAgent` 追加 `ReasonQuick/<版本> Safari` 兼容标识，保留 WebKit 自动生成的系统和引擎信息，启用官网的已有兼容分支。微信输入法实测会在 `compositionend` 后 13ms 发出 `Enter / keyCode 229 / isComposing=false`，超过官网 10ms 的组词状态保留时间。因此适配器在允许的站点、macOS WebKit 编辑区内，仅阻止 `Enter + 229` 进入网页快捷键处理；不取消原生输入法默认动作，不拦截普通 Enter，不依赖计时器或组词状态。更新时用真实微信输入法检查回车确认英文、空格确认中文、正常回车发送及 Shift+回车换行。

## 磨砂和网站适配

原生窗口负责桌面背景模糊、透明、圆角和快捷键；网站适配器仅负责网页表面。macOS 使用原生 `NSVisualEffectView` 模糊窗口背后的画面，网页根背景仅叠加一次随官网主题变化的中性蒙层（浅色白色 42%，深色黑色 68%），避免反差很大的桌面背景吞没文字；保留原生高斯模糊。`src-tauri/src/macos_glass.rs` 只在自身材质层中识别到背景模糊后，清除额外染色与饱和度增强；层级或滤镜无法识别时保留系统材质。内部图层不是公开稳定合同，系统升级后可能退回带调色的毛玻璃。不会修改 WebKit 图层，也不硬链接非公开窗口接口。输入框、代码卡片及页脚仍保留阅读所需的表面与阴影。Windows 使用 Mica/Acrylic，Linux 由桌面合成器提供模糊。GNOME 等没有窗口背景模糊能力的合成器只能显示透明效果。

适配代码集中在 `src-tauri/scripts/glass.js`：

- `POLICY` 维护版本、扫描上限、语义保护范围和交互范围，不依赖官网散列类名。
- `classifySurface` 是纯分类函数，仅允许识别出的浅层布局背景和页头/页脚表面；尺寸本身不构成修改依据。
- 消息、代码、输入、圆角卡片、对话框和抽屉保留官网表面。代码卡片从外层裁剪，避免下方露出直角背景。
- 输入框外围按位置、尺寸识别空渐变装饰（普通元素或伪元素），清除外围渐变和模糊涂层，保留圆角输入卡片本身的背景与阴影；识别范围随视口及输入框高度变化，不依赖散列类名，不删除节点或改变点击与布局。底部输入区容器保持透明，避免与全窗口主题蒙层叠加成矩形深色块；窗口原生模糊继续保留。
- 未知结构或颜色保留官网样式；异常时撤销本轮表面标记，不强行透明化。
- 滚轮和触控板事件不拦截、不自行插值；滚动及惯性阶段延后布局适配，静止 160ms 后再合并刷新。只关注已识别布局节点的属性变化，避免消息控件状态触发整轮扫描。macOS 14+ 显式关闭 WebView 后台任务节流，隐藏时仍可继续处理网页任务。
- 扫描有深度、节点数与时间合并限制；不遍历整段聊天内容。自身标记不会反复触发观察器，页面离开时清理监听与定时器，并兼容浏览器往返缓存。

脚本作为 `scripts/glass.js` 应用资源分发，正式版启动时读取随包副本；开发模式读取项目源文件。只改网页适配时，在已有原生构建后执行：

```sh
npm run test:adapter
npm run tauri bundle -- --bundles app
```

重新打包会使用当前脚本，无需重新链接原生程序。修改 Rust、依赖、权限或窗口配置后仍需完整构建。不要直接修改已签名应用包里的资源。

官网 DOM 并非公开接口，不能保证未来任意版本自动兼容。更新适配器时先跑契约测试，再实看宽/窄窗口、长短用户消息、代码卡片、输入框、侧栏、对话框和深浅主题；未知布局优先保留可用性。

Gemini 从「服务」菜单在顶层 WebView 打开。顶部空白可拖动，点击控件和操作弹层仍由网页处理。开启磨砂时，只按 Gemini 自己的深浅配色调整 `body` 底色，保留输入框、消息、侧栏和弹层的官网样式。关闭磨砂或启用减少透明度后恢复官网底色。

## 本机配置与登录状态

首次启动从 `src-tauri/launcher.json` 创建本机配置。macOS 位于 `~/Library/Application Support/app.deepseekglass.launcher/launcher.json`；Linux 位于 `~/.config/app.deepseekglass.launcher/launcher.json`；Windows 位于对应应用配置目录。也可用 `DEEPSEEK_GLASS_CONFIG` 指定本机配置文件，修改后重启。

配置支持 `chatUrl`（HTTPS）、`allowedHosts` 和 `glass.enabled`。仅允许主机上运行适配脚本。旧版透明度和覆盖阈值字段仍可读取以兼容旧文件，但保守适配器不再用这些值识别消息或逐层叠加底色。

WebView 明确关闭无痕模式，使用系统持久化网站数据存储。Cookie、Local Storage 与登录状态由 WebKit/WebView 在本机管理，不导出到源码或配置。保留原应用标识 `app.deepseekglass.launcher`，改名不会主动隔离原有登录数据；会话期限、退出登录和远端撤销仍由 DeepSeek 控制。窗口状态与本机配置、网站数据都不应进入 Git。

服务目录中的受支持官网仅获主窗口拖动权限。登录弹窗允许在 WebView 内完成，文件拖放交给官网上传控件。

Gemini 的 Google 登录链接和弹窗留在 WebView，其他站外链接由默认浏览器打开。恢复范围为 Gemini 的 `/app`、`/app/<对话 ID>` 及带 `/u/<账号序号>` 的对应路径，查询参数和片段一律丢弃。Google 可能拒绝在嵌入式浏览器中完成某些账号验证，遇到此类限制可以从「服务」菜单用默认浏览器打开 Gemini。[Google 账号的受支持浏览器](https://support.google.com/accounts/answer/7675428?hl=zh-Hans)

## 图标

正式源图为 `src-tauri/icons/source.png`，是按用户参考生成的蓝发 Q 版头像，不代表 DeepSeek 官方应用。运行 `python3 -B scripts/render-icon.py` 根据源图重新生成平台图标；仅保留当前目标需要的正式资源，清理未使用的生成目录。

`.myself/` 用于被忽略的本机任务文件；不提交临时截图、测试报告、凭据或构建包。正式应用与可复用构建缓存保留在现有工具输出目录。

## Chrome 扩展

为显示嵌入官网，扩展对本扩展发起的 `chat.deepseek.com` 子框架文档移除 CSP 与 X-Frame-Options 响应头；官网自己发起的登录跳转与刷新则限定在已打开面板的 Tab 和无关联 Tab 的侧栏上下文中。规则仅匹配官网 HTTPS 子框架，不匹配主文档或其他目标站点。规则安装串行且幂等，面板导航前等待安装完成，来源 Tab 关闭时清理对应范围。此范围内的网站 CSP 保护因此不再完整；扩展自身保持严格 CSP，不执行远程扩展代码。网页读取使用 activeTab。用户启用官网链接恢复或网页脚本自动运行时，扩展申请相应站点权限。整页提取不申请 debugger 权限，也不建立调试连接。

### 悬浮面板登录共享

网页内悬浮的 DeepSeek Local Storage 经跨 Tab 顺序检测确认会被来源站点隔离。用户启用的登录共享仅适配官网 `userToken` 存储项：已登录的官网标签或获准的扩展面板可提供登录数据，扩展仅通过 `chrome.storage.session` 在本次浏览器会话内存中暂存，向同源 DeepSeek 面板补齐缺失项。既有不同登录数据保留，聊天、草稿、附件和其他存储项均不转移。不输出凭据到日志、诊断或扩展设置，不使用 `chrome.storage.local` 保存凭据，也不发给来源网页。退出或失效清除相应会话缓存；没有有效共享凭据时仍需正常登录。

DeepSeek 面板会显示加载状态，官网聊天就绪后自动添加待传的网页附件。补齐登录时仅重新加载官网 iframe，恢复原先打开的会话。缺少可用登录时显示官网登录页。非空编辑草稿优先保留，且每个共享会话版本仅尝试补齐一次。官网更改存储键或结构时会停止共享。该登录适配仍须在实际 Chrome 登录会话内验证。

### 切换聊天服务

从面板左上角选择服务，也可用 Ctrl+M 在当前悬浮窗或侧栏中央选择服务。第一次按 M 高亮上一次打开的服务，按住 Ctrl 再按 M 沿列表顺序继续选择，松开 Ctrl 确认。DeepSeek 和豆包直接加载在悬浮窗或固定侧栏中。豆包工具栏提供官网入口，遇到登录或加载问题时可以从这里打开顶层官网。DeepSeek、豆包和自定义 API 聊天都支持添加网页内容。Chrome 会为豆包附件读取请求豆包聊天页的站点访问权限。

豆包官网按钮按来源网页复用独立标签页。开启扩展设置中的官网链接恢复后，关闭豆包标签页也可恢复其最近会话链接。

Gemini 官网仅在桌面版提供。2026-12-05 用 Chrome 158 测试，`gemini.google.com/app` 顶层返回 `200` 和 `X-Frame-Options: DENY`，嵌套悬浮窗和 Chrome 原生侧栏都因该响应头报 `ERR_BLOCKED_BY_RESPONSE`。官网「登录」以顶层方式前往 `accounts.google.com/ServiceLogin`，随后进入 `/v3/signin/identifier`。顶层登录页也返回 `X-Frame-Options: DENY`，在测试扩展的子框架中请求 `ServiceLogin` 则收到 `401`。这两个顶层页面的 CSP 均未发现 `frame-ancestors`，实际拒绝由 `X-Frame-Options` 触发。

Gemini 的访客响应设置了 `Secure; HttpOnly; SameSite=None` 的 `NID` 和 `COMPASS`。Google 登录页设置了 `Secure; HttpOnly` 的 `__Host-GAPS`，本次响应未显式声明 `SameSite`。这些响应不足以证明账号会话能在不同嵌入上下文共享。悬浮窗和侧栏还受 Chrome 的存储分区、第三方 Cookie 策略与站点授权条件约束。顶层官网的附件菜单会显示原生文件控件，嵌入被拒后扩展无法访问其 DOM 或组织登录后的附件流程。因此扩展保留 DeepSeek、豆包官网入口，Gemini API 仍可通过独立工作台使用。[Chrome 扩展的 Cookie 与存储机制](https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies) · [Gemini 官网附件说明](https://support.google.com/gemini/answer/14903178)

### 网页上下文提取

用户已有正文选区时，“选择元素”和“添加整页”优先将选中文字原样作为 TXT 内容，不添加整页文字或元信息。输入控件与可编辑草稿中的选区不读取。无选区时，选择元素使用本地高亮；整页通过 DOM 语义结构提取当前已加载的正文、标题、链接、列表、表格和代码。此路径不连接 Chrome 调试器，因此不会因提取而触发浏览器调试提示。

提取仅在用户触发后运行，不读取输入值或可编辑草稿，不执行远程扩展代码，不调用私有接口。当前覆盖主文档已加载的 DOM 内容，不保证读取跨域框架、尚未加载的虚拟内容、Canvas 或图片中文字。

参考：OpenAI 的公开浏览器扩展文档说明网页、选区及截图能力，但没有公开内部提取算法，因此该实现仅对齐公开能力方向，不声称等同其内部实现。

### 网页 Agent

| 方案 | 网页观察 | 操作与复用 | 适合 ReasonQuick 的部分 |
| --- | --- | --- | --- |
| Playwright MCP | 可访问性树包含角色、名称和临时元素引用，视觉模式补充坐标 | 用快照引用定位元素，页面变化后重新观察 | 参考精简快照和文档生命周期。Playwright 也用于扩展端到端测试。 [快照](https://playwright.dev/mcp/snapshots) · [Chrome 扩展测试](https://playwright.dev/docs/chrome-extensions) |
| Stagehand | `observe` 定位元素，`extract` 按 schema 提取信息 | 将观察结果交给 `act`，同一动作可缓存重放 | 借鉴观察和执行分立。适合已有 Playwright 或 CDP 浏览器会话的流程。 [Stagehand API](https://github.com/browserbase/stagehand/blob/main/packages/docs/v3/references/stagehand.mdx) · [动作复用](https://github.com/browserbase/stagehand/blob/main/packages/docs/v3/references/act.mdx) |
| Browser Use | 每步从 DOM 状态构造索引化元素，再选择动作 | 在可配置的步数内运行观察与操作循环 | 借鉴按需重复观察和步数预算。ReasonQuick 的工具循环复用现有 AI SDK。 [Browser Use](https://github.com/browser-use/browser-use) · [循环与原语](https://github.com/browserbase/skills/blob/main/skills/browser-use-to-stagehand/references/guide.md) |
| Stylus 与 Chrome User Scripts | 按站点或页面匹配规则 | Stylus 管理站点样式。Chrome User Scripts 为用户提供的任意 JS 提供专用执行环境，需要相应 Chrome 版本和用户开关 | 借鉴作用范围和本地复用。主题与页面广告隐藏通过扩展打包的 CSSOM 操作即可实现。 [Stylus](https://github.com/openstyles/stylus) · [Chrome User Scripts](https://developer.chrome.com/docs/extensions/reference/api/userScripts) |

网页状态可以从可访问性树、DOM、截图或浏览器调试协议读取。可访问性树适合语义定位，DOM 能提供生成主题所需的选择器和样式，截图能补充 Canvas 等视觉内容。WebDriver BiDi 可作为独立自动化端的控制协议。ReasonQuick 选用本地 DOM 快照，提取 HTML 语义与 WAI-ARIA 标注。 [WAI-ARIA](https://www.w3.org/TR/wai-aria-1.2/) · [Playwright 视觉模式](https://playwright.dev/agent-cli/vision-mode) · [WebDriver BiDi](https://www.w3.org/TR/webdriver-bidi/)

API 聊天沿用 AI SDK 的 `ToolLoopAgent`。启用网页 Agent 后，`inspectPage` 绑定来源标签页的主文档 ID 和 URL，按需返回语义元素、可见文字和颜色，可用 CSS 选择器或关键词缩小范围。查询参数、片段、输入控件、编辑区和嵌套框架不进入快照，原始快照只进入本轮模型上下文。脚本生成与网页观察是独立工具。模型可以根据用户给出的信息直接生成，也可以在同一轮多次查看网页。 [AI SDK 工具调用](https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling) · [MCP Tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) · [Chrome Scripting](https://developer.chrome.com/docs/extensions/reference/api/scripting)

`listPageScripts` 和 `readPageScript` 读取本页匹配的脚本。`proposePageScript` 生成草案，`revisePageScript` 基于现有版本创建修订草案。模型调用 `runPageScript` 或 `savePageScript` 时，聊天卡片等待用户处理，然后把实际执行、保存或跳过的结果交回工具循环。试运行修订时会临时替换原脚本的效果，撤销后恢复。保存修订时核对原版版本，避免覆盖在其他面板更新的脚本。

Acorn 解析并验证下列 JavaScript 调用，执行器通过扩展打包的 CSSOM 操作应用样式。脚本库保存在浏览器本机，本页按来源与路径匹配，整个网站按协议、主机和端口匹配。自动运行需要对应站点权限，重放由扩展在本机完成。 [Acorn](https://github.com/acornjs/acorn/tree/master/acorn) · [CSSOM](https://drafts.csswg.org/cssom/#dom-documentorshadowroot-adoptedstylesheets) · [Chrome MV3 要求](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements)

```js
page.style('body', { 'background-color': '#181818', color: '#ededed', 'color-scheme': 'dark' });
page.hide('.sponsored-card');
```

### 默认悬浮布局与官网提醒

默认高度跟随实际可视区域，浏览器窗口或可视区变化时继续贴齐底部。只有拖动或操作缩放角才保存为自定义尺寸；旧版未标记的矩形记录会迁移为新默认布局。双击标题栏空白处可随时恢复默认。

内嵌官网的“请检查浏览器插件”卡片，在用户主动点击一次“知道了”后记录确认状态，后续面板遇到相同提醒会复用确认。仅存储一个布尔偏好，不记录提醒或聊天内容。匹配范围限定为这一明确提醒，正常官网登录页与其他错误提示保持官网行为；如果实际请求仍被其他扩展拦截，需要按具体网络失败排查。
