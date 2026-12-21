/**
 * Messages (beta): group chat screens inside the phone: making a group, and the group's chat.
 * The phone (MessagesPhone) holds the state and the calls; these only draw and report taps.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { GROUP_MAX, GROUP_MIN } from '../messaging';
import type { Character, ChatGroup, MessagingStyle, TextMessage, World } from '../types';
import { Face } from '../ui/Face';
import { characterPortraits, formatStoryDateShort, worldCalendar } from '../worldOps';

export function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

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
  world, group, members, characters, thread, here, look, replying, landing, busyElsewhere, onLand, onBack, onSend, onDelete, onLeave, onStop
}: {
  world: World;
  group: ChatGroup;
  members: Character[];
  characters: Character[];
  thread: TextMessage[];
  here: Set<string>;
  look: MessagingStyle;
  replying: boolean;
  landing: boolean;
  busyElsewhere: boolean;
  onLand: () => void;
  onBack: () => void;
  onSend: (text: string) => void;
  onDelete: (m: TextMessage) => void;
  onLeave: () => void;
  onStop: () => void;
}) {
  const cal = worldCalendar(world);
  const [draft, setDraft] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [info, setInfo] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const busy = replying || landing;
  const nearby = members.filter((c) => here.has(c.id));
  const free = members.filter((c) => !here.has(c.id));

  useEffect(() => {
    const el = scroll.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread.length, replying, landing, group.id]);

  const submit = () => {
    const text = draft.trim();
    if (!text || busy || busyElsewhere || !free.length) return;
    setDraft('');
    onSend(text);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && (look !== 'letter' || e.ctrlKey || e.metaKey)) {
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
      pieces.push(<div key={`t-${m.id}`} className="msg-when">{[day, clockTime(m.createdAt)].filter(Boolean).join(' · ')}</div>);
    }
    const mine = m.from === 'player';
    const sender = mine ? undefined : characters.find((c) => c.id === m.senderId);
    const same = (a?: TextMessage) => !!a && a.from === m.from && a.senderId === m.senderId;
    const startOfRun = !same(prev) || newDay;
    const endOfRun = !same(next) || next?.storyDay !== m.storyDay;
    pieces.push(
      <div key={m.id} className={`msg-line ${mine ? 'msg-mine' : 'msg-theirs'}${endOfRun ? ' msg-end' : ''}${startOfRun ? ' msg-start' : ''}`}>
        {!mine && <span className="msg-face">{endOfRun && sender && <Avatar c={sender} size={30} />}</span>}
        <div className="msg-stack">
          {!mine && startOfRun && <span className="msg-gc-who">{sender ? firstName(sender) : 'Someone'}</span>}
          <button type="button" className="msg-bubble" aria-expanded={picked === m.id} onClick={() => setPicked(picked === m.id ? null : m.id)}>
            <span className="msg-text">{m.text}</span>
          </button>
          {picked === m.id && (
            <div className="msg-actions">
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
        {thread.length === 0 && !replying && <p className="msg-empty">Nothing yet. Say something to everyone.</p>}
        {pieces}
        {busy && (
          <div className="msg-line msg-theirs msg-end msg-start">
            <span className="msg-face" />
            <div className="msg-stack">
              <button type="button" className="msg-bubble msg-typing" onClick={landing ? onLand : onStop} aria-label={`Someone is writing. ${landing ? 'Show the rest' : 'Stop'}`}>
                {look === 'phone' ? <><i /><i /><i /></> : <span className="msg-text">…</span>}
              </button>
            </div>
          </div>
        )}
      </div>
      {nearby.length > 0 && (
        <p className="msg-here">{nearby.map(firstName).join(' and ')} {nearby.length === 1 ? 'is' : 'are'} with you and won’t write here.</p>
      )}
      {free.length > 0 && (
        <div className="msg-compose">
          <textarea
            rows={look === 'letter' ? 3 : 1}
            value={draft}
            maxLength={2000}
            placeholder="Message"
            aria-label={`Message to ${group.name}`}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
          />
          <button type="button" className="msg-send" disabled={!draft.trim() || busy || busyElsewhere} onClick={submit} aria-label="Send">
            {look === 'letter' ? 'Send' : (
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
