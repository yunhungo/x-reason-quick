/**
 * @created 2026-12-10
 * @description 在回复中展示已生成的网页脚本卡片
 * @author yunhungo
 */
import { useContext } from 'react';
import { PageScriptContext } from '@/extension/workspace/WebScriptsDialog/page-script-context';
import type { ScriptDraft } from '@/extension/web-agent/script-contract';
import { PageScriptCard } from './PageScriptCard';
import './PageScriptCards.scss';

export function PageScriptCards({ messageId, drafts }: {
  messageId: string; drafts?: readonly ScriptDraft[];
}) {
  const page = useContext(PageScriptContext);
  if (!page || !drafts?.length || page.pendingMessageId === messageId) return null;
  return <div className='page-script-cards'>
    {drafts.map((draft) => <PageScriptCard key={draft.id} draft={draft} page={page} />)}
  </div>;
}
