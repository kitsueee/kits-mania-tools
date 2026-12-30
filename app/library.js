// Your map library: every osu!mania difficulty in the Songs folder, with its key count, length, long
// notes, pattern mix and MSD (from the dan calculator), kept in library.json so a rescan only reads
// maps that are new or changed.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const engine = require("./renderer/js/engine.js");
const maptools = require("./maptools");
const svrate = require("./renderer/js/svrate.js");

let file = null, cache = null, scanning = null;
// bump when a record gains fields, so older library.json files are read again (3: skill ratings)
const VERSION = 5; // 4: star ratings, 5: lazer star ratings

function init(dir) {
  file = path.join(dir, "library.json");
}
function load() {
  if (cache) return cache;
  try {
    cache = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    cache = { songs: "", maps: {} };
  }
  if (!cache.maps) cache.maps = {};
  if (cache.v !== VERSION) {
    // keep the old records listed until the next scan, but have that scan read every map again
    for (const m of Object.values(cache.maps)) m.msdDone = false;
    cache.v = VERSION;
  }
  return cache;
}
function save() {
  try {
    fs.writeFileSync(file, JSON.stringify(cache));
  } catch {}
}

// the same pattern families as the overlay (display.js classify)
function classify(notes, rate) {
  const out = new Array(notes.length);
  const taps = [];
  notes.forEach((n, i) => (n.end != null ? (out[i] = "ln") : taps.push(i)));
  taps.sort((a, b) => notes[a].time - notes[b].time);
  const rows = [];
  for (const i of taps) {
    const last = rows[rows.length - 1];
    if (last && notes[i].time - last.time <= 8) last.idx.push(i), last.cols.add(notes[i].col);
    else rows.push({ time: notes[i].time, idx: [i], cols: new Set([notes[i].col]) });
  }
  const near = 400 * (rate || 1);
  const jackWith = (a, b) => b && Math.abs(a.time - b.time) <= near && [...a.cols].some((c) => b.cols.has(c));
  rows.forEach((r, k) => {
    const prev = rows[k - 1], next = rows[k + 1];
    const jp = jackWith(r, prev), jn = jackWith(r, next);
    let kind;
    if (jp || jn) kind = r.idx.length > 1 || (jp && prev.idx.length > 1) || (jn && next.idx.length > 1) ? "chordjack" : "jack";
    else kind = r.idx.length > 2 ? "handstream" : r.idx.length > 1 ? "jumpstream" : "stream";
    for (const i of r.idx) out[i] = kind;
  });
  return out;
}

