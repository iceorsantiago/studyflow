// Optional .env files. Values already in the environment win, so a shell export always overrides a file.
// Order: ~/.config/studyflow/.env (installed app), then <repo>/.env (development).
const fs = require('node:fs');

function parseEnv(text) {
  const out = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, '');
    out[match[1]] = value;
  }
  return out;
}

/** Loads each existing file into env without overwriting. Returns the files that were read. */
function loadEnvFiles(files, env = process.env) {
  const loaded = [];
  for (const file of files) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    for (const [key, value] of Object.entries(parseEnv(text))) if (env[key] === undefined) env[key] = value;
    loaded.push(file);
  }
  return loaded;
}

module.exports = { parseEnv, loadEnvFiles };
