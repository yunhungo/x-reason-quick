/**
 * @created 2026-12-10
 * @description 用草案预填脚本名称和范围并确认保存
 * @author yunhungo
 */
import { useId, useState } from 'react';
import { WorkspaceDialog } from '@/extension/workspace/WorkspaceDialog/WorkspaceDialog';
import type { ScriptDraft } from '@/extension/web-agent/script-contract';
import { ScriptScopeField } from './ScriptScopeField';
import './WebScriptForms.scss';

export function SaveWebScriptDialog({ draft, url, busy, onSave, onDismiss }: {
  draft: ScriptDraft; url: URL; busy: boolean; onSave: (script: ScriptDraft) => Promise<void>; onDismiss: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(draft.name);
  const [path, setPath] = useState(draft.path);
  const [error, setError] = useState('');
  const label = draft.base ? '更新脚本' : '保存脚本';
  return <WorkspaceDialog className='web-script-dialog web-script-save' label={label} onDismiss={onDismiss}>
    <form className='web-script-dialog-body web-script-editor' onSubmit={(event) => {
      event.preventDefault();
      if (busy || !name.trim()) return;
      setError('');
      void onSave({ ...draft, name: name.trim(), path }).catch((err: unknown) => {
        setError(err instanceof Error ? err.message : '未能保存脚本。');
      });
    }}>
      <h2>{label}</h2>
      <div className='web-script-field'>
        <label htmlFor={id}>脚本名称</label>
        <input id={id} value={name} required maxLength={80} disabled={busy}
          onChange={(event) => { setName(event.target.value); setError(''); }} />
      </div>
      <ScriptScopeField path={path} url={url} disabled={busy} onChange={(scope) => { setPath(scope); setError(''); }} />
      {error && <p className='error' role='alert'>{error}</p>}
      <div className='web-script-editor-actions'>
        <button className='quiet-control' type='button' onClick={onDismiss}>取消</button>
        <button className='primary' type='submit' disabled={busy || !name.trim()}>{draft.base ? '更新' : '保存'}</button>
      </div>
    </form>
  </WorkspaceDialog>;
}
