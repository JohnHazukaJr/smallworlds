import { useState } from 'react';
import { draftLore, writeLore } from '../ai/lore';
import { redraftLorebook } from '../ai/redraft';
import { formatUserError } from '../errors';
import { addLore, alsoFrom, editLore, LORE_NAME_MAX, LORE_NOW_MAX, LORE_TEXT_MAX, removeLore, untouchedLore, type LoreEdit } from '../lore';
import type { LoreEntry, World } from '../types';
import { ErrorNote } from '../ui/bits';
import { AIAssistButton, Button, confirmDialog, FormField, SavedText, TextInput, toast } from '../ui/kit';
import { RedraftButton } from '../ui/kit/RedraftButton';

/** How many entries show before there is a box to find one, and "Show all". */
const SHORT = 8;

/**
 * What people here know of their world, an entry each. The story reads one when it comes up, adds
 * to them as chapters close, and everything can be put right here.
 */
export function Lorebook({ world, hasAI }: { world: World; hasAI: boolean }) {
  const lore = (world.lore ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [find, setFind] = useState('');
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const attempt = async (job: () => Promise<void>) => {
    setError('');
    try {
      await job();
    } catch (e) {
      setError(formatUserError(e));
    }
  };
  const add = () => void attempt(async () => {
    const id = await addLore(world.id, name);
    if (!id) return;
    setName('');
    setFind('');
    setOpen(id);
  });
  const remove = (e: LoreEntry) => void attempt(async () => {
    if (!(await confirmDialog({ title: `Remove ${e.name}?`, body: 'The story no longer looks it up. What has been said about it stays on the page.', confirmLabel: 'Remove', tone: 'danger' }))) return;
    await removeLore(world.id, e.id);
  });

  const sought = find.trim().toLowerCase();
  const found = sought ? lore.filter((e) => [e.name, ...(e.also ?? []), e.text, e.now].join(' ').toLowerCase().includes(sought)) : lore;
  const shown = all || sought ? found : found.filter((e, i) => i < SHORT || e.id === open);

  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-sm text-fg-muted">
        {lore.length > 0
          ? 'What everyone here knows. The story looks an entry up when its name comes up, and writes new ones as chapters end.'
          : 'What everyone here knows: a school’s houses, a law, a game, an old war. The story looks an entry up when its name comes up, so there is room for a whole world.'}
      </p>
      {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
      {lore.length > SHORT && (
        <TextInput type="search" aria-label="Find an entry" placeholder="Find an entry" value={find} onChange={(e) => setFind(e.target.value)} />
      )}
      {sought && found.length === 0 && <p className="m-0 text-sm text-fg-muted">Nothing by that name.</p>}
      {shown.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {shown.map((e) => (
            <li key={e.id} className="flex flex-col gap-3">
              <button
                type="button" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)}
                className="ui-control flex flex-col gap-1 border-0 bg-transparent p-0 text-left cursor-pointer"
              >
                <span className="text-sm font-medium text-fg">{e.name}</span>
                {open !== e.id && <span className="text-sm text-fg-muted line-clamp-2">{e.now || e.text || 'Nothing written yet.'}</span>}
              </button>
              {open === e.id && (
                <Entry
                  entry={e} onEdit={(edit) => void attempt(() => editLore(world.id, e.id, edit))} onRemove={() => remove(e)}
                  onWrite={hasAI && !e.text.trim() ? (signal) => writeLore(world.id, e, signal) : undefined}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {!sought && lore.length > SHORT && (
        <Button size="sm" variant="quiet" className="self-start" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${lore.length}`}
        </Button>
      )}
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) add(); }}>
        <FormField label="Add an entry" className="flex-1 min-w-48">
          {({ id }) => <TextInput id={id} value={name} maxLength={LORE_NAME_MAX} placeholder="The Harvest Fair" onChange={(e) => setName(e.target.value)} />}
        </FormField>
        <Button type="submit" disabled={!name.trim()}>Add</Button>
      </form>
      {hasAI && (
        <div className="flex flex-col gap-3">
          <FormField label="Or have some written" help={lore.length > 0 ? 'Say what about, or leave it empty for what is missing.' : 'Say what about, or leave it empty and the world decides.'}>
            {({ id, describedBy }) => (
              <TextInput
                id={id} aria-describedby={describedBy} value={note} maxLength={600}
                placeholder="How the post works, the four houses, what happened ten years ago"
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </FormField>
          <div className="flex flex-wrap items-start gap-2">
            <AIAssistButton
              label="Write them" workingLabel="Writing them…"
              run={async (signal) => {
                const added = await draftLore(world.id, { note, signal });
                setNote('');
                toast(added.length === 1 ? `Added ${added[0].name}.` : `Added ${added.length} entries.`);
              }}
            />
            {lore.some(untouchedLore) && (
              <RedraftButton worldId={world.id} what="the entries nobody has changed" run={(opts) => redraftLorebook(world.id, opts)} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** One entry's lines. Each saves when you leave it. */
function Entry({ entry, onEdit, onRemove, onWrite }: {
  entry: LoreEntry;
  onEdit: (edit: LoreEdit) => void;
  onRemove: () => void;
  /** Have it written, while it is only a name. */
  onWrite?: (signal: AbortSignal) => Promise<void>;
}) {
  return (
    <div className="flex flex-col gap-3">
      {entry.by === 'story' && <p className="m-0 text-sm text-fg-muted">The story added this one.</p>}
      <SavedText label="Name" value={entry.name} max={LORE_NAME_MAX} required onSave={(name) => onEdit({ name })} />
      <SavedText label="Other names for it, with commas" value={(entry.also ?? []).join(', ')} max={300} onSave={(text) => onEdit({ also: alsoFrom(text) })} />
      <SavedText label="What everyone knows" value={entry.text} max={LORE_TEXT_MAX} snug onSave={(text) => onEdit({ text })} />
      {onWrite && <AIAssistButton label="Write it for me" workingLabel="Writing it…" run={onWrite} />}
      {entry.now && <SavedText label="What the story has changed about it" value={entry.now} max={LORE_NOW_MAX} snug onSave={(now) => onEdit({ now })} />}
      <Button size="sm" variant="quiet" className="self-start" onClick={onRemove}>Remove</Button>
    </div>
  );
}
