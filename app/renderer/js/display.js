(() => {
  "use strict";
  const E = window.ManiaEngine;
  const params = new URLSearchParams(location.search);
  let HOST = "127.0.0.1:24050";

  const LABELS = {
    etterna: ["MARV", "PERF", "GREAT", "GOOD", "BAD", "MISS"],
    osu: ["320", "300", "200", "100", "50", "MISS"],
  };

  const settings = {
    layout: null,
    layouts: null,
    layoutName: "Default",
    labels: "etterna",
    breakdown: "count",
    middle: "thumb",
    names: "fingers",
    hands: true,
    offsets: false,
    showDan: true,
    showReleases: true,
    releaseArt: true,
    playbar: true,
    earlyLate: true,
    overall: true,
    showPP: true,
    showPauses: true,
    showMods: true,
    lazerAcc: false,
    lazerSkinPath: "",
    look: "full",
    autoDeafen: false,
    deafenAt: 70,
    deafenPace: "fc",
    deafenAcc: 98,
    deafenUndo: "break",
    deafenMinLen: 30,
    deafenStarsOn: false,
    deafenStars: 5,
    starRating: "stable",
    showCleared: true,
    showMulti: true,
    showPatterns: true,
    showPB: true,
    showPrediction: true,
    ingame: false,
    ingameMenus: false,
    igMap: false,
    igMsd: false,
    igBpm: false,
    igDensity: false,
    showSession: true,
    sectionColours: true,
    pbAccStyle: "line",
    discordLink: true,
    lnBar: false,
    lnBarStyle: "colour",
    discordTemplate: "",
    discordPing: "",
    danBadges: true,
    gradients: true,
    lnScroll: "auto",
    judgements: true,
    title: true,
    fillFrom: 90,
    
    bgOpacity: 0,
    scale: 100,
  };

  // ---- state ----
  const st = {
    v2: null,
    checksum: null,
    map: null, // parsed .osu
    mapError: null,
    matcher: null,
    processed: 0,
    lastBias: 0,
    live: 0,
    liveAt: 0,
    rate: 1,
    paused: false,
    pauses: { count: 0, ms: 0, since: 0 },
    stateNum: -1,
    mods: { mirror: false, hr: false, ez: false, v2: false, random: false, coop: false },
    playing: false,
    hasData: false,
    dirty: true,
  };

  const $ = (sel) => document.querySelector(sel);
  const app = $("#app");

  // ---- sockets ----
  function connect(path, onMessage, onOpen, onClose) {
    let ws;
    let retry = 1000;
    const open = () => {
      try {
        ws = new WebSocket(`ws://${HOST}${path}`);
      } catch {
        return setTimeout(open, retry);
      }
      ws.onopen = () => {
        retry = 1000;
        onOpen && onOpen(ws);
      };
      ws.onmessage = (ev) => {
        let data;
        try {
          data = JSON.parse(ev.data);
        } catch {
          return;
        }
        onMessage(data, ws);
      };
      ws.onclose = () => {
        onClose && onClose();
        setTimeout(open, retry);
        retry = Math.min(retry * 1.5, 5000);
      };
      ws.onerror = () => ws.close();
    };
    open();
  }

  function songNow() {
    if (!st.playing || st.paused) return st.live;
    const ahead = Math.min(600, performance.now() - st.liveAt);
    return st.live + ahead * st.rate;
  }

  function readMods(play) {
    const m = (play && play.mods) || {};
    const acr = new Set();
    if (Array.isArray(m.array)) for (const x of m.array) acr.add(typeof x === "string" ? x : x.acronym);
    const name = typeof m.name === "string" ? m.name : "";
    for (let i = 0; i + 1 < name.length; i += 2) acr.add(name.slice(i, i + 2));
    // what to show: osu!'s mod acronyms in its order (NC already implies DT, PF implies SD), plus a custom rate
    const order = ["EZ", "NF", "HD", "FI", "FL", "HT", "DC", "HR", "DT", "NC", "SD", "PF", "RD", "MR", "IN", "HO", "CO", "DS", "AU", "AT", "CN", "RX", "AP", "SO", "TP", "V2", "SV2", "SC"];
    const shown = [...acr].filter((x) => x && x !== "NM" && x !== "NoMod").filter((x) => !(x === "DT" && acr.has("NC")) && !(x === "SD" && acr.has("PF")));
    shown.sort((a, b) => (order.indexOf(a) < 0 ? 99 : order.indexOf(a)) - (order.indexOf(b) < 0 ? 99 : order.indexOf(b)));
    const r = m.rate || 1, stdRate = acr.has("DT") || acr.has("NC") ? 1.5 : acr.has("HT") || acr.has("DC") ? 0.75 : 1;
    if (Math.abs(r - stdRate) > 0.001) shown.push(`${+r.toFixed(2)}x`);
    return {
      list: shown,
      mirror: acr.has("MR"),
      hr: acr.has("HR"),
      ez: acr.has("EZ"),
      v2: acr.has("V2") || acr.has("SV2"),
      random: acr.has("RD"),
      coop: acr.has("DS"),
      // Invert and Hold Off make another chart, which Mania Tracker doesn't rate
      changesChart: acr.has("IN") || acr.has("HO"),
      rate: m.rate || (acr.has("DT") || acr.has("NC") ? 1.5 : acr.has("HT") || acr.has("DC") ? 0.75 : 1),
    };
  }

  function onV2(d) {
    st.v2 = d;
    st.connected = true;
    // osu!'s multiplayer results (14 vs, 18 team) count as the results screen; tosu leaves its
    // results data empty there, so the play's last numbers stand in for it
    const rawState = d.state ? d.state.number : -1;
    const multiResults = rawState === 14 || rawState === 18;
    const stateNum = multiResults ? 7 : rawState;
    st.multiResults = multiResults;
    // a multiplayer match: the play started from a multiplayer room (12), or ended on multi results
    if (rawState === 2 && st.rawState !== 2) st.inMulti = st.rawState === 12 || st.rawState === 13;
    if (multiResults) st.inMulti = true;
    if (rawState === 12) st.inMulti = false;
    st.rawState = rawState;
    if (rawState === 2 && d.play) st.lastPlaySrc = d.play;
    if (rawState === 2 && st.inMulti && Array.isArray(d.leaderboard) && d.leaderboard.length) st.multiBoard = d.leaderboard.map((p) => ({
      name: p.name || "", position: p.position || 0, score: p.score || 0, accuracy: typeof p.accuracy === "number" ? p.accuracy : null,
      failed: !!p.isFailed, team: p.team || 0, combo: p.combo ? p.combo.max || 0 : 0,
    }));
    const isMania = (d.play && d.play.mode && d.play.mode.number === 3) || (d.beatmap && d.beatmap.mode && d.beatmap.mode.number === 3);
    const wasPlaying = st.playing;
    const prevState = st.stateNum;
    // osu!standard has its own numbers (see stdOnV2); the mania ones below stay idle for it
    const wasStdPlaying = st.S.playing;
    st.stdMode = stdNow(d, rawState);
    stdOnV2(d, stateNum, prevState);
    st.playing = stateNum === 2 && isMania;
    if (prevState === 2 && stateNum === 7 && st.hasData) {
      st.playEndedAt = Date.now();
      // someone else's replay isn't your score
      const who = d.resultsScreen && d.resultsScreen.playerName;
      const me = d.profile && d.profile.name;
      const mine = !who || !me || who.toLowerCase() === me.toLowerCase();
      // only a finished song: not failed, and the clock got to the map's last note
      const failed = st.playFailed || (d.play && d.play.failed) || (d.resultsScreen && d.resultsScreen.failed);
      const end = st.density ? st.density.to : st.map && st.map.notes.length ? Math.max(...st.map.notes.map((n) => n.end || n.time)) : null;
      const completed = !failed && end != null && (st.maxLive || 0) >= end - 1000;
      st.lastCompleted = completed;
      if (mine && completed) {
        const endedAt = st.playEndedAt;
        setTimeout(async () => {
          await recordPlay(endedAt);
          if (window.MFShell && window.MFShell.onPlayEnd) window.MFShell.onPlayEnd();
        }, 1500);
      }
    }
    st.stateNum = stateNum;
    // pauses: osu! says so (game.paused), or the song clock stops moving mid-play
    {
      const liveNow = d.beatmap && d.beatmap.time ? d.beatmap.time.live : 0, now = performance.now();
      if (liveNow !== st.pauseLive) {
        st.pauseLive = liveNow;
        st.pauseLiveAt = now;
      }
      // Only once the song is really going: osu! holds the clock still while a map loads in, and
      // that isn't a pause. So the clock must have run for 1.5s since the play started, and
      // reached the first note (less a second).
      const anyPlay = st.playing || st.S.playing, anyWas = wasPlaying || wasStdPlaying;
      if (anyPlay && st.playStartLive == null) st.playStartLive = liveNow;
      if (st.map && st.map.notes && st.map.firstTime === undefined) st.map.firstTime = st.map.notes.length ? st.map.notes.reduce((m, n) => Math.min(m, n.time), Infinity) : null;
      const firstNote = st.map ? st.map.firstTime : null;
      const running = anyPlay && anyWas && st.playStartLive != null && liveNow - st.playStartLive > 1500 && (firstNote == null || liveNow > firstNote - 1000);
      const stalled = running && (st.hasData || st.S.hasData) && now - (st.pauseLiveAt || now) > 450;
      const pausedNow = running && (!!(d.game && d.game.paused) || stalled);
      const P = st.pauses;
      if (pausedNow && !st.paused) {
        P.count++;
        P.since = Date.now() - (stalled && !(d.game && d.game.paused) ? now - st.pauseLiveAt : 0);
      } else if (!pausedNow && st.paused && P.since) {
        P.ms += Date.now() - P.since;
        P.since = 0;
      }
      st.paused = pausedNow;
    }
    if (stateNum === 7 && settings.lazerAcc && st.checksum && st.lazerExactFor !== st.checksum + "|" + (st.playEndedAt || 0)) {
      st.lazerExactFor = st.checksum + "|" + (st.playEndedAt || 0);
      exactLazer(d);
    }

    const live = d.beatmap && d.beatmap.time ? d.beatmap.time.live : 0;
    if (st.playing) {
      st.maxLive = Math.max(st.maxLive || 0, live);
      if (d.play && d.play.failed) st.playFailed = true;
    }
    if (st.playing && wasPlaying && live < st.live - 1500) newPlay(); // retried before hitting anything
    st.live = live;
    st.liveAt = performance.now();

    if (st.playing) {
      const mods = readMods(d.play);
      st.rate = mods.rate;
      const changed = JSON.stringify(mods) !== JSON.stringify(st.mods);
      st.mods = mods;
      if (!wasPlaying || changed) newPlay();
    }

    const cs = d.beatmap && d.beatmap.checksum;
    if (cs && cs !== st.checksum) {
      st.checksum = cs;
      loadMap(cs);
    }
    // the mods picked in song select, or the ones being played, for the dan
    st.danMods = readMods(d.play);
    requestDan();
    const wasResults = st.ppState === 7;
    st.ppState = stateNum;
    requestPP(stateNum === 7 && !wasResults);
    const set = d.settings || {};
    st.skinName = (set.skin && set.skin.name) || "";
    st.lazer = /lazer/i.test(d.client || "");
    st.upscroll = !!(set.mania && set.mania.scrollDirection && /up/i.test(set.mania.scrollDirection.name || ""));
    requestSkinArt();
    st.dirty = true;
  }

  // ---- the playbar: the map's density as bars, filling in as the song goes ----
  // Mania Tracker's density, as Hashi works it out: 96 stretches of the map, a hold counting 0.75
  // where it starts and 0.18 along it, smoothed, the busiest stretch as 1
  function density(notes) {
    const N = 96;
    if (!notes.length) return null;
    let from = Infinity, to = -Infinity;
    for (const n of notes) {
      from = Math.min(from, n.time);
      to = Math.max(to, n.end != null ? Math.max(n.end, n.time) : n.time);
    }
    if (!(to > from)) return null;
    const width = (to - from) / N;
    const bucket = (t) => Math.min(N - 1, Math.max(0, Math.floor((t - from) / width)));
    const counts = new Array(N).fill(0);
    for (const n of notes) {
      const a = bucket(n.time);
      counts[a] += n.end != null ? 0.75 : 1;
      if (n.end != null && n.end > n.time) for (let i = a; i <= Math.max(a, bucket(n.end)); i++) counts[i] += 0.18;
    }
    const sm = counts.map((c, i) => (i > 0 ? counts[i - 1] : c) * 0.25 + c * 0.5 + (i + 1 < N ? counts[i + 1] : c) * 0.25);
    const max = Math.max(...sm);
    if (max <= 0) return null;
    return { from, to, values: sm.map((v) => Math.pow(v / max, 0.72)) };
  }

  // the map's BPM from its red timing points: the one it spends longest at, and the lowest and highest
  function mapBpm(text, end) {
    const sec = /\[TimingPoints\]([\s\S]*?)(?:\n\s*\[|$)/.exec(String(text || ""));
    if (!sec) return null;
    const pts = [];
    for (const line of sec[1].split(/\r?\n/)) {
      const f = line.split(",");
      if (f.length < 2) continue;
      const t = +f[0], bl = +f[1];
      if (!isFinite(t) || !(bl > 0) || (f.length > 6 && f[6].trim() === "0")) continue;
      pts.push({ t, bpm: 60000 / bl });
    }
    if (!pts.length) return null;
    pts.sort((a, b) => a.t - b.t);
    const time = new Map();
    pts.forEach((p, i) => {
      const len = Math.max(0, (i + 1 < pts.length ? pts[i + 1].t : Math.max(end || 0, p.t + 1)) - p.t);
      const k = Math.round(p.bpm * 100) / 100;
      time.set(k, (time.get(k) || 0) + len);
    });
    let main = pts[0].bpm, best = -1;
    for (const [k, v] of time) if (v > best) (best = v), (main = k);
    const all = pts.map((p) => p.bpm).filter((b) => b >= 1 && b <= 10000);
    return { main, min: all.length ? Math.min(...all) : main, max: all.length ? Math.max(...all) : main };
  }

  // ---- what kind of pattern each note is in, and how the play went per pattern and per section ----
  // Sorted by rows (notes at the same moment) and the rows either side of them:
  //  - long notes are LN
  //  - a row that repeats a column from the row just before or after it is a jack, or a chordjack
  //    when either row is a chord (so the single notes between chords in chordjack count too)
  //  - any other row of 2 notes is jumpstream, of 3 or more handstream
  //  - any other single note is a stream
  const PATTERNS = [["stream", "STREAMS"], ["jumpstream", "JUMPSTREAM"], ["handstream", "HANDSTREAM"], ["jack", "JACKS"], ["chordjack", "CHORDJACKS"], ["ln", "LN"]];
  function classify(notes, rate) {
    const out = new Array(notes.length);
    const taps = [];
    notes.forEach((n, i) => (n.end != null ? (out[i] = "ln") : taps.push(i)));
    taps.sort((a, b) => notes[a].time - notes[b].time);
    // rows: taps within 8 ms of each other
    const rows = [];
    for (const i of taps) {
      const last = rows[rows.length - 1];
      if (last && notes[i].time - last.time <= 8) last.idx.push(i), last.cols.add(notes[i].col);
      else rows.push({ time: notes[i].time, idx: [i], cols: new Set([notes[i].col]) });
    }
    const near = 400 * (rate || 1); // rows further apart than this (real time) aren't one pattern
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
  const accOf = (c) => {
    const n = c[0] + c[1] + c[2] + c[3] + c[4] + c[5];
    return n ? ((300 * (c[0] + c[1]) + 200 * c[2] + 100 * c[3] + 50 * c[4]) / (300 * n)) * 100 : null;
  };
  // per pattern and per density bar, from the engine's judgement of each note (refreshed with the page)
  function playBreakdown() {
    if (!st.matcher || !st.map) return null;
    const now = performance.now();
    if (st.breakdown && now - st.breakdown.at < 400 && st.stateNum !== 7) return st.breakdown;
    if (st.breakdown && st.stateNum === 7 && st.breakdown.final) return st.breakdown;
    const notes = st.map.notes;
    if (!st.map.patterns) st.map.patterns = classify(notes, st.rate);
    const js = st.matcher.noteJudgements();
    const pat = {}, bins = st.density ? Array.from({ length: st.density.values.length }, () => [0, 0, 0, 0, 0, 0]) : null;
    const d = st.density, width = d ? (d.to - d.from) / d.values.length : 0;
    for (let i = 0; i < notes.length; i++) {
      const j = js[i];
      if (j == null) continue;
      const k = st.map.patterns[i];
      (pat[k] ||= [0, 0, 0, 0, 0, 0])[j]++;
      if (bins) bins[Math.min(bins.length - 1, Math.max(0, Math.floor((notes[i].time - d.from) / width)))][j]++;
    }
    const patterns = PATTERNS.map(([k, label]) => ({ k, label, n: pat[k] ? pat[k].reduce((a, b) => a + b, 0) : 0, acc: pat[k] ? accOf(pat[k]) : null })).filter((p) => p.n >= 10);
    // the density bars grouped into parts of about 5 seconds (6 to 32 of them), each part coloured by
    // its accuracy, so the colours read as a few clear blocks rather than flicker bar to bar
    let sections = null, sectionNotes = null, parts = null;
    if (bins) {
      const secs = (d.to - d.from) / (st.rate || 1) / 1000;
      const P = Math.max(6, Math.min(32, Math.round(secs / 5)));
      const per = bins.length / P;
      parts = Array.from({ length: P }, (_, k) => {
        const b0 = Math.round(k * per), b1 = Math.round((k + 1) * per);
        const c = [0, 0, 0, 0, 0, 0];
        for (let i = b0; i < b1; i++) for (let j = 0; j < 6; j++) c[j] += bins[i][j];
        return { b0, b1, acc: accOf(c), n: c.reduce((x, y) => x + y, 0) };
      });
      sections = new Array(bins.length).fill(null);
      sectionNotes = new Array(bins.length).fill(0);
      parts.forEach((pt, k) => {
        for (let i = pt.b0; i < pt.b1; i++) {
          sections[i] = pt.acc;
          sectionNotes[i] = pt.n;
        }
      });
    }
    st.breakdown = { at: now, final: st.stateNum === 7, patterns, sections, sectionNotes, parts };
    return st.breakdown;
  }
  // a section's colour on the density bar by its accuracy
  // a part of the map's colour by its accuracy: red below 90%, through orange and yellow, to green
  // from 99% (a traffic light: green is good)
  const SECTION_STOPS = [[90, [242, 85, 85]], [94, [255, 154, 60]], [97, [245, 213, 71]], [99, [122, 217, 126]], [100, [63, 224, 140]]];
  function sectionColour(acc) {
    if (acc == null) return null;
    const S = SECTION_STOPS;
    if (acc <= S[0][0]) return `rgb(${S[0][1].join(",")})`;
    for (let k = 1; k < S.length; k++) {
      if (acc <= S[k][0]) {
        const t = (acc - S[k - 1][0]) / (S[k][0] - S[k - 1][0]);
        return `rgb(${S[k - 1][1].map((v, i) => Math.round(v + (S[k][1][i] - v) * t)).join(",")})`;
      }
    }
    return `rgb(${S[S.length - 1][1].join(",")})`;
  }
  const SECTION_GRADIENT = `linear-gradient(90deg, ${SECTION_STOPS.map(([a, c], i) => `rgb(${c.join(",")}) ${(i / (SECTION_STOPS.length - 1)) * 100}%`).join(", ")})`;
  // the time of density bars b0..b1 (start, end) in real seconds from the first note
  function barTimes(b0, b1) {
    const d = st.density;
    if (!d) return null;
    const w = (d.to - d.from) / d.values.length, r = st.rate || 1;
    return [(b0 * w) / r / 1000, (b1 * w) / r / 1000];
  }
  const mmss = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
  // the weakest part with enough notes to mean something
  function weakestSection(b) {
    if (!b || !b.parts) return null;
    let w = null;
    b.parts.forEach((pt, k) => {
      if (pt.acc != null && pt.n >= 8 && (!w || pt.acc < w.acc)) w = { k, acc: pt.acc, n: pt.n, b0: pt.b0, b1: pt.b1, x: (pt.b0 + pt.b1) / 2 / b.sections.length };
    });
    return w && w.acc < 99.5 ? w : null;
  }
  function colourPlaybar() {
    const el = document.getElementById("playbar");
    if (!el) return;
    const on = settings.sectionColours !== false;
    const b = on && (st.playing || st.stateNum === 7) && playBreakdown();
    const results = !!(on && st.stateNum === 7 && b && b.sections);
    el.classList.toggle("results", results);
    // how each part went: a line that goes up and down with your accuracy (the default), or the
    // bars themselves coloured red to green
    const asLine = settings.pbAccStyle !== "colours";
    const rects = el.querySelectorAll("svg.done rect");
    const key = (b && b.sections ? b.sections.map((a) => (a == null ? "-" : a.toFixed(1))).join(",") : "") + (results ? "|r" : "") + (asLine ? "|l" : "");
    if (el.dataset.cols === key) return;
    el.dataset.cols = key;
    const secs = (b && b.sections) || [];
    rects.forEach((r, i) => {
      const c = !asLine && secs.length ? sectionColour(secs[i]) : null;
      if (c) r.setAttribute("fill", c);
      else r.removeAttribute("fill");
    });
    // the line: one point per part (about 5 seconds), 100% at the top. The bottom is 90%, or
    // lower when several parts went worse than that; a single very bad part just sits at the bottom
    const parts = ((b && b.parts) || []).filter((pt) => pt.acc != null);
    const accs = parts.map((pt) => pt.acc).sort((x, y) => x - y);
    const low = accs.length ? accs[Math.min(accs.length - 1, Math.floor(accs.length * 0.15))] : 100;
    const lo = Math.max(70, Math.min(90, Math.floor((low - 0.5) / 5) * 5));
    const yOf = (a) => (6 + ((100 - Math.max(lo, Math.min(100, a))) / (100 - lo)) * 88).toFixed(1);
    const line = el.querySelector(".accline");
    if (line) {
      const nb = secs.length || 1;
      const pts = asLine ? parts.map((pt) => `${((((pt.b0 + pt.b1) / 2) / nb) * 1000).toFixed(1)},${yOf(pt.acc)}`) : [];
      line.querySelector("polyline").setAttribute("points", pts.join(" "));
      line.querySelector("line.mid").setAttribute("y1", yOf((100 + lo) / 2));
      line.querySelector("line.mid").setAttribute("y2", yOf((100 + lo) / 2));
      el.classList.toggle("lined", pts.length > 1);
    }
    // on the results: what the colours mean, and the weakest part
    const keyEl = el.querySelector(".pbkey"), mark = el.querySelector(".pbmark");
    if (!keyEl || !mark) return;
    if (!results) {
      keyEl.innerHTML = "";
      mark.hidden = true;
      return;
    }
    const w = weakestSection(b);
    const t = w && barTimes(w.b0, w.b1);
    const scale = asLine
      ? `<span class="scale">line: <span>${lo}%</span> at the bottom, <span>100%</span> at the top</span>`
      : `<span class="scale"><span>90%</span><i style="background:${SECTION_GRADIENT}"></i><span>100%</span></span>`;
    keyEl.innerHTML = `<em>ACCURACY THROUGH THE MAP</em>${scale}${w ? `<span class="weak">weakest ${mmss(t[0])}–${mmss(t[1])} · <b>${w.acc.toFixed(2)}%</b></span>` : `<span class="weak">no weak parts</span>`}`;
    mark.hidden = !w;
    if (w) mark.style.left = `${w.x * 100}%`;
  }
  // hovering a part on the results: its time, accuracy and notes
  document.addEventListener("mousemove", (e) => {
    const el = document.getElementById("playbar");
    if (!el || !el.classList.contains("results")) return;
    const tip = el.querySelector(".pbtip");
    const r = el.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top - 4 || e.clientY > r.bottom + 4) return (tip.hidden = true);
    const b = st.breakdown;
    if (!b || !b.parts) return;
    const i = Math.max(0, Math.min(b.sections.length - 1, Math.floor(((e.clientX - r.left) / r.width) * b.sections.length)));
    const pt = b.parts.find((x) => i >= x.b0 && i < x.b1) || b.parts[b.parts.length - 1];
    const t = barTimes(pt.b0, pt.b1);
    tip.hidden = false;
    tip.innerHTML = pt.acc == null ? `${mmss(t[0])}–${mmss(t[1])} · no notes` : `${mmss(t[0])}–${mmss(t[1])} · <b>${pt.acc.toFixed(2)}%</b> · ${pt.n} notes`;
    tip.style.left = `${Math.max(8, Math.min(r.width - 8, e.clientX - r.left))}px`;
  });
  function patternsHTML() {
    if (settings.showPatterns === false || !(st.playing || st.stateNum === 7)) return "";
    const b = playBreakdown();
    if (!b || !b.patterns.length) return "";
    return `<div class="patterns">${b.patterns.map((p) => `<span><em>${p.label}</em> ${p.acc.toFixed(2)}</span>`).join("")}</div>`;
  }

  // ---- play history: personal bests and the session ----
  const IS_MAIN_VIEW = !new URLSearchParams(location.search).has("settingsOnly");
  async function recordPlay(endedAt) {
    if (!IS_MAIN_VIEW || !window.desk || !desk.historyAdd) return;
    try {
      if (window.MF && window.MF.whenResultsReady) await window.MF.whenResultsReady();
      if (st.playEndedAt !== endedAt || st.stateNum !== 7) return;
      const b = bannerData();
      const x = st.lastDrawn;
      if (!b || !x || !b.overall) return;
      const bm = (x.d && x.d.beatmap) || {};
      const stable = gameScore(x.d, true);
      const dd = st.dan && st.dan.data;
      const notes = st.map && st.map.notes;
      const span = notes && notes.length ? notes.reduce((a, n) => Math.max(a, n.end != null ? n.end : n.time), 0) - notes[0].time : 0;
      const bd = playBreakdown();
      // joined partway through (the app was restarted or updated mid-song): the notes before
      // it started all count as missed here, though osu! says otherwise
      const js = noteString() || "";
      const ourMisses = (js.match(/5/g) || []).length;
      const osuMisses = (b.overall.counts && b.overall.counts[5]) || 0;
      const partial = !!(notes && ourMisses - osuMisses > Math.max(20, notes.length * 0.02));
      const rec = {
        at: endedAt,
        checksum: st.checksum,
        id: +bm.id || null,
        set: +bm.set || null,
        title: b.title,
        artist: b.artist,
        version: b.version,
        keys: b.keys,
        mods: b.mods,
        rate: b.rate || 1,
        acc: b.overall.acc,
        stableAcc: stable ? stable.acc : b.overall.acc,
        lazerAcc: settings.lazerAcc ? b.overall.acc : null,
        counts: b.overall.counts,
        grade: b.grade,
        hands: b.hands.map((h) => ({ label: h.label, acc: h.acc })),
        fingers: b.fingers.map((f) => ({ label: f.label, acc: f.acc })),
        release: b.lnRelease ? { abs: b.lnRelease.all.abs, mean: b.lnRelease.all.mean } : null,
        patterns: !partial && bd && bd.patterns.length ? bd.patterns.map((p) => ({ k: p.k, acc: p.acc, n: p.n })) : null,
        partial: partial || undefined,
        dan: dd && dd.dan ? { name: danName(dd.dan), ln: !!dd.dan.ln, msd: dd.msd != null ? dd.msd : null } : null,
        isDan: isDanMap(x.d),
        cleared: !!b.cleared,
        pauses: b.pauses ? b.pauses.count : 0,
        pp: b.pp && b.pp.now != null ? b.pp.now : null,
        stars: b.pp && b.pp.stars != null ? b.pp.stars : null,
        multi: b.multi && b.multi.self ? { place: b.multi.self.place, of: b.multi.total } : null,
        lengthMs: Math.round(span / (b.rate || 1)),
      };
      const pr = predictionNow();
      st.predAtPlay = { at: endedAt, value: pr };
      if (st.sv) (rec.sv = st.sv.sv), (rec.svKind = st.sv.kind); // the map's SV, which the prediction learns from
      if (pr) rec.predicted = { acc: pr.acc, lo: pr.lo, hi: pr.hi, mapa: pr.mapa, misses: pr.misses, weak: pr.weak && pr.weak.length ? pr.weak.map((w) => ({ from: Math.round(w.from), to: Math.round(w.to), acc: w.acc, main: w.main })) : undefined };
      const r = await desk.historyAdd(rec);
      if (st.history) st.history.push(rec);
      st.predCache = null;
      st.pbResult = { at: endedAt, info: r.pb };
      if (!r.dup && !partial) saveAnalysis(endedAt, rec, x.d);
      st.session = r.session;
      st.bestFor = null;
      st.dirty = true;
    } catch (e) {
      console.warn("couldn't save the play", e);
    }
  }
  // the best so far on the selected map, at this rate
  function refreshBest() {
    if (!window.desk || !desk.historyBest || !st.checksum || st.checksum === "demo") return;
    const rate = (st.danMods && st.danMods.rate) || 1;
    const key = `${st.checksum}|${rate}|${!!settings.lazerAcc}`;
    if (st.bestFor && st.bestFor.key === key) return;
    st.bestFor = { key, data: null };
    desk.historyBest(st.checksum, rate, !!settings.lazerAcc).then((data) => {
      if (st.bestFor && st.bestFor.key === key) {
        st.bestFor.data = data;
        st.dirty = true;
      }
    });
  }
  function refreshSession() {
    if (!window.desk || !desk.historySession || st.sessionAsked) return;
    st.sessionAsked = true;
    desk.historySession().then((s) => {
      st.session = s;
      st.dirty = true;
    });
  }
  const fmtPct = (a) => (a == null ? "–" : `${a.toFixed(2)}%`);
  function pbNow() {
    if (settings.showPB === false) return null;
    if (st.stateNum === 7) return st.pbResult && st.pbResult.at === st.playEndedAt ? { result: st.pbResult.info } : null;
    refreshBest();
    return st.bestFor && st.bestFor.data ? { best: st.bestFor.data } : null;
  }
  // a dan badge image that doesn't exist is taken away (no inline handlers: the page's CSP blocks them)
  document.addEventListener("error", (e) => {
    const t = e.target;
    if (t && t.classList && t.classList.contains("danimg")) t.remove();
  }, true);

  // ---- accuracy prediction (from your saved plays, see predict.js) ----
  function loadHistory() {
    if (st.history || st.historyLoading || !window.desk || !desk.historyAll) return;
    st.historyLoading = true;
    desk.historyAll().then((h) => {
      st.history = (h || []).filter((p) => p.mode !== "osu");
      st.historyLoading = false;
      st.dirty = true;
    });
  }
  function patternCounts() {
    if (!st.map || !st.map.notes) return null;
    if (!st.map.patterns) st.map.patterns = classify(st.map.notes, st.rate);
    const c = {};
    for (const k of st.map.patterns) c[k] = (c[k] || 0) + 1;
    return c;
  }
  function predictionNow() {
    if (settings.showPrediction === false || !window.MFPredict) return null;
    // on the results screen: what was predicted before this play (it's in the history now)
    if (st.stateNum === 7 && st.predAtPlay && st.predAtPlay.at === st.playEndedAt) return st.predAtPlay.value;
    loadHistory();
    const dd = st.dan && st.dan.data;
    if (!st.history || !st.map || !dd || dd.msd == null) return null;
    const keys = st.map.keys;
    const key = `${st.checksum}|${dd.msd}|${keys}|${st.history.length}|${st.sv ? st.sv.sv : ""}`;
    if (st.predCache && st.predCache.key === key) return st.predCache.value;
    const model = MFPredict.build(st.history, keys);
    const svv = st.sv ? { sv: st.sv.sv, kind: st.sv.kind } : null;
    const value = model.ready ? MFPredict.predict(model, dd.msd, patternCounts(), svv) : null;
    if (value && MFPredict.weakSections) {
      // the parts of the map you'd likely do worst on, in play time (the map's times over the rate)
      const rate = (st.danMods && st.danMods.rate) || 1;
      const pats = st.map.patterns || [];
      value.weak = MFPredict.weakSections(model, dd.msd, st.map.notes.map((n, i) => ({ t: n.time / rate, p: pats[i] || "stream" })), { sv: svv });
    }
    st.predCache = { key, value, model };
    return value;
  }
  // what the prediction still needs, when there isn't one yet
  function predNeeds() {
    if (settings.showPrediction === false || !st.map || !st.history) return null;
    const dd = st.dan && st.dan.data;
    if (settings.showDan === false) return "turn on the dan calculator (Counter → Dan and MSD)";
    if (!dd || dd.msd == null) return null;
    const c = st.predCache;
    if (c && c.model && !c.model.ready) {
      const left = Math.max(1, c.model.need - c.model.plays);
      return `after ${left} more finished ${st.map.keys}K play${left === 1 ? "" : "s"}`;
    }
    return null;
  }
  // under the overall accuracy: the prediction, and how you're doing against it
  function predHTML() {
    const p = predictionNow();
    if (!p) {
      const need = predNeeds();
      return need ? `<div class="predline wait"><em>PREDICTED</em> <span class="was">${need}</span></div>` : "";
    }
    const live = st.playing || st.stateNum === 7;
    // before a play, the expected misses too (kept short; the hub's Home page has the rest)
    const miss = !live && !p.outside && p.misses != null ? ` · ${p.misses < 0.5 ? "<1 miss" : `~${Math.round(p.misses)} miss${Math.round(p.misses) === 1 ? "" : "es"}`}` : "";
    const svNote = p.sv && p.sv.lost >= 0.05 ? ` · SV −${p.sv.lost.toFixed(1)}%${p.sv.guess ? " (guess)" : ""}` : "";
    const range = `<span class="was" title="${p.sv ? `The map's SV (${p.sv.kind.toLowerCase()}) takes about ${p.sv.lost.toFixed(2)}% off${p.sv.guess ? ": a guess until you have 3 plays on maps with SV" : `, from your ${p.sv.plays} plays on ${p.sv.kind.toLowerCase()} maps`}` : ""}">${p.lo.toFixed(1)}–${p.hi.toFixed(1)}%${p.outside ? " · outside your usual difficulty" : ""}${miss}${svNote}</span>`;
    const x = live && st.lastDrawn && st.lastDrawn.d && gameScore(st.lastDrawn.d);
    const diff = x && x.acc != null ? x.acc - p.acc : null;
    const vs = diff != null ? ` <span class="${diff >= 0 ? "up" : "down"}">${diff >= 0 ? "+" : ""}${diff.toFixed(2)}%</span>` : "";
    return `<div class="predline"><em>PREDICTED</em> <b>${p.acc.toFixed(2)}%</b> ${range}${vs}</div>`;
  }
  // ---- the analysis file for a finished play: notes, judgements, patterns, hold times ----
  const PAT_CODE = { stream: "s", jumpstream: "j", handstream: "h", jack: "k", chordjack: "c", ln: "l" };
  async function saveAnalysis(at, rec, d) {
    if (!desk.playSave || !st.map) return;
    const map = st.map;
    if (!map.patterns) map.patterns = classify(map.notes, st.rate);
    const data = {
      v: 1,
      keys: map.keys,
      od: map.od,
      rate: rec.rate,
      notes: map.notes.map((n) => [Math.round(n.time), n.col, n.end != null ? Math.round(n.end) : 0]),
      judgements: noteString(),
      patterns: map.patterns.map((k) => PAT_CODE[k] || "s").join(""),
      fingers: rec.fingers.map((f) => f.label),
      holds: null,
      replay: false,
    };
    // saved right away, so the analysis can open at once. The app adds the hold times by itself
    // when osu! writes the replay, which can be a few minutes later
    await desk.playSave(at, data);
  }


  // each note's judgement as one character (0 MAX … 5 miss, - not judged), in map order
  function noteString() {
    if (!st.matcher) return null;
    return st.matcher.noteJudgements().map((j) => (j == null ? "-" : String(j))).join("");
  }

  function pbHTML() {
    const p = pbNow();
    if (!p) return "";
    if (p.result) {
      const r = p.result;
      if (r.first) return `<div class="pbline first">First play saved · PB set</div>`;
      if (r.isNew) return `<div class="pbline new">NEW PB <span class="v">+${r.delta.toFixed(2)}%</span> <span class="was">was ${fmtPct(r.prev)}</span></div>`;
      return `<div class="pbline">PB ${fmtPct(r.prev)} <span class="was">${r.delta != null ? (r.delta >= 0 ? "+" : "") + r.delta.toFixed(2) + "%" : ""}</span></div>`;
    }
    const note = p.best.plays ? `${p.best.plays} play${p.best.plays === 1 ? "" : "s"}${p.best.local ? " · local score" : ""}` : "local score";
    return `<div class="pbline">PB ${fmtPct(p.best.acc)} <span class="was">${note}</span></div>`;
  }
  function fmtDur(ms) {
    const m = Math.round(ms / 60000);
    return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
  }
  function sessionHTML() {
    if (settings.showSession === false || st.stateNum === 2 || st.stateNum === 7) return "";
    refreshSession();
    const s = st.session;
    if (!s || !s.plays) return "";
    return `<div class="session"><em>SESSION</em> ${s.plays} play${s.plays === 1 ? "" : "s"} · avg <b>${fmtPct(s.avg)}</b>${s.best ? ` · best <b>${fmtPct(s.best.acc)}</b>` : ""}${s.pbs ? ` · <b>${s.pbs}</b> PB${s.pbs === 1 ? "" : "s"}` : ""}${s.clears && s.clears.length ? ` · <b>${s.clears.length}</b> dan clear${s.clears.length === 1 ? "" : "s"}` : ""} · ${fmtDur(Date.now() - s.since)}</div>`;
  }

  function buildPlaybar() {
    const el = document.getElementById("playbar");
    if (!el) return;
    const d = st.density;
    if (!d) {
      el.innerHTML = "";
      el.classList.remove("on");
      return;
    }
    const n = d.values.length, W = 1000, H = 100, gap = 2.4, bw = W / n - gap;
    const bars = d.values.map((v, i) => {
      const h = Math.max(4, v * H);
      return `<rect x="${(i * W) / n + gap / 2}" y="${H - h}" width="${bw}" height="${h}" rx="${Math.min(3, bw / 2)}"/>`;
    }).join("");
    const layer = (cls) => `<svg class="${cls}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${cls === "done" ? `<defs><linearGradient id="pbg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c9cbff"/><stop offset="1" stop-color="#8f93e6"/></linearGradient></defs><g fill="url(#pbg)">` : "<g>"}${bars}</g></svg>`;
    el.innerHTML = `${layer("all")}${layer("done")}<svg class="accline" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><line class="mid" x1="0" x2="${W}" y1="50" y2="50"/><polyline/></svg><i class="head"></i><span class="left"></span><div class="pbkey"></div><i class="pbmark" hidden></i><div class="pbtip" hidden></div>`;
    delete el.dataset.cols;
    el.classList.add("on");
    st.pbLast = null;
  }

  // how far into the map the song is, carried on from tosu's last reading at the play's rate.
  // it stays where it ended on the results
  function updatePlaybar() {
    const el = document.getElementById("playbar");
    const d = st.density;
    if (!el || !d) return;
    document.body.classList.toggle("pb", settings.playbar !== false && el.classList.contains("on"));
    let p = null, left = "";
    if (st.playing) {
      const t = songNow();
      p = st.pbLast = Math.max(0, Math.min(1, (t - d.from) / (d.to - d.from)));
      const sec = Math.ceil(Math.max(0, d.to - t) / (st.rate || 1) / 1000);
      left = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
    } else if (st.stateNum === 7 && st.pbLast != null) p = st.pbLast;
    else st.pbLast = null;
    el.classList.toggle("going", p != null);
    el.style.setProperty("--p", p == null ? 1 : p);
    const lab = el.querySelector(".left");
    if (lab && lab.textContent !== left) lab.textContent = left;
  }

  // ---- the skin's long note art, for the release picture ----
  function requestSkinArt() {
    if (!window.SkinArt || !st.map || st.map.mode !== 3 || !st.skinName) return;
    const key = `${st.skinName}|${st.map.keys}|${st.lazer ? "lazer" : ""}|${settings.lazerSkinPath || ""}`;
    if (st.skinArtKey === key) return;
    st.skinArtKey = key;
    st.skinArt = null;
    window.SkinArt.get(HOST, st.skinName, st.map.keys, st.lazer).then((cols) => {
      if (st.skinArtKey !== key) return;
      st.skinArt = cols;
      st.dirty = true;
    });
  }

  const CLASSIC = { 1: "#ffffff", 2: "#4fa8ff", S: "#ffd84a" };
  function lnArt(col, r) {
    const W = 144, H = 200, lnW = 56, yEnd = 66, k = 2.2;
    const art = st.skinArt && st.skinArt[col];
    // art keeps its own shape: the column's width, and the height that goes with it
    const tall = (img, cap) => (img && !img.blank ? Math.min(cap, (lnW * img.h) / img.w) : 0);
    const hh = art && art.head ? tall(art.head, 70) : 12;
    const th = art ? tall(art.tail, 60) : 8;
    const headTop = H - hh;
    const bodyTop = th ? yEnd - th / 2 : yEnd;
    const bodyBottom = headTop + hh / 2;
    const bodyH = Math.max(0, bodyBottom - bodyTop);
    // the column as osu! draws it: notes on a dark lane, which is what skins are made to sit on
    let ln = `<rect x="-2" y="0" width="${lnW + 4}" height="${H}" rx="6" fill="#050507" fill-opacity="0.86"/>`;
    if (art) {
      const b = art.body && !art.body.blank ? art.body : null;
      if (b && art.bodyStyle === 0) {
        ln += `<image href="${b.url}" x="0" y="${bodyTop}" width="${lnW}" height="${bodyH}" preserveAspectRatio="none"/>`;
      } else if (b) {
        // NoteBodyStyle 1 and 2: the body at its own size, repeated from the end (1) or the head (2)
        const tileH = Math.max(1, (lnW * b.h) / b.w);
        const id = `lnclip${col}`;
        ln += `<clipPath id="${id}"><rect x="0" y="${bodyTop}" width="${lnW}" height="${bodyH}"/></clipPath><g clip-path="url(#${id})">`;
        const n = Math.min(40, Math.ceil(bodyH / tileH) + 1);
        for (let i = 0; i < n; i++) {
          const y = art.bodyStyle === 2 ? bodyBottom - tileH * (i + 1) : bodyTop + tileH * i;
          ln += `<image href="${b.url}" x="0" y="${y}" width="${lnW}" height="${tileH}" preserveAspectRatio="none"/>`;
        }
        ln += `</g>`;
      } else ln += `<rect x="${lnW * 0.15}" y="${bodyTop}" width="${lnW * 0.7}" height="${bodyH}" fill="rgba(255,255,255,0.3)"/>`;
      // stable draws the tail upside down in downscroll, and a missing tail as the head flipped
      if (art.tail && th) ln += `<image href="${art.tail.url}" x="0" y="${yEnd - th}" width="${lnW}" height="${th}" preserveAspectRatio="none" transform="translate(0 ${2 * yEnd - th}) scale(1 -1)"/>`;
      if (art.head) ln += `<image href="${art.head.url}" x="0" y="${headTop}" width="${lnW}" height="${hh}" preserveAspectRatio="none"/>`;
    } else {
      const c = CLASSIC[window.SkinArt ? window.SkinArt.suffix(st.drawKeys || 4, col) : "1"];
      ln += `<rect x="${lnW * 0.14}" y="${bodyTop}" width="${lnW * 0.72}" height="${bodyBottom - bodyTop}" rx="3" fill="${c}" fill-opacity="0.32"/>`;
      ln += `<rect x="2" y="${yEnd - th}" width="${lnW - 4}" height="${th}" rx="4" fill="${c}" fill-opacity="0.75"/>`;
      ln += `<rect x="2" y="${headTop}" width="${lnW - 4}" height="${hh}" rx="5" fill="${c}"/>`;
    }
    const skinUp = !!(st.skinArt && st.skinArt.upsideDown);
    const up = settings.lnScroll === "up" || (settings.lnScroll !== "down" && (st.upscroll || skinUp));
    const Y = (y) => (up ? H - y : y);
    const clamp = (y) => Math.max(4, Math.min(H - 4, y));
    const rawYou = yEnd - r.mean * k;
    const yYou = clamp(rawYou);
    const off = rawYou !== yYou; // further off than the picture shows
    const sd = r.sd || 0;
    const b1 = clamp(yEnd - (r.mean + sd) * k), b2 = clamp(yEnd - (r.mean - sd) * k);
    let lab0 = Y(yEnd), lab1 = Y(yYou);
    if (Math.abs(lab0 - lab1) < 12) {
      const dir = lab1 < lab0 ? -1 : 1;
      lab1 = lab0 + dir * 12;
    }
    const sign = r.mean > 0.05 ? "+" : r.mean < -0.05 ? "−" : "";
    // two layers: the skin's long note, drawn once onto a canvas (only changes with the skin), and
    // the release lines on top
    const g = up ? `transform="translate(0 ${H}) scale(1 -1)"` : "";
    return {
      art: `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><g ${g}>${ln}</g></svg>`,
      marks: `<svg class="lnart lnmarks" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
      <g ${g}>
        <rect x="-3" y="${Math.min(b1, b2)}" width="${lnW + 6}" height="${Math.abs(b2 - b1)}" fill="#6fded0" fill-opacity="0.16"/>
        <line x1="-3" x2="${lnW + 3}" y1="${yEnd}" y2="${yEnd}" stroke="#fff" stroke-width="2" stroke-dasharray="4 3"/>
        <line x1="-3" x2="${lnW + 3}" y1="${yYou}" y2="${yYou}" stroke="#6fded0" stroke-width="3"/>
      </g>
      <text x="${lnW + 8}" y="${lab0 + 4}" class="t0">release</text>
      <text x="${lnW + 8}" y="${lab1 + 4}" class="t1">${off ? (r.mean > 0 ? (up ? "▼ " : "▲ ") : up ? "▲ " : "▼ ") : ""}you ${sign}${Math.abs(r.mean).toFixed(1)}ms</text>
    </svg>`,
    };
  }

  // ---- pp, with rosu-pp ----
  // about once a second in a play, once on the results, and once for a map picked in song select
  function requestPP(force) {
    if (!window.desk || !window.desk.pp || settings.showPP === false) return;
    if (!st.mapText || !st.map || st.map.mode !== 3 || !st.v2) return;
    if (st.v2.beatmap && st.v2.beatmap.isConvert) return;
    const d = st.v2;
    const mods = (d.play && d.play.mods) || {};
    const g = gameScore(d);
    const inPlay = st.playing && g;
    const counts = (st.playing || st.stateNum === 7) && g ? g.counts : null;
    let passed = null;
    if (inPlay) {
      const t = songNow();
      passed = 0;
      for (const n of st.map.notes) if (n.time <= t) passed++;
    }
    const ask = {
      key: st.checksum,
      mods: mods.number || 0,
      rate: mods.rate || 1,
      lazer: /lazer/i.test(d.client || ""),
      counts,
      passed,
    };
    const sig = JSON.stringify(ask);
    const now = performance.now();
    if (!force && sig === st.ppSig) return;
    if (!force && st.ppBusy) return;
    if (!force && inPlay && now - (st.ppAt || 0) < 1000) return;
    st.ppSig = sig;
    st.ppAt = now;
    st.ppBusy = true;
    const cs = st.checksum;
    window.desk.pp({ ...ask, text: st.mapText }).then((r) => {
      st.ppBusy = false;
      if (cs !== st.checksum || !r || r.error) return;
      st.pp = { ...r, counted: !!counts, rate: ask.rate };
      st.dirty = true;
    });
  }

  // how many times the play was paused and for how long altogether
  function pauseInfo() {
    const P = st.pauses;
    if (!P) return null;
    if (!P.count) return { count: 0, ms: 0, text: "none" };
    const ms = P.ms + (P.since ? Date.now() - P.since : 0);
    return { count: P.count, ms, text: `${P.count} pause${P.count === 1 ? "" : "s"} · ${fmtPause(ms)}` };
  }
  function fmtPause(ms) {
    const s = Math.round(ms / 1000);
    return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  }
  function pausesHTML() {
    if (settings.showPauses === false) return "";
    if (st.stateNum !== 2 && st.stateNum !== 7) return "";
    const p = pauseInfo();
    const live = st.paused;
    if (!p || !p.count) return "";
    return `<div class="pauses${live ? " live" : ""}">${live ? "PAUSED · " : ""}<span class="v">${p.count}</span> pause${p.count === 1 ? "" : "s"} · <span class="v">${fmtPause(p.ms)}</span> paused</div>`;
  }

  function ppHTML() {
    if (settings.showPP === false || !st.pp) return "";
    const p = st.pp;
    const n = (v) => Math.round(v).toLocaleString();
    const parts = [];
    if (p.counted && p.pp != null) parts.push(`<span class="ppnow">${n(p.pp)}<small>pp</small></span>`);
    const rest = [];
    if (p.counted && p.fc != null) rest.push(`FC <span class="v">${n(p.fc)}</span>`);
    if (p.ss != null) rest.push(`SS <span class="v">${n(p.ss)}</span>`);
    if (p.stars != null) rest.push(`★ <span class="v">${p.stars.toFixed(2)}</span>`);
    return `<div class="pp">${parts.join("")}<span class="pprest">${rest.join(" · ")}</span></div>`;
  }

  // ---- dan (Mania Tracker's calculator, as Hashi uses it) ----
  function requestDan() {
    if (!window.desk || !window.desk.dan || !settings.showDan) return;
    if (!st.mapText || !st.map || st.map.mode !== 3 || (st.v2 && st.v2.beatmap && st.v2.beatmap.isConvert)) return;
    const m = st.danMods || {};
    if (m.changesChart) {
      st.dan = { key: "none", none: true };
      return;
    }
    const rate = Math.round((m.rate || 1) * 100) / 100;
    const od = m.hr ? "HR" : m.ez ? "EZ" : null;
    const key = `${st.checksum}|${rate}|${od || ""}`;
    if (st.dan && st.dan.key === key) return;
    st.dan = { key, loading: true };
    window.desk.dan({ key, text: st.mapText, rate, od }).then((r) => {
      if (!st.dan || st.dan.key !== key || (r && r.stale)) return;
      st.dan = { key, data: r && !r.error ? r : null, error: r && r.error };
      st.dirty = true;
    });
  }

  async function loadMap(cs) {
    if (window.MFShell) window.MFShell.onMap(cs, HOST);
    st.mapText = null;
    st.bpm = null;
    st.dan = null;
    st.map = null;
    st.mapError = null;
    // the map's text: from tosu, tried a few times (just after a map change tosu can still be
    // loading it), then straight from the Songs folder
    let text = null, why = "";
    for (const wait of [0, 400, 900, 1800]) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      if (cs !== st.checksum) return;
      try {
        const res = await fetch(`http://${HOST}/files/beatmap/file?cs=${encodeURIComponent(cs)}`, { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const t = await res.text();
        if (!/\[HitObjects\]/.test(t)) throw new Error("not a map file");
        text = t;
        break;
      } catch (e) {
        why = e.message;
      }
    }
    if (!text) {
      const v2 = st.v2 || {};
      const rel = v2.directPath && v2.directPath.beatmapFile, songs = v2.folders && v2.folders.songs;
      if (rel && desk.readOsuFile) {
        try {
          const sep = songs && songs.includes("\\") ? "\\" : "/";
          const full = /^([a-z]:[\\/]|\/)/i.test(rel) || !songs ? rel : `${songs.replace(/[\\/]+$/, "")}${sep}${sep === "/" ? rel.replace(/\\/g, "/") : rel}`;
          const t = new TextDecoder().decode(await desk.readOsuFile(full));
          if (/\[HitObjects\]/.test(t)) text = t;
        } catch (e) {
          why += `; Songs folder: ${e.message}`;
        }
      }
    }
    if (cs !== st.checksum) return;
    if (!text) {
      st.mapError = "Couldn't read this map from tosu.";
      console.error(`Couldn't read map ${cs} from tosu: ${why}`);
      st.dirty = true;
      return;
    }
    try {
      st.map = E.parseOsu(text);
    } catch (e) {
      st.mapError = "Couldn't read this map's file.";
      console.error(`Couldn't parse map ${cs}: ${e.message}`);
      st.dirty = true;
      return;
    }
    st.mapText = text;
    const v2 = st.v2 || {};
    if (IS_MAIN_VIEW && window.desk && desk.currentMap && v2.directPath && v2.directPath.beatmapFile) desk.currentMap({ file: v2.directPath.beatmapFile, songs: (v2.folders && v2.folders.songs) || "", game: (v2.folders && v2.folders.game) || "", player: (v2.profile && v2.profile.name) || "", lazer: !!st.lazer });
    st.pp = null;
    st.ppSig = null;
    st.breakdown = null;
    st.pbResult = null;
    // the extras: one failing (a strange BPM section, the skin pictures) mustn't lose the map
    const safely = (what, f) => {
      try {
        f();
      } catch (e) {
        console.error(`Map ${what}: ${e.message}`);
      }
    };
    safely("density", () => (st.density = density(st.map.notes)));
    safely("BPM", () => (st.bpm = mapBpm(text, st.density ? st.density.to : 0)));
    st.sv = null;
    safely("SV", () => (st.sv = window.SVRate ? SVRate.rate(text) : null));
    safely("density bar", buildPlaybar);
    safely("skin", requestSkinArt);
    st.dan = null;
    safely("MSD", requestDan);
    if (st.playing) safely("play", newPlay);
    st.dirty = true;
  }

  function newPlay() {
    st.deafen = { broken: false, want: false };
    if (settings.autoDeafen && IS_MAIN_VIEW && window.desk && desk.deafen) desk.deafen("prep").catch(() => {});
    st.maxLive = 0;
    st.pauses = { count: 0, ms: 0, since: 0 };
    st.paused = false;
    st.playStartLive = null;
    st.lazerExact = null;
    st.lazerExactFor = null;
    st.lastCompleted = false;
    st.multiBoard = null;
    st.breakdown = null;
    st.playFailed = false;
    if (st.matcher) st.lastBias = st.matcher.bias;
    st.matcher = null;
    st.hasData = false;
    if (!st.map || st.map.mode !== 3 || st.mods.random || st.mods.coop) return;
    if (st.v2 && st.v2.beatmap && st.v2.beatmap.isConvert) return;
    st.matcher = new E.Matcher(st.map, st.mods, st.lastBias);
    st.matcherFor = st.checksum;
    st.dirty = true;
  }

  function onPrecise(d) {
    stdPrecise(d);
    const list = Array.isArray(d.hitErrors) ? d.hitErrors : [];
    if (!st.playing || !st.matcher) {
      st.processed = list.length;
      return;
    }
    if (list.length < st.processed) {
      // the list started over, so this is a new attempt
      if (st.hasData) newPlay();
      st.processed = 0;
    }
    if (list.length === st.processed) return;
    const now = songNow();
    for (let i = st.processed; i < list.length; i++) st.matcher.addHit(+list[i], now);
    st.processed = list.length;
    st.hasData = true;
    st.dirty = true;
  }

  // ---- settings come from the app ----
  function applySettings(v) {
    if (!v || typeof v !== "object") return;
    const oldSkin = settings.lazerSkinPath;
    for (const k of Object.keys(settings)) if (k in v) settings[k] = v[k];
    if (settings.lazerSkinPath !== oldSkin && window.SkinArt) {
      window.SkinArt.reset();
      requestSkinArt();
    }
    settings.fillFrom = Math.max(0, Math.min(99, +settings.fillFrom || 0));
    applyLook();
    st.dirty = true;
  }

  function applyLook() {
    document.body.classList.toggle("grad", settings.gradients !== false);
    fitApp(true);
  }

  // ---- fit to the window: lay the counter out at least as wide as its columns need, and shrink
  // everything evenly when the window is narrower or shorter than that (the Scale setting on top) ----
  const SETTINGS_ONLY = new URLSearchParams(location.search).has("settingsOnly");
  let fitZ = 0;
  function fitApp(force) {
    const el = document.getElementById("app");
    if (!el || SETTINGS_ONLY) return;
    const root = document.documentElement.style;
    const user = Math.max(40, Math.min(300, +settings.scale || 100)) / 100;
    const keys = (st.map && st.map.keys) || 4;
    const minW = 360 + keys * 120; // 4K 840px, 7K 1200px
    const iw = window.innerWidth, ih = window.innerHeight;
    if (!iw || !ih) return;
    // the card look fills the window, as big as fits (Size on top)
    const card = settings.look === "card" && el.querySelector(".kcard");
    document.body.classList.toggle("look-card", settings.look === "card");
    if (card) {
      root.setProperty("--scale", "1");
      root.setProperty("--card", "1");
      const w = 330, h = card.getBoundingClientRect().height || 1;
      const z = Math.max(0.4, Math.min(iw / w, ih / h) * Math.min(1, user));
      fitZ = z;
      root.setProperty("--card", z.toFixed(4));
      return;
    }
    const zw = Math.max(0.25, Math.min(user, iw / minW));
    const set = (z) => {
      fitZ = z;
      root.setProperty("--scale", z.toFixed(4));
    };
    if (!force && fitZ) {
      // still fits, and is either as big as it can be or already fills the height: leave it
      const h = el.getBoundingClientRect().height;
      if (h <= ih + 1 && fitZ <= zw + 1e-3 && (fitZ >= zw - 1e-3 || h > ih * 0.96)) return;
    }
    let z = zw;
    set(z);
    for (let i = 0; i < 5; i++) {
      const h = el.getBoundingClientRect().height;
      if (h <= ih + 1) break;
      z = Math.max(0.25, z * Math.max(0.5, ih / h) * 0.995);
      set(z);
      if (z <= 0.25) break;
    }
  }
  let fitRaf = 0;
  window.addEventListener("resize", () => {
    cancelAnimationFrame(fitRaf);
    fitRaf = requestAnimationFrame(() => fitApp(true));
  });

  // ---- layout: which parts of the counter show, their order and their size ----
  // settings.layout = { order: {main, top, mid}, hidden: [ids], size: {id: percent} }; empty = Default
  const LAY_LABELS = {
    hands: "Hands and middle", cols: "Fingers", left: "Left hand", mid: "Middle", right: "Right hand",
    song: "Map name", overall: "Overall accuracy", pred: "Predicted accuracy", pb: "Personal best", pp: "pp",
    patterns: "Accuracy per pattern", multi: "Multiplayer", pauses: "Pauses", dan: "Dan and MSD", session: "Session",
  };
  const LAY = {
    editing: false,
    dragging: null,
    cur() {
      const l = settings.layout;
      return l && typeof l === "object" ? l : {};
    },
    size(id) {
      const v = +((this.cur().size || {})[id] || 100);
      return Math.max(50, Math.min(200, v || 100));
    },
    hidden(id) {
      return (this.cur().hidden || []).includes(id);
    },
    // the parts of one area, in the layout's order, each marked so the editor can find it.
    // `wrap` puts each part in its own box (the middle column); otherwise the part's own top
    // element gets the mark, so flex layouts stay as they are
    area(name, parts, wrap) {
      const order = (this.cur().order || {})[name] || [];
      const pos = (id) => {
        const i = order.indexOf(id);
        return i < 0 ? 1000 + parts.findIndex((p) => p[0] === id) : i;
      };
      return parts
        .slice()
        .sort((a, b) => pos(a[0]) - pos(b[0]))
        .map(([id, html]) => {
          const hid = this.hidden(id);
          if (hid && !this.editing) return "";
          if (!html && !this.editing) return "";
          const z = this.size(id);
          const tools = this.editing
            ? `<span class="ltools" data-for="${id}"><b>${LAY_LABELS[id]}</b><button data-l="smaller" title="Smaller">−</button><i>${z}%</i><button data-l="bigger" title="Bigger">+</button><button data-l="hide">${hid ? "Show" : "Hide"}</button></span>`
            : "";
          const attrs = `data-b="${id}" data-area="${name}"${this.editing ? ` draggable="true"` : ""}${z !== 100 ? ` style="zoom:${z / 100}"` : ""}`;
          const cls = hid ? " lhid" : "";
          const body = html || `<div class="lempty">${LAY_LABELS[id]}<small>shows when there's something to show</small></div>`;
          if (wrap || !/^\s*<div class="/.test(body)) return `<div class="blk${cls}" ${attrs}>${tools}${body}</div>`;
          return body.replace(/^\s*<div class="/, `<div ${attrs} class="lpart${cls} `).replace(/>/, `>${tools}`);
        })
        .join("");
    },
    save(next, name) {
      settings.layout = next;
      const patch = { layout: next };
      if (name !== undefined) patch.layoutName = settings.layoutName = name;
      else if (settings.layoutName && !/ \(changed\)$/.test(settings.layoutName)) {
        const saved = (settings.layouts || {})[settings.layoutName];
        if (settings.layoutName === "Default" || JSON.stringify(saved) !== JSON.stringify(next)) patch.layoutName = settings.layoutName = `${settings.layoutName} (changed)`;
      }
      if (window.desk && desk.setSettings) desk.setSettings(patch);
      st.dirty = true;
      lastHTML = "";
      this.panel();
    },
    copy() {
      return JSON.parse(JSON.stringify(this.cur()));
    },
    // ---- the editor ----
    open() {
      if (this.editing) return;
      this.editing = true;
      document.body.classList.add("ledit");
      const p = $("#ledit");
      if (p) p.hidden = false;
      this.panel();
      lastHTML = "";
      st.dirty = true;
      draw();
      fitApp(true);
    },
    close() {
      if (!this.editing) return;
      this.editing = false;
      this.dragging = null;
      document.body.classList.remove("ledit");
      const p = $("#ledit");
      if (p) p.hidden = true;
      lastHTML = "";
      st.dirty = true;
      draw();
      fitApp(true);
      if (window.desk && desk.windowCmd) desk.windowCmd("layoutDone");
    },
    panel() {
      const sel = $("#lePick");
      if (!sel) return;
      const names = Object.keys(settings.layouts || {}).sort();
      const now = settings.layoutName || "Default";
      const base = now.replace(/ \(changed\)$/, "");
      sel.innerHTML = [`<option value="Default">Default</option>`, ...names.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`)].join("");
      sel.value = names.includes(base) ? base : "Default";
      $("#leState").textContent = / \(changed\)$/.test(now) ? "changed, not saved" : "";
      $("#leDelete").disabled = !names.includes(base);
      const nm = $("#leName");
      if (nm && document.activeElement !== nm) nm.value = base === "Default" ? "" : base;
    },
    act(id, what) {
      const l = this.copy();
      if (what === "hide") {
        const h = new Set(l.hidden || []);
        h.has(id) ? h.delete(id) : h.add(id);
        l.hidden = [...h];
      } else {
        const z = this.size(id) + (what === "bigger" ? 10 : -10);
        l.size = { ...(l.size || {}), [id]: Math.max(50, Math.min(200, z)) };
        if (l.size[id] === 100) delete l.size[id];
      }
      this.save(l);
    },
    move(dragId, targetId, after) {
      const el = app.querySelector(`[data-b="${dragId}"]`);
      const tg = app.querySelector(`[data-b="${targetId}"]`);
      if (!el || !tg || el.dataset.area !== tg.dataset.area || dragId === targetId) return;
      const area = el.dataset.area;
      const ids = [...app.querySelectorAll(`[data-area="${area}"]`)].map((x) => x.dataset.b).filter((x) => x !== dragId);
      ids.splice(ids.indexOf(targetId) + (after ? 1 : 0), 0, dragId);
      const l = this.copy();
      l.order = { ...(l.order || {}), [area]: ids };
      this.save(l);
    },
  };
  // ---- layout codes: "KMT1." + deflated JSON in base64url; imports are checked strictly ----
  const LAY_AREAS = { main: ["hands", "cols"], top: ["left", "mid", "right"], mid: ["song", "overall", "pred", "pb", "pp", "patterns", "multi", "pauses", "dan", "session"] };
  const layoutBad = (msg) => Object.assign(new Error(msg), { kmt: true });
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isObj = (x) => !!x && typeof x === "object" && !Array.isArray(x) && Object.getPrototypeOf(x) === Object.prototype;
  // { name, layout } from an imported object; throws a readable message when anything is off
  function layoutCheck(obj) {
    const bad = () => layoutBad("That layout has things in it this version doesn't know.");
    if (!isObj(obj)) throw layoutBad("That isn't a layout.");
    for (const k of Object.keys(obj)) if (!["kmtLayout", "name", "layout"].includes(k)) throw bad();
    if (obj.kmtLayout !== 1) throw layoutBad("That isn't a layout from Kits Rhythm Game Tools.");
    if (obj.name != null && typeof obj.name !== "string") throw bad();
    const l = obj.layout;
    if (!isObj(l)) throw bad();
    const out = {};
    for (const k of Object.keys(l)) {
      const v = l[k];
      if (k === "order") {
        if (!isObj(v)) throw bad();
        out.order = {};
        for (const a of Object.keys(v)) {
          const ok = own(LAY_AREAS, a) && LAY_AREAS[a], ids = v[a];
          if (!ok || !Array.isArray(ids) || ids.length > ok.length) throw bad();
          if (ids.some((id) => typeof id !== "string" || !ok.includes(id)) || new Set(ids).size !== ids.length) throw bad();
          out.order[a] = ids.slice();
        }
      } else if (k === "hidden") {
        if (!Array.isArray(v) || v.length > Object.keys(LAY_LABELS).length) throw bad();
        if (v.some((id) => typeof id !== "string" || !own(LAY_LABELS, id)) || new Set(v).size !== v.length) throw bad();
        out.hidden = v.slice();
      } else if (k === "size") {
        if (!isObj(v)) throw bad();
        out.size = {};
        for (const id of Object.keys(v)) {
          const z = v[id];
          if (!own(LAY_LABELS, id) || typeof z !== "number" || !Number.isFinite(z) || z < 50 || z > 200) throw layoutBad("Sizes in a layout go from 50% to 200%.");
          if (Math.round(z) !== 100) out.size[id] = Math.round(z);
        }
      } else throw bad(); // anything else, on/off switches included, isn't part of a layout yet
    }
    const name = String(obj.name || "")
      .replace(/[\u0000-\u001f\u007f<>]/g, "")
      .replace(/ \(changed\)$/, "")
      .trim()
      .slice(0, 40);
    return { name: name && name !== "__proto__" ? name : "Imported layout", layout: out };
  }
  const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  async function pipeBytes(bytes, stream) {
    const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
    return new Uint8Array(await out.arrayBuffer());
  }
  async function layoutEncode(name, layout) {
    const json = JSON.stringify({ kmtLayout: 1, name, layout });
    return "KMT1." + b64u(await pipeBytes(new TextEncoder().encode(json), new CompressionStream("deflate-raw")));
  }
  async function layoutDecode(text) {
    const t = String(text || "").replace(/\s+/g, "");
    if (!t) throw layoutBad("Paste a layout code first.");
    if (t.length > 8000) throw layoutBad("That code is too long to be a layout.");
    if (t[0] === "{") return JSON.parse(t); // the inside of a layout file works too
    const m = /^KMT1\.([A-Za-z0-9_-]+)$/.exec(t);
    if (!m) throw layoutBad("That doesn't look like a layout code. They start with KMT1.");
    const bin = atob(m[1].replace(/-/g, "+").replace(/_/g, "/") + "===".slice((m[1].length + 3) % 4));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const raw = await pipeBytes(bytes, new DecompressionStream("deflate-raw"));
    if (raw.length > 65536) throw layoutBad("That code is too long to be a layout.");
    return JSON.parse(new TextDecoder().decode(raw));
  }
  function layoutEditorSetup() {
    const p = $("#ledit");
    if (!p) return;
    app.addEventListener("click", (e) => {
      if (!LAY.editing) return;
      const b = e.target.closest("[data-l]");
      if (!b) return;
      e.preventDefault();
      e.stopPropagation();
      LAY.act(b.closest(".ltools").dataset.for, b.dataset.l);
    });
    let over = null;
    const mark = (el, side) => {
      if (over && over !== el) over.removeAttribute("data-drop");
      over = el;
      if (el) el.setAttribute("data-drop", side);
    };
    const sideOf = (el, e) => {
      const r = el.getBoundingClientRect();
      return el.dataset.area === "top" ? (e.clientX > r.left + r.width / 2 ? "after" : "before") : e.clientY > r.top + r.height / 2 ? "after" : "before";
    };
    app.addEventListener("dragstart", (e) => {
      if (!LAY.editing) return;
      const el = e.target.closest && e.target.closest("[data-b]");
      if (!el) return;
      e.stopPropagation();
      LAY.dragging = el.dataset.b;
      el.classList.add("ldrag");
      e.dataTransfer.effectAllowed = "move";
      try { e.dataTransfer.setData("text/plain", el.dataset.b); } catch {}
    });
    app.addEventListener("dragover", (e) => {
      if (!LAY.dragging) return;
      const from = app.querySelector(`[data-b="${LAY.dragging}"]`);
      let el = e.target.closest && e.target.closest("[data-b]");
      // inside a part of another area (a block in the middle while moving a hand): use the part around it
      while (el && from && el.dataset.area !== from.dataset.area) el = el.parentElement && el.parentElement.closest("[data-b]");
      if (!el || el === from) return mark(null);
      e.preventDefault();
      mark(el, sideOf(el, e));
    });
    const end = () => {
      const d = LAY.dragging;
      const t = over && over.dataset.b, side = over && over.getAttribute("data-drop");
      mark(null);
      LAY.dragging = null;
      app.querySelectorAll(".ldrag").forEach((x) => x.classList.remove("ldrag"));
      if (d && t) LAY.move(d, t, side === "after");
      else { lastHTML = ""; st.dirty = true; }
    };
    app.addEventListener("drop", (e) => {
      if (!LAY.dragging) return;
      e.preventDefault();
      end();
    });
    app.addEventListener("dragend", () => LAY.dragging && end());
    $("#leDone").addEventListener("click", () => LAY.close());
    $("#leReset").addEventListener("click", () => LAY.save({}, "Default"));
    $("#lePick").addEventListener("change", (e) => {
      const n = e.target.value;
      const l = n === "Default" ? {} : JSON.parse(JSON.stringify((settings.layouts || {})[n] || {}));
      LAY.save(l, n);
    });
    const saveAs = () => {
      const n = ($("#leName").value || "").trim().slice(0, 40);
      if (!n || n === "Default") return toastMsg(n === "Default" ? "Default can't be changed. Pick another name." : "Type a name for this layout first.");
      const layouts = { ...(settings.layouts || {}), [n]: LAY.copy() };
      settings.layouts = layouts;
      if (window.desk && desk.setSettings) desk.setSettings({ layouts });
      LAY.save(LAY.copy(), n);
      toastMsg(`Saved the layout "${n}"`);
    };
    $("#leSave").addEventListener("click", saveAs);
    $("#leName").addEventListener("keydown", (e) => e.key === "Enter" && saveAs());
    $("#leDelete").addEventListener("click", () => {
      const n = $("#lePick").value;
      if (n === "Default") return;
      const layouts = { ...(settings.layouts || {}) };
      delete layouts[n];
      settings.layouts = layouts;
      if (window.desk && desk.setSettings) desk.setSettings({ layouts });
      LAY.save({}, "Default");
      toastMsg(`Deleted the layout "${n}"`);
    });
    // ---- share layouts: a short code or a .json file ----
    const share = $("#leShare"), code = $("#leCode");
    const shareMode = (mode) => {
      share.hidden = !mode;
      share.dataset.mode = mode || "";
      code.readOnly = mode === "export";
      $("#leCopy").hidden = $("#leSaveFile").hidden = mode !== "export";
      $("#leAdd").hidden = $("#leOpenFile").hidden = mode !== "import";
      code.placeholder = mode === "import" ? "Paste a layout code here" : "";
    };
    const shareName = () => {
      const n = (settings.layoutName || "Default").replace(/ \(changed\)$/, "");
      return n === "Default" && Object.keys(LAY.copy()).length ? "My layout" : n;
    };
    const addLayout = (obj) => {
      const { name, layout } = layoutCheck(obj);
      const layouts = settings.layouts || {};
      const base = name.replace(/ \(\d+\)$/, "").slice(0, 34) || "Imported layout";
      let n = name, k = 2;
      while (n === "Default" || own(layouts, n)) n = `${base} (${k++})`;
      settings.layouts = { ...layouts, [n]: layout };
      if (window.desk && desk.setSettings) desk.setSettings({ layouts: settings.layouts });
      LAY.save(JSON.parse(JSON.stringify(layout)), n);
      shareMode(null);
      toastMsg(`Added the layout "${n}"`);
    };
    $("#leExport").addEventListener("click", async () => {
      shareMode("export");
      code.value = "…";
      try {
        code.value = await layoutEncode(shareName(), LAY.copy());
        code.select();
      } catch {
        code.value = "";
        toastMsg("Couldn't make a code for this layout.");
      }
    });
    $("#leImport").addEventListener("click", () => {
      shareMode("import");
      code.value = "";
      code.focus();
    });
    $("#leShareX").addEventListener("click", () => shareMode(null));
    $("#leCopy").addEventListener("click", async () => {
      if (!code.value || !window.desk || !desk.copyText) return;
      await desk.copyText(code.value);
      toastMsg("Copied the layout code");
    });
    $("#leSaveFile").addEventListener("click", async () => {
      if (!window.desk || !desk.layoutSaveFile) return;
      const name = shareName();
      const text = JSON.stringify({ kmtLayout: 1, name, layout: LAY.copy() }, null, 2);
      try {
        const f = await desk.layoutSaveFile(name, text);
        if (f) toastMsg("Saved the layout file");
      } catch {
        toastMsg("Couldn't save the file.");
      }
    });
    const importCode = async () => {
      try {
        addLayout(await layoutDecode(code.value));
      } catch (err) {
        toastMsg(err && err.kmt ? err.message : "That code doesn't look like a layout code.");
      }
    };
    $("#leAdd").addEventListener("click", importCode);
    code.addEventListener("keydown", (e) => e.key === "Enter" && share.dataset.mode === "import" && importCode());
    $("#leOpenFile").addEventListener("click", async () => {
      if (!window.desk || !desk.layoutOpenFile) return;
      try {
        const r = await desk.layoutOpenFile();
        if (!r) return;
        if (r.error) return toastMsg(r.error);
        let obj;
        try {
          obj = JSON.parse(r.text);
        } catch {
          return toastMsg("That file isn't a layout file.");
        }
        addLayout(obj);
      } catch (err) {
        toastMsg(err && err.kmt ? err.message : "That file isn't a layout file.");
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && share && !share.hidden && document.activeElement === code) return shareMode(null);
      if (e.key === "Escape" && LAY.editing && document.activeElement !== $("#leName")) LAY.close();
    });
    if (window.desk && desk.on) desk.on("editLayout", () => LAY.open());
  }
  function toastMsg(text) {
    const t = $("#toast");
    if (!t) return;
    t.textContent = text;
    t.classList.add("on");
    clearTimeout(toastMsg.t);
    toastMsg.t = setTimeout(() => t.classList.remove("on"), 2600);
  }

  // ---- fingers ----
  const NAMES = ["Pinky", "Ring", "Middle", "Index", "Thumb"];
  function handNames(n) {
    return n <= 4 ? NAMES.slice(4 - n, 4) : NAMES.slice(0, 5);
  }

  // groups of columns: [{ hand: 'L'|'R'|'T', label, cols: [c] }] in column order
  function layout(keys) {
    const half = Math.floor(keys / 2);
    const rows = [];
    const left = handNames(half);
    const right = handNames(half).reverse();
    for (let c = 0; c < keys; c++) {
      if (c < half) rows.push({ col: c, hand: "L", finger: left[c] });
      else if (keys % 2 && c === half) rows.push({ col: c, hand: settings.middle === "left" ? "L" : settings.middle === "right" ? "R" : "T", finger: "Thumb" });
      else rows.push({ col: c, hand: "R", finger: right[c - (keys - half)] });
    }
    return rows;
  }

  // ---- render ----
  const SHORT = { Pinky: "pk", Ring: "rg", Middle: "md", Index: "ix", Thumb: "th" };

  function ratioText(s) {
    if (s.ratio == null) return "";
    return (s.ratio === Infinity ? "∞" : s.ratio >= 100 ? s.ratio.toFixed(0) : s.ratio.toFixed(1)) + ":1";
  }

  function gridHTML(s, names) {
    if (!settings.judgements) return "";
    const cells = s.counts.map((c, i) => {
      const v =
        settings.breakdown === "count" ? c : s.total ? ((c / s.total) * 100).toFixed(c && c / s.total < 0.1 ? 1 : 0) + "%" : "–";
      return `<span class="j${i}${c ? "" : " zero"}"><em>${names[i]}</em>${v}</span>`;
    });
    const r = ratioText(s);
    return `<div class="grid">${cells.join("")}</div>${r ? `<div class="ratio">${r}</div>` : ""}`;
  }

  function splitHTML(s, names, withRatio) {
    if (!settings.judgements) return "";
    const parts = s.counts.map((c, i) => {
      const v =
        settings.breakdown === "count" ? c : s.total ? ((c / s.total) * 100).toFixed(c && c / s.total < 0.1 ? 1 : 0) + "%" : "–";
      return `<span class="j${i}${c ? "" : " zero"}"><em>${names[i]}</em>${v}</span>`;
    });
    if (withRatio && s.ratio != null) {
      const r = s.ratio === Infinity ? "∞" : s.ratio >= 100 ? s.ratio.toFixed(0) : s.ratio.toFixed(1);
      parts.push(`<span class="ratio">${r}:1</span>`);
    }
    return `<div class="split">${parts.join("")}</div>`;
  }

  function offHTML(s) {
    if (!settings.offsets || s.mean == null) return "";
    const m = s.mean;
    return `<span class="off">${m > 0 ? "+" : m < 0 ? "−" : ""}${Math.abs(m).toFixed(1)}ms${s.ur != null ? ` · UR ${s.ur.toFixed(0)}` : ""}</span>`;
  }

  // normal notes only: how many of each judgement came early and late
  function earlyLateHTML(s, names, hand) {
    if (!settings.earlyLate || !s.el) return "";
    const e = s.el.reduce((a, x) => a + x[0], 0), l = s.el.reduce((a, x) => a + x[1], 0);
    if (!e && !l) return "";
    const pct = (x) => Math.round((x / (e + l)) * 100);
    const head = `<div class="el-head"><span class="e">EARLY ${e} <span class="pc">${pct(e)}%</span></span><span class="l">LATE ${l} <span class="pc">${pct(l)}%</span></span></div>`;
    if (hand) return `<div class="el hand-el">${head}</div>`;
    const cells = s.el
      .map((x, j) => (x[0] || x[1] ? `<span class="j${j}"><em>${names[j]}</em><span class="n e">${x[0]}</span><span class="sl">/</span><span class="n l">${x[1]}</span></span>` : ""))
      .join("");
    return `<div class="el">${head}<div class="el-grid">${cells}</div></div>`;
  }

  function colHTML(r, s, names) {
    const fill = s.acc == null ? 0 : Math.max(0, Math.min(1, (s.acc - settings.fillFrom) / (100 - settings.fillFrom)));
    const dot = s.acc != null && fill <= 0.02 && s.acc >= settings.fillFrom ? 1 : 0;
    const val = s.acc == null ? "–" : s.acc >= 99.95 ? "100" : s.acc.toFixed(1);
    const name = settings.names === "columns" ? `c${r.col + 1}` : SHORT[r.finger] || "";
    return `<div class="col${s.acc == null ? " none" : ""}">
      <b>${val}</b><i style="--fill:${fill};--dot:${dot}"></i><small>${name}</small>${offHTML(s)}${gridHTML(s, names)}${earlyLateHTML(s, names)}${releaseCol(s, st.relInfo)}
    </div>`;
  }

  function handHTML(side, label, s, names) {
    const val = s && s.acc != null ? `${fmtAcc(s.acc)}%` : "–";
    return `<div class="hand ${side}"><span class="label">${label}</span><b>${val}</b>${s ? splitHTML(s, names, true) : ""}${s ? earlyLateHTML(s, names, true) : ""}${releaseHand(s, st.relInfo)}</div>`;
  }

  const SKILL_TAGS = { bracket: "Bracket", chordstream: "Chordstream", delay: "Delay", chordjack: "Chordjack", speedjack: "Speedjack" };
  const SKILLS = {
    jack: ["Jack", "#ec6a9c"], tech: ["Tech", "#83cf6b"], speed: ["Speed", "#5ab2f2"], stamina: ["Stamina", "#ad6b5d"], stream: ["Stream", "#8f6bd8"],
    lngeneral: ["General", "#f07474"], lntech: ["Tech", "#83cf6b"], lninverse: ["Inverse", "#c59a5c"], lnrelease: ["Release", "#46c7b8"],
    lnhybrid: ["All-round", "#f07474"], lntechnical: ["Technical", "#83cf6b"], lnwalls: ["Walls", "#c59a5c"], lnspeed: ["Speed", "#5ab2f2"],
  };
  const SEVEN_K_LN = ["lngeneral", "lntech", "lninverse", "lnrelease"];

  // named as Hashi names them
  function danName(d) {
    const name = /^\d/.test(d.label) ? `${d.label} dan` : d.label;
    return d.ln ? `LN ${name}` : name;
  }
  // the map's playstyle, as one label: the dan calculator's skill (MinaCalc), or, when there isn't
  // one (no dan for this key count, dans off, still loading), the pattern the map has most of
  const MANIA_PAT_STYLE = { stream: "Stream", jumpstream: "Jumpstream", handstream: "Handstream", jack: "Jacks", chordjack: "Chordjack", ln: "LN" };
  function skillInfo(tiles) {
    const known = (tiles || []).filter((t) => SKILLS[t.id]);
    if (!known.length) return null;
    const ln = known.every((t) => t.id.startsWith("ln"));
    if (SEVEN_K_LN.every((id) => known.some((t) => t.id === id))) return { name: "LN All-round", color: SKILLS.lnhybrid[1] };
    const name = known.map((t) => (SKILL_TAGS[t.tags && t.tags[0]] ? `${SKILLS[t.id][0]} (${SKILL_TAGS[t.tags[0]]})` : SKILLS[t.id][0])).join("/");
    return { name: `${ln ? "LN " : ""}${name}`, color: SKILLS[known[0].id][1] };
  }
  function maniaStyle() {
    const dd = st.dan && st.dan.data;
    const sk = dd && skillInfo(dd.tiles);
    if (sk) return sk;
    const c = patternCounts();
    if (!c) return null;
    const total = Object.values(c).reduce((a, b) => a + b, 0);
    if (!total) return null;
    const top = Object.keys(c).sort((a, b) => c[b] - c[a])[0];
    if (c[top] / total < 0.4) return { name: "Hybrid", color: "#9aa3b5" };
    const col = { stream: SKILLS.stream[1], jumpstream: SKILLS.stamina[1], handstream: SKILLS.speed[1], jack: SKILLS.jack[1], chordjack: SKILLS.jack[1], ln: SKILLS.lngeneral[1] };
    return { name: MANIA_PAT_STYLE[top] || "Hybrid", color: col[top] || "#9aa3b5" };
  }
  const styleChip = (x) => (x ? `<span class="skill" style="color:${x.color}">${esc(x.name)}</span>` : "");
  function skillHTML(tiles) {
    const known = (tiles || []).filter((t) => SKILLS[t.id]);
    if (!known.length) return "";
    const ln = known.every((t) => t.id.startsWith("ln"));
    if (SEVEN_K_LN.every((id) => known.some((t) => t.id === id))) return `<span class="skill" style="color:${SKILLS.lnhybrid[1]}">LN All-round</span>`;
    const name = known
      .map((t) => {
        const tag = SKILL_TAGS[t.tags && t.tags[0]];
        return tag ? `${SKILLS[t.id][0]} (${tag})` : SKILLS[t.id][0];
      })
      .join("/");
    return `<span class="skill" style="color:${SKILLS[known[0].id][1]}">${ln ? "LN " : ""}${esc(name)}</span>`;
  }

  // Mania Tracker's badge art for a dan, tier drawn in ("7+" -> 7-mid-high.svg), as its dan-images.ts picks it
  const DAN_EXT = { alpha: "webp", beta: "webp", gamma: "webp", delta: "webp", epsilon: "webp", zeta: "webp", eta: "webp", theta: "webp", iota: "webp", kappa: "webp" };
  const DAN_7K = new Set(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "gamma", "azimuth", "zenith", "stellium"]);
  const DAN_6K = new Set(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "terra", "celestial", "mystery", "nihility", "finish"]);
  const DAN_TIER = { "--": "low", "-": "mid-low", "+": "mid-high", "++": "high" };
  function danImage(d, keys) {
    const tierMark = (d.label.match(/[+-]+$/) || [""])[0];
    const bare = d.label.replace(/[+-]+$/, "").trim().toLowerCase();
    const k = Math.round(keys);
    let src = null;
    if (k === 7) src = DAN_7K.has(bare) ? `images/dans/7k/${d.ln ? "ln-" : ""}${bare}.svg` : null;
    else if (k === 6) src = DAN_6K.has(bare) ? `images/dans/6k/${d.ln ? "ln-" : ""}${bare}.svg` : null;
    else if (k === 4) {
      if (d.ln && /^(1[0-7]|[1-9])$/.test(bare)) src = `images/dans/ln/${bare}.svg`;
      else if (!d.ln) src = /^([1-9]|10)$/.test(bare) ? `images/dans/reform/${bare}.svg` : DAN_EXT[bare] ? `images/dans/reform/${bare}.webp` : null;
    }
    if (src && DAN_TIER[tierMark]) src = src.replace(/\.(svg|webp)$/, `-${DAN_TIER[tierMark]}.$1`);
    return src;
  }

  function danHTML(keys) {
    const h = danRowHTML(keys);
    if (/class="skill"/.test(h) || (st.dan && st.dan.loading)) return h;
    const x = maniaStyle();
    return x ? `${h}<div class="danmeta">${styleChip(x)}</div>` : h;
  }
  function danRowHTML(keys) {
    if (!settings.showDan || !st.dan) return "";
    if (st.dan.none) return `<div class="danmeta">No dan with Invert or Hold Off</div>`;
    if (st.dan.loading) return `<div class="danrow"><span class="dan wait">…</span></div>`;
    const d = st.dan.data;
    if (!d || !d.dan) return d && d.supported === false ? `<div class="danmeta">No dan for ${keys}K</div>` : "";
    const badge = (x, cls) => {
      const src = settings.danBadges !== false ? danImage(x, d.keys || keys) : null;
      return src ? `<img class="danimg ${cls}" src="${src}" alt="">` : "";
    };
    const other = d.other ? `<span class="dan other${d.other.ln ? " ln" : ""}">${badge(d.other, "small")}${esc(danName(d.other))}</span>` : "";
    const k = Math.round(d.keys || keys);
    const msdName = `${d.msdLn ? "LN " : ""}${k >= 6 && k <= 8 ? "Prism" : "MSD"}`;
    const meta = [skillHTML(d.tiles), d.msd != null ? `<span>${msdName} <span class="v">${d.msd.toFixed(2)}</span></span>` : "", d.rate !== 1 ? `<span>${d.rate}x</span>` : "", svHTML()].filter(Boolean);
    return `<div class="danrow"><span class="dan${d.dan.ln ? " ln" : ""}">${badge(d.dan, "big")}${esc(danName(d.dan))}</span>${other}${d.hybrid ? `<small class="hy">Hybrid</small>` : ""}</div>
      <div class="danmeta">${meta.join(`<i>·</i>`)}</div>`;
  }

  // LN releases: how far off they are on average, and which way
  function sideText(m) {
    if (Math.abs(m) < 0.05) return "on time";
    return `${Math.abs(m).toFixed(1)}ms ${m < 0 ? "early" : "late"}`;
  }
  function releaseHand(s, info) {
    if (!settings.showReleases || !info || !info.holds) return "";
    if (!info.reported) return "";
    const r = s && s.release;
    if (!r) return `<div class="rel"><em>LN RELEASE</em> –</div>`;
    return `<div class="rel"><em>LN RELEASE</em> <span class="v">${r.abs.toFixed(1)}ms</span> off on avg · <span class="v">${sideText(r.mean)}</span> <span class="n">(${r.n})</span></div>`;
  }
  function releaseCol(s, info) {
    if (!settings.showReleases || !info || !info.holds || !info.reported) return "";
    const r = s.release;
    if (!r) return `<div class="rel"><em>REL</em> –</div>`;
    return `<div class="rel"><em>REL</em> <span class="v">${r.abs.toFixed(1)}ms</span> off · <span class="v">${sideText(r.mean)}</span></div>${
      settings.releaseArt ? lnSlot(s.col, lnArt(s.col, r)) : ""
    }`;
  }

  // where the finished play's numbers are: tosu's results data, or on multi results the last of the play
  function resultSrc(d) {
    if (!d) return null;
    if (st.stateNum !== 7) return d.play;
    if (st.multiResults) return st.lastPlaySrc || d.play;
    return d.resultsScreen || d.play;
  }

  // the play's accuracy as osu! itself has it (tosu reads it from the game), so it always matches
  function gameScore(d, stableOnly) {
    if (!d) return null;
    // Don't carry the previous result over while the player is choosing another song.
    if (st.stateNum !== 2 && st.stateNum !== 7) return null;
    const src = resultSrc(d);
    if (!src || !src.hits) return null;
    const h = src.hits;
    const counts = [h.geki || 0, h["300"] || 0, h.katu || 0, h["100"] || 0, h["50"] || 0, h["0"] || 0];
    const total = counts.reduce((a, b) => a + b, 0);
    if (!total || typeof src.accuracy !== "number") return null;
    // lazer: its own judgements of this play (long notes judged at both ends), MAX worth 305
    const lz = !stableOnly && settings.lazerAcc && st.lazerTotal && st.lazerTotal.some((v) => v) ? st.lazerTotal : null;
    if (lz) {
      const n = lz.reduce((a, b) => a + b, 0);
      const acc = ((305 * lz[0] + 300 * lz[1] + 200 * lz[2] + 100 * lz[3] + 50 * lz[4]) / (305 * n)) * 100;
      return { acc, counts: lz.slice(), ratio: lz[1] ? lz[0] / lz[1] : null, lazer: true, exact: !!(st.lazerExact && st.stateNum === 7) };
    }
    return { acc: src.accuracy, counts, ratio: counts[1] ? counts[0] / counts[1] : null, lazer: false };
  }

  function overallHTML(d, names) {
    if (settings.overall === false) return "";
    const g = gameScore(d);
    if (!g) return "";
    const cells = g.counts.map((c, i) => `<span class="j${i}${c ? "" : " zero"}"><em>${names[i]}</em>${c}</span>`).join("");
    const r = g.ratio == null ? "" : `<span class="ratio">${g.ratio >= 100 ? g.ratio.toFixed(0) : g.ratio.toFixed(1)}:1</span>`;
    return `<div class="overall"><span class="label">OVERALL${g.lazer ? (g.exact ? " · LAZER (FROM REPLAY)" : " · LAZER") : ""}</span><b>${fmtAcc(g.acc)}%</b><div class="split">${cells}${r}</div></div>`;
  }

  // the map's ranked status from tosu (osu!'s numbers: 4 ranked, 5 approved, 6 qualified, 7 loved)
  function mapStatus(d) {
    const x = d && d.beatmap && d.beatmap.status;
    if (!x) return "";
    const name = String((typeof x === "object" ? x.name : x) || "").toLowerCase();
    const num = typeof x === "object" ? x.number : typeof x === "number" ? x : null;
    if (name.includes("loved") || num === 7) return "loved";
    if (name.includes("qualified") || num === 6) return "qualified";
    if (name.includes("approved") || num === 5) return "approved";
    if (name.includes("ranked") || num === 4) return "ranked";
    return name;
  }

  // On the results screen: judge the replay osu! just saved, note by note, the way lazer does.
  // Exact, unlike the live estimate (which has to guess which column each hit was in).
  async function exactLazer(d) {
    if (!window.desk || !window.desk.latestPlayReplay || !window.MFReplayCore || !st.map) return;
    const want = gameScore(d, true);
    const key = st.lazerExactFor;
    for (const wait of [700, 2000, 4000, 8000]) {
      await new Promise((r) => setTimeout(r, wait));
      if (st.lazerExactFor !== key || st.stateNum !== 7) return;
      try {
        const bytes = await window.desk.latestPlayReplay(st.checksum, d.folders && d.folders.game);
        if (!bytes) continue;
        const r = window.MFReplayCore.parseOsr(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
        // the replay of this play: same map, same judgement counts as osu! shows
        const c = r.counts, same = want && [c.geki, c.n300, c.katu, c.n100, c.n50, c.miss].every((v, i) => v === want.counts[i]);
        if (r.beatmapHash.toLowerCase() !== String(st.checksum).toLowerCase() || !same) continue;
        const w = E.hitWindows(st.map.od, { v2: true, hr: !!(r.mods & 16), ez: !!(r.mods & 2), rate: r.rate || 1 });
        st.lazerExact = E.lazerFromReplay(st.map, r.frames, w, !!(r.mods & (1 << 30)));
        st.dirty = true;
        return;
      } catch (e) {
        console.warn("lazer replay", e);
      }
    }
  }

  // Dan course maps, by their names: "Dan ~ REFORM ~ [4th Dan]", "[Delta]", "LN Dan", 7K "Dan Course"…
  const DAN_WORD = /\bdan\b|段/i;
  const DAN_HINT = /reform|dan\s*course|ln\s*dan|dan\s*pack|dan\s*~|~\s*dan|\b\d+(st|nd|rd|th)\s*dan\b|\b(alpha|beta|gamma|delta|epsilon|emik|zeta|eta|theta|iota|kappa|azimuth|zenith|stellium)\b/i;
  function isDanMap(d) {
    const bm = (d && d.beatmap) || {};
    const text = [bm.title, bm.titleUnicode, bm.version, bm.artist].filter(Boolean).join(" | ");
    return DAN_WORD.test(text) && DAN_HINT.test(text);
  }
  // a dan clear: a dan map finished with no pauses at 96% or better (osu!'s accuracy)
  function danCleared(d) {
    if (settings.showCleared === false || st.stateNum !== 7 || !st.lastCompleted || !isDanMap(d)) return false;
    const g = gameScore(d, true);
    const p = st.pauses;
    return !!g && g.acc >= 96 && !(p && p.count);
  }

  function mapUrl(bm) {
    const id = bm && +bm.id, set = bm && +bm.set;
    if (!id || id <= 0) return "";
    return set > 0 ? `https://osu.ppy.sh/beatmapsets/${set}#mania/${id}` : `https://osu.ppy.sh/b/${id}`;
  }

  // ---- multiplayer: your place, and the others smaller ----
  const ordinal = (n) => { const v = n % 100; return n + (v >= 11 && v <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"); };
  function multiStandings(d) {
    if (settings.showMulti === false || !st.inMulti || !st.multiBoard || st.multiBoard.length < 2) return null;
    if (st.stateNum !== 2 && st.stateNum !== 7) return null;
    const me = String(playerName(d) || "").toLowerCase();
    const board = st.multiBoard.slice().sort((a, b) => (a.position || 1e9) - (b.position || 1e9) || b.score - a.score);
    board.forEach((p, i) => (p.place = p.position || i + 1));
    const self = board.find((p) => p.name.toLowerCase() === me);
    if (!self) return null;
    return { place: self.place, of: board.length, text: `${ordinal(self.place)} of ${board.length}`, others: board.filter((p) => p !== self) };
  }
  function multiHTML(d) {
    const m = multiStandings(d);
    if (!m) return "";
    const rows = m.others.slice(0, 15).map((p) => `<div class="mrow${p.failed ? " failed" : ""}"><span class="mpl">#${p.place}</span><span class="mname">${esc(p.name)}</span><span class="mscore">${p.score.toLocaleString("en-US")}</span><span class="macc">${p.accuracy != null ? p.accuracy.toFixed(2) + "%" : ""}</span></div>`).join("");
    return `<div class="multi"><div class="mplace"><b>${ordinal(m.place)}</b> of ${m.of}</div><div class="mothers">${rows}</div></div>`;
  }

  function songLine(d) {
    const bm = (d && d.beatmap) || {};
    const mods = settings.showMods !== false && st.danMods && st.danMods.list && st.danMods.list.length ? `<span class="mods">+${esc(st.danMods.list.join(" "))}</span>` : "";
    const loved = mapStatus(d) === "loved" ? `<span class="loved">♥ Loved</span>` : "";
    const cleared = danCleared(d) ? `<span class="cleared">✓ CLEARED</span>` : "";
    if (!settings.title || !bm.title) return mods || loved || cleared ? `<div class="song">${cleared}${loved}${mods}</div>` : "";
    return `<div class="song${loved ? " is-loved" : ""}">${esc(bm.title)}${bm.version ? ` [${esc(bm.version)}]` : ""}${cleared}${loved}${mods}</div>`;
  }

  let tosuState = { code: "checking" };
  function tosuMessage() {
    const c = tosuState.code;
    if (c === "no-path")
      return message("tosu isn't set up", "Kits Rhythm Game Tools reads osu! through tosu.", [
        ["download", "Download tosu"],
        ["pick", "I have tosu, find tosu.exe"],
      ]);
    if (c === "downloading") return message("Downloading tosu…", `${Math.round((tosuState.progress || 0) * 100)}%`);
    if (c === "starting") return message("Starting tosu…", "");
    if (c === "stopped" || c === "error")
      return message(c === "error" ? (tosuState.label || "tosu had a problem").replace(/^tosu: /, "tosu: ") : "tosu isn't running", "", [["start", "Start tosu"], ["pick", "Find tosu.exe"]]);
    if (c === "running") return message("Connecting to tosu…", "Open osu! if it isn't open yet.");
    return message("Looking for tosu…", "");
  }

  function message(title, text, buttons) {
    if (buttons) {
      return `<div class="msg"><div class="msg-t">${title}</div>${text ? `<div class="msg-s">${text}</div>` : ""}<div class="msg-b">${buttons
        .map(([act, label]) => `<button data-act="${act}">${label}</button>`)
        .join("")}</div></div>`;
    }
    return `<div class="msg"><div class="msg-t">${title}</div>${text ? `<div class="msg-s">${text}</div>` : ""}</div>`;
  }

  const fmtAcc = (a) => (a == null ? "–" : a >= 99.995 ? "100.00" : a.toFixed(2));

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  }

  // tosu sometimes leaves a few hits out of its timing list. Those notes can't be put on a finger, so
  // they'd show up as extra misses. osu!'s own totals say how many hits went missing and what they
  // were, so take those misses back off the fingers (the ones with the most misses first) and count
  // them as the judgements osu! has and the fingers are short of.
  function reconcileMisses(snap, d) {
    const g = gameScore(d, true);
    if (!g || !snap.length) return snap;
    const inf = [0, 0, 0, 0, 0, 0];
    snap.forEach((z) => z.counts.forEach((v, i) => (inf[i] += v)));
    let extra = inf[5] - g.counts[5];
    if (extra <= 0) return snap;
    const owed = [];
    for (let i = 0; i < 5; i++) for (let k = Math.max(0, g.counts[i] - inf[i]); k > 0; k--) owed.push(i);
    extra = Math.min(extra, owed.length);
    if (extra <= 0) return snap;
    const counts = snap.map((z) => z.counts.slice());
    for (let k = 0; k < extra; k++) {
      let c = -1;
      counts.forEach((x, j) => { if (x[5] > 0 && (c < 0 || x[5] > counts[c][5])) c = j; });
      if (c < 0) break;
      counts[c][5]--;
      counts[c][owed[k]]++;
    }
    return snap.map((z, j) => {
      if (counts[j].every((v, i) => v === z.counts[i])) return z;
      const r = E.summarize(counts[j], z._s, st.mods.v2, z.col);
      r._s = z._s ? { ...z._s, counts: counts[j] } : null;
      return r;
    });
  }

  function render(snap, keys, v2Data) {
    const before = snap;
    snap = reconcileMisses(snap, v2Data);
    // lazer: each finger's own lazer judgements (long notes judged at both ends), MAX worth 305.
    // Hits the miss fix above put back are moved the same way here.
    st.lazerTotal = null;
    if (settings.lazerAcc) {
      snap = snap.map((z, j) => {
        if (st.lazerExact && st.stateNum === 7 && st.lazerExact[z.col]) {
          const r = E.summarize(st.lazerExact[z.col], z._s, true, z.col);
          r._s = z._s;
          return r;
        }
        const b = before[j], lz = (b.lz || b.counts).slice();
        z.counts.forEach((v, i) => (lz[i] = Math.max(0, lz[i] + v - b.counts[i])));
        const r = E.summarize(lz, z._s, true, z.col);
        r._s = z._s;
        return r;
      });
      if (st.matcher) {
        const tot = [0, 0, 0, 0, 0, 0];
        snap.forEach((z) => z.counts.forEach((v, i) => (tot[i] += v)));
        st.lazerTotal = tot;
      }
    }
    const names = LABELS[settings.labels] || LABELS.etterna;
    st.drawKeys = keys;
    const rows = layout(keys);
    const group = (h) => rows.filter((r) => r.hand === h).map((r) => snap[r.col]);
    const left = group("L");
    const right = group("R");
    const L = left.length ? E.combine(left, st.mods.v2 || !!settings.lazerAcc) : null;
    const R = right.length ? E.combine(right, st.mods.v2 || !!settings.lazerAcc) : null;
    if (!st.relInfo) st.relInfo = st.matcher ? st.matcher.releaseInfo() : null;
    st.lastDrawn = { snap, keys, d: v2Data, rows, L, R };
    st.lastKind = "mania";
    const cols = rows.map((r) => colHTML(r, snap[r.col], names)).join("");
    if (settings.look === "card") return setHTML(cardHTML(v2Data, keys, rows, snap, L, R));
    const ri = st.relInfo;
    const relNote =
      settings.showReleases && ri && ri.holds && !ri.reported && st.matcher && st.matcher.hitCount > 40
        ? `<div class="relnote">osu! isn't reporting LN release timing here, so releases can't be shown.</div>`
        : "";
    const mid = LAY.area("mid", [
      ["song", songLine(v2Data)], ["overall", overallHTML(v2Data, names)], ["pred", predHTML()], ["pb", pbHTML()], ["pp", ppHTML()],
      ["patterns", patternsHTML()], ["multi", multiHTML(v2Data)], ["pauses", pausesHTML()], ["dan", danHTML(keys)], ["session", sessionHTML()],
    ], true);
    const top = LAY.area("top", [
      ["left", handHTML("left", "LEFT HAND", L, names)],
      ["mid", `<div class="mid">${mid}</div>`],
      ["right", handHTML("right", "RIGHT HAND", R, names)],
    ]);
    setHTML(LAY.area("main", [
      ["hands", `<div class="hands">${top}</div>`],
      ["cols", `<div class="cols${keys >= 6 ? " dense" : ""}">${cols}</div>`],
    ]) + relNote);
  }

  // the map's SV rating, when it has real SV (svrate.js)
  function svName() {
    const r = st.sv;
    if (!r || !(r.sv >= 1) || !window.SVRate) return "";
    return `${SVRate.level(r.sv).name}${r.kind ? ` · ${r.kind}` : ""}`;
  }
  function svHTML() {
    const n = svName();
    return n ? `<span class="svr" title="Scroll speed changes: SV ${st.sv.sv.toFixed(2)}, ${st.sv.share}% of notes read under SV">${esc(n)}</span>` : "";
  }

  // ---- the card look: the map, its MSD and dan, each hand and each finger, small ----
  function cardHTML(d, keys, rows, snap, L, R) {
    const bm = (d && d.beatmap) || {};
    const who = playerName(d);
    const state = st.stateNum === 7 ? "Results" : st.stateNum === 2 ? "Playing" : st.stateNum === 5 ? "Song select" : "";
    const client = st.lazer ? "osu!lazer" : "osu!";
    const dn = settings.showDan && st.dan && st.dan.data && st.dan.data.dan ? st.dan.data : null;
    const rate = dn && dn.rate !== 1 ? `${dn.rate}x` : st.danMods && st.danMods.rate && st.danMods.rate !== 1 ? `${+st.danMods.rate.toFixed(2)}x` : "";
    const sub = [bm.artist, [/\b\d+k\b/i.test(bm.version || "") ? "" : `${keys}K`, bm.version].filter(Boolean).join(" "), rate].filter(Boolean).map(esc).join(" · ");
    const k = Math.round((dn && dn.keys) || keys);
    let right = "";
    if (dn) {
      const src = settings.danBadges !== false ? danImage(dn.dan, k) : null;
      right = `<div class="kc-msd"><b>${dn.msd != null ? dn.msd.toFixed(2) : "–"}</b><small>${dn.msdLn ? "LN " : ""}${k >= 6 && k <= 8 ? "PRISM" : "MSD"}</small></div>
        <div class="kc-dan">${src ? `<img src="${src}" alt="">` : `<span class="kc-danname">${esc(danName(dn.dan))}</span>`}${dn.hybrid ? `<small>HYBRID</small>` : src ? `<small>${esc(danName(dn.dan)).toUpperCase()}</small>` : ""}</div>`;
    }
    const hand = (label, x, side) => `<div class="kc-hand ${side}"><small>${label}</small><b>${x && x.acc != null ? `${fmtAcc(x.acc)}%` : "–"}</b></div>`;
    const cols = rows
      .map((r) => {
        const z = snap[r.col];
        const fill = z.acc == null ? 0 : Math.max(0, Math.min(1, (z.acc - settings.fillFrom) / (100 - settings.fillFrom)));
        const val = z.acc == null ? "–" : z.acc >= 99.95 ? "100" : z.acc.toFixed(1);
        const name = settings.names === "columns" ? `c${r.col + 1}` : SHORT[r.finger] || "";
        return `<div class="kc-col"><b>${val}</b><i style="--fill:${fill}"></i><small>${name}</small></div>`;
      })
      .join("");
    return `<div class="kcard${keys >= 6 ? " dense" : ""}">
      <div class="kc-top"><span class="kc-client">${client}</span>${state ? `<span class="kc-state">${state}${who ? ` as <b>${esc(who)}</b>` : ""}</span>` : ""}</div>
      ${settings.title && bm.title ? `<div class="kc-title">${esc(bm.title)}</div>` : ""}
      ${sub ? `<div class="kc-sub">${sub}</div>` : ""}
      <div class="kc-mid"><div class="kc-skill">${(dn && skillHTML(dn.tiles)) || styleChip(maniaStyle())}${svName() ? `<div class="kc-sv">${esc(svName())}</div>` : ""}</div>${right}</div>
      <div class="kc-hands">${hand("LEFT HAND", L, "left")}${hand("RIGHT HAND", R, "right")}</div>
      <div class="kc-cols">${cols}</div>
    </div>`;
  }

  // ---- auto deafen (Settings → Discord): past a point in the map while you're on pace, the app
  // presses your Discord Toggle Deafen keybind, and presses it again when the map ends, you fail,
  // quit or restart, or (if set) as soon as you're off pace. Once off pace, not again that attempt.
  function onPace(g) {
    const c = g.counts;
    if (settings.deafenPace === "ss") return c[2] + c[3] + c[4] + c[5] === 0;
    if (settings.deafenPace === "fc") return c[5] === 0;
    if (settings.deafenPace === "acc") return g.acc >= (+settings.deafenAcc || 0);
    if (settings.deafenPace === "pb") {
      const b = st.bestFor && st.bestFor.data;
      return !b || b.acc == null || g.acc > b.acc;
    }
    return false;
  }
  // "Only at this star rating or higher": the map's stars with the mods you're playing (from tosu);
  // unknown stars don't block it
  function deafenStarsOk(d) {
    if (!settings.deafenStarsOn) return true;
    const s = d && d.beatmap && d.beatmap.stats && d.beatmap.stats.stars;
    const stars = s && typeof s.total === "number" ? s.total : null;
    return stars == null || stars >= (+settings.deafenStars || 0);
  }
  function autoDeafen(now) {
    if (!IS_MAIN_VIEW || !window.desk || !desk.deafen) return;
    if (now - (autoDeafen.last || 0) < 150) return;
    autoDeafen.last = now;
    const dz = st.deafen || (st.deafen = { broken: false, want: false });
    let want = false;
    const d = st.v2;
    if (settings.autoDeafen && st.playing && st.stateNum === 2 && st.density && d && !st.playFailed) {
      const rate = (st.danMods && st.danMods.rate) || 1;
      const len = (st.density.to - st.density.from) / rate;
      const g = gameScore(d, true);
      if (!g) want = dz.want; // a moment without numbers from tosu: nothing changes
      else if (len >= (+settings.deafenMinLen || 0) * 1000 && deafenStarsOk(d)) {
        const pace = onPace(g);
        const done = ((songNow() - st.density.from) / (st.density.to - st.density.from)) * 100;
        if (dz.want) {
          // deafened: stay until the map ends, or until off pace (then not again this attempt)
          want = settings.deafenUndo === "end" || pace;
          if (!want) dz.broken = true;
        } else want = !dz.broken && pace && done >= (+settings.deafenAt || 0);
      }
    }
    if (want === dz.want) return;
    dz.want = want;
    desk.deafen(want).then((on) => {
      st.deafened = !!on;
      document.body.classList.toggle("deafened", st.deafened);
    }).catch(() => {});
  }

  // runs 20 times a second while playing, 4 times a second otherwise (no loop at the screen's refresh rate)
  function frame() {
    setTimeout(frame, st.playing || st.S.playing ? 50 : 250);
    if (demo) return;
    updatePlaybar();
    colourPlaybar();
    const now = performance.now();
    if (st.playing && st.matcher && !st.paused) {
      if (!frame.lastTick || now - frame.lastTick > 50) {
        frame.lastTick = now;
        st.matcher.tick(songNow());
        st.dirty = true;
      }
    }
    // pictures that load or grow later (long notes, skin art) can make the counter taller
    // without the page changing: check once a second that it still fits
    if (now - (frame.lastFit || 0) > 1000) {
      frame.lastFit = now;
      fitApp(false);
    }
    autoDeafen(now);
    sendLnBar(now);
    sendIngame(now);
    sendHover(now);
    if (st.paused && now - (frame.lastDraw || 0) > 500) st.dirty = true;
    // counters redraw up to 5 times a second during a play
    if (!st.dirty || now - (frame.lastDraw || 0) < (st.playing ? 200 : 90)) return;
    st.dirty = false;
    frame.lastDraw = now;
    try {
      draw();
    } catch (e) {
      // never just go blank: say what broke, so it can be reported
      console.error(e);
      setHTML(message("Something went wrong drawing this play", `${(e && e.message) || e} (${st.map ? st.map.keys + "K" : "no map"})`));
    }
  }

  // ---- the LN release bar window: recent releases, sent about 10 times a second while playing ----
  // the hub's Home page: the map you're hovering, with your PB, the prediction, MSD and pattern mix
  function sendHover(now) {
    if (!IS_MAIN_VIEW || !window.desk || !desk.hoverInfo) return;
    if (now - (sendHover.last || 0) < 600) return;
    sendHover.last = now;
    const bm = (st.v2 && st.v2.beatmap) || null;
    const dd = st.dan && st.dan.data;
    const pr = predictionNow();
    refreshBest();
    const best = st.bestFor && st.bestFor.data;
    const info = bm && st.map
      ? {
          title: bm.title, artist: bm.artist, version: bm.version, mapper: bm.mapper, set: bm.set, id: bm.id,
          keys: st.map.keys, rate: (st.danMods && st.danMods.rate) || 1, mods: (st.danMods && st.danMods.list) || [],
          msd: dd && dd.msd != null ? dd.msd : null,
      sv: svName() || null, dan: dd && dd.dan ? danName(dd.dan) : null,
          skills: st.map.keys === 4 && dd && dd.skills ? dd.skills : null,
          stars: st.pp && st.pp.stars != null ? st.pp.stars : null,
          pb: best ? { acc: best.acc, plays: best.plays, local: !!best.local } : null,
          pred: pr ? { acc: pr.acc, lo: pr.lo, hi: pr.hi, outside: !!pr.outside, mapa: pr.mapa, misses: pr.misses, weak: pr.weak || null } : null,
          predNeeds: pr ? null : predNeeds(),
          patterns: patternCounts(),
          notes: st.map.notes.length,
          lns: st.map.notes.filter((n) => n.end != null).length,
          length: st.density ? Math.round((st.density.to - st.density.from) / ((st.danMods && st.danMods.rate) || 1)) : null,
          state: st.stateNum, playing: !!st.playing,
        }
      : { none: true, state: st.stateNum };
    const key = JSON.stringify(info);
    if (key === sendHover.key) return;
    sendHover.key = key;
    desk.hoverInfo(info);
  }

  // the in-game overlay's numbers (main shows the window only while osu! is in front)
  function sendIngame(now) {
    if (!settings.ingame || !window.desk || !desk.ingame || !IS_MAIN_VIEW) return;
    if (now - (sendIngame.last || 0) < 150) return;
    sendIngame.last = now;
    const x = st.lastDrawn;
    const active = !!x && x.d && (st.playing || st.stateNum === 7 || (settings.ingameMenus && st.map));
    if (!active) {
      if (sendIngame.was) desk.ingame({ active: false });
      sendIngame.was = false;
      return;
    }
    sendIngame.was = true;
    const d = x.d, play = d.play || {};
    const g = gameScore(d);
    const pb = pbNow(), pr = predictionNow(), dd = st.dan && st.dan.data;
    desk.ingame({
      active: true,
      results: st.stateNum === 7,
      acc: g ? g.acc : null,
      counts: g ? g.counts : null,
      lazer: !!settings.lazerAcc,
      pp: play.pp && play.pp.current != null ? play.pp.current : null,
      combo: play.combo ? play.combo.current : null,
      maxCombo: play.combo ? play.combo.max : null,
      ur: play.unstableRate != null ? play.unstableRate : null,
      hands: x.L || x.R ? { L: x.L ? x.L.acc : null, R: x.R ? x.R.acc : null } : null,
      pb: pb ? (pb.best ? pb.best.acc : pb.result ? pb.result.prev : null) : null,
      newPB: pb && pb.result && pb.result.isNew && !pb.result.first ? pb.result.delta : null,
      pred: pr ? { acc: pr.acc, lo: pr.lo, hi: pr.hi } : null,
      dan: dd && dd.dan ? danName(dd.dan) : null,
      ...ingameExtras(dd),
    });
  }
  // the map's name, MSD, BPM and density (with where the song is now), when those are switched on
  function ingameExtras(dd) {
    const out = {};
    const rate = (st.danMods && st.danMods.rate) || st.rate || 1;
    const bm = (st.v2 && st.v2.beatmap) || null;
    if (settings.igMap && (bm || st.map)) out.map = { title: (bm && bm.title) || "", artist: (bm && bm.artist) || "", version: (bm && bm.version) || "", rate };
    if (settings.igMsd && dd && dd.msd != null) out.msd = { v: dd.msd, name: `${dd.msdLn ? "LN " : ""}${st.map && st.map.keys >= 6 && st.map.keys <= 8 ? "Prism" : "MSD"}` };
    if (settings.igBpm && st.bpm) out.bpm = { main: st.bpm.main * rate, min: st.bpm.min * rate, max: st.bpm.max * rate };
    if (settings.igDensity && st.density) {
      const dn = st.density, span = dn.to - dn.from;
      if (sendIngame.dens !== dn) (sendIngame.dens = dn), (sendIngame.densVals = dn.values.map((v) => Math.round(v * 100) / 100));
      const t = st.stateNum === 7 ? dn.to : songNow();
      out.density = { values: sendIngame.densVals, pos: span > 0 && t != null ? Math.max(0, Math.min(1, (t - dn.from) / span)) : 0 };
    }
    return out;
  }

  function sendLnBar(now) {
    if (!settings.lnBar || !window.desk || !window.desk.lnBar) return;
    if (now - (sendLnBar.last || 0) < 100) return;
    sendLnBar.last = now;
    const active = !!(st.playing && st.map && st.map.notes.some((n) => n.end != null) && st.matcher);
    if (!active) {
      if (sendLnBar.wasActive) window.desk.lnBar({ active: false });
      sendLnBar.wasActive = false;
      return;
    }
    sendLnBar.wasActive = true;
    const recent = st.matcher.recentReleases(40);
    window.desk.lnBar({ active: true, recent, windows: st.matcher.releaseWindows(), rate: st.rate || 1, style: settings.lnBarStyle === "bar" ? "bar" : "colour" });
  }

  // rebuilding the page is the expensive part (style, layout, paint), so skip it when nothing changed
  let lastHTML = "";
  // Each finger's LN picture (skin images, tiled body) is kept as its own element, set again only
  // when that picture changes, and moved into the page after each rebuild instead of being redrawn.
  const lnKeep = new Map();
  function lnSlot(col, pic) {
    if (!pic) return "";
    let k = lnKeep.get(col);
    if (!k) {
      const el = document.createElement("div");
      el.className = "lnkeep";
      el.innerHTML = `<div class="lnlayer art"></div><div class="lnlayer marks"></div>`;
      lnKeep.set(col, (k = { el, art: null, marks: null }));
    }
    if (k.art !== pic.art) {
      k.art = pic.art;
      paintArt(k.el.firstChild, pic.art);
    }
    if (k.marks !== pic.marks) k.el.lastChild.innerHTML = k.marks = pic.marks;
    return `<div class="lnslot" data-col="${col}"></div>`;
  }
  // Draws the skin part of an LN picture into a canvas once. Skins can have huge body images
  // (tens of thousands of pixels tall); as SVG they were scaled down again on every repaint.
  const artImages = new Map();
  function artImage(url) {
    let im = artImages.get(url);
    if (!im) {
      im = new Image();
      im.decoding = "async";
      im.src = url;
      artImages.set(url, im);
    }
    return im;
  }
  function paintArt(holder, svg) {
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    const root = doc.documentElement, W = +root.getAttribute("width"), H = +root.getAttribute("height");
    let cv = holder.querySelector("canvas");
    if (!cv) {
      holder.innerHTML = "";
      cv = document.createElement("canvas");
      cv.className = "lnart";
      holder.appendChild(cv);
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1) * Math.max(0.4, Math.min(3, (+settings.scale || 100) / 100));
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    const items = [...root.querySelectorAll("rect, image, clipPath, g")];
    const images = [...root.querySelectorAll("image")].map((el) => artImage(el.getAttribute("href")));
    const draw = () => {
      if (holder.dataset.svg !== svg) return;
      const ctx = cv.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const top = root.querySelector("g");
      const flip = top && /scale\(1 -1\)/.test(top.getAttribute("transform") || "");
      if (flip) ctx.transform(1, 0, 0, -1, 0, H);
      const num = (el, a) => +(el.getAttribute(a) || 0);
      for (const el of items) {
        if (el.tagName === "clipPath" || el.closest("clipPath")) continue;
        if (el.tagName === "g") continue;
        ctx.save();
        const clipG = el.parentNode && el.parentNode.getAttribute && el.parentNode.getAttribute("clip-path");
        if (clipG) {
          const cr = doc.getElementById(clipG.replace(/^url\(#|\)$/g, "")).querySelector("rect");
          ctx.beginPath();
          ctx.rect(num(cr, "x"), num(cr, "y"), num(cr, "width"), num(cr, "height"));
          ctx.clip();
        }
        const t = el.getAttribute("transform");
        if (t) {
          const m = /translate\(([-\d.]+)[ ,]+([-\d.]+)\)\s*scale\(([-\d.]+)[ ,]+([-\d.]+)\)/.exec(t);
          if (m) ctx.transform(+m[3], 0, 0, +m[4], +m[1], +m[2]);
        }
        if (el.tagName === "rect") {
          ctx.globalAlpha = +(el.getAttribute("fill-opacity") || 1);
          ctx.fillStyle = el.getAttribute("fill") || "#000";
          const r = num(el, "rx");
          ctx.beginPath();
          if (ctx.roundRect && r) ctx.roundRect(num(el, "x"), num(el, "y"), num(el, "width"), num(el, "height"), r);
          else ctx.rect(num(el, "x"), num(el, "y"), num(el, "width"), num(el, "height"));
          ctx.fill();
        } else {
          const im = artImage(el.getAttribute("href"));
          if (im.complete && im.naturalWidth) ctx.drawImage(im, num(el, "x"), num(el, "y"), num(el, "width"), num(el, "height"));
        }
        ctx.restore();
      }
    };
    holder.dataset.svg = svg;
    draw();
    // draw again once the skin's pictures have loaded
    Promise.all(images.map((im) => (im.complete ? null : new Promise((r) => { im.addEventListener("load", r, { once: true }); im.addEventListener("error", r, { once: true }); })))).then(draw);
  }

  function setHTML(html) {
    if (LAY.dragging) return; // don't rebuild the page under a part being dragged
    const changed = html !== lastHTML;
    if (changed) {
      lastHTML = html;
      app.innerHTML = html;
    }
    for (const slot of app.querySelectorAll(".lnslot")) {
      const k = lnKeep.get(+slot.dataset.col);
      if (k && k.el.parentNode !== slot) slot.appendChild(k.el);
    }
    // measure once the long note pictures are back in their places, or the counter looks
    // shorter than it is and grows past the window again
    if (changed) fitApp(false);
  }

  function draw() {
    const d = st.v2;
    const isMania = d && ((d.play && d.play.mode && d.play.mode.number === 3) || (d.beatmap && d.beatmap.mode && d.beatmap.mode.number === 3));
    const keys = st.map && st.map.mode === 3 ? st.map.keys : null;
    if (!d || !st.connected) return setHTML(tosuMessage());
    document.body.classList.toggle("is-std", !!st.stdMode);
    if (st.stdMode) return drawStd(d);
    if (!isMania && !st.hasData) {
      // say what it is: another ruleset, or a standard map that osu! would convert to mania
      const rs = d.settings && d.settings.mode ? d.settings.mode.number : null, mm = d.beatmap && d.beatmap.mode ? d.beatmap.mode.number : null;
      if (rs === 1 || rs === 2 || mm === 1 || mm === 2) return setHTML(message(`osu!${(rs === 1 || mm === 1) ? "taiko" : "catch"} isn't supported`, "Switch to osu!mania or osu!standard in osu!, with the mode button in song select."));
      return setHTML(message("Not an osu!mania map", "Play a mania map and each finger shows up here."));
    }
    if (st.v2.beatmap && st.v2.beatmap.isConvert) return setHTML(message("Converted map", "Only maps made for osu!mania are supported."));
    if (st.mapError) return setHTML(message(st.mapError, ""));
    if (!st.map) return setHTML(message("Loading map…", ""));
    if (st.mods.random) return setHTML(message("Random mod is on", "Columns are shuffled, so fingers can't be followed."));
    if (st.mods.coop) return setHTML(message("Co-op mod is on", "Dual stages aren't supported."));
    // in the menus, a map other than the one last played shows its own columns (its key count),
    // not the last play's
    if (st.matcher && !st.playing && st.matcherFor && st.matcherFor !== st.checksum) {
      if (st.matcher) st.lastBias = st.matcher.bias;
      st.matcher = null;
      st.hasData = false;
    }
    if (!st.matcher) {
      st.relInfo = null;
      const empty = Array.from({ length: keys }, (_, c) => E.summarize([0, 0, 0, 0, 0, 0], null, false, c));
      return render(empty, keys, d);
    }
    st.relInfo = st.matcher.releaseInfo();
    render(st.matcher.snapshot(), keys, d);
  }

  // ---- demo (?demo or ?demo=7) for previewing without osu! ----
  const demo = params.has("demo");
  function runDemo() {
    const keys = Math.max(1, Math.min(10, +params.get("demo") || 4));
    const r = mulberry(7 + keys);
    const snap = Array.from({ length: keys }, (_, c) => {
      const skill = 0.6 + r() * 0.3;
      const total = 900 + Math.floor(r() * 400);
      const p = [skill, (1 - skill) * 0.72, (1 - skill) * 0.17, (1 - skill) * 0.06, (1 - skill) * 0.02, (1 - skill) * 0.03];
      const counts = p.map((x) => Math.round(x * total));
      const mean = (r() - 0.5) * 14;
      const sd = 12 + r() * 10;
      const n = total;
      const rm = (r() - 0.6) * 24, rn = 120 + Math.floor(r() * 60), rsd = 18 + r() * 8;
      const s = { n, sum: mean * n, sumSq: (sd * sd + mean * mean) * n, rel: { n: rn, sum: rm * rn, sumSq: (rsd * rsd + rm * rm) * rn, abs: (Math.abs(rm) + rsd * 0.7) * rn } };
      s.el = counts.map((x, j) => (j === 5 ? [Math.round(x * 0.3), 0] : [Math.round(x * (0.45 + r() * 0.12)), 0])).map((p, j) => [p[0], counts[j] - p[0] - (j === 5 ? counts[j] - p[0] : 0)]);
      const out = E.summarize(counts, s, false, c);
      out._s = s;
      return out;
    });
    st.hasData = true;
    st.playing = true;
    st.relInfo = { holds: true, reported: true };
    st.dan = { key: "demo", data: { keys, rate: 1.2, dan: { label: keys === 7 ? "6" : "delta", ln: false }, other: { label: "5", ln: true }, hybrid: true, msd: 27.58, msdLn: false, tiles: [{ id: "stream", tags: ["chordstream"] }] } };
    st.density = { from: 0, to: 1, values: Array.from({ length: 96 }, (_, i) => Math.max(0.08, Math.pow(Math.abs(Math.sin(i / 7) * 0.6 + Math.sin(i / 2.3) * 0.25 + (i > 60 && i < 72 ? 0.5 : 0)), 0.8))) };
    buildPlaybar();
    const pb = document.getElementById("playbar");
    if (pb) {
      pb.classList.add("going");
      pb.style.setProperty("--p", 0.62);
      pb.querySelector(".left").textContent = "1:24";
      document.body.classList.add("pb");
    }
    const fake = { beatmap: { artist: "Camellia", title: "Demo Chart", version: `${keys}K Insane`, mode: { number: 3 } }, play: { accuracy: 96.49, mode: { number: 3 }, hits: { geki: 3436, 300: 803, katu: 195, 100: 68, 50: 22, 0: 34 } } };
    render(snap, keys, fake);
    if (window.MFShell) window.MFShell.onMap("demo", HOST);
  }
  function mulberry(a) {
    return () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // the score as plain text, for the clipboard next to its picture
  function summaryText() {
    if (st.lastKind === "osu") return stdSummaryText();
    const x = st.lastDrawn;
    if (!x) return "";
    const names = LABELS[settings.labels] || LABELS.etterna;
    const bm = (x.d && x.d.beatmap) || {};
    const m = st.danMods || {};
    const mods = (m.list || []).join(" ");
    const lines = [];
    lines.push(`${bm.artist ? bm.artist + " - " : ""}${bm.title || "osu!mania"}${bm.version ? ` [${bm.version}]` : ""}${mods ? ` +${mods}` : ""}`);
    const g = gameScore(x.d);
    if (g) lines.push(`Overall ${fmtAcc(g.acc)}% · ${g.counts.map((c, i) => `${names[i]} ${c}`).join(" / ")}${g.ratio != null ? ` · ${g.ratio.toFixed(1)}:1` : ""}`);
    const lnStats = mapLnStats();
    if (lnStats) lines.push(`Long notes ${lnStats.count} · LN ratio ${lnStats.ratio.toFixed(1)}%`);
    if (st.pp) lines.push([st.pp.counted && st.pp.pp != null ? `${Math.round(st.pp.pp)}pp` : "", st.pp.counted && st.pp.fc != null ? `FC ${Math.round(st.pp.fc)}pp` : "", st.pp.ss != null ? `SS ${Math.round(st.pp.ss)}pp` : "", st.pp.stars != null ? `${st.pp.stars.toFixed(2)}★` : ""].filter(Boolean).join(" · ") + " (rosu-pp)");
    const dd = st.dan && st.dan.data;
    if (dd && dd.dan) lines.push(`Dan: ${danName(dd.dan)}${dd.other ? ` / ${danName(dd.other)} (hybrid)` : ""}${dd.msd != null ? ` · ${dd.msdLn ? "LN " : ""}${x.keys >= 6 && x.keys <= 8 ? "Prism" : "MSD"} ${dd.msd.toFixed(2)}` : ""}`);
    const counts = (z) => z.counts.map((c, i) => `${names[i]} ${c}`).join(" / ");
    const rel = (z) => (z.release ? ` · release ${z.release.abs.toFixed(1)}ms off, ${sideText(z.release.mean)}` : "");
    const el = (z) => {
      if (!z.el) return "";
      const e = z.el.reduce((a, x) => a + x[0], 0), l = z.el.reduce((a, x) => a + x[1], 0);
      return e || l ? ` · early ${e} / late ${l}` : "";
    };
    const ratio = (z) => (ratioText(z) ? ` · ${ratioText(z)}` : "");
    if (x.L) lines.push(`Left hand ${fmtAcc(x.L.acc)}% · ${counts(x.L)}${ratio(x.L)}${el(x.L)}${rel(x.L)}`);
    if (x.R) lines.push(`Right hand ${fmtAcc(x.R.acc)}% · ${counts(x.R)}${ratio(x.R)}${el(x.R)}${rel(x.R)}`);
    for (const r of x.rows) {
      const z = x.snap[r.col];
      const who = `${r.hand === "T" ? "" : r.hand + " "}${r.finger} (col ${r.col + 1})`;
      lines.push(`  ${who}: ${z.acc == null ? "–" : z.acc.toFixed(2) + "%"} · ${counts(z)}${ratio(z)}${el(z)}${rel(z)}`);
    }
    lines.push("Kits Rhythm Game Tools");
    return lines.join("\n");
  }

  // who played it: the results screen's name, the play's, or the signed-in osu! account
  function playerName(d) {
    if (!d) return "";
    return (st.stateNum === 7 && resultSrc(d) && resultSrc(d).playerName) || (d.play && d.play.playerName) || (d.profile && d.profile.name) || "";
  }

  // the message that goes with the banner on Discord: the song, who played it, and when it was set
  // ---- the Discord message, from the player's own template ----
  const DEFAULT_TEMPLATE = "**{artist} - {title}** [{diff}] {mods} {loved} {cleared} {pb}\nPlayer: **{player}**\n{acc} · {pp} · {dan}\nLong notes: {lns}\nLN release: {lnrelease}\nPatterns: {patterns}\nPaused: {pauses}\nSet {datetime} ({ago})";
  // earlier versions' default; people who never changed it get the new one
  const OLD_DEFAULT_TEMPLATE = "**{artist} - {title}** [{diff}] {mods}\nPlayer: **{player}**\n{acc} · {pp} · {dan}\nLong notes: {lns} · LN ratio: {lnratio}\nSet {datetime} ({ago})";
  const userTemplate = () => (settings.discordTemplate && settings.discordTemplate.trim() !== OLD_DEFAULT_TEMPLATE ? settings.discordTemplate : DEFAULT_TEMPLATE);
  const md = (t) => String(t == null ? "" : t).replace(/[*_~`|<>\\@]/g, "\\$&");
  function mapLnStats() {
    const notes = st.map && st.map.notes;
    if (!notes) return null;
    const count = notes.reduce((n, note) => n + (note.end != null ? 1 : 0), 0);
    return { count, ratio: notes.length ? count * 100 / notes.length : 0 };
  }

  // LN release timing for the whole play and each hand (null when osu! didn't report any)
  function releaseSummary(x) {
    const ri = st.relInfo;
    if (!x || !ri || !ri.holds || !ri.reported) return null;
    const one = (s) => (s && s.release ? { abs: s.release.abs, mean: s.release.mean, n: s.release.n, side: sideText(s.release.mean) } : null);
    const all = one(E.combine(x.rows.map((r) => x.snap[r.col]), st.mods.v2));
    if (!all) return null;
    return { all, L: one(x.L), R: one(x.R) };
  }
  const relText = (r) => (r ? `${r.abs.toFixed(1)}ms off on avg (${r.side})` : "");

  // what each {name} stands for. strings already safe for Discord's markdown
  function discordFields(x) {
    const bm = (x.d && x.d.beatmap) || {};
    const m = st.danMods || {};
    const modList = (m.list || []).join(" ");
    const g = gameScore(x.d);
    const dd = st.dan && st.dan.data;
    const at = Math.floor((st.playEndedAt || Date.now()) / 1000);
    const pp = st.pp && st.pp.counted ? st.pp : null;
    const names = LABELS[settings.labels] || LABELS.etterna;
    const src = x.d ? resultSrc(x.d) : null;
    const rank = src && (typeof src.rank === "string" ? src.rank : src.rank && src.rank.current);
    const k = Math.round((dd && dd.keys) || x.keys || 0);
    const lnStats = mapLnStats();
    const rel = releaseSummary(x);
    const f = {
      // the song name as a link to the map's osu! page (which has the osu!direct button). Discord
      // only makes web links clickable, so an osu:// link wouldn't work. <> keeps Discord from
      // adding a preview of the page.
      title: mapUrl(bm) && settings.discordLink !== false ? `[${md(bm.title || "")}](<${mapUrl(bm)}>)` : md(bm.title || ""),
      url: mapUrl(bm) || "",
      artist: md(bm.artist || ""),
      diff: md(bm.version || ""),
      status: mapStatus(x.d),
      loved: mapStatus(x.d) === "loved" ? "♥ Loved" : "",
      cleared: danCleared(x.d) ? "✅ CLEARED" : "",
      pb: (() => { const p = st.stateNum === 7 && pbNow(); const r = p && p.result; return r && r.isNew && !r.first ? `🏆 New PB (+${r.delta.toFixed(2)}%)` : ""; })(),
      mapper: md(bm.mapper || ""),
      keys: k ? `${k}K` : "",
      mods: modList ? `+${modList}` : "",
      rate: m.rate && m.rate !== 1 ? `${m.rate}x` : "",
      player: md(playerName(x.d)),
      acc: g ? `${fmtAcc(g.acc)}%` : "",
      grade: rank ? rank.replace(/^XH$/, "SS").replace(/^X$/, "SS").replace(/^SH$/, "S") : "",
      pp: pp && pp.pp != null ? `${Math.round(pp.pp)}pp` : "",
      fc: pp && pp.fc != null ? `${Math.round(pp.fc)}pp` : "",
      ss: st.pp && st.pp.ss != null ? `${Math.round(st.pp.ss)}pp` : "",
      stars: st.pp && st.pp.stars != null ? `${st.pp.stars.toFixed(2)}★` : "",
      dan: dd && dd.dan ? md(danName(dd.dan)) : "",
      lns: lnStats ? `${lnStats.count} (${lnStats.ratio.toFixed(1)}%)` : "",
      lnratio: lnStats ? `${lnStats.ratio.toFixed(1)}%` : "",
      style: (() => { const y = maniaStyle(); return y ? md(y.name) : ""; })(),
      pauses: settings.showPauses !== false && pauseInfo() ? pauseInfo().text : "",
      patterns: (() => { const b = settings.showPatterns !== false && playBreakdown(); return b && b.patterns.length ? b.patterns.map((p) => `${p.label.toLowerCase()} ${p.acc.toFixed(2)}%`).join(" · ") : ""; })(),
      multi: (() => { const m = multiStandings(x.d); return m ? `${m.text} — ${m.others.slice(0, 10).map((p) => `${p.place}. ${md(p.name)} ${p.score.toLocaleString("en-US")}${p.accuracy != null ? ` (${p.accuracy.toFixed(2)}%)` : ""}${p.failed ? " (failed)" : ""}`).join(" · ")}` : ""; })(),
      lnrelease: relText(rel && rel.all),
      lnleft: relText(rel && rel.L),
      lnright: relText(rel && rel.R),
      lnfingers: rel ? x.rows.map((r) => { const z = x.snap[r.col]; return z.release ? `${settings.names === "columns" ? `Col ${r.col + 1}` : `${r.hand === "T" ? "" : r.hand + " "}${r.finger}`} ${z.release.abs.toFixed(1)}ms (${sideText(z.release.mean)})` : ""; }).filter(Boolean).join(" · ") : "",
      msd: dd && dd.msd != null ? dd.msd.toFixed(2) : "",
      ratio: g && g.ratio != null ? `${g.ratio.toFixed(1)}:1` : "",
      left: x.L && x.L.acc != null ? `${fmtAcc(x.L.acc)}%` : "",
      right: x.R && x.R.acc != null ? `${fmtAcc(x.R.acc)}%` : "",
      ping: pingText(),
      datetime: `<t:${at}:F>`,
      date: `<t:${at}:D>`,
      time: `<t:${at}:t>`,
      ago: `<t:${at}:R>`,
    };
    ["marv", "perf", "great", "good", "bad", "miss"].forEach((n, i) => (f[n] = g ? String(g.counts[i]) : ""));
    f.judgements = g ? g.counts.map((c, i) => `${names[i]} ${c}`).join(" / ") : "";
    return f;
  }

  // the people (and roles) to ping, from Settings: "123456789012345678", "<@123…>", "&roleid"
  function pingText() {
    return String(settings.discordPing || "")
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => {
        const role = /^<?@?&(\d{5,25})>?$/.exec(t);
        if (role) return `<@&${role[1]}>`;
        const user = /^<?@?!?(\d{5,25})>?$/.exec(t);
        return user ? `<@${user[1]}>` : "";
      })
      .filter(Boolean)
      .join(" ");
  }

  // fills in a template. a line whose fields all came out empty is left out, and separators
  // left hanging by an empty field (" ·  · ", "[]", "()") are tidied away
  function fillTemplate(template, f) {
    const out = [];
    for (const line of String(template || "").split("\n")) {
      let used = 0, filled = 0;
      let t = line.replace(/\{(\w+)\}/g, (all, key) => {
        if (!(key in f)) return all;
        used++;
        if (f[key]) filled++;
        return f[key];
      });
      if (used && !filled) continue;
      t = t
        .replace(/\[\s*\]|\(\s*\)/g, "")
        .replace(/(\s*·\s*){2,}/g, " · ")
        .replace(/^\s*·\s*|\s*·\s*$/g, "")
        .replace(/\*\*\s*-\s*/g, "**")
        .replace(/\s+-\s*\*\*/g, "**")
        .replace(/[ \t]{2,}/g, " ")
        .trimEnd();
      out.push(t);
    }
    return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  function discordText() {
    if (st.lastKind === "osu") return stdDiscordText();
    const x = st.lastDrawn;
    if (!x) return "";
    const f = discordFields(x);
    let tpl = userTemplate();
    // a message written before pauses existed has no {pauses}: add the line anyway
    if (settings.showPauses !== false && !/\{pauses\}/.test(tpl)) tpl += "\nPaused: {pauses}";
    // loved maps are marked even in a message written before {loved} existed
    if (f.loved && !/\{(loved|status)\}/.test(tpl)) tpl = tpl.replace(/^([^\n]*)/, "$1 · {loved}");
    if (f.cleared && !/\{cleared\}/.test(tpl)) tpl = tpl.replace(/^([^\n]*)/, "$1 · {cleared}");
    if (f.multi && !/\{multi\}/.test(tpl)) tpl += "\nMulti: {multi}";
    if (f.pb && !/\{pb\}/.test(tpl)) tpl = tpl.replace(/^([^\n]*)/, "$1 · {pb}");
    return fillTemplate(tpl, f);
  }

  // the preview in Settings: this play if there is one, else a made-up one
  function discordPreview(template) {
    let f;
    if (st.lastKind === "osu" && st.lastStd) f = stdDiscordFields();
    else if (st.lastDrawn) f = discordFields(st.lastDrawn);
    else {
      const at = Math.floor(Date.now() / 1000);
      f = {
        title: settings.discordLink !== false ? "[Example Song](<https://osu.ppy.sh/beatmapsets/1#mania/1>)" : "Example Song", url: "https://osu.ppy.sh/beatmapsets/1#mania/1", artist: "Some Artist", diff: "4K Insane", style: "Stream (Chordstream)", mapper: "a mapper", keys: "4K", mods: "+1.2x", rate: "1.2x", lns: "128", lnratio: "24.6%",
        player: "you", acc: "97.42%", grade: "S", pp: "412pp", fc: "431pp", ss: "478pp", stars: "6.21★", dan: "delta", msd: "27.58", ratio: "4.3:1",
        left: "97.20%", right: "97.65%", marv: "1791", perf: "413", great: "94", good: "26", bad: "8", miss: "13",
        judgements: "MARV 1791 / PERF 413 / GREAT 94 / GOOD 26 / BAD 8 / MISS 13", pauses: "1 pause · 4s", patterns: "streams 99.05% · jumpstream 98.32% · handstream 97.60% · jacks 97.10% · chordjacks 96.88% · ln 96.40%", loved: "♥ Loved", status: "loved", cleared: "✅ CLEARED", pb: "🏆 New PB (+0.42%)", multi: "2nd of 6 — 1. someone 912,345 (97.12%) · 3. another 850,120 (95.40%)",
        ping: pingText() || "<@123456789012345678>",
        datetime: `<t:${at}:F>`, date: `<t:${at}:D>`, time: `<t:${at}:t>`, ago: `<t:${at}:R>`,
      };
    }
    return fillTemplate(template || DEFAULT_TEMPLATE, f);
  }

  // everything the copy banner shows, as plain data
  function bannerData() {
    if (st.lastKind === "osu") return stdBannerData();
    const x = st.lastDrawn;
    if (!x) return null;
    const names = LABELS[settings.labels] || LABELS.etterna;
    const bm = (x.d && x.d.beatmap) || {};
    const m = st.danMods || {};
    const mods = (m.list || []).join(" ");
    const g = gameScore(x.d);
    const src = x.d ? resultSrc(x.d) : null;
    const rank = src && (typeof src.rank === "string" ? src.rank : src.rank && src.rank.current);
    const dd = st.dan && st.dan.data;
    let dan = null, skill = null;
    if (dd && dd.dan) {
      const img = (y) => (settings.danBadges !== false ? danImage(y, dd.keys || x.keys) : null);
      dan = { name: danName(dd.dan), ln: dd.dan.ln, img: img(dd.dan), other: dd.other ? { name: danName(dd.other), ln: dd.other.ln } : null };
      const known = (dd.tiles || []).filter((t) => SKILLS[t.id]);
      if (known.length) {
        const ln = known.every((t) => t.id.startsWith("ln"));
        const name = known.map((t) => (SKILL_TAGS[t.tags && t.tags[0]] ? `${SKILLS[t.id][0]} (${SKILL_TAGS[t.tags[0]]})` : SKILLS[t.id][0])).join("/");
        skill = { name: `${ln ? "LN " : ""}${name}`, color: SKILLS[known[0].id][1] };
      }
    }
    const k = Math.round((dd && dd.keys) || x.keys);
    const hands = [];
    if (x.L) hands.push({ label: "Left", acc: x.L.acc });
    if (x.R) hands.push({ label: "Right", acc: x.R.acc });
    const fingers = x.rows.map((r) => {
      const z = x.snap[r.col];
      let early = null, late = null;
      if (z.el) {
        const e = z.el.reduce((a, y) => a + y[0], 0), l = z.el.reduce((a, y) => a + y[1], 0);
        if (e + l) {
          early = Math.round((e / (e + l)) * 100);
          late = 100 - early;
        }
      }
      return {
        label: settings.names === "columns" ? `Col ${r.col + 1}` : `${r.hand === "T" ? "" : r.hand + " "}${r.finger}`,
        hand: r.hand,
        acc: z.acc,
        counts: z.counts,
        ratio: ratioText(z),
        early,
        late,
        rel: z.release ? { abs: z.release.abs, side: sideText(z.release.mean) } : null,
      };
    });
    const now = new Date();
    return {
      names,
      title: bm.title || "osu!mania",
      artist: bm.artist || "",
      mapper: bm.mapper || "",
      version: bm.version || "",
      loved: mapStatus(x.d) === "loved",
      cleared: danCleared(x.d),
      newPB: (() => { const p = st.stateNum === 7 && pbNow(); const r = p && p.result; return r && r.isNew && !r.first ? r.delta : null; })(),
      keys: x.keys,
      mods,
      rate: m.rate || 1,
      bg: st.checksum && st.checksum !== "demo" ? `http://${HOST}/files/beatmap/background?cs=${encodeURIComponent(st.checksum)}` : window.__demoBg || null,
      dan,
      sv: svName() || null,
      lns: mapLnStats(),
      lnRelease: releaseSummary(x),
      pauses: settings.showPauses !== false ? pauseInfo() : null,
      patterns: (() => { const b = settings.showPatterns !== false && playBreakdown(); return b && b.patterns.length ? b.patterns : null; })(),
      sections: (() => { const b = settings.sectionColours !== false && settings.pbAccStyle === "colours" && playBreakdown(); return b && b.sections ? b.sections.map(sectionColour) : null; })(),
      // the accuracy line, as on the density bar: points across the map (0 to 1) and the bottom of the scale
      accLine: (() => {
        const b = settings.sectionColours !== false && settings.pbAccStyle !== "colours" && playBreakdown();
        const parts = ((b && b.parts) || []).filter((pt) => pt.acc != null);
        if (!b || parts.length < 2) return null;
        const nb = (b.sections && b.sections.length) || 1;
        const accs = parts.map((pt) => pt.acc).sort((p, q) => p - q);
        const low = accs[Math.min(accs.length - 1, Math.floor(accs.length * 0.15))];
        return { lo: Math.max(70, Math.min(90, Math.floor((low - 0.5) / 5) * 5)), pts: parts.map((pt) => [(pt.b0 + pt.b1) / 2 / nb, pt.acc]) };
      })(),
      weakest: (() => { const b = settings.sectionColours !== false && playBreakdown(); const w = weakestSection(b); const t = w && barTimes(w.b0, w.b1); return w ? { at: `${mmss(t[0])}–${mmss(t[1])}`, acc: w.acc, x: w.x } : null; })(),
      sectionScale: SECTION_GRADIENT,
      multi: multiStandings(x.d),
      skill,
      style: maniaStyle(),
      msd: dd && dd.msd != null ? dd.msd : null,
      msdName: `${dd && dd.msdLn ? "LN " : ""}${k >= 6 && k <= 8 ? "Prism" : "MSD"}`,
      overall: g,
      grade: g && rank ? rank.replace(/^XH$/, "SS").replace(/^X$/, "SS").replace(/^SH$/, "S") : null,
      hands,
      fingers,
      fillFrom: settings.fillFrom,
      density: st.density ? st.density.values : null,
      player: playerName(x.d),
      pp: st.pp && settings.showPP !== false ? { now: st.pp.counted ? st.pp.pp : null, fc: st.pp.counted ? st.pp.fc : null, ss: st.pp.ss, stars: st.pp.stars } : null,
      date: now.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }),
    };
  }

  // ---- osu!standard: accuracy, hits, combo, pp, UR, hit errors and key presses, straight from tosu ----
  // (none of the mania parts: no fingers, MSD, dans, patterns or density bar)
  st.S = { playing: false, hasData: false, live: 0, maxLive: 0, failed: false, errs: [], keys: null, lastPlay: null, lastUR: 0, map: null, mapFor: null };
  const STD_NAMES = ["300", "100", "50", "MISS"];
  const STD_CLS = ["j1", "j2", "j4", "j5"]; // the mania judgement colours: gold, green, purple, red
  // is what's on screen osu!standard? While playing the play's own mode (a std map converted to mania
  // is mania), on results the results' mode, in menus the map's mode unless osu! converts it
  function stdNow(d, rawState) {
    if (!d) return false;
    const num = (x) => (x && x.mode && typeof x.mode.number === "number" ? x.mode.number : null);
    if (rawState === 2) return num(d.play) === 0;
    if (rawState === 7) return num(d.resultsScreen) != null ? num(d.resultsScreen) === 0 : num(d.play) === 0;
    if (rawState === 14 || rawState === 18) return !!st.S.lastWasStd;
    // menus: the map you're on decides. A standard map shows the standard view whatever ruleset is
    // picked in osu!; with no map read yet, the picked ruleset (settings.mode) decides
    const map = num(d.beatmap);
    if (map != null) return map === 0;
    return num(d.settings) === 0;
  }
  function stdNewPlay() {
    const S = st.S;
    Object.assign(S, { hasData: false, maxLive: 0, failed: false, errs: [], keys: null, lastPlay: null, lastUR: 0, pk: stdPkEmpty(), pkPrev: null, pkLast: null, exact: null, exactAt: null });
    st.pauses = { count: 0, ms: 0, since: 0 };
    st.paused = false;
    st.playStartLive = null;
    st.lastCompleted = false;
    st.multiBoard = null;
    st.dirty = true;
  }
  function stdOnV2(d, stateNum, prevState) {
    const S = st.S;
    const live = d.beatmap && d.beatmap.time ? d.beatmap.time.live : 0;
    const playing = !!st.stdMode && stateNum === 2;
    if (playing && (!S.playing || live < S.live - 1500)) stdNewPlay(); // a new play, or a retry
    S.playing = playing;
    S.live = live;
    if (playing) {
      S.lastWasStd = true;
      S.maxLive = Math.max(S.maxLive, live);
      if (d.play) {
        S.lastPlay = d.play;
        if (d.play.failed) S.failed = true;
        if (d.play.unstableRate > 0) S.lastUR = d.play.unstableRate;
        const h = d.play.hits || {};
        if ((h["300"] || 0) + (h["100"] || 0) + (h["50"] || 0) + (h["0"] || 0) > 0) S.hasData = true;
        // no precise socket data (an old tosu): the hit errors from v2
        if (!S.preciseAt || performance.now() - S.preciseAt > 2000) S.errs = Array.isArray(d.play.hitErrorArray) ? d.play.hitErrorArray.slice() : S.errs;
      }
    } else if (stateNum === 2) S.lastWasStd = false;
    if (st.stdMode && st.mapText && S.mapFor !== st.checksum) {
      S.mapFor = st.checksum;
      S.map = stdMapInfo(st.mapText);
    }
    // the play ended on the results screen: saved, as mania plays are, if it was finished and yours
    if (prevState === 2 && stateNum === 7 && S.hasData && S.lastWasStd) {
      st.playEndedAt = Date.now();
      const who = d.resultsScreen && d.resultsScreen.playerName;
      const me = d.profile && d.profile.name;
      const mine = !who || !me || who.toLowerCase() === me.toLowerCase();
      const failed = S.failed || (d.play && d.play.failed);
      const end = S.map && S.map.last != null ? S.map.last : d.beatmap && d.beatmap.time ? d.beatmap.time.lastObject : null;
      const completed = !failed && end != null && S.maxLive >= end - 1000;
      st.lastCompleted = completed;
      if (mine && completed) {
        const endedAt = st.playEndedAt;
        setTimeout(async () => {
          await recordStdPlay(endedAt);
          if (window.MFShell && window.MFShell.onPlayEnd) window.MFShell.onPlayEnd();
        }, 1500);
      }
    }
  }
  function stdPrecise(d) {
    const S = st.S;
    if (!S.playing) return;
    S.preciseAt = performance.now();
    const list = Array.isArray(d.hitErrors) ? d.hitErrors : [];
    if (list.length < S.errs.length - 1 && S.hasData) stdNewPlay(); // the list started over: a retry
    if (list.length !== S.errs.length) st.dirty = true;
    const k = d.keys;
    stdPkTrack(k, list.slice(S.errs.length));
    S.errs = list.slice();
    if (k && typeof k === "object") {
      const sig = ["k1", "k2", "m1", "m2"].map((n) => (k[n] ? `${k[n].count}${k[n].isPressed ? "+" : ""}` : "")).join("|");
      if (sig !== S.keySig) (S.keySig = sig), (st.dirty = true);
      S.keys = k;
    }
  }
  // ---- per-key accuracy while playing (an estimate) ----
  // tosu says how many times each key was pressed and sends each hit's timing, but not which key hit
  // which circle. A new hit goes to the key whose count just went up (the one that was pressed last
  // when two came in at once). Misses can't be given to a key. The replay's exact numbers replace
  // this once osu! saves it (stdExactLoad)
  const STD_KEYS = ["k1", "k2", "m1", "m2"];
  function stdPkEmpty() {
    const o = {};
    for (const n of STD_KEYS) o[n] = { c: [0, 0, 0], sum: 0, n: 0 };
    return o;
  }
  function stdPkTrack(k, fresh) {
    const S = st.S;
    if (!S.pk) S.pk = stdPkEmpty();
    const pressed = [];
    if (k && typeof k === "object") {
      for (const n of STD_KEYS) {
        const now = (k[n] && +k[n].count) || 0, was = S.pkPrev ? S.pkPrev[n] || 0 : now;
        for (let i = 0; i < Math.min(8, now - was); i++) pressed.push(n);
      }
      S.pkPrev = Object.fromEntries(STD_KEYS.map((n) => [n, (k[n] && +k[n].count) || 0]));
      // a key held down now is the likelier one for a hit that came in with no new press
      const held = STD_KEYS.filter((n) => k[n] && k[n].isPressed);
      if (pressed.length) S.pkLast = pressed[pressed.length - 1];
      else if (held.length === 1) S.pkLast = held[0];
    }
    if (!fresh.length) return;
    const w = stdMapStats(st.v2).windows;
    fresh.forEach((e, i) => {
      e = +e;
      if (!isFinite(e)) return;
      const key = pressed[pressed.length - fresh.length + i] || S.pkLast;
      if (!key || !S.pk[key]) return;
      const a = Math.abs(e), j = a <= w[300] ? 0 : a <= w[100] ? 1 : 2;
      const b = S.pk[key];
      b.c[j]++;
      b.n++;
      b.sum += e;
    });
  }
  // per key: {label, n (presses), hits, acc, mean, exact}. The replay's numbers when they're in
  function stdPerKey() {
    const S = st.S, k = S.keys || {};
    const ex = S.exact && S.exact.keys;
    return STD_KEYS.map((n) => {
      const label = n.toUpperCase(), presses = (k[n] && k[n].count) || 0;
      if (ex) {
        const e = ex.find((x) => x.key === label);
        return { label, n: presses, hits: e ? e.n : 0, acc: e && e.n ? e.acc : null, mean: e ? e.mean : null, exact: true };
      }
      const b = S.pk && S.pk[n];
      const hits = b ? b.n : 0;
      return { label, n: presses, hits, acc: hits ? ((300 * b.c[0] + 100 * b.c[1] + 50 * b.c[2]) / (300 * hits)) * 100 : null, mean: hits ? b.sum / hits : null, exact: false };
    });
  }
  // the replay was judged (main's stdJudge, after osu! saved it): exact per-key numbers and where
  // each circle was clicked
  async function stdExactLoad(at) {
    if (!window.desk || !desk.playLoad || at !== st.S.savedAt) return;
    try {
      const data = await desk.playLoad(at);
      if (!data || !data.std || at !== st.S.savedAt) return;
      st.S.exact = { keys: data.std.keys || [], hits: data.std.hits || [], radius: data.std.radius || 0 };
      st.S.exactAt = at;
      st.dirty = true;
    } catch {}
  }
  if (window.desk && desk.on) desk.on("playSaved", (at) => stdExactLoad(Math.round(+at)));
  // the replay video for Discord: a small badge in the corner while it's made and sent (not in a
  // play), and a few seconds after it's done
  function videoPill(v) {
    if (!IS_MAIN_VIEW) return;
    let el = document.getElementById("vidpill");
    if (!el) {
      el = document.createElement("div");
      el.id = "vidpill";
      document.body.appendChild(el);
    }
    clearTimeout(videoPill.t);
    const busy = v && ["rendering", "sending"].includes(v.state);
    const done = v && ["sent", "saved", "skipped", "failed"].includes(v.state) && Date.now() - v.at < 8000;
    if (!busy && !done) return el.classList.remove("on");
    const pct = v.state === "rendering" && v.pct > 0 ? ` ${Math.round(v.pct * 100)}%` : "";
    el.className = `on ${v.state}`;
    el.title = `${v.title || ""}${v.text ? ` · ${v.text}` : ""}`;
    el.innerHTML = `<span>${v.state === "rendering" ? `Rendering replay video${pct}` : v.state === "sending" ? "Sending replay video…" : v.state === "sent" ? "Replay video sent to Discord" : v.state === "saved" ? "Dan clear video saved" : v.state === "skipped" ? "Replay video too big, skipped" : "Replay video not sent"}</span>${v.state === "rendering" ? `<b><u style="width:${Math.round((v.pct || 0) * 100)}%"></u></b>` : ""}`;
    if (done) videoPill.t = setTimeout(() => el.classList.remove("on"), 8000);
  }
  if (window.desk && desk.on) desk.on("videoStatus", videoPill);
  // the click heatmap: every hit around the circle, where you clicked (the way the cursor was
  // moving points right), coloured 300 / 100 / 50
  function stdHeatSVG(size, inline) {
    const ex = st.S.exact;
    if (!ex || !ex.hits.length || !ex.radius) return "";
    const R = size / 2 - 3, c = size / 2;
    const dots = ex.hits
      .filter((h) => isFinite(h.dx) && isFinite(h.dy))
      .map((h) => {
        const x = Math.max(-1.15, Math.min(1.15, h.dx / ex.radius)), y = Math.max(-1.15, Math.min(1.15, h.dy / ex.radius));
        const j = h.j || 0;
        return `<circle cx="${(c + x * R).toFixed(1)}" cy="${(c + y * R).toFixed(1)}" r="${size > 100 ? 1.8 : 1.3}" ${inline ? `fill="${["#f2c14e", "#6fcf7c", "#b18cf5"][j] || "#f2c14e"}" fill-opacity="0.8"` : `class="hx${j}"`}/>`;
      })
      .join("");
    if (inline) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><circle cx="${c}" cy="${c}" r="${R}" fill="rgba(255,255,255,0.05)" stroke="rgba(255,255,255,0.5)" stroke-width="1.2"/><circle cx="${c}" cy="${c}" r="${R / 2}" fill="none" stroke="rgba(255,255,255,0.14)" stroke-dasharray="3 4"/><path d="M${c - 6} ${c}H${c + 6}M${c} ${c - 6}V${c + 6}" stroke="rgba(255,255,255,0.55)" stroke-width="1.2"/>${dots}</svg>`;
    return `<svg class="stdheat" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><circle cx="${c}" cy="${c}" r="${R}" class="hring"/><circle cx="${c}" cy="${c}" r="${R / 2}" class="hhalf"/><path d="M${c - 6} ${c}H${c + 6}M${c} ${c - 6}V${c + 6}" class="hcross"/>${dots}</svg>`;
  }

  // what the .osu says (StdCore does the full parse; this only needs the last object and the numbers)
  function stdMapInfo(text) {
    try {
      const part = text.split(/\[HitObjects\]/)[1] || "";
      let first = null, last = null, n = 0, style = null;
      for (const line of part.split(/\r?\n/)) {
        if (/^\s*\[/.test(line)) break;
        const f = line.split(",");
        if (f.length < 4) continue;
        const t = +f[2], type = +f[3];
        if (!isFinite(t)) continue;
        const end = type & 8 && isFinite(+f[5]) ? +f[5] : t;
        first = first == null ? t : Math.min(first, t);
        last = last == null ? end : Math.max(last, end);
        n++;
      }
      if (window.StdCore && StdCore.parse) {
        try {
          const m = StdCore.parse(text);
          if (m && m.objects && m.objects.length) last = Math.max(last || 0, ...m.objects.map((o) => o.end != null ? o.end : o.t));
          if (m && window.StdStyle) style = StdStyle.classify(m, text);
        } catch {}
      }
      return { first, last, objects: n, style };
    } catch {
      return null;
    }
  }
  const stdMean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  function stdUR(a) {
    if (a.length < 2) return null;
    const m = stdMean(a);
    return 10 * Math.sqrt(a.reduce((x, y) => x + (y - m) * (y - m), 0) / a.length);
  }
  const stdGrade = (r) => (r ? String(r).replace(/^XH$/, "SS").replace(/^X$/, "SS").replace(/^SH$/, "S") : null);
  // the play's numbers, as osu! has them (tosu v2): live while playing, the results on the results screen
  function stdScore(d) {
    if (!d || (st.stateNum !== 2 && st.stateNum !== 7)) return null;
    const S = st.S, res = st.stateNum === 7;
    const rs = d.resultsScreen;
    const rsOk = rs && rs.hits && (rs.hits["300"] || rs.hits["100"] || rs.hits["50"] || rs.hits["0"]);
    const src = res ? (!st.multiResults && rsOk ? rs : S.lastPlay || d.play) : d.play;
    if (!src || !src.hits) return null;
    const h = src.hits;
    const counts = [h["300"] || 0, h["100"] || 0, h["50"] || 0, h["0"] || 0];
    const total = counts.reduce((a, b) => a + b, 0);
    const acc = typeof src.accuracy === "number" ? src.accuracy : total ? ((300 * counts[0] + 100 * counts[1] + 50 * counts[2]) / (300 * total)) * 100 : null;
    const fromResults = src === rs;
    const maxCombo = fromResults ? src.maxCombo || 0 : src.combo ? src.combo.max || 0 : 0;
    const combo = !res && src.combo ? src.combo.current || 0 : null;
    const pp = src.pp || {};
    const errs = S.errs || [];
    const ur = !res && d.play && d.play.unstableRate > 0 ? d.play.unstableRate : S.lastUR > 0 ? S.lastUR : stdUR(errs);
    const rank = typeof src.rank === "string" ? src.rank : src.rank && src.rank.current;
    return {
      counts, total, acc, combo, maxCombo, ur, mean: stdMean(errs), errs,
      pp: { now: typeof pp.current === "number" ? pp.current : null, fc: typeof pp.fc === "number" ? pp.fc : null },
      grade: stdGrade(rank), failed: !!(S.failed || (src.failed)), results: res,
    };
  }
  // the map's own numbers from tosu (after mods)
  function stdMapStats(d) {
    const s = (d && d.beatmap && d.beatmap.stats) || {};
    const v = (x) => (x && typeof x.converted === "number" ? x.converted : x && typeof x.original === "number" ? x.original : null);
    const od = v(s.od);
    const hw = s.hitWindow || {};
    const win = hw.great > 0 && hw.ok > 0 && hw.meh > 0 ? { 300: hw.great, 100: hw.ok, 50: hw.meh } : od != null ? { 300: 80 - 6 * od, 100: 140 - 8 * od, 50: 200 - 10 * od } : { 300: 50, 100: 100, 50: 150 };
    const stars = s.stars || {};
    return { cs: v(s.cs), ar: v(s.ar), od, hp: v(s.hp), stars: typeof stars.total === "number" ? stars.total : null, liveStars: typeof stars.live === "number" ? stars.live : null, maxCombo: s.maxCombo || null, windows: win, bpm: s.bpm && s.bpm.common ? s.bpm.common : null };
  }
  const fmtMs = (m) => (m == null ? "–" : `${m > 0 ? "+" : m < 0 ? "−" : ""}${Math.abs(m).toFixed(1)}ms`);
  // recent hit errors over the 300 / 100 / 50 windows, newest brightest, and the mean as an arrow
  function stdErrBar(g, ms, small) {
    const w = ms.windows, span = w[50];
    const x = (e) => (50 + (Math.max(-span, Math.min(span, e)) / span) * 50).toFixed(2);
    const zone = (ww, cls) => `<i class="${cls}" style="left:${x(-ww)}%;width:${((ww / span) * 100).toFixed(2)}%"></i>`;
    const recent = g ? g.errs.slice(-(small ? 24 : 40)) : [];
    const ticks = recent.map((e, i) => {
      const a = Math.abs(e), cls = a <= w[300] ? "t300" : a <= w[100] ? "t100" : "t50";
      return `<u class="${cls}" style="left:${x(e)}%;opacity:${(0.25 + (0.75 * (i + 1)) / recent.length).toFixed(2)}"></u>`;
    }).join("");
    const mean = g && g.mean != null ? `<s style="left:${x(g.mean)}%"></s>` : "";
    return `<div class="sherr${small ? " small" : ""}"><div class="sherr-bar">${zone(w[50], "z50")}${zone(w[100], "z100")}${zone(w[300], "z300")}<b></b>${ticks}${mean}</div>${
      small ? "" : `<div class="sherr-lbl"><span>EARLY</span><span>±${Math.round(w[300])} / ${Math.round(w[100])} / ${Math.round(w[50])}ms</span><span>LATE</span></div>`
    }</div>`;
  }
  function stdKeysHTML(cls) {
    const k = st.S.keys || {};
    const pk = stdPerKey();
    const small = cls !== "stdtile key";
    return pk
      .filter((p, i) => i < 2 || p.n || p.hits) // the mouse buttons only once they're used
      .map((p) => {
        const b = k[p.label.toLowerCase()] || {};
        const acc = p.acc != null ? `${p.acc.toFixed(2)}%` : null;
        const title = p.exact ? "from the replay" : "estimated live";
        if (small) return `<div class="${cls}${b.isPressed ? " on" : ""}" title="${title}"><em>${p.label}</em><b>${acc || p.n}</b>${acc ? `<small>${p.n}</small>` : ""}</div>`;
        return `<div class="${cls}${b.isPressed ? " on" : ""}" title="${title}"><em>${p.label}${p.exact ? " ✓" : ""}</em><b>${acc || p.n}</b><small>${acc ? `${p.n} presses${p.mean != null ? ` · ${fmtMs(p.mean)}` : ""}` : "presses"}</small></div>`;
      })
      .join("");
  }
  function stdSplit(g) {
    return `<div class="split">${g.counts.map((c, i) => `<span class="${STD_CLS[i]}${c ? "" : " zero"}"><em>${STD_NAMES[i]}</em>${c}</span>`).join("")}</div>`;
  }
  function stdPPHTML(g, ms) {
    if (settings.showPP === false) return "";
    const n = (v) => Math.round(v).toLocaleString();
    const parts = [];
    if (g && g.pp.now != null) parts.push(`<span class="ppnow">${n(g.pp.now)}<small>pp</small></span>`);
    const rest = [];
    if (g && g.pp.fc != null) rest.push(`FC <span class="v">${n(g.pp.fc)}</span>`);
    if (ms.stars != null) rest.push(`★ <span class="v">${ms.stars.toFixed(2)}</span>`);
    if (!parts.length && !rest.length) return "";
    return `<div class="pp">${parts.join("")}<span class="pprest">${rest.join(" · ")}</span></div>`;
  }
  // the map's playstyle (StdStyle), once the map has been read
  function stdStyle() {
    const S = st.S;
    const x = S.map && S.mapFor === st.checksum ? S.map.style : null;
    return x && x.main ? { name: x.label, color: x.color } : null;
  }
  function stdMapLine(ms) {
    const f = (v) => (v == null ? "–" : +v.toFixed(1));
    const sty = stdStyle();
    const bits = [...(sty ? [styleChip(sty)] : []), `CS <span class="v">${f(ms.cs)}</span>`, `AR <span class="v">${f(ms.ar)}</span>`, `OD <span class="v">${f(ms.od)}</span>`, `HP <span class="v">${f(ms.hp)}</span>`];
    if (ms.bpm) bits.push(`<span class="v">${Math.round(ms.bpm)}</span> BPM`);
    return `<div class="stdmap">${bits.join(" · ")}</div>`;
  }
  function stdFullHTML(d, g, ms) {
    const acc = g && g.acc != null ? `${fmtAcc(g.acc)}%` : "–";
    const left = `<div class="hand left"><span class="label">ACCURACY</span><b>${acc}</b>${g && settings.judgements !== false ? stdSplit(g) : ""}</div>`;
    const comboNow = g ? (g.combo != null ? g.combo : g.maxCombo) : null;
    const right = `<div class="hand right"><span class="label">${g && g.results ? "MAX COMBO" : "COMBO"}</span><b>${comboNow != null ? `${comboNow.toLocaleString()}x` : "–"}</b>${g ? `<div class="split"><span class="jmax"><em>MAX</em>${g.maxCombo.toLocaleString()}${ms.maxCombo ? ` / ${ms.maxCombo.toLocaleString()}` : ""}x</span></div>` : ms.maxCombo ? `<div class="split"><span class="jmax"><em>MAP</em>${ms.maxCombo.toLocaleString()}x</span></div>` : ""}</div>`;
    const grade = g && g.results && g.grade ? `<div class="stdgrade g-${esc(g.grade.toLowerCase())}">${esc(g.grade)}</div>` : "";
    const mid = `<div class="mid">${songLine(d)}${grade}${stdPPHTML(g, ms)}${stdMapLine(ms)}${pbHTML()}${multiHTML(d)}${pausesHTML()}${sessionHTML()}</div>`;
    const stats = g
      ? `<div class="stdrow"><div class="stdtile"><em>UR</em><b>${g.ur != null ? g.ur.toFixed(1) : "–"}</b></div><div class="stdtile"><em>MEAN</em><b>${fmtMs(g.mean)}</b><small>${g.mean == null ? "" : g.mean < -0.5 ? "early" : g.mean > 0.5 ? "late" : "on time"}</small></div>${stdKeysHTML("stdtile key")}${g.results && st.S.exact ? `<div class="stdtile heat">${stdHeatSVG(120)}</div>` : ""}</div>${stdErrBar(g, ms)}`
      : "";
    return `<div class="stdview"><div class="hands">${left}${mid}${right}</div>${stats}</div>`;
  }
  function stdCardHTML(d, g, ms) {
    const bm = (d && d.beatmap) || {};
    const who = playerName(d);
    const state = st.stateNum === 7 ? "Results" : st.stateNum === 2 ? "Playing" : st.stateNum === 5 ? "Song select" : "";
    const client = st.lazer ? "osu!lazer" : "osu!";
    const m = st.danMods || {};
    const sub = [bm.artist, bm.version, m.list && m.list.length ? `+${m.list.join(" ")}` : ""].filter(Boolean).map(esc).join(" · ");
    const f = (v) => (v == null ? "–" : +v.toFixed(1));
    const grade = g && g.results && g.grade ? `<div class="kc-dan"><span class="kc-grade g-${esc(g.grade.toLowerCase())}">${esc(g.grade)}</span><small>GRADE</small></div>` : "";
    const hand = (label, val, side) => `<div class="kc-hand ${side}"><small>${label}</small><b>${val}</b></div>`;
    const comboNow = g ? (g.combo != null ? g.combo : g.maxCombo) : null;
    const cols = g ? g.counts.map((c, i) => `<div class="kc-col"><b>${c}</b><small class="s-${STD_CLS[i]}"><em>${STD_NAMES[i]}</em></small></div>`).join("") : "";
    return `<div class="kcard std">
      <div class="kc-top"><span class="kc-client">${client}</span>${state ? `<span class="kc-state">${state}${who ? ` as <b>${esc(who)}</b>` : ""}</span>` : ""}</div>
      ${settings.title && bm.title ? `<div class="kc-title">${esc(bm.title)}</div>` : ""}
      ${sub ? `<div class="kc-sub">${sub}</div>` : ""}
      <div class="kc-mid"><div class="kc-skill">${styleChip(stdStyle())}<div class="kc-stdmap">CS ${f(ms.cs)} · AR ${f(ms.ar)} · OD ${f(ms.od)}</div>${g ? `<div class="kc-stdmap">UR <b>${g.ur != null ? g.ur.toFixed(0) : "–"}</b> · ${fmtMs(g.mean)}</div>` : ""}</div>
        <div class="kc-msd"><b>${ms.stars != null ? ms.stars.toFixed(2) : "–"}</b><small>STARS</small></div>${grade}</div>
      <div class="kc-hands">${hand("ACCURACY", g && g.acc != null ? `${fmtAcc(g.acc)}%` : "–", "left")}${settings.showPP !== false ? hand(g && g.pp.fc != null && !g.results ? `PP · FC ${Math.round(g.pp.fc)}` : "PP", g && g.pp.now != null ? Math.round(g.pp.now).toLocaleString() : "–", "right") : ""}</div>
      ${g ? `<div class="kc-cols">${cols}<div class="kc-col"><b>${(comboNow || 0).toLocaleString()}x</b><small>${g.results ? "MAX" : `MAX ${g.maxCombo}`}</small></div></div>${stdErrBar(g, ms, true)}<div class="kc-keys">${stdKeysHTML("kc-key")}</div>${g.results && st.S.exact ? `<div class="kc-heat">${stdHeatSVG(96)}</div>` : ""}` : ""}
    </div>`;
  }
  function drawStd(d) {
    const g = stdScore(d), ms = stdMapStats(d);
    st.lastKind = "osu";
    st.lastStd = { d, g, ms };
    return setHTML(settings.look === "card" ? stdCardHTML(d, g, ms) : stdFullHTML(d, g, ms));
  }
  async function recordStdPlay(endedAt) {
    if (!IS_MAIN_VIEW || !window.desk || !desk.historyAdd) return;
    try {
      if (st.playEndedAt !== endedAt || st.stateNum !== 7 || !st.stdMode) return;
      const d = st.v2, g = stdScore(d), ms = stdMapStats(d);
      if (!g || !g.total) return;
      const bm = (d && d.beatmap) || {};
      const m = st.danMods || {};
      const rec = {
        at: endedAt,
        mode: "osu",
        checksum: st.checksum,
        id: +bm.id || null,
        set: +bm.set || null,
        title: bm.title || "",
        artist: bm.artist || "",
        version: bm.version || "",
        creator: bm.mapper || "",
        mods: (m.list || []).join(" "),
        rate: m.rate || 1,
        acc: g.acc,
        stableAcc: g.acc, // personal bests are judged on this (history.js)
        counts: g.counts,
        maxCombo: g.maxCombo,
        pp: g.pp.now,
        stars: ms.stars,
        ur: g.ur != null ? Math.round(g.ur * 100) / 100 : null,
        grade: g.grade,
        failed: false,
        pauses: st.pauses ? st.pauses.count : 0,
      };
      if (stdStyle()) rec.style = stdStyle().name; // the map's playstyle (StdStyle)
      const r = await desk.historyAdd(rec);
      st.pbResult = { at: endedAt, info: r.pb };
      st.session = r.session;
      st.bestFor = null;
      st.dirty = true;
      st.S.savedAt = Math.round(endedAt);
      // stable: the replay in Data\r, or F2 to save one when osu! didn't keep it. lazer keeps its own
      if (!r.dup && !st.lazer && desk.stdSaveReplay) {
        const at = Math.round(endedAt);
        setTimeout(() => st.S.savedAt === at && st.S.exactAt !== at && desk.stdSaveReplay(at).catch(() => {}), 2500);
      }
      if (!r.dup && desk.playSave) await desk.playSave(endedAt, { v: 1, mode: "osu", rate: rec.rate, mods: rec.mods, cs: ms.cs, ar: ms.ar, od: ms.od, hitErrors: g.errs.map((e) => Math.round(e * 100) / 100) });
    } catch (e) {
      console.warn("couldn't save the std play", e);
    }
  }
  function stdBannerData() {
    const x = st.lastStd;
    if (!x) return null;
    const { d, g, ms } = x;
    const bm = (d && d.beatmap) || {};
    const m = st.danMods || {};
    return {
      mode: "osu",
      names: STD_NAMES,
      title: bm.title || "osu!",
      artist: bm.artist || "",
      mapper: bm.mapper || "",
      version: bm.version || "",
      loved: mapStatus(d) === "loved",
      newPB: (() => { const p = st.stateNum === 7 && pbNow(); const r = p && p.result; return r && r.isNew && !r.first ? r.delta : null; })(),
      mods: (m.list || []).join(" "),
      rate: m.rate || 1,
      bg: st.checksum && st.checksum !== "demo" ? `http://${HOST}/files/beatmap/background?cs=${encodeURIComponent(st.checksum)}` : null,
      overall: g ? { acc: g.acc, counts: g.counts } : null,
      grade: g ? g.grade : null,
      combo: g ? { max: g.maxCombo, of: ms.maxCombo } : null,
      ur: g ? g.ur : null,
      mean: g ? g.mean : null,
      stats: { cs: ms.cs, ar: ms.ar, od: ms.od, hp: ms.hp },
      style: stdStyle(),
      keys: stdPerKey().filter((p, i) => i < 2 || p.n || p.hits).map((p) => ({ label: p.label, n: p.n, acc: p.acc, hits: p.hits, exact: p.exact })),
      heat: st.S.exact ? stdHeatSVG(110, true) : null,
      pauses: settings.showPauses !== false ? pauseInfo() : null,
      multi: multiStandings(d),
      pp: settings.showPP !== false ? { now: g ? g.pp.now : null, fc: g ? g.pp.fc : null, stars: ms.stars } : null,
      player: playerName(d),
      hands: [],
      fingers: [],
      date: new Date().toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }),
    };
  }
  function stdDiscordFields() {
    const x = st.lastStd;
    const { d, g, ms } = x;
    const bm = (d && d.beatmap) || {};
    const m = st.danMods || {};
    const modList = (m.list || []).join(" ");
    const at = Math.floor((st.playEndedAt || Date.now()) / 1000);
    const id = +bm.id, set = +bm.set;
    const url = id > 0 ? (set > 0 ? `https://osu.ppy.sh/beatmapsets/${set}#osu/${id}` : `https://osu.ppy.sh/b/${id}`) : "";
    const f = {
      title: url && settings.discordLink !== false ? `[${md(bm.title || "")}](<${url}>)` : md(bm.title || ""),
      url, artist: md(bm.artist || ""), diff: md(bm.version || ""), status: mapStatus(d), loved: mapStatus(d) === "loved" ? "♥ Loved" : "", cleared: "",
      pb: (() => { const p = st.stateNum === 7 && pbNow(); const r = p && p.result; return r && r.isNew && !r.first ? `🏆 New PB (+${r.delta.toFixed(2)}%)` : ""; })(),
      mapper: md(bm.mapper || ""), keys: "", mods: modList ? `+${modList}` : "", rate: m.rate && m.rate !== 1 ? `${m.rate}x` : "",
      player: md(playerName(d)), acc: g ? `${fmtAcc(g.acc)}%` : "", grade: g && g.grade ? g.grade : "",
      pp: g && g.pp.now != null ? `${Math.round(g.pp.now)}pp` : "", fc: g && g.pp.fc != null ? `${Math.round(g.pp.fc)}pp` : "", ss: "",
      stars: ms.stars != null ? `${ms.stars.toFixed(2)}★` : "", style: stdStyle() ? md(stdStyle().name) : "", dan: "", msd: "", lns: "", lnratio: "", patterns: "", lnrelease: "", lnleft: "", lnright: "", lnfingers: "", ratio: "", left: "", right: "",
      pauses: settings.showPauses !== false && pauseInfo() ? pauseInfo().text : "",
      multi: (() => { const mm = multiStandings(d); return mm ? `${mm.text} — ${mm.others.slice(0, 10).map((p) => `${p.place}. ${md(p.name)} ${p.score.toLocaleString("en-US")}${p.accuracy != null ? ` (${p.accuracy.toFixed(2)}%)` : ""}`).join(" · ")}` : ""; })(),
      combo: g ? `${g.maxCombo}x${ms.maxCombo ? `/${ms.maxCombo}x` : ""}` : "",
      ur: g && g.ur != null ? `UR ${g.ur.toFixed(1)}` : "",
      ping: pingText(), datetime: `<t:${at}:F>`, date: `<t:${at}:D>`, time: `<t:${at}:t>`, ago: `<t:${at}:R>`,
    };
    ["marv", "perf", "great", "good", "bad"].forEach((n) => (f[n] = ""));
    f.miss = g ? String(g.counts[3]) : "";
    f.judgements = g ? g.counts.map((c, i) => `${STD_NAMES[i]} ${c}`).join(" / ") : "";
    return f;
  }
  function stdDiscordText() {
    if (!st.lastStd) return "";
    const f = stdDiscordFields();
    let tpl = userTemplate();
    if (!/\{stars\}/.test(tpl)) tpl = tpl.replace(/\{pp\}/, "{pp} · {stars}");
    if (f.style && !/\{style\}/.test(tpl)) tpl = tpl.replace(/\{stars\}/, "{stars} · {style}");
    if (!/\{combo\}/.test(tpl)) tpl = /\{acc\}[^\n]*/.test(tpl) ? tpl.replace(/(\{acc\}[^\n]*)/, "$1\n{judgements} · {combo} · {ur}") : tpl + "\n{judgements} · {combo} · {ur}";
    if (settings.showPauses !== false && !/\{pauses\}/.test(tpl)) tpl += "\nPaused: {pauses}";
    if (f.loved && !/\{(loved|status)\}/.test(tpl)) tpl = tpl.replace(/^([^\n]*)/, "$1 · {loved}");
    if (f.multi && !/\{multi\}/.test(tpl)) tpl += "\nMulti: {multi}";
    if (f.pb && !/\{pb\}/.test(tpl)) tpl = tpl.replace(/^([^\n]*)/, "$1 · {pb}");
    return fillTemplate(tpl, f);
  }
  function stdSummaryText() {
    const x = st.lastStd;
    if (!x) return "";
    const { d, g, ms } = x;
    const bm = (d && d.beatmap) || {};
    const mods = ((st.danMods && st.danMods.list) || []).join(" ");
    const lines = [`${bm.artist ? bm.artist + " - " : ""}${bm.title || "osu!"}${bm.version ? ` [${bm.version}]` : ""}${mods ? ` +${mods}` : ""}`];
    if (g) {
      lines.push(`${g.grade ? g.grade + " · " : ""}${fmtAcc(g.acc)}% · ${g.counts.map((c, i) => `${STD_NAMES[i]} ${c}`).join(" / ")} · ${g.maxCombo}x${ms.maxCombo ? `/${ms.maxCombo}x` : ""}`);
      lines.push([g.pp.now != null ? `${Math.round(g.pp.now)}pp` : "", g.pp.fc != null ? `FC ${Math.round(g.pp.fc)}pp` : "", ms.stars != null ? `${ms.stars.toFixed(2)}★` : "", g.ur != null ? `UR ${g.ur.toFixed(1)}` : "", g.mean != null ? `mean ${fmtMs(g.mean)}` : ""].filter(Boolean).join(" · "));
    }
    lines.push("Kits Rhythm Game Tools");
    return lines.join("\n");
  }

  // ---- start ----
  window.MF = {
    summaryText,
    bannerData,
    discordText,
    discordPreview,
    defaultTemplate: DEFAULT_TEMPLATE,
    // for the automatic Discord post: wait (up to 6 s) for the exact lazer accuracy from the replay
    // main asks before pressing F2: still on this standard play's results screen?
    onResultsOf(at) {
      return st.stateNum === 7 && !!st.stdMode && st.S.savedAt === at && st.S.exactAt !== at;
    },
    async whenResultsReady() {
      const t0 = Date.now();
      while (Date.now() - t0 < 9500) {
        const needLazer = st.lastKind !== "osu" && settings.lazerAcc && !st.lazerExact;
        // standard on stable: the replay's exact per-key numbers and heatmap, a few seconds after
        const needStd = st.lastKind === "osu" && !st.lazer && st.S.savedAt && st.S.exactAt !== st.S.savedAt && Date.now() - t0 < 9000;
        if (!needLazer && !needStd) return;
        await new Promise((r) => setTimeout(r, 250));
      }
    },
    lastAcc() {
      if (st.lastKind === "osu") {
        const g = st.lastStd && st.lastStd.g;
        return g ? g.acc : null;
      }
      const x = st.lastDrawn;
      const g = x && gameScore(x.d);
      return g ? g.acc : null;
    },
    applySettings(v) {
      applySettings(v);
    },
    setTosuState(t) {
      tosuState = { ...tosuState, ...t };
      st.dirty = true;
    },
    setDownload(p) {
      tosuState = { ...tosuState, code: "downloading", progress: p };
      st.dirty = true;
    },
    start(host) {
      HOST = host || HOST;
      if (demo) return runDemo();
      connect("/websocket/v2", onV2, null, () => {
        st.connected = false;
        st.dirty = true;
      });
      connect("/websocket/v2/precise", onPrecise);
      draw();
    },
    isDemo: demo,
    editLayout: () => LAY.open(),
  };
  layoutEditorSetup();
  frame();
})();
