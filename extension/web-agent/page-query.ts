/**
 * @created 2026-12-14
 * @description 在已过滤的网页观察数据上解释只读 JavaScript 查询，仅输出选取的结果
 * @author yunhungo
 */
import { parse } from 'acorn';
import type { Expression, Program } from 'acorn';
import type { JSONValue } from 'ai';

export const queryLength = 1600;
const unsupported = '只支持 const 和 return、只读字段、数组及字符串查询，不可调用页面 API。';
const excess = '查询量过大，请缩小选择器范围或用 slice 限制结果。';
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
const invalid = (): never => { throw new Error(unsupported); };

function number(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return invalid();
  return value;
}

function property(value: unknown, name: string) {
  if (forbidden.has(name)) return invalid();
  if (typeof value === 'string' || Array.isArray(value)) {
    if (name === 'length') return value.length;
    if (/^(0|[1-9]\d*)$/.test(name)) return value[Number(name)] as unknown;
    return invalid();
  }
  if (value === null || typeof value !== 'object') return invalid();
  return Object.hasOwn(value, name) ? (value as Record<string, unknown>)[name] : undefined;
}

// Bound the expanded result, including objects that share the same nested arrays.
function resultValue(result: unknown): JSONValue {
  let remaining = 12_000;
  const serialized = JSON.stringify(result, (key, value: unknown) => {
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

type PageQuery = { program: Program; selectors: string[] };

// Plan all literal reads before contacting the tab. Even calls inside a map
// reuse the same rows and cannot generate extra page reads at runtime.
export function preparePageQuery(script: string): PageQuery | { error: string } {
  if (!script.trim() || script.length > queryLength) return { error: '请提供简短的 JS 查询。' };
  const selectors = new Set<string>();
  try {
    const program = parse(script, { ecmaVersion: 2022, allowReturnOutsideFunction: true });
    const pending: unknown[] = [program];
    while (pending.length) {
      const node = pending.pop();
      if (!node || typeof node !== 'object') continue;
      if ('type' in node && node.type === 'CallExpression') {
        const { callee, arguments: args } = node as Extract<Expression, { type: 'CallExpression' }>;
        if (callee.type === 'MemberExpression' && !callee.computed && callee.object.type === 'Identifier' &&
            callee.object.name === 'page' && callee.property.type === 'Identifier' && callee.property.name === 'select') {
          const css = args[0]?.type === 'Literal' && args[0].value;
          if (args.length !== 1 || typeof css !== 'string' || !css.trim() || css.length > 220)
            return { error: 'page.select 需要一个固定的 CSS 选择器字符串。' };
          selectors.add(css);
          if (selectors.size > 8) return { error: '请将一次查询合并为最多 8 组选择器。' };
        }
      }
      pending.push(...Object.values(node).reverse());
    }
    return { program, selectors: [...selectors] };
  } catch { return { error: 'JS 查询语法错误，请检查表达式。' }; }
}

// This interpreter has no global scope, dynamic member calls, code generation or mutable bindings.
export function querySnapshot(script: string | PageQuery, page: object, groups?: number[][]): { result: JSONValue } | { error: string } {
  const query = typeof script === 'string' ? preparePageQuery(script) : script;
  if ('error' in query) return query;
  const elements: unknown[] = 'elements' in page && Array.isArray(page.elements) ? page.elements : [];
  const selected = new Map(query.selectors.map((css, i) => [css, groups?.[i]?.map((index) => elements[index])]));
  let work = 50_000;
  function charge(units = 1) {
    work -= units;
    if (work < 0) throw new Error(excess);
  }
  function run(node: Expression, env: Bindings, depth = 0): unknown {
    charge();
    if (depth > 36) return invalid();
    const read = (child: Expression) => run(child, env, depth + 1);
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
        return property(object, String(name));
      }
      case 'ObjectExpression': {
        const entries: [string, unknown][] = [];
        for (const field of node.properties) {
          if (field.type !== 'Property' || field.method || field.kind !== 'init' || field.computed ||
              field.key.type !== 'Identifier' || forbidden.has(field.key.name)) return invalid();
          entries.push([field.key.name, read(field.value)]);
        }
        return Object.fromEntries(entries);
      }
      case 'ArrayExpression':
        return node.elements.map((part) => !part || part.type === 'SpreadElement' ? invalid() : read(part));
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
        const value = read(member.object);
        const [first, second] = node.arguments;
        if (method === 'select' && value === page && first?.type === 'Literal' && typeof first.value === 'string' && !second)
          return selected.get(first.value) ?? invalid();
        const arg = (input: typeof first) => input.type === 'SpreadElement' ? invalid() : read(input);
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
        const params = first.params.map((param) => param.type === 'Identifier' ? param.name : invalid());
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
    const body = query.program.body.slice();
    const env: Bindings = new Map([['page', page]]);
    const last = body.pop();
    for (const statement of body) {
      if (statement.type !== 'VariableDeclaration' || statement.kind !== 'const') return invalid();
      for (const { id, init } of statement.declarations) {
        if (id.type !== 'Identifier' || env.has(id.name) || !init) return invalid();
        env.set(id.name, run(init, env));
      }
    }
    const expression = last?.type === 'ReturnStatement' ? last.argument :
      last?.type === 'ExpressionStatement' ? last.expression : null;
    if (!expression) return invalid();
    return { result: resultValue(run(expression, env)) };
  } catch (error) {
    if (error instanceof SyntaxError) return { error: 'JS 查询语法错误，请检查表达式。' };
    return { error: error instanceof Error && !(error instanceof RangeError) ? error.message : unsupported };
  }
}
