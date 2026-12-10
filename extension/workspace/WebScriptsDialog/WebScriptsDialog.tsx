/**
 * @created 2026-12-10
 * @description 管理当前网页匹配的已保存脚本与本次运行的效果
 * @author yunhungo
 */
import { useState } from 'react';
import { WorkspaceDialog } from '@/extension/workspace/WorkspaceDialog/WorkspaceDialog';
import type { PageSource } from '@/extension/workspace/page-source';
import { matchesPage } from '@/extension/web-agent/script-contract';
import type { ScriptDraft } from '@/extension/web-agent/script-contract';
import type { ScriptEdit } from '@/extension/web-agent/script-protocol';
import { usePageScripts } from './use-page-scripts';
import { WebScriptEditor } from './WebScriptEditor';
import './WebScriptsDialog.scss';

type Props = { source: PageSource; draft?: ScriptDraft; onDismiss: () => void };

export function WebScriptsDialog({ source, draft, onDismiss }: Props) {
  const url = new URL(source.url);
  const { scripts, running, ready, busy, error, execute, clearError } = usePageScripts(source);
  const [editor, setEditor] = useState<ScriptEdit | null>(() => draft && matchesPage(draft, url) ? draft : null);
  const [confirmDelete, setConfirmDelete] = useState('');
  const active = new Set(running.map(({ id }) => id));
  const previews = running.filter(({ id }) => !scripts.some((script) => script.id === id));
  const locked = busy || !ready;

  return <WorkspaceDialog className='web-scripts-dialog' label='当前网页脚本' onDismiss={onDismiss}>
    <header className='web-scripts-header'>
      <div><h2>当前网页脚本</h2><div className='muted' title={url.host + url.pathname}>{url.host}{url.pathname}</div></div>
      <button className='quiet-control icon-control' type='button' aria-label='关闭脚本管理' onClick={onDismiss}>×</button>
    </header>
    <div className='web-scripts-content'>
      {editor ? <WebScriptEditor script={editor} url={url} locked={locked} running={active.has(editor.id)}
        onChange={(script) => { clearError(); setEditor(script); }}
        onExecute={execute} onBack={() => { clearError(); setEditor(null); }} /> : <>
        <div className='web-scripts-list-header'>
          <h3>本页匹配</h3>
          <button className='quiet-control' type='button' disabled={locked} onClick={() =>
            setEditor({ id: crypto.randomUUID(), origin: url.origin, path: url.pathname, name: '', code: '' })}>新建脚本</button>
        </div>
        {!ready && busy && <p role='status' className='muted'>正在读取脚本…</p>}
        {ready && !scripts.length && !previews.length && <p className='muted'>此页没有保存或正在运行的脚本。</p>}
        <ul className='web-scripts-list'>
          {scripts.map((script) => <li key={script.id}>
            <div className='web-script-row-info'>
              <strong>{script.name}</strong>
              <span className='muted'>{script.path === null ? '整个网站' : '本页'} · {active.has(script.id) ? '已应用' : '未应用'}</span>
            </div>
            <div className='web-script-row-actions'>
              <label className='web-script-auto' title='在下次打开匹配页面时自动应用'>
                <input type='checkbox' checked={script.autoRun} disabled={locked}
                  onChange={(event) => void execute({ kind: 'auto', id: script.id, enabled: event.target.checked })} />自动运行
              </label>
              <button className='quiet-control' type='button' disabled={locked} onClick={() =>
                void execute({ kind: active.has(script.id) ? 'pause' : 'run', id: script.id })}>
                {active.has(script.id) ? '撤销' : '运行'}
              </button>
              <button className='quiet-control' type='button' disabled={locked} onClick={() => setEditor(script)}>编辑</button>
              {confirmDelete === script.id ? <>
                <button className='quiet-control web-script-delete' type='button' disabled={locked} onClick={() =>
                  void execute({ kind: 'delete', id: script.id }).then((deleted) => { if (deleted) setConfirmDelete(''); })}>确认删除</button>
                <button className='quiet-control' type='button' disabled={locked} onClick={() => setConfirmDelete('')}>取消</button>
              </> : <button className='quiet-control' type='button' disabled={locked} onClick={() => setConfirmDelete(script.id)}>删除</button>}
            </div>
          </li>)}
          {previews.map((script) => <li key={script.id}>
            <div className='web-script-row-info'><strong>{script.name}</strong><span className='muted'>试运行 · 已应用</span></div>
            <button className='quiet-control' type='button' disabled={locked}
              onClick={() => void execute({ kind: 'pause', id: script.id })}>撤销</button>
          </li>)}
        </ul>
      </>}
      {error && <p className='web-scripts-error' role='alert'>{error}</p>}
      {editor && active.has(editor.id) && <p className='muted' role='status'>脚本已应用到当前页面。</p>}
    </div>
  </WorkspaceDialog>;
}
