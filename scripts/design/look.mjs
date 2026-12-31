// Makes pictures of a new page, block, popup or question, so that whoever made it can look at it.
//   npm run look -- ui/src/design/templates/popup.template.tsx
//   npm run look -- my-file.tsx side      (page, panel, side or over: where it stands, when the file does not say it)
//   npm run look -- my-page.html
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, bundle, onePage, words } from './build.mjs';
import { advise, explain, newAdvice, newBreaks } from '../design-check.mjs';

const WIDE = { width: 1180, height: 760 }, PHONE = { width: 390, height: 780 };
const CUT = { side: { x: 740, y: 0, width: 440, height: 620 }, over: { x: 296, y: 0, width: 760, height: 560 } };
// The first sheet: the four looks big. The second one: everything that is forgotten easily, small.
const FIRST = [
  ['Lively, dark', {}], ['Calm, dark', { calm: true }],
  ['Lively, light', { theme: 'light' }], ['Calm, light', { theme: 'light', calm: true }],
];
const SECOND = [
  ['Phone, dark', { phone: true }], ['Phone, light, Khmer', { phone: true, theme: 'light', lang: 'km' }],
  ['Khmer, theme Angkor', { lang: 'km', skin: 'angkor' }], ['Korean, Calm', { lang: 'ko', calm: true }],
];
const QUESTIONS = [
  'Do you see at once what is the most important thing?',
  'Is there one main button at most, and does every button have a word?',
  'Do Lively and Calm look different at one glance?',
  'Do both have the same things, words and order at the same places?',
  'Can you read every word in light and in dark?',
  'Is every long name cut or wrapped, and does nothing stand on top of something else?',
  'Is it in Khmer and Korean where the pictures say so?', 'Does it fit on the phone, with nothing cut off at the right?', 'Do empty, loading and problem say what is going on?',
  'Beside the parts around it: would a stranger think it was always there?',
];
const stop = why => { console.error(`\n${why}\n`); process.exit(1); };

