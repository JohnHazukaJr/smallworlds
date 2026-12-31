/**
 * How a chat reads to whoever writes its next message: the last of it as the chat it is, and all
 * that came before as a record. They remember the record, and do not go on typing like it. Pure.
 */
import { timeAbove } from '../messageTimes';
import { reactionFace } from '../reactions';
import { storyNow, timeOfDay } from '../storyClock';
import type { Character, Episode, NpcMemory, TextInvite, TextMessage, World } from '../types';
import { worldCalendar } from '../worldOps';
import type { ChatMessage } from './client';
import { textLooksSexual, unfitForMinor } from './portrait';

/** How much of a chat is read, in characters. */
export const CHAT_ROOM = 40_000;
/** The newest messages, read as a live chat. */
const LIVE = 40;
/** What is read of the groups they are both in: the latest few, and the end of each. */
const GROUPS_READ = 3;
const GROUP_LATELY = 12;

const clip = (text: string, max: number) => {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
};

/** How the player's answer to an invite reads back. */
const INVITE_ANSWER: Record<TextInvite['status'], string> = {
  open: '', yes: ' (they said yes)', no: ' (they said they can\'t)', played: ' (they went)', missed: ' (they never showed up)',
  passed: ' (they said yes; then the day went by)'
};

/** A passed-on message, as the one shown it reads it. */
export function forwardedLine(m: TextMessage): string {
  const f = m.forwarded;
  if (!f) return '';
  const said = [f.shows ? `a photo of ${f.shows}` : '', f.text.trim() ? `"${clip(f.text, 400)}"` : ''].filter(Boolean).join(', ');
  return `[forwarded from ${f.fromName}: ${said}]`;
}

/** A message as it was written: photos, invites and the rest as the tags they are sent with. */
function asWritten(m: TextMessage): string {
  // Nobody knows the words of one taken back in time.
  if (m.unsent && m.from === 'player' && !m.unsent.seen) return '[a message, unsent before it was read]';
  const invite = m.invite ? `[invite: ${m.invite.what} · ${m.invite.where} · ${m.invite.when}]${INVITE_ANSWER[m.invite.status]}` : '';
  const replied = m.storyReply ? `[replying to your story: ${clip(m.storyReply, 200)}]` : '';
  const quoted = m.quote ? `[re: ${m.quote.photo ? 'the photo of ' : ''}${clip(m.quote.text, 60)}]` : '';
  const said = m.voice ? `[voice: ${m.text}]` : m.text;
  const back = !m.unsent ? '' : m.from === 'player' ? '[unsent, but it had been read]' : '[unsend]';
  return [replied, quoted, m.photo ? `[photo: ${m.photo.shows}]` : '', forwardedLine(m), said, invite, back].filter(Boolean).join(' ');
}

/** Without anything sexual, for a chat with someone under 18 in it. */
export function withoutSexual(thread: TextMessage[]): TextMessage[] {
  return thread.filter((m) => !m.photo?.explicit
    && ![m.text, m.photo?.shows, m.storyReply, m.quote?.text, m.forwarded?.text, m.forwarded?.shows].some((t) => t && unfitForMinor(t)));
}

/** The whole chat, or its newest part when there is no room for it all: what is read live, and what came before. */
export function splitChat(thread: TextMessage[], room = CHAT_ROOM): { before: TextMessage[]; live: TextMessage[] } {
  let from = thread.length;
  let left = room;
  while (from > 0) {
    left -= asWritten(thread[from - 1]).length + 20;
    if (left < 0 && from < thread.length) break;
    from--;
  }
  const read = thread.slice(from);
  return { before: read.slice(0, -LIVE), live: read.slice(-LIVE) };
}

