/**
 * @created 2026-12-10
 * @description 将受限的 JavaScript 网页调用解析为可验证的本地样式操作
 * @author yunhungo
 */
import { parse } from 'acorn';
import type { Expression, PrivateIdentifier, SpreadElement } from 'acorn';
import { codeLimit, ruleLimit, styleProperties } from './script-contract';
import type { PageRule, StyleProperty } from './script-contract';

const properties = new Set<string>(styleProperties);

function styleProperty(node: Expression): StyleProperty {
  const name = node.type === 'Identifier' ? node.name : stringLiteral(node);
  if (!properties.has(name)) throw new Error(`暂不支持 CSS 属性「${name}」。`);
  return name as StyleProperty;
}

function stringLiteral(node: Expression | PrivateIdentifier | SpreadElement) {
  if (node.type !== 'Literal' || typeof node.value !== 'string') throw new Error('选择器和样式值须使用字符串。');
  return node.value;
}

function parseRule(statement: ReturnType<typeof parse>['body'][number]): PageRule {
  if (statement.type !== 'ExpressionStatement') throw new Error('每行应是 page.hide() 或 page.style() 调用。');
  const { expression } = statement;
  if (expression.type !== 'CallExpression' || expression.optional || expression.callee.type !== 'MemberExpression') {
    throw new Error('每行应是 page.hide() 或 page.style() 调用。');
  }
  const { object, property, computed, optional } = expression.callee;
  if (computed || optional || object.type !== 'Identifier' || object.name !== 'page' || property.type !== 'Identifier') {
    throw new Error('使用 page.hide() 或 page.style()。');
  }
  const [target, options] = expression.arguments;
  if (!target) throw new Error('缺少 CSS 选择器。');
  const selector = stringLiteral(target).trim();
  if (!selector || selector.length > 360 || /[{};]|\/\*|::/.test(selector)) throw new Error('请选择有效的 CSS 元素选择器。');
  if (property.name === 'hide' && expression.arguments.length === 1) {
    return { selector, styles: [['display', 'none']], hide: true };
  }
  if (property.name !== 'style' || expression.arguments.length !== 2 || options?.type !== 'ObjectExpression') {
    throw new Error('使用 page.style(选择器, { CSS 属性: 字符串 })。');
  }
  if (options.properties.length < 1 || options.properties.length > 24) throw new Error('每条规则可设置 1 到 24 项样式。');
  const styles: PageRule['styles'] = options.properties.map((prop) => {
    if (prop.type !== 'Property' || prop.computed || prop.method || prop.shorthand || prop.kind !== 'init') {
      throw new Error('样式对象须使用直接写出的属性和值。');
    }
    const key = styleProperty(prop.key);
    const value = stringLiteral(prop.value).trim();
    if (!value || value.length > 240 || /[{};!\\]|\/\*|\b(?:url|src|attr|var|(?:-webkit-)?image-set)\s*\(/i.test(value)) {
      throw new Error(`CSS 属性「${key}」的值不受支持。`);
    }
    return [key, value];
  });
  return { selector, styles, ...(styles.some(([key, value]) => key === 'display' && /^none$/i.test(value) ||
    key === 'visibility' && /^(hidden|collapse)$/i.test(value)) && { hide: true as const }) };
}

export function parsePageScript(code: string): PageRule[] {
  if (!code.trim() || code.length > codeLimit) throw new Error(`请输入 1 到 ${codeLimit} 字符的网页脚本。`);
  let program: ReturnType<typeof parse>;
  try {
    program = parse(code, { ecmaVersion: 2022, sourceType: 'script' });
  } catch {
    throw new Error('JavaScript 语法无效，请检查引号、逗号和括号。');
  }
  const statements = program.body.filter(({ type }) => type !== 'EmptyStatement');
  if (!statements.length || statements.length > ruleLimit) throw new Error(`每个脚本需要 1 到 ${ruleLimit} 条规则。`);
  return statements.map(parseRule);
}
