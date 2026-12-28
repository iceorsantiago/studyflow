# Changelog

All notable changes to StudyFlow are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html); while the major number is 0, a minor version may change behaviour or the data format (always with a migration), and a patch version only fixes things.

Version numbers start at 0.1.0, the first public version. Sections titled "Imported baseline" describe earlier work that this project started from; they were never released under any version number here. Data-format numbers are separate from app versions and are unchanged.

## [Unreleased]

## [0.2.0] - 2026-12-28

StudyFlow now runs on Windows. This version adds a Windows x64 installer next to the Linux packages; Linux users get the fixes below that are not about Windows. The files are not signed; check them against `SHA256SUMS.txt`.

### Added
- **Windows x64 download**: `StudyFlow-0.2.0-Setup.exe` installs StudyFlow for your Windows account only, with no administrator rights, adds Start menu and Desktop shortcuts, and can start StudyFlow hidden in the tray when you sign in (Settings). A zip of the same app is also available. The installer is not signed, so Windows SmartScreen asks you to confirm ("More info", then "Run anyway").
- Your data on Windows lives in `%LOCALAPPDATA%\studyflow-data` (records, backups, saved keys, logs) and `%APPDATA%\studyflow` (browser-engine profile and optional settings). Uninstalling from Settings > Apps removes the app and its shortcuts and keeps both folders. Saved API keys are encrypted with your Windows account (DPAPI).
- Local AI on Windows uses Ollama installed from ollama.com, and voice typing uses a `whisper-cli.exe` you download from the whisper.cpp releases and choose in Settings; both are less tested on Windows than on Linux. Gemini and Claude work as on Linux, with your own key. See [INSTALLATION_WINDOWS.md](INSTALLATION_WINDOWS.md) for what has been tested and what is still open.

