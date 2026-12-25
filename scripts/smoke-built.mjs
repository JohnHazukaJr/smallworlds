/**
 * Play in the built app, as it is on the site: with its security policy and the copy kept for
 * offline, which the dev server has neither of. Costs nothing.
 *
 *   npm run build && npm run smoke:built
 *   SMOKE_BROWSER="C:/…/brave.exe" npm run smoke:built   # in a browser people really use
 *   SMOKE_SHOTS=dir npm run smoke:built                  # also save screenshots of files and backups to dir
 *
 * The site stands behind a sign-in. When that runs out, every request is sent on to a sign-in page
 * on another site, while the offline copy goes on opening. And when a new version comes out, the
 * offline copy is replaced behind whatever page is open. A small server here does both.
 */
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { chromium } from 'playwright';

const DIST = process.env.SMOKE_DIST || 'dist';
if (!existsSync(join(DIST, 'index.html'))) {
  console.log('Nothing is built yet: run "npm run build" first.');
  process.exit(1);
}
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json'
};
/** The headers the host adds, from the file it reads them from. */
const HEADERS = readFileSync(join(DIST, '_headers'), 'utf8').split(/\r?\n/).filter((l) => /^\s+\S+:/.test(l))
  .map((l) => { const at = l.indexOf(':'); return [l.slice(0, at).trim(), l.slice(at + 1).trim()]; })
  .filter(([name]) => name !== 'Strict-Transport-Security');

/** The code's file names, which every new version changes. */
const CODE = readdirSync(join(DIST, 'assets')).filter((f) => f.endsWith('.js'));
const LATER = '-later';
const later = (file) => file.replace(/\.js$/, `${LATER}.js`);
/** The same files as the next version would have them: the code under other names. */
const asNextVersion = (text) => CODE.reduce((t, f) => t.replaceAll(f, later(f)), text).replaceAll('revision:"', 'revision:"later-');

/** The host: a missing file is answered with the start page. `signedIn` false sends everyone away. */
async function host({ withoutPlay = false } = {}) {
  const state = { signedIn: true, nextVersion: false };
  const server = createServer((req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^[\\/]+/, '');
    if (!state.signedIn) {
      res.writeHead(302, { location: `http://127.0.0.1:${server.address().port}/sign-in` });
      return res.end();
    }
    // Each version has its own code files, and only those.
    const isCode = /^assets[\\/].*\.js$/.test(path);
    const gone = (withoutPlay && /PlayView-.*\.js$/.test(path)) || (isCode && path.includes(LATER) !== state.nextVersion);
    const file = join(DIST, path.replace(LATER, ''));
    const found = path && !path.startsWith('..') && !gone && extname(path) && existsSync(file) ? file : join(DIST, 'index.html');
    for (const [name, value] of HEADERS) res.setHeader(name, value);
    res.setHeader('content-type', TYPES[extname(found)] ?? 'application/octet-stream');
    let body = readFileSync(found);
    // An offline copy from before Play was in it.
    if (withoutPlay && path === 'sw.js') body = body.toString().replace(/\{[^{}]*PlayView-[^{}]*\},?/g, '');
    if (state.nextVersion && /\.(?:js|html)$/.test(found)) body = asNextVersion(body.toString());
    res.end(body);
  });
  await new Promise((r) => { server.listen(0, r); });
  return { state, base: `http://localhost:${server.address().port}/`, close: () => { server.closeAllConnections(); server.close(); } };
}

// ---------- a world with pictures ----------

/** A place and two people, painted in the page: only the right shapes. */
function paint() {
  const board = (w, h) => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    return [canvas, canvas.getContext('2d')];
  };
  const [place, g] = board(1400, 600);
  g.fillStyle = '#a9bac6';
  g.fillRect(0, 0, 1400, 600);
  g.fillStyle = '#6f6a62';
  g.fillRect(0, 380, 1400, 220);
  const [person, p] = board(300, 900);
  p.fillStyle = '#4a5a6e';
  p.fillRect(60, 0, 180, 900);
  return { place: place.toDataURL('image/jpeg'), person: person.toDataURL('image/webp') };
}

