# Code map

Find the job in the first table, open that file, and search for the name given. Each file appears once in the lists below. `test/map.test.js` fails when a code file is missing here.

## Where do I change X

| To change | Start in |
|---|---|
| An agent tool (`desk_*`) | `src/mcp.js` `createMcp`; less-used tools are hidden behind `DEFERRED_TOOLS` |
| An HTTP route (`/api/...`) | `src/server.js` `createApp`; search for the path |
| The prompt an agent gets | `src/coordinator.js` `prompt`, `taskPrompt`; standing rules in `src/specialists.js`; clones in `src/shadow-clone.js` `prompt` |
| What happens during or after a turn | `src/coordinator.js` `execute` |
| Handing a task to another agent, or its report back | `src/team.js` `delegate`, `turnEnded`, `finish`, `deliver` |
| Playbook steps or their default text | `src/memory.js` `PLAYBOOK_TRACKS`; moves in `src/coordinator.js` `applyStepSignal` |
| Task fields, numbers, or lane order | `src/local-tasks.js`; checks in `src/task-order.js` `orderPlan` |
| Clone limits, folders, or merge back | `src/shadow-clone.js` `ShadowClones` |
| The message box | `public/chat-composer.js` |
| How a message looks | `public/chat-markdown.js` for text, `public/chat-activity.js` for steps, `public/chat.css` for style |
| A Settings page | `public/chat-settings.js` `SECTIONS`; Connectors, Storage, and Local AI have their own `chat-*.js` file |
| Needs you | `public/chat-inbox.js` (classic), `ui/src/components/tasks/inbox.tsx` (new look); questions start in `src/coordinator.js` `ask`, `answer` |
| Tasks pages in the new look | `ui/src/components/tasks/`: `list.tsx` List, `lanes.tsx` Lanes and Tree, `task.tsx` task page; data in `ui/src/lib/tasks.ts`, edits in `ui/src/lib/task-actions.ts` |
| Sidebar | `public/chat-sidebar.js`, groups in `public/chat-groups.js` |
| UI text or Khmer | `t('English text')` in the page, Khmer in `public/i18n/km.json`; run `node scripts/i18n-keys.mjs` |
| Colors and themes | `public/themes.css`, `public/theme.js` |
| A connector in the catalog | `public/connectors/catalog.json`; saving in `src/connector-catalog.js` |
| MCP connector sign-in | `src/mcp-signin.js` `start`, `renew` |
| Notifications | `src/notify.js` `Notifier`; phone push in `src/webpush.js` and `public/sw.js` |
| Models or efforts offered | `src/choices.js`, plus the file of that AI |
| Stored records or settings | `src/store.js` |
| What syncs to the cloud | `src/turso.js` `shared`, `enqueue` |
| Plans and prices | The other repository, `rex-desk-api/src/billing.ts`; the desk only shows them |

## Flows

**Agent turn.** `public/chat-composer.js` sends the message to `src/server.js`. `Desk.say` in `src/coordinator.js` queues it, and `Desk.execute` runs the turn. The runner depends on the AI: `src/runners.js` (Claude Code), `src/codex.js`, `src/antigravity.js` (Gemini), or `src/local-runner.js`. `src/hosts.js` can run it in its own process (`src/agent-host.js`) so it survives a restart. When the turn ends, `execute` calls `waits.turnEnded` and `team.turnEnded`.

**Fresh start.** `Desk.freshStart` writes the handoff file with `handoffFacts`, then starts a new session. `compactSweep` and `compactAtLimit` compact a long chat in place.

**Team task.** The tool `desk_team_task` in `src/mcp.js` calls `Team.delegate`. `startNext` and `workerTurn` start the worker. `turnEnded` then `finish` store the result, and `deliver` starts a turn in the chat the manager gave it from.

**Playbook step.** `Desk.applyStepSignal` moves a step when tests pass, the person answers, a push goes out, or a handoff lands. `stepByOwner` and `reviewVerdict` serve `desk_step`.

**Waits and jobs.** `desk_wait` and `desk_job` reach `Waits` in `src/waits.js`. `check` looks on a timer and `wake` starts the next turn.

**Shadow clone.** `ShadowClones.clone` makes a worktree (`worktree`, `linkPackages`), `prompt` briefs the clone, and `bringBack` merges its commits. `src/link-guard.js` `safeRemoveWorktree` removes the `node_modules` link before the folder.

