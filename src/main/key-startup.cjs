// Loads the data key without holding the window back. The system keyring can take ~25 s to answer (or never
// answer) when there is no Secret Service, so the window is created first and everything that needs the key
// (reading the data file) waits for this, but only up to a limit. After the limit the key counts as "not
// available": an encrypted file stays locked (nothing is written, nothing is lost) and the page shows the
// "keyring locked" screen with a Try again button. A late answer from the keyring is still accepted.
const DEFAULT_TIMEOUT_MS = 8000;

function createKeyStartup({ load, timeoutMs = DEFAULT_TIMEOUT_MS, log, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let state = 'idle'; // idle | loading | ready | absent (no key, answered) | timeout | failed
  let inflight = null; // the keyring call itself, which may outlive a timeout

  /** One bounded attempt. Resolves with the state; never rejects. */
  function attempt() {
    state = 'loading';
    if (!inflight) {
      inflight = Promise.resolve()
        .then(load)
        .then((ok) => { state = ok ? 'ready' : 'absent'; }, (error) => { log?.warn('data key not loaded', { error }); state = 'failed'; })
        .then(() => { inflight = null; });
    }
    let timer;
    const limit = new Promise((resolve) => { timer = setTimer(() => { if (state === 'loading') { state = 'timeout'; log?.warn('data key: keyring did not answer in time', { timeoutMs }); } resolve(); }, timeoutMs); });
    return Promise.race([inflight, limit]).then(() => { clearTimer(timer); return state; });
  }
  let current = null;
  const bounded = () => { if (!current) current = attempt().finally(() => { current = null; }); return current; };

  return {
    start: bounded,
    /** Resolves when the key is loaded, known to be absent, failed, or the limit passed. */
    wait: () => (state === 'idle' || state === 'loading' ? bounded() : Promise.resolve(state)),
    /** A new bounded attempt (the Try again button). */
    retry: () => bounded(),
    state: () => state,
    pending: () => state === 'loading' || state === 'idle',
    /** Plain words for the person when the key store did not answer. */
    message: () => (state === 'timeout' ? 'The system keyring did not answer in time. Your data was not touched. Unlock the system keyring (sign in again or start your keyring service), then press Try again.' : null)
  };
}

module.exports = { createKeyStartup, DEFAULT_TIMEOUT_MS };
