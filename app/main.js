// Kits Rhythm Game Tools: the desktop side. Owns the window (normal or overlay), the tray,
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
const fgwatch = require("./fgwatch");
const maptools = require("./maptools");
const localscores = require("./localscores");
const library = require("./library");
const importer = require("./importer");
const engineLib = require("./renderer/js/engine.js");
const convert = require("./convert");

// Started from an update's folder to finish installing it (see updater.js): do only that.
const selfInstall = updater.selfInstallArgs(process.argv);
if (selfInstall) {
  updater.runSelfInstall(app, BrowserWindow, selfInstall);
  return;
}

// One copy at a time. A newer version opened while an older one runs takes over: the older one
// hears the newer version number and quits, and this one waits a few seconds for it to go.
const MY_VERSION = app.getVersion();
// versions like 1.11.0 or 1.11.0-beta.2; a beta comes before its release (1.11.0-beta.2 < 1.11.0)
function parseVersion(v) {
  const m = String(v || "0").replace(/^v/i, "").match(/^(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?/);
  if (!m) return { nums: [0], pre: null };
  return { nums: m[1].split(".").map(Number), pre: m[2] ? m[2].split(".") : null };
}
function newer(a, b) {
  const pa = parseVersion(a), pb = parseVersion(b);
  for (let i = 0; i < Math.max(pa.nums.length, pb.nums.length); i++) {
    if ((pa.nums[i] || 0) !== (pb.nums[i] || 0)) return (pa.nums[i] || 0) > (pb.nums[i] || 0);
  }
  if (!pa.pre || !pb.pre) return !pa.pre && !!pb.pre; // a release is newer than its beta
  for (let i = 0; i < Math.max(pa.pre.length, pb.pre.length); i++) {
    const x = pa.pre[i], y = pb.pre[i];
    if (x === undefined) return false;
    if (y === undefined) return true;
    if (x === y) continue;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny) return +x > +y;
    if (nx !== ny) return !nx;
    return x > y;
  }
  return false;
}
// the release to update to on the chosen channel: Stable is GitHub's latest release, Beta is the
// newest release including pre-releases (so a beta user also gets stable releases that are newer)
const RELEASES = "https://api.github.com/repos/kitsueee/kits-rhythm-game-tools/releases";
const updateChannel = () => (settings.updateChannel === "beta" ? "beta" : "stable");
async function fetchRelease(agent) {
  const headers = { "User-Agent": agent, Accept: "application/vnd.github+json" };
  if (updateChannel() !== "beta") {
    const res = await net.fetch(`${RELEASES}/latest`, { headers });
    if (!res.ok) throw new Error(`GitHub returned ${res.status}`);
    return res.json();
  }
  const res = await net.fetch(`${RELEASES}?per_page=30`, { headers });
  if (!res.ok) throw new Error(`GitHub returned ${res.status}`);
  const list = (await res.json()).filter((r) => !r.draft && (r.assets || []).some((x) => /^Kits-(Rhythm-Game|Mania)-Tools-Windows-.*\.zip$/i.test(x.name)));
  let best = null;
  for (const r of list) if (!best || newer(r.tag_name, best.tag_name)) best = r;
  if (!best) throw new Error("No releases found");
  return best;
}
// the app was called Kits Mania Tools until 2.3: its data (settings, history, plays, the replay
// vault, the window's local storage) stays in that folder, so nothing is lost with the new name
if (!app.commandLine.hasSwitch("user-data-dir")) try { app.setPath("userData", path.join(app.getPath("appData"), "Kits Mania Tools")); } catch {}
// an install updated from before the rename still has "Kits Mania Tools.exe" (your shortcuts point
// at it) next to the new "Kits Rhythm Game Tools.exe": it hands over to the new one
if (app.isPackaged && process.platform === "win32" && /^kits mania tools\.exe$/i.test(path.basename(process.execPath)) && !process.argv.some((a) => a.startsWith("--kmt-"))) {
  const next = path.join(path.dirname(process.execPath), "Kits Rhythm Game Tools.exe");
  if (fs.existsSync(next)) {
    try {
      require("child_process").spawn(next, process.argv.slice(1), { detached: true, stdio: "ignore" }).unref();
      process.exit(0);
    } catch {}
  }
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
  osuFolder: "", // the osu! folder picked for importing old plays (tosu tells it otherwise)
  look: "full", // the overlay: everything, or the small card
  // auto deafen: presses Discord's Toggle Deafen keybind late in a map while you're on pace
  autoDeafen: false,
  deafenStarsOn: false,
  deafenStars: 5,
  stdAutoF2: true,
  discordVideoSkin: "game",
  // dan clears: a video of each one, kept in a folder and listed in the hub's Videos page
  danVideos: false,
  danVideoRes: "1080",
  danVideoFps: "60",
  danVideoDir: "",
  videoPauseInPlay: true, // a video being made stops while you play a song
  videoKeepAll: false, // replay videos sent to Discord are kept in the Videos folder too // replay videos: osu!'s current skin, or the one picked in the renderer // standard on stable: press F2 on the results screen when osu! kept no replay
  deafenKey: "Ctrl+Alt+Shift+End", // the same combo as Discord's Settings → Keybinds → Toggle Deafen
  deafenAt: 70, // % of the map
  deafenPace: "fc", // ss | fc | pb | acc
  deafenAcc: 98, // for "acc"
  deafenUndo: "break", // break: undeafen as soon as you're off pace; end: only when the map ends
  deafenMinLen: 30, // seconds: shorter maps are left alone
  lazerSkinPath: "", // a skin folder or .osk to use for lazer's long note pictures
  lazerFolder: "", // osu!lazer's folder, when it isn't the usual %APPDATA%\osu
  replaySkin: "", // the skin the Replay renderer uses: one in osu!'s Skins folder, or "" for osu!'s current skin
  replayVault: true,
  replayVaultDir: "",
  replayVaultOld: [],
  replayVolume: 80,
  replayHitsoundVolume: 60,
  replayHitsoundSource: "map",
  replayEndScreen: true, // the Replay renderer holds on the score details at the end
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
  starRating: "stable", // the library's star numbers: "stable" | "lazer"
  showCleared: true,
  showMulti: true,
  showPatterns: true,
  updateChannel: /-/.test(MY_VERSION) ? "beta" : "stable",
  showPB: true,
  showPrediction: true,
  showSession: true,
  sessionDiscord: false,
  sectionColours: true,
  pbAccStyle: "line", // how each part went on the density bar: "line" or "colours"
  discordLink: true,
  lnBar: false,
  lnBarStyle: "colour",
  lnBarBounds: null,
  ffmpegPath: "",
  hubOnStart: true,
  // the hub's mode switch: which game mode every hub page shows, and whether it follows your plays
  hubMode: "mania", // "mania" | "osu"
  hubModeFollow: true,
  theme: "lavender",
  baseTheme: "dark",
  // the overlay layout: the one in use, saved ones by name, and its name
  layout: {},
  layouts: {},
  layoutName: "Default",
  toolsRefresh: true,
  // map tools: saved rate presets [{ name, mode: "list"|"range", list, from, to, step }], copy names
  ratePresets: [],
  rateNameTemplate: "{version} {rate}x",
  hubBounds: null,
  ingame: false,
  ingamePlace: null,
  ingameMenus: false,
  ingameOpacity: 80,
  igPlace: "free", // "free" (where you dragged it) | "tl" | "tr" | "bl" | "br" (corners of osu!) | "left" | "right" (beside osu!)
  igMargin: 16,
  igAcc: true,
  igPP: true,
  igCombo: true,
  igUR: true,
  igJudgements: true,
  igHands: false,
  igPB: true,
  igPred: false,
  igDan: false,
  igMap: false,
  igMsd: false,
  igBpm: false,
  igDensity: false,
  openHashi: false,
  hashiPath: "",
  discordWebhook: "",
  discordAuto: false,
  discordMinAcc: 0,
  discordTemplate: "",
  discordPing: "",
  discordImage: true,
  // a video of great plays (the replay rendered in a hidden Replay renderer window), sent to the webhook
  discordVideo: false,
  discordVideoAcc: 98, // a play over any of these that are set (0 = not used) gets a video
  discordVideoPP: 0,
  discordVideoCombo: 0,
  discordVideoMaxMB: 10, // Discord's upload limit for the server: 10 MB, 50 MB at boost level 2, 100 MB at 3
  discordVideoRes: "720",
  discordVideoFps: "60",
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

function createWindow(opts = {}) {
  const overlay = settings.mode === "overlay";
  const b = boundsFor(settings.mode);
  win = new BrowserWindow({
    ...b,
    minWidth: 360,
    minHeight: 160,
    title: "Kits Rhythm Game Tools",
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
  // at start-up the hub opens first and keeps the focus; the overlay shows up behind it
  win.once("ready-to-show", () => (opts.behind ? win.showInactive() : win.show()));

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
      // closing the overlay never closes the hub: it hides (to the tray) while the hub is open,
      // and in overlay mode always; the normal window quits the app when it's the last one
      const hubOpen = hubWin && !hubWin.isDestroyed() && hubWin.isVisible();
      if (overlay || hubOpen) {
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
  return openHub("replay");
}
function openReplayWindowStandalone() {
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

// the layout editor runs in the overlay itself, so it takes clicks while it's open, even when
// the overlay is click-through; Done (or Esc) puts click-through back
let layoutEditing = false;
function editLayout() {
  const go = () => {
    if (!win || win.isDestroyed()) return;
    layoutEditing = true;
    win.show();
    win.focus();
    if (settings.mode === "overlay") win.setIgnoreMouseEvents(false);
    win.webContents.send("editLayout");
  };
  if (win && !win.isDestroyed()) {
    if (win.webContents.isLoading()) win.webContents.once("did-finish-load", go);
    else go();
    return;
  }
  createWindow();
  if (win) win.webContents.once("did-finish-load", () => setTimeout(go, 300));
}

function applyClickThrough() {
  if (!win || settings.mode !== "overlay") return;
  if (layoutEditing) return win.setIgnoreMouseEvents(false);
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
// ---------- the in-game overlay: a click-through window over osu!, shown while osu! is in front ----------
// It follows the osu! window: its place is kept as fractions of the osu! window (or of the screen).
let ingameWin = null, ingameMoving = false, ingameFrom = null, ingameActive = false, osuFg = null, lastOsuRect = null;
function osuArea() {
  if (lastOsuRect && lastOsuRect.width > 100 && lastOsuRect.height > 100) {
    try {
      return process.platform === "win32" ? screen.screenToDipRect(null, lastOsuRect) : lastOsuRect;
    } catch {
      return lastOsuRect;
    }
  }
  return screen.getPrimaryDisplay().bounds;
}
function ingameBounds() {
  const a = osuArea(), p = settings.ingamePlace || { fx: 0.015, fy: 0.12, w: 250, h: 210 };
  const w = Math.max(160, Math.round(p.w || 250)), h = Math.max(90, Math.round(p.h || 210));
  const place = settings.igPlace || "free", m = Math.max(0, Math.min(400, Math.round(+settings.igMargin || 0)));
  if (place === "free") return { width: w, height: h, x: Math.round(a.x + p.fx * a.width), y: Math.round(a.y + p.fy * a.height) };
  let x, y;
  if (place === "left" || place === "right") {
    // beside the osu! window, level with its top, kept on the screen osu! is on
    x = place === "left" ? a.x - w - m : a.x + a.width + m;
    y = a.y;
    try {
      const d = screen.getDisplayMatching({ x: Math.round(a.x), y: Math.round(a.y), width: Math.max(1, Math.round(a.width)), height: Math.max(1, Math.round(a.height)) }).bounds;
      x = Math.max(d.x, Math.min(d.x + d.width - w, x));
      y = Math.max(d.y, Math.min(d.y + d.height - h, y));
    } catch {}
  } else {
    x = place === "tl" || place === "bl" ? a.x + m : a.x + a.width - w - m;
    y = place === "tl" || place === "tr" ? a.y + m : a.y + a.height - h - m;
  }
  return { width: w, height: h, x: Math.round(x), y: Math.round(y) };
}
function openIngame() {
  if (ingameWin && !ingameWin.isDestroyed()) return;
  ingameWin = new BrowserWindow({
    ...ingameBounds(),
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
  ingameWin.setAlwaysOnTop(true, "screen-saver");
  ingameWin.setIgnoreMouseEvents(true);
  ingameWin.loadFile(path.join(__dirname, "renderer", "ingame.html"));
  ingameWin.on("closed", () => (ingameWin = null));
  ingameWin.webContents.once("did-finish-load", () => updateIngame());
  fgwatch.start((fg) => {
    osuFg = fg;
    if (fgwatch.isOsu(fg) && !fg.minimised) lastOsuRect = fg.rect;
    updateIngame();
  });
}
function closeIngame() {
  ingameMoving = false;
  fgwatch.stop();
  if (ingameWin && !ingameWin.isDestroyed()) ingameWin.destroy();
  ingameWin = null;
}
// show it while osu! is in front (not minimised) and you're playing, or always while moving it
function updateIngame() {
  if (!ingameWin || ingameWin.isDestroyed()) return;
  const osuFront = process.platform !== "win32" || (fgwatch.isOsu(osuFg) && !osuFg.minimised);
  const show = ingameMoving || (osuFront && ingameActive);
  if (!ingameMoving && !ingameFrom) {
    const b = ingameBounds(), now = ingameWin.getBounds();
    if (b.x !== now.x || b.y !== now.y || b.width !== now.width || b.height !== now.height) ingameWin.setBounds(b);
  }
  if (show && !ingameWin.isVisible()) ingameWin.showInactive();
  else if (!show && ingameWin.isVisible()) ingameWin.hide();
}
function setIngameMoving(on) {
  if (on && !settings.ingame) {
    settings.ingame = true;
    saveSettings();
    send("settings", settings);
  }
  if (settings.ingame) openIngame();
  if (!ingameWin) return;
  ingameMoving = !!on;
  ingameWin.setIgnoreMouseEvents(!ingameMoving);
  ingameWin.setFocusable(ingameMoving);
  const tell = () => ingameWin && !ingameWin.isDestroyed() && ingameWin.webContents.send("ingameMove", ingameMoving);
  if (ingameWin.webContents.isLoading()) ingameWin.webContents.once("did-finish-load", tell);
  else tell();
  updateIngame();
}
ipcMain.on("ingame", (_e, data) => {
  const active = !!(data && data.active);
  if (active !== ingameActive) {
    ingameActive = active;
    updateIngame();
  }
  if (ingameWin && !ingameWin.isDestroyed() && ingameWin.isVisible()) ingameWin.webContents.send("ingame", { ...data, opacity: settings.ingameOpacity, show: { acc: settings.igAcc !== false, pp: settings.igPP !== false, combo: settings.igCombo !== false, ur: settings.igUR !== false, judgements: settings.igJudgements !== false, hands: !!settings.igHands, pb: settings.igPB !== false, pred: settings.igPred !== false, dan: !!settings.igDan, map: !!settings.igMap, msd: !!settings.igMsd, bpm: !!settings.igBpm, density: !!settings.igDensity } });
});
ipcMain.on("ingameSetMoving", (_e, on) => setIngameMoving(on));
ipcMain.on("ingameMove", (_e, phase, dx, dy, mode) => {
  if (!ingameWin || ingameWin.isDestroyed() || !ingameMoving) return;
  if (phase === "start") ingameFrom = ingameWin.getBounds();
  else if (phase === "move" && ingameFrom) {
    const b = ingameFrom;
    if (mode === "resize") ingameWin.setBounds({ x: b.x, y: b.y, width: Math.max(160, Math.round(b.width + dx)), height: Math.max(90, Math.round(b.height + dy)) });
    else ingameWin.setBounds({ x: Math.round(b.x + dx), y: Math.round(b.y + dy), width: b.width, height: b.height });
  } else if (phase === "end") {
    const from = ingameFrom;
    ingameFrom = null;
    const b = ingameWin.getBounds(), a = osuArea();
    settings.ingamePlace = { fx: (b.x - a.x) / a.width, fy: (b.y - a.y) / a.height, w: b.width, h: b.height };
    // dragging it somewhere else means it goes where you put it from now on (resizing keeps the corner)
    if (from && (b.x !== from.x || b.y !== from.y) && b.width === from.width && b.height === from.height && (settings.igPlace || "free") !== "free") {
      settings.igPlace = "free";
      send("settings", settings);
    }
    saveSettings();
    if ((settings.igPlace || "free") !== "free") ingameWin.setBounds(ingameBounds());
  }
});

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

// ---------- the hub: one window for Home, Progress, Analysis, Map tools, the replay renderer and
// Settings. The pages load inside it as frames (the preload runs in each), so main's events go to
// every frame in it ----------
let hubWin = null, hoverInfo = null;
const HUB_PAGES = ["home", "progress", "library", "music", "analysis", "skills", "tools", "replay", "videos", "settings", "report"];
function hubSend(channel, ...args) {
  if (!hubWin || hubWin.isDestroyed()) return;
  try {
    for (const f of hubWin.webContents.mainFrame.framesInSubtree) {
      try {
        f.send(channel, ...args);
      } catch {}
    }
  } catch {}
}
function openHub(page, arg) {
  page = HUB_PAGES.includes(page) ? page : "home";
  if (hubWin && !hubWin.isDestroyed()) {
    hubWin.webContents.send("hubGo", { page, arg });
    if (hubWin.isMinimized()) hubWin.restore();
    hubWin.show();
    hubWin.focus();
    return;
  }
  const b = settings.hubBounds && settings.hubBounds.width ? settings.hubBounds : { width: 1280, height: 860 };
  hubWin = new BrowserWindow({
    ...b,
    minWidth: 760,
    minHeight: 520,
    title: "Kits Rhythm Game Tools",
    icon: ICON,
    autoHideMenuBar: true,
    backgroundColor: "#121218",
    show: false,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: true, backgroundThrottling: false },
  });
  hubWin.setMenuBarVisibility(false);
  hubWin.loadFile(path.join(__dirname, "renderer", "hub.html"), { query: { page, arg: arg == null ? "" : String(arg) } });
  hubWin.once("ready-to-show", () => (hubWin.show(), hubWin.focus()));
  const keep = () => {
    if (hubWin && !hubWin.isDestroyed() && !hubWin.isMaximized() && !hubWin.isMinimized()) {
      settings.hubBounds = hubWin.getBounds();
      saveSettings();
    }
  };
  hubWin.on("resized", keep);
  hubWin.on("moved", keep);
  hubWin.on("closed", () => {
    hubWin = null;
    // the hub was the last window open (the normal window was closed earlier): quit, as closing
    // the normal window does. With the overlay, the app stays in the tray
    if (!quitting && settings.mode !== "overlay" && win && !win.isDestroyed() && !win.isVisible()) {
      quitting = true;
      app.quit();
    }
  });
}
const fromHub = (e) => !!(hubWin && !hubWin.isDestroyed() && e && e.sender === hubWin.webContents);
ipcMain.on("hoverInfo", (_e, info) => {
  const was = hoverInfo && hoverInfo.state === 2;
  hoverInfo = info;
  if (was !== (info && info.state === 2)) videoPauseCheck();
  hubSend("hoverInfo", info);
});
ipcMain.handle("getHoverInfo", () => hoverInfo);
ipcMain.on("openHub", (_e, page, arg) => openHub(page, arg));

function send(channel, data) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
  // the hub's pages (Settings, Home) keep up with settings and tosu
  if (["settings", "tosuState", "tosuDownload", "clickThrough"].includes(channel)) hubSend(channel, data);
  // the settings window keeps up with settings and tosu too
  if (settingsWin && !settingsWin.isDestroyed() && ["settings", "tosuState", "tosuDownload", "clickThrough"].includes(channel)) settingsWin.webContents.send(channel, data);
}

// Settings in a normal window of its own (Ctrl+Alt+O, or the tray), which works whatever state
// the overlay is in. It stays on top so it shows over osu!.
let settingsWin = null;
function openSettingsWindow() {
  return openHub("settings");
}
function openSettingsWindowStandalone() {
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
    title: "Kits Rhythm Game Tools settings",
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
  return openHub("progress");
}
function openProgressWindowStandalone() {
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
    title: "Kits Rhythm Game Tools progress",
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

// your best in osu!'s local scores on a map (whatever the song select leaderboard shows)
function localBest(checksum, rate, before) {
  if (!osuGame || !osuGame.folder) return null;
  try {
    return localscores.bestLocal(osuGame.folder, checksum, rate, osuGame.player, before);
  } catch {
    return null;
  }
}
ipcMain.handle("historyAdd", (_e, rec) => {
  // osu! has usually written this play to scores.db already: only scores from before it count
  const lb = rec && rec.checksum ? localBest(rec.checksum, rec.rate || 1, (rec.at || Date.now()) - 60000) : null;
  const r = history.add(rec, lb ? lb.acc : null);
  if (!r.dup && rec && rec.at && !rec.partial && !rec.failed) autoVideoFresh(rec.at);
  if (!r.dup && progressWin && !progressWin.isDestroyed()) progressWin.webContents.send("historyChanged");
  if (!r.dup) hubSend("historyChanged");
  return r;
});
ipcMain.handle("historyBest", (_e, checksum, rate, lazer) => history.best(checksum, rate, lazer, lazer ? null : localBest(checksum, rate)));
ipcMain.handle("historySession", (_e, mode) => history.session(mode === "osu" ? "osu" : "mania"));
ipcMain.handle("historyAll", () => history.all());
// the analysis overview: everything your saved plays say together, for a key mode and time range
// Overall skills: worked out without blocking the app (overview.js keeps what it read on disk),
// and the last answer for each view kept too, so the page shows it at once and then updates
const overviewMod = require("./overview");
let overviewReady = false;
const overviewLast = new Map(); // "keys|days" → { sig, data }
function overviewSig(plays) {
  let s = plays.length;
  for (const p of plays) s = (s * 31 + Math.round(p.at / 1000) + (p.exact ? 7 : 0)) % 2147483647;
  return s;
}
// o.mode "osu": the osu!standard plays (records with mode "osu"); otherwise mania (no mode), by key count
function overviewPlays(o) {
  const std = !!(o && o.mode === "osu");
  const keys = !std && o && o.keys ? +o.keys : null, days = o && o.days ? +o.days : 0;
  const from = days ? Date.now() - days * 86400000 : 0;
  return history.all().filter((p) => (std ? p.mode === "osu" : p.mode !== "osu" && (!keys || p.keys === keys)) && p.at >= from && !p.partial);
}
ipcMain.handle("overviewData", async (e, o) => {
  if (!overviewReady) (overviewMod.init(app.getPath("userData")), (overviewReady = true));
  const std = !!(o && o.mode === "osu");
  const plays = overviewPlays(o);
  const key = `${std ? "osu" : ""}|${(!std && o && o.keys) || ""}|${(o && o.days) || ""}`, sig = overviewSig(plays);
  const last = overviewLast.get(key);
  if (last && last.sig === sig) return last.data;
  const data = await overviewMod[std ? "computeStd" : "compute"](plays, playsDir(), (done, total) => {
    try { e.sender.send("overviewProgress", { done, total }); } catch {}
  });
  overviewLast.set(key, { sig, data });
  return data;
});
// read the play files once in the background after start, so the page is quick the first time too
app.whenReady().then(() => setTimeout(() => {
  if (!overviewReady) (overviewMod.init(app.getPath("userData")), (overviewReady = true));
  overviewMod.compute(overviewPlays({}), playsDir()).then((data) => overviewLast.set("||", { sig: overviewSig(overviewPlays({})), data }))
    .then(() => overviewMod.computeStd(overviewPlays({ mode: "osu" }), playsDir()))
    .then((data) => overviewLast.set("osu||", { sig: overviewSig(overviewPlays({ mode: "osu" })), data }))
    .catch(() => {});
}, 20000));
// the rate each saved play's map really is, for rate copies, from the library: a difficulty with the
// same notes in the same song folder using the song's own audio is the 1.0x, and the rate is how much
// shorter this one is; otherwise the rate in its name; otherwise its BPM against the 1.0x's
ipcMain.handle("historyRates", () => {
  let maps = [];
  try { maps = library.list(); } catch {}
  const byMd5 = new Map(), byDir = new Map();
  for (const m of maps) {
    if (!m.md5) continue;
    byMd5.set(m.md5, m);
    const d = path.dirname(m.file);
    if (!byDir.has(d)) byDir.set(d, []);
    byDir.get(d).push(m);
  }
  const snap = (r) => {
    let x = Math.round(r * 100) / 100;
    const f = Math.round(r * 20) / 20; // a step of 0.05 when it's that close
    if (Math.abs(f - r) < 0.006) x = f;
    return x >= 0.5 && x <= 3 && Math.abs(x - 1) > 0.009 ? x : null;
  };
  const nameRate = (v) => {
    v = String(v || "").trim();
    let m = v.match(/(?:^|[\s\[(_-])(?:x\s?(\d(?:\.\d{1,3})?)|(\d(?:\.\d{1,3})?)\s?x)(?=$|[\s\])_,-])/i);
    let r = m ? parseFloat(m[1] || m[2]) : NaN;
    if (!isFinite(r) && (m = v.match(/^\(?(\d\.\d{1,3})\)?$/))) r = parseFloat(m[1]);
    return isFinite(r) ? snap(r) : null;
  };
  const out = {};
  for (const cs of new Set(history.all().map((p) => p.checksum).filter(Boolean))) {
    const m = byMd5.get(cs);
    if (!m) continue;
    const sibs = byDir.get(path.dirname(m.file)) || [];
    // the song's own audio: the file most difficulties use
    const count = new Map();
    for (const s of sibs) if (s.audio) count.set(s.audio.toLowerCase(), (count.get(s.audio.toLowerCase()) || 0) + 1);
    const own = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0];
    const ownAudio = own ? own[0] : null;
    if (ownAudio && String(m.audio || "").toLowerCase() === ownAudio && count.size > 1) continue; // it's an original
    let r = null;
    const base = sibs.find((s) => s !== m && s.keys === m.keys && s.notes === m.notes && String(s.audio || "").toLowerCase() === ownAudio && s.length > 0);
    if (base && m.length > 0) r = snap(base.length / m.length);
    if (r == null) r = nameRate(m.version);
    if (r == null && m.bpm && ownAudio) {
      const b2 = sibs.find((s) => s !== m && String(s.audio || "").toLowerCase() === ownAudio && s.bpm);
      if (b2) r = snap(m.bpm / b2.bpm);
    }
    if (r != null) out[cs] = r;
  }
  return out;
});

// ---------- play analysis: a file per finished play (notes, judgements, patterns, hold times) ----------
const playsDir = () => path.join(app.getPath("userData"), "plays");
const playFile = (at) => path.join(playsDir(), `${Math.round(+at)}.json`);
async function savePlay(at, data) {
  await fs.promises.mkdir(playsDir(), { recursive: true });
  await fs.promises.writeFile(playFile(at), JSON.stringify(data));
  // an open analysis of this play (or the Plays list) picks it up
  for (const w of [analysisWins.get(Math.round(+at)), progressWin, win]) if (w && !w.isDestroyed()) w.webContents.send("playSaved", Math.round(+at));
  hubSend("playSaved", Math.round(+at));
}
async function loadPlay(at) {
  try {
    return JSON.parse(await fs.promises.readFile(playFile(at), "utf8"));
  } catch {
    return null;
  }
}
// hold times come from the replay osu! saves in Data\r, which can turn up minutes after the play
const replayDataDirs = () => {
  const roots = [osuGame && osuGame.folder, settings.replayFolder && path.dirname(settings.replayFolder), process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "osu!")].filter(Boolean);
  return [...new Set(roots.map((r) => path.join(path.resolve(String(r)), "Data", "r")))];
};
// osu!'s Replays folder: exported replays (F2 on the results screen)
const replayExportDirs = () => {
  const roots = [osuGame && osuGame.folder, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "osu!")].filter(Boolean);
  return [...new Set(roots.map((r) => path.join(path.resolve(String(r)), "Replays")))];
};
// the replay vault: a copy of each play's replay (see holds.js), in a folder you can change
const vaultDefault = () => path.join(app.getPath("userData"), "Replay vault");
const vaultRoot = () => path.resolve(String(settings.replayVaultDir || vaultDefault()));
const vaultDir = () => (settings.replayVault === false ? null : vaultRoot());
const holdsMod = require("./holds");
// the exact per-note judgements of a play from its replay (which key hit which note), and the
// per-finger, per-hand and per-pattern numbers from them; null when the replay judges more than 1%
// away from osu!'s own accuracy (a replay of another play, a changed map, an odd mod)
function exactFromReplay(rec, data, frames) {
  const mods = rec.mods || "";
  if (/RD|CO|\dK|IN|HO|DS/.test(mods)) return null;
  const rate = /DT|NC/.test(mods) ? 1.5 : /HT|DC/.test(mods) ? 0.75 : 1;
  const mirror = /MR/.test(mods);
  const map = { keys: data.keys, od: data.od, notes: data.notes.map(([t, c, e]) => ({ time: t, col: c, end: e ? e : null })) };
  const w = engineLib.hitWindows(map.od, { rate, hr: /HR/.test(mods), ez: /EZ/.test(mods) });
  const { judgements, releases } = importer.judgeReplay(map, frames, w, mirror);
  const bd = importer.breakdown(map, judgements, rate, mirror, settings);
  const c = bd.counts, n = c.reduce((a, b) => a + b, 0);
  if (!n) return null;
  const acc = ((300 * (c[0] + c[1]) + 200 * c[2] + 100 * c[3] + 50 * c[4]) / (300 * n)) * 100;
  const real = rec.stableAcc != null ? rec.stableAcc : rec.acc;
  if (real == null || !isFinite(real) || !(Math.abs(acc - real) <= 1)) return null;
  const patch = { fingers: bd.fingers, hands: bd.hands, exact: true };
  if (bd.patterns.length) patch.patterns = bd.patterns.map((p) => ({ k: p.k, acc: p.acc, n: p.n }));
  const rel = releases.filter((e) => Math.abs(e) <= w[5] * 1.5);
  if (rel.length) patch.release = { abs: rel.reduce((a, e) => a + Math.abs(e), 0) / rel.length, mean: rel.reduce((a, e) => a + e, 0) / rel.length };
  return { judgements: judgements.join(""), rec: patch };
}
// exact numbers found: saved (a few at a time, when several old plays are fixed together)
let exactPending = {}, exactTimer = null;
function onExact(at, patch) {
  exactPending[at] = patch;
  clearTimeout(exactTimer);
  exactTimer = setTimeout(() => {
    const p = exactPending;
    exactPending = {};
    if (history.update(p)) {
      hubSend("historyChanged");
      if (progressWin && !progressWin.isDestroyed()) progressWin.webContents.send("historyChanged");
    }
  }, 1500);
}
// an osu!standard play's replay judged again (stdcore.js): every click's position and timing, per-key
// accuracy and aim. null when the map can't be found, or our judging lands more than 2% away from
// osu!'s own accuracy for the replay (gimmick maps can)
const StdCore = require("./renderer/js/stdcore.js");
async function stdMapText(rec, data) {
  const ok = (bytes) => crypto.createHash("md5").update(bytes).digest("hex") === String(rec.checksum).toLowerCase();
  const tryFile = async (f) => {
    if (!f) return null;
    try {
      const b = await fs.promises.readFile(f);
      return ok(b) ? b.toString("utf8") : null;
    } catch {
      return null;
    }
  };
  let t = await tryFile(data.mapFile);
  if (t) return t;
  try {
    const idx = JSON.parse(await fs.promises.readFile(path.join(app.getPath("userData"), "beatmap-index.json"), "utf8"));
    t = await tryFile(idx.entries && idx.entries[String(rec.checksum).toLowerCase()]);
  } catch {}
  return t;
}
async function stdJudge(rec, data, bytes) {
  const r = StdCore.readOsr(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), holdsMod.replayCore().lzmaDecompress);
  if (!r || String(r.beatmapHash).toLowerCase() !== String(rec.checksum).toLowerCase()) return null;
  const text = await stdMapText(rec, data);
  if (!text) return null;
  const map = StdCore.parse(text, { hr: !!r.hr, ez: !!r.ez });
  if (!map) return null;
  const res = StdCore.judge(map, r.frames, { mods: r.mods });
  const c = r.counts, n = c[0] + c[1] + c[2] + c[3];
  const real = n ? ((300 * c[0] + 100 * c[1] + 50 * c[2]) / (300 * n)) * 100 : null;
  if (real == null || !(Math.abs(res.acc - real) <= 2)) return null;
  const std = { hits: res.hits, counts: res.counts, acc: res.acc, ur: res.ur, mean: res.mean, keys: res.keys, misses: res.misses, aim: res.aim, maxCombo: res.maxCombo, objects: res.objects.map((o) => ({ i: o.i, j: o.j, hit: o.hit })), radius: map.radius, relax: !!res.relax };
  return { std, rec: { stdKeys: res.keys, aim: res.aim, ur: rec.ur != null ? rec.ur : res.ur, exact: true } };
}
const holdsJob = holdsMod.create({ replayDirs: replayDataDirs, exportDirs: replayExportDirs, history, load: loadPlay, save: savePlay, vaultDir, exact: exactFromReplay, onExact, stdJudge, onReplay: (at, file, rec) => autoVideoReplay(at, file, rec) });
const wantsReplay = (data) => (data.mode === "osu" ? !(data.std || data.stdTried) : !data.holds || !(data.exact || data.exactTried)) || (settings.replayVault !== false && !data.vaultFile);
// the .osu file of a map from its checksum: the library's list, or the map open in osu! now
async function mapFileFor(checksum) {
  const cs = String(checksum || "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(cs)) return null;
  try {
    const m = library.list().find((x) => x.md5 === cs && fs.existsSync(x.file));
    if (m) return m.file;
  } catch {}
  if (currentMap && currentMap.file) {
    try {
      if (crypto.createHash("md5").update(await fs.promises.readFile(currentMap.file)).digest("hex") === cs) return currentMap.file;
    } catch {}
  }
  // every map in Songs (standard ones too, which the Library leaves out), from the beatmap index
  try {
    const idx = JSON.parse(await fs.promises.readFile(path.join(app.getPath("userData"), "beatmap-index.json"), "utf8"));
    const f = idx.entries && idx.entries[cs];
    if (f && fs.existsSync(f)) return f;
  } catch {}
  return null;
}
// the playstyle of osu!standard maps ("Jumps", "Streams / Tech", ...: stdstyle.js), by checksum,
// for the pages that list saved plays: { [checksum]: { name, color } }. Each map is read once.
const StdStyle = require("./renderer/js/stdstyle.js");
ipcMain.handle("stdStyles", async (_e, list) => {
  const out = {};
  let idx = null;
  try {
    idx = JSON.parse(await fs.promises.readFile(path.join(app.getPath("userData"), "beatmap-index.json"), "utf8")).entries || null;
  } catch {}
  const want = [...new Set((Array.isArray(list) ? list : []).map((c) => String(c || "").toLowerCase()).filter((c) => /^[0-9a-f]{32}$/.test(c)))].slice(0, 3000);
  for (const cs of want) {
    try {
      let r = StdStyle.cached(cs);
      if (r === undefined) {
        const f = (idx && idx[cs] && fs.existsSync(idx[cs]) ? idx[cs] : null) || (await mapFileFor(cs));
        if (!f) continue;
        r = StdStyle.fromText(await fs.promises.readFile(f, "utf8"), cs, StdCore);
      }
      if (r && r.main) out[cs] = { name: r.label, color: r.color };
    } catch {}
  }
  return out;
});
ipcMain.handle("vaultInfo", () => ({ on: settings.replayVault !== false, dir: vaultRoot(), isDefault: !settings.replayVaultDir }));
ipcMain.handle("vaultOpen", async () => {
  const dir = vaultRoot();
  await fs.promises.mkdir(dir, { recursive: true }).catch(() => {});
  const err = await shell.openPath(dir);
  return !err;
});
ipcMain.handle("vaultPick", async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender) || win, { title: "Choose the replay vault folder", defaultPath: vaultRoot(), properties: ["openDirectory", "createDirectory"] });
  if (r.canceled || !r.filePaths[0]) return { on: settings.replayVault !== false, dir: vaultRoot(), isDefault: !settings.replayVaultDir };
  const old = vaultRoot();
  // replays already in the old folder can still be watched
  settings.replayVaultOld = [old, ...(settings.replayVaultOld || []).filter((d) => d !== old)].slice(0, 10);
  settings.replayVaultDir = r.filePaths[0];
  saveSettings();
  send("settings", settings);
  return { on: settings.replayVault !== false, dir: vaultRoot(), isDefault: !settings.replayVaultDir };
});
// reads a replay from the vault (the folder now, or one it was in before), and finds its map
// the map's checksum from an .osr's header (any mode): mode byte, version, then the checksum string
function osrMapHash(b) {
  try {
    let p = 5;
    if (b[p++] !== 0x0b) return null;
    let len = 0, shift = 0, x;
    do {
      x = b[p++];
      len |= (x & 0x7f) << shift;
      shift += 7;
    } while (x & 0x80);
    const h = b.slice(p, p + len).toString("latin1").toLowerCase();
    return /^[0-9a-f]{32}$/.test(h) ? h : null;
  } catch {
    return null;
  }
}
ipcMain.handle("readVaultReplay", async (_e, file) => {
  const full = path.resolve(String(file || ""));
  const roots = [vaultRoot(), vaultDefault(), ...(settings.replayVaultOld || [])].map((d) => path.resolve(String(d)));
  if (path.extname(full).toLowerCase() !== ".osr" || !roots.some((d) => full.startsWith(d + path.sep))) throw new Error("That replay isn't in the replay vault.");
  const bytes = await fs.promises.readFile(full);
  // the play this replay was kept for, for its pp on the results screen
  let pp = null;
  try {
    const rec = history.all().find((x) => x && x.at && roots.some((d) => path.resolve(holdsMod.vaultPath(d, x)) === full));
    if (rec && rec.pp != null && isFinite(rec.pp)) pp = +rec.pp;
  } catch {}
  return { bytes: new Uint8Array(bytes), name: path.basename(full), map: await mapFileFor(osrMapHash(bytes)), pp };
});
ipcMain.handle("playSave", async (_e, at, data) => {
  if (!isFinite(+at) || !data || typeof data !== "object") return false;
  // a standard play keeps the map's file, to judge its replay against later
  if (data.mode === "osu" && !data.mapFile && currentMap && currentMap.file) data.mapFile = currentMap.file;
  await savePlay(at, data);
  if (wantsReplay(data)) holdsJob.watch(at);
  return true;
});
ipcMain.handle("playLoad", async (_e, at) => {
  // a play the app joined partway through: its note-by-note detail is wrong, so there's none
  const rec = history.all().find((p) => p.at === +at);
  if (rec && rec.partial) return null;
  const data = await loadPlay(at);
  // a play that missed its replay: look again now (an open analysis updates when it's found)
  if (data && wantsReplay(data) && (Array.isArray(data.notes) || data.mode === "osu")) holdsJob.fill(at).catch(() => {});
  return data;
});
ipcMain.handle("historyGet", (_e, at) => history.all().find((p) => p.at === +at) || null);
// ---------- old plays from osu!'s local scores (scores.db), see importer.js ----------
function importFolder() {
  const has = (f) => f && fs.existsSync(path.join(f, "scores.db"));
  const local = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "osu!");
  const songs = currentMap && currentMap.songs ? path.dirname(currentMap.songs) : null;
  return [osuGame && osuGame.folder, settings.osuFolder, songs, local].find(has) || null;
}
let importJob = null;
const importSend = (state) => {
  hubSend("importProgress", state);
  if (progressWin && !progressWin.isDestroyed()) progressWin.webContents.send("importProgress", state);
};
// scores an import couldn't add (their map isn't in Songs, or it's a convert), so they don't show up
// as new on every start; a later import tries them again (the map may be there by then)
const skippedFile = () => path.join(app.getPath("userData"), "import-skipped.json");
function readSkipped() {
  try {
    return new Set(JSON.parse(fs.readFileSync(skippedFile(), "utf8")));
  } catch {
    return new Set();
  }
}
// each import tries every score not saved yet, so what it skipped is the whole list now
function keepSkipped(keys) {
  try {
    fs.writeFileSync(skippedFile(), JSON.stringify([...new Set(keys || [])]));
  } catch {}
}
const importInfo = () => ({ ...importer.info(importFolder(), history, osuGame && osuGame.player, readSkipped()), running: !!importJob });
ipcMain.handle("importInfo", () => importInfo());
ipcMain.handle("importPick", async (e) => {
  const parent = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(parent, { title: "Choose your osu! folder (the one with osu!.exe and scores.db)", properties: ["openDirectory"], defaultPath: importFolder() || undefined });
  if (r.canceled || !r.filePaths[0]) return importInfo();
  const f = r.filePaths[0];
  if (!fs.existsSync(path.join(f, "scores.db"))) return { ok: false, reason: "noscores", folder: f };
  settings.osuFolder = f;
  saveSettings();
  return importInfo();
});
ipcMain.handle("importRun", async (_e, opts) => {
  if (importJob) return { error: "An import is already running." };
  const folder = importFolder();
  if (!folder) return { error: "Couldn't find your osu! folder. Choose it first." };
  const songs = [songsFolder(), library.info().songs, path.join(folder, "Songs")].find((f) => f && fs.existsSync(f)) || "";
  importJob = { stop: false };
  try {
    const r = await importer.run({
      folder,
      player: (opts && opts.player) || null,
      songs,
      libraryMaps: library.list(),
      history,
      helper: helperCall,
      // standard scores with a replay: judged again as it's brought in (per-key accuracy, aim)
      stdJudge,
      settings: { middle: settings.middle, names: settings.names },
      savePlay: async (at, data) => {
        await fs.promises.mkdir(playsDir(), { recursive: true });
        await fs.promises.writeFile(playFile(at), JSON.stringify(data));
      },
      progress: importSend,
      stop: () => importJob && importJob.stop,
    });
    keepSkipped(r.skippedKeys);
    delete r.skippedKeys;
    return r;
  } catch (err) {
    return { error: `Couldn't import: ${(err && err.message) || err}` };
  } finally {
    importJob = null;
    importSend({ step: "done" });
    hubSend("historyChanged");
    if (progressWin && !progressWin.isDestroyed()) progressWin.webContents.send("historyChanged");
  }
});
// osu!lazer: the replays in lazer's file store, read as plays (see lazerimport.js)
const lazerimport = require("./lazerimport");
ipcMain.handle("lazerPick", async (e) => {
  const parent = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(parent, { title: "Choose osu!lazer's folder (the one with the \"files\" folder in it)", properties: ["openDirectory"], defaultPath: lazerimport.findFolder(settings.lazerFolder) || undefined });
  if (r.canceled || !r.filePaths[0]) return { ok: !!lazerimport.findFolder(settings.lazerFolder), folder: lazerimport.findFolder(settings.lazerFolder) };
  if (!lazerimport.isLazer(r.filePaths[0])) return { ok: false, reason: "nolazer", folder: r.filePaths[0] };
  settings.lazerFolder = r.filePaths[0];
  saveSettings();
  return { ok: true, folder: r.filePaths[0] };
});
ipcMain.handle("lazerInfo", () => {
  const f = lazerimport.findFolder(settings.lazerFolder);
  return { ok: !!f, folder: f };
});
ipcMain.handle("lazerRun", async (_e, opts) => {
  if (importJob) return { error: "An import is already running." };
  const folder = lazerimport.findFolder(settings.lazerFolder);
  if (!folder) return { error: "Couldn't find osu!lazer's folder. Choose it first.", reason: "nolazer" };
  importJob = { stop: false };
  const stop = () => importJob && importJob.stop;
  try {
    // what each file in lazer's store is (remembered, so only new files are looked at next time)
    const store = await lazerimport.scanStore(folder, path.join(app.getPath("userData"), "lazer-files.json"), (done, total) => importSend({ step: "lazerfiles", done, total }), stop);
    const list = await lazerimport.scores(store, (done, total) => importSend({ step: "lazerreplays", done, total }), stop);
    if (!list.length) return { added: 0, scores: 0, lazer: true, none: true };
    // whose plays: yours as tosu knows you, else the name on most of the replays
    const names = new Map();
    for (const s of list) names.set(s.player, (names.get(s.player) || 0) + 1);
    const known = osuGame && osuGame.player && [...names.keys()].find((n) => n.toLowerCase() === String(osuGame.player).toLowerCase());
    const player = (opts && opts.player) || known || [...names].sort((a, b) => b[1] - a[1])[0][0];
    const songs = [songsFolder(), library.info().songs].find((f) => f && fs.existsSync(f)) || "";
    const r = await importer.run({
      folder,
      scores: list,
      mapFiles: store.maps,
      player,
      songs,
      libraryMaps: library.list(),
      history,
      helper: helperCall,
      settings: { middle: settings.middle, names: settings.names },
      savePlay: async (at, data) => {
        await fs.promises.mkdir(playsDir(), { recursive: true });
        await fs.promises.writeFile(playFile(at), JSON.stringify(data));
      },
      progress: importSend,
      stop,
    });
    delete r.skippedKeys;
    return { ...r, lazer: true, player, players: [...names].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n) };
  } catch (err) {
    return { error: `Couldn't import from lazer: ${(err && err.message) || err}` };
  } finally {
    importJob = null;
    importSend({ step: "done" });
    hubSend("historyChanged");
    if (progressWin && !progressWin.isDestroyed()) progressWin.webContents.send("historyChanged");
  }
});
ipcMain.handle("importStop", () => {
  if (importJob) importJob.stop = true;
  return true;
});
ipcMain.handle("importUndo", async () => {
  if (importJob) return { error: "Wait for the import to finish." };
  // only the analyses the import made go with them
  const n = await importer.undo(history, async (at) => {
    const data = await loadPlay(at);
    if (data && data.imported) await fs.promises.unlink(playFile(at));
  });
  hubSend("historyChanged");
  if (progressWin && !progressWin.isDestroyed()) progressWin.webContents.send("historyChanged");
  return { removed: n };
});
ipcMain.handle("playsWithAnalysis", async () => {
  try {
    return (await fs.promises.readdir(playsDir())).filter((n) => /^\d+\.json$/.test(n)).map((n) => +n.slice(0, -5));
  } catch {
    return [];
  }
});

