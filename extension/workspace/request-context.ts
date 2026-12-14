/**
 * @created 2026-11-27
 * @description 按用户选择和协议能力过滤发送给模型的消息
 * @author yunhungo
 */
import type { ModelMessage } from 'ai';
import { pageEvidence } from './page-evidence';
import type { WorkspaceMessage } from './tool-loop-agent';

export const contextError = '这次提问和历史消息超过了模型的上下文上限。';

export function contextMessages(messages: WorkspaceMessage[]) {
  for (let index = messages.length - 1; index > 0; index--) {
    const message = messages[index];
    if (message.role === 'user' && message.metadata?.contextStart) return messages.slice(index);
  }
  return messages;
}

export function lastUserIndex(messages: readonly { role: string }[]) {
  for (let index = messages.length - 1; index >= 0; index--) {
    if (messages[index].role === 'user') return index;
  }
  return -1;
}

export function prepareAgentMessages(messages: ModelMessage[], options: {
  keepToolHistory: boolean;
  keepTurnReasoning: boolean;
  keepHostedResults: boolean;
  keepCurrentToolResults?: boolean;
  evidenceLimit?: number;
}) {
  const start = lastUserIndex(messages);
  const evidence = options.keepCurrentToolResults && start >= 0 ? pageEvidence(messages.slice(start + 1), options.evidenceLimit) : undefined;
  return messages.flatMap((message, index): ModelMessage[] => {
    const currentTurn = start >= 0 && index > start;
    const keepTools = options.keepToolHistory || (currentTurn && (options.keepHostedResults || options.keepCurrentToolResults));
    if (message.role === 'tool' && !keepTools) return [];
    if (message.role === 'tool' && options.keepCurrentToolResults && currentTurn) return [{
      ...message,
      content: message.content.map((part) => {
        const output = part.type === 'tool-result' && evidence?.get(part);
        return output ? { ...part, output } : part;
      }),
    }];
    if (message.role !== 'assistant' || typeof message.content === 'string') return [message];

    // An approval resumes at step zero. Locate the turn by its user message.
    const content = message.content.filter((part) => {
      if (part.type === 'reasoning') return currentTurn && options.keepTurnReasoning;
      return keepTools || part.type === 'text';
    }).map((part) => {
      // Only the provider-facing history is compacted. The SDK retains the exact
      // fields for approval, execution and verification.
      if (part.type !== 'tool-call' || part.toolName !== 'fillPageFields') return part;
      const { input } = part;
      const fieldCount = input && typeof input === 'object' && 'fields' in input && Array.isArray(input.fields)
        ? input.fields.length : undefined;
      return { ...part, input: fieldCount === undefined ? {} : { fieldCount } };
    });
    return content.length ? [{ ...message, content }] : [];
  });
}
