// Builds a user-data dir with ~120 fake osu!standard plays over the last 90 days (most with the
// replay read, so their play files carry a `std` result) plus the real mania history, for looking at
// Overall skills in both modes.
//   node tests/make-std-history-detail.js [dir]   (default /tmp/ud-skills)
// Shapes follow docs/std-contract.md sections 2-3. The fake player overshoots a little, drifts a
// touch right, is weaker on K1 than K2, hits ~4 ms early (UR ~170), fades late in long maps, misses
// more at high stars and is looser on DT.
const fs = require("fs");
const path = require("path");

const dir = process.argv[2] || "/tmp/ud-skills";
const real = "/tmp/ud-real";
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(path.join(dir, "plays"), { recursive: true });

let seed = 424242;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const gauss = () => Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd());
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
const sd = (a) => {
  const m = mean(a);
  return a.length > 1 ? Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length) : 0;
};
const accOf = (c) => {
  const n = c[0] + c[1] + c[2] + c[3];
  return n ? ((300 * c[0] + 100 * c[1] + 50 * c[2]) / (300 * n)) * 100 : 0;
};
const MAPS = [
  ["Blue Zenith", "xi", "FOUR DIMENSIONS", "Asphyxia"],
  ["Freedom Dive", "xi", "FOUR DIMENSIONS", "Nakagawa-Kanon"],
  ["Sidetracked Day", "THE ORAL CIGARETTES", "Infinity", "Azer"],
  ["Padoru", "Kuba Oms", "Hard", "Sotarks"],
  ["Harumachi Clover", "Hanatan", "Fiery's Extreme", "Sotarks"],
  ["Remote Control", "Kagamine Rin & Len", "Insane", "Mirash"],
  ["Big Black", "The Quick Brown Fox", "WHO'S AFRAID OF THE BIG BLACK", "Blue Dragon"],
  ["Shiori", "Ice", "Extra", "Monstrata"],
];

function play(stars, dt, nObjects, cs, od, recent) {
  const radius = 54.4 - 4.48 * cs;
  const W = { 300: 80 - 6 * od, 100: 140 - 8 * od, 50: 200 - 10 * od };
  const objects = [], hits = [];
  let t = 1200, combo = 0, maxCombo = 0;
  const hard = 1 + Math.max(0, stars - 5) * 0.1 + (dt ? 0.18 : 0);
  const tight = recent ? 0.88 : 1; // aim a little tighter lately
  for (let i = 0; i < nObjects; i++) {
    t += [230, 230, 460, 230, 345][i % 5] + (i % 80 === 79 ? 1800 : 0);
    const late = i / nObjects; // fading: the last 30% is looser
    const fade = late > 0.7 ? 1 + (late - 0.7) * 1.2 : 1;
    const missP = 0.004 * hard * hard * (stars > 6 ? 1.8 : 1) * fade;
    if (rnd() < missP) {
      objects.push({ i, j: 3, hit: null });
      combo = 0;
      continue;
    }
    const key = i % 2 ? "K2" : rnd() < 0.06 ? "M1" : "K1";
    const kW = key === "K2" ? 0.9 : 1.05; // K1 weaker
    const err = Math.round(-4 + gauss() * 17 * hard * fade * kW);
    if (Math.abs(err) > W[50]) {
      objects.push({ i, j: 3, hit: null });
      combo = 0;
      continue;
    }
    const j = Math.abs(err) <= W[300] ? 0 : Math.abs(err) <= W[100] ? 1 : 2;
    let dx, dy, tries = 0;
    do {
      dx = 3.4 + gauss() * 9.5 * hard * fade * tight;
      dy = 1.6 + gauss() * 8 * hard * fade * tight;
    } while (Math.hypot(dx, dy) > radius && ++tries < 20);
    const ox = 256 + 180 * Math.sin(i / 7), oy = 192 + 130 * Math.cos(i / 5);
    hits.push({ i, t: t + err, err, x: +(ox + dx).toFixed(1), y: +(oy + dy).toFixed(1), dx: +dx.toFixed(2), dy: +dy.toFixed(2), key, j });
    objects.push({ i, j: i % 6 === 0 && rnd() < 0.06 ? Math.max(j, 1) : j, hit: hits.length - 1 });
    combo++;
    maxCombo = Math.max(maxCombo, combo);
  }
  const counts = [0, 0, 0, 0];
  for (const o of objects) counts[o.j]++;
  const errs = hits.map((h) => h.err);
  const keys = ["K1", "K2", "M1", "M2"].map((k) => {
    const hs = hits.filter((h) => h.key === k);
    if (!hs.length) return null;
    const c = [0, 0, 0, 0];
    for (const h of hs) c[h.j]++;
    return { key: k, n: hs.length, n300: c[0], n100: c[1], n50: c[2], acc: accOf(c), mean: mean(hs.map((h) => h.err)), ur: 10 * sd(hs.map((h) => h.err)) };
  }).filter(Boolean);
  const dist = hits.map((h) => Math.hypot(h.dx, h.dy));
  const aim = { dist: mean(dist), along: mean(hits.map((h) => h.dx)), across: mean(hits.map((h) => Math.abs(h.dy))), spread: sd(dist) };
  aim.r = { dist: aim.dist / radius, along: aim.along / radius, across: aim.across / radius, spread: aim.spread / radius };
  return { hits, counts, acc: accOf(counts), ur: 10 * sd(errs), mean: mean(errs), keys, misses: counts[3], aim, objects, radius, maxCombo };
}

