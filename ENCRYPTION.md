# Encryption

What the code does today, from `src/main/store.cjs`, `datakey.cjs`, `secrets.cjs` and `main.cjs`. No independent
cryptographic review has been done, and none of this has been tested against an attacker. Evidence for each
statement is in [PRIVACY_REVIEW.md](PRIVACY_REVIEW.md).

In plain words: API keys are always sealed by your system keyring (or not saved at all). The main data file can be
encrypted if you ask; then it opens only on this computer, with your keyring unlocked. Several other files are never
encrypted. Nothing protects you from another program running as you while your keyring is unlocked.

## API keys (`secrets.cjs`)

- Saved with Electron `safeStorage` (`encryptStringAsync`). On Linux that is the system keyring (Secret Service, for
  example gnome-keyring or KWallet through libsecret). The app starts Chromium with `--password-store=gnome-libsecret`
  unless `SF_PASSWORD_STORE` says otherwise. The ciphertext is written to `keys/llm-key.bin`, `llm-key-gemini.bin` or
  `stt-key-openai.bin` under the data folder, mode 0600, folder 0700.
- If Chromium reports the `basic_text` backend (no keyring found), the app refuses to save keys, because that backend
  uses a fixed, public password. The error tells the user to use an environment variable or `.env` file instead.
- Alternative source: `SF_ANTHROPIC_API_KEY`, `SF_GEMINI_API_KEY`, `SF_OPENAI_API_KEY` in the environment or
  `~/.config/studyflow/.env` (also `<app folder>/.env` in development). Those are **plain text** on disk or in the
  process environment; the app does not encrypt them.
- A key saved on another computer cannot be decrypted here; the app logs a warning and falls back to the environment variable.
- Keys are used only in the main process and never sent to the window. The logger masks strings that look like
  Anthropic or Google keys (`log.cjs`); it has no pattern for OpenAI keys, and the code does not log keys. Masking is
  pattern-based, not a guarantee.
- Removing a key deletes its file here. It does not cancel the key with the provider.

## Data file encryption at rest (opt-in)

- Off by default (`encryptAtRest: false`). Turned on in Settings > Encrypt the data file. The switch only turns on if a
  real keyring key can be made or loaded (`store:can-encrypt`).
- `datakey.cjs` creates a random 32-byte key once (`crypto.randomBytes`), stores it hex-encoded and encrypted by
  `safeStorage` in `keys/data-key.bin` (0600). It creates a key only when a real keyring is available.
- `store.cjs` seals the whole JSON document with AES-256-GCM (`crypto.createCipheriv('aes-256-gcm')`, fresh 12-byte IV
  per write, authentication tag kept). The file becomes an envelope
  `{"studyflowEncrypted":1,"alg":"aes-256-gcm","iv":...,"tag":...,"data":...}` (base64). File names, sizes and modification times
  remain visible.
- Turning it on also seals the existing `.bak`, everything in `snapshots/` and the `.corrupt-*`, `.before-repair-*` and
  `.set-aside-*` files (after the next save). Copies made later, while encryption is on, are sealed when they are made.
  A copy is sealed in place (temp file, then rename), never deleted, and the exact bytes come back when it is opened (a
  damaged file that is not valid text is kept as base64 inside the envelope). If sealing a copy fails it is left as it
  was and a warning is logged.
- **If encryption is on and the key is not available, a save is refused** (`encryption-unavailable`): nothing is
  written, and the existing file and `.bak` are left as they are. The page shows the error until you unlock the keyring
  or turn encryption off.
- **At start** (`key-startup.cjs`): the window opens first and the data key is loaded from the keyring in the background. Reading the data file waits for it, but at most 8 seconds (`SF_KEY_TIMEOUT_MS` changes the limit). If the keyring has not answered by then, the key counts as unavailable: an encrypted file stays locked, nothing is written, and the page shows "The system keyring did not answer in time. Your data was not touched" with a **Try again** button. A late answer from the keyring is still accepted on the next try. Saves are refused while the key is still loading. A plain (unencrypted) data file is not affected by the keyring wait beyond that limit.
- If an encrypted file cannot be opened, the store distinguishes `key-missing` (no `data-key.bin`) from `keyring-locked`
  (the keyring did not decrypt it), goes into a write-locked "blocked" state, and leaves the file untouched. You can then
  retry after unlocking, restore a snapshot or a backup, or start empty (the old files are renamed, never deleted).

### A gap to know about

When the page starts and finds the setting on but no key can be loaded or created (for example after restoring a
backup on a new computer with no keyring), **the page itself turns the setting off, shows a message, and records it in
the audit trail** (`checkEncryption` in `renderer/app.js`). The data is then saved as plain JSON. This is a visible
downgrade, not a silent one, but it is a downgrade. The main process refuses a plain save only while the setting is on.

## What this does not protect

- The key is only as safe as your keyring. Anyone logged in as you with the keyring unlocked can read it. There is no
  separate passphrase.
- Data is decrypted into memory in the main process and sent to the window; there is no memory protection. Swap and
  hibernation images are outside the app's control.
- Turning encryption on does not wipe the old plain bytes from the disk, and does not touch earlier backup exports you saved.
- JSON backups from Settings > Backup now are plain JSON, not encrypted.
- The model registry, the log files, `ui.json`, `calendar.ics` and `bar.json` (timer and next-class status) are plain
  files. `calendar.ics` contains your schedule and tasks in clear text.
- A temporary voice recording (`studyflow-voice-*.wav` in the temp folder) is plain until it is deleted a moment after transcription.
- Cloud providers receive text over TLS; their storage is theirs.
- Moving an encrypted data folder to another computer will not open it (the key is sealed by the original keyring). Use the JSON export.
- No key rotation or passphrase change feature exists.
- Windows behaviour (DPAPI-backed `safeStorage`) has not been verified.
