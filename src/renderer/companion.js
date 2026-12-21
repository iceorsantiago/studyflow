/* Decorative companion: a small black cat (default) or dog in one fixed screen corner. It never walks; what it is doing
   depends on what you are doing. Needs cat-rig.js, cat-art.js and cat-driver.js; the dog is a simple idle drawing.
   The same small "mind" (state machine) also drives the Home / welcome hero: SFHero follows it, and while a hero is on
   screen the corner cat steps aside, so there is only ever one cat to look at.
   Privacy: the cat reacts only to coarse in-app events and local timers. It is told THAT typing happens (and where the box
   is on screen, as two numbers), never what is typed; it never sees which app, site or file you use; nothing is stored,
   logged or sent anywhere. The file also holds the rules (priority and cooldown table) as pure functions, unit-tested.
   API (window.SFCompanion):
     setMode('cat' | 'dog' | 'off')   which animal; 'off' hides it
     getMode(), setEnabled(bool), isEnabled()   the Settings off switch (false hides it whatever the mode)
     setReactions('lively' | 'calm' | 'off', animated = true)   Settings > Appearance > Cat reactions (and the Hero animation switch)
     notify(event, meta)   coarse events only:
        timer:  'study-start' | 'study-pause' | 'study-stop' | 'study-finish' | 'break-start' | 'break-end'
        tasks:  'task-done' | 'goal-done' | 'daily-goal' | 'overdue' | 'empty-day'
        user:   'typing' ({x, y} = centre of the field, numbers only) | 'save' | 'cat-click'
        other:  'idle-long' | 'app-blur' | 'app-focus'
     pet({ announce })  the Pet the cat button: purr for about 3 s; returns false when it did nothing (reactions off, no cat)
     getPose()        the pose the mind wants now ('sit' | 'look' | 'happy' | 'groom' | 'sleep' | 'play' | 'eat')
     onPose(fn)       fn(pose) is called on every change (the hero uses it); returns an unsubscribe function
     relayout()       re-measure after the layout or the text zoom changed (also automatic on resize)
   What the cat does (bridge motions between big poses, timing is randomised, never periodic). Priority: what you do to the cat >
   task and goal events > timer state > idle. Every reaction has a cooldown; see REACTIONS below for the numbers.
     study-start, and the whole focus session        stretches, then sleeps (breathing only); every ~25 min one slow blink
     study-pause                                     looks up;  study-finish: happy for a few seconds
     break-start                                     plays with the hanging toy; after about a minute it eats, then washes a paw
     task-done / goal-done / daily-goal / streak     happy ~6 s / play ~10 s / play ~8 s / happy, then groom
     overdue task or deadline today on Home          sits alert and looks at the laptop;  empty day: looks out of the window
     typing in a text box                            looks toward it, ears perk (during a focus session: only an ear, rarely)
     Add to my day / save                            a small ear flick and tail wag
     Pet the cat (button) / click on the cat         purr: eyes close, a small "purr" bubble, about 3 s
     after 22:00 (until 05:00)                       sleepy: sleeps, a little dimmer;  first activity of a morning: one stretch
     2 minutes without input                         small variety: looks at the window, washes a paw, (Lively) flicks its tail
     10 minutes without input                        sleeps; any input wakes it with an ear flick
     app-blur                                        everything pauses until the window has focus again
   Cat reactions: Lively (more variety, shorter cooldowns, notices the pointer from farther) / Calm (default) / Off (the pose
   stays still but visible; nothing reacts, the Pet button is hidden).
   Aria-hidden art with pointer-events:none: no role, no live region, never focusable. The only announcement is a polite
   status "The cat is purring", made only when the Pet the cat button is used. The art fades over text and disappears while it
   would cover a button, link or field, or the control that has focus. Under prefers-reduced-motion each state is a still pose.
   The old window.SFCats entry points stay as no-ops. */
