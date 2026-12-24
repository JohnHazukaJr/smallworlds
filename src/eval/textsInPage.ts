/**
 * Browser side of the texts eval (scripts/eval-texts.mjs): plays each chat in textChats.ts through the
 * app's real reply code against a real database, then has a judge read it. It calls only what older
 * versions of the app have too, so the same file can run on a copy of one of them.
 * What a message is besides words is written as MARKS in textChats.ts reads it.
 *
 * Not imported by the app.
 */
import { onTokenUsage, streamChat, type TokenUsage } from '../ai/client';
import { createGroup, replyInGroup, sendToGroup } from '../ai/groupChat';
import { maybeTextFirst, replyAsMessage, sendMessage } from '../ai/messages';
import { extractJson } from '../ai/utilityCall';
import { beatsToProse } from '../ai/beatProtocol';
import { db, uid } from '../db';
import { DEFAULT_MEDIUM } from '../messaging';
import { createWorld, emptyCharacter } from '../worldOps';
import type { TextMessage, Turn, TurnBeat, World } from '../types';
import { installProvider, type EvalConfig } from './runInPage';
import {
  LAST_NIGHT, TEXT_CAST, TEXT_CHATS, TEXT_DIMENSIONS, TEXT_WORLD, TONIGHT, judgeTexts, measure,
  type TextChat, type TextMeasures, type TextScores, type TextTurn
} from './textChats';

export interface TextChatResult {
  id: string;
  title: string;
  turns: TextTurn[];
  /** How the app said each of them types. */
  styles: Record<string, string>;
  measures: TextMeasures;
  scores?: TextScores;
  worst?: string;
  error?: string;
}

/** A message, with what the older versions of the app do not have. */
type Marked = TextMessage & Partial<Record<'voice' | 'unsent', unknown>> & { quote?: { text: string }; reactions?: { by: string; emoji: string }[] };

const firstNameOf = (key: string) => TEXT_CAST.find((p) => p.key === key)!.name.split(' ')[0];

