/**
 * @created 2026-12-14
 * @description 将脚本拖放与输入框提及映射到当前网页的本地引用
 * @author yunhungo
 */
export const scriptMime = 'application/x-dsquick-script-id';

export function dragScript(data: DataTransfer, id: string) {
  data.effectAllowed = 'copy';
  data.setData(scriptMime, id);
}

export function scriptMention(text: string, caret: number) {
  const match = /(?:^|[^a-zA-Z0-9_.+@-])@([^@\n]{0,80})$/u.exec(text.slice(0, caret));
  if (!match) return;
  return { from: caret - match[1].length - 1, to: caret, query: match[1].trim().toLowerCase() };
}
