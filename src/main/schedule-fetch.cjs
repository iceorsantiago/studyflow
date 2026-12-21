// Fetching a class schedule (timetable) from a university URL or a file the person chose, in the main process.
// Rules: http(s) only; certificates are ALWAYS verified (never disabled: when a site's chain is broken the person is
// told so and offered the local-file route); no credentials or cookies are sent; redirects are followed by hand and
// every hop must be http(s) and not a private address; size and time limits; the type is decided from the bytes.
// Plain Node (fetch is injectable for tests); PDF/XLSX/DOCX extraction reuses materials.cjs / pdfjs / xlsx.
const dns = require('node:dns');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const { Readable } = require('node:stream');
const net = require('node:net');
const path = require('node:path');

const MAX_BYTES = 15 * 1024 * 1024;
const TIMEOUT_MS = 20000;
const MAX_REDIRECTS = 5;
const LOCAL_TYPES = new Set(['.pdf', '.csv', '.tsv', '.txt', '.ics', '.xlsx', '.xls', '.html', '.htm']);

const TLS_CODES = new Set(['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID', 'CERT_UNTRUSTED', 'ERR_TLS_CERT_ALTNAME_INVALID', 'HOSTNAME_MISMATCH', 'CERT_SIGNATURE_FAILURE']);

const fail = (code, error, extra = {}) => ({ ok: false, code, error, ...extra });

/** True for an IP (v4 or v6) that is loopback, private, link-local, CGNAT, multicast, reserved or the cloud metadata range. */
function isPrivateIp(ip) {
  let h = String(ip || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const v4 = (m) => { const [a, b, c] = [+m[1], +m[2], +m[3]]; return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19)); };
  let m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) return v4(m);
  if (!h.includes(':')) return false;
  // IPv4-mapped / compatible IPv6, dotted or hex form: judge by the embedded IPv4 address.
  m = h.match(/^(?:0*:)*(?:ffff:)?(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) return v4(m);
  m = h.match(/^(?:0+:){5}ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/) || h.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (m) { const x = parseInt(m[1], 16), y = parseInt(m[2], 16); return v4([0, x >> 8, x & 255, y >> 8]); }
  if (h === '::' || h === '::1') return true;
  return /^(fc|fd|fe[89ab]|ff)/.test(h);
}

/** Loopback / private / link-local hosts: refused unless allowLocal (tests). Literal names and IPs only; DNS answers are checked in pinAddress. */
function isLocalHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  return isPrivateIp(h);
}

/** Resolves once and returns the address to connect to. Throws { privateAddress: true } when any answer is private (unless allowLocal). */
async function pinAddress(hostname, resolve, allowLocal) {
  const h = String(hostname).replace(/^\[|\]$/g, '');
  if (net.isIP(h)) { if (!allowLocal && isPrivateIp(h)) throw Object.assign(new Error('private'), { privateAddress: true }); return h; }
  const answers = await resolve(h);
  if (!answers.length || (!allowLocal && answers.some((a) => isPrivateIp(a.address)))) throw Object.assign(new Error('private'), { privateAddress: true });
  return answers[0].address;
}
const defaultResolve = (host) => dns.promises.lookup(host, { all: true, verbatim: true });

/**
 * One GET whose connection goes to `init.pinnedAddress` (the address that was just checked), never to a second DNS
 * answer: closes the window in which a name could resolve to a public address for the check and a private one for the
 * connection (DNS rebinding). The URL keeps its host name, so the Host header, SNI and certificate check are unchanged.
 * Returns a standard Response. Redirects are not followed (the caller does that, re-checking every hop).
 */
function pinnedFetch(url, init = {}) {
  const u = new URL(url), pinned = init.pinnedAddress;
  const mod = u.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(u, {
      method: init.method || 'GET', headers: init.headers || {}, signal: init.signal, agent: false,
      // Whatever name the library asks for, the answer is the pinned address.
      lookup: (_host, opts, cb) => { const family = net.isIP(pinned); return opts?.all ? cb(null, [{ address: pinned, family }]) : cb(null, pinned, family); },
    }, (res) => {
      const headers = new Headers();
      for (const [k, v] of Object.entries(res.headers)) for (const one of [].concat(v)) headers.append(k, one);
      const body = [204, 205, 304].includes(res.statusCode) ? null : Readable.toWeb(res);
      if (!body) res.resume();
      resolve(new Response(body, { status: res.statusCode, headers }));
    });
    req.on('error', (error) => reject(Object.assign(new TypeError('fetch failed'), { cause: error })));
    req.end();
  });
}

