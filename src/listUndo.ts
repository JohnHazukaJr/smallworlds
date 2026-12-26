/**
 * Taking back a change to a list the story adds to as it goes: the lorebook, background people, what
 * somebody carries. Only the entries the change touched go back, so what came since stays.
 */
import type { EntryChange } from './types';

type Entry = { id: string } & Record<string, unknown>;
const as = (e: { id: string } | undefined) => e as Entry | undefined;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What a change did to a list, entry by entry. */
export function entryChanges(was: ReadonlyArray<{ id: string }>, made: ReadonlyArray<{ id: string }>): EntryChange[] {
  const now = new Map(made.map((e) => [e.id, e]));
  const before = new Set(was.map((e) => e.id));
  return [
    ...was.flatMap((e, at): EntryChange[] => {
      const left = now.get(e.id);
      return left && same(e, left) ? [] : [{ was: e, at, ...(left ? { made: left } : {}) }];
    }),
    ...made.flatMap((e): EntryChange[] => (before.has(e.id) ? [] : [{ made: e }]))
  ];
}

/** The list without what the change added. */
export const withoutAdded = <T extends { id: string }>(list: readonly T[], changes: readonly EntryChange[]): T[] =>
  list.filter((e) => !changes.some((c) => !c.was && c.made?.id === e.id));

/**
 * The list with what the change took out put back, and what it rewrote as it was. A field that has
 * changed again since keeps its newer value, and an entry that is gone by now stays gone. `held` are
 * entries that are in another list by now, and so are not put back into this one.
 */
export function entriesBack<T extends { id: string }>(list: readonly T[], changes: readonly EntryChange[], held: ReadonlySet<string> = new Set()): T[] {
  const next = list.map((e): T => {
    const change = changes.find((c) => c.was && c.made?.id === e.id);
    if (!change) return e;
    const [was, made, now] = [as(change.was)!, as(change.made)!, { ...e } as unknown as Entry];
    for (const k of new Set([...Object.keys(was), ...Object.keys(made)])) {
      if (same(was[k], made[k]) || !same(now[k], made[k])) continue;
      if (was[k] === undefined) delete now[k];
      else now[k] = was[k];
    }
    return now as unknown as T;
  });
  for (const c of changes) {
    if (!c.was || c.made || held.has(c.was.id) || next.some((e) => e.id === c.was!.id)) continue;
    next.splice(Math.min(c.at ?? next.length, next.length), 0, c.was as T);
  }
  return next;
}
