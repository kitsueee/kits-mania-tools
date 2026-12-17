# Mania Fingers

Mania Fingers is a desktop overlay for osu!mania. It reads live play data from tosu and shows per-finger and per-hand judgements, accuracy, timing, long-note release timing, and map density.

It runs independently; it does not require Hashi. On Windows, it can download and start tosu automatically the first time it runs when **Start tosu when Mania Fingers opens** is enabled.

## Features

- Per-finger and per-hand accuracy and judgement counts
- Early and late counts for normal notes
- osu!'s overall accuracy and result judgements
- Long-note release timing and skin artwork
- A map density playbar
- Score banners and Discord webhook posting, including optional automatic posting
- Overlay and regular window modes

## Download

See [GitHub Releases](https://github.com/kitsueee/Mania-Fingers/releases) for versioned downloads. The current release includes the source archive. It does not include a prebuilt Windows executable; build the app from source using the instructions below.

## Run from source

You need Node.js and npm. From the repository folder, run:

```powershell
cd app
npm install
npm start
```

The dan calculator is built separately. See [BUILD.md](BUILD.md) for the Rust/C++ build steps and Windows packaging command.

## tosu setup

Mania Fingers connects to tosu at `127.0.0.1:24050` by default. On Windows, first launch downloads tosu if it is not already configured and auto-start is enabled. You can also use the tosu controls in Settings to select an existing installation, download it, or start it manually.

## Discord

Create a Discord webhook for the channel where you want scores posted, then add its URL in **Settings → Discord**. You can set a message template, choose whether to attach the score banner, and enable automatic posting after completed plays. Treat the webhook URL like a password: anyone who has it can post to that channel.

## Releases

### 1.5.3

- Refresh the displayed overall accuracy when changing songs.
- Make **Copy Score** use the configured Discord message and the same score banner. It follows the Discord image setting.
- On Windows, download and start tosu automatically on first launch when it is missing and auto-start is enabled.

