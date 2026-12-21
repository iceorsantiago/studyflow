## What and why

<!-- A short description of the change and the reason for it. -->

## Checklist

- [ ] `npm test` and `npm run lint` pass.
- [ ] Tests added or updated for logic changes, using made-up data only.
- [ ] No personal data anywhere in the diff: no real names, schools, handles, emails, local paths with a user name, private schedules, screenshots of real data, or logs.
- [ ] No secrets or keys (use the keyring or an untracked `.env`).
- [ ] New network calls are opt-in and listed in NETWORK_ACTIVITY.md; PRIVACY.md and DATA_PROCESSING.md updated if data handling changed.
- [ ] A change to the stored data format has a migration and a test and never overwrites unreadable data.
- [ ] Prompt or schema changes: I say below how I checked them on a real model, or that I did not.
- [ ] Dependency changes: `npm run licenses` passes and `THIRD_PARTY_NOTICES.txt` is regenerated (`npm run notices`).
- [ ] Documentation says only what the code does; anything I did not verify is marked as such.

## How I checked it

<!-- Commands run, what you saw, and what you could not check. -->
