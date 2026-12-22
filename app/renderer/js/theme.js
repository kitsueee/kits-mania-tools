// The app's colour theme: one accent colour every window uses (Settings → Look → Theme).
(() => {
  const THEMES = { lavender: "#8f93e6", ocean: "#4cb8ff", mint: "#45d39b", rose: "#ff7aa8", amber: "#ffb347", crimson: "#ff6464", mono: "#cfd2dc" };
  const apply = (s) => {
    const c = THEMES[(s && s.theme) || "lavender"] || THEMES.lavender;
    document.documentElement.style.setProperty("--accent", c);
  };
  window.MFThemes = THEMES;
  // inside the hub, Ctrl+K opens its command palette from any page
  if (window.top !== window)
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        window.top.postMessage({ kmt: "palette" }, "*");
      }
    });
  if (!window.desk) return;
  desk.getSettings && desk.getSettings().then(apply);
  desk.on && desk.on("settings", apply);
})();
