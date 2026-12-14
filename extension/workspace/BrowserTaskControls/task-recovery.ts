/**
 * @created 2026-12-12
 * @description 按当前问题和实际网页进度选择唯一的任务恢复入口
 * @author yunhungo
 */
import type { BrowserCheckpoint } from '@/extension/web-agent/browser-task';
import { unresolved } from '@/extension/web-agent/task-runtime';
import type { WorkspaceMessage } from '@/extension/workspace/agent';
import { hasBrowserReceipt } from '@/extension/workspace/browser-trace';
import { scriptOutcome } from '@/extension/workspace/script-tool-actions';

export function recoverableTask(task: BrowserCheckpoint | undefined, questionId: string | undefined,
  latest: WorkspaceMessage | undefined, failed: boolean) {
  if (!task || task.id !== questionId || ['complete', 'answered', 'declined'].includes(task.status)) return;
  // A request that failed before any page activity can safely retry the original question.
  if (failed && task.status !== 'limit' && !task.steps.length && !(latest?.role === 'assistant' &&
    (hasBrowserReceipt(latest.parts) || latest.metadata?.browserSteps?.length))) return;
  // A plan may remain unverified after a final answer. Keep the checkpoint's
  // real status without offering to replay work that needs no user action.
  if (!failed && task.status === 'partial' && !task.steps.some(unresolved) && latest?.role === 'assistant' &&
      !latest.metadata?.outcome && !latest.metadata?.failure) {
    const final = latest.parts.slice().reverse().find((part) => 'toolCallId' in part || part.type === 'text' && part.text.trim());
    const lastStep = latest.metadata?.browserSteps?.at(-1);
    const answered = final?.type === 'text' && (lastStep?.position ?? 0) < latest.parts.length;
    if (answered || scriptOutcome(latest) || (latest.metadata?.pageScripts?.length && lastStep?.draftId)) return;
  }
  return task;
}
