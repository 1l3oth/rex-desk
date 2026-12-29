// Every test file gets its own temp folder, removed when the run ends, so a full run leaves nothing behind.
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Folders left by an earlier run are removed once old enough not to belong to a run in progress. Only a run that starts fresh does this:
// inside a run, a test file's neighbours are its own run's folders, and one waiting its turn for the test browser for over 15 minutes is still in use.
const insideRun = /^rex-desk-run-/.test(path.basename(os.tmpdir()));
for (const name of insideRun ? [] : readdirSync(os.tmpdir())) {
  if (!/^rex-desk-run-/.test(name)) continue;
  const full = path.join(os.tmpdir(), name);
  try { if (Date.now() - statSync(full).mtimeMs > 15 * 60000) rmSync(full, { recursive: true, force: true }); } catch { /* in use */ }
}

// Tests must not inherit the live app's settings (REX_DESK_VERSION, REX_DATA_DIR and the rest): a desk took itself for the installed app and copied the whole checkout into temp.
for (const name of Object.keys(process.env)) if (/^REX_/i.test(name)) delete process.env[name];

const mine = mkdtempSync(path.join(os.tmpdir(), 'rex-desk-run-'));
for (const name of ['TMPDIR', 'TMP', 'TEMP']) process.env[name] = mine;
// 'Start at sign-in' is a file under APPDATA: tests must never touch the person's own.
process.env.APPDATA = mine;
// A desk without a memory folder of its own keeps its notes in the person's .rexdesk: a test desk wrote its copy over the real one.
process.env.REX_DESK_MEMORY = path.join(mine, 'memory');
// Heavy-job turns are shared by every Rex Desk on this computer: a test file keeps its own, so tests never wait on (or hold up) a real job.
process.env.REXDESK_JOB_SLOTS_DIR = path.join(mine, 'job-slots');
process.on('exit', () => { try { rmSync(mine, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch { /* a file still in use: the next run's cleanup takes it */ } });

// The default theme's 3D scene draws every frame and a test browser has no graphics card, so test browsers ask for reduced motion unless a test picks motion.
// The locale and timezone are pinned to en-US/UTC (what CI uses) so a test browser does not inherit the computer's own language or clock:
// on a Korean or Khmer Windows the app would otherwise start in that language and English assertions would fail only on that machine.
// A test that needs another language or clock still sets it (its own context options, or ?lang=), since those override what is below.
try {
  const { chromium, webkit, firefox } = await import('playwright');
  const still = options => ({ reducedMotion: 'reduce', locale: 'en-US', timezoneId: 'UTC', ...(options || {}) });
  // Test browsers take turns with other test runs and agents on this computer, so several clones do not hold the processor at 100%.
  const { takeTurns, takeTurn } = await import('../src/browser-turns.js');
  const onWait = text => process.stderr.write(`${text} (test file ${path.basename(process.argv[1] || '')})
`);
  for (const type of [chromium, webkit, firefox]) takeTurns(type, { onWait });
  // A browser test file waits for its turn before its tests start: a wait inside a test would count toward that test's time limit.
  let browserFile = false;
  try { browserFile = /^import .+ from '(?:playwright|\.\/test-browser\.js|\.\/tasks-page\.js|\.\/signin-bench\.js)';?\s*$/m.test(readFileSync(process.argv[1], 'utf8')); } catch { /* not a file */ }
  if (browserFile) await takeTurn(undefined, { onWait });
  const { slowBrowser } = process.env.REXDESK_SLOW_PAGE ? await import('./slow-page.js') : {};
  for (const type of [chromium, webkit, firefox]) {
    const launch = type.launch.bind(type);
    type.launch = async (...args) => {
      const browser = await launch(...args), newContext = browser.newContext.bind(browser), newPage = browser.newPage.bind(browser);
      browser.newContext = options => newContext(still(options));
      browser.newPage = options => newPage(still(options));
      return slowBrowser ? slowBrowser(browser) : browser;
    };
  }
} catch { /* tests without a browser */ }
