// Kits Mania Tools: the desktop side. Owns the window (normal or overlay), the tray,
// hotkeys, saved settings, and starting tosu.
const { app, BrowserWindow, Tray, Menu, ipcMain, dialog, globalShortcut, shell, nativeImage, screen, session, clipboard, ClipboardItem, net } = require("electron");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const http = require("http");
const https = require("https");
const { spawn } = require("child_process");
const updater = require("./updater");
const history = require("./history");

// Started from an update's folder to finish installing it (see updater.js): do only that.
const selfInstall = updater.selfInstallArgs(process.argv);
if (selfInstall) {
  updater.runSelfInstall(app, BrowserWindow, selfInstall);
  return;
}

// One copy at a time. A newer version opened while an older one runs takes over: the older one
// hears the newer version number and quits, and this one waits a few seconds for it to go.
const MY_VERSION = app.getVersion();
function newer(a, b) {
  const pa = String(a || "0").split(".").map(Number), pb = String(b || "0").split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}
let gotLock = app.requestSingleInstanceLock({ version: MY_VERSION });
if (!gotLock) {
  const until = Date.now() + 2500;
  const nap = new Int32Array(new SharedArrayBuffer(4));
  while (!gotLock && Date.now() < until) {
    Atomics.wait(nap, 0, 0, 300);
    gotLock = app.requestSingleInstanceLock({ version: MY_VERSION });
  }
  if (!gotLock) {
    app.quit();
    process.exit(0);
  }
}

const SETTINGS_FILE = () => path.join(app.getPath("userData"), "settings.json");
const DEFAULTS = {
  // tosu
  tosuPath: "",
  tosuHost: "127.0.0.1:24050",
  replayFolder: "",
  replayVolume: 80,
  replayHitsoundVolume: 60,
  replayHitsoundSource: "map",
  startTosu: true,
  closeTosuOnQuit: true,
  // window
  mode: "window", // "window" | "overlay"
  clickThrough: false,
  windowBounds: null,
  overlayBounds: null,
  // look
  labels: "etterna",
  breakdown: "count",
  middle: "thumb",
  names: "fingers",
  judgements: true,
  offsets: false,
  title: true,
  fillFrom: 90,
  scale: 100,
  showDan: true,
  showReleases: true,
  releaseArt: true,
  playbar: true,
  earlyLate: true,
  overall: true,
  showPP: true,
  showPauses: true,
  showMods: true,
  lazerAcc: false,
  showCleared: true,
  showMulti: true,
  showPatterns: true,
  showPB: true,
  showSession: true,
  sessionDiscord: false,
  sectionColours: true,
  discordLink: true,
  lnBar: false,
  lnBarStyle: "colour",
  lnBarBounds: null,
  openHashi: false,
  hashiPath: "",
  discordWebhook: "",
  discordAuto: false,
  discordMinAcc: 0,
  discordTemplate: "",
  discordPing: "",
  discordImage: true,
  danBadges: true,
  gradients: true,
  lnScroll: "auto",
  bgShow: true,
  bgDim: 55,
  bgBlur: 10,
  overlayOpacity: 85,
};

let settings = { ...DEFAULTS };
try {
  settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(SETTINGS_FILE(), "utf8")) };
} catch {}
if (!fs.existsSync(SETTINGS_FILE())) {
  // Keep the previous app's saved preferences (webhook, skin settings, and tosu path) after renaming.
  for (const oldName of ["Mania Fingers", "mania-fingers"]) {
    try {
      const oldFile = path.join(app.getPath("appData"), oldName, "settings.json");
      settings = { ...settings, ...JSON.parse(fs.readFileSync(oldFile, "utf8")) };
      break;
    } catch {}
  }
}

let saveTimer = null;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(SETTINGS_FILE()), { recursive: true });
      fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(settings, null, 2));
    } catch {}
  }, 300);
}

let win = null;
let tray = null;
let quitting = false;
let replayWin = null;

const ICON = path.join(__dirname, "assets", "icon.png");

// ---------- windows ----------
function boundsFor(mode) {
  const saved = mode === "overlay" ? settings.overlayBounds : settings.windowBounds;
  const def = mode === "overlay" ? { width: 1200, height: 680 } : { width: 1280, height: 740 };
  if (!saved) return def;
  // keep it on a screen that still exists
  const area = screen.getDisplayMatching(saved).workArea;
  const visible = saved.x < area.x + area.width - 40 && saved.x + saved.width > area.x + 40 && saved.y < area.y + area.height - 40 && saved.y > area.y - 20;
  return visible ? saved : { width: saved.width, height: saved.height };
}

