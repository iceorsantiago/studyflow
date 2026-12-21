# Data processing

What data StudyFlow handles, where each kind lives, who can receive it, and how long it stays. Source: `src/main/paths.cjs`, `erase.cjs`, `hardware.cjs`, `key-startup.cjs`,
`store.cjs`, `main.cjs`, `consent.cjs`, `renderer/core.js` (prompt builders) and `renderer/app.js`. Paths are for Linux (XDG);
`SF_DATA_DIR` moves the data folder. A plain-language version is in [PRIVACY.md](PRIVACY.md); the evidence for each
statement is in [PRIVACY_REVIEW.md](PRIVACY_REVIEW.md).

## Data held

| Data | Where | Notes |
|---|---|---|
| Main data file: subjects, sessions (time log), tasks, plans, assessments, grades, goals, documents index and **extracted text of your course documents (first 32,000 characters each)**, meetings, day-journal entries, AI queue (note text), schedule changes, pending questions, weekly reviews, audit trail, well-being check-ins, reflections, "about me" facts, semesters and academic calendar, objectives and habits, workouts, skills, job applications and career tracking tasks, optional expenses (Vacation page, finance off by default), priorities, settings (including which modules are on) | `~/.local/share/studyflow/studyflow-data.json` (+ `.bak`, `snapshots/`) | One JSON document, mode 0600. Optionally AES-256-GCM encrypted ([ENCRYPTION.md](ENCRYPTION.md)) |
| Copies of the data file | `studyflow-data.json.bak`; `snapshots/studyflow-data-YYYY-MM-DD.json` (newest 7); `snapshots/studyflow-data-<label>-*.json` (newest 10 per label, made before a restore); `studyflow-data.json.corrupt-*`, `.before-repair-*`, `.set-aside-*` (kept after a failed read or repair; never deleted by the app) | Copies are as readable as the file was when copied. Turning encryption on (or saving while it is on) seals `.bak`, everything in `snapshots/` and the `.corrupt-*`, `.before-repair-*` and `.set-aside-*` files |
| API keys | `~/.local/share/studyflow/keys/*.bin` | Sealed by the system keyring, mode 0600 |
| Data-file key | `keys/data-key.bin` | Only if encryption is on |
| Voice engine and model | `~/.local/share/studyflow/voice/` | Downloaded on request |
| Voice recordings | Temporary WAV in the system temp folder (`studyflow-voice-*.wav`, mode 0600) | Deleted after transcription; leftovers older than 10 minutes are deleted when voice next starts. Not kept otherwise |
| Model registry (installed Ollama models, measured speed and JSON validity) | `~/.local/share/studyflow/model-registry.json` | No prompts stored |
| Calendar export | `~/.local/share/studyflow/calendar.ics` | Rewritten after each save. Plain text, mode 0600 |
| Bar status | `~/.local/state/studyflow/bar.json` | Running timer, next class. Plain text, mode 0600. Reset to hidden when the app quits |
| Logs | `~/.local/state/studyflow/logs/main.log` (+ `.1`), `ollama.log` | JSON lines. `main.log` rotates at 1 MB (one old file kept). No journal text or prompts. `ollama.log` is Ollama's own output when StudyFlow starts it; its contents are decided by Ollama |
| Ollama marker | `~/.local/state/studyflow/ollama-started` | Records whether StudyFlow started Ollama |
| UI settings | `~/.config/studyflow/ui.json` | Zoom, materials folder path, path of a `whisper-cli` you chose, "manage Ollama" switch. Mode 0600 |
| Electron profile | `~/.config/studyflow/` | Chromium caches and similar. The desktop app saves records through the main process, not here |
| Hardware report (CPU, memory, GPU, free disk, Ollama state) | Not stored | Read when you open the AI setup or Settings, shown in the window, never saved or sent; see [NETWORK_ACTIVITY.md](NETWORK_ACTIVITY.md) |
| Optional settings | `~/.config/studyflow/.env` (also `<app folder>/.env` in development) | May contain API keys in plain text if you put them there |
| Start-on-login entry | `~/.config/autostart/studyflow.desktop` | Only if you turn it on |
| Course materials | A folder you choose (default `~/Documents/Course materials`) | Read only. Text is extracted in memory from pdf, docx, pptx, xlsx, txt, md, csv. The folder is watched for changes (inotify) |

## Flows

1. **Entry**: typed text, speech (transcribed locally by default), imported `.ics`/CSV/XLSX/PDF files, a schedule fetched
   from a link or read from a file you choose, a backup, or a setup file.
