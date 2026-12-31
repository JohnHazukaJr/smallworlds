import { plateFill } from '../ui/theme';
import { lookOf, ThemeScope } from '../ui/worldLook';
import { BackgroundPeople } from '../components/BackgroundPeople';
import { WorldChangeBox } from '../components/WorldChangeBox';
import { useLiveQuery } from 'dexie-react-hooks';
import { cx } from '../ui/kit';
import { RedraftButton } from '../ui/kit/RedraftButton';
import { redraftCharacter, redraftTies } from '../ai/redraft';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { characterImportance } from '../ai/characterWeight';
import { intimateAllowed } from '../ai/portrait';
import { withCharacterMarks } from '../provenance';
import { draftBondMeanings, draftCharacter, draftGoalMeanings, draftPlayerGoals, fleshOutCharacter, fleshOutRelationships } from '../ai/engine';
import { BondTrackBlock, PlayerGoalsEditor } from '../components/BondScores';
import { StoryWeightPicker } from '../components/StoryWeightPicker';
import { MemoriesEditor } from '../components/MemoriesEditor';
import { Things } from '../components/Things';
import { CharacterProfile } from '../components/CharacterProfile';
import { AppearanceFields } from '../components/AppearanceFields';
import { CharacterPortraitTools } from '../components/CharacterPortraitTools';
import { FromWorldButton } from '../components/FromWorld';
import { RelationshipMap, type RelationshipMapMode } from '../components/RelationshipMap';
import { db, safeWrite } from '../db';
import { formatUserError } from '../errors';
import { authoredMarks, withBondTracked } from '../bonds';
import {
  hasLink, inboundFor, KIND_PRESETS, normalizeRelationships,
  removeLink, suggestInverseKind, trimRelationships, unlinkedOthers, upsertLink
} from '../relationships';
import { useApp } from '../store/app';
import { resolveModel, useSettings } from '../store/settings';
import { hasTheirNumber } from '../messaging';
import { leaveScene, writeOut } from '../leaving';
import type { Character, Relationship, World } from '../types';
import { characterAvatarStyle } from '../ui/avatar';
import { Chip, ConfirmBar, ErrorNote, Field, Mono, Spinner, Toggle, editorsStacked, phoneChrome, useViewport } from '../ui/bits';
import { ACCENT, ACCENT_RGBA } from '../ui/theme';
import { characterPortraits, emptyCharacter, nextSceneCastIds, deleteCharacter, pictureFieldsOf } from '../worldOps';
import { shouldFlushAutosave } from '../ui/autosave';

type Tab = 'profile' | 'persona' | 'voice' | 'psyche' | 'secrets' | 'relations' | 'anchors' | 'memory' | 'ai';
const TABS: Array<[Tab, string]> = [
  ['profile', 'At a glance'], ['persona', 'Persona'], ['voice', 'Voice'], ['psyche', 'Psyche'], ['secrets', 'Secrets'],
  ['relations', 'Relations'], ['anchors', 'Anchors'], ['memory', 'Remembers and carries'], ['ai', 'AI notes']
];

