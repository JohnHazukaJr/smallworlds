/**
 * Texts and the story's clock in the running app, with stand-ins for the models, so nothing here
 * costs money.
 *
 *   npm run smoke:texts
 *   SMOKE_ONLY=clock:desktop npm run smoke:texts   # some of the groups below
 *   SMOKE_SHOTS=dir npm run smoke:texts            # also save screenshots to dir
 *   SMOKE_VERBOSE=1 npm run smoke:texts            # each step as it runs, and longer errors
 *
 * Each group has a browser profile of its own, so they run side by side.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { withPlayBrowser } from './playBrowser.mjs';

const PORT = Number(process.env.SMOKE_PORT || 5195);
const SHOTS = process.env.SMOKE_SHOTS || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ONLY = (process.env.SMOKE_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);
const VERBOSE = !!process.env.SMOKE_VERBOSE;
const AT_ONCE = Number(process.env.SMOKE_AT_ONCE || 6);

const touch = (width, height) => ({ viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const DEVICES = {
  desktop: { viewport: { width: 1280, height: 860 } },
  // The regular Galaxy Z Fold8, less the browser's own bars: open, open and upright, and its cover.
  'fold8-open': touch(816, 528),
  'fold8-upright': touch(616, 728),
  'fold8-cover': touch(416, 569)
};

// ---------- what runs in the page ----------

/** A harbour town with phones: Ada and Cole are in the scene, Lena and Mara a text away. */
async function seed() {
  const { db, uid } = await import('/src/db.ts');
  const { createWorld, emptyCharacter } = await import('/src/worldOps.ts');
  const { useSettings } = await import('/src/store/settings.ts');
  const { useApp } = await import('/src/store/app.ts');
  const { beatsToProse } = await import('/src/ai/beatProtocol.ts');

  useSettings.setState({
    providers: [{ id: 'router', kind: 'openai', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'smoke' }],
    proseModel: { providerId: 'router', model: 'moonshotai/kimi-k3.1-pro' }, utilityModel: { providerId: 'router', model: 'anthropic/claude-haiku-5.5' },
    messagesBeta: true, messagesFirst: false
  });
  const world = await createWorld({ title: 'Smoke Harbour', line: 'Fog and debts.', bible: 'A harbour town.', premise: 'Debts come due.' });
  await db.worlds.update(world.id, {
    messaging: { name: 'Messages', verb: 'text', style: 'phone', note: '' }, calendar: { ...world.calendar, currentDay: 12 }
  });
  const episode = await db.episodes.where('worldId').equals(world.id).first();
  const player = await db.characters.where('worldId').equals(world.id).first();
  await db.characters.update(player.id, { name: 'Rowan', age: '30' });
  const person = (name, o) => emptyCharacter(world.id, { name, relationships: [{ targetId: player.id, kind: 'friend', note: '' }], textVoice: 'Plain and short.', ...o });
  const ada = person('Ada', { role: 'registrar', age: '34', hue: 200 });
  const cole = person('Cole', { role: 'fisherman', age: '46', hue: 30 });
  const lena = person('Lena', { role: 'barkeep', age: '29', hue: 330 });
  const mara = person('Mara', { role: 'ferry pilot', age: '58', hue: 120 });
  await db.characters.bulkAdd([ada, cole, lena, mara]);
  const at = { day: 12, clock: 21 * 60 + 40 };
  await db.episodes.update(episode.id, {
    castIds: [player.id, ada.id, cole.id], location: 'Harbour office', storyDay: 12, storyDayEnd: null, clock: at.clock
  });
  let t = Date.now() - 60_000;
  await db.episodes.update(episode.id, { createdAt: t });
  const base = { episodeId: episode.id, worldId: world.id, seenBy: [player.id, ada.id, cole.id], at };
  const beats = [{ role: 'narrator', text: 'The stove ticks.' }, { role: 'character', text: '"You came back."', speakerId: ada.id, kind: 'cast', name: 'Ada' }];
  await db.turns.bulkAdd([
    { ...base, id: uid(), role: 'user', mode: 'act', text: 'I shut the door behind me.', createdAt: t++ },
    { ...base, id: uid(), role: 'narrator', mode: null, text: beatsToProse(beats), beats, createdAt: t++ }
  ]);
  /** Before this chapter, or in it. */
  let before = t - 100_000;
  const text = (who, from, words, storyDay, storyClock, over) => ({
    id: uid(), worldId: world.id, characterId: who.id, from, text: words, createdAt: storyDay < 12 ? before++ : t++, storyDay, storyClock, read: true, ...over
  });
  await db.messages.bulkAdd([
    // A long chat, so its start is well out of the last few dozen messages.
    text(mara, 'them', 'My sister keeps bees now. Six hives.', 2, 9 * 60),
    ...Array.from({ length: 60 }, (_, i) => text(mara, i % 2 ? 'them' : 'player', `Tide notes, number ${i}.`, 3, 9 * 60 + i)),
    text(lena, 'them', 'you still up?', 9, 23 * 60),
    text(lena, 'player', 'barely', 9, 23 * 60 + 2),
    text(lena, 'them', 'come to the Hook tomorrow', 12, 20 * 60 + 5, { invite: { what: 'Drinks', where: 'the Hook', when: 'tomorrow at 8', day: 13, status: 'yes' } }),
    text(mara, 'them', 'The early boat is running again.', 11, 7 * 60)
  ]);
  useApp.setState({ layout: 'write' });
  useApp.getState().openWorld(world.id);
  return { worldId: world.id, episodeId: episode.id, ids: { player: player.id, ada: ada.id, cole: cole.id, lena: lena.id, mara: mara.id } };
}

