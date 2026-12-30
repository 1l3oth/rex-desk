# Rex Desk

**Every agent deserves a team.** Rex Desk is a free, open source desktop app where Claude Code, Codex and Gemini work side by side on your own computer.

[**Download**](#download) · [**Website**](https://rexdesk.app) · [**What you can do**](#what-you-can-do) · [**Run from source**](#run-from-source)

![Rex Agent, App Agent, Code Reviewer and Release Agent in one room: App Agent fixes a crash, the tests pass, and Code Reviewer approves it](docs/showcase/rex-desk.webp)

Give each project its own agent, put the agents in one room, and let them split the work, check each other and show you proof. Rex Desk uses the AI accounts you already have: **Claude Code**, **Codex** (ChatGPT), **Gemini** (through Google's Antigravity CLI) or a **local model** (Ollama or any OpenAI-compatible server). It never asks for or stores those sign-ins.

## See it

![The Tasks page: two agents are working and the Release Agent waits for you](docs/showcase/who-needs-you.webp)

![The Needs you page: the Release Agent asks to publish version 2.4, with a Yes and a No button](docs/showcase/say-yes.webp)

![The Lanes view: what each agent does now, next and later](docs/showcase/whats-next.webp)

![A task page with its step, its checklist and the agent that has it](docs/showcase/plan-to-shipped.webp)

![Rex Desk on two phones: a chat with Rex Agent, and the Tasks page](docs/showcase/phone.webp)

Real app screens, with a made-up demo project.

## Start in three steps

1. **Connect an AI.** Sign in to Claude Code, Codex or Gemini, or pick a local model.
2. **Add your project.** Point Rex Desk at a folder. It reads the project and makes an agent for it.
3. **Give a task.** The agent works, asks when it needs you, and shows proof of what it tested.

## Download

Get the newest build from the [Releases page](https://github.com/1l3oth/rex-desk/releases) or from [rexdesk.app](https://rexdesk.app).

| System | File |
|---|---|
| Windows 10/11 (64-bit) | `Rex.Desk_<version>_x64-setup.exe` (installer for you only, updates itself) |
| Windows, for IT or if `.exe` installers are blocked | `Rex.Desk_<version>_x64_en-US.msi` (installs for every user on the computer; silent install: `msiexec /i Rex.Desk_<version>_x64_en-US.msi /qn`). Or `Rex.Desk_<version>_x64-portable.zip`: unzip it and run `rex-desk.exe`, no install needed |
| Linux x64, Ubuntu 22.04+ or Debian 12+ | `Rex-Desk_<version>_amd64.deb`: `sudo apt install ./Rex-Desk_<version>_amd64.deb` |
| Linux x64, other distributions | `Rex-Desk_<version>_amd64.AppImage`: `chmod +x` it and run it (needs FUSE 2, `libfuse2` or `libfuse2t64`) |
| macOS (Apple Silicon) | `Rex.Desk_<version>_aarch64.dmg` |

The installers bundle Node.js and the Rex Desk server, so you don't need to install anything else to open the app.

How each one updates: the Windows `.exe`, the macOS app and the Linux AppImage update themselves (Settings → About). The `.msi` and the `.deb` are for IT: install the newer `.msi` or `.deb` over the old one (`msiexec /i ... /qn`, or `sudo apt install ./....deb`, or your deployment tool); your data stays. On Linux your data is in `~/.local/share/Rex Desk`.

The **Windows installers are code-signed**; [docs/CODE-SIGNING.md](docs/CODE-SIGNING.md) says what is signed and how to check it. Your computer may still show a notice the first time:

- **Windows:** SmartScreen may still show "Windows protected your PC" on a new version, until enough people have run it. Choose **More info**, check that the publisher includes Vong Pichdaraboth, then choose **Run anyway**.
- **Linux:** there is no system warning. To check a file, compare its SHA-256 (`sha256sum <file>`) with the `sha256` for it in <https://downloads.rexdesk.dev/stable/latest-linux.json>.
- **macOS:** open the `.dmg` and drag Rex Desk to Applications. The first time, right-click Rex Desk and choose **Open**. If macOS says the app is damaged, run this once in Terminal:

  ```bash
  xattr -cr "/Applications/Rex Desk.app"
  ```

<details>
<summary><b>If your antivirus blocks updates</b></summary>

Some antivirus programs (Kaspersky, for example) stop the silent update. The update card then says **did not install** and has an **Install manually** button that shows the installer in its folder. Either run that installer yourself, or add these to your antivirus exclusions (trusted programs) and press **Try again**:

- The install folder, usually `%LOCALAPPDATA%\Rex Desk`, including `rex-desk.exe` in it.
- The updates folder, `updates` inside your Rex Desk data folder (usually `%APPDATA%\Rex Desk\updates`; Settings, Folders shows where yours is). The downloaded `Rex-Desk-<version>-setup.exe` runs from there, started by `rex-desk-engine.exe`, the part of Rex Desk in the install folder that agents run in.

What happened is written to `install-update.log` in the updates folder.

</details>

## Set up

1. **Install at least one AI tool and sign in to it:**
   - [Claude Code](https://docs.claude.com/en/docs/claude-code): run `claude` once and sign in.
   - [Codex](https://github.com/openai/codex): run `codex login`.
   - Gemini: install the Antigravity CLI (`winget install Google.AntigravityCLI` on Windows) and sign in with your Google account.
2. **Install Git.** Agents need it to work on your projects. The [GitHub CLI](https://cli.github.com/) (`gh auth login`) is only needed for opening pull requests.
3. **Open Rex Desk and sign in** with a Rex Desk account (email and password, Google or GitHub), then create a password that locks your workspace on this computer. Rex Desk can't recover that password if you forget it.
4. **Follow the setup list.** It shows which AIs are ready and sets one up with a single button.
5. **Talk to Rex Agent.** Ask it to meet your projects. It makes an agent for each one. Agents don't need a code project: one can also write, research or plan.

## What you can do

**Work as a team**

- **Rooms.** Bring several agents into one room, each on the AI you choose. They answer each other, and you join when you like. A room can also sync text with one Telegram group.
- **Clones.** Give out several tasks at once. An agent works on them in clones of itself, at the same time.
- **Playbooks.** A task moves through steps, from the plan to your OK to shipped, and each step has an owner.
- **Schedules.** An agent starts a job at a set time, once or every day.
- **Skills.** Agents search for the skill a job needs and load only that one.

**Stay in charge**

- **Needs you.** Questions and approvals wait on one page. You choose what an agent may do alone; for the rest it stops and asks.
- **Proof.** Agents share test output, screenshots and recordings in the chat, and explain their changes on picture pages.
- **Tasks.** See every agent's work now, next and later. Keep tasks in Rex Desk, or connect a tracker.
- **Worktrees.** Agents can work in their own Git worktrees, so changes made at the same time stay apart.
- **Files.** An agent opens a file with the lines it means highlighted, and you can edit it right there.

**Use it your way**

- **Voice.** Hold Space and talk in English, Khmer or Korean. Replies can be read aloud.
- **Memory.** Correct an agent once and it keeps the lesson.
- **Computer control.** Once you allow it, agents can open apps, change the volume and more. See [docs/COMPUTER-CONTROL.md](docs/COMPUTER-CONTROL.md).
- **Your phone.** Open your desk on your phone over your own [Tailscale](https://tailscale.com/) network.
- **Looks.** Themes such as Midnight, Sakura, Forest and Angkor, in English, Khmer or Korean.

## Free, and Rex Desk Plus

The whole app is free on one computer: every agent, chat, room and task. **Rex Desk Plus** is optional. It keeps all your computers in sync, backs up your desk to the cloud and opens it on your phone from anywhere. See [the plans](https://rexdesk.app/pricing/).

## Your data

- Everything is saved on your own computer: `%APPDATA%\Rex Desk` on Windows, `~/Library/Application Support/Rex Desk` on macOS and `~/.local/share/Rex Desk` on Linux. Keys and tokens are encrypted.
- Each account on a computer has its own locked workspace, and other accounts can't read it.
- What you send to an agent (code, tasks, messages) goes to the AI service you chose for that agent.
- Rex Desk's server only listens on your own computer (`127.0.0.1:4317`) until you turn on access from your phone.
- A cloud copy is made only if you turn it on, in Settings → Account and backup. To use your own [Turso](https://turso.tech/) database instead, start Rex Desk with `REX_DESK_OWN_DATABASE=1`.
- Rex Desk collects no analytics. The services it talks to are listed in [docs/CODE-SIGNING.md](docs/CODE-SIGNING.md#what-rex-desk-does-on-your-computer).

## Run from source

You need Git and Node.js 24, or 26.15.1 or newer (Node.js 26 before 26.15.1 has a security hole).

```bash
git clone https://github.com/1l3oth/rex-desk.git
cd rex-desk
npm ci
npx playwright install chromium
npm start
```

Then open http://127.0.0.1:4318 (a checkout runs as development on 4318; the installed app is the real Rex Desk on 4317). Use `npm run dev` to restart on every change. A source checkout updates itself: when new commits reach its branch and no agent is working, it pulls them and restarts.

To test screens in a dev or test copy without the first-run setup or the Rex Desk account sign-in, start it with `REX_DEV_SKIP_SETUP=1`. The installed app ignores it, it saves nothing, and it does not connect an AI. An agent inside Rex Desk inherits the app's REX_DESK_EXE and REX_DESK_VERSION, which turn the switch off: start the copy without them (env -u REX_DESK_EXE -u REX_DESK_VERSION).

<details>
<summary><b>Google Drive connector (OAuth setup)</b></summary>

Google OAuth does not support dynamic client registration, so the **Google Drive** connector (`Settings → Connectors → Add connector`) reads a pre-registered Google Cloud OAuth client from environment variables on the computer running Rex Desk (client secrets are never stored in `public/connectors/catalog.json`):

| Variable | Required | Default / notes |
|---|---|---|
| `REX_GOOGLE_OAUTH_CLIENT_ID` | Yes | OAuth 2.0 Client ID from Google Cloud Console |
| `REX_GOOGLE_OAUTH_CLIENT_SECRET` | Yes | OAuth 2.0 Client Secret from Google Cloud Console |
| `REX_GOOGLE_OAUTH_SCOPES` | No | Space- or comma-separated scopes. Defaults to `https://www.googleapis.com/auth/drive.readonly openid email` |

To configure a Google Cloud OAuth client:

1. In [Google Cloud Console](https://console.cloud.google.com/), create or select a project and enable the **Google Drive API**.
2. Configure the **OAuth consent screen** (for external users outside Testing mode, Google requires OAuth verification for restricted Drive scopes; while testing, add your Google account under **Test users**).
3. Under **Credentials → Create Credentials → OAuth client ID**, choose **Desktop app** (Desktop apps support Rex Desk's loopback `http://127.0.0.1:<port>/callback` redirect).
4. Set `REX_GOOGLE_OAUTH_CLIENT_ID` and `REX_GOOGLE_OAUTH_CLIENT_SECRET` in the environment before starting Rex Desk, then connect **Google Drive** in **Settings → Connectors**.

</details>

<details>
<summary><b>Build the installers</b></summary>

The **Desktop installers** workflow (`.github/workflows/desktop.yml`) builds the Windows `.exe`, `.msi` and portable `.zip`, the macOS `.dmg` and the Linux `.deb` and `.AppImage` on GitHub. Its **try** jobs then install the Windows and Linux packages on clean GitHub machines, open them and check that the server answers; on Windows they also upgrade the version people have now to the new one, for the `.exe` and the `.msi`. Its **click** jobs open the installed app on Windows, Linux and Mac and use it with real clicks: sign in, first run, a chat, a file, a setting. Windows, macOS and Linux each go out on their own, as soon as their own build, try and click test have passed. One that fails, is slow or gets no machine holds back no other. Start it from the Actions tab with **Run workflow** and fill in:

- **channel**: `beta` for a test release, `stable` for everyone, `none` to only build.
- **system**: `all`, or one of `windows`, `macos`, `linux`. When one system failed, fix it and run it alone with the same version: it gets the version the others already have, and they stay as they are. A system that already has the version is refused, because installed apps would never fetch the changed file.
- **version**: like `0.3.0`. Leave it empty to use the version in `desktop/src-tauri/tauri.conf.json`.
- **notes**: what changed, shown in Settings → About.
- **without_mac_clicks**: off. On, the Mac version may go out when GitHub has no free Mac for the click test; one that ran and failed still stops it.

For each system the run signs the update with the release key, uploads its files to the downloads bucket under `releases/<version>/`, then replaces `<channel>/latest-windows.json`, `latest-macos.json` or `latest-linux.json`, the small file the apps on that system read. Last it works out `<channel>/latest.json` from those three, for apps up to 0.0.216: that file names the newest version and only the systems that have it, so an older app is never offered a version its system does not have. A publish job that stopped half way can be run again (**Re-run failed jobs**). It finishes by downloading the release back and checking the signature, so a run that ends green is a release people can install. Installed apps (Windows, macOS on Apple Silicon, and the Linux AppImage) download it within six hours, or at Settings → About → Check for updates, then show a card with what changed and a **Restart to update** button. To follow test releases, start Rex Desk with the environment variable `REX_UPDATE_CHANNEL=beta`.

The bucket is Cloudflare R2 or AWS S3; the secrets and variables the workflow needs are listed at the top of the workflow file. `node scripts/release-desktop.mjs --files <folder>` stages and signs the same release, every system it finds there, on your computer without uploading.

To build on your own computer (you need Rust; on Windows, also the MSVC build tools):

```bash
npm ci
npm ci --prefix desktop
npm run build --prefix desktop
```

</details>

## Test

```bash
npm test
npm run test:browser
```

`npm test` runs every `test/*.test.js`. The browser test drives the real interface against fake agents, so it uses no AI credits and pushes nothing.

## Contributing

Read [docs/ONBOARDING.md](docs/ONBOARDING.md) to get started and [CONTRIBUTING.md](CONTRIBUTING.md) for how changes are made. Please send outside contributions as pull requests. Report security problems privately, as [SECURITY.md](SECURITY.md) says.

## License

[MIT](LICENSE). Made and maintained by **Vong Pichdaraboth** ([1l3oth](https://github.com/1l3oth), [vongpichdaraboth.com](https://www.vongpichdaraboth.com)).
