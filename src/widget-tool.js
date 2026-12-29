import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { WANTS } from './widget-data.js';
import { guide } from './widget-guide.js';
import { PAGE } from './live-pages.js';
import { DOES, WIDGET, doesText } from './widgets.js';

const ABOUT = 'Live widgets on the right side of your chat: small pages you make when the person asks for one ("a widget for my battery", "a focus timer", '
  + '"my tasks of this week"). guide: read it first. make: a new one. change: one of yours. values: new numbers you looked up. read: your widgets, and what went wrong in one. '
  + 'page: a web page that runs on this computer (a small one you built, a dev server), shown there live: only its address and a title, no guide needed.';

// A page from a file: to change three lines of it is easier than to send it whole again.
function pageFrom(file) {
  if (!path.isAbsolute(file) || !/\.html?$/i.test(file)) throw new Error('Give the full path of an .html file.');
  const found = statSync(file, { throwIfNoEntry: false });
  if (!found?.isFile()) throw new Error('That file is not there.');
  if (found.size > WIDGET.page) throw new Error(`The page is too big: ${WIDGET.page / 1000} KB at most.`);
  return readFileSync(file, 'utf8');
}

// A page that runs somewhere is asked for too: whether the person allowed it, and whether it answers.
async function readAll(desk, me, id) {
  const pages = await desk.livePages.read(me), page = id && pages.find(one => one.id === id);
  return page || { ...desk.widgets.read(me, id), ...(id || !pages.length ? {} : { pages }) };
}

/** The tool agents make their widgets with; caller says which agent is asking. */
export function widgetTool(tool, desk, caller) {
  tool('desk_widget', ABOUT, {
    action: z.enum(['guide', 'make', 'change', 'values', 'read', 'page']).default('guide'),
    id: z.string().max(20).optional().describe('Which widget, for change, values and read; for page: the one that gets another address.'),
    title: z.string().max(WIDGET.title).optional().describe('Two or three words that stand above it.'),
    page: z.string().max(WIDGET.page).optional().describe('Its HTML, as the guide says.'), file: z.string().max(1000).optional().describe('Or the full path of an .html file with it.'),
    wants: z.array(z.enum(WANTS)).optional().describe('Live data it gets.'), does: z.array(z.enum(DOES)).optional().describe('Switches it has.'),
    size: z.enum(['s', 'm', 'l']).optional(), wish: z.string().max(WIDGET.wish).optional().describe('What the person asked for.'),
    address: z.string().max(PAGE.address).optional().describe('For page: http://127.0.0.1 or http://localhost, with its port.'),
    values: z.record(z.any()).optional().describe('Names with numbers or texts you looked up.'),
  }, ({ action, file, ...input }) => {
    if (action === 'guide') return { guide: guide(doesText()) };
    const me = caller();
    if (!me || !desk.store.get('specialist', me)) throw new Error('Only an agent with a chat of its own has a right side.');
    if (action === 'page') return desk.livePages.show(me, input);
    if (action === 'read') return readAll(desk, me, input.id);
    if (action === 'values') return desk.widgets.values(me, input);
    if (file) input.page = pageFrom(file);
    return desk.widgets[action](me, input);
  });
}
