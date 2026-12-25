import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { addedMessage, ExportWorldDialog, useOpenFile } from '../components/SavedFiles';
import { db, deleteWorld } from '../db';
import { formatUserError } from '../errors';
import { seedStarterWorld } from '../data/seed';
import { useApp } from '../store/app';
import type { World } from '../types';
import { stillBeingMade } from '../worldCreation';
import { ErrorNote } from '../ui/bits';
import { Button, confirmDialog, EmptyState, Menu, PageHeader, PlusIcon, toast } from '../ui/kit';
import { SiteNotice } from '../ui/SiteNotice';
import { Cover, deriveLook, lookOf } from '../ui/worldLook';

/** A cover for the empty shelf: what a world will look like. */
const SAMPLE_LOOK = deriveLook({
  id: 'sample', hue: 205, title: 'Saltmere', line: 'A fog harbour where every debt is written down.',
  bible: 'A harbour town of ledgers and guilds, the tide, and a public market.', storyStance: 'longform'
});

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

export function Library() {
  const openWorld = useApp((s) => s.openWorld);
  const resumeCreation = useApp((s) => s.resumeCreation);
  const go = useApp((s) => s.go);
  const [error, setError] = useState('');
  const [seeding, setSeeding] = useState(false);

  const worlds = useLiveQuery(() => db.worlds.orderBy('updatedAt').reverse().toArray(), []);
  const stats = useLiveQuery(async () => {
    const out: Record<string, { episodes: number; cast: number }> = {};
    for (const w of await db.worlds.toArray()) {
      const [episodes, cast] = await Promise.all([
        db.episodes.where('worldId').equals(w.id).count(),
        db.characters.where('worldId').equals(w.id).count()
      ]);
      out[w.id] = { episodes, cast };
    }
    return out;
  }, []);

  const open = async (w: World) => {
    if (await stillBeingMade(w)) resumeCreation(w.id);
    else openWorld(w.id);
  };

  const onSeed = async () => {
    setSeeding(true);
    try {
      openWorld(await seedStarterWorld());
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setSeeding(false);
    }
  };

  const [exporting, setExporting] = useState<World | null>(null);
  const file = useOpenFile({
    onError: setError,
    onDone: ({ worlds: ids, pictures }) => {
      if (pictures) toast(addedMessage(pictures));
      else if (ids.length === 1) openWorld(ids[0]);
      else toast(`Imported ${plural(ids.length, 'world')}.`);
    }
  });

  const runDelete = async (w: World) => {
    const ok = await confirmDialog({
      title: `Delete ${w.title}?`,
      body: 'Its people, places, and every chapter go with it. This cannot be undone.',
      confirmLabel: 'Delete world',
      tone: 'danger',
      requireText: w.title.trim() || undefined
    });
    if (!ok) return;
    try {
      await deleteWorld(w.id);
      toast(`Deleted ${w.title}.`);
    } catch (e) {
      setError(formatUserError(e));
    }
  };

  const empty = worlds && worlds.length === 0;

  return (
    <div className="fade-in w-full max-w-6xl mx-auto px-4 sm:px-8 lg:px-12 pt-8 sm:pt-12 pb-16 library-safe">
      <PageHeader
        title="Your worlds"
        description={empty ? undefined : 'Every world you make, as its own book.'}
        actions={
          <>
            <Button loading={file.busy} onClick={file.pick}>Import</Button>
            <Button variant="primary" icon={<PlusIcon size={16} />} onClick={() => go('onboard')}>Begin a world</Button>
          </>
        }
      />
      {file.parts}

      <div className="mb-6 empty:hidden"><SiteNotice /></div>
      {error && <div className="mb-6"><ErrorNote error={error} onDismiss={() => setError('')} /></div>}

      {empty && (
        <EmptyState
          className="mt-4"
          art={<div className="w-40 mb-2 -rotate-3"><Cover look={SAMPLE_LOOK} title="Saltmere" line="A fog harbour where every debt is written down." /></div>}
          title="Your shelf is empty"
          body="A world is a place, the people in it, and a story that remembers what happened. Make your own, or open Saltmere, a finished world to explore. Everything in it can be changed."
          action={
            <div className="flex flex-wrap justify-center gap-3">
              <Button variant="primary" onClick={() => go('onboard')}>Begin a world</Button>
              <Button loading={seeding} onClick={() => void onSeed()}>{seeding ? 'Opening Saltmere' : 'Open Saltmere'}</Button>
            </div>
          }
        />
      )}

      {worlds && worlds.length > 0 && (
        <ul className="list-none m-0 p-0 grid gap-x-6 gap-y-10 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4">
          {worlds.map((w) => {
            const st = stats?.[w.id];
            return (
              <li key={w.id} className="flex flex-col gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => void open(w)}
                  aria-label={`Open ${w.title}`}
                  className="shelf-book block w-full p-0 border-0 bg-transparent cursor-pointer text-left disabled:cursor-default"
                >
                  <Cover look={lookOf(w)} title={w.title} line={w.line} />
                </button>
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="flex flex-col min-w-0">
                    <span className="text-sm font-medium text-fg truncate">{w.title}</span>
                    <span className="text-xs text-fg-muted truncate">
                      {w.creation ? 'Not finished yet' : st
                        ? [plural(st.episodes, 'chapter'), st.cast > 1 ? plural(st.cast - 1, 'person', 'people') : ''].filter(Boolean).join(' · ')
                        : ' '}
                    </span>
                  </div>
                  <Menu
                    label={`More for ${w.title}`}
                    items={[
                      { label: 'Open', onSelect: () => void open(w) },
                      { label: 'Export', onSelect: () => setExporting(w) },
                      { label: 'Delete', danger: true, separated: true, onSelect: () => void runDelete(w) }
                    ]}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <ExportWorldDialog world={exporting} onClose={() => setExporting(null)} onError={setError} />
    </div>
  );
}
