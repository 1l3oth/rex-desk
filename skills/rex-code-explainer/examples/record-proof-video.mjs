// It uses the Playwright that ships with Rex Desk and needs a Chromium on this computer (Playwright's own,
// or Chrome or Edge). Copy it into your work folder and adapt the steps.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const [skill, url, out, label, selector = 'body'] = process.argv.slice(2);
if (!skill || !url || !out || !['before', 'after'].includes(label)) {
  console.error('usage: node record-proof-video.mjs <skill folder> <url> <output folder> <before|after> [selector]');
  process.exit(2);
}
const { chromium } = createRequire(path.resolve(skill, '..', '..', 'package.json'))('playwright');

const launch = async () => {
  let failure;
  for (const options of [{}, { channel: 'chrome' }, { channel: 'msedge' }]) {
    try { return await chromium.launch({ headless: true, ...options }); } catch (error) { failure = error; }
  }
  throw new Error(`No Chromium to record with. ${failure.message}`);
};
const browser = await launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, recordVideo: { dir: out, size: { width: 1280, height: 860 } } });
const page = await context.newPage();

const caption = (text) => page.evaluate((text) => {
  let el = document.getElementById('__proof_caption');
  if (!el) {
    el = document.createElement('div');
    el.id = '__proof_caption';
    el.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;background:#111d;color:#fff;font:600 17px/1.4 sans-serif;padding:10px 16px;pointer-events:none';
    document.body.appendChild(el);
  }
  el.textContent = text;
}, text);

await page.goto(url);
await page.waitForSelector(selector, { timeout: 30000 });
const box = await page.locator(selector).first().boundingBox();
await caption(`${label.toUpperCase()}: ${selector} is ${box ? `${Math.round(box.width)} x ${Math.round(box.height)} px` : 'not visible'}`);
await page.waitForTimeout(4000);

const video = page.video();
await context.close();
await browser.close();
const file = path.join(out, `${label}.webm`);
fs.renameSync(await video.path(), file);
console.log(file);
