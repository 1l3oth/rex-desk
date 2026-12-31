# Feature map

From a screenshot to the feature and its code, without searching.

- Find a word you can read in the picture in **Words on screen** below (Ctrl+F). Those words are unique to one feature.
- Every feature's root element carries `data-feature="<id>"`, the id in brackets after its name. In the browser, `document.querySelector('[data-feature=chat]')` finds it.
- Each entry gives the UI files, the server side, and the tests that cover it. Reference shots live in `docs/feature-map/`.
- `test/feature-map.test.js` fails when a new screen, page, panel or feature file has no entry here, when a `data-feature` id has no entry, or when a file named here is gone.
- Read this first in the Trace step of feature work. `docs/MAP.md` lists every file by folder; this page lists them by what the person sees.

| Where | Features |
| --- | --- |
| Chat | Chat, Chat header, Message box, Sending state, Live reply, Decision card, Work report, Clones, Pins, Picture viewer, Voice mode, Setup list, Side panel |
| Lists and shell | Sidebar, Chat list, Window bar and routes, Phone tab bar, More sheet, Files and Reconnecting in the bar, Phone offline bar, Island, Notifications, Command palette, Keyboard shortcuts, Update card, Support card, Guide, Errors and loading |
| Rooms | Group chat, Group chat side panel |
| Work | Needs you, Tasks, Task page, Playbooks, Worktrees, Project page |
| Agents and people | New agent, Agent page, Market, Knowledge (about you), Outside AIs |
| Computer | Your AIs, Devices, A new phone asks to come in, Monitor, Experimental, Files window, Project files, Your terminals |
| Start | Sign-in, First visit, Welcome, Your first week, Is it you?, First run |
| Settings | Settings window and its tabs |

## Chat

### Chat (`chat`)
- **Words on screen:** "Load earlier messages", "Show earlier messages", "Go to the newest messages", "New messages", "Nothing recorded yet."
- **UI:** `ui/src/components/chat/page.tsx` (root: `Stage feature="chat"`), `ui/src/routes/chat.$runId.tsx`, `ui/src/routes/chat.index.tsx` (the main chat, Rex Agent), `ui/src/routes/index.tsx` (opens the last chat), `ui/src/components/chat/items.tsx`, `ui/src/components/chat/work.tsx` (the light line while an agent works, and its steps after) with `ui/src/design/line` and `public/work-line.css`, `ui/src/components/chat/cards.tsx`, `ui/src/components/chat/activity.tsx`, `ui/src/components/chat/sidebits.tsx`, `ui/src/classic/stage.tsx` (the Stage frame every page sits in), `ui/src/lib/chat.ts`.
- **Server:** `src/server.js` `/api/runs/:id/messages`, `/api/state`, `/api/events`; store `run`.
- **Tests:** `test/chat-first-open.test.js`, `test/chat-opens-at-end.test.js`, `test/chat-long-follow.test.js`, `test/long-chat.test.js`, `test/new-look-chat.test.js`, `test/light-line.test.js`, `test/light-line-browser.test.js`.
- **Shots:** ![desktop](feature-map/chat-desktop.png) ![phone](feature-map/chat-phone.png)

### Chat header (`chat-head`)
- **Words on screen:** "Open in its own window", "Keep on top", "Open on phone", "Last steps", "Side panel".
- **UI:** `ui/src/components/chat/head.tsx`, `ui/src/lib/chat-head.ts`.
- **Tests:** `test/chat-head.test.js`, `test/chat-head-ui.test.js`, `test/detach-window.test.js`.
- **Shots:** ![desktop](feature-map/chat-head-desktop.png) ![phone](feature-map/chat-head-phone.png)

### Message box (`composer`)
- **Words on screen:** "Message, / for commands, hold Space to talk", "Attach a file or image", "Attach a folder", "Agent settings", "Context in this chat", "Start fresh".
- **UI:** `ui/src/components/chat/composer.tsx`, `ui/src/components/chat/settings-chip.tsx`, `ui/src/components/chat/context-ring.tsx`, `ui/src/components/chat/options.tsx`, `ui/src/components/chat/float-pop.tsx`.
- **Tests:** `test/composer.test.js`, `test/composer-settings-chip.test.js`, `test/composer-ai-per-chat.test.js`, `test/composer-drafts.test.js`, `test/chat-attachments.test.js`.
- **Shots:** ![desktop](feature-map/composer-desktop.png) ![phone](feature-map/composer-phone.png)

### Sending state (no own root; a `.msg.mine.sending` bubble in the chat)
- **Words on screen:** "Not picked up yet. Kept here; send again if needed.", "Starting the agent…", "Sending…", "Still on its way to".
- **UI:** `ui/src/lib/outbox.ts` (`stillSending`), drawn in `ui/src/components/chat/page.tsx`.
- **Tests:** `test/chat-outbox.test.js`, `test/chat-picked-up-browser.test.js`, `test/resend.test.js`.

### Live reply (`chat-live`)
- **Words on screen:** "Thinking", "Loading the conversation…", "Files it touched".
- **UI:** `ui/src/components/chat/live-wait.tsx`, `ui/src/classic/live.ts`.
- **Tests:** `test/live-reply-ui.test.js`, `test/phone-typing-still.test.js`.

### Decision card (`decision`)
- **Words on screen:** "Needs your OK", "Approve once", "Always allow for this run", "Send answers", "Skip", "Open in Needs you".
- **UI:** `ui/src/components/chat/decision.tsx`.
- **Server:** `/api/interactions/:id/answer`, `/api/interactions/ok-all`; store `interaction`.
- **Tests:** `test/answer-now-label.test.js`, `test/ask-schema.test.js`, `test/parked-ask.test.js`, `test/question-card.test.js`.

### Work report (`work-report`)
- **Words on screen:** a note under the chat when handed work ends: "Done", "All done", "All finished: ... done, ... failed", "... done, ... not done", "1 still running", "2 still running", "Stopped on a usage limit", "It carries on by itself at", "Its Claude sign-in has ended", "It carries on by itself after a new sign-in", with an "Open" button.
- **UI:** `ui/src/components/chat/sidebits.tsx` (`WorkReport`).
- **Server:** `src/team.js`, `src/reports.js`.
- **Tests:** `test/team-reports.test.js`, `test/handed-job-card.test.js`.

### Clones (`clones`)
- **Words on screen:** "Clones of", "Stop all clones", "Clone of", "Hand back to".
- **UI:** `ui/src/components/chat/clones.tsx`; the lines under an agent in the lists: `ui/src/classic/clone-lines.tsx`.
- **Server:** `src/shadow-clone.js`, `/api/shadow/*`; store `shadow`. A finished clone goes with `src/clone-close.js`, `src/clone-work.js` and `src/slow-remove.js`.
- **Tests:** `test/shadow-clone.test.js`, `test/shadow-clone-slots.test.js`, `test/clone-close.test.js`, `test/clone-slash.test.js`, `test/clone-rows.test.js`.
- **Shots:** ![desktop](feature-map/clones-desktop.png)

### Babysit (`babysit`)
- **Words on screen:** "Babysit for me", "Babysitting 3", "2 for you", "2 questions", "answered 3", "Learning first", "Who should I watch?", "All of shop", "Start babysitting 3", "Pick someone first", "Open Babysit", "Change who", "Turn off".
- **UI:** `ui/src/components/chat/babysit.tsx` (the picker, and the pill beside "..." in the chat head that opens the page; faces and a number only when the head is narrow), `ui/src/styles/babysit.css`, menu items in `ui/src/components/chat/page.tsx`.
- **Server:** `src/babysit.js`, `/api/babysit`, MCP `desk_babysit`; store `babysit`, `babysit-log`, `babysit-pause`; `heldBy` on interactions.
- **Tests:** `test/babysit.test.js`, `test/babysit-look-browser.test.js`, `test/babysit-browser.test.js`.

