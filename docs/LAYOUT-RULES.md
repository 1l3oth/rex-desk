# Where things stand on a page

How things look stands in one place: [DESIGN.md](../DESIGN.md). Read that first. This page holds the one rule about width that is checked, and the five answers a commit gives.

## Before you build a page, screen or panel

- Look at the window around it and at the nearest page that does a similar job. Yours goes on with what is there: same head, same edges, same gaps.
- Choose by what is in it, not from habit:

| In it | Stands like |
|---|---|
| Many things to compare | the whole width, side by side |
| A list and one thing of it | list at the left, the thing at the right; what is picked stays picked |
| Settings | the sections at the left, their contents at the right |
| Long reading, or one single form | may be narrower |

- No big title in the middle with equal cards under it. No card that floats alone in an empty window.
- Things that belong together stand in one block. What is used together stands close together.
- The title and the buttons of a page stand where they stand on every other page.
- The title and the buttons of a page stand where they stand on every other page.
- When nothing that is there fits, say so before you make something new.

## The rule that is checked

Do not wrap a new page in a centered max-width container with auto side margins by default.

It is allowed for long reading, or when the page asks for one single thing. Then write `/* layout: <what it holds and why the rest stays empty> */` on the line or just above it.

## Acceptance check

A commit that changes a page, screen, panel or modal ends with a `Layout review:` block, one line for each answer.

1. Which existing page did you use as the layout reference?
2. What determines this page's width? ("A max-width container" alone is no answer.)
3. Which existing components and tokens did you reuse?
4. If you used a centered column, what content constraint justifies it?
5. Does this page look like it belongs beside its neighbors?
