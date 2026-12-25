import { describe, expect, it } from 'vitest';
import { isZip, readZip, writeZip, type ZipEntry } from './zip';

const pack = (entries: ZipEntry[]) => writeZip((async function* all() { yield* entries; })(), new Date(2026, 11, 24, 18, 30));
const text = (name: string, words: string): ZipEntry => ({ name, data: new Blob([words]) });

describe('a zip file', () => {
  it('gives back what went in', async () => {
    const bytes = Uint8Array.from({ length: 5000 }, (_, i) => (i * 7) % 256);
    const file = await pack([text('worlds/1.json', '{"title":"Småland"}'), { name: 'pictures/1.webp', data: new Blob([bytes]) }, text('empty', '')]);
    expect(await isZip(file)).toBe(true);
    const zip = await readZip(file);
    expect(zip.names).toEqual(['worlds/1.json', 'pictures/1.webp', 'empty']);
    expect(await (await zip.read('worlds/1.json'))!.text()).toBe('{"title":"Småland"}');
    const picture = await zip.read('pictures/1.webp', 'image/webp');
    expect(picture!.type).toBe('image/webp');
    expect(new Uint8Array(await picture!.arrayBuffer())).toEqual(bytes);
    expect((await zip.read('empty'))!.size).toBe(0);
    expect(await zip.read('nothing')).toBeNull();
  });

  it('has the checksum other programs look at', async () => {
    const file = await pack([text('a', '123456789')]);
    const head = new DataView(await file.slice(0, 30).arrayBuffer());
    // The value every description of CRC-32 gives for these nine digits.
    expect(head.getUint32(14, true)).toBe(0xcbf43926);
  });

  it('is told from anything else, and says so when part of it is missing', async () => {
    const file = await pack([text('a', 'x'.repeat(500)), text('b', 'y')]);
    expect(await isZip(new Blob(['{"format":"small-worlds-world"}']))).toBe(false);
    expect(await isZip(new Blob(['PK']))).toBe(false);
    await expect(readZip(file.slice(0, 300))).rejects.toThrow('Part of the file is missing');
    await expect(readZip(file.slice(200))).rejects.toThrow('Part of the file is missing');
  });

  it('opens after somebody packed it again, smaller', async () => {
    const words = 'A harbour town of ledgers and guilds. '.repeat(40);
    const small = await new Response(new Blob([words]).stream().pipeThrough(new CompressionStream('deflate-raw'))).blob();
    const file = await pack([{ name: 'worlds/1.json', data: small }]);
    const bytes = new Uint8Array(await file.arrayBuffer());
    // The same file, marked as squeezed in both of the places that say so.
    const index = new DataView(bytes.buffer).getUint32(bytes.length - 6, true);
    bytes[8] = 8;
    bytes[index + 10] = 8;
    expect(small.size).toBeLessThan(words.length / 4);
    expect(await (await (await readZip(new Blob([bytes]))).read('worlds/1.json'))!.text()).toBe(words);
  });
});
