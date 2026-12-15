/**
 * @created 2026-12-09
 * @description 将 DeepSeek 文本与图片附件上传到 Files API，并在消息里引用文件。
 * @author yunhungo
 */
import type { ModelMessage } from 'ai';
import { z } from 'zod';
import { chatStore } from '@/extension/chat-host.js';
import { documentBody } from './chat-transcript';

const attachmentMetadata = z.object({ filename: z.string().min(1) });
const fileReceipt = z.object({ id: z.string().min(1), expires_at: z.number().int().positive() });
const unavailableFile = z.object({ error: z.object({ code: z.literal('file_reference_unavailable') }) });
type FileReceipt = z.infer<typeof fileReceipt>;
const filesBeta = 'files-api-2025-04-14';
const receiptStoreKey = 'deepSeekFileReceipts:v1';
const maxReceipts = 50;
const receiptEntries = z.record(z.string(), z.unknown());
const digestPattern = /^[a-f0-9]{64}$/;

// Avoid allocating an intermediate JS array with an entry for every image byte.
function imageBytes(data: string) {
  const decoded = atob(data);
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
  return bytes;
}

const pendingLocks = new Map<string, Promise<unknown>>();

const textDocument = z.looseObject({
  type: z.literal('document'),
  title: z.string().optional(),
  source: z.object({ type: z.literal('text'), media_type: z.literal('text/plain'), data: z.string() }),
});
const block = z.looseObject({ type: z.string() });
const embeddedImage = z.object({ type: z.literal('image'), source: z.object({
  type: z.literal('base64'), media_type: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
  data: z.string().min(1),
}) });
const imageURL = z.object({ type: z.literal('image_url'), image_url: z.object({ url: z.string() }) });
const chatCalls = z.array(z.looseObject({ id: z.string(), function: z.looseObject({ name: z.string() }) }));
const messagesRequest = z.looseObject({
  messages: z.array(z.looseObject({
    role: z.string(),
    content: z.union([z.string(), z.array(block)]).nullish(),
  })),
});

