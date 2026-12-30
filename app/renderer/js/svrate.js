// How hard a map's SV (scroll speed changes) is to read, from its .osu file alone.
// In osu!mania the notes fall at (BPM / main BPM) x SV, where SV comes from the green lines.
// What makes SV hard is the speed changing while notes are on screen, so for every note this looks
// at the speeds during the time it is falling (the time it takes to cross the playfield at the
// map's normal speed) and measures how uneven they are. Then, weighted by how many notes are on
// screen at the moment:
//   swing     how far apart the fastest and slowest speeds were while the note fell (in octaves)
//   teleports moments far faster than normal (notes jump down the screen)
//   stops     moments far slower than normal (notes stand still, then rush)
//   stutter   speeds flipping back and forth within half a beat
// The result is a number from 0 (no SV) up, shown dan-style: "SV 4", "SV 7+", and "SV Master" from 10.
// Checked against Teikonoko's 4K SV Dan Courses: Basic comes out about SV 2, SV Master about SV 9-10,
// and maps with no green lines at 0.
(function (root) {
  const FALL = 500; // ms a note takes to cross the playfield at the map's normal speed

  function timing(text) {
    const sec = /\[TimingPoints\]([\s\S]*?)(?:\r?\n\s*\r?\n|\r?\n\[|$)/.exec(text);
    const pts = [];
    if (!sec) return pts;
    for (const line of sec[1].split(/\r?\n/)) {
      const f = line.split(",");
      if (f.length < 2) continue;
      const t = +f[0], b = +f[1];
      if (!isFinite(t) || !isFinite(b)) continue;
      const red = f.length > 6 ? f[6].trim() === "1" : b > 0;
      pts.push({ t, b, red: red && b > 0 });
    }
    // red lines first when two share a time, as osu! does
    pts.sort((x, y) => x.t - y.t || (y.red ? 1 : 0) - (x.red ? 1 : 0));
    return pts;
  }

  function noteTimes(text) {
    const sec = /\[HitObjects\]([\s\S]*)$/.exec(text);
    const out = [];
    if (!sec) return out;
    for (const line of sec[1].split(/\r?\n/)) {
      const f = line.split(",");
      if (f.length < 4) continue;
      const t = +f[2];
      if (isFinite(t)) out.push(t);
    }
    return out.sort((a, b) => a - b);
  }

  // the speed in steps: [{t, v}] where v = BPM/main BPM x SV
  function speeds(pts, last) {
    const reds = pts.filter((p) => p.red);
    if (!reds.length) return { steps: [{ t: -Infinity, v: 1 }], beat: 500 };
    // the main BPM: the one that lasts longest
    const dur = new Map();
    reds.forEach((r, i) => {
      const end = i + 1 < reds.length ? reds[i + 1].t : Math.max(last, r.t);
      const k = Math.round(r.b * 1000) / 1000;
      dur.set(k, (dur.get(k) || 0) + Math.max(0, end - r.t));
    });
    let main = reds[0].b, best = -1;
    for (const [k, d] of dur) if (d > best) (best = d), (main = k);
    const steps = [];
    let beat = reds[0].b, sv = 1;
    for (const p of pts) {
      if (p.red) (beat = p.b), (sv = 1);
      else sv = Math.max(0.01, Math.min(10, -100 / p.b));
      const v = (main / beat) * sv;
      if (steps.length && steps[steps.length - 1].t === p.t) steps[steps.length - 1].v = v;
      else steps.push({ t: p.t, v });
    }
    if (steps[0].t > -Infinity) steps.unshift({ t: -Infinity, v: (main / reds[0].b) });
    return { steps, beat: main };
  }

  function rate(text) {
    const notes = noteTimes(text);
    if (notes.length < 20) return null;
    const last = notes[notes.length - 1];
    const sp = speeds(timing(text), last);
    const steps = sp.steps;
    const halfBeat = Math.max(60, sp.beat / 2);
    // the speed at a time, walking forward
    let si = 0;
    const at = (t) => {
      while (si + 1 < steps.length && steps[si + 1].t <= t) si++;
      while (si > 0 && steps[si].t > t) si--;
      return steps[si].v;
    };
    // the normal speed: the one most notes are hit at (a map can be all at 0.8x and still be easy)
    const hist = new Map();
    for (const t of notes) {
      const k = Math.round(Math.log2(Math.max(0.01, at(t))) * 8);
      hist.set(k, (hist.get(k) || 0) + 1);
    }
    let base = 0, bc = -1;
    for (const [k, c] of hist) if (c > bc) (bc = c), (base = k);
    const norm = 2 ** (base / 8);

    let sum = 0, wsum = 0, tele = 0, stop = 0, stut = 0, hard = 0;
    const per = [];
    let j0 = 0;
    for (let i = 0; i < notes.length; i++) {
      const t = notes[i];
      // notes on screen around now: how busy the reading is (1 at about 8 notes per fall time)
      while (notes[j0] < t - FALL) j0++;
      const busy = Math.min(2, Math.max(0.35, (i - j0 + 1) / 8));
      // walk back from the hit until the note has travelled one playfield at the normal speed
      let dist = 0, tt = t, lo = Infinity, hi = 0, flips = 0, prev = null, k = steps.length - 1;
      while (k > 0 && steps[k].t > t) k--;
      let guard = 0;
      while (dist < FALL && guard++ < 400) {
        const v = steps[k].v / norm;
        const segStart = Math.max(steps[k].t, t - FALL * 4);
        const len = tt - segStart;
        const need = (FALL - dist) / Math.max(0.01, v);
        const used = Math.min(len, need);
        if (used > 8) {
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
          if (prev != null && Math.abs(Math.log2(v / prev)) > 0.5 && used < halfBeat) flips++;
          prev = v;
        }
        dist += used * v;
        tt -= used;
        if (used >= len) {
          if (k === 0 || segStart <= t - FALL * 4) break;
          k--;
        }
      }
      if (!isFinite(lo)) lo = hi = 1;
      const swing = Math.min(4, Math.log2(Math.max(hi, 1e-3) / Math.max(lo, 1e-3)));
      const vHit = at(t) / norm;
      const isTele = hi >= 3 ? 1 : 0, isStop = lo <= 0.3 ? 1 : 0;
      const d = swing + 0.6 * Math.min(3, Math.abs(Math.log2(Math.max(vHit, 0.01)))) + 0.4 * Math.min(4, flips) + 0.5 * isTele + 0.5 * isStop;
      tele += isTele;
      stop += isStop;
      stut += flips >= 2 ? 1 : 0;
      if (d > 0.5) hard++;
      sum += d * busy;
      wsum += busy;
      per.push(d * busy);
    }
    // the hardest stretch counts most, as in a dan: mean of the hardest 30% of notes, with the whole map
    per.sort((a, b) => b - a);
    const top = per.slice(0, Math.max(1, Math.round(per.length * 0.3)));
    const topMean = top.reduce((a, b) => a + b, 0) / top.length;
    const all = sum / wsum;
    const raw = 0.65 * topMean + 0.35 * all;
    const n = notes.length;
    // squeezed at the top, so the hardest SV maps still spread out (raw 0.5 -> 2, 2 -> 5.6, 5.3 -> 9.5)
    const score = raw > 0 ? (10 * Math.log2(1 + raw)) / Math.log2(7) : 0;
    const kinds = [
      ["Teleports", tele / n],
      ["Stops", stop / n],
      ["Stutter", stut / n],
    ].sort((a, b) => b[1] - a[1]);
    const kind = kinds[0][1] > 0.08 ? kinds[0][0] : hard / n > 0.15 ? "Speed changes" : "";
    return {
      sv: Math.round(score * 100) / 100,
      raw,
      kind,
      share: Math.round((hard / n) * 100), // % of notes read under SV
      teleports: Math.round((tele / n) * 100),
      stops: Math.round((stop / n) * 100),
      stutter: Math.round((stut / n) * 100),
    };
  }

  // dan-style names: under 0.3 "No SV", under 1 "Light SV", then "SV 1" to "SV 9" with - and + for
  // the bottom and top quarter of each, and "SV Master" from 10
  function level(sv) {
    if (sv == null) return null;
    if (sv < 0.3) return { name: "No SV", n: 0 };
    if (sv < 1) return { name: "Light SV", n: 0 };
    if (sv >= 10) return { name: "SV Master", n: 10 };
    const n = Math.floor(sv), f = sv - n;
    return { name: `SV ${n}${f < 0.25 ? "-" : f >= 0.75 ? "+" : ""}`, n };
  }

  const api = { rate, level };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SVRate = api;
})(typeof window !== "undefined" ? window : globalThis);
