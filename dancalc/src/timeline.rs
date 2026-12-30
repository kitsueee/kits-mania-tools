// The skill timeline: MinaCalc's skillsets for each part of a 4K map, from overlapping windows.
//
// Each window is a slice of the map's rows run through MinaCalc on its own (the same 0.72.3 build
// dan-calc rates 4K with). MinaCalc scales a whole file down when it is short (its "grindscaler":
// under ~70 s of playing a file loses up to 90%; 8 s loses about a third), which would make every
// window look far easier than the map. That scale depends only on how many half-second intervals
// of a slice have notes, so it is worked out here the same way and taken back off, which puts the
// windows on the same scale as the map's own MSD (checked against MinaCalc's all-rates call, which
// runs without it: see `check`).
use leoblack_ett::native;
use leoblack_ett::EttVersion;
use serde_json::{json, Value};

const VERSION: EttVersion = EttVersion::V0723;
const GOAL: f64 = 0.93;
// MinaCalc's own: half-second intervals, intervals under 65% of the average note count don't count
const INTERVAL: f64 = 0.5;
const MIN_THRESHOLD: f64 = 0.65;
// 6 s windows every 2 s: MinaCalc's numbers on a slice settle at about a dozen half-second intervals.
// On the test maps 6 s parts move about as little from one to the next as 8 s ones (1.2 to 1.8 MSD
// on maps that don't change), 4 s ones twice as much, and 6 s still follows a map whose patterns
// change every few seconds. Played time, so a rate doesn't change how much each part covers.
const WINDOW: f64 = 6000.0;
// a window needs this many rows to say anything
const MIN_ROWS: usize = 12;

pub const NAMES: [&str; 8] = ["overall", "stream", "jumpstream", "handstream", "stamina", "jackspeed", "chordjack", "technical"];

/// Rows (column bitmask, time in ms) from a list of notes [time ms, column, ...].
pub fn rows_from_notes(notes: &[Value]) -> (Vec<u32>, Vec<f64>) {
    let mut ev: Vec<(f64, u32)> = notes
        .iter()
        .filter_map(|n| {
            let t = n.get(0)?.as_f64()?.trunc();
            let c = n.get(1)?.as_f64()?;
            (t.is_finite() && (0.0..32.0).contains(&c)).then(|| (t, 1u32 << (c as u32)))
        })
        .collect();
    ev.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
    merge(ev)
}

/// Rows from .osu text, as dan-calc builds them (LN tails left out, as for 4K).
pub fn rows_from_text(text: &str) -> Result<(u32, Vec<u32>, Vec<f64>, f64), String> {
    let p = leoblack_parser::OsuFileParser::parse(text);
    if p.status != leoblack_parser::ParseStatus::Ok {
        return Err("Couldn't read the map.".into());
    }
    let (masks, secs) = leoblack_ett::build_rows(&p, false);
    // build_rows moves the first note to 0 when it is before 0; times are only used relative here
    let ms = secs.iter().map(|&s| s as f64 * 1000.0).collect();
    Ok((p.column_count as u32, masks, ms, p.ln_ratio))
}

fn merge(ev: Vec<(f64, u32)>) -> (Vec<u32>, Vec<f64>) {
    let (mut masks, mut times) = (Vec::new(), Vec::<f64>::new());
    for (t, bit) in ev {
        if times.last() == Some(&t) {
            *masks.last_mut().unwrap() |= bit;
        } else {
            times.push(t);
            masks.push(bit);
        }
    }
    (masks, times)
}

/// MinaCalc's grindscaler for these rows (played seconds from 0), from note counts per interval.
fn grindscaler_played(masks: &[u32], secs: &[f32]) -> f64 {
    let Some(&last) = secs.last() else { return 0.1 };
    let n = ((last as f64 + 0.0005) / INTERVAL) as usize + 1;
    let mut itv = vec![0u32; n];
    for (m, &s) in masks.iter().zip(secs) {
        itv[(((s as f64) + 0.0005) / INTERVAL) as usize] += m.count_ones();
    }
    let filled: Vec<f64> = itv.iter().filter(|&&c| c > 0).map(|&c| c as f64).collect();
    if filled.is_empty() {
        return 0.1;
    }
    let avg = filled.iter().sum::<f64>() / filled.len() as f64;
    let failed = filled.iter().filter(|&&c| c < avg * MIN_THRESHOLD).count();
    // one interval less than counted here matches MinaCalc's own result (its counts are smoothed,
    // which thins the slice's last interval below the threshold)
    let len = (filled.len() - failed).saturating_sub(1) as f64 * INTERVAL;
    (0.3 * ((len + 1.0).ln() / 6.2f64.ln()) + 0.3).clamp(0.1, 1.0)
}

