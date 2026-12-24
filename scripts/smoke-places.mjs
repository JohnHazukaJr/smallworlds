/**
 * Places in the running app: the story finds the ones there are, rooms lie in their homes, and
 * doubles can be tidied up. With stand-ins for the models, so nothing here costs money.
 *
 *   npm run smoke:places        (SMOKE_ONLY, SMOKE_SHOTS and SMOKE_VERBOSE as in smokeKit.mjs)
 */
import { comesTo, each, expect, fits, inView, open, runGroups } from './smokeKit.mjs';

// ---------- what runs in the page ----------

/** A harbour town: the scene is in a tavern, Ada has a flat with a kitchen, and an older version left doubles. */
async function seed() {
  const { db, uid } = await import('/src/db.ts');
  const { createWorld, emptyCharacter, emptyLocation } = await import('/src/worldOps.ts');
  const { useSettings } = await import('/src/store/settings.ts');
  const { useApp } = await import('/src/store/app.ts');
  const { beatsToProse } = await import('/src/ai/beatProtocol.ts');

  useSettings.setState({
    providers: [{ id: 'router', kind: 'openai', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'smoke' }],
    proseModel: { providerId: 'router', model: 'moonshotai/kimi-k3.1-pro' }, utilityModel: { providerId: 'router', model: 'anthropic/claude-haiku-5.5' }
  });
  const world = await createWorld({ title: 'Smoke Harbour', line: 'Fog and debts.', bible: 'A harbour town.', premise: 'Debts come due.' });
  const episode = await db.episodes.where('worldId').equals(world.id).first();
  const player = await db.characters.where('worldId').equals(world.id).first();
  await db.characters.update(player.id, { name: 'Rowan', age: '30' });
  const ada = emptyCharacter(world.id, { name: 'Ada Vane', role: 'registrar', age: '34', hue: 200, relationships: [{ targetId: player.id, kind: 'friend', note: '' }] });
  await db.characters.add(ada);

  let made = Date.now() - 100_000;
  const place = (name, over = {}) => emptyLocation(world.id, { name, createdAt: made++, ...over });
  const town = place('Saltmere', { summary: 'A fog harbour town.' });
  const harbour = place('Harbour', { parentId: town.id });
  const hook = place('The Hook Tavern', { parentId: harbour.id, summary: 'Low beams and lamp smoke.' });
  const flat = place('Ada’s flat', { parentId: town.id, residentIds: [ada.id], summary: 'Two rooms over the bakery.' });
  const kitchen = place('Kitchen', { parentId: flat.id });
  // What an older version left behind.
  const again = place('Ada’s apartment', { parentId: town.id, atmosphere: 'Flour and coal.' });
  const bedroom = place('Ada’s bedroom', { parentId: town.id });
  await db.locations.bulkAdd([town, harbour, hook, flat, kitchen, again, bedroom]);

  await db.episodes.update(episode.id, { castIds: [player.id, ada.id], locationId: hook.id, location: hook.name, createdAt: made });
  const beats = [{ role: 'narrator', text: 'The stove ticks.' }];
  await db.turns.bulkAdd([
    { episodeId: episode.id, worldId: world.id, id: uid(), role: 'user', mode: 'act', text: 'I shut the door behind me.', createdAt: made++ },
    { episodeId: episode.id, worldId: world.id, id: uid(), role: 'narrator', mode: null, text: beatsToProse(beats), beats, createdAt: made++ }
  ]);
  useApp.setState({ layout: 'write' });
  useApp.getState().openWorld(world.id);
  return { worldId: world.id, episodeId: episode.id, ids: { ada: ada.id, town: town.id, hook: hook.id, flat: flat.id, kitchen: kitchen.id, again: again.id, bedroom: bedroom.id } };
}

/** The saved places: "Kitchen in Ada’s flat". */
const placesNow = (page, worldId) => page.evaluate(async (id) => {
  const { db } = await import('/src/db.ts');
  const all = await db.locations.where('worldId').equals(id).toArray();
  return all.map((p) => [p.name, all.find((q) => q.id === p.parentId)?.name].filter(Boolean).join(' in ')).sort();
}, worldId);

