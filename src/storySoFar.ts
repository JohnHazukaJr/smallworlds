/**
 * The story so far: every chapter in a line, and in full the one a move looks back to.
 *
 * A line is written once, when its chapter closes, and never summed up again from other summaries,
 * so chapter two reads the same at chapter forty as it did the day it ended.
 */
import type { Episode, Season } from './types';

const flat = (text: string | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** What happened in a chapter, in a line. One that closed before lines were kept gives the start of its recap. */
export function lineOf(ep: Pick<Episode, 'wrap'>): string {
  const recap = flat(ep.wrap?.recap);
  return flat(ep.wrap?.line) || (recap.match(/^.{40,}?[.!?](?=\s|$)/)?.[0] ?? recap);
}

/** The chapter's own title: many are only called after where they were set. */
export function ownTitle(ep: Pick<Episode, 'title' | 'location'>): string {
  const title = ep.title?.trim() ?? '';
  return title.toLowerCase() === (ep.location?.trim() ?? '').toLowerCase() ? '' : title;
}

export const toldChapters = (episodes: readonly Episode[]): Episode[] =>
  episodes.filter((e) => e.status === 'ended' && !!e.wrap?.recap?.trim()).sort((a, b) => a.number - b.number);

/** A line for each chapter, oldest first. The more there are, the less each says. */
export function soFarLines(chapters: readonly Episode[], budget = 3000): string[] {
  const each = Math.max(70, Math.min(180, Math.floor(budget / Math.max(1, chapters.length))));
  return chapters.map((e) => {
    const title = ownTitle(e);
    return `${e.number}. ${title ? `${title}: ` : ''}${clip(lineOf(e), each)}`;
  });
}

/** The seasons before the last one, each in a line. What came just before this season is told in full elsewhere. */
export function earlierSeasons(seasons: readonly Season[], current: Pick<Season, 'number'>): string[] {
  return seasons
    .filter((s) => s.number < current.number - 1)
    .sort((a, b) => a.number - b.number)
    .flatMap((s) => {
      // A season that ended before these were kept is told at the start of the one after it.
      const next = seasons.find((x) => x.number === s.number + 1);
      const short = flat(s.inShort) || flat(next?.bible?.recap);
      return short ? [`Season ${s.number}${s.title.trim() ? `, "${s.title.trim()}"` : ''}: ${clip(short, 320)}`] : [];
    });
}

// ---------- looking back ----------

const COMMON = new Set((
  'the and for but not you are was his her him she has had its our out who how why any all can did get got let may now off one own put ' +
  'say see set sit sat saw too try two use way yes yet day end far few lot man men new old big bad ask bit cut hit lay led lie met pay ran ' +
  'run six ten top won mrs mum mom dad son sir hey god ' +
  'about above after again against along already also always another anything around away back because been before behind being below ' +
  'between both came come comes could does done door down each else even ever every everyone everything feel felt find first from gave get ' +
  'gets getting give goes going gone good hand hands have head hear heard help here hers herself himself home house into just keep kept kind ' +
  'knew know known last later leave left less like little long look looked looking looks made make makes many maybe mean might mine more most ' +
  'much must myself need never next night nothing once only onto open other over part people place please quite rather really right room said ' +
  'same says seem seen shall should show side since some someone something soon still stay stop such sure take taken takes talk tell than that ' +
  'their them then there these they thing things think this those though thought through time today together told tomorrow tonight took toward ' +
  'towards turn turned under until upon very wait walk walked want wanted wants watch well went were what when where which while whole whose ' +
  'will with within without word words work would yeah year years yesterday your yours yourself'
).split(' '));

/** Words worth looking up, lower case, without a plural or possessive ending. Short ones count: a key, a map, an owl. */
function wordsOf(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [])
    .map((w) => w.replace(/['’]s$/, '').replace(/(?<=[^s]{3})s$/, ''))
    .filter((w) => w.length >= 3 && !COMMON.has(w));
}

/** Words a text only ever writes with a capital, away from the start of a sentence: its names. */
function namesIn(text: string): Set<string> {
  const names = new Set<string>();
  for (const m of text.matchAll(/(?<=[\p{Ll}\p{N},;:'’"“(-]\s)\p{Lu}[\p{L}'’-]{2,}/gu)) names.add(wordsOf(m[0])[0] ?? '');
  for (const w of wordsOf((text.match(/(?<!\p{L})\p{Ll}[\p{L}'’-]*/gu) ?? []).join(' '))) names.delete(w);
  names.delete('');
  return names;
}

const LOOKING_BACK = /\b(remember|recall|remind|forgot|forget|ago|that (night|day|morning|evening|time|week|summer|winter)|last (time|week|month|term|year)|back (when|then|in)|when we|when you|used to|the time)\b/i;

/**
 * The chapter a move looks back to: the one it shares telling words with, words few chapters have.
 * `known` are names that say nothing about when: people in the scene, the player. Null when none
 * stands out, or when it is the chapter just before, which is told in full anyway.
 */
export function recalledChapter(move: string, chapters: readonly Episode[], known: readonly string[] = []): Episode | null {
  if (chapters.length < 2 || !move.trim()) return null;
  const here = new Set(known.flatMap(wordsOf));
  const asked = new Set(wordsOf(move).filter((w) => !here.has(w)));
  if (asked.size === 0) return null;
  const told = chapters.map((ep) => {
    const text = `${ownTitle(ep)}. ${ep.wrap?.line ?? ''} ${ep.wrap?.recap ?? ''}`;
    return { ep, words: new Set(wordsOf(text)), names: namesIn(text) };
  });
  const rare = Math.max(1, Math.round(chapters.length * 0.15));
  const some = Math.max(rare, Math.round(chapters.length * 0.3));
  const back = LOOKING_BACK.test(move) ? 1 : 0;
  let best: { ep: Episode; score: number } | null = null;
  for (const { ep, words, names } of told) {
    let score = 0;
    for (const w of asked) {
      if (!words.has(w)) continue;
      const seen = told.filter((t) => t.words.has(w)).length;
      if (seen <= rare) score += names.has(w) ? 2 : 1;
      else if (seen <= some) score += 0.5;
    }
    // One telling word is chance; two, a name, or one said while looking back is not.
    if (score >= 1 && score + back >= 2 && score >= (best?.score ?? 0)) best = { ep, score };
  }
  return best && best.ep !== chapters.at(-1) ? best.ep : null;
}
