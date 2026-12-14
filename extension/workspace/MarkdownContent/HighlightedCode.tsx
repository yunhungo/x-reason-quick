/**
 * @created 2026-12-14
 * @description 按需载入语法并用相同的安全节点显示正文代码和工具数据
 * @author yunhungo
 */
import { memo, useEffect, useState } from 'react';
import { codeLanguage, highlightCode, isCodeGrammarReady, loadCodeGrammar, maxHighlightedLength } from './highlight';
import './CodeBlock.scss';

export const HighlightedCode = memo(function HighlightedCode({ code, language, settled = true }: {
  code: string; language: string; settled?: boolean;
}) {
  const [, setLoadedGrammar] = useState('');
  const grammar = code.length <= maxHighlightedLength ? codeLanguage(language) : '';
  useEffect(() => {
    if (!settled || !grammar || isCodeGrammarReady(grammar)) return;
    let active = true;
    void loadCodeGrammar(grammar).then((ready) => {
      if (active && ready) setLoadedGrammar(grammar);
    });
    return () => { active = false; };
  }, [grammar, settled]);

  return <code className='hljs'>{settled ? highlightCode(code, grammar) : code}</code>;
});
