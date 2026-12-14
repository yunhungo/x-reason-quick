/**
 * @created 2026-12-14
 * @description 按实际排版行数折叠长代码和工具输出，展开时保留全文与焦点
 * @author yunhungo
 */
import { memo, useId, useLayoutEffect, useRef, useState } from 'react';
import { WorkspaceIcon } from '@/extension/workspace/WorkspaceIcon/WorkspaceIcon';
import { HighlightedCode } from './HighlightedCode';

export const CodePreview = memo(function CodePreview({ code, language, settled = true, wrap = true }: {
  code: string; language: string; settled?: boolean; wrap?: boolean;
}) {
  const id = useId();
  const source = useRef<HTMLPreElement>(null);
  const [long, setLong] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useLayoutEffect(() => {
    const element = source.current;
    if (!element || expanded || typeof ResizeObserver === 'undefined') return;
    // Measure the unbounded pre, never its clipped parent. Also catches reflow and streaming updates.
    const observer = new ResizeObserver(([entry]) => {
      const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight);
      setLong(Math.round(entry.contentRect.height / lineHeight) > 42);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [expanded]);
  const folded = long && !expanded;
  return <div className='script-source' data-folded={folded || undefined} data-wrap={wrap || undefined}>
    <div><pre ref={source} id={id} tabIndex={0} aria-label={language ? `${language} 代码` : '代码'}>
      <HighlightedCode code={code} language={language} settled={settled} />
    </pre></div>
    {folded && <button type='button' aria-controls={id} className='script-more quiet-control' onClick={() => {
      setExpanded(true);
      source.current?.focus({ preventScroll: true });
    }}>查看更多<WorkspaceIcon name='chevron-down' /></button>}
  </div>;
});
