/**
 * Messages (beta): what every chat on the phone has, the dots and the box to write in. Each listens
 * to the text desk for itself, so the messages above are not drawn again for every dot and key.
 */
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { hurry, replyTo, setDraft, useTextDesk } from '../store/textDesk';
import { drawFor } from '../textPace';
import type { MessagingStyle, TextMessage, TextQuote } from '../types';
import { Button, MessageIcon } from '../ui/kit';

const NOBODY: readonly string[] = [];

/** Someone is typing. A tap has it come in as soon as it is there. */
export function Dots({ chatId, look, writer }: {
  chatId: string;
  look: MessagingStyle;
  /** Who a typing id is: their face, and their name over the dots in a group. */
  writer: (id: string) => { name?: string; face?: ReactNode; over?: string };
}) {
  const typing = useTextDesk((s) => s.chats[chatId]?.typing ?? NOBODY);
  return typing.map((id) => {
    const { name, face, over } = writer(id);
    return (
      <div key={id} className="msg-line msg-theirs msg-end msg-start">
        <span className="msg-face">{face}</span>
        <div className="msg-stack">
          {over && <span className="msg-gc-who">{over}</span>}
          <button
            type="button"
            className="msg-bubble msg-typing"
            onClick={() => hurry(chatId)}
            aria-label={`${name || 'Someone'} is writing. Show it as soon as it is there`}
          >
            {look === 'phone' ? <><i /><i /><i /></> : <span className="msg-text">{look === 'letter' ? 'Writing back…' : '…'}</span>}
          </button>
        </div>
      </div>
    );
  });
}

/** The message this one answers, over it. */
export function Quote({ who, quote }: { who: string; quote: TextQuote }) {
  return <span className="msg-quote"><b>{who}</b> {quote.photo ? 'Photo' : quote.text}</span>;
}

/** Where a message was, once it was taken back. */
export const Unsent = ({ who }: { who: string }) => <p className="msg-unsent">{who} unsent a message</p>;

/** A voice message: how long it runs, and what it says once it is tapped. There is no sound. */
export function VoiceBubble({ message, said, open, onPick }: { message: TextMessage; said: boolean; open: boolean; onPick: () => void }) {
  const { seconds } = message.voice!;
  const long = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return (
    <button type="button" className="msg-bubble msg-voice" aria-expanded={open} aria-label={`Voice message, ${long}${said ? `: ${message.text}` : ''}`} onClick={onPick}>
      <span className="msg-voice-head" aria-hidden>
        <svg width="14" height="16" viewBox="0 0 14 16"><path d="M1.5 1.6v12.8a.8.8 0 001.2.7l10.6-6.4a.8.8 0 000-1.4L2.7.9a.8.8 0 00-1.2.7z" /></svg>
        <svg className="msg-voice-wave" width="116" height="24" viewBox="0 0 116 24">
          {Array.from({ length: 29 }, (_, i) => {
            const tall = 3 + 19 * drawFor(`${message.id} ${i}`) * Math.sin(((i + 1) / 30) * Math.PI) ** 0.4;
            return <rect key={i} x={i * 4} y={12 - tall / 2} width="2.2" height={tall} rx="1.1" />;
          })}
        </svg>
        <span className="msg-voice-time">{long}</span>
      </span>
      {said && <span className="msg-text">{message.text}</span>}
    </button>
  );
}

/** Where the player writes. What they have typed stays with its chat. */
export function ChatBox({ chatId, look, label, placeholder, focus, before, quoting, onSend }: {
  chatId: string;
  look: MessagingStyle;
  label: string;
  placeholder: string;
  /** Ready to type as soon as the chat opens. */
  focus?: boolean;
  /** What stands before the box, given what is typed. */
  before?: (draft: string) => ReactNode;
  /** The message they are replying to, and whose it is. */
  quoting?: { who: string; quote: TextQuote };
  onSend: (text: string) => void;
}) {
  const draft = useTextDesk((s) => s.drafts[chatId] ?? '');
  const input = useRef<HTMLTextAreaElement>(null);
  const answers = quoting?.quote.id;
  useEffect(() => { if (focus || answers) input.current?.focus(); }, [chatId, focus, answers]);
  const submit = () => {
    const text = draft.trim();
    if (!text) return;
    setDraft(chatId, '');
    onSend(text);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && (look !== 'letter' || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submit();
    }
  };
  return (
    <div className="msg-compose">
      {quoting && (
        <span className="msg-quoting">
          <Quote {...quoting} />
          <button type="button" className="msg-link" aria-label="Not a reply after all" onClick={() => replyTo(chatId, null)}>×</button>
        </span>
      )}
      {before?.(draft)}
      <textarea
        ref={input}
        rows={look === 'letter' ? 3 : 1}
        value={draft}
        maxLength={2000}
        placeholder={placeholder}
        aria-label={label}
        onChange={(e) => setDraft(chatId, e.target.value)}
        onKeyDown={onKey}
      />
      <button type="button" className="msg-send" disabled={!draft.trim()} onClick={submit} aria-label="Send">
        {look === 'letter' ? 'Send' : (
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        )}
      </button>
    </div>
  );
}

/** Opens the phone, with a dot while something in it has not been read. */
export function MessagesButton({ worldId, name, narrow, onOpen }: { worldId: string; name: string; narrow: boolean; onOpen: () => void }) {
  const unshown = useTextDesk((s) => s.unshown);
  const unread = useLiveQuery(
    async () => (await db.messages.where('worldId').equals(worldId).toArray()).some((m) => m.from === 'them' && !m.read && !unshown.has(m.id)),
    [worldId, unshown]
  );
  return (
    <Button variant="quiet" size="sm" icon={<span className={unread ? 'msg-unread' : undefined}><MessageIcon size={16} /></span>} onClick={onOpen}>
      {unread && <span className="sr-only">Unread</span>}
      {narrow ? <span className="sr-only">{name}</span> : name}
    </Button>
  );
}
