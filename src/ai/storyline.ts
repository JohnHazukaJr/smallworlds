/**
 * Planning a season. The writing model writes the plan from the whole world; a short review at each
 * chapter's close says what happened in it; and when the player has taken the story elsewhere, what
 * lies ahead is planned again before the next chapter. The plan itself is in storyline.ts.
 */
import { db, recordTombstones, uid } from '../db';
import { emptyCalendarEvent } from '../calendarEvents';
import { logAppError } from '../errors';
import { episodeSceneDay } from '../storyClock';
import {
  ahead, beforeChapter, changeStoryline, LINE_WORD, LINES_CAP, needsPlanning, numberedSeeds, numberedSteps, replanned, reviewed, reviewMarks,
  seasonTold, SEEDS_CAP, STEPS_CAP, told, type PlanReview
} from '../storyline';
import { keepsThings, thingsBrief } from '../things';
import type {
  CalendarEvent, CalendarEventKind, Character, Episode, Season, StoryLine, StoryLineKind, StorySeed, StoryStance, Storyline, World
} from '../types';
import { walkOnTag } from '../walkOns';
import { clip } from '../words';
import { formatStoryDateLong, monthNamed, nextDateFrom, storyStanceOf, worldCalendar } from '../worldOps';
import { isDeparted } from './characterWeight';
import { AIError } from './client';
import { creationBrief } from './creationBrief';
import { rowList, textList } from './modelShape';
import { stancePlaybook } from './storyStance';
import { utilityCall } from './utilityCall';
import { worldWithLore } from './worldBible';

/** Kimi thinks over a season for up to three minutes. */
const PLAN_TIMEOUT_MS = 160_000;
const REVIEW_TIMEOUT_MS = 45_000;

// ---------- the prompt ----------

/** Which lines a season has, by how this world plays. */
function linesRule(stance: StoryStance): string {
  switch (stance) {
    case 'intimate':
      return 'personal lines only, two or three: the people the player is with, what each wants, what goes unsaid, and how things between them and the player could change. 3-5 steps each. No main line and no crisis from outside. Leave ending empty.';
    case 'wander':
    case 'sandbox':
      return 'two to four small side and personal lines, 3-4 steps each: people here with something going on that the player may come across, help with, or leave alone. No main line and nothing that must happen. Leave ending empty.';
    default:
      return 'one main line; one or two side lines; and a personal line for one to three of the people closest to the player: what they want, what stands in their way, and how things between them and the player could change. ' +
        'The main line is what people read this kind of story for: something going on here that the player can look into, get caught up in, or take a side in. Whether the player does well is never the main line. It has 5-7 steps, the others 3-4.';
  }
}

/** Names and steps are text, not lists: in lists inside lists GLM lost its place half the time, and the rest of the season with it. */
const LINE_SHAPE = '{"kind":"main|side|personal","title":"","about":"","who":"<exact names>","steps":"<one step per line>"}';

