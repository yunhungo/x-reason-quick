/**
 * @created 2026-12-10
 * @description 将正文里的引用标记和接口提供的位置转换为来源角标
 * @author yunhungo
 */
import type { Element, Root, RootContent, Text } from 'hast';
import type { Transformer } from 'unified';
import type { CitationAnchor } from '@/extension/workspace/citation-anchors';
import type { SearchSource } from '@/extension/workspace/search-activity';

type Reference = { number: number; source: SearchSource };
type Insertion = { start: number; end: number; reference: Reference };
const citationMarker = /\[(?:citation:)?([1-9]\d*)\]/g;

export function hasCitationMarker(text: string) {
  return /\[(?:citation:)?[1-9]\d*\]/.test(text);
}

function badge({ source, number }: Reference): Element {
  const title = source.title || source.url;
  return { type: 'element', tagName: 'sup', properties: { className: ['markdown-citation'] }, children: [
    { type: 'element', tagName: 'a', properties: { href: source.url, title, ariaLabel: `引用 ${number}：${title}` },
      children: [{ type: 'text', value: String(number) }] },
  ] };
}

function anchorsIn(node: Text | Element, anchors: readonly CitationAnchor[], byURL: ReadonlyMap<string, Reference>) {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined) return [];
  return anchors.flatMap(({ offset, url }) => {
    const reference = byURL.get(url);
    return reference && offset > start && offset <= end ? [{ offset: offset - start, reference }] : [];
  });
}

function decorateText(node: Text, source: string, refs: readonly Reference[],
  anchors: readonly CitationAnchor[], byURL: ReadonlyMap<string, Reference>) {
  const raw = source.slice(node.position?.start.offset, node.position?.end.offset);
  const text = node.value;
  const marks: Insertion[] = [];
  let rawCursor = 0;
  for (const match of text.matchAll(citationMarker)) {
    const reference = refs[Number(match[1]) - 1];
    const at = raw.indexOf(match[0], rawCursor);
    if (at < 0) continue;
    rawCursor = at + match[0].length;
    // CommonMark removes the backslash from escaped brackets in the visible text.
    if (reference && raw[at - 1] !== '\\') marks.push({ start: match.index, end: match.index + match[0].length, reference });
  }
  for (const { offset, reference } of anchorsIn(node, anchors, byURL)) {
    // Escapes and entities can make the displayed text shorter than its source.
    const at = raw === text ? offset : text.length;
    if (!marks.some((mark) => mark.start <= at && mark.end >= at && mark.reference.number === reference.number)) {
      marks.push({ start: at, end: at, reference });
    }
  }
  if (!marks.length) return [node];

  const result: (Text | Element)[] = [];
  let cursor = 0;
  for (const { start, end, reference } of marks.sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (start < cursor) continue;
    if (start > cursor) result.push({ type: 'text', value: text.slice(cursor, start) });
    result.push(badge(reference));
    cursor = end;
  }
  if (cursor < text.length) result.push({ type: 'text', value: text.slice(cursor) });
  return result;
}

export function rehypeCitations(sources: readonly SearchSource[], anchors: readonly CitationAnchor[]): Transformer<Root> {
  const refs = sources.map((source, index) => ({ source, number: index + 1 }));
  const byURL = new Map(refs.map((reference) => [reference.source.url, reference]));
  return (tree, file) => {
    const source = String(file);
    function decorate(children: RootContent[]) {
      for (let i = 0; i < children.length; i++) {
        const node = children[i];
        if (node.type === 'text' && node.position) {
          const next = decorateText(node, source, refs, anchors, byURL);
          if (next.length !== 1 || next[0] !== node) children.splice(i, 1, ...next);
          i += next.length - 1;
        } else if (node.type === 'element' && node.tagName !== 'pre') {
          const classes = node.properties.className;
          const math = Array.isArray(classes) && classes.some((name) => name === 'katex' || name === 'katex-display' || name === 'katex-error');
          if (node.tagName === 'a' || node.tagName === 'code' || math) {
            // Keep generated links outside existing links and mathematical notation.
            const next = anchorsIn(node, anchors, byURL).map(({ reference }) => badge(reference));
            if (next.length) children.splice(i + 1, 0, ...next);
            i += next.length;
          } else decorate(node.children);
        }
      }
    }
    decorate(tree.children);
  };
}
