# AI and Ollama

AI is optional. Without it you can still log time, keep tasks, grades and goals; only the spoken/typed "Day Journal" interpretation, Reflect, briefs drafted by AI and the automatic weekly review need a model (the app has some deterministic fallbacks, for example `eventsFromWords` for deadlines, but these were not measured as a replacement).

## Providers

| | Ollama (default) | Claude | Gemini |
|---|---|---|---|
| Where | `http://127.0.0.1:11434`, loopback only | Anthropic API | Google Generative Language API |
| Default model | `qwen2.5:7b` | `claude-opus-5-5` | `gemini-3.8-flash` |
| Key | none | keyring or `SF_ANTHROPIC_API_KEY` | keyring or `SF_GEMINI_API_KEY` |
| Output | JSON schema (`format`) | `output_config.format` | `responseJsonSchema` |
| Determinism | temperature 0, seed 7, context 8192 | effort `low` | temperature 0 |

The model names are the code's defaults and are editable in Settings; they are not checked for existence by this document. Cloud providers are off unless you save a key and enable remote processing in the page.

## Ollama integration (`llm/ollama.cjs`, `ollama-service.cjs`, `llm/router.cjs`)

- **Endpoint safety**: only `localhost`, `127.0.0.1`, `::1` are accepted.
- **Discovery**: `/api/version`, `/api/tags` list installed models; `/api/show` gives each model's reported capabilities and context length. Capabilities come from Ollama, never from a model's name; embedding-only models are never used for chat.
- **Installing a model**: the AI setup assistant calls `/api/pull` with progress and cancel. Suggested models listed in the page: `qwen2.5:7b` (4.7 GB) and `qwen2.5:3b` (1.9 GB), with notes. StudyFlow does not install Ollama itself; install it from ollama.com or your package manager.
- **Lifecycle (optional, "manage Ollama")**: on start the app uses a running Ollama if there is one (and then never stops it). Otherwise it runs `systemctl --user start ollama.service` if that unit exists, or spawns `ollama serve` with flash attention and an 8-bit KV cache. On quit it stops only an Ollama that it started (tracked by a marker file). This setting can be turned off.
- **Warm-up**: an empty `/api/generate` with `keep_alive: 20m`; embeddings use `num_gpu: 0` (processor only).
- **Automatic model choice** (router, on by default, "autoModels"): for non-journal tasks it maps a task kind to an effort (LOW to CRITICAL), picks an installed model from its registry and measured behaviour (a small JSON probe, timing), validates JSON output against the schema, retries once, escalates or falls back, and flags some tasks for your approval. The journal flow keeps the model you selected. The registry is `model-registry.json` and never stores prompts.
- **Hardware check** (`hardware.cjs`, `model-fit.cjs`; panel in AI setup and Settings): read-only, installs and downloads nothing, result shown only in the window. It reports OS, CPU model and cores, RAM (`/proc/meminfo`), free disk, GPUs and Ollama's state. GPU sources, in order: `nvidia-smi` (name, total and free memory, driver), `rocm-smi`, AMD `amdgpu` totals from `/sys/class/drm`, and `lspci` for names only (no memory size); on Windows, PowerShell `Win32_VideoController` (untested). Intel GPUs and Apple silicon are named at best, never sized. It keeps *detected* (what the system reports) apart from *verified at run time* (Ollama answers; a loaded model really sits in graphics memory), asks the local Ollama only `GET /api/version`, `/api/tags`, `/api/ps`, labels each installed model `yes`/`partial`/`no`/`unknown` for fit, and gives a plain-language tier. A failing probe gives `unknown`, not an error. The estimate is a rule of thumb from model size and memory, not a benchmark. The model router and voice typing still read free GPU memory with `nvidia-smi` only.
- **Local-only features**: Reflect and the safety question never use cloud providers.
- **Cloud fallback**: with Ollama selected, a Gemini key, consent and the "Use Gemini as backup" switch on (off for new profiles), a slow or failed local answer races a Gemini request.
- **Status in Settings**: "Ollama ready" comes from a real check (is Ollama answering, is the chosen model installed), also after Save & check connection.
- **Models**: model files come from Ollama's registry; each model has its own licence, set by its publisher, which StudyFlow does not check or ship. Read it before use, especially for anything beyond personal study.

## Voice typing

Local whisper.cpp (`whisper-cli`): built from a pinned, checksum-verified source release with cmake, or taken from `SF_WHISPER_CLI` / PATH. Two models are offered (small, and large-v3-turbo quantized); downloads are pinned and verified. A Vulkan GPU build is used when the system packages are present (the "Accurate" model runs on the GPU, falling back to the processor when graphics memory is short). OpenAI `gpt-transcribe` is an opt-in cloud engine for the Day Journal only.

## Accuracy: what is and is not established

The design notes in [ARCHITECTURE.md](ARCHITECTURE.md) quote results (for example "57-58/61" on a recorded accuracy set) from the maintainers' own runs on one machine. Those logs (`qa-evidence/`) are not part of this repository, and this documentation did not reproduce them. Treat accuracy and speed numbers as unverified for your hardware. Small local models make mistakes; the review step exists for that reason.

Reflect is not therapy and does not diagnose. A keyword check (English and Spanish) runs before any AI and opens a support panel; it is not a guarantee of detecting a crisis.
