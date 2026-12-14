/**
 * @created 2026-11-24
 * @description 复用 assistant-ui 输入框、发送和停止按钮并显示模型控件
 * @author yunhungo
 */
import { ComposerPrimitive, useAui, useAuiEvent, useAuiState } from '@assistant-ui/react';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Ref } from 'react';
import type { Draft } from '@/extension/workspace/Workspace/Workspace';
import type { Connection, ServiceTier, ThinkingLevel } from '@/extension/workspace/config';
import type { DiscoveredModel } from '@/extension/model-catalog.js';
import { ModelMenu } from '@/extension/workspace/ModelMenu/ModelMenu';
import { WorkspaceIcon } from '@/extension/workspace/WorkspaceIcon/WorkspaceIcon';
import { AgentMenu } from '@/extension/workspace/AgentMenu/AgentMenu';
import type { AgentMode, SiteMode } from '@/extension/web-agent/site-policy';
import { ChatAttachment } from '@/extension/workspace/ChatAttachment/ChatAttachment';
import { ThinkingControl } from '@/extension/workspace/ThinkingControl/ThinkingControl';
import { SessionUsagePopover } from '@/extension/workspace/SessionUsagePopover/SessionUsagePopover';
import type { ContextUsage } from '@/extension/workspace/context-budget';
import type { SessionUsage } from '@/extension/workspace/session-usage';
import { StreamSpeedPopover } from '@/extension/workspace/StreamSpeedPopover/StreamSpeedPopover';
import type { StreamSpeed } from '@/extension/workspace/stream-speed';
import type { ComposerQuote } from '@/extension/workspace/quote-reply';
import type { MessageQuote } from '@/extension/workspace/conversation-history';
import type { ScriptReference } from '@/extension/web-agent/script-contract';
import { ComposerQuotes } from './ComposerQuotes';
import './ChatComposer.scss';

type Props = {
  profileId: string;
  profileName: string;
  connection: Connection;
  preferred: Connection;
  catalog: DiscoveredModel[];
  levels: ThinkingLevel[];
  effort: ThinkingLevel;
  canSearch: boolean;
  webSearch: boolean;
  onSearchChange: (enabled: boolean) => void;
  agentBound: boolean;
  agentHost?: string;
  agentEnabled: boolean;
  agentSupported: boolean;
  agentMode: SiteMode;
  onAgentMode: (mode: AgentMode) => Promise<void>;
  onAgentToggle: () => void;
  canAccelerate: boolean;
  serviceTier: ServiceTier;
  connected: boolean;
  locked: boolean;
  running: boolean;
  onPausePageTask?: () => void;
  sessionUsage: SessionUsage;
  contextUsage: ContextUsage;
  speed: StreamSpeed;
  initialDraft?: Draft;
  quotes: ComposerQuote[];
  onRemoveQuote: (id: string) => void;
  onJumpQuote?: (quote: MessageQuote) => void;
  scriptReference?: ScriptReference;
  onRemoveScriptReference: () => void;
  inputRef: Ref<HTMLTextAreaElement>;
  toolbarActions: Element | null;
  onDraftChange: (draft: Draft) => void;
  onSettings: () => void;
  onModelChange: (connection: Connection) => void;
  onEffortChange: (effort: ThinkingLevel) => void;
  onServiceTierChange: (tier: ServiceTier) => void;
};

