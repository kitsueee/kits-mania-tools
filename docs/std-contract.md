# osu!standard support: the shared pieces

Everything the standard (std) work shares. Each part builds against this; nobody changes it
without updating this file.

## 1. `app/renderer/js/stdcore.js` (UMD: `window.StdCore` in pages, `module.exports` in node)

Pure functions, no DOM, no Electron.

### `StdCore.parse(osuText, opts?) → map | null`
`opts = { hr, ez, rate }` (mods that change the map). Returns null for maps whose `Mode:` isn't 0.

```js
{
  title, artist, version, creator, md5: null, // md5 is filled by callers that have the bytes
  cs, ar, od, hp,            // after HR/EZ (HR: cs*1.3 capped 10, ar/od/hp *1.4 capped 10; EZ: *0.5)
  radius,                    // 54.4 - 4.48 * cs (osu!pixels)
  preempt, fadeIn,           // ms of map time, from AR (AR5 = 1200, +-150 per AR below/above 5, AR>5: 1200-750*(ar-5)/5)
  windows: { 300, 100, 50 }, // ms: 80-6*od, 140-8*od, 200-10*od (map time; rate doesn't change them)
  sliderMultiplier, tickRate,
  objects: [{
    i,                       // index in the map
    kind: "circle" | "slider" | "spinner",
    t, end,                  // ms, map time (end = t for circles)
    x, y,                    // after stacking, and after HR (HR: y = 384 - y)
    combo, comboColour,      // number shown on it (1..), and colour index
    newCombo,
    // sliders only:
    path: [[x, y], ...],     // the slider's path sampled every ~5 osu!px, stacked and flipped like x,y
    slides, length, duration, // repeats+1, pixel length, ms per slide
    ticks: [{ t, x, y }], repeats: [{ t, x, y }], tail: { t, x, y }, // slider end judged 36 ms early (legacy "slider end" leniency)
  }],
  stackLeniency, breaks: [{ from, to }], length: lastEnd - firstT,
}
```
Slider curves: linear (L), perfect circle (P, fallback to bezier when collinear), bezier (B, red
anchors = repeated points split segments), catmull (C). Stacking: the stable algorithm
(`ApplyStacking` for version >= 6, and the old one for < 6), stack offset = stackHeight * radius / 10
toward the top-left.

### `StdCore.judge(map, frames, opts?) → result`
`frames`: replay frames `[{ t, x, y, keys }]` (t absolute ms, keys bitmask M1=1 M2=2 K1=4 K2=8,
stable sets M1|K1 for K1 and M2|K2 for K2). `opts = { rate }` (rate only for the key-press time
conversion already baked into frames: frames are map time).

Rules (osu!stable): a press is a key going down (K1/K2/M1/M2; K1 press also shows M1 — count it
once as K1). A press hits the earliest not-yet-judged object whose window is open, if the cursor is
inside its circle (distance <= radius). Notelock: a press on a later object while an earlier one is
still hittable does nothing (stable "shake"). Outside the 50 window early: nothing. An object not hit
by t + windows[50] is a miss. Sliders: head judged like a circle (head hit or miss); then ticks,
repeats and tail count as held if a key is down and the cursor is within 2.4 * radius of the ball at
that time; slider judgement from the fraction of head+ticks+repeats+tail hit (all = 300,
>= half = 100, > 0 = 50, 0 = miss), as stable does. Spinners: count as 300 if spun enough (needed
rotations from OD) else 100/50/miss; just report them, they don't go into the heatmap or key stats.

```js
{
  objects: [{ i, j: 0 | 1 | 2 | 3, hit: hitIndex | null }], // j: 0=300 1=100 2=50 3=miss, one per map object
  hits: [{                 // one per circle / slider head that a press hit
    i,                     // object index
    t,                     // press time (map ms)
    err,                   // t - object.t (ms, negative = early)
    x, y,                  // cursor at the press (osu!px)
    dx, dy,                // cursor - object centre, turned so +dx points along the way the cursor
                           // came from the previous object toward this one (lazer's heatmap);
                           // first object of the map: not turned
    key: "K1" | "K2" | "M1" | "M2",
    j,                     // this press's own timing judgement 0/1/2 (head only)
  }],
  counts: [n300, n100, n50, nMiss],     // all objects
  acc,                                   // (300*n300+100*n100+50*n50)/(300*total)*100
  maxCombo,
  ur,                                    // unstable rate: 10 * stdev(err of hits)
  mean,                                  // mean err
  keys: [{ key: "K1"|"K2"|"M1"|"M2", n, n300, n100, n50, acc, mean, ur }], // per key, over its hits;
                                          // misses can't be given a key, so they're counted separately
  misses: n,                             // circle/slider-head misses (no key)
  aim: { dist, along, across, spread },  // mean |(dx,dy)|, mean dx (+ = overshoot), mean |dy|, stdev of
                                          // distance; all in osu!px and also as a share of the radius
                                          // (aim.r = { dist, along, across, spread })
}
```

