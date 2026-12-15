import { confirmDialog } from '../ui/kit';
import { useLiveQuery } from 'dexie-react-hooks';
import { RedraftButton } from '../ui/kit/RedraftButton';
import { WorldRedraftPanel } from '../components/WorldRedraftPanel';
import { redraftBible, redraftCharacter, redraftOpening, redraftPlace, redraftRules, redraftTies } from '../ai/redraft';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ChangeEvent, type MutableRefObject, type ReactNode } from 'react';
import {
  askWorldQuestions, draftColdOpenNarration, draftGoalMeanings, draftPlayerGoals, fleshOutCharacter, fleshOutLocation,
  fleshOutNarratorRules, fleshOutPremise, fleshOutWorldEverything,
  fleshOutWorldLore, fleshSectionsToRun, lorePatch, seedBlankResidentLocations, seedOpeningMemory,
  THIN_SEED_CHARS, worldAnswersText, type WorldLoreResult, type WorldSeedHints
} from '../ai/engine';
import { characterImportance } from '../ai/characterWeight';
import { PlayerGoalsEditor, WorldBondPaceChips } from '../components/BondScores';
import { CharacterPortraitTools } from '../components/CharacterPortraitTools';
import { AppearanceFields } from '../components/AppearanceFields';
import { StoryWeightPicker } from '../components/StoryWeightPicker';
import { PlacePhotoTools } from '../components/PlacePhotoTools';
import { PlaceSettingFields } from '../components/PlaceSettingFields';
import { StartDateFields } from '../components/StoryDateFields';
import { patchPlace as writePlacePatch, placeWhereLine, removePlace, setScenePlace } from '../places';
import { db, deleteWorld, safeWrite } from '../db';
import { premiseMarks, rulesMarks, withCharacterMarks, withPlaceMarks } from '../provenance';
import { isAutoLogline, loglineFrom } from '../ai/worldBible';
import { formatUserError } from '../errors';
import { useApp } from '../store/app';
import { resolveModel, useSettings } from '../store/settings';
import type { Character, CharacterState, Episode, Location, Season, World, WorldAISettings } from '../types';
import { characterAvatarStyle } from '../ui/avatar';
import { Bar, Chip, ErrorNote, Field, Toggle, editorsStacked, useViewport } from '../ui/bits';
import { avatarStyle, ACCENT } from '../ui/theme';
import { LegalLinks } from './Legal';
import { WorldReveal } from '../components/WorldReveal';
import { Button, Spin } from '../ui/kit';
import { Cover, deriveLook, lookOf, PAIRINGS } from '../ui/worldLook';
import {
  applyStanceToAi, characterPortraits, createWorld, DEFAULT_AI, emptyCharacter, emptyLocation,
  evaluateWorldWriteReady, shapeTagFor,
  stanceFromShapeIndex, STORY_STANCES, worldWriteReady, deleteCharacter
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
    line: 'Write each part yourself: the world, how it sounds, you, the people, the places. The AI helps only when you ask.'
  },
  {
    label: 'From an idea',
    line: 'Describe it in a few lines and the AI builds the rest. You look it over and change anything before it begins.'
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
      <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>A few questions first</div>
      <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--ink-muted)' }}>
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

