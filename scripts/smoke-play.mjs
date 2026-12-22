/**
 * Play in the running app, with pictures drawn in code and a stand-in for the picture service, so
 * nothing here costs money.
 *
 *   npm run smoke:play
 *   SMOKE_ONLY=making,playing:phone npm run smoke:play   # some of the groups below
 *   SMOKE_SHOTS=dir npm run smoke:play                   # also save screenshots to dir
 *   SMOKE_VERBOSE=1 npm run smoke:play                   # each step as it runs, and longer errors
 *
 * Each group has a browser profile of its own, so they run side by side.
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

const DESKTOP = { viewport: { width: 1280, height: 860 } };
const DEVICES = {
  desktop: DESKTOP,
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  fold: { viewport: { width: 884, height: 1104 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
};

// ---------- what runs in the page ----------

/** A small world: a quay with an office on it and a lighthouse close by, and four people. */
async function seed({ playBeta, layout, pictures, clip }) {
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
  const episode = await db.episodes.where('worldId').equals(world.id).first();
  const player = await db.characters.where('worldId').equals(world.id).first();
  await db.characters.update(player.id, { name: 'Rowan', age: '30', appearance: 'Grey coat, brown hair, 1.72 m.' });
  const person = (name, o) => emptyCharacter(world.id, { name, ...o });
  const ada = person('Ada', { role: 'registrar', age: '34', hue: 200, appearance: 'Tall, silver streak in black hair, long grey coat.' });
  const cole = person('Cole', { role: 'fisherman', age: '46', hue: 30, appearance: 'Broad, 1.9 m, brown beard.' });
  const wren = person('Wren', { role: 'keeper', age: '52', hue: 120, appearance: 'Short, white hair, oilskin.' });
  const quay = emptyLocation(world.id, { name: 'The Quay', summary: 'A cobbled quayside.', atmosphere: 'Wet stone.' });
  const office = emptyLocation(world.id, { name: 'Harbour Office', summary: 'A small office with a stove.', parentId: quay.id });
  const light = emptyLocation(world.id, { name: 'The Lighthouse', summary: 'A white tower on the point.' });
  Object.assign(wren.state, { location: 'The Lighthouse' });
  await db.locations.bulkAdd([{ ...quay, nearIds: [light.id] }, office, light]);
  await db.characters.bulkAdd([ada, cole, wren]);
  await db.episodes.update(episode.id, { castIds: [player.id, ada.id, cole.id], locationId: quay.id, location: 'The Quay' });
  let t = Date.now() - 60_000;
  const base = { episodeId: episode.id, worldId: world.id };
  const say = (who, text) => ({ role: 'character', text, speakerId: who.id, kind: 'cast', name: who.name });
  const beats = [{ role: 'narrator', text: 'The tide is out and the stones are drying.' }, say(ada, '"You came back."'), say(cole, '"Told you. Pay up."')];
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
    }
    if (clip) keep('walk', player.id, await toBlob(`data:video/webm;base64,${clip}`), S.STAND_IN_WALK);
    await db.sceneArt.bulkAdd(rows);
  }
  useApp.setState({ layout });
  useApp.getState().openWorld(world.id);
  return { worldId: world.id, episodeId: episode.id, ids: { player: player.id, ada: ada.id, cole: cole.id, wren: wren.id, quay: quay.id, office: office.id, light: light.id } };
}

