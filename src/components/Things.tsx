import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { redraftThings } from '../ai/redraft';
import { draftThings } from '../ai/things';
import { db, safeWrite } from '../db';
import { addThing, changeThing, everyThing, keepsThings, keepThings, THINGS_CAP } from '../things';
import type { Character, InventoryItem, Location, World } from '../types';
import { ErrorNote } from '../ui/bits';
import { AIAssistButton, Button, FormField, SavedText, Select, TextInput, toast } from '../ui/kit';
import { RedraftButton } from '../ui/kit/RedraftButton';

type Row = ReturnType<typeof everyThing>[number];

/** "the brass key", but "Ada's wand". */
const called = (name: string) => (/^\p{Lu}|['’]s\s/u.test(name) ? name : `the ${name}`);

/**
 * The things that matter and where they are. In the Journal, all of them; on a card, only what that
 * person or place has. The story moves them as it goes, and all of it is the author's to change.
 */
export function Things({ world, only, hasAI, onUse }: {
  world: World;
  /** Only what this person or place has. */
  only?: string;
  hasAI: boolean;
  /** Put a move into the box where the player writes. */
  onUse?: (text: string) => void;
}) {
  const people = useLiveQuery(() => db.characters.where('worldId').equals(world.id).toArray(), [world.id]);
  const places = useLiveQuery(() => db.locations.where('worldId').equals(world.id).toArray(), [world.id]);
  const [open, setOpen] = useState<string | null>(null);
  const [unmet, setUnmet] = useState(false);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  if (!people || !places) return null;

  const player = people.find((c) => c.isPlayer);
  const holder = only ?? player?.id ?? places[0]?.id;
  const rows = everyThing(people, places).filter((r) => !only || r.holderId === only);
  const mine = rows.filter((r) => r.holderId === (only ?? player?.id));
  const others = only ? [] : rows.filter((r) => r.holderId !== player?.id);
  const known = others.filter((r) => r.item.by !== 'ai');
  const hidden = others.filter((r) => r.item.by === 'ai');
  const on = keepsThings(world, people, places);
  const save = (job: () => Promise<unknown>) => void safeWrite(job, setError);

  const list = (title: string, items: Row[]) => items.length > 0 && (
    <div className="flex flex-col gap-2">
      {title && <span className="text-sm font-medium text-fg">{title}</span>}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {items.map((r) => (
          <ThingRow
            key={r.item.id} row={r} people={people} places={places} player={player} bare={!!only} open={open === r.item.id}
            onOpen={() => setOpen(open === r.item.id ? null : r.item.id)}
            onEdit={(edit, to) => save(() => changeThing(world.id, r.item.id, edit, to))}
            onUse={onUse && r.holderId === player?.id ? () => onUse(`I take out ${called(r.item.name)}.`) : undefined}
          />
        ))}
      </ul>
    </div>
  );

  const ask = hasAI && !only && (asking ? (
    <div className="flex flex-col gap-3">
      <FormField label="Anything in particular?" help="Leave it empty and the world decides.">
        {({ id, describedBy }) => (
          <TextInput id={id} aria-describedby={describedBy} value={note} maxLength={400} placeholder="Everyone’s wand, something hidden in the tower" onChange={(e) => setNote(e.target.value)} />
        )}
      </FormField>
      <AIAssistButton
        label="Write them" workingLabel="Writing them…"
        run={async (signal) => {
          const added = await draftThings(world.id, { note, signal });
          setNote('');
          setAsking(false);
          toast(added.length === 1 ? `Added ${called(added[0].name)}.` : `Added ${added.length} things.`);
        }}
      />
    </div>
  ) : <Button size="sm" onClick={() => setAsking(true)}>Write some for me…</Button>);

  if (!on && !only) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="m-0 text-sm text-fg-muted">A key, a letter, a keepsake: the story can keep track of who has what, and where it was left.</p>
        <div className="flex w-full flex-wrap gap-2">
          {!asking && <Button size="sm" onClick={() => save(() => keepThings(world.id, true))}>Keep track of things</Button>}
          {ask}
        </div>
        {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {rows.length === 0 && !only && <p className="m-0 text-sm text-fg-muted">Nothing yet. What you pick up, are given or leave somewhere shows up here.</p>}
      {list(only ? '' : 'You carry', mine)}
      {list('Elsewhere', known)}
      {hidden.length > 0 && (unmet
        ? list('Not in the story yet', hidden)
        : <Button size="sm" className="self-start" onClick={() => setUnmet(true)}>Show {hidden.length} you have not come across (may spoil)</Button>)}
      {holder && mine.length < THINGS_CAP && (
        <AddThing onAdd={(name) => save(async () => {
          const added = await addThing(world.id, holder, name);
          if (added) setOpen(added.id);
        })} />
      )}
      {!only && (
        <div className="flex flex-wrap items-center gap-2">
          {ask}
          {hasAI && !asking && hidden.length > 0 && (
            <RedraftButton worldId={world.id} what="the things nobody has come across" run={(opts) => redraftThings(world.id, opts)} />
          )}
          {!asking && <Button size="sm" variant="quiet" onClick={() => save(() => keepThings(world.id, false))}>Stop keeping track</Button>}
        </div>
      )}
      {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
    </div>
  );
}

function ThingRow({ row, people, places, player, bare, open, onOpen, onEdit, onUse }: {
  row: Row; people: Character[]; places: Location[]; player: Character | undefined; open: boolean;
  /** On the card of whoever or wherever has it: that goes without saying. */
  bare: boolean;
  onOpen: () => void;
  onEdit: (edit: Partial<InventoryItem> | null, to?: string) => void;
  onUse?: () => void;
}) {
  const { item } = row;
  const whose = bare || row.holderId === player?.id ? '' : row.with ?? row.at;
  const where = [whose, item.spot].filter(Boolean).join(', ');
  return (
    <li className="flex flex-col gap-3">
      <button
        type="button" aria-expanded={open} onClick={onOpen}
        className="ui-control flex flex-col gap-1 border-0 bg-transparent p-0 text-left cursor-pointer"
      >
        <span className="text-sm text-fg">{item.name}{item.qty > 1 ? ` ×${item.qty}` : ''}{where ? <span className="text-fg-faint"> · {where}</span> : null}</span>
        {!open && item.note && <span className="text-sm text-fg-muted">{item.note}</span>}
      </button>
      {open && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-3">
            <SavedText className="flex-1 min-w-40" label="Name" value={item.name} max={60} required onSave={(name) => onEdit({ name })} />
            <SavedText className="w-24" label="How many" value={String(item.qty)} max={2} required onSave={(n) => onEdit({ qty: Math.max(1, Math.round(Number(n)) || 1) })} />
          </div>
          <SavedText label="What it is" value={item.note ?? ''} max={160} snug onSave={(note) => onEdit({ note })} />
          <FormField label="Where it is now">
            {({ id }) => (
              <Select id={id} value={row.holderId} onChange={(e) => onEdit({}, e.target.value)}>
                <optgroup label="With">
                  {[...people].sort((a, b) => Number(!!b.isPlayer) - Number(!!a.isPlayer)).map((c) => (
                    <option key={c.id} value={c.id}>{c.isPlayer ? 'You' : c.name.trim() || 'Unnamed'}</option>
                  ))}
                </optgroup>
                <optgroup label="At">
                  {places.map((p) => <option key={p.id} value={p.id}>{p.name.trim() || 'Unnamed place'}</option>)}
                </optgroup>
              </Select>
            )}
          </FormField>
          {row.at && <SavedText label="Where exactly" value={item.spot ?? ''} max={60} onSave={(spot) => onEdit({ spot })} />}
          <div className="flex flex-wrap gap-2">
            {onUse && <Button size="sm" onClick={onUse}>Take it out</Button>}
            <Button size="sm" variant="quiet" onClick={() => onEdit(null)}>Remove</Button>
          </div>
        </div>
      )}
    </li>
  );
}

function AddThing({ onAdd }: { onAdd: (name: string) => void }) {
  const [name, setName] = useState('');
  return (
    <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onAdd(name.trim()); setName(''); }}>
      <TextInput className="flex-1" aria-label="A thing that matters" value={name} maxLength={60} placeholder="A silver key" onChange={(e) => setName(e.target.value)} />
      <Button type="submit" size="sm" disabled={!name.trim()}>Add</Button>
    </form>
  );
}
