/** When things on the phone happened, or will, in the story's time and the way phones say it. Pure. */
import { minutesBetween, planClock, shownTime } from './storyClock';
import type { StoryTime, TextInvite, TextMessage, World } from './types';
import { formatStoryDateBrief, weekdayForDay, worldCalendar } from './worldOps';

/** "Today", "Yesterday", "Tuesday", and the date for anything further off. */
export function dayLabel(world: World, day: number, today: number): string {
  const cal = worldCalendar(world);
  const off = day - today;
  if (off === 0) return 'Today';
  if (off === -1) return 'Yesterday';
  if (off === 1) return 'Tomorrow';
  return Math.abs(off) < cal.weekdays.length ? weekdayForDay(cal, day) : formatStoryDateBrief(cal, day);
}

type Sent = Pick<TextMessage, 'storyDay' | 'storyClock'>;

const sentAt = (m: Sent): StoryTime | null => (m.storyDay == null ? null : { day: m.storyDay, clock: m.storyClock });

/** Beside a chat in the list: the time today, the day before that. */
export function listTime(world: World, m: Sent, today: number): string {
  if (m.storyDay == null) return '';
  return m.storyDay === today && m.storyClock != null ? shownTime(m.storyClock, world) : dayLabel(world, m.storyDay, today);
}

/**
 * What stands over a message in its chat when it came on another day, or an hour or more after the
 * last. `say` writes the time: as this device does, unless it is for a prompt.
 */
export function timeAbove(world: World, m: Sent, prev: Sent | undefined, today: number, say = shownTime): string | null {
  const heading = ({ storyDay, storyClock }: Sent) => (storyDay == null ? ''
    : [dayLabel(world, storyDay, today), storyClock == null ? '' : say(storyClock, world)].filter(Boolean).join(', '));
  const label = heading(m);
  if (!label || !prev) return label || null;
  const [then, now] = [sentAt(prev), sentAt(m)!];
  const apart = then?.day !== now.day || Math.abs(minutesBetween(then, now) ?? 0) >= 60;
  return apart && label !== heading(prev) ? label : null;
}

/** When a plan is: "Tomorrow, 8:00 PM", or the day and how they put it. */
export function planWhen(world: World, invite: Pick<TextInvite, 'day' | 'when' | 'what'>, today: number): string {
  const day = dayLabel(world, invite.day, today);
  const at = planClock(invite.when, invite.what);
  if (at?.exact) return `${day}, ${shownTime(at.clock, world)}`;
  const said = invite.when.trim();
  return !said || said.toLowerCase() === day.toLowerCase() ? day : `${day} (${said})`;
}
