# Release procedure

How a StudyFlow release is made, checked and published. It describes `.github/workflows/release.yml`, `forge.config.js` and the npm scripts as they are today. Every release is built for Linux x64 (`.deb`, AppImage, zip) and Windows x64 (a per-user Squirrel installer `StudyFlow-X.Y.Z-Setup.exe` and a zip), from the same tag and with the same tests; both platforms are equally part of a release and both are reviewed before publishing. Nothing is signed yet (see section 4). A pushed `v*` tag makes a **draft** release; it is always reviewed and published by a person, never automatically.

## 1. Versioning

- Semantic versioning, `MAJOR.MINOR.PATCH`. While the major number is 0, a MINOR bump may change behaviour or the data format; a PATCH bump is fixes only.
- The version lives in one place: `version` in `package.json` (and the matching two entries in `package-lock.json`). Forge, the `.deb`, AppImage and zip file names, the About page and the Windows installer and its version information all read it.
- A data-format change is never silent: it needs a migration in `store.cjs`, a test, and a line in the changelog saying a copy is kept before the upgrade.
- The first version is `0.1.0` (Linux only); `0.2.0` adds Windows. `CHANGELOG.md` follows Keep a Changelog: `## [Unreleased]` on top, then `## [0.1.0] - 2026-12-22`; the sections titled "Imported baseline" below it are history from before this project and carry no version numbers. Before tagging, make the changelog heading `## [X.Y.Z] - date`, `package.json` and the tag `vX.Y.Z` agree: the release workflow refuses a tag that differs from `package.json` or a changelog heading without a real date, and takes the release notes from that changelog section. Nothing in the code uses the package version for data migrations: those use the data-format number in the data file, which is separate.

## 2. Prepare

1. Work on `main` with a clean tree (`git status` shows nothing).
2. Bump `version` in `package.json` and run `npm install --package-lock-only` so the lock file follows.
3. Changelog: turn `## [Unreleased]` in `CHANGELOG.md` into `## [X.Y.Z] - YYYY-MM-DD`, start a new empty `## [Unreleased]` above it, and update the version links at the bottom. Write for users: what they can do or what changed for them, not how the work was organised. Name any change to privacy behaviour, data format, or defaults explicitly.
4. If dependencies changed: `npm run licenses` (must end with "0 not allowed") and `npm run notices`, then commit `THIRD_PARTY_NOTICES.txt`.
5. Re-read the privacy documents against the code if anything touching network, storage or prompts changed: [NETWORK_ACTIVITY.md](NETWORK_ACTIVITY.md), [PRIVACY.md](PRIVACY.md), [DATA_PROCESSING.md](DATA_PROCESSING.md), [AI_AND_OLLAMA.md](AI_AND_OLLAMA.md), [BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md), [ENCRYPTION.md](ENCRYPTION.md). Update the status lines in `README.md` (test and platform claims) and the release reports.
6. Run, locally: `npm ci`, `npm run lint`, `npm test`, `npm run licenses`, and `./test.sh e2e` (a desktop session or `xvfb-run`; CI runs it too). On Windows the same with `node test/e2e/smoke.mjs` instead of `./test.sh e2e`. CI runs both platforms (`ci.yml`), and `build.yml` installs, starts and uninstalls the Windows installer on every push (`test/e2e/windows-install.mjs`): both must be green on the commit you tag. Record the real results in the release report; do not copy old numbers.
7. Personal-data and secret checks on the exact commit that will ship: gitleaks over the full history (`gitleaks detect --source . --config .gitleaks.toml --redact`, also run by `security.yml`), and a search of the tree for your own name, user name, e-mail address, school, home path and any private project name. Check `git log --format='%an <%ae>'` shows only the intended project identity.
8. Commit (`chore(release): X.Y.Z`, Conventional Commits) on a `release/vX.Y.Z` branch, open a pull request, and merge it once `ci`, `security` and `build` are green.

## 3. Tag and build

Tag the merged commit on `main` and push the tag:

```bash
git switch main && git pull
git tag -a vX.Y.Z -m "StudyFlow X.Y.Z"
git push origin vX.Y.Z
```

The tag starts `.github/workflows/release.yml`:

