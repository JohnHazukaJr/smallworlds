import { createContext, Fragment, useContext, type ReactNode } from 'react';
import type { MessagingStyle, SentBy } from '../types';
import { cx } from './kit';

/** How this world sends word, and the way to its phone while there is one. */
export const SentContext = createContext<{ style: MessagingStyle; onOpen?: (personId: string) => void }>({ style: 'phone' });

/** A line of the player's that sends a message, taken apart: what is said around it, and whom it went to. */
export interface SentInLine { before: string; text: string; after: string; to?: string }

/** That line, whole: the message stands between the words around it. */
export function WithSent({ sent, words }: { sent: SentInLine; words: (text: string, part: number) => ReactNode }) {
  return (
    <>
      <Fragment key="before">{words(sent.before, 0)}</Fragment>{' '}
      <SentWords text={sent.text} mine personId={sent.to} />
      {sent.after && <Fragment key="after">{' '}{words(sent.after, 1)}</Fragment>}
    </>
  );
}

/** A message written in the story, the way it came: a bubble, a letter, a telegram. A tap opens the chat it is in. */
export function SentWords({ text, via, mine, personId, caret }: {
  text: string;
  /** Missing for the player's own: it goes the way word is sent here. */
  via?: SentBy;
  /** The player sent it. */
  mine?: boolean;
  /** Whose chat it is in. Missing for somebody the player has none with. */
  personId?: string;
  caret?: boolean;
}) {
  const { style, onOpen } = useContext(SentContext);
  const look = via === 'letter' || via === 'telegram' ? via : !via || style === 'stone' || style === 'terminal' ? style : 'phone';
  const looks = cx('sent-words', `sent-${look}`, mine && 'sent-mine');
  const words = <><span data-book-copy>{text}</span>{caret && <span className="prose-caret" aria-hidden />}</>;
  if (!personId || !onOpen) return <span className={looks}>{words}</span>;
  // In the Stage and in Play a tap anywhere else reads on.
  return <button type="button" className={looks} title="Open the chat" onClick={(e) => { e.stopPropagation(); onOpen(personId); }}>{words}</button>;
}
