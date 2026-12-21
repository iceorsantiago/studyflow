// Structured JSON-lines log in ~/.local/state/studyflow/logs/main.log, rotated at 1 MB (one old file kept).
// Anything that looks like an API key is redacted before it is written.
const fs = require('node:fs');
const path = require('node:path');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const MAX_BYTES = 1024 * 1024;
// Keys keep a short prefix (enough to tell which provider) and lose the rest. Bearer tokens and credential
// parameters are removed completely. Order matters: sk-ant- is matched before the generic sk- rule.
const SECRET = /(sk-ant-[A-Za-z0-9_-]{6})[A-Za-z0-9_-]+|(sk-[A-Za-z0-9][A-Za-z0-9_-]{3})[A-Za-z0-9_-]{12,}|(AIza[A-Za-z0-9_-]{4})[A-Za-z0-9_-]+|(AQ\.[A-Za-z0-9_-]{4})[A-Za-z0-9._-]+/g;
const BEARER = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi;
const CREDENTIAL_PARAM = /([?&](?:key|api_key|apikey|access_token|token)=)[^&\s"']+/gi;

const redact = (text) => String(text)
  .replace(SECRET, (_m, a, b, c, d) => `${a || b || c || d}…[redacted]`)
  .replace(BEARER, '$1[redacted]')
  .replace(CREDENTIAL_PARAM, '$1[redacted]');

function createLogger({ dir, level = process.env.SF_LOG_LEVEL || 'info', echo = !!process.env.SF_LOG_STDERR } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  const file = dir ? path.join(dir, 'main.log') : null;
  let ready = false;
  const write = (lvl, msg, fields) => {
    if (LEVELS[lvl] < threshold) return;
    const extra = {};
    for (const [k, v] of Object.entries(fields || {})) extra[k] = v instanceof Error ? redact(v.message) : v;
    const line = redact(JSON.stringify({ t: new Date().toISOString(), level: lvl, msg: redact(msg), ...extra })) + '\n';
    if (echo) process.stderr.write(line);
    if (!file) return;
    try {
      if (!ready) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); ready = true; }
      try { if (fs.statSync(file).size > MAX_BYTES) fs.renameSync(file, file + '.1'); } catch {}
      fs.appendFileSync(file, line, { mode: 0o600 });
    } catch {}
  };
  return {
    file,
    debug: (m, f) => write('debug', m, f),
    info: (m, f) => write('info', m, f),
    warn: (m, f) => write('warn', m, f),
    error: (m, f) => write('error', m, f)
  };
}

module.exports = { createLogger, redact };
