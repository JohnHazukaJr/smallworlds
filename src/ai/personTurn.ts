import type { ComposeMode, TurnBeat } from '../types';
import { withoutMeta } from './metaLeak';

/**
 * One person's own turn: a short call that sees only their card, what is public in the
 * story, and what the player just said or did. The narrator then sets the line in the scene.
 * Keeping each person apart is what keeps them individuals and keeps their secrets theirs.
 */
export interface PersonTurnInput {
  /** Their card, as the scene writer would see it. Nobody else's. */
  card: string;
  name: string;
  playerName: string;
  worldTitle: string;
  place: string;
  /** Others in the room, by name. */
  others: string[];
  /** The recent story, oldest first. */
  story: string[];
  mode: ComposeMode;
  move: string;
  /** What the planner decided happens this turn. */
  happens?: string;
  /** What the planner has this person do or get at this turn, in a few words. */
  does?: string;
  /** They have never met the player: no name, no history, nothing but what is said in front of them. */
  stranger?: boolean;
  /** What they could know of the story so far: the world, the place, what they were told (see storyBrief). */
  brief?: string;
}

export function personTurnPrompt(input: PersonTurnInput): { system: string; user: string } {
  const who = input.stranger ? 'the person in front of you' : input.playerName || 'the player';
  const said = input.stranger ? 'The person in front of you' : input.playerName || 'They';
  const system = [
    `You are ${input.name}, a person in the story "${input.worldTitle}". Who you are:`,
    '',
    input.card,
    '',
    'Be yourself in this moment: your own voice, wants, and mood, and what is in front of you.',
    `- Take in what ${who} just said or did and respond the way a person would: react, agree or argue, tell your own news or what you think, joke, offer, or get on with what you are doing. Their words are answered, not said back.`,
    `- What ${who} says is taken at face value, and it is their answer. When they bring up something new, the talk goes with them. You ask something once: an answer, a shrug, a refusal, a joke, a change of subject, or a lie settles it. You may notice, and it can colour how you feel, but then you let it go, with no more hints or jokes about it, unless something new gives you a fresh reason.`,
    input.stranger ? `- You have never met ${who} and do not know their name.` : '',
    '- You know only what your card and the story so far say, and what you have seen and heard yourself.',
    `- Write only your own words and actions: never ${who}'s, nobody else's, and no description of the room.`,
    '',
    'Reply in this form and nothing else: what you say, as you would actually say it (usually a sentence or a few), in double quotes, and up to two short actions in *asterisks*, written without "I" or your name (*sets the mug down*). If you would say nothing, give only the action.'
  ].join('\n');
  const move = input.mode === 'continue' && !input.move.trim()
    ? `Nobody has said anything new; the moment carries on.`
    : input.mode === 'steer'
      ? `This just happened: ${input.move.trim()}`
      : `${said}: ${input.move.trim()}`;
  const user = [
    input.brief?.trim() ? `What you know of the story so far:\n${input.brief.trim()}` : '',
    `Where: ${input.place || 'here'}.${input.others.length > 0 ? ` Also here: ${input.others.join(', ')}.` : ''}`,
    `What you have seen and heard so far (most recent last):\n${input.story.length > 0 ? input.story.join('\n\n') : '(you have only just arrived)'}`,
    `Now: ${move}`,
    input.does?.trim()
      ? `What you mean to do now: ${input.does.trim()}`
      : input.happens ? `What happens next, broadly: ${input.happens}` : '',
    `What do you, ${input.name}, say and do?`
  ].filter(Boolean).join('\n\n');
  return { system, user };
}

/** The story as a person heard it: their own lines marked as theirs, so they know what they already said and asked. */
export function asHeardBy(lines: string[], name: string): string[] {
  const n = name.trim();
  if (!n) return lines;
  const mine = new RegExp(`(^|\\n)${n.replace(/[.*+?^${}()|[\]\\]/g, '\\/** Words that only turn up when someone is talking, not in a stage direction. */')}:`, 'g');
  return lines.map((line) => line.replace(mine, `$1You (${n}):`));
}

