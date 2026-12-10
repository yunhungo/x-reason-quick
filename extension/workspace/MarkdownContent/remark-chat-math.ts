/**
 * @created 2026-12-10
 * @description 为流式分块和 Markdown 渲染注册相同的数学语法
 * @author yunhungo
 */
import { mathFromMarkdown } from 'mdast-util-math';
import { math } from 'micromark-extension-llm-math';
import type { Root } from 'mdast';
import type { Plugin } from 'unified';

export const remarkChatMath: Plugin<[], Root> = function () {
  const data = this.data();
  (data.micromarkExtensions ??= []).push(math({ singleDollarTextMath: true }));
  (data.fromMarkdownExtensions ??= []).push(mathFromMarkdown());
};
