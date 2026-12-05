import type { WorldTypePairing } from '../../types';

export interface TypePairing {
  id: WorldTypePairing;
  /** What it suits, in the editor. */
  label: string;
  note: string;
  /** Titles, chapter openers, covers. */
  display: string;
  /** The story itself. */
  read: string;
  /** Display faces with only capitals read better tracked out a little. */
  displayTracking?: string;
  /** Loads this pairing's faces. Each import is its own chunk, fetched only when a world uses it. */
  load: () => Promise<unknown>;
}

const serif = 'Georgia, "Times New Roman", serif';

/**
 * Eight pairings, each for a kind of world. The reading faces are chosen for long text first;
 * the display faces carry the character. Latin subset, the weights the story uses.
 */
export const PAIRINGS: Record<WorldTypePairing, TypePairing> = {
  classic: {
    id: 'classic', label: 'Classic', note: 'Literary, quiet, any world',
    display: `'Spectral', ${serif}`, read: `'Spectral', ${serif}`,
    // Spectral ships with the app.
    load: () => Promise.resolve()
  },
  gothic: {
    id: 'gothic', label: 'Gothic', note: 'Candlelit, old houses, dread',
    display: `'Cormorant Garamond', ${serif}`, read: `'EB Garamond', ${serif}`,
    load: () => Promise.all([
      import('@fontsource/cormorant-garamond/latin-500.css'),
      import('@fontsource/cormorant-garamond/latin-500-italic.css'),
      import('@fontsource/eb-garamond/latin-400.css'),
      import('@fontsource/eb-garamond/latin-400-italic.css'),
      import('@fontsource/eb-garamond/latin-600.css')
    ])
  },
  antique: {
    id: 'antique', label: 'Antique', note: 'Folk tales, old roads, history',
    display: `'IM Fell English', ${serif}`, read: `'EB Garamond', ${serif}`,
    load: () => Promise.all([
      import('@fontsource/im-fell-english/latin-400.css'),
      import('@fontsource/im-fell-english/latin-400-italic.css'),
      import('@fontsource/eb-garamond/latin-400.css'),
      import('@fontsource/eb-garamond/latin-400-italic.css'),
      import('@fontsource/eb-garamond/latin-600.css')
    ])
  },
  modern: {
    id: 'modern', label: 'Modern', note: 'Today, cities, ordinary lives',
    display: `'Fraunces', ${serif}`, read: `'Literata', ${serif}`,
    load: () => Promise.all([
      import('@fontsource/fraunces/latin-500.css'),
      import('@fontsource/fraunces/latin-500-italic.css'),
      import('@fontsource/literata/latin-400.css'),
      import('@fontsource/literata/latin-400-italic.css'),
      import('@fontsource/literata/latin-600.css')
    ])
  },
  noir: {
    id: 'noir', label: 'Noir', note: 'Mystery, crime, rain on glass',
    display: `'Playfair Display', ${serif}`, read: `'Source Serif 4', ${serif}`,
    load: () => Promise.all([
      import('@fontsource/playfair-display/latin-600.css'),
      import('@fontsource/playfair-display/latin-600-italic.css'),
      import('@fontsource/source-serif-4/latin-400.css'),
      import('@fontsource/source-serif-4/latin-400-italic.css'),
      import('@fontsource/source-serif-4/latin-600.css')
    ])
  },
  future: {
    id: 'future', label: 'Future', note: 'Ships, stations, science',
    display: `'Space Grotesk', system-ui, sans-serif`, read: `'Newsreader', ${serif}`,
    load: () => Promise.all([
      import('@fontsource/space-grotesk/latin-500.css'),
      import('@fontsource/newsreader/latin-400.css'),
      import('@fontsource/newsreader/latin-400-italic.css'),
      import('@fontsource/newsreader/latin-600.css')
    ])
  },
  epic: {
    id: 'epic', label: 'Epic', note: 'Myth, kingdoms, high fantasy',
    display: `'Cinzel', ${serif}`, read: `'Alegreya', ${serif}`, displayTracking: '0.04em',
    load: () => Promise.all([
      import('@fontsource/cinzel/latin-500.css'),
      import('@fontsource/alegreya/latin-400.css'),
      import('@fontsource/alegreya/latin-400-italic.css'),
      import('@fontsource/alegreya/latin-600.css')
    ])
  },
  quiet: {
    id: 'quiet', label: 'Quiet', note: 'Romance, small towns, warmth',
    display: `'Lora', ${serif}`, read: `'Lora', ${serif}`,
    load: () => Promise.all([
      import('@fontsource/lora/latin-400.css'),
      import('@fontsource/lora/latin-400-italic.css'),
      import('@fontsource/lora/latin-600.css')
    ])
  }
};

export const PAIRING_IDS = Object.keys(PAIRINGS) as WorldTypePairing[];

const loaded = new Map<WorldTypePairing, Promise<unknown>>();

/** Load a pairing's faces once; later calls share the same promise. */
export function loadPairing(id: WorldTypePairing): Promise<unknown> {
  let p = loaded.get(id);
  if (!p) {
    p = PAIRINGS[id].load().catch(() => undefined);
    loaded.set(id, p);
  }
  return p;
}