/// MinaCalc on one slice: the 8 skillsets in MinaCalc's order (Overall first), without the grindscaler.
/// MinaCalc's all-rates call (0.7x to 2.0x in 0.1 steps) runs without it, so a rate on that grid is
/// read from it as it is; any other rate is run as usual and the scale taken off is the one the
/// nearest grid rate shows (the scale hardly moves between neighbouring rates).
fn rate_slice(keys: u32, rate: f64, masks: &[u32], ms: &[f64]) -> Option<[f64; 8]> {
    let t0 = ms[0];
    let secs: Vec<f32> = ms.iter().map(|&t| ((t - t0) / 1000.0) as f32).collect();
    let clean = |raw: [f32; 8]| raw.map(|x| if x.is_finite() && x > 0.0 { x as f64 } else { 0.0 });
    let all = native::run_all_rates(VERSION, keys as i32, masks, &secs).ok()?;
    let gi = (((rate.clamp(0.7, 2.0) - 0.7) * 10.0).round() as usize).min(13);
    let grid = clean(all[gi]);
    let grid_rate = native::ALL_RATES[gi] as f64;
    let v = if (grid_rate - rate).abs() < 0.001 {
        grid
    } else {
        let at_rate = clean(native::run(VERSION, keys as i32, rate, GOAL, masks, &secs).ok()?);
        let at_grid = clean(native::run(VERSION, keys as i32, grid_rate, GOAL, masks, &secs).ok()?);
        // the scale is its square root when jacks lead, which can differ between the two rates
        let jacks = |v: &[f64; 8]| matches!((1..8).max_by(|&a, &b| v[a].partial_cmp(&v[b]).unwrap()), Some(5 | 6));
        let mut gs = if grid[0] > 0.0 && at_grid[0] > 0.0 { (at_grid[0] / grid[0]).clamp(0.01, 1.0) } else { grindscaler(masks, &secs, rate) };
        if grid[0] > 0.0 && at_grid[0] > 0.0 && jacks(&at_grid) {
            gs *= gs;
        }
        if jacks(&at_rate) {
            gs = gs.sqrt();
        }
        at_rate.map(|x| x / gs.max(0.1))
    };
    if v[0] <= 0.0 {
        return None;
    }
    Some(v.map(|x| x.min(100.0)))
}

/// MinaCalc's grindscaler worked out from note counts per interval: only a fallback (and a check).
fn grindscaler(masks: &[u32], secs: &[f32], rate: f64) -> f64 {
    let played: Vec<f32> = secs.iter().map(|&s| s / rate as f32).collect();
    grindscaler_played(masks, &played)
}

/// { cmd:"timeline", text | notes+keys, rate, window_ms, step_ms } -> { keys, rate, window, step, parts:[{t, from, to, notes, overall, ...}] }
/// `t`, `from` and `to` are map times in ms (not divided by the rate); window and step are played time.
pub fn timeline(req: &Value) -> Value {
    let rate = req.get("rate").and_then(Value::as_f64).filter(|r| r.is_finite() && *r > 0.2 && *r < 5.0).unwrap_or(1.0);
    let window = req.get("window_ms").and_then(Value::as_f64).filter(|w| w.is_finite()).unwrap_or(WINDOW).clamp(2000.0, 60000.0);
    let step = req.get("step_ms").and_then(Value::as_f64).filter(|w| w.is_finite()).unwrap_or(window / 3.0).clamp(500.0, window);
    let (keys, masks, ms, ln) = if let Some(notes) = req.get("notes").and_then(Value::as_array) {
        let keys = req.get("keys").and_then(Value::as_u64).unwrap_or(0) as u32;
        let (m, t) = rows_from_notes(notes);
        let lns = notes.iter().filter(|n| n.get(2).is_some_and(|x| x.as_bool().unwrap_or(false) || x.as_f64().is_some_and(|v| v != 0.0))).count();
        (keys, m, t, if notes.is_empty() { 0.0 } else { lns as f64 / notes.len() as f64 })
    } else {
        match rows_from_text(req.get("text").and_then(Value::as_str).unwrap_or("")) {
            Ok(x) => x,
            Err(e) => return json!({ "error": e }),
        }
    };
    if keys != 4 {
        return json!({ "error": "The skill timeline is for 4K maps only.", "keys": keys });
    }
    if masks.len() < MIN_ROWS {
        return json!({ "error": "Not enough notes.", "keys": keys });
    }
    let parts = slices(&masks, &ms, window * rate, step * rate)
        .into_iter()
        .map(|(a, b, from, to)| {
            let v = if b - a >= MIN_ROWS { rate_slice(keys, rate, &masks[a..b], &ms[a..b]) } else { None };
            let mut o = serde_json::Map::new();
            o.insert("t".into(), json!(((from + to) / 2.0).round()));
            o.insert("from".into(), json!(from.round()));
            o.insert("to".into(), json!(to.round()));
            let (notes, jacks, chords) = shape(&masks[a..b]);
            o.insert("notes".into(), json!(notes));
            o.insert("jacks".into(), json!((jacks * 100.0).round() / 100.0));
            o.insert("chords".into(), json!((chords * 100.0).round() / 100.0));
            o.insert("lead".into(), v.map_or(Value::Null, |v| json!(lead(&v, jacks))));
            for (i, k) in NAMES.iter().enumerate() {
                o.insert((*k).into(), v.map_or(Value::Null, |v| json!((v[i] * 100.0).round() / 100.0)));
            }
            Value::Object(o)
        })
        .collect::<Vec<_>>();
    // MinaCalc reads long notes as taps: `ln` (their share of the notes) lets the page say so
    json!({ "keys": keys, "rate": rate, "window": window, "step": step, "ln": (ln * 100.0).round() / 100.0, "parts": parts })
}

