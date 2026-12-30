// Chart conversion: Quaver (.qua) and StepMania (.sm, .ssc) charts to osu!mania .osu files.
// Each chart gives { meta, keys, bpms: [{ t, bpm }], svs: [{ t, x }], notes: [{ t, lane, end }] }
// in milliseconds, which toOsu writes out.

// ---------- Quaver (.qua is YAML; only the parts charts use) ----------
function parseQua(text) {
  const top = {}, lists = {};
  let list = null, item = null, itemIndent = null;
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith("#")) continue;
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();
    if (indent === 0 && !line.startsWith("-")) {
      const m = line.match(/^([A-Za-z]+):\s*(.*)$/);
      if (!m) continue;
      if (m[2] === "" || m[2] === "[]") {
        list = m[1];
        lists[list] = [];
        item = null;
        itemIndent = null;
      } else {
        const v = m[2];
        top[m[1]] = /^'.*'$/.test(v) ? v.slice(1, -1).replace(/''/g, "'") : v.replace(/^['"]|['"]$/g, "");
        list = null;
      }
      continue;
    }
    if (!list) continue;
    // items of nested lists (a note's KeySounds) aren't items of this list
    if (line.startsWith("- ") && indent <= 2 && (itemIndent == null || indent === itemIndent)) {
      itemIndent = indent;
      item = {};
      lists[list].push(item);
      const m = line.slice(2).match(/^([A-Za-z]+):\s*(.*)$/);
      if (m) item[m[1]] = m[2];
    } else if (item && indent === itemIndent + 2) {
      const m = line.match(/^([A-Za-z]+):\s*(.*)$/);
      if (m && !(m[1] in item)) item[m[1]] = m[2];
    }
  }
  // the scratch key is one more lane, after the others
  const keys = (/Keys7/.test(top.Mode || "") ? 7 : /Keys4/.test(top.Mode || "") ? 4 : +String(top.Mode || "").replace(/\D/g, "") || 4) + (/^true$/i.test(top.HasScratchKey || "") ? 1 : 0);
  const num = (v, d = 0) => (v == null || v === "" ? d : +v);
  const bpms = (lists.TimingPoints || []).map((p) => ({ t: num(p.StartTime), bpm: num(p.Bpm, 120) })).filter((p) => p.bpm > 0).sort((a, b) => a.t - b.t);
  // (Quaver leaves out a Multiplier of 0, like a StartTime of 0)
  const svs = (lists.SliderVelocities || []).map((p) => ({ t: num(p.StartTime), x: num(p.Multiplier, 0) })).sort((a, b) => a.t - b.t);
  const notes = (lists.HitObjects || []).map((h) => ({ t: num(h.StartTime), lane: num(h.Lane, 1) - 1, end: h.EndTime != null && num(h.EndTime) > num(h.StartTime) ? num(h.EndTime) : null })).filter((n) => n.lane >= 0 && n.lane < keys).sort((a, b) => a.t - b.t);
  return [{ meta: { title: top.Title || "", artist: top.Artist || "", creator: top.Creator || "", version: top.DifficultyName || "Converted", source: top.Source || "", tags: top.Tags || "", audio: top.AudioFile || "", bg: top.BackgroundFile || "", preview: num(top.SongPreviewTime, -1) }, keys, bpms, svs, notes }];
}

// ---------- StepMania (.sm, .ssc) ----------
const STEPS_KEYS = { "dance-single": 4, "dance-double": 8, "dance-solo": 6, "dance-threepanel": 3, "pump-single": 5, "pump-halfdouble": 6, "pump-double": 10, "kb7-single": 7, "techno-single4": 4, "techno-single5": 5, "techno-single8": 8, "beat-single5": 6, "beat-single7": 8 };
function tags(text) {
  // #TAG:value; (values can span lines)
  const out = [];
  const re = /#([A-Z0-9]+):([^;]*);/gi;
  let m;
  const clean = text.replace(/\/\/[^\n]*/g, "");
  while ((m = re.exec(clean))) out.push([m[1].toUpperCase(), m[2]]);
  return out;
}
const pairs = (s) =>
  String(s || "")
    .split(",")
    .map((x) => x.trim().split("="))
    .filter((p) => p.length === 2 && isFinite(+p[0]) && isFinite(+p[1]))
    .map(([a, b]) => [+a, +b]);
