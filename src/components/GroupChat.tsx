/**
 * Messages (beta): group chat screens inside the phone: making a group, and the group's chat.
 * The phone (MessagesPhone) holds the state and the calls; these only draw and report taps.
 */
import { useState, type ReactNode } from 'react';
import { reactTo } from '../ai/messages';
import { GROUP_MAX, GROUP_MIN, quoteOf } from '../messaging';
import { replyTo, stopAnswer, useTextDesk } from '../store/textDesk';
import { reactionKey } from '../textPace';
import type { Character, ChatGroup, MessagingStyle, TextMessage, World } from '../types';
import { Face } from '../ui/Face';
import { useStayAtEnd } from '../ui/stayAtEnd';
import { timeAbove } from '../messageTimes';
import { characterPortraits } from '../worldOps';
import { ChatBox, Dots, Quote, Unsent } from './ChatParts';
import { ReactionMarks, ReactionPicker } from './MessagesPhoto';

function Avatar({ c, size }: { c: Character; size: 30 | 46 | 56 }) {
  return (
    <span className={`msg-av msg-av-${size}`}>
      <Face hue={c.hue} size={size} portrait={characterPortraits(c)[0]} clipId={c.avatarClipId} name={c.name} />
    </span>
  );
}

const firstName = (c: Character) => c.name.trim().split(/\s+/)[0];

/** Two faces, one over the other, where one face would go. */
export function GroupFaces({ members, size = 46 }: { members: Character[]; size?: 46 | 56 }) {
  const [a, b] = members;
  return (
    <span className={`msg-gc-faces msg-gc-faces-${size}`} aria-hidden>
      {b && <Avatar c={b} size={30} />}
      {a && <Avatar c={a} size={30} />}
    </span>
  );
}

