import { create } from 'zustand';
import { draftPassagePicture, generateChapterPicture, madeHere } from '../ai/image';
import { configuredImageModel } from '../ai/models';
import { rememberedPortraitStyle } from '../ai/portrait';
import { db, guardStorage } from '../db';
import { AppError } from '../errors';
import { momentPassage } from '../momentPictures';
import { resolveScenePlace } from '../places';
import { closeSceneOf, closeTold, closeUpDue, whyNoCloseUp } from '../play/closeUp';
import type { Character, ChapterIllustration } from '../types';
import { characterPortraits } from '../worldOps';
import { useSettings } from './settings';

/**
 * Pictures the intimate moment a chapter is in, for Play (see src/play/closeUp.ts for when and with
 * whom). It is made and kept like any other picture in a chapter. It belongs to no screen, so going
 * elsewhere in the app doesn't stop it.
 */
export const useCloseUps = create<{ /** The chapter whose moment is being pictured. One at a time. */ making: string | null }>(() => ({ making: null }));

let running: AbortController | null = null;

/** Stop making the picture. One already sent for may still be paid for. */
export function stopCloseUp(): void {
  running?.abort();
}

/** The chapter as it is now. */
async function readChapter(worldId: string, episodeId: string) {
  const [world, episode, characters, turns, locations] = await Promise.all([
    db.worlds.get(worldId), db.episodes.get(episodeId), db.characters.where('worldId').equals(worldId).toArray(),
    db.turns.where('episodeId').equals(episodeId).sortBy('createdAt'), db.locations.where('worldId').equals(worldId).toArray()
  ]);
  if (!world || !episode) return null;
  return { world, episode, turns, scene: closeSceneOf(world, episode, characters), told: closeTold(episode, turns), place: resolveScenePlace(episode, locations) };
}

/** Whether the reply just written is to be pictured by itself. `size` is how big a turn it was planned as. */
export async function wantsCloseUp(worldId: string, episodeId: string, size: string | null): Promise<boolean> {
  if (useSettings.getState().playOptions?.closeUps === false) return false;
  const now = await readChapter(worldId, episodeId);
  return !!now && !!configuredImageModel(now.world) && closeUpDue(now.episode, now.turns, size) && whyNoCloseUp(now.scene, now.told) === null;
}

/** The same person with only the pictures this app drew: an uploaded photo may be of someone real. */
const drawnOnly = (c: Character): Character => ({ ...c, portrait: null, portraits: characterPortraits(c).filter((url) => madeHere(c, url)) });

/** Picture the moment. Throws when it can't be made, with the reason in words for the player. */
export async function makeCloseUp(worldId: string, episodeId: string, onNote?: (note: string) => void): Promise<void> {
  if (useCloseUps.getState().making) return;
  const mine = new AbortController();
  running = mine;
  useCloseUps.setState({ making: episodeId });
  try {
    const now = await readChapter(worldId, episodeId);
    const passage = now && momentPassage(now.turns);
    const last = now?.turns.at(-1);
    if (!now || !passage || !last) return;
    const { world, episode, scene, place } = now;
    const check = (told: string) => {
      const why = whyNoCloseUp(scene, told);
      if (why) throw new AppError({ code: 'unknown', userMessage: why });
    };
    check(now.told);
    const prompt = (await draftPassagePicture({
      world, passage, names: [...scene.people, ...scene.guests].map((p) => p.name), place: place?.name || episode.location, signal: mine.signal
    })).trim();
    if (!prompt) return;
    // What it will show counts as much as what was told.
    check(`${now.told}\n\n${prompt}`);
    const dataUrl = await generateChapterPicture({
      world, characters: scene.people.map(drawnOnly), castIds: episode.castIds, guests: [...scene.guests], userPrompt: prompt,
      style: rememberedPortraitStyle(), place: place ?? null, shape: window.innerWidth > window.innerHeight * 1.2 ? 'landscape' : 'square',
      signal: mine.signal, onNote
    });
    if (mine.signal.aborted) return;
    const picture: ChapterIllustration = { id: crypto.randomUUID(), prompt, dataUrl, createdAt: Date.now(), afterTurnId: last.id, closeUp: true };
    await changePictures(episodeId, (list) => [...list, picture]);
  } catch (e) {
    if (!mine.signal.aborted) throw e;
  } finally {
    running = null;
    useCloseUps.setState({ making: null });
  }
}

/** Delete one picture from a chapter. */
export async function deleteCloseUp(episodeId: string, pictureId: string): Promise<void> {
  await changePictures(episodeId, (list) => list.filter((p) => p.id !== pictureId));
}

/** Read again first: the chapter may have changed in the meantime. */
async function changePictures(episodeId: string, change: (list: ChapterIllustration[]) => ChapterIllustration[]): Promise<void> {
  await guardStorage(() => db.transaction('rw', db.episodes, async () => {
    const episode = await db.episodes.get(episodeId);
    if (episode) await db.episodes.update(episodeId, { illustrations: change(episode.illustrations ?? []), updatedAt: Date.now() });
  }));
}
