/**
 * Messages (beta): group chats. The player and a few people in their phone, written by one call
 * that writes several of them as "Name: message" lines. A group is never sexual, whatever the
 * switches say, and with anyone under 18 in it nothing romantic or suggestive either. Whoever is
 * in the room with the player does not write. Its messages live in `messages` under the group's
 * id, so no one-to-one thread, number or cap ever counts them.
 */
import { fileTogether, leaveMark } from '../chatMemory';
import { db, uid } from '../db';
import { groupMightWrite } from '../firstTexts';
import {
  DEFAULT_MEDIUM, GROUP_MAX, GROUP_MIN, bothAdults, groupMembers, memoryDue, messageContacts, nothingToSay, parseGroupReply, quotedIn, threadWith,
  trackFiling, wasRead
} from '../messaging';
import { REACTIONS } from '../reactions';
import { minutesPass, sentNow } from '../storyTime';
import type { Character, ChatGroup, MessagingMedium, TextMessage, TextQuote, World } from '../types';
import { chatRecord, fitted, liveChat, splitChat, unanswered, withoutSexual } from './chatRead';
import { streamChat, type ChatMessage } from './client';
import { promptCharBudget } from './contextBudget';
import {
  REPLY_TIMEOUT_MS, ensureTextVoice, letPass, loadMessageScene, meanwhile, memoryLine, messagesOf, notePhoneUse, nowFor, peopleHere, playerError, readChatFiling,
  rulesOf, safeReply, whenWriting, type MessageScene
} from './messages';
import { contextWindowFor, proseModelFor } from './models';
import { textLooksSexual, unfitForMinor } from './portrait';
import { utilityCall } from './utilityCall';
import { ownCard, whatTheyAllKnow } from './whoKnows';

const clip = (s: string | undefined, n: number) => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** A new group of people in the player's phone. Returns its id. */
export async function createGroup(world: World, name: string, memberIds: string[]): Promise<string> {
  const fresh = (await db.worlds.get(world.id)) ?? world;
  const [characters, messages] = await Promise.all([
    db.characters.where('worldId').equals(world.id).toArray(), messagesOf(world.id)
  ]);
  const phone = new Set(messageContacts(characters, messages).map((c) => c.id));
  const members = [...new Set(memberIds)].filter((id) => phone.has(id)).slice(0, GROUP_MAX);
  if (members.length < GROUP_MIN) throw playerError(`A group needs at least ${GROUP_MIN} people besides you.`);
  const names = members.map((id) => characters.find((c) => c.id === id)?.name.trim().split(/\s+/)[0] ?? '');
  const group: ChatGroup = { id: uid(), name: clip(name, 40) || names.join(', '), memberIds: members, createdAt: Date.now() };
  await db.worlds.update(world.id, { chatGroups: [...(fresh.chatGroups ?? []), group], updatedAt: Date.now() });
  return group.id;
}

/** Leave a group: it and its messages go. What the story already filed from it stays. */
export async function deleteGroup(world: World, groupId: string): Promise<void> {
  const fresh = (await db.worlds.get(world.id)) ?? world;
  const ids = (await messagesOf(world.id)).filter((m) => m.characterId === groupId).map((m) => m.id);
  await db.messages.bulkDelete(ids);
  await db.worlds.update(world.id, { chatGroups: (fresh.chatGroups ?? []).filter((g) => g.id !== groupId), updatedAt: Date.now() });
}

export async function sendToGroup(world: World, groupId: string, text: string, quote?: TextQuote): Promise<void> {
  const body = text.trim();
  if (!body) return;
  await db.messages.add({
    id: uid(), worldId: world.id, characterId: groupId, groupId, from: 'player', text: body, createdAt: Date.now(),
    ...await sentNow(world.id), read: true, ...(quote ? { quote } : {})
  });
  await notePhoneUse(world, groupId);
}

/** Who in a group could write right now: members not in the room with the player. */
export function groupSpeakers(members: Character[], here: Set<string>): Character[] {
  return members.filter((c) => !here.has(c.id));
}