- Job `build-linux` (Ubuntu 24.04, Node 24, `contents: read`): checks that the tag equals `v` + the `package.json` version; installs `fakeroot`, `dpkg`, `squashfs-tools`, `zip` and `xvfb`; `npm ci`, lint, unit tests, the end-to-end smoke test under Xvfb and the licence check; `npm run make` (the `.deb`, the AppImage with its pinned, checksum-verified runtime, and the zip); a CycloneDX SBOM of the runtime dependencies. Kept as the workflow artifact `release-files-linux`.
- Job `build-windows` (Windows Server 2022, Node 24, `contents: read`): the same tag check; `npm ci`, lint, unit tests and the end-to-end smoke test; `npm run make` (Squirrel installer and zip). The installer `StudyFlow-Setup.exe` is renamed `StudyFlow-X.Y.Z-Setup.exe`; the zip is `StudyFlow-win32-x64-X.Y.Z.zip`. `RELEASES` and the `-full.nupkg` (Squirrel's update feed, which the app does not use) are left out. Kept as `release-files-windows`. The install/uninstall test is not repeated here; `build.yml` runs it on every push.
- Job `draft-release` (waits for both build jobs; the only one with `contents: write`, using `GITHUB_TOKEN`): checks that exactly the six expected files are there, writes `SHA256SUMS.txt` over all of them, takes the notes from the matching `CHANGELOG.md` section, adds download, checksum, SmartScreen and data-folder notes for both platforms, and runs `gh release create <tag> --draft --verify-tag`. The draft is not public until you publish it.

If either platform fails, no draft is made. Fix the problem and release a new version; never move or reuse a pushed tag.

Started by hand (Actions > release > Run workflow), the workflow only runs the two build jobs: useful to check a branch before tagging.

Building by hand on Linux instead (for example to inspect first): `npm ci && npm run make`, outputs under `out/make/` (`deb/x64/`, `AppImage/x64/`, `zip/linux/x64/`); then `sha256sum` them into `SHA256SUMS.txt` and `npm sbom --omit=dev --sbom-format cyclonedx > studyflow-sbom.cdx.json`. Without `fakeroot` (no sudo), build in a container such as `node:24-trixie`.

Building by hand on Windows: `npm ci` then `npm run make`, outputs under `out\make\` (`squirrel.windows\x64\StudyFlow-Setup.exe` and `zip\win32\x64\`); rename the installer to `StudyFlow-X.Y.Z-Setup.exe` and hash it with `Get-FileHash`. Node 22.13 or newer (the release uses Node 24; `build.yml` also builds on Node 26).

## 4. Signing options (none is configured today)

Packages are currently unsigned; the checksum file only detects corruption and tampering of a download if the checksum itself is trusted.

| Option | What it gives | Notes |
|---|---|---|
| Detached GPG signature of `SHA256SUMS.txt` (`gpg --armor --detach-sign SHA256SUMS.txt`) | Anyone with your public key can verify the checksums and so every file | Cheapest sensible step. Publish the key fingerprint in the README and on the repository profile. Sign on your own machine, never put the private key in a workflow. |
| GitHub build provenance (`actions/attest-build-provenance`) or Sigstore `cosign` keyless signing | Proves which workflow and commit produced a file | Needs a workflow change and `id-token: write`; verify with `gh attestation verify`. |
| Windows Authenticode certificate (OV/EV, or a cloud signing service) | Removes the "unknown publisher" SmartScreen warning over time | Costs money and needs a verified identity. Squirrel/Forge read the certificate from configuration; keep the certificate and password in encrypted CI secrets, never in the repository. Untested here. |
| Debian repository signing (`apt`) | Updates through apt | Out of scope until there is an apt repository. |

Whatever you choose, say plainly in the release notes whether the files are signed and how to verify them.

## 5. Review the draft release (checklist)

Before pressing Publish, on a machine that is not the build machine if possible:

- [ ] Every attached file is expected: only `studyflow_X.Y.Z_amd64.deb`, `StudyFlow-X.Y.Z-x64.AppImage`, `StudyFlow-linux-x64-X.Y.Z.zip`, `StudyFlow-X.Y.Z-Setup.exe`, `StudyFlow-win32-x64-X.Y.Z.zip`, `SHA256SUMS.txt`, `studyflow-X.Y.Z-sbom.cdx.json` and, if used, signatures. No `RELEASES`, `.nupkg` or anything else.
- [ ] `sha256sum -c SHA256SUMS.txt` passes on the downloaded files (all six lines).

Linux:

- [ ] `dpkg-deb -c` of the `.deb`: no `.env`, keys, data files, logs, notes, test files or home-directory paths; `chrome-sandbox` mode is the only setuid file; no world-writable files. `dpkg-deb -I` shows the right version, maintainer (`iceorsantiago <icepurpsanti@outlook.com>`) and dependencies.
- [ ] `npx @electron/asar list <app.asar>`: only `src/`, `assets/`, `calendars/`, `package.json`, `LICENSE`, `THIRD_PARTY_NOTICES.txt` and production `node_modules`. No `test/`, `docs/`, `packaging/`, `qa-evidence/`, `profiles/`, `output/`, `tmp/`, `.github/`, scripts, lint or build configuration, or documents of the working folder (`test/unit/forge-hooks.test.cjs` checks the ignore list).
- [ ] Search the unpacked package for your user name, home path and e-mail (`grep -ril`); expect nothing except the maintainer field of the `.deb`.
- [ ] Install the `.deb` in a clean virtual machine or container (not your own account), start it, create a profile, quit, remove it (`apt remove studyflow`; the data folder stays). Start the AppImage the same way. Confirm the empty first-run profile, no network traffic at start, and About shows the new version. In a Docker container Electron needs `--no-sandbox` (Docker's seccomp profile blocks its namespaces) and `xvfb-run`; a VM tests the menu entry and keyring too.
Windows (on a Windows 11 PC, in a fresh local account or a VM, not your everyday account):

- [ ] Download `StudyFlow-X.Y.Z-Setup.exe`, the Windows zip and `SHA256SUMS.txt` from the draft **in a browser**, so the files carry the downloaded-from-the-internet mark as a user's would (`Get-Item .\StudyFlow-X.Y.Z-Setup.exe -Stream Zone.Identifier` finds it).
- [ ] Checksum: run the PowerShell lines from the release notes exactly as written; they print `True`. Do the same for the zip.
- [ ] Version information: `(Get-Item .\StudyFlow-X.Y.Z-Setup.exe).VersionInfo | Format-List *` and the same for `studyflow.exe` from the zip: `CompanyName` is `iceorsantiago`, the version is X.Y.Z, and no field holds a personal name, user name or home path.
- [ ] Unzip the Windows zip, list `resources\app.asar` with `npx @electron/asar list` (the same rule as for Linux above), extract it, and search it and the rest of the unzipped folder for your name, user name, e-mail and home path (`findstr /s /i /m "<text>" *`). Expect nothing (`/home/web_user` inside bundled WebAssembly glue code is expected and harmless).
- [ ] SmartScreen: double-click the downloaded installer. "Windows protected your PC" appears; "More info" shows "Unknown publisher"; "Run anyway" installs. The release notes and the README describe exactly this.
- [ ] Install: no administrator prompt, the app opens, and the Start menu entry and Desktop shortcut show the StudyFlow name and icon. Confirm the empty first-run profile, create a profile, use it for a few minutes (a timer, a task, Settings), check that About shows X.Y.Z, and turn Start at sign-in on and off.
- [ ] Uninstall from Settings > Apps. StudyFlow is no longer running; the Start menu entry and Desktop shortcut are gone (none left behind, none broken); `%LOCALAPPDATA%\studyflow-data` and `%APPDATA%\studyflow` are still there with the data; `%LOCALAPPDATA%\StudyFlow` holds at most the Squirrel leftovers that [INSTALLATION_WINDOWS.md](INSTALLATION_WINDOWS.md) describes.
- [ ] Install again: the profile from before is there.

Both:

- [ ] The SBOM lists no development-only packages and `THIRD_PARTY_NOTICES.txt` matches it.
- [ ] Release notes: copied from the changelog, plus the download notes the workflow adds. They name both platforms (Linux x64, Windows x64), say the files are unsigned and how to check them on each (`sha256sum -c`, `Get-FileHash`), give the SmartScreen steps, where Windows keeps data and that uninstalling keeps it, and the privacy status ("no telemetry; cloud AI only if you turn it on"). They contain no personal data, no placeholder and no claim the reports do not support.
- [ ] The tag name equals `v` plus the `package.json` version, and the target commit is the one you tested.

Publish the draft by hand, with "Set as the latest release" ticked (the README links to the latest release). Afterwards download one Linux and one Windows file from the public page and re-check their checksums.

Older drafts: a draft made by an earlier tag and never published can stay a draft, be published as an older version, or be deleted (deleting a draft release keeps its tag). Decide before publishing the new version; if you publish an older one afterwards, check that "Latest" still points to the newest version. Never move or reuse a pushed tag.

## 6. What must never be uploaded

To a release, an issue, a workflow artifact, a pull request or any public place:

- Data of any real user, yours included: `studyflow-data*.json`, `.bak`, `snapshots/`, `.corrupt-*`, JSON backups, `calendar.ics`, `bar.json`, setup files (`profiles/`), exports, screenshots or recordings of real journal or well-being pages.
- Secrets: `.env` files, `keys/` (`llm-key*.bin`, `data-key.bin`), API keys, tokens, signing keys and certificates, the private GPG key.
- Logs that have not been read and cleaned (`main.log` holds file and folder names and the times you used cloud AI).
- The working-folder notes, reports with evidence and QA material (`qa-evidence/`, `beta-evidence/`, `output/`, `tmp/`), and `node_modules/` or the whole `out/` folder (only the `out/make` results are release files).
- Course material, voice recordings, downloaded voice models (`ggml-*.bin`) or any private project files.
- Anything built from a working tree with uncommitted changes. Release from a clean checkout of the tagged commit.

If something like this is uploaded by mistake: delete it, treat any secret in it as leaked and replace it, and remember that a published release asset may already have been copied.
