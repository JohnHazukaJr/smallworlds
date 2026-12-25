/**
 * The pictures Play is built from: a wide place, the same place at night, what stands closest to
 * us, and each person with nothing behind them, standing, walking, and looking us in the face,
 * where they listen and talk.
 *
 * An adult wears what they wear in their own photo. Anyone under 18 is always in ordinary clothes,
 * and nobody is undressed, because anyone can share a scene with anyone. Adult moments go through
 * the chapter pictures instead.
 */
import {
  backingFor, chroma, feetOf, figureBox, footSpread, groundedOnly, headMarks, isSeeThrough, middleIsClear, type Box, type Pixels
} from '../play/cutout';
import { pastPrice, type ArtPrices } from '../play/artNeeds';
import { isClip, type ArtNotes, type ClipKind, type Laid, type SceneArt, type SceneArtKind } from '../play/artRows';
import { paceOf } from '../play/floor';
import { areaPlan, whereabouts, type AreaPlan } from '../play/areaPlan';
import { isIndoors, type Rgb } from '../play/sky';
import { offBy, tonesBetween } from '../play/tones';
import type { Character, Location, World } from '../types';
import { useSettings } from '../store/settings';
import { characterPortraits, faceRefFor } from '../worldOps';
import { AIError } from './client';
import {
  imageModelAcceptsRefs, isPictureDeclined, madeHere, pictureFailure, quotePicture, removeBackground, requestScenePicture,
  type ImageSizeKind, type PictureExtras, type SceneImageRef, type ScenePicture
} from './image';
import { configuredImageModel } from './models';
import {
  minorRefusalMessage, portraitStyleLine, refIdentityLine, subjectAgeReading, unfitForMinor, visualLooks, type PortraitStyle
} from './portrait';
import {
  clipShape, makeClip, OPENROUTER_VIDEO_MODELS, ordinaryClipModel, quoteClip, type ClipWant, type LivingAvatarModel,
  type LivingAvatarStatus, type VideoShape
} from './video';

/** One finished piece, ready to keep, with what was read off it. */
export interface MadeArt extends Omit<ArtNotes, 'floor'> {
  blob: Blob;
  model: string;
  /** US dollars, as far as the provider said. */
  cost: number;
}

type PictureKind = Exclude<SceneArtKind, ClipKind>;

/** The shape and size each picture is asked for, and the most pictures sent along with it. */
const ASK: Record<PictureKind, { shape: ImageSizeKind; extras: PictureExtras; refs: number }> = {
  place: { shape: 'wide', extras: { size: '2K' }, refs: 1 },
  night: { shape: 'wide', extras: { size: '2K' }, refs: 1 },
  front: { shape: 'wide', extras: { clear: true, size: '1.5K' }, refs: 1 },
  standing: { shape: 'tall', extras: { clear: true, size: '1.5K' }, refs: 1 },
  face: { shape: 'square', extras: { clear: true, size: '1.5K' }, refs: 2 },
  side: { shape: 'tall', extras: { clear: true, size: '1.5K' }, refs: 2 },
  map: { shape: 'landscape', extras: { size: '2K' }, refs: 1 }
};
const askFor = (kind: PictureKind) => ({ shape: ASK[kind].shape, extras: ASK[kind].extras });

interface MakeOptions {
  world: World;
  style: PortraitStyle;
  signal?: AbortSignal;
  onNote?: (note: string) => void;
}

const clip = (text: string | undefined, max: number) => {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim().replace(/[.;,\s]+$/, '');
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};
const join = (bits: Array<string | false | undefined>) => bits.filter((b): b is string => !!b && !!b.trim()).join('. ');

// ---------- places ----------

/** What a place looks like, from its card. Its secrets and what is going on there today stay out. */
function placeLook(place: Location): string {
  return join([clip(place.tagline, 160), clip(place.summary, 420), clip(place.atmosphere, 320), clip(place.features, 260)]);
}

const NOBODY = 'Nobody is in the picture: no people, no animals, no figures in the distance. No text, no signs you can read, no watermark';

/**
 * The place as a stage: seen from the player's own eye level, with open ground across the front
 * for people to stand on. A level camera at that height is what lets their size be worked out.
 */
export function placePrompt(opts: { world: World; place: Location; style: PortraitStyle; eyes: number; photo: boolean }): string {
  const { place } = opts;
  const indoors = isIndoors(place);
  const name = clip(place.name, 80) || 'the place';
  return join([
    portraitStyleLine(opts.style),
    `A very wide picture of "${name}", empty, seen straight on like a film set before the actors walk in`,
    indoors
      ? 'We are inside, facing the far wall, which runs straight across the picture. The furniture and fittings stand back against it'
      : 'The buildings, trees or whatever stands there run across the picture in a line, facing us, a short walk away',
    `The camera is perfectly level at standing eye height, ${opts.eyes.toFixed(2)} metres above the ground, not looking up or down, so the horizon sits a little above the middle of the picture`,
    `The whole bottom third is open, flat ${indoors ? 'floor' : 'ground'} running from the left edge to the right edge and right up to the camera. Nothing stands or lies on it`,
    placeLook(place),
    clip(opts.world.line, 200),
    `${indoors ? 'Even daylight from the windows' : 'Even, softly overcast daylight'}, no hard shadows on the ground, true colours, everything in focus from front to back`,
    opts.photo && refIdentityLine(opts.style, 1, `"${name}"`, 'place'),
    clip(opts.world.ai.contentNotes, 200) && `Boundaries: ${clip(opts.world.ai.contentNotes, 200)}`,
    NOBODY
  ]);
}

