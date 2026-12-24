/**
 * What people react to a message with: any emoji, kept as itself. The six quick ones are all there is in
 * a chat with someone under 18. They were once all there was, so older messages hold their names. Pure.
 */
export const REACTIONS = ['❤️', '😂', '👍', '😮', '😢', '🔥'];
/** What the quick ones are called, aloud and in older messages. */
const NAMES = ['heart', 'laugh', 'thumbs up', 'wow', 'sad', 'fire'];
const SAID = [/heart|love/, /laugh|haha|lol/, /thumb|like/, /wow/, /sad|cry/, /fire/];

const PICTURE = '\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})*';
const EMOJI = new RegExp(`\\p{RI}{2}|${PICTURE}(?:\\u200D${PICTURE})*`, 'u');
const bare = (emoji: string) => emoji.replace(/\uFE0F/g, '');

/** The first emoji in what was typed or tagged, or the quick one a word stands for. */
export function readReaction(said: string, quickOnly = false): string | undefined {
  const emoji = EMOJI.exec(said)?.[0];
  if (!emoji) return REACTIONS[SAID.findIndex((word) => word.test(said.toLowerCase()))];
  const quick = REACTIONS.find((r) => bare(r) === bare(emoji));
  return quick ?? (quickOnly ? undefined : emoji);
}

/** The emoji of a reaction, however it was kept. */
export const reactionFace = (reaction: string): string => REACTIONS[NAMES.findIndex((n) => n.split(' ')[0] === reaction)] ?? reaction;

/** A reaction as it is read out. */
export const reactionName = (reaction: string): string => NAMES[REACTIONS.indexOf(reactionFace(reaction))] ?? reaction;