/** One member, short: who they are, how they talk and type, and how they stand with the others. */
function memberCard(c: Character, everyone: Character[]): string {
  const ties = c.relationships
    .map((r) => {
      const other = everyone.find((o) => o.id === r.targetId);
      return other ? `${other.name.trim()}: ${[r.kind, clip(r.note, 80)].filter(Boolean).join(', ')}` : '';
    })
    .filter(Boolean);
  return [
    `- ${c.name.trim()}${c.age?.trim() ? `, ${c.age.trim()}` : ''}${c.role?.trim() ? ` — ${clip(c.role, 60)}` : ''}: ${clip(c.summary, 220)}`,
    c.speechStyle?.trim() ? `  Talks: ${clip(c.speechStyle, 140)}` : '',
    `  Types: ${clip(c.textVoice, 300) || 'their own way, as someone their age and upbringing would'}`,
    c.state?.location?.trim() ? `  Where they are: ${clip(c.state.location, 100)}` : '',
    ties.length ? `  To the others: ${ties.join('; ')}` : ''
  ].filter(Boolean).join('\n');
}

/** The prompt for a group's next messages, or (`first`) for someone starting something. Pure. */
export function buildGroupPrompt(
  scene: MessageScene,
  group: ChatGroup,
  members: Character[],
  speakers: Character[],
  chat: TextMessage[],
  medium: MessagingMedium,
  opts: { first?: boolean; room?: number } = {}
): { system: string; messages: ChatMessage[] } {
  const player = scene.characters.find((c) => c.isPlayer);
  const them = player?.name.trim() || 'the player';
  const names = members.map((c) => c.name.trim());
  const away = members.filter((c) => !speakers.includes(c)).map((c) => c.name.trim());
  const minor = !members.every((c) => bothAdults(c, player));
  const thread = minor ? withoutSexual(chat) : chat;
  const { before, live } = splitChat(thread, opts.room);
  const firstName = (id?: string) => scene.characters.find((c) => c.id === id)?.name.trim().split(/\s+/)[0] ?? 'Someone';
  const nameOf = (m: TextMessage) => (m.from === 'player' ? them : firstName(m.senderId));
  const bounds = scene.world.ai.contentNotes?.trim() ? `\nWorld-specific boundaries: ${scene.world.ai.contentNotes.trim()}` : '';
  const example = speakers[0]?.name.trim().split(/\s+/)[0] ?? 'Mara';
  const lately = thread.filter(wasRead).slice(-Math.max(6, unanswered(thread).length)).map((m) => m.text).join(' ');
  const system = [
    `You write the group chat "${group.name}" in a long story: ${them} and ${names.join(', ')}. ` +
      `Write only messages from ${speakers.map((c) => c.name.trim()).join(', ')}. Never ${them}'s.`,
    `## How this works\n` +
      `- The medium: ${medium.note}\n` +
      `- Each message on its own line, starting with the sender's first name: "${example}: ok but who's driving". ` +
      `No narration, no *actions*, nothing from outside.\n` +
      `- They answer what is written here, by ${them} and by each other, the way groups do: whoever has something to say says it, often only one of them. ` +
      `Most texts are a few plain words, and nobody is performing.\n` +
      `- Each writes out of the middle of their own life: their day, and what has just happened to them. What only some of them know, ` +
      `those keep to themselves unless they would tell the whole group.\n` +
      `- Each types their own way. They do not all sound alike.\n` +
      (medium.style === 'phone'
        ? `- A reaction can be all someone sends, to the message just before it: "${example}: [react: ${minor ? REACTIONS.join(' or ') : 'one emoji, any'}]". ` +
          `To show which message one answers, begin it with [re: the first words of it].\n`
        : '') +
      `- What is said here is real: plans and promises count, and the story will hold them to it. It is words between people apart: ` +
      `nothing happens in the world through it.\n` +
      `- They call ${them} what they would call them. "The player" is only how these instructions say it.` +
      (away.length ? `\n- ${away.join(' and ')} ${away.length === 1 ? 'is' : 'are'} with ${them} right now and not writing here.` : ''),
    `## Content\nA group chat: nothing sexual or explicit, in any message, whatever anyone asks.` +
      `${minor ? ' Someone in it is under 18: nothing romantic or suggestive either.' : ''}${bounds}`,
    ...rulesOf(scene, members),
    whatTheyAllKnow(scene, speakers, members, them, lately),
    before.length ? `## This chat until now, oldest first\n${chatRecord(scene.world, before, scene.today, nameOf)}` : '',
    `## Who is in it\n${members.map((c) => memberCard(ownCard(c), scene.characters)).join('\n')}`,
    `## Right now\n${nowFor(scene, members, lately).join('\n')}`
  ].filter(Boolean).join('\n\n');

  const { turns: messages, note } = liveChat(scene.world, live, scene.today, {
    gap: '\n', them, nameOf: firstName, say: (m, written) => (m.from === 'player' ? written : `${nameOf(m)}: ${written}`)
  });
  if (opts.first) {
    note(
      `${them} has not written. Someone may start something in the group, out of their own life: a plan, a thing that happened, ` +
      `a joke, a question for everyone. Short. If nobody would, answer only [nothing].`);
  }
  if (messages[messages.length - 1]?.role !== 'user') note(`${them} waits for a reply.`);
  if (messages[0].role === 'assistant') messages.unshift({ role: 'user', content: `(${them} opens the chat.)` });
  return { system, messages };
}

