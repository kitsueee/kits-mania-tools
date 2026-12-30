// Accuracy prediction from your own saved plays.
// For each pattern family it fits a line of your accuracy on that pattern against the map's MSD
// (newer plays count more, and a steep or shallow slope from few plays is pulled toward the slope of
// your overall accuracy), then weights the families by how many of each the map has.
// It also fits your MAX:300 ratio and your misses per 1000 notes against MSD the same way, finds the
// parts of a map you'd likely do worst on, and gives each finished play a verdict (too hard / push /
// comfortable). The page that loads it gets window.MFPredict; node gets module.exports (for tests).
(function () {
  const FAMILIES = ["stream", "jumpstream", "handstream", "jack", "chordjack", "ln"];
  const HALF_LIFE = 30 * 86400000; // a play a month old counts half
  const MIN_PLAYS = 6;

  // weighted least squares with a pull (ridge) toward slope b0
  function fit(points, b0, pull) {
    let sw = 0, sx = 0, sy = 0;
    for (const p of points) (sw += p.w), (sx += p.w * p.x), (sy += p.w * p.y);
    if (!sw) return null;
    const mx = sx / sw, my = sy / sw;
    let sxx = 0, sxy = 0;
    for (const p of points) (sxx += p.w * (p.x - mx) ** 2), (sxy += p.w * (p.x - mx) * (p.y - my));
    const b = (sxy + pull * b0) / (sxx + pull);
    const a = my - b * mx;
    let se = 0;
    for (const p of points) se += p.w * (p.y - (a + b * p.x)) ** 2;
    const sd = Math.sqrt(se / sw);
    return { a, b, sd: Math.max(0.35, sd), n: points.length, w: sw };
  }

  // a model for one key count from history records
  function build(plays, keys, now) {
    now = now || Date.now();
    const usable = plays.filter((p) => p.keys === keys && p.dan && p.dan.msd != null && p.acc != null && !p.pauses && !p.partial);
    if (usable.length < MIN_PLAYS) return { ready: false, plays: usable.length, need: MIN_PLAYS };
    const w = (p) => Math.pow(0.5, Math.max(0, now - p.at) / HALF_LIFE);
    const overall = fit(usable.map((p) => ({ x: p.dan.msd, y: p.acc, w: w(p) })), -1, 2);
    const fams = {};
    for (const k of FAMILIES) {
      const pts = [];
      for (const p of usable) {
        const x = p.patterns && p.patterns.find((q) => q.k === k);
        if (x && x.acc != null && x.n >= 10) pts.push({ x: p.dan.msd, y: x.acc, w: w(p) * Math.min(1, x.n / 60) });
      }
      if (pts.length >= 4) fams[k] = fit(pts, overall.b, 4);
    }
    const xs = usable.map((p) => p.dan.msd);
    return { ready: true, keys, plays: usable.length, overall, fams, xmin: Math.min(...xs), xmax: Math.max(...xs), ...countLines(usable, w) };
  }

  // MAX:300 ratio and misses per 1000 notes against MSD, from the plays' judgement counts
  // [MAX, 300, 200, 100, 50, miss]. Both are fitted on a log scale (so they never go below 0 and the
  // ratio can grow fast on easy maps), with a gentle pull toward a flat line when there's little data.
  function countLines(usable, w) {
    const ma = [], ms = [];
    for (const p of usable) {
      const c = p.counts;
      if (!Array.isArray(c) || c.length < 6) continue;
      const n = c[0] + c[1] + c[2] + c[3] + c[4] + c[5];
      if (n < 50) continue;
      ma.push({ x: p.dan.msd, y: Math.log((c[0] + 0.5) / (c[1] + 0.5)), w: w(p) });
      ms.push({ x: p.dan.msd, y: Math.log1p((c[5] / n) * 1000), w: w(p) });
    }
    if (ma.length < 4) return { mapa: null, miss: null };
    return { mapa: fit(ma, 0, 2), miss: fit(ms, 0, 2) };
  }
  const lineAt = (f, x) => f.a + f.b * x;

  // your level: the MSD where your overall line gives `target`% (96 by default, as the practice
  // planner uses), held within a little of what you've played
  function level(model, target) {
    if (!model || !model.ready || !model.overall || model.overall.b >= 0) return null;
    const t = target == null ? 96 : target;
    return Math.max(model.xmin - 1, Math.min(model.xmax + 1, (t - model.overall.a) / model.overall.b));
  }

  // counts: { family: notes } for the map; msd: the map's MSD at the rate you'll play it
  function predict(model, msd, counts) {
    if (!model || !model.ready || msd == null) return null;
    // the lines only hold near what you've played: past that they're held at the edge, less sure
    const lo = model.xmin - 1.5, hi = model.xmax + 1.5;
    const outside = msd < lo || msd > hi;
    const far = outside ? (msd < lo ? lo - msd : msd - hi) : 0;
    msd = Math.max(lo, Math.min(hi, msd));
    let n = 0, sum = 0, sd = 0;
    const parts = [];
    for (const [k, c] of Object.entries(counts || {})) {
      if (!c) continue;
      const f = model.fams[k] || model.overall;
      const v = Math.min(100, f.a + f.b * msd);
      n += c;
      sum += c * v;
      sd += c * f.sd;
      parts.push({ k, n: c, acc: v, fromPattern: !!model.fams[k] });
    }
    const extra = countsAt(model, msd, n);
    if (!n) {
      const v = Math.min(100, model.overall.a + model.overall.b * msd);
      const sp = model.overall.sd + far * 0.5;
      return { acc: v, lo: v - sp, hi: Math.min(100, v + sp), parts: [], plays: model.plays, outside, ...extra };
    }
    const acc = sum / n, spread = sd / n + far * 0.5;
    return { acc, lo: Math.max(0, acc - spread), hi: Math.min(100, acc + spread), parts, plays: model.plays, outside, ...extra };
  }
  // expected MAX:300 ratio, and misses (per 1000 notes, and in all when the note count is known)
  function countsAt(model, msd, notes) {
    const out = {};
    if (model.mapa) out.mapa = Math.exp(lineAt(model.mapa, msd));
    if (model.miss) {
      out.missPer1k = Math.max(0, Math.expm1(lineAt(model.miss, msd)));
      if (notes) out.misses = (out.missPer1k * notes) / 1000;
    }
    return out;
  }

  // The parts of a map you'd likely do worst on. notes: [{ t: ms of play time, p: pattern family }].
  // The map is cut into windows (10 s by default); each window's accuracy is predicted from its own
  // pattern mix with your per-pattern lines, at an MSD scaled by how dense the window is against the
  // map's average (MSD rises about with density, so a window twice as dense counts as ~1.6x harder).
  // Gives up to `max` (3) of the lowest windows that are below the whole-map prediction; two picked
  // windows next to each other are joined into one part.
  function weakSections(model, msd, notes, opts) {
    opts = opts || {};
    if (!model || !model.ready || msd == null || !notes || notes.length < 40) return [];
    const win = opts.window || 10000, max = opts.max || 3;
    const ts = notes.map((n) => n.t).sort((a, b) => a - b);
    const t0 = ts[0], t1 = ts[ts.length - 1];
    const span = t1 - t0;
    if (span < win * 2) return [];
    let count = Math.max(2, Math.round(span / win));
    const size = span / count;
    const bins = Array.from({ length: count }, () => ({ n: 0, c: {} }));
    for (const x of notes) {
      const b = bins[Math.min(count - 1, Math.floor((x.t - t0) / size))];
      b.n++;
      b.c[x.p] = (b.c[x.p] || 0) + 1;
    }
    const avg = notes.length / count;
    const whole = predict(model, msd, countBy(notes));
    const lo = model.xmin - 1.5, hi = model.xmax + 1.5;
    const rows = bins.map((b, i) => {
      if (b.n < Math.max(8, avg * 0.25)) return null; // breaks and near-empty parts
      const dens = Math.max(0.5, Math.min(2, b.n / avg));
      const m = Math.max(lo, Math.min(hi, msd * Math.pow(dens, 0.7)));
      let s = 0;
      for (const [k, c] of Object.entries(b.c)) {
        const f = model.fams[k] || model.overall;
        s += c * Math.min(100, f.a + f.b * m);
      }
      const main = Object.entries(b.c).sort((x, y) => y[1] - x[1])[0][0];
      return { i, from: t0 + i * size, to: t0 + (i + 1) * size, acc: s / b.n, notes: b.n, main, density: b.n / avg };
    });
    const ok = rows.filter(Boolean).filter((r) => !whole || r.acc < whole.acc - 0.05).sort((a, b) => a.acc - b.acc).slice(0, max);
    ok.sort((a, b) => a.i - b.i);
    const out = [];
    for (const r of ok) {
      const last = out[out.length - 1];
      if (last && last.lastI === r.i - 1) {
        last.to = r.to;
        last.acc = (last.acc * last.notes + r.acc * r.notes) / (last.notes + r.notes);
        if (r.acc < last.minAcc) (last.minAcc = r.acc), (last.main = r.main);
        last.notes += r.notes;
        last.lastI = r.i;
      } else out.push({ from: r.from, to: r.to, acc: r.acc, notes: r.notes, main: r.main, lastI: r.i, minAcc: r.acc });
    }
    return out.sort((a, b) => a.acc - b.acc).map(({ from, to, acc, notes, main }) => ({ from, to, acc, notes, main }));
  }
  function countBy(notes) {
    const c = {};
    for (const n of notes) c[n.p] = (c[n.p] || 0) + 1;
    return c;
  }

  // ---- the verdict on a finished play ----
  // Simple rules, in this order:
  //   Comfortable: 97% or more, or 1.5% or more above what was predicted (and at least 94%)
  //   Too hard:    under 93%, or 2.5% or more below the prediction, or more than 2 misses per 100 notes
  //   Push:        anything else (about 93–97%, near the prediction): a good map to train on
  const VERDICT_RULES = "Comfortable: 97% or more, or 1.5% or more above the prediction.\nPush: about 93–97% and near the prediction. Good maps to train on.\nToo hard: under 93%, 2.5% or more below the prediction, or more than 2 misses per 100 notes.";
  const VERDICTS = {
    comfy: { label: "Comfortable", colour: "#5fd38d" },
    push: { label: "Push", colour: "#f5c447" },
    hard: { label: "Too hard", colour: "#f26b6b" },
  };
  // play: a history record. model: built from your plays (for the level, and a prediction when the
  // play didn't save one). Gives { key, label, colour, reason, level, rules } or null without an accuracy.
  function verdict(play, model) {
    if (!play || play.acc == null) return null;
    const acc = play.acc;
    const msd = play.dan && play.dan.msd != null ? play.dan.msd : null;
    let pred = play.predicted && play.predicted.acc != null ? play.predicted.acc : null;
    if (pred == null && model && model.ready && msd != null) {
      const p = predict(model, msd, null);
      if (p) pred = p.acc;
    }
    const c = play.counts;
    const n = Array.isArray(c) ? c.reduce((a, b) => a + b, 0) : 0;
    const missPct = n ? (c[5] / n) * 100 : null;
    const diff = pred != null ? acc - pred : null;
    const lv = level(model);
    let key, why;
    if (acc >= 97) (key = "comfy"), (why = "97% or more");
    else if (diff != null && diff >= 1.5 && acc >= 94) (key = "comfy"), (why = `${diff.toFixed(1)}% above the prediction`);
    else if (acc < 93) (key = "hard"), (why = "under 93%");
    else if (diff != null && diff <= -2.5) (key = "hard"), (why = `${(-diff).toFixed(1)}% below the prediction`);
    else if (missPct != null && missPct > 2) (key = "hard"), (why = `${missPct.toFixed(1)} misses per 100 notes`);
    else (key = "push"), (why = diff != null ? `${diff >= 0 ? "+" : ""}${diff.toFixed(1)}% against the prediction` : "between 93% and 97%");
    let where = "";
    if (lv != null && msd != null) {
      const d = msd - lv;
      where = Math.abs(d) < 0.3 ? "right at your level" : `${Math.abs(d).toFixed(1)} MSD ${d > 0 ? "above" : "below"} your level`;
    }
    return { key, ...VERDICTS[key], reason: why, where, level: lv, pred, rules: VERDICT_RULES };
  }

  // ---- shared bits of page text, so the hub and the analysis say the same thing ----
  const PAT_NAME = { stream: "streams", jumpstream: "jumpstream", handstream: "handstream", jack: "jacks", chordjack: "chordjacks", ln: "LN" };
  const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;
  const escH = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  // "1:10–1:20 jacks"; times are from the first note, as in the analysis charts when t0 is given
  function weakLabel(w, t0) {
    const o = t0 || 0;
    return `${clock(Math.max(0, w.from - o))}–${clock(Math.max(0, w.to - o))} ${PAT_NAME[w.main] || w.main}`;
  }
  // a coloured band with the verdict; the rules are in its tooltip (title)
  function verdictHTML(v) {
    if (!v) return "";
    const why = [v.reason, v.where].filter(Boolean).join(" · ");
    return `<div class="verdict v-${v.key}" style="--vc:${v.colour}" title="${escH(v.rules + (v.level != null ? `\nYour level: about MSD ${v.level.toFixed(1)} (where you'd get 96%).` : ""))}"><b>${escH(v.label)}</b><span>${escH(why)}</span><i>?</i></div>`;
  }
  // "under 1 miss", "about 1 miss", "about 6 misses"
  const missText = (m) => (m == null ? "" : m < 0.5 ? "under 1 miss" : `about ${Math.round(m)} miss${Math.round(m) === 1 ? "" : "es"}`);
  const ratio = (r) => (r == null ? "–" : `${r >= 10 ? Math.round(r) : r.toFixed(1)}:1`);

  const api = { build, predict, level, weakSections, verdict, verdictHTML, weakLabel, ratio, missText, clock, PAT_NAME, VERDICT_RULES, VERDICTS, FAMILIES, MIN_PLAYS };
  if (typeof window !== "undefined") window.MFPredict = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
