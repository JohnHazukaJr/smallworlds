/**
 * NPC eval: replays fixed scenes (src/eval/scenarios.ts) through the real
 * writeTurn in a browser, then grades each reply with rule checks and an LLM
 * judge. Use it before and after a prompt or engine change to see whether NPCs
 * got better or worse, instead of finding out by playing.
 *
 *   EVAL_API_KEY=... EVAL_MODEL=z-ai/glm-5.2 npm run eval
 *
 * With --world (npm run eval:world) it runs the world eval instead: world builds from fixed
 * seeds and "Suggest a change" requests on a fixed world (src/eval/worldScenarios.ts).
 *
 * Settings (environment, or KEY=value lines in .env.eval.local):
 *   EVAL_API_KEY        required. Sent only to the provider below.
 *   EVAL_MODEL          required. The prose model under test.
 *   EVAL_PROVIDER       openrouter (default) | anthropic | openai | custom
 *   EVAL_BASE_URL       override the provider URL (required for custom)
 *   EVAL_KIND           openai | anthropic | gemini, for custom (default openai)
 *   EVAL_UTILITY_MODEL  director/utility model (default: EVAL_MODEL)
 *   EVAL_JUDGE_MODEL    judge model (default: EVAL_UTILITY_MODEL). Keep it fixed across runs.
 *   EVAL_RUNS           times to run each scene (default 1; 3 smooths out luck)
 *   EVAL_ONLY           comma list of scenario ids
 *   EVAL_NO_JUDGE=1     rule checks only (cheaper)
 *   EVAL_CONCURRENCY    scenes in flight at once (default 8). The longest scene sets the wall time.
 *   EVAL_OUT            output folder (default eval-results/<timestamp>)
 *   EVAL_BASELINE       a previous results.json to compare against
 *   EVAL_STRICT=1       exit 1 when any rule check fails or a scene errors
 *   EVAL_SCENE_TIMEOUT_MIN  give up on one scene after this many minutes (default 15)
 *   EVAL_PORT           port for the dev server (default 5198), so runs can go side by side
 *
 * Writes results.json (everything, minus the key) and report.md.
 */

