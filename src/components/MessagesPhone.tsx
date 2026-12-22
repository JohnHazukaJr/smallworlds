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
  answerInvite, deleteMessage, forwardMessage, ensureMedium, markRead, peopleHere, reactTo, fileChat, replyAsMessage, sendMessage, setMedium, takeBackReply
} from '../ai/messages';
import { expressionFor, expressionPicture } from '../expressions';
import { createGroup, deleteGroup, fileGroupChat, replyInGroup, sendToGroup } from '../ai/groupChat';
import { GroupFaces, GroupMaker, GroupThread } from './GroupChat';
import { StoryRings, StoryViewer, postSummary, type PostRing } from './StoryViewer';
import {
  FORWARD_WORD, GROUP_MIN, MESSAGING_STYLES, forwardTargets, forwardable, groupMembers, livePosts, postRings, mediumOf, messageContacts, noNumberYet, threadWith, typingPause
} from '../messaging';
import type { Character, ChatGroup, MessagingStyle, TextMessage, World } from '../types';
import { Face } from '../ui/Face';
import { characterPortraits, formatStoryDateShort, weekdayForDay, worldCalendar } from '../worldOps';
import { planDayLabel } from './PlanBar';
import { ClassifiedErrorNote } from '../ui/bits';
import {
  ContactPage, PhotoBubble, PhotoViewer, PHOTO_WORD, ReactionMark, ReactionPicker, usePhotoDesk, type PhotoDesk
} from './MessagesPhoto';

const STYLE_LABEL: Record<MessagingStyle, string> = {
  phone: 'Phone', letter: 'Letters', telegram: 'Telegram', stone: 'Stone', terminal: 'Terminal'
};

const isAbortError = (e: unknown) => (e as Error)?.name === 'AbortError';
const NOBODY = new Set<string>();

/** They see it a moment after it lands, and only then start typing. */
const SEEN_AFTER_MS = 1100;
const wantsStill = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** The camera button with nothing typed still says something. */
const ASK_PHOTO: Record<MessagingStyle, string> = {
  phone: 'Send me a pic?', letter: 'Would you send me a picture?', telegram: '', stone: 'Show me.', terminal: 'Send me an image.'
};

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
function Avatar({ c, size, portrait }: { c: Character; size: 30 | 46 | 56 | 96; portrait?: string }) {
  return (
    <span className={`msg-av msg-av-${size}`}>
      <Face hue={c.hue} size={size} portrait={portrait ?? characterPortraits(c)[0]} clipId={c.avatarClipId} name={c.name} />
    </span>
  );
}

/** Their face for a run of messages: the living clip wins, then a mood face for the line, then the portrait. */
function faceFor(c: Character, line: string): string | undefined {
  const mood = expressionPicture(c, expressionFor(line, { mood: c.state?.emotion, latest: true }));
  return mood ?? characterPortraits(c)[0];
}

