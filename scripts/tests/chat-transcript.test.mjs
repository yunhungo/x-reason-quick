/**
 * @created 2026-11-27
 * @description 验证聊天附件的发送与恢复、旧记录兼容及上下文边界
 * @author yunhungo
 */
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { SimpleImageAttachmentAdapter, SimpleTextAttachmentAdapter } from '@assistant-ui/react';
import { createServer } from 'vite';
import { sourceAlias } from '../source-alias.mjs';

const server = await createServer({
  configFile: false,
  resolve: { alias: sourceAlias },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
after(() => server.close());
const { createTranscript, outgoingParts, retryQuestionMessages, toThreadMessage, transcript } =
  await server.ssrLoadModule('/extension/workspace/chat-transcript.ts');
const { contextMessages } = await server.ssrLoadModule('/extension/workspace/request-context.ts');
const { browserPayloadForDisplay, browserReadDetails, browserStepTarget } =
  await server.ssrLoadModule('/extension/workspace/browser-trace.ts');
const { historyPrefix, loadHistory, parseHistory, saveHistory } = await server.ssrLoadModule('/extension/workspace/conversation-history.ts');
const { createSearchActivity, searchActivityUpdate, searchStepsSchema } =
  await server.ssrLoadModule('/extension/workspace/search-activity.ts');
const { createSearchCursor } = await server.ssrLoadModule('/extension/workspace/search-timeline.ts');

function stored(messages) {
  const id = crypto.randomUUID();
  const record = parseHistory(historyPrefix + id, JSON.parse(JSON.stringify({
    id, revision: crypto.randomUUID(), profileId: 'workspace', updated: Date.now(), title: '附件',
    connection: { provider: 'custom', model: 'test' }, messages: transcript(messages),
  })));
  assert.ok(record);
  return record.messages;
}

test('structured quotes round-trip through live transcript, storage and thread rendering with a clean question', async (t) => {
  const records = {};
  Object.defineProperty(globalThis, 'chrome', { configurable: true, value: { storage: { local: {
    get: async (key) => structuredClone(key ? { [key]: records[key] } : records),
    set: async (items) => { Object.assign(records, structuredClone(items)); },
  } } } });
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: async (_key, callback) => callback(),
  } });
  t.after(() => { delete globalThis.chrome; delete navigator.locks; });

  const quotes = [
    { text: '摘录\n第二行', role: 'assistant', messageId: 'reply', prefix: '上一句 ', suffix: ' 下一句', sourceArea: 'reasoning' },
    { text: '旧引用', role: 'user', messageId: 'earlier-question' },
    { text: '另一段' },
  ];
  const parts = outgoingParts('可以展开讲讲吗？', []);
  const incoming = [{ id: 'question', role: 'user', parts, metadata: { quotes: [
    { ...quotes[0], text: `  ${quotes[0].text}  `, id: 'draft-only' }, ...quotes.slice(1),
  ] } }];
  const live = toThreadMessage(createTranscript()(incoming)[0]);
  assert.equal(live.id, 'question');
  assert.deepEqual(live.metadata.custom.quotes, quotes);
  assert.deepEqual(live.content, parts);

  const id = crypto.randomUUID();
  const options = { connection: { provider: 'custom', model: 'test' }, effort: 'off', serviceTier: 'auto', webSearch: false };
  await saveHistory('workspace', id, undefined, options, transcript(incoming));
  const [record] = await loadHistory('workspace');
  const [saved] = record.messages;
  assert.equal(record.title, parts[0].text);
  assert.deepEqual(saved.metadata.quotes, quotes);
  assert.deepEqual(toThreadMessage(saved), live);
});

