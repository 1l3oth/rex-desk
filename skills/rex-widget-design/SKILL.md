---
name: rex-widget-design
description: Design a live widget for the right side of a chat, clear at one glance and at home in Rex Desk. How to pick the picture, the look, and the rules for every widget. Use when you make, change or restyle a widget with desk_widget.
---

# Design a widget

A widget answers one question in one glance. The person sees it from the side while they do something else. What it can show and switch, and an example, stand in the guide of `desk_widget` (action "guide").

A player, a game, a moving chart or a site you work on needs more than a widget may do: build a small page of your own, start it on this computer and show it with action "page".

## Before you draw

Say the question in one sentence, like "How long can I work without the charger?" That is the widget. Everything else stays out. Then pick the picture that is the thing itself:

| It shows | Draw |
|---|---|
| one number now | the number big, one quiet line under it |
| a part of a whole (battery, limit) | the thing being filled: a battery, a ring, a bar |
| time that runs down | a ring that empties, with the time left in it |
| how it went over days | one slim bar a day, today in the accent colour, the others quiet |
| on or off | the name and its switch in one row |
| a list | 2 lines in s, 4 in m, 10 in l, a dot in front for the state |
| nothing yet | one calm sentence that says what will stand here |

Give it one idea of its own that fits this person and this question. Keep the rest plain.

## The look

- Big: the number or the state. Quiet: one line that explains it. Nothing has the same weight as the answer.
- Colours only from `var(--ink) var(--muted) var(--accent) var(--good) var(--warn) var(--bad) var(--line) var(--fill)`: they fit every look, dark and light. Never write a colour by hand, in a page of your own neither: it would stay behind when the person changes the theme. The accent marks one thing. Good, warn and bad only when it is good, close to a limit or wrong.
- Ready to use: `.big .title .mute .small .nums .good .warn .bad`, `.row .col .apart .grow .cut`, `ul.list`, `<i class="dot on">`, `<span class="bar"><i style="--at:40"></i></span>`, `button`, `button.main`, `button.arrow`, `<button role="switch" aria-checked="true">Wi-Fi</button>`.
- What rolls, flows, fills or is picked from a few is drawn by `rex.roll`, `rex.flow`, `rex.ring`, `rex.fill` and `rex.choice`, alive in Lively and still in Calm.
- Draw the rest with SVG or CSS. Thin lines, round ends, room around it.
- It is as high as its content, up to 170 px (s), 320 px (m) or 640 px (l). s is about 140 px wide, m and l about 310.

## Rules

1. One question, one picture. A second question is a second widget.
2. No title inside (it stands above), no box in the box, no background of its own.
3. Quiet and professional: no emoji, no toy look, no drawn phone or computer around it.
4. Only what is alive moves. With `info.calm`, leave out what is only for show, but never stop what shows that something runs.
5. Never invent. A value that is missing is said in words, never shown as 0 or an empty place.
6. Texts at least 12 px, buttons at least 32 px high and with a word on them. One main button at most.
7. Nothing scrolls, nothing is cut off, no `vh`. Long names end with `.cut`.
8. The words are in the person's language, short and everyday, with room for Khmer and Korean.

## Before you show it

Look at it in your head once in s, m and l, dark and light, with a very long name, with a number of seven digits and with no data. What does not hold in one of them, leave out.
