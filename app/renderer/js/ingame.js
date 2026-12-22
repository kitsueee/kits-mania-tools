// The in-game overlay: accuracy, pp, combo, UR, judgements, PB and prediction in a small card that
// sits over osu! (clicks go through it). The main process shows it only while osu! is in front.
(() => {
  "use strict";
  const desk = window.desk;
  const fit = document.getElementById("fit"), card = document.getElementById("card");
  let moving = false, last = "";
  const pct = (a) => (a == null ? "–" : `${a.toFixed(2)}%`);
  const SAMPLE = { active: true, acc: 98.76, counts: [612, 240, 18, 4, 1, 2], pp: 312, combo: 431, maxCombo: 588, ur: 87.4, hands: { L: 98.9, R: 98.6 }, pb: 98.41, pred: { acc: 98.2, lo: 97.4, hi: 99 }, dan: "8th", show: null };

  function html(d) {
    const s = d.show || { acc: true, pp: true, combo: true, ur: true, judgements: true, pb: true, pred: true };
    const out = [];
    if (s.acc !== false) out.push(`<div class="acc">${pct(d.acc)}${d.lazer ? "<small>LAZER</small>" : ""}</div>`);
    const row = [];
    if (s.pp !== false && d.pp != null) row.push(`<span><em>PP</em>${Math.round(d.pp)}</span>`);
    if (s.combo !== false && d.combo != null) row.push(`<span><em>COMBO</em>${d.combo}${d.maxCombo ? `<em style="margin-left:3px">/ ${d.maxCombo}</em>` : ""}</span>`);
    if (s.ur !== false && d.ur != null) row.push(`<span><em>UR</em>${d.ur.toFixed(1)}</span>`);
    if (s.dan && d.dan) row.push(`<span>${d.dan}</span>`);
    if (row.length) out.push(`<div class="row">${row.join("")}</div>`);
    if (s.hands && d.hands) out.push(`<div class="row"><span><em>LEFT</em>${pct(d.hands.L)}</span><span><em>RIGHT</em>${pct(d.hands.R)}</span></div>`);
    if (s.judgements !== false && d.counts) {
      const c = d.counts, n = ["MAX", "300", "200", "100", "50", "MISS"], k = ["m", "p", "g", "o", "b", "x"];
      out.push(`<div class="j">${c.map((v, i) => `<span class="${k[i]}"><em>${n[i]}</em>${v}</span>`).join("")}</div>`);
    }
    const pb = [];
    if (s.pb !== false && d.newPB != null) pb.push(`<span class="new">NEW PB +${d.newPB.toFixed(2)}%</span>`);
    else if (s.pb !== false && d.pb != null) pb.push(`PB ${pct(d.pb)}`);
    if (s.pred !== false && d.pred) {
      const diff = d.acc != null ? d.acc - d.pred.acc : null;
      pb.push(`pred ${pct(d.pred.acc)}${diff != null && d.results ? ` <span class="${diff >= 0 ? "up" : "down"}">${diff >= 0 ? "+" : ""}${diff.toFixed(2)}</span>` : ""}`);
    }
    if (pb.length) out.push(`<div class="pb">${pb.join(" · ")}</div>`);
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
  }
  desk.on("ingame", (d) => d && d.active && show(d));
  desk.on("ingameMove", (on) => {
    moving = !!on;
    document.body.classList.toggle("moving", moving);
    if (moving && !last) show(SAMPLE);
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
