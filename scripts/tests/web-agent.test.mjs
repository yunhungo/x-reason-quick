/**
 * @created 2026-12-10
 * @description 验证网页脚本语法、作用范围和聊天工具结果的存储边界
 * @author yunhungo
 */
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { AssistantRuntimeProvider, useExternalStoreRuntime } from '@assistant-ui/react';
import { fromHtml } from 'hast-util-from-html';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { sourceAlias } from '../source-alias.mjs';

const server = await createServer({
  configFile: false, resolve: { alias: sourceAlias },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
after(() => server.close());
const { Thread } = await server.ssrLoadModule('/extension/workspace/Thread/Thread.tsx');
const { ToolActivity } = await server.ssrLoadModule('/extension/workspace/ToolActivity/ToolActivity.tsx');
const { PendingPageScript } = await server.ssrLoadModule('/extension/workspace/Conversation/PendingPageScript.tsx');
const { PageScriptContext } = await server.ssrLoadModule('/extension/workspace/WebScriptsDialog/page-script-context.ts');
const { BrowserTaskControls } = await server.ssrLoadModule('/extension/workspace/BrowserTaskControls/BrowserTaskControls.tsx');
const { AgentMenu } = await server.ssrLoadModule('/extension/workspace/AgentMenu/AgentMenu.tsx');
const { parsePageScript } = await server.ssrLoadModule('/extension/web-agent/script-parser.ts');
const { codeLimit, hostPermission, matchesPage } = await server.ssrLoadModule('/extension/web-agent/script-contract.ts');
const { createPageCapabilities } = await server.ssrLoadModule('/extension/web-agent/page-capabilities.ts');
const { modelWindow, compactContext } = await server.ssrLoadModule('/extension/workspace/context-budget.ts');
const { querySnapshot } = await server.ssrLoadModule('/extension/web-agent/page-query.ts');
const { scriptMention } = await server.ssrLoadModule('/extension/workspace/WebScriptsDialog/script-reference.ts');
const { composerKeys, rememberChoice, readChoice } = await server.ssrLoadModule('/extension/workspace/composer-preferences.ts');
const { scriptOutcome } = await server.ssrLoadModule('/extension/workspace/script-tool-actions.ts');
const { prepareAgentMessages } = await server.ssrLoadModule('/extension/workspace/request-context.ts');
const { createPageTools } = await server.ssrLoadModule('/extension/web-agent/chat-tools.ts');
const { parseHistory, historyPrefix } = await server.ssrLoadModule('/extension/workspace/conversation-history.ts');
const { createTranscript, transcript, toThreadMessage } = await server.ssrLoadModule('/extension/workspace/chat-transcript.ts');
const { transportMessages } = await server.ssrLoadModule('/extension/workspace/agent.ts');
const { linkAnswer, textPrompt } = await server.ssrLoadModule('/extension/workspace/QuickPrompts/page-prompt.ts');
const { pendingScriptActions, shouldResumeScriptActions } = await server.ssrLoadModule('/extension/workspace/script-tool-actions.ts');
const { samePageSite } = await server.ssrLoadModule('/extension/workspace/page-source.ts');
const { pageClickInput } = await server.ssrLoadModule('/extension/web-agent/page-interaction.ts');
const { createBrowserTask, taskContinuation } = await server.ssrLoadModule('/extension/web-agent/browser-task.ts');
const { pagePermission, sitePolicyKey } = await server.ssrLoadModule('/extension/web-agent/site-policy.ts');
const { taskBudget } = await server.ssrLoadModule('/extension/web-agent/task-runtime.ts');
const { interactiveTools } = await server.ssrLoadModule('/extension/web-agent/interactive-tools.ts');
const end = { paused: false, interrupted: false, awaiting: false, declined: false, failed: false, hasAnswer: true };
const { taskTabURL } = await server.ssrLoadModule('/extension/web-agent/page-tabs.ts');
const { recoverableTask } = await server.ssrLoadModule('/extension/workspace/BrowserTaskControls/task-recovery.ts');

const code = 'page.hide(".sponsored");\npage.style("body", { "background-color": "#151515", color: "#eee" });';

test('page scripts are parsed as bounded CSS actions without executing JavaScript', () => {
  assert.deepEqual(parsePageScript('// 夜间阅读\n' + code), [
    { selector: '.sponsored', styles: [['display', 'none']], hide: true },
    { selector: 'body', styles: [['background-color', '#151515'], ['color', '#eee']] },
  ]);
  for (const unsafe of [
    'while (true) page.hide("p");',
    'page["hide"]("p")',
    'page.hide(document.title)',
    'page.style("article", { ...style })',
    'page.style("article", { get color() { return "#eee" } })',
    'page.style("article", { "background-image": "none" })',
    'page.style("svg", { fill: "url(https://example.com/image)" })',
    'page.style("svg", { fill: "vAr(--unknown)" })',
    'page.style("svg", { fill: "red; color: black" })',
    'page.hide("p } body {")',
    '// 没有样式规则',
  ]) assert.throws(() => parsePageScript(unsafe), Error, unsafe);
  assert.throws(() => parsePageScript(code + ' '.repeat(codeLimit)), /字符/);
  const localTheme = Array.from({ length: 48 }, (_, index) => `page.style(".panel-${index}", { color: "#eee" });`).join('\n');
  assert.equal(parsePageScript(localTheme).length, 48);
});

test('page scope ignores URL parameters and site scope retains exact scheme, host and port', () => {
  const url = new URL('http://localhost:8123/article?draft=1#next');
  const script = { origin: url.origin, path: url.pathname };
  assert.equal(matchesPage(script, new URL('http://localhost:8123/article?x=2')), true);
  assert.equal(matchesPage(script, new URL('http://localhost:8123/other')), false);
  assert.equal(matchesPage({ ...script, path: null }, new URL('http://localhost:8123/other')), true);
  assert.equal(matchesPage({ ...script, path: null }, new URL('http://localhost:8000/article')), false);
  assert.equal(hostPermission(url), 'http://localhost/*');
});

test('a refreshed page keeps the agent enabled only in its original tab and site', () => {
  const initial = { id: 7, url: 'https://example.com/article', host: 'example.com' };
  assert.equal(samePageSite(initial, { ...initial }), true);
  assert.equal(samePageSite(initial, { ...initial, url: 'https://example.com/next' }), true);
  assert.equal(samePageSite(initial, { ...initial, id: 8 }), false);
  assert.equal(samePageSite(initial, { ...initial, url: 'https://example.com:8443/next' }), false);
  assert.equal(samePageSite(initial, null), false);
});

test('quick page prompts only send the excerpt for the originating request and keep it out of saved history', () => {
  const content = '正文原文 123';
  const prompt = textPrompt('summary', content, false, false);
  const options = { connection: { provider: 'custom', model: 'example' }, source: null, usePageSelection: false };
  const question = { role: 'user', id: 'first', parts: [{ type: 'text', text: prompt.question }],
    metadata: { quickPage: true, pageExcerpt: prompt.context } };
  const sent = transportMessages([question], options, false);
  assert.equal(sent[0].parts.length, 2);
  assert.equal(JSON.stringify(sent).split(content).length, 2);
  assert.equal(sent[0].metadata.pageExcerpt, undefined);
  const saved = transcript([question]);
  assert.doesNotMatch(JSON.stringify(saved), /正文原文/);
  assert.throws(() => transportMessages(saved, options, false), /已失效/);
  const followUp = { role: 'user', id: 'next', parts: [{ type: 'text', text: '请再精简一点' }] };
  assert.doesNotMatch(JSON.stringify(transportMessages([question, followUp], options, false)), /正文原文/);
  assert.match(textPrompt('translate', content, true, false).question, /选中/);
  assert.match(textPrompt('translate', content, false, true).question, /片段/);
  assert.throws(() => textPrompt('summary', '  ', false, false), /正文/);
});

test('local link lists escape page-supplied Markdown and explicitly identify partial lists', () => {
  const answer = linkAnswer({ entries: [['https://example.org/help', '[伪装](outside)']], truncated: true });
  assert.match(answer, /\\\[伪装\\\]/);
  assert.ok(answer.includes('](<https://example.org/help>)'));
  assert.match(answer, /前 1 条/);
  assert.throws(() => linkAnswer({ entries: [], truncated: false }), /没有可提取/);
});

test('the page prompt sits above the composer outside the transcript and offers just two direct choices', () => {
  function Fixture({ siteChanged }) {
    const runtime = useExternalStoreRuntime({ messages: [], convertMessage: toThreadMessage });
    const prompt = createElement(ToolActivity, {
      part: { type: 'tool-clickPageElement', approval: { id: 'approve' }, input: { name: '展开评论' } },
      source: { url: 'https://example.org/post' }, siteChanged, canRespond: true, onApproval() {},
    });
    return createElement(AssistantRuntimeProvider, { runtime }, createElement(Thread, {
      prompt, quoteDisabled: true, composer: createElement('form', { className: 'chat-composer' }),
    }, '已有消息'));
  }
  const html = renderToStaticMarkup(createElement(Fixture, { siteChanged: false }));
  const root = fromHtml(html, { fragment: true }).children.find((node) => node.properties?.className?.includes('conversation'));
  const panes = root.children.map((node) => node.properties?.className?.[0]);
  assert.deepEqual(panes.slice(0, 2), ['conversation-feed', 'composer-shell'], 'messages scroll independently of the composer');
  assert.match(html, /conversation-transcript.*已有消息.*composer-shell.*composer-float.*点击「展开评论」.*拒绝.*允许.*chat-composer/s);
  const prompt = html.match(/<section class="composer-prompt.*?<\/section>/s)[0];
  assert.equal(prompt.match(/<button\b/g).length, 2);
  assert.doesNotMatch(prompt, /example\.org|来源网页|aria-expanded|aria-haspopup|<details|disabled/);
  const changed = renderToStaticMarkup(createElement(Fixture, { siteChanged: true }));
  assert.match(changed, /已切换网页.*>拒绝<.*disabled=""[^>]*>允许</s);
});

test('one form request lists each proposed value in order and asks for just one decision', () => {
  const fields = [
    { ref: 'one', name: '姓名', value: '小蓝' },
    { ref: 'two', name: '兴趣方向', value: ['摄影', '旅行'] },
    { ref: 'three', name: '接收活动通知', value: false },
    { ref: 'four', name: '备注', value: '' },
    { ref: 'five', name: '可选时段', value: [] },
  ];
  const render = (entries, siteChanged = false) => renderToStaticMarkup(createElement(ToolActivity, {
    part: { type: 'tool-fillPageFields', approval: { id: 'fill' }, input: { fields: entries } },
    source: { url: 'https://example.org/form' }, siteChanged, canRespond: true, onApproval() {},
  }));
  const html = render(fields);
  assert.equal(html.match(/<dt>/g).length, fields.length);
  assert.match(html, /姓名.*小蓝.*兴趣方向.*摄影、旅行.*接收活动通知.*取消勾选.*备注.*清空.*可选时段.*清空/s);
  assert.match(html, /共 5 项.*>拒绝<.*>允许填写</s);
  assert.equal(html.match(/<button\b/g).length, 2);
  assert.doesNotMatch(html, /<input|<select|aria-expanded|aria-haspopup|example\.org/);
  assert.doesNotMatch(render(fields.slice(0, 1)), /共 1 项|data-stacked/);
  const changed = render(fields, true);
  assert.doesNotMatch(changed, /小蓝|摄影|共 5 项/);
  assert.match(changed, /已切换网页.*disabled=""[^>]*>允许填写</s);
});

test('each script decision has a single direct action and no nested editor, disclosure or library controls', () => {
  const draft = { id: 'night', name: '夜间阅读', origin: 'https://example.org', path: '/article', code };
  const pending = ['runPageScript', 'savePageScript'].map((tool) => ({ tool, callId: tool, scriptId: draft.id }));
  const value = { url: new URL(draft.origin + draft.path), controls: { ready: true }, canApprove: true,
    resolve: () => draft, pending };
  const render = () => renderToStaticMarkup(createElement(PageScriptContext.Provider, { value }, createElement(PendingPageScript)));
  const run = render();
  assert.match(run, /运行脚本「夜间阅读」.*跳过.*>运行</s);
  assert.doesNotMatch(run, /example\.org|保存|查看代码|aria-expanded|<form/);
  assert.equal(run.match(/<button\b/g).length, 2);
  pending.shift();
  const save = render();
  assert.match(save, /保存脚本「夜间阅读」.*跳过.*>保存</s);
  assert.doesNotMatch(save, /example\.org|允许运行|查看代码|aria-expanded|<form/);
  assert.equal(save.match(/<button\b/g).length, 2);
  draft.path = null;
  assert.doesNotMatch(render(), /整个网站|仅本页|适用范围/);
  assert.doesNotMatch(save, /整个网站|仅本页|适用范围/);
});

test('a paused task presents a contextual resume action in its own turn', () => {
  const html = renderToStaticMarkup(createElement(BrowserTaskControls, {
    task: { status: 'paused', steps: [] }, locked: false, hint: '', resume() {},
  }));
  assert.match(html, /browser-task-controls.*已暂停.*继续<\/button>/);
  assert.doesNotMatch(html, /继续网页任务/);
});

test('the agent toggle and site permission have independent states even while the agent is off', () => {
  for (const enabled of [false, true]) {
    for (const [mode, label] of Object.entries({ ask: '询问', read: '只读', auto: '自动' })) {
      const html = renderToStaticMarkup(createElement(AgentMenu, {
        host: 'https://example.org', mode, enabled, disabled: false, unsupported: false,
        onToggle() {}, async onMode() {},
      }));
      const buttons = html.match(/<button\b.*?<\/button>/g);
      assert.equal(buttons.length, 2);
      const [toggle, permission] = buttons;
      assert.ok(toggle.includes(`aria-pressed="${enabled}"`) && toggle.includes('#agent'));
      assert.doesNotMatch(toggle, /aria-haspopup|aria-expanded|disabled/);
      assert.match(permission, /aria-haspopup="menu"/);
      assert.doesNotMatch(permission, /aria-pressed|disabled/);
      assert.ok(permission.includes(`>${label}<`));
    }
  }
});

test('browser tools expand on demand, with stable order and separate site, edition and attachment limits', async () => {
  const caps = createPageCapabilities('文章的标题是什么');
  assert.deepEqual(caps.active('ask', true, false), ['inspectPage']);
  assert.equal(caps.observe(), 'read');
  const tools = createPageTools(null, null, false, { capabilities: caps });
  assert.deepEqual(await tools.inspectPage.execute({ include: 'tabs' }, {}), { requested: 'tabs' });
  assert.ok(caps.active('ask', false, false).includes('managePageTabs'));
  caps.observe('form');
  caps.observe('styles');
  caps.observe('controls', 'screenshot');
  const active = caps.active('auto', true, false);
  assert.equal(new Set(active).size, active.length);
  for (const name of ['clickPageElement', 'submitPageForm', 'handlePageDialog', 'runPageScript', 'capturePageScreenshot']) {
    assert.ok(active.includes(name));
  }
  assert.ok(!active.includes('uploadPageFile'));
  assert.deepEqual(caps.active('block', true, false), []);
  assert.deepEqual(caps.active('read', true, false), caps.active('auto', true, true));
  assert.ok(!caps.active('read', true, false).some((name) => /^(click|fill|run|save|submit|manage|handle)/.test(name)));
  assert.ok(!caps.active('ask', false, false).includes('handlePageDialog'));
  const reverse = createPageCapabilities('截图，点击，填写表单，生成主题脚本，打开新标签');
  assert.deepEqual(reverse.active('auto', true, false), active);
  assert.ok(createPageCapabilities('附件', false, true).active('ask', false, false).includes('uploadPageFile'));
  assert.ok(createPageCapabilities('请继续', true).active('ask', false, false).includes('revisePageScript'));
  assert.equal(pageClickInput.safeParse({ ref: 'e0123abcd.z', name: '下一页' }).success, true);
  assert.equal(pageClickInput.safeParse({ ref: 'e1', name: '下一页' }).success, false);
});

test('visual requests and rendered image observations expose capture without changing ordinary text reads', async () => {
  for (const request of ['这个帖子的配图里写了什么？', '帮我读图', '这张图', '附图', 'Read the photo', 'OCR']) {
    const capabilities = createPageCapabilities(request);
    assert.ok(capabilities.active('read', false, false).includes('capturePageScreenshot'), request);
    assert.deepEqual(capabilities.active('block', false, false), []);
  }
  const capabilities = createPageCapabilities('帖子讲了什么');
  assert.deepEqual(capabilities.active('ask', false, false), ['inspectPage']);
  const ref = 'i12345678.1';
  const session = {
    target: () => null,
    async inspectImages(query, selector) {
      assert.equal(query, '作者');
      assert.equal(selector, 'article');
      return { view: 'images', elements: [{ ref, post: '作者', width: 500, height: 320 }] };
    },
  };
  const tools = createPageTools(null, null, true, { capabilities, session });
  const images = await tools.inspectPage.execute({ view: 'images', query: '作者', selector: 'article' }, {});
  assert.equal(images.elements[0].ref, ref);
  assert.deepEqual(capabilities.active('read', false, false), ['inspectPage', 'readPageImages', 'capturePageScreenshot']);
  const capture = tools.capturePageScreenshot;
  assert.ok(capture.inputSchema.safeParse({ ref }).success);
  assert.ok(!capture.inputSchema.safeParse({ ref: 'e12345678.1' }).success);
  assert.match((await capture.execute({ ref, selector: 'body' }, {})).error, /只能选一种/);
  assert.match((await capture.execute({ ref, fullPage: true }, {})).error, /只能选一种/);
});

test('empty img matches preserve JS semantics and direct the agent to rendered pictures', async () => {
  const capabilities = createPageCapabilities('看一下当前帖子');
  const session = {
    target: () => null,
    inspect: async () => ({ scope: 'local', elements: [], matches: [[]] }),
  };
  const { inspectPage } = createPageTools(null, null, true, { capabilities, session });
  const select = (css) => inspectPage.execute({ script: `return page.select("${css}").map(i=>i.src)` }, {});
  assert.deepEqual(await select('article h1'), { result: [] });
  assert.deepEqual(capabilities.active('ask', false, false), ['inspectPage']);
  const missing = await select('article img');
  assert.deepEqual(missing.result, []);
  assert.match(missing.hint, /view=images/);
  assert.match((await inspectPage.execute({ selector: 'img' }, {})).hint, /view=images/);
  assert.ok(capabilities.active('ask', false, false).includes('capturePageScreenshot'));
});

const evidenceOptions = { keepToolHistory: false, keepTurnReasoning: true, keepHostedResults: false, keepCurrentToolResults: true };
const question = { role: 'user', content: '检查按钮' };
const controls = [{ ref: 'e12345678.1', name: '展开', expanded: false }, { ref: 'e12345678.2', name: '登录' }];
function resultParts(toolCallId, toolName, input, output) {
  return [
    { role: 'assistant', content: [{ type: 'tool-call', toolName, toolCallId, input }] },
    { role: 'tool', content: [{ type: 'tool-result', toolName, toolCallId, output }] },
  ];
}
function snapshot(id, extra = {}, query = '展开') {
  return resultParts(String(id), 'inspectPage', { query }, { type: 'json', value: {
    scope: 'document-one', view: 'controls', url: 'https://example.org/page', elements: controls, ...extra,
  } });
}
const project = (messages) => prepareAgentMessages(messages, evidenceOptions);
const lastValue = (messages) => project(messages).at(-1).content[0].output.value;

test('repeated observations retain the exact model prefix and link changes to the full baseline', () => {
  const messages = [question, ...snapshot(1)];
  const original = structuredClone(messages);
  for (let i = 2; i <= 10; i++) {
    const before = project(messages);
    messages.push(...snapshot(i, { goalMet: false }));
    assert.deepEqual(project(messages).slice(0, before.length), before);
    assert.deepEqual(lastValue(messages), { sameAs: 1, goalMet: false });
  }
  const changed = { ...controls[0], expanded: true };
  messages.push(...snapshot(11, { goalMet: true, elements: [changed, controls[1]] }));
  assert.deepEqual(lastValue(messages), { base: 1, changed: [{ at: 1, element: changed }], goalMet: true });
  assert.equal(lastValue([...messages, ...snapshot(12)]).sameAs, 1);
  const replacement = [{ ...controls[0], ref: 'e12345678.3' }, controls[1]];
  assert.deepEqual(lastValue([...messages, ...snapshot(13, { elements: replacement })]).elements, replacement);
  assert.deepEqual(messages.slice(0, original.length), original);
  assert.ok(!JSON.stringify(project(messages)).includes('document-one'));
});

test('a query change, document replacement, action, error or new turn requires fresh evidence', () => {
  const messages = [question, ...snapshot(1)];
  for (const next of [snapshot(2, {}, '登录'), snapshot(2, { scope: 'document-two' }), snapshot(2, { scope: undefined }),
    snapshot(2, { view: 'form' }), snapshot(2, { url: 'https://example.org/other' }),
    [...resultParts('write', 'fillPageFields', {}, { type: 'json', value: { status: 'verified' } }), ...snapshot(2)],
    [...resultParts('error', 'inspectPage', {}, { type: 'json', value: { error: 'page changed' } }), ...snapshot(2)]]) {
    assert.deepEqual(lastValue([...messages, ...next]).elements, controls);
  }
  const fresh = project([...messages, question, ...snapshot(2)]);
  assert.equal(fresh.at(-1).content[0].output.value.snapshot, 1);
  assert.equal(fresh.filter((message) => message.role === 'tool').length, 1);
});

test('one observation retains large fields up to the 36k budget and signals overflow', () => {
  const options = Array.from({ length: 480 }, (_, id) => ({ name: '内容'.repeat(80), value: String(id) }));
  const select = (count) => lastValue([question, ...snapshot(1, {
    elements: [{ name: '国家', options: options.slice(0, count) }],
  })]);
  const complete = select(300);
  assert.equal(complete.truncated, undefined);
  assert.deepEqual(complete.elements[0].options, options.slice(0, 300));
  const limited = select(480);
  assert.equal(limited.truncated, true);
  assert.ok(limited.elements[0].options.length >= 300 && limited.elements[0].options.length < 320);
});

test('60k budget rollover retains call pairs, action receipts and goals without dangling snapshot references', () => {
  const receipt = resultParts('action', 'clickPageElement', {}, { type: 'json', value: { status: 'verified', dispatched: true } });
  const big = { excerpt: '甲'.repeat(40_000), goalMet: true };
  const messages = [question, ...receipt, ...snapshot(1, big), ...snapshot(2, big),
    ...snapshot(3, { excerpt: '乙'.repeat(40_000) }), ...snapshot(4, { excerpt: '丙'.repeat(7_000) })];
  const before = project(messages);
  assert.equal(before[4].content[0].output.value.excerpt, big.excerpt);
  assert.equal(before[6].content[0].output.value.sameAs, 1);
  messages.push(...snapshot(5, { excerpt: '丁'.repeat(2_000) }));
  const prepared = project(messages);
  assert.equal(prepared.length, messages.length);
  assert.deepEqual(prepared.slice(1, 3), receipt);
  for (const index of [4, 6]) assert.deepEqual(prepared[index].content[0].output.value, { omitted: true, goalMet: true });
  assert.ok(!JSON.stringify(prepared).includes('sameAs'));
  assert.equal(lastValue(messages).snapshot, 5);
});

test('one assistant step can have separate screenshot results and the next capture replaces the whole batch', () => {
  const shot = id => resultParts(id, 'capturePageScreenshot', {}, { type: 'content',
    value: [{ type: 'image-data', mediaType: 'image/jpeg', data: id }] });
  const [first, left] = shot('left');
  const [second, right] = shot('right');
  const pair = [question, { role: 'assistant', content: [...first.content, ...second.content] }, right, left];
  const images = messages => project(messages).filter(message => message.role === 'tool')
    .flatMap(message => message.content.flatMap(({ output }) => output.type === 'content' ? [output.value[0].data] : []));
  assert.deepEqual(images(pair), ['right', 'left']);
  assert.deepEqual(images([...pair, ...shot('new')]), ['new']);
  assert.deepEqual(images(pair), ['right', 'left']);
});

test('image eviction counts only real screenshots and keeps errors and the original UI results', () => {
  const shot = (id) => resultParts(id, 'capturePageScreenshot', {}, { type: 'content',
    value: [{ type: 'image-data', mediaType: 'image/jpeg', data: id }] });
  const failure = resultParts('error', 'capturePageScreenshot', {}, { type: 'text', value: '获取截图失败' });
  const messages = [question, ...shot('first-image'), ...shot('second-image'), ...failure];
  const prepared = JSON.stringify(project(messages));
  assert.ok(!prepared.includes('"data":"first-image"'));
  assert.ok(prepared.includes('"data":"second-image"') && prepared.includes('获取截图失败'));
  assert.equal(messages[2].content[0].output.value[0].data, 'first-image');
});

test('ordinary clicks use explicit approval and a bounded postcondition', async () => {
  const tools = createPageTools(null, null);
  const input = { ref: crypto.randomUUID(), name: '展开评论', expect: { selector: '#comments', state: 'visible' } };
  assert.equal(await tools.clickPageElement.needsApproval(input, { toolCallId: 'click', messages: [] }), true);
  assert.equal(pageClickInput.safeParse(input).success, true);
  for (const path of ['https://other.example/', '//other.example/', '/\\other.example/']) {
    assert.equal(pageClickInput.safeParse({ ...input, expect: { path } }).success, false);
  }
  const output = await tools.clickPageElement.execute(input, { toolCallId: 'click', messages: [] });
  assert.equal(output.dispatched, false);
  assert.equal(output.status, 'blocked');
});

test('task checkpoint records uncertainty and blocks a second dispatch before verification', async () => {
  const source = { id: 7, url: 'https://example.com/article', host: 'example.com' };
  const task = createBrowserTask('profile', source, 'conversation', 'run', '展开评论');
  let changes = 0;
  const click = () => task.perform('点击', '展开', 'same-button', async () => {
    changes++;
    return { status: 'unverified', dispatched: true };
  });
  for (let i = 0; i < 3; i++) await click();
  assert.equal((await click()).error !== undefined, true);
  assert.equal(changes, 1);
  await task.finish(end);
  assert.equal(task.get().status, 'partial');
  assert.match(taskContinuation(task.get()), /结果尚不明确/);
  await task.pause();
  assert.equal((await click()).error !== undefined, true);
  assert.equal(changes, 1);
});

test('recovery belongs to the latest question and distinguishes retry from resuming actual activity', () => {
  const source = { id: 7, url: 'https://example.com/article', host: 'example.com' };
  const task = createBrowserTask('profile', source, 'conversation', 'run', '展开评论').get();
  const question = { id: task.id, role: 'user', parts: [] };
  assert.equal(recoverableTask(task, 'another-question', question, false), undefined);
  assert.equal(recoverableTask({ ...task, status: 'complete' }, task.id, question, false), undefined);
  assert.equal(recoverableTask(task, task.id, question, true), undefined);
  assert.equal(recoverableTask(task, task.id, question, false), task);
  const reply = { id: 'reply', role: 'assistant', parts: [
    { type: 'tool-inspectPage', state: 'output-available', toolCallId: 'read', input: {}, output: { elements: [] } },
  ] };
  for (const message of [reply, transcript([reply])[0]]) {
    assert.equal(recoverableTask(task, task.id, message, true), task);
  }
});

test('an unmet plan after a delivered answer is not an interruption, but handoffs remain actionable', () => {
  const task = { id: 'q', status: 'partial', steps: [], plan: { met: false } };
  const answer = { id: 'a', role: 'assistant', parts: [{ type: 'text', text: '已提供脚本。' }] };
  assert.equal(recoverableTask(task, 'q', answer, false), undefined);
  assert.equal(task.plan.met, false);
  assert.equal(recoverableTask(task, 'q', { ...answer, metadata: { outcome: 'interrupted' } }, false), task);
  for (const result of ['needs-user', 'pending', 'partial']) {
    const waiting = { ...task, steps: [{ result }] };
    assert.equal(recoverableTask(waiting, 'q', answer, false), waiting);
  }
});

test('form preflight omits values and a handoff cannot write even if the field later changes', async (t) => {
  const target = { tabId: 7, documentId: 'current-page', url: 'https://example.com/article' };
  const source = { id: target.tabId, url: target.url, host: 'example.com' };
  // Node 22 lacks Web Locks. Model an uncontended browser lock for this test only.
  const locks = {
    async request(name, { signal }, run) {
      assert.equal(name, `dsquick:page-actions:${target.tabId}`);
      signal?.throwIfAborted();
      return run();
    },
  };
  t.mock.getter(globalThis, 'navigator', () => ({ locks }));
  const checks = [];
  const field = { name: '字段', ref: crypto.randomUUID() };
  let result = { status: 'needs-user', detail: '请在网页上自行填写。' };
  const original = globalThis.chrome;
  globalThis.chrome = { scripting: { executeScript: async ({ args }) => {
    if (args[1] === '字段') return [{ result: { elements: [{ ...field, selector: '#field' }] } }];
    checks.push(args[1]);
    return [{ result }];
  } } };
  t.after(() => {
    if (original === undefined) delete globalThis.chrome;
    else globalThis.chrome = original;
  });
  const task = createBrowserTask('profile', source, 'conversation', 'run', '填写表单');
  const tools = createPageTools(source, target, false, { task });
  await tools.inspectPage.execute({ query: '字段' }, {});
  const input = { fields: [{ ...field, value: 'private' }] };
  const options = { toolCallId: 'fill', messages: [] };
  assert.equal(await tools.fillPageFields.needsApproval(input, options), false);
  result = { status: 'verified', detail: '字段现已变化' };
  assert.equal((await tools.fillPageFields.execute(input, options)).status, 'needs-user');
  assert.deepEqual(checks, [{ kind: 'check-fields', input: { fields: [field] } }]);
  assert.equal(await tools.fillPageFields.needsApproval(input, { ...options, toolCallId: 'ordinary' }), true);
  await task.finish(end);
  assert.equal(task.get().status, 'partial');
  assert.match(taskContinuation(task.get()), /手动处理/);
  assert.doesNotMatch(JSON.stringify(task.get()), /private/);
  const resumed = createBrowserTask('profile', source, 'conversation', 'next', '继续网页任务', task.get());
  await resumed.finish(end);
  assert.equal(resumed.get().status, 'partial');
  await resumed.observe(async () => false, true);
  await resumed.finish(end);
  assert.equal(resumed.get().status, 'answered');
});

test('task tabs resolve only same-origin routes, including the original port', () => {
  const source = { id: 7, url: 'https://example.com:8443/a', host: 'example.com' };
  assert.equal(taskTabURL(source, '/b')?.href, 'https://example.com:8443/b');
  assert.equal(taskTabURL(source, 'https://example.com/b'), null);
  assert.equal(taskTabURL(source, 'https://different.example:8443/b'), null);
  assert.equal(taskTabURL(source, 'javascript:void(0)'), null);
});

test('screenshot bytes reach visual tool outputs without leaking into text-only requests or chat history', async () => {
  const image = 'data:image/jpeg;base64,AAAA';
  const output = { image, detail: '截图' };
  const textTool = createPageTools(null, null).capturePageScreenshot;
  const visionTool = createPageTools(null, null, true).capturePageScreenshot;
  assert.equal((await textTool.toModelOutput({ output })).type, 'text');
  assert.ok(!JSON.stringify(await textTool.toModelOutput({ output })).includes('AAAA'));
  assert.deepEqual((await visionTool.toModelOutput({ output })).value[1],
    { type: 'image-data', data: 'AAAA', mediaType: 'image/jpeg' });
  const messages = [{ id: 'a', role: 'assistant', parts: [
    { type: 'text', text: '已截图' },
    { type: 'tool-capturePageScreenshot', toolCallId: 's', state: 'output-available', input: { showInReply: true }, output },
  ] }];
  const [{ metadata: { browserSteps: [step] } }] = createTranscript()(messages);
  assert.equal(step.screenshot, image);
  assert.equal(step.showInReply, true);
  const saved = transcript(messages);
  assert.ok(!JSON.stringify(saved).includes(image));
});

test('drafts work before observation and page reads stay pinned without a per-tool call cap', async (t) => {
  const target = { tabId: 7, documentId: 'current-page', url: 'https://example.com/article?private=1' };
  const source = { id: target.tabId, url: target.url, host: 'example.com' };
  const dom = { url: 'https://example.com/article', title: '文章', elements: [{ selector: '.sponsored' }] };
  let live = false;
  const calls = [];
  const original = globalThis.chrome;
  globalThis.chrome = { scripting: { executeScript: async (options) => {
    calls.push(options);
    return live ? [{ result: dom }] : [];
  } } };
  t.after(() => {
    if (original === undefined) delete globalThis.chrome;
    else globalThis.chrome = original;
  });
  const tools = createPageTools(source, target);
  const invocation = { toolCallId: 'observe', messages: [] };
  const proposal = { code, name: '夜间阅读' };
  assert.deepEqual((await tools.proposePageScript.execute(proposal, invocation)).draft.code, code);
  assert.ok((await tools.inspectPage.execute({ query: '' }, invocation)).error);
  const { draft } = await tools.proposePageScript.execute(proposal, invocation);
  assert.equal((await createPageTools(source, null).proposePageScript.execute(proposal, invocation)).draft.origin, draft.origin);
  live = true;
  for (let i = 0; i < 7; i++) assert.deepEqual(await tools.inspectPage.execute({ query: '.sponsored' }, invocation), dom);
  assert.deepEqual(calls.at(-1).target, { tabId: 7, documentIds: ['current-page'] });
  assert.equal(draft.origin, 'https://example.com');
  assert.equal(draft.path, null);
  assert.equal(draft.code, code);
  const receipt = await tools.proposePageScript.toModelOutput({ output: { draft } });
  assert.deepEqual(receipt.value, { draft: { name: draft.name, id: draft.id } });
  assert.ok((await tools.proposePageScript.execute({ ...proposal, code: 'document.body.remove()' }, invocation)).error);

  const messages = [
    { id: 'ask', role: 'user', parts: [{ type: 'text', text: '当前网页使用夜间主题' }] },
    { id: 'reply', role: 'assistant', parts: [
      { type: 'tool-inspectPage', toolCallId: 'observe', state: 'output-available', input: { query: '' }, output: dom },
      { type: 'tool-proposePageScript', toolCallId: 'script', state: 'output-available', input: proposal, output: { draft } },
    ] },
  ];
  const id = crypto.randomUUID();
  const connection = { provider: 'custom', model: 'example' };
  const saved = parseHistory(historyPrefix + id, { id, connection, title: '脚本', updated: Date.now(),
    revision: crypto.randomUUID(), messages: transcript(messages) });
  assert.deepEqual(saved.messages[1].metadata.pageScripts, [draft]);
  assert.deepEqual(saved.messages[1].parts, []);
  const options = { connection, effort: 'off', source, useWebAgent: true };
  const sent = JSON.stringify(transportMessages(saved.messages, options, false));
  assert.ok(sent.includes('先前为此页面提议的脚本'));
  assert.ok(!sent.includes('page.hide'));
  const browserContext = { capabilities: createPageCapabilities('文章标题'), drafts: new Map() };
  const ordinary = transportMessages(saved.messages, { ...options, browserContext }, false);
  assert.ok(!JSON.stringify(ordinary).includes(draft.id));
  assert.equal(browserContext.drafts.get(draft.id).code, code);
  assert.ok(!sent.includes('private=1'));
  assert.equal(transportMessages(saved.messages, { ...options, useWebAgent: false }, false).length, 1);
  const liveMessages = transportMessages(messages, options, false);
  assert.equal(liveMessages[1].parts[0].type, 'tool-inspectPage');
  const nextTurn = [...messages, { id: 'next', role: 'user', parts: [{ type: 'text', text: '新任务' }] }];
  assert.ok(!JSON.stringify(transportMessages(nextTurn, options, false)).includes('tool-inspectPage'));
});

test('script discovery and revision use the local scoped library without reading the page', async (t) => {
  const script = { id: crypto.randomUUID(), name: '旧脚本', code, origin: 'https://example.com', path: null, autoRun: true };
  const foreign = { ...script, id: crypto.randomUUID(), origin: 'https://other.example' };
  const original = globalThis.chrome;
  globalThis.chrome = { storage: { local: { get: async () => ({ 'dsquick:webScripts:v1': [script, foreign] }) } } };
  t.after(() => { if (original === undefined) delete globalThis.chrome; else globalThis.chrome = original; });
  const tools = createPageTools({ id: 7, url: 'https://example.com/article', host: 'example.com' }, null);
  const call = { toolCallId: 'library', messages: [] };
  const { scripts } = await tools.listPageScripts.execute({}, call);
  assert.deepEqual(scripts.map(({ id }) => id), [script.id]);
  assert.equal(scripts[0].code, undefined);
  assert.equal((await tools.readPageScript.execute({ scriptId: script.id }, call)).script.revision, 0);
  assert.ok((await tools.readPageScript.execute({ scriptId: foreign.id }, call)).error);
  const { draft } = await tools.revisePageScript.execute({ scriptId: script.id, name: '优化版', code: 'page.hide(".sponsor")' }, call);
  assert.deepEqual(draft.base, { id: script.id, revision: 0 });
  assert.equal(draft.path, null);
  assert.notEqual(draft.id, script.id);
  assert.equal((await tools.readPageScript.execute({ scriptId: draft.id }, call)).script.code, draft.code);
  const revised = await tools.revisePageScript.execute({ scriptId: draft.id, name: '再次修改', code }, call);
  assert.deepEqual(revised.draft.base, draft.base);
  assert.notEqual(revised.draft.id, draft.id);
  const otherSite = createPageTools({ id: 1, url: 'https://other.example/', host: 'other.example' }, null, false,
    { drafts: new Map([[draft.id, draft]]) });
  assert.ok((await otherSite.readPageScript.execute({ scriptId: draft.id }, call)).error);
});

test('run and save requests appear live, keep their outputs for the same turn and resume once', () => {
  const id = crypto.randomUUID();
  const incoming = {
    id: 'assistant', role: 'assistant', parts: [
      { type: 'step-start' },
      { type: 'tool-runPageScript', state: 'input-available', toolCallId: 'run', input: { scriptId: id } },
      { type: 'tool-savePageScript', state: 'input-available', toolCallId: 'save', input: { scriptId: id } },
    ],
  };
  assert.deepEqual(pendingScriptActions(incoming).map(({ callId }) => callId), ['run', 'save']);
  assert.equal(createTranscript()([incoming]).length, 1);
  assert.equal(transcript([incoming]).length, 0);
  const resumed = new Set();
  assert.equal(shouldResumeScriptActions([incoming], resumed), false);
  const approved = { ...incoming, parts: incoming.parts.map((part) => part.type === 'step-start' ? part : {
    ...part, state: 'output-available', output: { status: part.toolCallId === 'run' ? 'applied' : 'skipped', scriptId: id },
  }) };
  assert.equal(shouldResumeScriptActions([approved], resumed), true);
  assert.equal(shouldResumeScriptActions([approved], resumed), false);
});

const page = { id: 17, url: 'https://example.org/notes', host: 'example.org' };
const target = { tabId: page.id, documentId: 'notes', url: page.url };
const check = { tabId: page.id, path: '/notes', expect: { selector: '#receipt', state: 'visible', text: '已送达' } };
function run(previous) {
  return createBrowserTask('profile', page, 'conversation', crypto.randomUUID(), '提交并检查回执', previous);
}

function mockSite(t, read) {
  const original = globalThis.chrome;
  globalThis.chrome = { storage: { local: { get: async (key) => ({ [key]: read(key) }) } } };
  t.after(() => {
    if (original === undefined) delete globalThis.chrome;
    else globalThis.chrome = original;
  });
}

test('runtime separates answers, approvals, blocked actions, refusals and confirmed outcomes', async () => {
  for (const [event, status] of [[end, 'answered'], [{ ...end, awaiting: true }, 'approval'],
    [{ ...end, paused: true }, 'paused'], [{ ...end, failed: true }, 'partial'],
    [{ ...end, declined: true }, 'declined'], [{ ...end, interrupted: true }, 'partial']]) {
    const task = run();
    await task.finish(event);
    assert.equal(task.get().status, status);
  }
  const task = run();
  await task.perform('提交', '提交建议', 'first', async () => ({ status: 'blocked' }));
  await task.finish(end);
  assert.equal(task.get().status, 'partial');
  await task.perform('点击', '查看', 'other', async () => ({ status: 'verified' }));
  await task.finish(end);
  assert.equal(task.get().status, 'partial');
  await task.perform('提交', '提交建议', 'first', async () => ({ status: 'already-met' }));
  await task.finish(end);
  assert.equal(task.get().status, 'complete');
  assert.equal(task.get().steps[0].result, 'blocked');
  assert.equal(task.get().steps[0].resolved, true);
});

test('a delayed receipt resolves the original action on resume without re-dispatching it', async () => {
  const task = run();
  let sent = 0;
  const submit = (instance) => instance.perform('提交', '提交建议', 'submit #advice', async () => {
    sent++;
    return { status: 'unverified', dispatched: true };
  }, undefined, check);
  await submit(task);
  await task.finish(end);
  const next = run(structuredClone(task.get()));
  assert.match((await submit(next)).error, /读取/);
  await next.observe(async () => false, true);
  assert.match((await submit(next)).error, /勿重复/);
  assert.equal(sent, 1);
  await next.observe(async (condition) => {
    assert.deepEqual(condition, check);
    return true;
  }, true);
  await next.finish(end);
  assert.equal(next.get().status, 'complete');
  assert.equal(next.get().steps.length, 1);
  assert.equal(next.get().steps[0].resolved, true);
  assert.match((await submit(next)).error, /勿重复提交/);
  assert.equal(sent, 1);
});

test('the final page condition can fail even when intermediate actions succeeded', async () => {
  const task = run();
  const steps = ['填写内容', '等待回执'];
  await task.plan(steps, check);
  await task.perform('填写', '昵称', 'nickname', async () => ({ status: 'verified' }));
  assert.match((await task.plan(steps, check)).error, /不能替换/);
  await task.observe(async () => false, true);
  await task.finish(end);
  assert.equal(task.get().status, 'partial');
  const resumed = run(task.get());
  assert.match(taskContinuation(resumed.get()), /等待回执/);
  assert.deepEqual(await resumed.observe(async () => true, true), { goalMet: true });
  await resumed.finish(end);
  assert.equal(resumed.get().status, 'complete');
});

test('task budget is cumulative across SDK approval requests and restored task ids', async () => {
  const task = run();
  await task.beginModelStep();
  await task.finish({ ...end, awaiting: true });
  const resumed = run(task.get());
  for (let index = 1; index < taskBudget.modelSteps; index++) await resumed.beginModelStep();
  await assert.rejects(resumed.beginModelStep(), /停止/);
  assert.equal(resumed.get().status, 'limit');
  const operations = run();
  let changes = 0;
  for (let index = 0; index <= taskBudget.actions; index++) {
    await operations.perform('填写', '名称', String(index), async () => {
      changes++;
      return { status: 'verified' };
    });
  }
  assert.equal(changes, taskBudget.actions);
  assert.equal(operations.get().status, 'limit');
});

test('fresh field references cannot repeat an uncertain write to the same observed selector', async () => {
  const task = run();
  let writes = 0;
  const session = {
    target: () => target,
    observedSelector: () => '#nickname',
    fill: async () => { writes++; return { status: 'unverified', dispatched: true }; },
  };
  const { fillPageFields } = interactiveTools(session, { task });
  const fill = (ref) => fillPageFields.execute({ fields: [{ ref, name: '昵称', value: 'private' }] }, { toolCallId: ref });
  await fill('first-ref');
  assert.match((await fill('second-ref')).error, /勿重复/);
  assert.equal(writes, 1);
  assert.doesNotMatch(JSON.stringify(task.get()), /private|nickname|first-ref/);
});

test('site policy permits only low risk automation, rechecks mode and enforces preflight at dispatch', async (t) => {
  let mode = 'auto';
  mockSite(t, (key) => key === sitePolicyKey ? { 'https://example.org': mode } : undefined);
  let safe = false;
  const sent = [];
  const session = {
    target: () => target, checkClick: async () => safe ? 'navigate' : 'confirm', observedSelector: () => undefined,
    click: async (...args) => { sent.push(args[3]); return { status: 'verified' }; },
  };
  const tools = interactiveTools(session, {});
  const options = { toolCallId: 'button' };
  for (const name of ['submitPageForm', 'uploadPageFile', 'handlePageDialog']) {
    assert.equal(await tools[name].needsApproval({}, options), true);
  }
  assert.equal(await tools.managePageTabs.needsApproval({ action: 'close' }, options), true);
  assert.equal(pagePermission('auto', 'save-style'), 'confirm');
  assert.equal(pagePermission('read', 'navigate'), 'deny');
  assert.equal(pagePermission('block', 'fill'), 'deny');
  const input = { name: '展开', ref: 'ref' };
  assert.equal(await tools.clickPageElement.needsApproval(input, options), true);
  safe = true;
  assert.equal(await tools.clickPageElement.needsApproval(input, options), false);
  mode = 'ask';
  assert.match((await tools.clickPageElement.execute(input, options)).error, /变更/);
  assert.deepEqual(sent, []);
  mode = 'auto';
  assert.equal(await tools.clickPageElement.needsApproval(input, options), false);
  await tools.clickPageElement.execute(input, options);
  assert.deepEqual(sent, ['auto']);
  session.checkClick = async () => 'manual';
  assert.equal(await tools.submitPageForm.needsApproval(input, options), false);
  session.checkClick = async () => 'confirm';
  assert.equal((await tools.submitPageForm.execute(input, options)).status, 'needs-user');
  assert.deepEqual(sent, ['auto']);
});

test('script persistence is opt-in for the current question and closes after a decision', async () => {
  const actions = (cap) => cap.active('auto', false, false);
  for (const text of ['帮我调整主题', '先写脚本不保存', '怎么保存这个脚本？', '不要再询问保存', '尝试运行脚本',
    '把表单保存', '点击 保存', 'click Save', 'save the article', 'look at the script, do not save it', 'don’t save the script']) {
    const capabilities = createPageCapabilities(text, true);
    assert(!actions(capabilities).includes('savePageScript'));
    assert(actions(capabilities).includes('runPageScript'));
    const tools = createPageTools(null, null, false, { capabilities }, true);
    const skipped = await tools.savePageScript.execute({ scriptId: crypto.randomUUID() }, {});
    assert.equal(skipped.status, 'skipped');
  }
  for (const text of ['把这个脚本保存', '请保存脚本', 'Please save the script', 'preview and save it'])
    assert(actions(createPageCapabilities(text)).includes('savePageScript'));
  const cap = createPageCapabilities('自动应用主题并保存');
  assert(actions(cap).includes('savePageScript'));
  assert(!cap.active('read', false, false).includes('savePageScript'));
  assert.equal(createPageTools(null, null, false, { capabilities: cap }, true).savePageScript.execute, undefined);
  cap.closeSave();
  cap.observe('styles');
  assert(!actions(cap).includes('savePageScript'));
  assert(!actions(createPageCapabilities('生成并保存脚本', true, false, '继续')).includes('savePageScript'));
});

test('an unsaved draft can be revised without creating a saved base or granting access to another site', async (t) => {
  const original = globalThis.chrome;
  globalThis.chrome = { storage: { local: { get: async () => ({}) } } };
  t.after(() => { if (original === undefined) delete globalThis.chrome; else globalThis.chrome = original; });
  const drafts = new Map();
  const source = { id: 1, url: 'https://example.org/text', host: 'example.org' };
  const tools = createPageTools(source, null, false, { drafts });
  const { draft } = await tools.proposePageScript.execute({ name: '第一次', code }, {});
  const edit = await tools.revisePageScript.execute({ scriptId: draft.id, name: '第二次', code }, {});
  assert.equal(edit.draft.base, undefined);
  assert.equal(edit.draft.path, null);
  assert.notEqual(edit.draft.id, draft.id);
  const part = { type: 'tool-revisePageScript', state: 'output-available', toolCallId: 'edit', output: edit };
  assert.equal(scriptOutcome({ role: 'assistant', parts: [part] }), 'delivered');
  assert.equal(scriptOutcome({ role: 'assistant', parts: [{ ...part, type: 'tool-savePageScript', output: { status: 'skipped' } }] }), 'declined');
  const other = createPageTools({ ...source, url: 'https://other.org/text' }, null, false, { drafts });
  assert((await other.revisePageScript.execute({ scriptId: draft.id, name: '第三次', code }, {})).error);
});

test('script mention replaces only the text at the caret, not addresses or previous content', () => {
  assert.deepEqual(scriptMention('检查 @夜间 后续', 6), { from: 3, to: 6, query: '夜间' });
  assert.deepEqual(scriptMention('用@JS', 4), { from: 1, to: 4, query: 'js' });
  assert.equal(scriptMention('me@example', 10), undefined);
  assert.equal(scriptMention('上一行@内容\n新行', 9), undefined);
});

test('only an explicitly referenced script ID and name are sent, and prior screenshots do not cross turns', () => {
  const reference = { id: crypto.randomUUID(), name: '夜间阅读', path: null, origin: 'https://example.com' };
  const options = { connection: { provider: 'custom', model: 'test' }, effort: 'off', useWebAgent: true,
    source: { url: reference.origin + '/' } };
  const messages = [{ id: 'a', role: 'assistant', parts: [{ type: 'tool-capturePageScreenshot',
    state: 'output-available', output: { image: 'data:image/png;base64,invalid' } }] },
    { id: 'b', role: 'user', metadata: { scriptReference: reference }, parts: [{ type: 'text', text: '运行情况' }] }];
  const sent = JSON.stringify(transportMessages(messages, options, false));
  assert.match(sent, /夜间阅读/);
  assert(sent.includes(reference.id));
  assert.doesNotMatch(sent, /base64|example.com/);
  assert(!JSON.stringify(transportMessages(messages, { ...options, useWebAgent: false }, false)).includes(reference.id));
});

test('compact requests start exactly at 90%, retaining the current tool exchange and the user-visible history', () => {
  const budget = { limit: 10000, fallback: false };
  const original = [
    { role: 'system', content: 'policy' },
    { role: 'user', content: 'first objective' },
    { role: 'assistant', content: 'x'.repeat(12000) + 'final decision' },
    { role: 'user', content: 'current objective' },
    { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'call', toolName: 'inspectPage', input: {} }] },
    { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'call', toolName: 'inspectPage', output: { type: 'text', value: 'target' } }] },
  ];
  const snapshot = JSON.stringify(original);
  const size = compactContext(original, budget, { overhead: 0 }).used;
  const early = compactContext(original, budget, { overhead: 8990 - size });
  assert.equal(early.used, 8990);
  assert.equal(early.messages, original);
  const at = compactContext(original, budget, { overhead: 9000 - size });
  assert.equal(at.folded, 1);
  assert.deepEqual(at.messages.slice(-3), original.slice(-3));
  assert.equal(at.messages[0], original[0]);
  assert(JSON.stringify(at.messages).includes('first objective'));
  assert(JSON.stringify(at.messages).includes('final decision'));
  assert.equal(JSON.stringify(original), snapshot);
  const next = compactContext(original, budget, { overhead: 0, folded: at.folded });
  assert.deepEqual(next.messages, at.messages);
  assert.equal(compactContext(original, budget, { overhead: 0, previousTokens: 9000 }).folded, 1);
  assert.throws(() => compactContext(original.slice(-3), budget, { overhead: 10000 }), /上下文/);
  assert.equal(modelWindow('m', [{ id: 'm', contextWindow: 48000 }]).limit, 48000);
  assert.equal(modelWindow('unknown').fallback, true);
});

