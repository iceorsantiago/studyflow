/* Welcome / Home hero: a rainy night window with a skyline, a big laptop in the middle (the main thing in the picture: its
   screen lights the desk, code lines, a blinking cursor, more activity while a study session runs) and the black cat sitting
   beside it at a fixed spot. The cat comes from cat-art.js / cat-driver.js; without them the desk is shown empty.
   Public API (window.SFHero):
     mount(el, { animated = true, label, pose = 'look', compact = false, working = false })   render into el; returns el
     setPose(name)       'sit' | 'look' | 'happy' | 'groom' | 'sleep' | 'play' | 'eat' for every mounted hero (bridge motion, no walking)
     getPose()
     setWorking(bool)    a study session is running: the screen shows more activity
     setAnimated(bool)   Settings-level switch: false keeps a still image everywhere
     isAnimated()
     fx(name, arg)       short motions for the companion's reactions: perk, flick, stretch, tail, cue, override, gaze, reach, bubble
     count()             number of mounted heroes (used by the companion to step aside)
     unmount(el)
   Decorative: the container gets role="img" and one short aria-label; everything inside is aria-hidden; no live regions.
   Motion stops under prefers-reduced-motion, when the window is unfocused or the hero is off screen, and when animated is false. */
(function () {
  'use strict';
  const NS = 'sfhero';
  const mounted = new Map();   // el -> { cat, run }
  let animated = true, pose = 'look', working = false, seq = 0;

  const range = (n) => Array.from({ length: n }, (_, i) => i);
  function rain(offset) {
    return range(30).map((i) => {
      const x = 28 + ((i * 53 + offset) % 640);
      const y = -14 + ((i * 29 + offset * 3) % 140);
      return `<line x1="${x}" y1="${y}" x2="${x - 5}" y2="${y + 14}"/>`;
    }).join('');
  }
  const SKYLINE = [[24, 60, 40], [90, 40, 54], [136, 66, 34], [208, 36, 60], [250, 56, 46], [312, 42, 56], [360, 70, 40], [436, 38, 52], [480, 60, 44], [546, 44, 58], [596, 64, 38]]
    .map(([x, w, h]) => `<rect x="${x}" y="${160 - h}" width="${w}" height="${h}" class="hero-bldg"/>`).join('');
  const LIGHTS = [[34, 124, 1], [50, 138, 0], [100, 112, 0], [112, 126, 1], [146, 134, 0], [216, 108, 1], [228, 124, 0], [262, 124, 0], [322, 110, 1], [332, 128, 0], [372, 128, 0], [440, 118, 1], [452, 132, 0], [494, 124, 0], [560, 108, 1], [572, 130, 0], [612, 130, 1]]
    .map(([x, y, c]) => `<rect x="${x}" y="${y}" width="3" height="3" class="${c ? 'hero-lit-c' : 'hero-lit-w'}"/>`).join('');
  const LINES = [[0, 110, 'c'], [18, 170, 'a'], [18, 96, 't'], [36, 140, 'a'], [36, 78, 'c'], [18, 188, 'a'], [0, 68, 't'], [18, 124, 'c'], [36, 160, 'a'], [18, 88, 't']];
  const CODE = LINES.map(([ind, w, k], i) => `<rect x="${62 + ind}" y="${84 + i * 10.6}" width="${w}" height="4.4" rx="2.2" class="hero-code hero-code-${k} hero-code-n${i}"/>`).join('');

  /* One scene, 700 x 240, everything anchored to the bottom. Home shows the lower 204 units (the sky is trimmed, nothing
     else), the welcome step shows all 240. The laptop is 58 % of the width (x 30 to 436); the cat sits to its right
     (rig box 0 to 312 at scale .52 = x 482 to about 660, a margin of 40 units on the right even with the tail up in play) with margin on both sides, so it can never be cut off. */
  function scene(p, compact) {
    const art = window.SFCatArt;
    const cat = art ? `<ellipse cx="566" cy="224" rx="96" ry="8" class="hero-shadow"/><g transform="translate(482 66) scale(.52)"><g class="sf-cat" data-state="${p}"></g></g>` : '';
    return `<svg class="hero-svg" viewBox="0 ${compact ? 36 : 0} 700 ${compact ? 204 : 240}" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
<defs><linearGradient id="${NS}-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="hero-stop-a"/><stop offset="1" class="hero-stop-b"/></linearGradient>
<linearGradient id="${NS}-moon" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="hero-moon-a"/><stop offset="1" class="hero-moon-b"/></linearGradient>
<radialGradient id="${NS}-glow" cx=".5" cy=".5" r=".5"><stop offset="0" class="hero-glow-in"/><stop offset="1" class="hero-glow-out"/></radialGradient>
<radialGradient id="${NS}-scrglow" cx=".5" cy=".5" r=".5"><stop offset="0" class="hero-sg-in"/><stop offset="1" class="hero-sg-out"/></radialGradient>
<radialGradient id="${NS}-scr" cx=".5" cy=".4" r=".75"><stop offset="0" class="hero-scr-a"/><stop offset="1" class="hero-scr-b"/></radialGradient>
<clipPath id="${NS}-win"><rect x="24" y="12" width="652" height="148"/></clipPath>
<clipPath id="${NS}-scrc"><rect x="40" y="62" width="386" height="134" rx="3"/></clipPath></defs>
<rect width="700" height="240" fill="url(#${NS}-sky)"/>
<rect x="22" y="10" width="656" height="152" class="hero-pane"/>
<rect x="24" y="12" width="652" height="148" fill="url(#${NS}-moon)"/>
<g clip-path="url(#${NS}-win)">${SKYLINE}${LIGHTS}<g class="hero-rain hero-rain-a">${rain(0)}</g><g class="hero-rain hero-rain-b">${rain(23)}</g></g>
<line x1="350" y1="10" x2="350" y2="162" class="hero-frame"/>
<rect x="0" y="172" width="700" height="68" class="hero-desk"/><rect x="0" y="170" width="700" height="4" class="hero-sill"/>
<ellipse cx="233" cy="206" rx="330" ry="62" fill="url(#${NS}-scrglow)" class="hero-desk-glow"/>
<circle cx="690" cy="160" r="130" fill="url(#${NS}-glow)" class="hero-lamp-glow"/>
<g class="hero-laptop-g">
<rect x="30" y="52" width="406" height="154" rx="8" class="hero-laptop"/>
<rect x="40" y="62" width="386" height="134" rx="3" fill="url(#${NS}-scr)"/>
<g clip-path="url(#${NS}-scrc)">${CODE}<rect x="62" y="184" width="5" height="9" class="hero-cursor"/></g>
<rect x="40" y="62" width="386" height="12" class="hero-scr-bar"/><circle cx="50" cy="68" r="2.3" class="hero-dot-a"/><circle cx="59" cy="68" r="2.3" class="hero-dot-b"/><circle cx="68" cy="68" r="2.3" class="hero-dot-c"/>
<path d="M10 232 L456 232 L430 206 L36 206Z" class="hero-base"/><rect x="190" y="212" width="86" height="7" rx="3.5" class="hero-pad"/>
</g>
${cat}
</svg>`;
  }

  function apply(el) {
    const m = mounted.get(el); if (!m) return;
    el.classList.toggle('is-still', !animated);
    el.classList.toggle('is-working', working);
    if (m.run) m.run.setActive(animated);
  }
  function refresh() { mounted.forEach((_, el) => (el.isConnected ? apply(el) : drop(el))); }
  function drop(el) {
    const m = mounted.get(el); if (!m) return;
    if (m.run) m.run.destroy();
    if (m.cat) m.cat.destroy();
    mounted.delete(el); document.body.classList.toggle('has-hero', mounted.size > 0);
  }
  document.addEventListener('pointermove', (e) => { if (animated && window.SFCompanion?.getReactions?.() !== 'off') mounted.forEach((m) => { if (m.run) m.run.look(e.clientX, e.clientY); }); }, { passive: true });

  /* Reactions (companion.js): the same short motions on every mounted cat. Only while animated; the art is never touched. */
  function bubble(text, ms) {
    mounted.forEach((m, el) => {
      if (!m.cat || !el.isConnected) return;
      const b = document.createElement('span'); b.className = 'hero-bubble'; b.setAttribute('aria-hidden', 'true'); b.textContent = text; el.appendChild(b);
      setTimeout(() => b.remove(), ms);
    });
  }
  function fx(name, arg) {
    if (!animated) return;
    mounted.forEach((m, el) => {
      if (!m.cat) return;
      try {
        if (name === 'perk') m.cat.cue({ perk: 1, t: 1.1 });
        else if (name === 'flick') m.cat.poke();
        else if (name === 'stretch') m.cat.cue({ stretch: 1, yawn: 1, pitch: -10, t: 2 });
        else if (name === 'tail') m.cat.flick(arg || 4);
        else if (name === 'cue') m.cat.cue(arg);
        else if (name === 'override') m.cat.override(arg);
        else if (name === 'gaze' && m.run && arg) m.run.gaze(arg.x, arg.y);
        else if (name === 'reach' && m.run) m.run.setReach(arg);
        if (m.run) m.run.update();
      } catch { /* a reaction must never break the page */ }
      void el;
    });
    if (name === 'bubble') bubble(arg && arg.text || 'purr', arg && arg.ms || 3000);
  }
  // a click or tap on the picture of the cat itself (pointer only; the real control is the Pet the cat button)
  document.addEventListener('click', (e) => {
    if (!animated || !mounted.size) return;
    mounted.forEach((m, el) => {
      const g = el.querySelector('.sf-cat'); if (!g || !el.contains(e.target)) return;
      const r = g.getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) { try { window.SFCompanion?.notify?.('cat-click'); } catch { /* ignore */ } }
    });
  });

  window.SFHero = {
    fx,
    /* test hook: the first mounted cat's numbers (gaze, ears, eyes); no user data */
    debugCat() { for (const m of mounted.values()) { if (!m.cat) continue; const d = m.cat.debug(); return { gx: d.S.gx.x, gy: d.S.gy.x, earUp: d.S.earUp.x, eyeDown: d.S.eye.down, eyeOpen: d.S.eye.open, state: d.cur }; } return null; },
    mount(el, opts = {}) {
      if (!el) return null;
      if (mounted.has(el)) drop(el);
      if (typeof opts.animated === 'boolean') animated = opts.animated;
      if (typeof opts.working === 'boolean') working = opts.working;
      const art = window.SFCatArt;
      const want = opts.pose || (window.SFCompanion && window.SFCompanion.getPose && window.SFCompanion.getPose()) || pose;
      pose = art && art.STATES.includes(want) ? want : pose;
      el.classList.add('sf-hero'); el.classList.toggle('is-compact', !!opts.compact);
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', opts.label || 'A rainy night window with a laptop and a black cat beside it');
      el.innerHTML = scene(pose, !!opts.compact).replace(new RegExp(NS + '-', 'g'), NS + (++seq) + '-');
      const g = el.querySelector('.sf-cat');
      let cat = null, run = null;
      if (g && window.SFCatRig) {
        cat = art.attach(g, { rest: pose, seed: 7 + seq, reduced: window.SFCatDriver ? window.SFCatDriver.reduced() : false });
        cat.render();
        run = window.SFCatDriver ? window.SFCatDriver.run(cat, { el }) : null;
      }
      mounted.set(el, { cat, run });
      document.body.classList.add('has-hero');
      apply(el);
      return el;
    },
    setPose(name) {
      if (window.SFCatArt && !window.SFCatArt.STATES.includes(name)) return;
      pose = name; mounted.forEach((m) => { if (m.cat) { m.cat.setState(name, !animated); if (m.run) m.run.update(); } });
    },
    getPose() { return pose; },
    prune() { refresh(); },
    setWorking(on) { working = !!on; refresh(); },
    setAnimated(on) { animated = !!on; refresh(); },
    isAnimated() { return animated; },
    count() { return mounted.size; },
    unmount(el) { if (!el) return; drop(el); el.classList.remove('sf-hero', 'is-still', 'is-paused', 'is-working', 'is-compact'); el.removeAttribute('role'); el.removeAttribute('aria-label'); el.innerHTML = ''; }
  };
  // follow the companion's state machine (study = asleep, break = play / eat / groom, task done = happy ...)
  if (window.SFCompanion && window.SFCompanion.onPose) window.SFCompanion.onPose((p) => window.SFHero.setPose(p));
})();
