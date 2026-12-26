import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { applySequel, draftSequel, GAP_WITH_A_DATE, type SequelDraft, type SequelPlan } from '../ai/sequel';
import type { RedraftUndo } from '../ai/redraft';
import { db } from '../db';
import type { SequelChange } from '../sequelPatch';
import type { Season, World } from '../types';
import { GAP_EFFECTS, GAP_LABELS } from '../ui/theme';
import { Button, ChoiceGroup, FormField, Select, TextArea, TextInput, BookIcon } from '../ui/kit';
import { ClassifiedErrorNote, Sheet } from '../ui/bits';
import { dateNear, formatStoryDateLong, partsForDay, worldCalendar } from '../worldOps';

const isAbortError = (e: unknown) => (e as Error)?.name === 'AbortError';

const GROUPS: Array<{ title: string; kinds: SequelChange['kind'][] }> = [
  { title: 'People', kinds: ['ages', 'sheet', 'state', 'tie', 'gone'] },
  { title: 'Background people', kinds: ['walkOn', 'walkOnGone', 'walkOnNew'] },
  { title: 'Places', kinds: ['place'] },
  { title: 'World notes', kinds: ['bible'] },
  { title: 'Lorebook', kinds: ['lore'] },
  { title: 'Threads closing', kinds: ['thread'] }
];

/**
 * Start a sequel: the next season of this world. The AI reads the chapters, plans the season,
 * and lists only what the story or the time gap changed; each change can be unticked before it is written.
 */
export function SequelSheet({ open, onClose, narrow, world, season, onApplied }: {
  open: boolean;
  onClose: () => void;
  narrow: boolean;
  world: World;
  season: Season;
  onApplied: (undo: RedraftUndo) => void;
}) {
  const [note, setNote] = useState('');
  const [gap, setGap] = useState('1');
  const [progress, setProgress] = useState<string | null>(null);
  const [draft, setDraft] = useState<SequelDraft | null>(null);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  // A draft belongs to one season: a different one starts over.
  useEffect(() => { setDraft(null); }, [season.id]);

  const busy = progress !== null || applying;
  const close = () => {
    if (applying) return;
    ctrl.current?.abort();
    onClose();
  };

  const plan = async () => {
    const c = new AbortController();
    ctrl.current = c;
    setError(null);
    setProgress('Getting ready…');
    try {
      setDraft(await draftSequel(world, season, { note, gap: Number(gap), signal: c.signal, onProgress: setProgress }));
    } catch (e) {
      if (!(c.signal.aborted || isAbortError(e))) setError(e);
    } finally {
      if (ctrl.current === c) ctrl.current = null;
      setProgress(null);
    }
  };

  const apply = async () => {
    if (!draft) return;
    setError(null);
    setApplying(true);
    try {
      const undo = await applySequel(draft);
      setDraft(null);
      setNote('');
      onApplied(undo);
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setApplying(false);
    }
  };

  const setPlan = (p: Partial<SequelPlan>) => setDraft((d) => (d ? { ...d, plan: { ...d.plan, ...p } } : d));
  const toggle = (id: string) => setDraft((d) => (d ? { ...d, changes: d.changes.map((c) => (c.id === id ? { ...c, on: !c.on } : c)) } : d));
  const ticked = draft?.changes.filter((c) => c.on).length ?? 0;

  const footer = draft ? (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="primary" icon={<BookIcon size={16} />} loading={applying} disabled={busy || !draft.plan.premise.trim()} onClick={() => void apply()}>
        {applying ? 'Opening the next season…' : `Start season ${season.number + 1}`}
      </Button>
      <Button variant="quiet" disabled={busy} onClick={() => setDraft(null)}>Back</Button>
    </div>
  ) : (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="primary" icon={<BookIcon size={16} />} loading={progress !== null} disabled={busy} onClick={() => void plan()}>
        {progress ?? 'Plan the sequel'}
      </Button>
      {progress !== null && <Button variant="quiet" onClick={() => ctrl.current?.abort()}>Stop</Button>}
    </div>
  );

  return (
    <Sheet open={open} onClose={close} narrow={narrow} width={560} footer={footer}>
      <div className="flex flex-col gap-4">
        <div className="serif text-xl font-light text-fg">Start a sequel</div>
        {!draft ? (
          <>
            <p className="m-0 text-sm leading-relaxed text-fg-muted">
              The AI reads this season&apos;s chapters and plans season {season.number + 1}. People, places and what the world
              knows change only where the story or the time gap changed them, and you see every change before it is made.
              Pictures, voices and settings are never touched.
            </p>
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-fg">How much time passes</span>
              <ChoiceGroup
                label="How much time passes"
                size="sm"
                value={gap}
                onChange={setGap}
                options={GAP_LABELS.map((label, i) => ({ id: String(i), label }))}
              />
              <p className="m-0 text-xs text-fg-muted">{GAP_EFFECTS[Number(gap)]}</p>
            </div>
            <TextInput
              value={note}
              maxLength={400}
              disabled={busy}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What should the sequel be about? (optional)"
              aria-label="What should the sequel be about (optional)"
            />
          </>
        ) : (
          <Review world={world} draft={draft} ticked={ticked} busy={busy} setPlan={setPlan} toggle={toggle} />
        )}
        {error != null && <ClassifiedErrorNote error={error} onDismiss={() => setError(null)} />}
      </div>
    </Sheet>
  );
}

