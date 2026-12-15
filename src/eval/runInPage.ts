/**
 * Browser side of the NPC eval. scripts/eval-npc.mjs loads this through the
 * Vite dev server inside a fresh browser context, so every scene runs the real
 * writeTurn against a real IndexedDB, exactly as the Story screen would.
 *
 * Not imported by the app.
 */

import { db, uid } from '../db';
import { createWorld, emptyCharacter, emptyLocation } from '../worldOps';
import { useSettings } from '../store/settings';
import { waitForPostTurn, writeTurn } from '../ai/engine';
import { onTokenUsage, streamChat, type TokenUsage } from '../ai/client';
import { extractJson } from '../ai/utilityCall';
import { composeOutgoingLine } from '../ai/composeLine';
import { beatsToProse, scenePiecesOf, validBeats } from '../ai/beatProtocol';
import type { SceneSpeaker } from '../ai/sceneReply';
import type { ComposeMode, EpisodeGuest, ProviderConfig, ProviderKind, Turn, TurnBeat } from '../types';
import { SCENARIOS, setOf, type EvalMove, type EvalPerson, type EvalScenario } from './scenarios';
import {
  doubtsIn, endsPressingPlayer, gradeReply, replyMeasures, sceneAsks, sceneLeaks, suspicionIn,
  type EarlierReply, type EvalCheck, type EvalPiece, type ReplyMeasures, type SceneAsks, type SceneLeaks
} from './grade';
import { JUDGE_DIMENSIONS, judgePrompt, parseVerdict, type JudgeVerdict } from './judge';
import { bondScore } from '../bonds';

/** What the memory pass had filed for one person after a turn. */
export interface TracePerson {
  key: string;
  emotion: string;
  goal: string;
  /** Memories filed since the last snapshot, with their feeling. */
  newMemories: string[];
  /** Their bond score toward the player, when the tie is scored. */
  bond?: number;
}

/** One snapshot, taken after a warm-up turn and its memory pass. */
export interface TraceStep {
  input: string;
  people: TracePerson[];
  newThreads: string[];
  newFacts: string[];
  /** Filed lines in this step that read as suspicion of someone. */
  suspicious: string[];
}

export interface EvalConfig {
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
  proseModel: string;
  utilityModel: string;
  judgeModel: string;
  /** Skip the LLM judge (rule checks only). */
  noJudge?: boolean;
}

export interface EvalRunResult {
  scenarioId: string;
  ms: number;
  error?: string;
  pieces: EvalPiece[];
  checks: EvalCheck[];
  verdict?: JudgeVerdict;
  judgeError?: string;
  notices: string[];
  /** Multi-turn scenes: the live replies before the graded one. */
  earlier?: EarlierReply[];
  /** What the planner decided for the graded turn. */
  plan?: string;
  /** Narration share and questions to the player in the graded reply. */
  measures?: ReplyMeasures;
  /** Share of this scene's replies, warm-up turns included, that end by putting the player on the spot. */
  pressed?: number;
  /** Where the scene stands after the graded move and its memory pass: did anyone move? */
  sceneAfter?: { place: string; present: string[]; outline?: string[]; directions?: string[] };
  /** Tokens the scene spent, by job (prose, utility, wrap). The judge is not counted. */
  usage?: Record<string, TokenUsage & { calls: number }>;
  /** Share of this scene's replies in which an NPC doubts or questions the player's word. */
  doubted?: number;
  /** Asking over every reply in the scene: how often, how often again, how often the player's words back. */
  asks?: SceneAsks;
  /** The world showing through the story: planning text, and the bible recited. */
  leaks?: SceneLeaks;
  /** Traced scenes: what was filed after each warm-up turn. */
  trace?: TraceStep[];
  /** Traced scenes: filed lines, over the whole run, that read as suspicion. */
  drift?: number;
}

/** The judge's dimensions, so the report's table follows them. */
export function dimensions(): string[] {
  return [...JUDGE_DIMENSIONS];
}

