// The play analysis window: one finished play in detail, from history.jsonl and its plays/<at>.json.
(() => {
  const $ = (s) => document.querySelector(s);
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const pct = (a, d = 2) => (a == null || !isFinite(a) ? "–" : `${a.toFixed(d)}%`);
  const mmss = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;
  const PTS = [300, 300, 200, 100, 50, 0];
  const JUDGE = ["MAX", "300", "200", "100", "50", "MISS"];
  const PAT = { s: ["Streams", "--s1"], j: ["Jumpstream", "--s2"], h: ["Handstream", "--s6"], k: ["Jacks", "--s3"], c: ["Chordjacks", "--s4"], l: ["LN", "--s5"] };
  const at = +new URLSearchParams(location.search).get("at");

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

  // ---------- drawing ----------
  function canvasIn(el) {
    el.innerHTML = "";
    const c = document.createElement("canvas");
    el.appendChild(c);
    const dpr = window.devicePixelRatio || 1, w = el.clientWidth, h = el.clientHeight;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const g = c.getContext("2d", { willReadFrequently: true });
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.font = "600 11px Outfit, Segoe UI, sans-serif";
    return { c, g, w, h };
  }
  const noData = (el, t) => (el.innerHTML = `<div class="nodata">${esc(t)}</div>`);
  function legend(el, series, min = 2) {
    const old = el.previousElementSibling && el.previousElementSibling.classList.contains("legend") ? el.previousElementSibling : null;
    if (old) old.remove();
    if (series.length < min) return;
    const lg = document.createElement("div");
    lg.className = "legend";
    lg.innerHTML = series.map((s) => `<span><i${s.dot ? ' class="dot"' : ""} style="background:${s.color}"></i>${esc(s.name)}</span>`).join("");
    el.before(lg);
  }
  function niceTicks(lo, hi, n) {
    const span = hi - lo || 1, step0 = span / n, mag = 10 ** Math.floor(Math.log10(step0));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) || mag * 10;
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(6));
    return out;
  }
  // lines over a numeric x; hover shows every series at the nearest x
  function lineChart(el, series, { xFmt, yFmt = (v) => pct(v), yMax, tipHead, dots } = {}) {
    legend(el, series);
    const pts = series.flatMap((s) => s.points);
    if (pts.length < 2) return noData(el, "Not enough to draw");
    const { c, g, w, h } = canvasIn(el);
    const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x)) || x0 + 1;
    let y0 = Math.min(...pts.map((p) => p.y)), y1 = Math.max(...pts.map((p) => p.y));
    const pad = Math.max(0.3, (y1 - y0) * 0.1);
    y0 -= pad;
    y1 = Math.min(yMax != null ? yMax : Infinity, y1 + pad);
    if (y1 <= y0) y1 = y0 + 1;
    const ticks = niceTicks(y0, y1, 4);
    const L = Math.max(...ticks.map((t) => g.measureText(yFmt(t)).width)) + 12, R = 12, T = 8, B = 22;
    const X = (x) => L + ((x - x0) / (x1 - x0 || 1)) * (w - L - R), Y = (y) => T + (1 - (y - y0) / (y1 - y0)) * (h - T - B);
    g.strokeStyle = css("--grid") || "rgba(255,255,255,0.07)";
    g.fillStyle = css("--dim");
    g.textAlign = "right";
    g.textBaseline = "middle";
    for (const t of ticks) {
      if (t < y0 || t > y1) continue;
      g.beginPath();
      g.moveTo(L, Math.round(Y(t)) + 0.5);
      g.lineTo(w - R, Math.round(Y(t)) + 0.5);
      g.stroke();
      g.fillText(yFmt(t), L - 6, Y(t));
    }
    g.textAlign = "center";
    g.textBaseline = "top";
    // a label once (play numbers: #1 #2, not #1 #1 #1 between two plays)
    const shown = new Set();
    for (const t of niceTicks(x0, x1, Math.max(2, Math.floor((w - L - R) / 80)))) {
      const label = String(xFmt ? xFmt(t) : t);
      if (shown.has(label) || X(t) < L + 10 || X(t) > w - R - 10) continue;
      shown.add(label);
      g.fillText(label, X(t), h - B + 6);
    }
    for (const s of series) {
      g.strokeStyle = g.fillStyle = s.color;
      g.lineWidth = 2;
      g.lineJoin = g.lineCap = "round";
      g.beginPath();
      s.points.forEach((p, i) => (i ? g.lineTo(X(p.x), Y(p.y)) : g.moveTo(X(p.x), Y(p.y))));
      g.stroke();
      if (dots)
        for (const p of s.points) {
          g.beginPath();
          g.arc(X(p.x), Y(p.y), p.mark ? 5.5 : 3.5, 0, Math.PI * 2);
          g.fillStyle = p.mark ? css("--gold") : s.color;
          g.fill();
        }
    }
    if (!c.width || !c.height) return; // a hidden page: nothing to draw yet, it draws when shown
    const base = g.getImageData(0, 0, c.width, c.height);
    const frame = { L, R, x0, x1 };
    c.onmousemove = (e) => {
      const b = c.getBoundingClientRect(), mx = e.clientX - b.left;
      let best = null;
      for (const p of pts) if (!best || Math.abs(X(p.x) - mx) < Math.abs(X(best.x) - mx)) best = p;
      if (!best) return;
      g.putImageData(base, 0, 0);
      g.strokeStyle = css("--cross") || "rgba(255,255,255,0.35)";
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(Math.round(X(best.x)) + 0.5, T);
      g.lineTo(Math.round(X(best.x)) + 0.5, h - B);
      g.stroke();
      const rows = series
        .map((s) => {
          let q = null;
          for (const p of s.points) if (!q || Math.abs(p.x - best.x) < Math.abs(q.x - best.x)) q = p;
          return q ? `<div><span class="sw" style="background:${s.color}"></span>${esc(s.name)} <b>${yFmt(q.y)}</b>${q.note ? ` <span style="color:var(--dim)">${esc(q.note)}</span>` : ""}</div>` : "";
        })
        .join("");
      showTip(`<div style="color:var(--dim)">${tipHead ? tipHead(best) : xFmt ? xFmt(best.x) : best.x}</div>${rows}`, e.clientX, e.clientY);
    };
    c.onmouseleave = () => {
      g.putImageData(base, 0, 0);
      hideTip();
    };
    return frame;
  }

  // ---------- the skill timeline (4K): MinaCalc's rating of each part, on the accuracy chart's time axis ----------
  const SKILL = { stream: ["Stream", "--s1"], jumpstream: ["Jumpstream", "--s2"], handstream: ["Handstream", "--s6"], jackspeed: ["Jack speed", "--s3"], chordjack: ["Chordjack", "--s4"] };
  const SKILL_ALL = [["stream", "Stream"], ["jumpstream", "Jumpstream"], ["handstream", "Handstream"], ["stamina", "Stamina"], ["jackspeed", "Jack speed"], ["chordjack", "Chordjack"], ["technical", "Technical"]];
  // frame: the accuracy chart's { L, R, x0, x1 }; notes: the play's judged notes (played ms); t0: the first one's time
  function skillChart(el, tl, frame, notes, rate, t0) {
    const parts = tl.parts.filter((p) => p.overall != null).map((p) => ({ ...p, x: p.t / rate - t0, a: p.from / rate - t0, b: p.to / rate - t0 }));
    const leads = Object.keys(SKILL).filter((k) => parts.some((p) => p.lead === k));
    legend(el, [{ name: "Difficulty (MSD)", color: css("--text") }].concat(leads.map((k) => ({ name: `Leans on ${SKILL[k][0].toLowerCase()}`, color: css(SKILL[k][1]) }))));
    if (parts.length < 2) return noData(el, "The map is too short to split into parts");
    const { c, g, w, h } = canvasIn(el);
    const { L, R, x0, x1 } = frame;
    const B = 22, BAND = 12, T = 8, plotB = h - B - BAND - 8;
    const X = (x) => L + ((Math.max(x0, Math.min(x1, x)) - x0) / (x1 - x0 || 1)) * (w - L - R);
    let y0 = Math.min(...parts.map((p) => p.overall)), y1 = Math.max(...parts.map((p) => p.overall));
    const pad = Math.max(1, (y1 - y0) * 0.15);
    y0 = Math.max(0, y0 - pad);
    y1 += pad;
    const Y = (y) => T + (1 - (y - y0) / (y1 - y0)) * (plotB - T);
    // grid and axes, as the accuracy chart
    g.strokeStyle = "rgba(255,255,255,0.07)";
    g.fillStyle = css("--dim");
    g.textAlign = "right";
    g.textBaseline = "middle";
    for (const t of niceTicks(y0, y1, 3)) {
      if (t < y0 || t > y1) continue;
      g.beginPath();
      g.moveTo(L, Math.round(Y(t)) + 0.5);
      g.lineTo(w - R, Math.round(Y(t)) + 0.5);
      g.stroke();
      g.fillText(String(t), L - 6, Y(t));
    }
    g.textAlign = "center";
    g.textBaseline = "top";
    for (const t of niceTicks(x0, x1, Math.max(2, Math.floor((w - L - R) / 80)))) if (X(t) >= L + 10 && X(t) <= w - R - 10) g.fillText(mmss(t), X(t), h - B + 6);
    // the band: each part from halfway after the one before to halfway before the next, in its leading skill's colour
    const edges = parts.map((p, i) => [i ? (parts[i - 1].x + p.x) / 2 : p.a, i < parts.length - 1 ? (p.x + parts[i + 1].x) / 2 : p.b]);
    const by = h - B - BAND - 2;
    // runs of the same skill as one block, with a 2px gap where the skill changes
    for (let i = 0; i < parts.length; ) {
      let j = i;
      while (j + 1 < parts.length && parts[j + 1].lead === parts[i].lead) j++;
      const xa = Math.round(X(edges[i][0])), xb = Math.round(X(edges[j][1])) - (j < parts.length - 1 ? 2 : 0);
      g.fillStyle = css((SKILL[parts[i].lead] || SKILL.stream)[1]);
      g.beginPath();
      g.roundRect(xa, by, Math.max(1, xb - xa), BAND, 3);
      g.fill();
      i = j + 1;
    }
    // the line: overall difficulty of each part
    g.strokeStyle = css("--text");
    g.lineWidth = 2;
    g.lineJoin = g.lineCap = "round";
    g.beginPath();
    parts.forEach((p, i) => (i ? g.lineTo(X(p.x), Y(p.overall)) : g.moveTo(X(p.x), Y(p.overall))));
    g.stroke();
    if (!c.width || !c.height) return; // a hidden page: nothing to draw yet, it draws when shown
    const base = g.getImageData(0, 0, c.width, c.height);
    c.onmousemove = (e) => {
      const b = c.getBoundingClientRect(), mx = e.clientX - b.left;
      let best = null;
      for (const p of parts) if (!best || Math.abs(X(p.x) - mx) < Math.abs(X(best.x) - mx)) best = p;
      g.putImageData(base, 0, 0);
      g.strokeStyle = "rgba(255,255,255,0.35)";
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(Math.round(X(best.x)) + 0.5, T);
      g.lineTo(Math.round(X(best.x)) + 0.5, h - B);
      g.stroke();
      g.fillStyle = css("--text");
      g.beginPath();
      g.arc(X(best.x), Y(best.overall), 4, 0, Math.PI * 2);
      g.fill();
      const inPart = notes.filter((n) => n.t - t0 >= best.a && n.t - t0 < best.b);
      const acc = accOf(inPart.reduce((cc, n) => (cc[n.j]++, cc), [0, 0, 0, 0, 0, 0]));
      const top = SKILL_ALL.slice().sort((p, q) => (best[q[0]] || 0) - (best[p[0]] || 0)).slice(0, 3);
      const lead = SKILL[best.lead] || SKILL.stream;
      showTip(
        `<div style="color:var(--dim)">${mmss(Math.max(0, best.a))}–${mmss(best.b)}</div>` +
          `<div>Difficulty <b>${best.overall.toFixed(2)}</b></div>` +
          `<div><span class="sw" style="background:${css(lead[1])}"></span>Leans on <b>${lead[0].toLowerCase()}</b></div>` +
          `<div style="color:var(--dim)">${top.map(([k, n]) => `${n} ${(best[k] || 0).toFixed(1)}`).join(" · ")}</div>` +
          (acc != null ? `<div>Your accuracy here <b>${pct(acc)}</b></div>` : ""),
        e.clientX,
        e.clientY,
      );
    };
    c.onmouseleave = () => {
      g.putImageData(base, 0, 0);
      hideTip();
    };
  }
  // horizontal bars: rows [{label, value, color, note}]
  function barChart(el, rows, { fmt = (v) => pct(v), lo = null, hi = null, tipFor } = {}) {
    legend(el, []);
    if (!rows.length) return noData(el, "Nothing to show");
    const { c, g, w, h } = canvasIn(el);
    g.font = "600 12px Outfit, Segoe UI, sans-serif";
    const L = Math.max(...rows.map((r) => g.measureText(r.label).width)) + 14, R = 70;
    const vmin = lo != null ? lo : Math.max(0, Math.floor(Math.min(...rows.map((r) => r.value)) - 1));
    const vmax = hi != null ? hi : Math.max(...rows.map((r) => r.value)) || 1;
    const band = Math.min(30, (h - 6) / rows.length), bh = Math.max(8, band - 8);
    const X = (v) => L + ((v - vmin) / (vmax - vmin || 1)) * (w - L - R);
    const hits = [];
    rows.forEach((r, i) => {
      const y = 3 + i * band + (band - bh) / 2;
      g.fillStyle = css("--dim");
      g.textAlign = "right";
      g.textBaseline = "middle";
      g.fillText(r.label, L - 8, y + bh / 2);
      g.fillStyle = r.color || css("--s1");
      const x1 = Math.max(L + 4, X(r.value));
      g.beginPath();
      g.roundRect(L, y, x1 - L, bh, [0, 4, 4, 0]);
      g.fill();
      g.fillStyle = css("--text");
      g.textAlign = "left";
      g.fillText(fmt(r.value), x1 + 6, y + bh / 2);
      hits.push({ y0: y - 4, y1: y + bh + 4, r });
    });
    c.onmousemove = (e) => {
      const b = c.getBoundingClientRect(), my = e.clientY - b.top;
      const hit = hits.find((x) => my >= x.y0 && my <= x.y1);
      if (!hit) return hideTip();
      showTip(tipFor ? tipFor(hit.r) : `<b>${esc(hit.r.label)}</b> ${fmt(hit.r.value)}${hit.r.note ? `<div style="color:var(--dim)">${esc(hit.r.note)}</div>` : ""}`, e.clientX, e.clientY);
    };
    c.onmouseleave = hideTip;
  }

  // what analysis-std.js draws with
  const KIT = { $, css, esc, pct, mmss, showTip, hideTip, canvasIn, noData, niceTicks, lineChart, barChart, legendFor: (el, series) => legend(el, series, 1) };

  // ---------- the play ----------
  let rec = null, data = null, all = [], cmp = null, cmpRec = null, detailed = new Set();
  function accOf(c) {
    const n = c.reduce((a, b) => a + b, 0);
    return n ? (c.reduce((a, v, j) => a + v * PTS[j], 0) / (300 * n)) * 100 : null;
  }
  function notesOf(d) {
    const rate = d.rate || 1;
    return d.notes.map((n, i) => ({ t: n[0] / rate, col: n[1], ln: !!n[2], j: d.judgements[i] === "-" ? null : +d.judgements[i], p: d.patterns[i] })).filter((n) => n.j != null).sort((a, b) => a.t - b.t);
  }
  function runCurve(notes) {
    const t0 = notes[0].t, step = Math.max(1, Math.floor(notes.length / 400)), run = [];
    let sum = 0;
    notes.forEach((n, i) => {
      sum += PTS[n.j];
      if (i % step === 0 || i === notes.length - 1) run.push({ x: n.t - t0, y: (sum / (300 * (i + 1))) * 100 });
    });
    return run;
  }
  // the other plays of this map (same rate) that have their detail saved
  function setupCompare() {
    const others = all.filter((p) => p.checksum === rec.checksum && p.at !== rec.at && Math.abs((p.rate || 1) - (rec.rate || 1)) < 0.001 && detailed.has(p.at)).sort((a, b) => b.at - a.at);
    $("#cmpCard").hidden = !others.length || !(data && data.judgements);
    if ($("#cmpCard").hidden) return;
    const best = others.reduce((b, p) => (!b || p.acc > b.acc ? p : b), null);
    $("#cmpSel").innerHTML = `<option value="">nothing</option>` + others.map((p) => `<option value="${p.at}">${new Date(p.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} · ${pct(p.acc)}${p === best ? " · your best" : ""}</option>`).join("");
    if (cmpRec) $("#cmpSel").value = String(cmpRec.at);
  }
  async function pickCompare(at) {
    cmpRec = at ? all.find((p) => p.at === +at) : null;
    cmp = cmpRec ? await window.desk.playLoad(cmpRec.at) : null;
    render();
  }
  function compareTable(notes) {
    if (!cmp || !cmp.judgements) return "";
    const other = notesOf(cmp);
    const per = (ns) => {
      const o = {};
      for (const n of ns) (o[n.p] ||= [0, 0, 0, 0, 0, 0])[n.j]++;
      return o;
    };
    const a = per(notes), b = per(other);
    const cnt = (ns) => ns.reduce((c, n) => (c[n.j]++, c), [0, 0, 0, 0, 0, 0]);
    const ca = cnt(notes), cb = cnt(other);
    const d = (x, y, inv) => {
      if (x == null || y == null) return "";
      const v = x - y;
      return `<span class="${(inv ? -v : v) >= 0 ? "up" : "down"}">${v >= 0 ? "+" : ""}${v.toFixed(2)}${inv ? "" : "%"}</span>`;
    };
    const rows = [[`Accuracy`, rec.acc, cmpRec.acc]].concat(Object.keys(PAT).filter((k) => (a[k] && a[k].reduce((x, y) => x + y, 0) >= 10) || (b[k] && b[k].reduce((x, y) => x + y, 0) >= 10)).map((k) => [PAT[k][0], a[k] ? accOf(a[k]) : null, b[k] ? accOf(b[k]) : null]));
    return `<table><thead><tr><th></th><th>This play</th><th>${esc(new Date(cmpRec.at).toLocaleDateString())}</th><th>Change</th></tr></thead><tbody>${rows.map(([l, x, y]) => `<tr><td>${esc(l)}</td><td>${pct(x)}</td><td>${pct(y)}</td><td>${d(x, y)}</td></tr>`).join("")}<tr><td>Misses</td><td>${ca[5]}</td><td>${cb[5]}</td><td>${(() => { const v = ca[5] - cb[5]; return `<span class="${v <= 0 ? "up" : "down"}">${v > 0 ? "+" : ""}${v}</span>`; })()}</td></tr></tbody></table>`;
  }

  // ---------- the verdict, and the rest of the prediction ----------
  const CODE = { s: "stream", j: "jumpstream", h: "handstream", k: "jack", c: "chordjack", l: "ln" };
  // your plays from before this one, as the prediction saw them
  function modelBefore() {
    if (!window.MFPredict || !rec) return null;
    return MFPredict.build(all.filter((p) => p.at < rec.at), rec.keys, rec.at);
  }
  // MAX:300, misses and hardest parts: as saved with the play, or worked out now for older plays
  function predExtra() {
    const pr = rec.predicted;
    if (!pr || !window.MFPredict) return {};
    if (pr.mapa != null || pr.weak) return { mapa: pr.mapa, misses: pr.misses, weak: pr.weak || [] };
    const model = modelBefore(), msd = rec.dan && rec.dan.msd;
    if (!model || !model.ready || msd == null) return {};
    const notes = data && data.notes && data.patterns ? data.notes.map((n, i) => ({ t: n[0] / (data.rate || 1), p: CODE[data.patterns[i]] || "stream" })) : null;
    const counts = {};
    if (notes) for (const n of notes) counts[n.p] = (counts[n.p] || 0) + 1;
    const sv = MFPredict.svOf ? { sv: MFPredict.svOf(rec), kind: MFPredict.svKindOf(rec) } : null;
    const p = MFPredict.predict(model, msd, notes ? counts : null, sv);
    if (!p || p.outside) return {};
    return { mapa: p.mapa, misses: notes ? p.misses : null, weak: notes ? MFPredict.weakSections(model, msd, notes, { sv }) : [] };
  }
  function renderVerdict(more) {
    const box = $("#verdictBox");
    if (!window.MFPredict) return (box.innerHTML = "");
    const v = MFPredict.verdict(rec, modelBefore());
    let weak = "";
    if (more.weak && more.weak.length) {
      const judged = data && data.judgements ? notesOf(data) : [];
      const t0 = judged.length ? judged[0].t : 0;
      weak = `<div class="predmore" title="10-second parts of the map rated before the play by their patterns and how dense they are, with your per-pattern accuracy. Times are from the first note, like the chart below.">Predicted hardest parts: ${more.weak
        .map((w) => {
          const got = judged.length ? accOf(judged.filter((n) => n.t >= w.from && n.t < w.to).reduce((c, n) => (c[n.j]++, c), [0, 0, 0, 0, 0, 0])) : null;
          return `<b>${esc(MFPredict.weakLabel(w, t0))}</b> (${pct(w.acc, 1)} predicted${got != null ? `, you got <span class="${got >= w.acc ? "up" : "down"}">${pct(got, 1)}</span>` : ""})`;
        })
        .join(", ")}</div>`;
    }
    box.innerHTML = MFPredict.verdictHTML(v) + weak;
  }

  function render() {
    hideTip();
    if (!rec) {
      $("#title").textContent = "Play not found";
      $("main").innerHTML = `<div id="empty">This play isn't in your saved history.</div>`;
      return;
    }
    // osu!standard plays have their own page (analysis-std.js)
    if (rec.mode === "osu" && window.StdAnalysis) {
      $("#watchReplay").hidden = !(data && data.vaultFile);
      return window.StdAnalysis.render({ rec, data, all, K: KIT });
    }
    document.title = `${rec.title} [${rec.version}] · analysis`;
    $("#watchReplay").hidden = !(data && data.vaultFile);
    $("#title").textContent = `${rec.artist ? rec.artist + " - " : ""}${rec.title}`;
    const pr = rec.predicted;
    const diff = pr ? rec.acc - pr.acc : null;
    $("#meta").innerHTML = [
      `[${esc(rec.version)}]`,
      `${rec.keys}K`,
      rec.rate && rec.rate !== 1 ? `${+rec.rate.toFixed(2)}x` : "",
      rec.mods ? esc(rec.mods) : "",
      new Date(rec.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }),
      rec.pb && rec.prevBest != null ? `<span class="pbv">NEW PB</span>` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const c = rec.counts || [0, 0, 0, 0, 0, 0];
    const more = predExtra();
    const moreBits = [];
    if (more.mapa != null) moreBits.push(`MAX:300 ${MFPredict.ratio(more.mapa)}, you ${c[1] ? MFPredict.ratio(c[0] / c[1]) : "all MAX"}`);
    if (more.misses != null) moreBits.push(`misses ${more.misses < 0.5 ? "0" : `~${Math.round(more.misses)}`}, you ${c[5]}`);
    $("#tiles").innerHTML = [
      ["Accuracy", pct(rec.acc), rec.grade || ""],
      ["Predicted", pr ? pct(pr.acc) : "–", pr ? `<span class="${diff >= 0 ? "up" : "down"}">${diff >= 0 ? "+" : ""}${diff.toFixed(2)}%</span> · ${pr.lo.toFixed(1)}–${pr.hi.toFixed(1)}%${moreBits.length ? `<br>${moreBits.join(" · ")}` : ""}` : "needs 6 plays with MSD"],
      ["Judgements", `${c[0]} / ${c[1]}`, `200 ${c[2]} · 100 ${c[3]} · 50 ${c[4]} · miss ${c[5]}`],
      ["MSD", rec.dan && rec.dan.msd != null ? rec.dan.msd.toFixed(2) : "–", rec.stars != null ? `${rec.stars.toFixed(2)}★` : ""],
      ["pp", rec.pp != null ? Math.round(rec.pp) : "–", rec.pauses ? `${rec.pauses} pause${rec.pauses === 1 ? "" : "s"}` : "no pauses"],
      ["LN release", rec.release ? `${rec.release.abs.toFixed(1)}ms` : "–", rec.release ? `${Math.abs(rec.release.mean).toFixed(1)}ms ${rec.release.mean >= 0 ? "late" : "early"} on average` : "no long notes"],
    ]
      .map(([k, v, s]) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`)
      .join("");

    renderVerdict(more);
    renderHistory();
    setupCompare();
    const detail = !!(data && data.judgements);
    for (const id of ["#cCurve", "#cLoss", "#cPat", "#cJudge", "#cHold"]) $(id).closest(".card").hidden = !detail;
    if (!detail) $("#skillCard").hidden = true;
    $("#nodetail").hidden = detail;
    if (!detail) {
      const fresh = Date.now() - rec.at < 90000;
      $("#nodetail").innerHTML = fresh && !(rec && rec.partial)
        ? `<b>Saving this play's detail…</b><span>It shows up here in a moment.</span>`
        : rec && rec.partial
          ? `<b>No detail for this play</b><span>The app started partway through this play (it was restarted or updated mid-song), so it couldn't follow every note. Its accuracy and judgements are osu!'s own and are kept; it's left out of the prediction and the pattern charts.</span>`
          : `<b>No detail for this play</b><span>The accuracy curve, patterns, judgements per key and hold times are saved for plays finished with version 2.0 or newer. This one only has its summary.</span>`;
      return;
    }
    const rate = data.rate || 1;
    const notes = data.notes.map((n, i) => ({ t: n[0] / rate, col: n[1], ln: !!n[2], j: data.judgements[i] === "-" ? null : +data.judgements[i], p: data.patterns[i] }))
      .filter((n) => n.j != null)
      .sort((a, b) => a.t - b.t);
    if (!notes.length) return;

    // the curve: running accuracy, and each of ~40 parts on its own
    const t0 = notes[0].t, t1 = notes[notes.length - 1].t;
    let sum = 0;
    const run = [], step = Math.max(1, Math.floor(notes.length / 400));
    notes.forEach((n, i) => {
      sum += PTS[n.j];
      if (i % step === 0 || i === notes.length - 1) run.push({ x: n.t - t0, y: (sum / (300 * (i + 1))) * 100 });
    });
    const parts = Math.max(8, Math.min(48, Math.round((t1 - t0) / 4000)));
    const bins = Array.from({ length: parts }, () => [0, 0, 0, 0, 0, 0]);
    for (const n of notes) bins[Math.min(parts - 1, Math.floor(((n.t - t0) / (t1 - t0 || 1)) * parts))][n.j]++;
    const sec = bins.map((b, i) => ({ x: ((i + 0.5) / parts) * (t1 - t0), y: accOf(b), note: `${b.reduce((a, v) => a + v, 0)} notes` })).filter((p) => p.y != null);
    const series = [
      { name: "Running total", color: css("--s1"), points: run },
      { name: "Each part", color: css("--s2"), points: sec },
    ];
    if (cmp && cmp.judgements) {
      const other = notesOf(cmp);
      if (other.length) series.push({ name: `Running total, ${new Date(cmpRec.at).toLocaleDateString()}`, color: css("--s3"), points: runCurve(other) });
    }
    const frame = lineChart($("#cCurve"), series, { xFmt: mmss, yMax: 100.2 });
    renderSkills(frame, notes, rate, t0);
    $("#cmpBody").innerHTML = compareTable(notes);

    // accuracy lost per pattern, and accuracy on each
    const per = {};
    for (const n of notes) (per[n.p] ||= [0, 0, 0, 0, 0, 0])[n.j]++;
    const total = notes.length;
    const loss = Object.entries(per)
      .map(([k, cc]) => ({ k, cc, lost: (cc.reduce((a, v, j) => a + v * (300 - PTS[j]), 0) / (300 * total)) * 100, n: cc.reduce((a, b) => a + b, 0) }))
      .sort((a, b) => b.lost - a.lost);
    barChart($("#cLoss"), loss.filter((x) => x.lost >= 0.005).map((x) => ({ label: (PAT[x.k] || [x.k])[0], value: x.lost, color: css((PAT[x.k] || [0, "--s1"])[1]), note: `${x.n} notes (${((x.n / total) * 100).toFixed(0)}% of the map)` })), { fmt: (v) => `−${v.toFixed(2)}%`, lo: 0 });
    const pats = loss.filter((x) => x.n >= 10).sort((a, b) => Object.keys(PAT).indexOf(a.k) - Object.keys(PAT).indexOf(b.k));
    $("#patSub").textContent = "patterns with 10+ notes";
    barChart($("#cPat"), pats.map((x) => ({ label: PAT[x.k][0], value: accOf(x.cc), color: css(PAT[x.k][1]), note: `${x.n} notes` })));

    // judgements per key
    const keys = data.keys;
    const byKey = Array.from({ length: keys }, () => [0, 0, 0, 0, 0, 0]);
    for (const n of notes) byKey[n.col][n.j]++;
    const names = data.fingers && data.fingers.length === keys ? data.fingers : byKey.map((_, i) => `Key ${i + 1}`);
    $("#cJudge").innerHTML = `<div class="tablewrap"><table class="mini"><thead><tr><th>Key</th>${JUDGE.map((j) => `<th>${j}</th>`).join("")}<th>Acc</th></tr></thead><tbody>${byKey
      .map((c, i) => `<tr><td>${esc(names[i])}</td>${c.map((v) => `<td>${v}</td>`).join("")}<td class="pbv">${pct(accOf(c))}</td></tr>`)
      .join("")}</tbody></table></div>`;

    renderHolds(names);
    $("#note").textContent = data.replay ? "" : "Hold times come from the replay osu! saves for the play. None was found for this one.";
  }

  // asked for once per play; the chart is drawn again with the page
  let skillTl = null, skillAsked = false;
  function renderSkills(frame, notes, rate, t0) {
    const card = $("#skillCard");
    if (data.keys !== 4 || !frame) return (card.hidden = true);
    if (!skillAsked) {
      skillAsked = true;
      window.desk.skillTimeline({ notes: data.notes, keys: data.keys, rate, key: `play:${at}` }).then((r) => {
        skillTl = r && !r.error && Array.isArray(r.parts) ? r : { error: (r && r.error) || "No answer" };
        render();
      });
    }
    card.hidden = !!(skillTl && skillTl.error);
    if (!skillTl) return noData($("#cSkill"), "Rating each part…");
    if (skillTl.error) return;
    $("#skillSub").textContent = `MinaCalc's rating of each ${Math.round(skillTl.window / 1000)} seconds, coloured by the skill it leans on${skillTl.ln >= 0.3 ? " (long notes count as taps here)" : ""}`;
    skillChart($("#cSkill"), skillTl, frame, notes, rate, t0);
  }

  function renderHolds(names) {
    const el = $("#cHold");
    if (!data.holds || !data.holds.some((h) => h.length)) return noData(el, "No replay was found for this play, so there are no hold times");
    el.innerHTML = `<div class="holds" style="grid-template-columns:repeat(${Math.min(4, data.holds.length)},minmax(0,1fr))">${data.holds
      .map((h, i) => {
        const s = h.slice().sort((a, b) => a - b);
        const med = s.length ? s[Math.floor(s.length / 2)] : null;
        return `<div class="k"><div class="l"><span>${esc(names[i])}</span><b>${med != null ? med + "ms" : "–"}</b></div><canvas data-i="${i}"></canvas></div>`;
      })
      .join("")}</div>`;
    const max = 250, bw = 5;
    const hists = data.holds.map((h) => {
      const b = new Array(max / bw).fill(0);
      for (const v of h) b[Math.min(b.length - 1, Math.floor(v / bw))]++;
      return b;
    });
    const top = Math.max(1, ...hists.flat());
    el.querySelectorAll("canvas").forEach((c) => {
      const i = +c.dataset.i, b = hists[i];
      const dpr = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      const g = c.getContext("2d");
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const bwPx = w / b.length;
      g.fillStyle = css("--s3");
      b.forEach((v, k) => {
        if (!v) return;
        const bh = (v / top) * (h - 14);
        g.fillRect(k * bwPx + 0.5, h - 12 - bh, Math.max(1, bwPx - 1), bh);
      });
      g.fillStyle = css("--dim");
      g.font = "600 10px Outfit, Segoe UI, sans-serif";
      g.textBaseline = "bottom";
      g.textAlign = "left";
      g.fillText("0", 0, h);
      g.textAlign = "right";
      g.fillText(`${max}ms+`, w, h);
      c.onmousemove = (e) => {
        const r = c.getBoundingClientRect(), k = Math.max(0, Math.min(b.length - 1, Math.floor(((e.clientX - r.left) / r.width) * b.length)));
        showTip(`<b>${esc(names[i])}</b> ${k * bw}–${k * bw + bw}ms${k === b.length - 1 ? "+" : ""}<div>${b[k]} tap${b[k] === 1 ? "" : "s"} of ${data.holds[i].length}</div>`, e.clientX, e.clientY);
      };
      c.onmouseleave = hideTip;
    });
  }

  function renderHistory() {
    const same = all.filter((p) => p.checksum === rec.checksum && Math.abs((p.rate || 1) - (rec.rate || 1)) < 0.001).sort((a, b) => a.at - b.at);
    $("#histSub").textContent = `${same.length} play${same.length === 1 ? "" : "s"} at ${+(rec.rate || 1).toFixed(2)}x, this one in gold`;
    if (same.length < 2) return noData($("#cHist"), "This is your only play on the map so far");
    lineChart($("#cHist"), [{ name: "Accuracy", color: css("--s1"), points: same.map((p, i) => ({ x: i + 1, y: p.acc, mark: p.at === rec.at, at: p.at, note: new Date(p.at).toLocaleDateString() })) }], {
      xFmt: (x) => `#${Math.round(x)}`,
      dots: true,
      tipHead: (p) => `Play #${p.x}`,
    });
  }

  $("#watchReplay").addEventListener("click", () => {
    if (data && data.vaultFile) window.desk.openHub("replay", `vault:${data.vaultFile}`);
  });
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-export]");
    if (!b) return;
    b.disabled = true;
    hideTip();
    try {
      await window.desk.analysisExport(at, b.dataset.export);
    } finally {
      b.disabled = false;
    }
  });
  // the detail arrives a moment after the play ends (and again when the replay's hold times are in)
  window.desk.on("playSaved", async (x) => {
    if (+x !== at) return;
    data = await window.desk.playLoad(at);
    render();
  });
  let rz = 0;
  window.addEventListener("resize", () => {
    clearTimeout(rz);
    rz = setTimeout(render, 120);
  });
  (async () => {
    let ids;
    [rec, data, all, ids] = await Promise.all([window.desk.historyGet(at), window.desk.playLoad(at), window.desk.historyAll(), window.desk.playsWithAnalysis()]);
    all = all || [];
    detailed = new Set(ids || []);
    $("#cmpSel").addEventListener("change", (e) => pickCompare(e.target.value));
    render();
  })();
  const allBtn = document.getElementById("allPlays");
  if (allBtn) allBtn.addEventListener("click", () => window.top.postMessage({ kmt: "go", page: "skills" }, "*"));
})();
