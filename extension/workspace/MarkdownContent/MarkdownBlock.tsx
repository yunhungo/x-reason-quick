/**
 * @created 2026-12-07
 * @description 安全渲染并记忆含数学公式的 GFM 消息块
 * @author yunhungo
 */
import { memo, useMemo } from 'react';
import type { Root, RootContent } from 'hast';
import ReactMarkdown from 'react-markdown';
import type { Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { PluggableList } from 'unified';
import type { CitationAnchor } from '@/extension/workspace/citation-anchors';
import type { SearchSource } from '@/extension/workspace/search-activity';
import { MarkdownCode } from './MarkdownCode';
import { markdownCodeContext } from './markdown-code-context';
import { markdownMathHandlers } from './markdown-math';
import { remarkChatMath } from './remark-chat-math';
import { hasCitationMarker, rehypeCitations } from './markdown-citations';

const components: Components = {
  a: ({ href, children, title, 'aria-label': label }) => href
    ? <a href={href} target='_blank' rel='noopener noreferrer' title={title} aria-label={label}>{children}</a>
    : <span>{children}</span>,
  pre: MarkdownCode,
  table: ({ children }) => <div className='markdown-table-wrap' tabIndex={0} role='region' aria-label='表格'><table>{children}</table></div>,
};

function tableAlignmentClasses() {
  function visit(node: Root | RootContent) {
    if (node.type === 'element' && (node.tagName === 'td' || node.tagName === 'th')) {
      const { align } = node.properties;
      if (align === 'left' || align === 'center' || align === 'right') {
        node.properties.className = [`markdown-align-${align}`];
      }
      delete node.properties.align;
    }
    if ('children' in node) node.children.forEach(visit);
  }
  return (tree: Root) => visit(tree);
}

const remarkPlugins = [remarkGfm, remarkChatMath];
const remarkRehypeOptions = { handlers: markdownMathHandlers };
const rehypePlugins = [tableAlignmentClasses];
const disallowedElements = ['img'];
const safeUrl = (url: string) => /^https?:\/\//i.test(url) ? url : undefined;
type Props = { source: string; settled: boolean; offset: number;
  citations?: readonly SearchSource[]; citationAnchors?: readonly CitationAnchor[] };

export const MarkdownBlock = memo(function MarkdownBlock({ source, settled, offset, citations, citationAnchors }: Props) {
  const codeContext = useMemo(() => ({ source, settled }), [source, settled]);
  const plugins = useMemo<PluggableList>(() => {
    if (!citations?.length) return rehypePlugins;
    const local = citationAnchors?.filter((anchor) => anchor.offset > offset && anchor.offset <= offset + source.length)
      .map((anchor) => ({ ...anchor, offset: anchor.offset - offset })) ?? [];
    return local.length || hasCitationMarker(source) ? [...rehypePlugins, [rehypeCitations, citations, local]] : rehypePlugins;
  }, [citationAnchors, citations, offset, source]);
  return <div className='markdown-block' data-settled={settled || undefined}>
    <markdownCodeContext.Provider value={codeContext}>
      <ReactMarkdown skipHtml disallowedElements={disallowedElements} urlTransform={safeUrl}
        remarkPlugins={remarkPlugins} remarkRehypeOptions={remarkRehypeOptions} rehypePlugins={plugins} components={components}>
        {source}
      </ReactMarkdown>
    </markdownCodeContext.Provider>
  </div>;
});
