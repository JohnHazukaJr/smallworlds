import { fleshOutWorldEverything, notesWithAnswers, planWorld, type FleshOutEverythingResult, type WorldPlan } from './ai/engine';
import { isAutoLogline, isSectionedBible } from './ai/worldBible';
import { planToBuild, withBrought, YOU, type WorldCreation } from './castDraft';
import { db } from './db';
import { withCharacterMarks } from './provenance';
import type { Character, Location, World } from './types';
import { withoutShapeTag } from './worldOps';

/** Save where the making of a world stands. */
export async function saveCreation(worldId: string, creation: WorldCreation | undefined): Promise<void> {
  await db.worlds.update(worldId, { creation, updatedAt: Date.now() });
}

/**
 * The first cards: you, the people, the places, and how the story feels, planned from the
 * author's idea and their answers. Saved on the world; nothing else is written yet.
 */
export async function startCast(world: World, answers = '', signal?: AbortSignal): Promise<{ plan: WorldPlan }> {
  const bible = notesWithAnswers(world.bible, answers);
  // A line the app cut from the idea is not the author's: a real one is written with the world.
  const line = isAutoLogline(world.line, world.bible) ? '' : world.line;
  if (bible !== world.bible) await db.worlds.update(world.id, { bible, line, updatedAt: Date.now() });
  // Whoever and whatever came along from another world is there already: the rest is planned around them.
  const { people, places } = await whatIsThere(world.id);
  const you = people.find((c) => c.isPlayer);
  const characters = people.filter((c) => !c.isPlayer || c.name !== YOU).map((c) => {
    const tie = c.relationships.find((r) => r.targetId === you?.id);
    return { ...c, ...(tie ? { toYou: [tie.kind, tie.note].filter(Boolean).join(', ') } : {}) };
  });
  const planned = await planWorld({ ...world, bible, line }, '', 'fit', { characters, locations: places }, { signal });
  const plan = withBrought(planned, people, places);
  await saveCreation(world.id, { step: 'cast', plan });
  return { plan };
}

async function whatIsThere(worldId: string): Promise<{ people: Character[]; places: Location[] }> {
  const [people, places] = await Promise.all([
    db.characters.where('worldId').equals(worldId).toArray(),
    db.locations.where('worldId').equals(worldId).toArray()
  ]);
  return { people, places };
}

/** Someone came along from another world, or was taken out again, while the cards are looked over. */
export async function refreshCards(worldId: string): Promise<void> {
  const [world, { people, places }] = await Promise.all([db.worlds.get(worldId), whatIsThere(worldId)]);
  const creation = world?.creation;
  if (creation?.step === 'cast' && creation.plan) await saveCreation(worldId, { ...creation, plan: withBrought(creation.plan, people, places) });
}

/**
 * Write the whole world around the approved cards. Pressing again after a stop writes only what
 * is missing. The cards are kept until everything they name exists.
 */
export async function buildFromCast(
  worldId: string,
  plan: WorldPlan,
  opts: { signal?: AbortSignal; onProgress?: (label: string) => void } = {}
): Promise<FleshOutEverythingResult> {
  const now = Date.now();
  const world = await db.worlds.get(worldId);
  if (!world) throw new Error('World not found.');
  const stance = plan.feel ?? world.storyStance ?? 'longform';
  await db.worlds.update(worldId, { storyStance: stance, ai: withoutShapeTag(world.ai), updatedAt: now });
  const player = (await db.characters.where('worldId').equals(worldId).toArray()).find((c) => c.isPlayer);
  if (player && plan.you && !player.summary.trim()) {
    const { name, age, role, description } = plan.you;
    await db.characters.update(player.id, {
      ...withCharacterMarks(player, { name: name.trim() || player.name.trim() || YOU, age: age || player.age, role: role || player.role, summary: description }), updatedAt: now
    });
  }
  const [fresh, season, episode] = await Promise.all([
    db.worlds.get(worldId),
    world.activeSeasonId ? db.seasons.get(world.activeSeasonId) : undefined,
    db.episodes.where('worldId').equals(worldId).first()
  ]);
  if (!fresh || !season || !episode) throw new Error('World not found.');
  let done = false;
  try {
    const result = await fleshOutWorldEverything(withoutAutoLine(fresh), season, episode, { ...opts, approved: planToBuild(plan) });
    done = result.missed.length === 0;
    return result;
  } finally {
    // Once anything is written from the cards they are settled: the rest happens on the sheets.
    const [row, people] = await Promise.all([
      db.worlds.get(worldId), db.characters.where('worldId').equals(worldId).filter((c) => !c.isPlayer).count()
    ]);
    if (row && (people > 0 || isSectionedBible(row.bible))) {
      await saveCreation(worldId, { step: 'review', ...(done ? {} : { plan }) });
    }
  }
}

/** The world as a build reads it: a logline the app cut from the text is left for the AI to write. */
export const withoutAutoLine = (world: World): World => (isAutoLogline(world.line, world.bible) ? { ...world, line: '' } : world);

/** A world still being made, with nothing played in it, opens where its author left off. */
export async function stillBeingMade(world: World): Promise<boolean> {
  if (!world.creation) return false;
  return (await db.turns.where('worldId').equals(world.id).count()) === 0;
}
