# Installing on Windows

**Status: tested in CI on Windows Server 2022, not yet by a person on Windows 10 or 11.** There is no Windows release yet:
the only Windows builds are the unsigned workflow artifacts of `.github/workflows/build.yml`. Keep a backup (Settings >
Backup) of anything you cannot lose until someone has used it on a real Windows desktop.

## What CI checks on Windows

Every push and pull request runs these on GitHub's `windows-2022` runner (Windows Server 2022, x64):

- **Unit tests** (`ci.yml`, job `test-windows`, and `build.yml`): the whole suite on real NTFS paths and Windows process
  handling. Three tests are skipped there because they check POSIX file modes, which Windows does not have (owner-only
  `0600`/`0700` files and the packaging hook that strips group/other write). Tests of Linux-only logic (XDG folders, the
  systemd unit for Ollama, building whisper.cpp from source) run with the platform set to `linux`; the Windows variants are
  in `test/unit/windows.test.cjs`. Voice typing is tested with a small `whisper-cli.exe` stand-in compiled on the runner.
- **End-to-end smoke test** (`ci.yml`, `test/e2e/smoke.mjs`): the real app from the checkout, driven over the DevTools
  protocol with mock AI servers and a throwaway profile (`USERPROFILE`, `APPDATA`, `LOCALAPPDATA` and the Electron profile
  point into a temp folder). The same checks as on Linux: startup, first-run setup and tour, every page and dialog, saving
  and restarting, recovery from damaged data, the materials folder rules (including symlinks and Windows system files),
  PDF text extraction, mock Ollama, Gemini and Claude calls, single instance, `--speak`, no network request leaving the
  computer on a first run (96 checks). Two are reported as skipped there: file modes (none on Windows) and the Linux
  autostart file; "start at sign-in" is checked only to be refused from a development checkout. Windows Server turns
  animations off, so the test asks the page for `prefers-reduced-motion: no-preference` to check the animated app.
