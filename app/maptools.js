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

module.exports = { parseOsuFile, writeOsuFile, getKV, setKV, info, objects, timingPoints, breaks, osuName, safeName, rateTag, rateMap, splitParts, subMap, marathonMap, lastNoteTime, editMeta, META_KEYS, probe, rateAudio, cutAudio, joinAudio, run };
