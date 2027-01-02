// Builds a user-data dir with two fake osu!standard plays (one with the replay read, one with only
// tosu's live hit errors) and one real mania play, for looking at the analysis page.
//   node tests/make-std-fixture.js [dir]   (default /tmp/ud-anstd)
// Shapes follow docs/std-contract.md sections 1-3.
const fs = require("fs");
const path = require("path");

const dir = process.argv[2] || "/tmp/ud-anstd";
const real = "/tmp/ud-real";
fs.mkdirSync(path.join(dir, "plays"), { recursive: true });

// a seeded random, so the pictures stay the same between runs
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const gauss = () => Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd());
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
const sd = (a) => {
  const m = mean(a);
  return a.length > 1 ? Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length) : 0;
};

const cs = 4.2, od = 8.5, ar = 9.3;
const radius = 54.4 - 4.48 * cs;
const W = { 300: 80 - 6 * od, 100: 140 - 8 * od, 50: 200 - 10 * od };
const accOf = (c) => {
  const n = c[0] + c[1] + c[2] + c[3];
  return n ? ((300 * c[0] + 100 * c[1] + 50 * c[2]) / (300 * n)) * 100 : 0;
};

function judgeFake(nObjects) {
  const objects = [], hits = [];
  let t = 1500, combo = 0, maxCombo = 0;
  for (let i = 0; i < nObjects; i++) {
    t += [150, 150, 300, 150, 225][i % 5] + (i % 64 === 63 ? 2000 : 0);
    // a harder part in the middle: wider spread and more misses
    const hard = i > nObjects * 0.55 && i < nObjects * 0.7;
    if (rnd() < (hard ? 0.025 : 0.006)) {
      objects.push({ i, j: 3, hit: null });
      combo = 0;
      continue;
    }
    const err = Math.round(-5 + gauss() * (hard ? 19 : 13));
    if (Math.abs(err) > W[50]) {
      objects.push({ i, j: 3, hit: null });
      combo = 0;
      continue;
    }
    const j = Math.abs(err) <= W[300] ? 0 : Math.abs(err) <= W[100] ? 1 : 2;
    // aim: overshoot (+dx) by ~3px, a little to one side, inside the circle
    let dx, dy;
    do {
      dx = 3.1 + gauss() * (hard ? 13 : 10);
      dy = 0.8 + gauss() * (hard ? 11 : 8.5);
    } while (Math.hypot(dx, dy) > radius);
    const key = i % 2 ? "K2" : rnd() < 0.08 ? "M1" : "K1";
    // K2 a touch later and wider than K1
    const e = key === "K2" ? err + Math.round(gauss() * 6) + 2 : err;
    const jj = Math.abs(e) <= W[300] ? 0 : Math.abs(e) <= W[100] ? 1 : Math.abs(e) <= W[50] ? 2 : j;
    const ox = 256 + 180 * Math.sin(i / 7), oy = 192 + 130 * Math.cos(i / 5);
    hits.push({ i, t: t + e, err: e, x: +(ox + dx).toFixed(1), y: +(oy + dy).toFixed(1), dx: +dx.toFixed(2), dy: +dy.toFixed(2), key, j: jj });
    // every 6th object a slider that sometimes drops a tick (100 on the object, 300 head)
    const objJ = i % 6 === 0 && rnd() < 0.08 ? Math.max(jj, 1) : jj;
    objects.push({ i, j: objJ, hit: hits.length - 1 });
    combo++;
    maxCombo = Math.max(maxCombo, combo);
  }
  const counts = [0, 0, 0, 0];
  for (const o of objects) counts[o.j]++;
  const errs = hits.map((h) => h.err);
  const keys = ["K1", "K2", "M1", "M2"]
    .map((k) => {
      const hs = hits.filter((h) => h.key === k);
      if (!hs.length) return null;
      const c = [0, 0, 0, 0];
      for (const h of hs) c[h.j]++;
      return { key: k, n: hs.length, n300: c[0], n100: c[1], n50: c[2], acc: accOf(c), mean: mean(hs.map((h) => h.err)), ur: 10 * sd(hs.map((h) => h.err)) };
    })
    .filter(Boolean);
  const dist = hits.map((h) => Math.hypot(h.dx, h.dy));
  const aim = { dist: mean(dist), along: mean(hits.map((h) => h.dx)), across: mean(hits.map((h) => Math.abs(h.dy))), spread: sd(dist) };
  aim.r = { dist: aim.dist / radius, along: aim.along / radius, across: aim.across / radius, spread: aim.spread / radius };
  return { objects, hits, counts, acc: accOf(counts), maxCombo, ur: 10 * sd(errs), mean: mean(errs), keys, misses: objects.filter((o) => o.j === 3).length, aim };
}

