// Shared test helpers: temp folders and a tiny HTTP server that records requests.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

// Windows has no POSIX mode bits: stat reports 0666 (or 0444 when read-only) whatever chmod asked for. Owner-only
// access there comes from the per-user profile folder's ACL, so mode assertions only run on POSIX hosts.
const POSIX_MODES = process.platform !== 'win32';

function tempDir(t, prefix = 'studyflow-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** handler(req, body) -> { status, json, headers } | Promise<...>. Returns { url, requests, close }. */
async function mockServer(t, handler) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const entry = { method: req.method, url: req.url, headers: req.headers, body: body ? safeJson(body) : null };
    requests.push(entry);
    const out = (await handler(entry)) || { status: 404, json: { error: 'not found' } };
    if (out.hang) return; // never answer
    res.writeHead(out.status || 200, { 'content-type': 'application/json', ...(out.headers || {}) });
    res.end(JSON.stringify(out.json ?? {}));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  return { url: `http://127.0.0.1:${server.address().port}`, port: server.address().port, requests };
}

const safeJson = (text) => { try { return JSON.parse(text); } catch { return text; } };

/** A port nothing listens on. */
async function deadPort() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

module.exports = { tempDir, mockServer, deadPort, POSIX_MODES };
