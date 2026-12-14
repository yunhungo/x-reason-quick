/**
 * @created 2026-12-15
 * @description 记录联网步骤首次出现的位置，按原顺序合并到本轮可见内容中
 * @author yunhungo
 */
import type { ThreadMessageLike } from '@assistant-ui/react';
import { pageToolNames } from '@/extension/web-agent/page-capabilities';
import type { WorkspaceMessage } from './agent';
import { browserTracePart } from './browser-trace';
import type { BrowserTrace } from './browser-trace';
import type { SearchActivityStep } from './search-activity';

export const searchTracePart = 'dsquick-search-steps';
type Content = Exclude<ThreadMessageLike['content'], string>;
const browserTools = new Set<string>(['readPage', ...pageToolNames]);

// Sources, hidden SDK events and empty blocks have no width. Track the last
// browser tool at a boundary so two searches can flank it without any text.
export function createSearchCursor(previous?: WorkspaceMessage) {
  let offset = 0;
  let afterTool: string | undefined;
  let leading = 0;
  let started = false;
  function tool(name: string, id: string) {
    if (browserTools.has(name)) afterTool = id.slice(0, 160);
  }
  if (previous) {
    for (const part of previous.parts) {
      if ((part.type === 'text' || part.type === 'reasoning') && part.text.trim()) {
        offset += part.text.length;
        afterTool = undefined;
      } else if ('toolCallId' in part) tool(part.type.slice(5), part.toolCallId);
    }
  }
  return {
    locate: () => ({ offset, ...(afterTool && { afterTool }) }),
    tool,
    start() { leading = 0; started = false; },
    delta(text: string) {
      if (!text) return;
      if (!started && !text.trim()) { leading += text.length; return; }
      started = true;
      offset += leading + text.length;
      leading = 0;
      afterTool = undefined;
    },
  };
}

type Group = readonly SearchActivityStep[];
const grouped = new WeakMap<Group, Group[]>();

// Retain group references across answer deltas so collapsed sources don't re-render.
function groupsFor(steps: Group) {
  const cached = grouped.get(steps);
  if (cached) return cached;
  const groups: SearchActivityStep[][] = [];
  for (const step of steps) {
    const last = groups.at(-1);
    const anchor = last?.[0].anchor;
    if (last && anchor?.offset === step.anchor?.offset && anchor?.afterTool === step.anchor?.afterTool) last.push(step);
    else groups.push([step]);
  }
  grouped.set(steps, groups);
  return groups;
}

export function insertSearchSteps(content: Content, steps?: Group): Content {
  if (!steps?.length) return content;
  const groups = groupsFor(steps);
  const result: Content[number][] = [];
  let index = 0;
  let offset = 0;
  const anchor = () => groups[index]?.[0].anchor;
  function appendGroup() {
    const group = groups[index++];
    result.push({ type: 'data', name: searchTracePart, id: group[0].id, data: group });
  }
  function boundary(afterTool?: string) {
    while (anchor()?.offset === offset && anchor()?.afterTool === afterTool) appendGroup();
  }
  boundary();
  for (const part of content) {
    if (part.type === 'data' && part.name === browserTracePart) {
      const items = part.data as BrowserTrace;
      let start = 0;
      for (const [i, item] of items.entries()) {
        if (anchor()?.afterTool !== item.id || anchor()?.offset !== offset) continue;
        result.push({ ...part, id: items[start].id, data: items.slice(start, i + 1) });
        boundary(item.id);
        start = i + 1;
      }
      if (start < items.length) result.push(start ? { ...part, id: items[start].id, data: items.slice(start) } : part);
      continue;
    }
    if (part.type !== 'reasoning' && part.type !== 'text') { result.push(part); continue; }

    // Old records have no timing. Keep their single summary next to the answer.
    // A cancelled tool may also have disappeared from the saved transcript.
    while (index < groups.length && (anchor()?.offset ?? Infinity) <= offset) appendGroup();
    if (part.type === 'text') {
      while (index < groups.length && !anchor()) appendGroup();
      // Keep Markdown, code fences and citation offsets intact within a text part.
      result.push(part);
    } else {
      // Some providers continue the very same reasoning block after a search.
      let start = 0;
      while ((anchor()?.offset ?? Infinity) < offset + part.text.length) {
        const end = (anchor()?.offset ?? offset) - offset;
        const text = part.text.slice(start, end);
        if (text.trim()) result.push({ ...part, text });
        appendGroup();
        start = end;
      }
      const text = part.text.slice(start);
      if (text.trim()) result.push(start ? { ...part, text } : part);
    }
    offset += part.text.length;
    while ((anchor()?.offset ?? Infinity) < offset) appendGroup();
    boundary();
  }
  while (index < groups.length) appendGroup();
  return result;
}
