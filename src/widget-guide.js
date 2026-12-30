import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { wantsText } from './widget-data.js';

const SKILL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'rex-widget-design', 'SKILL.md');
// How it should look is a built-in skill, so an agent reads the same words whether it finds the skill or the guide first.
const design = () => readFileSync(SKILL, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();

// What an agent reads before it makes a widget (desk_widget, action "guide").
export const EXAMPLE = String.raw`<style>
  .days{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;margin:10px 0 8px;text-align:center}
  .days span{display:grid;gap:3px;color:var(--muted);font-size:12px}
  .days i{height:9px;border-radius:3px;background:var(--fill)}.days i.on{background:var(--accent)}
  .days .today{color:var(--ink);font-weight:620}
</style>
<div class="row">
  <button class="arrow" id="back" aria-label="The week before">‹</button>
  <p class="grow" style="text-align:center"><b id="name"></b><br><span class="mute small" id="count"></span></p>
  <button class="arrow" id="next" aria-label="The week after">›</button>
</div>
<div class="days" id="days"></div>
<ul class="list" id="list"></ul>
<script>
  let shift = 0, tasks = [], size = 'm';
  const at = id => document.getElementById(id);
  const make = (tag, look, text = '') => { const node = document.createElement(tag); node.className = look; node.textContent = text; return node; };
  const row = task => { const li = make('li', ''); li.append(make('i', task.done ? 'dot good' : 'dot on'), make('span', 'cut grow', task.title)); return li; };
  function draw() {
    const week = rex.week(shift), done = tasks.filter(task => week.within(task.done)), open = shift ? [] : tasks.filter(task => task.state === 'in_progress');
    at('name').textContent = shift ? week.name : 'This week'; at('next').disabled = shift === 0;
    at('count').textContent = done.length + ' done' + (open.length ? ', ' + open.length + ' in work' : '');
    at('days').replaceChildren(...week.days.map(day => {
      const many = done.filter(task => rex.sameDay(task.done, day)).length;
      const box = make('span', rex.sameDay(day) ? 'today' : '', day.toLocaleDateString(document.documentElement.lang, { weekday: 'narrow' }));
      box.append(...[0, 1, 2].map(at => make('i', at < many ? 'on' : ''))); return box;
    }));
    const rows = [...open, ...done].slice(0, size === 's' ? 2 : size === 'l' ? 10 : 4);
    at('list').replaceChildren(...(rows.length ? rows.map(row) : [make('li', 'mute', 'Nothing in this week yet.')]));
  }
  at('back').onclick = () => { shift -= 1; draw(); }; at('next').onclick = () => { shift += 1; draw(); };
  rex.on((data, info) => { tasks = data.tasks.missing ? [] : data.tasks; size = info.size; draw(); });
  setInterval(draw, 60000);
</script>`;

// What a page of an agent's own needs to wear the look of Rex Desk (ui/src/side/page-look.ts tells it).
export const FOLLOW = String.raw`<style>
  /* Only until Rex Desk tells the real ones. */
  :root{--ground:#1b1e25;--ink:#e8ecf2;--muted:#9aa5b5;--accent:#5aa2ff;--good:#62d29b;--warn:#f0b03c;--bad:#f0786c;--line:#ffffff1a;--fill:#ffffff12;color-scheme:dark}
  body{margin:0;background:var(--ground);color:var(--ink)}
</style>
<script>
  addEventListener('message', ({ source, data }) => {
    if (source !== top || data?.rex !== 1 || !data.look) return;
    const root = document.documentElement;
    for (const name in data.look) root.style.setProperty('--' + name, data.look[name]);
    root.style.colorScheme = data.dark ? 'dark' : 'light';
    root.dataset.size = data.size; root.toggleAttribute('data-calm', data.calm);
  });
  top.postMessage({ rex: 1, kind: 'look' }, '*');
</script>`;

export const guide = doesText => `# A live widget for the person

A widget is one small page on the right side of your chat, under the title you give it. Rex Desk feeds it with live data and saves it with you,
so it is on the person's other computers too. The person can move, resize and remove it.

## What you hand over (desk_widget, action "make")
- title: two or three words, in the person's language, like "Tokens today".
- page: HTML with its own <style> and plain <script>. Or file: the full path of an .html file with it, handy when you change it later.
- wants: the names of the live data it needs, only those.
- does: the names of the switches it has, only those.
- size: s (half the width, about 140 px), m (about 310 px wide) or l (the same width, higher). The person can change it, so draw for all three.
- wish: what the person asked for, in their words.

## Live data: wants
${wantsText()}
A source with nothing to say is { missing: 'none' } (this computer has no battery) or { missing: 'off' } (the person turned computer control, or counting tokens, off):
say that in words, never show an empty number.
Anything else (weather, a page, a file, another tool): look it up yourself and hand it over as values with action "values"; it arrives as
data.values, with the time in data.values.at. To keep it fresh, set yourself a reminder with desk_schedule that says to do it again.

## Switches: does
${doesText}
Call rex.do only inside the handler of a press, one order for one press. The first time Rex Desk asks the person if the widget may, so do not
ask yourself. Show the new state when the answer is ok, not before.

## In the page
- rex.on((data, info) => …) runs at once and again whenever something changed. Draw everything from data each time. info: { size (s, m or l),
  calm (the person wants no motion that is only for show), computer (its name) }.
- const { ok, why } = await rex.do('quiet', 25). why: "no" (the person said no), "press" (nobody pressed anything), "here" (only at the
  computer itself), "off", "often", "failed".
- rex.write('…') puts one short line (at most 300 characters) into the message box of the chat; the person sends it.
- rex.num(1234.5, 1), rex.short(1284530) → 1.3M, rex.time(iso), rex.date(iso), rex.left(iso or minutes) → 2 hr 5 min, rex.sameDay(a, b) (without b: today).
- rex.week(-1) → { name, days (7 dates), from, to, within(iso) }: week 0 is the week of today and moves on by itself.
- For what runs without new data (a countdown, "today") use setInterval. Never write a number, a date or a week into the page by hand.
- There is no internet, no storage, no links, no alert(), no other script or font.
- Names and titles come from outside: put them in with textContent, never with innerHTML.

${design()}

## A page that already runs on this computer
A locked widget is enough for numbers, lists and switches. For more (a player, a game, a moving chart, the site you work on), build a small page
of your own, start it on this computer on a fixed port, and show it with action "page": address (http://127.0.0.1:5173/), title and size.
Scripts, storage, fetch, event streams and full screen work in it, and it may reload itself. It runs in the block
with sound and full click, and the person can make it bigger. Once per address they are asked there; you cannot answer. Keep one address:
another one asks again. Action "read" says ask, no, off (nothing answers there), refuses (it forbids being shown in a frame) or on.
Its layout must fit 270 to 500 px of width; it is 170 (s) or 340 px (m) high, and l takes the height of the panel.

## Lively and Calm
Rex Desk is glass, light and movement in Lively, flat and still in Calm. These draw both, so use them instead of moving things yourself.
Call them each time you draw; the node is an empty element of yours.
- rex.roll(node, rex.num(12840)): a number whose digits roll to the next one.
- rex.flow(node, [3, 8, 5]): a line with a light that runs along it. With a function instead of a list (() => 0.4, 0 to 1) it asks twice a second
  and flows on: for something that is live. Calm: bars.
- rex.ring(node, 0.6, { going: true }): 60 short lines around what stands in the node; going: a light runs around it.
- rex.fill(0.8, { tone: 'good', going: true }): the whole pane fills up behind your widget (good, warn, bad or accent). rex.fill(null) empties it.
- rex.choice(node, [['week', 'Week'], ['month', 'Month']], 'week', value => { … }): one of a few, on a sunk track with a drop of glass that slides.
- class="sheet", "well" and "drop": raised, sunk and picked glass. A button is glass already.

## Follow the theme
The person changes the theme, light or dark and Calm at any time, and the right side changes with it at once. So never write a colour by hand
(#…, rgb(), white): only the names above, and for a tint color-mix(in srgb, var(--accent) 20%, transparent).
- A widget has the names already; rex.on runs again at every change.
- A page of your own (action "page") gets them when it listens. Paste this into its head; --ground is the colour it stands on:
\`\`\`html
${FOLLOW}
\`\`\`
- With [data-calm] leave out what moves only for show; [data-size=s] is the small one; data.lang is the person's language.
- A canvas does not know var(): read getComputedStyle(document.documentElement).getPropertyValue('--ink') each time you draw.

## Afterwards
Call desk_widget with action "read" and its id after a few seconds, repair what stands in wentWrong, then tell the person in one line what it
shows and what they can press. When they want it different, use action "change" on the same widget, never a second one.

## An example: tasks of the week (wants: ["tasks"])
\`\`\`html
${EXAMPLE}
\`\`\`
`;
