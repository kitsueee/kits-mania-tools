// "All my plays": what all your saved plays say together, for the analysis overview. Uses the
// history (every play) and the note-by-note detail saved in plays/<at>.json (plays with it).
const fs = require("fs");
const path = require("path");

const PTS = [300, 300, 200, 100, 50, 0];
const CODES = { s: "stream", j: "jumpstream", h: "handstream", k: "jack", c: "chordjack", l: "ln" };
// each play file's summary, by file: { mtime, sum }. Kept on disk too (overview-cache.json), so after
// the app restarts nothing has to be read again except new plays. The files are read a few at a time
// without blocking, so the app stays responsive while a first look reads thousands of them.
const cache = new Map();
let cacheFile = null, cacheDirty = false, saveTimer = null;
function init(userData) {
  cacheFile = path.join(userData, "overview-cache.json");
  try {
    const j = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    if (j && j.v === 1 && j.files) for (const [f, x] of Object.entries(j.files)) cache.set(f, x);
  } catch {}
}
function saveCache() {
  if (!cacheFile || !cacheDirty) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    cacheDirty = false;
    const files = {};
    for (const [f, x] of cache) files[f] = x;
    fs.promises.writeFile(cacheFile + ".tmp", JSON.stringify({ v: 1, files })).then(() => fs.promises.rename(cacheFile + ".tmp", cacheFile)).catch(() => {});
  }, 2000);
}

// one play's detail summed up: per pattern, per tenth of the map, per key
function summarize(d) {
  if (!d || !Array.isArray(d.notes) || typeof d.judgements !== "string" || d.judgements.length !== d.notes.length) return null;
  const notes = [];
  for (let i = 0; i < d.notes.length; i++) {
    const c = d.judgements[i];
    if (c === "-" || c == null) continue;
    notes.push({ t: d.notes[i][0], col: d.notes[i][1], ln: !!d.notes[i][2], j: +c, p: CODES[(d.patterns || "")[i]] || "stream" });
  }
  if (notes.length < 50) return null;
  notes.sort((a, b) => a.t - b.t);
  const pat = {}, keys = {};
  for (const n of notes) {
    const x = (pat[n.p] = pat[n.p] || { pts: 0, n: 0, miss: 0 });
    x.pts += PTS[n.j];
    x.n++;
    if (n.j === 5) x.miss++;
    const k = (keys[n.col] = keys[n.col] || { pts: 0, n: 0, miss: 0 });
    k.pts += PTS[n.j];
    k.n++;
    if (n.j === 5) k.miss++;
  }
  // accuracy in each tenth of the map (for maps a minute and a half or longer: stamina)
  const t0 = notes[0].t, t1 = notes[notes.length - 1].t;
  const span = (t1 - t0) / (d.rate || 1);
  let tenths = null;
  if (span >= 90000) {
    const b = Array.from({ length: 10 }, () => ({ pts: 0, n: 0 }));
    for (const n of notes) {
      const i = Math.min(9, Math.floor(((n.t - t0) / (t1 - t0 || 1)) * 10));
      b[i].pts += PTS[n.j];
      b[i].n++;
    }
    if (b.every((x) => x.n >= 10)) tenths = b.map((x) => (x.pts / (300 * x.n)) * 100);
  }
  // how long taps are held, per key (median), from the replay
  let holds = null;
  if (Array.isArray(d.holds)) holds = d.holds.map((h) => (h && h.length >= 20 ? h.slice().sort((a, b) => a - b)[h.length >> 1] : null));
  return { pat, keys, tenths, holds, notes: notes.length, keyCount: d.keys };
}

// the cache entry of a file keeps each kind of summary under its own name: "sum" (mania) and "std"
const MAKERS = { sum: (d) => summarize(d), std: (d) => summarizeStd(d) };
async function load(file, kind = "sum") {
  try {
    const st = await fs.promises.stat(file);
    const c = cache.get(file);
    if (c && c.mtime === st.mtimeMs && kind in c) return c[kind];
    const e = c && c.mtime === st.mtimeMs ? c : { mtime: st.mtimeMs };
    e[kind] = MAKERS[kind](JSON.parse(await fs.promises.readFile(file, "utf8")));
    cache.set(file, e);
    cacheDirty = true;
    return e[kind];
  } catch {
    return null;
  }
}
// every play's summary, 16 files at a time, giving the rest of the app a turn in between
async function loadAll(files, onProgress, kind = "sum") {
  const out = new Array(files.length);
  for (let i = 0; i < files.length; i += 16) {
    const part = files.slice(i, i + 16);
    const got = await Promise.all(part.map((f) => load(f, kind)));
    got.forEach((x, j) => (out[i + j] = x));
    if (onProgress && i % 160 === 0) onProgress(Math.min(files.length, i + 16), files.length);
    await new Promise((r) => setImmediate(r));
  }
  saveCache();
  return out;
}

