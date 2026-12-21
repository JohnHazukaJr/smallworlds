/**
 * Messages (beta): a phone (or a letter, a telegram, a stone, a terminal, whatever the world
 * has) laid over the story. Deliberately not the story's look, so it reads as its own thing.
 * The player writes to people their character knows; they answer in their own voice.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import {
  ensureMedium, markRead, rememberChat, replyAsMessage, sendMessage, setMedium, takeBackReply
} from '../ai/messages';
import { expressionFor, expressionPicture } from '../expressions';
import { MESSAGING_STYLES, mediumOf, messageContacts, threadWith } from '../messaging';
import type { Character, MessagingStyle, TextMessage, World } from '../types';
import { Face } from '../ui/Face';
import { characterPortraits, formatStoryDateShort, worldCalendar } from '../worldOps';
import { ClassifiedErrorNote } from '../ui/bits';

const STYLE_LABEL: Record<MessagingStyle, string> = {
  phone: 'Phone', letter: 'Letters', telegram: 'Telegram', stone: 'Stone', terminal: 'Terminal'
};

const isAbortError = (e: unknown) => (e as Error)?.name === 'AbortError';

function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function useClock(): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 20_000);
    return () => window.clearInterval(t);
  }, []);
  return clockTime(now);
}

/** A round face, sized by class: the story's photo plates are 3:4, a phone's avatars are circles. */
function Avatar({ c, size, portrait }: { c: Character; size: 30 | 46 | 56; portrait?: string }) {
  return (
    <span className={`msg-av msg-av-${size}`}>
      <Face hue={c.hue} size={size} portrait={portrait ?? characterPortraits(c)[0]} clipId={c.avatarClipId} name={c.name} />
    </span>
  );
}

/** Their face for a run of messages: the living clip wins, then a mood face for the line, then the portrait. */
function faceFor(c: Character, line: string, mature: boolean): string | undefined {
  const mood = expressionPicture(c, expressionFor(line, { mood: c.state?.emotion, latest: true }), { mature });
  return mood ?? characterPortraits(c)[0];
}

