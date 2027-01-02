// The play analysis for osu!standard plays (history record mode "osu"): click heatmap, aim, keys,
// hit errors. analysis.js hands over to StdAnalysis.render() for those and passes its drawing
// helpers; everything here reads the record (docs/std-contract.md §2) and the play file (§3).
(() => {
  const KEYS = ["K1", "K2", "M1", "M2"];
  const J = ["300", "100", "50", "Miss"];
  let keyFilter = "All";
  let ctx = null; // the last render's { rec, data, all, K }

  const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
  const sd = (a) => {
    if (a.length < 2) return null;
    const m = mean(a);
    return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length);
  };
  const f1 = (v) => (v == null || !isFinite(v) ? "–" : v.toFixed(1));
  const ms = (v) => (v == null || !isFinite(v) ? "–" : `${Math.abs(v).toFixed(1)} ms ${v < 0 ? "early" : "late"}`);
  const accOf = (c) => {
    const n = c[0] + c[1] + c[2] + (c[3] || 0);
    return n ? ((300 * c[0] + 100 * c[1] + 50 * c[2]) / (300 * n)) * 100 : null;
  };

  function jColors(K) {
    return [K.css("--j300") || "#ffd35c", K.css("--j100") || "#58b4ff", K.css("--j50") || "#b58cff", K.css("--jmiss") || "#ff5a72"];
  }
  // the hit circle's radius in osu!px: from the aim shares if the core gave them, else from CS
  function radiusOf(data, rec) {
    const a = (data.std && data.std.aim) || rec.aim;
    if (a && a.r && a.r.dist > 0 && a.dist > 0) return a.dist / a.r.dist;
    const cs = data.cs != null ? data.cs : 4;
    return 54.4 - 4.48 * cs;
  }
  function windowsOf(data) {
    const od = data.od != null ? data.od : 5;
    return { 300: 80 - 6 * od, 100: 140 - 8 * od, 50: 200 - 10 * od };
  }
  function canvasSized(el, w, h) {
    el.innerHTML = "";
    const c = document.createElement("canvas");
    c.style.width = `${w}px`;
    c.style.height = `${h}px`;
    el.appendChild(c);
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const g = c.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.font = "600 11px Outfit, Segoe UI, sans-serif";
    return { c, g, w, h };
  }

  // ---------- the page ----------
  function render(c) {
    ctx = c;
    const { rec, data, K } = c;
    const $ = (s) => document.querySelector(s);
    document.body.classList.add("std");
    const std = data && data.std && Array.isArray(data.std.hits) ? data.std : null;

    document.title = `${rec.title} [${rec.version}] · analysis`;
    $("#title").textContent = `${rec.artist ? rec.artist + " - " : ""}${rec.title}`;
    $("#meta").innerHTML = [
      `[${K.esc(rec.version)}]`,
      "osu!standard",
      rec.rate && rec.rate !== 1 ? `${+rec.rate.toFixed(2)}x` : "",
      rec.mods ? `<b>${K.esc(rec.mods)}</b>` : "NM",
      new Date(rec.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }),
      rec.pb && rec.prevBest != null ? `<span class="pbv">NEW PB</span>` : "",
      rec.style ? `<span class="stdstyle">${K.esc(rec.style)}</span>` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    // the map's playstyle: saved with the play, or worked out from the map (older plays)
    if (!rec.style && window.desk && window.desk.stdStyles && rec.checksum) {
      window.desk.stdStyles([rec.checksum]).then((r) => {
        const x = r && r[String(rec.checksum).toLowerCase()];
        if (x && ctx && ctx.rec === rec && !$("#meta .stdstyle")) $("#meta").insertAdjacentHTML("beforeend", ` · <span class="stdstyle" style="color:${K.esc(x.color)}">${K.esc(x.name)}</span>`);
      }).catch(() => {});
    }

    const counts = (std && std.counts) || rec.counts || [0, 0, 0, 0];
    const total = counts.reduce((a, b) => a + b, 0);
    const live = data && Array.isArray(data.hitErrors) ? data.hitErrors.filter((v) => isFinite(v)) : [];
    const errs = std ? std.hits.map((h) => h.err) : live;
    const ur = std && std.ur != null ? std.ur : rec.ur != null ? rec.ur : errs.length > 1 ? 10 * sd(errs) : null;
    const mErr = std && std.mean != null ? std.mean : mean(errs);
    const jc = jColors(K);
    const aim = std ? (std.aim || rec.aim) : null;
    const rad = data ? radiusOf(data, rec) : null;
    $("#tiles").innerHTML = [
      ["Accuracy", K.pct(std && std.acc != null ? std.acc : rec.acc), [rec.grade, rec.failed ? "failed" : ""].filter(Boolean).join(" · ")],
      ["Judgements", `${counts[0]} / ${counts[1]}`, `<span style="color:${jc[0]}">300</span> / <span style="color:${jc[1]}">100</span> · <span style="color:${jc[2]}">50</span> ${counts[2]} · <span style="color:${jc[3]}">miss</span> ${counts[3]}`],
      ["Max combo", rec.maxCombo != null ? `${rec.maxCombo}x` : std && std.maxCombo != null ? `${std.maxCombo}x` : "–", total ? `of ${total} objects` : ""],
      ["pp", rec.pp != null ? Math.round(rec.pp) : "–", [rec.stars != null ? `${rec.stars.toFixed(2)}★` : "", rec.pauses ? `${rec.pauses} pause${rec.pauses === 1 ? "" : "s"}` : "no pauses"].filter(Boolean).join(" · ")],
      ["Unstable rate", ur != null ? f1(ur) : "–", mErr != null ? `${ms(mErr)} on average` : "no hit errors"],
      ["Aim", aim ? `${f1(aim.dist)}px` : "–", aim && rad ? `from the centre, ${Math.round((aim.dist / rad) * 100)}% of the radius` : "needs the replay"],
    ]
      .map(([k, v, s]) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`)
      .join("");

    const view = $("#stdView");
    view.hidden = false;
    if (!view.dataset.built) {
      view.dataset.built = "1";
      view.innerHTML = `
        <div class="card nodetail" id="sNote" hidden></div>
        <div class="grid">
          <figure class="card" id="sHeatCard"><figcaption>Click heatmap <span class="sub">where in the circle you clicked</span></figcaption>
            <div class="seg keyseg" id="sKeys"></div>
            <div class="heat" id="sHeat"></div>
            <div class="legend heatlg" id="sHeatLg"></div>
          </figure>
          <figure class="card" id="sAimCard"><figcaption>Aim <span class="sub" id="sAimSub"></span></figcaption><div class="aim" id="sAim"></div></figure>
          <figure class="card" id="sKeyCard"><figcaption>Per key <span class="sub">accuracy and timing of each key's hits</span></figcaption><div id="sKeyTable"></div></figure>
          <figure class="card" id="sHistCard"><figcaption>Hit errors <span class="sub" id="sHistSub"></span></figcaption><div class="chart" id="sHist"></div></figure>
          <figure class="card wide" id="sTimeCard"><figcaption>Hit errors through the map <span class="sub">each hit's timing, with the 300 / 100 / 50 windows</span></figcaption><div class="chart" id="sTime"></div></figure>
          <figure class="card wide"><figcaption>Your plays on this map <span class="sub" id="sPlaysSub"></span></figcaption><div class="chart short" id="sPlays"></div></figure>
        </div>`;
      view.addEventListener("click", (e) => {
        const b = e.target.closest("[data-key]");
        if (!b || b.disabled) return;
        keyFilter = b.dataset.key;
        if (ctx) render(ctx);
      });
    }

    // before the replay is read: what tosu gave live
    const note = $("#sNote");
    note.hidden = !!std;
    if (!std) {
      const fresh = Date.now() - rec.at < 10 * 60000;
      note.innerHTML = `<b>${fresh ? "Waiting for the replay…" : "No replay read for this play"}</b><span>The click heatmap, aim and per-key numbers appear once osu! has saved the replay (usually after you leave the results screen).${live.length ? " Until then, the hit errors below are the ones tosu saw during the play." : ""}</span>`;
    }
    for (const id of ["#sHeatCard", "#sAimCard", "#sKeyCard", "#sTimeCard"]) $(id).hidden = !std;
    $("#sHistCard").classList.toggle("wide", !std);

    if (std) {
      renderHeat(std, rad, K);
      renderKeys(std, K);
      renderTime(std, windowsOf(data), K);
    }
    renderHist(errs, data ? windowsOf(data) : null, K, !std);
    renderPlays(c);
    $("#note").textContent = "";
  }

  // ---------- the click heatmap (lazer's results "accuracy heatmap") ----------
  function renderHeat(std, rad, K) {
    const $ = (s) => document.querySelector(s);
    const has = {};
    for (const h of std.hits) has[h.key] = (has[h.key] || 0) + 1;
    if (keyFilter !== "All" && !has[keyFilter]) keyFilter = "All";
    $("#sKeys").innerHTML = ["All"].concat(KEYS).map((k) => `<button data-key="${k}" class="${k === keyFilter ? "on" : ""}" ${k !== "All" && !has[k] ? "disabled" : ""}>${k}${k === "All" ? "" : ` <span class="n">${has[k] || 0}</span>`}</button>`).join("");
    const hits = std.hits.filter((h) => (keyFilter === "All" || h.key === keyFilter) && isFinite(h.dx) && isFinite(h.dy));
    const heat = window.StdCore && StdCore.heat ? StdCore.heat(hits, rad) : hits.map((h) => ({ x: h.dx / rad, y: h.dy / rad }));
    const jc = jColors(K);

    const el = $("#sHeat");
    const size = Math.max(200, Math.min(340, el.clientWidth || 300));
    const { c, g, w, h } = canvasSized(el, size, size);
    const top = 26; // room for the arrow
    const cx = w / 2, cy = top + (h - top) / 2, R = ((h - top) / 2) * 0.9;
    const X = (x) => cx + x * R, Y = (y) => cy + y * R;
    // the circle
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
    // the cross
    g.strokeStyle = "rgba(255,255,255,0.16)";
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(Math.round(cx - R) , Math.round(cy) + 0.5);
    g.lineTo(Math.round(cx + R), Math.round(cy) + 0.5);
    g.moveTo(Math.round(cx) + 0.5, Math.round(cy - R));
    g.lineTo(Math.round(cx) + 0.5, Math.round(cy + R));
    g.stroke();
    g.strokeStyle = "rgba(255,255,255,0.6)";
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(cx - 7, cy);
    g.lineTo(cx + 7, cy);
    g.moveTo(cx, cy - 7);
    g.lineTo(cx, cy + 7);
    g.stroke();
    // the arrow: the way the cursor was moving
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
    g.textBaseline = "middle";
    g.textAlign = "right";
    g.fillText("under", cx - 66, ay);
    g.textAlign = "left";
    g.fillText("over", cx + 70, ay);
    g.textAlign = "center";
    g.font = "600 10px Outfit, Segoe UI, sans-serif";
    g.fillText("direction of movement", cx, ay + 12);
    // the hits: 300s first so the rarer 100s and 50s stay on top
    const dot = Math.max(2, Math.min(3.2, 900 / Math.max(1, hits.length) + 1.6));
    for (const jj of [0, 1, 2]) {
      g.fillStyle = jc[jj];
      g.globalAlpha = jj ? 0.75 : Math.max(0.25, Math.min(0.55, 60 / Math.sqrt(hits.length + 1) / 3));
      hits.forEach((hh, k) => {
        if ((hh.j || 0) !== jj) return;
        g.beginPath();
        g.arc(X(heat[k].x), Y(heat[k].y), dot, 0, Math.PI * 2);
        g.fill();
      });
    }
    g.globalAlpha = 1;
    // the mean
    if (hits.length) {
      const mx = mean(heat.map((p) => p.x)), my = mean(heat.map((p) => p.y));
      g.lineWidth = 3.5;
      g.strokeStyle = "rgba(0,0,0,0.7)";
      g.beginPath();
      g.arc(X(mx), Y(my), 6, 0, Math.PI * 2);
      g.stroke();
      g.lineWidth = 2;
      g.strokeStyle = K.css("--text");
      g.beginPath();
      g.arc(X(mx), Y(my), 6, 0, Math.PI * 2);
      g.stroke();
    }
    $("#sHeatLg").innerHTML = ["300", "100", "50"].map((l, i) => `<span><i class="dot" style="background:${jc[i]}"></i>${l}</span>`).join("") + `<span><i class="ring"></i>average</span>`;
    if (!c.width || !c.height) return; // a hidden page: nothing to draw yet, it draws when shown
    const base = g.getImageData(0, 0, c.width, c.height);
    c.onmousemove = (e) => {
      const b = c.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top;
      let best = -1, bd = 64;
      heat.forEach((p, k) => {
        const d = (X(p.x) - mx) ** 2 + (Y(p.y) - my) ** 2;
        if (d < bd) (bd = d), (best = k);
      });
      g.putImageData(base, 0, 0);
      if (best < 0) return K.hideTip();
      const hh = hits[best];
      g.strokeStyle = K.css("--text");
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(X(heat[best].x), Y(heat[best].y), dot + 3, 0, Math.PI * 2);
      g.stroke();
      K.showTip(`<b>${J[hh.j || 0]}</b> · ${K.esc(hh.key)} · object ${hh.i + 1}<div>${f1(Math.abs(hh.dx))}px ${hh.dx >= 0 ? "over" : "under"}, ${f1(Math.abs(hh.dy))}px ${hh.dy >= 0 ? "right" : "left"}</div><div>${ms(hh.err)}</div>`, e.clientX, e.clientY);
    };
    c.onmouseleave = () => (g.putImageData(base, 0, 0), K.hideTip());
    renderAim(hits, rad, K);
  }

  // ---------- aim numbers (of the hits the heatmap shows) ----------
  function renderAim(hits, rad, K) {
    const $ = (s) => document.querySelector(s);
    $("#sAimSub").textContent = `${hits.length} ${keyFilter === "All" ? "" : keyFilter + " "}hits · osu!px · circle radius ${f1(rad)}px`;
    if (!hits.length) return ($("#sAim").innerHTML = `<div class="empty">No hits on this key.</div>`);
    const dist = hits.map((h) => Math.hypot(h.dx, h.dy));
    const d = mean(dist), along = mean(hits.map((h) => h.dx)), side = mean(hits.map((h) => h.dy)), across = mean(hits.map((h) => Math.abs(h.dy)));
    const spread = sd(dist), sdx = sd(hits.map((h) => h.dx)), sdy = sd(hits.map((h) => h.dy));
    const share = (v) => (v == null ? "" : `${Math.round((Math.abs(v) / rad) * 100)}% of the radius`);
    const lines = [];
    lines.push(Math.abs(along) < 0.5 ? `You're <b>centred</b> along the way you move: no overshoot or undershoot to speak of.` : `You tend to <b>${along > 0 ? "overshoot" : "undershoot"} by ${f1(Math.abs(along))} px</b>${along > 0 ? ": you click past the centre, further along the way you were moving." : ": you click before reaching the centre, short of where you're heading."}`);
    lines.push(Math.abs(side) < 1 ? `Sideways you're even: as often left of the path as right of it.` : `You land a little <b>${side > 0 ? "right" : "left"} of the path</b> (${f1(Math.abs(side))} px on average).`);
    const rows = [
      ["Distance from centre", `${f1(d)} px`, share(d)],
      [along >= 0 ? "Overshoot" : "Undershoot", `${f1(Math.abs(along))} px`, "mean along the movement"],
      ["Off the path", `${f1(across)} px`, `mean sideways, ${side >= 0 ? "right" : "left"} ${f1(Math.abs(side))} px`],
      ["Spread", `${f1(spread)} px`, `along ±${f1(sdx)} · sideways ±${f1(sdy)}`],
      ["Outer half", `${Math.round((dist.filter((v) => v > rad / 2).length / dist.length) * 100)}%`, "of hits outside half the radius"],
    ];
    $("#sAim").innerHTML = `<div class="aimsay">${lines.map((l) => `<div>${l}</div>`).join("")}</div><table class="mini"><tbody>${rows.map(([k, v, s]) => `<tr><td>${k}</td><td class="num"><b>${v}</b></td><td class="dimc">${s}</td></tr>`).join("")}</tbody></table>`;
  }

  // ---------- per key ----------
  function renderKeys(std, K) {
    const $ = (s) => document.querySelector(s);
    let keys = Array.isArray(std.keys) && std.keys.length ? std.keys.slice() : null;
    if (!keys) {
      // worked out from the hits if the core didn't give them
      keys = KEYS.map((k) => {
        const hs = std.hits.filter((h) => h.key === k);
        if (!hs.length) return null;
        const c = [0, 0, 0, 0];
        for (const h of hs) c[h.j || 0]++;
        const e = hs.map((h) => h.err);
        return { key: k, n: hs.length, n300: c[0], n100: c[1], n50: c[2], acc: accOf(c), mean: mean(e), ur: e.length > 1 ? 10 * sd(e) : null };
      }).filter(Boolean);
    }
    keys.sort((a, b) => KEYS.indexOf(a.key) - KEYS.indexOf(b.key));
    const jc = jColors(K);
    const totalN = keys.reduce((a, k) => a + k.n, 0);
    const main = keys.filter((k) => k.n >= Math.max(15, totalN * 0.1));
    let say = "";
    if (main.length >= 2) {
      const s = main.slice().sort((a, b) => a.acc - b.acc), weak = s[0], strong = s[s.length - 1];
      say = strong.acc - weak.acc >= 0.25 ? `<b>${weak.key} is your weaker key</b>: ${K.pct(weak.acc, 1)} vs ${K.pct(strong.acc, 1)} on ${strong.key}.` : `Your keys are even: ${main.map((k) => `${k.key} ${K.pct(k.acc, 1)}`).join(", ")}.`;
      const late = main.slice().sort((a, b) => Math.abs(b.mean - a.mean))[0];
      const other = main.find((k) => k !== late);
      if (other && Math.abs(late.mean - other.mean) >= 3) say += ` ${late.key} hits ${f1(Math.abs(late.mean - other.mean))} ms ${late.mean > other.mean ? "later" : "earlier"} than ${other.key}.`;
    } else if (main.length === 1) say = `You hit almost everything with <b>${main[0].key}</b> (${main[0].n} of ${totalN}).`;
    const misses = std.misses != null ? std.misses : (std.counts || [])[3] || 0;
    $("#sKeyTable").innerHTML = `${say ? `<div class="keysay">${say}</div>` : ""}<div class="tablewrap"><table class="mini"><thead><tr><th>Key</th><th>Hits</th><th style="color:${jc[0]}">300</th><th style="color:${jc[1]}">100</th><th style="color:${jc[2]}">50</th><th>Acc</th><th>Mean</th><th>UR</th></tr></thead><tbody>${keys
      .map((k) => `<tr><td><b>${K.esc(k.key)}</b></td><td>${k.n}</td><td>${k.n300}</td><td>${k.n100}</td><td>${k.n50}</td><td class="pbv">${K.pct(k.acc)}</td><td>${ms(k.mean)}</td><td>${f1(k.ur)}</td></tr>`)
      .join("")}</tbody></table></div><div class="hint">${misses ? `${misses} miss${misses === 1 ? "" : "es"} aren't in this table: a miss has no key press, so it can't be given a key. ` : ""}Accuracy here is over each key's hits only.</div>`;
  }

  // ---------- hit errors through the map ----------
  function renderTime(std, W, K) {
    const el = document.querySelector("#sTime");
    const hits = std.hits.filter((h) => isFinite(h.err) && isFinite(h.t)).map((h) => ({ ...h, ot: h.t - h.err })).sort((a, b) => a.ot - b.ot);
    if (hits.length < 2) return K.noData(el, "Not enough hits to draw");
    // misses have no press: place them between the objects around them (by object index)
    const byI = hits.slice().sort((a, b) => a.i - b.i);
    const timeOf = (i) => {
      let lo = null, hi = null;
      for (const h of byI) {
        if (h.i <= i) lo = h;
        else if (!hi) hi = h;
      }
      if (lo && hi) return lo.ot + ((i - lo.i) / (hi.i - lo.i || 1)) * (hi.ot - lo.ot);
      return (lo || hi).ot;
    };
    const misses = (std.objects || []).filter((o) => o.j === 3 && o.hit == null).map((o) => timeOf(o.i));
    const jc = jColors(K);
    const { c, g, w, h } = K.canvasIn(el);
    const t0 = Math.min(hits[0].ot, ...misses), t1 = Math.max(hits[hits.length - 1].ot, ...misses);
    const lim = Math.max(W[50], ...hits.map((x) => Math.abs(x.err))) * 1.05;
    const L = 52, R = 12, T = 14, B = 22;
    const X = (t) => L + ((t - t0) / (t1 - t0 || 1)) * (w - L - R), Y = (e) => T + (1 - (e + lim) / (2 * lim)) * (h - T - B); // late up
    // the windows: 50 outside, then 100, then 300
    for (const [k, col] of [[50, jc[2]], [100, jc[1]], [300, jc[0]]]) {
      g.fillStyle = col;
      g.globalAlpha = 0.07;
      g.fillRect(L, Y(-W[k]), w - L - R, Y(W[k]) - Y(-W[k]));
    }
    g.globalAlpha = 1;
    g.fillStyle = K.css("--dim");
    g.textAlign = "right";
    g.textBaseline = "middle";
    for (const k of [300, 100, 50]) {
      for (const s of [-1, 1]) {
        g.strokeStyle = "rgba(255,255,255,0.07)";
        g.beginPath();
        g.moveTo(L, Math.round(Y(s * W[k])) + 0.5);
        g.lineTo(w - R, Math.round(Y(s * W[k])) + 0.5);
        g.stroke();
        g.fillText(`${s < 0 ? "−" : "+"}${Math.round(W[k])}`, L - 6, Y(s * W[k]));
      }
    }
    g.strokeStyle = "rgba(255,255,255,0.25)";
    g.beginPath();
    g.moveTo(L, Math.round(Y(0)) + 0.5);
    g.lineTo(w - R, Math.round(Y(0)) + 0.5);
    g.stroke();
    g.fillText("0", L - 6, Y(0));
    g.save();
    g.translate(10, (T + h - B) / 2);
    g.rotate(-Math.PI / 2);
    g.textAlign = "center";
    g.fillText("early   ms   late", 0, 0);
    g.restore();
    g.textAlign = "center";
    g.textBaseline = "top";
    for (const t of K.niceTicks(0, t1 - t0, Math.max(2, Math.floor((w - L - R) / 80)))) if (X(t0 + t) >= L + 10 && X(t0 + t) <= w - R - 10) g.fillText(K.mmss(t), X(t0 + t), h - B + 6);
    // the hits
    for (const jj of [0, 1, 2]) {
      g.fillStyle = jc[jj];
      g.globalAlpha = jj ? 0.9 : 0.55;
      for (const x of hits)
        if ((x.j || 0) === jj) {
          g.beginPath();
          g.arc(X(x.ot), Y(x.err), 2.2, 0, Math.PI * 2);
          g.fill();
        }
    }
    g.globalAlpha = 1;
    // a running mean: drifting early or late through the map
    const win = Math.max(8, Math.round(hits.length / 40));
    g.strokeStyle = K.css("--text");
    g.lineWidth = 2;
    g.lineJoin = "round";
    g.beginPath();
    let s = 0;
    hits.forEach((x, k) => {
      s += x.err;
      if (k >= win) s -= hits[k - win].err;
      if (k < win - 1) return;
      const m = s / win, tx = X(hits[k - Math.floor(win / 2)].ot);
      k === win - 1 ? g.moveTo(tx, Y(m)) : g.lineTo(tx, Y(m));
    });
    g.stroke();
    // misses: red ticks along the top
    g.strokeStyle = jc[3];
    g.lineWidth = 2;
    for (const t of misses) {
      g.beginPath();
      g.moveTo(X(t), 2);
      g.lineTo(X(t), T - 3);
      g.stroke();
    }
    K.legendFor(el, [
      { name: "300", color: jc[0], dot: true },
      { name: "100", color: jc[1], dot: true },
      { name: "50", color: jc[2], dot: true },
      { name: "Miss (top)", color: jc[3] },
      { name: "Running average", color: K.css("--text") },
    ]);
    if (!c.width || !c.height) return; // a hidden page: nothing to draw yet, it draws when shown
    const base = g.getImageData(0, 0, c.width, c.height);
    c.onmousemove = (e) => {
      const b = c.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top;
      let best = null, bd = 100;
      for (const x of hits) {
        const d = (X(x.ot) - mx) ** 2 + (Y(x.err) - my) ** 2;
        if (d < bd) (bd = d), (best = x);
      }
      g.putImageData(base, 0, 0);
      if (!best) return K.hideTip();
      g.strokeStyle = K.css("--text");
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(X(best.ot), Y(best.err), 5, 0, Math.PI * 2);
      g.stroke();
      K.showTip(`<div style="color:var(--dim)">${K.mmss(best.ot - t0)} · object ${best.i + 1}</div><div><b>${J[best.j || 0]}</b> · ${K.esc(best.key)} · ${ms(best.err)}</div>`, e.clientX, e.clientY);
    };
    c.onmouseleave = () => (g.putImageData(base, 0, 0), K.hideTip());
  }

  // ---------- histogram of errors ----------
  function renderHist(errs, W, K, liveOnly) {
    const el = document.querySelector("#sHist");
    const sub = document.querySelector("#sHistSub");
    if (errs.length < 2) {
      sub.textContent = "";
      return K.noData(el, liveOnly ? "No hit errors were saved for this play" : "Not enough hits");
    }
    const m = mean(errs), ur = 10 * sd(errs);
    sub.textContent = `${errs.length} hits${liveOnly ? " (live, from tosu)" : ""} · UR ${f1(ur)} · ${ms(m)} on average`;
    const jc = jColors(K);
    const lim = Math.ceil(Math.max(W ? W[50] : 0, ...errs.map((v) => Math.abs(v)).sort((a, b) => a - b).slice(0, Math.ceil(errs.length * 0.995)))) || 50;
    const bw = lim > 120 ? 5 : lim > 60 ? 4 : 2;
    const nb = Math.ceil((2 * lim) / bw), bins = new Array(nb).fill(0);
    for (const v of errs) bins[Math.max(0, Math.min(nb - 1, Math.floor((v + lim) / bw)))]++;
    const top = Math.max(...bins);
    K.legendFor(el, W ? [{ name: "300 window", color: jc[0] }, { name: "100", color: jc[1] }, { name: "50", color: jc[2] }] : []);
    const { c, g, w, h } = K.canvasIn(el);
    const L = 8, R = 8, T = 10, B = 22;
    const X = (v) => L + ((v + lim) / (2 * lim)) * (w - L - R), Hh = (n) => (n / top) * (h - T - B);
    const colFor = (v) => (!W ? K.css("--s1") : Math.abs(v) <= W[300] ? jc[0] : Math.abs(v) <= W[100] ? jc[1] : jc[2]);
    bins.forEach((n, k) => {
      if (!n) return;
      const v0 = -lim + k * bw, xa = X(v0), xb = X(v0 + bw);
      g.fillStyle = colFor(v0 + bw / 2);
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
    g.moveTo(X(m), T);
    g.lineTo(X(m), h - B);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = K.css("--dim");
    g.textAlign = "center";
    g.textBaseline = "top";
    const ticks = (W ? [-W[100], -W[300], 0, W[300], W[100]] : K.niceTicks(-lim, lim, 6)).filter((v) => Math.abs(v) <= lim * 0.85);
    let last = L + 30;
    for (const t of ticks) {
      const x = X(t);
      if (x - last < 26 || x > w - R - 30) continue;
      last = x;
      g.fillText(t === 0 ? "0" : `${t > 0 ? "+" : "−"}${Math.round(Math.abs(t))}`, x, h - B + 6);
    }
    g.textAlign = "left";
    g.fillText("early", L, h - B + 6 + 0);
    g.textAlign = "right";
    g.fillText("late", w - R, h - B + 6);
    c.onmousemove = (e) => {
      const b = c.getBoundingClientRect(), k = Math.max(0, Math.min(nb - 1, Math.floor(((e.clientX - b.left - L) / (w - L - R)) * nb)));
      const v0 = -lim + k * bw;
      K.showTip(`<b>${v0 > 0 ? "+" : ""}${v0} to ${v0 + bw > 0 ? "+" : ""}${v0 + bw} ms</b><div>${bins[k]} hit${bins[k] === 1 ? "" : "s"}</div>`, e.clientX, e.clientY);
    };
    c.onmouseleave = K.hideTip;
  }

  // ---------- your plays on this map ----------
  function renderPlays({ rec, all, K }) {
    const same = (all || []).filter((p) => p.mode === "osu" && p.checksum === rec.checksum && Math.abs((p.rate || 1) - (rec.rate || 1)) < 0.001).sort((a, b) => a.at - b.at);
    document.querySelector("#sPlaysSub").textContent = `${same.length} play${same.length === 1 ? "" : "s"} at ${+(rec.rate || 1).toFixed(2)}x, this one in gold`;
    if (same.length < 2) return K.noData(document.querySelector("#sPlays"), "This is your only play on the map so far");
    K.lineChart(document.querySelector("#sPlays"), [{ name: "Accuracy", color: K.css("--s1"), points: same.map((p, i) => ({ x: i + 1, y: p.acc, mark: p.at === rec.at, note: `${new Date(p.at).toLocaleDateString()}${p.mods ? ` · ${p.mods}` : ""}` })) }], {
      xFmt: (x) => `#${Math.round(x)}`,
      dots: true,
      tipHead: (p) => `Play #${p.x}`,
    });
  }

  window.StdAnalysis = { render };
})();
