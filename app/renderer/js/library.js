// The library page: your Songs folder's osu!mania maps with MSD, pattern mix, PB and predicted
// accuracy; filters; and the practice planner, which finds your weakest pattern and maps to train it.
(() => {
  if (window.top !== window) document.documentElement.classList.add("in-hub");
  const $ = (s) => document.querySelector(s);
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const pct = (a, d = 2) => (a == null || !isFinite(a) ? "–" : `${a.toFixed(d)}%`);
  const desk = window.desk;
  const PAT = { stream: ["Streams", "#338ced"], jumpstream: ["Jumpstream", "#e76624"], handstream: ["Handstream", "#0aac23"], jack: ["Jacks", "#00a888"], chordjack: ["Chordjacks", "#d28e05"], ln: ["LN", "#e24d8b"] };
  // MinaCalc's eight skill ratings (4K maps only)
  const SKILLS = { overall: "Overall", stream: "Stream", jumpstream: "Jumpstream", handstream: "Handstream", stamina: "Stamina", jackspeed: "Jack speed", chordjack: "Chordjack", technical: "Technical" };
  const topSkill = (m) => (m.skills ? Object.keys(SKILLS).slice(1).reduce((b, k) => ((m.skills[k] || 0) > (m.skills[b] || 0) ? k : b), "stream") : null);
  let maps = [], history = [], models = {}, view = { keys: "all", sort: "msd", push: false }, settings = {};
  let preds = new WeakMap(); // predicted() per map, until the next load
  // the star rating the settings ask for: osu!stable's or lazer's (older scans only have stable's)
  const lazerStars = () => settings.starRating === "lazer";
  const starsOf = (m) => (lazerStars() && m.starsLazer != null ? m.starsLazer : m.stars);
  // "good to push": maps you'd get 91 to 94% on, where the prediction is inside what you've played
  const PUSH_LO = 91, PUSH_HI = 94;

  const toast = (t, bad) => {
    const el = $("#toast");
    el.innerHTML = t;
    el.className = bad ? "err" : "";
    el.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => (el.hidden = true), 6000);
  };
  const share = (m, k) => (m.notes ? (m.patterns[k] || 0) / m.notes : 0);
  const topPattern = (m) => Object.keys(PAT).reduce((b, k) => (share(m, k) > share(m, b) ? k : b), "stream");
  const fmtLen = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;

  function model(keys) {
    if (!(keys in models)) models[keys] = window.MFPredict ? MFPredict.build(history, keys) : null;
    return models[keys];
  }
  function prediction(m) {
    if (preds.has(m)) return preds.get(m);
    const md = model(m.keys);
    const p = !md || !md.ready || m.msd == null ? null : MFPredict.predict(md, m.msd, m.patterns, m.sv != null ? { sv: m.sv, kind: m.svKind } : null);
    preds.set(m, p);
    return p;
  }
  function predicted(m) {
    const p = prediction(m);
    return p ? p.acc : null;
  }
  const pushable = (m) => {
    const p = prediction(m);
    return !!p && !p.outside && p.acc >= PUSH_LO && p.acc <= PUSH_HI;
  };
  // the key mode for the push picks: the one picked above, or the one you play most
  const pushKeys = () => (view.keys !== "all" ? +view.keys : mainKeys());

  // ---------- filters ----------
  function buildKeys() {
    const ks = [...new Set(maps.map((m) => m.keys))].sort((a, b) => a - b);
    $("#keys").innerHTML = [`<button data-v="all">All keys</button>`, ...ks.map((k) => `<button data-v="${k}">${k}K</button>`)].join("");
    for (const b of $("#keys").children) b.classList.toggle("on", b.dataset.v === String(view.keys));
  }
  $("#keys").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    view.keys = b.dataset.v;
    buildKeys();
    render();
  });
  $("#push").addEventListener("click", () => {
    view.push = !view.push;
    if (view.push) $("#sort").value = "msd";
    render();
  });
  ["#q", "#msdMin", "#msdMax", "#starMin", "#starMax", "#svMin", "#svMax", "#focus", "#lenMin", "#lenMax", "#played", "#hideRates", "#sort"].forEach((id) => $(id).addEventListener("input", render));
  // the SV rating under the stars, only for maps with real SV
  function svChip(m) {
    if (!(m.sv >= 1) || !window.SVRate) return "";
    const L = SVRate.level(m.sv);
    return `<div class="top sv" title="SV ${m.sv.toFixed(2)}${m.svKind ? `, mostly ${m.svKind.toLowerCase()}` : ""}">${esc(L.name)}${m.svKind ? ` · ${esc(m.svKind)}` : ""}</div>`;
  }
  function filtered() {
    const q = $("#q").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const lo = parseFloat($("#msdMin").value), hi = parseFloat($("#msdMax").value);
    const slo = parseFloat($("#starMin").value), shi = parseFloat($("#starMax").value);
    const vlo = parseFloat($("#svMin").value), vhi = parseFloat($("#svMax").value);
    const lmin = parseFloat($("#lenMin").value) * 60000, lmax = parseFloat($("#lenMax").value) * 60000;
    const focus = $("#focus").value, played = $("#played").value, hide = $("#hideRates").checked;
    const pk = view.push ? pushKeys() : null;
    return maps.filter((m) => {
      if (view.keys !== "all" && m.keys !== +view.keys) return false;
      if (pk != null && (m.keys !== pk || !pushable(m))) return false;
      if (hide && m.rate) return false;
      if (isFinite(lo) && !(m.msd >= lo)) return false;
      if (isFinite(hi) && !(m.msd <= hi)) return false;
      if (isFinite(slo) && !(starsOf(m) >= slo)) return false;
      if (isFinite(shi) && !(starsOf(m) <= shi)) return false;
      if (isFinite(vlo) && !((m.sv || 0) >= vlo)) return false;
      if (isFinite(vhi) && !((m.sv || 0) <= vhi)) return false;
      if (isFinite(lmin) && m.length < lmin) return false;
      if (isFinite(lmax) && m.length > lmax) return false;
      if (focus && share(m, focus) < 0.35) return false;
      if (played === "yes" && m.pb == null) return false;
      if (played === "no" && m.pb != null) return false;
      if (q.length) {
        const t = `${m.title} ${m.artist} ${m.creator} ${m.version} ${m.tags}`.toLowerCase();
        if (!q.every((w) => t.includes(w))) return false;
      }
      return true;
    });
  }
  // the maps the filters show, in the chosen order
  function shown() {
    const sort = $("#sort").value;
    let rows = filtered();
    const skill = sort.startsWith("skill:") ? sort.slice(6) : null;
    if (skill) {
      // highest first; maps without skill ratings (not 4K) at the end
      rows.sort((a, b) => ((b.skills && b.skills[skill]) ?? -1) - ((a.skills && a.skills[skill]) ?? -1));
    } else {
    const key = { msd: (m) => m.msd ?? -1, stars: (m) => starsOf(m) ?? -1, sv: (m) => m.sv || 0, title: (m) => `${m.title} ${m.version}`.toLowerCase(), length: (m) => m.length, pb: (m) => m.pb ?? -1, pred: (m) => predicted(m) ?? -1, added: (m) => m.added || 0 }[sort];
    rows.sort((a, b) => (sort === "title" ? (key(a) < key(b) ? -1 : 1) : key(b) - key(a)) * (sort === "msd" || sort === "stars" ? -1 : 1));
    }
    return { rows, skill };
  }
  function render() {
    const { rows, skill } = shown();
    $("#push").classList.toggle("on", view.push);
    $("#starHead").textContent = lazerStars() ? "Stars (lazer)" : "Stars";
    let note = "";
    if (view.push) {
      const md = model(pushKeys());
      note = !md || !md.ready ? ` · Predicted accuracy needs ${md ? Math.max(1, md.need - md.plays) : 6} more finished ${pushKeys()}K plays first` : ` · ${pushKeys()}K maps you'd get ${PUSH_LO}–${PUSH_HI}% on`;
    }
    $("#count").textContent = `${rows.length} of ${maps.length} maps${rows.length > 400 ? " (first 400 shown)" : ""}${note}`;
    $("#maps tbody").innerHTML =
      rows
        .slice(0, 400)
        .map((m, i) => {
          const pr = predicted(m);
          const mix = Object.keys(PAT).filter((k) => m.patterns[k]).map((k) => `<i style="width:${share(m, k) * 100}%;background:${PAT[k][1]}"></i>`).join("");
          const top = topPattern(m);
          // under the MSD: the skill being sorted by, or else the map's strongest skill
          const sk = m.skills ? (skill || topSkill(m)) : null;
          const skTitle = m.skills ? ` title="Skill ratings (MinaCalc, 1x)&#10;${Object.entries(SKILLS).map(([k, n]) => `${n}: ${(m.skills[k] || 0).toFixed(2)}`).join("&#10;")}"` : "";
          return `<tr data-i="${maps.indexOf(m)}"><td class="map" title="Show it in osu!'s song select">${esc(m.title)} <span class="a">[${esc(m.version)}]</span><div class="a">${esc(m.artist)} · ${esc(m.creator)}</div></td><td>${m.keys}K</td><td${skTitle}>${m.msd != null ? m.msd.toFixed(2) : "–"}<div class="top">${esc(m.dan || "")}</div>${sk ? `<div class="top sk${skill ? " on" : ""}">${SKILLS[sk]} ${(m.skills[sk] || 0).toFixed(2)}</div>` : ""}</td><td class="stars">${starsOf(m) != null ? `${starsOf(m).toFixed(2)}<small>★</small>` : "–"}${svChip(m)}</td><td class="wide-only">${fmtLen(m.length)}</td><td><div class="mixbar">${mix}</div><div class="top">${PAT[top][0]} ${Math.round(share(m, top) * 100)}%${m.lns ? ` · ${Math.round((m.lns / m.notes) * 100)}% LN` : ""}</div></td><td class="pbv">${m.pb != null ? pct(m.pb) : ""}</td><td class="pred">${pr != null ? pct(pr) : ""}</td><td class="acts"><button data-a="preview">Preview</button><button data-a="rate">Rate to…</button><button data-a="pack">Pack</button></td></tr>`;
        })
        .join("") || `<tr><td colspan="9" class="notyet">${maps.length ? (view.push ? "No maps in the 91–94% range for you right now." : "No maps match.") : "No maps yet. The library fills in after a scan of your Songs folder."}</td></tr>`;
  }

  // ---------- row actions ----------
  $("#maps").addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    const tr = e.target.closest("tr[data-i]");
    if (!b || !tr) return;
    const m = maps[+tr.dataset.i];
    if (b.dataset.a === "preview") openPreview(m);
    else if (b.dataset.a === "pack") {
      let pack = "Practice";
      try {
        pack = localStorage.getItem("kmtPack") || pack;
      } catch {}
      try {
        const r = await desk.toolsPack({ file: m.file, pack });
        toast(`${r.items[0].skipped ? "Already in" : "Added to"} the "${esc(pack)}" pack.`);
      } catch (err) {
        toast(esc(err.message), true);
      }
    } else if (b.dataset.a === "rate") {
      const td = b.parentElement;
      const lvl = level(m.keys);
      td.innerHTML = `<span class="rateto">MSD <input type="number" step="0.5" value="${lvl != null ? lvl.toFixed(1) : m.msd != null ? (m.msd + 1).toFixed(1) : "20"}" /><button data-a="dorate">Make</button></span>`;
      td.querySelector("input").focus();
    } else if (b.dataset.a === "dorate") {
      const target = parseFloat(b.parentElement.querySelector("input").value);
      if (!isFinite(target)) return;
      b.disabled = true;
      b.textContent = "…";
      try {
        const r = await desk.libraryRateFor({ file: m.file, target });
        if (!r || r.msd == null || !isFinite(r.msd)) {
          toast("Couldn't work out this map's MSD, so nothing was made. Try Rescan, then again.", true);
        } else if (r.limit) {
          toast(r.limit === "high" ? `Even at 2x this map is only MSD ${r.msd.toFixed(2)}, so nothing was made. Pick a harder map.` : `Even at 0.5x this map is MSD ${r.msd.toFixed(2)}, so nothing was made. Pick an easier map.`, true);
        } else if (r.rate === 1) toast(`That's about this map's own MSD (1x: ${r.msd.toFixed(2)}), so nothing was made.`);
        else {
          const res = await desk.toolsRate({ file: m.file, rates: [r.rate], pitch: false });
          toast(`Made a ${r.rate}x copy at MSD ${r.msd.toFixed(2)}.${res.refreshed === "ok" ? " Added to osu!." : " Press F5 in song select to see it."}`);
          load();
        }
      } catch (err) {
        toast(esc(String(err.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")), true);
      }
    }
  });

  // ---------- practice planner ----------
  // your level: the MSD where your overall line gives 96%
  function level(keys) {
    const md = model(keys);
    if (!md || !md.ready || !md.overall || md.overall.b >= 0) return null;
    return Math.max(md.xmin - 1, Math.min(md.xmax + 1, (96 - md.overall.a) / md.overall.b));
  }
  function mainKeys() {
    const n = {};
    for (const p of history) n[p.keys] = (n[p.keys] || 0) + 1;
    return +Object.keys(n).sort((a, b) => n[b] - n[a])[0] || 4;
  }
  function renderPlan() {
    const el = $("#plan");
    const keys = mainKeys(), md = model(keys);
    if (!md || !md.ready) {
      el.innerHTML = `<h2>Practice planner</h2><div class="sub">Finds your weakest pattern and maps in your library to train it. It needs ${md ? Math.max(1, md.need - md.plays) : 6} more finished ${keys}K play${md && md.need - md.plays === 1 ? "" : "s"} with the dan calculator on.</div>`;
      return;
    }
    const L = level(keys);
    if (L == null) {
      // your accuracy doesn't go down with MSD yet (few or mixed plays), so there's no level to find
      el.innerHTML = `<h2>Practice planner · ${keys}K</h2><div class="sub">Your plays don't show a clear level yet. Play a few maps around your usual difficulty.</div>${pushSection(keys)}`;
      return;
    }
    const at = (f) => f.a + f.b * L;
    const overall = at(md.overall);
    const deltas = Object.entries(md.fams).map(([k, f]) => [k, at(f) - overall]).sort((a, b) => a[1] - b[1]);
    if (!deltas.length) {
      el.innerHTML = `<h2>Practice planner</h2><div class="sub">Not enough plays with pattern detail yet.</div>`;
      return;
    }
    const weakest = deltas[0][0];
    const picks = maps
      .filter((m) => m.keys === keys && !m.rate && m.msd != null && m.msd >= L - 1.5 && m.msd <= L + 0.6 && share(m, weakest) >= 0.35)
      .sort((a, b) => share(b, weakest) - share(a, weakest))
      .slice(0, 10);
    el.innerHTML = `<h2>Practice planner · ${keys}K</h2>
      <div class="sub">Your level is about <b>MSD ${L.toFixed(1)}</b> (where you'd get 96%). Against your average there, by pattern:</div>
      <div class="weak">${deltas.map(([k, d], i) => `<span class="${i === 0 ? "worst" : ""}">${PAT[k][0]} <b>${d >= 0 ? "+" : ""}${d.toFixed(2)}%</b></span>`).join("")}</div>
      <div class="sub">Your weakest is <b>${PAT[weakest][0].toLowerCase()}</b>. ${picks.length ? `These ${picks.length} maps are mostly ${PAT[weakest][0].toLowerCase()}, around your level:` : `No maps in your library are mostly ${PAT[weakest][0].toLowerCase()} around MSD ${L.toFixed(1)}. Try rate copies of easier ones (Rate to… below).`}</div>
      ${picks.length ? `<div class="row">${picks.map((m) => `<button data-plan="${maps.indexOf(m)}" title="${esc(m.artist)} · MSD ${m.msd.toFixed(2)}">${esc(m.title)} [${esc(m.version)}] · ${m.msd.toFixed(1)}</button>`).join("")}</div>
      <div class="row" style="margin-top:10px"><button class="main" id="planPack">Put them in a practice pack, "Practice - ${PAT[weakest][0]}"</button></div>` : ""}
      ${pushSection(keys)}`;
    el.dataset.weakest = weakest;
    el.picks = picks;
  }
  // up to 8 maps you'd get 91 to 94% on: the ones nearest the middle of that range, easiest first
  function pushSection(keys) {
    const mid = (PUSH_LO + PUSH_HI) / 2;
    const picks = maps
      .filter((m) => m.keys === keys && !m.rate && pushable(m))
      .sort((a, b) => Math.abs(predicted(a) - mid) - Math.abs(predicted(b) - mid))
      .slice(0, 8)
      .sort((a, b) => a.msd - b.msd);
    return `<h3>Good to push</h3>
      <div class="sub">${picks.length ? `Maps you'd get about ${PUSH_LO}–${PUSH_HI}% on: hard enough to learn from, close enough to beat. Click one to show it in osu!.` : `No ${keys}K maps in your library where you'd get ${PUSH_LO}–${PUSH_HI}%. Try Rate to… on a map you know.`}</div>
      ${picks.length ? `<div class="row">${picks.map((m) => `<button data-plan="${maps.indexOf(m)}" title="${esc(m.artist)} · MSD ${m.msd.toFixed(2)} · predicted ${pct(predicted(m))}">${esc(m.title)} [${esc(m.version)}] · ${m.msd.toFixed(1)} · ${pct(predicted(m))}</button>`).join("")}<button id="planPush">See them all</button></div>` : ""}`;
  }
  $("#plan").addEventListener("click", async (e) => {
    const p = e.target.closest("[data-plan]");
    if (p) return showInOsu(maps[+p.dataset.plan]);
    if (e.target.id === "planPush") {
      view.push = true;
      $("#sort").value = "msd";
      render();
      $("#count").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (e.target.id === "planPack") {
      const el = $("#plan"), pack = `Practice - ${PAT[el.dataset.weakest][0]}`;
      e.target.disabled = true;
      let n = 0;
      for (const m of el.picks || []) {
        try {
          const r = await desk.toolsPack({ file: m.file, pack });
          if (!r.items[0].skipped) n++;
        } catch {}
      }
      e.target.disabled = false;
      toast(`Added ${n} map${n === 1 ? "" : "s"} to "${esc(pack)}". Press F5 in osu!'s song select to see the pack.`);
    }
  });

  // ---------- loading and scanning ----------
  async function showInfo() {
    const i = await desk.libraryInfo();
    const ago = i.scannedAt ? Math.round((Date.now() - i.scannedAt) / 60000) : null;
    $("#libInfo").innerHTML = i.scanning ? `Scanning your Songs folder…<span class="scanbar"><i id="scanFill" style="width:0"></i></span>` : i.scannedAt ? `${i.maps} maps · scanned ${ago < 1 ? "just now" : ago < 60 ? `${ago} min ago` : `${Math.round(ago / 60)} h ago`}` : i.songsKnown ? "Not scanned yet" : "Open osu! with tosu running, and hover a map, so the app knows your Songs folder";
  }
  async function load() {
    [maps, history, settings] = await Promise.all([desk.libraryList(), desk.historyAll(), desk.getSettings()]);
    history = (history || []).filter((p) => p.mode !== "osu");
    settings = settings || {};
    models = {};
    preds = new WeakMap();
    buildKeys();
    render();
    renderPlan();
    showInfo();
  }
  $("#rescan").addEventListener("click", async () => {
    $("#rescan").disabled = true;
    showInfo();
    try {
      await desk.libraryScan();
    } catch (err) {
      toast(esc(String(err.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")), true);
    }
    $("#rescan").disabled = false;
    load();
  });
  desk.on("libraryProgress", (p) => {
    const f = $("#scanFill");
    if (!f) showInfo();
    else f.style.width = `${(p.done / p.total) * 100}%`;
  });
  desk.on("libraryChanged", load);
  desk.on("settings", (s) => {
    const was = settings.starRating;
    settings = s || {};
    if (settings.starRating !== was) render();
  });
  // ---------- export: the maps the filters show, as a spreadsheet ----------
  $("#exportCsv").addEventListener("click", async () => {
    const { rows } = shown();
    if (!rows.length) return toast("No maps to export. Change the filters or scan first.", true);
    const num = (v, d = 2) => (v == null || !isFinite(v) ? "" : +v.toFixed(d));
    const head = ["Title", "Artist", "Mapper", "Difficulty", "Keys", "MSD", lazerStars() ? "Stars (lazer)" : "Stars (osu!stable)", "Dan", "SV", "SV level", "SV kind", "Length", "Main pattern", "Main pattern %", "LN %", ...Object.values(SKILLS).map((n) => `${n} (4K)`), "PB", "Plays", "Predicted", "File"];
    const data = rows.map((m) => {
      const top = topPattern(m);
      return [m.title, m.artist, m.creator, m.version, m.keys, num(m.msd), num(starsOf(m)), m.dan || "", num(m.sv), m.sv != null && window.SVRate ? SVRate.level(m.sv).name : "", m.svKind || "", fmtLen(m.length), PAT[top][0], Math.round(share(m, top) * 100), m.notes ? Math.round(((m.lns || 0) / m.notes) * 100) : "", ...Object.keys(SKILLS).map((k) => (m.skills ? num(m.skills[k]) : "")), num(m.pb), m.plays || 0, num(predicted(m)), m.file];
    });
    const btn = $("#exportCsv");
    btn.disabled = true;
    try {
      const r = await desk.librarySaveCsv([head, ...data], view.push ? "maps to push" : "library");
      if (r) toast(`Saved ${rows.length} map${rows.length === 1 ? "" : "s"} to ${esc(r)}`);
    } catch (err) {
      toast(esc(String(err.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")), true);
    }
    btn.disabled = false;
  });
  desk.on("historyChanged", load);
  load();
  // ---- the preview panel: a perfect play of the map with your skin, right here ----
  let pvMap = null, pvReady = false;
  function openPreview(m) {
    pvMap = m;
    $("#pvTitle").textContent = `${m.title} [${m.version}]`;
    $("#pvSub").textContent = `${m.artist} · ${m.creator} · ${m.keys}K${m.msd != null ? ` · MSD ${m.msd.toFixed(2)}` : ""}`;
    $("#pvBox").hidden = false;
    const fr = $("#pvFrame");
    if (pvReady && fr.contentWindow) {
      fr.contentWindow.postMessage({ kmt: "preview", file: m.file }, "*");
      fr.focus();
    }
    else {
      fr.onload = () => {
        pvReady = fr.src !== "about:blank";
        if (pvReady) fr.focus(); // so Space and the arrow keys reach the preview
      };
      fr.src = `replay.html?embed=1&preview=${encodeURIComponent(m.file)}`;
    }
  }
  function closePreview() {
    if ($("#pvBox").hidden) return;
    $("#pvBox").hidden = true;
    // unload it, so the music stops and nothing keeps drawing
    pvReady = false;
    $("#pvFrame").src = "about:blank";
  }
  $("#pvClose").addEventListener("click", closePreview);
  $("#pvBox").addEventListener("click", (e) => e.target.id === "pvBox" && closePreview());
  $("#pvFull").addEventListener("click", () => {
    const m = pvMap;
    closePreview();
    if (m) window.top.postMessage({ kmt: "go", page: "replay", arg: `preview:${m.file}` }, "*");
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closePreview();
  });
  // ---- show a map in osu!: osu! comes to the front with the map selected in song select ----
  async function showInOsu(m) {
    if (!m || !desk.openInOsu) return;
    const r = await desk.openInOsu({ title: m.title, version: m.version });
    const msg = {
      ok: `Showing ${m.title} [${m.version}] in osu!`,
      "not-song-select": "Go to song select in osu! first, then click the map again.",
      "no-osu": "osu! isn't running.",
      "no-focus": "Couldn't switch to osu!. Click on osu! once, then try again.",
      unsupported: "This only works on Windows.",
      "no-name": "This map has no title to search for.",
    }[r] || "Couldn't reach osu!.";
    toast(msg, r !== "ok");
  }
  $("#maps tbody").addEventListener("click", (e) => {
    const td = e.target.closest("td.map");
    const tr = td && td.closest("tr[data-i]");
    if (tr) showInOsu(maps[+tr.dataset.i]);
  });
})();
