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
    showName();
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
      const bad = nameProblem($("#rateName").value);
      if (bad) throw new Error(`Difficulty name: ${bad}`);
      for (const [k, id] of [["OD", "#rateOD"], ["HP", "#rateHP"]]) if (odhpVal(id) === undefined) throw new Error(`${k} needs to be "keep" or a number from 0 to 10.`);
      const { items: res, refreshed } = await desk.toolsRate({ file: map && map.file, folder, rates, pitch: $("#pitch").checked, name: $("#rateName").value.trim(), od: odhpVal("#rateOD"), hp: odhpVal("#rateHP") });
      const made = res.filter((r) => !r.skipped).length;
      log(`Made ${made} rate cop${made === 1 ? "y" : "ies"}: ${res.map(fileLine).join(", ")}.${refreshNote(refreshed)}`, "okline");
    })
  );

  // ---------- rate presets ----------
  // built in, plus the ones you save (kept in settings); picking one fills in the rates above
  const BUILTIN = [
    { name: "Slower: 0.8, 0.85, 0.9, 0.95", mode: "list", list: "0.8, 0.85, 0.9, 0.95" },
    { name: "Faster: 1.05–1.3 every 0.05", mode: "range", from: 1.05, to: 1.3, step: 0.05 },
    { name: "Big steps: 1.1–1.5 every 0.1", mode: "range", from: 1.1, to: 1.5, step: 0.1 },
  ];
  let presets = [], settings = null;
  function showPresets(pick) {
    const opt = (v, p) => `<option value="${esc(v)}">${esc(p.name)}</option>`;
    $("#ratePreset").innerHTML = `<option value="">Choose a preset…</option><optgroup label="Built in">${BUILTIN.map((p, i) => opt(`b${i}`, p)).join("")}</optgroup>${presets.length ? `<optgroup label="Saved">${presets.map((p, i) => opt(`u${i}`, p)).join("")}</optgroup>` : ""}`;
    $("#ratePreset").value = pick || "";
    $("#presetDel").hidden = !/^u/.test($("#ratePreset").value);
  }
  const presetAt = (v) => (/^b\d+$/.test(v) ? BUILTIN[+v.slice(1)] : /^u\d+$/.test(v) ? presets[+v.slice(1)] : null);
  $("#ratePreset").addEventListener("change", () => {
    const p = presetAt($("#ratePreset").value);
    $("#presetDel").hidden = !/^u/.test($("#ratePreset").value);
    if (!p) return;
    if (p.mode === "range") {
      $("#rFrom").value = p.from ?? "";
      $("#rTo").value = p.to ?? "";
      $("#rStep").value = p.step ?? "";
    } else $("#rates").value = p.list || "";
    setRateMode(p.mode === "range" ? "range" : "list");
  });
  $("#presetSave").addEventListener("click", () => {
    const name = $("#presetName").value.trim().slice(0, 40);
    if (!name) return log("Type a name for the preset first.", "err"), $("#presetName").focus();
    if (!rateList().length) return log("Fill in some rates first (other than 1x).", "err");
    const p = rateMode === "range" ? { name, mode: "range", from: num("#rFrom"), to: num("#rTo"), step: num("#rStep") > 0 ? num("#rStep") : 0.05 } : { name, mode: "list", list: $("#rates").value.trim() };
    if (p.mode === "range") {
      if (!isFinite(p.from)) p.from = p.to;
      if (!isFinite(p.to)) p.to = p.from;
    }
    const at = presets.findIndex((x) => x.name.toLowerCase() === name.toLowerCase());
    if (at >= 0) presets[at] = p;
    else presets.push(p);
    desk.setSettings({ ratePresets: presets });
    $("#presetName").value = "";
    showPresets(`u${at >= 0 ? at : presets.length - 1}`);
    log(`Saved the preset "${esc(name)}".`, "okline");
  });
  $("#presetDel").addEventListener("click", () => {
    const v = $("#ratePreset").value, p = presetAt(v);
    if (!p || !/^u/.test(v) || !confirm(`Delete the preset "${p.name}"?`)) return;
    presets.splice(+v.slice(1), 1);
    desk.setSettings({ ratePresets: presets });
    showPresets();
  });

  // ---------- rate copy names, OD and HP ----------
  // the same checks as the main process (maptools.checkRateName), so mistakes show while typing
  const FIELDS = ["version", "rate", "bpm", "msd", "pitch"];
  function nameProblem(tpl) {
    const t = String(tpl || "");
    if (!t.trim()) return "The name can't be empty.";
    if (t.length > 120) return "The name is too long.";
    const unknown = (t.match(/\{[^{}]*\}/g) || []).map((x) => x.slice(1, -1)).filter((x) => !FIELDS.includes(x.toLowerCase()));
    if (unknown.length) return `Unknown field {${unknown[0]}}. Use {version}, {rate}, {bpm} or {msd}.`;
    const bad = t.replace(/\{[^{}]*\}/g, "").match(/[<>:"/\\|?*\x00-\x1f{}]/);
    if (bad) return /[\x00-\x1f]/.test(bad[0]) ? "The name has a control character in it." : /[{}]/.test(bad[0]) ? `A lone "${bad[0]}" can't be in the name.` : `"${bad[0]}" can't be in the name (Windows doesn't allow it in file names).`;
    if (!/\{(rate|bpm|msd)\}/i.test(t)) return "Put {rate} or {bpm} in the name, or every copy gets the same name.";
    return null;
  }
  function exampleName(tpl) {
    const r = rateList()[0] || 1.1, v = map ? map.version : "Hard";
    let out = tpl.replace(/\{(\w+)\}/g, (_, k) => {
      k = k.toLowerCase();
      if (k === "version") return v;
      if (k === "rate") return String(r);
      if (k === "bpm") return map && map.bpm ? String(Math.round(map.bpm * r)) : String(Math.round(180 * r));
      if (k === "msd") return "24.50";
      if (k === "pitch") return $("#pitch").checked ? "(pitch)" : "";
      return "";
    });
    if ($("#pitch").checked && !/\{pitch\}/i.test(tpl)) out += " (pitch)";
    return out.replace(/\s+/g, " ").trim();
  }
  let nameTimer = null;
  function showName() {
    const tpl = $("#rateName").value, bad = nameProblem(tpl);
    $("#rateName").classList.toggle("bad", !!bad);
    $("#rateNameHint").classList.toggle("bad", !!bad);
    $("#rateNameHint").textContent = bad || `Like "${exampleName(tpl)}"${/\{msd\}/i.test(tpl) ? " (the MSD is worked out for each copy)" : ""}`;
    clearTimeout(nameTimer);
    if (!bad && settings && settings.rateNameTemplate !== tpl.trim()) nameTimer = setTimeout(() => desk.setSettings({ rateNameTemplate: (settings.rateNameTemplate = tpl.trim()) }), 600);
  }
  $("#rateName").addEventListener("input", showName);
  $("#pitch").addEventListener("change", showName);
  ["#rates", "#rFrom", "#rTo", "#rStep"].forEach((id) => $(id).addEventListener("input", showName));
  // "keep" or empty is null, a number 0-10 is itself, anything else is undefined (wrong)
  function odhpVal(id) {
    const s = String($(id).value).trim().replace(",", ".");
    if (!s || s.toLowerCase() === "keep") return null;
    const n = Number(s);
    return isFinite(n) && n >= 0 && n <= 10 ? n : undefined;
  }
  ["#rateOD", "#rateHP"].forEach((id) => {
    try {
      $(id).value = localStorage.getItem(`kmt${id.slice(1)}`) || "";
    } catch {}
    $(id).addEventListener("input", () => {
      $(id).classList.toggle("bad", odhpVal(id) === undefined);
      try {
        localStorage.setItem(`kmt${id.slice(1)}`, $(id).value.trim());
      } catch {}
    });
  });
  desk.getSettings().then((s) => {
    settings = s || {};
    presets = Array.isArray(settings.ratePresets) ? settings.ratePresets.filter((p) => p && p.name) : [];
    showPresets();
    if (settings.rateNameTemplate && !nameProblem(settings.rateNameTemplate)) $("#rateName").value = settings.rateNameTemplate;
    showName();
  });

  // ---------- converting charts ----------
  $("#doConvert").addEventListener("click", (e) =>
    job(e.target, async () => {
      const files = await desk.toolsPickCharts();
      if (!files.length) return;
      const { items, refreshed, lazer } = await desk.toolsConvert({ files, od: $("#convOD").value });
      const made = items.filter((x) => !x.skipped);
      const lz = lazer && lazer.files.length ? ` Sent ${lazer.files.length} song${lazer.files.length === 1 ? "" : "s"} to osu!lazer to import${lazer.how === "open" ? " (opened the .osz files: osu!lazer wasn't found where it's normally installed)" : ""}. They show up in lazer's song select once it's imported them.` : "";
      log(`Converted ${made.length} chart${made.length === 1 ? "" : "s"}: ${items.map((x) => (x.skipped ? `${esc(fname(x.file))} <span class="hint">(${esc(x.skipped)})</span>` : lazer ? `${esc(fname(x.file))} (${x.keys}K, ${x.notes} notes)` : `${fileLine(x)} (${x.keys}K, ${x.notes} notes)`)).join(", ")}.${lz || refreshNote(refreshed)}`, made.length ? "okline" : "err");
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
  // each entry: a map summary plus its own rate and cut (from/to as m:ss of the song before the rate)
  const mmss = (ms) => {
    const t = Math.max(0, Math.round(ms / 1000));
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
  };
  // "1:23", "1:23.5", "83" -> ms; empty -> null; anything else -> NaN
  function parseTime(v) {
    const s = String(v || "").trim().replace(",", ".");
    if (!s) return null;
    const m = s.match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
    if (!m) return NaN;
    return Math.round(((+m[1] || 0) * 60 + +m[2]) * 1000);
  }
  const rateOf = (m) => {
    const r = parseFloat(String(m.rate || "").replace(",", "."));
    return m.rate === "" || m.rate == null ? 1 : r;
  };
  // the song's length in the marathon (after its cut and rate), or a problem with its boxes
  function entryLen(m) {
    const r = rateOf(m), from = parseTime(m.from), to = parseTime(m.to);
    if (!isFinite(r) || r < 0.25 || r > 4) return { bad: "rate 0.25 to 4" };
    if (Number.isNaN(from) || Number.isNaN(to)) return { bad: "times like 1:30" };
    const a = from || 0, b = to == null ? m.length + 1500 : to;
    if (b <= a + 1000) return { bad: "the end needs to be after the start" };
    return { ms: (b - a) / r };
  }
  const diffText = (m) => (m.diff == null ? "" : m.by === "msd" ? `MSD ${(+m.diff).toFixed(1)}` : m.by === "stars" ? `${(+m.diff).toFixed(2)}★` : `${(+m.diff).toFixed(1)} notes/s`);
  function entryInfo(m) {
    const l = entryLen(m);
    return `${m.keys}K · ${l.bad ? `<span class="bad">${esc(l.bad)}</span>` : mmss(l.ms)}${m.diff != null ? ` · <span class="d">${esc(diffText(m))}</span>` : ""}`;
  }
  function showTotal() {
    const lens = marathon.map(entryLen);
    $("#mVersion").placeholder = `${marathon.length || 5} songs`;
    $("#marTotal") && ($("#marTotal").textContent = marathon.length && lens.every((l) => !l.bad) ? `About ${mmss(lens.reduce((a, l) => a + l.ms, 0))} of music, plus the gaps.` : "");
  }
  function showMarathon() {
    $("#marList").innerHTML =
      marathon
        .map(
          (m, i) => `<li><div class="t">${esc(m.artist)} - ${esc(m.title)} [${esc(m.version)}]<div class="a" data-info="${i}">${entryInfo(m)}</div></div><span class="opts"><label>rate <input data-i="${i}" data-k="rate" type="text" inputmode="decimal" placeholder="1" value="${esc(m.rate || "")}" /></label><label>from <input class="cut" data-i="${i}" data-k="from" type="text" placeholder="0:00" value="${esc(m.from || "")}" /></label><label>to <input class="cut" data-i="${i}" data-k="to" type="text" placeholder="${mmss(m.length + 1500)}" value="${esc(m.to || "")}" /></label></span><button data-up="${i}">↑</button><button data-down="${i}">↓</button><button data-del="${i}">Remove</button></li>`
        )
        .join("") || `<li class="hint">No songs yet.</li>`;
    showTotal();
  }
  $("#marList").addEventListener("input", (e) => {
    const inp = e.target.closest("input[data-k]");
    if (!inp) return;
    const m = marathon[+inp.dataset.i];
    m[inp.dataset.k] = inp.value.trim();
    const r = rateOf(m), from = parseTime(m.from), to = parseTime(m.to);
    const mark = (k, bad) => $(`#marList input[data-i="${inp.dataset.i}"][data-k="${k}"]`).classList.toggle("bad", bad);
    mark("rate", !(r >= 0.25 && r <= 4));
    mark("from", Number.isNaN(from));
    mark("to", Number.isNaN(to) || (to != null && !Number.isNaN(from) && to <= (from || 0) + 1000));
    $(`[data-info="${inp.dataset.i}"]`).innerHTML = entryInfo(m);
    showTotal();
  });
  $("#marList").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const i = +(b.dataset.up ?? b.dataset.down ?? b.dataset.del);
    if (b.dataset.del != null) marathon.splice(i, 1);
    else if (b.dataset.up != null && i > 0) [marathon[i - 1], marathon[i]] = [marathon[i], marathon[i - 1]];
    else if (b.dataset.down != null && i < marathon.length - 1) [marathon[i + 1], marathon[i]] = [marathon[i], marathon[i + 1]];
    showMarathon();
  });
  const entry = (m) => ({ ...m, rate: "", from: "", to: "" });
  $("#marAdd").addEventListener("click", async () => {
    for (const m of (await desk.toolsPickOsu(true)) || []) marathon.push(entry(m));
    showMarathon();
  });
  $("#marAddCur").addEventListener("click", async () => {
    await refresh();
    if (current) marathon.push(entry(current)), showMarathon();
    else log("No map is selected in osu! (is tosu running?)", "err");
  });
  $("#marClear").addEventListener("click", () => {
    if (marathon.length && confirm(`Take all ${marathon.length} songs out of the list?`)) marathon.splice(0), showMarathon();
  });
  // ordering: by the difficulty number the folder gave, by length, or shuffled
  function orderList(list, how) {
    const len = (m) => (entryLen(m).ms != null ? entryLen(m).ms : m.length);
    if (how === "random") {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
    } else if (how === "short" || how === "long") list.sort((a, b) => (how === "short" ? len(a) - len(b) : len(b) - len(a)));
    else list.sort((a, b) => (how === "easy" ? (a.diff ?? 0) - (b.diff ?? 0) : (b.diff ?? 0) - (a.diff ?? 0)));
    return list;
  }
  const BY = { msd: "MSD (from your library)", stars: "star rating (from your library)", nps: "notes per second" };
  $("#marFolder").addEventListener("click", async (e) => {
    if (busy) return;
    if (marathon.length && !confirm(`Replace the ${marathon.length} songs in the list with the maps from a folder?`)) return;
    e.target.disabled = true;
    try {
      const r = await desk.toolsMarathonFolder({ hardestOnly: $("#marHardest").checked, noRates: $("#marNoRates").checked });
      if (!r) return;
      const list = orderList(r.maps.map((m) => ({ ...entry(m), by: r.by })), $("#marOrder").value);
      marathon.splice(0, marathon.length, ...list);
      showMarathon();
      const left = [r.otherKeys ? `${r.otherKeys} with another key count` : "", r.samesong ? `${r.samesong} other difficult${r.samesong === 1 ? "y" : "ies"} of the same songs` : "", r.rates ? `${r.rates} rate cop${r.rates === 1 ? "y" : "ies"}` : "", r.more ? `${r.more} past the first 200` : ""].filter(Boolean);
      log(`Filled the list with ${list.length} ${r.keys}K maps from ${esc(fname(r.folder))}, ordered by ${$("#marOrder").selectedOptions[0].textContent.toLowerCase()}${/easy|hard/.test($("#marOrder").value) ? ` (${BY[r.by]})` : ""}.${left.length ? ` Left out: ${left.join(", ")}.` : ""}`, "okline");
    } catch (err) {
      log(esc(String(err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")), "err");
    } finally {
      e.target.disabled = false;
    }
  });
  // changing the order re-sorts a list that came from a folder (or shuffles it again)
  $("#marOrder").addEventListener("change", () => {
    const how = $("#marOrder").value;
    if (marathon.length < 2 || (/easy|hard/.test(how) && marathon.some((m) => m.diff == null))) return;
    orderList(marathon, how);
    showMarathon();
  });
  $("#mGapUnit").addEventListener("change", () => {
    const beats = $("#mGapUnit").value === "beats";
    $("#mGap").step = beats ? "1" : "0.5";
    if (beats && +$("#mGap").value === 3) $("#mGap").value = 8;
    else if (!beats && +$("#mGap").value === 8) $("#mGap").value = 3;
  });
  $("#doMarathon").addEventListener("click", (e) =>
    job(e.target, async () => {
      if (marathon.length < 2) throw new Error("Add at least two maps.");
      marathon.forEach((m, i) => {
        const l = entryLen(m);
        if (l.bad) throw new Error(`Song ${i + 1} (${m.title}): ${l.bad}.`);
      });
      const songs = marathon.map((m) => ({ file: m.file, rate: rateOf(m), from: parseTime(m.from), to: parseTime(m.to) }));
      const { items: res, refreshed } = await desk.toolsMarathon({ songs, gap: +$("#mGap").value || 0, gapUnit: $("#mGapUnit").value === "beats" ? "beats" : "s", pitch: $("#mPitch").checked, title: $("#mTitle").value.trim(), artist: $("#mArtist").value.trim(), creator: $("#mCreator").value.trim(), version: $("#mVersion").value.trim(), od: $("#mOD").value, hp: $("#mHP").value });
      log(`Made a ${mmss(res[0].ms)} marathon of ${res[0].songs} songs: ${fileLine(res[0])}.${refreshNote(refreshed)}`, "okline");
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
