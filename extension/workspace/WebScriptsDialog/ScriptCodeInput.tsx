/**
 * @created 2026-12-14
 * @description 使用原生文本编辑控件保留输入法和撤销能力，同步语法高亮层
 * @author yunhungo
 */
import { useLayoutEffect, useRef } from 'react';
import { codeLimit } from '@/extension/web-agent/script-contract';
import { HighlightedCode } from '@/extension/workspace/MarkdownContent/HighlightedCode';

export function ScriptCodeInput({ code, disabled, onChange }: {
  code: string; disabled: boolean; onChange: (code: string) => void;
}) {
  const mirror = useRef<HTMLPreElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  function syncScroll() {
    if (mirror.current && input.current) mirror.current.scrollTop = input.current.scrollTop;
  }
  useLayoutEffect(syncScroll, [code]);

  return <div className='script-code-input'>
    <pre aria-hidden='true' ref={mirror}><HighlightedCode code={code} language='javascript' />
      {code.endsWith('\n') && '\u200b'}</pre>
    <textarea ref={input} value={code} maxLength={codeLimit} required disabled={disabled}
      aria-label='JavaScript' spellCheck={false} autoCapitalize='off' autoCorrect='off'
      placeholder={'page.hide(".sponsored");\npage.style("body", { color: "#ededed" });'}
      onScroll={syncScroll} onChange={(event) => onChange(event.target.value)} />
  </div>;
}
