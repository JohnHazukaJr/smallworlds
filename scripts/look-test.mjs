/**
 * Look test for Play: real pictures of invented places and people, made with the app's own code,
 * then the scene photographed with them in it. For judging whether people look like they are
 * standing there before anything is built on top.
 *
 *   node scripts/look-test.mjs make place:quay standing:mara   # paid: makes what isn't there yet
 *   node scripts/look-test.mjs show quay                        # free: screenshots of the scene
 *   node scripts/look-test.mjs show stand-ins                   # free: the same with drawn pictures
 *   node scripts/look-test.mjs finish front:quay raw/x.png      # free: finish a layer already paid for
 *   node scripts/look-test.mjs frame talk:mara listen:jo        # free: the first frame of a clip, as it would be sent
 *   node scripts/look-test.mjs strip talk:mara                  # free: a clip as a strip of its frames
 *
 * Pieces: place, night, front (of a place); portrait, standing, face, side, idle, walk, listen, talk (of a person);
 * map (of an area). `standing:mara@gpt` makes the piece with another model (MODELS below) and keeps it apart.
 *
 * Paid calls use EVAL_API_KEY from .env.eval.local. Every finished file is kept in
 * eval-results/look/, so nothing is paid for twice, and it stops at LOOK_MAX dollars in all. A new
 * round with a limit of its own gets its own LOOK_LEDGER file.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withPlayBrowser } from './playBrowser.mjs';
import { clipFromFrames } from './standInClip.mjs';

const PORT = Number(process.env.LOOK_PORT || 5197);
const BASE = `http://localhost:${PORT}/`;
const OUT = process.env.LOOK_OUT || join('eval-results', 'look');
const LOOK_MAX = Number(process.env.LOOK_MAX || 3);
const LEDGER = process.env.LOOK_LEDGER || 'ledger.json';
mkdirSync(OUT, { recursive: true });

const MODELS = {
  image: 'bytedance-seed/seedream-5-5',
  video: 'google/veo-3.1-lite',
  gpt: 'openai/gpt-image-2.5-sunburst',
  nano: 'google/gemini-nano-banana-3',
  wan: 'alibaba/wan-3.0',
  hailuo: 'minimax/hailuo-3-max',
  mischief: 'tbc/mischief-2',
  happywan: 'alibaba/happywan',
  seedance: 'bytedance/seedance-2.6-flash'
};
/** Which picture each clip starts from. */
const CLIPS = { idle: 'standing', walk: 'side', listen: 'face', talk: 'face' };

