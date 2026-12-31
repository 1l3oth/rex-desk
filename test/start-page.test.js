import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

// The start page of the desktop program, with the program pretended: what it is asked, and what it answers.
async function start(t, note = '', answers = {}) {
  const html = readFileSync(new URL('../desktop/loading/index.html', import.meta.url), 'utf8'), browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } }), asked = [], elsewhere = [];
  page.setDefaultTimeout(60_000);
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'start.test' && url.pathname === '/index.html') return route.fulfill({ contentType: 'text/html', body: html });
    elsewhere.push(url.href); return route.fulfill({ status: 404, body: '' });
  });
  await page.exposeFunction('program', (name, given) => { asked.push(given ? [name, given] : [name]); const answer = answers[name]; return typeof answer === 'function' ? answer(given) : answer ?? ''; });
  await page.addInitScript(() => { window.__REX_PORT = 4999; window.__TAURI_INTERNALS__ = { invoke: async (name, given) => { const answer = await window.program(name, given); if (answer?.error) throw answer.error; return answer; } }; });
  await page.goto(`http://start.test/index.html${note}`);
  const times = name => asked.filter(([item]) => item === name).length;
  // The page looks every two seconds; asking for an error is the last thing of each look.
  const looks = async count => { const until = times('startup_error') + count; while (times('startup_error') < until) await page.waitForTimeout(100); };
  return { page, asked, elsewhere, times, looks, words: () => page.locator('#status').innerText() };
}

test('at the first start the page asks the program to open the desk, and never opens it itself', async t => {
  const { page, asked, elsewhere, times, looks } = await start(t, '', { open_desk: true, not_proven: false });
  await looks(2);
  assert.ok(times('open_desk') >= 2); assert.ok(asked.every(([name, given]) => name !== 'open_desk' || given.anyway === false));
  assert.equal(page.url(), 'http://start.test/index.html'); assert.deepEqual(elsewhere, [], 'it asks nothing of the server, and sends nobody there');
});

// The start page and the program both used to open the desk again after a freeze. When the server froze a second time in
// between, the program later reloaded a window the person was already working in.
test('with a note the page leaves opening to the program alone, also after Restart', async t => {
  for (const note of ['?busy=1', '?down=1']) {
    const { page, times, looks } = await start(t, note, { not_proven: false });
    await looks(1); await page.locator('#restart').click(); await page.getByText(/Rex Desk is back/).waitFor(); await looks(1);
    assert.equal(times('open_desk'), 0, note); assert.equal(times('restart_server'), 1);
  }
});

test('when Rex Desk cannot be told from another program, it says so and offers a way in without the terminal', async t => {
  let stuck = true; const { page, asked, looks, words } = await start(t, '?busy=1', { not_proven: () => stuck, open_desk: true, restart_server: () => { stuck = false; return ''; } });
  const anyway = page.getByRole('button', { name: 'Open without terminal' }), again = page.getByRole('button', { name: 'Restart Rex Desk' });
  await anyway.waitFor(); assert.match(await words(), /Another program may be using Rex Desk's place/);
  await again.click(); await page.getByText(/Rex Desk is back/).waitFor(); await looks(2); assert.equal(await anyway.isVisible(), false, 'a restart gets its own time to prove itself');
  stuck = true; await anyway.waitFor(); await anyway.click();
  assert.deepEqual(asked.filter(([name]) => name === 'open_desk'), [['open_desk', { anyway: true }]]);
});

test('a restart that fails says why, with a note too, and can be pressed again', async t => {
  const { page, words } = await start(t, '?down=1', { not_proven: false, restart_server: { error: 'Rex Desk is already restarting.' } });
  await page.locator('#restart').click(); await page.getByText('Rex Desk is already restarting.').waitFor();
  assert.match(await words(), /already restarting/); assert.equal(await page.locator('#restart').isEnabled(), true);
});

test('while the drive with the data is away the page names it and offers Try again', async t => {
  const rust = readFileSync(new URL('../desktop/src-tauri/src/data_note.rs', import.meta.url), 'utf8'), away = /const AWAY: &str = "(.+)";/.exec(rust)[1];
  const message = `${away}: E:`; let connected = false;
  const answers = { not_proven: false, open_desk: () => connected, startup_error: () => connected ? '' : message, restart_server: () => connected ? '' : { error: message } };
  const { page, times } = await start(t, '', answers);
  const again = page.getByRole('button', { name: 'Try again' });
  await again.click(); await page.getByText(message).waitFor(); assert.equal(await again.isEnabled(), true);
  connected = true; await again.click(); await page.getByText(/Rex Desk is back/).waitFor();
  assert.equal(times('restart_server'), 2);
});
