import { useLiveQuery } from 'dexie-react-hooks';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ChangeEvent, type MutableRefObject, type ReactNode } from 'react';
import { characterImportance } from '../ai/characterWeight';
import {
  askWorldQuestions, draftColdOpenNarration, draftGoalMeanings, draftPlayerGoals, fleshOutCharacter, fleshOutLocation,
  fleshOutNarratorRules, fleshOutPremise, fleshOutWorldEverything,
  fleshOutWorldLore, lorePatch, seedBlankResidentLocations, seedOpeningMemory,
  THIN_SEED_CHARS, worldAnswersText
} from '../ai/engine';
import { redraftBible, redraftCharacter, redraftOpening, redraftPlace, redraftRules, redraftTies } from '../ai/redraft';
import { isAutoLogline, isSectionedBible, loglineFrom } from '../ai/worldBible';
import { AppearanceFields } from '../components/AppearanceFields';
import { BackgroundPeople } from '../components/BackgroundPeople';
import { PlayerGoalsEditor } from '../components/BondScores';
import { CharacterPortraitTools } from '../components/CharacterPortraitTools';
import { ComesAlong, FromWorldButton } from '../components/FromWorld';
import { IdeaStep, type IdeaQuestion } from '../components/create/IdeaStep';
import { MeetCast } from '../components/create/MeetCast';
import { Lorebook } from '../components/Lorebook';
import { MorePlaces } from '../components/MorePlaces';
import { ReviewPart } from '../components/create/ReviewPart';
import { AdultSwitch, PovChoice, StoryStyle } from '../components/create/StoryStyle';
import { PlacePhotoTools } from '../components/PlacePhotoTools';
import { PlaceSettingFields } from '../components/PlaceSettingFields';
import { SeasonPlan } from '../components/SeasonPlan';
import { StartDateFields } from '../components/StoryDateFields';
import { StoryWeightPicker } from '../components/StoryWeightPicker';
import { Things } from '../components/Things';
import { WorldChangeBox } from '../components/WorldChangeBox';
import { WorldRedraftPanel } from '../components/WorldRedraftPanel';
import { WorldReveal } from '../components/WorldReveal';
import { db, deleteWorld, safeWrite } from '../db';
import { formatUserError } from '../errors';
import { patchPlace as writePlacePatch, placeTree, placeWhereLine, removePlace, setScenePlace } from '../places';
import { premiseMarks, rulesMarks, withCharacterMarks, withPlaceMarks } from '../provenance';
import { useApp } from '../store/app';
import { resolveModel, useSettings } from '../store/settings';
import type { Character, CharacterState, Episode, Location, World, WorldAISettings } from '../types';
import { characterAvatarStyle } from '../ui/avatar';
import { ErrorNote, Field, editorsStacked, useViewport } from '../ui/bits';
import { Button, confirmDialog, Spin } from '../ui/kit';
import { RedraftButton } from '../ui/kit/RedraftButton';
import { avatarStyle, ACCENT } from '../ui/theme';
import { Cover, deriveLook, lookOf, PAIRINGS } from '../ui/worldLook';
import { buildFromCast, refreshCards, saveCreation, startCast, withoutAutoLine } from '../worldCreation';
import {
  characterPortraits, createWorld, DEFAULT_AI, emptyCharacter, emptyLocation,
  evaluateWorldWriteReady, storyStanceOf, worldWriteReady, deleteCharacter
} from '../worldOps';
import { LegalLinks } from './Legal';

type CharacterSheetPatch = Omit<Partial<Character>, 'state'> & {
  state?: Partial<CharacterState>;
};

const SheetFlushContext = createContext<MutableRefObject<Set<() => void>> | null>(null);

/** What "Build the rest for me" aims for in a world written by hand. */
const BUILD_TARGETS = { targetCharacters: 4, targetLocations: 3 };

type Step = 'idea' | 'cast' | 'review';
const STEPS: Step[] = ['idea', 'cast', 'review'];

type Part = 'you' | 'people' | 'places' | 'world' | 'opening' | 'style' | 'known';

const UNTITLED = 'Untitled world';

/** A world's hue from its first words, so the cover you watch take shape keeps its color once saved. */
function hueFromText(text: string): number {
  let h = 2166136261;
  for (const ch of text.trim().toLowerCase().slice(0, 80)) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 360;
}

async function episodeForWorld(worldId: string, cached?: Episode) {
  return cached ?? (await db.episodes.where('worldId').equals(worldId).first());
}

/**
 * Making a world, in three screens: say what the story is, meet the cast on short cards, then
 * look the whole thing over. The world row holds where it stands, so it can be left and reopened.
 */
