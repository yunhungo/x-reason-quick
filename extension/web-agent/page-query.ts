/**
 * @created 2026-12-14
 * @description 在已过滤的网页观察数据上解释只读 JavaScript 查询，仅输出选取的结果
 * @author yunhungo
 */
import type { Expression } from 'acorn';
import type { JSONValue } from 'ai';
import { forbidden, preparePageQuery, reserved, unsupported } from './page-query-plan';
import type { PageQuery } from './page-query-plan';

export { preparePageQuery, queryLength } from './page-query-plan';

const excess = '查询量过大，请缩小选择器范围或用 slice 限制结果。';
// Method existence checks are truthy, but never expose native functions.
const arrayMethods = new Map(['map', 'filter', 'find', 'some', 'every', 'reduce', 'sort', 'toSorted', 'slice', 'indexOf', 'includes']
  .map((name) => [name, Symbol(name)]));
const invalid = (): never => { throw new Error(unsupported); };

function number(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return invalid();
  return value;
}

function property(value: unknown, name: string) {
  if (forbidden.has(name)) return invalid();
  if (typeof value === 'string' || Array.isArray(value)) {
    if (name === 'length') return value.length;
    if (Array.isArray(value) && arrayMethods.has(name)) return arrayMethods.get(name);
    if (/^(0|[1-9]\d*)$/.test(name)) return value[Number(name)] as unknown;
    return invalid();
  }
  if (value === null || typeof value !== 'object') return invalid();
  return Object.hasOwn(value, name) ? (value as Record<string, unknown>)[name] : undefined;
}

// Bound the expanded result, including objects that share the same nested arrays.
function resultValue(result: unknown, requireValues: boolean): JSONValue {
  let remaining = 12_000;
  const serialized = JSON.stringify(result, (key, value: unknown) => {
    if (requireValues && (value === undefined || typeof value === 'symbol'))
      throw new Error('有字段缺少填写值，请检查字段映射。');
    remaining -= key.length + 2 + (typeof value === 'string' ? value.length : 0);
    if (remaining < 0) throw new Error(excess);
    if (typeof value === 'number') number(value);
    return value;
  });
  if (!serialized) throw new Error('查询没有返回值，请检查字段。');
  if (serialized.length > 12_000) throw new Error(excess);
  return JSON.parse(serialized);
}

type Bindings = Map<string, unknown>;

