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
import { browserTracePart } from '@/extension/workspace/browser-trace';
import type { BrowserTrace as BrowserSteps } from '@/extension/workspace/browser-trace';
import { MessageUsagePopover } from '@/extension/workspace/MessageUsagePopover/MessageUsagePopover';
import { WorkspaceIcon } from '@/extension/workspace/WorkspaceIcon/WorkspaceIcon';
import type { MessageMetadata, MessageQuote } from '@/extension/workspace/conversation-history';
import type { ModelPricing } from '@/extension/workspace/pricing';
import { validatedSearchSteps } from '@/extension/workspace/search-activity';
import type { SearchActivityStep } from '@/extension/workspace/search-activity';
import { searchTracePart } from '@/extension/workspace/search-timeline';
import { citationAnchorsSchema } from '@/extension/workspace/citation-anchors';
import { createCitationSelector } from './message-citation-sources';
import { MessageCitations } from './MessageCitations';
import { MessageQuoteCard } from './MessageQuoteCard';
import { PageScriptCards } from './PageScriptCards';
import './ConversationMessage.scss';

const outcomes: Record<string, string> = { stopped: '已停止', interrupted: '回答中断', length: '模型因长度限制停止生成', filtered: '回答被服务商过滤' };
const emptyMetadata: MessageMetadata = {};

type Props = {
  role: 'user' | 'assistant';
  pricing: Record<string, ModelPricing>;
  onOpenSettings: () => void;
  onJumpQuote?: (quote: MessageQuote) => void;
};

export const ConversationMessage = memo(function ConversationMessage({ role, pricing, onOpenSettings, onJumpQuote }: Props) {
  const messageId = useAuiState((s) => s.message.id);
  // The transcript adapter supplies validated custom metadata.
  const quotes = useAuiState((s) => role === 'user' ? s.message.metadata.custom.quotes as MessageMetadata['quotes'] : undefined);
  const reference = useAuiState((s) => role === 'user' ? s.message.metadata.custom.scriptReference as MessageMetadata['scriptReference'] : undefined);
  const pageScripts = useAuiState((s) => role === 'assistant' ? s.message.metadata.custom.pageScripts as MessageMetadata['pageScripts'] : undefined);
  const browserSteps = useAuiState((s) => role === 'assistant' ? s.message.metadata.custom.browserSteps as BrowserSteps | undefined : undefined);
  const createdAt = useAuiState((s) => s.message.metadata.custom.createdAt);
  const searchUnavailable = useAuiState((s) => s.message.metadata.custom.searchUnavailable === true);
  const searchWithoutSteps = useAuiState((s) => s.message.metadata.custom.searchRequested === true &&
    !validatedSearchSteps(s.message.metadata.custom.searchSteps)?.length);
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
  const lastStep = browserSteps?.at(-1);
  const waiting = lastStep?.state === 'waiting' || (!running && lastStep?.state === 'running');
  const unplacedScripts = pageScripts?.filter((draft) => !browserSteps?.some((step) => step.draftId === draft.id));
  const [selectCitations] = useState(createCitationSelector);
  const citations = useAuiState((s) => selectCitations(s.message.content));
  const body = <div className='message-body'>
      <MessagePrimitive.Parts>
      {({ part }) => {
        if (!user && part.type === 'data' && part.name === searchTracePart) {
          return <MessageSearchActivity key={part.id} steps={part.data as SearchActivityStep[]} />;
        }
        if (part.type === 'data' && part.name === browserTracePart) {
          return <BrowserTrace items={part.data as BrowserSteps} drafts={pageScripts} />;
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
    {!user && searchWithoutSteps && <MessageSearchActivity />}
  </div>;

  return <MessagePrimitive.Root className='conversation-message' role='group' aria-label={user ? '你' : '助手'}
    data-role={role} data-message-id={messageId} data-settled={!running || undefined} tabIndex={-1}>
    {user && <div className='chat-files message-files'><MessagePrimitive.Attachments>{() => <ChatAttachment />}</MessagePrimitive.Attachments></div>}
    {user ? <div className='user-message-content'>
      {reference && <span className='user-script-name'><WorkspaceIcon name='script' />{reference.name}</span>}
      {quotes && quotes.length > 0 && <div className='message-quotes' role='group' aria-label='引用内容'>
        {quotes.map((quote, index) => <MessageQuoteCard key={index} quote={quote} onJump={onJumpQuote} />)}
      </div>}
      {body}
    </div> : body}
    {!user && hasAnswer && <MessageCitations citations={citations} />}
    {unplacedScripts && unplacedScripts.length > 0 && <PageScriptCards drafts={unplacedScripts} />}
    <footer className='message-meta'>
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
