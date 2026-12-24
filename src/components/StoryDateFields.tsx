import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { waitForPostTurn } from '../ai/engine';
import { db, safeWrite } from '../db';
import { clockField, hasClocks, isLater, MORNING, minutesOn, pastMidnight, readClock, shownTime, storyNow } from '../storyClock';
import { setStoryTime } from '../storyTime';
import { freshNote } from '../travel';
import type { Episode, StoryTime, World } from '../types';
import { ErrorNote } from '../ui/bits';
import { Button, FormField, Select, TextInput } from '../ui/kit';
import {
  advanceMonths, calendarPatch, dayFromParts, formatStoryDate, formatStoryDateBrief, isEarthCalendar,
  partsForDay, startDatePatch, formatStoryDateShort, worldCalendar
} from '../worldOps';

const MONO_INPUT = { fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)' } as const;

const EVENING = 19 * 60;
/** Times to pick from where nobody has a clock. */
const DAY_PARTS: ReadonlyArray<readonly [label: string, clock: number]> = [
  ['Early morning', 6 * 60], ['Morning', MORNING], ['Midday', 12 * 60 + 30], ['Afternoon', 15 * 60],
  ['Evening', EVENING], ['Late evening', 22 * 60], ['Past midnight', 60]
];

/**
 * The story's day and time. The story moves them as it goes. Here the player does: skipping ahead,
 * which the next reply picks up, or putting right a date that was wrong all along.
 */
