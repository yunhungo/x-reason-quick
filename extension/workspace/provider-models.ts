/**
 * @created 2026-12-05
 * @description 按聊天协议创建 SDK 模型并转换请求参数
 * @author yunhungo
 */
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { OpenAICompatibleProviderSettings } from '@ai-sdk/openai-compatible';
import type { OpenAIResponsesProviderOptions } from '@ai-sdk/openai';
import type { AnthropicProviderOptions } from '@ai-sdk/anthropic';
import { wrapLanguageModel } from 'ai';
import type { LanguageModel, LanguageModelMiddleware } from 'ai';
import { apiProviders } from '@/extension/api-providers.js';
import { modelFetch } from './model-fetch';
import type { Connection, ServiceTier, ThinkingLevel } from './config';
import { claudeThinking, isDeepSeekModel, isOpenAIReasoningModel, isThinking, supportsScreenshotToolImages, webSearchMode } from './provider-capabilities';
import { tokenCount } from './request-usage';
import { chatCitations, deepSeekWebTools } from './search-compatibility';
import { createDeepSeekFileCache, deepSeekFilesFetch } from './deepseek-files';
import { anthropicSearch } from './anthropic-search';
import { adaptSearchFetch, deepSeekChatStream, deepSeekMessagesStream, eventObject } from './search-event-stream';

export type ModelOptions = {
  connection: Connection;
  baseURL: string;
  effort: ThinkingLevel;
  serviceTier: ServiceTier;
  webSearch: boolean;
  declaredMaxTokens?: number;
  deepSeekFileCache?: ReturnType<typeof createDeepSeekFileCache>;
};

type ModelConfig = { baseURL: string; apiKey: string; fetch: typeof fetch };
type Adapter = { createModel: (options: ModelOptions, config: ModelConfig) => LanguageModel | Promise<LanguageModel> };
type AnthropicThinkingOptions = Pick<AnthropicProviderOptions, 'thinking' | 'effort'>;
type AnthropicRequestOptions = AnthropicThinkingOptions & Pick<AnthropicProviderOptions, 'cacheControl'>;

function anthropicThinkingOptions({ connection, effort }: ModelOptions): AnthropicThinkingOptions | undefined {
  if (isDeepSeekModel(connection.model)) {
    return isThinking(effort)
      ? { thinking: { type: 'enabled', budgetTokens: 1024 },
          effort: effort === 'max' ? 'max' : effort === 'low' || effort === 'minimal' ? 'low' : 'high' }
      : { thinking: { type: 'disabled' } };
  }

  const claude = claudeThinking(connection.model);
  if (!isThinking(effort)) {
    return !claude || claude.off === 'default' ? undefined : { thinking: { type: claude.off } };
  }
  const level = effort === 'minimal' ? 'low' : effort;
  if (claude?.mode === 'adaptive') {
    return { thinking: { type: 'adaptive', display: 'summarized' }, effort: level };
  }
  const budget = { low: 1024, medium: 2048, high: 4096, xhigh: 6144, max: 8192 };
  return { thinking: { type: 'enabled', budgetTokens: budget[level] } };
}

const convertUsage: NonNullable<OpenAICompatibleProviderSettings['convertUsage']> = (usage) => {
  const input = tokenCount(usage?.prompt_tokens);
  const output = tokenCount(usage?.completion_tokens);
  const cacheRead = tokenCount(usage?.prompt_tokens_details?.cached_tokens) ?? tokenCount(usage?.prompt_cache_hit_tokens);
  const cacheWrite = tokenCount(usage?.prompt_tokens_details?.cache_write_tokens);
  const reasoning = tokenCount(usage?.completion_tokens_details?.reasoning_tokens);
  const cacheMiss = tokenCount(usage?.prompt_cache_miss_tokens);
  const total = tokenCount(usage?.total_tokens);
  return {
    inputTokens: { total: input, cacheRead, cacheWrite,
      noCache: cacheMiss ?? (input !== undefined && cacheRead !== undefined ? Math.max(0, input - cacheRead) : undefined) },
    outputTokens: { total: output, reasoning,
      text: output !== undefined && reasoning !== undefined ? Math.max(0, output - reasoning) : undefined },
    raw: total === undefined ? undefined : { total_tokens: total },
  };
};

