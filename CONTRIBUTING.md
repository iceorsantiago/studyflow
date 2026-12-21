# Contributing

Thanks for helping. StudyFlow is pre-release and the project is deliberately conservative about privacy and data safety.

## Before you start

- Read [DEVELOPMENT.md](DEVELOPMENT.md) and [ARCHITECTURE.md](ARCHITECTURE.md).
- Open an issue before a large change. Small fixes can go straight to a pull request.
- Licence: MIT. Contributions are accepted under the same licence.

## Pull request checklist

1. `npm test` and `npm run lint` pass. Add or update unit tests for any logic change, using made-up data.
2. No personal data anywhere: no real names, institutions, handles, email addresses, local paths or private schedules in code, tests, fixtures, docs or screenshots.
3. No secrets. Keys belong in the keyring or an untracked `.env`.
4. New network calls are listed in NETWORK_ACTIVITY.md and are opt-in; local-first behaviour stays the default.
5. Changes to the stored data format include a migration and a test, and never overwrite unreadable data.
6. Touching AI prompts or schemas: say how you checked behaviour on a real model, or say you did not.
7. Documentation says only what the code does. Mark anything you did not verify.
8. Small commits with a plain message explaining why.

9. If you add or update a dependency, run `npm run licenses` and `npm run notices` and commit the regenerated `THIRD_PARTY_NOTICES.txt`.

## Reporting bugs

Use the bug report form when you open an issue. Include the version (Settings > About), Linux distribution and desktop, what you did and what happened. Do not paste your data file, backups, screenshots of your journal, API keys, or names of people and schools. Logs (`~/.local/state/studyflow/logs/main.log`) can hold file and folder names: read them and remove anything private before attaching. Security issues: do not open a public issue, see [SECURITY.md](SECURITY.md).

## Behaviour

This project follows the [Code of Conduct](CODE_OF_CONDUCT.md). Be kind and constructive, and do not post other people's personal data.
