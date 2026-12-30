// Where a skin's files are when tosu can't hand them over. tosu reads them from stable's Skins
// folder; lazer keeps skins inside its own database and file store, which tosu can't read. So for
// lazer the skin is looked for, by its name, in:
//   1. the folder or .osk picked in Settings ("lazer skin"),
//   then lazer's own database (lazerrealm.js), which has every skin imported into lazer,
//   2. a folder in stable's Skins folder with the same name (most lazer skins came from there),
//   3. an .osk in lazer's "exports" folder with the same name (Settings > Skin > Export in lazer).
// Everything here only reads.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const norm = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/\s*[[(]modified[\])]\s*$/i, "")
    .replace(/\.osk$/i, "")
    .replace(/[^a-z0-9\u00c0-\uffff]+/g, "");

// ---- .osk files are zips: read the list once, then single entries on demand ----
function readZipIndex(file) {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size;
    const tailLen = Math.min(size, 65557);
    const tail = Buffer.alloc(tailLen);
    fs.readSync(fd, tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tailLen - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error("not a zip");
    const count = tail.readUInt16LE(eocd + 10), cdSize = tail.readUInt32LE(eocd + 12), cdOff = tail.readUInt32LE(eocd + 16);
    const cd = Buffer.alloc(cdSize);
    fs.readSync(fd, cd, 0, cdSize, cdOff);
    const entries = new Map();
    let p = 0;
    for (let n = 0; n < count && p + 46 <= cd.length; n++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) break;
      const flags = cd.readUInt16LE(p + 8), method = cd.readUInt16LE(p + 10);
      const csize = cd.readUInt32LE(p + 20), usize = cd.readUInt32LE(p + 24);
      const nl = cd.readUInt16LE(p + 28), el = cd.readUInt16LE(p + 30), cl = cd.readUInt16LE(p + 32);
      const local = cd.readUInt32LE(p + 42);
      const name = cd.slice(p + 46, p + 46 + nl).toString(flags & 0x800 ? "utf8" : "latin1").replace(/\\/g, "/");
      if (!(flags & 1) && !name.endsWith("/") && usize < 32 * 1024 * 1024) entries.set(name.toLowerCase(), { name, method, csize, local });
      p += 46 + nl + el + cl;
    }
    return entries;
  } finally {
    fs.closeSync(fd);
  }
}
function readZipEntry(file, e) {
  const fd = fs.openSync(file, "r");
  try {
    const head = Buffer.alloc(30);
    fs.readSync(fd, head, 0, 30, e.local);
    if (head.readUInt32LE(0) !== 0x04034b50) throw new Error("damaged zip");
    const start = e.local + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
    const data = Buffer.alloc(e.csize);
    fs.readSync(fd, data, 0, e.csize, start);
    if (e.method === 0) return data;
    if (e.method === 8) return zlib.inflateRawSync(data);
    throw new Error("unsupported compression");
  } finally {
    fs.closeSync(fd);
  }
}

// ---- a folder: every file under it (a few levels), by lower-case path ----
function readDirIndex(dir) {
  const out = new Map();
  (function walk(d, rel, depth) {
    let items = [];
    try { items = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const it of items) {
      if (out.size >= 6000) return;
      const r = rel ? `${rel}/${it.name}` : it.name;
      if (it.isDirectory()) { if (depth < 3) walk(path.join(d, it.name), r, depth + 1); }
      else out.set(r.toLowerCase(), path.join(d, it.name));
    }
  })(dir, "", 0);
  return out;
}

const lazerRealm = require("./lazerrealm").create();

function create({ skinsDir, lazerFolder, picked }) {
  let cur = { key: null, src: null, at: 0 };

  function candidates(name) {
    const want = norm(name);
    const out = [];
    const p = picked();
    if (p) out.push(p);
    if (!want) return out;
    const sd = skinsDir();
    if (sd) {
      try {
        for (const d of fs.readdirSync(sd, { withFileTypes: true })) {
          if ((d.isDirectory() || /\.osk$/i.test(d.name)) && norm(d.name) === want) out.push(path.join(sd, d.name));
        }
      } catch {}
    }
    const lz = lazerFolder();
    if (lz) {
      try {
        const ex = path.join(lz, "exports");
        const found = fs.readdirSync(ex).filter((f) => /\.osk$/i.test(f) && norm(f.replace(/\s*\(\d+\)(?=\.osk$)/i, "")) === want)
          .map((f) => path.join(ex, f))
          .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
        out.push(...found);
      } catch {}
    }
    return out;
  }

  function open(file) {
    const st = fs.statSync(file);
    if (st.isDirectory()) {
      const idx = readDirIndex(file);
      return { where: file, has: (r) => idx.has(r), read: (r) => fs.readFileSync(idx.get(r)) };
    }
    const idx = readZipIndex(file);
    return { where: file, has: (r) => idx.has(r), read: (r) => readZipEntry(file, idx.get(r)) };
  }

  // the source for a skin name, or null; a picked skin is used whatever lazer's skin is called
  function source(name) {
    const key = `${name}|${picked() || ""}`;
    // looked up again now and then, for a skin imported or edited in lazer since
    if (cur.key === key && Date.now() - cur.at < 30000) return cur.src;
    let src = null;
    const lz = !picked() && lazerFolder();
    if (lz) src = lazerRealm.find(lz, name);
    if (!src) for (const c of candidates(name)) {
      try {
        const s = open(c);
        if (s.has("skin.ini") || [...["mania-note1.png", "mania-note1@2x.png"]].some((r) => s.has(r))) { src = s; break; }
      } catch {}
    }
    cur = { key, src, at: Date.now() };
    return src;
  }

  return {
    info(name) {
      const s = source(name);
      return s ? { where: s.where } : null;
    },
    file(name, rel) {
      const s = source(name);
      const r = String(rel || "").replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
      if (!s || !r || r.split("/").includes("..") || !s.has(r)) return null;
      return new Uint8Array(s.read(r));
    },
    reset() { cur = { key: null, src: null, at: 0 }; },
  };
}

module.exports = { create, norm };
