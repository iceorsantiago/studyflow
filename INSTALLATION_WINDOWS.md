# Installing on Windows

**Status: not built and not tested on Windows.** There is no Windows installer and no Windows release yet. The code has
been prepared for Windows by review and unit tests with an injected platform. Do not assume it works, and do not keep data you cannot lose in it until someone has tested a build.

## What is configured

- `forge.config.js` defines a per-user Squirrel installer (`StudyFlow-Setup.exe`, no administrator rights) and a zip maker for `win32`.
  CI (`.github/workflows/build.yml`, `release.yml`) builds on `windows-2022`. The first CI run is the first time anything is built.
- Installers will be unsigned, so Windows SmartScreen will warn ("More info", then "Run anyway").
- Install/uninstall hooks for Squirrel are handled in `src/main/squirrel.cjs` (shortcuts, login item). Not yet run on Windows.

## Where the app would keep things

| What | Folder |
|---|---|
| Data file, keys, backups, voice files, calendar | `%LOCALAPPDATA%\studyflow\data` |
| Logs, bar status, Ollama marker | `%LOCALAPPDATA%\studyflow\state` |
| Electron profile, `.env` file for API keys | `%APPDATA%\studyflow` |
| Course materials (default) | `Documents\Course materials` |
| The app itself (Squirrel) | `%LOCALAPPDATA%\StudyFlow` |

`SF_DATA_DIR`, `SF_VOICE_DIR` and `SF_MATERIALS_DIR` override the first, the voice folder and the last. Uninstalling removes only
the app folder and shortcuts; your data folders stay (delete them from Settings > Delete everything first if you want them gone).

## Things that work differently on Windows

- API keys are encrypted with Windows DPAPI (through Electron `safeStorage`). A key saved on another computer cannot be read here.
- Start at sign-in uses a per-user startup entry, not a `.desktop` file. It only works from an installed build, not a development checkout.
- Ollama: install it from ollama.com. StudyFlow finds `%LOCALAPPDATA%\Programs\Ollama\ollama.exe` or `ollama.exe` on `Path`, uses it at `http://127.0.0.1:11434`, and only stops an Ollama it started itself.
- Voice typing: StudyFlow cannot build the speech engine on Windows. Download a `whisper-cli.exe` from the whisper.cpp releases and pick it with "Choose program" in Settings, or set `SF_WHISPER_CLI`. Not verified.
- File paths from the page are refused on Windows when they use device paths (`\\.\`), drive-relative forms, reserved names such as `CON`, or trailing dots.
- `install.sh`, `run.sh`, `test.sh` and `doctor.sh` are bash scripts for Linux and do not run on Windows.
- Very long paths (over 260 characters) and files that antivirus is scanning may fail. Untested.

## macOS

Unsupported and untested.

## If you want to try

Install Node 22+, then `npm ci` and `npx electron .` from the checkout, and report what breaks.
