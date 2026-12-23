// Several copies of the dan calculator at once, for big jobs like scanning a whole Songs folder:
// each map is rated by whichever copy is free. They run at low priority, so osu! keeps its CPU,
// and they're closed when the job ends.
const os = require("os");
const { spawn } = require("child_process");

function createPool(exe, size) {
  const workers = [];
  let nextId = 0;
  function start() {
    const w = { busy: 0, waiting: new Map(), buf: "", proc: null, dead: false };
    try {
      w.proc = spawn(exe, ["serve"], { windowsHide: true });
    } catch {
      w.dead = true;
      return w;
    }
    try {
      os.setPriority(w.proc.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {}
    w.proc.stdout.on("data", (d) => {
      w.buf += d;
      let i;
      while ((i = w.buf.indexOf("\n")) >= 0) {
        const line = w.buf.slice(0, i).trim();
        w.buf = w.buf.slice(i + 1);
        if (!line) continue;
        try {
          const r = JSON.parse(line);
          const done = w.waiting.get(r.id);
          if (done) {
            w.waiting.delete(r.id);
            w.busy--;
            done(r);
          }
        } catch {}
      }
    });
    const gone = () => {
      w.dead = true;
      for (const done of w.waiting.values()) done({ error: "The calculator stopped." });
      w.waiting.clear();
      w.busy = 0;
    };
    w.proc.on("exit", gone);
    w.proc.on("error", gone);
    w.proc.stdin.on("error", () => {});
    return w;
  }
  function call(req, timeoutMs = 30000) {
    return new Promise((resolve) => {
      // a free copy, or a new one while there are fewer than `size`, or the least busy
      for (let i = workers.length - 1; i >= 0; i--) if (workers[i].dead) workers.splice(i, 1);
      let w = workers.find((x) => x.busy === 0);
      if (!w && workers.length < size) workers.push((w = start()));
      if (!w) w = workers.reduce((a, b) => (b.busy < a.busy ? b : a));
      if (w.dead) return resolve({ error: "The calculator couldn't start." });
      const id = ++nextId;
      w.busy++;
      w.waiting.set(id, resolve);
      setTimeout(() => {
        if (w.waiting.has(id)) {
          w.waiting.delete(id);
          w.busy--;
          resolve({ error: "The calculator took too long." });
        }
      }, timeoutMs);
      try {
        w.proc.stdin.write(JSON.stringify({ ...req, id }) + "\n");
      } catch {
        w.waiting.delete(id);
        w.busy--;
        resolve({ error: "The calculator couldn't be reached." });
      }
    });
  }
  function close() {
    for (const w of workers) {
      try {
        w.proc.stdin.end();
        w.proc.kill();
      } catch {}
    }
    workers.length = 0;
  }
  return { call, close, size };
}

// how many copies: leave a couple of cores for osu! and the rest of the PC
function poolSize() {
  const cores = (os.cpus() || []).length || 2;
  return Math.max(1, Math.min(8, cores - 2));
}

module.exports = { createPool, poolSize };