function worldFile(art) {
  const at = Date.now();
  const row = { worldId: 'w', createdAt: at };
  const card = (id, name, isPlayer) => ({
    ...row, id, name, isPlayer, role: '', aliases: [], hue: 100, selfTag: false, portrait: null, portraits: [], age: '34', appearance: 'Tall.',
    mannerisms: '', backstory: '', summary: '', speechStyle: '', exampleLines: [], traits: '', desires: '', fears: '', flaws: '', secrets: '',
    mustNotKnow: '', relationships: [], anchors: [], customInstructions: '', state: { goal: '', emotion: '', location: '', condition: '' }, updatedAt: at
  });
  const picture = (kind, ownerId, data, notes = {}) => ({ kind, ownerId, model: 'drawn', createdAt: at, data, ...notes });
  return {
    format: 'small-worlds-world', version: 1, exportedAt: at,
    world: {
      id: 'w', title: 'Smoke Quay', line: 'Fog and debts.', bible: 'A harbour town.', hue: 200, visibility: 'private', ai: { pov: 'second', mature: false, contentNotes: '' },
      storyStance: 'longform', proseModel: null, utilityModel: null, imageModel: null, activeSeasonId: 's',
      calendar: { currentDay: 1, system: '', weekdays: ['Mon'], dayOneWeekday: 0, episodeAdvanceDays: 1, months: ['Jan'], monthLengths: [31], yearOne: 1, dayOneMonth: 0, dayOneDate: 1 },
      calendarEventPrefs: { enabled: true, aiSeedOnSeasonStart: false, defaultVisibility: 'title' }, createdAt: at, updatedAt: at
    },
    seasons: [{ ...row, id: 's', number: 1, title: '', premise: 'Debts come due.', timeGap: null, bible: null, status: 'active' }],
    episodes: [{ ...row, id: 'e', seasonId: 's', number: 1, title: '', location: 'The Quay', locationId: 'quay', castIds: ['me', 'ada'], storyDay: 1, storyDayEnd: null, dateNote: null, status: 'active' }],
    turns: [{ ...row, id: 't', episodeId: 'e', role: 'narrator', mode: null, text: 'The tide is out.' }],
    characters: [card('me', 'Rowan', true), card('ada', 'Ada', false)],
    locations: [{ ...row, id: 'quay', name: 'The Quay', tagline: '', hue: 20, summary: 'A quayside.', atmosphere: '', features: '', history: '', inhabitants: '', rules: [], secrets: '', currentState: '', customInstructions: '', updatedAt: at }],
    continuity: [], threads: [], wraps: [],
    sceneArt: [picture('place', 'quay', art.place), ...['me', 'ada'].map((id) => picture('standing', id, art.person, { feet: { x: 0.5, w: 0.5 } }))]
  };
}

// ---------- the checks ----------

const results = [];