// one difficulty's entry (without MSD, which comes from the calculator)
function describe(full, text, bytes) {
  const doc = maptools.parseOsuFile(text);
  const i = maptools.info(doc);
  if (i.mode !== 3) return null;
  const m = engine.parseOsu(text);
  if (!m.notes.length) return null;
  // (a loop: spreading 100k+ notes into Math.min overflows the stack)
  let first = Infinity, last = -Infinity;
  for (const n of m.notes) (first = Math.min(first, n.time)), (last = Math.max(last, n.end != null ? n.end : n.time));
  const pats = {};
  for (const k of classify(m.notes, 1)) pats[k] = (pats[k] || 0) + 1;
  const bgLine = (doc.sections.find((x) => x.name === "Events") || { lines: [] }).lines.find((l) => /^0,0,"/.test(l.trim()));
  let bpm = null;
  try {
    const beat = maptools.mainBeat(doc);
    if (beat > 0) bpm = Math.round((60000 / beat) * 100) / 100;
  } catch {}
  let sv = null;
  try {
    sv = svrate.rate(text);
  } catch {}
  return {
    file: full,
    folder: path.basename(path.dirname(full)),
    // osu!'s checksum is the MD5 of the file's bytes (not of the text, which differs for maps that aren't UTF-8)
    md5: crypto.createHash("md5").update(bytes || Buffer.from(text, "utf8")).digest("hex"),
    title: i.title, artist: i.artist, creator: i.creator, version: i.version, tags: i.tags.slice(0, 300),
    keys: m.keys, od: i.od, hp: i.hp, audio: i.audio, bg: bgLine ? bgLine.split('"')[1] : "",
    notes: m.notes.length, lns: m.notes.filter((n) => n.end != null).length, length: Math.round(last - first), bpm,
    patterns: pats, sv: sv ? sv.sv : 0, svKind: sv ? sv.kind : "", rate: /\bkmt_rate\b/.test(i.tags), msd: null, stars: null, starsLazer: null, dan: null, skills: null,
  };
}

// walk Songs/<set>/<diff>.osu; dan(text) gives { msd, dan, skills } for a map
async function scan(songs, dan, onProgress, opts = {}) {
  if (scanning) return scanning;
  scanning = (async () => {
    load();
    if (cache.songs !== songs) cache = { songs, maps: {}, v: VERSION };
    const seen = new Set();
    let sets = [];
    try {
      sets = await fs.promises.readdir(songs, { withFileTypes: true });
    } catch {
      throw new Error("Couldn't read the Songs folder.");
    }
    const files = [];
    for (const d of sets) {
      if (!d.isDirectory()) continue;
      let names = [];
      try {
        names = await fs.promises.readdir(path.join(songs, d.name));
      } catch {
        continue;
      }
      for (const n of names) if (/\.osu$/i.test(n)) files.push(path.join(songs, d.name, n));
    }
    for (const f of files) seen.add(f);
    let done = 0, added = 0, lastSave = Date.now(), lastShown = Date.now(), at = 0;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // several maps are read and rated at once (one per calculator copy, and a few more so
    // the next files are ready); the scan waits while you're playing a map
    const lanes = Math.max(1, Math.min(32, opts.concurrency || 1));
    async function lane() {
      while (at < files.length) {
        while (opts.paused && opts.paused()) await sleep(1000);
        const f = files[at++];
        await one(f);
      }
    }
    async function one(f) {
      done++;
      let st;
      try {
        st = await fs.promises.stat(f);
      } catch {
        return;
      }
      const old = cache.maps[f];
      if (old && old.mtime === st.mtimeMs && old.size === st.size && old.msdDone) {
        // from before maps had a BPM or an SV rating: add them without rating the map again
        if (!old.skip && (old.bpm === undefined || old.sv === undefined)) {
          try {
            const bytes = await fs.promises.readFile(f);
            const rec = describe(f, bytes.toString("utf8"), bytes);
            old.bpm = rec ? rec.bpm : null;
            old.sv = rec ? rec.sv : 0;
            old.svKind = rec ? rec.svKind : "";
          } catch {
            old.bpm = null;
            old.sv = 0;
          }
        }
        if (done % 200 === 0 && onProgress) onProgress(done, files.length, added);
        return;
      }
      try {
        const bytes = await fs.promises.readFile(f);
        const text = bytes.toString("utf8");
        const rec = describe(f, text, bytes);
        if (rec) {
          rec.mtime = st.mtimeMs;
          rec.size = st.size;
          rec.added = old ? old.added : Date.now();
          let retry = false;
          if (rec.keys >= 4 && rec.keys <= 8) {
            const r = await dan(text);
            // the calculator not running (rather than this map) is tried again on the next scan
            retry = !!(r && r.error && /^The calculator/.test(r.error));
            if (r && !r.error && r.msd != null) {
              rec.msd = Math.round(r.msd * 100) / 100;
              if (r.stars != null) rec.stars = r.stars;
              if (r.starsLazer != null) rec.starsLazer = r.starsLazer;
              rec.dan = r.dan ? `${r.dan.label}${r.dan.ln ? " (LN)" : ""}` : null;
              // MinaCalc's eight skill ratings at 1x, 4K only
              if (rec.keys === 4 && r.skills && r.skills.overall > 0) rec.skills = r.skills;
            }
          }
          rec.msdDone = !retry;
          cache.maps[f] = rec;
          added++;
        } else cache.maps[f] = { file: f, mtime: st.mtimeMs, size: st.size, msdDone: true, skip: true };
      } catch {}
      if (onProgress && (done % 20 === 0 || done === files.length)) onProgress(done, files.length, added);
      if (Date.now() - lastSave > 5000) {
        save();
        lastSave = Date.now();
      }
      // a long scan shows what it has found so far now and then
      if (opts.onPartial && Date.now() - lastShown > 30000) {
        lastShown = Date.now();
        opts.onPartial();
      }
    }
    await Promise.all(Array.from({ length: lanes }, lane));
    for (const f of Object.keys(cache.maps)) if (!seen.has(f)) delete cache.maps[f];
    cache.scannedAt = Date.now();
    save();
    return { maps: list().length, added };
  })();
  try {
    return await scanning;
  } finally {
    scanning = null;
  }
}
const list = () => Object.values(load().maps).filter((m) => !m.skip);
const isScanning = () => !!scanning;
const info = () => ({ songs: load().songs, scannedAt: cache.scannedAt || null, maps: list().length, scanning: !!scanning });

module.exports = { init, scan, list, info, isScanning, classify, describe };
