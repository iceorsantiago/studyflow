# Backup and recovery

Described from `src/main/store.cjs`, `key-startup.cjs`, `erase.cjs` and the Settings page in `renderer/app.js`, and re-read against the code on 2026-12-19. The unit tests in `test/unit/store.test.cjs` cover the store; the document's writer did not run them.

## What the app does for you

- **Atomic writes**: `studyflow-data.json.tmp` is written and fsynced, the previous file is copied to `studyflow-data.json.bak`, then the temp file is renamed over the data file.
- **Daily snapshots**: one per day in `snapshots/` (`studyflow-data-YYYY-MM-DD.json`); the newest 7 are kept.
- **Before an upgrade**: when the data format changes, the old file is copied to `snapshots/studyflow-data-before-schemaN-<time>.json` first.
- **Damaged file**: it is kept as `.corrupt-<time>` and the `.bak` is restored. If that also fails, or the file is from a newer or unknown format, or encrypted without its key, the app enters a "blocked" state: every write is refused and a recovery screen appears.
- **Repair on load**: records that fail validation are dropped, the original is kept as `.before-repair-<time>`, and you are told.
- **Labelled copies**: before a restore or similar action the current file is copied to `snapshots/studyflow-data-<label>-<time>.json` (the newest 10 per label are kept).
- **Set aside**: "start empty" and some restores rename the current file and its `.bak` to `.set-aside-<time>`; they are not deleted.
- **Encryption**: turning encryption on also seals `.bak`, the snapshots and the kept `.corrupt-*`, `.before-repair-*` and `.set-aside-*` files in place; with it on, a copy opens only with the original key.
- **Nothing is deleted when a file is replaced**: it is renamed. The only automatic deletions are the oldest daily snapshots (beyond 7) and the oldest labelled copies (beyond 10 per label).
- **Slow or locked keyring at start**: with an encrypted file the app waits up to 8 seconds for the key, then shows a "keyring did not answer" screen with Try again; nothing is written meanwhile ([ENCRYPTION.md](ENCRYPTION.md)).

## Recovery screen choices

Restore a daily snapshot, restore a JSON backup, or start empty (the old files are kept). Only an explicit choice lifts the write lock.

## Your own backups

- **Settings > Backup now** exports a full JSON file (`studyflow-backup-<date>.json`). It is plain text and not encrypted; store it privately. **Settings > Restore backup** validates it (a malformed one is rejected with reasons), keeps a copy of the current data, replaces it, and offers Undo.
- Copying `~/.local/share/studyflow/` works as a backup only while "Encrypt the data file" is off. With encryption on, the data opens only with `keys/data-key.bin`, which is sealed by the keyring of the original account; a copied folder will not open elsewhere or after a keyring reset. Use the JSON export to move between computers.
- API keys are not in the JSON backup; add them again on the new machine. Settings, such as which modules are on, are part of the backup.
- After restoring a backup onto a machine without a usable key, the app makes sure "Encrypt the data file" is not shown as on while the file is plain.

## Deleting everything

Settings > Delete all my data (type `DELETE EVERYTHING`) removes the data file, `.bak`, all snapshots and kept copies, keys, the voice engine, `calendar.ics`, the model registry, logs and `bar.json`. It **cannot be undone** and keeps none of the copies above, so export a backup first if you might want your data back. Your exported JSON backups and your course-materials folder are not touched. It is not a secure wipe ([PRIVACY.md](PRIVACY.md)).

## Suggested routine

Export a JSON backup after big imports or weekly, keep it outside the data folder (for example on an external drive), and test a restore once. This is advice, not something the app enforces.
