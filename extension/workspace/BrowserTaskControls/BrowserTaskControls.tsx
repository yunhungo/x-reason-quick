/**
 * @created 2026-12-11
 * @description 在当前回复下方就近处理暂停、手动接管和未确认结果
 * @author yunhungo
 */
import type { BrowserCheckpoint } from '@/extension/web-agent/browser-task';
import { unresolved } from '@/extension/web-agent/task-runtime';
import { WorkspaceIcon } from '@/extension/workspace/WorkspaceIcon/WorkspaceIcon';
import './BrowserTaskControls.scss';

export function BrowserTaskControls({ task, locked, hint, error, resume }: {
  task: BrowserCheckpoint; locked: boolean; hint: string; error?: string; resume: (task: BrowserCheckpoint) => void;
}) {
  const remaining = task.steps.filter(unresolved);
  const uncertain = remaining.some(({ result }) => result === 'partial' || result === 'pending');
  const handoff = remaining.some(({ result }) => result === 'needs-user');
  const limit = task.status === 'limit';
  const status = limit ? '已达任务上限，请检查网页结果。' : handoff ? '请先在网页上完成操作' :
    uncertain ? '操作结果待核对' : task.status === 'paused' ? '已暂停' :
      task.plan && !task.plan.met ? '尚未达到目标' : '任务中断';
  return <div className='browser-task-controls'>
    <span role={error ? 'alert' : 'status'}>{error || status}</span>
    {!limit && hint && <span>{hint}</span>}
    {!limit && <button type='button' className='quiet-control' disabled={locked} onClick={() => resume(task)}>
      <WorkspaceIcon name='play' />{handoff ? '已处理，继续' : uncertain ? '核对结果' : '继续'}
    </button>}
  </div>;
}