(function () {
  'use strict';
  /* ================= the rules (pure functions, no DOM, unit-tested in test/unit/cat-mind.test.cjs) =================
     One table decides which reaction may play. Priority: what the user does to the cat (user) beats a task or goal event
     (task), which beats the timer state (timer), which beats idle variety (idle). A reaction needs its own cooldown to have
     passed, and a lower priority one never interrupts a higher one that is still holding. `focus` says what happens during a
     running study session: false = nothing, 'rare' = only a tiny motion and a long cooldown, true = allowed.
     `lively` marks reactions that exist only in the Lively level. `state` ones change what the cat is doing (the timer); they
     are never blocked by cooldowns. The only input is a coarse event name: nothing the user types, reads or opens is passed in. */
  const PRIO = { idle: 1, timer: 2, task: 3, user: 4 };
  const SCALE = { lively: 0.6, calm: 1 };      // cooldown multiplier per level ('off' plays nothing)
  const FOCUS_SCALE = 10;                      // 'rare' reactions wait ten times longer during a focus session
  const MIN = 60000;
  const REACTIONS = {
    'typing':       { prio: 'user',  cool: 6000,       hold: 1500,  focus: 'rare' },   // look toward the text, ears perk
    'save':         { prio: 'user',  cool: 3000,       hold: 1200,  focus: 'rare' },   // Add to my day / save: ear flick, tail wag
    'pet':          { prio: 'user',  cool: 1000,       hold: 3000,  focus: true },     // the Pet the cat button: purr
    'cat-click':    { prio: 'user',  cool: 1500,       hold: 1200,  focus: true },     // a click on the picture of the cat
    'wake':         { prio: 'user',  cool: 0,          hold: 800,   focus: true },     // any input after the idle sleep: ear flick
    'study-start':  { prio: 'timer', cool: 0,          hold: 0,     focus: true, state: true },
    'study-pause':  { prio: 'timer', cool: 0,          hold: 0,     focus: true, state: true },
    'study-stop':   { prio: 'timer', cool: 0,          hold: 0,     focus: true, state: true },
    'break-start':  { prio: 'timer', cool: 0,          hold: 0,     focus: true, state: true },
    'break-end':    { prio: 'timer', cool: 0,          hold: 0,     focus: true, state: true },
    'focus-tick':   { prio: 'timer', cool: 20 * MIN,   hold: 1500,  focus: true },     // every ~25 min of an unbroken session: one slow blink
    'study-finish': { prio: 'timer', cool: 30000,      hold: 4500,  focus: true },     // a session ended: happy
    'task-done':    { prio: 'task',  cool: 4000,       hold: 6000,  focus: false },
    'tasks-streak': { prio: 'task',  cool: 2 * MIN,    hold: 14000, focus: false },    // three tasks in 15 minutes: happy, then groom
    'goal-done':    { prio: 'task',  cool: 4000,       hold: 10000, focus: false },
    'daily-goal':   { prio: 'task',  cool: MIN,        hold: 8000,  focus: false },    // today's list is done: play briefly
    'overdue':      { prio: 'task',  cool: 30 * MIN,   hold: 9000,  focus: false },    // an overdue task or a deadline today is on Home: alert, looks at the laptop
    'empty-day':    { prio: 'idle',  cool: 30 * MIN,   hold: 12000, focus: false },    // nothing planned: sits and looks out of the window
    'morning':      { prio: 'timer', cool: 12 * 60 * MIN, hold: 2500, focus: false },  // first activity of a morning: one stretch
    'late-night':   { prio: 'timer', cool: 0,          hold: 0,     focus: true, state: true },  // after 22:00 (until 05:00): sleepy and dim
    'idle-look':    { prio: 'idle',  cool: 40000,      hold: 5000,  focus: false },
    'idle-groom':   { prio: 'idle',  cool: 90000,      hold: 12000, focus: false },
    'idle-tail':    { prio: 'idle',  cool: 40000,      hold: 2500,  focus: false, lively: true },
    'idle-sleep':   { prio: 'idle',  cool: 0,          hold: 0,     focus: false, state: true }   // 10 minutes without input
  };
  const IDLE = { varietyMs: 2 * MIN, sleepMs: 10 * MIN, focusEveryMs: 25 * MIN, streakNeed: 3, streakWindowMs: 15 * MIN, lateFrom: 22, lateUntil: 5, morningFrom: 5, morningUntil: 10 };

  const known = (id) => Object.prototype.hasOwnProperty.call(REACTIONS, id);
  function cooldownFor(id, level, focus) {
    const r = REACTIONS[id]; if (!r) return Infinity;
    return r.cool * (SCALE[level] || 1) * (focus && r.focus === 'rare' ? FOCUS_SCALE : 1);
  }
  /* may reaction `id` play now? input: { now, last: {id: timestamp}, overlay: {prio, until} | null, level, focus: bool }.
     Returns { ok, reason } with reason one of '', 'unknown', 'off', 'lively-only', 'focus', 'cooldown', 'busy'. */
  function allow(id, st) {
    const r = REACTIONS[id];
    if (!r) return { ok: false, reason: 'unknown' };
    if (!SCALE[st.level]) return { ok: false, reason: 'off' };
    if (r.lively && st.level !== 'lively') return { ok: false, reason: 'lively-only' };
    if (st.focus && !r.focus) return { ok: false, reason: 'focus' };
    if (r.state) return { ok: true, reason: '' };
    const last = st.last && st.last[id];
    if (typeof last === 'number' && st.now - last < cooldownFor(id, st.level, st.focus)) return { ok: false, reason: 'cooldown' };
    const o = st.overlay;
    if (o && o.until > st.now && PRIO[o.prio] > PRIO[r.prio]) return { ok: false, reason: 'busy' };
    return { ok: true, reason: '' };
  }
  /* typing gate: only the fact that typing is happening. A reaction fires at the start of a burst (after 1.5 s of quiet) or,
     in a long burst, at most every 12 s; never twice within 5 s. state: { lastKey, lastFire } (timestamps only). */
  function typingGate(st, now) {
    const prev = st || { lastKey: -Infinity, lastFire: -Infinity };
    const burstStart = now - prev.lastKey > 1500, sinceFire = now - prev.lastFire;
    const fire = sinceFire >= 5000 && (burstStart || sinceFire >= 12000);
    return { fire, st: { lastKey: now, lastFire: fire ? now : prev.lastFire } };
  }
  const idleStage = (idleMs) => (idleMs >= IDLE.sleepMs ? 'sleep' : idleMs >= IDLE.varietyMs ? 'variety' : 'active');
  /* seeded, jittered gap before the next idle variety (rand is a 0..1 function) */
  function nextIdleDelay(rand, level) { return (level === 'lively' ? 15000 + rand() * 25000 : 30000 + rand() * 50000); }
  function pickIdle(rand, level) {
    const w = level === 'lively' ? [['idle-look', 0.4], ['idle-groom', 0.3], ['idle-tail', 0.3]] : [['idle-look', 0.65], ['idle-groom', 0.35]];
    let x = rand(); for (const [id, p] of w) { if (x < p) return id; x -= p; }
    return w[0][0];
  }
  const dayPart = (hour) => (hour >= IDLE.lateFrom || hour < IDLE.lateUntil ? 'late' : hour >= IDLE.morningFrom && hour < IDLE.morningUntil ? 'morning' : 'day');
  /* a focus tick is due every ~25 minutes of an uninterrupted session (elapsed ms since the start, ms of the last tick) */
  const focusTickDue = (elapsed, lastTick) => elapsed - (lastTick || 0) >= IDLE.focusEveryMs;
  /* tasks done in a row: pushes `now`, drops entries older than the window, hit when there are enough. Resets after a hit. */
  function streak(times, now) {
    const kept = (times || []).filter((t) => now - t <= IDLE.streakWindowMs).concat(now);
    return kept.length >= IDLE.streakNeed ? { times: [], hit: true } : { times: kept, hit: false };
  }
  const Mind = { PRIO, REACTIONS, IDLE, known, cooldownFor, allow, typingGate, idleStage, nextIdleDelay, pickIdle, dayPart, focusTickDue, streak, LEVELS: ['lively', 'calm', 'off'] };
  if (typeof module === 'object' && module.exports) module.exports = Mind;
  if (typeof window === 'undefined') return;
  window.SFCatMind = Mind;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const DOG = `<svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
<g class="cmp-d-tail"><path d="M68 90 Q92 90 90 70" fill="none" stroke="#C98B4B" stroke-width="9" stroke-linecap="round"/></g>
<g class="cmp-d-body"><ellipse cx="50" cy="74" rx="23" ry="24" fill="#C98B4B"/><ellipse cx="50" cy="80" rx="12" ry="16" fill="#F3DDB8"/>
<ellipse cx="41" cy="95" rx="7.5" ry="4.4" fill="#F3DDB8"/><ellipse cx="59" cy="95" rx="7.5" ry="4.4" fill="#F3DDB8"/></g>
<g><path d="M28 24 Q16 28 20 52 Q30 54 33 38Z" fill="#8A5A2B"/><path d="M72 24 Q84 28 80 52 Q70 54 67 38Z" fill="#8A5A2B"/>
<ellipse cx="50" cy="40" rx="22" ry="19" fill="#C98B4B"/><ellipse cx="50" cy="50" rx="12" ry="9" fill="#F3DDB8"/>
<g class="cmp-d-eye"><ellipse cx="41" cy="38" rx="3.6" ry="4.4" fill="#2A1608"/><circle cx="40" cy="36.6" r="1.2" fill="#fff"/></g>
<g class="cmp-d-eye"><ellipse cx="59" cy="38" rx="3.6" ry="4.4" fill="#2A1608"/><circle cx="58" cy="36.6" r="1.2" fill="#fff"/></g>
<ellipse cx="50" cy="46" rx="4.4" ry="3.2" fill="#2A1608"/><path d="M50 49 Q50 54 45 53.5 M50 49 Q50 54 55 53.5" stroke="#5A3A1A" stroke-width="1.2" fill="none" stroke-linecap="round"/>
<path d="M47 54 Q50 60 53 54Z" fill="#E88C9A"/></g></svg>`;

  let species = 'cat', enabled = true, level = 'calm', animatedFlag = true;
  let root = null, pos = null, cat = null, run = null, statusEl = null;
  let ctx = 'idle';                  // what the user is doing: 'idle' | 'study' | 'break'
  let pose = 'look', paused = false;
  let asleepBy = null;               // 'idle' while the idle sleep is on (input wakes it)
  let overlay = null, purring = false, lateNow = false;
  let clockOffset = 0, hourOverride = null;
  const last = {}, log = [];
  let typing = null, taskTimes = [], lastInput = Date.now(), nextVarietyAt = 0, focusStart = 0, lastFocusTick = 0, morningDay = '';
  const rand = window.SFCatRig ? window.SFCatRig.seeded((Date.now() ^ 0x5bd1e995) >>> 0) : Math.random;
  const listeners = new Set();
  const timers = { hold: 0, groom: 0, brk: 0, brk2: 0, purr: 0, status: 0, gaze1: 0, gaze2: 0, blink: 0 };
  let tickId = 0;
  const clear = (k) => { clearTimeout(timers[k]); timers[k] = 0; };
  const clearAll = () => Object.keys(timers).forEach(clear);
  const now = () => Date.now() + clockOffset;
  const hourNow = () => (hourOverride == null ? new Date(now()).getHours() : hourOverride);
  const reactive = () => species === 'cat' && enabled && animatedFlag && level !== 'off';
  const remember = (id) => { last[id] = now(); log.push(id); if (log.length > 40) log.shift(); };

  /* ---------- the mind: which pose should the cat be in ---------- */
  function show(name) {
    if (pose === name) return;
    pose = name;
    if (cat) { cat.setState(name); if (run) run.update(); }
    listeners.forEach((f) => { try { f(name); } catch { /* a listener must not break the others */ } });
  }
  const calmPose = () => (ctx === 'study' ? 'sleep' : ctx === 'break' ? breakPose : (asleepBy || lateNow) ? 'sleep' : 'look');
  let breakPose = 'play';
  function syncDim() { document.body.classList.toggle('cat-late', lateNow && level !== 'off'); }
  /* play a pose for a while, then go back to what the cat was doing; `then` chains a second pose */
  function holdThenBack(name, ms, then) {
    clear('hold'); clear('groom'); show(name);
    timers.hold = setTimeout(() => {
      timers.hold = 0; if (paused) return;
      if (then) { show(then[0]); timers.groom = setTimeout(() => { timers.groom = 0; if (!paused) show(calmPose()); }, then[1] * rnd(0.85, 1.2)); } else show(calmPose());
    }, ms * rnd(0.85, 1.2));
  }
  // a break: play, after about a minute eat, then wash a paw
  function startBreak() {
    ctx = 'break'; breakPose = 'play'; asleepBy = null;
    clear('hold'); clear('groom'); clear('brk'); clear('brk2');
    show('play');
    timers.brk = setTimeout(() => { timers.brk = 0; if (ctx === 'break') { breakPose = 'eat'; show('eat'); timers.brk2 = setTimeout(() => { timers.brk2 = 0; if (ctx === 'break') { breakPose = 'groom'; show('groom'); } }, rnd(20000, 30000)); } }, rnd(55000, 70000));
  }

  /* ---------- small motions on top of the pose (never change the art) ---------- */
  function fx(name, arg) {
    if (!window.SFCatArt) return;
    const visible = !document.body.classList.contains('has-hero');
    try {
      if (visible && cat && run && run.running()) {
        if (name === 'perk') cat.cue({ perk: 1, t: 1.1 });
        else if (name === 'flick') cat.poke();
        else if (name === 'stretch') cat.cue({ stretch: 1, yawn: 1, pitch: -10, t: 2 });
        else if (name === 'tail') cat.flick(arg || 4);
        else if (name === 'cue') cat.cue(arg);
        else if (name === 'override') cat.override(arg);
        else if (name === 'gaze' && arg) run.gaze(arg.x, arg.y);
        else if (name === 'reach') run.setReach(arg);
      } else if (name === 'override' && cat) cat.override(arg);
    } catch { /* ignore */ }
    try { window.SFHero?.fx?.(name, arg); } catch { /* ignore */ }
  }
  function bubble(text, ms) {
    if (root && !document.body.classList.contains('has-hero')) {
      const b = document.createElement('span'); b.className = 'cmp-bubble'; b.setAttribute('aria-hidden', 'true'); b.textContent = text; root.appendChild(b); setTimeout(() => b.remove(), ms);
    }
    try { window.SFHero?.fx?.('bubble', { text, ms }); } catch { /* ignore */ }
  }
  const laptopPoint = () => { const l = document.querySelector('.sf-hero .hero-laptop'); if (!l) return null; const r = l.getBoundingClientRect(); return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 }; };
  function lookAtLater(getPt, times) { times.forEach((ms, i) => { const k = 'gaze' + (i + 1); clear(k); timers[k] = setTimeout(() => { timers[k] = 0; const p = getPt(); if (p) fx('gaze', p); }, ms); }); }

  /* ---------- reactions ---------- */
  function gate(id) { return Mind.allow(id, { now: now(), last, overlay, level, focus: ctx === 'study' }); }
  function setOverlay(id) { const r = Mind.REACTIONS[id]; overlay = r.hold ? { id, prio: r.prio, until: now() + r.hold } : null; }
  function react(id, meta) {
    if (!reactive() || paused) return false;
    if (!gate(id).ok) return false;
    remember(id); setOverlay(id);
    const studying = ctx === 'study';
    switch (id) {
      case 'typing':
        fx('perk');
        if (!studying && meta && typeof meta.x === 'number') { fx('gaze', { x: meta.x, y: meta.y }); lookAtLater(() => meta, [700]); }
        break;
      case 'save': fx('flick'); fx('tail', 4); break;
      case 'cat-click': fx('perk'); fx('flick'); break;
      case 'wake': fx('flick'); fx('perk'); break;
      case 'focus-tick': fx('override', { eyes: 'closed' }); clear('blink'); timers.blink = setTimeout(() => { timers.blink = 0; fx('override', null); }, 900); break;
      case 'study-finish': holdThenBack('happy', 4500); break;
      case 'task-done': holdThenBack('happy', 6000); break;
      case 'tasks-streak': holdThenBack('happy', 5000, ['groom', 8000]); break;
      case 'goal-done': holdThenBack('play', 10000); break;
      case 'daily-goal': holdThenBack('play', 8000); break;
      case 'overdue': holdThenBack('sit', 9000); fx('cue', { eyes: 'wide', perk: 1, t: 1.6 }); lookAtLater(laptopPoint, [300, 1500, 3000]); break;
      case 'empty-day': if (ctx === 'idle' && !asleepBy && !lateNow) holdThenBack('look', 12000); break;
      case 'morning': if (ctx === 'idle' && !asleepBy) fx('stretch'); break;
      case 'idle-look': holdThenBack('look', 5000); break;
      case 'idle-groom': holdThenBack('groom', 12000); break;
      case 'idle-tail': fx('tail', 5); break;
    }
    return true;
  }
  /* the Pet the cat button: purr, about 3 s. Returns false when nothing happened (so the caller does not announce). */
  function pet(opts) {
    if (!reactive() || paused || !cat && !window.SFHero?.count?.() || purring) return false;
    if (!gate('pet').ok) return false;
    remember('pet'); setOverlay('pet'); purring = true;
    fx('override', { eyes: 'closed' }); fx('perk'); fx('tail', 3);
    bubble('purr', 3000);
    clear('purr'); timers.purr = setTimeout(() => { timers.purr = 0; purring = false; fx('override', null); }, 3000);
    if (opts && opts.announce && statusEl) { statusEl.textContent = 'The cat is purring'; clear('status'); timers.status = setTimeout(() => { timers.status = 0; statusEl.textContent = ''; }, 3600); }
    return true;
  }
  function wake() {
    if (!asleepBy) return;
    asleepBy = null; syncDim();
    if (ctx === 'idle') { show(calmPose()); react('wake'); }
  }
  function noteInput() { lastInput = now(); if (asleepBy) wake(); }
  function idleSleep() {
    if (ctx !== 'idle' || asleepBy || !reactive()) return;
    remember('idle-sleep'); clear('hold'); clear('groom'); overlay = null; asleepBy = 'idle'; show('sleep');
  }
  /* one slow tick (every 5 s): the clock-based behaviours. Cheap, and the only interval the companion owns. */
  function tick() {
    if (paused || !root) return;
    const t = now(), late = Mind.dayPart(hourNow()) === 'late';
    if (late !== lateNow) { lateNow = late; syncDim(); if (ctx === 'idle' && reactive() && !overlay) show(calmPose()); }
    if (!reactive()) return;
    if (ctx === 'study') { if (Mind.focusTickDue(t - focusStart, lastFocusTick)) { lastFocusTick = t - focusStart; react('focus-tick'); } return; }
    if (ctx !== 'idle') return;
    const stage = Mind.idleStage(t - lastInput);
    if (stage === 'sleep') { idleSleep(); return; }
    if (stage === 'variety' && !asleepBy && !lateNow) {
      if (!nextVarietyAt) nextVarietyAt = t + Mind.nextIdleDelay(rand, level) * 0.5;
      if (t >= nextVarietyAt && !(overlay && overlay.until > t)) { nextVarietyAt = t + Mind.nextIdleDelay(rand, level); react(Mind.pickIdle(rand, level)); }
    } else if (stage === 'active') nextVarietyAt = 0;
    if (Mind.dayPart(hourNow()) === 'morning' && !asleepBy) {
      const day = new Date(t).toDateString();
      if (morningDay !== day) { morningDay = day; react('morning'); }
    }
  }
  function startTicker() { if (!tickId) tickId = setInterval(tick, 5000); }

  function applyState(ev) {
    const was = ctx;
    switch (ev) {
      case 'study-start': ctx = 'study'; focusStart = now(); lastFocusTick = 0; break;
      case 'study-pause': case 'study-stop': case 'break-end': ctx = 'idle'; break;
      case 'break-start': ctx = 'break'; break;
    }
    asleepBy = null; overlay = null; clearAll(); purring = false; nextVarietyAt = 0;
    if (level === 'off') return;                      // still but visible: the state is tracked, the pose stays
    if (ev === 'break-start') { startBreak(); return; }
    show(ev === 'study-start' ? 'sleep' : (ev === 'study-pause' || ev === 'study-stop' || ev === 'break-end') ? 'look' : calmPose());
    if (ev === 'study-pause' && reactive()) { remember(ev); fx('cue', { eyes: 'open', pitch: -14, t: 1.6 }); }
    void was;
  }
  const EVENTS = { 'task-done': 1, 'goal-done': 1, 'daily-goal': 1, overdue: 1, 'empty-day': 1, typing: 1, save: 1, 'cat-click': 1, 'study-finish': 1 };
  function notify(ev, meta) {
    if (ev === 'app-blur') { paused = true; clearAll(); if (run) run.setActive(false); return; }
    if (ev === 'app-focus') { syncFocus(); return; }
    if (species === 'off' && !listeners.size) return;
    if (ev === 'study-start' || ev === 'study-pause' || ev === 'study-stop' || ev === 'break-start' || ev === 'break-end') { applyState(ev); return; }
    if (level === 'off') return;
    if (ev === 'idle-long') { idleSleep(); return; }
    if (!EVENTS[ev]) return;
    if (ev === 'typing') {
      const g = Mind.typingGate(typing, now()); typing = g.st; noteInput();
      if (g.fire) react('typing', meta);
      return;
    }
    if (ev === 'task-done') { const s = Mind.streak(taskTimes, now()); taskTimes = s.times; react(s.hit ? 'tasks-streak' : 'task-done'); return; }
    if (ev === 'study-finish') { if (ctx === 'idle') react('study-finish'); return; }
    react(ev, meta);
  }
  /* settings: level of reactions, and whether the Home animation is on (off = nothing reacts) */
  function setReactions(l, animated) {
    const prev = level;
    level = Mind.LEVELS.includes(l) ? l : 'calm'; animatedFlag = animated !== false;
    fx('reach', level === 'lively' ? 1.6 : 1);
    if (level === 'off' || !animatedFlag) { clear('purr'); purring = false; fx('override', null); overlay = null; }
    if (prev === 'off' && level !== 'off' && !paused) show(calmPose());
    syncDim();
    if (lateNow && ctx === 'idle' && reactive() && !overlay) show(calmPose());
  }
  function syncFocus() {
    const away = !document.hasFocus() || document.hidden;
    if (away && !paused) { paused = true; clearAll(); }
    else if (!away && paused) { paused = false; lastInput = now(); }
    if (root) root.classList.toggle('is-paused', away);
    syncRun();
  }
  function syncRun() { if (run) run.setActive(!paused && species === 'cat' && enabled && !document.body.classList.contains('has-hero')); }

  /* ---------- the corner cat ---------- */
  function build() {
    if (root || !document.body) return;
    root = document.createElement('div');
    root.id = 'sfCompanion';
    root.setAttribute('aria-hidden', 'true');
    document.body.appendChild(root);
    // the one live region of the cat: filled only when the Pet the cat button is used, emptied after the purr
    statusEl = document.createElement('div'); statusEl.id = 'sfCatStatus'; statusEl.className = 'sr-only'; statusEl.setAttribute('role', 'status'); statusEl.setAttribute('aria-live', 'polite'); document.body.appendChild(statusEl);
    window.addEventListener('resize', schedulePlace, { passive: true });
    window.addEventListener('scroll', schedulePlace, { passive: true, capture: true });
    window.addEventListener('blur', syncFocus);
    window.addEventListener('focus', syncFocus);
    document.addEventListener('visibilitychange', syncFocus);
    document.addEventListener('focusin', schedulePlace);
    document.addEventListener('focusout', () => setTimeout(schedulePlace, 0));
    document.addEventListener('pointermove', (e) => { noteInput(); if (run && level !== 'off') run.look(e.clientX, e.clientY); }, { passive: true });
    // any input only refreshes a timestamp (and wakes the idle sleep): the key or the pointer position are never kept
    ['keydown', 'pointerdown', 'wheel'].forEach((n) => document.addEventListener(n, noteInput, { passive: true, capture: true }));
    new MutationObserver((recs) => { if (!recs.every((r) => root.contains(r.target) || r.target === statusEl)) schedulePlace(); }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
    lateNow = Mind.dayPart(hourNow()) === 'late';
    render();
    startTicker(); syncDim();
  }

  function render() {
    if (!root) return;
    if (run) { run.destroy(); run = null; }
    if (cat) { cat.destroy(); cat = null; }
    const on = enabled && species !== 'off';
    root.hidden = !on;
    root.className = species === 'dog' ? 'is-dog' : '';
    root.innerHTML = '';
    if (!on) return;
    const art = window.SFCatArt;
    if (species === 'dog' || !art || !window.SFCatRig) { root.innerHTML = `<div class="cmp-pos">${DOG}</div>`; pos = root.firstChild; schedulePlace(); return; }
    root.innerHTML = '<div class="cmp-pos"><svg class="cmp-cat" viewBox="-10 -10 380 355" aria-hidden="true" focusable="false"><g class="sf-cat"></g></svg></div>';
    pos = root.firstChild;
    cat = art.attach(root.querySelector('.sf-cat'), { rest: pose, seed: 21, reduced: window.SFCatDriver ? window.SFCatDriver.reduced() : false });
    cat.render();
    run = window.SFCatDriver ? window.SFCatDriver.run(cat, { el: root }) : null;
    if (run) run.setReach(level === 'lively' ? 1.6 : 1);
    syncFocus();
    schedulePlace();
  }

  /* ---------- never cover a control ---------- */
  const INTERACTIVE = 'button,a[href],input,select,textarea,summary,label,[role="button"],[role="tab"],[tabindex]:not([tabindex="-1"]),.toggle';
  // A real control, not a focusable scroll container such as #content (tabindex=0) that fills the page.
  const REAL = 'button,a[href],input,select,textarea,summary,label,[role="button"],[role="tab"],.toggle';
  function controlOf(el) {
    const c = el && el.closest ? el.closest(INTERACTIVE) : null;
    if (!c || c.id === 'content' || c.classList.contains('content-scroll')) return null;
    if (!c.matches(REAL) && c.getBoundingClientRect().width > 360) return null; // tabindex-only wide region (scroller)
    return c;
  }
  let placeRaf = 0;
  function schedulePlace() { if (!placeRaf) placeRaf = requestAnimationFrame(() => { placeRaf = 0; place(); }); }
  function place() {
    if (!root || root.hidden) return;
    syncRun();
    const bar = document.getElementById('activityBar');
    const barH = bar && bar.offsetParent !== null ? bar.getBoundingClientRect().height : 0;
    root.style.setProperty('--sf-companion-bottom', Math.round(barH + 6) + 'px');
    const box = (pos || root).getBoundingClientRect();
    let state = '';
    const a = document.activeElement;
    if (a && a !== document.body && controlOf(a) === a) {
      const r = a.getBoundingClientRect();
      if (!(r.right < box.left - 8 || r.left > box.right + 8 || r.bottom < box.top - 8 || r.top > box.bottom + 8)) state = 'is-hidden';
    }
    const pts = [[.2, .3], [.8, .3], [.5, .55], [.25, .85], [.75, .85]];
    for (const [fx, fy] of state ? [] : pts) {
      const hit = document.elementsFromPoint(box.left + box.width * fx, box.top + box.height * fy);
      for (const h of hit) {
        if (h === root || root.contains(h)) continue;
        if (controlOf(h)) { state = 'is-hidden'; break; }
        if (!state && [...h.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) state = 'is-faded';
        break;
      }
      if (state === 'is-hidden') break;
    }
    root.classList.toggle('is-hidden', state === 'is-hidden');
    root.classList.toggle('is-faded', state === 'is-faded');
  }

  window.SFCompanion = {
    setMode(m) { if (m === 'cat' || m === 'dog' || m === 'off') { species = m; render(); } },
    getMode() { return species; },
    setEnabled(on) { enabled = !!on; render(); },
    isEnabled() { return enabled; },
    setReactions,
    getReactions() { return level; },
    /* true while the cat reacts to the user (the Pet the cat button is shown only then) */
    isReactive() { return reactive(); },
    notify,
    pet,
    getPose() { return pose; },
    onPose(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    relayout: schedulePlace,
    /* test hooks (no user data: names and numbers only) */
    debugPose(name) { clearAll(); if (window.SFCatArt && window.SFCatArt.STATES.includes(name)) show(name); },
    debugAdvance(ms) { clockOffset += ms; tick(); },     // move the companion's clock forward and run its slow tick
    debugHour(h) { hourOverride = h == null ? null : h; tick(); },
    debugState() { return { pose, ctx, paused, mode: species, level, reactive: reactive(), asleepBy, late: lateNow, purring, overlay: overlay && overlay.id, intervals: tickId ? 1 : 0, log: log.slice(), idleMs: now() - lastInput, running: !!(run && run.running()), hero: document.body.classList.contains('has-hero') }; }
  };
  // Old entry points of the previous companion, kept so existing calls do nothing instead of failing.
  window.SFCats = { react() {}, say() {}, relayout: schedulePlace, setEnabled(on) { window.SFCompanion.setEnabled(on); }, mount() {} };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();
