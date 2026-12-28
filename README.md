# StudyFlow

Laptop without a graphics card? See [StudyFlow Lite](https://github.com/iceorsantiago/studyflow-lite), a separate app with local AI only (not released yet, builds from source).

[![ci](https://github.com/iceorsantiago/studyflow/actions/workflows/ci.yml/badge.svg)](https://github.com/iceorsantiago/studyflow/actions/workflows/ci.yml)
[![security](https://github.com/iceorsantiago/studyflow/actions/workflows/security.yml/badge.svg)](https://github.com/iceorsantiago/studyflow/actions/workflows/security.yml)
[![build](https://github.com/iceorsantiago/studyflow/actions/workflows/build.yml/badge.svg)](https://github.com/iceorsantiago/studyflow/actions/workflows/build.yml)
![Electron](https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-blue)

![Demo with made-up sample data: a typed note ("This morning I studied Sample Course A from 9 to 11, and I have a Sample Course B quiz on Thursday at 10") is read by the local AI, reviewed and registered; the quiz moves to Thursday 10:00 in Your Week, then a subject page shows the grade against the pass mark](docs/demo.gif)

<details><summary>Home screen (sample data)</summary>

![StudyFlow home screen with sample data](assets/screenshots/home.png)

</details>

<details><summary>Your Week (sample data)</summary>

![Your Week page with sample data](assets/screenshots/your-week.png)

</details>

## Download and install

Linux x64. Get the files from the [latest release](https://github.com/iceorsantiago/studyflow/releases/latest) and check them first (the packages are not signed):

```bash
sha256sum -c SHA256SUMS.txt --ignore-missing
```

**Debian, Ubuntu and derivatives (.deb)**, system-wide:

```bash
sudo apt install ./studyflow_0.1.0_amd64.deb   # installs to /usr/lib/studyflow and adds StudyFlow to the app menu
studyflow
sudo apt remove studyflow                      # uninstall; your data in ~/.local/share/studyflow is kept
```

**Any distribution (AppImage)**, no install:

```bash
chmod +x StudyFlow-0.1.0-x64.AppImage
./StudyFlow-0.1.0-x64.AppImage
```

- It needs FUSE 2 (`libfuse2`, called `libfuse2t64` on Ubuntu 24.04). Without it, run it with `--appimage-extract-and-run`.
- Electron's sandbox needs unprivileged user namespaces in an AppImage (there is no setuid `chrome-sandbox`). Debian allows them (checked on Debian 13). Ubuntu 23.10 and newer restrict them through AppArmor, which usually stops Electron AppImages from starting (not tested here): prefer the `.deb` there, or start the AppImage with `--no-sandbox`, which turns the sandbox off.
- It does not add a menu entry by itself. Delete the file to remove it.

The `.deb`, the AppImage and `./install.sh` all use the same data folders, so you can switch between them. Updating: install the newer `.deb` or use the newer AppImage; data is upgraded in place after a snapshot. Building from source is described [below](#build-from-source).

**Engineering highlights**

- **Local-first Electron app**: sandboxed renderer, a validated preload bridge, API keys sealed by the system keyring, optional encryption of the data file, daily snapshots and a recovery screen
- **Privacy enforced in code**: cloud AI (Claude, Gemini) is refused by the main process until the user consents; private reflections go only to the local Ollama model
- **464 unit tests** run headless with mock HTTP servers for every AI provider, and a 99-check end-to-end smoke test drives the real app under Xvfb; ESLint clean; licence check over everything that ships
- **CI/CD**: tests, lint, `npm audit` and gitleaks on every push (security checks also weekly), actions pinned by commit SHA; a Windows and Linux build matrix; a `v*` tag builds the Linux packages and drafts a release with SHA-256 sums and a CycloneDX SBOM
- **Packaging**: Debian `.deb` and AppImage (Electron Forge, pinned AppImage runtime), a per-user `install.sh`, and a `doctor.sh` health check

Screenshots and the demo use the app's synthetic sample profile ([DEMO_MODE.md](DEMO_MODE.md)); no real data. The demo was recorded with `node scripts/record-demo.mjs` (local Ollama, `qwen2.5:7b`; the model's thinking time is cut).

A local-first study and time command center for students (Linux desktop): track your time honestly, see your timetable, deadlines, grades and goals in one place, and turn a spoken or typed paragraph about your day into reviewed records.

Version 0.1.0 (package.json) · Linux x64 supported, Windows experimental · licence: [MIT](LICENSE) · [CHANGELOG](CHANGELOG.md) · [Privacy](PRIVACY.md) · [Security](SECURITY.md)

> **Status.** Pre-release and unsigned. New profiles start with no subjects, classes or goals and with the Academic, Tasks and calendar, and Well-being modules on; you set up your own on first run, or import a setup file (Settings > Your setup). See [Status and known limitations](#status-and-known-limitations) below.

## Build from source

Per user, no sudo (Node 22 or newer):

```bash
./install.sh        # npm ci, unit tests, package, install to ~/.local; adds it to the app launcher
studyflow     # or open "StudyFlow" from the launcher
```

Build the packages yourself: `npm ci && npm run make` writes the `.deb`, AppImage and zip under `out/make/` (needs `dpkg`, `fakeroot` and `squashfs-tools`; the AppImage runtime is downloaded once at a pinned version and checked). `npm run make:deb` and `npm run make:appimage` build one of them.

### Windows (experimental, untested)

There is no signed Windows release yet and I have not been able to run a Windows build myself, so treat this as a best-effort path and please report what breaks.

**Option 1: get the installer from GitHub Actions (no Windows machine needed to build).** In your copy of the repository open the **Actions** tab, run the **Build** workflow (it builds on `windows-2022` and `ubuntu-24.04`), then download the `StudyFlow-Setup.exe` (or the zip) from the run's artifacts, and run it on Windows. It installs per user and needs no administrator rights.

**Option 2: build it on Windows yourself.**

```powershell
# Needs Git and Node.js 22 or newer
git clone <repository-url> studyflow
cd studyflow
npm ci
npm run make      # Squirrel installer and zip under out\make
npx electron .    # or just run it from the checkout
```

Notes: the installer is unsigned, so Windows SmartScreen warns ("More info", then "Run anyway"). Your data lives in `%LOCALAPPDATA%\studyflow`. The `.sh` helper scripts are Linux-only. Voice typing needs a `whisper-cli.exe` you pick yourself, and local AI needs Ollama installed from ollama.com. Details and known gaps: [INSTALLATION_WINDOWS.md](INSTALLATION_WINDOWS.md).

**Updating:** there is no automatic update. Install the newer `.deb` over the old one, or run `./install.sh` again from the newer source; your data in `~/.local/share/studyflow` is kept and upgraded in place (a copy is kept in `snapshots/` first).

**First run:** a short setup asks for your name, the modules you want (none is on until you tick it), term dates, grade scale, subjects and weekly timetable (all optional), then a short tour (about two minutes, skippable, replayable from Help or Home) and an offer to set up the AI. Closing the setup window does not count as finishing it: Home shows "Finish setting up" until you finish or choose Skip setup. Settings > Your setup can import or export the whole setup as a file.

From the checkout, without installing: `./run.sh`. To check the environment: `./doctor.sh`. Full setup, including Ollama and voice typing: [INSTALLATION_LINUX.md](INSTALLATION_LINUX.md).

## What it does

- **Two ways to log.** The bar at the bottom starts a timer with one tap (your five most-used categories) and holds pause, switch and finish. Or **tell me**: the box on Home, the microphone in the top bar (Ctrl+Shift+M), or the `--speak` command-line flag, which you can bind to a key in your desktop (`studyflow --speak`).
- **Home** fits on one screen: today's live timeline (countdown, now-line), the speak box, the next deadline and this week's study hours.
- **Day Journal**: what you say becomes activities, attended or skipped classes, tasks with real due dates, plans, cancellations, corrections and learning notes. Uncertain updates open a review; clear ones are added with a short "Added: … · Undo". When I ask "what time?", just say the time next. Removing an entry undoes everything it did.
- **Your Week**: the next seven days; drag a plan or a task to another day.
- **Smart deadlines**: "I have a networks quiz on Thursday at 10" becomes one quiz with its subject, date, time, priority and details. Saying it again updates it (moved, done, cancelled) instead of adding a second one. Deadlines show in a "Coming up" card on Home (with a banner for an exam, quiz or presentation today or tomorrow), in Your Week and on the day schedule, with reminders 3 days before, the day before and on the day for important ones.
- **Well-being** (its own page): **Check-in & Reflect** (a daily check-in and a private conversation answered only by the AI on this computer), **About me** ("Right now I feel…" buttons, "Tell me about yourself", what the AI knows about you) and **Patterns** (mood and stress over time, and what goes with them).
- **Projects & organizations**: clubs, associations, events and projects tracked like subjects (time, tasks, goals) without grades, with your role and other names ("CCC").
- **Voice typing** on this computer (Whisper; "Accurate" runs on the GPU), automatic English/Spanish; every review shows what it heard and takes spoken corrections. Optional OpenAI transcription for the journal.
- **Your Subjects**: one page per subject with the grade, **what you need on the remaining weight to pass**, assessments, study time, learning notes, spaced reviews and course materials. "Plan study blocks" finds free time before the next assessment.
- **Spaced review**: something you found hard comes back as 20-minute reviews 1, 3 and 7 days later.
- **Goals** measure themselves (study hours, grades, tasks done). **Reports** compare planned and actual time, show the last four weeks and keep the **weekly review** the local AI drafts on Sunday evening.
- **Morning brief and evening check-in** notifications (outside quiet hours).
- **Calendar file and bar widget**: `calendar.ics` for calendar apps, and a `bar.json` status file that a status-bar widget can read.
- **AI providers** (Settings > Open AI setup): **Ollama** (local; the assistant downloads a model with progress, `qwen2.5:7b` recommended), **Gemini**, or **Claude**, with a built-in **Quick test**.
- **Calendar import** (Planner): `.ics` files with all-day events, daily/weekly/monthly repeats, time zones; a preview first, no duplicates on re-import, Undo after.
- **Every record can be edited or deleted** (subjects can also be archived), with a confirmation and Undo.
- **Cats**: two small cartoon cats. They react to the timer, deadlines and goals, perk up while you speak and wander when you leave the app alone.
- **What's new:** the first-run setup and tour, useful defaults (Your Subjects, Planner, Semester, Your Week, Tasks, Calendar and Well-being visible from the start), a Support button in Help that works even with Well-being off, no network request at launch, and a lighter animated Home. See [CHANGELOG.md](CHANGELOG.md).
- **First run and tour:** a six-step setup (name, term and grades, subjects, timetable, modules, finish) and a nine-step tour. Escape does not finish setup; Home keeps a "Finish setting up" banner until you finish or skip, and "Take the tour" is on Home and in Help.
- **Modules** (Settings, and the first-run setup): Academic, Fitness, Career, Technical learning, Well-being and personal growth, and Tasks and calendar. A new profile starts with Academic, Tasks and calendar, and Well-being on (the setup wizard pre-ticks them and you can untick them); Fitness, Career and Technical learning are off until you tick them; pages and Home cards of a module that is off are hidden and your records stay. A profile saved before modules existed keeps everything on.
- **Hardware check** (AI setup and Settings): read-only. It shows your CPU, RAM, GPU and free disk, whether Ollama is running, which installed models fit, and a plain-language tier. It installs and downloads nothing.
- **Delete all my data** (Settings): after you type `DELETE EVERYTHING`, it empties StudyFlow's data and state folders (data file, copies, keys, voice engine, logs, bar file). It is not a secure wipe, and it leaves your exported backups, your course-materials folder and the Electron profile/`.env` in `~/.config/studyflow`.
- **Time zone**: imported schedules use your system time zone; no zone is hard-coded.
- **Accessibility**: skip link, per-page titles with focus moved to the heading, named nav buttons, visible focus on toggles, focusable info tips, persistent error messages. Not yet tested with a real screen reader; some items remain open.
- **Help** collects the rules the app follows (review before saving, grades, privacy).

## Commands

| Command | What it does |
|---|---|
| `./install.sh` | install or update the app for your user (`--dev-only`: dependencies only; `--uninstall`: remove it, data kept) |
| `./run.sh` | start from the checkout (development) |
| `./test.sh` | unit tests + end-to-end smoke test (`unit`, `e2e`, or `live` for the checks against your real Ollama) |
| `./doctor.sh` | check Node, data, keyring, Ollama and model, voice engine, microphone |
| `npm test` | unit tests only (no Electron window, no network) |
| `npm run lint` | ESLint over the whole repository |
| `npm run make:deb` | build the Debian package |
| `npm run licenses` / `npm run notices` | check the licences of everything that ships / regenerate THIRD_PARTY_NOTICES.txt |

## Where things live

| What | Where |
|---|---|
| Your data | `~/.local/share/studyflow/studyflow-data.json` (+ `.bak`, and `snapshots/`, one per day for 7 days; optionally encrypted with your keyring) |
| Calendar for calendar apps | `~/.local/share/studyflow/calendar.ics` |
| Bar status file | `~/.local/state/studyflow/bar.json` |
| Saved API keys (encrypted by the keyring) | `~/.local/share/studyflow/keys/` |
| Voice engine and model | `~/.local/share/studyflow/voice/` |
| Logs | `~/.local/state/studyflow/logs/main.log` |
| Optional settings | `~/.config/studyflow/.env` (see [.env.example](.env.example)) |
| Electron profile and caches | `~/.config/studyflow/` |
| Course materials (default) | `~/Documents/Course materials` (change it with Settings > Choose folder, or `SF_MATERIALS_DIR`); the app only reads files inside the folder you chose |

Backup: use **Settings > Backup now**, which exports a plain JSON file; keep it somewhere safe. Restore: Settings > Restore backup.
Copying `~/.local/share/studyflow/` is a backup only while "Encrypt the data file" is **off**. With encryption on, that folder's data opens only with the key in `keys/data-key.bin`, which is itself sealed by this computer's keyring, so a copied folder will not open on another computer or after a keyring reset. Use the JSON export to move data between computers.
If the data file cannot be read (damaged, from a newer version, or encrypted without its key), the app shows a recovery screen and saves nothing until you choose: restore a daily snapshot, restore a JSON backup, or start empty while keeping the old files.

## Privacy

- No account, telemetry or analytics exist in the code. A cloud AI is used only if you choose it and add your own key; the "remote processing" consent is enforced in the main process (OpenAI voice also needs its own speech consent), and the Gemini backup and "process when I stop" are off for new profiles (see [NETWORK_ACTIVITY.md](NETWORK_ACTIVITY.md)).
- Reflections never leave this computer: they go only to the local Ollama model, never to Claude or Gemini, whatever the AI settings say. Without a local model they are saved with no reply.
- API keys are encrypted with the system keyring (Electron safeStorage; the Secret Service on Linux) and only used by the app's main process; they are never sent to the page, and the logger masks key-like strings, bearer tokens and credential URL parameters.
- See [PRIVACY.md](PRIVACY.md) for the full statement.
- The UI loads no external fonts, analytics or scripts. The renderer is sandboxed; file access, notifications, the local Ollama endpoint, voice and cloud calls all go through a small preload bridge that validates every request.
- `.env` files and API keys are git-ignored.

## Honest limits

- **Linux x64 only.** Developed and tested on Debian 13 (Wayland). Other Linux desktops are untested; Windows is planned but not built or tested ([INSTALLATION_WINDOWS.md](INSTALLATION_WINDOWS.md)); macOS is not supported.
- The 7B local model is good, not perfect: class attendance on busy days is its weakest point. That is why every record is reviewed before it is saved.
- Voice typing quality depends on the microphone; edit the text before processing when it matters.
- Weeks always start on Monday. Dragging a plan onto a day that is scrolled out of view was not verified; scroll the day into view first.
- Reflect listens; it is not therapy and does not diagnose. The local 7B model's Spanish is sometimes slightly off. If you are in danger, call your local emergency number.
- Course-document OCR, two-way calendar sync and PDF reports are not implemented. The phone calendar needs an exported .ics (there is no server).

## Status and known limitations

- **Windows is untested.** CI builds a Windows package on every push, but it has never been run on a Windows machine and releases are Linux-only ([INSTALLATION_WINDOWS.md](INSTALLATION_WINDOWS.md)).
- **Packages are unsigned** (no signature or publisher identity); only the SHA-256 checksums in each release vouch for them. Releases are drafted by CI and published by hand.
- **Package testing so far**: the 0.1.0 `.deb` was installed, started and removed in a clean Debian 13 container (no group/other-writable files, only `chrome-sandbox` setuid, data kept on removal), and the AppImage was started in that container and on a Debian 13 Wayland desktop. The `.deb` has not been installed on a real desktop, and neither package has been tried on Ubuntu or Fedora.
- **The end-to-end suite needs a display**: CI runs it under Xvfb, and `./test.sh e2e` uses your desktop session or `xvfb-run`. The real keyring is only exercised with `SF_E2E_KEYRING=1`. The unit tests (`npm test`) run headless on any machine with Node 22+.
- **Accessibility** is improved but not audited with a screen reader; the in-app text size goes up to 200%.
- `npm run lint` reports no errors or warnings. `npm run format` (Prettier) is not enforced and would rewrite most files.
- No external security audit; no network capture has been taken ([PRIVACY_REVIEW.md](PRIVACY_REVIEW.md)).

## Credits

StudyFlow is by [Santiago Aispur](https://github.com/iceorsantiago). It was built with AI assistance (Claude); I directed, reviewed and tested what is published. It is released under the [MIT licence](LICENSE). All art (logos, hero image, companion character) is original work made for the project and released under the same licence; no third-party art is used. See [ASSETS_LICENSE.md](ASSETS_LICENSE.md) and [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).

## More

- [Semesters, the academic calendar and vacation mode](SEMESTER_AND_VACATION.md)

- [ARCHITECTURE.md](ARCHITECTURE.md): how the app is built
- [PRIVACY_REVIEW.md](PRIVACY_REVIEW.md): each privacy claim checked against the code
- [PRIVACY.md](PRIVACY.md), [SECURITY.md](SECURITY.md), [DATA_PROCESSING.md](DATA_PROCESSING.md), [ENCRYPTION.md](ENCRYPTION.md), [NETWORK_ACTIVITY.md](NETWORK_ACTIVITY.md), [AI_AND_OLLAMA.md](AI_AND_OLLAMA.md), [BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md)
- [INSTALLATION_LINUX.md](INSTALLATION_LINUX.md), [INSTALLATION_WINDOWS.md](INSTALLATION_WINDOWS.md), [DEVELOPMENT.md](DEVELOPMENT.md), [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), [RELEASE_PROCEDURE.md](RELEASE_PROCEDURE.md)
