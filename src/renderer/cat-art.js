/* The black cat: original vector art, hand-built outlines (see ASSETS_LICENSE.md: a private character sheet was used only as a
   pose and proportion reference; no pixels and no auto-traced paths are included).
   One rig, five poses (sit, sleep, play, eat, groom; look and happy are sit with another face). The body outline is one
   closed curve with 20 landmarks per pose, morphed between poses; head, ears, eyes, arm (two-bone IK), tail (Verlet chain),
   hanging toy (pendulum) and bowl are separate parts. The cat never changes screen position: between poses it plays short
   bridge motions (stretch and yawn, ears perk, shake, lick lips) instead of walking.
   Needs cat-rig.js (physics). Shared by hero.js and companion.js; the loop, pausing and visibility live in cat-driver.js.
   API (window.SFCatArt):
     STATES                 ['sit','look','happy','groom','sleep','play','eat']
     group(state)           SVG markup (a <g class="sf-cat" data-state="..."> in a -10 -10 380 355 space) for any <svg>
     ensureStyle()          kept for old callers (no stylesheet is needed any more)
     attach(g, { rest, seed, reduced })  builds the rig inside g; returns the controller:
        setState(name) getState() step(dt) render() settle(seconds) lookAt(nx, ny | null) poke() pause() resume()
        setReduced(bool) destroy() isBusy() debug()
        cue(step) override(fields | null) flick(amount) are used by the companion's reactions (ear perk, stretch, slow blink, purr)
   Palette: fur #1A1427, shadow #0C0813, soft light #2B2142, rim #8A6BB8, iris #F5C242, inner ear and nose #A8707A. */
