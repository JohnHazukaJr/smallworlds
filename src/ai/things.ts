/**
 * Writing the things that matter: what the main cast have with them, and what lies at the places.
 * The writing model writes them, like everyone and everywhere else in the world. How they are kept
 * and how the story moves them is in things.ts.
 */
import { db } from '../db';
import { samePlace } from '../samePlace';
import { addDrafted, makesWay, thingsBrief } from '../things';
import type { Character, InventoryItem, Location, World } from '../types';
import { AIError } from './client';
import { creationBrief } from './creationBrief';
import { rowList } from './modelShape';
import { findPerson } from './nameMatch';
import { utilityCall } from './utilityCall';
import { worldWithLore } from './worldBible';

const MOST_AT_ONCE = 24;
const TIMEOUT_MS = 120_000;

export interface ThingsCall {
  /** What the author asks for: "everyone's wand", "something hidden in the tower". */
  note?: string;
  signal?: AbortSignal;
  /** A fresh take: those the AI wrote before that nobody has touched make way. */
  anew?: boolean;
}

const SYSTEM =
  'You decide which things matter in a story world: what its people have with them, and what lies at its places. A thing matters when somebody could need it, want it, lose it, or be known by it.\n' +
  'Call return_json with this shape:\n' +
  '{"things":[{"name":"","note":"","who":"","place":"","spot":"","qty":1}]}\n' +
  '- name: a short noun phrase in lower case ("ash wand", "boathouse key").\n' +
  '- note: under 16 words. What it is or does, and what it is to whoever has it.\n' +
  '- who: the one who has it, by exact name from Main cast. Or, for something lying somewhere, place: by exact name from Places, and spot: where exactly ("under the stair").\n' +
  '- The player has what they would really have on them as the story opens: 1 to 4 things. The others have 1 or 2 each, some none. Of things lying about, only the few worth finding: 4 at most in all.\n' +
  '- Where the world gives people one of something each (a wand, a badge, a sword), everyone who should have one does, and no two are alike.\n' +
  '- Ordinary things count: a letter, a key, a photograph, a flask. Leave out clothes, furniture, food, and what anybody always has on them, unless there is something about it.\n' +
  '- qty: 1, unless it is counted.';

export function thingsPrompt(input: {
  world: World; premise: string; cast: Character[]; places: Location[]; note?: string;
  /** A fresh take: which of the things there make way for it. */
  goes?: (item: InventoryItem, holderId: string) => boolean;
}): string {
  const { world, cast, places, goes } = input;
  const line = (name: string, about: string) => `- ${name.trim()}${about.trim() ? `: ${about.trim()}` : ''}`;
  const staying = (items: InventoryItem[] | undefined, id: string) => (items ?? []).filter((i) => !goes?.(i, id));
  const there = thingsBrief(cast.map((c) => ({ ...c, inventory: staying(c.inventory, c.id) })), places.map((p) => ({ ...p, items: staying(p.items, p.id) })), 40);
  const note = (input.note ?? '').trim().slice(0, 600);
  return [
    `World: ${world.title}${world.line.trim() ? ` — ${world.line.trim()}` : ''}`,
    `World bible:\n${worldWithLore(world, 'character', 3000, input.note ?? '', 1500) || '(none)'}`,
    `Where the story opens:\n${input.premise.trim() || '(not written)'}`,
    `Main cast:\n${cast.filter((c) => c.name.trim()).map((c) => line(c.name, [
      [c.isPlayer ? 'the player' : '', c.role.trim()].filter(Boolean).join(', '), (c.summary ?? '').trim().slice(0, 160)
    ].filter(Boolean).join('. '))).join('\n') || '(none)'}`,
    `Places:\n${places.filter((p) => p.name.trim()).map((p) => line(p.name, (p.summary ?? '').slice(0, 120))).join('\n') || '(none)'}`,
    there ? `Things already there (write none of them again):\n${there}` : '',
    note && !goes
      ? `The author asks for: "${note}". Write the things that asks for and no others.`
      : (note ? `The author asks this of the new draft: "${note}". ` : '') +
        (!there ? 'Write the things that matter as this story opens.' : goes ? 'Write the rest of the things that matter.' : 'Write a few more that the world is missing.')
  ].filter(Boolean).join('\n\n');
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max).trim() : '');

/** Write things into the world and save them. Gives back the ones added. */
export async function draftThings(worldId: string, call: ThingsCall = {}): Promise<InventoryItem[]> {
  const world = await db.worlds.get(worldId);
  if (!world) throw new Error('World not found.');
  const [season, cast, places, lines] = await Promise.all([
    world.activeSeasonId ? db.seasons.get(world.activeSeasonId) : undefined,
    db.characters.where('worldId').equals(worldId).toArray(),
    db.locations.where('worldId').equals(worldId).toArray(),
    db.turns.where('worldId').equals(worldId).count()
  ]);
  const player = cast.find((c) => c.isPlayer);
  const goes = call.anew ? (item: InventoryItem, holderId: string) => makesWay({ item, holderId }, player?.id, lines > 0) : undefined;
  const raw = await utilityCall<Record<string, unknown>>({
    world,
    system: `${SYSTEM}\n\n${creationBrief(world)}`,
    user: thingsPrompt({ world, premise: season?.premise ?? '', cast, places, note: call.note, goes }),
    maxTokens: 2200,
    signal: call.signal,
    timeoutMs: TIMEOUT_MS,
    create: 'write'
  });
  const drafts = rowList<Record<string, unknown>>(raw.things ?? raw, 'note').slice(0, MOST_AT_ONCE).flatMap((row) => {
    const name = text(row.name, 60).replace(/^(?:an?|the) /i, '');
    const who = text(row.who, 80);
    const holder = (who && (findPerson(cast, who) ?? (/^(?:you|(?:the )?player)$/i.test(who) ? player : undefined)))
      || (text(row.place, 80) ? samePlace(text(row.place, 80), places, { people: cast }) : undefined);
    if (!name || !holder) return [];
    const note = text(row.note, 160);
    const spot = 'isPlayer' in holder ? '' : text(row.spot, 60);
    const qty = Math.min(99, Math.max(1, Math.round(Number(row.qty) || 1)));
    return [{ holderId: holder.id, thing: { name, qty, ...(note ? { note } : {}), ...(spot ? { spot } : {}) } }];
  });
  const added = await addDrafted(worldId, drafts, goes);
  if (added.length === 0) throw new AIError('Nothing new came back. Try again, or say what you have in mind.');
  return added;
}