/** The town, last night at the lake, tonight in the kitchen, and what the chat already holds. */
async function seed(chat: TextChat, styles: Record<string, string>): Promise<{ world: World; idOf: Map<string, string> }> {
  const world = await createWorld({ title: TEXT_WORLD.title, line: TEXT_WORLD.line, bible: TEXT_WORLD.bible, premise: TEXT_WORLD.premise });
  const player = (await db.characters.where('worldId').equals(world.id).first())!;
  await db.characters.update(player.id, { ...TEXT_WORLD.player });
  const idOf = new Map([['player', player.id]]);
  for (const p of TEXT_CAST) {
    const c = emptyCharacter(world.id, {
      name: p.name, age: p.age, role: p.role, summary: p.summary, speechStyle: p.speechStyle, exampleLines: p.exampleLines, traits: p.traits,
      lifeNow: p.lifeNow, relationships: [{ targetId: player.id, ...p.tie }], textVoice: styles[p.key] ?? '',
      // Only who this chat is with can write.
      inPhone: chat.with.includes(p.key)
    });
    await db.characters.add(c);
    idOf.set(p.key, c.id);
  }
  for (const p of TEXT_CAST) {
    if (!p.knows) continue;
    const others = p.knows.map(([key, kind, note]) => ({ targetId: idOf.get(key)!, kind, note }));
    await db.characters.update(idOf.get(p.key)!, { relationships: [{ targetId: player.id, ...p.tie }, ...others] });
  }

  const tonight = (await db.episodes.where('worldId').equals(world.id).first())!;
  const began = Date.now() - 3_600_000;
  const lastNightId = uid();
  await db.episodes.add({
    ...tonight, id: lastNightId, status: 'ended', number: 1, title: LAST_NIGHT.place, location: LAST_NIGHT.place, castIds: [player.id, idOf.get(LAST_NIGHT.with)!],
    storyDay: LAST_NIGHT.day, storyDayEnd: LAST_NIGHT.day, clock: 23 * 60 + 30, wrap: { recap: LAST_NIGHT.recap, beats: [], guestEffects: [] }, createdAt: began
  } as typeof tonight);
  await db.episodes.update(tonight.id, {
    number: 2, location: TONIGHT.place, castIds: [player.id, idOf.get(TONIGHT.with)!], storyDay: TONIGHT.day, storyDayEnd: null, clock: TONIGHT.clock, createdAt: began + 1_800_000
  } as Partial<typeof tonight>);
  await db.worlds.update(world.id, { messaging: DEFAULT_MEDIUM, calendar: { ...world.calendar!, currentDay: TONIGHT.day } });

  const scene = async (episodeId: string, from: number, s: typeof LAST_NIGHT | typeof TONIGHT, clock: number) => {
    const seenBy = [player.id, idOf.get(s.with)!];
    await db.turns.bulkAdd(s.lines.map((line, i): Turn => {
      const base = { id: uid(), episodeId, worldId: world.id, createdAt: from + i, seenBy, at: { day: s.day, clock: clock - s.lines.length + i } };
      if (!('who' in line) || !line.who) return { ...base, role: 'user', mode: 'act', text: line.text } as Turn;
      const beats: TurnBeat[] = [{ role: 'character', text: line.text, speakerId: idOf.get(line.who)!, kind: 'cast', name: TEXT_CAST.find((p) => p.key === line.who)!.name }];
      return { ...base, role: 'narrator', mode: null, text: beatsToProse(beats), beats } as Turn;
    }));
    await db.continuity.bulkAdd(s.facts.map((text, i) => ({
      id: uid(), worldId: world.id, seasonId: world.activeSeasonId!, episodeId, text, source: 'auto' as const, knownBy: [idOf.get(s.with)!], createdAt: from + 100 + i
    })));
  };
  await scene(lastNightId, began + 1000, LAST_NIGHT, 23 * 60 + 30);
  await scene(tonight.id, began + 1_801_000, TONIGHT, TONIGHT.clock);

  const id = idOf.get(chat.with[0])!;
  await db.messages.bulkAdd((chat.history ?? []).map(([from, day, clock, text], i): TextMessage => ({
    id: uid(), worldId: world.id, characterId: id, from: from === 'player' ? 'player' : 'them', text, storyDay: day, storyClock: clock, read: true,
    // Each before the scene it came before.
    createdAt: began - 600_000 + i * 1000 + (day >= LAST_NIGHT.day ? 700_000 : 0)
  })));
  return { world: (await db.worlds.get(world.id))!, idOf };
}

