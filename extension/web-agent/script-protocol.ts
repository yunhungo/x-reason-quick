/**
 * @created 2026-12-10
 * @description 定义工作台和扩展后台之间的脚本管理消息
 * @author yunhungo
 */
import { z } from 'zod';
import { pageURL, savedScriptSchema, scriptDraftSchema } from './script-contract';

export const scriptMessageType = 'dsquick-web-script';
const id = z.uuid();
const scriptCommand = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('list'), scriptId: id.optional() }),
  z.object({ kind: z.literal('save'), script: scriptDraftSchema }),
  z.object({ kind: z.literal('preview'), script: scriptDraftSchema }),
  z.object({ kind: z.literal('run'), id, revision: z.number().int().nonnegative().optional() }),
  z.object({ kind: z.literal('pause'), id }),
  z.object({ kind: z.literal('delete'), id }),
  z.object({ kind: z.literal('auto'), id, enabled: z.boolean() }),
]);
export const scriptMessageSchema = z.object({
  type: z.literal(scriptMessageType),
  target: z.object({
    tabId: z.number().int().positive(),
    documentId: z.string().min(1).max(96),
    url: z.string().max(16000).refine((value) => Boolean(pageURL(value))),
  }),
  command: scriptCommand,
});
export const scriptEffectReportSchema = z.object({
  rules: z.number().int().nonnegative(),
  matchedRules: z.number().int().nonnegative(),
  sampledElements: z.number().int().nonnegative(),
  changedElements: z.number().int().nonnegative(),
  examples: z.array(z.object({ selector: z.string(), property: z.string(), before: z.string(), after: z.string() })).max(6),
});
export type ScriptEffectReport = z.infer<typeof scriptEffectReportSchema>;
const executionSchema = z.object({
  status: z.enum(['running', 'paused', 'inactive', 'failed']),
  time: z.number().optional(), auto: z.boolean().optional(), error: z.string().optional(),
  rules: z.number().optional(), matched: z.number().optional(),
});
export type ScriptExecution = z.infer<typeof executionSchema>;
export const scriptStateSchema = z.object({
  scripts: z.array(savedScriptSchema),
  execution: executionSchema.optional(),
  running: z.array(savedScriptSchema.pick({ id: true, name: true }).extend({ report: scriptEffectReportSchema.optional() })),
});
export const scriptReplySchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), state: scriptStateSchema }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);
export type ScriptCommand = z.infer<typeof scriptCommand>;
export type ScriptState = z.infer<typeof scriptStateSchema>;
export type ScriptReply = z.infer<typeof scriptReplySchema>;
