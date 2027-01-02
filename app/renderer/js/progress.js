// The progress window: your saved plays as charts over time, maps with personal bests, and dans.
(() => {
  if (window.top !== window) document.documentElement.classList.add("in-hub");
  const $ = (s) => document.querySelector(s);
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const pct = (a, d = 2) => (a == null ? "–" : `${a.toFixed(d)}%`);
  const DAY = 86400000;
  const dayKey = (t) => {
    const d = new Date(t);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const fmtDay = (t) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  const fmtWhen = (t) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const mapName = (p) => `${p.title || "?"}${p.version ? ` [${p.version}]` : ""}`;
  const rateTag = (r) => (r && Math.abs(r - 1) > 0.001 ? `${+r.toFixed(2)}x` : "1x");
  // the rate a play was really at: DT/HT times the rate in the difficulty's name, for rate
  // copies like "[Challenge 0.9x]", "[Marathon x1.3]", "[Hard (1.10x)]" or just "[1.2]"
  function nameRate(version) {
    const v = String(version || "").trim();
    let m = v.match(/(?:^|[\s\[(_-])(?:x\s?(\d(?:\.\d{1,3})?)|(\d(?:\.\d{1,3})?)\s?x)(?=$|[\s\])_,-])/i);
    let r = m ? parseFloat(m[1] || m[2]) : NaN;
    if (!isFinite(r) && (m = v.match(/^\(?(\d\.\d{1,3})\)?$/))) r = parseFloat(m[1]); // a name that's only a rate
    return isFinite(r) && r >= 0.5 && r <= 3 && Math.abs(r - 1) > 0.001 ? r : 1;
  }
  // the library's answer when it knows the map (it compares with the 1.0x difficulty), else the name
  let mapRates = {};
  const playRate = (p) => Math.round((p.rate || 1) * (mapRates[p.checksum] || nameRate(p.version)) * 1000) / 1000;

  let all = [], raw = [];
  // which game the page shows: "mania" (the default) or "osu" (standard), picked by the hub's switch
  let mode = "mania", modePicked = false; // modePicked: the hub already told us, before the settings came
  const isStd = () => mode === "osu";
  const view = { tab: "overview", keys: "all", range: 30, sort: "last", up: false, q: "" };
  // the date range and key mode you picked are kept between starts of the app
  let savedView = null;
  try {
    savedView = JSON.parse(localStorage.getItem("kmtProgressView") || "null");
  } catch {}
  if (savedView && [0, 7, 30, 90].includes(savedView.range)) view.range = savedView.range;
  if (savedView && savedView.keys) view.keys = String(savedView.keys);
  const keepView = () => {
    try {
      localStorage.setItem("kmtProgressView", JSON.stringify({ range: view.range, keys: view.keys }));
    } catch {}
  };
  function showRange() {
    for (const x of document.querySelectorAll("#range button")) x.classList.toggle("on", +x.dataset.v === view.range);
  }

  // ---------- filters ----------
  function filtered() {
    const from = view.range ? Date.now() - view.range * DAY : 0;
    return all.filter((p) => p.at >= from && (isStd() || view.keys === "all" || p.keys === +view.keys));
  }
  function buildKeys() {
    const ks = [...new Set(all.map((p) => p.keys).filter(Boolean))].sort((a, b) => a - b);
    $("#keys").innerHTML = [`<button data-v="all">All keys</button>`, ...ks.map((k) => `<button data-v="${k}">${k}K</button>`)].join("");
    if (view.keys !== "all" && !ks.includes(+view.keys)) view.keys = "all";
    for (const b of $("#keys").children) b.classList.toggle("on", b.dataset.v === String(view.keys));
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.tab) {
      view.tab = b.dataset.tab;
      for (const x of document.querySelectorAll("#tabs button")) x.classList.toggle("on", x === b);
      for (const s of document.querySelectorAll(".tab")) s.classList.toggle("on", s.id === view.tab);
      render();
    } else if (b.parentElement.id === "keys" || b.parentElement.id === "range") {
      for (const x of b.parentElement.children) x.classList.toggle("on", x === b);
      if (b.parentElement.id === "keys") view.keys = b.dataset.v;
      else view.range = +b.dataset.v;
      keepView();
      render();
    }
  });
  $("#q").addEventListener("input", (e) => {
    view.q = e.target.value.trim().toLowerCase();
    renderMaps();
  });
  // the map table's header is rebuilt when the mode changes, so the sort clicks are caught on the table
  $("#mapTable thead").addEventListener("click", (e) => {
    const th = e.target.closest("th[data-s]");
    if (!th) return;
    if (view.sort === th.dataset.s) view.up = !view.up;
    else (view.sort = th.dataset.s), (view.up = th.dataset.s === "title" || th.dataset.s === "mods");
    renderMaps();
  });

  // ---------- tooltip ----------
  const tip = $("#tip");
  function showTip(html, x, y) {
    tip.innerHTML = html;
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    tip.style.left = `${Math.min(window.innerWidth - r.width - 8, x + 14)}px`;
    tip.style.top = `${Math.max(8, y - r.height - 10)}px`;
  }
  const hideTip = () => (tip.hidden = true);

  // ---------- charts ----------
  function niceTicks(lo, hi, n) {
    const span = hi - lo || 1;
    const step0 = span / n, mag = 10 ** Math.floor(Math.log10(step0));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) || mag * 10;
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(6));
    return out;
  }
  function canvasIn(el) {
    let c = el.querySelector("canvas");
    if (!c) {
      el.innerHTML = "";
      c = document.createElement("canvas");
      el.appendChild(c);
    }
    el.querySelector(".nodata") && el.querySelector(".nodata").remove();
    const dpr = window.devicePixelRatio || 1, w = el.clientWidth, h = el.clientHeight;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const g = c.getContext("2d", { willReadFrequently: true });
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    return { c, g, w, h };
  }
  function noData(el, text) {
    el.innerHTML = `<div class="nodata">${esc(text || "Not enough plays in this range yet")}</div>`;
  }
  function legend(el, series) {
    let lg = el.previousElementSibling && el.previousElementSibling.classList.contains("legend") ? el.previousElementSibling : null;
    if (series.length < 2) return lg && lg.remove();
    if (!lg) {
      lg = document.createElement("div");
      lg.className = "legend";
      el.before(lg);
    }
    lg.innerHTML = series.map((s) => `<span><i class="${s.dots ? "dot" : ""}" style="background:${s.color}"></i>${esc(s.name)}</span>`).join("");
  }

  // a time chart: series of {x (ms), y} drawn as a line, or as dots; hover shows the nearest day
  function timeChart(el, series, { fmt = (v) => pct(v), tipFor, minPad = 0.5 } = {}) {
    legend(el, series.filter((s) => !s.noLegend));
    const pts = series.flatMap((s) => s.points);
    if (!pts.length) return noData(el);
    const { c, g, w, h } = canvasIn(el);
    let x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x));
    if (x1 - x0 < DAY) (x0 -= DAY / 2), (x1 += DAY / 2);
    let y0 = Math.min(...pts.map((p) => p.y)), y1 = Math.max(...pts.map((p) => p.y));
    const pad = Math.max(minPad, (y1 - y0) * 0.12);
    y0 -= pad;
    y1 += pad;
    const ticks = niceTicks(y0, y1, 4);
    g.font = "600 11px Outfit, Segoe UI, sans-serif";
    const L = Math.max(...ticks.map((t) => g.measureText(fmt(t)).width)) + 12, R = 12, T = 8, B = 22;
    const X = (x) => L + ((x - x0) / (x1 - x0)) * (w - L - R);
    const Y = (y) => T + (1 - (y - y0) / (y1 - y0)) * (h - T - B);
    // grid and axes, recessive
    g.strokeStyle = css("--grid") || "rgba(255,255,255,0.07)";
    g.fillStyle = css("--dim");
    g.lineWidth = 1;
    g.textAlign = "right";
    g.textBaseline = "middle";
    for (const t of ticks) {
      if (t < y0 || t > y1) continue;
      g.beginPath();
      g.moveTo(L, Math.round(Y(t)) + 0.5);
      g.lineTo(w - R, Math.round(Y(t)) + 0.5);
      g.stroke();
      g.fillText(fmt(t), L - 6, Y(t));
    }
    g.textAlign = "center";
    g.textBaseline = "top";
    const days = Math.max(1, Math.round((x1 - x0) / DAY));
    const every = Math.max(1, Math.ceil(days / Math.max(2, Math.floor((w - L - R) / 70))));
    for (let d = dayKey(x0) + DAY; d <= x1; d += every * DAY) {
      if (X(d) < L + 14 || X(d) > w - R - 14) continue;
      g.fillText(fmtDay(d), X(d), h - B + 6);
    }
    // marks
    for (const s of series) {
      g.strokeStyle = g.fillStyle = s.color;
      if (s.dots) {
        const many = s.points.length;
        g.globalAlpha = s.alpha || (many > 1500 ? 0.18 : many > 400 ? 0.28 : 0.45);
        const rad = many > 1500 ? 1.8 : many > 400 ? 2.3 : 3;
        for (const p of s.points) {
          g.beginPath();
          g.arc(X(p.x), Y(p.y), rad, 0, Math.PI * 2);
          g.fill();
        }
        g.globalAlpha = 1;
      } else {
        g.lineWidth = 2;
        g.lineJoin = g.lineCap = "round";
        g.beginPath();
        s.points.forEach((p, i) => (i ? g.lineTo(X(p.x), Y(p.y)) : g.moveTo(X(p.x), Y(p.y))));
        g.stroke();
        // circles on each point only while there's room for them
        if (s.points.length <= 45) for (const p of s.points) {
          g.beginPath();
          g.arc(X(p.x), Y(p.y), 4, 0, Math.PI * 2);
          g.fillStyle = css("--card");
          g.fill();
          g.lineWidth = 2;
          g.stroke();
        }
      }
    }
    if (!c.width || !c.height) return; // a hidden page: nothing to draw yet, it draws when shown
    const base = g.getImageData(0, 0, c.width, c.height);
    // hover: the nearest day across the lines, with a crosshair
    c.onmousemove = (e) => {
      const r = c.getBoundingClientRect(), mx = e.clientX - r.left;
      let best = null;
      for (const p of pts) if (!best || Math.abs(X(p.x) - mx) < Math.abs(X(best.x) - mx)) best = p;
      if (!best || Math.abs(X(best.x) - mx) > 40) return c.onmouseleave();
      g.putImageData(base, 0, 0);
      g.strokeStyle = css("--cross") || "rgba(255,255,255,0.35)";
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(Math.round(X(best.x)) + 0.5, T);
      g.lineTo(Math.round(X(best.x)) + 0.5, h - B);
      g.stroke();
      showTip(tipFor ? tipFor(best, series) : defaultTip(best, series, fmt), e.clientX, e.clientY);
    };
    c.onmouseleave = () => {
      g.putImageData(base, 0, 0);
      hideTip();
    };
    c.onclick = (e) => {
      const r = c.getBoundingClientRect(), mx = e.clientX - r.left;
      let best = null;
      for (const p of pts) if (p.p && (!best || Math.abs(X(p.x) - mx) < Math.abs(X(best.x) - mx))) best = p;
      if (best && Math.abs(X(best.x) - mx) < 12) window.desk.openAnalysis(best.p.at);
    };
  }
  function defaultTip(best, series, fmt) {
    const k = best.k != null ? best.k : dayKey(best.x);
    const rows = series
      .map((s) => ({ s, p: s.points.find((p) => (p.k != null ? p.k : dayKey(p.x)) === k) }))
      .filter((r) => r.p)
      .map((r) => `<div><span class="sw" style="background:${r.s.color}"></span>${esc(r.s.name)} <b>${fmt(r.p.y)}</b>${r.p.n ? ` <span style="color:var(--dim)">· ${r.p.n} play${r.p.n === 1 ? "" : "s"}</span>` : ""}</div>`);
    const when = period === "month" ? new Date(k).toLocaleDateString(undefined, { month: "long", year: "numeric" }) : period === "week" ? `Week of ${fmtDate(k)}` : fmtDate(k);
    return `<div style="color:var(--dim)">${when}</div>${rows.join("")}`;
  }

  // horizontal bars: [{label, value, n}]
  function barChart(el, rows, fmt = (v) => pct(v), opts = {}) {
    legend(el, []);
    if (!rows.length) return noData(el);
    const { c, g, w, h } = canvasIn(el);
    g.font = "600 12px Outfit, Segoe UI, sans-serif";
    const L = Math.max(...rows.map((r) => g.measureText(r.label).width)) + 14, R = opts.counts ? 132 : 64;
    const lo = Math.max(0, Math.floor(Math.min(...rows.map((r) => r.value)) - 1)), hi = 100;
    const band = Math.min(30, (h - 6) / rows.length), bh = Math.max(8, band - 8);
    const X = (v) => L + ((v - lo) / (hi - lo)) * (w - L - R);
    const hits = [];
    rows.forEach((r, i) => {
      const y = 3 + i * band + (band - bh) / 2;
      g.fillStyle = css("--dim");
      g.textAlign = "right";
      g.textBaseline = "middle";
      g.fillText(r.label, L - 8, y + bh / 2);
      g.fillStyle = css("--s1");
      const x1 = Math.max(L + 4, X(r.value));
      // a value from only a play or two is drawn fainter
      if (opts.counts && r.n < 3) g.globalAlpha = r.n === 1 ? 0.4 : 0.65;
      g.beginPath();
      g.roundRect(L, y, x1 - L, bh, [0, 4, 4, 0]);
      g.fill();
      g.globalAlpha = 1;
      g.fillStyle = css("--text");
      g.textAlign = "left";
      const vt = fmt(r.value);
      g.fillText(vt, x1 + 6, y + bh / 2);
      if (opts.counts) {
        g.fillStyle = css("--dim");
        g.font = "500 11px Outfit, Segoe UI, sans-serif";
        g.fillText(`${r.n} play${r.n === 1 ? "" : "s"}`, x1 + 12 + g.measureText(vt).width + 4, y + bh / 2);
        g.font = "600 12px Outfit, Segoe UI, sans-serif";
      }
      hits.push({ y0: y - 4, y1: y + bh + 4, r });
    });
    c.onmousemove = (e) => {
      const b = c.getBoundingClientRect(), my = e.clientY - b.top;
      const hit = hits.find((x) => my >= x.y0 && my <= x.y1);
      if (!hit) return hideTip();
      showTip(`<b>${esc(hit.r.label)}</b> ${fmt(hit.r.value)}<div style="color:var(--dim)">over ${hit.r.n} play${hit.r.n === 1 ? "" : "s"}</div>`, e.clientX, e.clientY);
    };
    c.onmouseleave = hideTip;
  }

  // ---------- overview ----------
  // averages per day, or per week / month over long ranges, so the lines stay readable
  let period = "day";
  function periodFor(plays) {
    if (!plays.length) return "day";
    const span = (plays[plays.length - 1].at - plays[0].at) / DAY;
    return span > 400 ? "month" : span > 75 ? "week" : "day";
  }
  function periodKey(t) {
    const d = new Date(dayKey(t));
    if (period === "week") d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // from Monday
    if (period === "month") d.setDate(1);
    return d.getTime();
  }
  const periodLen = () => (period === "month" ? 30.4 * DAY : period === "week" ? 7 * DAY : DAY);
  function byDay(plays, get, agg = avg) {
    const m = new Map();
    for (const p of plays) {
      const v = get(p);
      if (v == null || !isFinite(v)) continue;
      const k = periodKey(p.at);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(v);
    }
    return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([k, vs]) => ({ x: k + periodLen() / 2, y: agg(vs), n: vs.length, k }));
  }
  const periodWord = () => (period === "month" ? "month's" : period === "week" ? "week's" : "day's");
  // a value longer than a number (a dan's name) gets the smaller one-line style, with the whole text on hover
  const tile = (k, v, s) => {
    const plain = String(v).replace(/<[^>]+>/g, "");
    const long = plain.length > 12;
    return `<div class="tile"><div class="k">${k}</div><div class="v${long ? " long" : ""}"${long ? ` title="${plain.replace(/"/g, "&quot;")}"` : ""}>${v}</div>${s ? `<div class="s">${s}</div>` : ""}</div>`;
  };
  function renderOverview(ps) {
    const accs = ps.map((p) => p.acc).filter((a) => a != null);
    const top = ps.reduce((a, p) => (p.acc != null && (!a || p.acc > a.acc) ? p : a), null);
    const mins = Math.round(ps.reduce((a, p) => a + (p.lengthMs || 0), 0) / 60000);
    const clears = ps.filter((p) => p.cleared);
    $("#tiles").innerHTML = [
      tile("Plays", ps.length, `${new Set(ps.map((p) => p.checksum)).size} maps`),
      tile("Average", pct(avg(accs)), ""),
      tile("Best", pct(top && top.acc), top ? esc(mapName(top)) : ""),
      tile("New PBs", ps.filter((p) => p.pb && p.prevBest != null).length, ""),
      tile("Dan clears", clears.length, clears.length ? esc(clears[clears.length - 1].version || clears[clears.length - 1].title) : ""),
      tile("Time played", mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`, "map time, finished plays"),
    ].join("");

    const s1 = css("--s1"), s2 = css("--s2"), s3 = css("--s3"), s4 = css("--s4");
    period = periodFor(ps);
    const sub = (id, text) => {
      const el = $(id) && $(id).closest(".card").querySelector(".sub");
      if (el) el.textContent = text;
    };
    sub("#cAcc", `each play, and the ${periodWord()} average`);
    sub("#cHands", `${periodWord()} average`);
    sub("#cPat", `${periodWord()} average`);
    timeChart(
      $("#cAcc"),
      [
        { name: "Each play", color: s1, dots: true, points: ps.filter((p) => p.acc != null).map((p) => ({ x: p.at, y: p.acc, p })) },
        { name: `${periodWord()[0].toUpperCase()}${periodWord().slice(1)} average`, color: s1, points: byDay(ps, (p) => p.acc) },
      ],
      {
        tipFor: (best, series) => {
          if (best.p) return `<div style="color:var(--dim)">${fmtWhen(best.p.at)}</div><div>${esc(mapName(best.p))} ${best.p.keys}K${playRate(best.p) !== 1 ? ` ${rateTag(playRate(best.p))}` : ""}</div><b>${pct(best.p.acc)}</b>${best.p.pb && best.p.prevBest != null ? ` <span style="color:var(--gold)">NEW PB</span>` : ""}`;
          return defaultTip(best, series.slice(1), pct);
        },
      }
    );
    timeChart($("#cHands"), [
      { name: "Left", color: s1, points: byDay(ps, (p) => (p.hands.find((h) => h.label === "Left") || {}).acc) },
      { name: "Right", color: s2, points: byDay(ps, (p) => (p.hands.find((h) => h.label === "Right") || {}).acc) },
    ].filter((s) => s.points.length));
    // fixed colour per pattern (1.10's old "chord" family, jumpstream and handstream together, is left out)
    const PAT = [["stream", "Streams", s1], ["jumpstream", "Jumpstream", s2], ["handstream", "Handstream", css("--s6")], ["jack", "Jacks", s3], ["chordjack", "Chordjacks", s4], ["ln", "LN", css("--s5")]];
    timeChart(
      $("#cPat"),
      PAT.map(([k, name, color]) => ({ name, color, points: byDay(ps, (p) => (p.patterns && (p.patterns.find((x) => x.k === k) || {}).acc)) })).filter((s) => s.points.length)
    );
    // fingers: one key mode at a time (the chosen one, or the one played most)
    let keys = view.keys !== "all" ? +view.keys : null;
    if (!keys) {
      const n = {};
      for (const p of ps) n[p.keys] = (n[p.keys] || 0) + 1;
      keys = +Object.keys(n).sort((a, b) => n[b] - n[a])[0] || null;
    }
    const f = new Map();
    for (const p of ps.filter((p) => p.keys === keys))
      p.fingers.forEach((x, i) => {
        if (x.acc == null) return;
        if (!f.has(i)) f.set(i, { label: x.label, vs: [] });
        f.get(i).vs.push(x.acc);
      });
    $("#cFing").closest(".card").querySelector(".sub").textContent = keys ? `${keys}K, average over the range` : "average over the range";
    barChart($("#cFing"), [...f.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => ({ label: v.label, value: avg(v.vs), n: v.vs.length })));
    // every rate you've played, each on its own row: the card grows to fit them, and spans the
    // width when there are many
    const rm = new Map();
    for (const p of ps) {
      if (p.acc == null) continue;
      const k = Math.round(playRate(p) * 100) / 100;
      if (!rm.has(k)) rm.set(k, []);
      rm.get(k).push(p.acc);
    }
    const rrows = [...rm.entries()].sort((a, b) => a[0] - b[0]);
    const rateEl = $("#cRate");
    rateEl.closest(".card").classList.toggle("wide", rrows.length > 12);
    rateEl.style.height = `${Math.max(220, rrows.length * 24 + 8)}px`;
    sub("#cRate", `average accuracy at each rate · ${rrows.length} rate${rrows.length === 1 ? "" : "s"}`);
    barChart(rateEl, rrows.map(([k, vs]) => ({ label: `${k.toFixed(2)}x`, value: avg(vs), n: vs.length })), (v) => pct(v), { counts: true });
    timeChart($("#cRel"), [{ name: "Release", color: s3, points: byDay(ps, (p) => p.release && p.release.abs) }], { fmt: (v) => `${v.toFixed(1)}ms`, minPad: 1 });
  }

  // ---------- maps and personal bests ----------
  function renderMaps() {
    if (isStd()) return renderStdMaps();
    const lazerOf = (p) => (p.lazerAcc != null ? p.lazerAcc : p.stableAcc);
    const m = new Map();
    for (const p of filtered()) {
      const k = `${p.checksum}|${rateTag(p.rate)}`;
      let r = m.get(k);
      if (!r) m.set(k, (r = { p, title: mapName(p), artist: p.artist, keys: p.keys, rate: playRate(p), plays: 0, best: null, pbAt: 0, last: 0 }));
      r.plays++;
      const a = lazerOf(p);
      if (a != null && (r.best == null || a > r.best)) (r.best = a), (r.pbAt = p.at);
      r.last = Math.max(r.last, p.at);
    }
    let rows = [...m.values()];
    if (view.q) rows = rows.filter((r) => `${r.title} ${r.artist}`.toLowerCase().includes(view.q));
    const k = view.sort, dir = view.up ? 1 : -1;
    rows.sort((a, b) => (typeof a[k] === "string" ? a[k].localeCompare(b[k]) : (a[k] || 0) - (b[k] || 0)) * dir);
    document.querySelectorAll("#mapTable th").forEach((th) => {
      th.classList.toggle("sort", th.dataset.s === k);
      th.classList.toggle("up", th.dataset.s === k && view.up);
    });
    $("#mapTable tbody").innerHTML =
      rows
        .slice(0, 500)
        .map((r) => `<tr><td class="map">${esc(r.title)}<div class="a">${esc(r.artist)}</div></td><td>${r.keys}K</td><td>${rateTag(r.rate)}</td><td>${r.plays}</td><td class="pbv">${pct(r.best)}</td><td class="wide-only">${r.pbAt ? fmtDate(r.pbAt) : "–"}</td><td>${fmtWhen(r.last)}</td></tr>`)
        .join("") || `<tr><td colspan="7" class="notyet">No maps match.</td></tr>`;
  }

  // ---------- plays ----------
  let detailed = new Set();
  function renderPlays() {
    if (isStd()) return renderStdPlays();
    const ps = filtered().slice().reverse().slice(0, 300);
    $("#playTable tbody").innerHTML =
      ps
        .map((p) => {
          const d = p.predicted ? p.acc - p.predicted.acc : null;
          return `<tr><td>${fmtWhen(p.at)}</td><td class="map">${esc(mapName(p))}<div class="a">${esc(p.artist)}${p.imported ? (p.source === "lazer" ? `<span class="imp" title="Imported from osu!lazer's replays (lazer accuracy)">from lazer</span>` : p.source === "lazer-stable" ? `<span class="imp" title="An osu!stable play, imported from the copy in osu!lazer's files">from osu!</span>` : `<span class="imp" title="Imported from osu!'s local scores">from osu!</span>`) : ""}</div></td><td>${p.keys}K</td><td>${rateTag(playRate(p))}</td><td class="${p.pb && p.prevBest != null ? "pbv" : ""}">${pct(p.acc)}${p.pb && p.prevBest != null ? " · PB" : ""}</td><td class="wide-only">${p.predicted ? `${pct(p.predicted.acc)} <span class="${d >= 0 ? "cleared" : "notyet"}">${d >= 0 ? "+" : ""}${d.toFixed(2)}</span>` : "–"}</td><td><button class="open" data-at="${p.at}">${detailed.has(p.at) ? "Analyze" : "Summary"}</button></td></tr>`;
        })
        .join("") || `<tr><td colspan="7" class="notyet">No plays in this range.</td></tr>`;
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button.open");
    if (b) window.desk.openAnalysis(+b.dataset.at);
  });

  // ---------- dans ----------
  function renderDans() {
    // a dan's whole history counts, not just the range
    const ps = all.filter((p) => p.isDan && (view.keys === "all" || p.keys === +view.keys));
    const m = new Map();
    for (const p of ps) {
      let r = m.get(p.checksum);
      if (!r) m.set(p.checksum, (r = { name: p.version || p.title, title: p.title, keys: p.keys, best: null, firstClear: null, tries: 0, last: 0, msd: null }));
      r.tries++;
      if (p.acc != null && (r.best == null || p.acc > r.best)) r.best = p.acc;
      if (p.cleared && !r.firstClear) r.firstClear = p.at;
      r.last = Math.max(r.last, p.at);
      if (p.dan && p.dan.msd != null) r.msd = p.dan.msd;
    }
    const rows = [...m.values()].sort((a, b) => (a.keys - b.keys) || ((a.msd || 0) - (b.msd || 0)) || a.name.localeCompare(b.name));
    const cleared = rows.filter((r) => r.firstClear);
    const highest = cleared.slice().sort((a, b) => (b.msd || 0) - (a.msd || 0))[0];
    $("#danTiles").innerHTML = [
      tile("Courses tried", rows.length, ""),
      tile("Cleared", cleared.length, ""),
      tile("Hardest cleared", highest ? esc(highest.name) : "–", highest && highest.msd != null ? `MSD ${highest.msd.toFixed(2)}` : ""),
      tile("Latest clear", cleared.length ? fmtDay(Math.max(...cleared.map((r) => r.firstClear))) : "–", ""),
    ].join("");
    $("#danTable tbody").innerHTML =
      rows
        .map((r) => `<tr><td class="map">${esc(r.name)}${r.title && r.title !== r.name ? `<div class="a">${esc(r.title)}</div>` : ""}</td><td>${r.keys}K</td><td>${r.firstClear ? `<span class="cleared">✓ Cleared</span>` : `<span class="notyet">Not yet</span>`}</td><td>${pct(r.best)}</td><td class="wide-only">${r.firstClear ? fmtDate(r.firstClear) : "–"}</td><td>${r.tries}</td><td>${fmtWhen(r.last)}</td></tr>`)
        .join("") || `<tr><td colspan="7" class="notyet">No dan course plays saved yet.</td></tr>`;
  }

  // ---------- old plays from osu! (its local scores, scores.db) ----------
  const imp = { info: null, running: false, state: null, result: null, confirm: false, player: null };
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  async function importRefresh() {
    if (!window.desk.importInfo) return;
    try {
      imp.info = await window.desk.importInfo();
      if (window.desk.lazerInfo) imp.lazer = await window.desk.lazerInfo();
      if (imp.info && imp.info.running) imp.running = true;
    } catch {
      imp.info = null;
    }
    renderImport();
  }
  function importNote() {
    const i = imp.info;
    if (imp.running) {
      const st = imp.state || {};
      if (st.step === "songs") return `Looking through your Songs folder for the maps… ${st.done} of ${st.total} folders`;
      if (st.step === "lazerfiles") return `Looking through osu!lazer's files… ${st.done} of ${st.total} new files (only the first time takes long)`;
      if (st.step === "lazerreplays") return `Reading lazer's replays… ${st.done} of ${st.total}`;
      if (st.step === "plays") return `Reading your plays… ${st.done} of ${st.total}`;
      return "Getting started…";
    }
    if (imp.result) {
      const r = imp.result;
      if (r.error) return `<span class="err">${esc(r.error)}</span>`;
      if (r.removed != null) return `<span class="ok">Removed ${plural(r.removed, "imported play")}.</span>`;
      if (r.lazer && r.none) return `No osu!mania replays in osu!lazer's files.`;
      const extra = [
        r.dup ? `${r.dup} already saved` : "",
        r.noMap ? `${plural(r.noMap, "map")} not in your Songs folder` : "",
        r.convert ? `${r.convert} on maps made for another mode (converts)` : "",
        r.failed ? `${r.failed} couldn't be read` : "",
      ].filter(Boolean);
      // both modes come in together: say how many of each
      const split = !r.lazer && r.addedStd ? ` (${[r.addedMania ? `${r.addedMania} osu!mania` : "", `${r.addedStd} osu!standard`].filter(Boolean).join(", ")})` : "";
      const det = [r.withBreakdown ? `${r.withBreakdown} with accuracy per pattern and finger` : "", r.withReplay ? `${r.withReplay} standard with per-key accuracy and aim` : ""].filter(Boolean);
      return `<span class="ok">Added ${plural(r.added, "play")}${r.lazer ? ` from osu!lazer (${esc(r.player)})` : ""}${split}${det.length ? `, ${det.join(" and ")}, from their replays` : ""}.</span>${r.stopped ? " Stopped early." : ""}${extra.length ? ` ${esc(extra.join(", "))}.` : ""}`;
    }
    if (!i || !i.ok) {
      if (i && i.reason === "noscores") return `<span class="err">No scores.db in ${esc(i.folder || "that folder")}. Choose the folder that has osu!.exe in it.</span>`;
      if (i && i.reason === "read") return `<span class="err">Couldn't read scores.db in ${esc(i.folder)}.</span>`;
      return "Bring in your osu! local scores, so the prediction and these charts don't start empty. Couldn't find your osu! folder yet: open osu! with tosu running, or choose the folder.";
    }
    const who = i.players.find((p) => p.name === (imp.player || i.player));
    // the player picked above the list's own counts only when it's the one info counted
    const counted = who && who.name === i.player;
    const kinds = who ? [who.mania ? plural(who.mania, "osu!mania score") : "", who.std ? plural(who.std, "osu!standard score") : ""].filter(Boolean).join(" and ") : "";
    const fresh = counted && i.fresh ? `, ${i.freshMania != null && i.freshStd ? [i.freshMania ? `${i.freshMania} mania` : "", `${i.freshStd} standard`].filter(Boolean).join(" and ") + " not saved here yet" : `${i.fresh} not saved here yet`}` : counted ? ", all saved here already" : "";
    return `${kinds ? `${kinds} by ${esc(who.name)}` : "No osu!mania or osu!standard scores"} in ${esc(i.folder)}${fresh}${i.skipped ? ` (${plural(i.skipped, "score")} skipped last time: map not in your Songs folder)` : ""}. Both modes come in together. Scores whose replay osu! still has also get accuracy per pattern and finger (mania) or per key, with aim (standard).`;
  }
  function renderImport() {
    const card = $("#importCard");
    if (!card) return;
    card.hidden = !(view.tab === "plays" || !all.length);
    const i = imp.info;
    $("#imNote").innerHTML = importNote();
    const prog = $("#imProg");
    prog.hidden = !imp.running;
    if (imp.running) {
      const st = imp.state || {};
      prog.firstElementChild.style.width = st.total ? `${Math.round((st.done / st.total) * 100)}%` : "0%";
    }
    const btns = [];
    if (imp.running) btns.push(`<button data-imp="stop">Stop</button>`);
    else {
      if (i && i.ok && i.players.length > 1) btns.push(`<select id="imPlayer" title="Whose scores">${i.players.map((p) => `<option value="${esc(p.name)}"${p.name === (imp.player || i.player) ? " selected" : ""}>${esc(p.name)} (${p.n})</option>`).join("")}</select>`);
      btns.push(`<button class="main" data-imp="run"${i && i.ok ? "" : " disabled"}>Import all my old plays from osu!</button>`);
      btns.push(`<button data-imp="pick">${i && i.ok ? "Other folder…" : "Choose osu! folder…"}</button>`);
      if (window.desk.lazerRun) {
        btns.push(`<button class="main" data-imp="lazer" title="Your osu!mania plays from osu!lazer, read from the replays in lazer's files${imp.lazer && imp.lazer.folder ? ` (${esc(imp.lazer.folder)})` : ""}">Add lazer mania scores</button>`);
        if (imp.lazer && !imp.lazer.ok) btns.push(`<button data-imp="lazerpick">Choose lazer folder…</button>`);
      }
      const n = all.filter((p) => p.imported).length;
      if (n) btns.push(`<button class="warn" data-imp="undo">${imp.confirm ? `Remove ${plural(n, "play")}? Click again` : "Remove imported plays"}</button>`);
    }
    $("#imBtns").innerHTML = btns.join("");
  }
  document.addEventListener("change", (e) => {
    if (e.target.id === "imPlayer") (imp.player = e.target.value), (imp.result = null), renderImport();
  });
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-imp]");
    if (!b || b.disabled) return;
    const what = b.dataset.imp;
    if (what !== "undo") imp.confirm = false;
    if (what === "stop") return window.desk.importStop();
    if (what === "lazerpick") {
      imp.result = null;
      imp.lazer = await window.desk.lazerPick();
      if (imp.lazer && imp.lazer.reason === "nolazer") imp.result = { error: `No "files" folder in ${imp.lazer.folder}. Choose osu!lazer's data folder (usually %APPDATA%\\osu).` };
      return renderImport();
    }
    if (what === "lazer") {
      imp.running = true;
      imp.result = null;
      imp.state = null;
      renderImport();
      try {
        imp.result = await window.desk.lazerRun({});
        if (imp.result && imp.result.reason === "nolazer") imp.lazer = { ok: false };
      } catch (err) {
        imp.result = { error: String((err && err.message) || err) };
      }
      imp.running = false;
      if (imp.result && imp.result.added && view.range) {
        const rb = document.querySelector('#range [data-v="0"]');
        if (rb) rb.click();
      }
      return importRefresh();
    }
    if (what === "pick") {
      imp.result = null;
      imp.info = await window.desk.importPick();
      imp.player = null;
      return renderImport();
    }
    if (what === "undo") {
      if (!imp.confirm) {
        imp.confirm = true;
        renderImport();
        setTimeout(() => imp.confirm && ((imp.confirm = false), renderImport()), 5000);
        return;
      }
      imp.confirm = false;
      imp.result = await window.desk.importUndo();
      return importRefresh();
    }
    if (what === "run") {
      imp.running = true;
      imp.result = null;
      imp.state = null;
      renderImport();
      try {
        imp.result = await window.desk.importRun({ player: imp.player || (imp.info && imp.info.player) });
      } catch (err) {
        imp.result = { error: String((err && err.message) || err) };
      }
      imp.running = false;
      // old plays are mostly outside the last 30 days: show all of them
      if (imp.result && imp.result.added && view.range) {
        const b = document.querySelector('#range [data-v="0"]');
        if (b) b.click();
      }
      importRefresh();
    }
  });
  window.desk.on("importProgress", (st) => {
    if (st && st.step === "done") return;
    imp.state = st;
    imp.running = true;
    renderImport();
  });
  // the hub can open a tab ("Import my old plays" opens Plays)
  window.addEventListener("message", (e) => {
    const b = e.data && e.data.kmt === "tab" && document.querySelector(`#tabs [data-tab="${e.data.tab}"]`);
    if (b) b.click();
  });

  // ---------- osu!standard ----------
  // std plays have mode "osu"; mania plays have no mode
  const stdBest = new Set(); // plays that set a new best pp on their map and mods
  function pickMode() {
    all = raw.filter((p) => (isStd() ? p.mode === "osu" : p.mode !== "osu"));
    stdBest.clear();
    if (isStd()) {
      const best = new Map();
      for (const p of all) {
        if (p.failed || p.pp == null) continue;
        const k = `${p.checksum}|${modsOf(p)}`;
        if (best.has(k) && p.pp > best.get(k)) stdBest.add(p.at);
        if (!best.has(k) || p.pp > best.get(k)) best.set(k, p.pp);
      }
    }
  }
  const modsOf = (p) => String(p.mods || "").replace(/^\+/, "").toUpperCase();
  const modsTag = (p) => modsOf(p) || "NM";
  const num = (v, d = 0) => (v == null || !isFinite(v) ? "–" : v.toFixed(d));
  const ppTag = (v) => (v == null || !isFinite(v) ? "–" : `${Math.round(v)}pp`);
  const starTag = (v) => (v == null || !isFinite(v) ? "–" : `${v.toFixed(2)}★`);
  const objectsOf = (p) => (Array.isArray(p.counts) ? p.counts.slice(0, 4).reduce((a, b) => a + (b || 0), 0) : 0);
  const missesOf = (p) => (Array.isArray(p.counts) && p.counts[3] != null ? p.counts[3] : null);
  const stdName = (p) => `${mapName(p)}${modsOf(p) ? ` +${modsOf(p)}` : ""}`;
  const MANIA_PLAYS_HEAD = $("#playTable thead").innerHTML, MANIA_MAPS_HEAD = $("#mapTable thead").innerHTML, MANIA_HINT = $("#playHint").textContent;
  const STD_PLAYS_HEAD = `<tr><th>When</th><th>Map</th><th>Mods</th><th>Stars</th><th>Accuracy</th><th>pp</th><th>Misses</th><th class="wide-only">UR</th><th></th></tr>`;
  const STD_MAPS_HEAD = `<tr><th data-s="title">Map</th><th data-s="mods">Mods</th><th data-s="stars">Stars</th><th data-s="plays">Plays</th><th data-s="best">Best</th><th data-s="pp">Best pp</th><th data-s="last">Last played</th></tr>`;
  let shownMode = null;
  function applyMode() {
    if (shownMode === mode) return;
    shownMode = mode;
    const std = isStd();
    $("#keys").hidden = std;
    $("#maniaGrid").hidden = std;
    $("#stdGrid").hidden = !std;
    const dans = document.querySelector('#tabs [data-tab="dans"]');
    dans.hidden = std;
    if (std && view.tab === "dans") {
      view.tab = "overview";
      for (const x of document.querySelectorAll("#tabs button")) x.classList.toggle("on", x.dataset.tab === "overview");
      for (const s of document.querySelectorAll(".tab")) s.classList.toggle("on", s.id === "overview");
    }
    $("#playTable thead").innerHTML = std ? STD_PLAYS_HEAD : MANIA_PLAYS_HEAD;
    $("#mapTable thead").innerHTML = std ? STD_MAPS_HEAD : MANIA_MAPS_HEAD;
    $("#playHint").textContent = std ? "Open a play for where your clicks landed, accuracy per key and its hit errors. Plays whose replay wasn't read only have their summary." : MANIA_HINT;
    $("#empty").textContent = $("#empty").dataset[std ? "osu" : "mania"];
    $("#q").value = "";
    view.q = "";
  }

  function renderStdOverview(ps) {
    const s1 = css("--s1"), s2 = css("--s2"), s3 = css("--s3"), s4 = css("--s4");
    const done = ps.filter((p) => !p.failed);
    const accs = ps.map((p) => p.acc).filter((a) => a != null && isFinite(a));
    const urs = ps.map((p) => p.ur).filter((a) => a != null && isFinite(a));
    const topAcc = ps.reduce((a, p) => (p.acc != null && (!a || p.acc > a.acc) ? p : a), null);
    const topPp = done.reduce((a, p) => (p.pp != null && (!a || p.pp > a.pp) ? p : a), null);
    // like the profile's pp: the best play on each map, the best counting most (x 0.95 each step down)
    const best = new Map();
    for (const p of done) if (p.pp != null && isFinite(p.pp) && (!best.has(p.checksum) || p.pp > best.get(p.checksum))) best.set(p.checksum, p.pp);
    const weighted = [...best.values()].sort((a, b) => b - a).reduce((a, v, i) => a + v * 0.95 ** i, 0);
    // the star range you play most (1★ wide)
    const sc = new Map();
    for (const p of ps) if (p.stars != null && isFinite(p.stars)) sc.set(Math.floor(p.stars), (sc.get(Math.floor(p.stars)) || 0) + 1);
    const most = [...sc.entries()].sort((a, b) => b[1] - a[1])[0];
    const miss = ps.map(missesOf).filter((m) => m != null);
    $("#tiles").innerHTML = [
      tile("Plays", ps.length, `${new Set(ps.map((p) => p.checksum)).size} maps`),
      tile("Average", pct(avg(accs)), topAcc ? `best ${pct(topAcc.acc)}` : ""),
      tile("Average UR", num(avg(urs)), urs.length ? `steadiest ${num(Math.min(...urs))}` : ""),
      tile("Top pp", ppTag(topPp && topPp.pp), topPp ? esc(stdName(topPp)) : ""),
      tile("Weighted pp", best.size ? `${Math.round(weighted)}` : "–", best.size ? `${best.size} map${best.size === 1 ? "" : "s"}, as on your profile` : ""),
      tile("Most played", most ? `${most[0]}–${most[0] + 1}★` : "–", most ? `${most[1]} play${most[1] === 1 ? "" : "s"}` : ""),
      tile("Misses", miss.length ? num(avg(miss), 1) : "–", "per play"),
    ].join("");

    period = periodFor(ps);
    const W = periodWord(), Wc = `${W[0].toUpperCase()}${W.slice(1)}`;
    const sub = (id, text) => {
      const el = $(id) && $(id).closest(".card").querySelector(".sub");
      if (el) el.textContent = text;
    };
    sub("#sAcc", `each play, and the ${W} average`);
    sub("#sPp", `${W} best and average`);
    sub("#sUr", `each play, and the ${W} average (lower is steadier)`);
    sub("#sStarT", `${W} average and hardest`);
    sub("#sKeys", `${W} accuracy per key, plays with the replay read`);
    sub("#sAim", `${W} average, share of the circle's radius, plays with the replay read`);
    sub("#sMiss", `${W} average`);
    const playTip = (p, extra) => `<div style="color:var(--dim)">${fmtWhen(p.at)}</div><div>${esc(stdName(p))}${p.stars != null ? ` · ${starTag(p.stars)}` : ""}</div>${extra}`;
    const dotTip = (extra) => (best, series) => (best.p ? playTip(best.p, extra(best.p)) : defaultTip(best, series.filter((s) => !s.dots), pct));
    timeChart(
      $("#sAcc"),
      [
        { name: "Each play", color: s1, dots: true, points: ps.filter((p) => p.acc != null).map((p) => ({ x: p.at, y: p.acc, p })) },
        { name: `${Wc} average`, color: s1, points: byDay(ps, (p) => p.acc) },
      ],
      { tipFor: dotTip((p) => `<b>${pct(p.acc)}</b>${p.pp != null ? ` · ${ppTag(p.pp)}` : ""}${stdBest.has(p.at) ? ` <span style="color:var(--gold)">NEW BEST</span>` : ""}`) }
    );
    const ppFmt = (v) => `${Math.round(v)}`;
    timeChart(
      $("#sPp"),
      [
        { name: `${Wc} best`, color: css("--gold") || s4, points: byDay(done, (p) => p.pp, (vs) => Math.max(...vs)) },
        { name: `${Wc} average`, color: s1, points: byDay(done, (p) => p.pp) },
      ].filter((s) => s.points.length),
      { fmt: ppFmt, minPad: 5, tipFor: (b, series) => defaultTip(b, series, (v) => `${Math.round(v)}pp`) }
    );
    const urFmt = (v) => v.toFixed(0);
    timeChart(
      $("#sUr"),
      [
        { name: "Each play", color: s3, dots: true, points: ps.filter((p) => p.ur != null && isFinite(p.ur)).map((p) => ({ x: p.at, y: p.ur, p })) },
        { name: `${Wc} average`, color: s3, points: byDay(ps, (p) => p.ur) },
      ],
      { fmt: urFmt, minPad: 2, tipFor: (b, series) => (b.p ? playTip(b.p, `UR <b>${num(b.p.ur, 1)}</b> · ${pct(b.p.acc)}`) : defaultTip(b, series.slice(1), (v) => v.toFixed(1))) }
    );
    // what stars you're comfortable at: the average accuracy in each half star
    const bm = new Map();
    for (const p of ps) {
      if (p.acc == null || p.stars == null || !isFinite(p.stars)) continue;
      const k = Math.floor(p.stars * 2) / 2;
      if (!bm.has(k)) bm.set(k, []);
      bm.get(k).push(p.acc);
    }
    const brows = [...bm.entries()].sort((a, b) => a[0] - b[0]);
    const starEl = $("#sStars");
    starEl.style.height = `${Math.max(220, brows.length * 24 + 8)}px`;
    barChart(starEl, brows.map(([k, vs]) => ({ label: `${k.toFixed(1)}–${(k + 0.5).toFixed(1)}★`, value: avg(vs), n: vs.length })), (v) => pct(v), { counts: true });
    const stFmt = (v) => `${v.toFixed(1)}★`;
    timeChart(
      $("#sStarT"),
      [
        { name: "Hardest", color: s2, points: byDay(ps, (p) => p.stars, (vs) => Math.max(...vs)) },
        { name: "Average", color: s1, points: byDay(ps, (p) => p.stars) },
      ].filter((s) => s.points.length),
      { fmt: stFmt, minPad: 0.2, tipFor: (b, series) => defaultTip(b, series, (v) => `${v.toFixed(2)}★`) }
    );
    // per key, from the replay (K1, K2, and mouse buttons when used)
    const withKeys = ps.filter((p) => Array.isArray(p.stdKeys) && p.stdKeys.length);
    const keyNames = ["K1", "K2", "M1", "M2"].filter((k) => withKeys.some((p) => p.stdKeys.some((x) => x.key === k && x.n >= 20)));
    const KC = [s1, s2, s3, s4];
    timeChart(
      $("#sKeys"),
      keyNames
        .map((k, i) => ({ name: k, color: KC[i], points: byDay(withKeys, (p) => { const x = p.stdKeys.find((y) => y.key === k); return x && x.n >= 20 ? x.acc : null; }) }))
        .filter((s) => s.points.length)
    );
    // aim: how far from the centre, and overshoot (+) / undershoot (−) along the path
    const withAim = ps.filter((p) => p.aim && p.aim.r);
    const aFmt = (v) => `${Math.abs(v) < 10 && v % 1 ? v.toFixed(1) : v.toFixed(0)}%`;
    timeChart(
      $("#sAim"),
      [
        { name: "From the centre", color: s1, points: byDay(withAim, (p) => p.aim.r.dist * 100) },
        { name: "Overshoot (+) / undershoot (−)", color: s2, points: byDay(withAim, (p) => p.aim.r.along * 100) },
      ].filter((s) => s.points.length),
      { fmt: aFmt, minPad: 1, tipFor: (b, series) => defaultTip(b, series, (v) => `${v.toFixed(1)}%`) }
    );
    timeChart(
      $("#sMiss"),
      [
        { name: "Per play", color: css("--s5") || s2, points: byDay(ps, missesOf) },
        { name: "Per 1000 objects", color: s3, points: byDay(ps, (p) => { const m = missesOf(p), o = objectsOf(p); return m != null && o ? (m / o) * 1000 : null; }) },
      ].filter((s) => s.points.length),
      { fmt: (v) => v.toFixed(v % 1 ? 1 : 0), minPad: 0.5, tipFor: (b, series) => defaultTip(b, series, (v) => v.toFixed(1)) }
    );
  }

  // each standard map's playstyle (StdStyle): saved with newer plays, asked of the app for older ones
  const stdStyles = new Map();
  const stdStylesAsked = new Set();
  function stdStyleTag(p) {
    const x = stdStyles.get(String(p.checksum || "").toLowerCase());
    const name = (x && x.name) || p.style;
    return name ? ` <span class="stdstyle"${x && x.color ? ` style="color:${esc(x.color)}"` : ""}>${esc(name)}</span>` : "";
  }
  function askStdStyles(ps) {
    if (!window.desk || !window.desk.stdStyles) return;
    const want = [...new Set(ps.map((p) => String(p.checksum || "").toLowerCase()))].filter((c) => c && !stdStylesAsked.has(c));
    if (!want.length) return;
    want.forEach((c) => stdStylesAsked.add(c));
    window.desk.stdStyles(want).then((r) => {
      let got = false;
      for (const [c, x] of Object.entries(r || {})) { stdStyles.set(c, x); got = true; }
      if (got && isStd()) { if (view.tab === "maps") renderStdMaps(); else if (view.tab === "plays") renderStdPlays(); }
    }).catch(() => {});
  }
  function renderStdPlays() {
    const ps = filtered().slice().reverse().slice(0, 300);
    $("#playTable tbody").innerHTML =
      ps
        .map((p) => {
          const pb = stdBest.has(p.at);
          return `<tr><td>${fmtWhen(p.at)}</td><td class="map">${esc(mapName(p))}<div class="a">${esc(p.artist)}${stdStyleTag(p)}${p.failed ? ` <span class="imp">failed</span>` : ""}${p.imported ? `<span class="imp" title="Imported from osu!'s local scores">from osu!</span>` : ""}</div></td><td>${esc(modsTag(p))}</td><td>${starTag(p.stars)}</td><td>${pct(p.acc)}${p.grade ? ` <span class="notyet">${esc(p.grade)}</span>` : ""}</td><td class="${pb ? "pbv" : ""}">${ppTag(p.pp)}${pb ? " · PB" : ""}</td><td>${missesOf(p) == null ? "–" : `${missesOf(p)}×`}</td><td class="wide-only">${num(p.ur, 1)}</td><td><button class="open" data-at="${p.at}">${detailed.has(p.at) ? "Analyze" : "Summary"}</button></td></tr>`;
        })
        .join("") || `<tr><td colspan="9" class="notyet">No plays in this range.</td></tr>`;
    askStdStyles(ps);
  }

  function renderStdMaps() {
    const m = new Map();
    for (const p of filtered()) {
      const k = `${p.checksum}|${modsOf(p)}`;
      let r = m.get(k);
      if (!r) m.set(k, (r = { title: mapName(p), artist: p.artist, rec: p, mods: modsTag(p), stars: p.stars, plays: 0, best: null, pp: null, last: 0 }));
      r.plays++;
      if (p.acc != null && (r.best == null || p.acc > r.best)) r.best = p.acc;
      if (!p.failed && p.pp != null && (r.pp == null || p.pp > r.pp)) r.pp = p.pp;
      if (p.stars != null) r.stars = p.stars;
      r.last = Math.max(r.last, p.at);
    }
    let rows = [...m.values()];
    if (view.q) rows = rows.filter((r) => `${r.title} ${r.artist}`.toLowerCase().includes(view.q));
    const k = ["title", "mods", "stars", "plays", "best", "pp", "last"].includes(view.sort) ? view.sort : "last", dir = view.up ? 1 : -1;
    rows.sort((a, b) => (typeof a[k] === "string" ? a[k].localeCompare(b[k]) : (a[k] || 0) - (b[k] || 0)) * dir);
    document.querySelectorAll("#mapTable th").forEach((th) => {
      th.classList.toggle("sort", th.dataset.s === k);
      th.classList.toggle("up", th.dataset.s === k && view.up);
    });
    $("#mapTable tbody").innerHTML =
      rows
        .slice(0, 500)
        .map((r) => `<tr><td class="map">${esc(r.title)}<div class="a">${esc(r.artist)}${stdStyleTag(r.rec)}</div></td><td>${esc(r.mods)}</td><td>${starTag(r.stars)}</td><td>${r.plays}</td><td>${pct(r.best)}</td><td class="pbv">${ppTag(r.pp)}</td><td>${fmtWhen(r.last)}</td></tr>`)
        .join("") || `<tr><td colspan="7" class="notyet">No maps match.</td></tr>`;
    askStdStyles(rows.slice(0, 500).map((r) => r.rec));
  }

  // the hub's mode switch: switch without reloading
  window.addEventListener("message", (e) => {
    if (!e.data || e.data.kmt !== "mode") return;
    const m = e.data.mode === "osu" ? "osu" : "mania";
    modePicked = true;
    if (m === mode) return;
    mode = m;
    pickMode();
    render();
  });

  function render() {
    hideTip();
    applyMode();
    if (!isStd()) buildKeys();
    renderImport();
    $("#empty").hidden = all.length > 0;
    document.querySelector("main").classList.toggle("blank", !all.length);
    if (!all.length) return document.querySelectorAll(".tab").forEach((s) => (s.style.display = "none"));
    document.querySelectorAll(".tab").forEach((s) => (s.style.display = ""));
    if (view.tab === "overview") (isStd() ? renderStdOverview : renderOverview)(filtered());
    else if (view.tab === "maps") renderMaps();
    else if (view.tab === "plays") renderPlays();
    else renderDans();
  }

  let firstLoad = true;
  async function load() {
    // osu!standard plays (mode "osu", no key count) aren't part of these mania views
    if (firstLoad) {
      try {
        const st = (await window.desk.getSettings()) || {};
        if (!modePicked && st.hubMode === "osu") mode = "osu";
      } catch {}
    }
    raw = ((await window.desk.historyAll()) || []).slice().sort((a, b) => a.at - b.at);
    pickMode();
    // never picked a range yet, and most of your plays are older than 30 days (imported ones):
    // start on all of them
    if (firstLoad && !savedView && all.length && all.filter((p) => p.at < Date.now() - 30 * DAY).length > all.length / 2) view.range = 0;
    if (firstLoad) showRange();
    firstLoad = false;
    detailed = new Set((await window.desk.playsWithAnalysis()) || []);
    try {
      mapRates = (window.desk.historyRates && (await window.desk.historyRates())) || {};
    } catch {
      mapRates = {};
    }
    render();
    if (!imp.running) importRefresh();
  }
  window.desk.on("historyChanged", load);
  window.desk.on("playSaved", load);
  window.desk.on("libraryChanged", load);
  let rz = 0;
  window.addEventListener("resize", () => {
    clearTimeout(rz);
    rz = setTimeout(render, 120);
  });
  load();
})();
