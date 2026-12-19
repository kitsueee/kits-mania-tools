// The LN release window: a small window over osu! that's just a colour while you play a map with
// long notes, see-through otherwise. The colour follows your recent releases (average of the last
// 12): gold on time, turning fully blue when you release early and fully red when late, fading
// smoothly between them.
(() => {
  "use strict";
  const desk = window.desk;
  const fill = document.getElementById("fill");
  let moving = false, lastColor = null;

  const GOLD = [245, 197, 66], BLUE = [40, 130, 255], RED = [255, 55, 55];
  const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  // gold within 4 ms of on time, fully blue / red from 12 ms early / late
  function colour(mean) {
    const t = Math.max(0, Math.min(1, (Math.abs(mean) - 4) / 8));
    return mix(GOLD, mean < 0 ? BLUE : RED, t);
  }
  function set(c) {
    const css = `rgb(${c[0]},${c[1]},${c[2]})`;
    if (css !== lastColor) fill.style.backgroundColor = lastColor = css;
  }

  desk.on("lnbar", (d) => {
    const active = !!(d && d.active);
    document.body.classList.toggle("on", active);
    if (!active) return;
    const last = (d.recent || []).slice(0, 12);
    if (!last.length) return set(GOLD);
    set(colour(last.reduce((a, r) => a + r.e, 0) / last.length));
  });
  desk.on("lnbarMove", (on) => {
    moving = !!on;
    document.body.classList.toggle("moving", moving);
    if (moving && !lastColor) set(GOLD);
  });

  // move mode: drag to move, the corner to resize, double-click to lock
  let start = null;
  const mv = document.getElementById("move");
  mv.addEventListener("pointerdown", (e) => {
    if (!moving) return;
    start = { x: e.screenX, y: e.screenY, mode: e.target.classList.contains("corner") ? "resize" : "move" };
    mv.setPointerCapture(e.pointerId);
    desk.lnBarMove("start", 0, 0, start.mode);
  });
  mv.addEventListener("pointermove", (e) => {
    if (start) desk.lnBarMove("move", e.screenX - start.x, e.screenY - start.y, start.mode);
  });
  const end = () => {
    if (start) desk.lnBarMove("end", 0, 0, start.mode);
    start = null;
  };
  mv.addEventListener("pointerup", end);
  mv.addEventListener("pointercancel", end);
  mv.addEventListener("dblclick", () => desk.lnBarSetMoving(false));
})();
