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
async function download(netFetch, url, dest, onProgress) {
  const res = await netFetch(url, { headers: { "User-Agent": "Kits-Mania-Tools-Updater" } });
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
async function extractZip(zipPath, destDir, onProgress) {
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

// ---------- installer ----------
// Runs after the app exits. Shows its own little progress window, waits for every
// process running from the install folder to close, copies the new files over the
// old ones (keeping a backup of each one it replaces), then starts the app again.
// If anything goes wrong it puts the old files back and starts the old version,
// and leaves a note the app shows on its next start.
const INSTALLER_PS1 = String.raw`param(
  [int]$WaitPid,
  [string]$InstallDir,
  [string]$StageDir,
  [string]$ExeName,
  [string]$Version,
  [string]$WorkDir,
  [string]$ResultPath
)
$ErrorActionPreference = 'Stop'
$LogPath = Join-Path $WorkDir 'update.log'
function Log([string]$m) {
  try { Add-Content -LiteralPath $LogPath -Value ('[' + (Get-Date -Format 'HH:mm:ss.fff') + '] ' + $m) } catch {}
}
function Save-Result([bool]$ok, [string]$msg) {
  try {
    $o = @{ ok = $ok; version = $Version; message = $msg; log = $LogPath; at = (Get-Date).ToString('o') }
    [IO.File]::WriteAllText($ResultPath, (ConvertTo-Json $o -Compress), (New-Object Text.UTF8Encoding $false))
  } catch { Log ('could not save result: ' + $_) }
}

# ---- progress window ----
$form = $null; $label = $null; $bar = $null
try {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  [System.Windows.Forms.Application]::EnableVisualStyles()
  $form = New-Object System.Windows.Forms.Form
  $form.Text = 'Kits Mania Tools'
  $form.ClientSize = New-Object System.Drawing.Size(420, 96)
  $form.StartPosition = 'CenterScreen'
  $form.FormBorderStyle = 'FixedDialog'
  $form.MaximizeBox = $false
  $form.MinimizeBox = $false
  $form.ControlBox = $false
  $form.TopMost = $true
  $form.ShowInTaskbar = $true
  $form.BackColor = [System.Drawing.Color]::FromArgb(18, 18, 24)
  $label = New-Object System.Windows.Forms.Label
  $label.ForeColor = [System.Drawing.Color]::White
  $label.Font = New-Object System.Drawing.Font('Segoe UI', 10)
  $label.Location = New-Object System.Drawing.Point(16, 16)
  $label.Size = New-Object System.Drawing.Size(388, 24)
  $label.Text = 'Updating to ' + $Version + '...'
  $bar = New-Object System.Windows.Forms.ProgressBar
  $bar.Location = New-Object System.Drawing.Point(16, 52)
  $bar.Size = New-Object System.Drawing.Size(388, 22)
  $bar.Minimum = 0
  $bar.Maximum = 100
  $bar.Style = 'Marquee'
  $bar.MarqueeAnimationSpeed = 30
  $form.Controls.Add($label)
  $form.Controls.Add($bar)
  $form.Show()
  [System.Windows.Forms.Application]::DoEvents()
} catch { $form = $null; Log ('no progress window: ' + $_) }

function Ui([string]$text, [int]$pct) {
  if (-not $form) { return }
  try {
    if ($text) { $label.Text = $text }
    if ($pct -lt 0) { $bar.Style = 'Marquee' } else { $bar.Style = 'Continuous'; $bar.Value = [Math]::Max(0, [Math]::Min(100, $pct)) }
    [System.Windows.Forms.Application]::DoEvents()
  } catch {}
}
function Pause-Ui([int]$ms) {
  $end = (Get-Date).AddMilliseconds($ms)
  do { if ($form) { try { [System.Windows.Forms.Application]::DoEvents() } catch {} }; Start-Sleep -Milliseconds 40 } while ((Get-Date) -lt $end)
}

function App-Processes {
  $prefix = $InstallDir.TrimEnd('\') + '\'
  @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
    $p = $null
    try { $p = $_.Path } catch {}
    $p -and $p.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)
  })
}

function Copy-WithRetry([string]$from, [string]$to) {
  for ($try = 1; $try -le 20; $try++) {
    try { [IO.File]::Copy($from, $to, $true); return }
    catch {
      if ($try -eq 20) { throw }
      Pause-Ui 250
    }
  }
}

$backupDir = Join-Path $WorkDir 'backup'
$replaced = New-Object System.Collections.ArrayList
$created = New-Object System.Collections.ArrayList
$exePath = Join-Path $InstallDir $ExeName
try {
  Log ('updating ' + $InstallDir + ' to ' + $Version)
  Ui 'Waiting for Kits Mania Tools to close...' -1
  # wait for the app and all of its helper processes to exit (up to 20 s, then close them)
  $deadline = (Get-Date).AddSeconds(20)
  while ($true) {
    $left = App-Processes
    if ($left.Count -eq 0) { break }
    if ((Get-Date) -gt $deadline) {
      Log ('closing leftover processes: ' + (($left | ForEach-Object { $_.ProcessName + ':' + $_.Id }) -join ', '))
      $left | ForEach-Object { try { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue } catch {} }
      Pause-Ui 1500
      if ((App-Processes).Count -gt 0) { throw 'Kits Mania Tools is still running and could not be closed.' }
      break
    }
    Pause-Ui 200
  }
  Pause-Ui 400

  $stageRoot = (Resolve-Path -LiteralPath $StageDir).ProviderPath.TrimEnd('\')
  $files = @(Get-ChildItem -LiteralPath $stageRoot -Recurse -Force -File)
  if ($files.Count -eq 0) { throw 'The update folder is empty.' }
  New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
  $i = 0
  foreach ($f in $files) {
    $i++
    $rel = $f.FullName.Substring($stageRoot.Length + 1)
    $dest = Join-Path $InstallDir $rel
    $destDir = Split-Path -Parent $dest
    if (-not (Test-Path -LiteralPath $destDir)) { New-Item -ItemType Directory -Path $destDir -Force | Out-Null }
    if (Test-Path -LiteralPath $dest) {
      $bak = Join-Path $backupDir $rel
      $bakDir = Split-Path -Parent $bak
      if (-not (Test-Path -LiteralPath $bakDir)) { New-Item -ItemType Directory -Path $bakDir -Force | Out-Null }
      Copy-WithRetry $dest $bak
      [void]$replaced.Add($rel)
    } else {
      [void]$created.Add($rel)
    }
    Copy-WithRetry $f.FullName $dest
    if (($i % 3) -eq 0 -or $i -eq $files.Count) {
      Ui ('Installing ' + $Version + '...  ' + $i + ' / ' + $files.Count + ' files') ([int](100 * $i / $files.Count))
    }
  }
  if (-not (Test-Path -LiteralPath $exePath)) { throw 'The new app file is missing after copying.' }
  Log ('copied ' + $files.Count + ' files')
  Save-Result $true ''
  Ui ('Starting Kits Mania Tools ' + $Version + '...') 100
  Start-Process -FilePath $exePath -WorkingDirectory $InstallDir
  Pause-Ui 1200
  try { Remove-Item -LiteralPath $backupDir -Recurse -Force -ErrorAction SilentlyContinue } catch {}
  try { Remove-Item -LiteralPath $StageDir -Recurse -Force -ErrorAction SilentlyContinue } catch {}
  try { Remove-Item -LiteralPath (Join-Path $WorkDir 'update.zip') -Force -ErrorAction SilentlyContinue } catch {}
  Log 'done'
} catch {
  $err = [string]$_
  Log ('FAILED: ' + $err)
  Ui 'Update failed, restoring the previous version...' -1
  foreach ($rel in $replaced) {
    try { Copy-WithRetry (Join-Path $backupDir $rel) (Join-Path $InstallDir $rel) } catch { Log ('restore failed for ' + $rel + ': ' + $_) }
  }
  foreach ($rel in $created) {
    try { Remove-Item -LiteralPath (Join-Path $InstallDir $rel) -Force -ErrorAction SilentlyContinue } catch {}
  }
  Save-Result $false $err
  if ($form) {
    try {
      $form.TopMost = $false
      $nl = [Environment]::NewLine
      [void][System.Windows.Forms.MessageBox]::Show(('The update to ' + $Version + " didn't install:" + $nl + $nl + $err + $nl + $nl + 'Your previous version will open again. Details: ' + $LogPath), 'Kits Mania Tools', 'OK', 'Warning')
    } catch {}
  }
  if (Test-Path -LiteralPath $exePath) { try { Start-Process -FilePath $exePath -WorkingDirectory $InstallDir } catch { Log ('could not reopen: ' + $_) } }
  exit 1
} finally {
  if ($form) { try { $form.Close() } catch {} }
}
`;

module.exports = { download, extractZip, findAppRoot, canWrite, INSTALLER_PS1, fs };