/**
 * The group's answer to the chat as it stands, stored as messages from whoever wrote. With
 * `first`, someone starting something unasked; nothing is stored when nobody would.
 */
export async function replyInGroup(opts: {
  world: World;
  groupId: string;
  first?: { episodeId: string };
  signal?: AbortSignal;
  onWriting?: () => void;
  onRows?: (rows: TextMessage[]) => void;
}): Promise<TextMessage[]> {
  const world = (await db.worlds.get(opts.world.id)) ?? opts.world;
  const group = world.chatGroups?.find((g) => g.id === opts.groupId);
  if (!group) throw playerError('That group is gone.');
  const scene = await loadMessageScene(world, group.memberIds);
  const found = groupMembers(group, scene.characters);
  const writing = groupSpeakers(found, scene.here);
  if (!writing.length) {
    if (opts.first) return [];
    throw playerError(`Everyone in ${group.name} is right here with you.`);
  }
  const player = scene.characters.find((c) => c.isPlayer);
  const minor = !found.every((c) => bothAdults(c, player));
  const thread = threadWith(await messagesOf(world.id), group.id);
  if (minor && unanswered(thread).some((m) => unfitForMinor(m.text))) {
    throw playerError('Someone in this group reads as under 18, so that message can’t be sent. Delete it to go on.');
  }
  const medium = world.messaging ?? DEFAULT_MEDIUM;
  const members = await Promise.all(found.map((c) => (writing.includes(c) ? ensureTextVoice(world, c, medium) : c)));
  const speakers = groupSpeakers(members, scene.here);
  const { provider, model } = proseModelFor(world);
  const maxTokens = 700;
  const { system, messages } = fitted(
    (room) => buildGroupPrompt(scene, group, members, speakers, thread, medium, { first: !!opts.first, room }),
    promptCharBudget(model, maxTokens, { windowTokens: contextWindowFor() })
  );
  for (let attempt = 0; attempt < 2; attempt++) {
    const { text } = await streamChat({
      provider, model, system, messages,
      maxTokens,
      temperature: 0.95,
      signal: opts.signal ?? AbortSignal.timeout(REPLY_TIMEOUT_MS),
      job: 'prose',
      aside: true,
      onDelta: whenWriting(opts.onWriting)
    });
    if (opts.first && nothingToSay(text)) return [];
    const said = parseGroupReply(text, speakers, minor)
      .map((s) => ({ ...s, text: safeReply(s.text, speakers.find((c) => c.id === s.senderId) ?? { mustNotKnow: '' }) }))
      .filter((s) => (s.text ? !textLooksSexual(s.text) && (!minor || !unfitForMinor(s.text)) : s.react && !opts.first));
    if (!said.length) continue;
    if (opts.signal?.aborted) return [];
    // Whoever walked into the room meanwhile can say it themselves.
    const here = await peopleHere(world.id);
    const kept = said.filter((s) => !here.has(s.senderId));
    if (!kept.length || !(await db.worlds.get(world.id))?.chatGroups?.some((g) => g.id === group.id)) return [];
    if (!opts.first) await minutesPass(world.id, 1);
    const sent = await sentNow(world.id);
    if (opts.signal?.aborted) return [];
    const phone = medium.style === 'phone';
    const rows: TextMessage[] = [];
    /** What the next reaction is to: whatever was said just before it. */
    let last = opts.first ? undefined : thread.filter((m) => !m.unsent).at(-1);
    let reacted = false;
    for (const s of kept) {
      if (s.react && phone && last && last.senderId !== s.senderId) {
        const reactions = [...(last.reactions ?? []).filter((r) => r.by !== s.senderId), { by: s.senderId, emoji: s.react }];
        last.reactions = reactions;
        reacted = true;
        if (!rows.includes(last)) await db.messages.update(last.id, { reactions });
      }
      if (!s.text) continue;
      const quote = phone && s.re ? quotedIn([...thread, ...rows], s.re) : undefined;
      last = {
        id: uid(), worldId: world.id, characterId: group.id, groupId: group.id, senderId: s.senderId, from: 'them',
        text: s.text, createdAt: Date.now() + rows.length, ...sent, read: false,
        ...(quote ? { quote } : {}), ...(phone && s.unsent ? { unsent: { seen: false } } : {})
      };
      rows.push(last);
    }
    if (!rows.length && !reacted) continue;
    if (opts.first) rows[0].first = { episodeId: opts.first.episodeId };
    opts.onRows?.(rows);
    if (rows.length) await db.messages.bulkAdd(rows);
    return rows;
  }
  if (opts.first) return [];
  throw playerError(`No one in ${group.name} answered. Try again.`);
}

