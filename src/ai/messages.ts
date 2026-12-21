/**
 * Messages (beta): the player writes to a character on the side of the story, and they answer
 * in their own voice, knowing the story so far and the world's rules.
 *
 * A chat never becomes part of the story. No turns, facts, threads, plot or scores come from
 * it. When a chat has gone on a little, the character keeps one small memory of it, and that
 * memory is the only way the story learns the chat happened.
 */
import { db, uid } from '../db';
import { DEFAULT_MEDIUM, STYLE_NOTES, memoryDue, normalizeMedium, replyBubbles, threadWith } from '../messaging';
import { addMemories } from '../npcMemory';
import type {
  CalendarEvent, Character, ContinuityFact, Episode, MessagingMedium, OpenThread, Season, TextMessage, Turn, World
} from '../types';
import { isGeneratedShapeTag, worldCalendar } from '../worldOps';
import { streamChat, type ChatMessage } from './client';
import { sceneVoiceFromCharacter } from './engine';
import { dropLeakingSentences, speakLeaksMustNotKnow } from './knowledgeWall';
import { proseModelFor } from './models';
import {
  contentSection, episodeSceneDay, sceneSpeakerCard, seasonBibleSection, selectFactsPinnedFirst, whenSection, worldSection, youngNames
} from './prompts';
import { utilityCall } from './utilityCall';
import { sectionBody } from './worldBible';

const THREAD_TURNS = 30;
const SCENE_TAIL = 8;
const FACT_CAP = 16;
const THREAD_CAP = 8;
const REPLY_TIMEOUT_MS = 90_000;

const clip = (text: string, max: number) => {
  const t = (text ?? '').trim();
  return t.length <= max ? t : `${t.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
};

/** Everything a reply reads, loaded once. */
export interface MessageScene {
  world: World;
  season: Season | null;
  /** Earlier seasons, oldest first. */
  pastSeasons: Season[];
  /** This season's chapters, oldest first. */
  chapters: Episode[];
  episode: Episode | null;
  characters: Character[];
  continuity: ContinuityFact[];
  threads: OpenThread[];
  calendarEvents: CalendarEvent[];
  /** The latest lines of the chapter in play, oldest first. */
  sceneTail: Turn[];
}

export async function loadMessageScene(world: World): Promise<MessageScene> {
  const [seasons, characters] = await Promise.all([
    db.seasons.where('worldId').equals(world.id).toArray(),
    db.characters.where('worldId').equals(world.id).toArray()
  ]);
  const season = seasons.find((s) => s.id === world.activeSeasonId) ?? null;
  const pastSeasons = seasons.filter((s) => season && s.id !== season.id && s.number < season.number)
    .sort((a, b) => a.number - b.number);
  if (!season) {
    return { world, season, pastSeasons, chapters: [], episode: null, characters, continuity: [], threads: [], calendarEvents: [], sceneTail: [] };
  }
  const [chapters, continuity, threads, calendarEvents] = await Promise.all([
    db.episodes.where('seasonId').equals(season.id).sortBy('number'),
    db.continuity.where('seasonId').equals(season.id).toArray(),
    db.threads.where('seasonId').equals(season.id).filter((t) => t.status === 'open').toArray(),
    db.calendarEvents.where('seasonId').equals(season.id).toArray()
  ]);
  const episode = chapters.find((e) => e.status === 'active') ?? chapters[chapters.length - 1] ?? null;
  const sceneTail = episode
    ? (await db.turns.where('episodeId').equals(episode.id).sortBy('createdAt')).slice(-SCENE_TAIL)
    : [];
  return { world, season, pastSeasons, chapters, episode, characters, continuity, threads, calendarEvents, sceneTail };
}

function tailLine(t: Turn, scene: MessageScene): string {
  if (t.role === 'user') {
    const player = scene.characters.find((c) => c.isPlayer);
    return `[${player?.name.trim() || 'The player'}]: ${clip(t.text, 500)}`;
  }
  if (t.role === 'character') {
    const name = t.guestId
      ? (scene.episode?.guests ?? []).find((g) => g.id === t.guestId)?.name
      : scene.characters.find((c) => c.id === t.characterId)?.name;
    return `[${name?.trim() || 'Someone'}]: ${clip(t.text, 500)}`;
  }
  return `[narration]: ${clip(t.text, 700)}`;
}

/** The story so far, oldest first: earlier seasons, then this season's chapters, then where things stand. */
function storySoFar(scene: MessageScene): string[] {
  const out: string[] = [];
  const earlier = scene.pastSeasons
    .map((s) => (s.bible?.recap?.trim() ? `Season ${s.number}: ${clip(s.bible.recap, 1200)}` : ''))
    .filter(Boolean);
  if (earlier.length) out.push(`## Earlier seasons\n${earlier.join('\n\n')}`);
  if (scene.season) {
    const before = seasonBibleSection(scene.season);
    if (before) out.push(before);
    const wrapped = scene.chapters.filter((e) => e.wrap?.recap?.trim());
    const chapters = wrapped.map((e, i) => {
      const recent = i >= wrapped.length - 3;
      const title = e.title?.trim() ? ` (${e.title.trim()})` : '';
      return `Chapter ${e.number}${title}: ${clip(e.wrap!.recap, recent ? 900 : 320)}`;
    });
    if (chapters.length) out.push(`## This season's chapters\n${chapters.join('\n\n')}`);
  }
  const facts = selectFactsPinnedFirst(scene.continuity, [], FACT_CAP).map((f) => `- ${clip(f.text, 220)}`);
  if (facts.length) out.push(`## Established facts\n${facts.join('\n')}`);
  const threads = scene.threads.slice(-THREAD_CAP).map((t) => `- ${clip(t.text, 200)}`);
  if (threads.length) out.push(`## Still unresolved (background; a chat does not settle these)\n${threads.join('\n')}`);
  if (scene.sceneTail.length) {
    out.push(`## The latest scene, as it last stood\n${scene.sceneTail.map((t) => tailLine(t, scene)).join('\n')}`);
  }
  return out;
}

