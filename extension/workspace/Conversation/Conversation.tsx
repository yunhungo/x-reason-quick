/**
 * @created 2026-11-24
 * @description 将现有 AI SDK 会话接入 assistant-ui 运行时和本地历史
 * @author yunhungo
 */
import { chatStore } from '@/extension/chat-host.js';
import { AssistantRuntimeProvider, useExternalStoreRuntime, CompositeAttachmentAdapter, SimpleImageAttachmentAdapter, SimpleTextAttachmentAdapter } from '@assistant-ui/react';
import { useChat } from '@ai-sdk/react';
import { isToolUIPart, lastAssistantMessageIsCompleteWithApprovalResponses } from 'ai';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useComposerPreferences } from '@/extension/workspace/composer-preferences';
import { createTransport } from '@/extension/workspace/agent';
import type { WorkspaceMessage } from '@/extension/workspace/agent';
import { supportsFastMode, supportsWebSearch, thinkingLevels } from '@/extension/workspace/config';
import { supportsPageSelection } from '@/extension/workspace/provider-capabilities';
import type { Connection, ServiceTier } from '@/extension/workspace/config';
import type { DiscoveredModel } from '@/extension/model-catalog.js';
import { messageQuotesSchema, saveHistory } from '@/extension/workspace/conversation-history';
import type { HistoryRecord, MessageQuote } from '@/extension/workspace/conversation-history';
import type { Draft } from '@/extension/workspace/Workspace/Workspace';
import type { PageSource } from '@/extension/workspace/page-source';
import { samePageSite } from '@/extension/workspace/page-source';
import { ChatComposer } from '@/extension/workspace/ChatComposer/ChatComposer';
import { QuickPrompts } from '@/extension/workspace/QuickPrompts/QuickPrompts';
import type { PagePrompt } from '@/extension/workspace/QuickPrompts/page-prompt';
import { Thread } from '@/extension/workspace/Thread/Thread';
import { ComposerPrompt } from '@/extension/workspace/Thread/ComposerPrompt';
import { HistorySwitcher } from '@/extension/workspace/HistorySwitcher/HistorySwitcher';
import { ConversationSidebar } from '@/extension/workspace/ConversationSidebar/ConversationSidebar';
import { isPageApproval } from '@/extension/workspace/ToolActivity/page-approval';
import { ToolActivity } from '@/extension/workspace/ToolActivity/ToolActivity';
import { hasBrowserReceipt } from '@/extension/workspace/browser-trace';
import { BrowserTaskControls } from '@/extension/workspace/BrowserTaskControls/BrowserTaskControls';
import { recoverableTask } from '@/extension/workspace/BrowserTaskControls/task-recovery';
import { useBrowserTask } from '@/extension/workspace/BrowserTaskControls/use-browser-task';
import type { BrowserCheckpoint } from '@/extension/web-agent/browser-task';
import type { PageFile } from '@/extension/web-agent/page-form';
import type { ScreenshotAccessPrompt } from '@/extension/web-agent/page-capture';
import { canChangePage, setSiteMode, siteModeLabels } from '@/extension/web-agent/site-policy';
import type { AgentMode } from '@/extension/web-agent/site-policy';
import { WorkspaceIcon } from '@/extension/workspace/WorkspaceIcon/WorkspaceIcon';
import { WorkspacePopover } from '@/extension/workspace/WorkspacePopover/WorkspacePopover';
import type { ModelPricing } from '@/extension/workspace/pricing';
import { createTranscript, outgoingParts, proposedPageScripts, retryQuestionMessages, toThreadMessage, transcript } from '@/extension/workspace/chat-transcript';
import { modelWindow } from '@/extension/workspace/context-budget';
import type { ContextUsage } from '@/extension/workspace/context-budget';
import { contextMessages, lastUserIndex } from '@/extension/workspace/request-context';
import { appendQuote, maxQuotes } from '@/extension/workspace/quote-reply';
import type { ComposerQuote } from '@/extension/workspace/quote-reply';
import { clearQuoteJumpHighlight, jumpToQuotedSource } from '@/extension/workspace/quote-jump';
import { aggregateSessionUsage, completedReplyUsage } from '@/extension/workspace/session-usage';
import { failPendingSearchSteps, hasSearchActivity } from '@/extension/workspace/search-activity';
import { createStreamSpeed } from '@/extension/workspace/stream-speed';
import { matchesPage, pageURL, scriptReferenceSchema } from '@/extension/web-agent/script-contract';
import type { SavedScript, ScriptReference } from '@/extension/web-agent/script-contract';
import type { ScriptActionResult } from '@/extension/web-agent/chat-tools';
import { WebScriptsPopup } from '@/extension/workspace/WebScriptsDialog/WebScriptsPopup';
import { WebScriptEditorDialog } from '@/extension/workspace/WebScriptsDialog/WebScriptEditorDialog';
import { SaveWebScriptDialog } from '@/extension/workspace/WebScriptsDialog/SaveWebScriptDialog';
import { PageScriptContext } from '@/extension/workspace/WebScriptsDialog/page-script-context';
import { useScriptSession } from '@/extension/workspace/WebScriptsDialog/use-script-session';
import { pendingScriptActions, scriptOutcome, shouldResumeScriptActions } from '@/extension/workspace/script-tool-actions';
import type { ScriptAction } from '@/extension/workspace/script-tool-actions';
import { PendingPageScript } from './PendingPageScript';
import './Conversation.scss';

