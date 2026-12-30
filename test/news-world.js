// A pretend account service that sends notices and banners as the agreement says, with the pictures it keeps. put() is what the owner
// saves, back() takes one back. The HTML is cleaned as our server does it.
import http from 'node:http';
import { deflateSync, crc32 } from 'node:zlib';
import { cleanBanner } from '../src/banner-html.js';

const LINKS = ['rexdesk.app', 'producthunt.com', 'github.com/1l3oth'], TYPES = { png: 'image/png', webp: 'image/webp' };
const chunk = (name, data) => {
  const body = Buffer.concat([Buffer.from(name), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4);
  size.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(body)); return Buffer.concat([size, body, sum]);
};
/** A picture of one colour. */
export function picture(width, height, colour = [90, 160, 255]) {
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
  const line = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from(colour))]);
  const lines = deflateSync(Buffer.concat(Array.from({ length: height }, () => line)));
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', lines), chunk('IEND', Buffer.alloc(0))]);
}

export async function newsServer(t) {
  const world = { list: [], asked: [], pictures: new Map([['test-picture-1.png', picture(640, 300)]]), sent: [], down: false, soon: false };
  const server = http.createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url, 'http://x'), name = /^\/news\/pic\/(.+)$/.exec(pathname)?.[1];
    if (world.down) return void request.destroy();
    if (name) {
      const bytes = world.pictures.get(name); world.sent.push(name);
      return void response.writeHead(bytes ? 200 : 404, { 'content-type': TYPES[name.split('.').pop()] || 'text/plain' }).end(bytes);
    }
    const answer = { flags: {}, plan: null, at: new Date().toISOString() };
    if (/^(\/v1)?\/flags$/.test(pathname)) {
      const asked = searchParams.get('notices'), held = new Map((asked || '').split(',').map(each => each.split('.'))); world.asked.push(asked);
      if (asked !== null) answer.notices = { out: world.list.map(each => each.id), new: world.list.filter(each => Number(held.get(each.id) ?? -1) < each.rev), ...(world.soon ? { soon: true } : {}) };
    }
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
  });
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  world.address = `http://127.0.0.1:${server.address().port}`; world.pic = file => `${world.address}/news/pic/${file}`;
  world.close = () => { server.closeAllConnections(); server.close(); }; t?.after(world.close);
  /** html: one text, or one for each language. The rest as in the agreement. */
  world.put = ({ id, html, size = 'm', place = 'middle', title = 'News', text = '', words = { en: { title, text } }, ...more }) => {
    const old = world.list.find(each => each.id === id), clean = page => cleanBanner(page, { links: LINKS, pictures: world.pic('') }).html;
    const pages = html && Object.fromEntries(Object.entries(typeof html === 'string' ? { en: html } : html).map(([lang, page]) => [lang, clean(page)]));
    const sent = more.from || old?.sent || new Date().toISOString(), rev = (old?.rev || 0) + 1;
    const made = { again: 0, kind: 'news', from: null, until: null, ...old, sent, id, rev, words, ...(pages ? { banner: { html: pages, size, place } } : {}), ...more };
    world.list = [made, ...world.list.filter(each => each.id !== id)]; return made;
  };
  world.back = id => { world.list = world.list.filter(each => each.id !== id); };
  return world;
}