2. **Interpretation**: text plus context is sent to the selected AI provider. Default and recommended: local Ollama. Reflect
   and the private safety question are sent only to the local model. Which fields reach a cloud prompt is listed below.
3. **Review**: results are shown before saving unless the app judges them clear (then a short "Added: ... Undo" note).
4. **Storage**: the page holds the state and saves it through `store:save`; the main process validates it (shape and a
   200 MB cap) and writes atomically (temp file, fsync, rename).
5. **Export**: backup JSON, CSV, reports and `.ics` to locations you choose (system save dialog); `calendar.ics` and
   `bar.json` automatically.

## What a cloud prompt contains

Only when you chose a cloud provider (or the Gemini backup is triggered) and consented. Built in `renderer/core.js` and `renderer/app.js`:

| Feature | Fields |
|---|---|
| Journal / voice journal / "Tell me about yourself" (`journalPrompt`) | Your text; up to 30 "about me" facts (200 characters each); up to 15 open goals; how you feel now (if set in the last 12 hours); class timetable for 10 days around the date; up to 25 open tasks/deadlines with subject and priority; sessions logged yesterday and today (activity, category, subject, times); plans for today and tomorrow; one-line summaries and moods of up to 6 recent days (4 days back); up to 3 earlier entries from today (500 characters each); a date table |
| Weekly review (`weeklyReviewInput`) | Week dates, hours studied and target per subject, grade situation per subject, up to 12 "what was hard" lines, tasks done, tasks overdue, next week's fixed commitments, weekly target, daily cap |
| AI queue: note analysis, plan proposal, pattern review | The note or document text, the subject list with priorities, fixed plans for the date, the study caps and sleep target. For course documents, up to 32,000 characters of the document |
| Connection test | The word "ready" and nothing else |
| OpenAI voice | Audio (16 kHz WAV), a hint (subject names, aliases, categories, up to 40), language codes |

Not sent to any cloud service by the code: objectives, workouts, skills, job applications and expenses (no prompt reads them), Reflect text, check-ins, the safety question, grades tables as such, API keys of
other providers, the data file as a whole. `renderer/context.js` builds a structured context but is not used by any
prompt in the current code.

## Who receives data

- Nobody, if you use only local Ollama and local voice.
- Anthropic, Google or OpenAI, only for the features and keys you enable ([NETWORK_ACTIVITY.md](NETWORK_ACTIVITY.md)); their
  terms apply. The main process refuses these calls unless the saved Remote processing setting is on.
- Google, in the Gemini-backup case: when Ollama is the chosen provider, the "Use Gemini as backup" switch is on (off for
  a new profile; on in a profile saved before the switch existed), you saved a Gemini key and consented, a slow or failed
  local request is also sent to Gemini.
- GitHub and Hugging Face receive an ordinary download request when you set up local voice; Ollama's registry when you
  pull a model; the website of a schedule link you fetch. None receive your records.
- Your own browser, when you click an external link.

## Retention and deletion

Nothing expires automatically except the daily snapshots (the newest 7) and labelled copies (the newest 10 per label).
Deleting a record in the app does not remove it from `.bak`, snapshots, kept damaged copies or exports. To delete
everything, quit the app and remove `~/.local/share/studyflow`, `~/.local/state/studyflow`, `~/.config/studyflow`,
`~/.config/autostart/studyflow.desktop`, and your exports; cancel saved keys with the providers. Settings can clear a
saved key. Settings > Delete all my data (typed confirmation `DELETE EVERYTHING`, `erase.cjs`) empties the contents of the data folder (`SF_DATA_DIR` or `~/.local/share/studyflow`) and of the state folder (`~/.local/state/studyflow`); it refuses a home folder or the top of the disk, deletes nothing if a link inside points outside, and does not touch `~/.config/studyflow`, the autostart file, a `SF_VOICE_DIR` outside the data folder, your exports or your course-materials folder. The downloaded voice engine and model have a removal function in the program but no button in the page (delete
`~/.local/share/studyflow/voice` by hand). Files are not securely wiped.

## Consent

Cloud AI and cloud voice are off by default (`remoteEnabled: false`, `sttProvider` local, provider `ollama`, `geminiFallback: false`, `voiceAutoProcess: false` for a new profile). Turning them
on asks for consent in the app and records "Remote AI consent enabled" in the audit trail. The main process re-checks the
saved setting before every cloud call. There is no consent record for a past period other than that audit line, and no
per-request log of what was sent.

## Not provided

No data-portability format other than the JSON backup and `.ics`/CSV exports; a "Delete all my data" button in Settings (see above; not a secure wipe); no per-field access
log; no multi-user separation (one profile per OS user account); no age check; no data-processing agreement with any cloud provider.
