/**
 * @created 2026-12-14
 * @description 仅对流式 Markdown 新增的文字范围渐显，不拆分 DOM 或逐帧解析正文
 * @author yunhungo
 */
import { useLayoutEffect, useRef } from 'react';

const shades = 8;
const duration = 160;
const maxTail = 128;
const maxRanges = 32;
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

type Ink = { range: StaticRange; start: number; shade: number };

function move(ink: Ink, shade: number) {
  if (ink.shade === shade) return;
  const previous = 'dsquick-ink-' + ink.shade;
  const old = CSS.highlights.get(previous);
  if (old?.delete(ink.range) && !old.size) CSS.highlights.delete(previous);
  ink.shade = shade;
  if (shade === shades) return;
  const key = 'dsquick-ink-' + shade;
  let layer = CSS.highlights.get(key);
  if (!layer) {
    layer = new Highlight();
    layer.priority = -1;
    CSS.highlights.set(key, layer);
  }
  layer.add(ink.range);
}

// Bound work even after a suspended tab or a large paste. The actual text is always complete.
function createReveal(root: HTMLElement) {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const ink: Ink[] = [];
  let frame = 0;
  let previousLength = 0;
  let lastNode: Text | undefined;
  let lastOffset = 0;

  function clear() {
    cancelAnimationFrame(frame);
    frame = 0;
    for (const run of ink) move(run, shades);
    ink.length = 0;
  }

  function paint(time: number) {
    frame = 0;
    if (document.hidden || motion.matches) return clear();
    for (let i = ink.length - 1; i >= 0; i--) {
      const run = ink[i];
      const age = Math.max(0, time - run.start);
      const shade = run.range.startContainer.isConnected ? Math.min(shades, Math.floor(age * shades / duration)) : shades;
      move(run, shade);
      if (shade === shades) ink.splice(i, 1);
    }
    if (ink.length) frame = requestAnimationFrame(paint);
  }

  function append(length: number) {
    const delta = length - previousLength;
    previousLength = length;
    if (motion.matches || document.hidden || delta <= 0 || delta > maxTail) return clear();
    // Walk backwards only through the newly painted suffix. Never measure layout or scan past turns.
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const tail = walker.lastChild();
    if (!(tail instanceof Text)) return;
    const offset = tail === lastNode ? lastOffset : 0;
    lastNode = tail;
    lastOffset = tail.length;
    if (offset >= tail.length || tail.parentElement?.closest('pre, .katex, button')) return;
    const start = Math.max(offset, tail.length - delta);
    const text = tail.substringData(start, delta);
    if (!text.trim()) return;
    const now = performance.now();
    const splits = segmenter ? Array.from(segmenter.segment(text), ({ index }) => index) : [0];
    const batch = Math.ceil(splits.length / 6);
    const sweep = Math.min(90, splits.length * 9);
    for (let i = 0; i < splits.length; i += batch) {
      const range = new StaticRange({
        startContainer: tail, startOffset: start + splits[i],
        endContainer: tail, endOffset: start + (splits[i + batch] ?? text.length),
      });
      const run = { range, start: now + sweep * i / splits.length, shade: shades };
      if (ink.length >= maxRanges) {
        const oldest = ink.shift();
        if (oldest) move(oldest, shades);
      }
      move(run, 0);
      ink.push(run);
    }
    if (!frame) frame = requestAnimationFrame(paint);
  }

  document.addEventListener('visibilitychange', clear);
  return { append, dispose() {
    document.removeEventListener('visibilitychange', clear);
    clear();
  } };
}

export function useTextReveal(text: string, streaming: boolean) {
  const root = useRef<HTMLDivElement>(null);
  const reveal = useRef<ReturnType<typeof createReveal> | undefined>(undefined);
  useLayoutEffect(() => {
    if (!streaming || !root.current || typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight !== 'function' ||
        typeof StaticRange !== 'function') return;
    const current = createReveal(root.current);
    reveal.current = current;
    return () => {
      current.dispose();
      reveal.current = undefined;
    };
  }, [streaming]);
  useLayoutEffect(() => { reveal.current?.append(text.length); }, [streaming, text]);
  return root;
}
