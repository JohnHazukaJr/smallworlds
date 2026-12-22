/**
 * A short clip from JPEG frames (data URLs), with the ffmpeg that Playwright installs for its own
 * recordings. For stand-in walking clips in the look test and the smoke test. Returns WebM bytes,
 * or null when that ffmpeg is not there.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

function findFfmpeg() {
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'ms-playwright'),
    join(homedir(), 'Library', 'Caches', 'ms-playwright'),
    join(homedir(), '.cache', 'ms-playwright')
  ].filter((r) => r && existsSync(r));
  for (const root of roots) {
    for (const dir of readdirSync(root).filter((d) => d.startsWith('ffmpeg')).sort().reverse()) {
      const file = readdirSync(join(root, dir)).find((f) => /^ffmpeg/.test(f));
      if (file) return join(root, dir, file);
    }
  }
  return null;
}

export async function clipFromFrames(frames, fps = 24) {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) return null;
  const dir = mkdtempSync(join(tmpdir(), 'sw-clip-'));
  const out = join(dir, 'clip.webm');
  try {
    await new Promise((resolve, reject) => {
      const run = spawn(ffmpeg, [
        '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-r', String(fps), '-i', 'pipe:0',
        '-y', '-an', '-r', String(fps), '-c:v', 'vp8', '-qmin', '0', '-qmax', '30', '-b:v', '3M', '-threads', '2', out
      ]);
      let said = '';
      run.stderr.on('data', (d) => { said += d; });
      run.on('error', reject);
      run.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}: ${said.slice(0, 300)}`))));
      for (const f of frames) run.stdin.write(Buffer.from(f.slice(f.indexOf(',') + 1), 'base64'));
      run.stdin.end();
    });
    return readFileSync(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
