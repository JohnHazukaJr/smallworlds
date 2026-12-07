import type { StoryStance } from '../types';

/** Injected into the scene writer, season handoff, and flesh so stance is not only a Shape: tag. */
export function stancePlaybook(stance: StoryStance): string {
  switch (stance) {
    case 'wander':
      return (
        'Story stance: wander. Play lives in place and people. ' +
        'Do not invent a plot clock, ticking crisis, or a pressure that will not wait. ' +
        'When things go quiet, people here have their own errands, news, and small troubles, ' +
        'and they bring them up, ask for help, or pull the player along.'
      );
    case 'intimate':
      return (
        'Story stance: intimate. Situation is who the player is with — relationship, conversation, attention. ' +
        'Do not invent a crisis to justify the moment. ' +
        'When the moment runs dry, the other person moves it along: they confide, tease, test, decide, or suggest what to do next.'
      );
    case 'sandbox':
      return (
        'Story stance: sandbox. Discover in play. Do not invent a plot or demand tension every turn. ' +
        'The world is still alive: people pursue what they want, and earlier choices have consequences that show up in time.'
      );
    default:
      return (
        'Story stance: longform. A through-line is welcome. ' +
        'Do not demand a crisis or ticking clock every turn, but do not let the through-line stall: ' +
        'when the scene idles, push an open thread toward a turn or let a consequence land.'
      );
  }
}
