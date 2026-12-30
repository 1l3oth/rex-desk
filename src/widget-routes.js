import { widgetPage, WIDGET_RULES } from './widget-page.js';

const WAY = /^\/api\/widgets\/(w-[0-9a-f]{8})\/(page|data|do|allow|trouble|take)$/;
const AWAY = { error: 'Do this on your computer.', code: 'here_only' };

/**
 * What the page asks for a widget: its frame, its data, and an order or a yes of the person.
 * here: the window of this computer. typed: that window, or a phone it said yes to; nobody else may switch anything.
 */
export async function widgetRoute(desk, request, response, tools) {
  try { return await answer(desk, request, response, tools); } catch (error) { return tools.json(response, error.status || 400, { error: error.message }); }
}
async function answer(desk, request, response, { url, json, body, typed }) {
  const [, id, what] = WAY.exec(url.pathname) || [], { widgets } = desk, here = !response.rexRemote;
  const given = name => url.searchParams.get(name) || '', isRead = what === 'page' || what === 'data';
  if (!what || request.method !== (isRead ? 'GET' : 'POST')) return json(response, 404, { error: 'Not found.' });
  if (what === 'page') {
    const page = widgetPage(widgets.running(id), { dark: given('dark') !== '0' });
    response.writeHead(200, WIDGET_RULES); return response.end(page);
  }
  if (what === 'data') return json(response, 200, await widgets.data(id, given('agent')));
  const input = await body(request, 16384);
  if (what === 'trouble') return json(response, 200, widgets.trouble(id, input));
  if (what === 'take') return json(response, 200, widgets.take(id, input));
  if (!typed) return json(response, 403, AWAY);
  return json(response, 200, what === 'allow' ? widgets.allow(id, input) : await widgets.order(id, input, { here }));
}