const now = Date.now();
const atA = now - 3 * 3600e3, atB = now - 3600e3;
const std = judgeFake(620);
const base = { mode: "osu", checksum: "0123456789abcdef0123456789abcdef", title: "Blue Zenith", artist: "xi", version: "FOUR DIMENSIONS", creator: "Asphyxia", mods: "HD", rate: 1, stars: 6.42, grade: "A", failed: false, pauses: 0 };
const recA = { ...base, at: atA, acc: +std.acc.toFixed(2), counts: std.counts, maxCombo: std.maxCombo, pp: 312.4, ur: std.ur, stdKeys: std.keys, aim: std.aim, exact: true };
const playA = { v: 1, mode: "osu", rate: 1, mods: "HD", cs, ar, od, hitErrors: std.hits.map((h) => h.err), std, replay: true, exact: true };

// the second play: the replay isn't read yet, only tosu's live hit errors
const live = judgeFake(540);
const recB = { ...base, at: atB, mods: "HDHR", acc: +live.acc.toFixed(2), counts: live.counts, maxCombo: live.maxCombo, pp: 298.1, ur: live.ur, grade: "A" };
const playB = { v: 1, mode: "osu", rate: 1, mods: "HDHR", cs: Math.min(10, cs * 1.3), ar: 10, od: 10, hitErrors: live.hits.map((h) => h.err) };

const lines = [];
// history.js marks a play whose per-pattern accuracy is far from its accuracy as partial (no detail): skip those
const whole = (p) => {
  const ps = (p.patterns || []).filter((x) => x && x.n > 0 && x.acc != null);
  const n = ps.reduce((a, x) => a + x.n, 0);
  return !n || Math.abs(ps.reduce((a, x) => a + x.acc * x.n, 0) / n - p.acc) <= 1.5;
};
// one mania play from the real data, if there is one with its play file
try {
  const plays = new Set(fs.readdirSync(path.join(real, "plays")).map((n) => n.replace(/\.json$/, "")));
  const mania = fs.readFileSync(path.join(real, "history.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((p) => plays.has(String(p.at)) && !p.partial && p.keys && whole(p));
  const m = mania[mania.length - 1];
  if (m) {
    lines.push(JSON.stringify(m));
    fs.copyFileSync(path.join(real, "plays", `${m.at}.json`), path.join(dir, "plays", `${m.at}.json`));
    console.log("mania", m.at);
  }
} catch (e) {
  console.log("no mania play copied:", e.message);
}
lines.push(JSON.stringify(recA), JSON.stringify(recB));
fs.writeFileSync(path.join(dir, "history.jsonl"), lines.join("\n") + "\n");
fs.writeFileSync(path.join(dir, "plays", `${atA}.json`), JSON.stringify(playA));
fs.writeFileSync(path.join(dir, "plays", `${atB}.json`), JSON.stringify(playB));
if (!fs.existsSync(path.join(dir, "settings.json"))) fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ hubOnStart: true, startTosu: false }));
console.log("std with replay", atA, "std live only", atB);