test('malformed persisted quotes are omitted while the question and legacy records remain readable', () => {
  const invalid = [null, 'excerpt', [{ text: '   ' }], [{ text: 'x'.repeat(4001) }],
    [{ text: 'excerpt', role: 'system' }], [{ text: 'excerpt', messageId: '' }],
    [{ text: 'excerpt', messageId: 'x'.repeat(161) }], [{ text: 'excerpt', sourceArea: 'metadata' }],
    [{ text: 'excerpt', prefix: 'x'.repeat(81) }], [{ text: 'excerpt', suffix: 12 }],
    Array.from({ length: 6 }, () => ({ text: 'excerpt' }))];
  const parts = outgoingParts('原始问题', []);
  const legacy = { id: 'legacy', role: 'user', parts };
  for (const quotes of invalid) {
    const raw = { ...legacy, metadata: { createdAt: 123, quotes } };
    const id = crypto.randomUUID();
    const parsed = parseHistory(historyPrefix + id, {
      id, revision: crypto.randomUUID(), updated: 123, title: '标题',
      connection: { provider: 'custom', model: 'test' }, messages: [raw],
    });
    for (const message of [createTranscript()([raw])[0], parsed.messages[0]]) {
      assert.equal(message.metadata.quotes, undefined);
      assert.equal(message.metadata.createdAt, 123);
      assert.deepEqual(toThreadMessage(message).content, parts);
    }
  }
  assert.deepEqual(stored([legacy]), [legacy]);
});

test('retry keeps structured quotes and clean parts and clears only transient error metadata', () => {
  const previous = { id: 'reply', role: 'assistant', parts: [{ type: 'text', text: '摘录' }] };
  const quotes = [{ text: '摘录', role: 'assistant', messageId: previous.id, prefix: '前 ', suffix: ' 后', sourceArea: 'body' },
    { text: '旧引用', messageId: previous.id }];
  const parts = outgoingParts('为什么？', []);
  const failed = { id: 'question', role: 'user', parts,
    metadata: { createdAt: 123, quotes, failure: '请求失败', outcome: 'interrupted' } };
  const next = retryQuestionMessages([previous, failed, { ...previous, id: 'partial' }], 1);
  assert.deepEqual(next.map(({ id }) => id), ['reply', 'question']);
  assert.strictEqual(next[1].metadata.quotes, quotes);
  assert.strictEqual(next[1].parts, parts);
  assert.equal(next[1].metadata.failure, undefined);
  assert.equal(next[1].metadata.outcome, undefined);
  assert.equal(next[1].metadata.createdAt, 123);
  assert.equal(failed.metadata.failure, '请求失败');
});

test('browser commands show approval live and persist the actual outcome without field values', () => {
  const input = { fields: [{ name: '名称', value: 'fixture-private-value' }] };
  const tool = { type: 'tool-fillPageFields', toolCallId: 'command-1', input };
  const pending = { id: 'reply', role: 'assistant', parts: [{ ...tool, state: 'approval-requested', approval: { id: 'approve' } }] };
  const [liveStep] = createTranscript()([pending])[0].metadata.browserSteps;
  assert.equal(liveStep.state, 'waiting');
  assert.deepEqual(transcript([pending]), []);

  const complete = { ...pending, parts: [{ ...tool, state: 'output-available',
    output: { status: 'verified', applied: 1, detail: '已验证网页字段。' } }] };
  const [message] = stored([complete]);
  const [step] = toThreadMessage(message).metadata.custom.browserSteps;
  assert.deepEqual([step.tool, step.state, step.result], ['fillPageFields', 'success', '已验证网页字段。']);
  assert.deepEqual(JSON.parse(step.parameters), { fields: [{ name: '名称', value: '[输入值已隐藏]' }] });
  assert.deepEqual(JSON.parse(step.response), complete.parts[0].output);
  assert.doesNotMatch(JSON.stringify(message), /fixture-private-value/);
});

test('browser steps retain script code and structured returns, with screenshot bytes available only live', () => {
  const code = 'page.hide("#promo");';
  const screenshot = 'data:image/jpeg;base64,fixtureImage';
  const message = { id: 'reply', role: 'assistant', parts: [
    { type: 'tool-runPageScript', toolCallId: 'run', state: 'output-available', input: { scriptId: 'draft' },
      output: { scriptId: 'draft', status: 'applied', code, report: { changedElements: 2 } } },
    { type: 'tool-capturePageScreenshot', toolCallId: 'capture', state: 'output-available', input: { selector: '#article' },
      output: { image: screenshot, detail: '已截取元素的可见区域。' } },
  ] };
  const [live] = createTranscript()([message]);
  assert.equal(live.metadata.browserSteps[1].screenshot, screenshot);
  const [saved] = stored([message]);
  const [script, capture] = saved.metadata.browserSteps;
  assert.equal(script.code, code);
  assert.deepEqual(JSON.parse(script.response), { status: 'applied', report: { changedElements: 2 } });
  assert.equal(browserPayloadForDisplay(script.parameters), undefined);
  assert.deepEqual(JSON.parse(capture.response), { detail: '已截取元素的可见区域。' });
  assert.doesNotMatch(JSON.stringify(saved), /fixtureImage/);
});

