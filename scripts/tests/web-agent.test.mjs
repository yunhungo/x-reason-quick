/**
 * @created 2026-12-10
 * @description 验证网页脚本语法、作用范围和聊天工具结果的存储边界
 * @author yunhungo
 */
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';
import { sourceAlias } from '../source-alias.mjs';

const server = await createServer({
  configFile: false, resolve: { alias: sourceAlias },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
after(() => server.close());
const { parsePageScript } = await server.ssrLoadModule('/extension/web-agent/script-parser.ts');
const { codeLimit, hostPermission, matchesPage } = await server.ssrLoadModule('/extension/web-agent/script-contract.ts');
const { prepareAgentMessages } = await server.ssrLoadModule('/extension/workspace/request-context.ts');
const { createPageTools } = await server.ssrLoadModule('/extension/web-agent/chat-tools.ts');
const { parseHistory, historyPrefix } = await server.ssrLoadModule('/extension/workspace/conversation-history.ts');
const { createTranscript, transcript } = await server.ssrLoadModule('/extension/workspace/chat-transcript.ts');
const { transportMessages } = await server.ssrLoadModule('/extension/workspace/agent.ts');
const { pendingScriptActions, shouldResumeScriptActions } = await server.ssrLoadModule('/extension/workspace/script-tool-actions.ts');
const { pageClickInput } = await server.ssrLoadModule('/extension/web-agent/page-interaction.ts');
const { createBrowserTask, taskContinuation } = await server.ssrLoadModule('/extension/web-agent/browser-task.ts');
const { taskBudget } = await server.ssrLoadModule('/extension/web-agent/task-runtime.ts');
const end = { paused: false, interrupted: false, awaiting: false, declined: false, failed: false, hasAnswer: true };
const { taskTabURL } = await server.ssrLoadModule('/extension/web-agent/page-tabs.ts');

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

test('task tabs resolve only same-origin routes, including the original port', () => {
  const source = { id: 7, url: 'https://example.com:8443/a', host: 'example.com' };
  assert.equal(taskTabURL(source, '/b')?.href, 'https://example.com:8443/b');
  assert.equal(taskTabURL(source, 'https://example.com/b'), null);
  assert.equal(taskTabURL(source, 'https://different.example:8443/b'), null);
  assert.equal(taskTabURL(source, 'javascript:void(0)'), null);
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
  assert.equal(draft.path, '/article');
  assert.equal(draft.code, code);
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