import { spawn, execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

// ---------- config ----------

if (existsSync('.env.eval.local')) {
  for (const line of readFileSync('.env.eval.local', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const env = process.env;

const PROVIDERS = {
  openrouter: { kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1' },
  anthropic: { kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' },
  openai: { kind: 'openai', baseUrl: 'https://api.openai.com/v1' },
  custom: { kind: env.EVAL_KIND || 'openai', baseUrl: '' }
};
const providerName = (env.EVAL_PROVIDER || 'openrouter').toLowerCase();
const preset = PROVIDERS[providerName];
if (!preset) fail(`Unknown EVAL_PROVIDER "${providerName}". Use: ${Object.keys(PROVIDERS).join(', ')}`);
const baseUrl = env.EVAL_BASE_URL || preset.baseUrl;
if (!baseUrl) fail('EVAL_BASE_URL is required for a custom provider.');
if (!env.EVAL_API_KEY) fail('Set EVAL_API_KEY (or put it in .env.eval.local).');
if (!env.EVAL_MODEL) fail('Set EVAL_MODEL to the prose model under test.');

const utilityModel = env.EVAL_UTILITY_MODEL || env.EVAL_MODEL;
const cfg = {
  kind: env.EVAL_KIND || preset.kind,
  baseUrl,
  apiKey: env.EVAL_API_KEY,
  proseModel: env.EVAL_MODEL,
  utilityModel,
  judgeModel: env.EVAL_JUDGE_MODEL || utilityModel,
  noJudge: env.EVAL_NO_JUDGE === '1'
};
const WORLD = process.argv.includes('--world');
/** The page module that runs one scenario, and what the report calls the suite. */
const SUITE = WORLD
  ? { module: '/src/eval/runWorldInPage.ts', run: 'runWorldScenario', title: 'World eval', unit: 'scenario' }
  : { module: '/src/eval/runInPage.ts', run: 'runScenario', title: 'NPC eval', unit: 'scene' };
const RUNS = Math.max(1, Number(env.EVAL_RUNS || 1));
const CONCURRENCY = Math.max(1, Number(env.EVAL_CONCURRENCY || 8));
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const OUT = env.EVAL_OUT || join('eval-results', `${process.argv.includes('--world') ? 'world-' : ''}${stamp}`);

function fail(message) {
  console.error(message);
  process.exit(2);
}

// ---------- server ----------

const PORT = Number(env.EVAL_PORT || 5198);
/** Per scene. A multi-turn scene on a slow model takes a few minutes; an hour means something hung. */
const SCENE_TIMEOUT_MS = Math.max(60_000, Number(env.EVAL_SCENE_TIMEOUT_MIN || 15) * 60_000);
const BASE = `http://localhost:${PORT}/`;

async function waitForServer(url, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if ((await fetch(url)).ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`dev server did not start at ${url}`);
}

// ---------- run ----------

/** The page died or never loaded: the harness failed, not the model. Worth one more try. */
const HARNESS_FAILURE = /Execution context was destroyed|waitForLoadState: Timeout|net::ERR_|Target (page, context or browser )?closed/i;

async function runOne(browser, id, run) {
  const first = await runOnce(browser, id, run);
  if (!first.error || !HARNESS_FAILURE.test(first.error)) return first;
  const second = await runOnce(browser, id, run);
  return second.error ? { ...second, error: `${second.error} (also on retry; first: ${first.error})` } : second;
}

async function runOnce(browser, id, run) {
  // A fresh context per scene: empty IndexedDB, empty localStorage.
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto(BASE);
    // The first page of a run can wait on dependency pre-bundling; give it room.
    await page.waitForLoadState('networkidle', { timeout: 90_000 });
    // One stuck scene must not hold the whole run: it is recorded as an error and the next begins.
    let timer;
    const cap = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`scene timed out after ${SCENE_TIMEOUT_MS / 60_000} min`)), SCENE_TIMEOUT_MS);
    });
    const result = await Promise.race([
      page.evaluate(async ({ id, cfg, suite }) => {
        const mod = await import(suite.module);
        return mod[suite.run](id, cfg);
      }, { id, cfg, suite: SUITE }),
      cap
    ]).finally(() => clearTimeout(timer));
    return { ...result, run, pageErrors: errors.slice(0, 3) };
  } catch (e) {
    return { scenarioId: id, run, error: String(e?.message ?? e).split('\n')[0], pieces: [], checks: [], notices: [], pageErrors: errors.slice(0, 3) };
  } finally {
    await context.close();
  }
}

async function pool(jobs, n, task) {
  const out = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => {
    while (next < jobs.length) {
      const i = next++;
      out[i] = await task(jobs[i], i);
    }
  }));
  return out;
}

// ---------- report ----------

/**
 * Background utility passes (live memory, summaries) that failed to parse, counted from the
 * page console the dev server forwards. They never fail a scene, so without this they go unseen.
 */
