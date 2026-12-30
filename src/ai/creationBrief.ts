import type { World } from '../types';

/**
 * How everything in a new world is written: its text, its people, its places. One short brief
 * for every creation step. A rule belongs here or in one step's prompt, never in both.
 */
export function creationBrief(world: Pick<World, 'ai'> | null | undefined, opts: {
  /** The step plans what lies ahead, so the rule against telling it does not apply. */
  ahead?: boolean;
} = {}): string {
  const notes = world?.ai.contentNotes?.trim();
  return [
    '## How to write it',
    '- The author\'s idea decides. Use what they wrote as they wrote it, and fill gaps with what is most natural for that idea, not what is most dramatic.',
    '- Write plain facts a scene can use, the way you would tell a friend about a real place or person. No sayings, no poetic images, no summing-up lines.',
    '- Most people are ordinary and most lives are fine: work, school, money, friends, crushes, hobbies. A dark secret, a tragic past, or a feud is there only because the idea calls for it.',
    opts.ahead ? '' : '- Everything is as it stands on the day the story opens, or has reached. What comes after is played, so never tell it: who becomes a friend, who comes to trust whom, what is found out. Where the protagonist has only just arrived, nobody has met them yet.',
    '- When the idea is built on a story that already exists, that story happened here, and everyone knows what was public of it. Its places, rules, people and things are as it left them and as the years since would have made them, each person at the age they would be now. New ones fit in beside them. Never retell its plot, and leave out what you are not sure of.',
    '- People fit their place, age, and time. Ethnicity, faith, and identity come up when the author gives them or when they are part of that person\'s daily life. The cast is the people who would really be there, not a cross-section.',
    '- Everyone talks like someone of their age and upbringing. Nobody gets a dialect, an accent, or words from another language because of where the story is set or where their family is from, unless the author gives them one.',
    world?.ai.mature
      ? '- This is a private adult world for consenting adult readers. Where the idea is sexual, or an adult would be, say so in the same plain words as everything else: who wants whom, what they like, what goes on. Do not tone the idea down or hint at it. All of that is for adults: anyone under 18 is written as an ordinary kid or teenager with nothing sexual about them.'
      : world ? '- Keep it at a general-audience level: imply rather than depict.' : '',
    notes ? `- The author's own limits for this world: ${notes}` : ''
  ].filter(Boolean).join('\n');
}
