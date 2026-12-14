/**
 * @created 2026-12-14
 * @description 空会话中按用户点击发起网页快捷提问，输入或切换来源时取消读取
 * @author yunhungo
 */
import { useAuiState } from '@assistant-ui/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PageSource } from '@/extension/workspace/page-source';
import { WorkspaceIcon } from '@/extension/workspace/WorkspaceIcon/WorkspaceIcon';
import { preparePagePrompt } from './page-prompt';
import type { PagePrompt, PromptKind } from './page-prompt';
import './QuickPrompts.scss';

const prompts = [
  { kind: 'summary', label: '网页总结', hint: '将网页正文发给当前模型，提炼结论和要点' },
  { kind: 'translate', label: '帮我翻译', hint: '将选中文字发给当前模型翻译，未选择时翻译网页正文' },
  { kind: 'links', label: '提取链接', hint: '在本地列出网页中的文字链接' },
] as const;

type Props = { source: PageSource; onAsk: (prompt: PagePrompt) => void };

export function QuickPrompts({ source, onAsk }: Props) {
  const drafting = useAuiState((s) => Boolean(s.composer.text || s.composer.attachments.length));
  const [busy, setBusy] = useState<PromptKind>();
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    if (drafting) { setBusy(undefined); setError(''); }
    return () => { pending.current?.abort(); pending.current = null; };
  }, [drafting]);
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(''), 4500);
    return () => clearTimeout(timer);
  }, [error]);

  async function submit(kind: PromptKind) {
    if (pending.current || drafting) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(kind);
    setError('');
    try {
      const result = await preparePagePrompt(source, kind, controller.signal);
      if (!controller.signal.aborted) onAsk(result);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '未能读取网页，请重试。');
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(undefined);
      }
    }
  }

  if (drafting) return null;
  return <div className='quick-prompts' role='group' aria-label='快捷提问' aria-busy={Boolean(busy)}>
    {error && <button type='button' className='quick-error' onClick={() => setError('')} title='关闭提示'>
      <span role='alert'>{error}</span><WorkspaceIcon name='close' />
    </button>}
    {prompts.map(({ kind, label, hint }) => <button key={kind} type='button' className='quick-prompt'
      title={hint} aria-description={hint} disabled={Boolean(busy)} data-kind={kind}
      onClick={() => void submit(kind)}>
      <WorkspaceIcon name={kind === 'links' ? 'link' : kind} />
      {busy === kind ? '读取中…' : label}
    </button>)}
  </div>;
}
