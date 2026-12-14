/**
 * @created 2026-12-15
 * @description 让正在阅读的思考与搜索在流式步骤结束后保持展开，尊重手动开合
 * @author yunhungo
 */
import { useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';

export function useStreamingDetails(live: boolean) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [manual, setManual] = useState<boolean>();
  const [reading, setReading] = useState(false);
  useEffect(() => {
    const details = ref.current;
    const feed = details?.closest<HTMLElement>('.conversation-feed');
    if (!live || manual !== undefined || !details || !feed) return;
    // Only live blocks listen. Following the stream requires no geometry reads.
    let visible = false;
    const update = () => {
      if (feed.dataset.following && !visible) return;
      const viewport = feed.getBoundingClientRect();
      const block = details.getBoundingClientRect();
      const hold = !feed.dataset.following && block.bottom > viewport.top && block.top < viewport.bottom;
      if (hold === visible) return;
      visible = hold;
      setReading(hold);
    };
    update();
    feed.addEventListener('scroll', update, { passive: true });
    return () => feed.removeEventListener('scroll', update);
  }, [live, manual]);
  const open = manual ?? (live || reading);
  function toggle(event: MouseEvent<HTMLElement>) {
    event.preventDefault();
    setManual(!open);
  }
  return { ref, open, toggle };
}
