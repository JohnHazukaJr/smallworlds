import {
  BufferAttribute, BufferGeometry, Camera, ClampToEdgeWrapping, CustomBlending, DoubleSide, DstColorFactor, LinearFilter,
  LinearMipmapLinearFilter, LinearSRGBColorSpace, Matrix4, Mesh, NoBlending, NoColorSpace, NormalBlending, Scene, ShaderMaterial,
  SrcColorFactor, Texture, Vector2, Vector3, Vector4, VideoTexture, WebGLRenderer, type IUniform
} from 'three';
import type { Laid } from './artRows';
import { cornersOf, headMarks, type Feet, type HeadMarks, type Pixels } from './cutout';
import {
  clamp, clampView, cornerAt, DEFAULT_EYES, DEFAULT_FLOOR, depthAt, figureHeight, nearness, PACE, PAN, rowAt, safeFloor,
  slideAt, viewOf, viewSize, walkSeconds, type Floor, type Spot, type View
} from './floor';
import { lightMapOf, mixShade, shadeAt, type LightMap, type Shade } from './light';
import {
  bustFragment, clipFragment, figureFragment, figureVertex, finishFragment, frontFragment, placeFragment, placeVertex,
  screenVertex, shadowFragment, shadowVertex, weatherFragment
} from './shaders';
import { PLAIN_DAY, skyLook, type Rgb, type SkyLook } from './sky';
import type { Tones } from './tones';
import { blurAt, clampShot, faceShot, Glide, headFills, headFor, STANDING_BACK, stepped, unstepped, wallScale, type Head, type Shot } from './stepUp';

/**
 * Draws a Play scene: the place, the people standing in it, and the weather. It knows nothing
 * about the story. The view tells it who is where, and asks where they are on screen.
 */

/** A see-through picture, trimmed to the person. */
export interface StandingPicture {
  url: string;
  feet: Feet;
}

/** A looping clip of them walking to the right on the spot, in front of a flat colour. */
export interface WalkingClip {
  url: string;
  backing: Rgb;
  tones?: Tones;
  /** Where they are in the frame, as shares of it: the middle of their feet, their head, their soles. */
  body: { x: number; top: number; bottom: number };
  /** How fast they walk in it, in body heights a second. The clip is sped up or slowed to match the scene. */
  pace?: number;
}

/** A looping clip of them in front of a flat colour, laid over the picture it was made from. */
export interface LaidClip {
  url: string;
  backing: Rgb;
  /** What brings its colours back to those of the picture. */
  tones?: Tones;
  /** Where that picture lies in the clip's frame. */
  laid: Laid;
  /** It doesn't end as it begins. */
  open?: boolean;
}

export interface PlayFigure {
  id: string;
  metres: number;
  spot: Spot;
  /** Which way they look: 1 is right, as pictured. */
  facing: 1 | -1;
  standing?: StandingPicture | null;
  /** Them standing there at ease, over that picture. */
  idle?: LaidClip;
  /** Them from the waist up, looking straight at us, and the clips of them doing that. */
  face?: { url: string; listen?: LaidClip; talk?: LaidClip } | null;
  /** All there is to go by without a standing picture: their head and shoulders. */
  portrait?: string | null;
  walking?: WalkingClip | null;
  /** They come in from this side as the scene opens, rather than being there already. */
  enters?: 1 | -1;
}

export interface PlacePictures {
  day: string;
  night?: string | null;
  /** What stands closest to us, see-through around it. */
  front?: string | null;
  floor?: Partial<Floor> | null;
}

/** How much of the screen something lies over, at the top and the bottom, as shares of it. */
export interface Cover {
  top: number;
  bottom: number;
}

/** Where someone is on the screen, in CSS pixels from the canvas's top left. */
export interface OnScreen {
  x: number;
  top: number;
  bottom: number;
  width: number;
  /** False while they fade from one spot to another. */
  shown: boolean;
}

type Uniforms = Record<string, IUniform>;

/** A clip that plays without a sound, over and over. */
interface Film {
  video: HTMLVideoElement;
  map: VideoTexture;
  state: 'loading' | 'ready' | 'broken';
}

/** One that is laid over a picture. */
interface Overlay extends Film {
  /** How far it has come up, 0 to 1. */
  shown: number;
  /** There is a picture of it to draw. */
  begun: boolean;
  /** It doesn't end as it begins, so it fades where it starts over. */
  open: boolean;
}

/** What a clip can be laid over a picture as: what they do all the time, or while they talk. */
type Lay = 'uRest' | 'uTalk';

interface Person {
  figure: PlayFigure;
  at: Spot;
  /** Drawn from the standing picture, or the portrait when there is none. */
  still: Mesh<BufferGeometry, ShaderMaterial> | null;
  /** Where their head is in it. */
  marks: HeadMarks | null;
  /** Them looking at us. It comes up over the standing picture, head over head. */
  face: { mesh: Mesh<BufferGeometry, ShaderMaterial>; marks: HeadMarks; aspect: number; pixels: number; mirrored: boolean } | null;
  /** 0 as they stand there, 1 while we look them in the face. */
  near: number;
  /** 0 while they are out of the way of someone's face, 1 when they are to be seen. */
  there: number;
  /** How far their head is beside their feet, in their own heights. */
  askew: number;
  /** Them walking. */
  clip: (Film & { mesh: Mesh<BufferGeometry, ShaderMaterial> }) | null;
  /** Them standing at ease. Only loaded once they are in view. */
  idle: Overlay | null;
  /** Their face, listening and talking. Only loaded for whoever we look at. */
  alive: { listen: Overlay | null; talk: Overlay | null } | null;
  shadow: Mesh<BufferGeometry, ShaderMaterial>;
  /** Width over height of the standing picture. */
  aspect: number;
  /** The standing picture's height in pixels. */
  pixels: number;
  bust: boolean;
  facing: 1 | -1;
  /** On their way to looking the other way. */
  turn: { to: 1 | -1; at: number } | null;
  fade: number;
  fadeTo: number;
  /** 0 standing, 1 walking. */
  stride: number;
  phase: number;
  shade: Shade | null;
  path: { from: Spot; to: Spot; at: number; seconds: number; steps: boolean; done: () => void } | null;
  leaving: boolean;
  /** Waiting at the side for their clip, to walk in with. */
  entering: boolean;
  loading: symbol | null;
}

const FADE_SECONDS = 0.28;
const TURN_SECONDS = 0.24;
/** The share of setting off in which the standing picture fades, after the walking one has come up over it. */
const SWAP = 0.4;
/** Nobody walks closer to the picture's side edges than this. */
export const SIDE = 0.08;
/** This far past an edge someone is out of sight, in picture heights. */
const OUT = 0.3;
/**
 * Nothing but breathing is going on: about this many milliseconds between pictures. A clip up close
 * brings its own pace: each of its pictures is drawn as it comes in, and there is no need for more.
 * Several clips at once each have their own, so they are never drawn more often than this.
 */
const IDLE_GAP = 38;
const CLIP_GAP = 90;
const FILM_GAP = 28;
/** Shoes sit this far into their shadow, as a share of their height. */
const SINK = 0.006;
/** How long someone takes to look at us, or away again, and to get out of the way or back. */
const MEET_SECONDS = 0.35;
const ASIDE_SECONDS = 0.2;
/** Up close, whoever would be nearer than this is out of the way. */
const IN_THE_WAY = 0.68;
/** They look at us once their head takes up this much of the screen's height: from here, to here. */
const LOOKS_UP = { from: 0.13, to: 0.24 };
/** The picture of them looking at us runs out softly over this share of it, at the waist. */
const WAIST = 0.08;
/** Up close our eyes get used to the dark: how much more of a face there is to see at night. */
const USED_TO_DARK = 0.25;
/** Nobody stands still as a post: up close we sway this far to the side, and look past them by this much of a glance. */
const SWAYS = 0.0035;
const GLANCES = 0.12;
/** How long a clip of a face takes to come up over the picture, and the talking one over the listening one. */
const STIR_SECONDS = 0.3;
const SPEAK_SECONDS = 0.18;
/** One that doesn't end as it begins is only the picture for a moment, this long before and after it starts over. */
const OVER_SECONDS = 0.22;
/** Whoever we looked at last may be next again, so this many people's faces stay ready to move. */
const ALIVE_AT_ONCE = 2;
/** This many people in view stand at ease at once. Any more are a picture that sways a little. */
const IDLE_AT_ONCE = 4;
/** Whether this browser says when a video has its next picture. */
const SAYS_WHEN = typeof HTMLVideoElement !== 'undefined' && 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
/** Where a head and its eyes are in a portrait that stands in for someone. */
const BUST: Head = { size: 0.228, eyes: 0.8 };
/** How far out of focus the place is: not at all, behind two people talking, and behind a face. */
const SOFT = { none: 0, talk: 1.7, face: 3 };

