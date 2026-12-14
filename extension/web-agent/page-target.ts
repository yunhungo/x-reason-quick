/**
 * @created 2026-12-10
 * @description 将网页能力绑定到 Chrome 标签页内的具体主文档
 * @author yunhungo
 */
import type { PageSource } from '@/extension/workspace/page-source';
import { pageURL } from './script-contract';

export type PageTarget = { tabId: number; documentId: string; url: string };

export const pageChanged = '来源网页已切换或无法访问，请回到目标网页重新打开 ReasonQuick。';

export async function capturePageTarget(source: PageSource): Promise<PageTarget> {
  if (!pageURL(source.url)) throw new Error(pageChanged);
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId: source.id, frameIds: [0] },
    func: () => location.href,
  }).catch(() => []);
  if (!frame?.documentId || frame.result !== source.url) throw new Error(pageChanged);
  return { tabId: source.id, documentId: frame.documentId, url: source.url };
}

export async function captureAgentPageTarget(source: PageSource): Promise<PageTarget> {
  const original = pageURL(source.url);
  const tab = await chrome.tabs.get(source.id).catch(() => null);
  const live = tab?.url && pageURL(tab.url);
  if (!original || !live || live.origin !== original.origin) throw new Error(pageChanged);
  return capturePageTarget({ ...source, url: live.href });
}

export function injectionTarget(page: PageTarget): chrome.scripting.InjectionTarget {
  return { tabId: page.tabId, documentIds: [page.documentId] };
}

export async function withinPageTime<T>(request: Promise<T>, ms: number, signal?: AbortSignal): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: (() => void) | undefined;
  const waiting = new Promise<undefined>((resolve) => {
    stop = () => resolve(undefined);
    timer = setTimeout(stop, ms);
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop();
  });
  try {
    return await Promise.race([request.catch(() => undefined), waiting]);
  } finally {
    clearTimeout(timer);
    if (stop) signal?.removeEventListener('abort', stop);
  }
}
