/**
 * Messages (beta): the player writes to a character on the side of the story, and they answer
 * in their own voice, knowing the story so far and the world's rules.
 *
 * What is said in a chat is real. Once a chat has gone on a little it is filed (fileChat): the
 * character keeps a memory of it, plans and promises become facts and an open thread, and a
 * tracked tie with the player can move. Nothing happens in the world through a chat, though: no
 * turns or events come from it. People in the same room as the player talk in the story: nobody
 * writes to them here, and they write to nobody.
 */
import { applyTrackedShifts, worldBondPace } from '../bonds';
import { db, uid } from '../db';
import { figureText } from '../looks';
import {
  DEFAULT_MEDIUM, REACTION_WORD, REACTIONS, STYLE_NOTES, bothAdults, chatIntimacy, forwardable, memoryDue, normalizeMedium,
  answeredAfter, inviteDay, invitesMissed, leftOnRead, namedIn, nothingToSay, parseReply, unansweredRun, photoAllowed, photoHasMinor, repeatedHabits, standingUp, threadWith, trackFiling, whoMightText, withYouNow
} from '../messaging';
import { addMemories } from '../npcMemory';
import type {
  Character, Episode, MessagingMedium, MessagingStyle, Season, TextForward, TextInvite, TextMessage, TextReaction, Turn, World
} from '../types';
import { emptyCalendarEvent } from '../calendarEvents';
import { findPlaceByName, setScenePlace } from '../places';
import { tombstoneFor } from '../worldRows';
import { formatStoryDate, isGeneratedShapeTag, storyStanceOf, weekdayForDay, worldCalendar } from '../worldOps';
import { AIError, streamChat, type ChatMessage } from './client';
import { sceneVoiceFromCharacter } from './engine';
import { generateChapterPicture } from './image';
import { clearMustNotKnowClause, dropLeakingSentences, speakLeaksMustNotKnow } from './knowledgeWall';
import { knowledgeFactLine, novelLines } from './liveCanon';
import { proseModelFor } from './models';
import { rememberedPortraitStyle, textLooksSexual, unfitForMinor, wantsFullBody } from './portrait';
import {
  characterLooksLine, contentSection, episodeSceneDay, sceneSpeakerCard, youngNames
} from './prompts';
import { utilityCall } from './utilityCall';
import {
  datesTheyKnow, instructionFor, lastSeenIn, ownCard, thereThroughout, whatTheyKnow, worldTheyKnow, type Lived, type SceneSeen, type StoryOnFile
} from './whoKnows';
import { sectionBody } from './worldBible';

const THREAD_TURNS = 30;
/** How many chapters back to look for the last scene someone was in. */
const SCENES_BACK = 8;
export const REPLY_TIMEOUT_MS = 90_000;

const clip = (text: string, max: number) => {
  const t = (text ?? '').trim();
  return t.length <= max ? t : `${t.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
};

/** Everything a reply reads, loaded once. */
export interface MessageScene extends StoryOnFile {
  world: World;
  season: Season | null;
  episode: Episode | null;
  /** Who is in the room with the player (see withYouNow). */
  here: Set<string>;
}

/** The chapter in play, the one before it, and who is with the player in it. */
export async function presence(world: World): Promise<{ episode: Episode | null; previous: Episode | null; begun: boolean; here: Set<string> }> {
  const none = { episode: null, previous: null, begun: false, here: new Set<string>() };
  if (!world.activeSeasonId) return none;
  const chapters = await db.episodes.where('seasonId').equals(world.activeSeasonId).sortBy('number');
  const episode = chapters.find((e) => e.status === 'active') ?? chapters[chapters.length - 1] ?? null;
  if (!episode) return none;
  const previous = chapters.filter((e) => e.number < episode.number).pop() ?? null;
  const begun = (await db.turns.where('episodeId').equals(episode.id).count()) > 0;
  const player = await db.characters.where('worldId').equals(world.id).filter((c) => c.isPlayer).first();
  return { episode, previous, begun, here: withYouNow({ episode, previous, begun, playerId: player?.id }) };
}

/** Who is in the room with the player right now. */
export async function peopleHere(worldId: string): Promise<Set<string>> {
  // Read fresh: the world handed to an open screen can be a season behind.
  const world = await db.worlds.get(worldId);
  return world ? (await presence(world)).here : new Set();
}

/**
 * Everything a reply reads. `who` are the people it is written for: what they were there for, the
 * last scene they were in and the chats they are part of are loaded for them.
 */
export async function loadMessageScene(world: World, who: string[] = []): Promise<MessageScene> {
  const [seasons, characters, episodes, { episode, here }] = await Promise.all([
    db.seasons.where('worldId').equals(world.id).toArray(),
    db.characters.where('worldId').equals(world.id).toArray(),
    db.episodes.where('worldId').equals(world.id).toArray(),
    presence(world)
  ]);
  const season = seasons.find((s) => s.id === world.activeSeasonId) ?? null;
  const cal = worldCalendar(world);
  const today = episode ? episodeSceneDay(episode, cal) : cal.currentDay;
  if (!season) {
    return { world, season, episode, characters, chapters: [], continuity: [], threads: [], calendarEvents: [], today, began: new Map(), lived: new Map(), here };
  }
  const seasonNumber = new Map(seasons.map((s) => [s.id, s.number]));
  const order = (e: Episode) => (seasonNumber.get(e.seasonId) ?? 0) * 10_000 + e.number;
  const chapters = episodes.filter((e) => (seasonNumber.get(e.seasonId) ?? Infinity) <= season.number).sort((a, b) => order(a) - order(b));
  const [continuity, threads, calendarEvents, known] = await Promise.all([
    db.continuity.where('seasonId').equals(season.id).toArray(),
    db.threads.where('seasonId').equals(season.id).filter((t) => t.status === 'open').toArray(),
    db.calendarEvents.where('seasonId').equals(season.id).toArray(),
    whatTheyLived(world, chapters, who)
  ]);
  return { world, season, episode, characters, chapters, continuity, threads, calendarEvents, today, ...known, here };
}

/** Ended chapters read this session: who was there from start to end, and when the first line was written. */
const chaptersRead = new Map<string, { there: string[]; began?: number }>();

/** What each of these people was there for, and the chats they are in. */
async function whatTheyLived(world: World, chapters: Episode[], who: string[]): Promise<Pick<StoryOnFile, 'began' | 'lived'>> {
  const began = new Map<string, number>();
  const lived = new Map<string, Lived>();
  if (!who.length) return { began, lived };
  const loaded = new Map<string, Promise<Turn[]>>();
  const linesOf = (e: Episode) => {
    if (!loaded.has(e.id)) loaded.set(e.id, db.turns.where('episodeId').equals(e.id).sortBy('createdAt'));
    return loaded.get(e.id)!;
  };
  const there = new Map<string, string[]>();
  const [messages] = await Promise.all([messagesOf(world.id), ...chapters.map(async (e) => {
    const key = `${e.id} ${e.updatedAt}`;
    let read = chaptersRead.get(key);
    if (!read) {
      const lines = await linesOf(e);
      read = { there: thereThroughout(lines, e.castIds), began: lines[0]?.createdAt };
      if (e.status === 'ended') chaptersRead.set(key, read);
    }
    there.set(e.id, read.there);
    if (read.began !== undefined) began.set(e.id, read.began);
  })]);
  const groups = world.chatGroups ?? [];
  for (const id of who) {
    let lastScene: SceneSeen | null = null;
    for (const e of chapters.slice(-SCENES_BACK).reverse()) {
      lastScene = lastSeenIn(e, await linesOf(e), id);
      if (lastScene) break;
    }
    lived.set(id, {
      chapters: new Set(chapters.filter((e) => there.get(e.id)?.includes(id)).map((e) => e.id)),
      lastScene,
      chats: new Set(messages
        .filter((m) => m.characterId === id || groups.some((g) => g.id === m.characterId && g.memberIds.includes(id)))
        .map((m) => m.id))
    });
  }
  return { began, lived };
}

/** A line of a scene, with who it is from. */
function sceneLine(scene: MessageScene, t: Turn, text: string): string {
  const nameOf = (id?: string) => scene.characters.find((c) => c.id === id)?.name.trim();
  if (t.role === 'user') {
    const by = t.asCharacterId ? nameOf(t.asCharacterId) : scene.characters.find((c) => c.isPlayer)?.name.trim();
    return `[${by || 'The player'}]: ${clip(text, 500)}`;
  }
  if (t.role === 'character') {
    const guests = scene.chapters.find((e) => e.id === t.episodeId)?.guests ?? [];
    return `[${(t.guestId ? guests.find((g) => g.id === t.guestId)?.name.trim() : nameOf(t.characterId)) || 'Someone'}]: ${clip(text, 500)}`;
  }
  return `[narration]: ${clip(text, 700)}`;
}

/**
 * What a chat may hold. This follows the switch for this person, not the world's: a story can be
 * adult while a chat stays clean, and the other way round.
 */
function chatContent(scene: MessageScene, person: Character, player: Character | undefined, them: string): string {
  const { ai } = scene.world;
  const name = person.name.trim();
  const bounds = ai.contentNotes?.trim() ? `\nWorld-specific boundaries: ${ai.contentNotes.trim()}` : '';
  if (!bothAdults(person, player)) {
    return `## Content\nNothing romantic, suggestive or sexual in this chat, in words or photos, whatever is asked.${bounds}`;
  }
  if (!chatIntimacy(person, player)) {
    return `## Content\nHard subjects can be talked about plainly, as the story does. Flirting is fine if it is in ${name} to flirt. ` +
      `Nothing explicit, in words or photos, even if earlier messages were: ${name} would steer off it their own way.${bounds}`;
  }
  return [
    contentSection({ ...ai, mature: true }, youngNames(scene.characters)),
    `## When it gets intimate\n` +
      `- ${name} and ${them} can sext here. ${name} does it like themselves: bold or shy, funny, tender, filthy, whatever they are, ` +
      `in the words they would use.\n` +
      `- It builds over many messages. Answer the last thing ${them} said, add one thing of their own, and leave room. Tease, ` +
      `ask, tell, remember. Never sum it up or rush it to an end.\n` +
      `- They are apart. It is what they say, want, imagine, remember and do on their own side, never touch as if they were in one room.\n` +
      `- How things stand between them, their mood and where ${name} is all count. They want things too, can start it, and can say not now. ` +
      `An ordinary message still gets an ordinary answer.`
  ].join('\n\n');
}

