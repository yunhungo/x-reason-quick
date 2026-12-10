/**
 * @created 2026-12-10
 * @description 将 Markdown 公式排版为可访问的 KaTeX 节点
 * @author yunhungo
 */
import type { ElementContent } from 'hast';
import { fromHtml } from 'hast-util-from-html';
import { renderToString } from 'katex';
import type { Nodes, Parents } from 'mdast';
import type { State } from 'mdast-util-to-hast';

function renderMath(value: string, displayMode: boolean): ElementContent {
  try {
    const markup = renderToString(value, { displayMode, trust: false, strict: 'ignore', maxSize: 20, throwOnError: false });
    // Parse only KaTeX output in memory so Chromium does not apply styles in a temporary DOM.
    const formula = fromHtml(markup, { fragment: true }).children.find((node) => node.type === 'element');
    if (formula) return formula;
  } catch {
    // An incomplete formula in a streamed reply may still be invalid TeX.
  }
  return { type: 'element', tagName: 'span', properties: { className: ['katex-error'] },
    children: [{ type: 'text', value }] };
}

export const markdownMathHandlers = {
  math(state: State, node: Extract<Nodes, { type: 'math' }>) {
    const formula = renderMath(node.value, true);
    state.patch(node, formula);
    return formula;
  },
  inlineMath(state: State, node: Extract<Nodes, { type: 'inlineMath' }>, parent: Parents | undefined): ElementContent {
    const source = String(state.options.file ?? '');
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    const doubleDollar = start !== undefined && source.startsWith('$$', start);
    if (!doubleDollar && start !== undefined && source[start] === '$' && end !== undefined && /^\d/.test(source[end])) {
      // A closing dollar followed by a digit can be the start of the next price.
      return { type: 'text', value: source.slice(start, end) };
    }
    const standalone = parent?.type === 'paragraph' && parent.children.length === 1;
    const formula = renderMath(node.value, doubleDollar && standalone);
    state.patch(node, formula);
    return formula;
  },
};