test('collapsed browser steps identify targets without exposing input values or claiming an unnecessary click', () => {
  const reply = { id: 'reply', role: 'assistant', parts: [
    { type: 'tool-fillPageFields', toolCallId: 'fill', state: 'output-available',
      input: { fields: [{ name: '名称', value: 'secret' }, { name: '地区', value: 'secret' }] },
      output: { status: 'needs-user', detail: '请在网页上自行处理。' } },
    { type: 'tool-clickPageElement', toolCallId: 'click', state: 'output-available',
      input: { name: '继续', ref: 'hidden' }, output: { status: 'already-met', dispatched: false } },
  ] };
  for (const [message] of [createTranscript()([reply]), stored([reply])]) {
    const [fill, click] = message.metadata.browserSteps;
    assert.equal(fill.state, 'needs-user');
    assert.equal(browserStepTarget(fill), '名称、地区');
    assert.equal(click.state, 'already-met');
    assert.equal(browserStepTarget(click), '继续');
    assert.equal(click.verified, undefined);
    assert.equal(browserStepTarget({ ...click, parameters: '{"name":"cut off…' }), undefined);
  }
});

test('expanded page reads keep the last line past the old preview limit, including after reopening', () => {
  const excerpt = '正文段落\n'.repeat(5300) + '最后一行';
  const output = { view: 'read', elements: [{ tag: 'h1', name: '标题', ref: 'private-id' }], excerpt, truncated: true };
  const reply = { id: 'a', role: 'assistant', parts: [{ type: 'tool-inspectPage', toolCallId: 'read',
    state: 'output-available', input: { view: 'read', query: '' }, output }] };
  for (const message of [createTranscript()([reply])[0], stored([reply])[0]]) {
    const [step] = message.metadata.browserSteps;
    assert.equal(step.responseTruncated, undefined);
    assert.doesNotMatch(step.response, /private-id/);
    const details = browserReadDetails(step);
    assert.equal(details.body, excerpt);
    assert.match(details.summary, /正文概览.*1 个标题.*26,504 字符.*部分内容/);
    assert.doesNotMatch(details.page, /正文段落/);
    assert.equal(browserReadDetails({ ...step, parameters: '{"selector":"h1"}' }), undefined);
  }
});

test('a query can project image metadata without losing a field named image', () => {
  const output = { result: { image: { alt: '配图', src: 'https://example.com/picture.jpg' } } };
  const [reply] = stored([{ id: 'a', role: 'assistant', parts: [{ type: 'tool-inspectPage', toolCallId: 'picture',
    state: 'output-available', input: { script: 'return {image:page.select("img")[0]}' }, output }] }]);
  assert.deepEqual(JSON.parse(reply.metadata.browserSteps[0].response), output);
});

test('large tool output keeps valid JSON and is independent from model evidence limits', () => {
  const output = { rows: Array.from({ length: 700 }, (_, i) => ({ name: 'item-' + i, score: i, ref: 'private-id' })) };
  const reply = { id: 'a', role: 'assistant', parts: [{ type: 'tool-inspectPage', toolCallId: 'list',
    state: 'output-available', input: { selector: 'a' }, output }] };
  const [saved] = stored([reply]);
  const json = browserPayloadForDisplay(saved.metadata.browserSteps[0].response);
  assert.deepEqual(JSON.parse(json).rows.at(-1), { name: 'item-699', score: 699 });
  assert.doesNotMatch(json, /private-id/);
});