const analysisWins = new Map();
function openAnalysis(at) {
  const all = history.all();
  if (at == null) at = all.length ? all[all.length - 1].at : null;
  return openHub("analysis", at == null ? "" : at);
}
function openAnalysisStandalone(at) {
  const old = analysisWins.get(+at);
  if (old && !old.isDestroyed()) return old.show(), old.focus();
  const w = new BrowserWindow({
    width: 1180,
    height: 900,
    minWidth: 560,
    minHeight: 420,
    title: "Kits Rhythm Game Tools play analysis",
    icon: ICON,
    autoHideMenuBar: true,
    backgroundColor: "#121218",
    show: false,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false },
  });
  w.setMenuBarVisibility(false);
  w.loadFile(path.join(__dirname, "renderer", "analysis.html"), { query: { at: String(at) } });
  w.once("ready-to-show", () => (w.show(), w.focus()));
  analysisWins.set(+at, w);
  w.on("closed", () => analysisWins.delete(+at));
}
ipcMain.on("openAnalysis", (_e, at) => openAnalysis(at));
// save the analysis as an image (what the window shows) or as JSON
ipcMain.handle("analysisExport", async (e, at, kind) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  const rec = history.all().find((p) => p.at === +at);
  const base = `${(rec ? `${rec.artist || ""} - ${rec.title || ""} [${rec.version || ""}] ${(rec.acc || 0).toFixed(2)}%` : "play").replace(/[<>:"/\\|?*\x00-\x1f]/g, "").slice(0, 120).trim()}`;
  const r = await dialog.showSaveDialog(w, { defaultPath: path.join(app.getPath("pictures"), `${base}.${kind === "png" ? "png" : "json"}`), filters: kind === "png" ? [{ name: "PNG image", extensions: ["png"] }] : [{ name: "JSON", extensions: ["json"] }] });
  if (r.canceled || !r.filePath) return null;
  if (kind === "png" && fromHub(e)) {
    const tmp = new BrowserWindow({ width: 1180, height: 900, show: false, paintWhenInitiallyHidden: true, backgroundColor: "#121218", webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, offscreen: false } });
    await tmp.loadFile(path.join(__dirname, "renderer", "analysis.html"), { query: { at: String(at) } });
    await new Promise((res) => setTimeout(res, 1500));
    const h = await tmp.webContents.executeJavaScript("Math.ceil(document.documentElement.scrollHeight)");
    tmp.setContentSize(1180, Math.min(6000, h));
    await new Promise((res) => setTimeout(res, 500));
    const img = await tmp.webContents.capturePage();
    tmp.destroy();
    await fs.promises.writeFile(r.filePath, img.toPNG());
  } else if (kind === "png") {
    const h = await e.sender.executeJavaScript("Math.ceil(document.documentElement.scrollHeight)");
    const [cw, ch] = w.getContentSize();
    // grow the window to the whole page for the picture, then put it back
    w.setContentSize(cw, Math.min(6000, h));
    await new Promise((res) => setTimeout(res, 350));
    const img = await e.sender.capturePage();
    w.setContentSize(cw, ch);
    await fs.promises.writeFile(r.filePath, img.toPNG());
  } else {
    let data = null;
    try {
      data = JSON.parse(await fs.promises.readFile(playFile(at), "utf8"));
    } catch {}
    await fs.promises.writeFile(r.filePath, JSON.stringify({ play: rec, analysis: data }, null, 2));
  }
  shell.showItemInFolder(r.filePath);
  return r.filePath;
});