(function () {
  'use strict';
  var Rig = window.SFCatRig;
  var NS = 'http://www.w3.org/2000/svg';
  var F = '#1A1427', FD = '#0C0813', FH = '#2B2142', RIM = '#8A6BB8', IRIS = '#F5C242', PINK = '#A8707A', EYE_LINE = '#9C93BF';
  var GY = 300, XR = 290;                 // ground line and rear x of the rig space (the rump stays here in every pose)
  var STATES = ['sit', 'look', 'happy', 'groom', 'sleep', 'play', 'eat'];
  var POSES = ['sit', 'sleep', 'play', 'eat'];
  var TAIL_LEN = 170, NT = 14, L1 = 48, L2 = 50;
  var clamp = Rig.clamp, lerp = Rig.lerp, spring = Rig.spring;

  /* Outlines in reference coordinates (so they can be checked against it), converted to rig space below.
     Landmarks, front to back along the belly then back along the spine: 0 throat base, 1 chest top, 2 chest front,
     3 leg mid, 4 ankle, 5 paw toe, 6 paw bottom, 7 paw heel, 8 belly front, 9 belly mid, 10 flank, 11 hind toe,
     12 hind bottom, 13 heel, 14 rump low, 15 rump rear, 16 rump top, 17 back rear, 18 back mid, 19 withers. */
  /* One paw design for every grounded paw: a leg that tapers smoothly into a rounded paw (leg shape) or a low flat paw (foot
     shape), with three short dark toe ticks. Built in reference coordinates: x0 is the rear edge, dir +1 / -1 says which way the
     paw points, H is the floor, t the toe length. Same fur colour as the body, no outline except the dark seam. */
  function mapPts(x0, dir, pts) { return pts.map(function (q) { return [x0 + dir * q[0], q[1]]; }); }
  function ticks(x0, dir, us, H, o) { return us.map(function (u) { return Object.assign({ k: 'line', p: [[x0 + dir * u, H - 10], [x0 + dir * u, H + 1]] }, o); }); }
  function legParts(x0, dir, w, top, H, t, o) {
    o = o || {};
    var n = w * 0.16, pts = [[0, top + 16], [w * 0.5, top], [w, top + 16], [w - n * 0.5, H - 46], [w - n, H - 30], [w - n + t * 0.5, H - 15], [w - n + t, H - 7], [w - n + t, H - 1], [w - n + t * 0.55, H + 1], [w * 0.5, H + 1], [n * 0.5, H], [n * 0.5, H - 8], [n, H - 28]];
    if (o.hock) pts.push([-3, (top + H) / 2 + 8]);
    var meta = { far: o.far, top: o.top };
    return [Object.assign({ k: o.far ? 'blob' : 'leg', p: mapPts(x0, dir, pts) }, meta)].concat(ticks(x0, dir, [w - n - 3, w - n + t * 0.3, w - n + t * 0.65], H, meta));
  }
  function footParts(x0, dir, len, H, o) {
    o = o || {};
    var pts = [[0, H - 5], [len * 0.2, H - 13], [len * 0.55, H - 17], [len * 0.85, H - 12], [len, H - 5], [len, H], [len * 0.85, H + 2], [len * 0.3, H + 2], [0, H]];
    var meta = { far: o.far, top: o.top };
    return [Object.assign({ k: 'blob', p: mapPts(x0, dir, pts) }, meta)].concat(ticks(x0, dir, [len * 0.58, len * 0.76, len * 0.93], H, meta));
  }

  var SRC = {
    sit: { flip: 1, s: 0.8, xr: 1046, oy: 578,
      body: [[1190, 404], [1240, 428], [1248, 470], [1252, 520], [1252, 546], [1262, 568], [1250, 583], [1212, 583], [1192, 574], [1168, 577], [1140, 580], [1118, 581], [1094, 581], [1068, 578], [1050, 566], [1046, 530], [1052, 495], [1068, 455], [1100, 421], [1140, 402]],
      head: [1196, 326, 1.1, 5], neck: [[-27, 34], [29, 30]],
      tail: [[1058, 556], [1056, 577], [1072, 592], [1110, 596], [1160, 596], [1206, 594], [1240, 588]],
      tailUp: [[1060, 556], [1030, 530], [1016, 485], [1026, 440], [1020, 398], [1034, 366]],
      sh: [1206, 448], down: [1232, 568], hint: [1, 0],
      extras: [{ k: 'soft', o: 1, p: [[1062, 478], [1104, 468], [1140, 506], [1148, 548], [1128, 572], [1084, 574], [1052, 548]] },
        { k: 'edge', p: [[1068, 466], [1106, 484], [1138, 520], [1148, 556]] },
        { k: 'edge', p: [[1054, 536], [1060, 560], [1082, 571]] }]
        .concat(footParts(1100, 1, 54, 583), legParts(1190, 1, 24, 474, 585, 11), legParts(1226, 1, 26, 470, 585, 11)) },
    sleep: { flip: 0, s: 0.8, xr: 312, oy: 568,
      body: [[172, 494], [164, 520], [160, 540], [140, 552], [118, 558], [104, 563], [124, 568], [165, 569], [192, 569], [232, 571], [276, 569], [300, 562], [311, 546], [313, 528], [307, 506], [296, 478], [279, 450], [253, 430], [216, 420], [182, 438]],
      head: [66, 490, 1.15, -9], neck: [[30, 32], [34, -22]],
      tail: [[304, 530], [314, 548], [300, 562], [262, 568], [214, 568], [170, 562]],
      sh: [170, 520], down: [150, 566], hint: [1, 0],
      extras: [{ k: 'soft', p: [[212, 452], [258, 470], [286, 520], [272, 556], [230, 562], [204, 520]] }, { k: 'line', p: [[216, 452], [250, 474], [263, 512], [242, 548]] }]
        .concat(footParts(184, -1, 44, 570, { top: 1 }), footParts(154, -1, 44, 570, { top: 1 })) },
    play: { flip: 0, s: 0.7, xr: 990, oy: 565,
      body: [[858, 470], [854, 492], [830, 516], [806, 546], [796, 562], [784, 572], [797, 580], [822, 575], [862, 543], [888, 531], [918, 530], [940, 545], [952, 563], [990, 568], [992, 548], [990, 515], [986, 478], [968, 432], [925, 418], [884, 438]],
      head: [770, 424, 1.3, -4], neck: [[30, 32], [34, -22]],
      tail: [[970, 452], [978, 408], [962, 366], [932, 336], [918, 300], [924, 272], [938, 252]],
      sh: [858, 524], down: [800, 590], hint: [0, 1],
      extras: [{ k: 'soft', p: [[935, 440], [975, 470], [986, 520], [966, 550], [934, 540], [924, 490]] }, { k: 'line', p: [[950, 450], [940, 490], [948, 526]] }]
        .concat(legParts(966, -1, 28, 512, 575, 12, { far: 1, hock: 1 }), footParts(822, -1, 46, 584), legParts(994, -1, 27, 534, 574, 11, { hock: 1 })) },
    eat: { flip: 1, s: 0.77, xr: 372, oy: 580,
      body: [[549, 520], [546, 540], [541, 558], [532, 568], [522, 573], [543, 579], [516, 583], [490, 581], [468, 574], [440, 571], [416, 567], [404, 571], [394, 566], [380, 552], [372, 530], [372, 500], [386, 468], [420, 440], [472, 424], [528, 436]],
      head: [640, 506, 1.15, 14], neck: [[30, 32], [34, -22]],
      tail: [[386, 524], [376, 552], [384, 575], [414, 589], [460, 591], [506, 590]],
      sh: [528, 520], down: [534, 574], hint: [1, 0],
      extras: [{ k: 'soft', p: [[380, 470], [430, 452], [462, 500], [452, 556], [402, 562], [378, 520]] }, { k: 'line', p: [[402, 470], [440, 500], [450, 545], [430, 572]] }]
        .concat(footParts(492, 1, 36, 586), footParts(540, 1, 36, 586)),
      bowl: [604, 588, 120] }
  };

  /* reference -> rig space: left-facing, rump at XR, floor at GY */
  function xf(P, p) { var sg = P.flip ? -1 : 1; return [XR + sg * (p[0] - P.xr) * P.s, GY + (p[1] - P.oy) * P.s]; }
  var RIGP = {};
  POSES.forEach(function (k) {
    var P = SRC[k], R = {};
    R.body = P.body.map(function (p) { return xf(P, p); });
    R.tail = Rig.resample(P.tail.map(function (p) { return xf(P, p); }), NT);
    R.tailUp = P.tailUp ? Rig.resample(P.tailUp.map(function (p) { return xf(P, p); }), NT) : R.tail;
    var h = xf(P, P.head); R.head = [h[0], h[1], P.head[2] * P.s, P.flip ? -P.head[3] : P.head[3]];
    R.neck = P.neck; R.sh = xf(P, P.sh); R.down = xf(P, P.down);
    R.hint = [P.flip ? -P.hint[0] : P.hint[0], P.hint[1]];
    R.extras = P.extras.map(function (e) { return { k: e.k, far: e.far, p: e.p.map(function (q) { return xf(P, q); }) }; });
    if (P.bowl) { var b = xf(P, [P.bowl[0], P.bowl[1]]); R.bowl = [b[0], b[1], P.bowl[2] * P.s]; }
    RIGP[k] = R;
  });
  var RAISE = { play: xf(SRC.play, [736, 486]) };

  /* ---- geometry helpers ---- */
  function f1(v) { return (Math.round(v * 10) / 10).toString(); }
  function curve(p0, p1, p2, p3) { return 'C' + f1(p1[0] + (p2[0] - p0[0]) / 6) + ' ' + f1(p1[1] + (p2[1] - p0[1]) / 6) + ' ' + f1(p2[0] - (p3[0] - p1[0]) / 6) + ' ' + f1(p2[1] - (p3[1] - p1[1]) / 6) + ' ' + f1(p2[0]) + ' ' + f1(p2[1]); }
  function smoothClosed(pts) {
    var n = pts.length, d = 'M' + f1(pts[0][0]) + ' ' + f1(pts[0][1]);
    for (var i = 0; i < n; i++) d += curve(pts[(i - 1 + n) % n], pts[i], pts[(i + 1) % n], pts[(i + 2) % n]);
    return d + 'Z';
  }
  function smoothOpen(pts) {
    var n = pts.length, d = 'M' + f1(pts[0][0]) + ' ' + f1(pts[0][1]);
    for (var i = 0; i < n - 1; i++) d += curve(pts[Math.max(0, i - 1)], pts[i], pts[i + 1], pts[Math.min(n - 1, i + 2)]);
    return d;
  }
  /* tapered ribbon around a chain, rounded at the end */
  function ribbon(nodes, widths) {
    var n = nodes.length, Lf = [], Rt = [], i;
    for (i = 0; i < n; i++) {
      var a = nodes[Math.max(0, i - 1)], b = nodes[Math.min(n - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, w = widths[i] / 2;
      Lf.push([nodes[i][0] - dy / l * w, nodes[i][1] + dx / l * w]); Rt.push([nodes[i][0] + dy / l * w, nodes[i][1] - dx / l * w]);
    }
    var r = widths[n - 1] / 2;
    var back = Rt.slice().reverse();
    return smoothOpen(Lf) + 'A' + f1(r) + ' ' + f1(r) + ' 0 0 0 ' + f1(back[0][0]) + ' ' + f1(back[0][1]) + smoothOpen(back).replace(/^M[^C]*/, '') + 'Z';
  }
  /* the two long edges of a ribbon as one open path (no stroke across the shoulder end) */
  function ribbonEdge(nodes, widths) {
    var n = nodes.length, Lf = [], Rt = [], i;
    for (i = 0; i < n; i++) {
      var a = nodes[Math.max(0, i - 1)], b = nodes[Math.min(n - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, w = widths[i] / 2;
      Lf.push([nodes[i][0] - dy / l * w, nodes[i][1] + dx / l * w]); Rt.push([nodes[i][0] + dy / l * w, nodes[i][1] - dx / l * w]);
    }
    var r = widths[n - 1] / 2;
    var back = Rt.slice().reverse();
    return smoothOpen(Lf) + 'A' + f1(r) + ' ' + f1(r) + ' 0 0 0 ' + f1(back[0][0]) + ' ' + f1(back[0][1]) + smoothOpen(back).replace(/^M[^C]*/, '');
  }
  function el(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }

  /* ---- head, drawn once in head-local coordinates (face centre 0,0, facing left, about 100 wide) ---- */
  var FACE = 'M-53 -2C-55 -31 -32 -45 0 -45C32 -45 55 -31 53 -2C58 8 54 15 49 19L53 27C40 41 22 47 0 47C-22 47 -40 41 -53 27L-49 19C-54 15 -58 8 -53 -2Z';
  var EAR_L = 'M-52 -10C-55 -38 -50 -62 -45 -78C-30 -68 -16 -56 -7 -43Z', EAR_LI = 'M-45 -19C-46 -38 -44 -54 -42 -65C-33 -58 -25 -50 -19 -43Z';
  var EAR_R = 'M52 -10C55 -38 50 -62 45 -78C30 -68 16 -56 7 -43Z', EAR_RI = 'M45 -19C46 -38 44 -54 42 -65C33 -58 25 -50 19 -43Z';
  var EYES = [{ x: -21, y: -1, rx: 15, ry: 15.5 }, { x: 20, y: -1, rx: 14.5, ry: 15 }];

  function buildHead(parent, id) {
    var H = {}, rim = 'url(#' + id + 'r)';
    H.g = el('g', {}, parent);
    H.earL = el('g', {}, H.g); H.earR = el('g', {}, H.g);
    el('path', { d: EAR_L, fill: F }, H.earL); el('path', { d: EAR_LI, fill: PINK }, H.earL);
    el('path', { d: EAR_R, fill: F }, H.earR); el('path', { d: EAR_RI, fill: PINK }, H.earR);
    el('path', { d: EAR_L, fill: 'none', stroke: rim, 'stroke-width': 2, 'stroke-linejoin': 'round' }, H.earL);
    el('path', { d: EAR_R, fill: 'none', stroke: rim, 'stroke-width': 2, 'stroke-linejoin': 'round' }, H.earR);
    el('path', { d: FACE, fill: 'none', stroke: RIM, 'stroke-width': 8, opacity: 0.16, 'stroke-linejoin': 'round' }, H.g);
    el('path', { d: FACE, fill: F }, H.g);
    el('path', { d: FACE, fill: 'none', stroke: rim, 'stroke-width': 2, 'stroke-linejoin': 'round' }, H.g);
    el('path', { d: 'M-34 -30Q-30 -22 -31 -14M-22 -36Q-18 -27 -19 -19M-9 -39Q-5 -31 -6 -23', fill: 'none', stroke: FH, 'stroke-width': 3, 'stroke-linecap': 'round' }, H.g);
    H.eyes = EYES.map(function (E) {
      var g = el('g', {}, H.g), o = {};
      o.base = el('ellipse', { cx: E.x, cy: E.y, rx: E.rx + 1.6, ry: E.ry + 1.6, fill: FD }, g);
      o.open = el('g', {}, g);
      el('ellipse', { cx: E.x, cy: E.y, rx: E.rx, ry: E.ry, fill: IRIS }, o.open);
      o.look = el('g', {}, o.open);
      o.pupil = el('ellipse', { cx: E.x, cy: E.y + 0.5, rx: 7, ry: 9, fill: '#120C1D' }, o.look);
      el('circle', { cx: E.x - 4.5, cy: E.y - 6, r: 4, fill: '#FFFDF2' }, o.look);
      el('circle', { cx: E.x + 3.5, cy: E.y + 5, r: 1.4, fill: '#FFFDF2', opacity: 0.8 }, o.look);
      el('ellipse', { cx: E.x, cy: E.y, rx: E.rx, ry: E.ry, fill: 'none', stroke: '#C98A1E', 'stroke-width': 1.4 }, o.open);
      o.arcDown = el('path', { d: 'M' + (E.x - 12) + ' ' + (E.y - 2) + 'Q' + E.x + ' ' + (E.y + 9) + ' ' + (E.x + 12) + ' ' + (E.y - 2), fill: 'none', stroke: EYE_LINE, 'stroke-width': 2.8, 'stroke-linecap': 'round' }, g);
      o.arcUp = el('path', { d: 'M' + (E.x - 12) + ' ' + (E.y + 3) + 'Q' + E.x + ' ' + (E.y - 10) + ' ' + (E.x + 12) + ' ' + (E.y + 3), fill: 'none', stroke: EYE_LINE, 'stroke-width': 2.8, 'stroke-linecap': 'round' }, g);
      o.cx = E.x; o.cy = E.y;
      return o;
    });
    el('path', { d: 'M-10 15L4 15L-3 23Z', fill: PINK, stroke: PINK, 'stroke-width': 1.5, 'stroke-linejoin': 'round' }, H.g);
    H.mouthClosed = el('path', { d: 'M-3 23Q-3 30 -11 29M-3 23Q-3 30 5 29', fill: 'none', stroke: EYE_LINE, 'stroke-width': 1.8, 'stroke-linecap': 'round' }, H.g);
    H.mouthOpen = el('g', { opacity: 0 }, H.g);
    H.mouthShape = el('path', { d: 'M-14 26Q-3 44 10 26Q-2 30 -14 26Z', fill: '#5A1E3A' }, H.mouthOpen);
    el('ellipse', { cx: -3, cy: 36, rx: 5, ry: 3.6, fill: '#D9899B' }, H.mouthOpen);
    H.tongue = el('path', { d: 'M-9 27Q-9 44 -3 44Q3 44 3 27Z', fill: '#E08FA3', stroke: '#B8667B', 'stroke-width': 1, opacity: 0 }, H.g);
    el('path', { d: 'M-16 20L-62 11M-17 25L-64 25M-16 29L-60 38M14 20L60 11M15 25L62 25M14 29L58 38', stroke: '#EDE6FF', 'stroke-width': 1.1, 'stroke-linecap': 'round', opacity: 0.55 }, H.g);
    return H;
  }

  var uid = 0;
  function groupMarkup(state) { return '<g class="sf-cat" data-state="' + (STATES.indexOf(state) < 0 ? 'sit' : state) + '"></g>'; }

  /* ---- what each state looks like ---- */
  var DESC = {
    sit: { pose: 'sit', eyes: 'open', arm: 'down', tail: 'rest', gaze: 'idle', pitch: 0 },
    look: { pose: 'sit', eyes: 'open', arm: 'down', tail: 'rest', gaze: 'rain', pitch: -7 },
    happy: { pose: 'sit', eyes: 'happy', arm: 'down', tail: 'up', gaze: 'idle', pitch: -4, smile: 1 },
    groom: { pose: 'sit', eyes: 'closed', arm: 'lick', tail: 'rest', gaze: 'idle', pitch: 6 },
    sleep: { pose: 'sleep', eyes: 'closed', arm: 'down', tail: 'rest', gaze: 'idle', pitch: 0 },
    play: { pose: 'play', eyes: 'wide', arm: 'swat', tail: 'whip', gaze: 'toy', pitch: 0, mouth: 1 },
    eat: { pose: 'eat', eyes: 'happy', arm: 'down', tail: 'rest', gaze: 'idle', pitch: 0 }
  };
  /* short bridge motions played before the target (never a walk) */
  function bridge(from, to) {
    var fp = DESC[from].pose, tp = DESC[to].pose, out = [];
    if (from === to) return out;
    if (from === 'sleep') {
      out.push({ pose: 'sleep', eyes: 'closed', stretch: 1, yawn: 1, pitch: -14, t: 1.5 });
      out.push({ pose: 'sit', eyes: 'closed', arm: 'down', t: 0.35 });
      out.push({ pose: 'sit', eyes: 'open', arm: 'down', t: 0.5 });
      if (tp === 'play') out.push({ pose: 'sit', eyes: 'wide', perk: 1, arm: 'down', t: 0.5 });
    } else if (fp === 'sit' && tp === 'play') {
      out.push({ pose: 'sit', eyes: 'wide', perk: 1, arm: 'down', t: 0.6 });
    } else if (from === 'play') {
      out.push({ pose: 'play', eyes: 'open', shake: 1, arm: 'down', mouth: 0, tail: 'rest', t: 0.9 });
    } else if (from === 'eat') {
      out.push({ pose: 'eat', eyes: 'open', lips: 1, t: 1.0 });
      if (tp === 'play') out.push({ pose: 'sit', eyes: 'wide', perk: 1, t: 0.5 });
    }
    return out;
  }

  function create(g, opts) {
    opts = opts || {};
    var id = 'sfc' + (++uid) + '-';
    var rand = Rig.seeded(opts.seed || 11);
    var reduced = !!opts.reduced, paused = false, rim = 'url(#' + id + 'r)';
    g.innerHTML = '';
    var defs = el('defs', {}, g);
    var rg = el('linearGradient', { id: id + 'r', x1: 0, y1: 0, x2: 0.35, y2: 1 }, defs);
    el('stop', { offset: 0, 'stop-color': RIM, 'stop-opacity': 0.95 }, rg); el('stop', { offset: 0.5, 'stop-color': RIM, 'stop-opacity': 0.35 }, rg); el('stop', { offset: 1, 'stop-color': RIM, 'stop-opacity': 0 }, rg);

    var lgF = el('linearGradient', { id: id + 'lf', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    el('stop', { offset: 0, 'stop-color': F, 'stop-opacity': 0 }, lgF); el('stop', { offset: 0.55, 'stop-color': F, 'stop-opacity': 1 }, lgF);
    var lgS = el('linearGradient', { id: id + 'ls', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    el('stop', { offset: 0, 'stop-color': FD, 'stop-opacity': 0 }, lgS); el('stop', { offset: 0.45, 'stop-color': FD, 'stop-opacity': 1 }, lgS);
    var L = {};
    L.root = el('g', { 'class': 'sf-cat-rig' }, g);
    L.bowl = el('g', { opacity: 0 }, L.root);
    L.tailBack = el('path', { fill: F }, L.root);
    L.tailBackRim = el('path', { fill: 'none', stroke: rim, 'stroke-width': 2 }, L.root);
    L.farG = {};
    POSES.forEach(function (k) { L.farG[k] = el('g', { opacity: 0 }, L.root); });
    L.bodyG = el('g', {}, L.root);
    L.bodyGlow = el('path', { fill: 'none', stroke: rim, 'stroke-width': 8, opacity: 0.16, 'stroke-linejoin': 'round' }, L.bodyG);
    L.body = el('path', { fill: F }, L.bodyG);
    L.bodyRim = el('path', { fill: 'none', stroke: rim, 'stroke-width': 2.2, 'stroke-linejoin': 'round' }, L.bodyG);
    L.extraG = {}; L.extraTop = {}; L.topG = el('g', {});   // topG is attached above the tail below
    POSES.forEach(function (k) {
      var G0 = L.extraG[k] = el('g', { opacity: 0 }, L.bodyG), T0 = L.extraTop[k] = el('g', { opacity: 0 }, L.topG), G = G0;
      RIGP[k].extras.forEach(function (e) { if (e.far) { if (e.k === 'line') el('path', { d: smoothOpen(e.p), fill: 'none', stroke: FD, 'stroke-width': 1.8, 'stroke-linecap': 'round' }, L.farG[k]); else el('path', { d: smoothClosed(e.p), fill: '#0F0A18', stroke: FD, 'stroke-width': 1.4, 'stroke-linejoin': 'round' }, L.farG[k]); } });
      RIGP[k].extras.forEach(function (e) {
        if (e.far) return;
        G = e.top ? T0 : G0;
        if (e.k === 'soft') { el('path', { d: smoothClosed(e.p), fill: FH, opacity: 0.55 }, G); if (e.o) el('path', { d: smoothClosed(e.p), fill: 'none', stroke: FD, 'stroke-width': 1.6, opacity: 0.7, 'stroke-linejoin': 'round' }, G); }
        else if (e.k === 'edge') el('path', { d: smoothOpen(e.p), fill: 'none', stroke: FD, 'stroke-width': 2, 'stroke-linecap': 'round', opacity: 0.8 }, G);
        else if (e.k === 'leg') el('path', { d: smoothClosed(e.p), fill: 'url(#' + id + 'lf)', stroke: 'url(#' + id + 'ls)', 'stroke-width': 2.4, 'stroke-linejoin': 'round' }, G);
        else if (e.k === 'blob') el('path', { d: smoothClosed(e.p), fill: F, stroke: FD, 'stroke-width': 2.2, 'stroke-linejoin': 'round' }, G);
        else el('path', { d: smoothOpen(e.p), fill: 'none', stroke: FD, 'stroke-width': 2.6, 'stroke-linecap': 'round', opacity: 0.9 }, G);
      });
    });
    L.neck = el('path', { fill: F }, L.root);
    L.neckEdge = el('path', { fill: 'none', stroke: '#3B2E63', 'stroke-width': 2, 'stroke-linecap': 'round', opacity: 0.9 }, L.root);
    L.neckShade = el('ellipse', { cx: 0, cy: 0, rx: 40, ry: 12, fill: FD, opacity: 0.7 }, L.root);
    L.armBelow = el('g', {}, L.root);
    L.headG = el('g', {}, L.root);
    L.head = buildHead(L.headG, id);
    L.armAbove = el('g', { opacity: 0 }, L.root);
    function buildArm(parent) {
      var A = {};
      A.glow = el('path', { fill: 'none', stroke: RIM, 'stroke-width': 7, opacity: 0, 'stroke-linejoin': 'round' }, parent);
      A.shape = el('path', { fill: F }, parent);
      A.edge = el('path', { fill: 'none', stroke: FD, 'stroke-width': 1.6, 'stroke-linejoin': 'round', opacity: 0.8 }, parent);
      A.rim = el('path', { fill: 'none', stroke: rim, 'stroke-width': 1.8 }, parent);
      A.paw = el('g', {}, parent);
      el('ellipse', { cx: 0, cy: 0, rx: 13, ry: 14, fill: F }, A.paw);
      A.toes = el('path', { d: 'M-6 5L-6.5 12M0 6L0 13.5M6 5L6.5 12', fill: 'none', stroke: FD, 'stroke-width': 1.6, 'stroke-linecap': 'round' }, A.paw);
      A.pads = el('g', { opacity: 0 }, A.paw);
      el('ellipse', { cx: 0, cy: 3, rx: 6.5, ry: 5.2, fill: PINK }, A.pads);
      [[-8, -6], [0, -9], [8, -6]].forEach(function (b) { el('ellipse', { cx: b[0], cy: b[1], rx: 3, ry: 3.6, fill: PINK }, A.pads); });
      return A;
    }
    L.A = buildArm(el('g', {}, L.armBelow)); L.A2 = buildArm(L.armAbove);
    L.tailFront = el('path', { fill: F }, L.root);
    L.tailFrontRim = el('path', { fill: 'none', stroke: rim, 'stroke-width': 2 }, L.root);
    var tc = el('clipPath', { id: id + 'tc' }, defs); el('rect', { x: -60, y: 297, width: 520, height: 120 }, tc);
    L.root.appendChild(L.topG);
    L.toy = el('g', { opacity: 0 }, L.root);
    L.toyLine = el('line', { stroke: '#BDB3DA', 'stroke-width': 1.3, opacity: 0.7 }, L.toy);
    L.toyBall = el('g', {}, L.toy);
    el('circle', { r: 13, fill: '#D8CFC2' }, L.toyBall);
    el('path', { d: 'M-12 -3L-17 -5M-10 7L-16 10M11 -6L17 -9M12 6L17 8M0 -13L1 -19M-3 13L-4 18', stroke: '#D8CFC2', 'stroke-width': 2, 'stroke-linecap': 'round' }, L.toyBall);
    el('circle', { cx: -4, cy: -4, r: 4, fill: '#F2EBDD', opacity: 0.8 }, L.toyBall);
    (function () { // the bowl, visible only in the eating pose
      var b = RIGP.eat.bowl, w = b[2], x = b[0], y = b[1];
      el('ellipse', { cx: x, cy: y + 9, rx: w * 0.5, ry: 6, fill: FD, opacity: 0.45 }, L.bowl);
      el('path', { d: 'M' + f1(x - w * 0.5) + ' ' + (y - 6) + 'Q' + f1(x - w * 0.42) + ' ' + (y + 12) + ' ' + f1(x) + ' ' + (y + 13) + 'Q' + f1(x + w * 0.42) + ' ' + (y + 12) + ' ' + f1(x + w * 0.5) + ' ' + (y - 6) + 'Z', fill: '#8E97B8' }, L.bowl);
      el('ellipse', { cx: x, cy: y - 6, rx: w * 0.5, ry: 8, fill: '#B9C0DA' }, L.bowl);
      el('ellipse', { cx: x, cy: y - 5, rx: w * 0.4, ry: 5.6, fill: '#5E668A' }, L.bowl);
      el('path', { d: 'M' + f1(x - w * 0.34) + ' ' + (y - 6) + 'Q' + f1(x) + ' ' + (y - 17) + ' ' + f1(x + w * 0.34) + ' ' + (y - 6) + 'Q' + f1(x) + ' ' + (y - 1) + ' ' + f1(x - w * 0.34) + ' ' + (y - 6) + 'Z', fill: '#A5744A' }, L.bowl);
    })();

    /* ---------- simulation state ---------- */
    var S = {
      w: { sit: { x: 1, v: 0 }, sleep: { x: 0, v: 0 }, play: { x: 0, v: 0 }, eat: { x: 0, v: 0 } },
      hx: { x: 0, v: 0 }, hy: { x: 0, v: 0 }, hr: { x: 0, v: 0 }, sx: { x: 1, v: 0 }, sy: { x: 1, v: 0 }, shake: { x: 0, v: 0 },
      earL: { x: 0, v: 0 }, earR: { x: 0, v: 0 }, earUp: { x: 0, v: 0 }, arm: { x: 0, v: 0 }, px: { x: 0, v: 0 }, py: { x: 0, v: 0 },
      eye: { open: 1, wide: 0, down: 0, up: 0 }, mouth: { open: 0, yawn: 0 }, tongue: 0, gx: { x: 0, v: 0 }, gy: { x: 0, v: 0 },
      blink: 0, t: 0, breathT: 0, breath: 0, swatPh: 0, armMode: 'down', calm: 1, armInit: 0
    };
    var cur = 'sit', D = DESC.sit, queue = [], stepT = 0, stepOn = false, ovr = null;
    var tail = Rig.makeTail({ n: NT, length: TAIL_LEN, rest: RIGP.sit.tail, floorY: GY + 16 });
    var ball = Rig.makePendulum(92, 0.55);
    var sched = { blink: 2 + rand() * 3, ear: 2.5 + rand() * 3, flick: 3 + rand() * 5, gaze: 1 + rand() * 2, lick: 0, swat: 0, bob: 0, lips: 0 };
    var gazeT = [0, 0], pointer = null, pointerT = 0, hit = 0, lastSwat = -1;

    function blendPts(fn) {
      var tot = 0, out = null;
      POSES.forEach(function (k) { tot += Math.max(0, S.w[k].x); }); tot = tot || 1;
      POSES.forEach(function (k) {
        var w = Math.max(0, S.w[k].x) / tot, pts = fn(RIGP[k]);
        if (!out) out = pts.map(function (p) { return p.map(function () { return 0; }); });
        for (var i = 0; i < pts.length; i++) for (var j = 0; j < pts[i].length; j++) out[i][j] += pts[i][j] * w;
      });
      return out;
    }
    function blend1(fn) { return blendPts(function (R) { return [fn(R)]; })[0]; }

    function setState(name, instant) {
      if (STATES.indexOf(name) < 0) return;
      var from = cur; cur = name; g.setAttribute('data-state', name);
      queue = []; ovr = null;
      if (reduced || instant) { D = DESC[name]; stepOn = false; snap(); return; }
      bridge(from, name).forEach(function (st) { queue.push(st); });
      queue.push(null); stepOn = true; advance();
    }
    function advance() {
      var st = queue.shift();
      if (st === undefined || st === null) { D = DESC[cur]; stepOn = false; return; }
      D = Object.assign({}, DESC[cur], st); stepT = st.t || 0.5;
      if (st.perk) S.earUp.v += 90;
      if (st.shake) S.shake.v += 260;
      if (st.lips) sched.lips = 0;
    }
    function snap() {
      POSES.forEach(function (k) { S.w[k].x = k === D.pose ? 1 : 0; S.w[k].v = 0; });
      S.arm.x = D.arm === 'down' ? 0 : 1; S.arm.v = 0; S.armInit = 0; S.armMode = D.arm; S.swatPh = D.arm === 'swat' ? 0.45 : 0;
      var e = D.eyes; S.eye.open = e === 'open' ? 1 : 0; S.eye.wide = e === 'wide' ? 1 : 0; S.eye.down = e === 'closed' ? 1 : 0; S.eye.up = e === 'happy' ? 1 : 0;
      S.mouth.open = D.mouth ? 1 : 0; S.mouth.yawn = 0; S.sx.x = 1; S.sy.x = 1; S.shake.x = 0; S.shake.v = 0; S.breath = 0; S.tongue = 0; S.blink = 0;
      S.hr.x = D.pitch || 0; S.hr.v = 0; S.hx.x = 0; S.hy.x = 0; S.gx.x = 0; S.gy.x = 0;
      sched.swat = 0; lastSwat = -1; ball.x = D.pose === 'play' ? 0.1 : 0; ball.v = 0;
      var pts = tailRest(); tail.setRest(pts);
      for (var i = 0; i < tail.n; i++) { tail.nodes[i].x = tail.nodes[i].px = tail.target[i][0]; tail.nodes[i].y = tail.nodes[i].py = tail.target[i][1]; tail.rest[i][0] = tail.target[i][0]; tail.rest[i][1] = tail.target[i][1]; }
      setTailRoot(); tail.step(1 / 60);
    }
    function tailRest() { var up = D.tail === 'up'; return blendPts(function (R) { return up && R.tailUp ? R.tailUp : R.tail; }); }
    function bodyXf() { return { sx: S.sx.x, sy: S.sy.x * (1 + S.breath), rot: S.shake.x * 0.012 }; }
    function tf(p, o) {
      var px = XR - 25, py = GY, dx = (p[0] - px) * o.sx, dy = (p[1] - py) * o.sy, c = Math.cos(o.rot), s = Math.sin(o.rot);
      return [px + dx * c - dy * s, py + dx * s + dy * c];
    }
    function toWorld(Hd, p) { var a = Hd.r * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [Hd.x + (p[0] * c - p[1] * s) * Hd.s, Hd.y + (p[0] * s + p[1] * c) * Hd.s]; }
    function setTailRoot() { var p = tf(blend1(function (R) { return R.tail[0]; }), bodyXf()); tail.root = [p[0], p[1]]; }

    function step(dt) {
      dt = clamp(dt, 0, 0.25);
      if (dt === 0) return;
      S.t += dt; S.dt = dt;
      var moving = !reduced;
      if (stepOn && stepT > 0) { stepT -= dt; if (stepT <= 0) advance(); }
      var d = ovr ? Object.assign({}, D, ovr) : D;
      POSES.forEach(function (k) { spring(S.w[k], d.pose === k ? 1 : 0, 7, 1, dt); });
      spring(S.arm, d.arm === 'down' ? 0 : 1, 10, 0.75, dt);
      // breathing: inhale 1.5 s, exhale 2.5 s asleep (4 s cycle), a little quicker awake
      var period = d.pose === 'sleep' ? 4 : 3.4;
      S.breathT = (S.breathT + dt / period) % 1;
      var u = S.breathT, bw = u < 0.375 ? 0.5 - 0.5 * Math.cos(Math.PI * u / 0.375) : 0.5 + 0.5 * Math.cos(Math.PI * (u - 0.375) / 0.625);
      S.breath = (moving ? bw : 0) * (d.pose === 'sleep' ? 0.022 : d.pose === 'eat' ? 0.01 : 0.012);
      spring(S.sx, d.stretch ? 1.13 : 1, 6, 0.8, dt); spring(S.sy, d.stretch ? 0.93 : 1, 6, 0.8, dt);
      spring(S.shake, 0, 38, 0.12, dt);
      var ee = d.eyes, k = 1 - Math.exp(-11 * dt);
      S.eye.open = lerp(S.eye.open, ee === 'open' ? 1 : 0, k); S.eye.wide = lerp(S.eye.wide, ee === 'wide' ? 1 : 0, k);
      S.eye.down = lerp(S.eye.down, ee === 'closed' ? 1 : 0, k); S.eye.up = lerp(S.eye.up, ee === 'happy' ? 1 : 0, k);
      S.mouth.open = lerp(S.mouth.open, d.mouth ? 1 : 0, k); S.mouth.yawn = lerp(S.mouth.yawn, d.yawn ? 1 : 0, 1 - Math.exp(-5 * dt));
      if (moving) {
        sched.blink -= dt; if (sched.blink <= 0) { S.blink = 1; sched.blink = 2.5 + rand() * 4.5; }
        S.blink = Math.max(0, S.blink - dt * 9);
        sched.ear -= dt;
        if (sched.ear <= 0) { (d.pose === 'sleep' ? S.earL : (rand() < 0.5 ? S.earL : S.earR)).v += (rand() < 0.5 ? -1 : 1) * (170 + rand() * 90); sched.ear = d.pose === 'sleep' ? 2.6 + rand() : 3 + rand() * 6; }
      } else S.blink = 0;
      spring(S.earL, 0, 26, 0.32, dt); spring(S.earR, 0, 26, 0.32, dt);
      spring(S.earUp, d.perk ? 1 : 0, 14, 0.45, dt);
      var tx = 0, ty = 0, tr = d.pitch || 0, gx = 0, gy = 0;
      if (pointer && S.t < pointerT && d.pose !== 'sleep' && d.eyes !== 'closed') { gx = pointer[0]; gy = pointer[1]; tx += gx * 5; ty += gy * 3; tr += gx * -4; }
      else if (d.gaze === 'rain' && moving) {
        sched.gaze -= dt; if (sched.gaze <= 0) { gazeT = [0.2 + rand() * 0.6, -0.9 + rand() * 0.4]; sched.gaze = 1.6 + rand() * 2.2; }
        gx = gazeT[0]; gy = gazeT[1] + (sched.gaze < 1 ? (1 - sched.gaze) * 0.9 : 0); tx += -gx * 2;
      } else if (d.gaze === 'idle' && moving && d.eyes === 'open') {
        sched.gaze -= dt; if (sched.gaze <= 0) { gazeT = [(rand() - 0.5) * 0.8, (rand() - 0.5) * 0.4]; sched.gaze = 2 + rand() * 3; }
        gx = gazeT[0]; gy = gazeT[1];
      } else if (d.gaze === 'toy') { gx = -0.2 + Math.sin(ball.x) * 0.6; gy = 0.2; }
      var tongue = 0, bobDy = 0;
      if (d.pose === 'eat' && moving && !d.lips) { // head bobbing down to the bowl and up again
        sched.bob += dt; var ph = (sched.bob % 2.6) / 2.6, dip = ph < 0.62 ? 0.5 - 0.5 * Math.cos(Math.PI * 2 * ph / 0.62) : 0;
        bobDy = dip * 11; tr += dip * 7; tongue = dip > 0.55 ? clamp((dip - 0.55) / 0.3, 0, 1) : 0;
      }
      if (d.lips && moving) { sched.lips += dt; tongue = Math.max(0, Math.sin(sched.lips * 11)); tr += -3; }
      if (d.arm === 'lick' && moving) { sched.lick += dt; var lph = Math.sin(sched.lick * 4.2); tongue = Math.max(0, lph) * 0.9; tr += 3 * lph; ty += 1.5 * lph; }
      if (d.yawn) tr += -4;
      spring(S.hx, tx, 12, 0.55, dt); spring(S.hy, ty + bobDy, 14, 0.6, dt); spring(S.hr, tr, 12, 0.5, dt);
      spring(S.gx, gx, 18, 0.7, dt); spring(S.gy, gy, 18, 0.7, dt);
      S.tongue = lerp(S.tongue, tongue, 1 - Math.exp(-22 * dt));
      tail.setRest(tailRest());
      tail.whip = !moving ? 0 : d.tail === 'whip' ? 1 : cur === 'eat' ? 0.25 : d.tail === 'up' ? 0.35 : 0;
      tail.stiff = d.tail === 'whip' ? 55 : 80;
      if (moving) { sched.flick -= dt; if (sched.flick <= 0) { tail.flick(d.tail === 'whip' ? 5 : 3.2 + rand() * 1.5, rand() < 0.5 ? 1 : -1); sched.flick = (d.tail === 'whip' ? 1.3 : 4.5) + rand() * 5; } }
      setTailRoot(); tail.step(moving ? dt : 0.0001);
      var sw = 0;
      if (d.arm === 'swat' && moving) {
        sched.swat += dt; sw = (sched.swat % 2.1) / 2.1;
        var cyc = Math.floor(sched.swat / 2.1);
        if (sw > 0.38 && sw < 0.5 && lastSwat !== cyc) { lastSwat = cyc; ball.hit(-2.4 + (rand() - 0.5) * 0.8); hit = 1; tail.flick(5, 1); S.earL.v += 140; }
      } else if (d.arm !== 'swat') sched.swat = 0;
      ball.step(moving ? dt : 0.001);
      hit = Math.max(0, hit - dt * 3);
      S.swatPh = sw; S.armMode = d.arm; S.calm = moving ? 1 : 0;
    }

    function ballPivot() { return [RAISE.play[0] - 26, RAISE.play[1] - 118]; }
    function ballPos() { var p = ballPivot(), a = -(0.2 + Math.abs(Math.sin(ball.x)) * 0.6); return [p[0] + Math.sin(a) * 92, p[1] + Math.cos(a) * 92 - 4]; }   // the swing stays left of the head

    function render() {
      var o = bodyXf(), pts = blendPts(function (R) { return R.body; }), bd = smoothClosed(pts);
      L.body.setAttribute('d', bd); L.bodyGlow.setAttribute('d', bd); L.bodyRim.setAttribute('d', bd);
      var px = XR - 25, py = GY, a = o.sx * Math.cos(o.rot), b = o.sx * Math.sin(o.rot), c = -o.sy * Math.sin(o.rot), dd = o.sy * Math.cos(o.rot);
      L.bodyG.setAttribute('transform', 'matrix(' + [a, b, c, dd, px - a * px - c * py, py - b * px - dd * py].map(function (v) { return v.toFixed(4); }).join(' ') + ')');
      L.topG.setAttribute('transform', L.bodyG.getAttribute('transform'));
      POSES.forEach(function (k) { var ow = clamp(S.w[k].x, 0, 1).toFixed(3); L.extraG[k].setAttribute('opacity', ow); L.extraTop[k].setAttribute('opacity', ow); L.farG[k].setAttribute('opacity', ow); });
      L.farG.play.setAttribute('transform', L.bodyG.getAttribute('transform'));
      // head
      var hb = blend1(function (R) { return R.head; });
      var hp = tf([hb[0] + S.hx.x, hb[1] + S.hy.x], o);
      var Hd = { x: hp[0], y: hp[1], s: hb[2], r: hb[3] + S.hr.x + S.shake.x * 0.8 };
      L.headG.setAttribute('transform', 'translate(' + f1(Hd.x) + ' ' + f1(Hd.y) + ') rotate(' + Hd.r.toFixed(2) + ') scale(' + Hd.s.toFixed(3) + ')');
      var Hh = L.head;
      Hh.earL.setAttribute('transform', 'rotate(' + (S.earL.x - S.earUp.x * 7).toFixed(2) + ' -30 -42)');
      Hh.earR.setAttribute('transform', 'rotate(' + (S.earR.x + S.earUp.x * 7).toFixed(2) + ' 30 -42)');
      var blink = S.blink, openAmt = clamp((S.eye.open + S.eye.wide) * (1 - blink), 0, 1), wide = S.eye.wide, sc = 1 + wide * 0.1;
      Hh.eyes.forEach(function (E) {
        E.open.setAttribute('opacity', openAmt.toFixed(3)); E.base.setAttribute('opacity', openAmt.toFixed(3));
        E.open.setAttribute('transform', 'translate(' + E.cx + ' ' + E.cy + ') scale(' + sc.toFixed(3) + ' ' + (sc * clamp(1 - blink * 0.9, 0.08, 1)).toFixed(3) + ') translate(' + (-E.cx) + ' ' + (-E.cy) + ')');
        E.look.setAttribute('transform', 'translate(' + (S.gx.x * 3.6).toFixed(2) + ' ' + (S.gy.x * 3).toFixed(2) + ')');
        var tl = Math.min(1, Math.abs(Hd.r) / 12); E.pupil.setAttribute('rx', (7 + wide * 2.2 + tl * 0.8).toFixed(2)); E.pupil.setAttribute('ry', (9 - wide * 1.2 - tl * 0.6).toFixed(2));
        E.arcDown.setAttribute('opacity', clamp(S.eye.down + blink * (1 - S.eye.down) * 0.9, 0, 1).toFixed(3));
        E.arcUp.setAttribute('opacity', clamp(S.eye.up, 0, 1).toFixed(3));
      });
      var mo = clamp(S.mouth.open + S.mouth.yawn, 0, 1), ym = clamp(S.mouth.yawn, 0, 1);
      Hh.mouthClosed.setAttribute('opacity', (1 - mo).toFixed(3)); Hh.mouthOpen.setAttribute('opacity', mo.toFixed(3));
      Hh.mouthShape.setAttribute('transform', 'translate(-2 26) scale(' + (1 + ym * 0.45).toFixed(3) + ' ' + (1 + ym * 1.2).toFixed(3) + ') translate(2 -26)');
      Hh.tongue.setAttribute('opacity', clamp(S.tongue * 1.4, 0, 1).toFixed(3));
      Hh.tongue.setAttribute('transform', 'translate(-3 27) scale(' + (0.7 + S.tongue * 0.4).toFixed(3) + ' ' + (0.2 + S.tongue * 0.9).toFixed(3) + ') translate(3 -27)');
      // neck: from the body's throat base and withers to the back of the head, narrower than the head
      var nk = blendPts(function (R) { return [R.neck[0], R.neck[1]]; });
      var A0 = tf(pts[0], o), B0 = tf(pts[19], o), hA = toWorld(Hd, nk[0]), hB = toWorld(Hd, nk[1]);
      var mf = [(A0[0] + hA[0]) / 2, (A0[1] + hA[1]) / 2], mb = [(B0[0] + hB[0]) / 2, (B0[1] + hB[1]) / 2], cx = (mf[0] + mb[0]) / 2, cy = (mf[1] + mb[1]) / 2;
      var inset = function (p) { var dx = cx - p[0], dy = cy - p[1], l = Math.hypot(dx, dy) || 1; return [p[0] + dx / l * 3.5, p[1] + dy / l * 3.5]; };
      // the neck continues down into the body (hidden under the same fur) so it flows out of the shoulder line without a seam
      var into = function (base, top) { var dx = base[0] - top[0], dy = base[1] - top[1], l = Math.hypot(dx, dy) || 1; return [base[0] + dx / l * 16, base[1] + dy / l * 16]; };
      var sideB = [B0[0] + (B0[0] - tf(pts[18], o)[0]) * 0.0, B0[1]];
      L.neck.setAttribute('d', smoothClosed([into(A0, hA), A0, inset(mf), hA, hB, inset(mb), sideB, into(B0, hB)]));
      L.neckEdge.setAttribute('d', smoothOpen([A0, inset(mf), hA]) + smoothOpen([B0, inset(mb), hB]));
      var chin = toWorld(Hd, [0, 40]);
      L.neckShade.setAttribute('cx', chin[0].toFixed(1)); L.neckShade.setAttribute('cy', (chin[1] + 2).toFixed(1));
      L.neckShade.setAttribute('rx', (38 * Hd.s).toFixed(1)); L.neckShade.setAttribute('ry', (10 * Hd.s).toFixed(1));
      L.neckShade.setAttribute('transform', 'rotate(' + Hd.r.toFixed(1) + ' ' + chin[0].toFixed(1) + ' ' + chin[1].toFixed(1) + ')');
      // arm: two-bone IK with fixed bone lengths
      var shp = tf(blend1(function (R) { return R.sh; }), o), hint = blend1(function (R) { return R.hint; });
      var down = tf(blend1(function (R) { return R.down; }), o), tgt = down, mode = S.armMode, mouth = toWorld(Hd, [-12, 34]);
      if (mode === 'lick') {
        var lick = Math.sin(S.t * 4.2);
        tgt = [mouth[0] - 7 + (S.calm ? lick * 3 : 0), mouth[1] + 17 - (S.calm ? Math.max(0, lick) * 7 : 0)];
        hint = [RIGP.sit.hint[0], RIGP.sit.hint[1] + 0.2];
      } else if (mode === 'swat') {
        var ph = S.swatPh, rest = RAISE.play, bp2 = ballPos(), reach = ph > 0.3 && ph < 0.55 ? Math.sin((ph - 0.3) / 0.25 * Math.PI) : 0, wind = ph < 0.3 ? -Math.sin(ph / 0.3 * Math.PI) : 0;
        tgt = [rest[0] + (bp2[0] - 10 - rest[0]) * reach * 0.8 + wind * 6, rest[1] + (bp2[1] + 18 - rest[1]) * reach * 0.8 + wind * 10];
        hint = [0, 1];
      }
      var upW = clamp(S.arm.x, 0, 1), tg2 = [lerp(down[0], tgt[0], upW), lerp(down[1], tgt[1], upW)];
      if (!S.armInit) { S.px.x = tg2[0]; S.py.x = tg2[1]; S.px.v = S.py.v = 0; S.armInit = 1; }
      spring(S.px, tg2[0], 22, 0.65, S.dt || 1 / 30); spring(S.py, tg2[1], 22, 0.65, S.dt || 1 / 30); S.dt = 0;
      var ik = Rig.ik2(shp, [S.px.x, S.py.x], L1, L2, hint);
      var m1 = [(shp[0] + ik.elbow[0]) / 2, (shp[1] + ik.elbow[1]) / 2], m2 = [(ik.elbow[0] + ik.wrist[0]) / 2, (ik.elbow[1] + ik.wrist[1]) / 2];
      var an = [shp, m1, ik.elbow, m2, ik.wrist], aw = [34, 32, 30, 28, 26], ad = ribbon(an, aw), ae = ribbonEdge(an, aw);
      var ang = Math.atan2(ik.wrist[1] - ik.elbow[1], ik.wrist[0] - ik.elbow[0]) * 180 / Math.PI - 90;
      var pcx = ik.wrist[0] + (ik.wrist[0] - ik.elbow[0]) / L2 * 6, pcy = ik.wrist[1] + (ik.wrist[1] - ik.elbow[1]) / L2 * 6;
      [L.A, L.A2].forEach(function (A) {
        A.shape.setAttribute('d', ad); A.glow.setAttribute('d', ae); A.rim.setAttribute('d', ae); A.edge.setAttribute('d', ae);
        A.paw.setAttribute('transform', 'translate(' + f1(pcx) + ' ' + f1(pcy) + ') rotate(' + ang.toFixed(1) + ') scale(' + (1 + S.w.play.x * 0.15).toFixed(2) + ')');
        A.pads.setAttribute('opacity', (mode === 'swat' ? clamp(S.w.play.x, 0, 1) : 0).toFixed(2));
        A.toes.setAttribute('opacity', clamp(1 - S.w.play.x, 0, 1).toFixed(2));
      });
      var armVis = clamp(S.arm.x * S.w.sit.x + S.w.play.x, 0, 1), above = S.arm.x > 0.4 && S.w.sit.x > 0.5 ? 1 : 0;
      L.armBelow.setAttribute('opacity', (armVis * (1 - above)).toFixed(3)); L.armAbove.setAttribute('opacity', (armVis * above).toFixed(3));
      // tail
      var tp = tail.shaped(), tw = tp.map(function (_, i) { return lerp(27, 10, Math.pow(i / (tp.length - 1), 0.8)); }), td = ribbon(tp, tw), te = ribbonEdge(tp, tw), front = S.w.sleep.x > 0.5 || (S.w.sit.x > 0.5 && D.tail === 'rest'), frontSit = front && S.w.sit.x > 0.5;
      L.tailBack.setAttribute('d', front ? '' : td); L.tailBackRim.setAttribute('d', front ? '' : te);
      L.tailFront.setAttribute('d', front ? td : ''); L.tailFrontRim.setAttribute('d', frontSit ? te : '');
      // in the sitting poses the tail lies in front of the feet: only the part below the body's bottom edge is drawn on top
      if (frontSit) { L.tailFront.setAttribute('clip-path', 'url(#' + id + 'tc)'); L.tailFrontRim.setAttribute('clip-path', 'url(#' + id + 'tc)'); } else { L.tailFront.removeAttribute('clip-path'); L.tailFrontRim.removeAttribute('clip-path'); }
      // toy and bowl
      var bp = ballPos(), pv = ballPivot();
      L.toy.setAttribute('opacity', clamp(S.w.play.x, 0, 1).toFixed(3));
      L.toyLine.setAttribute('x1', f1(pv[0])); L.toyLine.setAttribute('y1', f1(pv[1])); L.toyLine.setAttribute('x2', f1(bp[0])); L.toyLine.setAttribute('y2', f1(bp[1]));
      L.toyBall.setAttribute('transform', 'translate(' + f1(bp[0]) + ' ' + f1(bp[1]) + ') scale(' + (1 + hit * 0.12).toFixed(3) + ')');
      L.bowl.setAttribute('opacity', clamp(S.w.eat.x, 0, 1).toFixed(3));
    }

    // Setting an attribute to the value it already has still makes the browser invalidate and repaint the picture.
    // Every element of the rig remembers what it was last given, so an unchanged attribute costs nothing.
    (function () {
      var setA = Element.prototype.setAttribute, rmA = Element.prototype.removeAttribute;
      g.querySelectorAll('*').forEach(function (e) {
        e.setAttribute = function (n, v) { v = String(v); var c = this._sfc || (this._sfc = {}); if (c[n] === v) return; c[n] = v; setA.call(this, n, v); };
        e.removeAttribute = function (n) { if (this._sfc) delete this._sfc[n]; rmA.call(this, n); };
      });
    })();

    function settle(seconds) { for (var i = 0; i < seconds * 30; i++) { step(1 / 30); render(); } }
    setState(opts.rest || 'sit', true);
    render();
    return {
      setState: function (n, inst) { setState(n, !!inst); if (reduced || inst) render(); },
      getState: function () { return cur; },
      step: function (dt) { if (!paused) step(dt); },
      render: render,
      settle: settle,
      isBusy: function () { return stepOn; },
      lookAt: function (nx, ny) { if (nx == null) { pointer = null; return; } pointer = [clamp(nx, -1, 1), clamp(ny, -1, 1)]; pointerT = S.t + 1.6; },
      /* short motions for reactions, built only from the existing step fields (perk, stretch, yawn, shake, lips, eyes...):
         cue({ perk: 1, t: 1 }) plays it on top of the current state, then the state's own look returns. No new art. */
      cue: function (st) { if (reduced || !st) return; queue = [null]; stepOn = true; D = Object.assign({}, DESC[cur], st); stepT = st.t || 0.6; if (st.perk) S.earUp.v += 90; if (st.shake) S.shake.v += 260; },
      /* hold a few fields of the current look (for example { eyes: 'closed' } for a slow blink or a purr); override(null) releases it */
      override: function (o) { ovr = reduced ? null : (o || null); },
      flick: function (a) { tail.flick(a || 3, 1); },
      poke: function () { S.earL.v += 260; S.earR.v -= 200; tail.flick(6, 1); },
      pause: function () { paused = true; },
      resume: function () { paused = false; },
      setReduced: function (v) { reduced = !!v; if (reduced) { setState(cur, true); render(); } },
      destroy: function () { paused = true; g.innerHTML = ''; },
      debug: function () { return { S: S, tail: tail, ball: ball, desc: D, queue: queue.length, cur: cur }; }
    };
  }

  window.SFCatArt = {
    STATES: STATES,
    group: groupMarkup,
    ensureStyle: function () {},
    attach: function (g, o) { return create(g, o); },
    _geometry: { SRC: SRC, RIGP: RIGP, xf: xf, GY: GY, XR: XR }
  };
})();
