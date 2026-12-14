/**
 * @created 2026-12-14
 * @description 识别当前消息中等待授权的网页工具调用
 * @author yunhungo
 */
import type { WorkspaceMessage } from '@/extension/workspace/agent';

const approvalTypes = ['tool-readPage', 'tool-clickPageElement', 'tool-fillPageFields',
  'tool-submitPageForm', 'tool-uploadPageFile', 'tool-managePageTabs', 'tool-handlePageDialog'] as const;
export type PageApproval = Extract<WorkspaceMessage['parts'][number], { type: typeof approvalTypes[number]; state: 'approval-requested' }>;
export function isPageApproval(part: WorkspaceMessage['parts'][number]): part is PageApproval {
  return 'state' in part && part.state === 'approval-requested' && approvalTypes.some((type) => type === part.type);
}
