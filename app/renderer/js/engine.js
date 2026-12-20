// Works out which column each hit belongs to, from what tosu gives a counter:
// the map's notes, the song clock, and the list of hit offsets in the order they happened.
// It has no access to keys, so a hit is matched to the note whose time plus offset
// lands closest to "now" on the song clock, keeping presses in order.
(function (root) {
  "use strict";

  // judgement indexes: 0 MAX/320, 1 300, 2 200, 3 100, 4 50, 5 miss
  const MISS = 5;

  function parseOsu(text) {
    let section = "";
    let mode = 0;
    let keys = 4;
    let od = 5;
    const raw = [];
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("//")) continue;
      if (line[0] === "[" && line.endsWith("]")) {
        section = line.slice(1, -1);
        continue;
      }
      if (section === "General") {
        const [k, v] = splitKV(line);
        if (k === "Mode") mode = parseInt(v, 10) || 0;
      } else if (section === "Difficulty") {
        const [k, v] = splitKV(line);
        if (k === "CircleSize") keys = Math.round(parseFloat(v));
        else if (k === "OverallDifficulty") od = parseFloat(v);
      } else if (section === "HitObjects") {
        const p = line.split(",");
        if (p.length < 4) continue;
        raw.push({ x: +p[0], time: +p[2], type: +p[3], extra: p[5] || "" });
      }
    }
    keys = Math.max(1, Math.min(18, keys || 4));
    const notes = raw.map((o) => {
      const col = Math.max(0, Math.min(keys - 1, Math.floor((o.x * keys) / 512)));
      const isHold = (o.type & 128) !== 0;
      const end = isHold ? parseInt(o.extra.split(":")[0], 10) : null;
      return { col, time: o.time, end: isHold && end > o.time ? end : null };
    });
    notes.sort((a, b) => a.time - b.time || a.col - b.col);
    return { mode, keys, od, notes };
  }

  function splitKV(line) {
    const i = line.indexOf(":");
    if (i < 0) return [line, ""];
    return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
  }

  // max hit error per judgement, in song-time ms (errors from osu! are in song time,
  // and rate mods don't change how long the windows really are, so they scale with rate)
  function hitWindows(od, opts) {
    const o = opts || {};
    const w = [16, 64 - 3 * od, 97 - 3 * od, 127 - 3 * od, 151 - 3 * od, 188 - 3 * od];
    if (o.v2) w[0] = od <= 5 ? 22.4 - 0.6 * od : 24.9 - 1.1 * od;
    const m = o.hr ? 1 / 1.4 : o.ez ? 1.4 : 1;
    const rate = o.rate || 1;
    return w.map((x) => Math.floor(x * m) * rate);
  }

  function judgeTap(e, w) {
    const a = Math.abs(e);
    // a late hit past the 100 window is a miss in osu!mania
    if (e > 0 && a > w[3]) return MISS;
    for (let i = 0; i < 5; i++) if (a <= w[i]) return i;
    return MISS;
  }

  // ScoreV1 hold notes: one judgement from head and combined (head + release) error
  function judgeHold(eh, et, w) {
    const h = Math.abs(eh);
    const c = h + Math.abs(et);
    if (eh > 0 && h > w[3]) return MISS;
    if (h <= w[0] * 1.2 && c <= w[0] * 2.4) return 0;
    if (h <= w[1] * 1.1 && c <= w[1] * 2.2) return 1;
    if (h <= w[2] && c <= w[2] * 2) return 2;
    if (h <= w[3] && c <= w[3] * 2) return 3;
    return 4;
  }

  // lazer judges a long note's release on its own, with windows 1.5x wider. Still holding when the
  // end comes (released on time or late) is a perfect release.
  // lazer judges a press by how far off it is (a very late hit is a 50, not a miss as in stable)
  function lazerJudge(e, w) {
    const a = Math.abs(e);
    for (let i = 0; i < 5; i++) if (a <= w[i]) return i;
    return MISS;
  }
  function judgeLazerTail(et, w) {
    if (et >= 0) return 0;
    const a = -et;
    for (let i = 0; i < 5; i++) if (a <= w[i] * 1.5) return i;
    return MISS;
  }

  function emptyStats() {
    // el: for normal notes, each judgement's [early, late] hits
    return { counts: [0, 0, 0, 0, 0, 0], lz: [0, 0, 0, 0, 0, 0], n: 0, sum: 0, sumSq: 0, rel: { n: 0, sum: 0, sumSq: 0, abs: 0, recent: null }, el: [[0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0]] };
  }

  // Follows a play by keeping the few most likely readings of it (which note or release each
  // offset was), scoring each by how well its presses line up with the song clock. A reading that
  // looked best can lose to another a few hits later, so one bad guess doesn't cascade.
  class Tracker {
    // map: parseOsu result. opts: { mirror, hr, ez, v2, rate, tails, bias, adapt, beam }
    constructor(map, opts) {
      this.opts = opts || {};
      this.keys = map.keys;
      this.w = hitWindows(map.od, this.opts);
      // lazer's windows: MAX as ScoreV2 has it, the rest as stable
      this.wl = hitWindows(map.od, { ...(this.opts || {}), v2: true });
      this.v2 = !!this.opts.v2;
      const mirror = !!this.opts.mirror;
      this.list = map.notes.map((n) => ({ col: mirror ? this.keys - 1 - n.col : n.col, time: n.time, end: n.end }));
      this.byCol = Array.from({ length: this.keys }, () => []);
      this.list.forEach((n, i) => this.byCol[n.col].push(i));
      this.beamWidth = this.opts.beam || 24;
      this.useTails = !!this.opts.tails;
      this.bias = this.opts.bias || 0;
      this.adapt = this.opts.adapt !== false;
      this.lags = [];
      this.hits = 0;
      this.unmatched = 0;
      this.late = this.w[5] + 140;
      this.beam = [
        {
          cost: 0,
          ptr: new Array(this.keys).fill(0),
          busy: new Array(this.keys).fill(-Infinity),
          pend: [],
          stats: Array.from({ length: this.keys }, emptyStats),
          last: -Infinity,
          log: null,
        },
      ];
    }

    get best() {
      return this.beam[0];
    }
    get stats() {
      return this.best.stats;
    }
    get scoreSum() {
      return this.best.cost;
    }

    // e: hit offset in ms (negative = early). now: song time when it showed up.
    addHit(e, now) {
      this.hits++;
      const target = now - this.bias;
      const moves = [];
      for (const S of this.beam) {
        for (let c = 0; c < this.keys; c++) {
          const list = this.byCol[c];
          const st = S.stats[c];
          const usual = st.n >= 6 ? st.sum / st.n : null;
          for (let s = 0; s < 3; s++) {
            const ni = list[S.ptr[c] + s];
            if (ni === undefined) break;
            const n = this.list[ni];
            const p = n.time + e;
            // a column holding a long note can't be pressed again until it's let go
            if (p < S.busy[c] - 180) break;
            let cost = Math.abs(target - p) + s * 25;
            if (p < S.last - 8) cost += 35;
            if (usual !== null) cost += 0.15 * Math.abs(e - usual);
            moves.push({ S, kind: 0, c, s, ni, p, inc: Math.min(cost, 160) });
          }
        }
        for (let k = 0; k < S.pend.length; k++) {
          const pd = S.pend[k];
          const p = this.list[pd.ni].end + e;
          let cost = Math.abs(target - p);
          if (p < S.last - 8) cost += 35;
          moves.push({ S, kind: 1, k, ni: pd.ni, p, inc: Math.min(cost, 160) });
        }
        // or this offset fits nothing we know of
        moves.push({ S, kind: 2, p: S.last, inc: 120 });
      }
      for (const m of moves) m.total = m.S.cost + m.inc;
      moves.sort((x, y) => x.total - y.total);
      const next = [];
      const seen = new Set();
      for (const m of moves) {
        if (next.length >= this.beamWidth) break;
        const S2 = this.apply(m, e);
        const sig = S2.ptr.join(",") + "|" + S2.pend.map((x) => x.ni).sort((a, b) => a - b).join(",");
        if (seen.has(sig)) continue;
        seen.add(sig);
        next.push(S2);
      }
      this.beam = next;
      const top = moves[0];
      if (top.kind === 2) this.unmatched++;
      else if (this.adapt && top.inc < 40) {
        this.lags.push(now - top.p);
        if (this.lags.length > 41) this.lags.shift();
        if (this.lags.length >= 9) {
          const sorted = [...this.lags].sort((a, b) => a - b);
          // drift slowly toward the recent median so one bad match can't throw it off
          this.bias += (sorted[sorted.length >> 1] - this.bias) * 0.2;
          this.bias = Math.max(-320, Math.min(320, this.bias));
        }
      }
    }

    apply(m, e) {
      const S = m.S;
      const S2 = {
        cost: m.total,
        ptr: S.ptr.slice(),
        busy: S.busy.slice(),
        pend: S.pend.slice(),
        stats: S.stats.slice(),
        last: Math.max(S.last, m.p),
        log: S.log,
      };
      if (m.kind === 2) return S2;
      const n = this.list[m.ni];
      const c = n.col;
      const st = cloneStats(S.stats[c]);
      S2.stats[c] = st;
      if (m.kind === 0) {
        // anything before it in its column was missed
        for (let s = 0; s < m.s; s++) {
          st.counts[MISS]++;
          // in lazer an unpressed long note misses its head and its end
          st.lz[MISS] += this.list[this.byCol[c][S.ptr[c] + s]].end != null ? 2 : 1;
        }
        S2.ptr[c] = S.ptr[c] + m.s + 1;
        st.n++;
        st.sum += e;
        st.sumSq += e * e;
        const j = judgeTap(e, this.w);
        st.counts[j]++;
        const jl = lazerJudge(e, this.wl);
        st.lz[jl]++;
        if (n.end != null) {
          // the end: missed with the head; otherwise judged on release (or, without release
          // timing to go on, counted like the head)
          if (jl === MISS) st.lz[MISS]++;
          else if (!this.useTails || j === MISS) st.lz[jl]++;
        }
        if (n.end == null && e !== 0) st.el[j][e < 0 ? 0 : 1]++;
        if (n.end != null && j !== MISS) {
          S2.busy[c] = n.end;
          if (this.useTails) S2.pend.push({ ni: m.ni, eh: e, j });
        }
        S2.log = { prev: S.log, ni: m.ni, kind: 0, e };
      } else {
        const pd = S2.pend[m.k];
        S2.pend.splice(m.k, 1);
        S2.busy[c] = -Infinity;
        st.rel.n++;
        st.rel.sum += e;
        st.rel.sumSq += e * e;
        st.rel.abs += Math.abs(e);
        // the latest releases, newest first, as a shared list (copying a hypothesis copies one link)
        st.rel.recent = { e, s: (this.relSeq = (this.relSeq || 0) + 1), next: st.rel.recent || null };
        st.lz[judgeLazerTail(e, this.wl)]++;
        if (!this.v2) {
          st.counts[pd.j]--;
          st.counts[judgeHold(pd.eh, e, this.w)]++;
        }
        S2.log = { prev: S.log, ni: m.ni, kind: 1, e };
      }
      return S2;
    }

    // call often with the current song time to settle notes nobody pressed
    tick(now) {
      const t = now - Math.max(0, this.bias);
      this.lastTick = t;
      const late = this.late;
      for (const S of this.beam) {
        for (let c = 0; c < this.keys; c++) {
          const list = this.byCol[c];
          let k = S.ptr[c];
          let missed = 0;
          while (k < list.length && t - this.list[list[k]].time > late) {
            k++;
            missed++;
          }
          if (missed) {
            const st = cloneStats(S.stats[c]);
            st.counts[MISS] += missed;
            for (let q = S.ptr[c]; q < k; q++) st.lz[MISS] += this.list[list[q]].end != null ? 2 : 1;
            S.stats = S.stats.slice();
            S.stats[c] = st;
            S.ptr = S.ptr.slice();
            S.ptr[c] = k;
          }
          if (S.busy[c] !== -Infinity && t - S.busy[c] > late) {
            S.busy = S.busy.slice();
            S.busy[c] = -Infinity;
          }
        }
        if (S.pend.length) {
          // no release seen by well after the end: held through it, a perfect release in lazer
          const gone = S.pend.filter((pd) => t - this.list[pd.ni].end > late + 60);
          if (gone.length) {
            S.stats = S.stats.slice();
            for (const pd of gone) {
              const c = this.list[pd.ni].col;
              const st = cloneStats(S.stats[c]);
              st.lz[0]++;
              S.stats[c] = st;
            }
            S.pend = S.pend.filter((pd) => t - this.list[pd.ni].end <= late + 60);
          }
        }
      }
    }

    // each note's head offset in the best reading (for checks)
    get notes() {
      const out = this.list.map(() => ({ state: 0, eh: null, et: null }));
      for (let l = this.best.log; l; l = l.prev) {
        if (l.kind === 0) {
          out[l.ni].state = 1;
          out[l.ni].eh = l.e;
        } else out[l.ni].et = l.e;
      }
      return out;
    }

    snapshot() {
      // long notes still held whose end has already passed count as perfect releases in lazer
      const held = new Array(this.keys).fill(0);
      for (const pd of this.best.pend) if (this.lastTick != null && this.list[pd.ni].end <= this.lastTick) held[this.list[pd.ni].col]++;
      return this.best.stats.map((s, col) => {
        if (held[col]) s = { ...s, lz: s.lz.slice() }, (s.lz[0] += held[col]);
        const r = summarize(s.counts, s, this.v2, col);
        r._s = s;
        return r;
      });
    }
  }

  function cloneStats(s) {
    return {
      counts: s.counts.slice(),
      lz: s.lz.slice(),
      n: s.n,
      sum: s.sum,
      sumSq: s.sumSq,
      rel: { n: s.rel.n, sum: s.rel.sum, sumSq: s.rel.sumSq, abs: s.rel.abs, recent: s.rel.recent || null },
      el: s.el.map((x) => x.slice()),
    };
  }

  function summarize(counts, s, v2, col) {
    const total = counts.reduce((a, b) => a + b, 0);
    const top = v2 ? 305 : 300;
    const pts = [top, 300, 200, 100, 50, 0];
    const got = counts.reduce((a, c, i) => a + c * pts[i], 0);
    const acc = total ? (got / (top * total)) * 100 : null;
    const mean = s && s.n ? s.sum / s.n : null;
    const ur = s && s.n > 1 ? Math.sqrt(Math.max(0, s.sumSq / s.n - (s.sum / s.n) ** 2)) * 10 : null;
    const ratio = counts[1] ? counts[0] / counts[1] : counts[0] ? Infinity : null;
    const r = s && s.rel;
    const release =
      r && r.n
        ? { n: r.n, mean: r.sum / r.n, abs: r.abs / r.n, sd: r.n > 1 ? Math.sqrt(Math.max(0, r.sumSq / r.n - (r.sum / r.n) ** 2)) : null }
        : null;
    const el = s && s.el ? s.el.map((x) => x.slice()) : null;
    return { col, counts: counts.slice(), total, acc, mean, ur, ratio, release, el, lz: s && s.lz ? s.lz.slice() : null };
  }

  // add several column summaries together (for hands)
  function combine(list, v2) {
    const counts = [0, 0, 0, 0, 0, 0];
    const s = { n: 0, sum: 0, sumSq: 0, rel: { n: 0, sum: 0, sumSq: 0, abs: 0 }, el: [[0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0]] };
    for (const x of list) {
      x.counts.forEach((v, i) => (counts[i] += v));
      if (x._s) {
        s.n += x._s.n;
        s.sum += x._s.sum;
        s.sumSq += x._s.sumSq;
        if (x._s.rel) for (const k of ["n", "sum", "sumSq", "abs"]) s.rel[k] += x._s.rel[k];
        if (x._s.el) x._s.el.forEach((pair, j) => ((s.el[j][0] += pair[0]), (s.el[j][1] += pair[1])));
      }
    }
    return summarize(counts, s, v2, -1);
  }

  // Runs the tracker under two guesses about the game (whether long note releases show up
  // in the hit list) and works out the clock offset from the first hits, keeping what fits best.
  class Matcher {
    constructor(map, opts, startBias) {
      this.map = map;
      this.opts = opts || {};
      this.hasHolds = map.notes.some((n) => n.end != null);
      this.events = [];
      this.hitCount = 0;
      this.bias = startBias || 0;
      this.hyps = (this.hasHolds ? [false, true] : [false]).map((tails) => ({
        tails,
        t: new Tracker(map, { ...this.opts, tails, bias: this.bias }),
      }));
    }

    addHit(e, now) {
      this.events.push({ hit: true, e, now });
      this.hitCount++;
      for (const h of this.hyps) h.t.addHit(e, now);
      if (this.hitCount === 10 || this.hitCount === 30 || this.hitCount === 90) this.calibrate();
    }

    tick(now) {
      const last = this.events[this.events.length - 1];
      if (last && !last.hit && now - last.now < 40) last.now = now;
      else this.events.push({ hit: false, now });
      for (const h of this.hyps) h.t.tick(now);
    }

    replay(tails, bias, adapt, beam) {
      const t = new Tracker(this.map, { ...this.opts, tails, bias, adapt, beam });
      for (const ev of this.events) ev.hit ? t.addHit(ev.e, ev.now) : t.tick(ev.now);
      return t;
    }

    calibrate() {
      for (const h of this.hyps) {
        let best = null;
        for (let b = -300; b <= 300; b += 6) {
          const t = this.replay(h.tails, b, false, 4);
          const cost = t.scoreSum / Math.max(1, t.hits);
          if (!best || cost < best.cost) best = { b, cost };
        }
        for (let b = best.b - 5; b <= best.b + 5; b++) {
          const t = this.replay(h.tails, b, false, 4);
          const cost = t.scoreSum / Math.max(1, t.hits);
          if (cost < best.cost) best = { b, cost };
        }
        h.t = this.replay(h.tails, best.b, true);
      }
      this.bias = this.best().t.bias;
    }

    best() {
      let b = this.hyps[0];
      for (const h of this.hyps) {
        const ca = h.t.scoreSum / Math.max(1, h.t.hits);
        const cb = b.t.scoreSum / Math.max(1, b.t.hits);
        if (ca < cb - 0.5) b = h;
      }
      return b;
    }

    snapshot() {
      return this.best().t.snapshot();
    }

    // whether this map has long notes, and whether osu! is reporting their releases
    // each note's judgement in the likeliest reading (index as in map.notes): 0 MAX … 5 miss, or
    // null while it's still to come. Long notes as osu! stable judges them (start and release together).
    noteJudgements() {
      const t = this.best().t, out = new Array(t.list.length).fill(null), notes = t.notes;
      const now = t.lastTick == null ? -Infinity : t.lastTick;
      for (let i = 0; i < notes.length; i++) {
        const n = t.list[i], x = notes[i];
        if (x.state === 1) {
          if (n.end == null) out[i] = judgeTap(x.eh, t.w);
          else if (x.et != null) out[i] = t.v2 ? judgeTap(x.eh, t.w) : judgeHold(x.eh, x.et, t.w);
          else if (now > n.end + t.late) out[i] = judgeTap(x.eh, t.w);
        } else if (now - n.time > t.late) out[i] = MISS;
      }
      return out;
    }

    // the last n releases of the likeliest reading, newest first: [{ e (ms, + late), s (order) }]
    recentReleases(n = 40) {
      const out = [];
      for (const st of this.best().t.best.stats) for (let r = st.rel.recent, k = 0; r && k < n; r = r.next, k++) out.push({ e: r.e, s: r.s });
      return out.sort((a, b) => b.s - a.s).slice(0, n);
    }
    // the release windows (ms) this map's LN ends are judged in (osu!'s windows, 1.5x for releases)
    releaseWindows() {
      return this.best().t.w.slice(0, 5).map((x) => x * 1.5);
    }

    releaseInfo() {
      const b = this.best();
      return { holds: this.hasHolds, reported: b.tails && b.t.stats.some((s) => s.rel.n > 0) };
    }

    get v2() {
      return !!this.opts.v2;
    }
  }

  // Judges a replay the way osu!lazer does, column by column: a press hits the earliest note still
  // open in its column (early inside the miss window: a miss); a note nobody hits by the end of the
  // 50 window is missed; a long note's start and release are judged separately, the release with
  // windows 1.5x wider, holding past the end being a perfect release; a missed start misses the end
  // too. frames: [{ time, keys }] in song time. Returns per-column [MAX, 300, 200, 100, 50, miss].
  function lazerFromReplay(map, frames, w, mirror) {
    const keys = map.keys;
    const cols = Array.from({ length: keys }, () => []);
    for (const n of map.notes) cols[mirror ? keys - 1 - n.col : n.col].push(n);
    cols.forEach((l) => l.sort((a, b) => a.time - b.time));
    const res = Array.from({ length: keys }, () => [0, 0, 0, 0, 0, 0]);
    const ptr = new Array(keys).fill(0), hold = new Array(keys).fill(null);
    const judge = (e) => { const a = Math.abs(e); for (let i = 0; i < 5; i++) if (a <= w[i]) return i; return MISS; };
    const settle = (c, t) => {
      if (hold[c] && t >= hold[c].end) { res[c][0]++; hold[c] = null; }
      while (ptr[c] < cols[c].length && !hold[c] && t - cols[c][ptr[c]].time > w[4]) {
        res[c][MISS] += cols[c][ptr[c]].end != null ? 2 : 1;
        ptr[c]++;
      }
    };
    let prev = 0;
    for (const f of frames) {
      const k = f.keys >>> 0;
      for (let c = 0; c < keys; c++) {
        const was = (prev >> c) & 1, now = (k >> c) & 1;
        if (was === now) continue;
        settle(c, f.time);
        if (now) {
          const n = cols[c][ptr[c]];
          if (hold[c] || !n || n.time - f.time > w[5]) continue;
          const j = judge(f.time - n.time);
          res[c][j]++;
          ptr[c]++;
          if (n.end != null) {
            if (j === MISS) res[c][MISS]++;
            else hold[c] = n;
          }
        } else if (hold[c]) {
          const et = f.time - hold[c].end;
          if (et >= 0) res[c][0]++;
          else {
            let j = MISS;
            for (let i = 0; i < 5; i++) if (-et <= w[i] * 1.5) { j = i; break; }
            res[c][j]++;
          }
          hold[c] = null;
        }
      }
      prev = k;
    }
    for (let c = 0; c < keys; c++) settle(c, Infinity);
    return res;
  }

  const api = { lazerFromReplay, parseOsu, hitWindows, judgeTap, judgeHold, Tracker, Matcher, summarize, combine, MISS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ManiaEngine = api;
})(typeof window !== "undefined" ? window : globalThis);
