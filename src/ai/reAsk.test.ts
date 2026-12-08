import { describe, expect, it } from 'vitest';
import { asksIn } from './echo';

describe('asksIn', () => {
  it('finds questions and demands in what is said aloud', () => {
    expect(asksIn('*leans in* "You came far. Who sent you?"')).toEqual(['Who sent you?']);
    expect(asksIn('"Give me a name. Now."')).toEqual(['Give me a name.']);
    expect(asksIn('"The tide turns at dusk."')).toEqual([]);
  });
});
