// Every test file gets its own temporary folder, removed when the file's run ends, so a full test run leaves nothing behind
// (it used to leave tens of thousands of folders in the temp directory and could fill the drive).
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Folders left by an earlier run (a file was still in use when it ended) are removed once they are old enough not to belong to a run in progress.
for (const name of readdirSync(os.tmpdir())) {
  if (!/^rex-desk-run-/.test(name)) continue;
  const full = path.join(os.tmpdir(), name);
  try { if (Date.now() - statSync(full).mtimeMs > 15 * 60000) rmSync(full, { recursive: true, force: true }); } catch { /* in use */ }
}

// An agent that runs the tests inside Rex Desk is handed the live app's settings (REX_DESK_VERSION, REX_DATA_DIR and the rest).
// With them every test desk took itself for the installed app and copied the whole checkout, worktrees and all, into its
// temporary folder: one run filled the drive and stopped the person's working agents. Tests set what they need themselves.
for (const name of Object.keys(process.env)) if (/^REX_/i.test(name)) delete process.env[name];

const mine = mkdtempSync(path.join(os.tmpdir(), 'rex-desk-run-'));
for (const name of ['TMPDIR', 'TMP', 'TEMP']) process.env[name] = mine;
// Settings can turn "Start at sign-in" on and off, and that is a file under APPDATA: tests must never touch the person's own.
process.env.APPDATA = mine;
process.on('exit', () => { try { rmSync(mine, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch { /* a file still in use: the next run's cleanup takes it */ } });

// A new desk opens on the Water Festival theme, whose 3D scene draws every frame. A test browser has no graphics card, so each
// open page kept the processor busy most of the time, and with several browser tests at once on CI pages stopped loading and
// clicks timed out. Test browsers ask for reduced motion (the scene then shows one still frame) unless a test picks motion itself.
try {
  const { chromium, webkit, firefox } = await import('playwright');
  const still = options => ({ reducedMotion: 'reduce', ...(options || {}) });
  // Test browsers take turns with every other test run and agent on this computer (one at a time by default), so several
  // clones running the tests at once no longer hold the processor at 100%. A test file waiting its turn says so.
  const { takeTurns, takeTurn } = await import('../src/browser-turns.js');
  const onWait = text => process.stderr.write(`${text} (test file ${path.basename(process.argv[1] || '')})
`);
  for (const type of [chromium, webkit, firefox]) takeTurns(type, { onWait });
  // A browser test file waits for its turn before its tests start and keeps it until it ends: a wait inside a test would
  // count toward that test's time limit, and one browser after another a late file waited longer than the limit.
  let browserFile = false;
  try { browserFile = /^import .+ from 'playwright';?\s*$/m.test(readFileSync(process.argv[1], 'utf8')); } catch { /* not a file */ }
  if (browserFile) await takeTurn(undefined, { onWait });
  for (const type of [chromium, webkit, firefox]) {
    const launch = type.launch.bind(type);
    type.launch = async (...args) => {
      const browser = await launch(...args), newContext = browser.newContext.bind(browser), newPage = browser.newPage.bind(browser);
      browser.newContext = options => newContext(still(options));
      browser.newPage = options => newPage(still(options));
      return browser;
    };
  }
} catch { /* tests without a browser */ }
