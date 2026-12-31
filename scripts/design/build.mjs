// Puts the real parts and the real styles of the app into one file that opens anywhere: the living page of the design system.
//   node scripts/design/build.mjs [where.html]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';

export const ROOT = path.resolve(import.meta.dirname, '..', '..');
const read = name => readFileSync(path.join(ROOT, name), 'utf8');
const MIME = { woff2: 'font/woff2', svg: 'image/svg+xml' };
const inFile = name => `data:${MIME[name.split('.').pop()]};base64,${readFileSync(path.join(ROOT, 'public', name)).toString('base64')}`;

/** The styles of public/, in the order the app loads them (ui/index.html), with their letters and pictures inside. */
export function publicStyles() {
  const names = [...read('ui/index.html').matchAll(/<link rel="stylesheet" href="\/([\w-]+\.css)">/g)].map(([, name]) => name);
  return names.map(name => read(`public/${name}`)).join('\n').replaceAll(/url\((["']?)\/((?:fonts|connectors)\/[\w.-]+)\1\)/g, (_, _quote, name) => `url(${inFile(name)})`);
}

const fromPublic = {
  name: 'from-public', enforce: 'pre',
  resolveId: id => /^\/[\w.-]+\.js$/.test(id) ? path.join(ROOT, 'public', id.slice(1)) : null,
  // The app waits for its words from the server; a loose page brings them along.
  transform: (code, id) => id.endsWith('/public/i18n.js') ? code.replace('useLanguage(code, await load(code));', "useLanguage('en');") : null,
};
const LOOK_FILE = 'virtual:look-file';
/** One entry as one script and one style, nothing written. shown: the file `npm run look` is asked for. */
export async function bundle(entry, shown = '') {
  const asked = { name: 'look-file', enforce: 'pre', resolveId: id => id === LOOK_FILE ? shown : null };
  const result = await build({
    root: path.join(ROOT, 'ui'), configFile: false, logLevel: 'error', publicDir: false, plugins: [asked, fromPublic, react()],
    define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, target: 'es2022', cssCodeSplit: false, assetsInlineLimit: Infinity, modulePreload: false,
      rollupOptions: { input: path.join(ROOT, entry), external: [/^\/waterfest-scene\.js$/], output: { format: 'es', codeSplitting: false } } },
  });
  const files = [result].flat().flatMap(one => one.output), script = files.find(file => file.type === 'chunk'), style = files.find(file => file.fileName.endsWith('.css'));
  return { script: script.code, style: String(style?.source || '') };
}

/** Only the words the parts use: a catalog has thousands. */
export function words(script) {
  const used = key => key.split(/\{\d\}/).every(piece => script.includes(piece) || script.includes(piece.replaceAll("'", "\\'")));
  const pick = code => Object.fromEntries(Object.entries(JSON.parse(read(`public/i18n/${code}.json`))).filter(([key]) => key.length > 1 && used(key)));
  return { km: pick('km'), ko: pick('ko') };
}
/** The themes a person can pick, from Settings. */
export const skins = () => [...read('ui/src/features/settings/tab-general.tsx').matchAll(/\['([\w-]+)', \(\) => t\('([^']+)'\), '#/g)].map(([, value, name]) => [value, name]);

export const safe = text => text.replaceAll('</script', String.raw`<\/script`).replaceAll('<!--', String.raw`<\!--`);
/** A script and a style as one page that opens as a file. */
export const onePage = ({ script, style }) => `<!doctype html><html lang="en" data-theme="dark" data-skin="midnight" data-calm="off">`
  + `<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
  + `<style>${publicStyles()}\n${style}</style></head><body><div id="root"></div><script type="module">${safe(script)}</script></body></html>`;
export async function livingPage() {
  const [frame, shell] = [await bundle('ui/src/design/living/frame.tsx'), await bundle('ui/src/design/living/shell.ts')], base = publicStyles();
  const kept = [`<style>${base}</style>`, `<style>${shell.style}</style>`, `<script type="text/plain" id="rex-css">${safe(`${base}\n${frame.style}`)}</script>`,
    `<script type="text/plain" id="rex-app">${safe(frame.script)}</script>`,
    `<script type="application/json" id="rex-words">${safe(JSON.stringify({ words: words(frame.script), skins: skins() }))}</script>`];
  return read('ui/src/design/living/shell.html').replace('</head>', () => `${kept.slice(0, 2).join('')}</head>`)
    .replace('</body>', () => `${kept.slice(2).join('')}<script type="module">${safe(shell.script)}</script></body>`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const where = path.resolve(process.argv[2] || path.join(ROOT, '.look/living.html')), html = await livingPage();
  mkdirSync(path.dirname(where), { recursive: true }); writeFileSync(where, html);
  console.log(`${where}  ${Math.round(html.length / 1024)} KB`);
}
