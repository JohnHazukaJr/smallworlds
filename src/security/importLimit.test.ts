import { describe, expect, it } from 'vitest';
import { IMPORT_TOO_LARGE, MAX_IMPORT_BYTES, importTooLarge } from './importLimit';

describe('import size limit', () => {
  it('allows a file up to 50 MB', () => {
    expect(importTooLarge({ size: MAX_IMPORT_BYTES } as File)).toBe(false);
  });

  it('rejects a file over 50 MB', () => {
    expect(importTooLarge({ size: MAX_IMPORT_BYTES + 1 } as File)).toBe(true);
  });

  it('shows the 50 MB limit in the error', () => {
    expect(IMPORT_TOO_LARGE).toContain('50 MB');
  });
});