**Phone.** The desk keeps one socket to `api.rexdesk.dev` (`PhoneRelay` in `src/phone-relay.js`, frames in `src/phone-relay-frame.js`). Each request is replayed on the local server, so the phone shows the same `public/` files. The other end is `rex-desk-api/src/relay.ts`.

**Account sign-in.** `public/chat-signin.js` calls `src/server.js`, which uses `accountSignIn` and `AccountLink` in `src/rexdesk-account.js`. Local passphrase accounts are in `src/accounts.js`. AI sign-ins are in `src/agents.js`.

**Connector sign-in.** `startMcpSignIn` in `public/chat-connectors.js` reaches `McpSignIn` in `src/mcp-signin.js`. Agents then call the server through `src/mcp-bridge.js`, which never shows them the token.

**Cloud sync.** Every saved record in `src/store.js` goes to the outbox of `TursoSync` in `src/turso.js`; `flush` uploads and `pullShared` downloads. It runs after the local save and never delays it. `src/peers.js` carries chats and commands between computers, and `src/file-backup.js` carries files.

**Billing.** The desk opens Stripe through `billingCheckout` and `billingPortal` in `src/rexdesk-account.js`. `public/chat-settings.js` draws the plan. Everything else is in `rex-desk-api`.

**Release.** `.github/workflows/desktop.yml` stamps the version (`desktop/version.mjs`), packs Node and the server (`desktop/stage.mjs`), builds the Tauri app in `desktop/src-tauri/`, tries the installers, and publishes with `scripts/release-desktop.mjs`. Installed apps update through `src/updates.js` and `public/chat-update.js`.

## Server: `src/`

### Core

- `src/server.js`: HTTP server, every route, startup, updates when idle, restart
- `src/coordinator.js`: `Desk`: turns, queue, prompts, usage limits, steps, publishing
- `src/store.js`: SQLite records, settings, encryption, versions
- `src/mcp.js`: the `desk_*` tools agents call
- `src/stdio.js`: MCP over stdin and stdout, passed on to the running desk
- `src/toolbox.js`: `desk_find` and `desk_run`: the person's other MCP tools and skills
- `src/processes.js`: running programs, git helpers, making worktrees, free ports
- `src/headless.js`: starts programs with no console window on Windows
- `src/stall-watch.js`: logs what the server was doing when it froze
- `src/app-guard.js`: stops agents from harming Rex Desk itself

### AIs and runners

- `src/runners.js`: Claude Code runner
- `src/codex.js`: Codex runner and the list of AIs
- `src/antigravity.js`: Gemini runner, through Google's `agy`
- `src/local-runner.js`: short-prompt runner for local models
- `src/local-ai.js`: local models through Ollama and the API bridge
- `src/openrouter.js`: OpenRouter keys and models
- `src/hosts.js`: runs an agent in its own process
- `src/agent-host.js`: that separate process
- `src/line-rpc.js`: JSON-RPC client over a program's stdin and stdout
- `src/models.js`: models the signed-in Claude Code offers
- `src/choices.js`: model, effort, and mode lists
- `src/agents.js`: sign-in, status, and sign-out of AI accounts
- `src/typesafe.js`: typed AI questions through OpenRouter

### Agents and teamwork

- `src/specialists.js`: agent cards: name, rules, lessons, work hours
- `src/agent-notes.js`: each agent's soul and memory
- `src/agent-tools.js`: skills, commands, and MCP servers an agent has
- `src/market.js`: Market: skills and MCP servers, switched on per agent or team
- `src/team.js`: tasks one agent gives another
- `src/rooms.js`: group chats, mentions, meetings
- `src/waits.js`: waits on CI, processes, and files; background jobs
- `src/schedules.js`: scheduled messages
- `src/shadow-clone.js`: clones: one copy of an agent per task
- `src/handoff.js`: text to paste into another AI
- `src/handover.js`: moves an agent to another computer
- `src/work-notes.js`: live notes per task
- `src/memory.js`: project pages, notes about the person, playbooks
- `src/knowledge.js`: knowledge graph data
- `src/project-rules.js`: per-project rules, moving agents between computers
- `src/a2a.js`: A2A server for outside agents
- `src/net.js`: messages between two people's agents
- `src/reports.js`: finished-work notes to the person
- `src/report.js`: weekly report
- `src/risk.js`: risk score before an automatic pull request

