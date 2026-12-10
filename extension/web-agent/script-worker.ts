/**
 * @created 2026-12-10
 * @description 串行维护本机脚本库并同步当前网页与获准自动运行的页面
 * @author yunhungo
 */
import { hostPermission, matchesPage, pageURL, savedScriptSchema, scriptLimit, scriptStorageKey } from './script-contract';
import type { SavedScript } from './script-contract';
import { parsePageScript } from './script-parser';
import { injectionTarget, pageChanged } from './page-target';
import type { PageTarget } from './page-target';
import { updatePageEffects } from './page-effects';
import type { PageEffect } from './page-effects';
import { scriptMessageSchema, scriptMessageType } from './script-protocol';
import type { ScriptCommand, ScriptReply, ScriptState } from './script-protocol';

let queue = Promise.resolve();
function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const next = queue.then(operation);
  queue = next.then(() => {}, () => {});
  return next;
}

async function scriptsFromStorage() {
  const { [scriptStorageKey]: values } = await chrome.storage.local.get(scriptStorageKey);
  if (!Array.isArray(values)) return [];
  return values.slice(0, scriptLimit).flatMap((value: unknown) => {
    const saved = savedScriptSchema.safeParse(value);
    return saved.success ? [saved.data] : [];
  });
}

function compiled<T extends Omit<SavedScript, 'autoRun'>>(script: T) {
  return { ...script, rules: parsePageScript(script.code) };
}

async function inject(target: chrome.scripting.InjectionTarget, url: string, effect: PageEffect) {
  const [frame] = await chrome.scripting.executeScript({
    target, world: 'ISOLATED', func: updatePageEffects, args: [url, effect],
  }).catch(() => []);
  if (!frame?.result) throw new Error(pageChanged);
  if ('error' in frame.result) throw new Error(frame.result.error);
  return frame.result.running;
}

function autoEffects(scripts: SavedScript[], url: URL): PageEffect {
  return { kind: 'sync', scripts: scripts.flatMap((script) => {
    if (!script.autoRun || !matchesPage(script, url)) return [];
    try { return [compiled(script)]; } catch { return []; }
  }) };
}

async function syncOpenTabs(source: PageTarget, url: URL, scripts: SavedScript[], id: string) {
  const origin = hostPermission(url);
  const [tabs, permitted] = await Promise.all([chrome.tabs.query({ url: origin }), chrome.permissions.contains({ origins: [origin] })]);
  const current = { id: source.tabId, url: source.url };
  const unique = new Map([...tabs, current].filter((tab) => tab.id !== undefined).map((tab) => [tab.id, tab]));
  await Promise.allSettled([...unique.values()].map(async (tab) => {
    if (tab.id === undefined || !tab.url) return;
    const page = pageURL(tab.url);
    if (!page || page.origin !== url.origin) return;
    const target = tab.id === source.tabId ? injectionTarget(source) : { tabId: tab.id, frameIds: [0] };
    await inject(target, tab.url, { kind: 'remove', id });
    if (permitted) await inject(target, tab.url, autoEffects(scripts, page));
  }));
}

async function manage(target: PageTarget, command: ScriptCommand): Promise<ScriptState> {
  const url = pageURL(target.url);
  if (!url) throw new Error(pageChanged);
  const injection = injectionTarget(target);
  let running = await inject(injection, target.url, { kind: 'status' });
  let scripts = await scriptsFromStorage();
  const existing = 'id' in command ? scripts.find((script) => script.id === command.id && matchesPage(script, url)) : undefined;
  if (command.kind === 'save' || command.kind === 'preview') {
    const { script } = command;
    const previous = scripts.find(({ id }) => id === script.id);
    if (!matchesPage(script, url) || previous && !matchesPage(previous, url)) throw new Error('此脚本不适用于当前页面。');
    if (command.kind === 'preview') {
      running = await inject(injection, target.url, { kind: 'run', script: compiled(script) });
    } else {
      await inject(injection, target.url, { kind: 'validate', script: compiled(script) });
      if (!previous && scripts.length >= scriptLimit) throw new Error('脚本库已满，请删除一个脚本。');
      const saved = { ...script, autoRun: previous?.autoRun ?? false };
      scripts = previous ? scripts.map((row) => row.id === saved.id ? saved : row) : [saved, ...scripts];
      await chrome.storage.local.set({ [scriptStorageKey]: scripts });
      if (previous || running.some(({ id }) => id === script.id)) await syncOpenTabs(target, url, scripts, script.id);
      running = await inject(injection, target.url, { kind: 'status' });
    }
  } else if (command.kind === 'run') {
    if (!existing) throw new Error('找不到适用于当前页面的脚本。');
    running = await inject(injection, target.url, { kind: 'run', script: compiled(existing) });
  } else if (command.kind === 'pause') {
    running = await inject(injection, target.url, { kind: 'pause', id: command.id });
  } else if (command.kind === 'delete' || command.kind === 'auto') {
    if (!existing) throw new Error('找不到适用于当前页面的脚本。');
    if (command.kind === 'auto' && command.enabled &&
        !await chrome.permissions.contains({ origins: [hostPermission(url)] })) throw new Error('自动运行需要此网站的访问权限。');
    scripts = command.kind === 'delete' ? scripts.filter(({ id }) => id !== existing.id)
      : scripts.map((row) => row.id === existing.id ? { ...row, autoRun: command.enabled } : row);
    await chrome.storage.local.set({ [scriptStorageKey]: scripts });
    await syncOpenTabs(target, url, scripts, existing.id);
    running = await inject(injection, target.url, { kind: 'status' });
  }
  return { scripts: scripts.filter((script) => matchesPage(script, url)), running };
}

function errorReply(error: unknown): ScriptReply {
  return { ok: false, error: error instanceof Error ? error.message : '网页脚本操作失败。' };
}

chrome.runtime.onMessage.addListener((message: unknown, sender, reply: (result: ScriptReply) => void) => {
  if (!message || typeof message !== 'object' || Reflect.get(message, 'type') !== scriptMessageType) return;
  const parsed = scriptMessageSchema.safeParse(message);
  if (!parsed.success || sender.id !== chrome.runtime.id ||
      sender.url?.split('?')[0] !== chrome.runtime.getURL('workspace.html') ||
      (sender.tab && sender.tab.id !== parsed.data.target.tabId && sender.tab.openerTabId !== parsed.data.target.tabId)) {
    reply({ ok: false, error: '无效的网页脚本请求。' });
    return;
  }
  const { target, command } = parsed.data;
  void serialize(() => manage(target, command)).then((state) => reply({ ok: true, state }), (error: unknown) => reply(errorReply(error)));
  return true;
});

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if ((!change.url && change.status !== 'complete') || !tab.url) return;
  const url = pageURL(tab.url);
  if (!url) return;
  void serialize(async () => {
    const scripts = await scriptsFromStorage();
    if (!scripts.some((script) => script.autoRun && script.origin === url.origin)) return;
    if (!await chrome.permissions.contains({ origins: [hostPermission(url)] })) return;
    await inject({ tabId, frameIds: [0] }, url.href, autoEffects(scripts, url));
  }).catch(() => { /* A navigation or permission change may invalidate this event. */ });
});
