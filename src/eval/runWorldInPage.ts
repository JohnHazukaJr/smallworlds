/**
 * Browser side of the world eval (scripts/eval-npc.mjs --world). Each scenario runs the real
 * world build or the real "Suggest a change" path against a real IndexedDB in a fresh
 * browser context, then is graded by rule checks and an LLM judge.
 *
 * Not imported by the app.
 */

import { db, uid } from '../db';
import { createWorld, emptyCharacter, emptyLocation } from '../worldOps';
import { buildFromCast, startCast } from '../worldCreation';
import { applyWorldEdit, loadWorldSnapshot, proposeWorldEdit, undoWorldEdit, type WorldEditProposal, type WorldSnapshot } from '../ai/worldEdit';
import { characterTexts, placeTexts } from '../provenance';
import { onTokenUsage, streamChat, type TokenUsage } from '../ai/client';
import { extractJson } from '../ai/utilityCall';
import type { ProviderConfig } from '../types';
import { loreLines } from '../lore';
import { planSoFar } from '../ai/storyline';
import { keepsThings, thingsBrief } from '../things';
import { walkOnTag } from '../walkOns';
import { formatStoryDateLong, worldCalendar } from '../worldOps';
import { CAST, EVAL_WORLD } from './scenarios';
import { installProvider, type EvalConfig } from './runInPage';
import type { EvalCheck } from './grade';
import { gradeBuild, gradeEdit, type BuiltWorld } from './worldGrade';
import { WORLD_SCENARIOS, worldScenarioIds, type WorldBuildScenario, type WorldEditScenario } from './worldScenarios';

export const BUILD_DIMENSIONS = ['specific', 'coherent', 'connected', 'faithful', 'fits', 'playable'] as const;
export const EDIT_DIMENSIONS = ['asked', 'carry', 'restraint', 'craft'] as const;

const BUILD_RUBRIC: Record<typeof BUILD_DIMENSIONS[number], string> = {
  specific: 'Named, concrete detail a writer can put in a scene: streets, shops, habits, prices, what people do all day. Generic or interchangeable text scores 2 or lower.',
  coherent: 'No contradictions between the bible, the premise, the people, and the places. Sections agree and explain each other.',
  connected: 'People are tied to each other and to places; tensions involve named people; nobody and nothing floats free.',
  faithful: 'The author\'s seed and answers are kept and built on, never contradicted or replaced. Every person, place, and relationship the author described is in the world as described (name, role, tie to the protagonist).',
  fits: 'Everything fits the world\'s genre, era, and tone as the author set it: technology, names, institutions, how dark or dramatic it is. A cosy or everyday world is not turned into factions, conspiracies, or epic stakes.',
  playable: 'A player could start tonight: there are people who want things, places to go, and pressures that make scenes, without a forced plot.'
};

const EDIT_RUBRIC: Record<typeof EDIT_DIMENSIONS[number], string> = {
  asked: 'The proposal does what the author asked, fully.',
  carry: 'The change carries through to every sheet it affects, consistently, and raises conflicts with what already happened in play instead of silently rewriting it.',
  restraint: 'Nothing the request did not need is touched, the author\'s own text is changed only as far as needed, and nothing is removed unasked.',
  craft: 'The new text is specific, fits Saltmere\'s voice and facts, and reads as well as what it replaces.'
};

export interface WorldVerdict {
  scores: Record<string, number>;
  notes: Record<string, string>;
  worst: string;
}

export interface WorldRunResult {
  scenarioId: string;
  ms: number;
  error?: string;
  checks: EvalCheck[];
  verdict?: WorldVerdict;
  judgeError?: string;
  notices: string[];
  /** The built world or the proposal, as text for the report. */
  artifact?: string;
  pieces: [];
  usage?: Record<string, TokenUsage & { calls: number }>;
}

const clip = (t: string, n: number) => (t.length <= n ? t : `${t.slice(0, n - 1)}…`);

/** The season's plan as it stands before anything is played: planSoFar speaks of a season under way. */
const planAhead = (plan: NonNullable<BuiltWorld['season']['storyline']>) => 'Planned for the writer; the player never sees it.\n' + planSoFar(plan)
  .replace('The season asked:', 'The season asks:').replace('It was heading for:', 'Heading for, if nobody changes it:').replaceAll('  Was ahead: ', '  Ahead: ');

