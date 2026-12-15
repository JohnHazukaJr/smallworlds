import { useLiveQuery } from 'dexie-react-hooks';
import { useRef, useState } from 'react';
import { PassphraseDialog } from '../components/PassphraseDialog';
import {
  db, deleteWorld, encryptExport, exportWorld, importAnyFile, importConflictTitles, isEncryptedExport,
  type EncryptedExport
} from '../db';
import { replaceImportMessage } from '../importFile';
import { compactWorldToVolume } from '../ai/compactWorld';
import { formatUserError } from '../errors';
import { IMPORT_TOO_LARGE, importTooLarge } from '../security/importLimit';
import { decryptDeviceExport } from '../sync/serialize';
import { seedStarterWorld } from '../data/seed';
import { useApp } from '../store/app';
import type { World } from '../types';
import { ErrorNote } from '../ui/bits';
import { Button, confirmDialog, EmptyState, Menu, PageHeader, PlusIcon, toast } from '../ui/kit';
import { Cover, deriveLook, lookOf } from '../ui/worldLook';
import { downloadJson as download, fileSlug as slug } from '../ui/download';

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
  const go = useApp((s) => s.go);
  const [error, setError] = useState('');
  const [seeding, setSeeding] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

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

  // Passphrase dialogs and the condensed copy in progress.
  const [pendingExport, setPendingExport] = useState<{ worldId: string; title: string } | null>(null);
  const [pendingImport, setPendingImport] = useState<EncryptedExport | null>(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const [compactingId, setCompactingId] = useState<string | null>(null);
  const [compactProgress, setCompactProgress] = useState('');

  const finishImport = async (data: unknown) => {
    const message = replaceImportMessage(await importConflictTitles(data));
    if (message && !(await confirmDialog({ title: 'Replace the world you have?', body: message, confirmLabel: 'Replace it', tone: 'danger' }))) return;
    const ids = await importAnyFile(data);
    if (ids.length === 1) openWorld(ids[0]);
    else toast(`Imported ${plural(ids.length, 'world')}.`);
  };

  const onImportFile = async (file: File) => {
    try {
      if (importTooLarge(file)) {
        setError(IMPORT_TOO_LARGE);
        return;
      }
      const data = JSON.parse(await file.text());
      if (isEncryptedExport(data)) {
        setPendingImport(data); // ask for the passphrase first
        return;
      }
      await finishImport(data);
    } catch (e) {
      setError(`That file could not be imported. ${formatUserError(e)}`);
    }
  };

  const runExport = async (worldId: string, title: string, passphrase: string) => {
    const data = await exportWorld(worldId, { withClips: true });
    if (passphrase) download(await encryptExport(data, passphrase), `${slug(title)}.smallworlds.enc.json`);
    else download(data, `${slug(title)}.smallworlds.json`);
  };

  const runCompact = async (w: World) => {
    if (compactingId) return;
    const ok = await confirmDialog({
      title: `Make a condensed copy of ${w.title}?`,
      body: 'The original stays on your shelf. The copy starts again at chapter one, with its notes, people, and places rewritten from everything that has happened. It takes a few minutes.',
      confirmLabel: 'Make the copy'
    });
    if (!ok) return;
    setCompactingId(w.id);
    setCompactProgress('Starting…');
    setError('');
    try {
      openWorld(await compactWorldToVolume(w.id, { onProgress: setCompactProgress }));
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setCompactingId(null);
      setCompactProgress('');
    }
  };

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
            <Button onClick={() => fileRef.current?.click()}>Import</Button>
            <Button variant="primary" icon={<PlusIcon size={16} />} onClick={() => go('onboard')}>Begin a world</Button>
          </>
        }
      />
      <input
        ref={fileRef} type="file" accept=".json,application/json" hidden
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void onImportFile(f); e.target.value = ''; }}
      />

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
            const busy = compactingId === w.id;
            return (
              <li key={w.id} className="flex flex-col gap-3 min-w-0">
                <button
                  type="button"
                  disabled={!!compactingId}
                  onClick={() => openWorld(w.id)}
                  aria-label={`Open ${w.title}`}
                  className="shelf-book block w-full p-0 border-0 bg-transparent cursor-pointer text-left disabled:cursor-default"
                >
                  <Cover look={lookOf(w)} title={w.title} line={w.line} />
                </button>
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="flex flex-col min-w-0">
                    <span className="text-sm font-medium text-fg truncate">{w.title}</span>
                    <span className="text-xs text-fg-muted truncate">
                      {busy
                        ? compactProgress || 'Making a condensed copy…'
                        : st
                          ? [plural(st.episodes, 'chapter'), st.cast > 1 ? plural(st.cast - 1, 'person', 'people') : ''].filter(Boolean).join(' · ')
                          : ' '}
                    </span>
                  </div>
                  <Menu
                    label={`More for ${w.title}`}
                    items={[
                      { label: 'Open', onSelect: () => openWorld(w.id) },
                      { label: 'Export', disabled: !!compactingId, onSelect: () => setPendingExport({ worldId: w.id, title: w.title }) },
                      { label: 'Make a condensed copy', disabled: !!compactingId, onSelect: () => void runCompact(w) },
                      { label: 'Delete', danger: true, separated: true, disabled: !!compactingId, onSelect: () => void runDelete(w) }
                    ]}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <PassphraseDialog
        open={pendingExport !== null}
        title={`Export ${pendingExport?.title ?? ''}`}
        description="Add a passphrase to encrypt the file, or leave it blank for a file anyone can read. While the app lock is on, story text in the file stays sealed either way."
        mode="set"
        allowEmpty
        emptyLabel="Leave blank for a readable file"
        submitLabel="Export"
        busy={dialogBusy}
        onCancel={() => setPendingExport(null)}
        onSubmit={(pass) => {
          if (!pendingExport) return;
          setDialogBusy(true);
          void runExport(pendingExport.worldId, pendingExport.title, pass)
            .catch((e) => setError(formatUserError(e)))
            .finally(() => { setDialogBusy(false); setPendingExport(null); });
        }}
      />
      <PassphraseDialog
        open={pendingImport !== null}
        title="This file is encrypted"
        description="Enter the passphrase it was exported with."
        mode="enter"
        submitLabel="Import"
        busy={dialogBusy}
        error={dialogError}
        onCancel={() => { setPendingImport(null); setDialogError(''); }}
        onSubmit={(pass) => {
          if (!pendingImport) return;
          setDialogBusy(true);
          void decryptDeviceExport(pendingImport, pass)
            .then(async (data) => {
              await finishImport(data);
              setPendingImport(null);
              setDialogError('');
            })
            .catch((e) => setDialogError(formatUserError(e)))
            .finally(() => setDialogBusy(false));
        }}
      />
    </div>
  );
}
