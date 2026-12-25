/**
 * Play (beta): making the pictures a scene is drawn from. A slim bar says what is missing and what
 * it costs, and a sheet lists every place and person. Nothing is made until a button is pressed,
 * unless the player asked for new ones to be made along the way.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { configuredImageModel } from '../ai/models';
import { rememberedPortraitStyle, rememberPortraitStyle, type PortraitStyle } from '../ai/portrait';
import { artPrices, undrawable } from '../ai/sceneArt';
import { db } from '../db';
import { formatUserError } from '../errors';
import {
  artJob, jobTitle, personJobs, placeJobs, priceText, sceneJobs, type ArtJob, type ArtPrices, type Named, type PersonParts
} from '../play/artNeeds';
import { ART_KINDS, artId, madeFrom, type SceneArt, type SceneArtKind } from '../play/artRows';
import { ageMissing } from '../play/closeUp';
import { artUrl, deleteArt, dismissArt, makeArt, stopArt, useArtDesk } from '../store/artDesk';
import { useSettings } from '../store/settings';
import type { Character, Location, PlayOptions, World } from '../types';
import { Sheet, Toggle } from '../ui/bits';
import { Button, ChoiceGroup, confirmDialog, Menu, Spin, toast, type MenuItem } from '../ui/kit';
import { characterPortraits } from '../worldOps';

export type KeptArt = ReadonlyMap<string, SceneArt>;

/** Every picture this world has for Play, by id. Undefined until they are read. */
export function useKeptArt(worldId: string): KeptArt | undefined {
  const rows = useLiveQuery(() => db.sceneArt.where('worldId').equals(worldId).toArray(), [worldId]);
  return useMemo(() => (rows ? new Map(rows.map((r) => [r.id, r])) : undefined), [rows]);
}

const NO_PRICES = Object.fromEntries(ART_KINDS.map((kind) => [kind, null])) as ArtPrices;
/** After this long the buttons work without a price rather than waiting for one. */
const PRICE_WAIT_MS = 5000;

