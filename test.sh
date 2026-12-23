#!/usr/bin/env bash
# Runs the test suites.
#   ./test.sh            unit tests + end-to-end smoke test
#   ./test.sh unit       unit tests only (no Electron, about 3 s)
#   ./test.sh e2e        smoke test only (opens a window on your desktop, or runs under xvfb-run without a display);
#                        SF_E2E_HEADLESS=1 uses Chromium's headless Ozone backend (no window; GTK still needs the display and D-Bus session),
#                        SF_E2E_KEYRING=1 to also exercise the real keyring
#   ./test.sh live       live checks with your local Ollama: the model itself, then the whole
#                        speak -> review -> schedule flow through the real UI, then the in-app
#                        Quick test benchmark (needs Ollama running; a few minutes)
set -euo pipefail
cd "$(dirname "$0")"
[[ -d node_modules ]] || ./install.sh --dev-only

unit() { node --test "test/unit/*.test.cjs"; }
# The smoke test needs a display: Electron's GTK layer aborts without one, even with Chromium's headless Ozone backend
# (SF_E2E_HEADLESS=1 hides the window inside a desktop session with a D-Bus session bus). With no display it runs under xvfb-run when that is installed.
e2e() {
  if [[ -z "${SF_E2E_HEADLESS:-}" && -z "${WAYLAND_DISPLAY:-}${DISPLAY:-}" ]]; then
    command -v xvfb-run >/dev/null || { echo "No display and no xvfb-run: run this from a desktop session (or install xvfb)." >&2; return 1; }
    xvfb-run -a node test/e2e/smoke.mjs
  else
    node test/e2e/smoke.mjs
  fi
}
live() { node test/live/ollama.mjs && node test/live/voice-journal.mjs && node test/live/benchmark.mjs; }

case "${1:-all}" in
  unit) unit ;;
  e2e) e2e ;;
  live|ollama) live ;;
  all) unit && e2e ;;
  *) echo "usage: $0 [unit|e2e|live|all]" >&2; exit 2 ;;
esac
