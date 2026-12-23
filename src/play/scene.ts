import {
  BufferAttribute, BufferGeometry, Camera, ClampToEdgeWrapping, CustomBlending, DoubleSide, DstColorFactor, LinearFilter,
  LinearMipmapLinearFilter, LinearSRGBColorSpace, Mesh, NoBlending, NoColorSpace, NormalBlending, Scene, ShaderMaterial,
  SrcColorFactor, Texture, Vector2, Vector3, Vector4, VideoTexture, WebGLRenderer, type IUniform
} from 'three';
import { cornersOf, type Feet, type Pixels } from './cutout';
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
  /** Where they are in the frame, as shares of it: the middle of their feet, their head, their soles. */
  body: { x: number; top: number; bottom: number };
  /** How fast they walk in it, in body heights a second. The clip is sped up or slowed to match the scene. */
  pace?: number;
}

export interface PlayFigure {
  id: string;
  metres: number;
  spot: Spot;
  /** Which way they look: 1 is right, as pictured. */
  facing: 1 | -1;
  standing?: StandingPicture | null;
  /** All there is to go by without one: their head and shoulders. */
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

interface Person {
  figure: PlayFigure;
  at: Spot;
  /** Drawn from the standing picture, or the portrait when there is none. */
  still: Mesh<BufferGeometry, ShaderMaterial> | null;
  clip: { mesh: Mesh<BufferGeometry, ShaderMaterial>; video: HTMLVideoElement; state: 'loading' | 'ready' | 'broken' } | null;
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
/** Nothing but breathing is going on: about this many milliseconds between pictures. */
const IDLE_GAP = 38;
/** Shoes sit this far into their shadow, as a share of their height. */
const SINK = 0.006;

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