function createWindow() {
  const overlay = settings.mode === "overlay";
  const b = boundsFor(settings.mode);
  win = new BrowserWindow({
    ...b,
    minWidth: 360,
    minHeight: 160,
    title: "Kits Mania Tools",
    icon: ICON,
    show: false,
    frame: !overlay,
    transparent: overlay,
    backgroundColor: overlay ? "#00000000" : "#121218",
    alwaysOnTop: overlay,
    hasShadow: !overlay,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.setMenuBarVisibility(false);
  if (overlay) {
    win.setAlwaysOnTop(true, "screen-saver");
    win.setVisibleOnAllWorkspaces(true);
    applyClickThrough();
  }
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
  win.once("ready-to-show", () => win.show());

  const remember = () => {
    if (!win || win.isDestroyed() || win.isMinimized() || win.isMaximized()) return;
    settings[overlay ? "overlayBounds" : "windowBounds"] = win.getBounds();
    saveSettings();
  };
  win.on("moved", remember);
  win.on("resized", remember);
  win.on("close", (e) => {
    remember();
    if (!quitting && tray) {
      // the overlay lives on in the tray; the normal window quits the app
      if (overlay) {
        e.preventDefault();
        win.hide();
      } else {
        quitting = true;
        app.quit();
      }
    }
  });
  win.on("closed", () => (win = null));
}

function openReplayWindow() {
  if (replayWin && !replayWin.isDestroyed()) {
    replayWin.show();
    replayWin.focus();
    return;
  }
  replayWin = new BrowserWindow({
    width: 1600,
    height: 980,
    minWidth: 1000,
    minHeight: 680,
    title: "Replay Renderer",
    icon: ICON,
    show: false,
    backgroundColor: "#0d0f14",
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  replayWin.setMenuBarVisibility(false);
  replayWin.loadFile(path.join(__dirname, "renderer", "replay.html"));
  replayWin.once("ready-to-show", () => replayWin && replayWin.show());
  replayWin.on("closed", () => (replayWin = null));
}

function applyClickThrough() {
  if (!win || settings.mode !== "overlay") return;
  win.setIgnoreMouseEvents(!!settings.clickThrough, { forward: true });
  send("clickThrough", !!settings.clickThrough);
}

function setMode(mode) {
  if (mode === settings.mode && win) return;
  settings.mode = mode;
  if (mode === "window") settings.clickThrough = false;
  saveSettings();
  const old = win;
  win = null;
  if (old && !old.isDestroyed()) {
    old.removeAllListeners("close");
    old.destroy();
  }
  createWindow();
  buildTray();
}

// ---------- the LN release bar: a small window over osu! ----------
// See-through and click-through except while a map with long notes is being played, or while it's
// being moved (Settings or Ctrl+Alt+B).
let lnBarWin = null, lnBarMoving = false, lnBarFrom = null;
function lnBarBounds() {
  const saved = settings.lnBarBounds;
  const area = screen.getPrimaryDisplay().workArea;
  const b = saved && saved.width ? saved : { width: 160, height: 60, x: Math.round(area.x + area.width / 2 - 80), y: Math.round(area.y + area.height * 0.12) };
  // keep it on a screen that still exists
  const wa = screen.getDisplayMatching(b).workArea;
  return { width: b.width, height: b.height, x: Math.min(Math.max(b.x, wa.x), wa.x + wa.width - 60), y: Math.min(Math.max(b.y, wa.y), wa.y + wa.height - 30) };
}
function openLnBar() {
  if (lnBarWin && !lnBarWin.isDestroyed()) return;
  lnBarWin = new BrowserWindow({
    ...lnBarBounds(),
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    show: false,
    backgroundColor: "#00000000",
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  lnBarWin.setAlwaysOnTop(true, "screen-saver");
  lnBarWin.setIgnoreMouseEvents(true);
  lnBarWin.loadFile(path.join(__dirname, "renderer", "lnbar.html"));
  lnBarWin.once("ready-to-show", () => lnBarWin && lnBarWin.showInactive());
  lnBarWin.on("closed", () => (lnBarWin = null));
}
function closeLnBar() {
  lnBarMoving = false;
  if (lnBarWin && !lnBarWin.isDestroyed()) lnBarWin.destroy();
  lnBarWin = null;
}
function setLnBarMoving(on) {
  if (on && !settings.lnBar) {
    settings.lnBar = true;
    saveSettings();
    send("settings", settings);
  }
  if (settings.lnBar) openLnBar();
  if (!lnBarWin) return;
  lnBarMoving = !!on;
  lnBarWin.setIgnoreMouseEvents(!lnBarMoving);
  lnBarWin.setFocusable(lnBarMoving);
  const tell = () => lnBarWin && !lnBarWin.isDestroyed() && lnBarWin.webContents.send("lnbarMove", lnBarMoving);
  if (lnBarWin.webContents.isLoading()) lnBarWin.webContents.once("did-finish-load", tell);
  else tell();
}
ipcMain.on("lnBar", (_e, data) => {
  if (lnBarWin && !lnBarWin.isDestroyed()) lnBarWin.webContents.send("lnbar", data);
});
ipcMain.on("lnBarSetMoving", (_e, on) => setLnBarMoving(on));
ipcMain.on("lnBarMove", (_e, phase, dx, dy, mode) => {
  if (!lnBarWin || lnBarWin.isDestroyed() || !lnBarMoving) return;
  if (phase === "start") lnBarFrom = lnBarWin.getBounds();
  else if (phase === "move" && lnBarFrom) {
    const b = lnBarFrom;
    if (mode === "resize") lnBarWin.setBounds({ x: b.x, y: b.y, width: Math.max(160, Math.round(b.width + dx)), height: Math.max(40, Math.round(b.height + dy)) });
    else lnBarWin.setBounds({ x: Math.round(b.x + dx), y: Math.round(b.y + dy), width: b.width, height: b.height });
  } else if (phase === "end") {
    lnBarFrom = null;
    settings.lnBarBounds = lnBarWin.getBounds();
    saveSettings();
  }
});

function setClickThrough(on) {
  settings.clickThrough = !!on && settings.mode === "overlay";
  saveSettings();
  applyClickThrough();
  buildTray();
}

function send(channel, data) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
  // the settings window keeps up with settings and tosu too
  if (settingsWin && !settingsWin.isDestroyed() && ["settings", "tosuState", "tosuDownload", "clickThrough"].includes(channel)) settingsWin.webContents.send(channel, data);
}

// Settings in a normal window of its own (Ctrl+Alt+O, or the tray), which works whatever state
// the overlay is in. It stays on top so it shows over osu!.
let settingsWin = null;
function openSettingsWindow() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 980,
    height: 760,
    minWidth: 520,
    minHeight: 400,
    title: "Kits Mania Tools settings",
    icon: ICON,
    autoHideMenuBar: true,
    backgroundColor: "#121218",
    alwaysOnTop: true,
    show: false,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false },
  });
  settingsWin.setMenuBarVisibility(false);
  settingsWin.loadFile(path.join(__dirname, "renderer", "index.html"), { query: { settingsOnly: "1" } });
  settingsWin.once("ready-to-show", () => {
    settingsWin.show();
    settingsWin.focus();
  });
  settingsWin.on("closed", () => (settingsWin = null));
}

// Progress: charts of your plays over time, personal bests and the dan tracker (Ctrl+Alt+P)
let progressWin = null;
function openProgressWindow() {
  if (progressWin && !progressWin.isDestroyed()) {
    progressWin.show();
    progressWin.focus();
    return;
  }
  progressWin = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 640,
    minHeight: 480,
    title: "Kits Mania Tools progress",
    icon: ICON,
    autoHideMenuBar: true,
    backgroundColor: "#121218",
    show: false,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false },
  });
  progressWin.setMenuBarVisibility(false);
  progressWin.loadFile(path.join(__dirname, "renderer", "progress.html"));
  progressWin.once("ready-to-show", () => {
    progressWin.show();
    progressWin.focus();
  });
  progressWin.on("closed", () => (progressWin = null));
}

ipcMain.handle("historyAdd", (_e, rec) => {
  const r = history.add(rec);
  if (!r.dup && progressWin && !progressWin.isDestroyed()) progressWin.webContents.send("historyChanged");
  return r;
});
ipcMain.handle("historyBest", (_e, checksum, rate, lazer) => history.best(checksum, rate, lazer));
ipcMain.handle("historySession", () => history.session());
ipcMain.handle("historyAll", () => history.all());