// plays: the history records to look at (already filtered to a key mode and time range)
async function compute(plays, playsDir, onProgress) {
  const out = { plays: plays.length, detailed: 0, notes: 0, pat: {}, keys: {}, tenths: null, tenthsPlays: 0, holds: null, fingers: [], hands: {}, release: null, mapa: null, missPer1k: null, recent: {} };
  // from the history: fingers, hands, LN release, MAX:300 and misses
  const fing = new Map(), hands = {};
  let rel = { abs: 0, mean: 0, n: 0 }, geki = 0, n300 = 0, miss = 0, total = 0;
  for (const p of plays) {
    (p.fingers || []).forEach((f, i) => {
      if (f.acc == null) return;
      const x = fing.get(i) || { label: f.label, sum: 0, n: 0 };
      x.sum += f.acc;
      x.n++;
      fing.set(i, x);
    });
    for (const h of p.hands || []) if (h.acc != null) (hands[h.label] = hands[h.label] || { sum: 0, n: 0 }), (hands[h.label].sum += h.acc), hands[h.label].n++;
    if (p.release && isFinite(p.release.abs)) (rel.abs += p.release.abs), (rel.mean += p.release.mean || 0), rel.n++;
    if (Array.isArray(p.counts) && p.lazerAcc == null) {
      geki += p.counts[0];
      n300 += p.counts[1];
      miss += p.counts[5];
      total += p.counts.reduce((a, v) => a + v, 0);
    }
  }
  out.fingers = [...fing.entries()].sort((a, b) => a[0] - b[0]).map(([, x]) => ({ label: x.label, acc: x.sum / x.n, n: x.n }));
  for (const [k, x] of Object.entries(hands)) out.hands[k] = x.sum / x.n;
  if (rel.n) out.release = { abs: rel.abs / rel.n, mean: rel.mean / rel.n, n: rel.n };
  if (n300) out.mapa = geki / n300;
  if (total) out.missPer1k = (miss / total) * 1000;
  // from the detail files: patterns, misses per pattern, stamina, hold times
  const tenSum = Array(10).fill(0);
  let tenN = 0;
  const holdSum = {};
  const sums = await loadAll(plays.map((p) => path.join(playsDir, `${Math.round(p.at)}.json`)), onProgress);
  for (const s of sums) {
    if (!s) continue;
    out.detailed++;
    out.notes += s.notes;
    for (const [k, x] of Object.entries(s.pat)) {
      const o = (out.pat[k] = out.pat[k] || { pts: 0, n: 0, miss: 0, plays: 0 });
      o.pts += x.pts;
      o.n += x.n;
      o.miss += x.miss;
      o.plays++;
    }
    for (const [k, x] of Object.entries(s.keys)) {
      const o = (out.keys[k] = out.keys[k] || { pts: 0, n: 0, miss: 0 });
      o.pts += x.pts;
      o.n += x.n;
      o.miss += x.miss;
    }
    if (s.tenths) {
      s.tenths.forEach((v, i) => (tenSum[i] += v));
      tenN++;
    }
    if (s.holds) s.holds.forEach((v, i) => v != null && ((holdSum[i] = holdSum[i] || []), holdSum[i].push(v)));
  }
  for (const o of Object.values(out.pat)) (o.acc = (o.pts / (300 * o.n)) * 100), (o.missPer1k = (o.miss / o.n) * 1000);
  for (const o of Object.values(out.keys)) (o.acc = (o.pts / (300 * o.n)) * 100), (o.missPer1k = (o.miss / o.n) * 1000);
  if (tenN >= 3) (out.tenths = tenSum.map((v) => v / tenN)), (out.tenthsPlays = tenN);
  const hk = Object.keys(holdSum);
  if (hk.length) out.holds = hk.sort((a, b) => a - b).map((k) => { const v = holdSum[k].sort((a, b) => a - b); return v[v.length >> 1]; });
  // the last 30 days against before, per pattern (from the history's accuracy per pattern)
  const cut = Date.now() - 30 * 86400000;
  const fam = {};
  for (const p of plays) {
    if (!p.patterns) continue;
    for (const x of p.patterns) {
      if (x.acc == null || !(x.n >= 10)) continue;
      const f = (fam[x.k] = fam[x.k] || { now: [0, 0], before: [0, 0] });
      const b = p.at >= cut ? f.now : f.before;
      b[0] += x.acc * x.n;
      b[1] += x.n;
    }
  }
  for (const [k, f] of Object.entries(fam)) if (f.now[1] >= 100 && f.before[1] >= 100) out.recent[k] = { now: f.now[0] / f.now[1], before: f.before[0] / f.before[1] };
  return out;
}