/** Words that only turn up when someone is talking, not in a stage direction. */
const SPEECHY = /\b(?:I|I'm|I'll|I've|I'd|me|my|you|your|you're|we|us)\b|[?!]/;

/** The person's line as written, cleaned of name labels and tags. Empty when they hold back. */
export function cleanPersonLine(raw: string, name: string): string {
  let text = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const first = name.trim().split(/\s+/)[0] ?? '';
  const labels = [name.trim(), first].filter(Boolean).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (labels.length > 0) text = text.replace(new RegExp(`^(?:@|\\*\\*)?(?:${labels.join('|')})(?:\\*\\*)?\\s*:\\s*(?:\\*\\*)?\\s*`, 'i'), '');
  text = withoutMeta(text.replace(/^@\S+\s*/, '')).trim();
  if (/^\(?\s*(nothing|silence|says nothing)\s*\)?\.?$/i.test(text)) return '';
  // Speech left out of quotes: text outside *actions*, and "actions" that talk ("*Aye, I was…*"),
  // are what they say.
  if (!/["“”]/.test(text)) {
    const actions: string[] = [];
    const said: string[] = [];
    for (const m of text.matchAll(/\*([^*]+)\*|([^*]+)/g)) {
      const part = (m[1] ?? m[2] ?? '').trim();
      if (!part) continue;
      if (m[1] != null && !SPEECHY.test(part)) actions.push(part);
      else said.push(part);
    }
    if (said.length > 0) text = [actions[0] ? `*${actions[0]}*` : '', `"${said.join(' ')}"`].filter(Boolean).join(' ');
  }
  return text.slice(0, 600).trim();
}

const norm = (s: string) => s.toLowerCase().replace(/[“”"’']/g, '').replace(/\s+/g, ' ').trim();

/**
 * The lines are theirs: a beat that carries a person's own words is credited to them, even when
 * the narrator tagged it to someone else.
 */
export function creditPersonLines(
  beats: TurnBeat[],
  lines: Array<{ id: string; name: string; kind: 'cast' | 'guest'; line: string }>
): TurnBeat[] | null {
  let changed = false;
  let out = beats.map((b) => ({ ...b }));
  for (const person of lines) {
    const spoken = [...person.line.matchAll(/["“]([^"”]+)["”]/g)].map((m) => norm(m[1])).find((s) => s.length >= 12);
    if (!spoken) continue;
    const key = spoken.slice(0, 40);
    const carrying = out.filter((b) => b.role === 'character' && norm(b.text).includes(key));
    const beat = carrying.find((b) => b.speakerId === person.id) ?? carrying[0];
    if (!beat) continue;
    if (beat.speakerId !== person.id) {
      beat.speakerId = person.id;
      beat.kind = person.kind;
      beat.name = person.name;
      changed = true;
    }
    // The same words in someone else's beat are a copy: they lose the speech, keep their actions.
    for (const copy of carrying) {
      if (copy === beat) continue;
      const kept = copy.text.replace(/["“][^"”]+["”]/g, (q) => (norm(q).includes(key) ? '' : q)).replace(/\s{2,}/g, ' ').trim();
      copy.text = kept;
      changed = true;
    }
    out = out.filter((b) => b.role !== 'character' || b.text.trim());
  }
  return changed ? out : null;
}

/** The narrator's instruction for lines the people already chose. */
export function personLinesCue(lines: Array<{ name: string; line: string }>): string {
  if (lines.length === 0) return '';
  const said = lines.map((l) => `${l.name}: ${l.line}`).join('\n');
  return [
    'These people have already chosen what they say and do this turn:',
    said,
    'Put each line in that person\'s @ beat, word for word (their *actions* may move into narration). ' +
      'Write the narration around them: what people do, what happens, how the scene moves. Nobody else here speaks unless a word is truly needed.'
  ].join('\n');
}
