// Your finished plays, kept on this PC (history.jsonl in the app's data folder, one play per line).
// Personal bests, the session summary, the progress charts and the dan tracker all read from it.
const fs = require("fs");
const path = require("path");

let file = null;
let plays = null; // oldest first
const sessionStart = Date.now();

function init(dir) {
  file = path.join(dir, "history.jsonl");
}

// A play the app only started following partway through (it was restarted or updated mid-song)
// has every note before that counted as missed, so its accuracy per pattern is far below the
// real one. Those numbers are dropped (the play's own accuracy, from osu!, stays) and the play
// is marked partial, so the prediction, the practice planner and the charts leave it out.
function checkPartial(rec) {
  if (!rec || !Array.isArray(rec.patterns) || !rec.patterns.length) return rec;
  let n = 0, sum = 0;
  for (const p of rec.patterns) if (p && p.n > 0 && p.acc != null) (n += p.n), (sum += p.acc * p.n);
  if (!n) return rec;
  const mean = sum / n;
  const real = [rec.acc, rec.stableAcc, rec.lazerAcc].filter((a) => a != null);
  if (real.length && Math.min(...real.map((a) => Math.abs(a - mean))) > 1.5) {
    rec.partial = true;
    rec.patterns = null;
  }
  return rec;
}

function load() {
  if (plays) return plays;
  plays = [];
  try {
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        plays.push(checkPartial(JSON.parse(line)));
      } catch {}
    }
  } catch {}
  return plays;
}

// the accuracy a personal best is judged on: lazer's when the play was judged like lazer
const pbAcc = (p, lazer) => (lazer ? p.lazerAcc : p.stableAcc);
const sameChart = (a, b) => a.checksum === b.checksum && Math.abs((a.rate || 1) - (b.rate || 1)) < 0.001;

function bestBefore(rec) {
  const lazer = rec.lazerAcc != null;
  let best = null;
  for (const p of load()) {
    if (!sameChart(p, rec)) continue;
    const a = pbAcc(p, lazer);
    if (a != null && (best == null || a > best)) best = a;
  }
  return best;
}

// add a play; tells you whether it's a personal best and how the session stands
// localPrev: your best from osu!'s own local scores before this play (or null)
function add(rec, localPrev) {
  checkPartial(rec);
  load();
  // the same play from a second window, or sent twice
  if (plays.some((p) => sameChart(p, rec) && Math.abs(p.at - rec.at) < 20000 && p.stableAcc === rec.stableAcc)) return { dup: true, pb: pbInfo(rec), session: session() };
  const lazer = rec.lazerAcc != null;
  let prev = bestBefore(rec);
  if (localPrev != null && rec.lazerAcc == null && (prev == null || localPrev > prev)) prev = localPrev;
  const now = pbAcc(rec, lazer);
  rec.pb = now != null && (prev == null || now > prev + 1e-9);
  rec.prevBest = prev;
  plays.push(rec);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify(rec) + "\n");
  } catch {}
  return { pb: pbInfo(rec), session: session() };
}

function pbInfo(rec) {
  const lazer = rec.lazerAcc != null;
  const now = pbAcc(rec, lazer);
  const prev = rec.prevBest != null ? rec.prevBest : null;
  return { isNew: !!rec.pb, first: prev == null, acc: now, prev, delta: prev != null && now != null ? now - prev : null, plays: load().filter((p) => sameChart(p, rec)).length };
}

// the best so far on a chart (for showing before/while you play it); local: osu!'s best local score
function best(checksum, rate, lazer, local) {
  let b = local && !lazer ? { acc: local.acc, at: local.at, local: true } : null, n = 0;
  for (const p of load()) {
    if (!sameChart(p, { checksum, rate })) continue;
    n++;
    const a = pbAcc(p, lazer);
    if (a != null && (b == null || a > b.acc)) b = { acc: a, at: p.at, local: false };
  }
  return b ? { ...b, plays: n } : null;
}

function session() {
  const s = load().filter((p) => p.at >= sessionStart);
  if (!s.length) return { plays: 0, since: sessionStart };
  const accs = s.map((p) => p.acc).filter((a) => a != null);
  const top = s.reduce((a, p) => (p.acc != null && (!a || p.acc > a.acc) ? p : a), null);
  return {
    since: sessionStart,
    plays: s.length,
    avg: accs.length ? accs.reduce((a, b) => a + b, 0) / accs.length : null,
    best: top ? { acc: top.acc, title: top.title, version: top.version } : null,
    pbs: s.filter((p) => p.pb && p.prevBest != null).length,
    clears: s.filter((p) => p.cleared).map((p) => p.version || p.title),
    timeMs: s.reduce((a, p) => a + (p.lengthMs || 0), 0),
    pp: s.reduce((a, p) => (p.pp != null && p.pp > a ? p.pp : a), 0) || null,
  };
}

function all() {
  return load();
}

module.exports = { init, add, best, session, all, sessionStart };
