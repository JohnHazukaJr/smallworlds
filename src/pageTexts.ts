/**
 * Texts written in the story itself: "@Ada by text" on a page, or `I text Ada "on my way"` in the
 * player's own line. They are kept on their page. The phone has a copy of each, and the copy follows
 * the page: edited, rewritten, deleted, rewound or brought back, it is the same in both.
 */
import { beatsToProse, scenePiecesOf, validBeats } from './ai/beatProtocol';
import { withFamilyNames } from './ai/family';
import { unfitForMinor } from './ai/portrait';
import type { SceneSpeaker } from './ai/sceneReply';
import { onPaper, SENT_BY, sentInLine, sentTag, sentWords } from './ai/sentWords';
import { deleteMessages } from './chatMemory';
import { db, guardStorage, uid } from './db';
import { bothAdults, memoryDue, threadWith } from './messaging';
import { useSettings } from './store/settings';
import { isLater, storyNow } from './storyClock';
import type { Character, SentBy, TextMessage, Turn, World } from './types';
import { worldCalendar } from './worldOps';

/** How word is sent here, when what is sent on a page goes in the phone. Nothing while Messages is off, or before the world has settled how. */
export const sentByHere = (world: Pick<World, 'messaging'>): SentBy | undefined =>
  (useSettings.getState().messagesBeta && world.messaging ? SENT_BY[world.messaging.style] : undefined);

/** A letter in a world with phones is on the page only. */
const goesIn = (via: SentBy, by: SentBy) => via === by || (!onPaper(via) && !onPaper(by));

/** What a line of the player's sends. `texts`: what is on the phone, oldest first, for who "her" is. */
export function textedIn(
  line: Pick<Turn, 'text' | 'role' | 'mode' | 'asCharacterId' | 'createdAt'>, by: SentBy | undefined, people: Character[], texts: readonly TextMessage[]
): Turn['texted'] {
  if (!by || line.role !== 'user' || line.asCharacterId || !line.mode || !['speak', 'act', 'play'].includes(line.mode)) return undefined;
  const last = texts.filter((m) => !m.groupId && !m.post && m.createdAt < line.createdAt).at(-1)?.characterId;
  return sentInLine(line.text, by, people.filter((c) => !c.isPlayer && c.name.trim()), last);
}

/** `to`: whom it is with. Missing when the page has a name nobody goes by (any more). */
interface Sent { from: TextMessage['from']; to?: string; text: string }
const MAY_HAVE = /\bby\s+(?:text|message|letter|telegram)\b/i;

/** The messages on a page. */
function sentOn(turn: Turn, by: SentBy, speakers: SceneSpeaker[]): Sent[] {
  if (turn.role === 'user') return turn.texted?.to ? [{ from: 'player', to: turn.texted.to, text: turn.texted.text }] : [];
  if (turn.role !== 'narrator' || !(turn.beats?.some((b) => b.via) || MAY_HAVE.test(turn.text))) return [];
  return scenePiecesOf(turn, speakers)
    .flatMap((p) => (p.via && goesIn(p.via, by) ? [{ from: 'them' as const, to: p.speakerId, text: p.text.trim() }] : []));
}

/** What they wrote back on the phone to a message of the player's. */
function answersTo(message: TextMessage, all: TextMessage[]): string[] {
  const after = threadWith(all, message.characterId).filter((m) => m.createdAt > message.createdAt);
  const next = after.findIndex((m) => m.from === 'player' || m.fromTurn || m.first);
  return after.slice(0, next < 0 ? undefined : next).map((m) => m.id);
}

