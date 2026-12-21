# Network activity

Every place the code can open a network connection, from a search of `src/main` and `src/renderer` (`fetch(`, URLs,
`http`/`https`, `net`, `WebSocket`, `XMLHttpRequest`, `sendBeacon`, `shell.openExternal`, `spawn`/`execFile`) and of the
page's Content Security Policy. Nothing here is a runtime capture: it is a reading of the source. No packet capture has
been done. Each claim is listed with its evidence in [PRIVACY_REVIEW.md](PRIVACY_REVIEW.md).

There is no telemetry, analytics, crash reporter or auto-updater in the app (searched for `autoUpdater`, `crashReporter`,
`telemetry`, `analytics`, `sendBeacon`, `WebSocket`, `XMLHttpRequest`: no matches in `src/`). The window has a few `fetch` calls, used only in a plain-browser
mode (not the desktop app) to reach the local Ollama address, and limited by the page's Content Security Policy. The only third-party npm
packages that run in the app are `@anthropic-ai/sdk` (used only for Claude), `jszip`, `mammoth`, `pdfjs-dist` and `xlsx`
(file reading, no network use by StudyFlow). Installing the project from source (`npm ci`) uses the network, which is
not part of the running app.

## Endpoints

| # | Destination | Code | Trigger | What is sent | Default |
|---|---|---|---|---|---|
| 1 | Local Ollama, `http://127.0.0.1:11434` or the address in Settings. Only `localhost`, `127.0.0.1` and `::1` are accepted | `llm/ollama.cjs`, `llm/router.cjs`, `ollama-service.cjs` | AI features, status checks, model list, warm-up, embeddings, speed probes | Prompts (journal text and context) and model names, to your own machine | Used when Ollama is the chosen provider |
| 2 | `https://registry.ollama.ai` (indirectly) | `ai:pull` asks your local Ollama to pull a model | You press the model download in the AI setup | The model name, sent by Ollama, not by StudyFlow | Only on request |
| 3 | `https://api.anthropic.com` (or `SF_LLM_BASE`, or `ANTHROPIC_BASE_URL` from the environment) | `llm/claude.cjs` via `@anthropic-ai/sdk` | A Claude request, only if you chose Claude, saved a key and consented | The prompt and your API key, plus the SDK's usual client headers (SDK version, OS, runtime) | Off |
| 4 | `https://generativelanguage.googleapis.com` (or `SF_GEMINI_BASE`) | `llm/gemini.cjs` | A Gemini request, **or the Gemini backup running beside a slow or failing local answer** | The prompt; the key in the `x-goog-api-key` header | Off until key and consent. The backup switch ("Use Gemini as backup") is off for new profiles; it is on only for a profile saved before that switch existed, until you untick it |
| 5 | `https://api.openai.com/v1/audio/transcriptions` (or `SF_OPENAI_BASE`) | `stt-openai.cjs` | Voice typing with the OpenAI engine, Day Journal only | A 16 kHz WAV of the recording, a text hint (subject names, categories, aliases), language codes and your key | Off |
| 6 | `https://github.com/ggml-org/whisper.cpp/archive/refs/tags/v1.9.5.tar.gz` | `voice.cjs` `PINS.source` | You set up local voice typing | Nothing personal. SHA-256 and size are checked | Only on request |
| 7 | `https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c.../ggml-small.bin` and `ggml-large-v3-turbo-q5_0.bin` | `voice.cjs` `PINS` | You set up local voice typing | Nothing personal. Checksum checked. Redirects (for example to a CDN) are followed | Only on request |
| 8 | Any `http://` or `https://` address you paste | `schedule-fetch.cjs` | "Fetch schedule from a link", after you confirm the host shown | One plain GET: no cookies, no credentials, no referrer. Up to 5 redirects followed by hand; every address must be http(s), not a private or local address, and its DNS answers must all be public. 15 MB and 20 s limits. TLS certificates are always verified | Only on request |
| 9 | Your system browser | `main.cjs` `shell.openExternal` on `window.open` of an `http(s)` URL; the Ollama download link in AI setup | You click an external link | The browser opens the link; StudyFlow sends nothing | On click |

