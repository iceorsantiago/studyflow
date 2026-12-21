// Gemini over plain HTTPS (generateContent). The API key goes in a header, never in the URL.
const { denied } = require('../consent.cjs');
const { redact } = require('../log.cjs');
const DEFAULT_MODEL = 'gemini-3.8-flash';
// When the chosen model is overloaded (503 "high demand") or slow, the next of these is asked too.
// Checked 2026-11-02: gemini-3.8-flash took 106 s or returned 503 while these answered in 1-12 s.
const BACKUP_MODELS = ['gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash'];
const BUSY = new Set([500, 502, 503, 504]);

const cleanModels = (list) => [...new Set((Array.isArray(list) ? list : String(list || '').split(',')).map((m) => String(m).trim()).filter((m) => /^[a-z0-9][a-z0-9.-]{1,60}$/i.test(m)))];

/**
 * backupModels: the models asked when the chosen one is busy or slow (default BACKUP_MODELS, or the
 * SF_GEMINI_BACKUP_MODELS env var; a request may pass its own list, [] for none).
 */
function createGemini({ getKey, env = process.env, fetchImpl = fetch, log, consent = denied, retryDelayMs = 800, modelTimeoutMs = 90000, hedgeMs = 10000, backupModels = env.SF_GEMINI_BACKUP_MODELS != null ? cleanModels(env.SF_GEMINI_BACKUP_MODELS) : BACKUP_MODELS }) {
  // Backup models that answered 404 (retired or unknown) are not asked again while the app runs.
  const retired = new Set();
  async function chat({ model, system, prompt, schema, backups }) {
    consent.require();
    const apiKey = await getKey();
    if (!apiKey) throw new Error('No Gemini API key is saved. Add it in Settings.');
    const base = (env.SF_GEMINI_BASE || 'https://generativelanguage.googleapis.com').replace(/\/$/, '');
    const chosen = model || DEFAULT_MODEL;
    const models = [chosen, ...(backups != null ? cleanModels(backups) : backupModels).filter((m) => m !== chosen && !retired.has(m))];
    const urlFor = (m) => base + '/v1beta/models/' + encodeURIComponent(m) + ':generateContent';
    const instruction = (system || '') + (schema ? '\n\nRespond with a single JSON object that validates against this JSON Schema, and nothing else:\n' + JSON.stringify(schema) : '');
    // temperature 0 matches the Ollama path, so the same day of notes gives the same records. The schema is also enforced by the API; if a model rejects that, we retry with the prompt-only schema.
    const makeBody = (enforce) => JSON.stringify({
      ...(instruction ? { systemInstruction: { parts: [{ text: instruction }] } } : {}),
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: 8000, temperature: 0, ...(schema ? { responseMimeType: 'application/json', ...(enforce ? { responseJsonSchema: schema } : {}) } : {}) }
    });
    const started = Date.now();
    const headers = { 'content-type': 'application/json', 'x-goog-api-key': apiKey };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const busy = (m, why) => Object.assign(new Error(`${m} busy`), { busy: true, why });

    // One model: retries a rate limit or a rejected schema on the same model. An overloaded model (5xx or no
    // answer in time) throws a "busy" error so the next model can take over. For the chosen model any other
    // HTTP answer is returned (its error is the one to show). A backup model's error never ends the race: it
    // only counts as "busy", so a 404/403 from a model the person never picked cannot cancel a good answer.
    async function attempt(m, signal, primary) {
      let enforce = !!schema, networkTries = 0, rateTries = 0;
      for (;;) {
        let response;
        try {
          response = await fetchImpl(urlFor(m), { method: 'POST', headers, body: makeBody(enforce), signal: AbortSignal.any([signal, AbortSignal.timeout(modelTimeoutMs)]) });
        } catch (error) {
          if (signal.aborted) throw Object.assign(new Error('superseded'), { aborted: true });
          if (error?.name === 'TimeoutError') throw busy(m, 'timeout');
          if (++networkTries <= 2) { await sleep(retryDelayMs * networkTries); continue; }
          throw new Error('Could not reach Gemini (' + redact(error?.cause?.code || error?.cause?.message || error?.message || 'network error') + '). Check your internet connection.');
        }
        if (BUSY.has(response.status)) throw busy(m, response.status);
        if (response.status === 429) {
          if (++rateTries <= 2) {
            const after = Number(response.headers.get('retry-after'));
            await sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 10) * 1000 : retryDelayMs * rateTries);
            continue;
          }
          // Free-tier limits are per model, so another model may still answer.
          throw busy(m, 429);
        }
        if (response.status === 400 && enforce) {
          const detail = (await response.clone().json().catch(() => ({})))?.error?.message || '';
          if (!/api key/i.test(detail)) { enforce = false; continue; }
        }
        if (!primary && !response.ok) {
          if (response.status === 404) { retired.add(m); log?.warn('gemini backup model unknown; not asked again this session', { model: m }); }
          throw busy(m, response.status);
        }
        return { response, data: await response.json().catch(() => ({})), model: m };
      }
    }

    // The chosen model goes first. If it is busy, or has not answered after hedgeMs, the next model is asked
    // as well; the first answer wins and the others are cancelled.
    const { response, data, model: used } = await new Promise((resolve, reject) => {
      const controllers = [], busyTried = [];
      let next = 0, pending = 0, done = false, timer = 0;
      const finish = (fn, value, keep) => { done = true; clearTimeout(timer); controllers.forEach((c) => c !== keep && c.abort()); fn(value); };
      const launch = () => {
        if (done || next >= models.length) return;
        const index = next++, m = models[index], controller = new AbortController();
        controllers.push(controller); pending++;
        clearTimeout(timer); timer = setTimeout(() => { log?.warn('gemini slow, asking the next model too', { model: m }); launch(); }, hedgeMs);
        attempt(m, controller.signal, index === 0).then((result) => { pending--; if (!done) finish(resolve, result, controller); }, (error) => {
          pending--;
          if (done || error.aborted) return;
          if (!error.busy) return finish(reject, error);
          busyTried.push({ model: m, why: error.why });
          log?.warn('gemini model busy', { model: m, why: error.why });
          launch();
          if (!pending && next >= models.length) finish(reject, busyTried.every((b) => b.why === 429) ? new Error('Gemini is rate-limiting requests (free tier limits). Your API key is fine; try again in a minute.') : busyError(busyTried.map((b) => b.model)));
        });
      };
      launch();
    });
    log?.info('gemini chat', { model: used, ...(used !== chosen ? { chosen } : {}), status: response.status, ms: Date.now() - started });
    model = used;
    if (!response.ok) {
      const message = redact(data?.error?.message || '');
      if (response.status === 400 && /api key/i.test(message)) throw new Error('Gemini rejected the API key. Check it in Settings.');
      if (response.status === 401 || response.status === 403) throw new Error('Gemini rejected the API key or this account cannot use that model. Check Settings.');
      if (response.status === 404) throw new Error('Gemini does not know the model "' + (model || '') + '". Pick another in Settings.');
      if (response.status === 429) throw new Error('Gemini is rate-limiting requests (free tier limits). Try again in a minute.');
      throw new Error('Gemini error ' + response.status + (message ? ': ' + message : ''));
    }
    if (data.promptFeedback?.blockReason && !data.candidates?.length) throw new Error('Gemini blocked this text (' + data.promptFeedback.blockReason + ').');
    const candidate = data.candidates?.[0];
    const text = (candidate?.content?.parts || []).map((part) => part.text || '').join('');
    if (!text) throw new Error('Gemini returned an empty answer' + (candidate?.finishReason ? ' (' + candidate.finishReason + ')' : '') + '.');
    if (candidate?.finishReason === 'MAX_TOKENS') throw new Error('Gemini ran out of room before finishing. Send a shorter text.');
    return text;
  }
  return { chat };
}

function busyError(models) {
  return new Error(`Gemini is overloaded right now (${models.join(', ')} did not answer). Your API key is fine; try again in a few minutes, or use Ollama.`);
}

module.exports = { createGemini, DEFAULT_MODEL, BACKUP_MODELS, cleanModels };
