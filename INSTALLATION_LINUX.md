# Installing on Linux

Supported: Linux x86_64. Developed and tested on Debian 13 with a Wayland session. Other distributions and desktops are untested. Release packages (`.deb`, AppImage, zip) are on the [releases page](https://github.com/iceorsantiago/studyflow/releases); the README's [Download and install](README.md#download-and-install) section covers them. This document covers building from source.

## Requirements

| Need | Why |
|---|---|
| Node.js 22.13 or newer (24 recommended, what CI uses; `package.json` engines `>=22.13.0`) | build and tests. Debian's own `nodejs` may be too old; use fnm, nvm or NodeSource. |
| A system keyring with the Secret Service API (gnome-keyring, KWallet) and `libsecret-1-0` | saving API keys and encrypting the data file. Without it the app still runs, but refuses to save keys (use `.env`) and cannot encrypt. |
| `cmake` and a C++ compiler | only for building the local voice engine (once). Optional. |
| PipeWire or PulseAudio, a microphone | voice typing. Optional. |
| Ollama | local AI. Optional but the default provider. Install from ollama.com or your package manager. |
| `dpkg`, `fakeroot`, `squashfs-tools` | only to build the `.deb` and AppImage yourself. |

The `.deb` built by Forge's maker-deb (`npm run make:deb`) depends on: libgtk-3-0, libnotify4, libnss3, xdg-utils, libatspi2.0-0, libdrm2, libgbm1, libxcb-dri3-0, libsecret-1-0 and a trash helper; recommends an audio library; suggests gnome-keyring.

## From source, per user (no sudo)

```bash
git clone <repository-url> studyflow && cd studyflow   # replace <repository-url> with the address of the repository you are reading this in
./install.sh        # npm ci, unit tests, package, install to ~/.local/lib/studyflow and ~/.local/bin/studyflow, menu entry
studyflow
```

`./install.sh --dev-only` installs dependencies only (use `./run.sh` to start from the checkout). `./install.sh --uninstall` removes the app and launcher and keeps your data.

## Debian package

```bash
npm ci && npm run make:deb      # out/make/deb/x64/studyflow_<version>_amd64.deb
sudo apt install ./out/make/deb/x64/studyflow_0.2.0_amd64.deb
```

Installs to `/usr/lib/studyflow` with a `/usr/bin/studyflow` link (the Forge default). The package is unsigned. `npm run make` also builds the AppImage (needs `squashfs-tools`) and the zip.

## First run and optional setup

1. The app starts empty and opens a short setup. Set your name, term, grade scale, subjects and timetable, or import a setup file. Closing the dialog (Escape or a click outside) only pauses it: it opens again next time, and Home shows "Finish setting up", until you finish or press Skip setup and confirm. A two-minute tour follows; replay it from Help or Home ("Take the tour").
2. Settings > Open AI setup: choose Ollama (local), Gemini or Claude. For Ollama, install it first, then let the assistant download a model.
3. Voice typing: Settings > Voice typing downloads and builds the engine (network access to GitHub and Hugging Face, see [NETWORK_ACTIVITY.md](NETWORK_ACTIVITY.md)).
4. `./doctor.sh` checks Node, data, keyring, Ollama and the voice engine and changes nothing.

## Troubleshooting

- "No system keyring": start gnome-keyring or put keys in `~/.config/studyflow/.env` (see `.env.example`, `chmod 600`). The app passes `--password-store=gnome-libsecret` unless `SF_PASSWORD_STORE` is set.
- Large course folders may need a higher `fs.inotify.max_user_watches`.
- Logs: `~/.local/state/studyflow/logs/main.log` (`SF_LOG_STDERR=1` also prints them).

## Updating and removing

No automatic update. Install the newer package or run `./install.sh` again; data is upgraded in place with a snapshot taken first. To remove user data see [DATA_PROCESSING.md](DATA_PROCESSING.md).
