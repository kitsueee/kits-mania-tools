const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desk", {
  getSettings: () => ipcRenderer.invoke("getSettings"),
  getVersion: () => ipcRenderer.invoke("getVersion"),
  updateApp: () => ipcRenderer.invoke("updateApp"),
  hashiStatus: () => ipcRenderer.invoke("hashiStatus"),
  osuApiTest: () => ipcRenderer.invoke("osuApiTest"),
  globalRank: (beatmapId, score, name) => ipcRenderer.invoke("globalRank", beatmapId, score, name),
  pickHashi: () => ipcRenderer.invoke("pickHashi"),
  getUpdateResult: () => ipcRenderer.invoke("getUpdateResult"),
  setSettings: (patch) => ipcRenderer.send("setSettings", patch),
  getTosuState: () => ipcRenderer.invoke("getTosuState"),
  pickTosu: () => ipcRenderer.invoke("pickTosu"),
  downloadTosu: () => ipcRenderer.invoke("downloadTosu"),
  startTosu: () => ipcRenderer.send("startTosu"),
  dan: (req) => ipcRenderer.invoke("dan", req),
  pp: (req) => ipcRenderer.invoke("pp", req),
  copyScore: (text, banner) => ipcRenderer.invoke("copyScore", text, banner),
  saveReplayVideo: (data, filename) => ipcRenderer.invoke("saveReplayVideo", data, filename),
  pickReplayFolder: () => ipcRenderer.invoke("pickReplayFolder"),
  getReplayFolderFiles: (folder) => ipcRenderer.invoke("getReplayFolderFiles", folder),
  readReplayFile: (file) => ipcRenderer.invoke("readReplayFile", file),
  latestPlayReplay: (checksum, gameFolder) => ipcRenderer.invoke("latestPlayReplay", checksum, gameFolder),
  findReplayBeatmap: (hash, forceRebuild) => ipcRenderer.invoke("findReplayBeatmap", hash, forceRebuild),
  readBeatmapAsset: (beatmapFile, name) => ipcRenderer.invoke("readBeatmapAsset", beatmapFile, name),
  readTosuSkinAsset: (name) => ipcRenderer.invoke("readTosuSkinAsset", name),
  postDiscord: (banner, content) => ipcRenderer.invoke("postDiscord", banner, content),
  openExternal: (url) => ipcRenderer.send("openExternal", url),
  windowCmd: (cmd) => ipcRenderer.send("windowCmd", cmd),
  moveWindow: (phase, dx, dy, mode) => ipcRenderer.send("moveWindow", phase, dx, dy, mode),
  lnBar: (data) => ipcRenderer.send("lnBar", data),
  lnBarMove: (phase, dx, dy, mode) => ipcRenderer.send("lnBarMove", phase, dx, dy, mode),
  lnBarSetMoving: (on) => ipcRenderer.send("lnBarSetMoving", on),
  on: (channel, fn) => {
    const ok = ["settings", "tosuState", "tosuDownload", "openSettings", "clickThrough", "copyScore", "postDiscord", "beatmapSearchProgress", "updateProgress", "lnbar", "lnbarMove"];
    if (ok.includes(channel)) ipcRenderer.on(channel, (_e, data) => fn(data));
  },
});
