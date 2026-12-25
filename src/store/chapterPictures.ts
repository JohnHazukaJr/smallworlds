import { db, guardStorage } from '../db';
import type { ChapterIllustration } from '../types';

/** Change the pictures a chapter has. It is read again first: it may have changed in the meantime. */
export async function changePictures(episodeId: string, change: (list: ChapterIllustration[]) => ChapterIllustration[]): Promise<void> {
  await guardStorage(() => db.transaction('rw', db.episodes, async () => {
    const episode = await db.episodes.get(episodeId);
    if (episode) await db.episodes.update(episodeId, { illustrations: change(episode.illustrations ?? []), updatedAt: Date.now() });
  }));
}

export async function deletePicture(episodeId: string, pictureId: string): Promise<void> {
  await changePictures(episodeId, (list) => list.filter((p) => p.id !== pictureId));
}
