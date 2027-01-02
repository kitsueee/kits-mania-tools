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

async function load(file) {
  try {
    const st = await fs.promises.stat(file);
    const c = cache.get(file);
    if (c && c.mtime === st.mtimeMs) return c.sum;
    const sum = summarize(JSON.parse(await fs.promises.readFile(file, "utf8")));
    cache.set(file, { mtime: st.mtimeMs, sum });
    cacheDirty = true;
    return sum;
  } catch {
    return null;
  }
}
// every play's summary, 16 files at a time, giving the rest of the app a turn in between
async function loadAll(files, onProgress) {
  const out = new Array(files.length);
  for (let i = 0; i < files.length; i += 16) {
    const part = files.slice(i, i + 16);
    const got = await Promise.all(part.map(load));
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

module.exports = { init, compute, summarize };
