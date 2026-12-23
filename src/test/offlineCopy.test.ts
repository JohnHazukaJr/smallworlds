import { describe, expect, it } from 'vitest';
import vite from '../../vite.config.ts?raw';

describe('the copy of the app kept for offline', () => {
  it('has all of the code, Play included', () => {
    expect(vite).toMatch(/globPatterns: \['\*\*\/\*\.\{js,css,/);
    expect(vite).not.toContain('globIgnores');
  });
});
