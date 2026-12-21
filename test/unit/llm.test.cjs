// Ollama, Gemini and Claude clients against local mock servers (no network, no real keys).
const test = require('node:test');
const assert = require('node:assert/strict');
const { mockServer, deadPort } = require('./helpers.cjs');
const { createOllama, baseUrl } = require('../../src/main/llm/ollama.cjs');
const allow = { granted: () => true, require() {} };
const { createGemini } = require('../../src/main/llm/gemini.cjs');
const { createClaude } = require('../../src/main/llm/claude.cjs');

const SCHEMA = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] };

// ---- Ollama
test('ollama: only loopback endpoints are accepted', () => {
  assert.equal(baseUrl('http://localhost:11434/'), 'http://localhost:11434');
  assert.equal(baseUrl('http://[::1]:11434'), 'http://[::1]:11434');
  assert.throws(() => baseUrl('http://192.168.1.5:11434'), /Only a local/);
  assert.throws(() => baseUrl('http://localhost.evil.com:11434'), /Only a local/);
  assert.throws(() => baseUrl('file:///etc/passwd'), /Only a local/);
  assert.throws(() => baseUrl('nonsense'), /not a valid URL/);
});

test('ollama: chat sends model, schema, deterministic options and returns content', async (t) => {
  const srv = await mockServer(t, (r) => r.url === '/api/chat' && { json: { message: { content: '{"ok":true}' }, eval_count: 5 } });
  const out = await createOllama().chat({ endpoint: srv.url, model: 'qwen2.5:7b', system: 'sys', prompt: 'hi', schema: SCHEMA });
  assert.equal(out, '{"ok":true}');
  const body = srv.requests[0].body;
  assert.equal(body.model, 'qwen2.5:7b');
  assert.equal(body.stream, false);
  assert.deepEqual(body.format, SCHEMA);
  assert.deepEqual(body.options, { num_ctx: 8192, temperature: 0, seed: 7 });
  assert.deepEqual(body.messages.map((m) => m.role), ['system', 'user']);
});

test('ollama: missing model, server errors and a stopped server give clear messages', async (t) => {
  const srv = await mockServer(t, (r) => (r.body?.model === 'missing' ? { status: 404, json: { error: 'model not found' } } : { status: 500, json: { error: 'out of memory' } }));
  const ollama = createOllama();
  await assert.rejects(ollama.chat({ endpoint: srv.url, model: 'missing', prompt: 'x' }), /"missing" is not downloaded yet\. Open AI setup to download it/);
  await assert.rejects(ollama.chat({ endpoint: srv.url, model: 'big', prompt: 'x' }), /Ollama returned 500: out of memory/);
  const down = `http://127.0.0.1:${await deadPort()}`;
  await assert.rejects(ollama.chat({ endpoint: down, model: 'm', prompt: 'x' }), (e) => /Ollama\) is not running/.test(e.message) && /Open AI setup/.test(e.message) && !/doctor|systemctl|ollama pull/.test(e.message));
  await assert.rejects(ollama.tags(down), /Open AI setup/);
  await assert.rejects(ollama.chat({ endpoint: srv.url, model: '', prompt: 'x' }), /Choose an Ollama model/);
});

test('ollama: status reports version, models and whether the chosen model is installed, never throws', async (t) => {
  const srv = await mockServer(t, (r) => (r.url === '/api/version' ? { json: { version: '0.40.13' } } : r.url === '/api/tags' ? { json: { models: [{ name: 'qwen2.5:7b' }, { name: 'llama3:latest' }] } } : null));
  const ollama = createOllama();
  assert.deepEqual(await ollama.status(srv.url, 'qwen2.5:7b'), { running: true, version: '0.40.13', models: ['qwen2.5:7b', 'llama3:latest'], modelInstalled: true });
  assert.equal((await ollama.status(srv.url, 'llama3')).modelInstalled, true);
  assert.equal((await ollama.status(srv.url, 'mistral')).modelInstalled, false);
  const down = await ollama.status(`http://127.0.0.1:${await deadPort()}`, 'x');
  assert.equal(down.running, false);
  assert.match(down.error, /not running/);
});