/** A world's hue from its first words, so the cover you watch take shape keeps its color once saved. */
function hueFromText(text: string): number {
  let h = 2166136261;
  for (const ch of text.trim().toLowerCase().slice(0, 80)) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 360;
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
  /** Set when a build finishes: the world's cover is shown, with what the final check did. */
  const [reveal, setReveal] = useState<string | null>(null);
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

  /** Save an opening still waiting on its typing pause, so the build sees it. */
  const flushPremise = async () => {
    if (premiseTimerRef.current == null || !seasonId) return;
    window.clearTimeout(premiseTimerRef.current);
    premiseTimerRef.current = null;
    await safeWrite(() => db.seasons.update(seasonId, { premise, updatedAt: Date.now() }), setError);
  };

  const setPremiseAndSave = (v: string) => {
    setPremise(v);
    if (!seasonId) return;
    if (premiseTimerRef.current != null) window.clearTimeout(premiseTimerRef.current);
    premiseTimerRef.current = window.setTimeout(() => {
      premiseTimerRef.current = null;
      void safeWrite(() => db.seasons.update(seasonId, { premise: v, updatedAt: Date.now() }), setError);
    }, 400);
  };

  /** "Fill in everything" in flight: Cancel aborts it. */
  const fleshAbortRef = useRef<AbortController | null>(null);
  /** Next is running: a second click must not create a second world. */
  const nextRunningRef = useRef(false);

  /** Current world state (title/seed/ai + who's already in it) shaped for AI context, live or not. */
  const worldContext = (): World => {
    const preview = previewWorld(title.trim(), seed.trim(), ai, storyStance);
    // Once saved, the real logline and season: the preview's line is only the notes cut short.
    const base = worldRow
      ? { ...preview, id: worldRow.id, activeSeasonId: worldRow.activeSeasonId, aiDraft: worldRow.aiDraft,
          line: isAutoLogline(worldRow.line, worldRow.bible) ? '' : worldRow.line }
      : { ...preview, line: '' };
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

  /**
   * The world sheet as the person typed it: no shape tag or cast list folded into the bible.
   * A logline the app cut from the text is left blank, so the AI writes a real one.
   */
  const seedWorld = async (): Promise<World> => {
    const base = previewWorld(title.trim(), seed.trim(), ai, storyStance);
    const saved = worldId ? await db.worlds.get(worldId) : undefined;
    if (!saved) return { ...base, line: '' };
    return { ...saved, title: base.title, bible: base.bible, ai, line: isAutoLogline(saved.line, saved.bible) ? '' : saved.line };
  };

  /**
   * Before a redraft: everything typed is saved, so the redraft starts from it (and Undo puts it
   * back). On step 1 the world text in the boxes is saved too.
   */
  const saveForRedraft = async () => {
    await commitFocusedField();
    await flushAiPatch();
    await flushPremise();
    if (step === 1 && worldId) {
      const t = title.trim();
      const s = seed.trim();
      await safeWrite(async () => {
        const row = await db.worlds.get(worldId);
        if (!row || (row.title === t && row.bible === s)) return;
        const line = isAutoLogline(row.line, row.bible) ? { line: loglineFrom(s) } : {};
        await db.worlds.update(worldId, { title: t, bible: s, ...line, updatedAt: Date.now() });
      }, setError);
    }
  };

  /** After a redraft or its undo: the boxes this screen holds show the rows again. */
  const reloadFromRows = async () => {
    if (!worldId) return;
    const [w, se] = await Promise.all([db.worlds.get(worldId), seasonId ? db.seasons.get(seasonId) : undefined]);
    if (w) {
      setTitle(w.title);
      setSeed(w.bible);
      setAi(w.ai);
    }
    if (se) setPremise(se.premise);
  };

  /** A lore draft made before the world is saved: its logline, calendar, and marks go in with it. */
  const pendingLoreRef = useRef<WorldLoreResult | null>(null);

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
    setBusy('Writing the world…');
    setError('');
    try {
      const result = await fleshOutWorldLore(await seedWorld(), {}, seedHints(answered));
      setTitle(result.title);
      setSeed(result.bible);
      if (worldId) {
        void safeWrite(async () => {
          const w = await db.worlds.get(worldId);
          if (w) await db.worlds.update(worldId, { ...lorePatch(w, result), updatedAt: Date.now() });
        }, setError);
      } else {
        pendingLoreRef.current = result;
      }
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setBusy(null);
    }
  };

  const fleshOutRules = async () => {
    setBusy('Writing the rules…');
    setError('');
    try {
      const rules = await fleshOutNarratorRules(worldContext());
      setAi((prev) => ({ ...prev, narratorRules: rules }));
      if (worldId) {
        // Typed changes go first, so the draft lands on top of them and not the other way round.
        flushAiPatch();
        await safeWrite(async () => {
          const row = await db.worlds.get(worldId);
          if (!row) return;
          await db.worlds.update(worldId, {
            ai: { ...row.ai, narratorRules: rules }, aiDraft: rulesMarks(row, rules), updatedAt: Date.now()
          });
        }, setError);
      }
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setBusy(null);
    }
  };

  const fleshOutPremiseField = async () => {
    setBusy('Writing the opening…');
    setError('');
    try {
      const result = await fleshOutPremise(worldContext(), previewSeason(premise));
      if (premiseTimerRef.current != null) window.clearTimeout(premiseTimerRef.current);
      premiseTimerRef.current = null;
      setPremise(result);
      if (seasonId) {
        await safeWrite(async () => {
          const row = await db.seasons.get(seasonId);
          if (!row) return;
          await db.seasons.update(seasonId, { premise: result, aiDraft: premiseMarks(row, result), updatedAt: Date.now() });
        }, setError);
      }
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setBusy(null);
    }
  };

  const fleshPlayer = async () => {
    if (!worldId || !player) return;
    setBusy('Writing you…');
    setError('');
    try {
      const cast = await db.characters.where('worldId').equals(worldId).toArray();
      const sheet = await fleshOutCharacter(worldContext(), player, cast, { opening: premise });
      const row = (await db.characters.get(player.id)) ?? player;
      await db.characters.update(player.id, { ...withCharacterMarks(row, sheet), isPlayer: true, updatedAt: Date.now() });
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
      const sheet = await fleshOutCharacter(worldContext(), draft, existingCast, { opening: premise });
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
      setError('A few things are still missing. They are listed below.');
      return;
    }
    if (check.warnings.length) setGateNote(check.warnings.join(' · '));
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
    await flushPremise();
    const ctrl = new AbortController();
    fleshAbortRef.current = ctrl;
    try {
      const world = await db.worlds.get(worldId);
      const s = await db.seasons.get(seasonId);
      if (!world || !s) throw new Error('World not found — finish giving it one true thing first.');
      // Persist stance (and a Shape: tag when instructions are still generated/empty).
      const stance = stanceFromShapeIndex(shape);
      const nextAi = applyStanceToAi(world.ai, stance);
      // Only a real change is written: a write here would make the build's last check look stale.
      if (world.storyStance !== stance || nextAi.customInstructions !== world.ai.customInstructions) {
        await db.worlds.update(world.id, { storyStance: stance, ai: nextAi, updatedAt: Date.now() });
      }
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
        sections.lore ? 'Writing the world…'
          : sections.premise ? 'Writing the opening…'
            : sections.rules ? 'Writing the rules…'
              : sections.player ? 'Writing you…'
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
        'Built from your idea. Look over you, the people, the places, and the story so far, and change anything.' +
        (flagged.length > 0 ? ` One thing to check in what you wrote: ${flagged[0]}` : '')
      );
      if (opts?.jumpToReview !== false) {
        setReveal(repaired > 0
          ? `Its people, places, and history were checked against each other, and ${repaired} ${repaired === 1 ? 'loose end was' : 'loose ends were'} tied up.`
          : 'Its people, places, and history were checked against each other.');
      }
      if (built.missed.length > 0) {
        setError(`Most of the world is built, but ${built.missed.length === 1 ? 'one step' : `${built.missed.length} steps`} did not finish: ${built.missed.join('; ')}. Press Build the rest for me to finish just those.`);
      }
      setStep(opts?.jumpToReview === false ? step : 3);
    } catch (e) {
      if (ctrl.signal.aborted) {
        setError('Stopped. Everything that finished was kept. Press Build the rest for me to carry on from there.');
      } else {
        const message = formatUserError(e);
        setError(/too long|timed out/i.test(message)
          ? 'One step took too long. Everything that finished was kept. Press Build the rest for me to carry on, or choose a faster helper model in Settings.'
          : `${message} Everything that finished was kept. Press Build the rest for me to carry on.`);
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
      <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>Build the rest for me</div>
      <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--ink-muted)' }}>
        Writes whatever is still empty: the world's notes, the opening, you, the people, the places, and how they know each other. Then it checks the whole world for contradictions. What you wrote stays as you wrote it.
        Or write each part yourself; the story opens once everything is ready.
      </div>
      {!utilityModel && (
        <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.5, color: 'var(--color-accent)' }}>
          No helper model is set, so this uses your writing model. A fast helper model in Settings makes it several times quicker.
        </div>
      )}
      <button
        className="btn-ghost"
        style={{ padding: '9px 16px', fontSize: 'var(--text-xs)', alignSelf: 'flex-start' }}
        disabled={!!busy}
        onClick={() => void runFleshEverything()}
      >
        {busy || 'Build the rest for me'}
      </button>
      <WorldRedraftPanel worldId={worldId} disabled={!!busy} before={saveForRedraft} after={reloadFromRows} />
    </div>
  ) : null;

  const steps = [
    {
      title: 'How do you want to begin?',
      body: 'Build it with the AI from one idea, or write each part yourself. You can change everything later.',
      cta: 'Next',
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <OptionList options={LANES} value={lane} onChange={(i) => { setLane(i); setReviewBanner(''); }} />
          <div style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--paper)' }}>Story shape</div>
          <OptionList options={STORY_STANCES} value={shape} onChange={persistShape} />
          {!hasAI && (
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-accent)' }}>
              No writing model yet. You can write every part yourself, and the AI can help once you add a model in Settings.
            </div>
          )}
        </div>
      )
    },
    ideaLane
      ? {
          title: 'Describe your world.',
          body: 'Where it is, who you are in it, and what is happening as it opens. A sentence or a page.',
          cta: 'Next',
          content: (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <textarea
                rows={8}
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
                placeholder="e.g. I want a tense harbour intrigue where I’m living under a false name, the debt ledger is public, and the registrar who noticed my handwriting has asked for a meeting in the long room…"
                className="serif"
                style={{ fontSize: 'var(--text-base)', lineHeight: 1.65 }}
              />
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Title (optional — leave blank to name it yourself later)"
              />
              {hasAI && (
                <div className="flex flex-wrap items-start gap-2">
                  <button className="btn-ghost" disabled={!!busy || (!title.trim() && !seed.trim())} onClick={() => void fleshOutSeed()}>
                    {busy === 'Writing the world…' ? 'Writing…' : 'Draft it for me'}
                  </button>
                  {worldId && (
                    <RedraftButton worldId={worldId} what="the world" disabled={!!busy}
                      before={saveForRedraft} after={reloadFromRows} run={(opts) => redraftBible(worldId, opts)} />
                  )}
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
          title: 'Start with one true thing.',
          body: 'A place, a rule, or a situation. One sentence is enough; the AI can build out the rest.',
          cta: 'Next',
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
                className="serif" style={{ fontSize: 'var(--text-base)', lineHeight: 1.65 }}
              />
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title (optional)" />
              {hasAI && (
                <div className="flex flex-wrap items-start gap-2">
                  <button className="btn-ghost" disabled={!!busy || (!title.trim() && !seed.trim())} onClick={() => void fleshOutSeed()}>
                    {busy === 'Writing the world…' ? 'Writing…' : 'Draft it for me'}
                  </button>
                  {worldId && (
                    <RedraftButton worldId={worldId} what="the world" disabled={!!busy}
                      before={saveForRedraft} after={reloadFromRows} run={(opts) => redraftBible(worldId, opts)} />
                  )}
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
        },
    {
          title: 'How should this world write?',
          body: 'Point of view, tense, and how it sounds. You can change these any time from Edit world.',
          cta: 'Next',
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
                <div style={{ flex: 1, minWidth: 0, fontSize: 'var(--text-xs)', lineHeight: 1.55, color: 'var(--ink-muted)' }}>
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
                <div className="flex flex-wrap items-start gap-2">
                  <button className="btn-ghost" disabled={!!busy} onClick={() => void fleshOutPremiseField()}>
                    {busy === 'Writing the opening…' ? 'Writing…' : 'Draft it for me'}
                  </button>
                  {worldId && seasonId && (
                    <RedraftButton worldId={worldId} what="the opening" disabled={!!busy}
                      before={saveForRedraft} after={reloadFromRows} run={(opts) => redraftOpening(worldId, seasonId, opts)} />
                  )}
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
                <div className="flex flex-wrap items-start gap-2">
                  <button className="btn-ghost" disabled={!!busy} onClick={() => void fleshOutRules()}>
                    {busy === 'Writing the rules…' ? 'Writing…' : 'Draft it for me'}
                  </button>
                  {worldId && (
                    <RedraftButton worldId={worldId} what="the narrator rules" disabled={!!busy}
                      before={saveForRedraft} after={reloadFromRows} run={(opts) => redraftRules(worldId, opts)} />
                  )}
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
      body: 'The person you play. A short description, or what you want right now, is enough to begin.',
      cta: 'Next',
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {checklistPanel(true)}
          {!player ? (
            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-muted)' }}>Player sheet not found — go back one step and recreate the world.</div>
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
                <div className="flex flex-wrap items-start gap-2">
                  <button className="btn-ghost" disabled={!!busy} onClick={() => void fleshPlayer()}>
                    {busy === 'Writing you…' ? 'Writing…' : 'Draft it for me'}
                  </button>
                  {worldId && (
                    <RedraftButton worldId={worldId} what="your sheet" disabled={!!busy}
                      before={saveForRedraft} run={(opts) => redraftCharacter(worldId, player.id, opts)} />
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )
    },
    {
      title: 'Who is in it with you?',
      body: hasAI
        ? 'The people you will meet. The first chapter needs at least one person with a voice and a line they would never cross.'
        : 'Add people by hand now. Writing needs a model, which you can add in Settings.',
      cta: 'Next',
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
                  fleshBusy={busy === `Writing ${c.name || 'them'}…`}
                  onToggle={() => setExpandedCastId((id) => (id === c.id ? null : c.id))}
                  onRemove={() => void removeCastEntry(c.id)}
                  onPatch={(p) => { void patchCharacter(c.id, p); }}
                  onToggleSelfTag={() => void toggleSelfTag(c.id)}
                  redraft={worldId ? (
                    <RedraftButton worldId={worldId} what={c.name ? `${c.name}’s sheet` : 'this sheet'} disabled={!!busy}
                      before={saveForRedraft} run={(opts) => redraftCharacter(worldId, c.id, opts)} />
                  ) : undefined}
                  onFlesh={() => void (async () => {
                    setBusy(`Writing ${c.name || 'them'}…`);
                    setError('');
                    try {
                      const cast = await db.characters.where('worldId').equals(worldId!).toArray();
                      const sheet = await fleshOutCharacter(worldContext(), c, cast, { opening: premise });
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
          </div>
          {npcCast.length > 0 && (
            <button className="btn-quiet" style={{ alignSelf: 'flex-start', fontSize: 'var(--text-xs)' }} onClick={() => openFullEditor('cast')}>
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
      cta: 'Next',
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
                  fleshBusy={busy === `Writing ${l.name || 'the place'}…`}
                  onToggle={() => setExpandedPlaceId((id) => (id === l.id ? null : l.id))}
                  onRemove={() => void removePlaceEntry(l.id)}
                  onSetOpening={() => void setOpeningPlace(l.id)}
                  onPatch={(p) => { void patchPlace(l.id, p); }}
                  onDismissedIds={(ids) => { placeDismissedById.current.set(l.id, ids); }}
                  redraft={worldId ? (
                    <RedraftButton worldId={worldId} what={l.name ? `${l.name}’s sheet` : 'this sheet'} disabled={!!busy}
                      before={saveForRedraft} run={(opts) => redraftPlace(worldId, l.id, opts)} />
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
          </div>
          {places.length > 0 && (
            <button className="btn-quiet" style={{ alignSelf: 'flex-start', fontSize: 'var(--text-xs)' }} onClick={() => openFullEditor('locations')}>
              full editor → Places
            </button>
          )}
        </div>
      )
    },
    {
      title: 'Ready to begin',
      body: 'What is already true, and what is unresolved, as the story opens. When everything below is done, open the first chapter.',
      cta: busy ? busy : 'Open the first chapter',
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {checklistPanel(false)}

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
                  before={saveForRedraft} run={(opts) => redraftTies(worldId, null, opts)} />
              )}
              {npcCast.length > 0 && (
                <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} onClick={() => openFullEditor('cast')}>
                  full editor → Cast
                </button>
              )}
            </div>
          </div>

          {gateNote && (
            <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.5, color: 'var(--ink-muted)' }}>{gateNote}</div>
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
          const lore = pendingLoreRef.current;
          const world = await createWorld({
            title: t, line: lore?.line.trim() || loglineFrom(s), bible: s, premise: '',
            hue: hueFromText(s || t),
            storyStance,
            ai: { ...ai, customInstructions: custom }
          });
          if (lore) {
            // The text is what is in the boxes now; marks for anything since edited stop matching.
            pendingLoreRef.current = null;
            const row = await db.worlds.get(world.id);
            if (row) {
              await db.worlds.update(world.id, {
                ...lorePatch(row, { ...lore, title: t, bible: s, line: lore.line.trim() || loglineFrom(s) }),
                updatedAt: Date.now()
              });
            }
          }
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
        // A drafted or typed logline stays; only one the app cut from the old text follows the new text.
        void safeWrite(async () => {
          const row = await db.worlds.get(worldId);
          if (!row) return;
          const line = isAutoLogline(row.line, row.bible) ? { line: loglineFrom(s) } : {};
          await db.worlds.update(worldId, { title: t, bible: s, ...line, updatedAt: Date.now() });
        }, setError);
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

  // The cover you are making, beside the form: derived from what you have typed until the world
  // has a look of its own.
  const previewLook = worldRow?.look
    ? lookOf(worldRow)
    : deriveLook({
        id: worldId ?? 'draft', hue: worldRow?.hue ?? hueFromText(seed || title), title: title || worldRow?.title || '',
        line: worldRow?.line ?? seed.slice(0, 140), bible: worldRow?.bible ?? seed, storyStance
      });
  const previewTitle = (worldRow?.title && worldRow.title !== 'Untitled world' ? worldRow.title : title.trim()) || 'Your world';
  const previewLine = worldRow?.line || seed.split(/(?<=[.!?])\s/)[0]?.slice(0, 120) || '';

  return (
    <SheetFlushContext.Provider value={flushesRef}>
    <div className="fade-in min-h-0 h-full flex-1 overflow-auto">
      <div className={`mx-auto grid gap-12 ${narrow ? 'px-4 py-8' : 'px-10 py-12 max-w-6xl onboard-grid'}`}>
      <div className="flex flex-col gap-8 min-w-0 max-w-2xl">
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between text-xs text-fg-muted">
            <span>Making a world</span>
            <span>Step {step + 1} of {steps.length}</span>
          </div>
          <div className="h-1 rounded-full bg-surface-3 overflow-hidden" role="progressbar" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={step + 1} aria-label="Progress">
            <div className="h-full rounded-full bg-accent transition-all duration-300" style={{ width: `${((step + 1) / steps.length) * 100}%` }} />
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <h1 className="m-0 font-display font-normal text-2xl sm:text-display text-fg">{ob.title}</h1>
          <p className="m-0 text-base text-fg-muted max-w-prose">{ob.body}</p>
          {reviewBanner && step >= 3 && (
            <div className="rounded-md border border-line bg-surface-2 px-4 py-3 text-sm text-fg">{reviewBanner}</div>
          )}
        </div>

        {ob.content}

        {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
        {busy && (
          <div role="status" className="flex flex-wrap items-center gap-3 text-sm text-fg-muted">
            <Spin className="text-accent" />
            <span>{busy}</span>
            {fleshAbortRef.current && (
              <Button variant="quiet" size="sm" onClick={() => fleshAbortRef.current?.abort()}>Stop</Button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 mt-auto pt-4 border-t border-line">
          {step > 0 && (
            <Button disabled={!!busy} onClick={() => { void commitFocusedField().then(() => setStep(step - 1)); }}>Back</Button>
          )}
          <Button variant="primary" size="lg" disabled={!!busy || (step === lastStep && !ready.ok)} onClick={() => void goNext()}>
            {ob.cta}
          </Button>
          <Button variant="quiet" disabled={!!busy} onClick={() => void discardAndLeave()}>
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

function SliderCard({ label, value, onChange, note, valueLabel }: {
  label: string; value: number; onChange: (v: number) => void; note: string; valueLabel: string;
}) {
  return (
    <div className="craft-row" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--ink-heading)' }}>{label}</div>
        <div style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', color: 'var(--color-accent)' }}>{valueLabel}</div>
      </div>
      <Bar pct={value} />
      <input
        type="range" min={0} max={100} value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ padding: 0, height: 4 }}
      />
      <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.5, color: 'var(--ink-muted)' }}>{note}</div>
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

function CastCard({ c, expanded, world, hasAI, fleshBusy, onToggle, onRemove, onPatch, onToggleSelfTag, onFlesh, redraft }: {
  c: Character; expanded: boolean; world: World; hasAI: boolean; fleshBusy: boolean; redraft?: ReactNode;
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
            onChange={onPatch}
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

function PlaceCard({ l, world, cast, places, dismissedIds, expanded, isOpening, hasAI, fleshBusy, onToggle, onRemove, onSetOpening, onPatch, onDismissedIds, onFlesh, redraft }: {
  l: Location; world: World; cast: Character[]; places: Location[]; dismissedIds: string[];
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

function OptionList({ options, value, onChange, label = 'Choose one' }: {
  options: Array<{ label: string; line: string }>; value: number; onChange: (i: number) => void; label?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid gap-2 sm:grid-cols-2">
      {options.map((o, i) => {
        const active = value === i;
        return (
          <button
            key={o.label}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(i)}
            className={`ui-control flex flex-col gap-1 rounded-lg border px-4 py-3 text-left cursor-pointer transition-colors duration-150 ${
              active ? 'border-accent bg-surface shadow-sm' : 'border-line bg-transparent hover:bg-surface hover:border-line-strong'
            }`}
          >
            <span className={`text-sm font-medium ${active ? 'text-fg' : 'text-fg'}`}>{o.label}</span>
            <span className="text-xs text-fg-muted">{o.line}</span>
          </button>
        );
      })}
    </div>
  );
}
