# Privacy

## In short

- StudyFlow keeps your information on your own computer. The code has no StudyFlow account, no StudyFlow server,
  no advertising, no usage tracking, no crash reporter and no automatic update check.
- **By default nothing leaves your computer while you use the app.** The default AI is Ollama, which runs on your
  machine, and the default voice typing runs on your machine.
- Text (or voice) leaves your computer only if you switch on a cloud service yourself: Google Gemini, Anthropic
  Claude, or OpenAI voice typing. You need your own API key and your own consent in Settings. That company then
  receives what it is asked to read, and its own privacy terms apply, not ours.
- Your journal can hold sensitive things (mood, sleep, alcohol, worries). If you use a cloud AI, parts of it are
  sent to that company. If that worries you, stay on local Ollama.
- The data file is **not encrypted by default**. You can turn encryption on in Settings, but it protects only the
  main data file and its copies; some other files stay readable (see "Limits").
- You can delete everything by deleting a few folders (listed below). Settings also has "Delete all my data", which needs the typed text `DELETE EVERYTHING` and empties the contents of the data folder and the state folder (see "How long data is kept"). It is not a secure wipe.
- This describes what the source code does. It has not been audited and nobody has captured the app's network
  traffic. Read "Limits of this statement" at the end.

## Who is responsible for the data

StudyFlow is free open-source software (MIT licence). The project runs no service and receives no data from you, so it
does not hold your data: you do, on your computer. If you add a cloud key, that cloud company becomes a separate
recipient of what you send it. If someone changes the code to send data elsewhere, or you use the app for other
people (a school, a family), responsibility changes and this page would need to change too.

## What is stored, and where

Paths are for Linux. `SF_DATA_DIR` can move the data folder; these are the defaults.

| What | Where | Protection |
|---|---|---|
| Your records: subjects, activities and time log, timetable, tasks, grades, goals, day-journal entries and summaries, reflections, well-being check-ins, "about me" facts, learning notes, text extracted from your course documents (first 32,000 characters of each), settings | `~/.local/share/studyflow/studyflow-data.json`, the previous copy `.bak`, up to 7 daily copies in `snapshots/`, and labelled safety copies made before a restore | Plain JSON unless you turn on encryption |
| API keys you save | `~/.local/share/studyflow/keys/` | Sealed by your system keyring. Keys placed in a `.env` file or an environment variable are plain text |
| Your schedule and tasks as a calendar file | `~/.local/share/studyflow/calendar.ics`, rewritten after every save | Plain text, never encrypted (mode 0600) |
| Running timer and next class | `~/.local/state/studyflow/bar.json` | Plain text, never encrypted (mode 0600) |
| Technical log | `~/.local/state/studyflow/logs/` | Plain text (mode 0600), see below |
| Zoom level, the materials folder you chose, a few switches | `~/.config/studyflow/ui.json` | Plain text, mode 0600 (folders 0700; older files are tightened at start) |
| Browser-engine profile | `~/.config/studyflow/` | Created by Electron; the desktop app does not store your records there |
| Voice engine and speech model, if you set up voice | `~/.local/share/studyflow/voice/` | Not personal data |
| Measured speed of your local AI models (no prompts) | `~/.local/share/studyflow/model-registry.json` | Plain text |
| Start-on-login entry, if you turn it on | `~/.config/autostart/studyflow.desktop` | Plain text |
| Voice recordings | **Not kept.** With the local engine each recording is a temporary file in the system temp folder (mode 0600), deleted right after transcription. While the local engine runs, the words of the hint (subject names and categories) are on its command line (`--prompt`), which other programs of your user account can see in the process list for those seconds; `whisper-cli` has no option to read it from a file or standard input. If the app is closed mid-way a leftover can stay until voice starts again (files older than 10 minutes are then removed) | |

What the **log** contains: times, model names, durations, token counts, status codes, error messages, and file or
folder names in errors. In the code that was checked it does not contain journal text, prompts or keys. It does show
*when* you used a cloud AI. The logger masks strings that look like Anthropic or Google keys (it has no rule for
OpenAI keys; the code does not log keys at all).