test('ollama: a request can be cancelled', async (t) => {
  const srv = await mockServer(t, () => ({ hang: true }));
  const ollama = createOllama();
  const pending = ollama.chat({ endpoint: srv.url, model: 'm', prompt: 'x', requestId: 'r1' });
  setTimeout(() => ollama.cancel('r1'), 50);
  await assert.rejects(pending, /cancelled/);
});

// ---- Gemini
const geminiWith = (url, extra = {}) => createGemini({ consent: allow, getKey: async () => 'AIzaTESTKEY000000000000000', env: { SF_GEMINI_BASE: url }, retryDelayMs: 5, ...extra });
const geminiOk = (text, finishReason = 'STOP') => ({ json: { candidates: [{ content: { parts: [{ text }] }, finishReason }] } });

test('gemini: key goes in a header, never in the URL; schema is enforced', async (t) => {
  const srv = await mockServer(t, () => geminiOk('{"ok":true}'));
  assert.equal(await geminiWith(srv.url).chat({ model: 'gemini-x', system: 's', prompt: 'p', schema: SCHEMA }), '{"ok":true}');
  const req = srv.requests[0];
  assert.equal(req.url, '/v1beta/models/gemini-x:generateContent');
  assert.equal(req.headers['x-goog-api-key'], 'AIzaTESTKEY000000000000000');
  assert.doesNotMatch(req.url, /key=/);
  assert.deepEqual(req.body.generationConfig.responseJsonSchema, SCHEMA);
  assert.equal(req.body.generationConfig.temperature, 0);
});

test('gemini: retries 429/5xx, then succeeds', async (t) => {
  let n = 0;
  const srv = await mockServer(t, () => (++n < 3 ? { status: n === 1 ? 429 : 503, json: {}, headers: { 'retry-after': '0' } } : geminiOk('done')));
  assert.equal(await geminiWith(srv.url).chat({ prompt: 'p' }), 'done');
  assert.equal(srv.requests.length, 3);
});

test('gemini: falls back to prompt-only schema when the model rejects responseJsonSchema', async (t) => {
  const srv = await mockServer(t, (r) => (r.body.generationConfig.responseJsonSchema ? { status: 400, json: { error: { message: 'Invalid JSON schema field' } } } : geminiOk('{"ok":true}')));
  assert.equal(await geminiWith(srv.url).chat({ prompt: 'p', schema: SCHEMA }), '{"ok":true}');
  assert.equal(srv.requests.length, 2);
});

test('gemini: error mapping', async (t) => {
  const cases = [
    [{ status: 400, json: { error: { message: 'API key not valid' } } }, /rejected the API key/],
    [{ status: 403, json: {} }, /rejected the API key or this account/],
    [{ status: 404, json: {} }, /does not know the model/],
    [{ status: 429, json: {} }, /rate-limiting/],
    [{ json: { promptFeedback: { blockReason: 'SAFETY' } } }, /blocked this text \(SAFETY\)/],
    [{ json: { candidates: [{ content: { parts: [] }, finishReason: 'RECITATION' }] } }, /empty answer \(RECITATION\)/],
    [geminiOk('{"partial', 'MAX_TOKENS'), /ran out of room/]
  ];
  for (const [reply, expected] of cases) {
    const srv = await mockServer(t, () => reply);
    await assert.rejects(geminiWith(srv.url).chat({ model: 'm', prompt: 'p' }), expected);
  }
  await assert.rejects(createGemini({ consent: allow, getKey: async () => '' }).chat({ prompt: 'p' }), /No Gemini API key/);
  await assert.rejects(geminiWith(`http://127.0.0.1:${await deadPort()}`).chat({ prompt: 'p' }), /Could not reach Gemini/);
});