test('older browser steps without a structured return remain readable', () => {
  const [message] = stored([{ id: 'old', role: 'assistant', parts: [], metadata: { browserSteps: [
    { id: 'call', tool: 'clickPageElement', label: '点击 · 菜单', state: 'success',
      parameters: '{"ref":"element-ref","name":"菜单"}', result: '已达到预期结果。' },
  ] } }]);
  assert.equal(message.metadata.browserSteps[0].result, '已达到预期结果。');
  assert.deepEqual(JSON.parse(browserPayloadForDisplay(message.metadata.browserSteps[0].parameters)), { name: '菜单' });
  assert.equal(browserPayloadForDisplay('{"scriptId":"draft"}'), undefined);
  assert.doesNotMatch(browserPayloadForDisplay('{\n  "name": "菜单",\n  "ref": "element-ref",\n  "selector": "\n…'), /element-ref/);
});

test('browser steps and script artifacts stay between the text parts in live and saved replies', () => {
  const draft = { id: crypto.randomUUID(), name: '夜间主题', code: 'page.hide("#promo");',
    origin: 'https://example.org', path: '/' };
  const messages = [{ id: 'ordered-reply', role: 'assistant', parts: [
    { type: 'text', text: '我先查看网页。' },
    { type: 'tool-inspectPage', toolCallId: 'inspect', state: 'output-available', input: { query: '' },
      output: { elements: [] } },
    { type: 'tool-proposePageScript', toolCallId: 'generate', state: 'output-available', input: { name: draft.name, code: draft.code },
      output: { draft } },
    { type: 'text', text: '脚本已经生成。' },
  ] }];
  for (const [message] of [createTranscript()(messages), stored(messages)]) {
    const { content, metadata } = toThreadMessage(message);
    assert.deepEqual(content.map((part) => part.type), ['text', 'data', 'text']);
    assert.deepEqual(content[1].data.map(({ tool, draftId }) => [tool, draftId]),
      [['inspectPage', undefined], ['proposePageScript', draft.id]]);
    assert.deepEqual(metadata.custom.pageScripts, [draft]);
  }
});

test('text attachments retain original size, duplicate names and literal content through storage and preview', async () => {
  const adapter = new SimpleTextAttachmentAdapter();
  const name = '示例"&<>\n.txt';
  const text = '\n<attachment name="inner">\n<script>文本</script>\n</attachment>\n';
  const files = [new File([text], name, { type: 'text/plain' }), new File([], name, { type: 'text/plain' })];
  const attachments = await Promise.all(files.map(async (file) => adapter.send(await adapter.add({ file }))));
  const parts = outgoingParts('看附件', attachments);
  const createdAt = Date.now();
  const [saved] = stored([{ id: 'question', role: 'user', parts, metadata: { createdAt } }]);
  const message = toThreadMessage(saved);
  assert.deepEqual(message.content, [{ type: 'text', text: '看附件' }]);
  assert.equal(message.createdAt.getTime(), createdAt);
  assert.equal(new Set(message.attachments.map((item) => item.id)).size, 2);
  assert.deepEqual(message.attachments.map((item) => [item.name, item.bytes, item.content[0].text]),
    [[name, Buffer.byteLength(text), text], [name, 0, '']]);
});

test('old text and image attachments use recoverable sizes while missing timestamps stay absent', () => {
  const parts = [
    { type: 'text', text: '<attachment name="网页正文.txt">\n海\n</attachment>', providerMetadata: { dsquick: { filename: '网页正文.txt' } } },
    { type: 'file', url: 'data:image/png;base64,AQ==', mediaType: 'image/png', filename: '老图片.png' },
    { type: 'file', url: 'data:image/png;base64,AQI=', mediaType: 'image/png', filename: '老图片.png' },
  ];
  const [saved] = stored([{ id: 'older', role: 'user', parts }]);
  const message = toThreadMessage(saved);
  assert.equal(message.createdAt, undefined);
  assert.deepEqual(message.attachments.map((item) => item.bytes), [3, 1, 2]);
  assert.equal(message.attachments[0].storedTextSize, true);
  assert.equal(new Set(message.attachments.map((item) => item.id)).size, 3);
});

