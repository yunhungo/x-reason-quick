/**
 * @created 2026-12-14
 * @description 校验只读查询，合并固定选择器并将网页读取绑定到快照字段
 * @author yunhungo
 */
import { parse } from 'acorn';
import type { AnyNode, Expression, Program } from 'acorn';
import { parseQueryBatch } from './page-query-batch';
import type { QueryBatch } from './page-query-batch';

export const queryLength = 1600;
export const unsupported = '请用 const 和 return 查询快照，例如 return {title:page.title, headings:page.select("h2").map(x=>x.name)}。';
export const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
export const reserved = new Set(['page', 'document', 'location', 'Array', 'undefined', 'Promise']);
const apiError = '仅可读 document.title、document.URL、location.href 或用 document.querySelector、querySelectorAll 查询可见元素。';
const writeError = '只能给本地 const 对象添加字段，例如 const out={}; out.title=page.title; return out。';

type Step = { name: string; field?: string; value: Expression };
type Read = 'title' | 'url' | { css: string; first: boolean };
export type PageQuery = {
  batch?: QueryBatch;
  steps: Step[]; result: Expression; selectors: string[]; reads: Map<Expression, Read>; elementText: boolean;
};

// Only an object literal allocated by this query can receive top-level writes.
// References to a row, the snapshot or a nested value are never write targets.
function planStatements({ body }: Program) {
  const steps: Step[] = [];
  const records = new Set<string>();
  const last = body.at(-1);
  const result = last?.type === 'ReturnStatement' ? last.argument :
    last?.type === 'ExpressionStatement' ? last.expression : null;
  if (!result) throw new Error(unsupported);
  for (const statement of body.slice(0, -1)) {
    if (statement.type === 'VariableDeclaration' && statement.kind === 'const') {
      for (const { id, init } of statement.declarations) {
        if (id.type !== 'Identifier' || reserved.has(id.name) || !init) throw new Error(unsupported);
        if (init.type === 'ObjectExpression') records.add(id.name);
        steps.push({ name: id.name, value: init });
      }
      continue;
    }
    if (statement.type !== 'ExpressionStatement' || statement.expression.type !== 'AssignmentExpression')
      throw new Error(unsupported);
    const { left, operator, right } = statement.expression;
    if (operator !== '=' || left.type !== 'MemberExpression' || left.object.type !== 'Identifier' ||
        !records.has(left.object.name) || left.computed || left.property.type !== 'Identifier' ||
        forbidden.has(left.property.name)) throw new Error(writeError);
    steps.push({ name: left.object.name, field: left.property.name, value: right });
  }
  return { steps, result };
}

function member(node: AnyNode) {
  if (node.type !== 'MemberExpression' || node.computed || node.object.type !== 'Identifier' ||
      node.property.type !== 'Identifier') return;
  return `${node.object.name}.${node.property.name}`;
}

// Compile direct reads by AST identity. No window, document or callable host
// object enters the interpreter, and repeated selectors share one tab read.
export function preparePageQuery(script: string): PageQuery | { error: string } {
  if (!script.trim() || script.length > queryLength) return { error: '请提供简短的 JS 查询。' };
  const selectors = new Set<string>();
  const reads = new Map<Expression, Read>();
  let elementText = false;
  try {
    const program = parse(script, { ecmaVersion: 2022, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true });
    const batch = parseQueryBatch(program, reserved);
    if (batch) program.body.shift();
    const plan = planStatements(program);
    const pending: unknown[] = [program];
    while (pending.length) {
      const item = pending.pop();
      if (!item || typeof item !== 'object') continue;
      pending.push(...Object.values(item).reverse());
      if (!('type' in item)) continue;
      const node = item as AnyNode;
      if (batch && node.type === 'MemberExpression' && node.object.type === 'Identifier' &&
          ['page', 'document', 'location'].includes(node.object.name)) {
        return { error: '并发查询请从各项返回值读取字段，不要混用全局网页快照。' };
      }
      if (node.type === 'MemberExpression') {
        const field = node.computed && node.property.type === 'Literal' ? node.property.value :
          !node.computed && node.property.type === 'Identifier' ? node.property.name : undefined;
        if (field === 'innerText' || field === 'textContent') elementText = true;
      }
      if (node.type === 'MemberExpression' && node.object.type === 'Identifier' &&
          (node.object.name === 'document' || node.object.name === 'location')) {
        const key = member(node);
        if (key === 'document.title') reads.set(node, 'title');
        else if (key === 'location.href' || key === 'document.URL') reads.set(node, 'url');
        else if (key !== 'document.querySelector' && key !== 'document.querySelectorAll') return { error: apiError };
      }
      if (node.type !== 'CallExpression') continue;
      if (node.callee.type === 'Identifier') return { error: apiError };
      const key = member(node.callee);
      if (key !== 'page.select' && key !== 'document.querySelector' && key !== 'document.querySelectorAll') continue;
      const [arg] = node.arguments;
      const css = arg?.type === 'Literal' && arg.value;
      if (node.arguments.length !== 1 || typeof css !== 'string' || !css.trim() || css.length > 220)
        return { error: `${key} 需要一个固定的 CSS 选择器字符串。` };
      selectors.add(css);
      if (selectors.size > 8) return { error: '请将一次查询合并为最多 8 组选择器。' };
      reads.set(node, { css, first: key === 'document.querySelector' });
    }
    return { ...plan, selectors: [...selectors], reads, elementText, batch };
  } catch (error) {
    return { error: error instanceof SyntaxError || !(error instanceof Error) || error instanceof RangeError
      ? 'JS 查询语法错误，请检查表达式。' : error.message };
  }
}
