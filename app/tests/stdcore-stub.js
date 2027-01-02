// TEST-ONLY stand-in for app/renderer/js/stdcore.js (the real one is written elsewhere). It follows
// the API in docs/std-contract.md section 1 roughly: no stacking, simple curves, simple judging.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.StdCore = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  function sections(text) {
    const out = {}; let sec = "";
    for (const raw of String(text).replace(/^\uFEFF/, "").split(/\r?\n/)) {
      const line = raw.trim(); if (!line || line.startsWith("//")) continue;
      const m = /^\[(.+)]$/.exec(line); if (m) { sec = m[1].toLowerCase(); out[sec] = out[sec] || []; continue; }
      if (sec) out[sec].push(line);
    }
    return out;
  }
  const props = lines => { const o = {}; for (const l of lines || []) { const i = l.indexOf(":"); if (i > 0) o[l.slice(0, i).trim()] = l.slice(i + 1).trim(); } return o; };
  function bezier(pts, n) { const out = []; for (let k = 0; k <= n; k++) { const t = k / n; let p = pts.map(q => q.slice()); while (p.length > 1) { const q = []; for (let i = 0; i < p.length - 1; i++) q.push([p[i][0] + (p[i + 1][0] - p[i][0]) * t, p[i][1] + (p[i + 1][1] - p[i][1]) * t]); p = q; } out.push(p[0]); } return out; }
  function curve(type, pts) {
    if (type === "P" && pts.length === 3) {
      const [a, b, c] = pts, d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
      if (Math.abs(d) > 1e-6) {
        const A = a[0] ** 2 + a[1] ** 2, B = b[0] ** 2 + b[1] ** 2, C = c[0] ** 2 + c[1] ** 2;
        const ux = (A * (b[1] - c[1]) + B * (c[1] - a[1]) + C * (a[1] - b[1])) / d, uy = (A * (c[0] - b[0]) + B * (a[0] - c[0]) + C * (b[0] - a[0])) / d;
        const r = Math.hypot(a[0] - ux, a[1] - uy); let t0 = Math.atan2(a[1] - uy, a[0] - ux), t1 = Math.atan2(c[1] - uy, c[0] - ux);
        const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (cross < 0) { while (t1 > t0) t1 -= 2 * Math.PI; } else { while (t1 < t0) t1 += 2 * Math.PI; }
        const n = Math.max(8, Math.ceil(Math.abs(t1 - t0) * r / 4)), out = [];
        for (let k = 0; k <= n; k++) { const t = t0 + (t1 - t0) * k / n; out.push([ux + r * Math.cos(t), uy + r * Math.sin(t)]); }
        return out;
      }
    }
    if (type === "B" || type === "P") {
      const out = []; let seg = [pts[0]];
      for (let i = 1; i < pts.length; i++) { seg.push(pts[i]); if (i < pts.length - 1 && pts[i][0] === pts[i + 1][0] && pts[i][1] === pts[i + 1][1]) { out.push(...bezier(seg, 40)); seg = [pts[i]]; i++; } }
      if (seg.length > 1) out.push(...bezier(seg, 40));
      return out;
    }
    return pts;
  }
  function resample(raw, length) {
    const out = [raw[0].slice()]; let done = 0, step = 5;
    for (let i = 1; i < raw.length && done < length; i++) {
      const [ax, ay] = raw[i - 1], [bx, by] = raw[i], seg = Math.hypot(bx - ax, by - ay); if (!seg) continue;
      let from = 0;
      while (from < seg && done < length) { const take = Math.min(seg - from, length - done); from += take; done += take; out.push([ax + (bx - ax) * from / seg, ay + (by - ay) * from / seg]); }
    }
    if (done < length && raw.length > 1) { // extend straight
      const a = raw[raw.length - 2], b = raw[raw.length - 1], s = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, left = length - done;
      out.push([b[0] + (b[0] - a[0]) / s * left, b[1] + (b[1] - a[1]) / s * left]);
    }
    // thin to ~5 px steps
    const thin = [out[0]]; let acc = 0;
    for (let i = 1; i < out.length; i++) { acc += Math.hypot(out[i][0] - out[i - 1][0], out[i][1] - out[i - 1][1]); if (acc >= step || i === out.length - 1) { thin.push(out[i]); acc = 0; } }
    return thin;
  }
  function pointAt(path, f) { const n = path.length - 1, x = clamp(f, 0, 1) * n, i = Math.min(n - 1, Math.floor(x)), k = x - i; if (n < 1) return path[0]; return [path[i][0] + (path[i + 1][0] - path[i][0]) * k, path[i][1] + (path[i + 1][1] - path[i][1]) * k]; }
  function parse(text, opts = {}) {
    const s = sections(text), gen = props(s.general), dif = props(s.difficulty), meta = props(s.metadata);
    if ((Number(gen.Mode) || 0) !== 0) return null;
    const m = opts.hr ? 1.4 : opts.ez ? 0.5 : 1;
    const cs = clamp((Number(dif.CircleSize) || 5) * (opts.hr ? 1.3 : opts.ez ? .5 : 1), 0, 10);
    const od = clamp((Number(dif.OverallDifficulty) || 5) * m, 0, 10), ar = clamp((Number(dif.ApproachRate ?? dif.OverallDifficulty) || 5) * m, 0, 10), hp = clamp((Number(dif.HPDrainRate) || 5) * m, 0, 10);
    const preempt = ar < 5 ? 1200 + 600 * (5 - ar) / 5 : 1200 - 750 * (ar - 5) / 5, fadeIn = ar < 5 ? 800 + 400 * (5 - ar) / 5 : 800 - 500 * (ar - 5) / 5;
    const radius = 54.4 - 4.48 * cs, sm = Number(dif.SliderMultiplier) || 1.4, tickRate = Number(dif.SliderTickRate) || 1;
    const tps = (s.timingpoints || []).map(l => l.split(",").map(Number)).filter(f => Number.isFinite(f[0])).map(f => ({ t: f[0], bl: f[1], un: f.length < 7 ? true : f[6] === 1 })).sort((a, b) => a.t - b.t);
    const colours = Object.entries(props(s.colours)).filter(([k]) => /^Combo\d+$/.test(k)).sort((a, b) => +a[0].slice(5) - +b[0].slice(5)).map(([, v]) => v.split(",").map(Number));
    const objects = []; let combo = 0, colour = 0, first = true;
    for (const line of s.hitobjects || []) {
      const f = line.split(","); if (f.length < 4) continue;
      let x = +f[0], y = +f[1]; const t = +f[2], type = +f[3];
      if (opts.hr) y = 384 - y;
      const nc = !!(type & 4) || first || (objects.length && objects[objects.length - 1].kind === "spinner");
      if (type & 8) { objects.push({ i: objects.length, kind: "spinner", t, end: +f[5], x: 256, y: 192, combo: 0, comboColour: colour, newCombo: true }); first = true; continue; }
      if (nc) { combo = 1; if (!first || objects.length) colour = (colour + 1 + ((type >> 4) & 7)) % Math.max(1, colours.length || 4); } else combo++;
      first = false;
      const o = { i: objects.length, kind: type & 2 ? "slider" : "circle", t, end: t, x, y, combo, comboColour: colour, newCombo: nc };
      if (type & 2) {
        const parts = f[5].split("|"), ctype = parts[0], pts = [[+f[0], +f[1]], ...parts.slice(1).map(p => p.split(":").map(Number))];
        if (opts.hr) pts.forEach(p => { p[1] = 384 - p[1]; });
        const slides = +f[6] || 1, length = +f[7] || 0;
        let bl = 500, sv = 1; for (const tp of tps) { if (tp.t > t + 1) break; if (tp.un) { bl = tp.bl; sv = 1; } else sv = tp.bl < 0 ? clamp(-100 / tp.bl, .1, 10) : 1; }
        const path = resample(curve(ctype, pts), length), duration = length / (sm * 100 * sv) * bl;
        Object.assign(o, { path, slides, length, duration, end: t + duration * slides, ticks: [], repeats: [] });
        const tickGap = bl / tickRate;
        for (let sI = 0; sI < slides; sI++) {
          for (let tt = tickGap; tt < duration - 10; tt += tickGap) { const f2 = tt / duration, p = pointAt(path, sI % 2 ? 1 - f2 : f2); o.ticks.push({ t: t + sI * duration + tt, x: p[0], y: p[1] }); }
          if (sI < slides - 1) { const p = pointAt(path, sI % 2 ? 0 : 1); o.repeats.push({ t: t + (sI + 1) * duration, x: p[0], y: p[1] }); }
        }
        const endP = pointAt(path, slides % 2 ? 1 : 0); o.tail = { t: Math.max(t + (o.end - t) / 2, o.end - 36), x: endP[0], y: endP[1] };
      }
      objects.push(o);
    }
    const last = objects.length ? objects[objects.length - 1] : { end: 0 };
    return { title: meta.Title, artist: meta.Artist, version: meta.Version, creator: meta.Creator, md5: null, cs, ar, od, hp, radius, preempt, fadeIn,
      windows: { 300: 80 - 6 * od, 100: 140 - 8 * od, 50: 200 - 10 * od }, sliderMultiplier: sm, tickRate, objects, stackLeniency: Number(gen.StackLeniency) || .7,
      breaks: [], length: last.end - (objects[0] ? objects[0].t : 0), comboColours: colours };
  }
  function judge(map, frames) {
    const W = map.windows, R = map.radius, objs = map.objects, res = objs.map(o => ({ i: o.i, j: 3, hit: null })), hits = [];
    let prev = 0, next = 0;
    const cursorAt = t => { let lo = 0, hi = frames.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (frames[m].t <= t) lo = m; else hi = m - 1; } return frames[lo]; };
    for (const fr of frames) {
      const k = fr.keys, down = k & ~prev; prev = k;
      while (next < objs.length && (objs[next].kind === "spinner" || res[next].hit !== null || fr.t > objs[next].t + W[50])) next++;
      if (!down) continue;
      const press = down & 4 ? "K1" : down & 8 ? "K2" : down & 1 ? "M1" : down & 2 ? "M2" : null; if (!press) continue;
      const o = objs[next]; if (!o || Math.abs(fr.t - o.t) > W[50]) continue;
      if (Math.hypot(fr.x - o.x, fr.y - o.y) > R) continue;
      const err = fr.t - o.t, a = Math.abs(err), j = a <= W[300] ? 0 : a <= W[100] ? 1 : 2;
      let dx = fr.x - o.x, dy = fr.y - o.y;
      const p = objs[next - 1];
      if (p) { const ang = Math.atan2(o.y - p.y, o.x - p.x), c = Math.cos(-ang), s = Math.sin(-ang); [dx, dy] = [dx * c - dy * s, dx * s + dy * c]; }
      res[next].hit = hits.length; res[next].j = j;
      hits.push({ i: o.i, t: fr.t, err, x: fr.x, y: fr.y, dx, dy, key: press, j }); next++;
    }
    for (const o of objs) {
      const r = res[o.i];
      if (o.kind === "spinner") { r.j = 0; continue; }
      if (o.kind === "slider") {
        const parts = [...o.ticks, ...o.repeats, o.tail]; let got = r.hit !== null ? 1 : 0;
        for (const p of parts) { const f = cursorAt(p.t); if (f && (f.keys & 15) && Math.hypot(f.x - p.x, f.y - p.y) <= 2.4 * R) got++; }
        const fr = got / (parts.length + 1); r.j = fr >= 1 ? 0 : fr >= .5 ? 1 : fr > 0 ? 2 : 3;
      }
    }
    const counts = [0, 0, 0, 0]; res.forEach(r => counts[r.j]++);
    const total = res.length || 1, acc = (300 * counts[0] + 100 * counts[1] + 50 * counts[2]) / (300 * total) * 100;
    const errs = hits.map(h => h.err), mean = errs.reduce((a, b) => a + b, 0) / (errs.length || 1), sd = Math.sqrt(errs.reduce((a, b) => a + (b - mean) ** 2, 0) / (errs.length || 1));
    const keys = ["K1", "K2", "M1", "M2"].map(key => { const hs = hits.filter(h => h.key === key), c = [0, 0, 0]; hs.forEach(h => c[h.j]++); return { key, n: hs.length, n300: c[0], n100: c[1], n50: c[2], acc: hs.length ? (300 * c[0] + 100 * c[1] + 50 * c[2]) / (3 * hs.length) : 0, mean: 0, ur: 0 }; });
    let combo = 0, maxCombo = 0; res.forEach(r => { combo = r.j < 3 ? combo + 1 : 0; maxCombo = Math.max(maxCombo, combo); });
    return { objects: res, hits, counts, acc, maxCombo, ur: 10 * sd, mean, keys, misses: res.filter((r, i) => r.j === 3 && objs[i].kind !== "spinner").length, aim: {} };
  }
  function heat(hits, radius) { return hits.map(h => ({ x: h.dx / radius, y: h.dy / radius })); }
  return { parse, judge, heat };
});
