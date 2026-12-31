import { DEFAULT_FLOOR, safeFloor, type Floor } from '../play/floor';
import { Face } from './Face';
import { Button } from './kit';
import { LivingClip } from './LivingClip';
import { LineText, speakerLabel, type StageLine, type StagePerson } from './StageView';

/** The pieces that lie on or beside a Play scene. */

/** A line of the story, with the living portrait of whoever says it. */
export function Words({ line, speaker }: { line: StageLine; speaker: StagePerson | undefined }) {
  return (
    <>
      {speaker && <Plate person={speaker} />}
      <p className="m-0 min-w-0 flex-1 text-base leading-relaxed text-fg">
        {line.speaker && <span className="play-speaker">{speakerLabel(line)}</span>}
        <LineText line={line} />
      </p>
    </>
  );
}

function Plate({ person }: { person: StagePerson }) {
  const photo = person.photo ?? person.face;
  if (!photo) return <Face hue={person.hue} size={48} name={person.name} />;
  return (
    <span className="play-plate">
      <img src={photo} alt="" />
      <LivingClip clipId={person.clipId} />
    </span>
  );
}

/** Whom you are talking to, with their profile and the way back out. */
export function TalkingTo({ person, onAbout, onBack }: { person: StagePerson; onAbout: () => void; onBack: () => void }) {
  return (
    <div className="play-with" role="group" aria-label={`Talking to ${person.name}`}>
      <Face hue={person.hue} size={36} portrait={person.photo ?? person.face} name={person.name} />
      <span className="play-with-name">
        <strong>{person.name}</strong>
        {person.mood && <span>{person.mood}</span>}
      </span>
      <Button size="sm" variant="quiet" onClick={onAbout}>About</Button>
      <Button size="sm" variant="quiet" onClick={onBack}>Step back</Button>
    </div>
  );
}

/** For a place whose picture came out higher or lower than asked, so people would look too big or small. */
export function AdjustView({ floor, onChange, onDone }: { floor: Floor; onChange: (floor: Floor) => void; onDone: (keep: boolean) => void }) {
  const set = (change: Partial<Floor>) => onChange(safeFloor({ ...floor, ...change }));
  return (
    <div className="play-panel play-dark" role="group" aria-label="Adjust the view" data-over onPointerDown={(e) => e.stopPropagation()}>
      <label>
        <span>How tall people look</span>
        <input type="range" min={-0.6} max={-0.2} step={0.005} value={-floor.horizon} onChange={(e) => set({ horizon: -Number(e.target.value) })} />
      </label>
      <label>
        <span>Where the ground starts</span>
        <input type="range" min={-0.85} max={-0.35} step={0.005} value={-floor.from} onChange={(e) => set({ from: -Number(e.target.value) })} />
      </label>
      <div className="flex items-center gap-2">
        <Button variant="quiet" size="sm" onClick={() => onChange(DEFAULT_FLOOR)}>Reset</Button>
        <span className="flex-1" />
        <Button variant="quiet" size="sm" onClick={() => onDone(false)}>Cancel</Button>
        <Button variant="primary" size="sm" onClick={() => onDone(true)}>Keep</Button>
      </div>
    </div>
  );
}