Support options (Help > Support) are static text on this computer; the findahelpline.com address in them is shown, not opened, unless you click it.

Your materials folder is only read, never changed. None is stored until you choose one (older profiles keep the folder they had), so the data file holds no home path by default. The app extracts text from
PDF, Word, PowerPoint, Excel, text and CSV files in memory and keeps up to 32,000 characters per document in the data file.

## What can leave your computer

### Nothing, in the default setup

With Ollama as the AI and the local voice engine, the app talks only to your own computer (`localhost`). The hardware check in AI setup and Settings reads your CPU, memory, GPU and free disk and asks the local Ollama what models it has; the result is only displayed. The window is
not allowed to contact any other address (see [NETWORK_ACTIVITY.md](NETWORK_ACTIVITY.md)).

### A cloud AI, only if you turn it on

You must save your own API key and press "I consent" under Settings > Remote processing. The app then sends:

- **Journal processing** (Process my day, voice journal, "Tell me about yourself"): your text **plus context**. The
  context includes the facts you told it about yourself (up to 30), your open goals (up to 15), how you said you
  feel right now (if set in the last 12 hours), your classes for about 10 days around the date, open tasks and
  deadlines (up to 25), what you logged yesterday and today, what is planned today and tomorrow, one-line summaries
  and moods of the last few days, and up to 3 earlier entries from today. Subject names are included.
- **Weekly review**: hours per subject, grade situation per subject, what was hard, tasks done or overdue, and next
  week's fixed commitments.
- **Note and document analysis** (the "AI queue"): the note text, and for course documents up to 32,000 characters of
  extracted text. If the chosen provider is a cloud AI, queue items created automatically wait until you ask.
- **Gemini as a backup for Ollama** (off for a new profile; on only in a profile saved before this switch existed): if
  this is on, you saved a Gemini key and gave consent, and your local AI is slow (45 seconds by default) or fails,
  **the same request is also sent to Gemini** and the first answer wins. This is the one case where a request goes to
  a cloud AI without a separate decision at that moment. Analysis of newly found course documents running in the
  background can use this backup too. Check or untick "Use Gemini as backup" in Settings.
- **Voice with the OpenAI engine**: a 16 kHz recording of what you said for the Day Journal, a hint made of your
  subject names, categories and aliases, and your API key. Reflect recordings never go to OpenAI.

Not sent to a cloud AI by the code: Reflect text and the private safety question (they go only to your local model),
the data file as a whole, and other providers' keys.

"Only when you press a button" is not strictly true for voice: if "process automatically after voice" is on (off for a
new profile, on in a profile saved before that setting existed), a finished voice journal entry is processed at once
with whichever AI you chose.

Once data reaches a cloud company, its terms apply. Google states that on the free Gemini tier it may use prompts to
improve its products; paid keys are treated differently. Check each company's current terms.

### Downloads you start

- Voice setup downloads the speech engine source from GitHub and a speech model from Hugging Face, each checked against
  a fixed checksum. They see an ordinary web request from your IP address; no personal data is sent.
- The AI setup asks your local Ollama to download a model from Ollama's registry. Ollama makes that request, not StudyFlow.
- "Fetch schedule from a link" downloads the address you type after you confirm the website name. That website sees
  your IP address and a plain request with no cookies or login.
- Links you click inside the app open in your own browser.

### Files you create

Backups (JSON), reports, CSV and calendar files are saved where you choose in the system save dialog. A backup JSON is
**not encrypted** and holds all your records. Keep it private.

## Consent, and withdrawing it

- Cloud AI and cloud voice are off until you consent. Turning "Remote processing" off stops cloud requests. The part
  of the app that talks to the cloud checks that setting itself, so a bug in the window should not be able to skip it.
  Anything already sent stays with the provider; ask that provider to delete it.
- Removing a saved key in Settings deletes the key file here. It does not cancel the key with the provider; do that in
  the provider's console.
- OpenAI voice has its own confirmation question, and the app also refuses cloud voice unless Remote processing is on.