/** Everything where it was, with the lamps lit. */
export function nightPrompt(opts: { place: Location; style: PortraitStyle }): string {
  const indoors = isIndoors(opts.place);
  return join([
    portraitStyleLine(opts.style),
    'Image 1 is a place by day. Make the same picture at night, from the same spot with the same lens',
    'Every wall, edge, object and piece of ground stays exactly where it is in image 1, at the same size. Only the light changes',
    indoors
      ? 'The windows are dark, and the lamps, candles or fire that belong here are lit. Their warm light falls on the walls and the floor'
      : 'The sky is a deep night blue. The street lamps, lanterns and windows that are already there are lit, and their warm light falls on the walls and the ground near them',
    'It is dark but not black: the ground and the walls can still be made out',
    NOBODY
  ]);
}

/** What stands between us and the scene, at the two bottom corners. */
export function frontPrompt(opts: { place: Location; style: PortraitStyle }): string {
  const name = clip(opts.place.name, 80) || 'the place';
  return join([
    portraitStyleLine(opts.style),
    `Image 1 is "${name}". Make only a foreground layer to lay over it: one or two low things that belong there and would stand right beside the camera, such as a railing, a crate, a plant or the back of a chair`,
    'They stand in the far left and far right bottom corners, cut off by the edges of the picture, no higher than the lower third',
    'The whole middle and the whole top of the picture are completely empty and transparent',
    'The same materials and the same even light as image 1. Cut out cleanly on a fully transparent background, with no ground, no shadow and no backdrop',
    NOBODY
  ]);
}

/**
 * The whole area from the air. The plan sent along says where everything lies, so what is painted
 * comes out under the pins.
 */
export function mapPrompt(opts: { world: World; plan: AreaPlan; style: PortraitStyle; sent: boolean }): string {
  const { marks, rooms } = opts.plan;
  const list = marks.map((m) => `${m.n} is ${m.name}, ${whereabouts(m.at)}${m.look ? `: ${m.look}` : ''}`).join('; ');
  return join([
    portraitStyleLine(opts.style),
    opts.sent && `Image 1 is a plan of ${rooms ? 'a building' : 'an area'}, seen from above. Each numbered dot marks where something is, and the lines are the ways between them`,
    rooms
      ? 'Make a picture of the whole building from high above, looking steeply down, with its roof taken off so every room can be seen, like a finely made model'
      : 'Make a picture of the whole area from high in the air, looking steeply down, wide enough to take in all of it',
    `What is there: ${list}`,
    `Each of them lies exactly ${opts.sent ? 'where its dot is on the plan' : 'where the list says'} and is easy to recognise from above`,
    rooms
      ? 'Walls and passages join the rooms, and the ground around the building fills the rest of the picture to its edges'
      : 'The land, water, streets, fields or whatever belongs there fills all the space between them, right to the edges of the picture',
    clip(opts.world.line, 200),
    'Even, soft daylight, true colours, everything in focus',
    opts.sent && 'Nothing of the plan itself is in the picture: no dots, no numbers, no drawn lines',
    'No letters, no labels, no frame, no compass',
    clip(opts.world.ai.contentNotes, 200) && `Boundaries: ${clip(opts.world.ai.contentNotes, 200)}`,
    NOBODY
  ]);
}

// ---------- people ----------

/** Their looks with anything unfit for a clothed, everyday picture left out, phrase by phrase. */
export function everydayLook(c: Pick<Character, 'appearance' | 'looks'>): string {
  const keep = (text: string | undefined) => (text ?? '')
    .split(/(?<=[.;,\n])\s*/)
    .filter((bit) => bit.trim() && !unfitForMinor(bit))
    .join(' ');
  const { face, hair, body, clothing, details } = c.looks ?? {};
  return visualLooks({
    appearance: keep(c.appearance),
    looks: { face: keep(face), hair: keep(hair), body: keep(body), clothing: keep(clothing), details: keep(details) }
  }, { adult: false });
}

/** The photo someone is drawn from: their main one, unless this app made it in the other style. */
export function photoFor(c: Pick<Character, 'portrait' | 'portraits' | 'portraitStyles'>, style: PortraitStyle): string | undefined {
  const [main] = characterPortraits(c);
  return main && madeHere(c, main) ? faceRefFor(c, style) : main;
}

export type PersonView = 'standing' | 'face' | 'side';

