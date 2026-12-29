# Code rules

How code is written here, as by a senior engineer. Every line below is checked by a program. The checks run at each commit (`.githooks/`, only the files of that commit) and in CI.

- **All of it:** `npm run lint`. **One file:** `npm run lint -- src/team.js`. Once per clone: `git config core.hooksPath .githooks`.
- **Old breaks** stand in `lint/old-breaks.json`, as a number per file and rule. The list may only shrink: after repairs or moving code, run `npm run lint -- --update`.
- **Switching a rule off** in one place needs its reason in the comment: `// oxlint-disable-next-line <rule> -- <reason>`.
- **Owner:** the code reviewer. Nobody else changes these rules, `lint/`, `.oxlintrc.json` or `.githooks/`. Each fault found in a review becomes a line here and, where a program can see it, a check.

## Errors and promises

1. Wait for every promise, or handle its error. `void` only where the function catches its own errors. `no-floating-promises`, `no-misused-promises`
2. Never make an error disappear. An empty `catch` says in a comment why it does not matter. `no-empty`, `rex/silent-catch`
3. Throw `Error` objects, with a message. `only-throw-error`, `unicorn/error-message`
4. An error thrown from a `catch` carries the first one as its `cause`. `preserve-caught-error`
5. No `return` or `throw` in `finally`: it hides the real error. `no-unsafe-finally`

## Safety

6. No text put together for a shell. Start programs with a list of arguments, without `shell`. `rex/shell-text`
7. No text put together for SQL. Use `?` and pass the value beside it. `rex/sql-text`
8. No text put into the page as HTML. Use `textContent` or elements. `rex/raw-html`, `react/no-danger`
9. No `eval`, `new Function` or `javascript:` address. `no-eval`, `no-new-func`, `no-script-url`
10. A link that opens a new window has `rel="noopener"`. `react/jsx-no-target-blank`

## Size and shape

11. A file has at most 500 lines of code. `max-lines`
12. A function has at most 80 lines and 30 steps. `max-lines-per-function`, `max-statements`
13. At most 20 ways through a function. `complexity`
14. At most 4 levels deep. `max-depth`, `max-nested-callbacks`
15. At most 5 parameters; more go into an object. `max-params`
16. A line has at most 200 signs. `rex/long-line`
17. No `? :` inside another one. `no-nested-ternary`
18. Files do not import each other in a circle. `import/no-cycle`

## Clear code

19. No dead code: nothing unused, nothing that never runs. `no-unused-vars`, `no-unreachable`, `no-useless-assignment`
20. An inner name never hides an outer one. `no-shadow`
21. `const` first, `let` when it changes, never `var`. `prefer-const`, `no-var`
22. `===`, except when asking for `null`. `eqeqeq`
23. A `switch` over a fixed set names every case. `switch-exhaustiveness-check`
24. `sort()` on anything but text gets a compare function. `require-array-sort-compare`
25. An object is never written into a text as it is: it reads "[object Object]". `no-base-to-string`
26. No `any`, no `!` and no switched-off type check. `no-explicit-any`, `no-non-null-assertion`, `ban-ts-comment`
27. A rule is switched off only with its reason. `rex/disable-reason`
28. No code copied: the same 8 lines in two places become one function. `lint/new-copies.mjs` (CI)

## React

29. Hooks run at the top of a component, in the same order each time. `rules-of-hooks`
30. An effect names everything it uses. `exhaustive-deps`
31. No state set straight in an effect: work it out while drawing. `react/set-state-in-effect`
32. Drawing changes nothing and reads no clock, chance or `ref`. `react/purity`, `react/immutability`, `react/refs`
33. A list item has a lasting key, never its place in the list. `react/jsx-key`, `react/no-array-index-key`
34. A `<button>` says its type. `react/button-has-type`

## What people see

35. Every field and button has a name a screen reader can say. `label-has-associated-control`, `control-has-associated-label`
36. What can be clicked can be used with the keyboard. `click-events-have-key-events`, `interactive-supports-focus`
37. Every text has Khmer. `scripts/i18n-keys.mjs`
38. The page keeps [DESIGN-RULES.md](DESIGN-RULES.md) and [LAYOUT-RULES.md](LAYOUT-RULES.md). `scripts/design-check.mjs`

## Commits

39. No AI as an author in the commit text. `.githooks/commit-msg`
