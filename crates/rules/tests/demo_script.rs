//! The landing-page demo (`apps/web/src/game/demo-data`) is a *recording* of real engine output.
//! `script.json` holds a fixed starting state and seven actions; this test replays them through
//! `apply` and checks the result against `frames.json`, which the web app plays back verbatim.
//! If the rules change, run `UPDATE_DEMO_FRAMES=1 cargo test -p casper-rules --test demo_script`
//! and commit the regenerated `frames.json` (the web unit tests then re-check the captions/script).

use casper_rules::*;
use serde_json::{json, Value};

const DIR: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../apps/web/src/game/demo-data"
);

fn replay() -> Value {
    let script: Value =
        serde_json::from_str(&std::fs::read_to_string(format!("{DIR}/script.json")).unwrap())
            .unwrap();
    let mut state: GameState = serde_json::from_value(script["initial"].clone()).unwrap();
    let viewer = Some(PlayerId(0));
    let mut frames =
        vec![json!({ "actor": null, "view": public_view(&state, viewer), "events": [] })];
    for step in script["steps"].as_array().unwrap() {
        let seat = step["seat"].as_u64().unwrap() as u8;
        let action: Action = serde_json::from_value(step["action"].clone()).unwrap();
        let events = apply(&mut state, PlayerId(seat), action).expect("scripted action is legal");
        let events: Vec<Event> = events.iter().map(|e| e.redact(viewer)).collect();
        frames
            .push(json!({ "actor": seat, "view": public_view(&state, viewer), "events": events }));
    }
    Value::Array(frames)
}

#[test]
fn demo_frames_match_the_engine() {
    let frames = replay();
    let path = format!("{DIR}/frames.json");
    if std::env::var_os("UPDATE_DEMO_FRAMES").is_some() {
        std::fs::write(&path, serde_json::to_string_pretty(&frames).unwrap() + "\n").unwrap();
    }
    let recorded: Value = serde_json::from_str(
        &std::fs::read_to_string(&path).expect("frames.json (run with UPDATE_DEMO_FRAMES=1)"),
    )
    .unwrap();
    assert_eq!(
        recorded, frames,
        "demo frames drifted from the engine; regenerate with UPDATE_DEMO_FRAMES=1"
    );
}

#[test]
fn demo_script_shows_what_the_captions_promise() {
    let frames = replay();
    let types = |i: usize| -> Vec<String> {
        frames[i]["events"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["type"].as_str().unwrap().to_string())
            .collect()
    };
    assert_eq!(types(1), ["took_tokens", "turn_started"]);
    assert_eq!(types(3), ["card_revealed", "purchased", "turn_started"]);
    // Mika's blind reserve: redacted card, gold gained, no fake `took_tokens`
    assert_eq!(types(4), ["reserved", "turn_started"]);
    let r = &frames[4]["events"][0];
    assert!(r["card"].is_null());
    assert_eq!(
        (
            r["from_deck"].clone(),
            r["gold_gained"].clone(),
            r["tier"].clone()
        ),
        (json!(true), json!(true), json!(3))
    );
    // the gold-assisted purchase
    assert_eq!(frames[6]["events"][1]["payment"]["gold"], 1);
    assert_eq!(types(7), ["card_revealed", "reserved", "turn_started"]);
    assert_eq!(frames[7]["view"]["deck_counts"], json!([34, 25, 15]));
}