### Tasks, projects, and files

- `src/local-tasks.js`: Rex Desk's own tasks, steps, and lanes
- `src/task-order.js`: check every task change passes
- `src/providers.js`: sync from Flow, Morningmate, and other trackers
- `src/connectors.js`: tracker definitions and saved connections
- `src/orbit.js`: Orbit tasks
- `src/orbit-report.js`: files bug and feature reports in Orbit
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
- `src/worktree-cleanup.js`: removes merged, clean worktrees
- `src/work-folder.js`: where worktrees and temp files go
- `src/link-guard.js`: removes links before a folder is deleted or installed
- `src/live-checkout.js`: pulls the checkout the desk runs from
- `src/files.js`: file window: open, save, preview
- `src/file-edit.js`: safe edits of text and `.env` files
- `src/images.js`: picture types and cached task images
- `src/pins.js`: pinned files and links
- `src/folders.js`: data, memory, and media folders, and moving them
- `src/disk.js`: free disk space
- `src/storage.js`: Settings, Storage
- `src/storage-scan.js`: folder sizes for Storage
- `src/storage-worker.js`: runs that scan off the main thread

### Sign-in, cloud, and phone

- `src/rexdesk-account.js`: Rex Desk account: sign-in, cloud key, billing
- `src/accounts.js`: local passphrase accounts
- `src/mcp-signin.js`: OAuth sign-in to MCP servers
- `src/mcp-bridge.js`: calls signed-in MCP servers without showing the token
- `src/mcp-guard.js`: keeps MCP secrets from leaking
- `src/connector-catalog.js`: connector catalog, check, and save
- `src/sealed.js`: locks a secret typed on another device
- `src/keychain.js`: macOS Keychain
- `src/native.js`: the app's own Windows program: sealing and staying awake
- `src/github.js`: GitHub accounts and sign-in
- `src/turso.js`: cloud sync
- `src/turso-setup.js`: one-click Turso sign-in
- `src/file-backup.js`: cloud copy of files
- `src/notes-merge.js`: merges notes from two computers
- `src/peers.js`: sync between the person's computers
- `src/peer-files.js`: files that are on another computer
- `src/chat-split.js`: two copies of one chat after a move
- `src/phone-relay.js`: phone through `api.rexdesk.dev`
- `src/phone-relay-frame.js`: its binary frames
- `src/phone-https.js`: phone through Tailscale
- `src/webpush.js`: phone notifications
- `src/notify.js`: notifications on this computer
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
- `src/monitor.js`: Memory page: running programs
- `src/open-default.js`: opens a file or link in its usual program
- `src/dev-setup.js`: development switch that skips setup
- `src/anywhere.js`: removes leftover Jev startup entries

Tool lists read as data: `src/agent-reach-tools.json`, `src/obscura-tools.json`.

## Page: `public/`

Plain HTML, CSS, and JavaScript with no build step. `public/chat.html` is the app. The phone shows the same files.

### Page and chat

- `public/chat.js`: main page: routing, refresh, chat feed, Team tab, accounts menu
- `public/chat-composer.js`: message box, pickers, slash and @ menus, dictation
- `public/chat-markdown.js`: message text
- `public/chat-activity.js`: agent steps and file changes
- `public/chat-copy.js`: copy button under a reply
- `public/chat-media.js`: media, files, and links of a chat
- `public/chat-pins.js`: pins
- `public/chat-work.js`: finished report line
- `public/chat-subagents.js`: sub-agent cards
- `public/chat-worktrees.js`: worktree cards and tab
- `public/chat-shadow.js`: clones
- `public/chat-split.js`: chats side by side
- `public/chat-sidebar.js`: agent and group lists
- `public/chat-groups.js`: sidebar folders
- `public/chat-sidetabs.js`: icon tabs on the right
- `public/chat-rooms.js`: group chats and the task pages (classic look)
- `public/chat-lanes.js`: Tasks: Lanes and Tree (classic look)
- `public/chat-playbook.js`: playbook step row
- `public/chat-inbox.js`: Needs you (classic look)
- `public/chat-island.js`: pill at the top
- `public/chat-notices.js`: notifications
- `public/chat-palette.js`: Ctrl+K search
- `public/chat-viewer.js`: picture viewer
- `public/chat-files.js`: file window in the app
- `public/files-window.js`: file window on its own page

