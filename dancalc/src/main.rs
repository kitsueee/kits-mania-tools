// Reads a .osu file on stdin and prints its dan as Mania Tracker (and Hashi) rate it, as one line of JSON.
// Usage: dancalc [--rate 1.5] [--od HR|EZ]
// Mirrors Hashi's helper/src/dan.rs (MIT, aleju03) for the parts that don't need Etterna.
use std::io::Read;

use serde_json::{json, Value};

mod timeline;

fn main() {
    // `dancalc serve`: stays running, one JSON request per line on stdin, one answer per line
    if std::env::args().nth(1).as_deref() == Some("serve") {
        serve();
        return;
    }
    // `dancalc timeline [--rate 1.2] [--window 6000] [--step 2000]` / `dancalc timeline-check [--rate 1.05]`: the skill timeline of a .osu on stdin
    let sub = std::env::args().nth(1).unwrap_or_default();
    if sub == "timeline" || sub == "timeline-check" {
        let args: Vec<String> = std::env::args().collect();
        let arg = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).and_then(|v| v.parse::<f64>().ok());
        let mut text = String::new();
        let _ = std::io::stdin().read_to_string(&mut text);
        if sub == "timeline-check" {
            timeline::check(&text, arg("--window").unwrap_or(6000.0), arg("--rate").unwrap_or(1.05));
        } else {
            let t = std::time::Instant::now();
            let v = timeline::timeline(&json!({ "text": text, "rate": arg("--rate").unwrap_or(1.0), "window_ms": arg("--window"), "step_ms": arg("--step") }));
            eprintln!("{} ms", t.elapsed().as_millis());
            println!("{v}");
        }
        return;
    }
    let mut rate = 1.0f64;
    let mut od = None;
    let args: Vec<String> = std::env::args().collect();
    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--rate" => {
                rate = args.get(i + 1).and_then(|v| v.parse().ok()).unwrap_or(1.0);
                i += 1;
            }
            "--od" => {
                od = match args.get(i + 1).map(|s| s.as_str()) {
                    Some("HR") => Some(dan_calc::PlayedOd::Hr),
                    Some("EZ") => Some(dan_calc::PlayedOd::Ez),
                    _ => None,
                };
                i += 1;
            }
            _ => {}
        }
        i += 1;
    }
    let mut text = String::new();
    if std::io::stdin().read_to_string(&mut text).is_err() {
        println!("{}", json!({ "error": "Couldn't read the map." }));
        return;
    }
    println!("{}", rate_text(&text, rate, od));
}

fn rate_text(text: &str, rate: f64, od: Option<dan_calc::PlayedOd>) -> Value {
    let options = dan_calc::Options { rate, od, ..Default::default() };
    let e = match dan_calc::estimate(text, &options) {
        Ok(e) => e,
        Err(err) => return json!({ "error": err.0 }),
    };
    let dan = |d: &dan_calc::Dan| json!({ "label": d.display_name, "ln": d.family == dan_calc::Family::Ln, "raw": d.raw_dan });
    // as the site: the other family's dan only on a hybrid
    let other = match e.primary.as_ref().map(|d| d.family).filter(|_| e.hybrid) {
        Some(dan_calc::Family::Rice) => e.ln.as_ref(),
        Some(dan_calc::Family::Ln) => e.rice.as_ref(),
        None => None,
    };
    let value = |name: &str| e.msd.as_ref().and_then(|m| m.iter().find(|(k, _)| k == name)).map(|(_, v)| *v).filter(|v| v.is_finite() && *v > 0.0);
    // as the site: an LN chart's headline is the higher of Overall and LN, since Overall never sees a tail
    let ln = value("LN").filter(|_| e.primary.as_ref().is_some_and(|d| d.family == dan_calc::Family::Ln));
    let overall = value("Overall");
    let (msd, msd_ln) = match (overall, ln) {
        (overall, Some(ln)) if overall.is_none_or(|o| ln > o) => (Some(ln), true),
        (overall, _) => (overall, false),
    };
    // MinaCalc's eight skillsets at this rate, 4K only (the calculator gives nothing useful elsewhere)
    let names = [
        ("overall", "Overall"), ("stream", "Stream"), ("jumpstream", "Jumpstream"), ("handstream", "Handstream"),
        ("stamina", "Stamina"), ("jackspeed", "JackSpeed"), ("chordjack", "Chordjack"), ("technical", "Technical"),
    ];
    let skills = if e.key_count == 4 && overall.is_some() {
        let mut o = serde_json::Map::new();
        for (key, name) in names {
            o.insert(key.into(), json!((value(name).unwrap_or(0.0) * 100.0).round() / 100.0));
        }
        Some(Value::Object(o))
    } else {
        None
    };
    // the star rating at this rate, as osu!stable and as lazer work it out, for the library
    let parsed = rosu_pp::Beatmap::from_bytes(text.as_bytes()).ok();
    let star = |lazer: bool| {
        parsed
            .as_ref()
            .map(|m| rosu_pp::Difficulty::new().clock_rate(rate).lazer(lazer).calculate(m).stars())
            .filter(|s| s.is_finite() && *s > 0.0)
            .map(|s| (s * 100.0).round() / 100.0)
    };
    let (stars, stars_lazer) = (star(false), star(true));
    json!({
        "stars": stars,
        "starsLazer": stars_lazer,
        "keys": e.key_count,
        "supported": e.supported,
        "rate": rate,
        "dan": e.primary.as_ref().map(dan),
        "other": other.map(dan),
        "hybrid": e.hybrid,
        "msd": msd,
        "msdLn": msd_ln,
        "skills": skills,
        "tiles": e.tile_tags.iter().map(|(id, tags)| json!({ "id": id, "tags": tags })).collect::<Vec<_>>(),
    })
}


