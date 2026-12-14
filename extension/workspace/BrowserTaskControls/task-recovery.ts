/**
 * @created 2026-12-12
 * @description 按当前问题和实际网页进度选择唯一的任务恢复入口
 * @author yunhungo
 */
import type { BrowserCheckpoint } from '@/extension/web-agent/browser-task';
import type { WorkspaceMessage } from '@/extension/workspace/agent';
import { hasBrowserReceipt } from '@/extension/workspace/browser-trace';

export function recoverableTask(task: BrowserCheckpoint | undefined, questionId: string | undefined,
  latest: WorkspaceMessage | undefined, failed: boolean) {
  if (!task || task.id !== questionId || ['complete', 'answered', 'declined'].includes(task.status)) return;
  // A request that failed before any page activity can safely retry the original question.
  if (failed && task.status !== 'limit' && !task.steps.length && !(latest?.role === 'assistant' &&
    (hasBrowserReceipt(latest.parts) || latest.metadata?.browserSteps?.length))) return;
  // Older checkpoints could classify a script-only answer as partial.
  if (!failed && task.status === 'partial' && !task.steps.length && !task.plan && latest?.role === 'assistant' &&
      latest.metadata?.pageScripts?.length && latest.metadata.browserSteps?.at(-1)?.draftId) return;
  return task;
}
