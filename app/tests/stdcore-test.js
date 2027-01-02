// Runs StdCore against real osu!standard plays and compares with what osu!stable recorded in the
// replay header (300/100/50/miss and max combo).
// usage: node app/tests/stdcore-test.js [folder with <md5>/map.osu + replay.osr] [-v]
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const StdCore = require("../renderer/js/stdcore.js");

// replay-core.js is a page script (it sets window.MFReplayCore); load it into a sandbox for its LZMA decoder
const sandbox = { window: {}, TextDecoder, Uint8Array, Uint16Array, DataView, Math, Number, Error };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../renderer/js/replay-core.js"), "utf8"), sandbox);
const lzma = sandbox.window.MFReplayCore.lzmaDecompress;

const dir = process.argv.slice(2).find(a => !a.startsWith("-")) || "/home/claude/stdtest";
const verbose = process.argv.includes("-v");
const modNames = m => [["EZ", 2], ["HD", 8], ["HR", 16], ["NC", 512], ["DT", 64], ["HT", 256], ["FL", 1024], ["RX", 128], ["AP", 8192]]
  .filter(([n, b]) => m & b && !(n === "DT" && m & 512)).map(x => x[0]).join("") || "NM";

const rows = [];
for (const md5 of fs.readdirSync(dir).sort()) {
  const d = path.join(dir, md5);
  if (!fs.existsSync(path.join(d, "replay.osr"))) continue;
  const rep = StdCore.readOsr(fs.readFileSync(path.join(d, "replay.osr")), lzma);
  const map = StdCore.parse(fs.readFileSync(path.join(d, "map.osu"), "utf8"), { hr: rep.hr, ez: rep.ez, rate: rep.rate });
  const t0 = process.hrtime.bigint();
  const res = StdCore.judge(map, rep.frames, { rate: rep.rate, mods: rep.mods });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  rows.push({ md5, mods: modNames(rep.mods), want: rep.counts, got: res.counts, wc: rep.maxCombo, gc: res.maxCombo, ms, n: map.objects.length, res, map });
}

const pad = (s, n) => String(s).padStart(n);
console.log("play      mods   objs | osu! 300/100/50/miss  combo | ours 300/100/50/miss  combo |  d100  d50 dmiss dcombo   ms");
let exactMiss = 0, close = 0, exact = 0, comboOk = 0, worst = 0;
for (const r of rows) {
  const d = r.got.map((v, i) => v - r.want[i]), dc = r.gc - r.wc;
  if (d[3] === 0) exactMiss++;
  if (d[3] === 0 && Math.abs(d[1]) <= 2 && Math.abs(d[2]) <= 2) close++;
  if (d.every(x => x === 0)) exact++;
  if (dc === 0) comboOk++;
  worst = Math.max(worst, r.ms);
  console.log(`${r.md5.slice(0, 8)}  ${r.mods.padEnd(6)} ${pad(r.n, 4)} | ${pad(r.want.join("/"), 18)} ${pad(r.wc, 6)} | ${pad(r.got.join("/"), 18)} ${pad(r.gc, 6)} | ${pad(d[1], 5)} ${pad(d[2], 4)} ${pad(d[3], 5)} ${pad(dc, 6)} ${pad(r.ms.toFixed(1), 5)}`);
  if (verbose) {
    const bad = r.res.objects.filter(o => o.j === 3).map(o => { const m = r.map.objects[o.i]; return `${m.kind[0]}${o.i}@${Math.round(m.t)}`; });
    console.log("          misses: " + bad.join(" "));
  }
}
console.log(`\n${rows.length} plays: ${exact} exact, ${exactMiss} exact misses, ${close} within 2 of 100s/50s with exact misses, ${comboOk} exact max combo; slowest judge ${worst.toFixed(1)} ms`);
