/**
 * @created 2026-12-11
 * @description 在来源文档中定位已观察的控件并验证一次点击
 * @author yunhungo
 */
import { z } from 'zod';
import { pageRef } from './page-snapshot';
import type { PageElementRegistry } from './page-snapshot';

const selector = z.string().trim().min(1).max(220);
export const pageExpectation = z.union([
  z.object({ selector, state: z.enum(['visible', 'hidden']), text: z.string().trim().min(1).max(200).optional() }),
  z.object({ path: z.string().min(1).max(1000).regex(/^\/(?!\/)[^\\]*$/) }),
]);
export const pageClickInput = z.object({
  ref: pageRef.describe('当前网页观察返回的元素引用'),
  name: z.string().trim().min(1).max(140).describe('原样复制此引用对应的 name，用于向用户显示点击目标'),
  expect: pageExpectation.optional().describe('点击后要看到的选择器状态、文本或站内路径'),
});
export type PageExpectation = z.infer<typeof pageExpectation>;
export type PageClickInput = z.infer<typeof pageClickInput>;
export type PageClickResult = {
  dispatched: boolean | 'unknown';
  status: 'verified' | 'already-met' | 'changed' | 'unverified' | 'blocked' | 'needs-user';
  detail: string;
  excerpt?: string;
  url?: string;
  dialog?: 'alert' | 'confirm' | 'prompt' | 'beforeunload';
};

type Command =
  | { kind: 'preflight'; input: PageClickInput; mode?: 'submit' }
  | { kind: 'click'; input: PageClickInput; callId: string; mode?: 'auto' | 'submit'; precision?: boolean }
  | { kind: 'observe'; ref: string; expect?: PageExpectation };
type Observation = { met?: boolean; state?: string; excerpt?: string };
export type InteractionProbeResult =
  | { error: string; manual?: true }
  | { dispatched?: boolean; before?: Observation; observation: Observation; link?: string; auto?: boolean; point?: { x: number; y: number } };

