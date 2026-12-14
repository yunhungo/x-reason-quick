/**
 * @created 2026-12-11
 * @description 在独立精确构建中执行真实输入、对话框处理和全页截图
 * @author yunhungo
 */
import { injectionTarget, withinPageTime } from './page-target';
import type { PageTarget } from './page-target';
import type { InteractionProbeResult, PageClickResult } from './page-interaction';
import type { PageFormResult } from './page-form';

type DialogType = NonNullable<PageClickResult['dialog']>;
type PendingDialog = { type: DialogType; tabId: number; url: string; pressed?: boolean; dispose: () => Promise<void> };
const dialogs = new Map<number, PendingDialog>();

export function precisionAvailable() {
  return typeof chrome !== 'undefined' && Boolean(chrome.runtime?.getManifest?.().permissions?.includes('debugger'));
}

async function attach(tabId: number) {
  if (dialogs.has(tabId)) throw new Error('请先处理该标签页的网页对话框。');
  const target = { tabId };
  await chrome.debugger.attach(target, '1.3');
  return target;
}

function detach(target: { tabId: number }) {
  return chrome.debugger.detach(target).catch(() => {});
}

function dialogType(value: unknown): DialogType | undefined {
  return value === 'alert' || value === 'confirm' || value === 'prompt' || value === 'beforeunload' ? value : undefined;
}

export async function precisionClick(page: PageTarget, prepare: () => Promise<InteractionProbeResult | undefined>,
  signal?: AbortSignal): Promise<{ probe?: InteractionProbeResult; sent?: boolean | 'unknown'; dialog?: DialogType; error?: string }> {
  const attached = await attach(page.tabId).catch(() => null);
  if (!attached) return { error: '精确通道无法连接，请处理对话框或关闭当前页的调试工具。' };
  const debuggee = attached;
  let dialog: DialogType | undefined;
  let pressed = false;
  let releaseStarted = false;
  let notify: (() => void) | undefined;
  const dialogOpened = new Promise<void>((resolve) => { notify = resolve; });
  const event = (source: chrome.debugger.Debuggee, method: string, params?: object) => {
    if (source.tabId !== page.tabId || method !== 'Page.javascriptDialogOpening') return;
    dialog = dialogType((params as { type?: unknown } | undefined)?.type);
    if (dialog) notify?.();
  };
  let detached = false;
  const onDetach = (source: chrome.debugger.Debuggee) => {
    if (source.tabId !== page.tabId) return;
    detached = true;
    void dispose();
  };
  let cleanup: ReturnType<typeof setTimeout> | undefined;
  async function dispose() {
    clearTimeout(cleanup);
    dialogs.delete(page.tabId);
    chrome.debugger.onEvent.removeListener(event);
    chrome.debugger.onDetach.removeListener(onDetach);
    window.removeEventListener('pagehide', onHide);
    if (!detached) {
      detached = true;
      await detach({ tabId: page.tabId });
    }
  }
  const onHide = () => { void dispose(); };
  chrome.debugger.onEvent.addListener(event);
  chrome.debugger.onDetach.addListener(onDetach);
  window.addEventListener('pagehide', onHide, { once: true });
  try {
    await chrome.debugger.sendCommand(attached, 'Page.enable');
    signal?.throwIfAborted();
    const probe = await prepare();
    if (!probe || 'error' in probe || !probe.point || detached) return { probe, sent: false };
    signal?.throwIfAborted();
    const point = probe.point;
    async function dispatch(type: 'mousePressed' | 'mouseReleased') {
      return Promise.race([
        withinPageTime(chrome.debugger.sendCommand(debuggee, 'Input.dispatchMouseEvent', {
          ...point, type, button: 'left', clickCount: 1, buttons: type === 'mousePressed' ? 1 : 0,
        }).then(() => true), 1450),
        dialogOpened.then(() => true as const),
      ]);
    }
    pressed = true;
    if (!await dispatch('mousePressed')) return { probe, sent: 'unknown' };
    if (!dialog && !detached) {
      releaseStarted = true;
      if (!await dispatch('mouseReleased')) return { probe, sent: 'unknown' };
    }
    if (dialog) {
      dialogs.set(page.tabId, { type: dialog, tabId: page.tabId, url: page.url, pressed: !releaseStarted, dispose });
      cleanup = setTimeout(onHide, 90_000);
      return { probe, sent: true, dialog };
    }
    return { probe, sent: detached ? 'unknown' : true };
  } catch (error) {
    signal?.throwIfAborted();
    return { error: error instanceof Error ? error.message.slice(0, 200) : '精确点击失败。', sent: pressed ? 'unknown' : false };
  } finally {
    if (!dialogs.has(page.tabId)) await dispose();
  }
}

