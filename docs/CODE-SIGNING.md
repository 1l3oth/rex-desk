# Code signing policy

Rex Desk's Windows installers are signed and timestamped with a **Certum Open Source Code Signing** certificate. This page says who signs them, what gets signed, and how you can check a signature.

## Who signs

| | |
|---|---|
| Project | Rex Desk, <https://github.com/1l3oth/rex-desk> |
| Website | <https://rexdesk.app> |
| Author, maintainer and signer | **Vong Pichdaraboth** |
| License | [MIT](../LICENSE) |
| Certificate | Certum Open Source Code Signing, issued to Vong Pichdaraboth |

Vong Pichdaraboth writes and maintains Rex Desk and is the only person who can approve a release and sign it. The GitHub account [`1l3oth`](https://github.com/1l3oth) that owns this repository is his: its profile shows "Rex (다라봇)", names he goes by, and links to his own site, <https://www.vongpichdaraboth.com>. The [LICENSE](../LICENSE), [package.json](../package.json) and the [README](../README.md) carry his full name.

## What gets signed

Only the files of Rex Desk, made by the **Desktop installers** workflow ([`.github/workflows/desktop.yml`](../.github/workflows/desktop.yml)) on GitHub Actions:

- `Rex.Desk_<version>_x64-setup.exe`, the Windows installer
- `Rex.Desk_<version>_x64_en-US.msi`, the Windows MSI installer
- `rex-desk.exe` and `rex-desk-engine.exe`, in the installers and in `Rex.Desk_<version>_x64-portable.zip`
- the terminal files of [node-pty](https://github.com/microsoft/node-pty) that Rex Desk opens a terminal with

`rex-desk.exe` and the installers are built from this public repository. `rex-desk-engine.exe` is [Node.js](https://nodejs.org), the program that runs Rex Desk's code: the workflow gives it the name, the icon and the version of Rex Desk and changes nothing of its code ([`desktop/engine.mjs`](../desktop/engine.mjs)). Its details name the Node.js version it is.

Each release on the [Releases page](https://github.com/1l3oth/rex-desk/releases) names the commit it was built from, so anyone can read the exact code behind a signed file. The certificate is never used for files from outside this workflow, or for anything that is not a part of Rex Desk.

A signature does not switch SmartScreen off: Windows may still show a notice on a new version, until enough people have run it (see the [README](../README.md#download)).

### Where each file stands today

| File | Signed by an operating-system certificate | Checked before an update installs |
|---|---|---|
| Windows `.exe` and `.msi` | Yes (Certum, timestamped) | The `.exe` update is checked against the Rex Desk release key |
| macOS `.dmg` and app | Ad hoc only (no Apple Developer ID yet) | The packed app is checked against the Rex Desk release key |
| Linux `.AppImage` | No (Linux has no central code signing) | The AppImage update is checked against the Rex Desk release key |
| Linux `.deb` | No (there is no Rex Desk apt repository yet, so no signed apt index) | Installed by apt or your deployment tool; check its SHA-256 against `latest-linux.json` |

Every file's SHA-256 is published in the update file of its system: [`latest-windows.json`](https://downloads.rexdesk.dev/stable/latest-windows.json), [`latest-macos.json`](https://downloads.rexdesk.dev/stable/latest-macos.json) and [`latest-linux.json`](https://downloads.rexdesk.dev/stable/latest-linux.json). Each system can have its own newest version. Companies whose policy requires signed packages can use the signed `.msi` on Windows; for Linux, sign and host the `.deb` in their own repository after checking the SHA-256.

## How releases are made

1. Every change is a commit in this repository. Outside contributions come in as pull requests, and the maintainer reviews each one before it is merged.
2. The tests run on every pull request and every push to `master` in the CI workflow ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)).
3. The maintainer starts the Desktop installers workflow by hand. It builds the installers from that commit, signs the Windows files with the Certum certificate and checks those signatures, signs the update with the Rex Desk release key, uploads it, then downloads it back and checks that signature. Windows, macOS and Linux each go out on their own once their own tests pass, and one can be released later under the same version.
4. Installed apps update only from files signed with the Rex Desk release key, and they check that signature before installing an update.

## Check a signature

On Windows, right-click the `.exe` or `.msi`, choose **Properties**, then **Digital Signatures**. The signer should read **Vong Pichdaraboth** (Certum adds "Open Source Developer" in front). With the Windows SDK you can also run:

```powershell
signtool verify /pa /v "Rex.Desk_<version>_x64-setup.exe"
```

If a file claims to be Rex Desk but is a Windows installer from 0.0.208 or later with no signature, or is signed by anyone else, don't run it, and report it as described below.

## What Rex Desk does on your computer

Rex Desk is a local app. Its server listens only on `127.0.0.1`. It does not collect analytics and does not send your code anywhere by itself. It connects to:

- **The AI service you pick** for each agent (Claude Code, Codex, Gemini or a local model), through that tool's own sign-in, which Rex Desk never sees.
- **`api.rexdesk.dev`**, the Rex Desk account service, when you sign in to a Rex Desk account and for cloud backup if you turn it on.
- **`downloads.rexdesk.dev`**, to check for and download updates.
- **Services you connect yourself**, such as a task tracker, Turso for backup, Ollama or Hugging Face for local models, or Tailscale for your phone.

## Report a problem

Report a security problem or a suspicious file privately through [GitHub security advisories](https://github.com/1l3oth/rex-desk/security/advisories/new). See [SECURITY.md](../SECURITY.md).