export function planSystem(stance: StoryStance, opts: { again?: boolean } = {}): string {
  return [
    'You plan a season of a long interactive story: many chapters, covering as much time as the author wants a season to (a school year, a summer), or as this story needs. The player lives in it and decides what they do. ' +
      'You plan what the world and its people do around them, so the story has somewhere to go. ' + stancePlaybook(stance),
    'Call return_json with this shape:',
    `{${opts.again ? '' : '"title":"",'}"question":"","ending":"","lines":[${LINE_SHAPE}],"seeds":[{"show":"","means":""}]` +
      (opts.again ? '}' : ',"dates":[{"title":"","what":"","kind":"holiday|festival|ceremony|gathering|sport|personal|mundane","month":"<month name>","date":1}]}'),
    opts.again
      ? '- The season is under way. What happened stays as it happened. Plan again only what is still ahead, from how things stand now: go where the player has taken the story, and let it come to a head there. ' +
        'Keep each line that is still alive under its exact title, with only its steps still ahead. Leave out a line the story has finished with. Add one where the story has opened it. Steps marked as the author\'s stay word for word.'
      : '- title: the season\'s title, as a book would have.',
    '- question: what the season is about, as one plain question its last chapter answers. As big or as small as the idea: who killed the harbour master, whether the school stays open, whether two friends move in together.',
    '- ending: where it comes to a head if nobody changes its course: who faces whom, over what, and what each of them stands to lose. How it goes is played, not planned.',
    `- lines: ${linesRule(stance)}`,
    '- title: a few words. about: one sentence, who wants what and what is in the way.',
    '- steps: in order, each under 25 words. Somebody other than the player does something, or something happens, and it cannot be taken back: someone finds out, arrives, leaves, owns up, breaks a promise, changes sides. People there would be talking about it that night: a review, a notice or a new rule is not a step, and neither is a mood or a theme. Each comes about because of the one before, or against it, and fills a chapter or two.',
    '- The player is free. A step may put something in front of them (an exam, an offer, an accusation, a place on the team) and stops there: whether they pass, accept, win, tell or forgive comes out in play. ' +
      'So the player is never the one who acts in a step, and no step needs them to have done something first. ' +
      'Their past is theirs too: it is what is written here about them, and nothing that comes out later says they did, had, knew or met anything else.',
    '- Everyone acts for reasons they could defend, those in the player\'s way too. What happens in one line makes something in another easier or harder.',
    '- seeds: 2-4 small things to show early that turn out to matter: an object, a habit, a remark. show: exactly what is seen or heard. means: what it turns out to be.',
    opts.again ? '' : '- dates: 6-10 things the season brings, from its first weeks to its last, on days of the calendar given: a match, a feast, an exam, market day, a birthday. Most are ordinary life; a line may use one. What already has its day above keeps it.',
    '- Build it from the people, places, secrets and history already written. Somebody or somewhere new only where a step cannot do without, named in that step.'
  ].filter(Boolean).join('\n');
}

export interface PlanInput {
  world: World;
  season: Season;
  cast: Character[];
  places: string[];
  /** The things that matter and where they are (see things.ts). */
  things?: string;
  /** Ended chapters, oldest first. */
  chapters: Episode[];
  facts: string[];
  threads: string[];
  today: string;
  note?: string;
}

function personFor(c: Character, player: Character | undefined, names: Map<string, string>): string {
  const tie = player && c.relationships.find((r) => r.targetId === player.id);
  const others = c.relationships.filter((r) => r.targetId !== player?.id && names.has(r.targetId)).slice(0, 3)
    .map((r) => `${names.get(r.targetId)}: ${r.kind}`);
  return `- ${c.name.trim()}${c.role.trim() || c.age.trim() ? ` (${[c.role.trim(), c.age.trim()].filter(Boolean).join(', ')})` : ''}: ` + [
    clip(c.summary, 200),
    c.desires.trim() || c.state.goal.trim() ? `Wants: ${clip(c.desires || c.state.goal, 160)}` : '',
    c.secrets.trim() ? `Secret: ${clip(c.secrets, 200)}` : '',
    tie ? `To the player: ${clip([tie.kind, tie.note].filter(Boolean).join(', '), 120)}` : '',
    others.length ? `Also ${others.join('; ')}` : ''
  ].filter(Boolean).join(' ');
}