type Props = {
  id: string;
  entry?: HistoryRecord;
  connection: Connection;
  preferred: Connection;
  profile: { id: string; name: string; iconSrc: string; baseURL: string; catalog: DiscoveredModel[]; pricing: Record<string, ModelPricing> };
  connected: boolean;
  source: PageSource | null;
  pageBound: boolean;
  toolbarActions: Element | null;
  history: Pick<HistoryRecord, 'id' | 'title' | 'updated'>[];
  historyError: string;
  initialDraft?: Draft;
  onDraftChange: (draft: Draft) => void;
  onModelChange: (connection: Connection) => void;
  onOpenSettings: () => void;
  onNew: () => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => Promise<void>;
};

const images = new SimpleImageAttachmentAdapter();
images.accept = 'image/png,image/jpeg,image/webp,image/gif';
const documents = new SimpleTextAttachmentAdapter();
documents.accept += ',.txt,.md,.csv,.json,.log';
class LocalAttachments extends CompositeAttachmentAdapter {
  override add({ file }: { file: File }) {
    const serializedBytes = file.type.startsWith('image/') ? Math.ceil(file.size / 3) * 4 : file.size;
    if (serializedBytes >= chatStore().QUOTA_BYTES) {
      throw new Error('文件过大，超过本机聊天存储上限。请拆分文件再添加。');
    }
    return super.add({ file });
  }
}
const attachments = new LocalAttachments([images, documents]);

