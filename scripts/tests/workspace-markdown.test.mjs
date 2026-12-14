/**
 * @created 2026-12-07
 * @description 验证流式 Markdown 分块、GFM 与公式渲染及代码高亮缓存
 * @author yunhungo
 */
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { unified } from 'unified';
import { createServer } from 'vite';
import { sourceAlias } from '../source-alias.mjs';

const server = await createServer({
  configFile: false, resolve: { alias: sourceAlias },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
after(() => server.close());
const base = '/extension/workspace/MarkdownContent/';
const { advanceMarkdownBlocks, createIncrementalMarkdownSplitter, splitMarkdownBlocks, hasClosingFence } =
  await server.ssrLoadModule(base + 'markdown-blocks.ts');
const { codeLanguage, hastToReact, highlightCode, isCodeGrammarReady, loadCodeGrammar } =
  await server.ssrLoadModule(base + 'highlight.ts');
const { MarkdownContent } = await server.ssrLoadModule(base + 'MarkdownContent.tsx');

test('settled Markdown has stable boundaries across every streamed character', () => {
  const blocks = [
    '# 标题\n\n',
    '段落\n继续段落\n\n',
    '| 左 | 右 |\n| --- | ---: |\n| 字符 | 数字 |\n\n',
    '> 引用\n延续\n> 仍在引用\n\n',
    '- [x] 已完成\n  - 嵌套\n\n- 下一项\n\n',
    '---\n\n',
    '~~~ts\nconst ticks = `\x60\x60\x60`;\n~~~\n\n',
    '````js\n```\ncode\n````\n\n',
    '结尾\n',
  ];
  const source = blocks.join('');
  let state = createIncrementalMarkdownSplitter();
  for (let length = 0; length <= source.length; length++) {
    const prefix = source.slice(0, length);
    const previous = state.settled;
    state = advanceMarkdownBlocks(state, prefix, true);
    assert.deepEqual(state.settled.slice(0, previous.length), previous, prefix);
    assert.equal(state.settled.join('') + state.active, prefix);
  }
  assert.deepEqual(splitMarkdownBlocks(source, false), { settled: blocks, active: '' });
});

test('setext headings, CRLF and unfinished fences preserve structure and whitespace', () => {
  const heading = '标题\r\n======\r\n\r\n';
  const active = '   ```ts\r\n   let end = 1;\r\n';
  assert.deepEqual(splitMarkdownBlocks(heading + active, true), { settled: [heading], active });
  assert.deepEqual(splitMarkdownBlocks(heading + active, false), { settled: [heading, active], active: '' });
  assert.deepEqual(splitMarkdownBlocks('', true), { settled: [], active: '' });
  assert.equal(hasClosingFence('````js\n```'), false);
  assert.equal(hasClosingFence('~~~ts\n> const a = 1;\n> ~~~~'), true);
  assert.equal(hasClosingFence('```js\n```extra'), false);
});

test('forward references and shared footnotes stay together when rendered', () => {
  const source = '前文 [来源]。\n\n第二段[^a]。\n\n[来源]: https://example.org\n[^a]: 注释';
  assert.deepEqual(splitMarkdownBlocks(source, false), { settled: [source], active: '' });
  assert.match(renderToStaticMarkup(createElement(MarkdownContent, { text: source, streaming: false })),
    /<a href="https:\/\/example.org" target="_blank" rel="noopener noreferrer">来源<\/a>/);
});

test('numbered API citations open their source and leave escaped markers, inline code and Markdown links intact', () => {
  const citations = [{ url: 'https://example.org/source', title: '来源' }];
  const text = '结论[1]。\\[1] `[1]` [1](https://example.org/elsewhere) [2]';
  const html = renderToStaticMarkup(createElement(MarkdownContent, { text, streaming: false, citations }));
  assert.equal((html.match(/class="markdown-citation"/g) ?? []).length, 1);
  assert.match(html, /href="https:\/\/example\.org\/source" target="_blank" rel="noopener noreferrer" title="来源" aria-label="引用 1：来源"/);
  assert.match(html, /。\[1\] <code>\[1\]<\/code>/);
  assert.match(html, /href="https:\/\/example\.org\/elsewhere"[^>]+>1<\/a> \[2\]/);
});

function observeParser(t) {
  const processor = Object.getPrototypeOf(unified());
  const original = processor.parse;
  const inputs = [];
  t.mock.method(processor, 'parse', function (source) {
    inputs.push(String(source));
    return original.call(this, source);
  });
  return inputs;
}

test('append-only bracket-heavy streams parse only the tail and skip frames without complete newlines', (t) => {
  const inputs = observeParser(t);
  const blocks = Array.from({ length: 400 }, (_, i) => `第 ${i} 段包含 arr[0]、[1] 和 [NOTE]。\n\n`);
  let text = '';
  let state = createIncrementalMarkdownSplitter();
  for (const block of blocks) {
    const previous = state.settled;
    const calls = inputs.length;
    text += block.slice(0, -2);
    state = advanceMarkdownBlocks(state, text, true);
    assert.strictEqual(state.settled, previous);
    assert.equal(inputs.length, calls);
    text += '\n\n';
    state = advanceMarkdownBlocks(state, text, true);
  }
  assert.equal(inputs.length, blocks.length);
  assert.ok(inputs.every((source) => source.length <= 2 * blocks.at(-1).length));
  assert.equal(state.settled.length, blocks.length - 1);
  state = advanceMarkdownBlocks(state, text, false);
  assert.deepEqual(state.settled, splitMarkdownBlocks(text, false).settled);
});

test('an open top-level fence scans new lines without parsing its growing body', (t) => {
  const inputs = observeParser(t);
  let text = '# 代码\r\n\r\n~~~ts\r';
  let state = advanceMarkdownBlocks(createIncrementalMarkdownSplitter(), text, true);
  state = advanceMarkdownBlocks(state, text += '\n', true);
  const calls = inputs.length;
  for (const line of ['const a = 1;', '[literal]: https://example.org', '    ~~~', 'const b = 2;']) {
    state = advanceMarkdownBlocks(state, text += line + '\r', true);
    state = advanceMarkdownBlocks(state, text += '\n', true);
    assert.equal(inputs.length, calls);
  }
  assert.equal(state.hasRefDef, false);
  state = advanceMarkdownBlocks(state, text += '~~~\r\n\r\n结束。\r\n', true);
  assert.equal(state.settled.length, 2);
  assert.equal(state.active, '结束。\r\n');
  assert.equal(inputs.length, calls + 1);
});

test('a large unfinished list does not resubmit the full container on each streamed line', (t) => {
  const inputs = observeParser(t);
  let source = '- 首项\n';
  let state = createIncrementalMarkdownSplitter();
  for (let index = 0; index < 100; index++) {
    source += `- ${index} ${'正文'.repeat(2050)}\n`;
    state = advanceMarkdownBlocks(state, source, true);
  }
  assert.ok(inputs.length < 20);
  assert.ok(inputs.reduce((size, input) => size + input.length, 0) < 4 * source.length);
  assert.equal(state.active, source);
  source += '\n## 结束\n';
  state = advanceMarkdownBlocks(state, source, false);
  assert.deepEqual(state.settled, splitMarkdownBlocks(source, false).settled);
});

test('a real definition reopens earlier references once and resets cleanly on replacement', (t) => {
  const inputs = observeParser(t);
  const text = '# 固定\n\n早先的 [引用]。\n\n下一段。\n\n';
  let state = advanceMarkdownBlocks(createIncrementalMarkdownSplitter(), text, true);
  assert.equal(state.settled.length, 2);
  const full = text + '> [引用]: https://example.org\n\n';
  state = advanceMarkdownBlocks(state, full, true);
  assert.deepEqual(state.settled, ['# 固定\n\n']);
  assert.equal(state.hasRefDef, true);
  assert.equal(inputs.filter((source) => source === full).length, 1);
  const calls = inputs.length;
  const final = full + '尾部[^foot]。\n\n[^foot]: 内容\n';
  state = advanceMarkdownBlocks(state, final, true);
  state = advanceMarkdownBlocks(state, final, false);
  assert.equal(inputs.length, calls);
  assert.equal(state.settled.join(''), final);
  state = advanceMarkdownBlocks(state, '新的正文。', true);
  assert.equal(state.hasRefDef, false);
  assert.deepEqual(state.settled, []);
  assert.equal(state.active, '新的正文。');
});

test('a late definition preserves the preceding settled blocks', () => {
  const prefix = '# 已完成\n\n正文。\n\n';
  const active = '还有一段。\n\n[引用]: https://example.org\n\n[引用]';
  assert.deepEqual(splitMarkdownBlocks(prefix + active, true), {
    settled: ['# 已完成\n\n', '正文。\n\n', '还有一段。\n\n'], active: '[引用]: https://example.org\n\n[引用]',
  });
});

test('GFM alignment and highlighting render classes with no inline styles or unsafe HTML', async () => {
  assert.equal(await loadCodeGrammar('tsx'), true);
  const source = ['# 标题', '', '| a | b |', '| :-: | -: |', '| 甲 | 乙 |', '',
    '- [x] 完成', '', '[坏链接](javascript:alert%281%29) ![图片](https://example.org/img.png)',
    '', '<script>window.bad = true</script>', '', '```tsx', 'const x = "<b>markup</b>";', '```'].join('\n');
  const html = renderToStaticMarkup(createElement(MarkdownContent, { text: source, streaming: false }));
  assert.match(html, /class="markdown-align-center"/);
  assert.match(html, /class="markdown-align-right"/);
  assert.match(html, /type="checkbox"[^>]*checked/);
  assert.match(html, /class="hljs-keyword"/);
  assert.match(html, /&lt;b&gt;markup&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<style| style=|<script|window\.bad|javascript:|<img/);
});

test('RMSNorm chat renders inline, same-line display, and multiline display math', () => {
  const text = [
    String.raw`给定输入向量 $x \in \mathbb{R}^n$：`,
    String.raw`$$ \text{RMSNorm}(x) = \frac{x}{\text{RMS}(x)} \cdot \gamma $$`,
    ['$$', String.raw`\text{RMS}(x) = \sqrt{\frac{1}{n}\sum_{i=1}^{n} x_i^2 + \epsilon}`, '$$'].join('\n'),
  ].join('\n\n');
  const html = renderToStaticMarkup(createElement(MarkdownContent, { text, streaming: false }));
  assert.match(html, /给定输入向量 <span class="katex">/);
  assert.equal((html.match(/class="katex-display"/g) ?? []).length, 2);
  assert.match(html, /<mfrac>/);
  assert.match(html, /<msqrt>/);
  assert.doesNotMatch(html, /\$\$/);
});

test('streamed display math stays together across Markdown-like lines', () => {
  const intro = '公式如下。\n\n';
  const formula = '$$\n\\begin{aligned}\n\na &= b \\\\\n- c &= d\n\\end{aligned}\n$$\n\n';
  const text = `${intro}${formula}后续正文。\n`;
  let state = createIncrementalMarkdownSplitter();
  for (let end = 1; end <= text.length; end++) {
    state = advanceMarkdownBlocks(state, text.slice(0, end), true);
    assert.ok(state.settled.every((block) => block === intro || block === formula));
  }
  assert.deepEqual(state.settled, [intro, formula]);
  assert.equal(state.active, '后续正文。\n');
  assert.match(renderToStaticMarkup(createElement(MarkdownContent, { text, streaming: true })), /class="katex-display"/);
});

test('math preserves literal dollars and code, and recovers from invalid or untrusted TeX', () => {
  const text = [
    String.raw`Prices: $5 and $10. Escaped: \$20. Markdown example: ` + '`$x_i$`.',
    '```text\n$$ x^2 $$\n```',
    String.raw`$\frac{$ and $\href{https://example.org}{x}$`,
    String.raw`Then $\gamma$ works.`,
  ].join('\n\n');
  const html = renderToStaticMarkup(createElement(MarkdownContent, { text, streaming: false }));
  assert.match(html, /Prices: \$5 and \$10\. Escaped: \$20/);
  assert.match(html, /<code>\$x_i\$<\/code>/);
  assert.match(html, /<code[^>]*>\$\$ x\^2 \$\$<\/code>/);
  assert.match(html, /class="katex-error"/);
  assert.doesNotMatch(html, /href="https:\/\/example\.org/);
  assert.match(html, /Then <span class="katex">/);
});

test('backslash-delimited math renders inline and on its own line without splitting streamed equations', () => {
  const intro = String.raw`这里有 \(x_i^2\) 和代码 ` + '`\\(x\\)`。\n\n';
  const formula = ['\\[', '\\begin{aligned}', '', String.raw`a &= b \\[4pt]`, 'c &= d', '\\end{aligned}', '\\]', '', ''].join('\n');
  const text = `${intro}${formula}结束。\n`;
  let state = createIncrementalMarkdownSplitter();
  for (let end = 1; end <= text.length; end++) {
    state = advanceMarkdownBlocks(state, text.slice(0, end), true);
    assert.ok(state.settled.every((block) => block === intro || block === formula));
  }
  assert.deepEqual(state.settled, [intro, formula]);
  const html = renderToStaticMarkup(createElement(MarkdownContent, { text, streaming: true }));
  assert.match(html, /这里有 <span class="katex">/);
  assert.match(html, /<code>\\\(x\\\)<\/code>/);
  assert.match(html, /class="katex-display"/);
  assert.doesNotMatch(html, /katex-error/);
  const singleLine = renderToStaticMarkup(createElement(MarkdownContent, { text: String.raw`\[a=b\]`, streaming: false }));
  assert.match(singleLine, /class="katex-display"/);
});

test('embedded workspaces can navigate to the isolated Mermaid renderer without exposing its modules', async () => {
  const { readFile } = await import('node:fs/promises');
  const manifest = JSON.parse(await readFile(new URL('../../extension/manifest.json', import.meta.url), 'utf8'));
  const entries = manifest.web_accessible_resources.filter(({ resources }) => resources.includes('workspace.html'));
  assert.ok(entries.length);
  for (const { resources } of entries) {
    assert.ok(resources.includes('workspace-diagram.html'));
    assert.ok(!resources.some((path) => path.startsWith('workspace-assets/')));
  }
  assert.ok(manifest.sandbox.pages.includes('workspace-diagram.html'));
  assert.doesNotMatch(manifest.content_security_policy.sandbox, /allow-same-origin/);
});

test('a blocked iframe never receives diagram source and a fresh sandbox can recover', async (t) => {
  const { renderSandboxedMermaid } = await server.ssrLoadModule(base + 'render-mermaid-sandbox.ts');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const frames = [];
  const requests = [];
  const host = new EventTarget();
  const original = { window: globalThis.window, document: globalThis.document };
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });
  globalThis.window = host;
  globalThis.document = {
    createElement: () => Object.assign(new EventTarget(), {
      contentWindow: { postMessage(data, _origin, [port]) {
        requests.push(data.code);
        port.postMessage('<svg viewBox="0 0 140 90"></svg>');
        port.close();
      } },
      setAttribute() {},
      remove() { this.isConnected = false; },
    }),
    body: { append(frame) { frame.isConnected = true; frames.push(frame); } },
  };
  const render = () => renderSandboxedMermaid('sequenceDiagram', true, new AbortController().signal);
  const notify = (source, origin) => host.dispatchEvent(Object.assign(new Event('message'), {
    data: 'dsquick-diagram-ready', source, origin,
  }));
  const blocked = render();
  frames[0].dispatchEvent(new Event('load'));
  notify({}, 'null');
  notify(frames[0].contentWindow, 'https://example.org');
  await Promise.resolve();
  assert.deepEqual(requests, []);
  t.mock.timers.tick(3000);
  await assert.rejects(blocked, /did not load/);
  assert.equal(frames[0].isConnected, false);
  const retry = render();
  notify(frames[1].contentWindow, 'null');
  assert.match(await retry, /^<svg/);
  assert.deepEqual(requests, ['sequenceDiagram']);
});

test('Mermaid waits for its closing fence and ordinary code keeps its code view', () => {
  const text = '```mermaid\nflowchart LR\n  A --> B\n';
  const render = (value) => renderToStaticMarkup(createElement(MarkdownContent, { text: value, streaming: true }));
  assert.doesNotMatch(render(text), /class="mermaid-diagram"/);
  assert.match(render(text + '```'), /class="mermaid-diagram"/);
  assert.doesNotMatch(render(text.replace('mermaid', 'text') + '```'), /class="mermaid-diagram"/);
});

test('inline citations use documented offsets and resolve known markers without touching code or unknown markers', () => {
  const prefix = '前一段。\n\n'.repeat(36);
  const claim = '🧪 这是来源二支持的结论。';
  const text = prefix + `${claim} 接着解释。[citation:1] [citation:9] ` + '`[citation:1]` ' + String.raw`\[citation:1]`;
  const citations = [{ url: 'https://example.org/first', title: '第一份资料' }, { url: 'https://example.org/second' }];
  const citationAnchors = [{ offset: prefix.length + claim.length, url: citations[1].url }];
  const html = renderToStaticMarkup(createElement(MarkdownContent, { text, streaming: false, citations, citationAnchors }));
  assert.match(html, /结论。<sup class="markdown-citation"><a href="https:\/\/example\.org\/second"[^>]*>2<\/a><\/sup> 接着解释。/);
  assert.match(html, /解释。<sup class="markdown-citation"><a href="https:\/\/example\.org\/first"[^>]*>1<\/a><\/sup>/);
  assert.match(html, /\[citation:9\] <code>\[citation:1\]<\/code> \[citation:1\]/);
  assert.equal((html.match(/class="markdown-citation"/g) ?? []).length, 2);
});

test('an open fence renders plain text and switches to highlights as soon as it closes', async () => {
  assert.equal(await loadCodeGrammar('python'), true);
  const source = '~~~python\nprint("hello")\n';
  const render = (text) => renderToStaticMarkup(createElement(MarkdownContent, { text, streaming: true }));
  assert.doesNotMatch(render(source), /hljs-built_in/);
  assert.match(render(source + '~~~'), /hljs-built_in/);
});

test('aliases, unregistered languages, sanitized HAST and cache capacity', () => {
  assert.equal(codeLanguage(' TSX '), 'typescript');
  assert.equal(codeLanguage('zsh'), 'bash');
  const code = 'const value = 42;';
  const first = highlightCode(code, 'ts');
  assert.strictEqual(first, highlightCode(code, 'typescript'));
  assert.equal(highlightCode('<em>literal</em>', 'constructor'), '<em>literal</em>');
  const malicious = { type: 'element', tagName: 'script', properties: { style: 'color:red', className: ['hljs-test'] },
    children: [{ type: 'text', value: '<b>x</b>' }] };
  assert.equal(renderToStaticMarkup(hastToReact(malicious)), '<span class="hljs-test">&lt;b&gt;x&lt;/b&gt;</span>');
  for (let index = 0; index < 200; index++) highlightCode(`const cached${index} = 1;`, 'ts');
  assert.notStrictEqual(highlightCode(code, 'ts'), first);
});

test('language modules load only on demand and concurrent aliases share their import', async () => {
  const code = 'let value = 1';
  assert.equal(isCodeGrammarReady('swift'), false);
  assert.equal(highlightCode(code, 'swift'), code);
  assert.equal(isCodeGrammarReady('shell'), false);
  const bash = loadCodeGrammar('bash');
  assert.strictEqual(loadCodeGrammar('shell'), bash);
  assert.equal(await bash, true);
  assert.equal(isCodeGrammarReady('zsh'), true);
  assert.equal(isCodeGrammarReady('swift'), false);
  assert.equal(await loadCodeGrammar('swift'), true);
  assert.notEqual(highlightCode(code, 'swift'), code);
  assert.equal(codeLanguage('toml'), 'ini');
  assert.equal(await loadCodeGrammar('constructor'), false);
});
