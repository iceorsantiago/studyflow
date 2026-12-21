# Importing a class schedule

The app can fetch a semester's timetable (subjects, instructors, rooms, weekly class and lab times) from a web
address or a file you choose, show a preview, and register it as a **planned** semester. Activating the semester is a
separate step. Code: `src/main/schedule-fetch.cjs` (getting the document), `src/renderer/schedule.js` (reading it and
building the semester).

## Getting the document

- **From a URL**: only `http(s)`. The page first shows the host (`describeScheduleUrl`); fetching needs that host
  confirmed (`fetchSchedule(url, confirmHost)`). No cookies, login or referrer are sent. Redirects are followed by
  hand and each hop must be `http(s)` and not a local/private address. Limits: 15 MB, 20 seconds. The type is decided
  from the bytes (PDF, XLSX, .ics, HTML, CSV), not the server's label.
- **From a file**: `readScheduleFile()` opens the native file dialog; the page never supplies a path.
- **Certificates are always verified.** Some sites send an incomplete
  certificate chain, so the fetch fails. The app does not turn verification off. The result is
  `{ ok:false, code:'TLS', fallback:'choose-file', error }` with a plain sentence ending in "Use Choose the downloaded
  file instead". Other failures: `TIMEOUT`, `SIZE`, `TYPE`, `HTTP` (with the status), `REDIRECT`, `HOST`, `NETWORK`,
  `NO_TEXT` (scanned PDF), `PROTECTED`, `UNREADABLE`. `error` is always safe to show as is.

## Formats and how well they read

| Format | What is read | Typical confidence |
| --- | --- | --- |
| CSV / Excel (header row, any of `;` `,` tab) | columns subject, code, credits, instructor, day, start+end or time or start+hours, room, type, section (Spanish or English names) | high |
| Grid (days across, hours down) | subject and room from the cell text, consecutive slots merged | medium |
| .ics | weekly `RRULE` events; `BYDAY` gives several days; `Docente:` and `Créditos:` in the description | high |
| HTML | tables as rows, else page text | high for tables, low for text |
| PDF | text with line layout kept (cells split at gaps); a recovered table is capped at medium, running text is low | medium or low |

Days: Spanish and English names, abbreviations (Lun, Mié), lists, ranges ("lunes a viernes", medium), letters (L X V, medium).
Times: 24 h, `8h30`, `10h`, `9 am`, `2:15 pm`, ranges ("de 08h00 a 10h00"). Times are read in your computer's
time zone. `...Z` times and other `TZID`s are converted to it, and the weekday is computed from the date as written.

## Confidence and review

Every field is `{ value, confidence: 'high'|'medium'|'low', source }` where `source` says where it came from
("timetable.csv row 4, day column"). Name, day, start and end are **required**. A class whose required field is missing or
low, or that ends before it starts, is flagged `needsReview` (blocking). Low optional fields (room, instructor, credits,
code) are listed in `needsReview` with `blocking:false` and are left out unless you accepted that class. Blocking rows are
registered only if you pass their ids in `accepted`, and a row with a missing required field can never be registered.
`correct(preview, {classId: {name, start, end, weekday, ...}})` applies your edits (marked "corrected by you") and
re-checks. Exact duplicates are kept once; overlapping classes are listed in `conflicts`. Nothing is dropped silently:
`problems`, `skipped` and `warnings` say what happened.

## Registering

`buildSemesterFromSchedule(state, { code, calendarId?, preview, accepted })` works on a copy and returns
`{ ok, state, report }` only if `validateState` passes; the input is never changed. If the semester exists (planned or
active) subjects and classes are added with `lifecycle.addToPlanned` (same name in that semester = skipped, so it is
idempotent); otherwise `registerSemester` creates a planned one from the saved calendar (period start/end, class start and
end). A subject that you failed earlier gets its own new record in the new semester. Classes start on the first day of
classes, repeat weekly until the last, and are marked `source: 'university-schedule'`. University holidays from the saved
calendar are added as `scheduleChanges {kind:'holiday'}`, only inside the class period, only on weekdays that have a
class, once per date.
