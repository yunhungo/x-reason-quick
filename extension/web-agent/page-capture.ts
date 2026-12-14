/**
 * @created 2026-12-11
 * @description 截取活动来源标签页并在本机裁剪可见区域
 * @author yunhungo
 */
import { injectionTarget, pageChanged, withinPageTime } from './page-target';
import type { PageTarget } from './page-target';
import type { PageImages } from './page-images';
import { isSourceTabAccess } from '@/extension/source-tab-access.js';

type Viewport = { width: number; height: number; scrollX: number; scrollY: number };
type Bounds = { x: number; y: number; width: number; height: number };
type Snapshot = { viewport: Viewport; bounds: Bounds };
type Region = { ref?: string; selector?: string };
export type ScreenshotAccessPrompt = { skip: () => void };
export type ShowScreenshotAccess = (prompt: ScreenshotAccessPrompt | null) => void;
type CaptureResult = { image: string; detail: string } | { error: string; needsAccess?: true };
const screenshotPermission = '请在来源网页点击浏览器工具栏上的 ReasonQuick 图标，授予当前页截图权限。';

function prepareCapture(url: string, captureId: string, { ref, selector }: Region): Snapshot | { error: string } {
  if (location.href !== url) return { error: '来源网页已变化。' };
  const world = globalThis as typeof globalThis & { dsquickCaptures?: Map<string, CSSStyleSheet>; dsquickPageImages?: PageImages };
  const viewport = { width: innerWidth, height: innerHeight, scrollX, scrollY };
  let bounds: Bounds = { x: 0, y: 0, width: innerWidth, height: innerHeight };
  if (ref || selector) {
    try {
      const image = ref ? world.dsquickPageImages?.get(ref) : undefined;
      const matches = selector ? document.querySelectorAll(selector) : undefined;
      const node = ref ? image?.element.deref() : matches?.length === 1 ? matches.item(0) : null;
      if (ref && (image?.url !== url || !node?.isConnected || node.closest('[aria-hidden="true"],[contenteditable]') ||
          !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))) {
        return { error: '配图已变化，请用 view=images 重新定位。' };
      }
      if (!node || node.closest('[data-dsquick], [hidden], [inert]')) {
        return { error: '请选择一个可见元素进行截图。' };
      }
      const rect = node.getBoundingClientRect();
      const x = Math.max(0, rect.left), y = Math.max(0, rect.top);
      bounds = { x, y, width: Math.min(innerWidth, rect.right) - x, height: Math.min(innerHeight, rect.bottom) - y };
      if (bounds.width <= 0 || bounds.height <= 0 || getComputedStyle(node).visibility !== 'visible') {
        return { error: '该元素目前不在可见区域。' };
      }
    } catch {
      return { error: 'CSS 选择器无效。' };
    }
  }
  const captures = world.dsquickCaptures ??= new Map();
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(':root > [data-dsquick] { visibility: hidden !important; }');
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  captures.set(captureId, sheet);
  // Restore even if the chat surface closes before the reply arrives.
  setTimeout(() => {
    if (!captures.delete(captureId)) return;
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((active) => active !== sheet);
  }, 4000);
  return { viewport, bounds };
}

function finishCapture(url: string, captureId: string) {
  const world = globalThis as typeof globalThis & { dsquickCaptures?: Map<string, CSSStyleSheet> };
  const sheet = world.dsquickCaptures?.get(captureId);
  if (!sheet) return null;
  world.dsquickCaptures?.delete(captureId);
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((active) => active !== sheet);
  return location.href === url ? { width: innerWidth, height: innerHeight, scrollX, scrollY } : null;
}

async function crop(image: string, { viewport, bounds }: Snapshot) {
  const bitmap = await createImageBitmap(await (await fetch(image)).blob());
  try {
    const width = bounds.width * bitmap.width / viewport.width;
    const height = bounds.height * bitmap.height / viewport.height;
    const scale = Math.min(1, 1280 / Math.max(width, height));
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法裁剪网页截图。');
    context.drawImage(bitmap, bounds.x * bitmap.width / viewport.width, bounds.y * bitmap.height / viewport.height,
      width, height, 0, 0, canvas.width, canvas.height);
    const file = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.84 });
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('无法读取网页截图。'));
      reader.onerror = () => reject(new Error('无法读取网页截图。'));
      reader.readAsDataURL(file);
    });
  } finally {
    bitmap.close();
  }
}

