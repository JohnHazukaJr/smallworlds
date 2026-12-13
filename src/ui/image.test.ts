import { describe, expect, it } from 'vitest';
import { EXPRESSION_MAX_PX, fitWithin } from './image';

describe('fitWithin', () => {
  it('keeps the long edge within the bound and the shape', () => {
    expect(fitWithin(1024, 1536, EXPRESSION_MAX_PX)).toEqual({ w: 341, h: 512 });
    expect(fitWithin(1792, 1024, 512)).toEqual({ w: 512, h: 293 });
  });
  it('never scales up', () => {
    expect(fitWithin(300, 200, 512)).toEqual({ w: 300, h: 200 });
  });
});
