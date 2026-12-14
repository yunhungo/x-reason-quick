/**
 * @created 2026-12-15
 * @description 在本地将表单查询编译成可逐项审阅的填写请求，程序本身没有写入权限
 * @author yunhungo
 */
import { z } from 'zod';
import { fillPageInput } from './page-form';
import type { FillPageInput } from './page-form';
import { preparePageQuery, queryLength, querySnapshot } from './page-query';
import type { createPageSession } from './page-session';
import { pageChanged } from './page-target';
import { canChangePage, readSiteMode } from './site-policy';

type Session = ReturnType<typeof createPageSession>;

async function planForm(session: Session, script: string): Promise<FillPageInput | { error: string }> {
  const program = preparePageQuery(script);
  if ('error' in program) return program;
  if (program.batch) return { error: '填写只使用一份表单快照，请用 page.elements 或 page.select。' };
  const target = session.target();
  if (!target || !canChangePage(await readSiteMode(target.url)) || session.target() !== target)
    return { error: '请在允许填写的当前网页操作。' };
  const snapshot = await session.inspect('', undefined, undefined, 'form', program.selectors);
  if ('error' in snapshot) return { error: snapshot.error ?? pageChanged };
  if (session.target() !== target) return { error: pageChanged };
  if (snapshot.truncated) return { error: '未取得完整表单，请用 page.select 缩小范围。' };

  // Never feed page text, entered values or URLs to a program that can propose writes.
  const elements = snapshot.elements.map(({ ref, name, field, disabled, options, multiple }) =>
    ({ ref, name, field, disabled, options, multiple }));
  const output = querySnapshot(program, { elements }, snapshot.matches, { requireValues: true });
  if ('error' in output) return output;
  const { result } = output;
  const fields = [];
  if (Array.isArray(result)) fields.push(...result);
  else if (result && typeof result === 'object') {
    for (const [name, value] of Object.entries(result)) {
      const matches = elements.filter((item) => item.field && item.name === name);
      if (matches.length !== 1) return { error: '字段缺失或同名，请用 page.select 明确指定字段。' };
      fields.push({ ref: matches[0].ref, name, value });
    }
  }
  const parsed = fillPageInput.safeParse({ fields });
  if (!parsed.success) return { error: '请返回字段名到值的对象，或非空的 {ref,name,value} 数组。' };
  const byRef = new Map(elements.filter((item) => item.field && !item.disabled).map((item) => [item.ref, item]));
  for (const item of parsed.data.fields) {
    const field = byRef.get(item.ref);
    if (!field || field.name !== item.name) return { error: '请只使用表单中可填写字段的原名和引用。' };
    if (field.field !== 'select') continue;
    const options = field.options ?? [];
    const values = Array.isArray(item.value) ? item.value : [item.value];
    if (Boolean(field.multiple) !== Array.isArray(item.value)) return { error: '单选请传字符串，多选请传选项数组。' };
    const selected: string[] = [];
    for (const value of values) {
      const exact = options.filter((option) => option.value === value);
      const matches = exact.length ? exact : options.filter((option) => option.name === value);
      if (matches.length !== 1 || matches[0].disabled) return { error: '下拉选项不存在、重复或已禁用。' };
      selected.push(matches[0].value);
    }
    item.value = field.multiple ? selected : selected[0];
  }
  return parsed.data;
}

// Resolve before the SDK requests approval. Approval and execution always receive
// concrete fields and use the same checks as a hand-written fields array.
export function formToolInput(session: Session) {
  return fillPageInput.partial().extend({
    script: z.string().trim().min(1).max(queryLength).optional(),
  }).strict().transform(async ({ fields, script }, ctx) => {
    if (fields && !script) return { fields };
    const plan = script && !fields ? await planForm(session, script) : { error: 'fields 和 script 请选择一种。' };
    if ('error' in plan) {
      ctx.addIssue({ code: 'custom', message: plan.error });
      return z.NEVER;
    }
    return plan;
  });
}
