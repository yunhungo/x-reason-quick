/**
 * @created 2026-12-14
 * @description 在输入栏上方确认当前脚本的运行或保存请求
 * @author yunhungo
 */
import { useContext, useState } from 'react';
import { ComposerPrompt } from '@/extension/workspace/Thread/ComposerPrompt';
import { matchesPage } from '@/extension/web-agent/script-contract';
import { PageScriptContext } from '@/extension/workspace/WebScriptsDialog/page-script-context';

export function PendingPageScript() {
  const page = useContext(PageScriptContext);
  const [error, setError] = useState('');
  const action = page?.pending[0];
  if (!page || !action) return null;
  const draft = page.resolve(action.scriptId);
  const saving = action.tool === 'savePageScript';
  const verb = saving ? draft?.base ? '更新' : '保存' : '运行';
  const matches = draft && page.url && matchesPage(draft, page.url);
  const disabled = !page.canApprove || !matches || page.controls.busy || !page.controls.ready;
  return <ComposerPrompt className='script-approval' actions={<>
    <button className='quiet-control' type='button' disabled={page.controls.busy} onClick={() => page.skip(action)}>跳过</button>
    {draft && <button className='primary' type='button' aria-label={saving ? verb + '脚本' : '允许运行'}
      disabled={disabled} onClick={() => {
        setError('');
        void page.approve(draft, action).catch((err: unknown) => setError(err instanceof Error ? err.message : '脚本操作失败。'));
      }}>{verb}</button>}
  </>}>
    {draft ? <>
      <strong>{verb}脚本「{draft.name}」</strong>
      {saving && <small>{draft.path === null ? '整个网站' : '仅本页'}</small>}
      {!matches && <p className='muted'>请返回原网页。</p>}
    </> : page.controls.busy ? '正在读取脚本…' : '找不到要操作的脚本。'}
    {error && <p role='alert' className='error'>{error}</p>}
  </ComposerPrompt>;
}