export function MessagesPhone({ open, onClose, world, characters, narrow, openTo }: {
  open: boolean;
  onClose: () => void;
  world: World;
  characters: Character[];
  narrow: boolean;
  /** Open on this chat (from a notification). */
  openTo?: string | null;
}) {
  const medium = mediumOf(world);
  const style = medium.style;
  const [threadId, setThreadId] = useState<string | null>(null);
  const [contactOpen, setContactOpen] = useState(false);
  const [replying, setReplying] = useState<string | null>(null);
  /** They have seen it: "Delivered" turns to "Read" and the dots start. */
  const [seen, setSeen] = useState(false);
  /** Messages of the latest answer that have not come in yet. */
  const [incoming, setIncoming] = useState<Set<string>>(NOBODY);
  const timers = useRef<number[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [editing, setEditing] = useState(false);
  const ctrl = useRef<AbortController | null>(null);
  const messages = useLiveQuery(() => (open ? db.messages.where('worldId').equals(world.id).sortBy('createdAt') : []), [open, world.id]) ?? [];
  const contacts = useMemo(() => messageContacts(characters, messages), [characters, messages]);
  const noNumber = useMemo(() => noNumberYet(characters, messages), [characters, messages]);
  const person = contacts.find((c) => c.id === threadId) ?? null;
  const groups = world.chatGroups ?? [];
  const group = person ? null : groups.find((g) => g.id === threadId) ?? null;
  const [making, setMaking] = useState(false);
  const [storyAt, setStoryAt] = useState<number | null>(null);
  const today = worldCalendar(world).currentDay;
  const rings = useMemo(() => postRings(livePosts(messages, today), contacts), [messages, today, contacts]);
  const player = characters.find((c) => c.isPlayer);
  const here = useLiveQuery(() => (open ? peopleHere(world.id) : NOBODY), [open, world.id]) ?? NOBODY;
  const personHere = !!person && here.has(person.id);
  const photos = usePhotoDesk(world);
  const viewingRef = useRef(false);
  viewingRef.current = photos.viewing != null || storyAt != null;

  // The medium is settled once per world, the first time the phone opens.
  useEffect(() => {
    if (!open || world.messaging) return;
    const c = new AbortController();
    void ensureMedium(world, c.signal).catch(() => undefined);
    return () => c.abort();
  }, [open, world]);

  // Leaving a thread (or closing) files it into the story, quietly, if enough was said.
  const leave = (id: string | null) => {
    if (!id) return;
    const filing = (world.chatGroups ?? []).some((g) => g.id === id) ? fileGroupChat(world, id) : fileChat(world, id);
    void filing.catch(() => undefined);
  };
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  const threadRef = useRef(threadId);
  threadRef.current = threadId;
  const landAll = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
    setIncoming(NOBODY);
  };
  useEffect(() => {
    if (open) return;
    leaveRef.current(threadRef.current);
    ctrl.current?.abort();
    landAll();
    setThreadId(null);
    setContactOpen(false);
    setEditing(false);
    setMaking(false);
    setStoryAt(null);
  }, [open]);
  useEffect(() => () => {
    ctrl.current?.abort();
    timers.current.forEach((t) => window.clearTimeout(t));
    leaveRef.current(threadRef.current);
  }, []);
  // They walked into the room: whatever they were writing, they can say.
  useEffect(() => { if (personHere) ctrl.current?.abort(); }, [personHere]);

  useEffect(() => {
    if (!open) return;
    // A photo open full screen takes Escape first.
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape' && !viewingRef.current) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (open && threadId) void markRead(world.id, threadId, incoming);
  }, [open, threadId, world.id, messages.length, incoming]);

  const openThread = (id: string | null) => {
    if (threadId && threadId !== id) leave(threadId);
    landAll();
    setThreadId(id);
    setContactOpen(false);
    setError(null);
  };
  // Opened from a notification: straight to that chat.
  useEffect(() => {
    if (open && openTo) openThread(openTo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, openTo]);

  /** Bring an answer in one message at a time, as someone typing would send it. */
  const bringIn = (rows: TextMessage[]) => {
    if (rows.length < 2 || style === 'letter' || wantsStill()) return;
    setIncoming(new Set(rows.slice(1).map((r) => r.id)));
    let wait = 0;
    for (const row of rows.slice(1)) {
      wait += typingPause(row);
      timers.current.push(window.setTimeout(() => {
        setIncoming((cur) => new Set([...cur].filter((id) => id !== row.id)));
      }, wait));
    }
  };

  const askReply = async (id: string, wantsPhoto = false) => {
    const c = new AbortController();
    ctrl.current = c;
    landAll();
    setReplying(id);
    setError(null);
    const still = wantsStill() || style !== 'phone';
    setSeen(still);
    const seenLater = still ? undefined : window.setTimeout(() => setSeen(true), SEEN_AFTER_MS);
    try {
      await replyAsMessage({
        world, characterId: id, wantsPhoto, signal: c.signal,
        onRows: (rows) => { if (threadRef.current === id) bringIn(rows); }
      });
    } catch (e) {
      if (!isAbortError(e) && !c.signal.aborted) setError(e);
    } finally {
      window.clearTimeout(seenLater);
      if (ctrl.current === c) ctrl.current = null;
      setReplying((cur) => (cur === id ? null : cur));
    }
  };

  const send = async (text: string, wantsPhoto = false) => {
    if (!person || personHere) return;
    await sendMessage(world, person.id, text);
    if (!replying) await askReply(person.id, wantsPhoto);
  };

  /** Pass a message on, then go to that chat: they answer it as they would any message. */
  const forward = async (m: TextMessage, toId: string) => {
    try {
      await forwardMessage(world, m.id, toId);
    } catch (e) {
      setError(e);
      return;
    }
    openThread(toId);
    if (!replying) await askReply(toId);
  };

  /** A group answers as askReply does for one person: whoever would, one message at a time. */
  const askGroupReply = async (id: string) => {
    const c = new AbortController();
    ctrl.current = c;
    landAll();
    setReplying(id);
    setError(null);
    try {
      await replyInGroup({ world, groupId: id, signal: c.signal, onRows: (rows) => { if (threadRef.current === id) bringIn(rows); } });
    } catch (e) {
      if (!isAbortError(e) && !c.signal.aborted) setError(e);
    } finally {
      if (ctrl.current === c) ctrl.current = null;
      setReplying((cur) => (cur === id ? null : cur));
    }
  };

  const sendGroup = async (text: string) => {
    if (!group) return;
    await sendToGroup(world, group.id, text);
    if (!replying) await askGroupReply(group.id);
  };

  /** An answer to a story post goes to their chat, quoting the post, and they answer it there. */
  const replyToPost = async (to: Character, post: TextMessage, text: string) => {
    setStoryAt(null);
    openThread(to.id);
    if (here.has(to.id)) return;
    await sendMessage(world, to.id, text, { storyReply: postSummary(post) });
    if (!replying) await askReply(to.id);
  };

  const makeGroup = async (name: string, memberIds: string[]) => {
    try {
      const id = await createGroup(world, name, memberIds);
      setMaking(false);
      openThread(id);
    } catch (e) {
      setError(e);
    }
  };

  const retry = async () => {
    if (!person || replying || personHere) return;
    await takeBackReply(world.id, person.id);
    await askReply(person.id);
  };

  // Every hook is above: closing must not change how many run.
  if (!open) return null;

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
        {person && contactOpen ? (
          <ContactPage
            person={person}
            player={player}
            look={style}
            thread={threadWith(messages, person.id)}
            avatar={<Avatar c={person} size={96} />}
            onBack={() => setContactOpen(false)}
            onView={photos.view}
          />
        ) : person ? (
          <Thread
            world={world}
            person={person}
            thread={threadWith(messages, person.id).filter((m) => !incoming.has(m.id))}
            here={personHere}
            replying={replying === person.id}
            seen={seen}
            landing={incoming.size > 0}
            photos={photos}
            onLand={landAll}
            onContact={() => setContactOpen(true)}
            busyElsewhere={!!replying && replying !== person.id}
            onBack={() => openThread(null)}
            onSend={(t, wantsPhoto) => void send(t, wantsPhoto)}
            onRetry={() => void retry()}
            onDelete={(m) => void deleteMessage(m.id)}
            onStop={() => ctrl.current?.abort()}
            player={player}
            passTo={forwardTargets(contacts, person, here)}
            onForward={(m, toId) => void forward(m, toId)}
          />
        ) : group ? (
          <GroupThread
            world={world}
            group={group}
            members={groupMembers(group, characters)}
            characters={characters}
            thread={threadWith(messages, group.id).filter((m) => !incoming.has(m.id))}
            here={here}
            look={style}
            replying={replying === group.id}
            landing={incoming.size > 0}
            busyElsewhere={!!replying && replying !== group.id}
            onLand={landAll}
            onBack={() => openThread(null)}
            onSend={(t) => void sendGroup(t)}
            onDelete={(m) => void deleteMessage(m.id)}
            onLeave={() => { const id = group.id; openThread(null); void deleteGroup(world, id); }}
            onStop={() => ctrl.current?.abort()}
          />
        ) : making ? (
          <GroupMaker contacts={contacts} busy={false} onBack={() => setMaking(false)} onMake={(n, ids) => void makeGroup(n, ids)} />
        ) : (
          <Inbox
            world={world}
            groups={groups}
            characters={characters}
            onNewGroup={() => { setError(null); setMaking(true); }}
            rings={rings}
            onStory={setStoryAt}
            contacts={contacts}
            noNumber={noNumber}
            here={here}
            messages={messages}
            editing={editing}
            setEditing={setEditing}
            onOpen={openThread}
            onClose={onClose}
          />
        )}
        {storyAt != null && rings[storyAt] && (
          <StoryViewer rings={rings} start={storyAt} today={today} desk={photos} onClose={() => setStoryAt(null)} onReply={(p, post, t) => void replyToPost(p, post, t)} />
        )}
        {error != null && (
          <div className="msg-error"><ClassifiedErrorNote error={error} onDismiss={() => setError(null)} /></div>
        )}
        {photos.note && (
          <div className="msg-note" role="status">
            <span>{photos.note}</span>
            <button type="button" className="msg-link" onClick={photos.clearNote}>OK</button>
          </div>
        )}
        {style === 'phone' && (
          <button type="button" className="msg-home" aria-label="Close" onClick={onClose}><span /></button>
        )}
      </div>
      {photos.viewing && <PhotoViewer photo={photos.viewing} onClose={() => photos.view(null)} />}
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

/** One line of the inbox for the last thing said. */
function lastLine(m: TextMessage, style: MessagingStyle): string {
  const photo = m.photo ? PHOTO_WORD[style] : '';
  const extra = m.forwarded ? `${m.forwarded.fromName}’s message` : m.invite ? m.invite.what : '';
  return `${m.from === 'player' ? 'You: ' : ''}${[photo, extra, m.text].filter(Boolean).join(': ')}`;
}

function Inbox({ world, groups, characters, onNewGroup, rings, onStory, contacts, noNumber, here, messages, editing, setEditing, onOpen, onClose }: {
  world: World;
  groups: ChatGroup[];
  characters: Character[];
  onNewGroup: () => void;
  rings: PostRing[];
  onStory: (index: number) => void;
  contacts: Character[];
  /** People the player knows but has no number for. */
  noNumber: Character[];
  here: Set<string>;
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
  const near = rows.filter((r) => here.has(r.c.id));
  const groupRows = groups.map((g) => {
    const thread = threadWith(messages, g.id);
    const last = thread[thread.length - 1];
    return { g, last, unread: thread.some((m) => !m.read), members: groupMembers(g, characters) };
  });
  const groupRow = ({ g, last, unread, members }: (typeof groupRows)[number]) => {
    const sender = last?.senderId ? characters.find((c) => c.id === last.senderId) : undefined;
    return (
      <li key={g.id}>
        <button type="button" className="msg-row" onClick={() => onOpen(g.id)}>
          <span className={unread ? 'msg-dot' : 'msg-dot msg-dot-off'} aria-hidden />
          <GroupFaces members={members} />
          <span className="msg-row-body">
            <span className="msg-row-top">
              <span className="msg-row-name">{g.name}</span>
              <span className="msg-row-time">{last ? clockTime(last.createdAt) : ''}</span>
            </span>
            <span className="msg-row-last">
              {last ? `${sender ? `${sender.name.trim().split(/\s+/)[0]}: ` : ''}${lastLine(last, medium.style)}` : members.map((c) => c.name.trim().split(/\s+/)[0]).join(', ')}
            </span>
          </span>
          {unread && <span className="sr-only">Unread</span>}
        </button>
      </li>
    );
  };

  const row = ({ c, last, unread }: (typeof rows)[number]) => (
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
            {last ? lastLine(last, medium.style)
              : here.has(c.id) ? 'In the scene with you'
                : c.role || `${medium.verb[0]?.toUpperCase() ?? ''}${medium.verb.slice(1)} ${c.name.split(/\s+/)[0]}`}
          </span>
        </span>
        {unread && <span className="sr-only">Unread</span>}
      </button>
    </li>
  );

  // People and groups together, the latest first.
  const listed = [
    ...rows.filter((r) => !here.has(r.c.id)).map((r) => ({ at: r.last?.createdAt ?? 0, node: row(r) })),
    ...groupRows.map((r) => ({ at: r.last?.createdAt ?? r.g.createdAt, node: groupRow(r) }))
  ].sort((a, b) => b.at - a.at);

  return (
    <div className="msg-screen">
      <div className="msg-inbox-bar">
        <button type="button" className="msg-link" onClick={() => setEditing(!editing)}>{editing ? 'Done' : 'Edit'}</button>
        {contacts.length >= GROUP_MIN && <button type="button" className="msg-link" onClick={onNewGroup}>New group</button>}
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
      <StoryRings rings={rings} onOpen={onStory} />
      <div className="msg-list">
        <ul>{listed.map((x) => x.node)}</ul>
        {near.length > 0 && (
          <>
            <h3 className="msg-group">With you now</h3>
            <ul className="msg-near">{near.map(row)}</ul>
          </>
        )}
      </div>
      {rows.length === 0 && (
        <p className="msg-empty">No one to write to yet. People show up here once you have their number.</p>
      )}
      {noNumber.length > 0 && (
        <details className="msg-nonumber">
          <summary>No number yet ({noNumber.length})</summary>
          <p>{noNumber.map((c) => c.name.trim()).join(', ')}</p>
          <p>Swap numbers with them in the story, or turn on “In your phone” on their card in Characters.</p>
        </details>
      )}
    </div>
  );
}

/** Someone else's message, passed on by the player: whose it was, and what it said or showed. */
function ForwardCard({ message, look, onPick }: { message: TextMessage; look: MessagingStyle; onPick: () => void }) {
  const f = message.forwarded!;
  const picture = useLiveQuery(() => (f.shows ? db.messagePhotos.get(message.id) : undefined), [message.id, f.shows]);
  const head = look === 'letter' ? `${f.fromName}’s letter` : look === 'phone' ? `Screenshot · ${f.fromName}` : `From ${f.fromName}`;
  return (
    <button type="button" className="msg-forward" onClick={onPick}>
      <span className="msg-forward-head">{head}</span>
      {picture && <img className="msg-forward-pic" src={picture.dataUrl} alt={f.shows ?? ''} />}
      {f.text && <span className="msg-forward-text">{f.text}</span>}
    </button>
  );
}

const INVITE_STATE: Record<NonNullable<TextMessage['invite']>['status'], string> = {
  open: '', yes: 'You’re going', no: 'You can’t make it', played: 'You went', missed: 'You didn’t go'
};

/** A plan sent in a chat, with the player's answer. */
function InviteCard({ message, world, today }: { message: TextMessage; world: World; today: number }) {
  const invite = message.invite!;
  const cal = worldCalendar(world);
  const day = planDayLabel(invite.day, today, (d) => weekdayForDay(cal, d));
  const answer = (yes: boolean) => void answerInvite(world, message.id, yes).catch(() => undefined);
  return (
    <div className="msg-invite">
      <span className="msg-invite-what">{invite.what}</span>
      {invite.where && <span className="msg-invite-where">{invite.where}</span>}
      <span className="msg-invite-when">{day} · {invite.when}</span>
      {invite.status === 'open' && message.from === 'them' ? (
        <span className="msg-invite-answer">
          <button type="button" className="msg-invite-yes" onClick={() => answer(true)}>Yes</button>
          <button type="button" className="msg-invite-no" onClick={() => answer(false)}>Can’t</button>
        </span>
      ) : INVITE_STATE[invite.status] && <span className="msg-invite-state">{INVITE_STATE[invite.status]}</span>}
    </div>
  );
}

function Thread({
  world, person, thread, here, replying, seen, landing, busyElsewhere, photos, onLand, onContact, onBack, onSend, onRetry, onDelete, onStop,
  player, passTo, onForward
}: {
  world: World;
  person: Character;
  thread: TextMessage[];
  /** In the room with the player: the chat can be read, not written in. */
  here: boolean;
  replying: boolean;
  seen: boolean;
  /** More of their answer is still coming in. */
  landing: boolean;
  busyElsewhere: boolean;
  photos: PhotoDesk;
  onLand: () => void;
  onContact: () => void;
  onBack: () => void;
  onSend: (text: string, wantsPhoto?: boolean) => void;
  onRetry: () => void;
  onDelete: (m: TextMessage) => void;
  onStop: () => void;
  player: Character | undefined;
  /** Who a message here could be passed on to. */
  passTo: Character[];
  onForward: (m: TextMessage, toId: string) => void;
}) {
  const medium = mediumOf(world);
  const style = medium.style;
  const cal = worldCalendar(world);
  const today = cal.currentDay;
  const [draft, setDraft] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [passing, setPassing] = useState(false);
  useEffect(() => { setPassing(false); }, [picked]);
  const scroll = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = scroll.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread.length, replying, seen, landing, person.id]);
  useEffect(() => { input.current?.focus(); }, [person.id, here]);
  // What a tapped message offers must not open below the fold.
  useEffect(() => {
    if (picked) scroll.current?.querySelector('.msg-actions')?.scrollIntoView({ block: 'nearest' });
  }, [picked]);

  // Their latest run, which "Try again" replaces.
  const lastRun = new Set<string>();
  for (let i = thread.length - 1; i >= 0 && thread[i].from === 'them' && !thread[i].remembered; i--) lastRun.add(thread[i].id);
  const lastPlayer = [...thread].reverse().find((m) => m.from === 'player');
  const answered = !!lastPlayer && thread.some((m) => m.from === 'them' && m.createdAt > lastPlayer.createdAt);
  const read = answered || !!lastPlayer?.reaction || (replying && seen);
  const busy = replying || landing;
  const first = person.name.split(/\s+/)[0];

  const submit = (wantsPhoto = false) => {
    const text = draft.trim() || (wantsPhoto ? ASK_PHOTO[style] : '');
    if (!text || busy || busyElsewhere || here) return;
    setDraft('');
    onSend(text, wantsPhoto);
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
            {endOfRun && <Avatar c={person} size={30} portrait={faceFor(person, m.text)} />}
          </span>
        )}
        <div className={`msg-stack${m.reaction ? ' msg-reacted' : ''}`}>
          {m.storyReply && <span className="msg-story-quote">Replied to {mine ? 'their' : 'your'} story · {m.storyReply}</span>}
          {(() => {
            const bubble = (m.text || (!m.photo && !m.invite && !m.forwarded)) && (
              <button
                type="button"
                className="msg-bubble"
                aria-expanded={picked === m.id}
                onClick={() => setPicked(picked === m.id ? null : m.id)}
              >
                {style === 'stone' && !mine && <span className="msg-from">{person.name}</span>}
                <span className="msg-text">{m.text}</span>
              </button>
            );
            return m.photo
              ? <PhotoBubble message={m} person={person} look={style} desk={photos} caption={bubble || null} onPick={() => setPicked(picked === m.id ? null : m.id)} />
              : bubble;
          })()}
          {m.forwarded && <ForwardCard message={m} look={style} onPick={() => setPicked(picked === m.id ? null : m.id)} />}
          {m.invite && <InviteCard message={m} world={world} today={today} />}
          {m.reaction && <ReactionMark reaction={m.reaction} by={mine ? person.name : 'You'} />}
          {picked === m.id && (
            <div className="msg-actions">
              {!mine && style === 'phone' && (
                <ReactionPicker current={m.reaction} onPick={(r) => { setPicked(null); void reactTo(m, r); }} />
              )}
              {(lastRun.has(m.id) || (m.id === lastPlayer?.id && !answered)) && !busy && !here && (
                <button type="button" className="msg-action" onClick={() => { setPicked(null); onRetry(); }}>Try again</button>
              )}
              {!passing && passTo.length > 0 && !busy && forwardable(m, person, player) && (
                <button type="button" className="msg-action" onClick={() => setPassing(true)}>{FORWARD_WORD[style]}</button>
              )}
              <button type="button" className="msg-action msg-action-danger" onClick={() => { setPicked(null); onDelete(m); }}>Delete</button>
              {passing && (
                <span className="msg-pass" role="group" aria-label="Send to">
                  <span className="msg-pass-label">Send to</span>
                  {passTo.map((c) => (
                    <button key={c.id} type="button" className="msg-action msg-pass-to" onClick={() => { setPicked(null); onForward(m, c.id); }}>
                      <Avatar c={c} size={30} />{c.name.split(/\s+/)[0]}
                    </button>
                  ))}
                </span>
              )}
            </div>
          )}
          {mine && m.id === lastPlayer?.id && style === 'phone' && (
            <span className="msg-receipt">{read ? 'Read' : 'Delivered'}</span>
          )}
        </div>
      </div>
    );
    if (m.filed?.length) {
      pieces.push(<p key={`${m.id}-filed`} className="msg-filed">Saved to the story: {m.filed.join(' · ')}</p>);
    }
  });

  return (
    <div className="msg-screen">
      <div className="msg-head">
        <button type="button" className="msg-back" onClick={onBack} aria-label={`Back to ${medium.name}`}>
          <svg width="12" height="20" viewBox="0 0 12 20" aria-hidden><path d="M10 2L2 10l8 8" fill="none" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <button type="button" className="msg-head-who" onClick={onContact} aria-label={`${person.name}: contact and photos`}>
          <Avatar c={person} size={56} />
          <span className="msg-head-name">
            {person.name}
            <svg width="7" height="11" viewBox="0 0 7 11" aria-hidden><path d="M1.2 1.2l4.2 4.3-4.2 4.3" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
        </button>
        <span className="msg-head-pad" />
      </div>
      <div className="msg-thread" ref={scroll}>
        {thread.length === 0 && !replying && !here && (
          <p className="msg-empty">Nothing yet. {`${medium.verb[0]?.toUpperCase() ?? ''}${medium.verb.slice(1)}`} {person.name.split(/\s+/)[0]}.</p>
        )}
        {pieces}
        {((replying && seen) || landing) && (
          <div className="msg-line msg-theirs msg-end msg-start">
            <span className="msg-face">
              <Avatar c={person} size={30} />
            </span>
            <div className="msg-stack">
              <button type="button" className="msg-bubble msg-typing" onClick={landing ? onLand : onStop} aria-label={`${person.name} is writing. ${landing ? 'Show the rest' : 'Stop'}`}>
                {style === 'phone' ? <><i /><i /><i /></> : <span className="msg-text">{style === 'letter' ? 'Writing back…' : '…'}</span>}
              </button>
            </div>
          </div>
        )}
      </div>
      {here ? (
        <p className="msg-here">{first} is here with you. Talk to them in the story.</p>
      ) : (
        <div className="msg-compose">
          {style !== 'telegram' && (
            <button
              type="button"
              className="msg-camera"
              disabled={busy || busyElsewhere}
              onClick={() => submit(true)}
              aria-label={`Ask ${first} for a photo`}
              title={`Ask ${first} for a photo`}
            >
              <svg width="24" height="20" viewBox="0 0 24 20" aria-hidden><path d="M3 4.5h3.6L8.4 2h7.2l1.8 2.5H21a1.5 1.5 0 011.5 1.5v10.5A1.5 1.5 0 0121 18H3a1.5 1.5 0 01-1.5-1.5V6A1.5 1.5 0 013 4.5z" fill="none" strokeWidth="1.7" strokeLinejoin="round" /><circle cx="12" cy="11" r="3.8" fill="none" strokeWidth="1.7" /></svg>
            </button>
          )}
          <textarea
            ref={input}
            rows={style === 'letter' ? 3 : 1}
            value={draft}
            maxLength={2000}
            placeholder={style === 'letter' ? `Dear ${first},` : style === 'telegram' ? 'Wire text' : 'Message'}
            aria-label={`Message to ${person.name}`}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
          />
          <button
            type="button"
            className="msg-send"
            disabled={!draft.trim() || busy || busyElsewhere}
            onClick={() => submit()}
            aria-label="Send"
          >
            {style === 'letter' ? 'Send' : (
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