export const ChatComposer = memo(function ChatComposer({ profileId, profileName, connection, preferred, catalog, levels, effort, connected, locked, running, initialDraft, onDraftChange, toolbarActions,
  canSearch, webSearch, onSearchChange, onSettings, onModelChange, onEffortChange, canAccelerate, serviceTier, onServiceTierChange,
  sessionUsage, contextUsage, speed, quotes, onRemoveQuote, onJumpQuote, inputRef, onPausePageTask,
  agentBound, agentHost, agentEnabled, agentSupported, agentMode, onAgentMode, onAgentToggle, scriptReference, onRemoveScriptReference }: Props) {
  const aui = useAui();
  const singleModelInHeader = toolbarActions && connected && !canAccelerate && profileName === connection.model &&
    preferred.model === connection.model && catalog.every(({ id }) => id === connection.model);
  const text = useAuiState((state) => state.composer.text);
  const attachments = useAuiState((state) => state.composer.attachments);
  const [attachmentError, setAttachmentError] = useState('');
  useAuiEvent('composer.attachmentAddError', ({ reason, message }) => {
    setAttachmentError(reason === 'not-accepted' ? '此聊天支持文本文件和常见图片。' : reason === 'adapter-error' && message.startsWith('文件过大') ? message : '无法读取这个附件，请重新选择。');
  });
  useEffect(() => {
    if (!attachmentError) return;
    const timeout = setTimeout(() => setAttachmentError(''), 5000);
    return () => clearTimeout(timeout);
  }, [attachmentError]);
  const draftToRestore = useRef(initialDraft);
  useLayoutEffect(() => {
    const saved = draftToRestore.current;
    draftToRestore.current = undefined;
    if (!saved) return;
    const composer = aui.composer();
    if (saved.text) composer.setText(saved.text);
    for (const file of saved.files) void composer.addAttachment(file).catch(() => {});
  }, [aui]);
  useEffect(() => onDraftChange({ text, files: attachments.flatMap((item) => item.file ? [item.file] : []), quotes, scriptReference }),
    [text, attachments, quotes, scriptReference, onDraftChange]);
  useLayoutEffect(() => {
    if (!toolbarActions) return;
    async function attach(file: { type: string; data?: string; text?: string; name: string }) {
      const blob = file.data ? await (await fetch(file.data)).blob() : new Blob([file.text ?? ''], { type: 'text/plain' });
      if (slot.attachCapture !== attach) throw new Error('会话已切换，请重新添加附件');
      await aui.composer().addAttachment(new File([blob], file.name, { type: blob.type }));
    }
    const slot = toolbarActions as Element & { attachCapture?: typeof attach };
    slot.attachCapture = attach;
    slot.dispatchEvent(new Event('composer-ready'));
    return () => { delete slot.attachCapture; };
  }, [aui, toolbarActions]);

  return (
    <ComposerPrimitive.Root className='chat-composer'>
      <div className='chat-files composer-attachments'>
        <ComposerPrimitive.Attachments>{() => <ChatAttachment removable />}</ComposerPrimitive.Attachments>
      </div>
      {quotes.length > 0 && <ComposerQuotes quotes={quotes} onRemove={onRemoveQuote} onJump={onJumpQuote} />}
      {scriptReference && <div className='composer-script-reference'>
        <WorkspaceIcon name='script' /><span title={scriptReference.name}>{scriptReference.name}</span>
        <button className='quiet-control icon-control' type='button' disabled={locked} aria-label='移除脚本引用'
          onClick={onRemoveScriptReference}><WorkspaceIcon name='close' /></button>
      </div>}
      <ComposerPrimitive.Input asChild aria-label='消息' placeholder={quotes.length ? '针对引用内容提问…' : '输入消息…'}
        unstable_insertNewlineOnTouchEnter addAttachmentOnPaste={!locked}>
        <textarea ref={inputRef} rows={1} />
      </ComposerPrimitive.Input>
      <div className='composer-toolbar'>
        <ComposerPrimitive.AddAttachment multiple className='icon-control quiet-control' aria-label='添加文件' title='添加文件' disabled={locked}>
          <WorkspaceIcon name='plus' />
        </ComposerPrimitive.AddAttachment>
        {agentBound && <AgentMenu key={agentHost} host={agentHost} enabled={agentEnabled} mode={agentMode}
          disabled={locked || !connected} unsupported={!agentSupported}
          onMode={onAgentMode} onToggle={onAgentToggle} />}
        {canSearch && <button type='button' className='icon-control quiet-control search-toggle'
          aria-label='联网搜索' aria-pressed={webSearch}
          title={webSearch ? '自动联网搜索 · 点击关闭' : '开启自动联网搜索'}
          disabled={locked || !connected} onClick={() => onSearchChange(!webSearch)}>
          <WorkspaceIcon name='globe' />
        </button>}
        <ThinkingControl profileId={profileId} connection={connection} levels={levels} effort={effort}
          disabled={locked || !connected} onChange={onEffortChange} />
        {connected && <SessionUsagePopover usage={sessionUsage} context={contextUsage} onOpenSettings={onSettings} />}
        <StreamSpeedPopover speed={speed} compact={agentEnabled} />
        <div className='composer-actions'>
          {!singleModelInHeader && <ModelMenu connection={connection} preferred={preferred} catalog={catalog} disabled={locked}
            canAccelerate={canAccelerate} serviceTier={serviceTier} onServiceTierChange={onServiceTierChange}
            onModelChange={onModelChange} />}
          {onPausePageTask ? (
            <button type='button' className='composer-pause' aria-label='暂停网页任务' title='暂停网页任务' onClick={onPausePageTask}>
              暂停
            </button>
          ) : running ? (
            <ComposerPrimitive.Cancel className='icon-control composer-stop' aria-label='停止生成' title='停止生成'>
              <WorkspaceIcon name='stop' />
            </ComposerPrimitive.Cancel>
          ) : !connected ? (
            <button type='button' className='composer-connect' onClick={onSettings}>配置聊天</button>
          ) : (
            <ComposerPrimitive.Send className='primary icon-control composer-send' aria-label='发送' title='发送'>
              <WorkspaceIcon name='arrow-up' />
            </ComposerPrimitive.Send>
          )}
        </div>
      </div>
      {attachmentError && <span className='composer-status' role='status'>{attachmentError}</span>}
    </ComposerPrimitive.Root>
  );
});
