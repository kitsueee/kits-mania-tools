// Reader for legacy osu!mania .osr files and .osu beatmaps.
(() => {
  "use strict";

  class Reader {
    constructor(bytes) { this.bytes = bytes; this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); this.p = 0; }
    u8() { return this.bytes[this.p++]; }
    u16() { const x = this.view.getUint16(this.p, true); this.p += 2; return x; }
    i32() { const x = this.view.getInt32(this.p, true); this.p += 4; return x; }
    u32() { const x = this.view.getUint32(this.p, true); this.p += 4; return x; }
    uleb() { let value = 0, shift = 0, b; do { b = this.u8(); value |= (b & 127) << shift; shift += 7; } while (b & 128 && shift < 35); return value >>> 0; }
    string() {
      const marker = this.u8();
      if (marker === 0) return "";
      if (marker !== 11) throw new Error("Invalid replay string marker");
      const size = this.uleb(), out = this.bytes.subarray(this.p, this.p + size); this.p += size;
      return new TextDecoder().decode(out);
    }
  }

  function lzmaDecompress(src) {
    let p = 0;
    const d = src[p++];
    if (d >= 225) throw new Error("Unsupported LZMA properties");
    const lc = d % 9, lp = Math.floor(d / 9) % 5, pb = Math.floor(d / 45);
    p += 4;
    const lo = (src[p] | (src[p + 1] << 8) | (src[p + 2] << 16) | (src[p + 3] << 24)) >>> 0;
    const hi = (src[p + 4] | (src[p + 5] << 8) | (src[p + 6] << 16) | (src[p + 7] << 24)) >>> 0;
    p += 8;
    const known = !(lo === 0xffffffff && hi === 0xffffffff), unpackSize = known ? hi * 4294967296 + lo : -1;
    if (known && unpackSize > 256 * 1024 * 1024) throw new Error("Replay is too large to decode");
    let out = new Uint8Array(known ? Math.max(unpackSize, 1) : Math.max(src.length * 6, 1024)), outPos = 0;
    const grow = n => { if (outPos + n <= out.length) return; let size = Math.max(1024, out.length * 2); while (size < outPos + n) size *= 2; const next = new Uint8Array(size); next.set(out); out = next; };
    let range = 0xffffffff, code = 0;
    if (src[p++] !== 0) throw new Error("Invalid LZMA stream");
    for (let i = 0; i < 4; i++) code = ((code * 256) + src[p++]) >>> 0;
    const norm = () => { if (range < 0x1000000) { range = (range * 256) >>> 0; code = ((code * 256) + (p < src.length ? src[p++] : 0)) >>> 0; } };
    const probs = n => new Uint16Array(n).fill(1024);
    const bit = (a, i) => { const q = a[i], bound = (range >>> 11) * q; let v; if (code < bound) { range = bound; a[i] = q + ((2048 - q) >> 5); v = 0; } else { range -= bound; code -= bound; a[i] = q - (q >> 5); v = 1; } range >>>= 0; code >>>= 0; norm(); return v; };
    const direct = n => { let v = 0; for (; n > 0; n--) { range >>>= 1; let b = 0; if (code >= range) { code -= range; b = 1; } v = ((v << 1) | b) >>> 0; norm(); } return v; };
    const tree = (a, base, n) => { let m = 1; for (let i = 0; i < n; i++) m = (m << 1) + bit(a, base + m); return m - (1 << n); };
    const rtree = (a, base, n) => { let m = 1, v = 0; for (let i = 0; i < n; i++) { const b = bit(a, base + m); m = (m << 1) + b; v |= b << i; } return v; };
    const lenDec = () => ({ choice: probs(2), low: probs(128), mid: probs(128), high: probs(256) });
    const len = (a, ps) => bit(a.choice, 0) === 0 ? tree(a.low, ps << 3, 3) : bit(a.choice, 1) === 0 ? 8 + tree(a.mid, ps << 3, 3) : 16 + tree(a.high, 0, 8);
    const lit = probs(0x300 << (lc + lp)), isMatch = probs(192), isRep = probs(12), isRepG0 = probs(12), isRepG1 = probs(12), isRepG2 = probs(12), isRep0Long = probs(192), posSlot = probs(256), posDec = probs(115), align = probs(16), lenD = lenDec(), repLenD = lenDec();
    let rep0 = 0, rep1 = 0, rep2 = 0, rep3 = 0, state = 0;
    const pbMask = (1 << pb) - 1, lpMask = (1 << lp) - 1;
    while (!known || outPos < unpackSize) {
      if (!known && outPos > src.length * 256) throw new Error("Invalid uncompressed LZMA length");
      const ps = outPos & pbMask;
      if (bit(isMatch, (state << 4) + ps) === 0) {
        const prev = outPos ? out[outPos - 1] : 0, base = 0x300 * (((outPos & lpMask) << lc) + (prev >> (8 - lc)));
        let sym = 1;
        if (state >= 7) { let match = out[outPos - rep0 - 1]; do { const m = (match >> 7) & 1; match <<= 1; const b = bit(lit, base + ((1 + m) << 8) + sym); sym = (sym << 1) | b; if (m !== b) break; } while (sym < 0x100); }
        while (sym < 0x100) sym = (sym << 1) | bit(lit, base + sym);
        grow(1); out[outPos++] = sym - 0x100; state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6; continue;
      }
      let count;
      if (bit(isRep, state)) {
        if (!outPos) throw new Error("Invalid LZMA replay data");
        if (!bit(isRepG0, state)) { if (!bit(isRep0Long, (state << 4) + ps)) { state = state < 7 ? 9 : 11; grow(1); out[outPos] = out[outPos - rep0 - 1]; outPos++; continue; } }
        else { let dist; if (!bit(isRepG1, state)) dist = rep1; else { if (!bit(isRepG2, state)) dist = rep2; else { dist = rep3; rep3 = rep2; } rep2 = rep1; } rep1 = rep0; rep0 = dist; }
        count = len(repLenD, ps); state = state < 7 ? 8 : 11;
      } else {
        rep3 = rep2; rep2 = rep1; rep1 = rep0; count = len(lenD, ps); state = state < 7 ? 7 : 10;
        const slot = tree(posSlot, (count < 3 ? count : 3) << 6, 6); let dist;
        if (slot < 4) dist = slot; else { const nd = (slot >> 1) - 1; dist = ((2 | (slot & 1)) * Math.pow(2, nd)) >>> 0; if (slot < 14) dist = (dist + rtree(posDec, dist - slot, nd)) >>> 0; else { dist = (dist + direct(nd - 4) * 16) >>> 0; dist = (dist + rtree(align, 0, 4)) >>> 0; } }
        rep0 = dist; if (rep0 === 0xffffffff) break; if (rep0 >= outPos) throw new Error("Invalid LZMA back reference");
      }
      count += 2; if (known && outPos + count > unpackSize) count = unpackSize - outPos; grow(count);
      for (let i = 0; i < count; i++) { out[outPos] = out[outPos - rep0 - 1]; outPos++; }
    }
    return out.subarray(0, outPos);
  }

  // opts.std: also read osu!standard replays (mode 0); their frames keep the cursor (x, y) and the
  // key bits (M1=1 M2=2 K1=4 K2=8). Without it only osu!mania replays are read, as before.
  function parseOsr(buffer, opts) {
    const allowStd = !!(opts && opts.std);
    const bytes = new Uint8Array(buffer), r = new Reader(bytes);
    const mode = r.u8(), version = r.i32(), beatmapHash = r.string(), player = r.string(), replayHash = r.string();
    const counts = { n300: r.u16(), n100: r.u16(), n50: r.u16(), geki: r.u16(), katu: r.u16(), miss: r.u16() };
    const score = r.i32(), maxCombo = r.u16(), perfect = !!r.u8(), mods = r.u32(), lifeBar = r.string();
    const low = r.u32(), high = r.u32(), timestamp = high * 4294967296 + low;
    const compressedLength = r.i32();
    if (mode !== 3 && !(allowStd && mode === 0)) throw new Error("This replay is not osu!mania");
    if (compressedLength < 1 || r.p + compressedLength > bytes.length) throw new Error("Replay data is incomplete");
    const raw = lzmaDecompress(bytes.subarray(r.p, r.p + compressedLength));
    const text = new TextDecoder().decode(raw), frames = [];
    let time = 0, skippedInit = 0;
    for (const row of text.split(",")) {
      const parts = row.split("|");
      if (parts.length < 4 || parts[0] === "-12345") continue;
      const delta = Number(parts[0]), x = Number(parts[1]), y = Number(parts[2]), keys = Number(parts[3]);
      if (![delta, x, y, keys].every(Number.isFinite)) continue;
      time += delta;
      if (skippedInit < 2 && x === 256 && y === -500) { skippedInit++; continue; }
      if (frames.length && time < frames[frames.length - 1].time) continue;
      // osu!mania stores the pressed columns as a bit mask in x (z is unused and always 0)
      if (mode === 0) frames.push({ time, x, y, keys: Math.round(keys) >>> 0 });
      else frames.push({ time, keys: Math.round(x) >>> 0 });
    }
    if (!frames.length) throw new Error("The replay contains no usable key frames");
    const rate = mods & ((1 << 6) | (1 << 9)) ? 1.5 : mods & (1 << 8) ? 0.75 : 1;
    return { mode, version, beatmapHash, player, replayHash, counts, score, maxCombo, perfect, mods, lifeBar, timestamp, frames, rate };
  }

  // the frames of an osu!standard replay as StdCore.judge wants them: { t, x, y, keys }, t in map ms
  function stdFrames(replay) {
    return (replay && replay.frames || []).map(f => ({ t: f.time, x: f.x, y: f.y, keys: f.keys }));
  }

  function md5Hex(bytes) {
    const K = new Int32Array(64), S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
    for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
    const n = bytes.length, padded = (((n + 8) >> 6) + 1) << 6, buf = new Uint8Array(padded); buf.set(bytes); buf[n] = 128;
    const dv = new DataView(buf.buffer); dv.setUint32(padded - 8, n * 8 >>> 0, true); dv.setUint32(padded - 4, Math.floor(n / 0x20000000), true);
    let a0 = 0x67452301, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476; const M = new Int32Array(16);
    for (let off = 0; off < padded; off += 64) {
      for (let i = 0; i < 16; i++) M[i] = dv.getInt32(off + i * 4, true);
      let A = a0, B = b0, C = c0, D = d0;
      for (let i = 0; i < 64; i++) { let F, g; if (i < 16) { F = (B & C) | (~B & D); g = i; } else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) & 15; } else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) & 15; } else { F = C ^ (B | ~D); g = (7 * i) & 15; } const t = D; D = C; C = B; const x = (A + F + K[i] + M[g]) | 0; B = (B + ((x << S[i]) | (x >>> (32 - S[i])))) | 0; A = t; }
      a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
    }
    let hex = ""; for (const v of [a0, b0, c0, d0]) for (let i = 0; i < 4; i++) hex += ((v >>> (i * 8)) & 255).toString(16).padStart(2, "0"); return hex;
  }

  function parseMap(bytes) {
    const text = new TextDecoder().decode(bytes), sections = {}, meta = {};
    let section = "";
    for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
      const line = raw.trim(); if (!line || line.startsWith("//")) continue;
      const head = /^\[(.+)]$/.exec(line); if (head) { section = head[1].toLowerCase(); sections[section] ||= []; continue; }
      if (section) sections[section].push(line);
    }
    const props = name => Object.fromEntries((sections[name] || []).map(x => { const i = x.indexOf(":"); return i < 0 ? ["", ""] : [x.slice(0, i).trim(), x.slice(i + 1).trim()]; }).filter(x => x[0]));
    const general = props("general"), metadata = props("metadata"), difficulty = props("difficulty");
    const keys = Math.max(1, Math.min(18, Math.round(Number(difficulty.CircleSize) || 4))), notes = [];
    for (const line of sections["hitobjects"] || []) {
      const f = line.split(","); if (f.length < 5) continue;
      const x = Number(f[0]), start = Number(f[2]), type = Number(f[3]); if (![x, start, type].every(Number.isFinite)) continue;
      const hold = !!(type & 128), lane = Math.max(0, Math.min(keys - 1, Math.floor(x * keys / 512)));
      let end = start;
      if (hold && f[5]) end = Number(f[5].split(":")[0]);
      notes.push({ lane, start, end: Number.isFinite(end) ? Math.max(start, end) : start, hold, type, raw: line });
    }
    notes.sort((a, b) => a.start - b.start || a.lane - b.lane);
    if (!notes.length) throw new Error("This beatmap has no mania notes");
    const bgLine = (sections["events"] || []).find(x => /^0\s*,\s*0\s*,/.test(x));
    const bg = bgLine && /"([^"]+)"/.exec(bgLine);
    const length=notes.reduce((end,n)=>Math.max(end,n.end),0);
    // timing points, for hitsounds: time, sample set (1 normal, 2 soft, 3 drum), custom sample index, volume
    const timing = (sections["timingpoints"] || []).map(x => x.split(",").map(Number)).filter(f => Number.isFinite(f[0]))
      .map(f => ({ time: f[0], set: f[3] || 0, index: f[4] || 0, volume: Number.isFinite(f[5]) ? f[5] : 100 })).sort((a, b) => a.time - b.time);
    const sampleSet = String(general.SampleSet || "Normal").toLowerCase();
    return { hash: md5Hex(bytes), keys, notes, length, timing, sampleSet, title: metadata.TitleUnicode || metadata.Title || "Untitled", artist: metadata.ArtistUnicode || metadata.Artist || "Unknown artist", creator: metadata.Creator || "", version: metadata.Version || "", audio: general.AudioFilename || "", background: bg && bg[1] || "" };
  }

  window.MFReplayCore = { parseOsr, parseMap, md5Hex, lzmaDecompress, stdFrames };
})();
