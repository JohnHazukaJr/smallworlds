import { parseSpeakSegments } from '../ai/dialogueFormat';

/** What is said aloud in someone's line, without what they do meanwhile. */
export function spokenIn(text: string): string {
  const parts = parseSpeakSegments(text);
  const said = parts.filter((p) => p.kind === 'speech');
  // Without quotes, whatever isn't marked as an action is what they say.
  return (said.length ? said : parts.filter((p) => p.kind === 'plain')).map((p) => p.text.replace(/\*/g, '')).join(' ').trim();
}

/** How long it takes to say this in seconds, unhurried, with a breath after each sentence. */
export function sayingSeconds(said: string): number {
  if (!said) return 0;
  const breaths = said.match(/[.!?…]+(?=\s|$)/g)?.length ?? 0;
  return 0.4 + said.length * 0.06 + breaths * 0.2;
}
