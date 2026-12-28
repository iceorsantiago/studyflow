# Installing on Windows

**Status: Windows x64 is supported from version 0.2.0.** It is tested in CI on Windows Server 2022 on every push and was
installed, used and uninstalled on a Windows 11 PC (see [what has been tested by hand](#tested-by-hand-on-windows-11)).
Voice typing, local AI with Ollama and starting at sign-in after a real restart are less tested on Windows than on
Linux. Windows 10 has not been tested. As on any platform, keep a backup (Settings > Backup now) of anything you cannot
lose.

## Install

1. Download `StudyFlow-0.2.0-Setup.exe` and `SHA256SUMS.txt` from the
   [latest release](https://github.com/iceorsantiago/studyflow/releases/latest).
2. Check the download in PowerShell, in the download folder. It prints `True` when the file is intact:

   ```powershell
   $sum = (Select-String -Path .\SHA256SUMS.txt -SimpleMatch 'StudyFlow-0.2.0-Setup.exe').Line.Split(' ')[0]
   (Get-FileHash .\StudyFlow-0.2.0-Setup.exe -Algorithm SHA256).Hash -eq $sum
   ```

3. Run the installer. It is not signed, so Windows SmartScreen shows "Windows protected your PC": choose **More info**
   (the publisher shows as unknown), then **Run anyway**. It installs for your Windows account only, needs no
   administrator rights, opens StudyFlow and adds it to the Start menu and the Desktop.

`StudyFlow-win32-x64-0.2.0.zip` is the same app without an installer: unzip it anywhere and run `studyflow.exe`. It adds
no shortcuts, and Start at sign-in then points to the folder you unzipped it to. It uses the same data folders.

**Updating:** there is no automatic update. **Uninstalling:** Settings > Apps > Installed apps > StudyFlow > Uninstall.
It removes the app and its shortcuts and keeps your data folders (below).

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
     way Windows runs it at sign-in, and it must start the installed app with `--hidden`. The app also shows one
     notification, which makes Electron add its own `Start Menu\Programs\StudyFlow.lnk` and an `HKCU\Software\Classes\CLSID`
     entry (its notification activator).
  4. `Update.exe --uninstall` exits with 0 and removes the app, both Squirrel shortcuts, Electron's notification shortcut
     and activator entry (no shortcut under `Programs` or on the Desktop may still point into the install folder) and the
     Run value. The data folders (`%LOCALAPPDATA%\studyflow-data`, `%APPDATA%\studyflow` and the isolated data file) are
     still there afterwards. Squirrel cannot delete the `Update.exe` that runs the uninstall, so `%LOCALAPPDATA%\StudyFlow`
     may keep `Update.exe` and a `.dead` marker; Squirrel removes that folder the next time an installer runs.
     The package has no `squirrel.exe` in the app folder (`packaging/squirrel.nuspectemplate`): the Squirrel 2.0.1 that
     electron-winstaller ships keeps that file open during the uninstall, which then left it, and often `studyflow.exe`,
     behind.

The script stops only the processes it started (the app it launches, and any instance the installer itself opens), by
process id.

Two Windows bugs were found this way and fixed: user data lived in `%LOCALAPPDATA%\studyflow`, which on a
case-insensitive file system is the Squirrel folder `%LOCALAPPDATA%\StudyFlow` that the uninstaller deletes (data, keys,
backups and logs would have been lost); and the "start at sign-in" command carried extra quotes, so Update.exe exited
with an error instead of starting the app. PDF text extraction also failed on Windows (a path separator in pdf.js's
font folder) and is fixed.

## Tested by hand on Windows 11

CI runs on a server edition with no one at the desktop. These were checked by a person on a Windows 11 PC on
2026-12-27:

- [x] Install with `StudyFlow-Setup.exe`: per user, no administrator prompt.
- [x] The Start menu entry and the Desktop shortcut open the app and show the StudyFlow name and icon.
- [x] Single instance: starting StudyFlow again does not open a second copy.
- [x] The tray icon, and notifications (they appear in the Windows notification center).
- [x] Start at sign-in: turning it on in Settings writes the per-user `Run` value, and running the stored command
      starts the app hidden. (Not yet tried with a real sign-out or restart; see below.)
- [x] An API key saved in Settings is encrypted with DPAPI and can be removed again. (That it still decrypts after a
      restart is not yet proven.)
- [x] Text extraction from PDF and `.docx` files, including accented characters.
- [x] Uninstall leaves `%LOCALAPPDATA%\studyflow-data` and `%APPDATA%\studyflow` in place.

## Still open on Windows 11

Not yet proven; please report what you find:

- [ ] The SmartScreen warning for the unsigned installer downloaded from a release with a browser: "Windows protected
      your PC", then "More info" and "Run anyway".
- [ ] Start at sign-in after a real sign-out or restart: the app starts hidden in the tray.
- [ ] A saved API key still works after a restart and after signing out and in; a key copied from another computer is
      refused, not crashed on.
- [ ] Pinning to the taskbar and the taskbar grouping (AppUserModelID `com.squirrel.StudyFlow.studyflow`).
- [ ] The tray icon's menu (open, timer actions, quit).
- [ ] Ollama installed from ollama.com is found (`%LOCALAPPDATA%\Programs\Ollama\ollama.exe` or on `Path`), started,
      and stopped on quit only when StudyFlow started it.
- [ ] Voice typing with a real `whisper-cli.exe` from the whisper.cpp releases (chosen in Settings or `SF_WHISPER_CLI`),
      including a Windows user name with accents or spaces in the path, and microphone permission.
- [ ] A Documents folder redirected to OneDrive, long paths (over 260 characters), and files an antivirus is scanning.
- [ ] Windows 10.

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
Uninstalling removes only the app and its shortcuts; your data folders stay. To remove your data too, use Settings >
Delete all my data in StudyFlow before uninstalling, then delete the two folders above.

## Things that work differently on Windows

- `forge.config.js` builds a per-user Squirrel installer (`StudyFlow-Setup.exe`, no administrator rights) and a zip. The
  installers are unsigned, so SmartScreen warns. Install, update and uninstall events are handled in
  `src/main/squirrel.cjs` (shortcuts, start-at-sign-in entry, and on uninstall the Start Menu shortcut Electron adds for
  notifications).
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

## Build from source

Install Git and Node.js 22.13 or newer, then `npm ci` and `npm run make` (Squirrel installer and zip under `out\make`),
or `npx electron .` to run from the checkout. The `build` workflow makes the Windows installer on Node 24 and on Node 26.
To get Node 24, the version CI tests most, run `winget install OpenJS.NodeJS.24`; `winget install OpenJS.NodeJS.LTS`
follows the current LTS line and installs Node 26 at the time of writing, which works as well. Every green `build` run
also keeps an unsigned test build as the `studyflow-windows-2022` artifact (Actions tab); releases are the builds to use.

Please report what breaks, with the checklists above.
