<!--
@created 2026-12-14
@description 说明 ReasonQuick 0.2.23 如何处理网页、对话、工具记录和授权数据
@author yunhungo
-->

# ReasonQuick Chrome 扩展隐私政策

适用版本 **0.2.23**，更新于 2026-12-29。使用 0.2.22 或更早版本时，请参阅[上一版隐私政策](https://github.com/yunhungo/x-reason-quick/blob/5866bc202d7cf2357b6330e69aa8991bcbf7c9b5/docs/privacy.md)。ReasonQuick 是独立开发的浏览器扩展。关于隐私或数据删除，可联系 admin@reasonstand.com。

## 网页内容与附件

你选择网页元素、图片或添加整页时，扩展会读取所选内容，可能包括页面标题、地址、正文、链接、表格和代码。截取所选图片时，扩展会通过 Chrome 调试协议截取图片的可见部分。连接期间浏览器会显示调试提示。正文提取会跳过输入框、可编辑区域和隐藏节点。请在发送前检查所选内容。

在 DeepSeek 官网聊天中，添加附件时，官网的文件上传控件即可将文件传给 DeepSeek，即使还没有发送消息。打开 DeepSeek 或豆包时，相应官网也会按自身政策处理网络请求、登录和对话。

在自定义 API 聊天中，附件可在本机预览。发送消息时，扩展将本轮所需的聊天上下文、文本和支持的附件内容发送给你配置的 API 服务。使用单独的选区读取工具时，工具会在你确认后读取选中文字，并将结果用于后续模型请求。对支持联网搜索的服务，自动搜索默认开启，可在输入框关闭。提供商可能把搜索查询交给其搜索服务，并返回引用和来源。接收方和具体保留期限取决于你的 API 服务及其政策。

## 标签页与网页授权

扩展使用 Chrome 的 `tabs` 权限在本机列出已打开网页的标题、地址和图标，供你输入 `@` 选择网页。选择网页时会按需申请对应站点的访问权限。手动关联在本次浏览器会话中保存标签页编号与站点。移除关联不会撤销 Chrome 的站点权限。扩展不会把整个候选列表发送给模型。

即使没有关联网页，Agent 也可按任务在后台打开普通 HTTP 或 HTTPS 页面。打开网页不会自动获得读取权。为在工作台关闭或扩展重载后仍能核对页面归属，扩展在本机保存聊天配置和对话编号、来源站点、标签页编号、打开关系，以及由文档编号和网址生成的摘要。关闭任务页前会复查当前文档和站点权限。旧记录不足以核验归属时不自动关闭。删除对话会移除该对话的任务页记录，浏览器中的页面会保留。

扩展在安装时声明 Chrome 的 `debugger` 权限。获得网页授权后，扩展可连接来源页、显式关联的网页及获准访问的任务页，读取无障碍控件名称、运行扩展自带的网页探针、截图，并按操作权限发送鼠标或键盘输入。连接期间 Chrome 会显示调试提示。

## 网页 Agent 与模型服务

关闭聊天面板或刷新网页后，已发出的网页请求仍可在本机后台继续。工具栏图标和弹窗会显示运行数量、提问摘要、聊天入口、任务状态和未读标记。点击对应对话可在全屏聊天中暂停或终止。终止不会撤销已经执行的网页操作。浏览器会话结束后临时进度会清除，本机聊天历史仍然保留。

在自定义 API 聊天中授权网页并发送任务后，扩展可按任务和站点权限读取来源网页和相关任务标签页。网页地址、标题、正文、链接、控件名称与状态、页面样式及操作结果可能随请求发送给你配置的模型服务。支持视觉分析时，模型还可能收到网页配图文件、当前视口、所选元素或整个网页的截图。扩展可同时读取多张可见配图，直接读取会请求图片资源，不携带网页 Cookie。图片文件可能包含网页裁剪范围外的内容和原始元数据。使用 DeepSeek Flash 的文件接口时，图片附件和直接读取的配图会上传至配置的服务，扩展请求文件在一小时后过期，并在本机复用有效文件编号。截图和网页内容可能包含个人信息。请先检查页面，并只在信任的网页和模型服务上使用此功能。

你可以按站点选择权限或停用访问。读取已授权的网页时可能无需逐步确认。「只读」允许读取内容，禁止修改当前页。「询问」默认在点击或填写前请求确认。「自动」会在提交、上传、删除等高风险操作前请求确认。「Turbo」或「本轮不再询问」可跳过常规操作提示，后者仅在本轮生效。点击或关闭你的来源页、手动关联页等非任务自有页面，以及点击已识别的跨站链接，仍需逐次确认。Chrome 的原生授权仍需你操作。

你选择的模型服务可以返回 JavaScript 程序。扩展使用随安装包提供的 QuickJS 在本机隔离运行这些程序。程序通过扩展提供的工具读取和操作已获授权的页面。程序通过 `inspect` 选出的内容和必要的错误提示会发给模型，中间结果不会自动全部发送。目标网站可以接收你在网页中填写或提交的内容及文件，并按其政策处理。请直接在网页中输入密码、验证码和支付信息，避免将其发到聊天中。

Agent 可以一次查询多个页面区域或填写多个字段。填写前会校验字段，网页可能在内容输入时就处理这些数据。工作台在本机 IndexedDB 保存模型消息、脚本、调用参数和原始结果，可能包含输入值、网页内容、附件和截图。摘要请求会将对应的历史消息发给同一模型服务。可在会话统计中查看和导出记录。删除对话会删除对应日志，已导出的文件请另行保管。

你填写的称呼和自定义 Prompt 可能含有个人身份信息，会保存在本机并随 API 聊天请求发给你配置的模型服务。站点偏好、会话状态、未读标记和任务结果保存在本机。任务检查点可在浏览器会话内临时保存。

## 密钥、权限与本机数据

API 地址、模型配置和密钥保存在当前浏览器配置文件的扩展存储中。验证连接、获取模型和聊天时，扩展会按需使用密钥向所选 API 地址发请求。启用可选网站或 API 地址时，Chrome 可要求授予对该站点的权限。开发者不运营用于接收网页内容、聊天或密钥的中转服务器，不出售这些数据，扩展不包含广告或分析跟踪器。

为在 DeepSeek 面板复用官网登录，适配器会将支持的官网认证项临时保存在扩展的浏览器会话存储中，并为缺少认证项的 DeepSeek 面板补齐登录。插件不会把面板账号写回官网标签页。在面板登录页主动点击「同步官网登录」可用官网账号替换该面板的旧登录记录。网页源标签与聊天路由及有限的诊断状态也可使用会话存储。为嵌入官网，对限定范围内的 DeepSeek 子框架响应会调整防嵌入标头，此范围内官网原有 CSP 防护并不完整。

界面偏好、API 会话、消息及其中的附件数据保存在本机。网页截图（包括 Agent 核对页面时使用的截图）和点击、填写、滚动等工具操作记录随会话保存在本机，删除会话时一并删除。扩展申请 `unlimitedStorage` 权限，避免本机历史会话、附件和操作记录超过 Chrome 默认存储配额时保存失败。

## 数据用途限制

ReasonQuick 按照 [Chrome 应用商店用户数据政策](https://developer.chrome.com/docs/webstore/program-policies/limited-use) 的有限使用要求，仅为提供上述用户功能使用和传输数据。开发者不会将用户数据用于个性化广告、信用评估或贷款决策。

## 删除与撤销

你可以在会话列表删除 API 聊天记录，在设置中编辑或移除 API 配置，在 Chrome 扩展设置中撤销可选站点权限。移除扩展会清除其本机存储。已传给目标网站、官网或 API 服务的内容和官网自身的登录数据，需通过相应服务或浏览器网站数据设置管理。撤销 API Key 请在签发密钥的服务端操作。

## English summary

ReasonQuick 0.2.23 uses the `tabs` permission to show titles, URLs and icons in the local tab picker. It does not send the entire list to the model. The Agent can open a background tab without gaining permission to read it. A local record links the chat and its configuration to site origins, tab IDs, opening relationships and a fingerprint of each document and URL. History alone does not authorize the Agent to close a page. Deleting the conversation removes the record and leaves the browser tabs open.

ReasonQuick clips the page or selection you choose. Image clips use the Chrome debugger to capture the visible part of the selected image. Chrome displays a notice while connected. Adding an attachment to the official DeepSeek site can upload it before a message is sent. Official DeepSeek and Doubao sessions are handled by those sites. With a custom API chat, the extension sends the required conversation context and supported attachments to your configured endpoint when you send the message. Model discovery uses that endpoint and its configured credential. The dedicated selection tool asks before reading selected text. On supported providers, automatic web search is enabled by default and can be turned off. The provider and its search services may process search queries under their own policies.

When you authorize a page and send a task, ReasonQuick may send page URLs, text, links, control details, styles, action results and, for supported models, images and screenshots of elements, the viewport or the entire page to your configured API service. The Agent may fetch multiple visible images without sending website cookies. The image files may include metadata and areas cropped out by the page. When using the DeepSeek Flash Files API, ReasonQuick uploads image attachments and directly retrieved page images to the configured service, requests expiration after one hour and reuses valid file IDs locally. Your optional name and custom instructions are stored locally and shared with your chosen API service.

The Agent uses the Chrome `debugger` permission to inspect authorized pages, capture screenshots and send permitted input. QuickJS runs JavaScript returned by your chosen model in a local sandbox with access to a defined set of tools. Selected outputs and diagnostics go to the model. The local conversation log can include scripts, tool actions, input values, attachments and page data. The same model service may receive earlier messages to summarize. Deleting a conversation removes its local log. Keep exported copies private.

Reads may occur without a separate prompt. You can choose read-only, ask, automatic or Turbo access per site, or block the site. Automatic mode asks before high-risk actions, including form submissions and file uploads. Turbo and turn approval can skip routine prompts. Clicking or closing a tab you supplied and following a recognized cross-site link still require individual confirmation. Native browser permissions still apply. Websites can receive data entered on their pages.

Keys, settings, API conversations and attachments are stored in the local browser profile. Web screenshots, including those the Agent uses to check the page, are stored locally and deleted with the conversation. ReasonQuick requests `unlimitedStorage` to keep conversations and attachments locally as they grow beyond the default extension quota. Supported official DeepSeek authentication data are temporarily held in browser-session storage for login sharing. The developer does not operate a relay for these data, sell them, or include advertising or analytics trackers. You can delete API conversations, remove a configuration, revoke optional site access or uninstall the extension. ReasonQuick uses and transfers data only to provide the features described here, in line with the Chrome Web Store User Data Policy and its Limited Use requirements. Manage data already sent and revoke keys with the respective service. Contact admin@reasonstand.com for privacy requests.