export function StoryDateFields({ world, episode, onDone }: {
  world: World;
  episode: Episode;
  /** Close whatever this is in. */
  onDone?: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  /** What they have picked so far. Nothing changes until they say how it is meant. */
  const [pick, setPick] = useState<StoryTime | null>(null);
  const lines = useLiveQuery(() => db.turns.where('episodeId').equals(episode.id).sortBy('createdAt'), [episode.id]);
  const cal = worldCalendar(world);
  const now = storyNow(episode, cal);
  const to = pick ?? now;
  const parts = partsForDay(cal, to.day);
  const digits = hasClocks(world);
  const begun = !!lines?.length;
  const changed = to.day !== now.day || to.clock !== now.clock;
  const skipped = lines && freshNote(episode.timeMoved, lines);
  const change = (next: Partial<StoryTime>) => setPick({ ...to, ...next, ...(next.day == null ? {} : { day: Math.max(1, next.day) }) });
  const on = (year: number, month: number, date: number) => change({ day: dayFromParts(cal, year, month, date) });
  const keep = async (at: StoryTime, moves: boolean) => {
    setError('');
    setBusy(true);
    const done = await safeWrite(async () => {
      // The last reply may still be saying how late it got.
      await waitForPostTurn();
      await setStoryTime(world.id, episode.id, at, moves);
      return true;
    }, setError);
    setBusy(false);
    if (!done) return;
    setPick(null);
    onDone?.();
  };
  const label = (at: StoryTime) => `${formatStoryDateBrief(cal, at.day)}${at.clock == null ? '' : `, ${shownTime(at.clock, world)}`}`;
  // A story whose hour nobody has said yet has more likely been on the wrong date than skipped ahead.
  const wrong = now.clock == null;
  const ahead = begun && isLater(to, now);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="text-sm text-fg">{formatStoryDate(cal, to.day)}</div>
        <div className="text-sm text-fg-muted">{to.clock == null ? 'The story has not said what time it is.' : shownTime(to.clock, world)}</div>
      </div>
      <div className="flex flex-wrap gap-2">
        {to.clock != null && <Button size="sm" onClick={() => change(minutesOn(to, 60))}>+1 hour</Button>}
        {(to.clock ?? 0) < EVENING && <Button size="sm" onClick={() => change({ clock: EVENING })}>Evening</Button>}
        <Button size="sm" onClick={() => change({ day: to.day + (pastMidnight(to.clock) ? 0 : 1), clock: MORNING })}>Next morning</Button>
        <Button size="sm" onClick={() => change({ day: to.day + 1 })}>+1 day</Button>
        <Button size="sm" onClick={() => change({ day: to.day + 7 })}>+7 days</Button>
        <Button size="sm" onClick={() => change({ day: advanceMonths(cal, to.day, 1) })}>+1 month</Button>
        <Button size="sm" onClick={() => change({ day: to.day - 1 })}>−1 day</Button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <FormField label="Day">
          {({ id }) => (
            <Select id={id} value={parts.dayOfMonth} onChange={(e) => on(parts.year, parts.monthIndex, Number(e.target.value))}>
              {Array.from({ length: cal.monthLengths[parts.monthIndex] ?? 30 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
            </Select>
          )}
        </FormField>
        <FormField label="Month">
          {({ id }) => (
            <Select id={id} value={parts.monthIndex} onChange={(e) => on(parts.year, Number(e.target.value), parts.dayOfMonth)}>
              {cal.months.map((name, i) => <option key={name + i} value={i}>{name}</option>)}
            </Select>
          )}
        </FormField>
        <FormField label="Year">
          {({ id }) => (
            <TextInput
              id={id} key={parts.year} type="number" defaultValue={parts.year}
              onBlur={(e) => { if (e.target.value.trim()) on(Number(e.target.value), parts.monthIndex, parts.dayOfMonth); }}
            />
          )}
        </FormField>
        <FormField label="Time">
          {({ id }) => (digits ? (
            <TextInput
              id={id} type="time" value={to.clock == null ? '' : clockField(to.clock)}
              onChange={(e) => change({ clock: readClock(e.target.value) })}
            />
          ) : (
            <Select id={id} value={DAY_PARTS.find(([, clock]) => clock === to.clock)?.[1] ?? ''} onChange={(e) => change({ clock: e.target.value ? Number(e.target.value) : undefined })}>
              <option value="">{to.clock == null ? 'Not said yet' : shownTime(to.clock, world)}</option>
              {DAY_PARTS.map(([name, clock]) => <option key={name} value={clock}>{name}</option>)}
            </Select>
          ))}
        </FormField>
      </div>
      {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
      {changed ? (
        <div className="sheet-foot flex flex-col gap-2 pt-2">
          {ahead && (
            <>
              <p className="m-0 text-xs text-fg-muted">
                Skip, and the next reply picks the story up then. Fix it if this was the date all along: nothing passes in the story.
              </p>
              <Button variant={wrong ? 'secondary' : 'primary'} disabled={busy} onClick={() => void keep(to, true)}>Skip to {label(to)}</Button>
            </>
          )}
          <div className="flex gap-2">
            <Button className="flex-1" variant={!ahead || wrong ? 'primary' : 'secondary'} disabled={busy} onClick={() => void keep(to, false)}>
              {!begun ? `Open on ${label(to)}` : to.day === now.day ? 'Just fix the time' : 'Just fix the date'}
            </Button>
            <Button variant="quiet" onClick={() => setPick(null)}>Never mind</Button>
          </div>
        </div>
      ) : (
        <p className="m-0 text-xs text-fg-muted">
          {skipped ? (
            <>
              The next reply picks the story up then.{' '}
              <button type="button" disabled={busy} className="border-0 bg-transparent p-0 text-xs text-accent underline cursor-pointer" onClick={() => void keep(skipped.from, true)}>
                Go back to {label(skipped.from)}
              </button>
            </>
          ) : 'The clock follows the story: talk takes minutes, a night takes the night. Skip ahead or fix it here.'}
        </p>
      )}
      {onDone && !changed && <Button variant="primary" onClick={onDone}>Done</Button>}
    </div>
  );
}

/**
 * When the story begins: the date story day 1 falls on. For world creation, before
 * any chapter has been played. On an Earth calendar the weekday is worked out; a
 * custom calendar picks its own.
 */
export function StartDateFields({ world, narrow }: { world: World; narrow: boolean }) {
  const [error, setError] = useState('');
  const cal = worldCalendar(world);
  const start = partsForDay(cal, 1);
  const earth = isEarthCalendar(cal);
  const save = (pick: { year?: number; monthIndex?: number; dayOfMonth?: number; weekdayIndex?: number }) => {
    setError('');
    const patch = startDatePatch(cal, {
      year: pick.year ?? start.year,
      monthIndex: pick.monthIndex ?? start.monthIndex,
      dayOfMonth: pick.dayOfMonth ?? start.dayOfMonth,
      weekdayIndex: pick.weekdayIndex
    });
    void safeWrite(
      () => db.worlds.update(world.id, { calendar: calendarPatch(world, patch), updatedAt: Date.now() }),
      setError
    );
  };
  const monthLen = cal.monthLengths[start.monthIndex] ?? 30;
  const label = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--text-xs)', opacity: 0.75 } as const;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="label">When does it begin?</div>
      <div style={{ display: 'grid', gridTemplateColumns: narrow ? '1fr 1fr' : `0.8fr 1.4fr 1fr${earth ? '' : ' 1.2fr'}`, gap: 8 }}>
        <label style={label}>
          Day
          <select
            aria-label="Start day"
            value={start.dayOfMonth}
            onChange={(e) => save({ dayOfMonth: Number(e.target.value) })}
            style={{ fontSize: 'var(--text-sm)', padding: '8px 10px' }}
          >
            {Array.from({ length: monthLen }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
        <label style={label}>
          Month
          <select
            aria-label="Start month"
            value={start.monthIndex}
            onChange={(e) => save({ monthIndex: Number(e.target.value) })}
            style={{ fontSize: 'var(--text-sm)', padding: '8px 10px' }}
          >
            {cal.months.map((name, i) => <option key={name + i} value={i}>{name}</option>)}
          </select>
        </label>
        <label style={label}>
          Year
          <input
            aria-label="Start year"
            type="number"
            value={start.year}
            onChange={(e) => {
              const y = Number(e.target.value);
              if (e.target.value.trim() && Number.isFinite(y)) save({ year: y });
            }}
            style={{ ...MONO_INPUT, width: '100%' }}
          />
        </label>
        {!earth && (
          <label style={label}>
            Weekday
            <select
              aria-label="Start weekday"
              value={cal.dayOneWeekday}
              onChange={(e) => save({ weekdayIndex: Number(e.target.value) })}
              style={{ fontSize: 'var(--text-sm)', padding: '8px 10px' }}
            >
              {cal.weekdays.map((name, i) => <option key={name + i} value={i}>{name}</option>)}
            </select>
          </label>
        )}
      </div>
      <div className="label" style={{ lineHeight: 1.5 }}>
        Chapter 1 opens on {formatStoryDateShort(cal, 1).replace(/ Y(-?\d+)$/, ', Year $1')}. The time of year shapes weather,
        festivals, and what people are doing.
      </div>
      {error && <ErrorNote error={error} onDismiss={() => setError('')} />}
    </div>
  );
}
