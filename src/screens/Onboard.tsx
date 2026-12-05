import { useLiveQuery } from 'dexie-react-hooks';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ChangeEvent, type MutableRefObject } from 'react';
import {
  askWorldQuestions, draftColdOpenNarration, draftGoalMeanings, draftPlayerGoals, fleshOutCharacter, fleshOutLocation,
  fleshOutNarratorRules, fleshOutPremise, fleshOutRelationships, fleshOutWorldEverything,
  fleshOutWorldLore, fleshSectionsToRun, seedBlankResidentLocations, seedOpeningMemory,
  THIN_SEED_CHARS, worldAnswersText, type WorldSeedHints
} from '../ai/engine';
import { characterImportance } from '../ai/characterWeight';
import { PlayerGoalsEditor, WorldBondPaceChips } from '../components/BondScores';
import { CharacterPortraitTools } from '../components/CharacterPortraitTools';
import { AppearanceFields } from '../components/AppearanceFields';
import { StoryWeightPicker } from '../components/StoryWeightPicker';
import { PlacePhotoTools } from '../components/PlacePhotoTools';
import { PlaceSettingFields } from '../components/PlaceSettingFields';
import { StartDateFields } from '../components/StoryDateFields';
import { placeWhereLine, removePlace, setScenePlace } from '../places';
import { db, deleteWorld, recordTombstones, safeWrite } from '../db';
import { formatUserError } from '../errors';
import { normalizeRelationships, pruneRelationshipsToCast } from '../relationships';
import { useApp } from '../store/app';
import { resolveModel, useSettings } from '../store/settings';
import type { Character, CharacterState, Episode, Location, Season, World, WorldAISettings } from '../types';
import { characterAvatarStyle } from '../ui/avatar';
import { Bar, Chip, ErrorNote, Field, Spinner, Toggle, editorsStacked, useViewport } from '../ui/bits';
import { avatarStyle, ACCENT } from '../ui/theme';
import { LegalLinks } from './Legal';
import {
  applyStanceToAi, characterPortraits, createWorld, DEFAULT_AI, emptyCharacter, emptyLocation,
  evaluateWorldWriteReady, shapeTagFor,
  stanceFromShapeIndex, STORY_STANCES, worldWriteReady
} from '../worldOps';

type CharacterSheetPatch = Omit<Partial<Character>, 'state'> & {
  state?: Partial<CharacterState>;
};

const SheetFlushContext = createContext<MutableRefObject<Set<() => void>> | null>(null);

/** Cast/place counts for bulk flesh-out, tuned by story shape. */
function rosterTargets(shapeIndex: number): { characters: number; locations: number } {
  if (shapeIndex === 1) return { characters: 5, locations: 4 }; // wander
  if (shapeIndex === 2) return { characters: 3, locations: 2 }; // intimate
  return { characters: 4, locations: 3 };
}

const SEED_KINDS = [
  { label: 'A place', line: 'Somewhere with its own weather and its own rules.' },
  { label: 'A rule', line: 'Something in this world cannot be undone.' },
  { label: 'A situation', line: 'What is true as it opens.' },
  { label: 'Notes I already have', line: 'Paste a paragraph of notes — it gets read into a world.' }
];

const LANES = [
  {
    label: 'Step by step',
    line: 'Shape, seed, voice, you, people, place, memory — you write each one. AI drafts a section only when you ask.'
  },
  {
    label: 'From an idea',
    line: 'Start from a paragraph you write. The same sections follow, and each one stays yours to edit.'
  }
];


/** A not-yet-persisted world shape, just enough context for AI drafting before the world exists in the DB. */
/** The creator's questions about a thin seed, each with a suggested answer the person can keep or change. */
function QuestionsPanel(props: {
  questions: Array<{ question: string; answer: string }>;
  busy: boolean;
  onChange: (next: Array<{ question: string; answer: string }>) => void;
  onUse: () => void;
  onSkip: () => void;
}) {
  const { questions, busy, onChange, onUse, onSkip } = props;
  return (
    <div className="craft-row" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ink-heading)' }}>A few questions first</div>
      <div style={{ fontSize: 12.5, lineHeight: 1.55, color: 'var(--ink-muted)' }}>
        Your answers shape the world. Each has a suggestion; keep it, change it, or clear it.
      </div>
      {questions.map((q, i) => (
        <Field key={i} label={q.question}>
          <input
            value={q.answer}
            onChange={(e) => onChange(questions.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)))}
          />
        </Field>
      ))}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn-ghost" disabled={busy} onClick={onUse}>Fill in with these answers</button>
        <button className="btn-quiet" disabled={busy} onClick={onSkip}>Skip the questions</button>
      </div>
    </div>
  );
}

function previewWorld(title: string, seed: string, ai: WorldAISettings, storyStance?: World['storyStance']): World {
  return {
    id: '', title: title || 'Untitled world', line: seed.slice(0, 140), bible: seed,
    hue: 0, visibility: 'private', ai, storyStance, proseModel: null, utilityModel: null, imageModel: null,
    activeSeasonId: null, calendar: { currentDay: 1, system: '', weekdays: undefined, dayOneWeekday: 0, episodeAdvanceDays: 1 }, createdAt: 0, updatedAt: 0
  };
}

/** A not-yet-persisted season shape, just enough context for premise flesh-out before the season is saved. */
function previewSeason(premise: string): Season {
  return { id: '', worldId: '', number: 1, title: '', premise, timeGap: null, bible: null, status: 'active', createdAt: 0 };
}

function shapeTag(shapeIndex: number): string {
  return shapeTagFor(stanceFromShapeIndex(shapeIndex));
}

async function episodeForWorld(worldId: string, cached?: Episode) {
  return cached ?? (await db.episodes.where('worldId').equals(worldId).first());
}