// the session summary on Discord when the app closes (text only)
function sessionText(s) {
  const mins = Math.round((Date.now() - s.since) / 60000);
  const dur = mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
  const lines = [`**Session summary** · ${dur}`];
  lines.push(`${s.plays} play${s.plays === 1 ? "" : "s"}${s.avg != null ? ` · avg ${s.avg.toFixed(2)}%` : ""}${s.pbs ? ` · ${s.pbs} new PB${s.pbs === 1 ? "" : "s"}` : ""}`);
  if (s.best) lines.push(`Best: ${s.best.acc.toFixed(2)}% on ${String(s.best.title || "").replace(/[*_~`|<>\\@]/g, "\\$&")}${s.best.version ? ` [${String(s.best.version).replace(/[*_~`|<>\\@]/g, "\\$&")}]` : ""}`);
  if (s.clears && s.clears.length) lines.push(`Dans cleared: ${s.clears.map((c) => String(c).replace(/[*_~`|<>\\@]/g, "\\$&")).join(", ")}`);
  return lines.join("\n");
}
let sessionPosted = false;
async function postSessionSummary() {
  const url = String(settings.discordWebhook || "").trim();
  const s = history.session();
  if (!settings.sessionDiscord || !s.plays || !WEBHOOK.test(url)) return;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 5000);
  try {
    await fetch(`${url}?wait=true`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: sessionText(s).slice(0, 1900), allowed_mentions: { parse: [] } }),
      signal: ctl.signal,
    });
  } catch {}
  clearTimeout(t);
}

// ---------- tray ----------
function buildTray() {
  if (!tray) {
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
    tray.setToolTip(`Kits Mania Tools ${MY_VERSION}`);
    tray.on("click", () => {
      if (!win) return createWindow();
      win.show();
      win.focus();
    });
  }
  const overlay = settings.mode === "overlay";
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Show Kits Mania Tools", click: () => (win ? (win.show(), win.focus()) : createWindow()) },
      { type: "separator" },
      { label: "Normal window", type: "radio", checked: !overlay, click: () => setMode("window") },
      { label: "Overlay (always on top)", type: "radio", checked: overlay, click: () => setMode("overlay") },
      {
        label: "Click-through overlay  (Ctrl+Alt+L)",
        type: "checkbox",
        enabled: overlay,
        checked: !!settings.clickThrough,
        click: (item) => setClickThrough(item.checked),
      },
      { type: "separator" },
      { label: "Copy score to clipboard  (Ctrl+Alt+C)", click: () => send("copyScore") },
      { label: "Replay Renderer", click: () => openReplayWindow() },
      { label: "Progress and dans  (Ctrl+Alt+P)", click: () => openProgressWindow() },
      { label: "Send score to Discord", click: () => send("postDiscord") },
      { label: "Settings  (Ctrl+Alt+O)", click: () => openSettingsWindow() },
      { label: tosuState.label, enabled: false },
      { label: "Start tosu", enabled: tosuState.code !== "running" && tosuState.code !== "starting", click: () => startTosu(true) },
      { label: "Open tosu dashboard", click: () => shell.openExternal(`http://${settings.tosuHost}`) },
      { type: "separator" },
      { label: "Quit", click: () => ((quitting = true), app.quit()) },
    ])
  );
}

// ---------- tosu ----------
let tosuChild = null;
let tosuState = { code: "checking", label: "tosu: checking…" };

function setTosuState(code, label) {
  if (tosuState.code === code && tosuState.label === label) return;
  tosuState = { code, label };
  send("tosuState", tosuState);
  if (tray) buildTray();
}

function tosuUp() {
  return new Promise((resolve) => {
    const req = http.get(`http://${settings.tosuHost}/json/v2`, { timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode < 500);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

function startTosu(manual) {
  if (tosuChild) return;
  const exe = settings.tosuPath;
  if (!exe || !fs.existsSync(exe)) {
    setTosuState("no-path", "tosu: not found");
    if (manual) send("openSettings");
    return;
  }
  try {
    tosuChild = spawn(exe, [], { cwd: path.dirname(exe), windowsHide: true, stdio: "ignore", detached: false });
    setTosuState("starting", "tosu: starting…");
    tosuChild.on("exit", () => {
      tosuChild = null;
      check();
    });
    tosuChild.on("error", () => {
      tosuChild = null;
      setTosuState("error", "tosu: couldn't start");
    });
  } catch {
    tosuChild = null;
    setTosuState("error", "tosu: couldn't start");
  }
}

let triedAutoStart = false;
let triedAutoDownload = false;
let tosuDownloading = false;
async function check() {
  if (tosuDownloading) return;
  const up = await tosuUp();
  if (up) return setTosuState("running", tosuChild ? "tosu: running (started by Kits Mania Tools)" : "tosu: running");
  if (tosuChild) return setTosuState("starting", "tosu: starting…");
  if ((!settings.tosuPath || !fs.existsSync(settings.tosuPath)) && process.platform === "win32" && settings.startTosu && !triedAutoDownload) {
    // First launch on Windows: install and start tosu automatically, as Hashi does.
    triedAutoDownload = true;
    downloadTosu();
    return;
  }
  if (!triedAutoStart && settings.startTosu) {
    triedAutoStart = true;
    startTosu(false);
    if (tosuChild) return;
  }
  if (!settings.tosuPath || !fs.existsSync(settings.tosuPath)) setTosuState("no-path", "tosu: not found");
  else setTosuState("stopped", "tosu: not running");
}

// download the latest tosu for Windows from GitHub into the app's folder
function getJSON(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { "User-Agent": "ManiaFingers", Accept: "application/vnd.github+json" } }, (res) => {
        if (res.statusCode >= 300 && res.headers.location) return resolve(getJSON(res.headers.location));
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => {
          try {
            resolve(JSON.parse(body));
          } catch (e) {
            reject(e);
          }
        });
      })
      .on("error", reject);
  });
}

function download(url, file, onProgress) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { "User-Agent": "ManiaFingers" } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) return resolve(download(res.headers.location, file, onProgress));
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
        const total = +res.headers["content-length"] || 0;
        let got = 0;
        const out = fs.createWriteStream(file);
        res.on("data", (d) => {
          got += d.length;
          if (total) onProgress(got / total);
        });
        res.pipe(out);
        out.on("finish", () => out.close(resolve));
        out.on("error", reject);
      })
      .on("error", reject);
  });
}

function findExe(dir) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (/^tosu\.exe$/i.test(name)) return p;
    if (fs.statSync(p).isDirectory()) {
      const inner = findExe(p);
      if (inner) return inner;
    }
  }
  return null;
}

