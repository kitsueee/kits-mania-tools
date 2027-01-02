// Key hold times for a finished play, from the replay osu!stable saves in Data\r. The replay also
// says exactly which key hit which note, so the play's per-finger, per-hand and per-pattern numbers
// (which the overlay can only estimate during the play) are recounted from it (exact()).
// osu! can take from a few seconds to several minutes to write that replay (it often waits until
// you leave the results screen), so this keeps looking for a while after each play, and fills in
// plays that missed it whenever their analysis is opened or the app starts.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

let core = null;
function replayCore() {
  if (core) return core;
  const src = fs.readFileSync(path.join(__dirname, "renderer", "js", "replay-core.js"), "utf8");
  const ctx = { window: {}, TextDecoder, Uint8Array, Uint16Array, Int32Array, Uint32Array, DataView, Math, Number, String, Error, Map, Set, Array, Object, JSON };
  vm.runInNewContext(src, ctx, { filename: "replay-core.js" });
  core = ctx.window.MFReplayCore;
  return core;
}

// each key's tap presses, in real milliseconds; presses that start a long note are left out
function holdTimes(notes, keys, frames, rate) {
  const out = Array.from({ length: keys }, () => []);
  const lnStarts = Array.from({ length: keys }, () => []);
  for (const [t, c, e] of notes) if (e && lnStarts[c]) lnStarts[c].push(t);
  for (const a of lnStarts) a.sort((x, y) => x - y);
  const down = new Array(keys).fill(null);
  let prev = 0;
  const nearLn = (c, t) => {
    const a = lnStarts[c];
    let lo = 0, hi = a.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (a[m] < t) lo = m + 1;
      else hi = m;
    }
    return (lo < a.length && Math.abs(a[lo] - t) <= 150) || (lo > 0 && Math.abs(a[lo - 1] - t) <= 150);
  };
  for (const f of frames) {
    const k = f.keys >>> 0;
    for (let c = 0; c < keys; c++) {
      const was = (prev >> c) & 1, now = (k >> c) & 1;
      if (was === now) continue;
      if (now) down[c] = f.time;
      else if (down[c] != null) {
        const len = (f.time - down[c]) / rate;
        if (len > 0 && len < 1000 && !nearLn(c, down[c])) out[c].push(Math.round(len));
        down[c] = null;
      }
    }
    prev = k;
  }
  return out;
}

