// Cloud AI consent is enforced in the main process, whatever the renderer sends.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createConsent } = require('../../src/main/consent.cjs');
const { createClaude } = require('../../src/main/llm/claude.cjs');
const { createGemini } = require('../../src/main/llm/gemini.cjs');
const { createOpenAIStt } = require('../../src/main/stt-openai.cjs');

test('consent: off by default, follows the saved settings only', () => {
  const c = createConsent();
  assert.equal(c.granted(), false);
  c.update({ settings: { remoteEnabled: true } }); assert.equal(c.granted(), true);
  c.update({ settings: { remoteEnabled: 'yes' } }); assert.equal(c.granted(), false);
  c.update({ settings: { remoteEnabled: true } }); c.update({}); assert.equal(c.granted(), false);
  assert.throws(() => c.require(), /remote processing/i);
});

test('cloud clients refuse without consent and never touch the key or network', async () => {
  let keyReads = 0, fetched = 0;
  const getKey = async () => { keyReads++; return 'k-0123456789abcdefghij'; };
  const fetchImpl = async () => { fetched++; return new Response('{}'); };
  const consent = createConsent();
  await assert.rejects(createClaude({ getKey, consent }).chat({ prompt: 'p' }), /remote processing/i);
  await assert.rejects(createGemini({ getKey, consent, fetchImpl }).chat({ prompt: 'p' }), /remote processing/i);
  await assert.rejects(createOpenAIStt({ getKey, consent, fetchImpl }).transcribe(new Float32Array(32000)), /remote processing/i);
  // No consent object at all is also a refusal.
  await assert.rejects(createGemini({ getKey, fetchImpl }).chat({ prompt: 'p' }), /remote processing/i);
  assert.equal(keyReads, 0); assert.equal(fetched, 0);
});

test('with consent the clients proceed to the key check', async () => {
  const consent = createConsent(); consent.update({ settings: { remoteEnabled: true } });
  await assert.rejects(createClaude({ getKey: async () => '', consent }).chat({ prompt: 'p' }), /No Anthropic API key/);
});

test('cloud voice needs the separate speech consent as well as remote processing', async () => {
  let keyReads = 0, fetched = 0;
  const getKey = async () => { keyReads++; return 'sk-0123456789abcdefghij'; };
  const fetchImpl = async () => { fetched++; return new Response(JSON.stringify({ text: 'hello there' }), { status: 200 }); };
  const consent = createConsent();
  const stt = createOpenAIStt({ getKey, consent, fetchImpl });
  const audio = new Float32Array(32000);
  consent.update({ settings: { remoteEnabled: true } });                       // cloud AI on, speech consent missing
  await assert.rejects(stt.transcribe(audio), /Cloud voice typing is not allowed yet.*Send my recordings to OpenAI/);
  consent.update({ settings: { remoteEnabled: true, sttConsent: 'yes' } });     // not exactly true
  await assert.rejects(stt.transcribe(audio), /Cloud voice typing is not allowed/);
  consent.update({ settings: { remoteEnabled: false, sttConsent: true } });    // speech consent alone is not enough
  await assert.rejects(stt.transcribe(audio), /Remote processing is off/);
  assert.equal(keyReads, 0); assert.equal(fetched, 0);
  consent.update({ settings: { remoteEnabled: true, sttConsent: true } });
  assert.match(await stt.transcribe(audio), /hello there/i);
  assert.equal(fetched, 1);
  // cloud AI alone (Claude/Gemini) does not need the speech consent
  assert.doesNotThrow(() => { consent.update({ settings: { remoteEnabled: true } }); consent.require(); });
});
