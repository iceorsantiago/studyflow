# Privacy review

A claim-by-claim check of [PRIVACY.md](PRIVACY.md), [DATA_PROCESSING.md](DATA_PROCESSING.md),
[NETWORK_ACTIVITY.md](NETWORK_ACTIVITY.md), [SECURITY.md](SECURITY.md) and [ENCRYPTION.md](ENCRYPTION.md) against the code.

- First reviewed on 2026-12-18; statements below were re-read against the code at the latest commit (privacy defaults,
  delete-all button, logger masking). Line numbers come from the first pass and will have drifted. Paths are relative to `src/`.
- Method: reading the code and searching it (`fetch(`, `http`, `net.request`, `WebSocket`, `XMLHttpRequest`, `sendBeacon`,
  `spawn`, `execFile`, `shell.openExternal`, `autoUpdater`, `crashReporter`, `telemetry`, `analytics`), reading
  `package.json` and the Anthropic SDK source for headers and environment variables. Unit tests for consent, schedule fetch,
  store and cloud clients were run and passed (49 tests). **Not done:** running the app, the end-to-end suite, a network
  capture, a review of Ollama, Electron or the SDK beyond what is stated.
- Verdicts: **verified** (the code does what the claim says); **fixed** (the earlier text was wrong, incomplete or
  overclaiming and was corrected; or the code was changed by the parallel work and the text now matches); **unverifiable**
  (cannot be settled by reading this code).
- Three code changes were made by other work while this review ran, and each was re-read at the end: main-process consent
  (`consent.cjs`), refusal of plain saves when encryption has no key, and DNS checks in schedule fetch.

## A. Network and third parties

| # | Claim | Verdict | Evidence |
|---|---|---|---|
| A1 | No telemetry, analytics, crash reporter or auto-updater | verified | No matches for `autoUpdater`, `crashReporter`, `telemetry`, `analytics`, `sendBeacon`, `WebSocket`, `XMLHttpRequest` in `main/` or `renderer/`. Network calls in `main/`: `llm/ollama.cjs`, `ollama-service.cjs:29`, `llm/gemini.cjs:45`, `llm/claude.cjs` (SDK), `stt-openai.cjs:24`, `voice.cjs:132` (download), `schedule-fetch.cjs:183`. No dependency in `package.json` is a telemetry library |
| A2 | The window can only reach local Ollama | verified | CSP `renderer/index.html:7` `connect-src 'self' http://localhost:11434 http://127.0.0.1:11434`. Renderer `fetch` at `renderer/app.js:1061,1302` is only the non-desktop path and is guarded by `isLoopbackEndpoint` |
| A3 | Ollama endpoint accepts loopback hosts only | verified | `main/llm/ollama.cjs:3,12-16` (`LOOPBACK`, `baseUrl`); also `main/main.cjs:60` (managed start) and `app:env-defaults` regex `main/main.cjs:206` |
| A4 | Claude: `api.anthropic.com`, key and prompt only | fixed | Base URL `llm/claude.cjs:15` (`SF_LLM_BASE`, else the SDK default). Added: SDK sends client headers (OS, arch, runtime: `node_modules/@anthropic-ai/sdk/internal/detect-platform.js`) and honours `ANTHROPIC_BASE_URL`, `ANTHROPIC_CUSTOM_HEADERS` (`client.js`). Not tested whether SDK profile files change the base URL when a key is passed |
| A5 | Gemini: Google endpoint, key in header | verified | `llm/gemini.cjs:22` (base), `:32` header `x-goog-api-key`, URL has no key |
| A6 | OpenAI voice payload is "audio and key" | fixed | Also sends a prompt hint, keywords and language codes: `stt-openai.cjs:29-31`; hint built from subject names/aliases/categories at `renderer/app.js:1484,1511` |
| A7 | Voice downloads are pinned and checksum-checked | verified | `voice.cjs:13-17` (URL, sha256, bytes), `:145` mismatch discards the file. Redirects are followed (`redirect: 'follow'`), so a CDN host also sees the request |
| A8 | Schedule fetch: GET only, no cookies, redirects by hand (max 5), private addresses refused, TLS verified, 15 MB / 20 s | verified | `schedule-fetch.cjs:10-14,183` (`credentials: 'omit'`, `redirect: 'manual'`, `referrerPolicy: 'no-referrer'`), `:177` loop |
| A9 | Schedule fetch refuses names that resolve to private addresses | fixed | Was a stated gap; now implemented: `schedule-fetch.cjs:22-50` (`isPrivateIp`, `resolvesPrivate`), `:181` check on every hop. Follow-up done: the connection is pinned to the checked address (`pinnedFetch`), re-checked and re-pinned on every redirect hop; rebinding window closed (tests in `schedule-fetch.test.cjs`) |
| A10 | `shell.openExternal` only for http(s) links the user clicks | verified | `main.cjs:123`; navigation blocked at `:125`; the only external link in the page is `renderer/app.js:2123` |
| A11 | Local processes run: `nvidia-smi`, `systemctl --user`, `ollama serve`, `whisper-cli`, `tar`, `cmake`/compiler | verified | `voice.cjs:202,221`, `llm/router.cjs:98`, `ollama-service.cjs:48,66`, `voice.cjs` build step |
| A12 | Ollama is started with a local-only host | fixed (narrowed) | `ollama-service.cjs:66` sets `OLLAMA_HOST` only when StudyFlow starts the process itself. A systemd unit or an Ollama you started is configured by you. What Ollama itself contacts: unverifiable |

