// The hub's Videos page: the videos the app keeps (dan clears, and the replay videos sent to Discord
// with "Keep every video" on; Settings → Videos), newest first, played right here
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  let videos = [], current = null, settings = {};
  const fmtDate = (t) => new Date(t).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const fmtLen = (s) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "");
  const fmtSize = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`);
  function title(v) {
    const m = v.meta;
    return m ? `${m.version || m.title || v.name}` : v.name.replace(/\.(mp4|webm)$/i, "");
  }
  function sub(v) {
    const m = v.meta || {};
    return [m.artist && m.title ? `${m.artist} - ${m.title}` : "", m.mods ? `+${m.mods}` : "", fmtDate(m.at || v.mtime), fmtLen(m.duration), fmtSize(v.size)].filter(Boolean).join(" · ");
  }
  function render() {
    const list = $("#list");
    if (!videos.length) {
      list.innerHTML = `<div class="empty">${settings.danVideos || settings.videoKeepAll ? "No videos yet. Clear a dan and its video shows up here a minute or so later." : "No videos yet. Turn on <b>Save a video of each dan clear</b> (or <b>Keep every video</b>) in Settings → Videos and they're saved here."}</div>`;
      $("#player").hidden = true;
      return;
    }
    list.innerHTML = videos
      .map((v, i) => {
        const m = v.meta || {};
        return `<button class="vcard${current === v.file ? " on" : ""}" data-i="${i}">${m.kind === "discord" ? `<span class="tag discord">SENT TO DISCORD</span>` : m.cleared ? `<span class="tag">✓ CLEARED</span>` : ""}<b>${esc(title(v))}</b>${m.acc != null ? `<span class="acc">${(+m.acc).toFixed(2)}%</span>` : ""}<span class="s">${esc(sub(v))}</span></button>`;
      })
      .join("");
  }
  function play(v, autoplay) {
    current = v.file;
    $("#player").hidden = false;
    const el = $("#video");
    if (el.dataset.file !== v.file) {
      el.dataset.file = v.file;
      el.src = v.url;
    }
    $("#pTitle").textContent = title(v);
    $("#pSub").textContent = sub(v);
    if (autoplay) el.play().catch(() => {});
    render();
  }
  async function load() {
    const [r, s] = await Promise.all([window.desk.videoList().catch(() => ({ videos: [] })), window.desk.getSettings().catch(() => ({}))]);
    settings = s || {};
    videos = (r && r.videos) || [];
    $("#lead").textContent = r && r.dir ? `Your dan clear and replay videos, in ${r.dir}.` : "Your dan clear and replay videos.";
    if (current && !videos.some((v) => v.file === current)) current = null;
    render();
    if (!current && videos.length) play(videos[0], false);
  }
  $("#list").addEventListener("click", (e) => {
    const b = e.target.closest("[data-i]");
    if (b) play(videos[+b.dataset.i], true);
  });
  $("#reveal").addEventListener("click", () => current && window.desk.videoReveal(current));
  $("#openFolder").addEventListener("click", () => window.desk.videoOpenFolder());
  $("#pickFolder").addEventListener("click", async () => (await window.desk.videoPickFolder()) && load());
  if (window.desk.on) {
    window.desk.on("videosChanged", load);
    window.desk.on("settings", (s) => ((settings = s || settings), render()));
  }
  load();
})();