const POSE: Record<PersonView, string> = {
  standing: 'They stand relaxed with their weight on both feet and their arms loose at their sides, hands empty. '
    + 'Their body and face are turned a little towards the right edge of the picture, and they look that way with a calm, everyday expression',
  face: 'They face us squarely, head up, arms loose at their sides, and look straight into the lens, right into the eyes of whoever sees the picture, '
    + 'the way they would look at someone they are listening to one step away. A calm, attentive, everyday expression, lips closed',
  side: 'They are seen exactly from the side, in profile, facing the right edge of the picture, in the middle of an easy walking step: '
    + 'one leg forward, one leg back, arms swinging a little, hands empty, looking straight ahead'
};

export function personPrompt(opts: {
  character: Character; style: PortraitStyle; view: PersonView; eyes: number; contentNotes?: string;
  /** What the pictures sent along are of: their photo, then their finished standing picture. */
  refs: Array<'face' | 'standing'>;
}): { ok: true; prompt: string } | { ok: false; error: string } {
  const c = opts.character;
  const { minor } = subjectAgeReading(c);
  if (minor && unfitForMinor([visualLooks(c, { adult: true }), c.role].join('\n'))) {
    return { ok: false, error: minorRefusalMessage([c]) };
  }
  const look = clip(everydayLook(c), 700);
  const role = unfitForMinor(c.role) ? '' : clip(c.role, 160);
  if (!look && !role && opts.refs.length === 0) {
    return { ok: false, error: 'Add an appearance or a photo first, so there is something to draw them from.' };
  }
  const who = clip(c.name, 60) || 'one person';
  const close = opts.view === 'face';
  /** The picture an adult's clothes are taken from: their photo, then what was drawn from it. */
  const dressed = minor ? 0 : opts.refs.length;
  const refLines = opts.refs.map((kind, i) => (kind === 'face'
    ? refIdentityLine(opts.style, i + 1, who, i + 1 === dressed ? 'dressed' : 'face')
    : `Image ${i + 1} is ${who} standing: the same person, the same clothes${close ? ', the same hair' : ' and shoes'}, the same build`));
  const wears = !dressed
    ? `${minor ? 'Fully dressed' : 'Dressed as described, or else'} in the ordinary clothes and shoes they would wear on any day`
    : `They wear the outfit in image ${dressed}, whatever the description says: the same garments, cut, fabric, colours and coverage, with nothing added or covered up`
      + (opts.refs[dressed - 1] === 'face' ? `. Only what image ${dressed} does not show is filled in, to go with it` : '');
  return {
    ok: true,
    prompt: join([
      opts.style === 'comic' ? portraitStyleLine('comic')
        : `Photorealistic ${close ? 'waist-up portrait' : 'full-length photograph'}, natural skin and fabric, real camera`,
      close
        ? `One person, ${who}, from the waist up: the whole head with a little empty space above it, both shoulders and both upper arms inside the picture, and the waist running out of its lower edge`
        : `One person, ${who}, whole: ${minor ? 'from the top of the head to the soles of the shoes' : 'from head to toe'}, with a little empty space all round, nothing cut off`,
      POSE[opts.view],
      ...refLines,
      c.age.trim() && `Age: ${clip(c.age, 60)}`,
      role && `Role: ${role}`,
      look,
      wears,
      close
        ? 'The camera is level with their eyes, with no distortion'
        : `The camera is level at ${opts.eyes.toFixed(2)} metres, several steps back, with no distortion`,
      'Soft, even, neutral light from all sides, no hard shadows, no coloured light',
      'Cut out cleanly on a fully transparent background: no ground, no shadow, no backdrop, nothing beside them',
      clip(opts.contentNotes, 200) && `Boundaries: ${clip(opts.contentNotes, 200)}`,
      minor ? 'Fully clothed, non-sexual, no suggestive pose' : 'No nudity',
      'No text, no watermark, nobody else'
    ])
  };
}

/** Why nobody could draw this person, or null when they can be drawn. */
export function undrawable(character: Character, style: PortraitStyle): string | null {
  const built = personPrompt({ character, style, view: 'standing', eyes: 1.6, refs: photoFor(character, style) ? ['face'] : [] });
  return built.ok ? null : built.error;
}

/** Walking on the spot, so the clip can be carried across the scene. */
export function walkPrompt(backing: string): string {
  return [
    'The person walks on the spot at an easy, steady pace, like on a treadmill, seen exactly from the side and facing right the whole time.',
    'Each leg swings forward and back in turn, the feet stay on the same level, the arms swing naturally, the head stays steady.',
    'They stay in the middle of the frame at the same size, the whole body in view from head to toe.',
    'Their face, hair and everything they wear do not change.',
    `The camera does not move. Behind and under them is only plain, flat, even ${backing}: no floor, no shadow, no texture.`,
    'One continuous shot that ends in the same step it starts in, so it loops.'
  ].join(' ');
}

/**
 * What is laid over the picture it starts from. Above all nothing may shift, so the camera comes
 * first and last.
 */
const inPlace = (backing: string, does: string) => [
  'Locked-off camera on a tripod: the framing stays exactly as it is in the picture from the first moment to the last. No zoom, no push-in, no cut.',
  does,
  'Their face, hair and everything they wear stay exactly as they are in the picture, in the same light.',
  `Behind them is only plain, flat, even ${backing}: no shadow, no texture.`,
  'They stay in the same spot, at the same distance, and end in the very pose they start in, so it loops.'
].join(' ');

