/**
 * People, places and photos copied from one world into another, in the running app. Nothing here costs
 * money.
 *
 *   npm run smoke:copy        (SMOKE_ONLY, SMOKE_SHOTS and SMOKE_VERBOSE as in smokeKit.mjs)
 */
import { comesTo, each, expect, fits, inView, open, runGroups } from './smokeKit.mjs';

// ---------- what runs in the page ----------

/** Saltmere, played for a while, and Harlow, where some of its people should come too. */
async function seed() {
  const { db, uid } = await import('/src/db.ts');
  const { createWorld, emptyCharacter, emptyLocation } = await import('/src/worldOps.ts');
  const { useSettings } = await import('/src/store/settings.ts');
  const { useApp } = await import('/src/store/app.ts');
  useSettings.setState({
    providers: [{ id: 'router', kind: 'openai', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'smoke' }],
    proseModel: { providerId: 'router', model: 'moonshotai/kimi-k3.1-pro' }, utilityModel: { providerId: 'router', model: 'anthropic/claude-haiku-5.5' }
  });
  const picture = (letter, hue, w = 240, h = 240) => {
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const g = c.getContext('2d');
    g.fillStyle = `hsl(${hue} 45% 62%)`;
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#fff';
    g.font = `${Math.min(w, h) / 2}px serif`;
    g.textAlign = 'center';
    g.fillText(letter, w / 2, h * 0.66);
    return c.toDataURL('image/jpeg', 0.8);
  };
  const youOf = async (world) => (await db.characters.where('worldId').equals(world.id).toArray()).find((c) => c.isPlayer);

  const old = await createWorld({ title: 'Saltmere', line: 'Fog and debts.', bible: 'A harbour town.', premise: 'Debts come due.' });
  const rowan = await youOf(old);
  const ids = { mara: uid(), dan: uid(), pip: uid(), town: uid(), harbour: uid(), hook: uid(), cellar: uid(), flat: uid() };
  await db.characters.update(rowan.id, {
    name: 'Rowan Hale', age: '29', appearance: 'Tall and tired', summary: 'You keep the harbour books.', portraits: [picture('R', 60)], portrait: picture('R', 60),
    relationships: [{ targetId: ids.mara, kind: 'sister', note: 'You raised each other.' }]
  });
  await db.characters.bulkAdd([
    emptyCharacter(old.id, {
      id: ids.mara, name: 'Mara Voss', role: 'innkeeper', age: '34', hue: 340, createdAt: 2, summary: 'Keeps the Hook open whatever the tide does.',
      speechStyle: 'Dry and short.', exampleLines: ['Shut the door, you’re letting the fog in.'], anchors: ['Never begs.'],
      portraits: [picture('M', 340), picture('m', 320)], figures: [picture('M', 300, 240, 360)], avatarClipId: 'clip-mara',
      state: { goal: 'find the ledger', emotion: 'furious', location: 'The Hook Tavern', condition: 'cut hand' },
      memories: [{ id: uid(), text: 'Rowan lied to me.', salience: 3, episodeId: 'e', createdAt: 1 }],
      relationships: [{ targetId: rowan.id, kind: 'sister', note: 'Rowan raised me.' }, { targetId: ids.dan, kind: 'ex', note: 'He owes me.' }]
    }),
    emptyCharacter(old.id, { id: ids.dan, name: 'Dan Okafor', role: 'ferryman', age: '41', hue: 200, createdAt: 3, portraits: [picture('D', 200)] }),
    emptyCharacter(old.id, { id: ids.pip, name: 'Pip', role: 'Dan’s boy', age: '9', hue: 100, createdAt: 4, portraits: [picture('P', 100)] })
  ]);
  const place = (id, name, over = {}) => emptyLocation(old.id, { id, name, ...over });
  await db.locations.bulkAdd([
    place(ids.town, 'Saltmere', { summary: 'A fog harbour town.', createdAt: 1 }),
    place(ids.harbour, 'Harbour', { parentId: ids.town, summary: 'Stone steps and gulls.', createdAt: 2 }),
    place(ids.hook, 'The Hook Tavern', { parentId: ids.harbour, summary: 'Low beams and lamp smoke.', residentIds: [ids.mara], portrait: picture('H', 30, 360, 240), currentState: 'Glass everywhere.', createdAt: 3 }),
    place(ids.cellar, 'Cellar', { parentId: ids.hook, createdAt: 4 }),
    place(ids.flat, 'Dan’s flat', { parentId: ids.town, summary: 'Two rooms over the bakery.', createdAt: 5 })
  ]);
  const blob = (type, text) => new Blob([text], { type });
  const art = (kind, ownerId) => ({ id: `${kind}:${ownerId}`, worldId: old.id, ownerId, kind, blob: blob('image/webp', `${kind} of ${ownerId}`), model: 'm', cost: 0.04, createdAt: 5, ...(kind === 'standing' ? { feet: { x: 0.5, w: 0.2, soles: [{ x: 0.5, w: 0.1, up: 0 }] } } : {}) });
  await db.sceneArt.bulkAdd([art('standing', ids.mara), art('face', ids.mara), art('place', ids.hook), art('night', ids.hook), art('standing', rowan.id), art('map', old.id)]);
  await db.avatarClips.add({ id: 'clip-mara', worldId: old.id, characterId: ids.mara, blob: blob('video/mp4', 'her clip'), model: 'v', createdAt: 5 });

  const into = await createWorld({ title: 'Harlow', line: 'A mill town.', bible: 'A mill town inland, slow and dry.', premise: 'The mill reopens.' });
  const me = await youOf(into);
  await db.characters.update(me.id, { name: 'Rowan Hale', age: '31', summary: 'You are back in Harlow.' });
  const dan2 = emptyCharacter(into.id, { name: 'Dan Okafor', role: 'foreman', age: '41', hue: 200 });
  const wren = emptyCharacter(into.id, { name: 'Wren', role: 'your neighbour’s girl', age: '11', hue: 40 });
  await db.characters.bulkAdd([dan2, wren]);
  await db.locations.add(emptyLocation(into.id, { name: 'The Mill', summary: 'Brick and river noise.' }));
  useApp.setState({ layout: 'write' });
  useApp.getState().openWorld(into.id);
  return { old: old.id, into: into.id, ids, rowan: rowan.id, me: me.id, dan2: dan2.id, wren: wren.id };
}

