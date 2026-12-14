/**
 * @created 2026-11-24
 * @description 呈现聊天消息、折叠思考过程和单次请求详情
 * @author yunhungo
 */
import { ActionBarPrimitive, MessagePartPrimitive, MessagePrimitive, useAuiState } from '@assistant-ui/react';
import { memo, useState } from 'react';
import { ChatAttachment } from '@/extension/workspace/ChatAttachment/ChatAttachment';
import { ChatTime } from '@/extension/workspace/ChatTime/ChatTime';
import { MarkdownContent } from '@/extension/workspace/MarkdownContent/MarkdownContent';
import { MessageReasoning } from '@/extension/workspace/MessageReasoning/MessageReasoning';
import { MessageSearchActivity } from '@/extension/workspace/MessageSearchActivity/MessageSearchActivity';
import { BrowserTrace } from '@/extension/workspace/BrowserTrace/BrowserTrace';
import { browserToolTitle, browserTracePart } from '@/extension/workspace/browser-trace';
import type { BrowserTrace as BrowserSteps } from '@/extension/workspace/browser-trace';
import { MessageUsagePopover } from '@/extension/workspace/MessageUsagePopover/MessageUsagePopover';
import { WorkspaceIcon } from '@/extension/workspace/WorkspaceIcon/WorkspaceIcon';
import type { MessageMetadata, MessageQuote } from '@/extension/workspace/conversation-history';
import type { ModelPricing } from '@/extension/workspace/pricing';
import { validatedSearchSteps } from '@/extension/workspace/search-activity';
import { citationAnchorsSchema } from '@/extension/workspace/citation-anchors';
import { createCitationSelector } from './message-citation-sources';
import { MessageCitations } from './MessageCitations';
import { MessageQuoteCard } from './MessageQuoteCard';
import { PageScriptCards } from './PageScriptCards';
import './ConversationMessage.scss';

const outcomes: Record<string, string> = { stopped: '已停止', interrupted: '回答中断', length: '已达输出上限', filtered: '回答被服务商过滤' };
const emptyMetadata: MessageMetadata = {};

type Props = {
  role: 'user' | 'assistant';
  pricing: Record<string, ModelPricing>;
  onOpenSettings: () => void;
  onJumpQuote?: (quote: MessageQuote) => void;
};

