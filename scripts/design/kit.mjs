// The kit for loose pages: drawings and reports in the real look of the app, without a server and without the internet.
//   npm run kit -- D:/my/folder            puts rex-desk.css, rex-desk.js and start.html there (without a folder: .look/kit)
//   npm run kit -- D:/my/folder/page.html  makes one file of your page: page.one.html
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, bundle, publicStyles, safe, skins } from './build.mjs';

async function parts() {
  const { script, style } = await bundle('ui/src/design/kit/kit.tsx');
  // A page opened as a file may only load a plain script, and that one knows no import.meta.
  const plain = script.replaceAll('import.meta.url', 'document.baseURI').replaceAll('import.meta.resolve', 'undefined');
  return { css: `${publicStyles()}\n${style}`, js: `document.documentElement.dataset.kitSkins=${JSON.stringify(JSON.stringify(skins()))};\n(()=>{${plain}})();\n` };
}
export async function kitFolder(where) {
  const { css, js } = await parts(), start = path.join(where, 'start.html'), there = existsSync(start); mkdirSync(where, { recursive: true });
  writeFileSync(path.join(where, 'rex-desk.css'), css); writeFileSync(path.join(where, 'rex-desk.js'), js);
  if (!there) writeFileSync(start, readFileSync(path.join(ROOT, 'docs/design/kit/start.html')));
  return start;
}
export async function oneFile(page) {
  const { css, js } = await parts(), out = page.replace(/\.html$/, '.one.html');
  writeFileSync(out, readFileSync(page, 'utf8').replace(/<link[^>]*rex-desk\.css[^>]*>/, () => `<style>${css}</style>`)
    .replace(/<script[^>]*rex-desk\.js[^>]*><\/script>/, () => `<script>${safe(js)}</script>`));
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const given = path.resolve(process.argv[2] || path.join(ROOT, '.look/kit')), page = given.endsWith('.html');
  if (page && !existsSync(given)) { console.error(`There is no file ${given}`); process.exit(1); }
  console.log(page ? `One file, ready to send:\n  ${await oneFile(given)}` : `Copy this file and change what is inside <body>:\n  ${await kitFolder(given)}`);
}
