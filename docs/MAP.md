# Code map

Find the job in the first table, open that file, and search for the name given. Each file appears once in the lists below. `test/map.test.js` fails when a code file is missing here.

## Where do I change X

| To change | Start in |
|---|---|
| An agent tool (`desk_*`) | `src/mcp.js` `createMcp`; less-used tools are hidden behind `DEFERRED_TOOLS`, and tools a role can never use behind `ROLE_DEFERRED` |
| An HTTP route (`/api/...`) | `src/server.js` `createApp`; search for the path |
| The prompt an agent gets | `src/coordinator.js` `prompt`, `taskPrompt`; standing rules in `src/specialists.js`; clones in `src/shadow-clone.js` `prompt` |
| What happens during or after a turn | `src/coordinator.js` `execute` |
| Handing a task to another agent, or its report back | `src/team.js` `delegate`, `turnEnded`, `finish`, `deliver` |
| Playbook steps or their default text | `src/memory.js` `PLAYBOOK_TRACKS`; moves in `src/coordinator.js` `applyStepSignal` |
| Task fields, numbers, or lane order | `src/local-tasks.js`; checks in `src/task-order.js` `orderPlan` |
| Clone limits, folders, or merge back | `src/shadow-clone.js` `ShadowClones`; a finished one goes with `src/clone-close.js` |
| The message box | `ui/src/components/chat/composer.tsx` (drafts are kept per chat in the tab's session storage); its settings chip (AI, model, effort, permission) is `ui/src/components/chat/settings-chip.tsx`, its context ring `ui/src/components/chat/context-ring.tsx` |
| Live updates in open pages | `src/server.js` `notify` sends `change` on `/api/events` (with the chat's `runId` for a new message, `babysit` when Babysit changed); `ui/src/lib/query.ts` `listenForChanges` refetches |
| Which chat opens on start or reload, and its scroll place | `ui/src/lib/last-chat.ts`; read in `ui/src/routes/index.tsx` and `ui/src/lib/follow-end.ts` |
| AI accounts showing at once, then checked | `ui/src/classic/tour-ai.tsx` `seedTourAi`, `loadTourAi`; the page "Your AIs" in `ui/src/features/ais/data.ts` and `left.tsx` |
| What an agent is doing now (chat, sidebar, island, `desk_team`) | `src/coordinator.js` `liveStatus` (from `setActivity`, kept in memory and laid over the runs in `snapshot` and the chat copy, never saved on the run, and open waits; Claude's `agent-step` in `src/runners.js` reports a step as it starts); drawn with `nowText` in `ui/src/classic/rail.tsx` |
| How a message looks | `ui/src/lib/markdown.ts` for text, `ui/src/components/chat/work.tsx` for the line of an agent at work and its steps (drawn by `ui/src/design/line` with `public/work-line.css`; words in `ui/src/lib/tool-line.ts`), `public/chat.css` for style |
| The sentence that says what an agent does now, in every place | `doingLine` and `stepOf` in `src/doing-line.js` make it, `sentenceOf` in `src/coordinator.js` keeps the live one, `doingText` in `ui/src/lib/tool-line.ts` shows it in the person's language; keys, passwords and addresses are cut by `clean` in `src/doing-line.js` with `src/hide-secrets.js` |
| How any screen should look (rules every UI change follows) | `docs/DESIGN-RULES.md`, and for pages, screens, panels and modals `docs/LAYOUT-RULES.md`; tokens in `public/chat.css` `:root`; checked by `scripts/design-check.mjs` (known older breaks in `test/design-allowlist.json`) |
| The window for a new agent | `ui/src/features/new-agent/window.tsx`; who stands in it `team.ts`, what own words ask for `own-words.ts` |
| A Settings page | `ui/src/features/settings/dialog.tsx` (frame, autosave) and one `tab-*.tsx` file per tab; a page inside a tab goes in `PAGES` there and is built on `inner.tsx` |
| Needs you | `ui/src/components/tasks/inbox.tsx` (the desk and the line), `desk-asks.tsx` (each kind of question), `desk-outside.tsx` (questions of another AI, and of an own agent that read outside words) with `outside-changes.tsx` (what its task changed, lines compared by `ui/src/lib/line-diff.ts`), `desk-sheet.tsx` (question, tiles, box, the number keys; `hand` marks an answer they never press), `desk-pictures.tsx`; answers wait for Undo in `ui/src/lib/held.ts`; questions start in `src/coordinator.js` `ask`, `answer`; each question's notice (`src/notify.js`) opens that question, and an answered one shows its outcome (`settledEntry` in `ui/src/lib/inbox.ts`) |
| The owner's name in rooms | `Desk.personName` in `src/coordinator.js` (account name, else the name in Settings); used by `src/rooms.js` prompts and the room member list |
| A pull request already open | `publishChecks` in `src/coordinator.js` asks GitHub (`pullRequestState`); a merged or closed one makes way for a new one. `publish` pushes to an open one, also one opened outside Rex Desk (`openPullRequest`), and returns its link |
| Babysit | `ui/src/features/pages/babysit.tsx` the page, `ui/src/components/chat/babysit.tsx` the picker and the pill in the chat head (`head.tsx` `pill`); looks in `ui/src/styles/babysit.css`; `src/babysit.js` `dashboard` and `view` give the data |
| Tasks pages in the new look | `ui/src/components/tasks/`: `list.tsx` List and who is working, `filter.tsx` the Filter menu, `lanes.tsx` Lanes and Tree, `task.tsx` task page, `activity.tsx` its line of time; looks in `ui/src/styles/tasks.css`; data in `ui/src/lib/tasks.ts`, edits in `ui/src/lib/task-actions.ts` |
| Sidebar | `ui/src/classic/rail.tsx` puts it together (and draws the phone list); the desks in `desks.tsx`, the meetings in `meetings.tsx`, places, tabs, + and tools in `rail-bar.tsx`, one row in `rows.tsx`, all in `ui/src/classic`; who sits where and how big in `ui/src/lib/desks.ts`; styles in `public/sidebar.css`; the menus of an agent, a group and a room in `ui/src/components/groups.tsx` (wired in `ui/src/classic/live.ts`) |
| UI text or Khmer | `t('English text')` in the page, Khmer in `public/i18n/km.json`; run `node scripts/i18n-keys.mjs` |
| Colors and themes | `public/themes.css`, `public/theme.js` |
| Calm (plain lists and a still background; what loads or works keeps moving) | saved in `public/theme.js`, which also tells the other open windows; `ui/src/lib/calm.ts` answers it: `useCalm` for a list, `still` and `onStill` for anything that moves for show, `less` when the computer asks for less motion; `ui/src/lib/rest.ts` holds every endless animation when nobody can see it; style at the end of `public/sidebar.css` |
| A connector in the catalog | `public/connectors/catalog.json`; saving in `src/connector-catalog.js` |
| MCP connector sign-in | `src/mcp-signin.js` `start`, `renew` |
| Notifications | `src/notify.js` `Notifier`; phone push in `src/webpush.js` and `public/sw.js` |
| Models or efforts offered | `src/choices.js`, plus the file of that AI. Never write a model name in code: each AI's list is asked for at start, daily and after an update (`refreshModels` in `src/coordinator.js`); `scripts/model-ids-check.mjs` fails on a fixed one. Every place that picks a model uses `ui/src/components/model-pick.tsx` |
| Keeping Claude Code, Codex and Gemini updated | `src/cli-updates.js`; its version line in Settings is `CliVersion` in `ui/src/classic/tour-ai.tsx` |
| Stored records or settings | `src/store.js` |
| What syncs to the cloud | `src/turso.js` `shared`, `enqueue` |
| Plans and prices | The other repository, `rex-desk-api/src/billing.ts`; the desk only shows them |

## Flows

**Agent turn.** `ui/src/components/chat/composer.tsx` sends the message to `src/server.js`. `Desk.say` in `src/coordinator.js` queues it, and `Desk.execute` runs the turn. The runner depends on the AI: `src/runners.js` (Claude Code), `src/codex.js`, `src/antigravity.js` (Gemini), or `src/local-runner.js`. `src/hosts.js` can run it in its own process (`src/agent-host.js`) so it survives a restart. When the turn ends, `execute` calls `waits.turnEnded` and `team.turnEnded`.

**Fresh start.** `Desk.freshStart` writes the handoff file with `handoffFacts`, then starts a new session. `compactSweep` and `compactAtLimit` compact a long chat in place. A Claude turn that fails with "No conversation found" gets one fresh start and its message is sent again; before that, `carrySession` (agents.js) brings the conversation from the account where it was written last, as one file under two names (a copy on another drive; an older talk stays beside it as `.older`), or from an old working folder name after the data folder moved.

**Team task.** The tool `desk_team_task` in `src/mcp.js` calls `Team.delegate`. `startNext` and `workerTurn` start the worker. `turnEnded` then `finish` store the result, and `deliver` starts a turn in the chat the manager gave it from.

**Playbook step.** `Desk.applyStepSignal` moves a step when tests pass, the person answers, a push goes out, or a handoff lands. `stepByOwner` and `reviewVerdict` serve `desk_step`.

**Waits and jobs.** `desk_wait` and `desk_job` reach `Waits` in `src/waits.js`. `check` looks on a timer and `wake` starts the next turn.

**Shadow clone.** `ShadowClones.clone` makes a worktree (`worktree`, `linkPackages`), `prompt` briefs the clone, and `bringBack` merges its commits. `src/link-guard.js` `safeRemoveWorktree` removes the `node_modules` link before the folder.

**Phone.** The desk keeps one socket to `api.rexdesk.dev` (`PhoneRelay` in `src/phone-relay.js`, frames in `src/phone-relay-frame.js`). Each request is replayed on the local server, so the phone shows the same `public/` files. The other end is `rex-desk-api/src/relay.ts`. The relay's edge cuts a working socket every hour or two (code 1006): the desk dials back in half a second. A line without a welcome 30 s after the dial is given up and dialled again (`awaitWelcome`). The phone's `public/boot-watch.js` says "server stopped" only after 15 s without an answer.

**A new phone.** A phone needs one yes on this computer: `admit()` in `src/phone-relay.js` lets in only a phone on this computer's list (`src/phone-list.js`, the file `phones.json` in the desk's folder with a second copy next to it, never a shared record). Any other gets the waiting page with a number (`src/phone-door.js`), and the window on this computer asks with the same number (`ui/src/components/phone-door.tsx`). Where phones were in use before, every phone of the account still comes in for 14 days and is written down. They begin when the line to our server is up for the first time, and their last day is also kept in the desk's database (record `phone-door`), so a lost list does not start them again. While another program holds the file, an open page hears 503 (try again), not that its phone is out. `phoneRelay.approved(phoneId)` is true only for a phone that got its yes here, not for one that came in by itself or was allowed with a code before: ask that before a phone gets to do more than use the desk. A phone that is in without a yes asks for it from its open page (`ownYes()`, `/api/phone-yes`): the same question with a number on the window here, started only by that phone (`ui/src/components/phone-yes.tsx`). Until then what other AIs ask reaches it without words: one card in Needs you, and "Later" keeps it away on that device until something new waits (`ui/src/lib/waits-there.ts`). A no, or "Sign this phone out" in Devices, also ends that phone's sign-in on the account's server a few seconds later (`signOutLeft()`), and its notices with it. The sign-ins still to be ended are the list `ending` in the same file.

**Which computer.** On a phone the relay asks first which computer to open; that page, the names and the pictures are in the `rex-desk-api` repository. Frame `COMPUTER` carries a new name both ways, and the yes that turns the phone link on for a computer added from the phone (`PhoneRelay.told`; refused once anyone set the switch here). `/api/computers` reads the names and pictures for Devices. The page inside knows its computer from `window.rexComputer`, set by the relay's script (`ui/src/lib/computers.ts`).

**Account sign-in.** `ui/src/features/signin/use-signin.ts` calls `src/server.js`, which uses `AccountDoor` in `src/account-door.js` for the code by mail, the account password and the second step (`/api/auth/door/<name>`), and `accountSignIn` and `AccountLink` in `src/rexdesk-account.js` for the ways that need the browser. Local passphrase accounts are in `src/accounts.js`; a new password is `/api/auth/passphrase`. AI sign-ins are in `src/agents.js`.

**A new computer in front of a locked desk.** The account says "locked", so `account.workspace` is `locked` and the sign-in page calls `/api/auth/join/<name>`: `src/join-calls.js` keeps the try, `src/cloud-join.js` does it (the number and the yes, or the recovery key), `join/open` in `src/server.js` makes the desk with the password of this computer, and `src/turso.js` `waiting` says why it is still on its way. `join/empty` deletes the locked copy after "Is it you?", and answers 409 `signed_out` when another window signed somebody in meanwhile; the new desk then shows only `ui/src/features/settings/lock-first.tsx` until its copy has a lock (`lockFirst` in `/api/state`). An account with a copy and no desk in it gets `copy: true`, and the page for a new desk says one line more.

**Connector sign-in.** The Connectors tab in `ui/src/features/settings/tab-connectors.tsx` reaches `McpSignIn` in `src/mcp-signin.js`. Agents then call the server through `src/mcp-bridge.js`, which never shows them the token.

**Cloud sync.** Every saved record in `src/store.js` goes to the outbox of `TursoSync` in `src/turso.js`; `flush` uploads and `pullShared` downloads. It runs after the local save and never delays it. When the cloud refuses its key, `due` in `src/rexdesk-account.js` says when `freshKey` may ask for the next one. A sign-in that ends leaves only whose it was and which copy (`was`), and `goOn` in `src/turso.js` takes the copy up again with the next one. `src/peers.js` carries chats and commands between computers, and `src/file-backup.js` carries files. What a project that is kept out of the cloud takes along is `agentsOf` in `src/store.js` (whose record is it) and `KEPT_KINDS` in `src/turso.js`; `src/project-rules.js` waits with it until every computer has a version that keeps its own copy.

**Billing.** The desk opens Stripe through `billingCheckout` and `billingPortal` in `src/rexdesk-account.js`. `ui/src/features/settings/tab-backup.tsx` draws the plan. The first month offer is in `ui/src/features/offer/`: `offer.ts` (what the account service says, the claim, who waited), `claim.tsx` (the window), `side-card.tsx` (the card in the side list). Prices always come from the account service. Everything else is in `rex-desk-api`.

**Feature flags.** `FeatureFlags` in `src/feature-flags.js` keeps what the account server allows (`/v1/flags`, or `/flags` signed out) in `feature-flags.json` in the data folder, refreshes it in the background and never makes anything wait. `/api/state` hands it to the page as `flags`; `useFlag` in `ui/src/lib/flags.ts` hides a feature that is off. Admins switch flags per plan on the account server's Features page.

**Our own notices.** `News` in `src/news.js` keeps the banners and notes Rex Desk sends to the person (`news.json` in the data folder). They ride on the question about the features: `?notices=<id>.<rev>,…` names what is here, the answer brings what is new or changed, and what is not named as out goes. `FeatureFlags.look` asks once more when a window opens, at most once a minute. What was read or closed is a shared record of kind `news`, one for each fact, so it counts on every computer and never needs merging. `/api/state` carries only a short sign (`news`); the list, the frame of a banner and the marks are in `src/news-routes.js`. No agent gets any of it: it is not in `Desk.snapshot`, a prompt or a tool.

**Usage counts.** `Pulse` in `src/pulse.js` tells the account service (`POST /v1/pulse`) how many agents, tasks and messages there are, which AI the agents use and if the app runs well: when the desk opens, then every few minutes, only from the installed app, only signed in, only once the service itself has named the feature `usage_counts` as on since this start and for this account (`confirmed` in `src/feature-flags.js`; it stays off there until the privacy page says what is told), and not at all with "Share usage counts" off in Settings, Account and backup (`shareUsage` in the config). `pulseOf` is everything that is told: numbers and words from fixed lists. Never add a text to it; `test/pulse.test.js` puts a secret word everywhere and looks for it. What is told is also written on the privacy page in `rex-desk-api`: change both together.

**Release.** `.github/workflows/desktop.yml` stamps the version (`desktop/version.mjs`), packs Node and the server (`desktop/stage.mjs`: our code in a few files, each program of the app its own, and everything the window loads in one, `desktop/pack.mjs`), builds the Tauri app in `desktop/src-tauri/` (one job per system), tries each installer and clicks through the installed app on all three systems (`scripts/click-app/`) as soon as its build is ready, and publishes each system on its own when its own jobs passed, with `scripts/release-desktop.mjs`. Each system has its own update file (`latest-windows.json`, `latest-macos.json`, `latest-linux.json`); `latest.json`, for apps up to 0.0.216 and the download page, is only ever worked out from them. Installed apps update through `src/updates.js` and `ui/src/components/update.tsx`. An install that security software refused or ended before its first log line is `why: 'blocked'`, which the card shows as its own view; `desktop/src-tauri/windows/hooks.nsh` gives the update's installer window plain text in the language of Rex Desk.

**Versions on Windows.** Each installed version lies whole in `versions\<version>` beside `rex-desk.exe`: `rex-desk-engine.exe` (Node with our name, icon and signature) and `app` with the packed code. `versions\current` names the one in use. The installer (`hooks.nsh`) writes the new version beside the others, checks each file and names it last, so an update closes only the window: agents and terminals work on in the version they started from. The window picks the version to start, and opens the one before when a new one does not start, or ends before its desk was ever open (`desktop/src-tauri/src/versions.rs`, `open_server` and `restart_after` in `main.rs`). The server marks its version once it has answered with its desk open, and clears the older ones away when nothing runs from them (`src/versions.js`). `desktop/src-tauri/src/installed.rs` holds the two things only the installed program does: `--rex-connect`, the lasting address other AI programs keep for the connection to Rex Desk, and `--rex-close`, which the uninstaller runs. `scripts/try-installers.ps1` tries all of it in CI. Mac and Linux keep one version, in `payload`. An installed server works in the person's folder, not in its own, so the programs it starts do too (`src/server.js`).

## Server: `src/`

### Core

- `src/server.js`: HTTP server, every route, startup, updates when idle, restart
- `src/coordinator.js`: `Desk`: turns, queue, prompts, usage limits (`switchIfLimited`), an ended Claude sign-in (`signInLost`, `signInTick`), steps, publishing
- `src/store.js`: SQLite records, settings, encryption, versions
- `src/db-tidy.js`: database compact (small ones only) and read-ahead before a desk opens, in a worker, with boot progress
- `src/start-copy.js`: the records a start reads, in a small file beside a big database (`desk.sqlite.start`), so a hard disk opens the desk in seconds; one that is damaged or no longer used is taken away and made again, and the desk reads from the database meanwhile; a lookup in it reads only the record asked for
- `src/mcp.js`: the `desk_*` tools agents call
- `src/tool-views.js`: short views of big tool results (`desk_runs`), so agents read less
- `src/stdio.js`: MCP over stdin and stdout, passed on to the running desk
- `src/toolbox.js`: `desk_find` and `desk_run`: the person's other MCP tools and skills
- `src/processes.js`: running programs (finds claude, codex and gh in their install folders when PATH is stale), git helpers, making worktrees, free ports
- `src/push-words.js`: `publishIntent`: what a message of the person says about publishing (push, pull request, a stop, or nothing). "Deploy" and the like count only where `goesOutDirect` in `src/coordinator.js` says so, and only when everything around the word is on its lists. What follows "push to main" must be on `MAIN_TAIL`. New sentences go into the table in `test/publish-consent.test.js`
- `src/pull-finder.js`: pull requests opened outside Rex Desk, found by the branch of a run: one question per project in 15 minutes, and at once when a card is opened
- `src/push-problem.js`: why a git push failed, in one line for the person
- `src/headless.js`: starts programs with no console window on Windows
- `src/stall-watch.js`: logs every freeze over 2 seconds with what the server was doing
- `src/keep-alive.js`: keeps idle local connections open so agent tool calls are not reset
- `src/reach.js`: network settings for slow lines and office certificates, why a call failed, one safe retry
- `src/cut-log.js`: logs every connection the server cuts or that ends before its answer
- `src/one-desk.js`: one server per data folder (`runtime.lock`): whose process number is in it, after a hard stop too. The installed app asks its own program (`src/native.js`), a source checkout tasklist and PowerShell. The window asks the same in `desktop/src-tauri/src/owner.rs`, and starts the new server as soon as an old one that closes slowly is gone (`takeover.rs`)
- `desktop/src-tauri/src/data_note.rs`: which folder holds the data (the note in `.rexdesk`); while its drive is away nothing is opened, the note stays, and the start page offers "Try again" and "Choose another folder" (`folder_window.rs` opens the system's window for it); the note changes only once the person chose a folder that works
- `src/window-key.js`: the key a window of this computer needs for "stay signed in", in the app's own folder; new when the desk moves out of that folder; the desktop app sends it in the address (`desktop/src-tauri/src/window_key.rs`)
- `src/terminal-door.js`: the one entrance to the terminals: every `/api/door/` address, who gets in, and what ends at sign-out
- `src/door-key.js`: the key of that entrance, new at every start, in a folder of this person alone; with it the server also proves itself to the desktop app
  - In the desktop app: `desktop/src-tauri/src/door.rs` checks the server and, on Windows, writes the key file; `opening.rs` is the one way the desk is opened in a window (prove, ask every window for text nobody saved, clear, load); `leftovers.rs` clears what an earlier page left. The start page (`desktop/loading/index.html`) only asks for it
- `src/terminals.js`: the person's own terminals: open, type, close, what runs in them, the text to draw again, how they end. Kept in memory only. One program for one purpose, without a shell, is a `job`: the command of a card (`terminalJob` in `src/coordinator.js`) or the sign-in of an AI (`terminalJob` in `src/agents.js`). A work folder is only removed once `leaves` says so
  - `src/card-command.js`: which program the command of a card starts and with which words; what it refuses. No shell reads it
  - `src/terminal-host.js` is the process of its own that holds the shells (`node-pty`); on Windows `desktop/src-tauri/src/terminals.rs` starts it in a Job, reads the person's fresh settings and lists what runs
  - `desktop/terminal-files.mjs`: which files of `node-pty` go into the app
- `src/person-env.js`: the settings of a program that is the person's own, without those of Rex Desk and its agents
- `src/exit-log.js`: logs why the server exits, or that the last one was stopped from outside
- `src/before-stop.js`: notes the programs the server starts and its big file jobs (`fileJob`), names only; after a stop from outside the next start puts the last two minutes into the log
- `src/app-guard.js`: stops agents from harming Rex Desk itself

### AIs and runners

- `src/runners.js`: Claude Code runner
- `src/codex.js`: Codex runner and the list of AIs
- `src/antigravity.js`: Gemini runner, through Google's `agy`
- `src/local-runner.js`: short-prompt runner for local models
- `src/local-ai.js`: local models through Ollama and the API bridge
- `src/openrouter.js`: OpenRouter keys and models
- `src/hosts.js`: runs an agent in its own process; a message lies in a file beside its program until that takes it, so one that nobody took is sent again after a restart (`untaken`). An answer, or a message written while the agent works, stays in the state of the run (`asks`, `sending`) until the program has it, and is sent again until then; the program knows a message it already has by its id. A message it has stays in `held` until the AI read it (`given` and `read` in the journal), so it comes back when the program dies before that. An agent starts straight from the folder of its version, and on Windows an update leaves it working (`outside` in the state). `OWN_PROGRAMS` lists every file of ours that is started as a program; what the installed Rex Desk lacks of them is said once. A message whose agent could not start stays in the chat (`Desk.keepUnread`)
- `src/versions.js`: the folder of this version in the installed Windows app: says that it answered, clears older versions away, also the copies 0.1.8 and older started agents from (`dropCopies`), and turns a saved command that names an older one to this one
- `src/outside-connection.js`: the entry other AI programs keep for the connection to Rex Desk (`src/stdio.js`): puts it in from Settings, and renews one that names a version
- `src/agent-host.js`: that separate process
- `src/small-copy.js`: when a long talk with Claude Code starts as a small copy of its record, so an old chat answers as fast as a new one, and whether a copy is whole. The way back to the old record is in `coordinator.js` (`copyDue`, `copyKept`, `copyBack`)
- `src/start-files.js`: takes repeated lines out of the start-up files of a chat (`session-env`) before Claude Code starts, so its Bash commands stay short enough for Windows
- `src/ready-programs.js`: starts the next Claude Code of the chat in use before the message comes, when it may be used, and when it is thrown away. The person's own SessionStart and SessionEnd steps of Claude Code run for such a program too, also when no message comes: that is meant to be
- `src/claude-files.js`: the files Claude Code reads when it starts (settings, rules, skills, helpers, commands, what CLAUDE.md takes in), looked at by size and time
- `src/line-rpc.js`: JSON-RPC client over a program's stdin and stdout
- `src/models.js`: models the signed-in Claude Code offers, and the newest-of-each-family-first order
- `src/cli-updates.js`: keeps each AI's own program updated (start, daily, or once its agents are idle) and its version record
- `src/ollama-library.js`: model suggestions for Local AI, read from Ollama's library
- `src/model-match.js`: finds the AI and model a person names in plain words ("Astra 6.3") across every AI
- `src/choices.js`: effort and mode lists, and the models each AI last listed
- `src/agents.js`: sign-in (in a terminal of the app with `terminalJob`, else unseen with `login`), status, and sign-out of AI accounts; which Claude sign-ins have ended (`markEnded`, `stillEnded`) and which account stands in
- `src/typesafe.js`: typed AI questions through OpenRouter

### Agents and teamwork

- `src/specialists.js`: agent cards: name, rules, lessons, work hours
- `src/side-board.js`: the board on the right side of a chat: its blocks checked and kept on the agent (pinned ones first), a change put onto what another window changed meanwhile (`mergeBoard`), and the one for all agents, which goes to the person's other computers; a board saved before the Gallery was a block shows it once (`boardOf`, `boardVersion`); what an agent shows with what was given to it: `shownOn`
- `src/side-gifts.js`: "Who has it": gives a widget or a whole board to an agent, a desk of the left side, a group chat or everyone, and takes it back; who joins a desk has its widgets, who leaves has them no longer (`desksChanged`). Who is reached and where it stands on a board: `public/side-gifts.js`, the same for the desk and the page. An older Rex Desk does not know these gifts and keeps its boards
- `src/widgets.js`: the widgets agents build themselves: each is a page of its own, kept with its agent, with what it may see and do; the person's yes, how often it may switch something, and the ones nobody uses
- `src/widget-data.js`: what a widget can be fed (its agent's work, tasks, tokens, limits, quiet time, battery, sound, Wi-Fi and Bluetooth, values the agent saves), read in one place
- `src/widget-page.js`: the locked frame around a widget's page: an empty page of ours with the widget in a second frame, so that no rule lets anything out; `public/widget/frame.js` (what the page can use: `rex.on`, `rex.do`, and what moves with its quiet form in Calm: `rex.roll`, `rex.flow`, `rex.ring`, `rex.fill`, `rex.choice`) with `public/widget/frame.css` (its base look; the glass comes from `public/sidebar.css`)
- `src/ready-widgets.js`: the widgets that come with Rex Desk (battery, tokens, focus, Wi-Fi and Bluetooth, weekly tasks; the pages are in `public/widget/ready/`): they run in "Add widget", and who takes one gets a copy its agent can change; their names: `ui/src/side/ready-widgets.ts`
- `src/widget-tool.js`: the tool `desk_widget`, how an agent makes and changes a widget; `src/widget-guide.js`: what the agent reads first, with one whole example; how it should look is the built-in skill `skills/rex-widget-design`; `src/widget-colours.js`: names the colours an agent wrote by hand, as a hint in the tool's answer
- `src/widget-routes.js`: `/api/widgets/<id>/…`: the page, its data, a press on a switch, the person's yes
- `src/live-pages.js`: a web page that already runs on this computer, shown live in a block (`desk_widget`, action "page"): which addresses may stand there, the person's yes per agent and address (both stay on this computer), whether it answers, the empty page of ours around it, and `/api/pages/<id>/…`
- `src/agent-notes.js`: each agent's soul and memory
- `src/agent-tools.js`: skills, commands, and MCP servers an agent has
- `src/market.js`: Market: skills and MCP servers, switched on per agent or team
- `src/team.js`: tasks one agent gives another
- `src/rooms.js`: group chats, mentions, meetings (a room with a host; the meeting tools never touch an ordinary group chat); `writing` marks a member only while its run writes in that room
- `src/waits.js`: waits on CI, processes, and files; background jobs
- `src/doings.js`: what an agent did in a chat, as short rows with its steps, for the right side (`/api/runs/<id>/doing`)
- `src/work-kind.js`: which of the seven kinds of work a tool is (thinks, reads, searches, writes, runs, asks, looks), for the pictures of the chat line and of the small screen, the same for every AI
- `src/doing-line.js`: the plain sentence for what an agent does now, and for one tool call
- `src/schedules.js`: scheduled messages
- `src/idle-check.js`: always on, an idle agent picks up its own unfinished work
- `src/shadow-clone.js`: clones: one copy of an agent per task
- `src/clone-close.js`: a finished clone goes: off the list at once, its chat and folders in the background, also after a restart; `src/clone-work.js` puts its work on a branch first, `src/slow-remove.js` removes a folder a little at a time without following links
- `src/babysit.js`: Babysit for me: a manager or Rex Agent watches picked agents, answers from saved rules, asks real gaps once, keeps hard limits with the person, checks proof
- `src/improve.js`: Getting better: scores each finished task from real signals, trial lessons kept or reverted by later scores, skill drafts after 3 similar tasks (eval plus the person's OK), cheaper-model suggestions, never loosens safety rules
- `src/handoff.js`: text to paste into another AI
- `src/handover.js`: moves an agent to another computer
- `src/work-notes.js`: live notes per task
- `src/memory.js`: project pages, notes about the person, playbooks
- `src/knowledge.js`: knowledge graph data
- `src/linked-memory.js`: linked memory notes in four layers (user, project, manager, agent): save with secret and size checks, versions, links, backlinks and wanted notes; rules, lessons and safety notes are retired only by the person; the agent tools' index, open, search and write within each viewer's layers, and the read-only markdown copy (one file per note, written only when it changed and without blocking; .rexdesk/memory/START.md holds counts and main notes only)
- `src/vault-copies.js`: takes the notes that 0.0.206 to 0.0.209 copied from the person's notes vault out of memory, only when they ask (Settings, Storage): checked backup first, small batches, stop, go on and put back; changed or linked copies stay
- `src/memory-copy.js`: the one-time copy of today's memory (soul, memory, lessons, user.md, project pages, workflow rules, task notes) into linked notes; the notes vault is never copied, agents get only the pointer to it; each source is fingerprinted so it runs again safely, and only a clean count check switches agents over; old files stay as the backup
- `src/rule-check.js`: the rule check before an agent acts: rules and lessons matching the message or task, safety rules and the person's rules from the last 14 days always in, the rest named so none is silent; plus the safety block for a chat start
- `src/project-restore.js`: on a computer that received the memory, each agent's project comes back: cloned from the address in its project note when missing, pulled when there and clean, once per computer
- `src/memory-checkin.js`: the daily "is this right?" card for all agents together: merges, agents' suggestions about the person, teammate and trial lessons, ranked, 3 to 5 at most; Yes confirms, Fix it saves the person's text, No archives the note and keeps the opposite as a lesson; once, it closes the needless questions of earlier versions
- `src/memory-clash.js`: whether two copies of a note really disagree about the person (only then is it asked), and the joined note once a side is picked
- `src/project-rules.js`: per-project rules, moving agents between computers
- `src/a2a.js`: A2A server for outside agents; each message gets a turn of its own, and its caller reads that turn only
- `src/outside/text.js`: rules for text from and to another AI: hidden characters, names, the words around it, the check of an answer, and whether a path or search pattern stays inside a folder
- `src/outside/copy.js`: `cleanCopy`, the files of a project's last commit in a folder of their own, without git, links, ignored or key files, with the list of what was left out
- `src/outside/connections.js`: the AIs from outside this computer lets in: the door a press on Connect opens (an address of its own, turned live by the Allow in the browser; while it is open no agent gets the mouse, keyboard, clipboard or screen), what each may do, limits, Pause and Off, and the checks a call must pass. Its records are sealed: never in the cloud copy or on another computer
- `src/outside/programs.js`: sets up the Claude Code and Codex of this computer with the programs' own commands after a press on Connect, and takes the entry out again on Off
- `src/hidden-terminal.js`: `hiddenTerminal`: a program that works only in a real terminal (the sign-in of Claude Code), in one nobody sees
- `src/outside/calls.js`: the tools another AI can call (ask, hand in a task, get the result, stop), and what is held back for the person
- `src/outside/line.js`: those calls on the live line to our server (`src/phone-relay.js`): locked boxes down, answers up
- `src/outside/box.js`: the locked call and answer, the same bytes as the server writes
- `src/outside/page.js`: what the "Outside AIs" page reads and sends (`/api/outside`)
- `src/outside/question.js`: the one place that takes a yes: a question is shown with a one-use code to the window here or an approved phone, and only that press runs what was signed up for it. Lives through a restart; nothing else can answer it. Connect is such a press by itself (`straight`), refused while an agent moves the mouse
- `src/outside/task.js`: a task another AI handed in: run on a fresh copy of the project with tools that only read and edit there, the changes and the report shown to the person, "Take it in" puts them into the project (all or nothing), "Send this answer?" lets the report out
- `src/outside/talk.js`: `lockedTurn`, one question from another AI answered by an AI that can only read one folder (Claude, OpenRouter or Codex, nothing saved), and `Copies`, the clean project copies kept ready for it
- `src/outside/no-address.js`: `withoutAddress`, the local step a locked Claude talk reaches its model through, so the signed-in person's email address never leaves this computer
- `src/outside/read-tools.js`: the only tools Codex has in that talk: read, list and search inside its folder
- `src/outside/mark.js`: marked chats. After words from an AI from outside or a connected tool, a chat asks before it sends, deletes, remembers, schedules, opens an untyped address or runs more than a look; what it hands on keeps the mark. One card for one such chat, of the agent that asks (its face, whose words it read, the step folded away): a yes lets the chat go on like an order typed there, a typed order takes the card away. The first time a connected tool makes an agent stop, the person is offered to skip the question for that tool
- `src/outside/fixed.js`: a connected tool is held to what it said about itself; a change turns it off until the person allows it.

**AI usage.** Every token of every AI and what it is worth in dollars, by day, agent, task, project, model, account and chat, in total and for each AI. The logs the AIs write anyway are the source, read only while somebody looks; the desk keeps only sums. The page reads `/api/ai-usage`: every range in one answer.

- `src/ai-usage/desk.js`: `AiUsage` (`desk.usage`): counts only while somebody has the numbers in sight (`look`, asked by the page and by a widget with tokens) and never when the person turned it off (`switchOn`, kept on this computer); saves its sums as one `aiday` record for each computer, day and agent (they sync, and follow an agent out of the cloud), works out the report with names, and lets the counting begin anew when its database is damaged
- `src/ai-usage/child.js`: the counting process: low priority, pauses four times as long as the disk was reading, ends when it is through. It never opens the desk's database
- `src/ai-usage/count.js`: `Counter`: its own small database `ai-usage.sqlite` with how far each log was read, which answers were counted and the sums, saved together so a stop never counts twice. A chat that goes on in a copy takes its running total along: `carried` finds what the record before had used
- `src/ai-usage/read.js`: what is taken out of a log of Claude Code or Codex: numbers, the model and ids, never a word somebody wrote; `readOn` reads a log on in pieces
- `src/ai-usage/files.js`: every log once, today's first, a chat before its helpers
- `src/ai-usage/who.js`: `whose`: the agent, chat, task and project of an answer
- `src/ai-usage/job.js`: what the counting process is given: `whoMap` (agents, chats, tasks, projects as plain data) and `logRoots` (where each account's logs are)
- `src/ai-usage/notes.js`: what only the desk knows, in `ai-usage.jsonl`: whose chat a session is, and the tokens of AIs without a log (Gemini, the light AI on this computer, talks with AIs from outside, small OpenRouter calls)
- `src/ai-usage/accounts.js`: `accountsHere`: which account folder an account in the sums is; the sums hold only a short hash
- `src/ai-usage/prices.js`: `PriceBook`: OpenRouter's public price list with every change and its date in `ai-prices.json`; no price known gives no dollars
- `src/ai-usage/report.js`: `reports`: adds the day records up for every range, total and per AI, a few milliseconds at a time
- `src/outside.js`: text from others is kept as plain text, and a tracker task is saved as it came; `saidBy` and `fromRequest` save who wrote a message
- `src/net.js`: messages between two people's agents; its page is `ui/src/features/pages/net.tsx` with `ui/src/features/net/` (talks, panel, conversation, dialogs), looks in `ui/src/styles/online.css`; the same page shows the person's own other AIs (`ui/src/lib/outside.ts`, `ui/src/styles/outside.css`); what waits is `waiting()`, which `ui/src/lib/inbox.ts` counts once for every number
- `src/reports.js`: finished-work notes to the person; a manager gets one line per burst, and board closes are kept read with no push
- `src/report.js`: weekly report
- `src/risk.js`: risk score before an automatic pull request

### Tasks, projects, and files

- `src/local-tasks.js`: Rex Desk's own tasks, steps, and lanes
- `src/agent-control.js`: who may change an agent, a group chat, a run or a setting through the agent tools: Rex Agent, managers, an agent for its own; stopping a working run and deleting a group chat is for Rex Agent only. A new tool that stops a run or changes a group chat asks it too, and gets a row in `TOOLS` of `test/agent-control.test.js`
- `src/task-order.js`: check every task change passes
- `src/providers.js`: sync from Flow, Morningmate, and other trackers
- `src/connectors.js`: tracker definitions and saved connections
- `src/orbit.js`: Orbit tasks
- `src/orbit-report.js`: files bug and feature reports in Orbit
- `src/orbit-feedback.js`: sends those reports as the Rex Desk account, with no Orbit sign-in (official builds, flag `orbit_feedback`)
- `src/pages.js`: reads what the window loads: from its folders in a checkout, from `pages.asar` in the installed app; the server reads a file of `public/` only with it, never from the disk (`desktop/pack.mjs` refuses that)
- `src/build-info.js`: whether this is an official build (`build-info.json`, written by `desktop/stage.mjs` in the release workflow)
- `src/orbit-triage.js`: daily triage of an Orbit goal by a cheap typed model (`desk_triage`)
- `src/query.js`: a typed sentence to a tracker search
- `src/naming.js`: English titles and branch names
- `src/branches.js`: branch name patterns
- `src/placement.js`: picks the repository and base branch of a task
- `src/repositories.js`: finds, checks, and clones repositories
- `src/project-detect.js`: install, test, and run commands of a project
- `src/project-logo.js`: project logo as agent picture
- `src/setup-prompt.js`: setup text for another AI
- `src/flow-runtime.js`: Flow and Morningmate presets
- `src/sites.js`: test server or production
- `src/worktrees.js`: worktree history
- `src/worktree-cleanup.js`: removes merged, clean worktrees, once a day while no agent works; looks at the files of a merged one only, and remembers what it found
- `src/work-folder.js`: where worktrees and temp files go
- `src/welcome.js`: what a new person said in the welcome, and the marks of "Your first week"
- `src/link-guard.js`: removes links before a folder is deleted or installed
- `src/live-checkout.js`: pulls the checkout the desk runs from
- `src/feedback.js`: words and files the person sends with a Needs you answer, put into what each agent reads
- `src/files.js`: file window: open, save, preview
- `src/project-files.js`: folders of the person's projects for the list in the file window: one folder at a time, read only, never outside a project, no keys
- `src/downloads.js`: Download in the desktop app: saves into Downloads, Show in folder
- `src/file-edit.js`: safe edits of text and `.env` files
- `src/images.js`: picture types and cached task images
- `src/pins.js`: pinned files and links
- `src/folders.js`: data, memory, and media folders, and moving them. Where the data lies is noted in the .rexdesk folder of the person; the window reads it before it starts the server (`data_folder` in `desktop/src-tauri/src/main.rs`)
- `src/folder-cache.js`: keeps a folder's skill list read once until the folder changes
- `src/disk.js`: free disk space
- `src/free-memory.js`: `freeMemory`: how much memory this computer can give, on a Mac more than what is empty. Everything that decides by free memory asks it
- `src/storage.js`: Settings, Storage
- `src/storage-scan.js`: folder sizes for Storage
- `src/storage-worker.js`: runs that scan off the main thread

### Sign-in, cloud, and phone

- `src/rexdesk-account.js`: Rex Desk account: sign-in, cloud key, billing
- `src/feature-flags.js`: features the account server allows, kept for offline
- `src/news.js`: our own notices and banners: what came, in which language, what was read or closed, and the offers switch; `src/news-routes.js`: `/api/news…`
- `src/shares.js`: pages a person shared with people outside: the list, the link, who knocks, and `/api/shares…`; `src/share-page.js`: gets one page ready to go out (its pictures in it, looked through, not too big), in a worker; `src/share-words.js`: who is at the door, in words
- `src/news-page.js`: the locked frame of a banner: only our script `public/news/frame.js` runs in it and only our own pictures come; `src/banner-html.js`: how a banner is cleaned and the little style before it, the same file as on our server
- `src/pulse.js`: usage counts for the account service, numbers only, with a switch in Settings
- `src/account-door.js`: signing in to that account from the app window: first proof, second step, the 3 days, trust; it holds a sign-in, half or whole, also one from the browser, until a desk is open
- `src/signing.js`: the account's own settings for signing in and the question "Is it you?" (`/api/signing/<name>`), for the page in the app window only
- `src/accounts.js`: desks on this computer and their passwords, wrong tries, a new password, what is kept locked for the sign-in page
- `src/mcp-signin.js`: OAuth sign-in to MCP servers
- `src/mcp-bridge.js`: calls signed-in MCP servers without showing the token
- `src/mcp-guard.js`: keeps MCP secrets from leaking
- `src/connector-catalog.js`: connector catalog, check, and save
- `src/deploy.js`: Vercel and Cloudflare Workers deploys through their REST APIs (list, deploy, status); the token stays in Rex Desk
- `src/sealed.js`: locks a secret typed on another device
- `src/keychain.js`: macOS Keychain
- `src/native.js`: the app's own Windows program (`rex-desk.exe --rex-...`): sealing, staying awake, what runs here (`programsHere`) and the server that takes over (`startServer`). It does what PowerShell, reg.exe and tasklist did, because antivirus programs watch those; `test/windows-programs.test.js` names every place that still starts one, `test/calm-start.test.js` proves that none starts by itself. Answered in `desktop/src-tauri/src/native.rs`, with:
  - `programs.rs`: what runs on this computer, and the line a program was started with
  - `toast.rs`: shows a notification
  - `shell.rs`: the sign-in shortcut, the folder window, and taking the old Jev entry away
  - `serve.rs`: starts a new server outside the group of programs that ends with the old one
- `src/node-version.js`: which Node versions are unsafe, for the installer build and a start from source
- `src/github.js`: GitHub accounts and sign-in, plain messages when gh is missing or signed out. A sign-in from a phone gets the code, and opens no browser here
- `src/turso.js`: cloud sync
- `src/cloud-lock.js`: what a locked entry of the cloud copy looks like, made and opened
- `src/cloud-switch.js`: locks the cloud copy: writes a second, locked one next to it and turns over to that, or takes it back
- `src/lock-calls.js`: what the lock's page in Settings may ask and press (`/api/lock/<name>`), for the app window only; after a sign-out it fetches the next key of the copy first (`renewKey` in `src/turso.js`)
- `src/cloud-key.js`: the keys of a locked cloud copy, handing them to another computer, and the recovery key
- `src/cloud-join.js`: a new computer comes into a desk with a locked cloud copy: with a yes on another computer, or with the recovery key
- `src/join-calls.js`: the same for the sign-in page (`/api/auth/join/<name>`): a new computer, or one of the desk that lacks the key of the copy; and the question in the window of a computer that is in it
- `src/cloud-statements.js`: every statement that changes the cloud copy, open and locked
- `src/upload-queue.js`: changes waiting for the cloud, sent in steps that fit
- `src/unsaved-notice.js`: says once that changes from the other computers cannot be saved here, and when that works again
- `src/turso-setup.js`: one-click Turso sign-in
- `src/file-walk.js`: looks through the folders of the cloud copy beside the other work, remembers a folder that did not change, and leaves out what a test browser keeps for itself
- `src/file-backup.js`: the newest goes up first, of what is older a few in each round (`round`); cloud copy of files; a file that is refused or gets no answer waits and the others go on (`refused`, `rests`), many in a row or an account that answers nothing (`putFile`) pause the round; `moveToFolder` takes the files of very old backups out of the database
- `src/file-names.js`: the files of a locked cloud copy: hidden names, the entry that says which file each one is, renaming and cleaning up
- `src/notes-merge.js`: merges notes from two computers
- `src/peers.js`: sync between the person's computers; a chat's shared files are looked at and read off the main thread, one look per chat at a time; synced records are applied in short turns, one packet at a time; the notes that tell the other computers what changed go at most once every `NOTE_MS`, what comes in between goes together
- `src/peer-files.js`: files that are on another computer
- `src/chat-split.js`: two copies of one chat after a move
- `src/chat-links.js`: every link a chat shared, for the chat info Links list
- `src/desk-answer.js`: the whole desk (`/api/state`) for the window on this computer: after the first answer only what changed since; `ui/src/lib/desk-parts.ts` puts it together
- `src/chat-page.js`: one page of a chat counted in messages, with the work steps between them as a number; older pages from a cursor
- `src/chat-reads.js`: the last messages and links kept of each chat, so only new rows are read; long reads in a worker
- `src/phone-relay.js`: phone through `api.rexdesk.dev`
- `src/phone-relay-frame.js`: its binary frames
- `src/phone-list.js`: the phones this computer lets in
- `src/phone-door.js`: the page of a phone that waits for a yes; it lives in `public/phone-door.js` and `public/phone-door.css`
- `ui/src/components/phone-door.tsx`: the question on the computer, "Let this phone in?"; its words and answers are in `ui/src/lib/phones.ts`
- `src/phone-https.js`: phone through Tailscale
- `src/webpush.js`: phone notifications
- `src/notify.js`: notifications on this computer: `toastXml` writes one, the app's own program shows it (PowerShell only for a source checkout)
- `src/poll-backoff.js`: polling that slows down when idle
- `src/survey.js`: in-app survey

### Telegram

- `src/telegram.js`: chat with Rex Agent from Telegram
- `src/agent-bots.js`: one bot per agent
- `src/bot-use.js`: one reader per bot

### Browser, computer, and voice

- `src/browser.js`: recorded test browser and evidence
- `src/browser-turns.js`: test browsers take turns
- `src/agent-browser.js`: browser tools for agents
- `src/browser-gate.js`: the agent browser's only way to the network
- `src/agent-reach.js`: web, YouTube, GitHub, and Reddit reading tools
- `src/computer.js`: mouse, keyboard, and windows
- `src/electron-runtime.js`: Electron apps under test
- `src/voice.js`: speech to text on this computer
- `src/cloud-voice.js`: speech to text online
- `src/cloud-voice-stream.js`: key for live speech to text
- `src/tts.js`: speech, by engine
- `src/voice-out.js`: reads replies with Microsoft voices
- `src/voice-briefing.js`: what Rex knows when Voice mode starts

### App on this computer

- `src/updates.js`: app updates
- `src/about.js`: facts for Settings, About
- `src/autostart.js`: starts at Windows sign-in
- `src/awake.js`: keeps the computer awake
- `src/monitor.js`: Memory page: running programs. By itself, when memory is low, it ends only what Rex Desk started and knows by id (`freeOwn`); the list of all processes is made only when somebody asks (`clean`, `snapshot`)
- `src/hide-secrets.js`: cuts keys out of a text before a page shows it
- `src/open-default.js`: opens a file or link in its usual program, and shows a file selected in its folder
- `src/dev-setup.js`: development switch that skips setup
- `src/anywhere.js`: removes the leftover Jev startup entry, once in an old data folder and never in a new one

Tool lists read as data: `src/agent-reach-tools.json`, `src/obscura-tools.json`.

## Page: `public/`

The app is React in `ui/src` (TanStack Router and Query, Zustand), built by `npm run build:ui` into `public/app`; the server opens it at `/` and `/signin`. It draws the classic markup with the styles in `public/*.css`, and reuses the helper scripts below. The phone shows the same app.

### Page and chat

- `ui/src/lib/boot.ts` and `FirstDesk` in `ui/src/routes/__root.tsx`: the start screen stays until the desk answers once, never an empty desk or an error
- `ui/src/lib/last-chat.ts`: the last open chat and its scroll place, kept for the next start
- `ui/src/lib/chat-log.ts`: a chat as the page holds it: its newest page, older pages and opened steps joined in one list
- `ui/src/lib/page-cards.ts`: a page card far from the screen is emptied and loads again before it is seen (`restPageCards`)
- `ui/src/lib/older.ts`: older messages load while scrolling up, and the place being read stays
- `ui/src/lib/desk-line.ts`: Needs you: the order of the line, where each agent stands, and how a question is cut into a headline and the rest
- `ui/src/lib/held.ts`: an answer given in Needs you waits a few seconds for Undo before it is sent; leaving the page sends it
- `ui/src/lib/ask-form.ts`: the questions of one ask and the answers so far, shared by the chat card and Needs you
- `ui/src/lib/markdown.ts`: message text
- `ui/src/components/chat/activity.tsx`: agent steps, file changes and the agents' commands in the Terminal tab (a failed one that passed later is quiet)
- `ui/src/components/study.tsx`: Learn Rex Desk, the courses of rexdesk.app shown inside the app (`/api/study` gets the one-time sign-in code)
- `ui/src/components/chat/copy.tsx`: copy button under a reply
- `ui/src/components/chat/float-pop.tsx`: popups over the message box (settings, context), drawn on the page body; a bottom sheet on a phone
- `ui/src/styles/composer-float.css`: the glass message box, its chip, ring and popups
- `ui/src/styles/glass.css`: the one glass look of every floating piece (head pills, message box, popups, menu, plan trail, island), tied to the glass slider, plus the short wait before hover-only buttons fade out
- `ui/src/lib/hover-grace.ts`: `useHoverGrace`, hover popups that open fast and stay a moment after the pointer leaves (plan trail, More menu)
- `ui/src/lib/said-time.ts`: a moment in a sentence (Fri 7:00 AM), on the clock of the zone it belongs to; the names of days are in `ui/src/lib/i18n.ts` (`dayName`, `dateText`), Khmer ones too
- `ui/src/components/small-picture.tsx`: a file as a small still picture in a list (Gallery, attachments, pins, Settings, Files); `ui/src/lib/small-pictures.ts` makes each one once, only when its place is in view, and says whether the file is a film
- `ui/src/components/files/shared.tsx`: media, files, and links of a chat: found in its messages, and drawn as lists for the Gallery and a group chat
- `ui/src/components/chat/pins.tsx`: pins
- `ui/src/components/chat/sidebits.tsx`: side tabs of a group chat, sub-agent cards, finished report line, grey loading rows
- `ui/src/features/pages/worktrees.tsx`: worktree cards and tab
- `ui/src/lib/desks.ts`: the teams of the sidebar as desks: which desk an agent sits at (`desksOf`), which desks share a row, how many faces fit in a line with their whole names and how big they are (`seating`), where small copies may stand (`reach`), the short names, what a desk says on its front, and `sameDesk`, which keeps a desk that did not change from being drawn again
- `ui/src/classic/desks.tsx`: `Floor`, all desks: a closed one shows faces, an open one the rows (kept in this browser as `rex-desk-open`), the walk between them, the label beside the list for the face you point at, and the keys; `FreeDesk` for a desk with no agents yet
- `ui/src/classic/meetings.tsx`: the Meetings tab: a round table for the room where somebody writes, rows for the others, the ended ones folded
- `ui/src/classic/rail-bar.tsx`: the four places, the tabs, the +, the line with Stop all clones while a clone works, "2 more below" on the faded end of the list, and the row of tools at the bottom
- `ui/src/classic/rows.tsx`: one row of the list (`RailItem`) and its pin (`PinRow`), the same for agents and rooms
- `ui/src/classic/clone-lines.tsx`: the lines under an agent in the computer and phone lists, one per clone with its task and state; a click opens the clone
- `ui/src/lib/stop-clones.ts`: Stop all clones: the question on the phone and in an agent's chat, and the five seconds with Undo in the list on a computer
- `ui/src/components/chat/clones.tsx`: clones above an agent's chat; `cloneInfo` gives a clone's own chat its head badge, task chip and Hand back / Kill menu items
- `ui/src/lib/computers.ts`: names and pictures of the account's computers, and the one this phone page came from; the ready pictures are in `ui/src/lib/computers-pictures/`, built into the app
- `ui/src/components/computer-chip.tsx`: that computer beside "Chats" on a phone
- `ui/src/lib/last-desk.ts`: a small copy of the last desk and the chats opened last, kept in this browser for one account, shown until the desk answers
- `ui/src/components/chat/live-reply.tsx`: the reply as it is written, kept out of the chat page so that a new word draws only its own bubble (`useLiveReply`, `LiveReply`)
- `ui/src/components/chat/live-wait.tsx`: `LiveWait`, a chat with no copy yet shows the agent's plan step, its action and the files it touched over glass placeholder bubbles
- `ui/src/components/chat/head.tsx` and `ui/src/lib/chat-head.ts`: the floating chat head (agent chats and group chats): one name pill (avatar with the activity badge, plan bar with the last steps on hover, the phone's back arrow, a dot while the chat is also open in the Claude app), Stop, and one More menu that holds everything else (side panel, own window, keep on top, see-through, Claude app, voice); in an own window it also drags the window and keeps the window buttons in the top-right corner; `Stage` with `float` lets the messages scroll under it
- `ui/src/lib/detach.ts`: a chat in its own window (detach, bring back, see-through keys, `sideRoom`: the window grows to the right for the side panel, or the panel slides over as a sheet); the window itself is `detach` and its `grow` action in `desktop/src-tauri/src/main.rs`
- `ui/src/lib/keep-on-top.ts`: "Keep on top" for the main window and each chat's own window, saved per window; the pin is `TopPin` in `ui/src/components/chat/head.tsx`, and the window itself is the `ontop` action in `desktop/src-tauri/src/main.rs` (file windows follow it)
- `ui/src/components/groups.tsx`: sidebar folders
- `ui/src/features/ais/page.tsx`: the page "Your AIs" (`/#/ais`): what is left and what was used, for one AI or all. `slab.tsx` the big logo with its four squares, `left.tsx` the side "What is left", `detail.tsx` one AI with its accounts and the OpenRouter key, `add.tsx` a new account, `used.tsx` and `chart.tsx` the side "What was used", `acts.ts` every call that changes something, `data.ts` accounts, limits and the report in the shape the page draws, `bits.tsx` small parts; looks in `ais.css`
- `ui/src/lib/ai-levels.ts`: how full each AI account still is (`levelOf`, `levelsNow`) and how many have room (`roomOf`); a limit of one model alone does not count; for the page "Your AIs" and the left bar
- `ui/src/components/ai-mini.tsx`: the small logo whose four squares show those levels; colours are the `--ai-*` tokens in `public/glass.css`
- `ui/src/components/tasks/lanes.tsx`: Tasks: Lanes and Tree (classic look)
- `ui/src/components/playbook.tsx`: playbook step row and editor; `ui/src/features/pages/project.tsx`: project page
- `ui/src/components/notices.tsx`: notifications
- `ui/src/features/news/data.ts`: our own notices on the page: when they are asked for, which banner is next, which one stays; `host.tsx` beside it loads the rest only when there is one
- `ui/src/features/share/`: Share: `window.tsx` (the small window, the button in the full view, the buttons in the messages), `list.tsx` ("Shared" in the Gallery), `data.ts` (what the engine knows, when it asks), `words.ts` (who is at the door), `icons.tsx`, `share.css`
- `ui/src/features/news/banner.tsx`: the banner that pops up (only its X closes it), `frame.tsx`: its locked frame and what may come out of it, `quiet.ts`: the moment it may open, `code.ts`: its copy and "use this code" buttons, `news.css`: how it looks and moves
- `ui/src/features/news/list.tsx`: our own notices in Notifications (rows, the tab "Rex Desk", the dot on the bell); `line.tsx`: the small line for a note without a banner; `offers.tsx`: the switch "Show me offers"; `words.tsx`: a small note drawn from its text with `public/news/notice-text.js`, the same file as on our server
- `ui/src/lib/open-address.ts`: the one function that opens an address from outside in the browser
- `ui/src/components/palette.tsx`: Ctrl+K search
- `ui/src/components/files/window.tsx`: file window in the app (drawn on the page body, outside the text-size zoom); an agent's file opens only in the window of its own chat, and in a small window it sits above the message box
- `ui/src/components/desk-note.tsx`: the one place for hidden terminals, hidden files and "Reconnecting": left in the window bar, a row at the top in a browser; on a phone or in a chat's own window under the agent's name (`.ch-away` in `ui/src/components/chat/head.tsx`) and files in "..."; styles by `.offline` in `public/chat.css`
- `ui/src/components/files/window.tsx` (FilesAlone): file window on its own page (/files)
- `ui/src/components/files/list.tsx` (`ProjectList`): the list of a project's folders and files inside the file window; a file or folder is dragged, or added with +, into the message box
- `ui/src/lib/refs.ts`: the files and folders a message refers to, kept per chat until it is sent; `composer.tsx` shows them inside the message box and sends them as paths
- `ui/src/components/terminal/`: the person's own terminals, only in the main window of the desktop app: `window.tsx` the window with its tabs and questions, `place.ts` where it stands, `yours.tsx` the part in the side panel, `folder.ts` which folder belongs to a chat; looks in `ui/src/styles/terminal.css`, colours are the `--term-*` tokens in `public/chat.css`
- `ui/src/lib/terminals.ts`: what the page asks of `/api/door/` and the list it gets back; the key from the desktop app stays in this file
- `ui/src/lib/terminal-screens.ts`: the drawn text of each terminal (xterm), loaded with the first one: keys, copy, paste, addresses. `ui/xterm-styles.mjs` makes xterm put its styles where the page's strict rules allow them
- `ui/src/lib/sign-out.ts`: the one question before this computer signs out

### Agents

- `ui/src/lib/sign-in.ts`: small agent card
- `ui/src/lib/signing.ts`: calls to `src/signing.js`, and the account server's no in words
- `ui/src/features/settings/lock*.tsx`: the lock of the cloud copy in Settings: its row, the set-up, the page once it is on, and their boxes; calls and words in `ui/src/lib/lock.ts`
- `ui/src/features/settings/inner.tsx`: a page inside a Settings tab (`PAGES` in `dialog.tsx`)
- `ui/src/components/avatar-picker.tsx`: picture picker
- `public/avatars.js`: built-in pictures
- `public/rex-core.js`: Rex Agent's picture
- `ui/src/components/pick-agents.tsx`: choose agents
- `ui/src/classic/side.tsx`: the pages Messages, Files and About of the right side of an agent's chat, and what its blocks share. A task between agents stands in Messages, never in the chat (`transcript` in `ui/src/lib/chat.ts` leaves it out); its whole text and answer come from `/api/team/:id` when they are opened
- `ui/src/side/side.tsx`: the right side of an agent's chat: the board, or one block over the whole panel; a closed one draws and reads nothing
- `ui/src/side/board.tsx`: the board: blocks in the order of the list; one draws again only when its own data changed and it is in sight; what stands in the blocks is drawn in `ui/src/styles/side-board.css` (also for a phone and for Calm), the glass they are made of on a computer in `public/side-glass.css`, with the values both sides share at the top of `public/sidebar.css` and the ground of a look in `public/khmer.css`; which board an agent shows, the ready-made ones, and what moving a block does to the list: `ui/src/side/boards.ts`
- `ui/src/design/`: the parts new screens are built from (`index.ts` is the one import, `DESIGN.md` says which part for what); `living/` is the page that shows them, Lively beside Calm; `templates/` is what to copy for a page, panel, block, popup, menu, question or phone sheet; `look/` is the window `npm run look` photographs; `kit/` turns the short tags of a loose page into the same parts
- `ui/src/side/own-desk.tsx`: the agent's own desk close up in the widget Now, with the faces, lamps and the light between two of them; `ui/src/side/flow-line.tsx` draws the flowing line on it from the numbers of `ui/src/side/flow.ts`; `ui/src/side/alive.tsx`: the small living parts widgets share (a face with its mood, words that roll in, rows that glide or light up); `ui/src/side/rolling.tsx`: numbers whose digits roll; `ui/src/side/icons.tsx`: the small pictures before the names
- `ui/src/lib/moods.ts`: how every agent feels, worked out by the left side and read by the right one, so a face moves on both sides in the same moment
- `ui/src/side/arrange.ts`: arranging a board: what is saved for one agent or for all, the way back, and the line of the first visit; by hand, also outside of Arrange by the title line, and by the corner: `drag.ts`; pinned blocks that stay in sight: `pins.ts`; every choice with the glass drop that slides: `choice.tsx`; blocks that glide to their place: `glide.ts`. On a computer it is edited as on an iPhone: every step with its way back in `ui/src/side/steps.ts`, the menu of one widget in `ui/src/side/menu.tsx`, a right click or a resting finger in `ui/src/side/press.ts`, its back in `ui/src/side/back.tsx` with the rows of `ui/src/side/style-rows.tsx`, and Add widget with the widgets at work in `ui/src/side/sheet.tsx`. Who has a widget: the sheet with the desks of the left side `ui/src/side/who.tsx`, giving with its way back `ui/src/side/give.ts`, the sign at the pointer on the way to a desk `ui/src/side/carry.ts`, the desks as the left side shows them `ui/src/lib/seated.ts`, and the widgets of a group chat `ui/src/side/room-board.tsx`. On a phone: the ready-made boards, the tray and the window for size and style in `tools.tsx`
- `ui/src/side/made-frame.tsx`: a widget an agent made, at work on the board: its page in a locked frame while it is in sight, its live data, the question before it switches something, and what went wrong in it with one press for its agent to repair it; `made-wire.ts`: the line to the frame, and what counts as a press; `letters.ts`: the letters of the look for it, which it cannot load itself; `made-run.ts`: a widget that hangs is stopped and does not start again by itself; `made-words.ts`: the names of what it may control; `tell-agent.ts`: a message to the agent from the board
- `ui/src/side/live-page.tsx`: a running page of this computer in its block: the question with its address, the frame while it is in sight, loaded once also when the page is here before the yes for it, bigger without starting again, and one sentence when it cannot show; how a test presses inside a frame: `test/frame-press.js`
- `ui/src/side/blocks/`: one file per block (Now, Messages, `gallery.tsx` for the pictures, files, links and pins of the chat, Files, Terminal, About, `made.tsx` for the widgets agents make, and `page.tsx` for a running page of this computer); `index.ts` is the list, `ui/src/side/types.ts` says what a block has; what they work out: `work.ts`, `same.ts`
- `ui/src/classic/side-activity.tsx`: the page Activity: the line from the start to the answer with the face at the step it is on, the card of what it does now, rows that open, every other state, and "What it does" for a closed panel; where each row stands on the line: `ui/src/lib/way.ts`; style in `ui/src/styles/side-activity.css`; shared test desk: `test/activity-desk.js`
- `ui/src/classic/side-tab.ts`: the page of the right side that is open; nothing is the board
- `ui/src/classic/side-frame.tsx`: its frame: the head with Back, the page for a saved name also of the old tabs (`sidePage`), the bar at the bottom that says what the agent does; style in `ui/src/styles/side.css`
- `ui/src/classic/edge.tsx`: the two edges a person drags, of the list (`rex-list-width`) and of the side panel (`rex-side-width`); how wide they may be in this window is in `public/glass.css` (`--left-now`, `--side-now`), style in `ui/src/styles/edge.css`
- `ui/src/classic/panes.ts`: the list and side panel shown or hidden; on a phone the side panel is a sheet that starts closed (Side panel in the chat head's More menu opens it); a hidden list comes back from a thin edge on the left (`RailEdge` in `ui/src/routes/__root.tsx`) or a swipe in from the left on a phone
- `public/agent-loop.js`: loop with no task source
- `public/ai-names.js`: AI names
- `public/schedule-rule.js`: repeat rule for scheduled messages, shared by the server and the form preview
- `public/ai-logos.js`: AI logos
- `ui/src/features/pages/knowledge.tsx` and `ui/src/lib/graph.ts`: Knowledge page and its graph
- `public/graph-worker.js`: its physics

### Settings and setup

- `ui/src/features/settings/signing.tsx`: Settings, "Signing in"; its rows' changes are in `signing-do.tsx`, codes and passkeys in `signing-keys.tsx`, "It was not me" in `signing-left.tsx`
- `ui/src/features/settings/tab-connectors.tsx`: Settings, Connectors
- `public/guides/settings-tour-steps.js`: their text
- `ui/src/components/chat/setup.tsx`: setup checklist
- `ui/src/routes/signin.tsx`: sign-in page. Its screens are in `ui/src/features/signin/`: `steps.ts` (which screen is shown), `use-signin.ts` (what it knows and does), `screens.tsx` (their words), `parts.tsx` (fields, buttons, the code, the recovery key), `calls.ts` (calls), `local.tsx` (a checkout without accounts)
- `ui/src/features/signin/visit.tsx` and `use-visit.ts`: the first visit: name, password, second step, in, then one button into the desk. The desk is made with the password; whoever closes the window after that is not asked again
- `ui/src/features/welcome/`: the welcome of a new desk. `gate.tsx` (when it shows), `who.ts` (whether this desk gets all questions, only the AI one, or none), `questions.tsx`, `opening.tsx` (the logo becomes the desk), `tour.tsx` (five stops, also "Take the tour"), `spots.ts` (the places on the desk it points at), `week.tsx` and `starters.tsx` on the new desk; `survey.tsx` holds the two questions the server asks for later
- `ui/src/features/new-agent/`: the window for a new agent. `open.tsx` (opens it, one at a time), `window.tsx` (the window, on the phone a sheet, and what a press starts), `lineup.tsx` (the ring of faces, and the one made out of own words), `team.ts` (who stands in it and their first jobs), `own-words.ts` (which words ask for whom, in three languages; no AI is asked), `make.ts` (the AIs, the projects, the agent and its first words), `sign-in.tsx` (no AI yet), `flight.tsx` (face and words fly into the chat), `habit.tsx` (the offer under an answer to do it again by itself)
- `ui/src/features/signin/frame.tsx`, `room.ts` and `ui/src/styles/signin.css`: the one place that says how the sign-in page looks. `<Room>` stands once around every screen of the way in, `<Frame>` is one screen and says how far the door stands open. Under the door every screen gets the same height (`STEADY`), so the door and the title never move; longer words make the page longer
- `public/door/door.js`, `door.css` and `public/door/v1/`: the 3D door, as pictures. The start page in `rex-desk-api` uses the same files, so change both together; new pictures get a new folder name
- `ui/src/features/signin/walk-in.ts`: the open door is carried over to the desk's page while the desk loads
- `public/google.svg`: Google's own mark for its button
- `public/social-icons.js`: brand icons in the survey
- `ui/src/components/star.tsx`: GitHub star card
- `ui/src/components/update.tsx`: update card
- `ui/src/components/solid-slider.tsx`: see-through window slider

### Phone

- `public/sw.js`: service worker: cached files, push notices
- `public/pwa.js`: registers it
- `ui/src/lib/webpush.ts`: turn on phone notifications
- `public/install-guide.js`: install on a phone
- `ui/src/lib/warm.ts`: loads the other pages one after the other once the desk shows, never while the person presses or types
- `ui/src/lib/full-height.ts`: an installed iPhone app on iOS 26+ whose page stops above the home bar gets `ios-short` (no bottom inset added); `kb-open` while the on-screen keyboard is up (small bottom gap)
- `ui/src/lib/stale-build.ts`: a phone page left open on an old desk build loads the new one, once per build
- `public/presence.js`: is this window in front, and is it seen at all. Only while a page is seen are the limits of the Claude accounts asked for, at most every five minutes (`Desk.limitsSeen`): that opens their sign-in files, so no timer may do it (`test/sign-in-files.test.js`)

### Voice

- `ui/src/lib/speak.ts`: reads aloud, Voice mode speech
- `public/recorder.js`: microphone
- `public/voice-stream.js`: live dictation
- `public/voice-live.js`: its decisions
- `public/voice-phrases.js`: fixed Voice mode sentences
- `public/voice-orb.js`: Voice mode orb

### Shared pieces

- `public/help-mail.js`: the address a person writes to for help, for the server and the page
- `public/html.js`: escapes HTML
- `public/i18n.js`: `t()` and languages
- `public/i18n-static.js`: Khmer on small pages
- `ui/src/components/ask-box.tsx`: the app's small box with one thing to type in it
- `ui/src/components/prove.tsx`, `ui/src/components/six.tsx` and `ui/src/styles/prove.css`: the box "Is it you?" before a change to how someone gets in: `proven(call, why)`
- `ui/src/components/controls.tsx` and `ui/src/styles/controls.css`: buttons, menus (a sheet on a phone), segments, search field and day picker shared by Tasks, Babysit and Agents online
- `ui/src/components/picker.tsx`: the app's own dropdown
- `public/confirm.js`: the app's own "Are you sure?"
- `public/layers.js`: which popup is on top
- `public/boot-watch.js`: notice when the page fails to load, and show a small "Reconnecting" line while the server does not answer (it puts the line in the page's `.note-slot`). It is also the first to see that a phone was signed out: the page then clears what it keeps in the browser (`rex-out`, `ui/src/lib/api.ts`)
- `public/theme.js`: theme, text size, and Calm (plain lists, a still background)
- `public/see-through.js`: see-through window value (Windows), shared by `ui/src/components/solid-slider.tsx` in the window bar and Settings
- `public/win-bar.js`: desktop window bar
- `public/waterfest-scene.js`: Water Festival scene
- `public/pin-motion.js`: pin animation

## Everything else

- `scripts/browser-test.js`: the recorded end-to-end test (`npm run test:browser`)
- `scripts/verify.js`: syntax check of every file
- `scripts/model-ids-check.mjs`: fixed model names written in code (runs in `npm test`)
- `scripts/design/kit.mjs`: `npm run kit -- <folder or page.html>`, the kit for loose drawings and reports (`docs/design/kit/start.html`), or one file of such a page
- `scripts/design/names.mjs`: writes `docs/design/NAMES.md` out of the real styles
- `scripts/design/look.mjs`: `npm run look -- <file>`, two sheets of pictures of a new thing in the app, and ten questions about it
- `scripts/design/build.mjs`: makes the living page of the design parts, one file that needs no server
- `scripts/design-hints.mjs`: what the design check says to use instead (the nearest name, the part), and its advice
- `lint/route-tree.mjs`: makes `ui/src/routeTree.gen.ts` for the type check, so a fresh checkout needs no build first
- `scripts/design-check.mjs`: new code in ui/src that breaks docs/DESIGN-RULES.md, or a centered page column that breaks docs/LAYOUT-RULES.md
- `scripts/black-screen-heal-test.ps1`: freezes a test desk's WebView2 GPU process (port 4337, never 4317) and checks the window draws again by itself (`desktop/src-tauri/src/heal.rs`)
- `scripts/webview2-watch.ps1`: read-only log of which WebView2 process is replaced while the window heals
- `scripts/review-check.mjs`: CI check that a ui/src change carries its Design review (and Layout review) answers in the commit message or pull request description
- `lint/check.mjs`: `npm run lint`, all code against docs/CODE-RULES.md (settings in `.oxlintrc.json`); `lint/rules.mjs` runs Oxlint and compares with `lint/old-breaks.json`, the breaks from before the rules
  - `lint/our-rules.js`: rules of our own, like text put together for a shell; `lint/hasty-read.js`: a browser test that reads the page once right after a press (`test/becomes.js` waits instead); `lint/change-check.mjs`: the check of one commit (`.githooks/`) or of a push (CI); `lint/new-copies.mjs`: code that was copied; `lint/imports.mjs`: a file a commit needs and does not hold
  - `lint/tests-for.mjs`: names the tests a change can break: those that read a changed file as text, hold a sentence from the changed code or import it
- `scripts/i18n-keys.mjs`: texts with no Khmer yet
- `scripts/release-desktop.mjs`: publishes the installers of one system, corrects notes, cleans up old versions
- `scripts/release-bucket.mjs`: reads and writes the downloads bucket; a write over a copy that changed meanwhile is refused
- `scripts/try-installers.ps1`, `scripts/try-installers.sh`: try them in CI (every wait capped; `test/try-installers.test.js`). On Windows also: an update while an agent works, a new version that does not start or ends before its desk is open, an uninstall that leaves nothing
- `scripts/watch-installed.ps1`: on a test computer only, writes down every program the installed Rex Desk starts and every file that comes, during ten idle minutes and one update. It only reports
- `scripts/click-app/click-app.mjs`: the click test of the installed app in CI, step by step, with a picture of each and a video when it fails (`test/click-app.test.js`)
  - `native.mjs` with `windows-ui.cs` and `macos-ui.swift` clicks on Windows and Mac; `linux.mjs` with `finder.mjs` on Linux; `wait.mjs` caps every wait
  - `stand-ins.mjs`: the stand-in account service and AI, so no key is needed; `recorder.mjs`: pictures and video; `picture.mjs` (with `windows-read.ps1` on Windows): reads the words in a picture; `step.mjs`: when a step passes, and "picture not read" when a person must look at its picture; `spot.mjs`: where to press
  - `report.mjs`: one result page and one line per system from a finished run; `ready.mjs`: says whether the Mac version may go out, also without the Mac clicks when that was chosen and GitHub had no Mac
- `scripts/computer-windows.ps1`: Windows worker of `src/computer.js`
- `scripts/electron-isolation.cjs`: keeps a tested Electron app apart
- `scripts/tidy-worktrees.mjs`: removes old loose worktrees
- `scripts/make-tour-voice.js`: voices the Settings tours
- `scripts/agent-guard.mjs`: hook that refuses dangerous commands and says what to do instead (`.claude/settings.json`); `scripts/guard-words.mjs` takes a command apart for it
- `scripts/start-flow-tomcat.ps1`, `scripts/war-check.mjs`, `scripts/war-setup.mjs`: Flow and Morningmate projects
- `desktop/stage.mjs`, `desktop/version.mjs`: pack and version the desktop app; `desktop/pack.mjs` makes its few files with esbuild, not shortened. A new program or worker that is started by its own path, a file the code looks for beside itself, or a package that finds its own files is named there; `test/packed-app.test.js` packs the app and uses it; `desktop/engine.mjs` makes the Node of the Windows app a program of ours (name, icon, version; `src/engine.js` has its name); `desktop/src-tauri/` is the app itself; `desktop/build.mjs` runs `tauri build` and, with `REXDESK_SIGN=1`, signs the Windows app and installer with a certificate from the Windows store picked by `REXDESK_SIGN_THUMBPRINT` or `REXDESK_SIGN_SUBJECT`; `desktop/certum-login.mjs` logs SimplySign Desktop in on the Windows CI runner so it can sign; `desktop/check-signed.mjs` fails the build when a Windows file is not signed, without naming the certificate in the log; `desktop/check-log.mjs` is the last job of a build and fails the run when its public logs show who signs, a key or a token (`test/public-logs.test.js` also reads the workflow files for steps that could); `desktop/keys/rex-desk-linux.asc` is the public key that checks the signed Linux packages
- `skills/`: skills that ship with Rex Desk
- `test/`: see [TESTING.md](TESTING.md)
