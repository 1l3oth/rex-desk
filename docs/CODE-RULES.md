# Code rules

How code is written here, as by a senior engineer. A program checks every line below except those under "Look yourself". The checks run at each commit (`.githooks/`, only the files of that commit) and in CI.

- **All of it:** `npm run lint`. **One file:** `npm run lint -- src/team.js`. Once per clone: `git config core.hooksPath .githooks`.
- **Old breaks** stand in `lint/old-breaks.json`, as a number per file and rule. The list may only shrink: after repairs or moving code, run `npm run lint -- --update`.
- **Switching a rule off** in one place needs its reason in the comment: `// oxlint-disable-next-line <rule> -- <reason>`.
- **Which tests to run:** `node lint/tests-for.mjs <from>..<to>` names every test that reads a changed file as text, holds a sentence from the changed code or imports the file. Run those before you hand in and before a push.
- **Owner:** the code reviewer. Nobody else changes these rules, `lint/`, `.oxlintrc.json` or `.githooks/`. Each fault found in a review becomes a line here and, where a program can see it, a check.

## Errors and promises

1. Wait for every promise, or handle its error. `void` only where the function catches its own errors. `no-floating-promises`, `no-misused-promises`
2. Never make an error disappear. An empty `catch` says in a comment why it does not matter. `no-empty`, `rex/silent-catch`
3. Throw `Error` objects with a message; one thrown from a `catch` carries the first one as its `cause`. `only-throw-error`, `unicorn/error-message`, `preserve-caught-error`
4. No `return` or `throw` in `finally`: it hides the real error. `no-unsafe-finally`
5. A call to another server has a time limit for the whole answer. `rex/call-limit`

## Safety

6. No text put together for a shell. Start programs with a list of arguments, without `shell`. `rex/shell-text`
7. No text put together for SQL. Use `?` and pass the value beside it. `rex/sql-text`
8. No text put into the page as HTML. Use `textContent` or elements. `rex/raw-html`, `react/no-danger`
9. No `eval`, `new Function` or `javascript:` address. `no-eval`, `no-new-func`, `no-script-url`
10. An address from outside opens through one function that looks where it goes, and with `rel="noopener"`. `rex/open-address`, `react/jsx-no-target-blank`
11. A program is ended by its number only after a look that it is still the same one. `rex/end-by-number`

## Size and shape

12. A file has at most 500 lines of code. `max-lines`
13. A function has at most 80 lines, 30 steps and 20 ways through it. `max-lines-per-function`, `max-statements`, `complexity`
14. At most 4 levels deep. `max-depth`, `max-nested-callbacks`
15. At most 5 parameters; more go into an object. `max-params`
16. A line has at most 200 signs. `rex/long-line`
17. No `? :` inside another one. `no-nested-ternary`
18. Files do not import each other in a circle. `import/no-cycle`

## Clear code

19. No dead code: nothing unused, nothing that never runs. `no-unused-vars`, `no-unreachable`, `no-useless-assignment`
20. An inner name never hides an outer one. `no-shadow`
21. `const` first, `let` when it changes, never `var`; `===`, except when asking for `null`. `prefer-const`, `no-var`, `eqeqeq`
22. A `switch` over a fixed set names every case. `switch-exhaustiveness-check`
23. `sort()` on anything but text gets a compare function. `require-array-sort-compare`
24. An object is never written into a text as it is: it reads "[object Object]". `no-base-to-string`
25. No `any`, no `!` and no switched-off type check. `no-explicit-any`, `no-non-null-assertion`, `ban-ts-comment`
26. A rule is switched off only with its reason. `rex/disable-reason`
27. No code copied: the same 8 lines in two places become one function. `lint/new-copies.mjs` (CI)

## React

28. Hooks run at the top of a component, in the same order each time. `rules-of-hooks`
29. An effect names everything it uses. `exhaustive-deps`
30. No state set straight in an effect: work it out while drawing. `react/set-state-in-effect`
31. Drawing changes nothing and reads no clock, chance or `ref`. `react/purity`, `react/immutability`, `react/refs`
32. A list item has a lasting key, never its place in the list. `react/jsx-key`, `react/no-array-index-key`
33. A `<button>` says its type. `react/button-has-type`

## What people see

34. A screen reader can say the name of every field and button, and the keyboard can use them. `label-has-associated-control`, `control-has-associated-label`, `click-events-have-key-events`, `interactive-supports-focus`
35. Every text of the app has Khmer in `public/i18n/km.json`, written without unseen signs: the browser breaks the lines by itself. Text a person or an agent wrote is never cleaned of them. `scripts/i18n-keys.mjs`, `test/i18n.test.js`, `rex/khmer-signs`
36. The page keeps [DESIGN-RULES.md](DESIGN-RULES.md) and [LAYOUT-RULES.md](LAYOUT-RULES.md). `scripts/design-check.mjs`. A style of the design parts names a `ds-` class, so it changes nothing else. A style with `:has()` before its last part ends in a class: else every change on the page costs the whole page. A picture (`url(...)`) never stands in a variable: the browser draws it again at every change. `test/style-speed.test.js`

## Commits and tests

37. No AI as an author in the commit text. `.githooks/commit-msg`
38. A commit holds every file it imports, so it can be tested alone. `lint/imports.mjs`
39. A test never fails because the computer is busy: no time limit under a second, and after a press or a change it waits for what the page shows, then checks (`becomes` in `test/becomes.js`). `rex/tight-clock`, `rex/hasty-read`

## Look yourself

No program can see these. Each one was a fault here.

40. After every `await` look again: the person may have stopped, answered, signed out or gone to another chat meanwhile.
41. Take away the old one (a file, a key, a message, a mark) only when the new one is there or the work is done.
42. Messages are read in the order they were written, each once: also after a stop, a limit, a restart or a change of AI.
43. What cannot be sent goes to the back of the line and waits longer each time. One bad item never holds up the others.
44. Nothing a person typed is lost: ask before a window is closed, emptied or loaded anew.
45. A question names the real thing and shows it whole: the real site, the whole command, the file that really runs.
