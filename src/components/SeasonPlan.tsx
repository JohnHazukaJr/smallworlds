import { useLiveQuery } from 'dexie-react-hooks';
import { useId, useState } from 'react';
import { currentsOn } from '../ai/currents';
import { draftChapterCurrents } from '../ai/engine';
import { planSeason } from '../ai/storyline';
import { db, safeWrite } from '../db';
import {
  addLine, addStep, ahead, changeStoryline, dropSeed, dropStoryline, endLine, rewriteStep, sayOf, told
} from '../storyline';
import type { Episode, Season, StoryLine, StoryLineKind, Storyline, World } from '../types';
import { ErrorNote } from '../ui/bits';
import { AIAssistButton, Badge, Button, Card, CloseIcon, confirmDialog, FormField, IconButton, SavedText, TextInput } from '../ui/kit';
import { RedraftButton } from '../ui/kit/RedraftButton';
import { formatStoryDateBrief, storyStanceOf, worldCalendar } from '../worldOps';

const KIND: Record<StoryLineKind, string> = { main: 'Main story', side: 'Side story', personal: 'Personal' };

/**
 * The season's plan: what it asks, what has happened in its stories, and, only when asked for,
 * what is still ahead. All of it is the author's to change.
 */
export function SeasonPlan({ world, season, chapter, hasAI }: {
  world: World;
  season: Season;
  /** The chapter being played. Once it has an outline, a new plan writes a new one. */
  chapter: Episode | null;
  hasAI: boolean;
}) {
  const plan = season.storyline;
  const [shown, setShown] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const chapters = useLiveQuery(() => db.episodes.where('seasonId').equals(season.id).toArray(), [season.id]) ?? [];
  const numberOf = (id?: string) => chapters.find((e) => e.id === id)?.number;
  const change = (edit: (p: Storyline) => Storyline) =>
    void safeWrite(() => changeStoryline(season.id, (p) => (p ? edit(p) : null)), setError);

  const make = async (opts: { note?: string; signal: AbortSignal }) => {
    // With nothing asked for, a redraft is a fresh take: it does not read what the last one had ahead.
    await planSeason(world.id, season.id, { ...opts, anew: !opts.note });
    if (chapter?.currentsAt && currentsOn(world)) await draftChapterCurrents(world, season, chapter.id, { force: true, signal: opts.signal });
  };

  if (!plan) {
    return (
      <div className="flex flex-col gap-3">
        <p className="m-0 text-sm text-fg-muted">
          {!currentsOn(world)
            ? 'No plan. Chapter outlines are off in this world’s settings, so the story finds its own way.'
            : plan === undefined && storyStanceOf(world) === 'longform'
              ? 'Not planned yet. It is planned when the next chapter begins, or now if you like.'
              : 'No plan: the story finds its way as you play. With one, each chapter takes the season’s stories a step further.'}
        </p>
        {hasAI && currentsOn(world) && (
          <>
            <FormField label="Anything it should have?">
              {({ id }) => (
                <TextInput id={id} value={note} maxLength={400} placeholder="A mystery at the school, a rival who turns out decent" onChange={(e) => setNote(e.target.value)} />
              )}
            </FormField>
            <AIAssistButton label="Plan the season" workingLabel="Planning the season…" run={(signal) => make({ note: note.trim() || undefined, signal })} />
          </>
        )}
      </div>
    );
  }

  const begun = plan.lines.filter((l) => told(l).length > 0);
  return (
    <div className="flex flex-col gap-4">
      {plan.question && <p className="m-0 font-display text-lg text-fg">{plan.question}</p>}
      {plan.off && <p className="m-0 text-sm text-fg-muted">The story has taken its own turn. What is ahead is planned again when the next chapter begins.</p>}
      {begun.length === 0 && <p className="m-0 text-sm text-fg-muted">Nothing has come of its stories yet.</p>}
      {begun.map((line) => (
        <div key={line.id} className="flex flex-col gap-1">
          <span className="text-sm font-medium text-fg">{line.title}</span>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm text-fg-muted">
            {told(line).map((s) => {
              const n = numberOf(s.episodeId);
              return <li key={s.id}>{n ? <span className="text-fg-faint">Chapter {n}: </span> : null}{s.text}</li>;
            })}
          </ul>
        </div>
      ))}
      <ComingUp world={world} season={season} chapter={chapter} />
      <div className="flex flex-col items-start gap-2">
        <Button size="sm" aria-expanded={shown} onClick={() => setShown(!shown)}>{shown ? 'Hide what is ahead' : 'Show what is ahead (may spoil)'}</Button>
        {hasAI && <RedraftButton worldId={world.id} what="what is ahead" run={async (opts) => { await make(opts); return true; }} />}
      </div>
      {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
      {shown && <Ahead plan={plan} onChange={change} onRemove={() => void (async () => {
        if (!(await confirmDialog({
          title: 'Play without a plan?', body: 'The story goes on from what has happened, with no season to work toward. You can plan it again at any time.', confirmLabel: 'Remove the plan'
        }))) return;
        setShown(false);
        await safeWrite(() => dropStoryline(season.id), setError);
      })()} />}
    </div>
  );
}

/** The next few dates the world knows about: a match, a feast, exams. */
function ComingUp({ world, season, chapter }: { world: World; season: Season; chapter: Episode | null }) {
  const cal = worldCalendar(world);
  const today = chapter?.storyDay ?? cal.currentDay;
  const events = useLiveQuery(() => db.calendarEvents.where('seasonId').equals(season.id).sortBy('storyDay'), [season.id]) ?? [];
  const next = events
    .filter((e) => (e.status === 'scheduled' || e.status === 'due') && e.visibility !== 'hidden' && e.title.trim() && (e.endDay ?? e.storyDay) >= today)
    .slice(0, 5);
  if (next.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm font-medium text-fg">Coming up</span>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm text-fg-muted">
        {next.map((e) => <li key={e.id}><span className="text-fg-faint">{formatStoryDateBrief(cal, e.storyDay)}: </span>{e.title}</li>)}
      </ul>
    </div>
  );
}

function Ahead({ plan, onChange, onRemove }: { plan: Storyline; onChange: (edit: (p: Storyline) => Storyline) => void; onRemove: () => void }) {
  const open = plan.lines.filter((l) => ahead(l).length > 0);
  const seeds = (plan.seeds ?? []).filter((s) => s.status === 'ahead' || s.status === 'shown');
  return (
    <div className="flex flex-col gap-4">
      <SavedText label="What the season asks" value={plan.question} max={300} required onSave={(text) => onChange(sayOf('question', text))} />
      {(plan.ending || plan.lines.some((l) => l.kind === 'main')) && (
        <SavedText label="Where it is heading, if nobody changes it" value={plan.ending} max={600} snug onSave={(text) => onChange(sayOf('ending', text))} />
      )}
      {open.map((line) => <LineCard key={line.id} line={line} onChange={onChange} />)}
      <AddText label="Something of your own that should happen" placeholder="Rose finds out who sent the letters" button="Add it" onAdd={(text) => onChange(addLine(text))} />
      {seeds.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-fg">Small things that will matter</span>
          <ul className="m-0 flex list-none flex-col gap-2 p-0 text-sm text-fg-muted">
            {seeds.map((s) => (
              <li key={s.id} className="flex items-start justify-between gap-2">
                <span><span className="text-fg">{s.show}</span> {s.means}{s.status === 'shown' ? ' (already shown)' : ''}</span>
                <IconButton size="sm" label={`Remove: ${s.show}`} onClick={() => onChange(dropSeed(s.id))}><CloseIcon size={16} /></IconButton>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Button size="sm" variant="quiet" className="self-start" onClick={onRemove}>Play without a plan…</Button>
    </div>
  );
}

function LineCard({ line, onChange }: { line: StoryLine; onChange: (edit: (p: Storyline) => Storyline) => void }) {
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-base font-semibold text-fg">{line.title}</span>
        <Badge>{line.by === 'author' ? 'Yours' : KIND[line.kind]}</Badge>
      </div>
      {line.about && <p className="m-0 text-sm text-fg-muted">{line.about}</p>}
      {ahead(line).map((s, i) => (
        <div key={s.id} className="flex items-start gap-2">
          <SavedText className="flex-1" bare snug label={`${line.title}, step ${i + 1}`} value={s.text} max={320} onSave={(text) => onChange(rewriteStep(line.id, s.id, text))} />
          <IconButton size="sm" label={`Remove step ${i + 1} of ${line.title}`} onClick={() => onChange(rewriteStep(line.id, s.id, ''))}><CloseIcon size={16} /></IconButton>
        </div>
      ))}
      <AddText label={`Add a step to ${line.title}`} bare placeholder="Then…" button="Add a step" onAdd={(text) => onChange(addStep(line.id, text))} />
      <Button size="sm" variant="quiet" className="self-start" onClick={() => onChange(endLine(line.id))}>Leave this story out</Button>
    </Card>
  );
}

function AddText({ label, placeholder, button, bare, onAdd }: { label: string; placeholder: string; button: string; bare?: boolean; onAdd: (text: string) => void }) {
  const [text, setText] = useState('');
  const id = useId();
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => { e.preventDefault(); if (text.trim()) onAdd(text.trim()); setText(''); }}
    >
      {!bare && <label htmlFor={id} className="text-sm font-medium text-fg">{label}</label>}
      <div className="flex items-center gap-2">
        <TextInput id={id} aria-label={bare ? label : undefined} className="flex-1" value={text} maxLength={320} placeholder={placeholder} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" size="sm" disabled={!text.trim()}>{button}</Button>
      </div>
    </form>
  );
}
