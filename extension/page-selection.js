/**
 * @created 2026-11-10
 * @description 读取用户主动选中的非编辑网页内容
 * @author yunhungo
 */
// This function is serialized by chrome.scripting; keep it self-contained.
export function readPageSelection(expectedUrl, limit = 180000, strict = false) {
  if (expectedUrl && location.href !== expectedUrl)
    throw new Error('来源网页已变化，请从该网页重新打开工作台');
  const selection = window.getSelection();
  if (strict && document.activeElement?.matches('input,textarea,select,[contenteditable]'))
    throw new Error('请在网页正文中选择文字');
  if (!selection || selection.isCollapsed || !selection.rangeCount) return '';
  for (let index = 0; index < selection.rangeCount; index++) {
    const range = selection.getRangeAt(index);
    for (const node of [
      range.startContainer,
      range.endContainer,
      range.commonAncestorContainer,
    ]) {
      const element = node.nodeType === 1 ? node : node.parentElement;
      if (
        element?.isContentEditable ||
        element?.closest('input,textarea,select,[data-dsquick]')
      ) {
        if (strict) throw new Error('请在网页正文中选择文字');
        return '';
      }
    }
  }
  const text = selection.toString().trim();
  if (text.length > limit)
    throw new Error(`选中文字超过 ${limit} 字符，请缩小范围`);
  return text;
}
