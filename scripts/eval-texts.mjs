/**
 * Texts eval: plays the chats in src/eval/textChats.ts through the app's real reply code, on the pairs
 * of models people use, and counts what gives a machine away: the same number of messages every time,
 * a question at the end, the same opener, knowing what nobody told them. A judge reads each chat too.
 *
 *   npm run eval:texts
 *   npm run eval:texts -- --pair glm --chat friend,hurt   # some of it
 *   npm run eval:texts -- --before ../old-copy            # also on an older copy of the app, side by side
 *   npm run eval:texts -- --before eval-results/x/results.json   # beside an earlier run
 *   npm run eval:texts -- --styles eval-results/x/results.json   # people type as that run said they do
 *   npm run eval:texts -- --no-judge
 *
 * The key is EVAL_API_KEY for OpenRouter, from the environment or .env.eval.local. Costs real money: it
 * says how much at the end. Writes results.json and chats.md, the chats to read by eye.
 */
import { execSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const ROUTER = 'https://openrouter.ai/api/v1';
const PAIRS = {
  kimi: { proseModel: 'moonshotai/kimi-k3.1-pro', utilityModel: 'anthropic/claude-haiku-5.5' },
  glm: { proseModel: 'z-ai/glm-5.3', utilityModel: 'deepseek/deepseek-v4.1-flash' }
};
const JUDGE = 'anthropic/claude-sonnet-5.5';

const args = process.argv.slice(2);
const option = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
const list = (name) => (option(name) ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const fail = (message) => { console.error(message); process.exit(2); };

const keyFile = join(HERE, '.env.eval.local');
const apiKey = process.env.EVAL_API_KEY
  ?? (existsSync(keyFile) ? readFileSync(keyFile, 'utf8').match(/^\s*EVAL_API_KEY\s*=\s*["']?(.*?)["']?\s*$/m)?.[1] : undefined);
if (!apiKey) fail('Set EVAL_API_KEY (or put it in .env.eval.local).');
const pairs = list('pair').length ? list('pair') : Object.keys(PAIRS);
for (const p of pairs) if (!PAIRS[p]) fail(`No pair "${p}". Known: ${Object.keys(PAIRS).join(', ')}`);
const saved = (file) => JSON.parse(readFileSync(resolve(file), 'utf8'));
const before = option('before');
const out = option('out') ?? join('eval-results', `texts-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`);

// ---------- playing them ----------

/** Plays the chats on one copy of the app: every pair at once, a page each. */
async function playOn(browser, root, port, label) {
  const old = resolve(root) !== resolve(HERE);
  if (old) for (const f of ['textChats.ts', 'textsInPage.ts']) copyFileSync(join(HERE, 'src/eval', f), join(root, 'src/eval', f));
  // An older copy knows only "1" for a server that must not reload while it is used.
  const server = spawn(`npx vite --port ${port} --strictPort`, { cwd: root, shell: true, stdio: 'ignore', env: { ...process.env, EVAL_FROZEN: old ? '1' : String(port) } });
  try {
    const base = `http://localhost:${port}/`;
    for (const end = Date.now() + 40_000; ;) {
      if (await fetch(base).then((r) => r.ok, () => false)) break;
      if (Date.now() > end) throw new Error(`no dev server for ${root}`);
      await new Promise((r) => setTimeout(r, 200));
    }
    const styles = option('styles') ? saved(option('styles')) : null;
    return Object.fromEntries(await Promise.all(pairs.map(async (pair) => {
      const page = await (await browser.newContext()).newPage();
      await page.goto(base);
      await page.waitForLoadState('networkidle');
      const known = Object.assign({}, ...(styles?.played?.[option('styles-of') ?? 'now']?.[pair]?.results ?? []).map((r) => r.styles));
      const ran = await page.evaluate(async ({ ids, cfg, styles: s }) => {
        const m = await import('/src/eval/textsInPage.ts');
        const unknown = ids.filter((id) => !m.textChatIds().includes(id));
        if (unknown.length) throw new Error(`No chat ${unknown.join(', ')}. Known: ${m.textChatIds().join(', ')}`);
        return m.runTexts(ids.length ? ids : m.textChatIds(), cfg, s);
      }, { ids: list('chat'), styles: known, cfg: { kind: 'openai', baseUrl: ROUTER, apiKey, ...PAIRS[pair], judgeModel: JUDGE, noJudge: args.includes('--no-judge') } });
      console.log(`${label}, ${pair}: ${ran.results.length} chats played`);
      return [pair, ran];
    })));
  } finally {
    try {
      if (process.platform === 'win32') execSync(`taskkill /pid ${server.pid} /T /F`, { stdio: 'ignore' });
      else server.kill();
    } catch { /* already gone */ }
  }
}

// ---------- reading them ----------

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const share = (n, of) => (of ? `${Math.round((100 * n) / of)}%` : '–');
const DIMS = ['person', 'natural', 'answers', 'knows'];

function numbers({ results }) {
  const m = results.map((r) => r.measures);
  const total = (k) => sum(m.map((x) => x[k]));
  const answers = total('answers');
  const counts = m.flatMap((x) => x.counts);
  const words = m.flatMap((x) => x.words).sort((a, b) => a - b);
  const inAnswer = results.flatMap((r) => r.turns.filter((t) => t.got.length).map((t) => t.got.map((g) => g.text).join(' ').split(/\s+/).filter(Boolean).length)).sort((a, b) => a - b);
  const tally = [1, 2, 3, 4, 5, 6].map((n) => counts.filter((c) => c === n).length);
  const judged = results.filter((r) => r.scores);
  return {
    'answers': answers,
    'messages in an answer: 1/2/3/4/5/6': tally.join('/'),
    'as many as the answer before': share(total('sameCount'), counts.length - results.filter((r) => r.measures.answers).length),
    'ends on a question': share(total('asks'), answers),
    'opens like an earlier one': share(total('sameOpener'), answers),
    'words in a message, middle one': words[Math.floor(words.length / 2)] ?? '–',
    'words in an answer: short/middle/long': [0.1, 0.5, 0.9].map((q) => inAnswer[Math.floor(inAnswer.length * q)] ?? '–').join('/'),
    'one-word messages': share(total('oneWord'), words.length),
    'same emoji as the answer before': total('sameEmoji'),
    'put off or left on read': total('silent'),
    'reactions': total('reacted'),
    'voice/taken back/quoted/typo put right': [0, 1, 2, 3].map((i) => sum(m.map((x) => x.extras?.[i] ?? 0))).join('/'),
    'said what they cannot know': sum(m.map((x) => x.leaks.length)),
    'missed what was asked': sum(m.map((x) => x.missing.length)),
    'failed': results.filter((r) => r.error || r.turns.some((t) => t.error)).length,
    ...Object.fromEntries(DIMS.map((d) => [`judge: ${d}`, judged.length ? (sum(judged.map((r) => r.scores[d])) / judged.length).toFixed(1) : '–']))
  };
}

const chatText = (r) => (r.error ? `(failed: ${r.error})` : r.turns.flatMap((t) => [
  ...t.sent.map((s) => `                    > ${s}`),
  ...(t.reaction ? [`(${t.reaction})`] : []),
  ...t.got.map((g) => (r.id === 'group' ? `${g.who}: ${g.text}` : g.text)),
  ...(t.quiet ? [`(${t.quiet})`] : []),
  ...(t.error ? [`(failed: ${t.error})`] : [])
]).join('\n'));

function report(played, cost) {
  const labels = Object.keys(played);
  const columns = pairs.flatMap((p) => labels.filter((l) => played[l][p]).map((l) => ({ head: `${p}, ${l}`, n: numbers(played[l][p]) })));
  const lines = [
    `# Texts, ${new Date().toISOString().slice(0, 16)}`, '', cost, '',
    `| | ${columns.map((c) => c.head).join(' | ')} |`, `|---|${columns.map(() => '---').join('|')}|`,
    ...Object.keys(columns[0].n).map((k) => `| ${k} | ${columns.map((c) => c.n[k]).join(' | ')} |`), ''
  ];
  for (const p of pairs) {
    for (const { id, title } of played[labels[0]][p].results) {
      lines.push(`## ${title} (${p})`, '');
      for (const l of labels) {
        const r = played[l][p]?.results.find((x) => x.id === id);
        if (!r) continue;
        lines.push(`**${l}** ${r.scores ? DIMS.map((d) => `${d} ${r.scores[d]}`).join(' · ') : ''}`);
        for (const [who, style] of Object.entries(r.styles)) lines.push(`- types (${who}): ${style || '(nothing written)'}`);
        for (const x of r.measures.leaks) lines.push(`- **cannot know:** ${x}`);
        for (const x of r.measures.missing) lines.push(`- **missed:** ${x}`);
        if (r.worst && r.worst !== 'none') lines.push(`- worst: ${r.worst}`);
        lines.push('', '```', chatText(r), '```', '');
      }
    }
  }
  return { table: lines.slice(0, lines.indexOf('', 5) + 1).join('\n'), all: lines.join('\n') };
}

/** What it came to, by the prices of today. */
async function costOf(usages) {
  const { data } = await fetch(`${ROUTER}/models`).then((r) => r.json());
  const by = {};
  for (const usage of usages) {
    for (const [model, u] of Object.entries(usage)) {
      const price = data.find((d) => d.id === model)?.pricing;
      if (price) by[model] = (by[model] ?? 0) + u.input * Number(price.prompt) + u.output * Number(price.completion);
    }
  }
  return `Cost: $${sum(Object.values(by)).toFixed(2)} (${Object.entries(by).map(([m, c]) => `${m.split('/')[1]} $${c.toFixed(2)}`).join(', ')})`;
}

const browser = await chromium.launch();
try {
  const old = before && !before.endsWith('.json') ? playOn(browser, before, 5188, 'before') : null;
  const [now, then] = await Promise.all([playOn(browser, HERE, 5189, 'now'), old]);
  const played = { ...(then ? { before: then } : before ? { before: saved(before).played.now } : {}), now };
  const cost = await costOf([...Object.values(now), ...Object.values(then ?? {})].map((r) => r.usage)).catch(() => 'Cost: could not read the prices.');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'results.json'), JSON.stringify({ played }, null, 1));
  const { table, all } = report(played, cost);
  writeFileSync(join(out, 'chats.md'), all);
  console.log(`\n${table}\nThe chats: ${join(out, 'chats.md')}`);
} finally {
  await browser.close();
}