test('a JS query reads several selectors once and sends only the requested projection', async (t) => {
  const source = { id: 7, url: 'https://example.com/article', host: 'example.com' };
  const target = { tabId: 7, documentId: 'current-page', url: source.url };
  const previous = globalThis.chrome;
  const calls = [];
  globalThis.chrome = { scripting: { executeScript: async (options) => {
    calls.push(options.args.at(-1));
    return [{ result: { scope: 'local', matches: [[0, 2], [1], []], elements: [
      { name: '首篇', selector: 'h2' }, { src: 'https://example.com/cat.png', alt: '猫' }, { name: '次篇' },
    ] } }];
  } } };
  t.after(() => { if (previous === undefined) delete globalThis.chrome; else globalThis.chrome = previous; });
  const inspect = createPageTools(source, target).inspectPage;
  const script = 'const titles=page.select("h2");return {first:titles[0].name,count:page.select("h2").length,picture:page.select("img")[0].src,missing:page.select(".missing").length}';
  assert.deepEqual(await inspect.execute({ script }, {}),
    { result: { first: '首篇', count: 2, picture: 'https://example.com/cat.png', missing: 0 } });
  assert.deepEqual(calls, [['h2', 'img', '.missing']]);
  for (const input of [{ script, selector: 'h2' }, { script: 'page.select(page.title)' }, { script: 'page.select("")' },
    { script: Array.from({ length: 9 }, (_, i) => 'page.select(".row' + i + '")').join(';') }])
    assert.ok((await inspect.execute(input, {})).error);
  assert.equal(calls.length, 1);
});

