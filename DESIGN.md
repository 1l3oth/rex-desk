# How Rex Desk looks

Read this page before you make anything a person sees. It is enough for most work.

1. A room where your agents work: you see at one glance who works, who waits for you, who sleeps.
2. Quiet and clear like a good desktop app. One thing is the loudest, everything else steps back.
3. It wears the person's theme, light, language and mood, always and at once.

## Two moods

The person picks one in Settings. Build every screen for both. In code: `html[data-calm=on]`, `useCalm()`.

| | Lively | Calm | The same in both |
|---|---|---|---|
| Surfaces | panes of glass, a shine at the top, a soft shadow | flat blocks with a hair line | place, size, corners |
| Agents | real faces behind a glass desk | the same faces in plain rows | names, order, ring, moon |
| Light | on the edge of a block that works, over the words of what is being done | none | the accent colour |
| Numbers | digits roll to the new one | the new one is simply there | size and place |
| What is picked | a drop of glass slides under it | the mark jumps at once | words, order |
| Now | a flowing line, a ring at the point | a slow blinking point | title, time, steps |
| Pointer on it | light on the glass follows | a flat, slightly stronger ground | light is gone when the pointer is |
| Keeps moving | everything that works or loads | everything that works or loads | ring, three dots, loading |

**The rule:** Lively and Calm differ at one glance. Place, size, order and words never differ. In Calm nothing moves for show, but what loads or works always moves.
On a phone (760 px and less) both moods are plain: no glass, no desk. The parts below do all of this by themselves.

## What do you build?

Copy the template, it works in both moods, every theme and on the phone already. All parts come from one import: `ui/src/design/index.ts`. Need a part that is not in it? Say so, do not draw your own.
The templates stand in `ui/src/design/templates/`.

| You build | Copy | Parts in it | Nearest real screen |
|---|---|---|---|
| A page | `page.template.tsx` | `Page` with `Block`, `Rows`, `Row`, `Face` | Your AIs: `ui/src/features/ais/page.tsx` |
| A panel, a group of settings | `panel.template.tsx` | `Block` with `TextField`, `Choice`, `SwitchLine`, `TimeLine` | an agent's page: `ui/src/features/agents/page.tsx` |
| A block on the right side | `side-block.template.tsx` | `Block` with `Rows`, `BigNumber`, `Steps`, `Working`, `AgentDesk` | `ui/src/side/blocks/` |
| A popup at a button | `popup.template.tsx` | `PopupButton` with `SwitchLine`, `TimeLine`, `Choice` | Style of a block: `ui/src/side/style-rows.tsx` |
| A menu | `menu.template.tsx` | `Menu` | the sort menu: `ui/src/components/tasks/` |
| A question to the person | `question.template.tsx` | `if (await ask({ title, yes })) ...` | deleting a chat |
| Something to pick on a phone | `phone-sheet.template.tsx` | `PopupButton` with `Rows` | adding agents to a group |
| Nothing there, loading, went wrong | in every template | `Empty` (`whole` on a page), `Loading`, `Problem` | first visit of Tasks |

## Six steps

1. Say in one sentence what the person must see first. That is the loudest thing.
2. Copy the template to where your file will live. Look whether the app has this already: one feature, one place.
3. Fill it with ready parts, no colour, corner or shadow of your own. Every word through `t()`, and its Khmer in `public/i18n/km.json` and Korean in `ko.json` belong to your change.
4. Check it with one command: `npm run look -- path/to/your-file.tsx side`. The last word says where it stands: `page`, `panel`, `side` or `over` (a popup, a menu, a question). It names what breaks a rule and which words have no Khmer or Korean, and makes two pictures. Nothing is finished without it. It takes about a minute, and touches neither the running app nor its data.
5. Open both pictures. They show your default component, or every state when you export `examples` like the templates, at its place in the app: Lively, Calm, dark, light, phone, Khmer, empty, loading, very long names.
6. Answer the ten questions the command prints, the last one honestly: would a stranger think it was always there? One "no" means back to 3.

## Ten rules that are never broken

1. Use the whole window. Never a small column in the middle of an empty one.
2. One thing is the loudest. One main button on a page or in a popup, never two.
3. Every button has a word. Only send, microphone, plus and close may be a picture alone. At least 32 px high.
4. Never crowded: no button that squeezes a text, no button as wide as the phone.
5. Only named colours. No bright white page, not in the light themes either.
6. An agent has its real face, never a circle with letters. No emoji, no cartoon, nothing that bounces.
7. What works or loads always moves, at the screen's full rate, and only by `transform` and `opacity`.
8. What stands over other words has a closed ground: no text shines through.
9. A question is one short sentence with its buttons in view. When something gets lost, "Go back" stands first and is the main one. The X always closes.
10. When you redesign, first list everything the old screen could do, and show where each thing stands now.

Examples show Rex Agent, App Agent, Code Reviewer and Release Agent, never a shop, a customer or real people. Words are neutral for every AI. Say a thing once: in a popup called "Sound" the switch is called "On".

## Open only when needed

- [docs/design/PARTS.md](docs/design/PARTS.md): every part, when, when not, and the lines to copy
- [docs/design/TASTE.md](docs/design/TASTE.md): pairs of wrong and right
- [docs/design/NAMES.md](docs/design/NAMES.md): colours, sizes and glass by name, for something that is no part
- [docs/design/MOVES.md](docs/design/MOVES.md): what moves, in Lively and in Calm
- A loose drawing or report in our look: `npm run kit -- my-folder`, then copy its `start.html`
- See every part, Lively beside Calm: `node scripts/design/build.mjs`, then open `.look/living.html`
- What the checks look at, and what a commit says: [docs/DESIGN-RULES.md](docs/DESIGN-RULES.md), [docs/LAYOUT-RULES.md](docs/LAYOUT-RULES.md)
