// Claude through the official SDK. The key comes from secrets.cjs and never reaches the renderer.
const { denied } = require('../consent.cjs');
const { redact } = require('../log.cjs');
const DEFAULT_MODEL = 'claude-opus-5-5';

function loadSdk() {
  const mod = require('@anthropic-ai/sdk');
  return mod.default || mod;
}

function createClaude({ getKey, env = process.env, log, consent = denied, Anthropic = loadSdk() }) {
  async function chat({ model, system, prompt, schema }) {
    consent.require();
    const apiKey = await getKey();
    if (!apiKey) throw new Error('No Anthropic API key is saved. Add it in Settings.');
    const client = new Anthropic({ apiKey, baseURL: env.SF_LLM_BASE || undefined, maxRetries: 2, timeout: 120000 });
    const withFormat = { effort: 'low', ...(schema ? { format: { type: 'json_schema', schema } } : {}) };
    const base = { model: model || DEFAULT_MODEL, max_tokens: 8000, system, messages: [{ role: 'user', content: prompt }] };
    const started = Date.now();
    let response;
    try {
      // Refusal fallback is opt-in; if the API rejects any of these newer parameters we retry with the plain request.
      try { response = await client.beta.messages.create({ ...base, output_config: withFormat, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }); }
      catch (error) {
        if (!(error instanceof Anthropic.BadRequestError)) throw error;
        try { response = await client.messages.create({ ...base, output_config: withFormat }); }
        catch (error2) {
          if (!(error2 instanceof Anthropic.BadRequestError) || !schema) throw error2;
          response = await client.messages.create({ ...base, output_config: { effort: 'low' } });
        }
      }
    } catch (error) {
      log?.warn('claude request failed', { status: error?.status, error });
      if (error instanceof Anthropic.AuthenticationError) throw new Error('Claude rejected the API key. Check it in Settings.');
      if (error instanceof Anthropic.PermissionDeniedError) throw new Error('This Anthropic key cannot use that model. Check Settings.');
      if (error instanceof Anthropic.NotFoundError) throw new Error(`Claude does not know the model "${base.model}". Pick another in Settings.`);
      if (error instanceof Anthropic.RateLimitError) throw new Error('Claude is rate-limiting requests. Try again in a moment.');
      if (error instanceof Anthropic.APIConnectionTimeoutError) throw new Error('Claude took too long to answer. Try again.');
      if (error instanceof Anthropic.APIConnectionError) throw new Error('Could not reach Claude. Check your internet connection.');
      if (error instanceof Anthropic.InternalServerError) throw new Error('Claude is having trouble right now (server error). Try again later.');
      throw new Error(redact(error?.message || 'Claude request failed.'));
    }
    log?.info('claude chat', { model: response.model, ms: Date.now() - started, stop: response.stop_reason, in: response.usage?.input_tokens, out: response.usage?.output_tokens });
    if (response.stop_reason === 'refusal') throw new Error('Claude declined to process this text (' + (response.stop_details?.category || 'policy') + ').');
    if (response.stop_reason === 'max_tokens') throw new Error('Claude ran out of room before finishing. Send a shorter text.');
    return response.content.filter((block) => block.type === 'text').map((block) => block.text).join('');
  }
  return { chat };
}

module.exports = { createClaude, DEFAULT_MODEL };
