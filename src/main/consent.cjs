// Cloud AI consent, enforced in the main process. The page keeps settings.remoteEnabled in the data file; every save
// and load passes through here, and the cloud clients (Claude, Gemini, cloud speech-to-text) refuse to send anything
// unless the stored setting is exactly true. A page that skips its own check still cannot reach a cloud service.
function createConsent() {
  let on = false, speech = false;
  const message = 'Remote processing is off. Turn it on in Settings (cloud AI) before text or audio can be sent to a cloud service.';
  const speechMessage = 'Cloud voice typing is not allowed yet. Turn on "Send my recordings to OpenAI" in Settings > Voice typing (a separate permission from cloud AI) before audio can be sent to OpenAI.';
  return {
    /** Call with the state that was just loaded from, or saved to, the data file. */
    update(state) { on = state?.settings?.remoteEnabled === true; speech = state?.settings?.sttConsent === true; },
    /** Speech-to-text in the cloud needs its own, separate permission as well as remote processing. */
    speechGranted: () => on && speech,
    requireSpeech() { if (!on) throw new Error(message); if (!speech) throw new Error(speechMessage); },
    granted: () => on,
    require() { if (!on) throw new Error(message); },
  };
}

/** For clients built without a consent object: always refuses. */
const denied = { granted: () => false, speechGranted: () => false, requireSpeech() { throw new Error('Remote processing is off. Turn it on in Settings (cloud AI) before text or audio can be sent to a cloud service.'); }, require() { throw new Error('Remote processing is off. Turn it on in Settings (cloud AI) before text or audio can be sent to a cloud service.'); } };

module.exports = { createConsent, denied };
