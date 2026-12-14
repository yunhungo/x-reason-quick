/**
 * @created 2026-12-10
 * @description 在聊天消息中直接运行、保存和查看网页脚本
 * @author yunhungo
 */
import { useId, useState } from 'react';
import { matchesPage } from '@/extension/web-agent/script-contract';
import type { ScriptDraft } from '@/extension/web-agent/script-contract';
import { CodeBlock } from '@/extension/workspace/MarkdownContent/CodeBlock';
import { WorkspaceIcon } from '@/extension/workspace/WorkspaceIcon/WorkspaceIcon';
import type { PageScriptContextValue } from '@/extension/workspace/WebScriptsDialog/page-script-context';

export function PageScriptCard({ draft, page }: {
  draft: ScriptDraft; page: PageScriptContextValue;
}) {
  const id = useId();
  const [codeOpen, setCodeOpen] = useState(false);
  const [error, setError] = useState('');
  const { controls, url } = page;
  const saved = controls.scripts.find((script) => script.id === (draft.base?.id ?? draft.id) && script.code === draft.code &&
    (!draft.base || script.revision > draft.base.revision || script.name === draft.name && script.path === draft.path));
  const running = controls.running.find(({ id }) => id === draft.id || id === saved?.id);
  const available = Boolean(url && matchesPage(draft, url) && controls.ready);
  const disabled = !available || controls.busy;
  const codeLabel = codeOpen ? '收起代码' : '查看代码';
  const saveLabel = saved ? '已保存' : draft.base ? '更新脚本' : '保存脚本';
  const runLabel = running ? '撤销' : '试运行';
  const title = saved?.name ?? draft.name;

  function run() {
    setError('');
    const operation = running
      ? controls.execute({ kind: 'pause', id: running.id })
      : page.run(draft);
    void operation.catch((err: unknown) => setError(err instanceof Error ? err.message : '脚本运行失败。'));
  }

  return <aside className='page-script-card' aria-label={title}>
    <div className='page-script-card-bar'>
      <span className='page-script-card-glyph'><WorkspaceIcon name='script' /></span>
      <div className='page-script-card-name'>
        <strong title={title}>{title}</strong>
        {!available && !saved && <span>{new URL(draft.origin).host}</span>}
      </div>
      <div className='page-script-card-actions'>
        <button className='quiet-control script-run' type='button' disabled={disabled}
          onClick={run}><WorkspaceIcon name={running ? 'undo' : 'play'} />{runLabel}</button>
        <button className='icon-control quiet-control' type='button' aria-label={codeLabel} title={codeLabel}
          aria-expanded={codeOpen} aria-controls={codeOpen ? id : undefined} onClick={() => setCodeOpen(!codeOpen)}>
          <WorkspaceIcon name='code' />
        </button>
        <button className='icon-control quiet-control' type='button' aria-label={saveLabel} title={saveLabel}
          disabled={disabled || Boolean(saved)} onClick={() => page.save(draft)}>
          <WorkspaceIcon name={saved ? 'check' : 'save'} />
        </button>
      </div>
    </div>
    {codeOpen && <div id={id} className='page-script-card-code markdown-content'><CodeBlock code={draft.code} language='javascript' settled /></div>}
    {error && <p role='alert' className='page-script-card-error'>{error}</p>}
  </aside>;
}