export async function chrome() {
  const { chromium } = await import('playwright');
  for (const channel of [undefined, 'msedge', 'chrome']) { try { return await chromium.launch({ channel, args: ['--lang=en-US'] }); } catch { /* the next one */ } }
  return stop('No browser to make pictures with. Install Chrome, or run: npx playwright install chromium');
}
/** Words of the file that have no Khmer or Korean yet. */
function unsaid(source) {
  const [km, ko] = ['km', 'ko'].map(code => JSON.parse(readFileSync(path.join(ROOT, `public/i18n/${code}.json`), 'utf8')));
  const numbered = key => { let at = -1; return key.replaceAll(/\$\{[^}]*\}/g, () => { at += 1; return `{${at}}`; }); };
  const plain = [...source.matchAll(/\bt\((['"])((?:(?!\1).)+)\1\)/g)].map(([, , key]) => key), filled = [...source.matchAll(/\bt`([^`]+)`/g)].map(([, key]) => numbered(key));
  return [...new Set([...plain, ...filled])].filter(key => !km[key] || !ko[key]);
}

async function photograph(page, shot, { loose, said }) {
  const { phone = false, calm = false, theme = 'dark', skin = 'midnight', lang = 'en', example = 'full' } = shot;
  await page.setViewportSize(phone ? PHONE : WIDE);
  if (loose) {
    await page.evaluate(([wear, on]) => { Object.assign(document.documentElement.dataset, wear, { calm: on ? 'on' : 'off' }); dispatchEvent(new Event('rex-calm')); }, [{ theme, skin }, calm]);
    await page.waitForTimeout(400); return page.screenshot();
  }
  await page.evaluate(wear => window.rexLook.wear(wear), { theme, skin, calm, lang, words: said[lang] || {}, example });
  await page.waitForTimeout(500);
  const place = await page.evaluate(() => window.rexLook.place), small = example !== 'full' || lang !== 'en' ? { x: 290, y: 0, width: 890, height: 562 } : undefined;
  // A popup that opens by itself stays as it is; any other is opened by its button.
  if (place === 'over' && !await page.locator('[role=dialog]').count()) {
    const button = page.locator('.b-body button').first(); if (await button.count()) { await button.click(); await page.waitForTimeout(500); }
  }
  const picture = await page.screenshot(phone ? {} : { clip: CUT[place] || small });
  if (place === 'over') { await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); }
  return picture;
}
const SHEET = 'body{margin:0;padding:16px;background:#777;font:600 20px system-ui}main{display:grid;gap:16px;align-items:start}'
  + 'figure{margin:0}figcaption{padding:0 0 6px;color:#fff}img{display:block;width:100%}';
async function sheet(browser, tiles, columns, wide, where) {
  const page = await browser.newPage({ viewport: { width: wide, height: 400 } });
  const cells = tiles.map(([name, picture]) => `<figure><figcaption>${name}</figcaption><img src="data:image/png;base64,${picture.toString('base64')}"></figure>`).join('');
  await page.setContent(`<style>${SHEET}main{grid-template-columns:repeat(${columns},1fr)}</style><main>${cells}</main>`);
  await page.locator('main').screenshot({ path: where }); await page.close();
}

export async function look(file, out, place = '') {
  const loose = file.endsWith('.html'), browser = await chrome(), page = await browser.newPage({ viewport: WIDE, locale: 'en-US' }), wrong = new Set();
  if (place) await page.addInitScript(where => { window.rexPlace = where; }, place);
  page.on('pageerror', error => wrong.add(error.message)); let said = {};
  if (loose) await page.goto(`file:///${file.replaceAll('\\', '/')}`);
  else {
    const made = await bundle('ui/src/design/look/scene.tsx', file), loosePage = path.join(out, 'page.html'); said = words(made.script);
    writeFileSync(loosePage, onePage(made)); await page.goto(`file:///${loosePage.replaceAll('\\', '/')}`);
    await page.waitForFunction(() => window.rexLook, null, { timeout: 20_000 }).catch(() => stop(`The page did not open. ${[...wrong].join('\n')}`));
  }
  const names = loose ? [] : (await page.evaluate(() => window.rexLook.names)).filter(name => name !== 'full').map(name => [`"${name}"`, { example: name }]);
  const take = async list => { const all = []; for (const [name, shot] of list) all.push([name, await photograph(page, shot, { loose, said })]); return all; };
  const sheets = [path.join(out, '1-looks.png'), path.join(out, '2-details.png')];
  await sheet(browser, await take(FIRST), 2, 1600, sheets[0]); await sheet(browser, await take([...SECOND, ...names]), 4, 1600, sheets[1]);
  await browser.close(); return { sheets, wrong: [...wrong] };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const given = process.argv[2]; if (!given) stop('Say which file: npm run look -- ui/src/design/templates/popup.template.tsx');
  const file = path.resolve(given); if (!existsSync(file)) stop(`There is no file ${file}`);
  const out = path.join(ROOT, '.look', path.basename(file).replace(/(\.template)?\.\w+$/, '')); rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
  const { sheets, wrong } = await look(file, out, process.argv[3]).catch(error => stop(`It does not build yet:\n${error.message}`));
  const open = file.endsWith('.html') ? [] : unsaid(readFileSync(file, 'utf8'));
  if (wrong.length) console.log(`Went wrong while it was drawn:\n  ${wrong.join('\n  ')}\n`);
  const broken = newBreaks(); if (broken.length) console.log(`Breaks a design rule:\n${broken.map(item => explain(item)).join('\n')}\n`);
  const advice = file.endsWith('.html') ? [] : newAdvice([path.relative(ROOT, file)]); if (advice.length) console.log(`Advice, it holds nothing back:\n${advice.map(advise).join('\n')}\n`);
  if (open.length) console.log(`No Khmer or Korean yet, add them to public/i18n/km.json and ko.json:\n  ${open.join('\n  ')}\n`);
  console.log(`Open both pictures and look at them:\n  ${sheets.join('\n  ')}\n\nTen questions. One "no" means: repair it and run this again.`);
  for (const [index, question] of QUESTIONS.entries()) console.log(`  ${index + 1}. ${question}`);
}