function rulesOf(world: World, people: Character[]): string[] {
  const out: string[] = [contentSection(world.ai, youngNames(people))];
  const custom = world.ai.customInstructions?.trim();
  if (custom && !isGeneratedShapeTag(custom)) out.push(`## Author's instructions (follow verbatim)\n${custom}`);
  const rules = (world.ai.narratorRules ?? []).map((r) => r.trim()).filter(Boolean);
  if (rules.length) out.push(`## Rules of this world (they always hold)\n${rules.map((r) => `- ${r}`).join('\n')}`);
  const block = worldSection(world, 3200);
  if (block) out.push(block);
  return out;
}

/** The prompt for one reply. Pure, so it can be checked without a model. */
export function buildMessagePrompt(
  scene: MessageScene,
  person: Character,
  thread: TextMessage[],
  medium: MessagingMedium
): { system: string; messages: ChatMessage[] } {
  const player = scene.characters.find((c) => c.isPlayer);
  const playerName = player?.name.trim() || '';
  const name = person.name.trim();
  const them = playerName || 'the player';
  const recall = thread.slice(-6).map((m) => m.text).join(' ');
  const card = sceneSpeakerCard(sceneVoiceFromCharacter(person, player ? [person, player] : [person], recall, scene.characters), undefined, { forPerson: true });
  const together = !!scene.episode && scene.episode.status === 'active' && scene.episode.castIds.includes(person.id)
    && (!player || scene.episode.castIds.includes(player.id));
  const now = [
    scene.episode && scene.season ? whenSection({ world: scene.world, episode: scene.episode, calendarEvents: scene.calendarEvents }) : '',
    person.state?.location?.trim() ? `Where ${name} is: ${clip(person.state.location, 160)}` : '',
    person.state?.emotion?.trim() ? `How ${name} feels: ${clip(person.state.emotion, 120)}` : '',
    together ? `${name} is in the same scene as ${them} right now, so this is a quiet message across the room.` : ''
  ].filter(Boolean);

  const system = [
    `You write the ${medium.name.toLowerCase()} that ${name}, a person in a long story, sends to ${them}. ` +
      `Write only what ${name} sends. Never write ${them}'s side.`,
    `## How this works\n` +
      `- The medium: ${medium.note}\n` +
      `- ${medium.style === 'letter' ? 'Write one letter.' : 'Separate messages with a blank line: usually one to three short ones.'} ` +
      `No narration, no name tag, no description from outside. Their own words, as they would send them.\n` +
      `- Stay exactly in ${name}'s voice: their words, rhythm, humour, temper and what they care about.\n` +
      `- This is a side conversation. It does not move the story: no new events, nobody arrives, nothing is decided ` +
      `that the story would have to follow, no promises of what happens next. Talk, tease, comfort, gossip, remember, ` +
      `argue, flirt, plan only in general terms.\n` +
      `- ${name} knows what they lived through or would plausibly have heard. The story below is for you, the writer: ` +
      `${name} does not know what happened where they were not, unless word would have reached them.\n` +
      `- They call ${them} what they would call them${playerName ? ` (${playerName}, or a name of their own for them)` : ''}. ` +
      `"The player" is only how these instructions say it.`,
    ...rulesOf(scene.world, scene.characters),
    ...storySoFar(scene),
    `## ${name}\n${card}`,
    now.length ? `## Right now\n${now.join('\n')}` : ''
  ].filter(Boolean).join('\n\n');

  // Their messages, then the player's, merged into turns the model reads as a chat.
  const messages: ChatMessage[] = [];
  for (const m of thread.slice(-THREAD_TURNS)) {
    const role = m.from === 'player' ? 'user' : 'assistant';
    const last = messages[messages.length - 1];
    if (last && last.role === role) last.content += `\n\n${m.text}`;
    else messages.push({ role, content: m.text });
  }
  if (messages[0]?.role === 'assistant') messages.unshift({ role: 'user', content: `(${them} opens the chat.)` });
  if (messages[messages.length - 1]?.role !== 'user') messages.push({ role: 'user', content: `(${them} waits for a reply.)` });
  return { system, messages };
}

