/**
 * @created 2026-12-10
 * @description 审阅、编辑、试运行及保存网页脚本
 * @author yunhungo
 */
import { useId } from 'react';
import type { ScriptCommand } from '@/extension/web-agent/script-protocol';
import { codeLimit } from '@/extension/web-agent/script-contract';
import type { ScriptDraft } from '@/extension/web-agent/script-contract';
import { ScriptScopeField } from './ScriptScopeField';

type Props = {
  script: ScriptDraft;
  url: URL;
  locked: boolean;
  running: boolean;
  onChange: (script: ScriptDraft) => void;
  onExecute: (command: ScriptCommand) => Promise<boolean>;
  onBack: () => void;
};

export function WebScriptEditor({ script, url, locked, running, onChange, onExecute, onBack }: Props) {
  const id = useId();
  const complete = script.name.trim() && script.code.trim();
  return <form className='web-script-editor' onSubmit={(event) => {
    event.preventDefault();
    if (!complete || locked) return;
    void onExecute({ kind: 'save', script }).then((saved) => { if (saved) onBack(); });
  }}>
    <div className='web-script-field'>
      <label htmlFor={`${id}-name`}>脚本名称</label>
      <input id={`${id}-name`} value={script.name} maxLength={80} required disabled={locked}
        onChange={(event) => onChange({ ...script, name: event.target.value })} />
    </div>
    <ScriptScopeField path={script.path} url={url} disabled={locked} onChange={(path) => onChange({ ...script, path })} />
    <div className='web-script-field'>
      <label htmlFor={`${id}-code`}>JavaScript</label>
      <textarea id={`${id}-code`} value={script.code} rows={9} maxLength={codeLimit} required disabled={locked}
        spellCheck={false} autoCapitalize='off'
        placeholder={'page.hide(".sponsored");\npage.style("body", { "background-color": "#181818", color: "#ededed" });'}
        onChange={(event) => onChange({ ...script, code: event.target.value })} />
    </div>
    <div className='web-script-editor-actions'>
      <button className='quiet-control' type='button' onClick={onBack}>关闭</button>
      {running && <button className='quiet-control' type='button' disabled={locked}
        onClick={() => void onExecute({ kind: 'pause', id: script.id })}>撤销</button>}
      <button className='quiet-control' type='button' disabled={locked || !complete}
        onClick={() => void onExecute({ kind: 'preview', script })}>{running ? '重新试运行' : '试运行'}</button>
      <button className='primary' type='submit' disabled={locked || !complete}>保存脚本</button>
    </div>
  </form>;
}
