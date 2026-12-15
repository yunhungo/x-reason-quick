<!--
@created 2026-12-14
@description 说明 ReasonQuick 0.2.19 对网页、对话和授权数据的处理方式。
@author yunhungo
-->

# ReasonQuick Chrome 扩展隐私政策

适用版本 0.2.19，更新于 2026-12-16。ReasonQuick 是独立开发的浏览器扩展。关于隐私或数据删除，可联系 admin@reasonstand.com。

## 网页内容与附件

你选择网页元素、图片或添加整页时，扩展会读取所选内容，可能包括页面标题、地址、正文、链接、表格和代码。截取所选图片时，扩展会截取当前标签页的可见区域，再裁剪至目标范围。正文提取会跳过输入框、可编辑区域和隐藏节点。请在发送前检查所选内容。

在 DeepSeek 官网聊天中，添加附件时，官网的文件上传控件即可将文件传给 DeepSeek，即使还没有发送消息。打开 DeepSeek 或豆包时，相应官网也会按自身政策处理网络请求、登录和对话。

在自定义 API 聊天中，附件可在本机预览。发送消息时，扩展将本轮所需的聊天上下文、文本和支持的附件内容发送给你配置的 API 服务。使用单独的选区读取工具时，工具会在你确认后读取选中文字，并将结果用于后续模型请求。对支持联网搜索的服务，自动搜索默认开启，可在输入框关闭。提供商可能把搜索查询交给其搜索服务，并返回引用和来源。接收方和具体保留期限取决于你的 API 服务及其政策。

## 网页 Agent 与网站脚本

在自定义 API 聊天中开启网页 Agent 并发送任务后，扩展可按任务和站点权限读取来源网页和相关任务标签页。网页地址、标题、正文、链接、控件名称与状态、页面样式、相关脚本内容及操作结果可能随请求发送给你配置的模型服务。支持视觉分析时，模型还可能收到网页配图文件、当前可见区域或所选元素的截图。扩展可同时读取多张可见配图，直接读取会请求图片资源，不携带网页 Cookie。图片文件可能包含网页裁剪范围外的内容和原始元数据。使用 DeepSeek Flash 的文件接口时，图片附件和直接读取的配图会上传至配置的服务，扩展请求文件在一小时后过期，并在本机复用有效文件编号。截图和网页内容可能包含个人信息。请先检查页面，并只在信任的网页和模型服务上使用此功能。

你可以关闭 Agent 或选择站点权限。「只读」允许读取网页内容，禁止修改页面。「询问」会在点击、填写或试运行脚本前请求确认。「自动」允许在权限范围内直接操作。读取网页时可能无需逐步确认。提交表单、上传文件和保存脚本仍需确认。目标网站可以接收你在网页中填写或提交的内容及文件，并按其政策处理。请直接在网页中输入密码、验证码和支付信息，避免将其发到聊天中。

Agent 可以一次查询多个页面区域或填写多个字段。填写前会校验字段，网页可能在内容输入时就处理这些数据。

站点偏好、已保存的网页样式脚本和会话中的任务结果保存在本机。任务检查点可在浏览器会话内临时保存。启用自动运行时，扩展会按需请求对应的网站权限，在匹配页面本地应用已保存的样式或隐藏规则。自动应用规则本身无需调用模型。

## 密钥、权限与本机数据

API 地址、模型配置和密钥保存在当前浏览器配置文件的扩展存储中。验证连接、获取模型和聊天时，扩展会按需使用密钥向所选 API 地址发请求。启用可选网站或 API 地址时，Chrome 可要求授予对该站点的权限。开发者不运营用于接收网页内容、聊天或密钥的中转服务器，不出售这些数据，扩展不包含广告或分析跟踪器。

为在 DeepSeek 面板复用官网登录，适配器会将支持的官网认证项临时保存在扩展的浏览器会话存储中，并为缺少认证项的 DeepSeek 面板补齐登录。网页源标签与聊天路由及有限的诊断状态也可使用会话存储。界面偏好、API 会话、消息及其中的附件数据保存在本机。扩展申请 `unlimitedStorage` 权限，供本机历史会话、附件与脚本共用，避免超过 Chrome 默认存储配额时保存失败。扩展程序逻辑随安装包分发。为嵌入官网，对限定范围内的 DeepSeek 子框架响应会调整防嵌入标头，此范围内官网原有 CSP 防护并不完整。

## 数据用途限制

ReasonQuick 按照 [Chrome 应用商店用户数据政策](https://developer.chrome.com/docs/webstore/program-policies/limited-use) 的有限使用要求，仅为提供上述用户功能使用和传输数据。开发者不会将用户数据用于个性化广告、信用评估或贷款决策。

## 删除与撤销

可以从「网页脚本」菜单关闭自动运行或删除脚本。你可以在会话列表删除 API 聊天记录，在设置中编辑或移除 API 配置，在 Chrome 扩展设置中撤销可选站点权限。移除扩展会清除其本机存储。已传给目标网站、官网或 API 服务的内容和官网自身的登录数据，需通过相应服务或浏览器网站数据设置管理。撤销 API Key 请在签发密钥的服务端操作。

## English summary

ReasonQuick clips the page or selection you choose. An image clip uses a visible-tab capture cropped to the chosen region. Adding an attachment to the official DeepSeek site can upload it before a message is sent. Official DeepSeek and Doubao sessions are handled by those sites. With a custom API chat, the extension sends the required conversation context and supported attachments to your configured endpoint when you send the message. Model discovery uses that endpoint and its configured credential. The dedicated selection tool asks before reading selected text. On supported providers, automatic web search is enabled by default and can be turned off. The provider and its search services may process search queries under their own policies.

When you enable the web Agent and send a task, ReasonQuick may send page URLs, text, links, control details, styles, relevant scripts, action results and, for supported models, images and screenshots to your configured API service. The Agent may fetch multiple visible images without sending website cookies. The image files may include metadata and areas cropped out by the page. When using the DeepSeek Flash Files API, ReasonQuick uploads image attachments and directly retrieved page images to the configured service, requests expiration after one hour and reuses valid file IDs locally. Reads may occur without a separate prompt. Choose read-only, ask or automatic access per site, or turn off the Agent. Websites can receive data entered on their pages. Submitting forms, uploading files to a website and saving scripts require confirmation. Saved style rules can run locally on matching pages with site permission. You can disable automatic execution or delete scripts in the web scripts menu.

Keys, settings, API conversations and attachments are stored in the local browser profile. ReasonQuick requests `unlimitedStorage` to keep conversations, attachments and scripts locally as they grow beyond the default extension quota. Supported official DeepSeek authentication data are temporarily held in browser-session storage for login sharing. The developer does not operate a relay for these data, sell them, or include advertising or analytics trackers. You can delete API conversations, remove a configuration, revoke optional site access or uninstall the extension. ReasonQuick uses and transfers data only to provide the features described here, in line with the Chrome Web Store User Data Policy and its Limited Use requirements. Manage data already sent and revoke keys with the respective service. Contact admin@reasonstand.com for privacy requests.