export function Onboard() {
  const { band } = useViewport();
  const narrow = editorsStacked(band);
  const { go, openWorld, goCast, goLocations } = useApp();
  const matureDefault = useSettings((s) => s.matureDefault);
  const proseModel = useSettings((s) => s.proseModel);
  const utilityModel = useSettings((s) => s.utilityModel);

  /** Set when an unfinished world is reopened from the shelf, and once a new one is saved. */
  const [worldId, setWorldId] = useState<string | null>(() => useApp.getState().creatingWorldId);
  /** On the first screen again, with the cards kept. */
  const [backToIdea, setBackToIdea] = useState(false);
  const [idea, setIdea] = useState('');
  const [title, setTitle] = useState('');
  const [ai, setAi] = useState<WorldAISettings>(() => ({ ...DEFAULT_AI, mature: matureDefault }));
  const [openParts, setOpenParts] = useState<Set<Part>>(new Set());
  /** A card is being written on the cast screen. */
  const [cardBusy, setCardBusy] = useState(false);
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
  /** Set when a build finishes: the world's cover is shown, with what the final check did. */
  const [reveal, setReveal] = useState<string | null>(null);
  /** Questions about a thin idea. Null until asked; empty once skipped. */
  const [questions, setQuestions] = useState<IdeaQuestion[] | null>(null);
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

  const hasAI = !!resolveModel(utilityModel ?? proseModel);

  const characters = useLiveQuery(
    async () => (worldId ? db.characters.where('worldId').equals(worldId).toArray() : []),
    [worldId]
  ) ?? [];
  const player = characters.find((c) => c.isPlayer);
  const npcCast = characters.filter((c) => !c.isPlayer);
  // A place, then what is in it.
  const places = useLiveQuery(
    async () => (worldId ? placeTree(await db.locations.where('worldId').equals(worldId).toArray()).map((row) => row.place) : []),
    [worldId]
  ) ?? [];
  const episode = useLiveQuery(
    async () => (worldId ? db.episodes.where('worldId').equals(worldId).first() : undefined),
    [worldId]
  );
  const worldRow = useLiveQuery(
    async () => (worldId ? db.worlds.get(worldId) : undefined),
    [worldId]
  );
  const seasonId = worldRow?.activeSeasonId ?? null;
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

  const creation = worldRow?.creation;
  const plan = creation?.plan;
  const step: Step = creation?.step === 'review' ? 'review' : plan && !backToIdea ? 'cast' : 'idea';

  // A reopened world puts its words and settings back on the screen, once.
  const loadedRef = useRef(false);
  useEffect(() => {
    if (loadedRef.current || !worldRow) return;
    loadedRef.current = true;
    setIdea(worldRow.bible);
    setTitle(worldRow.title === UNTITLED ? '' : worldRow.title);
    setAi(worldRow.ai);
  }, [worldRow]);

  const ready = useMemo(
    () => evaluateWorldWriteReady({
      world: worldRow ?? null,
      season: season ?? null,
      episode,
      characters,
      locations: places,
      continuityCount: continuity.length
    }),
    [worldRow, season, episode, characters, places, continuity.length]
  );

  // Typing saves after a short pause, and only the fields that changed, onto the
  // row as it is now. A background fill writing other AI fields is never overwritten.
  const aiPatchRef = useRef<Partial<WorldAISettings>>({});
  const aiTimerRef = useRef<number | null>(null);
  const flushAiPatch = async (): Promise<void> => {
    if (aiTimerRef.current != null) window.clearTimeout(aiTimerRef.current);
    aiTimerRef.current = null;
    const patch = aiPatchRef.current;
    aiPatchRef.current = {};
    if (!worldId || Object.keys(patch).length === 0) return;
    await safeWrite(async () => {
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

  /** A plan or a build in flight: Stop aborts it, and so does leaving the screen. What finished is kept. */
  const buildAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => buildAbortRef.current?.abort(), []);
  /** A main button is working: a second click must not create a second world. */
  const runningRef = useRef(false);

  /** The saved world with the settings on screen, shaped for the AI. Only used once it is saved. */
  const worldContext = (): World => {
    if (!worldRow) throw new Error('World not found.');
    const bits: string[] = [];
    const castNames = npcCast.map((c) => c.name).filter(Boolean).join(', ');
    const placeNames = places.map((l) => l.name).filter(Boolean).join(', ');
    if (castNames) bits.push(`Cast already in this world: ${castNames}.`);
    if (placeNames) bits.push(`Places already in this world: ${placeNames}.`);
    return {
      ...withoutAutoLine(worldRow), ai,
      bible: `${worldRow.bible}\n\n${bits.join(' ')}`.trim()
    };
  };

  /** Everything typed is saved before a draft, so it starts from that and Undo puts it back. */
  const saveTyped = async () => {
    await commitFocusedField();
    await flushAiPatch();
  };

  /** After a build, a redraft, or an undo: the settings on screen show the row again. */
  const reloadFromRows = async () => {
    const w = worldId ? await db.worlds.get(worldId) : undefined;
    if (w) setAi(w.ai);
  };

  const patchWorld = (p: Partial<Pick<World, 'title' | 'line' | 'bible'>>) => {
    if (!worldId) return;
    void enqueuePatch(worldId, () => safeWrite(async () => {
      const row = await db.worlds.get(worldId);
      if (!row) return;
      // A logline the app cut from the old text follows the new text; a written one stays.
      const line = p.bible !== undefined && isAutoLogline(row.line, row.bible) ? { line: loglineFrom(p.bible) } : {};
      await db.worlds.update(worldId, { ...line, ...p, updatedAt: Date.now() });
    }, setError));
  };

  const patchPremise = (premise: string) => {
    if (!seasonId) return;
    void enqueuePatch(seasonId, () => safeWrite(() => db.seasons.update(seasonId, { premise, updatedAt: Date.now() }), setError));
  };

  /** One AI draft of one part, with the page's other buttons held while it runs. */
  const drafting = async (label: string, job: () => Promise<unknown>) => {
    await saveTyped();
    setBusy(label);
    setError('');
    try {
      await job();
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setBusy(null);
    }
  };

  const draftWorldText = () => drafting('Writing the world…', async () => {
    const row = worldId ? await db.worlds.get(worldId) : undefined;
    if (!row) return;
    const lore = await fleshOutWorldLore(withoutAutoLine(row));
    const fresh = (await db.worlds.get(row.id)) ?? row;
    await db.worlds.update(row.id, { ...lorePatch(fresh, lore), updatedAt: Date.now() });
  });

  const draftRules = () => drafting('Writing the rules…', async () => {
    if (!worldId) return;
    const rules = await fleshOutNarratorRules(worldContext());
    const row = await db.worlds.get(worldId);
    if (!row) return;
    await db.worlds.update(worldId, {
      ai: { ...row.ai, narratorRules: rules }, aiDraft: rulesMarks(row, rules), updatedAt: Date.now()
    });
    setAi((prev) => ({ ...prev, narratorRules: rules }));
  });

  const draftOpening = () => drafting('Writing the opening…', async () => {
    const row = seasonId ? await db.seasons.get(seasonId) : undefined;
    if (!row) return;
    const premise = await fleshOutPremise(worldContext(), row);
    await db.seasons.update(row.id, { premise, aiDraft: premiseMarks(row, premise), updatedAt: Date.now() });
  });

  const draftPlayer = () => drafting('Writing you…', async () => {
    if (!worldId || !player) return;
    const cast = await db.characters.where('worldId').equals(worldId).toArray();
    const row = cast.find((c) => c.id === player.id) ?? player;
    const sheet = await fleshOutCharacter(worldContext(), row, cast, { opening: season?.premise ?? '' });
    await db.characters.update(row.id, { ...withCharacterMarks(row, sheet), isPlayer: true, updatedAt: Date.now() });
  });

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
      () => writePlacePatch(id, p),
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
    setBusy(`Writing ${draft.name || 'them'}…`);
    try {
      const existingCast = await db.characters.where('worldId').equals(worldId).toArray();
      const sheet = await fleshOutCharacter(worldContext(), draft, existingCast, { opening: season?.premise ?? '' });
      // What was typed stays the author's; what the AI added is marked as its draft.
      await db.characters.update(draft.id, { ...withCharacterMarks(draft, sheet), updatedAt: Date.now() });
    } catch (e) {
      setError(`${formatUserError(e)} ${draft.name || 'They'} was kept with what you typed — press Draft it for me on the card to try again.`);
    } finally {
      setBusy(null);
    }
  };

  const removeCastEntry = async (id: string) => {
    if (!worldId) return;
    await safeWrite(() => deleteCharacter(worldId, id), setError);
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
    setBusy(`Writing ${draft.name || 'the place'}…`);
    try {
      const sheet = await fleshOutLocation(worldContext(), draft, {
        cast: characters,
        places: places.map((place) => ({ id: place.id, name: place.name })),
        selectedIds: draft.residentIds,
        dismissedIds: dismissed
      });
      await writePlacePatch(draft.id, withPlaceMarks(draft, sheet));
      const l = (await db.locations.get(draft.id)) ?? { ...draft, ...sheet };
      await seedBlankResidentLocations(l.residentIds, l.name);
    } catch (e) {
      setError(`${formatUserError(e)} ${draft.name || 'The place'} was kept with what you typed — press Draft it for me on its card to try again.`);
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
    setBusy('Writing the opening scene…');
    setError('');
    try {
      const world = await db.worlds.get(worldId);
      const s = await db.seasons.get(seasonId);
      if (!world || !s) throw new Error('World not found.');
      const text = await draftColdOpenNarration(world, s, ep);
      if (!text) setGateNote('This chapter has already begun, so no opening scene was written.');
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setBusy(null);
    }
  };

  const togglePart = (part: Part) => setOpenParts((prev) => {
    const next = new Set(prev);
    if (next.has(part)) next.delete(part);
    else next.add(part);
    return next;
  });

  const jumpForMissing = (msg: string) => {
    const m = msg.toLowerCase();
    const part: Part = m.includes('who you are') || m.includes('player') ? 'you'
      : m.includes('npc') || m.includes('cast') || m.includes('voice') ? 'people'
        : m.includes('continuity') || m.includes('memory') ? 'known'
          : m.includes('premise') ? 'opening'
            : m.includes('bible') || m.includes('title') || m.includes('logline') ? 'world' : 'places';
    setOpenParts((prev) => new Set(prev).add(part));
    window.setTimeout(() => document.getElementById(`part-${part}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60);
  };

  const checklistPanel = (compact: boolean) => (
    <div className="craft-row" style={{ padding: compact ? '12px 14px' : '14px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ fontSize: compact ? 'var(--text-xs)' : 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>
        {compact ? 'Ready' : 'Ready to begin'}
      </div>
      {ready.ok ? (
        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-success)' }}>Ready to enter Story.</div>
      ) : (
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--ink-muted)' }}>
          {ready.missing.map((m) => (
            <li key={m}>
              <button
                type="button"
                className="btn-quiet"
                style={{ fontSize: 'var(--text-xs)', padding: 0, textAlign: 'left', color: 'var(--paper)' }}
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
          style={{ fontSize: 'var(--text-xs)', padding: 0, textAlign: 'left', color: 'var(--color-accent)' }}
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
    if (!worldId) return;
    await saveTyped();
    try {
      const check = await worldWriteReady(worldId);
      if (!check.ok) {
        setGateNote(check.missing.join(' · '));
        setError('A few things are still missing. They are listed above.');
        return;
      }
      await saveCreation(worldId, undefined);
    } catch (e) {
      setError(formatUserError(e));
      return;
    }
    openWorld(worldId);
  };

  const discardAndLeave = async () => {
    if (worldId) {
      const ok = await confirmDialog({
        title: 'Discard this world?',
        body: 'It has not begun yet. Everything in it will be deleted.',
        confirmLabel: 'Discard', cancelLabel: 'Keep editing', tone: 'danger'
      });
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

  /** The idea, saved as a world: the same world again after going back to the first screen. */
  const saveIdea = async (review: boolean): Promise<World> => {
    await flushAiPatch();
    const t = title.trim();
    const s = idea.trim();
    const row = worldId ? await db.worlds.get(worldId) : undefined;
    if (row) {
      const line = isAutoLogline(row.line, row.bible) ? { line: loglineFrom(s) } : {};
      await db.worlds.update(row.id, {
        title: t || row.title, bible: s, ...line, ...(review ? { creation: { step: 'review' as const } } : {}), updatedAt: Date.now()
      });
      return (await db.worlds.get(row.id)) ?? row;
    }
    const world = await createWorld({ title: t, line: loglineFrom(s), bible: s, premise: '', hue: hueFromText(s || t), ai });
    await saveCreation(world.id, { step: review ? 'review' : 'cast' });
    loadedRef.current = true;
    setAi(world.ai);
    setWorldId(world.id);
    useApp.setState({ creatingWorldId: world.id });
    return world;
  };

  const once = async (job: () => Promise<void>) => {
    if (runningRef.current || busy) return;
    runningRef.current = true;
    try {
      await job();
    } finally {
      runningRef.current = false;
    }
  };

  /** Build it with me: a few questions for a thin idea, then the cards. */
  const meetTheCast = (answered = questions) => once(async () => {
    const ctrl = new AbortController();
    buildAbortRef.current = ctrl;
    setError('');
    setBusy('Reading your idea…');
    try {
      const world = await saveIdea(false);
      if (answered === null && idea.trim().length < THIN_SEED_CHARS) {
        // Questions are a help, not a gate: if they fail, the cards are planned without them.
        const asked = await askWorldQuestions(world, { signal: ctrl.signal }, npcCast).catch(() => []);
        if (ctrl.signal.aborted) return;
        setQuestions(asked.map((q) => ({ question: q.question, answer: q.suggestion })));
        if (asked.length > 0) return;
      }
      setBusy('Finding the people in it…');
      await startCast(world, answered ? worldAnswersText(answered) : '', ctrl.signal);
      setBackToIdea(false);
    } catch (e) {
      if (!ctrl.signal.aborted) setError(formatUserError(e));
    } finally {
      buildAbortRef.current = null;
      setBusy(null);
    }
  });

  const writeItMyself = () => once(async () => {
    setError('');
    try {
      await saveIdea(true);
      setOpenParts(new Set<Part>(['you']));
    } catch (e) {
      setError(formatUserError(e));
    }
  });

  /** From the review page to the first one, while nothing has been built. */
  const backFromReview = async () => {
    await saveTyped();
    const row = worldId ? await db.worlds.get(worldId) : undefined;
    if (!row) return;
    setIdea(row.bible);
    setTitle(row.title === UNTITLED ? '' : row.title);
    await saveCreation(row.id, { step: 'cast' });
  };

  /** Write the world: from the approved cards, or whatever is still empty in one written by hand. */
  const buildWorld = () => once(async () => {
    if (!worldId) return;
    const ctrl = new AbortController();
    buildAbortRef.current = ctrl;
    setError('');
    setBusy('Writing the world…');
    try {
      await saveTyped();
      const row = await db.worlds.get(worldId);
      const s = row?.activeSeasonId ? await db.seasons.get(row.activeSeasonId) : undefined;
      const ep = await episodeForWorld(worldId, episode);
      if (!row || !s || !ep) throw new Error('World not found.');
      const opts = { signal: ctrl.signal, onProgress: (label: string) => { if (!ctrl.signal.aborted) setBusy(label); } };
      const cards = row.creation?.plan;
      const built = cards
        ? await buildFromCast(worldId, cards, opts)
        : await fleshOutWorldEverything(withoutAutoLine(row), s, ep, { ...opts, ...BUILD_TARGETS });
      const { repaired, flagged } = built.checked;
      setReviewBanner(flagged.length > 0 ? `One thing to check in what you wrote: ${flagged[0]}` : '');
      setReveal(repaired > 0
        ? `Its people, places, and history were checked against each other, and ${repaired} ${repaired === 1 ? 'loose end was' : 'loose ends were'} tied up.`
        : 'Its people, places, and history were checked against each other.');
      if (built.missed.length > 0) {
        setError(`Most of the world is written, but ${built.missed.length === 1 ? 'one part' : `${built.missed.length} parts`} did not finish: ${built.missed.join('; ')}. Press the build button again to finish just those.`);
      }
    } catch (e) {
      setError(ctrl.signal.aborted
        ? 'Stopped. Everything that finished was kept. Press the build button again to carry on from there.'
        : `${formatUserError(e)} Everything that finished was kept. Press the build button again to carry on.`);
    } finally {
      buildAbortRef.current = null;
      await reloadFromRows();
      setBusy(null);
    }
  });

  const working = !!busy || cardBusy;
  const redraftProps = { disabled: !!busy, before: saveTyped, after: reloadFromRows };
  const draftButton = (label: string, run: () => Promise<void>) => (
    <Button size="sm" disabled={!!busy} onClick={() => void run()}>{busy === label ? 'Writing…' : 'Draft it for me'}</Button>
  );
  const glance = (text: string | undefined, blank: string) =>
    (text ?? '').replace(/^#+.*$/gm, '').replace(/\s+/g, ' ').trim().slice(0, 220) || blank;
  const others = worldRow?.walkOns?.length ?? 0;
  const entries = worldRow?.lore?.length ?? 0;
  const nothingBuilt = npcCast.length === 0 && !(worldRow && isSectionedBible(worldRow.bible));

  const review = worldId && worldRow && step === 'review' && (
    <div className="flex flex-col gap-4">
      {hasAI && (plan || npcCast.length === 0 || !season?.premise.trim()) && (
        <div className="flex flex-col items-start gap-3 rounded-md border border-line bg-surface-2 p-4">
          <span className="text-sm text-fg">
            {plan
              ? 'Some of this world is not written yet.'
              : 'Write as much as you like, then let the AI write whatever is still empty. Your words stay as you wrote them.'}
          </span>
          <Button disabled={!!busy} onClick={() => void buildWorld()}>{plan ? 'Finish building it' : 'Build the rest for me'}</Button>
        </div>
      )}
      <WorldChangeBox
        worldId={worldId}
        title="Change something"
        placeholder="Make the town smaller. Give me a roommate. Less serious, more funny."
        onApplied={() => void reloadFromRows()}
      />
      {checklistPanel(false)}

      <ReviewPart
        id="you" title={player && player.name.trim() && player.name !== 'you' ? `You: ${player.name}` : 'You'}
        open={openParts.has('you')} onToggle={() => togglePart('you')}
        summary={glance(player?.summary, 'Who you play. A short description is enough to begin.')}
      >
        {player && (
          <>
              <Field label="Name">
                <SheetText value={player.name === 'you' ? '' : player.name} onCommit={(name) => { void patchPlayer({ name: name.trim() || 'you' }); }} />
              </Field>
              <Field label="Age">
                <SheetText value={player.age} onCommit={(age) => { void patchPlayer({ age }); }} />
              </Field>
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
              />
              {hasAI && (
                <div className="flex flex-wrap items-start gap-2">
                  {draftButton('Writing you…', draftPlayer)}
                  <RedraftButton worldId={worldId} what="your sheet" {...redraftProps} run={(opts) => redraftCharacter(worldId, player.id, opts)} />
                </div>
              )}
          </>
        )}
      </ReviewPart>

      <ReviewPart
        id="people" title="People" open={openParts.has('people')} onToggle={() => togglePart('people')}
        summary={[
          npcCast.map((c) => c.name).filter(Boolean).join(', ') || 'Nobody yet. The first chapter needs at least one person.',
          others > 0 ? `and ${others} in the background` : ''
        ].filter(Boolean).join(', ')}
      >
          {npcCast.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {npcCast.map((c) => (
                <CastCard
                  key={c.id} c={c} expanded={expandedCastId === c.id}
                  world={worldContext()}
                  hasAI={hasAI}
                  fleshBusy={busy === `Writing ${c.name || 'them'}…`}
                  onToggle={() => setExpandedCastId((id) => (id === c.id ? null : c.id))}
                  onRemove={() => void removeCastEntry(c.id)}
                  onPatch={(p) => { void patchCharacter(c.id, p); }}
                  onToggleSelfTag={() => void toggleSelfTag(c.id)}
                  changeBox={worldId ? (
                    <WorldChangeBox worldId={worldId} scope={{ kind: 'character', id: c.id }}
                      title={`Change ${c.name.trim() || 'this person'}`} placeholder="Make him kinder. She should be her sister, not her cousin." />
                  ) : undefined}
                  redraft={worldId ? (
                    <RedraftButton worldId={worldId} what={c.name ? `${c.name}’s sheet` : 'this sheet'} disabled={!!busy}
                      before={saveTyped} run={(opts) => redraftCharacter(worldId, c.id, opts)} />
                  ) : undefined}
                  onFlesh={() => void (async () => {
                    setBusy(`Writing ${c.name || 'them'}…`);
                    setError('');
                    try {
                      const cast = await db.characters.where('worldId').equals(worldId!).toArray();
                      const sheet = await fleshOutCharacter(worldContext(), c, cast, { opening: season?.premise ?? '' });
                      const row = (await db.characters.get(c.id)) ?? c;
                      await db.characters.update(c.id, { ...withCharacterMarks(row, sheet), updatedAt: Date.now() });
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
            <button className="btn-primary" style={{ padding: '8px 16px', fontSize: 'var(--text-xs)' }} disabled={!!busy || (!castName.trim() && !castNotes.trim())} onClick={() => void addCastPlain()}>+ Add</button>
            {hasAI && (
              <button className="btn-ghost" style={{ padding: '8px 16px', fontSize: 'var(--text-xs)' }}
                disabled={!!busy || (!castName.trim() && !castNotes.trim())} onClick={() => void addCastGenerate()}>
                Draft it for me
              </button>
            )}
            <FromWorldButton small quiet into={worldId} disabled={!!busy} />
          </div>
          {npcCast.length > 0 && (
            <button className="btn-quiet" style={{ alignSelf: 'flex-start', fontSize: 'var(--text-xs)' }} onClick={() => openFullEditor('cast')}>
              full editor → Cast
            </button>
          )}
          <BackgroundPeople
            inside world={worldRow} places={places} cast={characters} chapter={episode ?? null} hasAI={hasAI} onCast={setExpandedCastId}
          />
      </ReviewPart>

      <ReviewPart
        id="places" title="Places" open={openParts.has('places')} onToggle={() => togglePart('places')}
        summary={places.map((l) => l.name).filter(Boolean).join(', ') || 'Nowhere yet. Add a place and mark it as where the story opens.'}
      >
          {places.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {places.map((l) => (
                <PlaceCard
                  key={l.id} l={l} expanded={expandedPlaceId === l.id}
                  world={worldContext()}
                  cast={characters}
                  places={places}
                  dismissedIds={placeDismissedById.current.get(l.id) ?? []}
                  isOpening={episode?.locationId === l.id}
                  hasAI={hasAI}
                  fleshBusy={busy === `Writing ${l.name || 'the place'}…`}
                  onToggle={() => setExpandedPlaceId((id) => (id === l.id ? null : l.id))}
                  onRemove={() => void removePlaceEntry(l.id)}
                  onSetOpening={() => void setOpeningPlace(l.id)}
                  onPatch={(p) => { void patchPlace(l.id, p); }}
                  onDismissedIds={(ids) => { placeDismissedById.current.set(l.id, ids); }}
                  changeBox={worldId ? (
                    <WorldChangeBox worldId={worldId} scope={{ kind: 'place', id: l.id }}
                      title={`Change ${l.name.trim() || 'this place'}`} placeholder="Make it smaller and shabbier." />
                  ) : undefined}
                  redraft={worldId ? (
                    <RedraftButton worldId={worldId} what={l.name ? `${l.name}’s sheet` : 'this sheet'} disabled={!!busy}
                      before={saveTyped} run={(opts) => redraftPlace(worldId, l.id, opts)} />
                  ) : undefined}
                  onFlesh={() => void (async () => {
                    setBusy(`Writing ${l.name || 'the place'}…`);
                    setError('');
                    try {
                      const sheet = await fleshOutLocation(worldContext(), l, {
                        cast: characters,
                        places: places.map((place) => ({ id: place.id, name: place.name })),
                        dismissedIds: placeDismissedById.current.get(l.id) ?? []
                      });
                      const row = (await db.locations.get(l.id)) ?? l;
                      await writePlacePatch(l.id, withPlaceMarks(row, sheet));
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
            <button className="btn-primary" style={{ padding: '8px 16px', fontSize: 'var(--text-xs)' }} disabled={!!busy || (!placeName.trim() && !placeNotes.trim())} onClick={() => void addPlacePlain()}>+ Add</button>
            {hasAI && (
              <button className="btn-ghost" style={{ padding: '8px 16px', fontSize: 'var(--text-xs)' }}
                disabled={!!busy || (!placeName.trim() && !placeNotes.trim())} onClick={() => void addPlaceGenerate()}>
                Draft it for me
              </button>
            )}
            <FromWorldButton small quiet into={worldId} disabled={!!busy} />
          </div>
          {hasAI && worldId && (
            <MorePlaces
              worldId={worldId} any={places.length > 0}
              onAdded={async (added) => {
                await linkFirstPlace(added[0].id);
                for (const p of added) await seedBlankResidentLocations(p.residentIds, p.name);
              }}
            />
          )}
          {places.length > 0 && (
            <button className="btn-quiet" style={{ alignSelf: 'flex-start', fontSize: 'var(--text-xs)' }} onClick={() => openFullEditor('locations')}>
              full editor → Places
            </button>
          )}
      </ReviewPart>

      <ReviewPart
        id="opening" title="How it opens" open={openParts.has('opening')} onToggle={() => togglePart('opening')}
        summary={glance(season?.premise, 'What is happening as the story starts, and the date.')}
      >
        <Field label="Opening">
          <SheetText rows={5} value={season?.premise ?? ''} onCommit={patchPremise} placeholder="What is happening as it starts." />
        </Field>
        {hasAI && seasonId && (
          <div className="flex flex-wrap items-start gap-2">
            {draftButton('Writing the opening…', draftOpening)}
            <RedraftButton worldId={worldId} what="the opening" {...redraftProps} run={(opts) => redraftOpening(worldId, seasonId, opts)} />
          </div>
        )}
        {turnCount === 0 && <StartDateFields world={worldRow} narrow={narrow} />}
        {season && (
          <Field label={`Season ${season.number}`} note="what it asks, and where it is heading">
            <SeasonPlan world={worldRow} season={season} chapter={episode ?? null} hasAI={hasAI} />
          </Field>
        )}
      </ReviewPart>

      <ReviewPart
        id="world" title="The world" open={openParts.has('world')} onToggle={() => togglePart('world')}
        summary={`${glance(worldRow.bible, 'Where it is and what life is like there.')}${entries > 0 ? ` · ${entries} in the lorebook` : ''}`}
      >
        <Field label="Title">
          <SheetText value={worldRow.title === UNTITLED ? '' : worldRow.title} onCommit={(t) => patchWorld({ title: t.trim() || UNTITLED })} />
        </Field>
        <Field label="In one sentence">
          <SheetText value={worldRow.line} onCommit={(line) => patchWorld({ line })} />
        </Field>
        <Field label="World notes">
          <SheetText rows={14} value={worldRow.bible} onCommit={(bible) => patchWorld({ bible })} />
        </Field>
        {hasAI && (
          <div className="flex flex-wrap items-start gap-2">
            {draftButton('Writing the world…', draftWorldText)}
            <RedraftButton worldId={worldId} what="the world" {...redraftProps} run={(opts) => redraftBible(worldId, opts)} />
          </div>
        )}
        <Field label="Lorebook" note="looked up when it comes up">
          <Lorebook world={worldRow} hasAI={hasAI} />
        </Field>
      </ReviewPart>

      <ReviewPart
        id="style" title="How it is written" open={openParts.has('style')} onToggle={() => togglePart('style')}
        summary={`${ai.mature ? 'Adult world' : 'General audience'}, ${ai.pov} person, ${ai.tense} tense.`}
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <AdultSwitch ai={ai} onChange={patchAI} />
          <PovChoice ai={ai} onChange={patchAI} />
        </div>
        <StoryStyle ai={ai} onChange={patchAI} />
        <Field label="Rules it never breaks" note="one per line">
          <textarea
            rows={3}
            value={ai.narratorRules.join('\n')}
            onChange={(e) => patchAI({ narratorRules: e.target.value.split('\n') })}
            onBlur={() => patchAI({ narratorRules: ai.narratorRules.map((l) => l.trim()).filter(Boolean) })}
            placeholder="Never skip time without asking."
          />
        </Field>
        {hasAI && (
          <div className="flex flex-wrap items-start gap-2">
            {draftButton('Writing the rules…', draftRules)}
            <RedraftButton worldId={worldId} what="the narrator rules" {...redraftProps} run={(opts) => redraftRules(worldId, opts)} />
          </div>
        )}
        <Field label="Anything else the writer should know">
          <textarea rows={3} value={ai.customInstructions} onChange={(e) => patchAI({ customInstructions: e.target.value })} />
        </Field>
      </ReviewPart>

      <ReviewPart
        id="known" title="What is already true" open={openParts.has('known')} onToggle={() => togglePart('known')}
        summary={`${continuity.length} ${continuity.length === 1 ? 'fact' : 'facts'}, ${threads.length} open ${threads.length === 1 ? 'thread' : 'threads'}.`}
      >
          <div className="craft-row" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>Opening continuity</div>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>
              {continuity.length} fact{continuity.length === 1 ? '' : 's'} · {threads.length} open thread{threads.length === 1 ? '' : 's'}
              {turnCount > 0 ? ` · ${turnCount} opening turn${turnCount === 1 ? '' : 's'}` : ''}
            </div>
            {continuity.slice(0, 4).map((f) => (
              <div key={f.id} style={{ fontSize: 'var(--text-xs)', lineHeight: 1.5, color: 'var(--paper)' }}>· {f.text}</div>
            ))}
            {threads.slice(0, 4).map((t) => (
              <div key={t.id} style={{ fontSize: 'var(--text-xs)', lineHeight: 1.5, color: 'var(--color-fg-muted)' }}>{t.text}</div>
            ))}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {hasAI && (
                <button className="btn-ghost" style={{ alignSelf: 'flex-start' }} disabled={!!busy} onClick={() => void runSeedMemory()}>
                  {busy === 'Seeding opening memory…' ? 'Writing…' : 'Write what is already true'}
                </button>
              )}
              {hasAI && turnCount === 0 && (
                <button className="btn-ghost" style={{ alignSelf: 'flex-start' }} disabled={!!busy} onClick={() => void runColdOpen()}>
                  {busy === 'Writing the opening scene…' ? 'Writing…' : 'Write the opening scene'}
                </button>
              )}
            </div>
          </div>

          <div className="craft-row" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>Relationships</div>
            {relationshipLines.length === 0 ? (
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>
                No cast links yet — flesh cast or re-link after NPCs exist.
              </div>
            ) : (
              relationshipLines.map((line) => (
                <div key={line.key} style={{ fontSize: 'var(--text-xs)', lineHeight: 1.5, color: 'var(--paper)' }}>
                  {line.text}
                </div>
              ))
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {hasAI && worldId && npcCast.length > 0 && (
                <RedraftButton worldId={worldId} what="the ties" disabled={!!busy}
                  before={saveTyped} run={(opts) => redraftTies(worldId, null, opts)} />
              )}
              {npcCast.length > 0 && (
                <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} onClick={() => openFullEditor('cast')}>
                  full editor → Cast
                </button>
              )}
            </div>
          </div>
          <Field label="Things" note="who has what as it opens">
            <Things world={worldRow} hasAI={hasAI} />
          </Field>
      </ReviewPart>

      {hasAI && npcCast.length > 0 && (
        <WorldRedraftPanel worldId={worldId} disabled={!!busy} before={saveTyped} after={reloadFromRows} />
      )}
      {gateNote && <p className="m-0 text-xs text-fg-muted">{gateNote}</p>}
    </div>
  );

  const heads: Record<Step, { title: string; body: string }> = {
    idea: {
      title: 'What’s the story?',
      body: 'Who you are, who’s around you, where it is, what you’re in the mood for. A sentence, a page, or notes you already have.'
    },
    cast: {
      title: 'Meet the cast',
      body: 'Nobody is written in full yet. Keep who you like, swap who you don’t, and say what to change.'
    },
    review: {
      title: 'Look it over',
      body: 'Open any part to read or edit it, or just say what to change. When it feels right, open the first chapter.'
    }
  };
  const stepIndex = STEPS.indexOf(step);

  // Each screen starts at its top.
  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => { pageRef.current?.scrollTo?.({ top: 0 }); }, [step]);

  // The cover you are making, beside the form: derived from what you have typed until the world
  // has a look of its own.
  const previewLook = worldRow?.look
    ? lookOf(worldRow)
    : deriveLook({
        id: worldId ?? 'draft', hue: worldRow?.hue ?? hueFromText(idea || title), title: title || worldRow?.title || '',
        line: worldRow?.line ?? idea.slice(0, 140), bible: worldRow?.bible ?? idea,
        storyStance: worldRow ? storyStanceOf(worldRow) : 'longform'
      });
  const previewTitle = (worldRow?.title && worldRow.title !== UNTITLED ? worldRow.title : title.trim()) || 'Your world';
  const previewLine = worldRow?.line || idea.split(/(?<=[.!?])\s/)[0]?.slice(0, 120) || '';

  return (
    <SheetFlushContext.Provider value={flushesRef}>
    <div ref={pageRef} className="fade-in min-h-0 h-full flex-1 overflow-auto">
      <div className={`mx-auto grid gap-12 ${narrow ? 'px-4 py-8' : 'px-10 py-12 max-w-6xl onboard-grid'}`}>
      <div className="flex flex-col gap-8 min-w-0 max-w-2xl">
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between text-xs text-fg-muted">
            <span>Making a world</span>
            <span>Step {stepIndex + 1} of {STEPS.length}</span>
          </div>
          <div
            className="flex gap-1" role="progressbar" aria-label="Progress"
            aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={stepIndex + 1}
          >
            {STEPS.map((id, i) => <span key={id} className={`h-1 flex-1 rounded-full ${i <= stepIndex ? 'bg-accent' : 'bg-surface-3'}`} />)}
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <h1 className="m-0 font-display font-normal text-2xl sm:text-display text-fg">{heads[step].title}</h1>
          <p className="m-0 text-base text-fg-muted max-w-prose">{heads[step].body}</p>
          {reviewBanner && step === 'review' && (
            <div className="rounded-md border border-line bg-surface-2 px-4 py-3 text-sm text-fg">{reviewBanner}</div>
          )}
        </div>

        {step === 'idea' && (
          <IdeaStep
            idea={idea} onIdea={setIdea} title={title} onTitle={setTitle} ai={ai} onAi={patchAI}
            questions={questions} onQuestions={setQuestions} busy={working} hasAI={hasAI}
            onSkipQuestions={() => { setQuestions([]); void meetTheCast([]); }}
            along={(
              <ComesAlong
                into={worldId} disabled={working} begin={async () => (await saveIdea(false)).id}
                onDone={async () => { const id = useApp.getState().creatingWorldId; if (id) await refreshCards(id); }}
              />
            )}
          />
        )}
        {step === 'cast' && worldRow && creation && plan && (
          <MeetCast world={worldRow} creation={{ ...creation, plan }} disabled={!!busy} onBusy={setCardBusy} />
        )}
        {review}

        {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
        {busy && (
          <div role="status" className="flex flex-wrap items-center gap-3 text-sm text-fg-muted">
            <Spin className="text-accent" />
            <span>{busy}</span>
            {buildAbortRef.current && (
              <Button variant="quiet" size="sm" onClick={() => buildAbortRef.current?.abort()}>Stop</Button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 mt-auto pt-4 border-t border-line">
          {step === 'idea' && hasAI && (
            <Button variant="primary" size="lg" disabled={working || (!idea.trim() && !title.trim())} onClick={() => void meetTheCast()}>
              {plan ? 'Find a new cast' : 'Build it with me'}
            </Button>
          )}
          {step === 'idea' && (plan
            ? <Button size="lg" disabled={working} onClick={() => setBackToIdea(false)}>Back to the cast</Button>
            : (
              <Button size="lg" variant={hasAI ? 'secondary' : 'primary'} disabled={working} onClick={() => void writeItMyself()}>
                I’ll write it myself
              </Button>
            ))}
          {step === 'cast' && (
            <>
              <Button disabled={working} onClick={() => setBackToIdea(true)}>Back</Button>
              <Button variant="primary" size="lg" disabled={working || !plan?.characters.length} onClick={() => void buildWorld()}>
                Write this world
              </Button>
            </>
          )}
          {step === 'review' && (
            <>
              {nothingBuilt && <Button disabled={working} onClick={() => void backFromReview()}>Back</Button>}
              <Button variant="primary" size="lg" disabled={working || !ready.ok} onClick={() => void finish()}>Open the first chapter</Button>
            </>
          )}
          <Button variant="quiet" disabled={working} onClick={() => void discardAndLeave()}>
            {worldId ? 'Discard this world' : 'Back to your worlds'}
          </Button>
          <div className="ml-auto"><LegalLinks /></div>
        </div>
      </div>

      {!narrow && (
        <aside className="onboard-preview flex flex-col gap-3" aria-label="Your world so far">
          <Cover look={previewLook} title={previewTitle} line={previewLine} />
          <p className="m-0 text-xs text-fg-muted">
            {worldRow?.look ? 'Its look, chosen for it.' : 'Its cover takes shape as you write.'}{' '}
            {PAIRINGS[previewLook.type].label} type, {previewLook.palette.ground} pages.
          </p>
        </aside>
      )}
      </div>

      {reveal && worldRow && (
        <WorldReveal
          look={lookOf(worldRow)}
          title={worldRow.title}
          line={worldRow.line}
          note={reveal}
          onContinue={() => setReveal(null)}
        />
      )}
    </div>
    </SheetFlushContext.Provider>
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

function CastCard({ c, expanded, world, hasAI, fleshBusy, onToggle, onRemove, onPatch, onToggleSelfTag, onFlesh, redraft, changeBox }: {
  c: Character; changeBox?: ReactNode; expanded: boolean; world: World; hasAI: boolean; fleshBusy: boolean; redraft?: ReactNode;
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
          <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>{c.name || 'unnamed'}{c.selfTag ? ' · me' : ''}</div>
          {(c.role || (!c.isPlayer && characterImportance(c) !== 'regular')) && (
            <div style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {c.role}
              {!c.isPlayer && characterImportance(c) !== 'regular' ? `${c.role ? ' · ' : ''}${characterImportance(c)}` : ''}
            </div>
          )}
        </div>
        <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)', flexShrink: 0 }} onClick={(e) => { e.stopPropagation(); onRemove(); }}>remove</button>
        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', flexShrink: 0 }}>{expanded ? '▲' : '▼'}</span>
      </div>
      {expanded && (
        <div style={{ padding: '2px 14px 14px', display: 'flex', flexDirection: 'column', gap: 10 }} onClick={(e) => e.stopPropagation()}>
          {changeBox}
          {primary && (
            <div style={{
              height: 140, borderRadius: 12, border: '1px solid var(--rule)',
              backgroundImage: `url(${primary})`, backgroundSize: 'cover', backgroundPosition: 'center top'
            }} />
          )}
          <CharacterPortraitTools
            key={c.id}
            character={c}
            world={world}
          />
          <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)', alignSelf: 'flex-start' }} onClick={onToggleSelfTag}>
            {c.selfTag ? 'This is me (undo)' : 'This is me'}
          </button>
          {hasAI && (
            <div className="flex flex-wrap items-start gap-2">
              <button className="btn-ghost" style={{ fontSize: 'var(--text-xs)', padding: '6px 12px' }} disabled={fleshBusy} onClick={onFlesh}>
                {fleshBusy ? 'Working…' : 'Fill in this sheet'}
              </button>
              {redraft}
            </div>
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

function PlaceCard({ l, world, cast, places, dismissedIds, expanded, isOpening, hasAI, fleshBusy, onToggle, onRemove, onSetOpening, onPatch, onDismissedIds, onFlesh, redraft, changeBox }: {
  l: Location; changeBox?: ReactNode; world: World; cast: Character[]; places: Location[]; dismissedIds: string[];
  expanded: boolean; isOpening: boolean; hasAI: boolean; fleshBusy: boolean; redraft?: ReactNode;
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
          <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>
            {l.name || 'unnamed'}{isOpening ? ' · story opens here' : ''}
          </div>
          {(placeWhereLine(l, places) || (l.residentIds ?? []).length > 0) && (
            <div style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {[
                placeWhereLine(l, places) && `in ${placeWhereLine(l, places)}`,
                (l.residentIds ?? []).map((id) => cast.find((person) => person.id === id)?.name.trim()).filter(Boolean).join(', ')
              ].filter(Boolean).join(' · ')}
            </div>
          )}
        </div>
        <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)', flexShrink: 0 }} onClick={(e) => { e.stopPropagation(); onRemove(); }}>remove</button>
        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', flexShrink: 0 }}>{expanded ? '▲' : '▼'}</span>
      </div>
      {expanded && (
        <div style={{ padding: '2px 14px 14px', display: 'flex', flexDirection: 'column', gap: 10 }} onClick={(e) => e.stopPropagation()}>
          {changeBox}
          <PlacePhotoTools
            location={l}
            world={world}
            onChange={(next) => onPatch(next)}
          />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {!isOpening && (
              <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} onClick={onSetOpening}>open the story here</button>
            )}
            {hasAI && (
              <button className="btn-ghost" style={{ fontSize: 'var(--text-xs)', padding: '6px 12px' }} disabled={fleshBusy} onClick={onFlesh}>
                {fleshBusy ? 'Working…' : 'Fill in this sheet'}
              </button>
            )}
            {hasAI && redraft}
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