## B. Cloud AI: consent and what is sent

| # | Claim | Verdict | Evidence |
|---|---|---|---|
| B1 | Cloud AI, cloud voice, the Gemini backup and process-on-stop are off by default | verified for new profiles | `renderer/app.js:19` (`remoteEnabled: false`, `geminiFallback: false`, `voiceAutoProcess: false`, `llmProvider: 'ollama'`). A profile saved earlier keeps its stored values (`app.js:78-93` upgrade path), so an older profile may have them on; no `sttProvider` default means local (`:651` shows local selected unless `'openai'`) |
| B2 | Consent is enforced in the main process | fixed (was "not checked"; now verified) | `main/consent.cjs:9` (`remoteEnabled === true`), `llm/claude.cjs:12`, `llm/gemini.cjs:19`, `stt-openai.cjs:18` call `consent.require()` before reading the key; `main.cjs:182,197` update it on load and save; test `test/unit/consent.test.cjs` passed. Limit: the value is whatever was last loaded or saved, so a request in the moments after switching it on can be refused |
| B3 | OpenAI voice needs its own consent | verified (mismatch closed in the follow-up) | The page needs `sttConsent` (`renderer/app.js:1482,1004`); the main process now requires `remoteEnabled === true` and `sttConsent === true` (`consent.requireSpeech()`, used by `stt-openai.cjs`), with a message naming the missing setting |
| B4 | Only text you submit is sent, "only when you press Process" | fixed (defaults changed since) | Was not strictly true: (a) `voiceAutoProcess` processed a voice entry at once, and (b) the Gemini backup sent a copy of a slow or failed local request; both are now off for new profiles and the consent text says when each applies. Still true: (c) background analysis of new course documents may use the backup (`app.js:835` `noFallback:auto&&item.type!=='course-document'`). Automatic queue items are skipped when the provider is itself a cloud AI (`app.js:819`) |
| B5 | Reflect and the safety question stay local | verified | `renderer/app.js:2525` (`askLocalOnly` calls only `askLocalAI`); uses at `:1637,2632-2637`. Reflect text is not part of `journalPrompt` (`core.js:466`): the "earlier today" lines come from `journals`, not reflections |
| B6 | Fields in the journal prompt | fixed | Previous docs said "journal, subject names and schedule". Enumerated from `core.js:466-497`: about-me facts (30), goals (15), "feeling now" label, classes (10 days), open tasks (25), logged sessions, plans, recent summaries and mood (6 / 4 days), earlier entries today (3 x 500 chars). Includes a well-being-like field (`feelingNow`) |
| B7 | Fields in the weekly review prompt | fixed | `core.js:1149-1185` |
| B8 | Course document text can reach a cloud AI | fixed (was missing) | `app.js:877` stores up to 32,000 characters per document; `:835` sends it through `callLLM`; see B4(c) |
| B9 | `renderer/context.js` is not sent anywhere | verified | No use of `buildContext` / `SFContext` outside `context.js` |
| B10 | Cloud error text and keys are not logged | verified for keys; partly for text | Logs hold model, status, timings, token counts (`llm/claude.cjs:42`, `llm/gemini.cjs:99`). Error objects are logged by message (`claude.cjs:30`); provider error messages could include echoed fragments, not observed. `log.cjs` now masks `sk-ant-`, `sk-`, `AIza`, `AQ.` keys, Bearer tokens and credential URL parameters in the message and every field (unit-tested). Messages could still echo other secrets |
| B11 | In-app line "Voice is transcribed on this computer" | fixed in code | The line is now conditional on whether cloud voice is active (`renderer/app.js:680`) |

