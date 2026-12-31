/**
 * Who writes first, and when. Everyone's moment comes in its own time after they were last in touch,
 * sooner the closer they are, and the story's time brings it. Pure.
 */
import { bondScore } from './bonds';
import { groupMembers, leftOnRead, messageContacts, planComing, standingUp, threadWith, unansweredRun } from './messaging';
import { DAY } from './storyClock';
import { drawFor } from './textPace';
import type { Character, ChatGroup, StoryTime, TextMessage } from './types';

/** When something was said, in the story and for real. */
export type Moment = Pick<TextMessage, 'id' | 'createdAt' | 'storyDay' | 'storyClock'>;

/** How the story stands, for whoever might write. */
export interface Meanwhile {
  characters: Character[];
  messages: TextMessage[];
  /** With the player, or about to write anyway. */
  taken: ReadonlySet<string>;
  now: StoryTime;
  /** Story replies since then. */
  replies: (since: number) => number;
  /** The story's first line, for people who have never written. */
  began: Moment;
  /** The last line of a scene each of them was in. */
  parted: ReadonlyMap<string, Moment>;
  /** Who had nothing to say when they were last asked, and when that was. */
  passed: ReadonlyMap<string, Moment>;
}

/** What one story reply counts for, in minutes, where the clock hardly moves. */
const REPLY_FEELS = 20;
const NOON = 12 * 60;

/** Minutes since a moment, by the story's clock or by how much has been played. */
function since(m: Moment, { now, replies }: Meanwhile): number {
  const played = replies(m.createdAt) * REPLY_FEELS;
  return m.storyDay == null ? played : Math.max(played, (now.day - m.storyDay) * DAY + (now.clock ?? NOON) - (m.storyClock ?? NOON));
}

/** A wait of `mean` minutes on average, often shorter and sometimes far longer. Drawn once for a moment, so asking twice changes nothing. */
const drawn = (of: string, mean: number) => -Math.log(1 - drawFor(of)) * mean;

/** On average a few hours for the closest there is, a day for a friend, and days for the rest. */
const meanFor = (closeness: number) => 300 * 2 ** ((100 - closeness) / 16);

/** How much sooner they write with something on their mind: how it went when they last saw each other, or a plan coming up. */
const SOONER = 3;

/** Nobody writes when somebody else only just did. */
function tooSoon(w: Meanwhile): boolean {
  const last = w.messages.filter((m) => m.first).sort((a, b) => b.createdAt - a.createdAt)[0];
  return !!last && since(last, w) < 120 + 180 * drawFor(`after ${last.id}`);
}

const latest = (a: Moment, b: Moment | undefined) => (b && b.createdAt > a.createdAt ? b : a);

/** Whose moment to write to the player it is: whoever has been past it longest, or nobody yet. */
export function whoMightText(w: Meanwhile): Character | null {
  if (tooSoon(w)) return null;
  const player = w.characters.find((c) => c.isPlayer);
  const closeness = (c: Character) => Math.max(0, ...[
    ...c.relationships.filter((r) => r.targetId === player?.id),
    ...(player?.relationships ?? []).filter((r) => r.targetId === c.id)
  ].map((r) => bondScore(r)));
  const asleep = w.now.clock != null && w.now.clock >= 60 && w.now.clock < 6 * 60 + 30;
  return messageContacts(w.characters, w.messages).flatMap((c) => {
    const close = closeness(c);
    if (w.taken.has(c.id) || (asleep && close < 70)) return [];
    const thread = threadWith(w.messages, c.id);
    const last = thread[thread.length - 1];
    // An answer they put off comes when it is due.
    if (last?.quiet?.until) return [];
    const waiting = unansweredRun(thread);
    if (waiting.some((m) => m.followUp) || (waiting.length && (leftOnRead(thread, w.now.day)?.days ?? 0) < 1)) return [];
    const met = w.parted.get(c.id);
    const from = latest(latest(last ?? w.began, met), w.passed.get(c.id));
    const mean = meanFor(close) / (from === met || planComing(thread, w.now.day) ? SOONER : 1);
    // Left unanswered, they nudge once, a day or so on. Stood up, they do not wait.
    const need = !waiting.length ? Math.max(45, drawn(`${c.id} ${from.id}`, mean))
      : standingUp(thread) ? 0 : 14 * 60 + drawn(`nudge ${from.id}`, 10 * 60);
    const past = since(from, w) - need;
    return past < 0 ? [] : [{ c, past }];
  }).sort((a, b) => b.past - a.past)[0]?.c ?? null;
}

/** The group where someone might start something now, unless they are waiting for the player there. */
export function groupMightWrite(w: Meanwhile & { groups: ChatGroup[] }): ChatGroup | null {
  if (tooSoon(w)) return null;
  return w.groups.flatMap((g) => {
    const thread = threadWith(w.messages, g.id);
    const last = thread[thread.length - 1];
    if (w.taken.has(g.id) || last?.from === 'them' || !groupMembers(g, w.characters).some((c) => !w.taken.has(c.id))) return [];
    const from = latest(last ?? { id: g.id, createdAt: g.createdAt }, w.passed.get(g.id));
    const past = since(from, w) - Math.max(45, drawn(from.id, 30 * 60));
    return past < 0 ? [] : [{ g, past }];
  }).sort((a, b) => b.past - a.past)[0]?.g ?? null;
}