/** What each kind of picture costs with the models picked now. Null while that is being looked up. */
function usePrices(world: World, kept: KeptArt | undefined, wanted: boolean): ArtPrices | null {
  const [prices, setPrices] = useState<{ key: string; of: ArtPrices } | null>(null);
  const image = useSettings((s) => world.imageModel ?? s.imageModel);
  const video = useSettings((s) => s.videoModel);
  const key = [world.id, image?.providerId, image?.model, video?.model, kept?.size].join('|');
  useEffect(() => {
    if (!wanted || !kept) return;
    let live = true;
    const show = (of: ArtPrices) => { if (live) setPrices((had) => (had?.key === key && of === NO_PRICES ? had : { key, of })); };
    const late = window.setTimeout(() => show(NO_PRICES), PRICE_WAIT_MS);
    void artPrices(world, [...kept.values()]).catch(() => NO_PRICES).then((of) => { window.clearTimeout(late); show(of); });
    return () => {
      live = false;
      window.clearTimeout(late);
    };
  }, [key, wanted]); // eslint-disable-line react-hooks/exhaustive-deps
  return prices?.key === key ? prices.of : null;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** Which pictures of people the player wants. */
const partsOf = (options: PlayOptions | undefined): PersonParts => ({
  walks: options?.walks !== false, faces: options?.faces !== false, living: options?.living !== false, idles: options?.idles !== false
});
/** Clips cost the most, so they are only made along the way once the player has asked for some. */
const waitsToBeAsked = (kind: SceneArtKind, options: PlayOptions | undefined) => (
  kind === 'idle' ? options?.idles !== true : (kind === 'listen' || kind === 'talk') && options?.living !== true
);

/** Make what the player asked for. */
function make(worldId: string, jobs: readonly ArtJob[]) {
  const { setPlayOptions } = useSettings.getState();
  if (jobs.some((j) => j.kind === 'talk')) setPlayOptions({ living: true });
  if (jobs.some((j) => j.kind === 'idle')) setPlayOptions({ idles: true });
  void makeArt(worldId, jobs);
}

/** Whether a picture can be made at all, and what to say when it can't. */
function noModel(world: World): string {
  const main = configuredImageModel(world);
  if (!main) return 'Pick an image model in Settings, and Play can make its pictures.';
  return main.provider.kind === 'openai' ? '' : 'Play’s pictures need an image model from OpenRouter or Z.ai.';
}

/** What this scene could still have, leaving out what is on its way. */
export function useMissingArt(world: World, place: Location | undefined, people: Character[], kept: KeptArt | undefined): ArtJob[] {
  const jobs = useArtDesk((s) => s.jobs);
  const options = useSettings((s) => s.playOptions);
  if (!place || !kept) return [];
  const style = rememberedPortraitStyle();
  const onItsWay = new Set(jobs.filter((j) => j.worldId === world.id).map((j) => j.id));
  return sceneJobs({ place, people: people.filter((c) => !undrawable(c, style)), ...partsOf(options) })
    .filter((j) => !kept.has(j.id) && !onItsWay.has(j.id));
}

/** The painted map of a world: the picture, how it is coming along, and what can be done about it. */
export function useMapPicture(world: World, kept: KeptArt) {
  const job = artJob('map', { id: world.id, name: world.title });
  const going = useArtDesk((s) => s.jobs.find((j) => j.id === job.id));
  const prices = usePrices(world, kept, true);
  const row = kept.get(job.id);
  return {
    url: row ? artUrl(row) : null,
    making: !!going && going.state !== 'failed',
    problem: going?.state === 'failed' ? formatUserError(going.error) : '',
    blocked: !!noModel(world),
    price: prices && prices.map !== null ? priceText([job], prices) : '',
    noPrice: prices && prices.map === null ? priceText([job], prices) : '',
    make: () => void makeArt(world.id, [job]),
    stop: () => stopArt(job.id),
    dismiss: () => dismissArt(job.id),
    remove: async () => {
      const ok = await confirmDialog({ title: 'Delete the painted map?', body: 'It is only on this device. Painting it again costs money.', confirmLabel: 'Delete', tone: 'danger' });
      if (ok) await deleteArt('map', world.id);
    }
  };
}

// ---------- the bar ----------

/** What the scene still needs, and how it is coming along. Shows nothing when there is nothing to say. */
export function PictureBar({ world, place, people, kept, onOpen }: {
  world: World;
  place: Location | undefined;
  /** Everyone in the scene, the player first. */
  people: Character[];
  kept: KeptArt;
  onOpen: () => void;
}) {
  const jobs = useArtDesk((s) => s.jobs);
  const note = useArtDesk((s) => s.note);
  const options = useSettings((s) => s.playOptions);
  const mine = jobs.filter((j) => j.worldId === world.id);
  const making = mine.filter((j) => j.state !== 'failed');
  const failed = mine.find((j) => j.state === 'failed');
  const missing = useMissingArt(world, place, people, kept);
  // The side view is a step on the way to the walk, not something to list.
  const needed = missing.filter((j) => j.kind !== 'side');
  const opens = !!place && !kept.has(artId('place', place.id));
  const prices = usePrices(world, kept, missing.length > 0);
  const blocked = noModel(world);

  // Each one is tried once by itself. After a failure the player decides.
  const tried = useRef(new Set<string>());
  const wanted = options?.auto === true && !blocked ? missing.filter((j) => !waitsToBeAsked(j.kind, options)) : [];
  const autoKey = wanted.map((j) => j.id).join('|');
  useEffect(() => {
    if (!autoKey) return;
    const fresh = wanted.filter((j) => !tried.current.has(j.id));
    fresh.forEach((j) => tried.current.add(j.id));
    if (fresh.length) void makeArt(world.id, fresh);
  }, [autoKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (making.length > 0) {
    const now = making.find((j) => j.state === 'making') ?? making[0];
    const left = making.length - 1;
    return (
      <Bar busy>
        <span role="status">Making {jobTitle(now)}…{left > 0 && ` ${left} more to come.`}</span>
        <Button size="sm" variant="quiet" onClick={() => stopArt()}>Stop</Button>
      </Bar>
    );
  }
  if (failed) {
    return (
      <Bar>
        <span role="alert">Couldn’t make {jobTitle(failed)}. {formatUserError(failed.error)}</span>
        <Button size="sm" onClick={() => make(world.id, mine.filter((j) => j.state === 'failed'))}>Try again</Button>
        <Button size="sm" variant="quiet" onClick={() => dismissArt()}>Dismiss</Button>
      </Bar>
    );
  }
  if (note) {
    return (
      <Bar>
        <span role="status">{note}</span>
        <Button size="sm" variant="quiet" onClick={() => useArtDesk.setState({ note: '' })}>Dismiss</Button>
      </Bar>
    );
  }
  if (!place || !opens) return null;
  if (blocked) return <Bar><span>{blocked}</span></Bar>;
  const others = needed.filter((j) => j.kind === 'standing').length;
  return (
    <Bar>
      <span>
        Play needs pictures of {place.name.trim() || 'this place'}
        {others > 0 && ` and the ${count(others, 'person', 'people')} here`}.
      </span>
      <Button size="sm" variant="primary" loading={!prices} onClick={() => make(world.id, missing)}>
        Make {count(needed.length, 'picture', 'pictures')}
      </Button>
      <Button size="sm" variant="quiet" onClick={onOpen}>Choose…</Button>
      {prices && <span className="text-fg-muted">{priceText(missing, prices)}</span>}
    </Bar>
  );
}

function Bar({ busy, children }: { busy?: boolean; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-surface px-4 py-2 text-sm text-fg">
      {busy && <Spin />}
      {children}
    </div>
  );
}

// ---------- the sheet ----------

type Owner = Named & { kind: 'place' | 'person' | 'map'; isPlayer?: boolean; picture: string | null; /** Why they can't be drawn. */ blocked: string | null };

const PARTS: Record<Owner['kind'], ReadonlyArray<readonly [SceneArtKind, string]>> = {
  place: [['place', 'day'], ['night', 'night'], ['front', 'foreground']],
  person: [['standing', 'standing'], ['idle', 'at ease'], ['face', 'face'], ['listen', 'listening'], ['talk', 'talking'], ['walk', 'walking']],
  map: [['map', 'its picture']]
};
const jobsOf = (o: Owner, parts: PersonParts): ArtJob[] => (
  o.kind === 'place' ? placeJobs(o) : o.kind === 'person' ? personJobs(o, parts) : [artJob('map', o)]
);

/** Everything with pictures for Play, or that could have them: here first, then the rest of the world. */
export function PictureSheet({ open, onClose, narrow, world, place, people, places, cast, kept }: {
  open: boolean;
  onClose: () => void;
  narrow: boolean;
  world: World;
  place: Location | undefined;
  people: Character[];
  places: Location[];
  cast: Character[];
  kept: KeptArt;
}) {
  const [style, setStyle] = useState<PortraitStyle>(rememberedPortraitStyle);
  const options = useSettings((s) => s.playOptions);
  const setOptions = useSettings((s) => s.setPlayOptions);
  const parts = partsOf(options);
  const closeUps = options?.closeUps !== false;
  const young = ageMissing(people).map((c) => c.name.trim() || 'someone');
  const unsaid = closeUps && young.length > 0 ? `${young.join(', ')} ${young.length > 1 ? 'are' : 'is'}` : '';
  const prices = usePrices(world, kept, open);
  const jobs = useArtDesk((s) => s.jobs);
  const blocked = noModel(world);
  if (!open) return null;

  const placeOwner = (l: Location): Owner => ({ id: l.id, name: l.name.trim() || 'Unnamed place', kind: 'place', picture: l.portrait ?? null, blocked: null });
  const personOwner = (c: Character): Owner => ({
    id: c.id, name: `${c.name.trim() || 'Someone'}${c.isPlayer ? ' (you)' : ''}`, kind: 'person', isPlayer: c.isPlayer,
    picture: characterPortraits(c)[0] ?? null, blocked: undrawable(c, style)
  });
  const here = [...(place ? [placeOwner(place)] : []), ...people.map(personOwner)];
  const hereIds = new Set(here.map((o) => o.id));
  const map: Owner = { id: world.id, name: 'The map', kind: 'map', picture: null, blocked: null };
  const rest = [...(places.length > 1 ? [map] : []), ...places.map(placeOwner), ...cast.map(personOwner)].filter((o) => !hereIds.has(o.id));

  const busy = new Set(jobs.filter((j) => j.state !== 'failed').map((j) => j.id));
  const missingOf = (owners: Owner[]): ArtJob[] => owners.filter((o) => !o.blocked)
    .flatMap((o) => jobsOf(o, parts))
    .filter((j) => !kept.has(j.id) && !busy.has(j.id));
  const makeThese = (list: ArtJob[]) => make(world.id, list);
  const makeAll = async (list: ArtJob[]) => {
    const n = list.filter((j) => j.kind !== 'side').length;
    const ok = await confirmDialog({
      title: `Make ${count(n, 'picture', 'pictures')}?`,
      body: `For every place and person in this world: ${prices ? priceText(list, prices) : 'the price isn’t known yet'}. You can stop at any time.`,
      confirmLabel: 'Make them'
    });
    if (ok) makeThese(list);
  };
  const list = (title: string, owners: Owner[], all: 'button' | 'ask') => {
    const missing = missingOf(owners);
    const shown = missing.filter((j) => j.kind !== 'side').length;
    if (!owners.length) return null;
    return (
      <section aria-label={title} className="flex flex-col gap-2">
        <h3 className="m-0 text-sm font-semibold text-fg-muted">{title}</h3>
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {owners.map((o) => (
            <PictureRow
              key={o.id} owner={o} kept={kept} busy={busy} missing={missingOf([o])} prices={prices} canMake={!blocked} onMake={makeThese}
            />
          ))}
        </ul>
        {missing.length > 0 && !blocked && (
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" variant={all === 'button' ? 'primary' : 'secondary'} loading={!prices} onClick={() => (all === 'button' ? makeThese(missing) : void makeAll(missing))}>
              Make {all === 'button' ? 'what’s missing here' : 'all of these'} ({shown})
            </Button>
            {prices && <span className="text-xs text-fg-muted">{priceText(missing, prices)}</span>}
          </div>
        )}
      </section>
    );
  };

  return (
    <Sheet open onClose={onClose} narrow={narrow} width={520} footer={<Button onClick={onClose}>Done</Button>}>
      <div className="flex flex-col gap-1">
        <h2 className="m-0 text-lg font-semibold text-fg">Pictures for Play</h2>
        <p className="m-0 text-sm text-fg-muted">
          Made once from the main photo and the words on each card, then kept on this device. To have them on
          another one, export the world and choose only pictures and clips. They cost what your image
          model charges. Adults wear what they wear in that photo, and anyone under 18 wears everyday clothes.
        </p>
      </div>
      {blocked && <p role="alert" className="m-0 text-sm text-fg">{blocked}</p>}
      <ChoiceGroup
        size="sm" label="Picture style" value={style}
        options={[{ id: 'realistic', label: 'Realistic' }, { id: 'comic', label: 'Comic' }]}
        onChange={(id) => { setStyle(id); rememberPortraitStyle(id); }}
      />
      <div className="flex flex-col gap-2">
        <Choice on={parts.faces} onChange={(on) => setOptions({ faces: on })} label="Look them in the face" note="You step up to whoever speaks. One more picture of each person, looking at you." />
        {parts.faces && (
          <Choice
            on={parts.living} onChange={(on) => setOptions({ living: on })} label="Living faces"
            note={`Up close they breathe and blink, and their mouth moves while they talk. Two short clips of each person${each(['listen', 'talk'], prices)}.`}
          />
        )}
        <Choice
          on={parts.idles} onChange={(on) => setOptions({ idles: on })} label="Everyone moves"
          note={`People in the scene breathe and shift their weight. A short clip of each person standing at ease${each(['idle'], prices)}. Without one, they are a picture.`}
        />
        <Choice on={parts.walks} onChange={(on) => setOptions({ walks: on })} label="Walking clips" note={`A short clip of each person walking${each(['side', 'walk'], prices)}. Without one, they fade from spot to spot.`} />
        <Choice on={options?.auto === true} onChange={(on) => setOptions({ auto: on })} label="Make new ones as I go" note="Whenever you arrive somewhere or meet someone without pictures. Each one costs money." />
        {world.ai.mature && (
          <Choice
            on={closeUps} onChange={(on) => setOptions({ closeUps: on })} label="Close-ups"
            note={`When a scene between adults turns intimate, it is shown as a picture. Each one costs what a chapter picture does. Photos you uploaded are never used for them.${unsaid ? ` None while ${unsaid} here: every card in the scene has to say 18 or over.` : ''}`}
          />
        )}
      </div>
      {list('Here now', here, 'button')}
      {list('Everywhere else', rest, 'ask')}
    </Sheet>
  );
}

/** ", about $0.24 each", or nothing while that isn't known. */
const each = (kinds: SceneArtKind[], prices: ArtPrices | null): string => (
  prices && kinds.every((kind) => prices[kind] !== null) ? `, ${priceText(kinds.map((kind) => ({ kind })), prices)} a person` : ''
);

/** A switch with what it does. */
export function Choice({ on, onChange, label, note }: { on: boolean; onChange: (on: boolean) => void; label: string; note: string }) {
  return (
    <div className="flex items-start gap-3">
      <Toggle on={on} onClick={() => onChange(!on)} label={label} />
      <span className="flex min-w-0 flex-col">
        <span className="text-sm text-fg">{label}</span>
        <span className="text-xs text-fg-muted">{note}</span>
      </span>
    </div>
  );
}

function PictureRow({ owner, kept, busy, missing, prices, canMake, onMake }: {
  owner: Owner;
  kept: KeptArt;
  busy: ReadonlySet<string>;
  missing: ArtJob[];
  prices: ArtPrices | null;
  canMake: boolean;
  onMake: (jobs: ArtJob[]) => void;
}) {
  const parts = PARTS[owner.kind];
  const has = parts.filter(([kind]) => kept.has(artId(kind, owner.id)));
  const making = parts.some(([kind]) => busy.has(artId(kind, owner.id)));
  const first = kept.get(artId(parts[0][0], owner.id));
  const thumb = first ? artUrl(first) : owner.picture;
  const status = making ? 'Being made…'
    : has.length ? `Has ${has.map(([, label]) => label).join(', ')}`
      : owner.blocked ?? 'No pictures yet';

  /** One again, with whatever was made from it, so they still match. */
  const again = (kind: SceneArtKind) => [artJob(kind, owner), ...madeFrom(kind).filter((k) => kept.has(artId(k, owner.id))).map((k) => artJob(k, owner))];
  const remove = async () => {
    const ok = await confirmDialog({
      title: `Delete ${owner.kind === 'map' ? 'the map' : owner.name}’s pictures for Play?`, body: 'They are only on this device. Making them again costs money.', confirmLabel: 'Delete', tone: 'danger'
    });
    if (!ok) return;
    await deleteArt(parts[0][0], owner.id);
    toast('Deleted.');
  };
  const price = prices && missing.length ? priceText(missing, prices) : '';
  const items: MenuItem[] = [
    ...(missing.length && !owner.blocked ? [{ label: has.length ? 'Make the rest' : 'Make them', disabled: !canMake || making, onSelect: () => onMake(missing) }] : []),
    ...has.map(([kind, label]) => {
      const jobs = again(kind);
      const costs = priceText(jobs, prices);
      return { label: `Make ${label} again${costs.startsWith('about') ? `, ${costs}` : ''}`, disabled: !canMake || making || !!owner.blocked, onSelect: () => onMake(jobs) };
    }),
    ...(has.length ? [{ label: 'Delete', danger: true, separated: true, disabled: making, onSelect: () => void remove() }] : [])
  ];
  return (
    <li className="flex items-center gap-3 py-1">
      {thumb
        ? <img src={thumb} alt="" className="size-12 shrink-0 rounded-md bg-surface-2 object-cover object-top" />
        : <span aria-hidden="true" className="size-12 shrink-0 rounded-md bg-surface-2" />}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm text-fg">{owner.name}</span>
        <span className="text-xs text-fg-muted">{status}{price && !making && !owner.blocked && ` · ${price}`}</span>
      </span>
      {making && <Spin />}
      {items.length > 0 && <Menu label={`Pictures of ${owner.name}`} items={items} />}
    </li>
  );
}
