# Release procedure

How a StudyFlow release is made, checked and published. It describes `.github/workflows/release.yml`, `forge.config.js` and the npm scripts as they are today. **None of the release workflow has been run yet** (no release has been published), and nothing about Windows or signing has been exercised; each such step is marked. A release is always reviewed and published by a person, never automatically.

## 1. Versioning

- Semantic versioning, `MAJOR.MINOR.PATCH`. While the major number is 0, a MINOR bump may change behaviour or the data format; a PATCH bump is fixes only.
- The version lives in one place: `version` in `package.json` (and the matching two entries in `package-lock.json`). Forge, the `.deb` file name, the About page and the Windows installer all read it.
- A data-format change is never silent: it needs a migration in `store.cjs`, a test, and a line in the changelog saying a copy is kept before the upgrade.
- The first public version is `0.1.0`. `CHANGELOG.md` has a `0.1.0 (unreleased)` section; the sections titled "Imported baseline" below it are history from before this project and carry no version numbers. Before tagging, make the changelog heading (add the date), `package.json` and the tag `v0.1.0` agree. Nothing in the code uses the package version for data migrations: those use the data-format number in the data file, which is separate.

## 2. Prepare

1. Work on `main` with a clean tree (`git status` shows nothing).
2. Bump `version` in `package.json` and run `npm install --package-lock-only` so the lock file follows.
3. Changelog: rename the `Unreleased` section in `CHANGELOG.md` to the version and date, and start a new empty `Unreleased`. Write for users: what they can do or what changed for them, not how the work was organised. Name any change to privacy behaviour, data format, or defaults explicitly.
4. If dependencies changed: `npm run licenses` (must end with "0 not allowed") and `npm run notices`, then commit `THIRD_PARTY_NOTICES.txt`.
5. Re-read the privacy documents against the code if anything touching network, storage or prompts changed: [NETWORK_ACTIVITY.md](NETWORK_ACTIVITY.md), [PRIVACY.md](PRIVACY.md), [DATA_PROCESSING.md](DATA_PROCESSING.md), [AI_AND_OLLAMA.md](AI_AND_OLLAMA.md), [BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md), [ENCRYPTION.md](ENCRYPTION.md). Update the status lines in `README.md` (test and platform claims) and the release reports.
6. Run, locally: `npm ci`, `npm run lint`, `npm test`, `npm run licenses`, and `./test.sh e2e` from a desktop session (it opens a window). Record the real results in the release report; do not copy old numbers.
7. Personal-data and secret checks on the exact commit that will ship: gitleaks over the full history (`gitleaks detect --source . --config .gitleaks.toml --redact`, also run by `security.yml`), and a search of the tree for your own name, user name, e-mail address, school, home path and any private project name. Check `git log --format='%an <%ae>'` shows only the intended project identity.
8. Commit with a plain message, push, and make sure `ci`, `security` and `build` are green on GitHub.

## 3. Tag and build

The release workflow is started by hand (Actions > release > Run workflow) with the tag, for example `v0.3.0`.

- Job `build` (Windows 2022 and Ubuntu 24.04): `npm ci`, `npm test`, `npm run make`. On Linux it installs `fakeroot` and `dpkg` first. Outputs per Forge config: the `.deb` (Linux), a `.zip` (Linux and Windows) and a Squirrel installer `.exe` plus `.nupkg` (Windows). They are kept as workflow artifacts `dist-<os>`. The Windows half has never been run.
- Job `sbom-checksums`: `npm ci --ignore-scripts`; a CycloneDX SBOM of the runtime dependencies (`npm sbom --omit=dev --sbom-format cyclonedx`, saved as `studyflow-sbom.cdx.json`); `SHA256SUMS.txt` over every `.deb`, `.zip`, `.exe` and `.nupkg`; then `gh release create <tag> --draft --target <commit>`. The release is a **draft**: the tag does not exist until you publish it, and nothing is visible to the public.

Building by hand on Linux instead (for example to inspect first): `npm ci && npm run make:deb`, output `out/make/deb/x64/studyflow_<version>_amd64.deb`; then `sha256sum studyflow_*.deb > SHA256SUMS.txt` and `npm sbom --omit=dev --sbom-format cyclonedx > studyflow-sbom.cdx.json`.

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

- [ ] Every attached file is expected: only the `.deb`, `.zip`, `.exe`, `.nupkg` (as built), `SHA256SUMS.txt`, `studyflow-sbom.cdx.json` and, if used, signatures. Nothing else.
- [ ] `sha256sum -c SHA256SUMS.txt` passes on the downloaded files.
- [ ] `dpkg-deb -c` of the `.deb`: no `.env`, keys, data files, logs, notes, test files or home-directory paths; `chrome-sandbox` mode is the only setuid file; no world-writable files. `dpkg-deb -I` shows the right version, maintainer (`iceorsantiago <icepurpsanti@outlook.com>`) and dependencies.
- [ ] `npx @electron/asar list <app.asar>`: only `src/`, `assets/`, `calendars/`, `package.json`, `LICENSE`, `THIRD_PARTY_NOTICES.txt` and production `node_modules`. No `test/`, `qa-evidence/`, `profiles/`, `output/`, `tmp/`, `.github/`, scripts or documents of the working folder.
- [ ] Search the unpacked package for your user name, home path and e-mail (`grep -ril`); expect nothing.
- [ ] Install the `.deb` in a clean virtual machine or container (not your own account), start it, create a profile, quit. Confirm the empty first-run profile, no network traffic at start, and About shows the new version. This is the check that has not been done for any build so far.
- [ ] The SBOM lists no development-only packages and `THIRD_PARTY_NOTICES.txt` matches it.
- [ ] Release notes: copied from the changelog; they state the platform (Linux x64; Windows only if it was really built and tested), that the files are unsigned or how to verify signatures, the SHA-256 values, and the privacy status ("no telemetry; cloud AI only if you turn it on"). They contain no personal data and no claim the reports do not support.
- [ ] The tag name equals `v` plus the `package.json` version, and the target commit is the one you tested.

Publish the draft by hand. Afterwards download one file from the public page and re-check its checksum.

## 6. What must never be uploaded

To a release, an issue, a workflow artifact, a pull request or any public place:

- Data of any real user, yours included: `studyflow-data*.json`, `.bak`, `snapshots/`, `.corrupt-*`, JSON backups, `calendar.ics`, `bar.json`, setup files (`profiles/`), exports, screenshots or recordings of real journal or well-being pages.
- Secrets: `.env` files, `keys/` (`llm-key*.bin`, `data-key.bin`), API keys, tokens, signing keys and certificates, the private GPG key.
- Logs that have not been read and cleaned (`main.log` holds file and folder names and the times you used cloud AI).
- The working-folder notes, reports with evidence and QA material (`qa-evidence/`, `beta-evidence/`, `output/`, `tmp/`), and `node_modules/` or the whole `out/` folder (only the `out/make` results are release files).
- Course material, voice recordings, downloaded voice models (`ggml-*.bin`) or any private project files.
- Anything built from a working tree with uncommitted changes. Release from a clean checkout of the tagged commit.

If something like this is uploaded by mistake: delete it, treat any secret in it as leaked and replace it, and remember that a published release asset may already have been copied.
