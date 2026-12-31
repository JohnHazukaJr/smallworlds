import type { OpenThread } from './types';

/** How many open threads the filing pass is shown, oldest first. */
export const LISTED_THREAD_CAP = 40;

type Listed = Pick<OpenThread, 'id' | 'pinned'>;

/**
 * What the filing pass's numbers do to the threads it was shown (numbered from 1).
 * A repeat goes, but the earliest listed copy always stays: a thread can only repeat
 * one listed before it. Settled threads close. A pinned thread is never touched, and a
 * number in both lists counts as a repeat.
 */
export function threadPassChanges(
  listed: Listed[],
  done: number[] = [],
  repeated: number[] = []
): { close: string[]; remove: string[] } {
  const at = (n: number) => (n >= 1 && n <= listed.length ? listed[n - 1] : undefined);
  const remove = new Set<string>();
  for (const n of repeated) {
    const t = at(n);
    if (!t || t.pinned) continue;
    // Something listed before it, and not itself on the way out, must remain.
    const earlierStays = listed.slice(0, n - 1).some((e) => !remove.has(e.id));
    if (earlierStays) remove.add(t.id);
  }
  const close = new Set<string>();
  for (const n of done) {
    const t = at(n);
    if (!t || t.pinned || remove.has(t.id)) continue;
    close.add(t.id);
  }
  return { close: [...close], remove: [...remove] };
}

/**
 * Threads open at the checkpoint that have since been closed or removed: a rewind past
 * that point opens them again. `current` holds the rows as stored now.
 */
export function threadsToReopen(saved: OpenThread[], current: ReadonlyArray<OpenThread | undefined>): OpenThread[] {
  const open = new Set(current.flatMap((t) => (t?.status === 'open' ? [t.id] : [])));
  return saved.filter((t) => !open.has(t.id));
}