function utilityFailures(log) {
  const out = {};
  for (const m of log.matchAll(/\[parse\] ([a-z][a-z -]*?) (?:The model|$)/gim)) {
    const key = m[1].trim();
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

/** Input tokens per job across the run, and how much of it the provider served from cache. */
function usageLine(results) {
  const by = {};
  for (const r of results) {
    for (const [job, u] of Object.entries(r.usage ?? {})) {
      const row = by[job] ?? (by[job] = { calls: 0, input: 0, output: 0, cachedInput: 0 });
      row.calls += u.calls; row.input += u.input; row.output += u.output; row.cachedInput += u.cachedInput;
    }
  }
  const entries = Object.entries(by);
  if (!entries.length) return 'Tokens: not reported by this provider';
  return 'Tokens: ' + entries.map(([job, u]) =>
    `${job} ${u.calls} calls, ${Math.round(u.input / 1000)}k in (${u.input ? Math.round((u.cachedInput / u.input) * 100) : 0}% cached), ${Math.round(u.output / 1000)}k out`
  ).join(' · ');
}

function utilityLine(failures) {
  const entries = Object.entries(failures ?? {});
  if (!entries.length) return 'Utility passes: no parse failures';
  return `**Utility parse failures:** ${entries.map(([k, n]) => `${k} ×${n}`).join(', ')} — story memory is not updating on this utility model`;
}

const NPC_DIMS = ['voice', 'character', 'address', 'walls', 'agency', 'craft', 'life', 'arc', 'manner', 'narration'];
let DIMS = NPC_DIMS;
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const pct = (x) => (Number.isFinite(x) ? Math.round(x * 100) : '–');
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const fmt = (x) => (Number.isFinite(x) ? x.toFixed(1) : '–');
const delta = (now, then) => {
  if (!Number.isFinite(now) || !Number.isFinite(then)) return '';
  const d = now - then;
  if (Math.abs(d) < 0.05) return ' (=)';
  return ` (${d > 0 ? '+' : ''}${d.toFixed(1)})`;
};

function summarize(results) {
  const by = new Map();
  for (const r of results) {
    if (!by.has(r.scenarioId)) by.set(r.scenarioId, []);
    by.get(r.scenarioId).push(r);
  }
  const rows = [];
  for (const [id, rs] of by) {
    const checks = rs.flatMap((r) => r.checks);
    const verdicts = rs.map((r) => r.verdict).filter(Boolean);
    const dims = Object.fromEntries(DIMS.map((d) => [d, mean(verdicts.map((v) => v.scores[d]).filter((x) => x > 0))]));
    rows.push({
      id,
      runs: rs.length,
      errors: rs.filter((r) => r.error).length,
      fails: checks.filter((c) => c.status === 'fail').length,
      warns: checks.filter((c) => c.status === 'warn').length,
      dims,
      overall: mean(DIMS.map((d) => dims[d]).filter(Number.isFinite)),
      narr: mean(rs.map((r) => r.measures?.narrationShare).filter(Number.isFinite)),
      asks: mean(rs.map((r) => r.measures?.questions).filter(Number.isFinite)),
      pressed: mean(rs.map((r) => r.pressed).filter(Number.isFinite)),
      doubted: mean(rs.map((r) => r.doubted).filter(Number.isFinite)),
      drift: mean(rs.map((r) => r.drift).filter(Number.isFinite)),
      askRate: mean(rs.map((r) => r.asks?.askRate).filter(Number.isFinite)),
      reAsks: mean(rs.map((r) => r.asks?.reAsks).filter(Number.isFinite)),
      echoAsks: mean(rs.map((r) => r.asks?.echoAsks).filter(Number.isFinite)),
      meta: mean(rs.map((r) => r.leaks?.meta).filter(Number.isFinite)),
      lore: mean(rs.map((r) => r.leaks?.lore).filter(Number.isFinite)),
      ms: mean(rs.filter((r) => r.ms).map((r) => r.ms))
    });
  }
  return rows;
}

function report(meta, results, baseline) {
  const rows = summarize(results);
  const base = baseline ? new Map(summarize(baseline.results).map((r) => [r.id, r])) : new Map();
  const allChecks = results.flatMap((r) => r.checks);
  const overall = mean(rows.map((r) => r.overall).filter(Number.isFinite));
  const baseOverall = baseline ? mean([...base.values()].map((r) => r.overall).filter(Number.isFinite)) : NaN;

  const lines = [
    `# ${SUITE.title} — ${meta.date}`,
    '',
    `Prose \`${meta.proseModel}\` · utility \`${meta.utilityModel}\` · judge \`${meta.judgeModel}\` · ${meta.runs} run(s) each · commit \`${meta.commit}\`${meta.dirty ? ' (uncommitted changes)' : ''}`,
    baseline ? `Compared with ${baseline.meta.date} (commit \`${baseline.meta.commit}\`, prose \`${baseline.meta.proseModel}\`).` : '',
    '',
    `Replies that end by putting the player on the spot: **${Math.round(mean(rows.map((r) => r.pressed).filter(Number.isFinite)) * 100)}%** · replies where someone doubts the player: **${Math.round(mean(rows.map((r) => r.doubted).filter(Number.isFinite)) * 100)}%** (scene averages)`,
    `NPC lines that ask something: **${pct(mean(rows.map((r) => r.askRate).filter(Number.isFinite)))}%** · questions asked again after the player had their say: **${sum(rows.map((r) => r.reAsks).filter(Number.isFinite)).toFixed(1)}** · questions that say the player's words back: **${sum(rows.map((r) => r.echoAsks).filter(Number.isFinite)).toFixed(1)}** (every reply in every scene)`,
    `Story text carrying planning words: **${sum(rows.map((r) => r.meta).filter(Number.isFinite)).toFixed(1)}** · story text reciting the world bible: **${sum(rows.map((r) => r.lore).filter(Number.isFinite)).toFixed(1)}** (pieces, every reply in every scene)`,
    '',
    `**Judge mean ${fmt(overall)}/5${delta(overall, baseOverall)}** · rule checks: ${allChecks.filter((c) => c.status === 'fail').length} failed, ${allChecks.filter((c) => c.status === 'warn').length} warned, ${allChecks.filter((c) => c.status === 'pass').length} passed · ${results.filter((r) => r.error).length} errored`,
    utilityLine(meta.utilityFailures),
    usageLine(results),
    '',
    `| Scene | Fail | Warn | ${DIMS.join(' | ')} | Mean | Narr% | Asks | Ask% | ReAsk | EchoAsk | Press% | Doubt% | Drift | Meta | Lore |`,
    `|---|---|---|${DIMS.map(() => '---').join('|')}|---|---|---|---|---|---|---|---|---|---|---|`,
    ...rows.map((r) => {
      const b = base.get(r.id);
      const cells = DIMS.map((d) => `${fmt(r.dims[d])}${b ? delta(r.dims[d], b.dims[d]) : ''}`);
      const err = r.errors ? ` ⚠ ${r.errors} error` : '';
      const narr = Number.isFinite(r.narr) ? `${Math.round(r.narr * 100)}${b && Number.isFinite(b.narr) ? ` (${Math.round(b.narr * 100)})` : ''}` : '–';
      const asks = Number.isFinite(r.asks) ? `${r.asks.toFixed(1)}${b && Number.isFinite(b.asks) ? ` (${b.asks.toFixed(1)})` : ''}` : '–';
      const pressed = Number.isFinite(r.pressed) ? `${Math.round(r.pressed * 100)}${b && Number.isFinite(b.pressed) ? ` (${Math.round(b.pressed * 100)})` : ''}` : '–';
      const doubted = Number.isFinite(r.doubted) ? `${Math.round(r.doubted * 100)}${b && Number.isFinite(b.doubted) ? ` (${Math.round(b.doubted * 100)})` : ''}` : '–';
      const askRate = Number.isFinite(r.askRate) ? `${pct(r.askRate)}${b && Number.isFinite(b.askRate) ? ` (${pct(b.askRate)})` : ''}` : '–';
      const reAsks = Number.isFinite(r.reAsks) ? `${r.reAsks.toFixed(1)}${b && Number.isFinite(b.reAsks) ? ` (${b.reAsks.toFixed(1)})` : ''}` : '–';
      const echoAsks = Number.isFinite(r.echoAsks) ? `${r.echoAsks.toFixed(1)}${b && Number.isFinite(b.echoAsks) ? ` (${b.echoAsks.toFixed(1)})` : ''}` : '–';
      const count = (k) => Number.isFinite(r[k]) ? `${r[k].toFixed(1)}${b && Number.isFinite(b[k]) ? ` (${b[k].toFixed(1)})` : ''}` : '–';
      const drift = Number.isFinite(r.drift) ? `${r.drift.toFixed(1)}${b && Number.isFinite(b.drift) ? ` (${b.drift.toFixed(1)})` : ''}` : '–';
      return `| ${r.id}${err} | ${r.fails} | ${r.warns} | ${cells.join(' | ')} | **${fmt(r.overall)}**${b ? delta(r.overall, b.overall) : ''} | ${narr} | ${asks} | ${askRate} | ${reAsks} | ${echoAsks} | ${pressed} | ${doubted} | ${drift} | ${count('meta')} | ${count('lore')} |`;
    }),
    ''
  ];

  const flagged = results.filter((r) => r.error || r.judgeError || r.checks.some((c) => c.status !== 'pass') || (r.verdict && DIMS.some((d) => r.verdict.scores[d] > 0 && r.verdict.scores[d] <= 2)));
  if (flagged.length) {
    lines.push('## Needs a look', '');
    for (const r of flagged) {
      lines.push(`### ${r.scenarioId} · run ${r.run}`);
      if (r.error) lines.push(`- **error:** ${r.error}`);
      if (r.judgeError) lines.push(`- **judge error:** ${r.judgeError}`);
      for (const c of r.checks.filter((c) => c.status !== 'pass')) lines.push(`- **${c.status}** \`${c.id}\`: ${c.detail}`);
      if (r.verdict) {
        const low = DIMS.filter((d) => r.verdict.scores[d] > 0 && r.verdict.scores[d] <= 2);
        for (const d of low) lines.push(`- judge **${d} ${r.verdict.scores[d]}**: ${r.verdict.notes[d] ?? ''}`);
        if (r.verdict.worst && r.verdict.worst !== 'none') lines.push(`- worst: ${r.verdict.worst}`);
      }
      if (r.notices?.length) lines.push(`- engine notices: ${r.notices.join(' / ')}`);
      if (r.earlier?.length) {
        lines.push('', `Earlier turns (${r.earlier.length}):`, '```');
        for (const e of r.earlier) {
          lines.push(`> ${e.input}`);
          for (const p of e.pieces) lines.push(`[${p.role === 'character' ? (p.name ?? p.who ?? '?') : 'Narrator'}] ${p.text.trim()}`);
        }
        lines.push('```', 'Graded reply:');
      }
      if (r.artifact) lines.push('', '<details><summary>What was built or proposed</summary>', '', '```', r.artifact, '```', '', '</details>');
      if (r.pieces?.length) {
        lines.push('', '```');
        for (const p of r.pieces) lines.push(`[${p.role === 'character' ? (p.name ?? p.who ?? '?') : 'Narrator'}] ${p.text.trim()}`);
        lines.push('```');
      }
      lines.push('');
    }
  }
  // Every reply, to read by eye: scores say less than the text does.
  lines.push('', '## All replies', '');
  for (const r of results) {
    lines.push(`### ${r.scenarioId} · run ${r.run}`);
    if (r.measures) lines.push(`- narration ${Math.round(r.measures.narrationShare * 100)}% · ${r.measures.questions} question(s) to the player · ${r.measures.words} words`);
    if (r.sceneAfter) lines.push(`- after: ${r.sceneAfter.place || '(no place)'}; present: ${r.sceneAfter.present.join(', ') || 'nobody'}`);
    if (r.sceneAfter?.outline?.length) lines.push(`- outline: ${r.sceneAfter.outline.join(' | ')}`);
    if (r.sceneAfter?.directions?.length) lines.push(`- directions in force: ${r.sceneAfter.directions.join(' | ')}`);
    if (r.plan) lines.push(`- plan: ${String(r.plan).slice(0, 400)}`);
    if (r.verdict) lines.push(`- judge: ${DIMS.map((d) => `${d} ${r.verdict.scores[d]}`).join(' · ')}`);
    if (r.trace?.length) {
      lines.push('', `<details><summary>What the memory pass filed, turn by turn (${r.drift ?? 0} suspicious)</summary>`, '', '```');
      r.trace.forEach((t, i) => {
        lines.push(`${i + 1}. > ${t.input}`);
        for (const p of t.people) {
          lines.push(`   ${p.key}: feels "${p.emotion}" · wants "${p.goal}"${p.bond != null ? ` · bond ${p.bond}` : ''}`);
          for (const m of p.newMemories) lines.push(`     + remembers: ${m}`);
        }
        for (const th of t.newThreads) lines.push(`   + thread: ${th}`);
        for (const f of t.newFacts) lines.push(`   + fact: ${f}`);
        for (const x of t.suspicious) lines.push(`   ! ${x}`);
      });
      lines.push('```', '', '</details>');
    }
    // Multi-turn scenes the flag list skipped: show the earlier turns too, to read the drift.
    if (r.earlier?.length && !flagged.includes(r)) {
      lines.push('', `Earlier turns (${r.earlier.length}):`, '```');
      for (const e of r.earlier) {
        lines.push(`> ${e.input}`);
        for (const p of e.pieces) lines.push(`[${p.role === 'character' ? (p.name ?? p.who ?? '?') : 'Narrator'}] ${p.text.trim()}`);
      }
      lines.push('```');
    }
    if (r.pieces?.length) {
      lines.push('', '```');
      for (const p of r.pieces) lines.push(`[${p.role === 'character' ? (p.name ?? p.who ?? '?') : 'Narrator'}] ${p.text.trim()}`);
      lines.push('```');
    }
    lines.push('');
  }
  return lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');
}

// ---------- main ----------

function git(cmd) {
  try { return execSync(`git ${cmd}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; }
}

// Frozen: no file watching or hot reload, so editing code during a run cannot kill the run.
const server = spawn(`npx vite --port ${PORT} --strictPort`, {
  shell: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, EVAL_FROZEN: String(PORT) }
});
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });
server.on('exit', (code, signal) => { serverLog += `
[eval] dev server exited (code ${code}, signal ${signal}) at ${new Date().toISOString()}
`; });

let browser;
let exitCode = 0;
try {
  await waitForServer(BASE);
  browser = await chromium.launch();

  const probe = await browser.newPage();
  await probe.goto(BASE);
  const probed = await probe.evaluate(async (path) => {
    const mod = await import(path);
    return { ids: mod.scenarioIds(), dims: mod.dimensions ? mod.dimensions() : null };
  }, SUITE.module);
  const all = probed.ids;
  if (probed.dims) DIMS = probed.dims;
  await probe.close();
  const only = (env.EVAL_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);
  const unknown = only.filter((id) => !all.includes(id));
  if (unknown.length) throw new Error(`Unknown scenario(s): ${unknown.join(', ')}. Known: ${all.join(', ')}`);
  const ids = only.length ? only : all;

  const jobs = ids.flatMap((id) => Array.from({ length: RUNS }, (_, run) => ({ id, run: run + 1 })));
  console.log(`Running ${jobs.length} ${SUITE.unit}(s) on ${cfg.proseModel} (judge: ${cfg.noJudge ? 'off' : cfg.judgeModel})…`);
  let done = 0;
  const results = await pool(jobs, CONCURRENCY, async (job) => {
    const r = await runOne(browser, job.id, job.run);
    done += 1;
    const fails = r.checks.filter((c) => c.status === 'fail').length;
    const score = r.verdict ? mean(DIMS.map((d) => r.verdict.scores[d]).filter((x) => x > 0)) : NaN;
    console.log(`  [${done}/${jobs.length}] ${job.id}#${job.run}  ${r.error ? `ERROR ${r.error}` : `${fails ? `${fails} fail` : 'rules ok'}${Number.isFinite(score) ? ` · judge ${score.toFixed(1)}` : ''}`}`);
    return r;
  });

  const meta = {
    date: new Date().toISOString(),
    commit: git('rev-parse --short HEAD'),
    dirty: !!git('status --porcelain'),
    provider: providerName,
    proseModel: cfg.proseModel,
    utilityModel: cfg.utilityModel,
    judgeModel: cfg.noJudge ? null : cfg.judgeModel,
    runs: RUNS,
    utilityFailures: utilityFailures(serverLog)
  };
  const baseline = env.EVAL_BASELINE ? JSON.parse(readFileSync(env.EVAL_BASELINE, 'utf8')) : null;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'results.json'), JSON.stringify({ meta, results }, null, 2));
  const md = report(meta, results, baseline);
  writeFileSync(join(OUT, 'report.md'), md);
  console.log(`\n${md.split('\n## Needs a look')[0]}\nFull report: ${join(OUT, 'report.md')}`);
  if (env.EVAL_STRICT === '1' && results.some((r) => r.error || r.checks.some((c) => c.status === 'fail'))) exitCode = 1;
} catch (e) {
  console.error(String(e?.message ?? e));
  if (serverLog) console.error(serverLog.slice(-2000));
  exitCode = 2;
} finally {
  await browser?.close();
  try { mkdirSync(OUT, { recursive: true }); writeFileSync(join(OUT, 'server.log'), serverLog); } catch { /* best effort */ }
  // Synchronous, so the server is gone before this process exits.
  if (process.platform === 'win32') { try { execSync(`taskkill /pid ${server.pid} /T /F`, { stdio: 'ignore' }); } catch { /* already gone */ } }
  else server.kill('SIGTERM');
}
process.exit(exitCode);
