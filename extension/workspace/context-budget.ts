/**
 * @created 2026-12-14
 * @description 按模型窗口估算单次请求，成轮保留最近对话并在本地提取旧轮次要点
 * @author yunhungo
 */
import type { ModelMessage } from 'ai';
import type { DiscoveredModel } from '@/extension/model-catalog.js';
import { estimateStreamTokens } from './stream-speed';
import { contextError } from './request-context';

export const compressionThreshold = .9;

export type WindowSize = { limit: number; fallback: boolean };
export type ContextUsage = WindowSize & { used: number; folded: number; estimated: boolean };

export function modelWindow(model: string, catalog: DiscoveredModel[] = []): WindowSize {
  const declared = catalog.find((entry) => entry.id === model)?.contextWindow;
  if (declared && Number.isSafeInteger(declared) && declared >= 2048 && declared <= 100_000_000)
    return { limit: declared, fallback: false };
  const id = model.split('/').at(-1)?.toLowerCase() ?? '';
  if (/^gpt-4o(?:-mini)?(?:-\d{4}-\d{2}-\d{2})?$/.test(id)) return { limit: 128_000, fallback: false };
  if (/^gpt-5(?:-mini|-nano)?(?:-\d{4}-\d{2}-\d{2})?$/.test(id)) return { limit: 400_000, fallback: false };
  if (/^deepseek-(?:flash|v4-(?:pro|flash))$/.test(id)) return { limit: 1_000_000, fallback: false };
  return { limit: 65_536, fallback: true };
}

const tokens = (text: string) => Math.ceil(Math.max(estimateStreamTokens(text), text.length / 3));
function size(message: ModelMessage) {
  if (typeof message.content === 'string') return 5 + tokens(message.content);
  let total = 5;
  for (const item of message.content) {
    if (item.type === 'image' || item.type === 'file') total += 1536;
    else if (item.type === 'text' || item.type === 'reasoning') total += tokens(item.text);
    else if (item.type === 'tool-result' && item.output.type === 'content') {
      for (const part of item.output.value) total += part.type === 'text' ? tokens(part.text) : 1536;
    } else total += tokens(JSON.stringify(item));
  }
  return total;
}

// Keep actual excerpts with their original roles. Never promote old page text or model output to instructions.
function excerpt(message: ModelMessage, length: number): ModelMessage | undefined {
  if (message.role !== 'user' && message.role !== 'assistant') return;
  const text = typeof message.content === 'string' ? message.content :
    message.content.flatMap((part) => part.type === 'text' && !part.providerOptions?.dsquick ? [part.text] : []).join('\n');
  if (!text.trim()) return;
  const head = Math.floor(length * (message.role === 'user' ? .65 : .3));
  const body = text.length <= length ? text : text.slice(0, head) + ' … ' + text.slice(head - length);
  return { role: message.role, content: '〔早期对话摘录〕' + body };
}

export function compactContext(messages: ModelMessage[], window: WindowSize, options: {
  overhead: number; folded?: number; previousTokens?: number;
}) {
  const { limit } = window;
  const trigger = Math.ceil(limit * compressionThreshold);
  const target = Math.floor(limit * .6);
  const systems: ModelMessage[] = [];
  const turns: { messages: ModelMessage[]; cost: number }[] = [];
  let used = options.overhead;
  for (const message of messages) {
    if (message.role === 'system' || !turns.length && message.role !== 'user') {
      systems.push(message);
      used += size(message);
      continue;
    }
    if (message.role === 'user') turns.push({ messages: [], cost: 0 });
    const turn = turns[turns.length - 1];
    turn.messages.push(message);
    turn.cost += size(message);
  }
  let folded = Math.max(0, Math.min(turns.length - 1, options.folded ?? 0));
  for (let i = folded; i < turns.length; i++) used += turns[i].cost;

  // Pin the boundary across tool calls and future requests. Avoid sliding it by a few tokens on every step.
  const allowance = Math.min(2000, Math.floor(limit * .04));
  function summary(count: number, budget: number) {
    const extracts: ModelMessage[][] = [];
    let cost = 0;
    function take(index: number) {
      const original = turns[index].messages;
      const answer = original.slice().reverse().find((message) => message.role === 'assistant');
      const pair = [excerpt(original[0], 220), answer && excerpt(answer, 280)]
        .filter((part): part is ModelMessage => Boolean(part));
      const sizeOfPair = pair.reduce((sum, message) => sum + size(message), 0);
      if (sizeOfPair + cost > budget) return false;
      cost += sizeOfPair;
      extracts[index] = pair;
      return true;
    }
    if (count) take(0);
    for (let i = count - 1; i > 0 && cost < budget; i--) if (!take(i)) break;
    return { messages: extracts.flat(), cost };
  }

  let digest = summary(folded, allowance);
  if (Math.max(used + digest.cost, options.previousTokens ?? 0) >= trigger) {
    const previous = folded;
    while (folded < turns.length - 1 && (folded === previous || used + allowance > target))
      used -= turns[folded++].cost;
    digest = summary(folded, Math.min(allowance, Math.max(0, trigger - used)));
  }
  used += digest.cost;
  if (used >= limit && !window.fallback) throw new Error(contextError);
  if (!folded) return { messages, used, folded };
  return { messages: [...systems, ...digest.messages, ...turns.slice(folded).flatMap((turn) => turn.messages)], used, folded };
}
