import { useLiveQuery } from 'dexie-react-hooks';
import { useRef, useState } from 'react';
import { db, exportPictures, exportWorld, importConflictTitles } from '../db';
import { formatUserError, logAppError } from '../errors';
import { bringIn, openFile, packFile, type BroughtIn, type OpenedFile, type Saved } from '../files/savedFile';
import { replaceImportMessage } from '../importFile';
import { useVault } from '../security/vault';
import type { World } from '../types';
import { downloadBlob, fileSlug } from '../ui/download';
import { ChoiceGroup, confirmDialog } from '../ui/kit';
import { PassphraseDialog } from './PassphraseDialog';

const WHAT = [{ id: 'all', label: 'The whole world' }, { id: 'pictures', label: 'Only pictures and clips' }] as const;

/** Save a world as a file: all of it, or only the pictures and clips that sync leaves behind. */
export function ExportWorldDialog({ world, onClose, onError }: {
  world: Pick<World, 'id' | 'title'> | null;
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const [what, setWhat] = useState<typeof WHAT[number]['id']>('all');
  const [busy, setBusy] = useState(false);
  const locks = useVault((v) => v.enabled);
  const id = world?.id;
  const hasPictures = useLiveQuery(async () => !!id && (
    await db.sceneArt.where('worldId').equals(id).count() + await db.avatarClips.where('worldId').equals(id).count() > 0
  ), [id]);
  const only = hasPictures && what === 'pictures';

  const close = () => { setWhat('all'); onClose(); };
  const save = async (passphrase: string) => {
    if (!world) return;
    setBusy(true);
    try {
      const data = only ? await exportPictures(world.id) : await exportWorld(world.id, { withPictures: true, readable: !!passphrase });
      downloadBlob(await packFile(data, passphrase), `${fileSlug(world.title)}${only ? '-pictures' : ''}.smallworlds${passphrase ? '.enc' : ''}.zip`);
    } catch (e) {
      logAppError(e, 'saving a file');
      onError(formatUserError(e));
    } finally {
      setBusy(false);
      close();
    }
  };

  return (
    <PassphraseDialog
      open={!!world}
      title={`Export ${world?.title ?? ''}`}
      description={locks && !only
        ? 'Add a passphrase, and the file opens on any device with it. Without one, the story stays sealed with this device’s app lock and opens only here.'
        : 'Add a passphrase to encrypt the file, or leave it blank for a file anyone can read.'}
      mode="set"
      allowEmpty
      emptyLabel={locks && !only ? 'Leave blank to keep it sealed' : 'Leave blank for a readable file'}
      submitLabel="Export"
      busy={busy}
      onCancel={close}
      onSubmit={(passphrase) => void save(passphrase)}
    >
      {hasPictures && (
        <div className="flex flex-col gap-2">
          <ChoiceGroup label="What to export" options={[...WHAT]} value={what} onChange={setWhat} size="sm" />
          <p className="m-0 text-xs leading-relaxed text-fg-muted">
            {only
              ? 'Play’s pictures and the living avatars, for a device that has this world already. The story there stays as it is.'
              : 'The story, its people and places, and all their pictures and clips.'}
          </p>
        </div>
      )}
    </PassphraseDialog>
  );
}

/** What came of a file with only pictures, in words. */
export function addedMessage({ title, added, stayed }: NonNullable<BroughtIn['pictures']>): string {
  if (!added) return `Nothing was added to ${title}: this device has the same pictures, or newer ones.`;
  const newer = stayed ? ` ${stayed} ${stayed === 1 ? 'was' : 'were'} left out, because this device has newer ones.` : '';
  return `Added ${added} ${added === 1 ? 'picture or clip' : 'pictures and clips'} to ${title}.${newer}`;
}

/**
 * Open a file the app saved. It asks for the passphrase of one that has it, and before a world that is
 * here is replaced. `parts` belong on the page; `pick` opens the file picker.
 */
export function useOpenFile({ onDone, onError }: { onDone: (brought: BroughtIn) => void; onError: (message: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [locked, setLocked] = useState<OpenedFile | null>(null);
  const [wrong, setWrong] = useState('');
  const [busy, setBusy] = useState(false);

  /** Runs one step. Whatever goes wrong in it is said on the page. */
  const step = async (run: () => Promise<void>) => {
    setBusy(true);
    try {
      await run();
    } catch (e) {
      logAppError(e, 'opening a file');
      onError(`That file could not be opened. ${formatUserError(e)}`);
    } finally {
      setBusy(false);
    }
  };
  const bring = async (data: Saved) => {
    const titles = await importConflictTitles(data);
    const message = replaceImportMessage(titles);
    if (message && !(await confirmDialog({
      title: titles.length === 1 ? 'Replace the world you have?' : 'Replace the worlds you have?',
      body: message, confirmLabel: titles.length === 1 ? 'Replace it' : 'Replace them', tone: 'danger'
    }))) return;
    onDone(await bringIn(data));
  };
  const open = (file: File) => step(async () => {
    onError('');
    const opened = await openFile(file);
    if (opened.locked) setLocked(opened);
    else await bring(await opened.read());
  });
  const unlock = (passphrase: string) => step(async () => {
    let data: Saved;
    try {
      data = await locked!.read(passphrase);
    } catch (e) {
      setWrong(formatUserError(e));
      return;
    }
    setLocked(null);
    await bring(data);
  });

  const parts = (
    <>
      <input
        ref={input} type="file" hidden
        // A phone goes by the type a file was given on its way there, and some give none.
        accept=".zip,.json,application/zip,application/x-zip-compressed,application/json,application/octet-stream"
        onChange={(e) => { const file = e.target.files?.[0]; if (file) void open(file); e.target.value = ''; }}
      />
      <PassphraseDialog
        open={!!locked}
        title="This file is encrypted"
        description="Enter the passphrase it was saved with."
        mode="enter"
        submitLabel="Open"
        busy={busy}
        error={wrong}
        onCancel={() => { setLocked(null); setWrong(''); }}
        onSubmit={(passphrase) => { setWrong(''); void unlock(passphrase); }}
      />
    </>
  );
  return { pick: () => input.current?.click(), busy, parts };
}
