/**
 * Messages (beta): the next plan the player said yes to by text, over the story, with a way to
 * go now. Going closes the chapter as usual and opens the next on that day, at that place.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { nextInvite } from '../messaging';
import type { Character, World } from '../types';
import { weekdayForDay, worldCalendar } from '../worldOps';

/** "Today", "Tomorrow", or the weekday. */
export function planDayLabel(day: number, today: number, weekday: (d: number) => string): string {
  if (day <= today) return 'Today';
  if (day === today + 1) return 'Tomorrow';
  return weekday(day);
}

export function PlanBar({ world, today, characters, busy, onGo }: {
  world: World;
  today: number;
  characters: Character[];
  busy: boolean;
  onGo: (messageId: string) => void;
}) {
  const plan = useLiveQuery(
    async () => nextInvite(await db.messages.where('worldId').equals(world.id).toArray(), today),
    [world.id, today]
  );
  if (!plan?.invite) return null;
  const person = characters.find((c) => c.id === plan.characterId);
  if (!person) return null;
  const cal = worldCalendar(world);
  const { what, where, when } = plan.invite;
  const label = planDayLabel(plan.invite.day, today, (d) => weekdayForDay(cal, d));
  return (
    <div className="plan-bar" role="status">
      <span className="plan-bar-text">
        <strong>{label}</strong> · {what} with {person.name.trim()}{where ? ` at ${where}` : ''}
        {when.trim().toLowerCase() !== label.toLowerCase() && <span className="plan-bar-when"> ({when})</span>}
      </span>
      <button type="button" className="plan-bar-go" disabled={busy} onClick={() => onGo(plan.id)}>Go now</button>
    </div>
  );
}
