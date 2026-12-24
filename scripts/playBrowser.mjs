/**
 * The app on a dev server of its own and a browser that can draw Play's scenes. Shared by the look
 * test and Play's smoke test.
 */
import { execSync, spawn } from 'node:child_process';
import { chromium } from 'playwright';

/** The computer's own graphics card where the test browser can reach it: drawing in software is slow. */
const DRAWING = process.platform === 'win32'
  ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist']
  : ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

/**
 * Starts both, calls `run(browser, base)`, and always stops both. `at` hears which step is on, and
 * `onStop` is handed a way to stop the server for a script that gives up early.
 */
export async function withPlayBrowser({ port, at = () => {}, onStop = () => {} }, run) {
  const base = `http://localhost:${port}/`;
  const taken = await fetch(base).then(() => true, () => false);
  if (taken) throw new Error(`Something is already serving ${base}. Stop it first: it would be tested instead of this code.`);
  const server = spawn(`npx vite --port ${port} --strictPort`, { shell: true, stdio: 'ignore', env: { ...process.env, EVAL_FROZEN: String(port) } });
  const stop = () => {
    try {
      if (process.platform === 'win32') execSync(`taskkill /pid ${server.pid} /T /F`, { stdio: 'ignore' });
      else server.kill();
    } catch { /* already gone */ }
  };
  onStop(stop);
  at('starting the dev server');
  try {
    const end = Date.now() + 40_000;
    for (;;) {
      try { if ((await fetch(base)).ok) break; } catch { /* not up yet */ }
      if (Date.now() > end) throw new Error('dev server did not start');
      await new Promise((r) => setTimeout(r, 200));
    }
    const browser = await chromium.launch({ args: DRAWING });
    try {
      // The first import of three makes the dev server bundle it, which reloads the page once.
      at('warming up');
      const warm = await browser.newPage();
      await warm.goto(base);
      await warm.evaluate(() => Promise.all([import('/src/play/scene.ts'), import('/src/ai/sceneArt.ts'), import('/src/ui/PlayView.tsx')])).catch(() => undefined);
      await warm.waitForTimeout(800);
      await warm.close();
      await run(browser, base);
    } finally {
      await browser.close();
    }
  } finally {
    stop();
  }
}
