// Reads lazer's skins from its database (client.realm), only reading, never writing. lazer keeps a
// skin's files in its file store under their SHA-256; which file is "mania-note1H.png" for which
// skin is only written down in client.realm. There's no small library for that file, so this reads
// the few tables it needs straight from Realm's file format (core file format 24 and the like):
//   class_Skin (ID, Name, Files -> class_RealmNamedFileUsage), class_RealmNamedFileUsage (File ->
//   class_File, Filename), class_File (Hash). The current skin's ID is in lazer's game.ini.
// Realm switches to a new version of the file by flipping one byte in its header, so reading while
// lazer runs sees one whole version; if anything looks wrong the read just fails and is tried later.
const fs = require("fs");
const path = require("path");

function reader(buf) {
  const hdr = (ref) => {
    if (ref <= 0 || ref + 8 > buf.length || buf.readUInt32BE(ref) !== 0x41414141) throw new Error("bad node");
    const f = buf[ref + 4];
    return { inner: !!(f & 0x80), refs: !!(f & 0x40), ctx: !!(f & 0x20), wtype: (f >> 3) & 3, width: (1 << (f & 7)) >> 1, size: (buf[ref + 5] << 16) | (buf[ref + 6] << 8) | buf[ref + 7] };
  };
  // the numbers in a node; unsigned for key arrays
  const ints = (ref, unsigned) => {
    const h = hdr(ref), w = h.width, n = h.size, p = ref + 8, out = new Array(n);
    if (h.wtype !== 0) throw new Error("not numbers");
    if (w === 0) out.fill(0);
    else if (w < 8) for (let i = 0; i < n; i++) out[i] = (buf[p + ((i * w) >> 3)] >> ((i * w) & 7)) & ((1 << w) - 1);
    else if (w === 8) for (let i = 0; i < n; i++) out[i] = unsigned ? buf[p + i] : buf.readInt8(p + i);
    else if (w === 16) for (let i = 0; i < n; i++) out[i] = unsigned ? buf.readUInt16LE(p + 2 * i) : buf.readInt16LE(p + 2 * i);
    else if (w === 32) for (let i = 0; i < n; i++) out[i] = unsigned ? buf.readUInt32LE(p + 4 * i) : buf.readInt32LE(p + 4 * i);
    else for (let i = 0; i < n; i++) out[i] = Number(buf.readBigInt64LE(p + 8 * i));
    return { h, v: out };
  };
  const bytes = (ref) => {
    const h = hdr(ref);
    return buf.subarray(ref + 8, ref + 8 + (h.wtype === 1 ? h.size * h.width : h.size));
  };
  const strLeaf = (ref) => {
    const h = hdr(ref);
    if (h.wtype === 1 && !h.refs) {
      const out = [];
      for (let i = 0; i < h.size; i++) {
        if (!h.width) { out.push(""); continue; }
        const s = buf.subarray(ref + 8 + i * h.width, ref + 8 + (i + 1) * h.width);
        out.push(s.subarray(0, h.width - 1 - s[h.width - 1]).toString("utf8"));
      }
      return out;
    }
    if (h.refs && !h.inner) {
      const v = ints(ref).v;
      if (h.ctx) return v.map((r) => (r ? bytes(r).toString("utf8").replace(/\0+$/, "") : null));
      const offs = ints(v[0]).v, b = bytes(v[1]), out = [];
      let prev = 0;
      for (const o of offs) { out.push(b.subarray(prev, o - 1).toString("utf8")); prev = o; }
      return out;
    }
    throw new Error("unknown text column");
  };
  // B+trees: an inner node is [offsets, children..., total]
  const bptInts = (ref) => {
    const { h, v } = ints(ref);
    if (!h.inner) return v;
    return v.slice(1, -1).flatMap(bptInts);
  };
  const bptStrs = (ref) => {
    if (!hdr(ref).inner) return strLeaf(ref);
    return ints(ref).v.slice(1, -1).flatMap(bptStrs);
  };
  const uuids = (ref) => {
    const h = hdr(ref), out = [];
    for (let i = 0; ; i++) {
      const o = Math.floor(i / 8) * 129 + 1 + (i % 8) * 16;
      if (o + 16 > h.size) break;
      out.push(buf.subarray(ref + 8 + o, ref + 8 + o + 16).toString("hex"));
    }
    return out;
  };
  // the objects of a table: inner cluster nodes are [keys or 0, depth, size, children...]
  function* clusters(ref, off = 0) {
    const { h, v } = ints(ref);
    if (h.inner) {
      const depth = v[1] >> 1, kids = v.slice(3);
      const koffs = v[0] ? ints(v[0], true).v : kids.map((_, i) => i * 2 ** (depth * 8));
      for (let i = 0; i < kids.length; i++) yield* clusters(kids[i], off + koffs[i]);
    } else {
      const k = v[0];
      const keys = k & 1 ? Array.from({ length: (k - 1) / 2 }, (_, i) => i) : ints(k, true).v;
      yield [keys.map((x) => off + x), v];
    }
  }
  const top = Number(buf[23] & 1 ? buf.readBigUInt64LE(8) : buf.readBigUInt64LE(0));
  const topv = ints(top).v;
  const tableNames = bptStrs(topv[0]);
  const tables = ints(topv[1]).v;
  function table(name, want) {
    const i = tableNames.indexOf(name);
    if (i < 0) throw new Error(`no ${name}`);
    const tv = ints(tables[i]).v;
    const spec = ints(tv[0]).v;
    const names = bptStrs(spec[1]);
    const colKeys = ints(spec[5]).v;
    // a column's place in an object: the low 16 bits of its column key
    const where = {};
    for (const [field, [col, kind]] of Object.entries(want)) {
      const ci = names.indexOf(col);
      if (ci < 0) throw new Error(`no ${name}.${col}`);
      where[field] = [(colKeys[ci] & 0xffff) + 1, kind];
    }
    const rows = new Map();
    for (const [keys, leaf] of clusters(tv[2])) {
      const vals = {};
      for (const [field, [li, kind]] of Object.entries(where)) {
        const r = leaf[li];
        vals[field] = kind === "str" ? bptStrs(r) : kind === "uuid" ? uuids(r) : kind === "bool" || kind === "int" ? bptInts(r) : r ? bptInts(r) : [];
      }
      keys.forEach((k, j) => {
        const o = {};
        for (const f in vals) o[f] = vals[f][j];
        rows.set(k, o);
      });
    }
    return rows;
  }
  return { table, bptInts };
}

