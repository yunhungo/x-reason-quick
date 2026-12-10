/**
 * @created 2026-12-07
 * @description 隔离已冻结分组并保持尾块冻结前后的组件身份
 * @author yunhungo
 */
import { memo } from 'react';
import type { CitationAnchor } from '@/extension/workspace/citation-anchors';
import type { SearchSource } from '@/extension/workspace/search-activity';
import { MarkdownBlock } from './MarkdownBlock';

type Props = { blocks: readonly string[]; active: string; offset: number;
  citations?: readonly SearchSource[]; citationAnchors?: readonly CitationAnchor[] };

export const MarkdownBlockGroup = memo(function MarkdownBlockGroup({ blocks, active, offset, citations, citationAnchors }: Props) {
  let start = offset;
  return (active ? [...blocks, active] : blocks).map((source, index) => {
    const block = <MarkdownBlock key={index} source={source} settled={index < blocks.length} offset={start}
      citations={citations} citationAnchors={citationAnchors} />;
    start += source.length;
    return block;
  });
}, (previous, next) => previous.active === next.active &&
  previous.offset === next.offset && previous.citations === next.citations && previous.citationAnchors === next.citationAnchors &&
  (previous.blocks === next.blocks || (previous.blocks.length === next.blocks.length &&
    previous.blocks.every((source, index) => source === next.blocks[index]))));
