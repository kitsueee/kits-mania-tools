// Draws the copy-to-clipboard banner from the score the app sends it. The app takes a picture of
// this page once renderBanner() says everything (fonts, background, badge) has loaded.
(() => {
  "use strict";
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const fmt = (a) => (a == null ? "–" : a >= 99.995 ? "100.00" : a.toFixed(2));

  function judges(counts, names, cls) {
    return counts.map((c, i) => `<span class="j${i}${c ? "" : " zero"}"><em>${names[i]}</em>${c}</span>`).join("");
  }

  function waitImages(root) {
    const imgs = [...root.querySelectorAll("img")];
    const bgs = [...root.querySelectorAll("[data-bg]")].map((el) => el.getAttribute("data-bg"));
    const one = (src) =>
      new Promise((ok) => {
        const i = new Image();
        i.onload = i.onerror = () => ok();
        i.src = src;
      });
    return Promise.all([...imgs.map((i) => (i.complete ? null : one(i.src))), ...bgs.map(one)]);
  }

  const ordinal = (n) => { const v = n % 100; return n + (v >= 11 && v <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"); };
  // osu!standard: the map, the score (grade, accuracy, pp, 300/100/50/miss), combo, UR and key presses
  function stdBanner(d) {
    const chips = [d.version && `<span class="chip">${esc(d.version)}</span>`, d.style && `<span class="chip" style="color:${esc(d.style.color)}">${esc(d.style.name)}</span>`, d.mods && `<span class="chip mods">+${esc(d.mods)}</span>`, d.loved && `<span class="chip loved">♥ Loved</span>`, d.newPB != null && `<span class="chip pb">NEW PB +${d.newPB.toFixed(2)}%</span>`].filter(Boolean).join("");
    const s = d.stats || {};
    const f1 = (v) => (v == null ? "–" : +(+v).toFixed(1));
    const meta = [d.pp && d.pp.stars != null ? `<b>${d.pp.stars.toFixed(2)}★</b>` : "", `CS <b>${f1(s.cs)}</b>`, `AR <b>${f1(s.ar)}</b>`, `OD <b>${f1(s.od)}</b>`, `HP <b>${f1(s.hp)}</b>`].filter(Boolean).join(" · ");
    const o = d.overall;
    const cls = ["j1", "j2", "j4", "j5"];
    const score = o
      ? `<div class="score"><div class="label">OSU!STANDARD</div><div class="accrow">${d.grade ? `<span class="grade">${esc(d.grade)}</span>` : ""}<span class="acc">${fmt(o.acc)}%</span></div>
         ${d.pp && (d.pp.now != null || d.pp.fc != null) ? `<div class="ppline">${d.pp.now != null ? `<b>${Math.round(d.pp.now).toLocaleString()}pp</b>` : ""}${d.pp.fc != null ? `<span>FC ${Math.round(d.pp.fc).toLocaleString()}</span>` : ""}</div>` : ""}
         <div class="judges">${o.counts.map((c, i) => `<span class="${cls[i]}${c ? "" : " zero"}"><em>${d.names[i]}</em>${c}</span>`).join("")}</div>
         <div class="hands">${d.combo ? `<span>Combo <b>${d.combo.max.toLocaleString()}x</b>${d.combo.of ? ` / ${d.combo.of.toLocaleString()}x` : ""}</span>` : ""}${d.ur != null ? `<span>UR <b>${d.ur.toFixed(1)}</b></span>` : ""}</div>${d.pauses && d.pauses.count ? `<div class="pauses">Paused <b>${d.pauses.count}</b>× · <b>${esc(d.pauses.text.split(" · ")[1])}</b></div>` : ""}</div>`
      : "";
    const hits = [d.mean != null ? `<span class="pp"><em>MEAN</em><b>${d.mean > 0 ? "+" : ""}${d.mean.toFixed(1)}ms</b> ${d.mean < -0.5 ? "early" : d.mean > 0.5 ? "late" : ""}</span>` : "", ...(d.keys || []).map((k) => `<span class="pp"><em>${esc(k.label)}</em><b>${k.acc != null ? `${k.acc.toFixed(2)}%` : k.n}</b>${k.acc != null ? ` <small>${k.n}</small>` : ""}</span>`)].filter(Boolean).join("");
    const heat = typeof d.heat === "string" && d.heat.startsWith("<svg") ? `<span class="pp heatpp">${d.heat}</span>` : "";
    return `${d.bg ? `<div class="bg" data-bg="${esc(d.bg)}" style="background-image:url('${esc(d.bg)}')"></div>` : ""}<div class="tint"></div>
      <div class="inner">
        <div class="top"><div class="map"><div class="title${d.loved ? " is-loved" : ""}">${esc(d.title)}</div><div class="artist">${esc(d.artist)}${d.mapper ? ` · mapped by ${esc(d.mapper)}` : ""}</div><div class="chips">${chips}</div><div class="danline"><span class="meta">${meta}</span></div></div>${score}</div>
        ${hits ? `<div class="patrow"><span class="lt">HITS</span>${hits}${heat}</div>` : ""}
        ${d.multi ? `<div class="multirow"><div class="mplace"><span class="lt">MULTI</span><b>${ordinal(d.multi.place)}</b> of ${d.multi.of}</div><div class="mothers">${d.multi.others.slice(0, 12).map((p) => `<span class="mo${p.failed ? " failed" : ""}"><em>#${p.place}</em> ${esc(p.name)} <b>${p.score.toLocaleString("en-US")}</b>${p.accuracy != null ? ` · ${p.accuracy.toFixed(2)}%` : ""}</span>`).join("")}</div></div>` : ""}
        <div class="foot"><span>${esc(d.player || "")}</span><span>${esc(d.date)} · KITS RHYTHM GAME TOOLS</span></div>
      </div>`;
  }
  window.renderBanner = async (d) => {
    const root = document.getElementById("banner");
    if (d && d.mode === "osu") {
      root.innerHTML = stdBanner(d);
      await document.fonts.ready;
      await waitImages(root);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const b = root.getBoundingClientRect();
      return { width: Math.ceil(b.width), height: Math.ceil(b.height) };
    }
    const names = d.names;
    const chips = [d.version && `<span class="chip">${esc(d.version)}</span>`, d.keys && `<span class="chip">${d.keys}K</span>`, !d.skill && d.style && `<span class="chip" style="color:${esc(d.style.color)}">${esc(d.style.name)}</span>`, d.mods && `<span class="chip mods">+${esc(d.mods)}</span>`, !d.dan && d.sv && `<span class="chip" style="color:#7cc4ff">${esc(d.sv)}</span>`, d.loved && `<span class="chip loved">♥ Loved</span>`, d.cleared && `<span class="chip cleared">✓ CLEARED</span>`, d.newPB != null && `<span class="chip pb">NEW PB +${d.newPB.toFixed(2)}%</span>`]
      .filter(Boolean)
      .join("");
    let dan = "";
    if (d.dan) {
      const meta = [d.skill ? `<span style="color:${d.skill.color}">${esc(d.skill.name)}</span>` : "", d.msd != null ? `${esc(d.msdName)} <b>${d.msd.toFixed(2)}</b>` : "", d.rate && d.rate !== 1 ? `${d.rate}x` : "", d.sv ? `<span style="color:#7cc4ff">${esc(d.sv)}</span>` : ""]
        .filter(Boolean)
        .join(" · ");
      dan = `<div class="danline">${d.dan.img ? `<img src="${d.dan.img}" alt="">` : ""}<span class="dan${d.dan.ln ? " ln" : ""}">${esc(d.dan.name)}</span>${
        d.dan.other ? `<span class="dan${d.dan.other.ln ? " ln" : ""}" style="font-size:16px">${esc(d.dan.other.name)}</span>` : ""
      }<span class="meta">${meta}</span></div>`;
    }
    const o = d.overall;
    const score = o
      ? `<div class="score"><div class="label">OVERALL${o.lazer ? " · LAZER" : ""}</div><div class="accrow">${d.grade ? `<span class="grade">${esc(d.grade)}</span>` : ""}<span class="acc">${fmt(o.acc)}%</span></div>
         ${d.pp ? `<div class="ppline">${d.pp.now != null ? `<b>${Math.round(d.pp.now).toLocaleString()}pp</b>` : ""}${[d.pp.fc != null ? `FC ${Math.round(d.pp.fc).toLocaleString()}` : "", d.pp.ss != null ? `SS ${Math.round(d.pp.ss).toLocaleString()}` : "", d.pp.stars != null ? `${d.pp.stars.toFixed(2)}★` : ""].filter(Boolean).map((x) => `<span>${x}</span>`).join("")}</div>` : ""}
         <div class="judges">${judges(o.counts, names)}${o.ratio != null ? `<span style="color:var(--dim)">${o.ratio.toFixed(1)}:1</span>` : ""}</div>
         <div class="hands">${d.hands.map((h) => `<span>${h.label} <b>${fmt(h.acc)}%</b></span>`).join("")}</div>${d.pauses ? `<div class="pauses">${d.pauses.count ? `Paused <b>${d.pauses.count}</b>× · <b>${esc(d.pauses.text.split(" · ")[1])}</b>` : "No pauses"}</div>` : ""}</div>`
      : `<div class="score"><div class="hands">${d.hands.map((h) => `<span>${h.label} <b>${fmt(h.acc)}%</b></span>`).join("")}</div></div>`;
    const fingers = d.fingers
      .map((f) => {
        const x = [];
        if (f.early != null) x.push(`<span class="e">early ${f.early}%</span> · <span class="l">late ${f.late}%</span>`);
        if (f.rel) x.push(`<span class="r">LN rel</span> <b>${f.rel.abs.toFixed(1)}ms</b> · ${esc(f.rel.side)}`);
        const fill = f.acc == null ? 0 : Math.max(0, Math.min(1, (f.acc - d.fillFrom) / (100 - d.fillFrom)));
        return `<div class="finger h${f.hand}"><div class="fh"><span class="fn">${esc(f.label)}</span><span class="fa">${f.acc == null ? "–" : f.acc.toFixed(1)}</span></div>
          <div class="bar"><i style="width:${(fill * 100).toFixed(1)}%"></i></div>
          <div class="fj">${judges(f.counts, names)}</div>
          <div class="fx">${f.ratio ? `${esc(f.ratio)}<br>` : ""}${x.join("<br>")}</div></div>`;
      })
      .join("");
    const rel = d.lnRelease;
    const relPart = (label, r) => (r ? `<span class="rp"><em>${label}</em><b>${r.abs.toFixed(1)}ms</b> off · <span class="${r.mean < 0 ? "e" : "l"}">${esc(r.side)}</span></span>` : "");
    const lnRow = rel || (d.lns && d.lns.count)
      ? `<div class="lnrow"><span class="lt">LONG NOTES</span>${d.lns && d.lns.count ? `<span class="rp"><b>${d.lns.count}</b> LNs · <b>${d.lns.ratio.toFixed(1)}%</b></span>` : ""}${
          rel ? `<span class="lt2">RELEASE</span>${relPart("All", rel.all)}${relPart("Left", rel.L)}${relPart("Right", rel.R)}` : `<span class="rp dimmed">osu! didn't report release timing</span>`
        }</div>`
      : "";
    const al = d.accLine;
    const dkey = d.density && al
      ? `<div class="dkey"><em>ACCURACY THROUGH THE MAP</em><span class="scale">line: <span>${al.lo}%</span> at the bottom, <span>100%</span> at the top</span>${d.weakest ? `<span class="weak">weakest ${esc(d.weakest.at)} · <b>${d.weakest.acc.toFixed(2)}%</b></span>` : ""}</div>`
      : d.density && d.sections && d.sectionScale ? `<div class="dkey"><em>ACCURACY THROUGH THE MAP</em><span class="scale"><span>90%</span><i style="background:${d.sectionScale}"></i><span>100%</span></span>${d.weakest ? `<span class="weak">weakest ${esc(d.weakest.at)} · <b>${d.weakest.acc.toFixed(2)}%</b></span>` : ""}</div>` : "";
    const yOf = (a) => (6 + ((100 - Math.max(al.lo, Math.min(100, a))) / (100 - al.lo)) * 88).toFixed(1);
    const accSvg = al
      ? `<svg class="accline" viewBox="0 0 1000 100" preserveAspectRatio="none"><line class="mid" x1="0" x2="1000" y1="${yOf((100 + al.lo) / 2)}" y2="${yOf((100 + al.lo) / 2)}"></line><polyline points="${al.pts.map(([x, a]) => `${(x * 1000).toFixed(1)},${yOf(a)}`).join(" ")}"></polyline></svg>`
      : "";
    const density = d.density ? `${dkey}<div class="density${al ? " lined" : ""}">${accSvg}${d.weakest ? `<b class="dmark" style="left:${(d.weakest.x * 100).toFixed(2)}%"></b>` : ""}${d.density.map((v, i) => `<i style="height:${Math.max(6, v * 100).toFixed(0)}%${d.sections && d.sections[i] ? `;background:${d.sections[i]};opacity:1` : ""}"></i>`).join("")}</div>` : "";
    const patterns = d.patterns && d.patterns.length ? `<div class="patrow"><span class="lt">PATTERNS</span>${d.patterns.map((p) => `<span class="pp"><em>${esc(p.label)}</em><b>${p.acc.toFixed(2)}%</b></span>`).join("")}</div>` : "";
    root.innerHTML = `${d.bg ? `<div class="bg" data-bg="${esc(d.bg)}" style="background-image:url('${esc(d.bg)}')"></div>` : ""}<div class="tint"></div>
      <div class="inner${d.fingers.length >= 6 ? " many" : ""}">
        <div class="top"><div class="map"><div class="title${d.loved ? " is-loved" : ""}">${esc(d.title)}</div><div class="artist">${esc(d.artist)}${d.mapper ? ` · mapped by ${esc(d.mapper)}` : ""}</div><div class="chips">${chips}</div>${dan}</div>${score}</div>
        <div class="fingers">${fingers}</div>
        ${lnRow}
        ${patterns}
        ${d.multi ? `<div class="multirow"><div class="mplace"><span class="lt">MULTI</span><b>${ordinal(d.multi.place)}</b> of ${d.multi.of}</div><div class="mothers">${d.multi.others.slice(0, 12).map((p) => `<span class="mo${p.failed ? " failed" : ""}"><em>#${p.place}</em> ${esc(p.name)} <b>${p.score.toLocaleString("en-US")}</b>${p.accuracy != null ? ` · ${p.accuracy.toFixed(2)}%` : ""}</span>`).join("")}</div></div>` : ""}
        ${density}
        <div class="foot"><span>${esc(d.player || "")}</span><span>${esc(d.date)} · KITS RHYTHM GAME TOOLS</span></div>
      </div>`;
    if (d.fingers.length >= 8) root.style.width = "1200px";
    await document.fonts.ready;
    await waitImages(root);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const b = root.getBoundingClientRect();
    return { width: Math.ceil(b.width), height: Math.ceil(b.height) };
  };
})();