/** A group starts something, if the moment for it has come. As maybeTextFirst does for one person. */
export async function maybeGroupFirst(
  worldId: string, opts: { busy?: Iterable<string>; onRows?: (rows: TextMessage[]) => void } = {}
): Promise<boolean> {
  const story = await meanwhile(worldId, opts.busy);
  const group = story && groupMightWrite({ ...story, groups: story.world.chatGroups ?? [] });
  if (!group) return false;
  const rows = await replyInGroup({ world: story.world, groupId: group.id, first: { episodeId: story.episode.id }, onRows: opts.onRows });
  if (!rows.length) await letPass(worldId, group.id);
  return rows.length > 0;
}

/** The filing prompt for a group: one memory for each who wrote, and facts and a thread as for a chat. */
export function groupFilingPrompt(group: ChatGroup, names: string[], them: string, medium: MessagingMedium): string {
  return [
    `Read a group chat ("${group.name}", ${medium.name.toLowerCase()}) between ${them} and ${names.join(', ')}, people in a long story, and say what the story keeps from it.`,
    `- memories: for each person who wrote in it, their memory of it, one sentence, past tense, from their side: {"name":"","text":"","feeling":""}.`,
    `- facts: up to 2 things now true that the story must respect: a plan with its time and place, a promise, something someone told the others. ` +
      'Use their names. Only what they clearly said or agreed. Small talk files nothing: an empty list is usual.',
    '- threads: at most 1 thing still to happen because of it: a plan or a promise not yet kept.',
    'Nothing that did not happen in the chat.',
    '{"memories":[],"facts":[],"threads":[]}'
  ].join('\n');
}

