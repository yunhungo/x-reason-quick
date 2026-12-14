/**
 * @created 2026-12-07
 * @description 将双缓冲文本分块渲染并保持已完成内容稳定
 * @author yunhungo
 */
import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import 'katex/dist/katex.min.css';
import type { CitationAnchor } from '@/extension/workspace/citation-anchors';
import type { SearchSource } from '@/extension/workspace/search-activity';
import { MarkdownBlockGroup } from './MarkdownBlockGroup';
import { advanceMarkdownBlocks, createIncrementalMarkdownSplitter } from './markdown-blocks';
import { useDoubleBufferedText } from './useDoubleBufferedText';
import { useTextReveal } from './use-text-reveal';
import './MarkdownContent.scss';

const blockGroupSize = 32;
type Props = { text: string; streaming: boolean; citations?: readonly SearchSource[]; citationAnchors?: readonly CitationAnchor[] };

export const MarkdownContent = memo(function MarkdownContent({ text, streaming, citations, citationAnchors }: Props) {
  const buffered = useDoubleBufferedText(text, streaming);
  const root = useTextReveal(buffered, streaming);
  const committed = useRef<ReturnType<typeof createIncrementalMarkdownSplitter> | null>(null);
  const blocks = useMemo(() => advanceMarkdownBlocks(
    committed.current ?? createIncrementalMarkdownSplitter(), buffered, streaming,
  ), [buffered, streaming]);
  useLayoutEffect(() => { committed.current = blocks; }, [blocks]);
  const groups = useMemo(() => {
    const result: { blocks: string[]; offset: number }[] = [];
    let offset = 0;
    for (let start = 0; start <= blocks.settled.length; start += blockGroupSize) {
      const group = blocks.settled.slice(start, start + blockGroupSize);
      result.push({ blocks: group, offset });
      for (const block of group) offset += block.length;
    }
    return result;
  }, [blocks.settled]);

  return <div ref={root} className='markdown-content'>
    {groups.map(({ blocks: settled, offset }, index) =>
      <MarkdownBlockGroup key={index} blocks={settled} offset={offset} active={index === groups.length - 1 ? blocks.active : ''}
        citations={citations} citationAnchors={citationAnchors} />)}
  </div>;
});