### `StdCore.heat(hits, radius) → [{ x, y }]`
Points for the heatmap, each (dx, dy) divided by radius (so the circle is -1..1).

### Additions (std-core branch; nothing above changed)
- `judge(map, frames, { rate, mods })`: `mods` is the replay's mod bitmask. Relax (128) and
  Autopilot (8192) change how presses work (Relax: osu! clicks when the cursor is over the next
  circle inside its 300 window; Autopilot: a press inside the 50 window counts wherever the
  recorded cursor is). `opts.relax` / `opts.autopilot` override the bits. HR/EZ are handled by
  `parse` (the replay cursor is already in the flipped space under HR: don't flip frames).
- Spinner entries in `result.objects` also carry `spins` (rotations counted).
- Extra map fields: `formatVersion`, `colours` ([[r,g,b]] from [Colours]), `hr`; sliders also have
  `endXY` (where the ball finishes). Under HR, stacks go up-left on screen like without HR.
- `StdCore.readOsr(arrayBuffer, lzma?)` → `{ mode, beatmapHash, player, counts: [n300,n100,n50,nMiss],
  maxCombo, mods, rate, hr, ez, frames: [{t,x,y,keys}], ... }` for osu!standard replays (replay-core's
  `parseOsr` only accepts mania). `lzma` defaults to `window.MFReplayCore.lzmaDecompress`.
- `StdCore.framesFromText(text)`: the decoded `w|x|y|z` text → absolute-time frames.
- `StdCore.ballAt(sliderObject, t)` → [x, y] of the slider ball; `StdCore.summary(result)` → one line.

## 2. History record for a std play (history.jsonl)

Same as mania records, plus `mode: "osu"`. No `keys` field (so every mania view, which filters on
`p.keys === K`, leaves std plays out). Fields: `at, mode:"osu", checksum, title, artist, version,
creator, mods, rate, acc, counts:[n300,n100,n50,nMiss], maxCombo, pp, stars, ur, grade, failed,
pauses`; after the replay: `stdKeys` (as `keys` above), `aim`, `exact: true`.

## 3. Play file for a std play (`plays/<at>.json`)

```js
{ v: 1, mode: "osu", rate, mods, cs, ar, od,
  hitErrors: [..],            // live, from tosu (ms)
  // after the replay (main.js, from StdCore.judge):
  std: { hits, counts, acc, ur, mean, keys, misses, aim, objects }, replay: true, exact: true }
```

## 4. Renderer: `replay.html` in std mode

When the replay's mode byte is 0, the renderer switches to std drawing (playfield 512x384 scaled,
circles, sliders, spinners, approach circles, combo numbers, cursor with trail, K1 K2 M1 M2 key
counter, judgements) using StdCore.parse/judge. A toggle adds the click heatmap panel, which fills in
live as the replay plays (only hits up to the current time). It exports video the same way mania does.

## 5. The hub's mode switch (mania / standard)

One switch in the hub's sidebar picks the mode every page shows: `settings.hubMode` = `"mania"` (default)
or `"osu"`. With `settings.hubModeFollow` (default true) the hub switches by itself to the mode of the
play you just finished (a `historyChanged` after a play of the other mode).

- The hub (`hub.js`) owns it: it saves the setting and tells every page frame with
  `frame.contentWindow.postMessage({ kmt: "mode", mode }, "*")`. Pages read the starting mode from
  `desk.getSettings()` (`hubMode`, default "mania") and listen for that message to switch without reloading.
- A page that has nothing for a mode says so in one line instead of showing the wrong mode's data
  (Library, Practice planner and Map tools are mania-only).
- Records: std plays have `mode: "osu"`; mania plays have no `mode` (treat missing as mania).