/** Everyone and everywhere in a world, by name, with what pictures they have. */
const rowsOf = (page, worldId) => page.evaluate(async (id) => {
  const { db } = await import('/src/db.ts');
  const people = await db.characters.where('worldId').equals(id).toArray();
  const places = await db.locations.where('worldId').equals(id).toArray();
  const art = await db.sceneArt.where('worldId').equals(id).toArray();
  const clips = await db.avatarClips.where('worldId').equals(id).toArray();
  const nameOf = (x) => [...people, ...places].find((r) => r.id === x)?.name;
  return {
    people: people.map((c) => ({
      ...c, portrait: undefined, portraits: c.portraits?.length ?? 0, figures: c.figures?.length ?? 0, ties: c.relationships.map((r) => `${r.kind} of ${nameOf(r.targetId)}`),
      art: art.filter((a) => a.ownerId === c.id).map((a) => a.kind).sort(), clip: clips.some((k) => k.id === c.avatarClipId && k.characterId === c.id)
    })),
    places: places.map((p) => ({ name: p.name, id: p.id, in: nameOf(p.parentId) ?? '', state: p.currentState, picture: !!p.portrait, lives: (p.residentIds ?? []).map(nameOf), art: art.filter((a) => a.ownerId === p.id).map((a) => a.kind).sort() })),
    pictures: art.length, clips: clips.length
  };
}, worldId);

const names = async (page, worldId, what) => (await rowsOf(page, worldId))[what].map((r) => r.name).sort().join(', ');
const goTo = (page, screen) => page.evaluate(async (to) => (await import('/src/store/app.ts')).useApp.getState().go(to), screen);

/** What is asked for is on the screen, and nothing runs off it. */
async function shows(page, locator) {
  await locator.waitFor();
  await locator.scrollIntoViewIfNeeded();
  expect(await inView(locator), 'it is covered or off the screen');
  await fits(page);
}

// ---------- the groups ----------

