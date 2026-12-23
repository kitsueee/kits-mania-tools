// The app's colour theme: one accent colour every window uses, and a base look (Dark, Midnight
// or Light) for the hub, its pages and the settings panel (Settings → Look → Theme).
(() => {
  const THEMES = { lavender: "#8f93e6", ocean: "#4cb8ff", mint: "#45d39b", rose: "#ff7aa8", amber: "#ffb347", crimson: "#ff6464", mono: "#cfd2dc" };
  const BASES = ["dark", "midnight", "light"];
  const root = document.documentElement;
  // the overlay keeps its own look; only its settings panel follows the base theme (css/looks.css)
  if (document.getElementById("settings") && document.getElementById("app")) root.classList.add("kmt-ov");
  if (!document.querySelector('link[data-looks]')) {
    const l = document.createElement("link");
    l.rel = "stylesheet";
    l.href = "css/looks.css";
    l.dataset.looks = "1";
    document.head.appendChild(l);
  }
  const setBase = (b) => {
    b = BASES.includes(b) ? b : "dark";
    if (b === "dark") delete root.dataset.base;
    else root.dataset.base = b;
    return b;
  };
  // the last one used, straight away, so a page doesn't flash dark before the settings arrive
  let cur;
  try {
    cur = setBase(localStorage.getItem("kmtBase"));
  } catch {
    cur = "dark";
  }
  const apply = (s) => {
    const c = THEMES[(s && s.theme) || "lavender"] || THEMES.lavender;
    root.style.setProperty("--accent", c);
    const b = setBase(s && s.baseTheme);
    try {
      localStorage.setItem("kmtBase", b);
    } catch {}
    // charts read their colours when drawn: draw them again
    // (a hub page that's hidden waits until it shows)
    if (b !== cur) {
      cur = b;
      const hidden = () => {
        try {
          return !!window.frameElement && !window.frameElement.getClientRects().length;
        } catch {
          return false;
        }
      };
      const redraw = () => (hidden() ? setTimeout(redraw, 400) : window.dispatchEvent(new Event("resize")));
      setTimeout(redraw, 60);
    }
  };
  window.MFThemes = THEMES;
  window.MFBases = BASES;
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