// ---------- map tools (rate copies, split, marathon, metadata) ----------
let currentMap = null; // the selected map in osu!, from tosu: { file, songs, game, player }
let osuGame = null; // the osu! folder and your name, for scores.db
let osuIsLazer = false; // the osu! tosu is reading is lazer (which has no Songs folder to write to)
ipcMain.on("currentMap", (_e, m) => {
  // tosu gives the map's path inside the Songs folder ("123 Artist - Title\\map.osu") and the Songs
  // folder on its own
  if (m && typeof m.file === "string" && /\.osu$/i.test(m.file)) {
    const songs = typeof m.songs === "string" ? m.songs : "";
    const file = path.isAbsolute(m.file) ? m.file : songs ? path.join(songs, m.file) : m.file;
    currentMap = { file, songs, game: typeof m.game === "string" ? m.game : "", player: typeof m.player === "string" ? m.player : "", lazer: !!m.lazer };
  }
  if (m && "lazer" in m) osuIsLazer = !!m.lazer;
  if (m && m.game) osuGame = { folder: m.game, player: m.player || (osuGame && osuGame.player) || "" };
});
const ownFfmpeg = () => path.join(app.getPath("userData"), "ffmpeg", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
function ffmpegWorks(bin) {
  return new Promise((resolve) => {
    try {
      const p = require("child_process").spawn(bin, ["-hide_banner", "-version"], { windowsHide: true });
      p.on("error", () => resolve(false));
      p.on("close", (c) => resolve(c === 0));
    } catch {
      resolve(false);
    }
  });
}
// FFmpeg comes with the app (resources\ffmpeg.exe); a copy on PATH is used when running from source
const bundledFfmpeg = () => (app.isPackaged ? path.join(process.resourcesPath, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg") : null);
async function findFfmpeg() {
  for (const bin of [bundledFfmpeg(), settings.ffmpegPath, ownFfmpeg(), "ffmpeg"].filter(Boolean)) {
    if (bin !== "ffmpeg" && !fs.existsSync(bin)) continue;
    if (await ffmpegWorks(bin)) return bin;
  }
  return null;
}
let toolsWin = null;
function openTools() {
  return openHub("tools");
}
function openToolsStandalone() {
  if (toolsWin && !toolsWin.isDestroyed()) return toolsWin.show(), toolsWin.focus();
  toolsWin = new BrowserWindow({
    width: 980,
    height: 820,
    minWidth: 560,
    minHeight: 480,
    title: "Kits Rhythm Game Tools map tools",
    icon: ICON,
    autoHideMenuBar: true,
    backgroundColor: "#121218",
    show: false,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false },
  });
  toolsWin.setMenuBarVisibility(false);
  toolsWin.loadFile(path.join(__dirname, "renderer", "tools.html"));
  toolsWin.once("ready-to-show", () => (toolsWin.show(), toolsWin.focus()));
  toolsWin.on("closed", () => (toolsWin = null));
}
const toolsProgress = (e, msg) => {
  try {
    if (e.senderFrame) e.senderFrame.send("toolsProgress", msg);
    else if (!e.sender.isDestroyed()) e.sender.send("toolsProgress", msg);
  } catch {}
};
// after making maps: switch to osu! and press F5 in song select, which makes osu!stable read the
// Songs folder again (new difficulties and new song folders show up). Only in song select, and only
// when osu!'s window could be brought to the front.
function refreshOsu() {
  if (settings.toolsRefresh === false) return Promise.resolve("off");
  return osuKeys("{F5}");
}
// ---------- auto deafen: presses your Discord Toggle Deafen keybind ----------
// Discord doesn't let other apps deafen you, but its keybinds react to pressed keys. A PowerShell
// is kept waiting while auto deafen is on, so pressing is instant and starting one mid-play can't
// stutter the game. The keys go to whatever is in front (osu!), so the combo must not be one osu!
// uses: none of your mania keys.
let keyer = null;
function keyerStart() {
  if (process.platform !== "win32") return null;
  if (keyer && keyer.exitCode == null && !keyer.killed) return keyer;
  const script = `Add-Type -AssemblyName System.Windows.Forms
while ($true) { $l = [Console]::In.ReadLine(); if ($l -eq $null) { break }; try { [System.Windows.Forms.SendKeys]::SendWait($l); [Console]::Out.WriteLine('ok') } catch { [Console]::Out.WriteLine('err') } }`;
  try {
    keyer = require("child_process").spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    keyer.on("error", () => (keyer = null));
    keyer.on("exit", () => (keyer = null));
  } catch {
    keyer = null;
  }
  return keyer;
}
function keyerStop() {
  if (keyer) {
    try { keyer.stdin.end(); keyer.kill(); } catch {}
    keyer = null;
  }
}
// "Ctrl+Alt+Shift+End" in SendKeys' spelling: ^%+{END}
const SENDKEYS = { end: "{END}", home: "{HOME}", insert: "{INSERT}", delete: "{DELETE}", pageup: "{PGUP}", pagedown: "{PGDN}", pause: "{BREAK}", scrolllock: "{SCROLLLOCK}", up: "{UP}", down: "{DOWN}", left: "{LEFT}", right: "{RIGHT}", space: " ", tab: "{TAB}", enter: "{ENTER}", backspace: "{BACKSPACE}", escape: "{ESC}" };
function sendKeysOf(combo) {
  const parts = String(combo || "").split("+").map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return null;
  let mods = "", key = null;
  for (const x of parts) {
    const l = x.toLowerCase();
    if (l === "ctrl" || l === "control") mods += "^";
    else if (l === "alt") mods += "%";
    else if (l === "shift") mods += "+";
    else if (/^f([1-9]|1[0-6])$/.test(l)) key = `{${l.toUpperCase()}}`;
    else if (SENDKEYS[l]) key = SENDKEYS[l];
    else if (/^[a-z0-9]$/.test(l)) key = l;
    else if (/^num(pad)?\s*([0-9])$/.test(l)) key = `{NUMPAD${l.slice(-1)}}`;
    else return null;
  }
  return key && mods ? mods + key : null; // a plain key alone would land in osu! as a press
}
let deafened = false; // only what this app did: it can't see Discord's own state
function pressDeafen() {
  const k = sendKeysOf(settings.deafenKey);
  const p = k && keyerStart();
  if (!p) return false;
  try {
    p.stdin.write(k + "\n");
    return true;
  } catch {
    return false;
  }
}
ipcMain.handle("deafen", (_e, want) => {
  if (want === "prep") return settings.autoDeafen ? !!keyerStart() : false;
  if (want === "test") return pressDeafen() ? "ok" : sendKeysOf(settings.deafenKey) ? "failed" : "bad-key";
  want = !!want;
  if (want && !settings.autoDeafen) want = false;
  if (want === deafened) return deafened;
  if (pressDeafen()) deafened = want;
  return deafened;
});
app.on("will-quit", () => {
  if (deafened) pressDeafen(); // don't leave you deafened
  setTimeout(keyerStop, 200);
});
// a standard play on stable with no replay in Data\r (osu! doesn't always keep one): press F2 on the
// results screen, which saves it to the Replays folder, then judge it. Only when osu! is the window
// in front, so the key can't land anywhere else; once per play
const f2Pressed = new Set();
function osuFrontNow() {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; fgwatch.unwatch("f2save"); resolve(v); };
    fgwatch.watch("f2save", (fg) => finish(!!fg && fgwatch.isOsu(fg) && !fg.minimised));
    setTimeout(() => finish(false), 2500);
  });
}
ipcMain.handle("stdSaveReplay", async (_e, at) => {
  at = Math.round(+at);
  if (!isFinite(at)) return "bad";
  const fill = async () => {
    for (let i = 0; i < 6; i++) {
      const r = await holdsJob.fill(at).catch(() => "err");
      if (r !== "busy") return r;
      await new Promise((res) => setTimeout(res, 700));
    }
    return "busy";
  };
  let r = await fill();
  if (r !== "none") return r;
  if (settings.stdAutoF2 === false || process.platform !== "win32" || f2Pressed.has(at)) return "none";
  if (!(await osuFrontNow())) return "not-in-front";
  // still on this play's results screen (F2 in song select picks a random map)
  const onResults = await (win && !win.isDestroyed() ? win.webContents.executeJavaScript(`!!(window.MF && MF.onResultsOf && MF.onResultsOf(${at}))`).catch(() => false) : false);
  if (!onResults) return "left-results";
  const p = keyerStart();
  if (!p) return "none";
  f2Pressed.add(at);
  try { p.stdin.write("{F2}\n"); } catch { return "none"; }
  for (const wait of [800, 1500, 2500]) {
    await new Promise((res) => setTimeout(res, wait));
    r = await fill();
    if (r !== "none") return r;
  }
  holdsJob.watch(at);
  return "none";
});
ipcMain.handle("deafenKeyOk", (_e, combo) => !!sendKeysOf(combo));

