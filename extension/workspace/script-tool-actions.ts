/**
 * @created 2026-12-10
 * @description 从聊天工具调用恢复待运行和保存的脚本操作
 * @author yunhungo
 */
import { isToolUIPart, lastAssistantMessageIsCompleteWithToolCalls } from 'ai';
import { scriptDraftSchema } from '@/extension/web-agent/script-contract';
import type { WorkspaceMessage } from './agent';

export type ScriptAction = { callId: string; scriptId: string; tool: 'runPageScript' | 'savePageScript' };

// A delivered script can be the entire reply. Only the final tool counts, never an earlier draft.
export function scriptOutcome(message: WorkspaceMessage | undefined) {
  if (message?.role !== 'assistant') return;
  const tool = message.parts.filter(isToolUIPart).at(-1);
  if (tool?.state !== 'output-available') return;
  if (tool.type === 'tool-proposePageScript' || tool.type === 'tool-revisePageScript') {
    if ('draft' in tool.output && scriptDraftSchema.safeParse(tool.output.draft).success) return 'delivered';
  }
  if (tool.type === 'tool-runPageScript' || tool.type === 'tool-savePageScript') {
    if (tool.output.status === 'applied' || tool.output.status === 'saved') return 'delivered';
    if (tool.output.status === 'skipped' && !tool.output.detail) return 'declined';
  }
}

export function pendingScriptActions(message: WorkspaceMessage | undefined): ScriptAction[] {
  if (message?.role !== 'assistant') return [];
  return message.parts.flatMap((part): ScriptAction[] => {
    if ((part.type !== 'tool-runPageScript' && part.type !== 'tool-savePageScript') || part.state !== 'input-available') return [];
    return [{ callId: part.toolCallId, scriptId: part.input.scriptId,
      tool: part.type === 'tool-runPageScript' ? 'runPageScript' : 'savePageScript' }];
  });
}

export function shouldResumeScriptActions(messages: WorkspaceMessage[], resumed: Set<string>) {
  const last = messages.at(-1);
  if (last?.role !== 'assistant' || !lastAssistantMessageIsCompleteWithToolCalls({ messages })) return false;
  const lastStep = last.parts.reduce((index, part, current) => part.type === 'step-start' ? current : index, -1);
  const step = last.parts.slice(lastStep + 1);
  const completed = step.flatMap((part) => (part.type === 'tool-runPageScript' || part.type === 'tool-savePageScript') &&
    part.state === 'output-available' ? [part.toolCallId] : []);
  if (!completed.some((id) => !resumed.has(id))) return false;
  for (const id of completed) resumed.add(id);
  return true;
}