const now = Date.now();
const lines = [];
const N = 120;
for (let k = 0; k < N; k++) {
  const at = Math.round(now - 90 * 86400000 + ((k + rnd() * 0.6) / N) * 90 * 86400000 - 3600e3);
  const m = MAPS[Math.floor(rnd() * MAPS.length)];
  const stars = +(3.2 + rnd() * 4.2).toFixed(2);
  const dt = rnd() < 0.2;
  const hr = !dt && rnd() < 0.25;
  const mods = (rnd() < 0.5 ? "HD" : "") + (dt ? "DT" : hr ? "HR" : "");
  const cs = hr ? 5.2 : 4, od = hr ? 10 : 8.5;
  const n = 300 + Math.floor(rnd() * 900);
  const std = play(stars, dt, n, cs, od, at > now - 30 * 86400000);
  const withReplay = rnd() > 0.08;
  const rec = { at, mode: "osu", checksum: (k % MAPS.length).toString(16).padStart(32, "0"), title: m[0], artist: m[1], version: m[2], creator: m[3], mods, rate: dt ? 1.5 : 1, acc: +std.acc.toFixed(2), counts: std.counts, maxCombo: std.maxCombo, pp: +(stars * 45 * (std.acc / 100) ** 6).toFixed(1), stars, ur: +std.ur.toFixed(2), grade: std.acc > 95 ? "S" : std.acc > 90 ? "A" : "B", failed: false, pauses: 0 };
  const file = { v: 1, mode: "osu", rate: rec.rate, mods, cs, ar: 9.3, od, hitErrors: std.hits.map((h) => h.err) };
  if (withReplay) Object.assign(rec, { stdKeys: std.keys, aim: std.aim, exact: true }), Object.assign(file, { std, replay: true, exact: true });
  lines.push([at, JSON.stringify(rec)]);
  fs.writeFileSync(path.join(dir, "plays", `${at}.json`), JSON.stringify(file));
}
// the real mania history and its play files
try {
  for (const l of fs.readFileSync(path.join(real, "history.jsonl"), "utf8").split("\n").filter(Boolean)) lines.push([JSON.parse(l).at, l]);
  for (const f of fs.readdirSync(path.join(real, "plays"))) fs.copyFileSync(path.join(real, "plays", f), path.join(dir, "plays", f));
} catch (e) {
  console.log("no mania history copied:", e.message);
}
lines.sort((a, b) => a[0] - b[0]);
fs.writeFileSync(path.join(dir, "history.jsonl"), lines.map((x) => x[1]).join("\n") + "\n");
fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ hubOnStart: true, hubMode: "osu" }));
console.log(`${N} std plays and ${lines.length - N} mania plays in ${dir}`);