// ---------- osu!standard (records with mode "osu", play files with `std`: docs/std-contract.md §2-3) ----------
const SKEYS = ["K1", "K2", "M1", "M2"];
const HBW = 2, HLIM = 120; // hit error histogram: 2 ms bins from -120 to +120 ms
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const r2 = (v) => Math.round(v * 100) / 100;
// one std play's replay result summed up, small enough for the disk cache:
//   keys: { K1: { n, c:[n300,n100,n50], es, eq (err sum, err² sum), an, d, d2, al, sd, ac, out } }
//     (aim sums in shares of the circle radius: distance, distance², along (+ = overshoot), sideways
//     signed (+ = right), sideways absolute, hits outside half the radius)
//   heat: up to 300 [x, y, j, keyIndex] points (dx/r, dy/r rounded), bins: the histogram counts,
//   tenths / tur: accuracy and UR in each tenth of maps 1½ minutes or longer, objects, misses
function summarizeStd(d) {
  const s = d && d.std;
  if (!s || !Array.isArray(s.hits) || s.hits.length < 30) return null;
  const a = s.aim;
  const r = s.radius > 0 ? s.radius : a && a.r && a.r.dist > 0 && a.dist > 0 ? a.dist / a.r.dist : d.cs != null ? 54.4 - 4.48 * d.cs : 36.5;
  const keys = {}, bins = new Array((2 * HLIM) / HBW).fill(0);
  for (const h of s.hits) {
    if (!isFinite(h.err)) continue;
    const key = SKEYS.includes(h.key) ? h.key : "K1";
    const k = (keys[key] = keys[key] || { n: 0, c: [0, 0, 0], es: 0, eq: 0, an: 0, d: 0, d2: 0, al: 0, sd: 0, ac: 0, out: 0 });
    k.n++;
    k.c[Math.min(2, h.j || 0)]++;
    k.es += h.err;
    k.eq += h.err * h.err;
    bins[Math.max(0, Math.min(bins.length - 1, Math.floor((h.err + HLIM) / HBW)))]++;
    if (isFinite(h.dx) && isFinite(h.dy)) {
      const x = h.dx / r, y = h.dy / r, dd = Math.hypot(x, y);
      k.an++;
      k.d += dd;
      k.d2 += dd * dd;
      k.al += x;
      k.sd += y;
      k.ac += Math.abs(y);
      if (dd > 0.5) k.out++;
    }
  }
  for (const k of Object.values(keys)) for (const f of ["d", "d2", "al", "sd", "ac"]) k[f] = r4(k[f]);
  const hs = s.hits.filter((h) => isFinite(h.dx) && isFinite(h.dy));
  const step = Math.max(1, hs.length / 300), heat = [];
  for (let i = 0; i < hs.length && heat.length < 300; i++) {
    const h = hs[Math.floor(i * step)];
    if (!h) break;
    heat.push([r2(h.dx / r), r2(h.dy / r), Math.min(2, h.j || 0), Math.max(0, SKEYS.indexOf(h.key))]);
  }
  // through the map: objects in map order, in tenths, for maps 1½ minutes or longer
  let tenths = null, tur = null;
  const objs = Array.isArray(s.objects) ? s.objects.filter((o) => o && o.j != null).slice().sort((x, y) => x.i - y.i) : [];
  const ts = s.hits.map((h) => h.t).filter(isFinite);
  const span = ts.length ? (Math.max(...ts) - Math.min(...ts)) / (d.rate || 1) : 0;
  if (objs.length >= 100 && span >= 90000) {
    const pos = new Map(objs.map((o, k) => [o.i, k]));
    const b = Array.from({ length: 10 }, () => ({ pts: 0, n: 0, es: 0, eq: 0, m: 0 }));
    const tenth = (k) => Math.min(9, Math.floor((k / objs.length) * 10));
    objs.forEach((o, k) => {
      const x = b[tenth(k)];
      x.pts += [300, 100, 50, 0][o.j] || 0;
      x.n++;
    });
    for (const h of s.hits) {
      const k = pos.get(h.i);
      if (k == null || !isFinite(h.err)) continue;
      const x = b[tenth(k)];
      x.es += h.err;
      x.eq += h.err * h.err;
      x.m++;
    }
    if (b.every((x) => x.n >= 10)) {
      tenths = b.map((x) => r4((x.pts / (300 * x.n)) * 100));
      tur = b.map((x) => (x.m > 1 ? r2(10 * Math.sqrt(Math.max(0, x.eq / x.m - (x.es / x.m) ** 2))) : null));
    }
  }
  const counts = Array.isArray(s.counts) ? s.counts : null;
  return { keys, heat, bins, tenths, tur, objects: counts ? counts.reduce((x, v) => x + v, 0) : objs.length, misses: counts ? counts[3] : s.misses || 0 };
}

