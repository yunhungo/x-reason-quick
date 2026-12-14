/**
 * @created 2026-12-07
 * @description 提供代码语言、高亮、横向滚动和一键复制
 * @author yunhungo
 */
import { memo } from 'react';
import { CopyCodeButton } from './CopyCodeButton';
import { CodePreview } from './CodePreview';

export const CodeBlock = memo(function CodeBlock({ code, language, settled, script = false }: {
  code: string; language: string; settled: boolean; script?: boolean;
}) {
  return <div className='markdown-code'>
    <div className='markdown-code-header'>
      <span>{language || '文本'}</span>
      <CopyCodeButton code={code} />
    </div>
    <CodePreview code={code} language={language} settled={settled} wrap={script || language === 'json'} />
  </div>;
});
