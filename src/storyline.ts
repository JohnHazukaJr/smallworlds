/**
 * A season's storyline: what the season asks, where it is heading, and the lines that run through it,
 * each a few steps long. It plans the world and its people, never the player.
 *
 * A chapter takes a line or two a step further (ai/currents.ts). When it closes, what happened is
 * marked here, and when the player has taken the story elsewhere, what lies ahead is planned again
 * (ai/storyline.ts). Steps that happened are the season's history and are never rewritten.
 *
 * Kept on the season's own row, so sync, backups and the app lock already cover it.
 */
import { db, guardStorage, uid } from './db';
import type { Season, StoryLine, StorySeed, StoryStep, Storyline } from './types';

/** Lines one season holds at most, the finished ones aside. */
export const LINES_CAP = 6;
/** Steps ahead in one line. */
export const STEPS_CAP = 8;
export const SEEDS_CAP = 6;

export const ahead = (line: Pick<StoryLine, 'steps'>): StoryStep[] => line.steps.filter((s) => s.status === 'ahead');
export const told = (line: Pick<StoryLine, 'steps'>): StoryStep[] => line.steps.filter((s) => s.status === 'told');

/** What lies ahead no longer fits, or everything planned has happened and the story goes on. */
export const needsPlanning = (plan: Storyline): boolean => !!plan.off || !plan.lines.some((l) => ahead(l).length > 0);

/** The main line has been told to its end: what is left is what comes after. */
export function seasonTold(plan: Storyline | null | undefined): boolean {
  const main = plan?.lines.filter((l) => l.kind === 'main') ?? [];
  return main.length > 0 && main.every((l) => ahead(l).length === 0) && main.some((l) => told(l).length > 0);
}

/** Every step still ahead, numbered as the review at a chapter's close sees them. */
export function numberedSteps(plan: Storyline): Array<{ n: number; line: StoryLine; step: StoryStep }> {
  return plan.lines.flatMap((line) => ahead(line).map((step) => ({ line, step }))).map((row, i) => ({ n: i + 1, ...row }));
}

/** Seeds not settled yet, numbered the same way. */
export function numberedSeeds(plan: Storyline): Array<{ n: number; seed: StorySeed }> {
  return (plan.seeds ?? []).filter((s) => s.status === 'ahead' || s.status === 'shown').map((seed, i) => ({ n: i + 1, seed }));
}

/** The plan as it was before this chapter closed, so closing it again does not count anything twice. */
export function beforeChapter(plan: Storyline, episodeId: string): Storyline {
  const { off: _off, ...rest } = plan;
  return {
    ...rest,
    lines: plan.lines.map((l) => ({
      ...l, steps: l.steps.map((s) => (s.episodeId === episodeId ? { id: s.id, text: s.text, status: 'ahead' as const, ...(s.by ? { by: s.by } : {}) } : s))
    })),
    ...(plan.seeds ? {
      seeds: plan.seeds.map((s) => (s.episodeId === episodeId
        ? { id: s.id, show: s.show, means: s.means, status: s.status === 'paid' ? 'shown' as const : 'ahead' as const } : s))
    } : {})
  };
}

/** What the review says a chapter did to the plan, by the numbers it was shown. */
export interface PlanReview {
  told?: unknown;
  dropped?: unknown;
  shown?: unknown;
  paid?: unknown;
  off?: unknown;
}

const numbers = (v: unknown): number[] =>
  (Array.isArray(v) ? v : [v]).map((x) => Math.round(Number(x && typeof x === 'object' ? (x as { n?: unknown }).n : x ?? NaN))).filter(Number.isFinite);

