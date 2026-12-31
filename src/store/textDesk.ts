import { create } from 'zustand';
import { waitForPostTurn } from '../ai/engine';
import { fileGroupChat, maybeGroupFirst, replyInGroup } from '../ai/groupChat';
import { answersDue, fileChat, getStylesReady, maybeTextFirst, messagesOf, replyAsMessage, unsend } from '../ai/messages';
import { unanswered } from '../ai/chatRead';
import { db } from '../db';
import { mediumOf, threadWith, typingPause } from '../messaging';
import { pageChatsOver } from '../pageTexts';
import { comeIn, dotsTime, lookTime, reactionKey, typistOf, type Step } from '../textPace';
import type { TextMessage, World } from '../types';
import { useSettings } from './settings';

/**
 * Texts on their way, in every chat at once. They belong to no screen: shut the phone or write to
 * somebody else, and they still come. A chat is known by the id of its person or its group.
 */
export interface OnItsWay {
  /** They have read what the player wrote. */
  seen: boolean;
  /** Who is typing. The chat's own id while nobody knows yet who in a group it will be. */
  typing: readonly string[];
}

interface TextDesk {
  chats: Readonly<Record<string, OnItsWay>>;
  /** Messages, and reactions to them (reactionKey), that are kept already and have not come in yet. */
  unshown: ReadonlySet<string>;
  /** Messages they are about to take back, still there to read. */
  fleeting: ReadonlySet<string>;
  /** What went wrong, by chat. */
  errors: Readonly<Record<string, unknown>>;
  /** What the player has typed and not sent, by chat. */
  drafts: Readonly<Record<string, string>>;
  /** The message they are replying to, by chat. */
  replying: Readonly<Record<string, string>>;
}

export const useTextDesk = create<TextDesk>(() => ({ chats: {}, unshown: new Set(), fleeting: new Set(), errors: {}, drafts: {}, replying: {} }));

/** One chat's next messages, on their way. */
interface Job {
  world: World;
  chatId: string;
  stop: AbortController;
  /** The player tapped to see it now. */
  hurried: boolean;
  /** Ends the pause that is on. */
  skip: () => void;
  rows: TextMessage[];
}

/** What to ask of whoever answers. */
export interface Asking {
  wantsPhoto?: boolean;
  /** They had not answered, and now they do. */
  late?: boolean;
}

const jobs = new Map<string, Job>();
/** When someone last had each chat in front of them, for real. */
const lookedAt = new Map<string, number>();
const typedAt = new Map<string, number>();
/** The chat on show, and the world it is in. */
let onShow: string | null = null;
let shownIn = '';

/** Someone who answered or read a message this long ago is still holding the phone. */
const CHATTING_MS = 2 * 60_000;
/** The player has typed something in the last moments: they are not done yet. */
const TYPING_MS = 2_500;
const LONGEST_HOLD_MS = 15_000;

const without = <T>(all: Readonly<Record<string, T>>, id: string): Record<string, T> => {
  const { [id]: _gone, ...rest } = all;
  return rest;
};
const show = (job: Job, now: Partial<OnItsWay>) => {
  if (jobs.get(job.chatId) !== job) return;
  if (now.seen || now.typing?.length) lookedAt.set(job.chatId, Date.now());
  useTextDesk.setState((s) => ({ chats: { ...s.chats, [job.chatId]: { ...(s.chats[job.chatId] ?? { seen: false, typing: [] }), ...now } } }));
};
const comesIn = (ids: string[]) => useTextDesk.setState((s) => ({ unshown: new Set([...s.unshown].filter((id) => !ids.includes(id))) }));
const goes = (ids: string[]) => useTextDesk.setState((s) => (ids.some((id) => s.fleeting.has(id)) ? { fleeting: new Set([...s.fleeting].filter((id) => !ids.includes(id))) } : s));
/** Everything about some messages that comes in: each of them, and the reactions to it. */
const partsOf = (rows: TextMessage[]) => rows.flatMap((r) => [r.id, ...(r.reactions ?? []).map((x) => reactionKey(r.id, x.by))]);
const wantsStill = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** A pause. A tap ends it at once, unless something is there to be read meanwhile (`toRead`), and stopping the job ends everything. */
function pause(job: Job, ms: number, toRead = false): Promise<void> {
  return new Promise((resolve, reject) => {
    const { signal } = job.stop;
    const over = (then: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stopped);
      then();
    };
    const stopped = () => over(() => reject(signal.reason));
    const timer = setTimeout(() => over(resolve), !job.hurried ? ms : toRead ? Math.max(ms, 2000) : 0);
    job.skip = toRead ? () => undefined : () => over(resolve);
    signal.addEventListener('abort', stopped);
    if (signal.aborted) stopped();
  });
}

/** Keep these out of sight until they come in. Called just before they are stored. */
function hide(job: Job, rows: TextMessage[]): void {
  job.stop.signal.throwIfAborted();
  job.rows = rows;
  useTextDesk.setState((s) => ({ unshown: new Set([...s.unshown, ...partsOf(rows)]) }));
}