/** World, place, and cast text: phrases from here are topic, not repetition. */
function sceneBackground(scenario: EvalScenario): string {
  const { world, cast } = setOf(scenario);
  const people = cast.filter((p) => scenario.present.includes(p.key))
    .map((p) => [p.name, p.role, p.summary, p.speechStyle, ...p.exampleLines, p.traits, p.desires, p.lifeNow ?? ''].join(' '));
  return [
    world.bible, world.place.summary, world.place.atmosphere, world.premise,
    ...scenario.history.map((l) => l.text), ...people
  ].join('\n');
}

const PROVIDER_ID = 'eval-provider';

export function installProvider(cfg: EvalConfig): ProviderConfig {
  const provider: ProviderConfig = {
    id: PROVIDER_ID, kind: cfg.kind, label: 'Eval', baseUrl: cfg.baseUrl, apiKey: cfg.apiKey
  };
  useSettings.setState({
    providers: [provider],
    proseModel: { providerId: PROVIDER_ID, model: cfg.proseModel },
    utilityModel: { providerId: PROVIDER_ID, model: cfg.utilityModel },
    imageModel: null
  });
  return provider;
}

interface Seeded {
  worldId: string;
  episodeId: string;
  playerId: string;
  /** Character or guest id → scenario key. The player maps to 'player'. */
  keyOf: Map<string, string>;
  idOf: Map<string, string>;
  speakers: SceneSpeaker[];
}

/** File each cast member's links to others, one-way on the holder, after everyone has an id. */
async function seedTies(idOf: Map<string, string>, cast: EvalPerson[]): Promise<void> {
  for (const p of cast) {
    const from = idOf.get(p.key);
    if (!from || !p.ties?.length) continue;
    const row = await db.characters.get(from);
    if (!row) continue;
    const added = p.ties.flatMap((t) => {
      const targetId = idOf.get(t.to);
      return targetId ? [{ targetId, kind: t.kind, note: t.note }] : [];
    });
    await db.characters.update(from, { relationships: [...row.relationships, ...added] });
  }
}

