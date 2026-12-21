// Live check against the real local Ollama (not part of the default test run).
// Verifies: server reachable, model installed, structured JSON output, a realistic journal-style
// extraction, cancel, and timing. SF_OLLAMA_URL / SF_OLLAMA_MODEL override the defaults.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createOllama } = require('../../src/main/llm/ollama.cjs');

const url = process.env.SF_OLLAMA_URL || 'http://127.0.0.1:11434';
const model = process.env.SF_OLLAMA_MODEL || 'qwen2.5:7b';
const ollama = createOllama();
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

const status = await ollama.status(url, model);
check('Ollama is running', status.running, status.version || status.error);
check(`model ${model} is installed`, status.modelInstalled, status.models.join(', '));
if (!status.running || !status.modelInstalled) process.exit(1);

const schema = {
  type: 'object',
  properties: {
    activities: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, category: { type: 'string', enum: ['Study', 'Class', 'Gym', 'Rest', 'Other'] }, start: { type: 'string' }, end: { type: 'string' } }, required: ['title', 'category', 'start', 'end'] } },
    tasks: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, due: { type: 'string' } }, required: ['title', 'due'] } }
  },
  required: ['activities', 'tasks']
};
const system = 'Extract what the student did today. Times as HH:MM 24h. Today is Monday 2026-10-26. Dates as YYYY-MM-DD. Only include what the text says.';
const prompt = 'Estudié sistemas operativos de 2 a 4 de la tarde, después fui al gym a las 6. Tengo que entregar el informe de redes el jueves.';

let t0 = Date.now();
const first = await ollama.chat({ endpoint: url, model, system, prompt, schema });
const firstMs = Date.now() - t0;
let parsed = null;
try { parsed = JSON.parse(first); } catch {}
check('answer is valid JSON for the schema', parsed && Array.isArray(parsed.activities) && Array.isArray(parsed.tasks), first.slice(0, 200));
if (parsed) {
  // Models write times as "14:00" or "2026-10-26T14:00:00"; the app normalises both (normTime in app.js).
  const hm = (v) => (String(v).match(/(\d{1,2}):(\d{2})/) || [])[1]?.padStart(2, '0');
  check('study block 14:00-16:00 found', parsed.activities.some((a) => a.category === 'Study' && hm(a.start) === '14' && hm(a.end) === '16'), JSON.stringify(parsed.activities));
  check('gym around 18:00 found', parsed.activities.some((a) => a.category === 'Gym' && hm(a.start) === '18'));
  // Raw model date arithmetic is unreliable; the app snaps weekday mentions to real dates (snapDue), so this is informational.
  const due = parsed.tasks.find((t) => /redes|informe|network/i.test(t.title))?.due;
  console.log(`INFO  networks report due date from the raw model: ${due} (expected 2026-10-29; the app corrects weekday dates itself)`);
}
t0 = Date.now();
const second = await ollama.chat({ endpoint: url, model, system, prompt, schema });
check('deterministic (same answer twice)', second === first);
console.log(`      timing: first ${firstMs} ms (includes model load), warm ${Date.now() - t0} ms`);

const pending = ollama.chat({ endpoint: url, model, prompt: 'Write a 2000 word essay about cats.', requestId: 'live-cancel' });
setTimeout(() => ollama.cancel('live-cancel'), 300);
check('a running request can be cancelled', await pending.then(() => false, (e) => /cancelled/.test(e.message)));
check('a missing model gives an actionable error', await ollama.chat({ endpoint: url, model: 'no-such-model:1b', prompt: 'x' }).then(() => false, (e) => /"no-such-model:1b" is not downloaded yet\. Open AI setup/.test(e.message)));

console.log(failed ? `\n${failed} live check(s) failed` : '\nall live checks passed');
process.exit(failed ? 1 : 0);
