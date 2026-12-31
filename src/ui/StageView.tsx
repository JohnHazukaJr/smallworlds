import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { parseSpeakSegments } from '../ai/dialogueFormat';
import { CharacterProfile } from '../components/CharacterProfile';
import { WalkOnCard } from '../components/WalkOnCard';
import { SeeOff } from '../components/WhoIsHere';
import type { Character, EpisodeGuest, SentBy } from '../types';
import { Sheet } from './bits';
import { Face } from './Face';
import { LivingClip } from './LivingClip';
import { Button, cx } from './kit';
import { SentContext, SentWords, WithSent, type SentInLine } from './SentWords';
import { onStage, presenceChange, replyKey, replyStartIndex, speakerAt, stageOrder, stepLine } from './presence';

/** One line of the story as the Stage shows it. */
export interface StageLine {
  key: string;
  /** The passage this line is part of. */
  turnId?: string;
  speakerId?: string;
  speaker?: string;
  /** The face this line reads as (an expression when one is made), else their photo. */
  portrait?: string | null;
  kind: string;
  text: string;
  /** The player wrote it. */
  yours?: boolean;
  /** For kind === 'sent': how it came, and whose chat it is in. */
  via?: SentBy;
  chatId?: string;
  /** A line of the player's that sends a message. */
  sent?: SentInLine;
}

/** Someone standing on the Stage. */
export interface StagePerson {
  id: string;
  name: string;
  hue: number;
  /** Their face right now: the expression their mood reads as, else their photo. */
  face?: string | null;
  /** A full-body picture, when one was made. */
  figure?: string;
  /** Their main photo: the first frame of their living avatar. */
  photo?: string | null;
  /** Their living avatar. When set it is always the picture on the Stage, over any mood face. */
  clipId?: string | null;
  mood?: string;
  character?: Character;
  /** A background person: they have a few lines instead of a card. */
  walkOn?: EpisodeGuest;
}

const LEAVE_MS = 520;

/** Plates are sized in components.css by how many share the row (most it sizes for). */
const MAX_PLATE_COUNT = 8;
/** Spotlight: only whoever is speaking stands on the Stage, as big as it allows. */
const SPOTLIGHT_KEY = 'sw-stage-spotlight';

function readSpotlight(): boolean {
  try { return localStorage.getItem(SPOTLIGHT_KEY) === '1'; } catch { return false; }
}

/** Dim and blur prefs as token classes, so the Stage keeps no inline styles. */
const DIM = ['opacity-0', 'opacity-10', 'opacity-20', 'opacity-30', 'opacity-40', 'opacity-50', 'opacity-60', 'opacity-70', 'opacity-80', 'opacity-90'];
function dimClass(pct: number): string {
  return DIM[Math.max(0, Math.min(9, Math.round(pct / 10)))];
}
function blurClass(px: number): string {
  if (px <= 0) return 'blur-none';
  if (px <= 4) return 'blur-xs';
  if (px <= 8) return 'blur-sm';
  if (px <= 12) return 'blur-md';
  if (px <= 16) return 'blur-lg';
  return 'blur-xl';
}

export function LineText({ line }: { line: StageLine }) {
  if (line.sent) return <WithSent sent={line.sent} words={(text) => <LineText line={{ ...line, text, sent: undefined }} />} />;
  if (line.kind === 'sent') return <SentWords text={line.text} via={line.via} personId={line.chatId} />;
  if (line.kind !== 'speak') return <span className="serif italic">{line.text}</span>;
  return (
    <span className="serif">
      {parseSpeakSegments(line.text).map((s, i) =>
        s.kind === 'break' ? <br key={i} />
          : s.kind === 'action' ? <em key={i} className="text-fg-muted">{s.text} </em>
            : s.kind === 'speech' ? <span key={i}>“{s.text}” </span>
              : <span key={i}>{s.text} </span>
      )}
    </span>
  );
}

/** Who it is from, and that it was sent. */
export const speakerLabel = ({ speaker, via }: StageLine): string => [speaker, via].filter(Boolean).join(' · ');

function LineView({ line, tools }: { line: StageLine; tools?: ReactNode }) {
  const text = (
    <p className="m-0 min-w-0 flex-1 text-base leading-relaxed text-fg">
      {line.speaker && <span className="mr-2 font-ui text-xs font-semibold uppercase tracking-wide text-accent">{speakerLabel(line)}</span>}
      <LineText line={line} />
    </p>
  );
  if (!tools) return text;
  return (
    <div className="flex items-start gap-1">
      {text}
      <div className="shrink-0">{tools}</div>
    </div>
  );
}

