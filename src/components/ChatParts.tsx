/**
 * Messages (beta): what every chat on the phone has, the dots and the box to write in. Each listens
 * to the text desk for itself, so the messages above are not drawn again for every dot and key.
 */
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { hurry, setDraft, useTextDesk } from '../store/textDesk';
import type { MessagingStyle } from '../types';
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

/** Where the player writes. What they have typed stays with its chat. */
export function ChatBox({ chatId, look, label, placeholder, focus, before, onSend }: {
  chatId: string;
  look: MessagingStyle;
  label: string;
  placeholder: string;
  /** Ready to type as soon as the chat opens. */
  focus?: boolean;
  /** What stands before the box, given what is typed. */
  before?: (draft: string) => ReactNode;
  onSend: (text: string) => void;
}) {
  const draft = useTextDesk((s) => s.drafts[chatId] ?? '');
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (focus) input.current?.focus(); }, [chatId, focus]);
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
