import { t } from '../../lib/i18n';

// The classic editor: CodeMirror 5 from /vendor, loaded only when a file is first edited.
const MODES: Record<string, (string | { name: string; json: boolean })[]> = {
  js: ['javascript'], mjs: ['javascript'], cjs: ['javascript'], json: ['javascript', { name: 'javascript', json: true }], jsonc: ['javascript', { name: 'javascript', json: true }],
  ts: ['javascript', 'text/typescript'], tsx: ['javascript', 'jsx', 'text/typescript-jsx'], jsx: ['javascript', 'xml', 'jsx', 'jsx'], mts: ['javascript', 'text/typescript'],
  css: ['css'], scss: ['css', 'text/x-scss'], less: ['css', 'text/x-less'],
  html: ['xml', 'javascript', 'css', 'htmlmixed'], htm: ['xml', 'javascript', 'css', 'htmlmixed'], vue: ['xml', 'javascript', 'css', 'htmlmixed'], jsp: ['xml', 'javascript', 'css', 'htmlmixed'],
  xml: ['xml'], svg: ['xml'], md: ['markdown'], markdown: ['markdown'], mdx: ['markdown'], yaml: ['yaml'], yml: ['yaml'],
  py: ['python'], java: ['clike', 'text/x-java'], kt: ['clike', 'text/x-kotlin'], scala: ['clike', 'text/x-scala'], c: ['clike', 'text/x-csrc'], h: ['clike', 'text/x-csrc'],
  cpp: ['clike', 'text/x-c++src'], hpp: ['clike', 'text/x-c++src'], cs: ['clike', 'text/x-csharp'], go: ['go'], rs: ['rust'], rb: ['ruby'], lua: ['lua'], swift: ['swift'],
  php: ['xml', 'javascript', 'css', 'htmlmixed', 'clike', 'php', 'application/x-httpd-php'], sql: ['sql', 'text/x-sql'], sh: ['shell'], bash: ['shell'], zsh: ['shell'],
  ps1: ['powershell'], psm1: ['powershell'], properties: ['properties'], ini: ['properties'], env: ['properties'], toml: ['toml'], dockerfile: ['dockerfile'], diff: ['diff'], patch: ['diff'],
  gradle: ['groovy'], groovy: ['groovy'], r: ['r'], dart: ['dart'], graphql: ['javascript'],
};
const ADDONS = ['addon/mode/simple.js', 'addon/edit/matchbrackets.js', 'addon/edit/closebrackets.js', 'addon/selection/active-line.js', 'addon/dialog/dialog.js', 'addon/search/searchcursor.js', 'addon/search/search.js', 'addon/search/jump-to-line.js'];
const loaded = new Map<string, Promise<unknown>>();
function load(src: string) {
  const known = loaded.get(src); if (known) return known;
  const done = new Promise((resolve, reject) => {
    if (src.endsWith('.css')) { const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: src }); link.onload = resolve; link.onerror = reject; document.head.append(link); return; }
    const script = Object.assign(document.createElement('script'), { src, async: false }); script.onload = resolve; script.onerror = () => reject(new Error(t`Could not load ${src}`)); document.head.append(script);
  });
  loaded.set(src, done); return done;
}
export const extOf = (name: string) => { const lower = name.toLowerCase(); return lower === 'dockerfile' ? 'dockerfile' : lower.includes('.') ? lower.split('.').pop() || '' : ''; };
export async function codeMirror(ext: string) {
  await Promise.all([load('/vendor/codemirror/lib/codemirror.css'), load('/vendor/codemirror/addon/dialog/dialog.css')]);
  await load('/vendor/codemirror/lib/codemirror.js');
  for (const addon of ADDONS) await load(`/vendor/codemirror/${addon}`);
  const spec = MODES[ext] || [], modes = spec.filter((item): item is string => typeof item === 'string' && !item.includes('/'));
  for (const mode of modes) await load(`/vendor/codemirror/mode/${mode}/${mode}.js`).catch(() => {});
  const last = spec[spec.length - 1];
  return typeof last === 'object' || (typeof last === 'string' && last.includes('/')) ? last : modes[modes.length - 1] || null;
}