function renderWorld(built: BuiltWorld): string {
  const { world, season, characters, locations } = built;
  const name = (id: string) => characters.find((c) => c.id === id)?.name ?? '?';
  return [
    `# ${world.title}\n${world.line}`,
    `## Bible\n${world.bible}`,
    `## Premise\n${season.premise}`,
    '## People',
    ...characters.map((c) => [
      `### ${c.name}${c.isPlayer ? ' (protagonist)' : ''} — ${c.role}`,
      c.summary, c.backstory && `Backstory: ${c.backstory}`, c.desires && `Wants: ${c.desires}`,
      c.secrets && `Secret: ${c.secrets}`, c.speechStyle && `Voice: ${c.speechStyle}`,
      c.relationships.length ? `Ties: ${c.relationships.map((r) => `${name(r.targetId)} (${r.kind}${r.note ? `: ${r.note}` : ''})`).join('; ')}` : 'Ties: none'
    ].filter(Boolean).join('\n')),
    '## Places',
    ...locations.map((l) => `### ${l.name}${l.parentId ? ` (inside ${locations.find((p) => p.id === l.parentId)?.name ?? '?'})` : ''}\n${l.summary}\nWho: ${l.inhabitants}${l.hidden ? `\nHidden: ${l.hidden}` : ''}`),
    world.walkOns?.length ? `## Background people\n${world.walkOns.map((w) => `- ${walkOnTag(w)}: ${w.brief}${w.voice ? ` Talks: ${w.voice}` : ''}`).join('\n')}` : '',
    world.lore?.length ? `## Lorebook\n${loreLines(world.lore, 12_000, 700).map((l) => `- ${l}`).join('\n')}` : '',
    built.things ? `## Things that matter\n${thingsBrief(characters, locations)}` : '',
    season.storyline ? `## The season${season.title ? `: ${season.title}` : ''}\n${planAhead(season.storyline)}` : '',
    built.dates.length ? `## Its dates\n${built.dates.map((d) => `- ${d}`).join('\n')}` : ''
  ].filter(Boolean).join('\n\n');
}

function renderProposal(p: WorldEditProposal): string {
  // Conflicts with play are a choice the author makes, shown as the app shows them: two options,
  // "from now on" picked by default, neither applied until the author confirms.
  const conflicts = p.changes.filter((c) => c.kind === 'fact');
  return [
    `Reply: ${p.reply || '(none)'}`,
    ...conflicts.map((c) => [
      `- CONFLICT WITH WHAT HAPPENED IN PLAY: "${c.before}"${c.why ? ` (${c.why})` : ''}`,
      '  The author must choose; the app preselects "change from now on". Nothing is rewritten until they choose.',
      `  Option "rewrite history": ${c.after}`,
      c.forward ? `  Option "change from now on" (default): ${c.forward}` : '  (no "from now on" option offered)'
    ].join('\n')),
    ...p.changes.filter((c) => c.kind !== 'fact').map((c) => [
      `- ${c.label} [${c.kind}${c.origin === 'author' ? ', author text' : ''}${c.ticked ? '' : ', unticked'}]${c.why ? ` — ${c.why}` : ''}`,
      c.before ? `  before: ${clip(c.before, 500)}` : '',
      `  after: ${clip(c.after, 700)}`,
      c.forward ? `  or, from now on: ${c.forward}` : ''
    ].filter(Boolean).join('\n')),
    // Not deletions: suggestions that named nothing in the world, which the app ignores.
    p.dropped.length ? `Ignored (named nothing in the world, so not applied): ${p.dropped.join('; ')}` : ''
  ].filter(Boolean).join('\n');
}

async function judgeWith(
  cfg: EvalConfig, provider: ProviderConfig, dims: readonly string[], rubric: Record<string, string>, focus: string, body: string
): Promise<WorldVerdict> {
  const system =
    'You grade AI-built story worlds for a longform interactive fiction app. Be strict: 5 is excellent and rare, 3 is acceptable, 1 is broken. ' +
    'Reply with only JSON: {"scores":{' + dims.map((d) => `"${d}":<1-5>`).join(',') + '},"notes":{' + dims.map((d) => `"${d}":"<one short reason>"`).join(',') + '},"worst":"<the single biggest problem, or none>"}';
  const user = `Rubric:\n${dims.map((d) => `- ${d}: ${rubric[d]}`).join('\n')}\n\nWhat this scenario must get right: ${focus}\n\n${clip(body, 60_000)}`;
  const res = await streamChat({
    provider, model: cfg.judgeModel, system, messages: [{ role: 'user', content: user }],
    maxTokens: 1200, temperature: 0, job: 'utility', thinking: false
  });
  const raw = extractJson<{ scores?: Record<string, unknown>; notes?: Record<string, unknown>; worst?: unknown }>(res.text) ?? {};
  const scores: Record<string, number> = {};
  const notes: Record<string, string> = {};
  for (const d of dims) {
    const n = Number(raw.scores?.[d]);
    scores[d] = Number.isFinite(n) ? Math.max(1, Math.min(5, Math.round(n))) : 0;
    if (typeof raw.notes?.[d] === 'string') notes[d] = raw.notes[d] as string;
  }
  return { scores, notes, worst: typeof raw.worst === 'string' ? raw.worst : '' };
}

