// Cloud API keys. Two sources, in this order:
//   1. a key saved from Settings, encrypted with Electron safeStorage (on Linux: the Secret Service,
//      i.e. gnome-keyring here; on Windows: DPAPI) and stored as a 0600 file in ~/.local/share/studyflow/keys/;
//   2. SF_ANTHROPIC_API_KEY / SF_GEMINI_API_KEY / SF_OPENAI_API_KEY from the environment or a .env file.
// The OpenAI key is only used for speech-to-text (gpt-transcribe), never for the journal's text.
// Keys never leave the main process.
const fs = require('node:fs');
const path = require('node:path');

const PROVIDERS = ['claude', 'gemini', 'openai'];
const ENV_NAMES = { claude: 'SF_ANTHROPIC_API_KEY', gemini: 'SF_GEMINI_API_KEY', openai: 'SF_OPENAI_API_KEY' };
const FILE_NAMES = { claude: 'llm-key.bin', gemini: 'llm-key-gemini.bin', openai: 'stt-key-openai.bin' };
const KEY_RULES = {
  claude: [/^sk-ant-[A-Za-z0-9_-]{10,}$/, 'That does not look like an Anthropic API key (it starts with sk-ant-).'],
  openai: [/^sk-[A-Za-z0-9_-]{20,300}$/, 'That does not look like an OpenAI API key (it starts with sk-). Create one at platform.openai.com > API keys.'],
  gemini: [/^[A-Za-z0-9._~+/=-]{20,300}$/, 'That does not look like a Gemini API key (a long string without spaces, starting with AIza or AQ.). Copy it again from Google AI Studio.']
};

const normalizeProvider = (provider) => (provider === 'gemini' || provider === 'openai' ? provider : 'claude');
// Pasted keys often carry quotes, a trailing newline or a stray space; none of those belong to the key.
const cleanKey = (key) => String(key || '').replace(/\s+/g, '').replace(/^["'`]+|["'`]+$/g, '');

/**
 * @param {{ dir: string, legacyDirs?: string[], safeStorage: Electron.SafeStorage, env?: NodeJS.ProcessEnv, log?: any }} opts
 */
function createSecrets({ dir, legacyDirs = [], safeStorage, env = process.env, log, platform = process.platform }) {
  const keyPath = (provider) => path.join(dir, FILE_NAMES[normalizeProvider(provider)]);
  const findFile = (provider) => [keyPath(provider), ...legacyDirs.map((d) => path.join(d, FILE_NAMES[normalizeProvider(provider)]))].find((f) => fs.existsSync(f));

  // basic_text means Chromium found no keyring and would "encrypt" with a fixed, public password.
  // getSelectedStorageBackend exists only on Linux. Windows encrypts with DPAPI (bound to the Windows user account) and
  // macOS with the Keychain; neither has a "basic_text" fallback.
  const backend = () => {
    if (platform === 'win32') return 'dpapi';
    if (platform === 'darwin') return 'keychain';
    try { return typeof safeStorage.getSelectedStorageBackend === 'function' ? safeStorage.getSelectedStorageBackend() : 'unknown'; } catch { return 'unknown'; }
  };
  const secure = async () => (await safeStorage.isAsyncEncryptionAvailable()) && backend() !== 'basic_text';

  async function read(provider) {
    provider = normalizeProvider(provider);
    const file = findFile(provider);
    if (file) {
      try {
        const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(fs.readFileSync(file));
        if (result && shouldReEncrypt && file === keyPath(provider)) {
          try { fs.writeFileSync(file, await safeStorage.encryptStringAsync(result), { mode: 0o600 }); } catch {}
        }
        if (result) return result;
      } catch (error) {
        // A key saved on another computer (for example Windows DPAPI) cannot be decrypted here.
        log?.warn('saved key could not be decrypted', { provider, error });
      }
    }
    return cleanKey(env[ENV_NAMES[provider]]);
  }

  // Whether a saved key file decrypts on this computer (DPAPI on Windows, the keyring on Linux). Local only: the key
  // is decrypted in this process and dropped; it is never returned or sent anywhere.
  // Gives up after 2.5 s (like the startup key check) and answers null, "not checked", so a slow or locked keyring
  // never holds up Settings; the page then shows the plain "Saved and encrypted" text.
  async function decrypts(file, timeoutMs = 2500) {
    let timer;
    const check = (async () => { try { const { result } = await safeStorage.decryptStringAsync(fs.readFileSync(file)); return !!result; } catch { return false; } })();
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); timer.unref?.(); });
    try { return await Promise.race([check, timeout]); } finally { clearTimeout(timer); }
  }

  async function status() {
    const out = { encryption: await secure(), backend: backend() };
    for (const provider of PROVIDERS) {
      const file = findFile(provider);
      out[provider] = !!file || !!cleanKey(env[ENV_NAMES[provider]]);
      out[`${provider}Source`] = file ? 'keyring' : env[ENV_NAMES[provider]] ? 'env' : null;
      out[`${provider}Decrypts`] = file ? await decrypts(file) : null;
    }
    return out;
  }

  async function save(provider, key) {
    provider = normalizeProvider(provider);
    key = cleanKey(key);
    if (!KEY_RULES[provider][0].test(key)) throw new Error(KEY_RULES[provider][1]);
    if (!(await secure())) {
      throw new Error(platform === 'linux'
        ? `No system keyring is available (backend: ${backend()}), so the key was not saved. Start gnome-keyring, or put ${ENV_NAMES[provider]}=... in ~/.config/studyflow/.env.`
        : `System encryption is not available (backend: ${backend()}), so the key was not saved. Put ${ENV_NAMES[provider]}=... in %APPDATA%\\studyflow\\.env instead.`);
    }
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const target = keyPath(provider);
    fs.writeFileSync(target, await safeStorage.encryptStringAsync(key), { mode: 0o600 });
    // POSIX owner-only mode. Windows ignores these bits (the file is protected by DPAPI encryption and the
    // per-user profile ACL, not by chmod), so nothing is claimed or attempted there beyond the encryption.
    if (platform !== 'win32') fs.chmodSync(target, 0o600);
    log?.info('api key saved', { provider, backend: backend() });
    return true;
  }

  function clear(provider) {
    provider = normalizeProvider(provider);
    for (const file of [keyPath(provider), ...legacyDirs.map((d) => path.join(d, FILE_NAMES[provider]))]) { try { fs.unlinkSync(file); } catch {} }
    log?.info('api key removed', { provider });
    return true;
  }

  return { read, status, save, clear, backend };
}

module.exports = { createSecrets, cleanKey, KEY_RULES, ENV_NAMES };