async function loadPicture(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

function textureOf(img: HTMLImageElement, seeThrough: boolean): Texture {
  const t = new Texture(img);
  t.colorSpace = NoColorSpace;
  t.flipY = false;
  t.premultiplyAlpha = seeThrough;
  t.wrapS = ClampToEdgeWrapping;
  t.wrapT = ClampToEdgeWrapping;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** A small copy of a picture, to read. */
function smallCopy(img: HTMLImageElement): Pixels | null {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = Math.max(1, Math.round((160 * img.naturalHeight) / img.naturalWidth));
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  return g.getImageData(0, 0, canvas.width, canvas.height);
}

function readLight(img: HTMLImageElement): LightMap {
  const small = smallCopy(img);
  return small
    ? lightMapOf(small)
    : { width: 1, height: 1, cells: new Float32Array([0.2, 0.2, 0.2]), mean: [0.2, 0.2, 0.2], black: [0, 0, 0], vivid: 0.35 };
}

/** Tones as the drawing programs take them. */
const tonesFor = (t: Tones | undefined): Matrix4 => (
  t ? new Matrix4().set(t[0], t[1], t[2], t[3], t[4], t[5], t[6], t[7], t[8], t[9], t[10], t[11], 0, 0, 0, 1) : new Matrix4()
);

/** A square from (0,0) top left to (1,1) bottom right, in strips so a figure can bend. */
function square(strips: number): BufferGeometry {
  const points: number[] = [];
  const faces: number[] = [];
  for (let r = 0; r <= strips; r++) points.push(0, r / strips, 0, 1, r / strips, 0);
  for (let r = 0; r < strips; r++) faces.push(r * 2, r * 2 + 2, r * 2 + 1, r * 2 + 1, r * 2 + 2, r * 2 + 3);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(points), 3));
  g.setIndex(faces);
  return g;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpRgb = (a: Rgb, b: Rgb, t: number): Rgb => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
/** How much of the way to go in `dt` seconds, whatever the frame rate. */
const ease = (dt: number, speed: number) => 1 - Math.exp(-dt * speed);
/** 0 up to `from`, 1 from `to` on, and smooth between. */
const smooth = (n: number, from: number, to: number) => {
  const t = clamp((n - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Why there is no scene: it could not start, the browser took the drawing back, or the place's picture can't be read. */
export type LostWhy = 'start' | 'context' | 'picture';

export class PlayScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new Camera();
  private readonly flat = square(1);
  private readonly bendy = square(12);
  private readonly blank: Texture;
  private readonly people = new Map<string, Person>();
  private readonly shared: Uniforms;
  /** What stands closest to us, in the left and right bottom corners. */
  private readonly fronts: ReadonlyArray<{ side: 1 | -1; mesh: Mesh<BufferGeometry, ShaderMaterial>; size: { w: number; h: number } | null }>;
  private readonly weather: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly finish: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly ground: Mesh<BufferGeometry, ShaderMaterial>;

  private floor: Floor = DEFAULT_FLOOR;
  private width = 21 / 9;
  private eyes = DEFAULT_EYES;
  private dayLight: LightMap | null = null;
  private nightLight: LightMap | null = null;
  private placeToken: symbol | null = null;
  private placePixels = 1000;

  private shot: Shot = { view: { x: 21 / 18, y: 0.5, zoom: 1 }, step: STANDING_BACK };
  /** What the shot is made up of, each on its way. `aside` is how far the step still leads past whoever we look at. */
  private readonly glide = {
    x: new Glide(21 / 18), y: new Glide(0.5), zoom: new Glide(1), by: new Glide(0), rise: new Glide(0), aside: new Glide(0)
  };
  private watching: { ids: string[]; close: boolean; above: number } = { ids: [], close: false, above: 0 };
  /** Whom we look in the face. */
  private meeting: { id: string; cover: Cover } | null = null;
  /** Whom we looked at last: a step back is away from them. */
  private met: string | null = null;
  /** What lay over the screen's lower part when we last looked at someone, as a share of it. */
  private overFeet = 0;
  /** Whose eyes these are. Up close, their own figure is out of the way. */
  private mine: string | null = null;
  /** Who is saying something, so their mouth moves. */
  private talking: string | null = null;
  /** Whose faces can move, the latest first. */
  private stirred: string[] = [];
  /** A clip up close has a new picture to draw. */
  private fresh = false;
  /** One is playing. */
  private filming = false;
  private nudge = 0;
  private lean = 0;
  private leanTo = 0;
  private sky: SkyLook = skyLook(PLAIN_DAY, { indoors: false, hasNight: false });
  private skyTo: SkyLook = this.sky;
  private soft = 0;
  private frontShown = 1;

  private css = { w: 1, h: 1 };
  private sized = false;
  private quality = 1;
  private slowFrames = 0;
  private raf = 0;
  private last = 0;
  private clock = 0;
  private dirty = true;
  private paused = false;
  private closed = false;
  /** People have been put here, so whoever comes next arrives. */
  private peopled = false;

  /** What was wrong with the last place picture that could not be read. */
  unread: unknown = null;

  /** Runs after each picture is drawn, to keep labels over people. */
  onDraw: (() => void) | null = null;

  /** Null when this browser can't draw it; `onLost` has then heard why. */
  static create(canvas: HTMLCanvasElement, opts: { still: boolean; onLost: (why: LostWhy, error?: unknown) => void }): PlayScene | null {
    try {
      return new PlayScene(canvas, opts.still, opts.onLost);
    } catch (e) {
      opts.onLost('start', e);
      return null;
    }
  }

  private constructor(private readonly canvas: HTMLCanvasElement, private still: boolean, private readonly onLost: (why: LostWhy) => void) {
    this.renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = LinearSRGBColorSpace;
    this.renderer.sortObjects = true;
    this.renderer.setClearColor(0x000000, 1);
    canvas.addEventListener('webglcontextlost', this.lost);
    document.addEventListener('visibilitychange', this.wake);

    const dot = document.createElement('canvas');
    dot.width = 1;
    dot.height = 1;
    this.blank = new Texture(dot);
    this.blank.needsUpdate = true;

    this.shared = {
      uView: { value: new Vector4(1, 0.5, 2, 1) },
      uTime: { value: 0 },
      uGrade: { value: new Vector3(1, 1, 1) },
      uSaturation: { value: 1 },
      uFog: { value: new Vector4(0.8, 0.8, 0.8, 0) },
      uDay: { value: this.blank },
      uNight: { value: this.blank },
      uNightMix: { value: 0 },
      uWidth: { value: this.width },
      uPan: { value: 0 },
      uFrom: { value: this.floor.from },
      uHorizon: { value: this.floor.horizon },
      uStep: { value: new Vector3() },
      uPlaceSize: { value: new Vector2(1, 1) },
      uAspect: { value: 1 }
    };
    this.ground = this.add(this.flat, placeVertex, placeFragment, { uSoft: { value: 0 }, uSharpLod: { value: 0 } }, 0);
    this.ground.material.blending = NoBlending;
    this.fronts = ([-1, 1] as const).map((side) => {
      const mesh = this.add(this.flat, figureVertex, frontFragment, {
        uRect: { value: new Vector4() }, uSway: { value: new Vector2() }, uFlip: { value: 0 }, uMargin: { value: 0 }, uMap: { value: this.blank },
        uLod: { value: 0 }, uMapSize: { value: new Vector2(1, 1) }, uHalf: { value: side < 0 ? 0 : 0.5 },
        uGain: { value: new Vector3(1, 1, 1) }, uBlack: { value: new Vector3() }, uFade: { value: 0 }
      }, 900);
      mesh.visible = false;
      return { side, mesh, size: null };
    });
    this.weather = this.add(this.flat, screenVertex, weatherFragment, {
      uRain: { value: 0 }, uSnow: { value: 0 }, uGlow: { value: new Vector3(0.8, 0.85, 0.9) }
    }, 950);
    this.weather.visible = false;
    this.finish = this.add(this.flat, screenVertex, finishFragment, { uGrainSeed: { value: 0 }, uGrain: { value: 0.011 } }, 1000);
    // Twice the product: mid grey leaves the picture alone, darker and lighter move it.
    this.finish.material.blending = CustomBlending;
    this.finish.material.blendSrc = DstColorFactor;
    this.finish.material.blendDst = SrcColorFactor;
  }

  private add(geometry: BufferGeometry, vertexShader: string, fragmentShader: string, uniforms: Uniforms, order: number) {
    const material = new ShaderMaterial({
      vertexShader, fragmentShader, uniforms: { ...this.shared, ...uniforms },
      transparent: true, premultipliedAlpha: true, blending: NormalBlending, depthTest: false, depthWrite: false, side: DoubleSide
    });
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    this.scene.add(mesh);
    return mesh;
  }

  // ---------- what the view asks for ----------

  /** Show a place. Resolves once it can be drawn; false when its picture could not be read. */
  async setPlace(p: PlacePictures): Promise<boolean> {
    const token = Symbol('place');
    this.placeToken = token;
    const [day, night, front] = await Promise.all([
      loadPicture(p.day).catch((e: unknown) => {
        this.unread = e;
        return null;
      }),
      p.night ? loadPicture(p.night).catch(() => null) : null,
      p.front ? loadPicture(p.front).catch(() => null) : null
    ]);
    if (this.closed || this.placeToken !== token) return false;
    if (!day) return false;
    this.dropPlace();
    const u = this.shared;
    u.uDay.value = textureOf(day, false);
    u.uNight.value = night ? textureOf(night, false) : this.blank;
    u.uPlaceSize.value.set(day.naturalWidth, day.naturalHeight);
    this.placePixels = day.naturalHeight;
    this.width = day.naturalWidth / day.naturalHeight;
    this.setFloor(p.floor);
    this.dayLight = readLight(day);
    this.nightLight = night ? readLight(night) : null;
    const small = front ? smallCopy(front) : null;
    if (front && small) {
      const map = textureOf(front, true);
      const corners = cornersOf(small);
      for (const f of this.fronts) {
        const m = f.mesh.material.uniforms;
        m.uMap.value = map;
        m.uMapSize.value.set(front.naturalWidth, front.naturalHeight);
        f.size = f.side < 0 ? corners.left : corners.right;
      }
    }
    for (const person of this.people.values()) person.shade = null;
    this.jump();
    this.invalidate();
    return true;
  }

  get hasNight(): boolean {
    return !!this.nightLight;
  }

  get pictureWidth(): number {
    return this.width;
  }

  setFloor(floor: Partial<Floor> | null | undefined) {
    this.floor = safeFloor(floor);
    this.shared.uFrom.value = this.floor.from;
    this.shared.uHorizon.value = this.floor.horizon;
    this.invalidate();
  }

  /** The player's eye level, in metres. */
  setEyes(metres: number) {
    this.eyes = metres;
    this.invalidate();
  }

  setSky(look: SkyLook) {
    this.skyTo = look;
    if (this.still) this.sky = look;
    this.invalidate();
  }

  setStill(still: boolean) {
    this.still = still;
    this.invalidate();
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    if (paused) this.rest();
    this.wake();
  }

  /** Whose mouth moves while we look at them: whoever is saying something. */
  setTalking(id: string | null) {
    if (this.talking === id) return;
    this.talking = id;
    if (!this.still) this.invalidate();
  }

  /**
   * Who is here. The first people are simply there. Whoever comes later walks in from the side and
   * whoever goes walks out, when there is a clip of it; without one they fade. Someone already here
   * keeps their spot: moving them is `walk`.
   */
  setPeople(figures: PlayFigure[]) {
    const now = new Set(figures.map((f) => f.id));
    for (const [id, person] of [...this.people]) if (!now.has(id) && !person.leaving) this.sendOff(id, person);
    for (const figure of figures) {
      const had = this.people.get(figure.id);
      if (!had) {
        const person = this.newPerson(figure);
        if ((this.peopled || figure.enters) && figure.standing && figure.walking && !this.still) {
          person.entering = true;
          person.fadeTo = 0;
          person.at = { x: figure.enters ? this.past(figure.enters) : this.nearerSide(figure.spot.x), depth: figure.spot.depth };
        }
        this.people.set(figure.id, person);
        void this.dress(figure.id);
        continue;
      }
      const before = had.figure;
      had.figure = figure;
      if (had.leaving) {
        had.leaving = false;
        had.fadeTo = 1;
        void this.walk(figure.id, figure.spot).then(() => this.face(figure.id, figure.facing));
      }
      if (
        before.standing?.url !== figure.standing?.url || before.portrait !== figure.portrait
        || before.walking?.url !== figure.walking?.url || before.face?.url !== figure.face?.url
      ) void this.dress(figure.id);
      // The next look at them loads the new ones. The picture underneath stays up meanwhile.
      else {
        if (before.face?.listen?.url !== figure.face?.listen?.url || before.face?.talk?.url !== figure.face?.talk?.url) this.calm(had);
        if (before.idle?.url !== figure.idle?.url) this.dropIdle(had);
      }
    }
    if (figures.length > 0) this.peopled = true;
    this.invalidate();
  }

  /** Everyone gone at once, for another place. */
  clear() {
    for (const id of [...this.people.keys()]) this.remove(id);
    this.peopled = false;
    this.invalidate();
  }

  private nearerSide(x: number): number {
    return x < this.width / 2 ? SIDE : this.width - SIDE;
  }

  private past(side: 1 | -1): number {
    return side < 0 ? -OUT : this.width + OUT;
  }

  /** Walk off one side, out of the picture. They are still here until someone says otherwise. */
  walkOff(id: string, side: 1 | -1): Promise<void> {
    const at = this.spotOf(id);
    return at ? this.walk(id, { x: this.past(side), depth: at.depth }, true) : Promise.resolve();
  }

  private sendOff(id: string, person: Person) {
    person.leaving = true;
    if (this.still) return this.remove(id);
    if (person.clip?.state !== 'ready' || person.entering) {
      person.fadeTo = 0;
      return;
    }
    void this.walk(id, { x: this.nearerSide(person.at.x), depth: person.at.depth }).then(() => {
      if (person.leaving) person.fadeTo = 0;
      this.invalidate();
    });
  }

  /** Their clip is in, or won't come: in they walk, or there they are. */
  private letIn(person: Person) {
    if (!person.entering) return;
    const { id, spot, facing } = person.figure;
    person.entering = false;
    person.fadeTo = person.leaving ? 0 : 1;
    if (person.clip?.state === 'ready') void this.walk(id, spot).then(() => this.face(id, facing));
    else person.at = { ...spot };
    this.invalidate();
  }

  /** How tall someone looks where they stand, as a share of the picture's height. */
  tallOf(id: string): number {
    const person = this.people.get(id);
    return person ? this.standing(person).tall : 0;
  }

  /**
   * Keep these people in view; `close` leans in, for talking, with `above` of the screen's height
   * free over their heads. None shows the whole place.
   */
  watch(ids: string[], close = false, above = 0) {
    this.watching = { ids, close, above };
    this.meeting = null;
    this.nudge = 0;
    this.invalidate();
  }

  /**
   * Step up to someone, to look them in the face, until someone is watched again. `mine` is whose
   * eyes these are. Someone there is no picture of can't be looked at.
   */
  meet(id: string, cover: Cover, mine: string | null = null) {
    this.meeting = { id, cover };
    this.overFeet = cover.bottom;
    this.mine = mine;
    this.nudge = 0;
    if (this.met !== id) {
      const from = this.shot.step;
      this.met = id;
      const person = this.people.get(id);
      if (person) person.askew = this.askewOf(person);
      // Already up close to someone else, the view turns from them to this one.
      this.glide.aside.jump(person && from.by > 0.01 ? from.x - this.headAt(person) : 0);
    }
    this.invalidate();
  }

  /** Look around by hand: this many CSS pixels to the side. Lasts until someone is watched again. */
  drag(px: number) {
    if (this.meeting) return;
    const { w } = viewSize(this.shot.view.zoom, this.aspect, this.width);
    this.nudge -= (px / this.css.w) * w;
    this.invalidate();
  }

  /** A slight look to one side, -1 to 1, as the pointer moves. The layers slide apart. */
  glance(side: number) {
    if (this.still) return;
    this.leanTo = clamp(side, -1, 1) * 0.035;
    this.invalidate();
  }

  /** Have someone look left or right. Someone on the move looks where they are going. */
  face(id: string, facing: 1 | -1) {
    const person = this.people.get(id);
    if (!person || person.path) return;
    if ((person.turn?.to ?? person.facing) === facing) return;
    if (this.still) person.facing = facing;
    else person.turn = { to: facing, at: 0 };
    this.invalidate();
  }

  /** Whether someone walks from spot to spot, or can only fade. */
  walks(id: string): boolean {
    return this.people.get(id)?.clip?.state === 'ready' && !this.still;
  }

  /** Whether someone is on their way somewhere. */
  isMoving(id: string): boolean {
    return !!this.people.get(id)?.path;
  }

  spotOf(id: string): Spot | null {
    return this.people.get(id)?.at ?? null;
  }

  /** Move someone. They walk when there is a clip of it, and fade across when there isn't. */
  walk(id: string, to: Spot, out = false): Promise<void> {
    const person = this.people.get(id);
    if (!person) return Promise.resolve();
    person.path?.done();
    const goal = { x: out ? to.x : clamp(to.x, SIDE, this.width - SIDE), depth: clamp(to.depth, 0, 1) };
    if (Math.abs(goal.x - person.at.x) + Math.abs(goal.depth - person.at.depth) < 0.01) return Promise.resolve();
    if (Math.abs(goal.x - person.at.x) > 0.02) {
      person.facing = goal.x > person.at.x ? 1 : -1;
      person.turn = null;
    }
    if (this.still) {
      person.at = goal;
      this.invalidate();
      return Promise.resolve();
    }
    const steps = person.clip?.state === 'ready';
    const tall = figureHeight(rowAt((person.at.depth + goal.depth) / 2, this.floor), this.floor, person.figure.metres, this.eyes);
    if (steps && person.clip) {
      // Feet that move at another speed than the ground look like skating.
      person.clip.video.playbackRate = clamp(PACE / (person.figure.walking?.pace ?? PACE), 0.6, 2.4);
      void person.clip.video.play().catch(() => undefined);
    }
    return new Promise((resolve) => {
      const path = {
        from: { ...person.at }, to: goal, at: 0, steps,
        seconds: steps ? walkSeconds(person.at, goal, tall) : FADE_SECONDS * 2.4,
        done: () => {
          if (person.path === path) person.path = null;
          resolve();
        }
      };
      person.path = path;
      this.invalidate();
    });
  }

  /** Stop someone where they are. */
  stop(id: string) {
    const person = this.people.get(id);
    if (!person?.path) return;
    // Without a clip they are between two spots: let them arrive.
    if (person.path.steps) person.path.done();
    this.invalidate();
  }

  /** Where someone is on screen now, or once the view and their walk have come to rest. */
  screenOf(id: string, settled = false): OnScreen | null {
    const person = this.people.get(id);
    if (!person) return null;
    const shot = settled ? this.targetShot() : this.shot;
    const { row, tall, x, away } = this.standing(person, settled && person.path ? person.path.to : person.at, shot);
    const at = this.toScreen(x, row, shot.view);
    const top = this.toScreen(x, row - tall * (person.bust ? 1.02 : 1), shot.view);
    const { w } = viewSize(shot.view.zoom, this.aspect, this.width);
    // Up close they go by their shoulders alone, and there is always some room beside them.
    const wide = person === this.faced ? Math.min((tall * 0.27) / w, 0.7) : (tall * 0.4) / w;
    return {
      x: at.x, top: top.y, bottom: at.y, width: wide * this.css.w,
      shown: person.fade > 0.5 && !person.leaving && !this.inTheWay(person, away)
    };
  }

  /** Where a spot on the ground is on screen. */
  screenAt(spot: Spot): { x: number; y: number } {
    const { view, step } = this.shot;
    const row = rowAt(spot.depth, this.floor);
    const at = stepped({ x: spot.x + slideAt(row, view.x, this.width, this.floor), row }, step, this.floor);
    return this.toScreen(at.x, at.row, view);
  }

  /** The spot on the ground under a point on screen, or null when it isn't ground. */
  groundAt(cssX: number, cssY: number): Spot | null {
    const { view, step } = this.shot;
    const { w, h } = viewSize(view.zoom, this.aspect, this.width);
    const at = unstepped({ x: view.x + (cssX / this.css.w - 0.5) * w, row: view.y + (cssY / this.css.h - 0.5) * h }, step, this.floor);
    if (at.row < this.floor.from - 0.02) return null;
    const depth = depthAt(at.row, this.floor);
    return { x: clamp(at.x - slideAt(rowAt(depth, this.floor), view.x, this.width, this.floor), SIDE, this.width - SIDE), depth };
  }

  /** Whoever is drawn under a point on screen, nearest first. */
  personAt(cssX: number, cssY: number): string | null {
    let best: string | null = null;
    let nearest = -1;
    for (const [id, person] of this.people) {
      const on = this.screenOf(id);
      if (!on || person.leaving) continue;
      if (Math.abs(cssX - on.x) > on.width * 0.5 || cssY < on.top || cssY > on.bottom) continue;
      const row = rowAt(person.at.depth, this.floor);
      if (row > nearest) {
        nearest = row;
        best = id;
      }
    }
    return best;
  }

  resize(cssWidth: number, cssHeight: number) {
    if (cssWidth < 2 || cssHeight < 2) return;
    this.css = { w: cssWidth, h: cssHeight };
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * this.quality);
    this.renderer.setSize(cssWidth, cssHeight, false);
    // After the first time it glides to its new framing, as it does for everything else.
    if (this.sized && !this.still) this.aim();
    else this.jump();
    this.sized = true;
    // A canvas is wiped when its size changes, so it is drawn again before the page is shown.
    if (!this.paused && !document.hidden) this.draw();
    this.invalidate();
  }

  /** Jump to where everything is heading and draw it once. */
  settle() {
    for (const [id, person] of [...this.people]) {
      if (person.leaving) {
        this.remove(id);
        continue;
      }
      this.letIn(person);
      if (person.path) {
        person.at = { ...person.path.to };
        person.path.done();
      }
      if (person.turn) person.facing = person.turn.to;
      person.turn = null;
      person.fade = 1;
      person.fadeTo = 1;
      person.stride = 0;
      person.near = person === this.faced ? 1 : 0;
      person.askew = this.askewOf(person);
      person.shade = null;
    }
    this.sky = this.skyTo;
    this.jump();
    for (const person of this.people.values()) person.there = this.inTheWay(person, this.standing(person).away) ? 0 : 1;
    this.soft = this.softTarget();
    this.frontShown = this.frontTarget();
    this.draw();
  }

  /** What there is to see at this moment, as a picture to keep. */
  photo(): Promise<Blob | null> {
    this.draw();
    // Right away: the browser wipes a drawing once it has been shown.
    return new Promise((done) => { this.canvas.toBlob(done, 'image/jpeg', 0.92); });
  }

  /** True once every picture and clip asked for is in, or has failed. */
  get loaded(): boolean {
    return [...this.people.values()].every((p) => (
      p.loading === null && ![p.clip, p.idle, p.alive?.listen, p.alive?.talk].some((film) => film?.state === 'loading')
    ));
  }

  close() {
    this.closed = true;
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener('webglcontextlost', this.lost);
    document.removeEventListener('visibilitychange', this.wake);
    for (const id of [...this.people.keys()]) this.remove(id);
    this.dropPlace();
    for (const mesh of [this.ground, ...this.fronts.map((f) => f.mesh), this.weather, this.finish]) mesh.material.dispose();
    this.flat.dispose();
    this.bendy.dispose();
    this.blank.dispose();
    this.renderer.dispose();
    // Browsers keep only so many of these, so it is given back at once.
    this.renderer.forceContextLoss();
  }

  // ---------- people ----------

  private newPerson(figure: PlayFigure): Person {
    const shadow = this.add(this.flat, shadowVertex, shadowFragment, {
      uRect: { value: new Vector4() }, uQuad: { value: new Vector2(1, 1) }, uFade: { value: 0 }, uLean: { value: 0 }, uStrength: { value: 1 },
      uSoles: { value: [new Vector4(), new Vector4(), new Vector4()] }
    }, 10);
    let seed = 0;
    for (const ch of figure.id) seed = (seed * 31 + ch.charCodeAt(0)) % 997;
    return {
      figure, at: { ...figure.spot }, still: null, marks: null, face: null, near: 0, there: 1, askew: 0, clip: null, idle: null, alive: null, shadow, aspect: 0.4, pixels: 1000,
      bust: false, facing: figure.facing, turn: null, fade: 0, fadeTo: 1, stride: 0, phase: (seed / 997) * Math.PI * 2, shade: null, path: null,
      leaving: false, entering: false, loading: null
    };
  }

  /** Load someone's pictures and swap them in together. */
  private async dress(id: string) {
    const person = this.people.get(id);
    if (!person) return;
    const token = Symbol(id);
    person.loading = token;
    const { standing, portrait, walking, face } = person.figure;
    const full = standing ? await loadPicture(standing.url).catch(() => null) : null;
    const img = full ?? (portrait ? await loadPicture(portrait).catch(() => null) : null);
    const late = () => this.closed || person.loading !== token || this.people.get(id) !== person;
    if (late()) return;
    this.dropIdle(person);
    this.dropMesh(person.still);
    this.dropFace(person);
    person.still = null;
    person.marks = null;
    person.bust = !full;
    if (img) {
      person.aspect = img.naturalWidth / img.naturalHeight;
      person.pixels = img.naturalHeight;
      person.still = this.addFigure(img, full ? figureFragment : bustFragment);
      const small = full && smallCopy(full);
      person.marks = small ? headMarks(small, 0.32) : null;
      person.askew = this.askewOf(person);
    }
    this.dropClip(person);
    if (full && walking) this.addClip(person, walking);
    else this.letIn(person);
    this.invalidate();
    // They are there to see without it, so it comes after.
    const looks = full && face ? await loadPicture(face.url).catch(() => null) : null;
    if (late()) return;
    const close = looks && smallCopy(looks);
    const marks = close ? headMarks(close) : null;
    if (looks && marks && person.marks) {
      person.face = {
        mesh: this.addFigure(looks, figureFragment), marks, aspect: looks.naturalWidth / looks.naturalHeight, pixels: looks.naturalHeight,
        mirrored: person.facing < 0
      };
      person.face.mesh.visible = false;
    }
    person.loading = null;
    this.invalidate();
  }

  private addFigure(img: HTMLImageElement, fragment: string): Mesh<BufferGeometry, ShaderMaterial> {
    return this.add(this.bendy, figureVertex, fragment, {
      ...this.litUniforms(), uMap: { value: textureOf(img, fragment === figureFragment) }, uMapSize: { value: new Vector2(img.naturalWidth, img.naturalHeight) },
      uLod: { value: 0 }, uBlur: { value: 0 }, uSpan: { value: 1 }, uFoot: { value: 0 },
      ...this.overlay('uRest'), ...this.overlay('uTalk')
    }, 20);
  }

  /** Room for a clip to be laid over a picture. */
  private overlay(name: Lay): Uniforms {
    return {
      [name]: { value: this.blank }, [`${name}Laid`]: { value: new Vector4(0, 0, 1, 1) }, [`${name}Backing`]: { value: new Vector3() },
      [`${name}Tones`]: { value: new Matrix4() }, [`${name}Shown`]: { value: 0 }
    };
  }

  private litUniforms(): Uniforms {
    return {
      uRect: { value: new Vector4() }, uSway: { value: new Vector2() }, uFlip: { value: 0 }, uMargin: { value: 0 }, uGain: { value: new Vector3(1, 1, 1) },
      uLean: { value: 0 }, uBlack: { value: new Vector3() }, uFade: { value: 0 }, uHaze: { value: 0 }, uVivid: { value: 1 }
    };
  }

  /** A clip, not playing yet. `heard` runs once its first picture is in, or it turns out not to play. */
  private film(url: string, heard: () => void): Film {
    const video = document.createElement('video');
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.preload = 'auto';
    const map = new VideoTexture(video);
    map.colorSpace = NoColorSpace;
    map.flipY = false;
    const film: Film = { video, map, state: 'loading' };
    const is = (state: Film['state']) => () => {
      if (film.state === 'broken') return;
      film.state = state;
      heard();
      this.invalidate();
    };
    video.addEventListener('loadeddata', is('ready'), { once: true });
    video.addEventListener('error', is('broken'), { once: true });
    video.src = url;
    return film;
  }

  private dropFilm(film: Film | null | undefined) {
    if (!film) return;
    film.state = 'broken';
    film.video.pause();
    film.map.dispose();
    film.video.removeAttribute('src');
    film.video.load();
  }

  private addClip(person: Person, walking: WalkingClip) {
    const film = this.film(walking.url, () => this.letIn(person));
    const mesh = this.add(this.bendy, figureVertex, clipFragment, {
      ...this.litUniforms(), uMap: { value: film.map }, uBacking: { value: new Vector3(...walking.backing) }, uTones: { value: tonesFor(walking.tones) }
    }, 20);
    mesh.visible = false;
    person.clip = Object.assign(film, { mesh });
  }

  private dropMesh(mesh: Mesh<BufferGeometry, ShaderMaterial> | null) {
    if (!mesh) return;
    this.scene.remove(mesh);
    const map = mesh.material.uniforms.uMap?.value as Texture | undefined;
    if (map && map !== this.blank) map.dispose();
    mesh.material.dispose();
  }

  private dropClip(person: Person) {
    if (!person.clip) return;
    const { clip } = person;
    person.clip = null;
    this.dropMesh(clip.mesh);
    this.dropFilm(clip);
  }

  private dropFace(person: Person) {
    this.calm(person);
    this.dropMesh(person.face?.mesh ?? null);
    person.face = null;
  }

  // ---------- pictures that move ----------

  /** Load a clip to lay over someone's picture. */
  private lay(mesh: Mesh<BufferGeometry, ShaderMaterial>, as: Lay, clip: LaidClip): Overlay {
    const m = mesh.material.uniforms;
    const film: Overlay = Object.assign(this.film(clip.url, () => undefined), { shown: 0, begun: false, open: !!clip.open });
    m[as].value = film.map;
    m[`${as}Laid`].value.set(clip.laid.x, clip.laid.y, clip.laid.w, clip.laid.h);
    m[`${as}Backing`].value.set(...clip.backing);
    m[`${as}Tones`].value = tonesFor(clip.tones);
    this.eachPicture(film);
    return film;
  }

  /** Back to the picture alone. */
  private lift(mesh: Mesh<BufferGeometry, ShaderMaterial> | undefined | null, as: Lay, film: Overlay | null) {
    if (mesh) {
      mesh.material.uniforms[as].value = this.blank;
      mesh.material.uniforms[`${as}Shown`].value = 0;
    }
    this.dropFilm(film);
    this.invalidate();
  }

  private dropIdle(person: Person) {
    if (person.idle) this.lift(person.still, 'uRest', person.idle);
    person.idle = null;
  }

  /** Someone who only stands there, at ease or not. Returns whether they are. */
  private idling(person: Person, mayBe: boolean, dt: number): boolean {
    const { still, figure } = person;
    const { x } = this.standing(person);
    const { view } = this.shot;
    const inView = Math.abs(x - view.x) < viewSize(view.zoom, this.aspect, this.width).w / 2 + 0.15;
    const on = mayBe && !!still && !person.bust && !!figure.idle && inView && person.there > 0 && person.stride === 0 && !person.path && !person.leaving;
    if (on && figure.idle) person.idle ??= this.lay(still, 'uRest', figure.idle);
    const { idle } = person;
    if (!idle) return false;
    // It stays up while it is held, so nobody jumps back to how they stood.
    if (idle.state === 'ready' && idle.begun) idle.shown = clamp(idle.shown + dt / STIR_SECONDS, 0, 1);
    this.play(idle, on);
    return on;
  }

  private play(film: Film | null, on: boolean) {
    if (film?.state !== 'ready' || film.video.paused !== on) return;
    if (!on) return film.video.pause();
    // A browser that won't play it leaves the picture as it was.
    film.video.play().catch((e: unknown) => {
      if (e instanceof DOMException && e.name !== 'AbortError') film.state = 'broken';
    });
  }

  /** Load the clips of whoever we look at. The ones of whoever we looked at before the last go. */
  private stir(person: Person) {
    const mesh = person.face?.mesh;
    const { id, face: has } = person.figure;
    if (!mesh || !has || person.alive || this.still || !(has.listen || has.talk)) return;
    person.alive = { listen: has.listen ? this.lay(mesh, 'uRest', has.listen) : null, talk: has.talk ? this.lay(mesh, 'uTalk', has.talk) : null };
    this.stirred = [id, ...this.stirred.filter((other) => other !== id)];
    for (const old of this.stirred.slice(ALIVE_AT_ONCE)) {
      const other = this.people.get(old);
      if (other) this.calm(other);
    }
    this.stirred.length = Math.min(this.stirred.length, ALIVE_AT_ONCE);
  }

  private calm(person: Person) {
    const { alive, face } = person;
    if (!alive) return;
    person.alive = null;
    this.lift(face?.mesh, 'uRest', alive.listen);
    this.lift(face?.mesh, 'uTalk', alive.talk);
  }

  /** Draw each new picture of a clip as it comes in. A browser that can't say when gets our own pace. */
  private eachPicture(film: Overlay) {
    const { video } = film;
    if (!SAYS_WHEN) {
      video.addEventListener('timeupdate', () => { film.begun = true; }, { once: true });
      return;
    }
    const next = () => {
      if (film.state === 'broken') return;
      film.begun = true;
      this.fresh = true;
      video.requestVideoFrameCallback(next);
    };
    video.requestVideoFrameCallback(next);
  }

  /** Bring the clips of a face up and down, and play what can be seen of them. True while one shows. */
  private stirring(person: Person, dt: number): boolean {
    const { alive } = person;
    if (!alive) return false;
    const { listen, talk } = alive;
    const seen = person.near > 0 && !this.still;
    const talks = seen && person === this.faced && this.talking === person.figure.id && talk?.state === 'ready';
    const to = (film: Overlay | null, on: boolean, seconds: number) => {
      if (film) film.shown = seen && film.begun && film.state === 'ready' ? clamp(film.shown + (on ? dt : -dt) / seconds, 0, 1) : 0;
    };
    to(talk, talks, SPEAK_SECONDS);
    to(listen, true, STIR_SECONDS);
    this.play(talk, talks || !!talk?.shown);
    this.play(listen, seen && !(talks && talk?.shown === 1));
    return !!listen?.shown || !!talk?.shown;
  }

  /** How much of a clip is to be seen at this moment. */
  private showing(film: Overlay | null | undefined): number {
    if (!film?.shown) return 0;
    const { currentTime: at, duration } = film.video;
    const turn = film.open && duration > 0 ? clamp(Math.min(at, duration - at) / OVER_SECONDS, 0, 1) : 1;
    return smooth(film.shown * turn, 0, 1);
  }

  /** Whether a clip of someone is on its way up or down. */
  private stirs(person: Person): boolean {
    return [person.idle, person.alive?.listen, person.alive?.talk].some((film) => !!film && film.shown > 0 && film.shown < 1);
  }

  /** Nothing plays while nothing is drawn. */
  private rest() {
    for (const { idle, alive } of this.people.values()) {
      idle?.video.pause();
      alive?.listen?.video.pause();
      alive?.talk?.video.pause();
    }
  }

  private remove(id: string) {
    const person = this.people.get(id);
    if (!person) return;
    person.path?.done();
    this.dropIdle(person);
    this.dropMesh(person.still);
    this.dropFace(person);
    this.dropClip(person);
    this.scene.remove(person.shadow);
    person.shadow.material.dispose();
    this.people.delete(id);
  }

  private dropPlace() {
    for (const holder of [this.shared.uDay, this.shared.uNight, ...this.fronts.map((f) => f.mesh.material.uniforms.uMap)]) {
      if (holder.value !== this.blank) (holder.value as Texture).dispose();
      holder.value = this.blank;
    }
    for (const f of this.fronts) f.size = null;
  }

  // ---------- where things are ----------

  private get aspect(): number {
    return this.css.w / this.css.h;
  }

  private toScreen(x: number, row: number, view: View): { x: number; y: number } {
    const { w, h } = viewSize(view.zoom, this.aspect, this.width);
    return { x: ((x - view.x) / w + 0.5) * this.css.w, y: ((row - view.y) / h + 0.5) * this.css.h };
  }

  /**
   * Someone's feet row, height, and place across the picture as it is drawn, how far away they look,
   * and what the first two are on the place's own floor.
   */
  private standing(person: Person, at = person.at, shot = this.shot): { row: number; tall: number; x: number; away: number; floor: { row: number; tall: number } } {
    const row = rowAt(at.depth, this.floor);
    const tall = figureHeight(row, this.floor, person.figure.metres, this.eyes);
    const now = stepped({ x: at.x + slideAt(row, shot.view.x, this.width, this.floor), row }, shot.step, this.floor);
    return { row: now.row, tall: tall * now.scale, x: now.x, away: now.away, floor: { row, tall } };
  }

  /** Whom we look in the face, once there is a picture to look at. */
  private get faced(): Person | null {
    const person = this.meeting && this.people.get(this.meeting.id);
    return person?.still && !person.leaving && !person.entering ? person : null;
  }

  /** How far someone's head is beside their feet, in their own heights: most people stand a little askew. */
  private askewOf(person: Person): number {
    const { standing } = person.figure;
    if (person.bust || !standing || !person.marks) return 0;
    return (person.marks.x - standing.feet.x) * person.aspect * (person.facing < 0 ? -1 : 1);
  }

  /** Where someone's head is across the picture, before any step. */
  private headAt(person: Person, viewX = this.shot.view.x): number {
    const row = rowAt(person.at.depth, this.floor);
    const tall = figureHeight(row, this.floor, person.figure.metres, this.eyes);
    return person.at.x + slideAt(row, viewX, this.width, this.floor) + person.askew * tall;
  }

  /** Where the picture of them looking at us goes: the same head, at the same size, as in the standing one. */
  private faceRect(person: Person, x: number, row: number, tall: number): { left: number; top: number; wide: number; high: number } | null {
    const { face, marks } = person;
    const heads = this.headsShown(person);
    if (!face || !marks || !heads) return null;
    const high = heads * headFor(person.figure.metres).size * tall;
    const wide = high * face.aspect;
    const feet = person.figure.standing?.feet.x ?? 0.5;
    const middle = x + (marks.x - feet) * person.aspect * tall * (face.mirrored ? -1 : 1);
    return {
      left: middle - (face.mirrored ? 1 - face.marks.x : face.marks.x) * wide,
      top: row - tall * (1 - SINK - marks.top) - face.marks.top * high, wide, high
    };
  }

  /** How many heads down from the crown the picture of them looking at us goes. */
  private headsShown(person: Person): number | undefined {
    const { face, marks } = person;
    if (!face || !marks) return undefined;
    const measured = (marks.shoulders - marks.top) / (face.marks.shoulders - face.marks.top) / headFor(person.figure.metres).size;
    // An outline can be misread. Then it is what was asked for.
    return measured > 2 && measured < 5.5 ? measured : 3.4;
  }

  /**
   * Whether someone is out of the way of the face we look at: right at our eyes, or the figure whose
   * eyes they are.
   */
  private inTheWay(person: Person, away: number): boolean {
    const { id } = person.figure;
    if (id === this.met) return false;
    return id === this.mine ? !!this.faced || away < 1 : away < IN_THE_WAY;
  }

  /** Where the scene is seen from once everything has come to rest. */
  private targetShot(): Shot {
    const person = this.faced;
    if (!person || !this.meeting) return { view: this.targetView(), step: { ...this.shot.step, by: 0, rise: 0 } };
    const { cover } = this.meeting;
    const { metres } = person.figure;
    const { floor } = this.standing(person);
    const head = person.bust ? BUST : headFor(metres);
    const screen = this.renderer.domElement.height * (1 - cover.top - cover.bottom);
    const shows = this.headsShown(person);
    const pixels = person.face && shows ? person.face.pixels / shows : person.pixels * (person.bust ? BUST.size / 0.6 : head.size);
    return faceShot({ x: person.at.x + person.askew * floor.tall, row: floor.row, metres, head }, {
      eyes: this.eyes, floor: this.floor, aspect: this.aspect, width: this.width, cover,
      share: headFills({ cover, shows: shows && shows * (1 - WAIST), pixels, screen })
    });
  }

  /** The shot as far as it has got. The step is always towards whoever we look at, wherever the view is by then. */
  private aim() {
    const { x, y, zoom, by, rise, aside } = this.glide;
    const met = this.met ? this.people.get(this.met) : undefined;
    // Their face stays where it is while what is behind it moves a little, as it does when nobody holds quite still.
    const sway = this.still ? 0 : Math.sin(this.clock * 0.7) * SWAYS + this.lean * GLANCES;
    const row = met ? rowAt(met.at.depth, this.floor) : 1;
    let shot = this.shot;
    for (let i = 0; i < 3; i++) {
      const step = { x: met ? this.headAt(met, shot.view.x) + aside.at + sway : this.shot.step.x, by: Math.max(0, by.at), rise: rise.at };
      const follows = met ? sway * (1 - stepped({ x: 0, row }, step, this.floor).scale) : 0;
      shot = { step, view: clampShot({ step, view: { x: x.at + follows, y: y.at, zoom: zoom.at } }, this.floor, this.aspect, this.width) };
    }
    this.shot = shot;
  }

  /** Be there at once. */
  private jump() {
    this.follow(this.targetShot(), (one, to) => one.jump(to));
  }

  private follow({ view, step }: Shot, go: (one: Glide, to: number) => void) {
    const { x, y, zoom, by, rise, aside } = this.glide;
    go(x, view.x);
    go(y, view.y);
    go(zoom, view.zoom);
    go(by, step.by);
    go(rise, step.rise);
    go(aside, 0);
    this.aim();
  }

  private targetView(): View {
    const who = this.watching.ids.flatMap((id) => {
      const person = this.people.get(id);
      if (!person || person.leaving) return [];
      const row = rowAt(person.at.depth, this.floor);
      return [{ x: person.at.x, row, height: figureHeight(row, this.floor, person.figure.metres, this.eyes) }];
    });
    const view = viewOf(who, this.aspect, this.width, this.watching);
    // A far drag can't build up past the edge, so dragging back answers at once.
    const wanted = clampView({ ...view, x: view.x + this.nudge }, this.aspect, this.width);
    this.nudge = clamp(this.nudge, -this.width, this.width);
    return clampView({ ...wanted, x: wanted.x + this.lean }, this.aspect, this.width);
  }

  private softTarget = () => (this.faced ? SOFT.face : this.watching.close ? SOFT.talk : SOFT.none);
  private frontTarget = () => (this.faced || this.watching.close ? 0 : 1);

  // ---------- the loop ----------

  private lost = (e: Event) => {
    e.preventDefault();
    this.onLost('context');
  };

  private wake = () => {
    if (document.hidden) this.rest();
    this.last = performance.now();
    this.invalidate();
  };

  private invalidate() {
    this.dirty = true;
    if (!this.raf && !this.closed && !this.paused && !document.hidden) this.raf = requestAnimationFrame(this.loop);
  }

  private moving(): boolean {
    const { view, step } = this.targetShot();
    const { x, y, zoom, by, rise, aside } = this.glide;
    const left = Math.abs(view.x - x.at) + Math.abs(view.y - y.at) + Math.abs(view.zoom - zoom.at)
      + Math.abs(step.by - by.at) + Math.abs(step.rise - rise.at) + Math.abs(aside.at);
    if (left > 0.0006) return true;
    if (Math.abs(this.sky.night - this.skyTo.night) + Math.abs(this.sky.exposure - this.skyTo.exposure) > 0.004) return true;
    if ((!this.still && this.sky.rain + this.sky.snow > 0.01) || Math.abs(this.soft - this.softTarget()) > 0.02) return true;
    return [...this.people.values()].some((p) => !!p.path || !!p.turn || p.stride > 0.01 || Math.abs(p.fade - p.fadeTo) > 0.01
      || p.near !== (p === this.faced ? 1 : 0) || (p.there > 0 && p.there < 1) || this.stirs(p));
  }

  private loop = (now: number) => {
    this.raf = 0;
    if (this.closed || this.paused || document.hidden) return;
    const busy = this.dirty || this.moving();
    if (!busy && this.still) return;
    this.raf = requestAnimationFrame(this.loop);
    const gap = now - this.last;
    if (!busy && gap < (this.fresh ? FILM_GAP : this.filming ? CLIP_GAP : IDLE_GAP)) return;
    this.last = now;
    this.keepUp(gap, busy);
    this.dirty = false;
    this.fresh = false;
    this.step(clamp(gap / 1000, 0, 0.1));
    this.draw();
  };

  /** A device that can't keep up gets fewer pixels rather than a slideshow. */
  private keepUp(gap: number, busy: boolean) {
    if (!busy || gap > 400) return;
    this.slowFrames = gap > 30 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 1);
    if (this.slowFrames < 40 || this.quality <= 0.5) return;
    this.slowFrames = 0;
    this.quality = Math.max(0.5, this.quality * 0.8);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * this.quality);
    this.renderer.setSize(this.css.w, this.css.h, false);
  }

  private step(dt: number) {
    this.clock += this.still ? 0 : dt;
    this.filming = false;
    // Up close nobody else is in focus, and a device that can't keep up has enough to do.
    let atEase = this.still || this.faced || this.quality < 1 ? 0 : IDLE_AT_ONCE;
    for (const [id, person] of [...this.people]) {
      const path = person.path;
      if (path) {
        path.at = Math.min(1, path.at + dt / path.seconds);
        if (path.steps) {
          // Set off and stop gently, at a steady pace between.
          const t = path.at < 0.5 ? path.at : 1 - path.at;
          const soft = clamp(t * path.seconds * 3, 0, 1);
          person.stride += (soft - person.stride) * ease(dt, 14);
          person.at = { x: lerp(path.from.x, path.to.x, path.at), depth: lerp(path.from.depth, path.to.depth, path.at) };
        } else {
          person.fade = Math.abs(1 - path.at * 2) ** 0.8;
          if (path.at >= 0.5) person.at = { ...path.to };
        }
        if (path.at >= 1) {
          person.at = { ...path.to };
          path.done();
        }
      } else {
        const change = dt / FADE_SECONDS;
        person.fade = person.fade < person.fadeTo ? Math.min(person.fadeTo, person.fade + change) : Math.max(person.fadeTo, person.fade - change);
        person.stride = Math.max(0, person.stride - dt * 7);
        if (person.clip && person.stride === 0 && !person.clip.video.paused) person.clip.video.pause();
        if (person.leaving && person.fade <= 0) this.remove(id);
      }
      if (person.turn) {
        person.turn.at = Math.min(1, person.turn.at + dt / TURN_SECONDS);
        if (person.turn.at >= 0.5) person.facing = person.turn.to;
        if (person.turn.at >= 1) person.turn = null;
      }
      const met = person === this.faced;
      person.near = this.still ? Number(met) : clamp(person.near + (met ? dt : -dt) / MEET_SECONDS, 0, 1);
      if (met) this.stir(person);
      if (this.stirring(person, dt)) this.filming = SAYS_WHEN;
      if (this.idling(person, atEase > 0, dt)) atEase--;
      const there = !this.inTheWay(person, this.standing(person).away);
      person.there = this.still ? Number(there) : clamp(person.there + (there ? dt : -dt) / ASIDE_SECONDS, 0, 1);
      person.askew += (this.askewOf(person) - person.askew) * (this.still ? 1 : ease(dt, 8));
    }
    const pace = this.nudge !== 0 ? 18 : this.faced || this.glide.by.at > 0.02 ? 5 : 6.5;
    this.follow(this.targetShot(), (one, to) => (this.still ? one.jump(to) : one.go(to, dt, pace)));
    this.lean += (this.leanTo - this.lean) * ease(dt, 4);
    this.soft += (this.softTarget() - this.soft) * (this.still ? 1 : ease(dt, 3));
    this.frontShown += (this.frontTarget() - this.frontShown) * (this.still ? 1 : ease(dt, 5));
    const s = this.still ? 1 : ease(dt, 1.1);
    this.sky = {
      night: lerp(this.sky.night, this.skyTo.night, s),
      tint: lerpRgb(this.sky.tint, this.skyTo.tint, s),
      exposure: lerp(this.sky.exposure, this.skyTo.exposure, s),
      saturation: lerp(this.sky.saturation, this.skyTo.saturation, s),
      fog: lerp(this.sky.fog, this.skyTo.fog, s),
      fogColour: lerpRgb(this.sky.fogColour, this.skyTo.fogColour, s),
      rain: lerp(this.sky.rain, this.skyTo.rain, s),
      snow: lerp(this.sky.snow, this.skyTo.snow, s)
    };
  }

  // ---------- drawing ----------

  /** The light on someone at `x`, `row`, as the time of day has it now. */
  private shadeFor(x: number, row: number, tall: number): Shade | null {
    if (!this.dayLight) return null;
    const day = shadeAt(this.dayLight, x, row, tall, this.width);
    return this.nightLight && this.sky.night > 0.01
      ? mixShade(day, shadeAt(this.nightLight, x, row, tall, this.width), this.sky.night)
      : day;
  }

  private draw() {
    if (this.closed) return;
    const { sky } = this;
    const { view, step } = this.shot;
    const { w, h } = viewSize(view.zoom, this.aspect, this.width);
    const u = this.shared;
    u.uView.value.set(view.x, view.y, w, h);
    u.uTime.value = this.clock;
    u.uGrade.value.set(sky.tint[0] * sky.exposure, sky.tint[1] * sky.exposure, sky.tint[2] * sky.exposure);
    u.uSaturation.value = sky.saturation;
    u.uFog.value.set(...sky.fogColour, sky.fog);
    u.uNightMix.value = this.nightLight ? sky.night : 0;
    u.uWidth.value = this.width;
    u.uPan.value = (view.x - this.width / 2) * PAN;
    u.uStep.value.set(step.x, step.by, step.rise);
    u.uAspect.value = this.aspect;

    // How many screen pixels one picture height covers: pictures are read at the detail that needs.
    const onScreen = this.renderer.domElement.height / h;
    const g = this.ground.material.uniforms;
    g.uSharpLod.value = Math.max(0, Math.log2(this.placePixels / (onScreen * wallScale(step, this.floor))));
    g.uSoft.value = this.soft;

    for (const person of this.people.values()) this.drawPerson(person, onScreen);
    this.drawFront(w, onScreen);

    const weather = sky.rain + sky.snow > 0.01;
    this.weather.visible = weather;
    if (weather) {
      const v = this.weather.material.uniforms;
      v.uRain.value = sky.rain;
      v.uSnow.value = sky.snow;
      const mean = this.shadeFor(this.width / 2, 0.8, 0.6)?.gain ?? [1, 1, 1];
      const lift = (c: number) => clamp(c * sky.exposure * 0.9 + 0.12, 0, 1);
      v.uGlow.value.set(lift(mean[0]), lift(mean[1]), lift(mean[2]));
    }
    this.finish.material.uniforms.uGrainSeed.value = this.still ? 1 : Math.floor(this.clock * 14) % 97;
    this.renderer.render(this.scene, this.camera);
    this.onDraw?.();
  }

  private drawPerson(person: Person, onScreen: number) {
    const { row, tall, x, away, floor } = this.standing(person);
    const fresh = this.shadeFor(person.at.x, floor.row, floor.tall);
    // The light changes smoothly as they move through it.
    person.shade = fresh && person.shade && !this.still ? mixShade(person.shade, fresh, 0.18) : fresh;
    const shade = person.shade;
    const order = 100 + floor.row * 500;
    const flip = person.facing < 0;
    const { step, view } = this.shot;
    const { there } = person;
    const met = step.by > 0.01 && this.met ? this.people.get(this.met) : null;
    const blur = met && met !== person ? this.soft * blurAt(away, this.standing(met).away, step, this.floor) : 0;
    const walking = person.clip && person.figure.walking ? person.stride : 0;
    const { h } = viewSize(view.zoom, this.aspect, this.width);
    /** How far they have turned to us, once we are close enough to see it. */
    const close = person.near * (1 - walking) * smooth((tall * headFor(person.figure.metres).size) / h, LOOKS_UP.from, LOOKS_UP.to);
    if (person.face && close <= 0) person.face.mirrored = flip;
    const turned = this.faceRect(person, x, row, tall);
    // It ends at the waist, so it only comes up when that is below the screen, or behind the words.
    const waist = turned ? (turned.top + turned.high * (1 - WAIST) - view.y) / h - 0.5 + this.overFeet * 0.6 : 0;
    const looks = turned ? close * smooth(waist, -0.06, 0) : 0;
    const haze = 0.5 * (1 - clamp(nearness(row, this.floor), 0, 1));
    const breath = this.still ? 0 : this.clock * 1.35 + person.phase;
    const light = (mesh: Mesh<BufferGeometry, ShaderMaterial>, rect: [number, number, number, number], fade: number, sway: number) => {
      const m = mesh.material.uniforms;
      mesh.visible = fade * there > 0.004;
      mesh.renderOrder = order;
      m.uRect.value.set(...rect);
      m.uSway.value.set(Math.sin(breath * 0.43) * 0.004 * sway, (Math.sin(breath) * 0.5 + 0.5) * 0.0035 * sway);
      m.uFlip.value = flip ? 1 : 0;
      m.uFade.value = fade * there;
      m.uHaze.value = haze;
      if (m.uBlur) {
        m.uBlur.value = blur;
        m.uMargin.value = blur > 0.05 && !person.bust ? 0.04 : 0;
      }
      if (!shade) return;
      m.uGain.value.set(...shade.gain).multiplyScalar(1 + USED_TO_DARK * close * this.sky.night);
      m.uLean.value = shade.lean;
      m.uBlack.value.set(...shade.black);
      m.uVivid.value = shade.vivid;
    };

    // A picture can't turn round, so it thins out for a moment and comes back the other way.
    const seen = person.turn ? person.fade * (0.15 + 0.85 * Math.abs(1 - person.turn.at * 2)) : person.fade;
    // Where each shoe is: from their middle, half its width, and above the ground, in their own heights.
    let soles: Array<[x: number, half: number, up: number]> = [[0, 0.11, 0]];
    if (person.still) {
      const standing = person.figure.standing;
      if (person.bust) {
        const high = tall * 0.6;
        const wide = high * person.aspect;
        light(person.still, [x - wide / 2, row - tall * 1.05, wide, high], seen, 0.6);
        person.still.material.uniforms.uFlip.value = 0;
        person.still.material.uniforms.uLod.value = this.detail(person.pixels / high, onScreen);
      } else if (standing) {
        const wide = tall * person.aspect;
        const { feet } = standing;
        const side = flip ? -1 : 1;
        soles = feet.soles.map((s) => [(s.x - feet.x) * person.aspect * side, (s.w * person.aspect) / 2, s.up]);
        // It only goes once the one over it is all there, or they would be see-through in between.
        const stays = clamp((1 - Math.max(walking, looks)) / SWAP, 0, 1);
        light(person.still, [x - (flip ? 1 - feet.x : feet.x) * wide, row - tall * (1 - SINK), wide, tall], seen * stays, 1);
        const m = person.still.material.uniforms;
        m.uLod.value = this.detail(person.pixels / tall, onScreen);
        // A clip is always sharp, so out of focus there is only the picture. It sways by itself.
        const eases = this.showing(person.idle) * (1 - clamp(blur * 2, 0, 1));
        m.uRestShown.value = eases;
        m.uSway.value.multiplyScalar(1 - eases);
      }
    }
    const { face } = person;
    if (face && turned) {
      const { left, top, wide, high } = turned;
      light(face.mesh, [left, top, wide, high], person.fade * clamp(looks / (1 - SWAP), 0, 1), 1);
      const m = face.mesh.material.uniforms;
      const [listens, talks] = [this.showing(person.alive?.listen), this.showing(person.alive?.talk)];
      m.uRestShown.value = listens;
      m.uTalkShown.value = talks;
      m.uFlip.value = face.mirrored ? 1 : 0;
      // A clip moves by itself, and has to stay over the picture.
      m.uSway.value.multiplyScalar((tall / high) * (1 - Math.max(listens, talks)));
      m.uSpan.value = clamp(high / tall, 0.1, 1);
      m.uFoot.value = WAIST;
      m.uLod.value = Math.max(0, Math.log2(face.pixels / high / onScreen));
      face.mesh.renderOrder = order + 0.05;
    }
    const walk = person.figure.walking;
    if (person.clip && walk) {
      const video = person.clip.video;
      // The whole frame is drawn, sized so that the person in it is as tall as they stand.
      const high = tall / Math.max(0.2, walk.body.bottom - walk.body.top);
      const wide = (high * (video.videoWidth || 9)) / (video.videoHeight || 16);
      const middle = flip ? 1 - walk.body.x : walk.body.x;
      light(person.clip.mesh, [x - middle * wide, row + tall * SINK - walk.body.bottom * high, wide, high], person.fade * clamp(walking / (1 - SWAP), 0, 1), 0);
      // Over the standing picture, never under it.
      person.clip.mesh.renderOrder = order + 0.1;
      if (walking > 0.5) soles = [[0, 0.13, 0]];
    }

    // A quad around their feet, wide enough for the soft part.
    const s = person.shadow.material.uniforms;
    const reach = Math.max(...soles.map(([at, half]) => Math.abs(at) + half)) + 0.16;
    const above = 0.22;
    s.uQuad.value.set(reach * 2, above + 0.09);
    s.uRect.value.set(x - reach * tall, row - above * tall, reach * 2 * tall, (above + 0.09) * tall);
    (s.uSoles.value as Vector4[]).forEach((v, i) => {
      const sole = soles[i];
      if (sole) v.set(reach + sole[0], sole[1], above - sole[2], 1);
      else v.set(0, 0, 0, 0);
    });
    person.shadow.renderOrder = order - 1;
    person.shadow.visible = person.fade * there > 0.004 && !!person.still;
    s.uFade.value = person.fade * there;
    s.uLean.value = shade?.lean ?? 0;
    // With no body to stand on the ground, only a hint of one. Lifted feet touch it only now and then.
    s.uStrength.value = person.bust ? 0.35 : 1 - 0.35 * walking;
  }

  /** The level of detail that matches both the screen and the place's own sharpness. */
  private detail(pixelsPerHeight: number, onScreen: number): number {
    return Math.max(0, Math.log2(pixelsPerHeight / Math.min(onScreen, this.placePixels * 1.2)));
  }

  private drawFront(viewWidth: number, onScreen: number) {
    // It would stand between us and whoever we have stepped up to.
    const shown = this.frontShown * (1 - smooth(this.shot.step.by, 0, 0.6));
    for (const { side, mesh, size } of this.fronts) {
      mesh.visible = !!size && shown > 0.004;
      if (!size || !mesh.visible) continue;
      const m = mesh.material.uniforms;
      const map = m.uMapSize.value as Vector2;
      // Its picture covers the whole place, and each half is drawn from its own corner.
      const natural = (this.width * map.y) / map.x;
      const { scale, edge } = cornerAt(side, { w: size.w * this.width, h: size.h * natural }, { x: this.shot.view.x, w: viewWidth }, this.width);
      const wide = (this.width / 2) * scale;
      const high = natural * scale;
      m.uRect.value.set(side < 0 ? edge : edge - wide, 1.015 - high, wide, high);
      m.uLod.value = this.detail(map.y / high, onScreen) + 1.2;
      m.uFade.value = shown;
      const shade = this.shadeFor(side < 0 ? 0.2 : this.width - 0.2, 0.98, 0.5);
      if (shade) {
        m.uGain.value.set(...shade.gain);
        m.uBlack.value.set(...shade.black);
      }
    }
  }
}
