/**
 * @created 2026-12-10
 * @description 定义工作台和扩展后台之间的脚本管理消息
 * @author yunhungo
 */
import { z } from 'zod';
import { pageURL, savedScriptSchema } from './script-contract';

export const scriptMessageType = 'dsquick-web-script';
const scriptEditSchema = savedScriptSchema.omit({ autoRun: true });
const id = z.uuid();
const scriptCommand = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('list') }),
  z.object({ kind: z.literal('save'), script: scriptEditSchema }),
  z.object({ kind: z.literal('preview'), script: scriptEditSchema }),
  z.object({ kind: z.literal('run'), id }),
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
export const scriptStateSchema = z.object({
  scripts: z.array(savedScriptSchema),
  running: z.array(savedScriptSchema.pick({ id: true, name: true })),
});
export const scriptReplySchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), state: scriptStateSchema }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);
export type ScriptEdit = z.infer<typeof scriptEditSchema>;
export type ScriptCommand = z.infer<typeof scriptCommand>;
export type ScriptState = z.infer<typeof scriptStateSchema>;
export type ScriptReply = z.infer<typeof scriptReplySchema>;
