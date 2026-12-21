// Pure maths: will a model fit, which tier is this machine, which installed model suits a task level.
// No I/O, no hardware calls, nothing is downloaded. Every formula is written out so it can be audited.
//
//   weights   = the model file size reported by Ollama (bytes; what is loaded is about the file size)
//   KV cache  = 2 (K and V) x layers x kvHeads x headDim x contextTokens x bytesPerElement
//               When the architecture is unknown: kvBytesPerToken ~ 16 KiB per billion parameters
//               (a Llama-3-8B-class model with grouped-query attention is 128 KiB per token at f16 = 16 KiB/B).
//   overhead  = 10% of weights + 0.3 GiB (compute buffers, runtime). An estimate, not a measurement.
//   fit       = gpu     weights+KV+overhead <= free VRAM
//               partial it does not fit VRAM but VRAM + usable RAM holds it (some layers run on the processor, slower)
//               cpu     no usable GPU, fits in usable RAM
//               no      does not fit anywhere
//               unknown a number needed for the answer is not known
//   usable RAM = available RAM minus a reserve for the rest of the system: max(2 GiB, 20% of total RAM).
const GiB = 1024 ** 3;
const KV_BYTES = { f16: 2, q8_0: 1, q4_0: 0.5 }; // StudyFlow starts Ollama with q8_0 (see ollama-service.cjs)
const EFFORTS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
// Task level -> the smallest model (billions of parameters) that is considered good enough. A documented policy
// choice, not a measurement: the existing probe-based router (llm/router.cjs) is what verifies real quality.
const LEVEL_MIN_B = { LOW: 0, MEDIUM: 3, HIGH: 7, CRITICAL: Infinity };
// Tier boundaries in billions of parameters of the largest Q4-class model that fits comfortably at 8192 tokens.
const TIER_BOUNDS = { standard: 4, advanced: 10 };
const Q4_BYTES_PER_B = 0.6e9; // about 0.6 GB per billion parameters at 4-bit quantization

const num = (x) => (Number.isFinite(x) && x > 0 ? x : null);

function paramBillions(text) {
  const m = String(text || '').match(/([\d.]+)\s*([BMK])/i);
  return m ? Number(m[1]) * ({ B: 1, M: 1e-3, K: 1e-6 }[m[2].toUpperCase()]) : null;
}

/** Bytes per token of KV cache. info: { layers, kvHeads, headDim } when known, else estimated from parameters. */
function kvBytesPerToken(model, kvType = 'q8_0') {
  const bytes = KV_BYTES[kvType] ?? KV_BYTES.f16;
  const { layers, kvHeads, headDim } = model.arch || {};
  if (num(layers) && num(kvHeads) && num(headDim)) return { value: 2 * layers * kvHeads * headDim * bytes, source: 'architecture' };
  const b = model.paramBillions ?? paramBillions(model.parameterSize) ?? (model.sizeBytes ? model.sizeBytes / Q4_BYTES_PER_B : null);
  if (!num(b)) return { value: null, source: 'unknown' };
  return { value: 16 * 1024 * b * (bytes / 2), source: 'estimated from parameter count' };
}

function usableRam(mem) {
  if (!mem || !num(mem.availableBytes)) return null;
  const reserve = Math.max(2 * GiB, 0.2 * (mem.totalBytes || 0));
  return Math.max(0, mem.availableBytes - reserve);
}

/**
 * model: { name, sizeBytes, parameterSize?, paramBillions?, arch? }
 * hw: { ram: { totalBytes, availableBytes }, gpus: [{ vramFreeBytes, vramTotalBytes }] }  (null fields = unknown)
 */