export function Onboard() {
  const { band } = useViewport();
  const narrow = editorsStacked(band);
  const { go, openWorld, goCast, goLocations } = useApp();
  const matureDefault = useSettings((s) => s.matureDefault);
  const proseModel = useSettings((s) => s.proseModel);
  const utilityModel = useSettings((s) => s.utilityModel);

  const [step, setStep] = useState(0);
  const [lane, setLane] = useState(0); // 0 = Step by step, 1 = From an idea
  const [shape, setShape] = useState(0);
  const [seedKind, setSeedKind] = useState(0);
  const [seed, setSeed] = useState('');
  const [title, setTitle] = useState('');
  const [premise, setPremise] = useState('');
  const [ai, setAi] = useState<WorldAISettings>(() => ({ ...DEFAULT_AI, mature: matureDefault }));
  const [castName, setCastName] = useState('');
  const [castNotes, setCastNotes] = useState('');
  const [expandedCastId, setExpandedCastId] = useState<string | null>(null);
  const [placeName, setPlaceName] = useState('');
  const [placeNotes, setPlaceNotes] = useState('');
  const [placeParentId, setPlaceParentId] = useState<string | null>(null);
  const [placeResidentIds, setPlaceResidentIds] = useState<string[]>([]);
  const [placeDismissed, setPlaceDismissed] = useState<string[]>([]);
  const placeDismissedById = useRef(new Map<string, string[]>());
  const [expandedPlaceId, setExpandedPlaceId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** The creator's questions about a thin seed. Null until asked; empty once skipped. */
  const [questions, setQuestions] = useState<Array<{ question: string; answer: string }> | null>(null);
  const [error, setError] = useState('');
  const [gateNote, setGateNote] = useState('');
  const [reviewBanner, setReviewBanner] = useState('');
  const writesRef = useRef<Set<Promise<void>>>(new Set());
  const patchChainRef = useRef<Map<string, Promise<void>>>(new Map());
  const flushesRef = useRef(new Set<() => void>());

  const trackWrite = (job: Promise<void>) => {
    writesRef.current.add(job);
    void job.finally(() => writesRef.current.delete(job));
    return job;
  };

  const enqueuePatch = (id: string, run: () => Promise<unknown>): Promise<void> => {
    const prev = patchChainRef.current.get(id) ?? Promise.resolve();
    const job = prev.then(run, run).then(() => undefined);
    patchChainRef.current.set(id, job);
    return trackWrite(job);
  };

  /** Save every open sheet box, including the one that still has the cursor. */
  const commitFocusedField = async () => {
    const el = document.activeElement;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.blur();
    flushesRef.current.forEach((flush) => flush());
    await Promise.all([...writesRef.current]);
  };

  // The world is created as soon as we leave step 1 — everything after that is a real, live record.
  const [worldId, setWorldId] = useState<string | null>(null);
  const [seasonId, setSeasonId] = useState<string | null>(null);

  const hasAI = !!resolveModel(utilityModel ?? proseModel);
  const ideaLane = lane === 1;
  const storyStance = stanceFromShapeIndex(shape);
  const premiseRequired = storyStance === 'longform';

  const characters = useLiveQuery(
    async () => (worldId ? db.characters.where('worldId').equals(worldId).toArray() : []),
    [worldId]
  ) ?? [];
  const player = characters.find((c) => c.isPlayer);
  const npcCast = characters.filter((c) => !c.isPlayer);
  const places = useLiveQuery(
    async () => (worldId ? db.locations.where('worldId').equals(worldId).toArray() : []),
    [worldId]
  ) ?? [];
  const episode = useLiveQuery(
    async () => (worldId ? db.episodes.where('worldId').equals(worldId).first() : undefined),
    [worldId]
  );
  const continuity = useLiveQuery(
    async () => (seasonId ? db.continuity.where('seasonId').equals(seasonId).toArray() : []),
    [seasonId]
  ) ?? [];
  const threads = useLiveQuery(
    async () => (seasonId
      ? db.threads.where('seasonId').equals(seasonId).filter((t) => t.status === 'open').toArray()
      : []),
    [seasonId]
  ) ?? [];
  const turnCount = useLiveQuery(
    async () => (episode ? db.turns.where('episodeId').equals(episode.id).count() : 0),
    [episode?.id]
  ) ?? 0;
  const season = useLiveQuery(
    async () => (seasonId ? db.seasons.get(seasonId) : undefined),
    [seasonId]
  );
  const worldRow = useLiveQuery(
    async () => (worldId ? db.worlds.get(worldId) : undefined),
    [worldId]
  );

  const ready = useMemo(
    () => evaluateWorldWriteReady({
      world: worldRow ?? (worldId ? previewWorld(title, seed, ai, stanceFromShapeIndex(shape)) : null),
      season: season ?? (seasonId ? previewSeason(premise) : null),
      episode,
      characters,
      locations: places,
      continuityCount: continuity.length
    }),
    [worldRow, worldId, title, seed, ai, shape, season, seasonId, premise, episode, characters, places, continuity.length]
  );

  const persistShape = (index: number) => {
    setShape(index);
    const stance = stanceFromShapeIndex(index);
    setAi((prev) => {
      const next = applyStanceToAi(prev, stance);
      if (worldId) {
        void safeWrite(
          () => db.worlds.update(worldId, { storyStance: stance, ai: next, updatedAt: Date.now() }),
          setError
        );
      }
      return next;
    });
  };

  // Typing saves after a short pause, and only the fields that changed, onto the
  // row as it is now. A background fill writing other AI fields is never overwritten.
  const aiPatchRef = useRef<Partial<WorldAISettings>>({});
  const aiTimerRef = useRef<number | null>(null);
  const premiseTimerRef = useRef<number | null>(null);
  const flushAiPatch = () => {
    if (aiTimerRef.current != null) window.clearTimeout(aiTimerRef.current);
    aiTimerRef.current = null;
    const patch = aiPatchRef.current;
    aiPatchRef.current = {};
    if (!worldId || Object.keys(patch).length === 0) return;
    void safeWrite(async () => {
      const row = await db.worlds.get(worldId);
      if (!row) return;
      await db.worlds.update(worldId, { ai: { ...row.ai, ...patch }, updatedAt: Date.now() });
    }, setError);
  };
  const patchAI = (p: Partial<WorldAISettings>) => {
    setAi((prev) => ({ ...prev, ...p }));
    if (!worldId) return;
    aiPatchRef.current = { ...aiPatchRef.current, ...p };
    if (aiTimerRef.current != null) window.clearTimeout(aiTimerRef.current);
    aiTimerRef.current = window.setTimeout(flushAiPatch, 400);
  };

  const setPremiseAndSave = (v: string) => {
    setPremise(v);
    if (!seasonId) return;
    if (premiseTimerRef.current != null) window.clearTimeout(premiseTimerRef.current);
    premiseTimerRef.current = window.setTimeout(() => {
      premiseTimerRef.current = null;
      void safeWrite(() => db.seasons.update(seasonId, { premise: v }), setError);
    }, 400);
  };

  /** "Fill in everything" in flight: Cancel aborts it. */
  const fleshAbortRef = useRef<AbortController | null>(null);
  /** Next is running: a second click must not create a second world. */
  const nextRunningRef = useRef(false);

  /** Current world state (title/seed/ai + who's already in it) shaped for AI context, live or not. */
  const worldContext = (): World => {
    const base = previewWorld(title.trim(), seed.trim(), ai, storyStance);
    const bits = [shapeTag(shape)];
    const castNames = npcCast.map((c) => c.name).filter(Boolean).join(', ');
    const placeNames = places.map((l) => l.name).filter(Boolean).join(', ');
    if (castNames) bits.push(`Cast already in this world: ${castNames}.`);
    if (placeNames) bits.push(`Places already in this world: ${placeNames}.`);
    return { ...base, bible: `${base.bible}\n\n${bits.join(' ')}`.trim() };
  };

  /** What the person started from, for the lore pass and the build. */
  const seedHints = (answered = questions): WorldSeedHints => ({
    seedKind: ideaLane ? 'An idea for a roleplay' : SEED_KINDS[seedKind]?.label,
    shape: shapeTag(shape),
    answers: answered ? worldAnswersText(answered) : ''
  });

  /** The world sheet as the person typed it: no shape tag or cast list folded into the bible. */
  const seedWorld = async (): Promise<World> => {
    const base = previewWorld(title.trim(), seed.trim(), ai, storyStance);
    const saved = worldId ? await db.worlds.get(worldId) : undefined;
    return saved ? { ...saved, title: base.title, bible: base.bible, ai } : base;
  };

  /** A thin seed gets a few questions first; their answers are canon for the bible. */
  const askQuestions = async () => {
    setBusy('Thinking of questions…');
    setError('');
    try {
      const asked = await askWorldQuestions(await seedWorld(), seedHints());
      setQuestions(asked.map((q) => ({ question: q.question, answer: q.suggestion })));
      return asked.length > 0;
    } catch (e) {
      setError(formatUserError(e));
      return false;
    } finally {
      setBusy(null);
    }
  };

  /** `answered` overrides the questions in state: an empty list skips them. */
  const fleshOutSeed = async (answered = questions) => {
    if (answered === null && seed.trim().length < THIN_SEED_CHARS) {
      if (await askQuestions()) return;
    }
    setBusy('Fleshing out the world…');
    setError('');
    try {
      const result = await fleshOutWorldLore(await seedWorld(), {}, seedHints(answered));
      setTitle(result.title);
      setSeed(result.bible);
      if (worldId) {
        const patch: Partial<World> = {
          title: result.title, line: result.line, bible: result.bible, aiDraft: result.aiDraft, updatedAt: Date.now()
        };
        if (result.calendarSystem) {
          const w = await db.worlds.get(worldId);
          if (w && !(w.calendar?.system ?? '').trim()) {
            patch.calendar = { ...w.calendar!, system: result.calendarSystem };
          }
        }
        void safeWrite(() => db.worlds.update(worldId, patch), setError);
      }
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setBusy(null);
    }
  };

  const fleshOutRules = async () => {
    setBusy('Fleshing out the rules…');
    setError('');
    try {
      const rules = await fleshOutNarratorRules(worldContext());
      patchAI({ narratorRules: rules });
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setBusy(null);
    }
  };

  const fleshOutPremiseField = async () => {
    setBusy('Fleshing out the premise…');
    setError('');
    try {
      const result = await fleshOutPremise(worldContext(), previewSeason(premise));
      setPremiseAndSave(result);
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setBusy(null);
    }
  };

  const fleshPlayer = async () => {
    if (!worldId || !player) return;
    setBusy('Fleshing you…');
    setError('');
    try {
      const cast = await db.characters.where('worldId').equals(worldId).toArray();
      const sheet = await fleshOutCharacter(worldContext(), player, cast);
      await db.characters.update(player.id, { ...sheet, isPlayer: true, updatedAt: Date.now() });
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setBusy(null);
    }
  };

  const patchCharacter = (id: string, p: CharacterSheetPatch, isPlayer = false) =>
    enqueuePatch(id, () => safeWrite(async () => {
      const row = await db.characters.get(id);
      if (!row) return;
      const { state, ...rest } = p;
      const next: Partial<Character> = { ...rest, updatedAt: Date.now() };
      if (state) next.state = { ...row.state, ...state };
      if (isPlayer || row.isPlayer) next.isPlayer = true;
      await db.characters.update(id, next);
    }, setError));

  const patchPlayer = (p: CharacterSheetPatch) => {
    if (!player) return Promise.resolve();
    return patchCharacter(player.id, p, true);
  };

  const patchPlace = (id: string, p: Partial<Location>) =>
    enqueuePatch(id, () => safeWrite(
      () => db.locations.update(id, { ...p, updatedAt: Date.now() }),
      setError
    ));

  const addCastPlain = async () => {
    if (!worldId) return;
    const name = castName.trim();
    const notes = castNotes.trim();
    if (!name && !notes) return;
    const c = emptyCharacter(worldId, { name: name || notes.slice(0, 40), summary: notes });
    const episodeId = episode?.id;
    await db.transaction('rw', db.characters, db.episodes, async () => {
      await db.characters.add(c);
      const ep = episodeId
        ? await db.episodes.get(episodeId)
        : await db.episodes.where('worldId').equals(worldId).first();
      if (ep && !ep.castIds.includes(c.id)) {
        await db.episodes.update(ep.id, { castIds: [...ep.castIds, c.id], updatedAt: Date.now() });
      }
    });
    setCastName('');
    setCastNotes('');
    setExpandedCastId(c.id);
  };

  const addCastGenerate = async () => {
    if (!worldId) return;
    const name = castName.trim();
    const notes = castNotes.trim();
    if (!name && !notes) return;
    setError('');
    // Saved before the model runs, so a timeout or error never loses what was typed.
    const draft = emptyCharacter(worldId, { name: name || notes.slice(0, 40), summary: notes });
    const episodeId = episode?.id;
    const saved = await safeWrite(async () => {
      await db.transaction('rw', db.characters, db.episodes, async () => {
        await db.characters.add(draft);
        const ep = episodeId
          ? await db.episodes.get(episodeId)
          : await db.episodes.where('worldId').equals(worldId).first();
        if (ep && !ep.castIds.includes(draft.id)) {
          await db.episodes.update(ep.id, { castIds: [...ep.castIds, draft.id], updatedAt: Date.now() });
        }
      });
      return true;
    }, setError);
    if (!saved) return;
    setCastName('');
    setCastNotes('');
    setExpandedCastId(draft.id);
    setBusy(`Fleshing ${draft.name || 'cast'}…`);
    try {
      const existingCast = await db.characters.where('worldId').equals(worldId).toArray();
      const sheet = await fleshOutCharacter(worldContext(), draft, existingCast);
      await db.characters.update(draft.id, { ...sheet, updatedAt: Date.now() });
    } catch (e) {
      setError(`${formatUserError(e)} ${draft.name || 'They'} was kept with what you typed — press Fill in with AI on the card to try again.`);
    } finally {
      setBusy(null);
    }
  };

  const removeCastEntry = async (id: string) => {
    if (!worldId) return;
    const row = characters.find((c) => c.id === id);
    await recordTombstones([{
      table: 'characters',
      id,
      worldId: row?.worldId ?? worldId,
      payload: row ?? { id }
    }]);
    await db.transaction('rw', db.characters, db.episodes, async () => {
      await db.characters.delete(id);
      const remaining = (await db.characters.where('worldId').equals(worldId).toArray())
        .filter((c) => c.id !== id);
      const pruned = pruneRelationshipsToCast(remaining);
      const now = Date.now();
      for (const c of pruned) {
        const before = remaining.find((x) => x.id === c.id);
        if (!before) continue;
        if (JSON.stringify(before.relationships) !== JSON.stringify(c.relationships)) {
          await db.characters.update(c.id, { relationships: c.relationships, updatedAt: now });
        }
      }
      const episodes = await db.episodes.where('worldId').equals(worldId).toArray();
      for (const ep of episodes) {
        if (!ep.castIds.includes(id)) continue;
        await db.episodes.update(ep.id, {
          castIds: ep.castIds.filter((cid) => cid !== id),
          updatedAt: now
        });
      }
    });
  };

  const toggleSelfTag = async (id: string) => {
    const c = characters.find((x) => x.id === id);
    if (!c) return;
    const next = !c.selfTag;
    if (next) {
      const others = characters.filter((x) => x.id !== id && x.selfTag);
      await Promise.all(others.map((x) => db.characters.update(x.id, { selfTag: false, updatedAt: Date.now() })));
    }
    await db.characters.update(id, { selfTag: next, updatedAt: Date.now() });
  };

  const addPlacePlain = async () => {
    if (!worldId) return;
    const name = placeName.trim();
    const notes = placeNotes.trim();
    if (!name && !notes) return;
    const l = emptyLocation(worldId, {
      name: name || notes.slice(0, 40),
      summary: notes,
      parentId: placeParentId,
      residentIds: placeResidentIds
    });
    const saved = await safeWrite(async () => {
      await db.locations.add(l);
      await linkFirstPlace(l.id);
      return true;
    }, setError);
    if (!saved) return;
    setPlaceName('');
    setPlaceNotes('');
    setPlaceParentId(null);
    setPlaceResidentIds([]);
    setPlaceDismissed([]);
    setExpandedPlaceId(l.id);
    await seedBlankResidentLocations(l.residentIds, l.name);
  };

  const addPlaceGenerate = async () => {
    if (!worldId) return;
    const name = placeName.trim();
    const notes = placeNotes.trim();
    if (!name && !notes) return;
    setError('');
    // Saved before the model runs, so a timeout or error never loses what was typed.
    const draft = emptyLocation(worldId, {
      name: name || notes.slice(0, 40),
      summary: notes,
      parentId: placeParentId,
      residentIds: placeResidentIds
    });
    const dismissed = placeDismissed;
    const saved = await safeWrite(async () => {
      await db.locations.add(draft);
      await linkFirstPlace(draft.id);
      return true;
    }, setError);
    if (!saved) return;
    setPlaceName('');
    setPlaceNotes('');
    setPlaceParentId(null);
    setPlaceResidentIds([]);
    setPlaceDismissed([]);
    setExpandedPlaceId(draft.id);
    setBusy(`Fleshing ${draft.name || 'place'}…`);
    try {
      const sheet = await fleshOutLocation(worldContext(), draft, {
        cast: characters,
        places: places.map((place) => ({ id: place.id, name: place.name })),
        selectedIds: draft.residentIds,
        dismissedIds: dismissed
      });
      await db.locations.update(draft.id, { ...sheet, updatedAt: Date.now() });
      const l = (await db.locations.get(draft.id)) ?? { ...draft, ...sheet };
      await seedBlankResidentLocations(l.residentIds, l.name);
    } catch (e) {
      setError(`${formatUserError(e)} ${draft.name || 'The place'} was kept with what you typed — press Fill in with AI on its card to try again.`);
    } finally {
      setBusy(null);
    }
  };

  /** The chapter's first place is where it opens, unless the author already picked one. */
  const linkFirstPlace = async (placeId: string) => {
    if (!worldId) return;
    const ep = episode ?? await db.episodes.where('worldId').equals(worldId).first();
    if (ep && !ep.locationId) await setScenePlace(ep.id, placeId);
  };

  const removePlaceEntry = async (id: string) => {
    const row = places.find((l) => l.id === id);
    if (!row) return;
    await safeWrite(() => removePlace(row), setError);
  };

  const setOpeningPlace = async (id: string) => {
    if (!episode) return;
    await safeWrite(() => setScenePlace(episode.id, id), setError);
  };

  const openFullEditor = async (screen: 'cast' | 'locations') => {
    if (!worldId) return;
    await commitFocusedField();
    useApp.setState({ currentWorldId: worldId });
    if (screen === 'cast') {
      const focus = expandedCastId ?? npcCast[0]?.id ?? null;
      goCast(focus);
    } else {
      const focus = expandedPlaceId ?? places[0]?.id ?? null;
      goLocations(focus);
    }
  };

  const runSeedMemory = async () => {
    if (!worldId || !seasonId || !hasAI) return;
    const ep = await episodeForWorld(worldId, episode);
    if (!ep) {
      setError('Episode is still opening — wait a moment and try again.');
      return;
    }
    setBusy('Seeding opening memory…');
    setError('');
    try {
      const world = await db.worlds.get(worldId);
      const s = await db.seasons.get(seasonId);
      if (!world || !s) throw new Error('World not found.');
      const cast = await db.characters.where('worldId').equals(worldId).toArray();
      await seedOpeningMemory(world, s, ep, cast);
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setBusy(null);
    }
  };

  const runColdOpen = async () => {
    if (!worldId || !seasonId || !hasAI) return;
    const ep = await episodeForWorld(worldId, episode);
    if (!ep) {
      setError('Episode is still opening — wait a moment and try again.');
      return;
    }
    setBusy('Drafting cold open…');
    setError('');
    try {
      const world = await db.worlds.get(worldId);
      const s = await db.seasons.get(seasonId);
      if (!world || !s) throw new Error('World not found.');
      const text = await draftColdOpenNarration(world, s, ep);
      if (!text) setGateNote('Episode already has turns — cold open skipped.');
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setBusy(null);
    }
  };

  const runRelinkRelationships = async () => {
    if (!worldId || !hasAI) return;
    setBusy('Linking relationships…');
    setError('');
    try {
      const world = await db.worlds.get(worldId);
      if (!world) throw new Error('World not found.');
      const cast = await db.characters.where('worldId').equals(worldId).toArray();
      const ids = cast.map((c) => c.id);
      for (const npc of cast.filter((c) => !c.isPlayer)) {
        const next = await fleshOutRelationships(world, npc, cast);
        await db.characters.update(npc.id, {
          relationships: normalizeRelationships(next, ids, npc.id),
          updatedAt: Date.now()
        });
      }
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setBusy(null);
    }
  };

  const jumpForMissing = (msg: string) => {
    const m = msg.toLowerCase();
    if (m.includes('who you are') || m.includes('player')) setStep(3);
    else if (m.includes('npc') || m.includes('cast') || m.includes('voice')) setStep(4);
    else if (m.includes('location') || m.includes('place') || m.includes('rule')) setStep(5);
    else if (m.includes('continuity') || m.includes('memory') || m.includes('premise') || m.includes('bible') || m.includes('title') || m.includes('logline')) {
      if (m.includes('continuity') || m.includes('memory')) setStep(6);
      else if (m.includes('premise')) setStep(2);
      else setStep(1);
    }
  };

  const checklistPanel = (compact: boolean) => (
    <div className="craft-row" style={{ padding: compact ? '12px 14px' : '14px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ fontSize: compact ? 12.5 : 13.5, fontWeight: 600, color: 'var(--ink-heading)' }}>
        {compact ? 'Write-ready' : 'Write-ready checklist'}
      </div>
      {ready.ok ? (
        <div style={{ fontSize: 12.5, color: 'oklch(0.78 0.08 145)' }}>Ready to enter Story.</div>
      ) : (
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.55, color: 'var(--ink-muted)' }}>
          {ready.missing.map((m) => (
            <li key={m}>
              <button
                type="button"
                className="btn-quiet"
                style={{ fontSize: 12.5, padding: 0, textAlign: 'left', color: 'var(--paper)' }}
                onClick={() => { void commitFocusedField().then(() => jumpForMissing(m)); }}
              >
                {m}
              </button>
            </li>
          ))}
        </ul>
      )}
      {ready.warnings.map((w) => (
        <button
          key={w}
          type="button"
          className="btn-quiet"
          style={{ fontSize: 12, padding: 0, textAlign: 'left', color: 'oklch(0.78 0.06 195)' }}
          onClick={() => { void commitFocusedField().then(() => jumpForMissing(w)); }}
        >
          {w}
        </button>
      ))}
    </div>
  );

  const relationshipLines = useMemo(() => {
    const byId = new Map(characters.map((c) => [c.id, c]));
    const lines: { key: string; text: string }[] = [];
    for (const c of npcCast) {
      for (const r of c.relationships) {
        const target = byId.get(r.targetId);
        if (!target) continue;
        const note = r.note.trim() ? ` — ${r.note.trim()}` : '';
        lines.push({
          key: `${c.id}-${r.targetId}`,
          text: `${c.name || 'unnamed'} → ${r.kind || 'linked'} → ${target.name || 'unnamed'}${note}`
        });
      }
    }
    return lines.slice(0, 12);
  }, [characters, npcCast]);

  const finish = async () => {
    setError('');
    setGateNote('');
    if (!worldId) {
      setError('Give the world at least one true thing (or a title) first.');
      return;
    }
    flushAiPatch();
    let check: Awaited<ReturnType<typeof worldWriteReady>>;
    try {
      check = await worldWriteReady(worldId);
    } catch (e) {
      setError(formatUserError(e));
      return;
    }
    if (!check.ok) {
      setGateNote(check.missing.join(' · '));
      setError('This world is not write-ready yet. Fix the checklist below.');
      return;
    }
    if (check.warnings.length) setGateNote(check.warnings.join(' · '));
    openWorld(worldId);
  };

  const discardAndLeave = async () => {
    if (worldId) {
      const ok = window.confirm(
        'Discard this unfinished world? It will be deleted. Cancel to keep editing.'
      );
      if (!ok) return;
      setBusy('Discarding…');
      try {
        await deleteWorld(worldId);
      } catch (e) {
        setError(formatUserError(e));
        setBusy(null);
        return;
      }
      setBusy(null);
    }
    go('library');
  };

  /**
   * Bulk flesh-out after the world exists. Never opens Story — jumps to You
   * so the user can review generated people (places + memory still ahead).
   */
  const runFleshEverything = async (opts?: { jumpToReview?: boolean }) => {
    if (!worldId || !seasonId) return;
    if (!hasAI) {
      setError('Pick a writing model in Settings first.');
      return;
    }
    const ep = await episodeForWorld(worldId, episode);
    if (!ep) {
      setError('Episode is still opening — wait a moment and try again.');
      return;
    }
    setError('');
    setBusy('Planning cast & places…');
    flushAiPatch();
    const ctrl = new AbortController();
    fleshAbortRef.current = ctrl;
    try {
      const world = await db.worlds.get(worldId);
      const s = await db.seasons.get(seasonId);
      if (!world || !s) throw new Error('World not found — finish giving it one true thing first.');
      // Persist stance (and a Shape: tag when instructions are still generated/empty).
      const stance = stanceFromShapeIndex(shape);
      const nextAi = applyStanceToAi(world.ai, stance);
      await db.worlds.update(world.id, { storyStance: stance, ai: nextAi, updatedAt: Date.now() });
      setAi(nextAi);
      const liveWorld = { ...world, storyStance: stance, ai: nextAi };
      const targets = rosterTargets(shape);
      const sections = fleshSectionsToRun({
        bible: liveWorld.bible,
        premise: s.premise,
        narratorRules: liveWorld.ai.narratorRules,
        hasPlayer: !!player,
        playerSummary: player?.summary ?? '',
        playerGoal: player?.state.goal ?? ''
      });
      setBusy(
        sections.lore ? 'Fleshing lore…'
          : sections.premise ? 'Fleshing premise…'
            : sections.rules ? 'Fleshing narrator rules…'
              : sections.player ? 'Fleshing you…'
                : 'Planning cast & places…'
      );
      const built = await fleshOutWorldEverything(liveWorld, s, ep, {
        shape: shapeTag(shape),
        targetCharacters: targets.characters,
        targetLocations: targets.locations,
        onProgress: (label) => { if (!ctrl.signal.aborted) setBusy(label); },
        signal: ctrl.signal,
        hints: seedHints()
      });
      const { repaired, flagged } = built.checked;
      setReviewBanner(
        'Generated from your idea — review You, Cast, Place, and Memory. Edit anything, then Enter when the checklist is green.' +
        (repaired > 0 ? ` The final check fixed ${repaired} ${repaired === 1 ? 'problem' : 'problems'}.` : '') +
        (flagged.length > 0 ? ` It also noticed, in text you wrote: ${flagged.slice(0, 3).join(' · ')}` : '')
      );
      if (built.missed.length > 0) {
        setError(`Most of the world is built, but ${built.missed.length === 1 ? 'one step' : `${built.missed.length} steps`} did not finish: ${built.missed.join('; ')}. Press Fill in everything to finish just those.`);
      }
      setStep(opts?.jumpToReview === false ? step : 3);
    } catch (e) {
      if (ctrl.signal.aborted) {
        setError('Stopped. Everything that finished was kept — press Fill in everything to continue where it left off.');
      } else {
        const message = formatUserError(e);
        setError(/too long|timed out/i.test(message)
          ? 'Building the world took too long on one step. Everything that finished was kept — press Fill in everything to continue, or pick a faster utility model in Settings.'
          : `${message} Everything that finished was kept — press Fill in everything to continue.`);
      }
    } finally {
      fleshAbortRef.current = null;
      // Show what was saved, even after a failure or cancel, so a later Next cannot write stale text over it.
      const refreshed = await db.worlds.get(worldId);
      if (refreshed) {
        setTitle(refreshed.title);
        setSeed(refreshed.bible);
        setAi(refreshed.ai);
      }
      const refreshedSeason = await db.seasons.get(seasonId);
      if (refreshedSeason) setPremise(refreshedSeason.premise);
      setBusy(null);
    }
  };

  const fleshEverythingPanel = worldId && hasAI ? (
    <div className="craft-row" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ink-heading)' }}>Fill in everything</div>
      <div style={{ fontSize: 12.5, lineHeight: 1.55, color: 'var(--ink-muted)' }}>
        Optional. Fills bible, premise, narrator rules, you, cast, places, relationships, and opening memory, then checks the whole world for contradictions and loose ends. Your own text is kept as written.
        Leave it and write each section yourself — Story opens only when the checklist passes.
      </div>
      {!utilityModel && (
        <div style={{ fontSize: 12, lineHeight: 1.5, color: 'oklch(0.78 0.06 195)' }}>
          This uses your writing model, since no utility model is set. Picking a fast utility model in Settings makes it several times quicker.
        </div>
      )}
      <button
        className="btn-ghost"
        style={{ padding: '9px 16px', fontSize: 12.5, alignSelf: 'flex-start' }}
        disabled={!!busy}
        onClick={() => void runFleshEverything()}
      >
        {busy || 'Fill in everything'}
      </button>
    </div>
  ) : null;

  const steps = [
    {
      title: 'How do you want to begin?',
      body: 'You write each section. Next only saves what you typed. AI drafts a section when you use Fill in with AI — it does not run on its own.',
      cta: 'Next — the world',
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <OptionList options={LANES} value={lane} onChange={(i) => { setLane(i); setReviewBanner(''); }} />
          <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--paper)' }}>Story shape</div>
          <OptionList options={STORY_STANCES} value={shape} onChange={persistShape} />
          {!hasAI && (
            <div style={{ fontSize: 12.5, color: 'oklch(0.78 0.06 195)' }}>
              No writing model yet. You can still write every section. Fill in with AI turns on after you pick a model in Settings.
            </div>
          )}
        </div>
      )
    },
    ideaLane
      ? {
          title: 'Describe the roleplay.',
          body: 'Setting, who you are, what is true as it opens. This text is yours. Fill in with AI only if you want it expanded before you keep going.',
          cta: 'Next — how it writes',
          content: (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <textarea
                rows={8}
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
                placeholder="e.g. I want a tense harbour intrigue where I’m living under a false name, the debt ledger is public, and the registrar who noticed my handwriting has asked for a meeting in the long room…"
                className="serif"
                style={{ fontSize: 15.5, lineHeight: 1.65 }}
              />
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Title (optional — leave blank to name it yourself later)"
              />
              {hasAI && (
                <div>
                  <button className="btn-ghost" disabled={!!busy || (!title.trim() && !seed.trim())} onClick={() => void fleshOutSeed()}>
                    {busy === 'Fleshing out the world…' ? 'Working…' : 'Fill in with AI'}
                  </button>
                </div>
              )}
              {questions && questions.length > 0 && (
                <QuestionsPanel
                  questions={questions}
                  busy={!!busy}
                  onChange={setQuestions}
                  onUse={() => void fleshOutSeed()}
                  onSkip={() => { setQuestions([]); void fleshOutSeed([]); }}
                />
              )}
            </div>
          )
        }
      : {
          title: 'Give the world one true thing.',
          body: 'A place, a rule, a situation. One sentence is enough. Fill in with AI when you want a longer bible, then keep editing.',
          cta: 'Next — how it writes',
          content: (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <OptionList options={SEED_KINDS} value={seedKind} onChange={setSeedKind} />
              <textarea
                rows={3} value={seed} onChange={(e) => setSeed(e.target.value)}
                placeholder={[
                  'A port where every debt is public record, and yours is written under a false name.',
                  'In this valley, a promise spoken aloud cannot be broken — only traded.',
                  'The ice is going out three weeks early, and the town owes its god a winter.',
                  'Paste your notes here — a paragraph or a page.'
                ][seedKind]}
                className="serif" style={{ fontSize: 15.5, lineHeight: 1.65 }}
              />
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title (optional)" />
              {hasAI && (
                <div>
                  <button className="btn-ghost" disabled={!!busy || (!title.trim() && !seed.trim())} onClick={() => void fleshOutSeed()}>
                    {busy === 'Fleshing out the world…' ? 'Working…' : 'Fill in with AI'}
                  </button>
                </div>
              )}
              {questions && questions.length > 0 && (
                <QuestionsPanel
                  questions={questions}
                  busy={!!busy}
                  onChange={setQuestions}
                  onUse={() => void fleshOutSeed()}
                  onSkip={() => { setQuestions([]); }}
                />
              )}
            </div>
          )
        },
    {
          title: 'How should this world write?',
          body: 'These ride in every prompt for this world. Set defaults now so the first chapter already feels right — change them later from Write → Edit world.',
          cta: 'Next — who you are',
          content: (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 14 }}>
                <Field label="Point of view">
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {(['second', 'first', 'third'] as const).map((pov) => (
                      <Chip key={pov} active={ai.pov === pov} onClick={() => patchAI({ pov })}>{pov}</Chip>
                    ))}
                  </div>
                </Field>
                <Field label="Tense">
                  <div style={{ display: 'flex', gap: 6 }}>
                    {(['present', 'past'] as const).map((tense) => (
                      <Chip key={tense} active={ai.tense === tense} onClick={() => patchAI({ tense })}>{tense}</Chip>
                    ))}
                  </div>
                </Field>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: 12 }}>
                <SliderCard
                  label="Prose detail"
                  value={ai.proseDensity}
                  onChange={(v) => patchAI({ proseDensity: v })}
                  note={ai.proseDensity < 34 ? 'Concrete over ornamental. Few adverbs.' : ai.proseDensity < 67 ? 'Balanced. Texture where it earns its place.' : 'Rich and atmospheric. Imagery leans in.'}
                  valueLabel={ai.proseDensity < 34 ? 'restrained' : ai.proseDensity < 67 ? 'balanced' : 'ornamental'}
                />
                <SliderCard
                  label="Pacing"
                  value={ai.pacing}
                  onChange={(v) => patchAI({ pacing: v })}
                  note={ai.pacing < 34 ? 'Linger. Tension accumulates slowly.' : ai.pacing < 67 ? 'Scenes develop naturally.' : 'Propulsive. Cut the connective tissue.'}
                  valueLabel={ai.pacing < 34 ? 'slow-burn' : ai.pacing < 67 ? 'measured' : 'propulsive'}
                />
              </div>
              <WorldBondPaceChips value={ai.bondPace} onChange={(bondPace) => patchAI({ bondPace })} />

              <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                <Toggle on={ai.mature} onClick={() => patchAI({ mature: !ai.mature })} />
                <div style={{ flex: 1, minWidth: 0, fontSize: 12.5, lineHeight: 1.55, color: 'var(--ink-muted)' }}>
                  {ai.mature
                    ? 'Adult world — graphic violence, sex, and darker themes permitted where the story calls for them.'
                    : 'General audience — imply rather than depict.'}
                </div>
              </div>

              <Field
                label="Opening"
                note={premiseRequired ? 'required — the opening' : 'optional — the opening'}
              >
                <textarea
                  rows={3}
                  value={premise}
                  onChange={(e) => setPremiseAndSave(e.target.value)}
                  placeholder={premiseRequired
                    ? 'The opening — concrete situation, present tense. Required before you enter.'
                    : 'The opening — optional for this story shape.'}
                />
              </Field>
              {hasAI && (
                <div>
                  <button className="btn-ghost" disabled={!!busy} onClick={() => void fleshOutPremiseField()}>
                    {busy === 'Fleshing out the premise…' ? 'Working…' : 'Fill in with AI'}
                  </button>
                </div>
              )}

              <Field label="Narrator hard rules" note="one per line — never broken">
                <textarea
                  rows={3}
                  value={ai.narratorRules.join('\n')}
                  onChange={(e) => patchAI({ narratorRules: e.target.value.split('\n') })}
                  onBlur={() => patchAI({
                    narratorRules: ai.narratorRules.map((l) => l.trim()).filter(Boolean)
                  })}
                  placeholder={'Never skip time without asking.\nNever kill a named character without the player in the chapter.'}
                />
              </Field>
              {hasAI && (
                <div>
                  <button className="btn-ghost" disabled={!!busy} onClick={() => void fleshOutRules()}>
                    {busy === 'Fleshing out the rules…' ? 'Working…' : 'Fill in with AI'}
                  </button>
                </div>
              )}
              <Field label="Content boundaries" note="lines that are never crossed">
                <textarea
                  rows={2}
                  value={ai.contentNotes}
                  onChange={(e) => patchAI({ contentNotes: e.target.value })}
                  placeholder="e.g. No sexual content involving minors. Violence stays grounded, never cartoonish."
                />
              </Field>
              <Field label="World instructions" note="verbatim in narrator, character, and guest prompts">
                <textarea
                  rows={3}
                  value={ai.customInstructions}
                  onChange={(e) => patchAI({ customInstructions: e.target.value })}
                  placeholder="Themes to circle, imagery to reuse, what the story is really about…"
                />
              </Field>
              {fleshEverythingPanel}
            </div>
          )
    },
    {
      title: 'Who are you in this world?',
      body: 'Your sheet is the protagonist the cast reacts to. Summary or a live goal is required before Enter — desires, fears, and state help the first chapter land.',
      cta: 'Next — the cast',
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {checklistPanel(true)}
          {!player ? (
            <div style={{ fontSize: 13, color: 'var(--ink-muted)' }}>Player sheet not found — go back one step and recreate the world.</div>
          ) : (
            <>
              <Field label="Who you are">
                <SheetText
                  rows={3}
                  value={player.summary}
                  onCommit={(summary) => patchPlayer({ summary })}
                  placeholder="Second-person summary — who you are as the story opens."
                />
              </Field>
              <Field label="Pronouns" note="how the story refers to you. Leave blank and nobody will guess.">
                <SheetText
                  value={player.pronouns ?? ''}
                  onCommit={(pronouns) => patchPlayer({ pronouns })}
                  placeholder="she/her, he/him, they/them"
                />
              </Field>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))', gap: 10 }}>
                <Field label="Goal now">
                  <SheetText
                    value={player.state.goal}
                    onCommit={(goal) => patchPlayer({ state: { goal } })}
                    placeholder="What you want right now"
                  />
                </Field>
                <Field label="Emotion">
                  <SheetText
                    value={player.state.emotion}
                    onCommit={(emotion) => patchPlayer({ state: { emotion } })}
                  />
                </Field>
                <Field label="Where">
                  <SheetText
                    value={player.state.location}
                    onCommit={(location) => patchPlayer({ state: { location } })}
                  />
                </Field>
                <Field label="Condition">
                  <SheetText
                    value={player.state.condition}
                    onCommit={(condition) => patchPlayer({ state: { condition } })}
                  />
                </Field>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 10 }}>
                <Field label="Desires">
                  <SheetText rows={2} value={player.desires} onCommit={(desires) => patchPlayer({ desires })} />
                </Field>
                <Field label="Fears">
                  <SheetText rows={2} value={player.fears} onCommit={(fears) => patchPlayer({ fears })} />
                </Field>
              </div>
              <AppearanceFields
                key={`${player.id}-looks`}
                appearance={player.appearance}
                looks={player.looks}
                age={player.age}
                role={player.role}
                mature={!!ai.mature}
                onCommit={(next) => patchPlayer(next)}
              />
              <PlayerGoalsEditor
                goals={player.goals}
                canDraft={hasAI}
                onChange={(goals) => { void patchPlayer({ goals }); }}
                onDraftGoals={() => draftPlayerGoals(worldContext(), player, characters)}
                onDraftMeanings={(goal, replace) => draftGoalMeanings(worldContext(), goal, { replace })}
              />
              <CharacterPortraitTools
                key={player.id}
                character={player}
                world={worldContext()}
                onChange={(next) => patchPlayer(next)}
              />
              {hasAI && (
                <button className="btn-ghost" style={{ alignSelf: 'flex-start' }} disabled={!!busy} onClick={() => void fleshPlayer()}>
                  {busy === 'Fleshing you…' ? 'Working…' : 'Fill in with AI'}
                </button>
              )}
            </>
          )}
        </div>
      )
    },
    {
      title: 'Who is in it with you?',
      body: hasAI
        ? 'Add people with voice, anchors, and live state. At least one person in the first chapter, with speech style, summary, and an anchor, is required before Enter.'
        : 'No AI provider yet — add characters by hand now; configure a key in Settings before writing.',
      cta: 'Next — the opening place',
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {checklistPanel(true)}
          {npcCast.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 340, overflowY: 'auto', paddingRight: 2 }}>
              {npcCast.map((c) => (
                <CastCard
                  key={c.id} c={c} expanded={expandedCastId === c.id}
                  world={worldContext()}
                  hasAI={hasAI}
                  fleshBusy={busy === `Fleshing ${c.name || 'cast'}…`}
                  onToggle={() => setExpandedCastId((id) => (id === c.id ? null : c.id))}
                  onRemove={() => void removeCastEntry(c.id)}
                  onPatch={(p) => { void patchCharacter(c.id, p); }}
                  onToggleSelfTag={() => void toggleSelfTag(c.id)}
                  onFlesh={() => void (async () => {
                    setBusy(`Fleshing ${c.name || 'cast'}…`);
                    setError('');
                    try {
                      const cast = await db.characters.where('worldId').equals(worldId!).toArray();
                      const sheet = await fleshOutCharacter(worldContext(), c, cast);
                      await db.characters.update(c.id, { ...sheet, updatedAt: Date.now() });
                    } catch (e) {
                      setError(formatUserError(e));
                    } finally {
                      setBusy(null);
                    }
                  })()}
                />
              ))}
            </div>
          )}
          <input value={castName} onChange={(e) => setCastName(e.target.value)} placeholder="Name (or just an idea)" />
          <textarea
            rows={2} value={castNotes} onChange={(e) => setCastNotes(e.target.value)}
            placeholder="Anything you already know — optional. Traits, backstory, a line of dialogue…"
          />
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <button className="btn-primary" style={{ padding: '8px 16px', fontSize: 12.5 }} disabled={!!busy || (!castName.trim() && !castNotes.trim())} onClick={() => void addCastPlain()}>+ Add</button>
            {hasAI && (
              <button className="btn-ghost" style={{ padding: '8px 16px', fontSize: 12.5 }}
                disabled={!!busy || (!castName.trim() && !castNotes.trim())} onClick={() => void addCastGenerate()}>
                {busy === 'Generating…' ? 'Working…' : 'Fill in with AI'}
              </button>
            )}
            {busy === 'Generating…' && <Spinner label="the utility model is fleshing out the sheet" />}
          </div>
          {npcCast.length > 0 && (
            <button className="btn-quiet" style={{ alignSelf: 'flex-start', fontSize: 11 }} onClick={() => openFullEditor('cast')}>
              full editor → Cast
            </button>
          )}
        </div>
      )
    },
    {
      title: 'Where and when does it begin?',
      body: hasAI
        ? 'Pick the date it opens, add the places this story moves through, and mark where it opens. Places can sit inside each other — a town, a street in it, a room in a house.'
        : 'Pick the date it opens, add a place by hand, and mark it as where the story opens.',
      cta: 'Next — memory & enter',
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {checklistPanel(true)}
          {worldRow && (turnCount ?? 0) === 0 && <StartDateFields world={worldRow} narrow={narrow} />}
          {places.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 340, overflowY: 'auto', paddingRight: 2 }}>
              {places.map((l) => (
                <PlaceCard
                  key={l.id} l={l} expanded={expandedPlaceId === l.id}
                  world={worldContext()}
                  cast={characters}
                  places={places}
                  dismissedIds={placeDismissedById.current.get(l.id) ?? []}
                  isOpening={episode?.locationId === l.id}
                  hasAI={hasAI}
                  fleshBusy={busy === `Fleshing ${l.name || 'place'}…`}
                  onToggle={() => setExpandedPlaceId((id) => (id === l.id ? null : l.id))}
                  onRemove={() => void removePlaceEntry(l.id)}
                  onSetOpening={() => void setOpeningPlace(l.id)}
                  onPatch={(p) => { void patchPlace(l.id, p); }}
                  onDismissedIds={(ids) => { placeDismissedById.current.set(l.id, ids); }}
                  onFlesh={() => void (async () => {
                    setBusy(`Fleshing ${l.name || 'place'}…`);
                    setError('');
                    try {
                      const sheet = await fleshOutLocation(worldContext(), l, {
                        cast: characters,
                        places: places.map((place) => ({ id: place.id, name: place.name })),
                        dismissedIds: placeDismissedById.current.get(l.id) ?? []
                      });
                      await db.locations.update(l.id, { ...sheet, updatedAt: Date.now() });
                      await seedBlankResidentLocations(sheet.residentIds, (sheet.name || l.name).trim());
                    } catch (e) {
                      setError(formatUserError(e));
                    } finally {
                      setBusy(null);
                    }
                  })()}
                />
              ))}
            </div>
          )}
          <input value={placeName} onChange={(e) => setPlaceName(e.target.value)} placeholder="Name (or just an idea)" />
          <textarea
            rows={2} value={placeNotes} onChange={(e) => setPlaceNotes(e.target.value)}
            placeholder="Anything you already know — optional. Atmosphere, a rule, who runs it…"
          />
          <PlaceSettingFields
            placeKey="new-onboard"
            cast={characters.map((person) => ({ id: person.id, name: person.name, aliases: person.aliases, hue: person.hue }))}
            places={places}
            parentId={placeParentId}
            residentIds={placeResidentIds}
            dismissedIds={placeDismissed}
            authorText={[placeName, placeNotes].filter(Boolean).join('\n')}
            onParentId={setPlaceParentId}
            onResidentIds={setPlaceResidentIds}
            onDismissedIds={setPlaceDismissed}
          />
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <button className="btn-primary" style={{ padding: '8px 16px', fontSize: 12.5 }} disabled={!!busy || (!placeName.trim() && !placeNotes.trim())} onClick={() => void addPlacePlain()}>+ Add</button>
            {hasAI && (
              <button className="btn-ghost" style={{ padding: '8px 16px', fontSize: 12.5 }}
                disabled={!!busy || (!placeName.trim() && !placeNotes.trim())} onClick={() => void addPlaceGenerate()}>
                {busy === 'Generating…' ? 'Working…' : 'Fill in with AI'}
              </button>
            )}
            {busy === 'Generating…' && <Spinner label="the utility model is fleshing out the sheet" />}
          </div>
          {places.length > 0 && (
            <button className="btn-quiet" style={{ alignSelf: 'flex-start', fontSize: 11 }} onClick={() => openFullEditor('locations')}>
              full editor → Places
            </button>
          )}
        </div>
      )
    },
    {
      title: 'Memory, then enter.',
      body: 'Seed opening continuity and threads so chapter 1 already has a situation to lean on. Enter is blocked until the write-ready checklist passes.',
      cta: busy ? busy : 'Enter the world',
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {checklistPanel(false)}

          <div className="craft-row" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ink-heading)' }}>Opening continuity</div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
              {continuity.length} fact{continuity.length === 1 ? '' : 's'} · {threads.length} open thread{threads.length === 1 ? '' : 's'}
              {turnCount > 0 ? ` · ${turnCount} opening turn${turnCount === 1 ? '' : 's'}` : ''}
            </div>
            {continuity.slice(0, 4).map((f) => (
              <div key={f.id} style={{ fontSize: 12.5, lineHeight: 1.5, color: 'var(--paper)' }}>· {f.text}</div>
            ))}
            {threads.slice(0, 4).map((t) => (
              <div key={t.id} style={{ fontSize: 12.5, lineHeight: 1.5, color: 'oklch(0.74 0.05 195)' }}>⟳ {t.text}</div>
            ))}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {hasAI && (
                <button className="btn-ghost" style={{ alignSelf: 'flex-start' }} disabled={!!busy} onClick={() => void runSeedMemory()}>
                  {busy === 'Seeding opening memory…' ? 'Working…' : '✦ Seed opening memory'}
                </button>
              )}
              {hasAI && turnCount === 0 && (
                <button className="btn-ghost" style={{ alignSelf: 'flex-start' }} disabled={!!busy} onClick={() => void runColdOpen()}>
                  {busy === 'Drafting cold open…' ? 'Working…' : '✦ Draft cold open'}
                </button>
              )}
            </div>
          </div>

          <div className="craft-row" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ink-heading)' }}>Relationships</div>
            {relationshipLines.length === 0 ? (
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
                No cast links yet — flesh cast or re-link after NPCs exist.
              </div>
            ) : (
              relationshipLines.map((line) => (
                <div key={line.key} style={{ fontSize: 12.5, lineHeight: 1.5, color: 'var(--paper)' }}>
                  {line.text}
                </div>
              ))
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {hasAI && npcCast.length > 0 && (
                <button className="btn-ghost" disabled={!!busy} onClick={() => void runRelinkRelationships()}>
                  {busy === 'Linking relationships…' ? 'Working…' : '✦ Re-link with AI'}
                </button>
              )}
              {npcCast.length > 0 && (
                <button className="btn-quiet" style={{ fontSize: 11 }} onClick={() => openFullEditor('cast')}>
                  full editor → Cast
                </button>
              )}
            </div>
          </div>

          {gateNote && (
            <div style={{ fontSize: 12.5, lineHeight: 1.5, color: 'var(--ink-muted)' }}>{gateNote}</div>
          )}
        </div>
      )
    }
  ];
  const ob = steps[step];
  const lastStep = steps.length - 1;

  const goNext = async () => {
    if (nextRunningRef.current || busy) return;
    nextRunningRef.current = true;
    try {
      await goNextInner();
    } finally {
      nextRunningRef.current = false;
    }
  };

  const goNextInner = async () => {
    await commitFocusedField();
    flushAiPatch();
    if (step === 0) {
      setError('');
      setStep(1);
      return;
    }

    if (step === 1) {
      const t = title.trim();
      const s = seed.trim();
      if (!t && !s) {
        setError(ideaLane
          ? 'Describe the roleplay you want first.'
          : 'Give the world at least one true thing (or a title) first.');
        return;
      }
      setError('');
      if (!worldId) {
        setBusy('Saving the world…');
        try {
          const custom = (ai.customInstructions ?? '').trim() ? ai.customInstructions : shapeTag(shape);
          const world = await createWorld({
            title: t, line: s.slice(0, 140), bible: s, premise: '',
            storyStance,
            ai: { ...ai, customInstructions: custom }
          });
          setWorldId(world.id);
          setSeasonId(world.activeSeasonId);
          setAi(world.ai);
        } catch (e) {
          setError(formatUserError(e));
          setBusy(null);
          return;
        }
        setBusy(null);
      } else {
        void safeWrite(
          () => db.worlds.update(worldId, { title: t, line: s.slice(0, 140), bible: s, updatedAt: Date.now() }),
          setError
        );
      }
      setStep(2);
      return;
    }

    if (step === 2) {
      if (premiseRequired && !premise.trim()) {
        setError('An opening is required for a long story — write it yourself, or fill it in with AI.');
        return;
      }
      setStep(3);
      return;
    }

    if (step < lastStep) setStep((v) => v + 1);
    else await finish();
  };

  return (
    <SheetFlushContext.Provider value={flushesRef}>
    <div className="fade-in" style={{ minHeight: 0, height: '100%', flex: 1, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <div style={{ padding: narrow ? '30px 20px 46px' : '52px 44px 56px', display: 'flex', flexDirection: 'column', gap: 28, maxWidth: 660, minWidth: 0, minHeight: 0, overflow: 'auto' }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {steps.map((_, i) => (
            <div key={i} style={{
              width: i === step ? 22 : 8, height: 8, borderRadius: 1,
              background: i <= step ? 'oklch(0.32 0.12 25)' : 'var(--rule)',
              transition: 'all 0.3s ease'
            }} />
          ))}
          <div className="label" style={{ marginLeft: 8 }}>
            Making · step {step + 1} of {steps.length}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h1 className="serif" style={{ fontWeight: 300, fontSize: narrow ? 28 : 42, lineHeight: 1.1, margin: 0, color: 'var(--ink-heading)' }}>{ob.title}</h1>
          <div style={{ fontSize: 15, lineHeight: 1.7, color: 'var(--ink-muted)', maxWidth: '54ch' }}>{ob.body}</div>
          {reviewBanner && step >= 3 && (
            <div className="craft-row" style={{ padding: '12px 14px', fontSize: 12.5, lineHeight: 1.55, color: 'oklch(0.78 0.06 195)' }}>
              {reviewBanner}
            </div>
          )}
        </div>

        {ob.content}

        {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
        {busy && !busy.startsWith('Generating') && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <Spinner label={busy} />
            {fleshAbortRef.current && (
              <button className="btn-quiet" onClick={() => fleshAbortRef.current?.abort()}>Cancel</button>
            )}
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 'auto', flexWrap: 'wrap' }}>
          {step > 0 && (
            <button className="btn-ghost" disabled={!!busy} onClick={() => { void commitFocusedField().then(() => setStep(step - 1)); }}>
              Back
            </button>
          )}
          <button
            className="btn-primary" style={{ padding: '12px 24px', fontSize: 13.5 }}
            disabled={!!busy || (step === lastStep && !ready.ok)}
            onClick={() => void goNext()}
          >
            {ob.cta}
          </button>
          <button className="btn-quiet" disabled={!!busy} onClick={() => void discardAndLeave()}>
            {worldId ? 'Skip — discard world' : 'Skip — back to worlds'}
          </button>
          <LegalLinks />
        </div>
      </div>

    </div>
    </SheetFlushContext.Provider>
  );
}

function SliderCard({ label, value, onChange, note, valueLabel }: {
  label: string; value: number; onChange: (v: number) => void; note: string; valueLabel: string;
}) {
  return (
    <div className="craft-row" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-heading)' }}>{label}</div>
        <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 10.5, color: 'oklch(0.32 0.12 25)' }}>{valueLabel}</div>
      </div>
      <Bar pct={value} />
      <input
        type="range" min={0} max={100} value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ padding: 0, height: 4 }}
      />
      <div style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--ink-muted)' }}>{note}</div>
    </div>
  );
}