// switches to osu! and presses keys there (SendKeys syntax), in song select only
function osuKeys(keys) {
  return new Promise((resolve) => {
    if (process.platform !== "win32") return resolve("unsupported");
    const state = hoverInfo && hoverInfo.state;
    if (state !== 5 && state !== 4) return resolve("not-song-select");
    const lit = String(keys).replace(/'/g, "''");
    const script = `$ErrorActionPreference='SilentlyContinue'
$p = Get-Process -Name 'osu!' | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $p) { 'no-osu'; exit }
$ws = New-Object -ComObject WScript.Shell
if ($ws.AppActivate($p.Id)) { Start-Sleep -Milliseconds 350; $ws.SendKeys('${lit}'); 'ok' } else { 'no-focus' }`;
    let out = "";
    try {
      const ps = require("child_process").spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { windowsHide: true });
      ps.stdout.on("data", (d) => (out += d));
      ps.on("error", () => resolve("failed"));
      ps.on("close", () => resolve(out.trim() || "failed"));
      setTimeout(() => {
        try { ps.kill(); } catch {}
        resolve("failed");
      }, 8000);
    } catch {
      resolve("failed");
    }
  });
}
// shows a map in osu!'s song select: clears the search there and types the map's title and
// difficulty, which selects it
ipcMain.handle("openInOsu", async (_e, m) => {
  const words = `${(m && m.title) || ""} ${(m && m.version) || ""}`
    .replace(/[=<>!]/g, " ") // osu!'s search filters (ar=9, stars>5)
    .replace(/[^\x20-\x7e]/g, " ") // typed keys: plain characters only
    .split(/\s+/)
    .filter(Boolean)
    .join(" ")
    .slice(0, 80);
  if (!words) return "no-name";
  const typed = words.replace(/[+^%~(){}\[\]]/g, (c) => `{${c}}`);
  return osuKeys(`{BACKSPACE 100}${typed}`);
});
const songsDirFor = (file) => (currentMap && currentMap.songs && fs.existsSync(currentMap.songs) ? currentMap.songs : path.dirname(path.dirname(file)));
async function uniqueDir(base) {
  let dir = base, n = 2;
  while (fs.existsSync(dir)) dir = `${base} (${n++})`;
  await fs.promises.mkdir(dir, { recursive: true });
  return dir;
}
async function readOsu(file) {
  if (!/\.osu$/i.test(String(file))) throw new Error("Not an .osu file");
  return fs.promises.readFile(file, "utf8");
}
function mapSummary(file, text) {
  const doc = maptools.parseOsuFile(text), i = maptools.info(doc);
  return { file, ...i, bpm: maptools.mainBpm(doc), length: maptools.lastNoteTime(text), audioExists: !!i.audio && fs.existsSync(path.join(path.dirname(file), i.audio)) };
}
ipcMain.handle("toolsInfo", async () => {
  let map = null;
  if (currentMap && fs.existsSync(currentMap.file)) {
    try {
      map = mapSummary(currentMap.file, await readOsu(currentMap.file));
    } catch {}
  }
  return { map, ffmpeg: await findFfmpeg(), songs: currentMap && currentMap.songs };
});
ipcMain.handle("toolsPickOsu", async (e, multi) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { title: "Choose a map", defaultPath: currentMap ? path.dirname(currentMap.file) : undefined, properties: multi ? ["openFile", "multiSelections"] : ["openFile"], filters: [{ name: "osu! maps", extensions: ["osu"] }] });
  if (r.canceled) return [];
  const out = [];
  for (const f of r.filePaths) {
    try {
      out.push(mapSummary(f, await readOsu(f)));
    } catch {}
  }
  return out;
});
ipcMain.handle("toolsMapInfo", async (_e, file) => mapSummary(file, await readOsu(file)));
// rate-changed copies next to the original: new .osu files and their audio
// rate-changed copies: of one difficulty, or of every osu!mania difficulty in a folder (a song, or a
// pack). Each audio file is re-encoded once per rate and shared by the difficulties that use it.
async function osuFilesIn(dir) {
  const out = [];
  for (const n of await fs.promises.readdir(dir)) {
    if (!/\.osu$/i.test(n)) continue;
    const f = path.join(dir, n);
    try {
      const t = await fs.promises.readFile(f, "utf8");
      const i = maptools.info(maptools.parseOsuFile(t));
      // leave out rate copies already made
      if (i.mode === 3 && !/\bkmt_rate\b/.test(i.tags)) out.push(f);
    } catch {}
  }
  return out;
}
ipcMain.handle("toolsPickFolder", async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { title: "Choose a song or pack folder", defaultPath: currentMap ? path.dirname(currentMap.file) : undefined, properties: ["openDirectory"] });
  if (r.canceled || !r.filePaths[0]) return null;
  return { folder: r.filePaths[0], maps: (await osuFilesIn(r.filePaths[0])).length };
});
ipcMain.handle("toolsRate", async (e, { file, folder, rates, pitch, name, od, hp }) => {
  const tpl = name == null || name === "" ? maptools.RATE_NAME : String(name);
  const bad = maptools.checkRateName(tpl);
  if (bad) throw new Error(`Difficulty name: ${bad}`);
  for (const [k, v] of [["OD", od], ["HP", hp]]) if (v != null && String(v).trim() !== "" && String(v).trim().toLowerCase() !== "keep" && maptools.odhp(v) == null) throw new Error(`${k} needs to be "keep" or a number from 0 to 10.`);
  const wantMsd = /\{msd\}/i.test(tpl);
  const ff = await findFfmpeg();
  if (!ff) throw new Error("FFmpeg is missing from this install. Download the app again from GitHub.");
  const files = folder ? await osuFilesIn(folder) : [file];
  if (!files.length) throw new Error("No osu!mania difficulties in that folder.");
  const list = [...new Set((rates || []).map((r) => Math.round(+r * 1000) / 1000))].filter((r) => r >= 0.25 && r <= 4 && r !== 1).slice(0, 128);
  const out = [];
  const jobs = files.length * list.length;
  let done = 0;
  for (const f of files) {
    const text = await readOsu(f);
    const dir = path.dirname(f), src = maptools.info(maptools.parseOsuFile(text));
    const audioSrc = path.join(dir, src.audio);
    if (!src.audio || !fs.existsSync(audioSrc)) {
      if (!folder) throw new Error(`The map's audio (${src.audio || "none"}) isn't in its folder.`);
      out.push({ file: f, skipped: "audio missing" });
      continue;
    }
    for (const r of list) {
      const audioName = `${path.parse(src.audio).name} ${maptools.rateTag(r)}${pitch ? " pitch" : ""}.mp3`;
      let msd = null;
      if (wantMsd) {
        const x = await helperCall({ cmd: "dan", text, rate: r, od: null }, 20000);
        if (x && !x.error && x.msd != null) msd = x.msd;
      }
      const res = maptools.rateMap(text, r, audioName, pitch, { name: tpl, msd, od, hp });
      const target = path.join(dir, maptools.osuName(res.info));
      if (fs.existsSync(target)) {
        out.push({ rate: r, file: target, skipped: "already there" });
        done++;
        continue;
      }
      const audioDst = path.join(dir, audioName);
      if (!fs.existsSync(audioDst)) await maptools.rateAudio(ff, audioSrc, audioDst, r, pitch, (fr) => toolsProgress(e, { phase: "rate", i: done, n: jobs, f: fr }));
      await fs.promises.writeFile(target, res.text);
      out.push({ rate: r, file: target });
      done++;
      toolsProgress(e, { phase: "rate", i: done, n: jobs, f: 0 });
    }
  }
  return { items: out, refreshed: out.some((x) => !x.skipped) ? await refreshOsu() : null };
});
// a practice pack: difficulties copied (with their audio and background) into one song folder of
// their own, "KMT Practice - name", which osu! lists as one set
// The difficulty name can get its main pattern added, "[Hard] (Chordjack 62%)" (label, on by default).
const PATTERN_NAMES = { stream: "Stream", jumpstream: "Jumpstream", handstream: "Handstream", jack: "Jacks", chordjack: "Chordjack", ln: "LN" };
function mainPattern(file, text) {
  let pats = null;
  try {
    const d = library.describe(file, text);
    pats = d && d.patterns;
  } catch {}
  if (!pats) return null;
  const total = Object.values(pats).reduce((a, b) => a + b, 0);
  const top = Object.entries(pats).sort((a, b) => b[1] - a[1])[0];
  if (!total || !top) return null;
  return `${PATTERN_NAMES[top[0]] || top[0]} ${Math.round((top[1] / total) * 100)}%`;
}
async function packOne(file, name, label) {
  const text = await readOsu(file);
  const doc = maptools.parseOsuFile(text), src = maptools.info(doc), dir = path.dirname(file);
  const folder = path.join(songsDirFor(file), maptools.safeName(`KMT Practice - ${name}`));
  await fs.promises.mkdir(folder, { recursive: true });
  const tag = require("crypto").createHash("md5").update(dir).digest("hex").slice(0, 8);
  if (src.audio && fs.existsSync(path.join(dir, src.audio))) {
    const a = `${tag} ${path.basename(src.audio)}`;
    if (!fs.existsSync(path.join(folder, a))) await fs.promises.copyFile(path.join(dir, src.audio), path.join(folder, a));
    maptools.setKV(doc, "General", "AudioFilename", a);
  }
  const ev = doc.sections.find((x) => x.name === "Events");
  if (ev) {
    ev.lines = await Promise.all(
      ev.lines.map(async (l) => {
        const m = l.trim().match(/^0,0,"([^"]+)"(.*)$/);
        if (!m || !fs.existsSync(path.join(dir, m[1]))) return l;
        const b = `${tag} ${path.basename(m[1])}`;
        if (!fs.existsSync(path.join(folder, b))) await fs.promises.copyFile(path.join(dir, m[1]), path.join(folder, b)).catch(() => {});
        return `0,0,"${b}"${m[2]}`;
      })
    );
  }
  maptools.setKV(doc, "Metadata", "BeatmapID", "0");
  maptools.setKV(doc, "Metadata", "BeatmapSetID", "-1");
  const tags = maptools.getKV(doc, "Metadata", "Tags") || "";
  if (!/\bkmt_practice\b/.test(tags)) maptools.setKV(doc, "Metadata", "Tags", `${tags} kmt_practice`.trim());
  const pat = label !== false && !/ \([A-Za-z]+ \d+%\)$/.test(src.version) ? mainPattern(file, text) : null;
  if (pat) maptools.setKV(doc, "Metadata", "Version", (src.version = `${src.version} (${pat})`));
  const target = path.join(folder, maptools.osuName(src));
  if (fs.existsSync(target)) return { file: target, skipped: "already in the pack", folder };
  await fs.promises.writeFile(target, maptools.writeOsuFile(doc));
  return { file: target, folder, pattern: pat };
}
// one map (file) or a queue of them (files), copied together; osu! is refreshed once at the end
ipcMain.handle("toolsPack", async (e, { file, files, pack, label }) => {
  const name = maptools.safeName(pack || "Practice") || "Practice";
  const list = (files && files.length ? files : [file]).filter(Boolean);
  if (!list.length) throw new Error("No maps to add.");
  const items = [];
  for (let i = 0; i < list.length; i++) {
    try {
      items.push(await packOne(list[i], name, label));
    } catch (err) {
      if (list.length === 1) throw err;
      items.push({ file: list[i], skipped: String(err.message || err) });
    }
    toolsProgress(e, { phase: "split", i: i + 1, n: list.length });
  }
  const folder = (items.find((x) => x.folder) || {}).folder;
  return { items, refreshed: items.some((x) => !x.skipped) ? await refreshOsu() : null, folder };
});
// a song or pack folder zipped into an .osz (osu! imports it when you open it)
ipcMain.handle("toolsPickSongFolder", async (e, title) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { title: title || "Choose a song or pack folder", defaultPath: currentMap ? path.dirname(currentMap.file) : songsFolder() || undefined, properties: ["openDirectory"] });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
});
ipcMain.handle("toolsExportOsz", async (e, { folder }) => {
  if (!folder || !fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) throw new Error("Choose a folder first.");
  if (!fs.readdirSync(folder).some((n) => /\.osu$/i.test(n))) throw new Error("That folder has no .osu files, so it isn't a song folder.");
  const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), { title: "Save the .osz", defaultPath: path.join(app.getPath("desktop"), `${maptools.safeName(path.basename(folder))}.osz`), filters: [{ name: "osu! beatmap", extensions: ["osz"] }] });
  if (r.canceled || !r.filePath) return null;
  const out = /\.osz$/i.test(r.filePath) ? r.filePath : `${r.filePath}.osz`;
  const z = await maptools.zipFolder(folder, out, (f) => toolsProgress(e, { phase: "marathon", f }));
  return { file: out, ...z };
});