/// Notes in a slice, the share of them that repeat a column of the row before (jacks), and the
/// share in rows of two or more (chords).
fn shape(masks: &[u32]) -> (u32, f64, f64) {
    let (mut notes, mut jacks, mut chords, mut prev) = (0u32, 0u32, 0u32, 0u32);
    for &m in masks {
        let n = m.count_ones();
        notes += n;
        jacks += (m & prev).count_ones();
        if n >= 2 {
            chords += n;
        }
        prev = m;
    }
    let share = |x: u32| if notes > 0 { x as f64 / notes as f64 } else { 0.0 };
    (notes, share(jacks), share(chords))
}

/// The skill a part leans on: the highest of the five pattern skills. Technical and Stamina are
/// left out (MinaCalc's Technical sits at or near Overall on almost every slice, and Stamina means
/// nothing over a few seconds). JackSpeed only leads where jacks make up a real share of the notes:
/// MinaCalc's JackSpeed also climbs on fast streams with a few minijacks, which play as streams.
pub const JACK_SHARE: f64 = 0.4;
fn lead(v: &[f64; 8], jacks: f64) -> &'static str {
    let mut best = (1usize, f64::MIN);
    for i in [1usize, 2, 3, 5, 6] {
        if i == 5 && jacks < JACK_SHARE {
            continue;
        }
        if v[i] > best.1 {
            best = (i, v[i]);
        }
    }
    NAMES[best.0]
}

/// Windows of `win` map-ms every `step` map-ms over the rows: (first row, end row, from, to).
fn slices(masks: &[u32], ms: &[f64], win: f64, step: f64) -> Vec<(usize, usize, f64, f64)> {
    let (first, last) = (ms[0], *ms.last().unwrap());
    let _ = masks;
    let mut out = Vec::new();
    let mut from = first;
    let (mut a, mut b) = (0usize, 0usize);
    loop {
        // the last window ends on the last note, so the end isn't a half-empty slice
        let (f, to) = if from + win >= last { ((last - win).max(first), last + 1.0) } else { (from, from + win) };
        while a < ms.len() && ms[a] < f {
            a += 1;
        }
        b = b.max(a);
        while b < ms.len() && ms[b] < to {
            b += 1;
        }
        out.push((a, b, f, to.min(last)));
        if to > last {
            break;
        }
        from += step;
    }
    out
}

/// `dancalc timeline-check`: each window at an off-grid rate (scale from the nearest grid rate) next
/// to the same window with the scale worked out from note counts, on .osu text from stdin.
pub fn check(text: &str, window: f64, rate: f64) {
    let Ok((keys, masks, ms, _)) = rows_from_text(text) else { return println!("bad map") };
    let mut worst: f64 = 0.0;
    for (a, b, from, _) in slices(&masks, &ms, window * rate, window * rate / 2.0) {
        if b - a < MIN_ROWS {
            continue;
        }
        let ours = rate_slice(keys, rate, &masks[a..b], &ms[a..b]);
        let t0 = ms[a];
        let secs: Vec<f32> = ms[a..b].iter().map(|&t| ((t - t0) / 1000.0) as f32).collect();
        let raw = native::run(VERSION, keys as i32, rate, GOAL, &masks[a..b], &secs).ok();
        if let (Some(o), Some(r)) = (ours, raw) {
            let mut gs = grindscaler(&masks[a..b], &secs, rate);
            if (1..8).max_by(|&x, &y| r[x].partial_cmp(&r[y]).unwrap()).is_some_and(|t| t == 5 || t == 6) {
                gs = gs.sqrt();
            }
            let est = r[0] as f64 / gs;
            let d = (o[0] - est).abs();
            worst = worst.max(d);
            println!("{:>7.1}s  grid-scaled {:6.2}  count-scaled {:6.2}  raw {:6.2}  diff {:5.2}", from / 1000.0, o[0], est, r[0], d);
        }
    }
    println!("worst overall difference {worst:.2}");
}
