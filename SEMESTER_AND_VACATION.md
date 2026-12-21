# Semesters, the academic calendar and vacation mode

Added in 0.3.0 (2026-12-18). Everything here is local, and every rule below has a unit test.

## The three modes
- **Academic**: classes, grades and deadlines come first.
- **Transition**: closing a semester, recording results, preparing the next one.
- **Vacation**: fitness, career and technical growth come first; unpassed subjects stay visible.

Switch on the **Semester** page. Switching deletes nothing and works in both directions. Returning to academic mode needs an active semester.

## Semesters (`src/renderer/lifecycle.js`)
- A semester has a code (`2027SEM01`), dates, a status (`planned`, `active`, `exams_pending`, `grades_pending`, `closed`) and a result per subject (`passed`, `failed`, `pending`, `retake`).
- **A date never closes a semester.** After the end date the app only suggests "grades pending". Results are what you tell it.
- Closing shows a review first. With any subject still pending, the semester stays `grades_pending` and nothing is archived. With every result recorded it becomes `closed`; its subjects are archived (reversible, "Reopen") and kept with their history.
- Failed and retake subjects go to a **carry-over** list that stays visible in every mode until you resolve it.
- The first time the app starts on existing data it wraps your current subjects in one semester. Nothing is lost.
- **Next semester**: register it as `planned`. Its subjects (code, credits, instructor, weekly classes, grading parts with weights) are stored hidden, so no existing list changes. **Activate** it when classes begin; this also returns the app to academic mode. An existing semester is never overwritten.

## The academic calendar (`src/renderer/calendar.js`)
- The **Calendar** page shows the university's calendar exactly as published: same rows, same order, same Spanish labels, same colours (period, special activities, holiday, regular, class start/end).
- The app *understands* it from the labels: period start/end, first and last day of classes, partial and final exams, grade deadlines, recovery exams, holidays. Holidays that fall on class days are recorded as "no class" days.
- **It never creates tasks, reminders or notifications** from calendar rows. Rows you say are done (for example the socioeconomic form) show as "completed".
- Import accepts CSV (`start,end,label,type`), a pasted table (`14-23 DIC | Label`) and `.ics`. A preview reports duplicates, conflicts with your tasks and what was not understood before anything is saved. A saved calendar is never overwritten.
- **PDF**: the text inside a PDF does not keep each date next to its label, so a PDF cannot be read reliably. The importer says so instead of guessing. A sample 2027 academic calendar (synthetic) is stored in `calendars/sample-academic-calendar.csv`.
- The university's website sends an incomplete TLS certificate chain, so downloads from it fail verification. The app does not turn verification off; download the file in your browser and import it.

## Vacation (`src/renderer/vacation.js`)
Fitness (workouts you recorded, weekly consistency, a safe training-week estimate that never prescribes loads), objectives you can edit, career tracking (GitHub, LinkedIn, portfolio, interview tasks), a skills list (unrated skills are never assumed), a job-search pipeline with stalled-application detection, weekly and monthly reviews without blame, an overload check and optional private finance. Suggestions are **proposed** until you accept them. The app only tracks: it never edits GitHub or LinkedIn and never applies to anything.

## Priorities (`src/renderer/priority.js`)
Open tasks are ranked by deadline, consequence of failure, dependencies, effort and your free hours, with the reason for each rank and a manual risk override. A daily plan never exceeds your focus-hour limit and includes breaks. The ranking is plain code; the AI is not involved. Effort defaults are marked as estimates.

## AI context (`src/renderer/context.js`)
Builds the facts the AI is given, each line tagged with its tier: verified, calendar, confirmed, analytics, AI suggestion, assumption. It lists what is missing and what contradicts, and carries the rules "never invent grades, deadlines or achievements; never present an inference as fact".

## Data safety
Back up before upgrading: copy `~/.local/share/studyflow/studyflow-data.json`. The new collections (`semesters`, `carryOver`, `academicCalendars`, `workouts`, `objectives`, `skills`, `applications`, `careerTasks`, `modeLog`) are added next to the old ones; the data format number is unchanged, so older versions of the app still open the file.

## Choosing the AI model automatically (`src/main/llm/router.cjs`)
- With "Choose AI models automatically" on (Settings > AI, default on) and Ollama as the provider, tasks that are not the Day Journal pick their own model from what is installed. The journal stays on the model you chose, because its prompt was tuned and measured on it.
- The registry reads what each installed model reports (size, quantization, context length, capabilities). It never guesses a capability from a name, and embedding-only models are never used for chat.
- `probe` measures each model on this computer: how often it returns valid JSON, tokens per second, time to the first answer and whether it fits in free GPU memory. Light work (classify, summarize, extract) goes to the fastest reliably-valid small model; planning goes to a model of at least about 3B; heavy work (roadmaps, goal breakdown, semester analysis) goes to the most capable non-thinking model, which may run partly on the processor. Speeds within 10% count as a tie.
- Failures fall back: a missing, slow or invalid-JSON model is retried once and then replaced by the next candidate. The last result is logged without the prompt text. Consequential tasks (CRITICAL) need your approval and a second review pass.
- You can override the model globally or per task type. Measured once on one developer laptop with a 6 GB NVIDIA GPU (your numbers will differ): gemma3:1b 83 tok/s, gemma2:2b 64, qwen2.5:7b 27, qwen3.5 models 9–60 s to a first answer (thinking mode), so they are not chosen. Table: `qa-evidence/features/model-routing.log`. Two trials per model is a smoke test, not accuracy.

## Class schedule import (`src/renderer/schedule.js`, `src/main/schedule-fetch.cjs`)
Semester page > planned semester > "Fetch or import the class schedule". Give a link (the app shows the host first) or choose a downloaded file; CSV, Excel, `.ics`, HTML tables and PDFs with text are read. Every field carries a confidence level. Rows that are uncertain are marked "check" and are not added unless you tick them. On confirmation the subjects and weekly classes are added to the planned semester using the calendar's first and last class day, holidays on class days are recorded, and running it again adds nothing. Scanned PDFs (no text) cannot be read. See `docs-schedule.md`.
