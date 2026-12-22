// The music page: the songs in your library (one per song folder and audio file), at 0.25x to 3x,
// keeping the pitch or changing it with the speed.
(() => {
  if (window.top !== window) document.documentElement.classList.add("in-hub");
  const $ = (s) => document.querySelector(s);
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const desk = window.desk, audio = $("#audio");
  let songs = [], shown = [], current = -1, shuffle = false, url = null, artUrl = null;
  const fmt = (s) => (isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "0:00");

  async function load() {
    const maps = (await desk.libraryList()) || [];
    const seen = new Map();
    for (const m of maps) {
      if (m.rate || !m.audio) continue;
      const key = `${m.folder}|${m.audio.toLowerCase()}`;
      if (!seen.has(key)) seen.set(key, { file: m.file, audio: m.audio, bg: m.bg, title: m.title, artist: m.artist, creator: m.creator, length: m.length, folder: m.folder });
    }
    songs = [...seen.values()].sort((a, b) => `${a.artist} ${a.title}`.localeCompare(`${b.artist} ${b.title}`));
    list();
  }
  function list() {
    const q = $("#q").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    shown = songs.filter((s) => !q.length || q.every((w) => `${s.title} ${s.artist} ${s.creator}`.toLowerCase().includes(w)));
    $("#count").textContent = songs.length ? `${shown.length} of ${songs.length} songs${shown.length > 600 ? " (first 600 shown)" : ""}` : "No songs yet. The music list comes from the library (it fills in after a scan of your Songs folder).";
    $("#list").innerHTML = shown.slice(0, 600).map((s) => `<div class="song${songs[current] === s ? " on" : ""}" data-i="${songs.indexOf(s)}"><b>${esc(s.title)}</b><span>${esc(s.artist)}</span></div>`).join("");
  }
  $("#q").addEventListener("input", list);
  $("#list").addEventListener("click", (e) => {
    const el = e.target.closest(".song");
    if (el) play(+el.dataset.i);
  });

  async function play(i, song) {
    const s = song || songs[i];
    if (!s) return;
    current = song ? songs.findIndex((x) => x.file === s.file) : i;
    try {
      const bytes = await desk.audioBytes(s.file, s.audio);
      if (!bytes) throw new Error("the audio file is missing");
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(new Blob([bytes]));
      audio.src = url;
      applyRate();
      audio.volume = +$("#vol").value / 100;
    } catch (err) {
      $("#sub").textContent = `Couldn't play this song (${String(err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")}).`;
      return;
    }
    $("#ttl").textContent = s.title;
    $("#sub").textContent = `${s.artist} · mapped by ${s.creator}`;
    audio.play().catch((err) => ($("#sub").textContent = `Couldn't play this song (${err.message || err}).`));
    $("#art").style.backgroundImage = "";
    if (s.bg) {
      try {
        const b = await desk.audioBytes(s.file, s.bg);
        if (!b) throw 0;
        if (artUrl) URL.revokeObjectURL(artUrl);
        artUrl = URL.createObjectURL(new Blob([b]));
        $("#art").style.backgroundImage = `url("${artUrl}")`;
      } catch {}
    }
    list();
  }
  function step(d) {
    if (!songs.length) return;
    const pool = shown.length ? shown : songs;
    if (shuffle) return play(songs.indexOf(pool[Math.floor(Math.random() * pool.length)]));
    const at = pool.indexOf(songs[current]);
    play(songs.indexOf(pool[(at + d + pool.length) % pool.length]));
  }
  function applyRate() {
    const r = +$("#rate").value;
    audio.preservesPitch = !$("#pitch").checked;
    audio.playbackRate = r;
    $("#rateOut").textContent = `${r.toFixed(2)}×`;
  }
  $("#play").addEventListener("click", () => {
    if (!audio.src) return step(0);
    audio.paused ? audio.play() : audio.pause();
  });
  $("#prev").addEventListener("click", () => (audio.currentTime > 3 ? (audio.currentTime = 0) : step(-1)));
  $("#next").addEventListener("click", () => step(1));
  $("#shuffle").addEventListener("click", () => {
    shuffle = !shuffle;
    $("#shuffle").classList.toggle("on", shuffle);
  });
  $("#hovered").addEventListener("click", async () => {
    const i = await desk.toolsInfo();
    if (!i || !i.map) return ($("#sub").textContent = "Hover a map in osu!'s song select first (tosu needs to be running).");
    const m = i.map;
    play(-1, { file: m.file, audio: m.audio, bg: "", title: m.title, artist: m.artist, creator: m.creator });
  });
  $("#rate").addEventListener("input", applyRate);
  $("#pitch").addEventListener("change", applyRate);
  $("#vol").addEventListener("input", () => (audio.volume = +$("#vol").value / 100));
  $("#pos").addEventListener("input", () => audio.duration && (audio.currentTime = (+$("#pos").value / 1000) * audio.duration));
  audio.addEventListener("timeupdate", () => {
    $("#cur").textContent = fmt(audio.currentTime);
    $("#dur").textContent = fmt(audio.duration);
    if (audio.duration && document.activeElement !== $("#pos")) $("#pos").value = String(Math.round((audio.currentTime / audio.duration) * 1000));
  });
  audio.addEventListener("play", () => ($("#play").textContent = "⏸"));
  audio.addEventListener("pause", () => ($("#play").textContent = "▶"));
  audio.addEventListener("ended", () => step(1));
  desk.on("libraryChanged", load);
  load();
})();
