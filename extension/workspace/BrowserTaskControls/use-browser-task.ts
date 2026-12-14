/**
 * @created 2026-12-11
 * @description 从扩展存储同步网页任务和站点规则
 * @author yunhungo
 */
import { useEffect, useState } from 'react';
import { browserTaskKey, parseBrowserTask, readBrowserTask } from '@/extension/web-agent/browser-task';
import type { BrowserCheckpoint } from '@/extension/web-agent/browser-task';
import { modeAt, readSiteMode, sitePolicyKey } from '@/extension/web-agent/site-policy';
import type { SiteMode } from '@/extension/web-agent/site-policy';
import type { PageSource } from '@/extension/workspace/page-source';

export function useBrowserTask(profileId: string, conversationId: string, source: PageSource | null) {
  const [loaded, setLoaded] = useState<{ key: string; origin: string; mode: SiteMode; task?: BrowserCheckpoint }>();
  const origin = source && new URL(source.url).origin;
  const tabId = source?.id;
  const key = tabId !== undefined ? browserTaskKey(profileId, tabId) : null;
  useEffect(() => {
    if (!origin || tabId === undefined || !key) return;
    const taskKey = key;
    const site = { id: tabId, url: origin, host: new URL(origin).hostname };
    let valid = true, version = 0;
    let ready = false;
    async function update() {
      const request = ++version;
      const [mode, task] = await Promise.all([
        readSiteMode(site.url).catch(() => 'ask' as const),
        readBrowserTask(profileId, site),
      ]);
      if (valid && request === version) {
        ready = true;
        setLoaded({ key: taskKey, origin: site.url, mode, task });
      }
    }
    function changed(changes: Record<string, chrome.storage.StorageChange>, area: string) {
      const rule = area === 'local' && changes[sitePolicyKey];
      const progress = area === 'session' && changes[taskKey];
      if (!rule && !progress) return;
      if (!ready) { void update(); return; }
      const patch = rule ? { mode: modeAt(rule.newValue, site.url) }
        : { task: parseBrowserTask(changes[taskKey].newValue, site.url) };
      setLoaded((current) => current?.key === taskKey && current.origin === site.url ? { ...current, ...patch } : current);
    }
    void update();
    chrome.storage.onChanged.addListener(changed);
    return () => {
      valid = false;
      chrome.storage.onChanged.removeListener(changed);
    };
  }, [key, origin, profileId, tabId]);
  const current = loaded?.key === key && loaded.origin === origin ? loaded : undefined;
  const task = current?.task?.conversationId === conversationId && current.task.origin === origin ? current.task : undefined;
  return { mode: current?.mode ?? 'ask' as const, task };
}
