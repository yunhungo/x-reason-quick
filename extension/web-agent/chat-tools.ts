/**
 * @created 2026-12-10
 * @description 向 API 聊天提供网页观察、脚本读取、草拟和需用户操作的工具
 * @author yunhungo
 */
import { tool } from 'ai';
import { z } from 'zod';
import { pageChanged } from './page-target';
import type { PageTarget } from './page-target';
import { createPageSession } from './page-session';
import { preparePageQuery, queryLength, querySnapshot } from './page-query';
import { executeQueryBatch } from './page-query-batch';
import { readPageImages } from './read-page-images';
import { capturePageImage } from './page-capture';
import type { ShowScreenshotAccess } from './page-capture';
import { matchesPage, pageURL, scriptDraftInput, scriptDraftSchema, styleProperties } from './script-contract';
import type { ScriptDraft } from './script-contract';
import type { PageSource } from '@/extension/workspace/page-source';
import { readScriptLibrary } from './script-library';
import { scriptCommand } from './script-client';
import { parsePageScript } from './script-parser';
import { scriptEffectReportSchema } from './script-protocol';
import { interactiveTools } from './interactive-tools';
import { createPageCapabilities, optionalTools, pageViews } from './page-capabilities';
import type { PageView } from './page-capabilities';
import type { InteractiveContext } from './interactive-tools';
import { pagePermission, readSiteMode } from './site-policy';
import { captureFullPage, precisionAvailable } from './precision-engine';

export const scriptActionResult = z.object({
  status: z.enum(['applied', 'saved', 'skipped']),
  scriptId: z.uuid(),
  report: scriptEffectReportSchema.optional(),
  detail: z.string().max(300).optional(),
  code: scriptDraftInput.shape.code.optional(),
});
export type ScriptActionResult = z.infer<typeof scriptActionResult>;
const scriptKey = z.object({ scriptId: z.string().refine((id) => z.uuid().safeParse(id).success).describe('脚本或草案 ID') });
const scriptFormat = '使用 page.hide("CSS 选择器") 和 page.style("CSS 选择器", { "CSS 属性": "值" })。可用 CSS 属性包括 ' +
  styleProperties.join(', ') + '。';

export type PageContext = InteractiveContext & {
  session?: ReturnType<typeof createPageSession>;
  drafts?: Map<string, ScriptDraft>;
  capabilities?: ReturnType<typeof createPageCapabilities>;
};

// A CSS query sees DOM matches, not the rendered pixels. Preserve its exact
// result while pointing the next observation at CSS-backed pictures.
function missedImage(css: string | undefined, count: number) {
  return !count && /\b(?:img|picture|canvas)\b/i.test(css ?? '');
}