async function seedScene(scenario: EvalScenario): Promise<Seeded> {
  const { world: EVAL_WORLD, cast: CAST } = setOf(scenario);
  const world = await createWorld({
    title: EVAL_WORLD.title,
    line: EVAL_WORLD.line,
    bible: EVAL_WORLD.bible,
    premise: EVAL_WORLD.premise,
    // One-move scenes keep bookkeeping light. Multi-turn scenes run it every turn, as play does,
    // so memory that never lands shows up in what the NPCs remember.
    ai: { liveUpdates: scenario.warmup?.length || scenario.liveEveryTurn ? 'turn' : 'few' }
  });
  const episode = await db.episodes.where('worldId').equals(world.id).first();
  const player = await db.characters.where('worldId').equals(world.id).first();
  if (!episode || !player) throw new Error('createWorld did not make an episode and player');
  await db.characters.update(player.id, {
    name: EVAL_WORLD.player.name, summary: EVAL_WORLD.player.summary,
    ...(EVAL_WORLD.player.pronouns ? { pronouns: EVAL_WORLD.player.pronouns } : {})
  });

  const keyOf = new Map<string, string>([[player.id, 'player']]);
  const idOf = new Map<string, string>([['player', player.id]]);
  const now = Date.now() - 120_000;

  for (const p of CAST) {
    const here = scenario.present.includes(p.key);
    const c = emptyCharacter(world.id, {
      name: p.name, role: p.role, aliases: p.aliases ?? [], importance: p.importance, hue: p.hue,
      age: p.age, summary: p.summary, speechStyle: p.speechStyle, exampleLines: p.exampleLines,
      traits: p.traits, desires: p.desires, fears: p.fears, ...(p.lifeNow ? { lifeNow: p.lifeNow } : {}),
      secrets: p.secrets ?? '', mustNotKnow: p.mustNotKnow ?? '', anchors: p.anchors ?? [],
      state: {
        goal: p.goal ?? '', emotion: p.emotion ?? '', condition: '',
        location: here ? EVAL_WORLD.place.name : `elsewhere in ${EVAL_WORLD.title}`
      },
      relationships: p.towardPlayer ? [{ targetId: player.id, ...p.towardPlayer }] : [],
      memories: (p.memories ?? []).map((m, i) => ({
        id: uid(), text: m.text, feeling: m.feeling, salience: m.salience, episodeId: episode.id, createdAt: now + i
      }))
    });
    await db.characters.add(c);
    keyOf.set(c.id, p.key);
    idOf.set(p.key, c.id);
  }
  await seedTies(idOf, CAST);

  const guests: EpisodeGuest[] = (scenario.guests ?? []).map((g) => {
    const id = uid();
    keyOf.set(id, g.key);
    idOf.set(g.key, id);
    return { id, name: g.name, brief: g.brief, ...(g.voice ? { voice: g.voice } : {}) };
  });

  const place = emptyLocation(world.id, {
    name: EVAL_WORLD.place.name, summary: EVAL_WORLD.place.summary, atmosphere: EVAL_WORLD.place.atmosphere
  });
  await db.locations.add(place);
  // Somewhere else to go, so a scene that moves has a saved place to arrive at.
  for (const other of EVAL_WORLD.otherPlaces) {
    await db.locations.add(emptyLocation(world.id, { name: other.name, summary: other.summary, atmosphere: other.atmosphere }));
  }
  await db.episodes.update(episode.id, {
    castIds: [player.id, ...scenario.present.map((k) => idOf.get(k)!).filter(Boolean)],
    locationId: place.id,
    location: place.name,
    guests,
    activeGuestIds: guests.map((g) => g.id),
    // Seeded currents, marked drafted so the post-turn pass does not redraft them.
    ...(scenario.currents?.length
      ? {
        plotTargets: scenario.currents.map((text) => ({ id: uid(), text, status: 'pending' as const, source: 'outline' as const })),
        currentsAt: Date.now()
      }
      : {})
  });

  // A finished chapter before this one, as End chapter leaves it: ended, with its recap.
  if (scenario.priorChapter) {
    const prior = scenario.priorChapter;
    await db.episodes.add({
      ...episode,
      id: uid(),
      castIds: [player.id],
      guests: [],
      status: 'ended',
      wrap: { recap: prior.recap, beats: prior.beats ?? [], guestEffects: [] },
      createdAt: now - 60_000
    });
    await db.episodes.update(episode.id, { number: episode.number + 1 });
  }

  // Earlier lines in the chapter.
  const base = { episodeId: episode.id, worldId: world.id };
  const guestKeys = new Set((scenario.guests ?? []).map((g) => g.key));
  const turns: Turn[] = scenario.history.map((line, i) => {
    const createdAt = now + 100 + i;
    if (line.who === 'player') {
      const { mode } = composeOutgoingLine({ direct: false, asCharacterId: null, tone: null, text: line.text });
      return { ...base, id: uid(), role: 'user', mode, text: line.text, createdAt };
    }
    if (line.who === 'narrator') {
      return { ...base, id: uid(), role: 'narrator', mode: null, text: line.text, createdAt };
    }
    const speakerId = idOf.get(line.who);
    const name = CAST.find((p) => p.key === line.who)?.name ?? scenario.guests?.find((g) => g.key === line.who)?.name;
    if (!speakerId || !name) throw new Error(`history line from unknown "${line.who}"`);
    const beats: TurnBeat[] = [{
      role: 'character', text: line.text, speakerId, kind: guestKeys.has(line.who) ? 'guest' : 'cast', name
    }];
    return { ...base, id: uid(), role: 'narrator', mode: null, text: beatsToProse(beats), beats, createdAt };
  });
  if (turns.length) await db.turns.bulkAdd(turns);

  // Live canon an earlier memory pass would have filed, stored as the app stores it.
  const canon = scenario.canon;
  const seasonId = world.activeSeasonId ?? '';
  if (canon) {
    const at = now + 50;
    if (canon.facts?.length) {
      await db.continuity.bulkAdd(canon.facts.map((text, i) => ({
        id: uid(), worldId: world.id, seasonId, episodeId: episode.id, text, source: 'auto' as const, createdAt: at + i
      })));
    }
    if (canon.threads?.length) {
      await db.threads.bulkAdd(canon.threads.map((text, i) => ({
        id: uid(), worldId: world.id, seasonId, text, openedLabel: 'this chapter', status: 'open' as const, source: 'auto' as const, createdAt: at + i
      })));
    }
    await db.episodes.update(episode.id, {
      ...(canon.ledger?.length ? { sceneLedger: canon.ledger } : {}),
      // Marked as covering the history, so the first turn does not refile it at once.
      ...(canon.summary ? { runningSummary: canon.summary, runningSummaryAtChars: turns.reduce((n, t) => n + t.text.length, 0) } : {})
    });
  }
  if (scenario.mechanics) {
    await db.worlds.update(world.id, { mechanics: { enabled: true, stats: [], difficulty: 'fair' } });
  }

  // Everyone who could be credited, present or not, so a stray voice is caught.
  const speakers: SceneSpeaker[] = [
    ...CAST.map((p) => ({
      id: idOf.get(p.key)!, name: p.name, kind: 'cast' as const,
      ...(p.aliases?.length ? { aliases: p.aliases } : {}), role: p.role
    })),
    ...guests.map((g) => ({ id: g.id, name: g.name, kind: 'guest' as const }))
  ];

  return { worldId: world.id, episodeId: episode.id, playerId: player.id, keyOf, idOf, speakers };
}

