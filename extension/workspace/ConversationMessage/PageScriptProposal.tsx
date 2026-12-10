/**
 * @created 2026-12-10
 * @description 在助手消息中呈现可查看和审阅的网页脚本草案
 * @author yunhungo
 */
import { matchesPage, pageURL } from '@/extension/web-agent/script-contract';
import type { ScriptDraft } from '@/extension/web-agent/script-contract';

export function PageScriptProposal({ draft, pageUrl, onReview }: {
  draft: ScriptDraft; pageUrl?: string; onReview?: (draft: ScriptDraft) => void;
}) {
  const page = pageUrl ? pageURL(pageUrl) : undefined;
  const available = page && matchesPage(draft, page);
  return <aside className='page-script-proposal'>
    <details>
      <summary>{draft.name}<span className='muted'>JavaScript 草案</span></summary>
      <pre><code>{draft.code}</code></pre>
    </details>
    {available && onReview ? <button className='quiet-control' type='button' onClick={() => onReview(draft)}>审阅脚本</button>
      : <span className='muted' title={draft.origin + draft.path}>{new URL(draft.origin).host}{draft.path}</span>}
  </aside>;
}
