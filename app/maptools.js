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
// the map's main BPM: the red line's beat that lasts longest (up to the last note), as osu! picks it
function mainBeat(doc) {
  const red = timingPoints(doc).filter((t) => t.uninherited && t.beat > 0).sort((a, b) => a.t - b.t);
  if (!red.length) return null;
  const O = objects(doc);
  const last = O.length ? Math.max(...O.map((o) => (o.end != null ? o.end : o.t))) : red[red.length - 1].t;
  const dur = new Map();
  red.forEach((r, i) => {
    const till = i + 1 < red.length ? red[i + 1].t : Math.max(last, r.t);
    const k = Math.round(r.beat * 1000) / 1000;
    dur.set(k, (dur.get(k) || 0) + Math.max(0, till - (i === 0 ? Math.min(r.t, 0) : r.t)));
  });
  let best = red[0].beat, bestD = -1;
  for (const [k, d] of dur) if (d > bestD) (best = k), (bestD = d);
  return best;
}
const mainBpm = (doc) => {
  const b = mainBeat(doc);
  return b ? 60000 / b : null;
};

// the difficulty name of a rate copy: a template with {version}, {rate}, {bpm}, {msd} (and {pitch})
const RATE_NAME = "{version} {rate}x";
const RATE_FIELDS = ["version", "rate", "bpm", "msd", "pitch"];
// null when the template is fine, else what's wrong with it (in plain words)
function checkRateName(tpl) {
  const t = String(tpl == null ? "" : tpl);
  if (!t.trim()) return "The name can't be empty.";
  if (t.length > 120) return "The name is too long.";
  const unknown = (t.match(/\{[^{}]*\}/g) || []).map((x) => x.slice(1, -1)).filter((x) => !RATE_FIELDS.includes(x.toLowerCase()));
  if (unknown.length) return `Unknown field {${unknown[0]}}. Use {version}, {rate}, {bpm} or {msd}.`;
  const rest = t.replace(/\{[^{}]*\}/g, "");
  const bad = rest.match(/[<>:"/\\|?*\x00-\x1f{}]/);
  if (bad) return /[\x00-\x1f]/.test(bad[0]) ? "The name has a control character in it." : /[{}]/.test(bad[0]) ? `A lone "${bad[0]}" can't be in the name.` : `"${bad[0]}" can't be in the name (Windows doesn't allow it in file names).`;
  if (!/\{rate\}/i.test(t) && !/\{bpm\}/i.test(t) && !/\{msd\}/i.test(t)) return "Put {rate} or {bpm} in the name, or every copy gets the same name.";
  return null;
}
// fill in the template; values are cleaned so the result is always a legal file name part
function rateName(tpl, v) {
  const t = checkRateName(tpl) ? RATE_NAME : String(tpl);
  const clean = (x) => String(x == null ? "" : x).replace(/[<>:"/\\|?*\x00-\x1f]/g, "");
  const out = t.replace(/\{(\w+)\}/g, (_, k) => {
    k = k.toLowerCase();
    if (k === "rate") return String(Number((+v.rate).toFixed(3)));
    if (k === "bpm") return v.bpm ? String(Math.round(v.bpm)) : "";
    if (k === "msd") return v.msd != null && isFinite(v.msd) ? (+v.msd).toFixed(2) : "";
    if (k === "pitch") return v.pitch ? "(pitch)" : "";
    return clean(v[k]);
  });
  // without {pitch}, pitched copies still get a different name from the plain ones
  const named = /\{pitch\}/i.test(t) || !v.pitch ? out : `${out} (pitch)`;
  return named.replace(/\s+/g, " ").replace(/^[\s.]+|[\s.]+$/g, "") || `${clean(v.version)} ${rateTag(+v.rate)}`.trim();
}
// "keep" (or empty) leaves the map's own value; a number 0-10 replaces it
const odhp = (x) => (x == null || x === "" || String(x).trim().toLowerCase() === "keep" || !isFinite(+x) || +x < 0 || +x > 10 ? null : Math.round(+x * 10) / 10);

// every time in the map divided by the rate (beat lengths of red lines too); the audio is renamed.
// opts: { name: template, msd, od, hp } (or a bare boolean for pitch, as before)
function rateMap(text, rate, newAudio, pitch, opts) {
  opts = opts || {};
  const doc = parseOsuFile(text);
  const T = (t) => Math.round(t / rate);
  const bpm0 = mainBpm(doc);
  if (newAudio) setKV(doc, "General", "AudioFilename", newAudio);
  const prev = getKV(doc, "General", "PreviewTime");
  if (prev != null && +prev > 0) setKV(doc, "General", "PreviewTime", T(+prev));
  const lead = getKV(doc, "General", "AudioLeadIn");
  if (lead != null && +lead > 0) setKV(doc, "General", "AudioLeadIn", T(+lead));
  const ed = getKV(doc, "Editor", "Bookmarks");
  if (ed) setKV(doc, "Editor", "Bookmarks", ed.split(",").filter((x) => x.trim()).map((x) => T(+x)).join(","));
  const v = getKV(doc, "Metadata", "Version") || "";
  setKV(doc, "Metadata", "Version", rateName(opts.name || RATE_NAME, { version: v, rate, bpm: bpm0 ? bpm0 * rate : null, msd: opts.msd, pitch }));
  setKV(doc, "Metadata", "BeatmapID", "0");
  const tags = getKV(doc, "Metadata", "Tags") || "";
  if (!/\bkmt_rate\b/.test(tags)) setKV(doc, "Metadata", "Tags", `${tags} kmt_rate`.trim());
  const od = odhp(opts.od), hp = odhp(opts.hp);
  if (od != null) setKV(doc, "Difficulty", "OverallDifficulty", od);
  if (hp != null) setKV(doc, "Difficulty", "HPDrainRate", hp);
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
// maps: [{ text, offset (ms in the joined audio), start, end (the part of the map used, in its own
// time; or length from 0) }]; one difficulty with everything in it. Each song starts with its own
// red and green line, and its green lines are scaled so its scroll speed is what it was in its own
// map (osu!mania scales scroll with the BPM against the map's main BPM).
const SV_MIN = 0.1, SV_MAX = 10;
function marathonMap(maps, meta) {
  const first = parseOsuFile(maps[0].text);
  setKV(first, "General", "AudioFilename", meta.audio);
  setKV(first, "General", "PreviewTime", -1);
  setKV(first, "General", "AudioLeadIn", 0);
  for (const [k, v] of [["Title", meta.title], ["TitleUnicode", meta.title], ["Artist", meta.artist], ["ArtistUnicode", meta.artist], ["Creator", meta.creator], ["Version", meta.version], ["Source", ""], ["Tags", `marathon kmt_marathon ${maps.map((m) => info(parseOsuFile(m.text)).title).join(" ")}`.slice(0, 900)], ["BeatmapID", "0"], ["BeatmapSetID", "-1"]]) setKV(first, "Metadata", k, v);
  if (meta.od != null) setKV(first, "Difficulty", "OverallDifficulty", meta.od);
  if (meta.hp != null) setKV(first, "Difficulty", "HPDrainRate", meta.hp);
  // pass 1: each song's lines, notes and breaks in the marathon's time
  const songs = [];
  let prevEnd = -Infinity;
  maps.forEach((m, i) => {
    const doc = parseOsuFile(m.text);
    const start = m.start || 0, end = m.end != null ? m.end : start + m.length;
    const shift = m.offset - start;
    const T = timingPoints(doc).sort((a, b) => a.t - b.t), O = objects(doc);
    const red = T.filter((t) => t.uninherited && t.beat > 0);
    const lines = []; // { t, beat, red, p, sv }
    const objs = O.filter((o) => o.t >= start - 0.5 && o.t <= end + 0.5);
    const firstNote = objs.length ? Math.min(...objs.map((o) => o.t)) + shift : m.offset;
    if (red.length) {
      // the red line in force at the start, put on its beat just before the start (or just after,
      // if that would land on the last song's notes), so the beat stays in phase
      const r0 = red.filter((t) => t.t <= start).pop() || red[0];
      let at = r0.t + Math.floor((start - r0.t) / r0.beat) * r0.beat + shift;
      if (at <= prevEnd || at > firstNote) at = r0.t + Math.ceil((start - r0.t) / r0.beat) * r0.beat + shift;
      if (at <= prevEnd || at > firstNote) at = m.offset;
      const g0 = T.filter((t) => !t.uninherited && t.t <= start && t.t >= r0.t).pop();
      lines.push({ t: at, beat: r0.beat, red: true, p: r0.p });
      lines.push({ t: at, beat: g0 ? g0.beat : -100, red: false, p: g0 ? g0.p : r0.p, made: !g0 });
    }
    for (const t of T) if (t.t > start && t.t <= end) lines.push({ t: t.t + shift, beat: t.beat, red: t.uninherited, p: t.p });
    const brk = [];
    for (const b of breaks(doc)) if (b.start >= start && b.end <= end) brk.push([b.start + shift, b.end + shift]);
    const out = objs.map((o) => ({ t: o.t + shift, line: objLine(o, o.t + shift, o.end != null ? o.end + shift : null) }));
    const last = objs.length ? Math.max(...objs.map((o) => (o.end != null ? o.end : o.t))) + shift : m.offset;
    prevEnd = Math.max(prevEnd, last);
    songs.push({ m, i, doc, lines, out, brk, base: mainBeat(doc), endOut: m.offset + (end - start) });
  });
  // the marathon's main beat, the same way osu! picks it (the red line's beat that lasts longest)
  const reds = songs.flatMap((s) => s.lines.filter((l) => l.red)).sort((a, b) => a.t - b.t);
  const lastOut = Math.max(...songs.flatMap((s) => s.out.map((o) => o.t)), 0);
  const dur = new Map();
  reds.forEach((r, k) => {
    const till = k + 1 < reds.length ? reds[k + 1].t : Math.max(lastOut, r.t);
    const key = Math.round(r.beat * 1000) / 1000;
    dur.set(key, (dur.get(key) || 0) + Math.max(0, till - r.t));
  });
  let base = null, bestD = -1;
  for (const [k, d] of dur) if (d > bestD) (base = k), (bestD = d);
  // pass 2: osu!mania's scroll is (BPM / main BPM) x green line, so to keep each song's own scroll
  // its green lines are scaled by (song's main beat / marathon's main beat)
  const tps = [], objs = [], brk = [];
  songs.forEach((s, i) => {
    const k = base && s.base ? s.base / base : 1;
    const scaled = Math.abs(k - 1) > 1e-6;
    // every red line resets the scroll to 1x, so a scaled song needs a green line on each red one
    const withGreens = [];
    s.lines.forEach((l, j) => {
      withGreens.push(l);
      if (l.red && scaled && !s.lines.some((x, y) => y !== j && !x.red && Math.abs(x.t - l.t) < 0.5)) withGreens.push({ t: l.t, beat: -100, red: false, p: l.p, made: true });
    });
    for (const l of withGreens) {
      if (l.red) {
        tps.push({ t: l.t, red: true, line: tpLine({ p: l.p }, l.t, l.beat) });
        continue;
      }
      let sv = l.beat < 0 ? -100 / l.beat : 1;
      if (scaled) sv *= k;
      sv = Math.max(SV_MIN, Math.min(SV_MAX, sv));
      if (!scaled && !l.made) {
        tps.push({ t: l.t, red: false, line: tpLine({ p: l.p }, l.t) });
        continue;
      }
      const p = l.p.slice();
      const pad = ["0", "0", "4", "0", "0", "100", "0", "0"];
      while (p.length < 8) p.push(pad[p.length]);
      p[6] = "0";
      tps.push({ t: l.t, red: false, line: tpLine({ p }, l.t, String(Math.round((-100 / sv) * 1e6) / 1e6)) });
    }
    for (const o of s.out) objs.push(o);
    for (const b of s.brk) brk.push(`2,${Math.round(b[0])},${Math.round(b[1])}`);
    const next = songs[i + 1];
    if (next && next.m.offset - s.endOut >= 3000) brk.push(`2,${Math.round(s.endOut + 500)},${Math.round(next.m.offset - 500)}`);
  });
  // red before green at the same time (osu! reads them in order)
  tps.sort((a, b) => a.t - b.t || (a.red === b.red ? 0 : a.red ? -1 : 1));
  const seen = new Set();
  section(first, "TimingPoints").lines = tps.map((x) => x.line).filter((l) => (seen.has(l) ? false : seen.add(l)));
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
// songs: [{ file, from ms (0), to ms, rate (1), pitch, hz (the file's sample rate), gapAfter ms }]
// joined into one mp3. Each part is cut from its own audio, sped up, then padded or trimmed to
// exactly (to - from) / rate + gapAfter, so the notes placed by marathonMap stay on the music.
async function joinAudio(ff, songs, dst, onP) {
  const args = ["-hide_banner", "-y"];
  for (const s of songs) args.push("-i", s.file);
  const parts = [];
  let total = 0;
  songs.forEach((s, i) => {
    const from = Math.max(0, s.from || 0), rate = s.rate && isFinite(s.rate) ? s.rate : 1;
    const len = (s.to - from) / rate + (s.gapAfter || 0);
    const speed = Math.abs(rate - 1) < 1e-6 ? "" : s.pitch ? `asetrate=${Math.round((s.hz || 44100) * rate)},` : `${atempo(rate)},`;
    parts.push(`[${i}:a:0]atrim=start=${(from / 1000).toFixed(3)}:end=${(s.to / 1000).toFixed(3)},asetpts=PTS-STARTPTS,${speed}aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,apad=whole_dur=${(len / 1000).toFixed(3)},atrim=duration=${(len / 1000).toFixed(3)},asetpts=PTS-STARTPTS[a${i}]`);
    total += len;
  });
  const filter = `${parts.join(";")};${songs.map((_, i) => `[a${i}]`).join("")}concat=n=${songs.length}:v=0:a=1[out]`;
  args.push("-filter_complex", filter, "-map", "[out]", "-c:a", "libmp3lame", "-q:a", "2", dst);
  await run(ff, args, progressFrom(total, onP));
}

module.exports = { parseOsuFile, writeOsuFile, getKV, setKV, info, objects, timingPoints, breaks, osuName, safeName, rateTag, rateMap, splitParts, subMap, marathonMap, lastNoteTime, editMeta, META_KEYS, probe, rateAudio, cutAudio, joinAudio, run, fullLN, noLN, zipFolder, crc32, solidPng, bgOf, setBg, RATE_NAME, checkRateName, rateName, mainBpm, mainBeat, odhp };