// ---------- mods: Full LN / No LN copies and background changes ----------
// the song folders a choice covers: a folder with .osu files is one song; otherwise its subfolders
// that have .osu files (a Songs folder or a folder of songs), up to 3000
async function songFoldersIn(folder) {
  const has = async (d) => (await fs.promises.readdir(d).catch(() => [])).some((n) => /\.osu$/i.test(n));
  if (await has(folder)) return [folder];
  const out = [];
  for (const d of await fs.promises.readdir(folder, { withFileTypes: true }).catch(() => [])) {
    if (out.length >= 3000) break;
    if (d.isDirectory() && (await has(path.join(folder, d.name)))) out.push(path.join(folder, d.name));
  }
  return out;
}
ipcMain.handle("modsPickFolder", async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { title: "Choose a song folder, or a folder of songs", defaultPath: currentMap ? path.dirname(currentMap.file) : songsFolder() || undefined, properties: ["openDirectory"] });
  if (r.canceled || !r.filePaths[0]) return null;
  const songs = await songFoldersIn(r.filePaths[0]);
  let maps = 0;
  for (const s of songs) maps += (await fs.promises.readdir(s)).filter((n) => /\.osu$/i.test(n)).length;
  return { folder: r.filePaths[0], songs: songs.length, maps };
});
// kind "full" or "none"; a copy of each difficulty next to it, same audio file
ipcMain.handle("modsLN", async (e, { file, folder, kind, gapBeat, minGap }) => {
  const full = kind === "full";
  let files = [];
  if (folder) {
    for (const s of await songFoldersIn(folder)) for (const n of await fs.promises.readdir(s)) if (/\.osu$/i.test(n)) files.push(path.join(s, n));
  } else if (file) files = [file];
  if (!files.length) throw new Error(folder ? "No maps in that folder." : "Hover a map in osu!'s song select first.");
  const out = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    toolsProgress(e, { phase: "split", i, n: files.length });
    let text;
    try {
      text = await readOsu(f);
    } catch {
      continue;
    }
    const src = maptools.info(maptools.parseOsuFile(text));
    if (src.mode !== 3) {
      if (!folder) throw new Error("That isn't an osu!mania map.");
      continue;
    }
    // copies already made aren't made again
    if (/\b(kmt_fullln|kmt_noln)\b/.test(src.tags)) continue;
    const res = full ? maptools.fullLN(text, { gapBeat, minGap }) : maptools.noLN(text);
    if (!full && !res.had) {
      out.push({ file: f, skipped: "no long notes" });
      continue;
    }
    const target = path.join(path.dirname(f), maptools.osuName(res.info));
    if (fs.existsSync(target)) {
      out.push({ file: target, skipped: "already there" });
      continue;
    }
    await fs.promises.writeFile(target, res.text);
    out.push({ file: target, notes: res.notes, lns: res.lns });
  }
  return { items: out, refreshed: out.some((x) => !x.skipped) ? await refreshOsu() : null };
});
ipcMain.handle("bgPickImage", async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { title: "Choose a picture", properties: ["openFile"], filters: [{ name: "Pictures", extensions: ["jpg", "jpeg", "png"] }] });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
});
const bgBackupsDir = () => path.join(app.getPath("userData"), "background-backups");
// how: "color" (color "#rrggbb"), "blur" (blur 0-40, dim 0-90 %), "picture" (picture path).
// apply: "lines" (a new image file, and every difficulty's [Events] line points at it) or "file"
// (the existing background image is overwritten). Every changed file is backed up first.
ipcMain.handle("bgApply", async (e, { file, folder, how, color, blur, dim, picture, apply }) => {
  const songs = folder ? await songFoldersIn(folder) : file ? [path.dirname(file)] : [];
  if (!songs.length) throw new Error(folder ? "No songs in that folder." : "Hover a map in osu!'s song select first.");
  if (how === "picture" && !(picture && fs.existsSync(picture))) throw new Error("Choose a picture first.");
  const ff = await findFfmpeg();
  if (how === "blur" && !ff) throw new Error("FFmpeg is missing from this install, and it's needed to blur or darken.");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const bdir = path.join(bgBackupsDir(), stamp);
  await fs.promises.mkdir(bdir, { recursive: true });
  const manifest = { at: Date.now(), how, apply, color, blur, dim, picture: picture ? path.basename(picture) : "", files: [], created: [] };
  let nb = 0;
  const backup = async (f) => {
    if (manifest.files.some((x) => x.file === f)) return;
    const copy = `${String(nb++).padStart(4, "0")}${path.extname(f)}`;
    await fs.promises.copyFile(f, path.join(bdir, copy));
    manifest.files.push({ file: f, copy });
  };
  const blurArgs = () => {
    const b = Math.max(0, Math.min(40, +blur || 0)), d = Math.max(0, Math.min(90, +dim || 0)) / 100;
    const f = [];
    if (b > 0) f.push(`gblur=sigma=${b}`);
    if (d > 0) f.push(`colorchannelmixer=rr=${(1 - d).toFixed(3)}:gg=${(1 - d).toFixed(3)}:bb=${(1 - d).toFixed(3)}`);
    return f.length ? f.join(",") : "null";
  };
  // makes the new picture at dst (its extension says the format) from src (the current background)
  const makeImage = async (src, dst) => {
    const tmp = `${dst}.kmt-tmp${path.extname(dst)}`;
    if (how === "color") {
      const png = maptools.solidPng(1920, 1080, color);
      if (/\.png$/i.test(dst) || !ff) await fs.promises.writeFile(tmp, png);
      else {
        const p = `${tmp}.png`;
        await fs.promises.writeFile(p, png);
        await maptools.run(ff, ["-hide_banner", "-y", "-i", p, "-q:v", "2", tmp]).finally(() => fs.promises.unlink(p).catch(() => {}));
      }
    } else if (how === "blur") {
      await maptools.run(ff, ["-hide_banner", "-y", "-i", src, "-vf", blurArgs(), "-frames:v", "1", "-q:v", "2", tmp]);
    } else if (path.extname(picture).toLowerCase() === path.extname(dst).toLowerCase() || !ff) await fs.promises.copyFile(picture, tmp);
    else await maptools.run(ff, ["-hide_banner", "-y", "-i", picture, "-frames:v", "1", "-q:v", "2", tmp]);
    await fs.promises.rename(tmp, dst);
  };
  const out = [];
  for (let si = 0; si < songs.length; si++) {
    const dir = songs[si];
    toolsProgress(e, { phase: "split", i: si, n: songs.length });
    try {
      const osus = (await fs.promises.readdir(dir)).filter((n) => /\.osu$/i.test(n)).map((n) => path.join(dir, n));
      const texts = {};
      for (const f of osus) texts[f] = await fs.promises.readFile(f, "utf8");
      const bgs = [...new Set(Object.values(texts).map(maptools.bgOf).filter((b) => b && fs.existsSync(path.join(dir, b))))];
      if (how === "blur" && !bgs.length) {
        out.push({ file: dir, skipped: "no background to blur" });
        continue;
      }
      if (apply === "file" && bgs.length) {
        // overwrite each background image in place, keeping its name and format
        for (const b of bgs) {
          const f = path.join(dir, b);
          await backup(f);
          await makeImage(path.join(bdir, manifest.files.find((x) => x.file === f).copy), f);
        }
        out.push({ file: path.join(dir, bgs[0]), images: bgs.length });
      } else {
        const ext = how === "picture" ? path.extname(picture).toLowerCase() || ".jpg" : how === "color" ? ".png" : ".jpg";
        let name = `kmt-bg${ext}`;
        for (let n = 2; fs.existsSync(path.join(dir, name)); n++) name = `kmt-bg ${n}${ext}`;
        const dst = path.join(dir, name);
        await makeImage(bgs[0] ? path.join(dir, bgs[0]) : null, dst);
        manifest.created.push(dst);
        let changed = 0;
        for (const f of osus) {
          const next = maptools.setBg(texts[f], name);
          if (next === texts[f]) continue;
          await backup(f);
          await fs.promises.writeFile(f, next);
          changed++;
        }
        out.push({ file: dst, maps: changed });
      }
    } catch (err) {
      if (songs.length === 1) {
        await fs.promises.writeFile(path.join(bdir, "manifest.json"), JSON.stringify(manifest, null, 2));
        throw err;
      }
      out.push({ file: dir, skipped: String(err.message || err).slice(0, 120) });
    }
  }
  await fs.promises.writeFile(path.join(bdir, "manifest.json"), JSON.stringify(manifest, null, 2));
  return { items: out, backup: stamp, refreshed: out.some((x) => !x.skipped) ? await refreshOsu() : null };
});
ipcMain.handle("bgBackups", async () => {
  try {
    const names = (await fs.promises.readdir(bgBackupsDir())).sort().reverse();
    const out = [];
    for (const n of names.slice(0, 50)) {
      try {
        const m = JSON.parse(await fs.promises.readFile(path.join(bgBackupsDir(), n, "manifest.json"), "utf8"));
        if (!m.files.length && !m.created.length) continue;
        const songs = new Set([...m.files.map((x) => path.dirname(x.file)), ...m.created.map((x) => path.dirname(x))]);
        out.push({ id: n, at: m.at, how: m.how, apply: m.apply, color: m.color, picture: m.picture, songs: songs.size, files: m.files.length, restored: !!m.restored });
      } catch {}
    }
    return out;
  } catch {
    return [];
  }
});
// puts the backed-up files back and removes the pictures that change made
ipcMain.handle("bgRestore", async (_e, id) => {
  const dir = path.join(bgBackupsDir(), path.basename(String(id)));
  const m = JSON.parse(await fs.promises.readFile(path.join(dir, "manifest.json"), "utf8"));
  let n = 0;
  for (const x of m.files) {
    await fs.promises.copyFile(path.join(dir, path.basename(x.copy)), x.file);
    n++;
  }
  for (const f of m.created || []) if (/[\\/]kmt-bg( \d+)?\.(png|jpe?g)$/i.test(f)) await fs.promises.unlink(f).catch(() => {});
  m.restored = Date.now();
  await fs.promises.writeFile(path.join(dir, "manifest.json"), JSON.stringify(m, null, 2));
  return { restored: n, refreshed: await refreshOsu() };
});
// chart conversion: Quaver and StepMania charts into a new song folder each (per source folder)
ipcMain.handle("toolsPickCharts", async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { title: "Choose Quaver or StepMania charts", properties: ["openFile", "multiSelections"], filters: [{ name: "Charts", extensions: ["qua", "sm", "ssc"] }] });
  return r.canceled ? [] : r.filePaths;
});
// ---------- new maps into lazer ----------
// lazer has no Songs folder: it keeps maps in its own file store and only takes new ones as .osz
// imports. So for lazer, new song folders are made in a temporary folder, zipped into .osz files
// and handed to osu!lazer (a running lazer imports them; a closed one starts and imports them).
function lazerExe() {
  const la = process.env.LOCALAPPDATA;
  const c = la ? [path.join(la, "osulazer", "current", "osu!.exe"), path.join(la, "osulazer", "osu!.exe")] : [];
  return c.find((f) => fs.existsSync(f)) || null;
}
async function lazerStaging() {
  const dir = path.join(app.getPath("temp"), "kits-mania-lazer-import", String(Date.now()));
  await fs.promises.mkdir(dir, { recursive: true });
  return dir;
}
async function importIntoLazer(folders) {
  const osz = [];
  for (const f of folders) {
    const out = `${f}.osz`;
    await maptools.zipFolder(f, out);
    osz.push(out);
  }
  if (!osz.length) return { how: "none", files: [] };
  const exe = lazerExe();
  if (exe) {
    try {
      require("child_process").spawn(exe, osz, { detached: true, stdio: "ignore", windowsHide: false }).unref();
      return { how: "lazer", files: osz };
    } catch {}
  }
  // no lazer found where it's normally installed: open them with whatever opens .osz files
  for (const f of osz) await shell.openPath(f);
  return { how: "open", files: osz };
}
// lazer, when tosu is reading lazer or there's no stable Songs folder but lazer is installed
function writeToLazer() {
  const songs = songsFolder();
  if (osuIsLazer || (currentMap && currentMap.lazer)) return true;
  return (!songs || !fs.existsSync(songs)) && !!lazerimport.findFolder(settings.lazerFolder);
}