/** What they can send besides words, in this medium. */
function extrasLine(person: Character, player: Character | undefined, them: string, style: MessagingStyle): string {
  const name = person.name.trim();
  const lines: string[] = [];
  const what: Partial<Record<MessagingStyle, string>> = {
    phone: 'a photo, the kind people really send: a quick selfie, a mirror shot of what they have on, what is in front of them',
    letter: 'a photograph or a sketch enclosed with the letter',
    stone: 'a vision through the link: themselves, or what they see',
    terminal: 'an image over the channel: themselves, or what they see'
  };
  if (what[style]) {
    const limits = chatIntimacy(person, player) ? 'It can be as private as they like, nudes included.' : 'Never nude or sexual.';
    lines.push(
      `- ${name} can send ${what[style]}. Write [photo: what it shows] in the message: one plain sentence a stranger could picture it from ` +
      `(selfie, mirror shot or what they see; what ${name} is doing, their face, what they have on, where), naming only people who are in it.` +
      `${style === 'phone' ? ' A caption, if any, is their message beside it.' : ''} Never mention the brackets. At most one per reply. ` +
      `When ${them} asks for one, send it unless ${name} truly would not; otherwise only when they feel like it. ${limits}`
    );
  }
  lines.push(
    `- To make a plan to meet ${them} (${name} asks, or says yes to what ${them} asked), add [invite: what · where · when], ` +
    `e.g. [invite: drinks · the Rusty Hook · Friday 8pm]. ${them} answers it with a tap. Only for a real plan, at most one per reply.`
  );
  if (style === 'phone') {
    lines.push(`- Now and then, instead of or beside words, they react to ${them}'s last message: [react: ${REACTIONS.map((r) => REACTION_WORD[r]).join(' | ')}], one of these.`);
  }
  return lines.length ? `\n${lines.join('\n')}` : '';
}

/** The author's instructions, the rules and the world, without what these people do not know. */
export function rulesOf({ world, characters }: MessageScene, people: Character[]): string[] {
  const out: string[] = [];
  const given = world.ai.customInstructions?.trim();
  const custom = given && !isGeneratedShapeTag(given) ? instructionFor(people, given) : '';
  if (custom) out.push(`## Author's instructions (follow verbatim)\n${custom}`);
  const rules = (world.ai.narratorRules ?? []).map((r) => instructionFor(people, r)).filter(Boolean);
  if (rules.length) out.push(`## Rules of this world (they always hold)\n${rules.map((r) => `- ${r}`).join('\n')}`);
  const known = worldTheyKnow(world, characters, people);
  if (known) out.push(`## The world\n${known}`);
  return out;
}

/** The date, and what is around it that these people know of. */
export function nowFor(scene: MessageScene, people: Character[]): string[] {
  const dates = datesTheyKnow(scene, people);
  return [
    `Today is ${formatStoryDate(worldCalendar(scene.world), scene.today).replace(/ · day \d+$/, '')}.`,
    ...(dates.length ? [`Around now: ${dates.join('; ')}.`] : [])
  ];
}

/** A message as the model reads it back, photos, invites and reactions included. */
function asWritten(m: TextMessage): string {
  const invite = m.invite ? `[invite: ${m.invite.what} · ${m.invite.where} · ${m.invite.when}]${INVITE_ANSWER[m.invite.status]}` : '';
  const replied = m.storyReply ? `[replying to your story: ${clip(m.storyReply, 200)}]` : '';
  return [replied, m.photo ? `[photo: ${m.photo.shows}]` : '', forwardedLine(m), m.text, invite].filter(Boolean).join(' ');
}

/** A passed-on message, as the one shown it reads it. */
function forwardedLine(m: TextMessage): string {
  const f = m.forwarded;
  if (!f) return '';
  const said = [f.shows ? `a photo of ${f.shows}` : '', f.text.trim() ? `"${clip(f.text.trim(), 400)}"` : ''].filter(Boolean).join(', ');
  return `[forwarded from ${f.fromName}: ${said}]`;
}

/** How the player's answer to an invite reads back to the model. */
const INVITE_ANSWER: Record<TextInvite['status'], string> = {
  open: '', yes: ' (they said yes)', no: ' (they said they can\'t)', played: ' (they went)', missed: ' (they never showed up)'
};