/** Debounced autosave of a character draft back to the DB. */
function useAutosave(draft: Character | null, onError: (msg: string) => void) {
  const timer = useRef<number>(undefined);
  const pending = useRef<Character | null>(null);
  const removed = useRef(new Set<string>());
  const first = useRef(true);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const flushAwait = async (d: Character) => {
    if (!shouldFlushAutosave(d.id, removed.current, true)) return;
    await safeWrite(async () => {
      if (!shouldFlushAutosave(d.id, removed.current, true)) return;
      const row = await db.characters.get(d.id);
      if (!shouldFlushAutosave(d.id, removed.current, !!row)) return;
      // The story files these after every turn and this card never edits them,
      // so the stored row wins over a draft loaded before the latest turn.
      // Pictures are saved straight to the row as they are made: a draft must
      // never write them back, or a stale copy wipes a gallery.
      await db.characters.put({
        ...d,
        memories: row?.memories,
        inventory: row?.inventory,
        stats: row?.stats,
        ...(row ? pictureFieldsOf(row) : {}),
        updatedAt: Date.now()
      });
    }, (msg) => onErrorRef.current(msg));
  };
  const flush = (d: Parameters<typeof flushAwait>[0]) => { void flushAwait(d); };
  // Mark a freshly loaded card before the save effect runs, so the skip applies
  // to that load and the first real edit still persists.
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

export function Cast() {
  const { band } = useViewport();
  const stacked = editorsStacked(band);
  const phone = phoneChrome(band);
  const narrow = stacked;
  const { currentWorldId, go, pendingCharacterId, clearPendingCharacter } = useApp();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('profile');
  const [aiDesc, setAiDesc] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<Character | null>(null);
  const [fleshBusy, setFleshBusy] = useState(false);
  const [fleshError, setFleshError] = useState('');
  const [undoSnapshot, setUndoSnapshot] = useState<Character | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  /** The background people are open in place of a sheet: at one of them, or the list. */
  const [background, setBackground] = useState<{ id: string | null } | null>(null);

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
  const castRows = useLiveQuery(
    async () => (world ? db.characters.where('worldId').equals(world.id).toArray() : []),
    [world?.id]
  );
  const cast = castRows ?? [];
  const places = useLiveQuery(
    async () => (world ? db.locations.where('worldId').equals(world.id).toArray() : []),
    [world?.id]
  ) ?? [];

  const selected = cast.find((c) => c.id === selectedId)
    ?? (pendingCharacterId ? cast.find((c) => c.id === pendingCharacterId) : undefined)
    ?? cast.find((c) => !c.isPlayer)
    ?? cast[0];

  // Honor one-shot focus from World editor / other screens.
  useEffect(() => {
    if (!pendingCharacterId) return;
    if (currentWorldId && world === undefined) return;
    if (!world) {
      clearPendingCharacter();
      return;
    }
    if (castRows === undefined) return;
    if (cast.some((c) => c.id === pendingCharacterId)) {
      setSelectedId(pendingCharacterId);
      setBackground(null);
    } else if (pendingCharacterId) {
      // Not one of the cast, so one of the background people.
      setBackground({ id: pendingCharacterId });
    }
    clearPendingCharacter();
  }, [pendingCharacterId, currentWorldId, world, cast, castRows, clearPendingCharacter]);

  // Sync draft when the selected character changes.
  useEffect(() => {
    if (selected && selected.id !== draft?.id) setDraft(selected);
    if (!selected) setDraft(null);
    setFleshError('');
    setUndoSnapshot(null);
    setConfirmRemove(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  const { discard: discardAutosave, release: releaseAutosave, flushNow } = useAutosave(draft, setError);

  const patch = (p: Partial<Character>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const messagesBeta = useSettings((s) => s.messagesBeta === true);
  const hasAI = useSettings((s) => !!resolveModel(s.proseModel ?? s.utilityModel));
  /** For work that finishes later: lands only if that same card is still open. */
  const patchFor = (id: string, p: Partial<Character>) => setDraft((d) => (d?.id === id ? { ...d, ...p } : d));

  const toggleSelfTag = async () => {
    if (!draft) return;
    const next = !draft.selfTag;
    if (next) {
      const others = cast.filter((c) => c.id !== draft.id && c.selfTag);
      await Promise.all(others.map((c) => db.characters.update(c.id, { selfTag: false, updatedAt: Date.now() })));
    }
    await db.characters.update(draft.id, { selfTag: next, updatedAt: Date.now() });
    patch({ selfTag: next });
  };

  const fleshOut = async () => {
    if (!draft) return;
    setFleshBusy(true);
    setFleshError('');
    try {
      const result = await fleshOutCharacter(world ?? null, draft, cast);
      setUndoSnapshot(draft);
      patch(withCharacterMarks(draft, result));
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
    const fresh = await db.characters.get(draft.id);
    setDraft(fresh ?? null);
    setUndoSnapshot(null);
  };

  /** In the scene, or out of it. The next page opens that way. */
  const comeOrGo = (c: Character) => safeWrite(async () => {
    if (!episode) return;
    if (episode.castIds.includes(c.id)) await leaveScene(episode.id, c);
    else await db.episodes.update(episode.id, { castIds: nextSceneCastIds(episode.castIds, c.id, false), updatedAt: Date.now() });
  }, setError);

  const addCharacter = async (fromAI?: Partial<Character>) => {
    if (!world) return;
    const c = emptyCharacter(world.id, { name: 'New character', ...fromAI });
    await db.characters.add(c);
    if (episode && !c.isPlayer) {
      await db.episodes.update(episode.id, {
        castIds: nextSceneCastIds(episode.castIds, c.id, false),
        updatedAt: Date.now()
      });
    }
    setSelectedId(c.id);
    setBackground(null);
    setCreating(false);
    setAiDesc('');
  };

  const aiDraft = async () => {
    if (!world || !aiDesc.trim()) return;
    setAiBusy(true);
    setError('');
    try {
      const result = await draftCharacter(world, aiDesc.trim());
      await addCharacter(withCharacterMarks(undefined, result));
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
        <div className="serif" style={{ fontWeight: 300, fontSize: 'var(--text-2xl)', color: 'var(--ink-heading)' }}>Open a world to meet its inhabitants.</div>
        <div><button className="btn-primary" onClick={() => go('library')}>Go to Worlds</button></div>
      </div>
    );
  }

  const d = background ? null : draft;
  const walkOnCount = world.walkOns?.length ?? 0;

  return (
    <ThemeScope look={lookOf(world)} mode="accent" className="fade-in" style={{
      display: 'grid', flex: 1, height: '100%', minHeight: 0, overflow: 'hidden',
      gridTemplateColumns: stacked ? 'minmax(0, 1fr)' : '264px minmax(0, 1fr)',
      gridTemplateRows: stacked ? 'auto minmax(0, 1fr)' : 'minmax(0, 1fr)'
    }}>
      {/* cast list */}
      <div className="glass-clear" style={{
        borderRadius: 0,
        borderTop: 0, borderLeft: 0,
        borderRight: stacked ? 'none' : '1px solid var(--glass-rim)',
        borderBottom: stacked ? '1px solid var(--glass-rim)' : 'none',
        paddingTop: stacked ? 'calc(18px + env(safe-area-inset-top))' : 26,
        paddingRight: 16,
        paddingBottom: stacked ? 12 : 26,
        paddingLeft: 16,
        display: 'flex', flexDirection: stacked ? 'row' : 'column', gap: stacked ? 8 : 16,
        overflowX: stacked ? 'auto' : 'hidden',
        overflowY: stacked ? 'hidden' : 'auto',
        minWidth: 0,
        minHeight: 0,
        alignItems: stacked ? 'center' : undefined
      }}>
        {!narrow && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div className="label" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="seed-mark" />
              Characters · {world.title}
            </div>
            <button className="btn-ghost" style={{ padding: '5px 11px', fontSize: 'var(--text-xs)' }} onClick={() => setCreating(true)}>+ new</button>
          </div>
        )}
        {narrow && (
          <button className="btn-ghost" style={{ padding: '5px 11px', fontSize: 'var(--text-xs)', flexShrink: 0 }} onClick={() => setCreating(true)}>+ new</button>
        )}
        {cast.map((c) => {
          const active = !background && selected?.id === c.id;
          const inScene = !!c.isPlayer || !!episode?.castIds.includes(c.id);
          return (
            <div
              key={c.id}
              onClick={() => { setSelectedId(c.id); setBackground(null); setTab('profile'); }}
              style={{
              display: 'flex', gap: stacked ? 7 : 10, alignItems: 'center', padding: stacked ? '6px 7px' : 9, borderRadius: 12, cursor: 'pointer',
              flexShrink: stacked ? 0 : 1,
              minWidth: 0,
              maxWidth: stacked ? 200 : undefined,
              background: active ? 'var(--rule)' : 'transparent',
              border: `1px solid ${active ? 'var(--glass-rim)' : 'transparent'}`
            }}>
                  <div style={characterAvatarStyle(c, stacked ? 28 : 34)} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: stacked ? 'var(--text-xs)' : 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {c.name || 'unnamed'}{c.selfTag ? ' · me' : ''}
                  {!c.isPlayer && characterImportance(c) !== 'regular' ? ` · ${characterImportance(c)}` : ''}
                </div>
                {!narrow && (
                  <div style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {c.role || (c.isPlayer ? 'protagonist' : 'no role yet')}
                    {episode && !c.isPlayer ? (inScene ? ' · in this chapter' : ' · not here') : ''}
                  </div>
                )}
                {!narrow && !c.isPlayer && (c.state.emotion.trim() || c.state.location.trim()) && (
                  <div className="text-xs text-fg-muted truncate">
                    {[c.state.emotion.trim(), c.state.location.trim()].filter(Boolean).join(' · ')}
                  </div>
                )}
              </div>
              {episode && !c.isPlayer && !stacked && (
                <button
                  type="button"
                  className="btn-quiet"
                  style={{ fontSize: 'var(--text-xs)', padding: '2px 6px', flexShrink: 0 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    void comeOrGo(c);
                  }}
                >{inScene ? 'in this chapter' : 'add'}</button>
              )}
            </div>
          );
        })}
        <button
          type="button"
          aria-pressed={!!background}
          onClick={() => { setBackground({ id: null }); setCreating(false); }}
          className={cx(
            'ui-control flex shrink-0 items-center justify-between gap-3 rounded-lg border border-line px-3 py-2 text-left text-sm cursor-pointer',
            background ? 'bg-surface-2 text-fg font-medium' : 'bg-transparent text-fg-muted hover:text-fg'
          )}
        >
          <span className="whitespace-nowrap">Background people</span>
          {walkOnCount > 0 && <span className="text-xs text-fg-muted">{walkOnCount}</span>}
        </button>
      </div>

      {/* editor */}
      <div style={{ padding: stacked ? '22px 18px 24px' : '34px 40px 40px', maxWidth: 1000, minWidth: 0, minHeight: 0, overflow: 'auto' }}>
        {creating && (
          <div className="craft-row" style={{ padding: 20, marginBottom: 28, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>New character</div>
              <button className="btn-quiet" onClick={() => setCreating(false)}>cancel</button>
            </div>
            <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.6, color: 'var(--ink-muted)' }}>
              Describe them in a sentence and the AI drafts the rest, or start from a blank page.
            </div>
            <textarea
              rows={2} value={aiDesc} onChange={(e) => setAiDesc(e.target.value)}
              placeholder="e.g. A lighthouse keeper who has been reporting a ship that no one else can see"
            />
            {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <button className="btn-primary" disabled={aiBusy || !aiDesc.trim()} onClick={() => void aiDraft()}>
                {aiBusy ? 'Drafting…' : 'Draft with AI'}
              </button>
              <button className="btn-ghost" onClick={() => void addCharacter()}>Start blank</button>
              <FromWorldButton
                into={world.id} quiet
                onDone={async (copied) => {
                  setCreating(false);
                  if (copied?.people.length) { setSelectedId(copied.people[0]); setTab('profile'); } else await reloadDraft();
                }}
              />
              {aiBusy && <Spinner label="Writing them…" />}
            </div>
          </div>
        )}

        {background && !creating && (
          <BackgroundPeople
            world={world} places={places} cast={cast} chapter={episode ?? null} hasAI={hasAI} openId={background.id}
            onCast={(id) => { setSelectedId(id); setBackground(null); setTab('profile'); }}
          />
        )}

        {!d && !creating && !background && (
          <div style={{ opacity: 0.6 }}>
            <div className="serif" style={{ fontSize: 'var(--text-xl)', fontWeight: 300 }}>No cast yet.</div>
            <button className="btn-primary" style={{ marginTop: 14 }} onClick={() => setCreating(true)}>Create the first character</button>
          </div>
        )}

        {d && (
          <>
            <div style={{ display: 'flex', gap: 26, flexWrap: 'wrap', alignItems: 'flex-start', marginBottom: 32 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 11, width: narrow ? '100%' : 258 }}>
                {(() => {
                  const gallery = characterPortraits(d);
                  const primary = gallery[0] ?? null;
                  return (
                    <>
                      <div style={{
                        height: narrow ? 160 : 306, borderRadius: 16, border: '1px solid var(--rule)',
                        display: 'flex', alignItems: 'flex-end', padding: 12, position: 'relative', overflow: 'hidden',
                        backgroundImage: primary
                          ? `url(${primary})`
                          : plateFill(d.hue),
                        backgroundSize: 'cover', backgroundPosition: 'center top'
                      }}>
                      {gallery.length === 0 && (
                        <span style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', background: 'transparent', padding: '5px 8px', borderRadius: 6 }}>
                          No picture yet
                        </span>
                      )}
                      {d.selfTag && (
                        <span style={{
                          position: 'absolute', top: 10, right: 10, fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)',
                          letterSpacing: '0.01em', color: 'var(--accent-ink)', background: ACCENT, padding: '4px 8px', borderRadius: 4
                        }}>this is me</span>
                      )}
                    </div>
                    <CharacterPortraitTools
                      key={d.id}
                      character={d}
                      world={world ?? null}
                      onSaved={(saved) => patchFor(d.id, saved)}
                    />
                  </>
                );
              })()}
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Mono style={{ fontSize: 'var(--text-xs)' }}>color</Mono>
                  <input
                    type="range" min={0} max={359} value={d.hue}
                    onChange={(e) => patch({ hue: Number(e.target.value) })}
                    style={{ padding: 0, height: 4 }}
                  />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <button
                      className="btn-ghost" style={{ fontSize: 'var(--text-xs)', padding: '6px 12px' }}
                      disabled={fleshBusy} onClick={() => void fleshOut()}
                    >{fleshBusy ? 'Writing…' : 'Draft it for me'}</button>
                    {undoSnapshot && (
                      <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} onClick={undoFleshOut}>undo</button>
                    )}
                    <RedraftButton
                      key={d.id}
                      worldId={world.id}
                      what={d.name ? `${d.name}’s sheet` : 'this sheet'}
                      disabled={fleshBusy}
                      before={flushNow}
                      after={reloadDraft}
                      run={(opts) => redraftCharacter(world.id, d.id, opts)}
                    />
                  </div>
                  {fleshBusy && <Spinner label="Writing a first draft…" />}
                  {fleshError && <ErrorNote error={fleshError} onDismiss={() => setFleshError('')} />}
                </div>
                {world && (
                  <WorldChangeBox
                    key={d.id}
                    worldId={world.id}
                    scope={{ kind: 'character', id: d.id }}
                    title={`Suggest a change to ${d.name.trim() || 'this person'}`}
                    placeholder="e.g. Make her secretly in debt to the harbour guild."
                    onApplied={() => void reloadDraft()}
                  />
                )}
                {!d.isPlayer && (
                  <button
                    className="btn-quiet" style={{ alignSelf: 'flex-start', fontSize: 'var(--text-xs)' }}
                    onClick={() => void toggleSelfTag()}
                  >{d.selfTag ? 'This is me (undo)' : 'This is me'}</button>
                )}
                {!d.isPlayer && episode && (
                  <button
                    className="btn-quiet" style={{ alignSelf: 'flex-start', fontSize: 'var(--text-xs)' }}
                    onClick={() => void comeOrGo(d)}
                  >{episode.castIds.includes(d.id) ? 'In this chapter (remove)' : 'Add to this chapter'}</button>
                )}
                {!d.isPlayer && (
                  <button
                    className="btn-quiet" style={{ alignSelf: 'flex-start', fontSize: 'var(--text-xs)' }}
                    onClick={() => setConfirmRemove(true)}
                  >remove from world</button>
                )}
                {confirmRemove && d && !d.isPlayer && (
                  <ConfirmBar
                    title={`Remove ${d.name || 'this character'} from the world?`}
                    body="This cannot be undone."
                    confirmLabel="Remove"
                    onCancel={() => setConfirmRemove(false)}
                    onConfirm={() => {
                      setConfirmRemove(false);
                      const removed = d;
                      discardAutosave(removed.id);
                      void (async () => {
                        const saved = await safeWrite(async () => {
                          await deleteCharacter(removed.worldId, removed.id);
                          // Their pages stay, so the story is told not to bring them back from there.
                          await writeOut(removed.worldId, { id: removed.id, name: removed.name, aliases: removed.aliases, role: removed.role });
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
              </div>

              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 20 }}>
                <div>
                  <Mono style={{ letterSpacing: '0.01em', marginBottom: 8 }}>{d.isPlayer ? 'the player' : 'character'}</Mono>
                  <input
                    value={d.name} onChange={(e) => patch({ name: e.target.value })} placeholder="Name"
                    className="serif"
                    style={{ fontWeight: 300, fontSize: narrow ? 'var(--text-2xl)' : 'var(--text-display)', color: 'var(--ink-heading)', lineHeight: 1.08, background: 'transparent', border: 0, padding: 0, borderRadius: 0 }}
                  />
                  <input
                    value={d.role} onChange={(e) => patch({ role: e.target.value })}
                    placeholder="role · relation to the protagonist"
                    style={{ fontSize: 'var(--text-sm)', color: 'var(--paper)', marginTop: 8, background: 'transparent', border: 0, padding: 0, borderRadius: 0 }}
                  />
                  {!d.isPlayer && (
                    <div style={{ marginTop: 14 }}>
                      <StoryWeightPicker value={d.importance} onChange={(importance) => patch({ importance })} />
                    </div>
                  )}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 11 }}>
                  {([
                    ['current goal', d.state.goal, (v: string) => patch({ state: { ...d.state, goal: v } })],
                    ['emotional state', d.state.emotion, (v: string) => patch({ state: { ...d.state, emotion: v } })],
                    ['location', d.state.location, (v: string) => patch({ state: { ...d.state, location: v } })],
                    ['condition', d.state.condition, (v: string) => patch({ state: { ...d.state, condition: v } })],
                    ['wearing now', d.state.wearing ?? '', (v: string) => patch({ state: { ...d.state, wearing: v } })]
                  ] as Array<[string, string, (v: string) => void]>).map(([k, v, set]) => (
                    <div key={k} className="craft-row" style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <Mono style={{ fontSize: 'var(--text-xs)', letterSpacing: '0.01em' }}>{k}</Mono>
                      <input
                        value={v} onChange={(e) => set(e.target.value)} placeholder="—"
                        style={{ fontSize: 'var(--text-sm)', background: 'transparent', border: 0, padding: 0, borderRadius: 0, color: 'var(--ink-heading)' }}
                      />
                    </div>
                  ))}
                </div>
                <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.5, color: 'var(--ink-muted)' }}>
                  Live state updates lightly mid-episode and fully at wrap. Voice, anchors, and psyche stay who they are.
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--rule)', marginBottom: 24, flexWrap: 'wrap', overflowX: 'auto' }}>
              {TABS.map(([id, label]) => (
                <button key={id} onClick={() => setTab(id)} style={{
                  border: 0, background: 'transparent',
                  color: tab === id ? 'var(--ink-heading)' : 'var(--ink-muted)',
                  borderBottom: `2px solid ${tab === id ? ACCENT : 'transparent'}`,
                  padding: '10px 14px', fontSize: 'var(--text-sm)', fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap'
                }}>{label}</button>
              ))}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
              {tab === 'profile' && <CharacterProfile c={d} cast={cast} onEdit={setTab} />}
              {tab === 'persona' && (
                <>
                  <Field label="Who they are" note="prose, not bullet points — this is the core of the sheet">
                    <textarea rows={4} value={d.summary} onChange={(e) => patch({ summary: e.target.value })}
                      className="serif" style={{ fontSize: 'var(--text-base)', lineHeight: 1.7 }} />
                  </Field>
                  <Field label="Age / read"><input value={d.age} onChange={(e) => patch({ age: e.target.value })} placeholder="Late thirties. Tired in a competent way." /></Field>
                  <Field label="Pronouns" note="how the story refers to them. Leave blank and nobody will guess.">
                    <input value={d.pronouns ?? ''} onChange={(e) => patch({ pronouns: e.target.value })} placeholder="she/her, he/him, they/them" />
                  </Field>
                  <Field label="Also answers to" note="nicknames and roles they answer to — one per line. Mom, Red, Registrar.">
                    <textarea
                      rows={2}
                      value={(d.aliases ?? []).join('\n')}
                      onChange={(e) => patch({ aliases: e.target.value.split('\n') })}
                      onBlur={() => patch({
                        aliases: (d.aliases ?? []).map((l) => l.trim()).filter(Boolean)
                      })}
                      placeholder={'Registrar\nRed'}
                    />
                  </Field>
                  <AppearanceFields
                    key={`${d.id}-looks`}
                    appearance={d.appearance}
                    looks={d.looks}
                    age={d.age}
                    role={d.role}
                    mature={!!world?.ai.mature}
                    onCommit={(next) => patch(next)}
                  />
                  <Field label="Mannerisms" note="recurring physical habits the narrator weaves in — never all at once">
                    <textarea rows={2} value={d.mannerisms ?? ''} onChange={(e) => patch({ mannerisms: e.target.value })}
                      placeholder="Cracks her knuckles one at a time when stalling. Never sits with her back to a door." />
                  </Field>
                  <Field label="Backstory" note="informs behaviour; the narrator reveals it only in earned fragments">
                    <textarea rows={4} value={d.backstory ?? ''} onChange={(e) => patch({ backstory: e.target.value })}
                      placeholder="Where they come from, what it cost, and what they had to become to survive it." />
                  </Field>
                </>
              )}

              {tab === 'voice' && (
                <>
                  <Field label="How they speak" note="stable identity — cadence stays even as goals and mood shift">
                    <textarea rows={3} value={d.speechStyle} onChange={(e) => patch({ speechStyle: e.target.value })}
                      placeholder="Clipped. Rarely finishes a thought aloud if a look will do it." />
                  </Field>
                  <Field label="Example lines" note="2–4 sample lines in their voice — one per line; models imitate rhythm, not copy">
                    <textarea
                      rows={4}
                      value={d.exampleLines.join('\n')}
                      onChange={(e) => patch({ exampleLines: e.target.value.split('\n') })}
                      onBlur={() => patch({
                        exampleLines: d.exampleLines.map((l) => l.trim()).filter(Boolean)
                      })}
                      placeholder={'Then write it again, and put your own name on it.\nThe ledger doesn\u2019t care what I believe.'}
                    />
                  </Field>
                </>
              )}

              {tab === 'psyche' && (
                <>
                  {d.isPlayer && (
                    <PlayerGoalsEditor
                      goals={d.goals}
                      canDraft={!!world}
                      onChange={(goals) => patch({ goals })}
                      onDraftGoals={world ? () => draftPlayerGoals(world, d, cast) : undefined}
                      onDraftMeanings={world ? (goal, replace) => draftGoalMeanings(world, goal, { replace }) : undefined}
                    />
                  )}
                  <Field label="Traits"><textarea rows={2} value={d.traits} onChange={(e) => patch({ traits: e.target.value })} placeholder="Precise, unhurried, quietly territorial." /></Field>
                  <Field label="Desires" note="what they pursue — this is what makes them proactive">
                    <textarea rows={2} value={d.desires} onChange={(e) => patch({ desires: e.target.value })} />
                  </Field>
                  <Field label="Life lately" note="what's going on with them: work, a worry, news they heard, a hobby. The small things they bring up">
                    <textarea rows={2} value={d.lifeNow ?? ''} onChange={(e) => patch({ lifeNow: e.target.value })} placeholder="Pulling doubles at the hospital; the dog's limp is back; heard the co-op might sell." />
                  </Field>
                  <Field label="Fears"><textarea rows={2} value={d.fears} onChange={(e) => patch({ fears: e.target.value })} /></Field>
                  <Field label="Flaws" note="believable contradiction beats likability">
                    <textarea rows={2} value={d.flaws} onChange={(e) => patch({ flaws: e.target.value })} />
                  </Field>
                  {!d.isPlayer && world && intimateAllowed(world, d) && (
                    <Field label="Love and sex" note="who they're drawn to, how they flirt, what they like. Adults in adult worlds only">
                      <textarea rows={3} value={d.intimacy ?? ''} onChange={(e) => patch({ intimacy: e.target.value })} placeholder="Flirts by arguing. Likes to be chased, hates being rushed. Has been single for two years and says it suits her." />
                    </Field>
                  )}
                </>
              )}

              {tab === 'secrets' && (
                <>
                  <Field label="Secrets they carry" note="they may act on these; they never announce them">
                    <textarea rows={3} value={d.secrets} onChange={(e) => patch({ secrets: e.target.value })} />
                  </Field>
                  <div className="craft-row" style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>Must not know yet</div>
                    <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.6, color: 'var(--ink-muted)' }}>
                      Plot knowledge this character is walled off from. The narrator will never let them learn,
                      reference, or act on any of it until you remove it from this box.
                    </div>
                    <textarea rows={3} value={d.mustNotKnow} onChange={(e) => patch({ mustNotKnow: e.target.value })}
                      placeholder="e.g. That Ivo took guild money to cover the debt." />
                  </div>
                </>
              )}

              {tab === 'relations' && messagesBeta && !d.isPlayer && (
                <div className="craft-row flex items-center gap-2.5 px-4 py-3">
                  <Toggle
                    on={hasTheirNumber(d, cast.find((c) => c.isPlayer))}
                    label="In your phone"
                    onClick={() => patch({ inPhone: !hasTheirNumber(d, cast.find((c) => c.isPlayer)) })}
                  />
                  <span className="text-sm">In your phone</span>
                  <span className="text-xs text-fg-muted">You can text them. Swapping numbers in the story turns this on.</span>
                </div>
              )}
              {tab === 'relations' && (
                <RelationsEditor
                  character={d}
                  cast={cast}
                  world={world ?? null}
                  narrow={narrow}
                  onChange={(relationships) => {
                    const ids = cast.map((c) => c.id);
                    patch({ relationships: normalizeRelationships(relationships, ids, d.id) });
                  }}
                  onSelectCharacter={(id) => setSelectedId(id)}
                  onFleshOut={async () => {
                    setFleshBusy(true);
                    setFleshError('');
                    try {
                      const next = await fleshOutRelationships(world ?? null, d, cast);
                      setUndoSnapshot(draft);
                      const ids = cast.map((c) => c.id);
                      patch(withCharacterMarks(d, { relationships: normalizeRelationships(next, ids, d.id) }));
                    } catch (e) {
                      setFleshError(formatUserError(e));
                    } finally {
                      setFleshBusy(false);
                    }
                  }}
                  fleshBusy={fleshBusy}
                  redraft={
                    <RedraftButton
                      key={d.id}
                      worldId={world.id}
                      what={d.name ? `${d.name}’s ties` : 'these ties'}
                      disabled={fleshBusy}
                      before={flushNow}
                      after={reloadDraft}
                      run={(opts) => redraftTies(world.id, d.id, opts)}
                    />
                  }
                />
              )}

              {tab === 'anchors' && (
                <div className="craft-row" style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div style={{ width: 6, height: 6, borderRadius: '50%', background: ACCENT }} />
                    <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>Behaviour anchors</div>
                    <div style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', marginLeft: 'auto' }}>
                      what keeps them human
                    </div>
                  </div>
                  <div style={{ fontSize: 'var(--text-sm)', lineHeight: 1.65, color: 'var(--ink-muted)' }}>
                    Hard rules, rendered as a non-negotiable block when this character is in the chapter.
                    One per line.
                  </div>
                  <textarea
                    rows={5}
                    value={d.anchors.join('\n')}
                    onChange={(e) => patch({ anchors: e.target.value.split('\n') })}
                    onBlur={() => patch({
                      anchors: d.anchors.map((l) => l.trim()).filter(Boolean)
                    })}
                    placeholder={'Never lies in writing. Will omit, will refuse, will not falsify.\nDoes not warm to you quickly. Trust moves one notch per chapter at most.'}
                  />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {d.anchors.filter((a) => a.trim()).map((a, i) => (
                      <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 'var(--text-sm)', lineHeight: 1.5, color: 'var(--ink-heading)' }}>
                        <span style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', color: ACCENT, paddingTop: 3 }}>
                          {String(i + 1).padStart(2, '0')}
                        </span>
                        <span>{a}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tab === 'memory' && (
                <>
                  <MemoriesEditor character={cast.find((c) => c.id === d.id) ?? d} onError={setError} />
                  <Field label="Carries" note="things that matter: a key, a letter, a keepsake. The story moves them as they change hands">
                    <Things world={world} only={d.id} hasAI={false} />
                  </Field>
                </>
              )}

              {tab === 'ai' && (
                <Field label="Custom AI instructions" note="verbatim when this character is in the chapter">
                  <textarea
                    rows={5} value={d.customInstructions}
                    onChange={(e) => patch({ customInstructions: e.target.value })}
                    placeholder="Anything the structured fields don't cover: how they fight, what they do when bored, a verbal tic, a rule for how they treat strangers…"
                  />
                </Field>
              )}
            </div>
          </>
        )}
      </div>
    </ThemeScope>
  );
}

function RelationsEditor({
  character, cast, world, narrow, onChange, onSelectCharacter, onFleshOut, fleshBusy, redraft
}: {
  character: Character;
  cast: Character[];
  world: World | null;
  narrow: boolean;
  onChange: (r: Relationship[]) => void;
  onSelectCharacter: (id: string) => void;
  onFleshOut: () => Promise<void>;
  fleshBusy: boolean;
  /** Redraft the AI's ties, beside the fill button. */
  redraft?: ReactNode;
}) {
  const [mode, setMode] = useState<RelationshipMapMode | 'list'>('map');
  const [focusTargetId, setFocusTargetId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [draftingId, setDraftingId] = useState<string | null>(null);
  const utilityModel = useSettings((s) => s.utilityModel);
  const proseModel = useSettings((s) => s.proseModel);
  const hasModel = !!resolveModel(utilityModel ?? proseModel);
  const characterRef = useRef(character);
  characterRef.current = character;
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const others = cast.filter((c) => c.id !== character.id);
  const available = unlinkedOthers(character, cast);
  const inbound = inboundFor(character.id, cast);

  useEffect(() => {
    if (!focusTargetId) return;
    const el = cardRefs.current[focusTargetId];
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [focusTargetId, character.relationships]);

  const setRels = (rels: Relationship[]) => onChange(rels);

  const draftMarks = async (rel: Relationship, replace: boolean) => {
    if (!world) return authoredMarks(rel.marks);
    const player = cast.find((person) => person.isPlayer);
    if (!player) return authoredMarks(rel.marks);
    setDraftingId(rel.targetId);
    try {
      return await draftBondMeanings(world, characterRef.current, player, { ...rel, track: true }, { replace });
    } finally {
      setDraftingId(null);
    }
  };

  const toggleTrack = (rel: Relationship) => {
    const next = withBondTracked(rel, !rel.track);
    onChange(upsertLink(character.relationships, next));
    if (!hasModel || rel.track || authoredMarks(rel.marks).length > 0) return;
    void (async () => {
      try {
        const marks = await draftMarks(next, false);
        const current = characterRef.current;
        const row = current.relationships.find((edge) => edge.targetId === rel.targetId);
        if (!row?.track || authoredMarks(row.marks).length > 0 || marks.length === 0) return;
        onChange(upsertLink(current.relationships, { ...row, marks }));
      } catch (e) {
        setNotice(formatUserError(e));
      }
    })();
  };

  const updateByTarget = (targetId: string, p: Partial<Relationship>) => {
    const cur = character.relationships.find((r) => r.targetId === targetId);
    if (!cur) return;
    setRels(upsertLink(character.relationships, { ...cur, ...p, targetId }));
  };

  const add = () => {
    if (available.length === 0) return;
    setRels(upsertLink(character.relationships, {
      targetId: available[0].id, kind: 'ally', note: ''
    }));
    setFocusTargetId(available[0].id);
  };

  const addReverseOnThem = async (target: Character, fromRel: Relationship) => {
    if (hasLink(target.relationships, character.id)) {
      setNotice(`${target.name || 'They'} already link back.`);
      return;
    }
    const ids = cast.map((c) => c.id);
    const next = normalizeRelationships(
      upsertLink(target.relationships, {
        targetId: character.id,
        kind: suggestInverseKind(fromRel.kind),
        note: fromRel.note
      }),
      ids,
      target.id
    );
    await db.characters.update(target.id, { relationships: next, updatedAt: Date.now() });
    setNotice(`Added reverse on ${target.name || 'them'}.`);
  };

  const addReverseHere = (from: Character, theirRel: Relationship) => {
    if (hasLink(character.relationships, from.id)) return;
    setRels(upsertLink(character.relationships, {
      targetId: from.id,
      kind: suggestInverseKind(theirRel.kind),
      note: theirRel.note
    }));
    setFocusTargetId(from.id);
    setNotice(`Added outbound link to ${from.name || 'them'}.`);
  };

  const showMap = mode === 'map' || mode === 'web';
  // On phone, keep the editor under Map/Web so every feature stays reachable without mode juggling.
  const showEditor = mode === 'list' || mode === 'map' || narrow;

  return (
    <div style={{
      display: 'flex', flexDirection: 'column', gap: 16,
      paddingBottom: narrow ? 24 : 0
    }}>
      <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.6, color: 'var(--ink-muted)' }}>
        Outbound links from <strong style={{ color: 'var(--paper)', fontWeight: 600 }}>{character.name || 'this character'}</strong>.
        Map shows the web; dashed edges are inbound-only. The cast card named “you” is the story protagonist — not you the author.
      </div>

      <div style={{
        display: 'flex', flexDirection: 'column', gap: 10,
        ...(narrow ? {
          position: 'sticky' as const,
          top: 0,
          zIndex: 5,
          margin: '0 -4px',
          padding: '8px 4px 10px',
          background: 'transparent',
          
          borderBottom: '1px solid var(--rule)'
        } : {})
      }}>
        <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center' }}>
          {([
            ['map', 'Map'] as const,
            ['web', 'Web'] as const,
            ['list', 'List'] as const
          ]).map(([id, label]) => (
            <Chip key={id} active={mode === id} onClick={() => setMode(id)}>{label}</Chip>
          ))}
        </div>
        <button
          className="btn-ghost"
          style={{ width: narrow ? '100%' : undefined, alignSelf: narrow ? 'stretch' : 'flex-start', fontSize: 'var(--text-xs)', minHeight: 44 }}
          disabled={fleshBusy || others.length === 0}
          onClick={() => void onFleshOut()}
        >
          {fleshBusy ? 'Filling in relationships…' : 'Fill in relationships'}
        </button>
        {redraft}
      </div>

      {notice && (
        <div style={{
          fontSize: 'var(--text-xs)', color: 'var(--paper)',
          border: `1px solid ${ACCENT_RGBA.a35}`, borderRadius: 6, padding: '10px 12px',
          background: ACCENT_RGBA.a08, display: 'flex', gap: 10
        }}>
          <span style={{ flex: 1 }}>{notice}</span>
          <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)', minHeight: 40 }} onClick={() => setNotice('')}>×</button>
        </div>
      )}

      {showMap && others.length > 0 && (
        <RelationshipMap
          mode={mode === 'web' ? 'web' : 'map'}
          subject={character}
          cast={cast}
          narrow={narrow}
          onSelectCharacter={(id) => {
            if (id === character.id) return;
            onSelectCharacter(id);
          }}
          onFocusEdge={(targetId) => {
            setMode('map');
            setFocusTargetId(targetId);
          }}
        />
      )}

      {others.length === 0 && (
        <div style={{ fontSize: 'var(--text-xs)', opacity: 0.5 }}>Add another cast member to map relationships.</div>
      )}

      {showEditor && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Mono style={{ fontSize: 'var(--text-xs)' }}>outbound from {character.name || 'subject'}</Mono>
          {character.relationships.map((r) => {
            const target = cast.find((c) => c.id === r.targetId);
            const kindIsPreset = KIND_PRESETS.includes(r.kind as typeof KIND_PRESETS[number]);
            const hot = focusTargetId === r.targetId;
            return (
              <div
                key={r.targetId}
                ref={(el) => { cardRefs.current[r.targetId] = el; }}
                className="craft-row"
                style={{
                  padding: narrow ? 14 : 14, display: 'flex', flexDirection: 'column', gap: 10,
                  border: hot ? `1px solid ${ACCENT_RGBA.a45}` : undefined
                }}
              >
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                  <select
                    value={r.targetId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      if (nextId === r.targetId) return;
                      if (hasLink(character.relationships, nextId)) return;
                      const nextTarget = cast.find((person) => person.id === nextId);
                      const moved = { ...r, targetId: nextId };
                      setRels(
                        upsertLink(
                          removeLink(character.relationships, r.targetId),
                          nextTarget?.isPlayer ? moved : withBondTracked(moved, false)
                        )
                      );
                      setFocusTargetId(nextId);
                    }}
                    style={{ width: narrow ? '100%' : 'auto', minWidth: 140, minHeight: 44 }}
                  >
                    {target && <option value={target.id}>{target.name || 'unnamed'}</option>}
                    {available.map((c) => (
                      <option key={c.id} value={c.id}>{c.name || 'unnamed'}</option>
                    ))}
                  </select>
                  <button
                    className="btn-quiet"
                    style={{ marginLeft: narrow ? 0 : 'auto', fontSize: 'var(--text-xs)', minHeight: 44 }}
                    onClick={() => setRels(removeLink(character.relationships, r.targetId))}
                  >remove</button>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {KIND_PRESETS.map((k) => (
                    <Chip key={k} active={r.kind === k} onClick={() => updateByTarget(r.targetId, { kind: k })}>
                      {k}
                    </Chip>
                  ))}
                  <Chip
                    active={!kindIsPreset}
                    onClick={() => {
                      if (kindIsPreset) updateByTarget(r.targetId, { kind: 'linked' });
                    }}
                  >custom</Chip>
                </div>
                {!kindIsPreset && (
                  <input
                    value={r.kind}
                    onChange={(e) => updateByTarget(r.targetId, { kind: e.target.value })}
                    onBlur={() => setRels(trimRelationships(character.relationships))}
                    placeholder="custom kind…"
                    style={{ width: '100%', maxWidth: narrow ? '100%' : 220, minHeight: 44 }}
                  />
                )}
                <input
                  value={r.note}
                  onChange={(e) => updateByTarget(r.targetId, { note: e.target.value })}
                  onBlur={() => setRels(trimRelationships(character.relationships))}
                  placeholder="the history between them, one line"
                  style={{ minHeight: 44 }}
                />
                {target?.isPlayer && !character.isPlayer && (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <Toggle on={!!r.track} label="Track this bond" onClick={() => toggleTrack(r)} />
                      <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>Track this bond</span>
                    </div>
                    {r.track && (
                      <BondTrackBlock
                        rel={r}
                        canDraft={!!world && hasModel && draftingId !== r.targetId}
                        onChange={(next) => onChange(upsertLink(character.relationships, next))}
                        onDraft={(replace) => draftMarks(r, replace)}
                      />
                    )}
                  </>
                )}
                {target && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)', minHeight: 44 }} onClick={() => onSelectCharacter(target.id)}>
                      Open {target.name || 'them'}
                    </button>
                    {!hasLink(target.relationships, character.id) ? (
                      <button
                        className="btn-quiet"
                        style={{ fontSize: 'var(--text-xs)', minHeight: 44 }}
                        onClick={() => void addReverseOnThem(target, r)}
                      >
                        Add reverse on them
                      </button>
                    ) : (
                      <span style={{ fontSize: 'var(--text-xs)', opacity: 0.45, alignSelf: 'center' }}>they link back</span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {available.length > 0 ? (
            <div><Chip onClick={add}>+ add relationship</Chip></div>
          ) : character.relationships.length > 0 ? (
            <div style={{ fontSize: 'var(--text-xs)', opacity: 0.45 }}>Linked to everyone in the cast.</div>
          ) : null}
        </div>
      )}

      {!narrow && mode === 'web' && character.relationships.length > 0 && (
        <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)', alignSelf: 'flex-start' }} onClick={() => setMode('list')}>
          Edit outbound list
        </button>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Mono style={{ fontSize: 'var(--text-xs)' }}>linked from · inbound</Mono>
        {inbound.length === 0 && (
          <div style={{ fontSize: 'var(--text-xs)', opacity: 0.45 }}>No one links here yet.</div>
        )}
        {inbound.map(({ from, rel }) => (
          <div key={from.id} className="craft-row" style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-heading)' }}>
              <strong>{from.name || 'unnamed'}</strong>
              <span style={{ opacity: 0.55 }}> · {rel.kind}</span>
            </div>
            {rel.note && (
              <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.5, color: 'var(--ink-muted)' }}>{rel.note}</div>
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)', minHeight: 44 }} onClick={() => onSelectCharacter(from.id)}>
                Open
              </button>
              {!hasLink(character.relationships, from.id) && (
                <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)', minHeight: 44 }} onClick={() => addReverseHere(from, rel)}>
                  Add reverse here
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
