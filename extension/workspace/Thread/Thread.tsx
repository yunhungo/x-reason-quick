/**
 * @created 2026-11-27
 * @description 将 assistant-ui 官方 Thread 布局接到扩展的工具栏和输入框
 * @author yunhungo
 */
import { AuiIf, ComposerPrimitive, ThreadPrimitive, useAui } from '@assistant-ui/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { ModelPricing } from '@/extension/workspace/pricing';
import { ConversationMessage } from '@/extension/workspace/ConversationMessage/ConversationMessage';
import { SelectionQuoteBar } from '@/extension/workspace/SelectionQuoteBar/SelectionQuoteBar';
import { WorkspaceIcon } from '@/extension/workspace/WorkspaceIcon/WorkspaceIcon';
import type { MessageQuote } from '@/extension/workspace/conversation-history';
import { browserImageDrag, droppedImageFile, droppedImageURL } from './dropped-image';
import { useThreadFollow } from './use-thread-follow';

// Adapted from assistant-ui's Elements Thread (MIT), with extension-specific composer and status slots.
// Copyright (c) 2026 AgentbaseAI Inc. MIT license terms are reproduced in the project LICENSE.
// https://www.assistant-ui.com/elements/thread
type Props = {
  toolbar: ReactNode;
  composer: ReactNode;
  prompt?: ReactNode;
  children: ReactNode;
  pricing: Record<string, ModelPricing>;
  onOpenSettings: () => void;
  onQuote: (quote: MessageQuote) => void;
  onJumpQuote: (quote: MessageQuote) => void;
  attachmentDisabled: boolean;
  transcriptRef: RefObject<HTMLDivElement | null>;
  quoteJumpActive: boolean;
  quoteDisabled: boolean;
};

export function Thread({ toolbar, composer, prompt, children, pricing, onOpenSettings, onQuote, onJumpQuote, transcriptRef,
  quoteJumpActive, quoteDisabled, attachmentDisabled }: Props) {
  const aui = useAui();
  const { viewport, column, resume } = useThreadFollow(quoteJumpActive);
  const [imageDragging, setImageDragging] = useState(false);
  const [dropError, setDropError] = useState('');
  const current = useRef({ disabled: attachmentDisabled, mounted: true });
  useEffect(() => {
    const state = current.current;
    state.mounted = true;
    return () => { state.mounted = false; };
  }, []);
  useEffect(() => { current.current.disabled = attachmentDisabled; }, [attachmentDisabled]);
  useEffect(() => {
    if (!dropError) return;
    const timer = setTimeout(() => setDropError(''), 4500);
    return () => clearTimeout(timer);
  }, [dropError]);
  const renderMessage = useCallback(({ message }: { message: { role: string } }) =>
    <ConversationMessage role={message.role === 'user' ? 'user' : 'assistant'} pricing={pricing}
      onOpenSettings={onOpenSettings} onJumpQuote={onJumpQuote} />,
  [pricing, onOpenSettings, onJumpQuote]);
  return <ComposerPrimitive.AttachmentDropzone asChild disabled={attachmentDisabled}
    onDragOverCapture={(event) => {
      if (!browserImageDrag(event.dataTransfer)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = attachmentDisabled ? 'none' : 'copy';
      if (!attachmentDisabled) setImageDragging(true);
    }}
    onDragLeaveCapture={(event) => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setImageDragging(false);
    }}
    onDropCapture={(event) => {
      setImageDragging(false);
      const url = droppedImageURL(event.dataTransfer);
      if (!url) return;
      event.preventDefault();
      if (attachmentDisabled) return;
      setDropError('');
      void droppedImageFile(url).then(async (file) => {
        if (current.current.mounted && !current.current.disabled) await aui.composer().addAttachment(file).catch(() => {});
      }, () => { if (current.current.mounted) setDropError('无法读取拖入的图片。'); });
    }}>
  <ThreadPrimitive.Root className='conversation' data-image-dragging={imageDragging && !attachmentDisabled || undefined}>
    <ThreadPrimitive.ViewportProvider>
      <ThreadPrimitive.Viewport className='conversation-feed' ref={viewport} autoScroll={false} scrollToBottomOnRunStart={false}>
        {toolbar}
        <div className='thread-column' ref={column}>
          <AuiIf condition={(s) => s.thread.isEmpty}>
            <div className='conversation-empty'><h1>有什么想聊的？</h1></div>
          </AuiIf>
          <div className='conversation-transcript' ref={transcriptRef} tabIndex={-1}>
            <ThreadPrimitive.Messages>{renderMessage}</ThreadPrimitive.Messages>
            {children}
          </div>
        </div>
      </ThreadPrimitive.Viewport>
      <div className='composer-shell'>
        <div className='composer-float'>
          <ThreadPrimitive.ScrollToBottom behavior='instant' onClick={resume} className='scroll-latest icon-control' aria-label='回到最新消息' title='回到最新消息'>
            <WorkspaceIcon name='chevron-down' />
          </ThreadPrimitive.ScrollToBottom>
          {prompt}
        </div>
        {composer}
        <span className='conversation-drop-hint'>松开添加图片或文件</span>
        {dropError && <p className='conversation-drop-error' role='status'>{dropError}</p>}
      </div>
    </ThreadPrimitive.ViewportProvider>
    {!quoteDisabled && <SelectionQuoteBar transcriptRef={transcriptRef} onQuote={onQuote} />}
  </ThreadPrimitive.Root>
  </ComposerPrimitive.AttachmentDropzone>;
}
