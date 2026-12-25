import { dataUrlToBlob } from '../db';
import { deletePicture } from '../store/chapterPictures';
import type { ChapterIllustration } from '../types';
import { downloadBlob, fileSlug } from './download';
import { confirmDialog, cx, Menu } from './kit';

/** Ask, and then take a picture out of its chapter. */
export async function askToDeletePicture(episodeId: string, pictureId: string): Promise<void> {
  const ok = await confirmDialog({ title: 'Delete this picture?', body: 'It goes from the chapter in every layout.', confirmLabel: 'Delete', tone: 'danger' });
  if (ok) await deletePicture(episodeId, pictureId);
}

/** A picture between the passages of a chapter. */
export function ChapterFigure({ picture, chapterId }: { picture: ChapterIllustration; chapterId: string }) {
  const { photo } = picture;
  return (
    <figure className="mx-0 mt-5 mb-6" data-chapter-picture={picture.id}>
      <img
        src={picture.dataUrl} alt={picture.prompt} width={photo?.w} height={photo?.h}
        className={cx('block w-full bg-line object-cover', photo ? 'h-auto' : 'aspect-4/3')}
      />
      <figcaption className="serif mt-2 flex items-start gap-2 text-sm text-fg-muted italic">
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