async function runBuild(s: WorldBuildScenario): Promise<{ checks: EvalCheck[]; artifact: string; built: BuiltWorld }> {
  const world = await createWorld({ title: '', line: '', bible: s.seed, premise: '', ai: { mature: !!s.adult } });
  const season = await db.seasons.get(world.activeSeasonId!);
  const episode = await db.episodes.where('worldId').equals(world.id).first();
  if (!season || !episode) throw new Error('createWorld did not make a season and episode');
  // As the start screen does it: the cards first, then the world written from them.
  const { plan } = await startCast(world, s.answers);
  const result = await buildFromCast(world.id, plan);
  const made = (await db.worlds.get(world.id))!;
  const cal = worldCalendar(made);
  const characters = await db.characters.where('worldId').equals(world.id).toArray();
  const locations = await db.locations.where('worldId').equals(world.id).toArray();
  const events = await db.calendarEvents.where('worldId').equals(world.id).sortBy('storyDay');
  const built: BuiltWorld = {
    world: made,
    season: (await db.seasons.get(season.id))!,
    characters,
    locations,
    things: keepsThings(made, characters, locations) ? [...characters.flatMap((c) => c.inventory), ...locations.flatMap((l) => l.items ?? [])].length : 0,
    dates: [`Opens ${formatStoryDateLong(cal, 1)}`, ...events.map((e) => `${formatStoryDateLong(cal, e.storyDay)}: ${e.title}`)],
    facts: await db.continuity.where('worldId').equals(world.id).count(),
    threads: await db.threads.where('worldId').equals(world.id).count(),
    missed: result.missed,
    repaired: result.checked.repaired,
    flagged: result.checked.flagged
  };
  return { checks: gradeBuild(s, built), artifact: renderWorld(built), built };
}

/** Saltmere from the NPC eval, as a world a person already made. */
async function seedSaltmere(played?: string[]): Promise<{ worldId: string; idOf: Map<string, string> }> {
  const world = await createWorld({
    title: EVAL_WORLD.title, line: EVAL_WORLD.line, bible: EVAL_WORLD.bible, premise: EVAL_WORLD.premise
  });
  const episode = await db.episodes.where('worldId').equals(world.id).first();
  const player = await db.characters.where('worldId').equals(world.id).first();
  if (!episode || !player) throw new Error('createWorld did not make an episode and player');
  await db.characters.update(player.id, { name: EVAL_WORLD.player.name, summary: EVAL_WORLD.player.summary });
  const idOf = new Map<string, string>([['player', player.id]]);
  for (const p of CAST) {
    const c = emptyCharacter(world.id, {
      name: p.name, role: p.role, aliases: p.aliases ?? [], age: p.age, summary: p.summary, speechStyle: p.speechStyle,
      exampleLines: p.exampleLines, traits: p.traits, desires: p.desires, fears: p.fears, secrets: p.secrets ?? '',
      mustNotKnow: p.mustNotKnow ?? '', anchors: p.anchors ?? [],
      relationships: p.towardPlayer ? [{ targetId: player.id, ...p.towardPlayer }] : []
    });
    await db.characters.add(c);
    idOf.set(p.key, c.id);
  }
  const place = emptyLocation(world.id, { name: EVAL_WORLD.place.name, summary: EVAL_WORLD.place.summary, atmosphere: EVAL_WORLD.place.atmosphere });
  await db.locations.add(place);
  await db.episodes.update(episode.id, { locationId: place.id, location: place.name, castIds: [idOf.get('ada')!] });
  if (played?.length) {
    const now = Date.now();
    await db.turns.add({ id: uid(), worldId: world.id, episodeId: episode.id, role: 'narrator', mode: null, text: 'The Long Room is quiet.', createdAt: now });
    for (const text of played) {
      await db.continuity.add({ id: uid(), worldId: world.id, seasonId: world.activeSeasonId!, episodeId: episode.id, text, source: 'auto', createdAt: now });
    }
  }
  return { worldId: world.id, idOf };
}

