/**
 * @created 2026-12-15
 * @description 将查询中的并发只读调用解析成固定计划，按参数去重并保持结果顺序
 * @author yunhungo
 */
import type { Program } from 'acorn';
import { z } from 'zod';
import { pageViews } from './page-capabilities';

const inspectInput = z.strictObject({
  view: pageViews.default('read'),
  query: z.string().trim().max(200).optional(),
  selector: z.string().trim().min(1).max(220).optional(),
});
const scriptInput = z.strictObject({ scriptId: z.uuid() });
const callSchema = z.discriminatedUnion('tool', [
  z.object({ tool: z.literal('inspectPage'), input: inspectInput }),
  z.object({ tool: z.literal('listPageScripts'), input: scriptInput.partial() }),
  z.object({ tool: z.literal('readPageScript'), input: scriptInput }),
]);
export type QueryCall = z.infer<typeof callSchema>;
export type QueryBatch = { bindings: string[] | string; calls: QueryCall[] };
const example = '并发查询示例：const [a,b]=await Promise.all([inspectPage({view:"read"}),inspectPage({view:"images"})]);return [a.title,b.elements.length]';
const invalid = (): never => { throw new Error(example); };

// Parse literals only. Never evaluate a Promise, invoke an arbitrary function,
// or allow a model to manufacture more work in a callback.
export function parseQueryBatch(program: Program, reserved: ReadonlySet<string>): QueryBatch | undefined {
  const first = program.body[0];
  if (first?.type !== 'VariableDeclaration' || first.kind !== 'const') return;
  const { init, id } = first.declarations[0];
  if (init?.type !== 'AwaitExpression') return;
  const all = init.argument;
  if (first.declarations.length !== 1 || all.type !== 'CallExpression' || all.callee.type !== 'MemberExpression' ||
      all.callee.object.type !== 'Identifier' || all.callee.object.name !== 'Promise' || all.callee.computed ||
      all.callee.property.type !== 'Identifier' || all.callee.property.name !== 'all') return invalid();
  const [array] = all.arguments;
  if (all.arguments.length !== 1 || array?.type !== 'ArrayExpression' || !array.elements.length ||
      array.elements.length > 8) return invalid();
  const bindings = id.type === 'Identifier' ? id.name : id.type === 'ArrayPattern' ?
    id.elements.map((item) => item?.type === 'Identifier' ? item.name : invalid()) : invalid();
  if (typeof bindings === 'string' ? reserved.has(bindings) :
    bindings.length !== array.elements.length || bindings.some((name) => reserved.has(name))) return invalid();

  const calls = array.elements.map((call) => {
    if (call?.type !== 'CallExpression' || call.callee.type !== 'Identifier' || call.arguments.length > 1) return invalid();
    const input = call.arguments[0];
    if (input && input.type !== 'ObjectExpression') return invalid();
    const entries = (input?.properties ?? []).map((field) => {
      if (field.type !== 'Property' || field.computed || field.kind !== 'init' || field.value.type !== 'Literal' ||
          typeof field.value.value !== 'string') return invalid();
      const key = field.key.type === 'Identifier' ? field.key.name : field.key.type === 'Literal' && field.key.value;
      if (typeof key !== 'string') return invalid();
      return [key, field.value.value];
    });
    const parsed = callSchema.safeParse({ tool: call.callee.name, input: Object.fromEntries(entries) });
    if (!parsed.success) throw new Error('并发仅支持 inspectPage、listPageScripts、readPageScript 的固定只读参数。');
    return parsed.data;
  });
  return { bindings, calls };
}

export async function executeQueryBatch(calls: QueryCall[], read: (call: QueryCall) => Promise<object>, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const pending = new Map<string, Promise<object>>();
  const results = await Promise.all(calls.map((call) => {
    const key = JSON.stringify(call);
    const existing = pending.get(key);
    if (existing) return existing;
    const result = read(call);
    pending.set(key, result);
    return result;
  }));
  signal?.throwIfAborted();
  return results;
}