async function downloadTosu() {
  if (tosuDownloading) return { ok: false, error: "download already in progress" };
  tosuDownloading = true;
  try {
    setTosuState("downloading", "tosu: downloading…");
    const rel = await getJSON("https://api.github.com/repos/tosuapp/tosu/releases/latest");
    const asset = (rel.assets || []).find((a) => /windows/i.test(a.name) && /\.zip$/i.test(a.name) && !/overlay/i.test(a.name));
    if (!asset) throw new Error("no Windows download in the latest release");
    const dir = path.join(app.getPath("userData"), "tosu");
    fs.mkdirSync(dir, { recursive: true });
    const zip = path.join(app.getPath("temp"), asset.name);
    await download(asset.browser_download_url, zip, (p) => send("tosuDownload", p));
    // Windows 10 and 11 come with tar, which opens zip files
    await new Promise((resolve, reject) => {
      const t = spawn("tar", ["-xf", zip, "-C", dir], { windowsHide: true });
      t.on("exit", (c) => (c === 0 ? resolve() : reject(new Error("couldn't unpack tosu"))));
      t.on("error", reject);
    });
    const exe = findExe(dir);
    if (!exe) throw new Error("tosu.exe wasn't in the download");
    settings.tosuPath = exe;
    saveSettings();
    send("settings", settings);
    triedAutoStart = true;
    startTosu(true);
    return { ok: true, path: exe, version: rel.tag_name };
  } catch (e) {
    setTosuState("error", "tosu: download failed");
    return { ok: false, error: e.message };
  } finally {
    tosuDownloading = false;
  }
}

// ---------- dans ----------
// Mania Tracker's dan calculator (dan-calc, the one Hashi uses), as its own small program
const DAN_EXE = app.isPackaged
  ? path.join(process.resourcesPath, "dancalc.exe")
  : path.join(__dirname, "bin", process.platform === "win32" ? "dancalc.exe" : "dancalc");
const danCache = new Map();
let danQueue = Promise.resolve();

// one copy of the helper stays running and answers dans and pp, one JSON line each way
let helper = null;
let helperBuf = "";
let helperId = 0;
const helperWaiting = new Map();
function helperCall(req, timeoutMs = 30000) {
  return new Promise((resolve) => {
    if (!helper) {
      try {
        helper = spawn(DAN_EXE, ["serve"], { windowsHide: true });
      } catch {
        helper = null;
        return resolve({ error: "The calculator couldn't start." });
      }
      helperBuf = "";
      helper.stdout.on("data", (d) => {
        helperBuf += d;
        let i;
        while ((i = helperBuf.indexOf("\n")) >= 0) {
          const line = helperBuf.slice(0, i).trim();
          helperBuf = helperBuf.slice(i + 1);
          if (!line) continue;
          try {
            const r = JSON.parse(line);
            const done = helperWaiting.get(r.id);
            if (done) {
              helperWaiting.delete(r.id);
              done(r);
            }
          } catch {}
        }
      });
      const gone = () => {
        helper = null;
        for (const done of helperWaiting.values()) done({ error: "The calculator stopped." });
        helperWaiting.clear();
      };
      helper.on("exit", gone);
      helper.on("error", gone);
      helper.stdin.on("error", () => {});
    }
    const id = ++helperId;
    helperWaiting.set(id, resolve);
    setTimeout(() => {
      if (helperWaiting.has(id)) {
        helperWaiting.delete(id);
        resolve({ error: "The calculator took too long." });
      }
    }, timeoutMs);
    try {
      helper.stdin.write(JSON.stringify({ ...req, id }) + "\n");
    } catch {
      helperWaiting.delete(id);
      resolve({ error: "The calculator couldn't be reached." });
    }
  });
}

function runDan(text, rate, od) {
  return helperCall({ cmd: "dan", text, rate, od });
}

// pp with rosu-pp: the map's text is sent once, then only the numbers
ipcMain.handle("pp", async (_e, req) => {
  let r = await helperCall({ cmd: "pp", key: req.key, mods: req.mods, rate: req.rate, lazer: req.lazer, counts: req.counts, passed: req.passed }, 15000);
  if (r && r.error === "need-text" && req.text) r = await helperCall({ cmd: "pp", ...req }, 15000);
  return r;
});

let danLatest = null;
ipcMain.handle("dan", (_e, { key, text, rate, od }) => {
  danLatest = key;
  if (danCache.has(key)) return danCache.get(key);
  // one at a time, so scrolling through song select doesn't start dozens
  const job = danQueue.then(async () => {
    if (danCache.has(key)) return danCache.get(key);
    // osu! has moved on to another map or rate: skip this one
    if (key !== danLatest) return { stale: true };
    const r = await runDan(text, rate, od);
    if (!r.error) {
      danCache.set(key, r);
      if (danCache.size > 64) danCache.delete(danCache.keys().next().value);
    }
    return r;
  });
  danQueue = job.catch(() => {});
  return job;
});

// ---------- ipc ----------
async function listReplayFiles(folder) {
  const files = [];
  const visit = async (dir, depth = 0) => {
    if (depth > 4) return;
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isFile() && path.extname(entry.name).toLowerCase() === ".osr") {
        try { const stat = await fs.promises.stat(full); files.push({ path: full, name: entry.name, modified: stat.mtimeMs, size: stat.size }); } catch {}
      } else if (entry.isDirectory()) await visit(full, depth + 1);
    }
  };
  await visit(folder);
  return files.sort((a, b) => b.modified - a.modified);
}

