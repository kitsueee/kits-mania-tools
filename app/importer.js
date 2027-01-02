// Brings in the plays you made before Kits Rhythm Game Tools kept a history, from osu!stable's own local
// scores (scores.db in the game folder), so the prediction and the Progress page don't start empty.
// Each score becomes a history record like the ones the overlay saves. When osu! still has the
// score's replay (Data\r\<map md5>-<time>.osr), the replay is judged note by note against the map,
// which gives the accuracy per pattern, per finger and per hand, and a full play analysis.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const engine = require("./renderer/js/engine.js");
const localscores = require("./localscores");
const { classify } = require("./library");
const holds = require("./holds");

// osu!'s mod bits
const MOD = { NF: 1, EZ: 2, TD: 4, HD: 8, HR: 16, SD: 32, DT: 64, RX: 128, HT: 256, NC: 512, FL: 1024, AT: 2048, SO: 4096, AP: 8192, PF: 16384, FI: 1 << 20, RD: 1 << 21, CN: 1 << 22, TP: 1 << 23, CO: 1 << 25, V2: 1 << 29, MR: 1 << 30 };
const KEY_MODS = (1 << 15) | (1 << 16) | (1 << 17) | (1 << 18) | (1 << 19) | (1 << 24) | (1 << 26) | (1 << 27) | (1 << 28);
// the order the overlay shows mods in (display.js readMods)
const ORDER = ["EZ", "NF", "HD", "FI", "FL", "HT", "DC", "HR", "DT", "NC", "SD", "PF", "RD", "MR", "IN", "HO", "CO", "DS", "AU", "AT", "CN", "RX", "AP", "SO", "TP", "V2", "SV2", "SC"];
function modList(mods) {
  const on = Object.keys(MOD).filter((k) => mods & MOD[k]);
  return on.filter((x) => !(x === "DT" && on.includes("NC")) && !(x === "SD" && on.includes("PF"))).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
}
const rateOf = (mods) => (mods & (MOD.DT | MOD.NC) ? 1.5 : mods & MOD.HT ? 0.75 : 1);
const accOf = (c) => {
  const n = c[0] + c[1] + c[2] + c[3] + c[4] + c[5];
  return n ? ((300 * (c[0] + c[1]) + 200 * c[2] + 100 * c[3] + 50 * c[4]) / (300 * n)) * 100 : null;
};
// osu!stable's mania grades (SS with Hidden etc. shown as SS, like the overlay does)
const gradeOf = (acc) => (acc >= 100 ? "SS" : acc > 95 ? "S" : acc > 90 ? "A" : acc > 80 ? "B" : acc > 70 ? "C" : "D");
// dan course maps, by name (display.js isDanMap)
const DAN_WORD = /\bdan\b|段/i;
const DAN_HINT = /reform|dan\s*course|ln\s*dan|dan\s*pack|dan\s*~|~\s*dan|\b\d+(st|nd|rd|th)\s*dan\b|\b(alpha|beta|gamma|delta|epsilon|emik|zeta|eta|theta|iota|kappa|azimuth|zenith|stellium)\b/i;
const isDanText = (t) => DAN_WORD.test(t) && DAN_HINT.test(t);
const PATTERNS = ["stream", "jumpstream", "handstream", "jack", "chordjack", "ln"];
const PAT_CODE = { stream: "s", jumpstream: "j", handstream: "h", jack: "k", chordjack: "c", ln: "l" };
// .osr names carry Windows file time; scores.db and .osr headers carry .NET ticks (both UTC)
const FILETIME_OFFSET = 504911232000000000n;

