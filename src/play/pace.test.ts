import { describe, expect, it } from 'vitest';
import { readingSeconds, sayingSeconds, spokenIn } from './pace';

describe('what is said aloud', () => {
  it('is what stands in quotes, without what they do', () => {
    expect(spokenIn('*She sets the cup down.* "You’re early." *A look at the door.* "Sit, then."')).toBe('You’re early. Sit, then.');
    expect(spokenIn('"I *really* mean it."')).toBe('I really mean it.');
    expect(spokenIn('“Read it.” She pushes it over.')).toBe('Read it.');
  });

  it('is the whole line when nobody used quotes, but for the actions', () => {
    expect(spokenIn('Morning. You slept late.')).toBe('Morning. You slept late.');
    expect(spokenIn('*nods* Fine by me.')).toBe('Fine by me.');
    expect(spokenIn('*She only nods.*')).toBe('');
  });

  it('takes about as long as saying it would', () => {
    expect(sayingSeconds('')).toBe(0);
    expect(sayingSeconds('No.')).toBeLessThan(1);
    // Thirty words at an ordinary pace: ten to twelve seconds.
    const words = 'The boats went out before five this morning and nobody has heard from the last of them, so if you know where he was heading, now would be the time to say it.';
    expect(sayingSeconds(words)).toBeGreaterThan(9);
    expect(sayingSeconds(words)).toBeLessThan(13);
    // And about as long to read, taking your time: a line that turns too soon is worse than one that waits.
    expect(readingSeconds(words)).toBeGreaterThan(9);
    expect(readingSeconds(words)).toBeLessThan(12);
    expect(readingSeconds('')).toBe(0);
  });
});
