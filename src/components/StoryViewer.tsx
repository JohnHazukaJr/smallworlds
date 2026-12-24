/**
 * Messages (beta): the rings of story posts across the top of the inbox, and a post full screen,
 * one after another, with a box to answer it. An answer goes to their chat, quoting the post.
 */
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { markPostSeen } from '../ai/stories';
import { listTime } from '../messageTimes';
import type { Character, TextMessage, World } from '../types';
import { Face } from '../ui/Face';
import { characterPortraits } from '../worldOps';
import type { PhotoDesk } from './MessagesPhoto';

export interface PostRing {
  person: Character;
  posts: TextMessage[];
  unseen: boolean;
}

const SHOWN_MS = 6000;

/** What a post was, for the chat it is answered in. */
export function postSummary(post: TextMessage): string {
  const caption = post.text.trim();
  if (!post.photo) return `"${caption}"`;
  return `a photo of ${post.photo.shows}${caption ? `, captioned "${caption}"` : ''}`;
}

export function StoryRings({ rings, onOpen }: { rings: PostRing[]; onOpen: (index: number) => void }) {
  if (!rings.length) return null;
  return (
    <ul className="msg-rings" aria-label="Stories">
      {rings.map((r, i) => (
        <li key={r.person.id}>
          <button type="button" className="msg-ring-btn" onClick={() => onOpen(i)} aria-label={`${r.person.name}'s story${r.unseen ? ', new' : ''}`}>
            <span className={r.unseen ? 'msg-ring msg-ring-new' : 'msg-ring'}>
              <span className="msg-av msg-av-56">
                <Face hue={r.person.hue} size={56} portrait={characterPortraits(r.person)[0]} clipId={r.person.avatarClipId} name={r.person.name} />
              </span>
            </span>
            <span className="msg-ring-name">{r.person.name.trim().split(/\s+/)[0]}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function StoryViewer({ world, rings, start, today, desk, onClose, onReply }: {
  world: World;
  rings: PostRing[];
  start: number;
  today: number;
  desk: PhotoDesk;
  onClose: () => void;
  onReply: (person: Character, post: TextMessage, text: string) => void;
}) {
  const [at, setAt] = useState({ ring: start, post: 0 });
  const [draft, setDraft] = useState('');
  const [typing, setTyping] = useState(false);
  const ring = rings[at.ring];
  const post = ring?.posts[at.post];
  const picture = useLiveQuery(() => (post?.photo ? db.messagePhotos.get(post.id) : undefined), [post?.id]);
  const making = !!post && !!desk.making[post.id];
  const failed = !!post && !!desk.failed[post.id];

  const next = () => {
    if (!ring) return;
    if (at.post + 1 < ring.posts.length) setAt({ ring: at.ring, post: at.post + 1 });
    else if (at.ring + 1 < rings.length) setAt({ ring: at.ring + 1, post: 0 });
    else onClose();
  };
  const back = () => {
    if (at.post > 0) setAt({ ring: at.ring, post: at.post - 1 });
    else if (at.ring > 0) setAt({ ring: at.ring - 1, post: 0 });
  };

  useEffect(() => {
    if (!post) return;
    void markPostSeen(post);
    // Opening it is asking for it: the picture is made now, once.
    if (post.photo && !desk.making[post.id] && !desk.failed[post.id]) {
      void db.messagePhotos.get(post.id).then((kept) => { if (!kept) void desk.make(post.id); });
    }
  }, [post?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // On to the next after a while, unless they are answering it or it is still being made.
  const waiting = typing || making;
  useEffect(() => {
    if (!post || waiting) return;
    const t = window.setTimeout(next, SHOWN_MS);
    return () => window.clearTimeout(t);
  }, [post?.id, waiting]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing) return;
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key === 'ArrowRight') next();
      if (e.key === 'ArrowLeft') back();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  if (!ring || !post) return null;
  const send = () => {
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    onReply(ring.person, post, text);
  };
  return (
    <div className="msg-story" role="dialog" aria-modal="true" aria-label={`${ring.person.name}'s story`}>
      <div className="msg-story-bars" aria-hidden>
        {ring.posts.map((p, i) => (
          <span key={p.id} className={i < at.post ? 'msg-story-bar msg-story-bar-done' : i === at.post ? `msg-story-bar msg-story-bar-now${waiting ? ' msg-story-bar-held' : ''}` : 'msg-story-bar'} />
        ))}
      </div>
      <div className="msg-story-head">
        <span className="msg-av msg-av-30">
          <Face hue={ring.person.hue} size={30} portrait={characterPortraits(ring.person)[0]} clipId={ring.person.avatarClipId} name={ring.person.name} />
        </span>
        <span className="msg-story-name">{ring.person.name}</span>
        <span className="msg-story-when">{listTime(world, post, today)}</span>
        <button type="button" className="msg-story-close" aria-label="Close" onClick={onClose}>×</button>
      </div>
      <div className="msg-story-body">
        {picture ? <img className="msg-story-pic" src={picture.dataUrl} alt={post.photo?.shows ?? ''} />
          : post.photo && making ? <span className="msg-story-wait">Loading…</span>
            : null}
        {post.text && <span className={picture ? 'msg-story-caption' : 'msg-story-words'}>{post.text}</span>}
        {post.photo && failed && !post.text && <span className="msg-story-words">{post.photo.shows}</span>}
        <button type="button" className="msg-story-prev" aria-label="Previous" onClick={back} />
        <button type="button" className="msg-story-next" aria-label="Next" onClick={next} />
      </div>
      <div className="msg-story-reply">
        <input
          value={draft}
          maxLength={500}
          placeholder={`Reply to ${ring.person.name.trim().split(/\s+/)[0]}…`}
          aria-label={`Reply to ${ring.person.name}`}
          onFocus={() => setTyping(true)}
          onBlur={() => setTyping(false)}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } if (e.key === 'Escape') onClose(); }}
        />
        <button type="button" className="msg-story-send" disabled={!draft.trim()} onClick={send}>Send</button>
      </div>
    </div>
  );
}
