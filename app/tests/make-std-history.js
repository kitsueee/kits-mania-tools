// Builds a user-data dir with ~250 fake osu!standard plays over 120 days (slowly improving) plus the
// real mania history from /tmp/ud-real, for looking at the Progress page in both modes.
//   node tests/make-std-history.js [dir] [mode]   (default /tmp/ud-prog, "osu")
// Record shapes follow docs/std-contract.md section 2.
const fs = require("fs");
const path = require("path");

const dir = process.argv[2] || "/tmp/ud-prog";
const mode = process.argv[3] || "osu";
const real = "/tmp/ud-real";
fs.mkdirSync(path.join(dir, "plays"), { recursive: true });

let seed = 4242;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const gauss = () => Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd());
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const accOf = (c) => {
  const n = c[0] + c[1] + c[2] + c[3];
  return n ? ((300 * c[0] + 100 * c[1] + 50 * c[2]) / (300 * n)) * 100 : 0;
};

const MAPS = [
  ["Blue Zenith", "xi", "FOUR DIMENSIONS", "Asphyxia", 6.42],
  ["Freedom Dive", "xi", "FOUR DIMENSIONS", "Nakagawa-Kanon", 7.0],
  ["Harumachi Clover", "Hanatan", "Fiery's Extreme", "Fiery", 4.6],
  ["Teo", "Omoi", "Kroytz's Extra", "Kroytz", 5.9],
  ["Padoru", "Kano", "Insane", "Sotarks", 4.2],
  ["Sidetracked Day", "THE ORAL CIGARETTES", "Infinity", "Sotarks", 6.1],
  ["Kimi no Bouken", "Tomatsu Haruka", "Extra", "Monstrata", 5.3],
  ["Lunatic Princess", "ZUN", "Lunatic", "Mismagius", 5.6],
  ["Tsukinami", "Ice", "Extreme", "Kite", 4.9],
  ["Image Material", "Tatsh", "Scorpiour", "Garven", 6.7],
  ["Rainbow Tylenol", "Hyper Potions", "Taeyang's Expert", "Taeyang", 5.0],
  ["Night of Nights", "COOL&CREATE", "Flowering Night", "alacat", 4.4],
  ["Snow Halation", "u's", "Hard Candy", "Shiirn", 5.5],
  ["The Big Black", "The Quick Brown Fox", "WHO'S AFRAID OF THE BIG BLACK", "Blue Dragon", 6.9],
  ["Centipede", "Knife Party", "This isn't a map, just a simple visualisation", "Sotarks", 6.3],
  ["Chippy Song", "LeaF", "Insane", "Nevo", 4.0],
];
const hex = (i) => (i.toString(16).padStart(4, "0") + "ab12cd34ef56").repeat(2).slice(0, 32);

const now = Date.now(), DAY = 86400000;
const lines = [];
const N = 250;
for (let n = 0; n < N; n++) {
  const at = Math.round(now - 120 * DAY + (n / N) * 120 * DAY + rnd() * 0.4 * DAY);
  const prog = n / N; // 0..1 over the 120 days
  const mi = Math.floor(rnd() * MAPS.length);
  const [title, artist, version, creator, baseStars] = MAPS[mi];
  const r = rnd();
  const mods = baseStars <= 5 && r < 0.1 ? "HDDT" : baseStars <= 5 && r < 0.18 ? "DT" : r < 0.2 ? "HDHR" : r < 0.5 ? "HD" : "";
  const rate = mods.includes("DT") ? 1.5 : 1;
  const stars = +(baseStars * (mods.includes("DT") ? 1.38 : mods.includes("HR") ? 1.08 : 1)).toFixed(2);
  const hard = stars - (4.6 + prog * 1.0); // above what you're used to
  const accTarget = clamp(95.2 + prog * 2.2 - hard * 1.6 + gauss() * 1.2, 88.5, 99.6);
  const objects = Math.round(350 + rnd() * 900);
  const missRate = clamp(0.012 - prog * 0.006 + hard * 0.004 + gauss() * 0.003, 0, 0.05);
  const nMiss = Math.round(objects * missRate);
  const n50 = Math.round(objects * clamp((100 - accTarget) * 0.0012, 0, 0.02));
  const left = objects - nMiss - n50;
  // pick n100 so the accuracy lands near the target
  const want = (accTarget / 100) * 300 * objects - 50 * n50;
  const n100 = clamp(Math.round((300 * left - want) / 200), 0, left);
  const counts = [left - n100, n100, n50, nMiss];
  const acc = +accOf(counts).toFixed(2);
  const ur = +clamp(128 - prog * 30 + hard * 8 + gauss() * 8, 70, 180).toFixed(1);
  const maxCombo = Math.round(objects * (nMiss ? 0.15 + rnd() * 0.5 : 1) * 1.3);
  const pp = +clamp(Math.pow(stars, 2.6) * 4.2 * Math.pow(acc / 100, 18) * (1 - nMiss / objects * 6), 20, 480).toFixed(1);
  const grade = nMiss === 0 && acc > 98 ? "S" : acc > 95 ? "A" : acc > 90 ? "B" : "C";
  const rec = { at, mode: "osu", checksum: hex(mi * 7 + 1), title, artist, version, creator, mods, rate, acc, counts, maxCombo, pp, stars, ur, grade, failed: false, pauses: rnd() < 0.08 ? 1 : 0 };
  if (rnd() < 0.6) {
    // the replay was read: per key and aim
    const k2off = 0.5 + gauss() * 0.4 - prog * 0.3; // K2 a bit worse, closing in
    const k1 = Math.round(objects * 0.52), k2 = objects - nMiss - k1;
    const mk = (key, nn, a) => {
      const c3 = clamp(a, 80, 100);
      const n1 = Math.round(nn * (100 - c3) / 66), n3 = nn - n1;
      return { key, n: nn, n300: n3, n100: n1, n50: 0, acc: +accOf([n3, n1, 0, 0]).toFixed(2), mean: +(-4 + gauss() * 3).toFixed(2), ur: +(ur * (key === "K2" ? 1.05 : 0.97)).toFixed(1) };
    };
    const a1 = accOf([counts[0], counts[1], counts[2], 0]);
    rec.stdKeys = [mk("K1", k1, a1 + k2off / 2), mk("K2", k2, a1 - k2off / 2)];
    const radius = 54.4 - 4.48 * 4.2;
    const dist = clamp(15.5 - prog * 3 + hard * 1.2 + gauss() * 1.5, 7, 30);
    const along = clamp(2.4 - prog * 2.2 + gauss() * 1.2, -4, 6);
    const aim = { dist, along, across: dist * 0.55, spread: dist * 0.6 };
    aim.r = { dist: aim.dist / radius, along: aim.along / radius, across: aim.across / radius, spread: aim.spread / radius };
    rec.aim = aim;
    rec.exact = true;
  }
  lines.push(JSON.stringify(rec));
}
let mania = [];
try {
  mania = fs.readFileSync(path.join(real, "history.jsonl"), "utf8").split("\n").filter(Boolean);
} catch (e) {
  console.log("no mania history:", e.message);
}
fs.writeFileSync(path.join(dir, "history.jsonl"), [...mania, ...lines].join("\n") + "\n");
fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ hubOnStart: true, hubMode: mode, startTosu: false }));
console.log(`${lines.length} std plays, ${mania.length} mania plays, mode ${mode} -> ${dir}`);
