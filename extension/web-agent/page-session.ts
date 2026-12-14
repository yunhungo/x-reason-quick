/**
 * @created 2026-12-11
 * @description 绑定网页工具到来源标签页并在点击后等待实际结果
 * @author yunhungo
 */
import { captureAgentPageTarget, injectionTarget, pageChanged, withinPageTime } from './page-target';
import type { PageTarget } from './page-target';
import { probePageInteraction } from './page-interaction';
import type { PageClickInput, PageClickResult } from './page-interaction';
import { probePageForm } from './page-form';
import type { FillPageInput, PageFile, PageFormResult, UploadPageInput } from './page-form';
import type { PageTabInput, createPageTabs } from './page-tabs';
import type { PageCheck } from './task-runtime';
import { precisionAvailable, precisionClick, precisionType } from './precision-engine';
import type { PageView } from './page-capabilities';
import { snapshotLimits, snapshotPage } from './page-snapshot';
import { snapshotImages } from './page-images';
import { readSiteMode } from './site-policy';
import { pageURL } from './script-contract';

export function createPageSession(initial: PageTarget | null, tabs?: ReturnType<typeof createPageTabs>) {
  let current = initial;
  const observed = new Map<string, { selector: string; target: PageTarget }>();
  async function inspectImages(query: string, selector?: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const document = current;
    if (!document) return { error: pageChanged };
    const [frame] = await chrome.scripting.executeScript({
      target: injectionTarget(document), world: 'ISOLATED', func: snapshotImages,
      args: [document.url, query, selector ?? '', snapshotLimits],
    }).catch(() => []);
    signal?.throwIfAborted();
    return current === document && frame?.result ? frame.result : { error: pageChanged };
  }

  async function inspect(query: string, selector?: string, signal?: AbortSignal, view: Exclude<PageView, 'images'> = 'read',
    selectors: string[] = [], elementText = false) {
    signal?.throwIfAborted();
    const document = current;
    if (!document) return { error: pageChanged };
    const [frame] = await chrome.scripting.executeScript({
      target: injectionTarget(document), world: 'ISOLATED', func: snapshotPage,
      args: [document.url, query, selector ?? '', view, { ...snapshotLimits, elementText }, selectors],
    }).catch(() => []);
    signal?.throwIfAborted();
    if (current !== document) return { error: pageChanged };
    const result = frame?.result;
    if (result && 'elements' in result && result.elements) {
      for (const item of result.elements) {
        if (!item.ref) continue;
        observed.delete(item.ref);
        observed.set(item.ref, { selector: item.selector, target: document });
      }
      for (const ref of observed.keys()) {
        if (observed.size <= snapshotLimits.references) break;
        observed.delete(ref);
      }
    }
    return result ?? { error: pageChanged };
  }

  async function verify(check: PageCheck, signal?: AbortSignal) {
    const target = current;
    if (!target || target.tabId !== check.tabId || await readSiteMode(target.url).catch(() => 'block') === 'block' ||
        (!('path' in check.expect) && new URL(target.url).pathname !== check.path)) return false;
    signal?.throwIfAborted();
    const [frame] = await withinPageTime(chrome.scripting.executeScript({
      target: injectionTarget(target), world: 'ISOLATED', func: probePageInteraction,
      args: [target.url, { kind: 'observe', ref: '', expect: check.expect }],
    }), 600, signal) ?? [];
    const result = frame?.result;
    return current === target && Boolean(result && 'observation' in result && result.observation.met);
  }

  async function checkClick(input: PageClickInput, mode?: 'submit') {
    if (!current) return 'confirm';
    if (!observedSelector(input.ref)) return 'stale';
    const [frame] = await withinPageTime(chrome.scripting.executeScript({
      target: injectionTarget(current), world: 'ISOLATED', func: probePageInteraction,
      args: [current.url, { kind: 'preflight', input, mode }],
    }), 700) ?? [];
    const result = frame?.result;
    if (result && 'error' in result && result.manual) return 'manual';
    return result && 'auto' in result && result.auto ? 'navigate' : 'confirm';
  }

  function observedSelector(ref: string) {
    const node = observed.get(ref);
    return node && node.target === current ? node.selector : undefined;
  }

  async function click(input: PageClickInput, callId: string, signal?: AbortSignal, mode?: 'auto' | 'submit'): Promise<PageClickResult> {
    const target = current;
    if (!target) return { status: 'blocked', dispatched: false, detail: pageChanged };
    if (!observedSelector(input.ref)) return {
      status: 'blocked', dispatched: false, detail: '按钮引用已过期，请重新查看当前页面。',
    };
    const page = target;
    const { tabId } = target;
    return navigator.locks.request(`dsquick:page-actions:${tabId}`, { signal }, async () => {
      signal?.throwIfAborted();
      if (target !== current) return { status: 'blocked', dispatched: false, detail: pageChanged };
      const origin = new URL(target.url).origin;
      async function prepare(precision = false) {
        const [clicked] = await withinPageTime(chrome.scripting.executeScript({
          target: injectionTarget(page), world: 'ISOLATED', func: probePageInteraction,
          args: [page.url, { kind: 'click', input, callId, mode, precision }],
        }), 1500, signal) ?? [];
        return clicked?.result;
      }
      const native = precisionAvailable() ? await precisionClick(target, () => prepare(true), signal) : undefined;
      const result = native ? native.probe : await prepare();
      signal?.throwIfAborted();
      if (native?.dialog) return {
        status: 'unverified', dispatched: native.sent ?? 'unknown', dialog: native.dialog,
        detail: native.dialog === 'prompt' || native.dialog === 'beforeunload'
          ? '网页需要由你处理对话框，再继续任务。' : '网页打开了对话框，需确认或取消后继续。',
      };
      if (native?.error) return { status: 'blocked', dispatched: native.sent ?? false, detail: native.error };
      if (result && 'error' in result) return { status: result.manual ? 'needs-user' : 'blocked', dispatched: false, detail: result.error };
      if (result?.observation.met && !result.dispatched) return {
        status: 'already-met', dispatched: false, detail: '页面已经达到预期状态。',
        excerpt: result.observation.excerpt,
      };
      const dispatched = native?.sent ?? result?.dispatched ?? 'unknown';
      const destination = input.expect && 'path' in input.expect ? new URL(input.expect.path, origin) :
        result?.link ? new URL(result.link) : undefined;
      if (!result && !destination) return {
        status: 'unverified', dispatched, detail: '无法确认点击是否发出。请先查看页面，再决定下一步。',
      };
      const deadline = Date.now() + (destination ? 3500 : input.expect ? 2300 : 650);
      let live = target;
      while (Date.now() < deadline) {
        signal?.throwIfAborted();
        const tab = await chrome.tabs.get(tabId).catch(() => null);
        const url = tab?.url && pageURL(tab.url);
        if (!url || url.origin !== origin) return {
          status: 'unverified', dispatched, detail: '来源标签页已关闭或离开当前站点。',
        };
        if (url.href === target.url && result?.observation.met) return {
          status: 'verified', dispatched, detail: '已达到预期结果。', excerpt: result.observation.excerpt,
        };
        if (url.href !== live.url) {
          if (!destination || destination.origin !== origin || destination.pathname !== url.pathname ||
              (destination.search && destination.search !== url.search) || (destination.hash && destination.hash !== url.hash)) {
            return { status: 'unverified', dispatched, detail: '网页跳转到了其他位置。' };
          }
          const next = await captureAgentPageTarget({ id: tabId, url: url.href, host: url.hostname }).catch(() => null);
          if (next?.url === url.href) {
            live = next;
            current = next;
            if (!input.expect || 'path' in input.expect) return {
              status: 'verified', dispatched, detail: '已到达预期的站内页面。', url: url.origin + url.pathname,
            };
          }
        }
        const addressOnly = input.expect && 'path' in input.expect;
        const [checked] = addressOnly ? [] : await withinPageTime(chrome.scripting.executeScript({
          target: injectionTarget(live), world: 'ISOLATED', func: probePageInteraction,
          args: [live.url, { kind: 'observe', ref: input.ref, expect: input.expect }],
        }), Math.min(450, Math.max(0, deadline - Date.now())), signal) ?? [];
        signal?.throwIfAborted();
        const observed = checked?.result;
        if (observed && !('error' in observed)) {
          if (observed.observation.met) return {
            status: 'verified', dispatched, detail: '已达到预期结果。', excerpt: observed.observation.excerpt,
          };
          const baseline = result?.before?.state;
          if (!input.expect && baseline && observed.observation.state && observed.observation.state !== baseline) return {
            status: 'changed', dispatched, detail: '目标控件的状态已变化。', excerpt: observed.observation.excerpt,
          };
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 90));
      }
      return {
        status: 'unverified', dispatched, detail: dispatched === 'unknown'
          ? '无法确认点击是否发出。请先查看页面，再决定下一步。'
          : '点击已发出，尚未观察到预期结果。',
      };
    });
  }

  async function form(command: Parameters<typeof probePageForm>[1], signal?: AbortSignal): Promise<PageFormResult> {
    const target = current;
    if (!target) return { status: 'blocked', detail: pageChanged };
    const fields = command.kind === 'fill' || command.kind === 'check-fields' ? command.input.fields :
      command.kind === 'upload' ? [command.input] : [command.field];
    if (fields.some(({ ref }) => !observedSelector(ref))) return { status: 'blocked', detail: '请先在本次任务中观察目标字段。' };
    const page = target;
    return navigator.locks.request(`dsquick:page-actions:${target.tabId}`, { signal }, async () => {
      signal?.throwIfAborted();
      if (target !== current) return { status: 'blocked', detail: pageChanged };
      async function invoke(input: Parameters<typeof probePageForm>[1]): Promise<PageFormResult> {
        const [frame] = await withinPageTime(chrome.scripting.executeScript({
          target: injectionTarget(page), world: 'ISOLATED', func: probePageForm, args: [page.url, input],
        }), 1800, signal) ?? [];
        signal?.throwIfAborted();
        return frame?.result ?? (input.kind === 'check-fields'
          ? { status: 'blocked', detail: '无法核对表单字段，请重新查看网页。' }
          : { status: 'partial', detail: '无法确认页面是否保留了修改，请先重新查看。' });
      }
      const single = command.kind === 'fill' && command.input.fields.length === 1 ? command.input.fields[0] : undefined;
      if (typeof single?.value === 'string' && single.value && precisionAvailable()) {
        const result = await precisionType(target, single.value, () => invoke({ kind: 'focus-text', field: single }),
          () => invoke({ kind: 'verify-text', field: single }), signal);
        if (!result.nativeUnsupported) return result;
      }
      return invoke(command);
    });
  }

  async function upload(input: UploadPageInput, files: readonly PageFile[], signal?: AbortSignal): Promise<PageFormResult> {
    const matches = files.filter(({ filename }) => filename === input.filename);
    const file = matches[0];
    if (matches.length !== 1 || !file) return { status: 'blocked', detail: '请先在这条消息中附加唯一同名的文件。' };
    if ('file' in file && file.file.size > 6_000_000) return { status: 'blocked', detail: '此附件超过 6 MB。' };
    const url = 'url' in file ? file.url : await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('无法读取附件。'));
      reader.onerror = () => reject(new Error('无法读取附件。'));
      reader.readAsDataURL(file.file);
    });
    const data = /^data:([^;,]*);base64,([a-z0-9+/=]+)$/i.exec(url);
    if (!data || data[2].length > 8_000_000) return { status: 'blocked', detail: '文件不在本次可上传的附件范围内。' };
    return form({ kind: 'upload', input, file: { name: file.filename, bytes: data[2], type: data[1] || file.mediaType } }, signal);
  }

  async function tabCommand(input: PageTabInput, signal?: AbortSignal) {
    if (!tabs) return { error: '当前会话没有任务标签页。' };
    const result = await tabs.command(input, signal);
    if ('document' in result) {
      current = result.document ?? null;
      observed.clear();
      const url = current && new URL(current.url);
      return { status: 'verified', active: result.active, page: url ? url.origin + url.pathname : undefined };
    }
    return result;
  }

  return {
    target: () => current, inspect, inspectImages, verify, click, observedSelector, checkClick, tabCommand, upload,
    checkFields: ({ fields }: FillPageInput) => form({
      kind: 'check-fields', input: { fields: fields.map(({ ref, name }) => ({ ref, name })) },
    }),
    fill: (input: FillPageInput, signal?: AbortSignal) => form({ kind: 'fill', input }, signal),
  };
}
