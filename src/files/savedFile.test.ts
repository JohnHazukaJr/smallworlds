import '../test/storagePolyfill';
import { describe, expect, it } from 'vitest';
import { prepareImport, type PicturesExport, type WorldExport } from '../db';
import { deriveKey, encryptString, randomSalt } from '../security/crypto';
import type { DeviceExport } from '../sync/serialize';
import { openFile, packFile, type Saved } from './savedFile';
import { readZip, writeZip } from './zip';

const PASSPHRASE = 'a long enough one';
const picture = (n: number) => new Blob([new Uint8Array(2000).fill(n)], { type: 'image/webp' });
const clip = (n: number) => new Blob([new Uint8Array(3000).fill(n)], { type: 'video/mp4' });

const world = (id: string, more: object = {}) => ({
  format: 'small-worlds-world', version: 1, exportedAt: 0,
  world: { id, title: 'Småland “Quay”', line: '', bible: '', ai: {}, activeSeasonId: 's' },
  seasons: [{ id: `${id}-s`, worldId: id, number: 1, plotTargets: [], bible: null }],
  episodes: [], turns: [], characters: [], locations: [], continuity: [], threads: [], wraps: [],
  avatarClips: [{ id: `${id}-clip`, characterId: 'mara', model: 'v', createdAt: 1, data: clip(9) }],
  sceneArt: [
    { kind: 'place', ownerId: 'quay', model: 'm', createdAt: 1, data: picture(1) },
    { kind: 'standing', ownerId: 'mara', model: 'm', createdAt: 2, feet: { x: 0.5, w: 0.3, soles: [{ x: 0.4, w: 0.1, up: 0 }] }, data: picture(2) }
  ],
  ...more
}) as unknown as WorldExport;
const device = () => ({
  format: 'small-worlds-device', version: 1, exportedAt: 0, worlds: [world('a'), world('b')], settings: { providers: [] }, vault: null
}) as unknown as DeviceExport;

const whole = async (blob: Blob) => [...new Uint8Array(await blob.arrayBuffer())];
/** What a world file would put on the device: every picture as bytes. */
const arrives = async (data: Saved) => {
  const rows = await prepareImport(data as WorldExport);
  return {
    title: rows.world.title,
    art: await Promise.all(rows.sceneArt.map(async (a) => [a.id, a.blob.type, await whole(a.blob)])),
    clips: await Promise.all(rows.avatarClips.map(async (c) => [c.id, c.blob.type, await whole(c.blob)]))
  };
};