// the replay osu! wrote for this play: the first one for the map written after the play ended,
// and before the next play of the same map ended
async function findReplay(dirs, checksum, after, before) {
  const cs = String(checksum || "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(cs)) return null;
  let best = null;
  for (const dir of dirs) {
    let names;
    try { names = await fs.promises.readdir(dir); } catch { continue; }
    for (const n of names) {
      const l = n.toLowerCase();
      if (!l.startsWith(cs) || !l.endsWith(".osr")) continue;
      try {
        const t = (await fs.promises.stat(path.join(dir, n))).mtimeMs;
        if (t < after || t >= before) continue;
        if (!best || t < best.t) best = { file: path.join(dir, n), t };
      } catch {}
    }
  }
  return best;
}

// an exported replay (osu!'s Replays folder: F2 on the results screen, or the app pressing it when
// osu! didn't keep the replay in Data\r). Its name has no map hash and the date inside it can be off,
// so it's matched on the header: the map, and the same 300 / 100 / 50 / miss counts as the play
function osrHeader(b) {
  try {
    let i = 5;
    const uleb = () => { let r = 0, s = 0, x; do { x = b[i++]; r |= (x & 127) << s; s += 7; } while (x & 128); return r; };
    const str = () => { if (b[i++] !== 0x0b) return ""; const n = uleb(); const t = b.slice(i, i + n).toString("utf8"); i += n; return t; };
    const mode = b[0], hash = str().toLowerCase();
    str(); str();
    const c = [0, 1, 2, 3, 4, 5].map((k) => b.readUInt16LE(i + k * 2));
    return { mode, hash, counts: [c[0], c[1], c[2], c[5]] };
  } catch {
    return null;
  }
}
async function findExported(dirs, rec, after, before) {
  const cs = String(rec.checksum || "").toLowerCase(), want = Array.isArray(rec.counts) ? rec.counts.slice(0, 4).join(",") : null;
  if (!want) return null;
  let best = null;
  for (const dir of dirs) {
    let names;
    try { names = await fs.promises.readdir(dir); } catch { continue; }
    for (const n of names) {
      if (!n.toLowerCase().endsWith(".osr")) continue;
      const file = path.join(dir, n);
      try {
        const t = (await fs.promises.stat(file)).mtimeMs;
        if (t < after || t >= before || (best && t >= best.t)) continue;
        const fh = await fs.promises.open(file, "r");
        const buf = Buffer.alloc(600);
        try { await fh.read(buf, 0, 600, 0); } finally { await fh.close(); }
        const h = osrHeader(buf);
        if (h && h.hash === cs && h.counts.join(",") === want) best = { file, t };
      } catch {}
    }
  }
  return best;
}

// the replay vault: a copy of each play's replay, kept after osu! or you clear Data\r
//   <vault>/<YYYY-MM>/<Artist - Title [Version]>/<YYYY-MM-DD HH-MM-SS> <acc>%.osr
const safeName = (s, max = 120) => String(s == null ? "" : s).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/\s+/g, " ").replace(/[. ]+$/, "").trim().slice(0, max).replace(/[. ]+$/, "") || "Unknown";
function vaultPath(root, rec) {
  const d = new Date(rec.at), p2 = (n) => String(n).padStart(2, "0");
  const month = `${d.getFullYear()}-${p2(d.getMonth() + 1)}`;
  const map = safeName(`${rec.artist || "Unknown"} - ${rec.title || "Unknown"} [${rec.version || "?"}]`);
  const when = `${month}-${p2(d.getDate())} ${p2(d.getHours())}-${p2(d.getMinutes())}-${p2(d.getSeconds())}`;
  const acc = rec.acc != null && isFinite(rec.acc) ? ` ${(+rec.acc).toFixed(2)}%` : "";
  return path.join(root, month, map, `${when}${acc}.osr`);
}
async function sameFile(a, size) {
  try { return (await fs.promises.stat(a)).size === size; } catch { return false; }
}
// copies a play's replay into the vault once; returns where it is
async function vaultCopy(root, rec, file) {
  const to = vaultPath(root, rec);
  const size = (await fs.promises.stat(file)).size;
  if (!(await sameFile(to, size))) {
    await fs.promises.mkdir(path.dirname(to), { recursive: true });
    await fs.promises.copyFile(file, to);
  }
  return to;
}

