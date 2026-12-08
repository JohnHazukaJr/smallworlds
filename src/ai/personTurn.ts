import type { ComposeMode, TurnBeat } from '../types';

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
  /** They have never met the player: no name, no history, nothing but what is said in front of them. */
  stranger?: boolean;
}

export function personTurnPrompt(input: PersonTurnInput): { system: string; user: string } {
  const who = input.stranger ? 'the person in front of you' : input.playerName || 'the player';
  const said = input.stranger ? 'The person in front of you' : input.playerName || 'They';
  const system = [
    `You are ${input.name}, a person in the story "${input.worldTitle}". Who you are:`,
    '',
    input.card,
    '',
    'Answer as yourself, the way you would on an ordinary day: in your own voice, about what is actually in front of you.',
    `- Respond to what ${who} just said or did, as you would. What they say or choose is their answer: take it and get on with things.`,
    input.stranger
      ? `- You have never met ${who}. You do not know their name or anything about them, only what they say and do in front of you.`
      : '',
    '- You know only what your card says and what you have seen and heard yourself.',
    `- You do not need anything from ${who} unless your card gives you a reason. Most of the time you just say your piece; if you do ask something, you ask it once.`,
    '- One to three short sentences, the way you would actually say them.',
    `- Write only your own words and actions: never ${who}'s, nobody else's, and no description of the room.`,
    '',
    'Reply in this form and nothing else: what you say in double quotes, and at most one short action in *asterisks*, written without "I" or your name (*sets the mug down*). If you would say nothing, give only the action.'
  ].join('\n');
  const move = input.mode === 'continue' && !input.move.trim()
    ? `Nobody has said anything new; the moment carries on.`
    : input.mode === 'steer'
      ? `This just happened: ${input.move.trim()}`
      : `${said}: ${input.move.trim()}`;
  const user = [
    `Where: ${input.place || 'here'}.${input.others.length > 0 ? ` Also here: ${input.others.join(', ')}.` : ''}`,
    `What you have seen and heard so far (most recent last):\n${input.story.length > 0 ? input.story.join('\n\n') : '(you have only just arrived)'}`,
    `Now: ${move}`,
    input.happens ? `What happens next, broadly: ${input.happens}` : '',
    `What do you, ${input.name}, say and do?`
  ].filter(Boolean).join('\n\n');
  return { system, user };
}

/** Words that only turn up when someone is talking, not in a stage direction. */
const SPEECHY = /\b(?:I|I'm|I'll|I've|I'd|me|my|you|your|you're|we|us)\b|[?!]/;

/** The person's line as written, cleaned of name labels and tags. Empty when they hold back. */
export function cleanPersonLine(raw: string, name: string): string {
  let text = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const first = name.trim().split(/\s+/)[0] ?? '';
  const labels = [name.trim(), first].filter(Boolean).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (labels.length > 0) text = text.replace(new RegExp(`^(?:@|\\*\\*)?(?:${labels.join('|')})(?:\\*\\*)?\\s*:\\s*(?:\\*\\*)?\\s*`, 'i'), '');
  text = text.replace(/^@\S+\s*/, '').trim();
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
  const out = beats.map((b) => ({ ...b }));
  for (const person of lines) {
    const spoken = [...person.line.matchAll(/["“]([^"”]+)["”]/g)].map((m) => norm(m[1])).find((s) => s.length >= 12);
    if (!spoken) continue;
    const key = spoken.slice(0, 40);
    const beat = out.find((b) => b.role === 'character' && norm(b.text).includes(key));
    if (!beat || beat.speakerId === person.id) continue;
    beat.speakerId = person.id;
    beat.kind = person.kind;
    beat.name = person.name;
    changed = true;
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
      'Write the narration around them: what happens, what the player notices, how the scene moves. Nobody else here speaks unless a word is truly needed.'
  ].join('\n');
}
