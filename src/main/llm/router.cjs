// Adaptive routing between the local Ollama models. Three parts:
//  - a capability registry (what is installed, what each model reports, what was measured on this machine),
//  - a router (effort + needs -> model, rationale, fallbacks, approval flag),
//  - run(): executes through createOllama().chat with JSON validation, one retry, escalation and fallback.
// Capabilities come from Ollama (/api/tags, /api/show), never from a model's name. Embedding-only models are never
// routed for chat. Only loopback endpoints are used (baseUrl from ollama.cjs). The execution log never holds a prompt.
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { createOllama, baseUrl } = require('./ollama.cjs');

const EFFORTS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const REGISTRY_VERSION = 1;
const REFRESH_TTL_MS = 30000;
const MIN_JSON_VALID = { LOW: 0.8, MEDIUM: 0.8, HIGH: 1, CRITICAL: 1 };

// ---- task kinds -> default effort. Overridable per call (see classifyTask).
const TASKS = {
  'journal-parse': ['MEDIUM', 'reads free speech into records; the user-selected model stays the default for journal flows', true],
  classify: ['LOW', 'a label from a short text', true],
  'extract-tasks': ['MEDIUM', 'pulls tasks and dates out of a longer text', true],
  'daily-plan': ['MEDIUM', 'orders known items; the arithmetic is done by code', true],
  'conflict-resolution': ['HIGH', 'weighs competing commitments', true],
  'goal-decomposition': ['HIGH', 'breaks a goal into steps that must be coherent', true],
  prioritize: ['MEDIUM', 'ranks a short list', true],
  'semester-closure-analysis': ['CRITICAL', 'affects what is recorded about a whole semester', true],
  'career-roadmap': ['HIGH', 'long-horizon advice the person will rely on', false],
  'calendar-normalize': ['LOW', 'mechanical clean-up of calendar rows', true],
  summary: ['LOW', 'short summary of text the person wrote', false],
  'schedule-extract': ['MEDIUM', 'turns a published schedule into structured rows', true],
  'data-migration-plan': ['CRITICAL', 'can change or lose the person\'s stored data', true]
};

/** Default effort for an app task kind: { kind, effort, needsJson, reason, source }. overrides: { [kind]: effort }. */
function classifyTask(kind, overrides = {}) {
  const key = String(kind || '');
  const forced = overrides && overrides[key];
  const known = TASKS[key];
  if (forced && EFFORTS.includes(forced)) return { kind: key, effort: forced, needsJson: known ? known[2] : false, reason: 'set by you for this kind of task', source: 'override' };
  if (known) return { kind: key, effort: known[0], needsJson: known[2], reason: known[1], source: 'default' };
  return { kind: key, effort: 'MEDIUM', needsJson: false, reason: 'unknown task kind, treated as routine', source: 'fallback' };
}

// ---- small JSON-schema validator (type, enum, const, properties, required, additionalProperties, items, min/max, anyOf).
function validateSchema(value, schema, at = '$') {
  if (!schema || typeof schema !== 'object') return [];
  const problems = [];
  const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
  if (Array.isArray(schema.anyOf)) {
    if (!schema.anyOf.some((s) => validateSchema(value, s, at).length === 0)) problems.push(`${at}: matches none of the allowed shapes`);
    return problems;
  }
  if (schema.type) {
    const types = [].concat(schema.type), actual = typeOf(value);
    if (!types.some((t) => t === actual || (t === 'number' && actual === 'integer'))) { problems.push(`${at}: expected ${types.join('|')}, got ${actual}`); return problems; }
  }
  if ('const' in schema && value !== schema.const) problems.push(`${at}: must be ${JSON.stringify(schema.const)}`);
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) problems.push(`${at}: not one of ${schema.enum.map((x) => JSON.stringify(x)).join(', ')}`);
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) problems.push(`${at}: below ${schema.minimum}`);
    if (typeof schema.maximum === 'number' && value > schema.maximum) problems.push(`${at}: above ${schema.maximum}`);
  }
  if (typeof value === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) problems.push(`${at}: too short`);
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) problems.push(`${at}: too long`);
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) problems.push(`${at}: needs at least ${schema.minItems} items`);
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) problems.push(`${at}: at most ${schema.maxItems} items`);
    if (schema.items) value.forEach((item, i) => problems.push(...validateSchema(item, schema.items, `${at}[${i}]`)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of schema.required || []) if (!(key in value)) problems.push(`${at}.${key}: missing`);
    const props = schema.properties || {};
    for (const [key, sub] of Object.entries(props)) if (key in value) problems.push(...validateSchema(value[key], sub, `${at}.${key}`));
    if (schema.additionalProperties === false) for (const key of Object.keys(value)) if (!(key in props)) problems.push(`${at}.${key}: not allowed`);
  }
  return problems.slice(0, 8);
}

