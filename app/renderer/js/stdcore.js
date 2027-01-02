// osu!standard maps and replays, judged the way osu!stable does it.
// parse()  reads a .osu file into circles, sliders (with their paths, ticks, repeats and the
//          legacy "slider end" 36 ms early) and spinners, with stacking and the HR/EZ changes.
// judge()  replays the cursor and key frames of a replay against that map: which press hit which
//          object, how early or late, where the cursor was, and the 300/100/50/miss counts and
//          max combo that osu!stable would show.
// heat()   turns the hits into heatmap points (cursor offset in units of the circle radius).
// readOsr() reads an osu!standard .osr: header (counts, combo, mods) and absolute-time frames.
// Everything here is plain functions on plain data: no DOM, no dependencies.
(function (root) {
  "use strict";

  const MOD = { EZ: 2, HD: 8, HR: 16, DT: 64, RX: 128, HT: 256, NC: 512, FL: 1024, AP: 8192 };
  const FOLLOW = 2.4;              // follow circle, as a multiple of the circle radius
  const LAST_TICK_OFFSET = 36;     // stable judges the slider end this much early
  const STACK_DISTANCE = 3;        // objects closer than this (osu!px) stack
  // Early presses: osu!stable (and lazer, copying it) gives a miss for a press that lands on a circle
  // up to 400 ms early but outside the 50 window. Earlier than that the press does nothing.
  const EARLY_MISS = 400;
  const MAX_SPIN = 477 / 60000 * Math.PI * 2; // stable caps spinning at 477 rpm (radians per ms)

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const range = (d, lo, mid, hi) => d > 5 ? mid + (hi - mid) * (d - 5) / 5 : d < 5 ? mid - (mid - lo) * (5 - d) / 5 : mid;

  // ---------------------------------------------------------------- .osu reading

  function sections(text) {
    const out = {};
    let cur = "";
    for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("//")) continue;
      const head = /^\[(.+)]$/.exec(line);
      if (head) { cur = head[1].toLowerCase(); out[cur] = out[cur] || []; continue; }
      if (cur) out[cur].push(line);
    }
    return out;
  }
  function props(lines) {
    const o = {};
    for (const l of lines || []) { const i = l.indexOf(":"); if (i > 0) o[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
    return o;
  }

  // Timing points: red lines carry the beat length, green lines the slider velocity. At equal times
  // the red line comes first so a green line at the same moment still applies (as osu! does).
  function timingPoints(lines) {
    const pts = [];
    for (const l of lines || []) {
      const f = l.split(",");
      if (f.length < 2) continue;
      const t = +f[0], b = +f[1];
      if (!isFinite(t) || !isFinite(b)) continue;
      const red = f.length > 6 ? f[6].trim() !== "0" : true;
      pts.push({ t, b, red: red && b > 0 });
    }
    pts.sort((a, c) => a.t - c.t || (c.red ? 1 : 0) - (a.red ? 1 : 0));
    return pts;
  }
  function timingAt(pts, t) {
    let beat = 0, sv = 1;
    const firstRed = pts.find(p => p.red);
    if (firstRed) beat = firstRed.b;
    for (const p of pts) {
      if (p.t > t) break;
      if (p.red) { beat = p.b; sv = 1; }
      else sv = p.b < 0 ? clamp(-100 / p.b, 0.1, 10) : 1;
    }
    return { beat: clamp(beat || 500, 6, 60000), sv };
  }

  // ---------------------------------------------------------------- slider curves

  function bezier(pts) {
    // evaluate with de Casteljau at enough steps to be smooth (~1 step per 2 px of control polygon)
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    const steps = clamp(Math.ceil(len / 2), 2, 2000), out = [], n = pts.length, tmp = new Array(n);
    for (let s = 0; s <= steps; s++) {
      const u = s / steps;
      for (let i = 0; i < n; i++) tmp[i] = [pts[i][0], pts[i][1]];
      for (let k = n - 1; k > 0; k--) for (let i = 0; i < k; i++) {
        tmp[i][0] += (tmp[i + 1][0] - tmp[i][0]) * u;
        tmp[i][1] += (tmp[i + 1][1] - tmp[i][1]) * u;
      }
      out.push(tmp[0]);
    }
    return out;
  }
  function bezierSegments(pts) {
    // a repeated point ("red anchor") ends one bezier and starts the next
    const out = [];
    let start = 0;
    for (let i = 1; i <= pts.length; i++) {
      if (i === pts.length || (pts[i][0] === pts[i - 1][0] && pts[i][1] === pts[i - 1][1])) {
        const seg = pts.slice(start, i);
        if (seg.length > 1) { const b = bezier(seg); if (out.length) b.shift(); out.push(...b); }
        else if (seg.length === 1 && !out.length) out.push(seg[0]);
        start = i;
      }
    }
    return out;
  }
  function perfect(pts) {
    const [a, b, c] = pts;
    const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
    if (Math.abs(d) < 1e-3) return null; // collinear: caller falls back to bezier
    const aS = a[0] * a[0] + a[1] * a[1], bS = b[0] * b[0] + b[1] * b[1], cS = c[0] * c[0] + c[1] * c[1];
    const cx = (aS * (b[1] - c[1]) + bS * (c[1] - a[1]) + cS * (a[1] - b[1])) / d;
    const cy = (aS * (c[0] - b[0]) + bS * (a[0] - c[0]) + cS * (b[0] - a[0])) / d;
    const r = Math.hypot(a[0] - cx, a[1] - cy);
    if (!isFinite(r) || r > 1e5) return null;
    const t0 = Math.atan2(a[1] - cy, a[0] - cx);
    let t1 = Math.atan2(c[1] - cy, c[0] - cx);
    // go round the way that passes through the middle point
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (cross < 0) { while (t1 > t0) t1 -= 2 * Math.PI; } else { while (t1 < t0) t1 += 2 * Math.PI; }
    const steps = clamp(Math.ceil(Math.abs(t1 - t0) * r / 2), 2, 2000), out = [];
    for (let s = 0; s <= steps; s++) { const t = t0 + (t1 - t0) * s / steps; out.push([cx + Math.cos(t) * r, cy + Math.sin(t) * r]); }
    return out;
  }
  function catmull(pts) {
    const out = [], n = pts.length;
    for (let i = 0; i < n - 1; i++) {
      const v1 = i > 0 ? pts[i - 1] : pts[i], v2 = pts[i], v3 = pts[i + 1];
      const v4 = i < n - 2 ? pts[i + 2] : [2 * v3[0] - v2[0], 2 * v3[1] - v2[1]];
      for (let c = 0; c <= 50; c++) {
        if (c === 0 && out.length) continue;
        const t = c / 50, t2 = t * t, t3 = t2 * t, p = [0, 0];
        for (let k = 0; k < 2; k++) p[k] = 0.5 * (2 * v2[k] + (-v1[k] + v3[k]) * t + (2 * v1[k] - 5 * v2[k] + 4 * v3[k] - v4[k]) * t2 + (-v1[k] + 3 * v2[k] - 3 * v3[k] + v4[k]) * t3);
        out.push(p);
      }
    }
    return out;
  }

  // The curve, cut or stretched to the map's pixel length, with cumulative distances for lookups.
  function buildCurve(type, pts, length) {
    let raw;
    if (type === "L") raw = pts.slice();
    else if (type === "P" && pts.length === 3) raw = perfect(pts) || bezierSegments(pts);
    else if (type === "C") raw = catmull(pts);
    else raw = bezierSegments(pts);
    const clean = [raw[0]];
    for (let i = 1; i < raw.length; i++) { const p = raw[i], q = clean[clean.length - 1]; if (p[0] !== q[0] || p[1] !== q[1]) clean.push(p); }
    const xs = [clean[0][0]], ys = [clean[0][1]], ds = [0];
    let total = 0;
    for (let i = 1; i < clean.length; i++) {
      const seg = Math.hypot(clean[i][0] - clean[i - 1][0], clean[i][1] - clean[i - 1][1]);
      if (length > 0 && total + seg >= length) {
        const f = (length - total) / seg;
        xs.push(clean[i - 1][0] + (clean[i][0] - clean[i - 1][0]) * f);
        ys.push(clean[i - 1][1] + (clean[i][1] - clean[i - 1][1]) * f);
        total = length; ds.push(total);
        return { xs, ys, ds, len: total };
      }
      total += seg; xs.push(clean[i][0]); ys.push(clean[i][1]); ds.push(total);
    }
    if (length > 0 && total < length && xs.length > 1) {
      // too short: osu! carries the last segment on in a straight line
      const n = xs.length, dx = xs[n - 1] - xs[n - 2], dy = ys[n - 1] - ys[n - 2], l = Math.hypot(dx, dy) || 1;
      xs.push(xs[n - 1] + dx / l * (length - total)); ys.push(ys[n - 1] + dy / l * (length - total)); ds.push(length);
      total = length;
    }
    return { xs, ys, ds, len: total };
  }
  function curveAt(c, d) {
    const { xs, ys, ds } = c, n = ds.length;
    if (n === 1 || d <= 0) return [xs[0], ys[0]];
    if (d >= ds[n - 1]) return [xs[n - 1], ys[n - 1]];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ds[m] <= d) lo = m; else hi = m; }
    const f = (d - ds[lo]) / ((ds[hi] - ds[lo]) || 1);
    return [xs[lo] + (xs[hi] - xs[lo]) * f, ys[lo] + (ys[hi] - ys[lo]) * f];
  }
  // where the ball is at a time (taking repeats into account); after parse() the curve is in play
  // space (stacked, HR-flipped)
  function ballAt(o, t) {
    let p = (t - o.t) / o.duration;
    p = clamp(p, 0, o.slides);
    let span = Math.floor(p);
    if (span >= o.slides) span = o.slides - 1;
    let f = p - span;
    if (span % 2 === 1) f = 1 - f;
    return curveAt(o.curve, f * o.length);
  }

  // ---------------------------------------------------------------- stacking

  function endPos(o) { return o.kind === "slider" ? o.endXY : [o.x, o.y]; }
  const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < STACK_DISTANCE;

  // osu!stable's stacking for beatmap version >= 6 (lazer's OsuBeatmapProcessor.applyStacking)
  function stackNew(objs, preempt, leniency) {
    const count = objs.length, threshold = preempt * leniency;
    for (let i = count - 1; i > 0; i--) {
      let n = i, oi = objs[i];
      if (oi.stack !== 0 || oi.kind === "spinner") continue;
      if (oi.kind === "circle") {
        while (--n >= 0) {
          const on = objs[n];
          if (on.kind === "spinner") continue;
          if (oi.t - on.end > threshold) break;
          if (on.kind === "slider" && near(endPos(on), [oi.x, oi.y])) {
            const offset = oi.stack - on.stack + 1;
            for (let j = n + 1; j <= i; j++) if (near(endPos(on), [objs[j].x, objs[j].y])) objs[j].stack -= offset;
            break;
          }
          if (near([on.x, on.y], [oi.x, oi.y])) { on.stack = oi.stack + 1; oi = on; }
        }
      } else if (oi.kind === "slider") {
        while (--n >= 0) {
          const on = objs[n];
          if (on.kind === "spinner") continue;
          if (oi.t - on.t > threshold) break;
          if (near(endPos(on), [oi.x, oi.y])) { on.stack = oi.stack + 1; oi = on; }
        }
      }
    }
  }
  // the pre-v6 algorithm
  function stackOld(objs, preempt, leniency) {
    const threshold = preempt * leniency;
    for (let i = 0; i < objs.length; i++) {
      const cur = objs[i];
      if (cur.stack !== 0 && cur.kind !== "slider") continue;
      let start = cur.end, sliderStack = 0;
      for (let j = i + 1; j < objs.length; j++) {
        if (objs[j].t - threshold > start) break;
        const p2 = endPos(cur);
        if (near([objs[j].x, objs[j].y], [cur.x, cur.y])) { cur.stack++; start = objs[j].end; }
        else if (near([objs[j].x, objs[j].y], p2)) { sliderStack++; objs[j].stack -= sliderStack; start = objs[j].end; }
      }
    }
  }

  // ---------------------------------------------------------------- parse

  function parse(text, opts) {
    opts = opts || {};
    const S = sections(String(text || ""));
    const gen = props(S.general), meta = props(S.metadata), diff = props(S.difficulty);
    if ((+gen.Mode || 0) !== 0) return null;
    const verM = /osu file format v(\d+)/.exec(text), version = verM ? +verM[1] : 14;
    let cs = +diff.CircleSize, od = +diff.OverallDifficulty, hp = +diff.HPDrainRate;
    let ar = diff.ApproachRate != null ? +diff.ApproachRate : od;
    if (!isFinite(cs)) cs = 5; if (!isFinite(od)) od = 5; if (!isFinite(hp)) hp = 5; if (!isFinite(ar)) ar = od;
    if (opts.hr) { cs = Math.min(10, cs * 1.3); ar = Math.min(10, ar * 1.4); od = Math.min(10, od * 1.4); hp = Math.min(10, hp * 1.4); }
    if (opts.ez) { cs *= 0.5; ar *= 0.5; od *= 0.5; hp *= 0.5; }
    const radius = 54.4 - 4.48 * cs;
    const preempt = range(ar, 1800, 1200, 450), fadeIn = range(ar, 1200, 800, 300);
    const windows = { 300: 80 - 6 * od, 100: 140 - 8 * od, 50: 200 - 10 * od };
    const sliderMultiplier = +diff.SliderMultiplier || 1.4, tickRate = +diff.SliderTickRate || 1;
    const stackLeniency = gen.StackLeniency != null && isFinite(+gen.StackLeniency) ? +gen.StackLeniency : 0.7;
    const tps = timingPoints(S.timingpoints);
    const colourCount = Math.max(1, (S.colours || []).filter(l => /^Combo\d+/i.test(l)).length || 4);
    const colours = (S.colours || []).filter(l => /^Combo\d+/i.test(l)).map(l => l.split(":")[1].split(",").map(Number));

    const objs = [];
    let combo = 0, colour = -1, afterSpinner = false;
    for (const line of S.hitobjects || []) {
      const f = line.split(",");
      if (f.length < 4) continue;
      const x = +f[0], y = +f[1], t = +f[2], type = +f[3];
      if (![x, y, t, type].every(isFinite)) continue;
      const kind = type & 2 ? "slider" : type & 8 ? "spinner" : type & 1 ? "circle" : null;
      if (!kind) continue;
      const newCombo = !objs.length || !!(type & 4) || afterSpinner;
      if (kind !== "spinner") {
        if (newCombo) { colour += 1 + ((type >> 4) & 7); combo = 0; }
        combo++;
      }
      afterSpinner = kind === "spinner";
      const o = { i: objs.length, kind, t, end: t, x, y, combo: kind === "spinner" ? 0 : combo, comboColour: Math.max(0, colour) % colourCount, colourIndex: Math.max(0, colour), newCombo, stack: 0 };
      if (kind === "spinner") { o.end = Math.max(t, +f[5] || t); o.x = 256; o.y = 192; }
      if (kind === "slider") {
        const parts = (f[5] || "").split("|"), ctype = (parts[0] || "B").toUpperCase();
        const pts = [[x, y]];
        for (const p of parts.slice(1)) { const q = p.split(":"); if (q.length >= 2 && isFinite(+q[0]) && isFinite(+q[1])) pts.push([+q[0], +q[1]]); }
        o.slides = Math.max(1, +f[6] || 1);
        const pixelLength = +f[7];
        o.curve = pts.length > 1 ? buildCurve(ctype, pts, pixelLength > 0 ? pixelLength : 0) : { xs: [x], ys: [y], ds: [0], len: 0 };
        // osu! times the slider from the length written in the map, even when the curve can't
        // be drawn that long (a slider with no control points still lasts its length)
        o.length = pixelLength > 0 ? pixelLength : o.curve.len;
        const tp = timingAt(tps, t);
        const scoringDistance = 100 * sliderMultiplier * tp.sv;
        const velocity = scoringDistance / tp.beat;
        o.duration = o.length > 0 ? o.length / velocity : 0;
        o.end = t + o.duration * o.slides;
        o.endXY = ballAt(o, o.end);
        const tickDistance = clamp(scoringDistance / tickRate * (version < 8 ? 1 / tp.sv : 1), 0, o.length || 0);
        o._tickDistance = tickDistance; o._velocity = velocity;
      }
      objs.push(o);
    }
    if (!objs.length) return null;

    // Stacking works out stack heights on the map's own positions (with the modded AR). The offset
    // is then applied after the HR flip, so stacks still go up-left on screen under HR: checked on
    // the HR plays, where flipping the offset too loses hits on stacked slider chains.
    if (version >= 6) stackNew(objs, preempt, stackLeniency); else stackOld(objs, preempt, stackLeniency);
    const hrFlip = !!opts.hr, off = radius / 10;

    const mapY = y => hrFlip ? 384 - y : y;
    for (const o of objs) {
      const s = o.kind === "spinner" ? 0 : o.stack * off;
      const tx = px => px - s, ty = py => mapY(py) - s;
      o.x = tx(o.x); o.y = ty(o.y);
      if (o.kind !== "slider") { delete o.stack; continue; }
      // move the curve into play space (stacked, flipped) once, so every lookup below is direct
      const c = o.curve;
      for (let k = 0; k < c.xs.length; k++) { c.xs[k] = tx(c.xs[k]); c.ys[k] = ty(c.ys[k]); }
      o.path = [];
      const step = 5, n = Math.max(1, Math.ceil(c.len / step));
      for (let k = 0; k <= n; k++) { const p = curveAt(c, c.len * k / n); o.path.push([Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]); }
      // ticks, repeats and the legacy tail (lazer's SliderEventGenerator)
      const len = o.length, td = o._tickDistance, minFromEnd = o._velocity * 10;
      o.ticks = []; o.repeats = [];
      for (let span = 0; span < o.slides; span++) {
        const spanStart = o.t + span * o.duration, rev = span % 2 === 1, list = [];
        if (td > 0 && len > 0) for (let d = td; d <= len; d += td) {
          if (d >= len - minFromEnd) break;
          const prog = d / len, tp = rev ? 1 - prog : prog, p = curveAt(c, prog * len);
          list.push({ t: spanStart + tp * o.duration, x: p[0], y: p[1] });
        }
        if (rev) list.reverse();
        o.ticks.push(...list);
        if (span < o.slides - 1) { const p = ballAt(o, spanStart + o.duration); o.repeats.push({ t: spanStart + o.duration, x: p[0], y: p[1] }); }
      }
      const total = o.end - o.t, finalStart = o.t + (o.slides - 1) * o.duration;
      const tailT = Math.max(o.t + total / 2, finalStart + o.duration - LAST_TICK_OFFSET);
      const tp = ballAt(o, tailT);
      o.tail = { t: tailT, x: tp[0], y: tp[1] };
      const ep = ballAt(o, o.end); o.endXY = ep;
      delete o._tickDistance; delete o._velocity; delete o.stack;
    }
    // curve stays on the object (non-enumerable) so judge() can find the ball exactly
    for (const o of objs) if (o.curve) Object.defineProperty(o, "curve", { value: o.curve, enumerable: false, writable: true });

    const breaks = [];
    for (const l of S.events || []) {
      const f = l.split(",");
      if ((f[0] === "2" || f[0] === "Break") && isFinite(+f[1]) && isFinite(+f[2])) breaks.push({ from: +f[1], to: +f[2] });
    }
    const last = objs.reduce((m, o) => Math.max(m, o.end), 0);
    return {
      title: meta.Title || "", artist: meta.Artist || "", version: meta.Version || "", creator: meta.Creator || "", md5: null,
      cs, ar, od, hp, radius, preempt, fadeIn, windows, sliderMultiplier, tickRate, objects: objs,
      stackLeniency, breaks, length: last - objs[0].t, formatVersion: version, colours, hr: hrFlip,
    };
  }

  // ---------------------------------------------------------------- judge

  function keyName(bit) { return bit === 4 ? "K1" : bit === 8 ? "K2" : bit === 1 ? "M1" : "M2"; }
  function held(k) { return (k & 15) !== 0; }

  // index of the last frame at or before t (or -1)
  function frameAt(T, t) {
    let lo = 0, hi = T.length - 1, r = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (T[m] <= t) { r = m; lo = m + 1; } else hi = m - 1; }
    return r;
  }

  function judge(map, frames, opts) {
    opts = opts || {};
    const objs = map.objects, R = map.radius, W = map.windows, n = frames.length;
    const T = new Float64Array(n), X = new Float64Array(n), Y = new Float64Array(n), K = new Uint8Array(n);
    let lastT = -Infinity;
    for (let i = 0; i < n; i++) {
      const f = frames[i];
      lastT = Math.max(lastT, f.t); T[i] = lastT; X[i] = f.x; Y[i] = f.y; K[i] = f.keys & 15;
    }
    // Relax (mod 128): the player only aims, osu! clicks. It presses when the cursor is over the next
    // circle and the time is inside its 300 window (checked against the plays: pressing from 3 ms
    // before, as lazer does, gives far too many misses), and holds for sliders and spinners.
    // Autopilot (mod 8192): osu! moves the cursor, the player clicks, so a press inside the 50
    // window counts wherever the recorded cursor is.
    const mods = opts.mods || 0;
    const relax = opts.relax != null ? !!opts.relax : !!(mods & MOD.RX), auto = opts.autopilot != null ? !!opts.autopilot : !!(mods & MOD.AP);
    const relaxEarly = Math.floor(W[300]) - 1;
    const heads = objs.filter(o => o.kind !== "spinner");
    const headRes = new Map(); // object -> { at, j, hit }
    const w50 = W[50];
    const inside = (o, x, y) => Math.hypot(x - o.x, y - o.y) <= R;
    if (relax) for (let i = 0; i < n; i++) K[i] |= 1;
    // stable compares whole-ms offsets against the window rounded down: |err| < floor(window)
    const inWin = (e, w) => Math.abs(e) < Math.floor(w);
    let first = 0; // first head that isn't judged yet
    const hits = [];
    const missHead = (o) => headRes.set(o, { hit: null, at: o.t + w50, j: 3 });
    const expire = (t) => {
      while (first < heads.length && (headRes.has(heads[first]) || heads[first].t + w50 <= t)) {
        if (!headRes.has(heads[first])) missHead(heads[first]);
        first++;
      }
    };
    // One press: it goes to the earliest head under the cursor whose early-miss window is open.
    // Notelock: if the head before that one (by start time) hasn't been hit or missed yet, the press
    // is eaten (stable's "shake"), even when that earlier head is only waiting for its 50 window
    // to close.
    const press = (p) => {
      expire(p.t);
      let target = -1;
      for (let h = first; h < heads.length; h++) {
        const o = heads[h];
        if (o.t - Math.max(EARLY_MISS, w50) > p.t) break;
        if (headRes.has(o)) continue;
        // autopilot puts the cursor on the object in time, so inside the 50 window the press counts
        // wherever the recorded cursor is; an early (miss) press still has to be on the circle
        if (auto && p.t >= o.t - w50 || Math.hypot(p.x - o.x, p.y - o.y) <= R) { target = h; break; }
      }
      if (target < 0) return false;
      const o = heads[target];
      let block = null;
      for (let h = target - 1; h >= 0; h--) if (heads[h].t < o.t) { block = heads[h]; break; }
      if (block && !headRes.has(block)) return false;
      const err = p.t - o.t;
      let j;
      if (inWin(err, W[300])) j = 0; else if (inWin(err, W[100])) j = 1; else if (inWin(err, w50)) j = 2; else j = 3;
      if (j === 3) { if (err < 0) headRes.set(o, { hit: null, at: p.t, j: 3 }); else return false; }
      else {
        hits.push({ i: o.i, t: p.t, err, x: p.x, y: p.y, dx: 0, dy: 0, key: p.key, j });
        headRes.set(o, { hit: hits.length - 1, at: p.t, j });
      }
      // hitting an object misses every earlier head still waiting (two objects at once, "2B")
      for (let h = first; h < target; h++) if (!headRes.has(heads[h])) missHead(heads[h]);
      return true;
    };
    if (relax) {
      for (let i = 0; i < n; i++) {
        const t = T[i];
        expire(t);
        for (let h = first; h < heads.length && heads[h].t - relaxEarly <= t; h++) {
          const o = heads[h];
          if (!headRes.has(o) && inside(o, X[i], Y[i])) { press({ t, x: X[i], y: Y[i], key: "M1" }); break; }
        }
      }
    } else {
      // presses: rising edges. K1 sets M1 too, so M1 only counts when K1 isn't what went down.
      let prev = 0;
      for (let i = 0; i < n; i++) {
        const k = K[i], down = k & ~prev;
        if (down & 4) press({ t: T[i], x: X[i], y: Y[i], key: "K1" });
        if (down & 8) press({ t: T[i], x: X[i], y: Y[i], key: "K2" });
        if (down & 1 && !(k & 4)) press({ t: T[i], x: X[i], y: Y[i], key: "M1" });
        if (down & 2 && !(k & 8)) press({ t: T[i], x: X[i], y: Y[i], key: "M2" });
        prev = k;
      }
    }
    for (const o of heads) if (!headRes.has(o)) missHead(o);

    // --- sliders: follow the ball. Tracking starts when a key is down with the cursor on the ball
    // (after the slider starts, or from the head hit) and holds while a key is down and the cursor
    // stays inside the follow circle.
    const events = []; // combo events: { t, d: +1 | 0 (no change) | -1 (break) }
    const out = [];
    for (const o of objs) {
      if (o.kind === "circle") {
        const r = headRes.get(o);
        out.push({ i: o.i, j: r.j, hit: r.hit, headAt: r.at });
        events.push({ t: r.at, d: r.j < 3 ? 1 : -1 });
      } else if (o.kind === "slider") {
        const r = headRes.get(o);
        events.push({ t: r.at, d: r.j < 3 ? 1 : -1 });
        const parts = [];
        for (const e of o.ticks) parts.push({ t: e.t, tick: true, kind: "tick" });
        for (const e of o.repeats) parts.push({ t: e.t, tick: true, kind: "repeat" });
        parts.push({ t: o.tail.t, tick: false, kind: "tail" });
        parts.sort((a, b) => a.t - b.t);
        let got = r.j < 3 ? 1 : 0;
        const startT = r.j < 3 ? Math.min(r.at, o.t) : o.t;
        let fi = frameAt(T, startT);
        if (fi < 0) fi = 0;
        let tracking = false, pi = 0;
        const endT = o.tail.t;
        // a head hit starts tracking at once (the cursor is on it and a key went down)
        if (r.j < 3) tracking = true;
        const stepTo = (i) => {
          const ft = Math.max(T[i], o.t), b = ballAt(o, ft);
          const d = Math.hypot(X[i] - b[0], Y[i] - b[1]);
          tracking = held(K[i]) && (auto || d <= (tracking ? FOLLOW * R : R));
        };
        // A tick, repeat or tail counts when we're tracking and the cursor, taken between the two
        // frames around that moment (stable moves the replay cursor smoothly between frames), is
        // inside the follow circle round the ball at that exact time.
        const partOk = (p, i) => {
          if (!tracking) return false;
          if (i < 0 || auto) return true;
          const k = Math.min(n - 1, i + 1), f = T[k] > T[i] ? (p.t - T[i]) / (T[k] - T[i]) : 0, b = ballAt(o, p.t);
          const cx = X[i] + (X[k] - X[i]) * f, cy = Y[i] + (Y[k] - Y[i]) * f;
          return Math.hypot(cx - b[0], cy - b[1]) <= FOLLOW * R;
        };
        for (; fi < n && T[fi] <= endT + 1e-9; fi++) {
          // settle every part that happens before this frame with the state we have
          while (pi < parts.length && parts[pi].t < T[fi]) { parts[pi].ok = partOk(parts[pi], fi - 1); pi++; }
          if (T[fi] >= startT) stepTo(fi);
        }
        while (pi < parts.length) { parts[pi].ok = partOk(parts[pi], fi - 1); pi++; }
        for (const p of parts) { if (p.ok) got++; events.push({ t: p.t, d: p.ok ? 1 : p.tick ? -1 : 0 }); }
        const total = parts.length + 1, frac = got / total;
        const j = got === total ? 0 : frac >= 0.5 ? 1 : got > 0 ? 2 : 3;
        // each tick, repeat and the tail, in time order, and whether it was held (for hitsounds)
        const res = { i: o.i, j, hit: r.hit, headAt: r.at, headJ: r.j, steps: parts.map(p => ({ t: p.t, kind: p.kind, ok: !!p.ok })) };
        if (opts.debug) res.parts = (r.j < 3 ? "H" : "h") + parts.map(p => p.ok ? (p.tick ? "T" : "E") : (p.tick ? "t" : "e")).join("");
        out.push(res);
      } else {
        // spinner: add up how far the cursor turned round the centre while a key was down
        const dur = o.end - o.t;
        const need = dur / 1000 * range(map.od, 1.5, 2.5, 3.75);
        let fi = Math.max(0, frameAt(T, o.t)), rot = 0, lastA = null, lastFT = o.t;
        for (; fi < n && T[fi] <= o.end; fi++) {
          if (T[fi] < o.t) continue;
          const a = Math.atan2(Y[fi] - 192, X[fi] - 256);
          if (held(K[fi]) && lastA !== null) {
            let d = a - lastA;
            while (d > Math.PI) d -= 2 * Math.PI;
            while (d < -Math.PI) d += 2 * Math.PI;
            rot += Math.min(Math.abs(d), MAX_SPIN * Math.max(T[fi] - lastFT, 0));
          }
          lastA = held(K[fi]) ? a : null; lastFT = T[fi];
        }
        const spins = rot / (2 * Math.PI), prog = need > 0 ? spins / need : 1;
        const j = prog >= 1 ? 0 : prog > 0.9 ? 1 : prog > 0.75 ? 2 : 3;
        out.push({ i: o.i, j, hit: null, spins });
        events.push({ t: o.end, d: j < 3 ? 1 : -1 });
      }
    }
    events.sort((a, b) => a.t - b.t);
    let combo = 0, maxCombo = 0;
    for (const e of events) { if (e.d > 0) { combo++; if (combo > maxCombo) maxCombo = combo; } else if (e.d < 0) combo = 0; }

    // heatmap offsets: turned so +x runs from the previous object's end toward this object
    const byI = objs;
    for (const h of hits) {
      const o = byI[h.i];
      let ang = 0;
      for (let k = h.i - 1; k >= 0; k--) {
        const q = byI[k];
        const e = q.kind === "slider" ? q.endXY : [q.x, q.y];
        const vx = o.x - e[0], vy = o.y - e[1];
        if (Math.hypot(vx, vy) > 0.5) { ang = Math.atan2(vy, vx); break; }
        // same spot (a stack): look further back for a direction
      }
      const cx = h.x - o.x, cy = h.y - o.y, c = Math.cos(-ang), s = Math.sin(-ang);
      h.dx = cx * c - cy * s; h.dy = cx * s + cy * c;
    }

    const counts = [0, 0, 0, 0];
    for (const r of out) counts[r.j]++;
    const total = out.length || 1;
    const acc = (300 * counts[0] + 100 * counts[1] + 50 * counts[2]) / (300 * total) * 100;
    const st = list => {
      if (!list.length) return { mean: 0, ur: 0 };
      const m = list.reduce((a, b) => a + b, 0) / list.length;
      const v = list.reduce((a, b) => a + (b - m) * (b - m), 0) / list.length;
      return { mean: m, ur: 10 * Math.sqrt(v) };
    };
    const all = st(hits.map(h => h.err));
    const keys = ["K1", "K2", "M1", "M2"].map(key => {
      const hs = hits.filter(h => h.key === key), c = [0, 0, 0];
      for (const h of hs) c[h.j]++;
      const s = st(hs.map(h => h.err));
      return { key, n: hs.length, n300: c[0], n100: c[1], n50: c[2], acc: hs.length ? (300 * c[0] + 100 * c[1] + 50 * c[2]) / (3 * hs.length) : 0, mean: s.mean, ur: s.ur };
    }).filter(k => k.n);
    const misses = heads.reduce((a, o) => a + (headRes.get(o).j === 3 ? 1 : 0), 0);
    const ds = hits.map(h => Math.hypot(h.dx, h.dy));
    const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
    const dist = mean(ds), along = mean(hits.map(h => h.dx)), across = mean(hits.map(h => Math.abs(h.dy)));
    const spread = ds.length ? Math.sqrt(mean(ds.map(d => (d - dist) * (d - dist)))) : 0;
    const aim = { dist, along, across, spread, r: { dist: dist / R, along: along / R, across: across / R, spread: spread / R } };
    return { objects: out, hits, counts, acc, maxCombo, ur: all.ur, mean: all.mean, keys, misses, aim };
  }

  // ---------------------------------------------------------------- heatmap, replay reading

  function heat(hits, radius) {
    return (hits || []).map(h => ({ x: h.dx / radius, y: h.dy / radius }));
  }

  // Turn the LZMA-decoded replay text ("w|x|y|keys,...") into absolute-time frames. w is the time
  // since the previous frame; the -12345 frame is the RNG seed, and stable starts with two
  // placeholder frames at (256, -500) that aren't real cursor positions.
  function framesFromText(text) {
    const out = [];
    let t = 0, skipped = 0;
    for (const row of String(text).split(",")) {
      const p = row.split("|");
      if (p.length < 4 || p[0] === "-12345") continue;
      const w = +p[0], x = +p[1], y = +p[2], k = +p[3];
      if (![w, x, y, k].every(isFinite)) continue;
      t += w;
      if (skipped < 2 && out.length === 0 && y === -500) { skipped++; continue; }
      out.push({ t, x, y, keys: k & 31 });
    }
    return out;
  }

  // osu!standard .osr: header plus frames. lzma is replay-core's lzmaDecompress (found on
  // window.MFReplayCore in pages, or passed in from node).
  function readOsr(buffer, lzma) {
    lzma = lzma || (root.MFReplayCore && root.MFReplayCore.lzmaDecompress);
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let p = 0;
    const u8 = () => bytes[p++], u16 = () => { const v = view.getUint16(p, true); p += 2; return v; };
    const i32 = () => { const v = view.getInt32(p, true); p += 4; return v; }, u32 = () => { const v = view.getUint32(p, true); p += 4; return v; };
    const str = () => {
      const m = u8(); if (m === 0) return ""; if (m !== 11) throw new Error("Invalid replay string");
      let len = 0, sh = 0, b; do { b = u8(); len |= (b & 127) << sh; sh += 7; } while (b & 128);
      const s = new TextDecoder().decode(bytes.subarray(p, p + len)); p += len; return s;
    };
    const mode = u8(), version = i32(), beatmapHash = str(), player = str(), replayHash = str();
    const c = { n300: u16(), n100: u16(), n50: u16(), geki: u16(), katu: u16(), miss: u16() };
    const score = i32(), maxCombo = u16(), perfect = !!u8(), mods = u32();
    str(); u32(); u32();
    const clen = i32();
    if (clen < 1 || p + clen > bytes.length) throw new Error("Replay data is incomplete");
    if (!lzma) throw new Error("No LZMA decoder");
    const frames = framesFromText(new TextDecoder().decode(lzma(bytes.subarray(p, p + clen))));
    const rate = mods & (MOD.DT | MOD.NC) ? 1.5 : mods & MOD.HT ? 0.75 : 1;
    return {
      mode, version, beatmapHash, player, replayHash, score, maxCombo, perfect, mods, rate, frames,
      counts: [c.n300, c.n100, c.n50, c.miss], hr: !!(mods & MOD.HR), ez: !!(mods & MOD.EZ),
    };
  }

  // one-line text summary of a judge() result
  function summary(r) {
    const c = r.counts;
    return `${r.acc.toFixed(2)}% ${c[0]}/${c[1]}/${c[2]}/${c[3]}x ${r.maxCombo}x UR ${r.ur.toFixed(1)}`;
  }

  const api = { parse, judge, heat, readOsr, framesFromText, summary, ballAt, MOD };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.StdCore = api;
})(typeof window !== "undefined" ? window : globalThis);
