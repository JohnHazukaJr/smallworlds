/**
 * Play in the running app, with pictures drawn in code and a stand-in for the picture service, so
 * nothing here costs money.
 *
 *   npm run smoke:play
 *   SMOKE_ONLY=making,playing:phone npm run smoke:play   # some of the groups below
 *   SMOKE_SHOTS=dir npm run smoke:play                   # also save screenshots to dir
 *   SMOKE_VERBOSE=1 npm run smoke:play                   # each step as it runs, and longer errors
 *
 * Each group has a browser profile of its own, so a few run side by side.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { withPlayBrowser } from './playBrowser.mjs';
import { clipFromFrames } from './standInClip.mjs';

const PORT = Number(process.env.SMOKE_PORT || 5196);
const SHOTS = process.env.SMOKE_SHOTS || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ONLY = (process.env.SMOKE_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);
const VERBOSE = !!process.env.SMOKE_VERBOSE;
/** Groups at the same time. With all of them at once, each waits so long for the dev server that steps run out of time. */
const AT_ONCE = Number(process.env.SMOKE_AT_ONCE || 6);

const DESKTOP = { viewport: { width: 1280, height: 860 } };
const DEVICES = {
  desktop: DESKTOP,
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  // The regular Galaxy Z Fold8: 816 by 616 open, 416 by 657 on the cover, at 3x. Less the browser's own bars.
  'fold8-open': { viewport: { width: 816, height: 528 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
  'fold8-upright': { viewport: { width: 616, height: 728 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
  'fold8-cover': { viewport: { width: 416, height: 569 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }
};

// ---------- what runs in the page ----------

/** A small world: a quay with an office on it and a lighthouse close by, and four people. */
async function seed({ playBeta, layout, pictures, clip, faces, idle, mature }) {
  const { db, uid } = await import('/src/db.ts');
  const { createWorld, emptyCharacter, emptyLocation } = await import('/src/worldOps.ts');
  const { useSettings } = await import('/src/store/settings.ts');
  const { useApp } = await import('/src/store/app.ts');
  const { artId } = await import('/src/play/artRows.ts');
  const S = await import('/src/eval/playStandIns.ts');

  useSettings.setState({
    providers: [{ id: 'router', kind: 'openai', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'smoke' }],
    imageModel: { providerId: 'router', model: 'bytedance-seed/seedream-5-5' }, backupImageModel: 'off', extraImageModel: 'off',
    proseModel: { providerId: 'router', model: 'moonshotai/kimi-k3.1-pro' }, utilityModel: { providerId: 'router', model: 'anthropic/claude-haiku-5.5' },
    playBeta
  });
  const world = await createWorld({ title: 'Smoke Quay', line: 'Fog and debts.', bible: 'A harbour town.', premise: 'Debts come due.' });
  await db.worlds.update(world.id, { ai: { ...world.ai, mature: !!mature } });
  const episode = await db.episodes.where('worldId').equals(world.id).first();
  const player = await db.characters.where('worldId').equals(world.id).first();
  await db.characters.update(player.id, { name: 'Rowan', age: '30', appearance: 'Grey coat, brown hair, 1.72 m.' });
  const person = (name, o) => emptyCharacter(world.id, { name, ...o });
  const ada = person('Ada', { role: 'registrar', age: '34', hue: 200, appearance: 'Tall, silver streak in black hair, long grey coat.' });
  const cole = person('Cole', { role: 'fisherman', age: '46', hue: 30, appearance: 'Broad, 1.9 m, brown beard.' });
  const wren = person('Wren', { role: 'keeper', age: '52', hue: 120, appearance: 'Short, white hair, oilskin.' });
  // The first place made lies in the middle of the map, with room on every side to move another to.
  const made = Date.now() - 90_000;
  const quay = emptyLocation(world.id, { name: 'The Quay', summary: 'A cobbled quayside.', atmosphere: 'Wet stone.', createdAt: made });
  const office = emptyLocation(world.id, { name: 'Harbour Office', summary: 'A small office with a stove.', parentId: quay.id, createdAt: made + 1 });
  const light = emptyLocation(world.id, { name: 'The Lighthouse', summary: 'A white tower on the point.', createdAt: made + 2 });
  Object.assign(wren.state, { location: 'The Lighthouse' });
  await db.locations.bulkAdd([{ ...quay, nearIds: [light.id] }, office, light]);
  await db.characters.bulkAdd([ada, cole, wren]);
  await db.episodes.update(episode.id, { castIds: [player.id, ada.id, cole.id], locationId: quay.id, location: 'The Quay' });
  let t = Date.now() - 60_000;
  const base = { episodeId: episode.id, worldId: world.id };
  const say = (who, text) => ({ role: 'character', text, speakerId: who.id, kind: 'cast', name: who.name });
  const back = `"You came back.${faces ? ' I told them all you would, and nobody on this quay believed a word of it.' : ''}"`;
  const beats = [{ role: 'narrator', text: 'The tide is out and the stones are drying.' }, say(ada, back), say(cole, '"Told you. Pay up."')];
  const { beatsToProse } = await import('/src/ai/beatProtocol.ts');
  await db.turns.bulkAdd([
    { ...base, id: uid(), role: 'user', mode: 'act', text: 'I walk down to the quay.', createdAt: t++ },
    { ...base, id: uid(), role: 'narrator', mode: null, text: beatsToProse(beats), beats, createdAt: t++ }
  ]);

  if (pictures) {
    const toBlob = async (url) => (await fetch(url)).blob();
    const looks = {
      [player.id]: { coat: '#4a5a6e', legs: '#30333b', hair: '#4b3526', skin: '#d8a988' }, [ada.id]: { coat: '#8a8d92', legs: '#3a3a40', hair: '#1d1b1e', skin: '#e2b79a' },
      [cole.id]: { coat: '#6b4a35', legs: '#3d3a33', hair: '#6d5a40', skin: '#c89474' }, [wren.id]: { coat: '#c79a2c', legs: '#4a4f58', hair: '#e8e6e1', skin: '#e4b493' }
    };
    const rows = [];
    const keep = (kind, ownerId, blob, notes = {}) => rows.push({ id: artId(kind, ownerId), worldId: world.id, ownerId, kind, blob, model: 'drawn', createdAt: Date.now(), ...notes });
    for (const place of [quay, light]) {
      keep('place', place.id, await toBlob(S.standInPlace(false)));
      keep('night', place.id, await toBlob(S.standInPlace(true)));
      keep('front', place.id, await toBlob(S.standInFront()));
    }
    for (const [id, look] of Object.entries(looks)) {
      const { url, feet } = S.standInPerson(look);
      keep('standing', id, await toBlob(url), { feet });
      if (id !== player.id) keep('face', id, await toBlob(S.standInFace(look)));
    }
    if (clip) keep('walk', player.id, await toBlob(`data:video/webm;base64,${clip}`), S.STAND_IN_WALK);
    for (const [kind, face] of Object.entries(faces ?? {})) keep(kind, ada.id, await toBlob(`data:video/webm;base64,${face}`), S.STAND_IN_FACE);
    if (idle) keep('idle', cole.id, await toBlob(`data:video/webm;base64,${idle}`), S.STAND_IN_IDLE);
    await db.sceneArt.bulkAdd(rows);
  }
  useApp.setState({ layout });
  useApp.getState().openWorld(world.id);
  return { worldId: world.id, episodeId: episode.id, ids: { player: player.id, ada: ada.id, cole: cole.id, wren: wren.id, quay: quay.id, office: office.id, light: light.id } };
}

/** The answers the stand-in service gives: a place, its night, a railing, and someone full length and up close. And clips, as frames. */
async function answers() {
  const S = await import('/src/eval/playStandIns.ts');
  const look = { coat: '#4a5a6e', legs: '#30333b', hair: '#4b3526', skin: '#d8a988' };
  const { url } = S.standInPerson(look);
  const img = new Image();
  img.src = url;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 900;
  canvas.height = 1350;
  canvas.getContext('2d').drawImage(img, 200, 120, 504, 1200);
  // Waist up, with room around them, and running out of the lower edge.
  const looks = new Image();
  looks.src = S.standInFace(look);
  await looks.decode();
  const face = document.createElement('canvas');
  face.width = 1024;
  face.height = 1024;
  face.getContext('2d').drawImage(looks, 240, 80, 540, 949);
  // Two people close together, in their coats: what a close-up comes back as here.
  const close = document.createElement('canvas');
  close.width = 1280;
  close.height = 720;
  const pen = close.getContext('2d');
  const other = new Image();
  other.src = S.standInPerson({ coat: '#8a8d92', legs: '#3a3a40', hair: '#1d1b1e', skin: '#e2b79a' }).url;
  const street = new Image();
  street.src = S.standInPlace(true);
  await Promise.all([other.decode(), street.decode()]);
  pen.drawImage(street, 500, 0, 1100, 619, 0, 0, 1280, 720);
  pen.drawImage(img, 300, 60, 640, 1524);
  pen.drawImage(other, 540, 90, 600, 1429);
  return {
    place: S.standInPlace(false), night: S.standInPlace(true), front: S.standInFront(), map: S.standInPlace(false), close: close.toDataURL('image/jpeg', 0.9),
    person: canvas.toDataURL('image/webp', 0.92), face: face.toDataURL('image/webp', 0.92),
    frames: S.standInWalkFrames(look),
    // Cole and Ada, whom the page on the quay has clips of.
    idle: S.standInIdleFrames({ coat: '#6b4a35', legs: '#3d3a33', hair: '#6d5a40', skin: '#c89474' }),
    listen: S.standInFaceFrames({ coat: '#8a8d92', legs: '#3a3a40', hair: '#1d1b1e', skin: '#e2b79a' }, false),
    talk: S.standInFaceFrames({ coat: '#8a8d92', legs: '#3a3a40', hair: '#1d1b1e', skin: '#e2b79a' }, true)
  };
}

/**
 * Stands in for the writing model, in the page so the words can come in slowly. `window.writer.reply`
 * is what it writes next, a piece every `gap` milliseconds. Once it has written `hold` it waits for
 * that to be cleared. `window.writer.asked` is what it was sent. The other model, which files what
 * happened, only has ideas for the next move, `window.writer.people` for who is where, and
 * `window.writer.drawn` for what a picture shows.
 */
function standInWriter() {
  const real = window.fetch;
  window.writer = { reply: '', gap: 0, hold: '', asked: [], drawn: 'Ada and Rowan stand close together by a stove, in lamplight, in their coats.' };
  window.fetch = async (input, init) => {
    if (!String(input?.url ?? input).endsWith('/chat/completions')) return real(input, init);
    const body = JSON.parse(init.body);
    const writing = /kimi/.test(body.model);
    const filed = /description of a single still picture/.test(JSON.stringify(body.messages)) ? { prompt: window.writer.drawn } : { people: window.writer.people, cast: [], facts: [], threads: [], memories: [], suggestions: ['Ask Ada about the ledger', '"I can explain."', 'Look out over the water'] };
    const { asked } = window.writer;
    const { reply, gap } = writing ? window.writer : { reply: JSON.stringify(filed), gap: 0 };
    if (writing) asked.push(body.messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n'));
    if (!body.stream) return Response.json({ choices: [{ message: { content: reply }, finish_reason: 'stop' }] });
    const say = (o) => new TextEncoder().encode(`data: ${typeof o === 'string' ? o : JSON.stringify(o)}\n\n`);
    const stream = new ReadableStream({
      async start(to) {
        const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
        let written = '';
        for (const piece of reply.match(/[\s\S]{1,12}/g) ?? []) {
          if (init.signal?.aborted) return to.error(new DOMException('Aborted', 'AbortError'));
          to.enqueue(say({ choices: [{ delta: { content: piece } }] }));
          written += piece;
          if (gap) await wait(gap);
          while (writing && window.writer.hold && written.includes(window.writer.hold) && !init.signal?.aborted) await wait(20);
        }
        to.enqueue(say({ choices: [{ delta: {}, finish_reason: 'stop' }] }));
        to.enqueue(say('[DONE]'));
        to.close();
      }
    });
    return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };
}

/** Counts what the scene draws, in `window.drawn`. */
function countDrawing() {
  window.drawn = 0;
  const real = WebGL2RenderingContext.prototype.drawElements;
  WebGL2RenderingContext.prototype.drawElements = function drawElements(...rest) {
    window.drawn++;
    return real.apply(this, rest);
  };
}

/** A browser with no way to draw a scene. */
function noDrawing() {
  const real = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function getContext(kind, ...rest) {
    return /webgl/.test(kind) ? null : real.call(this, kind, ...rest);
  };
}

// ---------- the stand-in service ----------

const SEEDREAM = {
  id: 'bytedance-seed/seedream-5-5',
  supported_parameters: {
    resolution: { values: ['1K', '1.5K', '2K'] }, aspect_ratio: { values: ['2:3', '16:9', '21:9'] },
    background: { values: ['auto', 'transparent', 'opaque'] }, output_format: { values: ['png', 'jpeg'] }
  }
};
const RATES = [
  { billable: 'output_image', unit: 'image', cost_usd: 0.02 }, { billable: 'output_image', unit: 'image', cost_usd: 0.035, variant: 'high_resolution' },
  { billable: 'input_image', unit: 'image', cost_usd: 0.008 }
];
const VEO = {
  id: 'google/veo-3.1-lite', supported_durations: [4, 6, 8], supported_resolutions: ['720p', '1080p'], supported_aspect_ratios: ['9:16', '16:9'],
  pricing_skus: { duration_seconds_without_audio_720p: '0.03' }
};
const MISCHIEF = {
  id: 'tbc/mischief-2', supported_durations: [5, 10], supported_resolutions: ['768p'], supported_aspect_ratios: ['9:16', '1:1', '16:9'],
  pricing_skus: { cents_per_video_output_second_768p: '2' }
};

/** A voice, as far as anyone can tell: a tone, a pause, and a tone again, each this many seconds. */
const VOICE_PART = 1.4;
function standInVoice(rate = 24_000) {
  const samples = Array.from({ length: Math.round(rate * VOICE_PART * 3) }, (_, i) => (Math.floor(i / rate / VOICE_PART) === 1 ? 0 : Math.round(9000 * Math.sin(i / 14))));
  const wav = Buffer.alloc(44 + samples.length * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + samples.length * 2, 4);
  wav.write('WAVEfmt ', 8);
  [[16, 4], [1, 2], [1, 2], [rate, 4], [rate * 2, 4], [2, 2], [16, 2]].reduce((at, [n, size]) => wav.writeUIntLE(n, at, size), 16);
  wav.write('data', 36);
  wav.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((s, i) => wav.writeInt16LE(s, 44 + i * 2));
  return wav;
}

/** Notes each line as it is said, in `window.heard`, and what goes round and round, in `window.around`. */
function listenIn() {
  window.heard = [];
  window.around = [];
  const { start, stop } = AudioBufferSourceNode.prototype;
  AudioBufferSourceNode.prototype.start = function starts(...rest) {
    (this.loop ? window.around : window.heard).push({ at: performance.now(), seconds: this.buffer.duration, of: this });
    return start.apply(this, rest);
  };
  AudioBufferSourceNode.prototype.stop = function stops(...rest) {
    window.around = window.around.filter((sound) => sound.of !== this);
    return stop.apply(this, rest);
  };
}

/** Answers for openrouter.ai, and a list of what was asked. Nothing leaves this computer. */
async function standInService(context, art, clip) {
  const asked = [];
  /**
   * `hold` is a promise a close-up waits for. `sent` has the words of each request, and how many pictures
   * came with them. `said` has every line that was to be said aloud.
   */
  const service = { asked, sent: [], said: [], refuse: null, hold: null };
  const clips = { walk: clip };
  await context.route('https://openrouter.ai/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/v1', '');
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
    if (request.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
    }
    if (path === '/images/models') return json({ data: [SEEDREAM] });
    if (path.endsWith('/endpoints')) return json({ endpoints: [{ pricing: RATES }] });
    if (path === '/videos/models') return json({ data: [VEO, MISCHIEF] });
    if (path === '/images') {
      const { prompt, input_references: pictures = [] } = JSON.parse(request.postData() || '{}');
      service.sent.push({ prompt, pictures: pictures.length });
      const what = /same picture at night/.test(prompt) ? 'night' : /foreground layer/.test(prompt) ? 'front'
        : /very wide picture/.test(prompt) ? 'place' : /whole area from high/.test(prompt) ? 'map' : /by a stove/.test(prompt) ? 'close'
          : /from the waist up/.test(prompt) ? 'face' : 'person';
      asked.push(what);
      if (what === 'close') await service.hold;
      if (service.refuse) return json({ error: { message: service.refuse.message } }, service.refuse.status);
      const [head, data] = art[what].split(',');
      return json({ data: [{ b64_json: data, media_type: head.slice(5, head.indexOf(';')) }], usage: { cost: 0.03 } });
    }
    if (path === '/audio/speech') {
      service.said.push(JSON.parse(request.postData() || '{}'));
      if (service.refuse) return json({ error: { message: service.refuse.message } }, service.refuse.status);
      return route.fulfill({ contentType: 'audio/wav', headers: { 'Access-Control-Allow-Origin': '*' }, body: standInVoice() });
    }
    if (path === '/videos') {
      const { prompt, frame_images: frames = [] } = JSON.parse(request.postData() || '{}');
      const job = /somebody else is talking/.test(prompt) ? 'listen' : /stands still and talks/.test(prompt) ? 'talk' : /stands at ease/.test(prompt) ? 'idle' : 'walk';
      asked.push(job);
      if (service.refuse) return json({ error: { message: service.refuse.message } }, service.refuse.status);
      // Whatever is laid over a picture has to begin as that picture.
      if (job !== 'walk') clips[job] = await clipFromFrames(Array.from({ length: 24 }, () => frames[0].image_url.url));
      return json({ id: job });
    }
    const [, job, content] = path.match(/^\/videos\/(walk|idle|listen|talk)(\/content)?$/) ?? [];
    if (content) return route.fulfill({ contentType: 'video/webm', headers: { 'Access-Control-Allow-Origin': '*' }, body: clips[job] });
    if (job) return json({ status: 'completed', unsigned_urls: [`https://openrouter.ai/api/v1/videos/${job}/content`], usage: { cost: job === 'walk' ? 0.12 : 0.1 } });
    asked.push(path);
    return json({ error: { message: 'The stand-in has no answer for this.' } }, 404);
  });
  return service;
}

// ---------- the groups ----------

const results = [];

/** One profile: a page on a seeded world, with `step` to check things on it. */
async function open(browser, base, label, device, art, clip, world, init) {
  const context = await browser.newContext(device);
  await context.addInitScript(standInWriter);
  if (init) await context.addInitScript(init);
  const service = await standInService(context, art, clip);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  const loaded = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('request', (r) => loaded.push(r.url()));
  // All of them open at once, and the dev server hands each its files one by one.
  await page.goto(base, { timeout: 30_000 });
  await page.waitForFunction(() => document.querySelector('#root')?.childElementCount > 0, null, { timeout: 30_000 });
  const seeded = await page.evaluate(seed, world);
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${label.replace(':', '-')}-${name}.png`) }); };
  const step = async (name, fn) => {
    const began = Date.now();
    try {
      await fn();
      results.push({ name: `[${label}] ${name}`, ok: true });
    } catch (e) {
      await shot(`FAIL-${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 40)}`).catch(() => undefined);
      const message = String(e?.message ?? e);
      results.push({ name: `[${label}] ${name}`, ok: false, error: VERBOSE ? message.slice(0, 2500) : message.split('\n')[0] });
    }
    if (VERBOSE) console.log(`${results.at(-1).ok ? 'ok  ' : 'FAIL'} [${label}] ${name} (${((Date.now() - began) / 1000).toFixed(1)}s)`);
  };
  /** The app's own modules, for a look at what was really saved. */
  const read = (fn, arg) => page.evaluate(fn, arg);
  /** A moment in which the page has really been drawn again: on a busy computer, time alone doesn't say so. */
  const redrawn = (ms) => page.evaluate((least) => new Promise((done) => {
    const from = performance.now();
    let frames = 0;
    const tick = () => (++frames >= 5 && performance.now() - from >= least ? done() : requestAnimationFrame(tick));
    requestAnimationFrame(tick);
  }), ms);
  const close = async () => {
    await step('no page errors', async () => {
      // The refusals are the stand-in's own, and so is the browser that can't draw: both get logged.
      const serious = errors.filter((e) => !/favicon|manifest|service worker|sw\.js|workbox|status of 40[023]|Error creating WebGL context/i.test(e));
      if (serious.length) throw new Error(serious.slice(0, 3).join(' | '));
    });
    await context.close();
  };
  return { page, context, service, seeded, step, shot, read, redrawn, close, loaded, errors };
}

/** How much there is to see in part of the page: 0 is one flat colour. */
async function detailIn(page, clip) {
  const png = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, 64, 64);
    const { data: px } = g.getImageData(0, 0, 64, 64);
    let sum = 0;
    let squares = 0;
    for (let i = 0; i < px.length; i += 4) {
      const v = (px[i] + px[i + 1] + px[i + 2]) / 3;
      sum += v;
      squares += v * v;
    }
    const n = px.length / 4;
    return Math.sqrt(Math.max(0, squares / n - (sum / n) ** 2));
  }, png);
}

/** How much of part of the page is white, which nothing drawn here is but eyes. */
async function whiteIn(page, clip) {
  const png = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const { data: px } = g.getImageData(0, 0, c.width, c.height);
    let white = 0;
    for (let i = 0; i < px.length; i += 4) if (Math.min(px[i], px[i + 1], px[i + 2]) > 185) white++;
    return white / (px.length / 4);
  }, png);
}

/** Nothing runs off the side of the screen. */
const fits = async (page) => {
  const over = await page.evaluate(() => {
    const wide = document.documentElement.scrollWidth - innerWidth;
    const out = [...document.querySelectorAll('.play-moves button, .play-text button, .play-corner button, .play-exit, .play-go, .play-go button, .map-head button, .map-note, .map-note button, .map-card button, .compose-air button, .compose-air textarea')]
      .filter((el) => { const r = el.getBoundingClientRect(); return r.width && !el.closest('.play-ideas') && (r.right > innerWidth + 1 || r.left < -1); });
    const sideways = [...document.querySelectorAll('.sheet-panel, .sheet-panel > div')].some((el) => el.scrollWidth > el.clientWidth + 1);
    return { wide, sideways, out: out.map((el) => el.textContent || el.getAttribute('aria-label')) };
  });
  expect(over.wide <= 0 && !over.sideways && over.out.length === 0, `runs off the screen: ${JSON.stringify(over)}`);
};

/** Whether something is really there to see: on the screen, with nothing lying over it. */
const inView = (locator) => locator.evaluate((el) => {
  const r = el.getBoundingClientRect();
  return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
});

/** A menu that is open: every entry is on the screen with nothing over it. */
const menuFits = async (page) => {
  const hidden = await page.evaluate(() => [...document.querySelectorAll('[role=menu] [role=menuitem]')].flatMap((el) => {
    const r = el.getBoundingClientRect();
    const inside = r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
    return inside && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) ? [] : [el.textContent];
  }));
  expect(hidden.length === 0, `out of reach in the menu: ${hidden.join(', ')}`);
};

const keptKinds = async (worldId) => {
  const { db } = await import('/src/db.ts');
  return (await db.sceneArt.where('worldId').equals(worldId).toArray()).map((r) => r.id).sort();
};
const expect = (ok, what) => { if (!ok) throw new Error(what); };

const atEverySize = (name, group) => Object.fromEntries(Object.keys(DEVICES).map((size) => [`${name}:${size}`, (...with_) => group(size, ...with_)]));

const GROUPS = {
  /** Nothing of Play shows or loads until it is switched on. */
  async off(browser, base, art, clip) {
    const at = await open(browser, base, 'off', DESKTOP, art, clip, { playBeta: false, layout: 'play', pictures: true });
    const { page, step, loaded } = at;
    await step('switched off, a saved choice of Play shows the Stage and nothing of Play is loaded', async () => {
      await page.locator('[data-stage]').waitFor({ timeout: 8000 });
      expect(!(await page.getByRole('button', { name: 'Play', exact: true }).count()), 'Play is offered while it is off');
      expect(!loaded.some((u) => /PlayView|play\/scene|three/.test(u)), 'Play’s code was loaded while it is off');
    });
    await step('Settings switches it on, and only then is it offered', async () => {
      await page.evaluate(async () => (await import('/src/store/app.ts')).useApp.getState().go('settings'));
      await page.getByRole('switch', { name: 'Play (beta)' }).click();
      await page.evaluate(async () => (await import('/src/store/app.ts')).useApp.getState().go('story'));
      const play = page.getByRole('button', { name: 'Play', exact: true });
      await play.waitFor({ timeout: 6000 });
      expect((await play.getAttribute('aria-pressed')) === 'true', 'the saved choice of Play was lost');
      await page.locator('[data-play]').waitFor({ timeout: 8000 });
    });
    await step('a chapter that is in no place asks where it happens, and is drawn once it knows', async () => {
      const { episodeId, ids } = at.seeded;
      await page.locator('.play-scene[data-ready]').waitFor({ timeout: 15_000 });
      await page.evaluate(async (id) => (await import('/src/db.ts')).db.episodes.update(id, { locationId: null, location: 'Moonlit pier' }), episodeId);
      const where = page.getByRole('group', { name: 'Where this happens' });
      await where.waitFor({ timeout: 4000 });
      await page.locator('[data-stage]').waitFor({ timeout: 4000 });
      expect((await where.getByRole('button').allTextContents()).join() === 'The Lighthouse,The Quay,Harbour Office,Add a place…', (await where.getByRole('button').allTextContents()).join());
      await at.shot('nowhere');
      await where.getByRole('button', { name: 'The Quay' }).click();
      await page.locator('.play-scene[data-ready]').waitFor({ timeout: 10_000 });
      const now = await page.evaluate(async (id) => (await import('/src/db.ts')).db.episodes.get(id), episodeId);
      expect(now.locationId === ids.quay && now.location === 'The Quay' && !now.walkedFrom, JSON.stringify([now.locationId, now.location]));
    });
    await step('Write is as it was, with nothing of Play in it', async () => {
      await page.getByRole('button', { name: 'Write', exact: true }).first().click();
      await page.locator('[data-play]').waitFor({ state: 'detached', timeout: 4000 });
    });
    await at.close();
  },

  /** Pictures: the price first, then making, failing, stopping and deleting them. */
  async making(browser, base, art, clip) {
    const at = await open(browser, base, 'making', DESKTOP, art, clip, { playBeta: true, layout: 'play', pictures: false });
    const { page, step, shot, read, service, seeded } = at;
    const kept = () => read(keptKinds, seeded.worldId);
    await step('without pictures the Stage shows, with what is needed and the price', async () => {
      await page.locator('[data-stage]').waitFor({ timeout: 8000 });
      await page.getByText('Play needs pictures of The Quay and the 3 people here.').waitFor({ timeout: 8000 });
      // The place 0.043, night 0.043, front 0.028, three people at 0.028 + 0.1 + 0.036 + 0.12, and two faces at 0.036 + 2 × 0.1.
      await page.getByText('about $1.44').waitFor({ timeout: 8000 });
      expect(service.asked.length === 0, `something was made without asking: ${service.asked}`);
      await shot('bar');
    });
    await step('a refused picture says why and can be tried again', async () => {
      service.refuse = { status: 402, message: 'Insufficient credits' };
      await page.getByRole('button', { name: 'Make 18 pictures' }).click();
      await page.getByText(/^Couldn’t make /).waitFor({ timeout: 8000 });
      await page.waitForTimeout(400);
      expect(service.asked.length <= 3, `kept asking after an empty balance: ${service.asked}`);
      service.refuse = null;
      await page.getByRole('button', { name: 'Dismiss' }).click();
    });
    await step('the sheet lists everyone, and faces and clips can be left out', async () => {
      await page.getByRole('button', { name: 'Choose…' }).click();
      await page.getByRole('heading', { name: 'Pictures for Play' }).waitFor({ timeout: 4000 });
      const sheet = page.locator('.sheet-panel');
      await sheet.getByText('Rowan (you)').waitFor();
      await sheet.getByText('The Lighthouse').waitFor();
      await sheet.getByText('about $0.20 a person').waitFor();
      await page.getByRole('switch', { name: 'Walking clips' }).click();
      await page.getByRole('button', { name: 'Make what’s missing here (15)' }).waitFor({ timeout: 4000 });
      await page.getByRole('switch', { name: 'Everyone moves' }).click();
      await page.getByRole('button', { name: 'Make what’s missing here (12)' }).waitFor({ timeout: 4000 });
      await page.getByRole('switch', { name: 'Living faces' }).click();
      await page.getByRole('button', { name: 'Make what’s missing here (8)' }).waitFor({ timeout: 4000 });
      await page.getByRole('switch', { name: 'Look them in the face' }).click();
      await page.getByRole('button', { name: 'Make what’s missing here (6)' }).waitFor({ timeout: 4000 });
      await page.getByRole('switch', { name: 'Look them in the face' }).click();
      await page.waitForTimeout(400);
      await shot('sheet');
    });
    await step('it makes them all, each from the one before, and keeps them', async () => {
      service.asked.length = 0;
      await page.getByRole('button', { name: 'Make what’s missing here (8)' }).click();
      await page.getByText('Has day, night, foreground').waitFor({ timeout: 20_000 });
      await page.waitForFunction(() => document.querySelectorAll('.sheet-panel [aria-label^="Pictures of"]').length > 0
        && !/Being made/.test(document.querySelector('.sheet-panel')?.textContent ?? ''), null, { timeout: 20_000 });
      const { quay, player, ada, cole } = seeded.ids;
      const people = [...[player, ada, cole].map((id) => `standing:${id}`), ...[ada, cole].map((id) => `face:${id}`)];
      expect((await kept()).join() === [`front:${quay}`, `night:${quay}`, `place:${quay}`, ...people].sort().join(), `kept ${await kept()}`);
      const asked = (what) => service.asked.filter((a) => a === what).length;
      expect(asked('person') === 3 && asked('face') === 2, `asked for ${service.asked}`);
    });
    await step('an adult is drawn in what they wear in their photo, and anyone under 18 in ordinary clothes', async () => {
      await read(async ({ ada, cole }) => {
        const { db } = await import('/src/db.ts');
        const portrait = (await import('/src/eval/playStandIns.ts')).standInFace({ coat: '#b03a5b', legs: '#30333b', hair: '#1d1b1e', skin: '#e2b79a' });
        await db.characters.update(ada, { portrait });
        await db.characters.update(cole, { portrait, age: '15' });
      }, seeded.ids);
      /** Their standing picture and the face made from it, once more: the pictures and the clothes each was asked for with. */
      const again = async (who) => {
        service.sent.length = 0;
        await page.getByRole('button', { name: `Pictures of ${who}` }).click();
        await page.getByRole('menuitem', { name: /^Make standing again/ }).click();
        for (let i = 0; i < 100 && service.sent.length < 2; i++) await page.waitForTimeout(100);
        await page.waitForFunction(() => !/Being made/.test(document.querySelector('.sheet-panel')?.textContent ?? ''), null, { timeout: 20_000 });
        return service.sent.map(({ prompt, pictures }) => `${pictures}: ${prompt.match(/the outfit in image \d|ordinary clothes/g)}`).join('; ');
      };
      const [adult, child] = [await again('Ada'), await again('Cole')];
      expect(adult === '1: the outfit in image 1; 2: the outfit in image 2', `for Ada it sent ${adult}`);
      expect(child === '1: ordinary clothes; 2: ordinary clothes', `for Cole it sent ${child}`);
    });
    await step('a walking clip is made for one person from their menu', async () => {
      await page.getByRole('switch', { name: 'Walking clips' }).click();
      const makeRest = async () => {
        await page.getByRole('button', { name: 'Pictures of Ada' }).click();
        await page.getByRole('menuitem', { name: 'Make the rest' }).click();
      };
      // One that is declined says so, and what to do about it. The side view it is made from is kept.
      service.refuse = { status: 400, message: 'This image violates our usage guidelines.' };
      await read(async ({ worldId, ada }) => {
        const { db } = await import('/src/db.ts');
        const { artId } = await import('/src/play/artRows.ts');
        const { blob } = await db.sceneArt.get(artId('standing', ada));
        await db.sceneArt.put({ id: artId('side', ada), worldId, ownerId: ada, kind: 'side', blob, model: 'drawn', createdAt: Date.now() });
      }, { worldId: seeded.worldId, ada: seeded.ids.ada });
      await makeRest();
      await page.getByText(/google\/veo-3\.1-lite declined this clip .*Another video model may accept it: pick one in Settings\./).waitFor({ timeout: 10_000 });
      service.refuse = null;
      await makeRest();
      // The service is asked every five seconds, and the clip is read frame by frame after that.
      await page.getByText('Has standing, face, walking').waitFor({ timeout: 60_000 });
      const row = await read(async (id) => {
        const { db } = await import('/src/db.ts');
        const r = await db.sceneArt.get(`walk:${id}`);
        return { type: r.blob.type, body: r.body, backing: r.backing, pace: r.pace, cost: r.cost };
      }, seeded.ids.ada);
      expect(row.type === 'video/webm' && row.body.bottom > 0.85 && row.backing[1] > 0.5 && row.cost === 0.12, JSON.stringify(row));
    });
    await step('and so are the ones laid over the picture they were made from: at ease, listening and talking', async () => {
      await page.getByRole('switch', { name: 'Everyone moves' }).click();
      await page.getByRole('switch', { name: 'Living faces' }).click();
      await page.getByRole('button', { name: 'Pictures of Ada' }).click();
      await page.getByRole('menuitem', { name: 'Make the rest' }).click();
      await page.getByText('Has standing, at ease, face, listening, talking, walking').waitFor({ timeout: 60_000 });
      const rows = await read(async (id) => {
        const { db } = await import('/src/db.ts');
        return Promise.all(['listen', 'talk', 'idle'].map(async (kind) => {
          const r = await db.sceneArt.get(`${kind}:${id}`);
          return { type: r.blob.type, laid: r.laid, tones: r.tones?.length, backing: r.backing, open: r.open, cost: r.cost, model: r.model };
        }));
      }, seeded.ids.ada);
      const right = (r) => r.type === 'video/webm' && r.laid.h > 0.7 && r.laid.y > 0.05 && r.tones === 12 && r.backing[1] > 0.5 && !r.open && r.cost === 0.1 && r.model === 'tbc/mischief-2';
      expect(rows.every(right), JSON.stringify(rows));
    });
    await step('the map can be painted from the map itself, with the price first', async () => {
      await page.getByRole('button', { name: 'Done' }).click();
      await page.getByRole('button', { name: 'Map', exact: true }).click();
      const map = page.getByRole('dialog', { name: 'Map' });
      await map.getByText('about $0.04').waitFor({ timeout: 6000 });
      await page.waitForTimeout(500);
      await shot('map-plain');
      expect(!service.asked.includes('map'), 'it was painted without asking');
      await map.getByRole('button', { name: 'Paint this area' }).click();
      await map.locator('.map-picture').waitFor({ timeout: 10_000 });
      expect((await kept()).includes(`map:${seeded.worldId}`), 'it was not kept');
      await page.keyboard.press('Escape');
      await map.waitFor({ state: 'detached', timeout: 3000 });
    });
    await step('a world file carries the pictures, and a copy of it brings them back', async () => {
      const out = await read(async (worldId) => {
        const { db, exportWorld, deleteWorld } = await import('/src/db.ts');
        const { bringIn, openFile, packFile } = await import('/src/files/savedFile.ts');
        const plain = await exportWorld(worldId);
        const file = await packFile(await exportWorld(worldId, { withPictures: true }));
        const before = (await db.sceneArt.toArray()).length;
        await deleteWorld(worldId);
        const gone = (await db.sceneArt.toArray()).length;
        await bringIn(await (await openFile(file)).read());
        const back = await db.sceneArt.where('worldId').equals(worldId).toArray();
        const laid = back.filter((r) => ['listen', 'talk', 'idle'].includes(r.kind));
        return {
          synced: 'sceneArt' in plain, before, gone, back: back.length, sizes: back.every((r) => r.blob.size > 500),
          feet: back.filter((r) => r.kind === 'standing').every((r) => r.feet), laid: laid.filter((r) => r.backing && r.laid && r.tones).length
        };
      }, seeded.worldId);
      expect(!out.synced && out.before === 14 && out.gone === 0 && out.back === 14 && out.sizes && out.feet && out.laid === 3, JSON.stringify(out));
    });
    await step('deleting someone deletes their pictures', async () => {
      const left = await read(async ({ worldId, ada }) => {
        const { db } = await import('/src/db.ts');
        const { deleteCharacter } = await import('/src/worldOps.ts');
        await deleteCharacter(worldId, ada);
        return (await db.sceneArt.where('ownerId').equals(ada).toArray()).length;
      }, { worldId: seeded.worldId, ada: seeded.ids.ada });
      expect(left === 0, `${left} left behind`);
    });
    await at.close();
  },

  ...atEverySize('playing', playing),
  ...atEverySize('facing', facing),
  'speaking:desktop': (...with_) => speaking('desktop', ...with_),
  'speaking:fold8-cover': (...with_) => speaking('fold8-cover', ...with_),
  ...atEverySize('going', going),
  ...atEverySize('calling', calling),
  ...atEverySize('close', closeUps),

  /** Nothing is drawn that is on the screen already: for someone who asked for less motion, or in a hidden tab. */
  async calm(browser, base, art, clip) {
    const world = { playBeta: true, layout: 'play', pictures: true, clip: clip.toString('base64') };
    const { page, step, shot, redrawn, close, seeded } = await open(browser, base, 'calm', { ...DEVICES.phone, reducedMotion: 'reduce' }, art, clip, world, countDrawing);
    const drawnIn = async (ms) => {
      const before = await page.evaluate(() => window.drawn);
      await redrawn(ms);
      return await page.evaluate(() => window.drawn) - before;
    };
    const youAt = () => page.locator(`[data-person="${seeded.ids.player}"]`).evaluate((el) => el.style.translate);
    await step('with less motion asked for, the scene stands still', async () => {
      await page.locator('.play-scene[data-ready]').waitFor({ timeout: 15_000 });
      await redrawn(900);
      expect(await page.evaluate(() => window.drawn) > 0, 'nothing was drawn at all');
      expect(await drawnIn(600) === 0, 'it goes on being drawn');
    });
    await step('you are there at once instead of walking', async () => {
      const box = await page.locator('.play-scene').boundingBox();
      const before = await youAt();
      await page.touchscreen.tap(box.x + box.width * 0.08, box.y + box.height * 0.9);
      await redrawn(150);
      const soon = await youAt();
      await redrawn(700);
      expect(soon !== before && soon === await youAt(), `from ${before} by ${soon} to ${await youAt()}`);
    });
    await step('you stand before whoever speaks at once, instead of gliding there', async () => {
      const herAt = () => page.locator(`[data-person="${seeded.ids.ada}"]`).evaluate((el) => el.style.translate + el.style.width);
      const before = await herAt();
      await page.getByRole('button', { name: 'Next line' }).click();
      await page.locator('.play-scene[data-faced]').waitFor({ timeout: 3000 });
      await redrawn(150);
      const soon = await herAt();
      await redrawn(700);
      expect(soon !== before && soon === await herAt(), `from ${before} by ${soon} to ${await herAt()}`);
      expect(await drawnIn(600) === 0, 'it goes on being drawn');
      await page.getByRole('button', { name: 'Previous line' }).click();
      await page.locator('.play-scene:not([data-faced])').waitFor({ timeout: 3000 });
    });
    await step('rain hangs in the air', async () => {
      const before = await page.evaluate(() => window.drawn);
      await page.evaluate(async (id) => (await import('/src/db.ts')).db.episodes.update(id, { atmosphereNote: 'Heavy rain at dusk.' }), seeded.episodeId);
      await page.waitForFunction((n) => window.drawn > n, before, { timeout: 5000 });
      await redrawn(900);
      await shot('rain');
      expect(await drawnIn(600) === 0, 'the same drops are drawn again and again');
    });
    await step('with motion back it breathes, and rests while the tab is hidden', async () => {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await redrawn(300);
      expect(await drawnIn(600) > 20, 'nothing moves');
      const hide = (hidden) => page.evaluate((now) => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => now });
        document.dispatchEvent(new Event('visibilitychange'));
      }, hidden);
      await hide(true);
      await redrawn(100);
      expect(await drawnIn(600) === 0, 'it is drawn while nobody can see it');
      await hide(false);
      expect(await drawnIn(600) > 20, 'it never woke up again');
    });
    await close();
  },

  /** A browser that can't draw it shows the Stage, and says so. */
  async broken(browser, base, art, clip) {
    const at = await open(browser, base, 'broken', DESKTOP, art, clip, { playBeta: true, layout: 'play', pictures: true }, noDrawing);
    await at.step('a browser that can’t draw it shows the Stage instead', async () => {
      await at.page.getByText('Play couldn’t draw the scene here').waitFor({ timeout: 10_000 });
      await at.page.locator('[data-stage]').waitFor({ timeout: 4000 });
      expect(await at.page.getByRole('textbox', { name: /What do you do/ }).count() === 1, 'the text box stayed folded on the Stage');
    });
    await at.close();
  }
};

/** A page on the quay, where everyone has their pictures, with what the groups about the scene look at and do. */
async function onTheQuay(group, size, browser, base, art, clip) {
  const at = await open(browser, base, `${group}:${size}`, DEVICES[size], art, clip, {
    playBeta: true, layout: 'play', pictures: true, clip: clip.toString('base64'), idle: group === 'playing' ? art.atEase : undefined,
    faces: group === 'facing' || `${group}:${size}` === 'speaking:desktop' ? art.faces : undefined
  }, group === 'speaking' ? listenIn : undefined);
  const { page, read, redrawn } = at;
  const touch = !!DEVICES[size].hasTouch;
  const scene = page.locator('.play-scene');
  const person = (id) => page.locator(`[data-person="${id}"]`);
  const line = page.locator('.play-line');
  const next = page.getByRole('button', { name: 'Next line' });
  const field = page.locator('.play-field');
  /** Where someone stands on screen once they are there and have come to rest: the middle of their feet. */
  const restingAt = async (id) => {
    let was = null;
    for (let i = 0; i < 60; i++) {
      const box = await person(id).isVisible() ? await person(id).boundingBox() : null;
      const now = box && { x: box.x + box.width / 2, y: box.y + box.height, tall: box.height };
      if (now && was && Math.hypot(now.x - was.x, now.y - was.y) < 1) return now;
      was = now;
      await redrawn(150);
    }
    throw new Error('they never came to rest');
  };

  const faced = (id) => page.locator(`.play-scene[data-faced="${id}"]`);
  const notFaced = page.locator('.play-scene:not([data-faced])');
  /** Someone being looked in the face, once the view has come to rest: in the middle, with nothing over them, looking back. */
  const lookedAt = async (id, eyes = true) => {
    await faced(id).waitFor({ timeout: 6000 });
    const at = await restingAt(id);
    const box = await scene.boundingBox();
    const head = { x: at.x, top: at.y - at.tall, size: at.tall * 0.148 };
    const words = await page.locator('.play-text').evaluate((el) => el.querySelector('p')?.getBoundingClientRect().top ?? el.getBoundingClientRect().top);
    const where = JSON.stringify({ head, box, words });
    expect(Math.abs(head.x - (box.x + box.width / 2)) < box.width * 0.2, `off to the side: ${where}`);
    expect(head.size > box.height * 0.2 && head.size < box.height * 0.6, `not up close: ${where}`);
    expect(head.top > box.y && head.top + head.size < Math.min(words, box.y + box.height), `their face is not all there: ${where}`);
    expect(await page.locator('.play-exit, .play-bubble').count() === 0, 'something lies over the view');
    await redrawn(300);
    const part = (from, to, wide) => ({ x: head.x - head.size * wide / 2, y: head.top + head.size * from, width: head.size * wide, height: head.size * (to - from) });
    const parts = { eyes: part(0.4, 0.8, 0.6), mouth: part(0.85, 1, 0.24) };
    // In a clip they may be blinking just then.
    let white = eyes ? 0 : 1;
    for (let i = 0; i < 6 && white <= 0.02; i++) white = await whiteIn(page, parts.eyes);
    expect(white > 0.02, `they do not look at you: ${white}`);
    return { box, head, ...parts };
  };
  /** Back from whoever is looked in the face, if anyone is. */
  const standBack = async () => {
    if (await scene.getAttribute('data-faced')) await page.getByRole('button', { name: 'Step back' }).click();
    await notFaced.waitFor({ timeout: 3000 });
    await still();
  };

  /** Until the view and everyone in it have stopped moving. */
  const still = async () => {
    let was = '';
    let same = 0;
    for (let i = 0; i < 60; i++) {
      const now = await page.evaluate(() => [...document.querySelectorAll('.play-person')].map((el) => el.style.translate + el.style.width + el.style.visibility).join());
      same = now && now === was ? same + 1 : 0;
      if (same === 2) return;
      was = now;
      await redrawn(120);
    }
    throw new Error('the view never came to rest');
  };
  const settled = () => read(async () => (await import('/src/ai/engine.ts')).waitForPostTurn());
  await page.locator('.play-scene[data-ready]').waitFor({ timeout: 15_000 });
  return { ...at, touch, scene, person, line, next, field, restingAt, faced, notFaced, lookedAt, standBack, still, settled };
}

/** The scene itself: who is there, what they say, and what you do about it. */
async function playing(size, ...with_) {
  const {
    page, step, shot, read, redrawn, seeded, close, touch, scene, person, line, next, field, restingAt, faced, notFaced, lookedAt, standBack, still
  } = await onTheQuay('playing', size, ...with_);
  const { player, ada, cole } = seeded.ids;

  await step('the place is drawn, with the people who are there', async () => {
    await page.waitForTimeout(700);
    await shot('opened');
    const box = await scene.boundingBox();
    const { width, height } = DEVICES[size].viewport;
    expect(box.height > height * 0.42 && box.width > Math.min(width, 1000) * 0.98, `the scene is ${JSON.stringify(box)}`);
    expect(await detailIn(page, box) > 15, 'the scene is blank');
    expect(await scene.getAttribute('data-light') === 'day', `it is ${await scene.getAttribute('data-light')}`);
    expect(await person(ada).count() === 1 && await person(cole).count() === 1, 'someone is missing');
    await fits(page);
  });
  if (size === 'desktop') await step('someone with a clip of it stands at ease instead of still', async () => {
    const box = await person(cole).boundingBox();
    const middle = { x: box.x + box.width * 0.3, y: box.y + box.height * 0.3, width: box.width * 0.4, height: box.height * 0.2 };
    const seen = [];
    while (seen.length < 60 && !(Math.max(...seen) > 0.1 && Math.min(...seen) < 0.01)) seen.push(await whiteIn(page, middle));
    expect(seen.length < 60, `saw ${seen.map((w) => w.toFixed(3)).join(' ')}`);
    await shot('at-ease');
  });
  await step('the reply reads from its first line, one at a time', async () => {
    await page.getByText('The tide is out and the stones are drying.').waitFor({ timeout: 4000 });
    await next.click();
    await line.getByText('You came back.').waitFor({ timeout: 3000 });
    await next.click();
    await line.getByText('Told you. Pay up.').waitFor({ timeout: 3000 });
    expect(await next.count() === 0, 'there is more after the last line');
    await page.waitForTimeout(500);
    await shot('speaking');
    await page.getByRole('button', { name: 'Previous line' }).click();
    await line.getByText('You came back.').waitFor({ timeout: 3000 });
  });
  if (size === 'desktop' || size === 'fold8-cover') await step('a photo of the scene is kept in the chapter, and can be deleted there', async () => {
    const kept = () => read(async (id) => (await (await import('/src/db.ts')).db.episodes.get(id)).illustrations ?? [], seeded.episodeId);
    const take = async () => {
      await page.getByRole('button', { name: 'Scene', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Take a photo' }).click();
      await page.getByText('Photo kept in the chapter.').last().waitFor({ timeout: 4000 });
    };
    await take();
    const [photo] = await kept();
    const box = await scene.boundingBox();
    expect(/^Ada at The Quay$|^Ada and Cole at The Quay$|^Cole and Ada at The Quay$/.test(photo.prompt), `it is called "${photo.prompt}"`);
    expect(Math.abs(photo.photo.w / photo.photo.h - box.width / box.height) < 0.02 && photo.afterTurnId, `it is ${JSON.stringify({ ...photo, dataUrl: '' })} of ${JSON.stringify(box)}`);
    await page.getByRole('button', { name: 'Undo' }).click();
    await page.waitForTimeout(200);
    expect((await kept()).length === 0, 'it is still there after Undo');
    await take();
    await read(async () => (await import('/src/store/app.ts')).useApp.setState({ layout: 'write' }));
    const figure = page.locator('[data-chapter-picture]');
    await figure.waitFor({ timeout: 6000 });
    // As it was seen: the same shape, and something on it.
    const shown = await figure.locator('img').boundingBox();
    expect(Math.abs(shown.width / shown.height - box.width / box.height) < 0.03, `on the page it is ${JSON.stringify(shown)}`);
    await figure.scrollIntoViewIfNeeded();
    await shot('photo-in-chapter');
    expect(await detailIn(page, await figure.locator('img').boundingBox()) > 12, 'the photo is blank');
    await figure.getByRole('button', { name: 'Picture' }).click();
    await page.getByRole('menuitem', { name: 'Delete…' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await figure.waitFor({ state: 'detached', timeout: 4000 });
    await read(async () => (await import('/src/store/app.ts')).useApp.setState({ layout: 'play' }));
    await page.locator('.play-scene[data-ready]').waitFor({ timeout: 10_000 });
    await next.click();
    await line.getByText('You came back.').waitFor({ timeout: 3000 });
  });
  if (size === 'desktop' || size === 'fold8-cover') await step('it reads on by itself when told to, and waits while something else is open', async () => {
    const reads = page.getByRole('button', { name: 'Read on by itself' });
    await page.getByRole('button', { name: 'Previous line' }).click();
    await reads.click();
    await fits(page);
    await page.getByRole('button', { name: 'History' }).click();
    await page.locator('.sheet-panel').waitFor();
    // Longer than the first line stays up.
    await page.waitForTimeout(4200);
    expect(/The tide is out/.test(await line.textContent()), `behind the sheet it went on to: ${await line.textContent()}`);
    // A tap beside the sheet closes it.
    await page.mouse.click(5, 5);
    await line.getByText('You came back.').waitFor({ timeout: 7000 });
    await line.getByText('Told you. Pay up.').waitFor({ timeout: 6000 });
    await shot('reads-on');
    expect(await reads.getAttribute('aria-pressed') === 'true', 'it switched itself off at the end');
    await reads.click();
    await page.getByRole('button', { name: 'Previous line' }).click();
    await page.waitForTimeout(3000);
    expect(/You came back/.test(await line.textContent()), 'it reads on although it was stopped');
  });
  await step('the text box is folded away, and a line sent from it is answered as it is written', async () => {
    expect(await page.locator('.compose-air').count() === 0, 'the text box is open');
    await page.evaluate(() => {
      Object.assign(window.writer, {
        gap: 20, hold: '@Ada', reply: '@narration\nNight falls while she looks you over, and the lamps come on along the quay.\n@Ada\n"You took your time. I had the kettle on twice."\n@Cole\n"She did. I drank both."\n'
      });
    });
    await field.click();
    const text = page.getByRole('textbox', { name: /What do you do/ });
    await text.fill('"I said I would."');
    await fits(page);
    await page.waitForTimeout(300);
    await shot('writing');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.getByRole('button', { name: 'Stop', exact: true }).waitFor({ timeout: 6000 });
    expect(await page.locator('.compose-air').count() === 0, 'the text box stayed open');
    // The first line is there while the rest is still being written.
    await line.getByText(/^Night falls while/).waitFor({ timeout: 8000 });
    expect(await page.getByRole('button', { name: 'Stop', exact: true }).count() === 1, 'it stopped before the reply was done');
    await page.evaluate(() => { window.writer.hold = ''; });
    await next.waitFor({ timeout: 8000 });
    await next.click();
    await line.getByText(/You took your time/).waitFor({ timeout: 4000 });
    await field.waitFor({ timeout: 12_000 });
    await page.waitForTimeout(600);
    expect(/You took your time/.test(await line.textContent()), `after it was saved the page went to: ${await line.textContent()}`);
    const ideas = page.getByRole('group', { name: 'Ideas for your next move' });
    expect(await ideas.count() === 0, 'ideas are offered before the last line');
    await next.click();
    await line.getByText(/I drank both/).waitFor({ timeout: 3000 });
    await ideas.waitFor({ timeout: 6000 });
    await fits(page);
  });
  await step('night falls when the story says so', async () => {
    await page.locator('.play-scene[data-light="night"]').waitFor({ timeout: 4000 });
    await page.waitForTimeout(3200);
    await shot('night');
  });
  await step('and the light goes by the clock once there is one', async () => {
    const hour = (h) => page.evaluate(async ({ id, clock }) => { await (await import('/src/db.ts')).db.episodes.update(id, { clock }); }, { id: seeded.episodeId, clock: h * 60 });
    await hour(12);
    await page.locator('.play-scene[data-light="day"]').waitFor({ timeout: 4000 });
    await hour(23);
    await page.locator('.play-scene[data-light="night"]').waitFor({ timeout: 4000 });
  });
  await step('tapping someone walks you over to them, and what you say is said to them', async () => {
    // On a narrow screen whoever spoke last is in view, so that is who can be tapped.
    await standBack();
    await person(cole).click();
    await page.getByRole('group', { name: 'Talking to Cole' }).waitFor({ timeout: 3000 });
    const [you, him] = [await restingAt(player), await restingAt(cole)];
    expect(Math.abs(you.x - him.x) < him.tall * 0.75 && Math.abs(you.x - him.x) > him.tall * 0.2, `you stand ${Math.abs(you.x - him.x)} from someone ${him.tall} tall`);
    if (touch) {
      expect(await page.locator('.compose-air').count() === 0, 'the text box covers the scene');
      await page.getByRole('button', { name: /^(What do you say|Talk) to Cole/ }).and(field).click();
    }
    const text = page.getByRole('textbox', { name: /What do you do/ });
    await text.waitFor({ timeout: 3000 });
    expect(await text.evaluate((el) => el === document.activeElement), 'the cursor is not in the text box');
    await text.fill('"You drank both?"');
    await page.evaluate(() => {
      Object.assign(window.writer, { gap: 20, hold: '@Cole', reply: '@narration\nHe does not look sorry.\n@Cole\n"They were going cold. I will not say sorry for a warm cup on a night like this."\n@Ada\n"He never does."\n' });
    });
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await line.getByText('He does not look sorry.').waitFor({ timeout: 8000 });
    // Whoever you talk to, you look at all along.
    await faced(cole).waitFor({ timeout: 4000 });
    await page.evaluate(() => { window.writer.hold = ''; });
    const said = await read(async (id) => {
      const { db } = await import('/src/db.ts');
      return (await db.turns.where('episodeId').equals(id).sortBy('createdAt')).filter((t) => t.role === 'user').at(-1);
    }, seeded.episodeId);
    expect(said.toCharacterId === cole, `it was said to ${JSON.stringify(said)}`);
    await next.waitFor({ timeout: 8000 });
    await next.click();
    await line.getByText(/going cold/).waitFor({ timeout: 4000 });
    await restingAt(cole);
    // Once the reply is saved, the page must still be on the line that was being read.
    await field.waitFor({ timeout: 12_000 });
    await page.waitForTimeout(1500);
    expect(/going cold/.test(await line.textContent()), `the page went to: ${await line.textContent()}`);
    await lookedAt(cole, false);
    await fits(page);
    await shot('talking-face');
  });
  await step('with that switched off the view leans in on the two of you, and speech goes in a bubble', async () => {
    const lookAt = (on) => read(async (faces) => { (await import('/src/store/settings.ts')).useSettings.getState().setPlayOptions({ faces }); }, on);
    await lookAt(false);
    await notFaced.waitFor({ timeout: 3000 });
    await still();
    await shot('talking');
    const { width, height } = await scene.boundingBox();
    const beside = await page.locator('.play-bubble').count() === 1;
    expect(beside === (width >= 640 && height >= 500), beside ? 'a bubble on a screen with no room for it' : 'no bubble');
    const [chip, tag] = [await page.locator('.play-with').boundingBox(), await person(player).locator('.play-name').boundingBox()];
    expect(tag.y > chip.y + chip.height - 2 || tag.x > chip.x + chip.width, 'the chip lies over your name');
    if (beside) {
      const bubble = await page.locator('.play-bubble').boundingBox();
      const face = await person(cole).boundingBox();
      const over = Math.min(bubble.x + bubble.width, face.x + face.width * 0.68) - Math.max(bubble.x, face.x + face.width * 0.32);
      const down = Math.min(bubble.y + bubble.height, face.y + face.height * 0.14) - Math.max(bubble.y, face.y);
      expect(over < 4 || down < 4, `the bubble covers his face: ${JSON.stringify({ bubble, face })}`);
      expect(bubble.x >= 0 && bubble.x + bubble.width <= DEVICES[size].viewport.width, 'the bubble runs off the screen');
    }
    await fits(page);
    await lookAt(true);
    await faced(cole).waitFor({ timeout: 3000 });
  });
  await step('you step back, and walk where you tap', async () => {
    await field.waitFor({ timeout: 12_000 });
    if (touch) await page.getByRole('button', { name: 'Step back' }).click();
    else {
      await scene.focus().catch(() => undefined);
      await page.keyboard.press('Escape');
    }
    await page.getByRole('group', { name: 'Talking to Cole' }).waitFor({ state: 'detached', timeout: 3000 });
    await still();
    const before = await restingAt(player);
    // Open ground, with nothing lying over it, near the side they are further from. A finger that
    // lands just beside someone counts as tapping them, so it stays well clear of everyone.
    const spot = await page.evaluate((from) => {
      const scene = document.querySelector('.play-scene');
      const box = scene.getBoundingClientRect();
      const right = from < box.x + box.width / 2;
      const taken = [...document.querySelectorAll('.play-scene button, .play-scene [data-over], .play-text button')].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
      const clear = (at) => taken.every((r) => at.x < r.left - 24 || at.x > r.right + 24 || at.y < r.top - 24 || at.y > r.bottom + 24);
      for (let y = 0.94; y > 0.6; y -= 0.03) {
        for (const share of [0.06, 0.1, 0.14, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7]) {
          const at = { x: box.x + box.width * (right ? 1 - share : share), y: box.y + box.height * y };
          const top = document.elementFromPoint(at.x, at.y);
          if (scene.contains(top) && clear(at)) return { ...at, right };
        }
      }
      return null;
    }, before.x);
    expect(spot, 'there is no open ground to tap');
    if (touch) await page.touchscreen.tap(spot.x, spot.y);
    else await page.mouse.click(spot.x, spot.y);
    await page.locator('.play-mark').waitFor({ state: 'attached', timeout: 2000 });
    await page.waitForTimeout(250);
    await shot('walking');
    await still();
    const after = await restingAt(player);
    // The view may have moved along with them.
    expect(Math.abs(after.x - before.x) > 30 || Math.abs(after.x - spot.x) < 60, `you went from ${before.x} to ${after.x}, tapping ${spot.x}`);
  });
  if (!touch) {
    await step('the arrow keys walk you for as long as they are held', async () => {
      const before = await restingAt(player);
      const right = before.x < 700;
      await page.keyboard.down(right ? 'ArrowRight' : 'ArrowLeft');
      await page.waitForTimeout(700);
      await page.keyboard.up(right ? 'ArrowRight' : 'ArrowLeft');
      const after = await restingAt(player);
      const went = Math.abs(after.x - before.x);
      expect(went > 30 && went < 700, `you went ${went}`);
      expect(right === after.x > before.x, 'you went the other way');
    });
  }
  if (size === 'desktop' || size === 'fold8-cover') await step('a page written again is read from its first line, as it comes', async () => {
    const pick = async (item) => {
      await page.getByRole('button', { name: 'Options for this line' }).click();
      await page.getByRole('menuitem', { name: item }).click();
    };
    while (await next.count()) await next.click();
    const old = await line.textContent();
    await page.evaluate(() => Object.assign(window.writer, { gap: 20, hold: '@Cole', reply: '@Ada\n"Out. Both of you, out of my kitchen."\n@Cole\n"She means me as well."\n' }));
    await pick('Rewrite this passage');
    await page.locator('dialog.ui-dialog[open]').getByRole('textbox').fill('She throws them out.');
    await page.locator('dialog.ui-dialog[open]').getByRole('button', { name: 'Rewrite', exact: true }).click();
    await line.getByText(/out of my kitchen/).waitFor({ timeout: 8000 });
    await page.evaluate(() => { window.writer.hold = ''; });
    await next.click({ timeout: 8000 });
    await line.getByText(/She means me as well/).waitFor({ timeout: 4000 });
    await field.waitFor({ timeout: 12_000 });
    await page.waitForTimeout(600);
    expect(/She means me as well/.test(await line.textContent()), `after it was saved the page went to: ${await line.textContent()}`);
    await shot('written-again');
    await pick('Show version 1 of 2');
    await page.waitForTimeout(400);
    while (await next.count()) await next.click();
    expect(await line.textContent() === old, `the version before reads: ${await line.textContent()}`);
    await fits(page);
  });
  await close();
}

/** Whoever speaks, seen up close. */
async function facing(size, ...with_) {
  const { page, step, shot, redrawn, seeded, close, touch, scene, person, line, next, notFaced, lookedAt, still } = await onTheQuay('facing', size, ...with_);
  const { ada, cole } = seeded.ids;
  /** With clips of her, her mouth moves while she says her line. Then it stays shut, and she blinks. */
  const alive = async ({ eyes, mouth }) => {
    // It may have been said by now, so once more from the start.
    await page.getByRole('button', { name: 'Previous line' }).click();
    await next.click();
    const watch = async (part, enough, looks = 60) => {
      const seen = [];
      while (seen.length < looks && !enough(seen)) seen.push(await whiteIn(page, part));
      expect(enough(seen), `saw ${seen.map((w) => w.toFixed(3)).join(' ')}`);
    };
    const both = (seen) => Math.max(...seen) > 0.02 && Math.min(...seen) < 0.012;
    await watch(mouth, both);
    await shot('face-talking');
    await watch(mouth, (seen) => seen.length >= 10 && seen.slice(-10).every((w) => w < 0.012), 150);
    await watch(eyes, both);
    await shot('face-listening');
  };
  await step('whoever speaks is looked in the face, and a tap anywhere reads on', async () => {
    await next.click();
    const at = await lookedAt(ada);
    const { box } = at;
    expect(!(await person(ada).locator('.play-name').evaluate((el) => getComputedStyle(el).opacity !== '0')), 'her name lies over the view');
    await fits(page);
    await shot('face');
    if (size === 'desktop' || size === 'fold8-open') await alive(at);
    // Beside her, and then on him: there is a line to read, and after that none.
    const tap = (x, y) => (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
    await tap(box.x + box.width * 0.05, box.y + box.height * 0.45);
    await line.getByText('Told you. Pay up.').waitFor({ timeout: 3000 });
    const him = await lookedAt(cole);
    await shot('face-next');
    await tap(him.box.x + him.box.width * 0.04, him.box.y + him.box.height * 0.45);
    await notFaced.waitFor({ timeout: 3000 });
    await still();
    expect(await person(cole).isVisible() && await page.locator('.play-exit').count() > 0, 'stepping back does not lead back to him');
    await shot('stepped-back');
  });
  if (size === 'desktop' || size === 'fold8-cover') await step('you can step back from anyone, and nobody is looked at while nobody speaks', async () => {
    await page.getByRole('button', { name: 'Previous line' }).click();
    await lookedAt(ada);
    if (touch) await page.getByRole('button', { name: 'Step back' }).click();
    else await page.keyboard.press('Escape');
    await notFaced.waitFor({ timeout: 3000 });
    // The first line is nobody's.
    await page.getByRole('button', { name: 'Previous line' }).click();
    await page.getByText('The tide is out and the stones are drying.').waitFor({ timeout: 3000 });
    await redrawn(300);
    expect(await scene.getAttribute('data-faced') === null, 'someone is looked in the face while nobody speaks');
  });
  await close();
}

/** People saying their lines aloud. */
async function speaking(size, ...with_) {
  const { page, step, shot, read, service, seeded, close, line, next, lookedAt } = await onTheQuay('speaking', size, ...with_);
  const { ada } = seeded.ids;
  const heard = () => page.evaluate(() => window.heard.map(({ at, seconds }) => ({ at, seconds })));
  /** Until something has been said this many times. */
  const saidTimes = async (n) => {
    await page.waitForFunction((many) => window.heard.length >= many, n, { timeout: 6000 });
    expect((await heard()).length === n, `${(await heard()).length} lines were said, not ${n}`);
  };
  const openSound = async () => {
    await page.getByRole('button', { name: 'Scene', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Voices and sound…' }).click();
    await page.getByRole('heading', { name: 'Voices and sound' }).waitFor({ timeout: 3000 });
  };
  /** What there is to hear of the place: each sound goes by how many seconds it takes to come round. */
  const ROUND = { 27: 'sea', 24: 'wind', 12: 'rain', 21: 'fire', 16: 'night', 53: 'thunder' };
  const placeSounds = async (wanted) => {
    let now = '';
    for (let i = 0; i < 40 && now !== wanted; i++) {
      now = (await page.evaluate(() => window.around.map((sound) => Math.round(sound.seconds)))).map((s) => ROUND[s] ?? s).sort().join(' ');
      if (now !== wanted) await page.waitForTimeout(100);
    }
    expect(now === wanted, `there is "${now}" to hear, not "${wanted}"`);
  };
  await step('nobody says anything until voices are turned on', async () => {
    await next.click();
    await line.getByText(/You came back/).waitFor({ timeout: 3000 });
    await page.waitForTimeout(700);
    expect(service.said.length === 0, 'a line was sent off to be said');
  });
  await step('everyone has a voice that fits, and it can be tried and changed', async () => {
    await openSound();
    await fits(page);
    const hers = page.getByRole('combobox', { name: 'Ada’s voice' });
    const own = await hers.evaluate((el) => el.selectedOptions[0].textContent);
    expect(/^[A-Z][a-z]+, [a-z]/.test(own), `her voice is "${own}"`);
    await page.getByRole('button', { name: 'Listen to Cole' }).click();
    await saidTimes(1);
    expect(service.said[0].model === 'google/gemini-3.8-flash-tts' && service.said[0].input.length > 10, `asked for ${JSON.stringify(service.said[0])}`);
    await hers.selectOption('Kore');
    await page.waitForTimeout(300);
    const kept = await read(async (id) => (await (await import('/src/db.ts')).db.characters.get(id)).voices, ada);
    expect(kept?.['google/gemini-3.8-flash-tts'] === 'Kore', `kept ${JSON.stringify(kept)}`);
    await shot('voices');
  });
  await step('turned on, she says the line that is up, and the next one is made ready meanwhile', async () => {
    await page.getByRole('switch', { name: 'Say their lines aloud' }).click();
    await saidTimes(2);
    await page.getByRole('button', { name: 'Done' }).click();
    const [, hers, his] = await (async () => {
      for (let i = 0; i < 40 && service.said.length < 3; i++) await page.waitForTimeout(100);
      return service.said;
    })();
    expect(/^You came back\./.test(hers.input) && hers.voice === 'Kore' && /a 34-year-old/.test(hers.instructions), `she was asked for as ${JSON.stringify(hers)}`);
    expect(his?.input === 'Told you. Pay up.' && his.voice !== 'Kore', `next came ${JSON.stringify(his)}`);
  });
  if (size === 'desktop') await step('her mouth moves while she is heard, rests while she pauses, and stays shut after', async () => {
    const { mouth } = await lookedAt(ada, false);
    await page.getByRole('button', { name: 'Previous line' }).click();
    await next.click();
    const from = Date.now();
    const open = [];
    while (Date.now() - from < 6500) open.push([(Date.now() - from) / 1000, await whiteIn(page, mouth)]);
    // From open to shut for good and back, as the recording goes. Between two words of a clip it is shut for a moment too.
    const runs = [];
    for (const [at, white] of open) {
      if (white > 0.02) {
        if (runs.length && at - runs.at(-1)[1] < 0.8) runs.at(-1)[1] = at;
        else runs.push([at, at]);
      }
    }
    expect(runs.length === 2, `her mouth moved ${JSON.stringify(runs)} in ${open.map(([at, w]) => `${at.toFixed(1)}:${w.toFixed(3)}`).join(' ')}`);
    await shot('voice-over');
    expect(service.said.length === 3, 'going back to a line cost money again');
  });
  else await step('reading on by itself, the page waits until a line has been said', async () => {
    await page.getByRole('button', { name: 'Previous line' }).click();
    const before = (await heard()).length;
    await page.getByRole('button', { name: 'Read on by itself' }).click();
    await line.getByText('Told you. Pay up.').waitFor({ timeout: 14_000 });
    await saidTimes(before + 2);
    const [hers, his] = (await heard()).slice(-2);
    const between = (his.at - hers.at) / 1000;
    expect(between > hers.seconds && between < hers.seconds + 2.5, `the next line came ${between.toFixed(1)} s after one of ${hers.seconds.toFixed(1)} s`);
    expect(service.said.length === 3, 'going back to a line cost money again');
    await page.getByRole('button', { name: 'Read on by itself' }).click();
  });
  await step('a line the model won’t say is told once, and read in silence', async () => {
    await openSound();
    await page.getByRole('radio', { name: 'ElevenLabs' }).click();
    await page.getByRole('button', { name: 'Done' }).click();
    service.refuse = { status: 403, message: 'Your input was flagged' };
    const before = (await heard()).length;
    await Promise.all([
      // Watched for from the start: on a busy computer it has come and gone by the time both are clicked.
      page.getByText(/ElevenLabs declined this line/).waitFor({ timeout: 12_000 }),
      page.getByRole('button', { name: 'Previous line' }).click().then(() => next.click())
    ]);
    expect(service.said.at(-1).model === 'elevenlabs/eleven-v4-turbo' && !service.said.at(-1).instructions, `asked for ${JSON.stringify(service.said.at(-1))}`);
    await fits(page);
    expect((await heard()).length === before, 'something was heard all the same');
    const on = await read(async () => (await import('/src/store/settings.ts')).useSettings.getState().playOptions.voices);
    expect(on === true, 'one line that is declined switched the voices off');
  });
  await step('the place can be heard when that is wanted, and goes by the weather and the hour', async () => {
    await placeSounds('');
    await openSound();
    await page.getByRole('switch', { name: 'Sound of the place' }).click();
    await fits(page);
    await page.getByRole('slider', { name: 'How loud' }).waitFor();
    await placeSounds('sea wind');
    await shot('place-sound');
    await page.getByRole('button', { name: 'Done' }).click();
    const air = (note, hour) => page.evaluate(async ({ id, change }) => { await (await import('/src/db.ts')).db.episodes.update(id, change); }, {
      id: seeded.episodeId, change: { atmosphereNote: note, clock: hour * 60, liveCanonAtChars: 1e6 }
    });
    await air('Heavy rain on the stones.', 14);
    await placeSounds('rain sea wind');
    await air('A clear night.', 23);
    await placeSounds('night sea wind');
    await openSound();
    await page.getByRole('switch', { name: 'Sound of the place' }).click();
    await placeSounds('');
  });
  await close();
}

/** From place to place, by the ways out and by the map. */
async function going(size, ...with_) {
  const { page, step, shot, read, redrawn, seeded, close, touch, person, line, field, restingAt, settled } = await onTheQuay('going', size, ...with_);
  const { player, ada, cole, wren, quay, office, light } = seeded.ids;
  /** The chapter as it is saved: where it is, who is in it, and how much has been written. */
  const chapter = () => read(async ({ episodeId, people }) => {
    const { db } = await import('/src/db.ts');
    const e = await db.episodes.get(episodeId);
    const at = Object.fromEntries((await db.characters.bulkGet(people)).map((c) => [c.name, c.state.location]));
    return { place: e.locationId, title: e.title, cast: [...e.castIds].sort().join(), turns: await db.turns.where('episodeId').equals(episodeId).count(), at, walked: e.walkedFrom ?? null };
  }, { episodeId: seeded.episodeId, people: [ada, cole, wren] });
  const cast = (...ids) => ids.sort().join();
  const exit = (name) => page.getByRole('button', { name: `Go to ${name}`, exact: true });
  const askedLast = () => page.evaluate(() => window.writer.asked.at(-1));
  let lastLine = '';
  await step('a way out asks who comes along, and whoever is there is walked in on', async () => {
    await field.waitFor({ timeout: 12_000 });
    await settled();
    const before = await chapter();
    lastLine = await read(async (id) => (await (await import('/src/db.ts')).db.turns.where('episodeId').equals(id).sortBy('createdAt')).at(-1).id, seeded.episodeId);
    await exit('The Lighthouse').click();
    const ask = page.getByRole('dialog', { name: 'Go to The Lighthouse' });
    await ask.waitFor({ timeout: 3000 });
    expect(!/Wren/.test(await ask.textContent()), 'it gives away someone you have not met');
    await fits(page);
    await page.waitForTimeout(250);
    await shot('leaving-ask');
    await ask.getByRole('button', { name: 'Cole' }).click();
    await page.evaluate(() => {
      Object.assign(window.writer, { gap: 10, hold: '', reply: '@narration\nThe lamp turns over your heads, and someone is trimming the wick.\n@Wren\n"Mind the stair. It bites."\n' });
    });
    await ask.getByRole('button', { name: 'Go together' }).click();
    await page.waitForTimeout(700);
    await shot('leaving');
    await line.getByText(/^The lamp turns/).waitFor({ timeout: 15_000 });
    await person(wren).waitFor({ state: 'attached', timeout: 8000 });
    await shot('arriving');
    expect(await person(ada).count() === 0 && await person(cole).count() === 1, 'the wrong people came along');
    const cue = await askedLast();
    expect(/has just walked from The Quay to The Lighthouse with Cole\./.test(cue), 'the writer was not told where you came from');
    await field.waitFor({ timeout: 12_000 });
    await settled();
    const after = await chapter();
    expect(after.place === light && after.cast === cast(player, cole, wren) && after.turns === before.turns + 1, JSON.stringify(after));
    expect(after.at.Ada === 'The Quay' && after.at.Cole === 'The Lighthouse', `they are at ${JSON.stringify(after.at)}`);
    await restingAt(player);
    await shot('arrived');
    await fits(page);
  });
  await step('rewinding to before you left brings the place and the people back, and undoing that goes there again', async () => {
    const away = await chapter();
    const rewind = async (undo) => read(async ({ id, undo }) => {
      const { db } = await import('/src/db.ts');
      const engine = await import('/src/ai/engine.ts');
      if (undo) await engine.undoStory(window.rewound);
      else window.rewound = await engine.rewindTo(await db.turns.get(id));
    }, { id: lastLine, undo });
    await rewind(false);
    await person(ada).waitFor({ state: 'attached', timeout: 8000 });
    const back = await chapter();
    expect(back.place === quay && back.title === 'The Quay' && back.cast === cast(player, ada, cole) && !back.walked, JSON.stringify(back));
    expect(!back.at.Cole && !back.at.Ada && back.at.Wren === 'The Lighthouse', `they are at ${JSON.stringify(back.at)}`);
    await rewind(true);
    expect(JSON.stringify(await chapter()) === JSON.stringify(away), `it came back as ${JSON.stringify(await chapter())}`);
    await rewind(false);
    await person(ada).waitFor({ state: 'attached', timeout: 8000 });
    await page.locator('.play-scene[data-ready]').waitFor({ timeout: 8000 });
  });
  await step('an empty place writes nothing, and back home it is as if you never left', async () => {
    const before = await chapter();
    const asked = await page.evaluate(() => window.writer.asked.length);
    await exit('Harbour Office').click();
    await page.getByRole('dialog', { name: 'Go to Harbour Office' }).getByRole('button', { name: 'Go alone' }).click();
    // No pictures of it: the Stage shows, with the way back.
    await page.locator('[data-stage]').waitFor({ timeout: 8000 });
    const outlook = page.locator('[data-stage] p').getByText('A small office with a stove.');
    await outlook.waitFor({ timeout: 4000 });
    await page.waitForTimeout(400);
    await shot('no-pictures');
    expect(await inView(outlook) && await inView(page.locator('[data-stage]').getByRole('button', { name: 'History' })), 'the Stage has no room for its words');
    const there = await chapter();
    expect(there.place === office && there.cast === player && there.turns === before.turns && there.walked, JSON.stringify(there));
    await page.getByRole('group', { name: 'Ways out' }).getByRole('button', { name: 'The Quay' }).click();
    await page.locator('.play-scene[data-ready]').waitFor({ timeout: 10_000 });
    const home = await chapter();
    expect(home.place === quay && home.cast === before.cast && home.turns === before.turns && !home.walked, JSON.stringify(home));
    expect(await page.evaluate(() => window.writer.asked.length) === asked, 'something was written');
    expect(await person(ada).count() === 1 && await person(cole).count() === 1, 'someone is missing');
  });
  const map = page.getByRole('dialog', { name: 'Map' });
  const pin = (id) => map.locator(`[data-place="${id}"]`);
  /** The middle of a pin's photo, once the map has stopped gliding. */
  const pinAt = async (id) => {
    let was = null;
    for (let i = 0; i < 40; i++) {
      const box = await pin(id).locator('.map-pin-photo').boundingBox();
      const now = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      if (was && Math.hypot(now.x - was.x, now.y - was.y) < 0.5) return now;
      was = now;
      await redrawn(100);
    }
    throw new Error('the map never came to rest');
  };
  await step('the map shows every place, and only people you have met', async () => {
    await settled();
    if (touch) await page.getByRole('button', { name: 'Map', exact: true }).tap();
    else {
      await page.evaluate(() => document.activeElement?.blur?.());
      await page.keyboard.press('m');
    }
    await map.waitFor({ timeout: 4000 });
    expect(await map.locator('.map-pin').count() === 3, `${await map.locator('.map-pin').count()} places`);
    expect(await pin(quay).getAttribute('aria-label') === 'The Quay, you are here', await pin(quay).getAttribute('aria-label'));
    expect(!/Wren/.test(await map.textContent()), 'it gives away someone you have not met');
    const { x, y } = await pinAt(quay);
    const [ground, share] = [await map.locator('.map-ground').boundingBox(), await pin(quay).evaluate((el) => [parseFloat(el.style.getPropertyValue('--x')), parseFloat(el.style.getPropertyValue('--y'))])];
    const off = Math.hypot(ground.x + (ground.width * share[0]) / 100 - x, ground.y + (ground.height * share[1]) / 100 - y);
    expect(off < 2, `the pin stands ${off} px beside its spot`);
    expect(await page.evaluate(([px, py]) => !!document.elementFromPoint(px, py)?.closest('[data-here]'), [x, y]), 'something lies over where you are');
    await fits(page);
    await page.waitForTimeout(300);
    await shot('map');
    if (touch) await pin(light).tap();
    else {
      // The arrow keys go from place to place, and Enter goes on to setting off.
      const on = () => page.evaluate(() => document.activeElement?.getAttribute('data-place'));
      for (let i = 0; i < 4 && await on() !== light; i++) {
        const [from, to] = [await pinAt(await on()), await pinAt(light)];
        const [across, down] = [to.x - from.x, to.y - from.y];
        await page.keyboard.press(Math.abs(across) > Math.abs(down) ? (across > 0 ? 'ArrowRight' : 'ArrowLeft') : (down > 0 ? 'ArrowDown' : 'ArrowUp'));
      }
      await map.locator(`[data-place="${light}"][aria-pressed="true"]`).waitFor({ timeout: 2000 });
      await page.keyboard.press('Enter');
      expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-go')), 'Enter did not go on to setting off');
    }
    await map.getByRole('button', { name: 'Go alone' }).waitFor({ timeout: 3000 });
    const there = await pinAt(light);
    expect(await page.evaluate(([px, py]) => !!document.elementFromPoint(px, py)?.closest('.map-pin'), [there.x, there.y]), 'the place you picked is out of view');
    await fits(page);
    await shot('map-picked');
  });
  await step('a place that is moved stays there, the others stay put, and the way to it changes sides', async () => {
    const spots = () => read(async (ids) => (await (await import('/src/db.ts')).db.locations.bulkGet(ids)).map((p) => p.mapAt), [quay, office, light]);
    await map.getByRole('button', { name: 'Map options' }).click();
    await page.getByRole('menuitem', { name: 'Move places…' }).click();
    // With where you are in the middle, there is room to both sides of it.
    await pin(quay).click();
    const [home, from, room] = [await pinAt(quay), await pinAt(light), await pinAt(office)];
    // To the other side of where you are.
    const to = { x: home.x + (from.x > home.x ? -70 : 70), y: home.y - 60 };
    const box = await map.locator('.map-view').boundingBox();
    expect(to.x > box.x && to.x < box.x + box.width, 'the other side is out of view');
    if (touch) {
      const drag = (type, p) => pin(light).dispatchEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1, clientX: p.x, clientY: p.y, bubbles: true });
      await pin(light).evaluate((el) => { el.setPointerCapture = () => undefined; });
      await drag('pointerdown', from);
      await drag('pointermove', { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
      await drag('pointermove', to);
      await drag('pointerup', to);
    } else {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
      await page.mouse.move(to.x, to.y, { steps: 4 });
      await page.mouse.up();
    }
    await page.waitForTimeout(400);
    const now = await pinAt(light);
    expect(Math.hypot(now.x - to.x, now.y - to.y) < 4, `it went to ${JSON.stringify(now)}, not ${JSON.stringify(to)}`);
    const still = await pinAt(office);
    expect(Math.hypot(still.x - room.x, still.y - room.y) < 2, 'another place moved too');
    expect((await spots()).every(Boolean), JSON.stringify(await spots()));
    await shot('map-moving');
    await map.getByRole('button', { name: 'Done' }).click();
    await map.getByRole('button', { name: 'Close the map' }).click();
    await map.waitFor({ state: 'detached', timeout: 3000 });
    const side = to.x > home.x ? 'right' : 'left';
    await page.locator(`.play-exits[data-side="${side}"] [data-exit="${light}"]`).waitFor({ timeout: 4000 });
  });
  await step('you go from the map straight to the place', async () => {
    await page.evaluate(() => { Object.assign(window.writer, { gap: 5, hold: '', reply: '@narration\nThe tower hums in the wind.\n@Wren\n"Shut the door."\n' }); });
    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await pin(light).click();
    await map.getByRole('button', { name: 'Go alone' }).click();
    await map.waitFor({ state: 'detached', timeout: 3000 });
    await line.getByText(/^The tower hums/).waitFor({ timeout: 15_000 });
    expect((await chapter()).place === light, 'you are somewhere else');
  });
  await close();
}

/** Someone who isn't there: a voice on the phone, and then on the quay. */
async function calling(size, ...with_) {
  const { page, step, shot, read, settled, seeded, close, person, line, next } = await onTheQuay('calling', size, ...with_);
  const { wren } = seeded.ids;
  const goesOn = async (now, reply, first) => {
    await page.evaluate((w) => { Object.assign(window.writer, w); }, { reply, people: [{ name: 'Wren', now }] });
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await line.getByText(first).waitFor();
    await settled();
    await next.click();
  };
  const isCast = () => read(async ({ id, who }) => (await (await import('/src/db.ts')).db.episodes.get(id)).castIds.includes(who), { id: seeded.episodeId, who: wren });

  await step('a voice on the phone comes with their photo, and they are not there', async () => {
    await read(async (id) => {
      const { standInFace } = await import('/src/eval/playStandIns.ts');
      await (await import('/src/db.ts')).db.characters.update(id, { portrait: standInFace({ coat: '#c79a2c', legs: '#4a4f58', hair: '#e8e6e1', skin: '#e4b493' }) });
    }, wren);
    await goesOn('phone', '@narration\nThe phone in the call box rings.\n@Wren\n"Fog by six. Are you still down there?"\n', /^The phone in/);
    await line.getByText(/Fog by six/).waitFor();
    expect(await line.locator('.play-plate img').isVisible(), 'their photo is not by their words');
    expect(await line.locator('.play-speaker').textContent() === 'Wren', 'it does not say who is talking');
    expect(await person(wren).count() === 0 && !await isCast(), 'they walked in');
    await page.waitForTimeout(500);
    await fits(page);
    const over = await page.evaluate(() => {
      const photo = document.querySelector('.play-line .play-plate').getBoundingClientRect();
      return [...document.querySelectorAll('.play-exit span')].map((el) => el.getBoundingClientRect()).some((r) => r.left < photo.right && r.right > photo.left && r.top < photo.bottom && r.bottom > photo.top);
    });
    expect(!over, 'their photo lies over a way out');
    await shot('phone');
  });
  await step('when they come by they are there', async () => {
    await goesOn('here', '@narration\nBoots come along the wet stone.\n@Wren\n"You never picked up, so I came down."\n', /^Boots come/);
    await line.getByText(/so I came down/).waitFor();
    await person(wren).waitFor({ state: 'attached', timeout: 8000 });
    expect(await isCast(), 'they are not in the scene');
    await page.waitForTimeout(1500);
    await fits(page);
    await shot('there');
  });
  await close();
}

/** A scene that turns intimate, told and pictured with everybody in their coats. */
async function closeUps(size, browser, base, art, clip) {
  const at = await open(browser, base, `close:${size}`, DEVICES[size], art, clip, { playBeta: true, layout: 'play', pictures: true, mature: true });
  const { page, step, shot, read, redrawn, service, seeded } = at;
  const { ada } = seeded.ids;
  const line = page.locator('.play-line');
  const next = page.getByRole('button', { name: 'Next line' });
  const picture = page.locator('.play-close-picture');
  const dim = page.locator('.play-dim[data-on]');
  const making = page.getByRole('status').filter({ hasText: 'Picturing this moment…' });
  const menu = async (item) => {
    await page.getByRole('button', { name: 'Scene', exact: true }).click();
    await page.getByRole('menuitem', { name: item }).waitFor();
    await menuFits(page);
    await page.getByRole('menuitem', { name: item }).click();
  };
  const made = () => service.asked.filter((a) => a === 'close').length;
  const kept = () => read(async (id) => {
    const { db } = await import('/src/db.ts');
    const last = (await db.turns.where('episodeId').equals(id).sortBy('createdAt')).at(-1).id;
    return ((await db.episodes.get(id)).illustrations ?? []).map(({ closeUp, auto, afterTurnId }) => ({ closeUp, auto, last: afterTurnId === last }));
  }, seeded.episodeId);
  const until = async (what, fn) => {
    for (let i = 0; i < 80; i++) {
      if (await fn()) return;
      await page.waitForTimeout(100);
    }
    throw new Error(what);
  };
  const settled = () => read(async () => (await import('/src/ai/engine.ts')).waitForPostTurn());
  /** The story goes on with this, and it is read to the end when `through`. */
  const goesOn = async (reply, first, through = true) => {
    await page.evaluate((r) => { Object.assign(window.writer, { gap: 0, hold: '', reply: r }); }, reply);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await line.getByText(first).waitFor();
    await page.locator('.play-field').waitFor();
    await settled();
    for (let i = 0; through && i < 6 && await next.count(); i++) await next.click();
  };
  const CLOSER = '@narration\nAda unbuttons her coat by the stove.\n@Ada\n"It is warm in here."\n@narration\nThe lamplight is soft on her bare shoulders, and your hand rests at her waist.\n';
  const QUIET = '@narration\nThe kettle ticks as it cools.\n@Cole\n"Rain by morning."\n';

  await step('a moment that turns intimate is pictured by itself, once, and shows when you have read that far', async () => {
    await page.locator('.play-scene[data-ready]').waitFor({ timeout: 15_000 });
    await goesOn(QUIET, /^The kettle ticks/);
    expect(made() === 0 && await dim.count() === 0, 'an ordinary reply was pictured');
    await goesOn(CLOSER, /^Ada unbuttons/, false);
    await until('it was never pictured', async () => (await kept()).length === 1);
    expect(await picture.count() === 0 && await dim.count() === 0, 'it shows before you have read that far');
    await next.click();
    await next.click();
    await picture.waitFor();
    await page.waitForTimeout(900);
    expect(JSON.stringify(await kept()) === JSON.stringify([{ closeUp: true, last: true }]) && made() === 1, `${made()} made, kept ${JSON.stringify(await kept())}`);
    expect(/lamplight/.test(await line.textContent()) && await page.locator('.play-bubble').count() === 0, 'the words are not along the bottom');
    expect(!(await page.locator('.play-name').first().isVisible()) && await page.locator('.play-exit').count() === 0, 'names or ways out lie over it');
    const [over, scene] = [await page.locator('.play-close').boundingBox(), await page.locator('.play-scene').boundingBox()];
    expect(Math.abs(over.width - scene.width) < 2 && Math.abs(over.height - scene.height) < 2, 'it does not fill the scene');
    await fits(page);
    await shot('close-up');
  });
  await step('a tap on it reads on, and you can go back to the scene and to it again', async () => {
    await page.getByRole('button', { name: 'Previous line' }).click();
    await line.getByText(/It is warm/).waitFor();
    expect(await picture.count() === 1, 'reading back took it away');
    await page.locator('.play-close').click({ position: { x: 40, y: 90 } });
    await line.getByText(/lamplight/).waitFor();
    await page.getByRole('button', { name: 'Back to the scene' }).click();
    await picture.waitFor({ state: 'detached' });
    // The scene leans in on the two of you.
    expect(await dim.count() === 1, 'the scene did not close in');
    await redrawn(1500);
    await shot('leaning-in');
    await fits(page);
    await menu('Show the picture');
    await picture.waitFor();
    await page.keyboard.press('Escape');
    await picture.waitFor({ state: 'detached' });
  });
  await step('it can be deleted, stopped while it is made, and made again', async () => {
    await menu('Delete the picture…');
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await until('it is still there', async () => (await kept()).length === 0);
    let go = () => {};
    service.hold = new Promise((r) => { go = r; });
    await menu('Picture this moment');
    await making.waitFor();
    await redrawn(400);
    await fits(page);
    await shot('making');
    await making.getByRole('button', { name: 'Stop' }).click();
    await making.waitFor({ state: 'detached' });
    go();
    service.hold = null;
    await page.waitForTimeout(500);
    expect((await kept()).length === 0 && await picture.count() === 0, 'it came although it was stopped');
    await menu('Picture this moment');
    await picture.waitFor();
    expect((await kept()).length === 1, JSON.stringify(await kept()));
  });
  await step('it goes when the moment has passed, and none comes with someone young there', async () => {
    const before = made();
    await goesOn(QUIET, /^The kettle ticks/);
    expect(await picture.count() === 1, 'one quiet reply ended it');
    await goesOn(QUIET, /^The kettle ticks/);
    await picture.waitFor({ state: 'detached' });
    expect(await dim.count() === 0, 'the view stayed close');
    const guests = (list) => read(async ({ id, list: now }) => { await (await import('/src/db.ts')).db.episodes.update(id, { guests: now }); }, { id: seeded.episodeId, list });
    await guests([{ id: 'pip', name: 'Pip', brief: 'a boy of twelve who sells papers' }]);
    await goesOn(CLOSER, /^Ada unbuttons/);
    await page.waitForTimeout(600);
    expect(made() === before && await dim.count() === 0 && await picture.count() === 0, 'it was pictured, or the view closed in');
    await menu('Picture this moment');
    await page.getByText('Couldn’t picture that moment. Someone here, or spoken of, may be under 18.').waitFor();
    expect(made() === before, 'it was sent for');
    await guests([]);
    // Nor when what it would show has someone young in it.
    await page.evaluate(() => { window.writer.drawn = 'Ada and Rowan stand close together by a stove, and Pip, 12, watches.'; });
    await menu('Picture this moment');
    await making.waitFor({ state: 'detached' });
    await page.waitForTimeout(300);
    expect(made() === before && (await kept()).length === 1, 'it was sent for with a child in the picture');
  });
  await step('every card has to say 18 or over, and its switch turns it off', async () => {
    await read(async (id) => { await (await import('/src/db.ts')).db.characters.update(id, { age: '' }); }, ada);
    await dim.waitFor({ state: 'detached' });
    await menu(/^Pictures/);
    const sheet = page.locator('.sheet-panel');
    await sheet.getByText(/None while Ada is here/).waitFor();
    await shot('switch');
    await sheet.getByRole('switch', { name: 'Close-ups' }).click();
    await sheet.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Scene', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Adjust the view…' }).waitFor();
    expect(await page.getByRole('menuitem', { name: /this moment/ }).count() === 0, 'it is offered although it is off');
    await page.keyboard.press('Escape');
  });
  await at.close();
}

// ---------- running them ----------

const names = Object.keys(GROUPS).filter((n) => ONLY.length === 0 || ONLY.some((o) => n.startsWith(o)));
let stopServer = () => {};
const giveUp = setTimeout(() => {
  console.log('Gave up after 5 minutes.');
  stopServer();
  process.exit(1);
}, 300_000);
giveUp.unref();
try {
  await withPlayBrowser({ port: PORT, onStop: (stop) => { stopServer = stop; } }, async (browser, base) => {
    const page = await browser.newPage();
    await page.goto(base);
    const art = await page.evaluate(answers);
    await page.close();
    const [clip, listen, talk, idle] = await Promise.all([art.frames, art.listen, art.talk, art.idle].map((frames) => clipFromFrames(frames)));
    if (!clip) throw new Error('No ffmpeg for the stand-in clip: run "npx playwright install ffmpeg".');
    art.faces = { listen: listen.toString('base64'), talk: talk.toString('base64') };
    art.atEase = idle.toString('base64');
    const waiting = [...names];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let name = waiting.shift(); name; name = waiting.shift()) {
        await GROUPS[name](browser, base, art, clip).catch((e) => {
          results.push({ name: `[${name}] could not finish`, ok: false, error: String(e?.message ?? e).split('\n')[0] });
        });
      }
    }));
  });
} catch (e) {
  results.push({ name: 'setup', ok: false, error: String(e?.message ?? e) });
}
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n      ${r.error}`}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