test('a query can assemble a local result from page metadata and several headings in one read', async () => {
  const script = `const out = {};
out.title = document.title;
out.url = location.href;
out.h1 = page.select("h1").slice(0,5).map(x=>x.name);
out.h2 = page.select("h2").slice(0,20).map(x=>x.name);
out.meta = page.select("meta").map ? undefined : undefined;
return out;`;
  const calls = [];
  const session = {
    target: () => null,
    async inspect(query, selector, signal, view, selectors) {
      calls.push({ query, selector, view, selectors });
      return { title: '文章', url: 'https://example.com/a', elements: [
        { name: '主标题' }, { name: '第一节' }, { name: '第二节' },
      ], matches: [[0], [1, 2], []] };
    },
  };
  const { inspectPage } = createPageTools(null, null, false, { session });
  assert.deepEqual(await inspectPage.execute({ script, view: 'read', query: '' }, {}), {
    result: { title: '文章', url: 'https://example.com/a', h1: ['主标题'], h2: ['第一节', '第二节'] },
  });
  assert.deepEqual(calls, [{ query: '', selector: undefined, view: 'read', selectors: ['h1', 'h2', 'meta'] }]);
});

test('document selectors reuse fixed snapshot groups, never a live document', async () => {
  const calls = [];
  const session = {
    target: () => null,
    async inspect(_query, _selector, _signal, _view, selectors, elementText) {
      assert.equal(elementText, true);
      calls.push(selectors);
      return { url: 'https://example.org/page', elements: [
        { tag: 'h2', name: '辅助标签', innerText: '简介' }, { tag: 'h2', innerText: '正文' },
      ], matches: [[0, 1], []] };
    },
  };
  const { inspectPage } = createPageTools(null, null, false, { session });
  const script = `const rows = Array.from(document.querySelectorAll("h2"));
    return {first:document.querySelector("h2")?.innerText, headings:rows.map(x=>x.textContent),
      count:page.select("h2").length, missing:document.querySelector(".missing"), url:document.URL}`;
  assert.deepEqual(await inspectPage.execute({ script }, {}), { result: {
    first: '简介', headings: ['简介', '正文'], count: 2, missing: null, url: 'https://example.org/page',
  } });
  assert.deepEqual(calls, [['h2', '.missing']]);
  for (const invalid of ['return document.cookie', 'return location.search', 'document.title="changed"; return 1',
    'return document.querySelector(page.title)', 'return document.querySelectorAll("h2", "h3")',
    'return document.createElement("div")', 'const el = document.querySelector("h2"); el.name="x";return el',
    'const out = {};out.__proto__ = {};return out', 'page.title = "changed"; return page',
    'return fetch("https://example.org")']) {
    assert.ok((await inspectPage.execute({ script: invalid }, {})).error, invalid);
  }
  assert.equal(calls.length, 1);
});

