# Kits Rhythm Game Tools

Kits Rhythm Game Tools is a desktop overlay, play analyser and toolkit for osu!mania and osu!standard (it was called Kits Mania Tools until 2.3). It reads your plays from [tosu](https://github.com/tosuapp/tosu) and shows per-finger and per-hand accuracy, judgements, timing, long-note release timing and map density. It keeps a history of your finished plays on your PC, so it can show personal bests, predict your accuracy on a map, break each play down in detail, chart your progress and track the dans you've cleared. It also has a small in-game overlay, map tools (rate copies, splitting, marathons, metadata), Discord posting, multiplayer standings, lazer accuracy and a replay renderer.

It runs on its own; it doesn't need Hashi. On Windows it downloads and starts tosu by itself the first time it runs (when **Start tosu with the app** is on, under Settings → Connections).

## What's new in 2.3

- **osu!standard support:** a standard overlay with accuracy, pp, combo, UR, a hit error bar and **per-key accuracy** (K1 / K2 / M1 / M2), live during the play and exact from the replay afterwards; the **click heatmap** (where on the circle you hit) on the results screen, the Discord image and the Analysis page; standard plays in Home, Progress and Overall skills; standard replays in the renderer with your skin
- **One mode switch** (osu!mania / osu!standard) for every hub page, following the mode you last played
- **Playstyles** for every map: Jumps, Streams, Bursts, Alt, Tech, Speed, Slider-heavy and more for standard; the skill for mania
- **Replay videos to Discord:** plays over an accuracy, pp or combo you set are rendered and posted, fitted to a file size you choose; **dan clears** can be saved as videos and watched in the hub's Videos page
- **Auto deafen** in Discord late in a map while you're on pace, like Mega Hack in Geometry Dash
- **SV rating** for mania maps, counted in the accuracy prediction
- **Import all your old plays**, mania and standard, from osu!'s local scores
- The app is now called **Kits Rhythm Game Tools** (it was Kits Mania Tools); your data stays where it was

The full lists are in the [release notes](release-notes/). For 2.0 see the [2.0.0 release notes](release-notes/v2.0.0.md).

## Screenshots

**The hub** (Ctrl+Alt+H, or click the tray icon): Home shows the map you're hovering in osu! (your PB, the predicted accuracy, MSD and its pattern mix), your last play (accuracy, against the prediction, how each part went and what cost you the most) and this session. Progress, Library, Music, Analysis, Map tools, the Replay renderer and Settings are pages in the same window.

![The hub](docs/screenshots/hub.png)

**Live overlay** (here on the results screen): per-finger and per-hand accuracy, judgements, early/late, LN release timing on your skin's long note, the predicted accuracy, your PB, accuracy per pattern, and the map's density along the bottom, coloured by how each part went with your weakest part marked.

![Live overlay](docs/screenshots/overlay.png)

**Library:** every mania map in your Songs folder with MSD, patterns, your PB and the predicted accuracy, with the practice planner on top.

![Library](docs/screenshots/library.png)

**Music:** your songs, at any speed, with or without the pitch change.

![Music](docs/screenshots/music.png)

**Score image:** what **Copy score** puts on the clipboard and what's posted to Discord.

![Score image](docs/screenshots/score-image.png)

**Progress:** your plays over time (accuracy, hands, patterns, fingers, LN release), maps with personal bests, and a dan tracker.

![Progress](docs/screenshots/progress.png)

![Dan tracker](docs/screenshots/dans.png)

**Play analysis** (Ctrl+Alt+A): one play in detail, with the accuracy curve, accuracy lost per pattern, judgements per key, key hold times and your history on the map.

![Play analysis](docs/screenshots/analysis.png)

**In-game overlay:** a small card over osu! that clicks go through, shown only while osu! is in front.

![In-game overlay](docs/screenshots/ingame.png)

**Map tools:** rate copies, splitting, marathons and batch metadata.

![Map tools](docs/screenshots/tools.png)

**Replay renderer:** plays an exported `.osr` with your skin, hitsounds and combo, and exports a video.

![Replay renderer](docs/screenshots/replay-renderer.png)

**Settings**, in sections: Counter, Look, Windows, Discord, Progress & tools, Connections and Updates

<img src="docs/screenshots/settings.png" alt="Settings" width="600">

## Features

### Live overlay
- Accuracy and judgement counts (MARV / PERF / GREAT / GOOD / BAD / MISS) for every finger and each hand, with osu!'s own overall accuracy
- Early/late counts for normal notes, per finger and per hand
- Long-note release timing per finger and hand, drawn on your skin's own long note with a line where you release on average
- Dan rating and MSD (from the same dan calculator Hashi uses), with dan badges
- pp now, if FC and SS, plus stars (rosu-pp)
- The map's density as a bar along the bottom (taller bars are denser parts). As you play, a line over it goes up and down with your accuracy in each part of the map (about 5 seconds): 100% at the top, 90% at the bottom (lower if several parts went worse). Or, in Settings → Counter → Shown as, each part's bars are coloured instead, from red (90% or less) through orange and yellow to green (99% and up). On the results screen the bar has a key, a marker on your weakest part with its time and accuracy, and in window mode you can hover a part for its time, accuracy and notes. The score image shows the same
- Accuracy per pattern in six families: streams, jumpstream, handstream, jacks, chordjacks and long notes, each shown once the map has at least 10 of them. Notes are sorted by row: a row that repeats a column from the row before or after it is a jack, or a chordjack when either row is a chord; other rows of 2 notes are jumpstream, of 3 or more handstream, and other single notes are streams
- **Accuracy prediction** for the selected map, with a likely range, learned from your own saved plays (see below)
- Your personal best on the map (at that rate) in song select and while playing, and **NEW PB +x%** on the results screen when you beat it. It counts your saved plays and your scores in osu!'s own local scores (`scores.db`), whatever leaderboard the song select shows, so maps you played before Kits Rhythm Game Tools have a PB too
- A session summary in the menus: plays, average, best, new PBs, dan clears and time since the app opened
- Mods next to the map name, ♥ Loved and a pink title on loved maps, and ✓ CLEARED on a dan clear (a dan course map finished with no pauses at 96% or more)
- Pause counter: how many times you paused and for how long
- **Multiplayer:** your place large ("3rd of 6") and the other players smaller, with their scores and accuracy, live and on the results screen
- **Lazer accuracy** option: judges the play the way osu!lazer does (each long note's start and release judged separately, MAX worth 305). On the results screen it's exact, worked out from the replay osu! saves.
- Window and overlay modes, upscroll/downscroll for the LN picture, gradients, labels and more in Settings → Counter and Look
- **Layout editor:** Settings → Look → Edit the layout (or "Edit the overlay layout" in the Ctrl+K palette). Drag any part of the overlay to move it (the hands, the middle column and each line in it, the fingers), make it bigger or smaller with − and +, or hide it. Save layouts by name and switch between them; Default is always there. It works in overlay mode too: the overlay takes clicks while you edit and goes back to click-through when you press Done or Esc. **Export** gives a short code (Copy code) or a .json file (Save as file…) to send a friend; **Import** takes a pasted code (Add) or a file (Open a file…) and adds it as a new layout, with " (2)" on the name if you already have one called that. Ctrl+Shift+L opens the editor.
- Fits any window size: everything scales down evenly when the window is smaller than the counter needs (the Scale setting still works on top)

### osu!standard
Pick osu!standard in osu! (or just select a standard map) and the overlay switches to the standard view:
- Accuracy, 300 / 100 / 50 / miss, combo, pp now and if FC, stars, CS / AR / OD / HP / BPM, the map's playstyle, UR, mean timing and a hit error bar over the 300 / 100 / 50 windows
- **Per-key accuracy:** K1 and K2 (and M1 / M2 when you use them) with their accuracy, presses and timing. During the play it's an estimate (each hit goes to the key just pressed); when the replay is read after the play the exact numbers replace it (marked ✓)
- **Click heatmap** on the results screen: every hit around the circle, coloured 300 / 100 / 50
- The **Full** or **Card** look, like mania (Settings → Look → Style)
- Replays: the app reads the replay osu! saves in `Data\r`. When osu! didn't keep one, it looks in the Replays folder, and then presses **F2** on the results screen (only while osu! is in front) so osu! saves it. Turn that off in Settings → Progress & tools → Save standard replays with F2. osu!lazer plays get the live numbers only.

The hub's pages follow the mode switch at the top of the sidebar: **Home**, **Progress**, **Analysis** (accuracy, judgements, UR, aim, per key, heatmap and hit errors) and **Overall skills** (aim, per key and accuracy over your standard plays) have standard versions.

**Playstyles:** each standard map is labelled by what it's made of: Jumps, Flow aim, Streams, Bursts, Spaced streams, Deathstreams, Alt, Tech, Speed, Slider-heavy, Low AR or Finger control, or two of them (like "Tech / Jumps"), or Mixed. Mania maps show their skill (Stream, Jumpstream, Chordjack, Tech, LN…). Shown on the overlay, the Discord image, Analysis and Progress.

### The hub
One window for everything that isn't the overlay. Open it with the **Hub** button on the overlay, **Ctrl+Alt+H**, by clicking the tray icon, or from Settings → Progress & tools; it opens first when the app starts, with the overlay behind it (turn that off in Settings → Look → Open the hub when the app starts). Closing the overlay doesn't close the hub: the overlay hides, and **Show overlay** on Home or in the tray brings it back.

The overlay's toolbar has the **Hub** button and **Copy score**.
- **Home:** the map you're hovering in osu! with your personal best, the predicted accuracy, MSD, stars and its pattern mix (on 4K maps also MinaCalc's eight skill ratings at your rate: overall, stream, jumpstream, handstream, stamina, jack speed, chordjack and technical, as small bars with the strongest one highlighted, and a strip of the map's parts, each as tall as it is hard and coloured by the skill it leans on); your last play with its accuracy, how it went against the prediction, the density bar coloured by part and the patterns that cost you the most; this session's plays, average, best, new PBs and dan clears; and buttons to show the overlay, copy the score or send it to Discord
- **Progress**, **Library**, **Music**, **Analysis**, **Map tools**, **Replay renderer** and **Settings**, each a page in the hub. The shortcuts and tray items for them open the hub at that page
- **Command palette:** press **Ctrl+K** anywhere in the hub and type to jump to a page, a settings section or a command (copy score, send to Discord, preview the hovered map, the practice planner…)
- **Themes:** pick the accent colour in Settings → Look → Theme (lavender, ocean, mint, rose, amber, crimson or mono). Settings → Look → Base theme picks the background for the hub, its pages and settings: **Dark**, **Midnight** (pitch black, with a soft glow in the accent colour round the cards) or **Light**. The overlay keeps its own look
- **Report a bug** (in the sidebar, the Ctrl+K palette or the tray): describe what went wrong and the app adds its version, Windows version, settings and recent errors, with your user folder and webhook left out. **Open as a GitHub issue** opens GitHub's new issue page with all of it filled in; **Copy the report** copies it to paste there yourself. The app never sends anything by itself.
- The sidebar shows whether tosu is running, Hashi, your Discord webhook, and when there's an update

### Progress and dans
Open it with **Ctrl+Alt+P**, the hub, or the tray.
- **Overview:** plays, average, best, new PBs, dan clears and time played, plus charts over time for accuracy (each play and the day's average), each hand, each pattern, each finger (per key mode) and LN release timing. Filter by key mode and by the last 7, 30 or 90 days or everything. Hover a chart for the details.
- **Maps and PBs:** every map you've finished with its best accuracy, when you set it, plays and when you last played it. Search and sort.
- **Dans:** each dan course you've played, whether you've cleared it and when you first did, your best and how many attempts.

Your plays are saved only on your PC, in `history.jsonl` in the app's data folder (`%APPDATA%\Kits Mania Tools`, the folder keeps the app's old name). Only finished plays of your own are saved, not fails or quits.

The rate shown for a play is the real one for rate copies too: the app compares the map with the 1.0x difficulty in the same song folder (same notes, the song's own audio), falls back to a rate in the difficulty name ("0.9x", "x1.3", or a name like "1.2"), then to its BPM against the 1.0x, and multiplies by DT/HT.

Progress also has a **Plays** tab with every saved play and its predicted accuracy; open one to analyse it (or click a dot on the accuracy chart). The **Rates** chart shows your average accuracy at each rate.

**Import all my old plays from osu!** (Progress → Plays, or Settings → Progress & tools) brings in your osu!stable local scores, osu!mania and osu!standard, (`scores.db` in the osu! folder) for maps still in your Songs folder, so the prediction and the charts don't start empty. Scores whose replay osu! still keeps (`Data\r`) are judged note by note against the map, which adds accuracy per pattern, finger and hand and a full play analysis; the others have their accuracy, MSD, dan and pp. Plays already saved are skipped, and **Remove imported plays** takes them all back out.

**Add lazer scores** does the same for osu!lazer. It reads the replays in lazer's file store (`%APPDATA%\osu\files`, or the folder set in lazer's storage.ini; **Choose lazer folder…** if it's somewhere else) and the maps there, without touching lazer's database. Lazer plays keep lazer's accuracy (MAX worth 305, long notes judged at both ends), their real rate (custom DT/HT speeds too) and their pauses, and get osu!stable's accuracy and the full breakdown from the replay. Stable plays lazer copied over are added as stable plays. The first time it looks at every file in lazer's store, which can take a minute or two; after that only new files.

### Map library
The hub's **Library** page lists every mania map in your Songs folder. It reads them in the background the first time (later only new or changed maps), with each map's MSD, dan, length and pattern mix. Big libraries are rated several maps at once (one calculator per spare CPU core, at low priority), and the scan waits while you're playing a map so osu! keeps the CPU.
- Search by title, artist, mapper, difficulty or tags, and filter by key count, MSD, star rating, the pattern it's mostly made of, length and whether you've played it. Sort by MSD, stars, title, length, PB, prediction, newest or any skill rating.
- **Click a map** (in the list or the practice planner's picks) to show it in osu!: the app switches to osu! and types the map into song select's search, which selects it. Be in song select first. Rate copies are hidden unless you want them.
- 4K maps also have MinaCalc's eight skill ratings (at 1x): the strongest one is shown under the MSD, hover the MSD for all eight, and you can sort by any of them (Sort, "Skill rating (4K)").
- Each map shows your PB and its predicted accuracy, with buttons to **Preview** it (a perfect play with your skin and its audio, in a panel right there in the library), **Rate to…** an MSD you type (the app finds the rate that gets there and makes the copy; it says so if no rate between 0.5x and 2x reaches it) or add it to a **Pack**
- **Practice planner:** works out your level (the MSD where you'd get about 96%), which pattern family you're weakest at for that level, and picks maps around your level that are mostly that pattern. One button puts them in a practice pack.
- **Good to push:** the planner also lists up to 8 maps you'd get about 91–94% on (from your predicted accuracy): hard enough to learn from, close enough to beat. The **Maps to push: predicted 91–94%** button shows all of them for your key count, easiest first.
- **Export as a spreadsheet (.csv):** saves every map the filters show (title, artist, mapper, difficulty, keys, MSD, stars, dan, length, main pattern, LN %, the eight skill ratings, PB, plays, predicted accuracy and the file) in a file Excel and Google Sheets open as is.
- **Star rating:** Settings → Counter → Star rating picks osu!stable's or lazer's star numbers for the library.

### Music player
The hub's **Music** page plays the songs in your Songs folder, one entry per song, with the map's background as cover art. Search, previous/next, shuffle, volume, and a speed from 0.25x to 3x with or without changing the pitch, so you can hear what a rate sounds like. **Play the hovered map** plays the song you're on in osu!.

### Play analysis
Open it with **Ctrl+Alt+A** (your last play), the hub's Analysis page, or Progress → Plays. It shows:
- Accuracy, the predicted accuracy before the play and how you did against it, judgements, MSD, pp, pauses and LN release
- **Difficulty through the map** (4K): MinaCalc's rating of each 6 seconds of the map as a line, with a coloured band for the skill each part leans on (stream, jumpstream, handstream, jack speed or chordjack), on the same time axis as the accuracy chart. Hover a part for its skills and your accuracy there
- **Accuracy through the map:** the running total, and each part of the map on its own
- **Accuracy lost per pattern:** how much of the 100% each pattern family cost you, and your accuracy on each
- **Judgements per key**
- **Key hold times:** how long you hold taps on each key, as a histogram with the median, from the replay osu! saves (long notes left out)
- **Your plays on this map** at that rate
- **Compare with** another play of the same map and rate: accuracy, each pattern and misses side by side with the change, and its running accuracy on the same chart
- **Save image** (PNG of the whole page) and **Save JSON** (the play and every note's judgement)
- **Watch replay:** opens the play's replay from the replay vault in the Replay renderer

**Replay vault:** after each play, the app keeps a copy of the replay osu! saves in `Data\r` (which osu! can clear), as `Replay vault\<year-month>\<Artist - Title [Version]>\<date time> <acc>%.osr` in the app's data folder. Change the folder, open it or turn it off in **Settings → Progress & tools**.

The detail for each play is saved in `plays\` in the app's data folder, from 2.0 on. Plays from before only have their summary.

### Overall skills
The hub's **Overall skills** page (also the Analysis page's Overall skills button, or "Overall skills" in Ctrl+K) looks at every saved play of a key mode together, for the last 30 or 90 days or all of them, and lists **what costs you the most**, biggest first: your weakest pattern at your level, fading towards the end of long maps, a finger or hand behind the others, LN releases that are off (and whether early or late), and the pattern you miss most on, each with the numbers and where to practise it. Below are your accuracy and misses per pattern, your accuracy through each tenth of long maps, your fingers, each pattern at your level, and what's got better in the last 30 days. Patterns, misses and stamina use the plays with note-by-note detail (since 2.0, or imported with their replay); fingers, hands and LN releases use every play.

### Accuracy prediction
Once you've finished 6 plays of a key count with the dan calculator on, the main screen shows a prediction for the selected map under the overall accuracy (and until then, how many plays it still needs), like "predicted 97.40% 96.5–98.3%". For each pattern family it fits your accuracy on that pattern against the map's MSD, with newer plays counting more (a month-old play counts half), then weights the families by how many notes of each the map has. It only trusts itself near the MSDs you've played: further out it says "harder or easier than you usually play" and widens the range. Plays with pauses are left out. While you play it shows how you're doing against it, and on the results screen how you did against the prediction made before the play.

The prediction also gives the MAX:300 ratio and the misses you'd likely get (fitted from your plays' judgements against MSD the same way) and the map's **hardest parts**: the 10-second parts where your predicted accuracy is lowest, from their pattern mix and how dense they are. Home's hover card shows all of it; the main screen adds only the expected misses before a play.

**Verdict:** each play gets a band on Home's last play card and in its analysis: **Comfortable** (97% or more, or 1.5% or more above the prediction), **Push** (about 93–97% and near the prediction: good maps to train on) or **Too hard** (under 93%, 2.5% or more below the prediction, or more than 2 misses per 100 notes). Hover it for the rules and your level (the MSD where you'd get 96%). The analysis also shows the predicted hardest parts and what you got there.

### In-game overlay
A small card over osu! with your accuracy, pp, combo, unstable rate, judgements, and optionally each hand, your PB, the prediction and the dan. Clicks go through it, and it only shows while osu! is the window in front and you're playing (or also in song select, if you turn that on). It follows the osu! window when you move it. Turn it on in **Settings → Windows → In-game overlay**, pick what it shows, and place it with **Ctrl+Alt+I** (drag it, resize from the corner, double-click to lock), or pin it to a corner of osu! or beside the osu! window with **Where** and a gap. It can also show the map's name, MSD, BPM and a small density bar with where the song is. Works over borderless or windowed osu!, not exclusive fullscreen.

### Map tools
Open it in the hub (Map tools). It works on the map you're hovering in osu!'s song select (through tosu), and follows it as you move. For osu!stable's Songs folder.
- **Rate copies:** one or many rates, up to 128 at once: pick **Type the rates** (a list like 1.1, 1.2) or **A range** (from, to and every; either way round, every 0.05 if left empty), keeping the pitch or changing it, for this difficulty, every difficulty in the song, or every difficulty in a folder you choose. Each becomes a new difficulty "[Version] 1.1x" in the same song folder with its own audio. Every time in the map is scaled, including timing, breaks and the preview point. **Presets** save the rates you typed (a list or a range) under a name to pick again later; a few come built in (slower 0.8–0.95, faster 1.05–1.3, big steps 1.1–1.5). The **difficulty name** is a template, "{version} {rate}x" by default, with {version}, {rate}, {bpm} (the new BPM) and {msd} (the MSD at that rate); characters Windows doesn't allow in file names are refused. **OD and HP** can be kept or set to a number for every copy.
- **Split:** at the map's breaks and at long gaps with no notes, either as one difficulty per part in the same song, or as separate songs with the audio cut.
- **Practice pack:** copies the hovered difficulty (with its audio and background) into one song folder, "KMT Practice - name", so your practice maps sit together. Each difficulty can get its main pattern added to its name, like "[Hard] (Chordjack 62%)". Queue up several maps and copy them all at once, and export a pack or any song folder as an .osz file to share.
- **LN and backgrounds:** make a Full LN copy (every note becomes a long note that ends a set gap, 1/4 beat by default, before the next note in its lane) or a No LN copy (long notes become normal notes) of the hovered map or every map in a folder; the copies use the same audio file. Change a song's background to a plain colour, a blurred or darker version of the current one, or a picture you choose, either as a new picture every difficulty points at or by replacing the picture file. Changed files are backed up and you can restore them.
- **Marathon:** maps of the same key count one after another, with a gap you choose (seconds of silence, or beats of the next song's BPM), in a new song folder "KMT Marathon - title". Each song can have its own rate (with or without the pitch) and use only part of the song (from and to as minutes:seconds). **Fill from a pack or folder** lists a folder's maps ordered by difficulty (MSD from your library, else star rating, else notes per second), length or at random, with options for only the hardest difficulty of each song and leaving out rate copies. Each song keeps its own timing and scroll speed (green lines are scaled for osu!mania's BPM-based scroll).
- **Convert:** turns Quaver (`.qua`) and StepMania (`.sm`, `.ssc`) charts into osu!mania maps, with their audio, background, timing, BPM changes, stops, scroll speed changes and long notes, at the OD you pick. Each song goes into its own folder "KMT Converted - artist - title".
- **Metadata:** change title, artist, creator, difficulty name, source, tags, OD or HP on many maps at once, with `{v}` standing for the old value (like `{v} practice`). Every file is backed up first and you can restore any change. This edits the .osu files themselves, so osu! sees them as edited maps.

Originals are never changed except by the metadata editor and the background changer (both back up first). New maps go into osu! by themselves: the app switches to osu! and presses F5 in song select to refresh the song list (only in song select; turn it off in Settings → Progress & tools). FFmpeg comes with the app for the audio work, nothing to install.

### LN release window
A small window that floats over osu! and shows how you're releasing long notes: **gold** on time, fading to fully **blue** when you release early and fully **red** when late. Pick **Colour** (just the colour) or **Bar** (a UR bar of your recent releases on top of the colour). It's see-through, and clicks pass through it, unless you're playing a map with long notes.

### Score image and Discord
- **Copy score** puts a score image (and the message text) on the clipboard
- Discord webhook posting, by hand or automatically after finished plays, with your own message template, pings and the score image
- The score image shows NEW PB, accuracy per pattern, and the density bar coloured by section
- Optional session summary posted when you close the app
- The song name links to the map's osu! page (which has the osu!direct button)

- **Replay videos:** Settings → Videos → Replay videos renders the replay of a play over the accuracy, pp or combo you set and posts the video to the webhook. They use your skin in osu! and its scroll speed (or the renderer's skin). Set the **largest file** Discord takes (10 MB normally; 50 MB or 100 MB on boosted servers): the video's quality, size and frame rate are picked to fit, and a play too long to fit gets a text line instead. Videos are made in the background while you're in the menus
- **Dan clear videos:** Settings → Videos → Dan clear videos saves a video of every dan you clear (no pauses, 96% or more) in a Videos folder, at 720p, 1080p or 1440p; **Keep every video** saves the Discord ones there too. With **Pause while I'm playing** (on by default) a video being made stops while you play a song and carries on after. Watch them in the hub's **Videos** page, newest first. While a video is made or sent, the overlay's corner, the hub's sidebar and the tray tooltip show its progress
- **Auto deafen:** presses Discord's Toggle Deafen keybind late in a map while you're on pace for a full combo or an accuracy you pick, and again when the map ends or you fail, quit or restart (Settings → Discord). Optionally only on maps longer than a few seconds or at a star rating or higher. Set the same keybind in Discord → Settings → Keybinds

### Replay renderer
- **Skins:** a list of every skin in osu!'s Skins folder; the one you pick is used every time after that (or osu!'s current skin, or any other folder)
- Plays osu!mania `.osr` replays with your skin, laid out the way osu! does (hit position, column widths, upscroll, hold bodies, judgements)
- Combo numbers in your skin's combo font, and hitsounds (the map's, then your skin's, or "Skin only")
- **Key overlay:** each key lights up while held, with its press count, and keys per second
- **Preview the hovered map:** plays the map you're on in osu! as a perfect play with your skin and its audio
- **osu!standard replays** with your skin: hit circles, sliders (your skin's colours, slider ball, follow circle, reverse arrows, ticks), spinners, approach circles, your hit300 / 100 / 50 / miss images, the cursor, the **click heatmap** live in a corner, per-key accuracy, and a **miss indicator** (a red ✕ where your cursor was on a missed circle). Hitsounds for circles, slider heads, repeats, ends and ticks
- **Results at the end:** a score panel after the last note (accuracy, grade, judgements, combo, UR, pp, mods, date), in videos too
- Exports MP4 video in the background, much faster than real time, with a progress bar, wide (720p to 1440p) or tall for phones (720×1280, 1080×1920: a bigger stage, the score above it and the keys below)

### Other
- One-click updates from GitHub Releases; Settings says when a newer version is out
- Can open Hashi in the background (tray only) so it keeps sending your plays to Mania Tracker
- Light on CPU: the overlay only redraws what changed

## Download and updates

Get the Windows x64 ZIP from [GitHub Releases](https://github.com/kitsueee/kits-rhythm-game-tools/releases), unzip it anywhere you can write to (not Program Files), and run `Kits Rhythm Game Tools.exe`.

To update, use **Settings → Check for updates**. The app downloads the new version, swaps its files in place and restarts itself. Next to the version number Settings says "update available" or "up to date".

**Update channel:** Settings → Updates → **Stable** or **Beta**. Beta gets new features first, as pre-releases built from the [`beta` branch](https://github.com/kitsueee/kits-rhythm-game-tools/tree/beta), and may have bugs. On Beta you also get stable releases that are newer than your beta. Switching back to Stable keeps the beta you have until a newer stable release is out. To try betas, switch the channel to Beta and press Check for updates.

## Hotkeys

| Keys | What it does |
|---|---|
| Ctrl+Alt+H | Open the hub |
| Ctrl+Alt+O | Open Settings (also works when the overlay is click-through) |
| Ctrl+Alt+M | Switch between window and overlay mode |
| Ctrl+Alt+L | Overlay click-through on/off |
| Ctrl+Alt+C | Copy score |
| Ctrl+Alt+B | Move/resize the LN release window (double-click it to lock) |
| Ctrl+Alt+P | Open Progress and dans |
| Ctrl+Alt+A | Analyse your last play |
| Ctrl+E | Analyse your last play (only while osu! or one of this app's windows is in front) |
| Ctrl+Shift+L | Edit the overlay layout (while osu! or the app is in front) |
| Ctrl+Alt+I | Move/resize the in-game overlay (double-click it to lock) |
| Ctrl+K | Command palette (in the hub) |

## Setting things up

### tosu
Kits Rhythm Game Tools connects to tosu at `127.0.0.1:24050`. On Windows the first launch downloads tosu if it isn't set up yet. In **Settings → Connections → tosu** you can pick an existing tosu, download it, or start it yourself.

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
| `{patterns}` | Accuracy per pattern (streams, jumpstream, handstream, jacks, chordjacks, LN) |
| `{pb}` | 🏆 New PB (+x%) when you beat your best on the map |
| `{loved}` `{status}` | ♥ Loved on loved maps; the map's status |
| `{cleared}` | ✅ CLEARED on a dan clear |
| `{multi}` | Your multiplayer place and the other players |
| `{style}` | The map's playstyle (Jumps, Streams, Tech…; the skill on mania maps) |
| `{ping}` | The people set to be pinged |
| `{datetime}` `{date}` `{time}` `{ago}` | When the score was set (shown in each reader's own time zone) |

Pauses, loved, cleared, new PB and multiplayer are added to a message automatically when it doesn't have their placeholder.

Turn on **Settings → Discord → Session summary** to post your session (plays, average, best, new PBs, dans cleared) when you quit.

### Hashi / Mania Tracker
Turn on **Settings → Connections → Open Hashi with the app** and Hashi starts in its background mode (tray icon only) whenever Kits Rhythm Game Tools opens, so your plays still go to Mania Tracker. It uses your existing Hashi login. If Hashi isn't found, use **Choose Hashi.exe…**.

### LN release window
Turn it on in **Settings → Windows → LN release window**, choose a style, then press **Move / resize** (or Ctrl+Alt+B): drag to move, drag the corner to resize, double-click to lock. It shows over borderless or windowed osu!, not exclusive fullscreen.

## Replay renderer

Open **Replay renderer** in the hub. Choose the folder osu! exports replays to (F2 on the results screen, or a score's replay menu) to browse saved `.osr` files, or press **Load latest**. The renderer finds the matching beatmap in the Songs folder next to it (or choose a `.osu` file or Songs folder yourself) and uses the skin osu! has open through tosu (or choose a skin folder). The scroll speed and direction start at osu!'s own (from tosu); change the speed with osu!'s 1–40 values, pick the hitsound source and volumes, then play, seek, or export a video. Map background images aren't included in renders.

## Run from source

You need Node.js and npm:

```powershell
cd app
npm install
npm start
```

The dan/pp helper is built separately; see [BUILD.md](BUILD.md). The map tools use `ffmpeg` from your PATH when running from source (the release build includes it). Raising `version` in `app/package.json` on `main` makes GitHub Actions build the Windows ZIP and publish the release; on the `beta` branch a pre-release version (like `2.1.0-beta.1`) is published as a pre-release. Notes for it go in `release-notes/v<version>.md`.

## Release notes

Each version's changes are on the [Releases page](https://github.com/kitsueee/kits-rhythm-game-tools/releases) and in [`release-notes/`](release-notes).

## Credits

Dan ratings use the dan calculator from [mania-hub](https://github.com/aleju03/mania-hub) (MIT), pp uses [rosu-pp](https://github.com/MaxOhn/rosu-pp), and live data comes from [tosu](https://github.com/tosuapp/tosu). The map tools use [FFmpeg](https://ffmpeg.org) (a build from [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds), included with the app). See `app/THIRD_PARTY_NOTICES.txt`.


## Donate
Consider buying me a coffee
https://ko-fi.com/kitsue
