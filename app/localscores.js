// osu!stable's local scores (scores.db in the game folder), for personal bests on maps you played
// before Kits Rhythm Game Tools kept a history, whatever leaderboard the song select shows.
// Format: int version, int maps; per map: string md5, int count; per score: byte mode, int version,
// string md5, string player, string replay md5, short 300/100/50/geki/katu/miss, int score,
// short combo, bool perfect, int mods, string (empty), long time (.NET ticks), int -1, long online id,
// and a double when the Target Practice mod is on.
const fs = require("fs");
const path = require("path");

let cache = null; // { file, mtime, byMd5 }

function reader(buf) {
  let o = 0;
  const r = {
    u8: () => buf[o++],
    i16: () => ((o += 2), buf.readUInt16LE(o - 2)),
    i32: () => ((o += 4), buf.readInt32LE(o - 4)),
    i64: () => ((o += 8), buf.readBigInt64LE(o - 8)),
    f64: () => ((o += 8), buf.readDoubleLE(o - 8)),
    str() {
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
    },
    get pos() {
      return o;
    },
  };
  return r;
}

const TICKS_EPOCH = 621355968000000000n;
// mania accuracy as osu!stable counts it
function maniaAcc(c) {
  const n = c.geki + c.n300 + c.katu + c.n100 + c.n50 + c.miss;
  return n ? ((300 * (c.geki + c.n300) + 200 * c.katu + 100 * c.n100 + 50 * c.n50) / (300 * n)) * 100 : null;
}
// osu!standard accuracy
function stdAcc(c) {
  const n = c.n300 + c.n100 + c.n50 + c.miss;
  return n ? ((300 * c.n300 + 100 * c.n100 + 50 * c.n50) / (300 * n)) * 100 : null;
}
const rateOf = (mods) => (mods & (64 | 512) ? 1.5 : mods & 256 ? 0.75 : 1);

// opts.std: osu!standard scores too (mode 0, counts [300, 100, 50, miss]); mania only otherwise
function parse(buf, opts) {
  const std = !!(opts && opts.std);
  const r = reader(buf);
  r.i32(); // version
  const maps = r.i32();
  const byMd5 = new Map();
  for (let m = 0; m < maps; m++) {
    const md5 = r.str();
    const n = r.i32();
    const list = [];
    for (let k = 0; k < n; k++) {
      const mode = r.u8();
      r.i32();
      r.str(); // md5 again
      const player = r.str();
      const replayMd5 = r.str();
      const c = { n300: r.i16(), n100: r.i16(), n50: r.i16(), geki: r.i16(), katu: r.i16(), miss: r.i16() };
      const score = r.i32();
      const combo = r.i16();
      const perfect = !!r.u8();
      const mods = r.i32();
      r.str(); // life bar (empty)
      const ticks = r.i64();
      r.i32(); // -1
      r.i64(); // online score id
      if (mods & (1 << 23)) r.f64(); // Target Practice
      const at = Number((ticks - TICKS_EPOCH) / 10000n);
      if (mode === 0 && std) {
        list.push({ mode: 0, player, acc: stdAcc(c), score, mods, rate: rateOf(mods), at, counts: [c.n300, c.n100, c.n50, c.miss], md5: md5.toLowerCase(), replayMd5, combo, perfect, ticks: ticks.toString() });
        continue;
      }
      if (mode !== 3) continue;
      // (ticks: osu!'s own time stamp, which also names the score's replay in Data\r)
      list.push({ mode: 3, player, acc: maniaAcc(c), score, mods, rate: rateOf(mods), at, counts: [c.geki, c.n300, c.katu, c.n100, c.n50, c.miss], md5: md5.toLowerCase(), replayMd5, combo, perfect, ticks: ticks.toString() });
    }
    if (list.length) byMd5.set(md5.toLowerCase(), list);
  }
  return byMd5;
}

// the scores on one map (fresh when osu! has written scores.db since the last read)
function scoresFor(gameFolder, md5) {
  if (!gameFolder || !md5) return [];
  const file = path.join(gameFolder, "scores.db");
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return [];
  }
  if (!cache || cache.file !== file || cache.mtime !== st.mtimeMs) {
    try {
      cache = { file, mtime: st.mtimeMs, byMd5: parse(fs.readFileSync(file)) };
    } catch {
      cache = { file, mtime: st.mtimeMs, byMd5: new Map() };
    }
  }
  return cache.byMd5.get(String(md5).toLowerCase()) || [];
}

// your best local accuracy on a map at a rate, leaving out scores set after `before` (the play
// that's being saved right now is already in scores.db)
function bestLocal(gameFolder, md5, rate, player, before) {
  let best = null;
  for (const s of scoresFor(gameFolder, md5)) {
    if (player && s.player.toLowerCase() !== String(player).toLowerCase()) continue;
    if (Math.abs(s.rate - (rate || 1)) > 0.001) continue;
    if (before && s.at >= before) continue;
    if (s.acc != null && (!best || s.acc > best.acc)) best = s;
  }
  return best;
}

module.exports = { parse, scoresFor, bestLocal, maniaAcc, stdAcc };