test('local projections cannot mutate rows, access the host, escape limits or expose executable methods', () => {
  const row = Object.freeze({ name: '摘要', tag: 'h2', innerText: '正文' });
  const page = Object.freeze({ elements: Object.freeze([row]) });
  const query = (script) => querySnapshot(script, page, [[0]]);
  assert.deepEqual(query('return [...document.querySelectorAll("h2")].map(x=>x.textContent)'), { result: ['正文'] });
  assert.deepEqual(query('const o={}; o.first=page.elements[0]; o.title=o.first.name; return o.title'), { result: '摘要' });
  for (const script of ['return document', 'return location', 'return window.document.title', 'return globalThis.location',
    'return document["cookie"]', 'return document.querySelector("h2").innerHTML',
    'return page.elements[0].value', 'return page.elements.map.constructor', 'return page.elements.map',
    'const a=page.elements[0]; a.name="x"; return a', 'const o={};o.x=page;o.x.url="x";return o',
    'const o={};o.self=o;return o', 'const o={};o.constructor=1;return o',
    'const o={};o[page.title]=1;return o', 'return page.elements.map(x=>x.name="x")',
    'return document.querySelector("h2").click()', 'return Array.from(document)']) {
    assert.ok(query(script).error, script);
  }
  assert.equal(row.name, '摘要');
});