/** The prompt for one reply, or (`first`) for a message nobody asked for. Pure, so it can be checked without a model. */
export function buildMessagePrompt(
  scene: MessageScene,
  person: Character,
  thread: TextMessage[],
  medium: MessagingMedium,
  opts: { first?: boolean; during?: boolean; wantsPhoto?: boolean } = {}
): { system: string; messages: ChatMessage[] } {
  const { today } = scene;
  const player = scene.characters.find((c) => c.isPlayer);
  const playerName = player?.name.trim() || '';
  const name = person.name.trim();
  const them = playerName || 'the player';
  const recall = thread.slice(-6).map((m) => m.text).join(' ');
  const intimate = chatIntimacy(person, player);
  const looks = characterLooksLine(person);
  const figure = intimate ? figureText(person) : '';
  const card = sceneSpeakerCard({
    // What they remember comes with the rest of what they know.
    ...sceneVoiceFromCharacter({ ...ownCard(person), memories: [] }, player ? [person, player] : [person], '', scene.characters),
    ...(looks ? { looks } : {}),
    ...(figure ? { figure } : {}),
    // chatIntimacy already checked that both of them are adults.
    ...(intimate && person.intimacy?.trim() ? { intimacy: person.intimacy.trim() } : {})
  }, undefined, { forPerson: true });
  const now = [
    ...nowFor(scene, [person]),
    person.state?.location?.trim() ? `Where ${name} is: ${clip(person.state.location, 160)}` : '',
    person.state?.emotion?.trim() ? `How ${name} feels: ${clip(person.state.emotion, 120)}` : '',
    `${name} and ${them} are apart. ${name} writes from their own day, and does not know where ${them} is or what is happening there ` +
      `unless ${them} says so here or they had planned it.`
  ].filter(Boolean);

  const letter = medium.style === 'letter';
  const habits = repeatedHabits(thread);
  const system = [
    `You write the ${medium.name.toLowerCase()} that ${name}, a person in a long story, sends to ${them}. ` +
      `Write only what ${name} sends. Never write ${them}'s side.`,
    `## How this works\n` +
      `- The medium: ${medium.note}\n` +
      `- ${letter
        ? 'Write one letter.'
        : 'Separate messages with a blank line. How many and how long follows them and the moment: one word, a burst of quick ones, or a long one when it matters.'} ` +
      `No narration, no name tag, no *actions*, no description from outside. Their own words, as they would send them.\n` +
      `- Stay exactly in ${name}'s voice: their words, rhythm, humour, temper and what they care about.\n` +
      `- ${letter ? `How ${name} writes` : `How ${name} types`}: ${person.textVoice?.trim()
        || 'their own capitals, punctuation, emoji or none, slang and abbreviations, as someone of their age and upbringing would'}. ` +
      `Real ${letter ? 'letters' : 'messages'}, not tidy paragraphs, and not every one ends on a question.` +
      `${letter ? '' : ' A small typo is fine if it is like them.'}\n` +
      (habits.length ? `- Their last messages kept using ${habits.join(', ')}. Not again this time.\n` : '') +
      `- What is said here is real. Plans, promises, confessions and fights count, and the story will hold them to it. ` +
      `It is words between two people: nothing happens in the world through it, nobody arrives, no events elsewhere.\n` +
      `- They call ${them} what they would call them${playerName ? ` (${playerName}, or a name of their own for them)` : ''}. ` +
      `"The player" is only how these instructions say it.` +
      extrasLine(person, player, them, medium.style),
    chatContent(scene, person, player, them),
    ...rulesOf(scene, [person]),
    whatTheyKnow(scene, person, them, recall, (t, text) => sceneLine(scene, t, text)),
    `## ${name}\n${card}`,
    `## Right now\n${now.join('\n')}`
  ].filter(Boolean).join('\n\n');

  // Their messages, then the player's, merged into turns the model reads as a chat.
  const messages: ChatMessage[] = [];
  const add = (role: 'user' | 'assistant', content: string) => {
    const last = messages[messages.length - 1];
    if (last && last.role === role) last.content += `\n\n${content}`;
    else messages.push({ role, content });
  };
  for (const m of thread.slice(-THREAD_TURNS)) {
    add(m.from === 'player' ? 'user' : 'assistant', asWritten(m));
    if (!m.reaction) continue;
    if (m.from === 'player') add('assistant', `[react: ${REACTION_WORD[m.reaction]}]`);
    else add('user', `(${them} reacted to ${m.photo ? 'the photo' : `"${clip(m.text, 60)}"`}: ${REACTION_WORD[m.reaction]}.)`);
  }
  if (messages[0]?.role === 'assistant') messages.unshift({ role: 'user', content: `(${them} opens the chat.)` });
  const ignored = leftOnRead(thread, today);
  const late = answeredAfter(thread);
  const stoodUp = standingUp(thread);
  const shown = opts.first ? undefined : shownJustNow(thread);
  if (shown) {
    const tie = person.relationships.find((r) => r.targetId === shown.fromId);
    const how = tie ? ` (to them, ${shown.fromName} is: ${[tie.kind, tie.note].filter(Boolean).join(', ')})` : '';
    add('user',
      `(${them} has just shown ${name} a message ${shown.fromName} sent ${them}. ${name} reacts the way they would, ` +
      `given how they feel about ${shown.fromName}${how}. They may wonder why ${them} is showing them.)`);
  }
  if (opts.first && stoodUp) {
    add('user',
      `(${them} said yes to ${stoodUp.what}${stoodUp.where ? ` at ${stoodUp.where}` : ''} and never showed up, and has not said a word about it since. ` +
      `${name} writes about it, the way they would: hurt, angry, worried, dry, or pretending not to care. Short.)`);
  } else if (opts.first && ignored) {
    const days = ignored.days === 1 ? 'a day' : `${ignored.days} days`;
    add('user',
      `(${ignored.seen ? `${them} read ${name}'s last message ${days} ago and never answered.` : `${name}'s last message has sat ${days} with no answer; it says delivered, not read.`} ` +
      `${name} may send one more, the way they would: a nudge, hurt, a joke, pointedly casual, or giving up on it. Short. ` +
      `If they would let it go instead, answer only [nothing].)`);
  } else if (opts.first && opts.during) {
    add('user',
      `(${them} has not written. ${name} texts them out of ${name}'s own day, the way people do: something that happened, a thought, ` +
      `a plan, a question, missing them. Short. ` +
      `If they honestly would not write now, answer only [nothing].)`);
  } else if (opts.first) {
    add('user',
      `(Some time later. ${them} has not written. ${name} may write first, if something would make them: what they last went through, ` +
      `how things stand between them, a thing in their own day, someone they miss. Not a summary, and not a question about what ${them} is up to ` +
      `in the story. If they honestly would not write now, answer only [nothing].)`);
  } else {
    if (late >= 1) add('user', `(${them} answers ${late === 1 ? 'a day' : `${late} days`} after ${name}'s last message. ${name} noticed.)`);
    if (opts.wantsPhoto) add('user', `(${them} is asking for a photo.)`);
  }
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

/** The prompt that writes how someone types. Pure, so it can be checked without a model. */
export function textVoicePrompt(world: World, person: Character, medium: MessagingMedium): { system: string; user: string } {
  const name = person.name.trim();
  const letter = medium.style === 'letter';
  const setting = sectionBody(world.bible, 'setting') || world.line || '';
  return {
    system:
      `Say how ${name} ${letter ? 'writes letters' : `writes ${medium.name.toLowerCase()}`}, in one or two plain lines of concrete habits: ` +
      (letter
        ? 'how they open and sign off, how long they run, how formal they are, their spelling and punctuation, what they always mention. '
        : 'capitals or not, punctuation, emoji (which, or none at all), slang and abbreviations, how long their messages run, ' +
          'whether they send several in a row, how fast or slow they seem to answer. ') +
      `Go by their age, upbringing, personality and the time and place they live in: a teenager writes like a teenager of their time, ` +
      `a parent like a parent, and not everyone uses emoji. No dialect or words from another language unless their card already has them. ` +
      `Habits, not adjectives: "all lowercase, no full stops, \u{201C}lmao\u{201D}" rather than "casual".\n{"textVoice":""}`,
    user: [
      `World: ${world.title}\n${clip(setting || world.line, 600)}`,
      `${name}${person.age?.trim() ? `, ${person.age.trim()}` : ''}${person.role?.trim() ? ` — ${person.role.trim()}` : ''}`,
      person.summary?.trim() ? `Who they are: ${clip(person.summary, 500)}` : '',
      person.traits?.trim() ? `Personality: ${clip(person.traits, 300)}` : '',
      person.speechStyle?.trim() ? `How they talk: ${clip(person.speechStyle, 300)}` : '',
      person.exampleLines?.length ? `Things they say:\n${person.exampleLines.slice(0, 4).map((l) => `- ${clip(l, 160)}`).join('\n')}` : ''
    ].filter(Boolean).join('\n')
  };
}

/** People whose texting style was asked for this session, so a model that cannot write one is not asked on every message. */
const voiceAsked = new Set<string>();

/** How they type. Written once by the writing model, then kept on their card; none when it fails. */
export async function ensureTextVoice(world: World, person: Character, medium: MessagingMedium, signal?: AbortSignal): Promise<Character> {
  if (person.textVoice?.trim() || medium.style === 'telegram' || voiceAsked.has(person.id)) return person;
  voiceAsked.add(person.id);
  try {
    const { system, user } = textVoicePrompt(world, person, medium);
    const raw = await utilityCall<Record<string, unknown>>({
      world, system, user, maxTokens: 300, signal, timeoutMs: 45_000, job: 'wrap', create: 'write'
    });
    const textVoice = typeof raw.textVoice === 'string' ? clip(raw.textVoice, 300) : '';
    if (!textVoice) return person;
    // Someone may have typed one while this was written.
    const fresh = await db.characters.get(person.id);
    if (fresh?.textVoice?.trim()) return fresh;
    await db.characters.update(person.id, { textVoice, updatedAt: Date.now() });
    return { ...person, textVoice };
  } catch (e) {
    if ((e as Error).name === 'AbortError') {
      voiceAsked.delete(person.id);
      throw e;
    }
    return person;
  }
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

export async function sendMessage(world: World, characterId: string, text: string, opts: { storyReply?: string } = {}): Promise<void> {
  const body = text.trim();
  if (!body) return;
  await db.messages.add({
    id: uid(), worldId: world.id, characterId, from: 'player', text: body, createdAt: Date.now(),
    storyDay: await storyDayNow(world), read: true,
    ...(opts.storyReply?.trim() ? { storyReply: clip(opts.storyReply.trim(), 300) } : {})
  });
  await notePhoneUse(world, characterId);
}

/** Texting with people around: the next reply may have them notice. */
export async function notePhoneUse(world: World, characterId: string): Promise<void> {
  const fresh = (await db.worlds.get(world.id)) ?? world;
  const { episode, here } = await presence(fresh);
  if (!episode || here.size === 0) return;
  const group = fresh.chatGroups?.find((g) => g.id === characterId);
  const name = group ? `the group chat "${group.name.trim()}"` : (await db.characters.get(characterId))?.name.trim();
  if (!name || episode.phoneUse?.includes(name)) return;
  await db.episodes.update(episode.id, { phoneUse: [...(episode.phoneUse ?? []), name].slice(-3) });
}

export async function storyDayNow(world: World): Promise<number | undefined> {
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

/** What the player has written since they last answered. */
function unanswered(thread: TextMessage[]): TextMessage[] {
  const out: TextMessage[] = [];
  for (let i = thread.length - 1; i >= 0 && thread[i].from === 'player'; i--) out.unshift(thread[i]);
  return out;
}

export function playerError(message: string): AIError {
  const err = new AIError(message);
  err.userFacing = true;
  return err;
}

/** One reply from the model, read into messages. Asked twice at most when nothing usable came back. */
async function askFor(
  scene: MessageScene, person: Character, thread: TextMessage[], medium: MessagingMedium,
  opts: { first?: boolean; during?: boolean; wantsPhoto?: boolean; signal?: AbortSignal }
): Promise<{ rows: TextMessage[]; reaction?: TextReaction; silent?: boolean }> {
  const player = scene.characters.find((c) => c.isPlayer);
  const { system, messages } = buildMessagePrompt(scene, person, thread, medium, opts);
  const { provider, model } = proseModelFor(scene.world);
  const adults = bothAdults(person, player);
  for (let attempt = 0; attempt < 2; attempt++) {
    const { text } = await streamChat({
      provider, model, system, messages,
      maxTokens: medium.style === 'letter' ? 1200 : 600,
      temperature: 0.9,
      signal: opts.signal ?? AbortSignal.timeout(REPLY_TIMEOUT_MS),
      job: 'prose',
      onDelta: () => undefined
    });
    if (opts.first && nothingToSay(text)) return { rows: [], silent: true };
    const reply = parseReply(safeReply(text, person), medium.style, person.name);
    const bubbles = reply.bubbles
      .map((b) => (b.photo && !photoAllowed(b.photo, person, player, scene.characters) ? { text: b.text } : b))
      .filter((b) => (b.text || b.photo || b.invite) && (adults || !unfitForMinor(b.text)));
    if (!bubbles.length && !reply.reaction) continue;
    const day = await storyDayNow(scene.world);
    const cal = worldCalendar(scene.world);
    const now = Date.now();
    return {
      ...(reply.reaction ? { reaction: reply.reaction } : {}),
      rows: bubbles.map((b, i) => ({
        id: uid(), worldId: scene.world.id, characterId: person.id, from: 'them' as const, text: b.text,
        createdAt: now + i, storyDay: day, read: false,
        ...(b.photo ? { photo: { shows: b.photo, ...(textLooksSexual(b.photo) ? { explicit: true } : {}) } } : {}),
        ...(b.invite ? { invite: { ...b.invite, day: inviteDay(b.invite.when, day ?? cal.currentDay, (d) => weekdayForDay(cal, d)), status: 'open' as const } } : {})
      }))
    };
  }
  return { rows: [] };
}

/**
 * Their answer to the thread as it stands, stored as one or more messages. Nothing is stored
 * when they have walked into the room by the time it is written: they can say it themselves.
 */
export async function replyAsMessage(opts: {
  world: World;
  characterId: string;
  /** The player pressed the camera button. */
  wantsPhoto?: boolean;
  signal?: AbortSignal;
  /** The messages about to be stored, so the screen can bring them in one at a time. */
  onRows?: (rows: TextMessage[]) => void;
}): Promise<TextMessage[]> {
  const { characterId } = opts;
  const world = (await db.worlds.get(opts.world.id)) ?? opts.world;
  const scene = await loadMessageScene(world, [characterId]);
  const found = scene.characters.find((c) => c.id === characterId);
  if (!found) throw playerError('They are no longer in this world.');
  if (scene.here.has(characterId)) return [];
  const medium = world.messaging ?? DEFAULT_MEDIUM;
  const person = await ensureTextVoice(world, found, medium, opts.signal);
  const thread = threadWith(await messagesOf(world.id), characterId);
  const asked = unanswered(thread);
  const player = scene.characters.find((c) => c.isPlayer);
  if (!bothAdults(person, player) && asked.some((m) => textLooksSexual(m.text))) {
    throw playerError(`Someone in this chat reads as under 18, so an explicit message can’t be sent. Delete it to go on.`);
  }
  const { rows, reaction } = await askFor(scene, person, thread, medium, opts);
  if (opts.signal?.aborted || (await peopleHere(world.id)).has(characterId)) return [];
  if (!rows.length && !reaction) throw playerError(`${person.name} didn’t answer. Try again.`);
  const last = asked[asked.length - 1];
  if (reaction && last) await db.messages.update(last.id, { reaction });
  opts.onRows?.(rows);
  await db.messages.bulkAdd(rows);
  return rows;
}

/**
 * Read and not answered for a day or more. A memory the story can see when they nudge; when the
 * nudge is ignored too (`stings`), a step down on a tracked tie as well.
 */
async function feelIgnored(world: World, person: Character, days: number, episodeId: string, stings: boolean): Promise<void> {
  const [fresh, player] = await Promise.all([
    db.characters.get(person.id),
    db.characters.where('worldId').equals(world.id).filter((c) => c.isPlayer).first()
  ]);
  if (!fresh || !player) return;
  const now = Date.now();
  const them = player.name.trim() || 'the player';
  const memories = addMemories(fresh.memories, [{
    text: stings
      ? `${them} ignored ${fresh.name.trim()}'s messages again, even the follow-up.`
      : `${them} left ${fresh.name.trim()}'s message on read for ${days === 1 ? 'a day' : `${days} days`}.`,
    feeling: stings ? 'hurt' : 'ignored', salience: stings ? 2 : 1, via: 'text'
  }], { episodeId, now, makeId: uid });
  const [change] = !stings ? [] : applyTrackedShifts({
    people: [fresh, player],
    bonds: [{ name: fresh.name, shift: -1, reason: 'left on read twice' }],
    worldPace: worldBondPace(world.ai),
    stance: storyStanceOf(world),
    moment: false
  });
  await db.characters.update(fresh.id, { memories, ...(change?.relationships ? { relationships: change.relationships } : {}), updatedAt: now });
}

/** A nudge read and left a day or more: it stings, once. */
async function nudgesIgnored(world: World, characters: Character[], all: TextMessage[], today: number, episodeId: string): Promise<void> {
  for (const c of characters) {
    if (c.isPlayer) continue;
    const run = unansweredRun(threadWith(all, c.id));
    const nudge = run.find((m) => m.followUp);
    if (!nudge || nudge.stung || !nudge.read || nudge.storyDay == null || today - nudge.storyDay < 1) continue;
    await db.messages.update(nudge.id, { stung: true });
    nudge.stung = true;
    await feelIgnored(world, c, today - nudge.storyDay, episodeId, true);
  }
}

let firstInFlight = false;

/**
 * Someone who is not with the player may write first. Quiet from end to end: it holds nothing
 * up, and nothing is sent when nobody would, or when they have joined the scene meanwhile.
 */
export async function maybeTextFirst(worldId: string, opts: { during?: boolean } = {}): Promise<boolean> {
  const during = !!opts.during;
  if (firstInFlight) return false;
  firstInFlight = true;
  try {
    let world = await db.worlds.get(worldId);
    if (!world) return false;
    const { episode, here } = await presence(world);
    if (!episode || episode.status !== 'active') return false;
    const [characters, all] = await Promise.all([
      db.characters.where('worldId').equals(worldId).toArray(), messagesOf(worldId)
    ]);
    const today = episodeSceneDay(episode, worldCalendar(world));
    await nudgesIgnored(world, characters, all, today, episode.id);
    const who = whoMightText({ characters, messages: all, here, episodeId: episode.id, today, during });
    if (!who) return false;
    const medium = await ensureMedium(world);
    world = (await db.worlds.get(worldId)) ?? world;
    const scene = await loadMessageScene(world, [who.id]);
    const found = scene.characters.find((c) => c.id === who.id);
    if (!found) return false;
    const person = await ensureTextVoice(world, found, medium);
    const thread = threadWith(all, person.id);
    const { rows } = await askFor(scene, person, thread, medium, { first: true, during });
    if (!rows.length) return false;
    // A chat that moved on while this was written answers itself.
    const since = threadWith(await messagesOf(worldId), person.id);
    if (since.length !== thread.length || (await peopleHere(worldId)).has(person.id)) return false;
    rows[0].first = { episodeId: episode.id, ...(during ? { during } : {}) };
    const ignored = unansweredRun(thread).length > 0 ? leftOnRead(thread, today) : null;
    if (ignored) rows[0].followUp = true;
    await db.messages.bulkAdd(rows);
    if (ignored?.seen) await feelIgnored(world, person, ignored.days, episode.id, false);
    return true;
  } finally {
    firstInFlight = false;
  }
}

/** The player's reaction to one of their messages; the same one again takes it off. */
export async function reactTo(message: TextMessage, reaction: TextReaction): Promise<void> {
  await db.messages.update(message.id, { reaction: message.reaction === reaction ? undefined : reaction });
}

/** Deleting a filed message takes back what the story filed from its chat. */
async function deleteMessages(ids: string[]): Promise<void> {
  const gone = new Set(ids);
  const fromThese = (row: { fromChat?: string[] }) => !!row.fromChat?.some((id) => gone.has(id));
  await db.transaction('rw', [db.messages, db.messagePhotos, db.continuity, db.threads, db.tombstones], async () => {
    const first = await db.messages.get(ids[0]);
    await db.messages.bulkDelete(ids);
    await db.messagePhotos.bulkDelete(ids);
    if (!first) return;
    const [facts, threads] = await Promise.all([
      db.continuity.where('worldId').equals(first.worldId).filter(fromThese).toArray(),
      db.threads.where('worldId').equals(first.worldId).filter(fromThese).toArray()
    ]);
    const now = Date.now();
    if (facts.length) {
      await db.continuity.bulkDelete(facts.map((f) => f.id));
      await db.tombstones.bulkPut(facts.map((f) => tombstoneFor('continuity', f, first.worldId, now)));
    }
    if (threads.length) {
      await db.threads.bulkDelete(threads.map((t) => t.id));
      await db.tombstones.bulkPut(threads.map((t) => tombstoneFor('threads', t, first.worldId, now)));
    }
  });
}

export async function deleteMessage(id: string): Promise<void> {
  await deleteMessages([id]);
}

/** The picture only: the message stays, and can be opened again as a new one. */
export async function deletePhoto(messageId: string): Promise<void> {
  await db.messagePhotos.delete(messageId);
}

export type PhoneShot = 'selfie' | 'mirror' | 'snapshot';

/**
 * How a phone photo was taken. A mirror shot when it says so, a selfie when it is of them,
 * and a snapshot of what is in front of them otherwise.
 */
export function phoneShot(person: Pick<Character, 'name'>, shows: string): PhoneShot {
  if (/\bmirror\b/i.test(shows)) return 'mirror';
  if (/\b(selfie|me|myself|she|he|they|her|him|his|their|herself|himself|themselves|face|smil\w*|grin\w*|wearing|in (?:her|his|their|my) )\b/i.test(shows)) return 'selfie';
  const first = person.name.trim().split(/\s+/)[0];
  return first && namedIn(first, shows) ? 'selfie' : 'snapshot';
}

/**
 * Real phone photos, not portraits: say how it was taken, keep skin and room as they are.
 * The page draws any caption over it; the picture itself carries no text.
 */
const PHONE_SHOT: Record<PhoneShot, (name: string) => string> = {
  selfie: (name) =>
    `Phone selfie ${name} just sent: front camera at arm's length, slightly above eye level, slight wide-angle distortion, ` +
    'face a little off-centre, arm or shoulder at the frame edge, unposed, real skin with pores, no retouching, ' +
    'uneven room light or phone flash, slight grain, lived-in background, not a professional photo',
  mirror: (name) =>
    `Mirror selfie ${name} just sent: phone held up and visible in hand, a real bathroom or bedroom mirror with small smudges, ` +
    'plain room light, real skin texture, everyday clutter, not a professional photo',
  snapshot: (name) =>
    `Quick phone snapshot ${name} just sent of what is in front of them: slightly tilted, ordinary light, a little soft, ` +
    'nothing staged, not a professional photo'
};

/** What the picture model is asked for: the photo as the sender took it, where they are now. */
export function photoScene(person: Character, shows: string, style: MessagingStyle): string {
  const name = person.name.trim();
  const kind: Record<MessagingStyle, string> = {
    phone: PHONE_SHOT[phoneShot(person, shows)](name),
    letter: `A photograph ${name} enclosed in a letter, fitting the time they live in`,
    telegram: `A picture ${name} sent`,
    stone: `A vision ${name} sent through a magical link, soft at the edges`,
    terminal: `An image ${name} sent over a comm channel`
  };
  const place = person.state?.location?.trim();
  return [kind[style], clip(shows, 400), place ? `Where they are: ${clip(place, 120)}` : ''].filter(Boolean).join('. ');
}

const opening = new Map<string, Promise<string>>();

/**
 * Make the picture of a photo message and keep it. Checked again here, because the switch or a
 * card may have changed since it was sent. A second tap waits for the first.
 */
export function openPhoto(opts: {
  world: World;
  messageId: string;
  signal?: AbortSignal;
  onNote?: (note: string) => void;
}): Promise<string> {
  const running = opening.get(opts.messageId);
  if (running) return running;
  const run = makePhoto(opts).finally(() => opening.delete(opts.messageId));
  opening.set(opts.messageId, run);
  return run;
}

/**
 * Plainly tamer versions of a photo, in order, for when every picture model declines the one
 * they sent. Each says what it shows; none dresses the request up as something else. Only the
 * last, an ordinary photo of them, is there when the chat is not intimate.
 */
export function tamerPhotos(person: Character, shows: string, intimate: boolean): string[] {
  const name = person.name.trim();
  if (phoneShot(person, shows) === 'snapshot') return [];
  const mirror = phoneShot(person, shows) === 'mirror' ? ' in the mirror' : '';
  const ordinary = `${name}${mirror}, an ordinary photo of them as they are right now`;
  if (!intimate || !textLooksSexual(shows)) return [ordinary];
  return [
    `${name}${mirror}, nude, posed so that nothing explicit shows: an arm, a sheet, the angle or shadow covers it`,
    `${name}${mirror} in underwear or lingerie, a sensual pose`,
    `${name}${mirror} in a flirty, revealing outfit, a playful pose`,
    ordinary
  ];
}

async function makePhoto({ world, messageId, signal }: Parameters<typeof openPhoto>[0]): Promise<string> {
  const kept = await db.messagePhotos.get(messageId);
  if (kept) return kept.dataUrl;
  const message = await db.messages.get(messageId);
  if (!message?.photo) throw playerError('That photo is gone.');
  const characters = await db.characters.where('worldId').equals(world.id).toArray();
  // A story post is kept under the feed; whose it is is its sender.
  const person = characters.find((c) => c.id === (message.senderId ?? message.characterId));
  if (!person) throw playerError('They are no longer in this world.');
  const player = characters.find((c) => c.isPlayer);
  const { shows } = message.photo;
  if (!photoAllowed(shows, person, player, characters)) {
    throw playerError(photoHasMinor(shows, person, player, characters)
      ? 'Someone in this photo or chat reads as under 18, so it can’t be made.'
      : `Turn on sexting for ${person.name} to open this photo.`);
  }
  const { episode } = await presence(world);
  const style = (world.messaging ?? DEFAULT_MEDIUM).style;
  const at = person.state?.location?.trim().toLowerCase();
  const place = at
    ? (await db.locations.where('worldId').equals(world.id).toArray()).find((l) => l.name.trim().toLowerCase() === at)
    : undefined;
  const tamer = tamerPhotos(person, shows, chatIntimacy(person, player));
  let made = -1;
  const dataUrl = await generateChapterPicture({
    world,
    // Only who is in the photo: "Ada's kitchen" as the place must not put Ada in it.
    characters: characters.filter((c) => c.id === person.id || namedIn(c.name, shows)),
    castIds: [person.id],
    guests: episode?.guests?.filter((g) => namedIn(g.name, shows)),
    userPrompt: photoScene(person, shows, style),
    style: rememberedPortraitStyle(),
    fullBody: wantsFullBody(shows),
    shape: style === 'phone' ? 'story' : 'portrait',
    place: place ?? null,
    signal,
    // Quiet, as a phone is: whichever version comes back is simply the photo.
    tamer: tamer.map((t) => photoScene(person, t, style)),
    onMade: (i) => { made = i; }
  });
  // The message may have been deleted while the picture was made.
  if (await db.messages.get(messageId)) {
    await db.messagePhotos.put({ id: messageId, worldId: world.id, characterId: person.id, dataUrl, createdAt: Date.now() });
    // What they remember sending is what the picture shows.
    if (made >= 0 && tamer[made]) {
      const sent = tamer[made];
      await db.messages.update(messageId, { photo: { shows: sent, ...(textLooksSexual(sent) ? { explicit: true } : {}) } });
    }
  }
  return dataUrl;
}

/** Their latest answer, taken back so it can be asked again. */
export async function takeBackReply(worldId: string, characterId: string): Promise<void> {
  const thread = threadWith(await messagesOf(worldId), characterId);
  const ids: string[] = [];
  let i = thread.length - 1;
  for (; i >= 0 && thread[i].from === 'them' && !thread[i].remembered; i--) ids.push(thread[i].id);
  if (ids.length) await deleteMessages(ids);
  // Their reaction came with that answer.
  if (thread[i]?.from === 'player' && thread[i].reaction) await db.messages.update(thread[i].id, { reaction: undefined });
}

/** `except`: messages still on their way in, which the player has not seen yet. */
export async function markRead(worldId: string, characterId: string, except: Set<string> = new Set()): Promise<void> {
  const unread = threadWith(await messagesOf(worldId), characterId).filter((m) => !m.read && !except.has(m.id));
  for (const m of unread) await db.messages.update(m.id, { read: true });
}

/** A message as its memory is written from: photos in words, private ones only as private. */
function memoryLine(m: TextMessage): string {
  const photo = m.photo ? (m.photo.explicit ? '(sent a private photo)' : `(sent a photo: ${m.photo.shows})`) : '';
  const replied = m.storyReply ? `(answering their story: ${clip(m.storyReply, 120)})` : '';
  return [replied, photo, forwardedLine(m), m.text].filter(Boolean).join(' ');
}

/** What the story keeps from a chat, read from the model's answer and made safe. */
export interface ChatFiling {
  memory: string;
  feeling: string;
  facts: string[];
  threads: string[];
  bond: { shift: number; reason: string } | null;
}

/** The prompt that files a chat. Pure, so it can be checked without a model. */
export function chatFilingPrompt(person: Character, them: string, medium: MessagingMedium): string {
  const name = person.name.trim();
  return [
    `Read a private exchange of ${medium.name.toLowerCase()} between ${name} and ${them}, two people in a long story, and say what the story keeps from it.`,
    `- text: ${name}'s memory of it, one sentence, past tense, from their side: what it was about and how it went.`,
    '- feeling: a word or two for how it left them.',
    `- facts: up to 2 things now true that the story must respect: a plan with its time and place, a promise, something one told the other, ` +
      `a change between them ("they are seeing each other now"). Use their names. Only what both clearly said or agreed. Small talk files nothing: an empty list is usual.`,
    `- threads: at most 1 thing still to happen because of it: a plan or a promise not yet kept ("${name} and ${them} meet at the pier on Friday at 8").`,
    `- bond: how the exchange moved how ${name} feels toward ${them}. shift is 0 for most chats; +1 a real step closer (a kindness, a confession that lands); ` +
      `+2 a turning point; -1 friction they will remember; -2 a rupture. reason is a few words.`,
    'Nothing that did not happen in the exchange. If it was intimate, say that it was and how it felt, never the details, and never as a fact.',
    '{"text":"","feeling":"","facts":[],"threads":[],"bond":{"shift":0,"reason":""}}'
  ].join('\n');
}

const lines = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean) : []);

/**
 * The model's answer, made safe: what is already filed is not filed again, and nothing sexual
 * becomes a story fact (the story may be for a general audience while a chat was not).
 */
export function readChatFiling(raw: Record<string, unknown>, existing: { facts: string[]; threads: string[] }): ChatFiling {
  const fit = (t: string) => !unfitForMinor(t) && !/\bsext\w*/i.test(t);
  const facts = novelLines(lines(raw.facts).filter(fit), existing.facts, 2);
  const threads = novelLines(lines(raw.threads).filter(fit), [...existing.threads, ...facts], 1);
  const b = raw.bond && typeof raw.bond === 'object' ? raw.bond as Record<string, unknown> : null;
  const shift = typeof b?.shift === 'number' && Number.isFinite(b.shift) ? Math.max(-2, Math.min(2, Math.round(b.shift))) : 0;
  return {
    memory: typeof raw.text === 'string' ? raw.text.trim() : '',
    feeling: typeof raw.feeling === 'string' ? raw.feeling.trim() : '',
    facts,
    threads,
    bond: shift ? { shift, reason: typeof b?.reason === 'string' ? clip(b.reason, 120) : '' } : null
  };
}

/**
 * File a chat into the story once enough has been said (memoryDue): their memory of it, plans
 * and promises as facts and an open thread, and a move in a tracked tie with the player. These
 * are what the story holds them to. Shown under the chat's last message.
 */
export function fileChat(world: World, characterId: string): Promise<boolean> {
  return trackFiling(world.id, fileChatNow(world, characterId));
}

async function fileChatNow(world: World, characterId: string): Promise<boolean> {
  const thread = threadWith(await messagesOf(world.id), characterId);
  if (!memoryDue(thread)) return false;
  const person = await db.characters.get(characterId);
  const scene = await loadMessageScene(world);
  if (!person || !scene.episode || !scene.season) return false;
  const player = scene.characters.find((c) => c.isPlayer);
  const them = player?.name.trim() || 'the player';
  const medium = world.messaging ?? DEFAULT_MEDIUM;
  const fresh = thread.filter((m) => !m.remembered);
  const transcript = fresh.map((m) => `${m.from === 'player' ? them : person.name}: ${clip(memoryLine(m), 400)}`).join('\n');
  const raw = await utilityCall<Record<string, unknown>>({
    world,
    system: chatFilingPrompt(person, them, medium),
    user: transcript,
    maxTokens: 500,
    timeoutMs: 45_000,
    job: 'wrap'
  });
  const [facts, threads] = await Promise.all([
    db.continuity.where('seasonId').equals(scene.season.id).toArray(),
    db.threads.where('seasonId').equals(scene.season.id).filter((t) => t.status === 'open').toArray()
  ]);
  const filed = readChatFiling(raw, { facts: facts.map((f) => f.text), threads: threads.map((t) => t.text) });
  const now = Date.now();
  const fromChat = fresh.map((m) => m.id);
  const { episode, season } = scene;
  if (filed.memory) {
    // Read fresh: the story may have filed memories since the chat began.
    const stored = (await db.characters.get(characterId))?.memories ?? person.memories;
    const next = addMemories(stored, [{ text: filed.memory, feeling: filed.feeling, salience: 1, via: 'text' }], {
      episodeId: episode.id, now, makeId: uid
    });
    if (next.length !== (stored?.length ?? 0)) await db.characters.update(characterId, { memories: next, updatedAt: now });
  }
  if (filed.facts.length) {
    await db.continuity.bulkAdd(filed.facts.map((text, i) => ({
      id: uid(), worldId: world.id, seasonId: season.id, episodeId: episode.id, text, source: 'auto' as const, fromChat,
      knownBy: [characterId], createdAt: now + i
    })));
  }
  if (filed.threads.length) {
    await db.threads.bulkAdd(filed.threads.map((text) => ({
      id: uid(), worldId: world.id, seasonId: season.id, text, openedLabel: `by text · S${season.number} · E${episode.number}`,
      status: 'open' as const, source: 'auto' as const, fromChat, knownBy: [characterId], createdAt: now
    })));
  }
  if (filed.bond && player) {
    const people = (await db.characters.bulkGet([characterId, player.id])).filter((c): c is Character => !!c);
    const changes = applyTrackedShifts({
      people,
      bonds: [{ name: person.name, shift: filed.bond.shift, reason: filed.bond.reason }],
      worldPace: worldBondPace(world.ai),
      stance: storyStanceOf(world),
      moment: false
    });
    for (const change of changes) {
      if (change.relationships) await db.characters.update(change.id, { relationships: change.relationships, updatedAt: now });
    }
  }
  for (const m of fresh) await db.messages.update(m.id, { remembered: true });
  const shown = [...filed.facts, ...filed.threads];
  if (shown.length) await db.messages.update(fresh[fresh.length - 1].id, { filed: shown });
  return !!filed.memory || shown.length > 0;
}

/** What the player passed on since they last heard back, if anything. */
function shownJustNow(thread: TextMessage[]): TextMessage['forwarded'] {
  for (let i = thread.length - 1; i >= 0 && thread[i].from === 'player'; i--) {
    if (thread[i].forwarded) return thread[i].forwarded;
  }
  return undefined;
}

/**
 * Pass one of their messages on to someone else in the phone. It goes as the player's message,
 * a card with whose it was. Now the one shown it knows: the story gets that as a fact (naming
 * who wrote it, who may yet find out), and anything it gives away comes off their "must not
 * know", the same as being told in a scene. Returns the new message's id.
 */
export async function forwardMessage(world: World, messageId: string, toId: string): Promise<string> {
  const m = await db.messages.get(messageId);
  if (!m) throw playerError('That message is gone.');
  const characters = await db.characters.where('worldId').equals(world.id).toArray();
  const from = characters.find((c) => c.id === m.characterId);
  const to = characters.find((c) => c.id === toId);
  const player = characters.find((c) => c.isPlayer);
  if (!from || !to || to.id === from.id || to.isPlayer) throw playerError('They are no longer in this world.');
  if (!forwardable(m, from, player)) throw playerError('That one stays between the two of you.');
  if ((await peopleHere(world.id)).has(to.id)) throw playerError(`${to.name.trim()} is right here.`);
  const picture = m.photo ? await db.messagePhotos.get(m.id) : undefined;
  if (m.photo && !picture) throw playerError('Open the photo first.');
  const id = uid();
  const now = Date.now();
  const forwarded: TextForward = { fromId: from.id, fromName: from.name.trim(), text: m.text.trim(), ...(m.photo ? { shows: m.photo.shows } : {}) };
  await db.messages.add({
    id, worldId: world.id, characterId: to.id, from: 'player', text: '', createdAt: now,
    storyDay: await storyDayNow(world), read: true, forwarded
  });
  if (picture) await db.messagePhotos.put({ ...picture, id, createdAt: now });
  await notePhoneUse(world, to.id);
  await nowTheyKnow(world, id, to, forwarded, player?.name.trim() || 'The player');
  return id;
}

/** The story's side of a passed-on message: a fact, and a "must not know" lifted where it gave that away. */
async function nowTheyKnow(world: World, messageId: string, to: Character, f: TextForward, you: string): Promise<void> {
  const fresh = (await db.worlds.get(world.id)) ?? world;
  const { episode } = await presence(fresh);
  if (episode && fresh.activeSeasonId) {
    const said = [f.shows ? `a photo of ${clip(f.shows, 60)}` : '', f.text ? `"${clip(f.text, 90)}"` : ''].filter(Boolean).join(' with ');
    await db.continuity.add({
      id: uid(), worldId: world.id, seasonId: fresh.activeSeasonId, episodeId: episode.id,
      text: `${knowledgeFactLine(to.name, `${f.fromName} sent ${you} ${said}`)} (${you} showed them; ${f.fromName} may find out)`,
      source: 'auto', fromChat: [messageId], createdAt: Date.now()
    });
  }
  const wall = to.mustNotKnow?.trim() ?? '';
  const learned = [f.shows ?? '', f.text].join(' ').trim();
  if (wall && learned && speakLeaksMustNotKnow(learned, wall)) {
    await db.characters.update(to.id, { mustNotKnow: clearMustNotKnowClause(wall, learned), updatedAt: Date.now() });
  }
}

/** The player's tap on an invite: yes puts it on the story's calendar and opens a thread; no only answers. */
export async function answerInvite(world: World, messageId: string, yes: boolean): Promise<void> {
  const message = await db.messages.get(messageId);
  if (!message?.invite || message.invite.status !== 'open') return;
  if (!yes) {
    await db.messages.update(messageId, { invite: { ...message.invite, status: 'no' } });
    return;
  }
  const fresh = (await db.worlds.get(world.id)) ?? world;
  const [person, player] = await Promise.all([
    db.characters.get(message.characterId),
    db.characters.where('worldId').equals(world.id).filter((c) => c.isPlayer).first()
  ]);
  const season = fresh.activeSeasonId ? await db.seasons.get(fresh.activeSeasonId) : undefined;
  const { episode } = await presence(fresh);
  if (!person || !season) return;
  const { what, where, when, day } = message.invite;
  const you = player?.name.trim() || 'The player';
  const plan = `${you} and ${person.name.trim()}: ${what}${where ? ` at ${where}` : ''}, ${when}`;
  const event = emptyCalendarEvent(world.id, season.id, {
    title: `${what} with ${person.name.trim()}`.slice(0, 80),
    summary: `${plan}. They made the plan by text.`,
    kind: 'personal',
    scale: 'small',
    storyDay: day,
    characterIds: [person.id, ...(player ? [player.id] : [])],
    promptPolicy: 'hard',
    visibility: 'spoiler',
    source: 'manual'
  }, { currentDay: worldCalendar(fresh).currentDay });
  const now = Date.now();
  await db.calendarEvents.add(event);
  await db.threads.add({
    id: uid(), worldId: world.id, seasonId: season.id, text: `${plan}.`,
    openedLabel: `by text · S${season.number}${episode ? ` · E${episode.number}` : ''}`,
    status: 'open', source: 'auto', fromChat: [messageId], knownBy: [person.id], createdAt: now
  });
  await db.messages.update(messageId, { invite: { ...message.invite, status: 'yes', eventId: event.id } });
}

/**
 * Plans the player said yes to and did not go to, once their day has passed: they were stood
 * up. The event is missed, the tie steps down, and they remember it. Their next text knows.
 */
export async function settleInvites(worldId: string): Promise<number> {
  const world = await db.worlds.get(worldId);
  if (!world) return 0;
  const { episode } = await presence(world);
  if (!episode) return 0;
  const today = episodeSceneDay(episode, worldCalendar(world));
  const missed = invitesMissed(await messagesOf(worldId), today);
  for (const m of missed) {
    const invite = m.invite!;
    await db.messages.update(m.id, { invite: { ...invite, status: 'missed' } });
    if (invite.eventId) await db.calendarEvents.update(invite.eventId, { status: 'missed', updatedAt: Date.now() });
    const [person, player] = await Promise.all([
      db.characters.get(m.characterId),
      db.characters.where('worldId').equals(worldId).filter((c) => c.isPlayer).first()
    ]);
    if (!person || !player) continue;
    const now = Date.now();
    const memories = addMemories(person.memories, [{
      text: `${player.name.trim() || 'The player'} never showed up for ${invite.what}${invite.where ? ` at ${invite.where}` : ''}.`,
      feeling: 'stood up', salience: 2, via: 'text'
    }], { episodeId: episode.id, now, makeId: uid });
    const [change] = applyTrackedShifts({
      people: [person, player],
      bonds: [{ name: person.name, shift: -1, reason: 'stood up' }],
      worldPace: worldBondPace(world.ai),
      stance: storyStanceOf(world),
      moment: false
    });
    await db.characters.update(person.id, { memories, ...(change?.relationships ? { relationships: change.relationships } : {}), updatedAt: now });
  }
  return missed.length;
}

/**
 * Go to a plan: the chapter closes as any chapter does, and the next opens on that day, at that
 * place, with the two of them there. Returns the new chapter, or null when it could not.
 */
export async function goToInvite(world: World, messageId: string, turnOver: (nextDay: number) => Promise<Episode | null>): Promise<Episode | null> {
  const message = await db.messages.get(messageId);
  if (!message?.invite || message.invite.status !== 'yes') return null;
  const [person, player, places] = await Promise.all([
    db.characters.get(message.characterId),
    db.characters.where('worldId').equals(world.id).filter((c) => c.isPlayer).first(),
    db.locations.where('worldId').equals(world.id).toArray()
  ]);
  if (!person || !player) return null;
  const { what, where, day } = message.invite;
  const next = await turnOver(day);
  if (!next) return null;
  const place = where ? findPlaceByName(where, places) : undefined;
  if (place) await setScenePlace(next.id, place.id);
  else if (where) await db.episodes.update(next.id, { location: where, locationId: null, title: where });
  const stored = (await db.episodes.get(next.id)) ?? next;
  const meet = `${player.name.trim() || 'The player'} meets ${person.name.trim()} here for ${what}, as they planned by text.`;
  await db.episodes.update(next.id, {
    castIds: [player.id, person.id],
    directions: [...(stored.directions ?? []), { id: uid(), text: meet, createdAt: Date.now() }],
    updatedAt: Date.now()
  });
  await db.messages.update(messageId, { invite: { ...message.invite, status: 'played' } });
  if (message.invite.eventId) await db.calendarEvents.update(message.invite.eventId, { status: 'played', updatedAt: Date.now() });
  return (await db.episodes.get(next.id)) ?? null;
}
