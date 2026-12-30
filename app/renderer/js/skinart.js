// Reads the current osu! skin's long note art through tosu, column by column, the way stable
// picks it (and Hashi mirrors): skin.ini's [Mania] NoteImage{c}H/L/T for the key count, else
// mania-note{1,2,S}H/L/T; "-0" frames for animated art; a missing tail uses the head, flipped.
(() => {
  "use strict";
  const cache = new Map(); // skin|keys -> Promise<columns>
  let iniCache = { key: null, text: null };

  function suffix(keys, col) {
    if (keys % 2 === 1 && col === (keys - 1) / 2) return "S";
    const mirrored = col < keys / 2 ? col : keys - 1 - col;
    return mirrored % 2 === 0 ? "1" : "2";
  }

  // where the skin's files come from: tosu (stable's Skins folder), or, for lazer, a skin folder or
  // .osk on this PC that the app found by the skin's name (main.js, skinsource.js)
  function tosuSource(host, skin) {
    const q = `?s=${encodeURIComponent(skin)}`;
    const url = (rel) => `http://${host}/files/skin/${rel.split("/").map(encodeURIComponent).join("/")}${q}`;
    return {
      key: `tosu|${skin}`,
      async text(rel) {
        try {
          const r = await fetch(url(rel), { cache: "no-store" });
          return r.ok ? await r.text() : null;
        } catch {
          return null;
        }
      },
      image: (rel) => load(url(rel)),
    };
  }
  function localSource(skin) {
    const bytes = (rel) => (window.desk && desk.lazerSkinFile ? desk.lazerSkinFile(skin, rel).catch(() => null) : Promise.resolve(null));
    return {
      key: `local|${skin}`,
      async text(rel) {
        const b = await bytes(rel);
        return b ? new TextDecoder().decode(b) : null;
      },
      async image(rel) {
        const b = await bytes(rel);
        if (!b) return null;
        return load(URL.createObjectURL(new Blob([b], { type: "image/png" })));
      },
    };
  }

  async function iniText(src) {
    if (iniCache.key === src.key) return iniCache.text;
    let text = "";
    for (const name of ["skin.ini", "Skin.ini", "SKIN.INI"]) {
      const t = await src.text(name);
      if (t != null) {
        text = t;
        break;
      }
    }
    iniCache = { key: src.key, text };
    return text;
  }

  // the [Mania] section for this key count, as a map of its keys
  function maniaSection(text, keys) {
    let cur = null;
    let found = null;
    for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
      const line = raw.replace(/\/\/.*$/, "").trim();
      if (!line) continue;
      if (line.startsWith("[")) {
        if (cur && +cur.Keys === keys) found = found || cur;
        cur = /^\[mania\]$/i.test(line) ? {} : null;
        continue;
      }
      if (!cur) continue;
      const i = line.indexOf(":");
      if (i < 0) continue;
      cur[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
    if (cur && +cur.Keys === keys) found = found || cur;
    return found || {};
  }

  function load(url) {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve({ url, w: img.naturalWidth, h: img.naturalHeight, blank: invisible(img) });
      // osu! opens TIFFs saved as .png (some skins' long bodies are), browsers don't
      img.onerror = () => loadTiff(url).then(resolve, () => resolve(null));
      img.src = url;
    });
  }

  // a picture with nothing to see (1x1 placeholders, fully transparent tails): osu! gives it no room
  function invisible(img) {
    if (img.naturalWidth <= 1 && img.naturalHeight <= 1) return true;
    try {
      const w = Math.min(64, img.naturalWidth), h = Math.min(64, img.naturalHeight);
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const g = c.getContext("2d", { willReadFrequently: true });
      g.drawImage(img, 0, 0, w, h);
      const d = g.getImageData(0, 0, w, h).data;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 3) return false;
      return true;
    } catch {
      return false;
    }
  }

  // a TIFF as a picture the page can use: uncompressed, PackBits or LZW, 8 bits a sample.
  // only the first rows are kept (a canvas can't be taller than 32767), which is all a body shows
  async function loadTiff(url) {
    const res = await fetch(url);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const t = decodeTiff(new DataView(buf), new Uint8Array(buf), 2048);
    if (!t) return null;
    const c = document.createElement("canvas");
    c.width = t.w;
    c.height = t.rows;
    c.getContext("2d").putImageData(new ImageData(t.rgba, t.w, t.rows), 0, 0);
    const blob = await new Promise((ok) => c.toBlob(ok, "image/png"));
    if (!blob) return null;
    return { url: URL.createObjectURL(blob), w: t.w, h: t.rows, cut: t.rows < t.h, fullH: t.h };
  }

  function decodeTiff(dv, bytes, maxRows) {
    if (bytes.length < 8) return null;
    const le = bytes[0] === 0x49 && bytes[1] === 0x49;
    if (!le && !(bytes[0] === 0x4d && bytes[1] === 0x4d)) return null;
    const u16 = (o) => dv.getUint16(o, le);
    const u32 = (o) => dv.getUint32(o, le);
    if (u16(2) !== 42) return null;
    const ifd = u32(4);
    const n = u16(ifd);
    const tags = {};
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
      const size = type === 3 ? 2 : type === 4 ? 4 : 1;
      const at = count * size > 4 ? u32(e + 8) : e + 8;
      const vals = [];
      for (let k = 0; k < Math.min(count, 100000); k++) vals.push(type === 3 ? u16(at + k * 2) : type === 4 ? u32(at + k * 4) : bytes[at + k]);
      tags[tag] = vals;
    }
    const w = tags[256] && tags[256][0], h = tags[257] && tags[257][0];
    const spp = (tags[277] && tags[277][0]) || 1;
    const bps = (tags[258] && tags[258][0]) || 8;
    const comp = (tags[259] && tags[259][0]) || 1;
    const photo = tags[262] ? tags[262][0] : 2;
    const pred = (tags[317] && tags[317][0]) || 1;
    const offs = tags[273], counts = tags[279];
    const rps = (tags[278] && tags[278][0]) || h;
    if (!w || !h || bps !== 8 || !offs || ![1, 5, 32773].includes(comp)) return null;
    const rows = Math.min(h, maxRows);
    const rowBytes = w * spp;
    const raw = new Uint8Array(rowBytes * rows);
    let filled = 0;
    for (let si = 0; si < offs.length && filled < raw.length; si++) {
      const src = bytes.subarray(offs[si], offs[si] + (counts ? counts[si] : bytes.length - offs[si]));
      const want = Math.min(rps * rowBytes, raw.length - filled);
      let strip;
      if (comp === 1) strip = src.subarray(0, want);
      else if (comp === 32773) strip = unPackBits(src, rps * rowBytes);
      else strip = unLzw(src, rps * rowBytes);
      raw.set(strip.subarray(0, want), filled);
      filled += want;
    }
    if (pred === 2)
      for (let y = 0; y < rows; y++)
        for (let x = spp; x < rowBytes; x++) raw[y * rowBytes + x] = (raw[y * rowBytes + x] + raw[y * rowBytes + x - spp]) & 255;
    const rgba = new Uint8ClampedArray(w * rows * 4);
    for (let i = 0, j = 0; i < w * rows; i++, j += spp) {
      if (spp >= 3) {
        rgba[i * 4] = raw[j];
        rgba[i * 4 + 1] = raw[j + 1];
        rgba[i * 4 + 2] = raw[j + 2];
        rgba[i * 4 + 3] = spp >= 4 ? raw[j + 3] : 255;
      } else {
        const g = photo === 0 ? 255 - raw[j] : raw[j];
        rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = g;
        rgba[i * 4 + 3] = spp === 2 ? raw[j + 1] : 255;
      }
    }
    // straight alpha, as canvas wants it
    if (tags[338] && tags[338][0] === 1)
      for (let i = 0; i < rgba.length; i += 4) {
        const a = rgba[i + 3];
        if (a > 0 && a < 255) for (let c = 0; c < 3; c++) rgba[i + c] = Math.min(255, (rgba[i + c] * 255) / a);
      }
    return { w, h, rows, rgba };
  }

  function unPackBits(src, max) {
    const out = new Uint8Array(max);
    let i = 0, o = 0;
    while (i < src.length && o < max) {
      const n = (src[i++] << 24) >> 24;
      if (n >= 0) for (let k = 0; k <= n && o < max; k++) out[o++] = src[i++];
      else if (n !== -128) {
        const b = src[i++];
        for (let k = 0; k < 1 - n && o < max; k++) out[o++] = b;
      }
    }
    return out;
  }

  function unLzw(src, max) {
    const out = new Uint8Array(max);
    let o = 0, bitPos = 0, width = 9, dict = [], prev = null;
    const reset = () => {
      dict = [];
      for (let i = 0; i < 256; i++) dict[i] = [i];
      dict[256] = dict[257] = null;
      width = 9;
    };
    const read = () => {
      let v = 0;
      for (let k = 0; k < width; k++) {
        const byte = src[(bitPos + k) >> 3];
        if (byte === undefined) return 257;
        v = (v << 1) | ((byte >> (7 - ((bitPos + k) & 7))) & 1);
      }
      bitPos += width;
      return v;
    };
    reset();
    while (o < max) {
      const code = read();
      if (code === 257) break;
      if (code === 256) {
        reset();
        prev = null;
        continue;
      }
      let entry = dict[code];
      if (!entry && prev) entry = prev.concat(prev[0]);
      if (!entry) break;
      for (let k = 0; k < entry.length && o < max; k++) out[o++] = entry[k];
      if (prev) dict.push(prev.concat(entry[0]));
      prev = entry;
      if (dict.length + 1 >= 1 << width && width < 12) width++;
    }
    return out;
  }

  // first of a name's files that exists: @2x before plain, as the game prefers
  async function find(src, names) {
    for (const name of names) {
      if (!name) continue;
      const clean = name.replace(/\\/g, "/").replace(/\.png$/i, "");
      for (const v of [`${clean}@2x.png`, `${clean}.png`]) {
        const got = await src.image(v);
        if (got) return got;
      }
    }
    return null;
  }

  async function columns(src, keys) {
    const ini = maniaSection(await iniText(src), keys);
    const style = (c) => {
      const v = ini[`NoteBodyStyle${c}`] ?? ini.NoteBodyStyle;
      const n = parseInt(v, 10);
      return n === 0 || n === 2 ? n : 1; // stable's default: repeat from the top
    };
    const out = [];
    out.upsideDown = ini.UpsideDown === "1";
    for (let c = 0; c < keys; c++) {
      const s = suffix(keys, c);
      const ref = (k) => ini[`NoteImage${c}${k}`];
      const both = (k, base) => [ref(k) && `${ref(k)}-0`, ref(k), `${base}-0`, base];
      const head = (await find(src, both("H", `mania-note${s}H`))) || (await find(src, both("", `mania-note${s}`)));
      const body = await find(src, both("L", `mania-note${s}L`));
      let tail = await find(src, both("T", `mania-note${s}T`));
      const tailIsHead = !tail;
      if (!tail) tail = head;
      out.push({ head, body, tail, tailIsHead, suffix: s, bodyStyle: style(c) });
    }
    return out;
  }

  window.SkinArt = {
    // Load any skin image and convert TIFF data mislabeled as PNG for canvas use.
    loadImage(url) { return load(url); },
    // resolves to per-column art, or null when the skin's files can't be found (a lazer skin that
    // isn't on this PC as a folder or .osk, or a built-in skin). lazer: tosu can't read its skins
    get(host, skin, keys, lazer) {
      const key = `${lazer ? "L" : "S"}|${skin}|${keys}`;
      if (!cache.has(key)) {
        const usable = (cols) => (cols && cols.some((c) => c.head || c.body) ? cols : null);
        const viaTosu = () => columns(tosuSource(host, skin), keys).then(usable).catch(() => null);
        const viaLocal = () => columns(localSource(skin), keys).then(usable).catch(() => null);
        cache.set(key, lazer ? viaLocal() : viaTosu().then((c) => c || viaLocal()));
      }
      return cache.get(key);
    },
    // forget what was found, after a different skin is picked in Settings
    reset() {
      cache.clear();
      iniCache = { key: null, text: null };
    },
    suffix,
  };
})();