// beat → milliseconds, with BPM changes, stops (after the notes on their beat) and delays (before them)
function beatClock(offset, bpms, stops, delays = []) {
  const B = bpms.length ? bpms.slice().sort((a, b) => a[0] - b[0]) : [[0, 120]];
  const S = stops.slice().sort((a, b) => a[0] - b[0]);
  return (beat) => {
    let t = -offset, b = 0, bpm = B[0][1];
    for (let i = 0; i < B.length; i++) {
      const [ib, ibpm] = B[i];
      if (ib >= beat) break;
      if (ib > b) {
        t += ((ib - b) * 60) / bpm;
        b = ib;
      }
      bpm = ibpm;
    }
    t += ((beat - b) * 60) / bpm;
    for (const [sb, sec] of S) if (sb < beat) t += sec;
    for (const [db, sec] of delays) if (db <= beat) t += sec;
    return t * 1000;
  };
}
function smNotes(data, keys, clock) {
  const notes = [], open = new Array(keys).fill(null);
  const measures = data.split(",");
  measures.forEach((meas, mi) => {
    const rows = meas.split(/\s+/).map((r) => r.trim()).filter((r) => r.length >= keys);
    rows.forEach((row, ri) => {
      const beat = mi * 4 + (ri * 4) / rows.length, t = clock(beat);
      for (let c = 0; c < keys; c++) {
        const ch = row[c];
        if (ch === "1") notes.push({ t, lane: c, end: null });
        else if (ch === "2" || ch === "4") open[c] = { t, lane: c, end: null };
        else if (ch === "3" && open[c]) {
          open[c].end = t > open[c].t ? t : null;
          notes.push(open[c]);
          open[c] = null;
        }
      }
    });
  });
  for (const o of open) if (o) notes.push(o);
  return notes.sort((a, b) => a.t - b.t);
}
function parseSm(text, ssc) {
  const all = tags(text);
  const g = {};
  const charts = [];
  let cur = null;
  for (const [k, v] of all) {
    if (ssc && k === "NOTEDATA") {
      cur = {};
      charts.push(cur);
      continue;
    }
    if (!ssc && k === "NOTES") {
      const f = v.split(":");
      if (f.length >= 6) charts.push({ STEPSTYPE: f[0].trim(), DESCRIPTION: f[1].trim(), DIFFICULTY: f[2].trim(), METER: f[3].trim(), NOTES: f.slice(5).join(":") });
      continue;
    }
    if (cur) cur[k] = v;
    else g[k] = v;
  }
  const offset = +g.OFFSET || 0;
  const out = [];
  for (const ch of charts) {
    const keys = STEPS_KEYS[String(ch.STEPSTYPE || "").trim().toLowerCase()];
    if (!keys || !ch.NOTES) continue;
    // a .ssc chart with its own #BPMS has its own timing (an empty #STOPS there means no stops)
    const own = ch.BPMS != null;
    const bpms = pairs(own ? ch.BPMS : g.BPMS), stops = pairs(own ? ch.STOPS : g.STOPS), delays = pairs(own ? ch.DELAYS : g.DELAYS);
    const off = ch.OFFSET != null ? +ch.OFFSET || 0 : offset;
    const clock = beatClock(off, bpms, stops, delays);
    // timing points go where the beat goes on: after a stop on their beat. A stop gets one at its
    // end too, so osu!'s beat grid lines up with the notes after it
    const B = (bpms.length ? bpms : [[0, 120]]).slice().sort((a, b) => a[0] - b[0]);
    const bpmAt = (beat) => B.reduce((v, [b, x]) => (b <= beat ? x : v), B[0][1]);
    const resume = (beat) => clock(beat) + stops.reduce((s, [sb, sec]) => s + (sb === beat ? sec * 1000 : 0), 0);
    const tps = [...B.map(([b]) => b), ...stops.filter(([, sec]) => sec > 0).map(([sb]) => sb)]
      .sort((a, b) => a - b)
      .filter((b, i, a) => i === 0 || b !== a[i - 1])
      .map((b) => ({ t: resume(b), bpm: bpmAt(b) }));
    const notes = smNotes(ch.NOTES, keys, clock);
    if (!notes.length) continue;
    const name = [ch.DIFFICULTY, ch.METER && `(${ch.METER})`, ch.DESCRIPTION || ch.CHARTNAME].filter(Boolean).join(" ").trim();
    out.push({
      meta: { title: g.TITLE || "", artist: g.ARTIST || "", creator: ch.CREDIT || g.CREDIT || "StepMania", version: `${keys}K ${name || "Converted"}`, source: "", tags: "stepmania", audio: g.MUSIC || "", bg: g.BACKGROUND || "", preview: g.SAMPLESTART ? Math.round(+g.SAMPLESTART * 1000) : -1 },
      keys,
      bpms: tps,
      svs: [],
      notes,
    });
  }
  return out;
}

