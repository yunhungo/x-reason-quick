/**
 * @created 2026-12-14
 * @description 在来源页定位可见配图，供图片读取和截图工具按引用访问
 * @author yunhungo
 */
import type { snapshotLimits } from './page-snapshot';

export type PageImages = Map<string, { element: WeakRef<Element>; url: string; source?: string; resolve: (node: Element) => string | undefined }>;

// Runs in the tab's isolated world. Keep DOM references here, never return
// background URLs, signed resource links or inline image data to the model.
export function snapshotImages(url: string, query: string, selector: string, limits: typeof snapshotLimits) {
  if (location.href !== url || !document.body) return { error: '来源网页已变化，请重新发起请求。' };
  try {
    if (selector) document.body.matches(selector);
  } catch {
    return { error: 'CSS 选择器无效。' };
  }
  const exclude = 'script,style,template,noscript,iframe,[hidden],[inert],[aria-hidden="true"],[contenteditable],[data-dsquick]';
  const clean = (text: string) => text.slice(0, 500).replace(/\s+/g, ' ').trim().slice(0, 120);
  const visibility = { checkOpacity: true, checkVisibilityCSS: true };
  const captions = new Map<Element, string>();
  function caption(element: Element) {
    const post = element.closest('article,[role="article"]') ?? element.closest('figure');
    if (!post || (selector && !post.closest(selector))) return;
    if (!captions.has(post)) {
      const walker = document.createTreeWalker(post, NodeFilter.SHOW_TEXT);
      let text = '';
      for (let i = 0; i < 80 && text.length < 120; i++) {
        const node = walker.nextNode();
        if (!node) break;
        const parent = node.parentElement;
        if (parent && !parent.closest(`${exclude},form,label,textarea,select,button,[role="button"]`) &&
            parent.checkVisibility(visibility)) {
          text += ' ' + clean(node.nodeValue ?? '');
        }
      }
      captions.set(post, clean(text));
    }
    return captions.get(post) || undefined;
  }

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
    acceptNode: (node) => node instanceof Element && node.matches(exclude) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  const term = query.trim().toLowerCase();
  // Keep the resource identity in the isolated world, including for CSS-backed pictures.
  function resolve(node: Element) {
    if (node instanceof HTMLImageElement) return node.currentSrc || undefined;
    const background = getComputedStyle(node).backgroundImage;
    return /^url\("([^"]+)"\)$/.exec(background)?.[1];
  }
  const seen = new Map<string, number>();
  const candidates: { node: Element; name?: string; post?: string; width: number; height: number; top: number; left: number }[] = [];
  let visited = 0;
  for (let node = walker.nextNode(); node && visited++ < limits.visitedNodes; node = walker.nextNode()) {
    if (!(node instanceof Element)) continue;
    const rect = node.getBoundingClientRect();
    const x = Math.max(0, rect.left), y = Math.max(0, rect.top);
    const width = Math.round(Math.min(innerWidth, rect.right) - x);
    const height = Math.round(Math.min(innerHeight, rect.bottom) - y);
    if (width <= 0 || height <= 0 || (selector && !node.closest(selector))) continue;
    if (!node.matches('img,canvas,video,[role="img"]') && !getComputedStyle(node).backgroundImage.includes('url(')) continue;
    if (!node.checkVisibility(visibility)) continue;
    // A semantic wrapper, CSS background and transparent img can represent the same picture.
    const box = [Math.round(x), Math.round(y), width, height].join(',');
    const index = seen.get(box);
    if (index !== undefined) {
      const previous = candidates[index];
      if (!resolve(previous.node) && resolve(node)) previous.node = node;
      continue;
    }
    const name = clean(node.getAttribute('aria-label') || node.getAttribute('alt') || '') || undefined;
    const post = caption(node);
    if (term && ![name, post].some((text) => text?.toLowerCase().includes(term))) continue;
    seen.set(box, candidates.length);
    candidates.push({ node, name, post, width, height, top: Math.round(y), left: Math.round(x) });
  }
  candidates.sort((a, b) => b.width * b.height - a.width * a.height);
  const scope = crypto.randomUUID().slice(0, 8);
  const world = globalThis as typeof globalThis & { dsquickPageImages?: PageImages };
  // Concurrent image reads on the same document must not invalidate one another.
  const refs = world.dsquickPageImages ??= new Map();
  for (const [id, image] of refs) {
    if (image.url !== url || !image.element.deref()?.isConnected) refs.delete(id);
  }
  const elements = candidates.slice(0, limits.targeted).map(({ node, ...info }, index) => {
    const ref = `i${scope}.${index + 1}`;
    refs.set(ref, { element: new WeakRef(node), url, source: resolve(node), resolve });
    return { ref, ...info };
  });
  for (const id of refs.keys()) {
    if (refs.size <= limits.references) break;
    refs.delete(id);
  }
  return {
    scope, view: 'images', elements,
    truncated: visited > limits.visitedNodes || candidates.length > elements.length || undefined,
  };
}