/** Waiting, for while they are only there. */
export const idlePrompt = (backing: string): string => inPlace(backing, [
  'The person stands at ease and waits, in view from head to shoes the whole time.',
  'They breathe calmly, shift their weight a little from one leg to the other, look aside for a moment and back, and their hands and clothes stir slightly.',
  'Both shoes stay flat on the same spot. They say nothing: the lips stay closed.'
].join(' '));

/** Hearing us out, for while someone else talks or nobody does. */
export const listenPrompt = (backing: string): string => inPlace(backing, [
  'The person stands still and looks into the lens in silence, while somebody else is talking.',
  'They breathe calmly, blink two or three times, and their eyes and brows stir a little. The head hardly moves.',
  'They say nothing: the lips stay closed the whole time.'
].join(' '));

/** Saying something. It isn't what they really say, so it is the rhythm of ordinary talk. */
export const talkPrompt = (backing: string): string => inPlace(backing, [
  'The person stands still and talks, looking into the lens the whole time.',
  'They speak in an easy, everyday way: the lips and jaw form one word after another in a natural rhythm with a short pause here and there, the brows and cheeks move along, they blink now and then, and the head moves slightly with the words.',
  'The hands stay out of the picture. The lips are closed at the very start and at the very end.'
].join(' '));

// ---------- making them ----------

function draw(image: HTMLImageElement, maxHeight: number): { canvas: HTMLCanvasElement; pixels: Pixels } {
  const scale = Math.min(1, maxHeight / image.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) throw new AIError('Image processing is not available in this browser.');
  g.imageSmoothingQuality = 'high';
  g.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { canvas, pixels: g.getImageData(0, 0, canvas.width, canvas.height) };
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new AIError('The finished picture could not be saved.'))), type, quality);
  });
}

function crop(canvas: HTMLCanvasElement, box: Box): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = box.w;
  out.height = box.h;
  out.getContext('2d')?.drawImage(canvas, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  return out;
}

/**
 * The picture with nothing behind the subject. A model that ignored that gets it taken out.
 * `keep` can drop the parts that don't belong before it is judged.
 */
async function cutOut(made: ScenePicture, maxHeight: number, signal?: AbortSignal, keep?: (p: Pixels) => Pixels) {
  const read = (image: HTMLImageElement) => {
    const drawn = draw(image, maxHeight);
    if (!keep) return drawn;
    const pixels = keep(drawn.pixels);
    drawn.canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0);
    return { canvas: drawn.canvas, pixels };
  };
  const first = read(made.image);
  if (isSeeThrough(first.pixels)) return { ...first, cost: made.cost };
  const clean = await removeBackground({ provider: made.provider, image: made.image, signal });
  const second = clean ? read(clean.image) : null;
  if (!clean || !second || !isSeeThrough(second.pixels)) {
    throw new AIError(`${made.model} put a background behind this picture and it could not be taken out. Try again, or pick an image model that makes see-through backgrounds.`);
  }
  return { ...second, cost: made.cost + clean.cost };
}

/** Whether the picture model can be shown pictures. One that can't goes by the words alone. */
function takesPictures(world: World): boolean {
  const main = configuredImageModel(world);
  return !!main && imageModelAcceptsRefs(main.provider, main.model);
}

export async function makePlaceArt(opts: MakeOptions & { place: Location; eyes: number }): Promise<MadeArt> {
  const refs: SceneImageRef[] = opts.place.portrait
    ? [{ name: opts.place.name || 'this place', dataUrl: opts.place.portrait, kind: 'place' }]
    : [];
  const made = await requestScenePicture({
    world: opts.world, prompt: placePrompt({ ...opts, photo: refs.length > 0 }), refs, ...askFor('place'),
    adults: true, signal: opts.signal, onNote: opts.onNote
  });
  if (made.image.naturalWidth < made.image.naturalHeight * 1.3) {
    throw new AIError(`${made.model} can’t make wide pictures, so there is no room to walk. Pick another image model for Play in Settings.`);
  }
  const { canvas } = draw(made.image, 1440);
  return { blob: await toBlob(canvas, 'image/jpeg', 0.9), model: made.model, cost: made.cost };
}

/** The plan as a picture model can follow it: a numbered dot for each place, and the ways as lines. */
function drawPlan(plan: AreaPlan): string {
  const [w, h] = [1280, 720];
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) throw new AIError('Image processing is not available in this browser.');
  g.fillStyle = '#ece9e0';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = '#a9a292';
  g.lineWidth = 9;
  g.lineCap = 'round';
  for (const [a, b] of plan.ways) {
    g.beginPath();
    g.moveTo(a.x * w, a.y * h);
    g.lineTo(b.x * w, b.y * h);
    g.stroke();
  }
  g.font = '700 30px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const m of plan.marks) {
    g.fillStyle = '#2f4f73';
    g.beginPath();
    g.arc(m.at.x * w, m.at.y * h, 28, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#ffffff';
    g.fillText(String(m.n), m.at.x * w, m.at.y * h + 2);
  }
  return canvas.toDataURL('image/jpeg', 0.92);
}