/** Bring the phone in step with a chapter's pages. Runs whenever they change, and does nothing when nothing did. */
export async function keepPageTexts(worldId: string, episodeId: string): Promise<void> {
  const [world, chapter] = await Promise.all([db.worlds.get(worldId), db.episodes.get(episodeId)]);
  const by = world && sentByHere(world);
  if (!world || !chapter || !by) return;
  const now = storyNow(chapter, worldCalendar(world));
  const gone = await guardStorage(() => db.transaction('rw', [db.messages, db.turns, db.characters], async () => {
    const lines = await db.turns.where('episodeId').equals(episodeId).sortBy('createdAt');
    const [all, people] = await Promise.all([
      db.messages.where('worldId').equals(worldId).sortBy('createdAt'), db.characters.where('worldId').equals(worldId).toArray().then(withFamilyNames)
    ]);
    const cast = new Map(people.filter((c) => !c.isPlayer).map((c) => [c.id, c]));
    const player = people.find((c) => c.isPlayer);
    const speakers: SceneSpeaker[] = [
      ...[...cast.values()].filter((c) => c.name.trim()).map((c) => ({ id: c.id, name: c.name.trim(), aliases: c.aliases, kind: 'cast' as const })),
      ...(chapter.guests ?? []).map((g) => ({ id: g.id, name: g.name.trim(), kind: 'guest' as const }))
    ];
    const pages = lines.map((t) => sentOn(t, by, speakers));
    // "I text my landlord": whoever writes back on the next page.
    for (const [i, t] of lines.entries()) {
      const back = new Set(pages[i + 1]?.flatMap((s) => (s.from === 'them' && s.to && cast.has(s.to) ? [s.to] : [])));
      if (!t.texted || t.texted.to || back.size !== 1) continue;
      t.texted = { ...t.texted, to: [...back][0] };
      pages[i] = sentOn(t, by, speakers);
      await db.turns.update(t.id, { texted: t.texted });
    }

    const copies = all.filter((m) => m.fromTurn);
    const here = new Set(lines.map((t) => t.id));
    const others = [...new Set(copies.flatMap((m) => (here.has(m.fromTurn!) ? [] : [m.fromTurn!])))];
    const kept = new Set((await db.turns.bulkGet(others)).flatMap((t) => (t ? [t.id] : [])));
    // With a page that is gone goes what was written back to it.
    const out = copies.filter((m) => !here.has(m.fromTurn!) && !kept.has(m.fromTurn!)).flatMap((m) => [m.id, ...(m.from === 'player' ? answersTo(m, all) : [])]);

    for (const [i, turn] of lines.entries()) {
      const left = copies.filter((m) => m.fromTurn === turn.id);
      const wanted = pages[i].flatMap((s) => {
        const who = cast.get(s.to ?? '');
        return who && (bothAdults(who, player) || !unfitForMinor(s.text)) ? [{ ...s, to: who.id }] : [];
      });
      const at = turn.at && isLater(turn.at, now) ? now : turn.at;
      const wentOn = lines.slice(i + 1);
      for (const [n, s] of wanted.entries()) {
        const same = left.findIndex((m) => m.from === s.from && m.characterId === s.to && m.text === s.text);
        const [had] = same < 0 ? [] : left.splice(same, 1);
        const createdAt = turn.createdAt + n;
        const answered = pages.slice(i + 1).some((p) => p.some((x) => x.from === 'them' && x.to === s.to)) || wentOn.some((t) => t.beats?.some((b) => b.speakerId === s.to));
        const silent = s.from === 'player' && !answered && wentOn.some((t) => t.role !== 'user')
          && !all.some((m) => m.from === 'them' && m.characterId === s.to && m.createdAt > createdAt);
        const is: Partial<TextMessage> = {
          createdAt, ...(at ? { storyDay: at.day, storyClock: at.clock } : {}),
          // Seen on the page, once the player has gone on from there.
          ...(s.from === 'player' || wentOn.some((t) => t.role === 'user') ? { read: true } : {}),
          // The page left it unanswered, so the answer comes on the phone (see answersDue).
          ...(silent && !had?.quiet && at ? { quiet: { seen: false, until: at } } : answered && had?.quiet ? { quiet: undefined } : {})
        };
        if (!had) {
          await db.messages.add({
            id: uid(), worldId, characterId: s.to, from: s.from, text: s.text, fromTurn: turn.id, createdAt, read: false,
            // What is said in the story may be answered there, or not at all: nobody was left waiting.
            ...(s.from === 'them' ? { letGo: true } : {}), ...is
          });
          if (cast.get(s.to)!.inPhone !== true) await db.characters.update(s.to, { inPhone: true, updatedAt: Date.now() });
          cast.get(s.to)!.inPhone = true;
        } else if (Object.entries(is).some(([k, v]) => JSON.stringify(had[k as keyof TextMessage]) !== JSON.stringify(v))) await db.messages.update(had.id, is);
      }
      // Somebody may go by another name than on an edited page: what the page still has as sent stays theirs.
      out.push(...left.filter((m) => !pages[i].some((s) => !s.to && s.text === m.text)).map((m) => m.id));
    }
    return out;
  }));
  if (gone.length) await deleteMessages(gone);
}

