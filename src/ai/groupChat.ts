/**
 * Messages (beta): group chats. The player and a few people in their phone, written by one call
 * that writes several of them as "Name: message" lines. A group is never sexual, whatever the
 * switches say, and with anyone under 18 in it nothing romantic or suggestive either. Whoever is
 * in the room with the player does not write. Its messages live in `messages` under the group's
 * id, so no one-to-one thread, number or cap ever counts them.
 */
import { db, uid } from '../db';
import {
  DEFAULT_MEDIUM, FIRST_TEXTS_MAX, GROUP_MAX, GROUP_MIN, bothAdults, groupMembers, memoryDue, messageContacts, nothingToSay,
  parseGroupReply, threadWith, trackFiling
} from '../messaging';
import { addMemories } from '../npcMemory';
import { minutesPass, sentNow } from '../storyTime';
import type { Character, ChatGroup, MessagingMedium, TextMessage, World } from '../types';
import { chatRecord, fitted, liveChat, splitChat, unanswered, withoutSexual } from './chatRead';
import { streamChat, type ChatMessage } from './client';
import { promptCharBudget } from './contextBudget';
import {
  REPLY_TIMEOUT_MS, loadMessageScene, messagesOf, notePhoneUse, nowFor, peopleHere, playerError, presence, readChatFiling, rulesOf,
  safeReply, type MessageScene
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

export async function sendToGroup(world: World, groupId: string, text: string): Promise<void> {
  const body = text.trim();
  if (!body) return;
  await db.messages.add({
    id: uid(), worldId: world.id, characterId: groupId, groupId, from: 'player', text: body, createdAt: Date.now(),
    ...await sentNow(world.id), read: true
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
    `  Types: ${clip(c.textVoice, 200) || 'their own way, as someone their age and upbringing would'}`,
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
  const nameOf = (m: TextMessage) => (m.from === 'player' ? them
    : scene.characters.find((c) => c.id === m.senderId)?.name.trim().split(/\s+/)[0] ?? 'Someone');
  const bounds = scene.world.ai.contentNotes?.trim() ? `\nWorld-specific boundaries: ${scene.world.ai.contentNotes.trim()}` : '';
  const example = speakers[0]?.name.trim().split(/\s+/)[0] ?? 'Mara';
  const system = [
    `You write the group chat "${group.name}" in a long story: ${them} and ${names.join(', ')}. ` +
      `Write only messages from ${speakers.map((c) => c.name.trim()).join(', ')}. Never ${them}'s.`,
    `## How this works\n` +
      `- The medium: ${medium.note}\n` +
      `- Each message on its own line, starting with the sender's first name: "${example}: ok but who's driving". ` +
      `No narration, no *actions*, nothing from outside.\n` +
      `- It goes the way groups do: not everyone answers every time. They answer what is written here, by ${them} and by each other, ` +
      `tease, agree, pile on, drift to a side thing. Usually one to four messages; who writes follows who would.\n` +
      `- The story is there so that nothing they say is wrong; it comes up only when a message touches on it.\n` +
      `- Each stays in their own voice and their own way of typing. They do not all sound alike.\n` +
      `- What is said here is real: plans and promises count, and the story will hold them to it. It is words between people apart: ` +
      `nothing happens in the world through it.\n` +
      `- They call ${them} what they would call them. "The player" is only how these instructions say it.` +
      (away.length ? `\n- ${away.join(' and ')} ${away.length === 1 ? 'is' : 'are'} with ${them} right now and not writing here.` : ''),
    `## Content\nA group chat: nothing sexual or explicit, in any message, whatever anyone asks.` +
      `${minor ? ' Someone in it is under 18: nothing romantic or suggestive either.' : ''}${bounds}`,
    ...rulesOf(scene, members),
    whatTheyAllKnow(scene, speakers, members, them, thread.slice(-Math.max(6, unanswered(thread).length)).map((m) => m.text).join(' ')),
    before.length ? `## This chat until now, oldest first\n${chatRecord(scene.world, before, scene.today, nameOf)}` : '',
    `## Who is in it\n${members.map((c) => memberCard(ownCard(c), scene.characters)).join('\n')}`,
    `## Right now\n${nowFor(scene, members).join('\n')}`
  ].filter(Boolean).join('\n\n');

  const { turns: messages, note } = liveChat(scene.world, live, scene.today, {
    gap: '\n', them, say: (m, written) => (m.from === 'player' ? written : `${nameOf(m)}: ${written}`)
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
  onRows?: (rows: TextMessage[]) => void;
}): Promise<TextMessage[]> {
  const world = (await db.worlds.get(opts.world.id)) ?? opts.world;
  const group = world.chatGroups?.find((g) => g.id === opts.groupId);
  if (!group) throw playerError('That group is gone.');
  const scene = await loadMessageScene(world, group.memberIds);
  const members = groupMembers(group, scene.characters);
  const speakers = groupSpeakers(members, scene.here);
  if (!speakers.length) {
    if (opts.first) return [];
    throw playerError(`Everyone in ${group.name} is right here with you.`);
  }
  const player = scene.characters.find((c) => c.isPlayer);
  const minor = !members.every((c) => bothAdults(c, player));
  const thread = threadWith(await messagesOf(world.id), group.id);
  if (minor && unanswered(thread).some((m) => unfitForMinor(m.text))) {
    throw playerError('Someone in this group reads as under 18, so that message can’t be sent. Delete it to go on.');
  }
  const medium = world.messaging ?? DEFAULT_MEDIUM;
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
      onDelta: () => undefined
    });
    if (opts.first && nothingToSay(text)) return [];
    const said = parseGroupReply(text, speakers)
      .map((s) => ({ ...s, text: safeReply(s.text, speakers.find((c) => c.id === s.senderId) ?? { mustNotKnow: '' }) }))
      .filter((s) => s.text && !textLooksSexual(s.text) && (!minor || !unfitForMinor(s.text)));
    if (!said.length) continue;
    if (opts.signal?.aborted) return [];
    // Whoever walked into the room meanwhile can say it themselves.
    const here = await peopleHere(world.id);
    const kept = said.filter((s) => !here.has(s.senderId));
    if (!kept.length) return [];
    if (!opts.first) await minutesPass(world.id, 1);
    const sent = await sentNow(world.id);
    const now = Date.now();
    const rows: TextMessage[] = kept.map((s, i) => ({
      id: uid(), worldId: world.id, characterId: group.id, groupId: group.id, senderId: s.senderId, from: 'them',
      text: s.text, createdAt: now + i, ...sent, read: false
    }));
    if (opts.first) rows[0].first = { episodeId: opts.first.episodeId };
    opts.onRows?.(rows);
    await db.messages.bulkAdd(rows);
    return rows;
  }
  if (opts.first) return [];
  throw playerError(`No one in ${group.name} answered. Try again.`);
}

/**
 * The group that might start something now: someone in it is free to write, it has not written
 * first this chapter, and the player answered the last time it did. The quietest goes first.
 */
export function groupMightWrite(opts: {
  groups: ChatGroup[];
  characters: Character[];
  messages: TextMessage[];
  here: Set<string>;
  episodeId: string;
}): ChatGroup | null {
  const { groups, characters, messages, here, episodeId } = opts;
  const already = messages.filter((m) => m.first?.episodeId === episodeId && !m.first.during);
  if (already.length >= FIRST_TEXTS_MAX) return null;
  return groups
    .map((g) => ({ g, thread: threadWith(messages, g.id) }))
    .filter(({ g, thread }) => {
      if (!groupSpeakers(groupMembers(g, characters), here).length) return false;
      if (already.some((m) => m.characterId === g.id)) return false;
      const last = thread[thread.length - 1];
      if (last && last.from === 'them') return false;
      return true;
    })
    .sort((a, b) => (a.thread[a.thread.length - 1]?.createdAt ?? a.g.createdAt) - (b.thread[b.thread.length - 1]?.createdAt ?? b.g.createdAt))[0]?.g ?? null;
}

let groupFirstInFlight = false;

/** Between chapters, now and then: a group starts something. Shares the first-text cap. */
export async function maybeGroupFirst(worldId: string): Promise<boolean> {
  if (groupFirstInFlight) return false;
  groupFirstInFlight = true;
  try {
    const world = await db.worlds.get(worldId);
    if (!world?.chatGroups?.length) return false;
    const { episode, here } = await presence(world);
    if (!episode || episode.status !== 'active') return false;
    const [characters, messages] = await Promise.all([
      db.characters.where('worldId').equals(worldId).toArray(), messagesOf(worldId)
    ]);
    const group = groupMightWrite({ groups: world.chatGroups, characters, messages, here, episodeId: episode.id });
    if (!group) return false;
    const rows = await replyInGroup({ world, groupId: group.id, first: { episodeId: episode.id } });
    return rows.length > 0;
  } finally {
    groupFirstInFlight = false;
  }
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
  const newOnes = thread.filter((m) => !m.remembered);
  const nameOf = (id?: string) => scene.characters.find((c) => c.id === id)?.name.trim() ?? 'Someone';
  const transcript = newOnes.map((m) => `${m.from === 'player' ? them : nameOf(m.senderId)}: ${clip(m.text, 400)}`).join('\n');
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
  let remembered = 0;
  for (const entry of memories) {
    const name = typeof entry?.name === 'string' ? entry.name.trim().toLowerCase() : '';
    const text = typeof entry?.text === 'string' ? entry.text.trim() : '';
    const who = members.find((c) => spoke.has(c.id) && (c.name.trim().toLowerCase() === name || c.name.trim().split(/\s+/)[0].toLowerCase() === name));
    if (!who || !text || unfitForMinor(text)) continue;
    const stored = (await db.characters.get(who.id))?.memories ?? who.memories;
    const next = addMemories(stored, [{
      text, feeling: typeof entry.feeling === 'string' ? entry.feeling.trim() : '', salience: 1, via: 'text'
    }], { episodeId: episode.id, now, day: newOnes[newOnes.length - 1].storyDay, makeId: uid });
    if (next.length !== (stored?.length ?? 0)) {
      await db.characters.update(who.id, { memories: next, updatedAt: now });
      remembered++;
    }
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
}
