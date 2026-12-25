/**
 * Zip files, written and read piece by piece: a world with its pictures and clips runs to hundreds of
 * megabytes, and never has to be in memory at once. What goes in is not packed any smaller, since
 * pictures and clips can't be.
 */
export interface ZipEntry {
  name: string;
  data: Blob;
}

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
/** The sizes and places in a zip file are numbers of 32 bits. */
const MOST = 0xffffffff;
/** File names are in UTF-8. */
const UTF8 = 0x0800;
const STORED = 0;
const DEFLATED = 8;

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crcOf(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Numbers of 2 or 4 bytes, one after another. */
function numbers(...list: Array<readonly [bytes: 2 | 4, value: number]>): Uint8Array<ArrayBuffer> {
  const out = new DataView(new ArrayBuffer(list.reduce((n, [bytes]) => n + bytes, 0)));
  let at = 0;
  for (const [bytes, value] of list) {
    if (bytes === 2) out.setUint16(at, value, true);
    else out.setUint32(at, value, true);
    at += bytes;
  }
  return new Uint8Array(out.buffer);
}

export async function writeZip(entries: AsyncIterable<ZipEntry>, when = new Date()): Promise<Blob> {
  const parts: BlobPart[] = [];
  const index: BlobPart[] = [];
  let [at, indexSize, count] = [0, 0, 0];
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const day = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  for await (const { name, data } of entries) {
    const label = new TextEncoder().encode(name);
    const crc = crcOf(new Uint8Array(await data.arrayBuffer()));
    const about = [[2, UTF8], [2, STORED], [2, time], [2, day], [4, crc], [4, data.size], [4, data.size], [2, label.length], [2, 0]] as const;
    parts.push(numbers([4, LOCAL], [2, 20], ...about), label, data);
    index.push(numbers([4, CENTRAL], [2, 20], [2, 20], ...about, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]), label);
    at += 30 + label.length + data.size;
    indexSize += 46 + label.length;
    count++;
    if (at > MOST || count > 0xfffe) throw new Error('That is too much for one file. Export the worlds one by one.');
  }
  const end = numbers([4, END], [2, 0], [2, 0], [2, count], [2, count], [4, indexSize], [4, at], [2, 0]);
  return new Blob([...parts, ...index, end], { type: 'application/zip' });
}

export const isZip = async (file: Blob): Promise<boolean> => (
  file.size > 22 && new DataView(await file.slice(0, 4).arrayBuffer()).getUint32(0, true) === LOCAL
);

export interface ZipReader {
  names: string[];
  /** One file out of it, with the type it is to have. Null when it isn't there. */
  read: (name: string, type?: string) => Promise<Blob | null>;
}

/** What is in a zip file. Only its index is read until something is asked for. */
export async function readZip(file: Blob): Promise<ZipReader> {
  const broken = () => new Error('Part of the file is missing. Copy or download it again.');
  const view = async (from: number, to: number) => {
    if (from < 0 || to > file.size) throw broken();
    return new DataView(await file.slice(from, to).arrayBuffer());
  };
  // The index is announced at the very end, before a remark of up to 64 KB.
  const tailAt = Math.max(0, file.size - 22 - 0xffff);
  const tail = await view(tailAt, file.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== END) end--;
  if (end < 0) throw broken();
  const [size, from] = [tail.getUint32(end + 12, true), tail.getUint32(end + 16, true)];
  const index = await view(from, from + size);
  const entries = new Map<string, { method: number; size: number; at: number }>();
  for (let at = 0; at + 46 <= size && index.getUint32(at, true) === CENTRAL;) {
    const [label, extra, remark] = [28, 30, 32].map((n) => index.getUint16(at + n, true));
    if (at + 46 + label > size) throw broken();
    const name = new TextDecoder().decode(new Uint8Array(index.buffer, at + 46, label));
    entries.set(name, { method: index.getUint16(at + 10, true), size: index.getUint32(at + 20, true), at: index.getUint32(at + 42, true) });
    at += 46 + label + extra + remark;
  }
  return {
    names: [...entries.keys()],
    read: async (name, type = '') => {
      const entry = entries.get(name);
      if (!entry) return null;
      const head = await view(entry.at, entry.at + 30);
      const starts = entry.at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
      if (starts + entry.size > file.size) throw broken();
      const data = file.slice(starts, starts + entry.size, type);
      if (entry.method === STORED) return data;
      // Somebody unpacked it and packed it again.
      if (entry.method !== DEFLATED) throw new Error('This file is packed in a way the app can’t open.');
      const open = new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw')));
      return new Blob([await open.arrayBuffer()], { type });
    }
  };
}
