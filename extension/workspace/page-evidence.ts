/**
 * @created 2026-12-13
 * @description 为当轮模型请求生成有预算的网页证据，保留原始工具消息用于界面和审批
 * @author yunhungo
 */
import type { JSONValue, ModelMessage, ToolResultPart } from 'ai';
import { estimateStreamTokens } from './stream-speed';

type PageObject = { [key: string]: JSONValue | undefined };
type Output = ToolResultPart['output'];
type Baseline = { id: number; header: string; targets: string; rows: string[] };
const cost = (json: string) => Math.max(estimateStreamTokens(json), json.length / 3);

function observation(raw: PageObject, id: number, snapshotLimit: number, base?: Baseline) {
  const { scope: _scope, elements, goalMet, ...header } = raw;
  const status = typeof goalMet === 'boolean' ? { goalMet } : {};
  const visible: JSONValue[] = [];
  const rows: string[] = [];
  if (typeof header.url === 'string' && header.url.length > 512) {
    header.url = header.url.slice(0, 512);
    header.truncated = true;
  }
  if (typeof header.excerpt === 'string' && cost(JSON.stringify(header)) > snapshotLimit - Math.min(6_000, snapshotLimit / 4)) {
    header.excerpt = header.excerpt.slice(0, Math.min(20_000, Math.floor(snapshotLimit * .6)));
    header.truncated = true;
  }
  let size = cost(JSON.stringify(header));
  for (const item of Array.isArray(elements) ? elements : []) {
    let row = item;
    let serialized = JSON.stringify(row);
    if (!visible.length && size + cost(serialized) > snapshotLimit && item && typeof item === 'object' &&
        !Array.isArray(item) && Array.isArray(item.options)) {
      const { options, ...field } = item;
      const values: JSONValue[] = [];
      let remaining = snapshotLimit - size - cost(JSON.stringify(field));
      for (const option of options) {
        remaining -= cost(JSON.stringify(option));
        if (remaining < 0) break;
        values.push(option);
      }
      row = { ...field, options: values };
      serialized = JSON.stringify(row);
      header.truncated = true;
    }
    size += cost(serialized);
    if (size > snapshotLimit && visible.length) {
      header.truncated = true;
      break;
    }
    rows.push(serialized);
    visible.push(row);
  }
  const targets = JSON.stringify(visible.map((item) => item && typeof item === 'object' && !Array.isArray(item)
    ? item.ref ?? item.selector : null));
  const baseline = { id, header: JSON.stringify(header), targets, rows };
  const full = { snapshot: id, ...header, elements: visible, ...status };
  // Deltas always reference a complete snapshot, never another delta.
  if (base && base.header === baseline.header && targets === base.targets) {
    const changed = rows.flatMap((row, i) => row === base.rows[i] ? [] : [{ at: i + 1, element: visible[i] }]);
    if (!changed.length) return { value: { sameAs: base.id, ...status }, status };
    const patch = { base: base.id, changed, ...status };
    if (JSON.stringify(patch).length < JSON.stringify(full).length) return { value: patch, status };
  }
  return { value: full, baseline, status };
}

// Rebuild deterministically from SDK messages, including after approval. The lookup is local to this turn.
// Evict a whole group only when the next result overflows. Sliding eviction would rewrite every prefix.
export function pageEvidence(messages: ModelMessage[], budget = 60_000) {
  const evidenceLimit = Math.min(60_000, budget);
  const snapshotLimit = Math.min(36_000, evidenceLimit);
  const outputs = new Map<ToolResultPart, Output>();
  const queries = new Map<string, string>();
  const bases = new Map<string, Baseline>();
  const group = new Map<ToolResultPart, Output>();
  // Results may arrive in separate tool messages for one assistant decision.
  // Only a later successful capture can replace the previous batch.
  const screenshots: ToolResultPart[] = [];
  let newStep = false;
  let document: string | undefined;
  let used = 0;
  let id = 0;
  function evict() {
    for (const [previous, summary] of group) outputs.set(previous, summary);
    bases.clear();
    group.clear();
    used = 0;
  }
  for (const message of messages) {
    if (message.role === 'assistant') newStep = true;
    if (message.role === 'assistant' && Array.isArray(message.content)) {
      for (const part of message.content) {
        if (part.type === 'tool-call' && part.toolName === 'inspectPage') queries.set(part.toolCallId, JSON.stringify(part.input));
      }
    }
    if (message.role !== 'tool') continue;
    for (const part of message.content) {
      if (part.type !== 'tool-result') continue;
      const { output, toolName } = part;
      if (toolName === 'capturePageScreenshot' || toolName === 'readPageImages') {
        if (output.type === 'content' && output.value.some((item) => item.type === 'image-data')) {
          if (newStep) {
            for (const previous of screenshots) outputs.set(previous, { type: 'text', value: '旧网页图像已省略。' });
            screenshots.length = 0;
            newStep = false;
          }
          screenshots.push(part);
        }
        continue;
      }
      if (toolName !== 'inspectPage' || output.type !== 'json' || !output.value ||
          typeof output.value !== 'object' || Array.isArray(output.value)) {
        bases.clear();
        continue;
      }
      const raw = output.value;
      if ('result' in raw) {
        const size = cost(JSON.stringify(raw));
        if (size > evidenceLimit) {
          outputs.set(part, { type: 'json', value: { truncated: true, error: '结果超过本轮网页预算，请缩小查询范围。' } });
          continue;
        }
        if (used + size > evidenceLimit) evict();
        group.set(part, { type: 'json', value: { omitted: true, ...(typeof raw.goalMet === 'boolean' && { goalMet: raw.goalMet }) } });
        used += size;
        continue;
      }
      if (!Array.isArray(raw.elements)) {
        bases.clear();
        continue;
      }
      const query = queries.get(part.toolCallId);
      const scope = typeof raw.scope === 'string' && raw.scope ? JSON.stringify([raw.scope, raw.url]) : undefined;
      if (!scope || document !== scope) bases.clear();
      document = scope;
      const key = scope && query ? JSON.stringify([raw.view, query]) : undefined;
      let result = observation(raw, ++id, snapshotLimit, key ? bases.get(key) : undefined);
      let size = cost(JSON.stringify(result.value));
      if (used + size > evidenceLimit) {
        evict();
        if (!result.baseline) {
          result = observation(raw, id, snapshotLimit);
          size = cost(JSON.stringify(result.value));
        }
      }
      if (key && result.baseline) bases.set(key, result.baseline);
      outputs.set(part, { type: 'json', value: result.value });
      group.set(part, { type: 'json', value: { omitted: true, ...result.status } });
      used += size;
    }
  }
  return outputs;
}
