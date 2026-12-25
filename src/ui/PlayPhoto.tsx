import { useState } from 'react';
import { formatUserError } from '../errors';
import type { PlayScene } from '../play/scene';
import { changePictures, deletePicture } from '../store/chapterPictures';
import { shrinkImage } from './image';
import { toast } from './kit';

/** The long side of a photo: sharp across a page, and small enough to keep many. */
const PHOTO_MAX_PX = 1400;

/** Photos of the scene, kept in the chapter after the passage they were taken at. */
export function usePhotos(scene: PlayScene | null, episodeId: string) {
  const [taken, setTaken] = useState(0);
  const take = async (shows: string, afterTurnId: string | undefined) => {
    let url = '';
    try {
      const picture = await scene?.photo();
      if (!picture) throw new Error('The photo didn’t come out. Try again.');
      setTaken((n) => n + 1);
      url = URL.createObjectURL(picture);
      const { dataUrl, w, h } = await shrinkImage(url, PHOTO_MAX_PX);
      const id = crypto.randomUUID();
      const photo = { id, prompt: shows, dataUrl, createdAt: Date.now(), photo: { w, h }, ...(afterTurnId ? { afterTurnId } : {}) };
      await changePictures(episodeId, (list) => [...list, photo]);
      toast('Photo kept in the chapter.', { action: { label: 'Undo', onClick: () => void deletePicture(episodeId, id) } });
    } catch (e) {
      toast(formatUserError(e), { tone: 'danger' });
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  return { take, flash: taken > 0 && <div key={taken} className="play-flash" aria-hidden /> };
}
