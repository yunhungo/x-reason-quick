/**
 * @created 2026-12-11
 * @description 设置已观察的非敏感表单字段或附加用户选中的文件
 * @author yunhungo
 */
import { z } from 'zod';
import { pageRef } from './page-snapshot';
import type { PageElementRegistry } from './page-snapshot';

const target = z.object({ ref: pageRef, name: z.string().min(1).max(140) });
export const fillPageInput = z.object({
  fields: z.array(target.extend({
    value: z.union([z.string().max(2000), z.boolean(), z.array(z.string().max(200)).max(20)]),
  })).min(1).max(12),
});
export const uploadPageInput = target.extend({ filename: z.string().min(1).max(255) });
export type FillPageInput = z.infer<typeof fillPageInput>;
export type UploadPageInput = z.infer<typeof uploadPageInput>;
export type PageFile = { filename: string; mediaType: string } & ({ file: File } | { url: string });
export type PageFormResult = { status: 'verified' | 'partial' | 'blocked' | 'needs-user'; detail: string; applied?: number; nativeUnsupported?: true };

type Command = { kind: 'fill'; input: FillPageInput }
  | { kind: 'check-fields'; input: { fields: z.infer<typeof target>[] } }
  | { kind: 'upload'; input: UploadPageInput; file: { name: string; bytes: string; type: string } }
  | { kind: 'focus-text'; field: FillPageInput['fields'][number] }
  | { kind: 'verify-text'; field: FillPageInput['fields'][number] };

// Chrome serializes this function for the isolated world.
export function probePageForm(url: string, command: Command): PageFormResult {
  if (location.href !== url) return { status: 'blocked', detail: '来源网页已变化，请重新观察。' };
  const world = globalThis as typeof globalThis & { dsquickPageElements?: PageElementRegistry };
  const registry = world.dsquickPageElements;
  const compact = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 140);
  type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  function resolve(ref: string, name: string): Field {
    const record = registry?.byId.get(ref);
    const field = record?.element.deref();
    if (record?.url !== url || record.name !== name ||
        !(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement) ||
        field.disabled || field.matches('[readonly], :disabled') || !field.isConnected || !field.getClientRects().length ||
        field.closest('[data-dsquick], [hidden], [inert], [aria-hidden="true"]')) throw new Error('表单字段已变化或当前不可填写。');
    const label = compact(field.getAttribute('aria-label') || Array.from(field.labels ?? [], (item) => item.innerText).join(' ') ||
      field.getAttribute('placeholder') || field.name || field.id || field.localName);
    if (label !== name) throw new Error('表单字段已变化，请重新观察。');
    const auto = field.getAttribute('autocomplete') ?? '';
    if (field.matches('input[type="password"]') || /(?:^|\s)(?:cc-[\w-]+|one-time-code|current-password|new-password)(?:\s|$)/i.test(auto) ||
        /password|passcode|(?:^|[\W_])(?:otp|cvv|cvc|ssn|pin)(?:$|[\W_])|credit.card|verification.code|密码|口令|验证码|银行卡|信用卡|身份证|密钥/i
          .test([label, field.name, field.id].join(' '))) {
      throw new Error('USER_STEP');
    }
    const style = getComputedStyle(field);
    if (style.visibility !== 'visible' || style.opacity === '0') throw new Error('表单字段当前不可见。');
    return field;
  }
  function notify(field: Field) {
    field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }

  let applied = 0;
  try {
    if (command.kind === 'focus-text' || command.kind === 'verify-text') {
      const field = resolve(command.field.ref, command.field.name);
      if (!(field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement && /^(?:text|search|url|tel)$/.test(field.type))) {
        return { status: 'blocked', detail: '此控件使用普通输入。', nativeUnsupported: true };
      }
      if (command.kind === 'verify-text') return field.value === command.field.value
        ? { status: 'verified', detail: '已核对真实输入后的字段状态。', applied: 1 }
        : { status: 'partial', detail: '已派发输入，页面未保留设定的值。' };
      field.focus();
      field.select();
      return document.activeElement === field
        ? { status: 'verified', detail: '已定位文本字段。' }
        : { status: 'blocked', detail: '无法聚焦目标输入框。' };
    }
    if (command.kind === 'upload') {
      const field = resolve(command.input.ref, command.input.name);
      if (!(field instanceof HTMLInputElement) || field.type !== 'file') throw new Error('目标不是文件选择框。');
      const file = new File([Uint8Array.from(atob(command.file.bytes), (value) => value.charCodeAt(0))],
        command.file.name, { type: command.file.type });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      field.files = transfer.files;
      notify(field);
      return field.files?.[0]?.name === file.name && field.files[0].size === file.size
        ? { status: 'verified', detail: '已选中文件。', applied: 1 }
        : { status: 'partial', detail: '无法确认页面保留了所选的文件。' };
    }
    for (const item of command.input.fields) resolve(item.ref, item.name);
    if (command.kind === 'check-fields') return { status: 'verified', detail: '字段可填写。', applied: 0 };
    for (const { ref, name, value } of command.input.fields) {
      if (location.href !== url) throw new Error('网页已切换。');
      const field = resolve(ref, name);
      if (field instanceof HTMLInputElement && /^(?:checkbox|radio)$/.test(field.type)) {
        if (typeof value !== 'boolean' || field.type === 'radio' && !value) throw new Error('勾选项需要有效的勾选状态。');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked')?.set?.call(field, value);
        notify(field);
        if (!field.isConnected || field.checked !== value) throw new Error('页面未保留勾选状态。');
      } else if (field instanceof HTMLSelectElement && field.multiple) {
        if (!Array.isArray(value)) throw new Error('多选字段需要选项列表。');
        const values = new Set(value);
        const permitted = Array.from(field.options).filter((item) => !item.disabled && !item.parentElement?.matches('optgroup:disabled'));
        if ([...values].some((item) => !permitted.some((option) => option.value === item))) throw new Error('部分选项已不可用。');
        for (const option of field.options) option.selected = values.has(option.value);
        notify(field);
        if (!field.isConnected || field.selectedOptions.length !== values.size ||
            [...field.selectedOptions].some((option) => !values.has(option.value))) throw new Error('页面未保留选中状态。');
      } else {
        if (typeof value !== 'string' || field instanceof HTMLInputElement &&
            !/^(?:text|search|email|url|tel|number|date|time|datetime-local|month|week|color|range)$/.test(field.type)) {
          throw new Error('该字段需要普通文本或所支持的输入类型。');
        }
        if (field instanceof HTMLSelectElement && !Array.from(field.options).some((option) =>
          option.value === value && !option.disabled && !option.parentElement?.matches('optgroup:disabled'))) {
          throw new Error('该选项已不可用。');
        }
        const prototype = field instanceof HTMLInputElement ? HTMLInputElement.prototype
          : field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLSelectElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, value);
        notify(field);
        if (!field.isConnected || field.value !== value) throw new Error('页面未保留设定的值。');
      }
      applied++;
    }
    return { status: 'verified', detail: '已核对填写后的表单状态。', applied };
  } catch (error) {
    const reason = error instanceof Error ? error.message : '';
    if (reason === 'USER_STEP') return { status: 'needs-user', detail: '请在网页里自行填写敏感字段，再继续任务。', applied };
    return { status: applied ? 'partial' : 'blocked', detail: reason || '未能设置表单字段。', applied };
  }
}
