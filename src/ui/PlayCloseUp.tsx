import { useMemo, useState } from 'react';
import { closeSceneOf, closeSince, closeUpsNow, closeWith, closeTold, turnsIntimate, whyNoCloseUp } from '../play/closeUp';
import { deleteCloseUp, stopCloseUp, useCloseUps } from '../store/closeUps';
import { useSettings } from '../store/settings';
import type { Character, ChapterIllustration, Episode, Turn, World } from '../types';
import { Button, confirmDialog, Spin, type MenuItem } from './kit';
import type { StageLine, StagePerson } from './StageView';

export interface CloseUpState {
  /** Whom the view closes in on. Null when nothing of the kind is going on. */
  on: string[] | null;
  /** The picture that fills the scene. */
  picture: ChapterIllustration | null;
  /** Back to the scene. The picture can be shown again from the menu. */
  hide: () => void;
  making: boolean;
  /** What the scene's menu offers for it. */
  items: MenuItem[];
}

/**
 * A scene that turns intimate, in Play. The view closes in on the people it is about, and once the
 * player has read that far the moment fills the scene as a picture (see src/play/closeUp.ts).
 */
export function useCloseUp({ world, episode, turns, cast, people, lines, at, onMake }: {
  world: World;
  episode: Episode;
  turns: Turn[];
  /** Everyone in the world with a card. */
  cast: Character[];
  /** The others in the scene. */
  people: StagePerson[];
  /** What is on the page, and the line that is up. */
  lines: StageLine[];
  at: number;
  onMake: () => void;
}): CloseUpState {
  const wanted = useSettings((s) => s.playOptions?.closeUps !== false) && world.ai.mature;
  const making = useCloseUps((s) => s.making === episode.id);
  const moment = useMemo(() => {
    const since = wanted ? closeSince(episode, turns) : -1;
    if (since < 0) return null;
    const player = cast.find((c) => c.isPlayer);
    return {
      began: turns[since].id,
      allowed: whyNoCloseUp(closeSceneOf(world, episode, cast), closeTold(episode, turns)) === null,
      pictures: closeUpsNow(episode, turns),
      with: closeWith(turns.slice(since).map((t) => t.text).join('\n'), [...(player ? [{ id: player.id, name: player.name, you: true }] : []), ...people])
    };
  }, [wanted, world, episode, turns, cast, people]);

  // Nothing shows before the player has read that far.
  const onPage = (turnId: string | undefined) => lines.flatMap((l, i) => (l.turnId === turnId ? [i] : []));
  const readAll = (turnId: string | undefined) => at >= (onPage(turnId).at(-1) ?? -1);
  const begun = !!moment?.allowed && (
    readAll(moment.began) || turnsIntimate(onPage(moment.began).filter((i) => i <= at).map((i) => lines[i].text).join('\n'))
  );
  const pictures = moment?.allowed ? moment.pictures : [];
  /** The newest one that has been up. It stays when the player reads back. */
  const [opened, setOpened] = useState<string | null>(null);
  const picture = pictures.filter((p, i) => readAll(p.afterTurnId) || i <= pictures.findIndex((o) => o.id === opened)).at(-1) ?? null;
  if (picture && picture.id !== opened) setOpened(picture.id);
  const [hidden, setHidden] = useState<string | null>(null);
  const isHidden = !!picture && picture.id === hidden;

  const remove = async (id: string) => {
    const ok = await confirmDialog({
      title: 'Delete this picture?', body: 'It also goes from the chapter in Write and Read.', confirmLabel: 'Delete', tone: 'danger'
    });
    if (ok) await deleteCloseUp(episode.id, id);
  };
  const items: MenuItem[] = !moment ? [] : [
    { label: picture ? 'Picture this moment again' : 'Picture this moment', onSelect: onMake, disabled: making, separated: true },
    ...(isHidden ? [{ label: 'Show the picture', onSelect: () => setHidden(null) }] : []),
    ...(picture ? [{ label: 'Delete the picture…', onSelect: () => void remove(picture.id), danger: true }] : [])
  ];
  return {
    on: begun ? moment.with : null, picture: isHidden ? null : picture, hide: () => setHidden(picture?.id ?? null), making, items
  };
}

/** The moment, filling the scene. A tap reads on. */
export function CloseUp({ picture, onNext }: { picture: ChapterIllustration; onNext: () => void }) {
  return (
    <div className="play-close" data-over onClick={onNext}>
      <img src={picture.dataUrl} alt="" className="play-close-haze" draggable={false} />
      <img src={picture.dataUrl} alt={picture.prompt} className="play-close-picture" draggable={false} />
    </div>
  );
}

/** While the picture is being made. */
export function CloseUpMaking() {
  return (
    <div className="play-with" role="status">
      <Spin />
      <span className="play-with-name"><span>Picturing this moment…</span></span>
      <Button size="sm" variant="quiet" onClick={stopCloseUp}>Stop</Button>
    </div>
  );
}
