/**
 * Rewrites style-budget.json with today's counts. Run after a file improves, then review the
 * diff: it should only shrink.  npm run style:budget
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { countStyle, isBudgeted } from './styleCount.mjs';

const root = process.cwd();
function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const out = {};
for (const file of walk(join(root, 'src'))) {
  const rel = relative(root, file).split(sep).join('/');
  if (!isBudgeted(rel)) continue;
  const c = countStyle(rel, readFileSync(file, 'utf8'));
  if (c.inline || c.colors || c.fontSize || c.arbitrary) out[rel] = c;
}
const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(join(root, 'style-budget.json'), `${JSON.stringify(sorted, null, 2)}\n`);
const total = Object.values(sorted).reduce((t, c) => ({
  inline: t.inline + c.inline, colors: t.colors + c.colors, fontSize: t.fontSize + c.fontSize, arbitrary: t.arbitrary + c.arbitrary
}), { inline: 0, colors: 0, fontSize: 0, arbitrary: 0 });
console.log(`style-budget.json: ${Object.keys(sorted).length} files,`, total);