test('local JS projects only requested fields, bounds work, and has no host or DOM access', () => {
  const data = { elements: [{ name: 'a', count: 2 }, { name: 'b', count: 3 }], title: 'not requested' };
  const copy = JSON.stringify(data);
  assert.deepEqual(querySnapshot('const a = page.elements; return a.filter(x => x.count > 2).map(x => x.name)', data), { result: ['b'] });
  assert.deepEqual(querySnapshot('return page.elements.reduce((s,x) => s+x.count, 0)', data), { result: 5 });
  assert.deepEqual(querySnapshot('page.elements.toSorted((a,b)=>b.count-a.count)[0].name', data), { result: 'b' });
  for (const invalid of ['globalThis', 'page.constructor', 'page.elements[0].count = 9', 'fetch("x")',
    'document.cookie', 'page.elements.map(x=>x["__proto__"])', 'while(true){}', 'return (', '0'.repeat(1700)])
    assert(querySnapshot(invalid, data).error);
  const large = { elements: Array(400).fill({ name: 'X'.repeat(150) }) };
  assert(querySnapshot('return page.elements', large).error);
  assert(querySnapshot('return page.elements.map(x=>page.elements.map(y=>y.name))', large).error);
  assert.equal(JSON.stringify(data), copy);
});

test('agent and search choices follow each profile, thinking follows the model', () => {
  const keys = (id, model) => composerKeys(id, { provider: 'custom', model });
  const first = keys('p1', 'm1');
  rememberChoice(first.agent, true);
  rememberChoice(first.search, false);
  rememberChoice(first.effort, 'high');
  assert.equal(readChoice(keys('p1', 'm2').search), 'false');
  assert.equal(readChoice(keys('p1', 'm2').agent), 'true');
  assert.equal(readChoice(keys('p1', 'm1').effort), 'high');
  assert.notEqual(readChoice(keys('p1', 'm2').effort), 'high');
  assert.notEqual(readChoice(keys('p2', 'm1').agent), 'true');
});

