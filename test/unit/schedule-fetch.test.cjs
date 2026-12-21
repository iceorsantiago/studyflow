// Fetching a schedule (src/main/schedule-fetch.cjs): a local mock server, an injected fetch for TLS-style failures.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir } = require('./helpers.cjs');
const F = require('../../src/main/schedule-fetch.cjs');
const fx = (n) => path.join(__dirname, '../fixtures', n);

async function serve(t, routes) {
  const server = http.createServer((req, res) => { const r = routes[req.url.split('?')[0]] || { status: 404, body: 'no' }; if (r.hang) return; res.writeHead(r.status || 200, { 'content-type': 'text/plain', ...(r.headers || {}) }); res.end(r.body); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => { server.closeAllConnections(); server.close(ok); }));
  return `http://127.0.0.1:${server.address().port}`;
}
const local = { allowLocal: true };

test('describeUrl: http(s) only, shows the host, refuses credentials and local addresses', () => {
  assert.equal(F.describeUrl('https://university.example/x.pdf').host, 'university.example');
  assert.equal(F.describeUrl('file:///etc/passwd').ok, false);
  assert.equal(F.describeUrl('ftp://x.org/a').ok, false);
  assert.equal(F.describeUrl('https://user:pw@x.org/a').ok, false);
  assert.equal(F.describeUrl('http://localhost:11434/').ok, false);
  assert.equal(F.describeUrl('http://192.168.1.5/').ok, false);
  assert.equal(F.describeUrl('not a url').ok, false);
});

test('a CSV is fetched, typed from its bytes and returned with source and time', async (t) => {
  const base = await serve(t, { '/h.csv': { body: fs.readFileSync(fx('timetable-sample.csv')) } });
  const r = await F.fetchDocument(`${base}/h.csv`, { ...local, confirmHost: new URL(base).host, now: () => new Date('2026-12-18T10:00:00Z') });
  assert.equal(r.ok, true); assert.equal(r.kind, 'csv'); assert.match(r.text, /Cálculo Vectorial/);
  assert.equal(r.source, `${base}/h.csv`); assert.equal(r.fetchedAt, '2026-12-18T10:00:00.000Z');
});

test('an .ics, a PDF (layout kept) and an HTML table are recognised by content, not by name', async (t) => {
  const base = await serve(t, { '/a': { body: fs.readFileSync(fx('timetable-sample.ics')) }, '/b': { body: fs.readFileSync(fx('timetable-sample.pdf')) }, '/c': { body: '<html><body><table><tr><th>Asignatura</th><th>Día</th></tr><tr><td>Física</td><td>Lunes</td></tr></table></body></html>' } });
  const a = await F.fetchDocument(`${base}/a`, local), b = await F.fetchDocument(`${base}/b`, local), c = await F.fetchDocument(`${base}/c`, local);
  assert.equal(a.kind, 'ics'); assert.ok(a.events.length >= 2);
  assert.equal(b.kind, 'pdf'); assert.match(b.text, /CSC2001\t?.*Cálculo Vectorial/);
  assert.equal(c.kind, 'html'); assert.deepEqual(c.rows[1], ['Física', 'Lunes']);
});

test('the host must match the one the person confirmed', async (t) => {
  const base = await serve(t, { '/h.csv': { body: 'a,b\n1,2\n' } });
  const r = await F.fetchDocument(`${base}/h.csv`, { ...local, confirmHost: 'other.example' });
  assert.equal(r.ok, false); assert.equal(r.code, 'HOST');
});

test('a certificate that cannot be verified gives a plain message and the local-file fallback; verification is never disabled', async () => {
  const err = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('unable to verify the first certificate'), { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' }) });
  let init;
  const r = await F.fetchDocument('https://university.example/x.pdf', { resolve: async () => [{ address: '93.184.216.34' }], fetchImpl: async (u, i) => { init = i; throw err; } });
  assert.equal(r.ok, false); assert.equal(r.code, 'TLS'); assert.equal(r.fallback, 'choose-file');
  assert.match(r.error, /certificate of university\.example could not be verified/); assert.match(r.error, /Choose the downloaded file instead/);
  assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'manual'); assert.equal(init.headers.cookie, undefined); assert.equal(init.headers.authorization, undefined);
  assert.equal('dispatcher' in init, false); assert.equal('agent' in init, false);
});