/**
 * Stands in for both models. `window.models.says` is what the writing model answers next, one entry a
 * call, and `asked` what it was sent. It says nothing while `held` is still pending. `kept` is what the
 * other one, which files what happened, says.
 */
function standInModels() {
  const real = window.fetch;
  window.models = { says: [], asked: [], kept: {}, held: null };
  window.fetch = async (input, init) => {
    if (!String(input?.url ?? input).endsWith('/chat/completions')) return real(input, init);
    const body = JSON.parse(init.body);
    const { says, asked, kept } = window.models;
    const writing = /kimi/.test(body.model);
    if (writing) asked.push(body.messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n'));
    if (writing) await window.models.held;
    // Called off by then, it answers nothing.
    init.signal?.throwIfAborted();
    const answer = writing ? says.shift() ?? '@narration\nThe stove ticks on.' : JSON.stringify(kept);
    if (!body.stream) return Response.json({ choices: [{ message: { content: answer }, finish_reason: 'stop' }] });
    const say = (o) => `data: ${typeof o === 'string' ? o : JSON.stringify(o)}\n\n`;
    return new Response(
      say({ choices: [{ delta: { content: answer } }] }) + say({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + say('[DONE]'),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );
  };
}

// ---------- the groups ----------

const results = [];

function expect(ok, message) {
  if (!ok) throw new Error(message);
}

/** One profile: a page on a seeded world, with `step` to check things on it. */
async function open(browser, base, label, device) {
  const context = await browser.newContext(device);
  await context.addInitScript(standInModels);
  const page = await context.newPage();
  page.setDefaultTimeout(6_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(base, { timeout: 30_000 });
  await page.waitForFunction(() => document.querySelector('#root')?.childElementCount > 0, null, { timeout: 30_000 });
  const seeded = await page.evaluate(seed);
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
const fits = async (page) => {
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
const inView = (locator) => locator.evaluate((el) => {
  const r = el.getBoundingClientRect();
  return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
});

/** The clock beside the story, in the date sheet, and on the phone. */
async function clock(browser, base, label, device) {
  const at = await open(browser, base, label, device);
  const { page, step, shot, say, asked } = at;
  const head = page.locator('.story-head-sub');
  await step('the header says the day and the time', async () => {
    await head.getByText('Fri 12 January, 9:40 PM').waitFor();
    await fits(page);
    await shot('story');
  });
  await step('and follows the story', async () => {
    await say('I ask about the ledger.', { reply: '@Ada\n"Sit. This takes a while."', kept: { time: '22:30' } });
    await head.getByText('Fri 12 January, 10:30 PM').waitFor();
    expect((await asked()).includes('It is 9:40 PM on Friday, 12 January'), 'the writer was not told the time');
  });
  await step('the next plan stands over the story with its hour', async () => {
    await page.locator('.plan-bar').getByText('Tomorrow, 8:00 PM').waitFor();
  });
  await step('the sheet skips ahead, and the next reply picks the story up then', async () => {
    await head.getByRole('button').click();
    await page.getByRole('button', { name: 'Next morning' }).click();
    await fits(page);
    for (const name of [/^Skip to/, 'Just fix the date']) expect(await inView(page.getByRole('button', { name })), `${name} is out of reach`);
    await shot('sheet');
    await page.getByRole('button', { name: 'Skip to Sat 13 January, 8:00 AM' }).click();
    await head.getByText('Sat 13 January, 8:00 AM').waitFor();
    await page.locator('.plan-bar').getByText('Today, 8:00 PM').waitFor();
    await head.getByRole('button').click();
    await page.getByText('Go back to Fri 12 January, 10:30 PM').waitFor();
    await shot('sheet-skipped');
    await page.getByRole('button', { name: 'Done' }).click();
    await say('I put the kettle on.', { reply: '@narration\nMorning light on the desk.', kept: { time: '08:20' } });
    await head.getByText('Sat 13 January, 8:20 AM').waitFor();
    expect(/moved on from Friday, 12 January, 10:30 PM, to Saturday, 13 January, 8:00 AM/.test(await asked()), 'the writer was not told of the skip');
  });
  await step('or puts a wrong date right, and nothing passes', async () => {
    await head.getByRole('button').click();
    await page.getByLabel('Month').selectOption({ label: 'March' });
    await page.getByRole('button', { name: 'Just fix the date' }).click();
    await head.getByText('Tue 13 March, 8:20 AM').waitFor();
    await head.getByRole('button').click();
    await page.getByText('The clock follows the story').waitFor();
    await page.getByRole('button', { name: 'Done' }).click();
  });
  await step('the phone keeps the story’s time', async () => {
    await page.getByRole('button', { name: /^(Unread)?\s*Messages$/ }).click();
    const phone = page.locator('.msg-device');
    await phone.locator('.msg-status-time').getByText(/8:20/).waitFor();
    const times = await phone.locator('.msg-row-time').allTextContents();
    expect(times.includes('Yesterday'), `beside the chats: ${times.join(' | ')}`);
    await fits(page);
    await page.waitForTimeout(400);
    await shot('inbox');
    await phone.getByRole('button', { name: /Lena/ }).first().click();
    const breaks = await phone.locator('.msg-when').allTextContents();
    expect(breaks.length === 2 && /^Tue 9 January, 11:00/.test(breaks[0]) && /^Yesterday, 8:05/.test(breaks[1]), `over the messages: ${breaks.join(' | ')}`);
    await phone.locator('.msg-invite-when').getByText('Today, 8:00 PM').waitFor();
    await shot('chat');
    await page.keyboard.press('Escape');
  });
  await at.close();
}

/** An answer takes as long as people take. */
const COMES = { timeout: 30_000 };

/** The phone, and what to do with it. */
function phoneOf(page) {
  const phone = page.locator('.msg-device');
  const chat = async (name) => {
    // On a small screen a notification lies over the button.
    const dismiss = page.locator('.phone-banner-close');
    if (await dismiss.isVisible()) await dismiss.click();
    if (!await phone.isVisible()) await page.getByRole('button', { name: /^(Unread)?\s*Messages$/ }).click();
    if (await phone.locator('.msg-back').isVisible()) await phone.locator('.msg-back').click();
    await phone.getByRole('button', { name }).first().click();
    await phone.locator('.msg-compose textarea').waitFor();
  };
  const answers = (...replies) => page.evaluate((r) => { window.models.says.push(...r); }, replies);
  const text = async (words, reply) => {
    if (reply) await answers(reply);
    await phone.locator('.msg-compose textarea').fill(words);
    await phone.getByRole('button', { name: 'Send', exact: true }).click();
    await phone.locator('.msg-mine .msg-text').getByText(words, { exact: true }).last().waitFor();
  };
  /** Nobody gets to answer until this is let go. */
  const hold = () => page.evaluate(() => { window.models.held = new Promise((go) => { window.models.letGo = go; }); });
  const letGo = () => page.evaluate(() => { window.models.held = null; window.models.letGo(); });
  /** Until nothing more is coming, in any chat. */
  const settled = async () => {
    for (const until = Date.now() + COMES.timeout; ; await page.waitForTimeout(100)) {
      const chats = await page.evaluate(async () => (await import('/src/store/textDesk.ts')).useTextDesk.getState().chats);
      if (!Object.keys(chats).length) return;
      expect(Date.now() < until, `still on its way: ${JSON.stringify(chats)}`);
    }
  };
  return { phone, chat, text, answers, hold, letGo, settled };
}

/** Writing to someone and hearing back. */
async function texts(browser, base, label, device) {
  const at = await open(browser, base, label, device);
  const { page, step, shot, asked } = at;
  const { phone, chat, text } = phoneOf(page);
  await step('they answer, having read the whole chat', async () => {
    await chat(/Mara/);
    await text('how are the bees', 'Six hives and one swarm.');
    await phone.getByText('Six hives and one swarm.').waitFor(COMES);
    const read = await asked();
    for (const words of ['My sister keeps bees now. Six hives.', 'Tide notes, number 0.', 'The early boat is running again.', 'how are the bees']) {
      expect(read.split(words).length === 2, `not read just once: ${words}`);
    }
    expect(!/The stove ticks/.test(read), 'was told of a scene she was not in');
    await fits(page);
    await shot('answered');
  });
  await at.close();
}

/** When things come: answers belong to no screen, and may take until the morning. */
async function pace(browser, base, label, device) {
  const at = await open(browser, base, label, device);
  const { page, step, shot, say, asked } = at;
  const { phone, chat, text, answers, hold, letGo, settled } = phoneOf(page);
  const banner = page.locator('.phone-banner');
  const calls = () => page.evaluate(() => window.models.asked.length);
  await step('several in a row get one answer to all of them', async () => {
    await chat(/Lena/);
    await text('you there');
    await text('are we still on for tomorrow', 'yes\n\n8 at the Hook, bring cash');
    await phone.locator('.msg-typing').waitFor(COMES);
    await shot('typing');
    await phone.getByText('8 at the Hook, bring cash').waitFor(COMES);
    expect(await calls() === 1, `asked ${await calls()} times`);
    expect(/you there[\s\S]*are we still on for tomorrow[\s\S]*Rowan sent those 2/.test(await asked()), 'did not read both');
    await fits(page);
  });
  await step('shut the phone, and the answer comes as a notification that opens the chat', async () => {
    await text('should I bring Cole', 'if he behaves');
    await page.keyboard.press('Escape');
    await banner.getByText('if he behaves').waitFor(COMES);
    await fits(page);
    await shot('banner');
    await banner.locator('.phone-banner-open').click();
    await phone.getByText('if he behaves').waitFor();
  });
  await step('what is typed stays with its chat', async () => {
    await phone.locator('.msg-compose textarea').fill('one more th');
    await chat(/Mara/);
    expect(await phone.locator('.msg-compose textarea').inputValue() === '', 'typed in another chat');
    await chat(/Lena/);
    expect(await phone.locator('.msg-compose textarea').inputValue() === 'one more th', 'the draft is gone');
  });
  await step('an answer can be called off, and asked for after all', async () => {
    await hold();
    await text('never mind');
    await phone.locator('.msg-mine .msg-bubble').last().click();
    await phone.getByRole('button', { name: 'Stop answer' }).click();
    await letGo();
    const again = phone.getByRole('button', { name: 'Ask again' });
    await again.waitFor();
    await fits(page);
    await shot('ask-again');
    await answers('no go on, tell me');
    await again.click();
    await phone.getByText('no go on, tell me').waitFor(COMES);
    expect(await again.count() === 0, 'still offers to ask again');
  });
  await step('asleep, she has not seen it, and answers in the morning', async () => {
    await chat(/Mara/);
    await text('still awake?', '[later: 8am · asleep]');
    await phone.getByText('Mara has notifications silenced').waitFor(COMES);
    expect(await phone.locator('.msg-receipt').textContent() === 'Delivered', 'reads as seen');
    await shot('silenced');
    await page.keyboard.press('Escape');
    await answers('Morning. I was out cold.');
    await page.locator('.story-head-sub').getByRole('button').click();
    await page.getByRole('button', { name: 'Next morning' }).click();
    await page.getByRole('button', { name: /^Skip to/ }).click();
    await banner.getByText('Morning. I was out cold.').waitFor(COMES);
    expect(/Mara did not see this then: asleep[\s\S]*answers now, at 8:0\d AM/.test(await asked()), 'does not know it was asleep');
  });
  await step('left on read, there is only that', async () => {
    await chat(/Lena/);
    await text('fine. night', '[read]');
    await phone.locator('.msg-receipt').getByText('Read').waitFor(COMES);
    // She may start on an answer and think better of it.
    await settled();
    const more = await phone.locator('.msg-typing, .msg-silenced, .msg-error').evaluateAll((all) => all.map((el) => el.className));
    expect(!more.length, `there is more: ${more.join(', ')}`);
    expect(await phone.locator('.msg-line').last().evaluate((el) => /fine\. night/.test(el.textContent)), 'she wrote something after all');
    await page.keyboard.press('Escape');
  });
  await step('days later somebody writes first', async () => {
    await page.evaluate(async () => { (await import('/src/store/settings.ts')).useSettings.setState({ messagesFirst: true }); });
    await answers('@narration\nDays go by.', 'guess what the tide brought in');
    await say('I keep to myself for a while.', { kept: { time: '10:00', daysLater: 9 } });
    await banner.getByText('guess what the tide brought in').waitFor(COMES);
  });
  await at.close();
}

/** What people do in a chat besides writing: answer one message, react, take one back, speak. */
async function extras(browser, base, label, device) {
  const at = await open(browser, base, label, device);
  const { page, seeded, step, shot, asked } = at;
  const { phone, chat, text, hold, letGo } = phoneOf(page);
  const box = phone.locator('.msg-compose textarea');
  const line = (words) => phone.locator('.msg-line').filter({ hasText: words });
  const tap = async (words) => {
    await line(words).last().locator('.msg-bubble').click();
    await phone.locator('.msg-actions').waitFor();
  };
  const act = async (words, name) => {
    await tap(words);
    await phone.getByRole('button', { name, exact: true }).click();
  };
  await step('the player answers one message, and it is quoted for both', async () => {
    await chat(/Lena/);
    await act('come to the Hook tomorrow', 'Reply');
    await phone.locator('.msg-quoting').getByText('come to the Hook tomorrow').waitFor();
    await fits(page);
    await shot('replying');
    await text('are you paying', 'obviously');
    await line('are you paying').locator('.msg-quote').getByText('Lena come to the Hook tomorrow').waitFor();
    expect(await phone.locator('.msg-quoting').count() === 0, 'still replying after it was sent');
    await phone.getByText('obviously').waitFor(COMES);
    expect((await asked()).includes('[re: come to the Hook tomorrow] are you paying'), 'she was not told which one it answers');
  });
  await step('she answers one of several, and speaks', async () => {
    await hold();
    await text('did you find my jacket');
    await text('the green one', '[re: did you find my jacket] yes\n\n[voice: It was under the bar the whole time. You owe me a drink for that.]');
    await letGo();
    await line('yes').last().locator('.msg-quote').getByText('You did you find my jacket').waitFor(COMES);
    const voice = phone.locator('.msg-voice');
    await voice.waitFor(COMES);
    expect(!/under the bar/.test(await voice.textContent()) && /0:\d\d/.test(await voice.textContent()), 'the words show before it is played');
    await shot('voice');
    await voice.click();
    await voice.getByText('It was under the bar the whole time.').waitFor();
    await fits(page);
    await shot('voice-heard');
    await voice.click();
  });
  await step('any emoji can be a reaction', async () => {
    await tap('obviously');
    await phone.getByRole('button', { name: 'More reactions' }).click();
    await fits(page);
    expect(await inView(phone.getByLabel('Any other emoji')), 'the rest of the picker is out of sight');
    await shot('reactions');
    await phone.getByRole('button', { name: '💀' }).click();
    await line('obviously').locator('.msg-reaction').getByText('💀').waitFor();
    await tap('obviously');
    await phone.getByRole('button', { name: 'More reactions' }).click();
    await phone.getByLabel('Any other emoji').fill('🦑');
    await line('obviously').locator('.msg-reaction').getByText('🦑').waitFor();
  });
  await step('she takes one back once it could be read', async () => {
    await text('goodnight then', 'i miss you\n\n[unsend]\n\nnight');
    await phone.getByText('i miss you').waitFor(COMES);
    await phone.getByText('Lena unsent a message').waitFor(COMES);
    expect(await phone.getByText('i miss you').count() === 0, 'it is still there');
    await phone.getByText('night', { exact: true }).waitFor(COMES);
  });
  await step('and so can the player: read by then, she still answers it', async () => {
    await hold();
    await text('I told Cole everything', 'you did WHAT');
    await line('I told Cole everything').locator('.msg-receipt').getByText('Read').waitFor(COMES);
    await act('I told Cole everything', 'Unsend');
    await phone.getByText('You unsent a message').waitFor();
    expect(await line('I told Cole everything').count() === 0, 'it is still there');
    await letGo();
    await phone.getByText('you did WHAT').waitFor(COMES);
    await shot('unsent');
  });
  await step('and before anyone reads it, nobody answers', async () => {
    await chat(/Mara/);
    await hold();
    await text('is Lena there');
    await act('is Lena there', 'Unsend');
    await phone.getByText('You unsent a message').waitFor();
    await letGo();
    expect(await phone.locator('.msg-typing, .msg-again, .msg-error').count() === 0, 'something is still coming');
    await phone.locator('.msg-back').click();
    await phone.getByRole('button', { name: /Mara/ }).first().getByText('You: unsent a message').waitFor();
  });
  await step('a group reacts too', async () => {
    await page.evaluate(async ({ worldId, ids }) => {
      const { db } = await import('/src/db.ts');
      await db.worlds.update(worldId, { chatGroups: [{ id: 'crew', name: 'The crew', memberIds: [ids.lena, ids.mara], createdAt: Date.now() }] });
    }, seeded);
    await chat(/The crew/);
    await text('who has a car on Saturday', 'Mara: [react: 🙄]\nLena: [re: who has a car] me, sort of\nMara: [react: 🎉]');
    await line('who has a car on Saturday').locator('.msg-reaction').getByText('🙄').waitFor(COMES);
    await line('me, sort of').locator('.msg-reaction').getByText('🎉').waitFor(COMES);
    await act('me, sort of', 'fire');
    await line('me, sort of').locator('.msg-reaction').getByText('🎉🔥').waitFor();
    await fits(page);
    await shot('group');
  });
  await step('the box grows with what is typed, up to a point', async () => {
    const tall = async () => (await box.boundingBox()).height;
    const empty = await tall();
    await box.fill('one line');
    expect(await tall() === empty, 'one line is as tall as none');
    await box.fill(Array.from({ length: 4 }, (_, i) => `line ${i}`).join('\n'));
    const four = await tall();
    expect(four > empty * 2, `four lines stand ${four} tall, one ${empty}`);
    await shot('long');
    await box.fill(Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n'));
    expect(await tall() < 200, `forty lines stand ${await tall()} tall`);
    await fits(page);
    await box.fill('');
    expect(await tall() === empty, 'does not shrink back');
  });
  await at.close();
}

const each = (group, run) => Object.entries(DEVICES).map(([name, device]) => [`${group}:${name}`, (browser, base) => run(browser, base, `${group}:${name}`, device)]);
const GROUPS = Object.fromEntries([
  ...each('pace', pace).filter(([name]) => /desktop|cover/.test(name)), ...each('extras', extras).filter(([name]) => !/upright/.test(name)),
  ...each('clock', clock), ...each('texts', texts)
]);

// ---------- running them ----------

const names = Object.keys(GROUPS).filter((n) => ONLY.length === 0 || ONLY.some((o) => n.startsWith(o)));
let stopServer = () => {};
const giveUp = setTimeout(() => {
  console.log('Gave up after 150 s.');
  stopServer();
  process.exit(1);
}, 150_000);
giveUp.unref();
try {
  await withPlayBrowser({ port: PORT, onStop: (stop) => { stopServer = stop; } }, async (browser, base) => {
    const waiting = [...names];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let name = waiting.shift(); name; name = waiting.shift()) {
        await GROUPS[name](browser, base).catch((e) => {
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
