// osu!standard drawing for the Replay renderer: the playfield, circles, sliders, spinners, the
// cursor, key counter, judgements, HUD and the live click heatmap. replay.js feeds it a map from
// StdCore.parse, the result of StdCore.judge and the replay's frames; draw() paints one moment.
(() => {
  "use strict";
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const DEFAULT_COLOURS = [[255, 192, 0], [0, 202, 0], [18, 124, 255], [242, 24, 57]];
  const JCOL = ["#8fd4ff", "#57e313", "#ffb13c", "#ff3b3b"];
  const KEYS = ["K1", "K2", "M1", "M2"];
  const rgb = (c, k = 1, a = 1) => `rgba(${Math.round(clamp(c[0] * k, 0, 255))},${Math.round(clamp(c[1] * k, 0, 255))},${Math.round(clamp(c[2] * k, 0, 255))},${a})`;
  const lower = (arr, v, get) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (get(arr[m]) < v) lo = m + 1; else hi = m; } return lo; };
  const upper = (arr, v, get) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (get(arr[m]) <= v) lo = m + 1; else hi = m; } return lo; };

  // [Colours] Combo1..8 of the .osu text; null when the map has none (the skin's, or osu!'s, are used)
  function mapColours(text) {
    const out = []; let inSec = false;
    for (const raw of String(text || "").split(/\r?\n/)) {
      const line = raw.trim(); if (/^\[.+]$/.test(line)) { inSec = /^\[colours]$/i.test(line); continue; }
      const m = inSec && /^Combo(\d+)\s*:\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(line);
      if (m) out[Number(m[1]) - 1] = [Number(m[2]), Number(m[3]), Number(m[4])];
    }
    const list = out.filter(Boolean); return list.length ? list : null;
  }
  function comboColours(text) { return mapColours(text) || DEFAULT_COLOURS; }

  // key state from a frame's bits (K1 also sets M1, K2 also sets M2: count them as K1 / K2)
  function held(k) { return [!!(k & 4), !!(k & 8), !!(k & 1) && !(k & 4), !!(k & 2) && !(k & 8)]; }

  // everything that doesn't change while the replay plays, worked out once
  function build(map, judged, frames, osuText) {
    const S = { map, judged, frames, mapColours: mapColours(osuText), hitAt: [], events: [], presses: [[], [], [], []], hits: [], misses: [], missHeat: [] };
    const objs = map.objects || [], W = map.windows || { 50: 150 }, res = (judged && judged.objects) || [], hits = (judged && judged.hits) || [];
    let heat = null;
    try { heat = window.StdCore && window.StdCore.heat ? window.StdCore.heat(hits, map.radius) : null; } catch { heat = null; }
    S.hits = hits.map((h, k) => ({ ...h, hx: heat && heat[k] ? heat[k].x : h.dx / map.radius, hy: heat && heat[k] ? heat[k].y : h.dy / map.radius })).sort((a, b) => a.t - b.t);
    S.usedKeys = KEYS.map(key => S.hits.some(h => h.key === key));
    S.usedKeys[0] = S.usedKeys[1] = true;
    let maxLen = 0;
    objs.forEach((o, n) => {
      const r = res[n] || { j: 3, hit: null }, h = r.hit !== null && r.hit !== undefined ? hits[r.hit] : null;
      S.hitAt[n] = h ? h.t : null;
      maxLen = Math.max(maxLen, (o.end || o.t) - o.t);
      // when the judgement shows: a circle when it's hit (or when it's missed), a slider or spinner at its end
      let t, x = o.x, y = o.y;
      if (o.kind === "circle") t = h ? h.t : o.t + W[50];
      else if (o.kind === "slider") { t = o.end; if (o.tail) { x = o.tail.x; y = o.tail.y; } }
      else t = o.end;
      S.events.push({ t, n, j: r.j, x, y, kind: o.kind });
    });
    S.maxLen = maxLen;
    // the last object of each combo: geki (hit300g) when the whole combo was 300s, katu (hit300k /
    // hit100k) when it had no 50s or misses
    { let from = 0; for (let n = 0; n < objs.length; n++) {
      if (n + 1 < objs.length && !objs[n + 1].newCombo) continue;
      const js = []; for (let k = from; k <= n; k++) js.push((res[k] || { j: 3 }).j);
      const e = S.events.find(x => x.n === n), j = js[js.length - 1];
      if (e && objs[n].kind !== "spinner") { if (js.every(x => x === 0)) e.special = "300g"; else if (js.every(x => x < 2)) e.special = j === 0 ? "300k" : "100k"; }
      from = n + 1;
    } }
    S.events.sort((a, b) => a.t - b.t);
    let combo = 0, c = [0, 0, 0, 0];
    for (const e of S.events) { combo = e.j < 3 ? combo + 1 : 0; c[e.j]++; e.combo = combo; e.counts = c.slice(); }
    let prev = 0; const pressAll = [];
    for (const f of frames) { const now = held(f.keys), was = held(prev); let any = false; for (let k = 0; k < 4; k++) if (now[k] && !was[k]) { S.presses[k].push(f.t); any = true; } if (any) pressAll.push(f); prev = f.keys; }
    // misses: where the cursor was when a circle (or a slider's head) was missed. The press that
    // missed it (early, or off the circle inside its window), else the cursor when its 50 window shut.
    objs.forEach((o, n) => {
      if (o.kind === "spinner") return;
      const r = res[n]; if (!r) return;
      const headJ = o.kind === "slider" ? (r.headJ != null ? r.headJ : (r.hit === null || r.hit === undefined ? 3 : 0)) : r.j;
      if (headJ !== 3) return;
      let at = null;
      if (r.headAt != null && r.headAt < o.t - 1e-6) at = r.headAt;
      else {
        const lo = lower(pressAll, o.t - W[50], f => f.t), hi = upper(pressAll, o.t + W[50], f => f.t);
        for (let i = lo; i < hi; i++) if (at === null || Math.abs(pressAll[i].t - o.t) < Math.abs(at - o.t)) at = pressAll[i].t;
      }
      const pressed = at !== null; if (!pressed) at = o.t + W[50];
      const cp = cursorAt(frames, at);
      S.misses.push({ t: at, n, x: cp.x, y: cp.y, ox: o.x, oy: o.y, pressed });
      // for the heatmap: turned like the hits, so +x runs from the previous object toward this one
      let ang = 0;
      for (let k = n - 1; k >= 0; k--) { const q = objs[k], e = q.kind === "slider" && q.endXY ? q.endXY : [q.x, q.y], vx = o.x - e[0], vy = o.y - e[1]; if (Math.hypot(vx, vy) > .5) { ang = Math.atan2(vy, vx); break; } }
      const cx = cp.x - o.x, cy = cp.y - o.y, ca = Math.cos(-ang), sa = Math.sin(-ang);
      let hx = (cx * ca - cy * sa) / map.radius, hy = (cx * sa + cy * ca) / map.radius; const d = Math.hypot(hx, hy);
      if (d > 1.3) { hx *= 1.3 / d; hy *= 1.3 / d; }
      S.missHeat.push({ t: at, hx, hy });
    });
    S.misses.sort((a, b) => a.t - b.t); S.missHeat.sort((a, b) => a.t - b.t);
    S.first = objs.length ? objs[0].t : 0; S.last = objs.length ? Math.max(...objs.map(o => o.end || o.t)) : 1;
    return S;
  }

  function cursorAt(frames, t) {
    if (!frames.length) return { x: 256, y: 192, keys: 0 };
    const i = upper(frames, t, f => f.t) - 1;
    if (i < 0) return frames[0];
    const a = frames[i], b = frames[i + 1];
    if (!b || b.t <= a.t) return a;
    const k = clamp((t - a.t) / (b.t - a.t), 0, 1);
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, keys: a.keys };
  }
  // a point along a slider path, f = 0..1 of its length (the path is sampled at even steps)
  function along(o, f) {
    const p = o.path; if (!p || !p.length) return [o.x, o.y];
    if (!o._cum) { const c = [0]; for (let i = 1; i < p.length; i++) c.push(c[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1])); o._cum = c; }
    const c = o._cum, total = c[c.length - 1]; if (!total) return p[0];
    const d = clamp(f, 0, 1) * total, i = clamp(upper(c, d, x => x) - 1, 0, p.length - 2), seg = c[i + 1] - c[i] || 1, k = (d - c[i]) / seg;
    return [p[i][0] + (p[i + 1][0] - p[i][0]) * k, p[i][1] + (p[i + 1][1] - p[i][1]) * k];
  }

  const tintCache = new WeakMap();
  function tinted(img, c) {
    let m = tintCache.get(img); if (!m) tintCache.set(img, m = new Map());
    const key = c.join(","); if (m.has(key)) return m.get(key);
    const cv = document.createElement("canvas"); cv.width = img.naturalWidth; cv.height = img.naturalHeight;
    const x = cv.getContext("2d"); x.drawImage(img, 0, 0); x.globalCompositeOperation = "multiply"; x.fillStyle = rgb(c); x.fillRect(0, 0, cv.width, cv.height);
    x.globalCompositeOperation = "destination-in"; x.drawImage(img, 0, 0); m.set(key, cv); return cv;
  }
  const ok = img => img && (img.naturalWidth || img.width) > 1;
  // a skin picture that's there but empty (1x1, osu!'s way to hide something): draw nothing for it
  const has = img => !!(img && (img.naturalWidth || img.width) > 0);
  const frameOf = (arr, i) => arr && arr.length ? arr[clamp(i, 0, arr.length - 1)] : null;
  const lerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  const imgW = img => (img.naturalWidth || img.width) / (img.hd ? 2 : 1), imgH = img => (img.naturalHeight || img.height) / (img.hd ? 2 : 1);

  let scratch = null;
  function scratchFor(W, H) { if (!scratch || scratch.width !== W || scratch.height !== H) { scratch = document.createElement("canvas"); scratch.width = W; scratch.height = H; } return scratch; }

  function draw(ctx, W, H, t, S, o) {
    const map = S.map, skin = o.skin || {}, portrait = H > W, u = Math.min(W, H) / 1080;
    const objs = map.objects || [], W50 = (map.windows || {})[50] || 150, preempt = map.preempt || 1200, fadeIn = map.fadeIn || 800;
    // background: the map's picture, dimmed
    if (o.bg && ok(o.bg)) { const iw = o.bg.naturalWidth, ih = o.bg.naturalHeight, k = Math.max(W / iw, H / ih); ctx.drawImage(o.bg, (W - iw * k) / 2, (H - ih * k) / 2, iw * k, ih * k); ctx.fillStyle = "rgba(0,0,0,.8)"; ctx.fillRect(0, 0, W, H); }
    // the playfield: 512x384 osu!px, 80% of the height (osu!'s gameplay area), centred, a bit low
    const s = portrait ? Math.min(W * .94 / 512, H * .62 / 384) : H * .8 / 384;
    const ox = (W - 512 * s) / 2, oy = (H - 384 * s) / 2 + (portrait ? 0 : 8 * s);
    const X = x => ox + x * s, Y = y => oy + y * s, r = map.radius * s;
    ctx.save(); ctx.strokeStyle = "rgba(255,255,255,.05)"; ctx.lineWidth = 1; ctx.strokeRect(ox - r, oy - r, 512 * s + 2 * r, 384 * s + 2 * r); ctx.restore();
    // the map's combo colours, else the skin's, else osu!'s (like stable with beatmap skins allowed)
    const palette = S.mapColours || skin.combos || DEFAULT_COLOURS;
    const colour = ob => { const i = ob.colourIndex != null ? ob.colourIndex : (ob.comboColour || 0); return palette[((i % palette.length) + palette.length) % palette.length]; };
    const k64 = map.radius / 64 * s; // skin pictures: 128 px (at 1x) is a circle's diameter
    const cur = cursorAt(S.frames, t), keysNow = held(cur.keys), anyDown = (cur.keys & 15) !== 0;
    const numFont = Math.round(r * .78);

    function number(n, x, y, a) {
      const digits = skin.digits;
      if (digits && digits.every(ok)) {
        const ds = String(n).split("").map(Number), k = map.radius / 64 * s * .8, ov = (skin.digitOverlap || 0) * k;
        const ws = ds.map(d => imgW(digits[d]) * k), h = imgH(digits[ds[0]]) * k, total = ws.reduce((p, q) => p + q, 0) - ov * (ds.length - 1);
        let px = x - total / 2; ds.forEach((d, i) => { ctx.drawImage(digits[d], px, y - h / 2, ws[i], h); px += ws[i] - ov; }); return;
      }
      ctx.save(); ctx.globalAlpha = a; ctx.font = `800 ${numFont}px Outfit, Segoe UI, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillStyle = "#fff"; ctx.shadowColor = "rgba(0,0,0,.7)"; ctx.shadowBlur = r * .12; ctx.fillText(String(n), x, y + r * .04); ctx.restore();
    }
    function circle(ob, x, y, a, scale = 1, withNumber = true) {
      const c = colour(ob), rr = r * scale, isSlider = ob.kind === "slider";
      // a slider's head: sliderstartcircle / sliderstartcircleoverlay, each falling back to hitcircle's
      const base = isSlider && has(skin.startCircle) ? skin.startCircle : skin.hitcircle;
      const over = isSlider && has(skin.startOverlay) ? skin.startOverlay : skin.overlay;
      ctx.save(); ctx.globalAlpha = a;
      if (ok(skin.hitcircle) || has(base)) {
        const k = k64 * scale, w = imgW(base) * k, h = imgH(base) * k;
        if (ok(base)) ctx.drawImage(tinted(base, c), x - w / 2, y - h / 2, w, h);
        if (withNumber && !skin.overlayAbove) number(ob.combo, x, y, a);
        if (ok(over)) { const w2 = imgW(over) * k, h2 = imgH(over) * k; ctx.drawImage(over, x - w2 / 2, y - h2 / 2, w2, h2); }
        if (withNumber && skin.overlayAbove) number(ob.combo, x, y, a);
      } else {
        const g = ctx.createRadialGradient(x, y - rr * .3, rr * .1, x, y, rr);
        g.addColorStop(0, rgb(c, 1.15)); g.addColorStop(1, rgb(c, .55));
        ctx.beginPath(); ctx.arc(x, y, rr * .93, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
        ctx.lineWidth = rr * .13; ctx.strokeStyle = "#fff"; ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y, rr * 1.0, 0, Math.PI * 2); ctx.lineWidth = rr * .04; ctx.strokeStyle = "rgba(0,0,0,.45)"; ctx.stroke();
        if (withNumber) number(ob.combo, x, y, a);
      }
      ctx.restore();
    }
    function approach(ob, x, y, a) {
      const k = (ob.t - t) / preempt; if (k <= 0 || k > 1) return;
      const sc = 1 + 3 * k, c = colour(ob);
      ctx.save(); ctx.globalAlpha = a * .9;
      if (ok(skin.approach)) { const kk = map.radius / 64 * s * sc, w = imgW(skin.approach) * kk, h = imgH(skin.approach) * kk; ctx.drawImage(tinted(skin.approach, c), x - w / 2, y - h / 2, w, h); }
      else { ctx.beginPath(); ctx.arc(x, y, r * sc * .97, 0, Math.PI * 2); ctx.lineWidth = Math.max(2, r * .09); ctx.strokeStyle = rgb(c, 1.1); ctx.stroke(); }
      ctx.restore();
    }
    // fade-in from AR; after the hit a quick grow-and-fade; a missed circle fades by the end of its 50 window
    function headAlpha(ob, n) {
      let a = clamp((t - (ob.t - preempt)) / fadeIn, 0, 1);
      const h = S.hitAt[n];
      if (h !== null && t >= h) return { a: 0, done: true, since: t - h };
      if (h === null && t > ob.t) a *= clamp(1 - (t - ob.t) / W50, 0, 1);
      return { a, done: false };
    }
    function hitBurst(ob, x, y, since) { if (since < 240) circle(ob, x, y, (1 - since / 240) * .9, 1 + .4 * since / 240, false); }

    function slider(ob, n) {
      const p = ob.path || [[ob.x, ob.y]], c = colour(ob);
      let a = clamp((t - (ob.t - preempt)) / fadeIn, 0, 1); if (t > ob.end) a *= clamp(1 - (t - ob.end) / 240, 0, 1);
      if (a <= 0) return;
      // the body, drawn opaque off to the side and laid on with its alpha (so the overlaps don't show)
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const q of p) { const x = X(q[0]), y = Y(q[1]); if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y; }
      const pad = r * 1.2, bx = Math.floor(clamp(minX - pad, 0, W)), by = Math.floor(clamp(minY - pad, 0, H)), bw = Math.ceil(clamp(maxX + pad, 0, W)) - bx, bh = Math.ceil(clamp(maxY + pad, 0, H)) - by;
      if (bw > 0 && bh > 0) {
        const sc = scratchFor(W, H), x2 = sc.getContext("2d");
        x2.clearRect(bx, by, bw, bh);
        x2.lineJoin = "round"; x2.lineCap = "round";
        const stroke = (w, style) => { x2.beginPath(); p.forEach((q, i) => i ? x2.lineTo(X(q[0]), Y(q[1])) : x2.moveTo(X(q[0]), Y(q[1]))); if (p.length === 1) x2.lineTo(X(p[0][0]) + .01, Y(p[0][1])); x2.lineWidth = w; x2.strokeStyle = style; x2.stroke(); };
        // like stable: a border in SliderBorder, then the track in SliderTrackOverride (or the combo
        // colour), darker at its edge and lighter in the middle, and a bit see-through
        const border = skin.sliderBorder || [255, 255, 255], track = skin.sliderTrack || c;
        const outer = track.map(v => v / 1.1), inner = track.map(v => Math.min(255, v * 1.125 + 63.75)), tw = r * 2 * (1 - .128);
        stroke(r * 2, rgb(border));
        for (let i = 0; i < 7; i++) { const k = i / 6; stroke(tw * (1 - k * .86), rgb(lerp(outer, inner, k))); }
        x2.globalCompositeOperation = "destination-out"; stroke(tw, "rgba(0,0,0,.3)"); x2.globalCompositeOperation = "source-over";
        ctx.save(); ctx.globalAlpha = a; ctx.drawImage(sc, bx, by, bw, bh, bx, by, bw, bh); ctx.restore();
      }
      const dur = ob.duration || Math.max(1, (ob.end - ob.t) / (ob.slides || 1)), slides = ob.slides || 1;
      const slideNow = clamp(Math.floor((t - ob.t) / dur), 0, slides - 1), slideStart = ob.t + slideNow * dur;
      // ticks still to come on this slide
      ctx.save(); ctx.globalAlpha = a;
      const sp = skin.scorePoint;
      for (const k of ob.ticks || []) {
        if (k.t <= t || k.t <= slideStart || k.t > slideStart + dur) continue;
        if (has(sp)) { if (ok(sp)) { const w = imgW(sp) * k64, h = imgH(sp) * k64; ctx.drawImage(sp, X(k.x) - w / 2, Y(k.y) - h / 2, w, h); } continue; }
        ctx.beginPath(); ctx.arc(X(k.x), Y(k.y), Math.max(2, r * .11), 0, Math.PI * 2); ctx.fillStyle = "#fff"; ctx.fill();
      }
      // sliderendcircle (and its overlay) at the far end, when the skin has one
      const head = p[0], tail = p[p.length - 1];
      if (has(skin.endCircle) && t < ob.end) {
        const ex = X(tail[0]), ey = Y(tail[1]);
        if (ok(skin.endCircle)) { const w = imgW(skin.endCircle) * k64, h = imgH(skin.endCircle) * k64; ctx.drawImage(tinted(skin.endCircle, c), ex - w / 2, ey - h / 2, w, h); }
        if (ok(skin.endOverlay)) { const w = imgW(skin.endOverlay) * k64, h = imgH(skin.endOverlay) * k64; ctx.drawImage(skin.endOverlay, ex - w / 2, ey - h / 2, w, h); }
      }
      // reverse arrows at the ends still to turn at (the next two repeats), pulsing like stable's
      let shown = 0;
      for (const rp of ob.repeats || []) {
        if (rp.t <= t || shown >= 2) continue; shown++;
        const atTail = Math.hypot(rp.x - tail[0], rp.y - tail[1]) <= Math.hypot(rp.x - head[0], rp.y - head[1]);
        const from = atTail ? tail : head, to = atTail ? (p[Math.max(0, p.length - 4)] || head) : (p[Math.min(p.length - 1, 3)] || tail);
        const ang = Math.atan2(to[1] - from[1], to[0] - from[0]), x = X(from[0]), y = Y(from[1]);
        if (has(skin.reverse)) {
          if (!ok(skin.reverse)) continue;
          const pulse = 1 + .3 * Math.pow(1 - ((((t - ob.t) % 300) + 300) % 300) / 300, 2), w = imgW(skin.reverse) * k64 * pulse, h = imgH(skin.reverse) * k64 * pulse;
          ctx.save(); ctx.translate(x, y); ctx.rotate(ang); ctx.drawImage(skin.reverse, -w / 2, -h / 2, w, h); ctx.restore(); continue;
        }
        ctx.save(); ctx.translate(x, y); ctx.rotate(ang); ctx.beginPath();
        ctx.moveTo(r * .5, 0); ctx.lineTo(-r * .2, -r * .45); ctx.moveTo(r * .5, 0); ctx.lineTo(-r * .2, r * .45); ctx.moveTo(r * .5, 0); ctx.lineTo(-r * .45, 0);
        ctx.lineWidth = r * .16; ctx.lineCap = "round"; ctx.strokeStyle = "#fff"; ctx.stroke(); ctx.restore();
      }
      ctx.restore();
      // the head until it's hit or missed
      const hd = headAlpha(ob, n), hx = X(ob.x), hy = Y(ob.y);
      if (!hd.done && t <= ob.t + W50) { circle(ob, hx, hy, hd.a); approach(ob, hx, hy, hd.a); }
      else if (hd.done) hitBurst(ob, hx, hy, hd.since);
      // the ball, and the follow circle while a key is held
      if (t >= ob.t && t <= ob.end) {
        const e = (t - ob.t) / dur, sl = Math.min(slides - 1, Math.floor(e)), f = e - sl, back = sl % 2 === 1, fp = back ? 1 - f : f, q = along(ob, fp), x = X(q[0]), y = Y(q[1]);
        // following the ball: a key down with the cursor inside the follow circle
        const tracking = anyDown && Math.hypot(cur.x - q[0], cur.y - q[1]) <= map.radius * 2.4;
        ctx.save();
        if (skin.ball && skin.ball.length) {
          // the ball faces the way it's going; SliderBallFlip mirrors it on the way back
          const ahead = along(ob, clamp(fp + (back ? -.01 : .01), 0, 1)), ang = Math.hypot(ahead[0] - q[0], ahead[1] - q[1]) > 1e-6 ? Math.atan2(ahead[1] - q[1], ahead[0] - q[0]) : 0;
          const img = frameOf(skin.ball, Math.floor((t - ob.t) / (1000 / 60)) % skin.ball.length), tint = skin.ballTint ? c : skin.sliderBall;
          ctx.translate(x, y);
          if (skin.ballFlip && back) { ctx.rotate(ang + Math.PI); ctx.scale(-1, 1); } else ctx.rotate(ang);
          const bw2 = w0 => imgW(w0) * k64, bh2 = w0 => imgH(w0) * k64;
          if (ok(skin.ballNd)) ctx.drawImage(tinted(skin.ballNd, [5, 5, 5]), -bw2(skin.ballNd) / 2, -bh2(skin.ballNd) / 2, bw2(skin.ballNd), bh2(skin.ballNd));
          if (ok(img)) ctx.drawImage(tint ? tinted(img, tint) : img, -bw2(img) / 2, -bh2(img) / 2, bw2(img), bh2(img));
          if (ok(skin.ballSpec)) { ctx.globalCompositeOperation = "lighter"; ctx.drawImage(skin.ballSpec, -bw2(skin.ballSpec) / 2, -bh2(skin.ballSpec) / 2, bw2(skin.ballSpec), bh2(skin.ballSpec)); }
        } else { ctx.beginPath(); ctx.arc(x, y, r * .86, 0, Math.PI * 2); ctx.fillStyle = rgb(c, 1.2, .95); ctx.fill(); ctx.lineWidth = r * .12; ctx.strokeStyle = "#fff"; ctx.stroke(); }
        ctx.restore();
        if (tracking) {
          ctx.save();
          if (skin.follow && skin.follow.length) {
            const fps = skin.frameRate || skin.follow.length, img = frameOf(skin.follow, Math.floor((t - ob.t) / 1000 * fps) % skin.follow.length);
            if (ok(img)) { const w = imgW(img) * k64, h = imgH(img) * k64; ctx.drawImage(img, x - w / 2, y - h / 2, w, h); }
          } else { ctx.beginPath(); ctx.arc(x, y, r * 2.1, 0, Math.PI * 2); ctx.lineWidth = Math.max(2, r * .1); ctx.strokeStyle = "rgba(255,255,255,.6)"; ctx.stroke(); }
          ctx.restore();
        }
      }
    }
    function spinner(ob) {
      if (t < ob.t - 400 || t > ob.end + 250) return;
      let a = clamp((t - (ob.t - 400)) / 400, 0, 1); if (t > ob.end) a *= 1 - (t - ob.end) / 250;
      const cx = X(256), cy = Y(192), R = 180 * s, prog = clamp((t - ob.t) / Math.max(1, ob.end - ob.t), 0, 1);
      ctx.save(); ctx.globalAlpha = a;
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fillStyle = "rgba(10,14,24,.55)"; ctx.fill(); ctx.lineWidth = 4 * u; ctx.strokeStyle = "rgba(255,255,255,.55)"; ctx.stroke();
      if (prog < 1) { ctx.beginPath(); ctx.arc(cx, cy, Math.max(2, R * (1 - prog)), 0, Math.PI * 2); ctx.lineWidth = 5 * u; ctx.strokeStyle = "rgba(143,212,255,.9)"; ctx.stroke(); }
      const ang = Math.atan2(cur.y - 192, cur.x - 256);
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(ang) * R * .9, cy + Math.sin(ang) * R * .9); ctx.lineWidth = 6 * u; ctx.strokeStyle = "rgba(255,255,255,.8)"; ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, 10 * u, 0, Math.PI * 2); ctx.fillStyle = "#fff"; ctx.fill();
      if (t < ob.t + 600) { ctx.font = `800 ${Math.round(40 * u)}px Outfit, Segoe UI, sans-serif`; ctx.textAlign = "center"; ctx.fillStyle = "#fff"; ctx.fillText("SPIN!", cx, cy + R + 46 * u); }
      ctx.restore();
    }

    // objects, later ones underneath
    const hiIdx = upper(objs, t + preempt, ob => ob.t), loIdx = lower(objs, t - S.maxLen - 400 - W50, ob => ob.t);
    for (let n = hiIdx - 1; n >= loIdx; n--) {
      const ob = objs[n];
      if (ob.kind === "spinner") { spinner(ob); continue; }
      if (ob.kind === "slider") { if (t <= ob.end + 240) slider(ob, n); continue; }
      const x = X(ob.x), y = Y(ob.y), hd = headAlpha(ob, n);
      if (hd.done) { hitBurst(ob, x, y, hd.since); continue; }
      if (hd.a <= 0 || t > ob.t + W50) continue;
      circle(ob, x, y, hd.a); approach(ob, x, y, hd.a);
    }

    // judgements: the skin's hit300 / hit100 / hit50 / hit0 (animated when it has frames; an empty
    // picture shows nothing), timed like stable; without pictures, drawn here (300s stay hidden)
    const evLo = lower(S.events, t - 1100, e => e.t), evHi = upper(S.events, t, e => e.t), hitImgs = skin.hits || {};
    ctx.save(); ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (let i = evLo; i < evHi; i++) {
      const e = S.events[i], age = t - e.t;
      const x = e.kind === "spinner" ? X(256) : X(e.x), y0 = e.kind === "spinner" ? Y(192) : Y(e.y);
      const arr = (e.special && hitImgs[e.special] && hitImgs[e.special].length ? hitImgs[e.special] : null) || hitImgs[e.j];
      if (arr && arr.length) {
        const fps = skin.frameRate || arr.length, img = frameOf(arr, Math.floor(age / 1000 * fps)), animated = arr.length > 1;
        if (!ok(img)) continue;
        let a = age < 120 ? age / 120 : age < 500 ? 1 : 1 - (age - 500) / 600, sc = 1, dy = 0, rot = 0;
        if (e.j === 3) { sc = age < 100 ? 1.6 - .6 * Math.pow(age / 100, 2) : 1; dy = (-5 + 80 * Math.pow(clamp(age / 1100, 0, 1), 2)) * s; rot = (((e.n * 2654435761) >>> 0) % 1000 / 1000 - .5) * .3; }
        else if (!animated) sc = age < 96 ? .6 + .5 * age / 96 : age < 120 ? 1.1 - .2 * (age - 96) / 24 : .9 + .1 * clamp((age - 120) / 980, 0, 1);
        const w = imgW(img) * k64 * sc, h = imgH(img) * k64 * sc;
        ctx.globalAlpha = clamp(a, 0, 1);
        ctx.save(); ctx.translate(x, y0 + dy); if (rot) ctx.rotate(rot); ctx.drawImage(img, -w / 2, -h / 2, w, h); ctx.restore();
        continue;
      }
      if (e.j === 0 || age >= 700) continue;
      const a = age < 500 ? 1 : 1 - (age - 500) / 200, pop = age < 80 ? .7 + .3 * age / 80 : 1;
      const y = y0 - (e.j === 3 ? -age / 700 * r * .5 : 0);
      ctx.globalAlpha = clamp(a, 0, 1);
      if (e.j === 3) {
        const k = r * .42 * pop; ctx.beginPath(); ctx.moveTo(x - k, y - k); ctx.lineTo(x + k, y + k); ctx.moveTo(x + k, y - k); ctx.lineTo(x - k, y + k);
        ctx.lineWidth = r * .2; ctx.lineCap = "round"; ctx.strokeStyle = JCOL[3]; ctx.shadowColor = "rgba(0,0,0,.7)"; ctx.shadowBlur = 6; ctx.stroke(); ctx.shadowBlur = 0;
      } else {
        ctx.font = `800 ${Math.round(r * .7 * pop)}px Outfit, Segoe UI, sans-serif`; ctx.fillStyle = JCOL[e.j]; ctx.shadowColor = "rgba(0,0,0,.75)"; ctx.shadowBlur = 6;
        ctx.fillText(e.j === 1 ? "100" : "50", x, y); ctx.shadowBlur = 0;
      }
    }
    ctx.restore();

    // miss indicator: where the cursor was when a circle was missed, with a line from the circle's centre
    if (o.showMisses !== false) {
      const mLo = lower(S.misses, t - 1100, m => m.t), mHi = upper(S.misses, t, m => m.t);
      ctx.save(); ctx.lineCap = "round";
      for (let i = mLo; i < mHi; i++) {
        const m = S.misses[i], age = t - m.t, a = clamp(age < 80 ? age / 80 : age < 500 ? 1 : 1 - (age - 500) / 600, 0, 1);
        const cx = X(m.ox), cy = Y(m.oy), mx = X(m.x), my = Y(m.y), k = Math.max(4, r * .26);
        ctx.globalAlpha = a;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.lineWidth = Math.max(1, 1.5 * u); ctx.strokeStyle = "rgba(255,59,59,.55)"; ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(mx, my); ctx.lineWidth = Math.max(1, 1.5 * u); ctx.strokeStyle = "rgba(255,80,80,.85)"; ctx.stroke();
        ctx.beginPath(); ctx.arc(cx, cy, Math.max(1.5, 2.5 * u), 0, Math.PI * 2); ctx.fillStyle = "rgba(255,80,80,.9)"; ctx.fill();
        ctx.beginPath(); ctx.moveTo(mx - k, my - k); ctx.lineTo(mx + k, my + k); ctx.moveTo(mx + k, my - k); ctx.lineTo(mx - k, my + k);
        ctx.lineWidth = Math.max(2, r * .1); ctx.strokeStyle = "rgba(0,0,0,.6)"; ctx.stroke(); ctx.lineWidth = Math.max(1.5, r * .065); ctx.strokeStyle = JCOL[3]; ctx.stroke();
      }
      ctx.restore();
    }

    // cursor with a short trail
    {
      const from = lower(S.frames, t - 110, f => f.t), to = upper(S.frames, t, f => f.t), pts = [];
      for (let i = from; i < to; i++) pts.push(S.frames[i]); pts.push(cur);
      ctx.save(); ctx.lineCap = "round";
      for (let i = 1; i < pts.length; i++) { const k = i / pts.length; ctx.beginPath(); ctx.moveTo(X(pts[i - 1].x), Y(pts[i - 1].y)); ctx.lineTo(X(pts[i].x), Y(pts[i].y)); ctx.lineWidth = Math.max(2, 14 * u * k); ctx.strokeStyle = `rgba(255,210,120,${.5 * k})`; ctx.stroke(); }
      const x = X(cur.x), y = Y(cur.y);
      if (ok(skin.cursor)) { const k = H / 768 * (anyDown ? 1.15 : 1), w = imgW(skin.cursor) * k, h = imgH(skin.cursor) * k; ctx.drawImage(skin.cursor, x - w / 2, y - h / 2, w, h); }
      else {
        const cr = 17 * u * (anyDown ? 1.15 : 1), g = ctx.createRadialGradient(x, y, 0, x, y, cr);
        g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(.55, "rgba(255,226,150,.95)"); g.addColorStop(1, "rgba(255,160,60,.15)");
        ctx.beginPath(); ctx.arc(x, y, cr, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill(); ctx.lineWidth = 2.5 * u; ctx.strokeStyle = "rgba(255,170,70,.95)"; ctx.stroke();
      }
      ctx.restore();
    }

    // judged so far: combo and accuracy
    const evDone = upper(S.events, t, e => e.t), last = evDone ? S.events[evDone - 1] : null;
    const counts = last ? last.counts : [0, 0, 0, 0], judgedN = counts[0] + counts[1] + counts[2] + counts[3];
    const acc = judgedN ? (300 * counts[0] + 100 * counts[1] + 50 * counts[2]) / (300 * judgedN) * 100 : 100;
    const combo = last ? last.combo : 0;
    const font = (w, px) => `${w} ${Math.round(px)}px Outfit, Segoe UI, sans-serif`;
    // key counter on the right: lights up while held, counts presses
    if (o.showKeys !== false) {
      const bs = Math.round((portrait ? 64 : 58) * u), gap = Math.round(8 * u), list = [0, 1, 2, 3].filter(k => S.usedKeys[k] || S.presses[k].length);
      const bx = W - bs - Math.round(18 * u), by0 = portrait ? Math.round(oy + 384 * s + r + 20 * u) : Math.round(H / 2 - (list.length * (bs + gap) - gap) / 2);
      ctx.save(); ctx.textAlign = "center"; ctx.textBaseline = "middle";
      list.forEach((k, i) => {
        const x = portrait ? W / 2 - (list.length * (bs + gap) - gap) / 2 + i * (bs + gap) : bx, y = portrait ? by0 : by0 + i * (bs + gap), n = upper(S.presses[k], t, q => q), on = keysNow[k];
        ctx.beginPath(); ctx.roundRect(x, y, bs, bs, 8 * u); ctx.fillStyle = on ? (k < 2 ? "rgba(255,206,110,.95)" : "rgba(196,146,255,.95)") : "rgba(255,255,255,.1)"; ctx.fill();
        ctx.lineWidth = 1.5 * u; ctx.strokeStyle = "rgba(255,255,255,.25)"; ctx.stroke();
        ctx.fillStyle = on ? "#15151d" : "#e8ecf6";
        ctx.font = font(700, bs * .22); ctx.fillText(KEYS[k], x + bs / 2, y + bs * .28);
        ctx.font = font(800, bs * (n > 999 ? .26 : .32)); ctx.fillText(String(n), x + bs / 2, y + bs * .64);
      });
      ctx.restore();
    }
    if (o.showHud !== false) {
      // top right: accuracy, and a progress pie
      ctx.save(); ctx.textAlign = "right"; ctx.textBaseline = "alphabetic";
      const ax = W - Math.round(28 * u), ay = Math.round((portrait ? 150 : 64) * u);
      ctx.font = font(800, 44 * u); ctx.fillStyle = "#fff"; ctx.shadowColor = "rgba(0,0,0,.6)"; ctx.shadowBlur = 6; ctx.fillText(`${acc.toFixed(2)}%`, ax, ay); ctx.shadowBlur = 0;
      ctx.font = font(600, 17 * u); ctx.fillStyle = "#c5cad7";
      ctx.fillText(`${counts[0]} · ${counts[1]} · ${counts[2]} · ${counts[3]}✕`, ax, ay + 28 * u);
      const pr = clamp((t - S.first) / Math.max(1, S.last - S.first), 0, 1), pc = [ax - 250 * u, ay - 15 * u], prr = 15 * u;
      ctx.beginPath(); ctx.arc(pc[0], pc[1], prr, 0, Math.PI * 2); ctx.fillStyle = "rgba(255,255,255,.12)"; ctx.fill();
      if (pr > 0) { ctx.beginPath(); ctx.moveTo(pc[0], pc[1]); ctx.arc(pc[0], pc[1], prr, -Math.PI / 2, -Math.PI / 2 + pr * Math.PI * 2); ctx.closePath(); ctx.fillStyle = t < S.first ? "rgba(160,255,140,.8)" : "rgba(255,255,255,.75)"; ctx.fill(); }
      ctx.beginPath(); ctx.arc(pc[0], pc[1], prr, 0, Math.PI * 2); ctx.lineWidth = 2 * u; ctx.strokeStyle = "rgba(255,255,255,.8)"; ctx.stroke();
      ctx.restore();
      // top left: the map and the player
      if (o.info) {
        ctx.save(); const bx = Math.round(24 * u), by = Math.round(20 * u), bw = Math.round((portrait ? W / u - 48 : 640) * u), bh = Math.round(86 * u);
        ctx.beginPath(); ctx.roundRect(bx, by, portrait ? W - 2 * bx : bw, bh, 12 * u); ctx.fillStyle = "rgba(5,7,12,.62)"; ctx.fill();
        ctx.textAlign = "left"; ctx.fillStyle = "#fff"; ctx.font = font(700, 24 * u); ctx.fillText(o.info.line1, bx + 20 * u, by + 36 * u, (portrait ? W - 2 * bx : bw) - 40 * u);
        ctx.fillStyle = "#c5cad7"; ctx.font = font(500, 17 * u); ctx.fillText(o.info.line2, bx + 20 * u, by + 66 * u, (portrait ? W - 2 * bx : bw) - 40 * u);
        ctx.restore();
      }
    }
    // the heatmap panel (bottom left) pushes the combo above it
    const panel = o.showHeat ? Math.round(H * (portrait ? .16 : .22)) : 0, pm = Math.round(20 * u), py = H - panel - pm - 10 * u;
    if (o.showCombo !== false && combo > 0) {
      const age = last ? t - last.t : 999, pop = age < 90 ? 1.15 - .15 * age / 90 : 1;
      ctx.save(); ctx.textAlign = "left"; ctx.textBaseline = "alphabetic"; ctx.font = font(800, 58 * u * pop); ctx.fillStyle = "#fff"; ctx.shadowColor = "rgba(0,0,0,.6)"; ctx.shadowBlur = 8;
      ctx.fillText(`${combo}x`, pm, panel ? py - 14 * u : H - 26 * u); ctx.restore();
    }
    if (panel) heatPanel(ctx, pm, py, panel, t, S, u, font);
  }

  // the click heatmap: every hit up to now at (dx, dy)/radius, +x = the way the cursor was moving
  function heatPanel(ctx, x0, y0, P, t, S, u, font) {
    const n = upper(S.hits, t, h => h.t), cx = x0 + P / 2, cy = y0 + P / 2 + P * .03, R = P * .36;
    ctx.save();
    ctx.beginPath(); ctx.roundRect(x0, y0, P, P, 12 * u); ctx.fillStyle = "rgba(5,7,12,.8)"; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = "rgba(255,255,255,.12)"; ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fillStyle = "rgba(255,255,255,.04)"; ctx.fill(); ctx.lineWidth = Math.max(1.5, 2 * u); ctx.strokeStyle = "rgba(255,255,255,.55)"; ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, R * .5, 0, Math.PI * 2); ctx.lineWidth = 1; ctx.strokeStyle = "rgba(255,255,255,.12)"; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.strokeStyle = "rgba(255,255,255,.1)"; ctx.stroke();
    // the direction of movement
    const ay = y0 + P - P * .07, ax0 = cx - R * .55, ax1 = cx + R * .55;
    ctx.beginPath(); ctx.moveTo(ax0, ay); ctx.lineTo(ax1, ay); ctx.moveTo(ax1, ay); ctx.lineTo(ax1 - 7 * u, ay - 5 * u); ctx.moveTo(ax1, ay); ctx.lineTo(ax1 - 7 * u, ay + 5 * u);
    ctx.lineWidth = 2 * u; ctx.strokeStyle = "rgba(143,212,255,.8)"; ctx.stroke();
    ctx.font = font(600, Math.max(9, P * .05)); ctx.fillStyle = "rgba(197,202,215,.9)"; ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.fillText("Click heatmap", x0 + 10 * u, y0 + P * .07);
    ctx.textAlign = "right"; ctx.fillText(`${n} hits${S.missHeat.length ? ` · ${upper(S.missHeat, t, h => h.t)} ✕` : ""}`, x0 + P - 10 * u, y0 + P * .07);
    ctx.textAlign = "left"; ctx.fillText("move", ax1 + 6 * u, ay);
    // the dots (the newest are brighter)
    const dot = Math.max(1.6, P * .011); let mx = 0, my = 0;
    ctx.beginPath(); ctx.rect(x0, y0, P, P); ctx.clip();
    for (let i = 0; i < n; i++) {
      const h = S.hits[i], px = cx + h.hx * R, py = cy + h.hy * R; mx += h.hx; my += h.hy;
      ctx.globalAlpha = i >= n - 12 ? .95 : .55; ctx.fillStyle = JCOL[h.j] || JCOL[0];
      ctx.beginPath(); ctx.arc(px, py, dot, 0, Math.PI * 2); ctx.fill();
    }
    // misses, in red, where the cursor was
    const nm = upper(S.missHeat, t, h => h.t);
    ctx.lineWidth = Math.max(1.2, P * .006); ctx.strokeStyle = JCOL[3];
    for (let i = 0; i < nm; i++) {
      const h = S.missHeat[i], px = cx + h.hx * R, py = cy + h.hy * R, k = dot * 1.3;
      ctx.globalAlpha = i >= nm - 5 ? .95 : .7; ctx.beginPath(); ctx.moveTo(px - k, py - k); ctx.lineTo(px + k, py + k); ctx.moveTo(px + k, py - k); ctx.lineTo(px - k, py + k); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (n) {
      const lastHit = S.hits[n - 1], age = t - lastHit.t;
      if (age < 500) { ctx.beginPath(); ctx.arc(cx + lastHit.hx * R, cy + lastHit.hy * R, dot * (2.2 + 3 * age / 500), 0, Math.PI * 2); ctx.lineWidth = 1.5 * u; ctx.strokeStyle = `rgba(255,255,255,${1 - age / 500})`; ctx.stroke(); }
      mx /= n; my /= n; const k = 6 * u, qx = cx + mx * R, qy = cy + my * R;
      ctx.beginPath(); ctx.moveTo(qx - k, qy); ctx.lineTo(qx + k, qy); ctx.moveTo(qx, qy - k); ctx.lineTo(qx, qy + k); ctx.lineWidth = 2.5 * u; ctx.strokeStyle = "#ffe35c"; ctx.stroke();
    }
    ctx.restore();
    // per-key accuracy so far, beside the panel
    const per = [0, 1, 2, 3].map(() => [0, 0, 0]); let es = 0, es2 = 0;
    for (let i = 0; i < n; i++) { const h = S.hits[i], k = KEYS.indexOf(h.key); if (k >= 0 && h.j >= 0 && h.j <= 2) per[k][h.j]++; es += h.err; es2 += h.err * h.err; }
    const rows = [0, 1, 2, 3].filter(k => S.usedKeys[k] || per[k].some(Boolean));
    const lx = x0 + P + 10 * u, lh = Math.max(14, P * .1), lw = Math.max(120 * u, P * .72), ly = y0 + P - lh * (rows.length + 1) - 10 * u;
    ctx.save(); ctx.beginPath(); ctx.roundRect(lx, ly, lw, lh * (rows.length + 1) + 10 * u, 10 * u); ctx.fillStyle = "rgba(5,7,12,.72)"; ctx.fill();
    ctx.textBaseline = "middle"; ctx.font = font(700, lh * .62);
    rows.forEach((k, i) => {
      const c = per[k], m = c[0] + c[1] + c[2], a = m ? (300 * c[0] + 100 * c[1] + 50 * c[2]) / (3 * m) : null, y = ly + 5 * u + lh * (i + .5);
      ctx.textAlign = "left"; ctx.fillStyle = k < 2 ? "#ffce6e" : "#c492ff"; ctx.fillText(KEYS[k], lx + 10 * u, y);
      ctx.textAlign = "right"; ctx.fillStyle = "#e8ecf6"; ctx.fillText(a === null ? "—" : `${a.toFixed(2)}%  ·  ${m}`, lx + lw - 10 * u, y);
    });
    const mean = n ? es / n : 0, ur = n > 1 ? 10 * Math.sqrt(Math.max(0, es2 / n - mean * mean)) : 0;
    ctx.textAlign = "left"; ctx.fillStyle = "#c5cad7"; ctx.font = font(600, lh * .55);
    ctx.fillText(n ? `UR ${ur.toFixed(0)}  ·  ${mean >= 0 ? "+" : ""}${mean.toFixed(1)} ms` : "UR —", lx + 10 * u, ly + 5 * u + lh * (rows.length + .5));
    ctx.restore();
  }

  window.MFReplayStd = { build, draw, comboColours, mapColours };
})();