// onReplay(at, file, rec): called once a play's replay has been found and saved (main.js sends a
// video of great plays to Discord then); file is the vault copy when there is one
function create({ replayDirs, exportDirs, history, load, save, vaultDir, exact, onExact, stdJudge, onReplay }) {
  const busy = new Set();
  const watching = new Map();

  // an osu!standard play: its replay is judged again (stdcore.js, through stdJudge from main.js) for
  // where each click landed, per-key accuracy and aim; the replay is also kept in the vault
  async function fillStd(at, data) {
    const root = vaultDir ? vaultDir() : null;
    const needStd = !!stdJudge && !data.std && !data.stdTried;
    const needVault = !!root && !(data.vaultFile && (await sameFile(data.vaultFile, data.vaultSize)));
    if (!needStd && !needVault) return "has";
    const all = history.all();
    const rec = all.find((p) => p.at === at);
    if (!rec || !rec.checksum || rec.partial) return "skip";
    const next = all.filter((p) => p.checksum === rec.checksum && p.at > at).sort((a, b) => a.at - b.at)[0];
    const before = Math.min(next ? next.at - 1000 : Infinity, at + 30 * 60 * 1000);
    const found = (await findReplay(replayDirs(), rec.checksum, at - 5000, before)) || (exportDirs ? await findExported(exportDirs(), rec, at - 5000, before) : null);
    if (!found) return "none";
    const bytes = await fs.promises.readFile(found.file);
    data.replay = true;
    if (needStd) {
      let x = null;
      try {
        x = await stdJudge(rec, data, bytes);
      } catch (e) {
        console.warn("standard replay", at, e && e.message);
      }
      if (x) {
        data.std = x.std;
        data.exact = true;
        if (onExact) onExact(at, x.rec);
      } else data.stdTried = true;
    }
    if (needVault) {
      try {
        data.vaultFile = await vaultCopy(root, rec, found.file);
        data.vaultSize = bytes.byteLength;
      } catch (e) {
        console.warn("replay vault", at, e && e.message);
      }
    }
    await save(at, data);
    if (onReplay) onReplay(at, data.vaultFile || found.file, rec);
    return "ok";
  }

  // returns "ok" (hold times added), "has" (already there), "none" (no replay yet) or "skip"
  async function fill(at) {
    at = Math.round(+at);
    if (busy.has(at)) return "busy";
    busy.add(at);
    try {
      const data = await load(at);
      if (data && data.mode === "osu") return await fillStd(at, data);
      if (!data || !Array.isArray(data.notes) || !data.keys) return "skip";
      const root = vaultDir ? vaultDir() : null;
      const needHolds = !(data.holds && data.holds.some((h) => h && h.length));
      const needVault = !!root && !(data.vaultFile && (await sameFile(data.vaultFile, data.vaultSize)));
      const all = history.all();
      const rec = all.find((p) => p.at === at);
      const needExact = !!exact && !data.exact && !data.exactTried && !!rec && !rec.partial;
      if (!needHolds && !needVault && !needExact) return "has";
      if (!rec || !rec.checksum) return "skip";
      const next = all.filter((p) => p.checksum === rec.checksum && p.at > at).sort((a, b) => a.at - b.at)[0];
      // a little slack before the play's end, for clocks; never later than 30 minutes after it
      const found = await findReplay(replayDirs(), rec.checksum, at - 5000, Math.min(next ? next.at - 1000 : Infinity, at + 30 * 60 * 1000));
      if (!found) return "none";
      const bytes = await fs.promises.readFile(found.file);
      const r = replayCore().parseOsr(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      if (String(r.beatmapHash).toLowerCase() !== String(rec.checksum).toLowerCase()) return "none";
      if (needHolds) data.holds = holdTimes(data.notes, data.keys, r.frames, r.rate || rec.rate || 1);
      data.replay = true;
      if (needExact) {
        let x = null;
        try {
          x = exact(rec, data, r.frames);
        } catch (e) {
          console.warn("exact fingers", at, e && e.message);
        }
        if (x) {
          data.judgements = x.judgements;
          data.exact = true;
          if (onExact) onExact(at, x.rec);
        } else data.exactTried = true; // judged too far from osu!'s own result: keep the estimate
      }
      if (needVault) {
        try {
          data.vaultFile = await vaultCopy(root, rec, found.file);
          data.vaultSize = bytes.byteLength;
        } catch (e) {
          console.warn("replay vault", at, e && e.message);
        }
      }
      await save(at, data);
      if (onReplay) onReplay(at, data.vaultFile || found.file, rec);
      return "ok";
    } catch (e) {
      console.warn("hold times", at, e && e.message);
      return "skip";
    } finally {
      busy.delete(at);
    }
  }

  // after a play: look quickly at first, then every 10 seconds for 10 minutes
  function watch(at) {
    at = Math.round(+at);
    if (watching.has(at)) return;
    const waits = [1000, 2500, 5000, ...Array(60).fill(10000)];
    let i = 0;
    const step = async () => {
      const r = await fill(at);
      if (r === "none" || r === "busy") {
        if (i < waits.length) return watching.set(at, setTimeout(step, waits[i++]));
      }
      watching.delete(at);
    };
    watching.set(at, setTimeout(step, waits[i++]));
  }

  // plays from the last weeks that are still missing their hold times or exact finger numbers
  async function backfill(ats, days = 90) {
    const since = Date.now() - days * 86400000;
    let added = 0;
    for (const at of ats.filter((a) => a >= since).sort((a, b) => b - a)) if ((await fill(at)) === "ok") added++;
    return added;
  }

  return { fill, watch, backfill };
}

const parseOsr = (bytes) => replayCore().parseOsr(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));

module.exports = { create, holdTimes, findReplay, replayCore, vaultPath, vaultCopy, safeName, parseOsr };
