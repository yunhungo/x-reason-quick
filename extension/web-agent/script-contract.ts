/**
 * @created 2026-12-10
 * @description 定义网页脚本的作用范围、存储格式和可用样式属性
 * @author yunhungo
 */
import '@/extension/workspace/zod-csp';
import { z } from 'zod';

export const scriptStorageKey = 'dsquick:webScripts:v1';
export const scriptLimit = 100;
export const codeLimit = 8000;
export const ruleLimit = 40;
export const styleProperties = [
  'color-scheme', 'color', 'background-color', 'border-color', 'border-top-color',
  'border-right-color', 'border-bottom-color', 'border-left-color', 'outline-color',
  'box-shadow', 'text-shadow', 'text-decoration-color', 'caret-color', 'accent-color',
  'fill', 'stroke', 'opacity', 'font-size', 'font-weight', 'font-family', 'line-height',
  'letter-spacing', 'text-decoration-line', 'border-radius', 'padding', 'margin',
  'max-width', 'width', 'display', 'visibility',
] as const;

export type StyleProperty = (typeof styleProperties)[number];
export type PageRule = { selector: string; styles: [StyleProperty, string][]; hide?: true };

export function pageURL(value: string) {
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url;
  } catch { /* The browser may be showing an internal page. */ }
}

export function hostPermission(url: URL) {
  return `${url.protocol}//${url.hostname}/*`;
}

const scriptOrigin = z.string().max(300).refine((value) => pageURL(value)?.origin === value);
const scriptPath = z.string().max(2048).startsWith('/').refine((value) => !/[?#]/.test(value));
export const scriptDraftInput = z.object({
  name: z.string().trim().min(1).max(80),
  code: z.string().trim().min(1).max(codeLimit),
});
export const scriptEditSchema = scriptDraftInput.extend({
  id: z.uuid(),
  origin: scriptOrigin,
  path: scriptPath.nullable(),
});
const scriptRevision = z.number().int().nonnegative();
export const scriptDraftSchema = scriptEditSchema.extend({
  base: z.object({ id: z.uuid(), revision: scriptRevision }).optional(),
});
export const savedScriptSchema = scriptEditSchema.extend({ autoRun: z.boolean(), revision: scriptRevision.default(0) });
export const scriptReferenceSchema = scriptEditSchema.pick({ id: true, name: true, origin: true, path: true });

export type ScriptEdit = z.infer<typeof scriptEditSchema>;
export type ScriptDraft = z.infer<typeof scriptDraftSchema>;
export type SavedScript = z.infer<typeof savedScriptSchema>;
export type ScriptScope = Pick<SavedScript, 'origin' | 'path'>;
export type ScriptReference = z.infer<typeof scriptReferenceSchema>;
export type RunningScript = Pick<SavedScript, 'id' | 'name'>;

export function matchesPage(script: ScriptScope, url: URL) {
  return script.origin === url.origin && (script.path === null || script.path === url.pathname);
}