/** The plan as it stands, for planning again or for a sequel: what happened, what was still ahead, and whose words they are. */
export function planSoFar(plan: Storyline): string {
  const lines = plan.lines.map((l) => [
    `${LINE_WORD[l.kind]}${l.by === 'author' ? " (the author's, keep it)" : ''}, "${l.title}"${l.about ? `: ${clip(l.about, 240)}` : ''}`,
    ...told(l).map((s) => `  Happened: ${clip(s.text, 200)}`),
    ...ahead(l).map((s) => `  Was ahead${s.by === 'author' ? ' (the author\'s, keep it)' : ''}: ${clip(s.text, 240)}`)
  ].join('\n'));
  const shown = (plan.seeds ?? []).filter((s) => s.status === 'shown').map((s) => `- ${clip(s.show, 160)} (it means: ${clip(s.means, 200)})`);
  return [
    `The season asked: ${plan.question}`, plan.ending ? `It was heading for: ${plan.ending}` : '', ...lines,
    shown.length ? `Already shown, and still to pay off:\n${shown.join('\n')}` : '',
    plan.off ? `What changed: ${plan.off}` : ''
  ].filter(Boolean).join('\n');
}

export function planPrompt(input: PlanInput): string {
  const { world, season, cast } = input;
  const player = cast.find((c) => c.isPlayer);
  const names = new Map(cast.map((c) => [c.id, c.name.trim()]));
  const people = cast.filter((c) => !c.isPlayer && c.name.trim() && !isDeparted(c));
  const list = (title: string, rows: string[]) => (rows.length ? `${title}:\n${rows.map((r) => `- ${r}`).join('\n')}` : '');
  const aims = (season.plotTargets ?? []).filter((t) => t.status === 'pending' && t.text.trim()).map((t) => clip(t.text, 200));
  const chapters = input.chapters.flatMap((e) => (e.wrap?.recap?.trim() ? [`${e.number}. ${clip(e.wrap.recap, 600)}`] : []));
  const note = clip(input.note, 600);
  const about = [note, ...aims, season.premise, ...input.threads, ...people.map((c) => c.role)].join('. ');
  return [
    `World: ${world.title}${world.line.trim() ? ` — ${world.line.trim()}` : ''}`,
    `World bible:\n${worldWithLore(world, 'plan', 5500, about, 2400) || '(none)'}`,
    `Today is ${input.today}.`,
    season.bible?.recap?.trim() ? `Before this season:\n${clip(season.bible.recap, 1500)}` : '',
    season.bible?.offscreenChanges?.trim() ? `While time passed:\n${clip(season.bible.offscreenChanges, 800)}` : '',
    `Where the season opens:\n${season.premise.trim() || '(not written)'}`,
    player ? `The player is ${player.name.trim() || 'unnamed'}${player.role.trim() ? `, ${player.role.trim()}` : ''}. ${clip(player.summary, 400)} ${clip(player.backstory, 400)}`.trim() : '',
    people.length ? `People:\n${people.slice(0, 14).map((c) => personFor(c, player, names)).join('\n')}` : '',
    (world.walkOns ?? []).length ? `Background people: ${(world.walkOns ?? []).slice(0, 30).map(walkOnTag).join('; ')}` : '',
    input.places.length ? `Places: ${input.places.slice(0, 24).join('; ')}` : '',
    input.things ? `Things that matter:\n${input.things}` : '',
    list('Already true', input.facts.slice(0, 14).map((f) => clip(f, 200))),
    list('Unresolved', input.threads.slice(0, 12).map((t) => clip(t, 200))),
    list('What the author wants this season to work toward', aims),
    chapters.length ? `The season so far, chapter by chapter:\n${chapters.join('\n')}` : '',
    season.storyline ? `The plan so far:\n${planSoFar(season.storyline)}` : '',
    note ? `The author asks: "${note}". Follow it.` : ''
  ].filter(Boolean).join('\n\n');
}

// ---------- reading the answer ----------

const KINDS: StoryLineKind[] = ['main', 'side', 'personal'];
const text = (v: unknown, max: number) => clip(typeof v === 'string' || typeof v === 'number' ? String(v) : '', max);
/** A list written as text, or sent as a list all the same. */
const items = (v: unknown, between: RegExp) =>
  textList(v).flatMap((t) => t.split(between)).map((t) => t.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim());

