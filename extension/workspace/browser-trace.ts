/**
 * @created 2026-12-11
 * @description 将网页工具的实际调用和结果投影为可保存的脱敏聊天记录
 * @author yunhungo
 */
import { z } from 'zod';
import { pageToolNames } from '@/extension/web-agent/page-capabilities';
import { codeLimit } from '@/extension/web-agent/script-contract';
import type { WorkspaceMessage } from './agent';

const requestLimit = 8000;
const responseLimit = 16000;
const screenshotPrefix = 'data:image/jpeg;base64,';
const internalIds = new Set(['id', 'ref', 'scope', 'scriptId', 'toolCallId']);
const idProperty = /(?<!\\)"(?:id|ref|scope|scriptId|toolCallId)"\s*:/;
export const browserTraceSchema = z.array(z.object({
  id: z.string().max(160),
  tool: z.string().max(48),
  state: z.enum(['waiting', 'running', 'success', 'partial', 'failure', 'denied', 'needs-user', 'already-met']),
  position: z.number().int().nonnegative().optional().catch(undefined),
  draftId: z.uuid().optional().catch(undefined),
  verified: z.literal(true).optional().catch(undefined),
  plan: z.array(z.string().max(80)).max(6).optional().catch(undefined),
  parameters: z.string().max(requestLimit).optional(),
  response: z.string().max(responseLimit).optional(),
  responseTruncated: z.literal(true).optional(),
  code: z.string().max(codeLimit).optional(),
  screenshot: z.string().startsWith(screenshotPrefix).max(8_000_000).optional().catch(undefined),
  showInReply: z.literal(true).optional().catch(undefined),
  // Keep the receipt from earlier versions of the transcript.
  result: z.string().max(420).optional(),
})).max(32);
export type BrowserTrace = z.infer<typeof browserTraceSchema>;
export const browserTracePart = 'dsquick-browser-steps';

const labels: Record<string, string> = {
  readPage: '读取网页选区',
  inspectPage: '读取网页',
  planPageTask: '任务计划',
  clickPageElement: '点击控件',
  capturePageScreenshot: '截取网页',
  fillPageFields: '填写表单',
  submitPageForm: '提交表单',
  uploadPageFile: '选中文件',
  managePageTabs: '管理任务标签页',
  handlePageDialog: '处理网页对话框',
  listPageScripts: '查找网页脚本',
  readPageScript: '读取网页脚本',
  proposePageScript: '生成脚本',
  revisePageScript: '修订脚本',
  runPageScript: '运行脚本',
  savePageScript: '保存脚本',
};

export function browserToolTitle(tool: string) {
  return labels[tool] ?? '网页操作';
}

export function browserStepTarget({ tool, parameters }: BrowserTrace[number]) {
  if (!parameters || parameters === '{}') return;
  let input: Record<string, unknown>;
  try {
    input = shape(JSON.parse(parameters));
  } catch {
    // Truncated previews are only useful in the expanded details.
    return;
  }
  if (tool === 'managePageTabs') {
    switch (input.action) {
      case 'open': return '打开';
      case 'close': return '关闭';
      case 'select': return '切换';
      case 'list': return '查看';
    }
  }
  if (tool === 'handlePageDialog' && typeof input.accept === 'boolean') return input.accept ? '确认' : '取消';
  if (tool === 'fillPageFields' && Array.isArray(input.fields)) {
    return input.fields.map((field) => shape(field).name).filter((name) => typeof name === 'string').join('、');
  }
  const target = tool === 'uploadPageFile' ? input.filename : tool === 'inspectPage' ? input.query || input.selector : input.name;
  return typeof target === 'string' ? target.trim() : undefined;
}

export function browserPayloadForDisplay(payload?: string) {
  if (!payload || payload === '{}') return;
  if (!idProperty.test(payload)) return payload;
  try {
    const visible = JSON.stringify(JSON.parse(payload), (key, value: unknown) => internalIds.has(key) ? undefined : value, 2);
    return visible === '{}' ? undefined : visible;
  } catch {
    // Older bounded previews may end mid-object.
    return payload.split('\n').filter((line) => !idProperty.test(line)).join('\n').trim() || undefined;
  }
}

type BrowserToolPart = Extract<WorkspaceMessage['parts'][number], { toolCallId: string; state: string }>;

