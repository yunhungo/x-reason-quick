/**
 * @created 2026-12-10
 * @description 从当前网页提取有限的语义结构、元素线索和可见文本
 * @author yunhungo
 */

import { z } from 'zod';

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

// Chrome serializes this function for the isolated world.
export function snapshotPage(expectedURL: string, query: string) {
  if (location.href !== expectedURL || !document.body) return { error: '来源网页已变化，请重新发起请求。' };

  const excluded = 'script, style, template, noscript, iframe, input, select, textarea, form, [hidden], [inert], [aria-hidden="true"], [contenteditable], [data-dsquick]';
  const semantic = 'main, article, section, header, footer, nav, aside, h1, h2, h3, a, button, img, [role], [aria-label]';
  const possibleAd = /(?:^|[\s_-])(?:ad|ads|advert|sponsor|promoted|banner)(?:[\s_-]|$)|(?:Advertisement|Sponsored)|广告|赞助|推广/i;
  const clean = (text: string | null | undefined, limit: number) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
  const visible = (element: Element) => {
    if (element.closest(excluded) || !element.getClientRects().length) return false;
    const style = getComputedStyle(element);
    return style.visibility === 'visible' && style.opacity !== '0' && style.contentVisibility !== 'hidden';
  };
  function locator(element: Element) {
    const id = clean(element.id, 80);
    if (id) {
      const selector = `#${CSS.escape(id)}`;
      if (document.querySelectorAll(selector).length === 1) return selector;
    }
    const useful = [...element.classList].filter((name) => name && name.length <= 70).slice(0, 3);
    return element.localName + useful.map((name) => `.${CSS.escape(name)}`).join('');
  }

  const term = query.trim().toLowerCase();
  let selected: NodeListOf<Element> | undefined;
  if (term) {
    try { selected = document.querySelectorAll(query); } catch { /* Also supports semantic terms. */ }
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
    acceptNode: (node) => node instanceof Element && node.matches(excluded) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  const candidates: { element: Element; name: string; adHint: boolean; rank: number }[] = [];
  const byElement = new Set<Element>();
  function collect(element: Element, exact = false) {
    if (byElement.has(element)) return;
    byElement.add(element);
    const idAndClass = `${element.id} ${[...element.classList].slice(0, 5).join(' ')}`;
    const role = element.getAttribute('role') ?? '';
    const label = clean(element.getAttribute('aria-label') || element.getAttribute('alt'), 140);
    // Read direct text so that form values and hidden descendants cannot enter an ancestor's label.
    let direct = '';
    const nodes = element.childNodes;
    for (let i = 0; i < nodes.length && i < 24 && direct.length < 140; i++) {
      if (nodes[i].nodeType === Node.TEXT_NODE) direct += `${clean(nodes[i].nodeValue, 140)} `;
    }
    const name = label || clean(direct, 140);
    const adHint = possibleAd.test(`${idAndClass} ${name.slice(0, 40)}`);
    const semanticNode = element.matches(semantic);
    const matches = term && `${element.localName} ${idAndClass} ${role} ${name}`.toLowerCase().includes(term);
    if (!exact && (term ? !matches : !semanticNode && !adHint)) return;
    if (!visible(element)) return;
    const landmark = element.matches('main, article, nav, aside, header, footer, h1, h2, h3, [role="main"]');
    candidates.push({ element, name, adHint, rank: exact ? 4 : adHint ? 3 : landmark ? 2 : 1 });
  }
  for (let i = 0; selected && i < Math.min(40, selected.length); i++) collect(selected[i], true);
  let visited = 0;
  for (let node = walker.nextNode(); node && visited++ < 2400; node = walker.nextNode()) {
    if (node instanceof Element) collect(node);
  }
  const limit = term ? 20 : 36;
  const elements = candidates.sort((a, b) => b.rank - a.rank).slice(0, limit).map(({ element, name, adHint }, index) => {
    const style = getComputedStyle(element);
    const parent = element.parentElement;
    return {
      index: index + 1,
      tag: element.localName,
      role: clean(element.getAttribute('role'), 50) || undefined,
      name: name || undefined,
      selector: locator(element),
      parent: parent ? locator(parent) : undefined,
      adHint: adHint || undefined,
      color: style.color,
      background: style.backgroundColor,
      inViewport: (() => {
        const rect = element.getBoundingClientRect();
        return rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
      })(),
    };
  });

  let excerpt = '';
  if (!term) {
    const main = document.querySelector('main,[role="main"],article') ?? document.body;
    const text = document.createTreeWalker(main, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => node instanceof Element
        ? node.matches(excluded) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP
        : NodeFilter.FILTER_ACCEPT,
    });
    let inspected = 0;
    for (let node = text.nextNode(); node && excerpt.length < 2000 && inspected++ < 500; node = text.nextNode()) {
      const part = clean(node.nodeValue, 260);
      if (part && node.parentElement && visible(node.parentElement)) excerpt += `${part}\n`;
    }
  }
  const palette = [document.documentElement, document.body].map((element) => {
    const style = getComputedStyle(element);
    return { selector: element.localName, color: style.color, background: style.backgroundColor, colorScheme: style.colorScheme };
  });
  return {
    url: location.origin + location.pathname,
    title: clean(document.title, 160),
    palette,
    elements,
    excerpt: excerpt.slice(0, 2000) || undefined,
    truncated: visited > 2400 || candidates.length > limit,
  };
}
