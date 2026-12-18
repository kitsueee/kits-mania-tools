# Kits Mania Tools

Kits Mania Tools is a desktop overlay and replay renderer for osu!mania. The live overlay reads play data from tosu and shows per-finger and per-hand judgements, accuracy, timing, long-note release timing, and map density.

It runs independently; it does not require Hashi. On Windows, it can download and start tosu automatically the first time it runs when **Start tosu when Kits Mania Tools opens** is enabled.

## Screenshots

**Live overlay:** per-finger and per-hand accuracy, judgements, early/late, LN release timing on your skin's long note, and the map's density along the bottom.

![Live overlay](docs/screenshots/overlay.png)

**Score image:** what **Copy score** puts on the clipboard and what's posted to Discord.

![Score image](docs/screenshots/score-image.png)

**Replay renderer:** plays an exported `.osr` with your skin, hitsounds and combo, and exports a video.

![Replay renderer](docs/screenshots/replay-renderer.png)

**Settings**

<img src="docs/screenshots/settings.png" alt="Settings" width="600">

## Features

- Per-finger and per-hand accuracy and judgement counts
- Early and late counts for normal notes
- osu!'s overall accuracy and result judgements
- Long-note release timing and skin artwork
- A map density playbar
- Score banners and Discord webhook posting, including optional automatic posting
- Overlay and regular window modes
- Replay playback and video export using `.osr` replays, matching `.osu` beatmaps, and the active osu! skin
- Replay audio volume control with a saved preference
- Pause counter (how many pauses and how long), shown live, on the score image and in Discord
- Replay combo numbers and hitsounds, and fast background video export
- One-click updates from GitHub Releases

## Download

See [GitHub Releases](https://github.com/kitsueee/kits-mania-tools/releases) for versioned downloads. Releases include a ready-to-run Windows x64 ZIP and a source ZIP. Unzip the Windows download and run `Kits Mania Tools.exe`.

In the Windows app, click **Update** in the top bar to check GitHub for a newer release and install it.

## Run from source

You need Node.js and npm. From the repository folder, run:

```powershell
cd app
npm install
npm start
```

The dan calculator is built separately. See [BUILD.md](BUILD.md) for the Rust/C++ build steps and Windows packaging command.

## tosu setup

Kits Mania Tools connects to tosu at `127.0.0.1:24050` by default. On Windows, first launch downloads tosu if it is not already configured and auto-start is enabled. You can also use the tosu controls in Settings to select an existing installation, download it, or start it manually.

## Replay Renderer

Open **Replay Renderer** from the app toolbar or tray. Choose the folder where osu! exports replays to browse saved `.osr` files or load the newest one. osu! can export a replay with F2 from the results screen or from a score's replay menu. The renderer searches the adjacent Songs folder for the replay's matching beatmap; choose a `.osu` file or Songs folder manually if needed. It reads the active skin from tosu when the game is open; otherwise choose the skin folder. Set scroll speed using osu!'s 1–40 values, play and seek the preview, then export a video. Beatmap background images are not included.

## Discord

Create a Discord webhook for the channel where you want scores posted, then add its URL in **Settings → Discord**. You can set a message template, choose whether to attach the score banner, and enable automatic posting after completed plays. Treat the webhook URL like a password: anyone who has it can post to that channel.

## Releases

### 1.6.3

- Build the osu! Songs beatmap index once and reuse it across replays and app restarts; add **Rebuild map index** for newly added maps.
- Restore the replay, beatmap, and skin panel markers used by the renderer while loading files.

### 1.6.2

- Find the matching beatmap automatically from the selected osu! replay folder and cache a local index for later replay loads.
- Use osu!'s 1–40 scroll speed values and remove beatmap background images from renders.
- Show status while replay files, beatmaps, audio, skins, and folders load.

### 1.6.1

- Add a remembered osu! replay folder, newest-first replay picker, and **Load latest** button.
- Restyle the Replay Renderer to match Kits Mania Tools and rename the window.

### 1.6.0

- Add an osu!mania replay renderer with active-skin notes, playback controls, and video export.
- Refresh the displayed overall accuracy when changing songs.
- Make **Copy Score** use the configured Discord message and the same score banner. It follows the Discord image setting.
- On Windows, download and start tosu automatically on first launch when it is missing and auto-start is enabled.

