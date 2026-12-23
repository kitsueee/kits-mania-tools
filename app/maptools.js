// Map tools: rate-changed copies, splitting a map at its breaks, marathons, batch metadata edits.
// Everything writes new files next to (or near) the originals; only the metadata editor changes
// existing .osu files, and it backs each one up first. Audio work goes through FFmpeg.
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

// ---------- .osu files as sections of lines ----------
function parseOsuFile(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const head = [], sections = [];
  let cur = null;
  for (const line of lines) {
    const m = line.match(/^\s*\[([^\]]+)\]\s*$/);
    if (m) {
      cur = { name: m[1], lines: [] };
      sections.push(cur);
    } else if (cur) cur.lines.push(line);
    else head.push(line);
  }
  return { head, sections };
}
function writeOsuFile(doc) {
  const out = [...doc.head];
  for (const s of doc.sections) {
    out.push(`[${s.name}]`);
    out.push(...s.lines);
  }
  return out.join("\r\n").replace(/(\r\n)+$/, "") + "\r\n";
}
const section = (doc, name) => doc.sections.find((s) => s.name === name);
function getKV(doc, sec, key) {
  const s = section(doc, sec);
  if (!s) return null;
  for (const l of s.lines) {
    const i = l.indexOf(":");
    if (i > 0 && l.slice(0, i).trim() === key) return l.slice(i + 1).trim();
  }
  return null;
}
function setKV(doc, sec, key, value) {
  let s = section(doc, sec);
  if (!s) {
    s = { name: sec, lines: [] };
    doc.sections.push(s);
  }
  const sep = sec === "Metadata" || sec === "Difficulty" ? ":" : ": ";
  for (let i = 0; i < s.lines.length; i++) {
    const l = s.lines[i], j = l.indexOf(":");
    if (j > 0 && l.slice(0, j).trim() === key) {
      s.lines[i] = `${key}${sep}${value}`;
      return;
    }
  }
  let at = s.lines.length;
  while (at > 0 && !s.lines[at - 1].trim()) at--;
  s.lines.splice(at, 0, `${key}${sep}${value}`);
}
const dataLines = (s) => (s ? s.lines.filter((l) => l.trim() && !l.trim().startsWith("//")) : []);

function info(doc) {
  const keys = Math.round(+getKV(doc, "Difficulty", "CircleSize") || 0);
  return {
    mode: +getKV(doc, "General", "Mode") || 0,
    keys,
    title: getKV(doc, "Metadata", "Title") || "",
    titleUnicode: getKV(doc, "Metadata", "TitleUnicode") || "",
    artist: getKV(doc, "Metadata", "Artist") || "",
    artistUnicode: getKV(doc, "Metadata", "ArtistUnicode") || "",
    creator: getKV(doc, "Metadata", "Creator") || "",
    version: getKV(doc, "Metadata", "Version") || "",
    source: getKV(doc, "Metadata", "Source") || "",
    tags: getKV(doc, "Metadata", "Tags") || "",
    od: +getKV(doc, "Difficulty", "OverallDifficulty"),
    hp: +getKV(doc, "Difficulty", "HPDrainRate"),
    audio: getKV(doc, "General", "AudioFilename") || "",
  };
}

// hit objects as [time, end or null, line parts]
function objects(doc) {
  return dataLines(section(doc, "HitObjects")).map((l) => {
    const p = l.split(",");
    const type = +p[3] || 0;
    const end = type & 128 && p[5] ? +p[5].split(":")[0] : null;
    return { t: +p[2], end, p, hold: !!(type & 128) };
  });
}
function objLine(o, time, end) {
  const p = o.p.slice();
  p[2] = String(Math.round(time));
  if (o.hold && p[5] != null) {
    const q = p[5].split(":");
    q[0] = String(Math.round(end));
    p[5] = q.join(":");
  }
  return p.join(",");
}
function timingPoints(doc) {
  return dataLines(section(doc, "TimingPoints")).map((l) => {
    const p = l.split(",");
    const beat = +p[1];
    const uninherited = p.length >= 7 ? p[6].trim() === "1" : beat > 0;
    return { t: +p[0], beat, uninherited, p };
  });
}
const tpLine = (tp, time, beat) => {
  const p = tp.p.slice();
  p[0] = String(Math.round(time * 1000) / 1000).replace(/\.0+$/, "");
  if (beat != null) p[1] = String(beat);
  return p.join(",");
};
// breaks from [Events]: "2,start,end" or "Break,start,end"
function breaks(doc) {
  return dataLines(section(doc, "Events"))
    .map((l) => l.split(","))
    .filter((p) => p[0].trim() === "2" || p[0].trim() === "Break")
    .map((p) => ({ start: +p[1], end: +p[2] }));
}