export const ConversationMessage = memo(function ConversationMessage({ role, pricing, onOpenSettings, onJumpQuote }: Props) {
  const messageId = useAuiState((s) => s.message.id);
  const isLast = useAuiState((s) => s.message.isLast);
  // The transcript adapter supplies validated custom metadata.
  const quotes = useAuiState((s) => role === 'user' ? s.message.metadata.custom.quotes as MessageMetadata['quotes'] : undefined);
  const pageScripts = useAuiState((s) => role === 'assistant' ? s.message.metadata.custom.pageScripts as MessageMetadata['pageScripts'] : undefined);
  const browserSteps = useAuiState((s) => role === 'assistant' ? s.message.metadata.custom.browserSteps as BrowserSteps | undefined : undefined);
  const createdAt = useAuiState((s) => s.message.metadata.custom.createdAt);
  const searchUnavailable = useAuiState((s) => s.message.metadata.custom.searchUnavailable === true);
  const contextStart = useAuiState((s) => s.message.metadata.custom.contextStart === true);
  const outcome = useAuiState((s) => s.message.metadata.custom.outcome);
  const noSearchSources = useAuiState((s) => s.message.metadata.custom.searchRequested === true &&
    !s.message.content.some((part) => part.type === 'source') &&
    !validatedSearchSteps(s.message.metadata.custom.searchSteps)?.some((step) =>
      Boolean(step.sources?.length || (step.status === 'completed' && step.url))));
  const running = useAuiState((s) => s.message.status?.type === 'running' || (s.message.isLast && s.thread.isRunning));
  // The transcript adapter already validates custom metadata. Read full usage only when the reply finishes.
  const info = useAuiState((s) => role === 'assistant' && s.message.status?.type !== 'running'
    ? s.message.metadata.custom as MessageMetadata : emptyMetadata);
  const copied = useAuiState((s) => s.message.isCopied);
  const hasAnswer = useAuiState((s) => s.message.content.some((part) => part.type === 'text' && Boolean(part.text.trim())));
  const user = role === 'user';
  const [showSteps, setShowSteps] = useState(false);
  const lastStep = browserSteps?.at(-1);
  const waiting = lastStep?.state === 'waiting';
  const hasPlan = browserSteps?.some((step) => step.plan);
  const traceLabel = showSteps ? '收起记录' : waiting && hasPlan ? '查看计划' : '操作记录';
  const pendingOnly = waiting && !hasPlan && !hasAnswer && !pageScripts?.length;
  const [selectCitations] = useState(createCitationSelector);
  const citations = useAuiState((s) => selectCitations(s.message.content));
  const body = <div className='message-body'>
      {!user && <MessageSearchActivity />}
      <MessagePrimitive.Parts>
      {({ part }) => {
        if (part.type === 'data' && part.name === browserTracePart) {
          return <BrowserTrace items={part.data as BrowserSteps} />;
        }
        if (part.type === 'reasoning' && !user) {
          return <MessageReasoning text={part.text} streaming={part.status.type === 'running'} />;
        }
        if (part.type !== 'text') return null;
        if (user) return <p className='user-text'><MessagePartPrimitive.Text /></p>;
        const anchors = part.providerMetadata?.dsquickCitations?.anchors;
        return <MarkdownContent text={part.text} streaming={part.status.type === 'running'} citations={citations}
          citationAnchors={anchors === undefined ? undefined : citationAnchorsSchema.safeParse(anchors).data} />;
      }}
    </MessagePrimitive.Parts>
  </div>;

  return <MessagePrimitive.Root className='conversation-message' role='group' aria-label={user ? '你' : '助手'}
    data-role={role} data-message-id={messageId} data-settled={!running || undefined} tabIndex={-1}
    data-trace-open={showSteps || undefined} data-pending-only={pendingOnly || undefined}>
    {user && <div className='chat-files message-files'><MessagePrimitive.Attachments>{() => <ChatAttachment />}</MessagePrimitive.Attachments></div>}
    {user ? <div className='user-message-content'>
      {quotes && quotes.length > 0 && <div className='message-quotes' role='group' aria-label='引用内容'>
        {quotes.map((quote, index) => <MessageQuoteCard key={index} quote={quote} onJump={onJumpQuote} />)}
      </div>}
      {body}
    </div> : body}
    {!user && hasAnswer && <MessageCitations citations={citations} />}
    {!user && (isLast || pageScripts?.length) ? <PageScriptCards messageId={messageId} drafts={pageScripts} /> : null}
    {browserSteps?.map(({ id, screenshot, showInReply }) => screenshot && showInReply ? <figure key={id} className='page-screenshot'>
      <img src={screenshot} alt='网页截图' />
    </figure> : null)}
    <footer className='message-meta'>
      {lastStep && running && lastStep.state === 'running' && <span role='status' className='browser-trace-progress'>
        正在{browserToolTitle(lastStep.tool)}…
      </span>}
      {lastStep && !running && !pendingOnly && <button type='button' className='quiet-control browser-trace-toggle'
        aria-expanded={showSteps} onClick={(event) => {
          const button = event.currentTarget;
          setShowSteps(!showSteps);
          if (!showSteps) requestAnimationFrame(() => {
            const feed = button.closest('.conversation-feed');
            const anchor = button.closest('.conversation-message');
            const boundary = feed?.querySelector('.composer-prompt, .web-script-save, .resume-task') ?? feed?.querySelector('.composer-shell');
            if (!feed || !anchor || !boundary) return;
            const covered = button.getBoundingClientRect().bottom - boundary.getBoundingClientRect().top;
            const available = anchor.getBoundingClientRect().top - (feed.querySelector('.conversation-bar')?.getBoundingClientRect().bottom ?? 0);
            if (covered > 0 && available > 0) feed.scrollBy(0, Math.min(covered + 12, available));
          });
        }}>{traceLabel}<WorkspaceIcon name='chevron-down' /></button>}
      {!lastStep && typeof createdAt === 'number' && <ChatTime value={createdAt} />}
      {searchUnavailable && <span>当前接口不支持搜索，本条为普通回复</span>}
      {noSearchSources && !running && <span>服务未返回搜索来源</span>}
      {contextStart && <span>上下文从此开始</span>}
      {typeof outcome === 'string' && <span>{outcomes[outcome]}</span>}
      {!user && !running && !waiting && <ActionBarPrimitive.Root className='message-actions' hideWhenRunning>
        {hasAnswer && <ActionBarPrimitive.Copy className='message-copy icon-control quiet-control'
          aria-label={copied ? '已复制' : '复制回复'} title={copied ? '已复制' : '复制回复'}>
          <WorkspaceIcon name={copied ? 'check' : 'copy'} />
        </ActionBarPrimitive.Copy>}
        <MessageUsagePopover info={info} pricing={pricing} onOpenSettings={onOpenSettings} />
      </ActionBarPrimitive.Root>}
    </footer>
  </MessagePrimitive.Root>;
});