/** The world's medium. Asked of the model once, then kept on the world; a phone when unsure. */
export async function ensureMedium(world: World, signal?: AbortSignal): Promise<MessagingMedium> {
  if (world.messaging) return world.messaging;
  let medium = DEFAULT_MEDIUM;
  try {
    const setting = sectionBody(world.bible, 'setting') || world.line || '';
    const raw = await utilityCall<Record<string, unknown>>({
      world,
      system:
        'You decide how people in a story world send each other private messages. A modern or near-future world uses phones. ' +
        'An older or other world uses what it has: letters, telegrams, a magical link, a comm. ' +
        `style is one of: phone, letter, telegram, stone (any magical link), terminal (sci-fi comm). ` +
        'name is what the player sees as the app or object ("Messages", "Letters", "Sending stone"). verb is how you say it ("text", "write to"). ' +
        'note is one sentence on how a message in it reads.\n{"name":"","verb":"","style":"","note":""}',
      user: `World: ${world.title}\n${clip(world.line, 300)}\n\n${clip(setting, 1500)}`,
      maxTokens: 300,
      signal,
      timeoutMs: 45_000,
      job: 'wrap'
    });
    medium = normalizeMedium(raw);
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
  }
  await db.worlds.update(world.id, { messaging: medium, updatedAt: Date.now() });
  return medium;
}

/** Rename the medium, or change its look. */
export async function setMedium(world: World, patch: Partial<MessagingMedium>): Promise<void> {
  const cur = world.messaging ?? DEFAULT_MEDIUM;
  const style = patch.style ?? cur.style;
  const next: MessagingMedium = {
    ...cur,
    ...patch,
    name: (patch.name ?? cur.name).trim() || cur.name,
    note: patch.style && patch.style !== cur.style ? STYLE_NOTES[style] : (patch.note ?? cur.note)
  };
  await db.worlds.update(world.id, { messaging: next, updatedAt: Date.now() });
}

export async function messagesOf(worldId: string): Promise<TextMessage[]> {
  return db.messages.where('worldId').equals(worldId).sortBy('createdAt');
}

export async function sendMessage(world: World, characterId: string, text: string): Promise<void> {
  const body = text.trim();
  if (!body) return;
  await db.messages.add({
    id: uid(), worldId: world.id, characterId, from: 'player', text: body, createdAt: Date.now(),
    storyDay: await storyDayNow(world), read: true
  });
}

async function storyDayNow(world: World): Promise<number | undefined> {
  const season = world.activeSeasonId ? await db.seasons.get(world.activeSeasonId) : undefined;
  if (!season) return undefined;
  const episodes = await db.episodes.where('seasonId').equals(season.id).toArray();
  const ep = episodes.find((e) => e.status === 'active');
  return ep ? episodeSceneDay(ep, worldCalendar(world)) : worldCalendar(world).currentDay;
}

/**
 * Keep only what they may say: a sentence that gives away what they must not know goes, and
 * the rest of the message stays. Messages are unquoted, so this works paragraph by paragraph.
 */
export function safeReply(text: string, person: Pick<Character, 'mustNotKnow'>): string {
  const wall = person.mustNotKnow?.trim();
  if (!wall) return text.trim();
  return text
    .split(/(\n\s*\n)/)
    .map((part) => (/^\n\s*\n$/.test(part) || !speakLeaksMustNotKnow(part, wall) ? part : dropLeakingSentences(part, wall)))
    .join('')
    .replace(/(\n\s*\n){2,}/g, '\n\n')
    .trim();
}