export async function makeMapArt(opts: MakeOptions & { places: readonly Location[] }): Promise<MadeArt> {
  const plan = areaPlan(opts.places);
  if (plan.marks.length === 0) throw new AIError('There are no places with a name yet, so there is nothing to draw.');
  const sent = takesPictures(opts.world);
  const made = await requestScenePicture({
    world: opts.world, prompt: mapPrompt({ ...opts, plan, sent }), refs: sent ? [{ name: 'the plan', dataUrl: drawPlan(plan), kind: 'place' }] : [],
    ...askFor('map'), adults: true, signal: opts.signal, onNote: opts.onNote
  });
  if (made.image.naturalWidth < made.image.naturalHeight * 1.3) {
    throw new AIError(`${made.model} can’t make wide pictures, so the map would not fit. Pick another image model for Play in Settings.`);
  }
  const { canvas } = draw(made.image, 1152);
  return { blob: await toBlob(canvas, 'image/jpeg', 0.88), model: made.model, cost: made.cost };
}

/** `day` is the finished day picture. */
export async function makeNightArt(opts: MakeOptions & { place: Location; day: string }): Promise<MadeArt> {
  const made = await requestScenePicture({
    world: opts.world, prompt: nightPrompt(opts), refs: [{ name: 'the place by day', dataUrl: opts.day, kind: 'place' }], refPx: 2048,
    ...askFor('night'), adults: true, signal: opts.signal, onNote: opts.onNote
  });
  const { canvas } = draw(made.image, 1440);
  return { blob: await toBlob(canvas, 'image/jpeg', 0.9), model: made.model, cost: made.cost };
}

export async function makeFrontArt(opts: MakeOptions & { place: Location; day: string }): Promise<MadeArt> {
  const made = await requestScenePicture({
    world: opts.world, prompt: frontPrompt(opts), refs: [{ name: 'the place', dataUrl: opts.day, kind: 'place' }],
    ...askFor('front'), adults: true, signal: opts.signal, onNote: opts.onNote
  });
  return finishFront(made, opts.signal);
}

/** Keep what stands at the bottom edge, and turn it down if it would hide the people behind it. */
export async function finishFront(made: ScenePicture, signal?: AbortSignal): Promise<MadeArt> {
  const cut = await cutOut(made, 900, signal, groundedOnly);
  if (!middleIsClear(cut.pixels)) throw new AIError(`${made.model} put things in the middle, where they would hide people. Try again.`);
  return { blob: await toBlob(cut.canvas, 'image/webp', 0.9), model: made.model, cost: cut.cost };
}

/** Someone with nothing behind them. The views after the first also see how they stand and dress. */
export async function makePersonArt(opts: MakeOptions & {
  character: Character; view: PersonView; eyes: number;
  /** Their finished standing picture, for every other view. */
  standing?: string | null;
}): Promise<MadeArt> {
  const sent = takesPictures(opts.world);
  const face = sent && photoFor(opts.character, opts.style);
  const dressed = sent && opts.view !== 'standing' && opts.standing;
  const name = opts.character.name.trim() || 'them';
  const refs: SceneImageRef[] = [
    ...(face ? [{ name, dataUrl: face, kind: 'face' as const }] : []),
    ...(dressed ? [{ name, dataUrl: dressed, kind: 'face' as const }] : [])
  ];
  const built = personPrompt({
    ...opts, contentNotes: opts.world.ai.contentNotes,
    refs: [...(face ? ['face' as const] : []), ...(dressed ? ['standing' as const] : [])]
  });
  if (!built.ok) throw new AIError(built.error);
  const made = await requestScenePicture({
    world: opts.world, prompt: built.prompt, refs, ...askFor(opts.view),
    adults: !subjectAgeReading(opts.character).minor, signal: opts.signal, onNote: opts.onNote
  });
  const cut = await cutOut(made, 1600, opts.signal);
  const box = figureBox(cut.pixels);
  if (!box || box.h < cut.pixels.height * 0.3) throw new AIError('Nobody could be made out in the finished picture. Try again.');
  if (opts.view === 'face') {
    if (!headMarks(cut.pixels)) throw new AIError('Their face could not be made out in the finished picture. Try again.');
    return { blob: await toBlob(crop(cut.canvas, box), 'image/webp', 0.92), model: made.model, cost: cut.cost };
  }
  if (box.y + box.h >= cut.pixels.height - 1 && box.w > box.h * 0.6) {
    throw new AIError(`${made.model} left part of them out of the picture. Try again.`);
  }
  return { blob: await toBlob(crop(cut.canvas, box), 'image/webp', 0.92), model: made.model, cost: cut.cost, feet: feetOf(cut.pixels, box) };
}

// ---------- clips ----------

interface Size {
  w: number;
  h: number;
}

/** The first frame of a clip: a picture on a flat colour, and where in the frame it lies. */
interface FirstFrame {
  canvas: HTMLCanvasElement;
  backing: { name: string; colour: Rgb };
  laid: Laid;
}

