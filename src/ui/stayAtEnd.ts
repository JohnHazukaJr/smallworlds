import { useEffect, useRef } from 'react';
import type { TextMessage } from '../types';

/**
 * A chat keeps to its end as it grows, by messages, dots or pictures, unless the player has gone back
 * to read, or has tapped a message (`tapped`) and is looking at what it offers. What they send
 * themselves they always see. For a scroller with one child that holds it all.
 */
export function useStayAtEnd(chatId: string, last: TextMessage | undefined, tapped: string | null) {
  const scroll = useRef<HTMLDivElement>(null);
  const reading = useRef(false);
  const looking = useRef(false);
  looking.current = !!tapped;
  // What a tapped message offers must not open below the fold.
  useEffect(() => {
    if (tapped) showActions(scroll.current?.querySelector('.msg-actions'));
  }, [tapped]);
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    reading.current = false;
    const onScroll = () => { reading.current = el.scrollHeight - el.scrollTop - el.clientHeight > 90; };
    const grows = new ResizeObserver(() => { if (!reading.current && !looking.current) el.scrollTop = el.scrollHeight; });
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

/** Everything a tapped message offers, or as much from the top as there is room for. */
export const showActions = (el: Element | null | undefined) => el?.closest('.msg-actions')?.scrollIntoView({ block: 'nearest' });
