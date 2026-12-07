/**
 * Words the interface no longer uses. The app talks to people about their worlds, not about its
 * own machinery: no "utility model", no "flesh out", no glyphs standing in for icons.
 * Comments are skipped; only what a person could read on screen counts.
 */
import { describe, expect, it } from 'vitest';

const sources = import.meta.glob<string>(['/src/screens/**/*.tsx', '/src/components/**/*.tsx', '/src/ui/**/*.tsx'], {
  query: '?raw', import: 'default', eager: true
});

const BANNED: Array<[RegExp, string]> = [
  [/Fill in with AI/, 'say "Draft it for me"'],
  [/Fill in everything/, 'say "Build the rest for me"'],
  [/\bFleshing\b|\bflesh(?:ing)? out\b/i, 'say "Writing…" or "Draft"'],
  [/utility model/i, 'say "helper model"'],
  [/\bcold open\b/i, 'say "opening scene"'],
  [/write-ready/i, 'say "ready to begin"'],
  [/[✦✓●⌖▾⟳]/, 'use an icon from src/ui/kit/icons'],
  [/Last chance/, 'ask once, in a confirmDialog'],
  [/\bwindow\.confirm\(|[^.\w]confirm\(/, 'use confirmDialog'],
  [/AES-256/, 'say "encrypted with your passphrase"']
];

/** Lines a person could read: code with its comments removed. */
function visibleLines(text: string): string[] {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''))
    .split(/\r?\n/)
    .map((line) => line.replace(/(^|[^:'"`])\/\/.*$/, '$1'));
}

describe('interface copy', () => {
  it('uses plain words', () => {
    const found: string[] = [];
    for (const [path, text] of Object.entries(sources)) {
      if (path.endsWith('/Legal.tsx')) continue; // The privacy policy names the cipher on purpose.
      visibleLines(text).forEach((line, i) => {
        for (const [re, fix] of BANNED) {
          if (re.test(line)) found.push(`${path}:${i + 1}: ${line.trim().slice(0, 80)} (${fix})`);
        }
      });
    }
    expect(found).toEqual([]);
  });
});
