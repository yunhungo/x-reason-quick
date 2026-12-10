/**
 * @created 2026-12-10
 * @description 将网页能力绑定到 Chrome 标签页内的具体主文档
 * @author yunhungo
 */
import type { PageSource } from '@/extension/workspace/page-source';
import { pageURL } from './script-contract';

export type PageTarget = { tabId: number; documentId: string; url: string };

export const pageChanged = '来源网页已切换或无法访问，请回到目标网页重新打开 DSQuick。';

export async function capturePageTarget(source: PageSource): Promise<PageTarget> {
  if (!pageURL(source.url)) throw new Error(pageChanged);
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId: source.id, frameIds: [0] },
    func: () => location.href,
  }).catch(() => []);
  if (!frame?.documentId || frame.result !== source.url) throw new Error(pageChanged);
  return { tabId: source.id, documentId: frame.documentId, url: source.url };
}

export function injectionTarget(page: PageTarget): chrome.scripting.InjectionTarget {
  return { tabId: page.tabId, documentIds: [page.documentId] };
}
