/* Loop, pausing and pointer look-at for a cat controller (cat-art.js). Shared by hero.js and companion.js.
   One requestAnimationFrame loop per cat, a fixed-timestep accumulator (frame time clamped to 0.25 s, accumulator dropped on
   resume, at most 8 fixed steps per frame), drawn at about 24 fps (12 fps in calm poses). It stops (no frames at all) while the window is hidden or
   unfocused, while the element is off screen, when the owner says so, and under prefers-reduced-motion (still pose).
   API (window.SFCatDriver):
     run(controller, { el, fps = 30 })  -> { setActive(bool), update(), look(clientX, clientY), gaze(clientX, clientY), setReach(k), destroy(), running() }
     reduced()                          true while the system asks for reduced motion
     onReducedChange(fn)                subscribe (returns an unsubscribe function) */
(function () {
  'use strict';
  var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false, addEventListener: function () {} };
  var subs = [];
  if (mq.addEventListener) mq.addEventListener('change', function () { subs.slice().forEach(function (f) { f(mq.matches); }); });
  var STEP = 1 / 60, CALM = ['sit', 'look', 'sleep', 'happy'];

  function run(cat, opts) {
    opts = opts || {};
    var el = opts.el, frameMs = 1000 / (opts.fps || 24);
    var raf = 0, last = 0, acc = 0, since = 0, active = true, visible = true, io = null, dead = false, lastLook = 0, reach = 1;
    function wanted() { return active && visible && !dead && !mq.matches && !document.hidden && document.hasFocus(); }
    function frame(now) {
      raf = 0;
      if (!wanted()) return;
      var dt = Math.min(0.25, (now - last) / 1000); last = now; acc += dt; since += dt * 1000;
      var n = 0;
      while (acc >= STEP && n < 8) { cat.step(STEP); acc -= STEP; n++; }
      if (n === 8) acc = 0;
      // calm poses (sit, look, sleep, happy) only breathe and flick the tail: 12 fps is enough; transitions, reactions, play, eat and groom use the full rate
      var calm = !cat.isBusy() && CALM.indexOf(cat.getState()) >= 0, fm = calm ? Math.max(frameMs, 1000 / 12) : frameMs;
      if (since >= fm - 1) { since = 0; cat.render(); }
      raf = requestAnimationFrame(frame);
    }
    function update() {
      cat.setReduced(mq.matches);
      if (wanted()) {
        if (!raf) { last = performance.now(); acc = 0; since = frameMs; raf = requestAnimationFrame(frame); }
      } else if (raf) { cancelAnimationFrame(raf); raf = 0; }
    }
    window.addEventListener('blur', update); window.addEventListener('focus', update); document.addEventListener('visibilitychange', update);
    subs.push(update);
    if (el && window.IntersectionObserver) {
      io = new IntersectionObserver(function (es) { visible = es[es.length - 1].isIntersecting; update(); });
      io.observe(el);
    }
    update();
    return {
      setActive: function (on) { active = !!on; update(); },
      update: update,
      running: function () { return !!raf; },
      /* pointer look-at: only when the pointer is near the cat, at most every 90 ms */
      look: function (cx, cy) {
        var t = performance.now(); if (t - lastLook < 90 || !el || !raf) return; lastLook = t;
        var r = el.getBoundingClientRect(), mx = r.left + r.width / 2, my = r.top + r.height * 0.35, dx = cx - mx, dy = cy - my, near = Math.max(r.width, r.height) * 1.1 * reach;
        if (Math.hypot(dx, dy) < near) cat.lookAt(dx / near * 1.6, dy / near * 1.6); else cat.lookAt(null);
      },
      /* look toward a screen point whatever the distance (used when the user types: only the direction of the text box, never its content) */
      gaze: function (cx, cy) {
        if (!el || !raf) return;
        var r = el.getBoundingClientRect(), dx = cx - (r.left + r.width / 2), dy = cy - (r.top + r.height * 0.35), n = Math.hypot(dx, dy) || 1;
        cat.lookAt(dx / n * 1.2, dy / n * 0.8);
      },
      /* nearness of the pointer that makes the cat look at it (scale 1 = the default) */
      setReach: function (k) { reach = k || 1; },
      destroy: function () {
        dead = true; if (raf) cancelAnimationFrame(raf); raf = 0; if (io) io.disconnect();
        window.removeEventListener('blur', update); window.removeEventListener('focus', update); document.removeEventListener('visibilitychange', update);
        var i = subs.indexOf(update); if (i >= 0) subs.splice(i, 1);
      }
    };
  }

  window.SFCatDriver = { run: run, reduced: function () { return mq.matches; }, onReducedChange: function (f) { subs.push(f); return function () { var i = subs.indexOf(f); if (i >= 0) subs.splice(i, 1); }; } };
})();
