// Plays from osu!lazer. lazer keeps its scores in its own database, which we leave alone; but every
// local play also has its replay in lazer's file store (files/<a>/<ab>/<hash>), and a replay holds
// what a play needs: the map's MD5, the player, the judgements, the mods (with custom rates, in
// lazer's extra data at the end) and when it was played. The maps are in the same store as plain
// .osu files. Files there are named by their content, so what each one is gets remembered.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const holds = require("./holds");

const FIRST_LAZER_VERSION = 30000000;
const TICKS_EPOCH = 621355968000000000n;

// where lazer keeps its files: %APPDATA%\osu, or the place set in its storage.ini
function folders() {
  const out = [];
  const ad = process.env.APPDATA;
  if (ad) {
    const d = path.join(ad, "osu");
    try {
      const m = /^\s*FullPath\s*=\s*(.+?)\s*$/m.exec(fs.readFileSync(path.join(d, "storage.ini"), "utf8"));
      if (m) out.push(m[1]);
    } catch {}
    out.push(d);
  }
  return out;
}
const isLazer = (f) => !!f && fs.existsSync(path.join(f, "files"));
const findFolder = (saved) => [saved, ...folders()].find(isLazer) || null;

// ---- the file store: which files are replays and which are maps (by MD5) ----
async function listStore(folder) {
  const root = path.join(folder, "files"), out = [];
  let a = [];
  try {
    a = await fs.promises.readdir(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const d1 of a) {
    if (!d1.isDirectory()) continue;
    let b = [];
    try {
      b = await fs.promises.readdir(path.join(root, d1.name), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const d2 of b) {
      if (!d2.isDirectory()) continue;
      let c = [];
      try {
        c = await fs.promises.readdir(path.join(root, d1.name, d2.name));
      } catch {
        continue;
      }
      for (const n of c) out.push({ name: n, file: path.join(root, d1.name, d2.name, n) });
    }
  }
  return out;
}
function kindOf(head) {
  let o = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0;
  if (head.toString("latin1", o, o + 17) === "osu file format v") return "osu";
  if (head.length > 40 && head[0] <= 3) {
    const v = head.readInt32LE(1);
    if (v >= 20000000 && v < 40000000 && head[5] === 0x0b && head[6] === 32) return "osr";
  }
  return "-";
}
async function scanStore(folder, cacheFile, progress, stop) {
  let cache = { v: 1, folder, kinds: {} };
  try {
    const c = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    if (c.v === 1 && c.folder === folder && c.kinds) cache = c;
  } catch {}
  const files = await listStore(folder);
  const todo = files.filter((f) => !(f.name in cache.kinds));
  let done = 0, lastSave = Date.now(), at = 0;
  async function lane() {
    const head = Buffer.alloc(64);
    while (at < todo.length) {
      if (stop && stop()) return;
      const f = todo[at++];
      let kind = "-";
      try {
        const fd = await fs.promises.open(f.file, "r");
        let n = 0;
        try {
          n = (await fd.read(head, 0, 64, 0)).bytesRead;
        } finally {
          await fd.close();
        }
        kind = kindOf(head.subarray(0, n));
        if (kind === "osu") kind = "m:" + crypto.createHash("md5").update(await fs.promises.readFile(f.file)).digest("hex");
        else if (kind === "osr") kind = "r";
      } catch {}
      cache.kinds[f.name] = kind;
      done++;
      if (progress && (done % 250 === 0 || done === todo.length)) progress(done, todo.length);
      if (Date.now() - lastSave > 20000) {
        lastSave = Date.now();
        try { fs.writeFileSync(cacheFile, JSON.stringify(cache)); } catch {}
      }
    }
  }
  await Promise.all(Array.from({ length: 16 }, lane));
  // files lazer has since deleted are forgotten
  const present = new Set(files.map((f) => f.name));
  for (const k of Object.keys(cache.kinds)) if (!present.has(k)) delete cache.kinds[k];
  try { fs.writeFileSync(cacheFile, JSON.stringify(cache)); } catch {}
  const replays = [], maps = new Map();
  for (const f of files) {
    const k = cache.kinds[f.name];
    if (k === "r") replays.push(f.file);
    else if (k && k.startsWith("m:")) maps.set(k.slice(2), f.file);
  }
  return { replays, maps, files: files.length };
}

// ---- one replay, with lazer's extra data ----
function readReplay(buf) {
  let o = 0;
  const u8 = () => buf[o++];
  const i32 = () => ((o += 4), buf.readInt32LE(o - 4));
  const u16 = () => ((o += 2), buf.readUInt16LE(o - 2));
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
  const mode = u8(), version = i32();
  const md5 = str().toLowerCase(), player = str(), replayMd5 = str();
  const n300 = u16(), n100 = u16(), n50 = u16(), geki = u16(), katu = u16(), miss = u16();
  const score = i32(), combo = u16(), perfect = !!u8(), mods = i32() >>> 0;
  str();
  const ticks = buf.readBigInt64LE(o);
  o += 8;
  const len = i32();
  o += Math.max(0, len);
  let extra = null;
  if (o + 8 <= buf.length) o += 8; // online score id
  if (version >= FIRST_LAZER_VERSION && o + 4 <= buf.length) {
    const n = i32();
    if (n > 0 && o + n <= buf.length) {
      try {
        const raw = holds.replayCore().lzmaDecompress(buf.subarray(o, o + n));
        extra = JSON.parse(Buffer.from(raw).toString("utf8"));
      } catch {}
    }
  }
  return { mode, version, md5, player, replayMd5, counts: [geki, n300, katu, n100, n50, miss], score, combo, perfect, mods, ticks, extra };
}

// lazer's mods: names, the real rate (DT 1.2x and so on) and whether the rate changes during the map
const RATE_MODS = { DT: 1.5, NC: 1.5, HT: 0.75, DC: 0.75 };
function lazerMods(r) {
  const list = (r.extra && Array.isArray(r.extra.mods) && r.extra.mods) || null;
  if (!list) return null;
  let rate = 1, variable = false;
  const names = [];
  for (const m of list) {
    const a = String((m && m.acronym) || "").toUpperCase();
    if (!a) continue;
    names.push(a);
    if (a in RATE_MODS) {
      const s = m.settings && +m.settings.speed_change;
      rate = s > 0 ? s : RATE_MODS[a];
    }
    if (a === "WU" || a === "WD" || a === "AS") variable = true;
  }
  return { names, rate: Math.round(rate * 1000) / 1000, variable };
}

// the replays in the store, read as scores the importer understands
async function scores(store, progress, stop) {
  const out = [];
  let done = 0;
  for (const file of store.replays) {
    if (stop && stop()) break;
    done++;
    try {
      const buf = await fs.promises.readFile(file);
      const r = readReplay(buf);
      if (r.mode !== 3 || !/^[0-9a-f]{32}$/.test(r.md5)) continue;
      // lazer's own replays have version 30000000 and up; older ones in its store are osu!stable
      // plays lazer copied over, judged like stable
      const native = r.version >= FIRST_LAZER_VERSION;
      const lm = native ? lazerMods(r) : null;
      out.push({
        lazer: native,
        fromLazerStore: true,
        pauses: native && r.extra && Array.isArray(r.extra.pauses) ? r.extra.pauses.length : 0,
        replayFile: file,
        md5: r.md5,
        player: r.player,
        replayMd5: r.replayMd5,
        counts: r.counts,
        combo: r.combo,
        perfect: r.perfect,
        mods: r.mods,
        modNames: lm ? lm.names : null,
        rate: lm ? lm.rate : null,
        variableRate: !!(lm && lm.variable),
        ticks: r.ticks.toString(),
        at: Number((r.ticks - TICKS_EPOCH) / 10000n),
      });
    } catch {}
    if (progress && done % 100 === 0) progress(done, store.replays.length);
  }
  return out;
}

module.exports = { folders, findFolder, isLazer, scanStore, readReplay, lazerMods, scores, kindOf };
