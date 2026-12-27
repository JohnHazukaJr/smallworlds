import { plateFill } from '../ui/theme';
import { lookOf, ThemeScope } from '../ui/worldLook';
import { WorldChangeBox } from '../components/WorldChangeBox';
import { Button, ChevronDownIcon, ChevronRightIcon, cx } from '../ui/kit';
import { useLiveQuery } from 'dexie-react-hooks';
import { RedraftButton } from '../ui/kit/RedraftButton';
import { redraftPlace } from '../ai/redraft';
import { foundFixes, proposeTidy } from '../ai/tidyPlaces';
import { useEffect, useMemo, useRef, useState } from 'react';
import { draftLocation, fleshOutLocation, seedBlankResidentLocations } from '../ai/engine';
import { withPlaceMarks } from '../provenance';
import { FromWorldButton } from '../components/FromWorld';
import { MorePlaces } from '../components/MorePlaces';
import { PlacePhotoTools } from '../components/PlacePhotoTools';
import { PlaceRooms } from '../components/PlaceRooms';
import { PlaceRulesEditor, PlaceSettingFields } from '../components/PlaceSettingFields';
import { Things } from '../components/Things';
import { db, safeWrite } from '../db';
import { formatUserError } from '../errors';
import { placeTree, placeWhereLine, removePlace, renamePlace, setScenePlace } from '../places';
import { onTheMap, roomsByHome, standsAs } from '../samePlace';
import { useApp } from '../store/app';
import type { Location } from '../types';
import { ConfirmBar, ErrorNote, Field, Mono, Sheet, Spinner, editorsStacked, phoneChrome, useViewport } from '../ui/bits';
import { avatarStyle } from '../ui/theme';
import { emptyLocation } from '../worldOps';
import { shouldFlushAutosave } from '../ui/autosave';

/** Debounced autosave of a place draft back to the DB. A rename follows to chapters and residents. */
function useAutosave(draft: Location | null, onError: (msg: string) => void) {
  const timer = useRef<number>(undefined);
  const pending = useRef<Location | null>(null);
  const removed = useRef(new Set<string>());
  const first = useRef(true);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const flushAwait = async (d: Location) => {
    if (!shouldFlushAutosave(d.id, removed.current, true)) return;
    await safeWrite(async () => {
      if (!shouldFlushAutosave(d.id, removed.current, true)) return;
      const row = await db.locations.get(d.id);
      if (!shouldFlushAutosave(d.id, removed.current, !!row)) return;
      if (row && row.name !== d.name) await renamePlace(row, d.name);
      // The photo is saved straight to the row as it is made, and what lies there changes in play; a stale draft must not undo either.
      await db.locations.put({ ...d, ...(row ? { portrait: row.portrait, items: row.items } : {}), updatedAt: Date.now() });
    }, (msg) => onErrorRef.current(msg));
  };
  const flush = (d: Parameters<typeof flushAwait>[0]) => { void flushAwait(d); };
  // Before the effect that saves: the other way round, the first change to a place was taken for opening it.
  useEffect(() => { first.current = true; }, [draft?.id]);
  useEffect(() => {
    if (!draft || removed.current.has(draft.id)) return;
    if (first.current) { first.current = false; return; }
    pending.current = draft;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const d = pending.current;
      pending.current = null;
      if (d) flush(d);
    }, 500);
    return () => {
      window.clearTimeout(timer.current);
      const d = pending.current;
      pending.current = null;
      if (d) flush(d);
    };
  }, [draft]);
  return {
    /** Save typing still waiting on its pause, now: a redraft must start from it. */
    async flushNow() {
      window.clearTimeout(timer.current);
      const d = pending.current;
      pending.current = null;
      if (d) await flushAwait(d);
    },
    discard(id: string) {
      removed.current.add(id);
      if (pending.current?.id === id) {
        pending.current = null;
        window.clearTimeout(timer.current);
      }
    },
    release(id: string) {
      removed.current.delete(id);
    }
  };
}

