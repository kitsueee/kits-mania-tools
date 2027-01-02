// What kind of osu!standard map this is ("Jumps", "Streams", "Tech", ...), from the map alone.
// classify(map, text) takes a StdCore.parse() map (objects with kind circle/slider/spinner, t, end,
// x, y, endXY, slides, duration; radius, ar) and, when given, the .osu text for its red lines (the
// beat length). It measures every step from one object to the next:
//   gap      time from the previous object's start, in beats of the red line in force
//   dist     distance from where the previous object ended (a slider's end) to this one, in radii
//   angle    the turn at the previous object (180 = straight on, 0 = straight back)
// and from those:
//   jumps      steps at 1/2 beat or slower (and under ~0.75 beats) spaced >= 2.6 radii (1.3 circles)
//   streams    runs of >= 8 objects 1/4 beat (or faster) apart with small spacing
//   bursts     runs of 3-7 such objects ("deathstreams" when the runs are long and many)
//   spaced     stream runs spaced 1.4-3 radii; alt: 1/4 steps spaced more than 3 radii
//   tech       rhythm changes, 1/3 / 1/6 snaps, short (kick) sliders, repeat sliders, changing
//              slider velocity
//   sliders    share of the map's objects (and time) that are sliders
//   speed      1/2 steps faster than 120 ms (250 BPM jumps), or streams faster than 85 ms
//   reading    AR 8 or lower with many objects on screen at once
//   finger     doubles and triples at 1/4 between 1/2 notes (finger control)
// Each style gets a score (the share of the map's steps it covers, weighted), the highest is the
// main style, a second one is named when it's close enough, and "Mixed" when nothing stands out.
// returns { main, second, label, scores, features }.
(function (root) {
  "use strict";

  function redLines(text) {
    const out = [];
    if (!text) return out;
    const sec = /\[TimingPoints\]([\s\S]*?)(?:\r?\n\[|$)/.exec(text);
    if (!sec) return out;
    for (const line of sec[1].split(/\r?\n/)) {
      const f = line.split(",");
      if (f.length < 2) continue;
      const t = +f[0], b = +f[1];
      if (!isFinite(t) || !isFinite(b) || b <= 0) continue;
      if (f.length > 6 && f[6].trim() === "0") continue;
      out.push({ t, b });
    }
    out.sort((a, c) => a.t - c.t);
    return out;
  }
  // the beat for each object (red lines are in time order, objects too)
  function beatsFor(objs, reds) {
    const out = new Float64Array(objs.length);
    let k = 0;
    if (!reds.length) {
      // no timing (shouldn't happen): take the most common short gap as a 1/2 beat
      const counts = new Map();
      for (let i = 1; i < objs.length; i++) { const g = Math.round(objs[i].t - objs[i - 1].t); if (g > 30 && g < 600) counts.set(g, (counts.get(g) || 0) + 1); }
      let best = 250, bn = 0;
      for (const [g, n] of counts) if (n > bn) { bn = n; best = g; }
      out.fill(best * 2);
      return out;
    }
    for (let i = 0; i < objs.length; i++) {
      while (k + 1 < reds.length && reds[k + 1].t <= objs[i].t + 2) k++;
      out[i] = Math.min(3000, Math.max(120, reds[k].b));
    }
    return out;
  }
  const near = (g, v, tol) => Math.abs(g - v) <= tol;
  const round = (v, n) => Math.round(v * 10 ** n) / 10 ** n;

  const NAMES = {
    jumps: "Jumps", streams: "Streams", deathstreams: "Deathstreams", bursts: "Bursts", spaced: "Spaced streams",
    alt: "Alt", tech: "Tech", sliders: "Slider-heavy", speed: "Speed", reading: "Reading", finger: "Finger control",
  };
  const COLORS = {
    Jumps: "#f07474", Streams: "#8f6bd8", Deathstreams: "#b05ad8", Bursts: "#a08be8", "Spaced streams": "#c17ae0", "Spaced deathstreams": "#c17ae0",
    Alt: "#e08a5a", Tech: "#83cf6b", "Slider-heavy": "#46c7b8", Speed: "#5ab2f2", Reading: "#e6c14c", "Finger control": "#ec6a9c",
    "Flow aim": "#f59a9a", "Sharp aim": "#e05454", Mixed: "#9aa3b5", "Low AR": "#e6c14c",
  };

  function classify(map, text) {
    const objs = ((map && map.objects) || []).filter((o) => o.kind !== "spinner");
    const n = objs.length;
    const empty = { main: "Mixed", second: null, label: "Mixed", scores: {}, features: { objects: n } };
    if (n < 20) return empty;
    const R = map.radius > 0 ? map.radius : 36.48;
    const beats = beatsFor(objs, redLines(text));
    const steps = n - 1;
    const gap = new Float64Array(n), dist = new Float64Array(n), ms = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      const a = objs[i - 1], b = objs[i];
      ms[i] = b.t - a.t;
      gap[i] = ms[i] / beats[i];
      const e = a.kind === "slider" && a.endXY ? a.endXY : [a.x, a.y];
      dist[i] = Math.hypot(b.x - e[0], b.y - e[1]) / R;
    }
    // runs of 1/4 (or faster) steps between circles (a slider inside a burst ends it unless it's a kick slider)
    const fast = (i) => gap[i] > 0.02 && gap[i] <= 0.3 && ms[i] < 190 && (objs[i - 1].kind === "circle" || objs[i - 1].end - objs[i - 1].t <= ms[i] + 2);
    let streamSteps = 0, burstSteps = 0, longRuns = 0, runs = 0, spacedSteps = 0, altSteps = 0, doubles = 0, fastStreamSteps = 0, deathSteps = 0;
    let runStart = -1;
    const runLens = [];
    const endRun = (to) => {
      if (runStart < 0) return;
      const len = to - runStart + 1; // objects in the run
      const stepsIn = len - 1;
      let dsum = 0, ds = 0, far = 0, msum = 0;
      for (let j = runStart + 1; j <= to; j++) { dsum += dist[j]; msum += ms[j]; if (dist[j] > 3) far++; ds++; }
      const md = dsum / ds, mms = msum / ds;
      runLens.push(len);
      if (len <= 3) doubles += stepsIn;
      else if (far / ds > 0.5) altSteps += stepsIn;
      else if (len >= 8) {
        runs++;
        if (md > 1.4) spacedSteps += stepsIn; else streamSteps += stepsIn;
        if (len >= 32) { longRuns++; deathSteps += stepsIn; }
        if (mms < 66) fastStreamSteps += stepsIn;
      } else burstSteps += stepsIn;
      runStart = -1;
    };
    for (let i = 1; i < n; i++) {
      if (fast(i)) { if (runStart < 0) runStart = i - 1; }
      else endRun(i - 1);
    }
    endRun(n - 1);

    // jumps: 1/2-ish steps spaced apart, and the angles along chains of them
    let jumpSteps = 0, jumpDist = 0, fastJumps = 0, halfSteps = 0, sharp = 0, flow = 0, angles = 0;
    for (let i = 1; i < n; i++) {
      const g = gap[i];
      if (g < 0.38 || g > 0.8) continue;
      const a = objs[i - 1];
      // the step from a slider's end: only when the slider is short (otherwise it's slider play)
      const from = a.kind === "circle" || a.end - a.t <= 0.3 * beats[i];
      if (!from) continue;
      halfSteps++;
      if (dist[i] >= 2.6) {
        jumpSteps++; jumpDist += dist[i];
        if (ms[i] < 120) fastJumps++;
        if (i >= 2 && dist[i - 1] >= 2.6 && gap[i - 1] >= 0.38 && gap[i - 1] <= 0.8) {
          const p = objs[i - 2], q = objs[i - 1], r = objs[i];
          const v1x = p.x - q.x, v1y = p.y - q.y, v2x = r.x - q.x, v2y = r.y - q.y;
          const l = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
          if (l > 0) {
            const ang = (Math.acos(Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / l))) * 180) / Math.PI;
            angles++;
            if (ang < 65) sharp++; else if (ang > 110) flow++;
          }
        }
      }
    }

    // tech: how often the rhythm changes, odd snaps, kick sliders, repeats, slider velocity changes
    let changes = 0, odd = 0, kicks = 0, repeats = 0, sliders = 0, sliderTime = 0, svs = [];
    const snapOf = (g) => (near(g, 0.25, 0.03) ? 4 : near(g, 0.5, 0.04) ? 2 : near(g, 1, 0.05) ? 1 : near(g, 0.75, 0.04) ? 43 : near(g, 1 / 3, 0.03) || near(g, 2 / 3, 0.03) ? 3 : near(g, 1 / 6, 0.02) ? 6 : near(g, 0.125, 0.02) ? 8 : g > 1.05 ? 0 : 9);
    let prevSnap = -1;
    for (let i = 1; i < n; i++) {
      const s = snapOf(gap[i]);
      if (s === 3 || s === 6 || s === 9) odd++;
      if (prevSnap >= 0 && s !== prevSnap && s !== 0 && prevSnap !== 0) changes++;
      prevSnap = s;
    }
    let total = objs[n - 1].end - objs[0].t || 1;
    for (let i = 0; i < n; i++) {
      const o = objs[i];
      if (o.kind !== "slider") continue;
      sliders++;
      sliderTime += o.end - o.t;
      const bt = beats[i];
      if (o.end - o.t <= 0.3 * bt && o.slides === 1) kicks++;
      if (o.slides > 1) repeats++;
      if (o.duration > 0 && o.length > 0) svs.push(o.length / o.duration / (100 / bt)); // px per beat / 100 = SV x multiplier
    }
    let svSpread = 0;
    if (svs.length > 5) {
      svs.sort((a, b) => a - b);
      const lo = svs[Math.floor(svs.length * 0.1)], hi = svs[Math.floor(svs.length * 0.9)];
      svSpread = lo > 0 ? Math.log2(hi / lo) : 0;
    }

    // reading: objects on screen at once (approach time over the average step), at low AR
    let onScreen = 0;
    { let j = 0, sum = 0; for (let i = 0; i < n; i++) { while (objs[j].t < objs[i].t - map.preempt) j++; sum += i - j + 1; } onScreen = sum / n; }
    const ar = map.ar != null ? map.ar : 9;

    const sh = (x) => x / steps;
    const f = {
      objects: n, radius: round(R, 1), ar: round(ar, 1),
      bpm: Math.round(60000 / median(Array.from(beats))),
      jump: round(sh(jumpSteps), 3), jumpDist: jumpSteps ? round(jumpDist / jumpSteps, 2) : 0, fastJump: round(sh(fastJumps), 3), half: round(sh(halfSteps), 3),
      sharp: angles ? round(sharp / angles, 2) : 0, flow: angles ? round(flow / angles, 2) : 0,
      stream: round(sh(streamSteps), 3), spaced: round(sh(spacedSteps), 3), burst: round(sh(burstSteps), 3), alt: round(sh(altSteps), 3), doubles: round(sh(doubles), 3),
      death: round(sh(deathSteps), 3), fastStream: round(sh(fastStreamSteps), 3), runs, longRuns,
      maxRun: runLens.length ? Math.max(...runLens) : 0,
      changes: round(sh(changes), 3), odd: round(sh(odd), 3), kick: round(kicks / n, 3), repeat: round(repeats / n, 3),
      slider: round(sliders / n, 3), sliderTime: round(sliderTime / total, 3), svSpread: round(svSpread, 2), onScreen: round(onScreen, 1),
    };

    // scores, each roughly "share of the map that plays like this"
    const s = {};
    s.jumps = f.jump * (f.jumpDist > 4 ? 1.1 : 1);
    s.streams = f.stream; // spaced streams are scored on their own
    s.deathstreams = f.death >= 0.2 && f.death >= 0.5 * (f.stream + f.spaced) ? (f.stream + f.spaced) * 1.05 : 0;
    s.bursts = f.burst * 1.2;
    s.spaced = f.spaced;
    s.alt = f.alt * 1.5;
    s.tech = Math.max(0, (f.changes - 0.3) * 1.2) + f.odd * 1.5 + f.kick * 1.5 + Math.min(0.15, f.svSpread * 0.12) + f.repeat * 0.5;
    s.sliders = f.slider > 0.55 && f.sliderTime > 0.4 ? f.slider * 0.8 : 0;
    s.speed = f.fastJump * 1.2 + f.fastStream * 1;
    s.reading = ar <= 8.3 && f.onScreen >= 5 ? Math.min(0.6, (f.onScreen - 4) * 0.08) : 0;
    s.finger = f.doubles > 0.08 ? f.doubles * 1.2 : 0;
    for (const k in s) s[k] = round(s[k], 3);

    const ranked = Object.keys(s).filter((k) => s[k] > 0).sort((a, b) => s[b] - s[a]);
    let main = "Mixed", second = null;
    const top = ranked[0], nxt = ranked[1];
    if (top && s[top] >= 0.15) {
      // nothing dominates: three or more styles about as strong as the top one, none of them large
      const close = ranked.filter((k) => s[k] >= 0.8 * s[top]).length;
      if (close >= 3 && s[top] < 0.35) main = "Mixed";
      else {
        main = NAMES[top];
        // the second style: close enough, and not just a kind of the first (deathstreams are streams)
        const family = { deathstreams: ["streams", "spaced", "speed"], streams: ["deathstreams", "speed"], spaced: ["deathstreams", "speed"], speed: [] };
        const alt = ranked.slice(1).find((k) => !(family[top] || []).includes(k));
        if (alt && s[alt] >= 0.12 && s[alt] >= 0.45 * s[top]) second = NAMES[alt];
        // a deathstream map that is spaced says so
        if (top === "deathstreams" && f.spaced > f.stream) main = "Spaced deathstreams";
      }
      // jumps that mostly flow (wide curves rather than back and forth) are flow aim;
      // sharp angles are what jump maps are, so those stay "Jumps"
      if (main === "Jumps" && angles >= 40 && f.flow >= 0.5) main = "Flow aim";
      if (second === "Jumps" && angles >= 40 && f.flow >= 0.5) second = "Flow aim";
      if (main === "Reading") main = "Low AR";
      if (second === "Reading") second = "Low AR";
    }
    if (second === main) second = null;
    const label = second ? `${main} / ${second}` : main;
    return { main, second, label, color: COLORS[main] || COLORS.Mixed, scores: s, features: f };
  }
  function median(a) {
    if (!a.length) return 500;
    const b = a.slice().sort((x, y) => x - y);
    return b[Math.floor(b.length / 2)];
  }

  // parse + classify from the .osu text, remembered per checksum (or per text when there is none)
  const cache = new Map();
  function fromText(text, key, StdCore) {
    const SC = StdCore || root.StdCore || (typeof require === "function" ? safeRequire() : null);
    if (!text || !SC) return null;
    const k = key || null;
    if (k && cache.has(k)) return cache.get(k);
    let r = null;
    try { const m = SC.parse(text); r = m ? classify(m, text) : null; } catch { r = null; }
    if (k) { cache.set(k, r); if (cache.size > 5000) cache.delete(cache.keys().next().value); }
    return r;
  }
  function safeRequire() { try { return require("./stdcore.js"); } catch { return null; } }

  // what fromText() already worked out for this checksum (undefined when it hasn't seen it)
  const cached = (key) => (cache.has(key) ? cache.get(key) : undefined);
  const api = { classify, fromText, cached, colorOf: (name) => COLORS[name] || COLORS.Mixed, NAMES };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.StdStyle = api;
})(typeof window !== "undefined" ? window : globalThis);
