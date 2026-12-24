/**
 * Messages (beta): story posts, the 24-hour kind. When a chapter ends, people in the player's
 * phone who were elsewhere may post about what they did (the wrap's offscreen beats), in their
 * own voice. One writing call a chapter. Never sexual, whatever the switches say. Posts are
 * rows in `messages` under FEED_ID, and what someone posted becomes their memory.
 */
import { db, uid } from '../db';
import { FEED_ID, POST_DAYS, bothAdults, messageContacts, photoAllowed } from '../messaging';
import { addMemories } from '../npcMemory';
import type { Character, MessagingMedium, OffscreenBeat, TextMessage, World } from '../types';
import { sentNow } from '../storyTime';
import { messagesOf, presence } from './messages';
import { textLooksSexual, unfitForMinor } from './portrait';
import { utilityCall } from './utilityCall';

/** At most this many posts a chapter. */
export const POSTS_MAX = 3;

const clip = (s: string | undefined, n: number) => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** Only a phone or a comm has a feed. */
export function hasFeed(medium: MessagingMedium | undefined): boolean {
  return !medium || medium.style === 'phone' || medium.style === 'terminal';
}

/** Who may post: in the player's phone, not in the chapter that just ended, and with something they did. */
export function postersFrom(beats: OffscreenBeat[], contacts: Character[], castIds: string[]): { person: Character; did: string }[] {
  return beats
    .map((b) => ({ person: contacts.find((c) => c.id === b.characterId), did: b.did.trim() }))
    .filter((p): p is { person: Character; did: string } => !!p.person && !!p.did && !castIds.includes(p.person.id));
}

/** The prompt for a chapter's posts. Pure. */
export function storiesPrompt(world: World, people: { person: Character; did: string }[], medium: MessagingMedium): { system: string; user: string } {
  return {
    system:
      `People in a story world post short stories on their ${medium.style === 'terminal' ? 'feeds' : 'phones'}, the kind that last a day. ` +
      `From what each person did today, write up to ${POSTS_MAX} posts in all, only for those who would post it. Many would not: ` +
      `a quiet person, a private thing, something they would hide. An empty list is fine.\n` +
      `- caption: what they write on it, in their own way of typing. Short. Can be a joke, a mood, a few words, a tag, nothing explained.\n` +
      `- photo: what the picture shows, one plain sentence a stranger could picture (a selfie, the view, the food, friends), ` +
      `naming only people in it; or "" for words only.\n` +
      `Posts are public: never anything sexual or revealing, never a secret, nothing they would not want everyone they know to see.\n` +
      `{"posts":[{"name":"","caption":"","photo":""}]}`,
    user: [
      `World: ${world.title}\n${clip(world.line, 300)}`,
      ...people.map(({ person, did }) =>
        `${person.name.trim()}${person.age?.trim() ? `, ${person.age.trim()}` : ''}: ${clip(did, 240)}\n` +
        `  Types: ${clip(person.textVoice, 160) || 'their own way'}`)
    ].join('\n\n')
  };
}

/** The model's posts, made safe: known names only, nothing sexual, nothing unfit for a minor where one is in it. */
export function readPosts(
  raw: Record<string, unknown>,
  people: { person: Character; did: string }[],
  player: Character | undefined,
  characters: Character[]
): { person: Character; caption: string; photo: string }[] {
  const list = Array.isArray(raw.posts) ? raw.posts as Record<string, unknown>[] : [];
  const out: { person: Character; caption: string; photo: string }[] = [];
  for (const p of list) {
    const name = typeof p?.name === 'string' ? p.name.trim().toLowerCase() : '';
    const found = people.find(({ person }) => person.name.trim().toLowerCase() === name
      || person.name.trim().split(/\s+/)[0].toLowerCase() === name)?.person;
    if (!found || out.some((o) => o.person.id === found.id)) continue;
    const caption = clip(typeof p.caption === 'string' ? p.caption : '', 200);
    let photo = clip(typeof p.photo === 'string' ? p.photo : '', 240);
    const adult = bothAdults(found, player);
    const unfit = (t: string) => textLooksSexual(t) || (!adult && unfitForMinor(t));
    if (unfit(caption)) continue;
    if (photo && (unfit(photo) || !photoAllowed(photo, found, player, characters))) photo = '';
    if (!caption && !photo) continue;
    out.push({ person: found, caption, photo });
    if (out.length >= POSTS_MAX) break;
  }
  return out;
}

let drafting = false;

/**
 * After a chapter ends: posts from people elsewhere, about what they did. Once a chapter; posts
 * from before yesterday are taken down first. Returns how many went up.
 */
export async function draftStories(worldId: string): Promise<number> {
  if (drafting) return 0;
  drafting = true;
  try {
    const world = await db.worlds.get(worldId);
    if (!world || !hasFeed(world.messaging)) return 0;
    const { episode, previous } = await presence(world);
    if (!episode || !previous?.wrap?.offscreen?.length) return 0;
    const [characters, messages] = await Promise.all([
      db.characters.where('worldId').equals(worldId).toArray(), messagesOf(worldId)
    ]);
    const sent = await sentNow(worldId);
    const today = sent.storyDay ?? 0;
    const posts = messages.filter((m) => m.characterId === FEED_ID && m.post);
    const old = posts.filter((m) => m.storyDay == null || today - m.storyDay > POST_DAYS).map((m) => m.id);
    if (old.length) {
      await db.messages.bulkDelete(old);
      await db.messagePhotos.bulkDelete(old);
    }
    if (posts.some((m) => m.post?.episodeId === episode.id)) return 0;
    const people = postersFrom(previous.wrap.offscreen, messageContacts(characters, messages), previous.castIds ?? []);
    if (!people.length) return 0;
    const player = characters.find((c) => c.isPlayer);
    const medium = world.messaging;
    const { system, user } = storiesPrompt(world, people, medium ?? { name: 'Messages', verb: 'text', style: 'phone', note: '' });
    const raw = await utilityCall<Record<string, unknown>>({
      world, system, user, maxTokens: 600, timeoutMs: 60_000, job: 'wrap', create: 'write'
    });
    const made = readPosts(raw, people, player, characters);
    const now = Date.now();
    const rows: TextMessage[] = made.map((p, i) => ({
      id: uid(), worldId, characterId: FEED_ID, senderId: p.person.id, from: 'them', text: p.caption,
      createdAt: now + i, ...sent, storyDay: today, read: true, post: { episodeId: episode.id },
      ...(p.photo ? { photo: { shows: p.photo } } : {})
    }));
    if (!rows.length) return 0;
    await db.messages.bulkAdd(rows);
    // What they posted is something they did: they can bring it up.
    for (const p of made) {
      const stored = (await db.characters.get(p.person.id))?.memories ?? p.person.memories;
      const said = [p.photo ? `a photo of ${p.photo}` : '', p.caption ? `"${p.caption}"` : ''].filter(Boolean).join(' captioned ');
      const memories = addMemories(stored, [{ text: `Posted a story: ${said}.`, salience: 1, via: 'text' }], {
        episodeId: episode.id, now, day: today, makeId: uid
      });
      await db.characters.update(p.person.id, { memories, updatedAt: now });
    }
    return rows.length;
  } finally {
    drafting = false;
  }
}

/** The player looked at a post. */
export async function markPostSeen(message: TextMessage): Promise<void> {
  if (message.post && !message.post.seen) await db.messages.update(message.id, { post: { ...message.post, seen: true } });
}
