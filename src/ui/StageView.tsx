import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { parseSpeakSegments } from '../ai/dialogueFormat';
import { CharacterProfile } from '../components/CharacterProfile';
import type { Character } from '../types';
import { Sheet } from './bits';
import { Face } from './Face';
import { LivingClip } from './LivingClip';
import { Button, cx } from './kit';
import { presenceChange, replyKey, speakerAt, stageOrder, stepLine } from './presence';

/** One line of the story as the Stage shows it. */
export interface StageLine {
  key: string;
  speakerId?: string;
  speaker?: string;
  /** The face this line reads as (an expression when one is made), else their photo. */
  portrait?: string | null;
  kind: string;
  text: string;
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
  /** Their living avatar, set only when `face` is their main portrait. */
  clipId?: string | null;
  mood?: string;
  character?: Character;
}

const LEAVE_MS = 520;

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

function LineText({ line }: { line: StageLine }) {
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

function LineView({ line }: { line: StageLine }) {
  return (
    <p className="m-0 text-base leading-relaxed text-fg">
      {line.speaker && <span className="mr-2 font-ui text-xs font-semibold uppercase tracking-wide text-accent">{line.speaker}</span>}
      <LineText line={line} />
    </p>
  );
}

/**
 * The visual-novel layout: the place behind, the people present standing in it, and the
 * latest reply in a box at the bottom, one line at a time. The speaker steps forward.
 * Read and Write are untouched; this only shows what the story already holds.
 */
export function StageView({
  backdrop, dim, blur, stain, people, lines, history, streaming, tail, narrow, cast, mature, onEditPerson
}: {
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
  mature: boolean;
  onEditPerson: (id: string) => void;
}) {
  const key = replyKey(lines.map((l) => l.key));
  const [index, setIndex] = useState(0);
  const [all, setAll] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [profileId, setProfileId] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // Sheets go up to the story shell: inside the Stage they would sit under the header and composer.
  const [shell, setShell] = useState<Element | null>(null);
  useEffect(() => { setShell(rootRef.current?.closest('.story-world') ?? document.body); }, []);

  // Opening a chapter starts at the first line. Once a reply has been watched being written,
  // the box follows the newest line instead, and Back steps through it again.
  const followRef = useRef(false);
  if (streaming) followRef.current = true;
  useEffect(() => {
    setIndex(followRef.current ? Math.max(0, lines.length - 1) : 0);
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

  // The whole reply scrolls to its end as it is written.
  useEffect(() => {
    if (showAll && boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [showAll, lines.length, streaming]);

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

  const current = lines[at];
  const profile = profileId ? cast.find((c) => c.id === profileId) : undefined;

  return (
    <div ref={rootRef} className="stage-view relative h-full min-h-0 overflow-hidden bg-canvas" data-stage>
      {/* The place, behind everything. */}
      {backdrop
        ? <img src={backdrop} alt="" aria-hidden="true" className={cx('absolute inset-0 size-full object-cover scale-105', blurClass(blur))} />
        : stain}
      {backdrop && <div aria-hidden="true" className={cx('absolute inset-0 bg-black', dimClass(dim))} />}

      {/* The people present. */}
      <div
        role="list"
        aria-label="Here now"
        className={cx('absolute inset-x-0 top-4 flex items-end justify-center px-3', narrow ? 'bottom-40 gap-2' : 'bottom-44 gap-6')}
      >
        {shown.map((p) => {
          const isSpeaking = p.id === speaking;
          const face = isSpeaking && current?.speakerId === p.id && current.portrait ? current.portrait : p.face;
          const state = leaving.some((l) => l.id === p.id) ? 'stage-leave' : arrived.includes(p.id) ? 'stage-enter' : '';
          return (
            <div
              key={p.id}
              role="listitem"
              className={cx(
                'stage-person relative flex h-full min-w-0 flex-col items-center justify-end',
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
              className={cx('relative flex min-w-0 cursor-pointer flex-col items-center justify-end gap-2 border-0 bg-transparent p-0', p.figure && 'h-full')}
            >
              {p.figure ? (
                <>
                  <img src={p.figure} alt="" className={cx('min-h-0 w-auto flex-1 object-contain object-bottom drop-shadow-xl', narrow ? 'max-w-24' : 'max-w-64')} />
                  {face && (
                    <img src={face} alt="" className="absolute right-0 top-2 size-12 rounded-full border-2 border-surface object-cover object-top shadow-md md:size-16" />
                  )}
                </>
              ) : face ? (
                <span className={cx('relative block overflow-hidden rounded-lg shadow-xl', narrow ? 'size-28' : 'size-48 lg:size-60')}>
                  <img src={face} alt="" className="size-full object-cover object-top" />
                  {face === p.face && <LivingClip clipId={p.clipId} />}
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
      <div className={cx('absolute inset-x-0 bottom-0', narrow ? 'p-2' : 'p-5')}>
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
            <Button variant="quiet" size="sm" onClick={() => setHistoryOpen(true)}>History</Button>
            {!showAll && !streaming && next !== null && (
              <Button variant="secondary" size="sm" onClick={advance} aria-label="Next line">Next ▸</Button>
            )}
          </div>
        </div>
      </div>

      {shell && createPortal(<>
      <Sheet open={historyOpen} onClose={() => setHistoryOpen(false)} narrow={narrow} width={560}>
        <div className="flex flex-col gap-3 p-4">
          <h2 className="m-0 text-sm font-semibold text-fg-muted">This chapter so far</h2>
          {history.map((l) => <LineView key={l.key} line={l} />)}
        </div>
      </Sheet>

      <Sheet open={!!profile} onClose={() => setProfileId(null)} narrow={narrow} width={640}>
        {profile && (
          <div className="flex flex-col gap-3 p-4">
            <div className="flex items-center gap-3">
              <Face hue={profile.hue} size={48} portrait={shown.find((p) => p.id === profile.id)?.face ?? null} clipId={shown.find((p) => p.id === profile.id)?.clipId} name={profile.name} />
              <div className="min-w-0 flex-1">
                <h2 className="m-0 truncate text-lg text-fg">{profile.name}</h2>
                {profile.state.emotion.trim() && <p className="m-0 text-xs text-fg-muted">{profile.state.emotion}</p>}
              </div>
            </div>
            <CharacterProfile c={profile} cast={cast} mature={mature} onEdit={() => onEditPerson(profile.id)} />
          </div>
        )}
      </Sheet>
      </>, shell)}
    </div>
  );
}
