import { describe, expect, it } from 'vitest';
import headers from '../../public/_headers?raw';
import vite from '../../vite.config.ts?raw';

describe('content security policy', () => {
  it('lets living avatar clips play from blob: URLs, in the host headers and the built page', () => {
    expect(headers).toMatch(/media-src 'self' blob: data:/);
    expect(vite).toMatch(/"media-src 'self' blob: data:"/);
  });

  it('still locks scripts to the app bundle', () => {
    expect(headers).toMatch(/script-src 'self';/);
    expect(vite).toMatch(/"script-src 'self'"/);
  });
});
