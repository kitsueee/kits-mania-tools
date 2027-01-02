// Runs the osu!standard playstyle classifier (StdStyle) on real maps and prints map -> label,
// the main features and how long each classification took.
// usage: node app/tests/stdstyle-test.js [folder with <md5>/map.osu] [-v]
"use strict";
const fs = require("fs"), path = require("path");
const StdCore = require("../renderer/js/stdcore.js");
const StdStyle = require("../renderer/js/stdstyle.js");

const dir = process.argv.slice(2).find((a) => !a.startsWith("-")) || "/home/claude/stdtest";
const verbose = process.argv.includes("-v");
let names = {};
try { for (const e of JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"))) names[e.md5] = e.map.split(/[\\/]/).pop().replace(/\.osu$/, ""); } catch {}

const pad = (s, n) => String(s).padEnd(n).slice(0, n);
let worst = 0, count = 0, bad = 0;
const out = [];
for (const md5 of fs.readdirSync(dir).sort()) {
  const file = path.join(dir, md5, "map.osu");
  if (!fs.existsSync(file)) continue;
  const text = fs.readFileSync(file, "utf8");
  const map = StdCore.parse(text);
  if (!map) continue;
  const t0 = process.hrtime.bigint();
  const r = StdStyle.classify(map, text);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  worst = Math.max(worst, ms);
  count++;
  if (!r || !r.main) bad++;
  out.push({ name: names[md5] || md5, r, ms, n: map.objects.length });
}
out.sort((a, b) => a.name.localeCompare(b.name));
for (const { name, r, ms, n } of out) {
  console.log(`${pad(name, 92)} ${pad(r.label, 28)} ${String(n).padStart(5)} obj ${ms.toFixed(1).padStart(5)}ms`);
  if (verbose) {
    const f = r.features;
    console.log(`    bpm ${f.bpm} ar ${f.ar} | jump ${f.jump} d${f.jumpDist} fast ${f.fastJump} sharp ${f.sharp} flow ${f.flow} | stream ${f.stream} spaced ${f.spaced} burst ${f.burst} death ${f.death} alt ${f.alt} dbl ${f.doubles} maxRun ${f.maxRun} | chg ${f.changes} odd ${f.odd} kick ${f.kick} rep ${f.repeat} sl ${f.slider}/${f.sliderTime} sv ${f.svSpread} scr ${f.onScreen}`);
    console.log(`    ${Object.entries(r.scores).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  }
}
// the fromText cache: a second lookup must not parse again
const first = out.length && fs.readdirSync(dir).find((d) => fs.existsSync(path.join(dir, d, "map.osu")));
if (first) {
  const text = fs.readFileSync(path.join(dir, first, "map.osu"), "utf8");
  const t0 = process.hrtime.bigint();
  const a = StdStyle.fromText(text, first, StdCore);
  const t1 = process.hrtime.bigint();
  const b = StdStyle.fromText(text, first, StdCore);
  const t2 = process.hrtime.bigint();
  console.log(`\nfromText: ${(Number(t1 - t0) / 1e6).toFixed(1)}ms first (parse + classify), ${(Number(t2 - t1) / 1e6).toFixed(3)}ms cached, same: ${a === b}`);
}
console.log(`${count} maps, slowest classify ${worst.toFixed(1)}ms${bad ? `, ${bad} without a label` : ""}`);
if (bad || worst > 20) process.exit(1);