/** Pick two to six people in the phone, and a name if you like. */
export function GroupMaker({ contacts, busy, onBack, onMake }: {
  contacts: Character[];
  busy: boolean;
  onBack: () => void;
  onMake: (name: string, memberIds: string[]) => void;
}) {
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (id: string) =>
    setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : cur.length >= GROUP_MAX ? cur : [...cur, id]));
  return (
    <div className="msg-screen">
      <div className="msg-inbox-bar">
        <button type="button" className="msg-link" onClick={onBack}>Cancel</button>
        <button type="button" className="msg-link" disabled={picked.length < GROUP_MIN || busy} onClick={() => onMake(name, picked)}>Create</button>
      </div>
      <h2 className="msg-title">New group</h2>
      <div className="msg-edit">
        <label className="msg-edit-row">
          <span>Name</span>
          <input value={name} maxLength={40} placeholder="Optional" onChange={(e) => setName(e.target.value)} />
        </label>
      </div>
      <h3 className="msg-group">Pick {GROUP_MIN} to {GROUP_MAX} people · {picked.length} picked</h3>
      <div className="msg-list">
        <ul>
          {contacts.map((c) => {
            const on = picked.includes(c.id);
            return (
              <li key={c.id}>
                <button type="button" className="msg-row" aria-pressed={on} onClick={() => toggle(c.id)}>
                  <span className={on ? 'msg-gc-check msg-gc-check-on' : 'msg-gc-check'} aria-hidden />
                  <Avatar c={c} size={46} />
                  <span className="msg-row-body">
                    <span className="msg-row-name">{c.name}</span>
                    {c.role && <span className="msg-row-last">{c.role}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/** A group's chat: everyone's messages with their names, and a box to write to all of them. */
export function GroupThread({
  world, today, group, members, characters, thread, here, look, anyEmoji, onBack, onSend, onRetry, onDelete, onUnsend, onLeave
}: {
  world: World;
  today: number;
  group: ChatGroup;
  members: Character[];
  characters: Character[];
  thread: TextMessage[];
  here: Set<string>;
  look: MessagingStyle;
  /** Reactions beyond the quick ones: not with someone under 18 in it. */
  anyEmoji: boolean;
  onBack: () => void;
  onSend: (text: string) => void;
  onRetry: () => void;
  onDelete: (m: TextMessage) => void;
  onUnsend: (m: TextMessage) => void;
  onLeave: () => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [info, setInfo] = useState(false);
  const coming = useTextDesk((s) => group.id in s.chats);
  const last = thread[thread.length - 1];
  const scroll = useStayAtEnd(group.id, last, picked);
  const nearby = members.filter((c) => here.has(c.id));
  const free = members.filter((c) => !here.has(c.id));
  const unshown = useTextDesk((s) => s.unshown);
  const replying = useTextDesk((s) => s.replying[group.id]);
  const answers = thread.find((m) => m.id === replying);
  const whose = (m: Pick<TextMessage, 'from' | 'senderId'>) => {
    const c = m.from === 'player' ? undefined : characters.find((x) => x.id === m.senderId);
    return m.from === 'player' ? 'You' : c ? firstName(c) : 'Someone';
  };

  const pieces: ReactNode[] = [];
  thread.forEach((m, i) => {
    const prev = thread[i - 1];
    const next = thread[i + 1];
    const when = timeAbove(world, m, prev, today);
    if (when) pieces.push(<div key={`t-${m.id}`} className="msg-when">{when}</div>);
    const mine = m.from === 'player';
    if (m.unsent) {
      pieces.push(<Unsent key={m.id} who={whose(m)} />);
      return;
    }
    const reactions = (m.reactions ?? []).filter((r) => !unshown.has(reactionKey(m.id, r.by)));
    const sender = mine ? undefined : characters.find((c) => c.id === m.senderId);
    const same = (a?: TextMessage): a is TextMessage => !!a && a.from === m.from && a.senderId === m.senderId;
    const startOfRun = !same(prev) || !!when;
    const endOfRun = !same(next) || !!timeAbove(world, next, m, today);
    pieces.push(
      <div key={m.id} className={`msg-line ${mine ? 'msg-mine' : 'msg-theirs'}${endOfRun ? ' msg-end' : ''}${startOfRun ? ' msg-start' : ''}`}>
        {!mine && <span className="msg-face">{endOfRun && sender && <Avatar c={sender} size={30} />}</span>}
        <div className={`msg-stack${reactions.length ? ' msg-reacted' : ''}`}>
          {!mine && startOfRun && <span className="msg-gc-who">{whose(m)}</span>}
          {m.quote && <Quote who={whose(m.quote)} quote={m.quote} />}
          <button type="button" className="msg-bubble" aria-expanded={picked === m.id} onClick={() => setPicked(picked === m.id ? null : m.id)}>
            <span className="msg-text">{m.text}</span>
          </button>
          <ReactionMarks reactions={reactions.map((r) => ({ ...r, by: r.by === 'player' ? 'You' : whose({ from: 'them', senderId: r.by }) }))} />
          {picked === m.id && (
            <div className="msg-actions">
              {!mine && look === 'phone' && (
                <ReactionPicker
                  any={anyEmoji}
                  current={m.reactions?.find((r) => r.by === 'player')?.emoji}
                  onPick={(r) => { setPicked(null); void reactTo(m, r); }}
                />
              )}
              {look === 'phone' && free.length > 0 && (
                <button type="button" className="msg-action" onClick={() => { setPicked(null); replyTo(group.id, m.id); }}>Reply</button>
              )}
              {coming && mine && m.id === last.id && (
                <button type="button" className="msg-action" onClick={() => { setPicked(null); void stopAnswer(group.id); }}>Stop answer</button>
              )}
              {mine && look === 'phone' && (
                <button type="button" className="msg-action" onClick={() => { setPicked(null); onUnsend(m); }}>Unsend</button>
              )}
              <button type="button" className="msg-action msg-action-danger" onClick={() => { setPicked(null); onDelete(m); }}>Delete</button>
            </div>
          )}
        </div>
      </div>
    );
    if (m.filed?.length) pieces.push(<p key={`${m.id}-filed`} className="msg-filed">Saved to the story: {m.filed.join(' · ')}</p>);
  });

  return (
    <div className="msg-screen">
      <div className="msg-head">
        <button type="button" className="msg-back" onClick={onBack} aria-label="Back">
          <svg width="12" height="20" viewBox="0 0 12 20" aria-hidden><path d="M10 2L2 10l8 8" fill="none" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <button type="button" className="msg-head-who" aria-expanded={info} onClick={() => setInfo(!info)} aria-label={`${group.name}: who is in it`}>
          <GroupFaces members={members} size={56} />
          <span className="msg-head-name">{group.name}</span>
          <span className="msg-gc-sub">{members.map(firstName).join(', ')}</span>
        </button>
        <span className="msg-head-pad" />
      </div>
      {info && (
        <div className="msg-gc-info">
          <ul>
            {members.map((c) => (
              <li key={c.id}><Avatar c={c} size={30} />{c.name}{here.has(c.id) ? <span className="msg-gc-near"> · with you</span> : null}</li>
            ))}
          </ul>
          <button type="button" className="msg-action msg-action-danger" onClick={onLeave}>Leave group</button>
        </div>
      )}
      <div className="msg-thread" ref={scroll}>
        <div className="msg-lines">
          {thread.length === 0 && !coming && <p className="msg-empty">Nothing yet. Say something to everyone.</p>}
          {pieces}
          {!coming && free.length > 0 && last?.from === 'player' && !last.reactions?.length && !last.unsent && (
            <button type="button" className="msg-again" onClick={onRetry}>Ask again</button>
          )}
          <Dots
            chatId={group.id}
            look={look}
            writer={(id) => {
              const who = members.find((c) => c.id === id);
              return who ? { name: who.name, over: firstName(who), face: <Avatar c={who} size={30} /> } : {};
            }}
          />
        </div>
      </div>
      {nearby.length > 0 && (
        <p className="msg-here">{nearby.map(firstName).join(' and ')} {nearby.length === 1 ? 'is' : 'are'} with you and won’t write here.</p>
      )}
      {free.length > 0 && (
        <ChatBox
          chatId={group.id}
          look={look}
          label={`Message to ${group.name}`}
          placeholder="Message"
          quoting={answers && { who: whose(answers), quote: quoteOf(answers) }}
          onSend={(text) => { setPicked(null); onSend(text); }}
        />
      )}
    </div>
  );
}
