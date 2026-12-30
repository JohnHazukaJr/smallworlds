/**
 * Writing background people: the ones the main cast run into, a few lines each. The writing model
 * writes them, like everyone else in the world. How they are kept and used is in walkOns.ts.
 */
import { db } from '../db';
import { samePlace } from '../samePlace';
import type { Character, Location, WalkOn, World } from '../types';
import { changeWalkOns, untouchedWalkOn, walkOnTag, walkOnsFrom, withinCap, type WalkOnDraft } from '../walkOns';
import { clip } from '../words';
import { AIError } from './client';
import { creationBrief } from './creationBrief';
import { rowList } from './modelShape';
import { utilityCall } from './utilityCall';
import { worldWithLore } from './worldBible';

/** Most one call writes. More than this and they start to blur into each other. */
const MOST_AT_ONCE = 18;
const TIMEOUT_MS = 120_000;

export interface BackgroundCall {
  /** What the author asks for: "teachers", "the rival team", "somebody who sells things he shouldn't". */
  note?: string;
  signal?: AbortSignal;
  /** People the author's notes name who are not in the main cast, a few words each. */
  include?: string[];
  /** How much of a world it is, where that has been settled. */
  size?: 'small' | 'big';
  /** A fresh take: those the AI wrote before whom the story has not met make way. */
  anew?: boolean;
}

const SYSTEM =
  'You write the background people of a story world: the ones the main cast run into. A teacher, a shopkeeper, a neighbour, the girl two desks over. ' +
  'The main cast is already written; these people never stand in for them or share their job. Each one can hold a scene for a minute, and be somebody when they turn up again weeks later.\n' +
  'Call return_json with this shape:\n' +
  '{"people":[{"name":"","role":"","age":"","brief":"","voice":"","place":""}]}\n' +
  '- Pick the people who would really be there: first those this world is known for, then those the main cast would need, work or study with, live beside, or have to get past. About half are people the player would be among every day: the same year, the same street, the same shift. And somebody from the player\'s home or life before this, if there is any and nobody has them yet, even when it takes a letter to reach them. Different places, ages and tempers.\n' +
  '- name: what people call them. No name close to one already in use.\n' +
  '- role: what they are here, in a few words ("barman at the Long Room").\n' +
  '- age: a number or a plain word ("13", "sixties"). Always.\n' +
  '- brief: under 35 words. What you notice first, how they are with people, and something going on in their own life.\n' +
  '- voice: how they talk, under 10 words.\n' +
  '- place: where they are usually found, by its exact name from Places. Empty for somebody who gets around.';

/** How many, when the author did not say. The world decides, not a number in the code. */
function howMany(present: number, note: string, include: number, size: BackgroundCall['size'], replaced: number): string {
  if (replaced > 0) {
    return `${note ? `The author asks this of the new draft: "${note}". ` : ''}Write ${Math.min(MOST_AT_ONCE, Math.max(4, replaced))}${present > 0 ? ', unlike the ones already there' : ''}.`;
  }
  if (note) return `The author asks for: "${note}". Write the people that asks for, ${MOST_AT_ONCE} at most.`;
  if (present > 0) return 'Write 4 more, unlike the ones already there.';
  const rest = size === 'small'
    ? `Write ${Math.max(4, include)}: the faces around a story between a few people.`
    : size === 'big'
      ? `Write 14 to ${MOST_AT_ONCE}, so that this world is full wherever its main cast goes.`
      : `Write as many as this world would have around its main cast: about 4 for a story between a few people, up to 14 for a school, a town or a court.`;
  return include > 0 ? `${rest} Those the author named come first.` : rest;
}

export function backgroundPrompt(input: {
  world: World; premise: string; cast: Character[]; places: Location[]; note?: string; include?: string[]; size?: BackgroundCall['size'];
  /** Those a fresh take puts others in place of. */
  replaced?: WalkOn[];
}): string {
  const { world, cast, places, include = [], replaced = [] } = input;
  const there = (world.walkOns ?? []).filter((w) => w.name.trim() && !replaced.includes(w));
  const line = (name: string, about: string) => `- ${name.trim()}${about.trim() ? `: ${about.trim()}` : ''}`;
  return [
    `World: ${world.title}${world.line.trim() ? ` — ${world.line.trim()}` : ''}`,
    `World bible:\n${worldWithLore(world, 'character', 3000, input.note ?? '', 1500) || '(none)'}`,
    `Where the story opens:\n${input.premise.trim() || '(not written)'}`,
    `Main cast:\n${cast.filter((c) => c.name.trim()).map((c) => line(c.name, (c.isPlayer
      ? [`the player${c.role.trim() ? `, ${c.role.trim()}` : ''}.`, clip(c.summary, 200), clip(c.backstory, 300)] : [c.role.trim()]
    ).filter(Boolean).join(' '))).join('\n') || '(none)'}`,
    `Places:\n${places.filter((p) => p.name.trim()).map((p) => line(p.name, clip(p.summary, 140))).join('\n') || '(none)'}`,
    there.length > 0 ? `Background people already there:\n${there.map((w) => `- ${walkOnTag(w)}`).join('\n')}` : '',
    include.length > 0 ? `The author's notes name these people, so each of them is in it, as the notes have them:\n${include.map((p) => `- ${p}`).join('\n')}` : '',
    howMany(there.length, (input.note ?? '').trim().slice(0, 600), include.length, input.size, replaced.length)
  ].filter(Boolean).join('\n\n');
}

/** Write background people into the world and save them. Gives back the ones added. */
export async function draftBackground(worldId: string, call: BackgroundCall = {}): Promise<WalkOn[]> {
  const world = await db.worlds.get(worldId);
  if (!world) throw new Error('World not found.');
  const [season, cast, places, chapters] = await Promise.all([
    world.activeSeasonId ? db.seasons.get(world.activeSeasonId) : undefined,
    db.characters.where('worldId').equals(worldId).toArray(),
    db.locations.where('worldId').equals(worldId).toArray(),
    db.episodes.where('worldId').equals(worldId).toArray()
  ]);
  const met = new Set(chapters.flatMap((e) => (e.guests ?? []).map((g) => g.id)));
  const makesWay = (w: WalkOn) => !!call.anew && untouchedWalkOn(w) && !met.has(w.id);
  const raw = await utilityCall<Record<string, unknown>>({
    world,
    system: `${SYSTEM}\n\n${creationBrief(world)}`,
    user: backgroundPrompt({ world, premise: season?.premise ?? '', cast, places, note: call.note, include: call.include, size: call.size, replaced: (world.walkOns ?? []).filter(makesWay) }),
    maxTokens: 3400,
    signal: call.signal,
    timeoutMs: TIMEOUT_MS,
    create: 'write'
  });
  const rows = rowList<WalkOnDraft>(raw.people ?? raw, 'brief').slice(0, MOST_AT_ONCE);
  let added: WalkOn[] = [];
  await changeWalkOns(worldId, (all) => {
    const list = all.filter((w) => !makesWay(w));
    added = walkOnsFrom(rows, {
      taken: [...cast, ...list], by: 'ai', now: Date.now(),
      placeId: (name) => (name ? samePlace(name, places, { people: cast })?.id : undefined)
    });
    return added.length > 0 ? withinCap([...list, ...added]) : null;
  });
  if (added.length === 0) throw new AIError('Nobody new came back. Try again, or say who you have in mind.');
  return added;
}
