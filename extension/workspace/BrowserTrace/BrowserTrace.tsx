/**
 * @created 2026-12-11
 * @description 在每次调用的位置展示操作、生成的脚本和用户请求的截图
 * @author yunhungo
 */
import type { ScriptDraft } from '@/extension/web-agent/script-contract';
import type { BrowserTrace as Trace } from '@/extension/workspace/browser-trace';
import { PageScriptCards } from '@/extension/workspace/ConversationMessage/PageScriptCards';
import { BrowserTraceStep } from './BrowserTraceStep';
import './BrowserTrace.scss';

export function BrowserTrace({ items, drafts }: { items: Trace; drafts?: readonly ScriptDraft[] }) {
  return <ol className='browser-trace' aria-label='网页操作'>
    {items.map((item) => {
      const draft = item.draftId && drafts?.find(({ id }) => id === item.draftId);
      return <li key={item.id}>
        {draft ? <PageScriptCards drafts={[draft]} /> : <BrowserTraceStep item={item} />}
        {item.showInReply && item.screenshot && <figure className='page-screenshot'>
          <img src={item.screenshot} alt='网页截图' />
        </figure>}
      </li>;
    })}
  </ol>;
}
