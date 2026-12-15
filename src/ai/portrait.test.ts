import '../test/storagePolyfill';
import { describe, expect, it } from 'vitest';
import { characterAvatarStyle } from '../ui/avatar';
import { portraitsPatch } from '../worldOps';
import { buildCharacterPortraitPrompt, characterLookLine } from './portrait';
import { chapterPictureLooks } from './image';
import { livingAvatarPrompt } from './video';
import type { Character, CharacterLooks } from '../types';

const base = {
  name: 'Marisol',
  age: '34',
  appearance: 'Silver streak in black hair, a scar through the left brow.',
  role: 'harbour registrar',
  contentNotes: '',
  mature: true,
  style: 'realistic' as const
};

describe('pictures and clips read the whole card', () => {
  const looks = {
    face: 'Round face, green eyes', hair: 'Copper curls to the shoulder', body: 'Short and strong',
    clothing: 'Oilskin coat over a wool dress', details: 'Anchor tattoo on her wrist', senses: 'Husky voice, smells of tar',
    figure: 'Hourglass', bust: 'Full breasts', hips: 'Wide hips', skin: 'Freckled', intimate: 'A birthmark on her hip'
  };
  const card = { ...base, appearance: 'Weathered and quick to smile', looks };
  const prompt = (over: Partial<typeof card>) => {
    const built = buildCharacterPortraitPrompt({ ...card, ...over });
    return built.ok ? built.prompt : built.error;
  };

  it('sends face, hair, body, clothing, and details, but never voice or scent', () => {
    const p = prompt({ mature: false });
    for (const bit of ['Round face', 'Copper curls', 'Short and strong', 'Oilskin coat', 'Anchor tattoo']) expect(p).toContain(bit);
    expect(p).not.toMatch(/Husky|tar/);
  });

  it('adds the adult figure and intimate details in an adult world, unless they read as a minor', () => {
    expect(prompt({})).toMatch(/Figure: Hourglass.*Bust: Full breasts.*Hips: Wide hips.*Skin: Freckled.*Intimate: A birthmark/);
    expect(prompt({ age: '' })).toMatch(/Figure: Hourglass/);
    expect(prompt({ mature: false })).not.toMatch(/Hourglass|Full breasts|birthmark/);
    expect(prompt({ age: '16' })).not.toMatch(/Hourglass|Full breasts|birthmark/);
  });

  it('does the same for chapter pictures', () => {
    const c = { ...card, id: 'm' } as unknown as Character;
    expect(chapterPictureLooks([c], true)[0].look).toMatch(/Copper curls.*Oilskin coat.*Figure: Hourglass/);
    expect(chapterPictureLooks([{ ...c, age: '' }], true)[0].look).toMatch(/Hourglass/);
    expect(chapterPictureLooks([{ ...c, age: '15' }], true)[0].look).not.toMatch(/Hourglass/);
    expect(characterLookLine(c)).not.toMatch(/Husky/);
  });

  it('gives a living avatar the card too, so the motion keeps their look', () => {
    const c = { ...card, mannerisms: '' } as unknown as Character;
    const p = livingAvatarPrompt(c, { adult: false });
    expect(p).toMatch(/Copper curls.*Oilskin coat/);
    expect(p).not.toMatch(/Hourglass/);
    expect(livingAvatarPrompt(c, { adult: true })).toMatch(/Figure: Hourglass/);
  });
});

describe('portrait framing', () => {
  const her: typeof base & { pronouns: string; looks: CharacterLooks } = { ...base, pronouns: 'she/her', looks: { bust: 'Full breasts' } };
  const text = (over: Partial<typeof her>) => {
    const built = buildCharacterPortraitPrompt({ ...her, ...over });
    return built.ok ? built.prompt : built.error;
  };

  it('frames everyone from the waist up with room above the head, not a tight head-and-shoulders crop', () => {
    const p = text({ pronouns: 'he/him', looks: {} });
    expect(p).toMatch(/from the waist up/);
    expect(p).toMatch(/nothing cropped at the top/);
    expect(p).not.toMatch(/head and shoulders/);
  });

  it('keeps a woman\'s bust in frame and on display in a mature world', () => {
    expect(text({})).toMatch(/Her bust is in frame and on display/);
    expect(text({ looks: {} })).toMatch(/Her bust is in frame/); // pronouns alone are enough
    expect(text({ pronouns: '' })).toMatch(/Her bust is in frame/); // a bust on the card is enough
  });

  it('never for a man without a bust, outside a mature world, or for anyone who reads as under 18', () => {
    expect(text({ pronouns: 'he/him', looks: {} })).not.toMatch(/bust/i);
    expect(text({ mature: false })).not.toMatch(/Her bust/);
    expect(text({ age: '16' })).not.toMatch(/Her bust/);
  });
});