### Babysit dashboard (`babysit-dashboard`)
- **Words on screen:** "I answered 12 questions for you.", "2 are left for you.", "1 is stuck.", "What I decided", "Mark as wrong", "You marked this wrong", "What should it have done?", "Who I watch", "Stuck", "Getting better", "Choose who I watch".
- **UI:** `ui/src/features/pages/babysit.tsx` (route `#/babysit`, opened from the pill in the chat head or its "..." menu), `ui/src/styles/babysit.css`; tiles and step bars from `ui/src/styles/tasks.css`.
- **Server:** `src/babysit.js` `dashboard()` and `post()`, `/api/babysit/dashboard`, MCP `desk_babysit` action `post`; skill `skills/rex-babysit-dashboard`.
- **Tests:** `test/babysit.test.js`, `test/babysit-look-browser.test.js`, `test/babysit-browser.test.js`.

### Getting better (`getting-better`)
- **Words on screen:** "Getting better", "Score from real results", "Lessons on trial", "Skill drafts", "What changed and why", "Kept", "Reverted", "Blocked".
- **UI:** `ui/src/components/better.tsx`, a tab on the agent page (`ui/src/features/agents/page.tsx`) and a part of the Babysit page.
- **Server:** `src/improve.js` (scores on tasks, trial lessons, skill drafts, model hints, safety lock), `/api/improve`, MCP `desk_getting_better`.
- **Tests:** `test/improve.test.js`, `test/improve-browser.test.js`.

### Pins (`pins`)
- **Words on screen:** "Nothing pinned yet", "Show in chat", "Pinned. Find it in the Gallery on the right side.", "Pinned. The Gallery is not on your board: ...".
- **UI:** `ui/src/components/chat/pins.tsx` (the tab Pinned of the Gallery, and of a group chat).
- **Server:** `src/pins.js`, `/api/pins`.
- **Tests:** `test/pins.test.js`.

### Picture viewer (`viewer`)
- **Words on screen:** "Fit to the window", "Actual size", "Previous picture", "Close (Esc)".
- **UI:** `ui/src/components/chat/viewer.tsx`.
- **Server:** `/api/files/*` in `src/files.js`.
- **Tests:** `test/page-viewer-and-keys.test.js`, `test/big-page-preview.test.js`.

### Voice mode (`voice`)
- **Words on screen:** "Voice mode", "Read aloud", "Listening…", "End voice mode".
- **UI:** `ui/src/components/chat/voice.tsx`.
- **Server:** `src/voice.js`, `src/tts.js`, `src/cloud-voice.js`, `/api/voice/*`, `/api/speak*`.
- **Tests:** `test/voice-stream.test.js`, `test/voice-wait.test.js`, `test/live-voice.test.js`, `test/read-aloud-switch.test.js`, `test/tts.test.js`.

### Setup list (`setup`)
- **Words on screen:** "Set up Rex Desk", "of ... done", "Do it for me", "Hide the setup list".
- **UI:** `ui/src/components/chat/setup.tsx`, `ui/src/classic/tour-ai.tsx`.
- **Server:** `src/setup-prompt.js`.
- **Tests:** `test/setup-checklist.test.js`, `test/setup.test.js`.

### Side panel (`side-panel`)
- **Words on screen:** an agent's chat: "Board", "Arrange", "Done", "This side is yours. Press Edit.", "Edit", "Add widget", "Done", "Keep it on top", "Change its look…", "Edit all widgets", "Whole boards", "Use it for all agents", "Drag to move. Pull the corner to resize. Click one for more."; on a phone "This side is yours. Press Arrange.", "Default", "Only the essentials", "Builder", "For this agent", "For all agents", "Size", "Style", "Pin", "Unpin", "Remove", "Undo", "Add a block", "Open", "Back", "Now", "Messages", "Files", "Terminal", "About", "This board is empty.", "This one comes with a newer Rex Desk.", "Waits for an answer", "Helpers", "All files", "Its AI and computer", "What it can use and knows", "Connectors", "Tools", "Lessons learned", "Step 2 of 3", "What it does" (in the chat head while the panel is closed), "Show the code", "Hide", "After this", "Answer in the chat", "Nothing to do right now", "Task" and "Result" (a task between agents, under Messages); a widget the agent made: "May this widget control ... on ...?", "Yes, it may", "Not now", "It may control ...", "Take it back", "Something in this widget broke.", "Ask ... to fix it", "It stopped answering.", "Try again"; a page that runs on this computer: "... wants to show you a page on this computer.", "Allow", "No", "Make it bigger", "Reload", "This page is not running right now. It comes back by itself."; a group chat: "Chat info", "Activity", "Team", "Worktrees", "Terminal"; "Close the side panel".
- **UI:** `ui/src/side/side.tsx` (the panel; beside it `board.tsx` the blocks, `boards.ts` which board, `arrange.ts`, `drag.ts`, `pins.ts`, `glide.ts`, `ui/src/side/choice.tsx`, `ui/src/side/steps.ts`, `ui/src/side/menu.tsx`, `ui/src/side/press.ts`, `ui/src/side/back.tsx`, `ui/src/side/style-rows.tsx` `ui/src/side/sheet.tsx` and `ui/src/side/ready-widgets.ts`, `ui/src/side/letters.ts` editing it on a computer, `ui/src/side/who.tsx`, `ui/src/side/give.ts`, `ui/src/side/carry.ts`, `ui/src/side/room-board.tsx` and `ui/src/lib/seated.ts` who has a widget, `tools.tsx` on a phone, `ui/src/side/own-desk.tsx` (on it the small screen `ui/src/design/line/screen.tsx`), `ui/src/side/flow-line.tsx`, `ui/src/side/flow.ts`, `ui/src/side/alive.tsx`, `ui/src/side/rolling.tsx`, `ui/src/side/icons.tsx` and `ui/src/lib/moods.ts` the living desk, faces and numbers, `blocks/` one file per block, `made-frame.tsx` a widget the agent made in its locked frame, with `made-wire.ts`, `made-run.ts`, `made-words.ts` and `tell-agent.ts`, `ui/src/side/live-page.tsx` a running page of this computer, with `ui/src/side/page-look.ts` that tells it the theme, on the board through `ui/src/side/blocks/page.tsx`), `ui/src/classic/edge.tsx` (the edges of the list and of this panel that make them wider), `ui/src/classic/side.tsx` (the pages Messages, Files and About), `ui/src/classic/side-frame.tsx` (head, width, the bar at the bottom), `ui/src/classic/side-tab.ts` (the open page), `ui/src/classic/side-activity.tsx` with `ui/src/lib/way.ts` (Activity: the line, the live card, the states, the button in the chat head), `ui/src/styles/side.css`, `ui/src/styles/side-board.css`, `public/side-glass.css` (the glass, shared with the left side), `ui/src/styles/side-activity.css`, `ui/src/classic/panes.ts`, `ui/src/features/pages/worktrees.tsx` (the copies of the project under Files), `ui/src/components/rooms/side.tsx` (a group chat). Opens with Ctrl+. on desktop.
- **Tests:** `test/side-board.test.js`, `test/side-board-browser.test.js`, `test/side-gifts.test.js`, `test/side-who-browser.test.js`, `test/side-glass-browser.test.js`, `test/side-alive.test.js`, `test/side-alive-browser.test.js`, `test/side-arrange-browser.test.js`, `test/right-side-browser.test.js`, `test/side-activity-browser.test.js`, `test/way.test.js`, `test/doings.test.js`, `test/main-agent-side.test.js`, `test/side-close-width.test.js`, `test/wide-sides-browser.test.js`, `test/side-pin-browser.test.js`, `test/phone-side-close.test.js`; widgets agents make themselves (`src/widgets.js`): `test/widgets.test.js`, `test/widget-board-browser.test.js`, `test/widget-ready-browser.test.js`, `test/widget-locked-browser.test.js`; running pages of this computer (`src/live-pages.js`): `test/live-pages.test.js`, `test/live-page-browser.test.js`; the theme in both: `test/side-look-browser.test.js`.