test('an image-only message retains its preview bytes and name after storage', async () => {
  const adapter = new SimpleImageAttachmentAdapter();
  const file = new File([new Uint8Array([137, 80, 78, 71])], '样本.png', { type: 'image/png' });
  const attachment = await adapter.send(await adapter.add({ file }));
  const [saved] = stored([{ id: 'image', role: 'user', parts: outgoingParts('', [attachment]) }]);
  const message = toThreadMessage(saved);
  assert.deepEqual(message.content, []);
  assert.equal(message.attachments[0].name, file.name);
  const image = message.attachments[0].content[0].image;
  assert.deepEqual(await (await fetch(image)).arrayBuffer(), await file.arrayBuffer());
});

test('only the latest user-approved context boundary affects future requests and survives reload', () => {
  const turn = (id, role, metadata) => ({ id, role, parts: [{ type: 'text', text: id }], metadata });
  const first = [turn('q1', 'user'), turn('a1', 'assistant', { contextStart: true })];
  assert.deepEqual(contextMessages(first), first);
  const messages = stored([...first, turn('q2', 'user', { contextStart: true }), turn('a2', 'assistant', { outcome: 'length' }),
    turn('q3', 'user', { contextStart: true, failure: '模型上下文已满' })]);
  assert.deepEqual(contextMessages(messages).map((row) => row.id), ['q3']);
  assert.deepEqual(messages.map((row) => row.id), ['q1', 'a1', 'q2', 'a2', 'q3']);
  assert.equal(messages[3].metadata.outcome, 'length');
  assert.equal(messages[4].metadata.failure, '模型上下文已满');
});

test('cited sources remain clickable through history, and invalid or duplicate URLs are omitted', () => {
  const source = { type: 'source-url', sourceId: 'one', title: ' ', url: 'https://example.org/source' };
  const [saved] = stored([{ id: 'reply', role: 'assistant', metadata: { searchRequested: true }, parts: [
    { type: 'text', text: '回答' }, source, { ...source, sourceId: 'two', title: ' 来源 ' },
    { ...source, sourceId: 'three', title: '后来的标题' }, { ...source, url: 'javascript:alert(1)' },
  ] }]);
  assert.equal(saved.metadata.searchRequested, true);
  assert.deepEqual(toThreadMessage(saved).content, [
    { type: 'text', text: '回答' },
    { type: 'source', sourceType: 'url', id: 'one', title: '来源', url: source.url },
  ]);
});

test('Messages and Responses citations persist only safe display anchors', () => {
  const link = 'https://example.org/primary';
  const record = stored([{ role: 'assistant', id: 'reply', parts: [
    { type: 'text', text: '第一句。\n', providerMetadata: { anthropic: { citations: [
      { type: 'web_search_result_location', url: link, encrypted_index: 'provider-only' },
      { type: 'web_search_result_location', url: 'javascript:alert(0)' },
    ] } } },
    { type: 'text', text: '🧪下一句。', providerMetadata: { openai: { annotations: [
      { type: 'url_citation', start_index: 1, end_index: 5, url: link },
      { type: 'url_citation', start_index: 0, end_index: 99, url: link },
    ] } } },
  ] }]);
  assert.deepEqual(toThreadMessage(record[0]).content.map((part) => part.providerMetadata), [
    { dsquickCitations: { anchors: [{ offset: 4, url: link }] } },
    { dsquickCitations: { anchors: [{ offset: 6, url: link }] } },
  ]);
  assert.doesNotMatch(JSON.stringify(record), /provider-only|javascript:/);
});

test('reasoning and per-request metadata survive storage without retaining opaque reasoning data', () => {
  const metadata = { model: 'deepseek-flash', provider: 'deepseek', effort: 'high', durationMs: 42,
    inputTokens: 200, outputTokens: 100, totalTokens: 300, cacheReadTokens: 150, cacheWriteTokens: 0, reasoningTokens: 75 };
  const [saved] = stored([{ id: 'reasoned', role: 'assistant', parts: [
    { type: 'reasoning', text: '  ' },
    { type: 'reasoning', text: '有用的思考', providerMetadata: { opaque: { data: 'hidden' } } },
    { type: 'text', text: '回答' },
  ], metadata }]);
  assert.deepEqual(saved.parts, [{ type: 'reasoning', text: '有用的思考' }, { type: 'text', text: '回答' }]);
  assert.deepEqual(toThreadMessage(saved).content, saved.parts);
  assert.deepEqual(toThreadMessage(saved).metadata.custom, metadata);
});

