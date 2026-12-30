// The in-game overlay: accuracy, pp, combo, UR, judgements, PB and prediction in a small card that
// sits over osu! (clicks go through it). The main process shows it only while osu! is in front.
(() => {
  "use strict";
  const desk = window.desk;
  const fit = document.getElementById("fit"), card = document.getElementById("card");
  let moving = false, last = "";
  const pct = (a) => (a == null ? "–" : `${a.toFixed(2)}%`);
  const SAMPLE = { active: true, acc: 98.76, counts: [612, 240, 18, 4, 1, 2], pp: 312, combo: 431, maxCombo: 588, ur: 87.4, hands: { L: 98.9, R: 98.6 }, pb: 98.41, pred: { acc: 98.2, lo: 97.4, hi: 99 }, dan: "8th", map: { artist: "Artist", title: "Song title", version: "Hard", rate: 1 }, msd: { v: 24.31, name: "MSD" }, bpm: { main: 180, min: 180, max: 180 }, density: { values: Array.from({ length: 96 }, (_, i) => 0.25 + 0.7 * Math.abs(Math.sin(i / 9) * Math.cos(i / 23))), pos: 0.4 }, show: null };
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const bpmText = (b) => (Math.abs(b.max - b.min) < 0.5 ? `${Math.round(b.main)}` : `${Math.round(b.main)}<em style="margin-left:3px">${Math.round(b.min)}–${Math.round(b.max)}</em>`);

  function html(d) {
    const s = d.show || { acc: true, pp: true, combo: true, ur: true, judgements: true, pb: true, pred: false };
    const out = [];
    if (s.map && d.map) out.push(`<div class="mapi"><b>${esc(d.map.title)}</b> <span>[${esc(d.map.version)}]${d.map.rate && d.map.rate !== 1 ? ` ${+d.map.rate.toFixed(2)}x` : ""}</span></div>`);
    if (s.acc !== false) out.push(`<div class="acc">${pct(d.acc)}${d.lazer ? "<small>LAZER</small>" : ""}</div>`);
    const row = [];
    if (s.pp !== false && d.pp != null) row.push(`<span><em>PP</em>${Math.round(d.pp)}</span>`);
    if (s.combo !== false && d.combo != null) row.push(`<span><em>COMBO</em>${d.combo}${d.maxCombo ? `<em style="margin-left:3px">/ ${d.maxCombo}</em>` : ""}</span>`);
    if (s.ur !== false && d.ur != null) row.push(`<span><em>UR</em>${d.ur.toFixed(1)}</span>`);
    if (s.dan && d.dan) row.push(`<span>${d.dan}</span>`);
    if (s.msd && d.msd) row.push(`<span><em>${esc(d.msd.name)}</em>${d.msd.v.toFixed(2)}</span>`);
    if (s.bpm && d.bpm) row.push(`<span><em>BPM</em>${bpmText(d.bpm)}</span>`);
    if (row.length) out.push(`<div class="row">${row.join("")}</div>`);
    if (s.hands && d.hands) out.push(`<div class="row"><span><em>LEFT</em>${pct(d.hands.L)}</span><span><em>RIGHT</em>${pct(d.hands.R)}</span></div>`);
    if (s.judgements !== false && d.counts) {
      const c = d.counts, n = ["MAX", "300", "200", "100", "50", "MISS"], k = ["m", "p", "g", "o", "b", "x"];
      out.push(`<div class="j">${c.map((v, i) => `<span class="${k[i]}"><em>${n[i]}</em>${v}</span>`).join("")}</div>`);
    }
    const pb = [];
    if (s.pb !== false && d.newPB != null) pb.push(`<span class="new">NEW PB +${d.newPB.toFixed(2)}%</span>`);
    else if (s.pb !== false && d.pb != null) pb.push(`PB ${pct(d.pb)}`);
    if (s.pred && d.pred) {
      const diff = d.acc != null ? d.acc - d.pred.acc : null;
      pb.push(`pred ${pct(d.pred.acc)}${diff != null && d.results ? ` <span class="${diff >= 0 ? "up" : "down"}">${diff >= 0 ? "+" : ""}${diff.toFixed(2)}</span>` : ""}`);
    }
    if (pb.length) out.push(`<div class="pb">${pb.join(" · ")}</div>`);
    // the density strip: its bars are drawn on the canvas (it changes every update, the rest doesn't)
    if (s.density && d.density) out.push(`<canvas class="dens" width="460" height="40"></canvas>`);
    return out.join("");
  }
  // fill the window: the content is laid out at 230px wide and scaled to fit
  function scale() {
    const W = card.clientWidth - 24, H = card.clientHeight - 20;
    fit.style.transform = "none";
    const h = fit.scrollHeight || 1;
    const z = Math.max(0.4, Math.min(W / 230, H / h, 3));
    fit.style.transform = `scale(${z})`;
  }
  function show(d) {
    if (d.opacity != null) card.style.setProperty("--bg", Math.max(0, Math.min(100, d.opacity)) / 100);
    const h = html(d);
    if (h !== last) {
      fit.innerHTML = last = h;
      scale();
    }
    drawDensity(d.density);
  }
  function drawDensity(dn) {
    const cv = fit.querySelector("canvas.dens");
    if (!cv || !dn || !dn.values || !dn.values.length) return;
    const g = cv.getContext("2d"), W = cv.width, H = cv.height, n = dn.values.length, bw = W / n;
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#8f93e6";
    g.clearRect(0, 0, W, H);
    const at = Math.max(0, Math.min(1, dn.pos || 0)) * W;
    for (let i = 0; i < n; i++) {
      const v = Math.max(0.06, dn.values[i]), h = Math.max(2, v * (H - 4)), x = i * bw;
      g.fillStyle = x + bw / 2 <= at ? accent : "rgba(255,255,255,0.28)";
      g.fillRect(x + 0.5, H - h, Math.max(1, bw - 1), h);
    }
    g.fillStyle = "#fff";
    g.fillRect(Math.max(0, Math.min(W - 3, at - 1.5)), 0, 3, H);
  }
  desk.on("ingame", (d) => d && d.active && show(d));
  desk.on("ingameMove", (on) => {
    moving = !!on;
    document.body.classList.toggle("moving", moving);
    // nothing to show yet: a made-up play, with what Settings says to show, so you can size it
    if (moving && !last) {
      show(SAMPLE);
      if (desk.getSettings)
        desk.getSettings().then((x) => {
          if (!x || !moving || last !== html(SAMPLE)) return;
          show({ ...SAMPLE, opacity: x.ingameOpacity, show: { acc: x.igAcc !== false, pp: x.igPP !== false, combo: x.igCombo !== false, ur: x.igUR !== false, judgements: x.igJudgements !== false, hands: !!x.igHands, pb: x.igPB !== false, pred: x.igPred !== false, dan: !!x.igDan, map: !!x.igMap, msd: !!x.igMsd, bpm: !!x.igBpm, density: !!x.igDensity } });
        });
    }
  });
  window.addEventListener("resize", scale);

  // move mode: drag to move, the corner to resize, double-click to lock
  let start = null;
  const mv = document.getElementById("move");
  mv.addEventListener("pointerdown", (e) => {
    if (!moving) return;
    start = { x: e.screenX, y: e.screenY, mode: e.target.classList.contains("corner") ? "resize" : "move" };
    mv.setPointerCapture(e.pointerId);
    desk.ingameMove("start", 0, 0, start.mode);
  });
  mv.addEventListener("pointermove", (e) => start && desk.ingameMove("move", e.screenX - start.x, e.screenY - start.y, start.mode));
  mv.addEventListener("pointerup", () => {
    if (!start) return;
    start = null;
    desk.ingameMove("end");
  });
  mv.addEventListener("dblclick", () => desk.ingameSetMoving(false));
})();
