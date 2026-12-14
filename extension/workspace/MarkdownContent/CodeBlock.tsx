/**
 * @created 2026-12-07
 * @description 提供代码语言、高亮、横向滚动和一键复制
 * @author yunhungo
 */
import { memo, useId, useLayoutEffect, useRef, useState } from 'react';
import { WorkspaceIcon } from '@/extension/workspace/WorkspaceIcon/WorkspaceIcon';
import { CopyCodeButton } from './CopyCodeButton';
import { HighlightedCode } from './HighlightedCode';

export const CodeBlock = memo(function CodeBlock({ code, language, settled, script = false }: {
  code: string; language: string; settled: boolean; script?: boolean;
}) {
  const id = useId();
  const source = useRef<HTMLPreElement>(null);
  const [long, setLong] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useLayoutEffect(() => {
    const element = source.current;
    if (!script || !element || expanded || typeof ResizeObserver === 'undefined') return;
    // Observe the unbounded source. Wrapped lines also count on narrow side panels.
    const observer = new ResizeObserver(([entry]) => {
      const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight);
      setLong(entry.contentRect.height > 42 * lineHeight);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [script, expanded]);
  const folded = script && long && !expanded;
  const pre = <pre ref={source} id={id} tabIndex={0} aria-label={language ? `${language} 代码` : '代码'}>
    <HighlightedCode code={code} language={language} settled={settled} />
  </pre>;
  return <div className='markdown-code'>
    <div className='markdown-code-header'>
      <span>{language || '文本'}</span>
      <CopyCodeButton code={code} />
    </div>
    {script ? <div className='script-source' data-folded={folded || undefined}>
      <div>{pre}</div>
      {folded && <button type='button' aria-controls={id} className='script-more quiet-control' onClick={() => {
        setExpanded(true);
        source.current?.focus({ preventScroll: true });
      }}>查看更多<WorkspaceIcon name='chevron-down' /></button>}
    </div> : pre}
  </div>;
});