// ---- osu!stable's judging, from a replay ----
// Column by column: a press takes the earliest note still open in its column (too early, inside
// the miss window: a miss); a note not hit by the end of its 100 window is a miss; a long note is
// judged from its start and release together (ScoreV1), and one still held well past its end on
// its start, at most a 200. frames: [{ time, keys }] in song time. Returns each note's judgement
// (0 MAX … 5 miss), in map.notes order, and the long note release errors.
function judgeReplay(map, frames, w, mirror) {
  const keys = map.keys, MISS = engine.MISS, notes = map.notes;
  const cols = Array.from({ length: keys }, () => []);
  notes.forEach((n, i) => cols[mirror ? keys - 1 - n.col : n.col] && cols[mirror ? keys - 1 - n.col : n.col].push(i));
  for (const l of cols) l.sort((a, b) => notes[a].time - notes[b].time);
  const out = new Array(notes.length).fill(null), ptr = new Array(keys).fill(0), hold = new Array(keys).fill(null);
  const releases = [];
  const late = w[3];
  const settle = (c, t) => {
    const h = hold[c];
    if (h && t > notes[h.i].end + late) {
      out[h.i] = Math.max(2, engine.judgeTap(h.eh, w));
      hold[c] = null;
    }
    while (ptr[c] < cols[c].length && !hold[c]) {
      const i = cols[c][ptr[c]];
      if (t - notes[i].time > late) (out[i] = MISS), ptr[c]++;
      else break;
    }
  };
  let prev = 0;
  for (const f of frames) {
    const k = f.keys >>> 0;
    for (let c = 0; c < keys; c++) {
      const was = (prev >> c) & 1, now = (k >> c) & 1;
      if (was === now) continue;
      settle(c, f.time);
      if (now) {
        if (hold[c]) continue;
        const i = cols[c][ptr[c]];
        if (i == null) continue;
        const e = f.time - notes[i].time;
        if (-e > w[5]) continue;
        ptr[c]++;
        const j = engine.judgeTap(e, w);
        if (notes[i].end == null || j === MISS) out[i] = j;
        else hold[c] = { i, eh: e };
      } else if (hold[c]) {
        const h = hold[c], et = f.time - notes[h.i].end;
        out[h.i] = engine.judgeHold(h.eh, et, w);
        releases.push(et);
        hold[c] = null;
      }
    }
    prev = k;
  }
  for (let c = 0; c < keys; c++) settle(c, Infinity);
  return { judgements: out.map((j) => (j == null ? MISS : j)), releases };
}

// fingers as the overlay names them (display.js layout)
const NAMES = ["Pinky", "Ring", "Middle", "Index", "Thumb"];
const handNames = (n) => (n <= 4 ? NAMES.slice(4 - n, 4) : NAMES.slice(0, 5));
function layout(keys, middle) {
  const half = Math.floor(keys / 2), left = handNames(half), right = handNames(half).reverse(), rows = [];
  for (let c = 0; c < keys; c++) {
    if (c < half) rows.push({ col: c, hand: "L", finger: left[c] });
    else if (keys % 2 && c === half) rows.push({ col: c, hand: middle === "left" ? "L" : middle === "right" ? "R" : "T", finger: "Thumb" });
    else rows.push({ col: c, hand: "R", finger: right[c - (keys - half)] });
  }
  return rows;
}

// per pattern, finger and hand, from each note's judgement (like display.js playBreakdown)
function breakdown(map, js, rate, mirror, opts) {
  const o = opts || {};
  const kinds = classify(map.notes, rate);
  const pat = {}, col = Array.from({ length: map.keys }, () => [0, 0, 0, 0, 0, 0]), all = [0, 0, 0, 0, 0, 0];
  map.notes.forEach((n, i) => {
    const j = js[i];
    (pat[kinds[i]] ||= [0, 0, 0, 0, 0, 0])[j]++;
    const c = mirror ? map.keys - 1 - n.col : n.col;
    if (col[c]) col[c][j]++;
    all[j]++;
  });
  const patterns = PATTERNS.map((k) => ({ k, n: pat[k] ? pat[k].reduce((a, b) => a + b, 0) : 0, acc: pat[k] ? accOf(pat[k]) : null })).filter((p) => p.n >= 10);
  const rows = layout(map.keys, o.middle);
  const fingers = rows.map((r) => ({ label: o.names === "columns" ? `Col ${r.col + 1}` : `${r.hand === "T" ? "" : r.hand + " "}${r.finger}`, acc: accOf(col[r.col]) }));
  const hands = [];
  for (const [h, label] of [["L", "Left"], ["R", "Right"]]) {
    const c = [0, 0, 0, 0, 0, 0];
    for (const r of rows) if (r.hand === h) for (let j = 0; j < 6; j++) c[j] += col[r.col][j];
    if (c.some((x) => x)) hands.push({ label, acc: accOf(c) });
  }
  return { patterns, fingers, hands, counts: all, kinds };
}

