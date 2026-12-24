/* Underkarst cave generator.
   Everything geological lives in this one function so the page and its worker
   threads run exactly the same code (the workers are started from its source).

   The order of events copies how a real limestone cave forms:
   1. Beds of limestone are laid down, tilted (dip) and cracked by two joint sets.
   2. Water dissolves tubes at the water table, along beds and joints. (phreatic)
   3. The valley cuts down, the water table drops, and the stream trenches the
      floor of the old tube into a canyon: the "keyhole" passage. (vadose)
   4. The stream finds a lower route through shafts, leaving the upper level dry.
   5. Repeat for each level. The lowest is still flooded today.
   6. Drained rooms lose the water that held them up and their ceilings fall in
      slabs. Old dry levels have had the longest to grow stalactites.
   Distances are metres, y is up. The field is negative in air, positive in rock. */
function CaveCore(seedStr, wantPattern, size, again) {
  'use strict'; const BIG = size === 2, GX = BIG ? 1.76 : 1;                 // size 1 is the older, shorter layout, kept so saved maps stay true
  const { sin, cos, abs, min, max, floor, sqrt, hypot, PI, exp, atan2 } = Math, TAU = PI * 2;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v, lerp = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, v) => { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); };
  function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(a) { return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const seed = hash(seedStr) + (again || 0) * 7919 >>> 0, R = rng(seed), rr = (a, b) => a + (b - a) * R(), deg = PI / 180;

  // ---------- value noise, -1..1
  const perm = new Uint8Array(512), val = new Float32Array(256);
  { const p = []; for (let i = 0; i < 256; i++) { p[i] = i; val[i] = R() * 2 - 1; } for (let i = 255; i > 0; i--) { const j = floor(R() * (i + 1)), t = p[i]; p[i] = p[j]; p[j] = t; } for (let i = 0; i < 512; i++) perm[i] = p[i & 255]; }
  function noise(x, y, z) {
    const X = floor(x), Y = floor(y), Z = floor(z); x -= X; y -= Y; z -= Z;
    const u = x * x * (3 - 2 * x), v = y * y * (3 - 2 * y), w = z * z * (3 - 2 * z), xi = X & 255, yi = Y & 255, zi = Z & 255;
    const A = perm[xi] + yi, B = perm[xi + 1] + yi, AA = perm[A & 255] + zi, AB = perm[(A + 1) & 255] + zi, BA = perm[B & 255] + zi, BB = perm[(B + 1) & 255] + zi;
    const a0 = val[perm[AA]], b0 = val[perm[BA]], c0 = val[perm[AB]], d0 = val[perm[BB]], a1 = val[perm[AA + 1]], b1 = val[perm[BA + 1]], c1 = val[perm[AB + 1]], d1 = val[perm[BB + 1]];
    const e = a0 + (b0 - a0) * u, f = c0 + (d0 - c0) * u, g = a1 + (b1 - a1) * u, h = c1 + (d1 - c1) * u;
    const p = e + (f - e) * v, q = g + (h - g) * v; return p + (q - p) * w;
  }

  // ---------- geology
  const dipAz = R() * TAU, dip = rr(1.5, 8) * deg, tdx = Math.tan(dip) * cos(dipAz), tdz = Math.tan(dip) * sin(dipAz);
  const J1 = R() * PI, J2 = J1 + rr(62, 95) * deg;
  const flow = dipAz + (R() < .5 ? -1 : 1) * rr(35, 80) * deg;
  const strat = (x, y, z) => y + tdx * x + tdz * z;            // height within the stack of beds
  const BN = 1024, BS = .1, bedTab = new Float32Array(BN), bedTopTab = new Float32Array(BN);
  { let i = 0; const raw = new Float32Array(BN); while (i < BN) { const th = min(BN - i, floor(rr(4, 19))), h = R() * 2 - 1; for (let j = 0; j < th; j++) { raw[i + j] = h; bedTopTab[i + j] = i * BS; } i += th; } for (let i = 0; i < BN; i++) bedTab[i] = (raw[(i + BN - 1) % BN] + raw[i] * 2 + raw[(i + 1) % BN]) / 4; }
  function bedHard(s) { s = s / BS; let i = floor(s); const t = s - i; i = ((i % BN) + BN) % BN; return bedTab[i] * (1 - t) + bedTab[(i + 1) % BN] * t; }
  function bedTop(s) { const W = BN * BS, k = floor(s / W); return k * W + bedTopTab[clamp(floor((s - k * W) / BS), 0, BN - 1)]; }

  const L = [-rr(19, 23)]; L[1] = L[0] - rr(19, 25); L[2] = L[1] - rr(20, 27);
  const WT = L[2] + .45;                                       // today's water table
  const patterns = ['branchwork', 'network', 'anastomotic', 'spongework'];
  const pr = R(), pattern = patterns.includes(wantPattern) ? wantPattern : pr < .55 ? 'branchwork' : pr < .75 ? 'network' : pr < .86 ? 'anastomotic' : 'spongework';

  // ---------- passage network
  const P = [], rooms = [], shafts = [], boulders = [];
  function pickJoint(h) { const c = [J1, J1 + PI, J2, J2 + PI], w = c.map(a => exp(2.8 * cos(a - h))); let r = R() * (w[0] + w[1] + w[2] + w[3]); for (let i = 0; i < 4; i++) { r -= w[i]; if (r <= 0) return c[i]; } return c[0]; }
  function walk(x, z, f, head, len, o) {
    const pts = [], step = o.step || 4, n = max(2, Math.round(len / step)), ph = R() * TAU, wl = o.wl || rr(30, 48); let dir = head, hold = 0;
    for (let i = 0; i <= n; i++) {
      const t = i / n, w = lerp(o.w0, o.w1, t), h = lerp(o.h0, o.h1, t), vary = 1 + (o.h1 < .9 ? .1 : .22) * noise(x * .09, 7.3, z * .09);
      pts.push({ x, z, f, rx: w * vary, ry: h * (2 - vary), cd: o.cd ? o.cd(t) : 0, cw: o.cw || .7, fl: o.fill || .55 });
      if (o.ctrl === 'joint') { if (hold <= 0) { dir = pickJoint(head); hold = 1 + floor(R() * 4); } hold--; }
      else dir = head + (o.sin == null ? .75 : o.sin) * sin(i * step / wl * TAU + ph);
      x += cos(dir) * step; z += sin(dir) * step;
      f = o.fy ? o.fy((i + 1) / n, x, z) : f + (o.slope || 0) * step;
    }
    for (const p of pts) p.f -= p.cd;
    return pts;
  }
  function add(name, lvl, pts, o) { const p = Object.assign({ id: P.length, name, lvl, pts, decor: 0, scal: 0, sed: 0, wet: .1, led: .5, stream: false }, o); P.push(p); return p; }
  function shaft(x, z, top, bot, r, lvl, o) { const s = Object.assign({ x, z, top, bot, r, lvl, ph: R() * TAU, nf: 5 + floor(R() * 5) }, o); shafts.push(s); return s; }
  function room(x, z, f, a, b, h, o) { const q = Object.assign({ id: rooms.length, x, z, f, a, b, h, rot: J1, bd: false, decor: .3, lvl: 0, name: 'Chamber', wet: .15 }, o); q.c = cos(q.rot); q.s = sin(q.rot); rooms.push(q); return q; }
  const end = p => p.pts[p.pts.length - 1];

  // entrance: a sinkhole, then a slope of fallen blocks
  const DOL = -7, entHead = BIG ? flow + (R() < .5 ? -1 : 1) * rr(65, 115) * deg : R() * TAU, // new caves: come in across the gallery, never doubling back over it
    entDrop = DOL - L[0];
  const ent = add('Entrance slope', 0, walk(0, 0, DOL, entHead, entDrop / .34, { w0: 3.3, w1: 1.9, h0: 2.5, h1: 1.5, sin: .35, slope: -.34, fill: .7 }), { led: .9, sed: .55, ent: true });
  { const e = end(ent); e.f = L[0]; }

  const cuts = [rr(1.4, 3.2), rr(1.2, 1.7), 0];
  function trunk(k, x, z, dn, up, o) {
    const ctrl = R() < .5 ? 'joint' : 'bed', amp = k ? 0 : rr(.6, 1.5), ph = R() * TAU, wide = ctrl === 'bed';
    const stair = d => { const s = 24, a = abs(d) / s, n = floor(a); return Math.sign(d) * .72 * (n + sstep(.8, 1, a - n)); };
    const lv = (d) => L[k] - (k === 1 ? stair(d) : 0) + amp * (sin(d / 30 * TAU / 2 + ph) - sin(ph));
    const base = lerp(1.35, 1.0, k / 2) * rr(1, 1.2), W = wide ? 1.55 : .95, H = wide ? .95 : 1.45, cut = cuts[k];
    const age = [.95, .55, .06][k], nm = ['Upper gallery', 'Middle gallery', 'River passage'][k];
    const d = add(nm, k, walk(x, z, L[k], flow, dn, { ctrl, w0: base * W, w1: base * W * 1.5, h0: base * H, h1: base * H * 1.35, fy: t => lv(t * dn), cd: t => cut * (k === 1 ? 1 : sstep(.03, .27, t)) * sstep(.62, .44, t), cw: k === 1 ? rr(1.05, 1.4) : rr(.6, .85), fill: k === 2 ? .8 : .5 }), { decor: age, sed: k === 2 ? .3 : .9, scal: [.35, .6, 1][k], wet: [.12, .25, .7][k], led: .45, main: true });
    const u = add(nm + ', upstream', k, walk(x, z, L[k], flow + PI, up, { ctrl, w0: base * W, w1: base * W * .62, h0: base * H, h1: base * H * .7, fy: t => lv(-t * up) + (k === 1 ? 0 : t * up * .03), cd: t => (k === 1 ? cut : cut * .5 * sstep(.28, .45, t)) * sstep(1, .8, t), cw: k === 1 ? 1.05 : .62, fill: k === 2 ? .8 : .5 }), { decor: age * .8, sed: .7, scal: [.35, .7, 1][k], wet: [.12, .4, .7][k], led: .5, main: true, stream: k === 1, wd: .42, wr: 2, spd: .95, up: true });
    return [d, u];
  }
  function link(from, fi, k) {
    const p0 = from.pts[fi]; let x = p0.x, z = p0.z, f = p0.f; const target = L[k + 1] - cuts[k + 1]; let head = dipAz + rr(-.5, .5), guard = 0;
    while (f - target > 3 && guard++ < 6) {
      const len = rr(10, 20), sl = -rr(.08, .16), cd = rr(3, 5.2), cw = rr(.58, .8), pts = walk(x, z, f, head, len, { step: 2.6, w0: cw * 1.25, w1: cw * 1.25, h0: .75, h1: .75, slope: sl, sin: .7, wl: 19 });
      pts.forEach((p, i) => { p.cd = lerp(guard === 1 ? 2.2 : 3, cd, min(1, i / 2)); p.cw = cw; });
      add(k ? 'Stream canyon' : 'Dry canyon', k + .5, pts, { decor: k ? .08 : .3, led: 1, wet: k ? .75 : .35, scal: .6, stream: k === 1, wd: .36, wr: 1.6, spd: 1.35 });
      const e = pts[pts.length - 1]; x = e.x; z = e.z; f = e.f; let rem = f - target, dep = min(rem, rr(8, 15)); if (rem - dep < 5) dep = rem;
      shaft(x, z, f + cd + rr(1, 3), f - dep, rr(1.7, 2.9), k + .5, { lip: f, fall: k === 1 }); f -= dep; head += rr(-.7, .7);
    }
    return { x, z, f };
  }
  function tribs(tr, n, k) {
    const out = [];
    for (let i = 0; i < n; i++) {
      let j = clamp(2 + floor((i + .2 + R() * .6) / n * (tr.pts.length - 3)), 1, tr.pts.length - 2); while (j > 1 && (tr.pts[j].sump || tr.pts[j + 1].sump || tr.pts[j - 1].sump)) j--; const q = tr.pts[j], side = i % 2 ? 1 : -1, ctrl = R() < .55 ? 'joint' : 'bed';
      const len = rr(26, 90), big = rr(.72, 1.15), small = rr(.76, .92), wide = R() < .5 ? 1.5 : .95;
      const t = add('Side passage', k, walk(q.x, q.z, k === 2 ? WT - .1 : q.f, flow + PI + side * rr(35, 75) * deg, len, { ctrl, w0: big * wide, w1: small * wide, h0: big, h1: small * 1.05, slope: rr(.02, .1), fill: .62 }), { decor: [.85, .5, .08][k] * rr(.6, 1.1), sed: rr(.4, 1), scal: rr(.2, .8), wet: [.15, .3, .6][k], led: .5 });
      out.push(t); const e = end(t), w = R();
      if (w < .34) { const s = rr(3, 5.5); room(e.x, e.z, e.f, s * 1.3, s, s * .8, { decor: 1, lvl: k, name: 'Grotto', grotto: true, wet: .4 }); }
      else if (w < .55) shaft(e.x, e.z, e.f + rr(8, 15), e.f, rr(1.4, 2.3), k, { dome: true });
      else if (len > 45) { const c = add('Crawlway', k, walk(e.x, e.z, e.f, flow + PI + side * rr(-20, 90) * deg, rr(16, 40), { ctrl: 'bed', w0: 1, w1: .88, h0: .66, h1: .6, slope: rr(0, .06), fill: .6, step: 3 }), { decor: .3 * (2 - k) / 2, sed: 1, wet: .3, scal: .3, led: .3 }); const g = end(c); const s = rr(2.4, 4.2); room(g.x, g.z, g.f, s * 1.4, s, s * .8, { decor: k < 2 ? 1 : .2, lvl: k, name: 'Grotto', grotto: true, wet: .4 }); }
    }
    return out;
  }
  function maze(tr, k, size) {
    const q = tr.pts[floor(tr.pts.length * rr(.72, .95))], kind = pattern === 'branchwork' ? (R() < .5 ? 'network' : 'anastomotic') : pattern;
    if (kind === 'spongework') {
      const bl = [{ x: q.x, z: q.z, f: q.f, s: 2 }];
      for (let i = 0; i < size * 5; i++) {
        const b = bl[floor(R() * bl.length)], s = rr(1.7, 4.4), a = R() * TAU, d = (b.s + s) * rr(.75, 1.15), n = { x: b.x + cos(a) * d, z: b.z + sin(a) * d, f: b.f + rr(-1.1, 1.1), s }; bl.push(n);
        room(n.x, n.z, n.f, s * rr(.9, 1.3), s, s * rr(.7, 1), { decor: .35, lvl: k, name: 'Spongework', rot: R() * PI, wet: .2 });
        add('Spongework', k, [b, n].map(v => ({ x: v.x, z: v.z, f: v.f, rx: rr(.8, 1.2), ry: rr(.9, 1.2), cd: 0, cw: .5, fl: .7 })), { decor: .3, sed: .5, led: .2, scal: .1, maze: true });
      }
      return kind;
    }
    const net = kind === 'network', a = net ? rr(11, 15) : rr(12, 16), n = size, cx = [cos(J1), sin(J1)], cz = [cos(J2), sin(J2)], N = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const u = (i - (n >> 1)) * a, v = j * a, jt = (i === n >> 1 && !j) ? 0 : net ? .6 : 3; N.push({ x: q.x + cx[0] * u + cz[0] * v + rr(-jt, jt), z: q.z + cx[1] * u + cz[1] * v + rr(-jt, jt), f: q.f + rr(-.5, .5) * (jt ? 1 : 0) }); }
    const edge = (p, r) => {
      const w = net ? rr(.68, 1) : rr(1.1, 1.9), h = net ? rr(1.3, 2.6) : rr(.62, .95), m = 4, off = net ? 0 : rr(-3.5, 3.5), dx = r.x - p.x, dz = r.z - p.z, l = hypot(dx, dz), pts = [];
      for (let i = 0; i <= m; i++) { const t = i / m, o = off * sin(t * PI); pts.push({ x: p.x + dx * t - dz / l * o, z: p.z + dz * t + dx / l * o, f: lerp(p.f, r.f, t), rx: w, ry: h, cd: 0, cw: .5, fl: net ? .92 : .55 }); }
      add(net ? 'Joint maze' : 'Braided tubes', k, pts, { decor: .3, sed: .9, led: net ? .7 : .2, scal: net ? .2 : .6, wet: .2, maze: true });
    };
    // drop some links at random, but never leave part of the maze cut off
    const root = N.map((_, i) => i), top = i => root[i] === i ? i : root[i] = top(root[i]), all = []; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const a = i * n + j; if (i + 1 < n) all.push([a, a + n, R()]); if (j + 1 < n) all.push([a, a + 1, R()]); }
    const later = []; for (const e of all) if (e[2] < .72) { edge(N[e[0]], N[e[1]]); root[top(e[0])] = top(e[1]); } else later.push(e); for (const e of later) if (top(e[0]) !== top(e[1])) { edge(N[e[0]], N[e[1]]); root[top(e[0])] = top(e[1]); }
    return kind;
  }

  const T = [], e0 = end(ent), sz = rr(.72, 1.4) * GX;               // some caves are small, some go on and on
  // a passage changes character along its length as it crosses different beds: tube, low bedding plane, tall rift, wide gallery
  const shape = a => { let left = 0, m = [1, 1]; const M = a.map(() => { if (left-- <= 0) { left = 2 + floor(R() * 5); const r = R(); m = r < .34 ? [1, 1] : r < .56 ? [1.75, .74] : r < .78 ? [.7, 1.55] : [1.4, 1.35]; } return m; }); a.forEach((p, i) => { if (!i) return; const u = M[i - 1], v = M[i], w = M[min(a.length - 1, i + 1)]; p.rx = max(.8, p.rx * (u[0] + v[0] * 2 + w[0]) / 4); p.ry = max(.86, p.ry * (u[1] + v[1] * 2 + w[1]) / 4); }); };
  T[0] = trunk(0, e0.x, e0.z, rr(120, 165) * sz, rr(55, 90) * sz); T[0].forEach(p => shape(p.pts));
  const c0 = floor(T[0][0].pts.length * rr(.3, .42)), l0 = link(T[0][0], c0, 0);
  T[1] = trunk(1, l0.x, l0.z, rr(130, 175) * sz, rr(70, 110) * sz); T[1].forEach(p => shape(p.pts));
  const c1 = floor(T[1][0].pts.length * rr(.3, .42)), l1 = link(T[1][0], c1, 1);
  T[2] = trunk(2, l1.x, l1.z, rr(150, 200) * lerp(sz / GX, 1, .4) * GX, rr(60, 90) * sz);
  Object.assign(T[1][0], { stream: true, wd: .42, wr: 2, spd: .95, sEnd: c1 });
  const midpt = (p, t) => p.pts[floor((p.pts.length - 1) * t)];
  for (const p of T[1]) p.pts.forEach((v, i) => { const w = p.pts[min(i + 1, p.pts.length - 1)], u = p.pts[max(0, i - 1)], s = max(abs(w.f - v.f), abs(u.f - v.f)); v.wd = s > .22 ? .3 : .72; });
  // sumps: where the river passage loops below today's water table
  const sumps = [];
  { const p = T[2][0].pts, u = T[2][1].pts, dig = (a, i0, n, dep) => { for (let i = 0; i < n; i++) { const q = a[i0 + i]; if (!q) return; const s = sin((i + .5) / n * PI); q.f = min(q.f, WT - (q.ry * (1 + q.fl)) * min(1, s * 1.9) - dep * s); q.rx = min(q.rx, 2); q.sump = true; } sumps.push({ x: a[i0].x, z: a[i0].z, len: n * 4 }); };
    // the river cuts a channel; mud and gravel banks stand just above today's water in places
    const riv = (a, w, up) => { a.forEach((v, i) => { const t = i / (a.length - 1); v.f = WT - 1.95 - .35 * noise(v.x * .07, 3, v.z * .07); v.fl = .7; v.ry = (rr(1.75, 2.9) - (v.f - WT)) / 1.7; v.rx = max(2.3, min(4.2, v.rx * w)) * (1 + .18 * noise(v.x * .1, 11, v.z * .1)); v.bank = WT + .22 + .55 * noise(v.x * .045, 21, v.z * .045); if (up && t > .9) { v.f = WT - 3; v.ry = 2.1; v.bank = v.f; } }); };
    riv(p, 1.45); riv(u, 1.35, true); p[0].f = u[0].f = l1.f - .9; p[0].bank = u[0].bank = WT + .12;
    const di = floor(p.length * .62); dig(p, di, 6, rr(.8, 1.6)); for (let i = di - 1; i < di + 7; i++) if (p[i]) { if (p[i].sump) p[i].bank = p[i].f; else p[i].bank = WT - .5; }
    Object.assign(T[2][0], { river: true, wd: 1, wr: 5, spd: .6 }); Object.assign(T[2][1], { river: true, wd: 1, wr: 5, spd: .6, up: true }); }
  // chambers grow where passages meet and beds have been undercut
  { const q = midpt(T[0][0], rr(.66, .8)); room(q.x, q.z, q.f, rr(9, 13), rr(6, 9), rr(5.5, 8), { decor: 1, lvl: 0, name: 'The decorated hall', hall: true, wet: .4 }); }
  { const q = midpt(T[1][0], rr(.6, .75)); room(q.x, q.z, q.f, rr(15, 22), rr(10, 14), rr(9, 13), { decor: .55, lvl: 1, name: 'The big room', bd: true, big: true }); }
  { const q = midpt(T[2][0], .4); room(q.x, q.z, WT - .1, rr(8, 12), rr(6, 8), rr(5, 7), { decor: .1, lvl: 2, name: 'River hall', bd: true, wet: .6 }); }
  { const a = T[2][1].pts, q = a[floor(a.length * .55)]; room(q.x, q.z, WT - 2.7, rr(11, 17), rr(8, 12), rr(7.5, 10), { decor: .45, lvl: 2, name: 'The lake', lake: true, wet: .7 }); }
  { const q = end(T[2][0]); room(q.x, q.z, WT + .2, rr(9, 13), rr(7, 10), rr(6, 9), { decor: 1, lvl: 2, name: 'The far side', goal: true, wet: .5 }); }
  const nT = (pattern === 'branchwork' ? [5, 6, 4] : [3, 4, 3]).map(n => BIG ? Math.round(n * 1.7) : n), tb = [tribs(T[0][0], nT[0], 0), tribs(T[1][0], nT[1], 1), tribs(T[2][0], nT[2], 2)]; tribs(T[0][1], BIG ? 4 : 2, 0); tribs(T[1][1], BIG ? 4 : 2, 1); if (BIG) { tribs(T[2][1], 2, 2);
    // side passages have side passages of their own, and each upper level gets one more chamber
    for (const k of [0, 1]) for (const t of tb[k].filter(t => t.pts.length > 9).slice(0, 4)) tribs(t, 1, k); for (const k of [0, 1]) { const q = midpt(T[k][1], rr(.45, .7)); room(q.x, q.z, q.f, rr(7, 11), rr(5, 8), rr(4.5, 7), { decor: k ? .6 : 1, lvl: k, name: k ? 'The upstream chamber' : 'The old hall', wet: .3 }); } }
  const mazeKinds = []; if (pattern === 'branchwork') { if (R() < .6) mazeKinds.push(maze(T[1][0], 1, BIG ? 4 : 3)); } else { mazeKinds.push(maze(T[0][0], 0, BIG ? 5 : 4)); mazeKinds.push(maze(T[1][0], 1, BIG ? 7 : 5)); }
  // crawl links between neighbouring dead ends, so the cave has loops
  { const E = []; for (const a of tb) for (const t of a) E.push(t); for (let i = 0; i < E.length; i++) for (let j = i + 1; j < E.length; j++) { const a = end(E[i]), b = midpt(E[j], .6), d = hypot(a.x - b.x, a.z - b.z); if (d < 34 && d > 5 && abs(a.f - b.f) < d * .3 && E[i].lvl === E[j].lvl) add('Crawlway', E[i].lvl, [0, .33, .66, 1].map(t => ({ x: lerp(a.x, b.x, t) + sin(t * PI) * 2, z: lerp(a.z, b.z, t), f: lerp(a.f, b.f, t), rx: .92, ry: .64, cd: 0, cw: .5, fl: .6 })), { decor: .2, sed: 1, wet: .3, led: .2 }); } }

  // ---- more than one way through
  // a second route down: the far end of a level drops into the one below
  const backs = []; for (const k of [0, 1]) { const from = [end(T[k][0]), end(T[k][1]), ...tb[k].map(end)]; let best = null; for (const a of from) for (const tr of T[k + 1]) tr.pts.forEach((b, i) => { if (i < 5 || b.sump || i > tr.pts.length - 2) return; const d = hypot(a.x - b.x, a.z - b.z), l = k ? l1 : l0, away = hypot(b.x - l.x, b.z - l.z); if (d < 9 || d > 78 || away < 30) return; const sc = d - away * .25; if (!best || sc < best.sc) best = { sc, a, b, d }; }); if (!best || R() < .12) continue; const { a, b, d } = best, f1 = k ? WT + .1 : b.f + .1, bot = f1 + min(2.5, d * .05), r = rr(1.5, 2.3); shaft(a.x, a.z, a.f + rr(3, 5), bot, r, k + .5, { lip: a.f, back: true }); const n = max(3, Math.round(d / 4)), nx = -(b.z - a.z) / d, nz = (b.x - a.x) / d, am = rr(2, 5) * (R() < .5 ? -1 : 1), w = rr(.95, 1.4), pts = []; for (let i = 0; i <= n; i++) { const t = i / n, o = am * sin(t * PI * 2) * sin(t * PI); pts.push({ x: lerp(a.x, b.x, t) + nx * o, z: lerp(a.z, b.z, t) + nz * o, f: lerp(bot, f1, t), rx: w * (1 + .2 * sin(t * 9)), ry: 1, cd: 0, cw: .6, fl: .6 }); } add('Back way', k + 1, pts, { decor: k ? .25 : .6, sed: .7, scal: .4, wet: .3, led: .6 }); backs.push(k); }
  // oxbows: loops the stream abandoned when it found a straighter line
  for (const k of [0, 0, 1, 1]) { const a = T[k][R() < .6 ? 0 : 1].pts, n = 4 + floor(R() * 2), i = 2 + floor(R() * max(1, a.length - n - 4)), A = a[i], B = a[i + n]; if (!B) continue; const d = hypot(B.x - A.x, B.z - A.z) || 1, nx = -(B.z - A.z) / d, nz = (B.x - A.x) / d, o = rr(6, 11) * (R() < .5 ? -1 : 1), pts = []; for (let j = 0; j <= 6; j++) { const t = j / 6, u = sin(t * PI); pts.push({ x: lerp(A.x, B.x, t) + nx * o * u, z: lerp(A.z, B.z, t) + nz * o * u, f: lerp(A.f, B.f, t) + .35 * u, rx: rr(1, 1.35), ry: rr(.85, 1.1), cd: 0, cw: .5, fl: .6 }); } add('Oxbow', k, pts, { decor: k ? .4 : .8, sed: 1, scal: .5, wet: .2, led: .4 }); }
  // domes dissolved up into the roof. Along the river they trap air when it floods
  const cup = (tr, every, lo, hi, r0, r1) => { for (let i = 2 + floor(R() * every); i < tr.pts.length - 1; i += max(2, every + floor(rr(-1, 2)))) { const v = tr.pts[i]; if (v.sump) continue; const y = v.cd > .05 ? v.f + v.cd : v.f + v.fl * v.ry, a = R() * TAU, o = v.rx * rr(.1, .45); shaft(v.x + cos(a) * max(.3, o), v.z + sin(a) * max(.3, o), y + v.ry + rr(lo, hi), y, rr(r0, r1), tr.lvl, { cup: true }); } };
  cup(T[0][0], 6, .8, 3, .8, 1.5); cup(T[0][1], 6, .8, 2.5, .8, 1.3); cup(T[1][0], 7, 1, 4, .9, 1.7); cup(T[1][1], 7, 1, 3, .8, 1.4); cup(T[2][0], 5, 2.2, 4, 1.1, 1.8); cup(T[2][1], 5, 2.2, 4, 1.1, 1.8);
  // a skylight: a shaft open to the sky, with daylight on the floor below. Not every cave has one
  let sky = null; { const cA = atan2(ent.pts[1].z, ent.pts[1].x) + PI, cx = cos(cA) * 21, cz = sin(cA) * 21, o = [...T[0][0].pts, ...T[0][1].pts].filter(v => { const r = hypot(v.x, v.z); return r > 19 && r < (BIG ? 47 : 33) && hypot(v.x - cx, v.z - cz) > 9; }); if (o.length && R() < .75) { const v = o[floor(R() * o.length)]; sky = shaft(v.x, v.z, 6, v.f + 1.2, rr(1.3, 1.9), 0, { sky: true }); } }

  // breakdown: slabs as thick as a bed, lying at angles
  function slab(x, y, z, s) { const a = rr(.6, 1.3) * s, b = rr(.5, 1) * s, h = rr(.22, .5) * s, ya = R() * TAU, t = rr(-.55, .55), u = rr(-.4, .4), cy = cos(ya), sy = sin(ya), ct = cos(t), st = sin(t), cu = cos(u), su = sin(u);
    boulders.push({ x, y, z, a, b, h, rad: hypot(a, b, h), m: [cy * cu + sy * st * su, ct * su, -sy * cu + cy * st * su, -cy * su + sy * st * cu, ct * cu, sy * su + cy * st * cu, sy * ct, -st, cy * ct] }); }
  for (const r of rooms) if (r.bd) { const n = floor(r.a * r.b * .16); for (let i = 0; i < n; i++) { const a = R() * TAU, d = sqrt(R()) * .85, lx = cos(a) * d * r.a, lz = sin(a) * d * r.b; if (abs(lz) < 1.6 && R() < .8) continue; slab(r.x + lx * r.c - lz * r.s, r.f + mound(r, d) + rr(0, .35), r.z + lx * r.s + lz * r.c, rr(.6, 1.9)); } }
  for (let i = 2; i < ent.pts.length - 1; i++) for (let j = 0; j < 3; j++) { const p = ent.pts[i], a = R() * TAU, d = rr(.5, 1) * p.rx; if (abs(sin(a - entHead)) < .5) continue; slab(p.x + cos(a) * d, p.f + .1, p.z + sin(a) * d, rr(.4, .95)); }
  function mound(r, d) { return r.bd ? r.h * .16 * max(0, 1 - d * d * 1.3) : 0; }

  // ---------- flatten to segments, index in a grid
  const S = [], CS = 11.2, N = 32, VX = CS / N, grid = new Map(), key = (i, j, k) => (i + 512) * 1048576 + (j + 512) * 1024 + (k + 512);
  for (const p of P) { let al = 0; for (const q of p.pts) { if (BIG && q.cd > .05) q.cd = max(q.cd, q.fl * q.ry); q.y = q.cd > .05 ? q.f + q.cd : q.f + q.fl * q.ry; }
    for (let i = 0; i + 1 < p.pts.length; i++) { const a = p.pts[i], b = p.pts[i + 1], len = max(.01, hypot(b.x - a.x, b.z - a.z)), w = max(a.rx, b.rx, a.cw * 1.9, b.cw * 1.9);
      S.push({ t: 0, a, b, p, al, len, x0: min(a.x, b.x) - w, x1: max(a.x, b.x) + w, y0: min(a.f, b.f, a.cd > .05 || b.cd > .05 ? min(a.y - a.ry, b.y - b.ry) : 1e9) - .1, y1: max(a.y + a.ry, b.y + b.ry), z0: min(a.z, b.z) - w, z1: max(a.z, b.z) + w }); al += len; } p.len = al; }
  for (const s of shafts) S.push({ t: 1, s, x0: s.x - s.r * 1.2, x1: s.x + s.r * 1.2, y0: s.bot, y1: s.top, z0: s.z - s.r * 1.2, z1: s.z + s.r * 1.2 });
  for (const r of rooms) { const m = max(r.a, r.b); S.push({ t: 2, r, x0: r.x - m, x1: r.x + m, y0: r.f, y1: r.f + r.h * 1.3, z0: r.z - m, z1: r.z + m }); }
  const MG = 2.2;
  function put(o, x0, x1, y0, y1, z0, z1, what) { for (let i = floor(x0 / CS); i <= floor(x1 / CS); i++) for (let j = floor(y0 / CS); j <= floor(y1 / CS); j++) for (let k = floor(z0 / CS); k <= floor(z1 / CS); k++) { const q = key(i, j, k); let c = grid.get(q); if (!c) grid.set(q, c = { i, j, k, s: [], b: [], d: [] }); c[what].push(o); } }
  for (const s of S) put(s, s.x0 - 2.6, s.x1 + 2.6, s.y0 - 2.6, s.y1 + 2.6, s.z0 - 2.6, s.z1 + 2.6, 's');
  for (const b of boulders) put(b, b.x - b.rad - .8, b.x + b.rad + .8, b.y - b.rad - .8, b.y + b.rad + .8, b.z - b.rad - .8, b.z + b.rad + .8, 'b');

  // ---------- land surface
  function land(x, z) { const r = hypot(x, z), far = sstep(16, 60, r); const h = 2.6 * noise(x * .021, 1.5, z * .021) * far + .5 * noise(x * .09, 4.5, z * .09) + far * 1.5 + .05 * noise(x * .37 + z * .21, 2, z * .37 - x * .21); return lerp(h, DOL + .25 * noise(x * .4, 8, z * .4), sstep(13.5, 4.5, r)); }

  // ---------- the field. Also reports what it hit, for materials.
  const E = { pass: null, room: null, fl: 0, loc: 1, calc: 0, land: 0, w: 1, bd: 0 };
  const smin = (a, b, k) => { const h = max(k - abs(a - b), 0) / k; return min(a, b) - h * h * k * .25; };
  // every passage and room gets its own habit, from its own random stream so the layout never shifts
  const JX = -sin(J1), JZ = cos(J1), KX = -sin(J2), KZ = cos(J2), R2 = rng(seed ^ 0x51ed27);
  for (const p of P) { p.pk = p.ent ? .2 : p.maze ? .9 : R2() < .45 ? .4 + R2() * .8 : .15; p.slot = R2() < .5 ? .5 + R2() * .5 : 0; p.look = floor(R2() * 7); }
  for (const r of rooms) { r.pk = r.name === 'Spongework' ? 1.2 : r.bd ? 0 : R2() * .7; r.slot = r.bd ? 0 : R2() < .5 ? .8 : 0; r.look = r.goal ? 5 : floor(R2() * 7); }
  function field(x, y, z) {
    const c = grid.get(key(floor(x / CS), floor(y / CS), floor(z / CS))); let d = MG, cur = null, dp = MG;
    E.pass = E.room = null; E.fl = -1e9; E.loc = 1; E.calc = 0; E.land = 0; E.w = 1; E.bd = 0; let best = MG;
    if (c) {
      const list = c.s;
      for (let n = 0; n < list.length; n++) {
        const s = list[n];
        if (y < s.y0 - MG || y > s.y1 + MG || x < s.x0 - MG || x > s.x1 + MG || z < s.z0 - MG || z > s.z1 + MG) continue;
        let q, fl, loc, own;
        if (s.t === 0) {
          const a = s.a, b = s.b, ux = b.x - a.x, uz = b.z - a.z, l2 = s.len * s.len; let t = ((x - a.x) * ux + (z - a.z) * uz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
          const ex = x - a.x - ux * t, ez = z - a.z - uz * t, e = sqrt(ex * ex + ez * ez), rx = a.rx + (b.rx - a.rx) * t, ry = a.ry + (b.ry - a.ry) * t, cy = a.y + (b.y - a.y) * t, cd = a.cd + (b.cd - a.cd) * t, v = y - cy;
          const ku = e / rx, kv = v / ry; q = (sqrt(ku * ku + kv * kv) - 1) * min(rx, ry); loc = min(rx, ry);
          if (cd > .05) { const cw = a.cw + (b.cw - a.cw) * t, al = s.al + s.len * t, us = (ux * ez - uz * ex > 0 ? e : -e) + cw * .8 * min(1, cd / 3) * sin(al * .5 + v * .8), bx = abs(us) - cw * (1 + .22 * sin(v * 1.9 + al * .3)), by = max(v, -cd - v); if (BIG) q = max(q, -cd - v); q = smin(q, max(bx, by), .35); fl = cy - cd; loc = min(loc, cw * 1.2); }
          else { fl = cy - (a.fl + (b.fl - a.fl) * t) * ry; if (s.p.river) { const al = s.al + s.len * t, us = (ux * ez - uz * ex > 0 ? e : -e) - rx * .28 * sin(al * .13), bk = a.bank + (b.bank - a.bank) * t; if (bk > fl) fl += (bk - fl) * sstep(.42, .78, abs(us) / rx + .1 * noise(x * .5, 2, z * .5)); } q = max(q, fl - y); }
          own = s.p;
        } else if (s.t === 1) {
          const g = s.s, ex = x - g.x, ez = z - g.z, e = sqrt(ex * ex + ez * ez), r = g.r * (1 + .07 * sin(atan2(ez, ex) * g.nf + g.ph + y * .12) + .1 * noise(3, y * .25, g.ph)); q = max(e - r, max((y - g.top) * .8 + e * .35 - .2, g.bot - y)); fl = g.bot; loc = 1.4; own = g;
        } else {
          const r = s.r, ex = x - r.x, ez = z - r.z, lx = ex * r.c + ez * r.s, lz = -ex * r.s + ez * r.c, u = lx / r.a, w = lz / r.b, rad = sqrt(u * u + w * w), v = (y - r.f - r.h * .2) / (r.h * .95); q = (sqrt(rad * rad + v * v) - 1) * min(r.a, r.b, r.h); fl = r.f + mound(r, rad) * (.75 + .5 * noise(x * .3, 5, z * .3));
          if (r.bd || r.hall) { const top = r.f + r.h * (r.bd ? .98 : 1.08), dt = tdx * x + tdz * z; q = max(q, y - (bedTop(top + dt - rad * rad * 2.2 + 1.3 * noise(x * .13, 9, z * .13)) - dt)); }
          q = max(q, fl - y); loc = min(2, r.h * .4); own = r;
        }
        if (q < best) { best = q; E.fl = fl; E.loc = loc; if (s.t === 0) { E.pass = own; E.room = null; } else E.room = own; }
        if (own !== cur) { d = cur ? smin(d, dp, .5) : dp; cur = own; dp = q; } else if (q < dp) dp = q;
      }
      d = cur ? smin(d, dp, .5) : d;
      if (d < 1.6 && d > -2.4) {
        const o = E.room || E.pass, loc = E.loc, led = o.led == null ? .6 : o.led, w = sstep(.05, .7, y - E.fl); E.w = w;
        const sl = max(.12, loc - .42); d += noise(x * .43, y * .43, z * .43) * min(.42, sl * .42) * (.3 + .7 * w) + noise(x * 1.25, y * 1.25, z * 1.25) * min(.13, sl * .2) * (.35 + .65 * w);
        d += bedHard(strat(x, y, z)) * min(.26, sl * .38) * led * w;
        if (w > .25 && loc > .7) {
          if (o.pk > .1) { const n = noise(x * .92 + 40, y * 1.05, z * .92); if (n > .22) d -= (n - .22) * 1.15 * o.pk * min(1, loc) * w; if (y > E.fl + 1.7) { const m = noise(x * 1.7, y * .5 + 9, z * 1.7); if (m > .35) d += (m - .35) * .9 * o.pk * min(.6, loc * .4) * sstep(1.7, 2.6, y - E.fl); } } // pockets eaten into the wall, pendants left hanging
          if (o.slot && y > E.fl + 1.1) { const g = (x * JX + z * JZ) / 7.3, k = Math.round(g), e = abs(g - k) * 7.3; if (e < 1.1 && noise(k * 5.7, x * .06, z * .06) > -.05) { const u = max(e - .27 - .07 * noise(x, y, z), d - .85 * o.slot); d = smin(d, u, .3); } } } // a crack in the roof, opened by water
        const dec = o.decor || 0;
        if (dec > .15) { const ca = sstep(.12, .5, noise(x * .2, y * .05, z * .2) + .35 * noise(x * .7, y * .12, z * .7) + (dec - .6) * .35) * min(1, dec * 1.3); E.calc = ca; d += ca * min(.3, sl * .24) * (1 + .28 * sin(y * 8 + 5 * noise(x, y * .4, z))) * (.4 + .6 * w); }
      }
      for (let n = 0; n < c.b.length; n++) { const b = c.b[n], ex = x - b.x, ey = y - b.y, ez = z - b.z; if (abs(ex) > b.rad + .5 || abs(ey) > b.rad + .5 || abs(ez) > b.rad + .5) continue; const m = b.m, px = abs(ex * m[0] + ey * m[1] + ez * m[2]) - b.a, py = abs(ex * m[3] + ey * m[4] + ez * m[5]) - b.h, pz = abs(ex * m[6] + ey * m[7] + ez * m[8]) - b.b; const k = max(px, py, pz) + .06 * noise(x * 2.1, y * 2.1, z * 2.1); if (-k > d) { d = -k; E.bd = 1; E.calc = 0; } }
    }
    if (y > -17) { const g = land(x, z), rr0 = hypot(x, z), wl = sstep(4.5, 7.5, rr0) * sstep(14.5, 11, rr0), q = (g - y) * .72 + (wl > 0 ? wl * (bedHard(strat(x, y, z)) * .42 + .5 * noise(x * .5, y * .16, z * .5) + .16 * noise(x * 1.6, y * .7, z * 1.6)) : 0); if (q < d) { E.land = 1; E.calc = 0; } d = smin(d, q, 1.1); }
    return d;
  }
  function normal(x, y, z, o) { const e = .1, d = field(x, y, z); let a = d - field(x + e, y, z), b = d - field(x, y + e, z), c = d - field(x, y, z + e); const l = hypot(a, b, c) || 1; o[0] = a / l; o[1] = b / l; o[2] = c / l; return l / e; } // points into air
  function ray(x, y, z, dx, dy, dz, far) { let t = 0; while (t < far) { const d = field(x + dx * t, y + dy * t, z + dz * t); if (d > -.02) return t; t += clamp(-d * .75, .06, 1.6); } return far; }

  // ---------- water: today's table everywhere below WT, plus the captured stream
  const streams = []; for (const p of P) if (p.stream) streams.push(p);
  const rivers = P.filter(p => p.river); for (const p of P) if (p.sEnd) p.segN = p.sEnd;
  function water(x, y, z) { let w = WT; if (y > WT + 1) for (const p of streams) for (let n = 0; n < (p.segN || p.segs.length); n++) { const s = p.segs[n]; if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1 || y < s.y0 - 1 || y > s.y1) continue; const a = s.a, b = s.b, t = clamp(((x - a.x) * (b.x - a.x) + (z - a.z) * (b.z - a.z)) / (s.len * s.len), 0, 1), e = hypot(x - lerp(a.x, b.x, t), z - lerp(a.z, b.z, t)); if (e < p.wr) w = max(w, lerp(a.f, b.f, t) + lerp(a.wd || p.wd, b.wd || p.wd, t)); } return w; }
  const lake = rooms.find(r => r.lake);
  function current(x, y, z, o) { o[0] = o[1] = 0; const low = y < WT + 1; let bd = 99; for (const p of low ? rivers : streams) for (let n = 0; n < (p.segN || p.segs.length); n++) { const s = p.segs[n]; if (x < s.x0 - .5 || x > s.x1 + .5 || z < s.z0 - .5 || z > s.z1 + .5 || y < s.y0 - 1.5 || y > s.y1 + 1) continue; const a = s.a, b = s.b, ux = (b.x - a.x) / s.len, uz = (b.z - a.z) / s.len, t = clamp(((x - a.x) * ux + (z - a.z) * uz) / s.len, 0, 1), e = hypot(x - lerp(a.x, b.x, t), z - lerp(a.z, b.z, t)), rx = p.river ? lerp(a.rx, b.rx, t) : 1.4; if (e > rx * 1.1 || e > bd) continue; bd = e; const v = (lake && p.river && hypot(x - lake.x, z - lake.z) < lake.a ? .2 : 1) * p.spd * (p.up ? -1 : 1) * (1 - .55 * (e / rx) ** 2) * (p.river ? clamp(2.9 / rx, .7, 1.4) * (a.sump || b.sump ? .55 : 1) : clamp(.5 + abs(a.f - b.f) / s.len * 8, .5, 2)); o[0] = ux * v; o[1] = uz * v; } return bd < 99; }
  for (const p of P) p.segs = S.filter(s => s.t === 0 && s.p === p);

  // a way in has to be a way out: if something has eaten a wall into the entrance slope, grow the cave again
  if (BIG && (again || 0) < 9) { const e = ent.pts; let F0 = null, m = 0; for (let a = e.length - 1; a > 0; a--) for (let t = 0; t < 1; t += .1) { const p = e[a], q = e[a - 1], l = hypot(q.x - p.x, q.z - p.z), X = lerp(p.x, q.x, t), Z = lerp(p.z, q.z, t), Y = lerp(p.f, q.f, t) + 1.1; let best = -99, bd = 1e9; for (const o of [-.9, -.45, 0, .45, .9]) { const x = X - (q.z - p.z) / l * o, z = Z + (q.x - p.x) / l * o, d = ray(x, Y, z, 0, -1, 0, 9), f = d < 9 ? Y - d : -99, g = F0 == null ? 0 : abs(f - F0); if (g < bd) { bd = g; best = f; } } if (F0 != null) m = max(m, best - F0); F0 = best; } if (m > 1.5) return CaveCore(seedStr, wantPattern, size, (again || 0) + 1); }

  // ---------- survey nodes along every passage
  const nodes = []; let total = 0;
  for (const p of P) for (const s of p.segs) { const n = max(1, Math.round(s.len / 2.2)); for (let i = 0; i < n; i++) { const t = (i + .5) / n, a = s.a, b = s.b, fy = lerp(a.f, b.f, t), hy = lerp(a.y + a.ry, b.y + b.ry, t); nodes.push({ x: lerp(a.x, b.x, t), y: fy + min(1.2, (hy - fy) * .5), z: lerp(a.z, b.z, t), r: max(1.1, lerp(a.rx, b.rx, t)), len: s.len / n, p: p.id }); total += s.len / n; } }
  for (const s of shafts) { if (s.cup) continue; const h = (s.sky ? 0 : s.top) - s.bot, n = max(1, Math.round(h / 3)); for (let i = 0; i < n; i++) { nodes.push({ x: s.x, y: s.bot + (i + .5) / n * h, z: s.z, r: s.r, len: h / n, p: -1 }); total += h / n; } }

  const adj = nodes.map(() => []); { const H = new Map(), g = 4.4, k = (a, b, d) => a + ',' + b + ',' + d; nodes.forEach((n, i) => { const q = k(floor(n.x / g), floor(n.y / g), floor(n.z / g)); H.has(q) ? H.get(q).push(i) : H.set(q, [i]); });
    nodes.forEach((n, i) => { const X = floor(n.x / g), Y = floor(n.y / g), Z = floor(n.z / g); for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let d = -1; d < 2; d++) for (const j of H.get(k(X + a, Y + b, Z + d)) || []) { if (j <= i) continue; const m = nodes[j], l = hypot(n.x - m.x, n.y - m.y, n.z - m.z); if (l < (n.p < 0 || m.p < 0 ? 4.3 : 3.3)) { let ok = true; for (let t = .25; t < .8; t += .25) if (field(lerp(n.x, m.x, t), lerp(n.y, m.y, t), lerp(n.z, m.z, t)) > .1) ok = false; if (ok || n.p === m.p) { adj[i].push(j); adj[j].push(i); } } } }); }

  // ---------- things worth photographing, each in the setting where it really forms
  const finds = [], haz = [];
  { const dry = P.filter(p => p.decor > .4 && !p.ent), tubes = P.filter(p => p.scal > .55 && !p.maze && p.lvl >= 1), low = P.filter(p => p.lvl === 2), gro = rooms.filter(r => r.grotto && r.lvl < 2), hall = rooms.find(r => r.hall), far = rooms.find(r => r.goal), big = rooms.find(r => r.big), o = [0, 0, 0];
    const inRoom = (r, m) => { const a = R() * TAU, d = rr(.2, m || .7); const lx = cos(a) * d * r.a, lz = sin(a) * d * r.b; return [r.x + lx * r.c - lz * r.s, r.f + r.h * .35, r.z + lx * r.s + lz * r.c]; };
    const inPass = p => { const s = p.segs[floor(R() * p.segs.length)], t = R(); return [lerp(s.a.x, s.b.x, t), lerp(s.a.y, s.b.y, t), lerp(s.a.z, s.b.z, t)]; };
    const place = (type, src, dir, ok) => { for (let n = 0; n < 60; n++) { const q = src(); if (!q || field(q[0], q[1], q[2]) > -.3) continue; let dx = 0, dy = 0, dz = 0; if (dir === 'up') dy = 1; else if (dir === 'down') dy = -1; else { const a = R() * TAU; dx = cos(a); dz = sin(a); dy = rr(-.1, .1); }
      const t = ray(q[0], q[1], q[2], dx, dy, dz, 16); if (t >= 16 || t < .35) continue; const x = q[0] + dx * t, y = q[1] + dy * t, z = q[2] + dz * t; normal(x - dx * .05, y - dy * .05, z - dz * .05, o); if (dir === 'up' && o[1] > -.6 || dir === 'down' && o[1] < .8 || dir === 'wall' && abs(o[1]) > .5) continue; if (ok ? !ok(y) : y < WT + .4) continue; if (finds.some(f => hypot(f.x - x, f.y - y, f.z - z) < 2.5)) continue;
      if (dir === 'up') { const h = ray(x, y - .2, z, 0, -1, 0, 20); if (h < 1.1 || h > 6.5) continue; } finds.push({ id: finds.length, type, x, y, z, nx: o[0], ny: o[1], nz: o[2] }); return true; } return false; };
    const one = a => a.length ? a[floor(R() * a.length)] : null, grot = () => { const g = one(gro); return inRoom(g || hall, .75); }, dryp = () => inPass(one(dry));
    place('straws', grot, 'up'); place('column', () => inRoom(hall, .75), 'down'); place('drapery', dryp, 'up'); place('flowstone', dryp, 'wall'); place('rimstone', () => inRoom(hall, .6), 'down'); place('pearls', grot, 'down'); place('helictite', grot, 'wall'); place('helictite', () => inRoom(far, .9), 'wall');
    place('popcorn', dryp, 'wall'); place('gypsum', () => inPass(one(P.filter(p => p.lvl === 0 && !p.ent))), 'wall'); place('scallops', () => inPass(one(tubes)), 'wall'); for (let i = 0; i < 3; i++) place('fossil', () => inPass(one(P)), 'wall'); place('bones', () => inPass(P[1 + floor(R() * 2)]), 'down'); place('breakdown', () => inRoom(big, .5), 'down');
    place('shield', () => inRoom(hall, .85), 'wall'); place('shield', grot, 'wall'); place('boxwork', () => inPass(one(P.filter(p => p.lvl === 1 && !p.stream))), 'wall'); place('frostwork', grot, 'wall'); place('moonmilk', dryp, 'wall'); place('eggs', grot, 'down'); place('terrace', () => inRoom(hall, .5), 'down'); place('pothole', () => inPass(one(P.filter(p => p.stream))), 'down', y => y > WT + 1); place('cricket', () => inPass(one(P.filter(p => p.lvl === 0 && !p.ent))), 'wall'); place('vermic', dryp, 'wall');
    place('spar', () => inRoom(far, .8), 'wall'); place('bats', () => inPass(ent), 'up', y => y < -12 && y > -19); place('salamander', () => inPass(one(P.filter(p => p.stream))), 'down');
    for (const w of [0.2, .5]) { const q = midpt(T[2][0], w); if (q.f < WT - .25) finds.push({ id: finds.length, type: 'fish', x: q.x, y: WT - .14, z: q.z, nx: 0, ny: 1, nz: 0 }); }
    if (BIG) for (const [t, s, d] of [['straws', grot, 'up'], ['drapery', dryp, 'up'], ['flowstone', dryp, 'wall'], ['popcorn', dryp, 'wall'], ['helictite', grot, 'wall'], ['scallops', () => inPass(one(tubes)), 'wall'], ['fossil', () => inPass(one(P)), 'wall'], ['gypsum', () => inPass(one(P.filter(p => p.lvl === 0 && !p.ent))), 'wall'], ['bones', dryp, 'down'], ['pearls', grot, 'down']]) place(t, s, d);
    // from other kinds of cave, and what makes each part of this one risky
    place('glow', () => inPass(one(P.filter(p => p.stream))), 'up', y => y > WT + 2); if (R() < .6) place('crystal', () => inRoom(R() < .5 ? far : one(gro) || far, .8), 'wall'); place('roots', () => inPass(ent), 'up', y => y > -17); if (R() < .7) place('hands', () => { const q = inPass(ent); q[1] = q[1] + .2; return q; }, 'wall', y => y > -16);
    const dead = P.filter(p => /Side|Crawl/.test(p.name) && p.lvl < 2 && !P.some(q => q !== p && q.pts.some(v => hypot(v.x - end(p).x, v.z - end(p).z) < 1.5 && abs(v.f - end(p).f) < 2))), flr = (x, y, z) => { const t = ray(x, y, z, 0, -1, 0, 9); return t < 9 ? y - t : null; };
    const spot = (k, src, r, ok) => { for (let n = 0; n < 50; n++) { const q = src(); if (!q || field(q[0], q[1], q[2]) > -.3) continue; const y = flr(q[0], q[1], q[2]); if (y == null || y < WT + .6 || hypot(q[0], q[2]) < 14 || haz.some(h => hypot(h.x - q[0], h.z - q[2]) < 9)) continue; const up = ray(q[0], y + .6, q[2], 0, 1, 0, 12) + .6; let lvl = 0; for (let a = 0; a < 6; a++) { const f = flr(q[0] + cos(a * 1.05) * r * .6, y + .9, q[2] + sin(a * 1.05) * r * .6); if (f == null || abs(f - y) > .5) lvl++; } if (ok && !ok(up, lvl)) continue; haz.push({ k, x: q[0], y, z: q[2], r }); return haz[haz.length - 1]; } return null; };
    if (R() < .55 && dead.length) { const p = one(dead); if (place('snot', () => { const s = p.segs[max(0, p.segs.length - 1 - floor(R() * 3))]; const t = R(); return [lerp(s.a.x, s.b.x, t), lerp(s.a.y, s.b.y, t), lerp(s.a.z, s.b.z, t)]; }, 'up')) { const f = finds[finds.length - 1], y = flr(f.x, f.y - .3, f.z); if (y != null) haz.push({ k: 'gas', x: f.x, y, z: f.z, r: 4.5, sulf: true }); } }
    for (let i = 0; i < (BIG ? 4 : 2); i++) { const p = one(dead); if (p) { const e = p.pts[max(0, p.pts.length - 2)]; if (!haz.some(h => hypot(h.x - e.x, h.z - e.z) < 12)) haz.push({ k: 'gas', x: e.x, y: e.f, z: e.z, r: 4.2 }); } }
    const dryw = P.filter(p => p.lvl < 2 && !p.ent && !p.stream && p.lvl % 1 === 0); for (let i = 0; i < (BIG ? 11 : 6); i++) spot('rock', () => inPass(one(R() < .5 ? dryw : P.filter(p => p.main && p.lvl < 2))), 1.15, up => up > 2.1 && up < 7); spot('rock', () => inRoom(big, .6), 1.3, up => up > 3);
    for (let i = 0; i < (BIG ? 7 : 4); i++) spot('mud', () => inPass(one(dryw.filter(p => p.sed > .55))), 1.5 + R() * .7, (up, l) => up > 1.5 && l < 2);
    const cold = R() < .5; if (cold) { const s = sky, e = end(ent), q = s ? [s.x, s.bot - .4, s.z] : [e.x, e.f + 1.2, e.z], y = flr(...q); if (y != null) { haz.push({ k: 'ice', x: q[0], y, z: q[2], r: 3.1 }); finds.push({ id: finds.length, type: 'ice', x: q[0], y: y + .1, z: q[2], nx: 0, ny: 1, nz: 0 }); } } }
  // ---------- where the water comes from. Creeks sink at the entrance or down an open shaft, soakaways feed the domes, and springs rise from below
  const src = []; { const R3 = rng(seed ^ 0x7a71e5), sp = T[1][1], up = T[2][1]; const domes = shafts.map((h, i) => [h, i]).filter(([h]) => h.dome).map(([h, i]) => { const p = P.find(p => { const e = end(p); return hypot(e.x - h.x, e.z - h.z) < .3 && abs(e.f - h.bot) < 1; }); return p && [h, i, p]; }).filter(Boolean);
    const froz = sky && haz.some(h => h.k === 'ice'), surface = R3() < .62 || !sky || froz; src.push({ k: 'mouth', p: ent.id, i: 0, q: surface ? .10 + .12 * R3() : 0, rain: 5, storm: .35, a: entHead + (R3() < .5 ? -1 : 1) * (1.15 + R3() * .55) });
    if (sky) { let b = null, bd = 9; for (const p of [T[0][0], T[0][1]]) p.pts.forEach((v, i) => { const d = hypot(v.x - sky.x, v.z - sky.z); if (d < bd) { bd = d; b = [p, i]; } }); src.push({ k: 'sky', p: b[0].id, i: b[1], h: shafts.indexOf(sky), q: froz ? 0 : surface ? .025 : .16, rain: 5, storm: .3, a: R3() * TAU }); }
    domes.forEach(([h, i, p], n) => { if (n && R3() < .4) return; src.push({ k: 'dome', p: p.id, i: p.pts.length - 1, h: i, q: .03 + .06 * R3(), rain: 6, storm: .12, a: R3() * TAU }); });
    src.push({ k: 'spring', p: sp.id, i: sp.pts.length - 1, q: .32 + .16 * R3(), rain: 1.4, storm: 0, a: 0 }, { k: 'spring', p: up.id, i: up.pts.length - 2, q: 2, rain: 1, storm: 0, a: 0, river: true });
    const e = end(sp); finds.push({ id: finds.length, type: 'spring', x: e.x, y: e.f + .35, z: e.z, nx: 0, ny: 1, nz: 0 }); const d = src.find(s => s.k === 'dome'); if (d) { const h = shafts[d.h], q = P[d.p].pts[d.i]; finds.push({ id: finds.length, type: 'inlet', x: h.x + cos(d.a) * h.r * .55, y: q.f + 1.4, z: h.z + sin(d.a) * h.r * .55, nx: -cos(d.a), ny: 0, nz: -sin(d.a) }); } }
  for (const f of finds) { const k = key(floor(f.x / CS), floor(f.y / CS), floor(f.z / CS)), c = grid.get(k); if (c) c.d.push(f); }

  // ---------- meshing (surface nets) plus formations, one chunk at a time
  const D = N + 2, buf = new Float32Array(D * D * D), vid = new Int32Array(D * D * D), oo = [0, 0, 0];
  function build(ci, cj, ck) {
    const c = grid.get(key(ci, cj, ck)), ox = ci * CS - VX, oy = cj * CS - VX, oz = ck * CS - VX, near = cj >= -2 && hypot((ci + .5) * CS, (ck + .5) * CS) < 62; if (!c && !near) return null;
    const G = { p: [], n: [], m: [], e: [], i: [] }, col = [];
    // skip blocks that are certainly all rock or all air
    const B = 4; let any = false;
    for (let a = 0; a < D; a += B) for (let b = 0; b < D; b += B) for (let g = 0; g < D; g += B) {
      const h = (B - 1) / 2, dc = field(ox + (a + h) * VX, oy + (b + h) * VX, oz + (g + h) * VX), sk = dc > 2.17 || dc < -1.9;
      for (let i = a; i < min(D, a + B); i++) for (let j = b; j < min(D, b + B); j++) for (let k = g; k < min(D, g + B); k++) buf[i + D * (j + D * k)] = sk ? dc : field(ox + i * VX, oy + j * VX, oz + k * VX);
      if (!sk) any = true;
    }
    if (any) {
      const cr = [0, 1, D, D + 1, D * D, D * D + 1, D * D + D, D * D + D + 1], ed = [0, 1, 0, 2, 0, 4, 1, 3, 1, 5, 2, 3, 2, 6, 3, 7, 4, 5, 4, 6, 5, 7, 6, 7]; vid.fill(-1);
      for (let k = 0; k < D - 1; k++) for (let j = 0; j < D - 1; j++) for (let i = 0; i < D - 1; i++) {
        const q = i + D * (j + D * k); let mk = 0; for (let n = 0; n < 8; n++) if (buf[q + cr[n]] < 0) mk |= 1 << n; if (mk === 0 || mk === 255) continue;
        let x = 0, y = 0, z = 0, cnt = 0; for (let n = 0; n < 24; n += 2) { const a = ed[n], b = ed[n + 1]; if ((mk >> a & 1) === (mk >> b & 1)) continue; const va = buf[q + cr[a]], vb = buf[q + cr[b]], t = va / (va - vb); x += (a & 1) + ((b & 1) - (a & 1)) * t; y += (a >> 1 & 1) + ((b >> 1 & 1) - (a >> 1 & 1)) * t; z += (a >> 2) + ((b >> 2) - (a >> 2)) * t; cnt++; }
        const X = ox + (i + x / cnt) * VX, Y = oy + (j + y / cnt) * VX, Z = oz + (k + z / cnt) * VX; vid[q] = G.p.length / 3; vert(G, X, Y, Z);
      }
      for (let k = 1; k <= N; k++) for (let j = 1; j <= N; j++) for (let i = 1; i <= N; i++) { const q = i + D * (j + D * k), s = buf[q] < 0;
        if (s !== buf[q + 1] < 0) quad(G, vid[q], vid[q - D], vid[q - D - D * D], vid[q - D * D], !s); if (s !== buf[q + D] < 0) quad(G, vid[q], vid[q - D * D], vid[q - 1 - D * D], vid[q - 1], !s); if (s !== buf[q + D * D] < 0) quad(G, vid[q], vid[q - 1], vid[q - 1 - D], vid[q - D], !s); }
    }
    { const nv = G.p.length / 3, g = new Float32Array(nv * 3), p = G.p, I = G.i; for (let t = 0; t < I.length; t += 3) { const a = I[t] * 3, b = I[t + 1] * 3, d = I[t + 2] * 3, ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[d] - p[a], vy = p[d + 1] - p[a + 1], vz = p[d + 2] - p[a + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; for (const k of [a, b, d]) { g[k] += x; g[k + 1] += y; g[k + 2] += z; } }
      for (let i = 0; i < nv; i++) { const k = i * 3, l = hypot(g[k], g[k + 1], g[k + 2]); if (l < 1e-9) continue; const gx = g[k] / l, gy = g[k + 1] / l, gz = g[k + 2] / l, d = gx * G.n[k] + gy * G.n[k + 1] + gz * G.n[k + 2], w = 1 - sstep(.35, .85, d); if (w <= 0) continue; const x = lerp(G.n[k], gx, w), y = lerp(G.n[k + 1], gy, w), z = lerp(G.n[k + 2], gz, w), m = hypot(x, y, z) || 1; G.n[k] = x / m; G.n[k + 1] = y / m; G.n[k + 2] = z / m; G.e[i * 2 + 1] = max(G.e[i * 2 + 1], .5 * w); } }
    if (c) decorate(c, G, col);
    if (!G.i.length) return null;
    const nv = G.p.length / 3;
    const q = (v, k) => max(-127, min(127, Math.round(v * k))), n8 = new Int8Array(nv * 4), m8 = new Int8Array(nv * 4), e8 = new Uint8Array(nv * 4);
    for (let i = 0; i < nv; i++) { for (let k = 0; k < 3; k++) n8[i * 4 + k] = q(G.n[i * 3 + k], 127); for (let k = 0; k < 4; k++) m8[i * 4 + k] = q(G.m[i * 4 + k], 63.5); e8[i * 4] = max(0, min(255, G.e[i * 2] * 255)); e8[i * 4 + 1] = max(0, min(255, G.e[i * 2 + 1] * 255)); }
    return { p: new Float32Array(G.p), n: n8, m: m8, e: e8, i: nv > 65535 ? new Uint32Array(G.i) : new Uint16Array(G.i), col: new Float32Array(col) };
  }
  function quad(G, a, b, c, d, f) { if (a < 0 || b < 0 || c < 0 || d < 0) return; f ? G.i.push(a, b, c, a, c, d) : G.i.push(a, c, b, a, d, c); }
  function dayAt(x, y, z, ent, lnd) { if (lnd) return 1; let v = 0; if (sky) { const d = hypot(x - sky.x, z - sky.z); if (d < 14) v = exp(-max(0, -y - 2.5) / 10) * exp(-max(0, d - sky.r) / 2.4); } if (!ent) return v; return max(v, exp(-max(0, hypot(x, y + 5, z) - 8.5) / 6.5)); }
  const LOOKW = [1, 1, 1, 1.45, 1, 1.5, 1]; // white looks: aragonite, crystal
  function vert(G, x, y, z) {
    normal(x, y, z, oo); field(x, y, z); const nx = oo[0], ny = oo[1], nz = oo[2], o = E.room || E.pass || {}, fl = E.fl, lnd = E.land, ent = o.ent, calc = E.calc, bd = E.bd;
    const near = 1 - sstep(.15, .75, y - fl), sed = lnd ? 0 : bd ? .12 * max(0, ny) : near * sstep(.35, .75, ny) * (o.sed == null ? .6 : o.sed), wl = 1 - sstep(.05, .7, y - WT), wet = clamp((o.wet || .1) + wl * .7 + calc * .35 + .35 * noise(x * .12, y * .12, z * .12), 0, 1);
    const grav = !lnd && !bd && (o.river || o.stream || o.lake) ? near * sstep(.3, .7, ny) * (o.river ? sstep(.5, -.4, y - WT) * .9 + .25 * sstep(-.1, .4, noise(x * .3, 4, z * .3)) : 1) : 0;
    const a1 = -field(x + nx * .45, y + ny * .45, z + nz * .45) / .4, a2 = -field(x + nx * 1.4, y + ny * 1.4, z + nz * 1.4) / 1.0;
    G.p.push(x, y, z); G.n.push(nx, ny, nz); G.m.push(grav > .05 ? sed * (1 - min(1, grav * 1.4)) - grav : sed, calc * (1 - max(sed, grav)) * (ny > .4 ? .45 : 1) * (LOOKW[o.look] || 1), wet, (o.scal || 0) * (1 - sed)); G.e.push(dayAt(x, y, z, ent, lnd), clamp(.25 + .4 * clamp(a1, 0, 1) + .35 * clamp(a2, 0, 1), 0, 1));
  }

  // ---- formation builders
  function lathe(G, x, y, z, prof, sg, r, o) { // prof: [radius, height] from root; o.dir +1 up, -1 down
    const b = G.p.length / 3, n = prof.length, dir = o.dir, ph = r() * TAU, ob = 1 + (r() - .5) * .3, lean = (r() - .5) * (o.lean ? .12 : .06), m = o.m, day = o.day || 0;
    for (let i = 0; i < n; i++) { const [rad, h] = prof[i], pi = prof[max(0, i - 1)], qi = prof[min(n - 1, i + 1)], dr = qi[0] - pi[0], dh = qi[1] - pi[1], l = hypot(dr, dh) || 1, ao = o.ao == null ? .45 + .55 * min(1, h / .4) : o.ao;
      for (let j = 0; j <= sg; j++) { const a = j / sg * TAU, w = 1 + (o.wob || .07) * sin(a * 3 + ph + h * 2) + .04 * sin(a * 5 - ph), ca = cos(a), sa = sin(a); G.p.push(x + ca * rad * w * ob + lean * h, y + dir * h, z + sa * rad * w / ob); G.n.push(ca * dh / l, -dir * dr / l, sa * dh / l); G.m.push(m[0], m[1], m[2], m[3]); G.e.push(day, ao); } }
    for (let i = 0; i + 1 < n; i++) for (let j = 0; j < sg; j++) { const p = b + i * (sg + 1) + j, q = p + sg + 1; dir > 0 ? G.i.push(p, q, p + 1, p + 1, q, q + 1) : G.i.push(p, p + 1, q, p + 1, q + 1, q); }
  }
  const CAL = [0, 1, .75, 0], WHT = [0, 1.6, .5, 0], POOL = [2, 0, 1, 0], BONE = [.35, .7, .1, 0];
  function tite(G, x, y, z, L, rad, r, day) { const n = 5 + floor(min(13, L * 9)), pr = [[rad * 1.7, -.34], [rad * 1.45, -.12], [rad * 1.2, .03]], k = r() * 9, bl = .65 + r() * .5; for (let i = 1; i <= n; i++) { const t = i / n; pr.push([max(.004, rad * (1 - t) ** bl * (1 + .16 * (abs(sin(i * 1.31 + k)) - .4) + .12 * noise(i * .8, k, 1)) + .006 * (1 - t)), t * L]); } lathe(G, x, y, z, pr, L > .6 ? 11 : 7, r, { dir: -1, m: CAL, day }); }
  function mite(G, x, y, z, H, rad, r) { // drip-built: stacked splash rims, a broad skirt and a blunt, slightly dished top
    const n = 6 + floor(min(16, H * 11)), pr = [[rad * 2.1, -.15], [rad * 1.75, 0], [rad * 1.35, H * .05]], tp = .3 + r() * .45, k = r() * 9, lay = .1 + r() * .12; for (let i = 1; i <= n; i++) { const t = .06 + .94 * i / n, w = lerp(1.12, tp, t ** .8), rim = 1 + lay * (abs(sin(i * 1.27 + k)) - .5) + .1 * noise(i * .9, k, 3); pr.push([rad * w * rim, t * H * .97]); }
    const w = pr[pr.length - 1][0]; pr.push([w * .82, H * .97 + w * .28], [w * .45, H * .97 + w * .44], [.001, H * .97 + w * .4]); lathe(G, x, y, z, pr, H > .5 ? 14 : 9, r, { dir: 1, m: CAL, wob: .13, lean: 1 }); }
  function colm(G, x, y, z, H, rad, r) { const n = 26, pr = [[rad * 2.1, -.2]], k = r() * 9; for (let i = 0; i <= n; i++) { const t = i / n, w = .62 + (t < .5 ? 3.2 : 1.7) * (t - .5) ** 2; pr.push([rad * w * (1 + .13 * (abs(sin(i * 1.13 + k)) - .5) + .16 * noise(i * .5, k, 7)), t * H]); } pr.push([rad * 1.2, H + .25], [rad * 1.2, H + .8]); lathe(G, x, y, z, pr, 18, r, { dir: 1, m: CAL, wob: .13, ao: .9 }); }
  function straws(G, x, y, z, n, sp, r) { for (let i = 0; i < n; i++) { const a = r() * TAU, d = sqrt(r()) * sp, px = x + cos(a) * d, pz = z + sin(a) * d, u = ray(px, y - .7, pz, 0, 1, 0, 2); if (u >= 2) continue; const l = .08 + r() ** 2 * .6; lathe(G, px, y - .7 + u, pz, [[.009, -.05], [.006, l], [.001, l + .003]], 4, r, { dir: -1, m: WHT, ao: .9 }); } }
  const smooth = t => t * t * (3 - 2 * t);
  function curtain(G, x, y, z, ang, len, drop, r) { const n = 56, m = 10, ca = cos(ang), sa = sin(ang), ph = r() * 9, k1 = 2 + r() * 1.5, b = G.p.length / 3, base = []; for (let i = 0; i <= n; i++) { const t = i / n, s = (t - .5) * len, w = (.085 * sin(t * 13 + ph) + .045 * sin(t * 29 + ph * 2)) * min(1, len), px = x + ca * s - sa * w, pz = z + sa * s + ca * w, u = ray(px, y - .5, pz, 0, 1, 0, 1.6); base.push([px, y - .5 + min(u, 1.6) + .05, pz, 0]); }
    let hem = base.map(q => q[1]); for (let p = 0; p < 9; p++) hem = hem.map((v, i) => (hem[max(0, i - 1)] + v * 2 + hem[min(n, i + 1)]) / 4); for (let i = 0; i <= n; i++) { const t = i / n, q = base[i], e = max(0, sin(t * PI)) ** .55, low = hem[i] - drop * e * (.72 + .2 * sin(t * PI * k1 + ph) + .1 * abs(sin(t * PI * 5 + ph * 2))); q[3] = max(.02, min(q[1] - low, drop * 1.5)); if (i && abs(q[1] - base[i - 1][1]) > .35) q[1] = base[i - 1][1] + clamp(q[1] - base[i - 1][1], -.35, .35); }
    for (let sd = 0; sd < 2; sd++) for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) { const q = base[i], t = j / m, q1 = base[min(n, i + 1)], q0 = base[max(0, i - 1)], tx = q1[0] - q0[0], tz = q1[2] - q0[2], l = hypot(tx, tz) || 1, sg = sd ? 1 : -1, w = t * .9, cx = x + ca * (i / n - .5) * len, cz = z + sa * (i / n - .5) * len, th = .012 + .010 * smooth(t); G.p.push(q[0] + (q[0] - cx) * w + sg * tz / l * th, q[1] - q[3] * t, q[2] + (q[2] - cz) * w - sg * tx / l * th); G.n.push(sg * tz / l, 0, -sg * tx / l); const st = .5 + .5 * sin(t * 15 + sin(i * .5) * .5); G.m.push(0, .8 + .5 * st, .7, 0); G.e.push(0, .5 + .5 * t); }
    const W = m + 1, H = (n + 1) * W; for (let sd = 0; sd < 2; sd++) for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { const p = b + sd * H + i * W + j; sd ? G.i.push(p, p + W, p + 1, p + 1, p + W, p + W + 1) : G.i.push(p, p + 1, p + W, p + 1, p + W + 1, p + W); } }
  function gour(G, x, y, z, rad, r) { const h = .09 + rad * .1, ph = r; let k = r(); const s = () => k; lathe(G, x, y, z, [[rad * 1.45, -.12], [rad * 1.22, h * .35], [rad * 1.1, h * .8], [rad * 1.05, h], [rad * 1.01, h], [rad * .96, h * .8], [rad * .8, h * .3], [.001, h * .12]], 26, s, { dir: 1, m: CAL, wob: .06, ao: .85 }); lathe(G, x, y + h * .84, z, [[rad * .985, 0], [.001, .0005]], 26, s, { dir: 1, m: POOL, wob: .06, ao: 1 }); }
  const RED = [0, .75, .8, 0], ROOT = [.55, 0, .1, 0], STON = [0, 0, .75, .35];
  function broom(G, x, y, z, H, r) { const w = .035 + r() * .03, n = 8 + floor(H * 9), k = r() * 9, pr = [[w * 3.2, -.12], [w * 2, .03], [w * 1.3, .1]]; for (let i = 1; i <= n; i++) pr.push([w * (1 + .22 * (abs(sin(i * 1.5 + k)) - .5)), .1 + (H - .1) * i / n]); pr.push([w * .5, H + w * .5], [.001, H + w * .55]); lathe(G, x, y, z, pr, 9, r, { dir: 1, m: CAL, wob: .1 }); }
  function egg(G, x, y, z, w, r) { const h = w * .5; lathe(G, x, y, z, [[w * 1.5, -.1], [w * 1.15, .01], [w, h * .6], [w * .93, h * .9], [w * .8, h], [w * .5, h * .97]], 20, r, { dir: 1, m: WHT, wob: .07, ao: .9 }); lathe(G, x, y, z, [[w * .5, h * .95], [w * .4, h * 1.12], [w * .2, h * 1.24], [.001, h * 1.27]], 16, r, { dir: 1, m: [0, .55, .9, 0], wob: .05, ao: 1 }); }
  function cake(G, x, y, z, w, H, r) { const n = 5 + floor(r() * 4), pr = [[w * 1.6, -.15]]; for (let i = 0; i < n; i++) { const t = i / n, u = w * (1 - t * .62) * (.9 + r() * .2), h = H * t; pr.push([u * .82, h], [u * 1.08, h + H / n * .35], [u * 1.02, h + H / n * .55], [u * .74, h + H / n * .7]); } pr.push([w * .2, H * .98], [.001, H]); lathe(G, x, y, z, pr, 20, r, { dir: 1, m: CAL, wob: .12, ao: .9 }); }
  function carrot(G, x, y, z, L, w, r) { const n = 10, pr = [[w * .7, -.3], [w * .6, 0]], k = .3 + r() * .3; for (let i = 1; i <= n; i++) { const t = i / n, b = exp(-(((t - k) / .24) ** 2)); pr.push([max(.004, w * (.42 * (1 - t) + b * .95) * (1 + .06 * sin(i * 2.7))), t * L]); } lathe(G, x, y, z, pr, 12, r, { dir: -1, m: CAL, wob: .07 }); }
  function shield(G, x, y, z, nx, nz, R0, r) { const b = G.p.length / 3, sg = 30, ti = -.35 - r() * .35, ca = cos(ti), sa = sin(ti), px = -nz, pz = nx, rg = [0, .3, .62, .88, 1, 1], pt = (a, q, u) => { const s = cos(a) * q, v = sin(a) * q; return [x + nx * (R0 * .72 + v * ca) + px * s + nx * -sa * u, y + v * sa + ca * u, z + nz * (R0 * .72 + v * ca) + pz * s + nz * -sa * u]; };
    for (const sd of [1, -1]) for (let i = 0; i < 6; i++) for (let j = 0; j <= sg; j++) { const a = j / sg * TAU, e = R0 * (1 + .05 * sin(a * 3 + x) + .025 * sin(a * 7)), u = sd * (i === 5 ? .012 : .05 + .02 * (1 - rg[i])), p = pt(a, e * rg[i], u); G.p.push(...p); const o = i >= 4 ? .8 : 0, w = i >= 4 ? .5 : 1; G.n.push(nx * (-sa * sd * w + sin(a) * ca * o) + px * cos(a) * o, ca * sd * w + sin(a) * sa * o, nz * (-sa * sd * w + sin(a) * ca * o) + pz * cos(a) * o); G.m.push(0, 1 + .4 * (i % 2), .6, 0); G.e.push(0, i === 5 ? .3 : .85); }
    const W = sg + 1, i0 = G.i.length; for (let s = 0; s < 2; s++) for (let i = 0; i < 5; i++) for (let j = 0; j < sg; j++) { const p = b + s * 6 * W + i * W + j; s ? G.i.push(p, p + W, p + 1, p + 1, p + W, p + W + 1) : G.i.push(p, p + 1, p + W, p + 1, p + W + 1, p + W); }
    for (let t = i0; t < G.i.length; t += 3) { const A = G.i[t] * 3, B = G.i[t + 1] * 3, C = G.i[t + 2] * 3, P0 = G.p, ux = P0[B] - P0[A], uy = P0[B + 1] - P0[A + 1], uz = P0[B + 2] - P0[A + 2], vx = P0[C] - P0[A], vy = P0[C + 1] - P0[A + 1], vz = P0[C + 2] - P0[A + 2]; if ((uy * vz - uz * vy) * G.n[A] + (uz * vx - ux * vz) * G.n[A + 1] + (ux * vy - uy * vx) * G.n[A + 2] < 0) { const s = G.i[t]; G.i[t] = G.i[t + 1]; G.i[t + 1] = s; } }
    for (let i = 0; i < 15; i++) { const a = -PI * .05 + r() * PI * 1.1, p = pt(a, R0 * (.93 + r() * .05), -.05); tite(G, p[0], p[1], p[2], .1 + r() ** 2 * .75, .018 + r() * .025, r); } }
  function needles(G, x, y, z, nx, ny, nz, n, L, r) { for (let i = 0; i < n; i++) { let dx = nx + (r() - .5) * 1.7, dy = ny + (r() - .5) * 1.7, dz = nz + (r() - .5) * 1.7; const l = hypot(dx, dy, dz) || 1, s = L * (.4 + r() * .8); dx *= s / l; dy *= s / l; dz *= s / l; tube(G, [[x, y, z], [x + dx, y + dy, z + dz]], .0042, .0012, [0, 1.7, .3, 0]); if (r() < .5) { const t = .4 + r() * .4; tube(G, [[x + dx * t, y + dy * t, z + dz * t], [x + dx * t + (r() - .5) * s * .5, y + dy * t + (r() - .5) * s * .5, z + dz * t + (r() - .5) * s * .5]], .003, .001, [0, 1.7, .3, 0]); } } }
  function knobs(G, x, y, z, nx, ny, nz, n, sp, r, m, sc) { let ax = abs(ny) < .8 ? -nz : 1, az = abs(ny) < .8 ? nx : 0, l = hypot(ax, az) || 1; ax /= l; az /= l; const bx = ny * az, by = nz * ax - nx * az, bz = -ny * ax; for (let i = 0; i < n; i++) { const u = (r() + r() - 1) * sp, v = (r() + r() - 1) * sp, qx = x + ax * u + bx * v + nx * .35, qy = y + by * v + ny * .35, qz = z + az * u + bz * v + nz * .35, t = ray(qx, qy, qz, -nx, -ny, -nz, .9); if (t >= .9) continue; const s = (.009 + r() ** 2 * .026) * (sc || 1), o = s * .35, cx = qx - nx * t + nx * o, cy = qy - ny * t + ny * o, cz = qz - nz * t + nz * o; ball(G, cx, cy, cz, s, m || CAL, r); if (r() < .5) ball(G, cx + nx * s * 1.3, cy + ny * s * 1.3, cz + nz * s * 1.3, s * .72, m || CAL, r); } }
  function fins(G, x, y, z, nx, nz, r) { const sx = -nz, sz = nx, C = .13, m = [0, .5, .1, 0], N2 = 9, M2 = 6, g = []; for (let i = 0; i <= N2; i++) for (let j = 0; j <= M2; j++) g.push([(i - N2 / 2) * C + (r() - .5) * C * .7, (j - M2 / 2) * C + (r() - .5) * C * .7]); const blade = (a, b) => { const B = G.p.length / 3, d = .07 + r() * .09, dx = b[0] - a[0], dy = b[1] - a[1], l = hypot(dx, dy) || 1, ex = -dy / l, ey = dx / l; for (const s of [1, -1]) for (const [q, e] of [[a, -.12], [b, -.12], [b, d], [a, d]]) { G.p.push(x + sx * (q[0] + ex * s * .004) + nx * e, y + q[1] + ey * s * .004, z + sz * (q[0] + ex * s * .004) + nz * e); G.n.push(sx * ex * s, ey * s, sz * ex * s); G.m.push(...m); G.e.push(0, e < 0 ? .4 : 1); } G.i.push(B, B + 1, B + 2, B, B + 2, B + 3, B + 4, B + 6, B + 5, B + 4, B + 7, B + 6); G.i.push(B + 3, B + 2, B + 6, B + 3, B + 6, B + 7); }; for (let i = 0; i <= N2; i++) for (let j = 0; j <= M2; j++) { const k = i * (M2 + 1) + j; if (i < N2 && r() < .88) blade(g[k], g[k + M2 + 1]); if (j < M2 && r() < .88) blade(g[k], g[k + 1]); } }
  function roots(G, x, y, z, n, L, r, day) { for (let i = 0; i < n; i++) { let px = x + (r() - .5) * .5, py = y + .15, pz = z + (r() - .5) * .5, dx = (r() - .5) * .4, dz = (r() - .5) * .4; const a = [[px, py, pz]], l = L * (.3 + r()), k = 7; for (let j = 0; j < k; j++) { dx += (r() - .5) * .35; dz += (r() - .5) * .35; px += dx * l / k; pz += dz * l / k; py -= l / k; a.push([px, py, pz]); } const w = .003 + r() ** 3 * .013; tube(G, a, w, w * .25, ROOT); } }
  function stone(G, x, y, z, s, r, m) { const f = .5 + r() * .35, pr = []; for (let i = 0; i <= 5; i++) { const a = i / 5 * PI; pr.push([max(.0005, sin(a) * s * (1 + .1 * sin(i * 3 + s * 90))), (1 - cos(a)) * s * f]); } lathe(G, x, y - s * f * .55, z, pr, 8, r, { dir: 1, m: m || STON, wob: .16, ao: .85 }); }
  function terrace(G, x, y, z, dx, dz, r) { for (let i = 0; i < 5; i++) { const n = 3 + floor(r() * 2), o = i * .62; for (let j = 0; j < n; j++) { const s = (j - (n - 1) / 2) * .78 + (r() - .5) * .25, px = x + dx * o - dz * s, pz = z + dz * o + dx * s, t = ray(px, y + 1.2, pz, 0, -1, 0, 2.4); if (t < 2.4 && t > .2) gour(G, px, y + 1.2 - t + (4 - i) * .09, pz, .36 + r() * .16, r); } } }
  function ball(G, x, y, z, s, m, r) { const pr = []; for (let i = 0; i <= 5; i++) { const a = i / 5 * PI; pr.push([max(.0005, sin(a) * s), (1 - cos(a)) * s]); } lathe(G, x, y - s, z, pr, 7, r, { dir: 1, m, wob: .05, ao: .9 }); }
  function tube(G, pts, r0, r1, m) { const b = G.p.length / 3, sg = 5, n = pts.length; for (let i = 0; i < n; i++) { const p = pts[i], q = pts[min(n - 1, i + 1)], o = pts[max(0, i - 1)]; let tx = q[0] - o[0], ty = q[1] - o[1], tz = q[2] - o[2]; const l = hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l; let ax = abs(ty) < .9 ? -tz : 1, ay = 0, az = abs(ty) < .9 ? tx : 0; const d = ax * tx + az * tz; ax -= d * tx; ay = -d * ty; az -= d * tz; const al = hypot(ax, ay, az) || 1; ax /= al; ay /= al; az /= al; const bx = ty * az - tz * ay, by = tz * ax - tx * az, bz = tx * ay - ty * ax, r = lerp(r0, r1, i / (n - 1)); for (let j = 0; j <= sg; j++) { const a = j / sg * TAU, c = cos(a), s = sin(a), nx = ax * c + bx * s, ny = ay * c + by * s, nz = az * c + bz * s; G.p.push(p[0] + nx * r, p[1] + ny * r, p[2] + nz * r); G.n.push(nx, ny, nz); G.m.push(...m); G.e.push(0, .9); } }
    for (let i = 0; i + 1 < n; i++) for (let j = 0; j < sg; j++) { const p = b + i * (sg + 1) + j, q = p + sg + 1; G.i.push(p, p + 1, q, p + 1, q + 1, q); } }

  const JP = [-sin(J1), cos(J1)];
  function decorate(c, G, col) {
    const inC = (x, y, z) => floor(x / CS) === c.i && floor(y / CS) === c.j && floor(z / CS) === c.k;
    // drip points hang along ceiling cracks, with stalagmites straight below
    const drip = (x, y, z, dec, narrow, r, look) => {
      if (r() < .62) { const g = x * JP[0] + z * JP[1], sp = 1.9, k = Math.round(g / sp) * sp - g + (r() - .5) * .12; x += JP[0] * k; z += JP[1] * k; }
      if (field(x, y, z) > -.2) return; const u = ray(x, y, z, 0, 1, 0, 14); if (u >= 14) return; const cy = y + u; if (!inC(x, cy, z) || cy < WT + 1.4) return; normal(x, cy - .06, z, oo); if (oo[1] > -.72) return; const own = E.room || E.pass; if (own && own.ent) return;
      const dn = ray(x, y, z, 0, -1, 0, 14), fy = y - dn, H = cy - fy, q = r(), wetf = water(x, fy + .3, z) > fy - .02; if (H < .55) return;
      const big = min(1.7, H * .5) * dec;
      const roomy = !narrow && !wetf && dn < 14; look = look || 0;
      if (look === 1 && roomy && H > 1.6 && q < .5) { broom(G, x, fy, z, H * (.35 + r() * .5), r); col.push(x, fy, z, .07, H * .6); if (r() < .7) straws(G, x, cy, z, 3, .15, r); return; }          // broomsticks
      if (look === 2 && q < .75) { straws(G, x, cy, z, 8 + floor(r() * 18 * dec), .5, r); return; }                                                         // straw gallery
      if (look === 3 && q < .42) { normal(x, cy - .06, z, oo); needles(G, x, cy, z, oo[0], oo[1], oo[2], 14 + floor(r() * 16), .10 + r() * .1, r); return; }   // aragonite
      if (look === 4 && roomy && H > 1.8 && q < .16) { const w = .22 + r() * .4; cake(G, x, fy, z, w, w * (1.2 + r() * 1.6), r); col.push(x, fy, z, w, w * 1.8); return; } // tiered cakes
      if (look === 4 && q > .55 && H > 1.3) { carrot(G, x, cy, z, .25 + r() * .7 * min(1, H / 3), .05 + r() * .07, r); return; }                              // turnips
      if (look === 5 && roomy && q < .22) { egg(G, x, fy, z, .13 + r() * .2, r); if (r() < .6) tite(G, x, cy, z, .3 + r() * .5, .04, r); return; }              // fried eggs
      if (look === 6 && H > 1.4 && q < .3) { curtain(G, x, cy, z, J1 + (r() < .5 ? 0 : PI / 2) + r() * .3, 1 + r() * 2.2, .35 + r() * .9 * min(1, H / 3), r); return; } // hung with curtains
      if (q < .3) { straws(G, x, cy, z, 3 + floor(r() * 9 * dec), .45, r); return; }
      if (q < .37 && H > 1.5) { curtain(G, x, cy, z, J1 + (r() < .5 ? 0 : PI / 2) + r() * .4, .7 + r() * 1.5, .25 + r() * .6 * min(1, H / 3), r); return; }
      const l = .08 + r() ** 1.8 * big, rad = .018 + l * (.055 + r() * .07);
      if (!narrow && !wetf && dn < 14 && H < 7 && H > 1.3 && r() < .055 * dec) { const w = .1 + H * (.03 + r() * .05); colm(G, x, fy, z, H, w, r); col.push(x, fy, z, w * 1.05, H); return; }
      tite(G, x, cy, z, l, rad, r, 0); if (r() < .5) for (let i = 0; i < 3; i++) { const a = r() * TAU, d = .1 + r() * .35, px = x + cos(a) * d, pz = z + sin(a) * d, v = ray(px, cy - .5, pz, 0, 1, 0, 1.4); if (v < 1.4) tite(G, px, cy - .5 + v, pz, l * (.2 + r() * .5), rad * .6, r, 0); }
      if (!narrow && !wetf && dn < 14 && r() < .5) { normal(x, fy + .06, z, oo); if (oo[1] < .75) return; const h = min(H * .42, .06 + r() ** 1.5 * 1.25 * dec), w = .045 + h * (.07 + r() * .1); mite(G, x, fy, z, h, w, r); if (h > .3) col.push(x, fy, z, w * 1.05, h); }
    };
    for (const s of c.s) {
      if (s.t === 0 && s.p.decor > .04) { const n = floor(s.len / .55); for (let i = 0; i < n; i++) { const r = rng(hash(s.p.id + ':' + Math.round(s.al * 10) + ':' + i) ^ seed); if (r() > s.p.decor * .9) continue; const t = (i + r()) / n, a = s.a, b = s.b, rx = lerp(a.rx, b.rx, t), o = (r() * 2 - 1) * rx * .85, ux = (b.x - a.x) / s.len, uz = (b.z - a.z) / s.len; drip(lerp(a.x, b.x, t) - uz * o, lerp(a.y, b.y, t) + .1, lerp(a.z, b.z, t) + ux * o, s.p.decor, rx < 1.5 || abs(o) < .55, r, s.p.look); } }
      if (s.t === 2) { const m = s.r, n = floor(m.a * m.b * 2.6 * m.decor); for (let i = 0; i < n; i++) { const r = rng(hash('r' + m.id + ':' + i) ^ seed), a = r() * TAU, d = sqrt(r()) * .95, lx = cos(a) * d * m.a, lz = sin(a) * d * m.b; drip(m.x + lx * m.c - lz * m.s, m.f + m.h * (.35 + .1 * (1 - d)), m.z + lx * m.s + lz * m.c, m.decor, abs(lz) < .8, r, m.look); } }
    }
    for (const s of c.s) if (s.t === 0) { const p = s.p, a = s.a, b = s.b, at = t => [lerp(a.x, b.x, t), lerp(a.y, b.y, t), lerp(a.z, b.z, t)], R3 = k => rng(hash(p.id + k + Math.round(s.al * 10)) ^ seed);
      if (p.river || p.stream) { const r = R3('c'), n = p.river ? 26 : 34; for (let i = 0; i < n; i++) { const t = r(), rx = lerp(a.rx, b.rx, t), o = (r() * 2 - 1) * (p.river ? rx * .95 : 1), ux = (b.x - a.x) / s.len, uz = (b.z - a.z) / s.len, q = at(t), x = q[0] - uz * o, z = q[2] + ux * o, sz = .035 + r() ** 3 * .2, y0 = lerp(a.f, b.f, t) + (p.river ? 2.4 : .9); if (field(x, y0, z) > -.1) continue; const h = y0 - ray(x, y0, z, 0, -1, 0, 5); if (inC(x, h, z)) stone(G, x, h + sz * .25, z, sz, r); } }
      if (!p.ent) { const r = R3('w'), n = p.look === 0 || p.look === 3 ? 3 : 1; for (let i = 0; i < n; i++) { if (r() > .55) continue; const q = at(r()), an = r() * TAU, dx = cos(an), dz = sin(an), t = ray(q[0], q[1], q[2], dx, 0, dz, 6); if (t >= 6 || t < .3) continue; const x = q[0] + dx * t, z = q[2] + dz * t; if (!inC(x, q[1], z) || q[1] < WT + .5) continue; normal(x - dx * .06, q[1], z - dz * .06, oo); if (abs(oo[1]) > .7) continue; const N = [oo[0], oo[1], oo[2]]; if (p.look === 3) { for (let j = 0; j < 5; j++) needles(G, x - N[2] * (r() - .5) * .5, q[1] + (r() - .5) * .4, z + N[0] * (r() - .5) * .5, N[0], N[1], N[2], 9, .07, r); } else knobs(G, x, q[1], z, N[0], N[1], N[2], 26 + floor(r() * 30), .32, r, p.look === 4 ? RED : CAL); } }
      if (p.ent || p.lvl === 0 && a.y > -17) { const r = R3('t'); for (let i = 0; i < (p.ent ? 3 : 1); i++) { if (r() > .6) continue; const q = at(r()), u = ray(q[0], q[1], q[2], 0, 1, 0, 6); if (u < 6 && q[1] + u > -13 && inC(q[0], q[1] + u, q[2])) roots(G, q[0], q[1] + u, q[2], 9 + floor(r() * 12), .5 + r() * .9, r); } } }
    for (const s of c.s) if (s.t === 2 && s.r.lake) { const m = s.r, r = rng(seed ^ 0x77); for (let i = 0; i < 46; i++) { const an = r() * TAU, dx = cos(an), dz = sin(an), y = WT + .02 + (r() - .5) * .07, t = ray(m.x, y + .3, m.z, dx, 0, dz, 30); if (t >= 30) continue; const x = m.x + dx * t, z = m.z + dz * t; if (inC(x, y, z)) { normal(x - dx * .08, y + .2, z - dz * .08, oo); const N = [oo[0], oo[1], oo[2]]; if (abs(N[1]) < .75) knobs(G, x, y, z, N[0], N[1], N[2], 22, .3, r, WHT); } } }
    // rubble below breakdown
    for (const s of c.s) if (s.t === 2 && s.r.bd) { const m = s.r, n = floor(m.a * m.b * .7); for (let i = 0; i < n; i++) { const r = rng(hash('u' + m.id + ':' + i) ^ seed), a = r() * TAU, d = sqrt(r()) * .9, lx = cos(a) * d * m.a, lz = sin(a) * d * m.b, x = m.x + lx * m.c - lz * m.s, z = m.z + lx * m.s + lz * m.c, y = m.f + 2.6; if (field(x, y, z) > -.2) continue; const h = y - ray(x, y, z, 0, -1, 0, 6); if (!inC(x, h, z)) continue; const w = .06 + r() * .17; lathe(G, x, h - w * .3, z, [[w * .7, 0], [w * (.9 + r() * .3), w * (.2 + r() * .3)], [w * (.6 + r() * .4), w * (.7 + r() * .3)], [w * .25, w * (.95 + r() * .15)], [.001, w]], 6, r, { dir: 1, m: [.05, 0, .15, 0], wob: .3, ao: .8 }); } }
    // showpieces for the logbook
    for (const f of c.d) { const r = rng(seed ^ (f.id * 7919 + 13)), { x, y, z, nx, ny, nz } = f, sx = -nz, sz = nx; // sideways along a wall
      const on = (a, b, o) => [x + sx * a + nx * o, y + b + ny * o, z + sz * a + nz * o];
      if (f.type === 'straws') straws(G, x, y, z, 70, .9, r);
      else if (f.type === 'column') { const H = ray(x, y + .3, z, 0, 1, 0, 14) + .3, w = clamp(H * .075, .22, .6); colm(G, x, y, z, H, w, r); col.push(x, y, z, w, H); for (let i = 0; i < 6; i++) { const a = r() * TAU, d = w + .3 + r() * .7; mite(G, x + cos(a) * d, y - .05, z + sin(a) * d, .2 + r() * .6, .07 + r() * .06, r); } }
      else if (f.type === 'shield') { shield(G, x - nx * .05, y + .25, z - nz * .05, nx, nz, .55 + r() * .5, r); if (r() < .7) shield(G, x - nz * .9, y - .1, z + nx * .9, nx, nz, .35 + r() * .2, r); }
      else if (f.type === 'vermic') for (let i = 0; i < 60; i++) { let u = (r() + r() - 1) * .8, v = (r() + r() - 1) * .5, an = r() * TAU; const q = [on(u, v, .0)]; for (let j = 0; j < 7; j++) { an += (r() - .5) * 2; u += cos(an) * .022; v += sin(an) * .022; const p = on(u, v, .3), t = ray(p[0], p[1], p[2], -nx, -ny, -nz, .8); q.push([p[0] - nx * t, p[1] - ny * t, p[2] - nz * t]); } q.shift(); tube(G, q, .0055, .004, [1, 0, .1, 0]); }
      else if (f.type === 'boxwork') fins(G, x, y, z, nx, nz, r);
      else if (f.type === 'frostwork') { for (let i = 0; i < 16; i++) { const p = on((r() - .5) * .9, (r() - .5) * .6, -.01); needles(G, p[0], p[1], p[2], nx, ny, nz, 16, .09 + r() * .08, r); } }
      else if (f.type === 'eggs') { egg(G, x, y, z, .24, r); for (let i = 0; i < 5; i++) { const a = r() * TAU, d = .45 + r() * .5; egg(G, x + cos(a) * d, y - .02, z + sin(a) * d, .08 + r() * .1, r); } }
      else if (f.type === 'terrace') { const a = r() * TAU; terrace(G, x, y, z, cos(a), sin(a), r); }
      else if (f.type === 'pothole') { lathe(G, x, y - .02, z, [[.62, -.1], [.52, .06], [.44, .075], [.40, .04], [.37, -.02]], 24, r, { dir: 1, m: [0, 0, 1, 1], wob: .06, ao: .9 }); lathe(G, x, y - .02, z, [[.40, .035], [.001, .034]], 24, r, { dir: 1, m: POOL, wob: .06, ao: 1 }); for (let i = 0; i < 6; i++) { const a = r() * TAU, d = r() * .25; stone(G, x + cos(a) * d, y + .04, z + sin(a) * d, .04 + r() * .05, r); } }
      else if (f.type === 'moonmilk') { for (let i = 0; i < 5; i++) { const p = on((r() - .5) * .8, (r() - .5) * .5, 0); knobs(G, p[0], p[1], p[2], nx, ny, nz, 110, .2, r, [0, 1.65, 0, 0], .62); } }
      else if (f.type === 'cricket') for (let i = 0; i < 13; i++) { const p = on((r() - .5) * .9, (r() - .5) * .7, .022), an = r() * TAU, u = cos(an), v = sin(an), m = [.4, 0, .5, 0], P2 = (a, b, o) => [p[0] + sx * (u * a - v * b) + nx * o, p[1] + v * a + u * b, p[2] + sz * (u * a - v * b) + nz * o]; tube(G, [P2(-.013, 0, 0), P2(0, 0, .007), P2(.014, 0, 0)], .005, .004, m); for (const s of [1, -1]) { tube(G, [P2(-.004, s * .003, 0), P2(-.012, s * .018, .017), P2(-.03, s * .024, -.02)], .0014, .0007, m); tube(G, [P2(.006, s * .003, 0), P2(.012, s * .016, .008), P2(.02, s * .024, -.02)], .001, .0006, m); tube(G, [P2(.014, s * .002, 0), P2(.045, s * .018, .012), P2(.075, s * .034, .004)], .0006, .0003, m); } }
      else if (f.type === 'drapery') for (let i = 0; i < 3; i++) curtain(G, x + JP[0] * (i - 1) * .4, y, z + JP[1] * (i - 1) * .4, J1 + (r() - .5) * .3, 2.2, .9 - i * .15, r);
      else if (f.type === 'rimstone') { gour(G, x, y + .02, z, .85, r); for (let i = 0; i < 6; i++) { const a = i / 6 * TAU + r() * .5; const px = x + cos(a) * 1.62, pz = z + sin(a) * 1.62, d = ray(px, y + .7, pz, 0, -1, 0, 2); if (d < 1.4 && d > .3) gour(G, px, y + .7 - d, pz, .3 + r() * .22, r); } }
      else if (f.type === 'pearls') { gour(G, x, y, z, .42, r); for (let i = 0; i < 26; i++) { const a = r() * TAU, d = sqrt(r()) * .33, s = .013 + r() * .022; ball(G, x + cos(a) * d, y + .13 + s * .6, z + sin(a) * d, s, WHT, r); } }
      else if (f.type === 'helictite') for (let i = 0; i < 34; i++) { const p = on((r() - .5) * .9, (r() - .5) * .6, -.03), a = [p]; let dx = nx, dy = ny, dz = nz, q = p; for (let j = 0; j < 7; j++) { dx += (r() - .5) * 1.1; dy += (r() - .5) * 1.1; dz += (r() - .5) * 1.1; const l = hypot(dx, dy, dz) || 1, s = .035; q = [q[0] + dx / l * s, q[1] + dy / l * s, q[2] + dz / l * s]; a.push(q); } tube(G, a, .008, .002, WHT); }
      else if (f.type === 'popcorn') for (let i = 0; i < 190; i++) { const p = on((r() + r() - 1) * .55, (r() + r() - 1) * .36, .005 + r() * .025); ball(G, p[0], p[1], p[2], .012 + r() * .03, CAL, r); }
      else if (f.type === 'gypsum') for (let i = 0; i < 7; i++) { const c0 = on((r() - .5) * .6, (r() - .5) * .4, 0); for (let j = 0; j < 9; j++) { const a = j / 9 * TAU, pts = []; for (let t = 0; t < 6; t++) { const u = t / 5, o = .1 * sin(u * 2.2), s = .1 * u * u + .02 * u; pts.push([c0[0] + nx * o + sx * cos(a) * s, c0[1] + ny * o + sin(a) * s, c0[2] + nz * o + sz * cos(a) * s]); } tube(G, pts, .011, .004, WHT); } }
      else if (f.type === 'spar') for (let i = 0; i < 46; i++) { const p = on((r() - .5) * 1.1, (r() - .5) * .8, -.04), l = .08 + r() * .2, dx = nx + (r() - .5) * 1.1, dy = ny + (r() - .5) * 1.1, dz = nz + (r() - .5) * 1.1; tube(G, [p, [p[0] + dx * l * .75, p[1] + dy * l * .75, p[2] + dz * l * .75], [p[0] + dx * l, p[1] + dy * l, p[2] + dz * l]], .035 + r() * .02, .001, [0, 1.7, 1, 0]); }
      else if (f.type === 'fossil') for (let i = 0; i < 26; i++) { const p = on((r() - .5) * .7, (r() - .5) * .45, .012), an = r() * PI; if (r() < .6) for (let j = 0; j < 2 + r() * 5; j++) { const d = j * .019; ball(G, p[0] + sx * cos(an) * d, p[1] + sin(an) * d, p[2] + sz * cos(an) * d, .011, [0, .75, .1, 0], r); } else { const pts = []; for (let j = 0; j < 9; j++) { const a = j / 8 * 4.5 + an, s = .008 + j * .005; pts.push([p[0] + sx * cos(a) * s, p[1] + sin(a) * s, p[2] + sz * cos(a) * s]); } tube(G, pts, .006, .009, [0, .75, .1, 0]); } }
      else if (f.type === 'bones') { for (let i = 0; i < 9; i++) { const a = r() * TAU, l = .12 + r() * .2, px = x + (r() - .5) * .9, pz = z + (r() - .5) * .9, py = y + .03; tube(G, [[px, py, pz], [px + cos(a) * l * .1, py, pz + sin(a) * l * .1], [px + cos(a) * l * .9, py, pz + sin(a) * l * .9], [px + cos(a) * l, py, pz + sin(a) * l]], .024, .02, BONE); ball(G, px, py, pz, .034, BONE, r); ball(G, px + cos(a) * l, py, pz + sin(a) * l, .03, BONE, r); } ball(G, x, y + .1, z, .13, BONE, r); ball(G, x + .13, y + .07, z, .075, BONE, r); }
      else if (f.type === 'flowstone') for (let i = 0; i < 9; i++) { const a = (i - 4) * .16, p = on(a, .5 - abs(a) * .5, -.12); lathe(G, p[0], p[1], p[2], [[.03, 0], [.13, .06], [.17, .3], [.15, .5], [.21, .7], [.19, .95], [.26, 1.2], [.3, 1.6]], 9, r, { dir: -1, m: CAL, wob: .12, ao: .85 }); }
    }
  }

  const box = nodes.reduce((b, n) => [min(b[0], n.x), max(b[1], n.x), min(b[2], n.z), max(b[3], n.z), min(b[4], n.y)], [0, 0, 0, 0, 0]);
  return { seed: seedStr, pattern, mazeKinds, dipAz, dip, J1, J2, flow, L, WT, P, rooms, shafts, streams, nodes, adj, total, finds, grid, key, CS, land, field, E, normal, ray, water, build, ent, box, sumps, DOL, rivers, current, sky, backs, src, haz, size: BIG ? 2 : 1 };
}
if (typeof module !== 'undefined') module.exports = CaveCore;