/** What the person is shown before anything is sent: the exact host. */
function describeUrl(url, { allowLocal = false } = {}) {
  let u;
  try { u = new URL(String(url || '').trim()); } catch { return fail('URL', 'That is not a web address. Paste the full link, starting with https://.'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return fail('URL', 'Only http:// and https:// addresses can be fetched.');
  if (u.username || u.password) return fail('URL', 'Addresses with a user name or password are not accepted; no credentials are ever sent.');
  if (!allowLocal && isLocalHost(u.hostname)) return fail('URL', 'Addresses on your own computer or network are not fetched.');
  return { ok: true, host: u.host, hostname: u.hostname, protocol: u.protocol, insecure: u.protocol === 'http:', url: u.href };
}

function tlsMessage(host) {
  return `The security certificate of ${host} could not be verified (the site does not send its full certificate chain). The app never skips that check. Download the file in your browser and use "Choose the downloaded file instead".`;
}
const isTls = (error) => { for (let e = error, i = 0; e && i < 5; e = e.cause, i++) if (TLS_CODES.has(e.code) || /unable to verify the first certificate|certificate/i.test(String(e.message || ''))) return true; return false; };

/** The type from the bytes first (a server's Content-Type is only a hint). */
function sniff(buf, contentType = '', name = '') {
  const head = buf.subarray(0, 2048).toString('latin1');
  const ct = String(contentType).toLowerCase(), ext = path.extname(String(name).split('?')[0]).toLowerCase();
  if (head.startsWith('%PDF')) return 'pdf';
  if (head.startsWith('PK')) return ext === '.docx' ? 'unsupported' : 'xlsx';
  if (buf[0] === 0xd0 && buf[1] === 0xcf) return 'xlsx';
  if (/^\s*BEGIN:VCALENDAR/i.test(head)) return 'ics';
  if (/^\s*(<!doctype html|<html|<head|<body|<table)/i.test(head) || (/html/.test(ct) && /<(table|body|div|p)\b/i.test(head))) return 'html';
  // eslint-disable-next-line no-control-regex -- binary-file sniffing is the point
  if (/^[\x00-\x08\x0e-\x1f]/.test(head.slice(0, 64)) || head.slice(0, 512).includes('\u0000')) return 'unsupported';
  if (/csv|tab-separated/.test(ct) || ext === '.csv' || ext === '.tsv') return 'csv';
  if (/text\/plain/.test(ct) || ext === '.txt') return /[,;\t].*\n.*[,;\t]/.test(head) ? 'csv' : 'text';
  if (/^(application\/octet-stream|)$/.test(ct) && /[,;\t]/.test(head) && head.includes('\n')) return 'csv';
  return 'unsupported';
}

const decodeEntities = (t) => t.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
/** HTML -> { rows (every table row as cells), text (one line per row/block, cells joined by a tab) }. No scripts run. */
function htmlToRowsAndText(html) {
  const clean = String(html).replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const rows = [];
  for (const tr of clean.matchAll(/<tr[\s\S]*?<\/tr>/gi)) {
    const cells = [...tr[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => decodeEntities(c[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t\r\f\v]+/g, ' ').replace(/ ?\n ?/g, '\n').trim());
    if (cells.some(Boolean)) rows.push(cells);
  }
  const noTables = clean.replace(/<table[\s\S]*?<\/table>/gi, '\n');
  const blocks = decodeEntities(noTables.replace(/<\/?(p|div|li|h\d|br|section|article)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ')).split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const text = [...blocks, ...rows.map((r) => r.map((c) => c.replace(/\n/g, ' ')).join('\t'))].join('\n');
  return { rows, text };
}

/** PDF text with the table layout kept: items grouped by their line (y), cells separated by a tab where there is a gap. */
async function pdfLines(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, verbosity: 0 });
  const doc = await task.promise, out = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const content = await (await doc.getPage(n)).getTextContent();
    const byY = new Map();
    for (const it of content.items) { if (!String(it.str || '').trim()) continue; const y = Math.round(it.transform[5] / 3); (byY.get(y) || byY.set(y, []).get(y)).push(it); }
    for (const y of [...byY.keys()].sort((a, b) => b - a)) {
      const items = byY.get(y).sort((a, b) => a.transform[4] - b.transform[4]);
      let line = '', end = null;
      for (const it of items) { const x = it.transform[4]; line += (end == null ? '' : x - end > 6 ? '\t' : ' ') + it.str.trim(); end = x + (it.width || 0); }
      out.push(line);
    }
  }
  try { await task.destroy(); } catch {}
  return out.join('\n');
}

/** Turns bytes of a known kind into { kind, text, rows?, events? }. Never throws: failures are plain-English. */
async function interpret(kind, buf, name = '') {
  try {
    if (kind === 'csv' || kind === 'text') return { ok: true, kind, text: buf.toString('utf8').replace(/^\uFEFF/, '') };
    if (kind === 'ics') {
      const text = buf.toString('utf8'), core = require('../renderer/core.js');
      return { ok: true, kind, text, events: core.parseIcs(text).events };
    }
    if (kind === 'html') { const { rows, text } = htmlToRowsAndText(buf.toString('utf8')); return { ok: true, kind, text, rows }; }
    if (kind === 'xlsx') {
      const XLSX = require('xlsx'), wb = XLSX.read(buf, { type: 'buffer', cellDates: false });
      const sheets = wb.SheetNames.map((n) => ({ name: n, rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: false, defval: '' }) }));
      const rows = sheets.flatMap((s) => s.rows);
      return { ok: true, kind, rows, sheets, text: sheets.map((s) => `Sheet: ${s.name}\n${s.rows.map((r) => r.join('\t')).join('\n')}`).join('\n\n') };
    }
    if (kind === 'pdf') {
      const text = await pdfLines(buf);
      if (text.trim().length < 20) return fail('NO_TEXT', 'The PDF has no selectable text (it may be a scan). Export the schedule as CSV or Excel, or paste it as text.');
      return { ok: true, kind, text };
    }
  } catch (error) {
    const m = String(error?.message || error);
    if (/password/i.test(m) || error?.name === 'PasswordException') return fail('PROTECTED', 'The file is password-protected. Save an unprotected copy.');
    return fail('UNREADABLE', `The file could not be read (${m.slice(0, 80)}). It may be damaged.`);
  }
  return fail('TYPE', `This looks like ${name ? `"${path.basename(name)}"` : 'a file'} that is not a schedule format the app reads (PDF, CSV, Excel, .ics or a web page).`);
}