export interface StageProps {
  backdrop?: string;
  dim: number;
  blur: number;
  stain?: ReactNode;
  people: StagePerson[];
  lines: StageLine[];
  history: StageLine[];
  streaming: boolean;
  tail?: ReactNode;
  narrow: boolean;
  cast: Character[];
  onEditPerson: (id: string) => void;
  /** Take somebody out of the scene, or out of the story for good. */
  onSeeOff?: (id: string, forGood: boolean) => void;
  /** The menu for one line (edit, delete, rewind…). `onPicked` closes the History sheet first. */
  toolsFor?: (line: StageLine, opts: { onPicked: () => void; above?: boolean }) => ReactNode;
}

/**
 * The visual-novel layout: the place behind, the people present standing in it, and the
 * latest reply in a box at the bottom, one line at a time. The speaker steps forward.
 * Read and Write are untouched; this only shows what the story already holds.
 */
export function StageView({
  backdrop, dim, blur, stain, people, lines, history, streaming, tail, narrow, cast, onEditPerson, onSeeOff, toolsFor
}: StageProps) {
  const key = replyKey(lines.map((l) => l.key));
  const [index, setIndex] = useState(0);
  const [all, setAll] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [spotlight, setSpotlightState] = useState(readSpotlight);
  const setSpotlight = (on: boolean) => {
    setSpotlightState(on);
    try { localStorage.setItem(SPOTLIGHT_KEY, on ? '1' : '0'); } catch { /* private mode: this session only */ }
  };
  const boxRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // Sheets go up to the story shell: inside the Stage they would sit under the header and composer.
  const [shell, setShell] = useState<Element | null>(null);
  useEffect(() => { setShell(rootRef.current?.closest('.story-world') ?? document.body); }, []);
  const closeHistory = useCallback(() => setHistoryOpen(false), []);
  const closeProfile = useCallback(() => setProfileId(null), []);

  // A reply reads from its first line, like a book: a new reply opens at the top and one
  // that grew opens at its first new line. Next steps on from there.
  const keysRef = useRef<string[]>([]);
  useEffect(() => {
    const keys = lines.map((l) => l.key);
    const from = replyStartIndex(keysRef.current, keys);
    keysRef.current = keys;
    setIndex(from);
    // In "All", bring that same line to the top of the box.
    const box = boxRef.current;
    const first = box?.children[from];
    if (box && first instanceof HTMLElement) box.scrollTop = first.offsetTop - box.offsetTop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const showAll = all;
  const at = Math.min(index, Math.max(0, lines.length - 1));
  const speaking = speakerAt(lines, showAll ? lines.length - 1 : at);
  const next = stepLine(at, lines.length);

  const advance = () => {
    if (showAll) return;
    if (next !== null) setIndex(next);
  };
  const back = () => setIndex((i) => Math.max(0, Math.min(i, lines.length - 1) - 1));

  // Space, Enter, or the right arrow steps on, unless someone is typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName))) return;
      if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight') {
        e.preventDefault();
        advance();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // While a reply is being written, the box follows the words as they come.
  useEffect(() => {
    if (streaming && boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [streaming, lines.length]);

  // Arrivals fade in; leavers hold their slot while they fade out.
  const presentIds = people.map((p) => p.id);
  const presentKey = presentIds.join('|');
  const prevIds = useRef<string[]>(presentIds);
  const order = useRef<string[]>(presentIds);
  const [arrived, setArrived] = useState<string[]>([]);
  const [leaving, setLeaving] = useState<StagePerson[]>([]);
  const lastPeople = useRef(people);
  useEffect(() => {
    const change = presenceChange(prevIds.current, presentIds);
    const gone = lastPeople.current.filter((p) => change.left.includes(p.id));
    prevIds.current = presentIds;
    lastPeople.current = people;
    if (change.arrived.length === 0 && gone.length === 0) return;
    setArrived(change.arrived);
    setLeaving(gone);
    const t = window.setTimeout(() => { setLeaving([]); setArrived([]); }, LEAVE_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presentKey]);
  order.current = stageOrder(presentIds, leaving.map((p) => p.id), order.current);
  const byId = useMemo(() => new Map([...leaving, ...people].map((p) => [p.id, p])), [people, leaving]);
  const shown = order.current.map((id) => byId.get(id)).filter((p): p is StagePerson => !!p);

  const standing = onStage(shown, speaking, spotlight);

  const current = lines[at];

  return (
    <div ref={rootRef} className="stage-view relative h-full min-h-0 overflow-hidden bg-canvas" data-stage>
      {/* The place, behind everything. */}
      {backdrop
        ? <img src={backdrop} alt="" aria-hidden="true" className={cx('absolute inset-0 size-full object-cover scale-105', blurClass(blur))} />
        : stain}
      {backdrop && <div aria-hidden="true" className={cx('absolute inset-0 bg-black', dimClass(dim))} />}

      {/* People above, the reply below, stacked: the people get whatever height the reply
          box leaves, so a plate can never run over the text on any screen. */}
      <div className="absolute inset-0 flex flex-col">
      <div
        role="list"
        aria-label="Here now"
        data-count={Math.min(Math.max(standing.length, 1), MAX_PLATE_COUNT)}
        data-wide={narrow ? undefined : ''}
        data-spotlight={spotlight ? '' : undefined}
        className="stage-people relative flex min-h-0 flex-1 items-end justify-center px-3 pt-4"
      >
        {standing.map((p) => {
          const isSpeaking = p.id === speaking;
          const face = isSpeaking && current?.speakerId === p.id && current.portrait ? current.portrait : p.face;
          // A living avatar is always the picture; moods are optional and only show in the label.
          const live = !!p.clipId && !!p.photo;
          const plate = 'stage-plate relative block overflow-hidden rounded-xl shadow-xl';
          const state = leaving.some((l) => l.id === p.id) ? 'stage-leave' : arrived.includes(p.id) ? 'stage-enter' : '';
          return (
            <div
              key={p.id}
              role="listitem"
              className={cx(
                'stage-person relative flex h-full min-h-0 min-w-0 origin-bottom flex-col items-center justify-end',
                'transition-all duration-500 motion-reduce:transition-none',
                speaking && !isSpeaking ? 'opacity-60 scale-95 brightness-75' : 'opacity-100',
                isSpeaking && 'z-10 scale-105',
                state
              )}
            >
            <button
              type="button"
              aria-label={`${p.name}${p.mood ? `, ${p.mood}` : ''}. Open their profile`}
              aria-current={isSpeaking || undefined}
              onClick={() => setProfileId(p.id)}
              className="relative flex h-full min-h-0 min-w-0 cursor-pointer flex-col items-center justify-end gap-2 border-0 bg-transparent p-0"
            >
              {live ? (
                <span className={plate}>
                  <img src={p.photo!} alt="" className="size-full object-cover object-top" />
                  <LivingClip clipId={p.clipId} />
                </span>
              ) : p.figure ? (
                <>
                  <img src={p.figure} alt="" className={cx('min-h-0 w-auto flex-1 object-contain object-bottom drop-shadow-xl', narrow ? 'max-w-24' : 'max-w-64')} />
                  {face && (
                    <img src={face} alt="" className="absolute right-0 top-2 size-12 rounded-full border-2 border-surface object-cover object-top shadow-md md:size-16" />
                  )}
                </>
              ) : face ? (
                <span className={plate}>
                  <img src={face} alt="" className="size-full object-cover object-top" />
                </span>
              ) : (
                <Face hue={p.hue} size={narrow ? 96 : 160} name={p.name} />
              )}
              <span className="max-w-full truncate rounded-md bg-surface/85 px-2 py-0.5 text-xs text-fg shadow-sm">
                <span className="font-semibold">{p.name}</span>
                {p.mood && !narrow && <span className="text-fg-muted"> · {p.mood}</span>}
              </span>
            </button>
            </div>
          );
        })}
      </div>

      {/* The latest reply, a line at a time. */}
      <div className={cx('relative z-20 shrink-0', narrow ? 'p-2' : 'p-5')}>
        <div className="mx-auto flex max-w-3xl flex-col gap-2 rounded-lg border border-line bg-surface/90 p-4 shadow-lg backdrop-blur-sm">
          <div
            ref={boxRef}
            role="log"
            aria-live="polite"
            onClick={advance}
            className={cx('flex flex-col gap-2 overflow-auto', narrow ? 'max-h-32' : 'max-h-40', !showAll && next !== null && 'cursor-pointer')}
          >
            {lines.length === 0 && !streaming && <p className="m-0 text-sm text-fg-muted">Nothing here yet. Write the first turn.</p>}
            {showAll
              ? lines.map((l) => <LineView key={l.key} line={l} />)
              : current && <LineView key={current.key} line={current} />}
            {streaming && tail}
          </div>
          <div className="flex items-center gap-1">
            {!showAll && lines.length > 1 && (
              <span className="text-xs text-fg-muted">{at + 1}/{lines.length}</span>
            )}
            <span className="flex-1" />
            {!showAll && at > 0 && (
              <Button variant="quiet" size="sm" onClick={back} aria-label="Previous line">◂ Back</Button>
            )}
            {lines.length > 1 && (
              <Button variant="quiet" size="sm" onClick={() => setAll((a) => !a)}>{all ? 'One at a time' : 'All'}</Button>
            )}
            {shown.length > 1 && (
              <Button variant="quiet" size="sm" aria-pressed={spotlight} onClick={() => setSpotlight(!spotlight)}
                title={spotlight ? 'Show everyone here' : 'Show only whoever is speaking, as big as the Stage allows'}>
                {spotlight ? 'Everyone' : 'Spotlight'}
              </Button>
            )}
            <Button variant="quiet" size="sm" onClick={() => setHistoryOpen(true)}>History</Button>
            {/* The line on screen: edit it, delete it, rewind to it. Every line is in History. */}
            {!showAll && !streaming && current && toolsFor?.(current, { onPicked: closeHistory, above: true })}
            {!showAll && !streaming && next !== null && (
              <Button variant="secondary" size="sm" onClick={advance} aria-label="Next line">Next ▸</Button>
            )}
          </div>
        </div>
      </div>
      </div>

      {shell && createPortal(<>
        <HistorySheet open={historyOpen} onClose={closeHistory} narrow={narrow} history={history} streaming={streaming} toolsFor={toolsFor} />
        <ProfileSheet id={profileId} onClose={closeProfile} narrow={narrow} people={shown} cast={cast} onEditPerson={onEditPerson} onSeeOff={onSeeOff} />
      </>, shell)}
    </div>
  );
}

/** Every line of the chapter, with the menu for each. */
export function HistorySheet({ open, onClose, narrow, history, streaming, toolsFor }: {
  open: boolean;
  onClose: () => void;
} & Pick<StageProps, 'narrow' | 'history' | 'streaming' | 'toolsFor'>) {
  const { style, onOpen } = useContext(SentContext);
  if (!open) return null;
  return (
    <Sheet open onClose={onClose} narrow={narrow} width={560}>
      <SentContext.Provider value={{ style, ...(onOpen ? { onOpen: (id) => { onClose(); onOpen(id); } } : {}) }}>
        <div className="flex flex-col gap-3 p-4">
          <h2 className="m-0 text-sm font-semibold text-fg-muted">This chapter so far</h2>
          {history.map((l) => <LineView key={l.key} line={l} tools={!streaming ? toolsFor?.(l, { onPicked: onClose }) : undefined} />)}
        </div>
      </SentContext.Provider>
    </Sheet>
  );
}

/** What is known about someone in the scene, and a way to see them off. */
export function ProfileSheet({ id, onClose, narrow, people, cast, onEditPerson, onSeeOff }: {
  id: string | null;
  onClose: () => void;
} & Pick<StageProps, 'narrow' | 'people' | 'cast' | 'onEditPerson' | 'onSeeOff'>) {
  const profile = id ? cast.find((c) => c.id === id) : undefined;
  const here = id ? people.find((p) => p.id === id) : undefined;
  const goes = here && onSeeOff && !profile?.isPlayer && (
    <SeeOff name={here.name} background={!!here.walkOn} onGo={(forGood) => { onClose(); onSeeOff(here.id, forGood); }} />
  );
  return (
    <Sheet open={!!profile || !!here?.walkOn} onClose={onClose} narrow={narrow} width={640}>
      {!profile && here?.walkOn && (
        <div className="flex flex-col gap-3 p-4">
          <div className="flex items-center gap-3">
            <Face hue={here.hue} size={48} name={here.name} />
            <h2 className="m-0 min-w-0 flex-1 truncate text-lg text-fg">{here.name}</h2>
          </div>
          <WalkOnCard g={here.walkOn} />
          {goes}
          <div><Button size="sm" variant="quiet" onClick={() => onEditPerson(here.id)}>Open in Cast</Button></div>
        </div>
      )}
      {profile && (
        <div className="flex flex-col gap-3 p-4">
          <div className="flex items-center gap-3">
            <Face hue={profile.hue} size={48} portrait={(here?.clipId ? here.photo : here?.face) ?? null} clipId={here?.clipId} name={profile.name} />
            <div className="min-w-0 flex-1">
              <h2 className="m-0 truncate text-lg text-fg">{profile.name}</h2>
              {profile.state.emotion.trim() && <p className="m-0 text-xs text-fg-muted">{profile.state.emotion}</p>}
            </div>
          </div>
          {goes}
          <CharacterProfile c={profile} cast={cast} onEdit={() => onEditPerson(profile.id)} />
        </div>
      )}
    </Sheet>
  );
}
