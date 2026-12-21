#!/usr/bin/env bash
# Checks everything the app depends on and says what to do about anything missing. Changes nothing.
cd "$(dirname "$0")"
ok() { printf '  \033[32m✔\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
bad() { printf '  \033[31m✘\033[0m %s\n' "$*"; }
DATA="${XDG_DATA_HOME:-$HOME/.local/share}/studyflow"
STATE="${XDG_STATE_HOME:-$HOME/.local/state}/studyflow"
OLLAMA_URL="${SF_OLLAMA_URL:-http://127.0.0.1:11434}"
MODEL="${SF_OLLAMA_MODEL:-qwen2.5:7b}"

echo "System"
. /etc/os-release 2>/dev/null && ok "$PRETTY_NAME, $(uname -m), session: ${XDG_SESSION_TYPE:-?} / ${XDG_CURRENT_DESKTOP:-?}"
if command -v node >/dev/null; then
  v=$(node -p 'process.versions.node.split(".")[0]'); (( v >= 22 )) && ok "Node $(node -v)" || bad "Node $(node -v) is too old (need 22+): fnm use 24"
else bad "Node.js not found (install Node 24 with fnm)"; fi
[[ -x node_modules/electron/dist/electron ]] && ok "Electron $(node -p 'require("electron/package.json").version')" || warn "dependencies not installed: ./install.sh --dev-only"

echo "Data"
[[ -f "$DATA/studyflow-data.json" ]] && ok "data file: $DATA/studyflow-data.json ($(stat -c '%s bytes, mode %a' "$DATA/studyflow-data.json"))" || warn "no data file yet (created on first start): $DATA/studyflow-data.json"
[[ -f "$STATE/logs/main.log" ]] && ok "log: $STATE/logs/main.log" || warn "no log yet: $STATE/logs/main.log"
[[ -x "$HOME/.local/bin/studyflow" ]] && ok "installed launcher: ~/.local/bin/studyflow" || warn "not installed as an app (./install.sh); ./run.sh works from the checkout"

echo "Keyring (for API keys saved in Settings)"
if busctl --user status org.freedesktop.secrets >/dev/null 2>&1; then ok "Secret Service available (gnome-keyring)"; else warn "no Secret Service: keys can only come from ~/.config/studyflow/.env"; fi
[[ -f "$HOME/.config/studyflow/.env" ]] && ok ".env present: ~/.config/studyflow/.env (mode $(stat -c %a "$HOME/.config/studyflow/.env"))"

echo "Ollama (local AI)"
if command -v ollama >/dev/null; then ok "ollama binary: $(command -v ollama)"; else warn "ollama not on PATH"; fi
if ver=$(curl -fsS -m 3 "$OLLAMA_URL/api/version" 2>/dev/null); then
  ok "Ollama running at $OLLAMA_URL ($ver)"
  if curl -fsS -m 3 "$OLLAMA_URL/api/tags" | grep -q "\"$MODEL\""; then ok "model $MODEL installed"; else bad "model $MODEL missing: ollama pull $MODEL"; fi
else bad "Ollama not reachable at $OLLAMA_URL: start it (systemctl --user start ollama, or ollama serve)"; fi
command -v nvidia-smi >/dev/null && ok "GPU: $(nvidia-smi --query-gpu=name,memory.total --format=csv,noheader 2>/dev/null)"

echo "Voice typing"
if [[ -x "$DATA/voice/engine/whisper-cli" ]]; then ok "whisper-cli built: $DATA/voice/engine/whisper-cli"
elif command -v whisper-cli >/dev/null; then ok "whisper-cli on PATH: $(command -v whisper-cli)"
else warn "speech engine not set up yet (Day Journal > Set up voice typing)"
  for t in cmake g++ tar; do command -v $t >/dev/null || bad "$t missing (needed to build the engine): sudo apt install cmake g++"; done; fi
[[ -f "$DATA/voice/ggml-small.bin" ]] && ok "speech model present" || warn "speech model not downloaded yet"
command -v pactl >/dev/null && ok "default microphone: $(pactl get-default-source 2>/dev/null)"
