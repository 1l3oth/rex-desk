import { readFileSync } from 'node:fs';

// The page of a widget as it goes on the board: our look and our bridge first (public/widget/), then what the agent wrote.
// The rules lock it in: its own scripts and styles run, there is no network and no storage. It stands in a second frame inside an
// empty page of ours, whose rule "no page may load in here" also holds when the widget tries to go somewhere: with what it knows
// in the address, even one of our own pages would be a way out.
const part = name => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8').trim();
// The glass of a widget is that of both sides: its values are taken from where they stand once, for dark, light and Calm.
const GLASS = 'sheet|sheet-edge|drop|drop-edge|well|well-edge|spring|soft', NAME = new RegExp(`--(?:${GLASS}):[^;}]+`, 'g');
export function glassOf(css) {
  const after = start => {
    const from = css.indexOf(start), block = from < 0 ? '' : css.slice(from + start.length, css.indexOf('}', from));
    return (block.match(NAME) || []).join(';');
  };
  const dark = after(':is(.rail,.desk-tag,.side.wk,.b-pop){'), light = after('html[data-theme=light] :is(.rail,.desk-tag,.side.wk,.b-pop){');
  return `:root{${dark}}:root[data-theme=light]{${light}}:root[data-calm]:root{${after('html[data-calm=on] :is(.rail,.side.wk,.b-pop){')}}`;
}
let parts = null;
const ours = () => (parts ??= { style: `${glassOf(part('sidebar.css'))}\n${part('widget/frame.css')}`, script: part('widget/frame.js') });

// The inner page takes over every rule of the outer one.
const RULES = ["sandbox allow-scripts", "default-src 'none'", "frame-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'", 'img-src data:', 'font-src data:',
  "form-action 'none'", "base-uri 'none'", "frame-ancestors 'self'", "require-trusted-types-for 'script'", 'trusted-types default'];
const NO = ['camera', 'microphone', 'geolocation', 'display-capture', 'clipboard-read', 'clipboard-write', 'payment', 'usb', 'serial', 'hid', 'bluetooth', 'midi', 'web-share', 'fullscreen'];
export const WIDGET_RULES = {
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'X-DNS-Prefetch-Control': 'off', 'Permissions-Policy': NO.map(name => `${name}=()`).join(', '), 'Content-Security-Policy': RULES.join('; '),
};

const inQuotes = text => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
function inner(page, scheme) {
  const { style, script } = ours();
  const head = `<html lang="en" style="color-scheme:${scheme}" data-from="FROM"><head><meta charset="utf-8"><title>Widget</title>
<style>${style}</style><script>${script}</script></head><body>\n`;
  // The agent hears the line of its own page when something breaks.
  return `<!doctype html>\n${head.replace('FROM', String(head.split('\n').length))}${page}\n</body></html>`;
}
// Only this window says whether it is dark or light; the widget inside cannot. Where the two differ the browser puts a sheet behind it.
const FOLLOWS = `addEventListener('message',event=>{if(event.source!==parent||typeof event.data?.dark!=='boolean')return;
for(const node of [document.documentElement,document.querySelector('iframe')])node.style.colorScheme=event.data.dark?'dark':'light'})`;
/** dark: the frame says so from its first moment. */
export function widgetPage(widget, { dark = true } = {}) {
  const scheme = dark ? 'dark' : 'light';
  return `<!doctype html><html lang="en" style="color-scheme:${scheme}"><head><meta charset="utf-8"><title>Widget</title>
<style>html,body{height:100%;margin:0;overflow:hidden;background:none}iframe{display:block;width:100%;height:100%;border:0;color-scheme:${scheme}}</style><script>${FOLLOWS}</script></head>
<body><iframe sandbox="allow-scripts" title="Widget" srcdoc="${inQuotes(inner(widget.page, scheme))}"></iframe></body></html>`;
}