/** Bring them in one at a time, as people typing would send them. */
async function bringIn(job: Job, typed: number): Promise<void> {
  const { rows } = job;
  const { style } = mediumOf(job.world);
  const writers = await db.characters.bulkGet([...new Set(rows.map((r) => r.senderId ?? r.characterId))]);
  const typists = new Map(writers.flatMap((c) => (c ? [[c.id, typistOf(c)] as const] : [])));
  const steps: Step[] = style === 'letter' || wantsStill() ? []
    : style === 'telegram' ? rows.map((r, i) => ({ wait: i ? typingPause(r) : 0, typing: i < rows.length - 1 ? [r.characterId] : [], lands: r.id }))
      : comeIn(rows, (id) => typists.get(id) ?? typistOf({ id }), typed);
  for (const step of steps) {
    await pause(job, step.wait, !!step.goes);
    if (step.lands && rows.some((r) => r.id === step.lands && r.unsent)) useTextDesk.setState((s) => ({ fleeting: new Set(s.fleeting).add(step.lands!) }));
    if (step.lands) comesIn([step.lands]);
    if (step.goes) goes([step.goes]);
    show(job, { typing: step.typing });
  }
  comesIn(partsOf(rows));
}

/** Somebody answers: looks at the phone, reads, types, and it comes in. */
async function answering(job: Job, asking: Asking): Promise<void> {
  const { chatId, stop: { signal } } = job;
  const world = (await db.worlds.get(job.world.id)) ?? job.world;
  const group = world.chatGroups?.some((g) => g.id === chatId);
  const paced = !['letter', 'telegram'].includes(mediumOf(world).style) && !wantsStill();
  const [who, thread] = await Promise.all([db.characters.get(chatId), messagesOf(world.id).then((all) => threadWith(all, chatId))]);
  const typist = typistOf(who ?? { id: chatId });
  const chatting = Date.now() - (lookedAt.get(chatId) ?? 0) < CHATTING_MS;
  const look = lookTime(typist, unanswered(thread).reduce((n, m) => n + m.text.length, 0), chatting);

  let startsWriting = () => {};
  const writing = new Promise<void>((resolve) => { startsWriting = resolve; });
  let answered = false;
  const answer = (async () => {
    // Several messages in a row get one answer.
    const began = Date.now();
    await pause(job, 900 + 900 * Math.random());
    while (!job.hurried && useTextDesk.getState().drafts[chatId]?.trim() && Date.now() - (typedAt.get(chatId) ?? 0) < TYPING_MS
      && Date.now() - began < LONGEST_HOLD_MS) await pause(job, 300);
    const ask = { world, signal, onWriting: startsWriting, onRows: (rows: TextMessage[]) => hide(job, rows) };
    return group ? replyInGroup({ ...ask, groupId: chatId })
      : replyAsMessage({ ...ask, ...asking, characterId: chatId, seen: () => !!useTextDesk.getState().chats[chatId]?.seen });
  })().finally(() => {
    answered = true;
    startsWriting();
  });
  // Awaited below. Until then a failure is not one nobody has heard of.
  answer.catch(() => undefined);
  const untilAnswered = (ms: number) => Promise.race([answer, pause(job, ms)]);

  let dotsSince = 0;
  if (paced) {
    await untilAnswered(look.notice);
    // Mid-chat they are looking. Otherwise they may be asleep, which is known once they write.
    if (!chatting) await writing;
    if (!answered) {
      show(job, { seen: true });
      await untilAnswered(look.read);
    }
    while (!answered) {
      dotsSince ||= Date.now();
      const dots = dotsTime(typist);
      show(job, { typing: [chatId] });
      await untilAnswered(dots.on);
      if (answered) break;
      show(job, { typing: [] });
      await untilAnswered(dots.off);
    }
  } else show(job, { seen: true, typing: [chatId] });
  await answer;
  if (!job.rows.length) return;
  show(job, { seen: true });
  if (paced && !dotsSince) await pause(job, look.read);
  await bringIn(job, dotsSince ? Date.now() - dotsSince : 0);
}

/** Take a chat off the desk. What has not come in yet is not sent after all. */
async function drop(chatId: string): Promise<void> {
  const job = jobs.get(chatId);
  if (!job) return;
  jobs.delete(chatId);
  job.stop.abort();
  const { unshown } = useTextDesk.getState();
  const unsent = job.rows.map((r) => r.id).filter((id) => unshown.has(id));
  useTextDesk.setState((s) => ({ chats: without(s.chats, chatId) }));
  goes(job.rows.map((r) => r.id));
  if (unsent.length) await db.messages.bulkDelete(unsent);
  comesIn(partsOf(job.rows));
}

