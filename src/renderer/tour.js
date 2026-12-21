// The first-run tutorial: a short, skippable, keyboard-operable tour (no libraries, no network).
// Pure step/state logic is exported for unit tests; the DOM part runs only in the app. The only thing stored is
// settings.tourSeen + settings.tourVersion. Closing the tour never touches the setup wizard's "done" state.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SFTour = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const VERSION = 1;
  // target = CSS selector of a real element to highlight; the card is centred when it is missing or hidden.
  const STEPS = [
    { id: 'welcome', title: 'Welcome to StudyFlow', target: null, body: 'StudyFlow is a study and time companion for your day. Everything you enter stays on this computer: there is no account and no tracking. This quick tour takes about two minutes, and you can skip it at any time.' },
    { id: 'sidebar', title: 'Pages in the sidebar', target: '.nav-scroll', body: 'Home shows today at a glance. Day Journal is where you write or say what you did. Activity lists your logged time, Goals tracks targets, and Reports shows your weeks. Your Week, Planner, Semester and Well-being are on by default; Settings (Modules) switches parts on or off.' },
    { id: 'timer', title: 'The timer bar', target: '#activityBar', body: 'At the bottom, press Study, Class, Work, Exercise or Sleep to start timing right away. Pause for a break and resume, or stop to save the session. You can adjust the times afterwards.' },
    { id: 'tell', title: 'Tell me, and voice typing', target: '.home-composer', body: 'Type what happened in the Tell me box ("studied physics 2 to 4, quiz Thursday") and review it before anything is saved. The microphone (Ctrl+Shift+M) types for you. Voice typing needs a one-time download that only starts after you agree.' },
    { id: 'tasks', title: 'Tasks and objectives', target: '[data-page="Tasks"]', body: 'Tasks are single things with a due date. Objectives are things you want to keep doing, like training three times a week. Both show up on Home and in Your Week when the Tasks and calendar module is on (it is by default).' },
    { id: 'subjects', title: 'Subjects, semesters and vacation', target: '[data-page="Your Subjects"]', body: 'Add your subjects and weekly timetable, and set your semester dates. When a semester ends, vacation mode takes over, so Home talks about rest and the countdown to classes instead of studying.' },
    { id: 'cat', title: 'Your companion', target: null, body: 'A small cat keeps you company on Home and reacts to what you do. If you would rather not have it, open Settings, then Appearance, and set the companion to Off.' },
    { id: 'privacy', title: 'Backup, export and privacy', target: null, body: 'In Settings you can export your data, keep backups and restore them. "Delete all my data" removes everything StudyFlow stores here. Nothing leaves this computer unless you turn on a cloud AI yourself and press a button that sends text.' },
    { id: 'help', title: 'Help, Settings and shortcuts', target: '.sidebar-bottom', body: 'Help and Settings are at the bottom of the sidebar, and you can replay this tour from Help or Home. Shortcuts: Ctrl+K quick add, Ctrl+T start an activity, Ctrl+Shift+M voice, Ctrl and plus or minus to change text size. If things feel heavy, Help has a Support button with help lines, available whatever you have switched on.', support: true }
  ];
  const clamp = (i, n = STEPS.length) => Math.max(0, Math.min(n - 1, Number.isFinite(i) ? Math.trunc(i) : 0));
  const stepLabel = (i, n = STEPS.length) => `Step ${clamp(i, n) + 1} of ${n}`;
  const nextIndex = (i, n = STEPS.length) => Math.min(n, clamp(i, n) + 1); // n means "finished"
  const prevIndex = (i, n = STEPS.length) => Math.max(0, clamp(i, n) - 1);
  const isSeenIn = (settings) => !!settings && settings.tourSeen === true && settings.tourVersion === VERSION;
  const markSeen = (settings) => { settings.tourSeen = true; settings.tourVersion = VERSION; return settings; };
  const resetIn = (settings) => { delete settings.tourSeen; delete settings.tourVersion; return settings; };
  /** Onboarding is complete only when the person finished or explicitly skipped it. A profile saved by the old build that
   *  has onboarded=true but never chose modules and holds no content is treated as never set up (one-time migration). */
  function migrateOnboarding(settings, data) {
    if (!settings || settings.onboardingExplicit === true || settings.onboarded !== true) return false;
    const empty = ['subjects', 'plans', 'sessions'].every((k) => !(data && data[k] && data[k].length));
    if (settings.modulesChosen !== true && empty) { settings.onboarded = false; return true; }
    return false;
  }

  let layer = null, idx = 0, opener = null, onDone = null, keyHandler = null, resizeHandler = null;
  const app = () => (typeof window !== 'undefined' ? window.SFApp : null);
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const visible = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const behind = () => ['.app-shell', '#activityBar', '#skipLink'].map((s) => document.querySelector(s)).filter(Boolean);
  const isOpen = () => !!layer;

  function place() {
    if (!layer) return;
    const step = STEPS[idx], card = layer.querySelector('.tour-card'), ring = layer.querySelector('.tour-ring');
    const target = step.target ? document.querySelector(step.target) : null;
    card.style.cssText = ''; ring.hidden = true; layer.classList.remove('tour-spot');
    if (!visible(target)) { layer.classList.add('tour-centered'); return; }
    target.scrollIntoView?.({ block: 'nearest' });
    const r = target.getBoundingClientRect(), vw = innerWidth, vh = innerHeight, pad = 6;
    ring.hidden = false; layer.classList.add('tour-spot');
    Object.assign(ring.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    const cw = Math.min(card.offsetWidth || 420, vw - 24), ch = card.offsetHeight || 260;
    let left, top;
    if (r.right + 16 + cw <= vw - 12 && r.width < vw * 0.5) { left = r.right + 16; top = Math.min(Math.max(12, r.top), vh - ch - 12); }       // right of it
    else if (r.top - ch - 16 >= 12) { left = Math.min(Math.max(12, r.left), vw - cw - 12); top = r.top - ch - 16; }                                  // above it
    else if (r.bottom + 16 + ch <= vh - 12) { left = Math.min(Math.max(12, r.left), vw - cw - 12); top = r.bottom + 16; }                           // below it
    else { layer.classList.add('tour-centered'); ring.hidden = true; layer.classList.remove('tour-spot'); return; }                                                                      // no room: centred card
    layer.classList.remove('tour-centered');
    Object.assign(card.style, { position: 'fixed', left: `${left}px`, top: `${Math.max(12, top)}px`, transform: 'none' });
  }
  function render(focusHeading = true) {
    const step = STEPS[idx], last = idx === STEPS.length - 1;
    layer.querySelector('.tour-card').innerHTML = `<p class="tour-count">${stepLabel(idx)}</p><h2 id="tourTitle" tabindex="-1">${esc(step.title)}</h2><p id="tourBody">${esc(step.body)}</p>
      <div class="tour-actions">${step.support ? '<button type="button" class="text-button" data-tour="support">Open support options</button>' : ''}<button type="button" class="secondary-button" data-tour="skip">Skip tour</button><span class="tour-spacer"></span>${idx ? '<button type="button" class="secondary-button" data-tour="back">Back</button>' : ''}<button type="button" class="primary-button" data-tour="${last ? 'done' : 'next'}">${last ? 'Done' : 'Next'}</button></div>`;
    layer.querySelector('.tour-card').setAttribute('aria-describedby', 'tourBody');
    layer.classList.remove('tour-centered');
    place();
    if (focusHeading) layer.querySelector('.tour-actions .primary-button')?.focus({ preventScroll: true });
  }
  function finish(markDone) {
    if (!layer) return;
    const a = app();
    if (markDone && a) { markSeen(a.state().settings); a.persist(); }
    removeEventListener('keydown', keyHandler, true); removeEventListener('resize', resizeHandler);
    layer.remove(); layer = null;
    for (const el of behind()) el.removeAttribute('inert');
    if (opener?.isConnected) try { opener.focus({ preventScroll: true }); } catch {}
    else { const h = document.querySelector('#content h1'); if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); } }
    opener = null;
    const cb = onDone; onDone = null; cb?.();
  }
  function trap(e) {
    if (!layer) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); finish(true); return; }
    if (e.key !== 'Tab') return;
    const f = [...layer.querySelectorAll('button:not([disabled])')];
    if (!f.length) return;
    const first = f[0], lastEl = f[f.length - 1], cur = document.activeElement;
    if (!layer.contains(cur)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && cur === first) { e.preventDefault(); lastEl.focus(); }
    else if (!e.shiftKey && cur === lastEl) { e.preventDefault(); first.focus(); }
  }
  function start(options = {}) {
    if (layer) return;
    const a = app();
    // Never stack on another dialog: the caller queues the tour until the modal is closed.
    if (document.getElementById('modalBackdrop') && !document.getElementById('modalBackdrop').classList.contains('hidden')) { if (typeof options.onDone === 'function') options.onDone(); return; }
    opener = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    onDone = options.onDone || null; idx = clamp(options.step || 0);
    layer = document.createElement('div'); layer.className = 'tour-layer';
    layer.innerHTML = '<div class="tour-ring" hidden></div><section class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tourTitle"></section>';
    document.body.append(layer);
    for (const el of behind()) el.setAttribute('inert', '');
    layer.addEventListener('click', (e) => {
      const b = e.target.closest('[data-tour]'); if (!b) return;
      const act = b.dataset.tour;
      if (act === 'support') { finish(true); app()?.openSupport?.(); return; }
      if (act === 'skip' || act === 'done') return finish(true);
      idx = act === 'back' ? prevIndex(idx) : nextIndex(idx);
      if (idx >= STEPS.length) return finish(true);
      render();
    });
    keyHandler = trap; resizeHandler = () => place();
    addEventListener('keydown', keyHandler, true); addEventListener('resize', resizeHandler);
    render();
    return a;
  }
  const isSeen = () => isSeenIn(app()?.state().settings);
  const reset = () => { const a = app(); if (a) { resetIn(a.state().settings); a.persist(); } };
  return { VERSION, STEPS, clamp, stepLabel, nextIndex, prevIndex, isSeenIn, markSeen, resetIn, migrateOnboarding, start, isSeen, reset, isOpen };
});
