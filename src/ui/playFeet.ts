import { useEffect, useRef, useState } from 'react';
import { besideSpot, type Spot } from '../play/floor';
import { SIDE, type PlayScene } from '../play/scene';

/** Still close enough to talk, in picture heights. */
const EARSHOT = 0.5;
/** How far one press of an arrow key goes for someone who fades from spot to spot, and how often. */
const HOP = 0.34;
const HOP_MS = 350;

const apart = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, (a.depth - b.depth) * 0.35);

/** A sheet, the map or a question lies over the page. */
const SHEETS = '.sheet-panel, [aria-modal="true"], dialog[open]';
const isField = (el: HTMLElement) => el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);

/** Someone is typing, or a menu, sheet or map is open, so keys are not for the scene. */
export function keysTaken(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return true;
  if (document.querySelector(SHEETS)) return true;
  const t = e.target instanceof HTMLElement ? e.target : null;
  return !!t && (isField(t) || !!t.closest('[role=menu], [role=dialog]'));
}

/** The player is at something other than the line that is up: a sheet, a menu, a panel, or what they are writing. */
export function busyElsewhere(): boolean {
  const at = document.activeElement;
  return !!document.querySelector(`${SHEETS}, [role=menu], .play-panel`) || (at instanceof HTMLElement && isField(at));
}

/**
 * The player's own feet. They walk over to whoever they talk to, to where they tap, or with the
 * arrow keys, and the others turn to face them. Without a picture of the player the view looks
 * around instead.
 */
export function useFeet({ scene, you, drawn, talking, onTalk, onStep, onEdge }: {
  /** Null until the place can be walked in. */
  scene: PlayScene | null;
  you: string | null;
  drawn: readonly string[];
  talking: string | null;
  onTalk: (id: string | null) => void;
  /** The player moved by hand, so the view is theirs. */
  onStep: () => void;
  /** With the arrow keys they came to one side of the scene, or left it again (0). */
  onEdge: (side: 1 | -1 | 0) => void;
}): { go: (spot: Spot) => void; mark: { spot: Spot; n: number } | null } {
  const [mark, setMark] = useState<{ spot: Spot; n: number } | null>(null);
  const now = useRef({ drawn, talking, onTalk, onStep, onEdge });
  now.current = { drawn, talking, onTalk, onStep, onEdge };

  const othersFaceYou = () => {
    const at = you && scene?.spotOf(you);
    if (!scene || !at) return;
    for (const id of now.current.drawn) {
      const spot = id === you ? null : scene.spotOf(id);
      if (spot) scene.face(id, at.x >= spot.x ? 1 : -1);
    }
  };
  /** Walking off ends the talk. */
  const outOfEarshot = (spot: Spot) => {
    const who = now.current.talking && scene?.spotOf(now.current.talking);
    if (who && apart(who, spot) > EARSHOT) now.current.onTalk(null);
  };

  const go = (spot: Spot) => {
    if (!scene || !you) return;
    setMark((was) => ({ spot, n: (was?.n ?? 0) + 1 }));
    onStep();
    outOfEarshot(spot);
    void scene.walk(you, spot).then(othersFaceYou);
  };

  // Walk over to whoever you talk to, and look at each other.
  useEffect(() => {
    const who = talking && scene?.spotOf(talking);
    const from = you && scene?.spotOf(you);
    if (!scene || !you || !talking || !who || !from) return;
    const others = now.current.drawn.flatMap((id) => (id === you || id === talking ? [] : scene.spotOf(id) ?? []));
    const to = besideSpot(who, from, scene.tallOf(talking), scene.pictureWidth, others);
    const side = to.x < who.x ? -1 : 1;
    scene.face(talking, side);
    void scene.walk(you, to).then(() => scene.face(you, side < 0 ? 1 : -1));
  }, [scene, you, talking]);

  useEffect(() => {
    if (!scene) return;
    const held = new Set<string>();
    let hopped = 0;
    const steer = () => {
      const across = Number(held.has('ArrowRight')) - Number(held.has('ArrowLeft'));
      const back = Number(held.has('ArrowUp')) - Number(held.has('ArrowDown'));
      if (!you) {
        if (across) scene.drag(across * -90);
        return;
      }
      const at = scene.spotOf(you);
      if (!at) return;
      if (!across && !back) {
        scene.stop(you);
        othersFaceYou();
        return;
      }
      const walks = scene.walks(you);
      // Between two spots there is no stopping or turning for someone who fades.
      if (!walks && (scene.isMoving(you) || performance.now() - hopped < HOP_MS)) return;
      hopped = performance.now();
      now.current.onStep();
      // As far as there is room that way. Letting go of the key stops them.
      const roomX = across > 0 ? scene.pictureWidth - at.x : at.x;
      now.current.onEdge(across && roomX < SIDE + 0.02 ? (across > 0 ? 1 : -1) : 0);
      const roomBack = (back > 0 ? 1 - at.depth : at.depth) / 1.4;
      const far = Math.min(across ? roomX : Infinity, back && roomBack > 0.02 ? roomBack : Infinity, walks ? Infinity : HOP);
      if (!Number.isFinite(far)) return;
      const to = { x: at.x + across * far, depth: at.depth + back * far * 1.4 };
      outOfEarshot(to);
      void scene.walk(you, to).then(() => { if (held.size > 0 && walks && apart(scene.spotOf(you) ?? to, at) > 0.02) steer(); });
    };
    const down = (e: KeyboardEvent) => {
      if (!/^Arrow/.test(e.key) || keysTaken(e)) return;
      e.preventDefault();
      if (e.repeat && scene.walks(you ?? '')) return;
      held.add(e.key);
      steer();
    };
    const up = (e: KeyboardEvent) => { if (held.delete(e.key)) steer(); };
    const letGo = () => {
      if (held.size === 0) return;
      held.clear();
      steer();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', letGo);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', letGo);
    };
  }, [scene, you]); // eslint-disable-line react-hooks/exhaustive-deps

  return { go, mark };
}