// ---- finding things ----
let scoresCache = null; // { file, mtime, list }
function readScores(folder) {
  const file = path.join(folder, "scores.db");
  const mtime = fs.statSync(file).mtimeMs;
  if (scoresCache && scoresCache.file === file && scoresCache.mtime === mtime) return scoresCache.list;
  const byMd5 = localscores.parse(fs.readFileSync(file), { std: true });
  const list = [];
  for (const l of byMd5.values()) list.push(...l);
  scoresCache = { file, mtime, list };
  return list;
}

// what's there to import: the players in scores.db (most scores first), and how many are new
// skipped: keys (md5|ticks) of scores an earlier import couldn't add (map not found, or a convert),
// so they aren't counted as new every time
function info(folder, history, player, skipped) {
  if (!folder) return { ok: false, reason: "folder" };
  let scores;
  try {
    scores = readScores(folder);
  } catch (e) {
    return { ok: false, reason: fs.existsSync(path.join(folder, "scores.db")) ? "read" : "noscores", folder };
  }
  // per player: all their scores, and how many are osu!mania and osu!standard
  const names = new Map();
  for (const s of scores) {
    const p = names.get(s.player) || { name: s.player, n: 0, mania: 0, std: 0 };
    p.n++;
    if (s.mode === 0) p.std++;
    else p.mania++;
    names.set(s.player, p);
  }
  const players = [...names.values()].sort((a, b) => b.n - a.n);
  const pick = (player && players.find((p) => p.name.toLowerCase() === String(player).toLowerCase())) || players[0] || null;
  const imported = history.all().filter((p) => p.imported).length;
  let fresh = 0, freshMania = 0, freshStd = 0;
  const index = dupIndex(history.all());
  let skippedHere = 0;
  if (pick)
    for (const s of scores) {
      if (s.player !== pick.name || !hitSome(s) || isDup(index, s)) continue;
      if (skipped && skipped.has(`${s.md5}|${s.ticks}`)) skippedHere++;
      else (fresh++, s.mode === 0 ? freshStd++ : freshMania++);
    }
  return { ok: true, folder, players, player: pick ? pick.name : null, total: scores.length, fresh, freshMania, freshStd, skipped: skippedHere, imported, replays: fs.existsSync(path.join(folder, "Data", "r")) };
}

// anything hit at all (not a quit at the start): std counts are [300, 100, 50, miss], mania's [MAX … 50, miss]
const hitSome = (s) => (s.mode === 0 ? s.counts.slice(0, 3) : s.counts.slice(0, 5)).some((x) => x);

// already saved: the same map within a minute, or the same map, rate and judgements (or the same
// judgements within a minute, for a map edited since). dupIndex(plays) once, then isDup per score.
function dupIndex(plays) {
  const byMap = new Map(), byCounts = new Map();
  for (const p of plays) {
    if (!byMap.has(p.checksum)) byMap.set(p.checksum, []);
    byMap.get(p.checksum).push(p);
    if (Array.isArray(p.counts)) {
      const k = p.counts.join(",");
      if (!byCounts.has(k)) byCounts.set(k, []);
      byCounts.get(k).push(p);
    }
  }
  return { byMap, byCounts };
}
function isDup(index, s) {
  const counts = s.counts.join(",");
  if ((index.byMap.get(s.md5) || []).some((p) => Math.abs(p.at - s.at) < 60000 || (Math.abs((p.rate || 1) - s.rate) < 0.001 && Array.isArray(p.counts) && p.counts.join(",") === counts))) return true;
  return (index.byCounts.get(counts) || []).some((p) => Math.abs(p.at - s.at) < 60000);
}

