import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { needsPage, quietRunner, testFolder, twoChats } from './test-desk.js';

const LOOKS = ['midnight', 'cyberpunk', 'gojo', 'crayon', 'sakura', 'forest', 'sunset', 'angkor', 'lacquer', 'tonle', 'waterfest', 'christmas'];
const ASKS = [['ask', { kind: 'question', title: 'Which day?', request: { requestedSchema: { properties: { day: { type: 'string', options: [{ label: 'Monday' }, { label: 'Friday' }] } } } } }],
  ['ok', { kind: 'approval', title: 'Run this command?', request: { command: 'npm test' } }], ['file', { kind: 'file', title: 'Fill in the key', request: { path: 'D:/shop/.env', keys: ['SHOP_KEY'] } }]];

test('a card that waits for the person hides the chat behind it, and nothing stands around it', { skip: needsPage, timeout: 240_000 }, async t => {
  const { dir, remove } = testFolder('question-card'), app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: quietRunner }), browser = await chromium.launch();
  t.after(async () => { await browser.close(); await app.close(); remove(); });
  twoChats(app.store); for (const [id, more] of ASKS) app.store.put('interaction', id, { id, runId: 'side-chat', state: 'pending', createdAt: new Date().toISOString(), ...more });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }); await page.goto(`${app.address}/#/chat/side-chat`, { waitUntil: 'commit' }); await page.locator('.msg.qfloat').nth(ASKS.length - 1).waitFor({ timeout: 60_000 });
  const wrong = await page.evaluate(looks => {
    const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true }), solid = color => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = color; paint.fillRect(0, 0, 1, 1); return paint.getImageData(0, 0, 1, 1).data[3]; }, wrong = [];
    for (const theme of ['dark', 'light']) for (const look of looks) {
      document.documentElement.dataset.theme = theme; document.documentElement.dataset.skin = look;
      for (const row of document.querySelectorAll('.msg.qfloat')) {
        const around = getComputedStyle(row), card = row.querySelector('.card'), name = `${look} ${theme}, ${card.className}`;
        if (solid(around.backgroundColor) || around.backdropFilter !== 'none' || around.boxShadow !== 'none') wrong.push(`${name}: a sheet around it`);
        if (solid(getComputedStyle(card).backgroundColor) < 255) wrong.push(`${name}: see-through`);
      }
    }
    return wrong;
  }, LOOKS);
  assert.deepEqual(wrong, []);
});
