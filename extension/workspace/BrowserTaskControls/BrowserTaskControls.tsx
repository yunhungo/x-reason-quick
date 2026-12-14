/**
 * @created 2026-12-11
 * @description 按未解决的操作和验收条件给出唯一的任务恢复入口
 * @author yunhungo
 */
import type { BrowserCheckpoint } from '@/extension/web-agent/browser-task';
import { unresolved } from '@/extension/web-agent/task-runtime';
import { ComposerPrompt } from '@/extension/workspace/Thread/ComposerPrompt';
import './BrowserTaskControls.scss';

export function BrowserTaskControls({ task, locked, hint, resume }: {
  task: BrowserCheckpoint; locked: boolean; hint: string; resume: (task: BrowserCheckpoint) => void;
}) {
  const remaining = task.steps.filter(unresolved);
  const uncertain = remaining.some(({ result }) => result === 'partial' || result === 'pending');
  const handoff = remaining.find(({ result }) => result === 'needs-user');
  const limit = task.status === 'limit';
  const action = handoff ? '已处理，继续' : uncertain ? '核对网页结果' : '继续网页任务';
  const note = limit ? '已达任务上限，请检查网页结果后再发起任务。' : hint;
  const button = !limit && <button type='button' className={note ? 'primary' : 'resume-task'}
    disabled={locked} onClick={() => resume(task)}>{action}</button>;
  if (!note) return button;
  return <ComposerPrompt className='browser-task-controls' actions={button}>{note}</ComposerPrompt>;
}
