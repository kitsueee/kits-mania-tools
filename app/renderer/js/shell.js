// The app around the display: map background, toolbar, settings panel, tosu status.
(() => {
  "use strict";
  const desk = window.desk || fakeDesk();
  const settingsOnly = new URLSearchParams(location.search).has("settingsOnly");
  if (settingsOnly) document.body.classList.add("settings-only");
  // inside the hub, the hub has the title and there's nothing to close
  if (new URLSearchParams(location.search).has("hub")) document.body.classList.add("in-hub");
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  let settings = {};
  let tosu = { code: "checking", label: "tosu: checking…" };

  // ---------- background ----------
  const imgs = $$("#bg img");
  let front = 0;
  let lastBg = null;
  function setBackground(url) {
    if (url === lastBg) return;
    lastBg = url;
    if (!url) {
      imgs.forEach((i) => i.classList.remove("on"));
      return;
    }
    const next = imgs[1 - front];
    next.onload = () => {
      if (lastBg !== url) return;
      next.classList.add("on");
      const old = imgs[front];
      old.classList.remove("on");
      front = 1 - front;
      // let go of the old picture once it has faded out
      setTimeout(() => {
        if (old !== imgs[front] && !old.classList.contains("on")) old.removeAttribute("src");
      }, 900);
    };
    next.onerror = () => {
      if (lastBg === url) imgs.forEach((i) => i.classList.remove("on"));
    };
    next.src = url;
  }
  window.MFShell = {
    onMap(cs, host) {
      const demoBg = new URLSearchParams(location.search).get("demoBg");
      if (cs === "demo") return setBackground(demoBg || null);
      setBackground(`http://${host}/files/beatmap/background?cs=${encodeURIComponent(cs)}`);
    },
  };

  function applyLook() {
    const root = document.documentElement;
    const overlay = settings.mode === "overlay" && !settingsOnly;
    document.body.classList.toggle("overlay", overlay);
    document.body.classList.toggle("nobg", !settings.bgShow);
    root.style.setProperty("--bg-dim", (settings.bgDim ?? 65) / 100);
    root.style.setProperty("--blur", `${settings.bgBlur ?? 10}px`);
    root.style.setProperty("--frame-alpha", overlay ? (settings.overlayOpacity ?? 85) / 100 : 1);
  }

  // ---------- settings panel ----------
  function fillForm() {
    for (const el of $$("#settings [data-key]")) {
      const k = el.dataset.key;
      const v = settings[k];
      if (el.classList.contains("seg")) {
        el.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.val === v));
      } else if (el.type === "checkbox") el.checked = !!v;
      else if (el.type === "range") {
        el.value = v;
        showRange(el);
      } else if (document.activeElement !== el) el.value = v ?? "";
    }
    $("#tosuPath").textContent = settings.tosuPath || "Not set";
    if ($("#deafenKeyShow") && !recordingKey) $("#deafenKeyShow").textContent = settings.deafenKey || "Not set";
    buildTags();
    const ta = $("#tpl");
    if (ta && document.activeElement !== ta) ta.value = settings.discordTemplate || window.MF.defaultTemplate;
    tplPreview();
  }

  // auto deafen's key combo: the next combo pressed (with Ctrl, Alt or Shift) is saved
  let recordingKey = false;
  const KEY_NAMES = { " ": "Space", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", PageUp: "PageUp", PageDown: "PageDown", Pause: "Pause", ScrollLock: "ScrollLock", Insert: "Insert", Delete: "Delete", Home: "Home", End: "End" };
  function recordDeafenKey() {
    const show = $("#deafenKeyShow");
    recordingKey = true;
    show.textContent = "Press the combo now (Esc to cancel)…";
    const on = async (e) => {
      if (["Control", "Alt", "Shift", "Meta"].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      window.removeEventListener("keydown", on, true);
      recordingKey = false;
      if (e.key === "Escape") return (show.textContent = settings.deafenKey);
      let k = KEY_NAMES[e.key] || (/^F\d{1,2}$/.test(e.key) ? e.key : /^Numpad\d$/.test(e.code) ? e.code.replace("Numpad", "Numpad") : /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : /^Digit\d$/.test(e.code) ? e.code.slice(5) : null);
      const combo = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", k].filter(Boolean).join("+");
      if (!k || !(await desk.deafenKeyOk(combo))) {
        show.textContent = `${combo || e.key} can't be used: hold Ctrl, Alt or Shift and press a letter, number, F-key, or End/Home/Insert/Pause…`;
        return setTimeout(() => (show.textContent = settings.deafenKey), 4000);
      }
      set({ deafenKey: combo });
      show.textContent = combo;
    };
    window.addEventListener("keydown", on, true);
  }

  // the Discord message editor: insert fields where the cursor is, preview as you type
  const TAGS = [
    ["title", "Song title"], ["artist", "Artist"], ["diff", "Difficulty"], ["mapper", "Mapper"], ["keys", "Keys"], ["mods", "Mods"], ["rate", "Rate"],
    ["player", "Player"], ["acc", "Accuracy"], ["grade", "Grade"], ["pp", "pp"], ["fc", "pp if FC"], ["ss", "SS pp"], ["stars", "Stars"], ["style", "Playstyle (Jumps, Streams, Tech…; the skill on mania maps)"], ["lns", "Long note count"], ["lnratio", "Long note percentage"], ["lnrelease", "LN release timing"], ["lnleft", "LN release, left hand"], ["lnright", "LN release, right hand"], ["lnfingers", "LN release per finger"], ["pauses", "Pauses (count and time)"], ["loved", "♥ Loved, on loved maps"], ["status", "Map status (ranked, loved…)"], ["cleared", "✅ CLEARED on a dan clear"], ["multi", "Multiplayer place and the others"], ["patterns", "Accuracy per pattern (streams, jumpstream, handstream, jacks, chordjacks, LN)"], ["pb", "🏆 New PB (+x%) when you beat your best"], ["url", "Link to the map's osu! page"],
    ["dan", "Dan"], ["msd", "MSD"], ["judgements", "All judgements"], ["marv", "MARV"], ["perf", "PERF"], ["great", "GREAT"], ["good", "GOOD"],
    ["bad", "BAD"], ["miss", "MISS"], ["ratio", "MARV:PERF"], ["left", "Left hand"], ["right", "Right hand"],
    ["ping", "Ping the people set below"], ["datetime", "Date and time"], ["date", "Date"], ["time", "Time"], ["ago", "Time ago"],
  ];
  function buildTags() {
    const box = $("#tplTags");
    if (!box || box.childElementCount) return;
    box.innerHTML = TAGS.map(([k, label]) => `<button data-tag="${k}" title="${label}">{${k}}</button>`).join("");
  }
  function tplPreview() {
    const ta = $("#tpl");
    if (!ta) return;
    // Discord turns <t:…> into a date in the reader's time zone; show that here too
    const shown = (window.MF.discordPreview(ta.value) || "(empty message)").replace(/<@&(\d+)>/g, "@role").replace(/<@!?(\d+)>/g, (all, id) => (id === "123456789012345678" ? "@someone" : `@user ${id.slice(-4)}`)).replace(/<t:(\d+):([FDtR])>/g, (all, sec, style) => {
      const d = new Date(+sec * 1000);
      if (style === "R") return "just now";
      if (style === "t") return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
      if (style === "D") return d.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
      return d.toLocaleString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
    });
    $("#tplPreview").textContent = shown;
  }
  let tplTimer = 0;
  function tplSave() {
    clearTimeout(tplTimer);
    tplTimer = setTimeout(() => {
      const v = $("#tpl").value;
      set({ discordTemplate: v.trim() ? v : "" });
    }, 400);
  }

  function showRange(el) {
    const out = el.parentElement.querySelector("output");
    if (out) out.textContent = `${el.value}%`;
    if (el.dataset.key === "bgBlur" || el.dataset.key === "igMargin") out.textContent = `${el.value}px`;
  }

  function set(patch) {
    Object.assign(settings, patch);
    desk.setSettings(patch);
    window.MF.applySettings(settings);
    applyLook();
  }

  $("#settings").addEventListener("input", (e) => {
    const el = e.target;
    if (el.id === "tpl") {
      tplPreview();
      return tplSave();
    }
    const k = el.dataset && el.dataset.key;
    if (!k) return;
    if (el.type === "checkbox") set({ [k]: el.checked });
    else if (el.type === "range") {
      showRange(el);
      set({ [k]: +el.value });
    } else if (el.tagName === "SELECT") set({ [k]: el.value });
  });
  $("#settings").addEventListener("change", (e) => {
    const el = e.target;
    if (el.dataset && el.dataset.key === "discordWebhook") return set({ discordWebhook: el.value.trim() });
    if (el.dataset && el.dataset.key === "discordPing") {
      set({ discordPing: el.value.trim() });
      return tplPreview();
    }
    if (el.dataset && el.dataset.key === "discordMinAcc") return set({ discordMinAcc: Math.max(0, Math.min(100, +el.value || 0)) });
    if (el.dataset && el.dataset.key === "discordVideoAcc") return set({ discordVideoAcc: Math.max(0, Math.min(100, +el.value || 0)) });
    if (el.dataset && (el.dataset.key === "discordVideoPP" || el.dataset.key === "discordVideoCombo")) return set({ [el.dataset.key]: Math.max(0, Math.round(+el.value || 0)) });
    if (el.dataset && el.dataset.key === "discordVideoMaxMB") {
      const mb = Math.max(1, Math.min(500, Math.round(+el.value || 10)));
      el.value = mb;
      return set({ discordVideoMaxMB: mb });
    }
    if (el.dataset && el.dataset.key === "deafenAcc") return set({ deafenAcc: Math.max(0, Math.min(100, +el.value || 0)) });
    if (el.dataset && el.dataset.key === "deafenAt") return set({ deafenAt: Math.max(0, Math.min(100, Math.round(+el.value || 0))) });
    if (el.dataset && el.dataset.key === "deafenMinLen") return set({ deafenMinLen: Math.max(0, Math.min(3600, Math.round(+el.value || 0))) });
    if (el.dataset && el.dataset.key === "deafenStars") return set({ deafenStars: Math.max(0, Math.min(20, Math.round((+el.value || 0) * 100) / 100)) });
    if (el.dataset && el.dataset.key === "tosuHost") {
      const v = el.value.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
      if (v && v !== settings.tosuHost) {
        set({ tosuHost: v });
        setTimeout(() => location.reload(), 200);
      }
      return;
    }
    // any other text box (osu! API client ID and secret, …) saves itself
    if (el.dataset && el.dataset.key && el.tagName === "INPUT" && (el.type === "text" || el.type === "password")) {
      const v = el.value.trim();
      if (settings[el.dataset.key] !== v) set({ [el.dataset.key]: v });
    }
  });
  $$("#settings .seg button").forEach((b) =>
    b.addEventListener("click", () => {
      const k = b.parentElement.dataset.key;
      set({ [k]: b.dataset.val });
      if (k === "updateChannel" && window.MFShowLatest) setTimeout(window.MFShowLatest, 300);
    })
  );

  // settings sections
  function showPane(k) {
    $$("#settings .s-nav button").forEach((b) => b.classList.toggle("on", b.dataset.pane === k));
    $$("#settings .pane").forEach((p) => p.classList.toggle("on", p.dataset.pane === k));
    try {
      localStorage.setItem("kmtPane", k);
    } catch {}
  }
  $$("#settings .s-nav button").forEach((b) => b.addEventListener("click", () => showPane(b.dataset.pane)));
  // the hub's palette can open a section
  window.addEventListener("message", (e) => {
    if (e.data && e.data.kmt === "pane" && document.querySelector(`#settings .pane[data-pane="${e.data.pane}"]`)) showPane(e.data.pane);
  });
  try {
    const k = localStorage.getItem("kmtPane");
    if (k && document.querySelector(`#settings .pane[data-pane="${k}"]`)) showPane(k);
  } catch {}

  function openSettings() {
    fillForm();
    $("#settings").hidden = false;
    document.body.classList.add("settings-open");
  }
  function closeSettings() {
    if (settingsOnly) return desk.windowCmd("closeSettingsWindow");
    $("#settings").hidden = true;
    document.body.classList.remove("settings-open");
  }

  // ---------- buttons ----------
  async function act(name) {
    if (name === "pick") {
      const p = await desk.pickTosu();
      if (p) {
        settings.tosuPath = p;
        fillForm();
      }
    } else if (name === "download") {
      window.MF.setDownload(0);
      const r = await desk.downloadTosu();
      if (!r.ok) {
        window.MF.setTosuState({ code: "error", label: `Couldn't download tosu (${r.error}). Get it from tosu.app and use Find tosu.exe.` });
        setTosuDot();
      }
    } else if (name === "start") desk.startTosu();
    else if (name === "tplReset") {
      $("#tpl").value = window.MF.defaultTemplate;
      set({ discordTemplate: "" });
      tplPreview();
    } else if (name === "deafenRecord") recordDeafenKey();
    else if (name === "deafenTest") {
      const r = desk.deafen ? await desk.deafen("test") : "failed";
      $("#deafenKeyShow").textContent = r === "ok" ? `${settings.deafenKey}: pressed. Discord should have deafened you (press Test again to undo)` : r === "bad-key" ? "That combo can't be pressed: use Ctrl, Alt or Shift with a key" : "Couldn't press it (Windows only)";
      setTimeout(() => ($("#deafenKeyShow").textContent = settings.deafenKey), 5000);
    } else if (name === "discordTest") settingsOnly ? desk.windowCmd("postDiscordMain") : postDiscord(false);
    else if (name === "discordHelp") desk.openExternal("https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks");
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.tag) {
      const ta = $("#tpl");
      const ins = `{${b.dataset.tag}}`;
      const at = ta.selectionStart ?? ta.value.length, end = ta.selectionEnd ?? at;
      ta.value = ta.value.slice(0, at) + ins + ta.value.slice(end);
      ta.focus();
      ta.selectionStart = ta.selectionEnd = at + ins.length;
      tplPreview();
      return tplSave();
    }
    if (b.dataset.act) return act(b.dataset.act);
    const cmd = b.dataset.cmd;
    if (!cmd) return;
    if (cmd === "settings") return $("#settings").hidden ? openSettings() : closeSettings();
    if (cmd === "closeSettings") return closeSettings();
    if (cmd === "copy") return copyScore();
    if (cmd === "discord") return postDiscord(false);
    if (cmd === "update") return checkAppUpdate(b);
    if (cmd === "moveLnBar") return desk.lnBarSetMoving && desk.lnBarSetMoving(true);
    if (cmd === "pickHashi") return desk.pickHashi && desk.pickHashi().then(showHashi);
    if (cmd === "vaultOpen") return desk.vaultOpen && desk.vaultOpen().then((ok) => ok || toast("Couldn't open the folder"));
    if (cmd === "videosFolder") return desk.videoOpenFolder && desk.videoOpenFolder();
    if (cmd === "videosPick") return desk.videoPickFolder && desk.videoPickFolder();
    if (cmd === "vaultPick") return desk.vaultPick && desk.vaultPick().then(showVault);
    if (cmd === "lazerSkinPick") return desk.lazerSkinPick && desk.lazerSkinPick(false).then(showLazerSkin);
    if (cmd === "lazerSkinClear") return desk.lazerSkinPick && desk.lazerSkinPick(true).then(showLazerSkin);
    desk.windowCmd(cmd);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeSettings();
  });

  function showHashi(r) {
    const el = $("#hashiPath");
    if (el) el.textContent = r && r.path ? r.path : "not found. Is Hashi installed? Choose Hashi.exe";
  }
  if (desk.hashiStatus) desk.hashiStatus().then(showHashi).catch(() => {});
  function showVault(v) {
    const el = $("#vaultPath");
    if (el && v) el.textContent = v.dir + (v.isDefault ? "  (the default)" : "");
  }
  if (desk.vaultInfo) desk.vaultInfo().then(showVault).catch(() => {});
  function showLazerSkin(v) {
    const el = $("#lazerSkinPath");
    if (el && v) el.textContent = v.picked || "Found by name";
  }
  if (desk.lazerSkinStatus) desk.lazerSkinStatus().then(showLazerSkin).catch(() => {});

  async function checkAppUpdate(button) {
    if (!desk.updateApp) return toast("Updates are only available in the installed Windows app");
    button.disabled = true;
    const oldText = button.textContent;
    button.textContent = "Checking…";
    toast("Checking GitHub for updates…");
    try {
      const result = await desk.updateApp();
      if (result.status === "current") toast(`You're up to date (${result.version})`);
      else if (result.status === "installing") showUpdate({ phase: "install", pct: -1, version: result.version });
      else if (result.status === "cancelled") toast("Update postponed");
      else if (result.status === "busy") toast("An update is already running");
      else if (result.status === "unsupported") toast("Updates need the installed Windows app");
      else if (result.status === "no-asset") toast(`Version ${result.version} has no Windows download yet`);
      else showUpdate({ phase: "error", message: result.message || "No compatible download found" });
    } catch (error) {
      showUpdate({ phase: "error", message: error.message || String(error) });
    } finally {
      button.disabled = false;
      button.textContent = oldText;
    }
  }

  // progress panel while an update downloads, unpacks and installs
  function showUpdate(p) {
    const panel = $("#updatePanel");
    if (!panel) return;
    if (!settingsOnly && !$("#settings").hidden) closeSettings();
    panel.hidden = false;
    const card = panel.querySelector(".upd-card");
    const bar = panel.querySelector(".upd-bar");
    const mb = (n) => (n / 1048576).toFixed(1);
    if (p.version) $("#updVer").textContent = p.version;
    card.classList.toggle("failed", p.phase === "error");
    $("#updClose").hidden = p.phase !== "error";
    bar.classList.toggle("busy", p.phase !== "error" && !(p.pct >= 0) || p.finishing === true);
    $("#updFill").style.width = (p.pct >= 0 ? p.pct : 0) + "%";
    $("#updPct").textContent = p.pct >= 0 && p.phase !== "error" ? p.pct + "%" : "";
    $("#updPhase").textContent =
      p.phase === "download"
        ? p.total
          ? `Downloading… ${mb(p.done)} / ${mb(p.total)} MB`
          : `Downloading… ${mb(p.done)} MB`
        : p.phase === "unpack"
        ? "Unpacking…"
        : p.phase === "install"
        ? p.finishing
          ? "Finishing after the app closes, it will reopen by itself…"
          : p.total > 1
          ? `Installing… ${p.done} / ${p.total} files`
          : "Installing…"
        : p.phase === "restart"
        ? "Restarting into the new version…"
        : p.phase === "error"
        ? `Update failed: ${p.message || "unknown error"}`
        : "Working…";
  }
  if (desk.on) desk.on("updateProgress", showUpdate);
  $("#updClose") && $("#updClose").addEventListener("click", () => ($("#updatePanel").hidden = true));
  if (desk.getUpdateResult) {
    desk.getUpdateResult().then((r) => {
      if (!r) return;
      if (r.ok) setTimeout(() => toast(`Updated to ${r.version}`), 600);
      else showUpdate({ phase: "error", message: `${r.message || "the installer stopped"} (your previous version was kept)` });
    });
  }

  let copying = false;
  async function copyScore() {
    if (copying || !desk.copyScore) return;
    const bannerData = window.MF.bannerData();
    if (!bannerData) return toast("Play a map first");
    copying = true;
    const wasOpen = !$("#settings").hidden;
    if (wasOpen) closeSettings();
    document.body.classList.add("capturing");
    // let the toolbar go before the picture is taken
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await new Promise((r) => setTimeout(r, 60));
    let what = "failed";
    try {
      const banner = settings.discordImage === false ? false : bannerData;
      what = await desk.copyScore(window.MF.discordText(), banner);
    } catch {}
    document.body.classList.remove("capturing");
    if (wasOpen) openSettings();
    toast(
      what === "both" || what === true
        ? "Score copied: paste it as a picture or as text"
        : what === "image"
          ? "Score copied as a picture"
          : what === "text"
            ? "Score copied as text (the picture couldn't be copied)"
            : "Couldn't copy the score"
    );
    copying = false;
  }

  let posting = false;
  async function postDiscord(auto) {
    if (posting || !desk.postDiscord) return;
    if (!settings.discordWebhook) {
      if (!auto) toast("Add a Discord webhook link in Settings first");
      return;
    }
    if (auto) {
      const acc = window.MF.lastAcc();
      if (acc == null || acc < (+settings.discordMinAcc || 0)) return;
    }
    const banner = window.MF.bannerData();
    if (!banner) {
      if (!auto) toast("Play a map first");
      return;
    }
    posting = true;
    if (!auto) toast("Sending to Discord…");
    const r = await desk.postDiscord(banner, window.MF.discordText());
    posting = false;
    toast(r.ok ? "Score sent to Discord" : r.error === "no-webhook" ? "Add a Discord webhook link in Settings first" : r.error);
  }
  window.MFShell.onPlayEnd = async () => {
    if (!settings.discordAuto) return;
    if (window.MF.whenResultsReady) await window.MF.whenResultsReady();
    postDiscord(true);
  };

  let toastTimer = 0;
  function toast(text) {
    const t = $("#toast");
    t.textContent = text;
    t.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("on"), 1800);
  }

  // ---------- moving and resizing the overlay ----------
  let drag = null;
  document.addEventListener("pointerdown", (e) => {
    if (!document.body.classList.contains("overlay") || e.button !== 0 || !desk.moveWindow) return;
    const resize = e.target.closest("#resize");
    if (!resize && e.target.closest("button, #settings, input, select, a, label")) return;
    drag = { x: e.screenX, y: e.screenY, mode: resize ? "resize" : "move", id: e.pointerId };
    try {
      e.target.setPointerCapture(e.pointerId);
    } catch {}
    document.body.classList.add("dragging");
    desk.moveWindow("start", 0, 0, drag.mode);
    e.preventDefault();
  });
  document.addEventListener("pointermove", (e) => {
    if (!drag) return;
    desk.moveWindow("move", e.screenX - drag.x, e.screenY - drag.y, drag.mode);
  });
  const endDrag = () => {
    if (!drag) return;
    drag = null;
    document.body.classList.remove("dragging");
    desk.moveWindow("end", 0, 0);
  };
  document.addEventListener("pointerup", endDrag);
  document.addEventListener("pointercancel", endDrag);

  // the toolbar shows while the mouse is on the window, and for a few seconds after the overlay
  // opens so it's easy to find
  let barTimer = 0;
  function showBar(ms) {
    document.body.classList.add("bar-on");
    clearTimeout(barTimer);
    barTimer = setTimeout(() => document.body.classList.remove("bar-on"), ms);
  }
  document.addEventListener("pointermove", () => showBar(2500));

  function setTosuDot() {
    $("#tosuLabel").textContent = tosu.label.replace(/^tosu: /, "").replace(/^./, (c) => c.toUpperCase());
    $("#tosuDot").className = tosu.code;
  }

  // ---------- start ----------
  (async () => {
    settings = await desk.getSettings();
    tosu = await desk.getTosuState();
    if (desk.getVersion) desk.getVersion().then((v) => { $("#ver").textContent = "v" + v; $("#verSettings").textContent = "v" + v; });
    // say next to the version when a newer one is out
    const showLatest = () =>
      desk.latestVersion &&
      desk.latestVersion().then((r) => {
        const el = $("#verLatest");
        if (!el || !r) return;
        el.textContent = r.newer ? `update available: v${r.latest}` : "up to date";
        el.className = r.newer ? "ver-new" : "ver-ok";
      }).catch(() => {});
    window.MFShowLatest = showLatest;
    showLatest();
    setInterval(showLatest, 30 * 60 * 1000);
    applyLook();
    if (settings.mode === "overlay" && !settingsOnly) showBar(5000);
    window.MF.applySettings(settings);
    window.MF.setTosuState(tosu);
    setTosuDot();
    fillForm();
    if (settingsOnly) openSettings();
    else window.MF.start(settings.tosuHost);
    desk.on("settings", (s) => {
      settings = s;
      applyLook();
      window.MF.applySettings(settings);
      if (!$("#settings").hidden) fillForm();
    });
    desk.on("tosuState", (t) => {
      tosu = t;
      window.MF.setTosuState(t);
      setTosuDot();
    });
    desk.on("tosuDownload", (p) => window.MF.setDownload(p));
    desk.on("openSettings", openSettings);
    desk.on("copyScore", copyScore);
    desk.on("postDiscord", () => postDiscord(false));
    desk.on("clickThrough", (on) => {
      document.body.classList.toggle("locked", on);
      settings.clickThrough = on;
      if (!$("#settings").hidden) fillForm();
    });
  })();

  // lets the page run in a plain browser for previews
  function fakeDesk() {
    const q = new URLSearchParams(location.search);
    const s = {
      tosuHost: q.get("host") || "127.0.0.1:24050", tosuPath: "C:\\Games\\tosu\\tosu.exe", startTosu: true, closeTosuOnQuit: true,
      mode: q.get("mode") || "window", labels: "etterna", breakdown: q.get("breakdown") || "count", middle: "thumb", names: "fingers",
      judgements: true, offsets: false, showDan: true, showReleases: true, releaseArt: true, playbar: true, earlyLate: true, overall: true, showPP: true, showPauses: true, showMods: true, lazerAcc: false, look: "full", autoDeafen: false, deafenKey: "Ctrl+Alt+Shift+End", deafenAt: 70, deafenPace: "fc", deafenAcc: 98, deafenUndo: "break", deafenMinLen: 30, deafenStarsOn: false, deafenStars: 5, starRating: "stable", showCleared: true, showMulti: true, showPatterns: true, showPB: true, showPrediction: true, hubOnStart: true, hubMode: "mania", hubModeFollow: true, toolsRefresh: true, theme: "lavender", baseTheme: "dark", ingame: false, ingameMenus: false, ingameOpacity: 80, igAcc: true, igPP: true, igCombo: true, igUR: true, igJudgements: true, igHands: false, igPB: true, igPred: false, igDan: false, showSession: true, sessionDiscord: false, sectionColours: true, pbAccStyle: "line", discordLink: true, lnBar: false, lnBarStyle: "colour", updateChannel: "stable", openHashi: false, discordWebhook: "", discordAuto: false, discordTemplate: "", discordPing: "", discordImage: true, discordMinAcc: 0, danBadges: true, gradients: true, lnScroll: q.get("lnScroll") || "auto", title: true, fillFrom: 90, scale: +(q.get("scale") || 100), bgShow: true, bgDim: 55, bgBlur: 10, overlayOpacity: +(q.get("opacity") || 85), igPlace: "free", igMargin: 16, igMap: false, igMsd: false, igBpm: false, igDensity: false, replayVault: true, stdAutoF2: true, discordVideo: false, discordVideoAcc: 98, discordVideoPP: 0, discordVideoCombo: 0, discordVideoMaxMB: 10, discordVideoRes: "720", discordVideoFps: "60", discordVideoSkin: "game", danVideos: false, videoPauseInPlay: true, videoKeepAll: false, danVideoRes: "1080", danVideoFps: "60",
    };
    return {
      getSettings: async () => s, setSettings: () => {}, getTosuState: async () => ({ code: q.get("tosu") || "running", label: "tosu: running" }),
      pickTosu: async () => null, copyScore: async () => "both", downloadTosu: async () => ({ ok: false, error: "preview" }), startTosu() {}, openExternal() {}, windowCmd() {}, on() {},
    };
  }
})();