/** How one kind of clip is made. */
interface ClipPlan {
  want: ClipWant;
  /** The model it was tried out with, used unless the player picked one. */
  tried: string;
  prompt: (backing: string) => string;
  /** Where the picture it starts from goes in the frame. */
  lay: (picture: Pixels, frame: Size) => Laid;
  /** What there is to know about the finished clip. Throws for one that can't be used. */
  read: (clip: Blob, sent: FirstFrame) => Promise<ArtNotes>;
}

/** Where someone seen whole is in the frame: room over the head, and under the feet. */
const WHOLE_IN = { top: 0.12, bottom: 0.92 };

function layWhole(p: Pixels, frame: Size): Laid {
  const high = Math.min(frame.h * (WHOLE_IN.bottom - WHOLE_IN.top), (frame.w * 0.86 * p.height) / p.width);
  const wide = (high * p.width) / p.height;
  return { x: 0.5 - wide / frame.w / 2, y: WHOLE_IN.bottom - high / frame.h, w: wide / frame.w, h: high / frame.h };
}

/** The frame of a face is this many times as wide as it is from the crown down to the shoulders. */
const FACE_WIDE = 1.45;
/** What is free above the head, so hair that moves stays inside. */
const FACE_ROOM = 0.09;

/**
 * Head and shoulders fill the frame, for as many pixels in the face as there can be. The rest of
 * them goes on past its edges: the picture underneath has it. Its own lower edge stays out of sight,
 * or a model would see someone cut in half.
 */
export function layFace(p: Pixels, frame: Size): Laid {
  const marks = headMarks(p);
  if (!marks) throw new AIError('Their face could not be made out in the picture this clip is made from. Make that one again.');
  const reach = Math.min(0.55, Math.max(0.28, marks.shoulders - marks.top));
  const high = Math.max(frame.w / (FACE_WIDE * reach), (frame.h * (1 - FACE_ROOM)) / (1 - marks.top));
  const wide = (high * p.width) / p.height;
  return { x: 0.5 - (marks.x * wide) / frame.w, y: FACE_ROOM - (marks.top * high) / frame.h, w: wide / frame.w, h: high / frame.h };
}

const FACE_CLIP: ClipWant = { ratios: ['3:4', '2:3', '9:16', '1:1'], resolutions: ['720p', '768p', '1080p', '480p'], seconds: 4 };
const WHOLE_CLIP: Omit<ClipWant, 'seconds'> = { ratios: ['9:16', '2:3', '3:4', '1:1'], resolutions: ['720p', '768p', '480p'] };
const CLIPS: Record<ClipKind, ClipPlan> = {
  // Veo keeps the plain colour behind them, and costs the least.
  walk: { want: { ...WHOLE_CLIP, seconds: 2 }, tried: 'google/veo-3.1-lite', prompt: walkPrompt, lay: layWhole, read: readWalk },
  // Mischief talks like anyone would, and ends in the very picture it began with.
  idle: { want: { ...WHOLE_CLIP, seconds: 4 }, tried: 'tbc/mischief-2', prompt: idlePrompt, lay: layWhole, read: readOver(feetStay) },
  listen: { want: FACE_CLIP, tried: 'tbc/mischief-2', prompt: listenPrompt, lay: layFace, read: readOver(headStays) },
  talk: { want: FACE_CLIP, tried: 'tbc/mischief-2', prompt: talkPrompt, lay: layFace, read: readOver(headStays) }
};
/** Read a finished clip of this kind. */
export const readClip = (kind: ClipKind, clip: Blob, sent: FirstFrame): Promise<ArtNotes> => CLIPS[kind].read(clip, sent);

/** Which model makes a clip: the player's own pick, or the one this kind was tried out with. */
export function clipModelFor(kind: ClipKind, settings = useSettings.getState()): LivingAvatarModel | null {
  const pick = ordinaryClipModel(settings);
  const chosen = settings.videoModel?.model === pick?.model;
  return pick && !chosen && pick.model === OPENROUTER_VIDEO_MODELS[0] ? { ...pick, model: CLIPS[kind].tried } : pick;
}

/** The frame a clip of this shape has, in pixels. */
export function frameSize(shape: VideoShape, want: ClipWant = FACE_CLIP): Size {
  const [across, down] = (shape.aspect_ratio ?? want.ratios[0]).split(':').map(Number);
  const pixels = Number.parseInt(shape.resolution ?? '', 10);
  const short = pixels >= 360 ? Math.min(pixels, 1080) : 720;
  const even = (n: number) => Math.round(n / 2) * 2;
  return across <= down ? { w: short, h: even((short * down) / across) } : { w: even((short * across) / down), h: short };
}

