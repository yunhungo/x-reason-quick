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
const { hostPermission, matchesPage } = await server.ssrLoadModule('/extension/web-agent/script-contract.ts');
const { createPageTools } = await server.ssrLoadModule('/extension/web-agent/chat-tools.ts');
const { parseHistory, historyPrefix } = await server.ssrLoadModule('/extension/workspace/conversation-history.ts');
const { transcript } = await server.ssrLoadModule('/extension/workspace/chat-transcript.ts');
const { transportMessages } = await server.ssrLoadModule('/extension/workspace/agent.ts');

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
    'page.hide("p");'.repeat(41),
  ]) assert.throws(() => parsePageScript(unsafe), Error, unsafe);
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

test('tool drafts require a successful observation pinned to the original document', async (t) => {
  const target = { tabId: 7, documentId: 'current-page', url: 'https://example.com/article?private=1' };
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
  const tools = createPageTools(target);
  const invocation = { toolCallId: 'observe', messages: [] };
  const proposal = { code, name: '夜间阅读' };
  assert.ok((await tools.proposePageScript.execute(proposal, invocation)).error);
  assert.ok((await tools.inspectPage.execute({ query: '' }, invocation)).error);
  assert.ok((await tools.proposePageScript.execute(proposal, invocation)).error);
  live = true;
  assert.deepEqual(await tools.inspectPage.execute({ query: '.sponsored' }, invocation), dom);
  assert.deepEqual(calls.at(-1).target, { tabId: 7, documentIds: ['current-page'] });
  const { draft } = await tools.proposePageScript.execute(proposal, invocation);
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
  const options = { connection, effort: 'off', source: { id: 7, url: target.url, host: 'example.com' }, useWebAgent: true };
  const sent = JSON.stringify(transportMessages(saved.messages, options, false));
  assert.ok(sent.includes('先前为此页面提议的脚本'));
  assert.ok(!sent.includes('private=1'));
  assert.equal(transportMessages(saved.messages, { ...options, useWebAgent: false }, false).length, 1);
});