// The compatible SDK stringifies tool content arrays. Supply DeepSeek's native
// blocks through its per-result override before the SDK serializes any bytes.
const pageImageBlocks: LanguageModelMiddleware = {
  specificationVersion: 'v3',
  async transformParams({ params }) {
    const prompt = params.prompt.map((message) => {
      if (message.role !== 'tool') return message;
      const content = message.content.map((part) => {
        if (part.type !== 'tool-result' || !['capturePageScreenshot', 'readPageImages'].includes(part.toolName) || part.output.type !== 'content') return part;
        const blocks = part.output.value.map((block) => {
          if (block.type === 'image-data') {
            return { type: 'image_url', image_url: { url: `data:${block.mediaType};base64,${block.data}` } };
          }
          if (block.type === 'text') return { type: 'text', text: block.text };
          throw new Error('无法识别网页图像格式。');
        });
        return {
          ...part, output: { type: 'text' as const, value: '' },
          providerOptions: { ...part.providerOptions, openaiCompatible: { ...part.providerOptions?.openaiCompatible, content: blocks } },
        };
      });
      return { ...message, content };
    });
    return { ...params, prompt };
  },
};

function createCompatibleModel({ connection, effort, serviceTier, webSearch }: ModelOptions, config: ModelConfig) {
  const openAIChat = apiProviders[connection.provider].protocol === 'openai-chat';
  const usesOpenAIReasoning = openAIChat && isOpenAIReasoningModel(connection.model);
  const hasThinkingToggle = !openAIChat || isDeepSeekModel(connection.model);
  const thinking = isThinking(effort);
  const search = webSearch && webSearchMode(connection);
  const model = createOpenAICompatible({
    ...config,
    fetch: search === 'deepseek' ? adaptSearchFetch(config.fetch, deepSeekChatStream) : config.fetch,
    name: connection.provider,
    includeUsage: true,
    convertUsage,
    transformRequestBody({ max_tokens, ...body }) {
      const tools: unknown[] = Array.isArray(body.tools) ? [...body.tools] : [];
      if (search === 'deepseek') {
        for (const type of deepSeekWebTools) {
          if (!tools.some((tool) => tool !== null && typeof tool === 'object' && 'type' in tool && tool.type === type)) {
            tools.push({ type });
          }
        }
      }
      return {
        ...body,
        ...(max_tokens != null && (usesOpenAIReasoning ? { max_completion_tokens: max_tokens } : { max_tokens })),
        ...(search === 'request' ? { web_search_options: {} } : {}),
        ...(search === 'deepseek' ? { tools } : {}),
        ...(hasThinkingToggle ? { thinking: { type: thinking ? 'enabled' : 'disabled' } } : {}),
        ...((hasThinkingToggle ? thinking : effort !== 'off') ? { reasoning_effort: effort } : {}),
        ...(serviceTier !== 'auto' ? { service_tier: serviceTier } : {}),
      };
    },
  }).chatModel(connection.model);
  const middleware: LanguageModelMiddleware[] = [];
  if (supportsScreenshotToolImages(connection)) middleware.push(pageImageBlocks);
  if (search) middleware.push(chatCitations);
  return middleware.length ? wrapLanguageModel({ model, middleware }) : model;
}