### Gallery (`gallery`)
- **Words on screen:** the block "Gallery" on the right side of an agent's chat with "Media", "Files", "Links", "Pinned" and their counts; "No pictures yet." (small), "No pictures or videos yet. Attach one with + in the message box.", "No files yet.", "No links yet."; "Download".
- **UI:** `ui/src/side/blocks/gallery.tsx` (the block, and the page behind Open), `ui/src/components/files/shared.tsx` (finds and draws them), `ui/src/components/chat/pins.tsx` (Pinned), `ui/src/components/chat/viewer.tsx` (the big picture), `ui/src/classic/side-tab.ts` (remembers the tab), `ui/src/styles/side-board.css`.
- **Server:** `src/chat-links.js` (`/api/runs/<id>/links`: links of the whole chat), `src/side-board.js` `boardOf` (a board saved before it gets it once).
- **Tests:** `test/gallery-browser.test.js`, `test/side-board.test.js`, `test/pins.test.js`.

## Lists and shell

### Sidebar (`rail`)
- **Words on screen:** the places "Needs you", "Tasks", "Knowledge", "Search"; the tabs "Agents" and "Meetings"; "Show agents" (the filter: "Working", "Needs you", "Asleep", "Stopped", "No agents match."); "New" with "New agent" and "New group"; the front of a desk ("2 working", "1 needs you", "1 stopped", "Asleep", "Offline", "Empty"); "Clones at work", "Stop all clones" and "Undo" (only while a clone works); "2 more below"; "is writing", "Ended", "New meeting"; the tools "AIs", "Playbook", "Memory", "Devices", "Market", "Labs".
- **UI:** `ui/src/routes/__root.tsx` (`aside.rail`), `ui/src/classic/rail.tsx`, `ui/src/classic/desks.tsx` (the teams at their desks), `ui/src/classic/meetings.tsx`, `ui/src/classic/rail-bar.tsx` (places, tabs, +, tools), `ui/src/classic/rows.tsx`, `ui/src/lib/desks.ts`, `ui/src/lib/calm.ts` (Calm: plain lists), `public/sidebar.css`, `ui/src/classic/av.tsx` (avatars), `ui/src/classic/profile.tsx` (account row at the bottom).
- **Server:** `/api/sidebar`, `/api/sidebar/groups`.
- **Tests:** `test/sidebar-desks.test.js`, `test/desks.test.js`, `test/clone-rows.test.js`, `test/sidebar-cleanup.test.js`, `test/agent-groups.test.js`, `test/keyboard-chats.test.js`.
- **Shots:** ![desktop](feature-map/rail-desktop.png)

### Chat list (`chat-list`)
- **Words on screen:** "Search chats", "No chat matches.", "New agent or group chat", "Someone is typing…", "Other chats", "Working", "Needs you", "Stopped", "In its own window".
- **UI:** `ui/src/components/chatlist.tsx`, `ui/src/components/groups.tsx` ("Edit group", "Move to group", "Start a meeting room with this group"), `ui/src/routes/chats.tsx` (the phone list page), `ui/src/classic/rail.tsx` (rows and their states), `ui/src/styles/chatlist.css`.
- **Server:** `/api/sidebar`, `/api/sidebar/groups`.
- **Tests:** `test/phone-list-states.test.js`, `test/keyboard-chats.test.js`, `test/agent-groups.test.js`, `test/sidebar-cleanup.test.js`.
- **Shots:** ![phone](feature-map/chat-list-phone.png)

### Window bar and routes (no own root)
- **Words on screen:** "Desk", "Chats", "Agents", "Tasks", "Group chats", "Market", "Files", "Minimize", "Agents working right now".
- **UI:** `ui/src/routes/__root.tsx` (`WinBar`, the app shell), `ui/src/routes/$section.tsx` (opens settings, market, tasks and the pages below by address), `ui/src/classic/open.ts`, `ui/src/classic/profile.tsx` (the account menu: "Your account and settings", "Upgrade plan", "Keyboard shortcuts").
- **Tests:** `test/new-look.test.js`, `test/page-switch-fast.test.js`, `test/theme-menu.test.js`.

### Computer on the phone (`computer-chip`)
- **Words on screen:** the name and picture of the open computer, beside "Chats" (phone only, through the relay). A tap opens the "Which computer?" page.
- **UI:** `ui/src/components/computer-chip.tsx`, `ui/src/lib/computers.ts`, `public/chat.css` (`.m-computer`). The page itself is served by the relay in the `rex-desk-api` repository.
- **Tests:** `test/computers-page.test.js`.

