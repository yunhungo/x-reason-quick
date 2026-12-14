/**
 * @created 2026-12-11
 * @description 把网页任务的操作和审批接入聊天工具
 * @author yunhungo
 */
import { tool } from 'ai';
import { z } from 'zod';
import { pageClickInput, pageExpectation } from './page-interaction';
import type { PageClickInput } from './page-interaction';
import { formToolInput } from './form-program';
import { uploadPageInput } from './page-form';
import type { PageFile, PageFormResult } from './page-form';
import { pageTabInput } from './page-tabs';
import type { createPageTabs } from './page-tabs';
import type { createPageSession } from './page-session';
import type { BrowserTask } from './browser-task';
import { taskPlan } from './task-runtime';
import type { PageCheck } from './task-runtime';
import { canChangePage, pagePermission, readSiteMode } from './site-policy';
import { pageDialog, resolvePageDialog } from './precision-engine';
import { hostPermission } from './script-contract';

export type InteractiveContext = {
  task?: BrowserTask;
  tabs?: ReturnType<typeof createPageTabs>;
  files?: readonly PageFile[];
};
type Session = ReturnType<typeof createPageSession>;
type Result = { status?: string; error?: string; dispatched?: boolean | 'unknown' };

export function interactiveTools(session: Session, context: InteractiveContext) {
  const auto = new Set<string>();
  const refusedClicks = new Map<string, Awaited<ReturnType<Session['click']>>>();
  const refusedFills = new Map<string, PageFormResult>();
  const mode = () => {
    const document = session.target();
    return document ? readSiteMode(document.url) : Promise.resolve('ask' as const);
  };
  function approval(action: Parameters<typeof pagePermission>[1]) {
    return async (_input: unknown, { toolCallId }: { toolCallId: string }) => {
      if (pagePermission(await mode(), action) !== 'allow') return true;
      auto.add(toolCallId);
      return false;
    };
  }
  function approveClick(mode?: 'submit') {
    return async (input: PageClickInput, options: { toolCallId: string }) => {
      const action = await session.checkClick(input, mode);
      if (action === 'manual' || action === 'stale') {
        refusedClicks.set(options.toolCallId, action === 'manual'
          ? { status: 'needs-user', dispatched: false, detail: '请在网页中亲自完成这项操作。' }
          : { status: 'blocked', dispatched: false, detail: '按钮引用已过期，请重新查看当前页面。' });
        return false;
      }
      return approval(mode ?? (action === 'navigate' ? 'navigate' : 'click'))(input, options);
    };
  }
  function click(input: PageClickInput, id: string, signal?: AbortSignal, mode?: 'submit' | 'auto'): ReturnType<Session['click']> {
    const refused = refusedClicks.get(id);
    refusedClicks.delete(id);
    if (refused) return Promise.resolve(refused);
    return session.click(input, id, signal, mode);
  }
  function checkFor(expect?: PageCheck['expect']) {
    const target = session.target();
    if (!target || !expect) return;
    const path = new URL(target.url).pathname;
    return path.length <= 2000 ? { tabId: target.tabId, path, expect } : undefined;
  }
  function perform<T extends Result>(kind: string, title: string, key: string, execute: (automatic: boolean) => Promise<T>,
    signal: AbortSignal | undefined, callId: string, check?: PageCheck) {
    const target = session.target();
    const automatic = auto.delete(callId);
    const checked = async () => {
      signal?.throwIfAborted();
      const current = await mode();
      if (automatic && current !== 'auto') return { error: '本站的自动操作权限已变更。' };
      if (session.target() !== target) return { error: '任务标签页已切换，请重新观察。' };
      return canChangePage(current) ? execute(automatic) : { error: '本站当前只允许观察。' };
    };
    if (!context.task) return checked();
    const identity = JSON.stringify([target?.tabId, target && new URL(target.url).pathname, key]);
    return context.task.perform(kind, title, identity, checked, signal, check);
  }

  return {
    planPageTask: tool({
      description: '复杂任务开始前登记简短步骤和最终可验证的页面条件。步骤中不要写输入值。计划只登记一次。',
      inputSchema: taskPlan,
      execute: async ({ steps, expect }) => {
        const check = checkFor(expect);
        if (!context.task || !check) return { error: '当前页面无法建立计划。' };
        return context.task.plan(steps, check);
      },
    }),
    clickPageElement: tool({
      description: '点击来源网页里已观察的普通控件或站内链接，并检查指定结果。',
      inputSchema: pageClickInput,
      needsApproval: approveClick(),
      execute: (input, { toolCallId, abortSignal }) => perform('点击', input.name,
        JSON.stringify(['click', session.observedSelector(input.ref) ?? input.ref, input.name]),
        (automatic) => click(input, toolCallId, abortSignal, automatic ? 'auto' : undefined),
        abortSignal, toolCallId, checkFor(input.expect)),
    }),
    fillPageFields: tool({
      description: '一次填写整组普通字段，不提交。传 fields 或只读 script，如 return {"昵称":"小蓝","城市":"杭州","订阅":true}。' +
        '也可从 page.elements 或 page.select 返回 {ref,name,value} 数组。只填用户明确提供的值，敏感项交给用户。',
      inputSchema: formToolInput(session),
      needsApproval: async (input, options) => {
        const check = await session.checkFields(input);
        if (check.status === 'verified') return approval('fill')(input, options);
        // Return the refusal itself, never an executable request, even if the page changes before execute.
        refusedFills.set(options.toolCallId, check);
        return false;
      },
      execute: (input, { abortSignal, toolCallId }) => {
        const refused = refusedFills.get(toolCallId);
        refusedFills.delete(toolCallId);
        const targets = input.fields.map(({ ref }) => session.observedSelector(ref) ?? ref);
        return perform('填写', `填写 ${input.fields.length} 项字段`, 'fill:' + JSON.stringify(targets),
          async () => refused ?? session.fill(input, abortSignal), abortSignal, toolCallId);
      },
    }),
    submitPageForm: tool({
      description: '请求用户确认提交普通表单，随后验证明确的页面结果。密码、支付和验证码交给用户。',
      inputSchema: pageClickInput.extend({ expect: pageExpectation }),
      needsApproval: approveClick('submit'),
      execute: (input, { toolCallId, abortSignal }) => perform('提交', input.name,
        JSON.stringify(['submit', session.observedSelector(input.ref) ?? input.name]),
        () => click(input, toolCallId, abortSignal, 'submit'), abortSignal, toolCallId, checkFor(input.expect)),
    }),
    uploadPageFile: tool({
      description: '确认后为已观察到的文件框选中用户在本轮附加的文件。此操作不提交表单。',
      inputSchema: uploadPageInput,
      needsApproval: approval('upload'),
      execute: (input, { abortSignal, toolCallId }) => perform('选中文件', '选中本轮附件', 'file:' + input.name,
        () => session.upload(input, context.files ?? [], abortSignal), abortSignal, toolCallId),
    }),
    managePageTabs: tool({
      description: '列出本任务的标签页、在同站打开后台标签页，或选择、关闭任务打开的标签页。选择只切换 Agent 的页面上下文。',
      inputSchema: pageTabInput,
      needsApproval: async (input, options) => {
        if (input.action === 'list' || input.action === 'select') return false;
        const document = session.target();
        if (input.action === 'open' && document && !await chrome.permissions.contains({ origins: [hostPermission(new URL(document.url))] })) return true;
        return approval(input.action === 'open' ? 'open-tab' : 'close-tab')(input, options);
      },
      execute: (input, { abortSignal, toolCallId }) => input.action === 'list' || input.action === 'select'
        ? session.tabCommand(input, abortSignal)
        : perform('标签页', input.action === 'open' ? '打开站内标签页' : '关闭任务标签页', 'tab:' + JSON.stringify(input),
          () => session.tabCommand(input, abortSignal), abortSignal, toolCallId),
    }),
    handlePageDialog: tool({
      description: '请求用户确认或取消精确版中正在等待的网页对话框。',
      inputSchema: z.object({ accept: z.boolean() }),
      needsApproval: approval('dialog'),
      execute: ({ accept }, { abortSignal, toolCallId }) => {
        const current = session.target();
        if (!current || !pageDialog(current.tabId)) return { error: '没有等待的网页对话框。' };
        return perform('对话框', accept ? '确认网页对话框' : '取消网页对话框', 'dialog:' + current.tabId,
          () => resolvePageDialog(current, accept), abortSignal, toolCallId);
      },
    }),
  };
}
