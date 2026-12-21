// Adaptive model routing against a mock Ollama (no real model is called).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir } = require('./helpers.cjs');
const { createRouter, classifyTask, validateSchema } = require('../../src/main/llm/router.cjs');

const GB = 1e9;
const MODELS = {
  'small:1b': { size: 0.8 * GB, ps: '1B', caps: ['completion'], ctx: 32768 },
  'mid:4b': { size: 3 * GB, ps: '4.2B', caps: ['completion', 'thinking'], ctx: 262144 },
  'big:9b': { size: 6.5 * GB, ps: '9.0B', caps: ['completion', 'vision'], ctx: 262144 },
  'embed:x': { size: 0.6 * GB, ps: '300M', caps: ['embedding'], ctx: 2048 }
};

// behave(model, n, body) -> { status, content } for /api/chat
async function mock(t, { models = MODELS, behave = () => ({ content: '{"title":"x","done":false}' }), tagsCaps = true } = {}) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    seen.push({ url: req.url, body });
    const send = (status, json) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(json)); };
    if (req.url === '/api/tags') return send(200, { models: Object.entries(models).map(([name, m]) => ({ name, model: name, digest: `d-${name}`, size: m.size, details: { family: 'f', parameter_size: m.ps, quantization_level: 'Q4_K_M', ...(tagsCaps ? { context_length: m.ctx } : {}) }, ...(tagsCaps ? { capabilities: m.caps } : {}) })) });
    if (req.url === '/api/show') { const m = models[body.model]; return m ? send(200, { capabilities: m.caps, details: {}, model_info: { 'f.context_length': m.ctx } }) : send(404, { error: 'no' }); }
    if (req.url === '/api/ps') return send(200, { models: [] });
    if (req.url === '/api/generate') return send(200, { done: true });
    if (req.url === '/api/chat') {
      const n = seen.filter((s) => s.url === '/api/chat' && s.body.model === body.model).length;
      const r = behave(body.model, n, body);
      if (r.status) return send(r.status, { error: r.error || 'x' });
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        res.write(JSON.stringify({ message: { thinking: 'hm' }, done: false }) + '\n');
        res.write(JSON.stringify({ message: { content: r.content }, done: false }) + '\n');
        return res.end(JSON.stringify({ message: { content: '' }, done: true, eval_count: 50, eval_duration: 1e9, load_duration: 2e8 }) + '\n');
      }
      return send(200, { message: { content: r.content }, eval_count: 5, eval_duration: 1e8 });
    }
    send(404, {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return { endpoint: `http://127.0.0.1:${server.address().port}`, seen };
}
const make = (t, m, extra = {}) => createRouter({ endpoint: m.endpoint, file: path.join(tempDir(t), 'reg.json'), vram: async () => ({ freeBytes: 5.5 * GB, totalBytes: 6 * GB }), ram: () => 12 * GB, ...extra });

test('registry: parses tags, excludes embedding-only models from chat, persists to the given file', async (t) => {
  const m = await mock(t); const r = make(t, m);
  const reg = await r.registry();
  assert.equal(reg.models.length, 4);
  const mid = reg.models.find((x) => x.name === 'mid:4b');
  assert.deepEqual([mid.sizeBytes, mid.parameterSize, mid.quantization, mid.contextLength, mid.chatCapable], [3 * GB, '4.2B', 'Q4_K_M', 262144, true]);
  assert.equal(reg.models.find((x) => x.name === 'embed:x').chatCapable, false);
  const d = await r.route({ effort: 'HIGH' });
  assert.ok(![d.model, ...d.fallbacks].includes('embed:x'));
  assert.ok(JSON.parse(fs.readFileSync(r.file, 'utf8')).models['mid:4b']);
});

test('registry: falls back to /api/show for capabilities and context; unreported capability is never guessed from the name', async (t) => {
  const m = await mock(t, { tagsCaps: false }); const r = make(t, m);
  const reg = await r.registry();
  assert.equal(reg.models.find((x) => x.name === 'big:9b').contextLength, 262144);
  assert.deepEqual(reg.models.find((x) => x.name === 'embed:x').capabilities, ['embedding']);
  assert.ok(m.seen.some((s) => s.url === '/api/show'));
});

test('registry: refresh sees installed and removed models and keeps measurements for unchanged ones', async (t) => {
  const models = { ...MODELS }; const m = await mock(t, { models }); const r = make(t, m);
  await r.probe('small:1b');
  delete models['big:9b']; models['new:2b'] = { size: 1.5 * GB, ps: '2B', caps: ['completion'], ctx: 8192 };
  const reg = await r.refresh();
  assert.ok(!reg.models.some((x) => x.name === 'big:9b'));
  assert.ok(reg.models.some((x) => x.name === 'new:2b'));
  assert.equal(reg.models.find((x) => x.name === 'small:1b').measured.jsonValidRate, 1);
});

test('probe: measures JSON validity, tokens/s, time to first answer and VRAM fit; rejects embedding models', async (t) => {
  const m = await mock(t, { behave: (model, n) => (model === 'mid:4b' && n === 2 ? { content: 'sure! here' } : { content: '{"title":"Buy milk","done":false}' }) });
  const r = make(t, m);
  const small = await r.probe('small:1b');
  assert.equal(small.measured.jsonValidRate, 1);
  assert.equal(small.measured.tokensPerSec, 50);
  assert.equal(typeof small.measured.firstAnswerMs, 'number');
  assert.equal(small.measured.fitsVram, 'yes');
  const big = await r.probe('big:9b');
  assert.equal(big.measured.fitsVram, 'partial'); // 6.5 GB * 1.15 > 5.5 GB free VRAM, but fits with CPU offload
  assert.equal((await r.probe('mid:4b')).measured.jsonValidRate, 0.5);
  await assert.rejects(() => r.probe('embed:x'), /does not report chat ability/);
});

test('probe: VRAM fit is unknown without nvidia-smi', async (t) => {
  const m = await mock(t); const r = make(t, m, { vram: async () => null });
  assert.equal((await r.probe('small:1b')).measured.fitsVram, 'unknown');
});

test('routing by effort: small for routine, large for HIGH, with different model sets', async (t) => {
  const m = await mock(t); const r = make(t, m);
  await r.probe('small:1b'); await r.probe('mid:4b'); await r.probe('big:9b');
  const low = await r.route({ effort: 'LOW', needsJson: true });
  assert.equal(low.model, 'small:1b');
  assert.match(low.rationale, /tokens\/s|JSON-valid/);
  const med = await r.route({ effort: 'MEDIUM', needsJson: true });
  assert.equal(med.model, 'mid:4b'); // MEDIUM wants at least ~3B
  const high = await r.route({ effort: 'HIGH', needsJson: true });
  assert.equal(high.model, 'big:9b'); // does not fit VRAM alone, fits with partial CPU offload; non-thinking
  assert.match(high.rationale, /part of it on the processor/);
  assert.ok(high.fallbacks.includes('small:1b'));
  // LOW/MEDIUM never take a partially offloaded model
  assert.notEqual((await r.route({ effort: 'MEDIUM' })).model, 'big:9b');
  // hard cap: with little free RAM the big model is out for HIGH too
  const tight = make(t, m, { ram: () => 3 * GB }); await tight.refresh();
  assert.notEqual((await tight.route({ effort: 'HIGH' })).model, 'big:9b');
  // only one chat model installed
  const only = await mock(t, { models: { 'solo:3b': MODELS['mid:4b'], 'embed:x': MODELS['embed:x'] } });
  const d = await make(t, only).route({ effort: 'LOW' });
  assert.equal(d.model, 'solo:3b'); assert.deepEqual(d.fallbacks, []);
});

test('routing is by measured behaviour: a small model with poor JSON validity is not used for JSON work', async (t) => {
  const m = await mock(t, { behave: (model) => (model === 'small:1b' ? { content: 'not json' } : { content: '{"title":"a","done":false}' }) });
  const r = make(t, m);
  await r.probe('small:1b'); await r.probe('mid:4b');
  const d = await r.route({ effort: 'LOW', needsJson: true });
  assert.equal(d.model, 'mid:4b');
  const free = await r.route({ effort: 'LOW', needsJson: false });
  assert.equal(free.model, 'small:1b'); // plain text does not need valid JSON
});

test('context need: a model whose context is too small is skipped', async (t) => {
  const m = await mock(t); const r = make(t, m);
  const d = await r.route({ effort: 'LOW', estimatedPromptTokens: 100000 });
  assert.notEqual(d.model, 'small:1b');
});

test('overrides: global beats per-task beats preferred beats automatic; unknown override falls through', async (t) => {
  const m = await mock(t); const r = make(t, m);
  assert.equal((await r.route({ effort: 'LOW', task: 'classify', preferred: 'mid:4b', userOverrides: { global: 'big:9b', perTask: { classify: 'small:1b' } } })).model, 'big:9b');
  assert.equal((await r.route({ effort: 'LOW', task: 'classify', preferred: 'mid:4b', userOverrides: { perTask: { classify: 'big:9b' } } })).model, 'big:9b');
  assert.equal((await r.route({ effort: 'LOW', preferred: 'mid:4b' })).model, 'mid:4b');
  const bad = await r.route({ effort: 'LOW', userOverrides: { global: 'ghost:1b' } });
  assert.match(bad.rationale, /not an installed chat model/);
  assert.equal((await r.route({ effort: 'LOW', userOverrides: { global: 'embed:x' } })).model !== 'embed:x', true);
});

test('CRITICAL: requires approval and a validation pass', async (t) => {
  const m = await mock(t); const r = make(t, m);
  const d = await r.route({ effort: 'CRITICAL' });
  assert.equal(d.requiresApproval, true); assert.equal(d.requiresValidation, true);
  assert.equal((await r.route({ effort: 'HIGH' })).requiresApproval, false);
  const blocked = await r.run({ task: 'semester-closure-analysis', prompt: 'p' });
  assert.equal(blocked.needsApproval, true);
  assert.ok(!m.seen.some((s) => s.url === '/api/chat'));
});

test('CRITICAL run: a rejecting validation pass fails the attempt and escalates', async (t) => {
  let reviews = 0;
  const m = await mock(t, { behave: (model, n, body) => (body.messages[0].content.includes('strict reviewer') ? { content: JSON.stringify(++reviews === 1 ? { ok: false, issues: ['invented a date'] } : { ok: true, issues: [] }) } : { content: '{"a":1}' }) });
  const r = make(t, m);
  await r.probe('small:1b'); await r.probe('mid:4b');
  const out = await r.run({ task: 'data-migration-plan', prompt: 'plan', schema: { type: 'object', required: ['a'] }, approved: true });
  assert.equal(out.attempts.filter((a) => !a.ok).length, 1);
  assert.match(out.attempts[0].reason, /validation pass rejected/);
  assert.equal(out.attempts.at(-1).ok, true);
});

test('run: a model that 404s falls back to the next one', async (t) => {
  const m = await mock(t, { behave: (model) => (model === 'small:1b' ? { status: 404, error: 'model not found' } : { content: '{"title":"t","done":true}' }) });
  const r = make(t, m);
  await r.refresh();
  const out = await r.run({ task: 'classify', prompt: 'hi', schema: { type: 'object', required: ['title'], properties: { title: { type: 'string' } } } });
  assert.equal(out.attempts[0].model, 'small:1b'); assert.equal(out.attempts[0].reason, 'model missing');
  assert.notEqual(out.model, 'small:1b'); assert.deepEqual(out.parsed, { title: 't', done: true });
});

test('run: invalid JSON is retried once on the same model, then escalates', async (t) => {
  const m = await mock(t, { behave: (model) => (model === 'small:1b' ? { content: 'oops' } : { content: '{"title":"ok"}' }) });
  const r = make(t, m);
  await r.refresh();
  const schema = { type: 'object', required: ['title'], properties: { title: { type: 'string' } } };
  const out = await r.run({ task: 'classify', prompt: 'hi', schema });
  assert.deepEqual(out.attempts.map((a) => [a.model, a.ok]), [['small:1b', false], ['small:1b', false], [out.model, true]]);
  const retry = m.seen.filter((s) => s.url === '/api/chat' && s.body.model === 'small:1b')[1].body.messages.at(-1).content;
  assert.match(retry, /previous answer was rejected/);
});

test('run: schema violations and a custom validate() count as failures; everything failing throws with attempts', async (t) => {
  const m = await mock(t, { behave: () => ({ content: '{"title":5}' }) });
  const r = make(t, m);
  await r.refresh();
  await assert.rejects(() => r.run({ task: 'classify', prompt: 'hi', schema: { type: 'object', properties: { title: { type: 'string' } } } }), (e) => e.attempts.length >= 2 && /schema/.test(e.attempts[0].reason));
  const m2 = await mock(t, { behave: () => ({ content: '{"title":"x"}' }) });
  const r2 = make(t, m2); await r2.refresh();
  const out = await r2.run({ task: 'classify', prompt: 'p', schema: { type: 'object' }, validate: (v) => (v.title === 'x' ? true : 'bad') });
  assert.equal(out.attempts.length, 1);
});

test('log: one entry per run with task, model, rationale, outcome and ms, and never the prompt', async (t) => {
  const lines = [];
  const log = { info: (msg, data) => lines.push(JSON.stringify({ msg, ...data })), warn() {}, error() {} };
  const SECRET = 'my-private-diary-sentence-123';
  const m = await mock(t, { behave: () => ({ content: '{"title":"x"}' }) });
  const r = make(t, m, { log });
  await r.run({ task: 'summary', prompt: `${SECRET} and more`, system: 'sys-secret-456', schema: { type: 'object' } });
  const runLine = lines.find((l) => l.includes('route run'));
  const entry = JSON.parse(runLine);
  assert.equal(entry.task, 'summary'); assert.equal(entry.outcome, 'ok'); assert.ok(entry.model && entry.rationale && typeof entry.ms === 'number');
  assert.ok(!lines.join('\n').includes(SECRET)); assert.ok(!lines.join('\n').includes('sys-secret-456'));
});

test('loopback only', () => {
  assert.throws(() => createRouter({ endpoint: 'http://example.com:11434', file: '/tmp/x.json' }), /local Ollama/);
});

test('classifyTask: defaults with a reason, overridable, unknown kinds are routine', () => {
  assert.equal(classifyTask('calendar-normalize').effort, 'LOW');
  assert.equal(classifyTask('data-migration-plan').effort, 'CRITICAL');
  assert.ok(classifyTask('career-roadmap').reason);
  const o = classifyTask('summary', { summary: 'HIGH' });
  assert.deepEqual([o.effort, o.source], ['HIGH', 'override']);
  assert.equal(classifyTask('???').effort, 'MEDIUM');
});

test('validateSchema: types, required, enum, items, additionalProperties', () => {
  const s = { type: 'object', required: ['a'], additionalProperties: false, properties: { a: { enum: ['x', 'y'] }, b: { type: 'array', items: { type: 'integer' } } } };
  assert.deepEqual(validateSchema({ a: 'x', b: [1, 2] }, s), []);
  assert.equal(validateSchema({ b: [1.5] }, s).length, 2);
  assert.equal(validateSchema({ a: 'z' }, s).length, 1);
  assert.equal(validateSchema({ a: 'x', c: 1 }, s).length, 1);
});

test('HIGH prefers the larger non-thinking model over a thinking one; an override still wins', async (t) => {
  const models = { 'think:4b': { size: 3 * GB, ps: '4.2B', caps: ['completion', 'thinking'], ctx: 262144 }, 'plain:7b': { size: 4.7 * GB, ps: '7.6B', caps: ['completion'], ctx: 32768 }, 'think:9b': { size: 6.5 * GB, ps: '9B', caps: ['completion', 'thinking'], ctx: 262144 } };
  const m = await mock(t, { models }); const r = make(t, m);
  const d = await r.route({ effort: 'HIGH', needsJson: true });
  assert.equal(d.model, 'plain:7b');
  assert.equal((await r.route({ effort: 'HIGH', userOverrides: { global: 'think:9b' } })).model, 'think:9b');
});