/** Set something going in a chat, in place of what was. */
function begin(world: World, chatId: string, work: (job: Job) => Promise<void>): void {
  void drop(chatId);
  const job: Job = { world, chatId, stop: new AbortController(), hurried: false, skip: () => undefined, rows: [] };
  jobs.set(chatId, job);
  useTextDesk.setState((s) => ({ chats: { ...s.chats, [chatId]: { seen: false, typing: [] } }, errors: without(s.errors, chatId) }));
  void work(job).catch((e: unknown) => {
    if (!job.stop.signal.aborted) useTextDesk.setState((s) => ({ errors: { ...s.errors, [chatId]: e } }));
  }).finally(() => {
    if (jobs.get(chatId) !== job) return;
    jobs.delete(chatId);
    useTextDesk.setState((s) => ({ chats: without(s.chats, chatId) }));
    if (onShow !== chatId) void file(world.id, chatId);
  });
}

/** What was said goes into the story, if it was enough. */
async function file(worldId: string, chatId: string): Promise<void> {
  const world = await db.worlds.get(worldId);
  if (!world) return;
  await (world.chatGroups?.some((g) => g.id === chatId) ? fileGroupChat : fileChat)(world, chatId).catch(() => false);
}

// ---------- what the phone and the story call ----------

/** The player writes. What the other side was still typing goes unsent: they answer this now. */
export async function say(world: World, chatId: string, send: () => Promise<unknown>, asking: Asking = {}): Promise<void> {
  await drop(chatId);
  await send();
  answer(world, chatId, asking);
}

export function answer(world: World, chatId: string, asking: Asking = {}): void {
  begin(world, chatId, (job) => answering(job, asking));
}

/** No more waiting: it all comes in as soon as it is there. */
export function hurry(chatId: string): void {
  const job = jobs.get(chatId);
  if (!job) return;
  job.hurried = true;
  job.skip();
}

export const stopAnswer = drop;

/** The player goes on typing. */
export function setDraft(chatId: string, text: string): void {
  if (text && !typedAt.has(chatId) && onShow === chatId) void getStylesReady(shownIn, chatId).catch(() => undefined);
  typedAt.set(chatId, Date.now());
  useTextDesk.setState((s) => ({ drafts: text ? { ...s.drafts, [chatId]: text } : without(s.drafts, chatId) }));
}

/** The player answers one message in particular, or, with none, no longer does. */
export function replyTo(chatId: string, messageId: string | null): void {
  useTextDesk.setState((s) => ({ replying: messageId ? { ...s.replying, [chatId]: messageId } : without(s.replying, chatId) }));
}

/**
 * The player takes a message back. Read by then, it was read, and the answer to it still comes.
 * Otherwise they answer what is left, if anything.
 */
export async function takeBack(world: World, chatId: string, m: TextMessage): Promise<void> {
  const all = threadWith(await messagesOf(world.id), chatId);
  const waiting = chatId in useTextDesk.getState().chats && unanswered(all).some((x) => x.id === m.id);
  const seen = waiting ? !!useTextDesk.getState().chats[chatId]?.seen : all.some((x) => x.from === 'them' && x.createdAt > m.createdAt) || !!m.reaction || !!m.reactions?.length || !!m.quiet?.seen;
  if (waiting && !seen) await drop(chatId);
  await unsend(m.id, seen);
  if (waiting && !seen && unanswered(all).length > 1) answer(world, chatId);
}

export const clearError = (chatId: string): void => useTextDesk.setState((s) => ({ errors: without(s.errors, chatId) }));

/** The chat the player has in front of them, or none. The one they leave goes into the story once nothing more is coming in it. */
export function lookAt(worldId: string, chatId: string | null): void {
  const left = onShow;
  onShow = chatId;
  shownIn = worldId;
  if (left && left !== chatId && !jobs.has(left)) void file(worldId, left);
}

let looking = false;
let lookAgain = false;
/** Put-off messages that were answered, or tried and failed: once each, and then it is up to the player. */
const tried = new Set<string>();

/** The story has gone on: answers that were put off come when they are due, and someone may write first. */
export async function phoneLives(worldId: string): Promise<void> {
  lookAgain = looking;
  if (looking) return;
  looking = true;
  try {
    await waitForPostTurn();
    const world = await db.worlds.get(worldId);
    if (!world) return;
    for (const id of await pageChatsOver(worldId)) if (!jobs.has(id) && onShow !== id) void file(worldId, id);
    for (const m of await answersDue(worldId)) {
      if (jobs.has(m.characterId) || tried.has(m.id)) continue;
      tried.add(m.id);
      answer(world, m.characterId, { late: true });
    }
    if (useSettings.getState().messagesFirst === false) return;
    const first = {
      busy: jobs.keys(),
      onRows: (rows: TextMessage[]) => begin(world, rows[0].characterId, async (job) => {
        hide(job, rows);
        await bringIn(job, 0);
      })
    };
    if (!await maybeTextFirst(worldId, first)) await maybeGroupFirst(worldId, { ...first, busy: jobs.keys() });
  } catch {
    // Nobody was waiting for it.
  } finally {
    looking = false;
    if (lookAgain) void phoneLives(worldId);
  }
}

