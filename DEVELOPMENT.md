# Development

## Setup

```bash
./install.sh --dev-only      # npm ci
./run.sh                     # starts Electron from the checkout (args pass through, e.g. --hidden)
```

Node 22.13 or newer is required (`engines` in `package.json`, the minimum of Electron Forge 8). CI runs on Node 24, and the Windows build is also checked on Node 26. `npm ci` also downloads the Electron binary (a couple of hundred MB, from GitHub releases); that is the only network use of the setup. If you only want to run the unit tests and the linter, `ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci` skips it (then `./run.sh`, `./test.sh e2e` and packaging will not work). npm may print a warning that the install script of `electron-winstaller` was blocked; it is only needed to build the Windows installer and can be ignored on Linux. On x64 Windows it can be ignored too: the script only copies the 7-Zip binary for the host architecture to `vendor/7z.exe`, and the package already ships the x64 one there.

Use a throwaway profile so you do not touch your real data:

```bash
SF_DATA_DIR=/tmp/sf-dev/data SF_PROFILE_DIR=/tmp/sf-dev/profile ./run.sh
```

`SF_LOG_STDERR=1` prints log lines in the terminal. `SF_OLLAMA_URL` sets the local AI address of a new install (loopback only). `.env.example` lists the other variables.

## Layout

See [ARCHITECTURE.md](ARCHITECTURE.md). Short version: `src/main/*.cjs` is the Node side (files, network, processes, keyring), `src/renderer/*.js` is the sandboxed page, `src/main/preload.cjs` is the only bridge. Pure logic lives in renderer files that load in plain Node too, so it is unit-tested without Electron.

## Tests

| Command | What |
|---|---|
| `npm test` | `node --test "test/unit/*.test.cjs"`; no Electron, no network (mock HTTP servers stand in for Ollama, Gemini, Claude) |
| `npm run lint` | ESLint (flat config in `eslint.config.js`) over the whole repository; expected to print nothing |
| `./test.sh e2e` / `npm run test:e2e` | launches the real app in a temporary HOME and drives it over the DevTools protocol. It opens a window: run it from a desktop session (or under `xvfb-run`, which `./test.sh e2e` uses when there is no display). `SF_E2E_HEADLESS=1` hides the window, but GTK still needs the display and D-Bus session; CI runs it under `xvfb-run`. `SF_E2E_KEYRING=1` also exercises the real keyring |
| `./test.sh live` | real inference against your local Ollama; slow, optional |
| `npm run licenses` | licence check of shipped dependencies |
| `npm run notices` | regenerate `THIRD_PARTY_NOTICES.txt` (commit the result when dependencies change) |

Expected result on a clean checkout: all unit tests pass (the count grows with the code; about 340 at the time of writing), lint prints no errors or warnings, `npm run licenses` ends with "0 not allowed".

`npm run format` (Prettier check) is available but not part of CI and not applied to the existing code, so it reports many files; do not run `prettier --write` over the repository in an unrelated change.

CI: `ci.yml` runs `npm ci`, `npm run lint`, `npm test`, the e2e smoke test (under Xvfb) and the licence check on Ubuntu, and lint, `npm test` and the e2e smoke test on `windows-2022`; `security.yml` runs `npm audit` (runtime dependencies fail on high severity) and gitleaks; `build.yml` runs the unit tests and builds on Windows and Linux, and on Windows installs, runs and uninstalls the Squirrel build (`test/e2e/windows-install.mjs`, only for a throwaway machine); `release.yml` builds the Linux release from a tag (see [RELEASE_PROCEDURE.md](RELEASE_PROCEDURE.md)). None runs the live suite.

## Packaging

`npm run package` (electron-forge), `npm run make:deb` (Debian package through Forge's maker-deb; needs `dpkg` and `fakeroot`). Electron fuses are set in `forge.config.js`. See [INSTALLATION_LINUX.md](INSTALLATION_LINUX.md).

## Conventions seen in the code

- CommonJS `.cjs` in the main process; dependencies injected (`fetchImpl`, `safeStorage`, `env`) so modules are testable.
- The renderer never gets Node access; add a handler in `main.cjs`, validate its input there, and expose it in `preload.cjs`.
- Anything that changes the data format needs a migration in `store.cjs` and a test; never write over a file the store could not read.
- Do not add personal data (names, schools, handles, paths) to code, fixtures or docs. Test fixtures must be made-up.
- Do not add network calls without listing them in [NETWORK_ACTIVITY.md](NETWORK_ACTIVITY.md).

## Known gaps for developers

No type-checker is configured. Windows is released from 0.2.0; it is tested in CI and was checked by hand on Windows 11 (see [INSTALLATION_WINDOWS.md](INSTALLATION_WINDOWS.md) for what is still open). The e2e suite was not run for this documentation (it opens a window); the commands above for `npm ci`, `npm test`, `npm run lint`, `npm run licenses` and `npm run notices` were run in a fresh clone.