/** Parses a model answer as JSON, tolerating a code fence or text around one object/array. Returns { ok, value, reason }. */
function parseJson(text) {
  const raw = String(text || '').trim();
  if (!raw) return { ok: false, reason: 'empty answer' };
  const candidates = [raw];
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) candidates.push(fence[1].trim());
  const a = raw.search(/[{[]/), b = Math.max(raw.lastIndexOf('}'), raw.lastIndexOf(']'));
  if (a >= 0 && b > a) candidates.push(raw.slice(a, b + 1));
  for (const c of candidates) { try { return { ok: true, value: JSON.parse(c) }; } catch {} }
  return { ok: false, reason: 'not valid JSON' };
}

// ---- GPU memory (nvidia-smi when present).
function nvidiaVram() {
  return new Promise((resolve) => {
    try {
      execFile('nvidia-smi', ['--query-gpu=memory.free,memory.total', '--format=csv,noheader,nounits'], { timeout: 4000, windowsHide: true }, (error, out) => {
        if (error) return resolve(null);
        const m = String(out).split('\n')[0].split(',').map((x) => Number(x.trim()));
        resolve(m.length === 2 && m.every(Number.isFinite) ? { freeBytes: m[0] * 1048576, totalBytes: m[1] * 1048576 } : null);
      });
    } catch { resolve(null); }
  });
}

const median = (xs) => { const s = xs.filter(Number.isFinite).sort((p, q) => p - q); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const paramBillions = (text) => { const m = String(text || '').match(/([\d.]+)\s*([BMK])/i); if (!m) return null; return Number(m[1]) * ({ B: 1, M: 1e-3, K: 1e-6 }[m[2].toUpperCase()]); };
// 'yes' = fits the free GPU memory; 'partial' = fits with part of the layers on the processor (needs the rest in free RAM,
// keeping 1.5 GB for the system, a hard cap); 'no' = would exceed GPU + RAM; 'unknown' = no GPU reading.
const fitsOf = (size, vram, ramFree = null) => {
  if (!vram || !size) return 'unknown';
  const need = size * 1.15;
  if (need <= vram.freeBytes) return 'yes';
  if (ramFree != null && need - vram.freeBytes <= ramFree - 1.5e9) return 'partial';
  return 'no';
};

const PROBE_SCHEMA = { type: 'object', properties: { title: { type: 'string', minLength: 1 }, done: { type: 'boolean' } }, required: ['title', 'done'], additionalProperties: false };
const PROBE_PROMPT = 'Sentence: "Buy milk tomorrow after class." Return JSON with "title" (the thing to do, a short phrase) and "done" (true only if the sentence says it is already finished).';

function createRouter({ endpoint, file, fetchImpl = fetch, log, ollama, vram = nvidiaVram, now = Date.now, probeTrials = 2, probeTimeoutMs = 180000, ram = () => require('node:os').freemem() } = {}) {
  const origin = baseUrl(endpoint);
  if (!file) throw new Error('A registry file path is required.');
  const api = ollama || createOllama({ fetchImpl, log });
  let registry = load();
  let refreshedAt = 0;
  let queue = Promise.resolve(); // run() calls go one at a time: two big models never load together
  let lastModel = '';

  function load() {
    try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (j && j.version === REGISTRY_VERSION && j.models && typeof j.models === 'object') return j; } catch {}
    return { version: REGISTRY_VERSION, updatedAt: null, models: {} };
  }
  function save() {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const temp = `${file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(registry, null, 2), { mode: 0o600 });
    fs.renameSync(temp, file);
  }
  async function getJson(route, body) {
    const response = await fetchImpl(`${origin}${route}`, { method: body ? 'POST' : 'GET', headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`Ollama returned ${response.status}`);
    return response.json();
  }

  /** Reads /api/tags (+ /api/show where tags leave a field out) and updates the registry; measurements survive while the digest is the same. */
  async function refresh() {
    const tags = await getJson('/api/tags');
    const found = {};
    for (const m of tags.models || []) {
      const name = m.name || m.model; if (!name) continue;
      const d = m.details || {};
      let capabilities = Array.isArray(m.capabilities) ? m.capabilities : null, contextLength = d.context_length || null, details = d;
      if (!capabilities || !contextLength) {
        try {
          const shown = await getJson('/api/show', { model: name });
          if (!capabilities && Array.isArray(shown.capabilities)) capabilities = shown.capabilities;
          details = { ...shown.details, ...d };
          if (!contextLength) { const info = shown.model_info || {}; const k = Object.keys(info).find((x) => x.endsWith('.context_length')); contextLength = k ? info[k] : null; }
        } catch {}
      }
      const prev = registry.models[name];
      found[name] = {
        name, digest: m.digest || '', sizeBytes: m.size || 0, parameterSize: details.parameter_size || '', quantization: details.quantization_level || '', family: details.family || '',
        contextLength: contextLength || null, capabilities: capabilities || [], capabilitiesReported: !!capabilities,
        chatCapable: !!capabilities && capabilities.includes('completion'),
        measured: prev && prev.digest === (m.digest || '') ? prev.measured || null : null
      };
    }
    registry = { version: REGISTRY_VERSION, updatedAt: new Date(now()).toISOString(), models: found };
    refreshedAt = now();
    save();
    return list();
  }
  async function ensureFresh() { if (!refreshedAt || now() - refreshedAt > REFRESH_TTL_MS) { try { await refresh(); } catch (error) { if (!Object.keys(registry.models).length) throw error; } } }
  const list = () => ({ updatedAt: registry.updatedAt, models: Object.values(registry.models).sort((a, b) => a.sizeBytes - b.sizeBytes).map((m) => ({ ...m })) });

  /** Short measured test of one model: JSON validity on a tiny schema, tokens/s, time to the first answer text, VRAM fit. */
  async function probe(model, { trials = probeTrials } = {}) {
    await ensureFresh();
    const entry = registry.models[model];
    if (!entry) throw new Error(`The model "${model}" is not installed.`);
    if (!entry.chatCapable) throw new Error(`The model "${model}" does not report chat ability, so it is not probed.`);
    const v = await vram(); // measured before the model loads, so its own weights are not counted as used
    const results = [];
    for (let i = 0; i < trials; i++) {
      const started = now();
      let ttfa = null, content = '', final = null, error = '';
      try {
        const response = await fetchImpl(`${origin}/api/chat`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(probeTimeoutMs),
          body: JSON.stringify({ model, stream: true, keep_alive: i === trials - 1 ? 0 : '5m', format: PROBE_SCHEMA, options: { num_ctx: 4096, temperature: 0, seed: 7, num_predict: 700 }, messages: [{ role: 'user', content: PROBE_PROMPT }] })
        });
        if (!response.ok) throw new Error(`Ollama returned ${response.status}`);
        const decoder = new TextDecoder(); let buffer = '';
        for await (const chunk of response.body) {
          buffer += decoder.decode(chunk, { stream: true });
          let nl;
          while ((nl = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, nl).trim(); buffer = buffer.slice(nl + 1);
            if (!line) continue;
            let ev; try { ev = JSON.parse(line); } catch { continue; }
            if (ev.error) throw new Error(String(ev.error));
            const piece = ev.message?.content || '';
            if (piece) { if (ttfa === null) ttfa = now() - started; content += piece; }
            if (ev.done) final = ev;
          }
        }
      } catch (e) { error = e.message; }
      const parsed = parseJson(content);
      const ok = !error && parsed.ok && validateSchema(parsed.value, PROBE_SCHEMA).length === 0;
      results.push({ ok, error, ttfa, loadMs: final?.load_duration ? Math.round(final.load_duration / 1e6) : null, tps: final?.eval_duration ? final.eval_count / (final.eval_duration / 1e9) : null, ms: now() - started });
    }
    // The first trial includes loading the model, so speed figures use the warm trials when there are any.
    const warm = results.length > 1 ? results.slice(1) : results;
    entry.measured = {
      probedAt: new Date(now()).toISOString(), trials: results.length,
      jsonValidRate: results.filter((r) => r.ok).length / Math.max(1, results.length),
      tokensPerSec: median(warm.map((r) => r.tps)) == null ? null : +median(warm.map((r) => r.tps)).toFixed(1),
      firstAnswerMs: median(warm.map((r) => r.ttfa)),
      loadMs: results[0].loadMs,
      fitsVram: fitsOf(entry.sizeBytes, v, ram()), freeVramBytes: v ? v.freeBytes : null, totalVramBytes: v ? v.totalBytes : null,
      lastError: results.find((r) => r.error)?.error || ''
    };
    save();
    log?.info('model probe', { model, jsonValidRate: entry.measured.jsonValidRate, tokensPerSec: entry.measured.tokensPerSec, firstAnswerMs: entry.measured.firstAnswerMs });
    return { ...entry };
  }

  // ---- routing
  const chatModels = () => Object.values(registry.models).filter((m) => m.chatCapable);
  const bill = (m) => paramBillions(m.parameterSize) ?? (m.sizeBytes ? m.sizeBytes / 6e8 : 0); // rough: a Q4 model is about 0.6 GB per billion
  const jsonRate = (m) => (m.measured ? m.measured.jsonValidRate : null);

  /** Dry-run decision. Never calls a model. */
  async function route({ effort = 'MEDIUM', needsJson = false, estimatedPromptTokens = 0, preferred, userOverrides = {}, task } = {}) {
    await ensureFresh();
    const level = EFFORTS.includes(effort) ? effort : 'MEDIUM';
    const requiresApproval = level === 'CRITICAL';
    const all = chatModels();
    const v = await vram();
    const need = Math.max(0, Number(estimatedPromptTokens) || 0) + 1024;
    const notes = [];
    if (!all.length) return { model: null, rationale: 'No installed model reports chat ability.', fallbacks: [], requiresApproval, requiresValidation: requiresApproval, effort: level };

    const ramFree = ram();
    const fits = (m) => (m.measured && m.measured.fitsVram !== 'unknown' && !v ? m.measured.fitsVram : fitsOf(m.sizeBytes, v, ramFree));
    const thinks = (m) => m.capabilities.includes('thinking');
    const okContext = (m) => !m.contextLength || m.contextLength >= need;
    const okJson = (m) => !needsJson || (jsonRate(m) == null ? true : jsonRate(m) >= MIN_JSON_VALID[level]);
    const speed = (m) => (m.measured?.tokensPerSec != null ? m.measured.tokensPerSec : null);
    const byName = (name) => all.find((m) => m.name === name || m.name === `${name}:latest`);
    const finish = (chosen, why, pool) => {
      const stronger = pool.filter((m) => m !== chosen && bill(m) > bill(chosen)).sort((a, b) => bill(a) - bill(b));
      const weaker = pool.filter((m) => m !== chosen && bill(m) <= bill(chosen)).sort((a, b) => bill(b) - bill(a));
      return { model: chosen.name, rationale: [...notes, why].join(' '), fallbacks: [...stronger, ...weaker].map((m) => m.name), requiresApproval, requiresValidation: requiresApproval, effort: level };
    };
    const pool = all.filter((m) => okContext(m));
    const usable = pool.length ? pool : all;
    if (!pool.length) notes.push(`No model lists a context of ${need} tokens; using the largest available.`);

    // 1. the person's own choice always wins
    const forced = userOverrides.global || (task && userOverrides.perTask && userOverrides.perTask[task]) || null;
    const forcedKind = userOverrides.global ? 'your global choice' : `your choice for "${task}"`;
    if (forced) {
      const m = byName(forced);
      if (m) return finish(m, `Using ${m.name}: ${forcedKind} wins over automatic routing.`, usable);
      notes.push(`${forcedKind} (${forced}) is not an installed chat model, so automatic routing was used.`);
    }
    // 2. the caller's preferred model, when it is able to do the job
    if (preferred) {
      const m = byName(preferred);
      if (m && okJson(m)) return finish(m, `Using ${m.name}: the caller's preferred model, installed and ${needsJson && jsonRate(m) != null ? `JSON-valid ${Math.round(jsonRate(m) * 100)}% when measured` : 'able to do this'}.`, usable);
      notes.push(`Preferred model ${preferred} is ${m ? 'measured too weak for JSON' : 'not installed'}; routing automatically.`);
    }
    // 3. by capability, measured speed, context and VRAM fit
    let cands = usable.filter(okJson);
    if (!cands.length) { notes.push('No model meets the measured JSON validity for this effort; choosing the best measured.'); cands = [...usable].sort((a, b) => (jsonRate(b) ?? 0) - (jsonRate(a) ?? 0)).slice(0, 1); }
    // LOW/MEDIUM stay fully on the GPU; HIGH/CRITICAL may use partial CPU offload (slower, but the person's own 7B already runs that way).
    const heavy = level === 'HIGH' || level === 'CRITICAL';
    const fitting = cands.filter((m) => (heavy ? fits(m) !== 'no' : fits(m) === 'yes' || fits(m) === 'unknown'));
    if (fitting.length && fitting.length < cands.length) notes.push(`${cands.length - fitting.length} model(s) skipped: they ${heavy ? 'exceed GPU memory plus free RAM' : 'do not fit fully in the free GPU memory'}.`);
    const field = fitting.length ? fitting : cands;
    let chosen, why;
    if (level === 'LOW' || level === 'MEDIUM') {
      // routine work: the fastest model that is measured good enough; unmeasured models rank after measured ones.
      const floor = level === 'MEDIUM' ? Math.min(3, Math.max(...field.map(bill))) : 0;
      const eligible = field.filter((m) => bill(m) >= floor) ;
      const arr = (eligible.length ? eligible : field).slice().sort((a, b) => {
        const ma = jsonRate(a) != null, mb = jsonRate(b) != null;
        if (ma !== mb) return ma ? -1 : 1;
        // measured speed, discounted by a slow time-to-first-answer (thinking models spend seconds before any text)
        const eff = (m) => (speed(m) == null ? null : speed(m) / (1 + (m.measured.firstAnswerMs || 0) / 5000));
        const sa = eff(a), sb = eff(b);
        // Speeds within 10% of each other are a tie (timing noise must not flip the choice); then the smaller model.
        if (sa != null && sb != null && Math.abs(sa - sb) > 0.1 * Math.max(sa, sb)) return sb - sa;
        return bill(a) - bill(b);
      });
      chosen = arr[0];
      why = `Using ${chosen.name} for ${level} work: ${speed(chosen) != null ? `${speed(chosen)} tokens/s measured` : 'not measured yet, smallest adequate model'}${needsJson && jsonRate(chosen) != null ? `, JSON-valid ${Math.round(jsonRate(chosen) * 100)}%` : ''}; a bigger model is kept as the fallback.`;
    } else {
      // HIGH / CRITICAL: the most capable model that fits; measured validity and speed break ties, not the name or the date.
      const arr = field.slice().sort((a, b) => {
        const ja = jsonRate(a) ?? 0.5, jb = jsonRate(b) ?? 0.5;
        if (needsJson && ja !== jb) return jb - ja;
        // a thinking model spends seconds to a minute before any text; prefer the larger non-thinking one
        if (thinks(a) !== thinks(b) && bill(thinks(a) ? b : a) >= 3) return thinks(a) ? 1 : -1;
        if (Math.abs(bill(a) - bill(b)) > 0.5) return bill(b) - bill(a);
        return (speed(b) ?? 0) - (speed(a) ?? 0);
      });
      chosen = arr[0];
      why = `Using ${chosen.name} for ${level} work: the most capable ${thinks(chosen) ? '' : 'non-thinking '}model that ${fits(chosen) === 'yes' ? 'fits the free GPU memory' : fits(chosen) === 'partial' ? 'fits with part of it on the processor' : 'is available'}${needsJson && jsonRate(chosen) != null ? `, JSON-valid ${Math.round(jsonRate(chosen) * 100)}%` : ''}.${requiresApproval ? ' CRITICAL: needs your approval and a validation pass.' : ''}`;
    }
    return finish(chosen, why, usable);
  }

  // ---- execution
  const missing = (e) => /not downloaded|not installed|404|not found/i.test(e.message || '');
  const unavailable = (e) => /took too long|not running|429|503|overload|cancelled|Ollama returned 5\d\d/i.test(e.message || '');

  async function makeRoom(model) {
    try {
      const ps = await getJson('/api/ps');
      const v = await vram();
      const target = registry.models[model]?.sizeBytes || 0;
      for (const loaded of ps.models || []) {
        const name = loaded.name || loaded.model;
        if (!name || name === model) continue;
        const tight = !v || (loaded.size_vram || loaded.size || 0) + target * 1.15 > v.totalBytes;
        if (tight) { await getJson('/api/generate', { model: name, prompt: '', keep_alive: 0 }); log?.info('model unloaded', { model: name, because: 'tight resources' }); }
      }
    } catch {}
  }

  async function runOnce(opts) {
    const { task = 'unspecified', effort, prompt, system, schema, validate, approved = false, userOverrides, preferred, estimatedPromptTokens, needsJson } = opts;
    const started = now();
    const cls = classifyTask(task);
    const level = EFFORTS.includes(effort) ? effort : cls.effort;
    const wantJson = !!schema || !!needsJson;
    const decision = await route({ effort: level, needsJson: wantJson, estimatedPromptTokens: estimatedPromptTokens ?? Math.ceil(String(prompt || '').length / 3.5), preferred, userOverrides, task });
    const attempts = [];
    const finishLog = (outcome, model) => log?.info('route run', { task, effort: level, model: model || decision.model, rationale: decision.rationale, outcome, ms: now() - started, attempts: attempts.length });
    if (!decision.model) { finishLog('no-model'); throw new Error(decision.rationale); }
    if (decision.requiresApproval && !approved) { finishLog('needs-approval'); return { text: '', parsed: null, model: decision.model, attempts, rationale: decision.rationale, needsApproval: true, requiresApproval: true }; }

    const order = [decision.model, ...decision.fallbacks].slice(0, 4);
    let sawModel = false;
    for (let i = 0; i < order.length; i++) {
      const model = order[i];
      if (lastModel && lastModel !== model) await makeRoom(model);
      lastModel = model;
      let hint = '';
      for (let tries = 0; tries < (wantJson ? 2 : 1); tries++) {
        const t0 = now();
        let text;
        try {
          text = await api.chat({ endpoint, model, prompt: hint ? `${prompt}\n\n${hint}` : prompt, schema: schema || undefined, system });
        } catch (error) {
          attempts.push({ model, ok: false, reason: missing(error) ? 'model missing' : unavailable(error) ? 'unavailable or timed out' : String(error.message).slice(0, 120), ms: now() - t0 });
          break; // next model
        }
        sawModel = true;
        let parsed = null, reason = '';
        if (wantJson) {
          const p = parseJson(text);
          if (!p.ok) reason = p.reason; else {
            parsed = p.value;
            const problems = schema ? validateSchema(parsed, schema) : [];
            if (problems.length) reason = `schema: ${problems.slice(0, 3).join('; ')}`;
          }
        } else if (!String(text || '').trim()) reason = 'empty answer';
        if (!reason && typeof validate === 'function') { try { const r = validate(parsed ?? text); if (r !== true && r !== undefined) reason = `check failed: ${typeof r === 'string' ? r.slice(0, 120) : 'rejected'}`; } catch (e) { reason = `check failed: ${String(e.message).slice(0, 80)}`; } }
        if (!reason && decision.requiresValidation) reason = await validationPass({ model, order, prompt, text });
        if (!reason) { attempts.push({ model, ok: true, reason: '', ms: now() - t0 }); finishLog('ok', model); return { text, parsed, model, attempts, rationale: decision.rationale }; }
        attempts.push({ model, ok: false, reason, ms: now() - t0 });
        hint = `Your previous answer was rejected (${reason}). Reply again with only the corrected answer${wantJson ? ' as valid JSON matching the required format' : ''}.`;
      }
    }
    finishLog(sawModel ? 'rejected' : 'unavailable');
    const last = attempts[attempts.length - 1];
    throw Object.assign(new Error(`No local model produced a usable answer (${last ? last.reason : 'no model ran'}).`), { attempts, rationale: decision.rationale });
  }

  // CRITICAL: a second pass (a different model when there is one) must confirm the answer answers the request.
  async function validationPass({ model, order, prompt, text }) {
    const checker = order.find((m) => m !== model) || model;
    const schema = { type: 'object', properties: { ok: { type: 'boolean' }, issues: { type: 'array', items: { type: 'string' } } }, required: ['ok', 'issues'] };
    try {
      const out = await api.chat({ endpoint, model: checker, schema, prompt: `You are a strict reviewer. REQUEST:\n${String(prompt).slice(0, 6000)}\n\nANSWER:\n${String(text).slice(0, 6000)}\n\nDoes the ANSWER correctly and completely do what the REQUEST asks, without inventing facts? Reply JSON {"ok": boolean, "issues": [short strings]}.` });
      const p = parseJson(out);
      if (!p.ok || validateSchema(p.value, schema).length) return 'validation pass gave no usable verdict';
      return p.value.ok ? '' : `validation pass rejected it: ${p.value.issues.slice(0, 2).join('; ').slice(0, 120)}`;
    } catch (error) { return `validation pass failed: ${String(error.message).slice(0, 80)}`; }
  }

  /** run({ task, effort, prompt, system, schema, validate, approved }) -> { text, parsed, model, attempts, rationale }. Serialised. */
  function run(opts = {}) {
    const next = queue.then(() => runOnce(opts));
    queue = next.catch(() => {});
    return next;
  }

  return { refresh, registry: async () => { await ensureFresh(); return list(); }, probe, route, run, classifyTask, file };
}

module.exports = { createRouter, classifyTask, validateSchema, parseJson, EFFORTS, TASKS };