/** That they did not answer a message, for whoever writes the next one. */
function unansweredNote({ quiet }: TextMessage, who: string): string {
  if (!quiet) return '';
  if (!quiet.seen) return `${who} did not see this then${quiet.why ? `: ${quiet.why}` : ''}`;
  return `${who} read this and ${quiet.until ? 'did not answer yet' : 'left it at that'}${quiet.why ? `: ${quiet.why}` : ''}`;
}

/** Who wrote what, under the day and time they did. */
export function chatRecord(world: World, messages: TextMessage[], today: number, nameOf: (m: TextMessage) => string): string {
  return messages.flatMap((m, i) => {
    const when = timeAbove(world, m, messages[i - 1], today, timeOfDay);
    const got = [m.reaction, ...(m.reactions ?? []).map((r) => r.emoji)].flatMap((r) => (r ? [reactionFace(r)] : []));
    const after = got.length ? ` (got a reaction: ${got.join(' ')})` : m.quiet ? ' (not answered then)' : '';
    return [...(when ? [`${when}:`] : []), `${nameOf(m)}: ${asWritten(m)}${after}`];
  }).join('\n');
}

/** What was said lately in the groups someone shares with the player, by group. */
export function groupsLately(
  world: World, messages: TextMessage[], today: number, characters: Character[], person: Character, them: string, clean: boolean
): string[] {
  const nameOf = (m: TextMessage) => (m.from === 'player' ? them : characters.find((c) => c.id === m.senderId)?.name.trim() || 'Someone');
  return (world.chatGroups ?? [])
    .filter((g) => g.memberIds.includes(person.id))
    .map((g) => ({ g, said: messages.filter((m) => m.characterId === g.id).sort((a, b) => a.createdAt - b.createdAt).slice(-GROUP_LATELY) }))
    .filter(({ said }) => said.length)
    .sort((a, b) => b.said.at(-1)!.createdAt - a.said.at(-1)!.createdAt)
    .slice(0, GROUPS_READ)
    .flatMap(({ g, said }) => {
      const read = clean ? withoutSexual(said) : said;
      return read.length ? [`## Lately in the group chat "${g.name}"\n${chatRecord(world, read, today, nameOf)}`] : [];
    });
}

/** How much of each chat the story's writer reads word for word. */
const STORY_READS = 6;

/**
 * The chats the player had today and yesterday, or since somebody last saw them, as the story's
 * writer reads them: what each came to, and the end of it word for word. The latest three.
 */
export function chatsLately(
  { world, characters, episode, texts: all = [], turns = [] }: { world: World; characters: Character[]; episode: Episode; texts?: TextMessage[]; turns?: Array<{ id: string }> }
): string[] {
  // What was sent on a page of this chapter is read there.
  const told = new Set(turns.map((t) => t.id));
  const texts = all.filter((m) => !m.fromTurn || !told.has(m.fromTurn));
  const nameOf = (id?: string) => characters.find((c) => c.id === id)?.name.trim() || 'Someone';
  const player = characters.find((c) => c.isPlayer)?.name.trim() || 'The player';
  const { day } = storyNow(episode, worldCalendar(world));
  /** A chat can be adult where the story is not. */
  const fit = (m: TextMessage): TextMessage => (world.ai.mature || !(m.photo?.explicit || textLooksSexual(m.text))
    ? { ...m, text: clip(m.text, 160) } : { ...m, text: '(something private)', photo: undefined });
  const read = (id: string, title: string, cameTo?: NpcMemory) => {
    const said = texts.filter((m) => m.characterId === id).slice(-STORY_READS);
    if (!said.length && !cameTo) return [];
    return [{
      at: Math.max(cameTo?.createdAt ?? 0, said.at(-1)?.createdAt ?? 0),
      text: [`- ${title}:${cameTo ? ` ${clip(cameTo.text, 240)}` : ''}`, chatRecord(world, said.map(fit), day, (m) => (m.from === 'player' ? player : nameOf(m.senderId ?? id)))]
        .filter(Boolean).join('\n')
    }];
  };
  return [
    ...characters.filter((c) => !c.isPlayer && c.name.trim()).flatMap((c) => {
      const list = [...(c.memories ?? [])].sort((a, b) => a.createdAt - b.createdAt);
      const newest = list.at(-1);
      return read(c.id, c.name.trim(), newest?.via === 'text' ? newest : list.filter((m) => m.via === 'text' && m.episodeId === episode.id).pop());
    }),
    ...(world.chatGroups ?? []).flatMap((g) => read(g.id, `The group "${g.name}" (${g.memberIds.map(nameOf).join(', ')})`))
  ].sort((a, b) => b.at - a.at).slice(0, 3).map((r) => r.text);
}