/** What a passage says without one of its messages, or nothing when that was all of it. Null when the message is not to be found there. */
export function withoutSent(turn: Turn, message: Pick<TextMessage, 'characterId' | 'text'>): { text: string; beats: Turn['beats'] } | null {
  if (turn.role === 'user') {
    const words = [...turn.text.matchAll(/[“"][^“”"]+[”"]/g)].map((m) => m[0]).find((q) => q.includes(message.text)) ?? message.text;
    const [before, ...after] = turn.text.split(words);
    if (!after.length) return null;
    const text = [before.trim(), after.join(words).trim()].filter(Boolean).join(' ');
    // "I text Ada", and nothing any more that was sent.
    return { text: text.split(/\s+/).length <= 6 && !/[.!?…\n]\s*\S/.test(text) ? '' : text, beats: undefined };
  }
  const beats = validBeats(turn);
  const at = beats?.findIndex((b) => b.via && b.speakerId === message.characterId && b.text.trim() === message.text) ?? -1;
  if (beats && at >= 0) {
    const left = beats.filter((_, i) => i !== at);
    return { text: beatsToProse(left), beats: left };
  }
  // An edited page has only its words: "Ada (by text): on my way", and each further text on a line of its own.
  const parts = turn.text.split(/\n[ \t]*\n/);
  for (const [i, part] of parts.entries()) {
    const label = /^([^\n:]{1,60}):[ \t]*/.exec(part);
    const via = label && sentTag(label[1])?.via;
    if (!via) continue;
    const own = part.slice(label[0].length);
    const units = onPaper(via) ? [own] : own.split('\n');
    const gone = units.findIndex((u) => sentWords(u.split('\n'), via).some((w) => !w.aside && w.text === message.text));
    if (gone < 0) continue;
    const left = units.filter((_, n) => n !== gone).join('\n').trim();
    parts[i] = left ? `${label[1]}: ${left}` : '';
    return { text: parts.filter((p) => p.trim()).join('\n\n'), beats: undefined };
  }
  return null;
}

/** Chats that went on in the story and that its latest page left alone: time for them to be remembered, like any chat. */
export async function pageChatsOver(worldId: string): Promise<string[]> {
  const all = await db.messages.where('worldId').equals(worldId).sortBy('createdAt');
  const due = [...new Set(all.filter((m) => m.fromTurn && !m.remembered).map((m) => m.characterId))].filter((id) => memoryDue(threadWith(all, id)));
  if (!due.length) return [];
  const chapter = (await db.episodes.where('worldId').equals(worldId).filter((e) => e.status === 'active').sortBy('createdAt')).at(-1);
  const pages = chapter ? await db.turns.where('episodeId').equals(chapter.id).toArray() : [];
  const latest = Math.max(0, ...pages.filter((t) => t.role !== 'user').map((t) => t.createdAt));
  return due.filter((id) => threadWith(all, id).at(-1)!.createdAt < latest);
}
