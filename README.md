# StudyFlow

Laptop without a graphics card? See [StudyFlow Lite](https://github.com/iceorsantiago/studyflow-lite), a separate app with local AI only (not released yet, builds from source).

[![ci](https://github.com/iceorsantiago/studyflow/actions/workflows/ci.yml/badge.svg)](https://github.com/iceorsantiago/studyflow/actions/workflows/ci.yml)
[![security](https://github.com/iceorsantiago/studyflow/actions/workflows/security.yml/badge.svg)](https://github.com/iceorsantiago/studyflow/actions/workflows/security.yml)
[![build](https://github.com/iceorsantiago/studyflow/actions/workflows/build.yml/badge.svg)](https://github.com/iceorsantiago/studyflow/actions/workflows/build.yml)
![Platforms](https://img.shields.io/badge/platforms-Linux%20%7C%20Windows-informational)
![Electron](https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-blue)

**A private, local-first study and time command center for students, for Linux and Windows.** Track your time honestly, see your timetable, deadlines, grades and goals in one place, and turn a spoken or typed paragraph about your day into records you review before they are saved. Everything stays on your computer: there is no account and no telemetry, the AI can run locally with Ollama, and a cloud AI (Gemini or Claude) is used only after you turn it on and add your own key.

![Demo with made-up sample data: a typed note ("This morning I studied Sample Course A from 9 to 11, and I have a Sample Course B quiz on Thursday at 10") is read by the local AI, reviewed and registered; the quiz moves to Thursday 10:00 in Your Week, then a subject page shows the grade against the pass mark](docs/demo.gif)

| Home | Your Week |
|---|---|
| ![StudyFlow home screen with sample data](assets/screenshots/home.png) | ![Your Week page with sample data](assets/screenshots/your-week.png) |

Screenshots and the demo use the app's synthetic sample profile ([DEMO_MODE.md](DEMO_MODE.md)); no real data. The demo was recorded with `node scripts/record-demo.mjs` (local Ollama, `qwen2.5:7b`; the model's thinking time is cut).

Version 0.2.0 · Linux x64 and Windows x64 · licence: [MIT](LICENSE) · [CHANGELOG](CHANGELOG.md) · [Privacy](PRIVACY.md) · [Security](SECURITY.md)

## Download and install

Get the files from the [latest release](https://github.com/iceorsantiago/studyflow/releases/latest):

| Platform | Files | Install |
|---|---|---|
| **Linux x64** | `studyflow_0.2.0_amd64.deb` (Debian, Ubuntu), `StudyFlow-0.2.0-x64.AppImage` (any distribution), `StudyFlow-linux-x64-0.2.0.zip` | [Install on Linux](#install-on-linux) |
| **Windows x64** | `StudyFlow-0.2.0-Setup.exe` (installer, per user), `StudyFlow-win32-x64-0.2.0.zip` | [Install on Windows](#install-on-windows) |

The files are **not signed**. Every release has a `SHA256SUMS.txt`; check your download against it before you install (commands below for each platform). Releases are built and tested by CI on both platforms and published by hand.

> **Status.** Early version (0.x). New profiles start empty, with the Academic, Tasks and calendar, and Well-being modules on; you set up your own on first run, or import a setup file (Settings > Your setup). See [Status and known limitations](#status-and-known-limitations).

### Install on Linux

Check the files first:

```bash
sha256sum -c SHA256SUMS.txt --ignore-missing
```

**Debian, Ubuntu and derivatives (.deb)**, system-wide:

```bash
sudo apt install ./studyflow_0.2.0_amd64.deb   # installs to /usr/lib/studyflow and adds StudyFlow to the app menu
studyflow
sudo apt remove studyflow                      # uninstall; your data in ~/.local/share/studyflow is kept
```

**Any distribution (AppImage)**, no install:

```bash
chmod +x StudyFlow-0.2.0-x64.AppImage
./StudyFlow-0.2.0-x64.AppImage
```

- It needs FUSE 2 (`libfuse2`, called `libfuse2t64` on Ubuntu 24.04). Without it, run it with `--appimage-extract-and-run`.
- Electron's sandbox needs unprivileged user namespaces in an AppImage (there is no setuid `chrome-sandbox`). Debian allows them (checked on Debian 13). Ubuntu 23.10 and newer restrict them through AppArmor, which usually stops Electron AppImages from starting (not tested here): prefer the `.deb` there, or start the AppImage with `--no-sandbox`, which turns the sandbox off.
- It does not add a menu entry by itself. Delete the file to remove it.

**Zip**: unzip it anywhere and run `studyflow` inside the folder (the same sandbox note as the AppImage applies).

The `.deb`, the AppImage, the zip and `./install.sh` all use the same data folders, so you can switch between them. Local AI: install [Ollama](https://ollama.com); voice typing builds whisper.cpp once on your computer. Full setup: [INSTALLATION_LINUX.md](INSTALLATION_LINUX.md).

### Install on Windows

Windows 10 or 11, x64. Tested in CI on Windows Server 2022 and by hand on Windows 11; Windows 10 is not tested.

1. Download `StudyFlow-0.2.0-Setup.exe` and `SHA256SUMS.txt` from the [latest release](https://github.com/iceorsantiago/studyflow/releases/latest).
2. Check the download in PowerShell, in the download folder. It prints `True` when the file is intact:

   ```powershell
   $sum = (Select-String -Path .\SHA256SUMS.txt -SimpleMatch 'StudyFlow-0.2.0-Setup.exe').Line.Split(' ')[0]
   (Get-FileHash .\StudyFlow-0.2.0-Setup.exe -Algorithm SHA256).Hash -eq $sum
   ```

3. Run the installer. Because it is not signed, Windows SmartScreen shows "Windows protected your PC": choose **More info** (the publisher shows as unknown), then **Run anyway**.

It installs for your Windows account only, with no administrator rights, into `%LOCALAPPDATA%\StudyFlow`, opens StudyFlow and adds it to the Start menu and the Desktop. The zip is the same app without an installer: unzip it and run `studyflow.exe`.

- **Your data** lives in `%LOCALAPPDATA%\studyflow-data` (records, backups, saved keys, logs) and `%APPDATA%\studyflow` (browser-engine profile, optional `.env` settings). Saved API keys are encrypted with your Windows account (DPAPI).
- **Uninstall** from Settings > Apps > Installed apps. It removes the app and its shortcuts and **keeps your data** folders. To remove your data too, use Settings > Delete all my data in StudyFlow first, then delete the two folders.
- **Start at sign-in**: turn it on in StudyFlow's Settings; it starts hidden in the tray.
- **AI**: install [Ollama](https://ollama.com) for local AI (StudyFlow finds it in its default folder or on `Path`), or add a Gemini or Claude key in Settings > Open AI setup. **Voice typing** needs a `whisper-cli.exe` from the whisper.cpp releases, chosen in Settings.
- **Known limits**: Ollama, voice typing and starting at sign-in after a real restart are less tested on Windows than on Linux. The `.sh` helper scripts are Linux-only.

Details, what has been tested by hand and what is still open: [INSTALLATION_WINDOWS.md](INSTALLATION_WINDOWS.md).

### Updating

There is no automatic update on either platform. On Linux, install the newer `.deb` over the old one, use the newer AppImage, or run `./install.sh` again from newer source. Data is upgraded in place after a copy is kept in `snapshots/`.

## Features

- **Two ways to log.** The bar at the bottom starts a timer with one tap (your five most-used categories) and holds pause, switch and finish. Or **tell me**: the box on Home, the microphone in the top bar (Ctrl+Shift+M), or the `--speak` command-line flag, which you can bind to a key in your desktop (`studyflow --speak`).
- **Home** fits on one screen: today's live timeline (countdown, now-line), the speak box, the next deadline and this week's study hours.
- **Day Journal**: what you say becomes activities, attended or skipped classes, tasks with real due dates, plans, cancellations, corrections and learning notes. Uncertain updates open a review; clear ones are added with a short "Added: … · Undo". When I ask "what time?", just say the time next. Removing an entry undoes everything it did.
- **Your Week**: the next seven days; drag a plan or a task to another day.
- **Smart deadlines**: "I have a networks quiz on Thursday at 10" becomes one quiz with its subject, date, time, priority and details. Saying it again updates it (moved, done, cancelled) instead of adding a second one. Deadlines show in a "Coming up" card on Home (with a banner for an exam, quiz or presentation today or tomorrow), in Your Week and on the day schedule, with reminders 3 days before, the day before and on the day for important ones.
- **Your Subjects**: one page per subject with the grade, **what you need on the remaining weight to pass**, assessments, study time, learning notes, spaced reviews and course materials. "Plan study blocks" finds free time before the next assessment.
- **Spaced review**: something you found hard comes back as 20-minute reviews 1, 3 and 7 days later.
- **Goals** measure themselves (study hours, grades, tasks done). **Reports** compare planned and actual time, show the last four weeks and keep the **weekly review** the local AI drafts on Sunday evening.
- **Well-being** (its own page): **Check-in & Reflect** (a daily check-in and a private conversation answered only by the AI on this computer), **About me** ("Right now I feel…" buttons, "Tell me about yourself", what the AI knows about you) and **Patterns** (mood and stress over time, and what goes with them).
- **Projects & organizations**: clubs, associations, events and projects tracked like subjects (time, tasks, goals) without grades, with your role and other names ("CCC").
- **Voice typing** on this computer (Whisper; "Accurate" runs on the GPU), automatic English/Spanish; every review shows what it heard and takes spoken corrections. Optional OpenAI transcription for the journal.
- **AI providers** (Settings > Open AI setup): **Ollama** (local; the assistant downloads a model with progress, `qwen2.5:7b` recommended), **Gemini**, or **Claude**, with a built-in **Quick test**. A read-only **hardware check** shows which local models fit your machine.
- **Calendar import** (Planner): `.ics` files with all-day events, daily/weekly/monthly repeats, time zones; a preview first, no duplicates on re-import, Undo after. **Calendar export**: a `calendar.ics` for calendar apps, and a `bar.json` status file a status-bar widget can read.
- **Morning brief and evening check-in** notifications (outside quiet hours); start at sign-in, hidden in the tray.
- **Every record can be edited or deleted** (subjects can also be archived), with a confirmation and Undo.
- **First run and tour**: a six-step setup (name, term and grades, subjects, timetable, modules, finish) and a nine-step tour. Escape does not finish setup; Home keeps a "Finish setting up" banner until you finish or skip, and "Take the tour" is on Home and in Help.
- **Modules** (Settings, and the first-run setup): Academic, Fitness, Career, Technical learning, Well-being and personal growth, and Tasks and calendar. Pages and Home cards of a module that is off are hidden and your records stay.
- **Your data, your call**: Backup now (a plain JSON file), Restore, optional encryption of the data file, daily snapshots, a recovery screen, and **Delete all my data** (type `DELETE EVERYTHING`; not a secure wipe, and it leaves your exported backups, your course-materials folder and the Electron profile/`.env` folder).
- **Accessibility**: skip link, per-page titles with focus moved to the heading, named nav buttons, visible focus on toggles, focusable info tips, persistent error messages, text size up to 200%. Not yet tested with a real screen reader.
- **Cats**: two small cartoon cats. They react to the timer, deadlines and goals, perk up while you speak and wander when you leave the app alone.

## Tech stack and engineering

- **Desktop app**: Electron 45 on Node.js (22.13 or newer), plain JavaScript, HTML and CSS with no front-end framework. A sandboxed renderer with `contextIsolation` and a strict Content Security Policy talks to the main process only through a small preload bridge that validates every request. Electron fuses turn off running as Node, `NODE_OPTIONS` and `--inspect`, and enable asar integrity checks.
- **AI**: local models through [Ollama](https://ollama.com), or Google Gemini and Anthropic Claude with your own key; local speech-to-text with whisper.cpp, optional OpenAI transcription. Cloud calls are refused by the main process until you consent; private reflections go only to the local model.
- **Documents**: pdf.js, mammoth (`.docx`) and SheetJS read your course materials and schedules on your computer.
- **Security and privacy**: no telemetry or analytics; API keys sealed by the operating system (Windows DPAPI, the Secret Service keyring on Linux, through Electron `safeStorage`) and never sent to the page; optional encryption of the data file; key-like strings masked in logs.
- **Tests**: 470+ unit tests (`node:test`, headless, with mock HTTP servers for every AI provider) and an end-to-end smoke test that drives the real app over the DevTools protocol (about 100 checks), both run on **Linux and Windows** on every push. On Windows, CI also installs the Squirrel installer silently, runs the installed app, checks the shortcuts and the sign-in entry, and uninstalls it, checking that your data stays.
- **CI/CD** (GitHub Actions, every action pinned by commit SHA): tests, ESLint, `npm audit`, gitleaks and a licence check over everything that ships; a Linux and Windows build matrix (Windows on Node 24 and 26). A `v*` tag builds the Linux packages and the Windows installer, writes SHA-256 checksums and a CycloneDX SBOM, and drafts a release that a person reviews and publishes.
- **Packaging**: Electron Forge: Debian `.deb`, AppImage (pinned, checksum-verified runtime) and zip for Linux; a per-user Squirrel installer and zip for Windows; plus a per-user `install.sh` and a `doctor.sh` health check on Linux.

## Build from source

**Linux**, per user, no sudo (Node 22.13 or newer):

```bash
./install.sh        # npm ci, unit tests, package, install to ~/.local; adds it to the app launcher
studyflow           # or open "StudyFlow" from the launcher
```

Build the packages yourself: `npm ci && npm run make` writes the `.deb`, AppImage and zip under `out/make/` (needs `dpkg`, `fakeroot` and `squashfs-tools`; the AppImage runtime is downloaded once at a pinned version and checked). `npm run make:deb` and `npm run make:appimage` build one of them. From the checkout, without installing: `./run.sh`. To check the environment: `./doctor.sh`. Full setup, including Ollama and voice typing: [INSTALLATION_LINUX.md](INSTALLATION_LINUX.md).

**Windows** (PowerShell):

```powershell
# Needs Git and Node.js 22.13 or newer, e.g. winget install OpenJS.NodeJS.24 (CI builds on Node 24 and 26)
git clone https://github.com/iceorsantiago/studyflow.git
cd studyflow
npm ci
npm run make      # Squirrel installer and zip under out\make
npx electron .    # or just run it from the checkout
```

**First run:** a short setup asks for your name, the modules you want, term dates, grade scale, subjects and weekly timetable (all optional), then a short tour (about two minutes, skippable, replayable from Help or Home) and an offer to set up the AI. Closing the setup window does not count as finishing it: Home shows "Finish setting up" until you finish or choose Skip setup. Settings > Your setup can import or export the whole setup as a file.

## Commands

| Command | What it does |
|---|---|
| `npm test` | unit tests only (no Electron window, no network), Linux and Windows |
| `npm run test:e2e` | end-to-end smoke test (opens the app with a throwaway profile) |
| `npm run lint` | ESLint over the whole repository |
| `npm run make` | build the packages for the platform you are on |
| `npm run licenses` / `npm run notices` | check the licences of everything that ships / regenerate THIRD_PARTY_NOTICES.txt |
| `./install.sh` | Linux: install or update the app for your user (`--dev-only`: dependencies only; `--uninstall`: remove it, data kept) |
| `./run.sh` | Linux: start from the checkout (development) |
| `./test.sh` | Linux: unit tests + end-to-end smoke test (`unit`, `e2e`, or `live` for the checks against your real Ollama) |
| `./doctor.sh` | Linux: check Node, data, keyring, Ollama and model, voice engine, microphone |

## Where things live

| What | Linux | Windows |
|---|---|---|
| Your data (+ `.bak`, and `snapshots/`, one per day for 7 days; optionally encrypted) | `~/.local/share/studyflow/studyflow-data.json` | `%LOCALAPPDATA%\studyflow-data\data\studyflow-data.json` |
| Calendar for calendar apps | `~/.local/share/studyflow/calendar.ics` | `%LOCALAPPDATA%\studyflow-data\data\calendar.ics` |
| Saved API keys (encrypted by the keyring / DPAPI) | `~/.local/share/studyflow/keys/` | `%LOCALAPPDATA%\studyflow-data\data\keys\` |
| Voice engine and model | `~/.local/share/studyflow/voice/` | `%LOCALAPPDATA%\studyflow-data\data\voice\` |
| Logs and bar status file | `~/.local/state/studyflow/` | `%LOCALAPPDATA%\studyflow-data\state\` |
| Optional settings `.env`, Electron profile and caches | `~/.config/studyflow/` | `%APPDATA%\studyflow\` |
| The app itself | `/usr/lib/studyflow` (`.deb`) | `%LOCALAPPDATA%\StudyFlow` |
| Course materials (default) | `~/Documents/Course materials` | `Documents\Course materials` |

Change the materials folder with Settings > Choose folder (or `SF_MATERIALS_DIR`); the app only reads files inside the folder you chose. See [.env.example](.env.example) for the optional settings.

Backup: use **Settings > Backup now**, which exports a plain JSON file; keep it somewhere safe. Restore: Settings > Restore backup. Copying the data folder is a backup only while "Encrypt the data file" is **off**: with encryption on, the data opens only with the key in `keys/data-key.bin`, which is itself sealed by this computer's keyring (DPAPI on Windows), so a copied folder will not open on another computer or after a keyring reset. Use the JSON export to move data between computers, including between Linux and Windows. If the data file cannot be read (damaged, from a newer version, or encrypted without its key), the app shows a recovery screen and saves nothing until you choose: restore a daily snapshot, restore a JSON backup, or start empty while keeping the old files.

## Privacy

- No account, telemetry or analytics exist in the code. A cloud AI is used only if you choose it and add your own key; the "remote processing" consent is enforced in the main process (OpenAI voice also needs its own speech consent), and the Gemini backup and "process when I stop" are off for new profiles (see [NETWORK_ACTIVITY.md](NETWORK_ACTIVITY.md)).
- Reflections never leave this computer: they go only to the local Ollama model, never to Claude or Gemini, whatever the AI settings say. Without a local model they are saved with no reply.
- API keys are encrypted with the operating system (Electron safeStorage: the Secret Service on Linux, DPAPI on Windows) and only used by the app's main process; they are never sent to the page, and the logger masks key-like strings, bearer tokens and credential URL parameters.
- The UI loads no external fonts, analytics or scripts, and a fresh profile makes no network request at launch.
- `.env` files and API keys are git-ignored. See [PRIVACY.md](PRIVACY.md) for the full statement.

## Status and known limitations

- **Platforms**: Linux x64 and Windows x64. Linux is developed and tested on Debian 13 (Wayland); other distributions and desktops are untested. Windows is tested in CI on Windows Server 2022 on every push and was installed, used and uninstalled on a Windows 11 PC; Windows 10 is untested. macOS is not supported.
- **Less tested on Windows**: local AI with Ollama, voice typing with whisper, starting at sign-in after a real restart, and the SmartScreen prompt for a build downloaded from a release. [INSTALLATION_WINDOWS.md](INSTALLATION_WINDOWS.md) lists what has been checked and what is still open.
- **Packages are unsigned** (no signature or publisher identity); only the SHA-256 checksums in each release vouch for them. Releases are drafted by CI and published by hand. There is no automatic update.
- **Linux package testing so far**: the `.deb` was installed, started and removed in a clean Debian 13 container (no group/other-writable files, only `chrome-sandbox` setuid, data kept on removal), and the AppImage was started in that container and on a Debian 13 Wayland desktop. The `.deb` has not been installed on a real desktop, and neither package has been tried on Ubuntu or Fedora.
- The 7B local model is good, not perfect: class attendance on busy days is its weakest point. That is why every record is reviewed before it is saved. Voice typing quality depends on the microphone; edit the text before processing when it matters.
- Weeks always start on Monday. Dragging a plan onto a day that is scrolled out of view was not verified; scroll the day into view first.
- Reflect listens; it is not therapy and does not diagnose. The local 7B model's Spanish is sometimes slightly off. If you are in danger, call your local emergency number.
- Course-document OCR, two-way calendar sync and PDF reports are not implemented. The phone calendar needs an exported .ics (there is no server).
- **Accessibility** is improved but not audited with a screen reader.
- `npm run lint` reports no errors or warnings. `npm run format` (Prettier) is not enforced and would rewrite most files.
- No external security audit; no network capture has been taken ([PRIVACY_REVIEW.md](PRIVACY_REVIEW.md)).

## Credits

StudyFlow is by [iceorsantiago](https://github.com/iceorsantiago). It was built with AI assistance (Claude); I directed, reviewed and tested what is published. It is released under the [MIT licence](LICENSE). All art (logos, hero image, companion character) is original work made for the project and released under the same licence; no third-party art is used. See [ASSETS_LICENSE.md](ASSETS_LICENSE.md) and [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).

## More

- [INSTALLATION_LINUX.md](INSTALLATION_LINUX.md), [INSTALLATION_WINDOWS.md](INSTALLATION_WINDOWS.md): full setup on each platform
- [ARCHITECTURE.md](ARCHITECTURE.md): how the app is built
- [Semesters, the academic calendar and vacation mode](SEMESTER_AND_VACATION.md)
- [PRIVACY_REVIEW.md](PRIVACY_REVIEW.md): each privacy claim checked against the code
- [PRIVACY.md](PRIVACY.md), [SECURITY.md](SECURITY.md), [DATA_PROCESSING.md](DATA_PROCESSING.md), [ENCRYPTION.md](ENCRYPTION.md), [NETWORK_ACTIVITY.md](NETWORK_ACTIVITY.md), [AI_AND_OLLAMA.md](AI_AND_OLLAMA.md), [BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md)
- [DEVELOPMENT.md](DEVELOPMENT.md), [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), [RELEASE_PROCEDURE.md](RELEASE_PROCEDURE.md)
