// The hub: Home (the map you're hovering, your last play, the session, what's connected) and the
// other pages, each loaded in a frame the first time you open it and kept after that.
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const pct = (a, d = 2) => (a == null || !isFinite(a) ? "–" : `${a.toFixed(d)}%`);
  const desk = window.desk;
  const PAGE_SRC = { progress: "progress.html", library: "library.html", music: "music.html", tools: "tools.html", replay: "replay.html", settings: "index.html?settingsOnly=1&hub=1", report: "report.html" };
  const PAT = { stream: ["Streams", "#338ced"], jumpstream: ["Jumpstream", "#e76624"], handstream: ["Handstream", "#0aac23"], jack: ["Jacks", "#00a888"], chordjack: ["Chordjacks", "#d28e05"], ln: ["LN", "#e24d8b"] };
  const CODE = { s: "stream", j: "jumpstream", h: "handstream", k: "jack", c: "chordjack", l: "ln", chord: "jumpstream" };
  let all = [], lastAt = null, analysisAt = null;

  // ---------- pages ----------
  function frameFor(page, src) {
    let el = document.querySelector(`.page[data-page="${page}"]`);
    if (!el) {
      el = document.createElement("div");
      el.className = "page";
      el.dataset.page = page;
      $(".content").appendChild(el);
    }
    let f = el.querySelector("iframe");
    if (!f || (src && f.dataset.src !== src)) {
      el.innerHTML = "";
      f = document.createElement("iframe");
      f.src = f.dataset.src = src;
      el.appendChild(f);
    }
    return el;
  }
  let analysisMode = "play";
  function go(page, arg) {
    if (page === "analysis") {
      // "overview": all your plays together; "last": the last play; a time: that play; nothing: the view you had
      const overview = arg === "overview" || ((arg == null || arg === "") && analysisMode === "overview");
      analysisMode = overview ? "overview" : "play";
      const at = overview ? 0 : arg === "last" ? lastAt || analysisAt : arg != null && arg !== "" ? +arg : analysisAt || lastAt;
      if (overview) frameFor("analysis", "overview.html?hub=1");
      else if (!at) {
        const el = document.querySelector('.page[data-page="analysis"]') || frameFor("analysis", "about:blank");
        el.innerHTML = `<div class="hhead"><h1>Analysis</h1></div><main><div id="empty">No finished plays saved yet. Finish a map and its analysis shows up here.</div></main>`;
      } else {
        analysisAt = at;
        frameFor("analysis", `analysis.html?at=${at}`);
      }
    } else if (page === "replay" && typeof arg === "string" && arg.startsWith("preview:")) frameFor("replay", `replay.html?preview=${encodeURIComponent(arg.slice(8))}`);
    else if (page === "replay" && typeof arg === "string" && arg.startsWith("vault:")) frameFor("replay", `replay.html?replay=${encodeURIComponent(arg.slice(6))}`);
    else if (PAGE_SRC[page]) {
      const el = document.querySelector(`.page[data-page="${page}"] iframe`);
      if (!el) frameFor(page, PAGE_SRC[page]);
      // "tab:plays": open that tab of the page
      if (typeof arg === "string" && arg.startsWith("tab:")) {
        const f = document.querySelector(`.page[data-page="${page}"] iframe`);
        const send = () => f.contentWindow && f.contentWindow.postMessage({ kmt: "tab", tab: arg.slice(4) }, "*");
        setTimeout(send, 400);
        setTimeout(send, 1200);
      }
    }
    document.querySelectorAll(".page").forEach((p) => p.classList.toggle("on", p.dataset.page === page));
    document.querySelectorAll(".pages button").forEach((b) => b.classList.toggle("on", b.dataset.page === page));
    if (page === "home") refreshHome();
  }
  document.querySelectorAll(".pages button").forEach((b) => b.addEventListener("click", () => go(b.dataset.page, b.dataset.page === "analysis" ? null : undefined)));
  desk.on("hubGo", (m) => go(m.page, m.arg));

  // ---------- Home: the map you're hovering ----------
  function fmtLen(ms) {
    if (!ms) return "";
    const s = Math.round(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }
  function mixHTML(counts) {
    const entries = Object.entries(counts || {}).filter(([, n]) => n > 0).map(([k, n]) => [CODE[k] || k, n]);
    const merged = {};
    for (const [k, n] of entries) merged[k] = (merged[k] || 0) + n;
    const total = Object.values(merged).reduce((a, b) => a + b, 0);
    if (!total) return "";
    const order = Object.keys(PAT).filter((k) => merged[k]);
    return `<div class="mix">${order.map((k) => `<i style="width:${(merged[k] / total) * 100}%;background:${PAT[k][1]}" title="${PAT[k][0]} ${Math.round((merged[k] / total) * 100)}%"></i>`).join("")}</div><div class="mixkey">${order.map((k) => `<span style="--c:${PAT[k][1]}">${PAT[k][0]}<b>${Math.round((merged[k] / total) * 100)}%</b></span>`).join("")}</div>`;
  }
  // MinaCalc's eight skill ratings (4K only): each as a bar against the highest, the top skill marked
  const SKILLS = [["overall", "Overall"], ["stream", "Stream"], ["jumpstream", "Jumpstream"], ["handstream", "Handstream"], ["stamina", "Stamina"], ["jackspeed", "Jack speed"], ["chordjack", "Chordjack"], ["technical", "Technical"]];
  function skillsHTML(h) {
    const sk = h.keys === 4 && h.skills;
    if (!sk || !(sk.overall > 0)) return "";
    const max = Math.max(...SKILLS.map(([k]) => sk[k] || 0));
    const top = SKILLS.slice(1).reduce((a, b) => ((sk[b[0]] || 0) > (sk[a[0]] || 0) ? b : a))[0];
    return `<div class="skills" title="MinaCalc skill ratings${h.rate && h.rate !== 1 ? ` at ${+h.rate.toFixed(2)}x` : ""}">${SKILLS.map(([k, name]) => {
      const v = sk[k] || 0;
      return `<div class="sk${k === top ? " top" : ""}${k === "overall" ? " all" : ""}"><span>${name}</span><b>${v.toFixed(2)}</b><i><u style="width:${max ? (v / max) * 100 : 0}%"></u></i></div>`;
    }).join("")}</div>`;
  }
  // the rest of the prediction: MAX:300 ratio, misses and the parts you'd likely do worst on
  function predMoreHTML(pr) {
    if (!pr || pr.outside || !window.MFPredict) return "";
    const bits = [];
    if (pr.mapa != null) bits.push(`MAX:300 about <b>${MFPredict.ratio(pr.mapa)}</b>`);
    if (pr.misses != null) bits.push(`<b>${MFPredict.missText(pr.misses)}</b>`);
    const weak = (pr.weak || []).map((w) => `<b>${esc(MFPredict.weakLabel(w))}</b> (${pct(w.acc, 1)})`);
    if (!bits.length && !weak.length) return "";
    return `<div class="predmore" title="From your saved plays: how your MAX:300 ratio, misses and per-pattern accuracy change with MSD. The hardest parts are 10-second parts of the map, rated by their patterns and how dense they are.">${bits.length ? `Expected: ${bits.join(" · ")}` : ""}${weak.length ? `${bits.length ? "<br>" : ""}Hardest parts: ${weak.join(", ")}` : ""}</div>`;
  }
  // the skill timeline (4K): a small strip, one bar per few seconds, as tall as its difficulty and
  // coloured by the skill it leans on; worked out for the map osu! has selected, at your rate
  const TL_SKILL = { stream: ["Stream", "#338ced"], jumpstream: ["Jumpstream", "#e76624"], handstream: ["Handstream", "#0aac23"], jackspeed: ["Jack speed", "#00a888"], chordjack: ["Chordjack", "#d28e05"] };
  const tlCache = new Map();
  let tlAsking = null;
  const tlRetries = new Map();
  const tlKey = (h) => `${h.set}|${h.id}|${h.title}|${h.version}|${h.rate || 1}`;
  function timelineHTML(tl, rate) {
    const parts = (tl.parts || []).filter((p) => p.overall != null);
    if (parts.length < 2) return "";
    const max = Math.max(...parts.map((p) => p.overall)), min = Math.min(...parts.map((p) => p.overall));
    const span = parts[parts.length - 1].to - parts[0].from || 1;
    // each bar from halfway after the part before to halfway before the next
    const edges = parts.map((p, i) => [i ? (parts[i - 1].t + p.t) / 2 : p.from, i < parts.length - 1 ? (p.t + parts[i + 1].t) / 2 : p.to]);
    const share = {};
    parts.forEach((p, i) => (share[p.lead] = (share[p.lead] || 0) + edges[i][1] - edges[i][0]));
    const sec = (ms) => fmtLen(Math.max(0, ms) / rate) || "0:00";
    const bars = parts
      .map((p, i) => {
        const sk = TL_SKILL[p.lead] || TL_SKILL.stream;
        const hgt = 30 + 70 * ((p.overall - min) / (max - min || 1));
        return `<i style="flex:${(edges[i][1] - edges[i][0]).toFixed(0)} 1 0;height:${hgt.toFixed(0)}%;background:${sk[1]}" title="${sec(p.from - parts[0].from)}–${sec(p.to - parts[0].from)} · difficulty ${p.overall.toFixed(2)} · leans on ${sk[0].toLowerCase()}"></i>`;
      })
      .join("");
    const key = Object.keys(TL_SKILL)
      .filter((k) => share[k])
      .sort((a, b) => share[b] - share[a])
      .map((k) => `<span style="--c:${TL_SKILL[k][1]}">${TL_SKILL[k][0]}<b>${Math.round((share[k] / span) * 100)}%</b></span>`)
      .join("");
    return `<div class="tlhead">Skill through the map <span>bar height is how hard each part is (${min.toFixed(1)} to ${max.toFixed(1)})</span></div><div class="tlstrip">${bars}</div><div class="mixkey">${key}</div>`;
  }
  async function fillTimeline(h) {
    const k = tlKey(h);
    if (tlCache.has(k) || tlAsking === k) return;
    tlAsking = k;
    const r = await desk.skillTimeline({ hovered: true, rate: h.rate || 1, version: h.version }).catch(() => null);
    if (tlAsking === k) tlAsking = null;
    // osu!'s selected file hasn't caught up with the hovered map: ask again in a moment
    if (r && r.retry) {
      const n = (tlRetries.get(k) || 0) + 1;
      tlRetries.set(k, n);
      if (n <= 5) return void setTimeout(() => fillTimeline(h), 800);
    }
    tlCache.set(k, r && !r.error && r.keys === 4 ? timelineHTML(r, h.rate || 1) : "");
    if (tlCache.size > 40) tlCache.delete(tlCache.keys().next().value);
    const el = document.getElementById("skTl");
    if (el && el.dataset.k === k) {
      el.innerHTML = tlCache.get(k);
      el.hidden = !tlCache.get(k);
    }
  }
  function timelineSlot(h) {
    if (h.keys !== 4) return "";
    const k = tlKey(h);
    if (!tlCache.has(k)) setTimeout(() => fillTimeline(h), 0);
    const html = tlCache.get(k);
    return `<div class="sktl" id="skTl" data-k="${esc(k)}"${html === "" ? " hidden" : ""}>${html == null ? `<div class="tlhead">Skill through the map <span>working it out…</span></div>` : html}</div>`;
  }
  function showHover(h) {
    const el = $("#hoverCard");
    if (!h || h.none) {
      el.innerHTML = `<div class="k">Hovered in osu!</div><div class="empty">Hover a map in osu!'s song select to see your PB, the predicted accuracy and its patterns here. (tosu needs to be running.)</div>`;
      return;
    }
    const rate = h.rate && h.rate !== 1 ? ` · ${+h.rate.toFixed(2)}x` : "";
    const pred = h.pred
      ? `<div class="stat pred"><div class="l">Predicted</div><div class="n">${pct(h.pred.acc)}</div><div class="x">${h.pred.lo.toFixed(1)}–${h.pred.hi.toFixed(1)}%${h.pred.outside ? " · outside your usual difficulty" : ""}</div></div>`
      : `<div class="stat pred"><div class="l">Predicted</div><div class="n">–</div><div class="x">${esc(h.predNeeds || "needs the dan calculator's MSD")}</div></div>`;
    el.innerHTML = `<div class="k">${h.state === 2 ? "Playing" : h.state === 7 ? "Results" : "Hovered in osu!"}</div>
      <div><div class="ttl">${esc(h.title)} <span class="v">[${esc(h.version)}]</span></div><div class="sub">${esc(h.artist)} · mapped by ${esc(h.mapper || "?")} · ${h.keys}K${rate}${h.length ? ` · ${fmtLen(h.length)}` : ""} · ${h.notes} notes${h.lns ? ` (${Math.round((h.lns / h.notes) * 100)}% LN)` : ""}</div></div>
      <div class="stats">
        <div class="stat"><div class="l">Personal best</div><div class="n gold">${h.pb ? pct(h.pb.acc) : "–"}</div><div class="x">${h.pb ? (h.pb.plays ? `${h.pb.plays} play${h.pb.plays === 1 ? "" : "s"}${h.pb.local ? " · local score" : ""}` : "local score") : "not played yet"}</div></div>
        ${pred}
        <div class="stat"><div class="l">MSD</div><div class="n">${h.msd != null ? h.msd.toFixed(2) : "–"}</div><div class="x">${esc(h.dan || "")}</div></div>
        <div class="stat"><div class="l">Stars</div><div class="n">${h.stars != null ? h.stars.toFixed(2) : "–"}<small>★</small></div><div class="x">${h.mods && h.mods.length ? "+" + esc(h.mods.join(" ")) : "no mods"}</div></div>
      </div>
      ${predMoreHTML(h.pred)}
      ${skillsHTML(h)}
      ${timelineSlot(h)}
      ${mixHTML(h.patterns)}
      <div class="acts"><button data-preview="1">Preview</button><button data-go="tools">Rate copies</button><button data-tab="tools:pack">Add to a practice pack</button><button data-go="progress">Progress</button></div>`;
  }
  desk.on("hoverInfo", showHover);

  // ---------- Home: your last play ----------
  const SECTION_STOPS = [[90, [242, 85, 85]], [94, [255, 154, 60]], [97, [245, 213, 71]], [99, [122, 217, 126]], [100, [63, 224, 140]]];
  function sectionColour(acc) {
    if (acc == null) return "rgba(255,255,255,0.15)";
    const S = SECTION_STOPS;
    if (acc <= S[0][0]) return `rgb(${S[0][1]})`;
    for (let k = 1; k < S.length; k++)
      if (acc <= S[k][0]) {
        const t = (acc - S[k - 1][0]) / (S[k][0] - S[k - 1][0]);
        return `rgb(${S[k - 1][1].map((v, i) => Math.round(v + (S[k][1][i] - v) * t))})`;
      }
    return `rgb(${S[S.length - 1][1]})`;
  }
  const PTS = [300, 300, 200, 100, 50, 0];
  const accOf = (c) => {
    const n = c.reduce((a, b) => a + b, 0);
    return n ? (c.reduce((a, v, j) => a + v * PTS[j], 0) / (300 * n)) * 100 : null;
  };
  // too hard / push / comfortable (predict.js), with your plays from before this one
  function verdictFor(p) {
    if (!window.MFPredict) return "";
    const model = MFPredict.build(all.filter((q) => q.at < p.at), p.keys, p.at);
    return MFPredict.verdictHTML(MFPredict.verdict(p, model));
  }
  async function showLast() {
    const el = $("#lastCard");
    const p = all[all.length - 1];
    if (!p) {
      el.innerHTML = `<div class="k">Last play</div><div class="empty">Finish a map and it shows up here.</div>`;
      return;
    }
    const d = await desk.playLoad(p.at);
    const diff = p.predicted ? p.acc - p.predicted.acc : null;
    let strip = "", costs = "";
    if (d && d.judgements) {
      const rate = d.rate || 1;
      const notes = d.notes.map((n, i) => ({ t: n[0] / rate, j: d.judgements[i] === "-" ? null : +d.judgements[i], p: CODE[d.patterns[i]] || "stream" })).filter((n) => n.j != null).sort((a, b) => a.t - b.t);
      if (notes.length) {
        const t0 = notes[0].t, t1 = notes[notes.length - 1].t || t0 + 1, B = 48;
        const parts = Math.max(6, Math.min(32, Math.round((t1 - t0) / 5000)));
        const bins = Array.from({ length: B }, () => 0), pc = Array.from({ length: parts }, () => [0, 0, 0, 0, 0, 0]);
        for (const n of notes) {
          const f = (n.t - t0) / (t1 - t0 || 1);
          bins[Math.min(B - 1, Math.floor(f * B))]++;
          pc[Math.min(parts - 1, Math.floor(f * parts))][n.j]++;
        }
        const top = Math.max(...bins) || 1;
        strip = `<div class="strip">${bins.map((v, i) => `<i style="height:${Math.max(8, (v / top) * 100)}%;background:${sectionColour(accOf(pc[Math.min(parts - 1, Math.floor(((i + 0.5) / B) * parts))]))}"></i>`).join("")}</div>`;
        const per = {};
        for (const n of notes) (per[n.p] ||= [0, 0, 0, 0, 0, 0])[n.j]++;
        const lost = Object.entries(per).map(([k, c]) => [k, (c.reduce((a, v, j) => a + v * (300 - PTS[j]), 0) / (300 * notes.length)) * 100]).filter(([, v]) => v >= 0.01).sort((a, b) => b[1] - a[1]).slice(0, 4);
        const mx = lost.length ? lost[0][1] : 1;
        costs = lost.length ? `<div class="k">Cost you the most</div><div class="costs">${lost.map(([k, v]) => `<div class="cost"><span>${(PAT[k] || [k])[0]}</span><span class="bar"><i style="width:${(v / mx) * 100}%;background:${(PAT[k] || [0, "#8f93e6"])[1]}"></i></span><b>−${v.toFixed(2)}%</b></div>`).join("")}</div>` : "";
      }
    }
    el.innerHTML = `<div class="k">Last play · ${new Date(p.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</div>
      <div><div class="ttl">${esc(p.title)} <span class="v">[${esc(p.version)}]</span></div><div class="sub">${p.keys}K${p.rate && p.rate !== 1 ? ` · ${+p.rate.toFixed(2)}x` : ""}${p.mods ? ` · +${esc(p.mods)}` : ""}${p.pauses ? ` · ${p.pauses} pause${p.pauses === 1 ? "" : "s"}` : ""}</div></div>
      <div class="stats">
        <div class="stat"><div class="l">Accuracy</div><div class="n">${pct(p.acc)}<small>${esc(p.grade || "")}</small></div><div class="x">${p.pb && p.prevBest != null ? `<span class="gold">NEW PB +${(p.acc - p.prevBest).toFixed(2)}%</span>` : p.prevBest != null ? `PB ${pct(p.prevBest)}` : "first play"}</div></div>
        <div class="stat"><div class="l">Against prediction</div><div class="n ${diff == null ? "" : diff >= 0 ? "up" : "down"}">${diff == null ? "–" : `${diff >= 0 ? "+" : ""}${diff.toFixed(2)}%`}</div><div class="x">${p.predicted ? `predicted ${pct(p.predicted.acc)}` : "no prediction"}</div></div>
        <div class="stat"><div class="l">pp</div><div class="n">${p.pp != null ? Math.round(p.pp) : "–"}</div><div class="x">${p.dan && p.dan.msd != null ? `MSD ${p.dan.msd.toFixed(2)}` : ""}</div></div>
      </div>
      ${verdictFor(p)}
      ${strip}${costs}
      <div class="acts"><button class="main" data-analysis="${p.at}">Open the analysis</button><button data-go="replay">Replay renderer</button></div>`;
  }

  // ---------- Home: the session ----------
  async function showSession() {
    const s = await desk.historySession();
    const el = $("#sessionCard");
    if (!s || !s.plays) {
      el.innerHTML = `<div class="k">This session</div><div class="empty">No finished plays since the app opened.</div><div class="acts"><button data-go="progress">All your progress</button></div>`;
      return;
    }
    const mins = Math.round((Date.now() - s.since) / 60000);
    el.innerHTML = `<div class="k">This session · ${mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`}</div>
      <div class="stats">
        <div class="stat"><div class="l">Plays</div><div class="n">${s.plays}</div></div>
        <div class="stat"><div class="l">Average</div><div class="n">${pct(s.avg)}</div></div>
        <div class="stat"><div class="l">Best</div><div class="n">${s.best ? pct(s.best.acc) : "–"}</div><div class="x">${s.best ? esc(s.best.title) : ""}</div></div>
        <div class="stat"><div class="l">New PBs</div><div class="n gold">${s.pbs}</div></div>
        <div class="stat"><div class="l">Dan clears</div><div class="n">${s.clears.length}</div><div class="x">${esc(s.clears.slice(-2).join(", "))}</div></div>
      </div>
      <div class="acts"><button data-go="progress">All your progress</button></div>`;
  }

  // ---------- status: tosu, Hashi, Discord, updates ----------
  const status = { tosu: null, hashi: null, discord: null, update: null };
  function showStatus() {
    const row = (cls, text) => `<div><i class="${cls}"></i><span>${text}</span></div>`;
    const t = status.tosu;
    $("#status").innerHTML = [
      t ? row(t.code === "running" ? "ok" : t.code === "starting" || t.code === "checking" ? "warn" : "bad", esc(t.label || "tosu")) : row("", "tosu: checking…"),
      status.hashi == null ? "" : row(status.hashi ? "ok" : "", status.hashi ? "Hashi opens with the app" : "Hashi off"),
      row(status.discord ? "ok" : "", status.discord ? "Discord webhook set" : "No Discord webhook"),
      status.update ? row(status.update.newer ? "warn" : "ok", status.update.newer ? `Update: v${esc(status.update.latest)} <a data-go="settings">get it</a>` : "Up to date") : "",
    ].join("");
  }
  async function refreshStatus() {
    const s = await desk.getSettings();
    status.discord = !!(s && s.discordWebhook);
    status.hashi = !!(s && s.openHashi);
    status.tosu = await desk.getTosuState();
    showStatus();
    desk.latestVersion && desk.latestVersion().then((r) => ((status.update = r), showStatus())).catch(() => {});
  }
  desk.on("tosuState", (t) => ((status.tosu = t), showStatus()));
  desk.on("settings", (s) => ((status.discord = !!s.discordWebhook), (status.hashi = !!s.openHashi), showStatus()));

  // ---------- clicks ----------
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-go], [data-analysis], [data-cmd], [data-preview], [data-tab]");
    if (!b) return;
    if (b.dataset.preview) return previewHovered();
    if (b.dataset.tab) return run(ACTIONS.findIndex((x) => x[2] === b.dataset.tab));
    if (b.dataset.analysis) go("analysis", b.dataset.analysis);
    else if (b.dataset.go) go(b.dataset.go);
    else if (b.dataset.cmd) desk.windowCmd(b.dataset.cmd);
  });

  // ---------- command palette (Ctrl+K) ----------
  const ACTIONS = [
    ["Home", "page", "home"], ["Progress", "page", "progress"], ["Analysis of the last play", "page", "analysis"], ["Library: find maps by MSD and pattern", "page", "library"], ["Practice planner", "page", "library"], ["Music", "page", "music"], ["Map tools", "page", "tools"], ["Replay renderer", "page", "replay"], ["Settings", "page", "settings"],
    ["Settings: Counter (what the overlay shows)", "pane", "counter"], ["Settings: Look (window, background, size, theme)", "pane", "look"], ["Settings: Windows (in-game overlay, LN window)", "pane", "windows"], ["Settings: Discord", "pane", "discord"], ["Settings: Progress & tools", "pane", "progress"], ["Settings: Connections (tosu, Hashi)", "pane", "connections"], ["Settings: Updates", "pane", "updates"],
    ["Copy score", "cmd", "copyScore"], ["Send score to Discord", "cmd", "postDiscordMain"], ["Show the overlay", "cmd", "showOverlay"], ["Switch window / overlay mode", "cmd", "toggleMode"],
    ["Edit the overlay layout", "cmd", "editLayout"], ["Move the in-game overlay", "cmd", "moveIngame"], ["Move the LN release window", "cmd", "moveLnBar"],
    ["Preview the hovered map", "preview", ""], ["Rate copies of the hovered map", "page", "tools"], ["Add the hovered map to a practice pack", "tab", "tools:pack"],
    ["Full LN / No LN copy of a map", "tab", "tools:mods"], ["Change a map's background", "tab", "tools:mods"], ["Export a song as .osz", "tab", "tools:pack"],
    ["Check for updates", "pane", "updates"], ["Report a bug", "page", "report"], ["Analysis of all my plays: what I struggle with", "overview", ""], ["Import my old plays from osu!", "tab", "progress:plays"],
  ];
  function openPalette() {
    let box = $("#palette");
    if (!box) {
      box = document.createElement("div");
      box.id = "palette";
      box.innerHTML = `<div class="pal"><input placeholder="Type to find a page, setting or command…" spellcheck="false" /><div class="list"></div><div class="foot">↑ ↓ to choose · Enter to open · Esc to close</div></div>`;
      document.body.appendChild(box);
      box.addEventListener("click", (e) => e.target === box && closePalette());
      const input = box.querySelector("input");
      input.addEventListener("input", () => fill(input.value));
      input.addEventListener("keydown", (e) => {
        const items = [...box.querySelectorAll(".item")];
        const i = items.findIndex((x) => x.classList.contains("on"));
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const n = items.length ? (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length : -1;
          items.forEach((x, k) => x.classList.toggle("on", k === n));
          if (items[n]) items[n].scrollIntoView({ block: "nearest" });
        } else if (e.key === "Enter") {
          const it = items[i >= 0 ? i : 0];
          if (it) run(+it.dataset.i);
        } else if (e.key === "Escape") closePalette();
      });
      box.querySelector(".list").addEventListener("click", (e) => {
        const it = e.target.closest(".item");
        if (it) run(+it.dataset.i);
      });
    }
    box.hidden = false;
    const input = box.querySelector("input");
    input.value = "";
    fill("");
    input.focus();
  }
  function closePalette() {
    const box = $("#palette");
    if (box) box.hidden = true;
  }
  function fill(q) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = ACTIONS.map((a, i) => ({ a, i })).filter(({ a }) => words.every((w) => a[0].toLowerCase().includes(w)));
    $("#palette .list").innerHTML = list.map(({ a, i }, k) => `<div class="item${k === 0 ? " on" : ""}" data-i="${i}"><span>${esc(a[0])}</span><em>${a[1] === "cmd" || a[1] === "preview" ? "command" : a[1] === "pane" ? "settings" : "page"}</em></div>`).join("") || `<div class="none">Nothing matches.</div>`;
  }
  async function run(i) {
    const [, kind, arg] = ACTIONS[i];
    closePalette();
    if (kind === "page") go(arg);
    else if (kind === "pane") {
      go("settings");
      const f = document.querySelector('.page[data-page="settings"] iframe');
      const send = () => f.contentWindow.postMessage({ kmt: "pane", pane: arg }, "*");
      setTimeout(send, 400);
      setTimeout(send, 1200);
    } else if (kind === "tab") {
      const [page, tab] = arg.split(":");
      go(page);
      const f = document.querySelector(`.page[data-page="${page}"] iframe`);
      const send = () => f.contentWindow.postMessage({ kmt: "tab", tab }, "*");
      setTimeout(send, 400);
      setTimeout(send, 1200);
    } else if (kind === "preview") previewHovered();
    else if (kind === "overview") go("analysis", "overview");
    else desk.windowCmd(arg);
  }
  async function previewHovered() {
    const i = await desk.toolsInfo();
    if (i && i.map) go("replay", `preview:${i.map.file}`);
    else go("replay");
  }
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openPalette();
    }
  });
  window.addEventListener("message", (e) => {
    if (!e.data) return;
    if (e.data.kmt === "palette") openPalette();
    if (e.data.kmt === "go") go(e.data.page, e.data.arg);
  });

  async function loadHistory() {
    all = ((await desk.historyAll()) || []).slice().sort((a, b) => a.at - b.at);
    lastAt = all.length ? all[all.length - 1].at : null;
  }
  async function refreshHome() {
    const prev = lastAt;
    await loadHistory();
    showLast();
    showSession();
    followNewPlay(prev);
  }
  // a new play: if the Analysis page was showing the latest play (or nothing yet), show the new one.
  // An older play you opened on purpose stays put, and so does the "All my plays" view
  function followNewPlay(prev) {
    if (!lastAt || lastAt === prev || analysisMode !== "play") return;
    const page = document.querySelector('.page[data-page="analysis"]');
    if (!page) return; // not opened yet: it opens on the last play anyway
    if (analysisAt && analysisAt !== prev) return;
    analysisAt = lastAt;
    frameFor("analysis", `analysis.html?at=${lastAt}`);
  }
  desk.on("historyChanged", refreshHome);
  desk.on("playSaved", (at) => at === lastAt && showLast());
  setInterval(() => document.querySelector('.page.on[data-page="home"]') && showSession(), 60000);

  (async () => {
    desk.getVersion && desk.getVersion().then((v) => ($("#ver").textContent = `v${v}`));
    await loadHistory();
    showHover(await desk.getHoverInfo());
    refreshStatus();
    const q = new URLSearchParams(location.search);
    go(q.get("page") || "home", q.get("arg") || undefined);
  })();
})();