// md5 → .osu file: the library first, then (for anything it hasn't got) every .osu in Songs
async function mapIndex(md5s, libraryMaps, songs, progress) {
  const found = new Map();
  for (const m of libraryMaps || []) if (m.md5 && md5s.has(m.md5) && fs.existsSync(m.file)) found.set(m.md5, m.file);
  if (found.size >= md5s.size || !songs) return found;
  const known = new Set((libraryMaps || []).map((m) => m.file));
  let sets = [];
  try {
    sets = await fs.promises.readdir(songs, { withFileTypes: true });
  } catch {
    return found;
  }
  let done = 0;
  for (const d of sets) {
    done++;
    if (progress && done % 50 === 0) progress(done, sets.length);
    if (!d.isDirectory()) continue;
    let names = [];
    try {
      names = await fs.promises.readdir(path.join(songs, d.name));
    } catch {
      continue;
    }
    for (const n of names) {
      if (!/\.osu$/i.test(n)) continue;
      const f = path.join(songs, d.name, n);
      if (known.has(f)) continue;
      try {
        const h = crypto.createHash("md5").update(await fs.promises.readFile(f)).digest("hex");
        if (md5s.has(h) && !found.has(h)) found.set(h, f);
      } catch {}
    }
    if (found.size >= md5s.size) break;
  }
  return found;
}

// the replay header, without unpacking the key presses
function osrHeader(buf) {
  let o = 0;
  const str = () => {
    const t = buf[o++];
    if (t === 0) return "";
    if (t !== 0x0b) throw new Error("bad string");
    let len = 0, shift = 0, b;
    do {
      b = buf[o++];
      len |= (b & 0x7f) << shift;
      shift += 7;
    } while (b & 0x80);
    const s = buf.toString("utf8", o, o + len);
    o += len;
    return s;
  };
  const mode = buf[o++];
  o += 4;
  const beatmapHash = str(), player = str(), replayHash = str();
  o += 12 + 4 + 2 + 1 + 4;
  str();
  const ticks = buf.readBigInt64LE(o);
  return { mode, beatmapHash: beatmapHash.toLowerCase(), player, replayHash, ticks: ticks.toString() };
}

// Data\r listed by map md5: [{ file, ft (file time from the name) }]
function replayFiles(folder) {
  const dir = path.join(folder, "Data", "r"), out = new Map();
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return out;
  }
  for (const n of names) {
    const m = /^([0-9a-f]{32})-(\d+)\.osr$/i.exec(n);
    if (!m) continue;
    const k = m[1].toLowerCase();
    if (!out.has(k)) out.set(k, []);
    out.get(k).push({ file: path.join(dir, n), ft: BigInt(m[2]) });
  }
  return out;
}
function findReplay(files, s) {
  const list = files.get(s.md5);
  if (!list) return null;
  const ticks = BigInt(s.ticks), want = ticks - FILETIME_OFFSET;
  // the exact name first, then any within two minutes whose header says it's this score
  const near = list.filter((x) => x.ft === want || (x.ft > want ? x.ft - want : want - x.ft) < 1200000000n).sort((a, b) => Number((a.ft > want ? a.ft - want : want - a.ft) - (b.ft > want ? b.ft - want : want - b.ft)));
  for (const x of near) {
    try {
      const fd = fs.openSync(x.file, "r");
      const buf = Buffer.alloc(4096);
      const n = fs.readSync(fd, buf, 0, 4096, 0);
      fs.closeSync(fd);
      const h = osrHeader(buf.subarray(0, n));
      if (h.mode !== (s.mode === 0 ? 0 : 3) || h.beatmapHash !== s.md5) continue;
      if ((s.replayMd5 && h.replayHash === s.replayMd5) || h.ticks === s.ticks) return x.file;
    } catch {}
  }
  return null;
}