/** The model's plan as one the season can hold. Null when there is nothing to go on. */
export function cleanPlan(raw: unknown, opts: { names: string[]; playerName: string; stance: StoryStance; makeId: () => string }): Storyline | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const known = new Map(opts.names.map((n) => [n.trim().toLowerCase(), n.trim()]));
  const player = opts.playerName.trim().toLowerCase();
  // A model that lost its place writes the rest of the lines under headings of its own.
  const strays = Object.entries(r).flatMap(([key, v]) => (Array.isArray(v) && !['lines', 'seeds', 'dates'].includes(key) ? v : []));
  const lines = [...rowList<Record<string, unknown>>(r.lines, 'about'), ...rowList<Record<string, unknown>>(strays, 'about')].flatMap((row): StoryLine[] => {
    const steps = items(row.steps, /\n+/).map((s) => clip(s, 300)).filter((s) => s.length > 8).slice(0, STEPS_CAP);
    const title = text(row.title ?? row.name, 80);
    if (!title || steps.length === 0) return [];
    const said = KINDS.find((k) => k === String(row.kind ?? '').trim().toLowerCase()) ?? 'side';
    const who = items(row.who, /[,;\n]+/).flatMap((n) => known.get(n.toLowerCase()) ?? []).filter((n) => n.toLowerCase() !== player).slice(0, 5);
    return [{
      id: opts.makeId(), title, about: text(row.about, 400), kind: said === 'main' && opts.stance !== 'longform' ? 'side' : said,
      ...(who.length ? { who } : {}),
      steps: steps.map((s) => ({ id: opts.makeId(), text: s, status: 'ahead' as const }))
    }];
  }).slice(0, LINES_CAP);
  if (lines.length === 0) return null;
  // A season with a through-line has one main line, whatever the model called them.
  if (opts.stance === 'longform') {
    const main = Math.max(0, lines.findIndex((l) => l.kind === 'main'));
    lines.forEach((l, i) => { l.kind = i === main ? 'main' : l.kind === 'main' ? 'side' : l.kind; });
    lines.unshift(...lines.splice(main, 1));
  }
  const seeds = rowList<Record<string, unknown>>(r.seeds, 'show').flatMap((row): StorySeed[] => {
    const show = text(row.show, 240);
    const means = text(row.means, 300);
    return show && means ? [{ id: opts.makeId(), show, means, status: 'ahead' }] : [];
  }).slice(0, SEEDS_CAP);
  return { question: text(r.question, 300), ending: text(r.ending, 600), lines, ...(seeds.length ? { seeds } : {}) };
}

const DATES_CAP = 10;
const DATE_KINDS: CalendarEventKind[] = ['holiday', 'festival', 'ceremony', 'gathering', 'sport', 'disaster', 'personal', 'mundane', 'custom'];

/** The dated part of the plan, on real days of this world's calendar, each the next time that date comes round. */
export function planDates(raw: unknown, world: World, season: Season, today: number, taken: string[]): CalendarEvent[] {
  const cal = worldCalendar(world);
  const seen = new Set(taken.map((t) => t.trim().toLowerCase()));
  return rowList<Record<string, unknown>>((raw as { dates?: unknown } | null)?.dates, 'title').flatMap((row): CalendarEvent[] => {
    const title = text(row.title, 80);
    const monthIndex = monthNamed(cal, text(row.month, 40));
    const date = Math.floor(Number(row.date));
    if (!title || seen.has(title.toLowerCase()) || monthIndex < 0 || !Number.isFinite(date) || date < 1) return [];
    seen.add(title.toLowerCase());
    const day = nextDateFrom(cal, today, monthIndex, date);
    const kind = DATE_KINDS.find((k) => k === String(row.kind ?? '').trim().toLowerCase()) ?? 'gathering';
    return [emptyCalendarEvent(world.id, season.id, { title, summary: text(row.what, 240), kind, storyDay: day, source: 'ai-seed' }, { currentDay: today })];
  }).slice(0, DATES_CAP);
}