// ---- Claude (real SDK, mock API)
const claudeWith = (url) => createClaude({ consent: allow, getKey: async () => 'sk-ant-test-0000000000', env: { SF_LLM_BASE: url } });
const claudeMessage = (text, extra = {}) => ({ json: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 3, output_tokens: 2 }, ...extra } });

test('claude: sends structured output, low effort and the default refusal fallback', async (t) => {
  const srv = await mockServer(t, () => claudeMessage('{"ok":true}'));
  assert.equal(await claudeWith(srv.url).chat({ system: 's', prompt: 'p', schema: SCHEMA }), '{"ok":true}');
  const req = srv.requests[0];
  assert.ok([req.headers['x-api-key'], req.headers.authorization].some((h) => h && h.endsWith('sk-ant-test-0000000000')));
  assert.match(req.headers['anthropic-beta'], /server-side-fallback-2026-07-01/);
  assert.equal(req.body.model, 'claude-opus-5-5');
  assert.equal(req.body.fallbacks, 'default');
  assert.deepEqual(req.body.output_config, { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } });
  assert.equal(req.body.temperature, undefined);
});

test('claude: a 400 on the beta request retries without the beta, then without the schema', async (t) => {
  const srv = await mockServer(t, (r) => (r.body.fallbacks || r.body.output_config.format ? { status: 400, json: { type: 'error', error: { type: 'invalid_request_error', message: 'nope' } } } : claudeMessage('plain')));
  assert.equal(await claudeWith(srv.url).chat({ prompt: 'p', schema: SCHEMA }), 'plain');
  assert.equal(srv.requests.length, 3);
});

test('claude: error and stop-reason mapping', async (t) => {
  const err = (status, type) => ({ status, json: { type: 'error', error: { type, message: type } } });
  for (const [reply, expected] of [
    [err(401, 'authentication_error'), /rejected the API key/],
    [err(403, 'permission_error'), /cannot use that model/],
    [err(404, 'not_found_error'), /does not know the model/],
    [claudeMessage('', { stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'cyber' } }), /declined to process this text \(cyber\)/],
    [claudeMessage('{"cut', { stop_reason: 'max_tokens' }), /ran out of room/]
  ]) {
    const srv = await mockServer(t, () => reply);
    await assert.rejects(claudeWith(srv.url).chat({ prompt: 'p' }), expected);
  }
  await assert.rejects(createClaude({ consent: allow, getKey: async () => '' }).chat({ prompt: 'p' }), /No Anthropic API key/);
});

test('claude: unreachable API maps to a connection message', { timeout: 60000 }, async () => {
  await assert.rejects(claudeWith(`http://127.0.0.1:${await deadPort()}`).chat({ prompt: 'p' }), /Could not reach Claude/);
});

test('ollama: warm loads the model with an empty generate and keep_alive, never throws', async (t) => {
  const srv = await mockServer(t, () => ({ json: { done: true } }));
  assert.equal(await createOllama().warm(srv.url, 'qwen2.5:7b'), true);
  assert.equal(srv.requests[0].url, '/api/generate');
  // the same keep_alive and options as a real request, so the first request does not reload the model
  assert.deepEqual(srv.requests[0].body, { model: 'qwen2.5:7b', prompt: '', keep_alive: '20m', options: { num_ctx: 8192, temperature: 0, seed: 7 } });
  assert.equal(await createOllama().warm(`http://127.0.0.1:${await deadPort()}`, 'm'), false);
});

