import { useEffect, useRef } from 'react';
import type { TextMessage } from '../types';

/**
 * A chat keeps to its end as it grows, by messages, dots or pictures, unless the player has gone back
 * to read. What they send themselves they always see. For a scroller with one child that holds it all.
 */
export function useStayAtEnd(chatId: string, last: TextMessage | undefined) {
  const scroll = useRef<HTMLDivElement>(null);
  const reading = useRef(false);
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    reading.current = false;
    const onScroll = () => { reading.current = el.scrollHeight - el.scrollTop - el.clientHeight > 90; };
    const grows = new ResizeObserver(() => { if (!reading.current) el.scrollTop = el.scrollHeight; });
    for (const box of [el, el.firstElementChild!]) grows.observe(box);
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      grows.disconnect();
      el.removeEventListener('scroll', onScroll);
    };
  }, [chatId]);
  const mine = last?.from === 'player' ? last.id : undefined;
  useEffect(() => {
    const el = scroll.current;
    if (el && mine) el.scrollTop = el.scrollHeight;
  }, [mine]);
  return scroll;
}
