/**
 * @created 2026-12-16
 * @description 让同一任务内独立的网页读取并行执行，按调用顺序隔离页面变更
 * @author yunhungo
 */
import type { ToolSet } from 'ai';

const observations = new Set(['inspectPage', 'readPageImages', 'listPageScripts', 'readPageScript']);

// The SDK dispatches tools independently, including approved calls on resume.
// A screenshot temporarily hides the panel and therefore needs exclusive access.
export function schedulePageTools<T extends ToolSet>(tools: T): T {
  let exclusive = Promise.resolve();
  const readers = new Set<Promise<void>>();
  for (const [name, definition] of Object.entries(tools)) {
    const execute = definition.execute;
    if (!execute) continue;
    definition.execute = (input, options) => {
      const shared = observations.has(name) || (name === 'managePageTabs' && input?.action === 'list');
      const ready = shared ? exclusive : Promise.all([exclusive, ...readers]);
      const result = ready.then(() => {
        options.abortSignal?.throwIfAborted();
        return execute(input, options);
      });
      const settled = result.then(() => {}, () => {});
      if (shared) {
        readers.add(settled);
        void settled.then(() => readers.delete(settled));
      } else {
        exclusive = settled;
        readers.clear();
      }
      return result;
    };
  }
  return tools;
}
