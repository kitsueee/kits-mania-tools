// Which window is in front, for the in-game overlay: a hidden PowerShell that asks Windows about
// the foreground window four times a second and prints "process|left|top|right|bottom|minimised".
// (Electron has no way to ask about other apps' windows.) Windows only; elsewhere it reports nothing.
const { spawn } = require("child_process");

const SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class KmtFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
}
"@
[void][KmtFg]::SetProcessDPIAware()
$lastPid = -1; $name = ''
while ($true) {
  $h = [KmtFg]::GetForegroundWindow()
  $p = [uint32]0
  [void][KmtFg]::GetWindowThreadProcessId($h, [ref]$p)
  if ($p -ne $lastPid) { $lastPid = $p; $name = ''; try { $name = (Get-Process -Id $p).ProcessName } catch {} }
  $r = New-Object KmtFg+RECT
  [void][KmtFg]::GetWindowRect($h, [ref]$r)
  [Console]::Out.WriteLine("$name|$($r.L)|$($r.T)|$($r.R)|$($r.B)|$([int][KmtFg]::IsIconic($h))")
  [Console]::Out.Flush()
  Start-Sleep -Milliseconds 250
}
`;

let child = null, onChange = null, last = "", buf = "", restarts = 0;

function start(cb) {
  onChange = cb;
  if (child || process.platform !== "win32") return;
  const encoded = Buffer.from(SCRIPT, "utf16le").toString("base64");
  child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line || line === last) continue;
      last = line;
      const [name, l, t, r, b, min] = line.split("|");
      if (onChange) onChange({ name: name || "", rect: { x: +l, y: +t, width: +r - +l, height: +b - +t }, minimised: min === "1" });
    }
  });
  child.on("exit", () => {
    child = null;
    // came down by itself: start again a few times
    if (onChange && restarts++ < 5) setTimeout(() => onChange && start(onChange), 3000);
  });
}

function stop() {
  onChange = null;
  if (child) {
    try {
      child.kill();
    } catch {}
    child = null;
  }
  last = "";
}

// osu!stable and osu!lazer both run as osu!.exe
const isOsu = (fg) => !!fg && /^osu!?$/i.test(fg.name);

module.exports = { start, stop, isOsu };
