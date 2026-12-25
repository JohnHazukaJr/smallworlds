import { describe, expect, it } from 'vitest';
import { artId, type SceneArt, type SceneArtKind } from './artRows';
import { castOf, facedAt, focusOf, type PersonHere } from './figures';

const WIDE = 21 / 9;
const FEET = { x: 0.5, w: 0.5, soles: [{ x: 0.5, w: 0.3, up: 0 }] };
const row = (kind: SceneArtKind, ownerId: string, notes: Partial<SceneArt> = {}): SceneArt => ({
  id: artId(kind, ownerId), worldId: 'w', ownerId, kind, blob: new Blob([]), model: 'm', createdAt: 1, ...notes
});
const kept = (...rows: SceneArt[]) => new Map(rows.map((r) => [r.id, r]));
const url = (r: SceneArt) => `blob:${r.id}`;
const you: PersonHere = { id: 'you', metres: 1.7, photo: 'you.jpg', you: true };
const ada: PersonHere = { id: 'ada', metres: 1.6, photo: 'ada.jpg' };
const cole: PersonHere = { id: 'cole', metres: 1.9 };

describe('who stands where', () => {
  it('uses the picture of them standing, and their photo without one', () => {
    const { figures } = castOf([you, ada, cole], kept(row('standing', 'you', { feet: FEET }), row('standing', 'ada', { feet: FEET })), url, new Map(), WIDE);
    expect(figures.map((f) => [f.id, f.standing?.url ?? null, f.portrait])).toEqual([
      ['you', 'blob:standing:you', 'you.jpg'], ['ada', 'blob:standing:ada', 'ada.jpg'], ['cole', null, null]
    ]);
  });

  it('has them look at you only along with the picture their clothes come from', () => {
    const face = (...rows: SceneArt[]) => castOf([ada], kept(...rows), url, new Map(), WIDE).figures[0].face;
    expect(face(row('standing', 'ada', { feet: FEET }), row('face', 'ada'))).toEqual({ url: 'blob:face:ada' });
    expect(face(row('standing', 'ada', { feet: FEET }))).toBeNull();
    expect(face(row('face', 'ada'))).toBeNull();
  });

  it('has their face move once there are clips that can be laid over it', () => {
    const laid = { x: 0, y: 0, w: 1, h: 1 };
    const both = [row('standing', 'ada', { feet: FEET }), row('face', 'ada')];
    const face = (...rows: SceneArt[]) => castOf([ada], kept(...both, ...rows), url, new Map(), WIDE).figures[0].face;
    expect(face(row('talk', 'ada', { backing: [0, 1, 0], laid }), row('listen', 'ada'))).toEqual({
      url: 'blob:face:ada', talk: { url: 'blob:talk:ada', backing: [0, 1, 0], laid }
    });
  });

  it('leaves out a player with no picture: the place is seen through their eyes', () => {
    expect(castOf([you, ada], kept(), url, new Map(), WIDE).figures.map((f) => f.id)).toEqual(['ada']);
  });

  it('walks only with a clip whose person can be found in it', () => {
    const standing = row('standing', 'you', { feet: FEET });
    const body = { x: 0.5, top: 0.1, bottom: 0.9 };
    const walking = (walk: SceneArt) => castOf([you], kept(standing, walk), url, new Map(), WIDE).figures[0].walking;
    expect(walking(row('walk', 'you', { backing: [0, 0.7, 0.2], body, pace: 0.9 }))).toEqual({ url: 'blob:walk:you', backing: [0, 0.7, 0.2], body, pace: 0.9 });
    expect(walking(row('walk', 'you', { backing: [0, 0.7, 0.2] }))).toBeNull();
  });

  it('has the others face the player, and keeps everyone’s spot when someone leaves', () => {
    const first = castOf([you, ada, cole], kept(), url, new Map(), WIDE);
    expect(first.figures.every((f) => f.facing === -1)).toBe(true);
    const later = castOf([you, cole], kept(), url, first.seats, WIDE);
    expect(later.figures[0].spot).toEqual(first.figures[1].spot);
  });

  it('has whoever just arrived come in from the side they came from', () => {
    const art = kept(row('standing', 'you', { feet: FEET }));
    const { figures } = castOf([you, ada, cole], art, url, new Map(), WIDE, { ids: ['you', 'ada'], from: 1 });
    expect(figures.map((f) => [f.id, f.enters])).toEqual([['you', 1], ['ada', 1], ['cole', undefined]]);
    // They stop a few steps in, looking into the place.
    expect(figures[0].spot.x).toBeGreaterThan(WIDE / 2 + 0.2);
    for (const other of figures.slice(1)) expect(Math.abs(other.spot.x - figures[0].spot.x)).toBeGreaterThan(0.14);
    expect(figures[0].facing).toBe(-1);
    expect(castOf([you], art, url, new Map(), WIDE, { ids: ['you'], from: -1 }).figures[0].facing).toBe(1);
  });

  it('says who has no room', () => {
    const crowd = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, metres: 1.7 }));
    expect(castOf(crowd, kept(), url, new Map(), WIDE).apart).toEqual(['p8', 'p9']);
  });
});

