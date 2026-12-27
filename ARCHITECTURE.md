# Architecture

StudyFlow is an Electron 45 app. The **main process** (Node) owns everything that touches the system: files, the keyring, the network, Ollama and the speech engine. The **renderer** (the UI) is a sandboxed page with no Node access; it reaches the main process only through the `window.studyflow` bridge defined in the preload script.

```
src/
  main/
    main.cjs        startup/shutdown, window, tray, IPC routing and input validation
    preload.cjs     the window.studyflow bridge (the only API the page has)
    paths.cjs       XDG locations (data, state/logs, config, autostart, voice, materials)
    env.cjs         optional .env files (never override the real environment)
    log.cjs         JSON-lines log with key redaction and rotation
    store.cjs       studyflow-data.json: atomic writes, .bak, daily snapshots (7), format versions and migrations, a write
                    lock after any failed read, recovery (snapshot / backup / start empty), repair on load, encryption
    fileaccess.cjs  which files the page may read/open: realpath inside the chosen materials folder, document types
    datakey.cjs     the data-file key: random, kept encrypted by the keyring (safeStorage), AES-256-GCM
    secrets.cjs     API keys: Electron safeStorage (Secret Service) or SF_*_API_KEY env vars
    materials.cjs   folder scan, text extraction (pdf, docx, pptx, xlsx, txt/md/csv), inotify watch
    autostart.cjs   ~/.config/autostart/studyflow.desktop
    schedule-fetch.cjs  fetching/reading a class schedule from a URL or chosen file (http(s) only, TLS verified, size/time limits)
    ollama-service.cjs  optional start/stop of a local Ollama (systemd user unit or `ollama serve`), only stops one it started
    stt-openai.cjs  opt-in OpenAI speech-to-text client
    voice.cjs       whisper.cpp engine discovery/build, model download, transcription
    llm/
      ollama.cjs    local inference over Ollama's HTTP API (loopback only), status, cancel
      claude.cjs    Claude via @anthropic-ai/sdk (structured output, refusal fallback)
      gemini.cjs    Gemini generateContent over HTTPS (key in header, retries)
      router.cjs    adaptive choice among installed Ollama models (registry, effort per task kind, JSON validation, fallback); nvidia-smi and RAM fit checks
  renderer/
    index.html, styles.css   layout and theme
    core.js         pure logic, unit-tested: schedule and repeats, Day Journal (schema, prompt, parseJournal, word
                    readers), deadlines (kinds, matching saved tasks, staged reminders), spoken time answers,
                    compact-confirmation rule, goals, grade scales and gap, spaced review, .ics export and import,
                    bar status, weekly-review input, validateState, setup files, plan edits (one day / from a day /
                    all), input checks, CSV quoting, plain error messages
    wellbeing.js    pure logic, unit-tested (window.SFWellbeing): daily check-in, the reflection prompt, schema and
                    answer checks, language and translation, crisis-language check, past days, patterns
    app.js          state, pages, timer, review flow, AI routing, voice capture, briefs, drag and drop, Reflect
    cats.js, cats.css        two decorative cats
    calendar.js, schedule.js, schedule-page.js, vacation.js, vacation-page.js, lifecycle.js, objectives.js,
    objectives-page.js, priority.js, priorities-page.js, taskops.js, tasks-page.js, context.js, pages.js
                    semesters and academic calendar, schedule import, vacation mode, objectives and tasks,
                    priorities, AI context builder (pure logic is unit-tested)
test/
  unit/             node:test suites for every main-process module and core.js (no Electron needed)
  e2e/smoke.mjs     launches the real app in a throwaway HOME and drives it over CDP
  fixtures/         .ics files for the calendar import tests (kept byte-exact, CRLF)
  live/ollama.mjs   checks the real local Ollama and model
  live/voice-journal.mjs  speak → review → schedule through the real UI with the real model
scripts/            check-licenses.cjs, third-party-notices.cjs
.github/workflows/  ci.yml (Linux: npm ci, unit tests, npm audit, licence check)
vendor/             xlsx 0.20.3 tarball (not on the npm registry)
```

## Data flow