function modsOf(p) {
  const m = p.mods;
  if (typeof m === "number") return { dt: !!(m & (64 | 512)), ht: !!(m & 256), hr: !!(m & 16) };
  const t = Array.isArray(m) ? m.map((x) => (x && x.acronym) || x).join("") : String(m || "");
  const has = (x) => new RegExp(x, "i").test(t);
  return { dt: has("DT") || has("NC") || (p.rate || 1) > 1.01, ht: has("HT") || has("DC") || (p.rate || 1) < 0.99, hr: has("HR") };
}
const urOf = (n, es, eq) => (n > 1 ? 10 * Math.sqrt(Math.max(0, eq / n - (es / n) ** 2)) : null);
function aimOf(x) {
  if (!x || !x.an) return null;
  const m = x.d / x.an;
  return { n: x.an, dist: m, spread: Math.sqrt(Math.max(0, x.d2 / x.an - m * m)), along: x.al / x.an, side: x.sd / x.an, across: x.ac / x.an, outer: x.out / x.an };
}
function addKey(to, k) {
  to.n += k.n;
  for (let i = 0; i < 3; i++) to.c[i] += k.c[i];
  for (const f of ["es", "eq", "an", "d", "d2", "al", "sd", "ac", "out"]) to[f] += k[f] || 0;
}
const newKey = () => ({ n: 0, c: [0, 0, 0], es: 0, eq: 0, an: 0, d: 0, d2: 0, al: 0, sd: 0, ac: 0, out: 0 });