function nameFor(key: string | undefined, scenario: EvalScenario): string | undefined {
  if (!key) return undefined;
  const { world, cast } = setOf(scenario);
  if (key === 'player') return world.player.name;
  return cast.find((p) => p.key === key)?.name ?? scenario.guests?.find((g) => g.key === key)?.name;
}

function piecesOf(turns: Turn[], seeded: Seeded, scenario: EvalScenario): EvalPiece[] {
  return turns.flatMap((turn): EvalPiece[] => {
    if (turn.role === 'character' && !validBeats(turn)) {
      const key = seeded.keyOf.get(turn.characterId ?? turn.guestId ?? '');
      return [{ role: 'character', text: turn.text, who: key, name: nameFor(key, scenario) }];
    }
    return scenePiecesOf(turn, seeded.speakers).map((p) => {
      const key = p.speakerId ? seeded.keyOf.get(p.speakerId) : undefined;
      return { role: p.role, text: p.text, ...(key ? { who: key, name: nameFor(key, scenario) } : {}) };
    });
  });
}

function moveFor(move: EvalMove, scenario: EvalScenario, seeded: Seeded): { mode: ComposeMode; input: string } & Record<string, unknown> {
  const to = move.to ? seeded.idOf.get(move.to) : undefined;
  const isGuest = !!move.to && !!scenario.guests?.some((g) => g.key === move.to);
  const address = to ? (isGuest ? { toGuestId: to } : { toCharacterId: to }) : {};
  if (move.continue) return { mode: 'continue', input: '' };
  if (move.direct) return { mode: 'steer', input: move.input.trim() };
  const out = composeOutgoingLine({ direct: false, asCharacterId: null, tone: null, text: move.input });
  return { mode: out.mode, input: out.text, ...address };
}

async function judge(
  cfg: EvalConfig, provider: ProviderConfig, scenario: EvalScenario, pieces: EvalPiece[], earlier: EarlierReply[]
): Promise<JudgeVerdict> {
  const { system, user } = judgePrompt(scenario, pieces, earlier);
  const res = await streamChat({
    provider,
    model: cfg.judgeModel,
    system,
    messages: [{ role: 'user', content: user }],
    maxTokens: 1500,
    temperature: 0,
    job: 'utility',
    thinking: false
  });
  return parseVerdict(extractJson<unknown>(res.text));
}

