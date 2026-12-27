// secrets, materials, voice
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir, POSIX_MODES } = require('./helpers.cjs');
const { createSecrets } = require('../../src/main/secrets.cjs');
const materials = require('../../src/main/materials.cjs');
const { createVoice, wav16, finish, PINS } = require('../../src/main/voice.cjs');

// A reversible stand-in for Electron's safeStorage.
function fakeSafeStorage({ backend = 'gnome_libsecret', available = true } = {}) {
  const flip = (buf) => Buffer.from(buf.map((b) => b ^ 0x5a));
  return {
    getSelectedStorageBackend: () => backend,
    isAsyncEncryptionAvailable: async () => available,
    encryptStringAsync: async (s) => Buffer.concat([Buffer.from('ENC'), flip(Buffer.from(s))]),
    decryptStringAsync: async (b) => { if (b.subarray(0, 3).toString() !== 'ENC') throw new Error('bad'); return { result: flip(b.subarray(3)).toString(), shouldReEncrypt: false }; }
  };
}
const CLAUDE_KEY = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz';

test('secrets: save encrypts to a 0600 file, read and status report it, clear removes it', async (t) => {
  const dir = path.join(tempDir(t), 'keys');
  const s = createSecrets({ dir, safeStorage: fakeSafeStorage(), env: {} });
  assert.equal((await s.status()).claude, false);
  await s.save('claude', `  "${CLAUDE_KEY}"\n`);
  const file = path.join(dir, 'llm-key.bin');
  if (POSIX_MODES) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.doesNotMatch(fs.readFileSync(file, 'latin1'), /sk-ant/);
  assert.equal(await s.read('claude'), CLAUDE_KEY);
  assert.deepEqual(await s.status(), { encryption: true, backend: process.platform === 'win32' ? 'dpapi' : 'gnome_libsecret', claude: true, claudeSource: 'keyring', claudeDecrypts: true, gemini: false, geminiSource: null, geminiDecrypts: null, openai: false, openaiSource: null, openaiDecrypts: null });
  s.clear('claude');
  assert.equal(fs.existsSync(file), false);
});

test('secrets: a keyring that never answers does not hold up status (decrypts is null, "not checked")', async (t) => {
  const safeStorage = fakeSafeStorage();
  const s = createSecrets({ dir: path.join(tempDir(t), 'keys'), safeStorage, env: {} });
  await s.save('claude', CLAUDE_KEY);
  safeStorage.decryptStringAsync = () => new Promise(() => {}); // a hung or locked keyring
  const started = Date.now();
  const st = await s.status();
  assert.ok(Date.now() - started < 4000, 'status gave up waiting for the keyring');
  assert.equal(st.claude, true);
  assert.equal(st.claudeDecrypts, null);
});

test('secrets: refuses to store keys without a real keyring and validates the format', async (t) => {
  const dir = tempDir(t);
  await assert.rejects(createSecrets({ dir, safeStorage: fakeSafeStorage({ backend: 'basic_text' }), env: {}, platform: 'linux' }).save('claude', CLAUDE_KEY), /No system keyring/);
  await assert.rejects(createSecrets({ dir, safeStorage: fakeSafeStorage({ available: false }), env: {}, platform: 'linux' }).save('gemini', 'AIza' + 'x'.repeat(30)), /No system keyring/);
  const s = createSecrets({ dir, safeStorage: fakeSafeStorage(), env: {} });
  await assert.rejects(s.save('claude', 'hello'), /does not look like an Anthropic API key/);
  await assert.rejects(s.save('gemini', 'not<a>key!'.repeat(3)), /does not look like a Gemini API key/);
});

test('secrets: environment keys are a fallback, and an undecryptable saved key falls back to them', async (t) => {
  const dir = tempDir(t);
  const env = { SF_GEMINI_API_KEY: 'AIzaFROMENV00000000000000', SF_ANTHROPIC_API_KEY: CLAUDE_KEY };
  const s = createSecrets({ dir, safeStorage: fakeSafeStorage(), env });
  assert.equal(await s.read('gemini'), 'AIzaFROMENV00000000000000');
  assert.equal((await s.status()).geminiSource, 'env');
  fs.writeFileSync(path.join(dir, 'llm-key.bin'), 'DPAPI-blob-from-windows'); // cannot be decrypted here
  assert.equal(await s.read('claude'), CLAUDE_KEY);
});