function linesFromField(text: string): string[] {
  return text.split('\n').filter((line) => line.trim());
}

/**
 * A sheet box seeded from the saved row. A focused box keeps what you're typing
 * when another field saves or an AI fill refreshes the row. An unfocused box
 * picks up that new text.
 */
function SheetText({
  value, onCommit, rows, placeholder
}: {
  value: string;
  onCommit: (next: string) => void;
  rows?: number;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  const draftRef = useRef(value);
  const seedRef = useRef(value);
  const valueRef = useRef(value);
  valueRef.current = value;

  useEffect(() => {
    if (focused.current) return;
    if (value === seedRef.current && value === draftRef.current) return;
    seedRef.current = value;
    draftRef.current = value;
    setDraft(value);
  }, [value]);

  const commit = (fromBlur = false) => {
    if (fromBlur) focused.current = false;
    const next = draftRef.current;
    if (next === seedRef.current) {
      if (!fromBlur) return;
      const saved = valueRef.current;
      if (saved !== draftRef.current) {
        seedRef.current = saved;
        draftRef.current = saved;
        setDraft(saved);
      }
      return;
    }
    seedRef.current = next;
    onCommit(next);
  };

  const commitRef = useRef(commit);
  commitRef.current = commit;
  const flushes = useContext(SheetFlushContext);
  useEffect(() => {
    if (!flushes) return;
    const flush = () => commitRef.current();
    flushes.current.add(flush);
    return () => { flushes.current.delete(flush); };
  }, [flushes]);

  const onChange = (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    draftRef.current = e.target.value;
    setDraft(e.target.value);
  };

  if (rows) {
    return (
      <textarea
        rows={rows}
        value={draft}
        placeholder={placeholder}
        onChange={onChange}
        onFocus={() => { focused.current = true; }}
        onBlur={() => commit(true)}
      />
    );
  }
  return (
    <input
      value={draft}
      placeholder={placeholder}
      onChange={onChange}
      onFocus={() => { focused.current = true; }}
      onBlur={() => commit(true)}
    />
  );
}

function CastCard({ c, expanded, world, hasAI, fleshBusy, onToggle, onRemove, onPatch, onToggleSelfTag, onFlesh }: {
  c: Character; expanded: boolean; world: World; hasAI: boolean; fleshBusy: boolean;
  onToggle: () => void; onRemove: () => void;
  onPatch: (p: CharacterSheetPatch) => void; onToggleSelfTag: () => void; onFlesh: () => void;
}) {
  const gallery = characterPortraits(c);
  const primary = gallery[0] ?? null;

  return (
    <div className="craft-row" style={{ overflow: 'hidden' }}>
      <div style={{ padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }} onClick={onToggle}>
        <div style={characterAvatarStyle(c, 34)} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ink-heading)' }}>{c.name || 'unnamed'}{c.selfTag ? ' · me' : ''}</div>
          {(c.role || (!c.isPlayer && characterImportance(c) !== 'regular')) && (
            <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, color: 'var(--ink-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {c.role}
              {!c.isPlayer && characterImportance(c) !== 'regular' ? `${c.role ? ' · ' : ''}${characterImportance(c)}` : ''}
            </div>
          )}
        </div>
        <button className="btn-quiet" style={{ fontSize: 11, flexShrink: 0 }} onClick={(e) => { e.stopPropagation(); onRemove(); }}>remove</button>
        <span style={{ fontSize: 10, color: 'var(--ink-muted)', flexShrink: 0 }}>{expanded ? '▲' : '▼'}</span>
      </div>
      {expanded && (
        <div style={{ padding: '2px 14px 14px', display: 'flex', flexDirection: 'column', gap: 10 }} onClick={(e) => e.stopPropagation()}>
          {primary && (
            <div style={{
              height: 140, borderRadius: 12, border: '1px solid var(--rule)',
              backgroundImage: `url(${primary})`, backgroundSize: 'cover', backgroundPosition: 'center'
            }} />
          )}
          <CharacterPortraitTools
            key={c.id}
            character={c}
            world={world}
            onChange={onPatch}
          />
          <button className="btn-quiet" style={{ fontSize: 11, alignSelf: 'flex-start' }} onClick={onToggleSelfTag}>
            {c.selfTag ? '✓ tagged as me — untag' : 'tag as "this is me"'}
          </button>
          {hasAI && (
            <button className="btn-ghost" style={{ fontSize: 11, padding: '6px 12px', alignSelf: 'flex-start' }} disabled={fleshBusy} onClick={onFlesh}>
              {fleshBusy ? 'Working…' : 'Fill in this sheet'}
            </button>
          )}
          <Field label="Role">
            <SheetText value={c.role} onCommit={(role) => onPatch({ role })} />
          </Field>
          {!c.isPlayer && (
            <StoryWeightPicker value={c.importance} onChange={(importance) => onPatch({ importance })} />
          )}
          <Field label="Who they are">
            <SheetText rows={3} value={c.summary} onCommit={(summary) => onPatch({ summary })} />
          </Field>
          <Field label="Backstory">
            <SheetText rows={2} value={c.backstory} onCommit={(backstory) => onPatch({ backstory })} />
          </Field>
          <Field label="How they talk">
            <SheetText rows={2} value={c.speechStyle} onCommit={(speechStyle) => onPatch({ speechStyle })} />
          </Field>
          <Field label="Example lines" note="one per line">
            <SheetText rows={2} value={c.exampleLines.join('\n')} onCommit={(text) => onPatch({ exampleLines: linesFromField(text) })} />
          </Field>
          <Field label="Anchors" note="one per line — never broken">
            <SheetText rows={2} value={c.anchors.join('\n')} onCommit={(text) => onPatch({ anchors: linesFromField(text) })} />
          </Field>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 140px), 1fr))', gap: 10 }}>
            <Field label="Goal now">
              <SheetText value={c.state.goal} onCommit={(goal) => onPatch({ state: { goal } })} />
            </Field>
            <Field label="Emotion">
              <SheetText value={c.state.emotion} onCommit={(emotion) => onPatch({ state: { emotion } })} />
            </Field>
            <Field label="Where">
              <SheetText value={c.state.location} onCommit={(location) => onPatch({ state: { location } })} />
            </Field>
            <Field label="Condition">
              <SheetText value={c.state.condition} onCommit={(condition) => onPatch({ state: { condition } })} />
            </Field>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 10 }}>
            <Field label="Traits">
              <SheetText rows={2} value={c.traits} onCommit={(traits) => onPatch({ traits })} />
            </Field>
            <Field label="Flaws">
              <SheetText rows={2} value={c.flaws} onCommit={(flaws) => onPatch({ flaws })} />
            </Field>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 10 }}>
            <Field label="Desires">
              <SheetText rows={2} value={c.desires} onCommit={(desires) => onPatch({ desires })} />
            </Field>
            <Field label="Fears">
              <SheetText rows={2} value={c.fears} onCommit={(fears) => onPatch({ fears })} />
            </Field>
          </div>
          <Field label="Secrets">
            <SheetText rows={2} value={c.secrets} onCommit={(secrets) => onPatch({ secrets })} />
          </Field>
          <Field label="Must not know">
            <SheetText rows={2} value={c.mustNotKnow} onCommit={(mustNotKnow) => onPatch({ mustNotKnow })} />
          </Field>
          <AppearanceFields
            key={`${c.id}-looks`}
            appearance={c.appearance}
            looks={c.looks}
            age={c.age}
            role={c.role}
            mature={!!world.ai.mature}
            onCommit={(next) => onPatch(next)}
          />
          <Field label="Mannerisms">
            <SheetText rows={2} value={c.mannerisms} onCommit={(mannerisms) => onPatch({ mannerisms })} />
          </Field>
        </div>
      )}
    </div>
  );
}

