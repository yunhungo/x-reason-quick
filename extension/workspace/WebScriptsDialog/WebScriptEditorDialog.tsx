/**
 * @created 2026-12-10
 * @description 打开自定义网页脚本的编辑器
 * @author yunhungo
 */
import { useState } from 'react';
import { WorkspaceDialog } from '@/extension/workspace/WorkspaceDialog/WorkspaceDialog';
import type { ScriptDraft } from '@/extension/web-agent/script-contract';
import type { ScriptCommand } from '@/extension/web-agent/script-protocol';
import { WebScriptEditor } from './WebScriptEditor';
import type { PageScriptControls } from './use-page-scripts';
import './WebScriptForms.scss';

type Props = { url: URL; initial: ScriptDraft; controls: PageScriptControls; onDismiss: () => void };

export function WebScriptEditorDialog({ url, initial, controls, onDismiss }: Props) {
  const [script, setScript] = useState(initial);
  const [error, setError] = useState('');
  const label = initial.base ? '编辑脚本' : '新建脚本';
  async function execute(command: ScriptCommand) {
    setError('');
    try {
      await controls.execute(command);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : '脚本操作失败。');
      return false;
    }
  }
  return <WorkspaceDialog className='web-script-dialog' label={label} onDismiss={onDismiss}>
    <div className='web-script-dialog-body'>
      <h2>{label}</h2>
      <WebScriptEditor script={script} url={url} locked={controls.busy || !controls.ready}
        running={controls.running.some(({ id }) => id === script.id)}
        onChange={(value) => { setError(''); setScript(value); }} onExecute={execute} onBack={onDismiss} />
      {(error || controls.error) && <p className='error' role='alert'>{error || controls.error}</p>}
    </div>
  </WorkspaceDialog>;
}