test('one program starts independent reads together, deduplicates and projects in declaration order', async () => {
  const target = { tabId: 7, url: 'https://example.com/article', documentId: 'one' };
  const pending = [];
  const read = (view) => new Promise((resolve) => pending.push({ view, resolve }));
  const session = { target: () => target, inspect: (_, __, ___, view) => read(view), inspectImages: () => read('images') };
  const { inspectPage } = createPageTools(null, target, false, { session });
  const script = `const [a,b,c]=await Promise.all([inspectPage({view:'controls',selector:'button'}),
    inspectPage({view:'images'}),inspectPage({selector:'button',view:'controls'})]);
    return {page:a.title, pictures:b.elements.map(x=>x.ref),total:c.elements.length}`;
  const result = inspectPage.execute({ script }, {});
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(pending.map((item) => item.view), ['controls', 'images']);
  pending[1].resolve({ elements: [{ ref: 'photo', name: 'local only' }], truncated: true });
  pending[0].resolve({ title: '示例', elements: [{}], excerpt: 'not needed' });
  assert.deepEqual(await result, { result: { page: '示例', pictures: ['photo'], total: 1 }, truncated: true });
});

test('programs refuse dynamic calls, writes, missing capabilities, stale targets and cancellation', async () => {
  let target = { tabId: 7, url: 'https://example.com/article', documentId: 'one' };
  let calls = 0;
  const session = { target: () => target, inspect: async () => { calls++; return { error: '未找到' }; } };
  const { inspectPage } = createPageTools(null, target, false, { session });
  const run = (items, options = {}) => inspectPage.execute({
    script: 'const rows=await Promise.all([' + items + ']);return rows.length',
  }, options);
  for (const item of ['fillPageFields({})', 'clickPageElement({})', 'fetch()', 'capturePageScreenshot()',
    'inspectPage({script:"return 1"})', 'inspectPage({selector:x})', 'listPageScripts()', 'readPageScript({})',
    'inspectPage({view:"bad"})', '...[]', Array(9).fill('inspectPage()').join(',')])
    assert.ok((await run(item)).error, item);
  assert.equal(calls, 0);
  assert.match((await run('inspectPage()')).error, /第1项.*未找到/);
  session.inspect = async () => { target = { ...target, documentId: 'two' }; return { elements: [] }; };
  assert.match((await run('inspectPage()')).error, /切换/);
  const controller = new AbortController();
  session.inspect = async () => { controller.abort(); return { elements: [] }; };
  await assert.rejects(run('inspectPage()', { abortSignal: controller.signal }), { name: 'AbortError' });
});