ipcMain.handle("toolsConvert", async (_e, { files, od }) => {
  const toLazer = writeToLazer();
  const songs = toLazer ? await lazerStaging() : songsFolder();
  if (!songs || !fs.existsSync(songs)) throw new Error("The Songs folder isn't known yet. Open osu! with tosu running and hover a map.");
  const out = [];
  const folders = new Map();
  for (const f of files || []) {
    const ext = path.extname(f).toLowerCase();
    let charts;
    try {
      charts = convert.convertText(await fs.promises.readFile(f, "utf8"), ext);
    } catch (err) {
      out.push({ file: f, skipped: err.message });
      continue;
    }
    if (!charts.length) {
      out.push({ file: f, skipped: "no charts osu!mania can play (4K to 10K)" });
      continue;
    }
    const src = path.dirname(f);
    for (const c of charts) {
      // one song folder per song (a folder of charts can hold more than one song)
      const songKey = `${src}|${(c.meta.artist || "").toLowerCase()}|${(c.meta.title || "").toLowerCase()}|${(c.meta.audio || "").toLowerCase()}`;
      let folder = folders.get(songKey);
      if (!folder) {
        folder = await uniqueDir(path.join(songs, maptools.safeName(`KMT Converted - ${c.meta.artist || "Unknown"} - ${c.meta.title || path.basename(src)}`)));
        folders.set(songKey, folder);
      }
      for (const asset of [c.meta.audio, c.meta.bg]) {
        if (!asset) continue;
        const a = path.resolve(src, asset);
        if (a.startsWith(src + path.sep) && fs.existsSync(a) && !fs.existsSync(path.join(folder, path.basename(a)))) await fs.promises.copyFile(a, path.join(folder, path.basename(a))).catch(() => {});
      }
      c.meta.audio = path.basename(c.meta.audio || "");
      c.meta.bg = c.meta.bg ? path.basename(c.meta.bg) : "";
      let target = path.join(folder, maptools.osuName({ artist: c.meta.artist, title: c.meta.title, creator: c.meta.creator, version: c.meta.version }));
      // two charts with the same name (two Edits at the same level) get their own difficulties
      for (let n = 2, v = c.meta.version; fs.existsSync(target); n++) target = path.join(folder, maptools.osuName({ artist: c.meta.artist, title: c.meta.title, creator: c.meta.creator, version: (c.meta.version = `${v} (${n})`) }));
      await fs.promises.writeFile(target, convert.toOsu(c, od != null && od !== "" && isFinite(+od) ? +od : null));
      out.push({ file: target, notes: c.notes.length, keys: c.keys });
    }
  }
  if (toLazer) {
    const lazer = await importIntoLazer([...folders.values()]);
    return { items: out, refreshed: null, lazer };
  }
  return { items: out, refreshed: out.some((x) => !x.skipped) ? await refreshOsu() : null };
});
ipcMain.handle("toolsPacks", async () => {
  const songs = currentMap && currentMap.songs;
  if (!songs || !fs.existsSync(songs)) return [];
  const out = [];
  for (const n of await fs.promises.readdir(songs)) {
    const m = n.match(/^KMT Practice - (.+)$/);
    if (!m) continue;
    let maps = 0;
    try {
      maps = (await fs.promises.readdir(path.join(songs, n))).filter((x) => /\.osu$/i.test(x)).length;
    } catch {}
    out.push({ name: m[1], maps });
  }
  return out;
});
// split at breaks: one difficulty per part in the same folder, or separate songs with cut audio
ipcMain.handle("toolsSplit", async (e, { file, mode, minGap }) => {
  const text = await readOsu(file);
  const doc = maptools.parseOsuFile(text), src = maptools.info(doc);
  const parts = maptools.splitParts(doc, Math.max(1000, +minGap || 4000));
  if (parts.length < 2) throw new Error("No breaks or long gaps found to split at.");
  const out = [];
  if (mode !== "songs") {
    for (let i = 0; i < parts.length; i++) {
      const version = `${src.version} (Part ${i + 1})`;
      const target = path.join(path.dirname(file), maptools.osuName({ ...src, version }));
      if (fs.existsSync(target)) out.push({ file: target, skipped: "already there" });
      else {
        await fs.promises.writeFile(target, maptools.subMap(text, parts[i], version, 0));
        out.push({ file: target, notes: parts[i].objs.length });
      }
    }
    return { items: out, refreshed: out.some((x) => !x.skipped) ? await refreshOsu() : null };
  }
  const ff = await findFfmpeg();
  if (!ff) throw new Error("FFmpeg is missing from this install. Download the app again from GitHub.");
  const dir = path.dirname(file), audioSrc = path.join(dir, src.audio);
  if (!fs.existsSync(audioSrc)) throw new Error(`The map's audio (${src.audio}) isn't in its folder.`);
  const bgLine = (maptools.parseOsuFile(text).sections.find((x) => x.name === "Events") || { lines: [] }).lines.find((l) => /^0,0,"/.test(l.trim()));
  const bg = bgLine ? bgLine.split('"')[1] : null;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i], from = Math.max(0, p.start - 2000), to = p.end + 2000;
    const folder = await uniqueDir(path.join(songsDirFor(file), maptools.safeName(`${path.basename(dir)} (Part ${i + 1})`)));
    toolsProgress(e, { phase: "split", i, n: parts.length });
    await maptools.cutAudio(ff, audioSrc, path.join(folder, "audio.mp3"), from, to);
    if (bg && fs.existsSync(path.join(dir, bg))) await fs.promises.copyFile(path.join(dir, bg), path.join(folder, path.basename(bg))).catch(() => {});
    let t = maptools.subMap(text, p, `${src.version} (Part ${i + 1})`, from);
    const d2 = maptools.parseOsuFile(t);
    maptools.setKV(d2, "General", "AudioFilename", "audio.mp3");
    maptools.setKV(d2, "Metadata", "Title", `${src.title} (Part ${i + 1})`);
    maptools.setKV(d2, "Metadata", "BeatmapSetID", "-1");
    t = maptools.writeOsuFile(d2);
    const target = path.join(folder, maptools.osuName({ ...src, title: `${src.title} (Part ${i + 1})`, version: `${src.version} (Part ${i + 1})` }));
    await fs.promises.writeFile(target, t);
    out.push({ file: target, notes: p.objs.length });
  }
  return { items: out, refreshed: await refreshOsu() };
});
// a marathon: maps of the same key count one after another, in a new song folder. Each entry can
// have its own rate (the audio sped up, with or without pitch) and a cut (from/to in ms of the song
// as it is, before the rate); the gap is seconds of silence, or beats of the next song's BPM.
ipcMain.handle("toolsMarathon", async (e, { files, songs, gap, gapUnit, pitch, title, artist, creator, version, od, hp }) => {
  const list = (songs && songs.length ? songs : (files || []).map((file) => ({ file }))).filter((x) => x && x.file);
  if (list.length < 2) throw new Error("Choose at least two maps.");
  const ff = await findFfmpeg();
  if (!ff) throw new Error("FFmpeg is missing from this install. Download the app again from GitHub.");
  const maps = [];
  for (const [n, s] of list.entries()) {
    const f = s.file;
    const raw = await readOsu(f);
    const i = maptools.info(maptools.parseOsuFile(raw));
    if (i.mode !== 3) throw new Error(`${path.basename(f)} isn't an osu!mania map.`);
    const audio = path.join(path.dirname(f), i.audio);
    if (!i.audio || !fs.existsSync(audio)) throw new Error(`The audio of ${path.basename(f)} is missing.`);
    const rate = s.rate == null || s.rate === "" ? 1 : Math.round(+s.rate * 1000) / 1000;
    if (!isFinite(rate) || rate < 0.25 || rate > 4) throw new Error(`Song ${n + 1} (${i.title}): the rate needs to be from 0.25 to 4.`);
    const { ms: audioMs, hz } = await maptools.probe(ff, audio);
    const from = s.from == null || s.from === "" ? 0 : +s.from;
    // an end past the song's audio is the end of the audio
    let to = s.to == null || s.to === "" ? null : +s.to;
    if (to != null && audioMs && to > audioMs) to = Math.round(audioMs);
    if (!isFinite(from) || from < 0 || (to != null && (!isFinite(to) || to <= from + 1000))) throw new Error(`Song ${n + 1} (${i.title}): the part needs to end at least a second after it starts.`);
    // the map at its rate (times divided by the rate); the cut is then in that time too
    const text = rate === 1 ? raw : maptools.rateMap(raw, rate, null, !!pitch).text;
    const objs = maptools.objects(maptools.parseOsuFile(text)).filter((o) => o.t >= from / rate - 0.5 && (to == null || o.t <= to / rate + 0.5));
    if (!objs.length) throw new Error(`Song ${n + 1} (${i.title}) has no notes in that part.`);
    const lastEnd = Math.max(...objs.map((o) => (o.end != null ? o.end : o.t)));
    const start = from / rate;
    // without an end: up to the last note plus a bit; with one: there (or after a hold that runs past it)
    const end = to == null ? lastEnd + 1500 : Math.max(to / rate, lastEnd + 300);
    maps.push({ file: f, text, info: i, audio, rate, start, end, length: end - start, hz });
  }
  if (new Set(maps.map((m) => m.info.keys)).size > 1) throw new Error("All the maps need the same key count.");
  const beats = gapUnit === "beats";
  const gv = Math.max(0, +gap || 0);
  // the gap before each song: seconds, or beats of the red line that song starts with
  const gapBefore = (m) => {
    if (!beats) return Math.min(30000, (gap == null || gap === "" ? 3 : gv) * 1000);
    const red = maptools.timingPoints(maptools.parseOsuFile(m.text)).filter((t) => t.uninherited && t.beat > 0).sort((a, b) => a.t - b.t);
    const r = red.filter((t) => t.t <= m.start).pop() || red[0];
    return Math.min(60000, Math.min(64, gv) * (r ? r.beat : 500));
  };
  let at = 0;
  maps.forEach((m, k) => {
    if (k > 0) at += (m.gapBefore = gapBefore(m));
    m.offset = at;
    at += m.length;
  });
  const name = maptools.safeName(title || "Marathon") || "Marathon";
  const folder = await uniqueDir(path.join(songsDirFor(list[0].file), maptools.safeName(`KMT Marathon - ${name}`)));
  toolsProgress(e, { phase: "marathon", f: 0 });
  await maptools.joinAudio(ff, maps.map((m, k) => ({ file: m.audio, from: m.start * m.rate, to: m.end * m.rate, rate: m.rate, pitch: !!pitch, hz: m.hz, gapAfter: k < maps.length - 1 ? maps[k + 1].gapBefore : 0 })), path.join(folder, "audio.mp3"), (f) => toolsProgress(e, { phase: "marathon", f }));
  const first = maps[0];
  const bgLine = (maptools.parseOsuFile(first.text).sections.find((x) => x.name === "Events") || { lines: [] }).lines.find((l) => /^0,0,"/.test(l.trim()));
  const bg = bgLine ? bgLine.split('"')[1] : null;
  if (bg && fs.existsSync(path.join(path.dirname(first.file), bg))) await fs.promises.copyFile(path.join(path.dirname(first.file), bg), path.join(folder, path.basename(bg))).catch(() => {});
  const ov = maptools.odhp(od), hv = maptools.odhp(hp);
  const meta = { audio: "audio.mp3", title: name, artist: maptools.safeName(artist || "Various Artists"), creator: maptools.safeName(creator || first.info.creator), version: maptools.safeName(version || `${maps.length} songs`), od: ov, hp: hv };
  const text = maptools.marathonMap(maps, meta);
  const target = path.join(folder, maptools.osuName(meta));
  await fs.promises.writeFile(target, text);
  return { items: [{ file: target, folder, songs: maps.length, minutes: Math.round(at / 60000), ms: Math.round(at) }], refreshed: await refreshOsu() };
});
// fill the marathon list from a folder (a pack, a song, or a folder of songs): its osu!mania maps
// with a difficulty number to order them by: MSD from the library if every map has one, else star
// rating, else notes per second
ipcMain.handle("toolsMarathonFolder", async (e, { hardestOnly, noRates } = {}) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { title: "Choose a pack or a folder of songs", defaultPath: currentMap ? path.dirname(path.dirname(currentMap.file)) : undefined, properties: ["openDirectory"] });
  if (r.canceled || !r.filePaths[0]) return null;
  const root = r.filePaths[0];
  const files = [];
  const walk = async (dir, depth) => {
    let names;
    try {
      names = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of names) {
      if (files.length >= 2000) return;
      const f = path.join(dir, d.name);
      if (d.isDirectory() && depth < 1) await walk(f, depth + 1);
      else if (d.isFile() && /\.osu$/i.test(d.name)) files.push(f);
    }
  };
  await walk(root, 0);
  let lib = new Map();
  try {
    lib = new Map(library.list().map((m) => [path.resolve(m.file).toLowerCase(), m]));
  } catch {}
  let maps = [], rates = 0;
  for (const f of files) {
    try {
      const text = await readOsu(f);
      const sum = mapSummary(f, text);
      if (sum.mode !== 3 || /\bkmt_marathon\b/.test(sum.tags) || !sum.audioExists) continue;
      if (noRates && /\bkmt_rate\b/.test(sum.tags)) {
        rates++;
        continue;
      }
      const objs = maptools.objects(maptools.parseOsuFile(text));
      if (objs.length < 2) continue;
      const first = Math.min(...objs.map((o) => o.t));
      const rec = lib.get(path.resolve(f).toLowerCase());
      const secs = Math.max(1, (sum.length - first) / 1000);
      maps.push({ ...sum, notes: objs.length, nps: Math.round((objs.length / secs) * 100) / 100, msd: rec && rec.msd != null ? rec.msd : null, stars: rec && rec.stars != null ? rec.stars : null, song: `${sum.artist}\n${sum.title}`.toLowerCase() });
    } catch {}
  }
  if (!maps.length) throw new Error("No osu!mania maps with their audio in that folder.");
  // the most common key count; the others are left out
  const byKeys = new Map();
  for (const m of maps) byKeys.set(m.keys, (byKeys.get(m.keys) || 0) + 1);
  const keys = [...byKeys.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const otherKeys = maps.filter((m) => m.keys !== keys).length;
  maps = maps.filter((m) => m.keys === keys);
  const by = maps.every((m) => m.msd != null) ? "msd" : maps.every((m) => m.stars != null) ? "stars" : "nps";
  for (const m of maps) m.diff = m[by];
  // one difficulty per song (by artist and title, so copies in practice packs count as the same song): the hardest
  let samesong = 0;
  if (hardestOnly) {
    const best = new Map();
    for (const m of maps) if (!best.has(m.song) || best.get(m.song).diff < m.diff) best.set(m.song, m);
    samesong = maps.length - best.size;
    maps = [...best.values()];
  }
  for (const m of maps) delete m.song;
  return { folder: root, by, keys, otherKeys, samesong, rates, maps: maps.slice(0, 200), more: Math.max(0, maps.length - 200) };
});
// batch metadata: every .osu in a folder (and its folders, two levels down)
ipcMain.handle("metaPickFolder", async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { title: "Choose a song folder (or your Songs folder)", defaultPath: currentMap ? path.dirname(currentMap.file) : undefined, properties: ["openDirectory"] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle("metaScan", async (_e, folder) => {
  const out = [];
  const walk = async (dir, depth) => {
    let names;
    try {
      names = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of names) {
      if (out.length >= 3000) return;
      const f = path.join(dir, d.name);
      if (d.isDirectory() && depth < 2) await walk(f, depth + 1);
      else if (d.isFile() && /\.osu$/i.test(d.name)) {
        try {
          const i = maptools.info(maptools.parseOsuFile(await fs.promises.readFile(f, "utf8")));
          out.push({ file: f, rel: path.relative(folder, f), ...i });
        } catch {}
      }
    }
  };
  await walk(folder, 0);
  return out;
});
const backupsDir = () => path.join(app.getPath("userData"), "metadata-backups");
ipcMain.handle("metaApply", async (_e, { files, changes }) => {
  if (!files || !files.length) throw new Error("No maps chosen.");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const bdir = path.join(backupsDir(), stamp);
  await fs.promises.mkdir(bdir, { recursive: true });
  const manifest = [];
  let n = 0;
  for (const f of files) {
    if (!/\.osu$/i.test(f)) continue;
    const text = await fs.promises.readFile(f, "utf8");
    const next = maptools.editMeta(text, changes);
    if (next === text) continue;
    const copy = path.join(bdir, `${String(n).padStart(4, "0")}.osu`);
    await fs.promises.writeFile(copy, text);
    manifest.push({ file: f, copy: path.basename(copy) });
    await fs.promises.writeFile(f, next);
    n++;
  }
  await fs.promises.writeFile(path.join(bdir, "manifest.json"), JSON.stringify({ at: Date.now(), changes, files: manifest }, null, 2));
  return { changed: n, backup: stamp, refreshed: n ? await refreshOsu() : null };
});
ipcMain.handle("metaBackups", async () => {
  try {
    const names = (await fs.promises.readdir(backupsDir())).sort().reverse();
    const out = [];
    for (const n of names.slice(0, 50)) {
      try {
        const m = JSON.parse(await fs.promises.readFile(path.join(backupsDir(), n, "manifest.json"), "utf8"));
        out.push({ id: n, at: m.at, files: m.files.length, changes: m.changes, restored: !!m.restored });
      } catch {}
    }
    return out;
  } catch {
    return [];
  }
});
ipcMain.handle("metaRestore", async (_e, id) => {
  const dir = path.join(backupsDir(), path.basename(String(id)));
  const m = JSON.parse(await fs.promises.readFile(path.join(dir, "manifest.json"), "utf8"));
  let n = 0;
  for (const x of m.files) {
    await fs.promises.copyFile(path.join(dir, path.basename(x.copy)), x.file);
    n++;
  }
  m.restored = Date.now();
  await fs.promises.writeFile(path.join(dir, "manifest.json"), JSON.stringify(m, null, 2));
  return { restored: n };
});
ipcMain.on("openTools", () => openTools());
ipcMain.handle("showInFolder", (_e, f) => {
  if (typeof f === "string" && fs.existsSync(f)) shell.showItemInFolder(f);
});

// ---------- bug reports: recent errors and the app's details, for "Report a bug" ----------
// Nothing is sent from here: the report page shows the text, and you open it as a GitHub issue
// or copy it yourself. Your Windows user folder and any webhook links are blanked out.
const recentErrors = [];
function noteError(where, msg) {
  const line = `${new Date().toISOString().slice(11, 19)} ${where}: ${String(msg || "").split("\n").slice(0, 3).join(" / ").slice(0, 400)}`;
  if (recentErrors.length && recentErrors[recentErrors.length - 1].endsWith(line.slice(9))) return;
  recentErrors.push(line);
  if (recentErrors.length > 40) recentErrors.shift();
}
process.on("uncaughtExceptionMonitor", (e) => noteError("main", e && (e.stack || e.message)));
process.on("unhandledRejection", (e) => noteError("main", e && (e.stack || e.message || e)));
app.on("web-contents-created", (_e, wc) => {
  wc.on("console-message", (_ev, level, message, line, source) => {
    if (level >= 3) noteError(`${String(source || "page").split(/[\\/]/).pop()}:${line}`, message);
  });
  wc.on("render-process-gone", (_ev, d) => noteError("page", `stopped: ${d && d.reason}`));
});
function redact(text) {
  const os = require("os");
  let s = String(text);
  const home = os.homedir();
  if (home) s = s.split(home).join("%USERPROFILE%").split(home.replace(/\\/g, "/")).join("%USERPROFILE%");
  let user = "";
  try { user = os.userInfo().username; } catch {}
  if (user && user.length > 2) s = s.replace(new RegExp(`([\\\\/])${user.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([\\\\/])`, "gi"), "$1<you>$2");
  return s.replace(/https?:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\/\S+/gi, "[webhook]");
}
function bugDetails() {
  const os = require("os");
  const yes = (v) => (v ? "on" : "off");
  const hv = hoverInfo && hoverInfo.map;
  let maps = 0;
  try { maps = library.list().length; } catch {}
  const lines = [
    `Kits Rhythm Game Tools ${MY_VERSION} (${settings.updateChannel === "beta" ? "beta" : "stable"} channel${app.isPackaged ? "" : ", from source"})`,
    `${os.type()} ${os.release()} ${os.arch()}, Electron ${process.versions.electron}`,
    `Mode: ${settings.mode}${settings.mode === "overlay" ? `, click-through ${yes(settings.clickThrough)}` : ""}; hub on start ${yes(settings.hubOnStart !== false)}; layout ${settings.layoutName || "Default"}`,
    `${tosuState.label}; osu! folder ${osuGame && osuGame.folder ? "found" : "not found yet"}; Hashi ${yes(settings.openHashi)}`,
    `Settings: lazer accuracy ${yes(settings.lazerAcc)}, dan calculator ${yes(settings.showDan !== false)}, prediction ${yes(settings.showPrediction !== false)}, in-game overlay ${yes(settings.ingame)}, LN window ${yes(settings.lnBar)}, Discord webhook ${settings.discordWebhook ? "set" : "not set"} (auto ${yes(settings.discordAuto)}, videos ${yes(settings.discordVideo)}), osu! refresh ${yes(settings.toolsRefresh !== false)}, theme ${settings.theme || "lavender"}`,
    `Saved plays: ${history.all().length}; library: ${maps} maps`,
    hv ? `Hovered map: ${hv.title || ""} [${hv.version || ""}] ${hv.keys || "?"}K (osu! state ${hoverInfo.state})` : `Hovered map: none`,
    "",
    recentErrors.length ? `Recent errors (newest last):\n${recentErrors.join("\n")}` : "Recent errors: none since the app started",
  ];
  return redact(lines.join("\n"));
}
ipcMain.handle("bugDetails", () => bugDetails());
ipcMain.handle("bugOpen", async (_e, title, body) => {
  // GitHub's new-issue page, filled in. Links can't be endlessly long, so a long report is cut
  // there (the Copy button always has all of it)
  const base = "https://github.com/kitsueee/kits-rhythm-game-tools/issues/new";
  let b = String(body || "");
  const make = () => `${base}?title=${encodeURIComponent(String(title || "Bug report").slice(0, 120))}&labels=bug&body=${encodeURIComponent(b)}`;
  while (make().length > 7500 && b.length > 200) b = b.slice(0, Math.floor(b.length * 0.85)) + "\n\n(cut short: paste the rest from Copy the report)";
  await shell.openExternal(make());
  return true;
});
ipcMain.handle("copyText", (_e, text) => {
  clipboard.writeText(String(text || ""));
  return true;
});
// overlay layouts as files, to share with friends (the overlay checks what's inside)
ipcMain.handle("layoutSaveFile", async (e, name, text) => {
  const safe = String(name || "layout").replace(/[\\/:*?"<>|\x00-\x1f]/g, "").trim().slice(0, 40) || "layout";
  const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender) || win, { title: "Save the layout", defaultPath: path.join(app.getPath("documents"), `${safe}.kmtlayout.json`), filters: [{ name: "Layout", extensions: ["json"] }] });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, String(text || "").slice(0, 65536));
  return r.filePath;
});
ipcMain.handle("layoutOpenFile", async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender) || win, { title: "Open a layout", properties: ["openFile"], filters: [{ name: "Layout", extensions: ["json"] }] });
  if (r.canceled || !r.filePaths || !r.filePaths[0]) return null;
  const f = r.filePaths[0];
  if (fs.statSync(f).size > 65536) return { error: "That file is too big to be a layout." };
  return { text: fs.readFileSync(f, "utf8") };
});

