// Speech-to-text with OpenAI's gpt-transcribe (opt-in, with the user's own API key and consent). The audio of one
// recording is sent as a 16 kHz WAV; the key stays in the main process. Used only for the Day Journal: the page never
// sends Reflect audio here. Docs: https://developers.openai.com/api/docs/guides/speech-to-text
const { wav16, finish } = require('./voice.cjs');
const { denied } = require('./consent.cjs');
const { redact } = require('./log.cjs');

const MODEL = 'gpt-transcribe';
const MAX_SECONDS = 360;
// Keywords: one line each, no < > or line breaks, or the API rejects the whole request.
const cleanKeywords = (list) => [...new Set((Array.isArray(list) ? list : []).map((k) => String(k).replace(/[<>\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()).filter((k) => k.length >= 2 && k.length <= 60))].slice(0, 40);

function createOpenAIStt({ getKey, env = process.env, fetchImpl = fetch, log, consent = denied, timeoutMs = 60000 }) {
  /**
   * @param {Float32Array|number[]} samples 16 kHz mono
   * @param {{ prompt?: string, keywords?: string[], languages?: string[] }} opts
   */
  async function transcribe(samples, { prompt = '', keywords = [], languages = [] } = {}) {
    consent.requireSpeech();
    const key = await getKey();
    if (!key) throw new Error('No OpenAI API key is saved. Add it in Settings > Voice typing.');
    const audio = samples instanceof Float32Array ? samples : Float32Array.from(samples || []);
    if (audio.length < 16000 * 0.5) return '';
    if (audio.length > 16000 * MAX_SECONDS) throw new Error('That recording is longer than 6 minutes. Record in shorter pieces.');
    const base = (env.SF_OPENAI_BASE || 'https://api.openai.com').replace(/\/$/, '');
    const form = new FormData();
    form.append('model', MODEL);
    form.append('file', new Blob([wav16(audio)], { type: 'audio/wav' }), 'speech.wav');
    form.append('response_format', 'json');
    if (prompt) form.append('prompt', String(prompt).slice(0, 800));
    for (const k of cleanKeywords(keywords)) form.append('keywords[]', k);
    for (const l of (languages || []).filter((x) => /^[a-z]{2}$/.test(x))) form.append('languages[]', l);
    let response;
    try {
      response = await fetchImpl(`${base}/v1/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      log?.warn('openai stt unreachable', { error: String(error?.name || error) });
      throw new Error(error?.name === 'TimeoutError' ? 'OpenAI took too long to answer.' : 'OpenAI could not be reached (no internet?).');
    }
    if (!response.ok) {
      let detail = ''; try { detail = redact((await response.json())?.error?.message || ''); } catch {}
      log?.warn('openai stt failed', { status: response.status });
      if (response.status === 401) throw new Error('OpenAI rejected the API key. Check it in Settings > Voice typing.');
      if (response.status === 429) throw new Error(/quota|billing|credit/i.test(detail) ? 'Your OpenAI account has no credit left for the API (a ChatGPT subscription does not include it).' : 'OpenAI is busy (too many requests). Try again in a moment.');
      throw new Error(`OpenAI could not transcribe this (HTTP ${response.status})${detail ? `: ${detail.slice(0, 160)}` : ''}.`);
    }
    const data = await response.json();
    return finish(String(data?.text || ''));
  }
  return { transcribe, MODEL };
}

module.exports = { createOpenAIStt, cleanKeywords };
