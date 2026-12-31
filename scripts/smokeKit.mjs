/**
 * What the checks of the running app share: the screens they run on, stand-ins for the models so that
 * nothing costs money, and running the groups side by side, each with a browser profile of its own.
 *
 *   SMOKE_ONLY=clock:desktop   some of the groups
 *   SMOKE_SHOTS=dir            also save screenshots to dir
 *   SMOKE_VERBOSE=1            each step as it runs, and longer errors
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { withPlayBrowser } from './playBrowser.mjs';

const SHOTS = process.env.SMOKE_SHOTS || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ONLY = (process.env.SMOKE_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);
const VERBOSE = !!process.env.SMOKE_VERBOSE;
const AT_ONCE = Number(process.env.SMOKE_AT_ONCE || 6);

const touch = (width, height) => ({ viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
export const DEVICES = {
  desktop: { viewport: { width: 1280, height: 860 } },
  // The regular Galaxy Z Fold8, less the browser's own bars: open, open and upright, and its cover.
  'fold8-open': touch(816, 528),
  'fold8-upright': touch(616, 728),
  'fold8-cover': touch(416, 569)
};
/** One group on every screen. */
export const each = (group, run) => Object.entries(DEVICES).map(([name, device]) => [`${group}:${name}`, (browser, base) => run(browser, base, `${group}:${name}`, device)]);

/**
 * Stands in for both models. `window.models.says` is what the writing model answers next, one entry a
 * call, and `asked` what it was sent. It says nothing while `held` is still pending. `kept` is what the
 * other one, which files what happened, says, as either does when asked for JSON; `filed` is what was
 * sent for that.
 */