// one score → { rec, analysis } (analysis only with a replay)
async function buildRecord(s, file, ctx) {
  const bytes = await fs.promises.readFile(file);
  const text = bytes.toString("utf8");
  const map = engine.parseOsu(text);
  if (map.mode !== 3) return { skip: "convert" };
  if (!map.notes.length) return { skip: "nomap" };
  const meta = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^(Title|TitleUnicode|Artist|ArtistUnicode|Version|BeatmapID|BeatmapSetID)\s*:\s*(.*)$/.exec(line.trim());
    if (m && !(m[1] in meta)) meta[m[1]] = m[2].trim();
    if (/^\[HitObjects\]/.test(line.trim())) break;
  }
  const rate = s.rate || rateOf(s.mods);
  // lazer plays: lazer's accuracy (MAX worth 305, long notes judged at both ends), which is what
  // lazer showed you; osu!stable's is worked out from the replay below when it can be
  const lazerAccOf = (c) => {
    const n = c.reduce((a, v) => a + v, 0);
    return n ? ((305 * c[0] + 300 * c[1] + 200 * c[2] + 100 * c[3] + 50 * c[4]) / (305 * n)) * 100 : 0;
  };
  const acc = s.lazer ? lazerAccOf(s.counts) : accOf(s.counts);
  let last = -Infinity;
  for (const n of map.notes) last = Math.max(last, n.end != null ? n.end : n.time);
  const rec = {
    at: s.at,
    checksum: s.md5,
    id: +meta.BeatmapID > 0 ? +meta.BeatmapID : null,
    set: +meta.BeatmapSetID > 0 ? +meta.BeatmapSetID : null,
    title: meta.Title || meta.TitleUnicode || path.basename(file, ".osu"),
    artist: meta.Artist || meta.ArtistUnicode || "",
    version: meta.Version || "",
    keys: map.keys,
    mods: s.modNames ? s.modNames.filter((m) => m !== "CL").join(" ") : modList(s.mods).join(" "),
    rate,
    acc: Math.round(acc * 100) / 100,
    stableAcc: s.lazer ? null : Math.round(acc * 100) / 100,
    lazerAcc: s.lazer ? Math.round(acc * 100) / 100 : null,
    counts: s.counts.slice(),
    grade: gradeOf(acc),
    hands: [],
    fingers: [],
    release: null,
    patterns: null,
    dan: null,
    isDan: isDanText([meta.Title, meta.TitleUnicode, meta.Version, meta.Artist].filter(Boolean).join(" | ")),
    cleared: false,
    pauses: s.pauses || 0,
    pp: null,
    stars: null,
    multi: null,
    lengthMs: Math.round((last - map.notes[0].time) / rate),
    imported: true,
  };
  if (s.lazer) rec.source = "lazer";
  else if (s.fromLazerStore) rec.source = "lazer-stable";
  // MSD and dan at the score's rate, pp and stars for its mods (the calculator caches the map)
  if (ctx.helper && map.keys >= 4 && map.keys <= 8) {
    const key = `${s.md5}|${rate}`;
    let d = ctx.danCache.get(key);
    if (!d) {
      d = await ctx.helper({ cmd: "dan", text, rate, od: null }, 20000);
      ctx.danCache.set(key, d);
    }
    if (d && !d.error && d.dan) {
      const name = /^\d/.test(d.dan.label) ? `${d.dan.label} dan` : d.dan.label;
      rec.dan = { name: d.dan.ln ? `LN ${name}` : name, ln: !!d.dan.ln, msd: d.msd != null ? d.msd : null };
    } else if (d && !d.error && d.msd != null) rec.dan = { name: null, ln: false, msd: d.msd };
  }
  if (ctx.helper) {
    const p = await ctx.helper({ cmd: "pp", key: `import:${s.md5}`, text, mods: s.mods >>> 0, rate, lazer: !!s.lazer, counts: s.counts }, 15000);
    if (p && !p.error) {
      if (p.pp != null) rec.pp = p.pp;
      if (p.stars != null) rec.stars = p.stars;
    }
  }
  // note by note, from the replay
  let analysis = null;
  const replay = s.replayFile || (ctx.replays ? findReplay(ctx.replays, s) : null);
  // a dan course finished at 96%+ (osu! doesn't keep pauses, so they can't be checked)
  rec.cleared = rec.isDan && acc >= 96 && !rec.pauses;
  rec.fromReplay = !!replay;
  const odd = s.variableRate || (s.modNames && s.modNames.some((m) => /^(RD|CO|IN|HO|\d+K|DS)$/.test(m)));
  if (replay && !odd && !(s.mods & (MOD.RD | MOD.CO)) && !(s.mods & KEY_MODS)) {
    try {
      const b = await fs.promises.readFile(replay);
      const r = holds.replayCore().parseOsr(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
      const mirror = !!(s.mods & MOD.MR);
      const w = engine.hitWindows(map.od, { rate, hr: !!(s.mods & MOD.HR), ez: !!(s.mods & MOD.EZ) });
      const { judgements, releases } = judgeReplay(map, r.frames, w, mirror);
      const bd = breakdown(map, judgements, rate, mirror, ctx.settings);
      // judged close to how osu! did (a replay of another play, or a map edited since, won't be)
      // (lazer counts long notes at both ends and MAX as 305, so it's compared more loosely there)
      const off = s.lazer ? Math.abs(lazerAccOf(bd.counts) - acc) : Math.abs(accOf(bd.counts) - acc);
      if (off <= (s.lazer ? 2.5 : 1)) {
        if (s.lazer) rec.stableAcc = Math.round(accOf(bd.counts) * 100) / 100;
        rec.patterns = bd.patterns.length ? bd.patterns.map((p) => ({ k: p.k, acc: p.acc, n: p.n })) : null;
        rec.fingers = bd.fingers;
        rec.hands = bd.hands;
        const rel = releases.filter((e) => Math.abs(e) <= w[5] * 1.5);
        if (rel.length) rec.release = { abs: rel.reduce((a, e) => a + Math.abs(e), 0) / rel.length, mean: rel.reduce((a, e) => a + e, 0) / rel.length };
        analysis = {
          v: 1,
          keys: map.keys,
          od: map.od,
          rate,
          notes: map.notes.map((n) => [Math.round(n.time), n.col, n.end != null ? Math.round(n.end) : 0]),
          judgements: judgements.join(""),
          patterns: bd.kinds.map((k) => PAT_CODE[k] || "s").join(""),
          fingers: rec.fingers.map((f) => f.label),
          holds: holds.holdTimes(map.notes.map((n) => [n.time, mirror ? map.keys - 1 - n.col : n.col, n.end || 0]), map.keys, r.frames, rate),
          replay: true,
          imported: true,
        };
      } else rec.judgedOff = Math.round(off * 100) / 100;
    } catch (e) {
      rec.replayError = String((e && e.message) || e).slice(0, 80);
    }
  }
  return { rec, analysis };
}