/** Reads a response body with a hard size limit. */
async function readLimited(res, maxBytes) {
  const declared = Number(res.headers.get('content-length'));
  if (declared > maxBytes) { try { await res.body?.cancel(); } catch {} return null; }
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader(), chunks = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) { try { await reader.cancel(); } catch {} return null; }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/**
 * @param {string} url
 * @param {{ confirmHost?: string, fetchImpl?: typeof fetch, timeoutMs?: number, maxBytes?: number, allowLocal?: boolean, now?: () => Date }} [opts]
 *   confirmHost: when given it must equal the URL's host (the host the person saw and agreed to).
 * @returns {Promise<{ ok: true, kind: string, text: string, rows?: any[], events?: any[], source: string, fetchedAt: string } | { ok: false, code: string, error: string, host?: string, fallback?: string }>}
 */
async function fetchDocument(url, { confirmHost, fetchImpl = pinnedFetch, timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES, allowLocal = false, resolve = defaultResolve, now = () => new Date() } = {}) {
  const first = describeUrl(url, { allowLocal });
  if (!first.ok) return first;
  if (confirmHost !== undefined && String(confirmHost).toLowerCase() !== first.host.toLowerCase()) return fail('HOST', 'The address changed after you confirmed it. Check the host and confirm again.', { host: first.host });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let current = first.url;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const here = describeUrl(current, { allowLocal });
      if (!here.ok) return fail('REDIRECT', `The site redirected to an address that is not allowed (${String(current).slice(0, 60)}).`, { host: first.host });
      // The name is resolved on every hop: a public-looking name that points at a private address is refused.
      let pinnedAddress;
      try { pinnedAddress = await pinAddress(here.hostname, resolve, allowLocal); } catch (e) { if (e?.privateAddress) return fail(hop === 0 ? 'BLOCKED' : 'REDIRECT', hop === 0 ? `${here.host} points to an address on your own computer or network, so it is not fetched.` : `The site redirected to an address that is not allowed (${String(current).slice(0, 60)}).`, { host: first.host }); throw e; }
      // The connection goes to the very address that was checked (see pinnedFetch), not to a second lookup.
      // No cookies, no Authorization, no referrer: a plain anonymous GET.
      const res = await fetchImpl(here.url, { method: 'GET', pinnedAddress, redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal, headers: { accept: 'text/csv,text/calendar,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/html;q=0.8,*/*;q=0.5', 'user-agent': 'StudyFlow/schedule-import' } });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        try { current = new URL(res.headers.get('location'), here.url).href; } catch { return fail('REDIRECT', 'The site sent a redirect the app cannot follow.', { host: first.host }); }
        if (hop === MAX_REDIRECTS) return fail('REDIRECT', 'The site redirected too many times.', { host: first.host });
        try { res.body?.cancel?.(); } catch {}
        continue;
      }
      if (!res.ok) return fail('HTTP', `The site answered ${res.status}${res.status === 404 ? ' (page not found)' : res.status === 401 || res.status === 403 ? ' (it needs a login; download the file in your browser and choose it instead)' : ''}.`, { host: here.host, status: res.status, fallback: 'choose-file' });
      const buf = await readLimited(res, maxBytes);
      if (!buf) return fail('SIZE', `The file is larger than ${Math.round(maxBytes / 1048576)} MB, so it was not downloaded. A timetable should be much smaller; check the link.`, { host: here.host });
      const kind = sniff(buf, res.headers.get('content-type') || '', new URL(here.url).pathname);
      const data = await interpret(kind, buf, new URL(here.url).pathname);
      if (!data.ok) return { ...data, host: here.host };
      return { ...data, source: here.url, fetchedAt: now().toISOString() };
    }
  } catch (error) {
    const host = first.host;
    if (controller.signal.aborted) return fail('TIMEOUT', `${host} took longer than ${Math.round(timeoutMs / 1000)} seconds to answer.`, { host, fallback: 'choose-file' });
    if (isTls(error)) return fail('TLS', tlsMessage(host), { host, fallback: 'choose-file' });
    if (/ENOTFOUND|EAI_AGAIN/.test(String(error?.cause?.code || error?.code))) return fail('NETWORK', `${host} could not be found. Check the address and your connection.`, { host });
    return fail('NETWORK', `Could not reach ${host} (${String(error?.cause?.code || error?.message || error).slice(0, 80)}).`, { host, fallback: 'choose-file' });
  } finally { clearTimeout(timer); }
  return fail('NETWORK', 'The download did not finish.', { host: first.host });
}

