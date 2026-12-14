/**
 * @created 2026-11-24
 * @description 将聊天流传输绑定到当前会话、凭据和搜索状态
 * @author yunhungo
 */
import { DirectChatTransport } from 'ai';
import type { ChatTransport } from 'ai';
import { loadApiConnection } from '@/extension/api-keys.js';
import { contextMessages, lastUserIndex } from './request-context';
import type { ContextUsage } from './context-budget';
import { requestError } from './request-error';
import { requestUsage, sumUsage, tokenCount, usageFields } from './request-usage';
import type { UsageField } from './request-usage';
import { supportsPageSelection, webSearchMode } from './provider-capabilities';
import { createAgent } from './tool-loop-agent';
import type { RequestOptions, WorkspaceMessage } from './tool-loop-agent';
import { createStreamSpeed, estimateStreamTokens } from './stream-speed';
import { createSearchActivity, SearchActivityBatch, searchActivityUpdate, searchURLSchema } from './search-activity';
import { createSearchCursor } from './search-timeline';
import { responsesSearchStart } from './search-compatibility';
import { createDeepSeekFileCache } from './deepseek-files';
import { messageQuotesSchema } from './conversation-history';
import { formatQuotedPrompt } from './quote-reply';
import { pageURL, matchesPage } from '@/extension/web-agent/script-contract';
import { proposedPageScripts } from './chat-transcript';
import { createPageCapabilities, pageToolNames } from '@/extension/web-agent/page-capabilities';
import { createBrowserTask, taskContinuation } from '@/extension/web-agent/browser-task';
import type { BrowserCheckpoint } from '@/extension/web-agent/browser-task';
import { createPageTabs } from '@/extension/web-agent/page-tabs';
import type { PageFile } from '@/extension/web-agent/page-form';

export { createAgent };
export type { WorkspaceMessage };

export function transportMessages(messages: WorkspaceMessage[], options: RequestOptions, webSearch: boolean) {
  const { provider } = options.connection;
  const pageToolEnabled = options.usePageSelection && options.source !== null && supportsPageSelection(provider, options.effort);
  const agentPage = options.useWebAgent && options.source && supportsPageSelection(provider, options.effort)
    ? pageURL(options.source.url) : undefined;
  const hostedSearch = webSearch && webSearchMode(options.connection) === 'tool';
  const context = contextMessages(messages);
  const start = lastUserIndex(context);
  const previous = options.browserContext?.drafts;
  const showDrafts = options.browserContext?.capabilities?.showDrafts ?? true;
  return context.flatMap((message, index): WorkspaceMessage[] => {
    if (message.role === 'user' && message.metadata) {
      const { quotes, scriptReference, pageExcerpt, quickPage, ...metadata } = message.metadata;
      if (quickPage && index === start) {
        if (!pageExcerpt) throw new Error('网页内容已失效，请在目标网页新建会话后重试。');
        return [{ ...message, metadata, parts: [...message.parts, { type: 'text', text: pageExcerpt }] }];
      }
      const validated = messageQuotesSchema.parse(quotes);
      const reference = agentPage && index === start && scriptReference && matchesPage(scriptReference, agentPage)
        ? `用户指定的网页脚本 ${JSON.stringify({ name: scriptReference.name, scriptId: scriptReference.id })}` : '';
      const prompt = [formatQuotedPrompt(validated ?? []), reference].filter(Boolean).join('\n\n');
      if (!prompt) return [{ ...message, metadata }];
      const questionIndex = message.parts.findIndex((part) => part.type === 'text' && !part.providerMetadata?.dsquick);
      const parts: WorkspaceMessage['parts'] = questionIndex < 0
        ? [{ type: 'text', text: prompt }, ...message.parts]
        : message.parts.map((part, index) => index === questionIndex && part.type === 'text'
          ? { ...part, text: `${prompt}\n\n${part.text}` } : part);
      return [{ ...message, metadata, parts }];
    }
    if (message.role !== 'assistant') return [message];
    const canKeepPageTools = Boolean(agentPage && index > start);
    let retainedPageTools = false;
    const parts = message.parts.filter((part) => {
      if (part.type === 'tool-readPage') return pageToolEnabled && (!agentPage || canKeepPageTools);
      if (pageToolNames.some((name) => part.type === `tool-${name}`)) {
        retainedPageTools ||= canKeepPageTools;
        return canKeepPageTools;
      }
      if (part.type === 'tool-web_search') return hostedSearch && start >= 0 && index > start;
      return true;
    });
    const drafts = agentPage && !retainedPageTools ? (message.metadata?.pageScripts ?? proposedPageScripts(message.parts)).filter((draft) =>
      matchesPage(draft, agentPage)) : [];
    for (const draft of drafts) previous?.set(draft.id, draft);
    if (drafts.length && showDrafts) parts.push({ type: 'text', text: `先前为此页面提议的脚本：\n${JSON.stringify(drafts.map(({ id, name }) => ({ id, name })))}` });
    if (!parts.length) return [];
    const { searchSteps: _localSteps, pageScripts: _localScripts, browserSteps: _localBrowserSteps, ...metadata } = message.metadata ?? {};
    return [{ ...message, metadata, parts }];
  });
}