/** How long after, as somebody would say it. */
function howLong(days: number): string {
  if (days <= 0) return 'the day this season ended';
  if (days < 60) return `${days} ${days === 1 ? 'day' : 'days'} after this season ended`;
  return `about ${days < 700 ? `${Math.round(days / 30.4)} months` : `${Math.round(days / 365)} years`} after this season ended`;
}

/** The day and the place the next season opens on. */
function Opening({ world, draft, busy, setPlan }: { world: World; draft: SequelDraft; busy: boolean; setPlan: (p: Partial<SequelPlan>) => void }) {
  const { plan, today } = draft;
  const cal = worldCalendar(world);
  const at = partsForDay(cal, plan.openDay);
  const places = useLiveQuery(() => db.locations.where('worldId').equals(world.id).toArray(), [world.id]) ?? [];
  const named = places.filter((p) => p.name.trim());
  const on = (month: number, date: number) => setPlan({ openDay: dateNear(cal, plan.openDay, month, date, today + 1) });
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-3">
        {draft.gap >= GAP_WITH_A_DATE && (
          <>
            <FormField label="Day">
              {({ id }) => (
                <Select id={id} value={at.dayOfMonth} disabled={busy} onChange={(e) => on(at.monthIndex, Number(e.target.value))}>
                  {Array.from({ length: cal.monthLengths[at.monthIndex] ?? 30 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
                </Select>
              )}
            </FormField>
            <FormField label="Month">
              {({ id }) => (
                <Select id={id} value={at.monthIndex} disabled={busy} onChange={(e) => on(Number(e.target.value), at.dayOfMonth)}>
                  {cal.months.map((name, i) => <option key={name + i} value={i}>{name}</option>)}
                </Select>
              )}
            </FormField>
          </>
        )}
        {named.length > 0 && (
          <FormField label="Place" className="col-span-2">
            {({ id }) => (
              <Select id={id} value={plan.placeId ?? ''} disabled={busy} onChange={(e) => setPlan({ placeId: e.target.value || undefined })}>
                <option value="">Where this season ended</option>
                {named.map((p) => <option key={p.id} value={p.id}>{p.name.trim()}</option>)}
              </Select>
            )}
          </FormField>
        )}
      </div>
      <p className="m-0 text-xs text-fg-muted">It opens on {formatStoryDateLong(cal, plan.openDay)}, {howLong(plan.openDay - today)}.</p>
    </div>
  );
}

function Review({ world, draft, ticked, busy, setPlan, toggle }: {
  world: World;
  draft: SequelDraft;
  ticked: number;
  busy: boolean;
  setPlan: (p: Partial<SequelPlan>) => void;
  toggle: (id: string) => void;
}) {
  const { plan, changes } = draft;
  return (
    <>
      <p className="m-0 text-sm leading-relaxed text-fg-muted">
        Read it over. Edit the plan if you like, and untick any change you don&apos;t want.{' '}
        {changes.length === 0 ? 'Nothing else needs to change.' : `${ticked} of ${changes.length} changes will be made.`}
        {draft.widerMissed && ' No answer came for the background people and the lorebook, so they stay as they are.'}
      </p>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium text-fg">Where the next season opens</span>
        <TextArea rows={4} value={plan.premise} disabled={busy} onChange={(e) => setPlan({ premise: e.target.value })} />
      </label>
      <Opening world={world} draft={draft} busy={busy} setPlan={setPlan} />
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium text-fg">Previously</span>
        <TextArea rows={6} value={plan.recap} disabled={busy} onChange={(e) => setPlan({ recap: e.target.value })} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium text-fg">What the season works toward</span>
        <TextArea
          rows={3}
          value={plan.aims.join('\n')}
          disabled={busy}
          onChange={(e) => setPlan({ aims: e.target.value.split('\n') })}
        />
        <span className="text-xs text-fg-muted">One per line.</span>
      </label>
      {plan.offscreen && (
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium text-fg">While time passed</span>
          <TextArea rows={3} value={plan.offscreen} disabled={busy} onChange={(e) => setPlan({ offscreen: e.target.value })} />
        </label>
      )}
      {GROUPS.map((g) => {
        const rows = changes.filter((c) => g.kinds.includes(c.kind));
        if (rows.length === 0) return null;
        return (
          <section key={g.title} className="flex flex-col gap-2">
            <h3 className="m-0 text-sm font-semibold text-fg">{g.title}</h3>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {rows.map((c) => <ChangeRow key={c.id} change={c} busy={busy} toggle={toggle} />)}
            </ul>
          </section>
        );
      })}
    </>
  );
}

function ChangeRow({ change: c, busy, toggle }: { change: SequelChange; busy: boolean; toggle: (id: string) => void }) {
  return (
    <li className={c.on ? 'craft-row p-3' : 'craft-row p-3 opacity-60'}>
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 w-auto" checked={c.on} disabled={busy} onChange={() => toggle(c.id)} />
        <span className="flex min-w-0 flex-col gap-1">
          <span className="text-sm text-fg">
            <span className="font-medium">{c.label}</span> · {c.fieldLabel}
          </span>
          {c.before && <span className="text-xs leading-relaxed text-fg-muted line-through">{c.before}</span>}
          <span className="text-sm leading-relaxed text-fg">{c.after}</span>
          {c.reason && <span className="text-xs italic text-fg-muted">{c.reason}</span>}
        </span>
      </label>
    </li>
  );
}