// osu!'s file name for a difficulty: "Artist - Title (Creator) [Version].osu"
function osuName(i) {
  const n = `${i.artist} - ${i.title} (${i.creator}) [${i.version}]`;
  return safeName(n) + ".osu";
}
const safeName = (s) => String(s).replace(/[<>:"/\\|?*\x00-\x1f]/g, "").replace(/\s+/g, " ").trim().slice(0, 200);
const rateTag = (r) => `${Number(r.toFixed(3))}x`;

// ---------- rate change ----------
// every time in the map divided by the rate (beat lengths of red lines too); the audio is renamed
function rateMap(text, rate, newAudio, pitch) {
  const doc = parseOsuFile(text);
  const T = (t) => Math.round(t / rate);
  const g = section(doc, "General");
  if (newAudio) setKV(doc, "General", "AudioFilename", newAudio);
  const prev = getKV(doc, "General", "PreviewTime");
  if (prev != null && +prev > 0) setKV(doc, "General", "PreviewTime", T(+prev));
  const lead = getKV(doc, "General", "AudioLeadIn");
  if (lead != null && +lead > 0) setKV(doc, "General", "AudioLeadIn", T(+lead));
  void g;
  const ed = getKV(doc, "Editor", "Bookmarks");
  if (ed) setKV(doc, "Editor", "Bookmarks", ed.split(",").filter((x) => x.trim()).map((x) => T(+x)).join(","));
  const v = getKV(doc, "Metadata", "Version") || "";
  setKV(doc, "Metadata", "Version", `${v} ${rateTag(rate)}${pitch ? " (pitch)" : ""}`.trim());
  setKV(doc, "Metadata", "BeatmapID", "0");
  const tags = getKV(doc, "Metadata", "Tags") || "";
  if (!/\bkmt_rate\b/.test(tags)) setKV(doc, "Metadata", "Tags", `${tags} kmt_rate`.trim());
  // timing points
  const tps = section(doc, "TimingPoints");
  if (tps)
    tps.lines = tps.lines.map((l) => {
      if (!l.trim() || l.trim().startsWith("//")) return l;
      const [tp] = timingPoints({ sections: [{ name: "TimingPoints", lines: [l] }] });
      return tpLine(tp, tp.t / rate, tp.uninherited ? tp.beat / rate : null);
    });
  // breaks and video offsets
  const ev = section(doc, "Events");
  if (ev)
    ev.lines = ev.lines.map((l) => {
      const p = l.split(",");
      const k = p[0].trim();
      if (k === "2" || k === "Break") return [p[0], T(+p[1]), T(+p[2]), ...p.slice(3)].join(",");
      if ((k === "1" || k === "Video") && p.length > 1 && isFinite(+p[1])) return [p[0], T(+p[1]), ...p.slice(2)].join(",");
      return l;
    });
  const ho = section(doc, "HitObjects");
  if (ho)
    ho.lines = ho.lines.map((l) => {
      if (!l.trim()) return l;
      const [o] = objects({ sections: [{ name: "HitObjects", lines: [l] }] });
      return objLine(o, o.t / rate, o.end != null ? o.end / rate : null);
    });
  return { text: writeOsuFile(doc), info: info(doc) };
}

// ---------- splitting at breaks ----------
// parts: the objects between breaks (or between gaps of at least minGap ms with no notes)
function splitParts(doc, minGap) {
  const objs = objects(doc).sort((a, b) => a.t - b.t);
  if (!objs.length) return [];
  const cuts = [];
  for (const b of breaks(doc)) cuts.push((b.start + b.end) / 2);
  let busyTill = -Infinity;
  for (let i = 0; i < objs.length; i++) {
    const o = objs[i];
    if (i > 0 && o.t - busyTill >= minGap) cuts.push((busyTill + o.t) / 2);
    busyTill = Math.max(busyTill, o.end != null ? o.end : o.t);
  }
  const sorted = [...new Set(cuts.map(Math.round))].sort((a, b) => a - b);
  const parts = [];
  let cur = [];
  let ci = 0;
  for (const o of objs) {
    while (ci < sorted.length && o.t > sorted[ci]) {
      if (cur.length) parts.push(cur);
      cur = [];
      ci++;
    }
    cur.push(o);
  }
  if (cur.length) parts.push(cur);
  return parts.map((objs) => ({ objs, start: objs[0].t, end: Math.max(...objs.map((o) => (o.end != null ? o.end : o.t))) }));
}
// a copy of the map with only some objects (and optionally every time shifted by -offset)
function subMap(text, part, version, offset) {
  const doc = parseOsuFile(text);
  setKV(doc, "Metadata", "Version", version);
  setKV(doc, "Metadata", "BeatmapID", "0");
  const off = offset || 0;
  const ho = section(doc, "HitObjects");
  ho.lines = part.objs.map((o) => objLine(o, o.t - off, o.end != null ? o.end - off : null));
  if (off) {
    const tps = timingPoints(doc);
    const keep = [];
    // the red and green line in force at the cut, moved to just after it (keeping the beat in phase)
    const lastRed = tps.filter((t) => t.uninherited && t.t <= off).pop();
    const lastGreen = tps.filter((t) => !t.uninherited && t.t <= off).pop();
    if (lastRed) {
      const n = Math.ceil((off - lastRed.t) / lastRed.beat);
      keep.push(tpLine(lastRed, lastRed.t + n * lastRed.beat - off));
    }
    if (lastGreen && (!lastRed || lastGreen.t >= lastRed.t)) keep.push(tpLine(lastGreen, lastRed ? lastRed.t + Math.ceil((off - lastRed.t) / lastRed.beat) * lastRed.beat - off : 0));
    for (const t of tps) if (t.t > off) keep.push(tpLine(t, t.t - off));
    section(doc, "TimingPoints").lines = keep;
    const ev = section(doc, "Events");
    if (ev)
      ev.lines = ev.lines.filter((l) => {
        const k = l.split(",")[0].trim();
        return !(k === "2" || k === "Break");
      });
    setKV(doc, "General", "PreviewTime", Math.max(0, Math.round(part.start - off)));
    setKV(doc, "General", "AudioLeadIn", 0);
  } else {
    setKV(doc, "General", "PreviewTime", Math.round(part.start));
    const ev = section(doc, "Events");
    if (ev)
      ev.lines = ev.lines.filter((l) => {
        const p = l.split(","), k = p[0].trim();
        return !((k === "2" || k === "Break") && (+p[2] < part.start || +p[1] > part.end));
      });
  }
  return writeOsuFile(doc);
}

// ---------- marathon ----------
// maps: [{ text, offset (ms in the joined audio), length }]; one difficulty with everything in it
function marathonMap(maps, meta) {
  const first = parseOsuFile(maps[0].text);
  setKV(first, "General", "AudioFilename", meta.audio);
  setKV(first, "General", "PreviewTime", -1);
  setKV(first, "General", "AudioLeadIn", 0);
  for (const [k, v] of [["Title", meta.title], ["TitleUnicode", meta.title], ["Artist", meta.artist], ["ArtistUnicode", meta.artist], ["Creator", meta.creator], ["Version", meta.version], ["Source", ""], ["Tags", `marathon kmt_marathon ${maps.map((m) => info(parseOsuFile(m.text)).title).join(" ")}`.slice(0, 900)], ["BeatmapID", "0"], ["BeatmapSetID", "-1"]]) setKV(first, "Metadata", k, v);
  if (meta.od != null) setKV(first, "Difficulty", "OverallDifficulty", meta.od);
  if (meta.hp != null) setKV(first, "Difficulty", "HPDrainRate", meta.hp);
  const tps = [], objs = [], brk = [];
  maps.forEach((m, i) => {
    const doc = parseOsuFile(m.text);
    const T = timingPoints(doc), O = objects(doc);
    const red = T.filter((t) => t.uninherited);
    // start each song on its own first red line, in phase, so the last song's timing and scroll speed end there
    if (red.length) {
      const r0 = red[0], n = Math.floor(r0.t / r0.beat);
      tps.push(tpLine(r0, m.offset + r0.t - Math.max(0, n) * r0.beat));
    }
    for (const t of T) if (t.t >= 0 || t.uninherited) tps.push(tpLine(t, m.offset + Math.max(0, t.t)));
    for (const o of O) if (o.t <= m.length) objs.push({ t: m.offset + o.t, line: objLine(o, m.offset + o.t, o.end != null ? m.offset + o.end : null) });
    for (const b of breaks(doc)) if (b.end <= m.length) brk.push(`2,${Math.round(m.offset + b.start)},${Math.round(m.offset + b.end)}`);
    if (i < maps.length - 1 && maps[i + 1].offset - (m.offset + m.length) >= 3000) brk.push(`2,${Math.round(m.offset + m.length + 500)},${Math.round(maps[i + 1].offset - 500)}`);
  });
  section(first, "TimingPoints").lines = [...new Set(tps)].sort((a, b) => +a.split(",")[0] - +b.split(",")[0]);
  section(first, "HitObjects").lines = objs.sort((a, b) => a.t - b.t).map((o) => o.line);
  let ev = section(first, "Events");
  if (!ev) {
    ev = { name: "Events", lines: [] };
    first.sections.splice(Math.max(0, first.sections.findIndex((x) => x.name === "TimingPoints")), 0, ev);
  }
  // keep the first map's background, drop its storyboard and breaks
  const bg = ev.lines.filter((l) => /^0,0,"/.test(l.trim()));
  ev.lines = ["//Background and Video events", ...bg, "//Break Periods", ...brk, "//Storyboard Layer 0 (Background)", ""];
  return writeOsuFile(first);
}
const lastNoteTime = (text) => Math.max(0, ...objects(parseOsuFile(text)).map((o) => (o.end != null ? o.end : o.t)));

// ---------- metadata ----------
const META_KEYS = { title: ["Metadata", "Title"], titleUnicode: ["Metadata", "TitleUnicode"], artist: ["Metadata", "Artist"], artistUnicode: ["Metadata", "ArtistUnicode"], creator: ["Metadata", "Creator"], version: ["Metadata", "Version"], source: ["Metadata", "Source"], tags: ["Metadata", "Tags"], od: ["Difficulty", "OverallDifficulty"], hp: ["Difficulty", "HPDrainRate"] };
// changes: { field: value }; "{v}" in a value is the old value (so "{v} 1.1x" or "{v} mytag")
function editMeta(text, changes) {
  const doc = parseOsuFile(text);
  for (const [k, v] of Object.entries(changes)) {
    if (!META_KEYS[k] || v == null || v === "") continue;
    const [sec, key] = META_KEYS[k];
    const old = getKV(doc, sec, key) || "";
    let val = String(v).replace(/\{v\}/g, old).trim();
    if (k === "od" || k === "hp") {
      const n = +val;
      if (!isFinite(n) || n < 0 || n > 10) continue;
      val = String(n);
    }
    setKV(doc, sec, key, val);
  }
  return writeOsuFile(doc);
}

// ---------- Full LN / No LN ----------
const COLS = (doc) => Math.max(1, Math.min(18, Math.round(+getKV(doc, "Difficulty", "CircleSize") || 4)));
const colOf = (x, keys) => Math.max(0, Math.min(keys - 1, Math.floor((x * keys) / 512)));
// the hit sample part of a line ("0:0:0:0:"), without a hold's end time
function hitSample(o) {
  const e = o.p[5];
  if (e == null || e === "") return "0:0:0:0:";
  if (!o.hold) return e;
  const i = e.indexOf(":");
  return i < 0 ? "0:0:0:0:" : e.slice(i + 1) || "0:0:0:0:";
}
function noteLine(o, end) {
  const p = o.p.slice(0, 5);
  while (p.length < 5) p.push("0");
  let type = (+p[3] || 0) & ~(1 | 2 | 8 | 128);
  if (end != null) {
    p[3] = String(type | 128);
    p.push(`${Math.round(end)}:${hitSample(o)}`);
  } else {
    p[3] = String(type | 1);
    p.push(hitSample(o));
  }
  return p.join(",");
}
// the beat length (ms) in force at a time: the last red line at or before it (else the first one)
function beatAt(reds, t) {
  let b = reds.length ? reds[0].beat : 500;
  for (const r of reds) if (r.t <= t + 1) b = r.beat;
  return b > 0 && isFinite(b) ? b : 500;
}
function renamed(doc, tag, kmtTag) {
  const v = getKV(doc, "Metadata", "Version") || "";
  setKV(doc, "Metadata", "Version", `${v} (${tag})`.trim());
  setKV(doc, "Metadata", "BeatmapID", "0");
  const tags = getKV(doc, "Metadata", "Tags") || "";
  if (!new RegExp(`\\b${kmtTag}\\b`).test(tags)) setKV(doc, "Metadata", "Tags", `${tags} ${kmtTag}`.trim());
}
// every note becomes a long note that ends `gap` before the next note in its column, where gap is
// a fraction of a beat (gapBeat, e.g. 0.25) but at least minGap ms. A long note that would be shorter
// than minLen ms stays a normal note. The last note in each column holds for one beat.
function fullLN(text, opts = {}) {
  const gapBeat = opts.gapBeat > 0 ? +opts.gapBeat : 0.25, minGap = opts.minGap >= 0 ? +opts.minGap : 30, minLen = opts.minLen > 0 ? +opts.minLen : 30;
  const doc = parseOsuFile(text);
  const keys = COLS(doc);
  const reds = timingPoints(doc).filter((t) => t.uninherited).sort((a, b) => a.t - b.t);
  const objs = objects(doc);
  const byCol = new Map();
  objs.forEach((o, i) => {
    const c = colOf(+o.p[0], keys);
    if (!byCol.has(c)) byCol.set(c, []);
    byCol.get(c).push(i);
  });
  const ends = new Array(objs.length).fill(null);
  for (const list of byCol.values()) {
    list.sort((a, b) => objs[a].t - objs[b].t);
    for (let k = 0; k < list.length; k++) {
      const o = objs[list[k]];
      let next = null;
      for (let j = k + 1; j < list.length; j++) if (objs[list[j]].t > o.t) { next = objs[list[j]].t; break; }
      let end;
      if (next == null) end = o.end != null ? o.end : o.t + beatAt(reds, o.t);
      else end = next - Math.max(minGap, beatAt(reds, next) * gapBeat);
      end = Math.floor(end);
      ends[list[k]] = end - o.t >= minLen ? end : null;
    }
  }
  const ho = section(doc, "HitObjects");
  ho.lines = objs.map((o, i) => noteLine(o, ends[i]));
  renamed(doc, "Full LN", "kmt_fullln");
  return { text: writeOsuFile(doc), info: info(doc), notes: objs.length, lns: ends.filter((e) => e != null).length };
}
// every long note becomes a normal note at its start
function noLN(text) {
  const doc = parseOsuFile(text);
  const objs = objects(doc);
  const ho = section(doc, "HitObjects");
  ho.lines = objs.map((o) => noteLine(o, null));
  renamed(doc, "No LN", "kmt_noln");
  return { text: writeOsuFile(doc), info: info(doc), notes: objs.length, lns: 0, had: objs.filter((o) => o.hold).length };
}

// ---------- zip (.osz) ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function dosTime(d) {
  return {
    time: ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff,
    date: (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff,
  };
}
// every file in dir (and its folders) into a standard zip at out; deflated when that's smaller
async function zipFolder(dir, out, onP) {
  const zlib = require("zlib");
  const { promisify } = require("util");
  const deflate = promisify(zlib.deflateRaw);
  const files = [];
  const walk = async (d, rel) => {
    for (const e of await fs.promises.readdir(d, { withFileTypes: true })) {
      const f = path.join(d, e.name), r = rel ? `${rel}/${e.name}` : e.name;
      if (path.resolve(f) === path.resolve(out)) continue;
      if (e.isDirectory()) await walk(f, r);
      else if (e.isFile()) files.push({ f, r });
    }
  };
  await walk(dir, "");
  if (!files.length) throw new Error("That folder is empty.");
  const tmp = `${out}.part`;
  const fh = await fs.promises.open(tmp, "w");
  const central = [];
  let off = 0;
  try {
    for (let i = 0; i < files.length; i++) {
      const { f, r } = files[i];
      const data = await fs.promises.readFile(f);
      const st = await fs.promises.stat(f);
      const crc = crc32(data);
      let body = data, method = 0;
      if (data.length > 64 && !/\.(mp3|ogg|jpe?g|png|mp4|avi|flv|webm|zip|osz)$/i.test(r)) {
        const z = await deflate(data, { level: 6 });
        if (z.length < data.length) (body = z), (method = 8);
      }
      if (off + body.length > 0xfffffff0) throw new Error("Too big for an .osz (over 4 GB).");
      const name = Buffer.from(r, "utf8");
      const { time, date } = dosTime(st.mtime);
      const h = Buffer.alloc(30);
      h.writeUInt32LE(0x04034b50, 0);
      h.writeUInt16LE(20, 4);
      h.writeUInt16LE(0x0800, 6); // names are UTF-8
      h.writeUInt16LE(method, 8);
      h.writeUInt16LE(time, 10);
      h.writeUInt16LE(date, 12);
      h.writeUInt32LE(crc, 14);
      h.writeUInt32LE(body.length, 18);
      h.writeUInt32LE(data.length, 22);
      h.writeUInt16LE(name.length, 26);
      h.writeUInt16LE(0, 28);
      await fh.write(Buffer.concat([h, name]));
      await fh.write(body);
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0);
      c.writeUInt16LE(20, 4);
      c.writeUInt16LE(20, 6);
      c.writeUInt16LE(0x0800, 8);
      c.writeUInt16LE(method, 10);
      c.writeUInt16LE(time, 12);
      c.writeUInt16LE(date, 14);
      c.writeUInt32LE(crc, 16);
      c.writeUInt32LE(body.length, 20);
      c.writeUInt32LE(data.length, 24);
      c.writeUInt16LE(name.length, 28);
      c.writeUInt32LE(off, 42);
      central.push(Buffer.concat([c, name]));
      off += 30 + name.length + body.length;
      if (onP) onP((i + 1) / files.length);
    }
    const cd = Buffer.concat(central);
    const e = Buffer.alloc(22);
    e.writeUInt32LE(0x06054b50, 0);
    e.writeUInt16LE(files.length, 8);
    e.writeUInt16LE(files.length, 10);
    e.writeUInt32LE(cd.length, 12);
    e.writeUInt32LE(off, 16);
    await fh.write(Buffer.concat([cd, e]));
  } catch (err) {
    await fh.close();
    await fs.promises.unlink(tmp).catch(() => {});
    throw err;
  }
  await fh.close();
  await fs.promises.rename(tmp, out);
  return { files: files.length, bytes: off };
}

// ---------- plain colour PNG ----------
function solidPng(w, h, hex) {
  const zlib = require("zlib");
  const m = String(hex || "").match(/^#?([0-9a-f]{6})$/i);
  const rgb = m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : [0, 0, 0];
  const row = Buffer.alloc(1 + w * 3);
  for (let x = 0; x < w; x++) row.set(rgb, 1 + x * 3);
  const raw = Buffer.alloc(row.length * h);
  for (let y = 0; y < h; y++) row.copy(raw, y * row.length);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
// the background image named in a map's [Events] ("0,0,"bg.jpg",0,0"), or ""
function bgOf(text) {
  const ev = section(parseOsuFile(text), "Events");
  const l = ev && ev.lines.find((x) => /^0,0,"/.test(x.trim()));
  return l ? l.trim().split('"')[1] || "" : "";
}
// the map with its background line pointing at img (a line is added when there's none)
function setBg(text, img) {
  const doc = parseOsuFile(text);
  let ev = section(doc, "Events");
  if (!ev) {
    ev = { name: "Events", lines: ["//Background and Video events"] };
    doc.sections.splice(Math.max(0, doc.sections.findIndex((x) => x.name === "TimingPoints")), 0, ev);
  }
  const i = ev.lines.findIndex((x) => /^0,0,"/.test(x.trim()));
  if (i >= 0) {
    const m = ev.lines[i].trim().match(/^0,0,"[^"]*"(.*)$/);
    ev.lines[i] = `0,0,"${img}"${m ? m[1] : ",0,0"}`;
  } else {
    const at = ev.lines.findIndex((x) => /Background and Video/i.test(x));
    ev.lines.splice(at >= 0 ? at + 1 : 0, 0, `0,0,"${img}",0,0`);
  }
  return writeOsuFile(doc);
}

// ---------- FFmpeg ----------
function run(bin, args, onLine) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true });
    let err = "";
    p.stderr.on("data", (d) => {
      const s = d.toString();
      err = (err + s).slice(-6000);
      if (onLine) onLine(s);
    });
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(err) : reject(new Error(`FFmpeg failed (${code}): ${err.split("\n").filter(Boolean).slice(-3).join(" ")}`))));
  });
}
// the audio's length and sample rate, from FFmpeg's own report
async function probe(ff, file) {
  const out = await new Promise((resolve) => {
    const p = spawn(ff, ["-hide_banner", "-i", file], { windowsHide: true });
    let s = "";
    p.stderr.on("data", (d) => (s += d));
    p.on("close", () => resolve(s));
    p.on("error", () => resolve(""));
  });
  const d = out.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  const hz = out.match(/Audio:.*?(\d{4,6}) Hz/);
  return { ms: d ? (+d[1] * 3600 + +d[2] * 60 + +d[3]) * 1000 : null, hz: hz ? +hz[1] : 44100 };
}
const atempo = (r) => {
  const f = [];
  while (r > 2) (f.push("atempo=2"), (r /= 2));
  while (r < 0.5) (f.push("atempo=0.5"), (r /= 0.5));
  f.push(`atempo=${r.toFixed(6)}`);
  return f.join(",");
};
const progressFrom = (total, cb) => (s) => {
  const m = s.match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (m && total && cb) cb(Math.min(1, ((+m[1] * 3600 + +m[2] * 60 + +m[3]) * 1000) / total));
};
async function rateAudio(ff, src, dst, rate, pitch, onP) {
  const { ms, hz } = await probe(ff, src);
  const filter = pitch ? `asetrate=${Math.round(hz * rate)},aresample=${hz}` : atempo(rate);
  await run(ff, ["-hide_banner", "-y", "-i", src, "-vn", "-map", "0:a:0", "-filter:a", filter, "-c:a", "libmp3lame", "-q:a", "2", dst], progressFrom(ms ? ms / rate : 0, onP));
}
async function cutAudio(ff, src, dst, fromMs, toMs) {
  await run(ff, ["-hide_banner", "-y", "-ss", (fromMs / 1000).toFixed(3), "-to", (toMs / 1000).toFixed(3), "-i", src, "-vn", "-map", "0:a:0", "-c:a", "libmp3lame", "-q:a", "2", dst]);
}
// songs: [{ file, from 0, to ms, gapAfter ms }] joined into one mp3
async function joinAudio(ff, songs, dst, onP) {
  const args = ["-hide_banner", "-y"];
  for (const s of songs) args.push("-i", s.file);
  const parts = [];
  let total = 0;
  songs.forEach((s, i) => {
    parts.push(`[${i}:a:0]atrim=0:${(s.to / 1000).toFixed(3)},asetpts=PTS-STARTPTS,aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo${s.gapAfter ? `,apad=pad_dur=${(s.gapAfter / 1000).toFixed(3)}` : ""}[a${i}]`);
    total += s.to + (s.gapAfter || 0);
  });
  const filter = `${parts.join(";")};${songs.map((_, i) => `[a${i}]`).join("")}concat=n=${songs.length}:v=0:a=1[out]`;
  args.push("-filter_complex", filter, "-map", "[out]", "-c:a", "libmp3lame", "-q:a", "2", dst);
  await run(ff, args, progressFrom(total, onP));
}

module.exports = { parseOsuFile, writeOsuFile, getKV, setKV, info, objects, timingPoints, breaks, osuName, safeName, rateTag, rateMap, splitParts, subMap, marathonMap, lastNoteTime, editMeta, META_KEYS, probe, rateAudio, cutAudio, joinAudio, run, fullLN, noLN, zipFolder, crc32, solidPng, bgOf, setBg };
