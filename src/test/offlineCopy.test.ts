import { describe, expect, it } from 'vitest';
import vite from '../../vite.config.ts?raw';

describe('the copy of the app kept for offline', () => {
  it('leaves out Play, which only its players download', () => {
    // The built file is named after this one.
    expect(Object.keys(import.meta.glob('../ui/PlayView.tsx'))).toHaveLength(1);
    expect(vite).toMatch(/globIgnores: \[.*'\*\*\/PlayView-\*'\]/);
  });
});