describe('whom the player looks in the face', () => {
  const page = (lines: string, o: { more?: boolean; talking?: string } = {}) => {
    // One letter a line: a, c someone's, y the player's own, and a dot for the narrator.
    const who = [...lines].map((l) => ({ a: 'ada', c: 'cole', y: 'you' })[l]);
    return who.map((_, at) => ({ ada: 'a', cole: 'c' })[facedAt({ lines: who, at, more: false, you: 'you', talking: null, ...o }) ?? ''] ?? '-').join('');
  };
  it('whoever speaks, and through the words between two lines of theirs', () => {
    expect(page('.a.a.')).toBe('-aaa-');
    expect(page('.a.c.a')).toBe('-a-c-a');
    expect(page('a..a')).toBe('aaaa');
  });

  it('in a talk that person all through, until someone else has a say', () => {
    expect(page('.a.', { talking: 'ada' })).toBe('aaa');
    expect(page('..', { talking: 'ada' })).toBe('aa');
    expect(page('.a.c.a.', { talking: 'ada' })).toBe('aa-c-aa');
    // What they say themselves is said to them.
    expect(page('y.a', { talking: 'ada' })).toBe('aaa');
    expect(page('y.a')).toBe('--a');
  });

  it('stays while the rest is still being written', () => {
    expect(page('.a.', { more: true })).toBe('-aa');
    expect(page('.', { more: true })).toBe('-');
  });

  it('a voice that is nowhere to be seen is up to whoever asks', () => {
    expect(facedAt({ lines: ['voice'], at: 0, more: false, you: 'you', talking: null })).toBe('voice');
    expect(facedAt({ lines: [], at: 0, more: false, you: null, talking: null })).toBeNull();
  });
});

describe('where the view goes', () => {
  const at = { drawn: ['you', 'ada', 'cole'], you: 'you', talking: null, speaking: null, narrow: false };
  it('takes everyone in, or on a narrow screen whoever speaks', () => {
    expect(focusOf(at)).toEqual({ ids: ['you', 'ada', 'cole'], close: false });
    expect(focusOf({ ...at, narrow: true })).toEqual({ ids: ['you'], close: false });
    expect(focusOf({ ...at, narrow: true, speaking: 'cole' })).toEqual({ ids: ['cole'], close: false });
  });

  it('closes in on the two of you, or on whoever answers', () => {
    expect(focusOf({ ...at, talking: 'ada', speaking: 'you' })).toEqual({ ids: ['you', 'ada'], close: true });
    expect(focusOf({ ...at, talking: 'ada', speaking: 'cole' })).toEqual({ ids: ['you', 'cole'], close: true });
    expect(focusOf({ ...at, drawn: ['ada'], talking: 'ada' })).toEqual({ ids: ['ada'], close: true });
  });

  it('pays no mind to someone who isn’t drawn', () => {
    expect(focusOf({ ...at, talking: 'gone', speaking: 'voice' })).toEqual({ ids: ['you', 'ada', 'cole'], close: false });
    expect(focusOf({ ...at, drawn: [], you: null, narrow: true })).toEqual({ ids: [], close: false });
  });
});
