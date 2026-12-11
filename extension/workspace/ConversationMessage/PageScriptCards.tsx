/**
 * @created 2026-12-10
 * @description 将助手草案和待确认的脚本调用呈现在原消息中
 * @author yunhungo
 */
import { useContext } from 'react';
import { PageScriptContext } from '@/extension/workspace/WebScriptsDialog/page-script-context';
import type { ScriptDraft } from '@/extension/web-agent/script-contract';
import { PageScriptCard } from './PageScriptCard';
import './PageScriptCards.scss';

export function PageScriptCards({ messageId, drafts }: { messageId: string; drafts?: ScriptDraft[] }) {
  const page = useContext(PageScriptContext);
  if (!page) return null;
  const actions = page.pendingMessageId === messageId ? page.pending : [];
  if (!actions.length && !drafts?.length) return null;
  const cards = new Map(drafts?.map((draft) => [draft.id, draft]));
  for (const { scriptId } of actions) {
    const draft = page.resolve(scriptId);
    if (draft && !cards.has(scriptId)) cards.set(scriptId, draft);
  }
  const missing = actions.filter(({ scriptId }) => !cards.has(scriptId));
  return <div className='page-script-cards'>
    {[...cards].map(([id, draft]) => <PageScriptCard key={id} draft={draft} page={page}
      actions={actions.filter(({ scriptId }) => scriptId === id)} />)}
    {missing.length > 0 && <div className='page-script-card page-script-card-bar'>
      <span className='muted'>{page.controls.busy ? '正在读取脚本…' : '找不到要操作的脚本。'}</span>
      <button className='quiet-control' type='button' onClick={() => page.skip(missing)}>跳过</button>
    </div>}
  </div>;
}