1. **Startup** (`main.cjs`): set the app name (profile folder and Wayland app id), load `.env`, open the log, pick the keyring backend, take the single-instance lock, copy a legacy data file if one exists, register IPC, create the window and tray.
2. **State**: the renderer keeps the whole app state in memory and saves it through `store:save` (debounced) and `store:save-sync` on unload. `store.cjs` writes `studyflow-data.json.tmp`, fsyncs it, copies the previous file to `.bak` and renames. If the file is ever unreadable, it is kept as `.corrupt-<time>` and the backup is restored. If that fails too, or the file is from a newer/unknown format or encrypted without its key, `store:load` returns `{status:'blocked'}`, every write is refused, and the page shows a recovery screen; only an explicit choice (snapshot, backup file, start empty) lifts the lock, and replaced files are renamed, never deleted. Loaded data is checked with `core.validateState` (broken records are dropped, the original kept as `.before-repair-<time>`), and the main process validates every save the same way.
   The state holds these collections: `subjects`, `sessions`, `tasks`, `plans`, `assessments`, `goals`, `documents`, `meetings`, `journals`, `aiQueue`, `scheduleChanges`, `pendingQuestions`, `weeklyReviews`, `audit`, `wellbeing` (one check-in per day: `date`, mood, stress, energy 1-5, sleep, feelings, note) and `reflections` (one conversation per day: `id`, `date`, messages, summary, themes, feelings, a crisis flag). A task has `title`, `subjectId`, `due` and `done`, and since the deadlines feature also `kind` (exam, quiz, project, presentation, assignment, lab, commitment, other), `time`, `priority` (high/normal/low), `details`, `cancelled` and `alerts` (the reminder stages already sent). All collections are validated on load and restore, and are part of Undo, backups and encryption.