const goTo = (page, screen) => page.evaluate(async (to) => (await import('/src/store/app.ts')).useApp.getState().go(to), screen);

// ---------- the groups ----------

/** The scene goes where the story goes, to the place there is. */
async function moves(browser, base, label, device) {
  const at = await open(browser, base, label, device, seed);
  const { page, seeded, step, shot, say } = at;
  /** The header names the place the scene is in, and the chapter is at that very place. */
  const isIn = async (name, home) => {
    await comesTo(() => page.evaluate(async (id) => {
      const { db } = await import('/src/db.ts');
      const place = await db.locations.get((await db.episodes.get(id)).locationId);
      return `at ${place?.name} in ${(await db.locations.get(place?.parentId ?? ''))?.name}`;
    }, seeded.episodeId), `at ${name} in ${home}`);
    await page.locator('.story-head-sub').getByText(new RegExp(`· ${name}$`, 'i')).waitFor();
  };
  const before = await placesNow(page, seeded.worldId);
  const same = () => comesTo(async () => (await placesNow(page, seeded.worldId)).join(), before.join());

  await step('a place under another name is the one there is', async () => {
    await say('I walk Ada home.', { reply: '@narration\nThe stairs creak.', kept: { movedTo: { newPlace: 'Ada Vane’s place' } } });
    await isIn('Ada’s flat', 'Saltmere');
    await same();
    const filed = await page.evaluate(() => window.models.filed.find((t) => t.includes('Saved places')) ?? '');
    expect(filed.includes('  - Ada’s flat (Ada Vane)\n    - Kitchen'), 'the pass was not given every place, rooms under their home');
  });
  await step('the kitchen is the one in the home you are in', async () => {
    await say('I go through to the kitchen.', { reply: '@narration\nA kettle on the ring.', kept: { movedTo: { place: 'the kitchen' } } });
    await isIn('Kitchen', 'Ada’s flat');
    await same();
  });
  await step('a new room goes inside its home, and Undo takes it away', async () => {
    await say('I look for the bathroom.', { reply: '@narration\nCold tiles.', kept: { movedTo: { newPlace: 'The bathroom' } } });
    await page.getByText('New place: Bathroom').waitFor();
    await isIn('Bathroom', 'Ada’s flat');
    await fits(page);
    await shot('new-room');
    await page.getByRole('button', { name: 'undo', exact: true }).click();
    await isIn('Kitchen', 'Ada’s flat');
    await same();
  });
  await step('a home nobody has saved is made with its first room, and both can be taken back', async () => {
    await say('We go to my own place.', { reply: '@narration\nYour own four walls.', kept: { movedTo: { newPlace: 'Kitchen', inside: 'Rowan’s house' } } });
    await isIn('Kitchen', 'Rowan’s house');
    const now = await placesNow(page, seeded.worldId);
    expect(now.includes('Rowan’s house in Saltmere'), `the house is not in the town: ${now.join(', ')}`);
    await page.getByRole('button', { name: 'undo', exact: true }).click();
    await isIn('Kitchen', 'Ada’s flat');
    await same();
  });
  await at.close();
}

