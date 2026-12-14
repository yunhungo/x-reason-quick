/**
 * @created 2026-12-11
 * @description 通知同一来源标签页的面板重新检查 Chrome 临时访问权
 * @author yunhungo
 */
export const sourceTabAccess = 'source-tab-access';

/**
 * @param {unknown} message
 * @param {chrome.runtime.MessageSender} sender
 * @param {number} tabId
 */
export function isSourceTabAccess(message, sender, tabId) {
  return message !== null && typeof message === 'object' && 'type' in message && message.type === sourceTabAccess &&
    'tabId' in message && message.tabId === tabId && sender.id === chrome.runtime.id &&
    (sender.url === chrome.runtime.getURL('controls.html') || sender.url === chrome.runtime.getURL('worker.js'));
}
