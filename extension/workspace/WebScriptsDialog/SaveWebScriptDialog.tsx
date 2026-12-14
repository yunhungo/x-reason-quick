/**
 * @created 2026-12-10
 * @description 在输入区上方为网页脚本命名并保存
 * @author yunhungo
 */
import { useLayoutEffect, useRef, useState } from 'react';
import type { ScriptDraft } from '@/extension/web-agent/script-contract';
import { WorkspaceIcon } from '@/extension/workspace/WorkspaceIcon/WorkspaceIcon';
import './WebScriptForms.scss';

export function SaveWebScriptDialog({ draft, busy, onSave, onDismiss }: {
  draft: ScriptDraft; busy: boolean; onSave: (script: ScriptDraft) => Promise<void>; onDismiss: () => void;
}) {
  const [name, setName] = useState(draft.name);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const previous = document.activeElement;
    input.current?.focus({ preventScroll: true });
    input.current?.select();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return <section className='web-script-save' role='dialog' aria-label={draft.base ? '更新脚本' : '保存脚本'}
    onKeyDown={(event) => {
      if (event.key !== 'Escape' || event.nativeEvent.isComposing || busy) return;
      event.preventDefault();
      onDismiss();
    }}>
    <form onSubmit={(event) => {
      event.preventDefault();
      if (busy || !name.trim()) return;
      setError('');
      void onSave({ ...draft, name: name.trim() }).catch((err: unknown) => {
        setError(err instanceof Error ? err.message : '未能保存脚本。');
      });
    }}>
      <label className='web-script-name'>
        <WorkspaceIcon name='script' />
        <input ref={input} value={name} aria-label='脚本名称' placeholder='脚本名称' required maxLength={80} disabled={busy}
          onChange={(event) => { setName(event.target.value); setError(''); }} />
      </label>
      {error && <p className='error' role='alert'>{error}</p>}
      <div className='web-script-editor-actions'>
        <button className='quiet-control' type='button' disabled={busy} onClick={onDismiss}>取消</button>
        <button className='primary' type='submit' disabled={busy || !name.trim()}>{draft.base ? '更新' : '保存'}</button>
      </div>
    </form>
  </section>;
}