test('secrets: status says whether each saved key decrypts on this computer, without returning the key', async (t) => {
  const dir = tempDir(t);
  const env = { SF_GEMINI_API_KEY: 'AIzaFROMENV00000000000000' };
  const s = createSecrets({ dir, safeStorage: fakeSafeStorage(), env });
  await s.save('openai', 'sk-' + 'o'.repeat(30));
  fs.writeFileSync(path.join(dir, 'llm-key.bin'), 'DPAPI-blob-from-windows'); // saved on another computer
  const st = await s.status();
  assert.equal(st.openaiDecrypts, true);
  assert.equal(st.claude, true); assert.equal(st.claudeSource, 'keyring'); assert.equal(st.claudeDecrypts, false); // still listed, so it can be removed
  assert.equal(st.geminiSource, 'env'); assert.equal(st.geminiDecrypts, null); // nothing saved to decrypt
  assert.doesNotMatch(JSON.stringify(st), /sk-o|AIza/, 'status never carries a key');
  // a backend that decrypts to nothing counts as not decryptable
  const empty = createSecrets({ dir, safeStorage: { ...fakeSafeStorage(), decryptStringAsync: async () => ({ result: '' }) }, env: {} });
  assert.equal((await empty.status()).openaiDecrypts, false);
});

// ---- materials
function minimalPdf(text) {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  const stream = `BT /F1 12 Tf 20 100 Td (${text}) Tj ET`;
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = '%PDF-1.4\n';
  const offsets = objs.map((body, i) => { const at = out.length; out += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

async function officeZip(files) {
  const JSZip = require('jszip');
  const zip = new JSZip();
  for (const [name, body] of Object.entries(files)) zip.file(name, body);
  return zip.generateAsync({ type: 'nodebuffer' });
}

test('materials: scan catalogues known types, skips hidden entries, survives symlink loops', (t) => {
  const root = tempDir(t);
  fs.mkdirSync(path.join(root, 'Physics', 'Unit 1'), { recursive: true });
  fs.mkdirSync(path.join(root, '.git'));
  fs.writeFileSync(path.join(root, 'Physics', 'Unit 1', 'notes.md'), '# n');
  fs.writeFileSync(path.join(root, 'Physics', 'slides.PDF'), 'x');
  fs.writeFileSync(path.join(root, 'Physics', 'app.exe'), 'x');
  fs.writeFileSync(path.join(root, '.git', 'config.txt'), 'x');
  fs.symlinkSync(root, path.join(root, 'Physics', 'loop'));
  fs.symlinkSync(path.join(root, 'nowhere'), path.join(root, 'dangling.txt'));
  const names = materials.scan(root).map((f) => path.relative(root, f.path).split(path.sep).join('/')).sort();
  assert.deepEqual(names, ['Physics/Unit 1/notes.md', 'Physics/slides.PDF']);
});

test('materials: extracts text from txt, docx, pptx, xlsx and pdf', async (t) => {
  const root = tempDir(t);
  const write = (name, data) => { const p = path.join(root, name); fs.writeFileSync(p, data); return p; };
  const txt = write('a.txt', 'plain ñandú');
  const docx = write('b.docx', await officeZip({
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml': '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Unit 3 Thermodynamics</w:t></w:r></w:p></w:body></w:document>'
  }));
  const pptx = write('c.pptx', await officeZip({
    'ppt/slides/slide10.xml': '<p:sld xmlns:a="a" xmlns:p="p"><a:t>Ten</a:t></p:sld>',
    'ppt/slides/slide2.xml': '<p:sld xmlns:a="a" xmlns:p="p"><a:t>Scheduling &amp; MLFQ</a:t></p:sld>'
  }));
  const XLSX = require('xlsx');
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Exam', 'Weight'], ['Midterm', 0.3]]), 'Grades');
  const xlsx = write('d.xlsx', XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  const pdf = write('e.pdf', minimalPdf('Syllabus Physics II weekly plan'));

  assert.deepEqual(await materials.extractText(txt), { supported: true, text: 'plain ñandú' });
  assert.match((await materials.extractText(docx)).text, /Unit 3 Thermodynamics/);
  assert.equal((await materials.extractText(pptx)).text, '2: Scheduling & MLFQ\n10: Ten');
  assert.match((await materials.extractText(xlsx)).text, /Sheet: Grades\nExam,Weight\nMidterm,0.3/);
  const pdfOut = await materials.extractText(pdf);
  assert.equal(pdfOut.supported, true, pdfOut.reason);
  assert.match(pdfOut.text, /Page 1: Syllabus Physics II weekly plan/);
  assert.equal((await materials.extractText(write('f.png', 'x'))).supported, false);
  assert.match((await materials.extractText(path.join(root, 'missing.pdf'))).reason, /ENOENT/);
  assert.deepEqual(materials.readText(path.join(root, 'b.docx')), { text: '', supported: false });
});

test('materials: watch reports new files and ignores hidden ones', async (t) => {
  const root = tempDir(t);
  const events = [];
  const watcher = materials.watch(root, (e) => events.push(e.filename));
  t.after(() => watcher.close());
  fs.writeFileSync(path.join(root, '.hidden.swp'), 'x');
  fs.writeFileSync(path.join(root, 'new.md'), 'x');
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(events.includes('new.md'));
  assert.ok(!events.some((e) => e.startsWith('.')));
  assert.equal(materials.watch(path.join(root, 'nope'), () => {}), null);
});

// ---- voice
test('voice: wav header and transcript cleanup', () => {
  const wav = wav16(new Float32Array([0, 1, -1, 2]));
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readInt16LE(46), 32767);
  assert.equal(wav.readInt16LE(50), 32767); // clipped
  assert.equal(finish(' [BLANK_AUDIO] Thank you. '), '');
  assert.equal(finish('Studied OS (silence) from 2 to 4'), 'Studied OS from 2 to 4');
  // SF-042: what the real engine produced for a tone and for white noise (Phase G)
  assert.equal(finish('(BEEPING)'), '');
  assert.equal(finish('ლლლლლ'), '');
  assert.equal(finish('[MUSIC PLAYING] *beep* ♪♪'), '');
  assert.equal(finish('Estudié química (tos) de 3 a 5'), 'Estudié química (tos) de 3 a 5', 'a real word in parentheses stays');
  assert.equal(finish('I went to the gym (beeping) at 6'), 'I went to the gym at 6');
});

// A stand-in whisper-cli that writes its arguments to args.txt next to itself and prints a transcript. On Windows the
// engine must be a real .exe (it is started without a shell), so a tiny one is compiled with the C# compiler that ships
// with the .NET Framework on every Windows host.
const CSC = process.platform === 'win32' ? path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe') : '';
function fakeWhisperCli(dir) {
  if (process.platform !== 'win32') {
    const fake = path.join(dir, 'whisper-cli');
    fs.writeFileSync(fake, '#!/bin/sh\necho "$@" > "$(dirname "$0")/args.txt"\necho " Fui a física a las nueve. "\n', { mode: 0o755 });
    return fake;
  }
  const source = path.join(dir, 'fake.cs'), fake = path.join(dir, 'whisper-cli.exe');
  fs.writeFileSync(source, [
    'using System; using System.IO; using System.Text;',
    'class P { static int Main(string[] a) {',
    '  var utf8 = new UTF8Encoding(false);',
    '  var dir = Path.GetDirectoryName(System.Reflection.Assembly.GetExecutingAssembly().Location);',
    '  File.WriteAllText(Path.Combine(dir, "args.txt"), string.Join(" ", a) + "\\n", utf8);',
    '  var bytes = utf8.GetBytes(" Fui a f\\u00edsica a las nueve. \\n"); var o = Console.OpenStandardOutput(); o.Write(bytes, 0, bytes.Length);',
    '  return 0; } }'
  ].join('\n'));
  require('node:child_process').execFileSync(CSC, ['/nologo', `/out:${fake}`, source], { stdio: 'pipe', windowsHide: true });
  return fake;
}

test('voice: runs a whisper-cli found via SF_WHISPER_CLI with the expected arguments', { skip: CSC && !fs.existsSync(CSC) ? 'no C# compiler to build the fake whisper-cli.exe' : false }, async (t) => {
  const voiceTmpBefore = new Set(fs.readdirSync(require('node:os').tmpdir()).filter((f) => f.startsWith('studyflow-voice-')));
  const dir = tempDir(t);
  const fake = fakeWhisperCli(dir);
  const voiceDir = path.join(dir, 'voice');
  fs.mkdirSync(voiceDir);
  fs.truncateSync(fs.openSync(path.join(voiceDir, 'ggml-small.bin'), 'w') && path.join(voiceDir, 'ggml-small.bin'), PINS.model.bytes); // sparse, right size
  const voice = createVoice({ dir: voiceDir, env: { SF_WHISPER_CLI: fake, PATH: process.env.PATH } });
  assert.deepEqual({ ...voice.status(), canBuild: undefined, canGpu: undefined }, { ready: true, engine: true, engineSource: 'env', model: true, canBuild: undefined, modelName: 'small', gpu: null, canGpu: undefined, rebuild: false, megabytes: 0, fake: false }); // nothing left to download
  const text = await voice.transcribe(new Float32Array(16000), 'Physics II', 'es');
  assert.equal(text, 'Fui a física a las nueve.');
  const args = fs.readFileSync(path.join(dir, 'args.txt'), 'utf8');
  assert.match(args, /-l es /);
  assert.match(args, /--prompt Physics II/);
  assert.equal(await voice.transcribe(new Float32Array(100), '', 'en'), ''); // too short: skipped
  assert.deepEqual(fs.readdirSync(require('node:os').tmpdir()).filter((f) => f.startsWith('studyflow-voice-') && !voiceTmpBefore.has(f)), []); // its own temp audio removed
});

test('voice: not ready without an engine; checksum mismatch discards the download', async (t) => {
  const dir = tempDir(t);
  const fetchImpl = async () => new Response(new Uint8Array([1, 2, 3]));
  // Building the engine from source is Linux-only (see windows.test.cjs for Windows); run that logic explicitly.
  const voice = createVoice({ dir, env: { PATH: '/nonexistent' }, fetchImpl, platform: 'linux' });
  const s = voice.status();
  assert.equal(s.ready, false);
  assert.equal(s.engineSource, null);
  assert.equal(s.canBuild, false);
  await assert.rejects(voice.setup({ send() {} }), (e) => /cmake and g\+\+/.test(e.message) && /Choose an existing whisper-cli/.test(e.message) && !/sudo|SF_WHISPER_CLI/.test(e.message));
  await assert.rejects(voice.transcribe(new Float32Array(16000)), /not set up yet/);
  const withEngine = createVoice({ dir, env: { SF_WHISPER_CLI: '/bin/true', PATH: '/nonexistent' }, fetchImpl, platform: 'linux' });
  await assert.rejects(withEngine.setup({ send() {} }), /did not match its published checksum/);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.part')), []);
});

test('SF-043: an interrupted model download continues where it stopped', async (t) => {
  const dir = tempDir(t), crypto = require('node:crypto');
  const body = crypto.randomBytes(300000), saved = PINS.model;
  PINS.model = { url: 'http://model.test/m.bin', bytes: body.length, sha256: crypto.createHash('sha256').update(body).digest('hex'), label: 'test model' };
  t.after(() => { PINS.model = saved; });
  const calls = [];
  const broken = (bytes) => new ReadableStream({ sent: false, pull(c) { if (this.sent) c.error(new Error('connection reset')); else { this.sent = true; c.enqueue(new Uint8Array(bytes)); } } });
  let mode = 'cut';
  const fetchImpl = async (_url, opts = {}) => {
    const range = opts.headers?.range; calls.push(range || 'full');
    if (mode === 'cut') return new Response(broken(body.subarray(0, 120000)), { status: 200 });
    if (mode === 'ignore-range') return new Response(body, { status: 200 });
    const from = Number(/bytes=(\d+)-/.exec(range)[1]);
    return new Response(body.subarray(from), { status: 206 });
  };
  const voice = createVoice({ dir, env: { SF_WHISPER_CLI: '/bin/true', PATH: '/nonexistent' }, fetchImpl });
  await assert.rejects(voice.setup({ send() {} }), /interrupted\. Try again: it continues where it stopped/);
  assert.equal(fs.statSync(path.join(dir, 'ggml-small.bin.part')).size, 120000); // kept
  mode = 'resume';
  let first = null;
  await voice.setup({ send: (_c, p) => { if (p.stage === 'model' && first === null) first = p.received; } });
  assert.deepEqual(calls, ['full', 'bytes=120000-']);
  assert.ok(first > 120000, 'progress starts from the bytes already on disk');
  assert.ok(fs.readFileSync(path.join(dir, 'ggml-small.bin')).equals(body));
  assert.equal(voice.status().model, true);
  // a server that ignores the range sends everything again: the file is rebuilt from zero, not appended
  fs.renameSync(path.join(dir, 'ggml-small.bin'), path.join(dir, 'ggml-small.bin.part'));
  fs.truncateSync(path.join(dir, 'ggml-small.bin.part'), 50000);
  mode = 'ignore-range';
  await voice.setup({ send() {} });
  assert.ok(fs.readFileSync(path.join(dir, 'ggml-small.bin')).equals(body));
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.part')), []);
});

test('voice: the GPU build is opt-in', () => {
  const { gpuFlags } = require('../../src/main/voice.cjs');
  assert.deepEqual(gpuFlags({}), []);
  assert.deepEqual(gpuFlags({ SF_WHISPER_GPU: 'vulkan' }), ['-DGGML_VULKAN=ON']);
  assert.deepEqual(gpuFlags({ SF_WHISPER_GPU: 'CUDA' }), ['-DGGML_CUDA=ON']);
});

test('SF-035: an unreadable subfolder does not stop the folder watch', async (t) => {
  const dir = tempDir(t);
  fs.mkdirSync(path.join(dir, 'a', 'b'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'private')); fs.chmodSync(path.join(dir, 'private'), 0o000);
  const seen = [];
  const w = materials.watch(dir, (c) => seen.push(c.filename));
  assert.ok(w, 'a watcher was created');
  fs.writeFileSync(path.join(dir, 'a', 'b', 'new.md'), 'x');
  for (let i = 0; i < 40 && !seen.some((f) => f.endsWith('new.md')); i++) await new Promise((r) => setTimeout(r, 50));
  w.close();
  fs.chmodSync(path.join(dir, 'private'), 0o700);
  assert.ok(seen.some((f) => f === path.join('a', 'b', 'new.md')), JSON.stringify(seen));
  // a folder created after the watch started is watched too
  const seen2 = [], w2 = materials.watch(dir, (c) => seen2.push(c.filename));
  fs.mkdirSync(path.join(dir, 'later')); await new Promise((r) => setTimeout(r, 100));
  fs.writeFileSync(path.join(dir, 'later', 'x.md'), 'x');
  for (let i = 0; i < 40 && !seen2.includes(path.join('later', 'x.md')); i++) await new Promise((r) => setTimeout(r, 50));
  w2.close();
  assert.ok(seen2.includes(path.join('later', 'x.md')), JSON.stringify(seen2));
});

test('OpenAI speech-to-text: multipart request with model, prompt, keywords and languages; plain errors', async () => {
  const { createOpenAIStt, cleanKeywords } = require('../../src/main/stt-openai.cjs');
  let seen = null;
  const fetchImpl = async (url, opts) => { seen = { url, auth: opts.headers.Authorization, form: opts.body }; return new Response(JSON.stringify({ text: 'Estudié física de 9 a 10.', languages: [{ code: 'es' }] }), { status: 200 }); };
  const stt = createOpenAIStt({ consent: { granted: () => true, require() {}, requireSpeech() {} }, getKey: async () => 'sk-test-key-0123456789abcdef', env: { SF_OPENAI_BASE: 'http://mock.test' }, fetchImpl });
  const audio = new Float32Array(16000 * 2);
  assert.equal(await stt.transcribe(audio, { prompt: 'A student journal', keywords: ['Física II', 'bad<word>', 'Física II'], languages: ['en', 'es', 'xx-bad'] }), 'Estudié física de 9 a 10.');
  assert.equal(seen.url, 'http://mock.test/v1/audio/transcriptions');
  assert.equal(seen.auth, 'Bearer sk-test-key-0123456789abcdef');
  assert.equal(seen.form.get('model'), 'gpt-transcribe');
  assert.deepEqual(seen.form.getAll('keywords[]'), ['Física II', 'bad word']);
  assert.deepEqual(seen.form.getAll('languages[]'), ['en', 'es']);
  assert.equal(seen.form.get('file').type, 'audio/wav');
  assert.deepEqual(cleanKeywords(['a', 'x'.repeat(70), 'ok word']), ['ok word']);
  // phantom output is dropped like the local engine's
  const phantom = createOpenAIStt({ consent: { granted: () => true, require() {}, requireSpeech() {} }, getKey: async () => 'sk-k-0123456789abcdefghij', fetchImpl: async () => new Response(JSON.stringify({ text: '(BEEPING)' })) });
  assert.equal(await phantom.transcribe(audio), '');
  const fail = (status, body) => createOpenAIStt({ consent: { granted: () => true, require() {}, requireSpeech() {} }, getKey: async () => 'sk-k-0123456789abcdefghij', fetchImpl: async () => new Response(JSON.stringify(body), { status }) });
  await assert.rejects(fail(401, {}).transcribe(audio), /rejected the API key/);
  await assert.rejects(fail(429, { error: { message: 'You exceeded your current quota, please check your plan and billing details.' } }).transcribe(audio), /no credit left/);
  await assert.rejects(createOpenAIStt({ consent: { granted: () => true, require() {}, requireSpeech() {} }, getKey: async () => '' }).transcribe(audio), /No OpenAI API key/);
  assert.equal(await stt.transcribe(new Float32Array(100)), '', 'too short to send');
});

test('voice: the accurate model is a choice; a CPU-built engine is rebuilt for the GPU when Vulkan is ready', (t) => {
  const { vulkanReady } = require('../../src/main/voice.cjs');
  const dir = tempDir(t);
  fs.mkdirSync(path.join(dir, 'engine'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'engine', 'whisper-cli'), '#!/bin/sh\n', { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'ggml-small.bin'), Buffer.alloc(10));
  // The engine flavor and GPU rebuild belong to the Linux build-from-source path.
  const voice = createVoice({ dir, env: { PATH: process.env.PATH }, platform: 'linux' });
  assert.equal(voice.status().modelName, 'small');
  assert.equal(voice.status().gpu, false, 'an engine built before the flavor file existed counts as CPU');
  const st = voice.setModel('turbo');
  assert.equal(st.modelName, 'turbo');
  assert.equal(st.model, false);
  assert.equal(st.ready, false, 'the accurate model has to be downloaded first');
  assert.equal(st.rebuild, st.canGpu && st.canBuild, 'rebuilt only when the GPU engine can be built');
  assert.equal(st.megabytes, Math.round(((st.rebuild ? PINS.source.bytes : 0) + PINS.turbo.bytes) / 1e6));
  fs.writeFileSync(path.join(dir, 'engine', 'flavor'), 'vulkan');
  assert.equal(voice.status().rebuild, false);
  assert.equal(voice.setModel('nonsense').modelName, 'small');
  assert.equal(vulkanReady({ SF_WHISPER_GPU: 'cpu', PATH: process.env.PATH }), false, 'SF_WHISPER_GPU=cpu turns it off');
});
