import type { Character, EpisodeGuest } from '../types';
import { Sheet } from '../ui/bits';
import { Face } from '../ui/Face';
import { Button } from '../ui/kit';
import { characterPortraits } from '../worldOps';

/** Somebody goes: out of the scene for now, or for good. The main cast is only taken out of the story on their own card. */
export function SeeOff({ name, background, onGo }: { name: string; background: boolean; onGo: (forGood: boolean) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" aria-label={`Remove ${name} from the scene`} onClick={() => onGo(false)}>Remove from scene</Button>
      {background && <Button size="sm" aria-label={`Remove ${name} from the story`} onClick={() => onGo(true)}>Remove from story</Button>}
    </div>
  );
}

/** Everyone who is with the player right now, and a way to see each of them off. */
export function WhoIsHere({ open, onClose, narrow, cast, guests, hueOf, onPerson, onGo, onAll }: {
  open: boolean;
  onClose: () => void;
  narrow: boolean;
  /** Of the main cast, without the player. */
  cast: Character[];
  guests: EpisodeGuest[];
  hueOf: (guestId: string) => number;
  /** Open their card. */
  onPerson: (id: string) => void;
  onGo: (id: string, forGood: boolean) => void;
  onAll: () => void;
}) {
  const people = [
    ...cast.map((c) => ({ id: c.id, name: c.name.trim() || 'Unnamed', hue: c.hue, photo: characterPortraits(c)[0], clip: c.avatarClipId, about: c.state.emotion.trim() || c.role.trim(), background: false })),
    ...guests.map((g) => ({ id: g.id, name: g.name.trim(), hue: hueOf(g.id), photo: undefined, clip: undefined, about: g.role?.trim() || g.brief.trim(), background: true }))
  ];
  return (
    <Sheet open={open} onClose={onClose} narrow={narrow} width={420} footer={<Button size="sm" onClick={onAll}>All characters</Button>}>
      <h2 className="m-0 text-xl text-fg">Who is here</h2>
      {people.length === 0
        ? <p className="m-0 text-sm text-fg-muted">Nobody else is here.</p>
        : <p className="m-0 text-sm text-fg-muted">Out of the scene, they can come back later. Out of the story, nobody mentions them again.</p>}
      {people.map((p) => (
        <section key={p.id} aria-label={p.name} className="flex flex-col gap-2 border-t border-line pt-3">
          <button
            type="button" aria-label={`Open ${p.name}`} onClick={() => onPerson(p.id)}
            className="ui-control flex w-full items-center gap-3 rounded-md border-0 bg-transparent p-0 text-left cursor-pointer"
          >
            <Face hue={p.hue} size={36} portrait={p.photo} clipId={p.clip} name={p.name} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-base font-medium text-fg">{p.name}</span>
              {p.about && <span className="truncate text-sm text-fg-muted">{p.about}</span>}
            </span>
          </button>
          <SeeOff name={p.name} background={p.background} onGo={(forGood) => onGo(p.id, forGood)} />
        </section>
      ))}
    </Sheet>
  );
}
