/**
 * @created 2026-12-10
 * @description 在工作台中跟踪绑定标签页的网页导航和关闭
 * @author yunhungo
 */
import { useEffect, useState } from 'react';
import { isSourceTabAccess } from '@/extension/source-tab-access.js';
import { pageSourceFromTab, readPageSource } from './page-source';
import type { PageSource } from './page-source';

export function usePageSource(tabId: number | undefined, initial: PageSource | null) {
  const [source, setSource] = useState(initial);
  useEffect(() => {
    if (tabId === undefined) return;
    const sourceTabId = tabId;
    let generation = 0;
    function apply(page: PageSource | null, documentChanged = false) {
      setSource((previous) => previous?.url === page?.url && !documentChanged ? previous : page);
    }
    function refresh() {
      const current = ++generation;
      void readPageSource(sourceTabId).then((page) => {
        if (current === generation) apply(page);
      });
    }
    function updated(id: number, change: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) {
      if (id !== sourceTabId || (!change.url && !change.status)) return;
      ++generation;
      apply(pageSourceFromTab(tab), change.status === 'complete');
    }
    function removed(id: number) {
      if (id !== sourceTabId) return;
      ++generation;
      apply(null);
    }
    function accessChanged(message: unknown, sender: chrome.runtime.MessageSender) {
      if (isSourceTabAccess(message, sender, sourceTabId)) refresh();
    }
    chrome.tabs.onUpdated.addListener(updated);
    chrome.tabs.onRemoved.addListener(removed);
    chrome.runtime.onMessage.addListener(accessChanged);
    chrome.permissions.onAdded.addListener(refresh);
    chrome.permissions.onRemoved.addListener(refresh);
    refresh();
    return () => {
      ++generation;
      chrome.tabs.onUpdated.removeListener(updated);
      chrome.tabs.onRemoved.removeListener(removed);
      chrome.runtime.onMessage.removeListener(accessChanged);
      chrome.permissions.onAdded.removeListener(refresh);
      chrome.permissions.onRemoved.removeListener(refresh);
    };
  }, [tabId]);
  return source;
}