/** File a group chat into the story once enough has been said, as fileChat does for one person. */
export function fileGroupChat(world: World, groupId: string): Promise<boolean> {
  return trackFiling(world.id, fileGroupChatNow(world, groupId));
}

async function fileGroupChatNow(world: World, groupId: string): Promise<boolean> {
  const fresh = (await db.worlds.get(world.id)) ?? world;
  const group = fresh.chatGroups?.find((g) => g.id === groupId);
  if (!group) return false;
  const thread = threadWith(await messagesOf(world.id), groupId);
  if (!memoryDue(thread)) return false;
  const scene = await loadMessageScene(fresh);
  if (!scene.episode || !scene.season) return false;
  const player = scene.characters.find((c) => c.isPlayer);
  const them = player?.name.trim() || 'the player';
  const newOnes = thread.filter((m) => !m.remembered && wasRead(m));
  const nameOf = (id?: string) => scene.characters.find((c) => c.id === id)?.name.trim() ?? 'Someone';
  const transcript = newOnes.map((m) => `${m.from === 'player' ? them : nameOf(m.senderId)}: ${clip(memoryLine(m), 400)}`).join('\n');
  const members = groupMembers(group, scene.characters);
  const raw = await utilityCall<Record<string, unknown>>({
    world: fresh,
    system: groupFilingPrompt(group, members.map((c) => c.name.trim()), them, fresh.messaging ?? DEFAULT_MEDIUM),
    user: transcript,
    maxTokens: 700,
    timeoutMs: 45_000,
    job: 'wrap'
  });
  const { season, episode } = scene;
  const knownBy = members.map((c) => c.id);
  const [facts, threads] = await Promise.all([
    db.continuity.where('seasonId').equals(season.id).toArray(),
    db.threads.where('seasonId').equals(season.id).filter((t) => t.status === 'open').toArray()
  ]);
  const filed = readChatFiling(raw, { facts: facts.map((f) => f.text), threads: threads.map((t) => t.text) });
  const now = Date.now();
  const fromChat = newOnes.map((m) => m.id);
  const spoke = new Set(newOnes.map((m) => m.senderId).filter(Boolean));
  const memories = Array.isArray(raw.memories) ? raw.memories as Record<string, unknown>[] : [];
  return fileTogether(fromChat, async () => {
    let remembered = 0;
    for (const entry of memories) {
      const name = typeof entry?.name === 'string' ? entry.name.trim().toLowerCase() : '';
      const text = typeof entry?.text === 'string' ? entry.text.trim() : '';
      const who = members.find((c) => spoke.has(c.id) && (c.name.trim().toLowerCase() === name || c.name.trim().split(/\s+/)[0].toLowerCase() === name));
      if (!who || !text || unfitForMinor(text)) continue;
      await leaveMark(world, who.id, episode.id, {
        text, feeling: typeof entry.feeling === 'string' ? entry.feeling.trim() : '', from: fromChat, day: newOnes[newOnes.length - 1].storyDay,
        salience: filed.facts.length || filed.threads.length ? 2 : 1
      });
      remembered++;
    }
    if (filed.facts.length) {
      await db.continuity.bulkAdd(filed.facts.map((text, i) => ({
        id: uid(), worldId: world.id, seasonId: season.id, episodeId: episode.id, text, source: 'auto' as const, fromChat,
        knownBy, createdAt: now + i
      })));
    }
    if (filed.threads.length) {
      await db.threads.bulkAdd(filed.threads.map((text) => ({
        id: uid(), worldId: world.id, seasonId: season.id, text, openedLabel: `by text · S${season.number} · E${episode.number}`,
        status: 'open' as const, source: 'auto' as const, fromChat, knownBy, createdAt: now
      })));
    }
    for (const m of newOnes) await db.messages.update(m.id, { remembered: true });
    const shown = [...filed.facts, ...filed.threads];
    if (shown.length) await db.messages.update(newOnes[newOnes.length - 1].id, { filed: shown });
    return remembered > 0 || shown.length > 0;
  });
}