describe('a saved file', () => {
  it('gives a world back with its pictures and clips', async () => {
    const file = await packFile(world('a'));
    expect((await readZip(file)).names).toEqual(['pictures/1-living.mp4', 'pictures/2-place.webp', 'pictures/3-standing.webp', 'small-worlds.json']);
    const opened = await openFile(file);
    expect(opened.locked).toBe(false);
    expect(await arrives(await opened.read())).toEqual(await arrives(world('a')));
  });

  it('gives nothing away with a passphrase, and everything back to who has it', async () => {
    const file = await packFile(device(), PASSPHRASE);
    const text = new TextDecoder('latin1').decode(await file.arrayBuffer());
    expect(text).not.toMatch(/small-worlds-(?:world|device)|Quay|standing|webp/);
    const opened = await openFile(file);
    expect(opened.locked).toBe(true);
    await expect(opened.read('another long one')).rejects.toThrow('That passphrase doesn’t open this file.');
    const back = await opened.read(PASSPHRASE) as DeviceExport;
    expect(back.format).toBe('small-worlds-device');
    expect(back.settings).toEqual({ providers: [] });
    expect(back.worlds.map((w) => w.world.id)).toEqual(['a', 'b']);
    expect(await arrives(back.worlds[1])).toEqual(await arrives(world('b')));
  });

  it('can hold only the pictures of a world', async () => {
    const { avatarClips, sceneArt } = world('a');
    const file = await packFile({ format: 'small-worlds-pictures', version: 1, exportedAt: 0, worldId: 'a', title: 'Quay', living: { mara: 'a-clip' }, avatarClips, sceneArt } as PicturesExport);
    const back = await (await openFile(file)).read() as PicturesExport;
    expect(back).toMatchObject({ format: 'small-worlds-pictures', worldId: 'a', living: { mara: 'a-clip' } });
    expect(await whole(back.sceneArt[1].data as Blob)).toEqual(await whole(picture(2)));
  });

  it('opens after it was unpacked and packed again with its folder', async () => {
    const zip = await readZip(await packFile(world('a')));
    const again = await writeZip((async function* all() {
      for (const name of zip.names) yield { name: `harbour/${name}`, data: (await zip.read(name))! };
    })());
    expect(await arrives(await (await openFile(again)).read())).toEqual(await arrives(world('a')));
  });

  it('opens without a picture that is missing or broken', async () => {
    const zip = await readZip(await packFile(world('a')));
    const less = await writeZip((async function* some() {
      for (const name of zip.names) if (!name.includes('place')) yield { name, data: (await zip.read(name))! };
    })());
    expect((await arrives(await (await openFile(less)).read())).art.map(([id]) => id)).toEqual(['standing:mara']);
  });

  it('doesn’t blame the passphrase when it is the file that is damaged', async () => {
    const damaged = async (data: Saved, part: string) => {
      const zip = await readZip(await packFile(data, PASSPHRASE));
      return openFile(await writeZip((async function* all() {
        for (const name of zip.names) {
          const bytes = await whole((await zip.read(name))!);
          if (name === part) bytes[40] ^= 1;
          yield { name, data: new Blob([new Uint8Array(bytes)]) };
        }
      })()));
    };
    const rest = await arrives(await (await damaged(world('a'), 'pictures/2')).read(PASSPHRASE));
    expect([rest.title, rest.clips.length, rest.art.map(([id]) => id)]).toEqual(['Småland “Quay”', 1, ['standing:mara']]);
    await expect((await damaged(device(), 'worlds/2.json')).read(PASSPHRASE)).rejects.toThrow('Part of this file is damaged.');
  });

  it('opens from somewhere that only hands it out from start to end', async () => {
    const file = await packFile(world('a'));
    const slice = file.slice.bind(file);
    file.slice = (from = 0, ...rest) => (from === 0 ? slice(from, ...rest) : { arrayBuffer: async () => { throw new DOMException('no', 'NotReadableError'); } } as unknown as Blob);
    expect((await (await openFile(file)).read()).format).toBe('small-worlds-world');
  });
});

describe('a file from before', () => {
  const old = async () => {
    const data = async (blob: Blob) => `data:${blob.type};base64,${btoa(String.fromCharCode(...await whole(blob)))}`;
    const { avatarClips, sceneArt, ...rest } = world('a');
    return JSON.stringify({
      ...rest,
      avatarClips: await Promise.all(avatarClips!.map(async (c) => ({ ...c, data: await data(c.data as Blob) }))),
      sceneArt: await Promise.all(sceneArt!.map(async (a) => ({ ...a, data: await data(a.data as Blob) })))
    }, null, 2);
  };

  it('still opens, with everything in it', async () => {
    const opened = await openFile(new Blob([await old()]));
    expect(opened.locked).toBe(false);
    expect(await arrives(await opened.read())).toEqual(await arrives(world('a')));
  });

  it('still opens with its passphrase', async () => {
    const salt = randomSalt();
    const sealed = await encryptString(await deriveKey(PASSPHRASE, salt), await old());
    const opened = await openFile(new Blob([JSON.stringify({ format: 'small-worlds-encrypted', version: 1, salt, ...sealed })]));
    expect(opened.locked).toBe(true);
    await expect(opened.read('another long one')).rejects.toThrow('That passphrase doesn’t open this file.');
    expect(await arrives(await opened.read(PASSPHRASE))).toEqual(await arrives(world('a')));
  });
});

it('says so when it is another kind of file, or only part of one', async () => {
  const notOurs = 'This isn’t a file from Small Worlds, or part of it is missing.';
  const read = async (file: Blob) => (await openFile(file)).read();
  const text = JSON.stringify(world('a', { avatarClips: [], sceneArt: [] }));
  const other = await writeZip((async function* one() { yield { name: 'holiday.txt', data: new Blob(['sun']) }; })());
  for (const file of [new Blob(['hello']), new Blob(['null']), new Blob(['{"format":"something"}']), new Blob([text.slice(0, 200)]), other]) {
    await expect(read(file)).rejects.toThrow(notOurs);
  }
  const packed = await packFile(world('a'));
  await expect(read(packed.slice(0, packed.size - 200))).rejects.toThrow('Part of the file is missing.');
});