- **Install smoke test** (`build.yml`, `test/e2e/windows-install.mjs`) on the Squirrel installer built in the same job:
  1. `StudyFlow-Setup.exe --silent` exits with 0, installs to `%LOCALAPPDATA%\StudyFlow\app-<version>` without
     administrator rights, and creates a Start menu shortcut (`Start Menu\Programs\<author>\StudyFlow.lnk`) and a Desktop
     shortcut.
  2. The installed `studyflow.exe` starts with an isolated data folder (`SF_DATA_DIR`, `SF_PROFILE_DIR`), is still running
     after 15 seconds, writes its data file there and its log under `%LOCALAPPDATA%\studyflow-data\state\logs`, and reports
     itself as an installed `win32` build.
  3. "Start at sign-in" (driven through the app's own bridge) writes an `HKCU\...\Run` value that calls
     `Update.exe --processStart studyflow.exe`, and turning it off removes the value. The stored command is then run the
     way Windows runs it at sign-in, and it must start the installed app with `--hidden`.
  4. `Update.exe --uninstall` exits with 0 and removes the app, both shortcuts and the Run value. The data folders
     (`%LOCALAPPDATA%\studyflow-data`, `%APPDATA%\studyflow` and the isolated data file) are still there afterwards.
     Squirrel cannot delete the `Update.exe` that runs the uninstall, so `%LOCALAPPDATA%\StudyFlow` may keep
     `Update.exe`, a `squirrel.exe` copy and a `.dead` marker; Squirrel removes that folder the next time an installer runs.

The script stops only the processes it started (the app it launches, and any instance the installer itself opens), by
process id.

Two Windows bugs were found this way and fixed: user data lived in `%LOCALAPPDATA%\studyflow`, which on a
case-insensitive file system is the Squirrel folder `%LOCALAPPDATA%\StudyFlow` that the uninstaller deletes (data, keys,
backups and logs would have been lost); and the "start at sign-in" command carried extra quotes, so Update.exe exited
with an error instead of starting the app. PDF text extraction also failed on Windows (a path separator in pdf.js's
font folder) and is fixed.

## Still needs a person on Windows 11

CI runs on a server edition with no one at the desktop, so these are not proven:

- [ ] The SmartScreen warning for an unsigned installer: "Windows protected your PC", then "More info" and "Run anyway".
- [ ] The Start menu entry and Desktop shortcut open the app, show the right icon and name, and pin to the taskbar.
- [ ] Start at sign-in: turn it on in Settings, sign out and in (or restart), and the app starts hidden in the tray.
- [ ] The tray icon, notifications and the taskbar grouping (AppUserModelID `com.squirrel.StudyFlow.studyflow`).
- [ ] Ollama installed from ollama.com is found (`%LOCALAPPDATA%\Programs\Ollama\ollama.exe` or on `Path`), started,
      and stopped on quit only when StudyFlow started it.
- [ ] Voice typing with a real `whisper-cli.exe` from the whisper.cpp releases (chosen in Settings or `SF_WHISPER_CLI`),
      including a Windows user name with accents or spaces in the path, and microphone permission.
- [ ] API keys saved in Settings (encrypted with DPAPI through `safeStorage`) still work after a restart and after
      signing out and in; a key copied from another computer is refused, not crashed on.
- [ ] Uninstall from Settings > Apps leaves `%LOCALAPPDATA%\studyflow-data` and `%APPDATA%\studyflow` in place.
- [ ] A Documents folder redirected to OneDrive, long paths (over 260 characters), and files an antivirus is scanning.

## Where the app keeps things

| What | Folder |
|---|---|
| Data file, keys, backups, voice files, calendar | `%LOCALAPPDATA%\studyflow-data\data` |
| Logs, bar status, Ollama marker | `%LOCALAPPDATA%\studyflow-data\state` |
| Electron profile, `.env` file for API keys | `%APPDATA%\studyflow` |
| Course materials (default) | `Documents\Course materials` |
| The app itself (Squirrel) | `%LOCALAPPDATA%\StudyFlow` |

The data is deliberately not in `%LOCALAPPDATA%\studyflow`: Windows ignores case in folder names, so that is the app's
own install folder, which uninstalling deletes.

`SF_DATA_DIR`, `SF_VOICE_DIR` and `SF_MATERIALS_DIR` override the first, the voice folder and the materials folder.
Uninstalling removes only the app and its shortcuts; your data folders stay (delete them from Settings > Delete
everything first if you want them gone).

## Things that work differently on Windows

- `forge.config.js` builds a per-user Squirrel installer (`StudyFlow-Setup.exe`, no administrator rights) and a zip. The
  installers are unsigned, so SmartScreen warns. Install, update and uninstall events are handled in
  `src/main/squirrel.cjs` (shortcuts, start-at-sign-in entry).
- API keys are encrypted with Windows DPAPI (through Electron `safeStorage`). A key saved on another computer cannot be read here.
- File modes: Windows has no `0600`/`0700`; the files are private through the per-user profile folders' permissions.
- Start at sign-in uses a per-user `Run` registry value, not a `.desktop` file. It only works from an installed build,
  not a development checkout.
- Ollama: install it from ollama.com. StudyFlow finds `%LOCALAPPDATA%\Programs\Ollama\ollama.exe` or `ollama.exe` on `Path`, uses it at `http://127.0.0.1:11434`, and only stops an Ollama it started itself.
- Voice typing: StudyFlow cannot build the speech engine on Windows. Download a `whisper-cli.exe` from the whisper.cpp
  releases and pick it with "Choose program" in Settings, or set `SF_WHISPER_CLI`.
- File paths from the page are refused on Windows when they use device paths (`\\.\`), drive-relative forms, reserved names such as `CON`, or trailing dots.
- `install.sh`, `run.sh`, `test.sh` and `doctor.sh` are bash scripts for Linux and do not run on Windows.

## macOS

Unsupported and untested.

## If you want to try

Download the `studyflow-windows-2022` artifact of a green `build` run (Actions tab) and run `StudyFlow-Setup.exe`, or
build it yourself: install Node.js 22.13 or newer, then `npm ci` and `npm run make` (or `npx electron .` to run from the
checkout). The `build` workflow makes the Windows installer on Node 24 and on Node 26. To get Node 24, the version CI
tests most, run `winget install OpenJS.NodeJS.24`; `winget install OpenJS.NodeJS.LTS` follows the current LTS line and
installs Node 26 at the time of writing, which works as well.
Please report what breaks, with the checklist above.