test('gemini: an overloaded model falls through to the next one (key stays the same)', async (t) => {
  const srv = await mockServer(t, (r) => (r.url.includes('gemini-3.8-flash') || r.url.includes('gemini-3.7-flash') ? { status: 503, json: { error: { status: 'UNAVAILABLE', message: 'high demand' } } } : geminiOk('from ' + r.url.split('/models/')[1].split(':')[0])));
  assert.equal(await geminiWith(srv.url).chat({ model: 'gemini-3.8-flash', prompt: 'p' }), 'from gemini-3.6-flash');
  assert.deepEqual(srv.requests.map((r) => r.url.split('/models/')[1].split(':')[0]), ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash']);
  assert.ok(srv.requests.every((r) => r.headers['x-goog-api-key'] === 'AIzaTESTKEY000000000000000'));
});

test('gemini: a model that does not answer in time is skipped; all busy says the key is fine', async (t) => {
  const slow = await mockServer(t, (r) => (r.url.includes('gemini-3.8-flash') ? { hang: true } : geminiOk('quick')));
  assert.equal(await geminiWith(slow.url, { modelTimeoutMs: 150 }).chat({ prompt: 'p' }), 'quick');
  const busy = await mockServer(t, () => ({ status: 503, json: {} }));
  await assert.rejects(geminiWith(busy.url).chat({ prompt: 'p' }), /Gemini is overloaded right now \(gemini-3\.8-flash, gemini-3\.7-flash, gemini-3\.6-flash, gemini-3\.5-flash did not answer\)\. Your API key is fine/);
});

test('gemini: a slow model gets company after a while; the first answer wins and the slow one is cancelled', async (t) => {
  const srv = await mockServer(t, (r) => (r.url.includes('gemini-3.8-flash') ? { hang: true } : geminiOk('from the backup')));
  const t0 = Date.now();
  assert.equal(await geminiWith(srv.url, { hedgeMs: 100 }).chat({ prompt: 'p' }), 'from the backup');
  assert.ok(Date.now() - t0 < 2000);
  assert.deepEqual(srv.requests.map((r) => r.url.split('/models/')[1].split(':')[0]), ['gemini-3.8-flash', 'gemini-3.7-flash']);
});

test('gemini: a rate limit on one model does not stop another model from answering', async (t) => {
  const srv = await mockServer(t, (r) => (r.url.includes('gemini-3.8-flash') ? { status: 429, json: {}, headers: { 'retry-after': '0' } } : geminiOk('other model')));
  assert.equal(await geminiWith(srv.url).chat({ prompt: 'p' }), 'other model');
  const limited = await mockServer(t, () => ({ status: 429, json: {}, headers: { 'retry-after': '0' } }));
  await assert.rejects(geminiWith(limited.url).chat({ prompt: 'p' }), /rate-limiting requests \(free tier limits\)\. Your API key is fine/);
});

test('SF-010: a backup model answering 404 or 403 never cancels the chosen model\'s good answer', async (t) => {
  for (const status of [404, 403]) {
    const srv = await mockServer(t, async (r) => {
      if (r.url.includes('gemini-3.8-flash')) { await new Promise((ok) => setTimeout(ok, 150)); return geminiOk('ready'); }
      return { status, json: { error: { message: status === 404 ? 'models/x is not found' : 'denied' } } };
    });
    assert.equal(await geminiWith(srv.url, { hedgeMs: 30 }).chat({ model: 'gemini-3.8-flash', prompt: 'p' }), 'ready', String(status));
  }
});

test('SF-010: a backup that answers 404 is not asked again this session; the list is configurable', async (t) => {
  const asked = [];
  const srv = await mockServer(t, async (r) => {
    const m = r.url.split('/models/')[1].split(':')[0]; asked.push(m);
    if (m === 'main-model') { await new Promise((ok) => setTimeout(ok, 120)); return geminiOk('main'); }
    return { status: 404, json: { error: { message: 'not found' } } };
  });
  const g = geminiWith(srv.url, { hedgeMs: 20, backupModels: ['old-a', 'old-b'] });
  assert.equal(await g.chat({ model: 'main-model', prompt: 'p' }), 'main');
  assert.equal(await g.chat({ model: 'main-model', prompt: 'p' }), 'main');
  assert.deepEqual(asked.filter((m) => m.startsWith('old-')).sort(), ['old-a', 'old-b'], 'each retired backup asked once');
  // a request may bring its own list, or none
  asked.length = 0;
  assert.equal(await g.chat({ model: 'main-model', prompt: 'p', backups: [] }), 'main');
  assert.deepEqual(asked, ['main-model']);
});

test('SF-010: the chosen model\'s own error is still shown, and all models failing rejects', async (t) => {
  const srv = await mockServer(t, (r) => (r.url.includes('chosen') ? { status: 404, json: { error: { message: 'nope' } } } : geminiOk('backup')));
  await assert.rejects(geminiWith(srv.url, { hedgeMs: 1000 }).chat({ model: 'chosen', prompt: 'p' }), /does not know the model "chosen"/);
  const all = await mockServer(t, (r) => (r.url.includes('chosen') ? { status: 503, json: {} } : { status: 403, json: { error: { message: 'denied' } } }));
  await assert.rejects(geminiWith(all.url, { hedgeMs: 1000, backupModels: ['b1'] }).chat({ model: 'chosen', prompt: 'p' }), /overloaded/);
});

test('SF-012: a model download streams progress, reports Ollama errors and can be cancelled', async (t) => {
  const { createOllama } = require('../../src/main/llm/ollama.cjs');
  const http = require('node:http');
  const lines = [{ status: 'pulling manifest' }, { status: 'downloading', completed: 100, total: 1000 }, { status: 'downloading', completed: 1000, total: 1000 }, { status: 'verifying sha256 digest' }, { status: 'success' }];
  let mode = 'ok';
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const { model } = JSON.parse(body);
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    if (mode === 'error') { res.end(JSON.stringify({ error: `pull model manifest: file does not exist (${model})` }) + '\n'); return; }
    if (mode === 'hang') { res.write(JSON.stringify(lines[1]) + '\n'); return; }
    for (const l of lines) { res.write(JSON.stringify(l) + '\n'); await new Promise((r) => setTimeout(r, 5)); }
    res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const endpoint = `http://127.0.0.1:${server.address().port}`, ollama = createOllama();
  const seen = [];
  assert.equal(await ollama.pull({ endpoint, model: 'qwen2.5:3b', onProgress: (p) => seen.push(p) }), true);
  assert.deepEqual(seen.map((p) => p.status), lines.map((l) => l.status));
  assert.equal(seen[2].completed / seen[2].total, 1);
  mode = 'error';
  await assert.rejects(ollama.pull({ endpoint, model: 'nope:1b' }), /could not download "nope:1b": pull model manifest/);
  await assert.rejects(ollama.pull({ endpoint, model: 'bad name; rm' }), /not a valid model name/);
  mode = 'hang';
  const p = ollama.pull({ endpoint, model: 'qwen2.5:7b', requestId: 'r1' });
  setTimeout(() => ollama.cancel('r1'), 50);
  await assert.rejects(p, /Download cancelled/);
  await assert.rejects(ollama.pull({ endpoint: 'http://example.com', model: 'x' }), /Only a local Ollama endpoint/);
});

test('ollama: GPU use sets how many layers go on the graphics card (the rest runs from RAM)', async (t) => {
  const bodies = [];
  const ollama = createOllama({ fetchImpl: async (url, opts) => { bodies.push(JSON.parse(opts.body)); return new Response(JSON.stringify({ message: { content: 'ok' }, done: true })); } });
  for (const gpu of ['high', 'balanced', 'low', 'off']) await ollama.chat({ endpoint: 'http://127.0.0.1:11434', model: 'qwen2.5:7b', prompt: 'hi', gpu });
  await ollama.warm('http://127.0.0.1:11434', 'qwen2.5:7b', 'low');
  assert.deepEqual(bodies.map((b) => b.options.num_gpu), [undefined, 16, 8, 0, 8]);
});
