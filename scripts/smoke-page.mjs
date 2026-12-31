/**
 * Changing what is written, in the running app: a page written again the way somebody asks, its kept
 * versions, deleting that takes what a passage caused with it, and people who are taken out of the
 * scene or the story.
 * With stand-ins for the models, so nothing here costs money.
 *
 *   npm run smoke:page        (SMOKE_ONLY, SMOKE_SHOTS and SMOKE_VERBOSE as in smokeKit.mjs)
 */
import { comesTo, each, expect, fits, goTo, open, runGroups, seed, setLayout } from './smokeKit.mjs';

const NO = '@Ada Vane\n*shuts the lid* "Not tonight, and not tomorrow."';
const YES = '@Ada Vane\n*lifts the lid* "Then sit. I will play it once."';
const FUNNY = '@Ada Vane\n"If I play it, the cat leaves home."';

/** What a page does, for the parts of the page's menu that several groups use. */
function pageOf(page) {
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

/** A page written again. */
async function rewriting(browser, base, label, device) {
  const at = await open(browser, base, label, device, seed);
  const { page, step, shot, say, asked } = at;
  const { toEnd, menu, dialog, rewrite, stored, facts, shown, inSight } = pageOf(page);
  const answer = (reply, kept = {}) => page.evaluate(([r, k]) => { window.models.says.push(r); window.models.kept = k; }, [reply, kept]);
  await say('"Will you play it for me?"', { reply: NO, kept: { facts: ['Ada refused to play for Rowan.'] } });
  await shown('Not tonight, and not tomorrow.').waitFor();
  await step('it asks how it should go, with room to say so', async () => {
    await menu('Rewrite this passage');
    await dialog.getByText('How should it go?').waitFor();
    await dialog.getByText('Leave it empty for a different take.').waitFor();
    await page.waitForTimeout(250);
    await fits(page);
    await shot('ask');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect((await stored()).at(-1).includes('Not tonight'), 'Cancel changed the page');
  });
  await step('the writer is told, and the new page takes the place of the old one', async () => {
    await answer(YES);
    await rewrite('She says yes.');
    await shown('Then sit. I will play it once.').waitFor();
    await page.locator('.story-body[aria-busy=false]').waitFor();
    expect(await page.getByText('Not tonight, and not tomorrow.').count() === 0, 'the old page is still there');
    const sent = await asked();
    expect(sent.includes('She says yes.'), 'the wish was not passed on');
    expect(sent.includes('The version thrown out:') && sent.includes('Not tonight, and not tomorrow.'), 'the writer did not see what to do differently');
    expect(sent.split('Not tonight, and not tomorrow.').length === 2, 'the old page is still in the story it reads');
    expect(sent.split('Will you play it for me?').length === 2, 'the move is not there just once');
    const now = await stored();
    expect(now.length === 4 && now.at(-1).endsWith('[2/2]'), `stored: ${now.join(' / ')}`);
    expect(await inSight('Then sit. I will play it once.'), 'the new page is not in sight');
    await fits(page);
    await shot('rewritten');
  });
  await step('nothing the old page caused is left', async () => {
    expect(!(await facts()).includes('refused'), `still remembered: ${await facts()}`);
  });
  await step('both versions are kept, and one tap shows the other', async () => {
    const show = async (which) => (await toEnd()).getByRole('button', { name: `${which} version` }).last().click();
    await show('Previous');
    await comesTo(async () => (await stored()).at(-1).includes('Not tonight'), true);
    await comesTo(() => page.getByText('Then sit. I will play it once.').count(), 0);
    await show('Next');
    await comesTo(async () => (await stored()).at(-1).includes('Then sit'), true);
    await comesTo(() => page.getByText('Not tonight, and not tomorrow.').count(), 0);
  });
  await step('asking again starts from what was asked, and empty asks for another way', async () => {
    await menu('Rewrite this passage');
    expect(await dialog.getByRole('textbox').inputValue() === 'She says yes.', 'the last wish was forgotten');
    await dialog.getByRole('textbox').fill('');
    await answer(FUNNY);
    await dialog.getByRole('button', { name: 'Rewrite', exact: true }).click();
    await shown('If I play it, the cat leaves home.').waitFor();
    expect((await asked()).includes('wants a different one, not the same one reworded'), 'it was not asked for another way');
  });
  await step('stopped halfway, the page is as it was', async () => {
    await page.locator('.story-body[aria-busy=false]').waitFor();
    await page.evaluate(() => { window.models.held = new Promise(() => {}); });
    await rewrite('Make it rain.');
    await comesTo(() => page.getByText('If I play it, the cat leaves home.').count(), 0);
    await shot('underway');
    await page.getByRole('button', { name: 'Stop' }).first().click();
    await shown('If I play it, the cat leaves home.').waitFor();
    await shown('Rewrite stopped. The old version is still there.').waitFor();
    await page.evaluate(() => { window.models.held = null; });
    expect((await stored()).at(-1).endsWith('[3/3]'), 'a stopped rewrite was kept');
  });
  await step('"Rewrite from here" keeps the line and writes what comes after it again', async () => {
    await say('I open the window.', { reply: '@narration\nThe sea comes in with the cold.' });
    await shown('The sea comes in with the cold.').waitFor();
    await page.locator('.story-body[aria-busy=false]').waitFor();
    await answer(NO);
    const line = await page.evaluate(async () => {
      const { db } = await import('/src/db.ts');
      return (await db.turns.orderBy('createdAt').toArray()).find((t) => t.text.includes('Will you play it')).id;
    });
    // In the book the line can be on a page before this one, so its menu is reached from the column.
    const menuOfLine = page.locator(`[data-turn-id="${line}"]`).getByRole('button', { name: 'Options for this passage' });
    if (!await menuOfLine.count()) return;
    await menuOfLine.click();
    await page.getByRole('menuitem', { name: 'Rewrite from here' }).click();
    await dialog.getByText('Everything after this passage is written again. This passage stays.').waitFor();
    await dialog.getByRole('button', { name: 'Rewrite', exact: true }).click();
    await shown('Not tonight, and not tomorrow.').waitFor();
    await page.locator('.story-body[aria-busy=false]').waitFor();
    const now = await stored();
    expect(now.length === 4 && now[2].includes('Will you play it') && now[3].includes('Not tonight'), `stored: ${now.join(' / ')}`);
  });
  await at.close();
}

/** Deleting: the words, and what they caused. */
async function deleting(browser, base, label, device) {
  const at = await open(browser, base, label, device, seed);
  const { page, step, shot, say, asked } = at;
  const { menu, stored, facts, shown } = pageOf(page);
  const quiet = () => page.locator('.story-body[aria-busy=false]').waitFor();
  await say('"Will you play it for me?"', { reply: NO, kept: { facts: ['Ada refused to play for Rowan.'], updates: [{ name: 'Ada Vane', emotion: 'cross' }] } });
  await shown('Not tonight, and not tomorrow.').waitFor();
  await quiet();
  await comesTo(facts, 'Ada refused to play for Rowan.');
  const mood = () => page.evaluate(async () => {
    const { db } = await import('/src/db.ts');
    return (await db.characters.toArray()).find((c) => c.name === 'Ada Vane').state.emotion;
  });
  await comesTo(mood, 'cross');
  await step('a deleted passage takes what it caused with it', async () => {
    await menu('Delete this passage');
    await shown('Deleted.').waitFor();
    await comesTo(() => page.getByText('Not tonight, and not tomorrow.').count(), 0);
    await comesTo(facts, '');
    expect(await mood() !== 'cross', 'Ada is still cross about it');
    await fits(page);
    await shot('deleted');
  });
  await step('and Undo brings all of it back', async () => {
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await shown('Not tonight, and not tomorrow.').waitFor();
    await comesTo(facts, 'Ada refused to play for Rowan.');
    expect(await mood() === 'cross', 'Ada forgot how she felt');
  });
  await step('from the Stage, it is gone from History too', async () => {
    await setLayout(page, 'stage');
    await menu('Delete this line', { label: 'Options for this line' });
    await shown('Deleted.').waitFor();
    await page.getByRole('button', { name: 'History' }).click();
    const history = page.locator('.sheet-panel').last();
    await history.getByText('Will you play it for me?').waitFor();
    expect(await history.getByText('Not tonight').count() === 0, 'History still has it');
    await shot('history');
    await page.keyboard.press('Escape');
    await setLayout(page, 'write');
  });
  await step('the writer reads nothing of it either', async () => {
    await say('I wait.', { reply: '@narration\nThe clock is loud in here.' });
    await shown('The clock is loud in here.').waitFor();
    expect(!/Not tonight|refused to play/.test(await asked()), 'the writer was still told');
    expect((await stored()).length === 5, 'the wrong lines are stored');
  });
  await at.close();
}

/** A chapter that turned its own page can be turned back while the new one is empty. */
async function turned(browser, base, label, device) {
  const at = await open(browser, base, label, device, seed);
  const { page, step, shot, say } = at;
  const { menu, shown } = pageOf(page);
  const chapters = () => page.evaluate(async () => {
    const { db } = await import('/src/db.ts');
    return (await db.episodes.toArray()).sort((a, b) => a.number - b.number).map((e) => `${e.number} ${e.status}`).join(', ');
  });
  await say('"Will you play it for me?"', { reply: NO });
  await shown('Not tonight, and not tomorrow.').waitFor();
  await page.locator('.story-body[aria-busy=false]').waitFor();
  await page.evaluate(async () => {
    const { db } = await import('/src/db.ts');
    const { turnChapterOver, waitForPostTurn } = await import('/src/ai/engine.ts');
    await waitForPostTurn();
    const [world, season, episode] = [(await db.worlds.toArray())[0], (await db.seasons.toArray())[0], (await db.episodes.toArray())[0]];
    await turnChapterOver(world, season, episode.id, { automatic: true });
  });
  await comesTo(chapters, '1 ended, 2 active');
  await step('its last line can be gone back to, which opens the chapter again', async () => {
    await shown(/Chapter two|Chapter 2/).waitFor();
    await shot('new-chapter');
    await menu('Rewind to here');
    await shown('This chapter is open again.').waitFor();
    await comesTo(chapters, '1 active');
    await shot('open-again');
  });
  await step('and Undo turns the page once more', async () => {
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await comesTo(chapters, '1 ended, 2 active');
  });
  await step('the Stage keeps showing the last page until something new is written', async () => {
    await setLayout(page, 'stage');
    await page.getByText('Not tonight, and not tomorrow.').first().waitFor();
    await shot('stage');
    await setLayout(page, 'write');
  });
  await step('deleting its last page opens it again as well', async () => {
    await menu('Delete this passage');
    await shown('Deleted.').waitFor();
    await comesTo(chapters, '1 active');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await comesTo(chapters, '1 ended, 2 active');
  });
  await at.close();
}

/** People who go: out of the scene, and out of the story for good. */
async function leaving(browser, base, label, device) {
  const at = await open(browser, base, label, device, seed);
  const { page, step, shot, say, asked } = at;
  const { shown } = pageOf(page);
  const here = () => page.evaluate(async () => {
    const { db } = await import('/src/db.ts');
    const { waitForPostTurn } = await import('/src/ai/engine.ts');
    await waitForPostTurn();
    const e = (await db.episodes.toArray()).find((x) => x.status === 'active');
    const cast = (await db.characters.bulkGet(e.castIds)).filter((c) => c && !c.isPlayer).map((c) => c.name);
    return [...cast, ...(e.guests ?? []).filter((g) => !e.activeGuestIds || e.activeGuestIds.includes(g.id)).map((g) => g.name)].sort().join(', ');
  });
  const idle = () => page.locator('.story-body[aria-busy=false]').waitFor();
  const sheet = page.locator('.sheet-panel');
  const openHere = async () => {
    await page.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Who is here' }).click();
    await sheet.getByRole('heading', { name: 'Who is here' }).waitFor();
  };
  const people = [{ name: 'Mrs Pell', now: 'here' }, { name: 'Bram Oake', now: 'here', who: 'porter with a limp' }];
  await say('I sit down.', { reply: '@Mrs Pell\n"Seconds?"\n@Bram Oake\n"Mind the step."', kept: { people } });
  await shown('Mind the step.').waitFor();
  await comesTo(here, 'Ada Vane, Bram Oake, Mrs Pell');
  await step('everyone here is listed, with a way to see each of them off', async () => {
    await idle();
    await openHere();
    for (const name of ['Ada Vane', 'Mrs Pell', 'Bram Oake']) await sheet.getByRole('button', { name: `Remove ${name} from the scene` }).waitFor();
    // One of the main cast is only taken out of the story on their own card.
    expect(await sheet.getByRole('button', { name: 'Remove Ada Vane from the story' }).count() === 0, 'a main character can be removed for good by accident');
    await page.waitForTimeout(400);
    await fits(page);
    await shot('who-is-here');
  });
  await step('out of the scene: the next page opens without them', async () => {
    await sheet.getByRole('button', { name: 'Remove Mrs Pell from the scene' }).click();
    await sheet.getByRole('button', { name: 'Remove Mrs Pell from the scene' }).waitFor({ state: 'detached' });
    await sheet.getByRole('button', { name: 'Remove Bram Oake from the story' }).click();
    await sheet.getByRole('region', { name: 'Bram Oake' }).waitFor({ state: 'detached' });
    await page.mouse.click(5, 5);
    await sheet.waitFor({ state: 'detached' });
    expect(await here() === 'Ada Vane', `still here: ${await here()}`);
    await shown('Bram Oake is out of the story.').waitFor();
    await shot('gone');
    await say('I look at Ada.', { reply: '@Bram Oake\n"I said mind the step."\n@Ada Vane\n"Tea?"', kept: {} });
    await shown('Tea?').waitFor();
    await idle();
    const sent = await asked();
    expect(sent.includes('Mrs Pell has left since the last passage'), 'the writer was not told who left');
    expect(sent.includes('Out of the story: Bram Oake.'), 'the writer was not told who is out of the story');
    expect(await page.getByText('I said mind the step.').count() === 0, 'he spoke all the same');
    expect(await here() === 'Ada Vane', `came back: ${await here()}`);
  });
  await step('on the Stage and in Play the same is one tap on them away', async () => {
    await page.evaluate(async () => (await import('/src/store/settings.ts')).useSettings.setState({ playBeta: true }));
    await say('I wait.', { reply: '@Mrs Pell\n"Me again."', kept: { people: [{ name: 'Mrs Pell', now: 'here' }] } });
    await comesTo(here, 'Ada Vane, Mrs Pell');
    await idle();
    await setLayout(page, 'stage');
    await page.getByRole('button', { name: /Mrs Pell/ }).first().click();
    await sheet.getByRole('button', { name: 'Remove Mrs Pell from the scene' }).waitFor();
    await page.waitForTimeout(400);
    await shot('stage-card');
    await sheet.getByRole('button', { name: 'Remove Mrs Pell from the scene' }).click();
    await comesTo(here, 'Ada Vane');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await comesTo(here, 'Ada Vane, Mrs Pell');
    await setLayout(page, 'write');
  });
  await step('the list of background people has it too, with Undo', async () => {
    await goTo(page, 'cast');
    await page.getByRole('button', { name: /^Background people/ }).click();
    await page.getByRole('button', { name: 'Remove Pedlar Joan from the story' }).click();
    await page.getByText('Pedlar Joan is out of the story.').waitFor();
    await page.getByRole('button', { name: 'Remove Pedlar Joan from the story' }).waitFor({ state: 'detached' });
    await page.waitForTimeout(300);
    await fits(page);
    await shot('background');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.getByRole('button', { name: 'Remove Pedlar Joan from the story' }).waitFor();
  });
  await at.close();
}

await runGroups(Object.fromEntries([...each('leaving', leaving), ...each('rewriting', rewriting), ...each('deleting', deleting), ...each('turned', turned)]), { port: 5207 });
