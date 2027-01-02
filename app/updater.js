// App updates: download the release zip with progress, unpack it with progress,
// then hand over to a small PowerShell installer that runs after the app has closed.
"use strict";
// Electron's own fs treats any *.asar file as an archive to read from, so writing the new app.asar
// (or deleting an unpacked one) through it fails with "Invalid package". original-fs is plain fs.
const fs = (() => {
  try {
    return require("original-fs");
  } catch {
    return require("fs");
  }
})();
const path = require("path");
const zlib = require("zlib");
const { pipeline } = require("stream/promises");
const { Readable, Transform } = require("stream");

// ---------- download ----------
async function download(netFetch, url, dest, onProgress = () => {}) {
  const res = await netFetch(url, { headers: { "User-Agent": "Kits-Rhythm-Game-Tools-Updater" } });
  if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status})`);
  const total = Number(res.headers.get("content-length")) || 0;
  let got = 0;
  let last = 0;
  const counter = new Transform({
    transform(chunk, _enc, cb) {
      got += chunk.length;
      const now = Date.now();
      if (now - last > 100) {
        last = now;
        onProgress(got, total);
      }
      cb(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(res.body), counter, fs.createWriteStream(dest));
  onProgress(got, total);
  if (total && got !== total) throw new Error("The download was cut off. Try again.");
  return got;
}

// ---------- unzip ----------
// A small reader for ordinary zip files (what Compress-Archive, 7-Zip and Explorer make).
// Accepts both / and \ in names, refuses anything that would land outside the folder.
async function extractZip(zipPath, destDir, onProgress = () => {}) {
  const fh = await fs.promises.open(zipPath, "r");
  try {
    const { size } = await fh.stat();
    const tailLen = Math.min(size, 65557);
    const tail = Buffer.alloc(tailLen);
    await fh.read(tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error("The update file isn't a valid zip.");
    let count = tail.readUInt16LE(eocd + 10);
    let cdSize = tail.readUInt32LE(eocd + 12);
    let cdOffset = tail.readUInt32LE(eocd + 16);
    if (count === 0xffff || cdOffset === 0xffffffff) {
      // zip64 end record
      const loc = eocd - 20;
      if (loc < 0 || tail.readUInt32LE(loc) !== 0x07064b50) throw new Error("Unsupported zip layout.");
      const z64off = Number(tail.readBigUInt64LE(loc + 8));
      const z64 = Buffer.alloc(56);
      await fh.read(z64, 0, 56, z64off);
      count = Number(z64.readBigUInt64LE(32));
      cdSize = Number(z64.readBigUInt64LE(40));
      cdOffset = Number(z64.readBigUInt64LE(48));
    }
    const cd = Buffer.alloc(cdSize);
    await fh.read(cd, 0, cdSize, cdOffset);
    const entries = [];
    let p = 0;
    for (let n = 0; n < count; n++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error("The update zip is damaged.");
      const flags = cd.readUInt16LE(p + 8);
      const method = cd.readUInt16LE(p + 10);
      let csize = cd.readUInt32LE(p + 20);
      let usize = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      let local = cd.readUInt32LE(p + 42);
      const name = cd.slice(p + 46, p + 46 + nameLen).toString(flags & 0x800 ? "utf8" : "latin1");
      // zip64 extra field
      let e = p + 46 + nameLen;
      const eEnd = e + extraLen;
      while (e + 4 <= eEnd) {
        const id = cd.readUInt16LE(e);
        const len = cd.readUInt16LE(e + 2);
        if (id === 0x0001) {
          let q = e + 4;
          if (usize === 0xffffffff) (usize = Number(cd.readBigUInt64LE(q))), (q += 8);
          if (csize === 0xffffffff) (csize = Number(cd.readBigUInt64LE(q))), (q += 8);
          if (local === 0xffffffff) local = Number(cd.readBigUInt64LE(q));
        }
        e += 4 + len;
      }
      if (flags & 1) throw new Error("The update zip is encrypted.");
      entries.push({ name, method, csize, usize, local });
      p += 46 + nameLen + extraLen + commentLen;
    }

    const root = path.resolve(destDir);
    const totalBytes = entries.reduce((s, x) => s + x.usize, 0) || 1;
    let done = 0;
    let last = 0;
    for (const ent of entries) {
      const rel = ent.name.replace(/\\/g, "/").replace(/^\/+/, "");
      const out = path.resolve(root, rel);
      if (out !== root && !out.startsWith(root + path.sep)) throw new Error(`Unsafe path in update: ${ent.name}`);
      if (rel.endsWith("/")) {
        await fs.promises.mkdir(out, { recursive: true });
        continue;
      }
      await fs.promises.mkdir(path.dirname(out), { recursive: true });
      const lh = Buffer.alloc(30);
      await fh.read(lh, 0, 30, ent.local);
      if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error("The update zip is damaged.");
      const dataStart = ent.local + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
      const src = ent.csize
        ? fs.createReadStream(zipPath, { start: dataStart, end: dataStart + ent.csize - 1 })
        : Readable.from([]);
      const stages = [src];
      if (ent.method === 8) stages.push(zlib.createInflateRaw());
      else if (ent.method !== 0) throw new Error(`Unsupported compression in update (${ent.method}).`);
      let wrote = 0;
      stages.push(
        new Transform({
          transform(chunk, _enc, cb) {
            wrote += chunk.length;
            done += chunk.length;
            const now = Date.now();
            if (now - last > 100) {
              last = now;
              onProgress(done, totalBytes);
            }
            cb(null, chunk);
          },
        })
      );
      stages.push(fs.createWriteStream(out));
      await pipeline(...stages);
      if (wrote !== ent.usize) throw new Error(`The update zip is damaged (${rel}).`);
    }
    onProgress(totalBytes, totalBytes);
    return entries.length;
  } finally {
    await fh.close();
  }
}

// the folder inside the unpacked zip that holds the app's exe (zips may or may not have a top folder)
function findAppRoot(dir, exeName, depth = 0) {
  if (fs.existsSync(path.join(dir, exeName))) return dir;
  if (depth >= 2) return null;
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const hit = findAppRoot(path.join(dir, d.name), exeName, depth + 1);
    if (hit) return hit;
  }
  return null;
}

// can we write into the install folder at all (e.g. not under Program Files)?
function canWrite(dir) {
  const probe = path.join(dir, `.kmt-write-test-${process.pid}`);
  try {
    fs.writeFileSync(probe, "ok");
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

// ---------- installing ----------
function walk(dir, base = dir, out = []) {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) walk(p, base, out);
    else if (d.isFile()) out.push(path.relative(base, p));
  }
  return out;
}
function sameFile(a, b) {
  try {
    const sa = fs.statSync(a), sb = fs.statSync(b);
    if (sa.size !== sb.size) return false;
    const crypto = require("crypto");
    const h = (f) => crypto.createHash("sha1").update(fs.readFileSync(f)).digest("hex");
    return h(a) === h(b);
  } catch {
    return false;
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function retry(fn, tries = 1, waitMs = 250) {
  for (let i = 1; ; i++) {
    try {
      return fn();
    } catch (e) {
      if (i >= tries) throw e;
      await sleep(waitMs);
    }
  }
}

// Copies every file of the new version over the app's folder. A file in use (the running .exe,
// its DLLs) can still be renamed on Windows, so the old one is moved aside as *.kmt-old and the new
// one written in its place; failing that it's written over in place. Files that are already the
// same are skipped (Electron's own files rarely change). If something can't be replaced, everything
// already changed is put back and that file is reported in `blocked`.
async function installInPlace(stageDir, installDir, { onProgress = () => {}, log = () => {}, tries = 1, backupDir } = {}) {
  const files = walk(stageDir);
  const changed = [];
  const blocked = [];
  let i = 0;
  for (const rel of files) {
    i++;
    if (i % 4 === 0 || i === files.length) onProgress(i, files.length);
    const src = path.join(stageDir, rel), dest = path.join(installDir, rel);
    if (fs.existsSync(dest) && sameFile(src, dest)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (!fs.existsSync(dest)) {
      await retry(() => fs.copyFileSync(src, dest), tries);
      changed.push({ rel, how: "new" });
      continue;
    }
    const old = dest + ".kmt-old";
    try {
      try { fs.unlinkSync(old); } catch {}
      await retry(() => fs.renameSync(dest, old), tries);
      try {
        await retry(() => fs.copyFileSync(src, dest), tries);
      } catch (e) {
        try { fs.renameSync(old, dest); } catch {}
        throw e;
      }
      changed.push({ rel, how: "renamed", old });
      log(`replaced ${rel} (old one moved aside)`);
      continue;
    } catch (e) {
      log(`couldn't move ${rel} aside: ${e.code || e.message}`);
    }
    // write over it, keeping a copy to put back
    const bak = path.join(backupDir, rel);
    try {
      fs.mkdirSync(path.dirname(bak), { recursive: true });
      fs.copyFileSync(dest, bak);
      await retry(() => fs.writeFileSync(dest, fs.readFileSync(src)), tries);
      changed.push({ rel, how: "overwritten", bak });
      log(`replaced ${rel} (written over)`);
    } catch (e) {
      log(`couldn't replace ${rel}: ${e.code || e.message}`);
      blocked.push(rel);
      break;
    }
  }
  if (blocked.length) undo(changed, installDir, log);
  return { changed, blocked, total: files.length };
}
function undo(changed, installDir, log = () => {}) {
  for (const c of changed.slice().reverse()) {
    const dest = path.join(installDir, c.rel);
    try {
      if (c.how === "new") fs.unlinkSync(dest);
      else if (c.how === "renamed") {
        try { fs.unlinkSync(dest); } catch {}
        fs.renameSync(c.old, dest);
      } else if (c.how === "overwritten") fs.writeFileSync(dest, fs.readFileSync(c.bak));
    } catch (e) {
      log(`couldn't put back ${c.rel}: ${e.code || e.message}`);
    }
  }
}
// old files moved aside by the last update; gone once nothing has them open any more
function cleanOld(dir) {
  try {
    for (const rel of walk(dir)) if (rel.endsWith(".kmt-old")) try { fs.unlinkSync(path.join(dir, rel)); } catch {}
  } catch {}
}

