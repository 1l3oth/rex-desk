# Testing

Run only the files your change touches. GitHub CI runs everything on every push to `dev`, `release`, `hotfix`, and `master`.

There a test file that failed runs once more by itself (`test/twice.mjs`, at most four files). Red twice stays red. A test that needed the second try stands in the summary of the run under "Needed a second try": repair it, it is hasty or has found a fault that shows only sometimes.

| To run | Command |
|---|---|
| One or more test files | `npm run test:one -- test/team.test.js test/waits.test.js` |
| The browser tests of your change, twice on a slowed page: before you hand in | `npm run test:slow` |
| One test by name | `npm run test:one -- --test-name-pattern="part of the name" test/team.test.js` |
| Which tests a change can break | `node lint/tests-for.mjs <from>..<to>` (nothing behind it: what is not committed yet) |
| Lint | `npm run lint`, or `npm run lint -- src/team.js` for one file (rules: [CODE-RULES.md](CODE-RULES.md)) |
| Everything (slow, leave it to CI) | `npm test`, then `npm run test:browser` |

`test/outside-locked-real.test.js` (the locked talk on the installed Claude Code and Codex, against a pretend model) skips unless `LOCKED_REAL=1` is set; run it after a change to `src/outside/talk.js`, the locked parts of the two runners, or a new version of either program.

Never run a test file without `test/setup-tmp.js`, which both scripts load. It gives each file its own temp folder and clears the live desk's `REX_*` settings. Without it a test can copy the whole checkout to the temp drive.

## Find the test for your change

Most tests are named after the file they cover: `src/waits.js` has `test/waits.test.js`. Otherwise search for the file name in `test/`. These areas have names that are harder to guess:

| Area | Tests |
|---|---|
| Server start and the main desk | `core`, `runtime`, `app-session` |
| Team handoffs | `team`, `team-reports`, `handed-job-card`, `task-session` |
| Playbook steps and lanes | `playbook-steps`, `step-signals`, `stuck-steps`, `task-order`, `task-graph` |
| Clones | `clone-close`, `shadow-clone`, `shadow-clone-slots`, `shadow-clone-approve`, `shadow-clone-peers` |
| Fresh start and long chats | `handoff`, `fresh-restart-message`, `long-chat` |
| MCP sign-in | `mcp-signin` and every `mcp-signin-*`, `mcp-bridge`, `mcp-pinned` |
| Two computers | `peers`, `shared-chat`, `peer-files` |
| Phone | `phone-relay`, `webpush-phone`, `webpush-presence`, `service-worker` |
| Khmer text | `i18n` |
| Code map | `map` |

## Shared setup

Do not copy the start of another test. Take it from here:

- `test/test-desk.js`: a throwaway folder (`testFolder`), a shop project, desktop and phone sizes, two ready chats, and a stand-in between the page and the desk.
- `test/test-browser.js`: a desk with a browser, or an iPhone page through the relay. A file that opens a browser imports this or `playwright` itself, so it waits for its turn.
- `test/helpers.js`: the settings chip, model lists and a stand-in relay.

## Slow or flaky

- A file that uses `playwright` starts a real browser. They take turns on one computer, so one can wait minutes. Run it alone.
- `settings-autosave` ("slow first save") and `shadow-clone` sometimes fail on a busy computer. Rerun once before you blame your change.
- Some tests read the source as text. If one fails after a rename, read what it looks for.

Never change or delete a test to make it pass. Change it only when the behavior it checks is meant to change.

## Phone relay, end to end

Unit tests cover frames and pairing. The full path needs the live relay: start the desk, sign in, open `app.rexdesk.dev` at phone size with the same account, and check that the desk opens and a reply arrives. If you make a test account, remove it and its plan afterwards.

## The installed app, on GitHub's machines

Never build or open the desktop app here for a check. Run the **Desktop installers** workflow from your branch with channel `none`: it builds, installs and clicks through the app on Windows, Linux and Mac, and ships nothing.

When it ends, whoever started it runs `node scripts/click-app/report.mjs <run number> <new folder>` and posts the lines and `result.html` in the chat. If GitHub had no free Mac, the Mac says "not tested": use **Re-run failed jobs**, and never report it as passed. "Picture not read" means the window had the text but the reader did not find it in the picture: open that picture and look.