### Agents

- `public/chat-agents.js`: agent profile page
- `public/chat-card.js`: small agent card
- `public/chat-notes.js`: Soul and Memory tabs
- `public/chat-avatar.js`: picture picker
- `public/avatars.js`: built-in pictures
- `public/rex-core.js`: Rex Agent's picture
- `public/chat-pick-agents.js`: choose agents
- `public/chat-where.js`: which computer an agent works on
- `public/agent-loop.js`: loop with no task source
- `public/ai-names.js`: AI names
- `public/ai-logos.js`: AI logos
- `public/chat-graph.js`: knowledge graph
- `public/graph-worker.js`: its physics
- `public/chat-market.js`: Market
- `public/chat-net.js`: agents online, A2A
- `public/chat-exp.js`: Experimental

### Settings and setup

- `public/chat-settings.js`: Settings: plan, voice, backup, projects, About
- `public/chat-connectors.js`: Settings, Connectors
- `public/chat-trackers.js`: Flow and Morningmate cards
- `public/chat-local-ai.js`: Settings, Local AI
- `public/chat-storage.js`: Settings, Storage
- `public/chat-devices.js`: Devices
- `public/chat-monitor.js`: Memory page
- `public/chat-settings-tour.js`: Settings tours
- `public/guides/settings-tour-steps.js`: their text
- `public/chat-setup.js`: setup checklist
- `public/chat-tour.js`: setup tour, survey, folders list
- `public/chat-tour-ai.js`: choose your AI
- `public/chat-firstrun.js`: connect your AI
- `public/chat-signin.js`: sign-in screen
- `public/login-scene.js`: its backdrop
- `public/social-icons.js`: brand icons in the survey
- `public/chat-star.js`: GitHub star card
- `public/chat-update.js`: update card

### Phone

- `public/sw.js`: service worker: cached files, push notices
- `public/pwa.js`: registers it
- `public/chat-webpush.js`: turn on phone notifications
- `public/install-guide.js`: install on a phone
- `public/presence.js`: is this window in front

### Voice

- `public/chat-speak.js`: reads aloud, Voice mode speech
- `public/recorder.js`: microphone
- `public/voice-stream.js`: live dictation
- `public/voice-live.js`: its decisions
- `public/voice-phrases.js`: fixed Voice mode sentences
- `public/voice-orb.js`: Voice mode orb

### Shared pieces

- `public/html.js`: escapes HTML
- `public/i18n.js`: `t()` and languages
- `public/i18n-static.js`: Khmer on small pages
- `public/chat-pick.js`: the app's own dropdown
- `public/confirm.js`: the app's own "Are you sure?"
- `public/layers.js`: which popup is on top
- `public/chat-skeleton.js`: grey loading rows
- `public/boot-watch.js`: notice when the page fails to load
- `public/theme.js`: theme and text size
- `public/chat-glass.js`: glass look
- `public/see-through.js`: see-through window
- `public/win-bar.js`: desktop window bar
- `public/waterfest-scene.js`: Water Festival scene
- `public/pin-motion.js`: pin animation

## Everything else

- `scripts/browser-test.js`: the recorded end-to-end test (`npm run test:browser`)
- `scripts/verify.js`: syntax check of every file
- `scripts/i18n-keys.mjs`: texts with no Khmer yet
- `scripts/release-desktop.mjs`: publishes the installers
- `scripts/try-installers.ps1`, `scripts/try-installers.sh`: try them in CI
- `scripts/computer-windows.ps1`: Windows worker of `src/computer.js`
- `scripts/electron-isolation.cjs`: keeps a tested Electron app apart
- `scripts/tidy-worktrees.mjs`: removes old loose worktrees
- `scripts/make-tour-voice.js`: voices the Settings tours
- `scripts/agent-guard.mjs`: hook that refuses dangerous commands (`.claude/settings.json`)
- `scripts/start-flow-tomcat.ps1`, `scripts/war-check.mjs`, `scripts/war-setup.mjs`: Flow and Morningmate projects
- `desktop/stage.mjs`, `desktop/version.mjs`: pack and version the desktop app; `desktop/src-tauri/` is the app itself
- `skills/`: skills that ship with Rex Desk
- `test/`: see [TESTING.md](TESTING.md)
