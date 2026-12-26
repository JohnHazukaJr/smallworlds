/**
 * A world's lorebook: a school's houses, a law, a game, a family, a year people still talk about.
 * An entry is read when the story brings it up by name, so a world can hold far more than the page
 * every scene reads (World.bible).
 *
 * It is what people there know, so anyone in the story may speak of it. What only a few know
 * belongs to a person, a place, or the season's plan.
 */
import { db, guardStorage, uid } from './db';
import type { LoreEntry } from './types';
import { wordsIn } from './words';

/** Most a world keeps. */
export const LORE_CAP = 150;
export const LORE_NAME_MAX = 60;
export const LORE_TEXT_MAX = 700;
export const LORE_NOW_MAX = 240;
const ALSO_CAP = 6;
/** Most one chapter adds. A world grows by what stays true in it, not by everything somebody says. */
const FROM_A_CHAPTER = 2;

const flat = (text: unknown) => (typeof text === 'string' ? text : '').replace(/\s+/g, ' ').trim();
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

// ---------- what comes up ----------

const phrase = (text: string) => wordsIn(text).join(' ');
/** A name as it is looked for: "the Ministry" and "Ministry's" are both "ministry". */
const keyOf = (name: string) => phrase(name.replace(/\([^)]*\)/g, ' ').replace(/^\s*(?:an?|the)\s+/i, ''));
const keysOf = (e: Pick<LoreEntry, 'name' | 'also'>) => [...new Set([e.name, ...(e.also ?? [])].map(keyOf))].filter((k) => k.length > 1);
const says = (e: LoreEntry) => !!(e.text.trim() || e.now?.trim());

/**
 * The entries that come up in these texts, by name and by nothing else. What the first text names
 * goes before what the second does, and within one, whatever was named last.
 */
export function loreFor(lore: readonly LoreEntry[] | undefined, texts: readonly string[], limit = 5): LoreEntry[] {
  // The longest name first, and each is struck out once found: "Ministry of Magic" does not also bring up "Magic".
  const names = (lore ?? []).filter(says).flatMap((entry) => keysOf(entry).map((key) => ({ entry, key }))).sort((a, b) => b.key.length - a.key.length);
  if (names.length === 0) return [];
  const found = new Map<LoreEntry, { at: number; where: number }>();
  texts.forEach((text, at) => {
    const whole = ` ${phrase(text)} `;
    let left = whole;
    for (const { entry, key } of names) {
      if (!left.includes(` ${key} `)) continue;
      left = left.replaceAll(` ${key} `, ' _ ');
      const where = whole.lastIndexOf(` ${key} `);
      const was = found.get(entry);
      if (!was || (was.at === at && was.where < where)) found.set(entry, { at, where });
    }
  });
  return [...found].sort(([, a], [, b]) => a.at - b.at || b.where - a.where).slice(0, limit).map(([entry]) => entry);
}

/** Entries as the writer reads them, as many as fit. The first is always there, cut short if it must be. */
export function loreLines(entries: readonly LoreEntry[], max: number, each = 420): string[] {
  const out: string[] = [];
  let left = max;
  for (const e of entries) {
    const line = `${e.name.trim()}: ${[clip(flat(e.text), each), e.now?.trim() ? `Now: ${flat(e.now)}` : ''].filter(Boolean).join(' ')}`;
    if (line.length > left) {
      if (out.length === 0) return [clip(line, max)];
      continue;
    }
    out.push(line);
    left -= line.length;
  }
  return out;
}

/**
 * The lorebook for planning, and for writing someone or somewhere new: what the text at hand names
 * in full, a line each for the others while there is room, and after that their names.
 */
export function loreBrief(lore: readonly LoreEntry[] | undefined, about: string, max: number): string {
  const all = (lore ?? []).filter((e) => says(e) && e.name.trim());
  if (all.length === 0) return '';
  const named = loreFor(all, [about], 6);
  const lines = named.length > 0 ? loreLines(named, max, 320) : [];
  let left = max - lines.join('\n').length;
  const rest: string[] = [];
  for (const e of all.filter((x) => !named.includes(x))) {
    const line = `${e.name.trim()}: ${clip(flat(e.now) || (/^.*?[.!?](?=\s|$)/.exec(flat(e.text))?.[0] ?? flat(e.text)), 140)}`;
    if (line.length > left) { rest.push(e.name.trim()); continue; }
    lines.push(line);
    left -= line.length;
  }
  return [...lines.map((l) => `- ${l}`), ...(rest.length ? [`- Also: ${clip(rest.join(', '), 400)}`] : [])].join('\n');
}

/** The entry a name stands for, by any of the words people use for it. */
export const loreNamed = (lore: readonly LoreEntry[] | undefined, name: string): LoreEntry | undefined => {
  const key = keyOf(flat(name));
  return key ? (lore ?? []).find((e) => keysOf(e).includes(key)) : undefined;
};

// ---------- what a chapter adds ----------

