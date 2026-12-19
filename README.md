# Kits Mania Tools

Kits Mania Tools is a desktop overlay and replay renderer for osu!mania. It reads your plays from [tosu](https://github.com/tosuapp/tosu) and shows per-finger and per-hand accuracy, judgements, timing, long-note release timing and map density. It can post your scores to Discord, show multiplayer standings, judge plays the way lazer does, and render replays to video.

It runs on its own; it doesn't need Hashi. On Windows it downloads and starts tosu by itself the first time it runs (when **Start tosu when Kits Mania Tools opens** is on).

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

### Live overlay
- Accuracy and judgement counts (MARV / PERF / GREAT / GOOD / BAD / MISS) for every finger and each hand, with osu!'s own overall accuracy
- Early/late counts for normal notes, per finger and per hand
- Long-note release timing per finger and hand, drawn on your skin's own long note with a line where you release on average
- Dan rating and MSD (from the same dan calculator Hashi uses), with dan badges
- pp now, if FC and SS, plus stars (rosu-pp)
- The map's density as a playbar along the bottom
- Mods next to the map name, ♥ Loved and a pink title on loved maps, and ✓ CLEARED on a dan clear (a dan course map finished with no pauses at 96% or more)
- Pause counter: how many times you paused and for how long
- Your **global place on the map** when a finished play makes the top 50 and is your best there
- **Multiplayer:** your place large ("3rd of 6") and the other players smaller, with their scores and accuracy, live and on the results screen
- **Lazer accuracy** option: judges the play the way osu!lazer does (each long note's start and release judged separately, MAX worth 305). On the results screen it's exact, worked out from the replay osu! saves.
- Window and overlay modes, upscroll/downscroll for the LN picture, gradients, labels and more in Settings

### LN release window
A small window that floats over osu! and shows how you're releasing long notes: **gold** on time, fading to fully **blue** when you release early and fully **red** when late. Pick **Colour** (just the colour) or **Bar** (a UR bar of your recent releases on top of the colour). It's see-through, and clicks pass through it, unless you're playing a map with long notes.

### Score image and Discord
- **Copy score** puts a score image (and the message text) on the clipboard
- Discord webhook posting, by hand or automatically after finished plays, with your own message template, pings and the score image
- The song name links to the map's osu! page (which has the osu!direct button)

### Replay renderer
- Plays osu!mania `.osr` replays with your skin, laid out the way osu! does (hit position, column widths, upscroll, hold bodies, judgements)
- Combo numbers in your skin's combo font, and hitsounds (the map's, then your skin's, or "Skin only")
- Exports MP4 video in the background, much faster than real time, with a progress bar

### Other
- One-click updates from GitHub Releases; Settings says when a newer version is out
- Can open Hashi in the background (tray only) so it keeps sending your plays to Mania Tracker
- Light on CPU: the overlay only redraws what changed

## Download and updates

Get the Windows x64 ZIP from [GitHub Releases](https://github.com/kitsueee/kits-mania-tools/releases), unzip it anywhere you can write to (not Program Files), and run `Kits Mania Tools.exe`.

To update, use **Settings → Check for updates**. The app downloads the new version, swaps its files in place and restarts itself. Next to the version number Settings says "update available" or "up to date".

## Hotkeys

| Keys | What it does |
|---|---|
| Ctrl+Alt+O | Open Settings (also works when the overlay is click-through) |
| Ctrl+Alt+M | Switch between window and overlay mode |
| Ctrl+Alt+L | Overlay click-through on/off |
| Ctrl+Alt+C | Copy score |
| Ctrl+Alt+B | Move/resize the LN release window (double-click it to lock) |

## Setting things up

### tosu
Kits Mania Tools connects to tosu at `127.0.0.1:24050`. On Windows the first launch downloads tosu if it isn't set up yet. In **Settings → tosu** you can pick an existing tosu, download it, or start it yourself.

### Discord
1. In Discord: channel settings → Integrations → Webhooks → New Webhook → Copy Webhook URL.
2. Paste it into **Settings → Discord → Webhook link**. Treat it like a password: anyone with it can post to that channel. It stays on your computer.
3. Optional: turn on automatic posting, write your own message, choose people to ping (by user ID), and whether to attach the score image.

Message placeholders:

| Placeholder | What it becomes |
|---|---|
| `{artist}` `{title}` `{diff}` `{mapper}` `{keys}` | Map details (`{title}` links to the map's page when that's on) |
| `{url}` | Link to the map's osu! page |
| `{mods}` `{rate}` | Mods and rate |
| `{player}` | Player name |
| `{acc}` `{grade}` | Accuracy and grade |
| `{pp}` `{fc}` `{ss}` `{stars}` | pp, pp if FC, SS pp, stars |
| `{dan}` `{msd}` | Dan and MSD |
| `{judgements}` `{marv}` `{perf}` `{great}` `{good}` `{bad}` `{miss}` `{ratio}` | Judgement counts, MARV:PERF |
| `{left}` `{right}` | Each hand's accuracy |
| `{lns}` `{lnratio}` | Long note count and percentage |
| `{lnrelease}` `{lnleft}` `{lnright}` `{lnfingers}` | LN release timing (overall, per hand, per finger) |
| `{pauses}` | Pauses: count and time, or "none" |
| `{loved}` `{status}` | ♥ Loved on loved maps; the map's status |
| `{cleared}` | ✅ CLEARED on a dan clear |
| `{maprank}` | 🏆 #17 on the map, for a global top 50 score |
| `{multi}` | Your multiplayer place and the other players |
| `{ping}` | The people set to be pinged |
| `{datetime}` `{date}` `{time}` `{ago}` | When the score was set (shown in each reader's own time zone) |

Pauses, loved, cleared, map place and multiplayer are added to a message automatically when it doesn't have their placeholder.

### osu! API (global map place)
Without this, the map place only shows when you have the global leaderboard open in osu!. With it, the app asks osu! for the map's global top 50 on the results screen, one request per finished play.
1. On osu.ppy.sh: Settings → OAuth → **New OAuth Application** (any name; the callback URL can be `http://localhost`).
2. Paste its client ID and client secret into **Settings → osu! API**, then press **Check**. They stay on your computer.

### Hashi / Mania Tracker
Turn on **Open Hashi with Kits Mania Tools** and Hashi starts in its background mode (tray icon only) whenever Kits Mania Tools opens, so your plays still go to Mania Tracker. It uses your existing Hashi login. If Hashi isn't found, use **Choose Hashi.exe…**.

### LN release window
Turn on **Settings → LN release window**, choose a style, then press **Move / resize it** (or Ctrl+Alt+B): drag to move, drag the corner to resize, double-click to lock. It shows over borderless or windowed osu!, not exclusive fullscreen.

## Replay renderer

Open **Replay Renderer** from the toolbar or tray. Choose the folder osu! exports replays to (F2 on the results screen, or a score's replay menu) to browse saved `.osr` files, or press **Load latest**. The renderer finds the matching beatmap in the Songs folder next to it (or choose a `.osu` file or Songs folder yourself) and uses the skin osu! has open through tosu (or choose a skin folder). Set the scroll speed with osu!'s 1–40 values, pick the hitsound source and volumes, then play, seek, or export a video. Map background images aren't included in renders.

## Run from source

You need Node.js and npm:

```powershell
cd app
npm install
npm start
```

The dan/pp helper is built separately; see [BUILD.md](BUILD.md). Raising `version` in `app/package.json` on `main` makes GitHub Actions build the Windows ZIP and publish the release; notes for it go in `release-notes/v<version>.md`.

## Release notes

Each version's changes are on the [Releases page](https://github.com/kitsueee/kits-mania-tools/releases) and in [`release-notes/`](release-notes).

## Credits

Dan ratings use the dan calculator from [mania-hub](https://github.com/aleju03/mania-hub) (MIT), pp uses [rosu-pp](https://github.com/MaxOhn/rosu-pp), and live data comes from [tosu](https://github.com/tosuapp/tosu). See `app/THIRD_PARTY_NOTICES.txt`.
