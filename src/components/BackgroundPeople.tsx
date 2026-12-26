import { useEffect, useId, useRef, useState } from 'react';
import { draftBackground } from '../ai/background';
import { uid } from '../db';
import { formatUserError } from '../errors';
import type { Character, Episode, EpisodeGuest, Location, WalkOn, World } from '../types';
import { ErrorNote } from '../ui/bits';
import { AIAssistButton, Button, Card, confirmDialog, FormField, PageHeader, Select, TextArea, TextInput, toast } from '../ui/kit';
import { castWalkOn, changeWalkOns, editWalkOn, removeWalkOn, type WalkOnEdit } from '../walkOns';
import { WalkOnCard } from './WalkOnCard';

const NOWHERE = 'Around and about';

/** The list by where they are usually found, places in their own order, those who get around last. */
function byPlace(people: WalkOn[], places: Location[]): Array<{ title: string; people: WalkOn[] }> {
  const groups = places.map((p) => ({ title: p.name.trim() || 'Unnamed place', people: people.filter((w) => w.placeId === p.id) }));
  const known = new Set(places.map((p) => p.id));
  groups.push({ title: NOWHERE, people: people.filter((w) => !w.placeId || !known.has(w.placeId)) });
  return groups.filter((g) => g.people.length > 0);
}

const about = (w: EpisodeGuest) => [w.role?.trim(), w.age?.trim()].filter(Boolean).join(', ');

/**
 * Background people: a shopkeeper, a teacher, the girl two desks over. A few lines each, no full
 * sheet. The story brings them in where they fit, adds the ones it makes up, and they remember.
 */
export function BackgroundPeople({ world, places, cast, chapter, hasAI, openId, onCast }: {
  world: World;
  places: Location[];
  cast: Character[];
  /** The chapter being played: the people it has made up so far are not the world's yet. */
  chapter: Episode | null;
  hasAI: boolean;
  /** Somebody to open the list at. */
  openId?: string | null;
  /** They were made one of the main cast: open their sheet. */
  onCast: (characterId: string) => void;
}) {
  const people = (world.walkOns ?? []).slice().sort((a, b) => a.createdAt - b.createdAt);
  const known = new Set([...people.map((w) => w.id), ...cast.map((c) => c.id)]);
  const fresh = (chapter?.guests ?? []).filter((g) => g.name.trim() && !known.has(g.id));
  const [open, setOpen] = useState<string | null>(openId ?? null);
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState('');
  const [find, setFind] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!openId) return;
    setOpen(openId);
    document.getElementById(`person-${openId}`)?.scrollIntoView({ block: 'nearest' });
  }, [openId]);

  const attempt = async (job: () => Promise<void>) => {
    setError('');
    try {
      await job();
    } catch (e) {
      setError(formatUserError(e));
    }
  };
  const add = (name: string, role: string) => void attempt(async () => {
    const made: WalkOn = { id: uid(), name, role, brief: '', by: 'author', createdAt: Date.now() };
    await changeWalkOns(world.id, (list) => [...list, made]);
    setAdding(false);
    setOpen(made.id);
  });
  const keep = (g: EpisodeGuest) => void attempt(async () => {
    await changeWalkOns(world.id, (list) => (list.some((w) => w.id === g.id) ? null : [...list, { ...g, by: 'author', createdAt: Date.now() }]));
    setOpen(g.id);
  });
  const makeCast = (w: EpisodeGuest) => void attempt(async () => {
    const card = await castWalkOn(world.id, w);
    toast(`${card.name} is one of the main cast now.`);
    onCast(card.id);
  });
  const remove = (w: WalkOn) => void attempt(async () => {
    if (!(await confirmDialog({
      title: `Remove ${w.name}?`, body: 'The story forgets them. What they have already said stays on the page.', confirmLabel: 'Remove', tone: 'danger'
    }))) return;
    await removeWalkOn(world.id, w.id);
  });

  const sought = find.trim().toLowerCase();
  const shown = sought ? people.filter((w) => `${w.name} ${w.role ?? ''} ${w.brief}`.toLowerCase().includes(sought)) : people;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Background people"
        description="A shopkeeper, a teacher, the girl two desks over. A few lines each. The story brings them in where they fit, adds the ones it makes up, and they remember what happened with you."
        actions={!adding && <Button onClick={() => setAdding(true)}>Add someone</Button>}
      />
      {adding && <AddSomeone onAdd={add} onCancel={() => setAdding(false)} />}
      {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
      {fresh.length > 0 && (
        <section className="flex flex-col gap-2" aria-label="New in this chapter">
          <h2 className="m-0 text-sm font-medium text-fg-muted">New in this chapter</h2>
          <p className="m-0 text-sm text-fg-muted">When the chapter ends, the story keeps whoever may turn up again.</p>
          {fresh.map((g) => (
            <Card key={g.id} id={`person-${g.id}`} className="flex flex-col gap-3 p-4">
              <span className="text-base font-semibold text-fg">{g.name}</span>
              <WalkOnCard g={g} />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => keep(g)}>Keep them</Button>
                <Button size="sm" onClick={() => makeCast(g)}>Make a main character</Button>
              </div>
            </Card>
          ))}
        </section>
      )}
      {hasAI && (
        <Card className="flex flex-col gap-3 p-4">
          <FormField label="Write some for me" help={people.length > 0 ? 'Say who, or leave it empty for a few more.' : 'Say who, or leave it empty and the world decides.'}>
            {({ id, describedBy }) => (
              <TextInput
                id={id} aria-describedby={describedBy} value={note} maxLength={600}
                placeholder="Teachers, a rival team, the regulars at the pub"
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </FormField>
          <AIAssistButton
            label="Write them" workingLabel="Writing them…"
            run={async (signal) => {
              const added = await draftBackground(world.id, { note, signal });
              setNote('');
              toast(added.length === 1 ? `Added ${added[0].name}.` : `Added ${added.length} people.`);
            }}
          />
        </Card>
      )}
      {people.length > 8 && (
        <TextInput type="search" aria-label="Find someone" placeholder="Find someone" value={find} onChange={(e) => setFind(e.target.value)} />
      )}
      {people.length === 0 && fresh.length === 0 && !adding && (
        <p className="m-0 text-sm text-fg-muted">Nobody yet. People the story makes up as you play show up here when a chapter ends.</p>
      )}
      {sought && shown.length === 0 && <p className="m-0 text-sm text-fg-muted">Nobody by that name.</p>}
      {byPlace(shown, places).map((group) => (
        <section key={group.title} className="flex flex-col gap-2" aria-label={group.title}>
          <h2 className="m-0 text-sm font-medium text-fg-muted">{group.title}</h2>
          {group.people.map((w) => (
            <Card key={w.id} id={`person-${w.id}`} className="flex flex-col">
              <button
                type="button" aria-expanded={open === w.id} onClick={() => setOpen(open === w.id ? null : w.id)}
                className="ui-control flex w-full flex-col gap-1 rounded-lg border-0 bg-transparent p-4 text-left cursor-pointer"
              >
                <span className="flex flex-wrap items-baseline gap-2">
                  <span className="text-base font-semibold text-fg">{w.name}</span>
                  <span className="text-sm text-fg-muted">{about(w)}</span>
                </span>
                {open !== w.id && w.brief && <span className="text-sm text-fg-muted line-clamp-2">{w.brief}</span>}
              </button>
              {open === w.id && (
                <div className="flex flex-col gap-4 px-4 pb-4">
                  <WalkOnFields walkOn={w} places={places} onEdit={(edit) => void attempt(() => editWalkOn(world.id, w.id, edit))} />
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => makeCast(w)}>Make a main character</Button>
                    <Button size="sm" variant="quiet" onClick={() => remove(w)}>Remove</Button>
                  </div>
                </div>
              )}
            </Card>
          ))}
        </section>
      ))}
    </div>
  );
}