/** The answers the stand-in service gives: a place, its night, a railing, and someone full length. */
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
  return {
    place: S.standInPlace(false), night: S.standInPlace(true), front: S.standInFront(), person: canvas.toDataURL('image/webp', 0.92),
    frames: S.standInWalkFrames(look)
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

/** Answers for openrouter.ai, and a list of what was asked. Nothing leaves this computer. */
async function standInService(context, art, clip) {
  const asked = [];
  const service = { asked, refuse: null };
  await context.route('https://openrouter.ai/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/v1', '');
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
    if (request.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
    }
    if (path === '/images/models') return json({ data: [SEEDREAM] });
    if (path.endsWith('/endpoints')) return json({ endpoints: [{ pricing: RATES }] });
    if (path === '/videos/models') return json({ data: [VEO] });
    if (path === '/images') {
      const { prompt } = JSON.parse(request.postData() || '{}');
      const what = /same picture at night/.test(prompt) ? 'night' : /foreground layer/.test(prompt) ? 'front' : /very wide picture/.test(prompt) ? 'place' : 'person';
      asked.push(what);
      if (service.refuse) return json({ error: { message: service.refuse.message } }, service.refuse.status);
      const [head, data] = art[what].split(',');
      return json({ data: [{ b64_json: data, media_type: head.slice(5, head.indexOf(';')) }], usage: { cost: 0.03 } });
    }
    if (path === '/videos') {
      asked.push('clip');
      return json({ id: 'job' });
    }
    if (path === '/videos/job') return json({ status: 'completed', unsigned_urls: ['https://openrouter.ai/api/v1/videos/job/content'], usage: { cost: 0.12 } });
    if (path === '/videos/job/content') return route.fulfill({ contentType: 'video/webm', headers: { 'Access-Control-Allow-Origin': '*' }, body: clip });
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
  if (init) await context.addInitScript(init);
  const service = await standInService(context, art, clip);
  const page = await context.newPage();
  const errors = [];
  const loaded = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('request', (r) => loaded.push(r.url()));
  await page.goto(base);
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
  const close = async () => {
    await step('no page errors', async () => {
      // The refusals are the stand-in's own: the browser logs every one.
      const serious = errors.filter((e) => !/favicon|manifest|service worker|sw\.js|workbox|status of 402/i.test(e));
      if (serious.length) throw new Error(serious.slice(0, 3).join(' | '));
    });
    await context.close();
  };
  return { page, context, service, seeded, step, shot, read, close, loaded, errors };
}

const keptKinds = async (worldId) => {
  const { db } = await import('/src/db.ts');
  return (await db.sceneArt.where('worldId').equals(worldId).toArray()).map((r) => r.id).sort();
};
const expect = (ok, what) => { if (!ok) throw new Error(what); };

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
      // The place 0.043, night 0.043, front 0.028, three people at 0.028 + 0.036 + 0.12.
      await page.getByText('about $0.67').waitFor({ timeout: 8000 });
      expect(service.asked.length === 0, `something was made without asking: ${service.asked}`);
      await shot('bar');
    });
    await step('a refused picture says why and can be tried again', async () => {
      service.refuse = { status: 402, message: 'Insufficient credits' };
      await page.getByRole('button', { name: 'Make 9 pictures' }).click();
      await page.getByText(/^Couldn’t make /).waitFor({ timeout: 8000 });
      await page.waitForTimeout(400);
      expect(service.asked.length <= 3, `kept asking after an empty balance: ${service.asked}`);
      service.refuse = null;
      await page.getByRole('button', { name: 'Dismiss' }).click();
    });
    await step('the sheet lists everyone, and walking clips can be left out', async () => {
      await page.getByRole('button', { name: 'Choose…' }).click();
      await page.getByRole('heading', { name: 'Pictures for Play' }).waitFor({ timeout: 4000 });
      await page.getByText('Rowan (you)').waitFor();
      await page.getByText('The Lighthouse').waitFor();
      await page.getByRole('switch', { name: 'Walking clips' }).click();
      await page.getByRole('button', { name: 'Make what’s missing here (6)' }).waitFor({ timeout: 4000 });
      await page.waitForTimeout(400);
      await shot('sheet');
    });
    await step('it makes them all, each from the one before, and keeps them', async () => {
      service.asked.length = 0;
      await page.getByRole('button', { name: 'Make what’s missing here (6)' }).click();
      await page.getByText('Has day, night, foreground').waitFor({ timeout: 20_000 });
      await page.waitForFunction(() => document.querySelectorAll('.sheet-panel [aria-label^="Pictures of"]').length > 0
        && !/Being made/.test(document.querySelector('.sheet-panel')?.textContent ?? ''), null, { timeout: 20_000 });
      const { quay, player, ada, cole } = seeded.ids;
      expect((await kept()).join() === [`front:${quay}`, `night:${quay}`, `place:${quay}`, ...[player, ada, cole].map((id) => `standing:${id}`)].sort().join(), `kept ${await kept()}`);
      expect(service.asked.filter((a) => a === 'person').length === 3, `asked for ${service.asked}`);
    });
    await step('a walking clip is made for one person from their menu', async () => {
      await page.getByRole('switch', { name: 'Walking clips' }).click();
      await page.getByRole('button', { name: 'Pictures of Ada' }).click();
      await page.getByRole('menuitem', { name: 'Make the rest' }).click();
      await page.getByText('Has standing, walking').waitFor({ timeout: 25_000 });
      const row = await read(async (id) => {
        const { db } = await import('/src/db.ts');
        const r = await db.sceneArt.get(`walk:${id}`);
        return { type: r.blob.type, body: r.body, backing: r.backing, pace: r.pace, cost: r.cost };
      }, seeded.ids.ada);
      expect(row.type === 'video/webm' && row.body.bottom > 0.85 && row.backing[1] > 0.5 && row.cost === 0.12, JSON.stringify(row));
    });
    await step('a world file carries the pictures, and a copy of it brings them back', async () => {
      const out = await read(async (worldId) => {
        const { db, exportWorld, importWorlds, deleteWorld } = await import('/src/db.ts');
        const plain = await exportWorld(worldId);
        const file = JSON.parse(JSON.stringify(await exportWorld(worldId, { withClips: true })));
        const before = (await db.sceneArt.toArray()).length;
        await deleteWorld(worldId);
        const gone = (await db.sceneArt.toArray()).length;
        await importWorlds([file]);
        const back = await db.sceneArt.where('worldId').equals(worldId).toArray();
        return { synced: 'sceneArt' in plain, before, gone, back: back.length, sizes: back.every((r) => r.blob.size > 500), feet: back.filter((r) => r.kind === 'standing').every((r) => r.feet) };
      }, seeded.worldId);
      expect(!out.synced && out.before === 8 && out.gone === 0 && out.back === 8 && out.sizes && out.feet, JSON.stringify(out));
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
  }
};

// ---------- running them ----------

const names = Object.keys(GROUPS).filter((n) => ONLY.length === 0 || ONLY.some((o) => n === o || n.startsWith(`${o}:`)));
let stopServer = () => {};
const giveUp = setTimeout(() => {
  console.log('Gave up after 150 s.');
  stopServer();
  process.exit(1);
}, 150_000);
giveUp.unref();
try {
  await withPlayBrowser({ port: PORT, onStop: (stop) => { stopServer = stop; } }, async (browser, base) => {
    const page = await browser.newPage();
    await page.goto(base);
    const art = await page.evaluate(answers);
    await page.close();
    const clip = await clipFromFrames(art.frames);
    if (!clip) throw new Error('No ffmpeg for the stand-in clip: run "npx playwright install ffmpeg".');
    await Promise.all(names.map((name) => GROUPS[name](browser, base, art, clip).catch((e) => {
      results.push({ name: `[${name}] could not finish`, ok: false, error: String(e?.message ?? e).split('\n')[0] });
    })));
  });
} catch (e) {
  results.push({ name: 'setup', ok: false, error: String(e?.message ?? e) });
}
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n      ${r.error}`}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
