import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PictureBar, PictureSheet, useKeptArt, useMissingArt } from '../components/PlayPictures';
import { artId } from '../play/artRows';
import type { Character, Location, World } from '../types';
import { Button } from './kit';
import { MapSheet } from './MapSheet';
import { PlayRoom, type PlayStory } from './PlayRoom';
import { useTravel, WaysOutBar } from './PlayTravel';
import { StageView, type StageProps } from './StageView';
import './play.css';

/**
 * Play (beta): the story from inside the place, with the people who are there. Whenever it has
 * nothing to draw from, or can't draw, the Stage shows instead.
 */
export default function PlayView({ stage, story, world, place, places, here }: {
  stage: StageProps;
  story: PlayStory;
  world: World;
  place: Location | undefined;
  places: Location[];
  /** The people in the scene with a card, the player among them. */
  here: Character[];
}) {
  const kept = useKeptArt(world.id);
  const [picturesOpen, setPicturesOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const closeMap = useCallback(() => setMapOpen(false), []);
  const [lost, setLost] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // Sheets go up to the story shell, clear of the header and the composer.
  const [shell, setShell] = useState<Element | null>(null);
  useEffect(() => { setShell(rootRef.current?.closest('.story-world') ?? document.body); }, []);
  const people = useMemo(() => withPlayerFirst(here, stage.cast), [here, stage.cast]);

  const hasPicture = (placeId: string) => !!kept?.has(artId('place', placeId));
  const drawn = !!place && hasPicture(place.id) && !lost;
  const travel = useTravel({
    episode: story.episode, here: place, places, cast: stage.cast, company: stage.people, met: story.met, writing: stage.streaming, onGo: story.onGo
  });
  const { onScene } = story;
  useEffect(() => { onScene(drawn); }, [drawn, onScene]);
  useEffect(() => () => onScene(false), [onScene]);
  // The side view is a step on the way to the walk, not a picture to count.
  const missing = useMissingArt(world, place, people, kept).filter((j) => j.kind !== 'side').length;

  return (
    <div ref={rootRef} data-play className="flex h-full min-h-0 flex-col">
      {kept && <PictureBar world={world} place={place} people={people} kept={kept} onOpen={() => setPicturesOpen(true)} />}
      {lost && (
        <div role="status" className="flex flex-wrap items-center gap-3 border-b border-line bg-surface px-4 py-2 text-sm text-fg">
          <span>Play couldn’t draw the scene here, so this is the Stage.</span>
          <Button size="sm" onClick={() => setLost(false)}>Try again</Button>
        </div>
      )}
      {kept && place && !drawn && <WaysOutBar here={place} travel={travel} narrow={stage.narrow} drawn={hasPicture} onMap={() => setMapOpen(true)} />}
      <div className="min-h-0 flex-1">
        {drawn && kept && place
          ? (
            <PlayRoom
              stage={stage} story={story} world={world} place={place} kept={kept} missing={missing} shell={shell} travel={travel} hasPicture={hasPicture}
              onPictures={() => setPicturesOpen(true)} onMap={places.length > 1 ? () => setMapOpen(true) : undefined} onLost={() => setLost(true)}
            />
          )
          // Until it is known what there is to draw, nothing: the Stage would only flash by.
          : kept && <StageView {...stage} />}
      </div>
      {kept && shell && createPortal(
        <PictureSheet
          open={picturesOpen} onClose={() => setPicturesOpen(false)} narrow={stage.narrow}
          world={world} place={place} people={people} places={places} cast={stage.cast} kept={kept}
        />,
        shell
      )}
      {kept && place && mapOpen && shell && createPortal(
        <MapSheet
          world={world} here={place} travel={travel} kept={kept} hasPicture={hasPicture} player={stage.cast.find((c) => c.isPlayer)} onClose={closeMap}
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
