# Security

## Reporting a vulnerability

Please do not open a public issue, pull request or discussion for a security problem.

**Preferred: GitHub private vulnerability reporting.** On the repository page, open the **Security** tab and choose
**Report a vulnerability**. This reaches the maintainers privately and lets us work on a fix with you before anything is
public. (Maintainers: turn it on under Settings > Code security > Private vulnerability reporting; until it is on, the
button does not exist.)

If that is not available, open a public issue that says only that you have a security report and asks for a private
channel. Do not put details, proof-of-concept code or anyone's data in it. The project publishes no personal email
address for reports; the maintainers will name a private channel in their reply.

What helps: the version (Settings > About), your Linux distribution, what you did, what you expected, what happened,
and the smallest steps that reproduce it. **Do not send real personal data**: no data file, backup, journal text, API
key or log you have not cleaned. Use made-up data. If you found a real key or personal data in the repository, say where
and do not copy it anywhere.

What to expect (a goal, not a promise: this is a volunteer project with no bug bounty and no guaranteed response time):
an acknowledgement within about 7 days, a first assessment within about 30 days, and a fix released before details are
made public. We will credit you in the changelog if you want that, and not if you prefer not to be named. Please give us
a reasonable time (90 days is the usual) to fix a problem before you publish it. Only the latest released version and the
`main` branch are supported.

Reports about the privacy behaviour (data leaving the computer without your consent) are security reports: use the same
channel.

## Scope and threat model

StudyFlow is a single-user desktop app. It is designed against the threats below. "Residual risk" is what the design
does not cover. Evidence for each row is in [PRIVACY_REVIEW.md](PRIVACY_REVIEW.md).

| Threat | Mitigation in the code | Residual risk |
|---|---|---|
| A malicious page or script in the window reaching the system | `contextIsolation`, `sandbox`, no `nodeIntegration`; the only API is the `window.studyflow` preload bridge; CSP `default-src 'self'`; navigation to anything but the app's own file is blocked; new windows are denied (http(s) links go to the system browser) | The CSP allows `'unsafe-inline'` styles. Any XSS in the window would reach every IPC handler the bridge exposes (reading and saving your data, using a saved key subject to the consent check, fetching a confirmed URL) |
| The page reading arbitrary files | File read/extract/open resolve the real path (realpath) and must be inside the materials folder chosen in the native dialog; open is limited to document and image types (`fileaccess.cjs`) | Symlink and race edge cases beyond realpath were not tested here. The materials folder can be proposed once by the page if none is set and it lies inside your home folder |
| Oversized or malformed input over IPC | Handlers validate strings and sizes; saves are re-validated with `core.validateState` and capped at 200 MB | |
| Other local users reading your files | Data, key, calendar, status and log files are written with mode 0600, folders 0700 | Files you export use default permissions. `ui.json` is 0600 as well, and at start the data and state folders and the files in them (except the voice folder's programs) are tightened to 0700 / 0600. Root, or your own session with the keyring unlocked, can read everything |
| Data loss from crashes or bad updates | Atomic writes, `.bak`, 7 daily snapshots, a write lock after any unreadable file, migration chain; see [BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md) | |
| Key theft from disk | Keys sealed by the system keyring; refused when only `basic_text` exists | Keys in `.env` or the environment are plain text |
| Cloud leakage of private text | Reflections and the safety question go only to the local model. The main process refuses Claude, Gemini and OpenAI voice calls unless the saved setting `remoteEnabled` is true (`consent.cjs`), before it reads the key | Once consent is on, a compromised window could still send what it likes to the provider. The Gemini backup can send a request to Gemini when the local AI is slow. Journal context includes personal and well-being data. Voice entries are processed automatically by default |
| Silent downgrade of encryption | A save is refused when encryption is on and the key is unavailable (`store.cjs`) | The page turns the setting off (with a message and an audit line) when no keyring key exists, after which saves are plain |
| SSRF through "fetch schedule from a link" | http(s) only, no credentials in the URL, literal local/private names and addresses refused, the name is resolved and every answer must be public, on the first request and on each redirect hop (max 5), TLS always verified, 15 MB and 20 s limits | The connection is pinned to the address that was checked (Host, SNI and certificate checks still use the name), so DNS rebinding between check and connection is closed. Proxies are not specially handled |
| Tampering with the packaged app | Electron fuses: RunAsNode, NODE_OPTIONS and `--inspect` off; cookie encryption, asar integrity validation and OnlyLoadAppFromAsar on | Integrity validation depends on Electron platform support; unsigned packages are not verified by the OS. The `.deb` installs `chrome-sandbox` setuid root by design |
| Tampered downloads | The whisper.cpp source and models are pinned by URL, size and SHA-256 | The Ollama binary and models are fetched by Ollama itself, not verified by StudyFlow. A `whisper-cli` you choose yourself is run without checks beyond its name |
| Vulnerable dependencies | CI runs `npm audit --omit=dev --audit-level=high` and a licence check | The build-tool audit is report-only. Dependencies include a PDF parser, a Word parser and a spreadsheet parser that read files you give them or fetch from a link; a crafted file could exploit a bug in them |
| Redirected cloud traffic | Cloud base URLs are fixed in code | `SF_LLM_BASE`, `SF_GEMINI_BASE`, `SF_OPENAI_BASE` and `ANTHROPIC_BASE_URL` in the environment or `.env` send requests and keys elsewhere. Anyone who can edit your environment or `~/.config/studyflow/.env` can do this |

Only `file://` pages get microphone access, and only for audio. Other permission requests are refused.

## Not in scope or not done

- No protection against malware running as your user, or a compromised keyring.
- No code signing and no reproducible-build proof. The manual release workflow produces SHA-256 checksums and a CycloneDX SBOM next to `THIRD_PARTY_NOTICES.txt` (see [RELEASE_PROCEDURE.md](RELEASE_PROCEDURE.md)), but that workflow has not been run yet. No third-party penetration test, no fuzzing.
- Several files are never encrypted even when data encryption is on (`calendar.ics`, `bar.json`, logs, `ui.json`, backup exports,
  model registry, temporary voice files). The `.corrupt-*`, `.before-repair-*` and `.set-aside-*` copies are sealed like the main file. See [ENCRYPTION.md](ENCRYPTION.md).
- On Windows, API keys are sealed with DPAPI (Electron `safeStorage`) and data files rely on the per-user profile folder permissions instead of `0600`/`0700` modes. This is tested in CI and was checked by hand on Windows 11, but less thoroughly than on Linux ([INSTALLATION_WINDOWS.md](INSTALLATION_WINDOWS.md)).
- The end-to-end security checks in `test/e2e/smoke.mjs` (navigation blocking, file-access limits) were not re-run by the
  author of this document, because they start Electron. The unit tests for consent, schedule fetching, the store and the cloud
  clients (`test/unit/consent.test.cjs`, `schedule-fetch.test.cjs`, `store.test.cjs`, `llm.test.cjs`) were run on
  2026-12-18 and passed.

See [ENCRYPTION.md](ENCRYPTION.md), [NETWORK_ACTIVITY.md](NETWORK_ACTIVITY.md) and [PRIVACY.md](PRIVACY.md).
