/**
 * @created 2026-12-10
 * @description 在隔离世界中应用、查询及撤销当前文档的样式脚本
 * @author yunhungo
 */
import type { PageRule, RunningScript, SavedScript } from './script-contract';

type CompiledScript = Pick<SavedScript, 'id' | 'origin' | 'path' | 'name' | 'code'> & { rules: PageRule[] };
export type PageEffect =
  | { kind: 'status' }
  | { kind: 'validate' | 'run'; script: CompiledScript }
  | { kind: 'pause' | 'remove'; id: string }
  | { kind: 'sync'; scripts: CompiledScript[] };

// Chrome serializes this function for the isolated world.
export function updatePageEffects(expectedURL: string, effect: PageEffect): { running: RunningScript[] } | { error: string } {
  if (location.href !== expectedURL) return { error: '网页已切换，请重新打开脚本管理。' };
  type ActiveScript = Omit<CompiledScript, 'rules'> & { sheet: CSSStyleSheet; auto: boolean };
  type DocumentEffects = { active: Map<string, ActiveScript>; paused: Set<string> };
  const world = globalThis as typeof globalThis & { dsquickWebScriptEffects?: DocumentEffects };
  const matches = ({ origin, path }: Pick<SavedScript, 'origin' | 'path'>) =>
    location.origin === origin && (path === null || path === location.pathname);
  function removeSheet(sheet: CSSStyleSheet) {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((current) => current !== sheet);
  }
  function compile(script: CompiledScript) {
    if (!matches(script)) throw new Error('脚本的适用范围不包含当前页面。');
    const sheet = new CSSStyleSheet();
    for (const { selector, styles, hide } of script.rules) {
      try { document.querySelector(selector); } catch { throw new Error(`无效的 CSS 选择器「${selector}」。`); }
      sheet.insertRule(`:is(${selector}):not([data-dsquick], [data-dsquick] *)${hide ? ':not(html, body)' : ''} {}`, sheet.cssRules.length);
      const rule = sheet.cssRules[sheet.cssRules.length - 1];
      if (!(rule instanceof CSSStyleRule)) throw new Error(`无效的 CSS 选择器「${selector}」。`);
      for (const [property, value] of styles) {
        if (!CSS.supports(property, value)) throw new Error(`CSS 属性「${property}」的值无效。`);
        rule.style.setProperty(property, value, 'important');
      }
    }
    return sheet;
  }

  let state = world.dsquickWebScriptEffects;
  function installState(): DocumentEffects {
    if (state) return state;
    const current: DocumentEffects = { active: new Map(), paused: new Set() };
    let path = location.pathname;
    window.navigation?.addEventListener('currententrychange', () => {
      if (path === location.pathname) return;
      path = location.pathname;
      current.paused.clear();
      for (const [id, script] of current.active) {
        if (matches(script)) continue;
        removeSheet(script.sheet);
        current.active.delete(id);
      }
    });
    world.dsquickWebScriptEffects = current;
    return current;
  }
  function apply(active: Map<string, ActiveScript>, script: CompiledScript, auto: boolean) {
    const previous = active.get(script.id);
    if (previous?.code === script.code && previous.path === script.path && previous.name === script.name &&
        document.adoptedStyleSheets.includes(previous.sheet)) {
      previous.auto = auto;
      return;
    }
    const sheet = compile(script);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets.filter((current) => current !== previous?.sheet), sheet];
    active.set(script.id, { id: script.id, origin: script.origin, path: script.path, name: script.name, code: script.code, sheet, auto });
  }

  try {
    if (effect.kind === 'validate') compile(effect.script);
    if (effect.kind === 'run') {
      state = installState();
      apply(state.active, effect.script, false);
      state.paused.delete(effect.script.id);
    }
    if ((effect.kind === 'pause' || effect.kind === 'remove') && state) {
      const active = state.active.get(effect.id);
      if (active) {
        removeSheet(active.sheet);
        state.active.delete(effect.id);
      }
      if (effect.kind === 'pause') state.paused.add(effect.id);
      else state.paused.delete(effect.id);
    }
    if (effect.kind === 'sync' && (state || effect.scripts.length)) {
      state = installState();
      const eligible = new Set(effect.scripts.map(({ id }) => id));
      for (const [id, entry] of state.active) {
        if (matches(entry) && (!entry.auto || eligible.has(id))) continue;
        removeSheet(entry.sheet);
        state.active.delete(id);
      }
      for (const script of effect.scripts) {
        const previous = state.active.get(script.id);
        if (state.paused.has(script.id) || previous && !previous.auto) continue;
        try { apply(state.active, script, true); } catch {
          // A single invalid rule must not prevent other automatic scripts from running.
          if (previous) removeSheet(previous.sheet);
          state.active.delete(script.id);
        }
      }
    }
    const sheets = new Set(document.adoptedStyleSheets);
    return { running: [...state?.active.values() ?? []].flatMap(({ id, name, sheet }) => sheets.has(sheet) ? [{ id, name }] : []) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : '无法应用网页脚本。' };
  }
}
