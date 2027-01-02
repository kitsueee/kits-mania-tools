// The analysis overview: every saved play together. Ranks what costs you the most (weakest pattern
// at your level, stamina, fingers and hands, LN releases, misses) and shows the numbers behind it.
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const pct = (v, d = 2) => (v == null || !isFinite(v) ? "–" : `${v.toFixed(d)}%`);
  const PAT = { stream: "Streams", jumpstream: "Jumpstream", handstream: "Handstream", jack: "Jacks", chordjack: "Chordjacks", ln: "LN" };
  const ORDER = Object.keys(PAT);
  // names in sentences
  const WORD = { stream: "streams", jumpstream: "jumpstream", handstream: "handstream", jack: "jacks", chordjack: "chordjacks", ln: "long notes" };
  const Word = (k) => WORD[k][0].toUpperCase() + WORD[k].slice(1);
  const view = { keys: null, days: 0, mode: "mania" }; // mode: the hub's mode switch, "mania" or "osu"
  let history = [];
  if (new URLSearchParams(location.search).has("hub")) document.body.classList.add("in-hub");

  // ---------- small charts ----------
  function canvasIn(el) {
    el.innerHTML = "";
    const c = document.createElement("canvas");
    const w = el.clientWidth || 400, h = el.clientHeight || 220, r = window.devicePixelRatio || 1;
    c.width = w * r;
    c.height = h * r;
    c.style.width = `${w}px`;
    c.style.height = `${h}px`;
    el.appendChild(c);
    const g = c.getContext("2d");
    g.scale(r, r);
    g.font = "600 12px Outfit, Segoe UI, sans-serif";
    return { c, g, w, h };
  }
  const empty = (el, text) => (el.innerHTML = `<div class="empty">${esc(text)}</div>`);
  const tip = $("#tip");
  function showTip(html, x, y) {
    tip.innerHTML = html;
    tip.hidden = false;
    tip.style.left = `${Math.min(window.innerWidth - tip.offsetWidth - 8, x + 12)}px`;
    tip.style.top = `${y + 12}px`;
  }
  const hideTip = () => (tip.hidden = true);
  // rows: [{label, value, note, color}]; centre: draw from a middle line (for + / − numbers)
  function bars(el, rows, fmt, opts = {}) {
    if (!rows.length) return empty(el, opts.empty || "Not enough plays yet.");
    const { c, g, w, h } = canvasIn(el);
    const L = Math.max(...rows.map((r) => g.measureText(r.label).width)) + 14, R = 70;
    const vals = rows.map((r) => r.value);
    let lo = opts.lo != null ? opts.lo : Math.max(0, Math.floor(Math.min(...vals) - 1)), hi = opts.hi != null ? opts.hi : Math.ceil(Math.max(...vals));
    if (opts.centre) {
      const m = Math.max(0.5, ...vals.map(Math.abs));
      lo = -m;
      hi = m;
    }
    if (hi <= lo) hi = lo + 1;
    const band = Math.min(32, (h - 6) / rows.length), bh = Math.max(8, band - 10);
    const X = (v) => L + ((v - lo) / (hi - lo)) * (w - L - R);
    const hits = [];
    rows.forEach((r, i) => {
      const y = 3 + i * band + (band - bh) / 2;
      g.fillStyle = css("--dim");
      g.textAlign = "right";
      g.textBaseline = "middle";
      g.fillText(r.label, L - 8, y + bh / 2);
      g.fillStyle = r.color || css("--s1");
      const x0 = opts.centre ? X(0) : L, x1 = X(r.value);
      g.beginPath();
      g.roundRect(Math.min(x0, x1), y, Math.max(3, Math.abs(x1 - x0)), bh, 4);
      g.fill();
      g.fillStyle = css("--text");
      g.textAlign = "left";
      g.fillText(fmt(r.value), Math.max(x0, x1) + 6, y + bh / 2);
      hits.push({ y0: y - 4, y1: y + bh + 4, r });
    });
    if (opts.centre) {
      g.strokeStyle = css("--line") || "rgba(255,255,255,0.15)";
      g.beginPath();
      g.moveTo(X(0) + 0.5, 0);
      g.lineTo(X(0) + 0.5, h);
      g.stroke();
    }
    c.onmousemove = (e) => {
      const b = c.getBoundingClientRect(), my = e.clientY - b.top;
      const hit = hits.find((x) => my >= x.y0 && my <= x.y1);
      if (!hit || !hit.r.note) return hideTip();
      showTip(`<b>${esc(hit.r.label)}</b> ${fmt(hit.r.value)}<div style="color:var(--dim)">${hit.r.note}</div>`, e.clientX, e.clientY);
    };
    c.onmouseleave = hideTip;
  }
  // ur: optional UR in each tenth, for the tooltip
  function tenthsChart(el, ten, ur, emptyText) {
    if (!ten) return empty(el, emptyText || "Needs at least 3 plays with detail of maps 1½ minutes or longer.");
    const { c, g, w, h } = canvasIn(el);
    const L = 54, R = 12, T = 10, B = 26;
    const lo = Math.floor(Math.min(...ten) - 0.5), hi = Math.ceil(Math.max(...ten) + 0.3);
    const X = (i) => L + ((i + 0.5) / 10) * (w - L - R), Y = (v) => T + (1 - (v - lo) / (hi - lo || 1)) * (h - T - B);
    g.strokeStyle = css("--grid") || "rgba(255,255,255,0.07)";
    g.fillStyle = css("--dim");
    g.textAlign = "right";
    g.textBaseline = "middle";
    for (let k = 0; k <= 3; k++) {
      const v = lo + ((hi - lo) * k) / 3;
      g.beginPath();
      g.moveTo(L, Math.round(Y(v)) + 0.5);
      g.lineTo(w - R, Math.round(Y(v)) + 0.5);
      g.stroke();
      g.fillText(`${v.toFixed(1)}%`, L - 6, Y(v));
    }
    g.textAlign = "center";
    g.textBaseline = "top";
    ["start", "middle", "end"].forEach((t, i) => g.fillText(t, L + ((i * 4.5 + 0.5) / 10) * (w - L - R) + (i === 1 ? 0 : 0), h - B + 8));
    g.strokeStyle = g.fillStyle = css("--s1");
    g.lineWidth = 2.2;
    g.beginPath();
    ten.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v))));
    g.stroke();
    ten.forEach((v, i) => {
      g.beginPath();
      g.arc(X(i), Y(v), 3.5, 0, Math.PI * 2);
      g.fill();
    });
    c.onmousemove = (e) => {
      const b = c.getBoundingClientRect(), i = Math.max(0, Math.min(9, Math.floor(((e.clientX - b.left - L) / (w - L - R)) * 10)));
      showTip(`<b>${i * 10}–${i * 10 + 10}%</b> of the map: ${pct(ten[i])}${ur && ur[i] != null ? `<div style="color:var(--dim)">UR ${ur[i].toFixed(1)}</div>` : ""}`, e.clientX, e.clientY);
    };
    c.onmouseleave = hideTip;
  }

  // ---------- what costs you the most ----------
  function struggles(d, model) {
    const out = [];
    // a pattern well below your average at your level (from the same lines as the prediction)
    let lvl = null;
    if (model && model.ready && window.MFPredict.level) {
      lvl = MFPredict.level(model);
      const at = (f) => f.a + f.b * lvl;
      // each pattern against the average of your patterns there
      const vals = Object.entries(model.fams || {}).map(([k, f]) => ({ k, v: at(f) }));
      const base = vals.reduce((a, x) => a + x.v, 0) / (vals.length || 1);
      const fams = vals.map((x) => ({ k: x.k, d: x.v - base })).sort((a, b) => a.d - b.d);
      d._lvl = { lvl, fams };
      const w = fams[0];
      if (w && w.d < -0.4)
        out.push({
          score: -w.d * 1.2,
          title: `${Word(w.k)} ${w.k === "jumpstream" || w.k === "handstream" ? "is" : "are"} your weakest pattern`,
          big: `${w.d.toFixed(2)}%`,
          why: `At your level (about MSD ${lvl.toFixed(1)}, where you'd get 96%) you get ${(-w.d).toFixed(2)}% less on ${WORD[w.k]} than on your patterns on average${fams[1] && fams[1].d < -0.3 ? `; next is ${WORD[fams[1].k]} (${fams[1].d.toFixed(2)}%)` : ""}.`,
          go: ["Practice planner", "library"],
        });
    }
    // stamina: the end of long maps against the start
    if (d.tenths) {
      const start = (d.tenths[0] + d.tenths[1] + d.tenths[2]) / 3, end = (d.tenths[7] + d.tenths[8] + d.tenths[9]) / 3;
      const drop = start - end;
      if (drop > 0.4)
        out.push({
          score: drop,
          title: "You fade towards the end of long maps",
          big: `−${drop.toFixed(2)}%`,
          why: `Over ${d.tenthsPlays} maps of 1½ minutes or more, your last 30% averages ${pct(end)} against ${pct(start)} for the first 30%. Longer maps and marathons build stamina.`,
          go: ["Marathon maker", "tools:marathon"],
        });
    }
    // a finger behind the others, and one hand behind the other
    if (d.fingers.length >= 2) {
      const avg = d.fingers.reduce((a, f) => a + f.acc, 0) / d.fingers.length;
      const w = d.fingers.slice().sort((a, b) => a.acc - b.acc)[0];
      if (avg - w.acc > 0.5) out.push({ score: (avg - w.acc) * 0.9, title: `Your ${w.label.replace(/^L /, "left ").replace(/^R /, "right ").toLowerCase()} finger is behind`, big: `−${(avg - w.acc).toFixed(2)}%`, why: `${pct(w.acc)} against ${pct(avg)} for your fingers on average, over ${w.n} plays.` });
    }
    const hl = d.hands.Left, hr = d.hands.Right;
    if (hl != null && hr != null && Math.abs(hl - hr) > 0.8) {
      const weak = hl < hr ? "left" : "right";
      out.push({ score: Math.abs(hl - hr) * 0.8, title: `Your ${weak} hand is behind the other`, big: `−${Math.abs(hl - hr).toFixed(2)}%`, why: `Left ${pct(hl)}, right ${pct(hr)}. Maps or patterns that lean on your ${weak} hand will cost you more.` });
    }
    // long note releases
    if (d.release && d.release.n >= 10 && d.release.abs > 22) {
      const side = d.release.mean < -4 ? "early" : d.release.mean > 4 ? "late" : null;
      out.push({ score: (d.release.abs - 18) / 8, title: `Your LN releases are ${d.release.abs.toFixed(1)}ms off`, big: `${d.release.abs.toFixed(0)}ms`, why: `On average over ${d.release.n} plays${side ? `, and mostly ${side} (${d.release.mean > 0 ? "+" : ""}${d.release.mean.toFixed(1)}ms): try letting go ${side === "early" ? "a little later" : "a little sooner"}` : ""}. The LN release window (Settings → Windows) shows it as you play.` });
    }
    // misses: a pattern you miss on much more than the rest
    const pats = Object.entries(d.pat).filter(([, x]) => x.n >= 500);
    if (pats.length >= 2) {
      const all = pats.reduce((a, [, x]) => a + x.miss, 0) / pats.reduce((a, [, x]) => a + x.n, 0) * 1000;
      const [k, x] = pats.slice().sort((a, b) => b[1].missPer1k - a[1].missPer1k)[0];
      if (all > 0 && x.missPer1k > all * 1.4 && x.missPer1k - all > 2) out.push({ score: (x.missPer1k - all) / 4, title: `You miss most on ${WORD[k]}`, big: `${x.missPer1k.toFixed(1)}/1000`, why: `${x.missPer1k.toFixed(1)} misses per 1000 notes of ${WORD[k]}, against ${all.toFixed(1)} across all your patterns.` });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, 6);
  }

  // ---------- the page ----------
  const tile = (k, v, s) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ""}</div>`;
  // the first time after an update, every play's file is read once (kept after that): show how far
  let reading = null;
  if (desk.onOverviewProgress) desk.onOverviewProgress((p) => {
    if (!reading) return;
    const el = $("#tiles");
    if (el && p.total > 50) el.innerHTML = `<div class="tile"><div class="k">Reading your plays</div><div class="v">${p.done} / ${p.total}</div><div class="s">Only the first time: it's kept after this</div></div>`;
  });
  // a canvas of a fixed size (the heatmap)
  function canvasSized(el, w, h) {
    el.innerHTML = "";
    const c = document.createElement("canvas");
    c.style.width = `${w}px`;
    c.style.height = `${h}px`;
    el.appendChild(c);
    const r = window.devicePixelRatio || 1;
    c.width = Math.round(w * r);
    c.height = Math.round(h * r);
    const g = c.getContext("2d");
    g.setTransform(r, 0, 0, r, 0, 0);
    g.font = "600 11px Outfit, Segoe UI, sans-serif";
    return { c, g, w, h };
  }
  // the helpers overview-std.js draws with
  const K = { css, esc, pct, tile, empty, bars, tenthsChart, canvasIn, canvasSized, showTip, hideTip };
  // show one mode's parts of the page
  function showMode() {
    const std = view.mode === "osu";
    document.body.classList.toggle("std", std);
    $("#keys").hidden = std;
    $("#maniaGrid").hidden = std;
    $("#stdGrid").hidden = !std;
    if (!std) ($("#stdEmpty").hidden = true), ($(".struggles").hidden = false);
    $("#modeTag").textContent = std ? "osu!standard" : "osu!mania";
    $(".struggles > .sub").textContent = std ? "Biggest first. Each one is worked out from your saved osu!standard plays." : "Biggest first. Each one is worked out from your saved plays.";
  }
  let renderId = 0;
  async function render() {
    const id = ++renderId, mode = view.mode;
    showMode();
    reading = true;
    let d;
    try {
      d = await desk.overviewData(mode === "osu" ? { mode: "osu", days: view.days } : { keys: view.keys, days: view.days });
    } finally {
      if (id === renderId) reading = false;
    }
    // a newer render (another mode, key count or range) started meanwhile: that one shows
    if (id !== renderId || mode !== view.mode) return;
    $("#note").textContent = "";
    if (mode === "osu") return window.OverviewStd.render(d, K);
    const from = view.days ? Date.now() - view.days * 86400000 : 0;
    const mine = history.filter((p) => p.keys === view.keys && p.at >= from);
    const model = window.MFPredict ? MFPredict.build(mine, view.keys) : null;
    const list = struggles(d, model);
    const accs = mine.map((p) => p.acc).filter((a) => a != null);
    $("#tiles").innerHTML = [
      tile("Plays", d.plays, `${d.detailed} with note-by-note detail`),
      tile("Average", pct(accs.reduce((a, v) => a + v, 0) / (accs.length || 1)), `${view.keys}K`),
      tile("Your level", d._lvl ? `MSD ${d._lvl.lvl.toFixed(1)}` : "–", d._lvl ? "where you'd get 96%" : model && !model.ready ? `needs ${model.need - model.plays} more plays` : ""),
      tile("MAX:300", d.mapa ? `${d.mapa.toFixed(2)}:1` : "–", "MARV to PERF"),
      tile("Misses", d.missPer1k != null ? d.missPer1k.toFixed(1) : "–", "per 1000 notes"),
    ].join("");
    $("#struggles").innerHTML = list.length
      ? list.map((s, i) => `<div class="st-item"><span class="st-n">${i + 1}</span><b>${esc(s.title)}</b><span class="big">${esc(s.big)}</span><div class="why">${s.why}</div>${s.go ? `<span class="go"><button data-go="${s.go[1]}">${esc(s.go[0])}</button></span>` : ""}</div>`).join("")
      : `<div class="st-good">${d.plays < 6 ? "Play a few more maps and this fills in." : "Nothing stands out: your patterns, fingers and stamina are all close to your average."}</div>`;
    // and what's getting better
    const better = Object.entries(d.recent).map(([k, r]) => ({ k, d: r.now - r.before })).filter((x) => x.d >= 1).sort((a, b) => b.d - a.d).slice(0, 3);
    if (better.length) $("#struggles").innerHTML += `<div class="st-good">Getting better lately: ${better.map((x) => `${WORD[x.k]} +${x.d.toFixed(2)}%`).join(", ")} (last 30 days against before).</div>`;
    const s = [css("--s1"), css("--s2"), css("--s6"), css("--s3"), css("--s4"), css("--s5")];
    const col = (k) => s[ORDER.indexOf(k)] || css("--s1");
    const patRows = ORDER.filter((k) => d.pat[k] && d.pat[k].n >= 100);
    bars($("#cPat"), patRows.map((k) => ({ label: PAT[k], value: d.pat[k].acc, color: col(k), note: `${d.pat[k].n.toLocaleString()} notes in ${d.pat[k].plays} plays` })), (v) => pct(v), { empty: "Needs plays with detail (from replays)." });
    bars($("#cMiss"), patRows.map((k) => ({ label: PAT[k], value: d.pat[k].missPer1k, color: col(k), note: `${d.pat[k].miss} misses in ${d.pat[k].n.toLocaleString()} notes` })), (v) => v.toFixed(1), { lo: 0, empty: "Needs plays with detail (from replays)." });
    tenthsChart($("#cTen"), d.tenths);
    if (d.tenths) $("#tenSub").textContent = `your accuracy in each tenth of long maps (${d.tenthsPlays} maps)`;
    bars($("#cFing"), d.fingers.map((f) => ({ label: f.label, value: f.acc, note: `${f.n} plays` })), (v) => pct(v));
    if (d._lvl) bars($("#cLvl"), d._lvl.fams.map((f) => ({ label: PAT[f.k], value: f.d, color: col(f.k), note: `against your patterns' average at MSD ${d._lvl.lvl.toFixed(1)}` })), (v) => `${v > 0 ? "+" : ""}${v.toFixed(2)}%`, { centre: true });
    else empty($("#cLvl"), model && !model.ready ? `Needs ${model.need - model.plays} more plays of ${view.keys}K.` : "Not enough plays yet.");
    const rec = ORDER.filter((k) => d.recent[k]);
    bars($("#cRecent"), rec.map((k) => ({ label: PAT[k], value: d.recent[k].now - d.recent[k].before, color: col(k), note: `${pct(d.recent[k].now)} lately, ${pct(d.recent[k].before)} before` })), (v) => `${v > 0 ? "+" : ""}${v.toFixed(2)}%`, { centre: true, empty: "Needs plays both in the last 30 days and before." });
    $("#note").textContent = d.detailed < d.plays ? `Patterns, misses and stamina come from the ${d.detailed} plays with note-by-note detail (saved since 2.0, or imported with their replay). Fingers, hands and LN releases use every play.` : "";
  }
  function buildKeys() {
    const n = {};
    for (const p of history) n[p.keys] = (n[p.keys] || 0) + 1;
    const ks = Object.keys(n).map(Number).sort((a, b) => a - b);
    if (!view.keys || !n[view.keys]) view.keys = +Object.keys(n).sort((a, b) => n[b] - n[a])[0] || 4;
    $("#keys").innerHTML = ks.map((k) => `<button data-k="${k}" class="${k === view.keys ? "on" : ""}">${k}K</button>`).join("");
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.key || !b.parentElement) return; // overview-std.js: the heatmap's key filter
    if (b.dataset.k) (view.keys = +b.dataset.k), buildKeys(), render();
    else if (b.parentElement.id === "range") {
      for (const x of b.parentElement.children) x.classList.toggle("on", x === b);
      view.days = +b.dataset.v;
      render();
    } else if (b.dataset.go) {
      const [page, tab] = b.dataset.go.split(":");
      window.top.postMessage({ kmt: "go", page, arg: tab ? `tab:${tab}` : undefined }, "*");
    }
  });
  let rz = 0;
  window.addEventListener("resize", () => {
    clearTimeout(rz);
    rz = setTimeout(render, 150);
  });
  // the hub's mode switch: the starting mode from the settings, then live from the hub
  function setMode(m) {
    m = m === "osu" ? "osu" : "mania";
    if (m === view.mode) return;
    view.mode = m;
    hideTip();
    render();
  }
  window.addEventListener("message", (e) => {
    const m = e.data;
    if (m && m.kmt === "mode") setMode(m.mode);
  });
  (async () => {
    try {
      const st = desk.getSettings ? await desk.getSettings() : null;
      if (st && st.hubMode === "osu") view.mode = "osu";
    } catch {}
    history = ((await desk.historyAll()) || []).filter((p) => p.mode !== "osu");
    buildKeys();
    render();
  })();
  if (desk.on) desk.on("historyChanged", async () => ((history = ((await desk.historyAll()) || []).filter((p) => p.mode !== "osu")), render()));
})();