/** Homes and their rooms on the Places screen, and tidying up what an older version left. */
async function tidy(browser, base, label, device) {
  const at = await open(browser, base, label, device, seed);
  const { page, seeded, step, shot } = at;
  const rooms = page.getByRole('group', { name: 'Rooms in Ada’s flat' });
  const title = page.getByRole('textbox', { name: 'Place name' });
  // On the cover the list lies above the form, with a home as one entry.
  const stacked = label === 'tidy:fold8-cover';
  const sheet = page.locator('.sheet-panel');
  /** What is filled in under a heading of the form. */
  const field = (name) => page.getByText(name, { exact: true }).first().locator('xpath=../..').locator('input, select, textarea');
  const entries = () => page.getByRole('button', { name: 'Go here' }).count();
  const before = await placesNow(page, seeded.worldId);

  await step('rooms are found in their home', async () => {
    await goTo(page, 'locations');
    await page.getByText('Ada’s flat', { exact: true }).first().click();
    await rooms.getByRole('button', { name: 'Kitchen' }).click();
    await page.waitForFunction((el) => document.querySelector(el)?.value === 'Kitchen', 'input[aria-label="Place name"]');
    await page.getByText('in Ada’s flat · Saltmere').waitFor();
    // Seven places, the scene is at one of them, and the page has a button of its own. On the cover the kitchen has no entry.
    expect(await entries() === (stacked ? 6 : 7), `${await entries()} entries to go to`);
    if (stacked) await page.getByText('1 room', { exact: true }).waitFor();
    await fits(page);
    await shot('rooms');
  });
  await step('a room can be added to it', async () => {
    await rooms.getByRole('button', { name: '+ room' }).click();
    expect(await field('Inside').inputValue() === seeded.ids.flat, 'it is not set to go inside the flat');
    await page.getByRole('button', { name: 'cancel' }).click();
  });
  await step('Tidy up shows what is there twice, and rooms outside their home', async () => {
    // The third is what the AI reads in the cards: the harbour by its number is in the town already.
    await page.evaluate(() => { window.models.kept = { same: [], inside: [{ n: 2, in: 1 }], homes: [] }; });
    await page.getByRole('button', { name: 'Tidy up (2)' }).click();
    await page.getByText('Ada’s apartment is the same place as Ada’s flat').waitFor();
    await page.getByText('Ada’s bedroom goes inside Ada’s flat').waitFor();
    expect(await page.getByRole('checkbox', { checked: true }).count() === 2, 'they are not both ticked');
    await page.waitForTimeout(400);
    await fits(page);
    // The sheet stands on the tab bar, or on the edge of the screen where there is none.
    const gap = await sheet.evaluate((el) => (document.querySelector('.tabbar')?.getBoundingClientRect().top ?? innerHeight) - el.getBoundingClientRect().bottom);
    expect(Math.abs(gap) <= 1, `there are ${gap} px under the sheet`);
    await shot('tidy');
    expect((await placesNow(page, seeded.worldId)).join() === before.join(), 'it changed something without asking');
  });
  await step('and does it when you say so', async () => {
    const apply = page.getByRole('button', { name: 'Apply 2 changes' });
    await apply.scrollIntoViewIfNeeded();
    expect(await inView(apply), 'Apply is out of reach');
    await apply.click();
    await page.getByText('Applied 2 changes.').waitFor();
    const now = await placesNow(page, seeded.worldId);
    expect(now.join() === 'Ada’s bedroom in Ada’s flat,Ada’s flat in Saltmere,Harbour in Saltmere,Kitchen in Ada’s flat,Saltmere,The Hook Tavern in Harbour', now.join(', '));
    await shot('tidied');
  });
  await step('all of it can be undone', async () => {
    await sheet.getByRole('button', { name: 'undo', exact: true }).click();
    await page.getByText('Undone.').waitFor();
    expect((await placesNow(page, seeded.worldId)).join() === before.join(), 'something is missing');
    await sheet.getByRole('button', { name: 'Done' }).click();
  });
  await step('a place can have other names', async () => {
    await page.getByText('The Hook Tavern', { exact: true }).first().click();
    await page.waitForFunction((el) => document.querySelector(el)?.value === 'The Hook Tavern', 'input[aria-label="Place name"]');
    await field('Also called').fill('the bar, Old Tom’s');
    await title.focus();
    await comesTo(() => page.evaluate(async (id) => (await (await import('/src/db.ts')).db.locations.get(id)).aliases?.join('|'), seeded.ids.hook), 'the bar|Old Tom’s');
    await fits(page);
  });
  await at.close();
}

