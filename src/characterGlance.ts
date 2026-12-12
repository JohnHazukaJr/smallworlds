import { characterTexts, originOf } from './provenance';
import type { Character } from './types';

/** A person read at a glance, for the Cast profile. */

/** The first sentence or two of a text, for reading at a glance. */
export function glance(text: string | undefined, max = 220): string {
  const t = (text ?? '').trim().replace(/\s+/g, ' ');
  if (t.length <= max) return t;
  const sentences = t.match(/[^.!?]+[.!?]+["”’)]?\s*/g) ?? [];
  let out = '';
  for (const s of sentences) {
    if ((out + s).trim().length > max) break;
    out += s;
  }
  return out.trim() || `${t.slice(0, max - 1).trimEnd()}…`;
}

/** Their strongest memories, most recent first among equals. */
export function topMemories(c: Pick<Character, 'memories'>, n = 3): string[] {
  return [...(c.memories ?? [])]
    .filter((m) => m.text.trim())
    .sort((a, b) => b.salience - a.salience || b.createdAt - a.createdAt)
    .slice(0, n)
    .map((m) => m.text.trim());
}

/** Whose words a section is: the AI's untouched draft, the author's, or a mix. Empty when it is empty. */
export function sectionOrigin(c: Character, fields: string[]): 'ai' | 'yours' | 'mixed' | '' {
  const texts = characterTexts(c);
  const origins = fields.map((f) => originOf(c.aiDraft, f, texts[f] ?? '')).filter((o) => o !== 'empty');
  if (origins.length === 0) return '';
  if (origins.every((o) => o === 'drafted')) return 'ai';
  if (origins.every((o) => o === 'author')) return 'yours';
  return 'mixed';
}