// ---------- .osu ----------
function toOsu(c, od) {
  const k = c.keys, m = c.meta;
  const x = (lane) => Math.floor(((lane + 0.5) * 512) / k);
  // times stay as they are, against the audio: osu! takes timing points before 0, and moving the
  // chart would put it out of sync with the music
  const T = (t) => Math.round(t);
  const tps = [];
  const sv = (t, x) => `${t},${x > 0 ? (-100 / x).toFixed(4) : "-10000.0000"},4,1,0,60,0,0`; // 0x: the slowest osu! has
  for (const b of c.bpms) tps.push([T(b.t), `${T(b.t)},${Number((60000 / b.bpm).toFixed(10))},4,1,0,60,1,0`]);
  for (const s of c.svs) if (s.x >= 0) tps.push([T(s.t) + 0.1, sv(T(s.t), s.x)]);
  // a timing point puts osu!'s scroll speed back to 1x; Quaver's speed carries on over BPM changes
  for (const b of c.bpms) {
    const tb = T(b.t);
    let last = null;
    for (const s of c.svs) if (s.x >= 0 && T(s.t) <= tb) last = s;
    if (last && T(last.t) < tb && last.x !== 1) tps.push([tb + 0.05, sv(tb, last.x)]);
  }
  tps.sort((a, b) => a[0] - b[0]);
  const hit = c.notes.map((n) => (n.end != null ? `${x(n.lane)},192,${T(n.t)},128,0,${T(n.end)}:0:0:0:0:` : `${x(n.lane)},192,${T(n.t)},1,0,0:0:0:0:`));
  const clean = (s) => String(s || "").replace(/[\r\n]/g, " ").trim();
  return [
    "osu file format v14",
    "",
    "[General]",
    `AudioFilename: ${clean(m.audio)}`,
    "AudioLeadIn: 0",
    `PreviewTime: ${m.preview >= 0 ? T(m.preview) : -1}`,
    "Countdown: 0",
    "SampleSet: Normal",
    "StackLeniency: 0.7",
    "Mode: 3",
    "LetterboxInBreaks: 0",
    "SpecialStyle: 0",
    "WidescreenStoryboard: 0",
    "",
    "[Editor]",
    "DistanceSpacing: 1",
    "BeatDivisor: 4",
    "GridSize: 4",
    "TimelineZoom: 1",
    "",
    "[Metadata]",
    `Title:${clean(m.title)}`,
    `TitleUnicode:${clean(m.title)}`,
    `Artist:${clean(m.artist)}`,
    `ArtistUnicode:${clean(m.artist)}`,
    `Creator:${clean(m.creator)}`,
    `Version:${clean(m.version)}`,
    `Source:${clean(m.source)}`,
    `Tags:${clean(m.tags)} kmt_converted`.trim(),
    "BeatmapID:0",
    "BeatmapSetID:-1",
    "",
    "[Difficulty]",
    "HPDrainRate:8",
    `CircleSize:${k}`,
    `OverallDifficulty:${od == null ? 8 : od}`,
    "ApproachRate:5",
    "SliderMultiplier:1.4",
    "SliderTickRate:1",
    "",
    "[Events]",
    "//Background and Video events",
    ...(m.bg ? [`0,0,"${clean(m.bg)}",0,0`] : []),
    "//Break Periods",
    "",
    "[TimingPoints]",
    ...tps.map((t) => t[1]),
    "",
    "",
    "[HitObjects]",
    ...hit,
    "",
  ].join("\r\n");
}

function convertText(text, ext) {
  ext = String(ext).toLowerCase();
  if (ext === ".qua") return parseQua(text);
  if (ext === ".sm") return parseSm(text, false);
  if (ext === ".ssc") return parseSm(text, true);
  throw new Error("Only .qua, .sm and .ssc charts can be converted.");
}

module.exports = { convertText, toOsu, parseQua, parseSm };