Local programs the app starts, which are not network connections by StudyFlow: `nvidia-smi` (free GPU memory, also used by the model chooser and voice), `rocm-smi` and `lspci` (hardware check, Linux; `powershell.exe` on Windows, untested),
`systemctl --user` and `ollama serve` (starting your local AI), `whisper-cli` (local transcription), and `tar`,
`cmake` and a compiler while building the speech engine. A `whisper-cli` you choose yourself is run as is.

The **hardware check** (AI setup and Settings, `hardware.cjs`) reads `/proc/meminfo`, `/sys/class/drm` and the free disk space, runs the tools above, and makes three GET requests to the local Ollama address only (`/api/version`, `/api/tags`, `/api/ps`; an address that is not loopback is replaced by `127.0.0.1:11434`). It installs and downloads nothing, and its result is only shown in the window.

Starting the app makes no network request. Earlier builds started Chromium with `--lang=en-GB`, which made its spell checker download a dictionary from a Google host (`gvt1.com`) on the first launch. That is gone: the app uses `en-US`, the spell checker is turned off and its dictionary address points nowhere. A net log of a fresh profile shows no request, and the end-to-end test fails if the first run contacts any host except loopback. The window opens first and the data key is loaded from the keyring in the background (8-second limit, see [ENCRYPTION.md](ENCRYPTION.md)); that is a local call to the system keyring, not a network one.

## Content Security Policy of the window

`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'
http://localhost:11434 http://127.0.0.1:11434; object-src 'none'; base-uri 'none'`. The window itself can contact only the local
Ollama port; every cloud call goes through the main process. No external fonts or scripts are loaded. Navigation to any
page other than the app's own file is blocked, and new windows are refused.

## What happens before a cloud request is sent

- **Consent is checked in the main process.** Calls 3, 4 and 5 are refused unless the saved setting
  `remoteEnabled` is exactly `true` (`consent.cjs`). The check runs before the key is read and before any request is
  made. The main process learns the value whenever the data file is loaded or saved, so a window that skips its own
  check still cannot send data.
- The page also checks it (`llmConfigured`, `fallbackReady`, `cloudSttReady`).
- Cloud voice has a second switch (`sttConsent`, confirmed by a dialog in the page). The main process checks both:
  `remoteEnabled === true` and `sttConsent === true` (`consent.requireSpeech()`). Without either, the request is refused
  before the key is read, with a message naming the missing setting, and the page falls back to the local engine.
- Reflect text and the private safety question go only to the local model, in the page (`askLocalOnly`), so they never
  reach endpoints 3, 4 or 5.

## Things to know

- **Slow local answers can reach Gemini.** If Gemini is saved as a backup, the "Use Gemini as backup" switch is on (off for new profiles) and consent is on, a request that Ollama has
  not answered after the wait (default 45 s) or that fails is also sent to Gemini. Background analysis of newly found
  course documents is not exempt. See [PRIVACY.md](PRIVACY.md).
- **Schedule fetch and DNS.** The name is resolved once per request, every answer must be public, and the connection
  is then made to that same address (not to a second lookup), so DNS rebinding cannot swap in a private address between
  the check and the connection. Each redirect hop is resolved, checked and pinned again. System proxies, if any, are not specially handled. The fetched content is only parsed
  (no scripts run), and no content is sent back to the website.
- Tests and the end-to-end suite point endpoints 3, 4 and 5 at local mocks through the `SF_*_BASE` variables. These
  variables, and `ANTHROPIC_BASE_URL`, would also redirect real traffic if set in your environment or `.env`.
- Ollama itself is a separate program. When StudyFlow starts it, it is told to listen on the local address only; an
  Ollama you or a system service started is configured by you. What Ollama contacts on its own (model downloads, and any hosted/cloud model name you choose) is not controlled by StudyFlow.
- To verify on your machine, run the app with a firewall rule, `strace -f -e trace=connect`, or `ss -tp` while you use
  it. This has not been done by the document's writer.
