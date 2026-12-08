import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

for (const name of readdirSync(os.tmpdir())) {
  if (!/^rex-desk-run-/.test(name)) continue;
  const full = path.join(os.tmpdir(), name);
  try { if (Date.now() - statSync(full).mtimeMs > 15 * 60000) rmSync(full, { recursive: true, force: true }); } catch {}
}

for (const name of Object.keys(process.env)) if (/^REX_/i.test(name)) delete process.env[name];

const mine = mkdtempSync(path.join(os.tmpdir(), 'rex-desk-run-'));
for (const name of ['TMPDIR', 'TMP', 'TEMP']) process.env[name] = mine;
process.env.APPDATA = mine;
process.on('exit', () => { try { rmSync(mine, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch {} });

// The default theme's 3D scene draws every frame and a test browser has no graphics card, so test browsers ask for reduced motion unless a test picks motion.
try {
  const { chromium, webkit, firefox } = await import('playwright');
  const still = options => ({ reducedMotion: 'reduce', ...(options || {}) });
  const { takeTurns, takeTurn } = await import('../src/browser-turns.js');
  const onWait = text => process.stderr.write(`${text} (test file ${path.basename(process.argv[1] || '')})
`);
  for (const type of [chromium, webkit, firefox]) takeTurns(type, { onWait });
  let browserFile = false;
  try { browserFile = /^import .+ from 'playwright';?\s*$/m.test(readFileSync(process.argv[1], 'utf8')); } catch {}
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
} catch {}