/** The app on a host of its own, opened once so the offline copy is there, then with the world in it. */
async function check(name, browser, options, run) {
  const site = await host(options);
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const problems = [];
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    // Being refused the sign-in page as code is the very thing some of these try out.
    page.on('console', (m) => { if (/Content Security Policy/i.test(m.text()) && !m.text().includes('/sign-in')) problems.push(m.text()); });
    page.on('pageerror', (e) => problems.push(e.message));
    await page.addInitScript(() => {
      if (localStorage.getItem('small-worlds-settings')) return;
      localStorage.setItem('small-worlds-settings', JSON.stringify({ state: { providers: [], playBeta: true }, version: 0 }));
      localStorage.setItem('small-worlds-app', JSON.stringify({ state: { layout: 'stage' }, version: 0 }));
    });
    await page.goto(site.base);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const file = worldFile(await page.evaluate(paint));
    await page.locator('input[type=file]').first().setInputFiles({ name: 'w.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
    await page.locator('[data-stage]').waitFor();
    await run(page, site, async () => { await page.getByRole('button', { name: 'Play', exact: true }).click(); });
    if (problems.length) throw new Error(problems[0]);
    results.push({ name, ok: true });
  } catch (e) {
    results.push({ name, ok: false, error: [String(e?.message ?? e).split('\n')[0], ...problems].join(' / ').slice(0, 500) });
  } finally {
    await context.close();
    site.close();
  }
}

/** From the shelf into the story. */
const openWorld = (page) => page.getByRole('button', { name: 'Open Smoke Quay' }).click();
const runs = (page) => page.evaluate(() => document.querySelector('script[type="module"][src]').getAttribute('src'));

const shot = async (page, name) => {
  if (process.env.SMOKE_SHOTS) await page.screenshot({ path: join(process.env.SMOKE_SHOTS, `${name}.png`) });
};

const drawn = async (page) => {
  await page.locator('.play-canvas').waitFor();
  await page.locator('[data-person="ada"]').waitFor();
};

const giveUp = setTimeout(() => { console.log('Gave up after 90 s.'); process.exit(1); }, 90_000);
giveUp.unref();
const browser = await chromium.launch({
  executablePath: process.env.SMOKE_BROWSER || undefined,
  args: process.platform === 'win32' ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
});
try {
  await Promise.all([
    check('Play draws the scene', browser, {}, async (page, _site, play) => {
      await play();
      await drawn(page);
    }),
    check('the sounds of a place are made in the background, from the offline copy too', browser, {}, async (page, site, play) => {
      await page.evaluate(() => {
        window.around = [];
        const real = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function start(...rest) {
          window.around.push(Math.round(this.buffer.duration));
          return real.apply(this, rest);
        };
      });
      await play();
      await drawn(page);
      site.state.signedIn = false;
      await page.getByRole('button', { name: 'Scene', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Voices and sound…' }).click();
      await page.getByRole('switch', { name: 'Sound of the place' }).click();
      // The sea and the wind.
      await page.waitForFunction(() => window.around.length >= 2);
    }),
    check('a world saved from the shelf opens again, pictures and all, with a passphrase', browser, {}, async (page, _site, play) => {
      const passphrase = 'fog over the quay';
      const more = async (item) => {
        await page.getByRole('button', { name: 'More for Smoke Quay' }).click();
        await page.getByRole('menuitem', { name: item }).click();
      };
      await page.getByRole('button', { name: 'Worlds', exact: true }).click();
      await page.setViewportSize({ width: 416, height: 657 });
      await more('Export');
      await page.getByRole('radio', { name: 'Only pictures and clips' }).click();
      await page.getByText('The story there stays as it is.').waitFor();
      await shot(page, 'export-pictures');
      await page.getByRole('radio', { name: 'The whole world' }).click();
      await page.getByPlaceholder('passphrase', { exact: true }).fill(passphrase);
      await page.getByPlaceholder('repeat the passphrase').fill(passphrase);
      await shot(page, 'export-world');
      const saving = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Export', exact: true }).click();
      const saved = await saving;
      if (saved.suggestedFilename() !== 'smoke-quay.smallworlds.enc.zip') throw new Error(`it was called ${saved.suggestedFilename()}`);
      const path = await saved.path();
      await more('Delete');
      await page.getByRole('dialog').or(page.getByRole('alertdialog')).getByRole('textbox').fill('Smoke Quay');
      await page.getByRole('button', { name: 'Delete world' }).click();
      await page.getByText('Your shelf is empty').waitFor();

      await page.locator('input[type=file]').first().setInputFiles(path);
      const open = async (words) => {
        await page.getByPlaceholder('passphrase', { exact: true }).fill(words);
        await page.getByRole('button', { name: 'Open', exact: true }).click();
      };
      await open('mist over the quay');
      await page.getByText('That passphrase doesn’t open this file.').waitFor();
      await shot(page, 'open-wrong');
      await open(passphrase);
      await page.locator('[data-stage]').waitFor();
      await page.setViewportSize({ width: 1280, height: 860 });
      await play();
      await drawn(page);
    }),
    check('Play opens for the first time after the site’s sign-in has run out', browser, {}, async (page, site, play) => {
      site.state.signedIn = false;
      await play();
      await drawn(page);
    }),
    check('Play opens in a page that was there before a new version came out, and the shelf offers that version', browser, {}, async (page, site, play) => {
      site.state.nextVersion = true;
      await page.reload();
      await page.getByText('A newer version of Small Worlds is ready.').waitFor();
      if ((await runs(page)).includes(LATER)) throw new Error('the page was not the older one');
      await openWorld(page);
      await play();
      await drawn(page);
      await page.getByRole('button', { name: 'Worlds', exact: true }).click();
      await page.getByRole('button', { name: 'Reload', exact: true }).click();
      await page.waitForFunction((mark) => document.querySelector('script[type="module"][src]')?.getAttribute('src').includes(mark), LATER);
      await openWorld(page);
      await drawn(page);
      await page.getByRole('button', { name: 'Worlds', exact: true }).click();
      await page.getByRole('button', { name: 'Open Smoke Quay' }).waitFor();
      if (await page.getByText('A newer version').count()) throw new Error('it offers the version it runs');
    }),
    check('signed out, the shelf offers the sign-in, and is itself again after it', browser, {}, async (page, site) => {
      if (await page.getByText('has expired').count()) throw new Error('it asked for a sign-in too early');
      site.state.signedIn = false;
      await page.reload();
      await page.getByText('Your sign-in to this site has expired.').waitFor();
      site.state.signedIn = true;
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await page.waitForFunction(() => location.pathname === '/');
      await page.getByRole('button', { name: 'Open Smoke Quay' }).waitFor();
      await page.waitForTimeout(500);
      if (await page.getByText('has expired').count()) throw new Error('it still asks for a sign-in');
    }),
    check('a drawing the browser takes back starts over by itself, once', browser, {}, async (page, _site, play) => {
      await play();
      await drawn(page);
      const take = () => page.locator('.play-canvas').evaluate((c) => { c.dataset.old = '1'; c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(); });
      await take();
      await page.locator('.play-canvas:not([data-old])').waitFor();
      await drawn(page);
      await take();
      await page.getByText('Play couldn’t draw the scene here').waitFor();
      const log = await page.evaluate(() => localStorage.getItem('small-worlds-diagnostics') ?? '');
      if (!log.includes('play drawing: context')) throw new Error('nothing was written down about it');
    }),
    check('without Play’s code and signed out, it offers the sign-in, which leads back to the app', browser, { withoutPlay: true }, async (page, site, play) => {
      site.state.signedIn = false;
      await play();
      const button = page.getByRole('button', { name: 'Sign in', exact: true });
      await button.waitFor();
      await page.locator('[data-stage]').waitFor();
      site.state.signedIn = true;
      const asked = page.waitForRequest((r) => r.isNavigationRequest() && r.url().endsWith('/api/signin'));
      await button.click();
      await asked;
      await page.waitForFunction(() => location.pathname === '/' && document.getElementById('root').children.length > 0);
    }),
    check('without Play’s code but signed in, it says the page is out of date', browser, { withoutPlay: true }, async (page, _site, play) => {
      await play();
      await page.getByText('Small Worlds was updated while this page was open.').waitFor();
      await page.getByRole('button', { name: 'Reload', exact: true }).waitFor();
      if (await page.getByRole('button', { name: 'Sign in', exact: true }).count()) throw new Error('it asked for a sign-in');
    })
  ]);
} finally {
  await browser.close();
}
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n      ${r.error}`}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