## C. Storage, files and permissions

| # | Claim | Verdict | Evidence |
|---|---|---|---|
| C1 | Data file written atomically, mode 0600, `.bak`, 7 snapshots | verified | `store.cjs:152` (`openSync(temp,'w',0o600)`), `:155` `.bak`, `:10,124-133` snapshots |
| C2 | Labelled safety copies (10 per label) | fixed (was missing) | `store.cjs:229` |
| C3 | Cap of 200 MB | verified | `store.cjs:12` and the check in `write` |
| C4 | Key files 0600, folders 0700 | verified | `secrets.cjs:71`, `datakey.cjs:34`, `main.cjs:164-170` (`writePrivate`), `log.cjs` (0600/0700). Not verified: folders that already existed with other modes are not changed |
| C5 | `ui.json` | fixed (was missing); mode now 0600 in the follow-up | `main.cjs` `writeUi` uses `private-files.cjs` `writePrivate`; earlier it was written with default permissions; holds zoom, materials folder, whisper path, manage-Ollama |
| C6 | `calendar.ics` and `bar.json` plain, 0600 | verified | `main.cjs:164-170`, `app:paths`; scheduling `renderer/app.js:162` |
| C7 | Logs hold no prompts or journal text | verified in the code read | All `log.*` calls in `main/` list only metadata (grep of `log?.` / `log.` calls). `uncaught exception` logs include a stack, which can name files |
| C8 | Temporary voice file: mode 0600, deleted | verified | `voice.cjs:211-212` (written with mode 0600 in the temp folder), `:242` unlinked in `finally`; stale ones cleaned `:198` |
| C9 | Voice `--prompt` (subject names) is visible in the process list during transcription | fixed (was missing, minor) | `voice.cjs:216` passes the hint as a command-line argument to `whisper-cli` |
| C10 | Course folder is read only | verified | `materials.cjs` reads and watches; no write calls; `fileaccess.cjs:12,36` confines paths with realpath |
| C11 | Backups and exports are unencrypted and saved where you choose | verified | `renderer/app.js:892-893` (Blob download); no `will-download` handler in `main/` so Electron's default save dialog applies |
| C12 | In desktop mode records are not written to browser storage | verified | `renderer/app.js:143` uses `localStorage` only when `window.studyflow.desktop` is false |
| C13 | Deleting a record leaves older copies | fixed (was missing) | `.bak`, snapshots, `.corrupt-*`, `.before-repair-*`, `.set-aside-*` created at `store.cjs:90,105,194,222` |
| C14 | There is no "delete everything" function | fixed in code | Settings > "Delete all my data" (typed `DELETE EVERYTHING`) calls `deleteAllData` in `erase.cjs`; it empties the data and state folders only (not `~/.config/studyflow`, the autostart file, exports or the materials folder). `voice:remove` exists in `voice.cjs` and `preload.cjs`, but no page button calls it |
| C15 | Autostart file created only on request | verified | `main.cjs:208` `app:startup`, `autostart.cjs:27-31` |
| C16 | `.env` can hold keys in plain text; loaded from `~/.config/studyflow/.env` and `<app>/.env` | verified | `main.cjs:32`, `env.cjs` |

## D. Encryption and keys

