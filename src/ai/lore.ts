/**
 * Writing the lorebook: what people of a world know, and somebody new to it would have to be told.
 * The writing model writes it. How entries are kept and when they are read is in ../lore.ts.
 */
import { db } from '../db';
import { addDraftedLore, alsoFrom, changeLore, LORE_NAME_MAX, LORE_TEXT_MAX, loreBrief, untouchedLore } from '../lore';
import type { Character, Location, LoreEntry, World } from '../types';
import { clip } from '../words';
import { AIError } from './client';
import { creationBrief } from './creationBrief';
import { rowList, textList } from './modelShape';
import { utilityCall } from './utilityCall';
import { bibleFor } from './worldBible';

const MOST_AT_ONCE = 16;
const TIMEOUT_MS = 150_000;

export interface LoreCall {
  /** What the author asks for: "the four houses", "how the post works". */
  note?: string;
  signal?: AbortSignal;
  /** A fresh take: entries the AI wrote before that nobody has touched make way. */
  anew?: boolean;
}

const SYSTEM =
  'You write the lorebook of a story world: what people who live there know, and somebody new would have to be told. How something works, a group, a family, an office, a custom, a game, a law, something in its past. ' +
  'The story\'s writer reads an entry when its name comes up.\n' +
  'Call return_json with this shape:\n' +
  '{"entries":[{"name":"","also":[""],"text":""}]}\n' +
  '- Pick what this story will run into: what its people do all day, belong to, argue about, want, and are afraid of, and the part of its past they still talk about. The most needed first.\n' +
  '- No entry for a single person or place, and none that only says again what the world bible says.\n' +
  '- name: what people there call it, as short as they would say it.\n' +
  '- also: other words they use for the same thing. Empty when there are none.\n' +
  '- text: 30 to 80 words, starting with what it is. It is read alone, so it leans on no other entry. Things a scene can use: who, where, when, how much, what happens if. Then what people think of it.\n' +
  '- Only what is common knowledge there: no secrets, and nothing about what is going to happen.';

export function lorePrompt(input: {
  world: World; premise: string; cast: Character[]; places: Location[]; note?: string; anew?: boolean;
  /** One entry the author has only named so far. */
  one?: string;
}): string {
  const { world, cast, places } = input;
  const there = (world.lore ?? []).filter((e) => e.name.trim() && e.name !== input.one && !(input.anew && untouchedLore(e)));
  const note = (input.note ?? '').trim().slice(0, 600);
  const all = !input.one && (input.anew || (!note && there.length === 0));
  return [
    `World: ${world.title}${world.line.trim() ? ` — ${world.line.trim()}` : ''}`,
    `World bible:\n${bibleFor(world.bible, 'plan', 5000) || '(none)'}`,
    `Where the story opens:\n${input.premise.trim() || '(not written)'}`,
    `Main cast: ${cast.filter((c) => c.name.trim()).map((c) => [c.name.trim(), c.isPlayer ? 'the player' : '', c.role.trim()].filter(Boolean).join(', ')).join('; ') || '(none)'}`,
    `Places: ${places.map((p) => p.name.trim()).filter(Boolean).join('; ') || '(none)'}`,
    there.length > 0 ? `Already in the lorebook (write none of it again):\n${loreBrief(there, note, 3000)}` : '',
    input.one
      ? `Write one entry: "${input.one}".`
      : all
        ? `${note ? `The author asks this of the new draft: "${note}". ` : ''}Write what this world needs${there.length > 0 ? ' besides' : ''}, up to ${MOST_AT_ONCE}: ` +
          'a handful for an everyday town, many for a world with rules, groups and a past of its own.'
        : note
          ? `The author asks for: "${note}". Write the entries that asks for and no others, ${MOST_AT_ONCE} at most.`
          : 'Write up to 8 more that it is missing.'
  ].filter(Boolean).join('\n\n');
}

const text = (v: unknown, max: number) => clip(typeof v === 'string' ? v : '', max);

type Draft = Pick<LoreEntry, 'name' | 'also' | 'text'>;

async function askFor(worldId: string, call: LoreCall & { one?: string }): Promise<Draft[]> {
  const world = await db.worlds.get(worldId);
  if (!world) throw new Error('World not found.');
  const [season, cast, places] = await Promise.all([
    world.activeSeasonId ? db.seasons.get(world.activeSeasonId) : undefined,
    db.characters.where('worldId').equals(worldId).toArray(),
    db.locations.where('worldId').equals(worldId).toArray()
  ]);
  const raw = await utilityCall<Record<string, unknown>>({
    world,
    system: `${SYSTEM}\n\n${creationBrief(world)}`,
    user: lorePrompt({ world, premise: season?.premise ?? '', cast, places, note: call.note, anew: call.anew, one: call.one }),
    maxTokens: 4000,
    signal: call.signal,
    timeoutMs: TIMEOUT_MS,
    create: 'write'
  });
  const taken = new Set(call.one ? [] : [...cast, ...places].map((x) => x.name.trim().toLowerCase()).filter(Boolean));
  return rowList<Record<string, unknown>>(raw.entries ?? raw, 'text').slice(0, MOST_AT_ONCE).flatMap((row) => {
    const name = text(row.name ?? row.title, LORE_NAME_MAX);
    const body = text(row.text, LORE_TEXT_MAX);
    const also = alsoFrom((Array.isArray(row.also) ? textList(row.also) : [text(row.also, 200)]).join(', ')).filter((a) => a.toLowerCase() !== name.toLowerCase());
    return name && body && !taken.has(name.toLowerCase()) ? [{ name, text: body, ...(also.length ? { also } : {}) }] : [];
  });
}

/** Write entries into the world's lorebook and save them. Gives back the ones added. */
export async function draftLore(worldId: string, call: LoreCall = {}): Promise<LoreEntry[]> {
  const added = await addDraftedLore(worldId, await askFor(worldId, call), call.anew);
  if (added.length === 0) throw new AIError('Nothing new came back. Try again, or say what it should cover.');
  return added;
}

/** Write the one entry the author has only named. What they have typed meanwhile stays. */
export async function writeLore(worldId: string, entry: Pick<LoreEntry, 'id' | 'name'>, signal?: AbortSignal): Promise<void> {
  const [draft] = await askFor(worldId, { one: entry.name, signal });
  if (!draft) throw new AIError('Nothing came back. Try again.');
  await changeLore(worldId, (list) => list.map((e) => (e.id === entry.id && !e.text.trim()
    ? { ...e, text: draft.text, ...(!e.also?.length && draft.also ? { also: draft.also } : {}), by: 'ai' as const } : e)));
}