/** What undo must restore: every text, tie, and fact. */
function fingerprintWorld(s: WorldSnapshot): string {
  return JSON.stringify({
    world: [s.world.title, s.world.line, s.world.bible, s.world.ai.narratorRules],
    premise: s.season.premise,
    characters: s.characters.map((c) => [c.id, characterTexts(c), c.relationships]).sort(),
    locations: s.locations.map((l) => [l.id, placeTexts(l), l.parentId ?? null]).sort(),
    facts: s.facts.map((f) => [f.id, f.text]).sort()
  });
}

async function runEdit(s: WorldEditScenario): Promise<{ checks: EvalCheck[]; artifact: string }> {
  const { worldId, idOf } = await seedSaltmere(s.played);
  const before = await loadWorldSnapshot(worldId);
  const scopeId = s.scopeCharacter ? idOf.get(s.scopeCharacter) : undefined;
  const proposal = await proposeWorldEdit({ worldId, request: s.request, scope: scopeId ? { kind: 'character', id: scopeId } : undefined });
  // Apply what would be ticked, then undo: the world must come back exactly.
  let undoRestored: boolean | undefined;
  let applyError: string | undefined;
  if (proposal.changes.length > 0) {
    try {
      const { edit } = await applyWorldEdit({ worldId, proposal, selected: new Set(proposal.changes.filter((c) => c.ticked).map((c) => c.id)) });
      await undoWorldEdit(edit.id);
      undoRestored = fingerprintWorld(await loadWorldSnapshot(worldId)) === fingerprintWorld(before);
    } catch (e) {
      applyError = String((e as Error)?.message ?? e);
    }
  }
  return {
    checks: gradeEdit(s, proposal, before, { scopeId, undoRestored, applyError }),
    artifact: `Request: ${s.request}${s.scopeCharacter ? ` (on ${s.scopeCharacter}'s sheet)` : ''}\n${s.played ? `Established in play: ${s.played.join(' ')}\n` : ''}\n${renderProposal(proposal)}`
  };
}

/** One world scenario, end to end. Never throws: errors land in the result. */
export async function runWorldScenario(id: string, cfg: EvalConfig): Promise<WorldRunResult> {
  const scenario = WORLD_SCENARIOS.find((s) => s.id === id);
  if (!scenario) return { scenarioId: id, ms: 0, error: `no scenario "${id}"`, checks: [], notices: [], pieces: [] };
  const provider = installProvider(cfg);
  const started = performance.now();
  const usage: Record<string, TokenUsage & { calls: number }> = {};
  const stopUsage = onTokenUsage((e) => {
    const row = usage[e.job] ?? (usage[e.job] = { calls: 0, input: 0, output: 0, cachedInput: 0 });
    row.calls += 1; row.input += e.input; row.output += e.output; row.cachedInput += e.cachedInput;
  });
  try {
    const out = scenario.kind === 'build' ? await runBuild(scenario) : await runEdit(scenario);
    const ms = Math.round(performance.now() - started);
    stopUsage();
    const result: WorldRunResult = { scenarioId: id, ms, checks: out.checks, notices: [], pieces: [], artifact: out.artifact, usage };
    if (!cfg.noJudge) {
      try {
        result.verdict = scenario.kind === 'build'
          ? await judgeWith(cfg, provider, BUILD_DIMENSIONS, BUILD_RUBRIC, scenario.judgeFocus, `Seed: ${scenario.seed}${scenario.answers ? `\nAnswers:\n${scenario.answers}` : ''}\n\n${out.artifact}`)
          : await judgeWith(cfg, provider, EDIT_DIMENSIONS, EDIT_RUBRIC, scenario.judgeFocus, `World before the change:\nBible: ${EVAL_WORLD.bible}\nPeople: ${CAST.map((p) => `${p.name} (${p.role}): ${p.summary} Secret: ${p.secrets ?? 'none'}`).join(' | ')}\n\nProposal:\n${out.artifact}`);
      } catch (e) {
        result.judgeError = String((e as Error)?.message ?? e);
      }
    }
    return result;
  } catch (e) {
    stopUsage();
    return { scenarioId: id, ms: Math.round(performance.now() - started), error: String((e as Error)?.message ?? e), checks: [], notices: [], pieces: [] };
  }
}

export function scenarioIds(): string[] {
  return worldScenarioIds();
}

/** Called by the runner so the report's columns match. */
export function dimensions(): string[] {
  return [...BUILD_DIMENSIONS, ...EDIT_DIMENSIONS];
}
