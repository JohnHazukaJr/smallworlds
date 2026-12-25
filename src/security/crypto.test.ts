import { describe, expect, it } from 'vitest';
import { decryptBlob, decryptString, encryptBlob, encryptString, generateAesKey } from './crypto';

describe('encryption', () => {
  it('gives back a long text, letter for letter', async () => {
    const { key } = await generateAesKey();
    const text = 'Fog over the quay, “again”. '.repeat(20_000);
    expect(await decryptString(key, await encryptString(key, text)) === text).toBe(true);
  });

  it('opens a part of a file only under its own name', async () => {
    const { key } = await generateAesKey();
    const sealed = await encryptBlob(key, new Blob(['the tide']), 'worlds/1.json');
    expect(await (await decryptBlob(key, sealed, 'worlds/1.json', 'text/plain')).text()).toBe('the tide');
    await expect(decryptBlob(key, sealed, 'worlds/2.json')).rejects.toThrow();
  });
});
