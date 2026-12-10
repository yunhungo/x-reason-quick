/**
 * @created 2026-12-10
 * @description 在工作台中跟踪绑定标签页的网页导航和关闭
 * @author yunhungo
 */
import { useEffect, useState } from 'react';
import { pageURL } from '@/extension/web-agent/script-contract';
import type { PageSource } from './page-source';

export function usePageSource(initial: PageSource | null) {
  const [source, setSource] = useState(initial);
  const tabId = initial?.id;
  useEffect(() => {
    if (tabId === undefined) return;
    function updated(id: number, change: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) {
      if (id !== tabId || (!change.url && !change.status)) return;
      const url = pageURL(tab.url ?? '');
      setSource((previous) => previous?.url === url?.href && change.status !== 'loading' ? previous
        : url ? { id, url: url.href, host: url.hostname } : null);
    }
    function removed(id: number) {
      if (id === tabId) setSource(null);
    }
    chrome.tabs.onUpdated.addListener(updated);
    chrome.tabs.onRemoved.addListener(removed);
    return () => {
      chrome.tabs.onUpdated.removeListener(updated);
      chrome.tabs.onRemoved.removeListener(removed);
    };
  }, [tabId]);
  return source;
}