function standInModels() {
  const real = window.fetch;
  window.models = { says: [], asked: [], kept: {}, filed: [], held: null };
  window.fetch = async (input, init) => {
    if (!String(input?.url ?? input).endsWith('/chat/completions')) return real(input, init);
    const body = JSON.parse(init.body);
    const { says, asked, kept, filed } = window.models;
    const sent = body.messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
    const writing = /kimi/.test(body.model) && !/return_json|only a JSON object/.test(sent);
    (writing ? asked : filed).push(sent);
    // Called off while it waits, or by then, it answers nothing.
    if (writing && window.models.held) await Promise.race([window.models.held, new Promise((_, stop) => init.signal?.addEventListener('abort', () => stop(init.signal.reason)))]);
    init.signal?.throwIfAborted();
    const answer = writing ? says.shift() ?? '@narration\nThe stove ticks on.'
      : sent.startsWith('Summarize a chapter') ? 'They talked until the stove went cold, and went to bed on an open question.' : JSON.stringify(kept);
    if (!body.stream) return Response.json({ choices: [{ message: { content: answer }, finish_reason: 'stop' }] });
    const say = (o) => `data: ${typeof o === 'string' ? o : JSON.stringify(o)}\n\n`;
    return new Response(
      say({ choices: [{ delta: { content: answer } }] }) + say({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + say('[DONE]'),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );
  };
}

/** A school by the sea: two people in the scene, a village below, and a few background people. */
export async function seed(kept = {}) {
  window.models.kept = kept;
  const { db, uid } = await import('/src/db.ts');
  const { createWorld, emptyCharacter, emptyLocation } = await import('/src/worldOps.ts');
  const { useSettings } = await import('/src/store/settings.ts');
  const { useApp } = await import('/src/store/app.ts');
  const { beatsToProse } = await import('/src/ai/beatProtocol.ts');

  useSettings.setState({
    providers: [{ id: 'router', kind: 'openai', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'smoke' }],
    proseModel: { providerId: 'router', model: 'moonshotai/kimi-k3.1-pro' }, utilityModel: { providerId: 'router', model: 'anthropic/claude-haiku-5.5' }
  });
  const world = await createWorld({ title: 'Smoke Academy', line: 'A school on a cliff.', bible: 'A school on a cliff above a fishing village.', premise: 'The new term begins.' });
  const episode = await db.episodes.where('worldId').equals(world.id).first();
  const player = await db.characters.where('worldId').equals(world.id).first();
  await db.characters.update(player.id, { name: 'Rowan', age: '30' });
  const ada = emptyCharacter(world.id, { name: 'Ada Vane', role: 'music teacher', age: '34', hue: 200, relationships: [{ targetId: player.id, kind: 'friend', note: '' }] });
  await db.characters.add(ada);
  let made = Date.now() - 100_000;
  const school = emptyLocation(world.id, { name: 'The Academy', summary: 'Grey stone over the sea.', createdAt: made++ });
  const pub = emptyLocation(world.id, { name: 'The Anchor', summary: 'The village pub.', createdAt: made++ });
  await db.locations.bulkAdd([school, pub]);
  const someone = (name, over) => ({ id: uid(), name, brief: '', by: 'ai', createdAt: made++, ...over });
  const walkOns = [
    someone('Mrs Pell', { role: 'school cook', age: 'sixties', brief: 'Flour to the elbow. Gives seconds to anyone thin.', placeId: school.id }),
    someone('Dunstan Hale', { role: 'landlord', age: '50', brief: 'Knows every boat by its engine.', placeId: pub.id, past: ['Poured Rowan a free one.'] }),
    someone('Pedlar Joan', { role: 'sells ribbon and gossip', age: '44' })
  ];
  await db.worlds.update(world.id, { walkOns });
  await db.episodes.update(episode.id, { castIds: [player.id, ada.id], locationId: school.id, location: school.name, createdAt: made });
  const beats = [{ role: 'narrator', text: 'The bell goes.' }];
  await db.turns.bulkAdd([
    { episodeId: episode.id, worldId: world.id, id: uid(), role: 'user', mode: 'act', text: 'I put my bag down.', createdAt: made++ },
    { episodeId: episode.id, worldId: world.id, id: uid(), role: 'narrator', mode: null, text: beatsToProse(beats), beats, createdAt: made++ }
  ]);
  useApp.setState({ layout: 'write' });
  useApp.getState().openWorld(world.id);
  return { worldId: world.id, episodeId: episode.id };
}

export const goTo = (page, screen) => page.evaluate(async (to) => (await import('/src/store/app.ts')).useApp.getState().go(to), screen);
export const setLayout = (page, layout) => page.evaluate(async (to) => (await import('/src/store/app.ts')).useApp.getState().setLayout(to), layout);

const results = [];

export function expect(ok, message) {
  if (!ok) throw new Error(message);
}

/** Waits until `read` gives this. `waitForFunction` can't: it takes the promise of an async function for a yes. */
export async function comesTo(read, wanted, ms = 6_000) {
  const end = Date.now() + ms;
  for (;;) {
    const got = await read();
    if (got === wanted) return;
    if (Date.now() > end) throw new Error(`wanted ${JSON.stringify(wanted)}, got ${JSON.stringify(got)}`);
    await new Promise((r) => setTimeout(r, 60));
  }
}

/** One profile: a page on the world that `seed` makes in it (given `arg`), with `step` to check things on it. */
export async function open(browser, base, label, device, seed, arg) {
  const context = await browser.newContext(device);
  await context.addInitScript(standInModels);
  const page = await context.newPage();
  page.setDefaultTimeout(6_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(base, { timeout: 30_000 });
  await page.waitForFunction(() => document.querySelector('#root')?.childElementCount > 0, null, { timeout: 30_000 });
  const seeded = await page.evaluate(seed, arg);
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
  const close = async () => {
    await step('no page errors', async () => {
      const serious = errors.filter((e) => !/favicon|manifest|service worker|sw\.js|workbox/i.test(e));
      expect(!serious.length, serious.slice(0, 3).join(' | '));
    });
    await context.close();
  };
  /** Say something in the story, with what the models will answer. */
  const say = async (words, { reply, kept = {} } = {}) => {
    await page.evaluate(({ reply: r, kept: k }) => { if (r) window.models.says.push(r); window.models.kept = k; }, { reply, kept });
    await page.locator('textarea').last().fill(words);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };
  const asked = () => page.evaluate(() => window.models.asked.at(-1) ?? '');
  return { page, seeded, step, shot, close, say, asked };
}

/** Nothing on show runs off the side of the screen. */
export const fits = async (page) => {
  const over = await page.evaluate(() => {
    const out = [...document.querySelectorAll('button, input, select, textarea')].filter((el) => {
      const r = el.getBoundingClientRect();
      // A book's other pages are drawn beside the one on top.
      if (!r.width || (el.closest('.story-body') && document.querySelector('.book-face-front') && !el.closest('.book-face-front')) || (r.right <= innerWidth + 1 && r.left >= -1)) return false;
      for (let a = el.parentElement; a; a = a.parentElement) if (getComputedStyle(a).overflowX !== 'visible' && a.scrollWidth > a.clientWidth + 1) return false;
      return true;
    });
    return { wide: document.documentElement.scrollWidth - innerWidth, out: out.map((el) => el.textContent || el.getAttribute('aria-label')) };
  });
  expect(over.wide <= 1 && over.out.length === 0, `runs off the screen: ${JSON.stringify(over)}`);
};

/** Whether something is really there to see: on the screen, with nothing lying over it. */
export const inView = (locator) => locator.evaluate((el) => {
  const r = el.getBoundingClientRect();
  return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
});

/** The story's pages, and their menus. */
export function pageOf(page) {
  const book = page.locator('.book-face-front');
  /** To the book's last page, where the last passage has its buttons. They can be alone there. */
  const toEnd = async () => {
    const next = page.getByRole('button', { name: 'Next page' });
    while (await next.count() && await next.isEnabled()) {
      // The page a reply begins on turns by itself, which can be just now.
      await next.click({ timeout: 1_000 }).catch(() => undefined);
      await page.waitForTimeout(900);
    }
    return await book.count() ? book : page.locator('.story-world');
  };
  const menu = async (item, { label = 'Options for this passage' } = {}) => {
    await (await toEnd()).getByRole('button', { name: label }).last().click();
    await page.getByRole('menuitem', { name: item, exact: true }).click();
  };
  const dialog = page.locator('dialog.ui-dialog[open]');
  /** Says how it should go. On a phone there is no Enter to press before the button is seen. */
  const rewrite = async (wish, item = 'Rewrite this passage') => {
    await menu(item);
    await dialog.getByRole('textbox').fill(wish);
    await dialog.getByRole('button', { name: 'Rewrite', exact: true }).click();
  };
  /** The story as it is stored: each passage in a line, with how many versions it has. */
  const stored = () => page.evaluate(async () => {
    const { db } = await import('/src/db.ts');
    return (await db.turns.orderBy('createdAt').toArray()).map((t) => `${t.role === 'user' ? 'You' : 'Story'}: ${t.text}${t.alts ? ` [${(t.altIndex ?? 0) + 1}/${t.alts.length}]` : ''}`);
  });
  const facts = () => page.evaluate(async () => {
    const { db } = await import('/src/db.ts');
    const { waitForPostTurn } = await import('/src/ai/engine.ts');
    await waitForPostTurn();
    return (await db.continuity.toArray()).map((f) => f.text).join(' | ');
  });
  /** The book draws its pages twice, once to measure them. */
  const shown = (words) => page.getByText(words, { exact: false }).filter({ visible: true }).first();
  /** On the screen from its first line to its last. */
  const inSight = (words) => shown(words).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth;
  });
  return { toEnd, menu, dialog, rewrite, stored, facts, shown, inSight };
}

/** Runs the groups, those of `SMOKE_ONLY` when it is set, says how each step went, and ends the process. */
export async function runGroups(groups, { port }) {
  const names = Object.keys(groups).filter((n) => ONLY.length === 0 || ONLY.some((o) => n.startsWith(o)));
  let stopServer = () => {};
  const giveUp = setTimeout(() => {
    console.log('Gave up after 150 s.');
    stopServer();
    process.exit(1);
  }, 150_000);
  giveUp.unref();
  try {
    await withPlayBrowser({ port: Number(process.env.SMOKE_PORT || port), onStop: (stop) => { stopServer = stop; } }, async (browser, base) => {
      const waiting = [...names];
      await Promise.all(Array.from({ length: AT_ONCE }, async () => {
        for (let name = waiting.shift(); name; name = waiting.shift()) {
          await groups[name](browser, base).catch((e) => {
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
}