export async function precisionType(page: PageTarget, value: string, prepare: () => Promise<PageFormResult>,
  verify: () => Promise<PageFormResult>, signal?: AbortSignal): Promise<PageFormResult> {
  const source = await attach(page.tabId).catch(() => null);
  if (!source) return { status: 'blocked', detail: '无法连接精确输入通道。' };
  try {
    const ready = await prepare();
    if (ready.status !== 'verified') return ready;
    signal?.throwIfAborted();
    const entered = await withinPageTime(chrome.debugger.sendCommand(source, 'Input.insertText', { text: value })
      .then(() => true), 1600, signal);
    signal?.throwIfAborted();
    return entered ? verify() : { status: 'partial', detail: '无法确认真实输入是否完成，请先查看页面状态。' };
  } finally {
    await detach(source);
  }
}

export function pageDialog(tabId: number) {
  return dialogs.get(tabId)?.type;
}

export async function resolvePageDialog(page: PageTarget, accept: boolean) {
  const pending = dialogs.get(page.tabId);
  if (!pending || pending.url !== page.url) return { error: '没有等待的网页对话框。' };
  if (pending.type === 'prompt' || pending.type === 'beforeunload') {
    return { error: '请在来源页亲自处理此对话框。' };
  }
  try {
    const source = { tabId: pending.tabId };
    await chrome.debugger.sendCommand(source, 'Page.handleJavaScriptDialog', { accept });
    if (pending.pressed) {
      await withinPageTime(chrome.debugger.sendCommand(source, 'Input.dispatchMouseEvent', {
        type: 'mouseReleased', x: -1, y: -1, button: 'left', buttons: 0, clickCount: 1,
      }), 500);
    }
    return { status: 'verified', detail: accept ? '已确认网页对话框。' : '已取消网页对话框。' };
  } catch {
    return { error: '对话框已关闭或调试连接中断。' };
  } finally {
    await pending.dispose();
  }
}

export async function captureFullPage(page: PageTarget, signal?: AbortSignal) {
  const target = await attach(page.tabId).catch(() => null);
  if (!target) return { error: '精确截图无法连接到来源标签页。' };
  async function sameDocument() {
    const [frame] = await chrome.scripting.executeScript({
      target: injectionTarget(page), world: 'ISOLATED', func: () => location.href,
    }).catch(() => []);
    return frame?.result === page.url;
  }
  try {
    if (!await sameDocument()) return { error: '来源网页已变化。' };
    const metrics = (await chrome.debugger.sendCommand(target, 'Page.getLayoutMetrics')) as
      { cssContentSize?: { width: number; height: number } } | undefined;
    const size = metrics?.cssContentSize;
    if (!size?.width || !size.height) return { error: '无法获取页面尺寸。' };
    const scale = Math.min(1, 2400 / Math.max(size.width, size.height));
    signal?.throwIfAborted();
    const captured = await withinPageTime(chrome.debugger.sendCommand(target, 'Page.captureScreenshot', {
      format: 'jpeg', quality: 83, captureBeyondViewport: true, clip: { x: 0, y: 0, width: size.width, height: size.height, scale },
    }), 5000, signal) as { data?: string } | undefined;
    signal?.throwIfAborted();
    if (!captured?.data || !await sameDocument()) return { error: '截图时页面发生变化或截图超时。' };
    return { image: 'data:image/jpeg;base64,' + captured.data, detail: '已截取整张网页。' };
  } catch (error) {
    signal?.throwIfAborted();
    return { error: error instanceof Error ? error.message.slice(0, 200) : '全页截图失败。' };
  } finally {
    await detach(target);
  }
}