test('too large (declared or streamed), wrong type, HTTP errors', async (t) => {
  const base = await serve(t, { '/big': { body: 'x,y\n' + '1,2\n'.repeat(5000) }, '/bin': { body: Buffer.from([0, 1, 2, 3, 4, 0, 0, 9]), headers: { 'content-type': 'application/octet-stream' } }, '/exe': { body: Buffer.from('MZ\u0000\u0000binary') } });
  const big = await F.fetchDocument(`${base}/big`, { ...local, maxBytes: 1000 });
  assert.equal(big.code, 'SIZE');
  const bin = await F.fetchDocument(`${base}/bin`, local); assert.equal(bin.code, 'TYPE');
  const exe = await F.fetchDocument(`${base}/exe`, local); assert.equal(exe.code, 'TYPE');
  const nf = await F.fetchDocument(`${base}/missing`, local); assert.equal(nf.code, 'HTTP'); assert.match(nf.error, /404/);
});

test('a server that never answers times out', async (t) => {
  const base = await serve(t, { '/slow': { hang: true } });
  const r = await F.fetchDocument(`${base}/slow`, { ...local, timeoutMs: 150 });
  assert.equal(r.code, 'TIMEOUT'); assert.equal(r.fallback, 'choose-file');
});

test('redirects: followed within http(s), refused to file:// or to a local address, and capped', async (t) => {
  const base = await serve(t, { '/ok': { status: 302, headers: { location: '/h.csv' } }, '/h.csv': { body: 'a;b;c\n1;2;3\n' }, '/evil': { status: 302, headers: { location: 'file:///etc/passwd' } }, '/loop': { status: 302, headers: { location: '/loop' } } });
  assert.equal((await F.fetchDocument(`${base}/ok`, local)).kind, 'csv');
  const evil = await F.fetchDocument(`${base}/evil`, local); assert.equal(evil.ok, false); assert.equal(evil.code, 'REDIRECT');
  assert.equal((await F.fetchDocument(`${base}/loop`, local)).code, 'REDIRECT');
  const toLocal = await F.fetchDocument('https://example.org/a', { resolve: async () => [{ address: '93.184.216.34' }], fetchImpl: async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:11434/' } }) });
  assert.equal(toLocal.code, 'REDIRECT');
});

test('readLocalFile: reads fixtures, refuses relative paths, odd types, directories, and big files', async (t) => {
  const csv = await F.readLocalFile(fx('timetable-sample.csv')); assert.equal(csv.kind, 'csv'); assert.equal(csv.source, 'file:timetable-sample.csv');
  const pdf = await F.readLocalFile(fx('timetable-sample.pdf')); assert.equal(pdf.kind, 'pdf'); assert.match(pdf.text, /Sistemas Digitales/);
  assert.equal((await F.readLocalFile('relative.csv')).code, 'PATH');
  assert.equal((await F.readLocalFile(path.join(__dirname, '..', 'fixtures'))).code, 'PATH');
  const dir = tempDir(t); fs.writeFileSync(path.join(dir, 'x.exe'), 'MZ'); fs.writeFileSync(path.join(dir, 'big.csv'), 'a,b\n'.repeat(500));
  assert.equal((await F.readLocalFile(path.join(dir, 'x.exe'))).code, 'TYPE');
  assert.equal((await F.readLocalFile(path.join(dir, 'big.csv'), { maxBytes: 100 })).code, 'SIZE');
  fs.writeFileSync(path.join(dir, 'fake.pdf'), 'not really a pdf, just text,with,commas\nand,more');
  assert.notEqual((await F.readLocalFile(path.join(dir, 'fake.pdf'))).kind, 'pdf');
});

test('SSRF: literal checks cover more ranges (CGNAT, mapped IPv6, metadata, unspecified)', () => {
  for (const h of ['100.64.0.1', '169.254.169.254', '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '[::ffff:a00:1]', '[fd00:ec2::254]', '[fe80::1]', '0.0.0.0', '198.18.0.1', '224.0.0.1', '[::]'])
    assert.equal(F.describeUrl(`http://${h}/x`).ok, false, h);
  assert.equal(F.describeUrl('http://93.184.216.34/x').ok, true);
  assert.equal(F.describeUrl('http://[2606:2800:220:1::1]/x').ok, true);
});

test('SSRF: a public-looking name that resolves to a private address is refused, before any request', async () => {
  let fetched = 0;
  const fetchImpl = async () => { fetched++; return new Response('x'); };
  for (const addr of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '::1', '::ffff:192.168.0.9']) {
    const r = await F.fetchDocument('https://evil.example/x.csv', { fetchImpl, resolve: async () => [{ address: addr }] });
    assert.equal(r.ok, false, addr); assert.equal(r.code, 'BLOCKED', addr);
  }
  // one private answer among public ones is enough to refuse
  const mixed = await F.fetchDocument('https://evil.example/x.csv', { fetchImpl, resolve: async () => [{ address: '93.184.216.34' }, { address: '10.0.0.5' }] });
  assert.equal(mixed.code, 'BLOCKED');
  assert.equal(fetched, 0);
});

test('SSRF: every redirect hop is resolved again', async () => {
  const seen = [];
  const answers = { 'ok.example': '93.184.216.34', 'rebind.example': '10.0.0.7' };
  const resolve = async (h) => { seen.push(h); return [{ address: answers[h] }]; };
  let fetched = [];
  const fetchImpl = async (u) => { fetched.push(u); return new Response(null, { status: 302, headers: { location: 'https://rebind.example/next' } }); };
  const r = await F.fetchDocument('https://ok.example/a', { fetchImpl, resolve });
  assert.equal(r.ok, false); assert.equal(r.code, 'REDIRECT');
  assert.deepEqual(seen, ['ok.example', 'rebind.example']);
  assert.deepEqual(fetched, ['https://ok.example/a'], 'the private hop was never requested');
});

test('SSRF: a public resolution is fetched normally', async () => {
  const fetchImpl = async () => new Response('a,b\n1,2\n', { headers: { 'content-type': 'text/csv' } });
  const r = await F.fetchDocument('https://ok.example/a.csv', { fetchImpl, resolve: async () => [{ address: '93.184.216.34' }] });
  assert.equal(r.ok, true); assert.equal(r.kind, 'csv');
});

test('DNS rebinding: the connection is pinned to the checked address, the name is resolved once per hop', async () => {
  let lookups = 0, init;
  const resolve = async () => (++lookups === 1 ? [{ address: '93.184.216.34' }] : [{ address: '10.0.0.5' }]);   // flips after the check
  const r = await F.fetchDocument('https://university.example/x.csv', { resolve, fetchImpl: async (u, i) => { init = i; return new Response('a,b\n1,2\n', { status: 200, headers: { 'content-type': 'text/csv' } }); } });
  assert.equal(r.ok, true);
  assert.equal(lookups, 1, 'one DNS answer per hop');
  assert.equal(init.pinnedAddress, '93.184.216.34');
});

test('DNS rebinding: a redirect to a name that resolves privately is refused, and every hop pins its own checked address', async () => {
  const seen = [];
  const answers = { 'a.example': '93.184.216.34', 'b.example': '93.184.216.35', 'evil.example': '192.168.1.10' };
  const resolve = async (h) => [{ address: answers[h] }];
  const hops = { 'https://a.example/x': 'https://b.example/y', 'https://b.example/y': 'https://evil.example/z' };
  const fetchImpl = async (u, i) => { seen.push([new URL(u).hostname, i.pinnedAddress]); return new Response(null, { status: 302, headers: { location: hops[u] } }); };
  const r = await F.fetchDocument('https://a.example/x', { resolve, fetchImpl });
  assert.equal(r.ok, false); assert.equal(r.code, 'REDIRECT');
  assert.deepEqual(seen, [['a.example', '93.184.216.34'], ['b.example', '93.184.216.35']], 'nothing was sent to the private address');
  // a name with one private answer among public ones is refused at the first hop
  const mixed = await F.fetchDocument('https://m.example/x', { resolve: async () => [{ address: '93.184.216.34' }, { address: '127.0.0.1' }], fetchImpl: async () => { throw new Error('must not connect'); } });
  assert.equal(mixed.code, 'BLOCKED');
});

test('pinnedFetch connects to the pinned address whatever the host name resolves to (real socket)', async (t) => {
  const base = await serve(t, { '/p.csv': { body: 'a,b\n1,2\n' } });
  const port = new URL(base).port;
  // "rebind.invalid" cannot be resolved by any DNS; only the pin makes this reach the local server.
  const res = await F.pinnedFetch(`http://rebind.invalid:${port}/p.csv`, { pinnedAddress: '127.0.0.1', headers: {} });
  assert.equal(res.status, 200); assert.equal(await res.text(), 'a,b\n1,2\n');
  const r = await F.fetchDocument(`http://rebind.invalid:${port}/p.csv`, { allowLocal: true, resolve: async () => [{ address: '127.0.0.1' }] });
  assert.equal(r.ok, true); assert.equal(r.kind, 'csv');
});