// ---------- pp, with rosu-pp ----------
use std::collections::HashMap;
use std::io::{BufRead, Write};

struct Maps {
    // a few maps, by their checksum, parsed once
    maps: Vec<(String, rosu_pp::Beatmap)>,
    // full-map difficulty by checksum|mods|rate|lazer
    attrs: HashMap<String, rosu_pp::any::DifficultyAttributes>,
}

fn serve() {
    let stdin = std::io::stdin();
    let mut out = std::io::stdout();
    let mut maps = Maps { maps: Vec::new(), attrs: HashMap::new() };
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let answer = match serde_json::from_str::<Value>(&line) {
            Ok(req) => {
                let id = req.get("id").cloned().unwrap_or(Value::Null);
                let mut v = match req.get("cmd").and_then(Value::as_str) {
                    Some("pp") => pp(&mut maps, &req),
                    Some("timeline") => timeline::timeline(&req),
                    Some("dan") => {
                        let od = match req.get("od").and_then(Value::as_str) {
                            Some("HR") => Some(dan_calc::PlayedOd::Hr),
                            Some("EZ") => Some(dan_calc::PlayedOd::Ez),
                            _ => None,
                        };
                        rate_text(req.get("text").and_then(Value::as_str).unwrap_or(""), req.get("rate").and_then(Value::as_f64).unwrap_or(1.0), od)
                    }
                    _ => json!({ "error": "unknown command" }),
                };
                v["id"] = id;
                v
            }
            Err(_) => json!({ "error": "bad request" }),
        };
        if writeln!(out, "{answer}").is_err() || out.flush().is_err() {
            break;
        }
    }
}

// { key, text?, mods (osu!'s mod number), rate, lazer, counts: [MAX, 300, 200, 100, 50, miss]?, passed? }
// -> { stars, pp (for the counts so far), fc (same accuracy, no misses, whole map), ss, objects }
fn pp(maps: &mut Maps, req: &Value) -> Value {
    let key = req.get("key").and_then(Value::as_str).unwrap_or("").to_string();
    if !maps.maps.iter().any(|(k, _)| *k == key) {
        let Some(text) = req.get("text").and_then(Value::as_str) else { return json!({ "error": "need-text" }) };
        let Ok(map) = rosu_pp::Beatmap::from_bytes(text.as_bytes()) else { return json!({ "error": "Couldn't read this map." }) };
        maps.maps.push((key.clone(), map));
        if maps.maps.len() > 4 {
            let old = maps.maps.remove(0).0;
            maps.attrs.retain(|k, _| !k.starts_with(&format!("{old}|")));
        }
    }
    let map = &maps.maps.iter().find(|(k, _)| *k == key).unwrap().1;
    let mods = req.get("mods").and_then(Value::as_u64).unwrap_or(0) as u32;
    let rate = req.get("rate").and_then(Value::as_f64).filter(|r| *r > 0.0).unwrap_or(1.0);
    let lazer = req.get("lazer").and_then(Value::as_bool).unwrap_or(false);
    let akey = format!("{key}|{mods}|{rate}|{lazer}");
    let attrs = maps
        .attrs
        .entry(akey)
        .or_insert_with(|| rosu_pp::Difficulty::new().mods(mods).clock_rate(rate).lazer(lazer).calculate(map))
        .clone();
    let stars = attrs.stars();
    let objects = match &attrs {
        rosu_pp::any::DifficultyAttributes::Mania(m) => m.n_objects,
        _ => 0,
    };
    let base = |a: rosu_pp::any::DifficultyAttributes| rosu_pp::Performance::new(a).mods(mods).clock_rate(rate).lazer(lazer);
    let ss = base(attrs.clone()).accuracy(100.0).calculate().pp();

    let counts: Option<Vec<u32>> = req.get("counts").and_then(Value::as_array).map(|a| a.iter().map(|v| v.as_u64().unwrap_or(0) as u32).collect());
    let (mut now, mut fc) = (Value::Null, Value::Null);
    if let Some(c) = counts.filter(|c| c.len() == 6 && c.iter().sum::<u32>() > 0) {
        // the score so far: part way through, only the notes reached count
        let passed = req.get("passed").and_then(Value::as_u64).map(|p| p as u32).filter(|p| *p > 0 && *p < objects);
        now = match passed {
            Some(p) => with(rosu_pp::Performance::new(map).mods(mods).clock_rate(rate).lazer(lazer).passed_objects(p), &c).calculate().pp(),
            None => with(base(attrs.clone()), &c).calculate().pp(),
        }
        .into();
        // the same hits spread over the whole map, with no misses
        let hit: u32 = c[..5].iter().sum();
        if hit > 0 {
            let total = if lazer { objects + match &attrs { rosu_pp::any::DifficultyAttributes::Mania(m) => m.n_hold_notes, _ => 0 } } else { objects };
            let scale = total as f64 / hit as f64;
            let mut f: Vec<u32> = c[..5].iter().map(|&x| (x as f64 * scale).floor() as u32).collect();
            let short = total.saturating_sub(f.iter().sum::<u32>());
            f[0] += short;
            f.push(0);
            fc = with(base(attrs.clone()), &f).calculate().pp().into();
        }
    }
    json!({ "stars": stars, "pp": now, "fc": fc, "ss": ss, "objects": objects })
}

fn with<'a>(p: rosu_pp::Performance<'a>, c: &[u32]) -> rosu_pp::Performance<'a> {
    p.n_geki(c[0]).n300(c[1]).n_katu(c[2]).n100(c[3]).n50(c[4]).misses(c[5])
}
