/* Pure simulation helpers for the companion cat (no DOM): damped springs, a Verlet tail chain, two-bone IK, a toy pendulum,
   a seeded random generator and a polyline resampler. Used by cat-art.js and unit-tested in test/unit/cat-rig.test.cjs.
   Original code, MIT. UMD: window.SFCatRig in the app, module.exports in tests. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SFCatRig = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  var lerp = function (a, b, t) { return a + (b - a) * t; };

  /* Damped spring on {x, v}. omega = angular frequency (rad/s), zeta = damping ratio (<1 overshoots a little, which
     reads as alive; 1 is critically damped). Semi-implicit Euler with sub-steps so a large dt cannot blow it up. */
  function spring(s, target, omega, zeta, dt) {
    dt = clamp(dt, 0, 0.5);
    var h0 = Math.min(0.008, 0.25 / Math.max(omega, 1e-3));
    var steps = Math.max(1, Math.min(400, Math.ceil(dt / h0))), h = dt / steps;
    for (var i = 0; i < steps; i++) {
      s.v += (omega * omega * (target - s.x) - 2 * zeta * omega * s.v) * h;
      s.x += s.v * h;
    }
    return s.x;
  }

  function seeded(seed) { // mulberry32: same seed, same numbers
    var t = seed >>> 0;
    return function () {
      t += 0x6D2B79F5;
      var r = Math.imul(t ^ (t >>> 15), 1 | t);
      r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }

  function polyLength(poly) {
    var L = 0;
    for (var i = 1; i < poly.length; i++) L += Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]);
    return L;
  }
  /* n points along a polyline at the given arc-length positions (default: equal spacing over the whole length) */
  function resample(poly, n, total) {
    var len = [0], i;
    for (i = 1; i < poly.length; i++) len.push(len[i - 1] + Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]));
    var L = len[len.length - 1], out = [], j = 1;
    total = total || L;
    for (i = 0; i < n; i++) {
      var d = Math.min(total * i / (n - 1), L);
      while (j < poly.length - 1 && len[j] < d) j++;
      var t = (d - len[j - 1]) / ((len[j] - len[j - 1]) || 1);
      out.push([lerp(poly[j - 1][0], poly[j][0], t), lerp(poly[j - 1][1], poly[j][1], t)]);
    }
    return out;
  }

  /* Two-bone IK. Returns the elbow and wrist for a shoulder, a target, and fixed bone lengths. The bones keep their exact
     lengths; a target out of reach gives a straight, fully extended limb pointing at it. `hint` [x, y] picks the bend side. */
  function ik2(sh, target, l1, l2, hint) {
    var dx = target[0] - sh[0], dy = target[1] - sh[1], d = Math.hypot(dx, dy) || 1e-6;
    var dmax = l1 + l2 - 1e-4, dmin = Math.abs(l1 - l2) + 1e-4, dd = clamp(d, dmin, dmax);
    var ux = dx / d, uy = dy / d, a = (l1 * l1 - l2 * l2 + dd * dd) / (2 * dd), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
    var px = sh[0] + ux * a, py = sh[1] + uy * a, nx = -uy, ny = ux;
    var side = hint ? Math.sign(nx * hint[0] + ny * hint[1]) || 1 : 1;
    var elbow = [px + nx * h * side, py + ny * h * side];
    return { elbow: elbow, wrist: [sh[0] + ux * dd, sh[1] + uy * dd] };
  }

  /* Verlet tail. n nodes, fixed segment length, root pinned to the body. Each node is pulled toward the animated rest shape
     (stiffness falls toward the tip, so a flick travels down the tail and overshoots: lag and follow-through), then
     distance constraints restore every segment length and the floor clamps y. `whip` adds a travelling wave. */
  function makeTail(opts) {
    var n = opts.n || 14, L = opts.length, seg = L / (n - 1), floorY = opts.floorY;
    var init = resample(opts.rest, n, L), nodes = [], rest = [], i;
    for (i = 0; i < n; i++) {
      nodes.push({ x: init[i][0], y: init[i][1], px: init[i][0], py: init[i][1] });
      rest.push([init[i][0], init[i][1]]);
    }
    var tail = { nodes: nodes, n: n, seg: seg, length: L, floorY: floorY, damp: 0.93, gravity: 40, stiff: 90, whip: 0, maxBend: 0.5, maxTotal: 3.4, time: 0, root: [init[0][0], init[0][1]] };
    tail.setRest = function (poly) { // new target shape (eased in by step)
      var r = resample(poly, n, L); for (var k = 0; k < n; k++) tail.target[k] = r[k];
    };
    tail.target = rest.map(function (p) { return [p[0], p[1]]; });
    tail.rest = rest;
    tail.flick = function (amount, dir) { // impulse that grows toward the tip
      for (var k = 2; k < n; k++) { var f = amount * Math.pow(k / n, 1.5); nodes[k].px -= f * (dir || 1); nodes[k].py += f * 0.15; }
    };
    function constrain(passes) {
      for (var it = 0; it < passes; it++) {
        for (var k = 1; k < n; k++) {
          var a = nodes[k - 1], b = nodes[k], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1e-6, diff = (d - seg) / d;
          if (k === 1) { b.x -= dx * diff; b.y -= dy * diff; }
          else { a.x += dx * diff * 0.5; a.y += dy * diff * 0.5; b.x -= dx * diff * 0.5; b.y -= dy * diff * 0.5; }
        }
        nodes[0].x = tail.root[0]; nodes[0].y = tail.root[1];
        for (var f = 1; f < n; f++) if (nodes[f].y > floorY) nodes[f].y = floorY;
      }
    }
    tail.step = function (dt) {
      dt = clamp(dt, 0, 0.25);
      var h = 1 / 120, steps = Math.max(1, Math.ceil(dt / h)); h = dt / steps || h;
      for (var s = 0; s < steps; s++) {
        tail.time += h;
        var ease = 1 - Math.exp(-3.5 * h), k;
        for (k = 0; k < n; k++) { rest[k][0] = lerp(rest[k][0], tail.target[k][0], ease); rest[k][1] = lerp(rest[k][1], tail.target[k][1], ease); }
        nodes[0].x = tail.root[0]; nodes[0].y = tail.root[1]; nodes[0].px = nodes[0].x; nodes[0].py = nodes[0].y;
        for (k = 1; k < n; k++) {
          var nd = nodes[k], u = k / (n - 1), st = tail.stiff * (1 - 0.5 * u);
          var vx = (nd.x - nd.px) * tail.damp, vy = (nd.y - nd.py) * tail.damp;
          var wave = tail.whip ? tail.whip * Math.sin(tail.time * 6 - k * 0.32) * Math.pow(u, 1.2) * 8 : 0;
          var ax = st * (rest[k][0] + wave - nd.x), ay = st * (rest[k][1] - nd.y) + tail.gravity * 0.4;
          nd.px = nd.x; nd.py = nd.y;
          nd.x += vx + ax * h * h; nd.y += vy + ay * h * h;
        }
        constrain(14);
      }
      constrain(6);
    };
    /* the chain as drawn: the same root and segment lengths, but no joint turns more than maxBend radians (and the turns
       cannot add up to a hook), so the tip stays a smooth taper however hard the simulation is pushed */
    tail.shaped = function () {
      var out = [[nodes[0].x, nodes[0].y]], ang = null, tot = 0, lim = tail.maxBend, prev = null;
      for (var k = 1; k < n; k++) {
        var a = nodes[k - 1], b = nodes[k], th = Math.atan2(b.y - a.y, b.x - a.x);
        if (ang === null) ang = th;
        else {
          var d = th - prev; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
          d = clamp(d, -lim, lim);
          if (Math.abs(tot + d) > tail.maxTotal) d = Math.sign(tot + d) * tail.maxTotal - tot;
          tot += d; ang += d;
        }
        prev = th;
        var o = out[k - 1];
        if (o[1] + Math.sin(ang) * seg > floorY) { // on the floor: lie along it, keeping the length
          var dir = Math.cos(ang) >= 0 ? 1 : -1; ang = dir > 0 ? 0 : Math.PI; tot = 0;
          out.push([o[0] + dir * seg, floorY]);
        } else out.push([o[0] + Math.cos(ang) * seg, o[1] + Math.sin(ang) * seg]);
      }
      return out;
    };
    tail.points = function () { return nodes.map(function (q) { return [q.x, q.y]; }); };
    tail.settle = function (seconds) { for (var t = 0; t < seconds; t += 1 / 60) tail.step(1 / 60); };
    return tail;
  }

  /* Hanging toy: a damped pendulum. angle in radians from straight down. `hit(v)` adds angular velocity. */
  function makePendulum(len, damping) {
    var p = { x: 0.0, v: 0.0, len: len, damping: damping == null ? 0.35 : damping, g: 980 };
    p.step = function (dt) {
      dt = clamp(dt, 0, 0.25);
      var h0 = 1 / 240, steps = Math.max(1, Math.ceil(dt / h0)), h = dt / steps;
      for (var i = 0; i < steps; i++) { p.v += (-(p.g / p.len) * Math.sin(p.x) - p.damping * p.v) * h; p.x += p.v * h; }
      return p.x;
    };
    p.hit = function (v) { p.v += v; };
    return p;
  }

  return { clamp: clamp, lerp: lerp, spring: spring, seeded: seeded, resample: resample, polyLength: polyLength, ik2: ik2, makeTail: makeTail, makePendulum: makePendulum };
});