// Chrome serializes this function for the isolated world.
export function probePageInteraction(url: string, command: Command): InteractionProbeResult {
  if (location.href !== url) return { error: '来源网页已变化。' };
  const world = globalThis as typeof globalThis & { dsquickPageElements?: PageElementRegistry };
  const registry = world.dsquickPageElements;
  const input = command.kind === 'observe' ? command : command.input;
  const entry = registry?.byId.get(input.ref);
  const element = entry?.element.deref();
  const exclude = '[hidden], [inert], [aria-hidden="true"], [data-dsquick]';
  const clean = (text: string, limit: number) => text.replace(/\s+/g, ' ').trim().slice(0, limit);
  function visible(node: Element) {
    if (!node.isConnected || node.closest(exclude) || !node.getClientRects().length) return false;
    const style = getComputedStyle(node);
    return style.visibility === 'visible' && style.opacity !== '0' && style.contentVisibility !== 'hidden';
  }
  function observe(expect?: PageExpectation): Observation {
    if (expect && 'path' in expect) {
      const wanted = new URL(expect.path, location.origin);
      return { met: wanted.origin === location.origin && wanted.pathname === location.pathname &&
        (!wanted.search || wanted.search === location.search) && (!wanted.hash || wanted.hash === location.hash) };
    }
    if (expect) {
      const matches = document.querySelectorAll(expect.selector);
      for (const node of matches) {
        if (!visible(node)) continue;
        if (expect.state === 'hidden') return { met: false };
        const excerpt = node instanceof HTMLElement ? clean(node.innerText, 1400) : '';
        if (!expect.text || excerpt.includes(expect.text)) return { met: true, excerpt: excerpt.slice(0, 420) || undefined };
      }
      return { met: expect.state === 'hidden' };
    }
    if (!element?.isConnected) return {};
    const controlledId = element.getAttribute('aria-controls')?.trim().split(/\s+/)[0];
    const controlled = controlledId ? document.getElementById(controlledId) : null;
    const details = element.closest('details');
    const state = JSON.stringify([
      element.getAttribute('aria-expanded'), element.getAttribute('aria-pressed'), element.getAttribute('aria-selected'),
      details?.open, controlled ? visible(controlled) : undefined,
    ]);
    return { state, excerpt: controlled instanceof HTMLElement && visible(controlled)
      ? clean(controlled.innerText, 420) || undefined : undefined };
  }
  try {
    if (command.kind === 'observe') return { observation: observe(command.expect) };
    if (!registry || !entry || !element?.isConnected || entry.url !== url || entry.name !== command.input.name) {
      return { error: '按钮引用已过期，请重新查看当前页面。' };
    }
    const submitName = element instanceof HTMLInputElement && element.type === 'submit' ? element.value : '';
    const currentName = () => clean(element.getAttribute('aria-label') || submitName || element.innerText || element.title ||
      (element instanceof HTMLInputElement && element.name) || element.localName, 140);
    if (currentName() !== entry.name || element.getAttribute('role') !== entry.role ||
        (element instanceof HTMLAnchorElement && element.href !== entry.href)) {
      return { error: '按钮内容已变化，请重新查看。' };
    }
    const submit = command.mode === 'submit';
    const formButton = (element instanceof HTMLButtonElement || element instanceof HTMLInputElement && element.type === 'submit') &&
      element.form && element.type !== 'button' ? element : undefined;
    if (!element.matches('a[href], button, summary, input[type="submit"], [role="button"], [role="link"], [role="tab"]') ||
        element.closest('textarea, select, [contenteditable], [aria-disabled="true"]') ||
        element.matches(':disabled') || (submit ? formButton?.type !== 'submit' : Boolean(formButton))) {
      return { error: '此操作需要在网页中由用户完成。' };
    }
    if (/支付|付款|下单|结账|确认购买|确认授权|注册账号|创建账户|\b(?:pay|checkout|place order|buy now|authorize|sign up|create account)\b/i.test(entry.name)) {
      return { error: '这项操作需要你在网页上亲自完成。', manual: true };
    }
    let link: string | undefined;
    if (submit && formButton?.form) {
      const form = formButton.form;
      const destination = new URL(formButton.getAttribute('formaction') ?? form.action, location.href);
      const namedWindow = formButton.getAttribute('formtarget') || form.target || '';
      if (destination.origin !== location.origin || namedWindow && namedWindow.toLowerCase() !== '_self' ||
          Array.from(form.elements).some((field) => field.matches('input[type="password"], [autocomplete*="cc-" i], [autocomplete~="one-time-code" i]')) ||
          /授权|注册/i.test(entry.name)) {
        return { error: '请在网页中亲自完成这次表单提交。', manual: true };
      }
      link = destination.href;
    }
    if (element instanceof HTMLAnchorElement) {
      const destination = new URL(element.href, location.href);
      const target = element.target || document.querySelector('base[target]')?.getAttribute('target') || '';
      if (destination.origin !== location.origin || !/^https?:$/.test(destination.protocol) ||
          element.hasAttribute('download') || (target && target.toLowerCase() !== '_self')) {
        return { error: '此链接会离开当前站点、打开其他标签或下载文件，请在网页中操作。' };
      }
      if (destination.href !== url) link = destination.href;
    }
    const consequential = /删除|移除|付款|支付|发送|提交|购买|下单|授权|发布|下载|退出|注销|取消订阅|确认|保存|delete|remove|purchase|buy|pay\b|send|submit|authorize|publish|download|logout|sign.out|unsubscribe|confirm|save|checkout/i;
    const auto = visible(element) && !consequential.test(entry.name) &&
      (link ? !consequential.test(decodeURIComponent(link)) : element.localName === 'summary' ||
        element.getAttribute('role') === 'tab' || element.hasAttribute('aria-expanded') && Boolean(element.getAttribute('aria-controls')));
    if (command.kind === 'preflight') return { observation: {}, auto };
    if (command.mode === 'auto' && !auto) return { error: '此控件需要重新确认，请重新观察。' };
    if (registry.clicks.has(command.callId)) return { error: '这次点击已处理，请先查看页面结果。' };
    if (!visible(element)) return { error: '目标当前不可见。' };
    const before = observe(command.input.expect);
    if (before.met) return { dispatched: false, observation: before };
    const initialLink = element instanceof HTMLAnchorElement ? element.href : undefined;
    element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    const box = element.getBoundingClientRect();
    const left = Math.max(0, box.left), top = Math.max(0, box.top);
    const right = Math.min(innerWidth, box.right), bottom = Math.min(innerHeight, box.bottom);
    const hit = left < right && top < bottom ? document.elementFromPoint((left + right) / 2, (top + bottom) / 2) : null;
    if (!visible(element) || !hit || !element.contains(hit) || currentName() !== entry.name ||
        (element instanceof HTMLAnchorElement && element.href !== initialLink)) {
      return { error: '目标被遮挡或已经变化。' };
    }
    registry.clicks.add(command.callId);
    if (registry.clicks.size > 256) {
      const oldest = registry.clicks.values().next().value;
      if (oldest) registry.clicks.delete(oldest);
    }
    if (command.precision) return { before, observation: {}, link, point: { x: (left + right) / 2, y: (top + bottom) / 2 } };
    element.click();
    return { dispatched: true, before, observation: observe(command.input.expect), link };
  } catch (error) {
    return { error: error instanceof Error ? clean(error.message, 240) : '无法检查当前网页。' };
  }
}
