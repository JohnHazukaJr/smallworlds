import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PictureBar, PictureSheet, useKeptArt } from '../components/PlayPictures';
import type { Character, Location, World } from '../types';
import { StageView, type StageProps } from './StageView';

/**
 * Play (beta): the story from inside the place, with the people who are there. It shows what the
 * Stage shows, and hands over to the Stage whenever it has nothing to draw from.
 */
export default function PlayView({ stage, world, place, places, here }: {
  stage: StageProps;
  world: World;
  place: Location | undefined;
  places: Location[];
  /** The people in the scene with a card, the player among them. */
  here: Character[];
}) {
  const kept = useKeptArt(world.id);
  const [picturesOpen, setPicturesOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // Sheets go up to the story shell, clear of the header and the composer.
  const [shell, setShell] = useState<Element | null>(null);
  useEffect(() => { setShell(rootRef.current?.closest('.story-world') ?? document.body); }, []);
  const people = useMemo(() => withPlayerFirst(here, stage.cast), [here, stage.cast]);

  return (
    <div ref={rootRef} data-play className="flex h-full min-h-0 flex-col">
      {kept && <PictureBar world={world} place={place} people={people} kept={kept} onOpen={() => setPicturesOpen(true)} />}
      <div className="min-h-0 flex-1">
        <StageView {...stage} />
      </div>
      {kept && shell && createPortal(
        <PictureSheet
          open={picturesOpen} onClose={() => setPicturesOpen(false)} narrow={stage.narrow}
          world={world} place={place} people={people} places={places} cast={stage.cast} kept={kept}
        />,
        shell
      )}
    </div>
  );
}

/** The player is in every scene, listed there or not. */
function withPlayerFirst(here: readonly Character[], cast: readonly Character[]): Character[] {
  const player = cast.find((c) => c.isPlayer);
  return [...(player ? [player] : []), ...here.filter((c) => !c.isPlayer)];
}
