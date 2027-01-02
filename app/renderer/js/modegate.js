// A hub page that is for osu!mania only (Library and its practice planner, Map tools): in the
// hub's osu!standard mode it says so, with a button that switches the hub back to osu!mania.
// The hub tells its pages the mode with {kmt: "mode", mode}; the starting mode is settings.hubMode
// (docs/std-contract.md section 5). Outside the hub (its own window) the page is always shown.
//   <script src="js/modegate.js" data-title="The Library is for osu!mania maps"></script>
(() => {
  if (window.top === window || !window.desk) return;
  const cfg = (document.currentScript && document.currentScript.dataset) || {};
  const title = cfg.title || "This page is for osu!mania";
  let box = null;
  function build() {
    const st = document.createElement("style");
    st.textContent = `#kmtModeGate { position: fixed; inset: 0; z-index: 900; display: flex; align-items: center; justify-content: center; background: var(--bg, #121218); }
#kmtModeGate[hidden] { display: none; }
#kmtModeGate .g { max-width: 460px; padding: 26px 28px; border-radius: 14px; background: var(--card, #1b1b24); border: 1px solid var(--line, #2a2a36); text-align: center; font-family: "Outfit", "Segoe UI", sans-serif; }
#kmtModeGate svg { width: 34px; height: 34px; fill: none; stroke: var(--accent, #8f93e6); stroke-width: 1.8; stroke-linecap: round; }
#kmtModeGate b { display: block; margin: 10px 0 6px; font-size: 18px; font-weight: 800; color: var(--text, #ececf3); }
#kmtModeGate p { margin: 0 0 16px; font-size: 14px; font-weight: 600; color: var(--dim, #9a9aae); }
#kmtModeGate button { border: 1px solid var(--accent, #8f93e6); background: var(--accent, #8f93e6); color: #14141c; font: 700 13.5px "Outfit", "Segoe UI", sans-serif; padding: 8px 16px; border-radius: 9px; cursor: pointer; }
#kmtModeGate button:hover { filter: brightness(1.08); }`;
    document.head.appendChild(st);
    box = document.createElement("div");
    box.id = "kmtModeGate";
    box.hidden = true;
    box.innerHTML = `<div class="g"><svg viewBox="0 0 24 24"><path d="M6 4v16M10 4v16M14 4v16M18 4v16"/></svg><b></b><p>Switch to osu!mania at the top left to use it.</p><button type="button">Switch to osu!mania</button></div>`;
    box.querySelector("b").textContent = title;
    box.querySelector("button").addEventListener("click", () => window.top.postMessage({ kmt: "setMode", mode: "mania" }, "*"));
    document.body.appendChild(box);
  }
  function show(mode) {
    const std = mode === "osu";
    if (std && !box) build();
    if (box) box.hidden = !std;
  }
  let told = false; // a message from the hub is newer than the settings read at load
  window.addEventListener("message", (e) => e.data && e.data.kmt === "mode" && ((told = true), show(e.data.mode)));
  desk.getSettings().then((s) => told || show(s && s.hubMode)).catch(() => {});
})();