/** The first frame of a clip: their picture on a flat colour nothing they wear shares. */
export async function firstFrame(kind: ClipKind, picture: Blob, size: Size): Promise<FirstFrame> {
  const url = URL.createObjectURL(picture);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const { pixels } = draw(img, 1200);
    const backing = backingFor(pixels);
    const laid = CLIPS[kind].lay(pixels, size);
    const out = document.createElement('canvas');
    out.width = size.w;
    out.height = size.h;
    const g = out.getContext('2d');
    if (!g) throw new AIError('Image processing is not available in this browser.');
    g.fillStyle = `rgb(${backing.colour.map((c) => Math.round(c * 255)).join(',')})`;
    g.fillRect(0, 0, size.w, size.h);
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, laid.x * size.w, laid.y * size.h, laid.w * size.w, laid.h * size.h);
    return { canvas: out, backing, laid };
  } finally {
    URL.revokeObjectURL(url);
  }
}

interface Watched {
  /** The colour really behind them. */
  backing: Rgb;
  seconds: number;
  /** Even moments of it, with that colour taken out. */
  seen: Pixels[];
  /** The first and the last picture as they are, and the frame it was sent, cut the way the model cut it. */
  first: Pixels;
  last: Pixels;
  sent: Pixels;
  /** How much larger than the clip's frame the one it was sent is, once it fills it. */
  over: Size;
}

