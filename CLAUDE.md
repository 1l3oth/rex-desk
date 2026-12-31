# CLAUDE.md

<!-- BEGIN SECOND-BRAIN (managed by /broadcast-knowledge) -->
## Second Brain: read this first

The user keeps a compiled knowledge vault (a "second brain"). Use it before asking the user for context they may already have recorded.

- **Vault root:** `D:\second_brain`. Start from `D:\second_brain\wiki\index.md`.
- **This project's compiled knowledge:** `D:\second_brain\wiki\me\project\rex-desk\`.
- **How to search:** use the `brain-search` skill if it is installed. Otherwise read the index first and follow `[[wikilinks]]` to the pages; compiled pages beat raw sources.
- **When to use it:** whenever the user refers to their own projects, people, tools, preferences or plans, or gives thin context ("sync it", "the POS app", "my usual"). Search the brain first, prioritize what it says, and cite the pages. If nothing relevant is found, proceed as usual.
- **Complements, does not replace, project-local memory:** this project's own notes hold its execution history; the brain holds the user's cross-project knowledge and preferences.
<!-- END SECOND-BRAIN -->

## What this is

Rex Desk is a desktop app where a person works with AI agents: chats, group rooms, tasks, and a phone view. A Node 24 server in `src/` serves the plain JavaScript page in `public/`. `desktop/` wraps both in a Tauri app. Accounts, billing, and the phone relay are in the `rex-desk-api` repository.

**Read [docs/MAP.md](docs/MAP.md) before you search the code.** It says which file to change for each job. To go from something on screen (a screenshot, a word, a panel) to its code, read [docs/FEATURE-MAP.md](docs/FEATURE-MAP.md) first: one entry per feature with its visible words, `data-feature` id, files and tests. It is the first thing the Trace step of feature work reads.

## Commands

| To | Run |
|---|---|
| Test what you changed | `npm run test:one -- test/<file>.test.js` (more in [docs/TESTING.md](docs/TESTING.md)) |
| Lint one file | `npm run lint -- <file>` |
| Find missing Khmer | `node scripts/i18n-keys.mjs` |
| Run a separate copy | set `REX_DATA_DIR` to a test folder and `PORT` to 4318, then `npm run dev` |

## Rules

- **Map:** a change to how something works updates `docs/MAP.md` in the same commit. `test/map.test.js` fails when a file is missing. A new screen, page, panel or `ui/src/features` file also gets an entry in `docs/FEATURE-MAP.md` and a `data-feature` on its root; `test/feature-map.test.js` fails without it.
- **Code:** every change follows [docs/CODE-RULES.md](docs/CODE-RULES.md). The commit check refuses new breaks: repair the code, never get around the check (no `--no-verify`). Turn it on once per clone: `git config core.hooksPath .githooks`.
- **Comments:** write none that repeat the code. Keep one line only for a reason the code cannot show: a trap, a security reason, or an outside limit. No task numbers or history.
- **Live app:** port 4317 is the person's running Rex Desk. Never stop it, start another on it, or touch its data.
- **Packages:** a clone's `node_modules` is a link to shared packages. Never run `npm ci` or `npm install` there, and never force-remove a worktree.
- **Branches:** work on `temp/rex/<task>/<short-name>`. Changes go to `dev`, then `master` once CI on `dev` is green and the owner says push. Pushes and releases need the owner's word.
- **Commits:** stage files by name, never `git add -A`. No AI co-author lines.
- **Design:** anything a person sees: read [DESIGN.md](DESIGN.md) first. One page: the two moods Lively and Calm, a template to copy, ready parts, and `npm run look -- <file>` for the pictures. What a UI commit must say stands in [docs/DESIGN-RULES.md](docs/DESIGN-RULES.md).
- **Text:** anything a person sees goes through `t()` and has Khmer in `public/i18n/km.json`.
- **Secrets:** never in code, tests, logs, or screenshots. Temp files go on the project's drive, not C:.
