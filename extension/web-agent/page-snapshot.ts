/**
 * @created 2026-12-10
 * @description 从当前网页提取有限的语义结构、元素线索和可见文本
 * @author yunhungo
 */

import { z } from 'zod';
import type { PageView } from './page-capabilities';

const legacyRef = z.uuid();
export const pageRef = z.string().max(36).refine((value) => /^e[0-9a-f]{8}\.[0-9a-z]+$/.test(value) || legacyRef.safeParse(value).success);

export type PageElementReference = { element: WeakRef<HTMLElement>; name: string; url: string; href?: string; role: string | null };
export type PageElementRegistry = {
  scope: string;
  next: number;
  byId: Map<string, PageElementReference>;
  byElement: WeakMap<HTMLElement, string>;
  clicks: Set<string>;
};

export const snapshotLimits = {
  excerpt: 40_000, textNodes: 10_000, visitedNodes: 48_000, selectorMatches: 800, formFields: 1_600,
  targeted: 240, styles: 480, controls: 400, headings: 120,
  selectOptions: 480, totalOptions: 640, references: 4_000,
};

// Chrome serializes the function without its module scope. Pass the limits explicitly.
export function snapshotPage(expectedURL: string, query: string, selector: string, view: PageView,
  limits: typeof snapshotLimits & { textOnly?: boolean; elementText?: boolean }, selectors: string[] = []) {
  if (location.href !== expectedURL || !document.body) return { error: '来源网页已变化，请重新发起请求。' };

  const excluded = 'script, style, template, noscript, iframe, [hidden], [inert], [aria-hidden="true"], [contenteditable], [data-dsquick], input[type="hidden"]';
  const fields = 'input:not([type="hidden"]), textarea, select';
  const semantic = 'main, article, section, header, footer, nav, aside, h1, h2, h3, a, button, summary, img, input, select, textarea, [role], [aria-label]';
  const interactive = 'a[href], button, summary, [role="button"], [role="link"], [role="tab"]';
  const possibleAd = /(?:^|[\s_-])(?:ad|ads|advert|sponsor|promoted|banner)(?:[\s_-]|$)|(?:Advertisement|Sponsored)|广告|赞助|推广/i;
  const clean = (text: string | null | undefined, limit: number) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
  const visible = (element: Element) => {
    if (element.closest(excluded) || !element.getClientRects().length) return false;
    const style = getComputedStyle(element);
    return style.visibility === 'visible' && style.opacity !== '0' && style.contentVisibility !== 'hidden';
  };
  function locator(element: Element) {
    const id = clean(element.id, 80);
    if (id && element.id === id) {
      const selector = `#${CSS.escape(id)}`;
      if (selector.length <= 220 && document.querySelectorAll(selector).length === 1) return selector;
    }
    const useful = [...element.classList].filter((name) => name && name.length <= 70).slice(0, 3);
    let path = element.localName;
    for (const name of useful) {
      const next = path + '.' + CSS.escape(name);
      if (next.length <= 220) path = next;
    }
    return path;
  }

  const styles = view === 'styles';
  const controls = view === 'controls' || view === 'form';
  const term = query.trim().toLowerCase();
  let selected: NodeListOf<Element> | undefined;
  const groups: NodeListOf<Element>[] = [];
  for (const css of selectors) {
    try { groups.push(document.querySelectorAll(css)); } catch { return { error: `CSS 选择器无效：${css}` }; }
  }
  if (selector || term) {
    try { selected = document.querySelectorAll(selector || query); } catch {
      if (selector) return { error: 'CSS 选择器无效。' };
    }
  }
  const exactQuery = Boolean(groups.length || selector || selected?.length);
  const candidates: { element: Element; name: string; adHint: boolean; rank: number }[] = [];
  const byElement = new Set<Element>();
  function collect(element: Element, exact = false, related = false) {
    if (byElement.has(element)) return;
    const actionable = element.matches(`${interactive}, ${fields}`);
    const heading = element.matches('h1, h2, h3, [role="heading"]');
    if (!exact && !related && !term && !styles) {
      if (view === 'read' && !heading) return;
      if (view === 'controls' && !element.matches(`${interactive}, input[type="button"], input[type="submit"]`)) return;
      if (view === 'form' && !element.matches(`${fields}, button, [role="button"]`)) return;
    }
    if (!exact && !actionable && (element.parentElement?.closest(interactive) ||
      (controls && element instanceof HTMLLabelElement && element.control))) return;
    const idAndClass = `${element.id} ${[...element.classList].slice(0, 5).join(' ')}`;
    const role = element.getAttribute('role') ?? '';
    const label = clean(element.getAttribute('aria-label') || element.getAttribute('alt'), 140);
    // Read direct text so that form values and hidden descendants cannot enter an ancestor's label.
    let direct = '';
    const nodes = element.childNodes;
    for (let i = 0; i < nodes.length && i < 24 && direct.length < 140; i++) {
      if (nodes[i].nodeType === Node.TEXT_NODE) direct += `${clean(nodes[i].nodeValue, 140)} `;
    }
    const field = element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement;
    const submitName = element instanceof HTMLInputElement && element.type === 'submit' ? element.value : '';
    const controlName = field ? clean(element.getAttribute('aria-label') || submitName ||
      Array.from(element.labels ?? [], (label) => label.innerText).join(' ') || element.getAttribute('placeholder') ||
      element.name || element.id || element.localName, 140)
      : element instanceof HTMLElement && element.matches(interactive)
        ? clean(element.getAttribute('aria-label') || element.innerText || element.title || element.localName, 140) : '';
    const name = controlName || label || clean(direct, 140) ||
      (heading && element instanceof HTMLElement && !element.querySelector(`${excluded}, ${fields}`) ? clean(element.innerText, 140) : '');
    const adHint = styles && possibleAd.test(`${idAndClass} ${name.slice(0, 40)}`);
    const semanticNode = element.matches(semantic);
    const matches = term && `${element.localName} ${idAndClass} ${role} ${name}`.toLowerCase().includes(term);
    if (!exact && !related && (term ? !matches : !semanticNode && !adHint)) return;
    if (!visible(element)) return;
    byElement.add(element);
    const landmark = element.matches('main, article, nav, aside, header, footer, h1, h2, h3, [role="main"]');
    const rank = styles ? (adHint ? 3 : landmark ? 2 : 1) : field && view === 'form' ? 3 : actionable || heading ? 2 : 1;
    candidates.push({ element, name, adHint, rank: related ? 0 : exact ? 4 : rank });
  }
  // Interleave groups so one broad selector cannot crowd out the other targets.
  const selectedGroups = selected ? [selected] : groups;
  const groupSize = Math.max(0, ...selectedGroups.map((nodes) => nodes.length));
  for (let i = 0; i < Math.min(limits.selectorMatches, groupSize); i++) {
    for (const nodes of selectedGroups) if (i < nodes.length) collect(nodes[i], true);
    if (candidates.length > limits.targeted) break;
  }
  let visited = 0;
  // Text-only requests keep headings in reading order and skip the separate element scan.
  if (!exactQuery && !limits.textOnly) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
      acceptNode: (node) => node instanceof Element && node.matches(excluded) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    });
    for (let node = walker.nextNode(); node && visited++ < limits.visitedNodes; node = walker.nextNode()) {
      if (node instanceof Element) collect(node);
    }
  }
  // Only expand the form of an unambiguous field. A supplied selector is an explicit boundary.
  if (view === 'form' && term && !selector) {
    const matches = candidates.filter(({ element }) => element.matches(fields));
    const field = matches.length === 1 && matches[0].element;
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement) {
      const siblings = field.form?.elements;
      for (let i = 0; siblings && i < Math.min(limits.formFields, siblings.length); i++) {
        const sibling = siblings[i];
        if ((sibling instanceof HTMLButtonElement || sibling instanceof HTMLInputElement) && sibling.type === 'submit') {
          collect(sibling, false, true);
        }
      }
    }
  }
  const world = globalThis as typeof globalThis & { dsquickPageElements?: PageElementRegistry };
  const registry = world.dsquickPageElements ??= {
    scope: crypto.randomUUID().slice(0, 8), next: 0, byId: new Map(), byElement: new WeakMap(), clicks: new Set(),
  };
  function reference(element: Element, name: string) {
    if (!(element instanceof HTMLElement) || !element.matches(`${interactive}, ${fields}`) || !name) return undefined;
    const href = element instanceof HTMLAnchorElement ? element.href : undefined;
    const role = element.getAttribute('role');
    const previous = registry.byElement.get(element);
    const info = previous && registry.byId.get(previous);
    if (previous && info && info.name === name && info.url === expectedURL && info.href === href && info.role === role) {
      registry.byId.delete(previous);
      registry.byId.set(previous, info);
      return previous;
    }
    if (previous) registry.byId.delete(previous);
    if (registry.byId.size >= limits.references) {
      const oldest = registry.byId.keys().next().value;
      if (oldest) registry.byId.delete(oldest);
    }
    const id = `e${registry.scope}.${(++registry.next).toString(36)}`;
    registry.byElement.set(element, id);
    registry.byId.set(id, { element: new WeakRef(element), name, url: expectedURL, href, role });
    return id;
  }
  const limit = term || exactQuery ? limits.targeted : styles ? limits.styles : controls ? limits.controls : limits.headings;
  let truncated = visited > limits.visitedNodes || candidates.length > limit || groupSize > limits.selectorMatches;
  let optionsLeft = limits.totalOptions;
  function optionsFor(element: Element) {
    if (!(element instanceof HTMLSelectElement) || styles) return;
    const count = Math.min(element.options.length, limits.selectOptions, optionsLeft);
    optionsLeft -= count;
    if (count < element.options.length) truncated = true;
    return Array.from({ length: count }, (_, i) => {
      const option = element.options[i];
      return { value: clean(option.value, 160), name: clean(option.label, 160),
        disabled: option.disabled || option.parentElement?.matches('optgroup:disabled') || undefined };
    });
  }
  // Sample numbered lists only in a broad overview. Exact matches and explicit queries retain each target.
  const repeated = new Map<string, number>();
  const ranked = candidates.sort((a, b) => b.rank - a.rank);
  const selectedRows = view !== 'controls' || term || exactQuery ? ranked : ranked.filter(({ element, name }) => {
    if (!/\d/.test(name)) return true;
    const pattern = element.localName + ':' + name.replace(/\d+/g, '#');
    const count = (repeated.get(pattern) ?? 0) + 1;
    repeated.set(pattern, count);
    if (count > 2) truncated = true;
    return count <= 2;
  });
  const rows = selectedRows.slice(0, limit);
  function groupMatches() {
    const indices = new Map(rows.map(({ element }, index) => [element, index]));
    return groups.map((nodes) => {
      const found: number[] = [];
      for (let i = 0; i < Math.min(limits.selectorMatches, nodes.length); i++) {
        const index = indices.get(nodes[i]);
        if (index !== undefined) found.push(index);
      }
      return found;
    });
  }
  function imageInfo(image: HTMLImageElement) {
    const src = image.currentSrc || image.src;
    let url: URL | undefined;
    if (/^https?:\/\//i.test(src) && src.length <= 8192) {
      try { url = new URL(src); } catch { /* A malformed URL must not lose the other results. */ }
    }
    return {
      src: url && url.pathname.length <= 1000 ? url.origin + url.pathname : undefined,
      alt: clean(image.alt, 140) || undefined,
      width: image.naturalWidth || undefined, height: image.naturalHeight || undefined,
    };
  }
  // Reading raw textContent would also include hidden children and textarea
  // defaults. Only visit visible text when the query explicitly asks for it.
  let textNodesLeft = limits.textNodes;
  let textLeft = limits.excerpt;
  const omitText = `${excluded}, ${fields}, option`;
  function visibleText(element: Element) {
    if (element.closest(omitText)) return '';
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let result = '';
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (textNodesLeft-- <= 0 || result.length >= textLeft) { truncated = true; break; }
      const parent = node.parentElement;
      if (!parent || parent.closest(omitText) || !parent.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const part = clean(node.nodeValue, textLeft - result.length + 1);
      if (part) result += (result ? ' ' : '') + part;
    }
    if (result.length > textLeft) {
      truncated = true;
      result = result.slice(0, textLeft);
    }
    textLeft -= result.length;
    return result;
  }
  const elements = rows.map(({ element, name, adHint }) => {
    const style = styles ? getComputedStyle(element) : undefined;
    const parent = element.parentElement;
    return {
      tag: element.localName,
      role: clean(element.getAttribute('role'), 50) || undefined,
      name: name || undefined,
      ...(limits.elementText && { innerText: visibleText(element) }),
      ...(exactQuery && element instanceof HTMLImageElement && imageInfo(element)),
      field: element instanceof HTMLInputElement ? element.type
        : element.matches('select, textarea') ? element.localName : undefined,
      options: optionsFor(element),
      multiple: element instanceof HTMLSelectElement && element.multiple || undefined,
      disabled: element.matches(':disabled, [aria-disabled="true"]') || undefined,
      expanded: element.getAttribute('aria-expanded') ?? undefined,
      checked: element instanceof HTMLInputElement && /^(checkbox|radio)$/.test(element.type) ? element.checked : undefined,
      ref: reference(element, name),
      linkPath: element instanceof HTMLAnchorElement && element.origin === location.origin && element.pathname.length <= 1000
        ? element.pathname : undefined,
      selector: locator(element),
      parent: styles && parent ? locator(parent) : undefined,
      adHint: adHint || undefined,
      color: style?.color,
      background: style?.backgroundColor,
      inViewport: styles ? (() => {
        const rect = element.getBoundingClientRect();
        return rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
      })() : undefined,
    };
  });

  let excerpt = '';
  if (view === 'read' && !term && !exactQuery) {
    const main = document.querySelector('main,[role="main"]') ??
      (document.getElementsByTagName('article').length === 1 ? document.querySelector('article') : null) ?? document.body;
    const omit = `${excluded}, ${fields}, form, label, button, nav, [role="button"], [role="navigation"], [role="toolbar"]`;
    const text = document.createTreeWalker(main, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => node instanceof Element
        ? node.matches(omit) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP
        : NodeFilter.FILTER_ACCEPT,
    });
    const headings = new Set(elements.map(({ name }) => name));
    let inspected = 0;
    let node = text.nextNode();
    for (; node && excerpt.length < limits.excerpt && inspected++ < limits.textNodes; node = text.nextNode()) {
      const part = clean(node.nodeValue, limits.excerpt + 1);
      if (part && node.parentElement && !headings.has(part) && visible(node.parentElement)) excerpt += `${part}\n`;
    }
    if (node || excerpt.length > limits.excerpt) truncated = true;
  }
  const palette = styles ? [document.documentElement, document.body].map((element) => {
    const style = getComputedStyle(element);
    return { selector: element.localName, color: style.color, background: style.backgroundColor, colorScheme: style.colorScheme };
  }) : undefined;
  return {
    scope: registry.scope, view,
    url: location.origin + location.pathname,
    title: clean(document.title, 160),
    palette,
    elements,
    ...(groups.length && { matches: groupMatches() }),
    excerpt: excerpt.slice(0, limits.excerpt) || undefined,
    truncated: truncated || undefined,
  };
}