async function* walkOsuFiles(folder, depth = 0) {
  if (depth > 3) return;
  let entries;
  try { entries = await fs.promises.readdir(folder, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const full = path.join(folder, entry.name);
    if (entry.isFile() && path.extname(entry.name).toLowerCase() === ".osu") yield full;
    else if (entry.isDirectory()) yield* walkOsuFiles(full, depth + 1);
  }
}

function songsFoldersForReplayFolder(folder) {
  const base = path.resolve(folder);
  const parent = path.dirname(base);
  const grandparent = path.dirname(parent);
  const candidates = [path.join(parent, "Songs"), path.join(grandparent, "Songs")];
  return [...new Set(candidates.filter(p => fs.existsSync(p)))];
}

ipcMain.handle("getSettings", () => settings);
ipcMain.handle("getVersion", () => MY_VERSION);
let updating = false;
let updateQuitting = false;
// the newest release on GitHub, for "update available" next to the version (asked at most every 30 min)
let latestCache = null;
ipcMain.handle("latestVersion", async () => {
  if (latestCache && Date.now() - latestCache.at < 30 * 60 * 1000) return latestCache.r;
  try {
    const res = await net.fetch("https://api.github.com/repos/kitsueee/kits-mania-tools/releases/latest", { headers: { "User-Agent": "Kits-Mania-Tools", Accept: "application/vnd.github+json" } });
    if (!res.ok) return null;
    const j = await res.json();
    const latest = String(j.tag_name || "").replace(/^v/i, "");
    const r = { latest, current: MY_VERSION, newer: !!latest && newer(latest, MY_VERSION) };
    latestCache = { at: Date.now(), r };
    return r;
  } catch {
    return null;
  }
});
ipcMain.handle("updateApp", async (event) => {
  if (process.platform !== "win32" || !app.isPackaged) return { status: "unsupported" };
  if (updating) return { status: "busy" };
  const progress = (phase, done, total, extra) => {
    const msg = { phase, done, total, pct: total ? Math.min(100, Math.round((done / total) * 100)) : -1, ...extra };
    for (const wc of new Set([event.sender, win && !win.isDestroyed() ? win.webContents : null])) {
      try {
        if (wc && !wc.isDestroyed()) wc.send("updateProgress", msg);
      } catch {}
    }
  };
  try {
    const response = await net.fetch("https://api.github.com/repos/kitsueee/kits-mania-tools/releases/latest", { headers: { "User-Agent": "Kits-Mania-Tools-Updater", Accept: "application/vnd.github+json" } });
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
    const release = await response.json();
    const version = String(release.tag_name || "").replace(/^v/i, "");
    if (!newer(version, MY_VERSION)) return { status: "current", version: MY_VERSION };
    const asset = (release.assets || []).find((x) => /^Kits-Mania-Tools-Windows-.*\.zip$/i.test(x.name));
    if (!asset || !asset.browser_download_url) return { status: "no-asset", version };
    const installDir = path.dirname(process.execPath);
    const exeName = path.basename(process.execPath);
    if (!updater.canWrite(installDir)) {
      throw new Error(`Windows won't let the app change its own folder (${installDir}). Move the Kits Mania Tools folder somewhere like Documents or Desktop, or download the update from GitHub by hand.`);
    }
    const parent = BrowserWindow.fromWebContents(event.sender) || (win && !win.isDestroyed() ? win : undefined);
    const choice = await dialog.showMessageBox(parent, { type: "info", buttons: ["Update now", "Later"], defaultId: 0, cancelId: 1, title: "Kits Mania Tools update", message: `Version ${version} is available (you have ${MY_VERSION}).`, detail: `The download is about ${Math.round((asset.size || 0) / 1048576)} MB. Kits Mania Tools will close, install the update and open again by itself. Your settings and replay files stay where they are.` });
    if (choice.response !== 0) return { status: "cancelled", version };
    updating = true;

    const workDir = path.join(app.getPath("temp"), `kits-mania-update-${version}`);
    await updater.fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
    await updater.fs.promises.mkdir(workDir, { recursive: true });
    const zipPath = path.join(workDir, "update.zip");
    progress("download", 0, asset.size || 0, { version });
    await updater.download(net.fetch, asset.browser_download_url, zipPath, (got, total) => progress("download", got, total || asset.size || 0, { version }));
    const zipSize = (await updater.fs.promises.stat(zipPath)).size;
    if (zipSize < 1024 * 1024 || (asset.size && zipSize !== asset.size)) throw new Error("The downloaded update looks incomplete. Try again.");

    const unpackDir = path.join(workDir, "files");
    progress("unpack", 0, 1, { version });
    await updater.extractZip(zipPath, unpackDir, (d, t) => progress("unpack", d, t, { version }));
    const stageDir = updater.findAppRoot(unpackDir, exeName);
    if (!stageDir) throw new Error(`The release didn't contain ${exeName}.`);
    if (!updater.fs.existsSync(path.join(stageDir, "resources", "app.asar")) && !updater.fs.existsSync(path.join(stageDir, "resources", "app"))) {
      throw new Error("The release is missing the app's files (resources/app.asar).");
    }

    const resultPath = path.join(app.getPath("userData"), "update-result.json");
    await updater.fs.promises.rm(resultPath, { force: true }).catch(() => {});
    const logPath = path.join(workDir, "update.log");
    const log = (m) => { try { updater.fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${m}\n`); } catch {} };
    log(`installing ${version} over ${MY_VERSION} in ${installDir}`);
    // the helper runs from the app's folder: stop it so its file can be replaced
    try { if (helper) helper.kill(); } catch {}
    helper = null;
    progress("install", 0, 1, { version });
    const r = await updater.installInPlace(stageDir, installDir, {
      backupDir: path.join(workDir, "backup"),
      log,
      onProgress: (d, t) => progress("install", d, t, { version }),
    });
    const saveResult = (ok, message) => updater.fs.writeFileSync(resultPath, JSON.stringify({ ok, version, message, log: logPath, at: new Date().toISOString() }));
    if (r.blocked.length) {
      // something couldn't be replaced while running: let the new version finish once this one closes
      log(`finishing after close (blocked: ${r.blocked.join(", ")})`);
      const child = spawn(path.join(stageDir, exeName), [`--kmt-install=${installDir}`, `--kmt-wait=${process.pid}`, `--kmt-result=${resultPath}`, `--kmt-version=${version}`, `--kmt-work=${workDir}`], { cwd: workDir, detached: true, stdio: "ignore" });
      await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("spawn", resolve);
      });
      child.unref();
      progress("install", 1, 1, { version, finishing: true });
      setTimeout(() => {
        quitting = updateQuitting = true;
        app.quit();
        setTimeout(() => app.exit(0), 4000).unref();
      }, 600);
      return { status: "installing", version };
    }
    log(`replaced ${r.changed.length} of ${r.total} files`);
    saveResult(true, "");
    progress("restart", 1, 1, { version });
    // start the new version, then close this one
    setTimeout(() => {
      quitting = updateQuitting = true;
      app.relaunch();
      app.quit();
      setTimeout(() => app.exit(0), 4000).unref();
    }, 700);
    return { status: "installing", version };
  } catch (error) {
    updating = false;
    progress("error", 0, 0, { message: (error && error.message) || String(error) });
    return { status: "error", message: (error && error.message) || String(error) };
  }
});
// what happened to the last update (written by the installer), shown once on the next start
function takeUpdateResult() {
  const file = path.join(app.getPath("userData"), "update-result.json");
  try {
    const r = JSON.parse(updater.fs.readFileSync(file, "utf8").replace(/^\ufeff/, ""));
    updater.fs.rmSync(file, { force: true });
    if (r.ok && r.version === MY_VERSION) {
      updater.fs.promises.rm(path.join(app.getPath("temp"), `kits-mania-update-${r.version}`), { recursive: true, force: true }).catch(() => {});
      return { ok: true, version: r.version };
    }
    if (!r.ok) return { ok: false, version: r.version, message: r.message, log: r.log };
  } catch {}
  return null;
}
let pendingUpdateResult = null;
ipcMain.handle("getUpdateResult", () => {
  const r = pendingUpdateResult;
  pendingUpdateResult = null;
  return r;
});
ipcMain.handle("getTosuState", () => tosuState);
ipcMain.handle("pickReplayFolder", async () => {
  const parent = replayWin && !replayWin.isDestroyed() ? replayWin : win;
  const r = await dialog.showOpenDialog(parent, { title: "Choose osu! replay folder", properties: ["openDirectory"], defaultPath: settings.replayFolder || undefined });
  if (r.canceled || !r.filePaths[0]) return null;
  settings.replayFolder = r.filePaths[0];
  saveSettings();
  return { path: settings.replayFolder, files: await listReplayFiles(settings.replayFolder) };
});
ipcMain.handle("getReplayFolderFiles", async (_e, folder) => {
  const dir = path.resolve(String(folder || settings.replayFolder || ""));
  if (!settings.replayFolder || dir !== path.resolve(settings.replayFolder)) return [];
  return listReplayFiles(dir);
});
ipcMain.handle("findReplayBeatmap", async (_event, beatmapHash, forceRebuild = false) => {
  if (!settings.replayFolder) return { found: false, reason: "choose-replay-folder" };
  const folders = songsFoldersForReplayFolder(settings.replayFolder || "");
  if (!folders.length) return { found: false, reason: "no-songs-folder" };
  const cacheFile = path.join(app.getPath("userData"), "beatmap-index.json");
  const hash = String(beatmapHash).toLowerCase();
  let cache = null;
  try { cache = JSON.parse(await fs.promises.readFile(cacheFile, "utf8")); } catch {}
  if (!forceRebuild && cache && cache.version === 1 && JSON.stringify(cache.folders) === JSON.stringify(folders)) {
    const cachedPath = cache.entries && cache.entries[hash];
    if (cachedPath && fs.existsSync(cachedPath)) {
      try {
        const bytes = await fs.promises.readFile(cachedPath);
        if (crypto.createHash("md5").update(bytes).digest("hex") === hash) return { found: true, cached: true, path: cachedPath, name: path.basename(cachedPath), bytes: new Uint8Array(bytes) };
      } catch {}
    } else if (cache.complete) {
      cache.misses ||= [];
      if (!cache.misses.includes(hash)) { cache.misses.push(hash); try { await fs.promises.writeFile(cacheFile, JSON.stringify(cache)); } catch {} }
      return { found: false, cached: true, reason: "hash-not-found" };
    }
  }
  const candidates = [];
  for (const folder of folders) for await (const file of walkOsuFiles(folder)) candidates.push(file);
  if (!candidates.length) return { found: false, reason: "no-beatmaps" };
  const entries = {};
  for (let i = 0; i < candidates.length; i++) {
    if (i % 30 === 0 && replayWin && !replayWin.isDestroyed()) replayWin.webContents.send("beatmapSearchProgress", { phase: "index", checked: i + 1, total: candidates.length });
    try {
      const bytes = await fs.promises.readFile(candidates[i]);
      const fileHash = crypto.createHash("md5").update(bytes).digest("hex");
      entries[fileHash] = candidates[i];
    } catch {}
  }
  cache = { version: 1, folders, complete: true, builtAt: Date.now(), entries, misses: [] };
  try { await fs.promises.mkdir(path.dirname(cacheFile), { recursive: true }); await fs.promises.writeFile(cacheFile, JSON.stringify(cache)); } catch {}
  const match = entries[hash];
  if (!match) { cache.misses.push(hash); try { await fs.promises.writeFile(cacheFile, JSON.stringify(cache)); } catch {} return { found: false, cached: false, reason: "hash-not-found", searched: candidates.length }; }
  const bytes = await fs.promises.readFile(match);
  return { found: true, cached: false, path: match, name: path.basename(match), bytes: new Uint8Array(bytes) };
});
ipcMain.handle("readBeatmapAsset", async (_e, beatmapFile, relativeName) => {
  const base = path.dirname(path.resolve(String(beatmapFile || "")));
  const full = path.resolve(base, String(relativeName || ""));
  if (!full.startsWith(base + path.sep)) throw new Error("Beatmap asset is outside the beatmap folder.");
  return new Uint8Array(await fs.promises.readFile(full));
});
ipcMain.handle("readTosuSkinAsset", async (_e, name) => {
  const parts = String(name || "").replace(/\\/g, "/").split("/").filter(Boolean);
  if (!parts.length || parts.some(part => part === "." || part === "..")) throw new Error("Invalid skin asset path.");
  const url = `http://${settings.tosuHost}/files/skin/${parts.map(encodeURIComponent).join("/")}`;
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 5000 }, res => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`tosu could not find ${parts.at(-1)} (${res.statusCode}).`)); }
      const chunks = []; let size = 0;
      res.on("data", chunk => { size += chunk.length; if (size > 24 * 1024 * 1024) { req.destroy(new Error("Skin asset is larger than 24 MB.")); return; } chunks.push(chunk); });
      res.on("end", () => resolve(new Uint8Array(Buffer.concat(chunks))));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("Timed out loading the skin from tosu.")));
    req.on("error", reject);
  });
});
// the replay osu! just saved for this map (osu!/Data/r/<map checksum>-<time>.osr), for lazer accuracy
ipcMain.handle("latestPlayReplay", async (_e, checksum, gameFolder) => {
  const cs = String(checksum || "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(cs)) return null;
  const roots = [gameFolder, settings.replayFolder && path.dirname(settings.replayFolder), process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "osu!")].filter(Boolean);
  for (const root of [...new Set(roots.map((r) => path.resolve(String(r))))]) {
    const dir = path.join(root, "Data", "r");
    let names;
    try { names = await fs.promises.readdir(dir); } catch { continue; }
    let best = null;
    for (const n of names) {
      if (!n.toLowerCase().startsWith(cs) || !n.toLowerCase().endsWith(".osr")) continue;
      try {
        const st = await fs.promises.stat(path.join(dir, n));
        if (!best || st.mtimeMs > best.t) best = { n, t: st.mtimeMs };
      } catch {}
    }
    if (best && Date.now() - best.t < 10 * 60 * 1000) return new Uint8Array(await fs.promises.readFile(path.join(dir, best.n)));
  }
  return null;
});
ipcMain.handle("readReplayFile", async (_e, file) => {
  const dir = path.resolve(String(settings.replayFolder || ""));
  const full = path.resolve(String(file || ""));
  if (!dir || !full.startsWith(dir + path.sep) || path.extname(full).toLowerCase() !== ".osr") throw new Error("Replay file is outside the selected folder.");
  return new Uint8Array(await fs.promises.readFile(full));
});
ipcMain.on("setSettings", (_e, patch) => {
  const before = { mode: settings.mode, clickThrough: settings.clickThrough, tosuHost: settings.tosuHost };
  settings = { ...settings, ...patch };
  saveSettings();
  if (patch.mode && patch.mode !== before.mode) {
    setMode(patch.mode);
    return send("settings", settings);
  }
  if ("clickThrough" in patch && patch.clickThrough !== before.clickThrough) setClickThrough(patch.clickThrough);
  if (patch.tosuHost && patch.tosuHost !== before.tosuHost) check();
  if (patch.openHashi === true) startHashi();
  if (patch.lnBar === true) openLnBar();
  if (patch.lnBar === false) closeLnBar();
  if (patch.lnBarStyle && lnBarWin && !lnBarWin.isDestroyed()) lnBarWin.webContents.send("lnbarStyle", patch.lnBarStyle);
  send("settings", settings);
});
// ---------- Hashi ----------
// Hashi (Mania Tracker's app) started in its background mode (--hidden): just its score submitter
// and a tray icon, no window. It reads osu! itself, so it doesn't share or fight over tosu, and a
// second start is ignored by Hashi when it's already running.
function findHashi() {
  const la = process.env.LOCALAPPDATA || "", pf = process.env.ProgramFiles || "C:\\Program Files", pf86 = process.env["ProgramFiles(x86)"] || "";
  const list = [settings.hashiPath, la && path.join(la, "Hashi", "Hashi.exe"), path.join(pf, "Hashi", "Hashi.exe"), pf86 && path.join(pf86, "Hashi", "Hashi.exe"), la && path.join(la, "Programs", "Hashi", "Hashi.exe")];
  return list.filter(Boolean).find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
}
function startHashi() {
  if (process.platform !== "win32" || !settings.openHashi) return { started: false };
  const exe = findHashi();
  if (!exe) return { started: false, reason: "not-found" };
  try {
    spawn(exe, ["--hidden"], { cwd: path.dirname(exe), detached: true, stdio: "ignore", windowsHide: false }).unref();
    return { started: true, path: exe };
  } catch (e) {
    return { started: false, reason: e.message };
  }
}
ipcMain.handle("hashiStatus", () => ({ path: findHashi() }));