// osu!standard's grades from the judgements (osu!stable's rules; SS/S with Hidden shown as SS/S)
function stdGradeOf(c) {
  const n = c[0] + c[1] + c[2] + c[3];
  if (!n) return "D";
  const r300 = c[0] / n, r50 = c[2] / n;
  if (c[0] === n) return "SS";
  if (r300 > 0.9 && r50 <= 0.01 && !c[3]) return "S";
  if ((r300 > 0.8 && !c[3]) || r300 > 0.9) return "A";
  if ((r300 > 0.7 && !c[3]) || r300 > 0.8) return "B";
  if (r300 > 0.6) return "C";
  return "D";
}
const stdAccOf = (c) => {
  const n = c[0] + c[1] + c[2] + c[3];
  return n ? ((300 * c[0] + 100 * c[1] + 50 * c[2]) / (300 * n)) * 100 : null;
};

// one osu!standard score → { rec, analysis }: a history record like the overlay's (display.js
// recordStdPlay), and, when osu! still has the replay, a play file that points at the map, with the
// replay judged again (main.js stdJudge: per-key accuracy, where each click landed, aim)
async function buildStdRecord(s, file, ctx) {
  const bytes = await fs.promises.readFile(file);
  const text = bytes.toString("utf8");
  const meta = {}, diff = {};
  let section = "", objects = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const h = /^\[(\w+)\]$/.exec(line);
    if (h) {
      section = h[1];
      continue;
    }
    if (section === "HitObjects") {
      if (line && !line.startsWith("//")) objects++;
      continue;
    }
    const m = /^(\w+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    if (section === "General" && m[1] === "Mode") meta.Mode = m[2].trim();
    else if (section === "Metadata" && !(m[1] in meta)) meta[m[1]] = m[2].trim();
    else if (section === "Difficulty") diff[m[1]] = +m[2];
  }
  if ((+meta.Mode || 0) !== 0) return { skip: "convert" };
  if (!objects) return { skip: "nomap" };
  const rate = s.rate || rateOf(s.mods);
  const acc = stdAccOf(s.counts);
  // the map's numbers after mods, as tosu gives them for a live play (AR and OD by the rate too)
  let cs = isFinite(diff.CircleSize) ? diff.CircleSize : 5, od = isFinite(diff.OverallDifficulty) ? diff.OverallDifficulty : 5;
  let ar = isFinite(diff.ApproachRate) ? diff.ApproachRate : od;
  if (s.mods & MOD.HR) (cs = Math.min(10, cs * 1.3)), (ar = Math.min(10, ar * 1.4)), (od = Math.min(10, od * 1.4));
  if (s.mods & MOD.EZ) (cs *= 0.5), (ar *= 0.5), (od *= 0.5);
  if (rate !== 1) {
    od = (80 - (80 - 6 * od) / rate) / 6;
    const pre = (ar < 5 ? 1800 - 120 * ar : 1200 - 150 * (ar - 5)) / rate;
    ar = pre > 1200 ? (1800 - pre) / 120 : 5 + (1200 - pre) / 150;
  }
  const r2 = (x) => Math.round(x * 100) / 100;
  const rec = {
    at: s.at,
    mode: "osu",
    checksum: s.md5,
    id: +meta.BeatmapID > 0 ? +meta.BeatmapID : null,
    set: +meta.BeatmapSetID > 0 ? +meta.BeatmapSetID : null,
    title: meta.Title || meta.TitleUnicode || path.basename(file, ".osu"),
    artist: meta.Artist || meta.ArtistUnicode || "",
    version: meta.Version || "",
    creator: meta.Creator || "",
    mods: modList(s.mods).join(" "),
    rate,
    acc: r2(acc),
    stableAcc: r2(acc), // personal bests are judged on this (history.js)
    counts: s.counts.slice(0, 4),
    maxCombo: s.combo || 0,
    pp: null,
    stars: null,
    ur: null,
    grade: stdGradeOf(s.counts),
    failed: false,
    pauses: 0,
    imported: true,
  };
  // stars for the mods; pp only for a full combo (scores.db has the combo, but the calculator
  // takes just the judgements, so a choke's pp would come out as if it were a full combo)
  if (ctx.helper) {
    const c = s.counts;
    const p = await ctx.helper({ cmd: "pp", key: `import:${s.md5}`, text, mods: s.mods >>> 0, rate, lazer: false, counts: [0, c[0], 0, c[1], c[2], c[3]] }, 15000);
    if (p && !p.error) {
      if (p.stars != null) rec.stars = r2(p.stars);
      if (p.pp != null && s.perfect && !c[3]) rec.pp = r2(p.pp);
    }
  }
  const replay = s.replayFile || (ctx.replays ? findReplay(ctx.replays, s) : null);
  rec.fromReplay = !!replay;
  if (!replay) return { rec, analysis: null };
  const analysis = { v: 1, mode: "osu", rate, mods: rec.mods, cs: r2(cs), ar: r2(ar), od: r2(od), mapFile: file, imported: true };
  if (ctx.stdJudge) {
    try {
      const b = await fs.promises.readFile(replay);
      const x = await ctx.stdJudge(rec, analysis, b);
      analysis.replay = true;
      if (x) {
        analysis.std = x.std;
        analysis.exact = true;
        Object.assign(rec, x.rec);
        if (rec.ur != null) rec.ur = r2(rec.ur);
      } else analysis.stdTried = true;
    } catch (e) {
      rec.replayError = String((e && e.message) || e).slice(0, 80);
    }
  }
  return { rec, analysis };
}