export function MessagesPhone({ open, onClose, world, characters, narrow }: {
  open: boolean;
  onClose: () => void;
  world: World;
  characters: Character[];
  narrow: boolean;
}) {
  const medium = mediumOf(world);
  const style = medium.style;
  const [threadId, setThreadId] = useState<string | null>(null);
  const [replying, setReplying] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [editing, setEditing] = useState(false);
  const ctrl = useRef<AbortController | null>(null);
  const messages = useLiveQuery(() => (open ? db.messages.where('worldId').equals(world.id).sortBy('createdAt') : []), [open, world.id]) ?? [];
  const contacts = useMemo(() => messageContacts(characters), [characters]);
  const person = contacts.find((c) => c.id === threadId) ?? null;

  // The medium is settled once per world, the first time the phone opens.
  useEffect(() => {
    if (!open || world.messaging) return;
    const c = new AbortController();
    void ensureMedium(world, c.signal).catch(() => undefined);
    return () => c.abort();
  }, [open, world]);

  // Leaving a thread (or closing) folds it into their memory, quietly, if enough was said.
  const leave = (id: string | null) => {
    if (id) void rememberChat(world, id).catch(() => undefined);
  };
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  const threadRef = useRef(threadId);
  threadRef.current = threadId;
  useEffect(() => {
    if (open) return;
    leaveRef.current(threadRef.current);
    ctrl.current?.abort();
    setThreadId(null);
    setEditing(false);
  }, [open]);
  useEffect(() => () => { ctrl.current?.abort(); leaveRef.current(threadRef.current); }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (open && threadId) void markRead(world.id, threadId);
  }, [open, threadId, world.id, messages.length]);

  if (!open) return null;

  const openThread = (id: string | null) => {
    if (threadId && threadId !== id) leave(threadId);
    setThreadId(id);
    setError(null);
  };

  const askReply = async (id: string) => {
    const c = new AbortController();
    ctrl.current = c;
    setReplying(id);
    setError(null);
    try {
      await replyAsMessage({ world, characterId: id, signal: c.signal });
    } catch (e) {
      if (!isAbortError(e)) setError(e);
    } finally {
      if (ctrl.current === c) ctrl.current = null;
      setReplying((cur) => (cur === id ? null : cur));
    }
  };

  const send = async (text: string) => {
    if (!person) return;
    await sendMessage(world, person.id, text);
    if (!replying) await askReply(person.id);
  };

  const retry = async () => {
    if (!person || replying) return;
    await takeBackReply(world.id, person.id);
    await askReply(person.id);
  };

  const remove = (m: TextMessage) => db.messages.delete(m.id);

  // On the body, so no stacking context in the story (or the tab bar) can sit over it.
  return createPortal(
    <>
      <div className="msg-scrim" onClick={onClose} aria-hidden />
      <div
        className={`msg-device msg-style-${style}${narrow ? ' msg-full' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={medium.name}
      >
        {style === 'phone' && !narrow && <div className="msg-island" aria-hidden />}
        {style === 'phone' && <StatusBar />}
        {person ? (
          <Thread
            world={world}
            person={person}
            thread={threadWith(messages, person.id)}
            replying={replying === person.id}
            busyElsewhere={!!replying && replying !== person.id}
            onBack={() => openThread(null)}
            onSend={(t) => void send(t)}
            onRetry={() => void retry()}
            onDelete={(m) => void remove(m)}
            onStop={() => ctrl.current?.abort()}
          />
        ) : (
          <Inbox
            world={world}
            contacts={contacts}
            messages={messages}
            editing={editing}
            setEditing={setEditing}
            onOpen={openThread}
            onClose={onClose}
          />
        )}
        {error != null && (
          <div className="msg-error"><ClassifiedErrorNote error={error} onDismiss={() => setError(null)} /></div>
        )}
        {style === 'phone' && (
          <button type="button" className="msg-home" aria-label="Close" onClick={onClose}><span /></button>
        )}
      </div>
    </>,
    document.body
  );
}

function StatusBar() {
  const time = useClock();
  return (
    <div className="msg-status" aria-hidden>
      <span className="msg-status-time">{time}</span>
      <span className="msg-status-icons">
        <svg width="18" height="12" viewBox="0 0 18 12"><rect x="0" y="8" width="3" height="4" rx="1" /><rect x="5" y="5.5" width="3" height="6.5" rx="1" /><rect x="10" y="3" width="3" height="9" rx="1" /><rect x="15" y="0" width="3" height="12" rx="1" /></svg>
        <svg width="16" height="12" viewBox="0 0 16 12"><path d="M8 11.5l2.2-2.6a3.2 3.2 0 00-4.4 0z" /><path d="M8 6.2a5.9 5.9 0 014.1 1.6l1.4-1.6A8 8 0 008 4.1 8 8 0 002.5 6.2l1.4 1.6A5.9 5.9 0 018 6.2z" /><path d="M8 1.4a10.6 10.6 0 017.2 2.8L16 3.3A12 12 0 008 0 12 12 0 000 3.3l.8.9A10.6 10.6 0 018 1.4z" /></svg>
        <svg width="27" height="12" viewBox="0 0 27 12"><rect x="0.5" y="0.5" width="23" height="11" rx="3" fill="none" strokeWidth="1" /><rect x="2" y="2" width="17" height="8" rx="1.6" /><rect x="24.5" y="4" width="1.8" height="4" rx="0.9" /></svg>
      </span>
    </div>
  );
}

function Inbox({ world, contacts, messages, editing, setEditing, onOpen, onClose }: {
  world: World;
  contacts: Character[];
  messages: TextMessage[];
  editing: boolean;
  setEditing: (on: boolean) => void;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const medium = mediumOf(world);
  const [name, setName] = useState(medium.name);
  useEffect(() => { setName(medium.name); }, [medium.name]);
  const rows = contacts
    .map((c) => {
      const thread = threadWith(messages, c.id);
      const last = thread[thread.length - 1];
      return { c, last, unread: thread.some((m) => !m.read) };
    })
    .sort((a, b) => (b.last?.createdAt ?? 0) - (a.last?.createdAt ?? 0) || a.c.name.localeCompare(b.c.name));

  return (
    <div className="msg-screen">
      <div className="msg-inbox-bar">
        <button type="button" className="msg-link" onClick={() => setEditing(!editing)}>{editing ? 'Done' : 'Edit'}</button>
        <button type="button" className="msg-link" onClick={onClose}>Close</button>
      </div>
      <h2 className="msg-title">{medium.name}</h2>
      {editing && (
        <div className="msg-edit">
          <label className="msg-edit-row">
            <span>Name</span>
            <input
              value={name}
              maxLength={40}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => { if (name.trim() && name.trim() !== medium.name) void setMedium(world, { name }); }}
            />
          </label>
          <div className="msg-edit-row" role="radiogroup" aria-label="Look">
            <span>Look</span>
            <div className="msg-chips">
              {MESSAGING_STYLES.map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={medium.style === s}
                  className={medium.style === s ? 'msg-chip msg-chip-on' : 'msg-chip'}
                  onClick={() => void setMedium(world, { style: s })}
                >
                  {STYLE_LABEL[s]}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      <ul className="msg-list">
        {rows.map(({ c, last, unread }) => (
          <li key={c.id}>
            <button type="button" className="msg-row" onClick={() => onOpen(c.id)}>
              <span className={unread ? 'msg-dot' : 'msg-dot msg-dot-off'} aria-hidden />
              <Avatar c={c} size={46} />
              <span className="msg-row-body">
                <span className="msg-row-top">
                  <span className="msg-row-name">{c.name}</span>
                  <span className="msg-row-time">{last ? clockTime(last.createdAt) : ''}</span>
                </span>
                <span className="msg-row-last">
                  {last ? `${last.from === 'player' ? 'You: ' : ''}${last.text}` : c.role || `${medium.verb[0]?.toUpperCase() ?? ''}${medium.verb.slice(1)} ${c.name.split(/\s+/)[0]}`}
                </span>
              </span>
              {unread && <span className="sr-only">Unread</span>}
            </button>
          </li>
        ))}
      </ul>
      {rows.length === 0 && (
        <p className="msg-empty">No one to write to yet. People your character knows show up here.</p>
      )}
    </div>
  );
}

function Thread({ world, person, thread, replying, busyElsewhere, onBack, onSend, onRetry, onDelete, onStop }: {
  world: World;
  person: Character;
  thread: TextMessage[];
  replying: boolean;
  busyElsewhere: boolean;
  onBack: () => void;
  onSend: (text: string) => void;
  onRetry: () => void;
  onDelete: (m: TextMessage) => void;
  onStop: () => void;
}) {
  const medium = mediumOf(world);
  const style = medium.style;
  const cal = worldCalendar(world);
  const mature = !!world.ai.mature;
  const [draft, setDraft] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = scroll.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread.length, replying, person.id]);
  useEffect(() => { input.current?.focus(); }, [person.id]);

  // Their latest run, which "Try again" replaces.
  const lastRun = new Set<string>();
  for (let i = thread.length - 1; i >= 0 && thread[i].from === 'them' && !thread[i].remembered; i--) lastRun.add(thread[i].id);
  const lastPlayer = [...thread].reverse().find((m) => m.from === 'player');
  const answered = !!lastPlayer && (replying || thread.some((m) => m.from === 'them' && m.createdAt > lastPlayer.createdAt));

  const submit = () => {
    const text = draft.trim();
    if (!text || replying || busyElsewhere) return;
    setDraft('');
    onSend(text);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const letterish = style === 'letter';
    if (e.key === 'Enter' && !e.shiftKey && (!letterish || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submit();
    }
  };

  const pieces: ReactNode[] = [];
  thread.forEach((m, i) => {
    const prev = thread[i - 1];
    const next = thread[i + 1];
    const newDay = !prev || prev.storyDay !== m.storyDay || m.createdAt - prev.createdAt > 60 * 60 * 1000;
    if (newDay) {
      const day = m.storyDay != null ? formatStoryDateShort(cal, m.storyDay) : '';
      pieces.push(
        <div key={`t-${m.id}`} className="msg-when">{[day, clockTime(m.createdAt)].filter(Boolean).join(' · ')}</div>
      );
    }
    const mine = m.from === 'player';
    const endOfRun = !next || next.from !== m.from || (next.storyDay !== m.storyDay);
    const startOfRun = !prev || prev.from !== m.from || newDay;
    pieces.push(
      <div key={m.id} className={`msg-line ${mine ? 'msg-mine' : 'msg-theirs'}${endOfRun ? ' msg-end' : ''}${startOfRun ? ' msg-start' : ''}`}>
        {!mine && (
          <span className="msg-face">
            {endOfRun && <Avatar c={person} size={30} portrait={faceFor(person, m.text, mature)} />}
          </span>
        )}
        <div className="msg-stack">
          <button
            type="button"
            className="msg-bubble"
            aria-expanded={picked === m.id}
            onClick={() => setPicked(picked === m.id ? null : m.id)}
          >
            {style === 'stone' && !mine && <span className="msg-from">{person.name}</span>}
            <span className="msg-text">{m.text}</span>
          </button>
          {picked === m.id && (
            <div className="msg-actions">
              {lastRun.has(m.id) && !replying && (
                <button type="button" className="msg-action" onClick={() => { setPicked(null); onRetry(); }}>Try again</button>
              )}
              <button type="button" className="msg-action msg-action-danger" onClick={() => { setPicked(null); onDelete(m); }}>Delete</button>
            </div>
          )}
          {mine && m.id === lastPlayer?.id && style === 'phone' && (
            <span className="msg-receipt">{answered ? 'Read' : 'Delivered'}</span>
          )}
        </div>
      </div>
    );
  });

  return (
    <div className="msg-screen">
      <div className="msg-head">
        <button type="button" className="msg-back" onClick={onBack} aria-label={`Back to ${medium.name}`}>
          <svg width="12" height="20" viewBox="0 0 12 20" aria-hidden><path d="M10 2L2 10l8 8" fill="none" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <div className="msg-head-who">
          <Avatar c={person} size={56} />
          <span className="msg-head-name">{person.name}</span>
        </div>
        <span className="msg-head-pad" />
      </div>
      <div className="msg-thread" ref={scroll}>
        {thread.length === 0 && !replying && (
          <p className="msg-empty">Nothing yet. {`${medium.verb[0]?.toUpperCase() ?? ''}${medium.verb.slice(1)}`} {person.name.split(/\s+/)[0]}.</p>
        )}
        {pieces}
        {replying && (
          <div className="msg-line msg-theirs msg-end msg-start">
            <span className="msg-face">
              <Avatar c={person} size={30} />
            </span>
            <div className="msg-stack">
              <button type="button" className="msg-bubble msg-typing" onClick={onStop} aria-label={`${person.name} is writing. Stop`}>
                {style === 'phone' ? <><i /><i /><i /></> : <span className="msg-text">{style === 'letter' ? 'Writing back…' : '…'}</span>}
              </button>
            </div>
          </div>
        )}
      </div>
      <div className="msg-compose">
        <textarea
          ref={input}
          rows={style === 'letter' ? 3 : 1}
          value={draft}
          maxLength={2000}
          placeholder={style === 'letter' ? `Dear ${person.name.split(/\s+/)[0]},` : style === 'telegram' ? 'Wire text' : 'Message'}
          aria-label={`Message to ${person.name}`}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
        />
        <button
          type="button"
          className="msg-send"
          disabled={!draft.trim() || replying || busyElsewhere}
          onClick={submit}
          aria-label="Send"
        >
          {style === 'letter' ? 'Send' : (
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          )}
        </button>
      </div>
    </div>
  );
}