/** One row of the filing at a chapter's close: something new about the world, or how something in it stands now. */
export interface LoreFiling { name?: unknown; text?: unknown; now?: unknown }

/**
 * The lorebook after a chapter, or null when nothing changed. A new entry stands beside the others;
 * one that is there keeps what was written and gets a line for how things are now. `taken` are the
 * people and places, who have sheets of their own.
 */
export function loreAfterChapter(
  lore: readonly LoreEntry[], rows: readonly LoreFiling[], taken: readonly string[], makeId: () => string = uid
): LoreEntry[] | null {
  let next = [...lore];
  let added = 0;
  const others = new Set(taken.map(keyOf).filter(Boolean));
  for (const row of rows) {
    const name = clip(flat(row.name).replace(/^the (?=\p{Lu})/iu, ''), LORE_NAME_MAX);
    if (!keyOf(name)) continue;
    const known = loreNamed(next, name);
    if (known) {
      const now = clip(flat(row.now), LORE_NOW_MAX);
      if (now && phrase(now) !== phrase(known.now ?? '') && !phrase(known.text).includes(phrase(now))) next = next.map((e) => (e === known ? { ...e, now } : e));
      continue;
    }
    const text = clip(flat(row.text) || flat(row.now), LORE_TEXT_MAX);
    if (text.length < 20 || added >= FROM_A_CHAPTER || next.length >= LORE_CAP || others.has(keyOf(name))) continue;
    next.push({ id: makeId(), name, text, by: 'story' });
    added++;
  }
  return next.length !== lore.length || next.some((e, i) => e !== lore[i]) ? next : null;
}

// ---------- saving ----------

/** Change the lorebook as it is stored now: a chapter may be closing while the author types. */
export async function changeLore(worldId: string, change: (list: LoreEntry[]) => LoreEntry[] | null): Promise<void> {
  await guardStorage(() => db.transaction('rw', db.worlds, async () => {
    const world = await db.worlds.get(worldId);
    const next = world && change(world.lore ?? []);
    if (next) await db.worlds.update(worldId, { lore: next, updatedAt: Date.now() });
  }));
}

/** Other names as the author types them, with commas between. */
export const alsoFrom = (text: string): string[] =>
  [...new Set(text.split(/[,;\n]/).map((t) => clip(flat(t), LORE_NAME_MAX)).filter(Boolean))].slice(0, ALSO_CAP);

/** A new entry by name, or the one already there. Gives back its id, or null for no name or no room. */
export async function addLore(worldId: string, name: string): Promise<string | null> {
  const wanted = clip(flat(name), LORE_NAME_MAX);
  let id: string | null = null;
  await changeLore(worldId, (list) => {
    const known = loreNamed(list, wanted);
    if (known) id = known.id;
    if (known || !wanted || list.length >= LORE_CAP) return null;
    id = uid();
    return [...list, { id, name: wanted, text: '' }];
  });
  return id;
}

export type LoreEdit = Partial<Pick<LoreEntry, 'name' | 'also' | 'text' | 'now'>>;

/** The lorebook with the author's edit to one entry. From then on the entry is theirs. */
export const loreEdited = (list: readonly LoreEntry[], id: string, edit: LoreEdit): LoreEntry[] => list.map((e) => {
  if (e.id !== id) return e;
  const { by: _by, also, now, ...kept } = { ...e, ...edit };
  return { ...kept, ...(also?.length ? { also } : {}), ...(now?.trim() ? { now } : {}) };
});

export async function editLore(worldId: string, id: string, edit: LoreEdit): Promise<void> {
  await changeLore(worldId, (list) => loreEdited(list, id, edit));
}

export async function removeLore(worldId: string, id: string): Promise<void> {
  await changeLore(worldId, (list) => list.filter((e) => e.id !== id));
}

/** What a redraft may replace: as the AI drafted it, and the story has not changed it since. */
export const untouchedLore = (e: LoreEntry): boolean => e.by === 'ai' && !e.now;

/** Entries the AI wrote. `anew` lets go of those it wrote before that nobody has touched. Gives back what was added. */
export async function addDraftedLore(
  worldId: string, drafts: ReadonlyArray<Pick<LoreEntry, 'name' | 'also' | 'text'>>, anew = false
): Promise<LoreEntry[]> {
  let added: LoreEntry[] = [];
  await changeLore(worldId, (list) => {
    const kept = anew ? list.filter((e) => !untouchedLore(e)) : list;
    added = [];
    for (const d of drafts) {
      const also = d.also?.filter((a) => !loreNamed([...kept, ...added], a));
      if (kept.length + added.length >= LORE_CAP || !d.text.trim() || !keyOf(d.name) || loreNamed([...kept, ...added], d.name)) continue;
      added.push({ id: uid(), name: d.name, ...(also?.length ? { also } : {}), text: d.text, by: 'ai' });
    }
    return added.length > 0 ? [...kept, ...added] : null;
  });
  return added;
}
