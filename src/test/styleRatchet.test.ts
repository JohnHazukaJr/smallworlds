/**
 * Style ratchet: per file, the number of inline style objects, hard-coded colors, raw font
 * sizes, and Tailwind arbitrary values may only go down. The budget lives in style-budget.json.
 *
 * When a file improves, lower its budget:
 *   UPDATE_STYLE_BUDGET=1 npx vitest run src/test/styleRatchet.test.ts
 * That rewrites the file with today's counts; review the diff, it should only shrink.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = join(__dirname, '..', '..');
const SRC = join(ROOT, 'src');
const BUDGET_FILE = join(ROOT, 'style-budget.json');

type Counts = { inline: number; colors: number; fontSize: number; arbitrary: number };
type Budget = Record<string, Counts>;

/** Where literal colors are the point: palette math and the theme helpers. */
const COLOR_ALLOWED = ['src/ui/worldLook/', 'src/ui/theme.ts'];
/** The kit may use arbitrary values where a token can't express it. */
const ARBITRARY_ALLOWED = ['src/ui/kit/'];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === 'test' ? [] : files(p);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
}

export function countStyle(path: string, text: string): Counts {
  const colorLiteral = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\boklch\(|\bhsla?\(/g;
  const allowColors = COLOR_ALLOWED.some((p) => path.startsWith(p));
  const allowArbitrary = ARBITRARY_ALLOWED.some((p) => path.startsWith(p));
  // Arbitrary values live in class strings: text-[13px], p-[7px], bg-[#fff].
  const classStrings = text.match(/className=(?:"[^"]*"|'[^']*'|\{`[^`]*`\})/g) ?? [];
  const arbitrary = classStrings.reduce((n, s) => n + (s.match(/[a-z]-\[[^\]]+\]/g)?.length ?? 0), 0);
  return {
    inline: path.endsWith('.tsx') ? (text.match(/style=\{\{?/g)?.length ?? 0) : 0,
    colors: allowColors ? 0 : (text.match(colorLiteral)?.length ?? 0),
    fontSize: text.match(/\bfontSize:/g)?.length ?? 0,
    arbitrary: allowArbitrary ? 0 : arbitrary
  };
}

function measure(): Budget {
  const out: Budget = {};
  for (const file of files(SRC)) {
    const rel = relative(ROOT, file).split(sep).join('/');
    // Only UI code is held to the budget: screens, components, and the ui folder.
    if (!/^src\/(screens|components|ui)\/|^src\/App\.tsx$/.test(rel)) continue;
    const c = countStyle(rel, readFileSync(file, 'utf8'));
    if (c.inline || c.colors || c.fontSize || c.arbitrary) out[rel] = c;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

describe('style ratchet', () => {
  const now = measure();

  if (process.env.UPDATE_STYLE_BUDGET === '1' || !existsSync(BUDGET_FILE)) {
    writeFileSync(BUDGET_FILE, `${JSON.stringify(now, null, 2)}\n`);
  }
  const budget = JSON.parse(readFileSync(BUDGET_FILE, 'utf8')) as Budget;

  it('no file uses more inline styles, literal colors, raw font sizes, or arbitrary values than its budget', () => {
    const over: string[] = [];
    for (const [file, c] of Object.entries(now)) {
      const b = budget[file] ?? { inline: 0, colors: 0, fontSize: 0, arbitrary: 0 };
      for (const key of Object.keys(c) as Array<keyof Counts>) {
        if (c[key] > b[key]) over.push(`${file}: ${key} ${c[key]} > budget ${b[key]}`);
      }
    }
    expect(over, 'Use the kit and the tokens (src/ui/kit, src/ui/tokens.css) instead.').toEqual([]);
  });

  it('reports the totals', () => {
    const total = Object.values(now).reduce(
      (t, c) => ({ inline: t.inline + c.inline, colors: t.colors + c.colors, fontSize: t.fontSize + c.fontSize, arbitrary: t.arbitrary + c.arbitrary }),
      { inline: 0, colors: 0, fontSize: 0, arbitrary: 0 }
    );
    console.info(`style totals: ${total.inline} inline styles, ${total.colors} color literals, ${total.fontSize} raw font sizes, ${total.arbitrary} arbitrary values`);
    expect(total.inline).toBeGreaterThanOrEqual(0);
  });
});
