# The names

Made by `node scripts/design/names.mjs` out of the real styles; do not write in it by hand.
The values are those of the theme Midnight; other themes have their own, so write the name, never the value.

The parts wear all of this already. You need a name only for something that is no part.

## Colours

Everywhere. They follow the theme and the light at once.

| Name | For | Dark | Light |
|---|---|---|---|
| `var(--ink)` | words | `#e6e8eb` | `#1f2328` |
| `var(--muted)` | quiet words, a time, a hint | `#9aa3b1` | `#59636e` |
| `var(--accent)` | the one main button, what is picked, what works | `#5aa2ff` | `#0969da` |
| `var(--accent-ink)` | words on the accent | `#0b1220` | `#fff` |
| `var(--good)` | done, in order | `#3fb950` | `#1a7f37` |
| `var(--warn)` | look here, it waits for you | `#d29922` | `#9a6700` |
| `var(--bad)` | wrong, or takes something away | `#f85149` | `#cf222e` |
| `var(--line)` | a hair line | `rgba(255,255,255,.115)` | `rgba(24,36,60,.13)` |
| `var(--canvas)` | behind the whole window | `#0a0c12` | `#e9eef7` |
| `var(--panel)` | the ground of a page or a side | made of several | made of several |
| `var(--raised)` | something that stands on a panel | made of several | made of several |
| `var(--solid)` | a closed ground, for what stands over words | `#1b1e25` | `#fff` |
| `var(--mine)` | what the person wrote | `rgba(90,162,255,.24)` | `rgba(9,105,218,.16)` |

## Glass

Only on the left side, the right side, in `Blocks` and in popups. In Calm the first six turn flat by themselves; for the rest take the parts.

| Name | For | Dark | Light |
|---|---|---|---|
| `var(--sheet)` | a button on glass | made of several | made of several |
| `var(--sheet-edge)` | its edge | made of several | made of several |
| `var(--drop)` | what is picked, or under the pointer | made of several | made of several |
| `var(--drop-edge)` | its edge | made of several | made of several |
| `var(--well)` | something sunk in: a field, the track of a choice | `rgba(3,5,10,.34)` | `color-mix(in srgb,#1f2328 7%,transparent)` |
| `var(--well-edge)` | its edge | made of several | `inset 0 1px 3px color-mix(in srgb,#1f2328 12%,transparent)` |
| `var(--board)` | the ground under the desks | `color-mix(in srgb,#e6e8eb 27%,#1b1e25)` | `color-mix(in srgb,#1f2328 15%,#fff)` |
| `var(--pane-body)` | a pane of glass | made of several | made of several |
| `var(--pane-shine)` | the light at its top | made of several | made of several |
| `var(--pane-edge)` | its edge when it floats | made of several | made of several |
| `var(--pane-low)` | its edge and shadow when it lies | made of several | made of several |
| `var(--busy)` | the words of what works | `color-mix(in srgb,#5aa2ff 62%,#e6e8eb)` | `color-mix(in srgb,#0969da 78%,#1f2328)` |
| `var(--ask)` | the words of what waits for the person | `color-mix(in srgb,#d29922 78%,#e6e8eb)` | `color-mix(in srgb,#9a6700 62%,#1f2328)` |
| `var(--ball)` | a round place that is taken | made of several | made of several |
| `var(--ball-glow)` | the light around it | made of several | made of several |

## Small controls

Buttons, fields and lists; the parts use them.

| Name | For | Dark | Light |
|---|---|---|---|
| `var(--ctl-fill)` | a plain button | `color-mix(in srgb, #e6e8eb 8%, transparent)` | `color-mix(in srgb, #1f2328 8%, transparent)` |
| `var(--ctl-over)` | the same under the pointer | `color-mix(in srgb, #e6e8eb 13%, transparent)` | `color-mix(in srgb, #1f2328 13%, transparent)` |
| `var(--ctl-hair)` | the line between two rows | `color-mix(in srgb, #e6e8eb 9%, transparent)` | `color-mix(in srgb, #1f2328 9%, transparent)` |
| `var(--ctl-h)` | how high a button is | `32px` | the same |

## Letters

| Name | For | Dark | Light |
|---|---|---|---|
| `var(--text-xs)` | the smallest there is | `12px` | the same |
| `var(--text-sm)` | a second line | `13px` | the same |
| `var(--text-md)` | text | `14px` | the same |
| `var(--text-lg)` | a title | `16px` | the same |
| `var(--text-xl)` | the title of an empty page | `20px` | the same |
| `var(--sans)` | all words | made of several | the same |
| `var(--mono)` | code and paths | `"Cascadia Code",Consolas,monospace` | the same |

## Space

Between things and around them.

| Name | For | Dark | Light |
|---|---|---|---|
| `var(--space-1)` | inside one thing | `4px` | the same |
| `var(--space-2)` | between things that belong together | `8px` | the same |
| `var(--space-3)` | inside a block | `12px` | the same |
| `var(--space-4)` | between blocks | `16px` | the same |
| `var(--space-5)` | a page at its top | `20px` | the same |
| `var(--space-6)` | between groups | `24px` | the same |
| `var(--space-8)` | around something that stands alone | `32px` | the same |

## Corners

| Name | For | Dark | Light |
|---|---|---|---|
| `var(--radius-sm)` | a row in a menu | `6px` | the same |
| `var(--radius)` | a button | `8px` | the same |
| `var(--radius-lg)` | a block | `14px` | the same |
| `var(--radius-full)` | a pill or a point | `999px` | the same |

## Movement

See [MOVES.md](MOVES.md).

| Name | For | Dark | Light |
|---|---|---|---|
| `var(--fast)` | under the pointer | `.12s` | the same |
| `var(--normal)` | something opens | `.2s` | the same |
| `var(--slow)` | something slides | `.36s` | the same |
| `var(--ease)` | how it runs | `cubic-bezier(.2, .7, .2, 1)` | the same |
| `var(--spring)` | a drop that arrives | `cubic-bezier(.3,1.4,.45,1)` | the same |
