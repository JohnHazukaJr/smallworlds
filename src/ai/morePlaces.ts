/**
 * The rest of a world's map: several places in one answer, a few lines each. Afterwards they are
 * places like any other: the same sheet, the same photos, the same Redraft.
 */
import { db, guardStorage } from '../db';
import { otherNames } from '../placeNames';
import { placeWhereLine, wouldCreateLoop } from '../places';
import { placeTexts, stampDrafted } from '../provenance';
import { placeMeant, samePlace } from '../samePlace';
import type { Character, Location, World } from '../types';
import { walkOnTag } from '../walkOns';
import { clip } from '../words';
import { emptyLocation } from '../worldOps';
import { AIError } from './client';
import { creationBrief } from './creationBrief';
import { rowList, textList } from './modelShape';
import { findPerson } from './nameMatch';
import { utilityCall } from './utilityCall';
import { worldWithLore } from './worldBible';

const MOST_AT_ONCE = 12;
const TIMEOUT_MS = 120_000;
/** About how many places a big world opens with, the ones its story starts from included. */
const WHOLE_MAP = 16;

export interface PlacesCall {
  /** What the author asks for: "the shops in the village", "somewhere to hide". */
  note?: string;
  signal?: AbortSignal;
  /** The world is being made, and it is a big one: the whole map, not a few more. */
  whole?: boolean;
}

const SYSTEM =
  'You fill in the map of a story world: the places its people go to besides the ones already there. Where they eat, learn, work, shop and play, where they are not supposed to be, and where they go to be left alone. Somebody could live in this world for months, so each place has a use of its own.\n' +
  'Call return_json with this shape:\n' +
  '{"places":[{"name":"","also":[""],"inside":"","summary":"","atmosphere":"","inhabitants":"","people":[""],"hidden":""}]}\n' +
  '- The ones this world is known for come first, then the ones its people would use every week.\n' +
  '- name: what people call it. also: another name they use for it, only if they do.\n' +
  '- inside: the exact name of the place it is in, from Places or from your own answer. Empty when it stands on its own.\n' +
  '- summary: two plain sentences: what it is, what is in it, what people do there.\n' +
  '- atmosphere: one sentence: what you see, hear and smell.\n' +
  '- inhabitants: who is usually there, and when.\n' +
  '- people: whoever of the Main cast lives or works there, by exact name. Most often nobody.\n' +
  '- hidden: what somebody who went looking could find out there, one sentence. Most places have nothing: empty.';

function howMany(there: number, note: string, whole: boolean): string {
  if (note) return `The author asks for: "${note}". Write the places that asks for, ${MOST_AT_ONCE} at most.`;
  if (whole) return `Write about ${Math.max(4, WHOLE_MAP - there)}: with the ones already there, this is the whole map as the story opens. Where it is still open which of several places the player will belong to, all of them are on it.`;
  return there > 0 ? 'Write 4 more, unlike the ones already there.' : 'Write the 4 or 5 this world needs first.';
}

export function placesPrompt(input: { world: World; premise: string; cast: Character[]; places: Location[]; note?: string; whole?: boolean }): string {
  const { world, cast, places } = input;
  const note = (input.note ?? '').trim().slice(0, 600);
  const there = places.filter((p) => p.name.trim());
  return [
    `World: ${world.title}${world.line.trim() ? ` — ${world.line.trim()}` : ''}`,
    `World bible:\n${worldWithLore(world, 'place', 3500, note, 1200) || '(none)'}`,
    `Where the story opens:\n${input.premise.trim() || '(not written)'}`,
    `Main cast:\n${cast.filter((c) => c.name.trim()).map((c) => `- ${c.name.trim()}${c.role.trim() ? `: ${c.role.trim()}` : ''}`).join('\n') || '(none)'}`,
    (world.walkOns ?? []).length ? `Background people: ${(world.walkOns ?? []).slice(0, 30).map(walkOnTag).join('; ')}` : '',
    `Places already there:\n${there.map((p) => {
      const where = placeWhereLine(p, places);
      return `- ${p.name.trim()}${where ? ` (in ${where})` : ''}${p.summary.trim() ? `: ${clip(p.summary, 140)}` : ''}`;
    }).join('\n') || '(none)'}`,
    howMany(there.length, note, !!input.whole)
  ].filter(Boolean).join('\n\n');
}

const text = (v: unknown, max: number) => clip(typeof v === 'string' ? v : '', max);

/** What the AI sent as places the world can keep: named, new here, and each inside a place that exists. */
export function placesFrom(raw: unknown, world: Pick<World, 'id'>, cast: Character[], places: Location[]): Location[] {
  const rows = rowList<Record<string, unknown>>((raw as { places?: unknown } | null)?.places ?? raw, 'summary').slice(0, MOST_AT_ONCE);
  const made: Array<{ place: Location; inside: string }> = [];
  for (const row of rows) {
    const name = text(row.name, 80);
    const inside = text(row.inside, 80);
    const summary = text(row.summary, 600);
    if (!name || !summary) continue;
    if (samePlace(name, [...places, ...made.map((m) => m.place)], { people: cast, inside })) continue;
    const aliases = otherNames(textList(row.also), name, [...places, ...made.map((m) => m.place)].map((p) => p.name));
    const residents = textList(row.people).flatMap((who) => findPerson(cast, who)?.id ?? []);
    const place = emptyLocation(world.id, {
      name, summary, atmosphere: text(row.atmosphere, 400), inhabitants: text(row.inhabitants, 300), hidden: text(row.hidden, 400),
      ...(aliases.length > 0 ? { aliases } : {}), ...(residents.length > 0 ? { residentIds: [...new Set(residents)] } : {})
    });
    place.createdAt += made.length;
    place.aiDraft = stampDrafted(undefined, placeTexts(place));
    made.push({ place, inside });
  }
  const all = [...places, ...made.map((m) => m.place)];
  for (const { place, inside } of made) {
    const home = inside ? placeMeant(inside, all.filter((p) => p.id !== place.id), { people: cast }) : undefined;
    if (home && !wouldCreateLoop(place.id, home.id, all)) place.parentId = home.id;
  }
  return made.map((m) => m.place);
}

/** Write more places into the world and save them. Gives back the ones added. */
export async function draftPlaces(worldId: string, call: PlacesCall = {}): Promise<Location[]> {
  const world = await db.worlds.get(worldId);
  if (!world) throw new Error('World not found.');
  const inWorld = () => Promise.all([
    db.characters.where('worldId').equals(worldId).toArray(),
    db.locations.where('worldId').equals(worldId).toArray()
  ]);
  const [season, [cast, places]] = await Promise.all([world.activeSeasonId ? db.seasons.get(world.activeSeasonId) : undefined, inWorld()]);
  const raw = await utilityCall<unknown>({
    world,
    system: `${SYSTEM}\n\n${creationBrief(world)}`,
    user: placesPrompt({ world, premise: season?.premise ?? '', cast, places, note: call.note, whole: call.whole }),
    maxTokens: 3400,
    signal: call.signal,
    timeoutMs: TIMEOUT_MS,
    create: 'write'
  });
  // Read again: the story may have found a place of its own meanwhile, or the world may be gone.
  const added = (await db.worlds.get(worldId)) ? placesFrom(raw, world, ...(await inWorld())) : [];
  if (added.length === 0) throw new AIError('No new place came back. Try again, or say what you have in mind.');
  await guardStorage(() => db.locations.bulkAdd(added));
  return added;
}