// ---------- the calls ----------

export interface PlanCall {
  /** What the author asks of the plan: "more about the rival house", "less doom". */
  note?: string;
  signal?: AbortSignal;
  /** Start over: only what happened and what the author wrote themselves is kept. */
  anew?: boolean;
}

/** One plan at a time for a season; a second caller waits for the first. */
const planning = new Map<string, Promise<Storyline>>();

/**
 * Plan a season, or plan again what is ahead of it. Saves it, and gives it back. What happened and
 * what the author wrote themselves is always kept.
 */
export function planSeason(worldId: string, seasonId: string, call: PlanCall = {}): Promise<Storyline> {
  const running = planning.get(seasonId);
  if (running) return running;
  const run = writePlan(worldId, seasonId, call).finally(() => planning.delete(seasonId));
  planning.set(seasonId, run);
  return run;
}

async function writePlan(worldId: string, seasonId: string, call: PlanCall): Promise<Storyline> {
  const [world, season, cast, places, episodes, facts, threads, events] = await Promise.all([
    db.worlds.get(worldId), db.seasons.get(seasonId),
    db.characters.where('worldId').equals(worldId).toArray(),
    db.locations.where('worldId').equals(worldId).toArray(),
    db.episodes.where('seasonId').equals(seasonId).sortBy('number'),
    db.continuity.where('seasonId').equals(seasonId).toArray(),
    db.threads.where('seasonId').equals(seasonId).toArray(),
    db.calendarEvents.where('seasonId').equals(seasonId).toArray()
  ]);
  if (!world || !season) throw new Error('World not found.');
  const stance = storyStanceOf(world);
  const cal = worldCalendar(world);
  const live = episodes.find((e) => e.status === 'active');
  const today = live ? episodeSceneDay(live, cal) : cal.currentDay;
  const before = call.anew && season.storyline ? ownParts(season.storyline) : season.storyline ?? undefined;
  const again = !!before && (before.lines.some((l) => told(l).length > 0) || episodes.some((e) => e.wrap?.recap?.trim()));
  const player = cast.find((c) => c.isPlayer);
  const ask = () => utilityCall<Record<string, unknown>>({
    world,
    system: `${planSystem(stance, { again })}\n\n${creationBrief(world, { ahead: true })}`,
    user: planPrompt({
      world, season: { ...season, storyline: before }, cast,
      places: places.filter((p) => p.name.trim()).map((p) => (p.summary.trim() ? `${p.name.trim()} (${clip(p.summary, 80)})` : p.name.trim())),
      things: keepsThings(world, cast, places) ? thingsBrief(cast, places) : '',
      chapters: episodes.filter((e) => e.status === 'ended'),
      facts: [...facts].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.createdAt - a.createdAt).map((f) => f.text),
      threads: threads.filter((t) => t.status === 'open').map((t) => t.text),
      today: `${formatStoryDateLong(cal, today)}. The months are ${cal.months.join(', ')}`,
      note: call.note
    }),
    maxTokens: 3200, signal: call.signal, timeoutMs: PLAN_TIMEOUT_MS, create: 'write'
  });
  const read = (answer: unknown) => cleanPlan(answer, {
    names: [...cast.map((c) => c.name), ...(world.walkOns ?? []).map((w) => w.name)].filter((n) => n.trim()),
    playerName: player?.name ?? '', stance, makeId: uid
  });
  let raw = await ask();
  let fresh = read(raw);
  // An answer that broke off early is asked for once more; what there is of it is kept if that fails.
  if (!again && (!fresh || fresh.lines.length < 2 || (!fresh.seeds && rowList(raw.dates, 'title').length === 0))) {
    const second = await ask().catch((e) => {
      if ((e as Error).name === 'AbortError') throw e;
      return null;
    });
    const better = second && read(second);
    if (second && better && better.lines.length >= (fresh?.lines.length ?? 0)) [raw, fresh] = [second, better];
  }
  if (!fresh) throw new AIError('No plan came back for the season. Try again.');
  let saved = null as Storyline | null;
  await changeStoryline(seasonId, (current) => {
    const base = call.anew && current ? ownParts(current) : current;
    saved = base ? replanned(base, fresh) : fresh;
    return saved;
  });
  // The season was undone while it was being planned: nothing of it is left behind.
  if (!saved) return fresh;
  const title = text(raw.title, 80);
  if (title && !season.title.trim()) {
    const row = await db.seasons.get(seasonId);
    if (row && !row.title.trim()) await db.seasons.update(seasonId, { title, updatedAt: Date.now() });
  }
  if (!again) await putDates(raw, world, season, today, events);
  return saved;
}

