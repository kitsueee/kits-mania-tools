// A stand-in for tosu playing an osu!standard map: serves a real std .osu (cut to ~LEN ms so a run
// is short), and sends v2 every 150ms and precise every 10ms, with std hits, combo, pp, UR,
// hit errors and K1/K2/M1/M2 counts, then the results screen (state 7).
// env: PORT, MAP (a std .osu), LEN (ms of the map to play), TITLE, VERSION, MODS, RATE, FAIL=1, MENU_AFTER=1
// Run with NODE_PATH pointing at a node_modules that has "ws".
const http = require("http");
const fs = require("fs");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); }
const r = rng(7);

const MAPFILE = process.env.MAP || "/home/claude/stdtest/0a6312ca3b69d8781e0cbc20546c71d5/map.osu";
const LEN = +(process.env.LEN || 25000);
const full = fs.readFileSync(MAPFILE, "utf8").replace(/\r/g, "");
const get = (k) => { const m = full.match(new RegExp(`^${k}\\s*:\\s*(.*)$`, "m")); return m ? m[1].trim() : ""; };
const OD = +get("OverallDifficulty") || 8, CS = +get("CircleSize") || 4, AR = +get("ApproachRate") || OD, HP = +get("HPDrainRate") || 5;

// cut the map: only the objects in the first LEN ms of it
const [head, objText] = full.split("[HitObjects]\n");
const allObjs = objText.split("\n").filter((l) => l.trim());
const t0 = +allObjs[0].split(",")[2];
const kept = allObjs.filter((l) => +l.split(",")[2] <= t0 + LEN);
const osuText = `${head}[HitObjects]\n${kept.join("\n")}\n`;
const checksum = crypto.createHash("md5").update(osuText).digest("hex");
const objs = kept.map((l) => { const f = l.split(","); const type = +f[3]; return { t: +f[2], spinner: !!(type & 8), slider: !!(type & 2), end: type & 8 ? +f[5] : +f[2] }; });
const lastT = Math.max(...objs.map((o) => o.end));

// the player: a lean a bit early, some spread, a few misses
const W = { 300: 80 - 6 * OD, 100: 140 - 8 * OD, 50: 200 - 10 * OD };
const events = []; // { t, e (ms) | null for a miss, j: 0 300 / 1 100 / 2 50 / 3 miss, key }
let alt = 0;
for (const o of objs) {
  if (o.spinner) { events.push({ t: o.end, e: null, j: 0, spin: true }); continue; }
  if (r() < 0.015) { events.push({ t: o.t + W[50], e: null, j: 3 }); continue; }
  const e = Math.round(-4 + gauss(r) * 13);
  const a = Math.abs(e);
  const j = a <= W[300] ? 0 : a <= W[100] ? 1 : a <= W[50] ? 2 : 3;
  events.push({ t: o.t + e, e: j === 3 ? null : e, j, key: alt++ % 2 ? "k2" : "k1" });
}
events.sort((a, b) => a.t - b.t);

const LEAD = 2000;
const start = Date.now() + 1500;
const mapTime = () => Date.now() - start - LEAD + t0; // map time now
const endAt = lastT + 1200;

