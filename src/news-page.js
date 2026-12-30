import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { bannerPage, cleanBanner } from './banner-html.js';

// The page of a banner as it stands in its frame. The rules let one script run, ours (public/news/frame.js), known by its print: whatever
// a banner brings along stays dead. It loads nothing but our own pictures and has no way out: a link only tells Rex Desk that it was
// pressed, and the page around it lets no frame go anywhere else.
const STYLE = 'html,body{background:none}html{scrollbar-width:thin}[data-still] *,[data-still] *::before,[data-still] *::after{animation:none!important;transition:none!important}';
let script = '';
const ours = () => (script ||= readFileSync(new URL('../public/news/frame.js', import.meta.url), 'utf8').trim());
const print = text => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

/** pictures: what the address of every picture of ours begins with. */
export const newsRules = pictures => ({
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': ['sandbox allow-scripts', "default-src 'none'", `script-src ${print(ours())}`, "style-src 'unsafe-inline'", `img-src ${pictures}`,
    "form-action 'none'", "base-uri 'none'", "frame-ancestors 'self'"].join('; '),
});

// Which addresses a link may go to is a list on our server, so that a new one needs no new app. Here every other kind of address goes.
const hosts = html => [...html.matchAll(/https:\/\/(?:www\.)?([a-z0-9.-]+)/gi)].map(found => found[1].toLowerCase());

/** html: as it came. dark: the frame says so from its first moment. */
export function newsPage({ html, lang }, { dark = true, pictures }) {
  const page = bannerPage(cleanBanner(html, { links: hosts(html), pictures }).html, { dark, lang, pictures });
  // Ours comes before everything else: the page then forbids every script that follows, a second lock beside the rules above.
  return page.replace('<head>', () => `<head><script>${ours()}</script>`).replace('</head>', () => `<style>${STYLE}</style></head>`);
}