type AgentTransport = ChatTransport<WorkspaceMessage> & {
  resetSearchCapability(): void;
  resumeBrowserTask(task: BrowserCheckpoint): void;
  pauseBrowserTask(): void;
  finishBrowserTask(event: { question?: string; message?: WorkspaceMessage; paused: boolean; interrupted: boolean;
    awaiting: boolean; hasAnswer: boolean; script?: 'delivered' | 'declined' }): Promise<void>;
  keepBrowserFiles(messageId: string, files: PageFile[]): void;
};

export function createTransport(currentOptions: () => RequestOptions, speed = createStreamSpeed()): AgentTransport {
  const deepSeekFileCache = createDeepSeekFileCache();
  // Scope a short-lived negative result to this chat and exact request configuration.
  let rejected: { scope: string; until: number } | undefined;
  let browser: RequestOptions['browserContext'];
  let continuation: BrowserCheckpoint | undefined;
  let guidance: { id: string; text: string } | undefined;
  let selectedFiles: { id: string; files: PageFile[] } | undefined;
  return {
    resetSearchCapability() { rejected = undefined; },
    resumeBrowserTask(task) { continuation = task; },
    pauseBrowserTask() { void browser?.task?.pause(); },
    async finishBrowserTask({ question, message, script, ...event }) {
      const { task, session } = browser ?? {};
      if (!task || task.id !== question) return;
      const tools = message?.role === 'assistant' ? message.parts.filter((part) =>
        'state' in part && pageToolNames.some((name) => part.type === 'tool-' + name)) : [];
      const declined = script === 'declined' || tools.some((part) => 'state' in part && (part.state === 'output-denied' ||
        ('approval' in part && part.approval?.approved === false)));
      const last = tools.at(-1);
      const output = last && 'output' in last ? last.output : undefined;
      const failed = Boolean(last && 'state' in last && (last.state === 'output-error' ||
        output && typeof output === 'object' && ('error' in output || 'status' in output && output.status === 'skipped')));
      if (session && !event.paused && !event.awaiting && !event.interrupted) {
        await task.observe((check) => session.verify(check));
      }
      await task.finish({ ...event, declined, failed });
    },
    keepBrowserFiles(id, files) { selectedFiles = { id, files }; },
    async sendMessages(messageOptions) {
      const question = messageOptions.messages[lastUserIndex(messageOptions.messages)];
      const current = currentOptions();
      const options = question?.metadata?.quickPage
        ? { ...current, webSearch: false, useWebAgent: false, usePageSelection: false } : current;
      const scope = JSON.stringify([options.keyId, options.baseURL, options.connection.provider, options.connection.model,
        options.effort, options.serviceTier, options.usePageSelection, Boolean(options.useWebAgent)]);
      const searchMode = options.webSearch && webSearchMode(options.connection);
      let unavailable = Boolean(searchMode && rejected?.scope === scope && rejected.until > Date.now());
      const connection = await loadApiConnection(options.connection.provider, options.keyId, options.baseURL);
      if (!connection) throw new Error('API 配置或访问权限已变更，请检查聊天设置后重试。');
      const describeError = (error: unknown) => requestError(error, options.connection, connection.baseURL);
      let speedRun: ReturnType<typeof speed.begin> | undefined;
      const signal = messageOptions.abortSignal;
      const stopSpeed = () => { finishSpeed(); };
      function finishSpeed(outputTokens?: number) {
        signal?.removeEventListener('abort', stopSpeed);
        return speedRun?.finish(outputTokens);
      }
      try {
        const webSearch = Boolean(searchMode && !unavailable);
        if (options.source && options.useWebAgent && question?.role === 'user') {
          if (browser?.task?.id !== question.id || messageOptions.trigger === 'regenerate-message') {
            const text = question.parts.flatMap((part) => part.type === 'text' && !part.providerMetadata?.dsquick ? [part.text] : []).join('\n');
            const task = createBrowserTask(options.keyId, options.source, messageOptions.chatId, question.id, text, continuation);
            const files = selectedFiles?.id === question.id && selectedFiles.files.length ? selectedFiles.files :
              question.parts.flatMap((part) => part.type === 'file' && part.filename
                ? [{ filename: part.filename, url: part.url, mediaType: part.mediaType }] : []);
            browser = {
              task, files, drafts: new Map(),
              capabilities: createPageCapabilities(task.get().objective, Boolean(question.metadata?.scriptReference), files.length > 0, text),
              tabs: createPageTabs(options.source, task.get().tabs, task.setTabs),
            };
            guidance = continuation && continuation.origin === task.get().origin && continuation.conversationId === messageOptions.chatId
              ? { id: question.id, text: taskContinuation(continuation) } : undefined;
            continuation = undefined;
          }
          const latest = messageOptions.messages.at(-1);
          if (latest?.role === 'assistant' && latest.parts.some((part) => part.type === 'tool-savePageScript'))
            browser?.capabilities?.closeSave();
          await browser?.task?.start();
        } else {
          browser = undefined;
          guidance = undefined;
          continuation = undefined;
        }
        let startedAt = Date.now();
        let segment: ReturnType<typeof requestUsage> | undefined;
        let searchCalls: number | undefined;
        const previous = messageOptions.messages.at(-1);
        // A tool approval resumes the same UI message. Keep its usage, never an earlier answer or regeneration.
        const prior = browser && messageOptions.trigger !== 'regenerate-message' && previous?.role === 'assistant' &&
          previous.metadata?.model === options.connection.model && previous.metadata.provider === options.connection.provider
          ? previous.metadata : undefined;
        const resumed = messageOptions.trigger !== 'regenerate-message' && previous?.role === 'assistant' ? previous : undefined;
        const cursor = webSearch ? createSearchCursor(resumed) : undefined;
        const activity = createSearchActivity(resumed?.metadata?.searchSteps, cursor?.locate);
        let published = activity.steps;
        let reportedSearch = false;
        function activityMetadata(evidence = false) {
          const stepsChanged = activity.steps !== published;
          if (!stepsChanged && (!evidence || reportedSearch)) return;
          reportedSearch = true;
          published = activity.steps;
          return { searchRequested: true as const, ...(stepsChanged && { searchSteps: published }) };
        }
        const messages = transportMessages(messageOptions.messages, { ...options, browserContext: browser }, webSearch).map((message): WorkspaceMessage =>
          message.role === 'user' && message.id === guidance?.id
            ? { ...message, parts: [...message.parts, { type: 'text', text: guidance.text }] } : message);
        const last = contextMessages(messageOptions.messages).slice().reverse().find((message) =>
          message.role === 'assistant' && message.metadata?.model === options.connection.model &&
          message.metadata.provider === options.connection.provider && message.metadata.contextFolded !== undefined);
        let context: ContextUsage | undefined;
        let generated = 0;
        let publishedAt = 0;
        function onContext(usage: ContextUsage) {
          context = usage;
          generated = 0;
          publishedAt = Date.now();
          options.onContext?.(usage);
        }
        const stream = await new DirectChatTransport({
          agent: await createAgent({ ...options, webSearch, deepSeekFileCache, browserContext: browser,
            folded: last?.metadata?.contextFolded, previousTokens: last?.metadata?.contextTokens, onContext }, connection.apiKey, () => {
            unavailable = true;
            rejected = { scope, until: Date.now() + 5 * 60_000 };
          }),
          sendSources: true,
          messageMetadata: ({ part }) => {
            if (part.type === 'start') {
              startedAt = Date.now();
              if (!signal?.aborted) {
                speedRun = speed.begin();
                signal?.addEventListener('abort', stopSpeed, { once: true });
              }
              const { model, provider } = options.connection;
              // A tool approval can resume on the same assistant message. The SDK merges metadata.
              const reset: Partial<Record<UsageField | 'durationMs' | 'ttftMs' | 'generationMs' | 'searchCalls', null>> = {};
              if (previous?.role === 'assistant' && previous.metadata) {
                for (const field of usageFields) {
                  if (previous.metadata[field] !== undefined) reset[field] = null;
                }
                for (const field of ['durationMs', 'ttftMs', 'generationMs', 'searchCalls'] as const) {
                  if (previous.metadata[field] !== undefined) reset[field] = null;
                }
              }
              return { ...reset, createdAt: startedAt, model, provider, effort: options.effort };
            }
            if (part.type === 'text-start' || part.type === 'reasoning-start') cursor?.start();
            if (part.type === 'tool-input-start') cursor?.tool(part.toolName, part.id);
            if (part.type === 'tool-call') cursor?.tool(part.toolName, part.toolCallId);
            if (part.type === 'text-delta' || part.type === 'reasoning-delta') {
              cursor?.delta(part.text);
              speedRun?.delta(part.text);
              generated += estimateStreamTokens(part.text);
              if (context && Date.now() - publishedAt >= 350) {
                publishedAt = Date.now();
                options.onContext?.({ ...context, used: context.used + Math.ceil(generated) });
              }
            }
            if (part.type === 'abort' || part.type === 'error') {
              finishSpeed();
              activity.finish();
            }
            if (webSearch && !unavailable && part.type === 'raw') {
              if (part.rawValue instanceof SearchActivityBatch) activity.apply(part.rawValue.updates, part.rawValue.recap);
              else if (options.connection.provider === 'openai') {
                const update = responsesSearchStart(part.rawValue);
                if (update) activity.apply([update]);
              }
            }
            if (webSearch && !unavailable && options.connection.provider === 'openai' && searchMode === 'tool' &&
                'toolName' in part && part.toolName === 'web_search') {
              const update = part.type === 'tool-input-start' ? searchActivityUpdate(part.id, 'running', undefined)
                : part.type === 'tool-call' ? searchActivityUpdate(part.toolCallId, 'running', part.input)
                : part.type === 'tool-result' ? searchActivityUpdate(part.toolCallId, 'completed', part.output,
                  Array.isArray(part.output) ? part.output : undefined)
                : part.type === 'tool-error' ? searchActivityUpdate(part.toolCallId, 'failed', undefined) : undefined;
              if (update) activity.apply([update]);
            }
            if (part.type === 'finish-step') {
              activity.finish();
              const step = requestUsage(part.usage, options.connection.provider);
              segment = sumUsage(segment, step);
              // Only the last model request occupies this window. Billing separately sums all tool steps.
              if (context) onContext({ ...context, used: step.totalTokens ??
                (step.inputTokens ?? context.used) + (step.outputTokens ?? Math.ceil(generated)),
                estimated: step.totalTokens === undefined && (step.inputTokens === undefined || step.outputTokens === undefined) });
              const search = part.providerMetadata?.dsquick;
              if (webSearch && !unavailable && search?.searchRequested === true) {
                const count = tokenCount(search.searchCalls);
                if (count !== undefined) searchCalls = tokenCount((searchCalls ?? 0) + count);
                const metadata = activityMetadata(true);
                return count !== undefined ? { ...metadata, searchCalls } : metadata;
              }
            }
            if (part.type === 'finish') {
              activity.finish();
              const usage = segment ?? requestUsage(part.totalUsage, options.connection.provider);
              const tokens = sumUsage(prior, usage);
              return { ...tokens, ...(context && { contextTokens: context.used, contextFolded: context.folded,
                contextEstimated: context.estimated }), ...activityMetadata(), ...finishSpeed(usage.outputTokens),
                durationMs: (prior?.durationMs ?? 0) + Math.max(0, Date.now() - startedAt) };
            }
            if (unavailable && part.type === 'start-step') return { searchUnavailable: true as const };
            const citation = webSearch && !unavailable && part.type === 'source' && part.sourceType === 'url' &&
              searchURLSchema.safeParse(part.url).success;
            return activityMetadata(citation);
          },
          onError: describeError,
        }).sendMessages({ ...messageOptions, messages });
        // Some SDK transport failures reject a stream read instead of emitting an error part.
        const reader = stream.getReader();
        const resolvedForms = new Set<string>();
        return new ReadableStream({
          async pull(controller) {
            try {
              const result = await reader.read();
              if (!result.done) {
                const chunk = result.value;
                if (chunk.type === 'tool-input-available' && chunk.toolName === 'fillPageFields')
                  resolvedForms.add(chunk.toolCallId);
                // The reviewed fields are themselves valid SDK input. Revalidate those exact
                // refs and values on resume, never re-run a program against a different DOM.
                if (chunk.type === 'tool-approval-request' && resolvedForms.has(chunk.toolCallId)) {
                  const { inputSchemaInput: _program, ...approval } = chunk;
                  controller.enqueue(approval);
                } else controller.enqueue(chunk);
              } else {
                reader.releaseLock();
                controller.close();
              }
            } catch (error) {
              reader.releaseLock();
              finishSpeed();
              controller.error(signal?.aborted ? error : new Error(describeError(error)));
            }
          },
          async cancel(reason) {
            try { await reader.cancel(reason); } finally {
              reader.releaseLock();
              finishSpeed();
            }
          },
        });
      } catch (error) {
        finishSpeed();
        if (messageOptions.abortSignal?.aborted) throw error;
        throw new Error(describeError(error));
      }
    },
    async reconnectToStream() { return null; },
  };
}