/** Play, once the doubles are gone: pictures of the tavern and of the two in it, and none of the flat. */
async function play({ worldId, ids }) {
  const { db } = await import('/src/db.ts');
  const { useSettings } = await import('/src/store/settings.ts');
  const { useApp } = await import('/src/store/app.ts');
  const { artId } = await import('/src/play/artRows.ts');
  const S = await import('/src/eval/playStandIns.ts');
  await db.locations.delete(ids.again);
  await db.locations.update(ids.bedroom, { name: 'Bedroom', parentId: ids.flat, summary: 'A narrow bed under the slope of the roof.' });
  const player = (await db.characters.where('worldId').equals(worldId).toArray()).find((c) => c.isPlayer);
  const toBlob = async (url) => (await fetch(url)).blob();
  const look = { coat: '#4a5a6e', legs: '#30333b', hair: '#4b3526', skin: '#d8a988' };
  const row = (kind, ownerId, blob, notes) => ({ id: artId(kind, ownerId), worldId, ownerId, kind, blob, model: 'drawn', createdAt: Date.now(), ...notes });
  const { url, feet } = S.standInPerson(look);
  await db.sceneArt.bulkAdd([
    row('place', ids.hook, await toBlob(S.standInPlace(false))), row('front', ids.hook, await toBlob(S.standInFront())),
    row('standing', player.id, await toBlob(url), { feet }), row('standing', ids.ada, await toBlob(url), { feet })
  ]);
  useSettings.setState({ playBeta: true });
  useApp.setState({ layout: 'play' });
}

/** On the map a home is one pin, its rooms are on its card, and you can go straight to one. */
async function map(browser, base, label, device) {
  const at = await open(browser, base, label, device, seed);
  const { page, seeded, step, shot } = at;
  const sheet = page.getByRole('dialog', { name: 'Map' });
  const pin = (id) => sheet.locator(`[data-place="${id}"]`);
  const card = sheet.locator('.map-card');
  const rooms = sheet.getByRole('group', { name: 'Rooms in Ada’s flat' });
  const openMap = async () => {
    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await sheet.waitFor();
    await page.waitForTimeout(500);
  };
  const scene = () => page.evaluate(async (id) => (await (await import('/src/db.ts')).db.episodes.get(id)).locationId, seeded.episodeId);

  await step('a home is one pin that says how many rooms it has', async () => {
    await page.evaluate(play, seeded);
    await openMap();
    // Saltmere, the Harbour, the Hook and the flat.
    expect(await sheet.locator('.map-pin').count() === 4, `${await sheet.locator('.map-pin').count()} pins`);
    expect(await pin(seeded.ids.flat).getAttribute('aria-label') === 'Ada’s flat, 2 rooms', await pin(seeded.ids.flat).getAttribute('aria-label'));
    await shot('map');
  });
  await step('its rooms are on its card', async () => {
    await pin(seeded.ids.flat).click();
    await card.getByText('Two rooms over the bakery.').waitFor();
    expect((await rooms.getByRole('button').allTextContents()).join() === 'Ada’s flat,Bedroom,Kitchen', (await rooms.getByRole('button').allTextContents()).join());
    await rooms.getByRole('button', { name: 'Bedroom' }).click();
    await card.getByText('A narrow bed under the slope of the roof.').waitFor();
    await page.waitForTimeout(400);
    await fits(page);
    expect(await inView(card.getByRole('button', { name: 'Go alone' })), 'setting off is out of reach');
    expect(await inView(rooms.getByRole('button', { name: 'Kitchen' })), 'the other room is out of reach');
    expect(await inView(card.getByRole('button', { name: 'Ada Vane' })), 'who could come along is out of view');
    await shot('map-room');
  });
  await step('you go straight to a room, and the map then shows you at its home', async () => {
    await card.getByRole('button', { name: 'Go alone' }).click();
    await sheet.waitFor({ state: 'detached' });
    await comesTo(scene, seeded.ids.bedroom, 10_000);
    await page.waitForTimeout(600);
    await shot('room');
    await openMap();
    expect(await pin(seeded.ids.flat).getAttribute('data-here') === 'true', 'you are not shown at the flat');
    await card.getByText('You are here').waitFor();
    await rooms.getByRole('button', { name: 'Kitchen' }).click();
    await card.locator('.play-go-head').getByText('Ada’s flat').waitFor();
    await fits(page);
    await shot('map-from-room');
    await card.getByRole('button', { name: /^Go/ }).last().click();
    await comesTo(scene, seeded.ids.kitchen, 10_000);
  });
  await at.close();
}

const GROUPS = Object.fromEntries([...each('moves', moves).filter(([name]) => /desktop|cover/.test(name)), ...each('tidy', tidy), ...each('map', map)]);

await runGroups(GROUPS, { port: 5198 });