/** The numbers of a review as the steps and seeds they were shown for: the author may edit the plan while it runs. */
export function reviewMarks(shownPlan: Storyline, review: PlanReview): { told: Set<string>; dropped: Set<string>; shown: Set<string>; paid: Set<string>; off: string } {
  const steps = new Map(numberedSteps(shownPlan).map(({ n, step }) => [n, step.id]));
  const seeds = new Map(numberedSeeds(shownPlan).map(({ n, seed }) => [n, seed.id]));
  const ids = (v: unknown, of: Map<number, string>) => new Set(numbers(v).flatMap((n) => of.get(n) ?? []));
  return {
    told: ids(review.told, steps), dropped: ids(review.dropped, steps), shown: ids(review.shown, seeds), paid: ids(review.paid, seeds),
    off: typeof review.off === 'string' ? review.off.replace(/\s+/g, ' ').trim().slice(0, 300) : ''
  };
}

/** Mark what a chapter did to the plan as it stood before that chapter closed (see beforeChapter). */
export function reviewed(plan: Storyline, marks: ReturnType<typeof reviewMarks>, episodeId: string): Storyline {
  return {
    ...plan,
    lines: plan.lines.map((line) => {
      const last = line.steps.reduce((at, s, i) => (s.status === 'ahead' && marks.told.has(s.id) ? i : at), -1);
      return {
        ...line,
        steps: line.steps.map((s, i): StoryStep => {
          if (s.status !== 'ahead') return s;
          if (marks.told.has(s.id)) return { ...s, status: 'told', episodeId };
          // The line went on past it: it will not come round again.
          if (marks.dropped.has(s.id) || i < last) return { ...s, status: 'dropped', episodeId };
          return s;
        })
      };
    }),
    ...(plan.seeds ? {
      seeds: plan.seeds.map((s): StorySeed => {
        if (marks.paid.has(s.id)) return { ...s, status: 'paid', episodeId };
        return marks.shown.has(s.id) && s.status === 'ahead' ? { ...s, status: 'shown', episodeId } : s;
      })
    } : {}),
    ...(marks.off ? { off: marks.off } : {})
  };
}

const key = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * What lies ahead, planned again. What happened stays as it is, and so do the author's own steps.
 * A line the new plan leaves out is finished with; one it adds is where the story has gone.
 */
