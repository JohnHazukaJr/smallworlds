/**
 * Style ratchet: per file, the number of inline style objects, literal colors, raw font sizes,
 * and Tailwind arbitrary values may only go down. The budget lives in style-budget.json.
 * When a file improves, run `npm run style:budget` and review the diff; it should only shrink.
 */
import { describe, expect, it } from 'vitest';
import budget from '../../style-budget.json';
import { countStyle, isBudgeted, type StyleCounts } from '../../scripts/styleCount.mjs';

const sources = import.meta.glob<string>(['/src/**/*.ts', '/src/**/*.tsx'], { query: '?raw', import: 'default', eager: true });

function measure(): Record<string, StyleCounts> {
  const out: Record<string, StyleCounts> = {};
  for (const [path, text] of Object.entries(sources)) {
    const rel = path.replace(/^\//, '');
    if (!isBudgeted(rel)) continue;
    const c = countStyle(rel, text);
    if (c.inline || c.colors || c.fontSize || c.arbitrary) out[rel] = c;
  }
  return out;
}

describe('style ratchet', () => {
  const now = measure();
  const limits = budget as Record<string, StyleCounts>;

  it('no file uses more inline styles, literal colors, raw font sizes, or arbitrary values than its budget', () => {
    const over: string[] = [];
    for (const [file, c] of Object.entries(now)) {
      const b = limits[file] ?? { inline: 0, colors: 0, fontSize: 0, arbitrary: 0 };
      for (const key of Object.keys(c) as Array<keyof StyleCounts>) {
        if (c[key] > b[key]) over.push(`${file}: ${key} ${c[key]} > budget ${b[key]}`);
      }
    }
    expect(over, 'Use the kit and the tokens (src/ui/kit, src/ui/tokens.css) instead.').toEqual([]);
  });

  it('notes files that have come in under budget', () => {
    const under = Object.entries(limits).filter(([file, b]) => {
      const c = now[file] ?? { inline: 0, colors: 0, fontSize: 0, arbitrary: 0 };
      return (Object.keys(b) as Array<keyof StyleCounts>).some((k) => c[k] < b[k]);
    }).map(([file]) => file);
    if (under.length) console.info(`Under budget (run npm run style:budget to lock it in): ${under.join(', ')}`);
    expect(Array.isArray(under)).toBe(true);
  });
});