/** Into a world there is: people, then places, then single photos. */
async function into(browser, base, label, device) {
  const at = await open(browser, base, label, device, seed);
  const { page, seeded, step, shot } = at;
  const sheet = page.locator('.sheet-panel');
  const copy = sheet.getByRole('button', { name: /^Copy/ });
  const from = page.getByRole('button', { name: 'From another world', exact: true });
  const tick = (name) => sheet.getByRole('checkbox', { name });

  await step('people come with their card, their pictures and their ties', async () => {
    await goTo(page, 'cast');
    await page.getByRole('button', { name: '+ new' }).click();
    await shows(page, from);
    await from.click();
    await sheet.getByRole('heading', { name: 'From Saltmere' }).waitFor();
    expect(await tick(/Dan Okafor/).isDisabled(), 'someone who is there already can be ticked');
    expect(await copy.isDisabled(), 'nothing is ticked and it can be copied');
    await tick(/Mara Voss/).check();
    await sheet.getByText('Mara: sister').waitFor();
    await shows(page, copy);
    await shot('people');
    await copy.click();
    await sheet.waitFor({ state: 'detached' });
    await page.getByText('Copied Mara Voss.').waitFor();
    await page.getByText('Keeps the Hook open whatever the tide does.').first().waitFor();
    await fits(page);
    await shot('copied');
    const { people } = await rowsOf(page, seeded.into);
    const mara = people.find((c) => c.name === 'Mara Voss');
    expect(JSON.stringify([mara.portraits, mara.figures, mara.art, mara.clip, mara.ties]) === JSON.stringify([2, 1, ['face', 'standing'], true, ['sister of Rowan Hale', 'ex of Dan Okafor']]), `came as ${JSON.stringify(mara)}`);
    expect(!mara.memories && !mara.state.emotion && mara.id !== seeded.ids.mara, 'the old story came along');
    expect(people.find((c) => c.isPlayer).ties.join() === 'sister of Mara Voss', 'you do not know her');
  });
  await step('Undo takes them away again, and the world they came from is as it was', async () => {
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await comesTo(() => names(page, seeded.into, 'people'), 'Dan Okafor, Rowan Hale, Wren');
    const now = await rowsOf(page, seeded.into);
    expect(now.pictures === 0 && now.clips === 0, 'pictures were left behind');
    expect(now.people.every((c) => !c.ties.length), 'a tie to nobody was left behind');
    const old = await rowsOf(page, seeded.old);
    expect(old.pictures === 6 && old.clips === 1 && old.people.length === 4 && old.places.length === 5, 'the other world changed');
  });
  await step('places come with their rooms, picture and who lives there', async () => {
    await goTo(page, 'locations');
    await page.getByRole('button', { name: '+ new' }).click();
    await shows(page, from);
    await from.click();
    await sheet.getByText('With its room').waitFor();
    await tick(/The Hook Tavern/).check();
    await tick(/Mara Voss/).check();
    await sheet.getByRole('checkbox', { name: 'They still know you' }).uncheck();
    await shows(page, copy);
    expect(/^Copy 1 person and 1 place$/.test((await copy.innerText()).trim()), await copy.innerText());
    await shot('places');
    await copy.click();
    await sheet.waitFor({ state: 'detached' });
    await page.waitForFunction((el) => document.querySelector(el)?.value === 'The Hook Tavern', 'input[aria-label="Place name"]');
    const { people, places } = await rowsOf(page, seeded.into);
    const hook = places.find((p) => p.name === 'The Hook Tavern');
    expect(JSON.stringify([hook.in, hook.state, hook.picture, hook.lives, hook.art]) === JSON.stringify(['', '', true, ['Mara Voss'], ['night', 'place']]), `came as ${JSON.stringify(hook)}`);
    expect(places.find((p) => p.name === 'Cellar')?.in === 'The Hook Tavern', 'the cellar is not in it');
    expect(people.find((c) => c.name === 'Mara Voss').ties.join() === 'ex of Dan Okafor', 'she still knows you');
  });
  await step('nothing is copied twice', async () => {
    await page.getByRole('button', { name: '+ new' }).click();
    await from.click();
    await tick(/Pip/).waitFor();
    for (const name of [/Mara Voss/, /The Hook Tavern/]) expect(await tick(name).isDisabled(), `${name} can be copied again`);
    await sheet.getByRole('button', { name: 'Cancel' }).click();
    await sheet.waitFor({ state: 'detached' });
  });
  await step('photos can be taken from another world, but no adult’s for a child', async () => {
    await goTo(page, 'cast');
    const photos = page.getByRole('button', { name: 'Photos from another world' });
    const card = async (name) => {
      await page.getByText(name, { exact: true }).first().click();
      await page.waitForTimeout(150);
      await photos.click();
      await sheet.getByRole('heading', { name: /Photos from/ }).waitFor();
    };
    await card('Wren');
    await sheet.getByRole('button', { name: 'Pip, photo 1' }).waitFor();
    expect(await sheet.getByRole('button', { name: /Mara|Dan|Rowan/ }).count() === 0, 'an adult’s photo is offered for a child');
    await sheet.getByRole('button', { name: 'Cancel' }).click();
    await card('Dan Okafor');
    expect(await sheet.getByRole('button', { name: /Pip/ }).count() === 0, 'a child’s photo is offered for an adult');
    await sheet.getByRole('button', { name: 'Mara Voss, photo 2' }).click();
    await sheet.getByRole('button', { name: 'Mara Voss, photo 3' }).click();
    await shows(page, sheet.getByRole('button', { name: 'Add 2 photos' }));
    await shot('photos');
    await sheet.getByRole('button', { name: 'Add 2 photos' }).click();
    await sheet.waitFor({ state: 'detached' });
    await comesTo(async () => { const c = (await rowsOf(page, seeded.into)).people.find((p) => p.name === 'Dan Okafor'); return `${c.portraits}+${c.figures}`; }, '1+1');
  });
  await step('a place can have the picture of another', async () => {
    await goTo(page, 'locations');
    await page.getByText('The Mill', { exact: true }).first().click();
    await page.waitForFunction((el) => document.querySelector(el)?.value === 'The Mill', 'input[aria-label="Place name"]');
    await page.getByRole('button', { name: 'Photo from another world' }).click();
    await sheet.getByRole('button', { name: 'The Hook Tavern, photo 1' }).click();
    await sheet.waitFor({ state: 'detached' });
    await comesTo(async () => (await rowsOf(page, seeded.into)).places.find((p) => p.name === 'The Mill').picture, true);
  });
  await at.close();
}

await runGroups({ ...Object.fromEntries([...each('into', into)]) }, { port: 5192 });