// plays: std history records (already filtered to the time range)
async function computeStd(plays, playsDir, onProgress) {
  const out = { mode: "osu", plays: plays.length, detailed: 0, hits: 0, acc: null, ur: null, missPer1k: null, aim: null, keys: {}, heat: [], hist: null, tenths: null, tur: null, tenthsPlays: 0, stars: [], mods: {}, recent: null, misses: 0 };
  // from the history: accuracy, UR, misses, by star rating and by mods
  let accS = 0, accN = 0, urS = 0, urN = 0, miss = 0, total = 0;
  const stars = {}, mods = { dt: { s: 0, n: 0 }, ht: { s: 0, n: 0 }, hr: { s: 0, n: 0 }, none: { s: 0, n: 0 } };
  for (const p of plays) {
    if (isFinite(p.acc)) (accS += p.acc), accN++;
    if (isFinite(p.ur) && p.ur > 0) {
      urS += p.ur;
      urN++;
      const m = modsOf(p), g = m.dt ? "dt" : m.ht ? "ht" : "none";
      mods[g].s += p.ur;
      mods[g].n++;
      if (m.hr) (mods.hr.s += p.ur), mods.hr.n++;
    }
    const c = Array.isArray(p.counts) && p.counts.length >= 4 ? p.counts : null;
    const n = c ? c[0] + c[1] + c[2] + c[3] : 0;
    if (c) (miss += c[3]), (total += n);
    if (isFinite(p.stars) && p.stars > 0) {
      const b = Math.min(10, Math.floor(p.stars));
      const x = (stars[b] = stars[b] || { from: b, n: 0, acc: 0, accN: 0, miss: 0, objects: 0 });
      x.n++;
      if (isFinite(p.acc)) (x.acc += p.acc), x.accN++;
      if (c) (x.miss += c[3]), (x.objects += n);
    }
  }
  if (accN) out.acc = accS / accN;
  if (urN) out.ur = urS / urN;
  if (total) out.missPer1k = (miss / total) * 1000;
  out.misses = miss;
  out.stars = Object.values(stars).sort((a, b) => a.from - b.from).map((x) => ({ from: x.from, n: x.n, acc: x.accN ? x.acc / x.accN : null, missPer1k: x.objects ? (x.miss / x.objects) * 1000 : null }));
  for (const [k, x] of Object.entries(mods)) if (x.n) out.mods[k] = { ur: x.s / x.n, n: x.n };
  // from the play files: keys, aim, the heatmap, the hit errors, stamina
  const sums = await loadAll(plays.map((p) => path.join(playsDir, `${Math.round(p.at)}.json`)), onProgress, "std");
  const keys = {}, bins = new Array((2 * HLIM) / HBW).fill(0), tenSum = Array(10).fill(0), turSum = Array(10).fill(0), turN = Array(10).fill(0);
  const cut = Date.now() - 30 * 86400000, rc = { now: newKey(), before: newKey() }, rcPlays = { now: 0, before: 0 };
  let tenN = 0, heat = [];
  sums.forEach((s, i) => {
    if (!s) return;
    out.detailed++;
    const side = plays[i].at >= cut ? "now" : "before";
    rcPlays[side]++;
    for (const [k, x] of Object.entries(s.keys)) {
      addKey((keys[k] = keys[k] || newKey()), x);
      addKey(rc[side], x);
      out.hits += x.n;
    }
    s.bins.forEach((v, j) => (bins[j] += v));
    for (const h of s.heat) heat.push(h);
    if (s.tenths) {
      s.tenths.forEach((v, j) => (tenSum[j] += v));
      (s.tur || []).forEach((v, j) => v != null && ((turSum[j] += v), turN[j]++));
      tenN++;
    }
  });
  const all = newKey();
  for (const [k, x] of Object.entries(keys)) {
    addKey(all, x);
    const acc = x.n ? ((300 * x.c[0] + 100 * x.c[1] + 50 * x.c[2]) / (300 * x.n)) * 100 : null;
    out.keys[k] = { n: x.n, n300: x.c[0], n100: x.c[1], n50: x.c[2], acc, mean: x.n ? x.es / x.n : null, ur: urOf(x.n, x.es, x.eq), aim: aimOf(x) };
  }
  out.aim = aimOf(all);
  if (all.n) out.hist = { bw: HBW, lim: HLIM, bins, n: all.n, mean: all.es / all.n, ur: urOf(all.n, all.es, all.eq) };
  // at most 8000 points to draw, spread evenly over every play
  if (heat.length > 8000) {
    const step = heat.length / 8000;
    heat = Array.from({ length: 8000 }, (_, k) => heat[Math.floor(k * step)]);
  }
  out.heat = heat;
  if (tenN >= 3) (out.tenths = tenSum.map((v) => v / tenN)), (out.tur = turSum.map((v, j) => (turN[j] ? v / turN[j] : null))), (out.tenthsPlays = tenN);
  // the last 30 days against before (plays with the replay read)
  const recOf = (x, n) => (n >= 5 && x.n >= 300 ? { plays: n, acc: ((300 * x.c[0] + 100 * x.c[1] + 50 * x.c[2]) / (300 * x.n)) * 100, ur: urOf(x.n, x.es, x.eq), mean: x.es / x.n, aim: aimOf(x) } : null);
  const now = recOf(rc.now, rcPlays.now), before = recOf(rc.before, rcPlays.before);
  if (now && before) out.recent = { now, before };
  return out;
}

module.exports = { init, compute, summarize, computeStd, summarizeStd };