/** What the player has written since anyone last answered, and not taken back. */
export function unanswered(thread: TextMessage[]): TextMessage[] {
  let from = thread.length;
  while (from > 0 && thread[from - 1].from === 'player') from--;
  return thread.slice(from).filter((m) => !m.unsent);
}

/** Collects a chat as the model takes it: runs from one side are one turn, and notes come from the player's side. */
export function chatTurns(gap = '\n\n') {
  const turns: ChatMessage[] = [];
  const add = (role: 'user' | 'assistant', content: string) => {
    const last = turns[turns.length - 1];
    if (last?.role === role) last.content += `${gap}${content}`;
    else turns.push({ role, content });
  };
  return { turns, add, note: (text: string) => add('user', `(${text})`) };
}

/**
 * The live part of a chat, with the day and time where it had gone quiet, and a word on the
 * messages still waiting when there are several, so none of them is passed over.
 */
export function liveChat(world: World, live: TextMessage[], today: number, opts: {
  gap?: string;
  them: string;
  /** Who is to answer. Nobody in particular in a group. */
  who?: string;
  say: (m: TextMessage, written: string) => string;
  /** Someone in a group, by id, for what they reacted with. */
  nameOf?: (id: string) => string;
}): ReturnType<typeof chatTurns> {
  const chat = chatTurns(opts.gap);
  live.forEach((m, i) => {
    const when = timeAbove(world, m, live[i - 1], today, timeOfDay);
    // The first needs no note when it is from today: that is said elsewhere.
    if (when && (i > 0 || m.storyDay !== today)) chat.note(`${when}.`);
    chat.add(m.from === 'player' ? 'user' : 'assistant', opts.say(m, asWritten(m)));
    if (m.quiet && opts.who) chat.note(`${unansweredNote(m, opts.who)}.`);
    // Theirs as they would send it, the player's as something they see.
    for (const { by, emoji } of [...(m.reactions ?? []), ...(m.reaction ? [{ by: m.from === 'player' ? 'them' : 'player', emoji: m.reaction }] : [])]) {
      if (by === 'player') chat.note(`${opts.them} reacted to ${m.photo ? 'the photo' : `"${clip(m.text, 60)}"`}: ${reactionFace(emoji)}.`);
      else chat.add('assistant', `${opts.nameOf ? `${opts.nameOf(by)}: ` : ''}[react: ${reactionFace(emoji)}]`);
    }
  });
  const waiting = unanswered(live).length;
  if (waiting > 1) {
    chat.note(`${opts.them} sent those ${waiting} since ${opts.who ?? 'anyone else'} last wrote.${opts.who ? ` ${opts.who} has read every one of them.` : ''}`);
  }
  return chat;
}

/** A prompt the model has room for: the older part of the chat gives way first. */
export function fitted<T extends { system: string; messages: ChatMessage[] }>(build: (room: number) => T, budget: number): T {
  let prompt = build(CHAT_ROOM);
  for (let room = CHAT_ROOM / 2; room > 2000 && sizeOf(prompt) > budget; room /= 2) prompt = build(room);
  return prompt;
}

const sizeOf = (p: { system: string; messages: ChatMessage[] }) =>
  p.messages.reduce((n, m) => n + (typeof m.content === 'string' ? m.content.length : 0), p.system.length);