| # | Claim | Verdict | Evidence |
|---|---|---|---|
| D1 | Keys sealed by the keyring; refused on `basic_text` | verified | `secrets.cjs:30-32,66-71` |
| D2 | AES-256-GCM, random 32-byte key, random 12-byte IV per write | verified | `datakey.cjs:32-34,44` |
| D3 | `--password-store=gnome-libsecret` default | verified | `main.cjs:43` |
| D4 | `.bak` and snapshots sealed when encryption turns on | verified | `store.cjs:161-171` (`sealCopies`) |
| D5 | `.corrupt-*`, `.before-repair-*`, `.set-aside-*` sealed | fixed (they were not sealed at review time; the follow-up seals them, existing plain ones on the next save) | `sealCopies` touches only `.bak` and `snapshots/`; the others are created at `store.cjs:90,105,194` |
| D6 | With encryption on and no key, the save is refused (not written plain) | fixed (was: saved plain with a warning) | `store.cjs:140-146` throws `encryption-unavailable`; test in `test/unit/store.test.cjs` passed |
| D7 | The page may still downgrade to plain | fixed (was missing) | `renderer/app.js:898-905` `checkEncryption` turns the setting off with a toast and an audit entry; afterwards saves are plain |
| D8 | Locked or missing key leaves the file untouched | verified | `store.cjs:52-53,80,100-118` |
| D9 | Memory, swap, old plain disk blocks | unverifiable | Outside the code's control; stated as a limit |
| D10 | Cryptographic soundness | unverifiable | Standard Node `crypto` AES-GCM used with a fresh IV; not reviewed by a cryptographer |

## E. Hardening claims (SECURITY.md)

| # | Claim | Verdict | Evidence |
|---|---|---|---|
| E1 | `contextIsolation`, `sandbox`, no `nodeIntegration` | verified | `main.cjs:116` |
| E2 | Only own page may be loaded; new windows denied | verified | `main.cjs:123-125` |
| E3 | Microphone only for `file://` pages and audio | verified | `voice.cjs:254-255` |
| E4 | Electron fuses | verified in config | `forge.config.js:28-36`. Whether a given package actually has them flipped was not checked |
| E5 | CI audit and licence check | verified in config | `.github/workflows/security.yml:18-20`, `ci.yml:18`. Results not checked |
| E6 | Whisper downloads pinned by SHA-256 | verified | `voice.cjs:13-17,145` |
| E7 | File access confined to the materials folder, document and image types only | verified | `fileaccess.cjs:10,12-47`; unit tests passed (`files.test.cjs`, `fileaccess.test.cjs` not re-run) |
| E8 | e2e smoke checks pass | unverifiable here | Needs Electron, which was not started |
| E9 | A custom `whisper-cli` path is vetted | fixed (narrowed) | Only the file name must contain "whisper" and be executable (`main.cjs`, `voice:choose-engine`); the program is then run as you |

## F. Legal and policy statements

| # | Claim | Verdict | Evidence |
|---|---|---|---|
| F1 | GDPR and LOPDP are "considerations", no compliance claim | verified | Wording in `PRIVACY.md`, section "Law and rights". No lawyer review was done; none is claimed |
| F2 | Consent screen content matches what is sent | fixed in code | The modal (`renderer/app.js:630`) lists the journal text, facts and goals, the feeling-now label, classes, tasks, sessions and plans, recent summaries and mood, earlier entries today, subject names, notes and extracted course-document text, what is never sent, and the Gemini backup |
| F3 | Consent record | fixed (stated limit) | Only an audit line (`renderer/app.js:1000`) and the setting itself; no per-request log of what was sent |

## Follow-up status

| Item | State |
|---|---|
| Consent modal and About line match what is sent | Done in the renderer |
| Gemini backup and `voiceAutoProcess` off by default | Done for new profiles; older profiles keep their stored values |
| Main process requires the separate speech consent for OpenAI voice | Done (`consent.requireSpeech()`) |
| DNS rebinding in schedule fetch | Done (connection pinned to the checked address, every hop) |
| Seal `.corrupt-*`, `.before-repair-*`, `.set-aside-*` | Done (`store.cjs` `protect` / `sealCopies`); existing plain copies migrate on the next save with encryption on |
| `ui.json` mode 0600, data folder 0700 | Done (`private-files.cjs`) |
| Mask OpenAI-style `sk-` keys in the logger | Done |
| `--prompt` (subject names) visible in the process list during transcription | Not fixable here: `whisper-cli` has no prompt-from-file option as far as the documented options show; documented in PRIVACY.md. Sending no hint would avoid it |
| "Delete all my data" | Done, button in Settings; not a secure wipe |
| "Remove voice" button | Not done; the removal function exists but nothing in the page calls it (delete-all removes the voice folder) |

Still not done: running the app and the e2e suite for this review, a network capture, an external review of Ollama, Electron or the SDK.