test('live snapshots reuse validated search steps as the answer changes, then settle in stored conversations', () => {
  const searchSteps = [{ id: 's1', kind: 'search', status: 'running', queries: ['今日行情'] }];
  const live = { id: 'a1', role: 'assistant', parts: [], metadata: { searchRequested: true, searchSteps } };
  const render = createTranscript();
  const first = render([live])[0];
  const second = render([{ ...live, metadata: { ...live.metadata }, parts: [{ type: 'text', text: '回答' }] }])[0];
  assert.strictEqual(first.metadata.searchSteps, second.metadata.searchSteps);
  assert.equal(first.metadata.searchSteps[0].status, 'running');
  assert.equal(stored([live])[0].metadata.searchSteps[0].status, 'failed');
  const interrupted = { ...live, metadata: { ...live.metadata, outcome: 'interrupted' } };
  assert.equal(stored([interrupted])[0].metadata.searchSteps[0].status, 'failed');
  const id = crypto.randomUUID();
  const record = { id, revision: crypto.randomUUID(), updated: 1, title: '旧记录',
    connection: { provider: 'custom', model: 'test' }, messages: [live] };
  assert.equal(parseHistory(historyPrefix + id, record).messages[0].metadata.searchSteps[0].status, 'failed');
  assert.deepEqual(stored([{ ...live, metadata: undefined, parts: [{ type: 'text', text: '旧回答' }] }])[0],
    { id: 'a1', role: 'assistant', parts: [{ type: 'text', text: '旧回答' }] });
});

test('search stays between browser actions across approvals, invisible citations and restored history', () => {
  const read = (toolCallId) => ({ type: 'tool-inspectPage', state: 'output-available', toolCallId,
    input: { view: 'read' }, output: { title: '材料' } });
  const parts = [{ type: 'reasoning', text: '开始' }, { type: 'text', text: ' ' }, read('a')];
  const cursor = createSearchCursor({ id: 'reply', role: 'assistant', parts });
  const activity = createSearchActivity([], cursor.locate);
  const search = (id) => searchActivityUpdate(id, 'completed', { type: 'search', query: id });
  activity.apply([search('one')]);
  parts.push({ type: 'source-url', sourceId: 'url', url: 'https://example.org' });
  activity.apply([search('two')]);
  cursor.tool('inspectPage', 'b');
  parts.push(read('b'));
  activity.apply([search('three')]);
  cursor.tool('inspectPage', 'c');
  parts.push(read('c'), { type: 'text', text: '结论' });
  const reply = { id: 'reply', role: 'assistant', parts, metadata: { searchSteps: activity.steps } };
  for (const message of [createTranscript()([reply])[0], stored([reply])[0]]) {
    const { content } = toThreadMessage(message);
    assert.deepEqual(content.map((part) => part.type === 'data' ? part.data.map(({ id }) => id) : part.text ?? part.type),
      ['开始', ['a'], ['one', 'two'], 'source', ['b'], ['three'], ['c'], '结论']);
    assert.deepEqual(message.parts.map(({ type }) => type), ['reasoning', 'source-url', 'text']);
  }
});

test('old search summaries and malformed timing keep their steps without interrupting Markdown or citations', () => {
  const text = '正文 [来源](https://example.org)';
  const anchors = [{ offset: 2, url: 'https://example.org' }];
  const search = { id: 'one', kind: 'search', status: 'completed' };
  const reply = { id: 'history', role: 'assistant', metadata: { searchSteps: [search,
    { ...search, id: 'two', anchor: { offset: -1 } }] }, parts: [
    { type: 'reasoning', text: '准备' }, { type: 'text', text, providerMetadata: { dsquickCitations: { anchors } } },
  ] };
  const { content } = toThreadMessage(stored([reply])[0]);
  assert.deepEqual(content.map((part) => part.type), ['reasoning', 'data', 'text']);
  assert.deepEqual(content[1].data.map(({ id }) => id), ['one', 'two']);
  assert.deepEqual(content[2], reply.parts[1]);
});