function estimateFit(model, hw = {}, { contextTokens = 8192, kvType = 'q8_0' } = {}) {
  const weights = num(model?.sizeBytes);
  const kv = kvBytesPerToken(model || {}, kvType);
  if (!weights) return { fit: 'unknown', reason: 'The model size is not known, so memory use cannot be estimated.', needBytes: null };
  const kvBytes = kv.value == null ? null : kv.value * contextTokens;
  const need = weights * 1.1 + 0.3 * GiB + (kvBytes || 0);
  const gpu = (hw.gpus || []).find((g) => num(g.vramFreeBytes));
  const vram = gpu ? gpu.vramFreeBytes : null;
  const ram = usableRam(hw.ram);
  const out = { needBytes: Math.round(need), weightsBytes: weights, kvCacheBytes: kvBytes == null ? null : Math.round(kvBytes), kvSource: kv.source, contextTokens, usableRamBytes: ram, freeVramBytes: vram };
  const gb = (b) => (b / GiB).toFixed(1);
  const note = kvBytes == null ? ' (cache size unknown, so this is a lower bound)' : '';
  if (vram != null && need <= vram) return { ...out, fit: 'gpu', reason: `About ${gb(need)} GB needed${note}; ${gb(vram)} GB of graphics memory is free, so it runs on the graphics card.` };
  if (vram != null && ram != null && need <= vram + ram) return { ...out, fit: 'partial', reason: `About ${gb(need)} GB needed${note}; only ${gb(vram)} GB of graphics memory is free, so part of it runs on the processor and is slower.` };
  if (vram == null && ram != null && need <= ram) return { ...out, fit: 'cpu', reason: `About ${gb(need)} GB needed${note}; no usable graphics memory was found, so it runs on the processor using ${gb(ram)} GB of free RAM. Expect it to be slow.` };
  if (ram == null && vram == null) return { ...out, fit: 'unknown', reason: 'Available memory could not be read, so fit is unknown.' };
  if (ram == null) return { ...out, fit: 'no', reason: `About ${gb(need)} GB needed${note}, more than the ${gb(vram)} GB of free graphics memory, and RAM could not be read.` };
  return { ...out, fit: 'no', reason: `About ${gb(need)} GB needed${note}; only ${gb(vram == null ? ram : vram + ram)} GB is available. It would likely run out of memory.` };
}

/** Largest Q4-class model (billions of parameters) this machine can hold at the given context, by the same formulas. */
function maxParamBillions(hw, contextTokens = 8192) {
  const vram = (hw.gpus || []).map((g) => g.vramFreeBytes).find(num) || 0;
  const ram = usableRam(hw.ram) || 0;
  const budget = vram >= 2 * GiB ? vram : ram; // a usable GPU is preferred; otherwise the processor path
  if (!budget) return null;
  // need(B) = 0.6e9*B*1.1 + 0.3GiB + 16KiB*B*(q8/f16 = 0.5)*ctx  -> solve for B
  const perB = Q4_BYTES_PER_B * 1.1 + 16 * 1024 * 0.5 * contextTokens;
  return Math.max(0, (budget - 0.3 * GiB) / perB);
}

/** Basic / Standard / Advanced with plain-language reasons. Unknown hardware gives 'Basic' with that said. */
function tierFor(hw, contextTokens = 8192) {
  const reasons = [];
  const b = maxParamBillions(hw, contextTokens);
  if (b == null && hw.ram && num(hw.ram.availableBytes)) return { tier: 'Basic', maxParamBillions: 0, confident: true, reasons: [`Only ${(hw.ram.availableBytes / GiB).toFixed(1)} GB of RAM is free and the system needs a reserve, so no model fits comfortably. Cloud AI or closing other programs would help.`] };
  if (b == null) return { tier: 'Basic', maxParamBillions: null, confident: false, reasons: ['Memory could not be read, so the safest tier is used. Models you already have installed still work.'] };
  const gpu = (hw.gpus || []).find((g) => num(g.vramFreeBytes) >= 2 * GiB);
  reasons.push(gpu ? `${(gpu.vramFreeBytes / GiB).toFixed(1)} GB of graphics memory is free${gpu.name ? ` on ${gpu.name}` : ''}.` : `No usable graphics memory found; models would run on the processor with ${(usableRam(hw.ram) / GiB).toFixed(1)} GB of usable RAM.`);
  reasons.push(`That holds a model of about ${b.toFixed(1)} billion parameters (4-bit) with an ${contextTokens}-token context.`);
  let tier = 'Basic';
  if (b >= TIER_BOUNDS.advanced) tier = 'Advanced'; else if (b >= TIER_BOUNDS.standard) tier = 'Standard';
  if (!gpu && tier === 'Advanced') { tier = 'Standard'; reasons.push('Without a graphics card large models are slow, so Advanced is capped at Standard.'); }
  reasons.push(`Tier rule: under ${TIER_BOUNDS.standard}B is Basic, ${TIER_BOUNDS.standard}B to ${TIER_BOUNDS.advanced}B is Standard, ${TIER_BOUNDS.advanced}B or more is Advanced.`);
  return { tier, maxParamBillions: +b.toFixed(2), confident: true, reasons };
}