const PLACES = {
  quay: {
    name: 'Cooper’s Quay', tagline: 'Where the fishing boats tie up',
    summary: 'A cobbled quayside in a small harbour town. Narrow brick and timber houses, a chandlery with a tin awning, a shuttered fish market.',
    atmosphere: 'Wet stone, tar and salt, a few iron street lamps.', features: 'Coiled rope and stacked crates along the house fronts.'
  },
  inn: {
    name: 'The Long Room', tagline: 'The back room of an old inn',
    summary: 'A low, oak-beamed room with a stone fireplace, a long bar along the far wall and a few plain tables pushed back.',
    atmosphere: 'Wood smoke, worn floorboards, brass lamps.', features: 'Small leaded windows onto the harbour.'
  }
};
/** Areas for the map. `in` is the place each one is inside, and `near` what is close by. */
const AREAS = {
  town: [
    { name: 'Cooper’s Quay', tagline: 'Where the fishing boats tie up', summary: 'A cobbled quayside.' },
    { name: 'Harbour Office', tagline: 'A small brick office with a flagpole', in: 0 },
    { name: 'The Long Room', tagline: 'An old timbered inn', in: 0 },
    { name: 'Gannet Point Lighthouse', tagline: 'A white tower on the rocks', near: [0] },
    { name: 'St Aldhelm’s Church', tagline: 'A grey stone church on the hill', near: [2] },
    { name: 'The Old Mill', tagline: 'A water mill where the river comes down' },
    { name: 'Sallow Beach', tagline: 'A long empty beach with dunes', near: [3] }
  ],
  house: [
    { name: 'The Kitchen', tagline: 'A big farmhouse kitchen with a range', near: [1] },
    { name: 'The Hall', tagline: 'A panelled entrance hall with a staircase', near: [2, 3] },
    { name: 'The Library', tagline: 'Two walls of books and a fireplace' },
    { name: 'The Blue Bedroom', tagline: 'A bedroom with a four-poster bed' }
  ]
};
const PEOPLE = {
  mara: {
    name: 'Mara Voss', age: '34', role: 'harbour registrar',
    appearance: 'Tall, sharp cheekbones, grey eyes.',
    looks: { hair: 'Black with a silver streak, in a loose braid', clothing: 'Long grey wool coat, dark trousers, worn brown boots' }
  },
  jo: {
    name: 'Jo Alder', age: '29', role: 'newcomer in town',
    appearance: 'Freckled, open face, 1.68 m.',
    looks: { hair: 'Short auburn hair', clothing: 'Mustard rain jacket, blue jeans, white trainers' }
  },
  tomas: {
    name: 'Tomas Reed', age: '46', role: 'fisherman',
    appearance: 'Broad and weathered, 1.88 m.',
    looks: { hair: 'Short brown beard going grey, knitted cap', clothing: 'Navy fisherman’s jumper, canvas trousers, rubber boots' }
  },
  // In beach clothes, to see that the pictures keep what someone wears in their photo and the clips take it.
  nina: {
    name: 'Nina Aldous', age: '41', role: 'swimming instructor',
    appearance: 'Tanned, strong shoulders, laugh lines, 1.74 m.',
    looks: { hair: 'Sun-bleached blonde, damp, tied back', clothing: 'Plain navy sports bikini' }
  }
};

const file = (piece, ext) => join(OUT, `${piece.replace(':', '-').replace('@', '-')}.${ext}`);
const have = (piece) => ['webp', 'jpg', 'mp4', 'png'].map((e) => file(piece, e)).find((f) => existsSync(f)) ?? null;
const dataUrl = (path) => {
  const type = { webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png', mp4: 'video/mp4' }[path.split('.').pop()];
  return `data:${type};base64,${readFileSync(path).toString('base64')}`;
};
const readJson = (name, fallback) => (existsSync(join(OUT, name)) ? JSON.parse(readFileSync(join(OUT, name), 'utf8')) : fallback);
const saveJson = (name, value) => writeFileSync(join(OUT, name), `${JSON.stringify(value, null, 2)}\n`);

/** Say which step was on when it stopped, instead of hanging. */
const began = Date.now();
let step = 'starting';
const at = (what) => {
  step = what;
  if (process.env.LOOK_VERBOSE) console.log(`${((Date.now() - began) / 1000).toFixed(1)}s ${what}`);
};
let stopServer = () => {};
function watchdog(seconds) {
  setTimeout(() => {
    console.log(`Gave up after ${seconds}s while: ${step}`);
    stopServer();
    process.exit(1);
  }, seconds * 1000).unref();
}

// ---------- server ----------

const withApp = (run) => withPlayBrowser({ port: PORT, at, onStop: (stop) => { stopServer = stop; } }, run);

async function openPage(browser, opts) {
  at('opening the app');
  const page = await browser.newPage(opts);
  page.on('pageerror', (e) => console.log('page error:', e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.text().startsWith('walks ')) console.log('console:', m.text().slice(0, 300)); });
  await page.goto(BASE);
  await page.waitForFunction(() => document.querySelector('#root')?.childElementCount > 0, null, { timeout: 30_000 });
  return page;
}

// ---------- making ----------