### Fixed
- Windows builds made before this release, which were never published, kept your data in a folder that uninstalling deleted, could not start at sign-in, and could not read text from PDFs. All three are fixed in 0.2.0.
- Building StudyFlow yourself on Windows with Node.js 25 or newer works again (`npm run make` failed while making the zip). Node.js 22.13 or newer is required.
- The Home hero no longer grows too tall on a wide or maximised window: it is at most 1040 px wide, centred, and about 300 px tall (it grew past 330 px on a 1920 x 1080 screen at 125 percent scaling).
- A saved Gemini, Claude or OpenAI key can always be seen and removed in Settings > AI provider, whatever AI provider is selected (choosing Ollama used to hide the Remove button for a saved cloud key).
- When "Start at sign-in" cannot be turned on, the message gives the real reason for your system (on Windows: install with `StudyFlow-Setup.exe`) instead of the Linux-only `./install.sh`.
- Text shown on Windows no longer refers to Linux-only things: About (support and updates), the Ollama download link, voice typing setup and GPU hints, and the encryption and locked-data messages, which now name Windows data protection and your Windows account instead of gnome-keyring.
- The Windows file properties of `studyflow.exe` and `StudyFlow-Setup.exe` name StudyFlow and its author (they showed Electron's 2015 GitHub copyright and a long description as the product name).
- Uninstalling on Windows leaves nothing of the app behind. A copy of the app (`app-<version>\studyflow.exe`, about 250 MB) and `squirrel.exe` were often left in `%LOCALAPPDATA%\StudyFlow` because of a bug in the installer framework (Squirrel.Windows 2.0.1); the package no longer puts `squirrel.exe` in the app folder. The uninstaller also removes the extra Start menu shortcut and notification registration that Windows notifications create, after checking they belong to this install. Your data is never touched.
- A new Windows install always gets its Start menu and Desktop shortcuts. The installer gives StudyFlow about 15 seconds to create them, and the first start of a freshly installed copy can take longer while Windows scans it; StudyFlow now creates them again on its first normal start.
- **"Start at sign-in" from the AppImage** (Linux) works after you quit the app: the entry pointed at the AppImage's temporary folder and now points at the AppImage file. If you turned it on in 0.1.0, turn it off and on again.

### Changed
- Settings says whether each saved API key can be decrypted on this computer (Windows data protection or the Linux keyring), checked locally without sending the key anywhere. A key copied from another computer or account is flagged so you can remove it and save it again. On Linux, where a locked keyring looks the same, the message asks you to unlock it first.

## [0.1.0] - 2026-12-22

The first public version of StudyFlow (Linux x64, MIT licence). The packages are not signed; check them against `SHA256SUMS.txt`. Everything below this section is the imported baseline: history of the code this project started from, before it had its own version numbers.

### Packaging and release
- **Downloads**: a Debian package (`studyflow_0.1.0_amd64.deb`), an AppImage and a zip for Linux x64, with SHA-256 checksums and an SBOM. All of them keep your data in `~/.local/share/studyflow`.
- The menu entry now matches the app window (`StartupWMClass=studyflow`), so docks show the right icon; the package names its maintainer and has a proper description.
- The packaged app no longer carries build and lint configuration files or the README screenshots.
- A pushed version tag builds the packages, runs the unit and end-to-end tests and drafts a GitHub release; the end-to-end test also runs on every push.

### Parity and beta fixes (this round)
- **A fresh profile now shows the useful parts**: Academic, Tasks and calendar, and Well-being are on by default, so Your Subjects, Planner, Semester, Priorities, Vacation, Tasks, Your Week, Calendar and Well-being are in the sidebar after setup. Fitness, Career and Technical learning stay off but are offered in the setup's Modules step (the three defaults are pre-ticked and can be unticked). A profile that never chose modules and had everything off gets the defaults once; a profile that chose keeps its choice.
- The module formerly called "Personal development" is now **Well-being and personal growth**, and Home's empty-state card lists what each module unlocks with a Choose modules button.
- **Support is always reachable**: a "Support" button in Help, in the "Finish setting up" banner and in the tour opens a small dialog with region-neutral help (call your local emergency number if you are in immediate danger, findahelpline.com, someone you trust). Crisis-word toasts open it too when the Well-being module is off. No diagnosis wording.
- The Well-being page shows a one-time note: not medical advice, data stays on this computer, optional.
- Setup: the Finish step's "open the AI setup" box is unticked by default and says what it does.
- **Privacy: no spell-check dictionary download.** The app used to start Chromium with `--lang=en-GB`, which fetched a dictionary from a Google host on the first launch. Spell checking is now off and the app uses en-US; a fresh profile makes no network request at launch (checked with a net log, and now in the end-to-end test).
- The corner companion is visible on every page again (it hid itself behind the focusable page scroller); setting a goal to 100 percent plays the cat's goal-done reaction; only one hero shows while the setup wizard is open; the empty modal dialog is no longer in the page; small controls are at least 24 by 24 px; the Reports legend uses theme colours; the Home hero fills the content column (up to 1160 px).
- **Lighter hero animation**: about 46 percent less CPU while the Home hero animates (43 to 23 percent of one core on a machine without GPU acceleration): 24 fps (12 fps in calm poses), unchanged attributes are not rewritten, and the rain steps instead of sliding.
- The materials folder is stored only when you choose one (no absolute home path in the data file), and a missing default folder is no longer logged as an error at every start. The slow-start message no longer promises "about 10 seconds".

### First run
- **Setup is only done when you finish it or choose Skip setup (with a confirmation).** Closing the wizard by Escape, a click outside or a focus change used to mark it done for good; now it just pauses, Home shows a "Finish setting up" banner, and it opens again on the next launch.
- **Startup no longer waits on the keyring**: the saved-key check and the encryption check give up waiting after 2.5 s, so the first screen and the setup wizard appear promptly even when the keyring is slow or locked. Voice status is checked after the wizard opens.
- **One dialog at a time on first launch**: setup, then the tour, then the stale-timer recovery and "Open at sign-in?" questions.
- **Interactive tour** (9 steps, keyboard operable, skippable, no network) after setup, and from Help and Home ("Take the tour"). Only `tourSeen`/`tourVersion` are stored.
- A profile saved by an earlier build with setup marked done but no modules chosen and no subjects, classes or sessions gets the setup questions once more. Profiles with content are untouched.
- Entering subjects in setup now switches the Academic module on.

### Privacy and your data
- **Cloud AI needs your consent, and the app enforces it.** Claude, Gemini and OpenAI voice are refused unless "Remote processing" is on; cloud voice also needs its own consent. A window bug cannot skip this.
- **New profiles send nothing by default**: the Gemini backup for a slow local AI and "process when I stop" are off, and the consent and About texts now say exactly what would be sent. Profiles saved before these switches existed keep how they behaved.
- **Delete all my data** (Settings): type `DELETE EVERYTHING` to empty StudyFlow's data and state folders (data file, copies, keys, voice engine, calendar and bar files, logs). It is not a secure wipe and leaves your exported backups, course folder and the browser-engine profile.
- **Encryption is safer**: with "Encrypt the data file" on, a save is refused rather than written in plain text when the key is unavailable; backup, snapshot and recovery copies are sealed too; turning it on or off rewrites the file and confirms it.
- **Private files**: data, key, state and settings files are readable only by your account (folders 0700, files 0600).
- **Fetching a schedule from a link** refuses private and local addresses on every redirect and connects to the address it checked.
- Saved keys and key-like text are masked in logs and error messages.
- The window now opens at once even when the system keyring is slow or missing; the data key is waited for up to 8 seconds, then a clear "keyring did not answer, press Try again" screen appears and nothing is lost or overwritten.

### A fresh start for every student
- The app is named StudyFlow, its data lives in `~/.local/share/studyflow`, and it ships no personal data. A new profile starts empty, with Academic, Tasks and calendar, and Well-being on, and Fitness, Career and Technical learning off until you tick them in the first-run setup or Settings. A page whose module is off explains how to turn it on.
- Imported schedules use your computer's time zone. The calendar page and calendar import use English month and weekday names (Spanish month abbreviations are still understood).
- Emergency-number wording in the support panel no longer assumes one country.

### New and improved
- **Hardware check** (AI setup and Settings): read-only report of CPU, memory, GPU, free disk, whether Ollama runs and which installed models fit your machine, with a plain-language tier. It installs and downloads nothing.
- **AI status is real**: Settings shows "ready" only after checking that Ollama answers and the chosen model is installed.
- **Semesters**: free-form semester labels; a planned semester you activate shows its countdown; subjects without a semester can be moved into one; the Activate button explains what it does; the Semester page finds its academic calendar by code.
- **Schedule import** explains problems in plain words, refuses files that are not schedules (random PDFs, empty CSV, broken `.ics`), and counts "1 row" correctly.
- **Entry checks**: goals cannot have a date in the past; overlapping commitments warn; sleep outside 0-16 hours is refused; the Planner no longer overflows at narrow widths.
- **Setup wizard**: closing it with the x counts as "later" and it does not reopen at every start.
- Error messages that say something could not be saved now go away by themselves (still announced to screen readers, with a Dismiss button) and no longer cover dialog buttons.

### Fixes
- Adding or editing a subject works again; a fresh profile no longer creates sample "Social" items.
- Objectives, habits and their timers are no longer counted as study time (existing data is repaired and keeps its old label); an objective's category defaults to its area (for example Exercise for Gym), never Study.

### Accessibility
- A skip link, a title and focus on the heading at every page change, distinct named navigation icons, focusable info tips and toggles, inline and persistent error messages, a heading order fix, named progress bars, contrast fixes, and larger hit areas.
- Text size goes up to 200%. The cats no longer count as a page landmark and fade over buttons and labels.
- Not yet tested with a real screen reader.

### For people who build or contribute
- Developer, privacy, security, encryption, network, data-processing, backup, AI and installation documents written from the code; a release procedure; Code of Conduct, issue and pull request templates.
- Checks on every push: lint, unit tests, a dependency audit, a licence check, a secret scan, and a Linux and Windows build; a manual release workflow makes a draft release with checksums and an SBOM. The Windows package is built by CI but has never been tested on Windows.
- Test data is made up and region-neutral; no personal data remains in the code or documents.

## Imported baseline, latest work: semesters, calendar, vacation

This work was already in the code when this project was created, and has not been released either.

Details and the reasons are in SEMESTER_AND_VACATION.md.

- **Semester lifecycle**: semesters with results (passed, failed, pending, retake), a closure review you confirm, a carry-over list for unpassed subjects, planned next semesters whose subjects stay hidden until activated, and three modes (academic, transition, vacation) that switch both ways. A date never closes a semester.
- **Academic calendar**: the university calendar is shown exactly as published; the app understands its dates, exams and holidays, records holidays on class days, and creates no tasks or reminders from it. Import from CSV, pasted table or .ics, with a preview. PDF text is not trusted.
- **Class schedule import**: fetch a link or choose a file, review with confidence levels, then the planned semester is filled in.
- **Vacation**: fitness log and safe weekly estimate, editable objectives, GitHub/LinkedIn/portfolio tracking, skills (never assumed), job pipeline, weekly and monthly reviews, optional finance.
- **Priorities**: tasks ranked by risk with a written reason, manual override, a daily plan that respects your limits.
- **Automatic model choice** for non-journal AI tasks, from measured behaviour of the installed Ollama models, with fallback and a setting to turn it off.
- **AI context builder**: facts tagged by how verified they are (not yet used by the journal prompt).
- New saved collections sit beside the old ones; the data format number is unchanged.

## Imported baseline: first real use

What early real use found, and what changed. The reasons behind the AI changes are in ARCHITECTURE.md ("How the app uses the AI").

### Understanding what you say
- No day picker: you always speak today. Each item lands on the day its words name ("this Friday", "mañana", "yesterday", "el 20 de noviembre", "by March"), else the day named in its sentence, else today. The model chooses the words; the app does the calendar arithmetic (the model wrote "this Friday" with tomorrow's date and a holiday cancelled Monday).
- "Next Wednesday" said on a Tuesday, an unknown subject for a study deadline, holidays and cancellations are asked in the review instead of guessed.
- Deadlines are saved with their subject (typos like "Netorks" understood) and shown inside their class; reporting something done never moves its date.
- New tasks ask "Track this for follow-up (reminders)? Yes / No".

### Voice
- Every review shows "What I heard" (editable) and "Speak a correction".
- "Accurate" local model (Whisper large-v3-turbo) on the GPU (Vulkan): about 1 s per 30 s of speech; automatic language (Spanish was transcribed as English); straight to the processor and RAM when the GPU is full, and any GPU failure is retried there.
- Optional OpenAI gpt-transcribe for the Day Journal (your key, consent; Reflect stays local).

### Well-being
- Its own page: Check-in & Reflect, About me, Patterns.
- About me: "Right now I feel…" buttons the AI takes into account for 12 hours; "Tell me about yourself"; what the AI knows about you (Forget, Add).
- The journal AI reads feelings (also hinted ones) into the day's check-in, never over your own values. Danger said indirectly is caught by keywords, the AI's reading and a dedicated local safety question.

### Who you are and what you do
- Facts about you become context for every update. Clubs, organizations, events and projects can be tracked like subjects (time, tasks, goals) without grades, with your role and other names ("CCC"); "my club", "el club", "the hackathon" link to the right one.

### Display
- Hours large and clear in every schedule; the week on Home; 24-hour time fields that work with the desktop's language settings, and tasks with an end time.

## Imported baseline: QA audit fixes

The work that fixes an internal QA audit of the first prototype and the bugs found while testing the fixes. Each item names its audit ID. It also adds two features.

### New features
- **Smart deadlines**: "I have a networks quiz on Thursday at 10" becomes one quiz with its kind (exam, quiz, project, presentation, assignment, lab, commitment), subject, date, time, priority and details. Saying it again updates the saved deadline (new date, more details, done, cancelled) instead of adding a second one.
- Deadlines show on Home in a "Coming up" card (next 14 days, important first), with a banner for an exam, quiz or presentation today or tomorrow, and in Your Week and the day schedule. The task editor has kind, time, details and Important.
- Staged reminders: important exams, quizzes, presentations and projects 3 days before, the day before and on the day; other tasks the day before and on the day. Each reminder is sent once, and a moved deadline is reminded again.
- **Reflect and well-being**: the Day Journal has four tabs: Log my day, Reflect, Past days and Patterns.
- Reflect: write about your day or something hard and the local AI answers as a calm listener, or save it with no reply at all. Reflections go only to the local Ollama model, never to Claude or Gemini, whatever the AI settings say.
- A daily check-in: mood, stress, energy, sleep, feelings and a note. Patterns (30 or 90 days) show mood and stress over time, and how sleep, exercise and study go with mood, using only your own check-ins.
- Words about wanting to die, self-harm or violence (English and Spanish) are recognised before any AI and open a support panel with help lines and your own support contact (Settings).
- Past days: every day with an entry, check-in or reflection, with search.


### Data safety
- A data file from a newer or unknown version is never opened or overwritten; a blocking screen explains it, and older formats upgrade through a migration chain after a copy is kept (SF-003).
- When the data file and its backup are both damaged, nothing is saved until you choose: restore a daily snapshot, restore a JSON backup, or start empty while keeping the damaged files (SF-004).
- Backups and loaded data are validated; a malformed backup is rejected with the reasons, broken records in a loaded file are repaired and reported, and every restore keeps a copy first and can be undone (SF-005).
- Save failures show one banner with a plain reason and Retry instead of raw errors (SF-007).
- A missing encryption key and a locked keyring are told apart, and both block the app safely (SF-006).

### For every student, not just one
- No personal data ships: new installs start empty, with a first-run setup (name, term, grade scale, subjects, timetable) and setup files to import or export (SF-001, SF-001b).
- Grades work on 0-10, 0-20, 0-100, percent or A-F with your own pass mark (SF-001b).
- Subjects can be archived or deleted; classes, plans, tasks and assessments can be edited or deleted (one day, from a day on, or every week), always with Undo (SF-002, SF-021). Duplicate subject names are refused (SF-016).

### AI
- An AI setup assistant installs a local model with a progress bar, or switches to a cloud AI; errors point to it instead of developer tools (SF-012).
- "Process my day" runs once at a time and can be cancelled (SF-011).
- A failing Gemini backup model no longer cancels a good answer; backup models are configurable (SF-010).

### Inputs and imports
- Numbers and dates are checked, with messages under the field and confirmations for unusual entries (SF-008).
- Calendar import: preview, no duplicates on re-import, all-day events, daily/weekly/monthly repeats with intervals and exceptions, time zones, Undo (SF-009).
- A timer left running long after quitting asks when it really ended (SF-020).
- Removing a journal entry asks first and offers Redo (SF-022); CSV export is safe against spreadsheet formulas (SF-023).

### Layout, accessibility, performance
- The timer bar stays on screen at every window size and text size (SF-013).
- The cats never cover a button and cost almost no CPU when you are away or the window is in the background (SF-014, SF-015).
- Accessibility: labels, contrast, headings, landmarks, keyboard-only dialogs; text is readable at 100 % zoom (your old zoom is converted) (SF-017). Stale texts fixed (SF-018); sleep target 4-12 h (SF-019).

### Security and distribution
- File access is limited to the materials folder you chose; navigation and saves are checked in the main process (SF-024).
- Electron fuses are set in the packaged app (SF-025).
- xlsx is vendored, the voice model is pinned to a revision, and CI runs tests, an audit and a licence check (SF-026).
- A Debian package, a proprietary licence, third-party notices, a privacy statement and an About section (SF-027).

### Found in follow-up testing
- The default course materials folder is now `~/Documents/Course materials`;
- Imported repeating events from another time zone keep their time after that zone changes clocks (SF-030).
- A timer left running while the computer sleeps asks when it really ended; an end before the start or in the future is refused (SF-031).
- Course materials are analysed one at a time, and a big folder waits until you press "Analyse now" (SF-032).
- A material that cannot be read gives a plain reason (password-protected, damaged, no permission); fake spreadsheets are no longer read as garbage (SF-033).
- A PDF in the materials folder no longer crashes the app (SF-034).
- One unreadable subfolder no longer stops the app from noticing changes in the rest of the materials folder (SF-035).
- Tests never reach your real local Ollama; `SF_OLLAMA_URL` sets the local AI address of a new install (SF-036).
- The live voice-journal test sets up its own made-up student (SF-038).
- A weekly class or plan whose start date is not on its weekday appears on the right days (SF-039).
- "I will go to the library later" becomes a plan, not an activity already done, and does not mark a skipped class as attended (SF-040).
- After a restore, "Encrypt the data file" is never shown on while the file is plain: a key is created, or the setting is turned off with a notice (SF-041).
- Noise and beeps are no longer typed into the journal by voice typing (SF-042).
- An interrupted speech-model download continues where it stopped (SF-043).

## Imported baseline: first prototype
- First Linux version.

[Unreleased]: https://github.com/iceorsantiago/studyflow/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/iceorsantiago/studyflow/releases/tag/v0.2.0
[0.1.0]: https://github.com/iceorsantiago/studyflow/releases/tag/v0.1.0