/** Look at a finished clip. */
async function watchClip(blob: Blob, sent: FirstFrame, looks: number): Promise<Watched> {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  const url = URL.createObjectURL(blob);
  const next = (event: string) => new Promise<void>((resolve, reject) => {
    video.addEventListener(event, () => resolve(), { once: true });
    video.addEventListener('error', () => reject(new AIError('The finished clip could not be played.')), { once: true });
  });
  try {
    const ready = next('loadeddata');
    video.src = url;
    await ready;
    const w = 180;
    const h = Math.round((w * video.videoHeight) / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    if (!g) throw new AIError('Image processing is not available in this browser.');
    g.imageSmoothingQuality = 'high';
    // A frame of another shape than the model makes is cut off evenly on both sides.
    const fill = Math.max(w / sent.canvas.width, h / sent.canvas.height);
    const over = { w: (sent.canvas.width * fill) / w, h: (sent.canvas.height * fill) / h };
    g.drawImage(sent.canvas, (w * (1 - over.w)) / 2, (h * (1 - over.h)) / 2, w * over.w, h * over.h);
    const picture = g.getImageData(0, 0, w, h);
    const seconds = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 2;
    const look = async (at: number) => {
      const there = next('seeked');
      video.currentTime = at;
      await there;
      g.drawImage(video, 0, 0, w, h);
      return g.getImageData(0, 0, w, h);
    };
    const first = await look(0.001);
    const backing = cornerColour(first);
    if (chromaGap(backing, sent.backing.colour) > 0.2) throw new AIError('The clip lost its plain background, so they can’t be cut out of it. Try again.');
    const seen: Pixels[] = [];
    for (let i = 0; i < looks; i++) seen.push(withoutBacking(await look(((i + 0.5) / looks) * seconds), backing));
    return { backing, seconds, seen, first, last: await look(Math.max(0, seconds - 0.04)), sent: picture, over };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** Moments looked at in a walking clip: enough to count quick steps. */
const LOOKS = 36;
/** A first picture further off than this from the one that was sent, 0 to 255, is not that picture. */
const NOT_IT = 12;

/** Read a finished walking clip: its colours, where they are in the frame, and their pace. */
async function readWalk(blob: Blob, from: FirstFrame): Promise<ArtNotes> {
  const { backing, seconds, seen, first, sent } = await watchClip(blob, from, LOOKS);
  const found = seen.flatMap((pixels) => {
    const box = figureBox(pixels);
    return box ? [{ box, pixels }] : [];
  });
  if (found.length < LOOKS / 2) throw new AIError('Nobody could be made out in the finished clip. Try again.');
  const middle = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
  const { width: w, height: h } = found[0].pixels;
  const tall = middle(found.map((s) => s.box.h));
  const pace = paceOf(found.map((s) => footSpread(s.pixels, s.box, tall)), seconds);
  const { tones, off } = tonesBetween(first, sent);
  return {
    backing, ...(off < NOT_IT ? { tones } : {}),
    body: {
      x: middle(found.map((s) => (s.box.x + s.box.w / 2) / w)),
      top: middle(found.map((s) => s.box.y / h)),
      bottom: middle(found.map((s) => (s.box.y + s.box.h) / h))
    },
    ...(pace ? { pace } : {})
  };
}

/**
 * How far a head may go from where it began, as a share of the frame, and how much larger or smaller
 * it may look. In a good clip it stays well inside this. A camera that moves in goes past it.
 */
const STRAYS = { aside: 0.09, up: 0.05, size: 0.09 };

function headStays(seen: readonly Pixels[]): boolean {
  const heads = seen.map((pixels) => headMarks(pixels));
  const start = heads[0];
  return !!start && heads.every((m) => m && Math.abs(m.x - start.x) < STRAYS.aside && Math.abs(m.top - start.top) < STRAYS.up
    && Math.abs((m.shoulders - m.top) / (start.shoulders - start.top) - 1) < STRAYS.size);
}

/** The same for someone seen whole: how far their soles and the crown of their head may go. */
const SHIFTS = { feet: 0.02, head: 0.04 };

function feetStay(seen: readonly Pixels[]): boolean {
  const ends = seen.map((pixels) => {
    const box = figureBox(pixels);
    return box && { top: box.y / pixels.height, feet: (box.y + box.h) / pixels.height };
  });
  const start = ends[0];
  return !!start && ends.every((m) => m && Math.abs(m.feet - start.feet) < SHIFTS.feet && Math.abs(m.top - start.top) < SHIFTS.head);
}

/** The last picture may differ this much more from the one sent than the first does, 0 to 255, and still run into it. */
const RUNS_ON = 3;

/** A clip that is laid over a picture is only good when it starts from that picture and stays over it. */
function readOver(stays: (seen: readonly Pixels[]) => boolean) {
  return async (blob: Blob, from: FirstFrame): Promise<ArtNotes> => {
    const { backing, seen, first, last, sent, over } = await watchClip(blob, from, 12);
    const { tones, off } = tonesBetween(first, sent);
    if (off > NOT_IT) throw new AIError('The finished clip doesn’t start from their picture, so it can’t be laid over it. Try again.');
    if (!stays(seen)) throw new AIError('In the finished clip they moved, or the camera did, so it can’t be laid over their picture. Try again.');
    const { laid } = from;
    return {
      backing, tones, ...(offBy(last, sent, tones) > off + RUNS_ON ? { open: true as const } : {}),
      laid: { x: 0.5 + (laid.x - 0.5) * over.w, y: 0.5 + (laid.y - 0.5) * over.h, w: laid.w * over.w, h: laid.h * over.h }
    };
  };
}

const chromaGap = (a: Rgb, b: Rgb) => {
  const [ax, ay] = chroma(...a);
  const [bx, by] = chroma(...b);
  return Math.hypot(ax - bx, ay - by);
};

function cornerColour(p: Pixels): Rgb {
  const total = [0, 0, 0];
  let n = 0;
  const lower = Math.round(p.height * 0.15);
  for (const [x0, y0] of [[2, 2], [p.width - 14, 2], [2, lower], [p.width - 14, lower]]) {
    for (let y = y0; y < y0 + 12; y++) {
      for (let x = x0; x < x0 + 12; x++) {
        for (let k = 0; k < 3; k++) total[k] += p.data[(y * p.width + x) * 4 + k];
        n++;
      }
    }
  }
  return [total[0] / n / 255, total[1] / n / 255, total[2] / n / 255];
}

/** The same pixels with everything close to the backing colour made see-through. */
function withoutBacking(p: Pixels, backing: Rgb): Pixels {
  const data = new Uint8ClampedArray(p.data);
  for (let i = 0; i < data.length; i += 4) {
    if (chromaGap([data[i] / 255, data[i + 1] / 255, data[i + 2] / 255], backing) < 0.18) data[i + 3] = 0;
  }
  return { data, width: p.width, height: p.height };
}

/** A looping clip of someone, from the finished picture it starts with. */
export async function makeClipArt(kind: ClipKind, opts: {
  picture: Blob; pick?: LivingAvatarModel | null; signal?: AbortSignal; onStatus?: (s: LivingAvatarStatus) => void;
}): Promise<MadeArt> {
  const pick = opts.pick ?? clipModelFor(kind);
  if (!pick) throw new AIError('Clips need an OpenRouter or Venice key. Add one in Settings.');
  const { want, prompt, read } = CLIPS[kind];
  const shape = await clipShape(pick, want, opts.signal);
  const sent = await firstFrame(kind, opts.picture, frameSize(shape, want));
  const frame = sent.canvas.toDataURL('image/jpeg', 0.95);
  const made = await makeClip({ pick, prompt: prompt(sent.backing.name), frame, shape, signal: opts.signal, onStatus: opts.onStatus })
    .catch((e: unknown) => { throw e instanceof AIError && isPictureDeclined(e) ? pictureFailure(e, pick.model, 'video') : e; });
  return { blob: made.blob, model: made.model, cost: made.cost ?? 0, ...await read(made.blob, sent) };
}

// ---------- prices ----------

/**
 * What each kind of picture will cost: what earlier ones from the same model really cost, else the
 * price its maker publishes. Null for a kind when neither is known.
 */
export async function artPrices(world: World, kept: readonly SceneArt[]): Promise<ArtPrices> {
  const picture = configuredImageModel(world);
  const priceOf = async (kind: SceneArtKind): Promise<number | null> => {
    const clipModel = isClip(kind) ? clipModelFor(kind) : null;
    const model = isClip(kind) ? clipModel : picture;
    if (!model) return null;
    const paid = pastPrice(kept, kind, model.model);
    if (paid !== null) return paid;
    if (isClip(kind)) return clipModel ? quoteClip(clipModel, CLIPS[kind].want) : null;
    const { shape, extras, refs } = ASK[kind];
    return quotePicture(model, shape, extras, refs);
  };
  const kinds = [...Object.keys(ASK), ...Object.keys(CLIPS)] as SceneArtKind[];
  const prices = await Promise.all(kinds.map(priceOf));
  return Object.fromEntries(kinds.map((k, i) => [k, prices[i]])) as ArtPrices;
}