### Phone tab bar (`phone-tabs`)
- **Words on screen:** "Chats", "Needs you", "Tasks", "Settings", "More" (bottom bar, phone only).
- **UI:** `ui/src/classic/rail.tsx` (`nav.m-tabs`), `ui/src/lib/full-height.ts` (screen height and keyboard gap), `ui/src/lib/stale-build.ts`, `public/glass.css`.
- **Tests:** `test/full-height.test.js`, `test/service-worker.test.js`.
### More sheet (`more-sheet`)
- **Words on screen:** "Learn Rex Desk", "New meeting room", "New agent", "New group", "Your AIs", "Devices", "Playbooks", "Memory", "Experimental", "Sync tasks now".
- **UI:** `ui/src/components/more-sheet.tsx`.
### Files and Reconnecting in the bar (`bar-notes`)
- **Words on screen:** "Files" with a number (hidden files), "Terminal" with a number (hidden terminals), "Reconnecting…".
- **UI:** `ui/src/components/desk-note.tsx`, `ui/src/routes/__root.tsx` (`WinBar`), `ui/src/components/files/window.tsx` (`FilesButton`), `ui/src/components/terminal/window.tsx` (`TerminalButton`), `ui/src/components/chat/head.tsx` (under the agent's name on a phone, files in "..."), `public/boot-watch.js` (the line while the desk does not answer), `public/chat.css` (`.win-notes`, `.note-bar`, `.offline`).
- **Tests:** `test/bar-notes-browser.test.js`, `test/boot-watch.test.js`, `test/file-window-place.test.js`.

### Phone offline bar (`phone-offline`)
- **Words on screen:** "Reconnecting…", with the whole sentence as its tooltip: "Cannot reach your computer. Showing the last desk and trying again.", "The answer from your computer was cut off. Trying again."
- **UI:** `ui/src/routes/__root.tsx` (`Offline`), `ui/src/lib/query.ts`, `ui/src/lib/api.ts`.
- **Server:** `src/phone-relay.js`, `src/phone-relay-frame.js`, `/api/phone-relay`.
- **Tests:** `test/relay-cut-off.test.js`, `test/relay-slow-iphone.test.js`, `test/phone-relay.test.js`, `test/phone-relay-frame.test.js`.

### Chat waits for a slow desk (`chat-waiting`)
- **Words on screen:** "Your computer answered too slowly. Trying again.", "Cannot reach your computer. Trying again." (one quiet line over the chat, never the "This page did not open" page).
- **UI:** `ui/src/components/views.tsx` (`Waiting`), `ui/src/lib/api.ts` (`quietError`), `ui/src/components/chat/page.tsx`, `ui/src/components/rooms/room.tsx`, `ui/src/routes/chat.index.tsx`, `ui/src/routes/chat.$runId.tsx`, `ui/src/routes/room.$roomId.tsx`.
- **Kept messages:** `ui/src/lib/last-desk.ts` (the last desk and the 24 chats opened last, in this browser, for one account, cleared on sign-out); `/api/boot` names the account while the desk opens.
- **Tests:** `test/chat-slow-open.test.js`, `test/chat-last-desk.test.js`.

### Island (`island`)
- **Words on screen:** "Needs you", "Working now", "See all tasks", "No agent is working right now." (the floating bar at the top).
- **UI:** `ui/src/classic/island.tsx` (built with plain DOM, not React).
- **Tests:** `test/island.test.js`, `test/island-modes.test.js`, `test/island-progress.test.js`, `test/keep-on-top.test.js`.

### Notifications (`notices`)
- **Words on screen:** "Notifications", "Unread", "All caught up", "Nothing yet", "Phones that get notices", "This phone", "Remove this phone?". Tab "Rex Desk": "Update", "News", "Guide", "Offer", "Press to open it.", "More from Rex Desk", and a dot on the bell.
- **UI:** `ui/src/components/notices.tsx`, `ui/src/components/webpush.tsx`; what Rex Desk itself says: `ui/src/features/news/list.tsx`, `ui/src/features/news/words.tsx`.
- **Server:** `src/notify.js`, `src/webpush.js`.
- **Tests:** `test/notify.test.js`, `test/webpush.test.js`, `test/webpush-phones.test.js`, `test/notice-one-home.test.js`, `test/news-list-browser.test.js`.
- **Shots:** ![desktop](feature-map/notices-desktop.png)

### Share a page (`share`)
- **Words on screen:** "Share" and "Shared" under a page an agent made and in its full view. The small window: "Share this page", "Some people", "Anyone with the link", "Open for", "Make the link"; then "Copy", "Nobody opened it yet", "A 6th person wants in", "Keep out", "Let in", "Stop sharing". "Shared" in the Gallery. Only there when it is switched on for the account.
- **UI:** `ui/src/features/share/window.tsx`, `ui/src/features/share/list.tsx`, `ui/src/features/share/data.ts`, `ui/src/features/share/words.ts`, `ui/src/features/share/icons.tsx`, `ui/src/features/share/share.css`.
- **Server:** `src/shares.js`, `src/share-page.js`.
- **Tests:** `test/share-page.test.js`, `test/share-browser.test.js`.

### Banner from Rex Desk (`news-banner`)
- **Words on screen:** the banner's own words, from our server; ours are only the X ("Close"), "Copied" and "... is copied. Paste it on the payment page.". It lies over the app (dark behind it) or stands in the lower right corner.
- **UI:** `ui/src/features/news/host.tsx`, `ui/src/features/news/banner.tsx`, `ui/src/features/news/frame.tsx`, `ui/src/features/news/quiet.ts`, `ui/src/features/news/data.ts`, `ui/src/features/news/news.css`; inside the frame `public/news/frame.js`.
- **Server:** `src/news.js`, `src/news-routes.js`, `src/news-page.js`, `src/banner-html.js`.
- **Tests:** `test/news.test.js`, `test/news-banner-browser.test.js`.

### Small line from Rex Desk (`news-line`)
- **Words on screen:** the kind ("Update", "News", "Guide", "Offer"), the title of the note, "Read" and an X ("Close"). Over the page on the computer, under "Chats" on the phone. The switch "Show me offers" stands under an open offer and in the settings of Notifications ("Rex Desk itself").
- **UI:** `ui/src/features/news/line.tsx`, `ui/src/features/news/offers.tsx`, `ui/src/features/news/list.css`.
- **Server:** `src/news.js`, `src/news-routes.js`.
- **Tests:** `test/news-list-browser.test.js`.

### Command palette (`palette`)
- **Words on screen:** "Jump to a chat, task or setting", groups "Chat", "Agent", "Group chat", "Task", "Place", "Settings".
- **UI:** `ui/src/components/palette.tsx` (Ctrl+K).
- **Shots:** ![desktop](feature-map/palette-desktop.png)

### Keyboard shortcuts (`keys-help`)
- **Words on screen:** "Keyboard shortcuts", "Previous or next chat", "Chat 1 to 9 in the list", "Back to the last chat", "Show or hide the side panel".
- **UI:** `ui/src/components/keys-help.tsx` (press ?).
- **Tests:** `test/keyboard-chats.test.js`.
### Update card (`update-card`)
- **Words on screen:** "Updating…", "Install manually", "Rex Desk restarts and opens again in about a minute.", "Downloaded and checked".
- **UI:** `ui/src/components/update.tsx`.
- **Server:** `src/updates.js`.
- **Tests:** `test/update-card.test.js`, `test/updates.test.js`.

### Support card (`star`)
- **Words on screen:** "Support Rex Desk".
- **UI:** `ui/src/components/star.tsx`.

### Guide (`study`)
- **Words on screen:** "Learn Rex Desk", "The guide is open in its own window", "Bring it back", "Loading the guide…", "Open beside the app".
- **UI:** `ui/src/components/study.tsx`.
- **Tests:** `test/rex-desk-guide.test.js`.

### Errors and loading (no own root)
- **Words on screen:** "This page did not open", "Your desk and your chats are safe.", "Rex Desk hit a problem", "There is no page here", "Back to the desk".
- **UI:** `ui/src/components/views.tsx`, `ui/src/components/skeletons.tsx`.

## Rooms

### Group chat (`room`)
- **Words on screen:** "Meeting room", "Add agents", "End meeting", "Away mode", "Someone is typing…", "Message, @ to ask one agent, hold Space to talk", "That meeting room is gone."
- **UI:** `ui/src/components/rooms/room.tsx`, `ui/src/components/rooms/away.tsx`, `ui/src/routes/room.$roomId.tsx`.
- **Server:** `src/rooms.js`, `/api/rooms*`; stores `room`, `roommsg`.
- **Tests:** `test/rooms.test.js`, `test/room-delete.test.js`, `test/room-delete-ui.test.js`.
- **Shots:** ![desktop](feature-map/room-desktop.png) ![phone](feature-map/room-phone.png)

### Group chat side panel (no own root; the side panel of a room)
- **Words on screen:** the side tabs of a room: info with members, "Activity", "Team", "Worktrees".
- **UI:** `ui/src/components/rooms/side.tsx`.
- **Tests:** `test/rooms.test.js`.

## Work

### Needs you (`needs-you`)
- **Words on screen:** "Needs you", "in line", "Later", "Undo", "Yes, go ahead", "Looks good", "Both are right", "Write your answer…", "May it go on with its work?", "It wants to run a command", "Your desk is clear".
- **UI:** `ui/src/components/tasks/inbox.tsx`, `ui/src/components/tasks/desk-asks.tsx`, `ui/src/components/tasks/desk-outside.tsx` questions of another AI, with the changes of its task (`ui/src/components/tasks/outside-changes.tsx`), `ui/src/components/tasks/desk-sheet.tsx`, `ui/src/components/tasks/desk-pictures.tsx`, `ui/src/components/tasks/pages.tsx` (picks inbox, tasks or one task by address).
- **Server:** `/api/interactions/*`; store `interaction`.
- **Tests:** `test/new-look-tasks.test.js`, `test/needs-you-steps.test.js`, `test/needs-you-taps.test.js`, `test/desk-line.test.js`, `test/answer-now-label.test.js`, `test/parked-ask.test.js`.
- **Shots:** ![desktop](feature-map/needs-you-desktop.png) ![phone](feature-map/needs-you-phone.png)

### Tasks (`tasks`)
- **Words on screen:** "3 agents are working", "Open chat", "Add a task", "To do", "Not planned yet", "Now", "Next", "Later", "Nobody yet", "Search tasks", "Filter", "List", "Lanes", "Tree", "Do next", "Do now".
- **UI:** `ui/src/components/tasks/list.tsx`, `ui/src/components/tasks/filter.tsx`, `ui/src/components/tasks/lanes.tsx`, `ui/src/components/tasks/bits.tsx`, `ui/src/components/controls.tsx`.
- **Server:** `src/local-tasks.js`, `src/task-order.js`, `src/coordinator.js`; store `task`.
- **Tests:** `test/new-look-tasks.test.js`, `test/tasks-lanes-person.test.js`, `test/task-order.test.js`, `test/local-tasks.test.js`, `test/task-graph.test.js`.
- **Shots:** ![desktop](feature-map/tasks-desktop.png) ![phone](feature-map/tasks-phone.png)

### Task page (`task`)
- **Words on screen:** "Who should do it?", "Open chat", "Start", "Carry on", "Checklist", "Add a step", "Linked tasks", "Activity", "Comment on this task", "Details", "Assign to", "Tell this room".
- **UI:** `ui/src/components/tasks/task.tsx`, `ui/src/components/tasks/activity.tsx` (its line of time).
- **Tests:** `test/task-timeline.test.js`, `test/playbook-ui.test.js`, `test/step-signals.test.js`.
- **Shots:** ![desktop](feature-map/task-desktop.png) ![phone](feature-map/task-phone.png)

### Playbooks (`playbooks`)
- **Words on screen:** "Playbooks", "Default", "Edited", "No playbooks yet", "Add a project and its playbooks show here."
- **UI:** `ui/src/features/pages/playbooks.tsx`, `ui/src/components/playbook.tsx`.
- **Server:** `src/memory.js` (`setPlaybook`, files in the memory folder `playbooks/`).
- **Tests:** `test/playbook.test.js`, `test/playbook-steps.test.js`, `test/playbook-ui.test.js`.
- **Shots:** ![desktop](feature-map/playbooks-desktop.png) ![phone](feature-map/playbooks-phone.png)

### Worktrees (`worktrees`)
- **Words on screen:** "Worktrees refreshed.", "Add a task to this worktree", "+ Add a task", "No branch (detached)", "Take this task out of the worktree".
- **UI:** `ui/src/features/pages/worktrees.tsx`.
- **Server:** `src/worktrees.js`, `src/worktree-cleanup.js`.
- **Tests:** `test/worktrees.test.js`, `test/worktree-cleanup.test.js`.
- **Shots:** ![desktop](feature-map/worktrees-desktop.png) ![phone](feature-map/worktrees-phone.png)

### Project page (no own root)
- **Words on screen:** "Playbook", "Project memory".
- **UI:** `ui/src/features/pages/project.tsx`.
- **Server:** `src/memory.js`, `src/project-rules.js`.
- **Tests:** `test/settings-project-memory.test.js`, `test/project-rules.test.js`.

## Agents and people

### New agent (`new-agent`)
- **Words on screen:** "Who do you need?", "Pick one and give it a first job. It starts right away.", "Just say hello", "Project and AI", "Or in your own words", "Somebody new", "Go on, I am listening", "First, connect your AI".
- **Where:** the + at Agents, "New agent" in the More sheet of the phone, "Create an agent" in the message box, "Create agent for this project" on a project page.
- **UI:** `ui/src/features/new-agent/open.tsx` (opens it), `ui/src/features/new-agent/window.tsx` (the window and the sheet), `ui/src/features/new-agent/lineup.tsx` (the ring of faces), `ui/src/features/new-agent/team.ts` (who and which jobs), `ui/src/features/new-agent/own-words.ts`, `ui/src/features/new-agent/make.ts`, `ui/src/features/new-agent/sign-in.tsx` (no AI yet), `ui/src/features/new-agent/flight.tsx`; looks in `ui/src/features/new-agent/new-agent.css`.
- **Server:** `create` in `src/specialists.js` (`/api/specialists`; the picked face is `avatar`), `/api/specialists/<id>/say`.
- **Tests:** `test/new-agent.test.js`, `test/new-agent-window.test.js`.

### The same again, by itself (`agent-habit`)
- **Words on screen:** "Five new posts, every Monday at 9:00", "Not now", "Every Monday at 9:00, by itself".
- **When:** under the answer of an agent from the ready team that did a first job, until something repeats or the person says no.
- **UI:** `ui/src/features/new-agent/habit.tsx`.
- **Server:** `src/schedules.js`, `/api/specialists/<id>/schedules`.

### Agent page (`agent-page`)
- **Words on screen:** "Where and how it works", "Soul and memory", "Soul", "Memory", "Export", "Moves to the computer you write from.", "Once a day", "Weekdays".
- **UI:** `ui/src/features/agents/page.tsx` (page and `ProfilePop`), `ui/src/features/agents/notes.tsx` (soul and memory), `ui/src/features/agents/actions.tsx` (duplicate, export), `ui/src/features/agents/schedule-form.tsx` (scheduled message repeat form and preview), `ui/src/features/agents/pop-host.tsx`, `ui/src/features/agents/store.ts`.
- **Server:** `src/specialists.js`, `src/agent-notes.js`, `src/schedules.js`; store `specialist`.
- **Tests:** `test/agent-profile-popup.test.js`, `test/agent-notes.test.js`, `test/specialists.test.js`, `test/remove-agent.test.js`, `test/schedules.test.js`.
- **Shots:** ![desktop](feature-map/agent-page-desktop.png) ![phone](feature-map/agent-page-phone.png)

### Market (`market`)
- **Words on screen:** "Team packs", "Skills", "Commands", "Hooks", "MCP", "What is a team pack?", "What is a skill?".
- **UI:** `ui/src/features/market/page.tsx`, `ui/src/features/market/store.ts`.
- **Server:** `src/market.js`.
- **Tests:** `test/market.test.js`, `test/market-store.test.js`.
- **Shots:** ![desktop](feature-map/market-desktop.png) ![phone](feature-map/market-phone.png)

### Knowledge, about you (`knowledge`)
- **Words on screen:** "How to explain things to me", "Likes", "Dislikes", "How you work", "Plain words, no jargon", "Long walls of text".
- **UI:** `ui/src/features/pages/knowledge.tsx` (address `#/person`).
- **Server:** `src/knowledge.js`, `/api/profile/photo`.
### Outside AIs (`net`)
- **Words on screen:** "Outside AIs", "Who can reach your desk", "Connect an AI", "Connect another AI", "Connect", "Another app", "Old key", "All off", "Turn on again", "Waits for your yes", "My AIs", "Other people's agents", "Find agents", "Link by code", "Put an agent online", "Today's limit is reached", "Sign in to bring them back".
- **UI:** `ui/src/features/pages/net.tsx` the page, `ui/src/features/net/ais.tsx` its parts, `ui/src/features/net/join.tsx` the list with a Connect button beside each AI (a row opens in place), the old key and the setup text, `ui/src/features/net/one-ai.tsx` one AI (address `#/net?id=cn_...`), `ui/src/features/net/limits.tsx` limits a day, `ui/src/features/net/ai-bits.tsx`, `ui/src/features/net/cards.tsx` other people's talks, `ui/src/features/net/mine.tsx` "Your agents", `ui/src/features/net/settings.tsx`, `ui/src/features/net/connect.tsx` Find agents and Link by code, `ui/src/features/net/bits.tsx`, `ui/src/features/net/data.ts`; its data and its words `ui/src/lib/outside.ts`, `ui/src/lib/outside-words.ts`; its questions in Needs you `ui/src/components/tasks/desk-outside.tsx`; looks in `ui/src/styles/outside.css` and `ui/src/styles/online.css`.
- **Server:** `src/net.js`, `src/a2a.js`, `/api/outside`, `src/outside/connections.js`, `src/outside/programs.js`.
- **Tests:** `test/outside-connect.test.js`, `test/outside-programs.test.js`, `test/outside-page-browser.test.js`, `test/net.test.js`, `test/net-page-browser.test.js`, `test/a2a.test.js`.
- **Shots:** ![desktop](feature-map/net-desktop.png) ![phone](feature-map/net-phone.png)

### Outside AIs, one AI (`net-ai`)
- **Words on screen:** "Who it can ask", "What it may do", "Which project", "Limits for all your AIs together", "What came in and went out", "What this can and cannot protect", "Pause", "Turn off", "Connect again".
- **UI:** `ui/src/features/net/one-ai.tsx` (address `#/net?id=cn_...`), `ui/src/features/net/limits.tsx`, looks in `ui/src/styles/outside.css`.
- **Server:** `/api/outside`.
- **Tests:** `test/outside-page-browser.test.js`.

### Outside AIs, one conversation with another person's agent (`net-talk`)
- **Words on screen:** "Clear it", "Only to App Agent", "To Bopha Docs", "Answer them yourself", "Give it back", "Stop", "This conversation has ended."
- **UI:** `ui/src/features/net/talk.tsx` (address `#/net?id=`), looks in `ui/src/styles/online.css`.
- **Server:** `src/net.js` (`act`).
- **Tests:** `test/net.test.js`, `test/net-page-browser.test.js`.
- **Shots:** ![desktop](feature-map/net-talk-desktop.png) ![phone](feature-map/net-talk-phone.png)

## Computer

### The first month offer (`offer`)
- **Words on screen:** "Use Rex Desk like its creator.", "Unlock full power for $1", "Rex Agent waited 3 hours for your OK.", "Show me how", "Full power is on", "Connect my phone".
- **UI:** `ui/src/features/offer/claim.tsx` the window, `ui/src/features/offer/side-card.tsx` the card in the side list, `ui/src/features/offer/offer.ts` what the account service says and who waited, `ui/src/features/offer/bits.tsx`, looks in `ui/src/styles/offer.css`; the page after paying is in `ui/src/features/settings/tab-backup.tsx`, the row on Devices in `ui/src/features/pages/devices.tsx`.
- **Server:** `/api/billing/offer`, `/api/billing/offer/close` in `src/server.js`; the rules and the prices are in `rex-desk-api`.
- **Tests:** `test/first-month-offer.test.js`.

### Your AIs (`your-ais`)
- **Words on screen:** "Your AIs", "What is left", "What was used", "accounts have room", "Not known yet", "Back to all four", "Use this one", "When one runs empty, go on with the next", "Where it went", "what it would cost without your plans", "No price known", "Count tokens on this computer".
- **Opens from:** the small logo with four squares at the bottom of the left bar (`ui/src/components/ai-mini.tsx`), "Your AIs" in the More sheet and in the menu of your name; address `#/ais`, one AI with `#/ais?id=claude`.
- **UI:** `ui/src/features/ais/page.tsx`, `ui/src/features/ais/slab.tsx` (the big logo), `ui/src/features/ais/left.tsx`, `ui/src/features/ais/detail.tsx` (accounts, limits, OpenRouter key), `ui/src/features/ais/add.tsx`, `ui/src/features/ais/used.tsx`, `ui/src/features/ais/chart.tsx`, `ui/src/features/ais/acts.ts`, `ui/src/features/ais/data.ts`, `ui/src/features/ais/bits.tsx`, `ui/src/lib/ai-levels.ts` (how full each one is); looks in `ui/src/features/ais/ais.css`, colours `--ai-*` in `public/glass.css`.
- **Server:** `/api/agents`, `/api/accounts/auto`, `/api/ai-usage`; `src/agents.js`, `src/openrouter.js`, `src/ai-usage/desk.js`, `src/ai-usage/report.js`.
- **Tests:** `test/ai-levels.test.js`, `test/accounts-duplicate.test.js`, `test/accounts-remove.test.js`, `test/accounts-phone-relay-browser.test.js`, `test/ai-usage-desk.test.js`, `test/ai-usage-count.test.js`, `test/ai-usage-price.test.js`, `test/ai-usage-switch-browser.test.js`.

### Devices (`devices`)
- **Words on screen:** "Computers", "Phone", "Checking Tailscale…", "Make https address", "Get Tailscale", "Came in", "Ask from now on"
- **UI:** `ui/src/features/pages/devices.tsx`, `ui/src/features/pages/name-computer.ts`, `ui/src/lib/computers.ts` (the pictures).
- **Server:** `/api/computers`, `src/peers.js`, `src/phone-https.js`, `src/hosts.js`, `/api/devices/qr`.
- **Tests:** `test/peers.test.js`, `test/phone-https.test.js`, `test/switch-from-phone.test.js`.
- **Shots:** ![desktop](feature-map/devices-desktop.png) ![phone](feature-map/devices-phone.png)

### Lock your cloud copy (`lock-row`)
- **Words on screen:** "Lock your cloud copy", "Set up", "Your recovery key", "Do you have your new key?", "Manage", "Make a new key"
- **UI:** `ui/src/features/settings/lock-row.tsx` the row in Account and backup, `ui/src/features/settings/lock.tsx` its page, `ui/src/features/settings/lock-setup.tsx`, `ui/src/features/settings/lock-manage.tsx`, `ui/src/features/settings/lock-key.tsx`, `ui/src/features/settings/lock-bits.tsx`, `ui/src/features/settings/inner.tsx` (a page inside a tab), `ui/src/lib/lock.ts`; looks in `ui/src/styles/lock.css`, `ui/src/styles/settings-inner.css`.
- **Server:** `/api/lock/<name>` in `src/lock-calls.js` (this computer only), `src/cloud-switch.js`, `src/turso.js`.
- **Tests:** `test/lock-calls.test.js`, `test/lock-page-browser.test.js`.

### The lock before a new desk opens (`lock-first`)
- **Words on screen:** "Your new desk needs its own key", "You started fresh, so your old recovery key opens nothing any more.", "I saved my key", "What does the lock cover?". After "Start with an empty desk" at the sign-in.
- **UI:** `ui/src/features/settings/lock-first.tsx`, around `ui/src/features/settings/lock-setup.tsx`; shown by `ui/src/routes/__root.tsx`.
- **Server:** `lockFirst` in `/api/state` (`src/server.js`), `src/lock-calls.js`.
- **Tests:** `test/signin-locked.test.js`, `test/join-calls.test.js`.

### The small boxes of the lock (`lock-box`)
- **Words on screen:** the password of this computer, "Remove", "Stop and undo", the typed check of a new key.
- **UI:** `ui/src/features/settings/lock-boxes.tsx`.
- **Tests:** `test/lock-page-browser.test.js`.

### A new phone asks to come in (`phone-door`)
- **Words on screen:** on the computer "Let this phone in?", "Is it in your hand and shows this same number?", "Let it in", "Not my phone"; on the phone "Now say yes on your computer", "Your computer said no".
- **UI:** `ui/src/components/phone-door.tsx` the question that opens by itself, `ui/src/lib/in-front.ts` how it holds the keys, `ui/src/lib/phones.ts` its words and answers, shared with `ui/src/components/tasks/desk-asks.tsx` (Needs you) and `ui/src/features/pages/devices.tsx`; looks in `ui/src/styles/phone-door.css`. The page on the phone: `src/phone-door.js`, `public/phone-door.js`, `public/phone-door.css`.
- **Server:** `src/phone-relay.js` (`admit`, `door`), `src/phone-list.js`, `/api/phone-door` (the phone), `/api/phone-relay` (this computer only).
- **Tests:** `test/phone-door.test.js`, `test/phone-door-browser.test.js`, `test/phone-relay.test.js`.

### A phone in use before asks for its yes (`phone-yes`)
- **Words on screen:** "Now say yes on Home PC", "Waiting for Home PC", "Cancel"; the way to it "Let this phone in" in Needs you ("3 questions wait for you on Home PC"), on Outside AIs ("They cannot show on this phone yet.") and in Devices ("Cannot yet answer what other AIs ask, or see their codes."); on the computer "in use here since".
- **UI:** `ui/src/components/phone-yes.tsx` the number on the phone; `ui/src/components/quoted.tsx` keeps the name of a button in one piece at the end of a line; `ui/src/lib/waits-there.ts` what waits on the computer without its words, and "Later" on this device; its card in `ui/src/components/tasks/desk-outside.tsx`, its line in `ui/src/features/net/ais.tsx`, its row in `ui/src/features/pages/devices.tsx`. The question on the computer is `phone-door`.
- **Server:** `/api/phone-yes`, `ownYes` in `src/phone-relay.js`.
- **Tests:** `test/phone-yes.test.js`, `test/waits-there.test.js`, `test/phone-yes-browser.test.js`.

### Monitor (`monitor`)
- **Words on screen:** "Agents working now", "Previews", "Test browsers", "Left behind", "Free memory now", "Claude Code windows", "Other programs", "Freed lately".
- **UI:** `ui/src/features/pages/monitor.tsx`.
- **Server:** `src/monitor.js`, `src/processes.js`.
- **Tests:** `test/monitor.test.js`.
- **Shots:** ![desktop](feature-map/monitor-desktop.png) ![phone](feature-map/monitor-phone.png)

### Experimental (no own root)
- **Words on screen:** "Experimental", "Connect another AI", "How to connect" (opens the guide on the website).
- **UI:** `ui/src/features/pages/exp.tsx` (shows the Outside AIs page).
- **Server:** `src/feature-flags.js`.
- **Tests:** `test/feature-flags.test.js`.

### Files window (`files-window`)
- **Words on screen:** "Open another file first, then split.", "Formatted with Prettier. Save to keep it.", "This sheet is empty.", "Open in its program", "Read only. Open it in its program to change it."
- **UI:** `ui/src/components/files/window.tsx`, `ui/src/components/files/shared.tsx`, `ui/src/components/files/codemirror.ts`.
- **Server:** `src/files.js`, `src/file-edit.js`, `/api/files/raw`, `/api/files/doc`.
- **Tests:** `test/files.test.js`, `test/file-edit.test.js`, `test/file-window-place.test.js`.

### Project files (`project-files`)
- **Words on screen:** "Project files", "Attach from the project", "Add to message", "In your message", "Drop it here to add it to your message", "No file is open", "This folder is empty", "Back to chat".
- **UI:** `ui/src/components/files/list.tsx` (root: `ProjectList`), `ui/src/components/files/list.css`, `ui/src/components/files/window.tsx`, `ui/src/lib/refs.ts`, `ui/src/components/chat/composer.tsx` (references inside the message box), `ui/src/components/chat/head.tsx` (in "...").
- **Server:** `src/project-files.js`, `/api/files/projects`, `/api/files/folder`, `/api/files/there`.
- **Tests:** `test/project-files.test.js`, `test/project-files-browser.test.js`.

### Terminal window (`terminal-window`)
- **Words on screen:** "Stop command", "Hide (your terminals go on)", "Close all terminals", "Your ... preview is still running.", "Keep it running", "Stop and close", "Paste ... lines? Each line runs.", "Back to chat" (narrow window), "This terminal could not start.". Only in the desktop app, in its main window. Ctrl+` shows and hides it. A command or a sign-in has a line on top: "... asked you to sign in here.", "... asked you to run this.", "Sign in to ...", "Type /logout and press Enter.", "Done. ... goes on.", "Stopped. ... still waits.".
- **Opens from:** "New terminal" in the side panel, "Sign in" or "Run" on a card in the chat ("Sign-in needed", "Your agent needs you to run this", in a browser "Copy command"), and "Sign in" of an AI account.
- **UI:** `ui/src/components/terminal/window.tsx` (window, questions, the pill in the bar), `ui/src/components/terminal/place.ts` (where it stands), `ui/src/lib/terminals.ts` (the list, the key, everything it asks the server), `ui/src/lib/terminal-screens.ts` (the drawn text: xterm), `ui/src/components/chat/cards.tsx` (`SignInCard`), `ui/src/features/ais/acts.ts` (AI accounts), `ui/src/styles/terminal.css`.
- **Server:** `src/terminal-door.js` `/api/door/...`, `src/terminals.js`, `src/terminal-host.js`, `src/card-command.js`, `terminalJob` in `src/coordinator.js` and `src/agents.js`.
- **Tests:** `test/terminal-window-browser.test.js`, `test/terminals.test.js`, `test/terminal-card.test.js`, `test/card-command.test.js`, `test/terminal-door.test.js`, `test/terminal-shell.test.js`.

### Your terminals (`own-terminals`)
- **Words on screen:** "Yours", "New terminal", "New terminal in", "this chat", "Home folder", "... open". On top of the Terminal tab of the side panel, above the commands of the agents.
- **UI:** `ui/src/components/terminal/yours.tsx`, `ui/src/components/terminal/folder.ts` (which folder belongs to a chat), `ui/src/components/chat/activity.tsx` (`Terminal`: the agents' commands).
- **Tests:** `test/terminal-window-browser.test.js`.

## Start

### Sign-in (`signin`)
- **Words on screen:** "Sign in to Rex Desk", "Enter the code we sent", "Enter the 6-digit code", "Get back in without your phone", "Welcome back", "Password for this computer", "Forgot this computer’s password?", "Create a password", "Who is it?", "Too many tries". In front of a locked desk: "Say yes on your other computer", "Did you press “Let it in” on …?", "Type your recovery key", "Without the key, your old desk stays shut", "Start with an empty desk?", "Is it you?", "Bringing your desk".
- **UI:** `ui/src/routes/signin.tsx`, `ui/src/features/signin/screens.tsx`, `ui/src/features/signin/parts.tsx`, `ui/src/features/signin/local.tsx` (a checkout without accounts), `ui/src/features/signin/frame.tsx` and `ui/src/styles/signin.css` (how it looks), `public/door/door.js` (the 3D door), `ui/src/features/signin/walk-in.ts` (through the door into the desk).
- **Server:** `src/account-door.js`, `src/rexdesk-account.js`, `src/accounts.js`, `/api/auth`; in front of a locked desk `src/join-calls.js` and `src/cloud-join.js`, `/api/auth/join`.
- **Tests:** `test/signin-page.test.js`, `test/signin-locked.test.js`, `test/join-calls.test.js`, `test/cloud-join.test.js`, `test/signin-steps.test.js`, `test/signin-door.test.js`, `test/account-door.test.js`, `test/computer-password.test.js`, `test/reach.test.js`.

### Is it you? (`prove`)
- **Words on screen:** "Is it you?", "We sent a 6-digit code to …", "Type the 6 digits from your authenticator app.", "Type one of your backup codes. Each one works once.", "Use the code from my phone".
- **UI:** `ui/src/components/prove.tsx` (one box for the whole app: `proven(call, why)` makes the call again after the yes), `ui/src/components/ask-box.tsx` (the small box itself, also for one line to type), `ui/src/components/six.tsx` (one field over six boxes), `ui/src/styles/prove.css`, `ui/src/lib/signing.ts`.
- **Server:** `src/signing.js`, `/api/signing`.
- **Tests:** `test/signing.test.js`, `test/prove-browser.test.js`.

### First visit (`visit`)
- **Words on screen:** "Hi, I’m Rex Agent. What should I call you?", "Now pick a password.", "How do I know it is really you?", "Scan this with your phone.", "Your desk is ready.", "Come in".
- **When:** the account has no second step, no cloud copy and no other computer yet (`firstVisit` in `src/account-door.js`). Everyone else gets "Create a password" of the sign-in.
- **UI:** `ui/src/features/signin/visit.tsx` (the questions), `ui/src/features/signin/use-visit.ts` (what each answer does), `ui/src/styles/signin.css`. What comes after it is the welcome (`welcome`).
- **Server:** `/api/auth/door/called` (the name), `/api/auth/create` (the desk), `/api/signing` (the second step).
- **Tests:** `test/first-visit.test.js`, `test/account-door.test.js`, `test/signin-steps.test.js`.

### Welcome (`welcome`)
- **Words on screen:** "What do you do?", "Look around first", "On it.", "This is me", "Write, or just talk", "When I need you", "Your own team", "Your desk on your phone".
- **When:** a new desk (no folder added, no chat on this computer, not dismissed yet); with agents or chats from another computer only the question about the AI; the tour again from the account menu, "Take the tour".
- **UI:** `ui/src/features/welcome/gate.tsx`, `ui/src/features/welcome/who.ts`, `ui/src/features/welcome/flow.tsx`, `ui/src/features/welcome/questions.tsx`, `ui/src/features/welcome/preview.tsx` and `ui/src/features/welcome/result.tsx` (the picture beside the questions), `ui/src/features/welcome/opening.tsx`, `ui/src/features/welcome/tour.tsx`, `ui/src/features/welcome/logo.tsx`, `ui/src/features/welcome/week.tsx`, `ui/src/features/welcome/starters.tsx`, `ui/src/features/welcome/survey.tsx`.
- **Server:** `src/welcome.js`, `/api/welcome`.
- **Tests:** `test/welcome-questions.test.js`, `test/welcome-tour.test.js`, `test/welcome.test.js`, `test/first-visit.test.js`.

### The first job again, by itself (`first-habit`)
- **Words on screen:** "Not now", and the first job with a time, like "every Monday at 9:00".
- **When:** under Rex Agent's answer to the first job of the welcome, until something repeats or the person says no.
- **UI:** `ui/src/features/welcome/starters.tsx`, `ui/src/features/welcome/first-job.ts`.
- **Server:** `/api/specialists/main/schedules`.
- **Tests:** `test/welcome.test.js`.

### Your first week (`first-week`)
- **Words on screen:** "Your first week".
- **Where:** the side list of a desk that was just welcomed.
- **UI:** `ui/src/features/welcome/week.tsx`.
- **Server:** `src/welcome.js`, `/api/welcome`.
- **Tests:** `test/welcome.test.js`.

### Signing in, the page (`signing`)
- **Words on screen:** "Signing in", "Second step", "Code from your phone", "Backup codes", "Passkeys", "Password of your account", "Signed in now", "It was not me", "Are these yours?", "Get a code from your phone", "Keep these 10 codes somewhere safe".
- **Where:** Settings, Account and backup, the row "Signing in"; `#/settings?tab=signing`.
- **UI:** `ui/src/features/settings/signing.tsx` (the page), `ui/src/features/settings/signing-row.tsx` (the row that leads there), `ui/src/features/settings/signing-keys.tsx` (`signing-scan`, `signing-codes`, `signing-on`, `signing-passkeys`), `ui/src/features/settings/signing-left.tsx` (`signing-left`, after "It was not me"), `ui/src/features/settings/signing-do.tsx` (every change, `signing-box`), `ui/src/features/settings/inner.tsx` and `ui/src/styles/settings-inner.css` (the frame of any page inside a tab), `ui/src/lib/signing.ts`.
- **In Needs you:** "Someone wants to come in" and "Someone says your phone is lost", `ui/src/components/tasks/desk-asks.tsx`.
- **Server:** `src/signing.js`, `/api/signing`.
- **Tests:** `test/signing.test.js`, `test/signing-page-browser.test.js`.

### First run (`first-run`)
- **Words on screen:** "Connect your AI", "Pick your AI", "I use ChatGPT", "I use Claude", "Paste the code here", "Open Rex Agent".
- **UI:** `ui/src/features/welcome/ai-step.tsx`.
- **Server:** `src/accounts.js`, `src/providers.js`.
- **Tests:** `test/accounts.test.js`, `test/setup.test.js`.

## Settings

### Settings window (`settings`)
- **Words on screen:** "Settings", "Done", "Take the tour", "Close settings", and the tab names below.
- **UI:** `ui/src/features/settings/dialog.tsx`, `ui/src/features/settings/bits.tsx`, `ui/src/features/settings/ctx.ts`, `ui/src/classic/settings.tsx` (loads it by address `#/settings?tab=`).
- **Server:** `PUT /api/config` in `src/server.js`.
- **Tests:** `test/settings-autosave.test.js`, `test/settings-repo-path.test.js`.
- **Shots:** ![desktop](feature-map/settings-desktop.png) ![phone](feature-map/settings-phone.png)

Each tab, its words and files:

| Tab | Words on screen | UI | Server and tests |
| --- | --- | --- | --- |
| General | "Start Rex Desk when I sign in to Windows", "Lively or calm", "Make solid", "Follow the system" | `ui/src/features/settings/tab-general.tsx` | `src/autostart.js`, `test/theme-default.test.js` |
| Notifications | "Do not disturb", "Quiet hours every day", "Push to my phone", "Send a test notification" | `ui/src/features/settings/tab-notify.tsx` | `test/notify.test.js`, `test/webpush.test.js` |
| Voice | "Controlling this computer", "Voice language", "Natural voices (Microsoft, free)", "Fish Audio (online)" | `ui/src/features/settings/tab-voice.tsx` | `src/tts.js`, `test/tts.test.js` |
| AI | "AI accounts", "Manage accounts", "Default model", "Local AI", "Add a local server", "Updated today from", "Loading the models" | `ui/src/features/settings/tab-ai.tsx`, `ui/src/components/model-pick.tsx`, `ui/src/classic/tour-ai.tsx` (version line) | `src/local-ai.js`, `src/ollama-library.js`, `src/cli-updates.js`, `test/local-ai.test.js`, `test/cli-updates.test.js` |
| Agents | "Shadow Clone", "Clones per agent", "Let agents act on their own", "Show task progress at the top" | `ui/src/features/settings/tab-agents.tsx` | `test/shadow-clone-slots.test.js` |
| Projects | "Test sign-ins", "Work folder", "Branch names start with", "No projects yet." | `ui/src/features/settings/tab-projects.tsx` | `src/github.js`, `src/project-rules.js`, `test/project-rules.test.js`, `test/cloud-out.test.js` |
| Connectors | "Task trackers", "Add connector", "MCP sign-ins", "Orbit account" | `ui/src/features/settings/tab-connectors.tsx` | `src/connectors.js`, `src/connector-catalog.js`, `src/mcp-signin.js`, `src/orbit.js`, `test/connectors.test.js` |
| Backup | "Back up with your Rex Desk account", "Turn on cloud backup", "Sign out everywhere", "Manage billing", "Share usage counts" | `ui/src/features/settings/tab-backup.tsx`, `ui/src/features/offer/claim.tsx` | `test/first-month-offer.test.js`, `src/turso.js`, `test/sign-out-everywhere.test.js`, `src/pulse.js`, `test/pulse.test.js`, `test/share-usage-browser.test.js` |
| Storage | "Keep chat history", "Find duplicates", "What takes the space", "Clean up", "Copied notes in memory", "Rex Desk folders" | `ui/src/features/settings/tab-storage.tsx`, `ui/src/features/settings/vault-copies.tsx` | `src/storage.js`, `src/folders.js`, `src/vault-copies.js`, `test/storage.test.js`, `test/vault-copies-card.test.js` |
| About | "Check for updates", "Install and restart", "Up to date.", "Development copy" | `ui/src/features/settings/tab-about.tsx` | `src/about.js`, `test/about.test.js` |
