import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { looksSecret } from './agent-notes.js';
import { carriesKey } from './outside/text.js';

// A page an agent made, ready to go to people outside: its pictures put into it, and looked through for keys and passwords first.
export const PAGE_BYTES = 5 * 1024 * 1024;
const PICTURES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.avif': 'image/avif' };
export const refused = code => Object.assign(new Error(WHY[code] || 'This page could not be shared.'), { status: 400, code });
const WHY = {
  holds_key: 'This page holds a key or a password, so it was not shared.', too_big: 'This page is too big to share.', not_here: 'This page is not on this computer.',
};

const decoded = text => { try { return decodeURIComponent(text); } catch { return text; } };
/** The name of a file that lies beside the page, or nothing for every other address. run: the chat the page is from. */
function besideOf(address, run) {
  const plain = decoded(address.replaceAll('&amp;', '&').split(/[?#]/)[0].trim()), kept = /^\/artifacts\/(?:k\/[\w-]+\/)?([a-f0-9-]+)\/([^/\\]+)$/.exec(plain);
  const name = kept ? kept[1] === run && kept[2] : plain.replace(/^\.\//, '');
  return name && !/[/\\:]/.test(name) && Object.hasOwn(PICTURES, path.extname(name).toLowerCase()) ? name : '';
}

/** The page with every picture that lies beside it written into it. folder: where the page lies. */
export function withPictures(html, { folder, run = '' }) {
  const found = new Map(), texts = []; let size = Buffer.byteLength(html);
  const picture = address => {
    const name = besideOf(address, run); if (!name) return '';
    if (!found.has(name)) {
      let data = '';
      try {
        const file = path.join(folder, name); if (size + statSync(file).size > PAGE_BYTES) throw refused('too_big');
        const bytes = readFileSync(file), type = PICTURES[path.extname(name).toLowerCase()]; if (type === PICTURES['.svg']) texts.push(bytes.toString('utf8'));
        data = `data:${type};base64,${bytes.toString('base64')}`;
      } catch (error) { if (error.code === 'too_big') throw error; /* it is not there: the page shows without it, as it does here */ }
      found.set(name, data);
    }
    const data = found.get(name); size += data.length; if (size > PAGE_BYTES) throw refused('too_big');
    return data;
  };
  const swap = (all, before, address, after) => { const data = picture(address); return data ? `${before}${data}${after}` : all; };
  const page = html
    .replace(/(\b(?:src|poster|href|xlink:href)\s*=\s*")([^"]{1,600})(")/gi, swap).replace(/(\b(?:src|poster|href|xlink:href)\s*=\s*')([^']{1,600})(')/gi, swap)
    .replace(/(\bsrc\s*=\s*)([^\s"'>]{1,600})(?=[\s>])()/gi, swap)
    .replace(/(\burl\(\s*["']?)([^"')]{1,600})(["']?\s*\))/gi, swap)
    .replace(/(\bsrcset\s*=\s*)(["'])([^"']{1,4000})\2/gi, (all, before, quote, list) => `${before}${quote}${list.split(',').map(one => one.replace(/^(\s*)(\S+)()/, swap)).join(',')}${quote}`)
    // A name in the page's own script: new Image().src = 'boat.png'.
    .replace(/([=(,[:]\s*["'`])([\w .%()-]{1,200}\.(?:png|jpe?g|gif|webp|svg|bmp|avif))(["'`])/gi, swap);
  return { html: page, texts };
}

const DATA = /data:[\w.+-]+\/[\w.+-]+(?:;[\w=.-]+)*;base64,[A-Za-z0-9+/=]+/g;
/** The words a person reads: without code. A block of code that never ends is code to the last sign. */
function words(html) {
  const parts = [], low = html.toLowerCase(); let from = 0;
  for (const { 0: tag, index } of low.matchAll(/<(?:script|style)\b/g)) {
    if (index < from) continue;
    parts.push(html.slice(from, index)); const end = low.indexOf(`</${tag.slice(1)}`, index); from = end < 0 ? html.length : end;
    if (end < 0) break;
  }
  return [...parts, html.slice(from)].join(' ').replace(/<[^<>]*>/g, '').replace(/&nbsp;|&#160;/gi, ' ');
}
/** Is there a key or a password in it? secrets: the ones the person gave Rex Desk. */
export function holdsSecret(html, { texts = [], secrets = [] } = {}) {
  return [html.replace(DATA, ' '), ...texts].some(text => carriesKey(text, secrets) || looksSecret(words(text)));
}

/** What goes out, or an error that says why nothing does. */
export function readyPage(html, { folder, run, secrets = [], most = PAGE_BYTES }) {
  if (holdsSecret(html, { secrets })) throw refused('holds_key');
  const page = withPictures(html, { folder, run });
  if (page.texts.length && holdsSecret('', { texts: page.texts, secrets })) throw refused('holds_key');
  if (Buffer.byteLength(page.html) > Math.min(most, PAGE_BYTES)) throw refused('too_big');
  return page.html;
}

/** The same beside the desk: a page of some megabytes takes seconds, and every window would wait for it. */
export function readyApart(file, options, { waitMs = 30000 } = {}) {
  const worker = new Worker(new URL(import.meta.url), { workerData: { sharePage: { file, options } } });
  return new Promise((resolve, reject) => {
    const cut = setTimeout(() => { reject(refused('')); void worker.terminate(); }, waitMs);
    worker.once('message', ({ html, code }) => { if (html === undefined) reject(refused(code)); else resolve(html); });
    worker.once('error', error => { reject(new Error('The page could not be read.', { cause: error })); }); worker.once('exit', () => { clearTimeout(cut); reject(refused('')); });
  });
}
if (!isMainThread && workerData?.sharePage) {
  const { file, options } = workerData.sharePage;
  try { parentPort.postMessage({ html: readyPage(readFileSync(file, 'utf8'), options) }); } catch (error) { parentPort.postMessage({ code: error.code || '' }); }
}