export function replanned(plan: Storyline, fresh: Storyline): Storyline {
  const { off: _off, ...rest } = plan;
  const taken = new Set<string>();
  const lines = plan.lines.map((line): StoryLine => {
    const next = fresh.lines.find((l) => !taken.has(l.id) && key(l.title) === key(line.title));
    if (next) taken.add(next.id);
    const kept = line.steps.filter((s) => s.status !== 'ahead');
    const own = line.steps.filter((s) => s.status === 'ahead' && s.by === 'author');
    const ownKeys = new Map(own.map((s) => [key(s.text), s]));
    const steps = (next ? ahead(next) : []).map((s) => {
      const mine = ownKeys.get(key(s.text));
      if (mine) ownKeys.delete(key(s.text));
      return mine ?? s;
    });
    // An author's step the new plan did not place comes first: it is what they asked for.
    return {
      ...line,
      ...(next && line.by !== 'author' ? { about: next.about || line.about, ...(next.who ? { who: next.who } : {}) } : {}),
      steps: [...kept, ...ownKeys.values(), ...steps]
    };
  });
  const alive = lines.filter((l) => ahead(l).length > 0).length;
  const added = fresh.lines.filter((l) => !taken.has(l.id) && l.steps.length > 0).slice(0, Math.max(0, LINES_CAP - alive));
  const seeds = [
    ...(plan.seeds ?? []).filter((s) => s.status !== 'ahead'),
    ...(fresh.seeds ?? []).filter((s) => !(plan.seeds ?? []).some((x) => x.status !== 'ahead' && key(x.show) === key(s.show)))
  ];
  return {
    ...rest,
    question: plan.own?.includes('question') ? plan.question : fresh.question || plan.question,
    ending: plan.own?.includes('ending') ? plan.ending : fresh.ending || plan.ending,
    // A line with nothing told and nothing ahead was never part of the story, unless the author wrote it.
    lines: [...lines.filter((l) => l.by === 'author' || l.steps.some((s) => s.status !== 'dropped')), ...added],
    ...(seeds.length > 0 ? { seeds } : {})
  };
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
export const LINE_WORD: Record<StoryLine['kind'], string> = { main: 'Main line', side: 'Side line', personal: 'Personal line' };

/** The plan for whoever outlines a chapter: each line, what last happened in it, and what is next. */
export function planForOutline(plan: Storyline, chapterNumber: (episodeId: string) => number | undefined): string {
  const lines = plan.lines.flatMap((line) => {
    const [next, then] = ahead(line);
    const done = told(line);
    if (!next && done.length === 0) return [];
    const last = done.at(-1);
    const at = last?.episodeId ? chapterNumber(last.episodeId) : undefined;
    return [[
      `${LINE_WORD[line.kind]}, "${line.title}"${line.who?.length ? ` (${line.who.join(', ')})` : ''}: ${clip(line.about, 220)}`,
      last ? `  Last: ${clip(last.text, 200)}${at ? ` (chapter ${at})` : ''}` : '  Not begun.',
      next ? `  Next: ${clip(next.text, 240)}` : '  Told to its end.',
      then ? `  Then: ${clip(then.text, 200)}` : ''
    ].filter(Boolean).join('\n')];
  });
  const seeds = (plan.seeds ?? []).flatMap((s) =>
    s.status === 'ahead' ? [`- Still to show, unremarked: ${clip(s.show, 160)}`]
      : s.status === 'shown' ? [`- Shown: ${clip(s.show, 160)} It turns out: ${clip(s.means, 200)}`] : []);
  return [
    `The season asks: ${clip(plan.question, 240)}`,
    plan.off ? `The story has since moved off this plan: ${plan.off}` : '',
    seasonTold(plan) ? 'Its main line has been told. This is what comes after.' : plan.ending ? `It is heading for: ${clip(plan.ending, 400)}` : '',
    ...lines,
    ...seeds
  ].filter(Boolean).join('\n');
}

/** One text of the plan. `id` says which, for as long as the plan stands. */
export interface PlanPart { id: string; title: string; text: string }

/** Every text of what is still to come, in the order it reads. What has happened is not among them. */
export function planParts(plan: Storyline): PlanPart[] {
  return [
    { id: 'question', title: 'The season asks', text: plan.question },
    { id: 'ending', title: 'It is heading for', text: plan.ending },
    ...plan.lines.filter((l) => ahead(l).length > 0).flatMap((l) => [
      { id: `title:${l.id}`, title: LINE_WORD[l.kind], text: l.title },
      { id: `about:${l.id}`, title: 'What it is about', text: l.about },
      ...ahead(l).map((s) => ({ id: s.id, title: 'Ahead', text: s.text }))
    ]),
    ...numberedSeeds(plan).flatMap(({ seed }) => [
      ...(seed.status === 'ahead' ? [{ id: `show:${seed.id}`, title: 'To show early', text: seed.show }] : []),
      { id: `means:${seed.id}`, title: `What it means${seed.status === 'shown' ? ` that they saw "${clip(seed.show, 120)}"` : ''}`, text: seed.means }
    ])
  ].filter((p) => p.text.trim());
}

/** The plan with one of those texts in the author's words. */
export function withPart(plan: Storyline, id: string, text: string): Storyline {
  if (id === 'question' || id === 'ending') return sayOf(id, text)(plan);
  const [what, of] = id.includes(':') ? id.split(':') : ['step', id];
  return {
    ...plan,
    lines: plan.lines.map((l) => {
      if (l.id === of && (what === 'title' || what === 'about')) return { ...l, [what]: text };
      return what === 'step' && l.steps.some((s) => s.id === of) ? { ...l, steps: l.steps.map((s) => (s.id === of ? { ...s, text, by: 'author' as const } : s)) } : l;
    }),
    ...(plan.seeds && (what === 'show' || what === 'means') ? { seeds: plan.seeds.map((s) => (s.id === of ? { ...s, [what]: text } : s)) } : {})
  };
}

/**
 * The plan with a change taken back: `was` before it, `made` just after. When the story has gone on
 * since, what happened stays, and what is ahead is as it was.
 */
export function takenBack(now: Storyline, was: Storyline, made: Storyline): Storyline {
  if (JSON.stringify(now) === JSON.stringify(made)) return was;
  const steps = (plan: Storyline) => plan.lines.flatMap((l) => l.steps);
  const over = new Set(steps(now).filter((s) => s.status !== 'ahead').map((s) => s.id));
  const own = new Set(steps(was).filter((s) => s.by).map((s) => s.id));
  const changed = new Set(steps(made).filter((s) => s.by && !own.has(s.id)).map((s) => s.id));
  const back = replanned(
    { ...now, lines: now.lines.map((l) => ({ ...l, steps: l.steps.map((s) => { const { by, ...rest } = s; return by && !changed.has(s.id) ? s : rest; }) })) },
    { ...was, lines: was.lines.map((l) => ({ ...l, steps: l.steps.filter((s) => !over.has(s.id)) })) }
  );
  const said = (field: 'question' | 'ending') => (now[field] === made[field] ? was[field] : now[field]);
  const { own: _own, ...rest } = back;
  return { ...rest, question: said('question'), ending: said('ending'), ...(was.own ? { own: was.own } : {}) };
}

/** Change the plan as it is stored now: a chapter may be closing while the author edits. */
export async function changeStoryline(seasonId: string, change: (plan: Storyline | undefined, season: Season) => Storyline | null): Promise<void> {
  await guardStorage(() => db.transaction('rw', db.seasons, async () => {
    const season = await db.seasons.get(seasonId);
    if (!season) return;
    const next = change(season.storyline ?? undefined, season);
    if (next) await db.seasons.update(seasonId, { storyline: next, updatedAt: Date.now() });
  }));
}

// ---------- the author's own changes ----------

/** What the season asks, or where it is heading, in the author's words. */
export const sayOf = (field: 'question' | 'ending', text: string) => (plan: Storyline): Storyline => ({
  ...plan, [field]: text, own: [...(plan.own ?? []).filter((f) => f !== field), field]
});

const inLine = (lineId: string, change: (line: StoryLine) => StoryLine) => (plan: Storyline): Storyline => ({
  ...plan, lines: plan.lines.map((l) => (l.id === lineId ? change(l) : l))
});

/** A step in the author's words, or taken out when they leave it empty. */
export const rewriteStep = (lineId: string, stepId: string, text: string) => inLine(lineId, (line) => ({
  ...line, steps: text ? line.steps.map((s) => (s.id === stepId ? { ...s, text, by: 'author' as const } : s)) : line.steps.filter((s) => s.id !== stepId)
}));

export const addStep = (lineId: string, text: string) => inLine(lineId, (line) => ({
  ...line, steps: [...line.steps, { id: uid(), text, status: 'ahead' as const, by: 'author' as const }]
}));

/** A story of the author's own, starting from the one thing they want to happen. */
export const addLine = (text: string) => (plan: Storyline): Storyline => ({
  ...plan,
  lines: [...plan.lines, {
    id: uid(), kind: 'side', title: clip(text, 60), about: '', by: 'author', steps: [{ id: uid(), text, status: 'ahead', by: 'author' }]
  }]
});

/** Take what is left of a story out of the plan. What happened in it stays. */
export const endLine = (lineId: string) => (plan: Storyline): Storyline => ({
  ...plan,
  lines: plan.lines.flatMap((l) => (l.id !== lineId ? [l] : told(l).length ? [{ ...l, steps: l.steps.filter((s) => s.status !== 'ahead') }] : []))
});

export const dropSeed = (seedId: string) => (plan: Storyline): Storyline => ({
  ...plan, seeds: (plan.seeds ?? []).filter((s) => s.id !== seedId)
});

/** No plan for this season. It is not made again unless the author asks. */
export async function dropStoryline(seasonId: string): Promise<void> {
  await guardStorage(() => db.seasons.update(seasonId, { storyline: null, updatedAt: Date.now() }));
}
