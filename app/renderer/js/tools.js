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
      if (b.dataset.tab === "mods") showBgBackups();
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
  const packName = () => {
    const pack = $("#packName").value.trim() || "Practice";
    try {
      localStorage.setItem("kmtPack", pack);
    } catch {}
    return pack;
  };
  let packLabel = true;
  try {
    packLabel = localStorage.getItem("kmtPackLabel") !== "0";
  } catch {}
  $("#packLabel").checked = packLabel;
  $("#packLabel").addEventListener("change", () => {
    try {
      localStorage.setItem("kmtPackLabel", $("#packLabel").checked ? "1" : "0");
    } catch {}
  });
  function packLog(pack, items, refreshed) {
    const made = items.filter((x) => !x.skipped).length;
    log(`Added ${made} map${made === 1 ? "" : "s"} to "${esc(pack)}": ${items.map(fileLine).join(", ")}.${refreshNote(refreshed)}`, made ? "okline" : "err");
  }
  $("#doPack").addEventListener("click", (e) =>
    job(e.target, async () => {
      needMap();
      const pack = packName();
      const { items, refreshed } = await desk.toolsPack({ file: map.file, pack, label: $("#packLabel").checked });
      log(`${items[0].skipped ? "Already in" : "Added to"} "${esc(pack)}": ${fileLine(items[0])}.${refreshNote(refreshed)}`, "okline");
      showPacks();
    })
  );
  // the queue: maps gathered one by one, then copied into the pack together
  const packQueue = [];
  function showPackQueue() {
    $("#packQueue").innerHTML =
      packQueue
        .map((m, i) => `<li><div class="t">${esc(m.artist)} - ${esc(m.title)} [${esc(m.version)}]<div class="a">${m.keys}K · ${Math.round(m.length / 1000)}s</div></div><button data-up="${i}">↑</button><button data-down="${i}">↓</button><button data-del="${i}">Remove</button></li>`)
        .join("") || `<li class="hint">Nothing queued yet.</li>`;
    $("#doPackQueue").textContent = packQueue.length ? `Make the pack (${packQueue.length})` : "Make the pack";
  }
  $("#packQueue").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const i = +(b.dataset.up ?? b.dataset.down ?? b.dataset.del);
    if (b.dataset.del != null) packQueue.splice(i, 1);
    else if (b.dataset.up != null && i > 0) [packQueue[i - 1], packQueue[i]] = [packQueue[i], packQueue[i - 1]];
    else if (b.dataset.down != null && i < packQueue.length - 1) [packQueue[i + 1], packQueue[i]] = [packQueue[i], packQueue[i + 1]];
    showPackQueue();
  });
  $("#packQueueAdd").addEventListener("click", async () => {
    await refresh();
    if (!current) return log("Hover a map in osu!'s song select first.", "err");
    if (current.mode !== 3) return log("That isn't an osu!mania map.", "err");
    if (packQueue.some((m) => m.file === current.file)) return log(`Already in the queue: ${esc(current.title)} [${esc(current.version)}]`, "err");
    packQueue.push(current);
    showPackQueue();
  });
  $("#packQueueClear").addEventListener("click", () => {
    packQueue.length = 0;
    showPackQueue();
  });
  $("#doPackQueue").addEventListener("click", (e) =>
    job(e.target, async () => {
      if (!packQueue.length) throw new Error("Add some maps to the queue first.");
      const pack = packName();
      const { items, refreshed } = await desk.toolsPack({ files: packQueue.map((m) => m.file), pack, label: $("#packLabel").checked });
      packLog(pack, items, refreshed);
      packQueue.length = 0;
      showPackQueue();
      showPacks();
    })
  );
  // .osz export: the pack named above, the hovered map's song, or any folder
  async function exportOsz(folder) {
    const r = await desk.toolsExportOsz({ folder });
    if (r) log(`Saved ${fileLine(r)} (${r.files} files, ${(r.bytes / 1048576).toFixed(1)} MB).`, "okline");
  }
  $("#doOszPack").addEventListener("click", (e) =>
    job(e.target, async () => {
      const pack = $("#packName").value.trim() || "Practice";
      const i = await desk.toolsInfo();
      if (!i.songs) throw new Error("Hover a map in osu! first, so the app knows where your Songs folder is.");
      const safe = `KMT Practice - ${pack}`.replace(/[<>:"/\\|?*\x00-\x1f]/g, "").replace(/\s+/g, " ").trim();
      await exportOsz(`${i.songs.replace(/[\\/]+$/, "")}${i.songs.includes("\\") ? "\\" : "/"}${safe}`);
    })
  );
  $("#doOszSong").addEventListener("click", (e) =>
    job(e.target, async () => {
      needMap();
      await exportOsz(map.file.replace(/[\\/][^\\/]+$/, ""));
    })
  );
  $("#doOszPick").addEventListener("click", (e) =>
    job(e.target, async () => {
      const f = await desk.toolsPickSongFolder("Choose a song or pack folder to export");
      if (f) await exportOsz(f);
    })
  );
  showPackQueue();

  // ---------- LN and backgrounds ----------
  // a folder choice for these two cards: a song folder, or a folder of songs
  async function pickModsFolder(name, label) {
    $(label).textContent = "";
    const f = await desk.modsPickFolder();
    if (!f || !f.maps) {
      if (f) log("No maps in that folder.", "err");
      document.querySelector(`input[name=${name}][value=one]`).checked = true;
      return null;
    }
    $(label).textContent = `${f.folder.split(/[\\/]/).pop()} · ${f.songs} song${f.songs === 1 ? "" : "s"}, ${f.maps} difficult${f.maps === 1 ? "y" : "ies"}`;
    return f.folder;
  }
  let lnFolder = null, bgFolder = null, bgPicture = null;
  document.querySelectorAll("input[name=lnWhat]").forEach((r) =>
    r.addEventListener("change", async () => {
      $("#lnFolder").textContent = "";
      if (r.value === "folder" && r.checked) lnFolder = await pickModsFolder("lnWhat", "#lnFolder");
    })
  );
  document.querySelectorAll("input[name=lnKind]").forEach((r) => r.addEventListener("change", () => ($("#lnGapRow").hidden = document.querySelector("input[name=lnKind]:checked").value !== "full")));
  $("#doLN").addEventListener("click", (e) =>
    job(e.target, async () => {
      const kind = document.querySelector("input[name=lnKind]:checked").value;
      const what = document.querySelector("input[name=lnWhat]:checked").value;
      if (what === "folder" && !lnFolder) throw new Error("Choose a folder first.");
      if (what === "one") needMap();
      const { items, refreshed } = await desk.modsLN({ file: what === "one" ? map.file : null, folder: what === "folder" ? lnFolder : null, kind, gapBeat: +$("#lnGap").value, minGap: Math.max(0, +$("#lnMin").value || 0) });
      const made = items.filter((x) => !x.skipped);
      if (!items.length) throw new Error("Nothing to do: those maps are already Full LN or No LN copies.");
      const shown = items.slice(0, 30).map((x) => (x.skipped ? fileLine(x) : kind === "full" ? `${fileLine(x)} (${x.lns} of ${x.notes} notes long)` : `${fileLine(x)} (${x.notes} notes)`)).join(", ");
      log(`Made ${made.length} ${kind === "full" ? "Full LN" : "No LN"} cop${made.length === 1 ? "y" : "ies"}: ${shown}${items.length > 30 ? ` and ${items.length - 30} more` : ""}.${refreshNote(refreshed)}`, made.length ? "okline" : "err");
    })
  );
  function bgHowShown() {
    const how = document.querySelector("input[name=bgHow]:checked").value;
    $("#bgBlurRow").hidden = how !== "blur";
    $("#bgPicRow").hidden = how !== "picture";
    $("#bgBlurV").textContent = +$("#bgBlur").value ? $("#bgBlur").value : "none";
    $("#bgDimV").textContent = `${$("#bgDim").value}%`;
  }
  document.querySelectorAll("input[name=bgHow]").forEach((r) => r.addEventListener("change", bgHowShown));
  ["#bgBlur", "#bgDim"].forEach((id) => $(id).addEventListener("input", bgHowShown));
  bgHowShown();
  $("#bgPickPic").addEventListener("click", async () => {
    const f = await desk.bgPickImage();
    if (f) (bgPicture = f), ($("#bgPic").textContent = fname(f));
  });
  document.querySelectorAll("input[name=bgWhat]").forEach((r) =>
    r.addEventListener("change", async () => {
      $("#bgFolder").textContent = "";
      if (r.value === "folder" && r.checked) bgFolder = await pickModsFolder("bgWhat", "#bgFolder");
    })
  );
  const howText = (x) => (x.how === "color" ? `plain colour ${esc(x.color || "")}` : x.how === "blur" ? "blurred / darker" : `picture ${esc(x.picture || "")}`);
  async function showBgBackups() {
    const b = await desk.bgBackups();
    $("#bgBackups").innerHTML =
      b
        .map((x) => `<div><span>${new Date(x.at).toLocaleString()}</span><span>${x.songs} song${x.songs === 1 ? "" : "s"}: ${howText(x)}${x.apply === "file" ? ", picture replaced" : ""}</span>${x.restored ? `<span>(restored)</span>` : `<button data-bgrestore="${esc(x.id)}">Restore</button>`}</div>`)
        .join("") || `<div>No changes made yet.</div>`;
  }
  $("#bgBackups").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-bgrestore]");
    if (!b || !confirm("Put these backgrounds back the way they were before that change?")) return;
    const r = await desk.bgRestore(b.dataset.bgrestore);
    log(`Restored ${r.restored} file${r.restored === 1 ? "" : "s"}.${refreshNote(r.refreshed)}`, "okline");
    showBgBackups();
  });
  $("#doBg").addEventListener("click", (e) =>
    job(e.target, async () => {
      const how = document.querySelector("input[name=bgHow]:checked").value;
      const what = document.querySelector("input[name=bgWhat]:checked").value;
      const apply = document.querySelector("input[name=bgApply]:checked").value;
      if (what === "folder" && !bgFolder) throw new Error("Choose a folder first.");
      if (what === "one") needMap();
      if (how === "picture" && !bgPicture) throw new Error("Choose a picture first.");
      if (how === "blur" && !+$("#bgBlur").value && !+$("#bgDim").value) throw new Error("Set some blur or darkness first.");
      const r = await desk.bgApply({ file: what === "one" ? map.file : null, folder: what === "folder" ? bgFolder : null, how, color: $("#bgColor").value, blur: +$("#bgBlur").value, dim: +$("#bgDim").value, picture: bgPicture, apply });
      const done = r.items.filter((x) => !x.skipped);
      log(`Changed the background of ${done.length} song${done.length === 1 ? "" : "s"}: ${r.items.slice(0, 30).map(fileLine).join(", ")}${r.items.length > 30 ? ` and ${r.items.length - 30} more` : ""}. Backup kept.${refreshNote(r.refreshed)}`, done.length ? "okline" : "err");
      showBgBackups();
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