export function deepSeekDocumentMessages(messages: ModelMessage[]): ModelMessage[] {
  return messages.map((message): ModelMessage => {
    if (message.role !== 'user' || typeof message.content === 'string') return message;
    return {
      ...message,
      content: message.content.map((part) => {
        if (part.type !== 'text') return part;
        const metadata = attachmentMetadata.safeParse(part.providerOptions?.dsquick);
        if (!metadata.success) return part;
        const text = documentBody(part.text);
        if (!text) return part;
        return {
          type: 'file',
          mediaType: 'text/plain',
          filename: metadata.data.filename,
          data: new TextEncoder().encode(text),
        };
      }),
    };
  });
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function withLock<T>(name: string, run: () => Promise<T>): Promise<T> {
  if (globalThis.navigator?.locks) return navigator.locks.request(name, run);
  const result = (pendingLocks.get(name) ?? Promise.resolve()).then(run);
  const tail = result.catch(() => undefined);
  pendingLocks.set(name, tail);
  return result.finally(() => {
    if (pendingLocks.get(name) === tail) pendingLocks.delete(name);
  });
}

function pruneReceipts(files: Map<string, FileReceipt>) {
  const cutoff = Date.now() + 5000;
  for (const [key, receipt] of files) {
    if (receipt.expires_at * 1000 <= cutoff) files.delete(key);
  }
  for (const key of files.keys()) {
    if (files.size <= maxReceipts) break;
    files.delete(key);
  }
}

function updateStoredReceipts(update?: (files: Map<string, FileReceipt>) => void) {
  return withLock(receiptStoreKey, async () => {
    try {
      const store = chatStore();
      const raw: unknown = (await store.get(receiptStoreKey))[receiptStoreKey];
      const files = new Map<string, FileReceipt>();
      for (const [key, value] of Object.entries(receiptEntries.safeParse(raw).data ?? {})) {
        const receipt = fileReceipt.safeParse(value).data;
        if (digestPattern.test(key) && receipt) files.set(key, receipt);
      }
      update?.(files);
      pruneReceipts(files);
      const next = Object.fromEntries(files);
      let saved = JSON.stringify(raw ?? {}) === JSON.stringify(next);
      if (!saved) saved = await store.set({ [receiptStoreKey]: next }).then(() => true, () => false);
      return { files, saved };
    } catch {
      return undefined;
    }
  });
}

export function createDeepSeekFileCache() {
  const memory = new Map<string, FileReceipt>();
  return {
    async get(key: string) {
      pruneReceipts(memory);
      const stored = await updateStoredReceipts();
      return memory.get(key) ?? stored?.files.get(key);
    },
    async set(key: string, receipt: FileReceipt) {
      const stored = await updateStoredReceipts((files) => {
        files.delete(key);
        files.set(key, receipt);
      });
      memory.delete(key);
      if (!stored?.saved) memory.set(key, receipt);
      pruneReceipts(memory);
    },
    async evict(rejected: ReadonlyMap<string, string>) {
      const remove = (files: Map<string, FileReceipt>) => {
        for (const [key, id] of rejected) {
          // A concurrent request can already have replaced this receipt.
          if (files.get(key)?.id === id) files.delete(key);
        }
      };
      remove(memory);
      await updateStoredReceipts(remove);
    },
  };
}

type FileCache = ReturnType<typeof createDeepSeekFileCache>;

export function deepSeekFilesFetch(fetch: typeof globalThis.fetch, baseURL: string, apiKey: string, cache: FileCache): typeof globalThis.fetch {
  const endpoint = new URL(baseURL);
  const normalizedBaseURL = endpoint.origin + endpoint.pathname.replace(/\/+$/, '');
  const filesURL = new URL(`${normalizedBaseURL}/files`);
  if (filesURL.origin === 'https://api.deepseek.com') filesURL.pathname = '/files';
  let namespace: Promise<string> | undefined;

  async function upload(filename: string, file: Blob, signal?: AbortSignal | null) {
    signal?.throwIfAborted();
    const form = new FormData();
    form.append('purpose', 'user_data');
    form.append('expires_after[anchor]', 'created_at');
    form.append('expires_after[seconds]', '3600');
    form.append('file', file, filename);
    const response = await fetch(filesURL, {
      method: 'POST',
      body: form,
      headers: { authorization: `Bearer ${apiKey}`, 'anthropic-beta': filesBeta },
      signal,
    });
    if (!response.ok) throw new Error(`附件「${filename}」上传失败（HTTP ${response.status}）。`);
    const receipt = fileReceipt.safeParse(await response.json());
    if (!receipt.success || receipt.data.expires_at * 1000 <= Date.now()) {
      throw new Error(`附件「${filename}」没有取得有效的文件编号。`);
    }
    return receipt.data;
  }

  return async (input, init) => {
    if (typeof init?.body !== 'string') return fetch(input, init);
    const { body, signal } = init;

    async function send(rejected?: ReadonlyMap<string, string>) {
      const request = messagesRequest.parse(JSON.parse(body));
      const used = new Map<string, string>();
      async function reference(filename: string, data: string, mediaType: string) {
        signal?.throwIfAborted();
        const key = await sha256(JSON.stringify([normalizedBaseURL, await (namespace ??= sha256(apiKey)), filename, data]));
        const fileId = used.get(key) ?? await withLock(`${receiptStoreKey}:${key}`, async () => {
          const existing = await cache.get(key);
          signal?.throwIfAborted();
          if (existing && existing.id !== rejected?.get(key)) return existing.id;
          const bytes = mediaType === 'text/plain' ? data : imageBytes(data);
          const receipt = await upload(filename, new Blob([bytes], { type: mediaType }), signal);
          await cache.set(key, receipt);
          return receipt.id;
        });
        used.set(key, fileId);
        return { type: 'file', file_id: fileId };
      }

      const imageCalls = new Set<string>();
      const jobs: (() => Promise<void>)[] = [];
      function collect(parts: z.infer<typeof block>[], documents: boolean) {
        for (const [index, part] of parts.entries()) {
          if (part.type === 'tool_result' && imageCalls.has(String(part.tool_use_id))) {
            const nested = z.array(block).safeParse(part.content);
            if (nested.success) {
              part.content = nested.data;
              collect(nested.data, false);
            }
            continue;
          }
          const file = documents && textDocument.safeParse(part).data;
          if (file) {
            jobs.push(async () => {
              parts[index] = { ...file, source: await reference(file.title || 'attachment.txt', file.source.data, 'text/plain') };
            });
            continue;
          }
          const image = embeddedImage.safeParse(part).data;
          const match = imageURL.safeParse(part).data?.image_url.url.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+=*)$/);
          const mediaType = image?.source.media_type ?? match?.[1];
          const data = image?.source.data ?? match?.[2];
          if (!data || !mediaType) continue;
          jobs.push(async () => {
            const source = await reference(`image.${mediaType.slice(6)}`, data, mediaType);
            parts[index] = image ? { ...part, source } : source;
          });
        }
      }
      for (const message of request.messages) {
        if (message.role === 'assistant') {
          for (const call of chatCalls.safeParse(message.tool_calls).data ?? []) {
            if (call.function.name === 'readPageImages') imageCalls.add(call.id);
          }
          if (Array.isArray(message.content)) for (const part of message.content) {
            if (part.type === 'tool_use' && part.name === 'readPageImages' && typeof part.id === 'string') imageCalls.add(part.id);
          }
        }
        if (!Array.isArray(message.content)) continue;
        if (message.role === 'user') collect(message.content, true);
        if (message.role === 'tool' && imageCalls.has(String(message.tool_call_id))) collect(message.content, false);
      }
      // Preserve content order even when uploads finish in reverse order.
      for (let i = 0; i < jobs.length; i += 8) await Promise.all(jobs.slice(i, i + 8).map(run => run()));
      if (!used.size) return { response: await fetch(input, init) };
      signal?.throwIfAborted();
      const headers = new Headers(init?.headers);
      const betas = new Set(headers.get('anthropic-beta')?.split(',').map((beta) => beta.trim()).filter(Boolean));
      betas.add(filesBeta);
      headers.set('anthropic-beta', Array.from(betas).join(','));
      const response = await fetch(input, { ...init, headers, body: JSON.stringify(request) });
      if (response.ok || !unavailableFile.safeParse(await response.clone().json().catch(() => null)).success) return { response };
      // The error can omit the failing ID, so invalidate only the receipts sent in this request.
      await cache.evict(used);
      return { response, rejected: used };
    }

    const first = await send();
    if (!first.rejected) return first.response;
    await first.response.body?.cancel().catch(() => undefined);
    return (await send(first.rejected)).response;
  };
}
