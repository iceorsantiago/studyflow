# Demo mode (sample data)

A wholly synthetic profile for a first look and for README screenshots. Everything is invented ("Sample Course A", "Sample Workout Routine", generic rooms and dates): no real people, institutions, regions, emails, links or phone numbers. The logic lives in `src/renderer/demo.js` (`window.SFDemo`, or `require('./demo.js')`), is pure (no DOM, network, AI, `Date.now()` or `Math.random`), and is covered by `test/unit/demo.test.cjs`.

## API

| Function | What it does |
| --- | --- |
| `generateDemo({ today, seed = 1 })` | A full state (`schema: 1`, passes `core.validateState` strictly). `today` is `'YYYY-MM-DD'` and required. Same `today` + `seed` give the same data. Contains one active semester, 3 courses with weekly classes, 3 objectives (fitness, career, learning) with their weekly plans (`obj-<id>-<weekday>`, same as `objectives.js`), tasks (open, done, exam/quiz/lab/presentation), assessments, goals, about 2 weeks of finished sessions, journal entries, wellbeing check-ins, calendar events and a holiday. |
| `isDemoRecord(record)` | `record.demo === true`. Only the exact boolean counts. |
| `status(state)` | `{ active, mixed, count }` for the banner: sample data present, sample data next to real data, number of sample records. |
| `hasDemo(state)` / `hasUserRecords(state)` / `countDemo(state)` | The parts of `status`. `hasUserRecords` is true when any list in `SFDemo.DATA_COLLECTIONS` (or `profile.facts`) holds a record that is not demo-tagged. |
| `mergeDemo(state, demo, { allowMixed = false })` | Returns `{ ok: true, state }` or `{ ok: false, reason, error }`. Refuses (`'has-user-data'`) when the state has any real record, unless `allowMixed: true`. Replaces earlier demo records (never duplicates). `'id-clash'` if a real record already uses a `demo-` id. On a profile without real data it also switches the modules on (`settings.modules`, `modulesChosen`, `onboarded`) and remembers the old values in `state.demo.prevSettings`. In mixed mode settings are never touched. Does not mutate its input. |
| `stripDemo(state)` | `{ state, removed }`. Removes only demo-tagged records and the root `demo` marker, and restores the settings `mergeDemo` changed. User records are returned as the very same objects. |
| `resetDemo(state, { today, seed, allowMixed })` | Strip + generate + merge in one step; running it again gives the identical state. Same refusal rule as `mergeDemo`. |

### How the tag survives
Records carry `demo: true`; the profile carries `state.demo = { version, seed, loadedOn, prevSettings? }`. `core.validateState` keeps unknown keys (also with `repair: true`), `app.js` loads with `{ ...defaults, ...loaded }` so the root marker stays, and the store keeps unknown keys. A test round-trips the state through JSON and repair.

## Wiring in `app.js` (Settings > Sample data)

`SFDemo` must load before `app.js` in `index.html` (`<script src="demo.js"></script>` next to `core.js`). The app owns the clock, so it passes `isoDay()`.

Add a section **Sample data** to Settings (use the existing `section()`/`heading()` helpers):

```js
const demoStatus = window.SFDemo.status(state);
// banner text when demoStatus.active: "Sample data" (see below)
// buttons: demoStatus.active ? [Reload sample data] [Remove sample data] : [Load sample data]
```

**Load sample data** (`action === 'demo-load'`):
1. `const r = SFDemo.mergeDemo(state, SFDemo.generateDemo({ today: isoDay(), seed: 1 }))`.
2. If `!r.ok && r.reason === 'has-user-data'`, show a confirm dialog (`confirmAction`):
   - Title: `Add sample data next to your own?`
   - Body: `This profile already has your own data. Sample data is made up and is labelled "Sample data". You can remove it later without touching anything you entered. Your settings stay as they are.`
   - Buttons: `Add sample data` (retries with `{ allowMixed: true }`) and `Cancel`. Default focus is Cancel. For any other `!r.ok`, `toast('Sample data not loaded', r.error)`.
3. On success: `state = r.state; audit('Sample data loaded', ...); persist(); renderPage(); toast('Sample data loaded', 'Everything marked "Sample data" is made up. Remove it in Settings.')`. Offer Undo by keeping the previous `state` (as other actions do with `withUndo`).
4. Do not start timers, notifications, AI calls or reminders for demo records: skip anything with `r.demo === true` in the reminder scheduler and AI queue.

**Banner** (whenever `SFDemo.status(state).active`): a persistent, non-dismissible strip at the top of every page: `Sample data - the courses, tasks and sessions you see here are made up.` with a `Remove sample data` button. When `mixed`: `Sample data is mixed with your own. Only items marked Sample are made up.` Also add a small `Sample` badge on demo records in lists (`isDemoRecord(x)`). Banner needs `role="status"` and sufficient contrast.

**Remove sample data** (`action === 'demo-remove'`), always confirm:
- Title: `Remove all sample data?`
- Body: `This removes only the made-up sample items (N records). Anything you entered yourself is not touched.` (N = `status(state).count`)
- Buttons: `Remove sample data` (destructive style), `Cancel`.
- Run: `const { state: next, removed } = SFDemo.stripDemo(state); state = next; persist(); renderPage(); toast('Sample data removed', `${removed} records removed.`)`. Offer Undo.
- If the user edits a sample record, it stays demo-tagged and is removed with the rest; say so in the Load dialog help text: `Changes you make to sample items are removed with them.` To keep an edited sample record, a future "Keep this item" action only needs to delete its `demo` key.

**Reload sample data** (`resetDemo`): confirm `Reset the sample data? The sample items go back to how they started.`; same mixed-data rule.

Things to check once wired: the data file keeps `demo`/`state.demo` across save/load; Export (backup, CSV, calendar) of a profile with sample data should either exclude demo records or name the file `...-sample`; encrypt-at-rest and Erase All need no change (erase wipes everything).

## README screenshots

- Take screenshots only from a clean profile: a fresh data folder (new user, or `STUDYFLOW_DATA_DIR` pointing at an empty temporary folder; never your own profile), then Settings > Load sample data. Do not point the app at a real folder, calendar or Ollama chat history.
- Keep the `Sample data` banner visible in at least the main screenshots so the content is clearly made up.
- Check each image before committing: no real name, account, email, path (`/home/<you>`), file name, calendar link, or window title from other apps; no notification popups; crop the system tray and wallpaper. Use `1280x800` or similar, same theme and date for all, and store them under `assets/screenshots/`.
- Re-run the generator with a fixed `today` and `seed` when retaking so shots stay consistent (dates are relative to `today`, so pick a mid-week day).