export default function Conversation({ id, entry, connection, preferred, profile, connected, source, pageBound, toolbarActions, history, historyError,
  initialDraft, onDraftChange, onModelChange, onOpenSettings, onNew, onSelect, onDelete }: Props) {
  const { effort: chosenEffort, setEffort, search: searchEnabled, setSearch: setSearchEnabled, agent, setAgent } =
    useComposerPreferences(profile.id, connection, entry);
  const [chosenTier, setServiceTier] = useState<ServiceTier>(entry?.serviceTier ?? 'auto');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [agentSource, setAgentSource] = useState<PageSource | null | undefined>(() =>
    agent || initialDraft?.scriptReference ? source ?? undefined : null);
  // Bind the restored preference once, even if the source grant arrives after the panel mounts.
  if (agentSource === undefined && source) setAgentSource(source);
  const [scriptReference, setScriptReference] = useState(initialDraft?.scriptReference);
  const [screenshotAccess, setScreenshotAccess] = useState<ScreenshotAccessPrompt | null>(null);
  const pageTurn = useRef<PageSource | null>(null);
  const taskPaused = useRef(false);
  const browser = useBrowserTask(profile.id, id, source);
  const resumedScriptCalls = useRef(new Set<string>());
  const [restoredDraft] = useState(initialDraft);
  const [quotes, setQuotes] = useState<ComposerQuote[]>(() => initialDraft?.quotes ?? []);
  const [quoteJump, setQuoteJump] = useState<{ quote: MessageQuote } | null>(null);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const jumpToQuote = useCallback((quote: MessageQuote) => {
    setQuoteJump({ quote });
  }, []);
  useLayoutEffect(() => {
    const transcript = transcriptRef.current;
    if (!transcript || !quoteJump) return;
    // The viewport must stop following the bottom before opening a collapsed source changes its height.
    if (!jumpToQuotedSource(transcript, quoteJump.quote, () => setQuoteJump(null))) setQuoteJump(null);
    return clearQuoteJumpHighlight;
  }, [id, quoteJump]);
  const addQuote = useCallback((quote: MessageQuote) => {
    const candidate = { ...quote, id: crypto.randomUUID() };
    setQuotes((previous) => appendQuote(previous, candidate));
    composerInput.current?.focus({ preventScroll: true });
  }, []);
  const removeQuote = useCallback((id: string) => {
    setQuotes((previous) => previous.filter((quote) => quote.id !== id));
    composerInput.current?.focus({ preventScroll: true });
  }, []);
  const [completedReplies, setCompletedReplies] = useState(() => completedReplyUsage(entry?.messages ?? []));
  const sessionUsage = useMemo(() => aggregateSessionUsage(completedReplies, profile.pricing), [completedReplies, profile.pricing]);
  const revision = useRef(entry?.revision);
  const stored = useRef<string | undefined | null>(null);
  if (stored.current === null) {
    stored.current = entry && JSON.stringify([entry.connection, entry.effort, entry.serviceTier, entry.webSearch, entry.messages]);
  }
  const levels = useMemo(() => thinkingLevels(connection, profile.catalog), [connection, profile.catalog]);
  const effort = levels.includes(chosenEffort) ? chosenEffort : 'off';
  const canAccelerate = supportsFastMode(connection);
  const serviceTier = canAccelerate ? chosenTier : 'auto';
  const canSearch = supportsWebSearch(connection);
  const webSearch = canSearch && searchEnabled;
  const canUseWebAgent = source !== null && supportsPageSelection(connection.provider, effort);
  const agentSelected = canUseWebAgent && samePageSite(agentSource ?? null, source);
  const useWebAgent = agentSelected && browser.mode !== 'block';
  useEffect(() => {
    if (browser.mode === 'block' && samePageSite(agentSource ?? null, source)) setAgentSource(null);
  }, [agentSource, browser.mode, source]);
  const page = source && pageURL(source.url);
  const attachedScript = useWebAgent && page && scriptReference && matchesPage(scriptReference, page) ? scriptReference : undefined;
  const removeScriptReference = useCallback(() => setScriptReference(undefined), []);
  const toggleAgent = useCallback(() => {
    setAgent(!agentSelected);
    setAgentSource(agentSelected ? null : source);
    if (agentSelected) setScriptReference(undefined);
  }, [source, agentSelected, setAgent]);
  const selectAgentMode = useCallback(async (mode: AgentMode) => {
    if (!source) return;
    await setSiteMode(new URL(source.url).origin, mode);
  }, [source]);
  const contextWindow = useMemo(() => modelWindow(connection.model, profile.catalog), [connection.model, profile.catalog]);
  const [meter, setMeter] = useState<{ model: string; usage: ContextUsage }>();
  const onContext = useCallback((usage: ContextUsage) => setMeter({ model: connection.model, usage }), [connection.model]);
  const currentRequest = useMemo(() => ({
    contextWindow, onContext,
    connection, source, effort, serviceTier, webSearch, useWebAgent, usePageSelection: false, keyId: profile.id, baseURL: profile.baseURL,
  }), [connection, source, effort, serviceTier, webSearch, useWebAgent, profile.id, profile.baseURL, contextWindow, onContext]);
  const request = useRef(currentRequest);
  useLayoutEffect(() => { request.current = currentRequest; }, [currentRequest]);
  const [{ transport, speed }] = useState(() => {
    const telemetry = createStreamSpeed(completedReplies);
    return { transport: createTransport(() => ({
      ...request.current, source: pageTurn.current ?? request.current.source, useWebAgent: pageTurn.current !== null,
      showScreenshotAccess: setScreenshotAccess,
    }), telemetry), speed: telemetry };
  });

  const sending = useRef(false);
  const saveQueue = useRef(Promise.resolve(true));
  const saveCount = useRef(0);
  const requestFailure = useRef('');
  const activeSnapshot = useRef(() => {});
  const writeSnapshot = useCallback(async (messages: WorkspaceMessage[], searchPreference: boolean) => {
    const visible = transcript(messages);
    const serialized = JSON.stringify([connection, effort, serviceTier, searchPreference, visible]);
    setSaveError('');
    if (!visible.length || serialized === stored.current) return true;
    try {
      const updated = await saveHistory(profile.id, id, revision.current, { connection, effort, serviceTier, webSearch: searchPreference }, visible);
      revision.current = updated.revision;
      stored.current = serialized;
      return true;
    } catch (error) {
      setSaveError(error instanceof Error && error.message === '当前会话已在另一个工作台更新。'
        ? error.message : /quota/i.test(String(error)) ? '本机聊天存储空间不足。请移除大附件或清理旧会话后重试。' : '未能保存这次对话。');
      return false;
    }
  }, [connection, effort, id, profile.id, serviceTier]);
  const persist = useCallback((messages: WorkspaceMessage[], searchPreference = searchEnabled) => {
    saveCount.current++;
    setSaving(true);
    const save = saveQueue.current.then(() => writeSnapshot(messages, searchPreference)).finally(() => {
      if (--saveCount.current === 0) setSaving(false);
    });
    saveQueue.current = save;
    return save;
  }, [searchEnabled, writeSnapshot]);

  // Only replace the billing snapshot at transcript boundaries, never on token updates.
  function captureCompletedReplies(messages: WorkspaceMessage[], discardSpeed = false) {
    const next = completedReplyUsage(messages);
    speed.setHistory(next, discardSpeed);
    setCompletedReplies((previous) => next.length === previous.length && next.every((info, index) => info === previous[index])
      ? previous : next);
  }

  const chat = useChat<WorkspaceMessage>({
    id, transport, messages: entry?.messages, experimental_throttle: 32,
    sendAutomaticallyWhen: ({ messages }) => !taskPaused.current && (lastAssistantMessageIsCompleteWithApprovalResponses({ messages }) ||
      shouldResumeScriptActions(messages, resumedScriptCalls.current)),
    onError: (error) => { requestFailure.current = error.message; },
    onFinish: ({ messages, isAbort, isError, isDisconnect, finishReason }) => {
      activeSnapshot.current = () => {};
      const outcome = isAbort ? 'stopped' : isDisconnect || isError ? 'interrupted' :
        finishReason === 'length' ? 'length' : finishReason === 'content-filter' ? 'filtered' : undefined;
      let last = messages.at(-1);
      const hasAnswer = last?.role === 'assistant' && last.parts.some((part) => part.type === 'text' && part.text.trim());
      const hasReasoning = last?.parts.some((part) => part.type === 'reasoning' && part.text.trim());
      const hasProposal = last?.role === 'assistant' && proposedPageScripts(last.parts).length > 0;
      const hasReceipt = last?.role === 'assistant' && hasBrowserReceipt(last.parts);
      const pendingActions = pendingScriptActions(last);
      if (pageTurn.current) {
        const script = scriptOutcome(last);
        const awaiting = Boolean(pendingActions.length || last?.parts.some(isPageApproval));
        void transport.finishBrowserTask({
          question: messages[lastUserIndex(messages)]?.id, message: last, script, hasAnswer: hasAnswer || script === 'delivered',
          paused: taskPaused.current || isAbort, awaiting,
          interrupted: Boolean(outcome) || finishReason === 'tool-calls' && !awaiting && !script,
        });
      }
      const hasTools = pendingActions.length || hasReceipt || last?.parts.some(isPageApproval);
      const steps = last?.metadata?.searchSteps;
      const searchSteps = failPendingSearchSteps(steps);
      let failure = isError ? requestFailure.current : '';
      if (!hasAnswer && !hasTools && !hasProposal && !outcome) failure = '服务没有返回正文，可以重试或更换模型。';
      if (last?.role === 'assistant' && !hasAnswer && !hasReasoning && !hasProposal && !hasReceipt &&
          !hasSearchActivity(last.metadata) && (outcome || failure)) {
        messages = messages.slice(0, -1);
        last = messages.at(-1);
      }
      if (last && (outcome || failure || searchSteps !== steps)) {
        const updated: WorkspaceMessage = { ...last, metadata: { ...last.metadata,
          ...(searchSteps !== steps && { searchSteps }),
          failure: failure || undefined, outcome: (isError && !hasAnswer) || (isAbort && taskPaused.current) ? undefined : outcome },
          parts: last.parts.filter((part) => !isToolUIPart(part) || part.state.startsWith('output-')) };
        messages = [...messages.slice(0, -1), updated];
        chat.setMessages(messages);
      }
      requestFailure.current = '';
      captureCompletedReplies(messages);
      void persist(messages);
    },
  });
  const running = chat.status === 'submitted' || chat.status === 'streaming';
  // Background checkpoints can update stored history while navigation is locked.
  const [navigation, setNavigation] = useState(() => ({ history, onNew, onSelect, onDelete }));
  if (!running && (navigation.history !== history || navigation.onNew !== onNew ||
    navigation.onSelect !== onSelect || navigation.onDelete !== onDelete)) {
    setNavigation({ history, onNew, onSelect, onDelete });
  }
  const latest = chat.messages.at(-1);
  const lastUsage = latest?.role === 'assistant' && latest.metadata?.model === connection.model &&
    latest.metadata.provider === connection.provider ? latest.metadata : undefined;
  const contextUsage = meter?.model === connection.model && (running || latest?.role === 'assistant' && !lastUsage?.contextTokens)
    ? meter.usage : { ...contextWindow, used: lastUsage?.contextTokens ?? lastUsage?.totalTokens ?? 0,
      estimated: lastUsage?.contextEstimated ?? true, folded: lastUsage?.contextFolded ?? 0 };
  const pendingActions = useMemo(() => pendingScriptActions(latest), [latest]);
  const receiving = latest?.role === 'assistant' && (hasSearchActivity(latest.metadata) || hasBrowserReceipt(latest.parts) ||
    latest.parts.some((part) => (part.type === 'text' || part.type === 'reasoning') && part.text.trim()));
  const messagesForActions = useRef(chat.messages);
  useLayoutEffect(() => { messagesForActions.current = chat.messages; }, [chat.messages]);
  // A hard close can pre-empt asynchronous storage. Checkpoint the visible response while it streams.
  useLayoutEffect(() => {
    activeSnapshot.current = () => {
      const last = chat.messages.at(-1);
      if (!running || !receiving || last?.role !== 'assistant') return;
      void persist([...chat.messages.slice(0, -1), { ...last, metadata: { ...last.metadata, outcome: 'interrupted' } }]);
    };
  });
  useEffect(() => {
    if (!running || !receiving) return;
    activeSnapshot.current();
    const onHide = () => { if (document.hidden) activeSnapshot.current(); };
    const timer = setInterval(() => activeSnapshot.current(), 5000);
    document.addEventListener('visibilitychange', onHide);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onHide); };
  }, [running, receiving, latest?.id]);
  const incomplete = latest?.metadata?.outcome;
  const approval = latest?.parts.find(isPageApproval);
  const awaitingApproval = Boolean(approval);
  const busy = running || awaitingApproval || pendingActions.length > 0;
  const locked = busy || saving;
  const { addToolOutput } = chat;
  const completeScriptAction = useCallback(async (action: ScriptAction, output: ScriptActionResult) => {
    await addToolOutput({ tool: action.tool, toolCallId: action.callId, output });
  }, [addToolOutput]);
  const scripts = useScriptSession(source, chat.messages, pendingActions, !running && !saving &&
    canChangePage(browser.mode) && samePageSite(source, pageTurn.current),
    completeScriptAction);
  const [renderTranscript] = useState(createTranscript);
  const visible = useMemo(() => renderTranscript(chat.messages), [chat.messages, renderTranscript]);
  const changeSearch = useCallback((enabled: boolean) => {
    if (enabled) transport.resetSearchCapability();
    setSearchEnabled(enabled);
    void persist(messagesForActions.current, enabled);
  }, [persist, transport, setSearchEnabled]);
  const openSettingsFromHistory = useCallback(() => {
    setHistoryOpen(false);
    onOpenSettings();
  }, [onOpenSettings]);
  async function sendQuestion(parts: WorkspaceMessage['parts'], { pendingQuotes, script, continueOn, files = [], quick }: {
    pendingQuotes?: ComposerQuote[]; script?: ScriptReference; continueOn?: PageSource;
    files?: PageFile[]; quick?: PagePrompt;
  } = {}) {
    if (!parts.length || !connected || locked || sending.current) return;
    sending.current = true;
    try {
      const attachedQuotes = messageQuotesSchema.parse(pendingQuotes);
      const submitted: WorkspaceMessage = { id: crypto.randomUUID(), role: 'user', parts,
        metadata: { createdAt: Date.now(), ...(attachedQuotes?.length && { quotes: attachedQuotes }),
          ...(script && { scriptReference: script }),
          ...(quick && 'context' in quick && { quickPage: true, pageExcerpt: quick.context }) } };
      scripts.close();
      taskPaused.current = false;
      pageTurn.current = continueOn ?? (useWebAgent && !quick ? source : null);
      transport.keepBrowserFiles(submitted.id, pageTurn.current ? files : []);
      resumedScriptCalls.current.clear();
      if (attachedQuotes?.length) setQuotes([]);
      if (script) setScriptReference(undefined);
      const next = [...chat.messages, submitted];
      if (quick && 'answer' in quick) {
        next.push({ id: crypto.randomUUID(), role: 'assistant', metadata: { createdAt: Date.now() },
          parts: [{ type: 'text', text: quick.answer }] });
        chat.setMessages(next);
        await persist(next);
        return;
      }
      if (await persist(next)) await chat.sendMessage(submitted);
      else chat.setMessages(next);
    } finally { sending.current = false; }
  }
  const { stop } = chat;
  useEffect(() => {
    function checkpoint() {
      if (!pageTurn.current) return;
      taskPaused.current = true;
      transport.pauseBrowserTask();
      void stop();
    }
    window.addEventListener('pagehide', checkpoint);
    return () => window.removeEventListener('pagehide', checkpoint);
  }, [stop, transport]);
  function pausePageTask() {
    scripts.close();
    taskPaused.current = true;
    transport.pauseBrowserTask();
    if (running) { void stop(); return; }
    const messages = messagesForActions.current;
    const last = messages.at(-1);
    if (last?.role !== 'assistant') return;
    const parts = last.parts.filter((part) => !isToolUIPart(part) || part.state.startsWith('output-'));
    const next = [...messages.slice(0, -1), ...(parts.length ? [{ ...last, parts }] : [])];
    chat.setMessages(next);
    void persist(next);
  }
  function resumePageTask(task: BrowserCheckpoint) {
    if (!source || !canUseWebAgent || browser.mode === 'block' || !connected || locked || sending.current) return;
    setAgentSource(source);
    transport.resumeBrowserTask(task);
    void sendQuestion([{ type: 'text', text: '继续' }], { continueOn: source });
  }
  const adapters = useMemo(() => ({
    attachments,
    threadList: {
      threadId: id,
      threads: navigation.history.map(({ id, title }) => ({ id, title, status: 'regular' as const })),
      onSwitchToThread: (threadId: string) => {
        setHistoryOpen(false);
        navigation.onSelect(threadId);
      },
      onSwitchToNewThread: () => {
        setHistoryOpen(false);
        navigation.onNew();
      },
      onDelete: navigation.onDelete,
    },
  }), [id, navigation]);
  const runtime = useExternalStoreRuntime({
    messages: visible,
    convertMessage: toThreadMessage,
    isRunning: running,
    isSendDisabled: !connected || locked,
    onNew: async (message) => {
      const text = message.content.flatMap((part) => part.type === 'text' ? [part.text] : []).join('\n').trim();
      const files = (message.attachments ?? []).flatMap((attachment) => attachment.file
        ? [{ file: attachment.file, filename: attachment.name, mediaType: attachment.contentType ?? 'application/octet-stream' }] : []);
      await sendQuestion(outgoingParts(text, message.attachments ?? []), { pendingQuotes: quotes, script: attachedScript, files });
    },
    onCancel: chat.stop,
    adapters,
  });
  const canReference = canUseWebAgent && browser.mode !== 'block' && connected && !locked && scripts.controls.ready;
  const references = useMemo(() => {
    if (!canReference || !scripts.url) return [];
    const entries = new Map<string, ScriptReference>();
    const saved = scripts.controls.scripts;
    for (const script of saved) entries.set(script.id, scriptReferenceSchema.parse(script));
    for (const message of contextMessages(chat.messages).slice().reverse()) {
      if (message.role !== 'assistant') continue;
      for (const draft of message.metadata?.pageScripts ?? proposedPageScripts(message.parts)) {
        if (matchesPage(draft, scripts.url) && !entries.has(draft.id) &&
          !saved.some((row) => row.id === draft.base?.id && row.code === draft.code))
          entries.set(draft.id, scriptReferenceSchema.parse(draft));
      }
    }
    return [...entries.values()];
  }, [canReference, scripts.url, scripts.controls.scripts, chat.messages]);
  const attachScript = useCallback((script: ScriptReference) => {
    if (!source || !canReference || !matchesPage(script, new URL(source.url))) return;
    setAgentSource(source);
    setScriptReference(scriptReferenceSchema.parse(script));
    composerInput.current?.focus({ preventScroll: true });
  }, [canReference, source]);
  function optimizeScript(script: SavedScript) {
    attachScript(script);
    const composer = runtime.thread.composer;
    if (!composer.getState().text.trim()) composer.setText('请优化这个网页脚本。');
    composerInput.current?.focus({ preventScroll: true });
  }
  const updatedTimes = useMemo(() => new Map(navigation.history.map((row) => [row.id, row.updated])), [navigation.history]);
  const sidebar = { updatedTimes, locked, error: historyError, onSettings: onOpenSettings };

  const lastQuestionIndex = lastUserIndex(chat.messages);
  const lastQuestion = chat.messages[lastQuestionIndex]?.metadata;
  const expiredPrompt = lastQuestion?.quickPage && !lastQuestion.pageExcerpt;
  const errorText = running ? '' : chat.error?.message || latest?.metadata?.failure ||
    (incomplete === 'interrupted' ? '回复中断了。' : incomplete === 'filtered' ? '服务过滤了本轮回复。' : '');
  const task = browser.task;
  const handlingPage = pageTurn.current !== null && busy;
  const recovery = busy || saving && !errorText ? undefined : recoverableTask(task, chat.messages[lastQuestionIndex]?.id, latest, Boolean(errorText));
  const resumeReason = !connected ? '请先配置聊天。' : !canUseWebAgent ? '请关闭深度思考或切换模型。'
    : browser.mode === 'block' ? '请先在输入栏选择本站权限。' : '';
  const resumeHint = recovery && !useWebAgent && !resumeReason
    ? `继续后将使用「${siteModeLabels[browser.mode]}」权限。` : '';
  async function retryQuestion() {
    if (lastQuestionIndex < 0 || locked || !connected || sending.current) return;
    sending.current = true;
    try {
      const next = retryQuestionMessages(chat.messages, lastQuestionIndex);
      if (!await persist(next)) return;
      scripts.close();
      taskPaused.current = false;
      pageTurn.current = useWebAgent && !next.at(-1)?.metadata?.quickPage ? source : null;
      resumedScriptCalls.current.clear();
      chat.setMessages(next);
      captureCompletedReplies(next, true);
      await chat.regenerate();
    } finally { sending.current = false; }
  }

  let prompt: ReactNode = null;
  if (screenshotAccess) {
    prompt = <ComposerPrompt className='screenshot-access' actions={
      <button type='button' className='quiet-control' onClick={screenshotAccess.skip}>跳过</button>
    }>点击浏览器工具栏上的 DSQuick 图标，授权后会继续截图。</ComposerPrompt>;
  } else if (approval) {
    prompt = <ToolActivity key={approval.toolCallId} part={approval} source={pageTurn.current ?? source}
      siteChanged={Boolean(pageTurn.current && !samePageSite(source, pageTurn.current))} canRespond={!running && !saving}
      onApproval={(approvalId, approved) => { void chat.addToolApprovalResponse({ id: approvalId, approved }); }} />;
  } else if (pendingActions.length) {
    prompt = <PendingPageScript key={pendingActions[0].callId} />;
  } else if (scripts.url && scripts.dialog?.kind === 'save') {
    prompt = <SaveWebScriptDialog key={scripts.dialog.draft.id}
      draft={scripts.dialog.draft} busy={scripts.controls.busy} onSave={scripts.saveDraft} onDismiss={scripts.close} />;
  } else if (saveError) {
    prompt = <ComposerPrompt className='conversation-error' alert actions={
      <button type='button' className='quiet-control' disabled={saving} onClick={() => void persist(chat.messages)}>重新保存</button>
    }>{saveError}</ComposerPrompt>;
  } else if (expiredPrompt && !running && (errorText || latest?.role === 'user')) {
    prompt = <ComposerPrompt className='conversation-error' alert
      actions={<button type='button' className='quiet-control' disabled={locked} onClick={navigation.onNew}>新对话</button>}>
      未保留网页原文，请在新对话中重新提问。
    </ComposerPrompt>;
  } else if (errorText && !recovery) {
    prompt = <ComposerPrompt className='conversation-error' alert
      actions={lastQuestionIndex >= 0 && <button type='button' className='quiet-control' disabled={locked || !connected}
        onClick={() => void retryQuestion()}>重试</button>}>
      {errorText}
    </ComposerPrompt>;
  } else if (!chat.messages.length && connected && source && !locked && !attachedScript && !quotes.length && browser.mode !== 'block') {
    prompt = <QuickPrompts key={JSON.stringify([source.id, source.url, connection.model])} source={source}
      onAsk={(quick) => void sendQuestion([{ type: 'text', text: quick.question }], { quick })} />;
  }

  const scriptMenu = scripts.url && <WebScriptsPopup key={scripts.url.href} url={scripts.url} toolbar={toolbarActions}
    controls={scripts.controls} canOptimize={canReference} onEdit={scripts.edit} onOptimize={optimizeScript} />;
  const standaloneScripts = source && !toolbarActions && scriptMenu;
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <PageScriptContext.Provider value={scripts.context}>
      <HistorySwitcher current={id} history={navigation.history} toolbar={toolbarActions}
        locked={locked || Boolean(saveError)} onSelect={navigation.onSelect} onNew={navigation.onNew} />
      <ConversationSidebar profile={profile} {...sidebar} />
      {toolbarActions && scriptMenu}
      <Thread pricing={profile.pricing} onOpenSettings={onOpenSettings} onQuote={addQuote} onJumpQuote={jumpToQuote} transcriptRef={transcriptRef}
        attachmentDisabled={locked} prompt={prompt}
        quoteJumpActive={Boolean(quoteJump)} quoteDisabled={locked || !connected || quotes.length >= maxQuotes} toolbar={
        <header className='conversation-bar' data-script-controls={Boolean(standaloneScripts) || undefined} data-tauri-drag-region>
          <WorkspacePopover open={historyOpen} onOpenChange={setHistoryOpen} className='history-popover' label='会话'
            side='bottom' trigger={{ className: 'history-open quiet-control', children: <><WorkspaceIcon name='open' />会话</> }}>
            <ConversationSidebar {...sidebar} onSettings={openSettingsFromHistory} />
          </WorkspacePopover>
          {standaloneScripts && <div className='conversation-script-controls'>
            {standaloneScripts}
            <button className='icon-control quiet-control' type='button' aria-label='打开来源网页' title='打开来源网页'
              onClick={() => void chrome.tabs.update(source.id, { active: true }).then((tab) => {
                if (tab) return chrome.windows.update(tab.windowId, { focused: true });
              }).catch(() => {})}><WorkspaceIcon name='external' /></button>
          </div>}
        </header>
      } composer={
          <ChatComposer profileId={profile.id} profileName={profile.name} toolbarActions={toolbarActions} connection={connection} preferred={preferred}
            catalog={profile.catalog} levels={levels} effort={effort} connected={connected}
            canAccelerate={canAccelerate} serviceTier={serviceTier} onServiceTierChange={setServiceTier}
            canSearch={canSearch} webSearch={webSearch} onSearchChange={changeSearch}
            agentBound={pageBound} agentHost={page?.origin} agentEnabled={useWebAgent} agentSupported={canUseWebAgent} onAgentToggle={toggleAgent}
            agentMode={browser.mode} onAgentMode={selectAgentMode}
            onPausePageTask={handlingPage ? pausePageTask : undefined}
            locked={locked} running={running} onSettings={onOpenSettings}
            initialDraft={restoredDraft} onDraftChange={onDraftChange} quotes={quotes} onRemoveQuote={removeQuote} inputRef={composerInput}
            onAttachScript={attachScript} scripts={references}
            onJumpQuote={jumpToQuote} scriptReference={attachedScript} onRemoveScriptReference={removeScriptReference}
            onModelChange={onModelChange} onEffortChange={setEffort} sessionUsage={sessionUsage} contextUsage={contextUsage} speed={speed} />
      }>
            {recovery && !prompt && <BrowserTaskControls task={recovery} locked={locked || Boolean(resumeReason)}
              error={errorText} hint={resumeReason || resumeHint} resume={resumePageTask} />}
            {!recovery && latest?.role === 'assistant' && (incomplete === 'length' || incomplete === 'stopped') && !errorText && !running && <button type='button'
              className='continue-reply quiet-control' disabled={locked || !connected} onClick={() => void sendQuestion([{ type: 'text', text: '继续回答' }])}>继续回答</button>}
            {!recovery && !expiredPrompt && latest?.role === 'user' && latest.metadata?.createdAt && !saveError && !errorText && !running && !saving && !sending.current && <button type='button' className='continue-reply quiet-control' disabled={locked || !connected} onClick={() => void retryQuestion()}>重试</button>}
      </Thread>
      {scripts.url && scripts.dialog?.kind === 'edit' && <WebScriptEditorDialog key={scripts.dialog.draft.id}
        initial={scripts.dialog.draft} controls={scripts.controls} onDismiss={scripts.close} />}
      </PageScriptContext.Provider>
    </AssistantRuntimeProvider>
  );
}
