import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState, type ReactNode } from 'react';
import { copyInto, inOrder, personHere, photosFor, placeChoices, placeHere, undoCopy, yourCard, type Copied, type Peopled } from '../copyOver';
import { db } from '../db';
import { formatUserError } from '../errors';
import { ensurePlacesMigrated, removePlace } from '../places';
import type { Character, World } from '../types';
import { editorsStacked, ErrorNote, Sheet, useViewport } from '../ui/bits';
import { Button, CloseIcon, cx, FormField, IconButton, LoadingView, Select, toast } from '../ui/kit';
import { characterPortraits, deleteCharacter, emptyCharacter, protagonistRoleForPov } from '../worldOps';

const NOBODY: ReadonlySet<string> = new Set();
/** The note about the last copy would lie over the buttons of a sheet. */
let clearNote: (() => void) | undefined;
const and = (words: string[]) => new Intl.ListFormat('en').format(words);
const listed = (names: string[]) => and(names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names);
const counted = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : []);

async function peopled(worldId: string): Promise<Peopled> {
  const [people, places] = await Promise.all([
    db.characters.where('worldId').equals(worldId).toArray(),
    db.locations.where('worldId').equals(worldId).toArray()
  ]);
  return { people, places };
}

/** The other worlds with anyone or anywhere in them, the one last used first. */
function useOtherWorlds(into: string | null): World[] {
  return useLiveQuery(async () => {
    const worlds = (await db.worlds.orderBy('updatedAt').reverse().toArray()).filter((w) => w.id !== into);
    const full = await Promise.all(worlds.map(async (w) =>
      await db.locations.where('worldId').equals(w.id).count() > 0 || await db.characters.where('worldId').equals(w.id).count() > 1));
    return worlds.filter((_, i) => full[i]);
  }, [into]) ?? [];
}

/** Everyone and everywhere in the world picked. */
function usePeopled(worldId: string, onError: (e: string) => void): Peopled | null {
  const [found, setFound] = useState<{ id: string; rows: Peopled } | null>(null);
  useEffect(() => {
    let on = true;
    // An old world's places are brought up to date first, as when it is opened.
    void ensurePlacesMigrated(worldId).then(() => peopled(worldId))
      .then((rows) => { if (on) setFound({ id: worldId, rows }); }, (e) => { if (on) onError(formatUserError(e)); });
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worldId]);
  return found?.id === worldId ? found.rows : null;
}

function WorldPicker({ worlds, value, onChange, disabled }: { worlds: World[]; value: string; onChange: (id: string) => void; disabled?: boolean }) {
  if (worlds.length < 2) return null;
  return (
    <FormField label="Which world">
      {({ id }) => (
        <Select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
          {worlds.map((w) => <option key={w.id} value={w.id}>{w.title}</option>)}
        </Select>
      )}
    </FormField>
  );
}

function Face({ url, name, place }: { url?: string | null; name: string; place?: boolean }) {
  const shape = cx('size-9 shrink-0', place ? 'rounded-md' : 'rounded-full');
  return url
    ? <img src={url} alt="" className={cx(shape, 'object-cover', !place && 'object-top')} />
    : <span aria-hidden="true" className={cx(shape, 'flex items-center justify-center bg-surface-3 text-sm text-fg-muted')}>{name.trim().slice(0, 1) || '?'}</span>;
}

/** What you would bring of yourself, in words: "Name, age, looks and photos". */
function yourParts(yours: Partial<Character>): string {
  const parts = [
    yours.name && 'name', yours.age && 'age', (yours.appearance || yours.looks || yours.mannerisms || yours.pronouns) && 'looks',
    (yours.portraits || yours.figures || yours.expressions) && 'photos'
  ].filter((p): p is string => !!p);
  const words = and(parts);
  return words.slice(0, 1).toUpperCase() + words.slice(1);
}

const TICK = 'w-auto shrink-0 accent-accent';
const INDENT = ['', 'ml-6', 'ml-12'];

function Row({ url, name, note, checked, here, onToggle, place, depth = 0 }: {
  url?: string | null; name: string; note: string; checked: boolean;
  /** There already: nothing to tick. */
  here?: boolean;
  onToggle: () => void; place?: boolean; depth?: number;
}) {
  return (
    <label className={cx('flex items-center gap-3 rounded-md px-2 py-1', INDENT[Math.min(depth, 2)], here ? 'opacity-60' : 'cursor-pointer hover:bg-surface-2')}>
      <input type="checkbox" className={TICK} checked={checked} disabled={here} onChange={onToggle} />
      <Face url={url} name={name} place={place} />
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-medium text-fg">{name}</span>
        <span className="truncate text-xs text-fg-muted">{here ? 'Already here' : note}</span>
      </span>
    </label>
  );
}