## How long data is kept, and deleting it

- Nothing expires on its own, except daily copies in `snapshots/` (the newest 7) and labelled safety copies (the
  newest 10 of each kind).
- **Deleting a record in the app does not remove it from older copies at once.** It can stay in `.bak`, in snapshots,
  in `.corrupt-*`, `.before-repair-*` and `.set-aside-*` files kept after a recovery (sealed with the same key when encryption is on), and in backups you exported.
- To remove everything: quit the app, delete `~/.local/share/studyflow`, `~/.local/state/studyflow`,
  `~/.config/studyflow` and `~/.config/autostart/studyflow.desktop`, plus any backups or exports you made, and cancel
  cloud keys with the providers. Deleting files does not securely wipe them from the disk.
- **Delete all my data** (Settings): after you type `DELETE EVERYTHING` it removes everything inside the data folder
  (`~/.local/share/studyflow`, or `SF_DATA_DIR`: the data file, `.bak`, snapshots, kept damaged copies, keys, voice
  engine, `calendar.ics`, model registry) and inside the state folder (`~/.local/state/studyflow`: logs, `bar.json`). It
  refuses to run on your home folder or the top of the disk, and if any link inside those folders points outside them
  it deletes nothing. It does **not** touch `~/.config/studyflow` (Electron profile, `ui.json`, `.env`), the autostart
  file, a voice folder set with `SF_VOICE_DIR` outside the data folder, your exported backups or your course-materials
  folder.
- Single records can be edited or deleted in the app, with Undo where offered.

## Law and rights (considerations only)

This is a personal tool. This page makes **no claim of legal compliance**. If you use StudyFlow with other people's
data, or where data-protection law applies, you are responsible for checking that law. Things a reviewer would weigh:

- **GDPR (EU/UK)**: mood, sleep, alcohol and well-being notes may count as sensitive data. A cloud AI provider could be a
  processor or a separate controller depending on its terms; no data-processing agreement exists here. Access,
  correction, erasure and portability are served today by the local files, JSON/CSV/`.ics` exports and manual
  deletion; Settings has a "Delete all my data" button (typed confirmation; not a secure wipe).
- **Other jurisdictions**: data-protection laws such as GDPR may apply depending on where you live; this project makes no
  compliance claim. Consent screens aim to be free, specific and informed, but no lawyer has reviewed them, and sending
  data to providers abroad is a further point to consider.
- Nothing in the app checks the user's age.

## Questions

Open an issue in the project's repository. See also [NETWORK_ACTIVITY.md](NETWORK_ACTIVITY.md) (every network
destination), [DATA_PROCESSING.md](DATA_PROCESSING.md), [ENCRYPTION.md](ENCRYPTION.md), [SECURITY.md](SECURITY.md) and
[PRIVACY_REVIEW.md](PRIVACY_REVIEW.md) (each claim here checked against the code).

## Limits of this statement

- It reflects a reading of the source code, not a network capture or an outside audit.
- Some wording inside the app (the Privacy line on the About page: "Voice is transcribed on this computer") is true
  only while the OpenAI voice option is off.
- Ollama, the operating system, the keyring, the Anthropic SDK, Electron and the cloud providers behave in ways this
  project did not inspect beyond what is written here. For example, the Anthropic SDK adds its usual client headers
  (SDK version, operating system, runtime) to Claude requests, and Ollama's own model downloads and any cloud-hosted
  model names it offers are outside StudyFlow's control.
- Local files marked "plain" can be read by any program running as you, and by administrators.
- If you set `SF_LLM_BASE`, `SF_GEMINI_BASE`, `SF_OPENAI_BASE` or `ANTHROPIC_BASE_URL`, requests (and your key) go to
  that address instead.

## The companion cat

The cat reacts to what you do inside StudyFlow (typing in a box, saving, timers, tasks, how long you have been away) using coarse events and local timers. It is told that typing happens, never what you type, and it cannot see other apps, sites or files. It stores, logs and sends nothing. Settings > Appearance > Cat reactions can set it to Calm, Lively or Off.
