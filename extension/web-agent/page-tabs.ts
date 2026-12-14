/**
 * @created 2026-12-11
 * @description 管理一次网页任务发起的标签页和当前观察目标
 * @author yunhungo
 */
import { z } from 'zod';
import type { PageSource } from '@/extension/workspace/page-source';
import { captureAgentPageTarget, pageChanged } from './page-target';
import type { PageTarget } from './page-target';
import { hostPermission, pageURL } from './script-contract';
import type { TaskTabState } from './browser-task';

const id = z.number().int().positive();
export const pageTabInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }),
  z.object({ action: z.literal('open'), url: z.string().trim().min(1).max(4000) }),
  z.object({ action: z.literal('select'), tabId: id }),
  z.object({ action: z.literal('close'), tabId: id }),
]);
export type PageTabInput = z.infer<typeof pageTabInput>;

export function taskTabURL(source: PageSource, url: string) {
  try {
    const origin = new URL(source.url);
    const destination = pageURL(new URL(url, origin).href);
    return destination?.origin === origin.origin ? destination : null;
  } catch {
    return null;
  }
}

export function createPageTabs(source: PageSource, previous?: TaskTabState, onChange?: (state: TaskTabState) => Promise<void>) {
  const owned = new Set([source.id, ...previous?.owned ?? []]);
  let selected = previous && owned.has(previous.selected) ? previous.selected : source.id;
  const publish = () => onChange?.({ owned: [...owned], selected });
  async function liveTab(tabId: number) {
    if (!owned.has(tabId)) return null;
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab?.url || !taskTabURL(source, tab.url) || tabId !== source.id && tab.openerTabId !== source.id) return null;
    return tab;
  }
  async function target(tabId = selected): Promise<PageTarget | null> {
    const tab = await liveTab(tabId);
    if (!tab?.url) return null;
    return captureAgentPageTarget({ id: tabId, url: tab.url, host: source.host }).catch(() => null);
  }
  async function command(input: PageTabInput, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (input.action === 'list') {
      const tabs = await Promise.all([...owned].map(async (id) => {
        const tab = await liveTab(id);
        const page = tab?.url && taskTabURL(source, tab.url);
        return page ? [{ tabId: id, selected: id === selected, title: tab?.title?.slice(0, 100), page: page.origin + page.pathname }] : [];
      }));
      return { active: selected, tabs: tabs.flat() };
    }
    if (input.action === 'select') {
      const document = await target(input.tabId);
      if (!document) return { error: '无法读取该任务标签页。' };
      selected = input.tabId;
      await publish();
      return { active: selected, document };
    }
    if (input.action === 'close') {
      if (input.tabId === source.id || !await liveTab(input.tabId)) return { error: '只能关闭本任务打开的标签页。' };
      await chrome.tabs.remove(input.tabId).catch(() => {});
      if (await chrome.tabs.get(input.tabId).catch(() => null)) return { error: '标签页未关闭。' };
      owned.delete(input.tabId);
      if (selected === input.tabId) selected = source.id;
      await publish();
      return { active: selected, document: await target() };
    }
    const url = taskTabURL(source, input.url);
    if (!url) return { error: '只能在当前任务的站点打开网页。' };
    if (!await chrome.permissions.contains({ origins: [hostPermission(url)] })) return { error: '打开任务标签页需要本站访问权限。' };
    const root = await chrome.tabs.get(source.id).catch(() => null);
    if (!root?.url || !taskTabURL(source, root.url)) return { error: pageChanged };
    if (owned.size >= 10) return { error: '请先关闭一个任务标签页。' };
    signal?.throwIfAborted();
    const tab = await chrome.tabs.create({ url: url.href, openerTabId: source.id, windowId: root.windowId, active: false });
    if (tab.id === undefined) return { error: '没有获得新标签页。' };
    owned.add(tab.id);
    await publish();
    const deadline = Date.now() + 3300;
    while (Date.now() < deadline) {
      signal?.throwIfAborted();
      const document = await target(tab.id);
      if (document) {
        selected = tab.id;
        await publish();
        return { active: selected, document };
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 100));
    }
    return { opened: tab.id, active: selected, error: '标签页已打开，尚未能读取。' };
  }
  return { target, command };
}