const isEmbedding = (m) => /embed|bert|bge|minilm|rerank/i.test(`${m.name} ${m.family || ''}`) || (Array.isArray(m.families) && m.families.some((f) => /bert/i.test(f)));
const sizeB = (m) => m.paramBillions ?? paramBillions(m.parameterSize) ?? (m.sizeBytes ? m.sizeBytes / Q4_BYTES_PER_B : 0);

/**
 * Pure routing: task level + installed models + hardware -> a model, a reason and fallbacks. Never downloads.
 * Deterministic: ties are broken by name. When nothing fits, falls back to the smallest installed chat model and
 * says so; when nothing is installed, returns model: null and a message that points at AI setup.
 */
function routeByLevel({ level = 'MEDIUM', installed = [], hw = {}, contextTokens = 8192, pinned = '' } = {}) {
  const lvl = EFFORTS.includes(level) ? level : 'MEDIUM';
  const chat = installed.filter((m) => m && m.name && !isEmbedding(m)).map((m) => ({ ...m, _b: sizeB(m), _fit: estimateFit(m, hw, { contextTokens }) }))
    .sort((a, b) => a._b - b._b || String(a.name).localeCompare(String(b.name)));
  if (!chat.length) return { model: null, level: lvl, fallback: 'none-installed', reason: 'No chat model is installed. Open AI setup to choose and download one; nothing is downloaded automatically.', candidates: [] };
  const summary = (m) => ({ name: m.name, billions: m._b ? +m._b.toFixed(1) : null, fit: m._fit.fit });
  if (pinned) { const p = chat.find((m) => m.name === pinned); if (p) return { model: p.name, level: lvl, fallback: null, reason: `You chose ${p.name} for this; ${p._fit.reason}`, candidates: chat.map(summary) }; }
  const usable = chat.filter((m) => m._fit.fit === 'gpu' || m._fit.fit === 'cpu');
  const partial = chat.filter((m) => m._fit.fit === 'partial' || m._fit.fit === 'unknown');
  const pool = usable.length ? usable : partial;
  const min = LEVEL_MIN_B[lvl];
  let pick; let fallback = null; let why;
  if (pool.length) {
    if (lvl === 'LOW') { pick = pool[0]; why = 'a quick, light task: the smallest model that fits'; }
    else if (lvl === 'CRITICAL') { pick = pool[pool.length - 1]; why = 'an important task: the largest model that fits'; }
    else { pick = pool.find((m) => m._b >= min); if (!pick) { pick = pool[pool.length - 1]; fallback = 'smaller-than-wanted'; why = `a ${lvl.toLowerCase()} task would like a model of ${min}B or more, but the largest that fits is smaller`; } else why = `a ${lvl.toLowerCase()} task: the smallest model of ${min}B or more that fits`; }
    if (!usable.length) fallback = fallback || 'partial-fit';
  } else { pick = chat[0]; fallback = 'nothing-fits'; why = 'no installed model is expected to fit in memory, so the smallest one is used and may be slow or fail'; }
  return { model: pick.name, level: lvl, fallback, reason: `${pick.name}: ${why}. ${pick._fit.reason}`, candidates: chat.map(summary) };
}

module.exports = { estimateFit, kvBytesPerToken, usableRam, maxParamBillions, tierFor, routeByLevel, paramBillions, isEmbedding, TIER_BOUNDS, LEVEL_MIN_B, GiB };
