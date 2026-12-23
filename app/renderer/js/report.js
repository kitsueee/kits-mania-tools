// The hub's "Report a bug" page: your description plus the app's details, opened as a GitHub
// issue (or copied, to paste into one). Never sent anywhere else. The details come from the app with personal bits blanked out.
(() => {
  const $ = (s) => document.querySelector(s);
  let details = "";
  async function load() {
    $("#details").textContent = "Reading…";
    try {
      details = await desk.bugDetails();
    } catch (e) {
      details = `(couldn't read the app's details: ${e.message || e})`;
    }
    $("#details").textContent = details;
  }
  function report() {
    const what = $("#what").value.trim(), exp = $("#expected").value.trim();
    const parts = [`**What happened**\n${what || "(not filled in)"}`];
    if (exp) parts.push(`**Expected**\n${exp}`);
    if ($("#withDetails").checked) parts.push(`**App details**\n\`\`\`\n${details}\n\`\`\``);
    return parts.join("\n\n");
  }
  const title = () => $("#title").value.trim() || ($("#what").value.trim().split("\n")[0] || "Bug report").slice(0, 80);
  const say = (t, bad) => {
    $("#msg").textContent = t;
    $("#msg").classList.toggle("bad", !!bad);
  };
  const filled = () => {
    if ($("#what").value.trim()) return true;
    say("Write what happened first.", true);
    $("#what").focus();
    return false;
  };
  $("#withDetails").addEventListener("change", (e) => ($("#detailsBox").hidden = !e.target.checked));
  $("#refresh").addEventListener("click", (e) => {
    e.preventDefault();
    load();
  });
  $("#open").addEventListener("click", async () => {
    if (!filled()) return;
    await load();
    await desk.bugOpen(title(), report());
    say("Opened GitHub in your browser. Sign in if it asks, check it over and press “Create”.");
  });
  $("#copy").addEventListener("click", async () => {
    if (!filled()) return;
    await load();
    await desk.copyText(`${title()}\n\n${report()}`);
    say("Copied. Paste it into a new issue on the app's GitHub page, with a screenshot if you have one.");
  });
  load();
})();