test('search history bounds steps, text and sources and rejects non-HTTP URLs', () => {
  const queries = ['查找'.repeat(120), ...Array.from({ length: 20 }, (_, i) => '查询' + i)];
  const sources = [{ url: 'javascript:alert(1)' }, { url: 'http:example.org' }, { url: '//example.org' },
    ...Array.from({ length: 40 }, (_, i) => ({ url: `https://example.org/${i}`, title: '标题'.repeat(150) }))];
  const activity = createSearchActivity();
  for (let i = 0; i < 28; i++) activity.apply([
    searchActivityUpdate('step-' + i, 'running', { type: 'search', queries, url: 'javascript:alert(1)' }, sources),
  ]);
  assert.equal(activity.steps.length, 24);
  assert.equal(activity.steps[0].queries.length, 8);
  assert.equal(activity.steps[0].queries[0].length, 120);
  assert.equal(activity.steps[0].url, undefined);
  assert.equal(activity.steps[0].sources.length, 32);
  assert(activity.steps[0].sources.every(({ url, title }) => url.startsWith('https://') && title.length === 200));
  const previous = activity.steps;
  activity.apply([searchActivityUpdate('step-0', 'running', { type: 'search', queries }, sources)]);
  assert.strictEqual(activity.steps, previous);
  assert.equal(searchStepsSchema.parse([...previous, previous[0]]), undefined);
  assert.equal(searchStepsSchema.parse([{ ...previous[0], url: 'javascript:alert(1)' }]), undefined);
});

test('stream following coalesces growth, yields to readers and restarts only at the end or on request', async (t) => {
  const { followThread } = await server.ssrLoadModule('/extension/workspace/Thread/use-thread-follow.ts');
  const frames = new Map();
  let tick = 0, sequence = 0, resize, disconnected = false;
  const motion = { matches: false };
  const mocks = {
    matchMedia: () => motion,
    requestAnimationFrame(fn) { frames.set(++sequence, fn); return sequence; },
    cancelAnimationFrame(id) { frames.delete(id); },
    ResizeObserver: class {
      constructor(fn) { resize = fn; }
      observe() {}
      disconnect() { disconnected = true; }
    },
    Element: class extends EventTarget {},
  };
  for (const [name, value] of Object.entries(mocks)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => { if (previous) Object.defineProperty(globalThis, name, previous); else delete globalThis[name]; });
  }
  const feed = Object.assign(new Element(), { scrollTop: 500, clientHeight: 300, scrollHeight: 800, dataset: {} });
  const follow = followThread(feed, new Element());
  function next() {
    assert.equal(frames.size, 1);
    const [id, frame] = frames.entries().next().value;
    frames.delete(id);
    frame(tick += 16);
    feed.dispatchEvent(new Event('scroll'));
  }
  follow.resume();
  feed.scrollHeight += 120;
  resize();
  resize();
  next();
  assert.ok(feed.scrollTop > 500 && feed.scrollTop < 620);
  feed.dispatchEvent(Object.assign(new Event('wheel'), { deltaY: -80 }));
  assert.equal(frames.size, 0);
  feed.scrollTop = 420;
  feed.dispatchEvent(new Event('scroll'));
  feed.scrollHeight += 100;
  resize();
  assert.equal(frames.size, 0);
  assert.equal(feed.scrollTop, 420);
  feed.scrollTop = 720;
  feed.dispatchEvent(new Event('scroll'));
  motion.matches = true;
  feed.scrollHeight += 200;
  next();
  assert.equal(feed.scrollTop, 920);
  assert.equal(frames.size, 0);
  follow.pause();
  resize();
  assert.equal(frames.size, 0);
  follow.resume();
  feed.clientHeight = 0;
  next();
  assert.equal(frames.size, 0);
  feed.clientHeight = 300;
  resize();
  follow.dispose();
  assert.equal(frames.size, 0);
  assert.ok(disconnected);
  assert.equal(feed.dataset.following, undefined);
});