function AddSomeone({ onAdd, onCancel }: { onAdd: (name: string, role: string) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  return (
    <Card className="p-4">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => { e.preventDefault(); if (name.trim()) onAdd(name.trim().slice(0, 60), role.trim().slice(0, 90)); }}
      >
        <FormField label="Name">{({ id }) => <TextInput id={id} autoFocus value={name} onChange={(e) => setName(e.target.value)} />}</FormField>
        <FormField label="Who they are here">
          {({ id }) => <TextInput id={id} value={role} placeholder="barman at the Long Room" onChange={(e) => setRole(e.target.value)} />}
        </FormField>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" size="sm" disabled={!name.trim()}>Add</Button>
          <Button variant="quiet" size="sm" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}

/** One person's lines. Each saves when you leave it. */
function WalkOnFields({ walkOn, places, onEdit }: { walkOn: WalkOn; places: Location[]; onEdit: (edit: WalkOnEdit) => void }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3">
        <Line className="flex-1 min-w-40" label="Name" value={walkOn.name} max={60} required onSave={(name) => onEdit({ name })} />
        <Line className="w-32" label="Age" value={walkOn.age ?? ''} max={40} onSave={(age) => onEdit({ age })} />
      </div>
      <Line label="Who they are here" value={walkOn.role ?? ''} max={90} onSave={(role) => onEdit({ role })} />
      <Line label="What they are like" value={walkOn.brief} max={400} long onSave={(brief) => onEdit({ brief })} />
      <Line label="How they talk" value={walkOn.voice ?? ''} max={140} onSave={(voice) => onEdit({ voice })} />
      <FormField label="Usually found">
        {({ id }) => (
          <Select id={id} value={places.some((p) => p.id === walkOn.placeId) ? walkOn.placeId! : ''} onChange={(e) => onEdit({ placeId: e.target.value || null })}>
            <option value="">{NOWHERE}</option>
            {places.map((p) => <option key={p.id} value={p.id}>{p.name.trim() || 'Unnamed place'}</option>)}
          </Select>
        )}
      </FormField>
      {(walkOn.past?.length ?? 0) > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-fg">Remembers</span>
          <ul className="m-0 flex flex-col gap-1 pl-5 text-sm text-fg-muted">
            {walkOn.past!.map((line) => (
              <li key={line}>
                {line}{' '}
                <Button size="sm" variant="quiet" aria-label={`Forget: ${line}`} onClick={() => onEdit({ past: walkOn.past!.filter((x) => x !== line) })}>Forget</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** A field that saves when you leave it. An empty name goes back to what it was. */
function Line({ label, value, max, long, required, className, onSave }: {
  label: string; value: string; max: number; long?: boolean; required?: boolean; className?: string; onSave: (text: string) => void;
}) {
  const [text, setText] = useState(value);
  const id = useId();
  useEffect(() => setText(value), [value]);
  const leave = () => {
    const next = text.trim().slice(0, max);
    if (required && !next) setText(value);
    else if (next !== value.trim()) onSave(next);
  };
  // Closing the row, or going to another screen, is leaving it too.
  const last = useRef(leave);
  last.current = leave;
  useEffect(() => () => last.current(), []);
  const field = { id, value: text, maxLength: max, onBlur: leave };
  return (
    <div className={`flex flex-col gap-2 ${className ?? ''}`}>
      <label htmlFor={id} className="text-sm font-medium text-fg">{label}</label>
      {long
        ? <TextArea {...field} rows={3} onChange={(e) => setText(e.target.value)} />
        : <TextInput {...field} onChange={(e) => setText(e.target.value)} />}
    </div>
  );
}