/**
 * Reads a file the person picked in the native dialog (the caller passes the dialog's path, never a page-supplied one).
 * @returns same shape as fetchDocument; source is "file:<name>".
 */
async function readLocalFile(filePath, { maxBytes = MAX_BYTES, now = () => new Date() } = {}) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) return fail('PATH', 'Expected an absolute file path.');
  let real;
  try { real = fs.realpathSync(filePath); } catch { return fail('PATH', 'File not found.'); }
  const st = fs.statSync(real);
  if (!st.isFile()) return fail('PATH', 'That is not a file.');
  if (!LOCAL_TYPES.has(path.extname(real).toLowerCase())) return fail('TYPE', 'Choose a PDF, CSV, Excel, .ics or web page (.html) file.');
  if (st.size > maxBytes) return fail('SIZE', `The file is larger than ${Math.round(maxBytes / 1048576)} MB.`);
  const buf = fs.readFileSync(real);
  const kind = sniff(buf, '', real);
  const data = await interpret(kind, buf, real);
  if (!data.ok) return data;
  return { ...data, source: `file:${path.basename(real)}`, fetchedAt: now().toISOString() };
}

module.exports = { pinnedFetch, pinAddress, fetchDocument, readLocalFile, describeUrl, sniff, htmlToRowsAndText, isLocalHost, isPrivateIp, MAX_BYTES, TIMEOUT_MS };