function isBrowserToolPart(part: WorkspaceMessage['parts'][number]): part is BrowserToolPart {
  return 'toolCallId' in part && 'state' in part && (part.type === 'tool-readPage' ||
    pageToolNames.some((name) => part.type === `tool-${name}`));
}

export function hasBrowserReceipt(parts: WorkspaceMessage['parts']) {
  return parts.some((part) => isBrowserToolPart(part) && part.state.startsWith('output-'));
}

function shape(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function redact(value: string) {
  return value.replace(/\bdata:[^\s"'{}]+/gi, '[附件]').replace(/([?&][^=&\s]+)=([^&\s]+)/g, '$1=[隐藏]');
}

function parameters(source: Record<string, unknown>) {
  const safe: Record<string, unknown> = {};
  for (const key of ['name', 'query', 'selector', 'view', 'include', 'filename', 'action', 'url']) {
    if (typeof source[key] === 'string') safe[key] = source[key];
  }
  for (const key of ['fullPage', 'accept', 'tabId']) {
    if (typeof source[key] === 'boolean' || typeof source[key] === 'number') safe[key] = source[key];
  }
  if (Array.isArray(source.fields)) safe.fields = source.fields.slice(0, 12).map((field) => ({
    name: shape(field).name, value: '[输入值已隐藏]',
  }));
  if (source.values && typeof source.values === 'object') safe.values = '[输入值已隐藏]';
  if (source.expect && typeof source.expect === 'object') {
    safe.expect = source.expect;
  }
  return preview(safe, requestLimit).text;
}

function preview(value: unknown, limit: number) {
  const json = JSON.stringify(value, (key, item: unknown) => {
    if (key === 'image' || key === 'code' || internalIds.has(key)) return undefined;
    return typeof item === 'string' ? redact(item) : item;
  }, 2);
  return { text: json && (json.length > limit ? json.slice(0, limit - 2) + '\n…' : json), truncated: Boolean(json && json.length > limit) };
}

export function browserTrace(parts: WorkspaceMessage['parts'], positions: readonly number[], live: boolean): BrowserTrace {
  return parts.flatMap((part, index): BrowserTrace => {
    if (!isBrowserToolPart(part)) return [];
    const settled = part.state.startsWith('output-');
    if (!live && !settled) return [];
    const tool = part.type.slice(5);
    const input = shape('input' in part ? part.input : undefined);
    const rawOutput = part.state === 'output-error' ? { error: part.errorText } : 'output' in part ? part.output : undefined;
    const output = shape(rawOutput);
    const denied = part.state === 'output-denied' || (output.status === 'skipped' && !output.detail);
    const state = denied ? 'denied' : part.state === 'output-error' || output.error || output.status === 'blocked' || output.status === 'skipped' ? 'failure'
      : part.state === 'approval-requested' ? 'waiting' : !settled ? 'running'
        : output.status === 'needs-user' || output.status === 'already-met' ? output.status
          : ['partial', 'changed', 'unverified'].includes(String(output.status)) ? 'partial' : 'success';
    const result = output.detail ?? output.error;
    const draft = shape(output.draft);
    const code = tool === 'inspectPage' && typeof input.script === 'string' ? redact(input.script) :
      output.code ?? draft.code ?? shape(output.script).code ?? input.code;
    const screenshot = live && tool === 'capturePageScreenshot' && typeof output.image === 'string' &&
      output.image.startsWith(screenshotPrefix) ? output.image : undefined;
    const response = preview(rawOutput, responseLimit);
    return [{
      id: part.toolCallId.slice(0, 160), tool, state, position: positions[index],
      draftId: typeof draft.id === 'string' ? draft.id : undefined,
      verified: output.status === 'verified' || output.goalMet === true ? true : undefined,
      plan: tool === 'planPageTask' ? z.array(z.string().max(80)).max(6).safeParse(output.steps).data : undefined,
      parameters: parameters(tool === 'readPageScript' ? { name: shape(output.script).name } : input),
      response: response.text, responseTruncated: response.truncated ? true : undefined,
      code: typeof code === 'string' && code.length <= codeLimit ? code : undefined,
      result: typeof result === 'string' ? redact(result).slice(0, 420) : undefined,
      screenshot, showInReply: screenshot && input.showInReply === true ? true : undefined,
    }];
  }).slice(-32);
}