/** The year's dates. A season planned afresh brings its own, in place of the ones the last plan had. */
async function putDates(raw: unknown, world: World, season: Season, today: number, events: CalendarEvent[]): Promise<void> {
  const old = events.filter((e) => e.source === 'ai-seed' && e.status === 'scheduled' && !e.pinned);
  const dates = planDates(raw, world, season, today, events.filter((e) => !old.includes(e)).map((e) => e.title));
  if (dates.length === 0) return;
  await recordTombstones(old.map((e) => ({ table: 'calendarEvents' as const, id: e.id, worldId: world.id, seasonId: season.id })));
  await db.calendarEvents.bulkDelete(old.map((e) => e.id));
  await db.calendarEvents.bulkAdd(dates);
}

/**
 * The season as its next chapter should be outlined: planned if it has a through-line and no plan
 * yet, and planned again when the story has left its plan or run out of it. Without an answer the
 * season stays as it was, and the next chapter tries again.
 */
export async function withPlan(world: World, season: Season, signal?: AbortSignal, opts: { big?: boolean } = {}): Promise<Season> {
  const stored = (await db.seasons.get(season.id)) ?? season;
  const plan = stored.storyline;
  if (plan === null || (plan && !needsPlanning(plan))) return stored;
  if (!plan) {
    // Somewhere to wander gets a plan only when it is a big world, and then every season does.
    if (storyStanceOf(world) !== 'longform' && !opts.big && !(await lastSeasonPlanned(stored))) return stored;
    // Nothing to plan from yet: an empty world finds its story as it is played.
    const played = await db.episodes.where('seasonId').equals(season.id).filter((e) => !!e.wrap?.recap?.trim()).count();
    if (!stored.premise?.trim() && !world.bible?.trim() && played === 0) return stored;
  }
  try {
    return { ...stored, storyline: await planSeason(world.id, season.id, { signal }) };
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    logAppError(e, 'season plan');
    return stored;
  }
}

async function lastSeasonPlanned(season: Season): Promise<boolean> {
  const before = await db.seasons.where('worldId').equals(season.worldId).filter((s) => s.number === season.number - 1).first();
  return !!before?.storyline;
}

/** A plan with the AI's part of what lies ahead taken out. */
function ownParts(plan: Storyline): Storyline {
  return {
    ...plan,
    question: plan.own?.includes('question') ? plan.question : '',
    ending: plan.own?.includes('ending') ? plan.ending : '',
    lines: plan.lines
      .map((l) => ({ ...l, steps: l.steps.filter((s) => s.status === 'told' || s.by === 'author') }))
      .filter((l) => l.by === 'author' || l.steps.length > 0),
    ...(plan.seeds ? { seeds: plan.seeds.filter((s) => s.status === 'shown' || s.status === 'paid') } : {})
  };
}