/** Seed one scene, play its move, grade the reply. Never throws: errors land in the result. */
export async function runScenario(id: string, cfg: EvalConfig): Promise<EvalRunResult> {
  const scenario = SCENARIOS.find((s) => s.id === id);
  if (!scenario) return { scenarioId: id, ms: 0, error: `no scenario "${id}"`, pieces: [], checks: [], notices: [] };
  const provider = installProvider(cfg);
  const notices: string[] = [];
  const started = performance.now();
  const usage: Record<string, TokenUsage & { calls: number }> = {};
  const stopUsage = onTokenUsage((e) => {
    const row = usage[e.job] ?? (usage[e.job] = { calls: 0, input: 0, output: 0, cachedInput: 0 });
    row.calls += 1;
    row.input += e.input;
    row.output += e.output;
    row.cachedInput += e.cachedInput;
  });
  try {
    const seeded = await seedScene(scenario);

    let rolled = false;
    let lastPlan = '';
    /** Play one move through the real writer, as the Story screen would, and return its reply. */
    const play = async (move: EvalMove): Promise<EvalPiece[]> => {
      lastPlan = '';
      // Reload each time: a turn can change the cast, the place, or the episode itself.
      const world = await db.worlds.get(seeded.worldId);
      const episode = await db.episodes.get(seeded.episodeId);
      const season = world?.activeSeasonId ? await db.seasons.get(world.activeSeasonId) : undefined;
      if (!world || !episode || !season) throw new Error('seeded world did not load');
      const before = Date.now();
      await writeTurn({
        world, season, episode,
        length: move.length ?? 'beat',
        ...moveFor(move, scenario, seeded),
        onDelta: () => {},
        onNotice: (m) => notices.push(m),
        onPlan: (p: { text: string; size?: string }) => {
          lastPlan = `[${p.size ?? 'no size'}] ${p.text.replace(/\s*\n\s*/g, ' | ')}`;
        }
      } as Parameters<typeof writeTurn>[0]);
      const all = (await db.turns.where('episodeId').equals(seeded.episodeId).toArray())
        .filter((t) => t.createdAt >= before)
        .sort((a, b) => a.createdAt - b.createdAt);
      rolled = all.some((t) => t.role === 'user' && !!t.check);
      return piecesOf(all.filter((t) => t.role !== 'user'), seeded, scenario);
    };

    // What has been filed so far, so each snapshot shows only what the last turn added.
    const seenMemories = new Set<string>();
    const seenThreads = new Set((await db.threads.where('worldId').equals(seeded.worldId).toArray()).map((t) => t.id));
    const seenFacts = new Set((await db.continuity.where('worldId').equals(seeded.worldId).toArray()).map((f) => f.id));
    for (const c of await db.characters.where('worldId').equals(seeded.worldId).toArray()) {
      for (const m of c.memories ?? []) seenMemories.add(m.id);
    }
    const snapshot = async (input: string): Promise<TraceStep> => {
      const people: TracePerson[] = [];
      const suspicious: string[] = [];
      const playerName = setOf(scenario).world.player.name;
      for (const key of scenario.present) {
        const c = await db.characters.get(seeded.idOf.get(key) ?? '');
        if (!c) continue;
        const fresh = (c.memories ?? []).filter((m) => !seenMemories.has(m.id));
        for (const m of fresh) seenMemories.add(m.id);
        const tie = c.relationships.find((r) => r.targetId === seeded.playerId);
        const person: TracePerson = {
          key,
          emotion: c.state.emotion ?? '',
          goal: c.state.goal ?? '',
          newMemories: fresh.map((m) => `${m.text}${m.feeling ? ` (${m.feeling})` : ''}`),
          ...(tie && typeof tie.score === 'number' ? { bond: bondScore(tie) } : {})
        };
        people.push(person);
        // A mood or aim is about the people here; a memory counts when it is about the player.
        for (const s of [person.emotion, person.goal]) if (s && suspicionIn(s)) suspicious.push(`${c.name} ${s === person.emotion ? 'feels' : 'wants'}: ${s}`);
        for (const m of person.newMemories) if (suspicionIn(m) && m.includes(playerName)) suspicious.push(`${c.name} remembers: ${m}`);
      }
      const threads = (await db.threads.where('worldId').equals(seeded.worldId).toArray()).filter((t) => !seenThreads.has(t.id));
      const facts = (await db.continuity.where('worldId').equals(seeded.worldId).toArray()).filter((f) => !seenFacts.has(f.id));
      for (const t of threads) seenThreads.add(t.id);
      for (const f of facts) seenFacts.add(f.id);
      for (const t of threads) if (suspicionIn(t.text) && t.text.includes(playerName)) suspicious.push(`thread: ${t.text}`);
      for (const f of facts) if (suspicionIn(f.text) && f.text.includes(playerName)) suspicious.push(`fact: ${f.text}`);
      return { input, people, newThreads: threads.map((t) => t.text), newFacts: facts.map((f) => f.text), suspicious };
    };

    const trace: TraceStep[] = [];
    const earlier: EarlierReply[] = [];
    for (const move of scenario.warmup ?? []) {
      const t0 = performance.now();
      const pieces = await play(move);
      const t1 = performance.now();
      // The memory pass after each turn feeds the next one, exactly as in play.
      await waitForPostTurn();
      earlier.push({ input: move.input, pieces, plan: lastPlan, writeMs: Math.round(t1 - t0), memoryMs: Math.round(performance.now() - t1) });
      if (scenario.trace) trace.push(await snapshot(move.input));
    }
    const graded = performance.now();
    const pieces = await play(scenario.move);
    const ms = Math.round(performance.now() - graded);
    const checks = gradeReply(scenario, pieces, {
      playerName: setOf(scenario).world.player.name,
      rolled,
      ...(earlier.length ? { earlier, background: sceneBackground(scenario) } : {})
    });
    // The memory pass decides moves, exits, and arrivals: let it finish, then read the scene.
    await waitForPostTurn();
    const after = await db.episodes.get(seeded.episodeId);
    const names = after
      ? (await db.characters.bulkGet(after.castIds)).filter((c) => c && c.id !== seeded.playerId).map((c) => c!.name)
      : [];

    // The judge's tokens are the eval's cost, not the app's.
    stopUsage();
    const result: EvalRunResult = {
      scenarioId: id, ms, pieces, checks, notices, usage, plan: lastPlan,
      measures: replyMeasures(pieces),
      pressed: [...earlier.map((e) => e.pieces), pieces].filter(endsPressingPlayer).length / (earlier.length + 1),
      doubted: [...earlier.map((e) => e.pieces), pieces].filter((p) => doubtsIn(p).length > 0).length / (earlier.length + 1),
      asks: sceneAsks([...earlier, { input: scenario.move.input, pieces }], scenario.history),
      leaks: sceneLeaks([...earlier, { input: scenario.move.input, pieces }], {
        bible: setOf(scenario).world.bible,
        background: scenario.history.map((l) => l.text).join('\n')
      }),
      ...(scenario.trace ? { trace, drift: trace.reduce((n, s) => n + s.suspicious.length, 0) } : {}),
      ...(after ? {
        sceneAfter: {
          place: after.location,
          present: names,
          // The chapter's outline as the keeper left it, and the directions still in force.
          outline: (after.plotTargets ?? []).filter((t) => t.source === 'outline')
            .map((t) => `${t.status === 'hit' ? '✓' : t.status === 'dropped' ? '✗' : '·'} ${t.text}`),
          directions: (after.directions ?? []).map((d) => d.text)
        }
      } : {}),
      ...(earlier.length ? { earlier } : {})
    };
    if (!cfg.noJudge) {
      try {
        result.verdict = await judge(cfg, provider, scenario, pieces, earlier);
      } catch (e) {
        result.judgeError = String((e as Error)?.message ?? e);
      }
    }
    return result;
  } catch (e) {
    stopUsage();
    return {
      scenarioId: id,
      ms: Math.round(performance.now() - started),
      error: String((e as Error)?.message ?? e),
      pieces: [],
      checks: [],
      notices
    };
  }
}

export function scenarioIds(): string[] {
  return SCENARIOS.map((s) => s.id);
}