function snapshot(mt) {
  const done = events.filter((x) => x.t <= mt);
  const c = [0, 0, 0, 0];
  let combo = 0, max = 0;
  for (const x of done) {
    c[x.j]++;
    if (x.j === 3) combo = 0;
    else combo++;
    max = Math.max(max, combo);
  }
  const tot = c.reduce((a, b) => a + b, 0);
  const acc = tot ? ((300 * c[0] + 100 * c[1] + 50 * c[2]) / (300 * tot)) * 100 : 100;
  const errs = done.filter((x) => x.e != null).map((x) => x.e);
  const mean = errs.length ? errs.reduce((a, b) => a + b, 0) / errs.length : 0;
  const ur = errs.length ? 10 * Math.sqrt(errs.reduce((a, b) => a + (b - mean) ** 2, 0) / errs.length) : 0;
  const frac = Math.min(1, done.length / events.length);
  const keys = { k1: { isPressed: false, count: 0 }, k2: { isPressed: false, count: 0 }, m1: { isPressed: false, count: 0 }, m2: { isPressed: false, count: 0 } };
  for (const x of done) if (x.key) keys[x.key].count++;
  const lastKey = done.filter((x) => x.key).pop();
  if (lastKey && mt - lastKey.t < 60) keys[lastKey.key].isPressed = true;
  return { c, combo, max, acc, errs, ur, frac, keys, rank: c[3] === 0 && c[2] === 0 && acc > 93 ? (acc >= 100 ? "X" : "S") : acc > 90 ? "A" : "B" };
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname.startsWith("/files/beatmap/background")) { res.writeHead(200, { "Content-Type": "image/png" }); return res.end(fs.readFileSync("/home/claude/app/renderer/demo-bg.png")); }
  if (u.pathname.startsWith("/files/beatmap/file")) { res.writeHead(200, { "Access-Control-Allow-Origin": "*" }); return res.end(osuText); }
  if (u.pathname.startsWith("/json/v2")) { res.writeHead(200); return res.end("{}"); }
  res.writeHead(404); res.end();
});
const wss = new WebSocketServer({ noServer: true });
server.on("upgrade", (req, sock, head) => wss.handleUpgrade(req, sock, head, (ws) => {
  const p = new URL(req.url, "http://x").pathname;
  if (p === "/websocket/v2") {
    const iv = setInterval(() => {
      const mt = mapTime();
      const failed = !!process.env.FAIL && mt > t0 + LEN / 2;
      const playing = mt > t0 - LEAD - 1000 && mt < endAt && !failed;
      const s = snapshot(Math.min(mt, endAt));
      const state = playing ? 2 : process.env.MENU_AFTER && mt > endAt + 8000 ? 5 : failed ? 2 : 7;
      const mods = { checksum: "", number: 0, name: process.env.MODS || "", array: (process.env.MODS || "").match(/../g) || [], rate: +(process.env.RATE || 1) };
      const hits = { 0: s.c[3], 50: s.c[2], 100: s.c[1], 300: s.c[0], geki: 0, katu: 0, sliderBreaks: 0, sliderEndHits: 0, smallTickHits: 0, largeTickHits: 0 };
      const ppFull = 312.4;
      ws.send(JSON.stringify({
        state: { number: state, name: state === 2 ? "play" : state === 7 ? "resultScreen" : "selectPlay" },
        client: "stable",
        game: { paused: false, focused: true },
        profile: { name: "ashga" },
        settings: { skin: { name: "Test Skin" }, leaderboard: { visible: false } },
        leaderboard: [],
        beatmap: {
          isKiai: false, isBreak: false, isConvert: false,
          time: { live: mt, firstObject: t0, lastObject: lastT, mp3Length: lastT + 5000 },
          status: { number: 4, name: "ranked" }, checksum, id: +get("BeatmapID") || 0, set: +get("BeatmapSetID") || 0,
          mode: { number: 0, name: "osu" },
          artist: get("Artist"), title: process.env.TITLE || get("Title"), mapper: get("Creator"), version: process.env.VERSION || get("Version"),
          stats: {
            stars: { live: 5.1 * Math.min(1, s.frac + 0.2), aim: 2.6, speed: 2.3, total: 5.87 },
            ar: { original: AR, converted: AR }, cs: { original: CS, converted: CS }, od: { original: OD, converted: OD }, hp: { original: HP, converted: HP },
            bpm: { realtime: 180, common: 180, min: 180, max: 180 },
            objects: { circles: objs.filter((o) => !o.slider && !o.spinner).length, sliders: objs.filter((o) => o.slider).length, spinners: objs.filter((o) => o.spinner).length, holds: 0, total: objs.length },
            hitWindow: { great: W[300], ok: W[100], meh: W[50], miss: 400 },
            maxCombo: Math.round(objs.length * 1.4),
          },
        },
        play: {
          failed, playerName: "ashga", mode: { number: 0, name: "osu" }, score: Math.round(4e6 * s.frac), accuracy: s.acc,
          healthBar: { normal: 100, smooth: 100 }, hits, hitErrorArray: s.errs, combo: { current: s.combo, max: s.max }, mods,
          rank: { current: s.rank, maxThisPlay: s.rank },
          pp: { current: ppFull * s.frac * (s.acc / 100) ** 6, fc: ppFull * (s.acc / 100) ** 5, maxAchieved: 0, maxAchievable: ppFull, detailed: {} },
          unstableRate: s.ur,
        },
        resultsScreen: state === 7 ? {
          scoreId: 0, playerName: "ashga", mode: { number: 0, name: "osu" }, score: 4e6, accuracy: s.acc, name: "ashga", hits, mods, maxCombo: s.max, rank: s.rank,
          pp: { current: ppFull * (s.acc / 100) ** 6, fc: ppFull * (s.acc / 100) ** 5 }, createdAt: new Date().toISOString(),
        } : { mode: { number: 0, name: "osu" }, hits: {}, pp: {} },
        folders: {}, files: {}, directPath: {},
      }));
    }, 150);
    ws.on("close", () => clearInterval(iv));
  } else if (p === "/websocket/v2/precise") {
    const iv = setInterval(() => {
      const s = snapshot(Math.min(mapTime(), endAt));
      ws.send(JSON.stringify({ keys: s.keys, hitErrors: s.errs, tourney: [] }));
    }, 10);
    ws.on("close", () => clearInterval(iv));
  } else ws.on("message", () => {});
}));
server.listen(+process.env.PORT || 24050, () => console.log("fake std tosu on", process.env.PORT || 24050, "objects:", objs.length, "checksum:", checksum, "ends at map", endAt, "(song", endAt - t0 + LEAD, "ms after start)"));
