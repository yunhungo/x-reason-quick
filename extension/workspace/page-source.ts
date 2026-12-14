/**
 * @created 2026-11-24
 * @description 绑定工作台来源标签页并限制 Agent 只能读取其选区
 * @author yunhungo
 */
import { readPageSelection } from '@/extension/page-selection.js';
import { pageURL } from '@/extension/web-agent/script-contract';

export type PageSource = { id: number; url: string; host: string };

export function samePageSite(first: PageSource | null, second: PageSource | null) {
  return Boolean(first && second && first.id === second.id && new URL(first.url).origin === new URL(second.url).origin);
}

export function getWorkspacePanel(id: string): URL | null {
  try {
    const panel = new URL(window.parent.location.href);
    return panel.href.split('?')[0] === chrome.runtime.getURL('panel.html') &&
      window.frameElement?.getAttribute('data-chat-profile') === id ? panel : null;
  } catch {
    return null;
  }
}

export async function getPageBinding(panel: URL | null): Promise<{ tabId?: number; source: PageSource | null }> {
  const current = await chrome.tabs.getCurrent();
  let tabId = current?.openerTabId;
  if (panel) {
    const configured = Number(panel.searchParams.get('source'));
    if (!Number.isSafeInteger(configured) || configured <= 0 ||
        (current?.id !== undefined && current.id !== configured)) return { source: null };
    tabId = configured;
  }
  return { tabId, source: tabId === undefined ? null : await readPageSource(tabId) };
}

export function pageSourceFromTab(tab: chrome.tabs.Tab | null): PageSource | null {
  const url = pageURL(tab?.url ?? '');
  return tab?.id !== undefined && url ? { id: tab.id, url: url.href, host: url.hostname } : null;
}

export async function readPageSource(tabId: number): Promise<PageSource | null> {
  return pageSourceFromTab(await chrome.tabs.get(tabId).catch(() => null));
}

export async function readSelection(source: PageSource | null) {
  if (!source) return { error: '请先在目标网页打开 ReasonQuick 工作台。' };
  const tab = await chrome.tabs.get(source.id).catch(() => null);
  if (tab?.url !== source.url)
    return { error: '来源网页已变化或无法读取，请从该网页重新打开工作台。' };
  const results = await chrome.scripting.executeScript({
    target: { tabId: source.id },
    func: readPageSelection,
    args: [source.url, 12000],
  }).catch(() => []);
  const text = results[0]?.result;
  if (results.length === 0) return { error: '无法读取选区。请确认网页权限并将选区缩小到 12000 字符以内。' };
  if (typeof text !== 'string' || !text.trim()) return { error: '请先在来源网页选中文字。' };
  return { text };
}
