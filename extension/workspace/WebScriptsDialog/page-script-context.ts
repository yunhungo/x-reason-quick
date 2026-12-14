/**
 * @created 2026-12-10
 * @description 为消息脚本卡片提供当前页面运行状态和操作
 * @author yunhungo
 */
import { createContext } from 'react';
import type { ScriptDraft } from '@/extension/web-agent/script-contract';
import type { ScriptAction } from '@/extension/workspace/script-tool-actions';
import type { PageScriptControls } from './use-page-scripts';

export type PageScriptContextValue = {
  url: URL | undefined;
  controls: PageScriptControls;
  pendingMessageId?: string;
  pending: ScriptAction[];
  resolve: (id: string) => ScriptDraft | undefined;
  canApprove: boolean;
  run: (draft: ScriptDraft) => Promise<void>;
  save: (draft: ScriptDraft) => void;
  approve: (draft: ScriptDraft, action: ScriptAction) => Promise<void>;
  skip: (action: ScriptAction) => void;
};

export const PageScriptContext = createContext<PageScriptContextValue | null>(null);