describe('buildCharacterPortraitPrompt', () => {
  it('uses a photograph line for realistic and a comic line for comic', () => {
    const photo = buildCharacterPortraitPrompt(base);
    const comic = buildCharacterPortraitPrompt({ ...base, style: 'comic' });
    expect(photo.ok && photo.prompt).toMatch(/Photorealistic portrait photograph/);
    expect(photo.ok && photo.prompt).not.toMatch(/Comic book/);
    expect(comic.ok && comic.prompt).toMatch(/Comic book illustration/);
    expect(comic.ok && comic.prompt).not.toMatch(/Photorealistic/);
  });

  it('includes appearance and leaves out text that was not passed', () => {
    const built = buildCharacterPortraitPrompt(base);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.prompt).toMatch(/Silver streak/);
    expect(built.prompt).toMatch(/harbour registrar/);
    expect(built.prompt).not.toMatch(/must not know/i);
  });

  it('asks for a clothed portrait when the world is general audience', () => {
    const built = buildCharacterPortraitPrompt({ ...base, mature: false, appearance: 'nude on the dock' });
    expect(built.ok && built.prompt).toMatch(/Fully clothed, non-sexual/);
  });

  it('sends an adult appearance as written when the world is adult', () => {
    const built = buildCharacterPortraitPrompt({ ...base, appearance: 'nude on the dock, silver streak' });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.prompt).toMatch(/nude on the dock/);
    expect(built.prompt).toMatch(/Adult subject/);
    expect(built.prompt).not.toMatch(/non-sexual/);
    expect(built.prompt).not.toMatch(/Fully clothed/);
  });

  it('refuses a sexual description of a minor', () => {
    const built = buildCharacterPortraitPrompt({ ...base, age: '15', appearance: 'nude, silver streak' });
    expect(built).toEqual({
      ok: false,
      error: 'This character reads as under 18. A sexual description can’t be sent for a portrait.'
    });
  });

  it('keeps a minor portrait non-sexual even in an adult world', () => {
    const built = buildCharacterPortraitPrompt({
      ...base,
      age: '15',
      appearance: 'Silver streak, wool coat.'
    });
    expect(built.ok && built.prompt).toMatch(/Fully clothed, non-sexual/);
    expect(built.ok && built.prompt).not.toMatch(/Adult subject/);
  });

  it('includes world boundaries and asks for a look first', () => {
    const bounded = buildCharacterPortraitPrompt({ ...base, contentNotes: 'No gore.' });
    expect(bounded.ok && bounded.prompt).toMatch(/Boundaries: No gore/);
    expect(buildCharacterPortraitPrompt({ ...base, appearance: '', role: '' })).toEqual({
      ok: false,
      error: 'Add an appearance or role before generating a portrait.'
    });
  });
});

describe('portrait gallery as avatar', () => {
  it('makes the first photo the avatar', () => {
    expect(portraitsPatch(['data:generated']).portrait).toBe('data:generated');
  });

  it('keeps the current main photo when another is added', () => {
    const next = portraitsPatch(['data:main', 'data:generated']);
    expect(next.portrait).toBe('data:main');
    expect(next.portraits).toEqual(['data:main', 'data:generated']);
  });

  it('moves the chosen photo to the front so it becomes the avatar', () => {
    const gallery = ['data:main', 'data:generated'];
    const next = portraitsPatch([gallery[1], ...gallery.filter((_, i) => i !== 1)]);
    expect(next.portrait).toBe('data:generated');
    expect(next.portraits?.[0]).toBe('data:generated');
  });

  it('uses the main photo on the avatar and promotes the next photo when it is removed', () => {
    const style = characterAvatarStyle(
      { hue: 10, portrait: 'data:main', portraits: ['data:main', 'data:other'] },
      34
    );
    expect(String(style.background)).toContain('data:main');
    const removed = portraitsPatch(['data:main', 'data:other'].filter((_, i) => i !== 0));
    expect(removed.portrait).toBe('data:other');
    expect(String(characterAvatarStyle(
      { hue: 10, portrait: removed.portrait, portraits: removed.portraits },
      34
    ).background)).toContain('data:other');
  });
});

describe('comic portraits', () => {
  const long = 'x'.repeat(0);
  const sheet = {
    ...base,
    style: 'comic' as const,
    appearance: 'Tall, weathered, broad through the shoulders, '.repeat(12),
    looks: {
      face: 'Sharp cheekbones, grey eyes, a scar through the left brow, '.repeat(6),
      hair: 'Black with a silver streak, worn in a loose braid, '.repeat(6),
      body: 'Rangy and strong, moves like a fencer, '.repeat(6),
      clothing: 'Long grey registrar coat with ink-stained cuffs, '.repeat(6),
      details: 'Gold ring she never removes, compass tattoo, '.repeat(6),
      senses: 'Low rasping voice, smells of pipe smoke',
      intimate: 'Adult details. '.repeat(10)
    }
  };

  it('keeps the comic line and the closing lines however long the sheet is', () => {
    const built = buildCharacterPortraitPrompt(sheet);
    expect(built.ok).toBe(true);
    const prompt = built.ok ? built.prompt : long;
    expect(prompt).toMatch(/Comic book illustration/);
    expect(prompt.indexOf('Comic book illustration')).toBeLessThan(prompt.indexOf('Appearance:'));
    expect(prompt).toMatch(/No text, no watermark/);
    expect(prompt).not.toMatch(/pipe smoke/);
  });

  it('tells a full-body comic to redraw the reference face, not copy the photo', () => {
    const built = buildCharacterPortraitPrompt({ ...sheet, framing: 'full', faceRef: true });
    expect(built.ok && built.prompt).toMatch(/not for its art style; draw it as a comic illustration even if the image is a photograph/);
  });
});
