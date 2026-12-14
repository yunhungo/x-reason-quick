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
const { createPageTools } = await server.ssrLoadModule('/extension/web-agent/chat-tools.ts');
const { parseHistory, historyPrefix } = await server.ssrLoadModule('/extension/workspace/conversation-history.ts');
const { createTranscript, transcript } = await server.ssrLoadModule('/extension/workspace/chat-transcript.ts');
const { transportMessages } = await server.ssrLoadModule('/extension/workspace/agent.ts');
const { pendingScriptActions, shouldResumeScriptActions } = await server.ssrLoadModule('/extension/workspace/script-tool-actions.ts');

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
