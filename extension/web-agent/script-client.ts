/**
 * @created 2026-12-10
 * @description 连接脚本管理界面与扩展后台并按需申请当前站点权限
 * @author yunhungo
 */
import { hostPermission, pageURL } from './script-contract';
import { scriptMessageType, scriptReplySchema } from './script-protocol';
import type { ScriptCommand } from './script-protocol';
import type { PageTarget } from './page-target';

export async function scriptCommand(target: PageTarget, command: ScriptCommand) {
  const response: unknown = await chrome.runtime.sendMessage({ type: scriptMessageType, target, command });
  const parsed = scriptReplySchema.safeParse(response);
  if (!parsed.success) throw new Error('网页脚本服务不可用，请重新打开 ReasonQuick。');
  if (!parsed.data.ok) throw new Error(parsed.data.error);
  return parsed.data.state;
}

export async function requestAutoRun(url: string) {
  const page = pageURL(url);
  if (!page || !await chrome.permissions.request({ origins: [hostPermission(page)] })) {
    throw new Error('自动运行需要此网站的访问权限。');
  }
}