// imports the player's mania and standard scores that aren't saved yet.
// opts: { folder, player, songs, libraryMaps, history, helper, stdJudge(rec, data, bytes), settings, savePlay(at, data), progress(state), stop() }
async function run(opts) {
  const { folder, history } = opts;
  const all = opts.scores || readScores(folder);
  const mine = all.filter((s) => !opts.player || s.player.toLowerCase() === String(opts.player).toLowerCase());
  const res = { scores: mine.length, added: 0, addedMania: 0, addedStd: 0, withBreakdown: 0, withReplay: 0, dup: 0, noMap: 0, convert: 0, skipped: 0, failed: 0, stopped: false, skippedKeys: [] };
  const index = dupIndex(history.all());
  const todo = [];
  const seen = new Set();
  for (const s of mine) {
    // nothing hit at all (a quit at the start), Autoplay or Cinema
    if (!hitSome(s) || s.mods & (MOD.AT | MOD.CN) || (s.modNames && s.modNames.some((m) => m === "AT" || m === "CN"))) {
      res.skipped++;
      continue;
    }
    const k = `${s.md5}|${s.ticks}`;
    if (seen.has(k) || isDup(index, s)) {
      res.dup++;
      continue;
    }
    seen.add(k);
    todo.push(s);
  }
  const say = (state) => opts.progress && opts.progress(state);
  say({ step: "maps", done: 0, total: todo.length });
  // maps handed in (lazer's file store) first, then the library and the Songs folder for the rest
  const want = new Set(todo.map((s) => s.md5));
  const given = new Map();
  if (opts.mapFiles) for (const k of want) if (opts.mapFiles.has(k)) given.set(k, opts.mapFiles.get(k));
  const rest = new Set([...want].filter((k) => !given.has(k)));
  const files = rest.size ? await mapIndex(rest, opts.libraryMaps, opts.songs, (done, total) => say({ step: "songs", done, total })) : new Map();
  for (const [k, f] of given) files.set(k, f);
  const ctx = { helper: opts.helper, stdJudge: opts.stdJudge, settings: opts.settings || {}, danCache: new Map(), replays: opts.scores ? null : replayFiles(folder) };
  const recs = [];
  let lastSay = 0;
  for (let i = 0; i < todo.length; i++) {
    if (opts.stop && opts.stop()) {
      res.stopped = true;
      break;
    }
    const s = todo[i];
    const file = files.get(s.md5);
    const skipKey = `${s.md5}|${s.ticks}`;
    if (!file) res.noMap++, res.skippedKeys.push(skipKey);
    else {
      try {
        const r = s.mode === 0 ? await buildStdRecord(s, file, ctx) : await buildRecord(s, file, ctx);
        if (r.skip === "convert") res.convert++, res.skippedKeys.push(skipKey);
        else if (r.skip) res.noMap++, res.skippedKeys.push(skipKey);
        else {
          recs.push(r.rec);
          if (r.rec.mode === "osu") {
            res.addedStd++;
            if (r.rec.exact) res.withReplay++;
          } else {
            res.addedMania++;
            if (r.rec.patterns || r.rec.fingers.length) res.withBreakdown++;
          }
          if (r.analysis && opts.savePlay) {
            try {
              await opts.savePlay(r.rec.at, r.analysis);
            } catch {}
          }
        }
      } catch (e) {
        res.failed++;
      }
    }
    if (Date.now() - lastSay > 150 || i === todo.length - 1) {
      lastSay = Date.now();
      say({ step: "plays", done: i + 1, total: todo.length, added: recs.length });
    }
    // let the rest of the app breathe between scores
    await new Promise((r) => setImmediate(r));
  }
  res.added = history.addMany(recs);
  return res;
}

// takes the imported plays back out (and the analyses made for them)
async function undo(history, removePlay) {
  const ats = history.all().filter((p) => p.imported).map((p) => p.at);
  const n = history.removeWhere((p) => p.imported);
  if (removePlay) for (const at of ats) await removePlay(at).catch(() => {});
  return n;
}

module.exports = { info, run, undo, judgeReplay, breakdown, readScores, findReplay, replayFiles, osrHeader, modList, gradeOf, stdGradeOf };