// ---------- the map library (Songs folder, with MSD and pattern mix) ----------
const songsFolder = () => (currentMap && currentMap.songs) || (osuGame && osuGame.folder ? path.join(osuGame.folder, "Songs") : "");
async function scanLibrary() {
  const songs = songsFolder();
  if (!songs || !fs.existsSync(songs)) throw new Error("The Songs folder isn't known yet. Open osu! with tosu running and hover a map.");
  // a pool of calculator copies just for the scan (the overlay keeps its own), closed afterwards
  const { createPool, poolSize } = require("./helperpool");
  const pool = createPool(DAN_EXE, poolSize());
  const dan = (text) => pool.call({ cmd: "dan", text, rate: 1, od: null }, 30000);
  let last = 0;
  try {
    const r = await library.scan(
      songs,
      dan,
      (done, total, added) => {
        if (Date.now() - last > 300 || done === total) {
          last = Date.now();
          hubSend("libraryProgress", { done, total, added });
        }
      },
      {
        concurrency: pool.size + 2,
        // while you're playing a map (osu!'s play state), the scan waits so the game gets the CPU
        paused: () => !!(hoverInfo && hoverInfo.state === 2),
        onPartial: () => hubSend("libraryChanged", library.info()),
      }
    );
    hubSend("libraryChanged", library.info());
    return r;
  } finally {
    pool.close();
  }
}
ipcMain.handle("libraryScan", () => scanLibrary());
// each scanned map's SV rating by its checksum, so older plays (saved before plays kept their SV) count
ipcMain.handle("svByMd5", () => {
  const out = {};
  try {
    for (const m of library.list()) if (m.md5 && m.sv != null) out[m.md5] = m.svKind ? [m.sv, m.svKind] : m.sv;
  } catch {}
  return out;
});
ipcMain.handle("libraryInfo", () => ({ ...library.info(), songsKnown: !!songsFolder() }));
ipcMain.handle("libraryList", () => {
  const lazer = !!settings.lazerAcc;
  return library.list().map((m) => {
    const b = history.best(m.md5, 1, lazer, lazer ? null : localBest(m.md5, 1));
    return { ...m, pb: b ? b.acc : null, plays: b ? b.plays : 0 };
  });
});
// the library as a spreadsheet: rows of cells from the page, saved as CSV (UTF-8 with a BOM, so
// Excel reads the names right)
ipcMain.handle("librarySaveCsv", async (e, rows, name) => {
  if (!Array.isArray(rows) || !rows.length) return null;
  const w = BrowserWindow.fromWebContents(e.sender);
  const base = `Kits Rhythm Game Tools ${String(name || "library").replace(/[<>:"/\\|?*\x00-\x1f]/g, "").slice(0, 40)} ${new Date().toISOString().slice(0, 10)}.csv`;
  const r = await dialog.showSaveDialog(w, { defaultPath: path.join(app.getPath("documents"), base), filters: [{ name: "Spreadsheet (CSV)", extensions: ["csv"] }] });
  if (r.canceled || !r.filePath) return null;
  const cell = (v) => {
    if (v == null) return "";
    if (typeof v === "number") return isFinite(v) ? String(v) : "";
    let t = String(v);
    // text that starts like a formula is kept as text, so a spreadsheet doesn't run it
    if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
    return /[",\r\n]/.test(t) || /^\s|\s$/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const text = rows.map((row) => (Array.isArray(row) ? row : []).map(cell).join(",")).join("\r\n") + "\r\n";
  await fs.promises.writeFile(r.filePath, "\ufeff" + text, "utf8");
  return r.filePath;
});
// the rate that puts a map at an MSD (MSD goes up with the rate)
ipcMain.handle("libraryRateFor", async (_e, { file, target }) => {
  const text = await readOsu(file);
  const msdAt = async (r) => {
    const x = await helperCall({ cmd: "dan", text, rate: r, od: null }, 20000);
    return x && x.msd != null ? x.msd : null;
  };
  let lo = 0.5, hi = 2.0;
  const a = await msdAt(lo), b = await msdAt(hi);
  if (a == null || b == null) throw new Error("The dan calculator couldn't rate this map.");
  if (target <= a) return { rate: lo, msd: a, limit: "low" };
  if (target >= b) return { rate: hi, msd: b, limit: "high" };
  for (let k = 0; k < 9; k++) {
    const mid = (lo + hi) / 2, m = await msdAt(mid);
    if (m == null) break;
    if (m < target) lo = mid;
    else hi = mid;
  }
  const rate = Math.round(((lo + hi) / 2) * 20) / 20; // to 0.05x
  return { rate, msd: await msdAt(rate) };
});
ipcMain.handle("audioBytes", async (_e, file, name) => {
  const base = path.dirname(path.resolve(String(file || "")));
  const full = path.resolve(base, String(name || ""));
  if (!full.startsWith(base + path.sep)) throw new Error("Outside the song's folder.");
  // and the song's folder has to be in the Songs folder (the page could name any file as the map)
  const inSongs = (r) => {
    const rel = path.relative(path.resolve(r), full);
    return !!rel && rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
  };
  if (![songsFolder(), library.info().songs].filter(Boolean).some(inSongs)) throw new Error("Outside the Songs folder.");
  try { return new Uint8Array(await fs.promises.readFile(full)); }
  catch { return null; } // missing audio or background: the page shows nothing for it
});
// scan once in the background after the Songs folder is known
let libraryAuto = false;
setInterval(() => {
  if (libraryAuto || !songsFolder() || library.isScanning()) return;
  libraryAuto = true;
  scanLibrary().catch(() => {});
}, 20000);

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
    tray.setToolTip(`Kits Rhythm Game Tools ${MY_VERSION}`);
    tray.on("click", () => openHub("home"));
  }
  const overlay = settings.mode === "overlay";
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open the hub  (Ctrl+Alt+H)", click: () => openHub("home") },
      { label: "Show the overlay", click: () => (win ? (win.show(), win.focus()) : createWindow()) },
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
      { label: "Report a bug…", click: () => openHub("report") },
      { label: "Replay Renderer", click: () => openReplayWindow() },
      { label: "Progress and dans  (Ctrl+Alt+P)", click: () => openProgressWindow() },
      { label: "Analyze last play  (Ctrl+Alt+A)", click: () => openAnalysis() },
      { label: "Map tools", click: () => openTools() },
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
  if (up) return setTosuState("running", tosuChild ? "tosu: running (started by Kits Rhythm Game Tools)" : "tosu: running");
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

// the skill timeline (4K): MinaCalc's skills for each few seconds of a map. From a saved play's
// notes ({ notes, keys, rate }) or from the map osu! has selected ({ hovered: true, rate })
const timelineCache = new Map();
ipcMain.handle("skillTimeline", async (_e, req) => {
  req = req || {};
  const rate = isFinite(+req.rate) && +req.rate > 0 ? +req.rate : 1;
  let key, ask;
  if (req.hovered) {
    const file = currentMap && currentMap.file;
    if (!file) return { error: "No map selected in osu! yet." };
    key = `${file}|${rate}`;
    ask = async () => {
      const text = await readOsu(file);
      // the hub names the map it shows: tosu's selected file may not have caught up yet
      const ver = /^Version:(.*)$/m.exec(text);
      if (req.version != null && ver && ver[1].trim() !== String(req.version).trim()) return null;
      return { cmd: "timeline", text, rate };
    };
  } else if (Array.isArray(req.notes)) {
    key = req.key ? `${req.key}|${rate}` : null;
    ask = async () => ({ cmd: "timeline", notes: req.notes, keys: +req.keys || 0, rate });
  } else return { error: "Nothing to rate." };
  if (key && timelineCache.has(key)) return timelineCache.get(key);
  let r;
  try {
    const q = await ask();
    if (!q) return { retry: true };
    r = await helperCall(q, 20000);
  } catch (e) {
    return { error: (e && e.message) || "Couldn't read the map." };
  }
  if (key && r && !r.error) {
    timelineCache.set(key, r);
    if (timelineCache.size > 24) timelineCache.delete(timelineCache.keys().next().value);
  }
  return r;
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
  if (latestCache && latestCache.r.channel === updateChannel() && Date.now() - latestCache.at < 30 * 60 * 1000) return latestCache.r;
  try {
    const j = await fetchRelease("Kits-Rhythm-Game-Tools");
    const latest = String(j.tag_name || "").replace(/^v/i, "");
    const r = { latest, current: MY_VERSION, channel: updateChannel(), newer: !!latest && newer(latest, MY_VERSION) };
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
    const release = await fetchRelease("Kits-Rhythm-Game-Tools-Updater");
    const version = String(release.tag_name || "").replace(/^v/i, "");
    if (!newer(version, MY_VERSION)) return { status: "current", version: MY_VERSION };
    const asset = (release.assets || []).find((x) => /^Kits-Rhythm-Game-Tools-Windows-.*\.zip$/i.test(x.name)) || (release.assets || []).find((x) => /^Kits-Mania-Tools-Windows-.*\.zip$/i.test(x.name));
    if (!asset || !asset.browser_download_url) return { status: "no-asset", version };
    const installDir = path.dirname(process.execPath);
    const exeName = path.basename(process.execPath);
    if (!updater.canWrite(installDir)) {
      throw new Error(`Windows won't let the app change its own folder (${installDir}). Move the Kits Rhythm Game Tools folder somewhere like Documents or Desktop, or download the update from GitHub by hand.`);
    }
    const parent = BrowserWindow.fromWebContents(event.sender) || (win && !win.isDestroyed() ? win : undefined);
    const choice = await dialog.showMessageBox(parent, { type: "info", buttons: ["Update now", "Later"], defaultId: 0, cancelId: 1, title: "Kits Rhythm Game Tools update", message: `Version ${version} is available (you have ${MY_VERSION}).`, detail: `The download is about ${Math.round((asset.size || 0) / 1048576)} MB. Kits Rhythm Game Tools will close, install the update and open again by itself. Your settings and replay files stay where they are.` });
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
    // either name: an install from before the rename runs "Kits Mania Tools.exe"
    const stageDir = updater.findAppRoot(unpackDir, exeName) || updater.findAppRoot(unpackDir, "Kits Rhythm Game Tools.exe") || updater.findAppRoot(unpackDir, "Kits Mania Tools.exe");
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
ipcMain.handle("readOsuFile", async (_e, file) => {
  if (!/\.osu$/i.test(String(file || ""))) throw new Error("Not an .osu file.");
  return new Uint8Array(await fs.promises.readFile(String(file)));
});
ipcMain.handle("readBeatmapAsset", async (_e, beatmapFile, relativeName) => {
  const base = path.dirname(path.resolve(String(beatmapFile || "")));
  const full = path.resolve(base, String(relativeName || ""));
  if (!full.startsWith(base + path.sep)) throw new Error("Beatmap asset is outside the beatmap folder.");
  return new Uint8Array(await fs.promises.readFile(full));
});
// osu!'s Skins folder, for the Replay renderer's skin list: tosu's osu! folder, the one picked for
// imports, the one next to the Songs folder, or the usual place
function skinsDir() {
  const songs = songsFolder();
  const list = [osuGame && osuGame.folder && path.join(osuGame.folder, "Skins"), settings.osuFolder && path.join(settings.osuFolder, "Skins"), songs && path.join(path.dirname(songs), "Skins"), process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "osu!", "Skins")];
  return list.find((d) => { try { return d && fs.statSync(d).isDirectory(); } catch { return false; } }) || null;
}
ipcMain.handle("skinList", async () => {
  const dir = skinsDir();
  if (!dir) return { dir: null, skins: [] };
  let skins = [];
  try {
    skins = (await fs.promises.readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  } catch {}
  return { dir, skins };
});
const skinPath = (name, rel) => {
  const dir = skinsDir();
  if (!dir) throw new Error("osu!'s Skins folder wasn't found.");
  const base = path.resolve(dir, String(name || ""));
  const full = path.resolve(base, String(rel || ""));
  if (!base.startsWith(path.resolve(dir) + path.sep) || (full !== base && !full.startsWith(base + path.sep))) throw new Error("Outside the Skins folder.");
  return { base, full };
};
// a skin's files (pictures, sounds and skin.ini, a few folders deep), as paths inside the skin
ipcMain.handle("skinFiles", async (_e, name) => {
  const { base } = skinPath(name, "");
  const out = [];
  async function walk(d, rel, depth) {
    let items = [];
    try { items = await fs.promises.readdir(d, { withFileTypes: true }); } catch { return; }
    for (const it of items) {
      if (out.length >= 4000) return;
      const r = rel ? `${rel}/${it.name}` : it.name;
      if (it.isDirectory()) { if (depth < 3) await walk(path.join(d, it.name), r, depth + 1); }
      else if (/\.(png|jpe?g|wav|ogg|mp3|ini)$/i.test(it.name)) out.push(r);
    }
  }
  await walk(base, "", 0);
  return out;
});
ipcMain.handle("skinFile", async (_e, name, rel) => new Uint8Array(await fs.promises.readFile(skinPath(name, rel).full)));
// lazer's skin, which tosu can't read: a skin folder or .osk with the same name, or the one picked
const lazerSkins = require("./skinsource").create({
  skinsDir: () => skinsDir(),
  lazerFolder: () => lazerimport.findFolder(settings.lazerFolder),
  picked: () => settings.lazerSkinPath || null,
});
ipcMain.handle("lazerSkinInfo", (_e, name) => { try { return lazerSkins.info(String(name || "")); } catch { return null; } });
ipcMain.handle("lazerSkinFile", (_e, name, rel) => { try { return lazerSkins.file(String(name || ""), rel); } catch { return null; } });
ipcMain.handle("lazerSkinStatus", () => ({ picked: settings.lazerSkinPath || "" }));
ipcMain.handle("lazerSkinPick", async (e, clear) => {
  if (clear) settings.lazerSkinPath = "";
  else {
    const parent = BrowserWindow.fromWebContents(e.sender) || win;
    const r = await dialog.showOpenDialog(parent, { title: "Choose your lazer skin: its folder, or an .osk file", defaultPath: skinsDir() || undefined, properties: ["openFile", "openDirectory"], filters: [{ name: "osu! skin", extensions: ["osk"] }] });
    if (r.canceled || !r.filePaths[0]) return { picked: settings.lazerSkinPath || "" };
    settings.lazerSkinPath = r.filePaths[0];
  }
  lazerSkins.reset();
  saveSettings();
  send("settings", settings);
  return { picked: settings.lazerSkinPath || "" };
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
  if (patch.ingame === true) openIngame();
  if (patch.ingame === false) closeIngame();
  if ("igPlace" in patch || "igMargin" in patch) {
    if (ingameWin && !ingameWin.isDestroyed() && !ingameFrom) ingameWin.setBounds(ingameBounds());
    updateIngame();
  }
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
// pings only for the people and roles written into the message itself (<@id>, <@&id>):
// never @everyone or @here, and nothing a song title could slip in
function allowedMentions(text) {
  const ids = (re) => [...new Set([...String(text).matchAll(re)].map((m) => m[1]))].slice(0, 100);
  return { parse: [], users: ids(/(?<!\\)<@!?(\d{5,25})>/g), roles: ids(/(?<!\\)<@&(\d{5,25})>/g) };
}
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
    const text = String(content || "").slice(0, 1900);
    form.append("payload_json", JSON.stringify({ content: text, allowed_mentions: allowedMentions(text) }));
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

// ---------- Discord: a video of great plays ----------
// A play over any of the thresholds set in Settings → Discord → Replay videos: once its replay is
// found (holds.js), it's rendered to a video in a hidden Replay renderer window (replay.js, ?auto=1)
// at a bitrate that fits the upload limit you set, and sent to the same webhook. One at a time, and
// only while you aren't playing a map. Only plays finished while the app ran (not old ones filled in).
const autoVideo = { fresh: new Map(), queue: [], running: false, job: null };
function autoVideoFresh(at) {
  const now = Date.now();
  for (const [k, t] of autoVideo.fresh) if (now - t > 40 * 60 * 1000) autoVideo.fresh.delete(k);
  autoVideo.fresh.set(Math.round(+at), now);
}
// the .osr header: mode, map, player, judgement counts, score and max combo
function osrInfo(b) {
  try {
    let i = 5;
    const uleb = () => { let r = 0, sh = 0, x; do { x = b[i++]; r |= (x & 127) << sh; sh += 7; } while (x & 128); return r; };
    const str = () => { if (b[i++] !== 0x0b) return ""; const n = uleb(); const t = b.slice(i, i + n).toString("utf8"); i += n; return t; };
    const mode = b[0], hash = str().toLowerCase(), player = str();
    str();
    const c = [0, 1, 2, 3, 4, 5].map((k) => b.readUInt16LE(i + k * 2));
    i += 12;
    const score = b.readInt32LE(i), maxCombo = b.readUInt16LE(i + 4);
    return { mode, hash, player, counts: c, score, maxCombo };
  } catch {
    return null;
  }
}
const videoNum = (v) => (isFinite(+v) && +v > 0 ? +v : 0);
const videoMaxMB = () => Math.max(1, Math.min(500, videoNum(settings.discordVideoMaxMB) || 10));
// over any threshold that's set; with none set, every finished play
function videoQualifies(rec, combo) {
  const acc = videoNum(settings.discordVideoAcc), pp = videoNum(settings.discordVideoPP), cb = videoNum(settings.discordVideoCombo);
  if (!acc && !pp && !cb) return true;
  return (!!acc && rec.acc != null && +rec.acc >= acc) || (!!pp && rec.pp != null && +rec.pp >= pp) || (!!cb && combo != null && combo >= cb);
}
async function autoVideoReplay(at, file, rec) {
  try {
    at = Math.round(+at);
    if (!autoVideo.fresh.has(at)) return;
    autoVideo.fresh.delete(at);
    const url = String(settings.discordWebhook || "").trim();
    const toDiscord = !!settings.discordVideo && WEBHOOK.test(url);
    const toFolder = !!settings.danVideos && !!(rec && rec.cleared);
    if ((!toDiscord && !toFolder) || !rec || rec.partial || rec.failed) return;
    const bytes = await fs.promises.readFile(file);
    const h = osrInfo(bytes);
    if (!h || h.hash !== String(rec.checksum || "").toLowerCase()) return;
    // your own play: the replay's player is you (when osu! told tosu who you are)
    const me = osuGame && osuGame.player;
    if (me && h.player && h.player.toLowerCase() !== String(me).toLowerCase()) return;
    const combo = rec.maxCombo != null ? rec.maxCombo : h.maxCombo;
    // a dan clear is kept in the Videos folder; a play over the limits goes to Discord
    if (toFolder && autoVideo.queue.length < 8) autoVideo.queue.push({ at, file, rec, combo, bytes, added: Date.now(), kind: "save" });
    if (toDiscord && videoQualifies(rec, combo) && autoVideo.queue.length < 8) autoVideo.queue.push({ at, file, rec, combo, bytes, added: Date.now() });
    runAutoVideos();
  } catch (e) {
    console.warn("replay video", at, e && e.message);
  }
}
// what the replay video job is doing, for the overlay, the hub and the tray:
// {state: "waiting" | "rendering" | "sending" | "sent" | "skipped" | "failed", title, pct, text, queued, at}
let videoState = null;
function videoStatus(s) {
  videoState = s ? { ...s, queued: autoVideo.queue.length, at: Date.now() } : null;
  send("videoStatus", videoState);
  hubSend("videoStatus", videoState);
  try {
    if (tray) tray.setToolTip(videoState && ["waiting", "rendering", "paused", "sending"].includes(videoState.state) ? `Kits Rhythm Game Tools ${MY_VERSION} · replay video: ${videoState.text || videoState.state}` : `Kits Rhythm Game Tools ${MY_VERSION}`);
  } catch {}
}
const videoTitle = (rec) => `${rec.artist || ""}${rec.artist ? " - " : ""}${rec.title || "replay"} [${rec.version || "?"}]`;
ipcMain.handle("videoStatusNow", () => videoState);
// "Pause while I'm playing": the video being made waits while a song is played, and goes on after
function videoPauseCheck() {
  const j = autoVideo.job;
  if (!j || !j.wc || j.wc.isDestroyed()) return;
  const pause = settings.videoPauseInPlay !== false && !!(hoverInfo && hoverInfo.state === 2);
  if (pause === !!j.paused) return;
  j.paused = pause;
  try { j.wc.send("autoVideoPause", pause); } catch {}
  if (videoState) videoStatus({ ...videoState, state: pause ? "paused" : "rendering", text: pause ? "paused until you're out of the song" : videoState.text });
}
ipcMain.on("autoVideoProgress", (e, p, text) => {
  if (!autoVideo.job || e.sender !== autoVideo.job.wc || !videoState || autoVideo.job.paused) return;
  const pct = Math.max(0, Math.min(1, +p || 0));
  if (videoState.state === "rendering" && Math.abs((videoState.pct || 0) - pct) < 0.01 && videoState.text === text) return;
  videoStatus({ ...videoState, state: "rendering", pct, text: String(text || "").slice(0, 120) });
});
async function runAutoVideos() {
  if (autoVideo.running) return;
  autoVideo.running = true;
  try {
    while (autoVideo.queue.length) {
      // never while you're playing a map: the game gets the PC
      if (hoverInfo && hoverInfo.state === 2) videoStatus({ state: "waiting", title: videoTitle(autoVideo.queue[0].rec), pct: 0, text: "waiting for the map to end" });
      while (hoverInfo && hoverInfo.state === 2) await new Promise((r) => setTimeout(r, 5000));
      const job = autoVideo.queue.shift();
      if (Date.now() - job.added > 2 * 3600 * 1000 || !(job.kind === "save" ? settings.danVideos : settings.discordVideo)) continue;
      videoStatus({ state: "rendering", title: videoTitle(job.rec), pct: 0, text: "Preparing…" });
      const r = await renderAutoVideo(job).catch((e) => ({ ok: false, error: e && e.message }));
      if (job.kind === "save") videoStatus({ state: r.ok ? "saved" : "failed", title: videoTitle(job.rec), pct: 1, text: r.ok ? "saved to Videos" : `not saved: ${String(r.error || "").slice(0, 80)}` });
      else videoStatus({ state: r.ok ? "sent" : r.note ? "skipped" : "failed", title: videoTitle(job.rec), pct: 1, text: r.ok ? "sent to Discord" : r.note ? "too big for the size limit: a note was sent instead" : `not sent: ${String(r.error || "").slice(0, 80)}` });
      if (job.kind === "save" && r.ok) hubSend("videosChanged");
      console.log(`replay video ${job.at}: ${r.ok ? (job.kind === "save" ? "saved" : "sent") : job.kind === "save" ? "not saved" : "not sent"}${r.note ? ` (${r.note})` : ""}${r.error ? ` (${r.error})` : ""}`);
    }
  } finally {
    autoVideo.running = false;
  }
}
function videoText(rec, combo) {
  const md = (t) => String(t == null ? "" : t).replace(/([\\*_~`|])/g, "\\$1");
  const parts = [`**${md(rec.artist)} - ${md(rec.title)} [${md(rec.version)}]**`];
  if (rec.mods) parts.push(md(rec.mods));
  if (rec.acc != null && isFinite(rec.acc)) parts.push(`${(+rec.acc).toFixed(2)}%`);
  if (rec.pp != null && isFinite(rec.pp)) parts.push(`${Math.round(rec.pp)}pp`);
  if (combo) parts.push(`${combo}x`);
  return `🎬 ${parts.join(" · ")}`;
}
async function postVideoToWebhook(buf, name, text) {
  const url = String(settings.discordWebhook || "").trim();
  if (!WEBHOOK.test(url)) return { ok: false, status: 0 };
  const form = new FormData();
  form.append("payload_json", JSON.stringify({ content: text.slice(0, 1900), allowed_mentions: allowedMentions(text) }));
  if (buf) form.append("files[0]", new Blob([buf], { type: /\.webm$/i.test(name) ? "video/webm" : "video/mp4" }), name);
  try {
    const res = await fetch(`${url}?wait=true`, { method: "POST", body: form });
    await res.text().catch(() => "");
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}
// renders one play in a hidden window; replay.js asks for the job (autoVideoJob) and hands back each
// try (autoVideoResult), which is answered with another, smaller try or the end
function renderAutoVideo(job) {
  return new Promise((resolve) => {
    const save = job.kind === "save";
    // a video kept in the folder has no size limit (the bitrate is capped by quality instead)
    const maxMB = save ? 4000 : videoMaxMB(), limit = maxMB * 1000 * 1000; // MB as Discord counts them, or a little under
    const resSet = save ? settings.danVideoRes : settings.discordVideoRes, fpsSet = save ? settings.danVideoFps : settings.discordVideoFps;
    const res = ["360", "480", "720", "1080", "1440"].includes(String(resSet)) ? +resSet : save ? 1080 : 720;
    const fps = String(fpsSet) === "30" ? 30 : 60;
    let w = null, done = false, tries = 0;
    const text = videoText(job.rec, job.combo);
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      autoVideo.job = null;
      if (w && !w.isDestroyed()) w.destroy();
      resolve(r);
    };
    const skipNote = async (why) => {
      await postVideoToWebhook(null, "", `Replay video skipped for ${videoText(job.rec, job.combo).replace(/^🎬 /, "")}: ${why}`);
    };
    const timer = setTimeout(() => finish({ ok: false, error: "timed out" }), 3 * 3600 * 1000);
    w = new BrowserWindow({
      show: false,
      width: 1280,
      height: 800,
      webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    autoVideo.job = {
      wc: w.webContents,
      info: { bytes: new Uint8Array(job.bytes), name: path.basename(job.file), maxMB, res, fps },
      map: null,
      async result(r) {
        tries++;
        if (!r || !r.ok) {
          if (r && r.tooBig) {
            await skipNote(`it would be over ${maxMB} MB`);
            finish({ ok: false, note: "too long for the size limit" });
          } else finish({ ok: false, error: (r && r.error) || "render failed" });
          return null;
        }
        const buf = Buffer.from(r.buffer);
        const info = `${(buf.length / 1048576).toFixed(2)} MB, ${r.width}x${r.height} ${r.fps}fps, ${Math.round(r.bitrate / 1000)} kbps video, ${Math.round(r.duration)}s`;
        const again = (k, over) => ({ retry: { scale: (r.scale || 1) * k, over, rung: r.rung } });
        console.log(`replay video ${job.at}: try ${tries}: ${info}`);
        if (save) {
          try {
            const file = await saveVideoFile(job, buf, r.container === "webm" ? "webm" : "mp4", r);
            finish({ ok: true, note: `${info} → ${path.basename(file)}` });
          } catch (e) {
            finish({ ok: false, error: e && e.message });
          }
          return null;
        }
        if (buf.length > limit) {
          if (tries < 3) return again(Math.min(0.9, (limit / buf.length) * 0.95), buf.length / limit);
          await skipNote(`it would be over ${maxMB} MB`);
          finish({ ok: false, note: `still over ${maxMB} MB: ${info}` });
          return null;
        }
        const name = `${holdsMod.safeName(`${job.rec.title || "replay"} [${job.rec.version || "?"}]`, 90)}.${r.container === "webm" ? "webm" : "mp4"}`;
        if (videoState) videoStatus({ ...videoState, state: "sending", pct: 1, text: `sending ${(buf.length / 1048576).toFixed(1)} MB to Discord` });
        const p = await postVideoToWebhook(buf, name, text);
        if (p.ok) {
          if (settings.videoKeepAll) {
            try {
              await saveVideoFile({ ...job, kind: "discord" }, buf, r.container === "webm" ? "webm" : "mp4", r);
              hubSend("videosChanged");
            } catch (e) {
              console.warn("keeping the video", e && e.message);
            }
          }
          finish({ ok: true, note: info });
          return null;
        }
        if (p.status === 413 && tries < 3) return again(0.6, 1.7);
        if (p.status === 413) await skipNote(`Discord says it's too big for this server`);
        finish({ ok: false, error: `Discord answered ${p.status || "nothing"} (${info})` });
        return null;
      },
    };
    w.webContents.once("did-finish-load", () => videoPauseCheck());
    w.webContents.on("render-process-gone", () => finish({ ok: false, error: "the renderer stopped" }));
    w.on("closed", () => finish({ ok: false, error: "window closed" }));
    mapFileFor(job.rec.checksum)
      .then(async (m) => {
        if (!m) {
          const data = await loadPlay(job.at);
          if (data && data.mapFile && fs.existsSync(data.mapFile)) m = data.mapFile;
        }
        if (!m) return finish({ ok: false, error: "the map's .osu file wasn't found" });
        if (done) return;
        autoVideo.job.info.map = m;
        w.loadFile(path.join(__dirname, "renderer", "replay.html"), { query: { auto: "1" } });
      })
      .catch((e) => finish({ ok: false, error: e && e.message }));
  });
}
// ---------- the Videos folder: dan clears (and any video the app keeps) ----------
const videosDir = () => path.resolve(String(settings.danVideoDir || path.join(app.getPath("userData"), "Videos")));
async function saveVideoFile(job, buf, ext, r) {
  const rec = job.rec, d = new Date(rec.at), p2 = (n) => String(n).padStart(2, "0");
  const when = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}-${p2(d.getMinutes())}`;
  const acc = rec.acc != null && isFinite(rec.acc) ? ` ${(+rec.acc).toFixed(2)}%` : "";
  const base = holdsMod.safeName(`${when} ${rec.version || rec.title || "replay"}${acc}`, 140);
  const dir = videosDir();
  await fs.promises.mkdir(dir, { recursive: true });
  let file = path.join(dir, `${base}.${ext}`);
  for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `${base} (${i}).${ext}`);
  await fs.promises.writeFile(file, buf);
  // what the Videos page shows about it
  const meta = { v: 1, at: rec.at, kind: job.kind === "discord" ? "discord" : "dan", title: rec.title || "", artist: rec.artist || "", version: rec.version || "", mods: rec.mods || "", keys: rec.keys || null, mode: rec.mode || "mania", acc: rec.acc, grade: rec.grade || null, combo: job.combo || null, dan: rec.dan ? rec.dan.name || null : null, cleared: !!rec.cleared, width: r.width, height: r.height, fps: r.fps, duration: r.duration };
  await fs.promises.writeFile(file.replace(/\.(mp4|webm)$/i, ".json"), JSON.stringify(meta, null, 1)).catch(() => {});
  return file;
}
ipcMain.handle("videoList", async () => {
  const dir = videosDir();
  let names = [];
  try { names = await fs.promises.readdir(dir); } catch { return { dir, videos: [] }; }
  const videos = [];
  for (const n of names) {
    if (!/\.(mp4|webm)$/i.test(n)) continue;
    const file = path.join(dir, n);
    try {
      const stat = await fs.promises.stat(file);
      let meta = null;
      try { meta = JSON.parse(await fs.promises.readFile(file.replace(/\.(mp4|webm)$/i, ".json"), "utf8")); } catch {}
      videos.push({ file, url: require("url").pathToFileURL(file).href, name: n, size: stat.size, mtime: stat.mtimeMs, meta });
    } catch {}
  }
  videos.sort((a, b) => ((b.meta && b.meta.at) || b.mtime) - ((a.meta && a.meta.at) || a.mtime));
  return { dir, videos };
});
const inVideos = (f) => { const d = videosDir(), r = path.relative(d, path.resolve(String(f || ""))); return !!r && !r.startsWith("..") && !path.isAbsolute(r); };
ipcMain.handle("videoOpenFolder", async () => { await fs.promises.mkdir(videosDir(), { recursive: true }).catch(() => {}); return shell.openPath(videosDir()); });
ipcMain.handle("videoReveal", (_e, f) => { if (inVideos(f)) shell.showItemInFolder(path.resolve(f)); return true; });
ipcMain.handle("videoPickFolder", async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender) || win, { title: "Folder for dan clear videos", properties: ["openDirectory", "createDirectory"], defaultPath: videosDir() });
  if (r.canceled || !r.filePaths[0]) return null;
  settings.danVideoDir = r.filePaths[0];
  saveSettings();
  send("settings", settings);
  hubSend("videosChanged");
  return r.filePaths[0];
});
ipcMain.handle("autoVideoJob", (e) => (autoVideo.job && e.sender === autoVideo.job.wc ? autoVideo.job.info : null));
ipcMain.handle("autoVideoResult", (e, r) => (autoVideo.job && e.sender === autoVideo.job.wc ? autoVideo.job.result(r) : null));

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
ipcMain.on("windowCmd", (e, cmd) => {
  if (cmd === "replay") return openReplayWindow();
  if (cmd === "hub") return openHub("home");
  if (cmd === "showOverlay") return win ? (win.show(), win.focus()) : createWindow();
  if (cmd === "copyScore") return send("copyScore");
  if (cmd === "moveLnBar") return setLnBarMoving(!lnBarMoving);
  if (cmd === "closeSettingsWindow" && fromHub(e)) return;
  if (cmd === "editLayout") return editLayout();
  if (cmd === "layoutDone") {
    layoutEditing = false;
    return applyClickThrough();
  }
  if (!win) return;
  if (cmd === "close") win.close();
  else if (cmd === "minimize") win.minimize();
  else if (cmd === "toggleMode") setMode(settings.mode === "overlay" ? "window" : "overlay");
  else if (cmd === "lock") setClickThrough(true);
  else if (cmd === "closeSettingsWindow" && settingsWin && !settingsWin.isDestroyed()) settingsWin.close();
  else if (cmd === "openSettingsWindow") openSettingsWindow();
  else if (cmd === "postDiscordMain") send("postDiscord");
  else if (cmd === "progress") openProgressWindow();
  else if (cmd === "importPlays") openHub("progress", "tab:plays");
  else if (cmd === "videosPage") openHub("videos");
  else if (cmd === "analysis") openAnalysis();
  else if (cmd === "tools") openTools();
  else if (cmd === "moveIngame") setIngameMoving(!ingameMoving);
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
  // plays from the last week that missed their hold times (osu! wrote the replay late)
  setTimeout(async () => {
    try {
      const ats = (await fs.promises.readdir(playsDir())).filter((n) => /^\d+\.json$/.test(n)).map((n) => +n.slice(0, -5));
      const added = await holdsJob.backfill(ats);
      if (added) console.log(`hold times added to ${added} earlier plays`);
    } catch {}
  }, 15000);
  library.init(app.getPath("userData"));
  pendingUpdateResult = takeUpdateResult();
  setTimeout(startHashi, 1500);
  if (settings.lnBar) setTimeout(openLnBar, 1200);
  if (settings.ingame) setTimeout(openIngame, 1400);
  const hubFirst = settings.hubOnStart !== false && !process.argv.includes("--hidden");
  if (app.isPackaged && process.platform === "win32") setTimeout(() => updater.cleanOld(path.dirname(process.execPath)), 5000);
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ["ws://*/*", "http://*/*"] }, (details, done) => {
    const headers = details.requestHeaders;
    if (isTosuUrl(details.url)) {
      for (const k of Object.keys(headers)) if (/^(origin|referer)$/i.test(k)) delete headers[k];
    }
    done({ requestHeaders: headers });
  });
  // the hub opens first; the overlay follows once the hub is on screen, without taking the focus
  if (hubFirst) {
    openHub("home");
    let made = false;
    const overlayNext = () => {
      if (made) return;
      made = true;
      if (!win) createWindow({ behind: true });
    };
    if (hubWin) hubWin.once("ready-to-show", () => setTimeout(overlayNext, 250));
    setTimeout(overlayNext, 4000); // in case the hub is slow to load
  } else createWindow();
  buildTray();
  globalShortcut.register("CommandOrControl+Alt+L", () => setClickThrough(!settings.clickThrough));
  globalShortcut.register("CommandOrControl+Alt+M", () => setMode(settings.mode === "overlay" ? "window" : "overlay"));
  globalShortcut.register("CommandOrControl+Alt+C", () => send("copyScore"));
  globalShortcut.register("CommandOrControl+Alt+O", () => openSettingsWindow());
  globalShortcut.register("CommandOrControl+Alt+P", () => openProgressWindow());
  globalShortcut.register("CommandOrControl+Alt+H", () => openHub("home"));
  globalShortcut.register("CommandOrControl+Alt+A", () => openAnalysis());
  globalShortcut.register("CommandOrControl+Alt+I", () => setIngameMoving(!ingameMoving));
  globalShortcut.register("CommandOrControl+Alt+B", () => setLnBarMoving(!lnBarMoving));
  watchCtrlE();
  check();
  setInterval(check, 3000);
});

// Ctrl+E opens the analysis of the last play, but only while osu! or one of this app's windows
// is in front, so other apps keep their Ctrl+E (osu! in front comes from fgwatch, Windows only)
let ctrlEOn = false, osuInFront = false;
function updateCtrlE() {
  const want = osuInFront || !!BrowserWindow.getFocusedWindow();
  if (want === ctrlEOn) return;
  // Ctrl+E (last play's analysis) and Ctrl+Shift+L (layout editor) only while osu! or this app is
  // in front, so they don't take those keys from other programs
  if (want) {
    ctrlEOn = globalShortcut.register("CommandOrControl+E", () => openAnalysis());
    globalShortcut.register("CommandOrControl+Shift+L", () => editLayout());
  }
  else {
    globalShortcut.unregister("CommandOrControl+E");
    globalShortcut.unregister("CommandOrControl+Shift+L");
    ctrlEOn = false;
  }
}
function watchCtrlE() {
  app.on("browser-window-focus", updateCtrlE);
  app.on("browser-window-blur", () => setTimeout(updateCtrlE, 50));
  fgwatch.watch("ctrlE", (fg) => {
    osuInFront = fgwatch.isOsu(fg) && !fg.minimised;
    updateCtrlE();
  });
  updateCtrlE();
}

app.on("before-quit", (e) => {
  // the session summary goes to Discord first (not when quitting to install an update)
  if (!sessionPosted && !updateQuitting && settings.sessionDiscord && history.session().plays) {
    sessionPosted = true;
    e.preventDefault();
    postSessionSummary().finally(() => app.quit());
    return;
  }
  fgwatch.stop();
  fgwatch.unwatch("ctrlE");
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
