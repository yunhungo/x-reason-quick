/**
 * @created 2026-12-14
 * @description 按聊天入口和模型记住用户明确选择的输入选项，独立于对话快照和站点授权
 * @author yunhungo
 */
import { useCallback, useState } from 'react';
import { z } from 'zod';
import { thinkingLevelSchema } from './config';
import type { Connection, ThinkingLevel } from './config';

const memory = new Map<string, string>();
const toggle = z.enum(['true', 'false']).transform((value) => value === 'true');

export function composerKeys(profile: string, { provider, model }: Connection) {
  const suffix = `${profile}:${provider}:${model}`;
  return {
    agent: `dsquick:agentEnabled:${profile}`,
    search: `dsquick:webSearch:${profile}`,
    effort: `dsquick:effort:${suffix}`,
    lastEffort: `dsquick:thinking:${suffix}`,
  };
}

export function readChoice(key: string) {
  if (memory.has(key)) return memory.get(key);
  try { return localStorage.getItem(key); } catch { return undefined; }
}

export function rememberChoice(key: string, value: boolean | ThinkingLevel) {
  const raw = String(value);
  try {
    localStorage.setItem(key, raw);
    memory.delete(key);
  } catch {
    memory.set(key, raw);
  }
}

function useChoice<T extends boolean | ThinkingLevel>(key: string, schema: z.ZodType<T>, fallback: T) {
  const load = () => ({ key, value: schema.safeParse(readChoice(key)).data ?? fallback });
  const [choice, setChoice] = useState(load);
  if (choice.key !== key) setChoice(load());
  const choose = useCallback((value: T) => {
    rememberChoice(key, value);
    setChoice({ key, value });
  }, [key]);
  return [choice.value, choose] as const;
}

export function useComposerPreferences(profile: string, connection: Connection, entry?: {
  connection: Connection; effort: ThinkingLevel; webSearch: boolean;
}) {
  const keys = composerKeys(profile, connection);
  const sameModel = entry?.connection.provider === connection.provider && entry.connection.model === connection.model;
  const [effort, setEffort] = useChoice(keys.effort, thinkingLevelSchema, sameModel ? entry.effort : 'off');
  const [search, setSearch] = useChoice(keys.search, toggle, entry?.webSearch ?? true);
  const [agent, setAgent] = useChoice(keys.agent, toggle, false);
  return { effort, setEffort, search, setSearch, agent, setAgent };
}