function Part({ title, all, ticked, onAll, children }: { title: string; all: string[]; ticked: ReadonlySet<string>; onAll: (ids: string[]) => void; children: ReactNode }) {
  const every = all.length > 0 && all.every((id) => ticked.has(id));
  return (
    <section className="flex flex-col gap-1" aria-label={title}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 text-sm font-semibold text-fg">{title}</h3>
        {all.length > 1 && <Button size="sm" variant="quiet" onClick={() => onAll(every ? [] : all)}>{every ? 'None' : 'All'}</Button>}
      </div>
      {children}
    </section>
  );
}

interface FromWorldProps {
  /** The world to copy into. Null while a new one is only being thought up. */
  into: string | null;
  /** Saves such a world, once something is copied into it. */
  begin?: () => Promise<string>;
  /** Told what was copied, and null when it was taken back. */
  onDone?: (copied: Copied | null) => unknown;
}

function CopySheet({ worlds, into, begin, onDone, onClose }: FromWorldProps & { worlds: World[]; onClose: () => void }) {
  const { band } = useViewport();
  useEffect(() => clearNote?.(), []);
  const [fromId, setFromId] = useState(worlds[0].id);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [people, setPeople] = useState(NOBODY);
  const [places, setPlaces] = useState(NOBODY);
  const [withYou, setWithYou] = useState(false);
  const [knowYou, setKnowYou] = useState(true);
  const from = usePeopled(fromId, setError);
  const there = useLiveQuery(async () => (into ? peopled(into) : { people: [], places: [] }), [into]);
  const world = worlds.find((w) => w.id === fromId) ?? worlds[0];

  const pick = (id: string) => { setFromId(id); setPeople(NOBODY); setPlaces(NOBODY); setWithYou(false); setError(''); };
  const toggled = (set: ReadonlySet<string>, id: string) => {
    const next = new Set(set);
    if (!next.delete(id)) next.add(id);
    return next;
  };

  const you = from?.people.find((c) => c.isPlayer);
  const others = inOrder(from?.people ?? []).filter((c) => !c.isPlayer);
  const yours = from && there ? yourParts(yourCard(from, there)) : '';
  const choices = from ? placeChoices(from.places) : [];
  const freePeople = others.filter((c) => !personHere(c, there?.people ?? [])).map((c) => c.id);
  const freePlaces = choices.filter((c) => !placeHere(c.place, from?.places ?? [], there?.places ?? [])).map((c) => c.place.id);
  const knownBy = others.filter((c) => people.has(c.id)).flatMap((c) => {
    const tie = c.relationships.find((r) => r.targetId === you?.id);
    return tie ? [`${c.name.trim().split(/\s+/)[0]}: ${tie.kind}`] : [];
  });
  const what = [...(withYou ? ['you'] : []), ...counted(people.size, 'person', 'people'), ...counted(places.size, 'place', 'places')];

  const copy = async () => {
    setBusy(true);
    setError('');
    try {
      const target = into ?? await begin?.();
      if (!target) return;
      const copied = await copyInto(fromId, target, { people, places, you: withYou, knowYou });
      await onDone?.(copied);
      onClose();
      clearNote = toast(`Copied ${listed(copied.names)}.`, { action: { label: 'Undo', onClick: () => void undoCopy(copied).then(() => onDone?.(null)) } });
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open onClose={onClose} narrow={editorsStacked(band)} width={460}
      footer={(
        <>
          {knownBy.length > 0 && (
            <label className="flex cursor-pointer items-center gap-3">
              <input type="checkbox" className={TICK} checked={knowYou} onChange={() => setKnowYou(!knowYou)} />
              <span className="flex min-w-0 flex-col">
                <span className="text-sm text-fg">They still know you</span>
                <span className="truncate text-xs text-fg-muted">{knownBy.join(' · ')}</span>
              </span>
            </label>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" loading={busy} disabled={!what.length} onClick={() => void copy()}>
              {what.length ? `Copy ${listed(what)}` : 'Copy'}
            </Button>
            <Button variant="quiet" disabled={busy} onClick={onClose}>Cancel</Button>
          </div>
        </>
      )}
    >
      <div className="flex flex-col gap-1">
        <h2 className="m-0 text-lg font-semibold text-fg">{worlds.length > 1 ? 'From another world' : `From ${world.title}`}</h2>
        <p className="m-0 text-sm text-fg-muted">Their cards and all their pictures come along. What happened in that story stays there.</p>
      </div>
      <WorldPicker worlds={worlds} value={fromId} onChange={pick} disabled={busy} />
      {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
      {!from && !error && <LoadingView />}
      {from && (others.length > 0 || yours) && (
        <Part title="People" all={freePeople} ticked={people} onAll={(ids) => setPeople(new Set(ids))}>
          {you && yours && (
            <Row
              url={characterPortraits(you)[0]} name={you.name.trim() && you.name !== 'you' ? `You, ${you.name.trim()}` : 'You'}
              note={yours} checked={withYou} onToggle={() => setWithYou(!withYou)}
            />
          )}
          {others.map((c) => (
            <Row
              key={c.id} url={characterPortraits(c)[0]} name={c.name.trim() || 'Unnamed'} note={[c.age.trim(), c.role.trim()].filter(Boolean).join(' · ')}
              here={!freePeople.includes(c.id)} checked={people.has(c.id)} onToggle={() => setPeople(toggled(people, c.id))}
            />
          ))}
        </Part>
      )}
      {choices.length > 0 && (
        <Part title="Places" all={freePlaces} ticked={places} onAll={(ids) => setPlaces(new Set(ids))}>
          {choices.map(({ place: p, depth, rooms }) => (
            <Row
              key={p.id} place depth={depth} url={p.portrait} name={p.name.trim() || 'Unnamed place'}
              note={rooms.length ? `With its ${rooms.length === 1 ? 'room' : `${rooms.length} rooms`}` : p.summary.trim()}
              here={!freePlaces.includes(p.id)} checked={places.has(p.id)} onToggle={() => setPlaces(toggled(places, p.id))}
            />
          ))}
        </Part>
      )}
    </Sheet>
  );
}

/** Copies people and places from another world. Not there while this is the only one. */
export function FromWorldButton({ label = 'From another world', disabled, small, quiet, ...props }: FromWorldProps & {
  label?: string; disabled?: boolean; small?: boolean; quiet?: boolean;
}) {
  const worlds = useOtherWorlds(props.into);
  const [open, setOpen] = useState(false);
  if (!worlds.length) return null;
  return (
    <>
      <Button size={small ? 'sm' : 'md'} variant={quiet ? 'quiet' : 'secondary'} disabled={disabled} onClick={() => setOpen(true)}>{label}</Button>
      {open && <CopySheet {...props} worlds={worlds} onClose={() => setOpen(false)} />}
    </>
  );
}

/** A new world before it is planned: who and what comes along, and the way to add more. */
export function ComesAlong({ into, begin, onDone, disabled }: FromWorldProps & { disabled: boolean }) {
  const there = useLiveQuery(async () => (into ? peopled(into) : null), [into]);
  const you = there?.people.find((c) => c.isPlayer && c.name !== 'you');
  const others = inOrder(there?.people ?? []).filter((c) => !c.isPlayer);

  const leaveOut = async (job: () => Promise<unknown>) => {
    await job();
    await onDone?.(null);
  };
  /** Your card as a new world has it. Whoever comes along still means to you what they did. */
  const asNew = async (c: Character) => {
    const world = await db.worlds.get(c.worldId);
    await db.characters.put(emptyCharacter(c.worldId, {
      id: c.id, name: 'you', role: protagonistRoleForPov(world?.ai.pov ?? 'second'), hue: 60, isPlayer: true, relationships: c.relationships
    }));
    await db.sceneArt.where('ownerId').equals(c.id).delete();
    await db.avatarClips.where('characterId').equals(c.id).delete();
  };
  const chip = (id: string, name: string, url: string | null | undefined, place: boolean, out: () => Promise<unknown>) => (
    <li key={id} className="flex items-center gap-2 rounded-lg border border-line bg-surface py-1 pr-1 pl-2">
      <Face url={url} name={name} place={place} />
      <span className="text-sm text-fg">{name}</span>
      <IconButton size="sm" label={`Leave ${name} out`} disabled={disabled} onClick={() => void leaveOut(out)}><CloseIcon size={14} /></IconButton>
    </li>
  );

  const chips = [
    ...(you ? [chip(you.id, `${you.name} (you)`, characterPortraits(you)[0], false, () => asNew(you))] : []),
    ...others.map((c) => chip(c.id, c.name, characterPortraits(c)[0], false, () => deleteCharacter(c.worldId, c.id))),
    ...placeChoices(there?.places ?? []).map(({ place, rooms }) => chip(place.id, place.name, place.portrait, true, async () => {
      for (const gone of [place, ...rooms].reverse()) await removePlace(gone);
    }))
  ];
  return (
    <div className="flex flex-col items-start gap-2">
      {chips.length > 0 && (
        <>
          <span className="text-sm font-medium text-fg">Coming along</span>
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0">{chips}</ul>
        </>
      )}
      <FromWorldButton small into={into} begin={begin} onDone={onDone} disabled={disabled} label={chips.length ? 'Bring more along' : 'Bring people or places from another world'} />
    </div>
  );
}

// ---------- single photos ----------

export interface PickedPhoto {
  url: string;
  /** From their full-body and scene pictures, not from their photos. */
  figure: boolean;
  style?: 'realistic' | 'comic';
}

function PhotoSheet({ worlds, who, onPick, onClose }: { worlds: World[]; who?: Character; onPick: (photos: PickedPhoto[]) => Promise<void>; onClose: () => void }) {
  const { band } = useViewport();
  useEffect(() => clearNote?.(), []);
  const [fromId, setFromId] = useState(worlds[0].id);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ticked, setTicked] = useState<PickedPhoto[]>([]);
  const from = usePeopled(fromId, setError);
  const groups = !from ? [] : who
    ? photosFor(who, inOrder(from.people))
    : from.places.filter((p) => p.portrait).map((p) => ({ id: p.id, name: p.name.trim() || 'Unnamed place', photos: [{ url: p.portrait!, figure: false }] }));

  const take = async (photos: PickedPhoto[]) => {
    setBusy(true);
    try {
      await onPick(photos);
      onClose();
    } catch (e) {
      setError(formatUserError(e));
      setBusy(false);
    }
  };
  const tap = (photo: PickedPhoto) => {
    if (!who) return void take([photo]);
    setTicked((now) => (now.some((p) => p.url === photo.url) ? now.filter((p) => p.url !== photo.url) : [...now, photo]));
  };

  return (
    <Sheet
      open onClose={onClose} narrow={editorsStacked(band)} width={460}
      footer={(
        <div className="flex flex-wrap items-center gap-2">
          {who && (
            <Button variant="primary" loading={busy} disabled={!ticked.length} onClick={() => void take(ticked)}>
              {ticked.length > 1 ? `Add ${ticked.length} photos` : 'Add the photo'}
            </Button>
          )}
          <Button variant="quiet" disabled={busy} onClick={onClose}>Cancel</Button>
        </div>
      )}
    >
      <h2 className="m-0 text-lg font-semibold text-fg">{who ? 'Photos' : 'Photo'} from {worlds.length > 1 ? 'another world' : worlds[0].title}</h2>
      <WorldPicker worlds={worlds} value={fromId} onChange={(id) => { setFromId(id); setTicked([]); setError(''); }} disabled={busy} />
      {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
      {!from && !error && <LoadingView />}
      {from && !groups.length && <p className="m-0 text-sm text-fg-muted">There is no photo there for this card.</p>}
      {groups.map((g) => (
        <section key={g.id} className="flex flex-col gap-2" aria-label={g.name}>
          <h3 className="m-0 text-sm font-semibold text-fg">{g.name}</h3>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {g.photos.map((photo, i) => {
              const on = ticked.some((p) => p.url === photo.url);
              return (
                <button
                  key={`${i}-${photo.url.length}`} type="button" aria-pressed={who ? on : undefined} aria-label={`${g.name}, photo ${i + 1}`} disabled={busy}
                  onClick={() => tap(photo)}
                  className={cx('cursor-pointer overflow-hidden rounded-md border-2 bg-surface-3 p-0', on ? 'border-accent' : 'border-transparent')}
                >
                  <img src={photo.url} alt="" className="block aspect-square w-full object-cover object-top" />
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </Sheet>
  );
}

/** Photos from another world, for one person's card (`who`) or a place's. */
export function PhotosFromWorldButton({ into, who, onPick, disabled }: {
  into: string; who?: Character; onPick: (photos: PickedPhoto[]) => Promise<void>; disabled?: boolean;
}) {
  const worlds = useOtherWorlds(into);
  const [open, setOpen] = useState(false);
  if (!worlds.length) return null;
  return (
    <>
      <Button size="sm" variant="quiet" disabled={disabled} onClick={() => setOpen(true)}>{who ? 'Photos' : 'Photo'} from another world</Button>
      {open && <PhotoSheet worlds={worlds} who={who} onPick={onPick} onClose={() => setOpen(false)} />}
    </>
  );
}