function PlaceCard({ l, world, cast, places, dismissedIds, expanded, isOpening, hasAI, fleshBusy, onToggle, onRemove, onSetOpening, onPatch, onDismissedIds, onFlesh }: {
  l: Location; world: World; cast: Character[]; places: Location[]; dismissedIds: string[];
  expanded: boolean; isOpening: boolean; hasAI: boolean; fleshBusy: boolean;
  onToggle: () => void; onRemove: () => void;
  onSetOpening: () => void; onPatch: (p: Partial<Location>) => void;
  onDismissedIds: (ids: string[]) => void;
  onFlesh: () => void;
}) {
  return (
    <div className="craft-row" style={{ overflow: 'hidden', outline: isOpening ? `1px solid ${ACCENT}` : undefined }}>
      <div style={{ padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }} onClick={onToggle}>
        <div style={{ ...avatarStyle(l.hue, 34), flexShrink: 0, ...(l.portrait ? { backgroundImage: `url(${l.portrait})`, backgroundSize: 'cover', backgroundPosition: 'center' } : {}) }} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ink-heading)' }}>
            {l.name || 'unnamed'}{isOpening ? ' · story opens here' : ''}
          </div>
          {(placeWhereLine(l, places) || (l.residentIds ?? []).length > 0) && (
            <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, color: 'var(--ink-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {[
                placeWhereLine(l, places) && `in ${placeWhereLine(l, places)}`,
                (l.residentIds ?? []).map((id) => cast.find((person) => person.id === id)?.name.trim()).filter(Boolean).join(', ')
              ].filter(Boolean).join(' · ')}
            </div>
          )}
        </div>
        <button className="btn-quiet" style={{ fontSize: 11, flexShrink: 0 }} onClick={(e) => { e.stopPropagation(); onRemove(); }}>remove</button>
        <span style={{ fontSize: 10, color: 'var(--ink-muted)', flexShrink: 0 }}>{expanded ? '▲' : '▼'}</span>
      </div>
      {expanded && (
        <div style={{ padding: '2px 14px 14px', display: 'flex', flexDirection: 'column', gap: 10 }} onClick={(e) => e.stopPropagation()}>
          <PlacePhotoTools
            location={l}
            world={world}
            onChange={(next) => onPatch(next)}
          />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {!isOpening && (
              <button className="btn-quiet" style={{ fontSize: 11 }} onClick={onSetOpening}>open the story here</button>
            )}
            {hasAI && (
              <button className="btn-ghost" style={{ fontSize: 11, padding: '6px 12px' }} disabled={fleshBusy} onClick={onFlesh}>
                {fleshBusy ? 'Working…' : 'Fill in this sheet'}
              </button>
            )}
          </div>
          <Field label="Name">
            <SheetText value={l.name} onCommit={(name) => {
              onPatch({ name });
              void seedBlankResidentLocations(l.residentIds, name);
            }} />
          </Field>
          <Field label="What it is">
            <SheetText rows={3} value={l.summary} onCommit={(summary) => onPatch({ summary })} />
          </Field>
          <Field label="Feel" note="sight, sound, smell, texture">
            <SheetText rows={2} value={l.atmosphere} onCommit={(atmosphere) => onPatch({ atmosphere })} />
          </Field>
          <Field label="Right now">
            <SheetText value={l.currentState} onCommit={(currentState) => onPatch({ currentState })} />
          </Field>
          <Field label="Who's usually here">
            <SheetText value={l.inhabitants} onCommit={(inhabitants) => onPatch({ inhabitants })} />
          </Field>
          <PlaceSettingFields
            placeKey={l.id}
            placeId={l.id}
            cast={cast.map((person) => ({ id: person.id, name: person.name, aliases: person.aliases, hue: person.hue }))}
            places={places}
            parentId={l.parentId}
            nearIds={l.nearIds ?? []}
            residentIds={l.residentIds ?? []}
            dismissedIds={dismissedIds}
            authorText={[l.name, l.summary, l.inhabitants].join('\n')}
            onParentId={(parentId) => onPatch({ parentId })}
            onNearIds={(nearIds) => onPatch({ nearIds })}
            onResidentIds={(residentIds) => {
              onPatch({ residentIds });
              void seedBlankResidentLocations(residentIds, l.name);
            }}
            onDismissedIds={onDismissedIds}
          />
          <Field label="Rules" note="optional — one per line">
            <SheetText rows={2} value={l.rules.join('\n')} onCommit={(text) => onPatch({ rules: linesFromField(text) })} />
          </Field>
          <Field label="Hidden" note="history and secrets, revealed only when earned">
            <SheetText rows={2} value={l.hidden ?? ''} onCommit={(hidden) => onPatch({ hidden })} />
          </Field>
        </div>
      )}
    </div>
  );
}

function OptionList({ options, value, onChange }: {
  options: Array<{ label: string; line: string }>; value: number; onChange: (i: number) => void;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 0, borderTop: '1px solid var(--rule)' }}>
      {options.map((o, i) => {
        const active = value === i;
        return (
          <button key={o.label} onClick={() => onChange(i)} style={{
            display: 'flex', alignItems: 'center', gap: 14,
            border: 0,
            borderBottom: '1px solid var(--rule)',
            borderLeft: `2px solid ${active ? 'oklch(0.32 0.12 25)' : 'transparent'}`,
            background: active ? 'oklch(0.32 0.12 25 / 0.08)' : 'transparent',
            color: active ? 'var(--ink-heading)' : 'var(--ink-muted)',
            borderRadius: 0, padding: '15px 14px', cursor: 'pointer', textAlign: 'left'
          }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, textAlign: 'left', flex: 1 }}>
              <div style={{ fontSize: 14.5, fontWeight: 600 }}>{o.label}</div>
              <div style={{ fontSize: 12.5, lineHeight: 1.55, opacity: 0.68 }}>{o.line}</div>
            </div>
          </button>
        );
      })}
    </div>
  );
}
