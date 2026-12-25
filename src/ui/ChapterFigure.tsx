import { dataUrlToBlob } from '../db';
import { deletePicture } from '../store/chapterPictures';
import type { ChapterIllustration } from '../types';
import { downloadBlob, fileSlug } from './download';
import { confirmDialog, Menu } from './kit';

/** Ask, and then take a picture out of its chapter. */
export async function askToDeletePicture(episodeId: string, pictureId: string): Promise<void> {
  const ok = await confirmDialog({ title: 'Delete this picture?', body: 'It goes from the chapter in every layout.', confirmLabel: 'Delete', tone: 'danger' });
  if (ok) await deletePicture(episodeId, pictureId);
}

/** A picture between the passages of a chapter. */
export function ChapterFigure({ picture, chapterId }: { picture: ChapterIllustration; chapterId: string }) {
  const { photo } = picture;
  return (
    <figure style={{ margin: '1.2em 0 1.4em' }} data-chapter-picture={picture.id}>
      <div style={{ width: '100%', aspectRatio: photo ? `${photo.w} / ${photo.h}` : '4 / 3', overflow: 'hidden', background: 'var(--rule)' }}>
        <img
          src={picture.dataUrl}
          alt={picture.prompt}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      </div>
      <figcaption className="serif flex items-start gap-2" style={{
        fontSize: 'var(--text-sm)', fontStyle: 'italic', color: 'var(--ink-muted)', marginTop: 8
      }}>
        <span className="min-w-0 flex-1">{picture.prompt}</span>
        <Menu
          label="Picture" className="shrink-0"
          items={[
            { label: 'Save to this device', onSelect: () => downloadBlob(dataUrlToBlob(picture.dataUrl), `${fileSlug(picture.prompt.slice(0, 40))}.jpg`) },
            { label: 'Delete…', danger: true, onSelect: () => void askToDeletePicture(chapterId, picture.id) }
          ]}
        />
      </figcaption>
    </figure>
  );
}