ipcMain.handle("pickHashi", async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender) || win, { title: "Find Hashi.exe", properties: ["openFile"], filters: [{ name: "Hashi", extensions: ["exe"] }] });
  if (r.canceled || !r.filePaths[0]) return { path: findHashi() };
  settings.hashiPath = r.filePaths[0];
  saveSettings();
  send("settings", settings);
  if (settings.openHashi) startHashi();
  return { path: findHashi() };
});

ipcMain.handle("pickTosu", async () => {
  const r = await dialog.showOpenDialog(win, {
    title: "Find tosu.exe",
    properties: ["openFile"],
    filters: [{ name: "tosu", extensions: ["exe"] }, { name: "All files", extensions: ["*"] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  settings.tosuPath = r.filePaths[0];
  saveSettings();
  triedAutoStart = true;
  if (!(await tosuUp())) startTosu(true);
  check();
  return settings.tosuPath;
});
ipcMain.handle("downloadTosu", () => downloadTosu());
// a picture of what the window shows, with the same score as text next to it
// the copy banner: drawn in a hidden window at twice its size, so the picture is sharp
async function renderBanner(data) {
  const ZOOM = 2;
  const bw = new BrowserWindow({
    show: false,
    width: 1200 * ZOOM,
    height: 900 * ZOOM,
    frame: false,
    transparent: true,
    webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false, zoomFactor: ZOOM, backgroundThrottling: false },
  });
  try {
    await bw.loadFile(path.join(__dirname, "renderer", "banner.html"));
    bw.webContents.setZoomFactor(ZOOM);
    const size = await Promise.race([
      bw.webContents.executeJavaScript(`renderBanner(${JSON.stringify(data)})`),
      new Promise((_, no) => setTimeout(() => no(new Error("banner timed out")), 8000)),
    ]);
    const w = Math.ceil(size.width * ZOOM), h = Math.ceil(size.height * ZOOM);
    bw.setContentSize(Math.max(w, 100), Math.max(h, 100));
    await new Promise((r) => setTimeout(r, 250));
    const img = await bw.webContents.capturePage({ x: 0, y: 0, width: w, height: h });
    return img.toPNG();
  } finally {
    bw.destroy();
  }
}

// ---------- Discord: post the banner to a channel through its webhook ----------
const WEBHOOK = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;
ipcMain.handle("postDiscord", async (_e, banner, content) => {
  const url = String(settings.discordWebhook || "").trim();
  if (!url) return { ok: false, error: "no-webhook" };
  if (!WEBHOOK.test(url)) return { ok: false, error: "That isn't a Discord webhook link." };
  let png = null;
  if (settings.discordImage !== false) {
    try {
      png = await renderBanner(banner);
    } catch {}
  }
  if (!png && !String(content || "").trim()) return { ok: false, error: "The message is empty and the picture is off, so there's nothing to send." };
  try {
    const form = new FormData();
    // pings only for the people and roles written into the message itself (<@id>, <@&id>):
    // never @everyone or @here, and nothing a song title could slip in
    const text = String(content || "").slice(0, 1900);
    const ids = (re) => [...new Set([...text.matchAll(re)].map((m) => m[1]))].slice(0, 100);
    const allowed = { parse: [], users: ids(/(?<!\\)<@!?(\d{5,25})>/g), roles: ids(/(?<!\\)<@&(\d{5,25})>/g) };
    form.append("payload_json", JSON.stringify({ content: text, allowed_mentions: allowed }));
    if (png) form.append("files[0]", new Blob([png], { type: "image/png" }), "score.png");
    const res = await fetch(`${url}?wait=true`, { method: "POST", body: form });
    if (res.ok) return { ok: true };
    const body = await res.text().catch(() => "");
    if (res.status === 404 || res.status === 401) return { ok: false, error: "Discord says that webhook doesn't exist anymore." };
    if (res.status === 429) return { ok: false, error: "Discord is rate limiting the webhook, try again in a bit." };
    return { ok: false, error: `Discord answered ${res.status}${body ? ": " + body.slice(0, 120) : ""}` };
  } catch (e) {
    return { ok: false, error: "Couldn't reach Discord." };
  }
});

ipcMain.handle("copyScore", async (_e, text, banner) => {
  if (!win) return "failed";
  text = String(text || "");
  let png = null;
  if (banner) {
    try {
      png = await renderBanner(banner);
    } catch {
      png = null;
    }
  }
  if (!png && banner == null) {
    try {
      png = (await win.webContents.capturePage()).toPNG();
    } catch {
      png = null;
    }
  }
  // Electron's clipboard takes ClipboardItems now: the picture and the text together, so
  // Discord pastes the picture and a text box pastes the text
  const tries = [];
  if (png) tries.push(["both", { "image/png": new Blob([png], { type: "image/png" }), "text/plain": text }]);
  if (png) tries.push(["image", { "image/png": new Blob([png], { type: "image/png" }) }]);
  if (text) tries.push(["text", { "text/plain": text }]);
  for (const [what, item] of tries) {
    try {
      await clipboard.write([new ClipboardItem(item)]);
      return what;
    } catch {}
  }
  return "failed";
});
ipcMain.handle("saveReplayVideo", async (_e, data, filename) => {
  const parent = replayWin && !replayWin.isDestroyed() ? replayWin : win;
  const ext = /\.mp4$/i.test(String(filename)) ? "mp4" : "webm";
  const picked = await dialog.showSaveDialog(parent, {
    title: "Save replay video",
    defaultPath: filename,
    filters: [{ name: ext.toUpperCase() + " video", extensions: [ext] }],
  });
  if (picked.canceled || !picked.filePath) return false;
  try {
    await fs.promises.writeFile(picked.filePath, Buffer.from(data));
    return true;
  } catch (e) { throw e; }
});
ipcMain.on("startTosu", () => startTosu(true));
ipcMain.on("openExternal", (_e, url) => {
  if (/^https?:\/\//.test(url)) shell.openExternal(url);
});
ipcMain.on("windowCmd", (_e, cmd) => {
  if (cmd === "replay") return openReplayWindow();
  if (!win) return;
  if (cmd === "close") win.close();
  else if (cmd === "minimize") win.minimize();
  else if (cmd === "toggleMode") setMode(settings.mode === "overlay" ? "window" : "overlay");
  else if (cmd === "lock") setClickThrough(true);
  else if (cmd === "closeSettingsWindow" && settingsWin && !settingsWin.isDestroyed()) settingsWin.close();
  else if (cmd === "openSettingsWindow") openSettingsWindow();
  else if (cmd === "postDiscordMain") send("postDiscord");
  else if (cmd === "progress") openProgressWindow();
});

// the overlay moves and resizes from the page's own mouse events: Windows' drag regions would
// swallow the hover that shows the toolbar, and see-through windows have no resizable edges there
let moveFrom = null;
ipcMain.on("moveWindow", (_e, phase, dx, dy, mode) => {
  if (!win || win.isDestroyed()) return;
  if (phase === "start") moveFrom = win.getBounds();
  else if (phase === "move" && moveFrom) {
    const b = moveFrom;
    if (mode === "resize") win.setBounds({ x: b.x, y: b.y, width: Math.max(360, Math.round(b.width + dx)), height: Math.max(160, Math.round(b.height + dy)) });
    else win.setBounds({ x: Math.round(b.x + dx), y: Math.round(b.y + dy), width: b.width, height: b.height });
  } else if (phase === "end") {
    moveFrom = null;
    if (settings.mode === "overlay") {
      settings.overlayBounds = win.getBounds();
      saveSettings();
    }
  }
});

// ---------- start ----------
app.on("second-instance", (_e, _argv, _cwd, data) => {
  // a newer version was opened: make way for it
  if (data && newer(data.version, MY_VERSION)) {
    quitting = true;
    app.quit();
    return;
  }
  if (!win) return createWindow();
  win.show();
  win.focus();
});

// tosu turns away pages whose origin isn't on its allowed list, and this app's page
// is a local file (origin "file://"). Requests to tosu go without origin or referer,
// the same as the tosu check above, which tosu accepts.
function isTosuUrl(u) {
  try {
    const url = new URL(u);
    const want = new URL(`http://${settings.tosuHost}`);
    const local = (h) => ["127.0.0.1", "localhost", "[::1]"].includes(h);
    return url.port === want.port && (url.hostname === want.hostname || (local(url.hostname) && local(want.hostname)));
  } catch {
    return false;
  }
}

app.whenReady().then(() => {
  history.init(app.getPath("userData"));
  pendingUpdateResult = takeUpdateResult();
  setTimeout(startHashi, 1500);
  if (settings.lnBar) setTimeout(openLnBar, 1200);
  if (app.isPackaged && process.platform === "win32") setTimeout(() => updater.cleanOld(path.dirname(process.execPath)), 5000);
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ["ws://*/*", "http://*/*"] }, (details, done) => {
    const headers = details.requestHeaders;
    if (isTosuUrl(details.url)) {
      for (const k of Object.keys(headers)) if (/^(origin|referer)$/i.test(k)) delete headers[k];
    }
    done({ requestHeaders: headers });
  });
  createWindow();
  buildTray();
  globalShortcut.register("CommandOrControl+Alt+L", () => setClickThrough(!settings.clickThrough));
  globalShortcut.register("CommandOrControl+Alt+M", () => setMode(settings.mode === "overlay" ? "window" : "overlay"));
  globalShortcut.register("CommandOrControl+Alt+C", () => send("copyScore"));
  globalShortcut.register("CommandOrControl+Alt+O", () => openSettingsWindow());
  globalShortcut.register("CommandOrControl+Alt+P", () => openProgressWindow());
  globalShortcut.register("CommandOrControl+Alt+B", () => setLnBarMoving(!lnBarMoving));
  check();
  setInterval(check, 3000);
});

app.on("before-quit", (e) => {
  // the session summary goes to Discord first (not when quitting to install an update)
  if (!sessionPosted && !updateQuitting && settings.sessionDiscord && history.session().plays) {
    sessionPosted = true;
    e.preventDefault();
    postSessionSummary().finally(() => app.quit());
    return;
  }
  quitting = true;
  if (tosuChild && settings.closeTosuOnQuit) {
    try {
      tosuChild.kill();
    } catch {}
  }
});
app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  if (helper) {
    try {
      helper.kill();
    } catch {}
  }
});
app.on("window-all-closed", () => {
  if (quitting) app.quit();
});