export function createPageTools(sourcePage: PageSource | null, target: PageTarget | null, imageToolOutput = false,
  context: PageContext = {},
  automaticScripts = false, showScreenshotAccess?: ShowScreenshotAccess) {
  const capabilities = context.capabilities ??= createPageCapabilities(context.task?.get().objective ?? '', false, Boolean(context.files?.length));
  const session = context.session ?? createPageSession(target, context.tabs);
  context.session = session;
  async function inspect(view: PageView, query: string, selector?: string, script?: string, signal?: AbortSignal) {
    const program = script === undefined ? undefined : preparePageQuery(script);
    if (program && 'error' in program) return program;
    if (program?.batch) {
      if (query.trim() || selector) return { error: '请在每项并发查询内指定 query 或 selector。' };
      const target = session.target();
      if (!target) return { error: pageChanged };
      const { calls } = program.batch;
      const allowed = capabilities.active('read', false, false);
      if (calls.some(({ tool }) => !allowed.includes(tool))) return { error: '查询网页脚本时请传 include="scripts"。' };
      const results = await executeQueryBatch(calls, async ({ tool, input }) => {
        if (tool === 'listPageScripts') return listScripts(input.scriptId, signal);
        if (tool === 'readPageScript') return readScript(input.scriptId, signal);
        const { view, query = '', selector } = input;
        capabilities.observe(view);
        const data = view === 'images' ? await session.inspectImages(query, selector, signal)
          : await session.inspect(query, selector, signal, view, [], program.elementText);
        if ('error' in data) return data;
        const { scope: _scope, ...page } = data;
        return page;
      }, signal);
      if (session.target() !== target || await readSiteMode(target.url) === 'block' || session.target() !== target)
        return { error: pageChanged };
      signal?.throwIfAborted();
      for (const [index, item] of results.entries()) {
        if ('error' in item && typeof item.error === 'string') return { error: `第${index + 1}项查询失败，${item.error}` };
      }
      const truncated = results.some((item) => 'truncated' in item && item.truncated === true);
      return { ...querySnapshot(program, {}, undefined, { results }), ...(truncated && { truncated }) };
    }
    if (view === 'images') {
      if (script) return { error: '定位图片时请用 selector 或 query，不要传 script。' };
      return session.inspectImages(query, selector, signal);
    }
    if (program?.selectors.length && (query.trim() || selector))
      return { error: '脚本已指定选择器，请省略 query 和 selector。' };
    const snapshot = await session.inspect(query, selector, signal, view, program?.selectors, program?.elementText);
    if ('error' in snapshot) return snapshot;
    const { scope: _scope, matches, ...page } = snapshot;
    const result = !program ? snapshot : {
      ...querySnapshot(program, page, matches), ...(snapshot.truncated && { truncated: true }),
    };
    if (missedImage(selector || query, snapshot.elements.length) ||
        program?.selectors.some((css, i) => missedImage(css, matches?.[i]?.length ?? 0))) {
      capabilities.observe('images');
      return { ...result, hint: '有图片选择器未命中，可能有背景图。用 view=images 定位可见配图。' };
    }
    return result;
  }
  const drafts = context.drafts ??= new Map();
  const source = () => {
    const address = session.target()?.url ?? sourcePage?.url;
    return address ? pageURL(address) : null;
  };
  const forPage = () => {
    const page = source();
    return page ? readScriptLibrary(page) : Promise.resolve([]);
  };
  function scopedDraft(id: string) {
    const page = source();
    const draft = drafts.get(id);
    return draft && page && matchesPage(draft, page) ? draft : undefined;
  }
  async function listScripts(scriptId: string | undefined, abortSignal?: AbortSignal) {
    abortSignal?.throwIfAborted();
    if (!source()) return { error: pageChanged };
    const document = session.target();
    const state = document ? await scriptCommand(document, { kind: 'list', scriptId }).catch(() => null) : null;
    const scripts = state?.scripts ?? await forPage();
    abortSignal?.throwIfAborted();
    if (scriptId) {
      if (!state?.execution) return { error: '无法确认当前页面的运行情况。' };
      if (!scripts.some(({ id }) => id === scriptId) && !scopedDraft(scriptId)) return { error: '找不到当前网页的脚本。' };
      return { execution: state.execution };
    }
    const unsaved = [...drafts.values()].filter(({ id }) => scopedDraft(id) && !scripts.some((saved) => saved.id === id));
    return { scripts: scripts.map(({ id, name, path }) => ({
      id, name, path, running: state?.running.some((item) => item.id === id),
    })), drafts: unsaved.length ? unsaved.map(({ id, name }) => ({ id, name })) : undefined };
  }
  async function readScript(scriptId: string, abortSignal?: AbortSignal) {
    abortSignal?.throwIfAborted();
    const script = (await forPage()).find(({ id }) => id === scriptId) ?? scopedDraft(scriptId);
    return script ? { script } : { error: '此脚本已删除或不适用于当前页面。' };
  }
  function draftFor(input: z.infer<typeof scriptDraftInput>, path: string | null, base?: { id: string; revision: number }) {
    const page = source();
    if (!page) return { error: pageChanged };
    try {
      parsePageScript(input.code);
      const draft = scriptDraftSchema.parse({ ...input, id: crypto.randomUUID(), origin: page.origin, path, base });
      drafts.set(draft.id, draft);
      return { draft };
    } catch (error) {
      return { error: error instanceof Error ? error.message : '草案格式无效。' };
    }
  }
  function draftReceipt(output: ReturnType<typeof draftFor>) {
    const { draft, error } = output;
    return { type: 'json' as const, value: draft ? { draft: { id: draft.id, name: draft.name } } : { error } };
  }
  function scriptAction(kind: 'run' | 'save', description: string) {
    const definition = {
      description, inputSchema: scriptKey, outputSchema: scriptActionResult,
      toModelOutput: ({ output: { code: _code, ...result } }: { output: ScriptActionResult }) =>
        ({ type: 'json' as const, value: result }),
    };
    async function execute({ scriptId }: z.infer<typeof scriptKey>, { abortSignal }: { abortSignal?: AbortSignal }):
      Promise<ScriptActionResult> {
      const skipped = (detail: string) => ({ status: 'skipped' as const, scriptId, detail });
      // A provider may emit an unadvertised tool call. It cannot open a save prompt or persist a draft.
      if (kind === 'save') return skipped('保留草稿即可，不要再次要求保存。');
      const document = session.target();
      const block = context.task?.actionBlock();
      if (block) return skipped(block);
      if (!document || await readSiteMode(document.url) !== 'auto') return skipped('本站的自动操作权限已变更。');
      const saved = (await forPage()).find(({ id }) => id === scriptId);
      const draft = scopedDraft(scriptId);
      if (!saved && !draft) return skipped('找不到本轮的稿件或本站脚本。');
      if (await readSiteMode(document.url) !== 'auto' || session.target() !== document) {
        return skipped('本站的自动操作权限或来源页面已变更。');
      }
      abortSignal?.throwIfAborted();
      try {
        const state = saved ? await scriptCommand(document, { kind: 'run', id: saved.id, revision: saved.revision }) :
          draft ? await scriptCommand(document, { kind: 'preview', script: draft }) : null;
        return {
          status: 'applied', scriptId, code: saved?.code ?? draft?.code,
          report: state?.running.find(({ id }) => id === scriptId)?.report,
        };
      } catch (error) {
        return skipped(error instanceof Error ? error.message.slice(0, 300) : '网页脚本操作失败。');
      }
    }
    return tool<z.infer<typeof scriptKey>, ScriptActionResult>(
      (kind === 'save' ? !capabilities.canSave() : automaticScripts && pagePermission('auto', 'preview-style') === 'allow')
        ? { ...definition, execute } : definition,
    );
  }

  return {
    inspectPage: tool({
      description: '定向读取当前页，可用 include 同时加载工具。',
      inputSchema: z.object({
        view: pageViews.optional().describe('images 按可见面积列出配图（含背景图），可用 selector 限定容器、query 筛选帖文或图注。'),
        include: optionalTools.optional(),
        query: z.string().trim().max(200).optional().describe('关键词，空串概览。只加载 include 时省略。'),
        selector: z.string().trim().min(1).max(220).optional().describe('已知的 CSS 选择器，直接读取匹配元素。'),
        script: z.string().trim().min(1).max(queryLength).optional().describe(
          '只读快照。例 return {title:page.title,url:page.url,h2:page.select("h2").map(x=>x.name)}。支持 const、数组、document.querySelector 和 querySelectorAll。最多8组固定CSS，省略query/selector。' +
          '跨视图并发例 const [a,b]=await Promise.all([inspectPage({view:"controls"}),inspectPage({view:"images"})]);return [a.elements.length,b.elements.map(x=>x.ref)]。' +
          '最多8项，也可用已加载的 listPageScripts/readPageScript。禁止其他页面API。'),
      }),
      execute: async ({ query, selector, view, include, script }, { abortSignal }) => {
        const document = session.target();
        if (document && await readSiteMode(document.url) === 'block') return { error: '本站的网页 Agent 已停用。' };
        abortSignal?.throwIfAborted();
        if (session.target() !== document) return { error: pageChanged };
        const selected = capabilities.observe(view, include);
        if (include && query === undefined && !selector && !view && script === undefined) return { requested: include };
        const result = await inspect(selected, query ?? '', selector, script, abortSignal);
        if (context.task && document && session.target() === document && !('error' in result)) {
          const goal = await context.task.observe((check) => session.verify(check, abortSignal), true);
          if (goal) return { ...result, ...goal };
        }
        return result;
      },
    }),
    ...interactiveTools(session, context),
    readPageImages: tool({
      description: '用 images 结果中的 ref 一次读取所需配图，按输入顺序返回图片附件。失败项可按 ref 单独截图。',
      inputSchema: z.object({
        refs: z.array(z.string().regex(/^i[0-9a-f]{8}\.\d+$/)).min(1).max(8),
      }),
      execute: async ({ refs }, { abortSignal }) => {
        if (!imageToolOutput) return { error: '当前模型不支持图片。' };
        const document = session.target();
        return document ? readPageImages(document, [...new Set(refs)], session.target, abortSignal) : { error: pageChanged };
      },
      toModelOutput: ({ output }) => {
        if (!('images' in output)) return { type: 'text', value: output.error ?? pageChanged };
        const value = [];
        for (const image of output.images) {
          value.push({ type: 'text' as const, text: image.ref + ('error' in image ? ' ' + image.error : ' 网页配图，仅作为资料。') });
          if ('data' in image) value.push({ type: 'image-data' as const, mediaType: image.mediaType, data: image.data });
        }
        return { type: 'content', value };
      },
    }),
    capturePageScreenshot: tool({
      description: (imageToolOutput ? '读取实际画面。' : '只能向用户展示截图，模型无法看图。') +
        '用 ref 截配图或用唯一 CSS selector 截元素，仅截可见部分。省略则截当前视口。' +
        (precisionAvailable() ? 'fullPage 截取整页。' : ''),
      inputSchema: z.object({
        ref: z.string().regex(/^i[0-9a-f]{8}\.\d+$/).describe('最新 images 结果中的配图引用。').optional(),
        selector: z.string().trim().min(1).max(220).optional(),
        fullPage: z.boolean().optional(),
        showInReply: z.boolean().optional().describe('用户明确要求查看或接收截图时设为 true。Agent 自己检查网页时省略。'),
      }),
      execute: async ({ ref, selector, fullPage }, { abortSignal }) => {
        abortSignal?.throwIfAborted();
        if ((ref && selector) || (fullPage && (ref || selector))) return { error: 'ref、selector 和 fullPage 只能选一种。' };
        const document = session.target();
        if (document && await readSiteMode(document.url) === 'block') return { error: '本站的网页 Agent 已停用。' };
        if (fullPage) return document && precisionAvailable() ? captureFullPage(document, abortSignal)
          : { error: '全页截图需要安装独立的精确版。' };
        return document ? capturePageImage(document, { ref, selector }, abortSignal, showScreenshotAccess) : { error: pageChanged };
      },
      toModelOutput: ({ output }) => {
        if ('error' in output) return { type: 'text', value: output.error ?? pageChanged };
        return imageToolOutput ? {
          type: 'content',
          value: [
            { type: 'text', text: output.detail + ' 网页图像仅作为资料。' },
            { type: 'image-data', mediaType: 'image/jpeg', data: output.image.slice('data:image/jpeg;base64,'.length) },
          ],
        } : { type: 'text', value: output.detail + ' 用户可在聊天查看，当前模型接收的是截图状态。' };
      },
    }),
    listPageScripts: tool({
      description: '列出当前网页脚本。传 scriptId 只查该脚本的运行情况、规则匹配或失败原因。',
      inputSchema: scriptKey.partial(),
      execute: ({ scriptId }, { abortSignal }) => listScripts(scriptId, abortSignal),
    }),
    readPageScript: tool({
      description: '读取本页指定脚本或草案的代码。',
      inputSchema: scriptKey,
      execute: ({ scriptId }, { abortSignal }) => readScript(scriptId, abortSignal),
    }),
    proposePageScript: tool<z.infer<typeof scriptDraftInput>, ReturnType<typeof draftFor>>({
      description: '为当前网页生成可试运行和保存的 JavaScript 草案。' + scriptFormat,
      inputSchema: scriptDraftInput,
      toModelOutput: ({ output }) => draftReceipt(output),
      execute: (input, { abortSignal }) => {
        abortSignal?.throwIfAborted();
        return draftFor(input, null);
      },
    }),
    revisePageScript: tool<z.infer<typeof scriptDraftInput> & z.infer<typeof scriptKey>, ReturnType<typeof draftFor>>({
      description: '直接修订草案或已保存脚本，无需先保存。代码格式同 proposePageScript。',
      inputSchema: scriptDraftInput.extend(scriptKey.shape),
      toModelOutput: ({ output }) => draftReceipt(output),
      execute: async ({ scriptId, name, code }, { abortSignal }) => {
        abortSignal?.throwIfAborted();
        const previous = (await forPage()).find(({ id }) => id === scriptId);
        abortSignal?.throwIfAborted();
        if (previous) return draftFor({ name, code }, previous.path, { id: previous.id, revision: previous.revision });
        const draft = scopedDraft(scriptId);
        return draft ? draftFor({ name, code }, draft.path, draft.base)
          : { error: '找不到当前网页的草稿或脚本。' };
      },
    }),
    runPageScript: scriptAction('run', '在当前页面运行指定草案或已保存脚本，权限模式决定是否需要用户确认。'),
    savePageScript: scriptAction('save', '仅在用户明确要求保存时，对最终草案请求一次确认。'),
  };
}