  private view: View = { x: 21 / 18, y: 0.5, zoom: 1 };
  private watching: { ids: string[]; close: boolean; above: number } = { ids: [], close: false, above: 0 };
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
      uPlaceSize: { value: new Vector2(1, 1) },
      uAspect: { value: 1 }
    };
    this.ground = this.add(this.flat, placeVertex, placeFragment, { uSoft: { value: 0 }, uSharpLod: { value: 0 } }, 0);
    this.ground.material.blending = NoBlending;
    this.fronts = ([-1, 1] as const).map((side) => {
      const mesh = this.add(this.flat, figureVertex, frontFragment, {
        uRect: { value: new Vector4() }, uSway: { value: new Vector2() }, uFlip: { value: 0 }, uMap: { value: this.blank },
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
    this.view = this.targetView();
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
    this.wake();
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
      if (before.standing?.url !== figure.standing?.url || before.portrait !== figure.portrait || before.walking?.url !== figure.walking?.url) {
        void this.dress(figure.id);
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
    this.nudge = 0;
    this.invalidate();
  }

  /** Look around by hand: this many CSS pixels to the side. Lasts until someone is watched again. */
  drag(px: number) {
    const { w } = viewSize(this.view.zoom, this.aspect, this.width);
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
    const view = settled ? this.targetView() : this.view;
    const { row, tall, x } = this.standing(person, settled && person.path ? person.path.to : person.at, view);
    const at = this.toScreen(x, row, view);
    const top = this.toScreen(x, row - tall * (person.bust ? 1.02 : 1), view);
    const { w } = viewSize(view.zoom, this.aspect, this.width);
    return { x: at.x, top: top.y, bottom: at.y, width: ((tall * 0.4) / w) * this.css.w, shown: person.fade > 0.5 && !person.leaving };
  }

  /** Where a spot on the ground is on screen. */
  screenAt(spot: Spot): { x: number; y: number } {
    const row = rowAt(spot.depth, this.floor);
    return this.toScreen(spot.x + slideAt(row, this.view.x, this.width, this.floor), row, this.view);
  }

  /** The spot on the ground under a point on screen, or null when it isn't ground. */
  groundAt(cssX: number, cssY: number): Spot | null {
    const { w, h } = viewSize(this.view.zoom, this.aspect, this.width);
    const x = this.view.x + (cssX / this.css.w - 0.5) * w;
    const row = this.view.y + (cssY / this.css.h - 0.5) * h;
    if (row < this.floor.from - 0.02) return null;
    const depth = depthAt(row, this.floor);
    return { x: clamp(x - slideAt(rowAt(depth, this.floor), this.view.x, this.width, this.floor), SIDE, this.width - SIDE), depth };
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
    this.view = this.sized && !this.still ? clampView(this.view, this.aspect, this.width) : this.targetView();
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
      person.shade = null;
    }
    this.sky = this.skyTo;
    this.view = this.targetView();
    this.soft = this.softTarget();
    this.frontShown = this.frontTarget();
    this.draw();
  }

  /** True once every picture and clip asked for is in, or has failed. */
  get loaded(): boolean {
    return [...this.people.values()].every((p) => p.loading === null && p.clip?.state !== 'loading');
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
      figure, at: { ...figure.spot }, still: null, clip: null, shadow, aspect: 0.4, pixels: 1000, bust: false, facing: figure.facing,
      turn: null, fade: 0, fadeTo: 1, stride: 0, phase: (seed / 997) * Math.PI * 2, shade: null, path: null, leaving: false, entering: false, loading: null
    };
  }

  /** Load someone's pictures and swap them in together. */
  private async dress(id: string) {
    const person = this.people.get(id);
    if (!person) return;
    const token = Symbol(id);
    person.loading = token;
    const { standing, portrait, walking } = person.figure;
    const full = standing ? await loadPicture(standing.url).catch(() => null) : null;
    const img = full ?? (portrait ? await loadPicture(portrait).catch(() => null) : null);
    if (this.closed || person.loading !== token || this.people.get(id) !== person) return;
    this.dropMesh(person.still);
    person.still = null;
    person.bust = !full;
    if (img) {
      const map = textureOf(img, !!full);
      person.aspect = img.naturalWidth / img.naturalHeight;
      person.pixels = img.naturalHeight;
      person.still = this.add(this.bendy, figureVertex, full ? figureFragment : bustFragment, {
        ...this.litUniforms(), uMap: { value: map }, uMapSize: { value: new Vector2(img.naturalWidth, img.naturalHeight) }, uLod: { value: 0 }
      }, 20);
    }
    this.dropClip(person);
    if (full && walking) this.addClip(person, walking);
    else this.letIn(person);
    person.loading = null;
    this.invalidate();
  }

  private litUniforms(): Uniforms {
    return {
      uRect: { value: new Vector4() }, uSway: { value: new Vector2() }, uFlip: { value: 0 }, uGain: { value: new Vector3(1, 1, 1) },
      uLean: { value: 0 }, uBlack: { value: new Vector3() }, uFade: { value: 0 }, uHaze: { value: 0 }, uVivid: { value: 1 }
    };
  }

  private addClip(person: Person, walking: WalkingClip) {
    const video = document.createElement('video');
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.preload = 'auto';
    const map = new VideoTexture(video);
    map.colorSpace = NoColorSpace;
    map.flipY = false;
    const mesh = this.add(this.bendy, figureVertex, clipFragment, {
      ...this.litUniforms(), uMap: { value: map },
      uClipSize: { value: new Vector2(1, 1) }, uBacking: { value: new Vector3(...walking.backing) }
    }, 20);
    mesh.visible = false;
    const clip: NonNullable<Person['clip']> = { mesh, video, state: 'loading' };
    video.addEventListener('loadeddata', () => {
      mesh.material.uniforms.uClipSize.value.set(video.videoWidth, video.videoHeight);
      clip.state = 'ready';
      this.letIn(person);
      this.invalidate();
    }, { once: true });
    video.addEventListener('error', () => {
      clip.state = 'broken';
      this.letIn(person);
      this.invalidate();
    }, { once: true });
    video.src = walking.url;
    person.clip = clip;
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
    person.clip.video.pause();
    person.clip.video.removeAttribute('src');
    person.clip.video.load();
    this.dropMesh(person.clip.mesh);
    person.clip = null;
  }

  private remove(id: string) {
    const person = this.people.get(id);
    if (!person) return;
    person.path?.done();
    this.dropMesh(person.still);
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

  /** Someone's feet row, height, and place across the picture as it is drawn. */
  private standing(person: Person, at = person.at, view = this.view): { row: number; tall: number; x: number } {
    const row = rowAt(at.depth, this.floor);
    const tall = figureHeight(row, this.floor, person.figure.metres, this.eyes);
    return { row, tall, x: at.x + slideAt(row, view.x, this.width, this.floor) };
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

  private softTarget = () => (this.watching.close ? 1.7 : 0);
  private frontTarget = () => (this.watching.close ? 0 : 1);

  // ---------- the loop ----------

  private lost = (e: Event) => {
    e.preventDefault();
    this.onLost('context');
  };

  private wake = () => {
    this.last = performance.now();
    this.invalidate();
  };

  private invalidate() {
    this.dirty = true;
    if (!this.raf && !this.closed && !this.paused && !document.hidden) this.raf = requestAnimationFrame(this.loop);
  }

  private moving(): boolean {
    const to = this.targetView();
    if (Math.abs(to.x - this.view.x) + Math.abs(to.y - this.view.y) + Math.abs(to.zoom - this.view.zoom) > 0.0006) return true;
    if (Math.abs(this.sky.night - this.skyTo.night) + Math.abs(this.sky.exposure - this.skyTo.exposure) > 0.004) return true;
    if ((!this.still && this.sky.rain + this.sky.snow > 0.01) || Math.abs(this.soft - this.softTarget()) > 0.02) return true;
    return [...this.people.values()].some((p) => !!p.path || !!p.turn || p.stride > 0.01 || Math.abs(p.fade - p.fadeTo) > 0.01);
  }

  private loop = (now: number) => {
    this.raf = 0;
    if (this.closed || this.paused || document.hidden) return;
    const busy = this.dirty || this.moving();
    if (!busy && this.still) return;
    this.raf = requestAnimationFrame(this.loop);
    const gap = now - this.last;
    if (!busy && gap < IDLE_GAP) return;
    this.last = now;
    this.keepUp(gap, busy);
    this.dirty = false;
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
    }
    const to = this.targetView();
    const k = this.still ? 1 : ease(dt, this.nudge !== 0 ? 12 : 3.4);
    this.view = { x: lerp(this.view.x, to.x, k), y: lerp(this.view.y, to.y, k), zoom: lerp(this.view.zoom, to.zoom, k) };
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
    const { sky, view } = this;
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
    u.uAspect.value = this.aspect;

    // How many screen pixels one picture height covers: pictures are read at the detail that needs.
    const onScreen = this.renderer.domElement.height / h;
    const g = this.ground.material.uniforms;
    g.uSharpLod.value = Math.max(0, Math.log2(this.placePixels / onScreen));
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
    const { row, tall, x } = this.standing(person);
    const fresh = this.shadeFor(person.at.x, row, tall);
    // The light changes smoothly as they move through it.
    person.shade = fresh && person.shade && !this.still ? mixShade(person.shade, fresh, 0.18) : fresh;
    const shade = person.shade;
    const order = 100 + row * 500;
    const flip = person.facing < 0;
    const haze = 0.5 * (1 - clamp(nearness(row, this.floor), 0, 1));
    const breath = this.still ? 0 : this.clock * 1.35 + person.phase;
    const light = (mesh: Mesh<BufferGeometry, ShaderMaterial>, rect: [number, number, number, number], fade: number, sway: number) => {
      const m = mesh.material.uniforms;
      mesh.visible = fade > 0.004;
      mesh.renderOrder = order;
      m.uRect.value.set(...rect);
      m.uSway.value.set(Math.sin(breath * 0.43) * 0.004 * sway, (Math.sin(breath) * 0.5 + 0.5) * 0.0035 * sway);
      m.uFlip.value = flip ? 1 : 0;
      m.uFade.value = fade;
      m.uHaze.value = haze;
      if (!shade) return;
      m.uGain.value.set(...shade.gain);
      m.uLean.value = shade.lean;
      m.uBlack.value.set(...shade.black);
      m.uVivid.value = shade.vivid;
    };

    const walking = person.clip && person.figure.walking ? person.stride : 0;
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
        // It only goes once the walking one is all there, or they would be see-through in between.
        light(person.still, [x - (flip ? 1 - feet.x : feet.x) * wide, row - tall * (1 - SINK), wide, tall], seen * clamp((1 - walking) / SWAP, 0, 1), 1);
        person.still.material.uniforms.uLod.value = this.detail(person.pixels / tall, onScreen);
      }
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
    person.shadow.visible = person.fade > 0.004 && !!person.still;
    s.uFade.value = person.fade;
    s.uLean.value = shade?.lean ?? 0;
    // With no body to stand on the ground, only a hint of one. Lifted feet touch it only now and then.
    s.uStrength.value = person.bust ? 0.35 : 1 - 0.35 * walking;
  }

  /** The level of detail that matches both the screen and the place's own sharpness. */
  private detail(pixelsPerHeight: number, onScreen: number): number {
    return Math.max(0, Math.log2(pixelsPerHeight / Math.min(onScreen, this.placePixels * 1.2)));
  }

  private drawFront(viewWidth: number, onScreen: number) {
    for (const { side, mesh, size } of this.fronts) {
      mesh.visible = !!size && this.frontShown > 0.004;
      if (!size || !mesh.visible) continue;
      const m = mesh.material.uniforms;
      const map = m.uMapSize.value as Vector2;
      // Its picture covers the whole place, and each half is drawn from its own corner.
      const natural = (this.width * map.y) / map.x;
      const { scale, edge } = cornerAt(side, { w: size.w * this.width, h: size.h * natural }, { x: this.view.x, w: viewWidth }, this.width);
      const wide = (this.width / 2) * scale;
      const high = natural * scale;
      m.uRect.value.set(side < 0 ? edge : edge - wide, 1.015 - high, wide, high);
      m.uLod.value = this.detail(map.y / high, onScreen) + 1.2;
      m.uFade.value = this.frontShown;
      const shade = this.shadeFor(side < 0 ? 0.2 : this.width - 0.2, 0.98, 0.5);
      if (shade) {
        m.uGain.value.set(...shade.gain);
        m.uBlack.value.set(...shade.black);
      }
    }
  }
}