3. **AI**: the renderer decides which provider to use (`callLLM` in `app.js`) and asks the main process: `ai:chat` (Ollama), `llm:claude`, `llm:gemini`. Keys are read in the main process only. With Ollama selected and a Gemini key plus consent, a slow or failed local answer races a Gemini request; the first good answer wins and the local one is cancelled.
4. **Voice**: the renderer records with MediaRecorder, resamples to 16 kHz mono in an OfflineAudioContext and sends Float32 samples over IPC. `voice.cjs` writes a temporary WAV (0600), runs `whisper-cli`, deletes the WAV and returns cleaned text. The text goes into the Day Journal draft and, by default, straight to processing and the review dialog, from any tab.
5. **Journal → calendar**: the AI returns JSON that matches `core.journalSchema()` (its category list comes from Settings); `parseJournal` applies the safety nets and builds the summary from the fields; `reviewReasons` decides between the full review and the short "Added: … · Undo" note; `commitJournal` creates sessions, tasks, plans, cancellations and spaced reviews, records exactly what it changed (so removing the entry undoes it), and keeps plans without a time as pending questions. Deadlines go through the same pipeline: `eventsFromWords` (with `timeIn` for the clock time) reads "I have a quiz on Thursday at 10" when the model misses it, and `resolveTasks`/`matchOpenTask` match a task to a saved open one (by the model's `[t1]` id, by title, or by kind and subject), so only what changed is applied and a repeat adds nothing; the prompt lists open tasks with those ids and the last four days' summaries. `onlyIntended` keeps "I will … later" from becoming an activity already done. The notification check (`sendDeadlineAlerts` in `app.js`) asks `reminderStage` which reminder is due (3 days before, the day before, on the day) and `reminderText` words the notification; each stage is recorded in `task.alerts` and sent once. A short reply such as "at 5" is matched by `parseTimeAnswer` and answers the oldest pending question without the AI.
6. **Outside the window**: after each save the page sends `core.buildIcs()` to `calendar:write` and `core.barStatus()` to `status:write` (also every 30 s); the main process writes them atomically (0600). `--speak` on the command line, or a click on the evening check-in notification, sends `app:speak` to the page, which starts the microphone.
7. **Reflect** (`wellbeing.js` + `app.js`): a reflection is sent with the last week's check-ins, earlier reflection summaries, coming deadlines and today's log. It goes only to the local model through `askLocalOnly` in `app.js` (`window.studyflow.askLocalAI`, the `ai:chat` IPC, to a loopback Ollama address), never through `callLLM`, so neither Claude, Gemini nor the Gemini backup ever sees it; with no local model the words are saved without a reply. `crisisCheck` runs in code before any AI, on reflections, journal updates and check-in notes, and opens the support panel (help lines, Settings > support contact). A reply in the wrong language is translated once by the same local model. Deadlines mentioned in a reflection are offered as "Add to my tasks" through the journal's resolve path. Check-ins and feelings from the journal or a reflection are merged into the day's check-in with `mergeCheckin`; Patterns use only the person's own check-ins.
8. **Encryption at rest** (opt-in): `store:can-encrypt` makes sure a data key exists in the keyring; when `settings.encryptAtRest` is set, `store.write` seals the file (and the existing `.bak` and snapshots) and `store.read` opens it. If the keyring cannot open an encrypted file, reading fails clearly and writing is refused, so an empty start can never overwrite the real data.

## Providers

| | Ollama | Claude | Gemini |
|---|---|---|---|
| Where | local, `http://127.0.0.1:11434` (loopback enforced) | Anthropic API | Google generativelanguage API |
| Default model | `qwen2.5:7b` | `claude-opus-5-5` | `gemini-3.8-flash` |
| Structured output | `format: <schema>` | `output_config.format` json_schema | `responseJsonSchema` (falls back to prompt-only schema) |
| Determinism | temperature 0, seed 7 | effort `low` | temperature 0 |
| Timeouts / retries | 300 s, cancellable | 120 s, SDK retries ×2 | 120 s, 3 tries on 429/5xx/network |
| Key | none | keyring or `SF_ANTHROPIC_API_KEY` | keyring or `SF_GEMINI_API_KEY` |
| Status | `ai:status` (version, models, chosen model installed) | | |

Claude requests use the server-side refusal fallback (`betas: ["server-side-fallback-2026-07-01"]`, `fallbacks: "default"`); if the API rejects that or the schema, the request is retried without it.

## How the app uses the AI (design rules)

These rules came from the first weeks of real use on one developer laptop (a 6 GB NVIDIA GPU, `qwen2.5:7b` local) and from runs of the real model on recorded sentences. The logs of those runs are not in this repository, so the figures quoted below could not be re-checked here. Each rule names the failure that produced it.

1. **The model reads meaning; the code does arithmetic.** The model decides what the words mean: which event a sentence is about, whether it is done or planned, which day the person names (it copies those words into `when`), which subject or project it belongs to, how the person feels. Turning "this Friday" into a date is done by `core.dateInWords`. *Why:* the local model wrote `when: "this Friday"` together with tomorrow's date, even with a day table in the prompt, and a holiday cancelled the wrong day's classes. The model's own date field is not used.
2. **No pickers where words work.** There is no day picker in the journal: you always speak today, and each item lands on the day its words name, else the day named in its sentence, else today. *Why:* a picked day anchored everything to one day and contradicted what the person said.
3. **Context goes in, every time.** Each journal request carries: a calendar of the past week and the next two, the classes around today, yesterday's and today's records with ids (for corrections), open deadlines with ids (for updates), the last four days' summaries, the "About the person" facts, active goals, and how the person said they feel right now (for 12 hours). Reflect carries the person's facts, the last week of check-ins, earlier reflection summaries, coming deadlines and the conversation so far.
4. **Nothing is saved without the person.** New tasks ("Track this for follow-up?"), facts about the person, new projects, subjects and goals are Yes/No questions with nothing preselected; holidays, cancellations, ambiguous days ("next Wednesday" said on a Tuesday), unknown subjects and moved deadlines always open the review. Spoken updates always show "What I heard" and can be corrected by voice.
5. **Safety does not depend on one layer.** Danger said directly or indirectly is caught by keywords (English and Spanish, before any AI), by the model's `concern` reading, and on a low day by a dedicated yes/no safety question to the local model (one question is far more reliable for a 7B model than one field among twenty: it caught "everyone would be fine without me" and "quisiera dormirme y no despertar", 6/6, while the field alone missed both).
6. **Reflections never leave the computer.** Reflect and the safety question go only to the local model (`askLocalOnly`), whatever provider the journal uses; Reflect voice is always transcribed locally.
7. **The model's reading never overwrites the person's own entry.** Feelings read from the journal fill the day's check-in only where the person did not enter a value; "Right now I feel" is the person's own word.
8. **Small deterministic nets stay where the model is weak**, and each has a test with the model's real answer: intentions logged as done (SF-040), a done task's date moved by "hoy", a typo in a subject name ("Netorks"), "my club" / "el club" / "CCC" linking to the right project, the hackathon never landing on the club.
9. **Measure on the real model before and after.** Every change to the prompt or schema is checked on the real model (accuracy set 57-58/61, deadlines 6/6, holidays, feelings, About you 5/5, CCC 4/4) because the mocks cannot show what the model does.

Cost: the richer context made a journal update slower (median about 27 s, was 13.6 s at the start; a long About-you text about 45 s). The original measurements are not included; part of the model ran on the CPU on that machine, and flash attention plus an 8-bit KV cache gave 15-20 % there.

### Voice

Local Whisper is the default and never sends audio anywhere: "Standard" (small) or "Accurate" (large-v3-turbo, built with Vulkan for the GPU when the system packages are present, about 1 s per 30 s of speech). The language is automatic (an English default made Spanish come out as English). Before each recording the free GPU memory is checked: when the journal model leaves too little (under 600 MB) the recording goes straight to the processor and RAM; any GPU failure re-runs it there, so a recording is never lost. OpenAI `gpt-transcribe` is an opt-in cloud engine for the Day Journal only, with consent and the person's own key.

## Security

- `contextIsolation`, `sandbox`, no `nodeIntegration`; a strict Content Security Policy; navigation is allowed only to the app's own index.html and new windows are blocked (https links open in the browser).
- IPC handlers validate input: file reads, extraction and open must resolve (realpath) inside the materials folder the person chose in the native dialog (`fileaccess.cjs`), and open is limited to document/image types; prompts are size-limited; Ollama only accepts loopback URLs; saves must pass `validateState` and stay under 200 MB.
- Electron fuses (packaged app): RunAsNode, NODE_OPTIONS and --inspect off; cookie encryption, asar integrity validation and OnlyLoadAppFromAsar on.
- Only `file://` pages get microphone access, and only audio.
- Files the app creates are private: data and key files 0600, their folders 0700.
- Keys: never in the renderer, never in logs (the logger redacts anything that looks like an Anthropic or Google key). With no keyring (`basic_text` backend) the app refuses to store keys and points to the `.env` option.

## Distribution

- `npm run make:deb` packages the app and builds the package with Electron Forge's maker-deb at `out/make/deb/x64/studyflow_<version>_amd64.deb` (installs to /usr/lib/studyflow, /usr/bin launcher, menu entry, icon; needs `dpkg` and `fakeroot`). This is the only supported .deb path. `./install.sh` installs per user without sudo. No auto-update: install the newer package; data is upgraded in place.
- Licence: MIT (the LICENSE file). Third-party licences: THIRD_PARTY_NOTICES.txt (generated by `npm run notices`), also shown in Settings > About. CI (.github/workflows/ci.yml) runs unit tests, `npm audit` and the licence check.
- Supported platforms: Linux x64 (tested on Debian 13) and Windows x64 (from 0.2.0; tested in CI on Windows Server 2022 and on Windows 11, see [INSTALLATION_WINDOWS.md](INSTALLATION_WINDOWS.md)). `forge.config.js` builds the `.deb`, AppImage and zip on Linux, and a per-user Squirrel installer and zip on Windows (`src/main/squirrel.cjs` handles its install and uninstall events). macOS is not supported.

## Linux integration

- **Paths**: XDG base directories (`paths.cjs`).
- **Keyring**: Chromium may not recognise the desktop (for example niri), so the app passes `--password-store=gnome-libsecret` (override with `SF_PASSWORD_STORE`).
- **Tray**: StatusNotifierItem; click opens the window. If no tray host exists the app runs without one.
- **Autostart**: XDG autostart entry, written only when the app is installed (the .deb, or `./install.sh`) and only after you answer the one-time question.
- **Global talk key**: bind a key in your desktop to `studyflow --speak`; the single-instance handler forwards it to the running window.
- **Bar**: `bar.json` (glyph, text, tooltip rows) is written for a status-bar widget that can read a JSON file; it was written for a Noctalia widget; other bars need their own glue.
- **Notifications**: freedesktop notifications.
- **Idle time**: `powerMonitor.getSystemIdleTime()` (Wayland `ext-idle-notify`).
- **Folder watch**: recursive `fs.watch` (inotify); hidden files are ignored. Large trees may need a higher `fs.inotify.max_user_watches`.
- **Speech engine**: whisper.cpp has no official Linux binaries, so the app builds `whisper-cli` from a pinned, checksum-verified source release with cmake (CPU, static), or uses `SF_WHISPER_CLI` / a `whisper-cli` on PATH.

## Testing

- `npm test` (`node --test "test/unit/*.test.cjs"`): unit tests (the count was not re-verified for this document) over every main-process module and the pure logic in `core.js` and `wellbeing.js` (store safety, validation, setup files, grade scales, plan edits, .ics import/export, input checks, file access, deadlines and reminders, check-ins, crisis words, patterns), with mock HTTP servers for Ollama, Gemini and Claude (real SDK), a fake safeStorage, generated documents and a fake `whisper-cli`.
- `./test.sh e2e`: an end-to-end smoke suite (the number of checks was not re-verified). Starts the real app (headless by default) in a temporary HOME and checks startup, a neutral first run, the blocking screens for newer/damaged data and recovery from a snapshot, repair on load, file-access limits, navigation blocking, every page, every dialog and cross-link, IPC, the three providers against mocks, voice with a fake engine, autostart, single instance, restart persistence, damaged-file recovery, logging, the live Home schedule, Your Week, one-tap timer, the bar and calendar files, the Help page, `--speak` and the cats' roaming.
- `./test.sh live`: real inference against your local Ollama, then the full speak → review → schedule flow through the real UI (past activities, an "I have to…" task with its weekday resolved, a clear plan that gets the short confirmation, a plan without a time that the review asks about, and the spoken answer that resolves it).