// Fallback when a file couldn't be replaced while the app was running: the downloaded copy of the
// new version is started from the update folder with --kmt-install. It waits for the old app to
// close, copies itself into the app's folder, and opens it.
function selfInstallArgs(argv) {
  const get = (k) => { const a = argv.find((x) => x.startsWith(`--kmt-${k}=`)); return a ? a.slice(k.length + 7) : ""; };
  return get("install") ? { installDir: get("install"), waitPid: Number(get("wait")) || 0, resultPath: get("result"), version: get("version"), workDir: get("work") } : null;
}
function runSelfInstall(app, BrowserWindow, opts) {
  const { spawn } = require("child_process");
  const logPath = path.join(opts.workDir || path.dirname(process.execPath), "update.log");
  const log = (m) => { try { fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${m}\n`); } catch {} };
  const save = (ok, message) => { try { fs.writeFileSync(opts.resultPath, JSON.stringify({ ok, version: opts.version, message, log: logPath, at: new Date().toISOString() })); } catch {} };
  const exeName = path.basename(process.execPath);
  app.whenReady().then(async () => {
    const w = new BrowserWindow({ width: 440, height: 130, frame: false, resizable: false, alwaysOnTop: true, backgroundColor: "#16161e", show: true, webPreferences: { sandbox: true } });
    await w.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(`<body style="margin:0;padding:18px 20px;background:#16161e;color:#f4f4f7;font:600 14px Segoe UI,sans-serif"><div id=t>Installing Kits Rhythm Game Tools ${opts.version}…</div><div style="height:10px;margin-top:14px;border-radius:6px;background:rgba(255,255,255,.1);overflow:hidden"><i id=b style="display:block;height:100%;width:0;background:linear-gradient(90deg,#7dd3fc,#c084fc)"></i></div><div id=s style="margin-top:8px;opacity:.7;font-size:12px">Waiting for the app to close…</div></body>`)).catch(() => {});
    const ui = (pct, text) => w.webContents.executeJavaScript(`document.getElementById("b").style.width="${pct}%";${text ? `document.getElementById("s").textContent=${JSON.stringify(text)};` : ""}`).catch(() => {});
    log(`self-install ${opts.version} into ${opts.installDir}`);
    try {
      for (let i = 0; i < 150 && opts.waitPid; i++) {
        try { process.kill(opts.waitPid, 0); } catch { break; }
        await sleep(200);
      }
      await sleep(500);
      const r = await installInPlace(path.dirname(process.execPath), opts.installDir, {
        tries: 40,
        backupDir: path.join(opts.workDir || path.dirname(process.execPath), "backup"),
        log,
        onProgress: (d, t) => ui(Math.round((100 * d) / t), `Copying files… ${d} / ${t}`),
      });
      if (r.blocked.length) throw new Error(`${r.blocked[0]} is still in use`);
      save(true, "");
      log("done");
      ui(100, "Starting the new version…");
      spawn(path.join(opts.installDir, exeName), [], { detached: true, stdio: "ignore", cwd: opts.installDir }).unref();
    } catch (e) {
      log(`FAILED: ${e.message}`);
      save(false, e.message);
      try { spawn(path.join(opts.installDir, exeName), [], { detached: true, stdio: "ignore", cwd: opts.installDir }).unref(); } catch {}
    }
    setTimeout(() => app.exit(0), 800);
  });
}

module.exports = { download, extractZip, findAppRoot, canWrite, installInPlace, cleanOld, selfInstallArgs, runSelfInstall, fs };
