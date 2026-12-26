import { readFileSync } from 'node:fs';
import path from 'node:path';

// The page a phone sees until this computer lets it in. public/phone-door.js keeps it up to date.
const TEXT = {
  title: 'Now say yes on your computer',
  same: '{0} shows this same number. Press “Let it in” there.',
  wait: 'Waiting for {0}',
  once: 'Only this first time. Is {0} off? Turn it on, this page waits.',
  stop: 'Cancel sign-in',
  silent: 'No answer from {0}. Trying again.',
  no: 'Your computer said no',
  noMore: 'This phone is signed out and cannot see your desk. If you pressed no by mistake, try again.',
  again: 'Try again',
};
const LANGS = ['en', 'km', 'ko'], WHERE = path.join(import.meta.dirname, '..', 'public', 'i18n');
export const DOOR_FILES = ['/phone-door.js', '/phone-door.css', '/fonts/kantumruy-pro-khmer.woff2'];
const POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

let kept;
export function doorWords() {
  return kept ||= Object.fromEntries(LANGS.map(lang => {
    const words = lang === 'en' ? {} : JSON.parse(readFileSync(path.join(WHERE, `${lang}.json`), 'utf8'));
    return [lang, Object.fromEntries(Object.entries(TEXT).map(([key, text]) => [key, words[text] || text]))];
  }));
}
const html = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const langOf = header => String(header || '').toLowerCase().split(',').map(item => item.trim().slice(0, 2)).find(item => LANGS.includes(item)) || 'en';

// person: the first letter of the person's own name, in the fourth square of the mark.
export function doorPage(response, { state, number = '', computer = '', person = '' }, language) {
  const lang = langOf(language), words = doorWords(), name = computer || 'Rex Desk', letter = [...String(person).trim()][0]?.toUpperCase() || '';
  const says = key => `data-says="${key}">${html(words[lang][key].replaceAll('{0}', name))}`;
  const data = JSON.stringify({ state, computer: name, words }).replaceAll('<', '\\u003c');
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': POLICY, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', Vary: 'Accept-Language' });
  response.end(`<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="light dark"><title>Rex Desk</title><link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/icon-180.png"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="default"><meta name="apple-mobile-web-app-title" content="Rex Desk"><meta name="theme-color" content="#dfe4eb" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#15181e" media="(prefers-color-scheme: dark)"><link rel="stylesheet" href="/phone-door.css"></head>
<body data-state="${html(state)}"${number ? '' : ' data-unnumbered'}><main aria-live="polite">
<svg class="mark" width="76" height="76" viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="blue" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5a97ff"/><stop offset="1" stop-color="#3a72e8"/></linearGradient></defs><rect width="64" height="64" rx="15" fill="url(#blue)"/><g fill="#fff"><rect x="13" y="13" width="17" height="17" rx="4"/><rect x="34" y="13" width="17" height="17" rx="4"/><rect x="13" y="34" width="17" height="17" rx="4"/><rect x="34" y="34" width="17" height="17" rx="4"${letter ? '' : ' opacity=".47"'}/></g>${letter ? `<text x="42.6" y="47.4" text-anchor="middle">${html(letter)}</text>` : ''}</svg>
<section class="waiting"><h1 ${says('title')}</h1><p class="same" ${says('same')}</p><p class="number">${number.slice(0, 3)} ${number.slice(3)}</p><p class="live"><i aria-hidden="true"></i><span ${says('wait')}</span></p><p class="more" ${says('once')}</p><button type="button" class="link" id="stop" ${says('stop')}</button></section>
<section class="no"><h1 ${says('no')}</h1><p ${says('noMore')}</p><button type="button" class="main" id="again" ${says('again')}</button></section>
</main><script type="application/json" id="door">${data}</script><script src="/phone-door.js"></script></body></html>`);
}
