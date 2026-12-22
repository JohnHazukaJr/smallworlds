import { useEffect, useRef, useState } from 'react';
import { db } from '../db';
import { useSettings } from '../store/settings';
import { cx } from './kit';

/** Seconds before the end at which the clip fades back to the portrait underneath. */
const FADE_S = 0.45;

const urls = new Map<string, { url: string; users: number }>();

async function takeClipUrl(id: string): Promise<string | null> {
  const held = urls.get(id);
  if (held) {
    held.users += 1;
    return held.url;
  }
  const row = await db.avatarClips.get(id);
  if (!row) return null;
  const again = urls.get(id);
  if (again) {
    again.users += 1;
    return again.url;
  }
  const url = URL.createObjectURL(row.blob);
  urls.set(id, { url, users: 1 });
  return url;
}

function releaseClipUrl(id: string) {
  const held = urls.get(id);
  if (!held) return;
  held.users -= 1;
  if (held.users <= 0) {
    URL.revokeObjectURL(held.url);
    urls.delete(id);
  }
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const apply = () => setReduced(mq.matches);
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);
  return reduced;
}

/**
 * A character's living avatar, laid over their portrait. Renders nothing when there is
 * no clip, living avatars are off, or the reader prefers reduced motion, so the
 * portrait beneath shows as before. Each pass fades back to that portrait (the clip's
 * own first frame) and starts again, so the loop has no seam. Plays only on screen.
 */
export function LivingClip({ clipId, className }: { clipId?: string | null; className?: string }) {
  const on = useSettings((s) => s.livingAvatars !== false);
  const reduced = useReducedMotion();
  const [url, setUrl] = useState<string | null>(null);
  const [fading, setFading] = useState(false);
  /** Loaded only once it comes near the screen, so a long chapter of avatars stays light. */
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined');
  const ref = useRef<HTMLVideoElement>(null);
  const spot = useRef<HTMLSpanElement>(null);
  const active = !!clipId && on && !reduced;

  useEffect(() => {
    const el = spot.current;
    if (!active || near || !el) return;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) setNear(true);
    }, { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [active, near]);

  useEffect(() => {
    if (!active || !near || !clipId) return;
    let live = true;
    let took = false;
    void takeClipUrl(clipId).then((u) => {
      if (!u) return;
      took = true;
      if (live) setUrl(u);
      else releaseClipUrl(clipId);
    });
    return () => {
      live = false;
      setUrl(null);
      if (took) releaseClipUrl(clipId);
    };
  }, [active, near, clipId]);

  useEffect(() => {
    const v = ref.current;
    if (!v || !url || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) void v.play().catch(() => undefined);
      else v.pause();
    });
    io.observe(v);
    return () => io.disconnect();
  }, [url]);

  if (!active) return null;
  if (!near || !url) return <span ref={spot} aria-hidden="true" className="pointer-events-none absolute inset-0" />;
  return (
    <video
      ref={ref}
      src={url}
      muted
      autoPlay
      playsInline
      preload="auto"
      aria-hidden="true"
      onTimeUpdate={(e) => {
        const v = e.currentTarget;
        if (Number.isFinite(v.duration) && v.duration - v.currentTime < FADE_S) setFading(true);
      }}
      onEnded={(e) => {
        const v = e.currentTarget;
        v.currentTime = 0;
        void v.play().catch(() => undefined);
        setFading(false);
      }}
      className={cx(
        'pointer-events-none absolute inset-0 size-full object-cover object-top transition-opacity duration-500',
        fading ? 'opacity-0' : 'opacity-100',
        className
      )}
    />
  );
}
