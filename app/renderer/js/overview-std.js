// Overall skills for osu!standard: every std play with its replay read, together (data from
// overview.js computeStd in the main process). overview.js hands over to OverviewStd.render() in
// standard mode and passes its drawing helpers (K).
(() => {
  const KEYS = ["K1", "K2", "M1", "M2"];
  const J = ["300", "100", "50"];
  let keyFilter = "All";
  let last = null; // { d, K } of the last render, for the key filter

  const f1 = (v) => (v == null || !isFinite(v) ? "–" : v.toFixed(1));
  const ms = (v) => (v == null || !isFinite(v) ? "–" : `${Math.abs(v).toFixed(1)} ms ${v < 0 ? "early" : "late"}`);
  const rp = (v) => (v == null || !isFinite(v) ? "–" : `${Math.round(Math.abs(v) * 100)}%`); // share of the radius
  const jColors = (K) => [K.css("--j300") || "#ffd35c", K.css("--j100") || "#58b4ff", K.css("--j50") || "#b58cff"];
  const $ = (s) => document.querySelector(s);

  // ---------- what costs you the most ----------
  function struggles(d) {
    const out = [];
    const a = d.aim;
    if (a && a.n >= 300) {
      if (Math.abs(a.along) >= 0.05)
        out.push({
          score: Math.abs(a.along) * 20,
          title: a.along > 0 ? "You overshoot your circles" : "You undershoot your circles",
          big: `${a.along > 0 ? "+" : "−"}${rp(a.along)}`,
          why: a.along > 0
            ? `On average you click ${rp(a.along)} of the circle's radius past the centre, further along the way you were moving (${a.n.toLocaleString()} hits). Try to stop on the circle rather than flick through it.`
            : `On average you click ${rp(a.along)} of the circle's radius short of the centre, before you reach it (${a.n.toLocaleString()} hits). Let your aim finish the movement before you click.`,
        });
      if (Math.abs(a.side) >= 0.04)
        out.push({
          score: Math.abs(a.side) * 20,
          title: `You drift to the ${a.side > 0 ? "right" : "left"} of your path`,
          big: `${rp(a.side)}`,
          why: `Seen from the way you move, your clicks land ${rp(a.side)} of the radius ${a.side > 0 ? "right" : "left"} of the line on average. A steady pull to one side often comes from wrist angle or tablet/mouse rotation.`,
        });
    }
    // a key behind the other
    const ks = Object.entries(d.keys).map(([key, k]) => ({ key, ...k }));
    const total = ks.reduce((x, k) => x + k.n, 0);
    const main = ks.filter((k) => k.n >= Math.max(300, total * 0.1)).sort((x, y) => x.acc - y.acc);
    if (main.length >= 2) {
      const weak = main[0], strong = main[main.length - 1], gap = strong.acc - weak.acc;
      if (gap >= 0.4)
        out.push({
          score: gap * 0.4,
          title: `${weak.key} is your weaker key`,
          big: `−${gap.toFixed(2)}%`,
          why: `${d.K.pct(weak.acc)} on ${weak.key} against ${d.K.pct(strong.acc)} on ${strong.key}, over ${weak.n.toLocaleString()} and ${strong.n.toLocaleString()} hits (UR ${f1(weak.ur)} against ${f1(strong.ur)}${Math.abs(weak.mean - strong.mean) >= 2 ? `; ${weak.key} hits ${f1(Math.abs(weak.mean - strong.mean))} ms ${weak.mean > strong.mean ? "later" : "earlier"}` : ""}). Single-tapping or alternating drills on ${weak.key} even it out.`,
        });
    }
    // timing bias
    if (d.hist && d.hist.n >= 300 && Math.abs(d.hist.mean) >= 3) {
      const early = d.hist.mean < 0;
      out.push({
        score: (Math.abs(d.hist.mean) - 1.5) / 2,
        title: `You hit ${early ? "early" : "late"}`,
        big: `${early ? "−" : "+"}${Math.abs(d.hist.mean).toFixed(1)} ms`,
        why: `Across ${d.hist.n.toLocaleString()} hits your average is ${ms(d.hist.mean)}. If it's the same on every map, your offset may be off; otherwise try ${early ? "waiting a touch longer before you click" : "clicking a touch sooner"}.`,
      });
    }
    // stamina
    if (d.tenths) {
      const start = (d.tenths[0] + d.tenths[1] + d.tenths[2]) / 3, end = (d.tenths[7] + d.tenths[8] + d.tenths[9]) / 3, drop = start - end;
      if (drop >= 0.5)
        out.push({
          score: drop * 0.5,
          title: "You fade towards the end of long maps",
          big: `−${drop.toFixed(2)}%`,
          why: `Over ${d.tenthsPlays} maps of 1½ minutes or more, your last 30% averages ${d.K.pct(end)} against ${d.K.pct(start)} for the first 30%${d.tur && d.tur[9] && d.tur[0] ? `, and your UR goes from ${f1(d.tur[0])} to ${f1(d.tur[9])}` : ""}. Longer maps build stamina.`,
        });
    }
    // misses piling up at high star ratings
    const st = d.stars.filter((x) => x.n >= 4 && x.missPer1k != null);
    let best = null;
    for (let i = 1; i < st.length; i++) {
      const lo = st.slice(0, i), hi = st.slice(i);
      const w = (xs) => xs.reduce((x, s) => x + s.missPer1k * s.n, 0) / xs.reduce((x, s) => x + s.n, 0);
      const a1 = w(lo), b1 = w(hi);
      if (b1 - a1 >= 3 && b1 >= a1 * 1.8 && (!best || b1 - a1 > best.diff)) best = { from: st[i].from, lo: a1, hi: b1, diff: b1 - a1, n: hi.reduce((x, s) => x + s.n, 0) };
    }
    if (best)
      out.push({
        score: best.diff / 4,
        title: `Your misses pile up from ${best.from}★`,
        big: `${best.hi.toFixed(1)}/1000`,
        why: `${best.hi.toFixed(1)} misses per 1000 objects on maps of ${best.from}★ and up (${best.n} plays), against ${best.lo.toFixed(1)} below. Those maps are past what you can hold together yet: spend time just under ${best.from}★.`,
      });
    // DT
    const dt = d.mods.dt, nm = d.mods.none;
    if (dt && nm && dt.n >= 5 && nm.n >= 5 && dt.ur / nm.ur >= 1.12)
      out.push({
        score: (dt.ur / nm.ur - 1) * 8,
        title: "Your UR is much worse on DT",
        big: `+${Math.round((dt.ur / nm.ur - 1) * 100)}%`,
        why: `UR ${f1(dt.ur)} on ${dt.n} DT / NC plays against ${f1(nm.ur)} on ${nm.n} plays without a speed mod. Faster maps without DT, or DT on easier maps, close the gap.`,
      });
    // lately against before
    const r = d.recent;
    if (r && r.now.aim && r.before.aim && r.now.aim.spread / r.before.aim.spread >= 1.1)
      out.push({
        score: (r.now.aim.spread / r.before.aim.spread - 1) * 10,
        title: "Your aim has got looser lately",
        big: `+${Math.round((r.now.aim.spread / r.before.aim.spread - 1) * 100)}%`,
        why: `The spread of your clicks is ${rp(r.now.aim.spread)} of the radius in the last 30 days against ${rp(r.before.aim.spread)} before (${r.now.plays} and ${r.before.plays} plays).`,
      });
    if (r && r.now.ur && r.before.ur && r.now.ur / r.before.ur >= 1.1)
      out.push({ score: (r.now.ur / r.before.ur - 1) * 8, title: "Your timing has got looser lately", big: `UR +${Math.round((r.now.ur / r.before.ur - 1) * 100)}%`, why: `UR ${f1(r.now.ur)} in the last 30 days against ${f1(r.before.ur)} before.` });
    return out.sort((x, y) => y.score - x.score).slice(0, 6);
  }
  function better(d) {
    const r = d.recent, out = [];
    if (!r) return out;
    if (r.now.acc - r.before.acc >= 0.5) out.push(`accuracy +${(r.now.acc - r.before.acc).toFixed(2)}%`);
    if (r.now.ur && r.before.ur && r.now.ur / r.before.ur <= 0.95) out.push(`UR ${f1(r.before.ur)} → ${f1(r.now.ur)}`);
    if (r.now.aim && r.before.aim && r.now.aim.spread / r.before.aim.spread <= 0.95) out.push(`aim spread ${rp(r.before.aim.spread)} → ${rp(r.now.aim.spread)} of the radius`);
    return out;
  }

  // ---------- the combined click heatmap ----------
  function renderHeat(d, K) {
    const has = {};
    for (const k of KEYS) if (d.keys[k]) has[k] = d.keys[k].n;
    if (keyFilter !== "All" && !has[keyFilter]) keyFilter = "All";
    $("#oKeys").innerHTML = ["All"].concat(KEYS).map((k) => `<button data-key="${k}" class="${k === keyFilter ? "on" : ""}" ${k !== "All" && !has[k] ? "disabled" : ""}>${k}${k === "All" ? "" : ` <span class="n">${(has[k] || 0).toLocaleString()}</span>`}</button>`).join("");
    const ki = KEYS.indexOf(keyFilter);
    const pts = d.heat.filter((p) => ki < 0 || p[3] === ki);
    const jc = jColors(K);
    const el = $("#oHeat");
    const size = Math.max(220, Math.min(360, el.clientWidth || 320));
    const { c, g, w, h } = K.canvasSized(el, size, size);
    const top = 26;
    const cx = w / 2, cy = top + (h - top) / 2, R = ((h - top) / 2) * 0.9;
    const X = (x) => cx + x * R, Y = (y) => cy + y * R;
    g.fillStyle = "rgba(255,255,255,0.035)";
    g.beginPath();
    g.arc(cx, cy, R, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = "rgba(255,255,255,0.10)";
    g.lineWidth = 1;
    g.setLineDash([3, 4]);
    g.beginPath();
    g.arc(cx, cy, R * 0.5, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
    g.strokeStyle = "rgba(255,255,255,0.45)";
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(cx, cy, R, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = "rgba(255,255,255,0.16)";
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(Math.round(cx - R), Math.round(cy) + 0.5);
    g.lineTo(Math.round(cx + R), Math.round(cy) + 0.5);
    g.moveTo(Math.round(cx) + 0.5, Math.round(cy - R));
    g.lineTo(Math.round(cx) + 0.5, Math.round(cy + R));
    g.stroke();
    const ay = 11;
    g.strokeStyle = g.fillStyle = K.css("--dim");
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(cx - 60, ay);
    g.lineTo(cx + 58, ay);
    g.stroke();
    g.beginPath();
    g.moveTo(cx + 64, ay);
    g.lineTo(cx + 56, ay - 4.5);
    g.lineTo(cx + 56, ay + 4.5);
    g.closePath();
    g.fill();
    g.font = "600 11px Outfit, Segoe UI, sans-serif";
    g.textBaseline = "middle";
    g.textAlign = "right";
    g.fillText("under", cx - 66, ay);
    g.textAlign = "left";
    g.fillText("over", cx + 70, ay);
    g.textAlign = "center";
    g.font = "600 10px Outfit, Segoe UI, sans-serif";
    g.fillText("direction of movement", cx, ay + 12);
    // the hits: 300s first so the rarer 100s and 50s stay on top; fainter the more there are
    const dot = Math.max(1.5, Math.min(3.2, 900 / Math.max(1, pts.length) + 1.3));
    for (const jj of [0, 1, 2]) {
      g.fillStyle = jc[jj];
      g.globalAlpha = Math.max(0.07, Math.min(jj ? 0.75 : 0.55, (jj ? 18 : 10) / Math.sqrt(pts.length + 1)));
      for (const p of pts) {
        if (p[2] !== jj) continue;
        g.beginPath();
        g.arc(X(p[0]), Y(p[1]), dot, 0, Math.PI * 2);
        g.fill();
      }
    }
    g.globalAlpha = 1;
    const a = keyFilter === "All" ? d.aim : d.keys[keyFilter] && d.keys[keyFilter].aim;
    if (a) {
      for (const [lw, col] of [[3.5, "rgba(0,0,0,0.7)"], [2, K.css("--text")]]) {
        g.lineWidth = lw;
        g.strokeStyle = col;
        g.beginPath();
        g.arc(X(a.along), Y(a.side), 6, 0, Math.PI * 2);
        g.stroke();
      }
    }
    $("#oHeatLg").innerHTML = J.map((l, i) => `<span><i class="dot" style="background:${jc[i]}"></i>${l}</span>`).join("") + `<span><i class="ring"></i>average</span>`;
    $("#oHeatSub").textContent = `${pts.length.toLocaleString()} of your ${keyFilter === "All" ? "" : keyFilter + " "}clicks, from ${d.detailed} plays`;
    c.onmousemove = (e) => {
      const b = c.getBoundingClientRect(), mx = e.clientX - b.left - cx, my = e.clientY - b.top - cy;
      if (Math.hypot(mx, my) > R * 1.05) return K.hideTip();
      const x = mx / R, y = my / R;
      let n = 0;
      for (const p of pts) if ((p[0] - x) ** 2 + (p[1] - y) ** 2 < 0.01) n++;
      K.showTip(`<b>${rp(x)} ${x >= 0 ? "over" : "under"}, ${rp(y)} ${y >= 0 ? "right" : "left"}</b><div>of the radius · ${n} click${n === 1 ? "" : "s"} around here</div>`, e.clientX, e.clientY);
    };
    c.onmouseleave = K.hideTip;
    renderAim(a, K, d);
  }
  function renderAim(a, K, d) {
    $("#oAimSub").textContent = `${keyFilter === "All" ? "all keys" : keyFilter} · in shares of the circle's radius`;
    if (!a) return ($("#oAim").innerHTML = `<div class="empty">No hits on this key.</div>`);
    const lines = [];
    lines.push(Math.abs(a.along) < 0.02 ? `You're <b>centred</b> along the way you move: no overshoot or undershoot to speak of.` : `You tend to <b>${a.along > 0 ? "overshoot" : "undershoot"} by ${rp(a.along)}</b> of the radius${a.along > 0 ? ": past the centre, further along the way you were moving." : ": short of the centre, before you get there."}`);
    lines.push(Math.abs(a.side) < 0.02 ? `Sideways you're even: as often left of the path as right of it.` : `You land a little <b>${a.side > 0 ? "right" : "left"} of the path</b> (${rp(a.side)} of the radius on average).`);
    const rows = [
      ["Distance from centre", rp(a.dist), "mean, every click"],
      [a.along >= 0 ? "Overshoot" : "Undershoot", rp(a.along), "mean along the movement"],
      ["Off the path", rp(a.across), `mean sideways, ${a.side >= 0 ? "right" : "left"} ${rp(a.side)} on balance`],
      ["Spread", rp(a.spread), "how much the distance varies"],
      ["Outer half", `${Math.round(a.outer * 100)}%`, "of clicks outside half the radius"],
    ];
    $("#oAim").innerHTML = `<div class="aimsay">${lines.map((l) => `<div>${l}</div>`).join("")}</div><table class="mini"><tbody>${rows.map(([k, v, s]) => `<tr><td>${k}</td><td class="num"><b>${v}</b></td><td class="dimc">${s}</td></tr>`).join("")}</tbody></table>${keyFilter === "All" ? perKeyAim(d) : ""}`;
  }
  // each key's aim side by side (with All picked)
  function perKeyAim(d) {
    const ks = KEYS.filter((k) => d.keys[k] && d.keys[k].aim && d.keys[k].aim.n >= 30);
    if (ks.length < 2) return "";
    return `<table class="mini"><thead><tr><th>Key</th><th class="num">From centre</th><th class="num">Over / under</th><th class="num">Sideways</th><th class="num">Spread</th></tr></thead><tbody>${ks
      .map((k) => {
        const a = d.keys[k].aim;
        return `<tr><td><b>${k}</b></td><td class="num">${rp(a.dist)}</td><td class="num">${a.along >= 0 ? "+" : "−"}${rp(a.along)}</td><td class="num">${rp(a.side)} ${a.side >= 0 ? "right" : "left"}</td><td class="num">${rp(a.spread)}</td></tr>`;
      })
      .join("")}</tbody></table>`;
  }
  function renderKeys(d, K) {
    const jc = jColors(K);
    const ks = KEYS.filter((k) => d.keys[k]).map((k) => ({ key: k, ...d.keys[k] }));
    if (!ks.length) return ($("#oKeyTable").innerHTML = `<div class="empty">No hits yet.</div>`);
    const total = ks.reduce((x, k) => x + k.n, 0);
    const main = ks.filter((k) => k.n >= Math.max(30, total * 0.1));
    let say = "";
    if (main.length >= 2) {
      const s = main.slice().sort((a, b) => a.acc - b.acc), weak = s[0], strong = s[s.length - 1];
      say = strong.acc - weak.acc >= 0.25 ? `<b>${weak.key} is your weaker key</b>: ${K.pct(weak.acc, 1)} vs ${K.pct(strong.acc, 1)} on ${strong.key}.` : `Your keys are even: ${main.map((k) => `${k.key} ${K.pct(k.acc, 1)}`).join(", ")}.`;
    } else if (main.length === 1) say = `You hit almost everything with <b>${main[0].key}</b>.`;
    $("#oKeyTable").innerHTML = `${say ? `<div class="keysay">${say}</div>` : ""}<div class="tablewrap"><table class="mini"><thead><tr><th>Key</th><th>Hits</th><th style="color:${jc[0]}">300</th><th style="color:${jc[1]}">100</th><th style="color:${jc[2]}">50</th><th>Acc</th><th>Mean</th><th>UR</th></tr></thead><tbody>${ks
      .map((k) => `<tr><td><b>${k.key}</b></td><td>${k.n.toLocaleString()}</td><td>${k.n300.toLocaleString()}</td><td>${k.n100.toLocaleString()}</td><td>${k.n50.toLocaleString()}</td><td class="pbv">${K.pct(k.acc)}</td><td>${ms(k.mean)}</td><td>${f1(k.ur)}</td></tr>`)
      .join("")}</tbody></table></div><div class="hint">${d.misses ? `${d.misses.toLocaleString()} misses aren't in this table: a miss has no key press. ` : ""}Accuracy here is over each key's hits only.</div>`;
  }
  function renderHist(d, K) {
    const el = $("#oHist"), hs = d.hist;
    if (!hs || hs.n < 30) return K.empty(el, "Not enough hits yet.");
    $("#oHistSub").textContent = `${hs.n.toLocaleString()} hits · UR ${f1(hs.ur)} · ${ms(hs.mean)} on average`;
    // show the part that holds 99.5% of hits, at least ±40 ms
    let lo = 0, hi = hs.bins.length - 1, cut = hs.n * 0.0025, acc = 0;
    while (lo < hi && (acc += hs.bins[lo]) < cut) lo++;
    acc = 0;
    while (hi > lo && (acc += hs.bins[hi]) < cut) hi--;
    const lim = Math.max(40, Math.abs(-hs.lim + lo * hs.bw), Math.abs(-hs.lim + (hi + 1) * hs.bw));
    const bw = lim > 80 ? 4 : 2;
    const nb = Math.ceil((2 * lim) / bw), bins = new Array(nb).fill(0);
    hs.bins.forEach((n, k) => {
      const v = -hs.lim + k * hs.bw + hs.bw / 2;
      if (Math.abs(v) <= lim) bins[Math.max(0, Math.min(nb - 1, Math.floor((v + lim) / bw)))] += n;
    });
    const top = Math.max(...bins) || 1;
    const { c, g, w, h } = K.canvasIn(el);
    const L = 8, R = 8, T = 10, B = 22;
    const X = (v) => L + ((v + lim) / (2 * lim)) * (w - L - R), Hh = (n) => (n / top) * (h - T - B);
    bins.forEach((n, k) => {
      if (!n) return;
      const v0 = -lim + k * bw, xa = X(v0), xb = X(v0 + bw);
      g.fillStyle = v0 + bw / 2 < 0 ? K.css("--s1") : K.css("--s2");
      g.globalAlpha = 0.85;
      g.fillRect(xa + 0.5, h - B - Hh(n), Math.max(1, xb - xa - 1), Hh(n));
    });
    g.globalAlpha = 1;
    g.strokeStyle = "rgba(255,255,255,0.3)";
    g.beginPath();
    g.moveTo(Math.round(X(0)) + 0.5, T);
    g.lineTo(Math.round(X(0)) + 0.5, h - B);
    g.stroke();
    g.strokeStyle = K.css("--text");
    g.setLineDash([4, 3]);
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(X(hs.mean), T);
    g.lineTo(X(hs.mean), h - B);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = K.css("--dim");
    g.textAlign = "center";
    g.textBaseline = "top";
    const step = lim > 80 ? 40 : 20;
    for (let t = -Math.floor(lim / step) * step; t <= lim; t += step) {
      const x = X(t);
      if (x < L + 34 || x > w - R - 30) continue;
      g.fillText(t === 0 ? "0" : `${t > 0 ? "+" : "−"}${Math.abs(t)}`, x, h - B + 6);
    }
    g.textAlign = "left";
    g.fillText("early", L, h - B + 6);
    g.textAlign = "right";
    g.fillText("late", w - R, h - B + 6);
    c.onmousemove = (e) => {
      const b = c.getBoundingClientRect(), k = Math.max(0, Math.min(nb - 1, Math.floor(((e.clientX - b.left - L) / (w - L - R)) * nb)));
      const v0 = -lim + k * bw;
      K.showTip(`<b>${v0 > 0 ? "+" : ""}${v0} to ${v0 + bw > 0 ? "+" : ""}${v0 + bw} ms</b><div>${bins[k].toLocaleString()} hits (${((bins[k] / hs.n) * 100).toFixed(1)}%)</div>`, e.clientX, e.clientY);
    };
    c.onmouseleave = K.hideTip;
  }
  function renderRecent(d, K) {
    const el = $("#oRecent"), r = d.recent;
    if (!r) return K.empty(el, "Needs at least 5 plays with the replay read both in the last 30 days and before.");
    const row = (label, a, b, fmt, lowerBetter) => {
      const diff = a - b, good = lowerBetter ? diff < 0 : diff > 0;
      const same = Math.abs(diff) < Math.abs(b) * 0.01;
      return `<tr><td>${label}</td><td class="num"><b>${fmt(a)}</b></td><td class="num">${fmt(b)}</td><td class="num ${same ? "" : good ? "up" : "down"}">${same ? "about the same" : good ? "better" : "worse"}</td></tr>`;
    };
    el.innerHTML = `<table class="mini"><thead><tr><th></th><th class="num">Last 30 days</th><th class="num">Before</th><th></th></tr></thead><tbody>
      ${row("Accuracy", r.now.acc, r.before.acc, (v) => K.pct(v), false)}
      ${row("UR", r.now.ur, r.before.ur, f1, true)}
      ${r.now.aim && r.before.aim ? row("Distance from centre", r.now.aim.dist, r.before.aim.dist, rp, true) + row("Aim spread", r.now.aim.spread, r.before.aim.spread, rp, true) : ""}
      <tr><td>Plays with replay</td><td class="num">${r.now.plays}</td><td class="num">${r.before.plays}</td><td></td></tr></tbody></table>`;
  }

  // ---------- the page ----------
  function render(d, K) {
    last = { d, K };
    d.K = K;
    const tile = K.tile;
    $("#tiles").innerHTML = [
      tile("Plays", d.plays, `${d.detailed} with the replay read`),
      tile("Average", K.pct(d.acc), "accuracy, osu!standard"),
      tile("UR", d.ur != null ? f1(d.ur) : "–", "average unstable rate"),
      tile("Aim", d.aim ? rp(d.aim.dist) : "–", "off centre, of the radius"),
      tile("Misses", d.missPer1k != null ? d.missPer1k.toFixed(1) : "–", "per 1000 objects"),
    ].join("");
    const none = !d.detailed;
    $("#stdEmpty").hidden = !none;
    $("#stdGrid").hidden = none;
    document.querySelector(".struggles").hidden = none;
    if (none) {
      $("#stdEmpty").innerHTML = d.plays
        ? `<b>No osu!standard plays with the replay read yet</b><span>The click heatmap, aim, keys and everything below come from your replays. Once osu! has saved a play's replay (usually after you leave the results screen) it's read and shows up here.</span>`
        : `<b>No osu!standard plays saved yet</b><span>Play a map in osu!standard with the app running and it shows up here: your aim, keys, timing and what costs you the most across all your plays.</span>`;
      return;
    }
    const list = struggles(d);
    $("#struggles").innerHTML = list.length
      ? list.map((s, i) => `<div class="st-item"><span class="st-n">${i + 1}</span><b>${K.esc(s.title)}</b><span class="big">${K.esc(s.big)}</span><div class="why">${s.why}</div></div>`).join("")
      : `<div class="st-good">${d.detailed < 6 ? "Play a few more maps and this fills in." : "Nothing stands out: your aim, keys, timing and stamina are all close to your average."}</div>`;
    const b = better(d);
    if (b.length) $("#struggles").innerHTML += `<div class="st-good">Getting better lately: ${b.join(", ")} (last 30 days against before).</div>`;
    renderHeat(d, K);
    renderKeys(d, K);
    renderHist(d, K);
    K.tenthsChart($("#oTen"), d.tenths, d.tur, "Needs at least 3 plays with the replay read of maps 1½ minutes or longer.");
    $("#oTenSub").textContent = d.tenths ? `your accuracy in each tenth of long maps (${d.tenthsPlays} maps)` : "your accuracy in each tenth of long maps";
    const st = d.stars.filter((x) => x.acc != null);
    K.bars($("#oStars"), st.map((x) => ({ label: `${x.from}–${x.from + 1}★`, value: x.acc, note: `${x.n} plays · ${x.missPer1k != null ? x.missPer1k.toFixed(1) : "–"} misses per 1000 objects` })), (v) => K.pct(v), { empty: "Needs plays with a star rating." });
    const M = [["none", "No speed mod"], ["dt", "DT / NC"], ["ht", "HT"], ["hr", "HR"]].filter(([k]) => d.mods[k]);
    K.bars($("#oMods"), M.map(([k, l]) => ({ label: l, value: d.mods[k].ur, color: k === "dt" ? K.css("--s2") : k === "hr" ? K.css("--s6") : K.css("--s1"), note: `${d.mods[k].n} plays` })), (v) => v.toFixed(0), { lo: 0, empty: "Needs plays with a UR." });
    renderRecent(d, K);
    $("#note").textContent = d.detailed < d.plays ? `The heatmap, aim, keys, hit errors and stamina come from the ${d.detailed} plays with the replay read. Accuracy, UR, misses, star ratings and mods use every play.` : "";
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("#oKeys [data-key]");
    if (!b || b.disabled || !last) return;
    keyFilter = b.dataset.key;
    renderHeat(last.d, last.K);
  });

  window.OverviewStd = { render };
})();
