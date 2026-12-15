/**
 * @created 2026-12-16
 * @description 仅从来源文档已定位的可见配图并发读取图片，按请求顺序返回结果
 * @author yunhungo
 */
import type { PageImages } from './page-images';
import { injectionTarget, pageChanged, withinPageTime } from './page-target';
import type { PageTarget } from './page-target';
import { readSiteMode } from './site-policy';

export type PageImageResult = { ref: string; error: string } | { ref: string; mediaType: string; data: string };

// Injected in the isolated world. Never accept a URL from a model or forward page credentials.
export async function fetchVisibleImages(url: string, refs: string[]): Promise<PageImageResult[]> {
  const world = globalThis as typeof globalThis & { dsquickPageImages?: PageImages };
  const deadline = AbortSignal.timeout(10_000);
  // Match the page attachment bound and keep eight base64 results under 64 MiB.
  const limit = 6_000_000;
  return Promise.all(refs.map(async (ref): Promise<PageImageResult> => {
    const image = world.dsquickPageImages?.get(ref);
    const node = image?.element.deref();
    const stale = { ref, error: '配图已变化，请重新定位。' };
    function valid() {
      if (!image || !node?.isConnected || image.url !== url || location.href !== url ||
        node.closest('[data-dsquick],[hidden],[inert],[aria-hidden="true"],[contenteditable]') ||
        !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
      const box = node.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && box.right > 0 && box.bottom > 0 &&
        box.left < innerWidth && box.top < innerHeight && image.source === image.resolve(node);
    }
    if (!valid()) return stale;
    const fallback = { ref, error: '无法直接读取此配图，可按 ref 截取可见区域。' };
    if (!image?.source) return fallback;
    try {
      const source = new URL(image.source);
      if (source.username || source.password || !['https:', 'http:', 'blob:', 'data:'].includes(source.protocol)) return fallback;
      const response = await fetch(source, { credentials: 'omit', referrerPolicy: 'no-referrer',
        redirect: 'error', signal: deadline });
      const mediaType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (!response.ok || !response.body || !mediaType || !/^image\/(png|jpeg|gif|webp)$/.test(mediaType) ||
          Number(response.headers.get('content-length')) > limit) {
        await response.body?.cancel();
        return fallback;
      }
      const reader = response.body.getReader();
      const chunks: BlobPart[] = [];
      let size = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) {
          await reader.cancel();
          return fallback;
        }
        chunks.push(value.slice());
      }
      if (!size) return fallback;
      if (!valid()) return stale;
      const blob = new Blob(chunks, { type: mediaType });
      const bitmap = await createImageBitmap(blob, { resizeWidth: 1, resizeHeight: 1 });
      bitmap.close();
      const data = await new Promise<string>((resolve, reject) => {
        const file = new FileReader();
        file.onload = () => resolve(String(file.result).split(',')[1]);
        file.onerror = () => reject(file.error);
        file.readAsDataURL(blob);
      });
      return valid() ? { ref, mediaType, data } : stale;
    } catch {
      return fallback;
    }
  }));
}

export async function readPageImages(target: PageTarget, refs: string[], current: () => PageTarget | null, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (await readSiteMode(target.url) === 'block' || current() !== target) return { error: pageChanged };
  signal?.throwIfAborted();
  const frames = await withinPageTime(chrome.scripting.executeScript({
    target: injectionTarget(target), world: 'ISOLATED', func: fetchVisibleImages, args: [target.url, refs],
  }), 12_000, signal);
  signal?.throwIfAborted();
  const images = frames?.[0]?.result;
  if (await readSiteMode(target.url) === 'block' || current() !== target) return { error: pageChanged };
  signal?.throwIfAborted();
  if (!images) return { error: '无法读取配图，请检查页面状态或截取可见区域。' };
  const count = images.filter(image => 'data' in image).length;
  return { images, detail: `已读取 ${count}/${refs.length} 张配图。`, ...(count ? {} : { error: '未能直接读取配图。' }) };
}
