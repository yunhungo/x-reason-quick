/**
 * @created 2026-12-15
 * @description 让流式回复平滑跟随底部，在用户翻阅或定位引用时让出滚动控制
 * @author yunhungo
 */
import { useAuiState } from '@assistant-ui/react';
import { useLayoutEffect, useRef } from 'react';

export function followThread(feed: HTMLElement, column: HTMLElement) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;
  let previousTime = 0;
  let following = false;
  let lastTop = feed.scrollTop;
  let lastTouch: number | undefined;

  function pause() {
    following = false;
    delete feed.dataset.following;
    if (frame) cancelAnimationFrame(frame);
    frame = previousTime = 0;
  }
  function advance(now: number) {
    frame = 0;
    if (!following || !feed.clientHeight) { previousTime = 0; return; }
    const top = feed.scrollTop;
    const bottom = feed.scrollHeight - feed.clientHeight;
    const gap = bottom - top;
    if (gap <= 1 || motion.matches) {
      if (gap > 0) feed.scrollTop = bottom;
      previousTime = 0;
    } else {
      // One frame loop follows the moving edge. Repeated native smooth-scroll
      // requests would restart the animation on every line break.
      const elapsed = previousTime ? now - previousTime : 16;
      const distance = Math.max(1, gap * (1 - Math.exp(-elapsed / 60)));
      feed.scrollTop = top + distance;
      if (feed.scrollTop > top) {
        previousTime = now;
        frame = requestAnimationFrame(advance);
      } else previousTime = 0;
    }
    lastTop = feed.scrollTop;
  }
  function resize() {
    if (following && !frame) frame = requestAnimationFrame(advance);
  }
  function resume() {
    following = true;
    feed.dataset.following = 'true';
    lastTop = feed.scrollTop;
    resize();
  }
  function onScroll() {
    const top = feed.scrollTop;
    const atEnd = feed.scrollHeight - feed.clientHeight - top <= 1;
    if (top < lastTop && !atEnd) pause();
    else if (!following && top > lastTop && atEnd) resume();
    lastTop = top;
  }
  function upward(event: Event) {
    if (!following || feed.scrollTop <= 0) return;
    for (let node = event.target; node instanceof Element && node !== feed; node = node.parentElement) {
      if (node.scrollTop > 0 && /auto|scroll/.test(getComputedStyle(node).overflowY)) return;
    }
    pause();
  }

  const events = new AbortController();
  const passive = { passive: true, signal: events.signal };
  feed.addEventListener('scroll', onScroll, passive);
  feed.addEventListener('wheel', (event) => {
    if (event.deltaY < 0 && !event.ctrlKey) upward(event);
  }, passive);
  feed.addEventListener('touchstart', (event) => { lastTouch = event.touches[0]?.clientY; }, passive);
  feed.addEventListener('touchmove', (event) => {
    const y = event.touches[0]?.clientY;
    if (lastTouch !== undefined && y > lastTouch) upward(event);
    lastTouch = y;
  }, passive);
  feed.addEventListener('keydown', (event) => {
    if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable]')) return;
    if (['ArrowUp', 'PageUp', 'Home'].includes(event.key) || (event.shiftKey && event.key === ' ')) upward(event);
  }, passive);
  feed.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest('.scroll-latest')) resume();
    else if (event.target.closest('[data-message-id] details:not([open]) > summary')) pause();
  }, { ...passive, capture: true });
  const observer = new ResizeObserver(resize);
  observer.observe(column);
  observer.observe(feed);
  return { pause, resume, dispose() { pause(); events.abort(); observer.disconnect(); } };
}

export function useThreadFollow(quoteJumpActive: boolean) {
  const viewport = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const follow = useRef<ReturnType<typeof followThread> | null>(null);
  const question = useAuiState((s) => {
    const messages = s.thread.messages;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'user') return messages[i].id;
    }
  });
  useLayoutEffect(() => {
    if (!viewport.current || !column.current) return;
    const controller = followThread(viewport.current, column.current);
    follow.current = controller;
    return () => { controller.dispose(); follow.current = null; };
  }, []);
  // Tool approvals and continuations start another SDK run for the same question.
  useLayoutEffect(() => { follow.current?.resume(); }, [question]);
  useLayoutEffect(() => { if (quoteJumpActive) follow.current?.pause(); }, [quoteJumpActive]);
  return { viewport, column };
}
