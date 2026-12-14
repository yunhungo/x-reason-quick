/**
 * @created 2026-12-10
 * @description 全屏编辑、试运行及保存网页脚本
 * @author yunhungo
 */
import type { ScriptCommand } from '@/extension/web-agent/script-protocol';
import type { ScriptDraft } from '@/extension/web-agent/script-contract';
import { WorkspaceIcon } from '@/extension/workspace/WorkspaceIcon/WorkspaceIcon';
import { CopyCodeButton } from '@/extension/workspace/MarkdownContent/CopyCodeButton';
import { ScriptCodeInput } from './ScriptCodeInput';

type Props = {
  script: ScriptDraft;
  locked: boolean;
  running: boolean;
  onChange: (script: ScriptDraft) => void;
  onExecute: (command: ScriptCommand) => Promise<boolean>;
  onBack: () => void;
};

export function WebScriptEditor({ script, locked, running, onChange, onExecute, onBack }: Props) {
  const complete = script.name.trim() && script.code.trim();
  return <form className='web-script-editor' onSubmit={(event) => {
    event.preventDefault();
    if (!complete || locked) return;
    void onExecute({ kind: 'save', script }).then((saved) => { if (saved) onBack(); });
  }} onKeyDown={(event) => {
    if (event.key.toLowerCase() === 's' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (!locked && complete) event.currentTarget.requestSubmit();
    }
  }}>
    <header>
      <label className='web-script-name'>
        <WorkspaceIcon name='script' />
        <input value={script.name} aria-label='脚本名称' placeholder='脚本名称' maxLength={80} required disabled={locked}
          onChange={(event) => onChange({ ...script, name: event.target.value })} />
      </label>
      <CopyCodeButton code={script.code} compact />
      <button type='button' className='icon-control quiet-control' aria-label='关闭' onClick={onBack}>
        <WorkspaceIcon name='close' />
      </button>
    </header>
    <ScriptCodeInput code={script.code} disabled={locked} onChange={(code) => onChange({ ...script, code })} />
    <div className='web-script-editor-actions'>
      {running && <button className='quiet-control' type='button' disabled={locked}
        onClick={() => void onExecute({ kind: 'pause', id: script.id })}>撤销</button>}
      <button className='quiet-control' type='button' disabled={locked || !complete}
        onClick={() => void onExecute({ kind: 'preview', script })}><WorkspaceIcon name='play' />{running ? '重新试运行' : '试运行'}</button>
      <button className='primary' type='submit' disabled={locked || !complete}>保存</button>
    </div>
  </form>;
}
