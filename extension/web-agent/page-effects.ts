/**
 * @created 2026-12-10
 * @description 在隔离世界中应用、查询及撤销当前文档的样式脚本
 * @author yunhungo
 */
import type { PageRule, RunningScript, ScriptEdit } from './script-contract';
import type { ScriptEffectReport, ScriptExecution } from './script-protocol';

// Chrome drops null properties in executeScript arguments. An absent field must never mean site-wide.
export type CompiledScript = Omit<ScriptEdit, 'path'> & {
  scope: 'site' | { path: string }; rules: PageRule[]; replaces?: string;
};
export type PageEffect =
  | { kind: 'status'; scriptId?: string }
  | { kind: 'validate' | 'run'; script: CompiledScript }
  | { kind: 'pause' | 'remove'; id: string }
  | { kind: 'save'; script: CompiledScript; previewId: string }
  | { kind: 'sync'; scripts: CompiledScript[] };

// Chrome serializes this function for the isolated world.
export function updatePageEffects(expectedURL: string, effect: PageEffect):
  { execution?: ScriptExecution; running: (RunningScript & { report?: ScriptEffectReport })[] } | { error: string } {
  if (location.href !== expectedURL) return { error: '网页已切换，请重新打开脚本管理。' };
  type ActiveScript = CompiledScript & { sheet: CSSStyleSheet; auto: boolean; time: number; report?: ScriptEffectReport };
  type DocumentEffects = { active: Map<string, ActiveScript>; paused: Set<string>; attempts: Map<string, ScriptExecution> };
  const world = globalThis as typeof globalThis & { dsquickWebScriptEffects?: DocumentEffects };
  const matches = ({ origin, scope }: Pick<CompiledScript, 'origin' | 'scope'>) =>
    location.origin === origin && (scope === 'site' || scope?.path === location.pathname);
  function managedSheets(current: DocumentEffects | undefined) {
    return new Set(Array.from(current?.active.values() ?? [], ({ sheet }) => sheet));
  }
  function render(current: DocumentEffects, previous: Set<CSSStyleSheet>) {
    const scripts = [...current.active.values()];
    const replaced = new Set(scripts.flatMap(({ replaces }) => replaces ? [replaces] : []));
    const next = [
      ...document.adoptedStyleSheets.filter((sheet) => !previous.has(sheet)),
      ...scripts.filter(({ id }) => !replaced.has(id)).map(({ sheet }) => sheet),
    ];
    if (next.length !== document.adoptedStyleSheets.length ||
        next.some((sheet, index) => sheet !== document.adoptedStyleSheets[index])) document.adoptedStyleSheets = next;
  }
  function appliedSelector({ selector, hide }: PageRule) {
    return `:is(${selector}):not([data-dsquick], [data-dsquick] *)${hide ? ':not(html, body)' : ''}`;
  }
  function compile(script: CompiledScript) {
    if (!matches(script)) throw new Error('脚本的适用范围不包含当前页面。');
    const sheet = new CSSStyleSheet();
    for (const ruleSpec of script.rules) {
      const { selector, styles } = ruleSpec;
      try { document.querySelector(selector); } catch { throw new Error(`无效的 CSS 选择器「${selector}」。`); }
      sheet.insertRule(`${appliedSelector(ruleSpec)} {}`, sheet.cssRules.length);
      const rule = sheet.cssRules[sheet.cssRules.length - 1];
      if (!(rule instanceof CSSStyleRule)) throw new Error(`无效的 CSS 选择器「${selector}」。`);
      for (const [property, value] of styles) {
        if (!CSS.supports(property, value)) throw new Error(`CSS 属性「${property}」的值无效。`);
        rule.style.setProperty(property, value, 'important');
      }
    }
    return sheet;
  }
  function sample(rules: PageRule[]) {
    let matchedRules = 0;
    const sampled = new Set<Element>();
    const readings: { node: Element; selector: string; property: string; before: string }[] = [];
    for (const rule of rules) {
      const nodes = document.querySelectorAll(appliedSelector(rule));
      if (nodes.length) matchedRules++;
      for (let i = 0; i < Math.min(nodes.length, 6); i++) {
        const node = nodes[i];
        sampled.add(node);
        const style = getComputedStyle(node);
        for (const [property] of rule.styles) {
          readings.push({ node, selector: rule.selector, property, before: style.getPropertyValue(property).slice(0, 120) });
        }
      }
    }
    return () => {
      const changed = new Set<Element>();
      const examples: ScriptEffectReport['examples'] = [];
      const computed = new Map<Element, CSSStyleDeclaration>();
      for (const { node, selector, property, before } of readings) {
        if (!node.isConnected) continue;
        const style = computed.get(node) ?? getComputedStyle(node);
        computed.set(node, style);
        const after = style.getPropertyValue(property).slice(0, 120);
        if (before === after) continue;
        changed.add(node);
        if (examples.length < 6) examples.push({ selector, property, before, after });
      }
      return { rules: rules.length, matchedRules, sampledElements: sampled.size, changedElements: changed.size, examples };
    };
  }

  let state = world.dsquickWebScriptEffects;
  function installState(): DocumentEffects {
    if (state) return state;
    const current: DocumentEffects = { active: new Map(), paused: new Set(), attempts: new Map() };
    let path = location.pathname;
    window.navigation?.addEventListener('currententrychange', () => {
      if (path === location.pathname) return;
      path = location.pathname;
      current.paused.clear();
      const previous = managedSheets(current);
      for (const [id, script] of current.active) {
        if (!matches(script)) current.active.delete(id);
      }
      render(current, previous);
    });
    world.dsquickWebScriptEffects = current;
    return current;
  }
  function apply(active: Map<string, ActiveScript>, script: CompiledScript, auto: boolean) {
    if (!matches(script)) throw new Error('脚本不适用于当前网页。');
    const previous = active.get(script.id);
    const sheet = previous?.code === script.code ? previous.sheet : compile(script);
    if (!auto) {
      for (const [id, applied] of active) {
        if (id !== script.id && applied.replaces === (script.replaces ?? script.id)) active.delete(id);
      }
    }
    const same = previous?.code === script.code && previous.auto === auto && effect.kind !== 'run';
    active.set(script.id, { ...script, sheet, auto, time: same ? previous.time : Date.now(),
      report: same ? previous.report : undefined });
    state?.attempts.delete(script.id);
  }

  try {
    const previousSheets = managedSheets(state);
    let readReport: (() => ScriptEffectReport) | undefined;
    if (effect.kind === 'validate') compile(effect.script);
    if (effect.kind === 'run') {
      readReport = sample(effect.script.rules);
      state = installState();
      apply(state.active, effect.script, false);
      state.paused.delete(effect.script.id);
    }
    if ((effect.kind === 'pause' || effect.kind === 'remove') && state) {
      state.active.delete(effect.id);
      if (effect.kind === 'pause') state.paused.add(effect.id);
      else state.paused.delete(effect.id);
      const last = state.attempts.get(effect.id);
      if (effect.kind === 'remove') state.attempts.delete(effect.id);
      else state.attempts.set(effect.id, { ...last, status: 'paused', time: Date.now(), error: undefined });
    }
    if (effect.kind === 'save' && state) {
      const { script, previewId } = effect;
      const preview = state.active.get(previewId);
      const saved = state.active.get(script.id);
      if (matches(script) && (preview || saved)) apply(state.active, script, saved?.auto === true && !preview);
      else state.active.delete(script.id);
      if (previewId !== script.id) state.active.delete(previewId);
    }
    if (effect.kind === 'sync' && (state || effect.scripts.length)) {
      state = installState();
      const eligible = new Set(effect.scripts.map(({ id }) => id));
      for (const [id, entry] of state.active) {
        if (matches(entry) && (!entry.auto || eligible.has(id))) continue;
        state.active.delete(id);
      }
      for (const script of effect.scripts) {
        const previous = state.active.get(script.id);
        if (state.paused.has(script.id) || previous && !previous.auto) continue;
        try { apply(state.active, script, true); } catch (error) {
          state.attempts.set(script.id, { status: 'failed', auto: true, time: Date.now(),
            error: error instanceof Error ? error.message : '自动运行失败。' });
          // A single invalid rule must not prevent other automatic scripts from running.
          state.active.delete(script.id);
        }
      }
    }
    if (state && effect.kind !== 'status' && effect.kind !== 'validate') render(state, previousSheets);
    if (readReport && effect.kind === 'run') {
      const active = state?.active.get(effect.script.id);
      if (active) active.report = readReport();
    }
    const sheets = new Set(document.adoptedStyleSheets);
    let execution: ScriptExecution | undefined;
    if (effect.kind === 'status' && effect.scriptId) {
      const id = effect.scriptId;
      const active = state?.active.get(id);
      execution = state?.attempts.get(id) ?? { status: 'inactive' };
      if (active && sheets.has(active.sheet) && execution.status !== 'failed') {
        // Count matches only when queried. The page can add content after the script runs.
        const matched = active.rules.filter((rule) => document.querySelector(appliedSelector(rule))).length;
        execution = { status: 'running', time: active.time, auto: active.auto, rules: active.rules.length, matched };
      }
    }
    return { ...(execution && { execution }), running: [...state?.active.values() ?? []].flatMap(({ id, name, sheet, report }) =>
      sheets.has(sheet) ? [{ id, name, report }] : []) };
  } catch (error) {
    const detail = error instanceof Error ? error.message : '无法应用网页脚本。';
    if (effect.kind === 'run') installState().attempts.set(effect.script.id,
      { status: 'failed', auto: false, time: Date.now(), error: detail });
    return { error: detail };
  }
}