// the GUID text as Realm stores it (lazer's game.ini writes it the usual way)
const guidHex = (s) => String(s || "").toLowerCase().replace(/[^0-9a-f]/g, "");

function create() {
  let cache = { file: null, mtime: 0, size: 0, skins: null, at: 0 };

  // client.realm changes with every play while lazer runs; reading it (tens of MB) is only worth it
  // when a skin isn't found, or every few minutes for skins edited in lazer
  function load(folder, fresh) {
    const file = path.join(folder, "client.realm");
    if (cache.file === file && !fresh && Date.now() - cache.at < 5 * 60 * 1000) return cache.skins;
    const st = fs.statSync(file);
    if (cache.file === file && cache.mtime === st.mtimeMs && cache.size === st.size) {
      cache.at = Date.now();
      return cache.skins;
    }
    const r = reader(fs.readFileSync(file));
    const skinRows = r.table("class_Skin", { id: ["ID", "uuid"], name: ["Name", "str"], files: ["Files", "list"], gone: ["DeletePending", "bool"] });
    const usage = r.table("class_RealmNamedFileUsage", { file: ["File", "int"], name: ["Filename", "str"] });
    const files = r.table("class_File", { hash: ["Hash", "str"] });
    const skins = [];
    for (const s of skinRows.values()) {
      if (!s.files || s.gone) continue;
      const map = new Map();
      for (const k of r.bptInts(s.files)) {
        const u = usage.get(k);
        const f = u && u.file ? files.get(u.file - 1) : null;
        if (u && f && f.hash) map.set(String(u.name).replace(/\\/g, "/").toLowerCase(), f.hash);
      }
      if (map.size) skins.push({ id: s.id, name: s.name, files: map });
    }
    cache = { file, mtime: st.mtimeMs, size: st.size, skins, at: Date.now() };
    return skins;
  }

  // the skin with this name (lazer's current one, game.ini's Skin = <id>, if two share it)
  function find(folder, name, fresh) {
    let skins;
    try { skins = load(folder, fresh); } catch { return null; }
    let id = "";
    try { id = guidHex((/^\s*Skin\s*=\s*(\S+)/m.exec(fs.readFileSync(path.join(folder, "game.ini"), "utf8")) || [])[1]); } catch {}
    const byId = id && skins.find((s) => s.id === id);
    const strip = (x) => String(x || "").replace(/\s*[[(]modified[\])]\s*$/i, "").trim().toLowerCase();
    const named = skins.filter((s) => strip(s.name) === strip(name));
    // the name tosu reads from lazer decides; the id only picks between skins with the same name
    const skin = !name ? byId || null : named.find((x) => byId && x.id === byId.id) || named[named.length - 1] || null;
    if (!skin) return fresh || !named ? null : find(folder, name, true);
    const store = path.join(folder, "files");
    return {
      where: `lazer: ${skin.name}`,
      has: (rel) => skin.files.has(rel),
      read: (rel) => {
        const h = skin.files.get(rel);
        return fs.readFileSync(path.join(store, h[0], h.slice(0, 2), h));
      },
    };
  }

  return { find, reader };
}

module.exports = { create, reader };
