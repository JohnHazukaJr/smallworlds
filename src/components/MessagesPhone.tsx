/**
 * Messages (beta): a phone (or a letter, a telegram, a stone, a terminal, whatever the world
 * has) laid over the story. Deliberately not the story's look, so it reads as its own thing.
 * The player writes to people their character knows; they answer in their own voice.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { deleteMessages } from '../chatMemory';
import { db } from '../db';
import { deletePageText } from '../ai/engine';
import { answerInvite, forwardMessage, markRead, peopleHere, reactTo, sendMessage, setMedium, takeBackReply } from '../ai/messages';
import { unanswered } from '../ai/chatRead';
import { expressionFor, expressionPicture } from '../expressions';
import { createGroup, deleteGroup, sendToGroup } from '../ai/groupChat';
import { GroupFaces, GroupMaker, GroupThread } from './GroupChat';
import { StoryRings, StoryViewer, postSummary, type PostRing } from './StoryViewer';
import {
  FORWARD_WORD, GROUP_MIN, MESSAGING_STYLES, bothAdults, forwardTargets, forwardable, groupMembers, livePosts, postRings, mediumOf, messageContacts,
  noNumberYet, quoteOf, threadWith
} from '../messaging';
import { answer, clearError, lookAt, replyTo, say, setDraft, stopAnswer, takeBack, useTextDesk, type Asking } from '../store/textDesk';
import { ChatBox, Dots, Quote, Unsent, VoiceBubble } from './ChatParts';
import type { Character, ChatGroup, MessagingStyle, StoryTime, TextMessage, World } from '../types';
import { Face } from '../ui/Face';
import { useStayAtEnd } from '../ui/stayAtEnd';
import { listTime, planWhen, timeAbove } from '../messageTimes';
import { shownTime } from '../storyClock';
import { timeNow } from '../storyTime';
import { characterPortraits, weekdayForDay, worldCalendar } from '../worldOps';
import { ClassifiedErrorNote } from '../ui/bits';
import {
  ContactPage, PhotoBubble, PhotoViewer, PHOTO_WORD, ReactionMarks, ReactionPicker, usePhotoDesk, type PhotoDesk
} from './MessagesPhoto';

const STYLE_LABEL: Record<MessagingStyle, string> = {
  phone: 'Phone', letter: 'Letters', telegram: 'Telegram', stone: 'Stone', terminal: 'Terminal'
};

const NOBODY = new Set<string>();

/** The camera button with nothing typed still says something. */
const ASK_PHOTO: Record<MessagingStyle, string> = {
  phone: 'Send me a pic?', letter: 'Would you send me a picture?', telegram: '', stone: 'Show me.', terminal: 'Send me an image.'
};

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
  const unshown = useTextDesk((s) => s.unshown);
  const fleeting = useTextDesk((s) => s.fleeting);
  const wentWrong = useTextDesk((s) => (threadId ? s.errors[threadId] : undefined));
  const [problem, setProblem] = useState<unknown>(null);
  const [editing, setEditing] = useState(false);
  const kept = useLiveQuery(() => (open ? db.messages.where('worldId').equals(world.id).sortBy('createdAt') : []), [open, world.id]);
  /** What has come in so far. One they are about to take back is still there to read. */
  const messages = useMemo(
    () => (kept ?? []).filter((m) => !unshown.has(m.id)).map((m) => (fleeting.has(m.id) ? { ...m, unsent: undefined } : m)),
    [kept, unshown, fleeting]
  );
  const contacts = useMemo(() => messageContacts(characters, messages), [characters, messages]);
  const noNumber = useMemo(() => noNumberYet(characters, messages), [characters, messages]);
  const person = contacts.find((c) => c.id === threadId) ?? null;
  const groups = world.chatGroups ?? [];
  const group = person ? null : groups.find((g) => g.id === threadId) ?? null;
  const [making, setMaking] = useState(false);
  const [storyAt, setStoryAt] = useState<number | null>(null);
  const now = useLiveQuery(() => (open ? timeNow(world.id) : null), [open, world.id]);
  const today = now?.day ?? worldCalendar(world).currentDay;
  const rings = useMemo(() => postRings(livePosts(messages, today), contacts), [messages, today, contacts]);
  const player = characters.find((c) => c.isPlayer);
  const here = useLiveQuery(() => (open ? peopleHere(world.id) : NOBODY), [open, world.id]) ?? NOBODY;
  const personHere = !!person && here.has(person.id);
  const photos = usePhotoDesk(world);
  const viewingRef = useRef(false);
  viewingRef.current = photos.viewing != null || storyAt != null;

  // The chat on show. The one before it, left or shut, goes into the story.
  const onShow = open ? threadId : null;
  useEffect(() => { lookAt(world.id, onShow); }, [world.id, onShow]);
  useEffect(() => () => lookAt(world.id, null), [world.id]);
  useEffect(() => {
    if (open) return;
    setThreadId(null);
    setContactOpen(false);
    setEditing(false);
    setMaking(false);
    setStoryAt(null);
    setProblem(null);
  }, [open]);
  // They walked into the room: whatever they were writing, they can say.
  useEffect(() => { if (personHere && threadId) void stopAnswer(threadId); }, [personHere, threadId]);

  useEffect(() => {
    if (!open) return;
    // A photo open full screen takes Escape first.
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape' && !viewingRef.current) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (open && threadId) void markRead(world.id, threadId, unshown);
  }, [open, threadId, world.id, messages.length, unshown]);

  const openThread = (id: string | null) => {
    setThreadId(id);
    setContactOpen(false);
    setProblem(null);
  };
  // Opened from a notification: straight to that chat.
  useEffect(() => {
    if (open && openTo) openThread(openTo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, openTo]);

  /** Send something, and have it answered. What was wrong with sending it is said here. */
  const write = async (id: string, sending: () => Promise<unknown>, asking?: Asking) => {
    try {
      await say(world, id, sending, asking);
    } catch (e) {
      setProblem(e);
    }
  };

  /** What is being replied to in a chat, once: the message now sent has it. */
  const takeQuote = (id: string) => {
    const quoted = messages.find((m) => m.id === useTextDesk.getState().replying[id]);
    replyTo(id, null);
    return quoted && quoteOf(quoted);
  };

  /** Pass a message on, then go to that chat: they answer it as they would any message. */
  const forward = async (m: TextMessage, toId: string) => {
    let gone = false;
    await write(toId, async () => {
      await forwardMessage(world, m.id, toId);
      gone = true;
    });
    if (gone) openThread(toId);
  };

  /** An answer to a story post goes to their chat, quoting the post, and they answer it there. */
  const replyToPost = async (to: Character, post: TextMessage, text: string) => {
    setStoryAt(null);
    openThread(to.id);
    if (!here.has(to.id)) await write(to.id, () => sendMessage(world, to.id, text, { storyReply: postSummary(post) }));
  };

  const makeGroup = async (name: string, memberIds: string[]) => {
    try {
      const id = await createGroup(world, name, memberIds);
      setMaking(false);
      openThread(id);
    } catch (e) {
      setProblem(e);
    }
  };

  /** Their last answer again, or one to what they never answered. */
  const askAgain = async (to: Character) => {
    if (personHere) return;
    await stopAnswer(to.id);
    await takeBackReply(world.id, to.id);
    answer(world, to.id, { late: true });
  };

  /** One message fewer. What is being written to it is written again without it, or not at all. */
  const remove = async (id: string, m: TextMessage) => {
    const waiting = id in useTextDesk.getState().chats && unanswered(threadWith(messages, id)).some((x) => x.id === m.id);
    if (waiting) await stopAnswer(id);
    try {
      await (m.fromTurn ? deletePageText(m) : deleteMessages([m.id]));
    } catch (e) {
      setProblem(e);
      return;
    }
    if (waiting && unanswered(threadWith(messages, id).filter((x) => x.id !== m.id)).length) answer(world, id);
  };

  const error = problem ?? wentWrong;
  const dismissError = () => {
    setProblem(null);
    if (threadId) clearError(threadId);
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
        {style === 'phone' && <StatusBar world={world} now={now} />}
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
            today={today}
            person={person}
            thread={threadWith(messages, person.id)}
            here={personHere}
            photos={photos}
            onContact={() => setContactOpen(true)}
            onBack={() => openThread(null)}
            onSend={(t, wantsPhoto) => {
              const quote = takeQuote(person.id);
              void write(person.id, () => sendMessage(world, person.id, t, { quote }), { wantsPhoto });
            }}
            onUnsend={(m) => void takeBack(world, person.id, m)}
            onRetry={() => void askAgain(person)}
            onDelete={(m) => void remove(person.id, m)}
            player={player}
            passTo={forwardTargets(contacts, person, here)}
            onForward={(m, toId) => void forward(m, toId)}
          />
        ) : group ? (
          <GroupThread
            world={world}
            today={today}
            group={group}
            members={groupMembers(group, characters)}
            characters={characters}
            thread={threadWith(messages, group.id)}
            here={here}
            look={style}
            anyEmoji={groupMembers(group, characters).every((c) => bothAdults(c, player))}
            onBack={() => openThread(null)}
            onSend={(t) => {
              const quote = takeQuote(group.id);
              void write(group.id, () => sendToGroup(world, group.id, t, quote));
            }}
            onUnsend={(m) => void takeBack(world, group.id, m)}
            onRetry={() => answer(world, group.id)}
            onDelete={(m) => void remove(group.id, m)}
            onLeave={() => { const id = group.id; openThread(null); void stopAnswer(id).then(() => deleteGroup(world, id)); }}
          />
        ) : making ? (
          <GroupMaker contacts={contacts} busy={false} onBack={() => setMaking(false)} onMake={(n, ids) => void makeGroup(n, ids)} />
        ) : (
          <Inbox
            world={world}
            today={today}
            groups={groups}
            characters={characters}
            onNewGroup={() => { setProblem(null); setMaking(true); }}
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
          <StoryViewer world={world} rings={rings} start={storyAt} today={today} desk={photos} onClose={() => setStoryAt(null)} onReply={(p, post, t) => void replyToPost(p, post, t)} />
        )}
        {error != null && (
          <div className="msg-error"><ClassifiedErrorNote error={error} onDismiss={dismissError} /></div>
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

/** The story's time, not the real one. Until the story has said, the day. */
function StatusBar({ world, now }: { world: World; now: StoryTime | null | undefined }) {
  const time = !now ? ''
    : now.clock == null ? weekdayForDay(worldCalendar(world), now.day) : shownTime(now.clock, { messaging: mediumOf(world) });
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
  const mine = m.from === 'player' ? 'You: ' : '';
  if (m.unsent) return `${mine}unsent a message`;
  if (m.voice) return `${mine}Voice message`;
  const photo = m.photo ? PHOTO_WORD[style] : '';
  const extra = m.forwarded ? `${m.forwarded.fromName}’s message` : m.invite ? m.invite.what : '';
  return `${mine}${[photo, extra, m.text].filter(Boolean).join(': ')}`;
}

function Inbox({ world, today, groups, characters, onNewGroup, rings, onStory, contacts, noNumber, here, messages, editing, setEditing, onOpen, onClose }: {
  world: World;
  today: number;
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
  const chats = useTextDesk((s) => s.chats);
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
              <span className="msg-row-time">{last ? listTime(world, last, today) : ''}</span>
            </span>
            <span className="msg-row-last">
              {chats[g.id]?.typing.length ? 'typing…' : last ? `${sender ? `${sender.name.trim().split(/\s+/)[0]}: ` : ''}${lastLine(last, medium.style)}` : members.map((c) => c.name.trim().split(/\s+/)[0]).join(', ')}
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
            <span className="msg-row-time">{last ? listTime(world, last, today) : ''}</span>
          </span>
          <span className="msg-row-last">
            {chats[c.id]?.typing.length ? 'typing…' : last ? lastLine(last, medium.style)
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
  open: '', yes: 'You’re going', no: 'You can’t make it', played: 'You went', missed: 'You didn’t go', passed: 'The day went by'
};

/** A plan sent in a chat, with the player's answer. */
function InviteCard({ message, world, today }: { message: TextMessage; world: World; today: number }) {
  const invite = message.invite!;
  // Nobody can say yes to a day that is over.
  const status = invite.status === 'open' && invite.day < today ? 'passed' : invite.status;
  const answer = (yes: boolean) => void answerInvite(world, message.id, yes).catch(() => undefined);
  return (
    <div className="msg-invite">
      <span className="msg-invite-what">{invite.what}</span>
      {invite.where && <span className="msg-invite-where">{invite.where}</span>}
      <span className="msg-invite-when">{planWhen(world, invite, today)}</span>
      {status === 'open' && message.from === 'them' ? (
        <span className="msg-invite-answer">
          <button type="button" className="msg-invite-yes" onClick={() => answer(true)}>Yes</button>
          <button type="button" className="msg-invite-no" onClick={() => answer(false)}>Can’t</button>
        </span>
      ) : INVITE_STATE[status] && <span className="msg-invite-state">{INVITE_STATE[status]}</span>}
    </div>
  );
}

function Thread({
  world, today, person, thread, here, photos, onContact, onBack, onSend, onRetry, onDelete, onUnsend, player, passTo, onForward
}: {
  world: World;
  today: number;
  person: Character;
  thread: TextMessage[];
  /** In the room with the player: the chat can be read, not written in. */
  here: boolean;
  photos: PhotoDesk;
  onContact: () => void;
  onBack: () => void;
  onSend: (text: string, wantsPhoto?: boolean) => void;
  onRetry: () => void;
  onDelete: (m: TextMessage) => void;
  onUnsend: (m: TextMessage) => void;
  player: Character | undefined;
  /** Who a message here could be passed on to. */
  passTo: Character[];
  onForward: (m: TextMessage, toId: string) => void;
}) {
  const medium = mediumOf(world);
  const style = medium.style;
  const [picked, setPicked] = useState<string | null>(null);
  const [passing, setPassing] = useState(false);
  useEffect(() => { setPassing(false); }, [picked]);
  /** Voice messages whose words are on show. */
  const [heard, setHeard] = useState<ReadonlySet<string>>(NOBODY);
  const replying = useTextDesk((s) => s.replying[person.id]);
  /** An answer is on its way, and they have read what it is to. */
  const coming = useTextDesk((s) => person.id in s.chats);
  const seen = useTextDesk((s) => !!s.chats[person.id]?.seen);
  const last = thread[thread.length - 1];
  const scroll = useStayAtEnd(person.id, last, picked);

  // Their latest run, which "Try again" replaces.
  const lastRun = new Set<string>();
  for (let i = thread.length - 1; i >= 0 && thread[i].from === 'them' && !thread[i].remembered && !thread[i].fromTurn; i--) lastRun.add(thread[i].id);
  const lastPlayer = [...thread].reverse().find((m) => m.from === 'player' && !m.unsent);
  const answered = !!lastPlayer && thread.some((m) => m.from === 'them' && m.createdAt > lastPlayer.createdAt);
  const read = answered || !!lastPlayer?.reaction || !!lastPlayer?.quiet?.seen || seen;
  const first = person.name.split(/\s+/)[0];
  const whose = (from: TextMessage['from']) => (from === 'player' ? 'You' : first);
  const answers = thread.find((m) => m.id === replying);

  const pieces: ReactNode[] = [];
  thread.forEach((m, i) => {
    const prev = thread[i - 1];
    const next = thread[i + 1];
    const when = timeAbove(world, m, prev, today);
    if (when) pieces.push(<div key={`t-${m.id}`} className="msg-when">{when}</div>);
    const mine = m.from === 'player';
    if (m.unsent) {
      pieces.push(<Unsent key={m.id} who={whose(m.from)} />);
      return;
    }
    const endOfRun = next?.from !== m.from || !!timeAbove(world, next, m, today);
    const startOfRun = prev?.from !== m.from || !!when;
    pieces.push(
      <div key={m.id} className={`msg-line ${mine ? 'msg-mine' : 'msg-theirs'}${endOfRun ? ' msg-end' : ''}${startOfRun ? ' msg-start' : ''}`}>
        {!mine && (
          <span className="msg-face">
            {endOfRun && <Avatar c={person} size={30} portrait={faceFor(person, m.text)} />}
          </span>
        )}
        <div className={`msg-stack${m.reaction ? ' msg-reacted' : ''}`}>
          {m.storyReply && <span className="msg-story-quote">Replied to {mine ? 'their' : 'your'} story · {m.storyReply}</span>}
          {m.quote && <Quote who={whose(m.quote.from)} quote={m.quote} />}
          {(() => {
            const bubble = m.voice ? (
              <VoiceBubble
                message={m}
                said={heard.has(m.id)}
                open={picked === m.id}
                onPick={() => { setHeard(new Set(heard).add(m.id)); setPicked(picked === m.id ? null : m.id); }}
              />
            ) : (m.text || (!m.photo && !m.invite && !m.forwarded)) && (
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
          {m.reaction && <ReactionMarks reactions={[{ by: mine ? person.name : 'You', emoji: m.reaction }]} />}
          {picked === m.id && (
            <div className="msg-actions">
              {!mine && style === 'phone' && (
                <ReactionPicker any={bothAdults(person, player)} current={m.reaction} onPick={(r) => { setPicked(null); void reactTo(m, r); }} />
              )}
              {style === 'phone' && !here && (
                <button type="button" className="msg-action" onClick={() => { setPicked(null); replyTo(person.id, m.id); }}>Reply</button>
              )}
              {(lastRun.has(m.id) || (m.id === lastPlayer?.id && !answered)) && !coming && !here && (
                <button type="button" className="msg-action" onClick={() => { setPicked(null); onRetry(); }}>Try again</button>
              )}
              {coming && m.id === lastPlayer?.id && (
                <button type="button" className="msg-action" onClick={() => { setPicked(null); void stopAnswer(person.id); }}>Stop answer</button>
              )}
              {!passing && passTo.length > 0 && forwardable(m, person, player) && (
                <button type="button" className="msg-action" onClick={() => setPassing(true)}>{FORWARD_WORD[style]}</button>
              )}
              {mine && style === 'phone' && !m.forwarded && !m.fromTurn && (
                <button type="button" className="msg-action" onClick={() => { setPicked(null); onUnsend(m); }}>Unsend</button>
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
        <div className="msg-lines">
          {thread.length === 0 && !coming && !here && (
            <p className="msg-empty">Nothing yet. {`${medium.verb[0]?.toUpperCase() ?? ''}${medium.verb.slice(1)}`} {first}.</p>
          )}
          {pieces}
          {!coming && last?.quiet?.until && !last.quiet.seen && !last.fromTurn && style === 'phone' && (
            <p className="msg-silenced">{first} has notifications silenced</p>
          )}
          {!coming && !here && last?.from === 'player' && (!last.quiet || last.fromTurn) && !last.reaction && !last.unsent && (
            <button type="button" className="msg-again" onClick={onRetry}>Ask again</button>
          )}
          <Dots chatId={person.id} look={style} writer={() => ({ name: person.name, face: <Avatar c={person} size={30} /> })} />
        </div>
      </div>
      {here ? (
        <p className="msg-here">{first} is here with you. Talk to them in the story.</p>
      ) : (
        <ChatBox
          chatId={person.id}
          look={style}
          label={`Message to ${person.name}`}
          placeholder={style === 'letter' ? `Dear ${first},` : style === 'telegram' ? 'Wire text' : 'Message'}
          focus
          quoting={answers && { who: whose(answers.from), quote: quoteOf(answers) }}
          before={(draft) => style !== 'telegram' && (
            <button
              type="button"
              className="msg-camera"
              onClick={() => {
                setDraft(person.id, '');
                setPicked(null);
                onSend(draft.trim() || ASK_PHOTO[style], true);
              }}
              aria-label={`Ask ${first} for a photo`}
              title={`Ask ${first} for a photo`}
            >
              <svg width="24" height="20" viewBox="0 0 24 20" aria-hidden><path d="M3 4.5h3.6L8.4 2h7.2l1.8 2.5H21a1.5 1.5 0 011.5 1.5v10.5A1.5 1.5 0 0121 18H3a1.5 1.5 0 01-1.5-1.5V6A1.5 1.5 0 013 4.5z" fill="none" strokeWidth="1.7" strokeLinejoin="round" /><circle cx="12" cy="11" r="3.8" fill="none" strokeWidth="1.7" /></svg>
            </button>
          )}
          onSend={(text) => { setPicked(null); onSend(text); }}
        />
      )}
    </div>
  );
}
