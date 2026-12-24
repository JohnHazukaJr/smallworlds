/**
 * Messages (beta): the next plan the player said yes to by text, over the story, with a way to
 * go now. Going closes the chapter as usual and opens the next on that day, at that place.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { nextInvite } from '../messaging';
import { planWhen } from '../messageTimes';
import type { Character, World } from '../types';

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
  const { what, where } = plan.invite;
  return (
    <div className="plan-bar" role="status">
      <span className="plan-bar-text">
        <strong>{planWhen(world, plan.invite, today)}</strong> · {what} with {person.name.trim()}{where ? ` at ${where}` : ''}
      </span>
      <button type="button" className="plan-bar-go" disabled={busy} onClick={() => onGo(plan.id)}>Go now</button>
    </div>
  );
}
