#!/usr/bin/env bash
# Starts the app from this checkout (development). Extra arguments go to Electron, e.g. ./run.sh --hidden
# Logs: ~/.local/state/studyflow/logs/main.log  (SF_LOG_STDERR=1 also prints them here)
set -euo pipefail
cd "$(dirname "$0")"
[[ -d node_modules/electron ]] || ./install.sh --dev-only
exec ./node_modules/.bin/electron . "$@"
