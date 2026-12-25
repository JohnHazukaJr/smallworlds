/**
 * The files the app saves: a world, everything on the device, or only a world's pictures. Each is a zip
 * file with the text in it as JSON, one part for every world, and every picture and clip as a file of its
 * own. It is written and read part by part, so its size doesn't matter. With a passphrase every part is
 * encrypted. Files from before December 2026 are one long JSON text, and still open.
 */
import { importPictures, importWorlds, type PicturesExport, type WorldExport } from '../db';
import { AppError } from '../errors';
import { decryptBlob, decryptString, deriveKey, encryptBlob, randomSalt } from '../security/crypto';
import { importDevice, type DeviceExport } from '../sync/serialize';
import { isZip, readZip, writeZip, type ZipEntry, type ZipReader } from './zip';

/** Several worlds without the settings. The app no longer saves these, but opens them. */
interface WorldsExport {
  format: 'small-worlds-backup';
  worlds: WorldExport[];
}

export type Saved = WorldExport | WorldsExport | DeviceExport | PicturesExport;

/** What the file is, or for several worlds the list of their parts. */
const MAIN = 'small-worlds.json';
/** Only in a file with a passphrase: what goes with it to make the key. The one part that isn't encrypted. */
const LOCK = 'lock.json';

/** Where a picture went, in the JSON it was taken from. */
interface InPart {
  part: string;
  type: string;
}
const isInPart = (v: unknown): v is InPart => typeof (v as InPart | null)?.part === 'string';

const json = (value: unknown) => new Blob([JSON.stringify(value)]);
const problem = (userMessage: string, cause?: unknown) => new AppError({ code: 'unknown', userMessage, cause });

/** The file to save. Without a passphrase anyone can open it. */
export async function packFile(data: Saved, passphrase = ''): Promise<Blob> {
  const salt = randomSalt();
  const key = passphrase ? await deriveKey(passphrase, salt) : null;
  const part = async (name: string, content: Blob): Promise<ZipEntry> => ({ name, data: key ? await encryptBlob(key, content, name) : content });
  let pictures = 0;

  async function* written(name: string, value: object): AsyncGenerator<ZipEntry> {
    const taken: Array<[string, Blob]> = [];
    const text = JSON.stringify(value, function take(this: { kind?: string }, _key, v: unknown) {
      if (!(v instanceof Blob)) return v;
      // Without a passphrase, a name that says what it is: the pictures can be taken out by hand.
      const about = key ? '' : `-${this.kind ?? 'living'}.${/\/(\w+)/.exec(v.type)?.[1] ?? 'bin'}`;
      const inPart: InPart = { part: `pictures/${++pictures}${about}`, type: v.type };
      taken.push([inPart.part, v]);
      return inPart;
    });
    for (const [picture, blob] of taken) yield part(picture, blob);
    yield part(name, new Blob([text]));
  }

  async function* parts(): AsyncGenerator<ZipEntry> {
    if (key) yield { name: LOCK, data: json({ format: 'small-worlds-locked', version: 1, salt }) };
    if (!('worlds' in data)) return yield* written(MAIN, data);
    const names = data.worlds.map((_, i) => `worlds/${i + 1}.json`);
    for (const [i, world] of data.worlds.entries()) yield* written(names[i], world);
    yield* written(MAIN, { ...data, worlds: names });
  }
  return writeZip(parts());
}

export interface OpenedFile {
  /** It has a passphrase, which `read` needs. */
  locked: boolean;
  read: (passphrase?: string) => Promise<Saved>;
}

const NOT_OURS = 'This isn’t a file from Small Worlds, or part of it is missing.';
const WRONG_PASSPHRASE = 'That passphrase doesn’t open this file.';
const DAMAGED = 'Part of this file is damaged. Copy or download it again.';
/** What decrypting throws when the key is another one, or the part was damaged on its way here. */
const wontDecrypt = (e: unknown) => (e as Error | null)?.name === 'OperationError';
/** The longest text a browser can hold. Files saved now have every world and picture apart. */
const MOST_TEXT = 500 * 1024 * 1024;

