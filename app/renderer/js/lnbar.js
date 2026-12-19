// The LN release window: a small window over osu!, see-through except while you play a map with
// long notes. Two styles:
//   colour: the whole window is one colour, from your last 12 releases on average: gold on time,
//           fading to fully blue when you release early and fully red when late
//   bar:    a UR bar for releases (a tick per recent release against the release windows, an arrow
//           at the average) on a background tinted the same way
(() => {
  "use strict";
  const desk = window.desk;
  const fill = document.getElementById("fill");
  const cv = document.getElementById("bar"), ctx = cv.getContext("2d");
  let data = null, moving = false, style = "colour", lastColor = null;

  const GOLD = [245, 197, 66], BLUE = [40, 130, 255], RED = [255, 55, 55];
  const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  // gold within 4 ms of on time, fully blue / red from 12 ms early / late
  function colour(mean) {
    const t = Math.max(0, Math.min(1, (Math.abs(mean) - 4) / 8));
    return mix(GOLD, mean < 0 ? BLUE : RED, t);
  }
  const avg = (rs) => (rs.length ? rs.reduce((a, r) => a + r.e, 0) / rs.length : null);

  
  const ZONES = ["rgba(255,255,255,0.55)", "rgba(255,214,90,0.5)", "rgba(110,220,120,0.45)", "rgba(90,170,255,0.4)", "rgba(190,120,255,0.35)"];

  function draw() {
    const dpr = window.devicePixelRatio || 1, W = window.innerWidth, H = window.innerHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const recent = (data && data.recent) || [];
    const last = recent.slice(0, 12);
    const mean = last.length ? last.reduce((a, r) => a + r.e, 0) / last.length : 0;
    const c = last.length ? colour(mean) : GOLD;
    // the whole window in the colour
    const r = Math.min(14, H / 3);
    ctx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},0.82)`;
    ctx.beginPath();
    ctx.roundRect(0, 0, W, H, r);
    ctx.fill();
    // the bar
    const win = (data && data.windows && data.windows.length === 5 ? data.windows : [24, 61, 94, 124, 148]);
    const range = win[4], pad = 14, cx = W / 2, half = W / 2 - pad;
    const barH = Math.max(8, Math.min(22, H * 0.28)), y = H * 0.55 - barH / 2;
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.beginPath();
    ctx.roundRect(pad - 4, y - 4, W - 2 * pad + 8, barH + 8, 6);
    ctx.fill();
    for (let i = 4; i >= 0; i--) {
      const w = (win[i] / range) * half;
      ctx.fillStyle = ZONES[i];
      ctx.fillRect(cx - w, y, 2 * w, barH);
    }
    ctx.fillStyle = "#fff";
    ctx.fillRect(cx - 1, y - 6, 2, barH + 12);
    // ticks, newest brightest
    recent.forEach((rel, i) => {
      const x = cx + (Math.max(-range, Math.min(range, rel.e)) / range) * half;
      ctx.globalAlpha = Math.max(0.12, 1 - i / recent.length);
      ctx.fillStyle = "#0b0b10";
      ctx.fillRect(x - 1.5, y - 8, 3, barH + 16);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x - 0.75, y - 7, 1.5, barH + 14);
    });
    ctx.globalAlpha = 1;
    // the average
    if (last.length) {
      const x = cx + (Math.max(-range, Math.min(range, mean)) / range) * half;
      ctx.fillStyle = "#fff";
      ctx.strokeStyle = "rgba(0,0,0,0.6)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, y - 6);
      ctx.lineTo(x - 7, y - 16);
      ctx.lineTo(x + 7, y - 16);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    // labels
    const fs = Math.max(9, Math.min(13, H * 0.17));
    ctx.font = `700 ${fs}px Outfit, sans-serif`;
    ctx.textBaseline = "top";
    ctx.fillStyle = "rgba(0,0,0,0.75)";
    ctx.textAlign = "left";
    ctx.fillText("EARLY", pad, 5);
    ctx.textAlign = "right";
    ctx.fillText("LATE", W - pad, 5);
    if (last.length) {
      ctx.textAlign = "center";
      ctx.fillText(`${mean > 0.05 ? "+" : mean < -0.05 ? "−" : ""}${Math.abs(mean).toFixed(1)} ms`, cx, 5);
    }
  }


  function show() {
    document.body.classList.toggle("style-bar", style === "bar");
    if (style === "bar") return draw();
    const m = avg(((data && data.recent) || []).slice(0, 12));
    const c = m == null ? GOLD : colour(m);
    const css = `rgb(${c[0]},${c[1]},${c[2]})`;
    if (css !== lastColor) fill.style.backgroundColor = lastColor = css;
  }

  desk.on("lnbar", (d) => {
    const active = !!(d && d.active);
    document.body.classList.toggle("on", active);
    if (!active) return;
    data = d;
    if (d.style) style = d.style;
    show();
  });
  desk.on("lnbarStyle", (s) => {
    style = s === "bar" ? "bar" : "colour";
    show();
  });
  desk.on("lnbarMove", (on) => {
    moving = !!on;
    document.body.classList.toggle("moving", moving);
    if (moving && !data) data = { recent: [-22, -9, -3, 1, 4, 12, -6, 18, -14, 2].map((e, i) => ({ e, s: 10 - i })) };
    show();
  });
  window.addEventListener("resize", () => style === "bar" && draw());
  if (desk.getSettings) desk.getSettings().then((s) => { style = s.lnBarStyle === "bar" ? "bar" : "colour"; show(); });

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