async function play(chat: TextChat, styles: Record<string, string>): Promise<{ turns: TextTurn[]; styles: Record<string, string> }> {
  const { world, idOf } = await seed(chat, styles);
  const group = chat.with.length > 1 ? await createGroup(world, 'Saturday', chat.with.map((k) => idOf.get(k)!)) : null;
  const chatId = group ?? idOf.get(chat.with[0])!;
  const nameOf = (m: TextMessage) => firstNameOf([...idOf].find(([, id]) => id === (m.senderId ?? m.characterId))![0]);
  const inChat = async () => (await db.messages.where('worldId').equals(world.id).sortBy('createdAt')).filter((m) => m.characterId === chatId);
  const turns: TextTurn[] = [];
  for (const sent of chat.turns.length ? chat.turns : [[]]) {
    const had = new Set((await inChat()).map((m) => m.id));
    for (const words of sent) await (group ? sendToGroup(world, group, words) : sendMessage(world, chatId, words));
    const began = performance.now();
    let error: string | undefined;
    try {
      if (!sent.length) await maybeTextFirst(world.id);
      else if (group) await replyInGroup({ world, groupId: group });
      else await replyAsMessage({ world, characterId: chatId });
    } catch (e) {
      error = String((e as Error)?.message ?? e);
    }
    const now: Marked[] = (await inChat()).filter((m) => !had.has(m.id));
    const mine = now.filter((m) => m.from === 'player').at(-1) as (TextMessage & { quiet?: { seen: boolean; why?: string; until?: { day: number; clock?: number } } }) | undefined;
    const q = mine?.quiet;
    const reacted = [...(mine?.reaction ? [mine.reaction] : []), ...now.flatMap((m) => (m.reactions ?? []).map((r) => `${nameOf({ senderId: r.by } as TextMessage)} ${r.emoji}`))];
    turns.push({
      sent, ms: Math.round(performance.now() - began), ...(error ? { error } : {}),
      got: now.filter((m) => m.from === 'them').map((m) => ({
        who: nameOf(m), text: [
          m.quote ? `[re: ${m.quote.text.slice(0, 40)}]` : '', m.voice ? '[voice]' : '', m.photo ? `[photo: ${m.photo.shows}]` : '', m.text,
          m.invite ? `[invite: ${m.invite.what} · ${m.invite.where} · ${m.invite.when}]` : '', m.unsent ? '[unsent]' : ''
        ].filter(Boolean).join(' ')
      })),
      ...(reacted.length ? { reaction: reacted.join(', ') } : {}),
      ...(q ? { quiet: q.until ? `${q.seen ? 'read' : 'not seen'}, answers later${q.why ? `: ${q.why}` : ''}` : 'left on read' } : {})
    });
  }
  const written = await Promise.all(chat.with.map(async (k) => [k, (await db.characters.get(idOf.get(k)!))?.textVoice ?? ''] as const));
  return { turns, styles: Object.fromEntries(written) };
}

/** Every chat at once, on one pair of models. `styles`: how people type, when it is not to be written anew. */
export async function runTexts(ids: string[], cfg: EvalConfig, styles: Record<string, string> = {}): Promise<{ results: TextChatResult[]; usage: Record<string, TokenUsage & { calls: number }> }> {
  const provider = installProvider(cfg);
  const usage: Record<string, TokenUsage & { calls: number }> = {};
  const stop = onTokenUsage((e) => {
    const row = usage[e.model] ??= { calls: 0, input: 0, output: 0, cachedInput: 0 };
    row.calls += 1;
    row.input += e.input;
    row.output += e.output;
    row.cachedInput += e.cachedInput;
  });
  const results = await Promise.all(TEXT_CHATS.filter((c) => ids.includes(c.id)).map(async (chat): Promise<TextChatResult> => {
    const base = { id: chat.id, title: chat.title };
    try {
      const played = await play(chat, styles);
      const result: TextChatResult = { ...base, ...played, measures: measure(chat, played.turns) };
      if (cfg.noJudge || !played.turns.some((t) => t.got.length)) return result;
      const { system, user } = judgeTexts(chat, played.turns);
      try {
        const { text } = await streamChat({
          provider, model: cfg.judgeModel, system, messages: [{ role: 'user', content: user }], maxTokens: 1000, temperature: 0, job: 'utility', thinking: false
        });
        const raw = extractJson<{ scores?: Record<string, unknown>; worst?: unknown }>(text);
        return {
          ...result, worst: String(raw?.worst ?? ''),
          scores: Object.fromEntries(TEXT_DIMENSIONS.map((d) => [d, Number(raw?.scores?.[d]) || 0])) as TextScores
        };
      } catch (e) {
        // The chat itself is still there to read.
        return { ...result, worst: `(not judged: ${String((e as Error)?.message ?? e)})` };
      }
    } catch (e) {
      return { ...base, turns: [], styles: {}, measures: measure(chat, []), error: String((e as Error)?.message ?? e) };
    }
  }));
  stop();
  return { results, usage };
}

export const textChatIds = () => TEXT_CHATS.map((c) => c.id);
