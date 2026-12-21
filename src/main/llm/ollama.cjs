// Local inference through Ollama's HTTP API. Only loopback endpoints are accepted, so journal text
// can never be sent to another machine through this path.
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const CHAT_TIMEOUT_MS = 300000;
const PROBE_TIMEOUT_MS = 4000;

// The app starts Ollama itself (ollama-service.cjs), so reaching this means starting it did not work.
// User-facing errors point at the in-app assistant ("Open AI setup"), never at developer tools.
const NOT_RUNNING = 'The local AI (Ollama) is not running and could not be started. Open AI setup to check it, or choose a cloud AI there.';

function baseUrl(endpoint) {
  let url;
  try { url = new URL(String(endpoint || '')); } catch { throw new Error('The Ollama address is not a valid URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || !LOOPBACK.has(url.hostname)) throw new Error('Only a local Ollama endpoint is allowed here.');
  return url.origin;
}

function createOllama({ fetchImpl = fetch, log } = {}) {
  const inflight = new Map();

  async function get(endpoint, route) {
    const origin = baseUrl(endpoint);
    let response;
    try { response = await fetchImpl(`${origin}${route}`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }); }
    catch { throw new Error(NOT_RUNNING); }
    if (!response.ok) throw new Error(`Ollama returned ${response.status}`);
    return response.json();
  }

  /** Installed models, as Ollama's /api/tags returns them. */
  const tags = (endpoint) => get(endpoint, '/api/tags');

  /** Running? Which version? Is the chosen model installed? Never throws. */
  async function status(endpoint, model) {
    try {
      const [version, list] = await Promise.all([get(endpoint, '/api/version'), get(endpoint, '/api/tags')]);
      const names = (list.models || []).map((m) => m.name || m.model).filter(Boolean);
      const wanted = String(model || '').trim();
      const installed = !wanted || names.some((n) => n === wanted || n === `${wanted}:latest` || n.split(':')[0] === wanted);
      return { running: true, version: version.version || '', models: names, modelInstalled: installed };
    } catch (error) {
      return { running: false, error: error.message, models: [], modelInstalled: false };
    }
  }

  // How much of the model sits on the GPU (Settings > GPU use): the rest runs from RAM on the processor. Layers on
  // the GPU for qwen2.5:7b (28 + output): high = Ollama decides (as many as fit), balanced / low / off fewer.
  const GPU_LAYERS = { high: null, balanced: 16, low: 8, off: 0 };
  // The same options for the warm-up and every request: different ones make Ollama reload the model.
  const runOptions = (gpu) => ({ num_ctx: 8192, temperature: 0, seed: 7, ...(GPU_LAYERS[gpu] != null ? { num_gpu: GPU_LAYERS[gpu] } : {}) });
  async function chat({ endpoint, model, prompt, schema, system, requestId, gpu = 'high' }) {
    const origin = baseUrl(endpoint);
    if (!model) throw new Error('Choose an Ollama model in Settings.');
    const controller = new AbortController();
    if (requestId) inflight.set(requestId, controller);
    const started = Date.now();
    let response;
    try {
      response = await fetchImpl(`${origin}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model, stream: false, keep_alive: '20m',
          ...(schema ? { format: schema } : {}),
          options: runOptions(gpu),
          messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }]
        }),
        signal: AbortSignal.any([AbortSignal.timeout(CHAT_TIMEOUT_MS), controller.signal])
      });
    } catch (error) {
      if (error?.name === 'TimeoutError') throw new Error('Ollama took too long to answer. Try again.');
      if (controller.signal.aborted) throw new Error('Ollama request cancelled.');
      throw new Error(NOT_RUNNING);
    } finally {
      if (requestId) inflight.delete(requestId);
    }
    if (response.status === 404) throw new Error(`The AI model "${model}" is not downloaded yet. Open AI setup to download it.`);
    if (!response.ok) {
      const detail = (await response.json().catch(() => ({})))?.error || '';
      throw new Error(`Ollama returned ${response.status}${detail ? `: ${detail}` : ''}`);
    }
    const result = await response.json();
    log?.info('ollama chat', { model, gpu, ms: Date.now() - started, evalCount: result.eval_count, tokPerS: result.eval_duration ? +(result.eval_count / (result.eval_duration / 1e9)).toFixed(1) : null });
    return result.message?.content || '';
  }

  /** Loads the model into memory ahead of the first real request (an empty generate with keep_alive). */
  async function warm(endpoint, model, gpu = 'high') {
    const origin = baseUrl(endpoint);
    if (!model) return false;
    try {
      const response = await fetchImpl(`${origin}/api/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, prompt: '', keep_alive: '20m', options: runOptions(gpu) }), signal: AbortSignal.timeout(CHAT_TIMEOUT_MS) });
      log?.info('ollama warm', { model, ok: response.ok });
      return response.ok;
    } catch { return false; }
  }

  /**
   * Vectors for short texts from a small embedding network, always on the processor and RAM (num_gpu 0) so the
   * chat model keeps the graphics card. Used to link what the person said to the things they track by meaning.
   */
  async function embed(endpoint, model, input) {
    const origin = baseUrl(endpoint);
    const texts = (Array.isArray(input) ? input : []).map((x) => String(x).slice(0, 2000)).slice(0, 400);
    if (!model || !texts.length) return [];
    const response = await fetchImpl(`${origin}/api/embed`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, input: texts, keep_alive: '30m', options: { num_gpu: 0 } }), signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error(`Ollama returned ${response.status}`);
    const data = await response.json();
    return Array.isArray(data.embeddings) ? data.embeddings : [];
  }

  /**
   * Downloads a model through Ollama (/api/pull, streamed). onProgress({ status, completed, total }) is called as
   * layers arrive. Cancel with cancel(requestId). Resolves true when Ollama reports success.
   */
  async function pull({ endpoint, model, requestId, onProgress = () => {} }) {
    const origin = baseUrl(endpoint);
    if (!/^[a-z0-9][a-z0-9._/-]*(:[a-z0-9._-]+)?$/i.test(String(model || ''))) throw new Error('That is not a valid model name.');
    const controller = new AbortController();
    if (requestId) inflight.set(requestId, controller);
    try {
      let response;
      try { response = await fetchImpl(`${origin}/api/pull`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, stream: true }), signal: controller.signal }); }
      catch { if (controller.signal.aborted) throw new Error('Download cancelled.'); throw new Error(NOT_RUNNING); }
      if (!response.ok || !response.body) { const detail = (await response.json().catch(() => ({})))?.error || ''; throw new Error(`Ollama could not download "${model}"${detail ? `: ${detail}` : ` (${response.status})`}.`); }
      const decoder = new TextDecoder(); let buffer = '', done = false;
      try {
        for await (const chunk of response.body) {
          buffer += decoder.decode(chunk, { stream: true });
          let nl;
          while ((nl = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, nl).trim(); buffer = buffer.slice(nl + 1);
            if (!line) continue;
            let event; try { event = JSON.parse(line); } catch { continue; }
            if (event.error) throw new Error(`Ollama could not download "${model}": ${event.error}`);
            onProgress({ status: String(event.status || ''), completed: Number(event.completed) || 0, total: Number(event.total) || 0 });
            if (event.status === 'success') done = true;
          }
        }
      } catch (error) { if (controller.signal.aborted) throw new Error('Download cancelled.'); throw error; }
      if (!done) throw new Error(`The download of "${model}" stopped before it finished. Try again; finished parts are kept.`);
      log?.info('ollama pull', { model });
      return true;
    } finally { if (requestId) inflight.delete(requestId); }
  }

  function cancel(requestId) { inflight.get(requestId)?.abort(); inflight.delete(requestId); return true; }

  return { tags, status, chat, pull, cancel, warm, embed };
}

module.exports = { createOllama, baseUrl, NOT_RUNNING };