export async function openFile(file: Blob): Promise<OpenedFile> {
  if (await isZip(file)) return fromZip(await zipOf(file));
  if (file.size > MOST_TEXT) throw problem('This file is too big to open. Save it again on the device it came from: files saved now open at any size.');
  let data: Saved | { format: 'small-worlds-encrypted'; salt: string; iv: string; ct: string };
  try {
    data = JSON.parse(await file.text());
  } catch (e) {
    throw problem(NOT_OURS, e);
  }
  if (data?.format !== 'small-worlds-encrypted') return { locked: false, read: async () => ours(data as Saved) };
  const { salt, iv, ct } = data;
  return {
    locked: true,
    read: async (passphrase = '') => {
      const text = await decryptString(await deriveKey(passphrase, salt), { iv, ct }).catch((e) => { throw problem(WRONG_PASSPHRASE, e); });
      return ours(JSON.parse(text));
    }
  };
}

/** Some places a phone picks files from, such as a cloud drive, only hand them out from start to end. */
async function zipOf(file: Blob): Promise<ZipReader> {
  try {
    return await readZip(file);
  } catch (e) {
    if (!(e instanceof DOMException)) throw e;
    return readZip(await new Response(file.stream()).blob());
  }
}

async function fromZip(zip: ZipReader): Promise<OpenedFile> {
  // Somebody who unpacked it and packed it again may have packed the folder around it too.
  const main = zip.names.find((n) => n === MAIN || n.endsWith(`/${MAIN}`));
  if (!main) throw problem(NOT_OURS);
  const folder = main.slice(0, -MAIN.length);
  const lock = await zip.read(folder + LOCK);
  const read = async (passphrase = ''): Promise<Saved> => {
    const key = lock && await deriveKey(passphrase, JSON.parse(await lock.text()).salt);
    const part = async (name: string, type?: string) => {
      const data = await zip.read(folder + name, type);
      // Taken out of the file here, so nothing is half written when a file can't be read to its end.
      return data && (key ? decryptBlob(key, data, name, type) : new Blob([await data.arrayBuffer()], { type }));
    };
    /** A JSON part, with its pictures back in place. One that is missing or damaged is left out of the world later. */
    const whole = async <T,>(name: string): Promise<T> => {
      // The main part is the first thing it opens, so also where a wrong passphrase shows.
      const data = await part(name).catch((e) => { throw wontDecrypt(e) ? problem(name === MAIN ? WRONG_PASSPHRASE : DAMAGED, e) : e; });
      if (!data) throw problem(NOT_OURS);
      const value = JSON.parse(await data.text());
      for (const row of [value.sceneArt, value.avatarClips].flatMap((rows) => (Array.isArray(rows) ? rows : []))) {
        if (isInPart(row?.data)) row.data = await part(row.data.part, row.data.type).catch((e) => { if (wontDecrypt(e)) return null; throw e; });
      }
      return value;
    };
    const data = ours(await whole<Saved>(MAIN));
    if (!('worlds' in data)) return data;
    const worlds: WorldExport[] = [];
    for (const name of data.worlds as unknown as string[]) worlds.push(await whole<WorldExport>(name));
    return { ...data, worlds };
  };
  return { locked: !!lock, read };
}

const FORMATS: ReadonlyArray<Saved['format']> = ['small-worlds-world', 'small-worlds-backup', 'small-worlds-device', 'small-worlds-pictures'];
function ours(data: Saved): Saved {
  if (!FORMATS.includes(data?.format)) throw problem(NOT_OURS);
  return data;
}

export interface BroughtIn {
  /** The worlds that came in. */
  worlds: string[];
  /** When it only had pictures: whose, how many came in, and how many didn't because there is a newer one here. */
  pictures?: { title: string; added: number; stayed: number };
}

/** Puts what a file holds on this device, in place of what is here of the same worlds. */
export async function bringIn(data: Saved): Promise<BroughtIn> {
  switch (data.format) {
    case 'small-worlds-device': return { worlds: await importDevice(data) };
    case 'small-worlds-pictures': return { worlds: [], pictures: await importPictures(data) };
    case 'small-worlds-backup': return { worlds: await importWorlds(data.worlds) };
    case 'small-worlds-world': return { worlds: await importWorlds([data]) };
  }
}
