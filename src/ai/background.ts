/**
 * Writing background people: the ones the main cast run into, a few lines each. The writing model
 * writes them, like everyone else in the world. How they are kept and used is in walkOns.ts.
 */
import { db } from '../db';
import { samePlace } from '../samePlace';
import type { Character, Location, WalkOn, World } from '../types';
import { changeWalkOns, walkOnTag, walkOnsFrom, withinCap, type WalkOnDraft } from '../walkOns';
import { AIError } from './client';
import { creationBrief } from './creationBrief';
import { rowList } from './modelShape';
import { utilityCall } from './utilityCall';
import { worldWithLore } from './worldBible';

/** Most one call writes. More than this and they start to blur into each other. */
const MOST_AT_ONCE = 12;
const TIMEOUT_MS = 120_000;

export interface BackgroundCall {
  /** What the author asks for: "teachers", "the rival team", "somebody who sells things he shouldn't". */
  note?: string;
  signal?: AbortSignal;
}

const SYSTEM =
  'You write the background people of a story world: the ones the main cast run into. A teacher, a shopkeeper, a neighbour, the girl two desks over. ' +
  'The main cast is already written; these people never stand in for them or share their job. Each one can hold a scene for a minute, and be somebody when they turn up again weeks later.\n' +
  'Call return_json with this shape:\n' +
  '{"people":[{"name":"","role":"","age":"","brief":"","voice":"","place":""}]}\n' +
  '- Pick the people who would really be there: those the main cast would need, work or study with, live beside, or have to get past. Different places, ages and tempers.\n' +
  '- When the world is built on a story that already exists, use its own people where they would be here at this point in time, at the age they would be now, as they are in that story. Fill the rest with new ones.\n' +
  '- name: what people call them. No name close to one already in use.\n' +
  '- role: what they are here, in a few words ("barman at the Long Room").\n' +
  '- age: a number or a plain word ("13", "sixties"). Always.\n' +
  '- brief: under 35 words. What you notice first, how they are with people, and something going on in their own life.\n' +
  '- voice: how they talk, under 10 words.\n' +
  '- place: where they are usually found, by its exact name from Places. Empty for somebody who gets around.';

/** How many, when the author did not say. The world decides, not a number in the code. */
function howMany(present: number, note: string): string {
  if (note) return `The author asks for: "${note}". Write the people that asks for, ${MOST_AT_ONCE} at most.`;
  return present > 0
    ? 'Write 4 more, unlike the ones already there.'
    : `Write as many as this world would have around its main cast: about 4 for a story between a few people, up to ${MOST_AT_ONCE} for a school, a town or a court.`;
}

export function backgroundPrompt(input: {
  world: World; premise: string; cast: Character[]; places: Location[]; note?: string;
}): string {
  const { world, cast, places } = input;
  const there = (world.walkOns ?? []).filter((w) => w.name.trim());
  const line = (name: string, about: string) => `- ${name.trim()}${about.trim() ? `: ${about.trim()}` : ''}`;
  return [
    `World: ${world.title}${world.line.trim() ? ` — ${world.line.trim()}` : ''}`,
    `World bible:\n${worldWithLore(world, 'character', 3000, input.note ?? '', 1500) || '(none)'}`,
    `Where the story opens:\n${input.premise.trim() || '(not written)'}`,
    `Main cast:\n${cast.filter((c) => c.name.trim()).map((c) => line(c.name, [c.isPlayer ? 'the player' : '', c.role].filter(Boolean).join(', '))).join('\n') || '(none)'}`,
    `Places:\n${places.filter((p) => p.name.trim()).map((p) => line(p.name, (p.summary ?? '').slice(0, 140))).join('\n') || '(none)'}`,
    there.length > 0 ? `Background people already there:\n${there.map((w) => `- ${walkOnTag(w)}`).join('\n')}` : '',
    howMany(there.length, (input.note ?? '').trim().slice(0, 600))
  ].filter(Boolean).join('\n\n');
}

/** Write background people into the world and save them. Gives back the ones added. */
export async function draftBackground(worldId: string, call: BackgroundCall = {}): Promise<WalkOn[]> {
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
    user: backgroundPrompt({ world, premise: season?.premise ?? '', cast, places, note: call.note }),
    maxTokens: 2200,
    signal: call.signal,
    timeoutMs: TIMEOUT_MS,
    create: 'write'
  });
  const rows = rowList<WalkOnDraft>(raw.people ?? raw, 'brief').slice(0, MOST_AT_ONCE);
  let added: WalkOn[] = [];
  await changeWalkOns(worldId, (list) => {
    added = walkOnsFrom(rows, {
      taken: [...cast, ...list], by: 'ai', now: Date.now(),
      placeId: (name) => (name ? samePlace(name, places, { people: cast })?.id : undefined)
    });
    return added.length > 0 ? withinCap([...list, ...added]) : null;
  });
  if (added.length === 0) throw new AIError('Nobody new came back. Try again, or say who you have in mind.');
  return added;
}