const monoSmall = { fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' } as const;

export function Locations() {
  const { band } = useViewport();
  const stacked = editorsStacked(band);
  const phone = phoneChrome(band);
  const narrow = stacked;
  const { currentWorldId, go, pendingLocationId, clearPendingLocation } = useApp();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [aiDesc, setAiDesc] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<Location | null>(null);
  const [fleshBusy, setFleshBusy] = useState(false);
  const [fleshError, setFleshError] = useState('');
  const [undoSnapshot, setUndoSnapshot] = useState<Location | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [newParentId, setNewParentId] = useState<string | null>(null);
  const [newResidentIds, setNewResidentIds] = useState<string[]>([]);
  const [newDismissed, setNewDismissed] = useState<string[]>([]);
  const [tidying, setTidying] = useState(false);
  const dismissedByPlace = useRef(new Map<string, string[]>());

  const world = useLiveQuery(
    async () => {
      if (!currentWorldId) return null;
      return (await db.worlds.get(currentWorldId)) ?? null;
    },
    [currentWorldId]
  );
  const episode = useLiveQuery(
    async () => {
      if (!world?.activeSeasonId) return null;
      return (
        (await db.episodes.where('seasonId').equals(world.activeSeasonId).filter((e) => e.status === 'active').first())
        ?? (await db.episodes.where('seasonId').equals(world.activeSeasonId).first())
        ?? null
      );
    },
    [world?.id, world?.activeSeasonId]
  );
  const placeRows = useLiveQuery(
    async () => (world ? db.locations.where('worldId').equals(world.id).toArray() : []),
    [world?.id]
  );
  const places = placeRows ?? [];
  // On a small screen a home is one entry, and its rooms are under its name.
  const { own, rooms } = useMemo(() => {
    const all = placeRows ?? [];
    const alone = new Set(onTheMap(all).map((p) => p.id));
    return { own: alone, rooms: alone.size === all.length ? new Map<string, Location[]>() : roomsByHome(all) };
  }, [placeRows]);
  const cast = useLiveQuery(
    async () => (world ? db.characters.where('worldId').equals(world.id).toArray() : []),
    [world?.id]
  );
  const castRows = cast ?? [];
  // What the names alone tell; the rest shows when the AI has read the cards.
  const untidy = useMemo(() => {
    const { merge, move } = foundFixes(placeRows ?? [], cast ?? [], episode?.locationId);
    return merge.length + move.length;
  }, [placeRows, cast, episode?.locationId]);
  const placeRefs = places.map((place) => ({ id: place.id, name: place.name }));
  const castChips = castRows.map((person) => ({
    id: person.id, name: person.name, aliases: person.aliases, hue: person.hue
  }));

  const selected = places.find((l) => l.id === selectedId)
    ?? (pendingLocationId ? places.find((l) => l.id === pendingLocationId) : undefined)
    ?? places.find((l) => l.id === episode?.locationId)
    ?? places[0];

  // Honor one-shot focus from the World editor or Story.
  useEffect(() => {
    if (!pendingLocationId) return;
    if (currentWorldId && world === undefined) return;
    if (!world) {
      clearPendingLocation();
      return;
    }
    if (placeRows === undefined) return;
    if (places.some((l) => l.id === pendingLocationId)) {
      setSelectedId(pendingLocationId);
    }
    clearPendingLocation();
  }, [pendingLocationId, currentWorldId, world, places, placeRows, clearPendingLocation]);

  // Sync draft when the selected place changes.
  useEffect(() => {
    if (selected && selected.id !== draft?.id) setDraft(selected);
    if (!selected) setDraft(null);
    setFleshError('');
    setUndoSnapshot(null);
    setConfirmRemove(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  const { discard: discardAutosave, release: releaseAutosave, flushNow } = useAutosave(draft, setError);

  const patch = (p: Partial<Location>) => setDraft((d) => (d ? { ...d, ...p } : d));
  /** For work that finishes later: lands only if that same place is still open. */
  const patchFor = (id: string, p: Partial<Location>) => setDraft((d) => (d?.id === id ? { ...d, ...p } : d));

  const goHere = (placeId: string | null) => {
    if (!episode) return;
    void safeWrite(() => setScenePlace(episode.id, placeId), setError);
  };

  const fleshOut = async () => {
    if (!draft) return;
    setFleshBusy(true);
    setFleshError('');
    try {
      const result = await fleshOutLocation(world ?? null, draft, {
        cast: castRows,
        places: placeRefs,
        selectedIds: draft.residentIds,
        dismissedIds: dismissedByPlace.current.get(draft.id) ?? []
      });
      setUndoSnapshot(draft);
      patch(withPlaceMarks(draft, result));
      await seedBlankResidentLocations(result.residentIds, (result.name || draft.name).trim());
    } catch (e) {
      setFleshError(formatUserError(e));
    } finally {
      setFleshBusy(false);
    }
  };

  const undoFleshOut = () => {
    if (undoSnapshot) setDraft(undoSnapshot);
    setUndoSnapshot(null);
  };

  /** A suggested change was applied or undone: the open sheet reloads so autosave cannot write old text back. */
  const reloadDraft = async () => {
    if (!draft) return;
    const fresh = await db.locations.get(draft.id);
    setDraft(fresh ?? null);
    setUndoSnapshot(null);
  };

  const addLocation = async (fromAI?: Partial<Location>) => {
    if (!world) return;
    const l = emptyLocation(world.id, {
      name: 'New place',
      parentId: newParentId,
      residentIds: newResidentIds,
      ...fromAI,
      ...(newParentId ? { parentId: newParentId } : {})
    });
    await db.locations.add(l);
    // The first place of a chapter becomes where it happens. A chosen place is never replaced.
    if (episode && !episode.locationId) await setScenePlace(episode.id, l.id);
    setSelectedId(l.id);
    setCreating(false);
    setAiDesc('');
    setNewParentId(null);
    setNewResidentIds([]);
    setNewDismissed([]);
  };

  const aiDraft = async () => {
    if (!world || !aiDesc.trim()) return;
    setAiBusy(true);
    setError('');
    try {
      const parent = places.find((p) => p.id === newParentId);
      const brief = [aiDesc.trim(), parent && `It is inside ${parent.name.trim()}.`].filter(Boolean).join(' ');
      const result = await draftLocation(world, brief, {
        cast: castRows,
        places: placeRefs,
        selectedIds: newResidentIds,
        dismissedIds: newDismissed
      });
      await addLocation(withPlaceMarks(undefined, result));
      await seedBlankResidentLocations(result.residentIds, (result.name || '').trim());
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setAiBusy(false);
    }
  };

  if (currentWorldId && world === undefined) {
    return <div style={{ padding: 60 }}><Spinner label="opening the world" /></div>;
  }
  if (!world) {
    return (
      <div className="fade-in" style={{ padding: phone ? '40px 20px' : '80px 60px', display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 560 }}>
        <Mono>no world open</Mono>
        <div className="serif" style={{ fontWeight: 300, fontSize: 'var(--text-2xl)', color: 'var(--ink-heading)' }}>Open a world to walk its places.</div>
        <div><button className="btn-primary" onClick={() => go('library')}>Go to Worlds</button></div>
      </div>
    );
  }

  const d = draft;
  const rows = placeTree(places);
  const hiddenBy = (row: { place: Location }) => {
    let parentId = row.place.parentId;
    const seen = new Set<string>();
    while (parentId && !seen.has(parentId)) {
      if (collapsed.has(parentId)) return true;
      seen.add(parentId);
      parentId = places.find((p) => p.id === parentId)?.parentId;
    }
    return false;
  };
  const visibleRows = rows.filter((row) => (stacked ? own.has(row.place.id) : !hiddenBy(row)));
  const openEntry = selected && (stacked && !own.has(selected.id) ? standsAs(selected, places).id : selected.id);
  const toggleCollapsed = (id: string) => setCollapsed((cur) => {
    const next = new Set(cur);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const isHere = (id: string) => episode?.locationId === id;
  const where = d ? placeWhereLine(d, places) : '';
  const tools = (
    <div className="flex shrink-0 items-center gap-2">
      <Button size="sm" onClick={() => setCreating(true)}>+ new</Button>
      {places.length > 1 && (
        <Button size="sm" variant="quiet" onClick={() => { void flushNow(); setTidying(true); }}>Tidy up{untidy > 0 && ` (${untidy})`}</Button>
      )}
    </div>
  );

  return (
    <ThemeScope look={lookOf(world)} mode="accent" className="fade-in" style={{
      display: 'grid', flex: 1, height: '100%', minHeight: 0, overflow: 'hidden',
      gridTemplateColumns: stacked ? 'minmax(0, 1fr)' : '280px minmax(0, 1fr)',
      gridTemplateRows: stacked ? 'auto minmax(0, 1fr)' : 'minmax(0, 1fr)'
    }}>
      {/* place tree */}
      <div className="glass-clear" style={{
        borderRadius: 0,
        borderTop: 0, borderLeft: 0,
        borderRight: stacked ? 'none' : '1px solid var(--glass-rim)',
        borderBottom: stacked ? '1px solid var(--glass-rim)' : 'none',
        paddingTop: stacked ? 'calc(18px + env(safe-area-inset-top))' : 26,
        paddingRight: 16,
        paddingBottom: stacked ? 12 : 26,
        paddingLeft: 16,
        display: 'flex', flexDirection: stacked ? 'row' : 'column', gap: stacked ? 8 : 4,
        overflowX: stacked ? 'auto' : 'hidden',
        overflowY: stacked ? 'hidden' : 'auto',
        minWidth: 0,
        minHeight: 0,
        alignItems: stacked ? 'center' : undefined
      }}>
        {!narrow && (
          <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2">
            <div className="label flex min-w-0 items-center gap-2">
              <span className="seed-mark" />
              <span className="truncate">Places · {world.title}</span>
            </div>
            {tools}
          </div>
        )}
        {narrow && tools}
        {visibleRows.map(({ place: l, depth, hasChildren }) => {
          const active = openEntry === l.id;
          const here = isHere(l.id);
          const inside = stacked ? rooms.get(l.id)?.length ?? 0 : 0;
          return (
            <div
              key={l.id}
              onClick={() => setSelectedId(l.id)}
              style={{
                display: 'flex', gap: stacked ? 7 : 8, alignItems: 'center',
                padding: stacked ? '6px 7px' : '7px 8px',
                paddingLeft: stacked ? 7 : 8 + depth * 16,
                borderRadius: 12, cursor: 'pointer',
                flexShrink: stacked ? 0 : 1,
                minWidth: 0,
                maxWidth: stacked ? 220 : undefined,
                background: active ? 'var(--rule)' : 'transparent',
                border: `1px solid ${active ? 'var(--glass-rim)' : 'transparent'}`
              }}
            >
              {!stacked && (
                <button
                  type="button"
                  aria-label={collapsed.has(l.id) ? `Show places inside ${l.name}` : `Hide places inside ${l.name}`}
                  onClick={(e) => { e.stopPropagation(); if (hasChildren) toggleCollapsed(l.id); }}
                  style={{
                    width: 14, border: 0, background: 'transparent', padding: 0, cursor: hasChildren ? 'pointer' : 'default',
                    color: 'var(--ink-muted)', fontSize: 'var(--text-xs)', visibility: hasChildren ? 'visible' : 'hidden'
                  }}
                >{collapsed.has(l.id) ? <ChevronRightIcon size={14} /> : <ChevronDownIcon size={14} />}</button>
              )}
              <div style={{ ...avatarStyle(l.hue, stacked ? 28 : 30), flexShrink: 0, ...(l.portrait ? { backgroundImage: `url(${l.portrait})`, backgroundSize: 'cover', backgroundPosition: 'center' } : {}) }} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: stacked ? 'var(--text-xs)' : 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {l.name || 'Unnamed place'}
                </div>
                {!narrow && here && <div style={{ ...monoSmall, color: 'var(--accent-strong)' }}>The story is here</div>}
                {inside > 0 && <div className="font-ui text-xs text-fg-muted">{inside} {inside === 1 ? 'room' : 'rooms'}</div>}
              </div>
              {episode && !here && (
                <button
                  type="button"
                  className="btn-quiet"
                  style={{ fontSize: 'var(--text-xs)', padding: '2px 6px', flexShrink: 0, whiteSpace: 'nowrap' }}
                  title="Move this chapter's scene here"
                  onClick={(e) => { e.stopPropagation(); goHere(l.id); }}
                >Go here</button>
              )}
            </div>
          );
        })}
      </div>

      {/* editor */}
      <div className={cx('min-h-0 min-w-0 overflow-auto', stacked ? 'px-4 pt-5 pb-6' : phone ? 'p-6' : 'px-10 pt-8 pb-10')} style={{ maxWidth: 1000 }}>
        {creating && (
          <div className="craft-row" style={{ padding: 20, marginBottom: 28, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>New place</div>
              <button className="btn-quiet" onClick={() => setCreating(false)}>cancel</button>
            </div>
            <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.6, color: 'var(--ink-muted)' }}>
              Describe it in a sentence and the AI drafts the sheet for you to edit — or start blank.
            </div>
            <textarea
              rows={2} value={aiDesc} onChange={(e) => setAiDesc(e.target.value)}
              placeholder="e.g. The James house, a tall cold mansion where Ada James lives"
            />
            <PlaceSettingFields
              placeKey="new"
              cast={castChips}
              places={places}
              parentId={newParentId}
              residentIds={newResidentIds}
              dismissedIds={newDismissed}
              authorText={aiDesc}
              onParentId={setNewParentId}
              onResidentIds={setNewResidentIds}
              onDismissedIds={setNewDismissed}
            />
            {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <button className="btn-primary" disabled={aiBusy || !aiDesc.trim()} onClick={() => void aiDraft()}>
                {aiBusy ? 'Drafting…' : 'Draft with AI'}
              </button>
              <button className="btn-ghost" onClick={() => void addLocation(aiDesc.trim() ? { summary: aiDesc.trim() } : undefined)}>Start blank</button>
              <FromWorldButton
                into={world.id} quiet
                onDone={(copied) => { setCreating(false); if (copied?.places.length) setSelectedId(copied.places[0]); }}
              />
              {aiBusy && <Spinner label="drafting the place" />}
            </div>
            <MorePlaces
              worldId={world.id} any={places.length > 0}
              onAdded={async (added) => {
                if (episode && !episode.locationId) await setScenePlace(episode.id, added[0].id);
                for (const p of added) await seedBlankResidentLocations(p.residentIds, p.name);
                setSelectedId(added[0].id);
                setCreating(false);
              }}
            />
          </div>
        )}

        {!d && !creating && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 520 }}>
            <div className="serif" style={{ fontSize: 'var(--text-xl)', fontWeight: 300, color: 'var(--ink-heading)' }}>No places yet.</div>
            <div style={{ fontSize: 'var(--text-sm)', lineHeight: 1.6, color: 'var(--ink-muted)' }}>
              Places can sit inside each other — a town, a street in it, a room in a house. The story follows you between them.
            </div>
            <div><button className="btn-primary" onClick={() => setCreating(true)}>Add the first place</button></div>
          </div>
        )}

        {d && (
          <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 11, width: narrow ? '100%' : 248 }}>
              <div style={{
                height: narrow ? 160 : 260, borderRadius: 16, border: '1px solid var(--rule)',
                display: 'flex', alignItems: 'flex-end', padding: 12,
                backgroundImage: d.portrait
                  ? `url(${d.portrait})`
                  : plateFill(d.hue),
                backgroundSize: 'cover', backgroundPosition: 'center'
              }}>
                {!d.portrait && <span style={{ ...monoSmall, padding: '5px 8px' }}>No picture yet</span>}
              </div>
              <PlacePhotoTools
                key={`photo-${d.id}`}
                location={d}
                world={world ?? null}
                showPreview={false}
                onChange={async ({ portrait }) => {
                  await db.locations.update(d.id, { portrait, updatedAt: Date.now() });
                  patchFor(d.id, { portrait });
                }}
              />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Mono style={{ fontSize: 'var(--text-xs)' }}>story tint</Mono>
                  <input
                    type="range" min={0} max={359} value={d.hue}
                    aria-label="Story tint"
                    onChange={(e) => patch({ hue: Number(e.target.value) })}
                    style={{ padding: 0, height: 4 }}
                  />
                </div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', lineHeight: 1.4 }}>The Story screen takes this colour while the scene is here.</div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  className="btn-ghost" style={{ fontSize: 'var(--text-xs)', padding: '6px 12px' }}
                  disabled={fleshBusy} onClick={() => void fleshOut()}
                >{fleshBusy ? 'Writing…' : 'Draft it for me'}</button>
                {undoSnapshot && (
                  <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} onClick={undoFleshOut}>undo</button>
                )}
                {world && (
                  <RedraftButton
                    key={`redraft-${d.id}`}
                    worldId={world.id}
                    what={d.name.trim() ? `${d.name.trim()}’s sheet` : 'this sheet'}
                    disabled={fleshBusy}
                    before={flushNow}
                    after={reloadDraft}
                    run={(opts) => redraftPlace(world.id, d.id, opts)}
                  />
                )}
              </div>
              {fleshBusy && <Spinner label="filling in the sheet" />}
              {fleshError && <ErrorNote error={fleshError} onDismiss={() => setFleshError('')} />}
              {world && (
                <WorldChangeBox
                  key={`change-${d.id}`}
                  worldId={world.id}
                  scope={{ kind: 'place', id: d.id }}
                  title={`Suggest a change to ${d.name.trim() || 'this place'}`}
                  placeholder="e.g. It flooded last spring; the lower floor is still being dried out."
                  onApplied={() => void reloadDraft()}
                />
              )}
              {episode && (
                isHere(d.id) ? (
                  <button className="btn-quiet" style={{ alignSelf: 'flex-start', fontSize: 'var(--text-xs)' }} onClick={() => goHere(null)}>
                    The story is here (unset)
                  </button>
                ) : (
                  <button className="btn-primary" style={{ alignSelf: 'flex-start', fontSize: 'var(--text-xs)', padding: '7px 14px' }} onClick={() => goHere(d.id)}>
                    Go here
                  </button>
                )
              )}
              <button
                className="btn-quiet" style={{ alignSelf: 'flex-start', fontSize: 'var(--text-xs)' }}
                onClick={() => setConfirmRemove(true)}
              >remove from world</button>
              {confirmRemove && (
                <ConfirmBar
                  title={`Remove ${d.name || 'this place'} from the world?`}
                  body={places.some((p) => p.parentId === d.id)
                    ? 'Places inside it move up a level. This cannot be undone.'
                    : 'This cannot be undone.'}
                  confirmLabel="Remove"
                  onCancel={() => setConfirmRemove(false)}
                  onConfirm={() => {
                    setConfirmRemove(false);
                    const removed = d;
                    discardAutosave(removed.id);
                    void (async () => {
                      const saved = await safeWrite(async () => {
                        await removePlace(removed);
                        return true;
                      }, setError);
                      if (!saved) {
                        releaseAutosave(removed.id);
                        setDraft((cur) => (cur && cur.id === removed.id ? { ...cur } : cur));
                        return;
                      }
                      setSelectedId(null);
                    })();
                  }}
                />
              )}
              {error && !creating && <ErrorNote error={error} onDismiss={() => setError('')} />}
            </div>

            <div className="flex flex-1 flex-col gap-4" style={{ minWidth: narrow ? 0 : 'min(100%, 320px)' }}>
              <div>
                <input
                  value={d.name}
                  onChange={(e) => patch({ name: e.target.value })}
                  onBlur={() => { void seedBlankResidentLocations(d.residentIds, d.name); }}
                  placeholder="Name"
                  aria-label="Place name"
                  className="serif"
                  style={{ fontWeight: 300, fontSize: narrow ? 'var(--text-2xl)' : 'var(--text-display)', color: 'var(--ink-heading)', lineHeight: 1.08, background: 'transparent', border: 0, padding: 0, borderRadius: 0, width: '100%' }}
                />
                <div style={{ ...monoSmall, fontSize: 'var(--text-xs)', marginTop: 6 }}>
                  {where ? `in ${where}` : 'top-level place'}
                </div>
                <PlaceRooms
                  place={d} places={places} onOpen={setSelectedId}
                  onAdd={(homeId) => { setNewParentId(homeId); setCreating(true); }}
                />
              </div>

              <Field label="What it is" note="first impression and what is here">
                <textarea rows={4} value={d.summary} onChange={(e) => patch({ summary: e.target.value })}
                  className="serif" style={{ fontSize: 'var(--text-base)', lineHeight: 1.7 }} />
              </Field>
              <Field label="Feel" note="sight, sound, smell, texture — what the writer leans on">
                <textarea rows={3} value={d.atmosphere} onChange={(e) => patch({ atmosphere: e.target.value })}
                  placeholder="Salt and diesel. Gulls that never quite stop. The boards give underfoot near the tide line." />
              </Field>
              <Field label="Right now" note="its condition at the moment — play keeps this up to date">
                <input value={d.currentState} onChange={(e) => patch({ currentState: e.target.value })}
                  placeholder="Shuttered for the storm; one lamp still lit." />
              </Field>
              <Field label="Who's usually here" note="regulars, staff, or a kind of crowd">
                <input value={d.inhabitants} onChange={(e) => patch({ inhabitants: e.target.value })}
                  placeholder="Dock clerks, a night watchman, gulls." />
              </Field>
              <Field label="Things here" note="what matters and lies here: a hidden box, a letter behind the till. The story moves them as it goes">
                <Things world={world} only={d.id} hasAI={false} />
              </Field>

              <PlaceSettingFields
                placeKey={d.id}
                placeId={d.id}
                cast={castChips}
                places={places}
                parentId={d.parentId}
                nearIds={d.nearIds ?? []}
                residentIds={d.residentIds ?? []}
                dismissedIds={dismissedByPlace.current.get(d.id) ?? []}
                authorText={[d.name, d.summary, d.inhabitants].join('\n')}
                onParentId={(parentId) => patch({ parentId })}
                onNearIds={(nearIds) => patch({ nearIds })}
                onResidentIds={(residentIds) => {
                  patch({ residentIds });
                  void seedBlankResidentLocations(residentIds, d.name);
                }}
                onDismissedIds={(ids) => { dismissedByPlace.current.set(d.id, ids); }}
              />

              <Field label="Also called" note="other names the story uses for it, with commas between — so it never makes a second one">
                <input
                  key={`${d.id} ${(d.aliases ?? []).join()}`} defaultValue={(d.aliases ?? []).join(', ')} placeholder="the bar, Hook’s"
                  onBlur={(e) => patch({ aliases: e.target.value.split(',').map((n) => n.trim()).filter(Boolean) })}
                />
              </Field>
              <Field label="Rules" note="optional — laws or hazards that always hold here">
                <PlaceRulesEditor rules={d.rules} onRules={(rules) => patch({ rules })} />
              </Field>
              <Field label="Hidden" note="history and secrets — the writer knows them and reveals them only when the story earns it">
                <textarea rows={3} value={d.hidden ?? ''} onChange={(e) => patch({ hidden: e.target.value })}
                  placeholder="The cellar floods because someone bricked up the old drain on purpose." />
              </Field>
              <Field label="Notes for the AI" note="anything else to keep in mind while the scene is here">
                <textarea rows={3} value={d.customInstructions} onChange={(e) => patch({ customInstructions: e.target.value })}
                  placeholder="How the light changes by hour, a sound that always comes before trouble…" />
              </Field>
            </div>
          </div>
        )}
      </div>
      <Sheet open={tidying} onClose={() => setTidying(false)} narrow={narrow} width={520} footer={<Button onClick={() => setTidying(false)}>Done</Button>}>
        <WorldChangeBox
          worldId={world.id}
          title="Tidy up places"
          quick={{ busy: 'Looking for places that are there twice, and rooms outside their home…', run: (signal) => proposeTidy(world.id, signal) }}
          onApplied={() => void reloadDraft()}
        />
      </Sheet>
    </ThemeScope>
  );
}