test('local programs share the normal current-site script readers and obey site changes', async (t) => {
  const target = { tabId: 7, url: 'https://example.com/article', documentId: 'one' };
  const previous = globalThis.chrome;
  let mode = 'read';
  globalThis.chrome = { storage: { local: { get: async () => ({ [sitePolicyKey]: { 'https://example.com': mode } }) } } };
  t.after(() => { if (previous === undefined) delete globalThis.chrome; else globalThis.chrome = previous; });
  const id = crypto.randomUUID();
  const draft = { id, name: '主题', origin: 'https://example.com', path: null, code };
  const session = { target: () => target, inspect: async () => { mode = 'block'; return { title: '见不到' }; } };
  const { inspectPage } = createPageTools(null, target, false, { session, drafts: new Map([[id, draft]]) });
  const script = `const rows=await Promise.all([listPageScripts(),readPageScript({scriptId:"${id}"})]);
    return [rows[0].drafts.length,rows[1].script.name]`;
  assert.deepEqual(await inspectPage.execute({ script, include: 'scripts' }, {}), { result: [1, '主题'] });
  assert.ok((await inspectPage.execute({ script: 'const a=await Promise.all([inspectPage()]);return a' }, {})).error);
  assert.ok((await inspectPage.execute({ script }, {})).error);
});