// All expressions run locally against data. Only the preplanned reads below
// can refer to the page, and none of them calls live DOM methods.
export function querySnapshot(script: string | PageQuery, page: object, groups?: number[][],
  { results, requireValues = false }: { results?: object[]; requireValues?: boolean } = {}): { result: JSONValue } | { error: string } {
  const query = typeof script === 'string' ? preparePageQuery(script) : script;
  if ('error' in query) return query;
  const { reads } = query;
  const elements: unknown[] = 'elements' in page && Array.isArray(page.elements) ? page.elements : [];
  const selected = new Map(query.selectors.map((css, i) => [css, groups?.[i]?.map((index) => elements[index])]));
  const pageRows = new Set(elements);
  if (query.batch && results?.length !== query.batch.calls.length) return { error: '并发查询缺少读取结果。' };
  for (const item of results ?? []) {
    if ('elements' in item && Array.isArray(item.elements)) for (const row of item.elements) pageRows.add(row);
  }
  let work = 50_000;
  function charge(units = 1) {
    work -= units;
    if (work < 0) throw new Error(excess);
  }
  function run(node: Expression, env: Bindings, depth = 0): unknown {
    charge();
    if (depth > 36) return invalid();
    const read = (child: Expression) => run(child, env, depth + 1);
    const access = reads.get(node);
    if (typeof access === 'string') return property(page, access);
    if (access) {
      const matches = selected.get(access.css) ?? invalid();
      return access.first ? matches[0] ?? null : matches;
    }
    switch (node.type) {
      case 'Literal':
        if (node.value === null || ['boolean', 'string', 'number'].includes(typeof node.value)) return node.value;
        return invalid();
      case 'Identifier':
        if (!env.has(node.name)) return invalid();
        return env.get(node.name);
      case 'ChainExpression': return read(node.expression);
      case 'MemberExpression': {
        if (node.object.type === 'Super' || node.property.type === 'PrivateIdentifier') return invalid();
        const object = read(node.object);
        if (node.optional && object == null) return undefined;
        const name = node.computed ? read(node.property) : node.property.type === 'Identifier' && node.property.name;
        if (typeof name !== 'string' && typeof name !== 'number') return invalid();
        if (pageRows.has(object)) {
          if (name === 'textContent') return property(object, 'innerText');
          if (name === 'value' || name === 'innerHTML' || name === 'outerHTML')
            throw new Error('仅提供过滤后的元素字段，请用 name 读取可见标签。');
        }
        return property(object, String(name));
      }
      case 'ObjectExpression': {
        const entries: [string, unknown][] = [];
        for (const field of node.properties) {
          if (field.type !== 'Property' || field.method || field.kind !== 'init' || field.computed) return invalid();
          const key = field.key.type === 'Identifier' ? field.key.name : field.key.type === 'Literal' && field.key.value;
          if (typeof key !== 'string' || forbidden.has(key) || entries.some(([name]) => name === key)) return invalid();
          entries.push([key, read(field.value)]);
        }
        return Object.fromEntries(entries);
      }
      case 'ArrayExpression': {
        const values: unknown[] = [];
        for (const part of node.elements) {
          if (!part) return invalid();
          if (part.type !== 'SpreadElement') {
            values.push(read(part));
            continue;
          }
          const items = read(part.argument);
          if (!Array.isArray(items)) return invalid();
          charge(items.length);
          values.push(...items);
        }
        return values;
      }
      case 'ConditionalExpression': return read(node.test) ? read(node.consequent) : read(node.alternate);
      case 'LogicalExpression': {
        const left = read(node.left);
        if (node.operator === '&&') return left && read(node.right);
        if (node.operator === '||') return left || read(node.right);
        return left ?? read(node.right);
      }
      case 'UnaryExpression': {
        const value = read(node.argument);
        if (node.operator === '!') return !value;
        if (node.operator === '-') return -number(value);
        if (node.operator === '+' && (typeof value === 'string' || typeof value === 'number')) return number(+value);
        return invalid();
      }
      case 'BinaryExpression': {
        if (node.left.type === 'PrivateIdentifier') return invalid();
        const a = read(node.left);
        const b = read(node.right);
        if (node.operator === '===') return a === b;
        if (node.operator === '!==') return a !== b;
        if (node.operator === '+' && typeof a === 'string' && typeof b === 'string') {
          charge(a.length + b.length);
          return a + b;
        }
        switch (node.operator) {
          case '+': return number(a) + number(b);
          case '-': return number(a) - number(b);
          case '*': return number(a) * number(b);
          case '/': return number(a) / number(b);
          case '<': return number(a) < number(b);
          case '<=': return number(a) <= number(b);
          case '>': return number(a) > number(b);
          case '>=': return number(a) >= number(b);
          default: return invalid();
        }
      }
      case 'CallExpression': {
        const member = node.callee;
        if (member.type !== 'MemberExpression' || member.computed || member.property.type !== 'Identifier' ||
            member.object.type === 'Super' || node.arguments.length > 2) return invalid();
        const method = member.property.name;
        const [first, second] = node.arguments;
        const arg = (input: typeof first) => input.type === 'SpreadElement' ? invalid() : read(input);
        if (member.object.type === 'Identifier' && member.object.name === 'Array' && method === 'from' && first && !second) {
          const items = arg(first);
          if (!Array.isArray(items)) return invalid();
          charge(items.length);
          return items.slice();
        }
        const value = read(member.object);
        if (typeof value === 'string') {
          charge(value.length);
          if (!first && method === 'trim') return value.trim();
          if (!first && method === 'toLowerCase') return value.toLowerCase();
          if (!first && method === 'toUpperCase') return value.toUpperCase();
          if (method === 'slice') return value.slice(first && number(arg(first)), second && number(arg(second)));
          if (!first || second) return invalid();
          const term = arg(first);
          if (typeof term !== 'string') return invalid();
          if (method === 'includes') return value.includes(term);
          if (method === 'startsWith') return value.startsWith(term);
          if (method === 'endsWith') return value.endsWith(term);
          return invalid();
        }
        if (!Array.isArray(value)) return invalid();
        const rows: unknown[] = value;
        charge(rows.length);
        if (method === 'slice') return rows.slice(first && number(arg(first)), second && number(arg(second)));
        if (method === 'indexOf' && first && !second) return rows.indexOf(arg(first));
        if (method === 'includes' && first && !second) return rows.includes(arg(first));
        if (first?.type !== 'ArrowFunctionExpression' || first.async || first.body.type === 'BlockStatement' ||
            (method === 'reduce' ? !second : Boolean(second))) return invalid();
        const body = first.body;
        const params = first.params.map((param) => param.type === 'Identifier' && !reserved.has(param.name) ? param.name : invalid());
        const local = new Map(env);
        const apply = (...values: unknown[]) => {
          for (const [index, key] of params.entries()) local.set(key, values[index]);
          return run(body, local, depth + 1);
        };
        switch (method) {
          case 'map': return rows.map(apply);
          case 'filter': return rows.filter(apply);
          case 'find': return rows.find(apply);
          case 'some': return rows.some(apply);
          case 'every': return rows.every(apply);
          case 'reduce': return rows.reduce(apply, arg(second));
          case 'sort': case 'toSorted': return rows.slice().sort((a, b) => number(apply(a, b)));
          default: return invalid();
        }
      }
      default: return invalid();
    }
  }
  try {
    const env: Bindings = new Map<string, unknown>([['page', page], ['undefined', undefined]]);
    if (query.batch && results) {
      const { bindings } = query.batch;
      if (typeof bindings === 'string') env.set(bindings, results);
      else bindings.forEach((name, index) => env.set(name, results[index]));
    }
    for (const { name, field, value } of query.steps) {
      const next = run(value, env);
      if (field === undefined) env.set(name, next);
      else Object.defineProperty(env.get(name), field, { value: next, enumerable: true, configurable: true });
    }
    return { result: resultValue(run(query.result, env), requireValues) };
  } catch (error) {
    if (error instanceof TypeError) return { error: '查询结果必须可序列化，不能包含循环引用。' };
    return { error: error instanceof Error && !(error instanceof RangeError) ? error.message : unsupported };
  }
}