// Messages usually requires a total including thinking. Prefer the service's
// declared capacity over SDK guesses. DeepSeek explicitly supports omission.
function messagesEndpoint({ baseURL, fetch }: ModelConfig, declared?: number): typeof globalThis.fetch {
  const useDefault = new URL(baseURL).origin === 'https://api.deepseek.com';
  if (!useDefault && !declared) return fetch;
  return (input, init) => {
    if (typeof init?.body !== 'string') return fetch(input, init);
    const body = eventObject(JSON.parse(init.body));
    if (!body || !('max_tokens' in body)) return fetch(input, init);
    if (useDefault) delete body.max_tokens;
    else body.max_tokens = declared;
    return fetch(input, { ...init, body: JSON.stringify(body) });
  };
}

const adapters = {
  'openai-responses': {
    async createModel({ connection }, config) {
      const { createOpenAI } = await import('@ai-sdk/openai');
      return createOpenAI(config).responses(connection.model);
    },
    providerOptions({ effort, serviceTier }: ModelOptions): { openai: OpenAIResponsesProviderOptions } {
      return { openai: {
        store: false, parallelToolCalls: true,
        ...(effort !== 'off' ? { reasoningEffort: effort, forceReasoning: true } : {}),
        ...(serviceTier !== 'auto' ? { serviceTier } : {}),
      } };
    },
    async searchTool() {
      const { openai } = await import('@ai-sdk/openai');
      return openai.tools.webSearch({});
    },
  },
  'anthropic-messages': {
    providerOptions(options: ModelOptions): { anthropic: AnthropicRequestOptions } | undefined {
      const thinking = anthropicThinkingOptions(options);
      if (options.connection.provider === 'anthropic' && !isDeepSeekModel(options.connection.model)) {
        // Claude moves this breakpoint with the conversation without rewriting older blocks.
        return { anthropic: { ...thinking, cacheControl: { type: 'ephemeral' } } };
      }
      return thinking ? { anthropic: thinking } : undefined;
    },
    async createModel({ connection, webSearch, declaredMaxTokens }, config) {
      const { createAnthropic } = await import('@ai-sdk/anthropic');
      const messagesFetch = messagesEndpoint(config, declaredMaxTokens);
      const fetch = webSearch && isDeepSeekModel(connection.model)
        ? adaptSearchFetch(messagesFetch, deepSeekMessagesStream)
        : messagesFetch;
      const model = createAnthropic({ ...config, fetch })(connection.model);
      return webSearch ? wrapLanguageModel({ model, middleware: anthropicSearch }) : model;
    },
    async searchTool() {
      const { anthropic } = await import('@ai-sdk/anthropic');
      return anthropic.tools.webSearch_20250305({ maxUses: 3 });
    },
  },
  gemini: {
    async createModel({ connection }, config) {
      const { createGoogleGenerativeAI } = await import('@ai-sdk/google');
      return createGoogleGenerativeAI(config)(connection.model);
    },
  },
  'openai-chat': { createModel: createCompatibleModel },
  'thinking-chat': { createModel: createCompatibleModel },
} satisfies Record<(typeof apiProviders)[Connection['provider']]['protocol'], Adapter & {
  providerOptions?: (options: ModelOptions) => { openai: OpenAIResponsesProviderOptions } | { anthropic: AnthropicRequestOptions } | undefined;
  searchTool?: () => Promise<unknown>;
}>;

export function modelAdapter(provider: Connection['provider']) {
  return adapters[apiProviders[provider].protocol];
}

export function usesDeepSeekFiles(connection: Connection): boolean {
  return connection.provider === 'anthropic' && connection.model === 'deepseek-flash';
}

export function createModel(options: ModelOptions, apiKey: string) {
  const fetch = modelFetch(isThinking(options.effort) ? 150_000 : 90_000);
  return modelAdapter(options.connection.provider).createModel(options, {
    baseURL: options.baseURL,
    apiKey,
    fetch: usesDeepSeekFiles(options.connection) ||
      (options.connection.provider === 'deepseek' && supportsScreenshotToolImages(options.connection))
      ? deepSeekFilesFetch(fetch, options.baseURL, apiKey, options.deepSeekFileCache ?? createDeepSeekFileCache())
      : fetch,
  });
}
