import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { db, safeWrite } from '../db';
import { earlierSeasons, lineOf, ownTitle, toldChapters } from '../storySoFar';
import type { Episode, Season } from '../types';
import { ErrorNote } from '../ui/bits';
import { Button, SavedText } from '../ui/kit';

/** How many of the latest chapters show before "Show all". */
const LATEST = 3;

/**
 * What has happened, chapter by chapter, the latest first. It is what the writer remembers of them,
 * so it can be put right here.
 */
export function StorySoFar({ season }: { season: Season }) {
  const chapters = toldChapters(useLiveQuery(() => db.episodes.where('seasonId').equals(season.id).toArray(), [season.id]) ?? []).reverse();
  const seasons = useLiveQuery(() => db.seasons.where('worldId').equals(season.worldId).toArray(), [season.worldId]) ?? [];
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState('');
  const change = (id: string, edit: (ep: Episode) => Partial<Episode>) => void safeWrite(async () => {
    const ep = await db.episodes.get(id);
    if (ep) await db.episodes.update(id, { ...edit(ep), updatedAt: Date.now() });
  }, setError);
  const wrote = (id: string, patch: { line?: string; recap?: string }) =>
    change(id, (ep) => ({ wrap: { recap: '', beats: [], guestEffects: [], ...ep.wrap, ...patch } }));
  const long = earlierSeasons(seasons, season);

  if (chapters.length === 0) return <p className="m-0 text-sm text-fg-muted">Each chapter leaves a line here when it ends.</p>;
  return (
    <div className="flex flex-col gap-3">
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {(all ? chapters : chapters.slice(0, LATEST)).map((ep) => {
          const title = ownTitle(ep);
          return (
            <li key={ep.id} className="flex flex-col gap-3">
              <button
                type="button" aria-expanded={open === ep.id} onClick={() => setOpen(open === ep.id ? null : ep.id)}
                className="ui-control flex flex-col gap-1 border-0 bg-transparent p-0 text-left cursor-pointer"
              >
                <span className="text-sm font-medium text-fg">Chapter {ep.number}{title ? ` · ${title}` : ''}</span>
                {open !== ep.id && <span className="text-sm text-fg-muted">{lineOf(ep)}</span>}
              </button>
              {open === ep.id && (
                <div className="flex flex-col gap-3">
                  <p className="m-0 text-sm text-fg-muted">The story remembers it like this. Put right what is wrong.</p>
                  <SavedText label="Title" value={ep.title} max={80} onSave={(text) => change(ep.id, () => ({ title: text }))} />
                  <SavedText label="In a line" value={lineOf(ep)} max={240} snug required onSave={(line) => wrote(ep.id, { line })} />
                  <SavedText label="What happened" value={ep.wrap?.recap ?? ''} max={1200} snug required onSave={(recap) => wrote(ep.id, { recap })} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {chapters.length > LATEST && (
        <Button size="sm" variant="quiet" className="self-start" onClick={() => setAll(!all)}>
          {all ? 'Show the latest only' : `Show all ${chapters.length} chapters`}
        </Button>
      )}
      {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
      {long.length > 0 && <div className="flex flex-col gap-1 text-sm text-fg-muted">{long.map((line) => <span key={line}>{line}</span>)}</div>}
    </div>
  );
}
