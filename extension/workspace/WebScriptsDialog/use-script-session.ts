/**
 * @created 2026-12-10
 * @description 在同一会话中协调脚本卡片、保存表单和 Agent 调用结果
 * @author yunhungo
 */
import { useCallback, useMemo, useState } from 'react';
import { pageURL, scriptDraftSchema } from '@/extension/web-agent/script-contract';
import type { ScriptDraft } from '@/extension/web-agent/script-contract';
import type { ScriptActionResult } from '@/extension/web-agent/chat-tools';
import type { WorkspaceMessage } from '@/extension/workspace/agent';
import { proposedPageScripts } from '@/extension/workspace/chat-transcript';
import type { PageSource } from '@/extension/workspace/page-source';
import type { ScriptAction } from '@/extension/workspace/script-tool-actions';
import type { PageScriptContextValue } from './page-script-context';
import { usePageScripts } from './use-page-scripts';

type Dialog = { source: PageSource; draft: ScriptDraft; kind: 'save' | 'edit' };
type Complete = (action: ScriptAction, result: ScriptActionResult) => Promise<void>;

export function useScriptSession(source: PageSource | null, messages: WorkspaceMessage[], pending: ScriptAction[],
  canApprove: boolean, complete: Complete) {
  const [editor, setEditor] = useState<Dialog | null>(null);
  const url = useMemo(() => source ? pageURL(source.url) : undefined, [source]);
  const controls = usePageScripts(source);
  const dialog = editor?.source === source ? editor : null;
  const resolve = useCallback((id: string) => {
    const saved = controls.scripts.find((row) => row.id === id);
    if (saved) return scriptDraftSchema.parse(saved);
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      const draft = (message.metadata?.pageScripts ?? proposedPageScripts(message.parts)).find((item) => item.id === id);
      if (draft) return draft;
    }
  }, [controls.scripts, messages]);

  const run = useCallback(async (draft: ScriptDraft, action?: ScriptAction) => {
    const saved = controls.scripts.find((row) => row.id === (draft.base?.id ?? draft.id) && row.code === draft.code);
    const id = saved?.id ?? draft.id;
    const state = await controls.execute(saved ? { kind: 'run', id: saved.id, revision: saved.revision } : { kind: 'preview', script: draft });
    if (action) await complete(action, {
      status: 'applied', scriptId: id, report: state.running.find((item) => item.id === id)?.report, code: draft.code,
    });
  }, [complete, controls.execute, controls.scripts]);
  const edit = useCallback((draft: ScriptDraft) => {
    if (source) setEditor({ source, draft, kind: 'edit' });
  }, [source]);
  const save = useCallback((draft: ScriptDraft) => {
    if (source) setEditor({ source, draft, kind: 'save' });
  }, [source]);
  const skip = useCallback((action: ScriptAction) => {
    void complete(action, { status: 'skipped', scriptId: action.scriptId });
  }, [complete]);
  const close = useCallback(() => setEditor(null), []);
  const saveDraft = useCallback(async (draft: ScriptDraft) => {
    await controls.execute({ kind: 'save', script: draft });
    close();
  }, [close, controls.execute]);
  const approve = useCallback(async (draft: ScriptDraft, action: ScriptAction) => {
    if (!canApprove) throw new Error('来源网页已切换。');
    if (action.tool === 'runPageScript') return run(draft, action);
    const saved = controls.scripts.find((script) => script.id === draft.id && script.code === draft.code);
    if (!saved) await controls.execute({ kind: 'save', script: draft });
    await complete(action, { status: 'saved', scriptId: draft.base?.id ?? draft.id });
  }, [canApprove, complete, controls.execute, controls.scripts, run]);
  const pendingMessageId = pending.length ? messages.at(-1)?.id : undefined;
  const context = useMemo<PageScriptContextValue>(() => ({
    url, controls, pendingMessageId,
    pending, resolve, canApprove, run, save, approve, skip,
  }), [url, controls, pendingMessageId, pending, resolve, canApprove, run, save, approve, skip]);
  return { context, url, controls, dialog, edit, close, saveDraft };
}
