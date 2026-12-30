import { newsPage, newsRules } from './news-page.js';

const WAY = /^\/api\/news(?:\/(look|offers|read)|\/([\w-]{1,40})\/(page|mark))?$/;

/**
 * What the page asks about our own notices: the list, the frame of a banner, and what the person did with one.
 * look: asks the account service again, at most once a minute. pictures: where our own pictures lie.
 */
export async function newsRoute(news, request, response, { url, json, body, look, pictures }) {
  const [known, all, id, one] = WAY.exec(url.pathname) || [], given = name => url.searchParams.get(name) || '', isRead = request.method === 'GET';
  const what = all || one || 'list';
  if (!known || (isRead ? !['list', 'page'].includes(what) : request.method !== 'POST' || ['list', 'page'].includes(what))) return json(response, 404, { error: 'Not found.' });
  if (what === 'list') return json(response, 200, { list: news.list(given('lang')), offers: news.offers });
  if (what === 'page') {
    const banner = news.banner(id, given('lang')); if (!banner) return json(response, 404, { error: 'Not found.' });
    response.writeHead(200, newsRules(pictures)); return response.end(newsPage(banner, { dark: given('dark') !== '0', pictures }));
  }
  const input = await body(request, 4096);
  if (what === 'look') { if (input.bell !== true || news.soon) look(); return json(response, 200, {}); }
  if (what === 'offers') return json(response, 200, news.setOffers(input.on !== false));
  return json(response, 200, what === 'read' ? news.readAll() : news.mark(id, input));
}
