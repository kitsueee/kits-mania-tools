// Accuracy prediction from your own saved plays.
// For each pattern family it fits a line of your accuracy on that pattern against the map's MSD
// (newer plays count more, and a steep or shallow slope from few plays is pulled toward the slope of
// your overall accuracy), then weights the families by how many of each the map has.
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
    return { ready: true, keys, plays: usable.length, overall, fams, xmin: Math.min(...xs), xmax: Math.max(...xs) };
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
    if (!n) {
      const v = Math.min(100, model.overall.a + model.overall.b * msd);
      const sp = model.overall.sd + far * 0.5;
      return { acc: v, lo: v - sp, hi: Math.min(100, v + sp), parts: [], plays: model.plays, outside };
    }
    const acc = sum / n, spread = sd / n + far * 0.5;
    return { acc, lo: Math.max(0, acc - spread), hi: Math.min(100, acc + spread), parts, plays: model.plays, outside };
  }

  window.MFPredict = { build, predict, FAMILIES, MIN_PLAYS };
})();