test('a form program resolves more than twelve fields into one concrete approval without storing values', async () => {
  const target = { tabId: 7, url: 'https://example.com/form', documentId: 'one' };
  const elements = Array.from({ length: 16 }, (_, i) => ({ ref: crypto.randomUUID(), name: '选项' + i, field: 'checkbox' }));
  let approvals = 0, writes = 0;
  const session = { target: () => target, observedSelector: (ref) => ref,
    inspect: async (_query, _selector, _signal, view) => {
      assert.equal(view, 'form');
      return { elements, excerpt: 'inaccessible' };
    },
    checkFields: async () => { approvals++; return { status: 'verified' }; },
    fill: async ({ fields }) => { writes++; return { status: 'verified', applied: fields.length }; },
  };
  const { fillPageFields } = createPageTools(null, target, false, { session });
  const script = 'return page.elements.map(f=>({name:f.name,ref:f.ref,value:true}))';
  const input = await fillPageFields.inputSchema.parseAsync({ script });
  assert.deepEqual(input.fields, elements.map(({ name, ref }) => ({ name, ref, value: true })));
  const options = { toolCallId: 'one', messages: [] };
  assert.equal(await fillPageFields.needsApproval(input, options), true);
  assert.equal(approvals, 1);
  assert.equal(writes, 0);
  const output = await fillPageFields.execute(input, options);
  assert.equal(output.applied, 16);
  assert.equal(writes, 1);
  const data = transcript([{ role: 'assistant', id: 'a', parts: [
    { type: 'tool-fillPageFields', toolCallId: 'one', state: 'output-available', input, output },
  ] }]);
  const step = data[0].metadata.browserSteps[0];
  assert.equal(JSON.parse(step.parameters).fields.length, 16);
  assert.doesNotMatch(step.parameters, /true|page.elements/);
  assert.equal(step.code, undefined);
});

test('a form program must identify every field uniquely and cannot run nested tools or read unrelated data', async (t) => {
  const target = { tabId: 7, url: 'https://example.com/form', documentId: 'one' };
  const first = { ref: crypto.randomUUID(), name: '姓名', field: 'text' };
  const second = { ref: crypto.randomUUID(), name: '订阅', field: 'checkbox' };
  const snapshot = { elements: [first, second], excerpt: 'private' };
  let reads = 0;
  const session = { target: () => target, inspect: async () => { reads++; return snapshot; } };
  const schema = createPageTools(null, target, false, { session }).fillPageFields.inputSchema;
  const script = 'return {"姓名":"示例","订阅":false}';
  const fields = [{ ref: first.ref, name: first.name, value: '示例' }, { ref: second.ref, name: second.name, value: false }];
  const previous = globalThis.chrome;
  let mode = 'read';
  globalThis.chrome = { storage: { local: { get: async () => ({ [sitePolicyKey]: { 'https://example.com': mode } }) } } };
  t.after(() => { if (previous === undefined) delete globalThis.chrome; else globalThis.chrome = previous; });
  assert.equal((await schema.safeParseAsync({ script })).success, false);
  assert.equal(reads, 0);
  mode = 'ask';
  assert.deepEqual(await schema.parseAsync({ script }), { fields });
  assert.deepEqual(await schema.parseAsync({ fields }), { fields });
  assert.equal(reads, 1);
  for (const input of [{ script, fields }, { fields: [fields[0], fields[0]] }, { script: 'return {"没有此项":"x"}' },
    { script: 'return {姓名:page.excerpt,订阅:true}' }, { script: 'return {姓名:"x",姓名:"y"}' },
    { script: 'return submitPageForm()' }, { script: 'const x=await Promise.all([inspectPage()]);return x' }])
    assert.equal((await schema.safeParseAsync(input)).success, false, JSON.stringify(input));
  snapshot.truncated = true;
  assert.equal((await schema.safeParseAsync({ script })).success, false);
  snapshot.truncated = false;
  snapshot.elements.push({ ...first, ref: crypto.randomUUID() });
  assert.equal((await schema.safeParseAsync({ script })).success, false);
});

test('form programs match enabled option labels, reject ambiguities and keep errors private', async () => {
  const target = { tabId: 8, url: 'https://example.com/form', documentId: 'one' };
  const ref = crypto.randomUUID();
  const options = [{ name: '杭州', value: 'hz' }, { name: '成都', value: 'cd', disabled: true }];
  const session = { target: () => target, inspect: async () => ({ elements: [{ name: '城市', ref, field: 'select', options }] }) };
  const schema = createPageTools(null, target, false, { session }).fillPageFields.inputSchema;
  const parse = (value) => schema.safeParseAsync({ script: 'return {城市:' + JSON.stringify(value) + '}' });
  assert.deepEqual((await parse('杭州')).data, { fields: [{ name: '城市', ref, value: 'hz' }] });
  assert.equal((await parse('cd')).success, false);
  assert.equal((await parse(['杭州'])).success, false);
  options.push({ name: '杭州', value: 'duplicate' });
  assert.equal((await parse('杭州')).success, false);
  const error = { type: 'tool-fillPageFields', toolCallId: 'invalid', state: 'output-error',
    input: { script: 'return {城市:"private"}' }, errorText: 'Invalid input: private' };
  const history = transcript([{ role: 'assistant', id: 'error', parts: [error] }]);
  assert.doesNotMatch(JSON.stringify(history), /private/);
});

test('independent reads overlap, mutations wait and later reads see the updated page', async () => {
  const { schedulePageTools } = await server.ssrLoadModule('/extension/web-agent/tool-scheduler.ts');
  const events = [];
  const hold = Promise.withResolvers();
  const tools = schedulePageTools({
    inspectPage: { execute: async () => { events.push('read'); await hold.promise; } },
    readPageImages: { execute: async () => { events.push('images'); } },
    clickPageElement: { execute: async () => { events.push('change'); throw new Error('blocked'); } },
    readPageScript: { execute: async () => { events.push('after'); } },
  });
  const done = Promise.allSettled(Object.values(tools).map(tool => tool.execute({}, {})));
  await Promise.resolve();
  assert.deepEqual(events, ['read', 'images']);
  hold.resolve();
  const settled = await done;
  assert.equal(settled[2].status, 'rejected');
  assert.deepEqual(events, ['read', 'images', 'change', 'after']);
});

test('image tools accept only located references and never save image bytes to the trace', async t => {
  const target = { tabId: 5, documentId: 'doc', url: 'https://example.org' };
  const original = globalThis.chrome;
  t.after(() => { if (original === undefined) delete globalThis.chrome; else globalThis.chrome = original; });
  const refs = ['i12345678.1', 'i12345678.2'];
  let blocked = false;
  let runs = 0;
  globalThis.chrome = { storage: { local: { get: async () => blocked ? { [sitePolicyKey]: { [target.url]: 'block' } } : {} } },
    scripting: { executeScript: async ({ args, target: destination }) => {
      runs++;
      assert.deepEqual(destination.documentIds, ['doc']);
      assert.deepEqual(args[1], refs);
      return [{ result: [{ ref: refs[0], mediaType: 'image/jpeg', data: 'privateBytes' }, { ref: refs[1], error: '失效' }] }];
    } } };
  const tool = createPageTools(null, target, true).readPageImages;
  assert.equal(tool.inputSchema.safeParse({ refs: ['https://example.org'] }).success, false);
  const input = { refs: [...refs, refs[0]] };
  const output = await tool.execute(input, {});
  const content = tool.toModelOutput({ output });
  assert.equal(content.value[1].data, 'privateBytes');
  assert.match(content.value[2].text, /失效/);
  const { browserTrace } = await server.ssrLoadModule('/extension/workspace/browser-trace.ts');
  const trace = browserTrace([{ type: 'tool-readPageImages', toolCallId: 'a', state: 'output-available', input, output }], [0], false);
  assert.match(trace[0].result, /1\/2/);
  assert.doesNotMatch(JSON.stringify(trace), /privateBytes/);
  blocked = true;
  assert.ok((await tool.execute(input, {})).error);
  assert.equal(runs, 1);
});