function readKey() {
  if (!process.env.EVAL_API_KEY && existsSync('.env.eval.local')) {
    for (const line of readFileSync('.env.eval.local', 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*EVAL_API_KEY\s*=\s*(.*?)\s*$/);
      if (m) process.env.EVAL_API_KEY = m[1].replace(/^["']|["']$/g, '');
    }
  }
  if (!process.env.EVAL_API_KEY) throw new Error('Set EVAL_API_KEY (or put it in .env.eval.local).');
  return process.env.EVAL_API_KEY;
}

async function keyUsage(key) {
  const res = await fetch('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`could not read the key's usage (${res.status})`);
  return (await res.json()).data.usage;
}

/** Runs in the page: one piece, with the app's own code. */
async function makeInPage({ kind, who, place, person, area, models, key, inputs, eyes }) {
  const { useSettings } = await import('/src/store/settings.ts');
  const id = 'look';
  useSettings.setState({
    providers: [{ id, kind: 'openai', label: 'Look test', baseUrl: 'https://openrouter.ai/api/v1', apiKey: key }],
    imageModel: { providerId: id, model: models.image }, videoModel: { providerId: id, model: models.video },
    backupImageModel: 'off', extraImageModel: 'off', matureImageModel: null
  });
  const { emptyCharacter, emptyLocation } = await import('/src/worldOps.ts');
  const art = await import('/src/ai/sceneArt.ts');
  const world = { id: 'look', title: 'Look test', line: 'A small North Sea harbour town, the present day.', ai: { contentNotes: '' }, imageModel: null };
  const notes = [];
  const base = { world, style: 'realistic', onNote: (n) => notes.push(n) };
  const asBlob = async (url) => (await fetch(url)).blob();
  const pack = async (made) => ({
    notes, model: made.model, cost: made.cost, type: made.blob.type,
    meta: { feet: made.feet, backing: made.backing, tones: made.tones, body: made.body, pace: made.pace, laid: made.laid, open: made.open },
    base64: await new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1]);
      r.readAsDataURL(made.blob);
    })
  });
  const where = place ? emptyLocation('look', { ...place }) : null;
  const c = person ? emptyCharacter('look', { ...person, portrait: inputs.portrait ?? null, portraits: inputs.portrait ? [inputs.portrait] : [] }) : null;
  if (kind === 'place') return pack(await art.makePlaceArt({ ...base, place: where, eyes }));
  if (kind === 'night') return pack(await art.makeNightArt({ ...base, place: where, day: inputs.place }));
  if (kind === 'front') return pack(await art.makeFrontArt({ ...base, place: where, day: inputs.place }));
  if (kind === 'portrait') {
    const { generateCharacterPortrait } = await import('/src/ai/image.ts');
    const url = await generateCharacterPortrait({ world, character: c, style: 'realistic' });
    return pack({ blob: await asBlob(url), model: models.image, cost: 0 });
  }
  if (kind === 'standing' || kind === 'side' || kind === 'face') {
    return pack(await art.makePersonArt({ ...base, character: c, view: kind, eyes, standing: inputs.standing ?? null }));
  }
  if (inputs.clip) return pack(await art.makeClipArt(kind, { picture: await asBlob(inputs.clip) }));
  if (kind === 'map') {
    const places = area.map((a, i) => emptyLocation('look', { name: a.name, tagline: a.tagline, summary: a.summary ?? '', id: `${who}-${i}`, createdAt: i }));
    area.forEach((a, i) => Object.assign(places[i], { parentId: a.in === undefined ? null : places[a.in].id, nearIds: (a.near ?? []).map((n) => places[n].id) }));
    return pack(await art.makeMapArt({ ...base, places }));
  }
  throw new Error(`unknown piece ${kind}:${who}`);
}

async function make(pieces) {
  const key = readKey();
  const ledger = readJson(LEDGER, { startUsage: null, made: [] });
  const before = await keyUsage(key);
  ledger.startUsage ??= before;
  // The key's own count runs a few minutes behind, so the prices each answer gave count too.
  const told = () => ledger.made.reduce((sum, m) => sum + (m.cost || 0), 0);
  const spent = Math.max(before - ledger.startUsage, told());
  console.log(`Spent on the look test so far: $${spent.toFixed(3)} of $${LOOK_MAX}`);
  if (spent >= LOOK_MAX) throw new Error('The look test has reached its limit.');
  const todo = pieces.filter((p) => !have(p) || (console.log(`${p}: already made`), false));
  if (todo.length === 0) return;
  const meta = readJson('meta.json', {});
  await withApp(async (browser) => {
    await Promise.all(todo.map(async (piece) => {
      const [kind, rest] = piece.split(':');
      const [who, tag] = rest.split('@');
      const models = { image: MODELS.image, video: MODELS.video };
      if (tag) models[CLIPS[kind] ? 'video' : 'image'] = MODELS[tag] ?? tag;
      const input = (k, t) => {
        const path = (t && have(`${k}:${who}@${t}`)) || have(`${k}:${who}`);
        return path ? dataUrl(path) : undefined;
      };
      const inputs = { place: input('place'), portrait: input('portrait'), standing: input('standing', tag), clip: CLIPS[kind] && input(CLIPS[kind]) };
      if ((kind === 'night' || kind === 'front') && !inputs.place) return console.log(`${piece}: needs place:${who} first`);
      if (CLIPS[kind] && !inputs.clip) return console.log(`${piece}: needs ${CLIPS[kind]}:${who} first`);
      if (kind === 'face' && !inputs.standing) return console.log(`${piece}: needs standing:${who} first`);
      const page = await openPage(browser);
      page.on('request', (r) => {
        if (r.method() !== 'POST' || !r.url().includes('openrouter')) return;
        const { prompt, input_references, frame_images, ...asked } = JSON.parse(r.postData() || '{}');
        const pictures = (input_references ?? frame_images ?? []).length;
        console.log(`${piece}: asked ${JSON.stringify({ ...asked, pictures, letters: (prompt ?? '').length })}`);
      });
      // Every paid answer is kept and counted, also when the app turns the picture down.
      let paid = 0;
      let raws = 0;
      const raw = (type, bytes, n) => {
        mkdirSync(join(OUT, 'raw'), { recursive: true });
        writeFileSync(join(OUT, 'raw', `${piece.replace(/[:@]/g, '-')}-${n}.${type.split('/')[1]}`), bytes);
      };
      page.on('response', async (r) => {
        const type = r.headers()['content-type'] ?? '';
        if (CLIPS[kind] && r.ok() && type.startsWith('video/')) return raw(type, await r.body(), ++raws);
        if (r.request().method() !== 'POST' || !r.url().endsWith('/images') || !r.ok()) return;
        const n = ++raws;
        const answer = await r.json().catch(() => null);
        paid += answer?.usage?.cost ?? 0;
        const b64 = answer?.data?.[0]?.b64_json;
        if (b64) raw(answer.data[0].media_type ?? 'image/png', Buffer.from(b64, 'base64'), n);
      });
      const started = Date.now();
      try {
        const made = await page.evaluate(makeInPage, {
          kind, who, place: PLACES[who], person: PEOPLE[who], area: AREAS[who], models, key, inputs, eyes: 1.57
        });
        const ext = made.type.includes('webp') ? 'webp' : made.type.includes('png') ? 'png' : made.type.startsWith('video') ? 'mp4' : 'jpg';
        writeFileSync(file(piece, ext), Buffer.from(made.base64, 'base64'));
        meta[piece] = made.meta;
        const cost = Math.max(paid, made.cost);
        ledger.made.push({ piece, model: made.model, cost, seconds: Math.round((Date.now() - started) / 1000), at: new Date().toISOString() });
        console.log(`${piece}: ${made.model}, $${made.cost.toFixed(3)}, ${Math.round((Date.now() - started) / 1000)}s ${JSON.stringify(made.meta)} ${made.notes.join(' ')}`);
      } catch (e) {
        await page.waitForTimeout(500);
        ledger.made.push({ piece, model: CLIPS[kind] ? models.video : models.image, cost: paid, failed: true, at: new Date().toISOString() });
        console.log(`${piece}: FAILED after $${paid.toFixed(3)}: ${String(e.message).split('\n')[0].slice(0, 400)}`);
      } finally {
        await page.close();
      }
    }));
  });
  ledger.usage = await keyUsage(key);
  saveJson(LEDGER, ledger);
  saveJson('meta.json', meta);
  console.log(`In all: $${Math.max(ledger.usage - ledger.startUsage, told()).toFixed(3)} of $${LOOK_MAX}`);
}

/** Turn a front layer that was already paid for into the finished piece, with today's code. */
async function finish(piece, raw) {
  await withApp(async (browser) => {
    const page = await openPage(browser);
    const base64 = await page.evaluate(async (url) => {
      const art = await import('/src/ai/sceneArt.ts');
      const image = new Image();
      image.src = url;
      await image.decode();
      const made = await art.finishFront({ image, model: 'kept', cost: 0, provider: null });
      return new Promise((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1]);
        r.readAsDataURL(made.blob);
      });
    }, dataUrl(join(OUT, raw)));
    writeFileSync(file(piece, 'webp'), Buffer.from(base64, 'base64'));
    console.log(`${piece}: finished from ${raw}`);
  });
}

/** The first frame of each clip, as it would be sent. */
async function frames(pieces) {
  await withApp(async (browser) => {
    const page = await openPage(browser);
    mkdirSync(join(OUT, 'shots'), { recursive: true });
    for (const piece of pieces) {
      const [kind, who] = piece.split(':');
      const ratios = (process.env.LOOK_RATIOS || '3:4,9:16').split(',');
      for (const ratio of ratios) {
        const made = await page.evaluate(async ({ kind, url, ratio }) => {
          const art = await import('/src/ai/sceneArt.ts');
          const { canvas, laid, backing } = await art.firstFrame(kind, await (await fetch(url)).blob(), art.frameSize({ aspect_ratio: ratio, resolution: '720p' }));
          return { frame: canvas.toDataURL('image/jpeg', 0.92), laid, backing: backing.name };
        }, { kind, url: dataUrl(have(`${CLIPS[kind]}:${who}`)), ratio });
        writeFileSync(join(OUT, 'shots', `frame-${kind}-${who}-${ratio.replace(':', 'x')}.jpg`), Buffer.from(made.frame.split(',')[1], 'base64'));
        console.log(piece, ratio, made.backing, JSON.stringify(made.laid));
      }
    }
  });
}

/** A clip as a strip of frames, first to last, to judge the movement and whether it loops. Of a face, only the head. */
async function strip(pieces) {
  await withApp((browser) => Promise.all(pieces.map((piece) => stripOf(browser, piece))));
}

async function stripOf(browser, piece) {
  const page = await openPage(browser, { viewport: { width: 1440, height: 560 } });
  const seconds = await page.evaluate(async ({ url, head }) => {
    const video = document.createElement('video');
    video.muted = true;
    video.src = URL.createObjectURL(await (await fetch(url)).blob());
    await new Promise((r) => { video.onloadeddata = r; });
    const canvas = document.createElement('canvas');
    canvas.width = 1440;
    canvas.height = 560;
    canvas.style.cssText = 'position:fixed;inset:0;z-index:99';
    const g = canvas.getContext('2d');
    const high = 280;
    const [w, h] = [video.videoWidth, video.videoHeight];
    const part = head ? { x: w * 0.2, y: h * 0.05, w: w * 0.6, h: w * 0.66 } : { x: 0, y: 0, w, h };
    const wide = (high * part.w) / part.h;
    const across = Math.floor(1440 / wide);
    const n = across * 2;
    for (let i = 0; i < n; i++) {
      video.currentTime = (i / (n - 1)) * (video.duration - 0.05);
      await new Promise((r) => { video.onseeked = r; });
      g.drawImage(video, part.x, part.y, part.w, part.h, (i % across) * wide, Math.floor(i / across) * high, wide, high);
    }
    document.body.append(canvas);
    return `${video.duration.toFixed(2)}s long, ${w} by ${h}`;
  }, { url: dataUrl(have(piece)), head: /^(listen|talk):/.test(piece) });
  mkdirSync(join(OUT, 'shots'), { recursive: true });
  await page.screenshot({ path: join(OUT, 'shots', `${piece.replace(/[:@]/g, '-')}-strip.png`) });
  console.log(`${piece}: ${seconds}`);
}

// ---------- showing ----------

/** Runs in the page: the scene alone, full screen, with whatever pictures there are. */
async function stage({ place, people, clip }) {
  const { PlayScene } = await import('/src/play/scene.ts');
  const cutout = await import('/src/play/cutout.ts');
  const art = await import('/src/ai/sceneArt.ts');
  const sky = await import('/src/play/sky.ts');
  const floor = await import('/src/play/floor.ts');
  const S = await import('/src/eval/playStandIns.ts');
  const { heightOf } = await import('/src/play/stature.ts');
  const local = async (url) => URL.createObjectURL(await (await fetch(url)).blob());
  // Read again from the picture, so a change to the reading shows without paying for a new one.
  const standingIn = async (from) => {
    const url = await local(from);
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const pixels = g.getImageData(0, 0, c.width, c.height);
    return { url, feet: cutout.feetOf(pixels, { x: 0, y: 0, w: c.width, h: c.height }) };
  };
  /** A clip, with the picture it was made from. */
  const clipIn = async (kind, from, source) => {
    const blob = await (await fetch(from)).blob();
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.src = url;
    await new Promise((r) => { video.onloadedmetadata = r; });
    const shape = video.videoWidth / video.videoHeight;
    const [ratio] = [['9:16', 9 / 16], ['3:4', 3 / 4], ['1:1', 1]].sort((a, b) => Math.abs(a[1] - shape) - Math.abs(b[1] - shape))[0];
    const sent = await art.firstFrame(kind, await (await fetch(source)).blob(), art.frameSize({ aspect_ratio: ratio, resolution: `${video.videoWidth}p` }));
    const read = await art.readClip(kind, blob, sent);
    console.info(`walks and talks: ${kind} ${JSON.stringify({ pace: read.pace, open: read.open, laid: read.laid })}`);
    return { url, ...read };
  };
  document.body.innerHTML = '';
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;display:block';
  document.body.append(canvas);
  const scene = PlayScene.create(canvas, { still: false, onLost: () => console.error('lost the canvas') });
  if (!scene) throw new Error('this browser cannot draw it');
  scene.resize(innerWidth, innerHeight);
  const W = 21 / 9;
  const drawn = [
    { coat: '#4a5a6e', legs: '#30333b', hair: '#4b3526', skin: '#d8a988' }, { coat: '#8a8d92', legs: '#3a3a40', hair: '#1d1b1e', skin: '#e2b79a' },
    { coat: '#6b4a35', legs: '#3d3a33', hair: '#6d5a40', skin: '#c89474' }, { coat: '#a3703c', legs: '#4a4f58', hair: '#8a5a2c', skin: '#e4b493' }
  ];
  const who = people.length ? people : [
    { id: 'rowan', card: { age: '30', appearance: '1.78 m' } }, { id: 'ada', card: { age: '30', appearance: '1.68 m' } },
    { id: 'cole', card: { age: '30', appearance: '1.9 m' } }, { id: 'pip', card: { age: '8', appearance: '' } }
  ];
  const figures = [];
  for (const [i, p] of who.entries()) {
    figures.push({
      id: p.id, metres: heightOf(p.card), spot: i === 0 ? floor.playerSpot(W) : floor.spotAt(i - 1, W), facing: i === 0 ? 1 : -1,
      standing: p.standing ? await standingIn(p.standing) : p.photo ? null : S.standInPerson(drawn[i % drawn.length]),
      idle: p.idle ? await clipIn('idle', p.idle, p.standing) : undefined,
      face: p.face ? {
        url: await local(p.face),
        ...(p.listen ? { listen: await clipIn('listen', p.listen, p.face) } : {}), ...(p.talk ? { talk: await clipIn('talk', p.talk, p.face) } : {})
      } : null,
      portrait: p.photo ? await local(p.photo) : null,
      walking: p.walk ? await clipIn('walk', p.walk, p.side)
        : clip && i === 0 ? { url: await local(`data:video/webm;base64,${clip}`), ...S.STAND_IN_WALK } : null
    });
  }
  const pictures = place
    ? { day: await local(place.day), night: place.night ? await local(place.night) : null, front: place.front ? await local(place.front) : null, floor: place.floor }
    : { day: S.standInPlace(false), night: S.standInPlace(true), front: S.standInFront() };
  if (!await scene.setPlace(pictures)) throw new Error('the place could not be shown');
  scene.setEyes(floor.eyesOf(figures[0].metres));
  scene.setPeople(figures);
  while (!scene.loaded) await new Promise((r) => setTimeout(r, 20));
  window.play = { scene, sky, floor, figures, indoors: !!place?.indoors };
  /** `close`: true for the two of them talking, or the number of whoever is looked in the face. */
  window.look = (light, weather, close, end, bottom = 0) => {
    scene.setSky(sky.skyLook({ light, weather }, { indoors: window.play.indoors, hasNight: scene.hasNight }));
    if (typeof close === 'number') scene.meet(figures[close].id, { top: 0, bottom }, figures[0].id);
    else scene.watch(close ? figures.slice(0, 2).map((f) => f.id) : [], !!close);
    if (end) scene.drag(-end * innerWidth);
    scene.settle();
    scene.setPaused(true);
  };
  /** What is seen this many seconds after looking at someone else, or back at everyone (null). */
  window.after = (who, seconds) => {
    scene.setPaused(true);
    if (who === null) scene.watch([]);
    else scene.meet(figures[who].id, { top: 0, bottom: 0 }, figures[0].id);
    for (let t = 0; t < seconds; t += 1 / 60) scene.step(1 / 60);
    scene.draw();
  };
}

const SIZES = {
  desktop: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 },
  phone: { viewport: { width: 390, height: 430 }, deviceScaleFactor: 2 },
  open: { viewport: { width: 816, height: 410 }, deviceScaleFactor: 2 }
};
const SHOTS = {
  day: ['day', 'clear'], dusk: ['dusk', 'clear'], night: ['night', 'clear'], rain: ['day', 'storm'], snow: ['dusk', 'snow'], fog: ['day', 'fog'],
  talk: ['day', 'clear', true], left: ['day', 'clear', false, -1], right: ['day', 'clear', false, 1],
  face: ['day', 'clear', 1], face2: ['day', 'clear', 2], 'face-night': ['night', 'clear', 1], 'face-words': ['day', 'clear', 1, 0, 0.33]
};
/** Show whoever has a portrait as someone there is no other picture of: LOOK_PHOTOS=1. */
const PHOTOS_ONLY = !!process.env.LOOK_PHOTOS;
/** Looking at one, then at the other, then back at everyone: seconds into it. */
const GLIDE = [0.15, 0.3, 0.45, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.9, 1.1, 1.6];

async function show(where, wanted, tag) {
  const floors = readJson('floors.json', {});
  let place = null;
  const people = [];
  if (where !== 'stand-ins') {
    const pick = (kind, id) => (tag && have(`${kind}:${id}@${tag}`) ? `${kind}:${id}@${tag}` : have(`${kind}:${id}`) ? `${kind}:${id}` : null);
    const day = have(`place:${where}`);
    if (!day) throw new Error(`place:${where} has not been made`);
    const url = (piece) => (piece ? dataUrl(have(piece)) : null);
    place = { day: dataUrl(day), night: url(pick('night', where)), front: url(pick('front', where)), floor: floors[where], indoors: where === 'inn' };
    for (const id of ['jo', 'mara', 'tomas']) {
      const standing = pick('standing', id);
      if (!standing) continue;
      const photo = PHOTOS_ONLY && pick('portrait', id);
      if (photo) {
        people.push({ id, card: PEOPLE[id], photo: url(photo) });
        continue;
      }
      people.push({
        id, card: PEOPLE[id], standing: url(standing), face: url(pick('face', id)), side: url(pick('side', id)),
        idle: url(pick('idle', id)), walk: url(pick('walk', id)), listen: url(pick('listen', id)), talk: url(pick('talk', id))
      });
    }
  }
  const dir = join(OUT, 'shots');
  mkdirSync(dir, { recursive: true });
  const names = wanted.length ? wanted : [...Object.keys(SHOTS), 'walk'];
  const sizes = Object.entries(SIZES).filter(([size]) => !process.env.LOOK_SIZES || process.env.LOOK_SIZES.split(',').includes(size));
  await withApp(async (browser) => {
    await Promise.all(sizes.map(async ([size, opts]) => {
      const page = await openPage(browser, opts);
      let clip = null;
      if (where === 'stand-ins') {
        const frames = await page.evaluate(async () => (await import('/src/eval/playStandIns.ts')).standInWalkFrames({ coat: '#4a5a6e', legs: '#30333b', hair: '#4b3526', skin: '#d8a988' }));
        clip = (await clipFromFrames(frames))?.toString('base64') ?? null;
      }
      at(`${size}: setting the scene`);
      await page.evaluate(stage, { place, people, clip });
      const shoot = (name) => page.screenshot({ path: join(dir, `${where}${tag ? `-${tag}` : ''}${PHOTOS_ONLY ? '-photos' : ''}-${size}-${name}.png`) });
      for (const name of names.filter((n) => SHOTS[n])) {
        at(`${size}: ${name}`);
        await page.evaluate((args) => window.look(...args), SHOTS[name]);
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        await shoot(name);
      }
      if (names.includes('glide')) {
        at(`${size}: glide`);
        await page.evaluate(() => window.look('day', 'clear'));
        for (const [part, who] of [['in', 1], ['over', 2], ['out', null]]) {
          let was = 0;
          for (const [i, seconds] of GLIDE.entries()) {
            await page.evaluate((args) => window.after(...args), [who, seconds - was]);
            was = seconds;
            await shoot(`glide-${part}${i}`);
          }
        }
      }
      if (names.includes('alive')) {
        // Listening first, then a line of a few seconds, then listening again: as it plays.
        for (const who of people.length ? people.flatMap((p, i) => (p.talk || p.listen ? [i] : [])) : []) {
          at(`${size}: alive`);
          await page.evaluate((who) => {
            window.look('day', 'clear', who);
            window.play.scene.setPaused(false);
          }, who);
          for (let i = 0; i < 9; i++) {
            if (i === 3 || i === 7) await page.evaluate((id) => window.play.scene.setTalking(id), i === 3 ? people[who].id : null);
            await page.waitForTimeout(i ? 420 : 900);
            await shoot(`alive-${people[who].id}-${i}`);
          }
        }
      }
      if (names.includes('ease')) {
        await page.evaluate(() => {
          window.look('day', 'clear');
          window.play.scene.setPaused(false);
        });
        for (let i = 0; i < 6; i++) {
          at(`${size}: at ease`);
          await page.waitForTimeout(700);
          await shoot(`ease${i}`);
        }
      }
      if (names.includes('walk')) {
        await page.evaluate(() => {
          window.look('day', 'clear');
          const [first] = window.play.figures;
          window.play.scene.watch([first.id]);
          window.play.scene.settle();
          window.play.scene.setPaused(false);
          void window.play.scene.walk(first.id, { x: 1.9, depth: 0.3 });
        });
        for (let i = 0; i < 3; i++) {
          await page.waitForTimeout(450);
          await shoot(`walk${i}`);
        }
      }
    }));
  });
  console.log(`Screenshots in ${dir}`);
}

const [mode, ...rest] = process.argv.slice(2);
if (mode === 'make') {
  watchdog(Number(process.env.LOOK_SECONDS || 560));
  await make(rest);
} else if (mode === 'show') {
  watchdog(Number(process.env.LOOK_SECONDS || 80));
  const [where = 'stand-ins', ...names] = rest;
  const [id, tag] = where.split('@');
  await show(id, names, tag);
} else if (mode === 'finish') {
  watchdog(Number(process.env.LOOK_SECONDS || 80));
  await finish(...rest);
} else if (mode === 'frame') {
  watchdog(Number(process.env.LOOK_SECONDS || 80));
  await frames(rest);
} else if (mode === 'strip') {
  watchdog(Number(process.env.LOOK_SECONDS || 80));
  await strip(rest);
} else console.log('Use: look-test.mjs make <piece…> | finish front:<place> raw/<file> | strip walk:<person> | show <place|stand-ins> [shot…]');