/**
 * Their answer to the thread as it stands. Streams the text as it comes, then stores it as
 * one or more messages. Asked twice at most when the first answer gives a secret away.
 */
export async function replyAsMessage(opts: {
  world: World;
  characterId: string;
  signal?: AbortSignal;
  onText?: (text: string) => void;
}): Promise<TextMessage[]> {
  const { world, characterId, signal } = opts;
  const medium = world.messaging ?? DEFAULT_MEDIUM;
  const scene = await loadMessageScene(world);
  const person = scene.characters.find((c) => c.id === characterId);
  if (!person) throw new Error('They are no longer in this world.');
  const thread = threadWith(await messagesOf(world.id), characterId);
  const { system, messages } = buildMessagePrompt(scene, person, thread, medium);
  const { provider, model } = proseModelFor(world);
  let safe = '';
  for (let attempt = 0; attempt < 2 && !safe; attempt++) {
    let shown = '';
    opts.onText?.('');
    const { text } = await streamChat({
      provider, model, system, messages,
      maxTokens: medium.style === 'letter' ? 1200 : 500,
      temperature: 0.9,
      signal: signal ?? AbortSignal.timeout(REPLY_TIMEOUT_MS),
      job: 'prose',
      onDelta: (piece) => { shown += piece; opts.onText?.(shown); }
    });
    safe = safeReply(text, person);
  }
  const bubbles = replyBubbles(safe || '…', medium.style, person.name);
  const day = await storyDayNow(world);
  const now = Date.now();
  const rows: TextMessage[] = bubbles.map((text, i) => ({
    id: uid(), worldId: world.id, characterId, from: 'them', text, createdAt: now + i, storyDay: day, read: false
  }));
  await db.messages.bulkAdd(rows);
  return rows;
}

/** Their latest answer, taken back so it can be asked again. */
export async function takeBackReply(worldId: string, characterId: string): Promise<void> {
  const thread = threadWith(await messagesOf(worldId), characterId);
  const ids: string[] = [];
  for (let i = thread.length - 1; i >= 0 && thread[i].from === 'them' && !thread[i].remembered; i--) ids.push(thread[i].id);
  if (ids.length) await db.messages.bulkDelete(ids);
}

export async function markRead(worldId: string, characterId: string): Promise<void> {
  const unread = threadWith(await messagesOf(worldId), characterId).filter((m) => !m.read);
  for (const m of unread) await db.messages.update(m.id, { read: true });
}

/**
 * Fold a chat that has gone on a while into one small memory for them: the only trace a chat
 * leaves on the story. Does nothing when there is too little new to remember.
 */
export async function rememberChat(world: World, characterId: string): Promise<boolean> {
  const thread = threadWith(await messagesOf(world.id), characterId);
  if (!memoryDue(thread)) return false;
  const person = await db.characters.get(characterId);
  const scene = await loadMessageScene(world);
  if (!person || !scene.episode) return false;
  const player = scene.characters.find((c) => c.isPlayer);
  const them = player?.name.trim() || 'the player';
  const medium = world.messaging ?? DEFAULT_MEDIUM;
  const fresh = thread.filter((m) => !m.remembered);
  const transcript = fresh.map((m) => `${m.from === 'player' ? them : person.name}: ${clip(m.text, 400)}`).join('\n');
  const raw = await utilityCall<Record<string, unknown>>({
    world,
    system:
      `Write ${person.name}'s memory of a private exchange of ${medium.name.toLowerCase()} with ${them}: one sentence, past tense, from their side, ` +
      `naming what it was about and how it went. feeling is a word or two for how it left them. Nothing that did not happen in the exchange.` +
      '\n{"text":"","feeling":""}',
    user: transcript,
    maxTokens: 200,
    timeoutMs: 45_000,
    job: 'wrap'
  });
  const text = typeof raw.text === 'string' ? raw.text.trim() : '';
  const now = Date.now();
  if (text) {
    // Read fresh: the story may have filed memories since the chat began.
    const stored = (await db.characters.get(characterId))?.memories ?? person.memories;
    const next = addMemories(stored, [{ text, feeling: typeof raw.feeling === 'string' ? raw.feeling : '', salience: 1 }], {
      episodeId: scene.episode.id, now, makeId: uid
    });
    if (next.length !== (stored?.length ?? 0)) await db.characters.update(characterId, { memories: next, updatedAt: now });
  }
  for (const m of fresh) await db.messages.update(m.id, { remembered: true });
  return !!text;
}