async function captureOnce(target: PageTarget, region: Region, signal?: AbortSignal): Promise<CaptureResult> {
  const tab = await chrome.tabs.get(target.tabId).catch(() => null);
  if (!tab?.active || tab.url !== target.url) return { error: '请先回到来源标签页再截图。' };
  const id = crypto.randomUUID();
  const injection = injectionTarget(target);
  let changedTab = false;
  const changed = (event: { windowId: number; tabId: number }) => {
    if (event.windowId === tab.windowId && event.tabId !== target.tabId) changedTab = true;
  };
  chrome.tabs.onActivated.addListener(changed);
  let snapshot: Snapshot | undefined;
  let viewport: Viewport | null = null;
  let image: string;
  try {
    const [frame] = await withinPageTime(chrome.scripting.executeScript({
      target: injection, world: 'ISOLATED', func: prepareCapture,
      args: [target.url, id, region],
    }), 1100, signal) ?? [];
    signal?.throwIfAborted();
    if (!frame?.result) return { error: pageChanged };
    if ('error' in frame.result) return frame.result;
    snapshot = frame.result;
    // Let Chrome paint after hiding the extension panel.
    await new Promise<void>((resolve) => setTimeout(resolve, 45));
    signal?.throwIfAborted();
    const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    if (changedTab || active?.id !== target.tabId || active.url !== target.url) return { error: '截图时网页已切换。' };
    image = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch (error) {
    signal?.throwIfAborted();
    const detail = error instanceof Error ? error.message : '';
    if (/activeTab|<all_urls>/.test(detail)) return { error: screenshotPermission, needsAccess: true };
    return { error: /MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND/.test(detail)
      ? '截图过于频繁，请稍后重试。' : 'Chrome 未能截取当前页面。' };
  } finally {
    const [frame] = await withinPageTime(chrome.scripting.executeScript({
      target: injection, world: 'ISOLATED', func: finishCapture, args: [target.url, id],
    }), 500) ?? [];
    viewport = frame?.result ?? null;
    chrome.tabs.onActivated.removeListener(changed);
  }
  signal?.throwIfAborted();
  const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  if (!viewport || !snapshot || changedTab || active?.id !== target.tabId || active.url !== target.url ||
      viewport.width !== snapshot.viewport.width || viewport.height !== snapshot.viewport.height ||
      viewport.scrollX !== snapshot.viewport.scrollX || viewport.scrollY !== snapshot.viewport.scrollY) {
    return { error: '截图时网页或可见区域已变化，请重新截图。' };
  }
  const detail = region.ref ? '已截取配图的可见区域。' : region.selector ? '已截取元素的可见区域。' : '已截取当前网页的可见区域。';
  return { image: await crop(image, snapshot), detail };
}

function waitForScreenshotAccess(tabId: number, showPrompt: ShowScreenshotAccess, signal?: AbortSignal) {
  signal?.throwIfAborted();
  return new Promise<'retry' | 'skipped' | 'timeout'>((resolve) => {
    let finished = false;
    function finish(outcome: 'retry' | 'skipped' | 'timeout') {
      if (finished) return;
      finished = true;
      clearTimeout(deadline);
      chrome.runtime.onMessage.removeListener(invoked);
      signal?.removeEventListener('abort', skip);
      showPrompt(null);
      resolve(outcome);
    }
    const skip = () => finish('skipped');
    function invoked(message: unknown, sender: chrome.runtime.MessageSender, reply: (handled: boolean) => void) {
      if (!isSourceTabAccess(message, sender, tabId)) return;
      // The next capture still relies on Chrome's actual activeTab permission.
      reply(true);
      finish('retry');
    }
    const deadline = setTimeout(() => finish('timeout'), 45_000);
    chrome.runtime.onMessage.addListener(invoked);
    signal?.addEventListener('abort', skip, { once: true });
    showPrompt({ skip });
  });
}

export async function capturePageImage(target: PageTarget, region: Region, signal?: AbortSignal,
  showPrompt?: ShowScreenshotAccess) {
  return navigator.locks.request('dsquick:visible-tab-capture:' + target.tabId, { signal }, async () => {
    const result = await captureOnce(target, region, signal);
    if (!showPrompt || !('needsAccess' in result) || !result.needsAccess) return result;
    const outcome = await waitForScreenshotAccess(target.tabId, showPrompt, signal);
    signal?.throwIfAborted();
    if (outcome === 'skipped') return { error: '已跳过本次截图。' };
    if (outcome === 'timeout') return { error: screenshotPermission };
    return captureOnce(target, region, signal);
  });
}
