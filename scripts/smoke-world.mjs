/**
 * A long-running world in the running app: made from an idea, background people on the Cast screen and
 * in the story, the season's plan, the things that matter, the lorebook, a change that reaches them all, and the next season.
 * With stand-ins for the models, so nothing here costs money.
 *
 *   npm run smoke:world        (SMOKE_ONLY, SMOKE_SHOTS and SMOKE_VERBOSE as in smokeKit.mjs)
 */
import { comesTo, each, expect, fits, open, runGroups } from './smokeKit.mjs';

// ---------- what runs in the page ----------

/** A school by the sea: two people in the scene, a village below, and a few background people. */
async function seed(kept = {}) {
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

const goTo = (page, screen) => page.evaluate(async (to) => (await import('/src/store/app.ts')).useApp.getState().go(to), screen);
const setLayout = (page, layout) => page.evaluate(async (to) => (await import('/src/store/app.ts')).useApp.getState().setLayout(to), layout);
const walkOnNames = (page, worldId) => page.evaluate(async (id) => {
  const { db } = await import('/src/db.ts');
  return ((await db.worlds.get(id)).walkOns ?? []).map((w) => w.name).join(', ');
}, worldId);

// ---------- the groups ----------

/** The Cast screen's list: found by place, added, written by the AI, edited, and made one of the main cast. */
async function people(browser, base, label, device) {
  const at = await open(browser, base, label, device, seed);
  const { page, seeded, step, shot } = at;
  const names = () => walkOnNames(page, seeded.worldId);
  await goTo(page, 'cast');
  await step('the list opens from the cast, by where people are found', async () => {
    await page.getByRole('button', { name: /^Background people/ }).click();
    await page.getByRole('heading', { name: 'Background people' }).waitFor();
    await page.getByRole('region', { name: 'The Anchor' }).getByText('Dunstan Hale').waitFor();
    await page.getByRole('region', { name: 'Around and about' }).getByText('Pedlar Joan').waitFor();
    await fits(page);
    await shot('list');
  });
  await step('someone added by hand opens to be filled in', async () => {
    await page.getByRole('button', { name: 'Add someone' }).click();
    await page.getByRole('textbox', { name: 'Name' }).fill('Old Wick');
    await page.getByRole('textbox', { name: 'Who they are here' }).fill('lighthouse keeper');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('textbox', { name: 'What they are like' }).fill('Talks to the lamp.');
    await page.getByRole('textbox', { name: 'How they talk' }).fill('Slow.');
    await page.getByRole('combobox', { name: 'Usually found' }).focus();
    await page.getByRole('combobox', { name: 'Usually found' }).selectOption({ label: 'The Anchor' });
    await page.getByRole('region', { name: 'The Anchor' }).getByText('Old Wick').waitFor();
    await fits(page);
    await shot('edit');
    const saved = await page.evaluate(async (id) => {
      const { db } = await import('/src/db.ts');
      const w = (await db.worlds.get(id)).walkOns.find((x) => x.name === 'Old Wick');
      return [w.brief, w.voice, w.by].join('|');
    }, seeded.worldId);
    expect(saved === 'Talks to the lamp.|Slow.|author', `not saved: ${saved}`);
  });
  await step('the AI writes who is asked for', async () => {
    await page.evaluate(() => {
      window.models.kept = { people: [{ name: 'Miss Crake', role: 'Latin teacher', age: '58', brief: 'Chalk on her sleeves.', voice: 'Clipped.', place: 'The Academy' }] };
    });
    await page.getByRole('textbox', { name: 'Write some for me' }).fill('two strict teachers');
    await page.getByRole('button', { name: 'Write them' }).click();
    await page.getByRole('region', { name: 'The Academy' }).getByText('Miss Crake').waitFor();
    const sent = await page.evaluate(() => window.models.filed.at(-1));
    expect(sent.includes('The author asks for: "two strict teachers"'), 'the note was not sent');
    await page.evaluate(() => { window.models.kept = {}; });
  });
  await step('one of them becomes a main character, with what they remember', async () => {
    await page.getByRole('button', { name: /^Dunstan Hale/ }).click();
    await page.getByText('Poured Rowan a free one.').waitFor();
    await page.getByRole('button', { name: 'Make a main character' }).click();
    await page.getByText('Dunstan Hale is one of the main cast now.').waitFor();
    await comesTo(names, 'Mrs Pell, Pedlar Joan, Old Wick, Miss Crake');
    await fits(page);
    await shot('made-cast');
  });
  await step('and one can be taken out, after a question', async () => {
    await page.getByRole('button', { name: /^Background people/ }).click();
    await page.getByRole('button', { name: /^Pedlar Joan/ }).click();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await comesTo(names, 'Mrs Pell, Old Wick, Miss Crake');
  });
  await at.close();
}

/** The story: the writer hears who is found here, brings one in, makes somebody up, and both have a card. */
async function story(browser, base, label, device) {
  const at = await open(browser, base, label, device, seed);
  const { page, step, shot, say, asked } = at;
  await step('those found here are offered to the writer, and one steps in', async () => {
    await say('I look around the kitchen.', {
      reply: '@Mrs Pell\n*wipes her hands* "You are too thin."\n@Bram Oake\n"Is there soup?"',
      kept: { people: [{ name: 'Mrs Pell', now: 'here' }, { name: 'Bram Oake', now: 'here', who: 'groundsman, mud to the knee', age: '61' }] }
    });
    await page.getByText('Is there soup?').first().waitFor();
    const sent = await asked();
    const here = sent.split('Others found here')[1]?.split('\n\n')[0] ?? '';
    expect(here.includes('- Mrs Pell (school cook, sixties)'), 'the cook was not offered');
    expect(!here.includes('Dunstan'), 'the landlord is not at the school');
    expect(sent.includes('Also there: Dunstan Hale (landlord, 50)'), 'the writer was not told who the pub has');
    await fits(page);
    await shot('spoken');
  });
  await step('tapping one on the Stage says who they are', async () => {
    await setLayout(page, 'stage');
    await comesTo(() => page.evaluate(async () => {
      const { db } = await import('/src/db.ts');
      return (await db.episodes.toArray()).flatMap((e) => e.guests ?? []).map((g) => g.brief).join(' | ');
    }), 'Flour to the elbow. Gives seconds to anyone thin. | groundsman, mud to the knee');
    await page.getByRole('button', { name: /^Bram Oake\. Open their profile/ }).click();
    await page.getByText('groundsman, mud to the knee').waitFor();
    await shot('profile');
    await page.getByRole('button', { name: 'Open in Cast' }).click();
    await page.getByRole('region', { name: 'New in this chapter' }).getByText('Bram Oake').waitFor();
    await fits(page);
    await shot('new-in-chapter');
    await page.getByRole('button', { name: 'Keep them' }).click();
    await page.getByRole('textbox', { name: 'What they are like' }).waitFor();
  });
  await at.close();
}

/** What either model says when a season is planned and its chapter outlined. */
const PLANNED = {
  title: 'The Unsigned Letter', question: 'Does the school stay open?', ending: 'The governors vote on the last day of term.',
  lines: [
    { kind: 'main', title: 'The vote', about: 'The governors want to close the school, and somebody inside is helping them.', who: ['Ada Vane'], steps: ['A letter from the governors is read out at breakfast.', 'An inspector moves into the empty tower.'] },
    { kind: 'personal', title: 'Ada and the piano', about: 'Ada has been offered a post in the city.', who: ['Ada Vane'], steps: ['Ada tells one person about the offer, and it is not Rowan.'] }
  ],
  seeds: [{ show: 'Ada closes the piano lid on a letter.', means: 'It is the offer from the city.' }],
  dates: [{ title: 'Harbour fair', what: 'Stalls along the quay.', kind: 'festival', month: 'January', date: 20 }],
  currents: [{ text: 'The post arrives at breakfast, and one letter has no name on it.', kind: 'thread', who: ['Ada Vane'] }]
};

/** The season's plan: made as the story opens, shown without spoiling, changed, played, and planned again. */
async function season(browser, base, label, device) {
  const at = await open(browser, base, label, device, seed, PLANNED);
  const { page, step, shot } = at;
  const plan = (read) => page.evaluate(async (path) => {
    const { db } = await import('/src/db.ts');
    const s = (await db.seasons.toArray()).at(-1);
    return path.split('.').reduce((v, k) => v?.[k], s) ?? null;
  }, read);
  const journal = page.locator('aside.sheet-panel');
  const openJournal = () => page.getByRole('button', { name: 'Journal' }).first().click();
  await step('it is planned while the first page is read, and the chapter outlined from it', async () => {
    await comesTo(() => plan('storyline.question'), 'Does the school stay open?');
    await comesTo(() => page.evaluate(async () => {
      const { db } = await import('/src/db.ts');
      return (await db.episodes.toArray())[0].plotTargets?.[0]?.text ?? null;
    }), 'The post arrives at breakfast, and one letter has no name on it.');
    const outline = await page.evaluate(() => window.models.filed.at(-1));
    expect(outline.includes('Next: A letter from the governors is read out at breakfast.'), 'the outline did not get the plan');
  });
  await step('the Journal says what the season asks, and keeps the rest to itself', async () => {
    await openJournal();
    await journal.getByText('Does the school stay open?').waitFor();
    await journal.getByText('Harbour fair').waitFor();
    expect(await journal.getByText('An inspector moves').count() === 0, 'what is ahead was given away');
    await fits(page);
    await shot('journal');
  });
  await step('what is ahead can be read and changed', async () => {
    await journal.getByRole('button', { name: 'Show what is ahead (may spoil)' }).click();
    await journal.getByRole('textbox', { name: 'The vote, step 2' }).fill('An inspector arrives by boat.');
    await journal.getByRole('textbox', { name: 'Something of your own that should happen' }).fill('The kitchen cat goes missing');
    await journal.getByRole('button', { name: 'Add it' }).click();
    await journal.getByText('The kitchen cat goes missing').first().waitFor();
    await comesTo(() => plan('storyline.lines.0.steps.1.text'), 'An inspector arrives by boat.');
    expect(await plan('storyline.lines.0.steps.1.by') === 'author', 'the change is not the author\'s');
    await fits(page);
    await shot('ahead');
    await journal.getByRole('button', { name: 'Hide what is ahead' }).click();
  });
  await step('a chapter that ends says what came of it', async () => {
    await journal.getByRole('button', { name: 'Done' }).click();
    await page.evaluate(() => {
      window.models.kept = { ...window.models.kept, steps: [{ n: 1, happened: 'yes' }], title: 'Porridge and Bad News', line: 'Ada reads the letter out, and nobody finishes breakfast.' };
    });
    await page.getByRole('button', { name: 'More', exact: true }).first().click();
    await page.getByRole('menuitem', { name: 'End chapter' }).click();
    await page.getByText(/^Chapter ended\./).waitFor();
    await openJournal();
    await journal.getByText('A letter from the governors is read out at breakfast.').waitFor();
    await journal.getByText('Chapter 1:').waitFor();
    await fits(page);
    await shot('told');
  });
  await step('and leaves a line in the story so far, which can be put right', async () => {
    await journal.getByText('Ada reads the letter out, and nobody finishes breakfast.').waitFor();
    await journal.getByRole('button', { name: /^Chapter 1 · Porridge and Bad News/ }).click();
    await journal.getByRole('textbox', { name: 'In a line' }).fill('Rowan reads the letter out, and nobody finishes breakfast.');
    await journal.getByRole('textbox', { name: 'What happened' }).focus();
    await fits(page);
    await shot('so-far');
    await journal.getByRole('button', { name: /^Chapter 1 · Porridge and Bad News/ }).click();
    await journal.getByText('Rowan reads the letter out, and nobody finishes breakfast.').waitFor();
  });
  await step('planned again with a wish, it keeps what happened, and can be undone', async () => {
    await page.evaluate((next) => { window.models.kept = next; }, {
      question: 'Who is helping the governors?', ending: 'It comes out at the fair.', currents: [{ text: 'The new inspector asks Ada to play for him.' }],
      lines: [{ kind: 'main', title: 'The vote', about: 'The governors have a friend at the school.', steps: ['The inspector knows a name he should not.'] }]
    });
    await journal.getByRole('button', { name: 'Redraft' }).first().click();
    await journal.getByRole('textbox', { name: /What should be different in what is ahead/ }).fill('less about the vote');
    await journal.getByRole('button', { name: 'Redraft' }).first().click();
    await journal.getByText('Who is helping the governors?').waitFor();
    await journal.getByText('A letter from the governors is read out at breakfast.').waitFor();
    const sent = await page.evaluate(() => window.models.filed.find((s) => s.includes('The author asks: "less about the vote"')) ?? '');
    expect(sent.includes('Happened: A letter from the governors'), 'the new plan was not told what happened');
    const steps = await page.evaluate(async () => {
      const { db } = await import('/src/db.ts');
      return (await db.seasons.toArray())[0].storyline.lines.map((l) => l.steps.map((s) => `${s.status} ${s.text}`).join('; ')).join(' | ');
    });
    expect(steps.includes('ahead An inspector arrives by boat.; ahead The inspector knows a name he should not.'), `the author's step was lost: ${steps}`);
    expect(steps.includes('The kitchen cat goes missing'), 'the author\'s own story was lost');
    await journal.getByRole('button', { name: 'Undo redraft' }).click();
    await journal.getByText('Does the school stay open?').waitFor();
    await fits(page);
  });
  await at.close();
}

/** Things: what the player carries, what the AI hid, and one changing hands in the story. */
async function things(browser, base, label, device) {
  const at = await open(browser, base, label, device, seed);
  const { page, step, shot, say, asked } = at;
  const sheet = page.locator('aside.sheet-panel');
  const journal = sheet.getByRole('region', { name: 'Things', exact: true });
  const openJournal = () => page.getByRole('button', { name: 'Journal' }).first().click();
  await step('the story keeps track once it is asked to, starting with what you carry', async () => {
    await openJournal();
    await journal.getByRole('button', { name: 'Keep track of things' }).click();
    await journal.getByRole('textbox', { name: 'A thing that matters' }).fill('brass key');
    await journal.getByRole('button', { name: 'Add', exact: true }).click();
    await journal.getByRole('textbox', { name: 'What it is' }).fill('opens the boathouse');
    await journal.getByRole('combobox', { name: 'Where it is now' }).focus();
    await fits(page);
    await shot('added');
  });
  await step('what the AI thinks up for others stays out of sight', async () => {
    await page.evaluate(() => {
      window.models.kept = { things: [
        { name: 'ledger', note: 'two sets of figures', who: 'Ada Vane' }, { name: 'tin box', note: 'dented, locked', place: 'The Anchor', spot: 'under the slip' }
      ] };
    });
    await journal.getByRole('button', { name: 'Write some for me' }).click();
    await journal.getByRole('textbox', { name: 'Anything in particular?' }).fill('something Ada hides');
    await journal.getByRole('button', { name: 'Write them' }).click();
    await journal.getByRole('button', { name: 'Show 2 you have not come across (may spoil)' }).waitFor();
    expect(await journal.getByText('ledger').count() === 0, 'what Ada hides was given away');
    const sent = await page.evaluate(() => window.models.filed.at(-1));
    expect(sent.includes('The author asks for: "something Ada hides"') && sent.includes('- brass key (opens the boathouse): Rowan has it'), 'the call was not told what is there');
    await fits(page);
    await shot('hidden');
  });
  await step('taking one out puts the move in the box, and the story moves it on', async () => {
    await journal.getByRole('button', { name: 'Take it out' }).click();
    const box = page.getByPlaceholder(/What do you do/);
    await comesTo(() => box.inputValue(), 'I take out the brass key.');
    await say('I take out the brass key and give it to Ada.', {
      reply: '@Ada Vane\n*closes her hand on it* "Where did you find this?"',
      kept: { things: [{ name: 'brass key', where: 'Ada Vane' }] }
    });
    await page.getByText('Where did you find this?').first().waitFor();
    const sent = await asked();
    expect(sent.includes('Rowan carries: brass key (opens the boathouse).'), 'the writer was not told what Rowan carries');
    expect(sent.includes('Carries (others know of it only if they have seen it): ledger (two sets of figures)'), 'nor what Ada does');
    await openJournal();
    await journal.getByRole('button', { name: /^brass key · Ada Vane/ }).waitFor();
    await fits(page);
    await shot('moved');
    await sheet.getByRole('button', { name: 'Done' }).click();
  });
  await step('people and places show what they have', async () => {
    await goTo(page, 'cast');
    await page.getByText('Ada Vane').first().click();
    await page.getByRole('button', { name: 'Remembers and carries' }).click();
    await page.getByRole('button', { name: /^brass key/ }).waitFor();
    await page.getByRole('button', { name: /^ledger/ }).click();
    await page.getByRole('combobox', { name: 'Where it is now' }).selectOption({ label: 'The Anchor' });
    await comesTo(() => page.getByRole('button', { name: /^ledger/ }).count(), 0);
    await fits(page);
    await shot('card');
    await goTo(page, 'locations');
    await page.getByText('The Anchor').first().click();
    await page.getByRole('button', { name: /^ledger/ }).waitFor();
    await page.getByRole('button', { name: /^tin box/ }).scrollIntoViewIfNeeded();
    await fits(page);
    await shot('place');
  });
  await at.close();
}

/** The lorebook: written, looked up when it comes up, changed by the story, and there in the world editor too. */
async function lore(browser, base, label, device) {
  const at = await open(browser, base, label, device, seed);
  const { page, step, shot, say, asked } = at;
  const sheet = page.locator('aside.sheet-panel');
  const book = sheet.getByRole('region', { name: 'Lorebook' });
  const openJournal = () => page.getByRole('button', { name: 'Journal' }).first().click();
  const court = 'The Tide Court settles quarrels between boats. It sits on the first Monday, in the net loft.';
  await step('an entry with only a name can be written for you', async () => {
    await page.evaluate((text) => { window.models.kept = { entries: [{ name: 'Tide Court', also: ['the Court'], text }] }; }, court);
    await openJournal();
    await book.getByRole('textbox', { name: 'Add an entry' }).fill('Tide Court');
    await book.getByRole('button', { name: 'Add', exact: true }).click();
    await book.getByRole('button', { name: 'Write it for me' }).click();
    await comesTo(() => book.getByRole('textbox', { name: 'What everyone knows' }).inputValue(), court);
    expect(await book.getByRole('textbox', { name: 'Other names for it, with commas' }).inputValue() === 'the Court', 'its other name is missing');
    await fits(page);
    await shot('written');
    await book.getByRole('button', { name: 'Tide Court' }).click();
  });
  await step('and more are written about what is asked for', async () => {
    await page.evaluate(() => {
      window.models.kept = { entries: [
        { name: 'Skerry', also: [], text: 'A game with six flat stones and a chalk line. Loser buys.' }, { name: 'Tide Court', text: 'Again.' }, { name: 'Ada Vane', text: 'A person.' }
      ] };
    });
    await book.getByRole('textbox', { name: 'Or have some written' }).fill('what they play');
    await book.getByRole('button', { name: 'Write them' }).click();
    await page.getByText('Added Skerry.').waitFor();
    const sent = await page.evaluate(() => window.models.filed.at(-1));
    expect(sent.includes('The author asks for: "what they play"') && sent.includes('- Tide Court: The Tide Court settles'), 'the call was not told what is there');
    await fits(page);
    await shot('book');
    await sheet.getByRole('button', { name: 'Done' }).click();
  });
  await step('the writer reads one when it comes up, and only then', async () => {
    await say('"What did the court decide?" I ask Ada.', { reply: '@Ada Vane\n"That it is nobody\'s business."', kept: {} });
    await page.getByText('That it is nobody').first().waitFor();
    const sent = await asked();
    expect(sent.includes(`## The world, where it touches this moment\n- Tide Court: ${court}`), 'the entry did not reach the writer');
    expect(!sent.includes('chalk line'), 'one nobody mentioned did');
  });
  await step('a chapter that ends adds to it, and says how things stand now', async () => {
    await page.evaluate(() => {
      window.models.kept = { title: 'The Court', line: 'Ada will not say.', lore: [
        { name: 'the Court', now: 'It has moved to the chapel since the fire.' }, { name: 'Lamplighters', text: 'A guild of six who keep the harbour lamps lit, paid by the Court.' }
      ] };
    });
    await page.getByRole('button', { name: 'More', exact: true }).first().click();
    await page.getByRole('menuitem', { name: 'End chapter' }).click();
    await page.getByText(/^Chapter ended\./).waitFor();
    await openJournal();
    await book.getByRole('button', { name: /^Tide Court It has moved to the chapel/ }).waitFor();
    await book.getByRole('button', { name: /^Lamplighters/ }).click();
    await book.getByText('The story added this one.').waitFor();
    await fits(page);
    await shot('grown');
    await sheet.getByRole('button', { name: 'Done' }).click();
  });
  await step('it is in the world editor too, where a fresh take leaves alone what is not the AI\'s', async () => {
    await page.getByRole('button', { name: 'More', exact: true }).first().click();
    await page.getByRole('menuitem', { name: 'Edit world' }).click();
    await sheet.getByRole('button', { name: 'Lore', exact: true }).click();
    await page.evaluate(() => { window.models.kept = { entries: [{ name: 'Smoke Night', text: 'Fires along the shore on the shortest day.' }] }; });
    await sheet.getByRole('button', { name: 'Redraft' }).last().click();
    await sheet.getByRole('button', { name: 'Redraft' }).last().click();
    await sheet.getByRole('button', { name: /^Smoke Night/ }).waitFor();
    await comesTo(() => sheet.getByRole('button', { name: /^Skerry/ }).count(), 0);
    await sheet.getByRole('button', { name: /^Tide Court/ }).scrollIntoViewIfNeeded();
    await fits(page);
    await shot('editor');
    await sheet.getByRole('button', { name: 'Undo redraft' }).click();
    await sheet.getByRole('button', { name: /^Skerry/ }).waitFor();
  });
  await at.close();
}

/** "Suggest a change" reaches the lorebook, background people, things and the season's plan, and Undo takes it all back. */
async function change(browser, base, label, device) {
  const at = await open(browser, base, label, device, seed, PLANNED);
  const { page, step, shot } = at;
  const sheet = page.locator('aside.sheet-panel');
  /** The world as these parts have it, in a line each. */
  const parts = () => page.evaluate(async () => {
    const { db } = await import('/src/db.ts');
    const [w, s] = [(await db.worlds.toArray())[0], (await db.seasons.toArray()).at(-1)];
    const things = [...await db.characters.toArray(), ...await db.locations.toArray()].flatMap((h) => (h.inventory ?? h.items ?? []).map((i) => `${i.name}: ${h.name}`));
    return [
      (w.lore ?? []).map((e) => `${e.name}: ${e.text}`).join(' | '), (w.walkOns ?? []).map((p) => `${p.name}, ${p.role}`).join(' | '), things.join(' | '),
      s.storyline?.lines[0].steps[0].text
    ].join('\n');
  });
  const before = 'Tide Court: It settles quarrels between boats.\nMrs Pell, school cook | Dunstan Hale, landlord | Pedlar Joan, sells ribbon and gossip\nledger: Ada Vane\nA letter from the governors is read out at breakfast.';
  await step('a change is asked for in plain words, and the AI sees every part', async () => {
    await comesTo(() => page.evaluate(async () => {
      const { db } = await import('/src/db.ts');
      return (await db.episodes.toArray())[0].plotTargets?.length ?? 0;
    }), 1);
    await page.evaluate(async () => {
      const { db } = await import('/src/db.ts');
      const world = (await db.worlds.toArray())[0];
      const ada = (await db.characters.toArray()).find((c) => c.name === 'Ada Vane');
      await db.worlds.update(world.id, { things: true, lore: [{ id: 'court', name: 'Tide Court', text: 'It settles quarrels between boats.', by: 'ai' }] });
      await db.characters.update(ada.id, { inventory: [{ id: 'ledger', name: 'ledger', qty: 1 }] });
      window.models.kept = { reply: 'The court gets its new name everywhere, and Mrs Pell sits on it.', changes: [
        { target: 'lore:Tide Court', field: 'name', text: 'Sea Court', why: 'its new name' }, { target: 'lore:Tide Court', text: 'It settles quarrels at sea.', why: 'what it does now' },
        { target: 'background:Mrs Pell', field: 'role', text: 'cook, and judge at the Sea Court', why: 'she sits on it' },
        { target: 'new-background', name: 'Corin', role: 'clerk of the court', age: '19', text: 'Ink on both cuffs.', inside: 'The Anchor', why: 'it needs a clerk' },
        { target: 'thing:ledger', field: 'where', text: 'The Anchor, under the slip', why: 'the court took it' },
        { target: 'plan:5', text: 'A letter from the Sea Court is read out at breakfast.', why: 'its new name' }, { target: 'remove-background:Pedlar Joan', text: '', why: 'she is not needed' }
      ] };
    });
    await page.getByRole('button', { name: 'More', exact: true }).first().click();
    await page.getByRole('menuitem', { name: 'Edit world' }).click();
    await sheet.getByRole('button', { name: 'Context', exact: true }).click();
    await sheet.getByPlaceholder(/Magic should cost/).fill('The Tide Court is called the Sea Court now, and Mrs Pell sits on it.');
    await sheet.getByRole('button', { name: 'Suggest changes' }).click();
    await sheet.getByText('Lorebook · Tide Court, its name').waitFor();
    const sent = await page.evaluate(() => window.models.filed.at(-1));
    for (const part of ['- Mrs Pell (school cook, sixties), at The Academy:', '- Tide Court: It settles', '- ledger: Ada Vane has it', '5. Ahead: A letter from the governors', '"Tide Court" appears in:']) {
      expect(sent.includes(part), `the AI was not told: ${part}`);
    }
    await sheet.getByText('Lorebook · Tide Court, its name').scrollIntoViewIfNeeded();
    await fits(page);
    await shot('list');
  });
  await step('what is still to come in the season is not given away', async () => {
    await sheet.getByText('Rewords one line of what is still to come.').waitFor();
    expect(await sheet.getByText('A letter from the Sea Court').count() === 0, 'the plan was laid out');
    await sheet.getByRole('button', { name: 'show it (may spoil)' }).click();
    await sheet.getByText('A letter from the Sea Court').waitFor();
    await sheet.getByText('Remove Pedlar Joan').scrollIntoViewIfNeeded();
    await fits(page);
    await shot('plan');
  });
  await step('the ticked ones are made at once, and a removal only when it is ticked', async () => {
    await sheet.getByRole('button', { name: 'Apply 6 changes' }).click();
    await sheet.getByText('Applied 6 changes.').waitFor();
    await comesTo(parts, 'Sea Court: It settles quarrels at sea.\nMrs Pell, cook, and judge at the Sea Court | Dunstan Hale, landlord | Pedlar Joan, sells ribbon and gossip | Corin, clerk of the court\n' +
      'ledger: The Anchor\nA letter from the Sea Court is read out at breakfast.');
  });
  await step('and Undo takes them all back', async () => {
    await sheet.getByRole('button', { name: 'undo', exact: true }).first().click();
    await sheet.getByText('Undone.').waitFor();
    await comesTo(parts, before);
    await fits(page);
  });
  await at.close();
}

/** What either model says while a world is made: every step reads its own part of it. */
const MADE = {
  // The cards.
  size: 'big', feel: 'story', you: { name: 'Rowan', age: 17, role: 'new student', description: 'You moved here a week ago.' }, fromNotes: ['Ada Vane', 'Professor Oake'],
  characters: [{ name: 'Ada Vane', age: 17, role: 'student', description: 'Keeps the boats, and everyone waiting.', line: 'Move over.', want: 'to row', place: 'The Academy' }],
  around: ['Professor Oake: teaches Herbology'], locations: [{ name: 'The Academy', description: 'A school on a cliff.', people: ['Ada Vane'] }],
  links: [{ from: 'Ada Vane', to: 'you', kind: 'friend', note: 'you share a desk' }], openingLocationIndex: 0,
  // The world, its opening and its sheets.
  title: 'The Tide Cup', line: 'A school on a cliff, and a boat race nobody forgets.', premise: 'Term starts, and the school\'s best boat is gone.', rules: ['Nobody drowns.'],
  opens: { month: 'September', date: 1, year: 2020 }, setting: 'A school on a cliff above a fishing village.', laws: 'Magic is taught, and rowing is not.', powers: 'The Head, and the Tide Court below.', life: 'Lessons, then boats.',
  history: 'The old hall burned down twenty years ago.', tensions: 'The best boat is gone.', tone: 'Warm and wry.',
  name: 'Ada Vane', role: 'student', age: '17', summary: 'Keeps the boats of The Academy.', backstory: 'Grew up on the quay.', lifeNow: 'Up before the bell.', appearance: 'Tall.',
  looks: { face: 'long', hair: 'red' }, speechStyle: 'Talks fast.', desires: 'To row.', goal: 'to fit in', anchors: ['Never lies to a friend.', 'Hates waiting.'], exampleLines: ['Move over.'],
  relationships: [{ targetName: 'Rowan', kind: 'friend', note: 'you share a desk' }], inhabitants: 'Students.', facts: ['Term started today.'], threads: ['Who took the boat?'],
  // What there is besides.
  places: [
    { name: 'Boat shed', also: ['the shed'], inside: 'The Academy', summary: 'Six boats and five oars. The rowers hide here from the rain.', atmosphere: 'Tar and wet rope.', inhabitants: 'Rowers, before breakfast.' },
    { name: 'Skerry', inside: '', summary: 'The village under the cliff. Everybody goes there on Saturdays.', atmosphere: 'Gulls and frying fish.', inhabitants: 'Boat families.' }
  ],
  entries: [{ name: 'Tide Court', also: ['the Court'], text: 'It settles quarrels between boats, on the first Monday, in the net loft.' }],
  people: [
    { name: 'Professor Oake', role: 'teaches Herbology', age: '61', brief: 'Mud to the knee.', voice: 'Kind.', place: 'The Academy' },
    { name: 'Mrs Pell', role: 'school cook', age: 'sixties', brief: 'Gives seconds to anyone thin.', voice: 'Brisk.' }
  ],
  things: [{ name: 'boathouse key', note: 'on a red string', who: 'Ada Vane' }, { name: 'school scarf', who: 'Rowan' }],
  problems: [], question: 'Who took the boat?', ending: 'It comes back on the day of the race.',
  lines: [{ kind: 'main', title: 'The missing boat', about: 'Somebody wants the race called off.', who: ['Ada Vane'], steps: ['An oar washes up under the cliff.'] }],
  dates: [{ title: 'Lantern feast', what: 'Lamps on the water.', kind: 'festival', month: 'October', date: 31 }],
  type: 'classic', hue: 200
};

/** Making a big world: the cards, how big it is, everything written, and all of it there to look over. */
async function creation(browser, base, label, device) {
  const at = await open(browser, base, label, device, seed, MADE);
  const { page, step, shot } = at;
  const world = (read) => page.evaluate(async (path) => {
    const { db } = await import('/src/db.ts');
    const { useApp } = await import('/src/store/app.ts');
    return path.split('.').reduce((v, k) => v?.[k], await db.worlds.get(useApp.getState().creatingWorldId)) ?? null;
  }, read);
  const part = (name) => page.locator('[id^="part-"]').filter({ has: page.getByRole('button', { name: new RegExp(`^${name}`) }) }).first();
  const openPart = (name) => part(name).locator('> button').click();
  const size = page.getByRole('switch', { name: 'A big world' });
  await goTo(page, 'onboard');
  await step('the cards say who else is in it, and how big a world it is', async () => {
    await page.getByRole('textbox', { name: 'What\'s the story?' }).fill('A school on a cliff, years after the war in the books. I am new. Ada Vane rows, Professor Oake teaches Herbology.');
    await page.getByRole('button', { name: 'Build it with me' }).click();
    await page.getByRole('heading', { name: 'Meet the cast' }).waitFor();
    await page.getByText('Also in it, as background people: Professor Oake.').waitFor();
    expect(await size.getAttribute('aria-checked') === 'true', 'the size the model settled on is not shown');
    await size.scrollIntoViewIfNeeded();
    await fits(page);
    await shot('cards');
    await size.click();
    await comesTo(() => size.getAttribute('aria-checked'), 'false');
    await comesTo(() => world('creation.plan.big'), false);
    await size.click();
    await comesTo(() => world('creation.plan.big'), true);
  });
  await step('everything it needs is written', async () => {
    await page.getByRole('button', { name: 'Write this world' }).click();
    await page.getByRole('button', { name: 'Look it over' }).click({ timeout: 30_000 });
    expect(await page.getByText('did not finish').count() === 0, 'something was missed');
    await comesTo(() => world('lore.0.name'), 'Tide Court');
    await comesTo(() => world('walkOns.0.name'), 'Professor Oake');
    await comesTo(() => world('things'), true);
    await part('People').getByText('Ada Vane, and 2 in the background').waitFor();
    await part('The world').getByText('1 in the lorebook').waitFor();
    await fits(page);
    await shot('overview');
  });
  await step('background people can be looked over where the people are', async () => {
    await openPart('People');
    await page.getByRole('region', { name: 'The Academy' }).getByRole('button', { name: /^Professor Oake/ }).click();
    await page.getByRole('textbox', { name: 'What they are like' }).fill('Mud to the elbow.');
    await page.getByRole('textbox', { name: 'How they talk' }).focus();
    await comesTo(() => world('walkOns.0.brief'), 'Mud to the elbow.');
    await fits(page);
    await shot('people');
    await openPart('People');
  });
  await step('the rest of the map is there, and more of it for the asking', async () => {
    await part('Places').getByText('Skerry, The Academy, Boat shed').waitFor();
    await openPart('Places');
    await page.evaluate(() => { window.models.kept = { places: [{ name: 'Net loft', inside: 'Skerry', summary: 'Where the Tide Court sits. Nets hang from every beam.', atmosphere: 'Salt.', inhabitants: 'Old men mending.' }] }; });
    await page.getByRole('textbox', { name: 'Write several for me' }).fill('where the court sits');
    await part('Places').getByRole('button', { name: 'Write them' }).click();
    await page.getByText('Added Net loft.').waitFor();
    const sent = await page.evaluate(() => window.models.filed.at(-1));
    expect(sent.includes('The author asks for: "where the court sits"') && sent.includes('- Boat shed (in The Academy): Six boats'), 'the call was not told what is there');
    await part('Places').getByText('in Skerry').waitFor();
    await page.getByRole('textbox', { name: 'Write several for me' }).scrollIntoViewIfNeeded();
    await fits(page);
    await shot('places');
    await openPart('Places');
  });
  await step('the lorebook, the season and the things are where they belong', async () => {
    await openPart('The world');
    await part('The world').getByRole('button', { name: /^Tide Court/ }).scrollIntoViewIfNeeded();
    await fits(page);
    await shot('lorebook');
    await openPart('The world');
    await openPart('How it opens');
    const opening = part('How it opens');
    await opening.getByText('Who took the boat?').scrollIntoViewIfNeeded();
    expect(await page.getByText('An oar washes up').count() === 0, 'what is ahead was given away');
    await fits(page);
    await shot('season');
    // It opens when the idea says, and what the year brings stays on its date when that is changed.
    await opening.getByText('Chapter 1 opens on Tuesday, 1 September 2020.').waitFor();
    const feast = opening.locator('li, div, p').filter({ hasText: 'Lantern feast' }).last();
    expect((await feast.textContent()).includes('31 October'), `the feast is on ${await feast.textContent()}`);
    await opening.getByLabel('Start month').selectOption({ label: 'October' });
    await opening.getByText('Chapter 1 opens on Thursday, 1 October 2020.').waitFor();
    await comesTo(async () => (await feast.textContent()).includes('31 October'), true);
    await openPart('How it opens');
    await openPart('What is already true');
    await page.getByRole('button', { name: /^school scarf/ }).scrollIntoViewIfNeeded();
    await page.getByRole('button', { name: /Show 1 you have not come across/ }).waitFor();
    await fits(page);
    await shot('things');
    await openPart('What is already true');
  });
  await step('redrafting the whole world covers them too, and is undone in one go', async () => {
    await page.getByRole('button', { name: 'Redraft the whole world' }).click();
    const panel = page.getByRole('group', { name: 'Redraft the whole world' });
    for (const box of await panel.getByRole('checkbox').all()) await box.uncheck();
    for (const name of ['The lorebook', 'Background people', 'Things', 'The season’s plan']) await panel.getByRole('checkbox', { name }).check();
    await page.evaluate(() => {
      window.models.kept = {
        entries: [{ name: 'Lamplighters', text: 'A guild of six.' }], people: [{ name: 'Tam Reed', role: 'ferry clerk', age: '30', brief: 'Counts twice.' }],
        things: [{ name: 'brass whistle', who: 'Ada Vane' }], question: 'Who will light the lamps?', lines: [{ kind: 'main', title: 'The lamps', steps: ['One lamp goes out.'] }]
      };
    });
    await fits(page);
    await shot('redraft');
    await panel.getByRole('button', { name: 'Redraft', exact: true }).click();
    await panel.getByText(/^Redrafted the lorebook, background people, things, the season’s plan\./).waitFor();
    // The one whose sheet was changed by hand is the author's now.
    await comesTo(() => page.evaluate(async () => {
      const { db } = await import('/src/db.ts');
      const w = (await db.worlds.toArray()).find((x) => x.lore?.length);
      return [...w.lore, ...w.walkOns].map((x) => x.name).join(', ');
    }), 'Lamplighters, Professor Oake, Tam Reed');
    await panel.getByRole('button', { name: 'Undo redraft' }).click();
    await panel.getByText('Put back as it was.').waitFor();
    await comesTo(() => world('lore.0.name'), 'Tide Court');
    await comesTo(() => world('walkOns.1.name'), 'Mrs Pell');
  });
  await at.close();
}

/** What either model says when a sequel is planned, read as one answer for all its steps. */
const NEXT = {
  recap: 'The school stayed open by one vote.', inShort: 'The year the school was nearly closed.', premise: 'The boats are late, and the new librarian is on the first one.',
  opens: { month: 'April', date: 9, place: 'The Anchor' }, aims: ['Find out who wrote the letter.'], offscreen: 'Ada turned the city down.',
  people: [
    { name: 'Ada Vane', changes: [{ field: 'role', value: 'head of music', why: 'she stayed' }] },
    { name: 'Dunstan Hale', gone: 'He sold up.' }, { name: 'Pedlar Joan', changes: [{ field: 'role', value: 'landlady', why: 'she bought it' }, { field: 'place', value: 'The Anchor' }] }
  ],
  new: [{ name: 'Mr Pike', role: 'librarian', age: '29', brief: 'Shelves by colour.', voice: 'Whispers.', place: 'The Academy', why: 'nobody did it before' }],
  entries: [{ name: 'Tide Court', now: 'It sits in the chapel since the storm.', why: 'the storm' }]
};

/** The next season: its day and place, who came and went, everybody a little older, and one Undo. */
async function sequel(browser, base, label, device) {
  const at = await open(browser, base, label, device, seed);
  const { page, step, shot } = at;
  const sheet = page.locator('aside.sheet-panel');
  const world = () => page.evaluate(async () => {
    const { db } = await import('/src/db.ts');
    const { partsForDay, worldCalendar } = await import('/src/worldOps.ts');
    const w = (await db.worlds.toArray())[0];
    const chapter = (await db.episodes.toArray()).find((e) => e.seasonId === w.activeSeasonId && e.status === 'active');
    if (!chapter) return 'between seasons';
    const day = partsForDay(worldCalendar(w), chapter.storyDay);
    return [
      (w.walkOns ?? []).map((p) => `${p.name}, ${p.role}, ${p.age}`).join(' | '), w.lore?.[0]?.now ?? '', (await db.characters.toArray()).map((c) => `${c.name} ${c.age}`).sort().join(' | '),
      `${day.dayOfMonth} ${day.monthName}, year ${day.year}, ${chapter.location}`
    ].join('\n');
  });
  await step('a sequel is planned from the whole world', async () => {
    await page.evaluate(async (next) => {
      const { db } = await import('/src/db.ts');
      const w = (await db.worlds.toArray())[0];
      const e = (await db.episodes.toArray())[0];
      await db.worlds.update(w.id, { lore: [{ id: 'court', name: 'Tide Court', text: 'It settles quarrels between boats.' }], calendar: { ...w.calendar, currentDay: 300 } });
      await db.episodes.update(e.id, { storyDay: 1, storyDayEnd: 300, wrap: { recap: 'The Tide Court voted, and the school stayed open.', beats: [], guestEffects: [] } });
      window.models.kept = next;
    }, NEXT);
    await page.getByRole('button', { name: 'More', exact: true }).first().click();
    await page.getByRole('menuitem', { name: 'Start a sequel…' }).click();
    await sheet.getByRole('radio', { name: 'A season' }).click();
    await shot('ask');
    await sheet.getByRole('button', { name: 'Plan the sequel' }).click();
    await sheet.getByText('It opens on').waitFor();
    await sheet.getByText(/9 April, Year 2/).waitFor();
    expect(await sheet.getByRole('combobox', { name: 'Place' }).evaluate((el) => el.selectedOptions[0].textContent) === 'The Anchor', 'it does not open where the plan says');
    await sheet.getByRole('combobox', { name: 'Place' }).scrollIntoViewIfNeeded();
    await fits(page);
    await shot('opens');
  });
  await step('the day is the author\'s to change, and every change is there to untick', async () => {
    await sheet.getByRole('combobox', { name: 'Day' }).selectOption('12');
    await sheet.getByText(/12 April, Year 2/).waitFor();
    for (const text of ['A year older', 'Leaves the story', 'New this season', 'As it stands now']) await sheet.getByText(text).first().waitFor();
    await sheet.getByRole('checkbox', { name: /^Pedlar Joan · Usually at/ }).uncheck();
    await sheet.getByRole('heading', { name: 'Background people' }).scrollIntoViewIfNeeded();
    await fits(page);
    await shot('changes');
    await sheet.getByRole('heading', { name: 'Lorebook' }).scrollIntoViewIfNeeded();
    await shot('lore');
  });
  let before = '';
  await step('the season opens then and there, with everyone as they are now', async () => {
    before = await world();
    await sheet.getByRole('button', { name: 'Start season 2' }).click();
    await comesTo(world, 'Mrs Pell, school cook, sixties | Pedlar Joan, landlady, 45 | Mr Pike, librarian, 29\nIt sits in the chapel since the storm.\nAda Vane 35 | Rowan 31\n12 April, year 2, The Anchor');
    await fits(page);
  });
  await step('the new season opens on a clean page, and the last one is a press away', async () => {
    // What can be seen, not the book's hidden copy that it measures its pages with.
    await comesTo(() => page.evaluate(() => {
      const line = [...document.querySelectorAll('*')].filter((el) => el.children.length === 0 && el.textContent.trim() === 'Season two · Chapter one').some((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      });
      return line ? 'its heading is in view' : 'its heading is out of view';
    }), 'its heading is in view');
    await page.waitForTimeout(300);
    expect(await page.getByText('The bell goes.').count() === 0, 'the last season is still on the page');
    await shot('started');
    // In the book it comes on the last page of the opening.
    const book = page.locator('.book-leaf');
    const next = page.getByRole('button', { name: 'Next page' });
    for (let turns = 0; turns < 6 && await next.count() && await next.isEnabled(); turns += 1) {
      await next.click();
      await page.waitForTimeout(900);
    }
    await (await book.count() ? book : page).getByRole('button', { name: 'Show earlier seasons' }).first().click();
    await page.getByText('The bell goes.').first().waitFor();
    await comesTo(() => page.getByRole('button', { name: 'Show earlier seasons' }).count(), 0);
    await shot('older');
  });
  await step('one Undo takes the whole season back', async () => {
    await page.getByRole('button', { name: 'Undo the sequel' }).click();
    await comesTo(world, before);
    await comesTo(() => page.getByText('Season two').count(), 0);
    await page.getByText('The bell goes.').first().waitFor();
  });
  await at.close();
}

await runGroups(Object.fromEntries([
  ...each('creation', creation), ...each('people', people), ...each('story', story), ...each('season', season), ...each('things', things), ...each('lore', lore),
  ...each('change', change), ...each('sequel', sequel)
]), { port: 5247 });
