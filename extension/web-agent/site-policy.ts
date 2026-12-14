/**
 * @created 2026-12-11
 * @description 按站点保存网页 Agent 的访问和操作规则
 * @author yunhungo
 */
import { z } from 'zod';

export const sitePolicyKey = 'dsquick:webAgentSites:v1';
const modes = z.enum(['ask', 'auto', 'read', 'block']);
export type SiteMode = z.infer<typeof modes>;
export type AgentMode = Exclude<SiteMode, 'block'>;

export const siteModeLabels: Record<SiteMode, string> = {
  ask: '询问',
  auto: '自动',
  read: '只读',
  block: '停用',
};

const policy = z.record(z.string(), modes);

export function modeAt(value: unknown, origin: string): SiteMode {
  return modes.safeParse((value as Record<string, unknown> | null | undefined)?.[origin]).data ?? 'ask';
}

export async function readSiteMode(address: string): Promise<SiteMode> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return 'ask';
  const origin = new URL(address).origin;
  const data = await chrome.storage.local.get(sitePolicyKey);
  return modeAt(data[sitePolicyKey], origin);
}

export async function setSiteMode(origin: string, mode: SiteMode) {
  const url = new URL(origin);
  if (url.origin !== origin || !/^https?:$/.test(url.protocol)) throw new Error('无效的网站。');
  await navigator.locks.request(sitePolicyKey, async () => {
    const value = (await chrome.storage.local.get(sitePolicyKey))[sitePolicyKey];
    const current = policy.safeParse(value).data ?? {};
    if (mode === 'ask') delete current[origin];
    else current[origin] = modes.parse(mode);
    await chrome.storage.local.set({ [sitePolicyKey]: current });
  });
}

type PageAction = 'navigate' | 'fill' | 'open-tab' | 'preview-style' | 'save-style' |
  'click' | 'submit' | 'upload' | 'dialog' | 'close-tab';

export function pagePermission(mode: SiteMode, action: PageAction) {
  if (!canChangePage(mode)) return 'deny';
  if (mode === 'auto' && (action === 'navigate' || action === 'fill' || action === 'open-tab' || action === 'preview-style')) {
    return 'allow';
  }
  return 'confirm';
}

export function canChangePage(mode: SiteMode) {
  return mode === 'ask' || mode === 'auto';
}
