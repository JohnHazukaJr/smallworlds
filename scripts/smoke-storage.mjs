// Storage checks against real IndexedDB and WebCrypto in a browser: sealed reads inside
// transactions, "Replace" imports, saved files of every kind and of a big size, and device backups
// restored with and without the vault.
// Usage: npm run smoke:storage   (starts its own dev server on port 5197)
import { createRequire } from 'node:module';
import { spawn, execSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'package.json'));
const { chromium } = require('playwright');
const PORT = 5197;
const BASE = `http://localhost:${PORT}/`;

try {
  await fetch(BASE);
  console.error(`Port ${PORT} is already in use: stop that server first.`);
  process.exit(1);
} catch { /* free */ }

const server = spawn(`npx vite --port ${PORT} --strictPort`, { shell: true, cwd: ROOT, stdio: 'ignore', env: { ...process.env, EVAL_FROZEN: String(PORT) } });
let browser;
let lines = [];
const pageErrors = [];
try {
  let up = false;
  for (let i = 0; i < 200 && !up; i++) {
    try { up = (await fetch(BASE)).ok; } catch { /* starting */ }
    if (!up) await new Promise((r) => setTimeout(r, 300));
  }
  if (!up) throw new Error('dev server did not start');
  browser = await chromium.launch();
  const page = await browser.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(BASE);
  await page.waitForLoadState('networkidle');
  // The first dynamic imports can make Vite optimize dependencies and reload the page.
  try {
    await page.evaluate(async () => {
      await import('/src/db.ts'); await import('/src/sync/serialize.ts');
      await import('/src/security/vault.ts'); await import('/src/worldOps.ts');
      await import('/src/ai/engine.ts'); await import('/src/checkpoints.ts');
      await import('/src/places.ts'); await import('/src/ai/redraft.ts'); await import('/src/store/artDesk.ts');
      await import('/src/files/savedFile.ts');
    });
  } catch { /* reloaded */ }
  await page.waitForTimeout(3000);
  await page.goto(BASE);
  await page.waitForLoadState('networkidle');

  lines = await page.evaluate(async () => {
    const log = [];
    const ok = (cond, msg) => log.push(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
    const within = (p, ms, what) => Promise.race([
      p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} did not finish in ${ms}ms`)), ms))
    ]);
    const dbm = await import('/src/db.ts');
    const ser = await import('/src/sync/serialize.ts');
    const files = await import('/src/files/savedFile.ts');
    const { useVault } = await import('/src/security/vault.ts');
    const { createWorld } = await import('/src/worldOps.ts');
    const { db } = dbm;
    const sealedTurns = async () => {
      const idb = db.backendDB();
      const rows = await new Promise((res, rej) => {
        const req = idb.transaction('turns', 'readonly').objectStore('turns').getAll();
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
      return rows.filter((r) => typeof r.text !== 'string').length;
    };
    try {
      // Replace import.
      const w = await createWorld({ title: 'Probe', line: 'x', bible: 'b', premise: 'p' });
      const elsewhere = await createWorld({ title: 'Elsewhere', line: 'x', bible: 'b', premise: 'p' });
      const ep = await db.episodes.where('worldId').equals(w.id).first();
      const turn = (id, text, worldId = w.id, episodeId = ep.id) => ({ id, worldId, episodeId, role: 'user', text, createdAt: Date.now() });
      await db.turns.put(turn('keep', 'kept line'));
      const file = await dbm.exportWorld(w.id);
      await db.turns.put(turn('extra', 'added after the backup'));
      await files.bringIn(file);
      ok(!(await db.turns.get('extra')), 'replace import removes a turn the file does not have');
      ok(!!(await db.turns.get('keep')), 'replace import keeps the file\'s turn');
      ok(!!(await db.tombstones.get('turns:extra')), 'the removed turn gets a sync tombstone');

      // Sealed reads inside one transaction.
      const plainBackup = await ser.exportDevice();
      await useVault.getState().enable('pass-one');
      ok((await sealedTurns()) > 0, 'with the vault on, turns are sealed at rest');
      const tables = [db.worlds, db.seasons, db.episodes, db.turns];
      const parallel = await within(db.transaction('rw', tables, async () => {
        const [a, b, c] = await Promise.all([
          db.worlds.get(w.id),
          db.seasons.where('worldId').equals(w.id).toArray(),
          db.turns.where('worldId').equals(w.id).toArray()
        ]);
        await db.turns.put(c[0]);
        return [a?.title, b.length, c.length];
      }), 8000, 'parallel sealed reads').catch((e) => e.message);
      ok(Array.isArray(parallel) && parallel[0] === 'Probe', `parallel sealed reads in one transaction finish (${JSON.stringify(parallel)})`);

      // A finished picture for Play is saved in a transaction that reads its sealed owner.
      const { keepArt } = await import('/src/store/artDesk.ts');
      const owner = await db.characters.where('worldId').equals(w.id).first();
      const pictures = await within(keepArt({ worldId: w.id, ownerId: owner.id, kind: 'standing', blob: new Blob(['x'], { type: 'image/webp' }), model: 'm', cost: 0 }), 8000, 'keeping a picture')
        .then(() => db.sceneArt.where('worldId').equals(w.id).toArray(), (e) => e.message);
      ok(pictures.length === 1 && pictures[0].blob?.size === 1, `with the vault on, a finished picture for Play is kept (${typeof pictures === 'string' ? pictures : pictures.length})`);

      // Copying someone into another world, with both sealed.
      const { copyInto } = await import('/src/copyOver.ts');
      const { emptyCharacter, emptyLocation } = await import('/src/worldOps.ts');
      const blob = new Blob(['x'], { type: 'video/mp4' });
      await db.characters.update(owner.id, { name: 'Rowan', age: '29' });
      await db.characters.add(emptyCharacter(w.id, { id: 'mara', name: 'Mara', summary: 'sealed words', avatarClipId: 'her-clip', relationships: [{ targetId: owner.id, kind: 'sister', note: '' }] }));
      await db.locations.bulkAdd([emptyLocation(w.id, { id: 'inn', name: 'The Inn', summary: 'A low bar.' }), emptyLocation(w.id, { id: 'cellar', name: 'Cellar', parentId: 'inn' })]);
      await db.avatarClips.add({ id: 'her-clip', worldId: w.id, characterId: 'mara', blob, model: 'v', createdAt: 1 });
      await db.sceneArt.add({ id: 'face:mara', worldId: w.id, ownerId: 'mara', kind: 'face', blob, model: 'm', createdAt: 1 });
      const copyAll = (people, places, more = {}) => within(copyInto(w.id, elsewhere.id, { people: new Set(people), places: new Set(places), ...more }), 8000, 'copying').catch((e) => e.message);
      const copied = await copyAll(['mara'], ['inn'], { you: true, knowYou: true });
      const hers = await db.characters.get(copied.people?.[0] ?? '');
      const atRest = await new Promise((res, rej) => {
        const req = db.backendDB().transaction('characters', 'readonly').objectStore('characters').get(hers?.id ?? '');
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
      ok(hers?.summary === 'sealed words' && hers.worldId === elsewhere.id && hers.relationships.length === 1 && typeof atRest?.summary !== 'string',
        `with the vault on, someone copied into another world reads back, and is sealed at rest (${typeof copied === 'string' ? copied : 'copied'})`);
      ok(await db.locations.where('worldId').equals(elsewhere.id).count() === 2 && await db.sceneArt.where('worldId').equals(elsewhere.id).count() === 2
        && !!(await db.avatarClips.get(hers?.avatarClipId ?? '')), 'and so are a home with its room, the pictures and the clip');
      const { undoCopy } = await import('/src/copyOver.ts');
      const undone = typeof copied === 'string' ? copied : await within(undoCopy(copied), 8000, 'taking it back').then(() => '', (e) => e.message);
      const left = await db.characters.where('worldId').equals(elsewhere.id).toArray();
      ok(!undone && left.length === 1 && left[0].name === 'you' && !left[0].age && !left[0].relationships.length
        && !(await db.locations.where('worldId').equals(elsewhere.id).count()) && !(await db.sceneArt.where('worldId').equals(elsewhere.id).count()),
        `and taking it back leaves nothing behind (${undone || JSON.stringify(left.map((c) => [c.name, c.age]))})`);
      const alone = [await copyAll(['mara'], []), await copyAll([], ['inn']), await copyAll([], [], { you: true })];
      ok(alone.every((c) => typeof c !== 'string'), `one of them alone can be copied too (${alone.map((c) => (typeof c === 'string' ? c : 'copied')).join(', ')})`);

      // Device backup without a vault, onto a device with one.
      await within(ser.importDevice(plainBackup), 15000, 'restore');
      ok(!useVault.getState().enabled, 'restoring a backup without a vault turns the vault off');
      ok((await sealedTurns()) === 0, 'and leaves no turn sealed');
      ok((await db.turns.get('keep'))?.text === 'kept line', 'and the turn reads back');

      // Device backup with a different vault.
      await useVault.getState().enable('pass-two');
      const vaultBackup = await ser.exportDevice();
      await useVault.getState().disable();
      await useVault.getState().enable('pass-three');
      const w2 = await createWorld({ title: 'Local', line: 'x', bible: 'b', premise: 'p' });
      const ep2 = await db.episodes.where('worldId').equals(w2.id).first();
      await db.turns.put(turn('other-world', 'local world line', w2.id, ep2.id));
      await within(ser.importDevice(vaultBackup), 15000, 'restore with a vault');
      ok(useVault.getState().enabled && useVault.getState().locked, 'restoring a backup with a vault leaves the app locked');
      ok(await useVault.getState().unlock('pass-two'), 'it unlocks with the backup\'s passphrase');
      ok((await db.turns.get('other-world'))?.text === 'local world line', 'this device\'s other world still reads');
      ok((await db.turns.get('keep'))?.text === 'kept line', 'the restored world reads');
      const titles = (await db.worlds.toArray()).map((x) => String(x.title)).sort().join();
      ok(titles === 'Elsewhere,Local,Probe', `and so does every other world, also when the backup has several (${titles})`);
      ok((await sealedTurns()) === (await db.turns.count()), 'every turn is sealed again after unlocking');

      await useVault.getState().lock();
      let refused = false;
      try { await ser.importDevice(plainBackup); } catch (e) { refused = /Unlock/.test(e.message); }
      ok(refused, 'a locked device refuses to restore');

      // Rewind undoes what the removed reply filed, and Undo puts it back (vault on: sealed checkpoints).
      await useVault.getState().unlock('pass-two');
      const engine = await import('/src/ai/engine.ts');
      const { saveCheckpoint } = await import('/src/checkpoints.ts');
      const w3 = await createWorld({ title: 'Rewind', line: 'x', bible: 'b', premise: 'p' });
      const ep3 = await db.episodes.where('worldId').equals(w3.id).first();
      const season3 = await db.seasons.get(ep3.seasonId);
      const player = await db.characters.where('worldId').equals(w3.id).first();
      const tick = () => new Promise((r) => setTimeout(r, 5));
      const kept = turn('r-kept', 'The first reply.', w3.id, ep3.id);
      kept.role = 'narrator';
      await db.turns.put(kept);
      await tick();
      const at = Date.now();
      await saveCheckpoint(w3.id, ep3.id, at, { castIds: ep3.castIds, guests: ep3.guests, activeGuestIds: ep3.activeGuestIds });
      await tick();
      await db.turns.bulkPut([turn('r-line', 'I open the door.', w3.id, ep3.id), { ...turn('r-reply', 'A cold wind.', w3.id, ep3.id), role: 'narrator' }]);
      await db.characters.update(player.id, { state: { ...player.state, emotion: 'shaken' } });
      await db.episodes.update(ep3.id, { atmosphereNote: 'wind through the door' });
      await db.continuity.add({ id: 'r-fact', worldId: w3.id, seasonId: season3.id, episodeId: ep3.id, text: 'The door is open.', source: 'auto', createdAt: Date.now() });
      await db.threads.add({ id: 'r-thread', worldId: w3.id, seasonId: season3.id, text: 'Who left it unlatched?', openedLabel: 'x', status: 'open', source: 'auto', createdAt: Date.now() });
      await db.continuity.add({ id: 'r-manual', worldId: w3.id, seasonId: season3.id, text: 'Written by hand.', source: 'manual', createdAt: Date.now() });
      const undo = await engine.rewindTo(kept);
      ok(undo?.removed.length === 2 && undo.diff.changed.length > 0, 'rewind finds the checkpoint of the removed reply');
      ok(!(await db.turns.get('r-reply')) && !(await db.turns.get('r-line')), 'rewind removes the later lines');
      ok((await db.characters.get(player.id)).state.emotion !== 'shaken', 'rewind puts back how people felt');
      ok(!(await db.episodes.get(ep3.id)).atmosphereNote, 'rewind clears what the removed reply said about the room');
      ok(!(await db.continuity.get('r-fact')) && !(await db.threads.get('r-thread')), 'rewind takes back facts and threads the reply filed');
      ok(!!(await db.continuity.get('r-manual')), 'a fact written by hand stays');
      await engine.undoStory(undo);
      ok((await db.characters.get(player.id)).state.emotion === 'shaken', 'undo brings back how people felt');
      ok((await db.episodes.get(ep3.id)).atmosphereNote === 'wind through the door', 'undo brings back the room');
      ok(!!(await db.continuity.get('r-fact')) && !!(await db.threads.get('r-thread')), 'undo brings back the filed fact and thread');
      ok(!!(await db.turns.get('r-reply')), 'undo brings back the lines');

      // Undo of an automatic move to a place the move made, from a chapter with a written-in place.
      const places = await import('/src/places.ts');
      await db.episodes.update(ep3.id, { location: 'the old mill', locationId: null });
      const before = await db.episodes.get(ep3.id);
      const made = emptyLocation(w3.id, { name: 'Harbour' });
      await db.locations.add(made);
      await places.setScenePlace(ep3.id, made.id);
      await places.undoSceneMove({
        episodeId: ep3.id, fromId: null, toId: made.id, toName: 'Harbour', made: [made.id],
        before: { location: before.location, locationId: before.locationId, title: before.title, castIds: before.castIds, activeGuestIds: before.activeGuestIds }
      });
      const back = await db.episodes.get(ep3.id);
      ok(back.location === 'the old mill' && !back.locationId, 'undoing a move puts a written-in place back');
      ok(back.title === before.title, 'and the chapter title');
      ok(!(await db.locations.get(made.id)) && !!(await db.tombstones.get(`locations:${made.id}`)), 'and removes the place the move made');

      // Undo of a redraft (vault still on): changed rows come back, made rows go, removed rows return.
      const redraft = await import('/src/ai/redraft.ts');
      const keepPlace = emptyLocation(w3.id, { name: 'Old quay' });
      await db.locations.add(keepPlace);
      const ada = await db.characters.where('worldId').equals(w3.id).first();
      const snap = await redraft.snapshotWorld(w3.id, 'test');
      await db.characters.update(ada.id, { summary: 'Redrafted summary.', updatedAt: Date.now() + 1 });
      await places.removePlace(keepPlace);
      const fresh = emptyLocation(w3.id, { name: 'New harbour' });
      await db.locations.add(fresh);
      await redraft.undoRedraft(snap);
      ok((await db.characters.get(ada.id)).summary === ada.summary, 'undoing a redraft puts a changed sheet back');
      ok(!!(await db.locations.get(keepPlace.id)) && !(await db.tombstones.get(`locations:${keepPlace.id}`)), 'and brings back a place it removed');
      ok(!(await db.locations.get(fresh.id)), 'and removes a place it made');

      // Saved files. The app lock is still on here.
      const { createWorld: make, emptyCharacter: person } = await import('/src/worldOps.ts');
      const { deleteWorld } = dbm;
      const pictureOf = (size, fill) => new Blob([new Uint8Array(size).fill(fill)], { type: 'image/webp' });
      const quay = await make({ title: 'Quay', line: 'x', bible: 'b', premise: 'p' });
      const eve = person(quay.id, { id: 'eve', name: 'Eve', summary: 'Keeps the ledger.' });
      const feet = { x: 0.5, w: 0.3, soles: [{ x: 0.4, w: 0.1, up: 0 }] };
      const art = (kind, createdAt, blob, more = {}) => ({ id: `${kind}:eve`, worldId: quay.id, ownerId: 'eve', kind, blob, model: 'm', createdAt, ...more });
      await db.characters.add({ ...eve, avatarClipId: 'eves-clip' });
      await db.avatarClips.add({ id: 'eves-clip', worldId: quay.id, characterId: 'eve', blob: new Blob(['clip'], { type: 'video/mp4' }), model: 'v', createdAt: 1 });
      await db.sceneArt.bulkAdd([art('standing', 10, pictureOf(5000, 1), { feet }), art('face', 11, pictureOf(4000, 2))]);
      await db.messages.add({ id: 'eves-text', worldId: quay.id, characterId: 'eve', from: 'npc', text: 'Look.', createdAt: 1 });
      await db.messagePhotos.add({ id: 'eves-text', worldId: quay.id, dataUrl: 'data:image/png;base64,iVBORw0KGgo=', createdAt: 1 });
      const openWith = async (blob, passphrase) => files.bringIn(await (await files.openFile(blob)).read(passphrase));
      const refusal = (promise) => promise.then(() => 'it was let in', (e) => e.message);
      const everything = async () => {
        const clip = await db.avatarClips.get('eves-clip');
        const kept = await db.sceneArt.where('worldId').equals(quay.id).toArray();
        return [
          (await db.characters.get('eve'))?.summary, clip && await clip.blob.text(), kept.map((a) => `${a.kind} ${a.blob.size}`).sort().join(),
          (await db.messagePhotos.get('eves-text'))?.dataUrl.slice(0, 15)
        ].join(' | ');
      };
      const had = await everything();

      const pass = 'a long enough one';
      const withPass = await files.packFile(await dbm.exportWorld(quay.id, { withPictures: true, readable: true }), pass);
      const without = await files.packFile(await dbm.exportWorld(quay.id, { withPictures: true }));
      const deviceFile = await files.packFile(await ser.exportDevice(), pass);
      ok(!(await without.text()).includes('Keeps the ledger.'), 'with the app lock on, a file without a passphrase keeps its story sealed');
      await within(useVault.getState().disable(), 15000, 'turning the lock off');
      await deleteWorld(quay.id);
      ok((await db.sceneArt.where('worldId').equals(quay.id).count()) === 0, 'deleting a world deletes its pictures');
      ok(/app lock of the device it was saved on/.test(await refusal(openWith(without))), 'on a device without that lock, it says what to do instead');
      await within(openWith(withPass, pass), 15000, 'opening a file with a passphrase');
      ok(await everything() === had, `one saved with a passphrase opens there, with its pictures, its clip and its chat photo (${await everything()})`);

      // Only the pictures.
      const onlyPictures = await files.packFile(await dbm.exportPictures(quay.id));
      await db.characters.update('eve', { summary: 'Changed since.', avatarClipId: null });
      await db.avatarClips.delete('eves-clip');
      await db.sceneArt.bulkDelete(['standing:eve', 'face:eve']);
      const added = await openWith(onlyPictures);
      const after = await db.characters.get('eve');
      ok(added.pictures?.added === 3 && after.summary === 'Changed since.' && after.avatarClipId === 'eves-clip' && await db.sceneArt.count() >= 2,
        `a file with only pictures brings those and leaves the story alone (${JSON.stringify(added.pictures)})`);
      await db.sceneArt.put(art('standing', 99, pictureOf(777, 3), { feet }));
      const again = await openWith(onlyPictures);
      ok(again.pictures?.added === 0 && again.pictures.stayed >= 1 && (await db.sceneArt.get('standing:eve')).blob.size === 777, 'and never takes the place of a newer picture');
      await deleteWorld(quay.id);
      ok(/isn’t on this device yet/.test(await refusal(openWith(onlyPictures))), 'without its world, it says what is missing');

      // The whole device, with its lock.
      await within(openWith(deviceFile, pass), 20000, 'restoring a device file');
      ok(useVault.getState().locked && await useVault.getState().unlock('pass-two') && await everything() === had, `a device file brings the pictures, clips and photos back too (${await everything()})`);
      await within(useVault.getState().disable(), 15000, 'turning the lock off');

      // Far over the size that could not be opened before.
      const big = 160;
      await db.sceneArt.bulkPut(Array.from({ length: big }, (_, i) => ({ ...art('place', 5, pictureOf(1024 * 1024, i)), id: `place:big-${i}`, ownerId: `big-${i}` })));
      await db.locations.bulkAdd(Array.from({ length: big }, (_, i) => emptyLocation(quay.id, { id: `big-${i}`, name: `Quay ${i}` })));
      const began = performance.now();
      const bigFile = await files.packFile(await dbm.exportWorld(quay.id, { withPictures: true }), pass);
      const packed = performance.now();
      await deleteWorld(quay.id);
      await within(openWith(bigFile, pass), 40000, 'opening a big file');
      const last = await db.sceneArt.get(`place:big-${big - 1}`);
      ok((await db.sceneArt.where('worldId').equals(quay.id).count()) === big + 2 && new Uint8Array(await last.blob.arrayBuffer())[1024 * 1024 - 1] === big - 1,
        `a file of ${Math.round(bigFile.size / 1024 / 1024)} MB with a passphrase opens again (saved in ${Math.round(packed - began)} ms, opened in ${Math.round(performance.now() - packed)} ms)`);
      await deleteWorld(quay.id);
    } catch (e) {
      log.push(`FAIL  stopped early: ${e.message}`);
    }
    return log;
  });
} finally {
  await browser?.close();
  try {
    execSync(process.platform === 'win32' ? `taskkill /pid ${server.pid} /T /F` : `kill ${server.pid}`, { stdio: 'ignore' });
  } catch { /* already gone */ }
}
for (const e of pageErrors) lines.push(`FAIL  page error: ${e}`);
console.log(lines.join('\n'));
const failed = lines.filter((l) => l.startsWith('FAIL')).length;
console.log(`\n${lines.length - failed}/${lines.length} passed`);
process.exit(failed || !lines.length ? 1 : 0);