const REVIEW_SYSTEM =
  'A chapter of a long interactive story has just ended. You keep its season\'s plan true to what was played. Judge by what the chapter shows, never by what was meant to happen. Call return_json with this shape:\n' +
  '{"steps":[{"n":<step number>,"step":"<the step, in a few words>","happened":"yes|no"}],"seeds":[{"n":"<seed letter>","seed":"<the seed, in a few words>","seen":"yes|no|explained"}],"impossible":[<step numbers>],"holds":"yes|no","off":""}\n' +
  'steps: one for every step ahead, in order. yes: it took place on these pages, in this form or one close to it. no: not yet, also when it was only talked about, hoped for or is on its way.\n' +
  'seeds: one for every seed, in order. yes: these pages show this very thing. no: they do not, also when only the person or the thing it belongs to appears. explained: what it means has come out.\n' +
  'impossible: steps that can no longer happen, because of something these pages show. Usually none.\n' +
  'holds: no only when what was done in the story means the steps still ahead no longer make sense. When the story has simply not got there yet, being slow or busy with other things, the plan holds. off: when it does not hold, one sentence on what changed.';

/** Seeds go by letter in the review: with two lists of numbers a small model mixes them up. */
const seedLetter = (n: number) => String.fromCharCode(64 + n);

/**
 * The review's verdicts as the numbers they are about. It gives one for every step and seed, after
 * saying which it is: asked only for those that happened, small models name what is still to come.
 */
function verdicts(raw: Record<string, unknown>): PlanReview {
  const say = (v: unknown) => String(v ?? '').trim().toLowerCase();
  const steps = rowList<Record<string, unknown>>(raw.steps).filter((r) => say(r.happened).startsWith('yes'));
  const seeds = rowList<Record<string, unknown>>(raw.seeds).map((r) => ({ n: say(r.n).charCodeAt(0) - 96, seen: say(r.seen) }));
  return {
    told: steps.map((r) => r.n), dropped: raw.impossible,
    shown: seeds.filter((s) => s.seen.startsWith('yes')).map((s) => s.n), paid: seeds.filter((s) => s.seen.startsWith('explained')).map((s) => s.n),
    off: say(raw.holds).startsWith('yes') ? '' : raw.off
  };
}

/**
 * At a chapter's close: which steps happened, and whether what lies ahead still fits. True when
 * this chapter told the last of the season's main line. Never throws.
 */
export async function reviewPlan(world: World, season: Season, episode: Episode, chapter: { recap: string; source: string }): Promise<boolean> {
  try {
    const stored = await db.seasons.get(season.id);
    if (!stored?.storyline) return false;
    const plan = beforeChapter(stored.storyline, episode.id);
    const steps = numberedSteps(plan);
    const seeds = numberedSeeds(plan);
    if (steps.length === 0 && seeds.length === 0) return false;
    const raw = await utilityCall<Record<string, unknown>>({
      world,
      system: REVIEW_SYSTEM,
      user: [
        `The season asks: ${plan.question}`,
        `Steps ahead:\n${steps.map(({ n, line, step }) => `${n}. [${line.title}] ${clip(step.text, 260)}`).join('\n') || '(none)'}`,
        seeds.length ? `Seeds:\n${seeds.map(({ n, seed }) => `${seedLetter(n)}. ${clip(seed.show, 160)} It means: ${clip(seed.means, 200)}`).join('\n')}` : '',
        `The chapter, in short:\n${chapter.recap}`,
        `The chapter's pages, ending included:\n${chapter.source}`
      ].filter(Boolean).join('\n\n'),
      maxTokens: 400 + 45 * (steps.length + seeds.length), timeoutMs: REVIEW_TIMEOUT_MS, job: 'wrap'
    });
    const marks = reviewMarks(plan, verdicts(raw));
    let ended = false;
    await changeStoryline(season.id, (current) => {
      if (!current) return null;
      const before = beforeChapter(current, episode.id);
      const after = reviewed(before, marks, episode.id);
      ended = !seasonTold(before) && seasonTold(after);
      return after;
    });
    return ended;
  } catch (e) {
    logAppError(e, 'season plan review');
    return false;
  }
}
