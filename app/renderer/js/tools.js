// The map tools window: rate copies, splitting, marathons and batch metadata edits.
// The file work happens in the main process (maptools.js); this page only gathers the choices.
(() => {
  if (window.top !== window) document.documentElement.classList.add("in-hub");
  const $ = (s) => document.querySelector(s);
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const desk = window.desk;
  let map = null, ffmpeg = null, current = null, busy = false;
  const marathon = [];
  let metaRows = [], metaSel = new Set();

  // ---------- tabs ----------
  document.querySelectorAll("#tabs button").forEach((b) =>
    b.addEventListener("click", () => {
      document.querySelectorAll("#tabs button").forEach((x) => x.classList.toggle("on", x === b));
      document.querySelectorAll(".tab").forEach((s) => s.classList.toggle("on", s.id === b.dataset.tab));
      $("#mapCard").hidden = b.dataset.tab === "marathon" || b.dataset.tab === "meta";
      if (b.dataset.tab === "pack") showPacks();
      if (b.dataset.tab === "meta") showBackups();
    })
  );

  // the hub can open a tab
  window.addEventListener("message", (e) => {
    const b = e.data && e.data.kmt === "tab" && document.querySelector(`#tabs [data-tab="${e.data.tab}"]`);
    if (b) b.click();
  });

  // ---------- log ----------
  const fname = (f) => String(f).split(/[\\/]/).pop();
  function log(html, cls) {
    $("#logCard").hidden = false;
    const d = document.createElement("div");
    if (cls) d.className = cls;
    d.innerHTML = html;
    $("#log").prepend(d);
  }
  // what happened with osu!'s song list after making maps
  function refreshNote(r) {
    if (r === "ok") return " Added to osu!: the song list was refreshed.";
    if (r === "off") return " Press F5 in osu!'s song select to see them.";
    if (r === "not-song-select") return " Go to song select and press F5 to see them (osu! wasn't in song select).";
    if (r === "no-osu") return " osu! isn't running; they'll be there next time it starts.";
    if (r == null) return "";
    return " Press F5 in osu!'s song select to see them.";
  }
  function fileLine(r) {
    const a = `<a data-show="${esc(r.file)}">${esc(fname(r.file))}</a>`;
    return r.skipped ? `${a} <span class="hint">(${esc(r.skipped)})</span>` : a;
  }
  document.addEventListener("click", (e) => {
    const a = e.target.closest("[data-show]");
    if (a) desk.showInFolder(a.dataset.show);
  });
  function progress(p) {
    $("#prog").hidden = p == null;
    $("#progFill").style.width = `${Math.round((p || 0) * 100)}%`;
  }
  desk.on("toolsProgress", (m) => {
    if (m.phase === "rate") progress((m.i + (m.f || 0)) / m.n);
    else if (m.phase === "split") progress(m.i / m.n);
    else if (m.phase === "marathon") progress(m.f || 0);
  });
  async function job(button, fn) {
    if (busy) return;
    busy = true;
    document.querySelectorAll("button.go").forEach((b) => (b.disabled = true));
    const old = button.textContent;
    button.textContent = "Working…";
    progress(0);
    try {
      await fn();
    } catch (e) {
      log(esc(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")), "err");
    } finally {
      busy = false;
      progress(null);
      button.textContent = old;
      document.querySelectorAll("button.go").forEach((b) => (b.disabled = false));
    }
  }

  // ---------- the map and FFmpeg ----------
  // the map hovered in osu!'s song select (from tosu), followed live
  function showMap() {
    $("#mapName").innerHTML = map
      ? `${esc(map.artist)} - ${esc(map.title)} <span class="v">[${esc(map.version)}]</span> <span class="a">${map.keys}K${map.mode !== 3 ? " · not osu!mania" : ""}${map.audioExists ? "" : " · audio missing"}</span>`
      : `<span class="a">Hover a map in osu!'s song select (tosu needs to be running).</span>`;
  }
  function showFfmpeg() {
    $("#ffState").hidden = !!ffmpeg;
    $("#ffState").textContent = ffmpeg ? "" : "FFmpeg is missing from this install";
  }
  async function refresh() {
    const i = await desk.toolsInfo();
    current = map = i.map;
    ffmpeg = i.ffmpeg;
    showMap();
    showFfmpeg();
  }
  const needMap = () => {
    if (!map) throw new Error("Hover a map in osu!'s song select first.");
    if (map.mode !== 3) throw new Error("That isn't an osu!mania map.");
  };

  // ---------- rates ----------
  // either a typed list ("1.1, 1.2") or a range (from, to, every); only the one picked counts
  let rateMode = "list";
  try {
    if (localStorage.getItem("kmtRateMode") === "range") rateMode = "range";
  } catch {}
  function setRateMode(m) {
    rateMode = m;
    for (const b of document.querySelectorAll("#rateMode button")) b.classList.toggle("on", b.dataset.m === m);
    $("#rateListRow").hidden = m !== "list";
    $("#rateRangeRow").hidden = m !== "range";
    try {
      localStorage.setItem("kmtRateMode", m);
    } catch {}
    showRates();
  }
  $("#rateMode").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-m]");
    if (b) setRateMode(b.dataset.m);
  });
  const num = (id) => parseFloat(String($(id).value).replace(",", "."));
  function rateList() {
    const out = new Set();
    const add = (r) => isFinite(r) && out.add(Math.round(r * 1000) / 1000);
    if (rateMode === "list") {
      for (const x of $("#rates").value.split(/[,;\s]+/)) add(parseFloat(x));
    } else {
      let a = num("#rFrom"), b = num("#rTo");
      const st = num("#rStep") > 0 ? num("#rStep") : 0.05;
      // just one end filled in: that one rate
      if (!isFinite(a)) a = b;
      if (!isFinite(b)) b = a;
      if (isFinite(a)) {
        if (a > b) [a, b] = [b, a]; // "from 0.9 to 0.8" is the same as 0.8 to 0.9
        for (let r = a, n = 0; r <= b + 1e-9 && n < 128; r = a + ++n * st) add(r);
      }
    }
    return [...out].filter((r) => r >= 0.25 && r <= 4 && r !== 1).sort((x, y) => x - y).slice(0, 128);
  }
  const showRates = () => ($("#rateChips").innerHTML = rateList().map((r) => `<span>${r}x</span>`).join("") || `<span class="hint">${rateMode === "list" ? "Type at least one rate, like 1.1" : "Fill in from and to, like 0.8 to 0.9"}</span>`);
  ["#rates", "#rFrom", "#rTo", "#rStep"].forEach((id) => $(id).addEventListener("input", showRates));
  setRateMode(rateMode);
  // what to rate: this difficulty, the whole song, or a folder you choose
  let rateFolder = null;
  document.querySelectorAll("input[name=rateWhat]").forEach((r) =>
    r.addEventListener("change", async () => {
      $("#rateFolder").textContent = "";
      if (r.value === "folder" && r.checked) {
        const f = await desk.toolsPickFolder();
        if (!f) {
          document.querySelector("input[name=rateWhat][value=one]").checked = true;
          return;
        }
        rateFolder = f.folder;
        $("#rateFolder").textContent = `${f.folder.split(/[\\/]/).pop()} · ${f.maps} difficult${f.maps === 1 ? "y" : "ies"}`;
      }
    })
  );
  $("#doRate").addEventListener("click", (e) =>
    job(e.target, async () => {
      const what = document.querySelector("input[name=rateWhat]:checked").value;
      if (what !== "folder") needMap();
      const rates = rateList();
      if (!rates.length) throw new Error(rateMode === "list" ? "Type at least one rate other than 1x, like 1.1, 1.2." : "Fill in the range, like from 0.8 to 0.9 (1x on its own doesn't count).");
      const folder = what === "folder" ? rateFolder : what === "song" ? map.file.replace(/[\\/][^\\/]+$/, "") : null;
      if (what === "folder" && !folder) throw new Error("Choose a folder first.");
      const { items: res, refreshed } = await desk.toolsRate({ file: map && map.file, folder, rates, pitch: $("#pitch").checked });
      const made = res.filter((r) => !r.skipped).length;
      log(`Made ${made} rate cop${made === 1 ? "y" : "ies"}: ${res.map(fileLine).join(", ")}.${refreshNote(refreshed)}`, "okline");
    })
  );

  // ---------- converting charts ----------
  $("#doConvert").addEventListener("click", (e) =>
    job(e.target, async () => {
      const files = await desk.toolsPickCharts();
      if (!files.length) return;
      const { items, refreshed } = await desk.toolsConvert({ files, od: $("#convOD").value });
      const made = items.filter((x) => !x.skipped);
      log(`Converted ${made.length} chart${made.length === 1 ? "" : "s"}: ${items.map((x) => (x.skipped ? `${esc(fname(x.file))} <span class="hint">(${esc(x.skipped)})</span>` : `${fileLine(x)} (${x.keys}K, ${x.notes} notes)`)).join(", ")}.${refreshNote(refreshed)}`, made.length ? "okline" : "err");
    })
  );
  $("#mapCard") && document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => ($("#mapCard").hidden = ["marathon", "meta", "convert"].includes(b.dataset.tab))));

  // ---------- practice packs ----------
  async function showPacks() {
    const p = await desk.toolsPacks();
    $("#packList").innerHTML = p.map((x) => `<option value="${esc(x.name)}"></option>`).join("");
    $("#packs").textContent = p.length ? `Your packs: ${p.map((x) => `${x.name} (${x.maps})`).join(", ")}` : "";
    try {
      if (!$("#packName").value) $("#packName").value = localStorage.getItem("kmtPack") || "";
    } catch {}
  }
  $("#doPack").addEventListener("click", (e) =>
    job(e.target, async () => {
      needMap();
      const pack = $("#packName").value.trim() || "Practice";
      try {
        localStorage.setItem("kmtPack", pack);
      } catch {}
      const { items, refreshed } = await desk.toolsPack({ file: map.file, pack });
      log(`${items[0].skipped ? "Already in" : "Added to"} "${esc(pack)}": ${fileLine(items[0])}.${refreshNote(refreshed)}`, "okline");
      showPacks();
    })
  );

  // ---------- split ----------
  $("#doSplit").addEventListener("click", (e) =>
    job(e.target, async () => {
      needMap();
      const mode = document.querySelector("input[name=splitMode]:checked").value;
      const { items: res, refreshed } = await desk.toolsSplit({ file: map.file, mode, minGap: (+$("#minGap").value || 4) * 1000 });
      log(`Split into ${res.length} parts: ${res.map((r) => `${fileLine(r)}${r.notes ? ` (${r.notes} notes)` : ""}`).join(", ")}.${refreshNote(refreshed)}`, "okline");
    })
  );

  // ---------- marathon ----------
  function showMarathon() {
    $("#marList").innerHTML =
      marathon
        .map(
          (m, i) => `<li><div class="t">${esc(m.artist)} - ${esc(m.title)} [${esc(m.version)}]<div class="a">${m.keys}K · ${Math.round(m.length / 1000)}s</div></div><button data-up="${i}">↑</button><button data-down="${i}">↓</button><button data-del="${i}">Remove</button></li>`
        )
        .join("") || `<li class="hint">No songs yet.</li>`;
    $("#mVersion").placeholder = `${marathon.length || 5} songs`;
  }
  $("#marList").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const i = +(b.dataset.up ?? b.dataset.down ?? b.dataset.del);
    if (b.dataset.del != null) marathon.splice(i, 1);
    else if (b.dataset.up != null && i > 0) [marathon[i - 1], marathon[i]] = [marathon[i], marathon[i - 1]];
    else if (b.dataset.down != null && i < marathon.length - 1) [marathon[i + 1], marathon[i]] = [marathon[i], marathon[i + 1]];
    showMarathon();
  });
  $("#marAdd").addEventListener("click", async () => {
    for (const m of (await desk.toolsPickOsu(true)) || []) marathon.push(m);
    showMarathon();
  });
  $("#marAddCur").addEventListener("click", async () => {
    await refresh();
    if (current) marathon.push(current), showMarathon();
    else log("No map is selected in osu! (is tosu running?)", "err");
  });
  $("#doMarathon").addEventListener("click", (e) =>
    job(e.target, async () => {
      if (marathon.length < 2) throw new Error("Add at least two maps.");
      const { items: res, refreshed } = await desk.toolsMarathon({ files: marathon.map((m) => m.file), gap: (+$("#mGap").value || 0) * 1000, title: $("#mTitle").value.trim(), artist: $("#mArtist").value.trim(), creator: $("#mCreator").value.trim(), version: $("#mVersion").value.trim(), od: $("#mOD").value, hp: $("#mHP").value });
      log(`Made a ${res[0].minutes}-minute marathon of ${res[0].songs} songs: ${fileLine(res[0])}.${refreshNote(refreshed)}`, "okline");
    })
  );

  // ---------- metadata ----------
  function shownMeta() {
    const q = $("#metaQ").value.trim().toLowerCase();
    return q ? metaRows.filter((r) => `${r.artist} ${r.title} ${r.creator} ${r.version} ${r.tags}`.toLowerCase().includes(q)) : metaRows;
  }
  function showMeta() {
    const rows = shownMeta();
    $("#metaTable tbody").innerHTML = rows
      .slice(0, 1500)
      .map((r) => `<tr><td><input type="checkbox" data-f="${esc(r.file)}" ${metaSel.has(r.file) ? "checked" : ""}/></td><td class="map">${esc(r.artist)} - ${esc(r.title)}</td><td>${esc(r.version)}</td><td>${esc(r.creator)}</td><td>${r.mode === 3 ? r.keys + "K" : "–"}</td><td>${isFinite(r.od) ? r.od : ""}</td><td>${isFinite(r.hp) ? r.hp : ""}</td></tr>`)
      .join("");
    $("#metaCount").textContent = `${metaSel.size} chosen of ${metaRows.length}`;
    $("#metaAll").checked = rows.length > 0 && rows.every((r) => metaSel.has(r.file));
  }
  $("#metaTable").addEventListener("change", (e) => {
    const f = e.target.dataset.f;
    if (!f) return;
    if (e.target.checked) metaSel.add(f);
    else metaSel.delete(f);
    showMeta();
  });
  $("#metaAll").addEventListener("change", (e) => {
    for (const r of shownMeta()) e.target.checked ? metaSel.add(r.file) : metaSel.delete(r.file);
    showMeta();
  });
  $("#metaQ").addEventListener("input", showMeta);
  $("#metaPick").addEventListener("click", async () => {
    const f = await desk.metaPickFolder();
    if (!f) return;
    $("#metaFolder").textContent = `Reading ${f}…`;
    metaRows = await desk.metaScan(f);
    metaSel = new Set();
    $("#metaFolder").textContent = `${f} · ${metaRows.length} maps${metaRows.length >= 3000 ? " (first 3000)" : ""}`;
    showMeta();
  });
  async function showBackups() {
    const b = await desk.metaBackups();
    $("#backups").innerHTML =
      b
        .map((x) => `<div><span>${new Date(x.at).toLocaleString()}</span><span>${x.files} file${x.files === 1 ? "" : "s"}: ${esc(Object.entries(x.changes).filter(([, v]) => v !== "" && v != null).map(([k, v]) => `${k} → ${v}`).join(", "))}</span>${x.restored ? `<span>(restored)</span>` : `<button data-restore="${esc(x.id)}">Restore</button>`}</div>`)
        .join("") || `<div>No changes made yet.</div>`;
  }
  $("#backups").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-restore]");
    if (!b || !confirm("Put these maps back the way they were before that change?")) return;
    const r = await desk.metaRestore(b.dataset.restore);
    log(`Restored ${r.restored} map${r.restored === 1 ? "" : "s"}.`, "okline");
    showBackups();
  });
  $("#doMeta").addEventListener("click", (e) =>
    job(e.target, async () => {
      const changes = {};
      document.querySelectorAll("[data-meta]").forEach((i) => {
        if (i.value.trim() !== "") changes[i.dataset.meta] = i.value.trim();
      });
      if (!metaSel.size) throw new Error("Choose some maps first.");
      if (!Object.keys(changes).length) throw new Error("Fill in at least one field to change.");
      if (!confirm(`Change ${metaSel.size} map${metaSel.size === 1 ? "" : "s"}? They're backed up first, and you can restore them below.`)) return;
      const r = await desk.metaApply({ files: [...metaSel], changes });
      log(`Changed ${r.changed} map${r.changed === 1 ? "" : "s"} (backup kept).${refreshNote(r.refreshed)}`, "okline");
      const folder = ($("#metaFolder").textContent.split(" · ")[0] || "").trim();
      if (folder) (metaRows = await desk.metaScan(folder)), showMeta();
      showBackups();
    })
  );

  showRates();
  showMarathon();
  refresh();
  setInterval(() => !busy && refresh(), 1000);
})();
