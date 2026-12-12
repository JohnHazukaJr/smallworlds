import { describe, expect, it } from 'vitest';
import { DEPARTED_LOCATION, isDeparted } from './characterWeight';

describe('isDeparted', () => {
  it('reads the season-end stamp and nothing else', () => {
    expect(isDeparted({ state: { location: DEPARTED_LOCATION } })).toBe(true);
    expect(isDeparted({ state: { location: '  Departed for the coast' } })).toBe(true);
    expect(isDeparted({ state: { location: 'the departures hall' } })).toBe(false);
    expect(isDeparted({ state: { location: '' } })).toBe(false);
    expect(isDeparted({})).toBe(false);
  });
});
